-- Plays a dishonest player against schema.sql. Any hole that opens again stops
-- the script. Run with supabase/test/run.sh, never against a real project.
\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create function be(who text) returns void language sql security definer as $$
  select set_config('request.jwt.claim.sub', coalesce((select id::text from auth.users where email = who), ''), false) $$;
create function uid(who text) returns uuid language sql security definer as $$ select id from auth.users where email = who $$;
create function ok(what text, pass boolean) returns void language plpgsql as $$
begin if pass is not true then raise exception 'FAILED: %', what; end if; raise notice 'ok  %', what; end $$;
create function refused(what text, q text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then raise notice 'ok  % (%)', what, sqlerrm; return; end;
  raise exception 'FAILED, was allowed: %', what;
end $$;
grant usage on schema auth to anon, authenticated;

insert into auth.users (email) values ('ann'), ('bob'), ('cat'), ('dan'), ('eve'), ('typed');
insert into auth.identities (user_id, provider, identity_data)
  select id, 'discord', jsonb_build_object('full_name', email || '_real', 'name', email || '_real#0',
    'custom_claims', jsonb_build_object('global_name', 'Display ' || email)) from auth.users where email <> 'typed';

set role authenticated;
do $$ declare w text; begin
  foreach w in array array['ann','bob','cat','dan','eve','typed'] loop
    perform be(w);
    insert into profiles (id, name, onboarded, discord_handle, age_bracket, level, xp, is_admin)
      values (uid(w), initcap(w), true, 'someone_else', '18_plus', 99, 99999, true);
  end loop; end $$;

-- pretending to be someone else
select be('ann'), ok('handle comes from Discord, not from the player', (select discord_handle = 'ann_real' from profiles where id = uid('ann')));
update profiles set discord_handle = 'bob_real', updated_at = '2999-01-01' where id = uid('ann');
select ok('handle cannot be edited later', (select discord_handle = 'ann_real' and updated_at < now() + interval '1 minute' from profiles where id = uid('ann')));
select be('typed'), ok('no Discord sign-in, no handle', (select discord_handle = '' from profiles where id = uid('typed')));
select be('ann'), ok('a new profile starts at level 1 and is no admin', (select level = 1 and xp = 0 and not is_admin from profiles where id = uid('ann')));

insert into lfg_posts (id, user_id, author_name, game, title, slots, filled, expires_at, created_at)
  values ('00000000-0000-0000-0000-000000000001', uid('ann'), 'Bob', 'Valorant', 'ranked', 3, 3, '2999-01-01', '2000-01-01');
select ok('post carries the real author, one seat taken, a sane start',
  (select author_name = 'Ann' and filled = 1 and expires_at < now() + interval '5 hours' and created_at > now() - interval '1 minute' from lfg_posts));
with u as (update lfg_posts set filled = 3, author_name = 'Bob' returning 1) select ok('a post cannot be edited', not exists (select 1 from u));
select refused('posting as another player', format($$insert into lfg_posts (user_id, author_name, game, title, expires_at) values (%L, 'x', 'CS2', 'x', now())$$, uid('bob')));
insert into missions (user_id, author_name, game, goal) values (uid('ann'), 'Bob', 'CS2', 'win');
update missions set author_name = 'Bob', created_at = '2999-01-01';
select ok('mission carries the real author', (select author_name = 'Ann' and created_at < now() + interval '1 minute' from missions));
select refused('filing analytics as another player', format($$insert into analytics_events (user_id, event) values (%L, 'x')$$, uid('bob')));

-- reading other players
select ok('own row only', (select count(*) = 1 from profiles));
select ok('others are listed without handle or age', (select count(*) = 5 from find_players()) and
  (select not (to_jsonb(f) ?| array['discord_handle', 'age_bracket', 'is_admin']) from find_players(1) f));
set role anon; select be(null);
select ok('strangers read no profile rows', (select count(*) = 0 from profiles));
select refused('strangers cannot open a room', $$select squad_room('00000000-0000-0000-0000-000000000001')$$);
set role authenticated;

-- seats
\set post '''00000000-0000-0000-0000-000000000001'''
select be('eve'); select join_lfg(:post); select join_lfg(:post); select join_lfg(:post);
select ok('one account holds one seat', (select filled = 2 from lfg_posts));
select ok('the seat paid once', (select sum(amount) = 80 from xp_events));
select be('ann'); select join_lfg(:post);
select ok('the author already had a seat', (select filled = 2 from lfg_posts));
select be('bob'); select join_lfg(:post);
select be('cat'), ok('a full squad takes nobody', not exists (select 1 from join_lfg(:post)));
select ok('outsiders see no room', squad_room(:post) is null and (select count(*) = 0 from squad_members));
select refused('outsiders cannot ready up', $$select set_ready('00000000-0000-0000-0000-000000000001')$$);
select refused('seating yourself directly', format($$insert into squad_members (session_id, user_id) values (gen_random_uuid(), %L)$$, uid('cat')));
select be('eve'), ok('teammates see the squad', (select count(*) = 3 from squad_members));

-- handles
create function pg_temp.seen(p text) returns text language sql as $$
  select coalesce(string_agg(m->>'discord', ',' order by m->>'discord'), '-') from jsonb_array_elements(squad_room(p::uuid)->'members') m $$;
select ok('nothing before ready', pg_temp.seen(:post) = '-');
select set_ready(:post);
select be('bob'), ok('not ready, so no handle even from those who are', pg_temp.seen(:post) = '-');
select be('ann'); select set_ready(:post);
select ok('ready players swap handles, the third stays hidden', pg_temp.seen(:post) = 'ann_real,eve_real');
select ok('no trophy until the whole squad is ready', (select not achievements @> '{clutch}' from profiles));

-- leaving
select be('bob'); select leave_squad(:post);
select ok('an unconfirmed seat is given back', (select filled = 2 from lfg_posts));
select be('eve'); select leave_squad(:post);
select ok('leaving after ready gives it back too, and shuts the door', (select filled = 1 from lfg_posts) and squad_room(:post) is null);
select be('cat'); select join_lfg(:post); select set_ready(:post);
select ok('whole squad ready earns the trophy', (select achievements @> '{clutch}' from profiles));

-- one squad at a time
\set two '''00000000-0000-0000-0000-000000000002'''
create function pg_temp.host(id uuid, who text) returns void language sql as $$
  insert into lfg_posts (id, user_id, author_name, game, title, slots, expires_at) values (id, uid(who), '', 'CS2', 'second', 3, now() + interval '1 hour') $$;
select be('eve'); select pg_temp.host(:two, 'eve');
select be('cat'); select ok('the seat you hold is known', (select id = :post from my_seat()));
select refused('a second squad while seated in one', $$select join_lfg('00000000-0000-0000-0000-000000000002')$$);
select refused('hosting while seated elsewhere', $$select pg_temp.host(gen_random_uuid(), 'cat')$$);
select be('eve'), refused('a host sitting in another squad', $$select join_lfg('00000000-0000-0000-0000-000000000001')$$);
select refused('hosting two squads', $$select pg_temp.host(gen_random_uuid(), 'eve')$$);
select be('cat'); select leave_squad(:post);
select ok('after leaving, the next squad takes you', exists (select 1 from join_lfg(:two)));
select be('bob'); select leave_squad(:two);
select ok('outsiders cannot close a squad', (select expires_at > now() from lfg_posts where id = :two));
select be('eve'); select leave_squad(:two);
select ok('the host leaving closes it', (select expires_at <= now() from lfg_posts where id = :two));
select be('cat'), ok('and frees everyone in it', not exists (select 1 from my_seat()));
select ok('coming back starts not ready', (select filled = 2 from join_lfg(:post)) and pg_temp.seen(:post) = '-');

-- achievements are counted from real ready checks
reset role;
with s as (insert into squad_sessions (title) select 'old ' || i from generate_series(1, 10) i returning id)
insert into squad_members (session_id, user_id, ready_at) select s.id, uid(w), now() from s, unnest(array['cat','dan']) w;
set role authenticated;
select be('cat'), ok('no trophy before the ready check', (select not achievements @> '{regular}' from profiles where id = uid('cat')));
select set_ready(:post);
select ok('ten squads with teammates make a regular', (select achievements @> '{regular}' and not achievements @> '{crew}' from profiles where id = uid('cat')));

-- XP
select be('dan');
select award_xp(500, 'free', 'made-up'), award_xp(500, 'free', null);
select award_xp(500, 'free', 'quest:q4');
select ok('no invite, no invite goal', (select xp = 0 from profiles));
select send_invite(uid('eve'));
select award_xp(500, 'free', 'quest:q4'), award_xp(500, 'free', 'quest:q4');
select ok('asking for XP gives nothing but the one invite goal', (select xp = 20 and level = 1 from profiles));
reset role; update xp_events set event_key = 'quest:q4:' || (now() at time zone 'utc')::date - 1 where event_key like 'quest:q4:%'; set role authenticated;
select award_xp(1, '', 'quest:q4'), award_xp(1, '', 'quest:q4');
select ok('the next day a goal pays again, once', (select xp = 40 from profiles));
select refused('writing XP directly', 'update profiles set xp = 99');
select refused('granting XP', format('select grant_xp(%L, 500, %L, %L)', uid('dan'), '', 'x'));
select refused('granting a trophy', format('select grant_achievement(%L, %L)', uid('dan'), 'trophy'));
select refused('looking up a handle', format('select discord_name(%L)', uid('ann')));
reset role;
do $$ begin for i in 1..60 loop perform grant_xp(uid('dan'), 30, 'spam', 'spam' || i); end loop; end $$;
select ok('a day of spam is capped at 500', (select sum(amount) <= 500 from xp_events where user_id = uid('dan')));
set role authenticated;

-- invites
select be('dan'), ok('an invite gives nothing away yet', (select state = 'sent' and discord is null from my_people() where id = uid('eve')));
select be('eve'), ok('the other side sees who asked, without a handle', (select state = 'asked' and discord is null from my_people() where id = uid('dan')));
select refused('answering an invite that was never sent', format('select answer_invite(%L, true)', uid('typed')));
select refused('writing an invite directly', format('insert into invites (from_user, to_user, accepted_at) values (%L, %L, now())', uid('eve'), uid('typed')));
select refused('reaching the block check', format('select may_meet(%L)', uid('dan')));
select answer_invite(uid('dan'), true);
select ok('yes swaps handles', (select state = 'match' and discord = 'dan_real' from my_people() where id = uid('dan')));
select be('dan'), ok('both ways', (select discord = 'eve_real' from my_people() where id = uid('eve')));
select be('bob'), ok('outsiders see no invite', not exists (select 1 from invites));
select send_invite(uid('typed'));
select be('typed'); select answer_invite(uid('bob'), false);
select ok('a no removes it for you', not exists (select 1 from my_people() where id = uid('bob')));
select be('bob'), ok('and is not told to the one who asked', (select state = 'sent' from my_people() where id = uid('typed')) and not exists (select 1 from invites where to_user = uid('typed')));
insert into blocks (blocker_id, blocked_id) values (uid('bob'), uid('dan'));
select be('dan'), refused('inviting someone who blocked you', format('select send_invite(%L)', uid('bob')));
select ok('and they are not suggested', not exists (select 1 from find_players() where id = uid('bob')) and exists (select 1 from find_players()));
select be('bob'), ok('your blocks are listed so you can undo them', (select state = 'blocked' and discord is null from my_people() where id = uid('dan')));
reset role; update profiles set age_bracket = '13_17' where id = uid('typed'); set role authenticated;
select be('dan'), refused('an adult inviting a minor', format('select send_invite(%L)', uid('typed')));

-- lobbies follow the same rule as invites
reset role;
create function lobby(who text) returns uuid language sql security definer as $$
  select p.id from lfg_posts p join auth.users u on u.id = p.user_id where u.email = who order by p.created_at desc limit 1 $$;
insert into auth.users (email) select unnest(array['kid', 'kid2', 'host', 'foe']);
insert into auth.identities (user_id, provider, identity_data)
  select id, 'discord', jsonb_build_object('full_name', email || '_real') from auth.users where email in ('kid', 'kid2', 'host', 'foe');
set role authenticated;
do $$ declare w text; begin
  foreach w in array array['kid', 'kid2', 'host', 'foe'] loop
    perform be(w);
    insert into profiles (id, name, onboarded, age_bracket) values (uid(w), w, true, case when w like 'kid%' then '13_17' else '18_plus' end);
  end loop;
  foreach w in array array['kid', 'host'] loop
    perform be(w);
    insert into lfg_posts (user_id, author_name, game, title, tags, slots, expires_at)
      values (uid(w), '', repeat('g', 5000), 'open', array(select repeat('t', 5000) from generate_series(1, 50)), 5, now() + interval '1 hour');
  end loop; end $$;
select be('foe'), refused('an adult joining a minor''s lobby', format('select join_lfg(%L)', lobby('kid')));
update profiles set age_bracket = '13_17';
select ok('the age group cannot be changed', (select age_bracket = '18_plus' from profiles));
select be('kid2'), ok('two minors can share a lobby', exists (select 1 from join_lfg(lobby('kid'))));
select be('foe'), ok('two adults can share a lobby', exists (select 1 from join_lfg(lobby('host'))));
select set_ready(lobby('host')), be('host'), set_ready(lobby('host'));
select be('foe'), ok('ready swaps handles', squad_room(lobby('host'))::text like '%host_real%');
select be('host'); insert into blocks (blocker_id, blocked_id) values (uid('host'), uid('foe'));
select be('foe'), ok('a block hides them again', squad_room(lobby('host'))::text not like '%host_real%');
select leave_squad(lobby('host'));
select refused('joining the lobby of someone who blocked you', format('select join_lfg(%L)', lobby('host')));

-- text sent past the forms
select ok('a lobby stays small', (select length(game) = 40 and cardinality(tags) = 6 and length(tags[1]) = 40 from lfg_posts where id = lobby('host')));
update profiles set name = repeat('n', 9999), avatar = repeat('a', 9999), games = array[array_fill('g'::text, array[999])], quests = jsonb_build_object('x', repeat('q', 9999));
select ok('a card stays small', (select pg_column_size(p) < 1000 and cardinality(games) = 6 from profiles p));
insert into missions (user_id, author_name, game, goal, description) values (uid('foe'), '', repeat('g', 9999), repeat('g', 9999), repeat('d', 9999));
select ok('a mission stays small', (select length(game) + length(goal) + length(description) = 310 from missions where user_id = uid('foe')));
select refused('a slur in a tag', format($$insert into lfg_posts (user_id, author_name, game, title, tags, expires_at) values (%L, '', 'CS2', 'x', '{"fuck you"}', now())$$, uid('foe')));
select refused('a slur on a card', $$update profiles set games = '{"fuck you"}'$$);
select refused('an endorsement in your own words', format($$insert into endorsements (from_user, to_user, trait) values (%L, %L, 'idiot')$$, uid('foe'), uid('host')));
reset role; update profiles set banned_until = now() + interval '1 day' where id = uid('foe'); set role authenticated;
select refused('deleting your account to lose a ban', 'select delete_my_account()');

-- things that must still work
select be('ann');
insert into tournaments (game, name, starts_at) select 'CS2', 'Cup', now() where false;
insert into endorsements (from_user, to_user, trait) values (uid('ann'), uid('eve'), 'Funny');
select ok('squadmates can endorse and are paid for it', exists (select 1 from xp_events where event_key like 'quest:q2:%'));
select refused('endorsing a stranger', format($$insert into endorsements (from_user, to_user, trait) values (%L, %L, 'Funny')$$, uid('ann'), uid('dan')));
insert into mission_accepts (mission_id, user_id) select id, uid('ann') from missions;
select ok('data export works', export_my_data() ? 'profile');
select delete_my_account();
select ok('account deletion works', (select count(*) = 0 from profiles));

-- DRAFT: never run or tested yet, and the site does not support it. Do not apply to a live project.
-- Seats, readiness, Discord handles and XP become facts the database owns.
-- Before this a seat was only a counter, so one account could fill a squad, take
-- XP it named itself, and read every player's Discord handle and age bracket.

-- ============ PRIVATE PROFILES ============
-- A row holds the handle, age bracket and moderation flags, so only its owner and
-- admins may read it. Other players are reached through the functions below.
drop policy if exists "profiles are viewable by everyone" on public.profiles;
drop policy if exists "profiles are readable by their owner" on public.profiles;
create policy "profiles are readable by their owner"
  on public.profiles for select to authenticated
  using ((select auth.uid()) = id or public.is_admin((select auth.uid())));

create index if not exists profiles_active_idx on public.profiles (updated_at desc) where onboarded;

-- The handle shown to squadmates comes from the sign-in identity, which the user
-- cannot edit. full_name is the Discord username; global_name is a display name
-- that nobody can add as a friend.
create or replace function public.clean_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  verified text;
begin
  new.name   := coalesce(nullif(left(btrim(new.name), 24), ''), 'Player');
  new.avatar := left(new.avatar, 8);
  new.games  := new.games[1:9];
  new.langs  := new.langs[1:9];
  new.styles := new.styles[1:9];
  new.goals  := new.goals[1:9];
  if pg_column_size(new.quests) > 2000 then new.quests := '{}'; end if;

  select coalesce(nullif(i.identity_data->>'full_name', ''),
                  nullif(split_part(i.identity_data->>'name', '#', 1), ''))
    into verified
    from auth.identities i
   where i.user_id = new.id and i.provider = 'discord'
   limit 1;
  new.discord_handle := left(coalesce(verified, new.discord_handle), 37);
  return new;
end;
$$;

drop trigger if exists profile_clean on public.profiles;
create trigger profile_clean
  before insert or update on public.profiles
  for each row execute function public.clean_profile();

-- ============ LIVE UPDATES ============
-- Broadcast replaces postgres_changes, which re-checks every row for every
-- connected player. Channels are private: nobody but the database can send.
create or replace function public.notify_topic(p_topic text, p_event text, p_payload jsonb default '{}')
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform realtime.send(p_payload, p_event, p_topic, true);
exception when others then
  raise warning 'realtime unavailable: %', sqlerrm;   -- a missed update must not undo a post
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array['lfg_posts', 'missions'] loop
    if exists (select 1 from pg_publication_tables
                where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime drop table public.%I', t);
    end if;
  end loop;
end $$;

-- ============ SQUADS ============
-- One squad per post, mission or accepted invite. A member row is a seat.
alter table public.squad_sessions add column if not exists mission_id uuid references public.missions(id) on delete set null;
alter table public.squad_sessions add column if not exists host_id uuid references public.profiles(id) on delete set null;
alter table public.squad_sessions add column if not exists slots int not null default 5;
alter table public.squad_sessions add column if not exists starts_at timestamptz;
alter table public.squad_sessions add column if not exists locked_at timestamptz;
alter table public.squad_members  add column if not exists ready_at timestamptz;

create unique index if not exists squad_sessions_mission_idx
  on public.squad_sessions (mission_id) where mission_id is not null;

-- squads from before readiness was stored keep the right to endorse each other
update public.squad_members m set ready_at = m.joined_at
  from public.squad_sessions s
 where s.id = m.session_id and m.ready_at is null and s.host_id is null;
update public.squad_sessions s
   set locked_at = s.created_at,
       host_id = (select p.user_id from public.lfg_posts p where p.id = s.post_id)
 where s.locked_at is null and s.host_id is null
   and (select count(*) from public.squad_members m where m.session_id = s.id) > 1;

create or replace function public.in_squad(p_session uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.squad_members
                  where session_id = p_session and user_id = auth.uid());
$$;

-- the old policy selected from its own table, which Postgres rejects as recursion
drop policy if exists "squad membership readable by teammates" on public.squad_members;
create policy "squad membership readable by teammates"
  on public.squad_members for select to authenticated
  using (public.in_squad(session_id) or public.is_admin((select auth.uid())));

drop policy if exists "squad sessions readable by members" on public.squad_sessions;
create policy "squad sessions readable by members"
  on public.squad_sessions for select to authenticated
  using (public.in_squad(id) or public.is_admin((select auth.uid())));

drop policy if exists "players receive their channels" on realtime.messages;
create policy "players receive their channels"
  on realtime.messages for select to anon, authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and case
      when (select realtime.topic()) = 'board' then true
      when (select realtime.topic()) = 'user:' || (select auth.uid())::text then true
      when (select realtime.topic()) ~ '^squad:[0-9a-f-]{36}$'
        then public.in_squad(substr((select realtime.topic()), 7)::uuid)
      else false
    end
  );

-- ============ XP ============
-- Every award follows something the database saw happen. The key makes it pay once.
create or replace function public.grant_xp(p_user uuid, p_amount int, p_reason text, p_key text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  prof public.profiles;
begin
  select * into prof from public.profiles where id = p_user for update;
  if not found then return; end if;
  if (select coalesce(sum(amount), 0) from public.xp_events
       where user_id = p_user and created_at > now() - interval '24 hours') + p_amount > 5000 then
    return;
  end if;
  insert into public.xp_events (user_id, event_key, amount, reason)
  values (p_user, p_key, p_amount, p_reason)
  on conflict (user_id, event_key) where event_key is not null do nothing;
  if not found then return; end if;

  prof.xp := prof.xp + p_amount;
  while prof.xp >= prof.xp_need loop
    prof.xp := prof.xp - prof.xp_need;
    prof.level := prof.level + 1;
    prof.xp_need := greatest(100, round(prof.xp_need * 1.35)::int);
  end loop;
  update public.profiles set xp = prof.xp, level = prof.level, xp_need = prof.xp_need where id = p_user;
end;
$$;

create or replace function public.grant_achievement(p_user uuid, p_ach text)
returns void
language sql
security definer
set search_path = public
as $$
  update public.profiles set achievements = achievements || p_ach
   where id = p_user and not achievements @> array[p_ach];
$$;

-- ============ POSTS ============
create index if not exists lfg_posts_user_idx on public.lfg_posts (user_id, created_at desc);
create index if not exists missions_user_idx on public.missions (user_id, created_at desc);

-- The client sends game, title, tags, slots and a start time. The rest is ours.
create or replace function public.clean_lfg_post()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.created_at := now();
  new.filled := 1;
  new.slots := greatest(2, least(10, new.slots));
  new.title := left(btrim(new.title), 120);
  if new.title = '' then raise exception 'INVALID: a post needs a goal'; end if;
  new.game := left(new.game, 40);
  new.tags := (select coalesce(array_agg(left(t, 24)), '{}') from unnest(new.tags[1:6]) t);
  new.expires_at := greatest(now() + interval '1 minute', least(new.expires_at, now() + interval '4 hours'));
  select name into new.author_name from public.profiles where id = new.user_id;
  return new;
end;
$$;

drop trigger if exists lfg_clean on public.lfg_posts;
create trigger lfg_clean before insert on public.lfg_posts
  for each row execute function public.clean_lfg_post();

-- the host has the first seat
create or replace function public.seat_host()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  sid uuid;
begin
  if tg_table_name = 'lfg_posts' then
    insert into public.squad_sessions (post_id, host_id, game, title, slots, starts_at)
    values (new.id, new.user_id, new.game, new.title, new.slots, new.expires_at) returning id into sid;
    perform public.grant_xp(new.user_id, 30, 'Posted a goal', 'post:' || new.id);
  else
    insert into public.squad_sessions (mission_id, host_id, game, title, slots)
    values (new.id, new.user_id, new.game, new.goal, 4) returning id into sid;
    perform public.grant_xp(new.user_id, 30, 'Posted a mission', 'mission-post:' || new.id);
  end if;
  insert into public.squad_members (session_id, user_id, name) values (sid, new.user_id, new.author_name);
  return null;
end;
$$;

drop trigger if exists lfg_seat_host on public.lfg_posts;
create trigger lfg_seat_host after insert on public.lfg_posts
  for each row execute function public.seat_host();
drop trigger if exists mission_seat_host on public.missions;
create trigger mission_seat_host after insert on public.missions
  for each row execute function public.seat_host();

create or replace function public.clean_mission()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then new.created_at := now(); new.status := 'open'; end if;
  new.goal := left(btrim(new.goal), 120);
  if new.goal = '' then raise exception 'INVALID: a mission needs a goal'; end if;
  new.description := left(new.description, 600);
  new.game := left(new.game, 40);
  select name into new.author_name from public.profiles where id = new.user_id;
  return new;
end;
$$;

drop trigger if exists mission_clean on public.missions;
create trigger mission_clean before insert or update on public.missions
  for each row execute function public.clean_mission();

-- a post is changed by its squad filling up, never edited directly
drop policy if exists "users can update their own lfg posts" on public.lfg_posts;
-- joining a mission now takes a seat in its squad
drop policy if exists "authenticated users can accept missions" on public.mission_accepts;

create or replace function public.publish_board()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    if old.expires_at > now() then perform public.notify_topic('board', 'gone', jsonb_build_object('id', old.id)); end if;
  else
    perform public.notify_topic('board', 'post', to_jsonb(new));
  end if;
  return null;
end;
$$;

drop trigger if exists lfg_publish on public.lfg_posts;
create trigger lfg_publish after insert or update or delete on public.lfg_posts
  for each row execute function public.publish_board();

-- filled is always the number of seats actually held, however they were given up
create or replace function public.count_seats()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  sid uuid := coalesce(new.session_id, old.session_id);
  n int;
begin
  if tg_op <> 'UPDATE' then
    select count(*) into n from public.squad_members where session_id = sid;
    update public.lfg_posts p set filled = n
      from public.squad_sessions s
     where s.id = sid and p.id = s.post_id and p.filled is distinct from n;
  end if;
  perform public.notify_topic('squad:' || sid, 'changed');
  return null;
end;
$$;

drop trigger if exists squad_seats on public.squad_members;
create trigger squad_seats after insert or update or delete on public.squad_members
  for each row execute function public.count_seats();

-- ============ SQUAD ACTIONS ============
create or replace function public.require_player()
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'AUTH: sign in required'; end if;
  if public.is_banned(uid) then raise exception 'BANNED: account suspended'; end if;
  return uid;
end;
$$;

create or replace function public.blocked_between(a uuid, b uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.blocks
                  where (blocker_id = a and blocked_id = b) or (blocker_id = b and blocked_id = a));
$$;

-- Returns the squad. Safe to repeat: a player who already sits there just gets it back.
create or replace function public.take_seat(p_post uuid default null, p_mission uuid default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := public.require_player();
  s public.squad_sessions;
begin
  -- the row lock is what makes two players racing for the last seat take turns
  select * into s from public.squad_sessions
   where (p_post is not null and post_id = p_post)
      or (p_mission is not null and mission_id = p_mission)
   for update;
  if not found then raise exception 'GONE: no such squad'; end if;
  if exists (select 1 from public.squad_members where session_id = s.id and user_id = uid) then return s.id; end if;

  if (s.starts_at is not null and s.starts_at <= now())
  or (p_mission is not null and not exists (select 1 from public.missions where id = p_mission and status = 'open'))
  or (select count(*) from public.squad_members where session_id = s.id) >= s.slots
  or exists (select 1 from public.squad_members m
              where m.session_id = s.id and public.blocked_between(m.user_id, uid)) then
    raise exception 'GONE: that seat is not available';
  end if;

  insert into public.squad_members (session_id, user_id, name)
  select s.id, uid, name from public.profiles where id = uid;
  if not found then raise exception 'AUTH: finish your gamer card first'; end if;
  perform public.grant_xp(uid, 40, 'Took a seat', 'seat:' || s.id);
  perform public.grant_xp(uid, 40, 'Goal done: first seat', 'quest:q1');
  if s.host_id is not null then perform public.notify_topic('user:' || s.host_id, 'changed'); end if;
  return s.id;
end;
$$;

-- Once a squad has locked in, leaving would erase the record endorsements rest on.
create or replace function public.leave_squad(p_session uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  s public.squad_sessions;
begin
  select * into s from public.squad_sessions where id = p_session for update;
  if not found or s.locked_at is not null then return; end if;
  delete from public.squad_members where session_id = p_session and user_id = uid;
  if found and s.host_id = uid then
    delete from public.lfg_posts where id = s.post_id;
    update public.missions set status = 'closed' where id = s.mission_id;
  end if;
end;
$$;

create or replace function public.set_ready(p_session uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := public.require_player();
  s public.squad_sessions;
  member record;
begin
  select * into s from public.squad_sessions where id = p_session for update;
  update public.squad_members set ready_at = coalesce(ready_at, now())
   where session_id = p_session and user_id = uid;
  if not found then raise exception 'GONE: you are not in that squad'; end if;
  perform public.grant_xp(uid, 25, 'Ready check', 'ready:' || p_session);
  perform public.grant_xp(uid, 25, 'Goal done: ready check', 'quest:q3');

  if s.locked_at is null
     and (select count(*) > 1 and bool_and(ready_at is not null) from public.squad_members where session_id = p_session) then
    update public.squad_sessions set locked_at = now() where id = p_session;
    for member in select user_id from public.squad_members where session_id = p_session order by user_id loop
      perform public.grant_achievement(member.user_id, 'clutch');
      perform public.notify_topic('user:' || member.user_id, 'changed');
    end loop;
  end if;
end;
$$;

-- Everything the room shows. Handles go only from ready players to ready players
-- of a squad that has locked in.
create or replace function public.squad_room(p_session uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', s.id, 'game', s.game, 'title', s.title, 'slots', s.slots, 'starts_at', s.starts_at,
    'host_id', s.host_id, 'locked', s.locked_at is not null,
    'members', (select jsonb_agg(jsonb_build_object(
        'id', m.user_id, 'name', p.name, 'avatar', p.avatar, 'ready', m.ready_at is not null,
        'discord', case when s.locked_at is not null and me.ready_at is not null and m.ready_at is not null
                        then p.discord_handle end) order by m.joined_at, m.user_id)
      from public.squad_members m join public.profiles p on p.id = m.user_id
     where m.session_id = s.id))
    from public.squad_sessions s
    join public.squad_members me on me.session_id = s.id and me.user_id = auth.uid()
   where s.id = p_session;
$$;

-- ============ DUO INVITES ============
-- The invite button used to say "invited" and tell nobody.
create table if not exists public.invites (
  id uuid primary key default gen_random_uuid(),
  from_user uuid not null references public.profiles(id) on delete cascade,
  to_user uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  constraint no_self_invite check (from_user <> to_user)
);
create unique index if not exists invites_pair_idx on public.invites (from_user, to_user);
create index if not exists invites_inbox_idx on public.invites (to_user) where status = 'pending';
alter table public.invites enable row level security;  -- no policies: functions only

-- Players who share the most with you among the 500 most recently active in your
-- age bracket. Minors and adults are never suggested to each other.
-- shortcut: only the 500 most recent are ranked, raise it when good matches get missed.
create or replace function public.find_players(p_limit int default 40)
returns table (id uuid, name text, avatar text, games text[], langs text[], styles text[], goals text[], level int)
language sql
stable
security definer
set search_path = public
as $$
  with me as (select * from public.profiles where profiles.id = auth.uid()),
  hidden as (
    select blocked_id as uid from public.blocks where blocker_id = auth.uid()
    union select blocker_id from public.blocks where blocked_id = auth.uid()
    union select to_user from public.invites where from_user = auth.uid()
  ),
  recent as (
    select p.* from public.profiles p, me
     where p.onboarded and p.id <> me.id and p.age_bracket = me.age_bracket
       and (p.banned_until is null or p.banned_until < now())
       and p.id not in (select uid from hidden)
     order by p.updated_at desc limit 500
  )
  select r.id, r.name, r.avatar, r.games, r.langs, r.styles, r.goals, r.level
    from recent r, me
   order by 4 * (select count(*) from unnest(r.games)  x where x = any(me.games))
          + 3 * (select count(*) from unnest(r.goals)  x where x = any(me.goals))
          + 2 * (select count(*) from unnest(r.langs)  x where x = any(me.langs))
          +     (select count(*) from unnest(r.styles) x where x = any(me.styles)) desc, r.updated_at desc
   limit least(p_limit, 100);
$$;

create or replace function public.invite_player(p_to uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := public.require_player();
begin
  perform pg_advisory_xact_lock(hashtextextended('invite:' || uid, 0));
  if (select count(*) from public.invites where from_user = uid and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'RATE_LIMIT: too many invites, slow down';
  end if;
  if public.blocked_between(uid, p_to)
  or not exists (select 1 from public.profiles a join public.profiles b on a.age_bracket = b.age_bracket
                  where a.id = uid and b.id = p_to) then
    raise exception 'GONE: that player cannot be invited';
  end if;
  insert into public.invites (from_user, to_user) values (uid, p_to) on conflict do nothing;
  if found then
    perform public.grant_xp(uid, 20, 'Goal done: first invite', 'quest:q4');
    perform public.notify_topic('user:' || p_to, 'changed');
  end if;
end;
$$;

-- Accepting is both players saying yes, so the squad starts locked in.
create or replace function public.answer_invite(p_invite uuid, p_accept boolean)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := public.require_player();
  inv public.invites;
  sid uuid;
begin
  update public.invites set status = case when p_accept then 'accepted' else 'declined' end
   where id = p_invite and to_user = uid and status = 'pending' returning * into inv;
  if not found then raise exception 'GONE: that invite is no longer open'; end if;
  if not p_accept then return null; end if;
  if public.blocked_between(uid, inv.from_user) then raise exception 'GONE: that invite is no longer open'; end if;

  insert into public.squad_sessions (host_id, title, slots, locked_at)
  values (inv.from_user, 'Duo', 2, now()) returning id into sid;
  insert into public.squad_members (session_id, user_id, name, ready_at)
  select sid, p.id, p.name, now() from public.profiles p where p.id in (uid, inv.from_user);
  perform public.notify_topic('user:' || inv.from_user, 'changed');
  return sid;
end;
$$;

-- One call for everything that is about you: squads, invites, who you may endorse.
create or replace function public.my_lobby()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with mine as (
    select s.* from public.squad_sessions s
      join public.squad_members m on m.session_id = s.id
     where m.user_id = auth.uid()
  )
  select jsonb_build_object(
    'squads', coalesce((select jsonb_agg(x) from (
        select s.id, s.game, s.title, s.slots, s.post_id, s.mission_id, s.locked_at is not null as locked,
               (select jsonb_agg(m.name order by m.joined_at, m.user_id) from public.squad_members m
                 where m.session_id = s.id and m.user_id <> auth.uid()) as others
          from mine s
         where coalesce(s.locked_at > now() - interval '7 days',
                        s.starts_at > now(),
                        exists (select 1 from public.missions q where q.id = s.mission_id and q.status = 'open'))
         order by coalesce(s.locked_at, s.created_at) desc limit 12) x), '[]'),
    'invites', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'name', p.name, 'avatar', p.avatar, 'games', p.games)
                                          order by i.created_at desc)
        from public.invites i join public.profiles p on p.id = i.from_user
       where i.to_user = auth.uid() and i.status = 'pending' and not public.blocked_between(i.from_user, i.to_user)), '[]'),
    'mates', coalesce((select jsonb_agg(distinct jsonb_build_object('id', m.user_id, 'name', p.name, 'avatar', p.avatar))
        from (select id from mine where locked_at is not null order by locked_at desc limit 50) s
        join public.squad_members m on m.session_id = s.id
        join public.profiles p on p.id = m.user_id
       where m.user_id <> auth.uid() and m.ready_at is not null), '[]'),
    'tournaments', coalesce((select jsonb_agg(tournament_id) from public.tournament_registrations
       where user_id = auth.uid()), '[]')
  );
$$;

-- endorsements now need a squad that actually locked in, with both players ready
create or replace function public.enforce_endorsement_shared_session()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.squad_sessions s
      join public.squad_members a on a.session_id = s.id and a.user_id = new.from_user and a.ready_at is not null
      join public.squad_members b on b.session_id = s.id and b.user_id = new.to_user and b.ready_at is not null
     where s.locked_at is not null
  ) then
    raise exception 'ENDORSE_GATE: you can only endorse someone you have squadded with';
  end if;
  return new;
end;
$$;

create or replace function public.reward_action()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_table_name = 'endorsements' then
    perform public.grant_xp(new.from_user, 25, 'Goal done: endorsement', 'quest:q2');
  else
    perform public.grant_xp(new.user_id, 35, 'Registered for a tournament', 'tour:' || new.tournament_id);
    perform public.grant_achievement(new.user_id, 'squad');
  end if;
  return null;
end;
$$;

drop trigger if exists endorsement_reward on public.endorsements;
create trigger endorsement_reward after insert on public.endorsements
  for each row execute function public.reward_action();
drop trigger if exists registration_reward on public.tournament_registrations;
create trigger registration_reward after insert on public.tournament_registrations
  for each row execute function public.reward_action();

create index if not exists endorsements_to_idx on public.endorsements (to_user);

-- ============ REPORTS ============
-- A report could be read but never closed, so the queue only grew.
alter table public.reports add column if not exists resolved_at timestamptz;
create index if not exists reports_open_idx on public.reports (created_at desc) where resolved_at is null;
create index if not exists reports_reported_idx on public.reports (reported_id);
create index if not exists reports_reporter_idx on public.reports (reporter_id, created_at desc);

create or replace function public.clean_report()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select count(*) from public.reports
       where reporter_id = new.reporter_id and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'RATE_LIMIT: too many reports, slow down';
  end if;
  new.created_at := now(); new.resolved_at := null;
  new.reason := left(new.reason, 60); new.context := left(new.context, 200);
  return new;
end;
$$;

drop trigger if exists report_clean on public.reports;
create trigger report_clean before insert on public.reports
  for each row execute function public.clean_report();

create or replace function public.resolve_reports(p_player uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin(auth.uid()) then raise exception 'FORBIDDEN: admin only'; end if;
  update public.reports set resolved_at = now() where reported_id = p_player and resolved_at is null;
end;
$$;

create or replace function public.admin_report_queue()
returns table (
  id uuid, reason text, context text, created_at timestamptz,
  reporter_id uuid, reporter_name text,
  reported_id uuid, reported_name text,
  reported_banned_until timestamptz, reports_against int
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin(auth.uid()) then raise exception 'FORBIDDEN: admin only'; end if;
  return query
    select r.id, r.reason, r.context, r.created_at,
           r.reporter_id, rp.name, r.reported_id, tp.name, tp.banned_until,
           (select count(*)::int from public.reports x where x.reported_id = r.reported_id)
      from public.reports r
      left join public.profiles rp on rp.id = r.reporter_id
      left join public.profiles tp on tp.id = r.reported_id
     where r.resolved_at is null
     order by r.created_at desc
     limit 200;
end;
$$;

-- ============ TELEMETRY ============
-- Events could be filed under any other player's id.
drop policy if exists "anyone can emit analytics" on public.analytics_events;
create policy "anyone can emit analytics"
  on public.analytics_events for insert
  with check (user_id is null or user_id = (select auth.uid()));
drop policy if exists "anyone can report a client error" on public.client_errors;
create policy "anyone can report a client error"
  on public.client_errors for insert
  with check (user_id is null or user_id = (select auth.uid()));

-- one bad deploy, or one bad actor, must not fill the disk with the same error
create or replace function public.trim_client_errors()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select count(*) from (select 1 from public.client_errors
       where created_at > now() - interval '1 minute' limit 200) x) >= 200 then
    return null;
  end if;
  new.created_at := now();
  new.message := left(new.message, 500);
  new.stack   := left(new.stack, 2000);
  new.url     := left(new.url, 300);
  new.user_agent := left(new.user_agent, 300);
  return new;
end;
$$;

-- ============ DATA RIGHTS ============
create or replace function public.export_my_data()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'AUTH: sign in required'; end if;
  return jsonb_build_object(
    'exported_at', now(),
    'profile',      (select to_jsonb(p) from public.profiles p where p.id = uid),
    'lfg_posts',    coalesce((select jsonb_agg(to_jsonb(l)) from public.lfg_posts l where l.user_id = uid), '[]'),
    'missions',     coalesce((select jsonb_agg(to_jsonb(m)) from public.missions m where m.user_id = uid), '[]'),
    'xp_events',    coalesce((select jsonb_agg(to_jsonb(x)) from public.xp_events x where x.user_id = uid), '[]'),
    'squads',       coalesce((select jsonb_agg(to_jsonb(s)) from public.squad_members s where s.user_id = uid), '[]'),
    'endorsements_received', coalesce((select jsonb_agg(to_jsonb(e)) from public.endorsements e where e.to_user = uid), '[]'),
    'endorsements_given',    coalesce((select jsonb_agg(to_jsonb(e)) from public.endorsements e where e.from_user = uid), '[]'),
    'invites',      coalesce((select jsonb_agg(to_jsonb(i)) from public.invites i where uid in (i.from_user, i.to_user)), '[]'),
    'tournaments',  coalesce((select jsonb_agg(to_jsonb(t)) from public.tournament_registrations t where t.user_id = uid), '[]'),
    'reports_filed', coalesce((select jsonb_agg(to_jsonb(r)) from public.reports r where r.reporter_id = uid), '[]'),
    'analytics',    coalesce((select jsonb_agg(to_jsonb(a)) from public.analytics_events a where a.user_id = uid), '[]'),
    'blocks',       coalesce((select jsonb_agg(to_jsonb(b)) from public.blocks b where b.blocker_id = uid), '[]')
  );
end;
$$;

-- ============ WHO MAY CALL WHAT ============
drop function if exists public.join_lfg(uuid);
drop function if exists public.join_squad_session(uuid, text);
drop function if exists public.award_xp(int, text, text);
drop function if exists public.unlock_achievement(text);

-- The deploy reads this and refuses to ship a site the database cannot serve.
create or replace function public.schema_version()
returns int language sql immutable as $$ select 2 $$;

-- Supabase grants new functions to the API roles by name, so "revoke from public"
-- alone leaves them callable. Close everything, then open what the site uses.
do $$
declare
  f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p
            where p.pronamespace = 'public'::regnamespace
              and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;

grant execute on function public.schema_version() to anon, authenticated;
-- used inside policies, so the caller's role needs them
grant execute on function public.is_admin(uuid), public.is_banned(uuid), public.in_squad(uuid) to anon, authenticated;
-- used by triggers that run as the caller
grant execute on function public.contains_blocked_word(text) to anon, authenticated;
grant execute on function
  public.take_seat(uuid, uuid), public.leave_squad(uuid), public.set_ready(uuid), public.squad_room(uuid),
  public.my_lobby(), public.find_players(int), public.invite_player(uuid), public.answer_invite(uuid, boolean),
  public.set_ban(uuid, timestamptz), public.resolve_reports(uuid), public.admin_report_queue(),
  public.admin_metrics(int), public.export_my_data(), public.delete_my_account()
  to authenticated;

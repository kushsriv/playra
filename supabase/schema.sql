-- PLAYRA — Supabase schema
-- Run this once in your project's SQL Editor (Supabase Dashboard → SQL Editor → New query).
-- Safe to re-run: every statement is idempotent.

-- ============ PROFILES ============
-- One row per authenticated player. Mirrors the client-side `S` state object.
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null default 'Recruit',
  avatar text not null default '⚡',
  games text[] not null default '{}',
  langs text[] not null default '{}',
  styles text[] not null default '{}',
  goals text[] not null default '{}',
  level int not null default 1,
  xp int not null default 0,
  xp_need int not null default 100,
  quests jsonb not null default '{}',
  achievements text[] not null default '{first}',
  mood_idx int not null default 0,
  onboarded boolean not null default false,
  discord_handle text not null default '',
  updated_at timestamptz not null default now()
);

-- safe to run on an existing deployment
alter table public.profiles add column if not exists discord_handle text not null default '';

alter table public.profiles enable row level security;

drop policy if exists "profiles are viewable by everyone" on public.profiles;
drop policy if exists "profiles are readable by their owner" on public.profiles;
-- A row holds the Discord handle, age bracket and moderation flags, so only its
-- owner reads it. Everyone else gets find_players() or squad_room() below.
create policy "profiles are readable by their owner"
  on public.profiles for select
  using (auth.uid() = id);

drop policy if exists "users can insert their own profile" on public.profiles;
create policy "users can insert their own profile"
  on public.profiles for insert
  with check (auth.uid() = id);

drop policy if exists "users can update their own profile" on public.profiles;
create policy "users can update their own profile"
  on public.profiles for update
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- ============ LFG POSTS ============
-- Live "looking for group" broadcasts. Rows disappear from the feed once expires_at passes
-- (the client filters expired rows; nothing here deletes them automatically).
create table if not exists public.lfg_posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  author_name text not null,
  game text not null,
  title text not null,
  tags text[] not null default '{}',
  slots int not null default 5,
  filled int not null default 1,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

alter table public.lfg_posts enable row level security;

drop policy if exists "lfg posts are viewable by everyone" on public.lfg_posts;
create policy "lfg posts are viewable by everyone"
  on public.lfg_posts for select
  using (true);

drop policy if exists "authenticated users can post lfg" on public.lfg_posts;
create policy "authenticated users can post lfg"
  on public.lfg_posts for insert
  to authenticated
  with check (auth.uid() = user_id);

-- seats and author are the database's to change, so nobody edits a post directly
drop policy if exists "users can update their own lfg posts" on public.lfg_posts;

drop policy if exists "users can delete their own lfg posts" on public.lfg_posts;
create policy "users can delete their own lfg posts"
  on public.lfg_posts for delete
  using (auth.uid() = user_id);

create index if not exists lfg_posts_expires_at_idx on public.lfg_posts (expires_at);

-- The forms limit what you can type; a script calling the API skips the forms.
create or replace function public.short_list(items text[])
returns text[] language sql immutable as $$
  select coalesce(array_agg(left(x, 40)), '{}') from (select x from unnest(items) x where x is not null limit 6) t;
$$;

-- ============ POSTING ============
-- The client picks game, title, tags, slots and a start time. The rest is ours.
create or replace function public.clean_lfg_post()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null then
    perform pg_advisory_xact_lock(hashtextextended(new.user_id::text, 0));
    if exists (select 1 from public.my_seat()) then raise exception 'SEATED: leave your squad first'; end if;
  end if;
  new.created_at := now();
  new.filled     := 1;
  new.title      := left(new.title, 90);
  new.game       := left(new.game, 40);
  new.tags       := public.short_list(new.tags);
  new.slots      := greatest(2, least(10, new.slots));
  new.expires_at := least(new.expires_at, now() + interval '4 hours');
  new.author_name := (select name from public.profiles where id = new.user_id);
  return new;
end;
$$;

-- triggers fire in name order, so this runs before the rate limit reads created_at
drop trigger if exists lfg_clean on public.lfg_posts;
create trigger lfg_clean
  before insert on public.lfg_posts
  for each row execute function public.clean_lfg_post();

-- ============ ENDORSEMENTS ============
-- One row per (endorser, target, trait). A player can give the same trait
-- to the same target only once — re-endorsing just no-ops (see the unique
-- index below), so counts reflect distinct endorsers, not repeat clicks.
create table if not exists public.endorsements (
  id uuid primary key default gen_random_uuid(),
  from_user uuid not null references public.profiles(id) on delete cascade,
  to_user uuid not null references public.profiles(id) on delete cascade,
  trait text not null,
  created_at timestamptz not null default now(),
  constraint no_self_endorse check (from_user <> to_user)
);

create unique index if not exists endorsements_unique_idx
  on public.endorsements (from_user, to_user, trait);

-- shown on someone else's card, so only the words the site offers (ENDORSE in js/app.js)
alter table public.endorsements drop constraint if exists known_trait;
alter table public.endorsements add constraint known_trait check (trait in
  ('Communication','Clutch','Leadership','Patient','Funny','Teacher','Reliable','No toxicity')) not valid;

alter table public.endorsements enable row level security;

drop policy if exists "endorsements are viewable by everyone" on public.endorsements;
create policy "endorsements are viewable by everyone"
  on public.endorsements for select
  using (true);

drop policy if exists "authenticated users can give endorsements" on public.endorsements;
create policy "authenticated users can give endorsements"
  on public.endorsements for insert
  to authenticated
  with check (auth.uid() = from_user);

-- ============ RATE LIMITING ============
-- Defense in depth: the client already throttles LFG broadcasts in the
-- UI (a posting-in-flight guard), but nothing stops a script hitting the
-- REST API directly. Caps each user to 5 LFG posts per rolling 60s.
create or replace function public.enforce_lfg_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  recent_count int;
begin
  select count(*) into recent_count
    from public.lfg_posts
   where user_id = new.user_id
     and created_at > now() - interval '60 seconds';
  if recent_count >= 5 then
    raise exception 'RATE_LIMIT: too many LFG posts, slow down';
  end if;
  return new;
end;
$$;

drop trigger if exists lfg_rate_limit_trigger on public.lfg_posts;
create trigger lfg_rate_limit_trigger
  before insert on public.lfg_posts
  for each row execute function public.enforce_lfg_rate_limit();

-- ============ SERVER-SIDE MODERATION ============
-- Mirrors js/app.js's BLOCKLIST. This is defense in depth so a client
-- that bypasses the UI (or hits the REST API directly) can't post
-- around the client-side check — NOT a substitute for a real moderation
-- pipeline (Perspective API etc. — see DEPLOYMENT_ROADMAP.md Phase 1.2).
-- It only catches exact-word matches, same limitation as the client list.
create or replace function public.contains_blocked_word(input text)
returns boolean
language sql
immutable
as $$
  select input ~* '\y(fuck|shit|bitch|nigger|faggot|cunt|asshole|whore|slut|retard|rape)\y';
$$;

create or replace function public.enforce_clean_lfg_title()
returns trigger
language plpgsql
as $$
begin
  if public.contains_blocked_word(concat_ws(' ', new.title, new.game, array_to_string(new.tags, ' '))) then
    raise exception 'MODERATION: LFG post contains blocked language';
  end if;
  return new;
end;
$$;

drop trigger if exists lfg_moderation_trigger on public.lfg_posts;
create trigger lfg_moderation_trigger
  before insert or update on public.lfg_posts
  for each row execute function public.enforce_clean_lfg_title();

create or replace function public.enforce_clean_profile_name()
returns trigger
language plpgsql
as $$
begin
  if public.contains_blocked_word(concat_ws(' ', new.name, new.avatar, array_to_string(new.games || new.langs || new.styles || new.goals, ' '))) then
    raise exception 'MODERATION: gamer card contains blocked language';
  end if;
  return new;
end;
$$;

drop trigger if exists profile_moderation_trigger on public.profiles;
create trigger profile_moderation_trigger
  before insert or update on public.profiles
  for each row execute function public.enforce_clean_profile_name();

-- ============ REPORTS ============
-- Minimum viable safety valve: captures reports for manual review in the
-- Supabase dashboard. No automated action (auto-hide, auto-ban) yet —
-- see DEPLOYMENT_ROADMAP.md Phase 1.3 for what a fuller version needs.
create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  reported_id uuid not null references public.profiles(id) on delete cascade,
  context text not null default '',
  reason text not null,
  created_at timestamptz not null default now(),
  constraint no_self_report check (reporter_id <> reported_id)
);

alter table public.reports enable row level security;

drop policy if exists "users can file reports" on public.reports;
create policy "users can file reports"
  on public.reports for insert
  to authenticated
  with check (auth.uid() = reporter_id);

drop policy if exists "users can see their own filed reports" on public.reports;
create policy "users can see their own filed reports"
  on public.reports for select
  using (auth.uid() = reporter_id);

-- ============ REALTIME ============
-- Broadcast INSERT/UPDATE/DELETE on lfg_posts to subscribed clients.
-- Postgres has no "ADD TABLE IF NOT EXISTS" for publications, so this
-- wraps it in a block that swallows the "already a member" error —
-- without this, re-running the script on a project where realtime was
-- already enabled throws 42710 and (since Supabase's SQL Editor runs
-- the whole paste as one implicit transaction) rolls back everything
-- else in this file along with it, silently.
do $$
begin
  alter publication supabase_realtime add table public.lfg_posts;
exception when duplicate_object then
  null;
end $$;

-- ============ HOUSEKEEPING ============
-- Optional: a cron-free cleanup you can run periodically (Supabase → Database → Cron, or manually)
-- to drop long-expired posts instead of just hiding them client-side.
-- delete from public.lfg_posts where expires_at < now() - interval '1 day';

-- ============================================================================
-- ============ PHASE 2: INTEGRITY, SESSIONS, CONTENT, MODERATION =============
-- Everything below turns PLAYRA from "a demo with a database" into something
-- that survives real users. Still safe to re-run top to bottom.
-- ============================================================================

-- ============ ADMIN / BAN PRIMITIVES ============
-- Both are plain columns on profiles. is_admin is never settable by a client:
-- the progression guard below rejects any client-side change to it, so the
-- only way in is the Supabase dashboard / service role.
alter table public.profiles add column if not exists is_admin boolean not null default false;
alter table public.profiles add column if not exists banned_until timestamptz;

-- security definer so policies can call it without tripping over profiles' own
-- RLS (a policy that selects from the table it protects would recurse).
create or replace function public.is_admin(uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select is_admin from public.profiles where id = uid), false);
$$;

create or replace function public.is_banned(uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select banned_until > now() from public.profiles where id = uid), false);
$$;

grant execute on function public.is_admin(uuid) to authenticated;
grant execute on function public.is_banned(uuid) to authenticated;

-- ============ PROGRESSION LOCKDOWN ============
-- P0 fix. Previously the client upserted its own level/xp, and the profiles
-- UPDATE policy let it: anyone could open devtools and set level 999, which
-- made the whole reputation surface meaningless.
--
-- Now level/xp/xp_need/achievements/is_admin/banned_until are server-owned.
-- The guard below rejects client writes to them; the only legitimate path is
-- award_xp(), which sets a transaction-local flag the guard recognises.
create table if not exists public.xp_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  event_key text,
  amount int not null,
  reason text not null default '',
  created_at timestamptz not null default now()
);

-- one-shot awards (quests, achievements, "first time you did X") pass an
-- event_key; this index is what makes re-awarding them a no-op.
create unique index if not exists xp_events_once_idx
  on public.xp_events (user_id, event_key) where event_key is not null;
create index if not exists xp_events_recent_idx on public.xp_events (user_id, created_at);

alter table public.xp_events enable row level security;

drop policy if exists "users can see their own xp events" on public.xp_events;
create policy "users can see their own xp events"
  on public.xp_events for select
  using (auth.uid() = user_id or public.is_admin(auth.uid()));

create or replace function public.guard_profile_progression()
returns trigger
language plpgsql
as $$
begin
  -- award_xp() and other trusted server paths set this for their transaction
  if coalesce(current_setting('playra.trusted', true), '') = 'on' then
    return new;
  end if;
  -- direct database access (Supabase SQL editor, service role, migrations) is
  -- already privileged. PostgREST always connects as anon/authenticated, so a
  -- browser client can never reach this branch -- but without it there is no
  -- way to appoint the first admin or hand-correct a row.
  if current_user in ('postgres', 'supabase_admin', 'service_role') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    -- a fresh profile always starts at the bottom, whatever the client sent
    new.level := 1; new.xp := 0; new.xp_need := 100;
    new.achievements := '{first}';
    new.is_admin := false; new.banned_until := null;
    return new;
  end if;

  if new.level       is distinct from old.level
  or new.xp          is distinct from old.xp
  or new.xp_need     is distinct from old.xp_need
  or new.achievements is distinct from old.achievements then
    raise exception 'PROGRESSION: level, xp and achievements are server-controlled';
  end if;
  if new.is_admin is distinct from old.is_admin
  or new.banned_until is distinct from old.banned_until then
    raise exception 'PROGRESSION: moderation flags are server-controlled';
  end if;
  -- the age group decides who can meet whom, so it is answered once
  new.age_bracket := coalesce(old.age_bracket, new.age_bracket);
  return new;
end;
$$;

drop trigger if exists profile_progression_guard on public.profiles;
create trigger profile_progression_guard
  before insert or update on public.profiles
  for each row execute function public.guard_profile_progression();

-- The only way XP moves, and no client can call it: every award is made by the
-- function or trigger that saw the deed happen. The key makes it pay once.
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
  -- posting is a real deed but a free one, so the daily cap is what stops farming
  if not found or p_amount + (select coalesce(sum(e.amount), 0) from public.xp_events e
       where e.user_id = p_user and e.created_at > now() - interval '24 hours') > 500 then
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

-- Goals can be done again every day, and the day turns over at 00:00 UTC.
create or replace function public.goal_key(p_goal text)
returns text language sql stable as
$$ select 'quest:' || p_goal || ':' || (now() at time zone 'utc')::date $$;

-- The site calls this after a deed to pick up the new totals. What the caller
-- claims to have earned is ignored. For the invite goal it checks that an
-- invite went out today; only the 90% fit is taken on trust.
create or replace function public.award_xp(p_amount int, p_reason text default '', p_event_key text default null)
returns public.profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  prof public.profiles;
begin
  if auth.uid() is null then raise exception 'AUTH: sign in required'; end if;
  if p_event_key = 'quest:q4' and exists (select 1 from public.invites
       where from_user = auth.uid() and created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc') then
    perform public.grant_xp(auth.uid(), 20, 'Goal done: invite', public.goal_key('q4'));
  end if;
  select * into prof from public.profiles where id = auth.uid();
  return prof;
end;
$$;

drop function if exists public.unlock_achievement(text);

revoke all on function public.award_xp(int, text, text) from public;
grant execute on function public.award_xp(int, text, text) to authenticated;

-- ============ SQUAD SESSIONS ============
-- Squad rooms used to be realtime presence and nothing else: refresh the page
-- and the room never existed. That left no record of who actually played
-- together, which is what endorsements are supposed to be built on.
create table if not exists public.squad_sessions (
  id uuid primary key default gen_random_uuid(),
  post_id uuid references public.lfg_posts(id) on delete set null,
  game text not null default '',
  title text not null default '',
  created_at timestamptz not null default now()
);

create unique index if not exists squad_sessions_post_idx
  on public.squad_sessions (post_id) where post_id is not null;

create table if not exists public.squad_members (
  session_id uuid not null references public.squad_sessions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null default '',
  joined_at timestamptz not null default now(),
  primary key (session_id, user_id)
);

create index if not exists squad_members_user_idx on public.squad_members (user_id);

alter table public.squad_sessions enable row level security;
alter table public.squad_members enable row level security;

alter table public.squad_members add column if not exists ready_at timestamptz;
-- Someone who played and left gives the seat back but can still be endorsed.
alter table public.squad_members add column if not exists left_at timestamptz;

-- a policy on squad_members that reads squad_members is infinite recursion, which
-- Postgres refuses, so the lookup lives in a definer function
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

drop policy if exists "squad sessions readable by members" on public.squad_sessions;
create policy "squad sessions readable by members"
  on public.squad_sessions for select
  using (public.is_admin(auth.uid()) or public.in_squad(id));

drop policy if exists "squad membership readable by teammates" on public.squad_members;
create policy "squad membership readable by teammates"
  on public.squad_members for select
  using (public.is_admin(auth.uid()) or public.in_squad(session_id));

-- Writes go exclusively through join_lfg, set_ready and leave_squad, so there are
-- no INSERT policies here on purpose: a client cannot fabricate a shared session
-- (and therefore cannot fabricate the right to endorse someone).
drop function if exists public.join_squad_session(uuid, text);

-- ============ JOINING ============
-- A seat is a squad_members row nobody has left, and filled is the number of
-- them. A player holds one seat in one squad until they leave or its lobby
-- starts; hosting counts. Asking again returns the same seat. No row back means
-- the squad is full, over or gone.
create or replace function public.my_seat()
returns setof public.lfg_posts
language sql
stable
security definer
set search_path = public
as $$
  select p.* from public.lfg_posts p
   where p.expires_at > now() and (p.user_id = auth.uid() or exists (
     select 1 from public.squad_members m join public.squad_sessions s on s.id = m.session_id
      where s.post_id = p.id and m.user_id = auth.uid() and m.left_at is null))
   order by p.created_at desc limit 1;
$$;
revoke all on function public.my_seat() from public, anon;
grant execute on function public.my_seat() to authenticated;

create or replace function public.join_lfg(post_id uuid)
returns setof public.lfg_posts
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  uid uuid := auth.uid();
  post public.lfg_posts;
  sid uuid;
begin
  if uid is null then raise exception 'AUTH: sign in required'; end if;
  if public.is_banned(uid) then raise exception 'BANNED: account suspended'; end if;

  -- two joins sent at once by the same player take turns, so the second sees the first
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 0));
  -- and this one makes two players racing for the last seat take turns
  select * into post from public.lfg_posts
   where id = join_lfg.post_id and expires_at > now() for update;
  if not found then return; end if;

  insert into public.squad_sessions (post_id, game, title)
  values (post.id, post.game, post.title)
  on conflict (post_id) where post_id is not null do nothing;
  select id into sid from public.squad_sessions where post_id = post.id;
  insert into public.squad_members (session_id, user_id, name)
  values (sid, post.user_id, post.author_name) on conflict do nothing;

  if not exists (select 1 from public.squad_members where session_id = sid and user_id = uid and left_at is null) then
    if exists (select 1 from public.my_seat()) then raise exception 'SEATED: leave your squad first'; end if;
    if (select count(*) from public.squad_members where session_id = sid and left_at is null) >= post.slots then return; end if;
    -- pressing ready swaps handles, so everyone here must be someone the caller may meet
    if exists (select 1 from public.squad_members m where m.session_id = sid and m.left_at is null and not public.may_meet(m.user_id)) then
      raise exception 'GONE: that lobby is not open to you';
    end if;
    insert into public.squad_members (session_id, user_id, name)
    select sid, uid, name from public.profiles where id = uid
    on conflict (session_id, user_id) do update set left_at = null, ready_at = null, joined_at = now();
    if not found then raise exception 'AUTH: finish your gamer card first'; end if;
    perform public.grant_xp(uid, 40, 'Took a seat', 'seat:' || sid);
    perform public.grant_xp(uid, 40, 'Goal done: take a seat', public.goal_key('q1'));
  end if;

  return query select * from public.count_seats(post.id);
end;
$$;

create or replace function public.count_seats(p_post uuid)
returns setof public.lfg_posts
language sql
security definer
set search_path = public
as $$
  update public.lfg_posts p
     set filled = (select least(p.slots, count(*)) from public.squad_members m
                     join public.squad_sessions s on s.id = m.session_id
                    where s.post_id = p.id and m.left_at is null)
   where p.id = p_post
  returning *;
$$;

revoke all on function public.join_lfg(uuid) from public;
grant execute on function public.join_lfg(uuid) to authenticated;

-- Everything the room shows, for someone sitting in it. A handle is only handed
-- over between two players who have both pressed ready.
create or replace function public.squad_room(p_post uuid)
returns jsonb
language plpgsql   -- not sql: may_meet() is created further down
stable
security definer
set search_path = public
as $$
begin return (
  select jsonb_build_object('session', s.id, 'members', (
      select jsonb_agg(jsonb_build_object(
               'key', m.user_id, 'name', p.name, 'avatar', p.avatar, 'ready', m.ready_at is not null,
               'discord', case when me.ready_at is not null and m.ready_at is not null
                 and (m.user_id = me.user_id or public.may_meet(m.user_id)) then p.discord_handle end)
             order by m.joined_at, m.user_id)
        from public.squad_members m join public.profiles p on p.id = m.user_id
       where m.session_id = s.id and m.left_at is null))
    from public.squad_sessions s
    join public.squad_members me on me.session_id = s.id and me.user_id = auth.uid() and me.left_at is null
   where s.post_id = p_post and not public.is_banned(auth.uid()));
end;
$$;

create or replace function public.set_ready(p_post uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  sid uuid;
  mate record;
begin
  if public.is_banned(uid) then raise exception 'BANNED: account suspended'; end if;
  -- the lock lets the last two players to press ready see each other
  select id into sid from public.squad_sessions where post_id = p_post for update;
  if not exists (select 1 from public.squad_members where session_id = sid and user_id = uid and left_at is null) then
    raise exception 'GONE: you are not in that squad';
  end if;
  update public.squad_members set ready_at = now() where session_id = sid and user_id = uid and ready_at is null;
  if not found then return; end if;   -- pressing it again tomorrow is not a new ready check
  perform public.grant_xp(uid, 25, 'Goal done: ready check', public.goal_key('q3'));
  for mate in
    select a.user_id, count(distinct a.session_id) as squads, count(distinct b.user_id) as players
      from public.squad_members a
      join public.squad_members b on b.session_id = a.session_id and b.user_id <> a.user_id and b.ready_at is not null
     where a.ready_at is not null
       and a.user_id in (select user_id from public.squad_members where session_id = sid)
     group by a.user_id
  loop
    if mate.squads >= 10 then perform public.grant_achievement(mate.user_id, 'regular'); end if;
    if mate.players >= 25 then perform public.grant_achievement(mate.user_id, 'crew'); end if;
  end loop;
  if (select count(*) > 1 and bool_and(ready_at is not null) from public.squad_members where session_id = sid and left_at is null) then
    perform public.grant_achievement(user_id, 'clutch') from public.squad_members where session_id = sid and left_at is null;
  end if;
end;
$$;

-- Hands back a seat that was never confirmed. Once ready it stays: the squad has
-- your handle by then, and endorsements rest on that record.
create or replace function public.leave_squad(p_post uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform 1 from public.lfg_posts where id = p_post for update;
  -- without its host there is no squad: the post comes down
  update public.lfg_posts set expires_at = now() where id = p_post and user_id = auth.uid() and expires_at > now();
  if found then return; end if;
  update public.squad_members m set left_at = now()
    from public.squad_sessions s
   where s.id = m.session_id and s.post_id = p_post and m.user_id = auth.uid() and m.left_at is null;
  if not found then return; end if;
  -- someone who never pressed ready did not play, so there is nothing to endorse
  delete from public.squad_members m using public.squad_sessions s
   where s.id = m.session_id and s.post_id = p_post and m.user_id = auth.uid() and m.ready_at is null;
  perform public.count_seats(p_post);
end;
$$;

revoke all on function public.squad_room(uuid), public.set_ready(uuid), public.leave_squad(uuid) from public, anon;
grant execute on function public.squad_room(uuid), public.set_ready(uuid), public.leave_squad(uuid) to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.squad_members;
exception when duplicate_object then
  null;
end $$;

-- ============ ENDORSEMENT GATE ============
-- The Gamer Card claims "endorsements come only from completed sessions —
-- every badge was given by a real teammate." Nothing enforced that; you could
-- endorse a stranger straight off the recommendations grid. Now the database
-- requires the two accounts to have actually shared a squad.
create or replace function public.enforce_endorsement_shared_session()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1
      from public.squad_members a
      join public.squad_members b on a.session_id = b.session_id
     where a.user_id = new.from_user
       and b.user_id = new.to_user
  ) then
    raise exception 'ENDORSE_GATE: you can only endorse someone you have squadded with';
  end if;
  return new;
end;
$$;

drop trigger if exists endorsement_session_gate on public.endorsements;
create trigger endorsement_session_gate
  before insert on public.endorsements
  for each row execute function public.enforce_endorsement_shared_session();

-- ============ MISSIONS ============
-- The Mission Marketplace was nine hardcoded rows in app.js. It is a headline
-- feature with its own nav entry, so it gets a real table with the same
-- protections LFG posts have: rate limit, moderation, ban check.
create table if not exists public.missions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  author_name text not null default 'Operator',
  game text not null,
  goal text not null,
  description text not null default '',
  difficulty int not null default 3 check (difficulty between 1 and 5),
  status text not null default 'open' check (status in ('open','closed')),
  created_at timestamptz not null default now()
);

create index if not exists missions_created_idx on public.missions (created_at desc);

create table if not exists public.mission_accepts (
  mission_id uuid not null references public.missions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (mission_id, user_id)
);

alter table public.missions enable row level security;
alter table public.mission_accepts enable row level security;

drop policy if exists "missions are viewable by everyone" on public.missions;
create policy "missions are viewable by everyone"
  on public.missions for select using (true);

drop policy if exists "authenticated users can post missions" on public.missions;
create policy "authenticated users can post missions"
  on public.missions for insert to authenticated
  with check (auth.uid() = user_id and not public.is_banned(auth.uid()));

drop policy if exists "users can update their own missions" on public.missions;
create policy "users can update their own missions"
  on public.missions for update
  using (auth.uid() = user_id or public.is_admin(auth.uid()))
  with check (auth.uid() = user_id or public.is_admin(auth.uid()));

drop policy if exists "users can delete their own missions" on public.missions;
create policy "users can delete their own missions"
  on public.missions for delete
  using (auth.uid() = user_id or public.is_admin(auth.uid()));

drop policy if exists "mission accepts are viewable by everyone" on public.mission_accepts;
create policy "mission accepts are viewable by everyone"
  on public.mission_accepts for select using (true);

drop policy if exists "authenticated users can accept missions" on public.mission_accepts;
create policy "authenticated users can accept missions"
  on public.mission_accepts for insert to authenticated
  with check (auth.uid() = user_id and not public.is_banned(auth.uid()));

drop policy if exists "users can withdraw their mission accept" on public.mission_accepts;
create policy "users can withdraw their mission accept"
  on public.mission_accepts for delete using (auth.uid() = user_id);

create or replace function public.enforce_mission_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  recent_count int;
begin
  select count(*) into recent_count
    from public.missions
   where user_id = new.user_id
     and created_at > now() - interval '60 seconds';
  if recent_count >= 3 then
    raise exception 'RATE_LIMIT: too many missions, slow down';
  end if;
  return new;
end;
$$;

drop trigger if exists mission_rate_limit_trigger on public.missions;
create trigger mission_rate_limit_trigger
  before insert on public.missions
  for each row execute function public.enforce_mission_rate_limit();

create or replace function public.enforce_clean_mission()
returns trigger
language plpgsql
as $$
begin
  if public.contains_blocked_word(concat_ws(' ', new.goal, new.description, new.game)) then
    raise exception 'MODERATION: mission contains blocked language';
  end if;
  return new;
end;
$$;

drop trigger if exists mission_moderation_trigger on public.missions;
create trigger mission_moderation_trigger
  before insert or update on public.missions
  for each row execute function public.enforce_clean_mission();

-- ============ TOURNAMENTS ============
-- Previously four hardcoded rows advertising real prize money, where REGISTER
-- only granted XP. Now organiser-owned rows with real registrations.
-- Bracket/seeding logic is deliberately out of scope.
create table if not exists public.tournaments (
  id uuid primary key default gen_random_uuid(),
  organiser_id uuid references public.profiles(id) on delete set null,
  game text not null,
  name text not null,
  requirements text not null default '',
  prize text not null default '',
  starts_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists tournaments_starts_idx on public.tournaments (starts_at);

create table if not exists public.tournament_registrations (
  tournament_id uuid not null references public.tournaments(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (tournament_id, user_id)
);

alter table public.tournaments enable row level security;
alter table public.tournament_registrations enable row level security;

drop policy if exists "tournaments are viewable by everyone" on public.tournaments;
create policy "tournaments are viewable by everyone"
  on public.tournaments for select using (true);

-- Creating tournaments is an admin action: they advertise prize money, so a
-- random signed-in account must not be able to publish one.
drop policy if exists "admins manage tournaments" on public.tournaments;
create policy "admins manage tournaments"
  on public.tournaments for all
  using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));

drop policy if exists "registrations are viewable by everyone" on public.tournament_registrations;
create policy "registrations are viewable by everyone"
  on public.tournament_registrations for select using (true);

drop policy if exists "authenticated users can register" on public.tournament_registrations;
create policy "authenticated users can register"
  on public.tournament_registrations for insert to authenticated
  with check (auth.uid() = user_id and not public.is_banned(auth.uid()));

drop policy if exists "users can withdraw their registration" on public.tournament_registrations;
create policy "users can withdraw their registration"
  on public.tournament_registrations for delete using (auth.uid() = user_id);

-- ============ BLOCKS ============
-- Someone being harassed previously had exactly one option: file a report that
-- nobody could read. Blocking is the immediate self-serve remedy.
create table if not exists public.blocks (
  blocker_id uuid not null references public.profiles(id) on delete cascade,
  blocked_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint no_self_block check (blocker_id <> blocked_id)
);

alter table public.blocks enable row level security;

drop policy if exists "users can see their own blocks" on public.blocks;
create policy "users can see their own blocks"
  on public.blocks for select using (auth.uid() = blocker_id);

drop policy if exists "users can block" on public.blocks;
create policy "users can block"
  on public.blocks for insert to authenticated
  with check (auth.uid() = blocker_id);

drop policy if exists "users can unblock" on public.blocks;
create policy "users can unblock"
  on public.blocks for delete using (auth.uid() = blocker_id);

-- ============ BAN ENFORCEMENT ON EXISTING TABLES ============
-- The original insert policies only checked identity. A banned account could
-- still post LFG and endorse people, so ban was a label with no teeth.
drop policy if exists "authenticated users can post lfg" on public.lfg_posts;
create policy "authenticated users can post lfg"
  on public.lfg_posts for insert to authenticated
  with check (auth.uid() = user_id and not public.is_banned(auth.uid()));

drop policy if exists "authenticated users can give endorsements" on public.endorsements;
create policy "authenticated users can give endorsements"
  on public.endorsements for insert to authenticated
  with check (auth.uid() = from_user and not public.is_banned(auth.uid()));

-- Admins need to be able to clear out content, and to read the report queue
-- they are supposed to action.
drop policy if exists "users can delete their own lfg posts" on public.lfg_posts;
create policy "users can delete their own lfg posts"
  on public.lfg_posts for delete
  using (auth.uid() = user_id or public.is_admin(auth.uid()));

drop policy if exists "users can see their own filed reports" on public.reports;
create policy "users can see their own filed reports"
  on public.reports for select
  using (auth.uid() = reporter_id or public.is_admin(auth.uid()));

-- Moderator actions. Both are admin-gated inside the function body, so the
-- grant to authenticated is safe: a non-admin calling them just gets an error.
create or replace function public.set_ban(target uuid, until timestamptz)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin(auth.uid()) then
    raise exception 'FORBIDDEN: admin only';
  end if;
  perform set_config('playra.trusted', 'on', true);
  update public.profiles set banned_until = until where id = target;
end;
$$;

revoke all on function public.set_ban(uuid, timestamptz) from public;
grant execute on function public.set_ban(uuid, timestamptz) to authenticated;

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
  if not public.is_admin(auth.uid()) then
    raise exception 'FORBIDDEN: admin only';
  end if;
  return query
    select r.id, r.reason, r.context, r.created_at,
           r.reporter_id, rp.name, r.reported_id, tp.name, tp.banned_until,
           (select count(*)::int from public.reports x where x.reported_id = r.reported_id)
      from public.reports r
      left join public.profiles rp on rp.id = r.reporter_id
      left join public.profiles tp on tp.id = r.reported_id
     order by r.created_at desc
     limit 200;
end;
$$;

revoke all on function public.admin_report_queue() from public;
grant execute on function public.admin_report_queue() to authenticated;

-- ============ ACCOUNT DELETION & EXPORT ============
-- PLAYRA targets Indian players; the DPDP Act expects both erasure and access.
-- There was previously no way for a user to leave or to see what was held.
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
    'lfg_posts',    coalesce((select jsonb_agg(to_jsonb(l)) from public.lfg_posts l where l.user_id = uid), '[]'::jsonb),
    'missions',     coalesce((select jsonb_agg(to_jsonb(m)) from public.missions m where m.user_id = uid), '[]'::jsonb),
    'xp_events',    coalesce((select jsonb_agg(to_jsonb(x)) from public.xp_events x where x.user_id = uid), '[]'::jsonb),
    'squads',       coalesce((select jsonb_agg(to_jsonb(s)) from public.squad_members s where s.user_id = uid), '[]'::jsonb),
    'endorsements_received', coalesce((select jsonb_agg(to_jsonb(e)) from public.endorsements e where e.to_user = uid), '[]'::jsonb),
    'invites',      coalesce((select jsonb_agg(to_jsonb(i)) from public.invites i
                               where i.from_user = uid or i.to_user = uid), '[]'::jsonb),
    'blocks',       coalesce((select jsonb_agg(to_jsonb(b)) from public.blocks b where b.blocker_id = uid), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.export_my_data() from public;
grant execute on function public.export_my_data() to authenticated;

-- Deleting the auth user cascades to profiles, and profiles cascades to
-- everything else, so this one statement erases the account completely.
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'AUTH: sign in required'; end if;
  -- the ban lives on the account, so deleting it would lift the ban
  if public.is_banned(uid) then raise exception 'BANNED: account suspended'; end if;
  delete from auth.users where id = uid;
end;
$$;

revoke all on function public.delete_my_account() from public;
grant execute on function public.delete_my_account() to authenticated;

-- ============ CLIENT ERROR REPORTING ============
-- Without this there is no way to know the deployed site is broken except a
-- user telling you. Insert-only for everyone; readable only by admins.
create table if not exists public.client_errors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  message text not null,
  stack text not null default '',
  url text not null default '',
  user_agent text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists client_errors_created_idx on public.client_errors (created_at desc);

alter table public.client_errors enable row level security;

drop policy if exists "anyone can report a client error" on public.client_errors;
create policy "anyone can report a client error"
  on public.client_errors for insert with check (user_id is null or user_id = auth.uid());

drop policy if exists "admins can read client errors" on public.client_errors;
create policy "admins can read client errors"
  on public.client_errors for select using (public.is_admin(auth.uid()));

create or replace function public.trim_client_errors()
returns trigger
language plpgsql
as $$
begin
  new.message := left(new.message, 500);
  new.stack   := left(new.stack, 2000);
  new.url     := left(new.url, 300);
  new.user_agent := left(new.user_agent, 300);
  return new;
end;
$$;

drop trigger if exists client_errors_trim on public.client_errors;
create trigger client_errors_trim
  before insert on public.client_errors
  for each row execute function public.trim_client_errors();

-- ============ HOUSEKEEPING ============
-- lfg_posts previously grew forever: expired rows were only hidden client-side.
create or replace function public.purge_expired()
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.lfg_posts where expires_at < now() - interval '1 day';
  delete from public.client_errors where created_at < now() - interval '30 days';
  delete from public.xp_events where created_at < now() - interval '90 days' and event_key is null;
$$;

-- pg_cron is available on Supabase but not enabled by default, and CREATE
-- EXTENSION needs privileges the SQL editor may not have on every plan. This
-- schedules the purge when it can and stays silent when it can't, so the rest
-- of the script never rolls back over it. If it is skipped, either enable
-- pg_cron under Database -> Extensions and re-run, or call
-- select public.purge_expired(); on a schedule of your own.
do $$
begin
  create extension if not exists pg_cron;
  perform cron.unschedule('playra-purge-expired')
    where exists (select 1 from cron.job where jobname = 'playra-purge-expired');
  perform cron.schedule('playra-purge-expired', '17 4 * * *', 'select public.purge_expired();');
exception when others then
  raise notice 'pg_cron unavailable (%), skipping scheduled purge', sqlerrm;
end $$;

-- ============ REALTIME (phase 2 tables) ============
do $$
begin
  alter publication supabase_realtime add table public.missions;
exception when duplicate_object then
  null;
end $$;

-- ============================================================================
-- ============ PHASE 3: COMMERCIAL READINESS ================================
-- Analytics, consent and age assurance. These exist because an acquirer or
-- investor cannot diligence engagement that was never measured, and cannot
-- accept a consumer product with no record of what users agreed to.
-- ============================================================================

-- ============ PRODUCT ANALYTICS ============
-- Append-only event stream. Deliberately NOT a third-party SDK: no data
-- leaves the user's own Supabase project, which keeps the privacy story
-- simple and means there is no processor agreement to negotiate later.
create table if not exists public.analytics_events (
  id bigserial primary key,
  user_id uuid references public.profiles(id) on delete set null,
  session_id text not null default '',
  event text not null,
  props jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create index if not exists analytics_event_time_idx on public.analytics_events (event, created_at desc);
create index if not exists analytics_user_time_idx  on public.analytics_events (user_id, created_at desc);

alter table public.analytics_events enable row level security;

-- insert-only for everyone (anonymous funnel steps happen before sign-in),
-- readable by admins only
drop policy if exists "anyone can emit analytics" on public.analytics_events;
create policy "anyone can emit analytics"
  on public.analytics_events for insert with check (user_id is null or user_id = auth.uid());

drop policy if exists "admins can read analytics" on public.analytics_events;
create policy "admins can read analytics"
  on public.analytics_events for select using (public.is_admin(auth.uid()));

-- clamp payloads at the database edge so a malformed or hostile client
-- cannot bloat the table
create or replace function public.trim_analytics()
returns trigger
language plpgsql
as $$
begin
  new.event := left(new.event, 60);
  new.session_id := left(new.session_id, 40);
  if pg_column_size(new.props) > 2000 then new.props := '{"_":"oversized"}'::jsonb; end if;
  return new;
end;
$$;

drop trigger if exists analytics_trim on public.analytics_events;
create trigger analytics_trim
  before insert on public.analytics_events
  for each row execute function public.trim_analytics();

-- The numbers an acquirer asks for on day one: active users, retention and
-- the activation funnel. Admin-gated inside the function body.
create or replace function public.admin_metrics(days int default 30)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  since timestamptz := now() - make_interval(days => greatest(1, least(365, days)));
begin
  if not public.is_admin(auth.uid()) then
    raise exception 'FORBIDDEN: admin only';
  end if;
  return jsonb_build_object(
    'window_days', days,
    'total_accounts',   (select count(*) from public.profiles),
    'onboarded',        (select count(*) from public.profiles where onboarded),
    'dau',              (select count(distinct user_id) from public.analytics_events
                          where created_at > now() - interval '1 day' and user_id is not null),
    'wau',              (select count(distinct user_id) from public.analytics_events
                          where created_at > now() - interval '7 days' and user_id is not null),
    'mau',              (select count(distinct user_id) from public.analytics_events
                          where created_at > since and user_id is not null),
    'lfg_posts',        (select count(*) from public.lfg_posts where created_at > since),
    'missions',         (select count(*) from public.missions where created_at > since),
    'squads_formed',    (select count(*) from public.squad_sessions where created_at > since),
    'endorsements',     (select count(*) from public.endorsements where created_at > since),
    'open_reports',     (select count(*) from public.reports),
    'funnel',           (select jsonb_object_agg(event, n) from (
                            select event, count(distinct coalesce(user_id::text, session_id)) as n
                              from public.analytics_events
                             where created_at > since
                               and event in ('landing_view','signin_started','onboard_started',
                                             'onboard_completed','lfg_posted','squad_joined')
                             group by event) f),
    'top_events',       (select jsonb_object_agg(event, n) from (
                            select event, count(*) as n from public.analytics_events
                             where created_at > since group by event order by n desc limit 15) t)
  );
end;
$$;

revoke all on function public.admin_metrics(int) from public;
grant execute on function public.admin_metrics(int) to authenticated;

-- ============ AGE ASSURANCE & CONSENT ============
-- PLAYRA is a social product for gamers, which means minors will sign up.
-- Recording an explicit self-declared age bracket plus the terms version
-- accepted is the minimum defensible position under COPPA/DPDP.
alter table public.profiles add column if not exists age_bracket text
  check (age_bracket is null or age_bracket in ('under_13','13_17','18_plus'));
alter table public.profiles add column if not exists terms_version text not null default '';
alter table public.profiles add column if not exists terms_accepted_at timestamptz;

-- Under-13 accounts are not permitted; enforced server-side so removing the
-- client-side gate is not enough to get in.
create or replace function public.enforce_age_gate()
returns trigger
language plpgsql
as $$
begin
  if new.age_bracket = 'under_13' then
    raise exception 'AGE_GATE: PLAYRA is not available to users under 13';
  end if;
  return new;
end;
$$;

drop trigger if exists profile_age_gate on public.profiles;
create trigger profile_age_gate
  before insert or update on public.profiles
  for each row execute function public.enforce_age_gate();

-- keep analytics from growing without bound, alongside the other purges
create or replace function public.purge_expired()
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.lfg_posts where expires_at < now() - interval '1 day';
  delete from public.client_errors where created_at < now() - interval '30 days';
  delete from public.xp_events where created_at < now() - interval '90 days' and event_key is null;
  delete from public.analytics_events where created_at < now() - interval '180 days';
$$;

-- ============ WHO A PLAYER IS ============
-- The handle squadmates get comes from the Discord sign-in, which nobody can
-- edit. full_name is the username people add; global_name is only a display name.
create or replace function public.discord_name(p_user uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select left(coalesce((
    select coalesce(nullif(i.identity_data->>'full_name', ''), split_part(i.identity_data->>'name', '#', 1))
      from auth.identities i where i.user_id = p_user and i.provider = 'discord' limit 1), ''), 37);
$$;

create or replace function public.clean_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.discord_handle := public.discord_name(new.id);
  new.updated_at := now();
  new.name   := left(new.name, 32);
  new.avatar := left(new.avatar, 16);
  new.games  := public.short_list(new.games);
  new.langs  := public.short_list(new.langs);
  new.styles := public.short_list(new.styles);
  new.goals  := public.short_list(new.goals);
  new.terms_version := left(new.terms_version, 20);
  if length(new.quests::text) > 2000 then new.quests := '{}'; end if;
  return new;
end;
$$;

drop trigger if exists profile_clean on public.profiles;
create trigger profile_clean
  before insert or update on public.profiles
  for each row execute function public.clean_profile();

-- correct handles typed in before this existed. Triggers off: an old callsign the
-- filter would refuse today must not make this whole script fail and roll back.
alter table public.profiles disable trigger user;
update public.profiles set discord_handle = public.discord_name(id) where discord_handle <> public.discord_name(id);
alter table public.profiles enable trigger user;

-- ============ INVITES ============
-- An invite is a question. Saying yes swaps Discord handles, the same deal as
-- two players pressing ready. A no is never shown to the one who asked.
create table if not exists public.invites (
  from_user uuid not null references public.profiles(id) on delete cascade,
  to_user uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  declined_at timestamptz,
  primary key (from_user, to_user),
  constraint no_self_invite check (from_user <> to_user)
);
create index if not exists invites_to_idx on public.invites (to_user);
alter table public.invites enable row level security;

-- Reading is only here so Realtime can deliver; writes go through the functions below.
drop policy if exists "invites are readable by both sides" on public.invites;
create policy "invites are readable by both sides"
  on public.invites for select
  using (auth.uid() = to_user or (auth.uid() = from_user and declined_at is null));

-- May the caller and this player be introduced? Not across a block, and not a
-- minor with an adult.
create or replace function public.may_meet(p_other uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles me, public.profiles o
     where me.id = auth.uid() and o.id = p_other and me.id <> o.id and o.onboarded
       and me.age_bracket = o.age_bracket
       and not public.is_banned(o.id)
       and not exists (select 1 from public.blocks b
             where (b.blocker_id, b.blocked_id) in ((me.id, o.id), (o.id, me.id))));
$$;

create or replace function public.send_invite(p_to uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'AUTH: sign in required'; end if;
  if public.is_banned(uid) then raise exception 'BANNED: account suspended'; end if;
  if not public.may_meet(p_to) then raise exception 'GONE: that player cannot be invited'; end if;
  -- one lock per sender keeps the daily limit honest
  perform pg_advisory_xact_lock(hashtextextended('invite' || uid, 0));
  -- they asked first, so this is a yes
  update public.invites set accepted_at = coalesce(accepted_at, now()), declined_at = null
   where from_user = p_to and to_user = uid;
  if found then return; end if;
  if (select count(*) from public.invites where from_user = uid and created_at > now() - interval '24 hours') >= 30 then
    raise exception 'RATE_LIMIT: too many invites today';
  end if;
  insert into public.invites (from_user, to_user) values (uid, p_to) on conflict do nothing;
end;
$$;

create or replace function public.answer_invite(p_from uuid, p_yes boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.is_banned(auth.uid()) then raise exception 'BANNED: account suspended'; end if;
  if p_yes and not public.may_meet(p_from) then raise exception 'GONE: that player is not available'; end if;
  update public.invites
     set accepted_at = case when p_yes then now() end, declined_at = case when not p_yes then now() end
   where from_user = p_from and to_user = auth.uid() and accepted_at is null;
  if not found then raise exception 'GONE: that invite is over'; end if;
end;
$$;

-- Everyone the caller has something with, once each: who asked, who said yes,
-- who they have squadded with and who they blocked.
create or replace function public.my_people()
returns table (id uuid, name text, avatar text, level int, mood_idx int, state text, discord text, played boolean)
language sql
stable
security definer
set search_path = public
as $$
  with played as (
    select b.user_id as id, max(b.joined_at) as at
      from public.squad_members a
      join public.squad_members b on b.session_id = a.session_id and b.user_id <> a.user_id
     where a.user_id = auth.uid() group by b.user_id
  ), links as (
    select i.from_user as id, case when i.accepted_at is null then 'asked' else 'match' end as state, coalesce(i.accepted_at, i.created_at) as at
      from public.invites i where i.to_user = auth.uid() and i.declined_at is null
    union all
    select i.to_user, case when i.accepted_at is null then 'sent' else 'match' end, coalesce(i.accepted_at, i.created_at)
      from public.invites i where i.from_user = auth.uid()
    union all
    select played.id, 'played', played.at from played
    union all
    select b.blocked_id, 'blocked', b.created_at from public.blocks b where b.blocker_id = auth.uid()
  ), best as (
    select distinct on (l.id) l.* from links l
     order by l.id, array_position(array['blocked', 'match', 'asked', 'sent', 'played'], l.state)
  )
  select p.id, p.name, p.avatar, p.level, p.mood_idx, best.state,
         case when best.state = 'match' then p.discord_handle end,
         exists (select 1 from played where played.id = p.id)
    from best join public.profiles p on p.id = best.id
   where not public.is_banned(auth.uid())
     and (best.state = 'blocked' or (not public.is_banned(p.id) and not exists (
           select 1 from public.blocks b where b.blocker_id = p.id and b.blocked_id = auth.uid())))
   order by best.at desc limit 100;
$$;

revoke all on function public.may_meet(uuid), public.send_invite(uuid), public.answer_invite(uuid, boolean), public.my_people() from public, anon;
grant execute on function public.send_invite(uuid), public.answer_invite(uuid, boolean), public.my_people() to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.invites;
exception when duplicate_object then
  null;
end $$;

-- What anyone may know about a player. Never the handle or the age.
drop function if exists public.find_players(int);   -- its columns changed
create or replace function public.find_players(p_limit int default 20)
returns table (id uuid, name text, avatar text, games text[], langs text[], styles text[], goals text[], level int, mood_idx int)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.name, p.avatar, p.games, p.langs, p.styles, p.goals, p.level, p.mood_idx
    from public.profiles p
   where p.onboarded and p.id is distinct from auth.uid()
     and (p.banned_until is null or p.banned_until < now())
     and (auth.uid() is null or public.may_meet(p.id))
   order by p.updated_at desc
   limit least(p_limit, 50);
$$;
create index if not exists profiles_active_idx on public.profiles (updated_at desc) where onboarded;

-- ============ XP FOR REAL DEEDS ============
create or replace function public.reward_deed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  case tg_table_name
    when 'lfg_posts' then
      perform public.grant_xp(new.user_id, 30, 'Posted a goal', 'post:' || new.id);
    when 'missions' then
      perform public.grant_xp(new.user_id, 30, 'Posted a mission', 'mission-post:' || new.id);
    when 'mission_accepts' then
      perform public.grant_xp(new.user_id, 40, 'Joined a mission', 'mission:' || new.mission_id);
    when 'tournament_registrations' then
      perform public.grant_xp(new.user_id, 35, 'Registered for a tournament', 'tour:' || new.tournament_id);
      perform public.grant_achievement(new.user_id, 'squad');
    when 'endorsements' then
      perform public.grant_xp(new.from_user, 25, 'Goal done: endorsement', public.goal_key('q2'));
      if (select count(*) >= 5 from public.endorsements where to_user = new.to_user) then
        perform public.grant_achievement(new.to_user, 'liked');
      end if;
  end case;
  return null;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array['lfg_posts', 'missions', 'mission_accepts', 'tournament_registrations', 'endorsements'] loop
    execute format('drop trigger if exists reward_deed on public.%I', t);
    execute format('create trigger reward_deed after insert on public.%I
                    for each row execute function public.reward_deed()', t);
  end loop;
end $$;

create or replace function public.clean_mission()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.created_at := case when tg_op = 'INSERT' then now() else old.created_at end;
  new.author_name := (select name from public.profiles where id = new.user_id);
  new.game        := left(new.game, 40);
  new.goal        := left(new.goal, 90);
  new.description := left(new.description, 180);
  return new;
end;
$$;

drop trigger if exists mission_clean on public.missions;
create trigger mission_clean
  before insert or update on public.missions
  for each row execute function public.clean_mission();

-- ============ INTERNAL FUNCTIONS ============
-- Supabase grants new functions to its API roles by name, so revoking from
-- public alone would leave these callable by anyone.
revoke all on function
  public.grant_xp(uuid, int, text, text), public.grant_achievement(uuid, text),
  public.count_seats(uuid), public.discord_name(uuid), public.purge_expired(), public.may_meet(uuid)
  from public, anon, authenticated;

-- The deploy reads this and refuses to ship a site this database cannot serve.
create or replace function public.schema_version()
returns int language sql immutable as $$ select 5 $$;

-- the result the SQL Editor shows when all of the above worked
select public.schema_version() as playra_database_version;

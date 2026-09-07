# PLAYRA — Interview Prep

Everything you need to talk about this project confidently: the problem,
the stack, the architecture, the end-to-end flows, the trade-offs you made,
and the questions you'll get asked. Facts here are drawn from the code, not
from the pitch — every claim below is one you can defend by opening a file.

---

## 1. The 60-second pitch

> PLAYRA is a mission-based gaming network. Every LFG tool today matches on
> *game title* — "who's playing Valorant?" PLAYRA matches on **intent**:
> "I want to push from Diamond to Immortal tonight, I speak Hindi and
> English, I play IGL, and I need two people who want the same thing."
>
> It's a browser-first PWA — no framework, vanilla HTML/CSS/JS — on top of
> Supabase: Discord OAuth for identity, Postgres for state, Postgres RLS for
> authorization, and Supabase Realtime for the live feed and squad presence.
> The product's core moment is the **handoff**: two strangers post and join
> an LFG broadcast, land in the same realtime squad room, both press READY,
> and only then do their verified Discord handles get revealed so they can
> actually go play.
>
> The engineering story I'm proudest of isn't the UI — it's that the trust
> surface is **server-owned**. XP, levels, achievements, admin flags, ban
> status, rate limits, moderation and the "you can only endorse someone you
> actually squadded with" rule are all enforced in Postgres, because the
> client is a static file on GitHub Pages that anyone can read and any of it
> can be bypassed from devtools.

**One-liner:** *"Don't ask what you play — ask what you're trying to
accomplish tonight."*

---

## 2. Problem statement

**Who hurts:** Competitive/co-op gamers who need a specific squad *right now*.

**Why the existing options fail:**

| Option | Failure mode |
|---|---|
| Discord LFG servers | An unstructured chat firehose. No matching, no reputation, no expiry — posts scroll away in seconds. |
| In-game matchmaking | Matches on skill rating only. Says nothing about goal, comms language, playstyle, or whether the person is going to be toxic. |
| Friend lists | Availability problem: your friends aren't online, or don't want the same thing tonight. |
| Existing LFG apps | Match on *game* and sometimes *rank*. Never on **goal** or **session intent**. |

**The gap:** intent is the actual matching key, and nobody uses it. Two
Immortal players are a bad match if one wants a serious rank push and the
other wants to mess around in Deathmatch. Two Silver players with the same
goal, language and playstyle are a great match.

**The insight that shapes the whole product:** the product doesn't need to
*host* the gameplay or the voice chat. It needs to get two people from
"I need a squad" to "we're in a Discord call together" as fast as possible,
and then get out of the way. That's why the payload of the entire app is
**a verified Discord handle, revealed on mutual consent.**

**Constraints you designed under:**
- Zero budget → free tiers only (GitHub Pages + Supabase free tier).
- No backend server to operate → all logic that must be trusted lives in
  Postgres, not in a Node process someone has to keep alive.
- Public social product → minors will sign up, people will be abusive, and
  someone will try to cheat the reputation system. All three had to be
  handled before it could be opened up.

---

## 3. Tech stack — and *why*, for each choice

| Layer | Choice | Why this, not the obvious alternative |
|---|---|---|
| Frontend | **Vanilla HTML / CSS / JS**, no framework, no build step | The whole app is ~1.5k lines of JS and ~950 lines of CSS. React + a bundler would have added a toolchain, a build step and ~40KB of runtime for a UI that's DOM-render-on-state-change. Ships as static files, so hosting is free and the deploy is a file copy. |
| Hosting | **GitHub Pages** via GitHub Actions | Free, CDN-backed, zero ops. The repo *is* the deploy artifact. |
| Auth | **Discord OAuth** via Supabase Auth | Discord is where gamers already are, so it's zero-friction *and* it gives a **verified handle** — the thing the product actually delivers. If users typed their own handle, the handoff could be a lie. |
| Database | **Supabase Postgres** | Real relational constraints, triggers and row-level security. The trust rules are expressible as data constraints, which means they can't be bypassed by hitting the REST API directly. |
| Authorization | **Postgres Row-Level Security + `security definer` RPCs** | There is no application server. RLS *is* the API layer's authorization. Anything RLS can't express (atomic slot join, XP awards) becomes a definer function with `revoke all … grant execute to authenticated`. |
| Realtime | **Supabase Realtime** (`postgres_changes` + Presence) | Socket.IO would mean running and scaling a Node server. Realtime piggybacks on Postgres' WAL for the feed, and gives ephemeral Presence for free — exactly the two shapes needed. |
| Offline / install | **Service Worker + Web App Manifest** (PWA) | Installable on a phone, and the shell loads offline. Cheaper than React Native or two native apps. |
| Rendering flourish | **Canvas 2D**, hand-rolled 3D projection | The landing scene and radar are a custom perspective projector (~150 lines) over Canvas 2D. Three.js is ~600KB for wireframe icosahedra and a moving ground plane. |
| Audio | **Web Audio API**, synthesized | Every SFX is oscillator + gain envelope. No audio files to ship, load or license. |
| Tests | **Playwright** e2e | The app is DOM-driven with no pure units worth isolating. E2E against a static server catches what actually breaks: a view that throws, the age gate, the XSS escape. |
| CI/CD | **GitHub Actions**, two workflows | `test.yml` runs Playwright on every push/PR; `deploy.yml` `needs: test`, so a red suite physically cannot reach production. |
| Secrets | **Actions secrets → generated `js/config.js`** | `js/config.js` is git-ignored; CI writes it at build time from `SUPABASE_URL`/`SUPABASE_ANON_KEY`. No key ever enters git history. |

**Be ready for:** *"Vanilla JS — isn't that a step backwards?"*
Answer: it was a deliberate fit-to-size decision, and the roadmap's Phase 4
item #1 is *"split `app.js` into ES modules"* — you know where the ceiling
is. The framework question is about *team size and change rate*, and at one
developer with no build step, the framework cost was all cost.

---

## 4. Architecture

### 4.1 The shape

```
 Browser (static, GitHub Pages CDN)
 ├── index.html      483 lines  — landing + app shell + 7 views + 9 overlays
 ├── css/styles.css  954 lines  — design tokens, glassmorphism, responsive
 ├── js/app.js     1,526 lines  — state, rendering, canvas engines, UX
 ├── js/backend.js   526 lines  — the ONLY module that talks to Supabase
 ├── js/config.js    (generated in CI, git-ignored)
 └── sw.js            34 lines  — stale-while-revalidate shell cache
                    │
                    │  supabase-js v2 (jsDelivr UMD)
                    ▼
 Supabase
 ├── Auth       — Discord OAuth, JWT session in the browser
 ├── PostgREST  — auto REST over Postgres, gated by RLS
 ├── Realtime   — postgres_changes (feed) + Presence (rooms, online count)
 └── Postgres   — 15 tables, RLS on all of them, triggers + RPCs = the rules
```

**There is no application server.** That is the single most important
architectural fact about this project, and every other decision follows from
it. Postgres is the backend.

### 4.2 The one boundary that matters: `backend.js`

`js/backend.js` is a facade. Two properties make it load-bearing:

1. **Every method fails soft.** No call throws into the UI; each catches,
   `console.warn`s, and returns a null/empty/false. A Supabase outage
   degrades the app, it doesn't break it.
2. **`Backend.enabled` is a single kill switch.** It's
   `!!(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && window.supabase)`. When
   false, every method short-circuits and `app.js` runs its original
   localStorage-only guest path, untouched.

That gives you **two modes from one codebase**: full backend mode when
credentials exist, and a fully-working local demo mode when they don't —
which is exactly what the Playwright suite runs against, and what a
recruiter clicking a link with no login gets.

> **Interview gold:** this is the answer to "how do you test something that
> depends on a third-party auth provider?" You don't mock Supabase — you
> made a mode where it isn't there, and that mode is a product feature
> (guest demo), not test scaffolding.

### 4.3 Data model (15 tables)

**Identity & progression**
- `profiles` — 1:1 with `auth.users`. Gamer Card: name, avatar, `games[]`,
  `langs[]`, `styles[]`, `goals[]`, plus **server-owned** `level`, `xp`,
  `xp_need`, `achievements[]`, `is_admin`, `banned_until`, and compliance
  fields `age_bracket`, `terms_version`, `terms_accepted_at`.
- `xp_events` — the XP ledger. `unique (user_id, event_key) where event_key
  is not null` is the **idempotency key** that makes one-shot awards replay-safe.

**The core loop**
- `lfg_posts` — broadcasts with `slots`, `filled`, `expires_at`.
- `squad_sessions` / `squad_members` — the durable record of *who actually
  played together*. Unique index on `post_id` means one session per post.
- `endorsements` — `unique (from_user, to_user, trait)` + a
  `no_self_endorse` check + the shared-session trigger.

**Content**
- `missions`, `mission_accepts` — the Mission Marketplace.
- `tournaments`, `tournament_registrations` — creation is admin-only via RLS,
  *because tournaments advertise prize money.*

**Trust & safety**
- `reports`, `blocks`.

**Operations**
- `client_errors` — `window.onerror` / `unhandledrejection` sink.
- `analytics_events` — first-party product analytics.

### 4.4 Why the trust rules are in the database

The client is a static file. Anyone can read it, edit it in devtools, or
skip it entirely and `curl` the PostgREST endpoint with the anon key —
which is *published in the page*, by design. So any rule enforced only in
JavaScript is not a rule, it's a suggestion.

Concretely, here's what moved into Postgres and why:

| Rule | Mechanism | Attack it stops |
|---|---|---|
| XP/level/achievements are earned, not set | `guard_profile_progression` trigger rejects any client write to those columns; `award_xp()` is the only door, and it sets a transaction-local `playra.trusted` flag the guard recognizes | `S.level = 999` from devtools, then a profile upsert |
| Awards can't be replayed | `xp_events` unique index on `(user_id, event_key)`; `on conflict do nothing`, and `if not found` returns the profile untouched | Replaying the same award request 100× |
| XP inflation | `p_amount > 500` rejected per award; rolling 24h sum capped at 5000 | Scripted award loop |
| Endorsements are real | `enforce_endorsement_shared_session` trigger requires a row in `squad_members` joining both accounts. **There is no INSERT policy on `squad_members` at all** — the only writer is `join_squad_session()`, a definer function | Endorsing a stranger straight from the recommendations grid, or fabricating a shared session |
| Slot joins are atomic and honest | `join_lfg()` definer function: `update … set filled = least(slots, filled+1) where id = $1 and expires_at > now() and filled < slots returning *` — one statement, so no read-modify-write race. Returns zero rows if full/expired | Two clients joining the last slot simultaneously; joining an expired post |
| Spam | `enforce_lfg_rate_limit` trigger: 5 posts / rolling 60s / user. Same for missions at 3/min | Scripted posting against the REST API |
| Slurs | `contains_blocked_word()` regex trigger on LFG titles, mission text and profile names — a Postgres twin of the client blocklist | Posting via `curl`, bypassing the UI entirely |
| Bans have teeth | `banned_until` is checked *inside the RLS INSERT policies* for LFG and endorsements, and inside `award_xp` | A "banned" user who can still post |
| Under-13 accounts | `enforce_age_gate` trigger rejects `age_bracket = 'under_13'` | Deleting the client-side gate |
| Admin can't be self-granted | `is_admin` is in the guard's rejected-column list. The only path is the Supabase SQL editor, connecting as `postgres` — a role the guard explicitly lets through | Self-promotion to admin |

**Say this in the interview:** *"Every one of those is defense in depth —
the client checks first for a good error message, and the database checks
again because the client's check is unenforceable."*

---

## 5. Workflows — walk through these end to end

### 5.1 Sign-in → Gamer Card

1. Landing renders; `Backend.enabled` decides which button shows.
   **Backend configured → Discord is the only way in.** No guest shortcut,
   so every Gamer Card maps to a real account. No backend at all → guest mode.
2. `signInWithDiscord()` → `signInWithOAuth({ provider:'discord',
   options:{ redirectTo, scopes:'identify email' } })`.
   *The explicit `email` scope is a real bug you fixed* — without it, the
   callback returns `error getting user email from external provider`.
3. Discord consent → Supabase callback → back to the app with a session.
4. `initApp()` loads the `profiles` row, and **always re-derives the Discord
   handle from the live OAuth identity**, overwriting whatever was stored.
   So the handle revealed in a squad room can never be stale or faked.
5. New user → onboarding modal (3 steps: identity → games/langs → styles/goals),
   with the age gate blocking step 1 until answered and the terms version recorded.

### 5.2 The core loop: LFG post → squad room → handoff

```
Player A                          Postgres/Realtime                 Player B
────────                          ─────────────────                 ────────
composes broadcast
  ├ client blocklist check
  └ insert into lfg_posts ──────► rate-limit trigger (5/60s)
                                  moderation trigger (regex)
                                  RLS: auth.uid()=user_id AND not banned
                                        │
                                        ├─ WAL ─► postgres_changes INSERT ──► feed row appears live
                                        │                                     + toast notification
                                                                              clicks JOIN
                                        ◄──────── rpc join_lfg(post_id) ──────┘
                                  atomic: filled = least(slots, filled+1)
                                          where expires_at > now() and filled < slots
                                        │
   slot count updates ◄── UPDATE event ─┤
                                        │
                                  rpc join_squad_session(post_id, name)
                                    → upserts squad_sessions (1 per post)
                                    → inserts squad_members  ← THE endorsement gate's evidence
                                        │
   both clients join Realtime channel `room-<postId>` (Presence)
   presence payload = { name, avatar, discord, ready }
        │                                                                   │
   press READY ──► re-track({ready:true}) ──► presence sync ──► every client re-renders
        │                                                                   │
        └────────── when ALL members ready: Discord handles revealed, click to copy ──┘
```

Two details worth calling out unprompted:

- **Countdowns are derived from an absolute `expires_at`, not a ticking
  counter.** A 1s interval recomputes `(expiresAt - now)` for every visible
  post, so re-rendering the feed can't reset a timer, and expired posts get
  pruned from the local list in the same pass. Sub-5-minutes flips a `.crit`
  class.
- **Ready state lives in Presence, not in a table.** It's ephemeral — it
  only matters while the room is open, and it should vanish when someone
  closes the tab. But the *fact that you squadded together* is durable, in
  `squad_members`, because reputation depends on it. **Ephemeral state in
  Presence, durable state in Postgres** is a clean line to be able to draw.

### 5.3 Matchmaking

`computeCompat()` — weighted Jaccard similarity over the profile arrays:

```
score = 0.40 · J(games) + 0.30 · J(goals) + 0.15 · J(langs) + 0.15 · J(styles)
        floored at 38%
```

Where `J(x,y) = |x ∩ y| / |x ∪ y|`.

- **Why Jaccard:** the features are unordered sets of tags, and it normalizes
  for people who select many tags vs. few — a player who picks 8 games
  shouldn't dominate the rankings just for overlapping with everyone.
- **Why those weights:** you must be playing the same game (0.40) and want
  the same outcome (0.30) or nothing else matters; language and playstyle
  (0.15 each) are tiebreakers.
- **Why the 38% floor:** UX, not math. A 6% match card looks broken and
  discourages the user; the floor keeps the deck feeling alive in a cold-start
  network. **Name this as a product decision, not a modelling one** — it's
  exactly the kind of honesty interviewers reward.
- **Where it runs:** in the browser, over profiles fetched from `profiles`.
  Fine at this scale, wrong at scale — see §8.
- **Known gap you should raise first:** it does **not** use availability /
  schedule overlap yet, even though the swipe deck shows a "schedule" framing.
  That's Phase 2 on the roadmap.

### 5.4 Progression (server-authoritative)

`addXP(n, why, key)` branches on whether a backend session exists:
- **Guest:** local maths, `xp -= xpNeed; level++; xpNeed = round(xpNeed*1.35)`.
- **Signed in:** calls `award_xp()`, then **adopts whatever the server
  returns** rather than keeping a local running total. If the server
  rejects (cap hit, banned, replayed key), the client stays silent rather
  than showing a phantom award.

The level-up loop is `while (xp >= xp_need)` *in the SQL function* — a single
large award can carry you through multiple levels.

### 5.5 Moderation & admin

- Any user: report (6 reasons, captured with context) and block (filters the
  blocked account out of every feed).
- Admin (`is_admin`, set only from the SQL editor): `admin_report_queue()`
  returns every report with a per-account report count, plus one-click 7-day
  ban / unban via `set_ban()`, and `admin_metrics(days)` for the funnel.
  Both RPCs raise `FORBIDDEN` for non-admins; the client treats that as
  "empty queue" so the buttons simply don't appear.

### 5.6 Deploy

```
push to main
  └─► test.yml: npm ci → playwright install chromium → npx playwright test
        └─(needs: test)─► deploy.yml
              ├─ write js/config.js from encrypted repo secrets
              ├─ upload-pages-artifact (whole repo)
              └─ deploy-pages → https://<owner>.github.io/playra/
```

---

## 6. Things in the code you can point at (specifics beat adjectives)

- **XSS hardening.** `esc()` escapes `& < > " '`, and every user-controlled
  string — names, LFG titles, tags, toasts — goes through it before it hits
  `innerHTML`. Names come from Discord and titles are free text, so this is
  the real attack surface.
- **Presence sharding.** Instead of one `operators-online` channel for the
  whole userbase, clients hash their key into one of **8 shards**
  (`h = h*31 + charCode`, mod 8) and the displayed count is scaled up. One
  channel means one connection's fan-out and one presence payload for
  everyone — the first thing that falls over under load. It's an estimate,
  but a cheap one that keeps working as the userbase grows. *This is a great
  "how do you think about scale" answer because it's real code, not theory.*
- **Debounced profile sync.** localStorage writes are immediate; the server
  upsert is debounced 1500ms, so a burst of XP events becomes one network write.
- **Service worker scope discipline.** Stale-while-revalidate for
  **same-origin static assets only** — cross-origin (Supabase API, realtime,
  fonts, CDN) is never intercepted, because caching live API responses would
  serve stale LFG posts. Cache key is versioned (`playra-v13`) and old caches
  are deleted on activate.
- **Telemetry that can't break the app.** `reportClientError` and `track` are
  fire-and-forget, wrapped in try/catch with `.then(()=>{},()=>{})` — *"an
  error reporter that can itself throw turns one broken page into an error loop."*
- **Idempotent SQL, learned the hard way.** The schema is safe to re-run —
  and the reason the realtime publication line is wrapped in a
  `duplicate_object`-swallowing `DO` block is that its first live run **rolled
  back the entire script** inside the SQL Editor's implicit transaction. A
  real bug found by running it for real.
- **A real mobile bug, found and fixed:** the radar canvas was pushing the
  dashboard 61px past the viewport edge.
- **Accessibility:** skip link, ARIA regions, focus trapping in modals
  (`trapFocus` + `FOCUSABLE` selector, restores focus on close), hotkeys, and
  `prefers-reduced-motion` respected in the canvas engines and carousel.
- **Compliance:** `export_my_data()` and `delete_my_account()` RPCs surfaced
  as buttons on the Gamer Card — DPDP/GDPR-style access and erasure. Plus a
  daily `purge_expired()` on pg_cron that degrades to a notice if pg_cron
  isn't available rather than rolling back the script.

---

## 7. Trade-offs — have the *reasoning*, not just the choice

**"Why is the anon key in the browser? Isn't that a leaked secret?"**
It's not a secret — it's the key designed for client-side use, and it's
scoped to whatever RLS allows. That's precisely why RLS is on all 15 tables
and why every privileged operation is a `security definer` function with
`revoke all from public; grant execute to authenticated`. Assume the key is
public, because it is. *(It's still kept out of git — not because it's
secret, but because bots scrape public repos for keys, and rotating one you
never committed doesn't need a history rewrite.)*

**"Why not Socket.IO, as your own README originally suggested?"**
Socket.IO means a Node server to run, scale and pay for. The two realtime
needs here are (a) broadcast a new row to everyone — which Postgres' WAL
already knows about, so `postgres_changes` is free — and (b) ephemeral
per-room state, which is exactly Presence. Neither justified an always-on
server. Trade-off: you're coupled to Supabase, and `postgres_changes`
fan-out has real ceilings at scale.

**"Why Canvas 2D and hand-rolled projection instead of Three.js/WebGL?"**
~600KB of library for wireframe polyhedra and a scrolling ground plane. The
projector is `scale = FOV/(FOV+z)`, plus Y-then-X rotation, ~150 lines. It
also degrades gracefully and respects reduced-motion. Trade-off: no
lighting, no textures, and a real 3D scene would need to be rewritten.

**"Why did you allow a guest mode at all if Discord is mandatory?"**
Two different situations. When a backend is configured, Discord is
mandatory — no shortcut, because the handoff depends on a verified identity.
Guest mode is what runs when *no backend is configured at all*: a working
demo with no login, which is also the mode the e2e suite tests. One codebase,
two honest modes.

**"Why a client-side blocklist AND a server-side one?"**
The client one gives an instant, useful error before a network round trip.
The server one is the enforcement. Neither is a moderation *system* — both
are exact-word regexes that a determined user beats with `f u c k`. That's
why real moderation (Perspective API) is on the roadmap **as an Edge
Function** — it needs an API key, so it can't live in the browser.

---

## 8. Known gaps — raise these *before* the interviewer finds them

Owning a limitation is a senior signal. Owning it *with the fix already
designed* is a stronger one.

| Gap | Your answer |
|---|---|
| **Matchmaking runs client-side** over up to 20 fetched profiles | Correct at 100 users, wrong at 100k. The fix is a Postgres function doing the scoring with a GIN index on the tag arrays, returning top-N — or a `pgvector` embedding of the profile if the tag vocabulary grows. |
| **No schedule/availability in the score** | Known and next on the roadmap. It's the highest-value single addition, because "same goal, incompatible hours" is the most common bad match. |
| **`app.js` is 1,526 lines in one file** | It's the Phase 4 refactor: ES modules split by domain (state / render / canvas / rooms). It hasn't hurt yet at one developer, and I'd rather split it along seams I've observed than guess at them. |
| **Moderation is a word regex** | Deliberately labelled "not a substitute for a real pipeline" in the code itself. Perspective API via an Edge Function, because the key can't be in the browser. |
| **Rank is self-declared** | Which makes it untrustworthy for matching. Riot/HenrikDev verification, again via Edge Function. |
| **Presence count is an estimate** | 8 shards × observed shard population. I chose a cheap approximation over an exact number that requires a single global channel — a fan-out bottleneck. |
| **Reports have no in-app review UI action beyond ban/unban** | No auto-hide or auto-ban on repeat reports yet. |
| **Test coverage is thin** | One smoke suite covering guest mode: all 7 views open without console errors, the age gate blocks, the 3D canvas actually paints pixels. The *backend* paths aren't covered by CI because they need live credentials. |
| **The two-person live test has never been run** | This is the honest one. Single-user sign-in is confirmed against real infrastructure; two strangers seeing each other's posts and landing in the same room has been verified only against a mocked client. **Say this plainly.** "The thing I'd do next is the one test that validates the whole product" is a much better answer than pretending it's done. |

---

## 9. Likely questions, with the shape of a good answer

**"Walk me through the architecture."**
Start with the constraint — *no application server, static client, so the
database is the backend* — then the three layers (static PWA → supabase-js
facade → Postgres with RLS/triggers/RPCs), then the one boundary
(`backend.js`, fails soft, single kill switch). Don't start with the file list.

**"What was the hardest technical problem?"**
The progression lockdown. Originally the client upserted its own `level` and
`xp` and the RLS UPDATE policy allowed it — so anyone could set `level: 999`
from devtools, which made the entire reputation surface meaningless. The fix
isn't one check, it's a system: a trigger that rejects writes to those
columns, a single `security definer` door (`award_xp`) that sets a
transaction-local flag the trigger recognizes, an event ledger with a unique
index for idempotency, per-award and per-24h caps, and an escape hatch for
`postgres`/`service_role` so an admin can still be appointed. **The hard part
was realizing the client couldn't be trusted with a number it displays.**

**"How do you handle concurrency?"**
The last-slot race. `join_lfg` is a single `update … set filled =
least(slots, filled+1) where id = $1 and expires_at > now() and filled <
slots returning *` — the predicate is evaluated under row lock inside the
statement, so two simultaneous joins can't both succeed on the last slot.
Zero rows returned means full-or-expired, and the UI shows "squad full."

**"How would you scale this to a million users?"**
Three bottlenecks, in the order they'd bite:
1. **Matchmaking** — move scoring into Postgres with GIN-indexed tag arrays,
   or precompute embeddings; never ship 1M profiles to a browser.
2. **Realtime fan-out** — `postgres_changes` on a global feed is a firehose.
   Shard the feed by game (which the UI already filters on), the way presence
   is already sharded by hash.
3. **Table growth** — `lfg_posts`, `analytics_events` and `client_errors`
   grow without bound; `purge_expired()` on pg_cron handles it today, and
   partitioning by time is the next step.
And at that point the `security definer` functions become the natural place
to move to an Edge Function or a real service, because the interface is
already RPC-shaped.

**"What would you do differently?"**
Write the schema first. The client-side XP economy shipped first and had to
be reclaimed by the server later — the guard trigger exists to fix a design
mistake, not because it was planned. Anything a user could gain from lying
about should have been server-owned from line one.

**"Is this actually finished?"**
No — and be specific about the line. Built, deployed, and verified against
real infrastructure for single-user sign-in; the two-person handoff, the one
flow the product exists for, has only been verified against a mocked client.
That's the next thing, and it needs a second human, not more code.

---

## 10. Numbers to have ready

| | |
|---|---|
| Total source | ~4,750 lines |
| `js/app.js` | 1,526 lines |
| `supabase/schema.sql` | 1,101 lines |
| `css/styles.css` | 954 lines |
| `js/backend.js` | 526 lines |
| `index.html` | 483 lines (7 views, 9 overlays) |
| Runtime dependencies | **1** (supabase-js, from CDN) |
| Build step | **none** |
| Postgres tables | 15, RLS on all |
| `security definer` RPCs | 11 |
| Triggers enforcing rules | 9 |
| Matchmaking weights | games .40 / goals .30 / langs .15 / styles .15 |
| Rate limits | LFG 5/60s · missions 3/60s |
| XP caps | 500 per award · 5,000 per 24h |
| Presence shards | 8 |
| Game hubs | 9, each retunes the whole UI to its signal color |

---

## 11. The 30 seconds before you walk in

- The product is **intent-based matching**, and the deliverable is a
  **verified Discord handle revealed on mutual ready**.
- The architecture is **no application server — Postgres is the backend**,
  and RLS + triggers + `security definer` RPCs are the authorization layer.
- The engineering theme is **the client cannot be trusted**: XP, bans,
  endorsements, rate limits, moderation and the age gate are all enforced
  server-side, because the client is a static file with a public key.
- The thing you'd fix first is **schedule-aware matchmaking**; the thing
  you'd verify first is **the two-person live handoff**.
- Don't oversell. The strongest thing you have is that you can name exactly
  what's real, what's mocked, and what's next.

# PLAYRA

> Don't ask *"what do you play?"* — ask *"what are you trying to accomplish tonight?"*

Players post what they want to get done tonight. Others find the squads chasing the same thing and take an open seat before the lobby starts.

**No build step: open `index.html` in a browser.** Without Supabase keys it runs in guest mode on clearly marked sample data.

## What is in it

- **Landing** with a working search: pick a goal and a game, see matching squads, click a seat to take it
- **Play**: lobbies with search, sorting, filters and countdowns, plus daily goals. Missions and Games sit beside it
- **Players**: invite people by card or list, answer invites, see your squad
- **Tournaments**
- **You**: gamer card, achievements, blocked players, your data

## Design

- The recurring shape is a row of seats. Red marks an open seat and the action that takes one; everything else is neutral
- One typeface, Archivo, self-hosted in `assets/`
- Photographs only, self-hosted, with sources in `assets/photos/CREDITS.txt`. No publisher artwork

## Structure

```
index.html      # landing, app shell, 7 views, dialogs
css/styles.css  # tokens and styles
js/app.js       # state, rendering, interactions
js/backend.js   # Supabase wrapper, fails soft to guest mode
assets/         # font and photos
```

## Roadmap

- Real backend (Next.js + PostgreSQL + Socket.IO) behind this UI
- Persistent accounts, real matchmaking engine, voice channels
- Clan systems, endorsement flows from completed sessions

# PLAYRA

> Don't ask *"what do you play?"* — ask *"what are you trying to accomplish tonight?"*

Players post what they want to get done tonight. Others find the squads chasing the same thing and take an open seat before the lobby starts.

**No build step: open `index.html` in a browser.** Without Supabase keys it runs in guest mode on clearly marked sample data.

## What is in it

- **Landing** with a working search: pick a goal and a game, see matching squads, click a seat to take it
- **Tonight**: every lobby in the next hour placed at the minute it starts, player matches, daily goals
- **Open seats**: live board with search, sorting, game filters and countdowns
- **Missions**: longer goals that stay up for days
- **Find a duo**: drag, buttons or arrow keys, with undo
- **Games**: open seats, missions and tournaments for one game
- **Tournaments**, **Gamer card**, squad rooms with ready checks, XP and achievements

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

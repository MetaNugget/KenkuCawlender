# KenkuCawlender

A kenku-themed Discord bot for scheduling and reminding TTRPG sessions. An
organizer proposes candidate times, players vote with buttons, the organizer
confirms one, and the bot DMs everyone a reminder 24 hours before the
session — reliably, even across bot restarts.

## How it works

1. `/cawlender start` — an organizer names the session, picks 1–6 players,
   and proposes 2–5 candidate times (all in one timezone).
2. The bot posts a poll message. Included players click a button to vote;
   votes update the poll's tally live.
3. The organizer clicks a "Confirm" button for whichever option worked —
   this locks the game and schedules a reminder for 24 hours before that
   time.
4. 24 hours out, the bot DMs each included player. If a DM fails (a player
   has server DMs off), it falls back to an @mention in the game's channel
   for just that player.
5. Rescheduling isn't supported in v1 — cancel the game with the "Cancel
   Game" button and start a new one. Cancelling before confirming is free;
   once confirmed, a game is locked.

Only the organizer can confirm or cancel. Only included players can vote.

## Architecture

- **Redis-backed state, not in-memory**: every game lives as one JSON blob
  in Redis (`cawlender:game:{id}`), votes in a Redis hash
  (`cawlender:game:{id}:votes`). Nothing about a game's state lives in the
  Node process, so a bot restart loses nothing.
- **Redis-backed reminder queue**: confirming a game adds it to a sorted set
  (`cawlender:reminders`), scored by the unix timestamp 24 hours before the
  session. A `node-cron` job ticks every 5 minutes and asks Redis for
  anything due — no `setTimeout`, so nothing to lose on restart. See
  [lib/scheduler.js](lib/scheduler.js).
- **Buttons, not native polls or reactions**, for voting — see the commit
  history / conversation for the full reasoning, but in short: buttons are
  the only option of the three that let the bot restrict voting to the
  included player list and give private, per-click feedback.
- **No privileged Gateway intents**: everything runs through slash commands,
  message components, and one-off REST fetches (`client.users.fetch`,
  `channel.send`), so there's nothing to enable in the Developer Portal
  beyond creating the bot itself.
- Commands live in `commands/<category>/*.js`, each exporting `{ data,
  execute }`, loaded by both `index.js` (runtime) and `deploy-commands.js`
  (registration) — same pattern as most discord.js starter bots.

## Discord API gotchas to know about

- **Global vs. guild command registration**: commands registered globally
  can take up to an hour to appear in a server. Set `GUILD_ID` in `.env`
  during development so `npm run deploy` updates instantly in your test
  server; unset it for production.
- **DMs can fail silently from the bot's perspective**: a user with
  "Allow direct messages from server members" off, or who has blocked the
  bot, will make `user.send()` reject. Always wrapped in try/catch here —
  see `sendReminder` in [lib/scheduler.js](lib/scheduler.js) — with the
  channel-mention fallback.
- **Rate limits**: discord.js queues and retries automatically on 429s, so
  DMing a handful of players in a loop (as the reminder job does) is a
  non-issue at TTRPG-group scale. It would matter if this ever DMed
  thousands of users at once — not a concern here.
- **Button `customId` is capped at 100 characters.** Game IDs are UUIDs
  (36 chars); the `cw:v:{gameId}:{optionIndex}` scheme used here stays well
  under that.
- **Action rows**: max 5 buttons per row, 5 rows per message. The poll
  message uses up to 3 rows (vote buttons, confirm buttons, one cancel
  button), so it never gets close to the limit even at 5 candidate times.
- **`<t:unix:F>` / `<t:unix:R>` timestamp markup**: Discord renders these
  client-side in each viewer's own timezone and locale automatically. It's
  why the bot only needs to know the *organizer's* timezone at poll-creation
  time — every player then sees times correctly localized without the bot
  doing anything extra.

## Known v1 limitations

- Max 6 players and 5 candidate times per game, since they're fixed slash
  command options. A `UserSelectMenu` or modal could lift this later.
- No rescheduling — cancel and start over.
- Reminder timing has up to ~5 minutes of slop (the cron tick interval),
  not second-level precision.

## Local setup

### Prerequisites

- Node.js 20+
- A Discord bot token and application (from the
  [Discord Developer Portal](https://discord.com/developers/applications))
- A running Redis server (local or remote)

### Installation

1. Install dependencies:
   ```bash
   npm install
   ```
2. Create a `.env` file:
   ```bash
   cp .env.example .env
   ```
   Fill in `TOKEN` and `CLIENT_ID`. Set `GUILD_ID` to your test server's ID
   for instant command updates while developing.
3. Register slash commands:
   ```bash
   npm run deploy
   ```
4. Start the bot:
   ```bash
   npm start
   ```

### Adding the bot to a server

1. Discord Developer Portal → your app → OAuth2 → URL Generator
2. Scopes: `bot`, `applications.commands`
3. Bot permissions: `Send Messages`, `Embed Links`
4. Open the generated URL and select a server

## Raspberry Pi deployment

This is designed to run comfortably alongside another bot on a Pi 4 with
2GB RAM — no native dependencies, and Redis is shared with whatever's
already running.

1. **Install Node.js 20+** (the Raspberry Pi OS apt package is usually too
   old):
   ```bash
   curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
   sudo apt-get install -y nodejs
   ```
2. **Install Redis**, if it isn't already running from another project:
   ```bash
   sudo apt-get install -y redis-server
   sudo systemctl enable --now redis-server
   ```
   For durability across a power loss (not just a process restart), make
   sure Redis persistence is enabled — check `appendonly yes` in
   `/etc/redis/redis.conf` (AOF) for the strongest guarantee, or confirm RDB
   snapshotting intervals suit you. Without persistence, an unconfirmed
   poll or a pending reminder is only as safe as Redis's last snapshot.
3. **Clone the repo, install dependencies, configure `.env`** as above.
   Leave `REDIS_URL` unset to use the local Redis instance, or point it at
   the same instance your other bot uses — keys are namespaced under
   `cawlender:` so there's no collision.
4. **Run it as a service** with `pm2` so it survives reboots and crashes:
   ```bash
   sudo npm install -g pm2
   pm2 start index.js --name kenkucawlender
   pm2 save
   pm2 startup
   ```
   (Skip `pm2 startup` if you've already run it for another bot on this Pi —
   one boot hook covers every pm2-managed process.)

## License

ISC

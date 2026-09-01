# KenkuCawlender

A kenku-themed Discord bot for scheduling and reminding TTRPG sessions. An
organizer proposes candidate times, players vote with buttons, the organizer
confirms one, and the bot posts a reminder in the game's channel 24 hours
before the session — reliably, even across bot restarts.

## How it works

1. `/cawlender start` — an organizer names the session, picks 1–6 players,
   and proposes 2–5 candidate times (all in one timezone).
2. The bot posts a poll message. Included players click a button for every
   candidate time that works for them — votes aren't exclusive, so picking
   a second option doesn't undo the first, and clicking an already-picked
   option removes it. Each option's list of voters updates live, and a
   banner appears once everyone's cast at least one vote.
3. The organizer clicks a "Lock In" button for whichever option worked —
   this locks the game and schedules a reminder for 24 hours before that
   time.
4. 24 hours out, the bot posts a reminder in the channel where the game was
   created, @mentioning every included player. There's no DM fallback — if
   the post itself fails (e.g. the bot lost access to that channel), it's
   logged and nothing further is sent.
5. Rescheduling isn't supported in v1. Before confirming, the organizer can
   cancel the game with the "Call It Off" button and start a new one —
   cancelling at that stage is free. Once confirmed, the game is locked:
   the "Call It Off" button no longer works, even if plans change — there's
   no in-bot way to undo a confirmation. If nobody confirms before every
   candidate time passes, the game is automatically marked `expired`
   instead of sitting there looking open to vote forever — distinct from
   `cancelled`, since nobody actually called it off.
6. `/cawlender list` — shows the calling user their own games in the
   current server (as organizer or included player): anything still open
   or confirmed, plus any cancelled game whose candidate times haven't all
   passed yet. Expired games aren't shown, since they have no future
   relevance. The reply is ephemeral.

Only the organizer can confirm or cancel. Only included players can vote — the
organizer is automatically included even if not separately picked as a
player. Voting is approval-style: players can select as many candidate
times as work for them, not just one.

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
- **Redis-backed expiration queue**: creating a game adds it to a second
  sorted set (`cawlender:expirations`), scored by its latest candidate
  timestamp. The same 5-minute tick checks this too, and flips any
  still-`voting` game whose time has come to `expired` — a silent status
  change, not a notification. Confirming or cancelling a game removes it
  from this set.
- **Buttons, not native polls or reactions**, for voting — see the commit
  history / conversation for the full reasoning, but in short: buttons are
  the only option of the three that let the bot restrict voting to the
  included player list and give private, per-click feedback.
- **No privileged Gateway intents**: everything runs through slash commands,
  message components, and one-off REST fetches (`channel.send` for
  reminders), so there's nothing to enable in the Developer Portal beyond
  creating the bot itself.
- Commands live in `commands/<category>/*.js`, each exporting `{ data,
  execute }`, loaded by both `index.js` (runtime) and `deploy-commands.js`
  (registration) — same pattern as most discord.js starter bots.

## Discord API gotchas to know about

- **Global vs. guild command registration**: commands registered globally
  can take up to an hour to appear in a server. Set `GUILD_ID` in `.env`
  during development so `npm run deploy` updates instantly in your test
  server; unset it for production.
- **Reminders assume included players can see the game's channel.** Since
  that's also where they voted, this should already hold — but it's worth
  knowing this is the *only* delivery path now: if the bot loses access to
  that channel, the reminder just fails (logged, no fallback). See
  `sendReminder` in [lib/scheduler.js](lib/scheduler.js).
- **Rate limits**: discord.js queues and retries automatically on 429s, so
  this is a non-issue at TTRPG-group scale regardless.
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
- No rescheduling — cancel and start over. This only works before
  confirming; a confirmed game can't be cancelled at all.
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

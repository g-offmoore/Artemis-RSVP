# Artemis V1 Operations Runbook

## Cost Baseline

Expected minimum monthly infrastructure is not just the app host and database:

- Nanode app host.
- Managed PostgreSQL.
- Object Storage for encrypted logical backups.
- Optional domain, email, paid monitoring, and future larger compute.

Current baseline estimate is about `$26/mo+`: `$5` Nanode, `$16` managed PostgreSQL Shared 1 GB, and `$5` Object Storage minimum. Do not treat `$21/mo` as backup-complete.

## Database Connection Policy

- API owns most Prisma access and business operations.
- Web dashboard calls the API for data access.
- Bot calls the API for business operations.
- Keep explicit low Prisma pool limits through `DATABASE_POOL_MAX`; default API pool is 5.
- `pg-boss` starts with its own small pool through `PGBOSS_POOL_MAX`; default is 2.
- Migrations run as a one-shot deploy job and not alongside heavy traffic.
- The migrate job uses `DATABASE_MIGRATION_URL` for both `prisma migrate deploy` and `pg-boss migrate`.
- The API runtime uses `DATABASE_URL`, which should be the limited `artemis_app` credential.
- After pg-boss migrations, the migrate job grants DML/runtime permissions on the `pgboss` schema to the user parsed from `DATABASE_URL`.
- Prisma Studio is local or temporary only.
- Alert if active DB connections exceed 70% of `DATABASE_PLAN_MAX_CONNECTIONS`.
- If connection pressure appears before CPU/RAM pressure, enable managed PgBouncer or equivalent pooling before scaling app processes.

The Node `pg` clients used by Prisma's adapter and pg-boss normalize `sslmode=require` to libpq-compatible TLS behavior for managed PostgreSQL certificates when no custom `sslrootcert` is supplied. When checking the database manually with `psql`, remove Prisma/driver-only query parameters such as `connection_limit` from the URL. Keep `sslmode=require` for managed PostgreSQL.

## Production Environment Contract

Use `.env.production.example` as the canonical production template and store the real file on the host at `/etc/artemis/production.env`. Do not keep production secrets in the repository or paste them into shared chat.

Canonical names:

- `APP_DOMAIN`, not `APP_BASE_URL`.
- `SESSION_SECRET`, not `NEXTAUTH_SECRET`.
- `DISCORD_TOKEN`, not `DISCORD_BOT_TOKEN`.
- `DATABASE_MIGRATION_URL`, not `MIGRATION_DATABASE_URL`.
- `INTERNAL_API_TOKEN`, not `API_INTERNAL_TOKEN`.

Optional URLs such as `DISCORD_OPS_WEBHOOK_URL` may be blank; the API and bot normalize blank strings to unset. The feedback form URL is configured per-guild (`GuildSettings.feedbackFormUrl`, via the web dashboard's Settings page), not a global env var.

## Nanode Deployment Sequence

Use `scripts/deploy-nanode.sh` on the host (installed as `~/deploy-artemis.sh` for the `deploy` user; re-copy it after the script changes). It runs from `/opt/artemis/repo` against `/etc/artemis/production.env`. Do not run blue/green or duplicate full-stack deployments on the Nanode.

Images are built in CI, not on the host. After `verify` passes on `master`, the `publish-images` job in `.github/workflows/ci.yml` pushes `ghcr.io/g-offmoore/artemis-rsvp/{api,web,bot}` tagged `sha-<full commit sha>` and `latest`. The deploy script pulls the tag that matches the commit it just checked out. It exports `ARTEMIS_IMAGE_PREFIX` and `ARTEMIS_IMAGE_TAG`, which override the env file's values. The images contain no environment-specific config or secrets; everything comes from the env file at runtime. Set `ARTEMIS_DEPLOY_MODE=build` to fall back to building on the host if GHCR or CI is unavailable. That build is slow, and the Next.js build is memory-hungry on the 1 GB host.

1. Show current container status.
2. Refuse to proceed if the Git working tree is dirty.
3. Pull with `git pull --ff-only`.
4. Render Compose config and fail if any `${...}` variable is unresolved.
5. Pull the CI-built images for this commit (`sha-<commit>`). If CI hasn't finished publishing them yet, it retries every 30s for up to 20 minutes (`ARTEMIS_IMAGE_WAIT_SECONDS`). In `ARTEMIS_DEPLOY_MODE=build`, it builds them on the host with the `migrate` profile instead.
6. Run the migration one-shot.
7. Restart API with `--force-recreate`; wait up to 180s for Docker's own health status to report `healthy` (polling every 3s), and fail and dump logs on `unhealthy`, a stopped container, or timeout. A single check after a fixed sleep is not enough: the API takes ~10s to pass `/readyz`.
8. Restart web with `--force-recreate`; same health-status gate.
9. Restart Caddy with `--force-recreate`.
10. Restart bot with `--force-recreate`; after a 20s settle period, fail and dump logs unless the container is `running` with a restart count of 0 (bot has no Docker `HEALTHCHECK` defined, so this checks container state, and the restart count catches crash loops that `restart: unless-stopped` would hide).
11. Show final service status, `docker stats`, memory, and disk usage.
12. Reminder to run `/ops check` in Discord.

Every restart step uses `--no-build --force-recreate`, not a bare `up -d`. A bare `up -d` only recreates a container if Compose's own heuristic detects a config/image change — on 2026-07-30 this silently left `web`/`bot`/`caddy` running two-month-old images after what looked like a successful deploy, because the health checks that followed couldn't tell a freshly-recreated container apart from one that was never touched. `--force-recreate` removes that ambiguity entirely.

Equivalent manual commands:

```bash
cd /opt/artemis/repo
DC="docker compose --env-file /etc/artemis/production.env"
export ARTEMIS_IMAGE_PREFIX=ghcr.io/g-offmoore/artemis-rsvp
export ARTEMIS_IMAGE_TAG="sha-$(git rev-parse HEAD)"
$DC config | grep '${' && echo "unresolved vars, stop" # should print nothing
$DC pull api web bot caddy
$DC --profile migrate run --rm migrate
$DC up -d --no-build --force-recreate api
docker inspect --format '{{.State.Health.Status}}' "$($DC ps -q api)"   # repeat until healthy
$DC up -d --no-build --force-recreate web
docker inspect --format '{{.State.Health.Status}}' "$($DC ps -q web)"
$DC up -d --no-build --force-recreate caddy
$DC up -d --no-build --force-recreate bot
$DC ps
```

### Rolling Back

Every `master` commit that passed CI has images in GHCR, so rolling back the app means recreating the containers on an older tag. Find the commit with `git log --oneline` or in the GHCR package's version list.

```bash
cd /opt/artemis/repo
DC="docker compose --env-file /etc/artemis/production.env"
export ARTEMIS_IMAGE_PREFIX=ghcr.io/g-offmoore/artemis-rsvp
export ARTEMIS_IMAGE_TAG=sha-<previous full commit sha>
$DC pull api web bot
$DC up -d --no-build --force-recreate api web bot
```

This doesn't undo database migrations. That's safe while migrations stay additive (new columns or tables), because older code ignores them. Caddy keeps the Caddyfile from the current checkout. The next normal deploy moves everything back to the head of `master`.

To confirm a service actually got a new container (not just "healthy," which a stale container also reports), compare `docker compose ps` output before and after — the `CREATED` column should read "seconds ago," not weeks.

Never write `docker compose config` output to a file on the host — it resolves every `${...}` reference inline, including `DATABASE_URL`, `DISCORD_TOKEN`, `SESSION_SECRET`, and every other secret. Pipe it directly into whatever check needs it instead of persisting it to disk.

Before deploying from a workstation or CI runner, run the Docker smoke path with placeholder env values:

```bash
docker compose --env-file .env.production.example config
docker compose --env-file .env.production.example build
docker compose --env-file .env.production.example run --rm --no-deps -e ARTEMIS_STARTUP_CHECK=true api npm --workspace @artemis/api run start:check
```

## Operator Event Workflow

### Multi-Guild

Artemis is a single deployment shared by every store's Discord server. There is no
per-deployment guild env var: the bot registers slash commands and seeds a default
`GuildSettings` row and event-type catalog (D&D, Daggerheart, Board Game) automatically
the moment it's invited to a new guild (Discord `guildCreate`). Staff then run the
`/ops set-*` commands below to customize that guild's defaults.

Web dashboard access is scoped per guild: on login, Artemis checks which guilds the
authenticated Discord user belongs to that Artemis also manages, and gates access using
each guild's own `staffRoleIds`/`adminRoleIds` (configured via `/ops` in that guild — see
`docs/SECURITY.md`). A user in more than one managed guild gets a guild switcher in the
dashboard topbar. `PLATFORM_ADMIN_DISCORD_USER_IDS` (comma-separated Discord user IDs) is
an optional allowlist for the platform operator's own account(s) to access every guild's
dashboard regardless of Discord membership or role — useful for supporting stores you
don't personally play in.

### First-Time Guild Setup

Before staff create events, configure guild defaults with the `/ops` Discord commands:

```text
/ops set-event-channel  channel:#event-announcements
/ops set-timezone       timezone:America/New_York
```

These settings are stored per guild in the `GuildSettings` table. The dashboard reads them automatically — no env var changes required after initial setup. Run `/ops settings` at any time to see the current values.

Supported IANA timezone values for US stores:

| Store location | Timezone string |
|----------------|----------------|
| Eastern        | America/New_York |
| Central        | America/Chicago |
| Mountain       | America/Denver |
| Pacific        | America/Los_Angeles |
| Hawaii         | Pacific/Honolulu |

### Creating an Event (Dashboard)

1. Open the dashboard at your configured `APP_DOMAIN`.
2. Authenticate with Discord OAuth.
3. To manage DMs/ambassadors, open **Ambassadors** in the top navigation or go directly to `/ambassadors`.
4. Fill in the Create Event form: event name, game, date (date picker), start time, end time, optional image URL, optional description.
5. The Discord channel defaults to the value set by `/ops set-event-channel` (or the `DISCORD_EVENT_CHANNEL_ID` env var as a fallback).
6. Click **Create event**. The API creates the DB record and immediately publishes a Discord embed to the configured channel.
7. You are redirected to the event detail page. The header shows **Discord post →** linking directly to the message.

### Creating an Event (Discord slash command)

Give the time one of two ways, not both:

```text
/event create  name:D&D Thursday Night  when:thu 6-10pm
/event create  name:D&D Thursday Night  date:6/18/2026  start_time:6:00 PM  end_time:10:00 PM
```

With `when`, Artemis shows a private preview first: the date, start and end in the server's timezone, the length, and the time in your own timezone. Nothing is posted until you press **Create and post**. The preview expires after 15 minutes, only you can confirm it, and pressing it twice creates one event. Examples: `fri 6pm` (4 hours by default), `next saturday 1pm for 4h`, `dec 12 6-10pm`. Artemis refuses times that are ambiguous, already passed, name a different timezone, or fall in a daylight-saving gap or repeat.

The dashboard's create form has the same **Quick time** box. It fills in the date and time fields for you to check before creating.

The command options changed in this release. The bot re-registers its commands when it starts, so restart the bot after deploying.

Optional parameters:
- `description` — shown in the Discord embed
- `image` — attach an event poster (Discord CDN URL is stored)
- `game` — D&D (default), Daggerheart, or Board Game

Accepted date formats: `2026-06-18` or `6/18/2026`.  
Accepted time formats: `18:00`, `6:00 PM`, `6PM`, `1800`.

The command uses the guild timezone from `/ops set-timezone` (falls back to `ARTEMIS_EVENT_TIME_ZONE` env var, then `America/New_York`).

### Editing an Event

Open the event detail page and expand **Edit Event**. Changes are saved to the database and the Discord embed is updated automatically if the event has been published.

### Cancelling an Event

Click **Cancel event** on the event detail page. The status is set to CANCELLED, pending message jobs are cancelled, and the Discord embed is updated without signup controls. The DB record is preserved.

### Publishing and Re-publishing

If the Discord post was not published automatically, or if the original message was deleted, use the **Publish Discord post** / **Refresh Discord post** button on the event detail page or run:

```text
POST /api/v1/events/:id/publish
```

The endpoint edits the existing message if `messageId` is known, or creates a new one if the message is missing or deleted, and updates `messageId` on the event record.

### Player Confirmations and Reminders

Artemis can DM players when they sign up and remind them before an event. This is **off for every server** until staff turn on **Settings → Player messages**. Turning it on does not send anything for past signups.

When it is on:

- **Signup confirmation:** one DM when someone signs up, or signs up again after cancelling. Clicking Join again, or changing backup availability, does not send another.
- **Reminders:** by default one, 24 hours before the start. Each event can set up to 3 reminder times (hours before, for example `24, 2`) and a short note on the event's Edit form. A blank field means no reminders for that event. Series occurrences copy the series' values when they are created.
- **Who gets reminders:** at each reminder time, players with an active signup, guests who are Discord members, and people running a table, one DM per person. Name-only guests are listed in the reminder their host receives. Waitlisted players get waitlist wording, never "your seat" wording.
- **Missed times are skipped:** someone who signs up after a reminder time does not get that reminder. If an event is moved, reminders for the old time are cancelled and new ones are planned.
- **Players choose:** in **My signup**, a player can mute reminders for one event, or stop all confirmations and reminders from Artemis in this server. Cancelling a signup cancels that person's pending reminders. These choices are checked again right before each DM is sent.
- **Not optional:** table assignment and waitlist notices after lock are status changes, not reminders. They are sent even if a player stopped reminder DMs.

A DM that Discord refuses (for example, the player blocks DMs from server members) is marked failed on the event's **Discord Sync** panel. The signup itself is not affected.

### Calendar Subscriptions

Artemis can publish events as calendar subscription links (`.ics`) that Google Calendar, Apple Calendar and Outlook can subscribe to.

- **Server and series links (staff):** on the dashboard's **Calendar** page, under **Calendar subscriptions**. Nothing is published until staff create a link. A link shows posted events (title, time, description, game and Discord post link), from 30 days ago to 180 days ahead. It never shows who signed up.
- **Personal links (members):** the **Calendar link** button in a member's **My signup** panel. It shows only that member's own signups and tables they run. Their table appears only after seating is released. It never shows guests, preferences or other members.
- **Shown once:** Artemis stores only a hash of each link, so a link can't be shown again. Members who lose theirs choose **New link**, which turns off the old one.
- **Turning links off:** staff turn off a server or series link with **Turn off** on the Calendar page. Members turn off their own with **Turn off** in the Calendar link panel. **Turn off all personal links** is for emergencies, such as links being posted publicly. A turned-off link returns "not found" from then on.
- **Not instant:** calendar apps check links on their own schedule, from every few minutes to about a day (Google Calendar is often several hours). Artemis asks for hourly checks, but apps may ignore that. Players should check Discord for last-minute changes.
- **One-way:** changes made in a calendar app do not reach Artemis. Edits and cancellations in Artemis keep the same calendar entry and mark it updated. Cancelled events stay in the feed as cancelled, so subscribed calendars show or remove them.
- **Links and logs:** links use `PUBLIC_BASE_URL`, which Compose sets from `WEB_APP_URL`. Caddy already sends `/api/v1/*` to the API, so no proxy change is needed. The API request log and ops alerts replace the token with `[redacted]`. Caddy has no access log configured. If you add one, redact `/api/v1/calendar/` paths there too. Feed requests share the API's rate limit (120 a minute per address).

### Image URL Support

Events support an optional image URL. The image appears in the Discord embed and in the dashboard event detail.

Requirements:
- Must be an `https://` URL.
- URL pathname must end in `.png`, `.jpg`, `.jpeg`, `.gif`, or `.webp` (case-insensitive).
- Discord CDN attachment URLs with query parameters (`?ex=...&is=...`) are accepted.

Binary upload to Object Storage is **not yet implemented**. To include an event poster, upload the image to a CDN or Discord channel and paste the URL. This is explicitly tracked as a future improvement.

### Date/Time Validation

Invalid or ambiguous dates return a user-friendly error before the API is called. Common cases:

- Past dates are rejected.
- End times before start times are auto-advanced by 24 hours (midnight crossover allowed).
- Times must be recognizable: `18:00`, `6:00 PM`, `6PM`, `1800`. Bare integers like `1700` without a colon or AM/PM are rejected with a clear example message.

## Next.js Runtime Strategy

- Build Next.js in CI only.
- Deploy `output: "standalone"` runtime output.
- Start with `node apps/web/server.js` inside the runtime image.
- Keep dashboard pages paginated and server-rendered where practical.
- Avoid runtime image optimization on the Nanode unless needed.
- Upgrade to Linode 2 GB if web RSS routinely exceeds 300 MB, swap is used during normal browsing, OOM restarts occur, or total RAM stays above 75%.

## Backup And Restore

Managed PostgreSQL backups are the primary provider recovery layer, but Artemis also writes encrypted logical backups to Object Storage.

Daily backup:

```bash
scripts/backup-postgres.sh
```

Monthly restore drill:

```bash
DRILL_DATABASE_URL=postgresql://... scripts/restore-drill.sh
```

Backup credential rules:

- Object Storage access keys are stored outside the Nanode in the team password manager.
- The encryption passphrase is stored separately from bucket credentials.
- Restore drills must prove a clean environment can download, decrypt, and restore the dump.

Recovery targets:

- RPO: provider-managed restore/PITR within the managed database restore window; worst-case fallback to the most recent daily logical dump.
- RTO v1 target: restore and cut over within 2 hours after an operator begins recovery.

## Metrics Protection

`/metrics` is not public. Caddy returns 404 for public `/metrics`; scrape the API container directly through one of:

- SSH tunnel to the host.
- Local container network access.
- A temporary reverse-proxy route with basic auth and IP allowlist.

The API also requires `METRICS_TOKEN` as a query token. Treat this as defense in depth, not a reason to expose metrics publicly.

## Discord Ops Acceptance

After configuring the bot role and permissions, run:

```text
/ops check
```

The check verifies:

- required intents are active enough for guild interactions;
- the bot can manage roles;
- the bot role is high enough to manage Artemis-owned roles;
- temporary roles can be created/deleted;
- event-style embeds can be posted/edited;
- DMs fail gracefully when closed.

Expected manual follow-up:

- Confirm the bot role sits above temporary event roles.
- Confirm Discord developer portal intents include the guild members intent.
- Confirm failed Discord operations surface to `DISCORD_OPS_WEBHOOK_URL`.

## Logs And Disk Cleanup

- Docker uses the `local` log driver with bounded log files.
- Scheduled jobs live in `deploy/cron/artemis.crontab` and run as the `deploy` user. Install or update with `mkdir -p ~/logs && crontab /opt/artemis/repo/deploy/cron/artemis.crontab`; logs go to `~/logs/`.
- Weekly cleanup (Sunday 04:30 UTC) uses `scripts/cleanup-docker.sh`: unused images and build cache older than 7 days. It also removes rollback-tagged images once they are unused and over 7 days old.
- Never automate `docker system prune --volumes`.
- `scripts/host-health.sh` runs every 15 minutes. It checks disk, memory pressure, unhealthy or stopped Artemis containers, and failed systemd units. It reads only `DISCORD_OPS_WEBHOOK_URL` from the env file, and posts there only when the set of problems changes (including "all clear") or once a day while a problem persists. State lives in `~/.local/state/artemis/host-health.state`.
- Disk thresholds: 70% warning, 85% critical, 90% urgent.
- Memory thresholds: swap above 1024 MB, or less than 96 MB available. A few hundred MB of swap holding idle pages is normal on the 1 GB Nanode.

## Known Tradeoffs

This is a cost-conscious production deployment, not a high-availability deployment.

Accepted v1 tradeoffs:

- One Nanode is a single application host.
- One-node managed PostgreSQL is not full HA.
- Brief deploy downtime is acceptable.
- Object Storage backups are required because provider backups alone are not enough.
- Upgrade to Linode 2 GB is expected if dashboard usage or event volume grows.
- Meetup integration is intentionally out of scope.
- Object Storage binary image upload is intentionally out of scope for v1. Use image URLs (https:// with a supported image extension).
- Discord slash commands require re-registration after any change to the `/ops` command definition. This happens automatically on bot restart.

# Discord Operations Acceptance Checklist

Run this before the first production event and after any Discord role hierarchy change.

- Bot is installed in the target guild.
- Bot has `Guilds` and `Guild Members` intents enabled in the Discord developer portal.
- Bot role has `Manage Roles`, `Send Messages`, `Manage Messages`, `Use Slash Commands`, and `Read Message History`.
- Bot role is above all Artemis temporary event roles.
- `/ops check` passes role create/delete and embed edit checks.
- Bot can assign/remove an Artemis-owned role from a test staff member.
- Bot can DM a test user, or closed DMs are handled without crashing.
- `/event create` replies privately to the organizer and the event post appears once in the channel.
- On the post, `Join` signs up (or shows the category choice), `Run a table` opens the table form, and `My signup` shows a private panel.
- The `My signup` panel shows only the user's own signup, offers guests, preferences, backup availability and cancel (with a confirmation), and updates the public post after each change.
- An older post with the previous buttons (RSVP, Guests, My Assignment, Cancel RSVP) still works, and switches to the new buttons after the first change.
- Rate-limit or failed Discord operations are retried when safe or reported to staff.
- Staff ops channel receives alerts from `DISCORD_OPS_WEBHOOK_URL`.

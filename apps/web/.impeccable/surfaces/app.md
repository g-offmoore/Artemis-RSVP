---
version: 1
slug: "app"
primary_target: "app"
related_targets: []
---

# Artemis dashboard (organizer app)

Scope: the whole authenticated organizer dashboard in `apps/web/app` (shell, Today/dashboard, events, series, calendar, templates, hosts, Discord sync, server setup, settings) plus the first-run flow for an admin with no servers. Mode: Operate.

Audience and job: store staff and community organizers, phone first and laptop equal, running events whose signups happen in Discord. The job on every page: see what needs me next and do it.

Constraints: keep server actions, form field names, API calls and behavior. Light and dark modes chosen by the user (system default). Color never carries a status alone. Copy follows docs/COPY_STYLE.md. Event wording from `eventWording` (never hard-code table/DM/player).

## Direction contract

THESIS: Time has a terminator. Everything upcoming is lit, everything past falls into a quiet shade band, and a single "Now" line divides them on every timeline and time-ordered list. It refuses the category default of stat cards over a long undifferentiated scroll.

OWN-WORLD: Lunar survey chart. Light: cool regolith grays (#f3f4f6 ground, white panels, #d3d8de hairlines, #0f1a2b ink). Dark: deep space navy (#0c1522 ground, #132033 panels, #24344a hairlines, #e8edf2 ink). Orbit teal reserved for the active stage and the one primary button. Albert Sans, one family, strict small size scale, tabular figures. Status tags are icon plus word on a tint; solid line is live, dashed is pending, struck is cancelled. Crescent-and-orbit mark from the draft logo.

STORY: The organizer opens an event and knows at once which stage it is in, what is ready, what needs them, and the one action that moves it forward. Nothing silently disappears; cancelled and removed things stay visible and labeled.

FIRST VIEWPORT: Silver rail (navy in dark) with mark, server switcher and nav. Event title and plain meta line. Stage timeline across the width with shaded past stages, the Now terminator, lit upcoming stages. A "Next" row with one teal button. A three-part readiness strip (Discord post, hosts, seating). Tabs for the event's work areas below. On phone the next action docks at thumb reach.

FORM: Lunar Chart, position 6 of the grounded list in round 3. seed:a891c5d493c3dc02

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

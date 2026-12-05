# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Store staff and owners** at community game stores, and **organizers of TTRPG / organized-play communities** that run events through a Discord server. They create events and recurring series, staff them with hosts (GMs, DMs, ambassadors), watch signups, seat people, run the waitlist and confirm who showed up.
- They work on the fly from a **phone** (at the store, on event night, between customers) and also sit down at a **laptop** in downtime to set things up. Phone is the likely priority; desktop must never feel second class. Event creation and edits mostly happen from Discord or the mobile website.
- **Server admins** setting Artemis up for the first time (often the same person as the owner).
- Players and hosts sign up in Discord, never on the website. The dashboard is for admins and event organizers only.

## Product Purpose

Artemis is a Discord-native event operations assistant. The dashboard is where staff configure, review and run what the bot does in Discord: events, series, hosts, seating, waitlists, attendance, reminders, exports and server setup.

Success: a staff member can answer "what's coming up, who's attending, who's hosting, where does everyone sit, who actually showed up" in seconds, and take the next action for an event without hunting for it.

## Positioning

General calendar bots (Apollo, Sesh) post an event and collect RSVPs. Artemis runs the event: one post covers many tables, hosts claim tables, players RSVP into a shared pool, Artemis seats them (Normal/Heroic categories, soft/hard caps, groups, preferences), runs the waitlist with claim windows, and confirms attendance afterward. Seating and staffing are the edge.

## Operating Context

- Discord is the primary interface. Every dashboard action mirrors or controls something staff see in their Discord server (event posts, DMs, roles, channels).
- Events move through states: draft, scheduled/posted, signups open, seating locked, completed, cancelled. Each state has a different primary job (publish, manage signups and seating, take attendance).
- Recurring series generate occurrences that still need publishing.
- One login can manage several Discord servers (guild switcher). Platform admins can see stores they are not members of.
- Times belong to the server's default time zone.
- Events range from simple RSVPs to multi-activity nights: one signup can cover several game systems (for example D&D, Daggerheart and DCC tables in one evening) with distinct player and GM roles per activity. Hierarchy: event, activity, table or group, signup role. Simple events hide the inner layers.
- Served communities include board games, live meetups, D&D, Magic: The Gathering, Blood on the Clocktower, werewolf, live listen-alongs, Daggerheart and West Marches play. TTRPG is common but must never define the product's look.

## Capabilities and Constraints

- Next.js 16 app router web app (`apps/web`) talking to a NestJS API; Discord OAuth sign-in; server actions for writes. Behavior, form field names and API calls are load-bearing.
- Event kinds vary (TTRPG, board games, tournaments, classes, plain RSVPs). Wording comes from the event type (`eventWording`): attendee/host/group, and seating only where the event is seated.
- Planned, not built: payments and subscriptions (must feel premium, including for free users); a first-run flow for an admin with no servers ("B01": bot invite link, session refresh).
- Undecided: pricing, plan names, what free vs paid includes.

## Brand Commitments

- Name: Artemis, partly a wink at replacing the Apollo RSVP bot.
- Draft logo (informal, not final): a navy roundel with a silver ring, a crescent moon, a small astronaut, a teal orbit ring and the wordmark ARTEMIS in wide geometric capitals. The space and moon world is the brand's starting point; apply it with restraint, never as fantasy or sci-fi costume.
- No palette or fonts are set. Colors sampled from the draft logo (navy, teal, lunar silver) are a suggestion only.
- Light and dark modes are both required. Follow the device setting by default and let each user choose.
- Copy follows `docs/COPY_STYLE.md`: plain and short, second person, sentence case, no hype or fantasy flavor text, no em dashes, the event's own words for attendees/hosts/groups.

## Evidence on Hand

- No testimonials, customer logos, metrics or pricing exist. Do not invent them.
- Real product docs: `artemis_final_state_product_proposal.md`, `rules.md`, `docs/COPY_STYLE.md`.

## Product Principles

1. Every page answers "what needs me next?" before it shows everything else.
2. Phone and laptop are both first class; nothing important hides behind a hover or a wide table.
3. Speak the store's language, not the database's: no raw enum names, IDs or UTC where a person reads.
4. Premium means calm, precise and trustworthy for every user, free tier included.
5. Discord stays the source of truth; the dashboard shows what is live there and what is not yet.

## Accessibility & Inclusion

WCAG 2.2 AA as the working standard in both light and dark modes: keyboard reachable, visible focus, 44px touch targets on phone. Color never carries meaning alone (WCAG 1.4.1): every status pairs an icon or shape with a word.

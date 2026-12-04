# Writing for Artemis

Artemis runs all kinds of events: tabletop RPG nights, board game nights,
tournaments, classes and plain RSVPs. Everything people read (Discord posts,
DMs, buttons, the dashboard) should fit any of them.

## Use the event's own words

Never hard-code "table", "DM", "player" or "ambassador" in text people see.
Take the words from the event type:

- Domain and bot: `wordingFor(event.eventType, event.gameSystem)` (or
  `eventWording` from `@artemis/domain/event-kinds` on the web).
- It gives `attendee(s)`, `host(s)`, `group(s)` and the switches that decide
  what to mention: `takesSignups`, `hostsEnabled`, `seated`, `usesCategories`.

If a part of signup is off, don't mention it. An event without seating never
talks about seats, tables or assignment; it talks about spots.

Normal/Heroic only appears for TTRPG events playing D&D (`usesCategories`).

## Tone

- Plain and short. Say what happened and what the person can do next.
- Second person: "You're signed up." not "Your registration has been recorded."
- No hype, no flavor text, no "adventurers", "quests" or "your party awaits".
- No em dashes. Use a period, a colon or "to" for ranges ("5 to 6 seats").
- Sentence case for buttons and headings: "Run a table", "Signup settings".
- One emoji at most, at the start of a DM title, and only where it already is.

## Examples

| Instead of | Write |
|---|---|
| Ambassador registration recorded: X (Open, 5/6). | You're running **X** (5 to 6 seats). |
| There isn't a compatible Heroic seat right now. Artemis will update your status. | No Heroic seat is free right now. If one opens, you'll get it. |
| This message is private to you as the event organizer. | Only you get this message. |
| Backup DM request — Event | **Event** needs another DM |

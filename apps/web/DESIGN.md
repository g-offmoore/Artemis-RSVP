---
name: Artemis dashboard
description: Organizer dashboard for a Discord-native event bot; a lunar survey chart where time has a terminator.
colors:
  bg: "#f2f4f6"
  panel: "#ffffff"
  panel-2: "#f7f8fa"
  rail: "#e7eaee"
  shade: "#e8ebef"
  line: "#d7dce2"
  line-strong: "#b4bdc8"
  ink: "#0f1a2b"
  ink-2: "#364254"
  muted: "#586374"
  accent: "#1a7880"
  accent-fill: "#2a9da6"
  accent-ink: "#03161a"
  accent-tint: "#def1f2"
  ok: "#1a6a43"
  ok-tint: "#e1f0e7"
  warn: "#8a4700"
  warn-tint: "#fbebd6"
  danger: "#a3241c"
  danger-tint: "#fbe5e2"
  info: "#2b4a73"
  info-tint: "#e4ecf6"
  mark-ground: "#0f1a2b"
  mark-moon: "#e6eaee"
  mark-orbit: "#3fb5be"
  bg-dark: "#0b1420"
  panel-dark: "#121d2d"
  panel-2-dark: "#0f1927"
  rail-dark: "#0d1725"
  shade-dark: "#0e1826"
  line-dark: "#22324a"
  line-strong-dark: "#3a4e6c"
  ink-dark: "#e7ecf2"
  ink-2-dark: "#c4cfdb"
  muted-dark: "#95a4b8"
  accent-dark: "#66cdd4"
  accent-fill-dark: "#3fb5be"
  accent-tint-dark: "#12343a"
  ok-dark: "#74d3a1"
  ok-tint-dark: "#11301f"
  warn-dark: "#f2b660"
  warn-tint-dark: "#382810"
  danger-dark: "#ff958c"
  danger-tint-dark: "#3b1714"
  info-dark: "#a9c4ea"
  info-tint-dark: "#16263d"
  mark-ground-dark: "#1b2a40"
typography:
  display:
    fontFamily: "Albert Sans, ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "clamp(1.75rem, 4vw, 2.375rem)"
    fontWeight: 800
    lineHeight: 1.15
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "Albert Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 800
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  title-lg:
    fontFamily: "Albert Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.01em"
  title:
    fontFamily: "Albert Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 700
    lineHeight: 1.2
  body:
    fontFamily: "Albert Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "tnum"
  body-sm:
    fontFamily: "Albert Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Albert Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 600
    lineHeight: 1.4
  label-xs:
    fontFamily: "Albert Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 700
    lineHeight: 1.4
  stat:
    fontFamily: "Albert Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.875rem"
    fontWeight: 800
    lineHeight: 1.1
    letterSpacing: "-0.02em"
    fontFeature: "tnum"
  now-flag:
    fontFamily: "Albert Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 800
    lineHeight: 1
    letterSpacing: "0.04em"
rounded:
  chip: "4px"
  tag: "5px"
  sm: "6px"
  md: "10px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "6px"
  md: "8px"
  lg: "14px"
  xl: "16px"
  2xl: "20px"
  3xl: "24px"
  gutter: "40px"
components:
  button-primary:
    backgroundColor: "{colors.accent-fill}"
    textColor: "{colors.accent-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "0 16px"
    height: "40px"
  button-secondary:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "0 16px"
    height: "40px"
  button-secondary-hover:
    backgroundColor: "{colors.panel-2}"
  button-danger:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.danger}"
    rounded: "{rounded.sm}"
    padding: "0 16px"
    height: "40px"
  button-danger-hover:
    backgroundColor: "{colors.danger-tint}"
  button-quiet:
    textColor: "{colors.ink-2}"
    rounded: "{rounded.sm}"
    padding: "0 16px"
    height: "40px"
  button-small:
    rounded: "{rounded.sm}"
    padding: "0 10px"
    height: "32px"
  input:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "8px 12px"
    height: "40px"
  tag-ok:
    backgroundColor: "{colors.ok-tint}"
    textColor: "{colors.ok}"
    rounded: "{rounded.tag}"
    padding: "0 8px 0 6px"
    height: "24px"
  tag-warn:
    backgroundColor: "{colors.warn-tint}"
    textColor: "{colors.warn}"
    rounded: "{rounded.tag}"
    height: "24px"
  tag-danger:
    backgroundColor: "{colors.danger-tint}"
    textColor: "{colors.danger}"
    rounded: "{rounded.tag}"
    height: "24px"
  tag-info:
    backgroundColor: "{colors.info-tint}"
    textColor: "{colors.info}"
    rounded: "{rounded.tag}"
    height: "24px"
  tag-neutral:
    backgroundColor: "{colors.panel-2}"
    textColor: "{colors.ink-2}"
    rounded: "{rounded.tag}"
    height: "24px"
  nav-link:
    textColor: "{colors.ink-2}"
    rounded: "{rounded.sm}"
    padding: "0 10px"
    height: "40px"
  nav-link-active:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
  tab:
    textColor: "{colors.muted}"
    padding: "0 14px"
    height: "44px"
  tab-active:
    textColor: "{colors.ink}"
  section-panel:
    backgroundColor: "{colors.panel}"
    rounded: "{rounded.md}"
    padding: "20px"
  next-step:
    backgroundColor: "{colors.panel}"
    rounded: "{rounded.md}"
    padding: "16px 20px"
  empty-state:
    textColor: "{colors.muted}"
    rounded: "{rounded.md}"
    padding: "20px"
  now-flag:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.bg}"
    typography: "{typography.now-flag}"
    padding: "2px 6px"
---

# Design System: Artemis dashboard

## Overview

**Creative North Star: "Lunar Chart"**

A survey chart of an event's life. Time has a terminator: everything upcoming is lit on white panels, everything past falls into a quiet shade band, and one solid ink line labeled NOW divides them on every timeline and time-ordered list (stage timeline, event tables, calendar). The organizer opens a page and reads, in order: where things stand, the one next step, what is ready, then the work areas.

The surface is calm and dense: cool regolith grays in light, deep-space navy in dark, one family (Albert Sans) on a strict small scale with tabular figures, hairline borders instead of shadows, and orbit teal held back for the current stage and the single primary action. Nothing disappears: cancelled and past things stay on the page, shaded or struck, and labeled.

The space world comes only from palette, the crescent-and-orbit mark and the terminator metaphor. No stars, no sci-fi chrome, no fantasy flavor; served communities range far beyond TTRPG.

**Key Characteristics:**
- A NOW terminator (2px ink rule plus an ink flag) on every time-ordered view; past rows and stages sit on the shade color.
- Status is always icon plus word in a tinted tag; line style carries state without color (solid live, dashed pending, struck cancelled).
- One teal-filled button per view; everything else is secondary, quiet or danger-outline.
- Flat hairline panels; shadow only on lifted or floating things.
- Phone and laptop equal: the rail becomes a top bar and menu, the next step docks at thumb reach.

## Colors

Cool neutral grays carry almost everything; orbit teal is a signal, and four status tones each come as an ink-and-tint pair. Every token has a dark twin (`-dark` keys) applied by `prefers-color-scheme` unless the person picked a theme (`html[data-theme]`).

### Primary
- **Orbit Teal** (accent-fill): fill of the primary button and the current-stage dot; the dark-theme fill is the logo's orbit ring. Text on it is near-black teal (accent-ink) in both themes.
- **Deep Orbit Teal** (accent): text links inside the content area, the active nav icon, focus rings, action-card icons. Lighter in dark mode for contrast.
- **Teal Haze** (accent-tint): the halo around the current-stage dot and text selection.

### Neutral
- **Regolith Ground / Deep Space** (bg): page ground. Also the ink of NOW and today flags.
- **Lit Panel** (panel): every container, the lit (upcoming) side of the terminator.
- **Dust** (panel-2): table headers, hover fills, segmented-control track, disabled and read-only inputs, past calendar days.
- **Silver Rail** (rail): the sidebar and phone top bar. Navy in dark.
- **Shade** (shade): the past side of the terminator: done stages, past table rows.
- **Hairline** (line) and **Strong Hairline** (line-strong): borders and dividers; line-strong for input strokes, secondary-button borders, pending dashes and the hollow stage dot.
- **Space Ink** (ink), **Ink 2** (ink-2), **Muted** (muted): primary text and the terminator line; secondary text and labels; meta lines, helper text, captions.

### Status tones
- **ok** green: posted, signups open, ready, attended, sent.
- **warn** amber: not posted, waiting, needs attention.
- **danger** red: cancelled, failed, no-show; also the danger button and invalid inputs.
- **info** slate blue: scheduled, open, locked, walk-in.
- **neutral** (panel-2 with a hairline border): draft, finished, archived, skipped, unknown.

Tone assignments live in `src/lib/labels.ts`; reuse them instead of choosing a tone per page.

### Named Rules
**The One Teal Rule.** Teal fill appears on the current stage dot and at most one button per view. Links and the active nav icon use teal text; nothing else is teal.

**The Color Is Never Alone Rule.** Tone tints only reinforce. Every status carries an icon and a word; every state also reads from line style or position.

## Typography

**Display Font:** Albert Sans (self-hosted variable woff2, weights 400 to 800; system sans fallback)
**Body Font:** Albert Sans
**Label/Mono Font:** none; one family, tabular figures on `body` globally.

**Character:** A clear geometric grotesque used at a small, fixed product scale; hierarchy comes from weight (400 / 600 / 700 / 800) more than size.

### Hierarchy
- **Display** (800, clamp 1.75 to 2.375rem, 1.15): the first-run welcome headline only.
- **Headline** (800, 1.75rem, -0.02em): page `h1`. 1.5rem on phone.
- **Title large** (700, 1.375rem): `h2` section headings in a subsection, calendar month title.
- **Title** (700, 1.0625rem): `h3`, panel headings, next-step heading, details summary heading.
- **Body** (400, 0.9375rem, 1.5): all running text, inputs, table cells. Description lines cap at 70ch.
- **Body small** (0.8125rem): meta lines, helper text, stage details, status tags (700).
- **Label** (600, 0.8125rem, ink-2): form labels, nav group labels at 0.75rem.
- **Label xs** (700, 0.75rem, muted): table headers, tab counts.
- **Stat** (800, 1.875rem; 1.5rem on phone): counts in the stat strip, with a smaller "of N" in muted 600.

### Named Rules
**The Sentence Case Rule.** Headings, labels, buttons and table headers are sentence case. Uppercase is reserved for the ARTEMIS wordmark (letter-spaced 0.16em), the NOW and today flags, and the calendar weekday header.

**The Tabular Rule.** Numbers line up: tabular figures are on by default; counts right-align in tables (`.num`).

## Layout

- **Shell:** a 236px sticky rail (mark and wordmark, server switcher, grouped nav "Run events" / "Server", theme toggle and account at the foot) beside a content column, max 1240px, padded 28px 40px 64px. Signed-out pages (welcome) drop the rail and center a 44rem column.
- **Page order:** breadcrumbs, page-title (h1 plus a muted meta line, page actions right), then on an event: stage timeline, next step, readiness strip, tabs. Every page leads with "what needs me next" (Today opens with Needs you, then Coming up).
- **Rhythm:** 16 to 24px between blocks (panels carry 20px bottom margin), 20px panel padding, 14px by 16 to 20px cell padding in strips and lists. Forms use an auto-fit grid of 15rem minimum columns (12rem in `compact`) with 16px gaps.
- **Strips:** readiness, stats and facts are one bordered panel split into auto-fit cells by internal hairlines, not separate cards.
- **Phone (max-width 860px):** the rail hides; a sticky blurred top bar holds the mark, the server switcher and a Menu disclosure that drops a sheet with the nav, theme toggle and account. Content padding drops to 20px 16px with 96px bottom room. The page-title stacks. The stage timeline turns vertical and the NOW line turns horizontal across the current stage. The next step docks to the bottom edge (description hidden, safe-area padding). Readiness cells stack. Tables either scroll sideways inside `.table-wrap` (34rem minimum) or drop columns (event tables hide When and Groups and show the time under the title). The month calendar becomes an agenda: empty days and outside days fold away. Buttons grow to 44px.

## Elevation & Depth

Flat by default: depth comes from tonal layering (ground, panel, dust, shade) and 1px hairlines. Two shadows exist, both tokens that flip per theme.

### Shadow Vocabulary
- **Lift** (`--shadow`: light `0 1px 2px rgb(15 26 43 / 0.06), 0 2px 8px rgb(15 26 43 / 0.05)`; dark `0 1px 2px rgb(0 0 0 / 0.3)`): the next-step panel, the active nav link, the selected segment and the pressed theme option.
- **Float** (`--shadow-pop`: light `0 8px 24px rgb(15 26 43 / 0.14), 0 2px 6px rgb(15 26 43 / 0.08)`; dark `0 10px 30px rgb(0 0 0 / 0.45), 0 2px 6px rgb(0 0 0 / 0.3)`): things that float over content: the sticky save bar, the docked next step on phone, the phone menu sheet.

### Named Rules
**The Lift Means Selected Rule.** A resting container never carries a shadow. Lift marks the one selected or next thing; float marks something pinned over the page.

## Shapes

Gently rounded rectangles: 10px for panels, strips, tables, notices and the calendar grid; 6px for buttons, inputs, nav links and the Open/Close pill; 5px for status tags; 4px for date chips, calendar entries and flags; full pill for tab counts; circles only for stage dots and welcome step numbers. Borders are 1px hairlines. Dashed borders mean "pending or not yet": upcoming stages (an 8px dash under the cell), date chips, empty states, and the dividers between welcome steps.

## Components

### Buttons
- **Shape:** 6px corners, 40px tall (44px on phone), 0 16px padding, 700 weight, icon 16px with an 8px gap.
- **Primary:** orbit-teal fill, accent-ink text. Hover mixes 12% ink into the fill; active nudges down 1px. One per view.
- **Secondary:** panel fill, ink text, strong-hairline border; hover dust fill and ink-2 border. The default for every other action.
- **Danger:** panel fill, danger text, danger-tinted border; hover danger tint. Cancel, delete, remove.
- **Quiet:** transparent, ink-2 text; hover dust. Low-stakes inline actions.
- **Small:** 32px tall, 0 10px, body-small text; combine with any variant.
- **Disabled:** 55% opacity, not-allowed cursor.

### Status tags (StatusTag)
Icon (14px, stroke 2.5) plus word on a tone tint, 24px tall, 5px corners, 700 body-small. Icons: ok Check, warn AlertTriangle, danger Ban, info Info, neutral Circle. Neutral keeps a hairline border on dust; toned tags drop the border. Use for every status, readiness word and needs-you reason.

### Stage timeline (StageTimeline)
An ordered strip of an event's stages in one bordered panel. Done: shade fill, solid ink-2 dot. Current: 8px teal dot with a teal-haze halo, 800 label, a 2px ink terminator on its left edge and a NOW flag. Upcoming: hollow dot, dashed bottom rule. Cancelled: struck label. Each stage shows a one-line detail beneath.

### Next step
A lifted panel with "Next: …" (title) and a one-line why (muted), and the action(s) right. It holds the view's one primary button. Add `docked` so it pins to the bottom on phone.

### Readiness list
A strip of auto-fit cells (220px minimum): a StatusTag word plus what (700), a muted why, an optional link to the fix. Used for event readiness (Discord post, hosts, seating) and the Settings setup check (`readiness checklist`).

### Needs list
Today's "Needs you": a bordered list of full-row links (title and when, StatusTag plus reason, arrow). Empty: an empty-state line.

### Tabs (Tabs)
The work areas of one page. A sticky row on the ground color under a hairline; 44px tabs, muted 600 text, the active tab ink with a 2px ink underline; optional pill count. Panels stay mounted (hidden) so half-filled forms survive; the URL hash deep-links; arrow, Home and End keys move.

### Section panel vs subsection
- **Section panel:** a bordered 10px panel with 20px padding for a self-contained block of work (a form, a list with its heading).
- **Subsection:** unboxed, 28px top margin, `h2` at title-large, for top-level page regions that contain their own panels or tables (Needs you, Coming up). Use `.first` to drop the top margin.
- **Section heading:** heading plus muted description left, a link or action right.

### Details with Open/Close
A section panel built on `details`: the summary is a full-width row (title, muted description) with a 32px pill on the right reading "Open" or "Close" with a chevron. Open adds a hairline under the summary. Use for secondary work that should stay visible but folded (Add a table, Past events). Lighter form extras use `more-options` (bordered disclosure with a bold summary).

### Inputs / Fields
- **Style:** panel fill, strong-hairline stroke, 6px corners, 40px tall, 8px 12px padding. Labels sit above in label style with an optional small helper.
- **Focus:** stroke turns focus teal plus a 3px 25% teal ring. Hover: ink-2 stroke.
- **Error / Disabled:** `aria-invalid` gives a danger stroke; disabled and read-only use the dust fill. Checkboxes and radios stay 17px with teal accent color.
- **Fieldsets** group a form by when / what / where under a small bold legend.

### Segmented control
A dust track with a 3px inset and 10px corners; options are radios; the checked option becomes a lifted panel pill in ink. Used for exclusive modes: One time / Repeats weekly, calendar Month / Week, theme Auto / Light / Dark (button variant with `aria-pressed`).

### Date chips
A wrapping list of small 4px dashed-border chips in body-small tabular figures: the next dates a recurrence will produce. Dashed because they are not events yet.

### Save bar
A sticky bottom bar on long settings forms: float shadow, status text left, the save action right.

### Empty states
- **Line:** `empty-state`, a dashed 10px box with centered muted text ("Nothing is waiting on you.").
- **Card:** `empty-state-card`, a dashed strong-hairline panel with an `h3`, a muted sentence and actions; for a page with nothing yet.

### Notices
A 10px panel with an icon and a sentence, tinted by tone (`data-tone`), for page-level results and warnings (cancelled event, sync failed). Form results use `form-message` with a check or "!" prefix.

### Navigation
Rail nav links: 40px, 18px muted icon, ink-2 500 text; hover a translucent panel fill; current page (`aria-current`) is a lifted panel pill with 700 ink text and a teal icon. Groups carry a small muted label. On phone the same nav lives in the Menu sheet.

### Event table (EventTable)
Upcoming events in time order under a NOW row (2px ink rule and flag); past events fold into a "Past events" details panel, newest first, rows on shade. Cancelled titles are struck. Columns: Event (title, game, time on phone), When, Status, Signed up (n of cap), Groups.

### Calendar
A 7-column grid with 1px line gaps. Past days on dust in muted text; today gets a 2px ink top edge and an ink "Today" flag; events are 4px dust blocks with a time line and a 600 title. Phone: an agenda list.

### Mark (ArtemisMark)
Crescent moon in a navy roundel with a teal orbit ellipse, drawn from the draft logo, 28px in the rail and 30px in the top bar, beside the wordmark ARTEMIS (800, 0.16em). A stand-in until a final logo exists.

## Do's and Don'ts

### Do:
- **Do** draw the NOW terminator on every time-ordered view: 2px ink line plus an ink NOW flag, past items on the shade color, upcoming on panel.
- **Do** show every status with StatusTag (icon plus word) and the tone from `src/lib/labels.ts`.
- **Do** use line style for state: solid for live, dashed for pending or not yet, struck for cancelled.
- **Do** keep cancelled and past things on the page, labeled, instead of removing them.
- **Do** give each view exactly one teal primary button, inside the next step when there is one; make every other action secondary, quiet or danger.
- **Do** show times in the server's time zone with the zone named ("Fri, Dec 11 · 6:00 to 10:00 PM EST") through `src/lib/format.ts`.
- **Do** write plain, short, second-person, sentence-case copy: "Next: lock seating", "Nothing is waiting on you." Use the event's own words from `eventWording` for attendees, hosts and groups.
- **Do** keep touch targets at 44px on phone and dock the next step at the bottom.
- **Do** let wide tables scroll inside `.table-wrap` or drop secondary columns at 860px.

### Don't:
- **Don't** put teal on anything but the current stage, the one primary button, links and the active nav icon.
- **Don't** let color carry a status alone, or use a tone tint without its icon and word.
- **Don't** show raw enum names, Discord IDs or UTC where a person reads.
- **Don't** add shadows to resting panels or cards; lift is for the selected or next thing, float for pinned bars and sheets.
- **Don't** add a second font, decorative space imagery, fantasy flavor text or em dashes.
- **Don't** add small uppercase labels above headings; uppercase stays with the wordmark, the NOW and today flags and the weekday header.
- **Don't** lead a page with a row of stat cards; lead with what needs the organizer next.
- **Don't** hard-code table, DM or player wording.

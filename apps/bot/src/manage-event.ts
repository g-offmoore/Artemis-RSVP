import {
  ActionRowBuilder,
  type AutocompleteInteraction,
  ButtonBuilder,
  ButtonStyle,
  type ChatInputCommandInteraction,
  type MessageComponentInteraction,
  type MessageContextMenuCommandInteraction,
  MessageFlags,
  type ModalActionRowComponentBuilder,
  ModalBuilder,
  type ModalSubmitInteraction,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
} from "discord.js";
import {
  type CardButton,
  EventDateTimeInputError,
  MANAGE_IDS,
  ManageInputError,
  type ManageEventInput,
  basicsPatch,
  describeEventTime,
  eventIdFromPostCustomIds,
  formatReminderOffsets,
  manageCardView,
  parseManageCustomId,
  parseNaturalEventTime,
  parseReminderOffsets,
  parseShortageHours,
  tableSizeInput,
  whenInputText,
  wordingFor,
} from "@artemis/domain";
import type { ArtemisApi } from "./api.js";
import { PendingEdits } from "./pending-edits.js";
import { STAFF_ONLY_MESSAGE } from "./staff-access.js";

/**
 * Staff "Manage event" card: a private message with one Edit button per
 * setting, opened from the post's Apps menu, the staff row on "My signup", or
 * /event edit. Members never see it: every entry point is ephemeral or hidden
 * by Discord permissions, and every button, select and modal here re-checks
 * staff access before doing anything (a role can be removed while the card is
 * open, and Discord lets admins show commands to anyone).
 */

export type ManageApi = Pick<
  ArtemisApi,
  | "getEvent"
  | "getEvents"
  | "updateEvent"
  | "updateTable"
  | "createTable"
  | "runAssignments"
  | "lockAssignments"
  | "cancelEvent"
  | "publishEvent"
>;

type StaffCheckable = {
  guildId: string | null;
  member: unknown;
  memberPermissions: { has(permission: bigint): boolean } | null;
};

export type ManageDeps = {
  api: ManageApi;
  isStaff(interaction: StaffCheckable): Promise<boolean>;
  timeZone(guildId: string): Promise<string>;
  webAppUrl?: string | null;
  userFacingError(error: unknown): string;
  formatAssignmentResult(result: unknown): string;
  logger: { warn(details: unknown, message: string): void };
  now?: () => Date;
};

type CardEvent = ManageEventInput & { guildId: string };

const NOT_FOUND_MESSAGE = "Artemis couldn't find that event. It may have been deleted. Pick it again from /event edit.";
const NOT_A_POST_MESSAGE =
  "That message isn't an Artemis event post. Right-click the post that has the Join button, then Apps → Manage event.";

const BUTTON_STYLES: Record<Exclude<CardButton["style"], "link">, ButtonStyle> = {
  primary: ButtonStyle.Primary,
  secondary: ButtonStyle.Secondary,
  success: ButtonStyle.Success,
  danger: ButtonStyle.Danger,
};

function buttonRow(buttons: CardButton[]) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    ...buttons.map((b) =>
      "url" in b
        ? new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(b.url).setLabel(b.label)
        : new ButtonBuilder().setCustomId(b.customId).setLabel(b.label).setStyle(BUTTON_STYLES[b.style]),
    ),
  );
}

function isNotFound(error: unknown) {
  return typeof error === "object" && error !== null && (error as { status?: unknown }).status === 404;
}

export function createManageEvent(deps: ManageDeps) {
  const pending = new PendingEdits();
  const now = () => deps.now?.() ?? new Date();

  async function loadEvent(eventId: string): Promise<CardEvent> {
    return (await deps.api.getEvent(eventId)) as CardEvent;
  }

  async function cardPayload(eventId: string, notice?: string | null) {
    const event = await loadEvent(eventId);
    const view = manageCardView(event, {
      timeZone: await deps.timeZone(event.guildId),
      webAppUrl: deps.webAppUrl,
      notice,
    });
    const rows: Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>> =
      view.buttonRows.slice(0, -1).map(buttonRow);
    if (view.tableSelect) {
      rows.push(
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId(view.tableSelect.customId)
            .setPlaceholder(view.tableSelect.placeholder)
            .addOptions(view.tableSelect.options),
        ),
      );
    }
    rows.push(buttonRow(view.buttonRows[view.buttonRows.length - 1]));
    return { content: view.content, components: rows, allowedMentions: { parse: [] } };
  }

  /** Redraws the card in the message the interaction already deferred. */
  async function render(
    interaction: { editReply(options: unknown): Promise<unknown> },
    eventId: string,
    notice?: string | null,
  ) {
    try {
      await interaction.editReply(await cardPayload(eventId, notice));
    } catch (error) {
      deps.logger.warn({ error, eventId }, "Could not draw the Manage event card");
      await interaction.editReply({
        content: isNotFound(error) ? NOT_FOUND_MESSAGE : deps.userFacingError(error),
        components: [],
      });
    }
  }

  async function denyUnlessStaff(interaction: StaffCheckable & { reply(options: unknown): Promise<unknown> }) {
    if (await deps.isStaff(interaction)) return false;
    await interaction.reply({ content: STAFF_ONLY_MESSAGE, flags: MessageFlags.Ephemeral }).catch(() => undefined);
    return true;
  }

  function errorNotice(error: unknown, eventId: string) {
    if (error instanceof ManageInputError || error instanceof EventDateTimeInputError) return error.message;
    deps.logger.warn({ error, eventId }, "Manage event change failed");
    return isNotFound(error) ? NOT_FOUND_MESSAGE : deps.userFacingError(error);
  }

  // A modal must be the first reply, within 3 seconds, so the staff check and
  // the event load run together.
  async function staffAndEvent(interaction: MessageComponentInteraction, eventId: string) {
    const [allowed, loaded] = await Promise.all([
      deps.isStaff(interaction),
      loadEvent(eventId).then(
        (event) => ({ event, error: null }),
        (error: unknown) => ({ event: null, error }),
      ),
    ]);
    if (!allowed) {
      await interaction.reply({ content: STAFF_ONLY_MESSAGE, flags: MessageFlags.Ephemeral });
      return null;
    }
    if (!loaded.event) {
      await interaction.reply({ content: errorNotice(loaded.error, eventId), flags: MessageFlags.Ephemeral });
      return null;
    }
    return loaded.event;
  }

  async function confirm(
    interaction: MessageComponentInteraction,
    content: string,
    yes: { customId: string; label: string },
    no: { customId: string; label: string },
  ) {
    await interaction.editReply({
      content,
      components: [
        buttonRow([
          { ...yes, style: "danger" },
          { ...no, style: "secondary" },
        ]),
      ],
      allowedMentions: { parse: [] },
    });
  }

  async function mutate(
    interaction: { editReply(options: unknown): Promise<unknown> },
    eventId: string,
    change: () => Promise<string>,
  ) {
    let notice: string;
    try {
      notice = await change();
    } catch (error) {
      notice = errorNotice(error, eventId);
    }
    await render(interaction, eventId, notice);
  }

  /** Buttons and selects on the card (and "Manage event" on My signup). */
  async function handleComponent(interaction: MessageComponentInteraction): Promise<boolean> {
    const id = parseManageCustomId(interaction.customId);
    if (!id || id.kind !== "component") return false;
    const { eventId } = id;
    const actor = interaction.user.id;

    // These open a modal, which has to be the first reply.
    if (id.action === "basics" || id.action === "when" || id.action === "remind" || id.action === "table") {
      const event = await staffAndEvent(interaction, eventId);
      if (!event) return true;
      if (id.action === "basics") await interaction.showModal(basicsModal(event));
      if (id.action === "when") await interaction.showModal(whenModal(event, await deps.timeZone(event.guildId)));
      if (id.action === "remind") await interaction.showModal(remindersModal(event));
      if (id.action === "table") {
        const tableId = interaction.isStringSelectMenu() ? interaction.values[0] : null;
        const table = event.tables?.find((t) => t.id === tableId);
        if (!table) {
          await interaction.reply({
            content: "That table isn't part of this event any more. Press Refresh on the card.",
            flags: MessageFlags.Ephemeral,
          });
          return true;
        }
        await interaction.showModal(tableModal(event, table));
      }
      return true;
    }

    if (id.action === "host") {
      if (await denyUnlessStaff(interaction)) return true;
      const hostId = interaction.isUserSelectMenu() ? interaction.values[0] : null;
      if (!hostId) {
        await interaction.reply({ content: "Pick who runs the table.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const member = interaction.isUserSelectMenu() ? interaction.members.get(hostId) : undefined;
      const user = interaction.isUserSelectMenu() ? interaction.users.get(hostId) : undefined;
      const name =
        (member && "displayName" in member && typeof member.displayName === "string" ? member.displayName : null) ??
        user?.globalName ??
        user?.username ??
        "Host";
      await interaction.showModal(newTableModal(eventId, hostId, name));
      return true;
    }

    if (await denyUnlessStaff(interaction)) return true;

    // "Manage event" on the private My signup panel opens a new card and
    // leaves the panel as it is.
    if (id.action === "open") {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      await render(interaction, eventId);
      return true;
    }

    await interaction.deferUpdate();
    switch (id.action) {
      case "home":
        await render(interaction, eventId);
        return true;
      case "addtable":
        await interaction.editReply({
          content:
            "**Add a table.** Pick who runs it. Next you'll set the name and size.\n" +
            "-# Artemis won't replace a table that person already runs.",
          components: [
            new ActionRowBuilder<UserSelectMenuBuilder>().addComponents(
              new UserSelectMenuBuilder()
                .setCustomId(MANAGE_IDS.pickHost(eventId))
                .setPlaceholder("Who runs the table?")
                .setMinValues(1)
                .setMaxValues(1),
            ),
            buttonRow([{ customId: MANAGE_IDS.home(eventId), label: "Back", style: "secondary" }]),
          ],
        });
        return true;
      case "post":
        await mutate(interaction, eventId, async () => {
          await deps.api.publishEvent(eventId, actor);
          return "The post is up to date.";
        });
        return true;
      case "run":
        await mutate(interaction, eventId, async () => {
          const result = await deps.api.runAssignments(eventId, actor);
          return `${deps.formatAssignmentResult(result)}\nThis is a draft. Players see their seats once you lock seating.`;
        });
        return true;
      case "lock":
        await confirm(
          interaction,
          "**Lock seating?** Everyone with a seat gets a DM with their table, and seats stop moving on their own. You can't unlock from Discord.",
          { customId: MANAGE_IDS.lockSeatingConfirm(eventId), label: "Lock seating" },
          { customId: MANAGE_IDS.home(eventId), label: "Back" },
        );
        return true;
      case "lock-yes":
        await mutate(interaction, eventId, async () => {
          await deps.api.lockAssignments(eventId, actor);
          return "Seating is locked. Players are getting their table DMs.";
        });
        return true;
      case "cancel": {
        let title = "this event";
        try {
          title = `**${(await loadEvent(eventId)).title}**`;
        } catch {
          // The confirm still works without the name.
        }
        await confirm(
          interaction,
          `**Cancel ${title}?** The post will say it's cancelled and signups close. This can't be undone from Discord.`,
          { customId: MANAGE_IDS.cancelEventConfirm(eventId), label: "Yes, cancel event" },
          { customId: MANAGE_IDS.home(eventId), label: "Keep event" },
        );
        return true;
      }
      case "cancel-yes":
        await mutate(interaction, eventId, async () => {
          await deps.api.cancelEvent(eventId, actor);
          return "Event cancelled. The post now says so.";
        });
        return true;
      case "series-this":
      case "series-all": {
        const edit = id.extra ? pending.take(id.extra, { eventId, userId: actor }, now().getTime()) : null;
        if (!edit) {
          await render(interaction, eventId, "That change wasn't saved because it expired. Make it again.");
          return true;
        }
        const following = id.action === "series-all";
        await mutate(interaction, eventId, async () => {
          await deps.api.updateEvent(eventId, { ...edit.patch, actorDiscordId: actor, applyToFuture: following });
          return following
            ? "Saved for this event and the ones after it. The post is updated."
            : "Saved for this event only. The post is updated.";
        });
        return true;
      }
      default:
        return true;
    }
  }

  async function handleModal(interaction: ModalSubmitInteraction): Promise<boolean> {
    const id = parseManageCustomId(interaction.customId);
    if (!id || id.kind !== "modal") return false;
    if (await denyUnlessStaff(interaction)) return true;
    const { eventId } = id;
    const actor = interaction.user.id;
    const field = (name: string) => {
      try {
        return interaction.fields.getTextInputValue(name);
      } catch {
        return "";
      }
    };

    if (interaction.isFromMessage()) await interaction.deferUpdate();
    else await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    if (id.action === "basics") {
      let event: CardEvent;
      try {
        event = await loadEvent(eventId);
      } catch (error) {
        await render(interaction, eventId, errorNotice(error, eventId));
        return true;
      }
      const patch = basicsPatch(event, {
        title: field("title"),
        description: field("description"),
        imageUrl: field("imageUrl"),
      });
      if (Object.keys(patch).length === 0) {
        await render(interaction, eventId, "Nothing changed.");
        return true;
      }
      if (event.seriesId) {
        const token = pending.put({ eventId, userId: actor, patch }, now().getTime());
        await interaction.editReply({
          content:
            `**${event.title}** is part of a series. Change just this event, or this one and the ones after it?\n` +
            "-# Later events you edited on their own keep their own details.",
          components: [
            buttonRow([
              { customId: MANAGE_IDS.seriesThis(eventId, token), label: "Just this event", style: "primary" },
              { customId: MANAGE_IDS.seriesFollowing(eventId, token), label: "This and following", style: "secondary" },
              { customId: MANAGE_IDS.home(eventId), label: "Don't save", style: "secondary" },
            ]),
          ],
          allowedMentions: { parse: [] },
        });
        return true;
      }
      await mutate(interaction, eventId, async () => {
        await deps.api.updateEvent(eventId, { ...patch, actorDiscordId: actor });
        return "Saved. The post is updated.";
      });
      return true;
    }

    await mutate(interaction, eventId, async () => {
      switch (id.action) {
        case "when": {
          const event = await loadEvent(eventId);
          const timeZone = await deps.timeZone(event.guildId);
          const time = parseNaturalEventTime({ text: field("when"), now: now(), timeZone });
          await deps.api.updateEvent(eventId, {
            startAt: time.startAt.toISOString(),
            endAt: time.endAt.toISOString(),
            actorDiscordId: actor,
          });
          return (
            `Moved to ${describeEventTime(time)}. Reminders move with it, and the post is updated.` +
            (event.seriesId ? " Only this event moved; the rest of the series keeps its time." : "")
          );
        }
        case "remind": {
          const offsets = parseReminderOffsets(field("offsets"));
          const shortage = parseShortageHours(field("shortage"));
          await deps.api.updateEvent(eventId, {
            attendeeReminderOffsetsMinutes: offsets,
            attendeeReminderText: field("text").trim() || null,
            shortageAlertHoursBefore: shortage,
            actorDiscordId: actor,
          });
          return "Reminders saved.";
        }
        case "table-new": {
          const hostId = id.extra;
          if (!hostId) throw new ManageInputError("Pick who runs the table again.");
          const size = tableSizeInput({ softCap: 6, hardCap: 7 }, { softCap: field("softCap"), hardCap: field("hardCap") });
          const member = await interaction.guild?.members.fetch(hostId).catch(() => null);
          const table = (await deps.api.createTable(eventId, {
            ambassadorDiscordId: hostId,
            ambassadorDisplayName: member?.displayName,
            title: field("title").trim() || undefined,
            ...size,
            actorDiscordId: actor,
            ifHostHasTable: "reject",
          })) as { title?: string };
          return `Added **${table.title ?? "the table"}**. The post is updated.`;
        }
        case "table": {
          const event = await loadEvent(eventId);
          const table = event.tables?.find((t) => t.id === id.extra);
          if (!table) throw new ManageInputError("That table isn't part of this event any more.");
          const size = tableSizeInput(table, { softCap: field("softCap"), hardCap: field("hardCap") });
          const title = field("title").trim();
          await deps.api.updateTable(eventId, table.id, {
            actorDiscordId: actor,
            ...(title && title !== table.title ? { title } : {}),
            ...size,
          });
          return `Saved **${title || table.title}**. Run seating again to use the new size.`;
        }
        default:
          return "Nothing changed.";
      }
    });
    return true;
  }

  /** Apps → Manage event on a post. */
  async function handleMessageCommand(interaction: MessageContextMenuCommandInteraction) {
    if (await denyUnlessStaff(interaction)) return;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const message = interaction.targetMessage;
    const customIds = message.components.flatMap((row) =>
      "components" in row ? row.components.map((c) => ("customId" in c ? c.customId : null)) : [],
    );
    let eventId = eventIdFromPostCustomIds(customIds);
    if (!eventId && interaction.guildId) {
      // Older posts: match the stored message id.
      try {
        const events = (await deps.api.getEvents(interaction.guildId)) as Array<{ id: string; messageId?: string | null }>;
        eventId = events.find((e) => e.messageId === message.id)?.id ?? null;
      } catch (error) {
        deps.logger.warn({ error }, "Manage event could not list events");
      }
    }
    if (!eventId) {
      await interaction.editReply({ content: NOT_A_POST_MESSAGE });
      return;
    }
    await render(interaction, eventId);
  }

  /** /event edit, after main.ts has checked staff access for /event. */
  async function handleEditCommand(interaction: ChatInputCommandInteraction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await render(interaction, interaction.options.getString("event", true).trim());
  }

  /** Event picker for /event edit: upcoming events in this server. */
  async function autocompleteEvents(interaction: AutocompleteInteraction) {
    if (!interaction.guildId) {
      await interaction.respond([]);
      return;
    }
    try {
      const [events, timeZone] = await Promise.all([
        deps.api.getEvents(interaction.guildId) as Promise<Array<{ id: string; title: string; startAt: string }>>,
        deps.timeZone(interaction.guildId),
      ]);
      const query = interaction.options.getFocused().toString().trim().toLowerCase();
      const day = new Intl.DateTimeFormat("en-US", {
        timeZone,
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
      await interaction.respond(
        events
          .filter((e) => !query || e.title.toLowerCase().includes(query) || e.id === query)
          .slice(0, 25)
          .map((e) => ({ name: `${e.title} · ${day.format(new Date(e.startAt))}`.slice(0, 100), value: e.id })),
      );
    } catch (error) {
      deps.logger.warn({ error }, "Event autocomplete failed");
      await interaction.respond([]).catch(() => undefined);
    }
  }

  return { handleComponent, handleModal, handleMessageCommand, handleEditCommand, autocompleteEvents, pending };
}

// ─── Modals ─────────────────────────────────────────────────────────────────

function textRow(input: TextInputBuilder) {
  return new ActionRowBuilder<ModalActionRowComponentBuilder>().addComponents(input);
}

function withValue(input: TextInputBuilder, value: string | null | undefined) {
  return value ? input.setValue(value) : input;
}

function basicsModal(event: CardEvent) {
  return new ModalBuilder()
    .setCustomId(MANAGE_IDS.basicsModal(event.id))
    .setTitle("Edit basics")
    .addComponents(
      textRow(
        new TextInputBuilder()
          .setCustomId("title")
          .setLabel("Title")
          .setStyle(TextInputStyle.Short)
          .setMaxLength(120)
          .setRequired(true)
          .setValue(event.title.slice(0, 120)),
      ),
      textRow(
        withValue(
          new TextInputBuilder()
            .setCustomId("description")
            .setLabel("Description (blank for none)")
            .setStyle(TextInputStyle.Paragraph)
            .setMaxLength(2000)
            .setRequired(false),
          event.description?.slice(0, 2000),
        ),
      ),
      textRow(
        withValue(
          new TextInputBuilder()
            .setCustomId("imageUrl")
            .setLabel("Image link (https, ends in .png/.jpg/.gif)")
            .setStyle(TextInputStyle.Short)
            .setMaxLength(2048)
            .setRequired(false)
            .setPlaceholder("Blank for no image"),
          event.imageUrl,
        ),
      ),
    );
}

function whenModal(event: CardEvent, timeZone: string) {
  return new ModalBuilder()
    .setCustomId(MANAGE_IDS.whenModal(event.id))
    .setTitle("Edit time")
    .addComponents(
      textRow(
        new TextInputBuilder()
          .setCustomId("when")
          .setLabel(`When, in ${timeZone}`.slice(0, 45))
          .setStyle(TextInputStyle.Short)
          .setMaxLength(200)
          .setRequired(true)
          .setPlaceholder('Like "fri 7pm for 4h" or "dec 12 6-10pm"')
          .setValue(whenInputText(event.startAt, event.endAt, timeZone)),
      ),
    );
}

function remindersModal(event: CardEvent) {
  const offsets = event.attendeeReminderOffsetsMinutes ?? [];
  return new ModalBuilder()
    .setCustomId(MANAGE_IDS.remindersModal(event.id))
    .setTitle("Edit reminders")
    .addComponents(
      textRow(
        withValue(
          new TextInputBuilder()
            .setCustomId("offsets")
            .setLabel("DM reminders before start (up to 3)")
            .setStyle(TextInputStyle.Short)
            .setMaxLength(60)
            .setRequired(false)
            .setPlaceholder('Like "24h, 2h". Blank for none.'),
          offsets.length ? formatReminderOffsets(offsets) : null,
        ),
      ),
      textRow(
        withValue(
          new TextInputBuilder()
            .setCustomId("text")
            .setLabel("Note added to reminders (optional)")
            .setStyle(TextInputStyle.Paragraph)
            .setMaxLength(300)
            .setRequired(false),
          event.attendeeReminderText,
        ),
      ),
      textRow(
        withValue(
          new TextInputBuilder()
            .setCustomId("shortage")
            .setLabel("Alert staff if short of hosts (hours before)")
            .setStyle(TextInputStyle.Short)
            .setMaxLength(4)
            .setRequired(false)
            .setPlaceholder("Like 48. Blank for no alert."),
          event.shortageAlertHoursBefore ? String(event.shortageAlertHoursBefore) : null,
        ),
      ),
    );
}

function sizeInputs(soft: number, hard: number) {
  return [
    textRow(
      new TextInputBuilder()
        .setCustomId("softCap")
        .setLabel("Preferred size")
        .setStyle(TextInputStyle.Short)
        .setMaxLength(2)
        .setRequired(false)
        .setValue(String(soft)),
    ),
    textRow(
      new TextInputBuilder()
        .setCustomId("hardCap")
        .setLabel("Maximum size")
        .setStyle(TextInputStyle.Short)
        .setMaxLength(2)
        .setRequired(false)
        .setValue(String(hard)),
    ),
  ];
}

function tableModal(event: CardEvent, table: NonNullable<CardEvent["tables"]>[number]) {
  const w = wordingFor(event.eventType, event.gameSystem);
  return new ModalBuilder()
    .setCustomId(MANAGE_IDS.tableModal(event.id, table.id))
    .setTitle(`Edit ${w.group}`.slice(0, 45))
    .addComponents(
      textRow(
        new TextInputBuilder()
          .setCustomId("title")
          .setLabel("Name")
          .setStyle(TextInputStyle.Short)
          .setMaxLength(120)
          .setRequired(true)
          .setValue(table.title.slice(0, 120)),
      ),
      ...sizeInputs(table.softCap, table.hardCap),
    );
}

function newTableModal(eventId: string, hostId: string, hostName: string) {
  return new ModalBuilder()
    .setCustomId(MANAGE_IDS.newTableModal(eventId, hostId))
    .setTitle(`New table for ${hostName}`.slice(0, 45))
    .addComponents(
      textRow(
        new TextInputBuilder()
          .setCustomId("title")
          .setLabel("Name")
          .setStyle(TextInputStyle.Short)
          .setMaxLength(120)
          .setRequired(false)
          .setPlaceholder(`${hostName}'s Table`.slice(0, 100)),
      ),
      ...sizeInputs(6, 7),
    );
}

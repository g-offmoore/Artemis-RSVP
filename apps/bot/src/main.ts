import {
  ActionRowBuilder,
  ApplicationCommandType,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  ChatInputCommandInteraction,
  Client,
  ContextMenuCommandBuilder,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  Interaction,
  MessageFlags,
  ModalActionRowComponentBuilder,
  ModalBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
} from "discord.js";
import {
  type ButtonDescriptor,
  type SignupView,
  EventDateTimeInputError,
  cancelConfirmButtons,
  cancelConfirmText,
  calendarLinkButtons,
  calendarLinkText,
  discordTimestamp,
  describeEventTime,
  eventPostView,
  parseNaturalEventTime,
  capitalize,
  mayHost,
  wordingFor,
  parseBackupDmCustomId,
  parseWaitlistOfferCustomId,
  parseEventDateTimeParts,
  signupPanelButtons,
  signupPanelText,
  withManageRow,
} from "@artemis/domain";
import pino from "pino";
import { ArtemisApi, ArtemisApiError, withGuildContext } from "./api.js";
import { loadConfig } from "./config.js";
import { runDiscordOpsCheck } from "./discord-ops.js";
import { createManageEvent } from "./manage-event.js";
import { isEventStaff, STAFF_ONLY_MESSAGE, StaffRoleSettings } from "./staff-access.js";

const config = loadConfig();
const DEFAULT_EVENT_TIME_ZONE =
  process.env.ARTEMIS_EVENT_TIME_ZONE ?? "America/New_York";

// 5-minute in-memory cache so every /event create doesn't hit the API
const guildSettingsCache = new Map<
  string,
  { timezone: string; channelId?: string; fetchedAt: number }
>();
const GUILD_SETTINGS_TTL_MS = 5 * 60 * 1000;

async function getGuildTimezone(guildId: string): Promise<string> {
  const cached = guildSettingsCache.get(guildId);
  if (cached && Date.now() - cached.fetchedAt < GUILD_SETTINGS_TTL_MS) {
    return cached.timezone;
  }
  try {
    const settings = (await api.getGuildSettings(guildId)) as {
      defaultTimezone?: string;
      defaultEventChannelId?: string;
    };
    const entry = {
      timezone: settings.defaultTimezone ?? DEFAULT_EVENT_TIME_ZONE,
      channelId: settings.defaultEventChannelId ?? undefined,
      fetchedAt: Date.now(),
    };
    guildSettingsCache.set(guildId, entry);
    return entry.timezone;
  } catch {
    return DEFAULT_EVENT_TIME_ZONE;
  }
}
const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  redact: [
    "DISCORD_TOKEN",
    "INTERNAL_API_TOKEN",
    "req.headers.authorization",
    "token",
    "*.token",
  ],
  // pino only serializes Error objects under `err` by default; call sites here
  // log them as `error`, which otherwise renders as `{}` with no message/stack.
  serializers: { error: pino.stdSerializers.err },
});
const api = new ArtemisApi(config);
// Staff "Manage event" card (manage-event.ts). Every handler re-checks staff.
const manage = createManageEvent({
  api,
  isStaff: checkEventStaff,
  timeZone: getGuildTimezone,
  webAppUrl: config.WEB_APP_URL,
  userFacingError,
  formatAssignmentResult,
  logger,
});
const MANAGE_EVENT_COMMAND = "Manage event";
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.DirectMessages,
  ],
});

client.once(Events.ClientReady, async () => {
  logger.info({ user: client.user?.tag }, "Discord bot logged in");
  // Backfill command registration and refresh the stored guild name for every
  // guild the bot is already in, covering restarts, renames, and the
  // pre-multi-guild production install. New installs are handled by the
  // guildCreate handler below.
  for (const guild of client.guilds.cache.values()) {
    await registerCommandsForGuild(guild.id);
    await refreshGuildName(guild.id, guild.name);
  }
});

client.on(Events.GuildCreate, async (guild) => {
  logger.info({ guildId: guild.id, name: guild.name }, "Bot joined a new guild");
  await onboardGuild(guild.id);
  await refreshGuildName(guild.id, guild.name);
});

client.on("error", (error) => logger.error({ error }, "Discord client error"));
client.on("shardError", (error, shardId) =>
  logger.error({ error, shardId }, "Discord shard error"),
);

client.on("interactionCreate", async (interaction) => {
  await withGuildContext(interaction.guildId, async () => {
    try {
      if (interaction.isChatInputCommand()) {
        await handleCommand(interaction);
        return;
      }

      if (interaction.isAutocomplete()) {
        if (interaction.commandName === "event") await manage.autocompleteEvents(interaction);
        return;
      }

      if (interaction.isMessageContextMenuCommand()) {
        if (interaction.commandName === MANAGE_EVENT_COMMAND) await manage.handleMessageCommand(interaction);
        return;
      }

      if (interaction.isButton()) {
        await handleButton(interaction);
        return;
      }

      if (interaction.isUserSelectMenu()) {
        await handleUserSelectMenu(interaction);
        return;
      }

      if (interaction.isStringSelectMenu()) {
        await manage.handleComponent(interaction);
        return;
      }

      if (interaction.isModalSubmit()) {
        await handleModal(interaction);
      }
    } catch (error) {
      logger.error({ error }, "Interaction failed");
      await replySafely(interaction, userFacingError(error));
      await sendOpsAlert("Discord interaction failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
});

function buildCommands() {
  // Staff-only: Discord hides /event from members without Manage Events.
  // Admins can show it to a staff role in Server Settings → Integrations →
  // Artemis; the setup check warns when a staff role can't see it. The bot
  // still checks staff access on every use (staff-access.ts).
  const eventCommand = new SlashCommandBuilder()
    .setName("event")
    .setDescription("Staff: create, cancel and seat events")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageEvents)
    .addSubcommand((subcommand) =>
      subcommand
        .setName("create")
        .setDescription("Create an event")
        .addStringOption((option) =>
          option.setName("name").setDescription("Event name").setRequired(true),
        )
        .addStringOption((option) =>
          option
            .setName("when")
            .setDescription('When, like "fri 6pm" or "next saturday 1pm for 4h" (shows a preview first)')
            .setMaxLength(200),
        )
        .addStringOption((option) =>
          option
            .setName("date")
            .setDescription("Or exact date, like 2026-06-18 or 6/18/2026 (with start_time and end_time)"),
        )
        .addStringOption((option) =>
          option
            .setName("start_time")
            .setDescription("Start time, like 18:00, 6:00 PM, or 1700"),
        )
        .addStringOption((option) =>
          option
            .setName("end_time")
            .setDescription("End time, like 22:00, 10:00 PM, or 2200"),
        )
        .addStringOption((option) =>
          option.setName("description").setDescription("Event description"),
        )
        .addAttachmentOption((option) =>
          option.setName("image").setDescription("Event graphic or poster"),
        )
        .addStringOption((option) =>
          option
            .setName("game")
            .setDescription("Game or event system")
            .addChoices(
              { name: "D&D", value: "D&D" },
              { name: "Daggerheart", value: "Daggerheart" },
              { name: "Board Game", value: "Board Game" },
            ),
        ),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("edit")
        .setDescription("Edit an event privately: time, details, tables, reminders")
        .addStringOption((option) =>
          option
            .setName("event")
            .setDescription("Start typing the event name")
            .setRequired(true)
            .setAutocomplete(true),
        ),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("cancel")
        .setDescription("Cancel an event")
        .addStringOption((option) =>
          option.setName("id").setDescription("Event ID").setRequired(true),
        ),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("assign")
        .setDescription("Run seating for an event")
        .addStringOption((option) =>
          option.setName("id").setDescription("Event ID").setRequired(true),
        ),
    );

  // Everyone: the member-facing commands live outside /event so they stay
  // visible when /event is hidden.
  const eventsCommand = new SlashCommandBuilder()
    .setName("events")
    .setDescription("List upcoming events");

  const opsCommand = new SlashCommandBuilder()
    .setName("ops")
    .setDescription("Artemis operational checks")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((subcommand) =>
      subcommand
        .setName("check")
        .setDescription("Run Discord permission and delivery checks"),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("settings")
        .setDescription("Show current Artemis guild settings"),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("set-event-channel")
        .setDescription("Set the default channel for event Discord posts")
        .addChannelOption((option) =>
          option
            .setName("channel")
            .setDescription("Channel to post event embeds in")
            .addChannelTypes(ChannelType.GuildText)
            .setRequired(true),
        ),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("set-timezone")
        .setDescription(
          "Set the guild timezone for event times (e.g. America/Chicago)",
        )
        .addStringOption((option) =>
          option
            .setName("timezone")
            .setDescription("IANA timezone, e.g. America/New_York or America/Los_Angeles")
            .setRequired(true),
        ),
    );

  // Staff: right-click a post, Apps, Manage event. Hidden like /event, and
  // the card it opens is private, so members never see an edit control.
  const manageEventCommand = new ContextMenuCommandBuilder()
    .setName(MANAGE_EVENT_COMMAND)
    .setType(ApplicationCommandType.Message)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageEvents);

  return [eventCommand.toJSON(), eventsCommand.toJSON(), opsCommand.toJSON(), manageEventCommand.toJSON()];
}

/**
 * Registers slash commands into a single guild. Called reactively on guildCreate (new
 * install) and once at startup for every guild the bot is already in, so commands are
 * available immediately rather than waiting on global-command propagation (~1hr).
 */
async function registerCommandsForGuild(guildId: string) {
  await client.application?.commands.set(buildCommands(), guildId);
  logger.info({ guildId }, "Slash commands registered for guild");
}

async function refreshGuildName(guildId: string, name: string) {
  try {
    await withGuildContext(guildId, () => api.updateGuildSettings(guildId, { name }));
  } catch (error) {
    logger.warn({ error, guildId }, "Failed to refresh stored guild name");
  }
}

async function onboardGuild(guildId: string) {
  try {
    await registerCommandsForGuild(guildId);
    await withGuildContext(guildId, () => api.onboardGuild(guildId));
    logger.info({ guildId }, "Guild onboarded");
  } catch (error) {
    logger.error({ error, guildId }, "Guild onboarding failed");
    await sendOpsAlert("Guild onboarding failed", {
      guildId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Every command/button/select/modal Artemis handles is guild-only by registration, so
 * interaction.guildId should always be populated. Throwing here (rather than falling
 * back to some default guild) fails closed and is caught by the top-level
 * interactionCreate handler, which replies ephemerally and alerts ops.
 */
function requireGuildId(interaction: { guildId: string | null }): string {
  if (!interaction.guildId) {
    throw new Error("This action is only available inside a Discord server.");
  }
  return interaction.guildId;
}

async function handleCommand(interaction: ChatInputCommandInteraction) {
  if (interaction.commandName === "ops") {
    const subcommand = interaction.options.getSubcommand();
    if (subcommand === "check") {
      await runDiscordOpsCheck(interaction, api, requireGuildId(interaction));
      return;
    }
    if (subcommand === "settings") {
      await handleOpsSettings(interaction);
      return;
    }
    if (subcommand === "set-event-channel") {
      await handleOpsSetEventChannel(interaction);
      return;
    }
    if (subcommand === "set-timezone") {
      await handleOpsSetTimezone(interaction);
      return;
    }
    return;
  }

  if (interaction.commandName === "events") {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const events = await api.getEvents(requireGuildId(interaction));
    if (!Array.isArray(events) || events.length === 0) {
      await interaction.editReply({ content: "No upcoming events." });
      return;
    }
    await interaction.editReply({
      content: events.slice(0, 10).map(formatEventListItem).join("\n"),
    });
    return;
  }

  if (interaction.commandName !== "event") return;

  // Every /event subcommand is staff-only. Discord hides the command from
  // members without Manage Events, but admins can show it to anyone, so the
  // bot checks too.
  const subcommand = interaction.options.getSubcommand();
  if (!(await checkEventStaff(interaction))) {
    await interaction.reply({ content: STAFF_ONLY_MESSAGE, flags: MessageFlags.Ephemeral });
    return;
  }

  if (subcommand === "create") {
    const guildId = requireGuildId(interaction);
    const timeZone = await getGuildTimezone(guildId);
    const when = interaction.options.getString("when");
    const date = interaction.options.getString("date");
    const startTime = interaction.options.getString("start_time");
    const endTime = interaction.options.getString("end_time");

    // P03: exactly one way to give the time.
    if (when && (date || startTime || endTime)) {
      await interaction.reply({
        content: "Use either `when` or `date` + `start_time` + `end_time`, not both.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (when) {
      await previewNaturalEvent(interaction, guildId, timeZone, when);
      return;
    }
    if (!date || !startTime || !endTime) {
      await interaction.reply({
        content: 'Give `when` (like "fri 6pm"), or all of `date`, `start_time` and `end_time`.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    let startAt: Date;
    let endAt: Date;
    try {
      startAt = parseEventDateTimeParts(date, startTime, timeZone);
      endAt = parseEventDateTimeParts(date, endTime, timeZone);
      if (endAt <= startAt) {
        endAt = new Date(endAt.getTime() + 24 * 60 * 60 * 1000);
      }
    } catch (error) {
      const message =
        error instanceof EventDateTimeInputError
          ? error.message
          : "The date or time was not valid.";
      await interaction.reply({
        content: `${message} Example: date 2026-06-18, start 6:00 PM, end 10:00 PM.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    // P01: the organizer gets a private acknowledgment; the public post is
    // created by the API's canonical publish operation, which serializes
    // publication and stores the one public message ID.
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const image = interaction.options.getAttachment("image");
    const payload = {
      guildId,
      channelId: interaction.channelId,
      title: interaction.options.getString("name", true),
      description: interaction.options.getString("description") ?? undefined,
      imageUrl: image?.url,
      gameSystem: interaction.options.getString("game") ?? "D&D",
      startAt: startAt.toISOString(),
      endAt: endAt.toISOString(),
      createdByDiscordId: interaction.user.id,
    };
    let created: { id: string };
    try {
      created = await api.createEvent(payload);
    } catch (createError) {
      await interaction.editReply({ content: userFacingError(createError) });
      await sendOpsAlert("Event creation failed", {
        error: createError instanceof Error ? createError.message : String(createError),
        userId: interaction.user.id,
        guildId,
      });
      return;
    }
    try {
      await api.publishEvent(created.id, interaction.user.id);
      await interaction.editReply({
        content: `Event created and posted in <#${interaction.channelId}>. Event ID: \`${created.id}\``,
      });
    } catch (publishError) {
      await interaction.editReply({
        content:
          `Event created (ID \`${created.id}\`), but Artemis could not post it in this channel. ` +
          "Check the bot's permissions here, then use Publish on the event in the dashboard.",
      });
      await sendOpsAlert("Event post failed after create", {
        eventId: created.id,
        error: publishError instanceof Error ? publishError.message : String(publishError),
        guildId,
      });
    }
    return;
  }

  if (subcommand === "edit") {
    await manage.handleEditCommand(interaction);
    return;
  }

  if (subcommand === "cancel") {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const id = interaction.options.getString("id", true);
    await api.cancelEvent(id, interaction.user.id);
    await interaction.editReply({ content: `Cancelled event ${id}.` });
    return;
  }

  if (subcommand === "assign") {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const id = interaction.options.getString("id", true);
    const result = await api.runAssignments(id, interaction.user.id);
    await interaction.editReply({
      content: formatAssignmentResult(result),
    });
    return;
  }
}

async function handleButton(interaction: Interaction & { customId: string }) {
  if (!interaction.isButton()) return;
  if (await manage.handleComponent(interaction)) return;
  const [action, eventId, category] = interaction.customId.split(":");

  // P03: confirm or discard a natural-language event preview. Only the
  // person who made the preview can confirm it (checked by the API too).
  if (action === "draft-confirm" || action === "draft-discard") {
    // Checked again here: a role can be removed while a preview is open.
    if (action === "draft-confirm" && !(await checkEventStaff(interaction))) {
      await interaction.reply({ content: STAFF_ONLY_MESSAGE, flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.deferUpdate();
    const draftId = eventId;
    try {
      if (action === "draft-discard") {
        await api.discardDraft(draftId, interaction.user.id);
        await interaction.editReply({ content: "Discarded. Nothing was posted.", components: [] });
        return;
      }
      const result = await api.confirmDraft(draftId, interaction.user.id);
      if (!result.alreadyConfirmed) {
        try {
          await api.publishEvent(result.eventId, interaction.user.id);
        } catch (publishError) {
          await interaction.editReply({
            content:
              `Event created (ID \`${result.eventId}\`), but Artemis could not post it. ` +
              "Check the bot's permissions in that channel, then use Publish on the event in the dashboard.",
            components: [],
          });
          await sendOpsAlert("Event post failed after confirm", {
            eventId: result.eventId,
            error: publishError instanceof Error ? publishError.message : String(publishError),
          });
          return;
        }
      }
      await interaction.editReply({
        content: result.alreadyConfirmed
          ? `This event was already created. Event ID: \`${result.eventId}\``
          : `Event created and posted. Event ID: \`${result.eventId}\``,
        components: [],
      });
    } catch (error) {
      await interaction.editReply({ content: userFacingError(error), components: [] });
    }
    return;
  }

  // P01: public "Join" and "My signup" open the personal panel privately.
  // Legacy "My Assignment" buttons on older posts open the same panel, which
  // only shows a table once assignments are released.
  if (action === "me" || action === "assignment") {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await showSignupPanel(interaction, eventId);
    return;
  }

  if (action === "join") {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const view = await api.getMySignup(eventId, interaction.user.id);
    // Events without categories join in one click; others pick a category
    // on the panel first.
    if (view.actions.includes("JOIN") && !view.usesCategories) {
      await joinEvent(interaction, eventId, "MIXED");
      return;
    }
    await renderSignupPanel(interaction, view);
    return;
  }

  if (action === "join-cat") {
    await interaction.deferUpdate();
    const view = await api.getMySignup(eventId, interaction.user.id);
    if (!view.actions.includes("JOIN")) {
      await renderSignupPanel(interaction, view, STALE_NOTICE);
      return;
    }
    await joinEvent(interaction, eventId, category ?? "NORMAL");
    return;
  }

  // P04: personal calendar link, shown in place of the signup panel. The
  // link is only ever shown right after it is made.
  if (action === "me-calendar" || action === "me-calendar-new" || action === "me-calendar-off") {
    await interaction.deferUpdate();
    const guildId = interaction.guildId;
    if (!guildId) {
      await interaction.editReply({ content: "Calendar links work inside a server.", components: [] });
      return;
    }
    try {
      if (action === "me-calendar-new") {
        const link = await api.createCalendarLink(guildId, interaction.user.id);
        const status = { active: true };
        await interaction.editReply({
          content: calendarLinkText(status, link),
          components: discordRows(calendarLinkButtons(eventId, status)),
        });
        return;
      }
      if (action === "me-calendar-off") {
        await api.revokeCalendarLink(guildId, interaction.user.id);
      }
      const status = await api.getCalendarLinkStatus(guildId, interaction.user.id);
      const notice = action === "me-calendar-off" ? "Your calendar link is turned off.\n\n" : "";
      await interaction.editReply({
        content: notice + calendarLinkText(status),
        components: discordRows(calendarLinkButtons(eventId, status)),
      });
    } catch (error) {
      await interaction.editReply({ content: userFacingError(error), components: [] });
    }
    return;
  }

  if (action === "me-refresh") {
    await interaction.deferUpdate();
    await showSignupPanel(interaction, eventId);
    return;
  }

  if (action === "panel-backup") {
    await interaction.deferUpdate();
    const adding = category === "add";
    const view = await api.getMySignup(eventId, interaction.user.id);
    if (!view.actions.includes(adding ? "ADD_BACKUP" : "REMOVE_BACKUP")) {
      await renderSignupPanel(interaction, view, STALE_NOTICE);
      return;
    }
    await panelMutation(interaction, eventId, async () => {
      await api.rsvp(eventId, {
        discordUserId: interaction.user.id,
        displayName: memberDisplayName(interaction),
        // Keep the player's chosen category; only the backup flag changes.
        selectedCategory: view.category ?? "MIXED",
        signupRole: adding ? "BACKUP_DM" : "PLAYER",
        source: "discord",
        memberDiscordRoleIds: extractMemberRoleIds(interaction.member),
      });
      return adding
        ? `You're also a backup ${view.hostSingular} now.`
        : `You're no longer a backup ${view.hostSingular}. You're still signed up.`;
    });
    return;
  }

  if (action === "panel-cancel") {
    await interaction.deferUpdate();
    const view = await api.getMySignup(eventId, interaction.user.id);
    if (!view.actions.includes("CANCEL_SIGNUP")) {
      await renderSignupPanel(interaction, view, STALE_NOTICE);
      return;
    }
    await interaction.editReply({
      content: cancelConfirmText(view),
      components: discordRows(cancelConfirmButtons(eventId)),
    });
    return;
  }

  if (action === "panel-cancel-yes") {
    await interaction.deferUpdate();
    const view = await api.getMySignup(eventId, interaction.user.id);
    if (!view.actions.includes("CANCEL_SIGNUP")) {
      await renderSignupPanel(interaction, view, STALE_NOTICE);
      return;
    }
    await panelMutation(interaction, eventId, async () => {
      await api.cancelRsvp(eventId, interaction.user.id);
      return "Your signup is cancelled.";
    });
    return;
  }

  // P02: reminder choices from the panel. Muting covers this event's
  // reminders; "Stop all reminder DMs" covers optional DMs in this server.
  if (action === "panel-remind" || action === "panel-dms") {
    await interaction.deferUpdate();
    const turningOff = category === "off";
    const needed =
      action === "panel-remind"
        ? turningOff ? "MUTE_REMINDERS" : "UNMUTE_REMINDERS"
        : turningOff ? "OPTIONAL_DMS_OFF" : "OPTIONAL_DMS_ON";
    const view = await api.getMySignup(eventId, interaction.user.id);
    if (!view.actions.includes(needed)) {
      await renderSignupPanel(interaction, view, STALE_NOTICE);
      return;
    }
    try {
      const updated = await api.updateMyNotifications(
        eventId,
        interaction.user.id,
        action === "panel-remind" ? { eventMuted: turningOff } : { optionalDms: !turningOff },
      );
      const notice =
        action === "panel-remind"
          ? turningOff ? "Reminders for this event are muted." : "Reminders for this event are back on."
          : turningOff
            ? "Artemis won't send you signup confirmations or reminders in this server. Table assignment messages still arrive."
            : "Artemis reminder DMs are back on for you in this server.";
      await renderSignupPanel(interaction, updated, notice);
    } catch (error) {
      await showSignupPanel(interaction, eventId, userFacingError(error));
    }
    return;
  }

  if (action === "rsvp") {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const event = await api.getEvent(eventId);
    const vocabulary = eventVocabulary(event);
    const selectedCategory = vocabulary.usesDndCategories
      ? (category ?? "NORMAL")
      : "MIXED";
    await api.rsvp(eventId, {
      discordUserId: interaction.user.id,
      displayName:
        interaction.member && "displayName" in interaction.member
          ? interaction.member.displayName
          : interaction.user.username,
      selectedCategory,
      source: "discord",
      memberDiscordRoleIds: extractMemberRoleIds(interaction.member),
    });
    await interaction.editReply({
      content: vocabulary.usesDndCategories
        ? `You're signed up as ${formatCategory(selectedCategory)}. Use **My signup** to add guests.`
        : "You're signed up. Use **My signup** to add guests.",
    });
    await refreshEventMessage(interaction, eventId);
    return;
  }

  if (action === "guest") {
    // Two-path guest flow: Discord member picker OR text name entry for non-Discord guests.
    // API enforces the real per-RSVP guest limit; UI cap is permissive.
    const menu = new UserSelectMenuBuilder()
      .setCustomId(`guest-select:${eventId}:${interaction.message.id}`)
      .setPlaceholder("Select guild members to add as guests")
      .setMinValues(0)
      .setMaxValues(10);
    const nameBtn = new ButtonBuilder()
      .setCustomId(`guest_text:${eventId}`)
      .setLabel("Add guest by name (non-Discord)")
      .setStyle(ButtonStyle.Secondary);
    await interaction.reply({
      content:
        "Add guests: pick Discord members below, or use the button to enter names for guests who are not in this server.",
      components: [
        new ActionRowBuilder<UserSelectMenuBuilder>().addComponents(menu),
        new ActionRowBuilder<ButtonBuilder>().addComponents(nameBtn),
      ],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (action === "guest_text") {
    const modal = new ModalBuilder()
      .setCustomId(`guest-name-modal:${eventId}`)
      .setTitle("Add Guests by Name");
    modal.addComponents(
      new ActionRowBuilder<ModalActionRowComponentBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("guestNames")
          .setLabel("Guest names (one per line, up to 10)")
          .setStyle(TextInputStyle.Paragraph)
          .setPlaceholder("Jane Doe\nJohn Smith")
          .setRequired(true)
          .setMaxLength(500),
      ),
    );
    await interaction.showModal(modal);
    return;
  }

  // §7.5, §11.7: Player seating preferences — sit with/avoid specific players, and
  // prefer/avoid a specific DM/ambassador. All are soft hints, staff/admin-visible
  // only, and influence assignment only after hard
  // constraints, eligibility, and capacity are satisfied.
  if (action === "prefs") {
    // TODO(product-feedback): Preferences should support configurable targets
    // such as persistent table, game system, play category, and preferred
    // players. Campaign continuity currently comes from RSVP campaignId.
    const preferPlayerMenu = new UserSelectMenuBuilder()
      .setCustomId(`pref-prefer-player:${eventId}`)
      .setPlaceholder("Players I'd like to sit with")
      .setMinValues(0)
      .setMaxValues(5);
    const avoidPlayerMenu = new UserSelectMenuBuilder()
      .setCustomId(`pref-avoid-player:${eventId}`)
      .setPlaceholder("Players I'd prefer to avoid sitting with")
      .setMinValues(0)
      .setMaxValues(5);
    const preferDmMenu = new UserSelectMenuBuilder()
      .setCustomId(`pref-prefer-dm:${eventId}`)
      .setPlaceholder("DM I'd like to have")
      .setMinValues(0)
      .setMaxValues(1);
    const avoidDmMenu = new UserSelectMenuBuilder()
      .setCustomId(`pref-avoid-dm:${eventId}`)
      .setPlaceholder("DM I'd prefer to avoid")
      .setMinValues(0)
      .setMaxValues(1);
    await interaction.reply({
      content:
        "**Preferences** — these are soft hints, not guarantees, and are only visible to staff.\n" +
        "Players: who you'd like to sit with, or avoid. DM: who you'd like to have run your table, or avoid.",
      components: [
        new ActionRowBuilder<UserSelectMenuBuilder>().addComponents(preferPlayerMenu),
        new ActionRowBuilder<UserSelectMenuBuilder>().addComponents(avoidPlayerMenu),
        new ActionRowBuilder<UserSelectMenuBuilder>().addComponents(preferDmMenu),
        new ActionRowBuilder<UserSelectMenuBuilder>().addComponents(avoidDmMenu),
      ],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (action === "dm" || action === "host") {
    // TODO(product-feedback): Host signup modals should be generated from
    // event/series configuration so each program can ask its own questions.
    // Settings are read alongside the event: the form must open within
    // Discord's 3-second window.
    const [event, hostRoles] = await Promise.all([
      api.getEvent(eventId),
      hostRoleIds(interaction.guildId),
    ]);
    const vocabulary = eventVocabulary(event);
    if (!vocabulary.hostsEnabled) {
      await interaction.reply({
        content: `This event doesn't take ${vocabulary.hostSingular} signups.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    // Say no before the form, not after it's filled in. The API checks again.
    if (!mayHost(hostRoles, extractMemberRoleIds(interaction.member))) {
      await interaction.reply({
        content: `Only people with one of this server's ${vocabulary.hostSingular} roles can run a ${vocabulary.group}. Ask a server admin if you should have one.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const modal = new ModalBuilder()
      .setCustomId(`host-modal:${eventId}`)
      .setTitle(`${vocabulary.hostSingular} signup`);
    const components: ActionRowBuilder<ModalActionRowComponentBuilder>[] = [
      new ActionRowBuilder<ModalActionRowComponentBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("tableTitle")
          .setLabel(`${capitalize(vocabulary.group)} name`)
          .setStyle(TextInputStyle.Short)
          .setPlaceholder(`${vocabulary.hostSingular}'s ${vocabulary.group}`)
          .setRequired(false),
      ),
    ];

    if (vocabulary.usesDndCategories) {
      components.push(
        new ActionRowBuilder<ModalActionRowComponentBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId("tableType")
            .setLabel("Table type")
            .setStyle(TextInputStyle.Short)
            .setPlaceholder("Mixed, Normal, or Heroic")
            .setRequired(false),
        ),
      );
    }

    components.push(
      new ActionRowBuilder<ModalActionRowComponentBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("softCap")
          .setLabel("Preferred size")
          .setStyle(TextInputStyle.Short)
          .setPlaceholder("6")
          .setRequired(false),
      ),
      new ActionRowBuilder<ModalActionRowComponentBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("hardCap")
          .setLabel("Maximum size")
          .setStyle(TextInputStyle.Short)
          .setPlaceholder("7")
          .setRequired(false),
      ),
      new ActionRowBuilder<ModalActionRowComponentBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("description")
          .setLabel(`${vocabulary.hostSingular} notes`)
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(false),
      ),
    );
    modal.addComponents(...components);
    await interaction.showModal(modal);
    return;
  }

  // Cancel RSVP (rules.md §7.4: every registered user must have a clear cancel action).
  if (action === "cancel_rsvp") {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      await api.cancelRsvp(eventId, interaction.user.id);
      await interaction.editReply({
        content: "Your RSVP has been cancelled. You are no longer registered for this event.",
      });
      await refreshEventMessage(interaction, eventId);
    } catch (cancelError) {
      const msg = cancelError instanceof ArtemisApiError && cancelError.status === 404
        ? "You don't have an active RSVP to cancel for this event."
        : userFacingError(cancelError);
      await interaction.editReply({ content: msg });
    }
    return;
  }

  // Backup DM signup (rules.md §5.4: Backup DM must be a first-class Discord UI path).
  if (action === "backup_dm") {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const event = await api.getEvent(eventId);
    const vocabulary = eventVocabulary(event);
    const displayName =
      interaction.member && "displayName" in interaction.member
        ? interaction.member.displayName
        : interaction.user.username;
    try {
      await api.rsvp(eventId, {
        discordUserId: interaction.user.id,
        displayName,
        selectedCategory: vocabulary.usesDndCategories ? "NORMAL" : "MIXED",
        signupRole: "BACKUP_DM",
        source: "discord",
        memberDiscordRoleIds: extractMemberRoleIds(interaction.member),
      });
      await interaction.editReply({
        content:
          "Backup DM availability registered. You remain eligible for a player seat. " +
          "If a DM is needed and you are selected, you will receive a DM asking for your consent.",
      });
      await refreshEventMessage(interaction, eventId);
    } catch (backupErr) {
      await interaction.editReply({ content: userFacingError(backupErr) });
    }
    return;
  }

  if (action === "assignment") {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const event = await api.getEvent(eventId);
    const participant = event.participants?.find(
      (item: any) => item.discordUserId === interaction.user.id,
    );
    const assignment = event.assignments?.find(
      (item: any) =>
        item.eventParticipantId === participant?.id &&
        (item.status === "ASSIGNED" || item.status === "PROJECTED_SEATED" || item.status === "CONFIRMED_SEATED"),
    );
    const table = event.tables?.find(
      (item: any) => item.id === assignment?.eventTableId,
    );
    await interaction.editReply({
      content: table
        ? `Your current table assignment is **${table.title}**. Staff may adjust assignments before the event locks.`
        : "You do not have a table assignment yet.",
    });
    return;
  }

  // Q03: Claim / No thanks on a waitlist seat offer DM. A DM has no guild,
  // so the offer's guild rides in the button id.
  const offerButton = parseWaitlistOfferCustomId(interaction.customId);
  if (offerButton) {
    await interaction.deferUpdate();
    try {
      if (offerButton.action === "decline") {
        await withGuildContext(offerButton.guildId, () =>
          api.answerWaitlistOffer(offerButton.offerId, "decline", interaction.user.id),
        );
        await interaction.editReply({
          content: "Okay, the seat goes to the next person waiting. You're still signed up for the event.",
          components: [],
        });
        return;
      }
      const result = (await withGuildContext(offerButton.guildId, () =>
        api.answerWaitlistOffer(offerButton.offerId, "claim", interaction.user.id),
      )) as { status: string; tableTitle?: string; eventTitle?: string; reason?: string };
      const content =
        result.status === "CLAIMED"
          ? `✅ You're in. You have a seat at **${result.tableTitle}** for **${result.eventTitle}**.`
          : result.status === "ALREADY_CLAIMED"
            ? `You already have this seat at **${result.tableTitle}**.`
            : result.status === "EXPIRED"
              ? "Sorry, this offer ran out and the seat went to the next person. You're still on the waitlist."
              : `Sorry, this seat isn't available any more: ${result.reason ?? "it was taken back"}. You're still on the waitlist.`;
      await interaction.editReply({ content, components: [] });
    } catch (err) {
      logger.warn({ err, offerId: offerButton.offerId }, "Waitlist offer answer failed");
      await interaction.followUp({
        content: "Something went wrong saving your answer. Please try again in a moment.",
        flags: MessageFlags.Ephemeral,
      });
    }
    return;
  }

  // Backup DM accept / decline buttons — sent via Discord DM by the message worker.
  const parsed = parseBackupDmCustomId(interaction.customId);
  if (parsed) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    if (parsed.action === "accept") {
      const result = await api.backupDmAction(parsed.eventId, {
        actorDiscordId: interaction.user.id,
        participantId: parsed.participantId,
        action: "pull",
      }) as { alreadySettled?: boolean; slotAlreadyFilled?: boolean };

      if (result?.slotAlreadyFilled || result?.alreadySettled) {
        await interaction.editReply({
          content:
            "Another backup DM already accepted before you — the slot is filled. Your player RSVP is unchanged. Thank you for being willing to step up!",
        });
        return;
      }

      await interaction.editReply({
        content:
          "✅ You have been assigned as DM. Your player seat has been released. Thank you for stepping up!",
      });

      await sendOpsAlert("Backup DM accepted", {
        eventId: parsed.eventId,
        discordUserId: interaction.user.id,
        participantId: parsed.participantId,
      });
      return;
    }

    if (parsed.action === "decline") {
      await api.backupDmAction(parsed.eventId, {
        actorDiscordId: interaction.user.id,
        participantId: parsed.participantId,
        action: "decline",
      });

      await interaction.editReply({
        content:
          "Your decline has been recorded. Your player RSVP is unchanged. Organizers will find another backup DM.",
      });

      await sendOpsAlert("Backup DM declined", {
        eventId: parsed.eventId,
        discordUserId: interaction.user.id,
        participantId: parsed.participantId,
      });
      return;
    }
  }
}

async function handleUserSelectMenu(interaction: Interaction) {
  if (!interaction.isUserSelectMenu()) return;
  if (await manage.handleComponent(interaction)) return;
  const parts = interaction.customId.split(":");

  if (parts[0] === "guest-select") {
    const eventId = parts[1];
    const originalMessageId = parts[2];
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const guests = [...interaction.users.values()].map((user) => {
      const member = interaction.members.get(user.id);
      const displayName =
        member && "displayName" in member ? (member as any).displayName : user.username;
      return { discordUserId: user.id, displayName };
    });
    await api.updateGuests(eventId, interaction.user.id, guests);
    await interaction.editReply({
      content: guests.length
        ? `Guest list updated. ${guests.length} guest(s) recorded.`
        : "Guest list cleared.",
    });
    await refreshEventMessage(interaction, eventId);
    if (originalMessageId && originalMessageId !== interaction.message?.id) {
      // Legacy guest menus opened from an old post carry that post's ID.
      const event = await api.getEvent(eventId);
      if (!event.messageId) {
        await (interaction.channel as any)?.messages
          ?.fetch(originalMessageId)
          .then((msg: any) => msg?.edit(postPayload(event)))
          .catch(() => undefined);
      }
    }
    return;
  }

  if (
    parts[0] === "pref-prefer-player" ||
    parts[0] === "pref-avoid-player" ||
    parts[0] === "pref-prefer-dm" ||
    parts[0] === "pref-avoid-dm"
  ) {
    const eventId = parts[1];
    const preferenceType =
      parts[0] === "pref-prefer-player"
        ? "PREFER_PLAYER"
        : parts[0] === "pref-avoid-player"
          ? "AVOID_PLAYER"
          : parts[0] === "pref-prefer-dm"
            ? "PREFER_DM"
            : "AVOID_DM";
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const selected = [...interaction.users.keys()];
    if (selected.length === 0) {
      await interaction.editReply({ content: "No preferences changed." });
      return;
    }
    await Promise.all(
      selected.map((targetUserId) =>
        api.setPreference(eventId, {
          userId: interaction.user.id,
          preferenceType,
          targetUserId,
          strength: "SOFT",
        }),
      ),
    );
    const labels: Record<string, string> = {
      PREFER_PLAYER: "sit-with",
      AVOID_PLAYER: "avoid",
      PREFER_DM: "preferred DM",
      AVOID_DM: "avoided DM",
    };
    const noun = preferenceType.endsWith("_DM") ? "DM" : "player";
    await interaction.editReply({
      content: `Preference (${labels[preferenceType]}) saved for ${selected.length} ${noun}(s).`,
    });
    return;
  }
}

async function handleModal(interaction: Interaction & { customId: string }) {
  if (!interaction.isModalSubmit()) return;
  if (await manage.handleModal(interaction)) return;
  const [action, eventId] = interaction.customId.split(":");

  if (action === "guest-name-modal") {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const namesRaw = interaction.fields.getTextInputValue("guestNames");
    const guests = namesRaw
      .split("\n")
      .map((n) => n.trim())
      .filter(Boolean)
      .slice(0, 10)
      .map((displayName) => ({ displayName }));
    if (guests.length === 0) {
      await interaction.editReply({ content: "No guest names entered." });
      return;
    }
    await api.updateGuests(eventId, interaction.user.id, guests);
    await interaction.editReply({
      content: `${guests.length} guest(s) added: ${guests.map((g) => g.displayName).join(", ")}.`,
    });
    await refreshEventMessage(interaction, eventId);
    return;
  }

  if (action === "dm-modal" || action === "host-modal") {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const event = await api.getEvent(eventId);
    const vocabulary = eventVocabulary(event);
    const tableType = vocabulary.usesDndCategories
      ? normalizeTableType(
          interaction.fields.getTextInputValue("tableType") || "MIXED",
        )
      : "MIXED";
    if (!tableType) {
      await interaction.editReply({
        content: "Table type must be Normal, Heroic, or Mixed.",
      });
      return;
    }
    const softCap = parseCap(
      interaction.fields.getTextInputValue("softCap"),
      6,
    );
    const hardCap = parseCap(
      interaction.fields.getTextInputValue("hardCap"),
      Math.max(softCap, 7),
    );
    if (hardCap < softCap) {
      await interaction.editReply({
        content:
          "Maximum table size must be greater than or equal to preferred table size.",
      });
      return;
    }

    const table = await api.createTable(eventId, {
      ambassadorDiscordId: interaction.user.id,
      ambassadorDisplayName:
        interaction.member && "displayName" in interaction.member
          ? interaction.member.displayName
          : interaction.user.username,
      title: optionalModalValue(interaction, "tableTitle"),
      tableType,
      softCap,
      hardCap,
      description: optionalModalValue(interaction, "description"),
      memberDiscordRoleIds: extractMemberRoleIds(interaction.member),
    });

    await interaction.editReply({
      content: `You're running **${table.title}** (${formatTableType(table.tableType, vocabulary)}, ${table.softCap} to ${table.hardCap} seats).`,
    });
    await refreshEventMessage(interaction, eventId);
  }
}

async function replySafely(interaction: Interaction, content: string) {
  if (!interaction.isRepliable()) return;
  if (interaction.deferred && !interaction.replied) {
    await interaction.editReply({ content }).catch(() => undefined);
    return;
  }
  if (interaction.replied) {
    await interaction
      .followUp({ content, flags: MessageFlags.Ephemeral })
      .catch(() => undefined);
    return;
  }
  await interaction
    .reply({ content, flags: MessageFlags.Ephemeral })
    .catch(() => undefined);
}

function formatEventListItem(event: any) {
  return `- **${event.title}** (${event.id}) - ${formatDiscordTimestamp(event.startAt, "F")} - ${event._count?.participants ?? 0} attending, ${
    event._count?.tables ?? 0
  } tables`;
}

function formatAssignmentResult(result: any) {
  const warnings = Array.isArray(result.warnings) ? result.warnings : [];
  const warningText = warnings.length
    ? `\nWarnings:\n${warnings
        .slice(0, 5)
        .map((warning: any) => `- ${warning.message}`)
        .join("\n")}`
    : "";
  return `Assignment complete. Decisions: ${result.decisions?.length ?? 0}. Warnings: ${warnings.length}.${warningText}`;
}

// Updates the event's public post. Uses the stored channel/message IDs so it
// works from ephemeral panels and modals; falls back to the clicked message
// for legacy posts created before the message ID was stored.
async function refreshEventMessage(interaction: Interaction, eventId: string) {
  const event = await api.getEvent(eventId);
  const payload = postPayload(event);
  if (event.channelId && event.messageId) {
    const channel = await client.channels.fetch(event.channelId).catch(() => null);
    if (channel && "messages" in channel) {
      const message = await channel.messages.fetch(event.messageId).catch(() => null);
      if (message) {
        await message.edit(payload).catch((error: unknown) => {
          logger.warn({ error, eventId }, "Could not refresh event post");
        });
        return;
      }
    }
  }
  const clicked =
    interaction.isButton() || interaction.isModalSubmit() || interaction.isUserSelectMenu()
      ? (interaction as any).message
      : null;
  if (clicked && !clicked.flags?.has?.(MessageFlags.Ephemeral)) {
    await clicked.edit(payload).catch((error: unknown) => {
      logger.warn({ error, eventId }, "Could not refresh event message");
    });
  }
}

// ── P01 personal signup panel ────────────────────────────────────────────────

const STALE_NOTICE = "That option isn't available anymore. Here's your current signup.";

const BUTTON_STYLE: Record<ButtonDescriptor["style"], ButtonStyle> = {
  primary: ButtonStyle.Primary,
  secondary: ButtonStyle.Secondary,
  success: ButtonStyle.Success,
  danger: ButtonStyle.Danger,
};

function discordRows(rows: ButtonDescriptor[][]): ActionRowBuilder<ButtonBuilder>[] {
  return rows.map((row) =>
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      ...row.map((b) =>
        new ButtonBuilder().setCustomId(b.customId).setLabel(b.label).setStyle(BUTTON_STYLE[b.style]),
      ),
    ),
  );
}

function postPayload(event: any) {
  const view = eventPostView(event);
  const embed = new EmbedBuilder()
    .setTitle(view.embed.title)
    .setDescription(view.embed.description)
    .addFields(view.embed.fields)
    .setFooter({ text: view.embed.footer });
  if (view.embed.imageUrl) embed.setImage(view.embed.imageUrl);
  return { embeds: [embed], components: discordRows(view.rows) };
}

function memberDisplayName(interaction: { member: unknown; user: { username: string } }) {
  const member = interaction.member as { displayName?: string } | null;
  return member && typeof member.displayName === "string" ? member.displayName : interaction.user.username;
}

async function renderSignupPanel(
  interaction: {
    editReply: (options: any) => Promise<unknown>;
    guildId?: string | null;
    member?: unknown;
    memberPermissions?: { has(permission: bigint): boolean } | null;
  },
  view: SignupView,
  notice?: string,
) {
  const body = signupPanelText(view, (iso) => `${discordTimestamp(iso, "f")} (${discordTimestamp(iso, "R")})`);
  const rows = signupPanelButtons(view);
  // The panel is ephemeral (only the clicker sees it), so staff get a
  // "Manage event" row here without members ever seeing an edit control.
  const staff = await checkEventStaff({
    guildId: interaction.guildId ?? null,
    member: interaction.member,
    memberPermissions: interaction.memberPermissions ?? null,
  });
  await interaction.editReply({
    content: notice ? `${notice}\n\n${body}` : body,
    components: discordRows(staff ? withManageRow(rows, view.eventId) : rows),
  });
}

async function showSignupPanel(
  interaction: { editReply: (options: any) => Promise<unknown>; user: { id: string } },
  eventId: string,
  notice?: string,
) {
  const view = await api.getMySignup(eventId, interaction.user.id);
  await renderSignupPanel(interaction, view, notice);
}

// Runs a signup change from the panel, then redraws the panel with the result
// (or the error) and refreshes the public post.
async function panelMutation(
  interaction: Interaction & { editReply: (options: any) => Promise<unknown>; user: { id: string } },
  eventId: string,
  change: () => Promise<string>,
) {
  let notice: string;
  try {
    notice = await change();
  } catch (error) {
    await showSignupPanel(interaction, eventId, userFacingError(error));
    return;
  }
  await showSignupPanel(interaction, eventId, notice);
  await refreshEventMessage(interaction, eventId);
}

async function joinEvent(
  interaction: Interaction & { editReply: (options: any) => Promise<unknown>; user: { id: string }; member: unknown },
  eventId: string,
  selectedCategory: string,
) {
  await panelMutation(interaction, eventId, async () => {
    await api.rsvp(eventId, {
      discordUserId: interaction.user.id,
      displayName: memberDisplayName(interaction),
      selectedCategory,
      source: "discord",
      memberDiscordRoleIds: extractMemberRoleIds(interaction.member),
    });
    return "You're in!";
  });
}

function formatDiscordTimestamp(value: string, style: "F" | "R" | "t") {
  return `<t:${Math.floor(new Date(value).getTime() / 1000)}:${style}>`;
}

function formatCategory(category: string) {
  return category.charAt(0).toUpperCase() + category.slice(1).toLowerCase();
}

// K01: words come from the event type (wordingFor), not the game name.
function eventVocabulary(event: { gameSystem?: string; eventType?: Parameters<typeof wordingFor>[0] }) {
  const w = wordingFor(event.eventType, event.gameSystem);
  return {
    usesDndCategories: w.usesCategories,
    hostSingular: w.host,
    hostPlural: w.hosts,
    attendeePlural: w.attendees,
    group: w.group,
    hostsEnabled: w.hostsEnabled,
  };
}

function formatTableType(
  tableType: string,
  vocabulary: ReturnType<typeof eventVocabulary>,
) {
  return vocabulary.usesDndCategories ? formatCategory(tableType) : "Open";
}

function normalizeTableType(raw: string) {
  const value = raw.trim().toUpperCase();
  if (value === "NORMAL" || value === "HEROIC" || value === "MIXED")
    return value;
  return null;
}

function parseCap(raw: string, fallback: number) {
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function optionalModalValue(
  interaction: { fields: { getTextInputValue(customId: string): string } },
  customId: string,
) {
  const value = interaction.fields.getTextInputValue(customId).trim();
  return value || undefined;
}

// Extracts the member's Discord role IDs for API eligibility checks.
// Works for both GuildMember (.roles.cache Collection) and
// APIInteractionGuildMember (.roles string[]).
/**
 * Staff check for create, cancel and assign (see staff-access.ts). Reads
 * settings fresh rather than from the 5-minute cache, so a removed staff role
 * stops working at once. If settings can't be read, only Manage Server counts.
 */
async function checkEventStaff(interaction: {
  guildId: string | null;
  member: unknown;
  memberPermissions: { has(permission: bigint): boolean } | null;
}): Promise<boolean> {
  if (!interaction.guildId) return false;
  let settings: StaffRoleSettings | null = null;
  try {
    settings = (await api.getGuildSettings(interaction.guildId)) as StaffRoleSettings;
  } catch (error) {
    logger.warn({ error, guildId: interaction.guildId }, "Staff check could not read guild settings");
  }
  return isEventStaff({
    memberRoleIds: extractMemberRoleIds(interaction.member),
    canManageServer: interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) ?? false,
    settings,
  });
}

/** Settings > Ambassador roles; empty (anyone may host) if settings can't be read, as the API still checks. */
async function hostRoleIds(guildId: string | null): Promise<string[]> {
  if (!guildId) return [];
  try {
    const settings = (await api.getGuildSettings(guildId)) as { ambassadorRoleIds?: string[] };
    return settings.ambassadorRoleIds ?? [];
  } catch (error) {
    logger.warn({ error, guildId }, "Host role check could not read guild settings");
    return [];
  }
}

function extractMemberRoleIds(member: unknown): string[] {
  if (!member || typeof member !== "object") return [];
  const roles = (member as Record<string, unknown>).roles;
  if (!roles) return [];
  if (Array.isArray(roles)) return roles as string[];
  const cache = (roles as Record<string, unknown>).cache;
  if (cache && typeof (cache as Map<string, unknown>).keys === "function") {
    return [...(cache as Map<string, unknown>).keys()];
  }
  return [];
}

// P03: parse the natural-language time in the server's timezone, store the
// exact create payload as a draft, and show the organizer a private preview.
// Nothing is posted until they confirm.
async function previewNaturalEvent(
  interaction: ChatInputCommandInteraction,
  guildId: string,
  timeZone: string,
  when: string,
) {
  let time: ReturnType<typeof parseNaturalEventTime>;
  try {
    time = parseNaturalEventTime({ text: when, now: new Date(), timeZone });
  } catch (error) {
    await interaction.reply({
      content: error instanceof EventDateTimeInputError ? error.message : "Artemis could not read that time.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const title = interaction.options.getString("name", true);
  const image = interaction.options.getAttachment("image");
  const event = {
    guildId,
    channelId: interaction.channelId,
    title,
    description: interaction.options.getString("description") ?? undefined,
    imageUrl: image?.url,
    gameSystem: interaction.options.getString("game") ?? "D&D",
    startAt: time.startAt.toISOString(),
    endAt: time.endAt.toISOString(),
    createdByDiscordId: interaction.user.id,
  };
  const draft = await api.createDraft({ actorDiscordId: interaction.user.id, event });
  await interaction.editReply({
    content: [
      "**Preview.** Nothing is posted yet.",
      `**${title}**`,
      `When: ${describeEventTime(time)}`,
      `Your time: ${formatDiscordTimestamp(time.startAt.toISOString(), "F")} (${formatDiscordTimestamp(time.startAt.toISOString(), "R")})`,
      `Posts in <#${interaction.channelId}>.`,
      `Artemis read "${time.matchedText}". Confirm ${formatDiscordTimestamp(draft.expiresAt, "R")}, or discard and try again.`,
    ].join("\n"),
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(`draft-confirm:${draft.id}`).setLabel("Create and post").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`draft-discard:${draft.id}`).setLabel("Discard").setStyle(ButtonStyle.Secondary),
      ),
    ],
  });
}

function userFacingError(error: unknown) {
  if (error instanceof ArtemisApiError) {
    if (error.status === 410 || (error.status === 404 && /preview/i.test(error.responseBody))) {
      return apiValidationMessage(error.responseBody) ?? "This preview expired. Run /event create again.";
    }
    if (error.status === 404 && /RSVP not found/i.test(error.responseBody)) {
      return "RSVP first, then add guests.";
    }
    // 400 Bad Request, 403 Forbidden, 409 Conflict — all carry a user-readable message.
    if (error.status === 400 || error.status === 403 || error.status === 409) {
      return (
        apiValidationMessage(error.responseBody) ??
        "Artemis could not save that because part of the request was not valid."
      );
    }
  }

  return "Artemis could not complete that action. Staff has been notified if alerts are configured.";
}

function apiValidationMessage(responseBody: string) {
  try {
    const body = JSON.parse(responseBody) as {
      message?: string;
      issues?: Array<{ path: string; message: string }>;
    };
    if (Array.isArray(body.issues) && body.issues.length) {
      return body.issues
        .slice(0, 3)
        .map((issue) => `${issue.path}: ${issue.message}`)
        .join("\n");
    }
    return body.message;
  } catch {
    return undefined;
  }
}

async function handleOpsSettings(interaction: ChatInputCommandInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const guildId = requireGuildId(interaction);
  const settings = (await api.getGuildSettings(guildId)) as {
    defaultTimezone?: string;
    defaultEventChannelId?: string;
    staffRoleIds?: string[];
    adminRoleIds?: string[];
    feedbackFormUrl?: string;
  };

  const embed = new EmbedBuilder()
    .setTitle("Artemis Guild Settings")
    .addFields(
      {
        name: "Timezone",
        value: settings.defaultTimezone ?? "America/New_York (default)",
        inline: true,
      },
      {
        name: "Event channel",
        value: settings.defaultEventChannelId
          ? `<#${settings.defaultEventChannelId}>`
          : "Not set",
        inline: true,
      },
      {
        name: "Staff roles",
        value:
          settings.staffRoleIds?.length
            ? settings.staffRoleIds.map((id) => `<@&${id}>`).join(", ")
            : "Not configured",
        inline: false,
      },
      {
        name: "Feedback form",
        value: settings.feedbackFormUrl ?? "Not set",
        inline: false,
      },
    );

  await interaction.editReply({ embeds: [embed] });
}

async function handleOpsSetEventChannel(
  interaction: ChatInputCommandInteraction,
) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const guildId = requireGuildId(interaction);
  const channel = interaction.options.getChannel("channel", true);
  await api.updateGuildSettings(guildId, {
    defaultEventChannelId: channel.id,
  });
  guildSettingsCache.delete(guildId);
  await interaction.editReply({
    content: `Event channel set to <#${channel.id}>. New events will post there by default.`,
  });
}

async function handleOpsSetTimezone(interaction: ChatInputCommandInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const guildId = requireGuildId(interaction);
  const timezone = interaction.options.getString("timezone", true).trim();

  // Validate IANA timezone before sending to API
  try {
    Intl.DateTimeFormat(undefined, { timeZone: timezone });
  } catch {
    await interaction.editReply({
      content: `"${timezone}" is not a valid timezone. Use an IANA name like \`America/New_York\`, \`America/Chicago\`, or \`America/Los_Angeles\`.`,
    });
    return;
  }

  await api.updateGuildSettings(guildId, { defaultTimezone: timezone });
  guildSettingsCache.delete(guildId);
  await interaction.editReply({
    content: `Timezone set to \`${timezone}\`. New events will use this timezone.`,
  });
}

async function sendOpsAlert(
  message: string,
  details?: Record<string, unknown>,
) {
  if (!config.DISCORD_OPS_WEBHOOK_URL) return;
  await fetch(config.DISCORD_OPS_WEBHOOK_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      content: `Artemis bot alert: ${message}`,
      embeds: details
        ? [{ description: JSON.stringify(details).slice(0, 3500) }]
        : undefined,
    }),
  }).catch(() => undefined);
}

client.login(config.DISCORD_TOKEN).catch((error) => {
  logger.fatal({ error }, "Discord login failed");
  process.exit(1);
});

const apiBase = process.env.API_INTERNAL_URL ?? "http://api:3000";

export async function artemisApi<T>(
  path: string,
  options: { method?: string; body?: unknown; guildId?: string } = {},
): Promise<T> {
  const response = await fetch(`${apiBase}${path}`, {
    method: options.method ?? "GET",
    headers: {
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...(process.env.INTERNAL_API_TOKEN
        ? { "x-artemis-token": process.env.INTERNAL_API_TOKEN }
        : {}),
      ...(options.guildId ? { "x-artemis-guild-id": options.guildId } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(`Artemis API ${response.status}: ${await response.text()}`);
  }

  return response.json() as Promise<T>;
}

// Q06: raw (non-JSON) API response, for CSV downloads.
export async function artemisApiRaw(path: string, guildId: string): Promise<Response> {
  return fetch(`${apiBase}${path}`, {
    headers: {
      ...(process.env.INTERNAL_API_TOKEN ? { "x-artemis-token": process.env.INTERNAL_API_TOKEN } : {}),
      "x-artemis-guild-id": guildId,
    },
    cache: "no-store",
  });
}

export type EventSummary = {
  id: string;
  guildId: string;
  title: string;
  status: string;
  gameSystem: string;
  capacity?: number | null;
  channelId: string;
  messageId?: string;
  startAt: string;
  endAt: string;
  imageUrl?: string;
  publishAt?: string | null;
  publishLastError?: string | null;
  _count?: {
    participants: number;
    tables: number;
  };
};

// Q07: role picker entry and setup checklist line.
export type RoleChoice = { id: string; name: string; position: number; managed: boolean; assignable: boolean };
export type SetupCheck = { id: string; label: string; status: "ok" | "warn" | "fail"; detail?: string };

export type GuildSettings = {
  id: string;
  guildId: string;
  defaultTimezone: string;
  defaultEventChannelId?: string;
  staffRoleIds: string[];
  adminRoleIds: string[];
  ambassadorRoleIds: string[];
  normalRoleIds: string[];
  heroicRoleIds: string[];
  temporaryRoleCleanupDays?: number;
  feedbackFormUrl?: string;
  attendeeDmsEnabled?: boolean;
  nativeEventsEnabled?: boolean;
  updatedAt?: string;
  updatedByDiscordId?: string;
};

export type AmbassadorProfile = {
  id: string;
  guildId: string;
  discordUserId: string;
  displayName: string;
  active: boolean;
  supportedGameSystems: string[];
  defaultSoftCap: number;
  defaultHardCap: number;
  defaultTableType: string;
  notes?: string | null;
  dmCountLast30Days: number;
  backupPullCountLast90Days: number;
  lastDmDate?: string | null;
  _count?: { tables: number };
};

export type EligibilityRule = {
  id: string;
  eventId: string;
  signupRole: string;
  allowedDiscordRoleIds: string[];
  requiredDiscordRoleIds: string[];
  deniedDiscordRoleIds: string[];
  requiresApproval: boolean;
};

export type SignupPreference = {
  id: string;
  userId: string;
  preferenceType: "PREFER_DM" | "AVOID_DM" | "PREFER_PLAYER" | "AVOID_PLAYER" | "NOTE";
  targetUserId?: string | null;
  note?: string | null;
  strength: "SOFT" | "HARD";
  createdAt: string;
};

export type SeatingGroup = {
  id: string;
  eventId: string;
  createdByUserId: string;
  splitPolicy: string;
  members: Array<{
    id: string;
    discordUserId: string;
    displayName?: string;
    status: string;
  }>;
};

export type EventSeriesSummary = {
  id: string;
  name: string;
  recurrenceRule: string;
  recurrenceSpec?: unknown;
  recurrenceRevision?: number;
  defaultTitle?: string;
  defaultDescription?: string | null;
  defaultGameSystem: string;
  defaultChannelId: string;
  defaultStartHour: number;
  defaultStartMinute: number;
  defaultDurationMinutes: number;
  createdAt: string;
  _count: { events: number };
};

export type EventSeriesDetail = EventSeriesSummary & {
  shortageAlertHoursBefore?: number | null;
  eventType?: EventTypeConfig;
  events: Array<{
    id: string;
    title: string;
    startAt: string;
    status: string;
    endAt?: string;
    messageId?: string | null;
  }>;
};

export type EventTypeConfig = {
  id: string;
  name: string;
  kind?: string;
  attendeeLabel?: string | null;
  hostLabel?: string | null;
  groupLabel?: string | null;
  requiresRsvp: boolean;
  allowsGuests: boolean;
  maxGuestsPerRsvp: number;
  requiresAmbassadors: boolean;
  requiresTableAssignment: boolean;
  usesPlayerCategories: boolean;
  createsTemporaryRoles: boolean;
  requiresAttendanceConfirmation: boolean;
  sendsFeedbackPrompts: boolean;
  usesWaitlist: boolean;
  allowsNameOnlyWalkIns: boolean;
};

export type GuildSummary = {
  guildId: string;
  name: string | null;
};

export type ChannelSummary = {
  id: string;
  name: string;
};

export type EventDetail = EventSummary & {
  description?: string;
  seriesId?: string | null;
  assignmentLockedAt?: string;
  shortageAlertHoursBefore?: number | null;
  attendeeReminderOffsetsMinutes?: number[];
  attendeeReminderText?: string | null;
  eventType?: EventTypeConfig;
  eligibilityRules?: EligibilityRule[];
  seatingGroups?: SeatingGroup[];
  participants: Array<{
    id: string;
    discordUserId: string;
    displayName: string;
    participantType: string;
    playerCategory: string;
    confirmationStatus: string;
    signupRole?: string;
    backupDmStatus?: string;
  }>;
  tables: Array<{
    id: string;
    title: string;
    tableType: string;
    softCap: number;
    hardCap: number;
    status: string;
    ambassadorProfile?: {
      id: string;
      discordUserId: string;
      displayName: string;
    } | null;
    assignments?: Array<{ status: string }>;
  }>;
  assignments: Array<{
    id: string;
    eventParticipantId: string;
    eventTableId?: string;
    status: string;
    reason: string;
    reasonCode?: string;
    locked: boolean;
  }>;
  auditLogs: Array<{
    id: string;
    action: string;
    actorDiscordId: string;
    createdAt: string;
    reasonCode?: string;
  }>;
  messageJobs?: Array<{
    id: string;
    messageType: string;
    targetId: string;
    scheduledFor: string;
    status: string;
    sentAt?: string;
    failedAt?: string;
    lastError?: string;
  }>;
  roles?: Array<{
    id: string;
    roleType: string;
    name: string;
    discordRoleId?: string | null;
    failedAt?: string | null;
    lastError?: string | null;
    expiresAt: string;
    deletedAt?: string | null;
  }>;
};

// P04 calendar feeds. Tokens are never returned after creation.
export type CalendarFeedSummary = {
  id: string;
  scope: "GUILD" | "SERIES";
  seriesId: string | null;
  seriesName: string | null;
  label: string | null;
  createdByDiscordId: string;
  createdAt: string;
  lastAccessedAt: string | null;
};

export type CalendarFeedList = { feeds: CalendarFeedSummary[]; personalCount: number };

// P05: a reusable event setup.
export type EventTemplateSummary = {
  id: string;
  name: string;
  title: string;
  gameSystem: string;
  channelId?: string | null;
  durationMinutes: number;
  capacity?: number | null;
  eventType: { kind?: string; name?: string };
  updatedAt: string;
};

// P07: a pinned weekly digest binding.
export type WeeklyDigestSummary = {
  id: string;
  channelId: string;
  messageId?: string | null;
  pinned: boolean;
  lastEditedAt?: string | null;
  lastError?: string | null;
  attempts: number;
  nextAttemptAt?: string | null;
};

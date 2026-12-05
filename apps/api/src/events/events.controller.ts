import {
  Body,
  Controller,
  BadRequestException,
  Delete,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { EventGuildScopeGuard } from "../common/guild-scope.guard.js";
import { DiscordEventPostService } from "./discord-event-post.service.js";
import { DiscordRoleService } from "./discord-role.service.js";
import { EventsService } from "./events.service.js";
import { EventCopiesService } from "./event-copies.service.js";
import { ScheduledPublishService } from "./scheduled-publish.service.js";
import { MessageJobsService } from "./message-jobs.service.js";

@Controller("api/v1/events")
@UseGuards(EventGuildScopeGuard)
export class EventsController {
  constructor(
    private readonly events: EventsService,
    private readonly discordPosts: DiscordEventPostService,
    private readonly messageJobs: MessageJobsService,
    private readonly discordRole: DiscordRoleService,
    private readonly copies: EventCopiesService,
    private readonly scheduledPublish: ScheduledPublishService,
  ) {}

  // Q08: publish this draft at a set time.
  @Post(":id/publish-schedule")
  schedulePublish(@Param("id") id: string, @Body() body: unknown) {
    return this.scheduledPublish.schedule(id, body);
  }

  @Delete(":id/publish-schedule")
  unschedulePublish(@Param("id") id: string, @Body() body: { actorDiscordId?: string } = {}) {
    return this.scheduledPublish.unschedule(id, requireActor(body.actorDiscordId));
  }

  // P05: a draft copy with new timing. People, history and Discord ids stay behind.
  @Post(":id/duplicate")
  duplicate(@Param("id") id: string, @Body() body: unknown) {
    return this.copies.duplicate(id, body);
  }

  // P05: save this event's setup as a reusable template.
  @Post(":id/template")
  saveTemplate(@Param("id") id: string, @Body() body: unknown) {
    return this.copies.saveTemplate(id, body);
  }

  @Get()
  list(@Query("guildId") guildId: string) {
    return this.events.list(guildId);
  }

  @Get("discord-sync-failures")
  discordSyncFailures(@Query("guildId") guildId: string) {
    return this.events.discordSyncFailures(guildId);
  }

  @Get(":id")
  get(@Param("id") id: string) {
    return this.events.get(id);
  }

  @Post()
  create(@Body() body: unknown) {
    return this.events.create(body);
  }

  @Patch(":id")
  async update(@Param("id") id: string, @Body() body: unknown) {
    const event = await this.events.update(id, body);
    if (event.messageId) {
      const actorDiscordId =
        body !== null &&
        typeof body === "object" &&
        "actorDiscordId" in body &&
        typeof (body as { actorDiscordId: unknown }).actorDiscordId === "string"
          ? (body as { actorDiscordId: string }).actorDiscordId
          : "system";
      try {
        await this.discordPosts.publishEventPost(id, actorDiscordId);
      } catch {
        // Discord sync is non-fatal; failure is recorded in the audit log
      }
    }
    return event;
  }

  @Patch(":id/event-type")
  updateEventType(@Param("id") id: string, @Body() body: unknown) {
    return this.events.updateEventType(id, body);
  }

  @Delete(":id")
  async cancel(
    @Param("id") id: string,
    @Body() body: { actorDiscordId?: string },
  ) {
    const actorDiscordId = body.actorDiscordId ?? "system";
    const event = await this.events.cancel(id, actorDiscordId);
    if (event.messageId) {
      try {
        await this.discordPosts.publishEventPost(id, actorDiscordId);
      } catch {
        // Discord sync is non-fatal; failure is recorded in the audit log
      }
    }
    return event;
  }

  @Post(":id/rsvps")
  rsvp(@Param("id") id: string, @Body() body: unknown) {
    return this.events.rsvp(id, body);
  }

  // P01: the calling Discord user's own signup panel. The bot asserts the
  // actor in x-artemis-actor-id; the internal token guard authenticates the bot
  // and the guild guard rejects events from another guild.
  @Get(":id/signup/me")
  mySignup(
    @Param("id") id: string,
    @Headers("x-artemis-actor-id") actorId: string | undefined,
  ) {
    return this.events.mySignupView(id, requireActor(actorId));
  }

  // P02: the calling user's own reminder choices (same actor rules as above).
  @Patch(":id/signup/me/notifications")
  updateMyNotifications(
    @Param("id") id: string,
    @Headers("x-artemis-actor-id") actorId: string | undefined,
    @Body() body: unknown,
  ) {
    return this.events.updateMyNotifications(id, requireActor(actorId), body);
  }

  @Patch(":id/rsvps/:discordUserId/guests")
  updateGuests(
    @Param("id") id: string,
    @Param("discordUserId") discordUserId: string,
    @Body() body: unknown,
  ) {
    return this.events.updateGuests(id, discordUserId, body);
  }

  @Delete(":id/rsvps/:discordUserId")
  cancelRsvp(
    @Param("id") id: string,
    @Param("discordUserId") discordUserId: string,
  ) {
    return this.events.cancelRsvp(id, discordUserId);
  }

  // Seat changes below refresh the public post; before the live test on
  // 2026-12-05 it kept showing the old table count and capacity.
  @Post(":id/tables")
  async createTable(@Param("id") id: string, @Body() body: unknown) {
    const table = await this.events.createTable(id, body);
    void this.discordPosts.refreshIfPosted(id);
    return table;
  }

  @Patch(":id/tables/:tableId")
  async updateTable(
    @Param("id") id: string,
    @Param("tableId") tableId: string,
    @Body() body: unknown,
  ) {
    const table = await this.events.updateTable(id, tableId, body);
    void this.discordPosts.refreshIfPosted(id);
    return table;
  }

  @Post(":id/assignments/run")
  async runAssignments(
    @Param("id") id: string,
    @Body() body: { actorDiscordId?: string } = {},
  ) {
    const result = await this.events.runAssignments(id, body.actorDiscordId ?? "system");
    void this.discordPosts.refreshIfPosted(id);
    return result;
  }

  // Lock final assignments. Converts projected → confirmed statuses.
  @Post(":id/assignments/lock")
  async lockAssignments(@Param("id") id: string, @Body() body: unknown) {
    const result = await this.events.lockAssignments(id, body);
    void this.discordPosts.refreshIfPosted(id);
    return result;
  }

  // Handle backup DM lifecycle: pull, release, or decline.
  @Post(":id/backup-dm/action")
  backupDmAction(@Param("id") id: string, @Body() body: unknown) {
    return this.events.handleBackupDmAction(id, body);
  }

  // Server-side eligibility check before showing signup options.
  @Post(":id/eligibility/check")
  checkEligibility(@Param("id") id: string, @Body() body: unknown) {
    return this.events.checkSignupEligibility(id, body);
  }

  // List eligibility rules for an event.
  @Get(":id/eligibility/rules")
  listEligibilityRules(@Param("id") id: string) {
    return this.events.listEligibilityRules(id);
  }

  // Upsert a role eligibility rule for an event.
  @Post(":id/eligibility/rules")
  upsertEligibilityRule(@Param("id") id: string, @Body() body: unknown) {
    return this.events.upsertEligibilityRule(id, body);
  }

  // List message jobs for an event (admin-visible scheduled message state).
  @Get(":id/message-jobs")
  listMessageJobs(@Param("id") id: string) {
    return this.messageJobs.listForEvent(id);
  }

  // Staff retry of one FAILED or SKIPPED delivery for this event (F02).
  @Post(":id/message-jobs/:jobId/retry")
  retryMessageJob(@Param("id") id: string, @Param("jobId") jobId: string) {
    return this.messageJobs.retryJob(id, jobId);
  }

  // Audit log for a specific event (ops/admin: who changed what, when).
  @Get(":id/audit-logs")
  auditLogs(@Param("id") id: string) {
    return this.events.auditLogs(id);
  }

  // ─── Event role ───────────────────────────────────────────────────────────

  // Retry Discord role creation after a failure (manual remediation, §12.7).
  @Post(":id/roles/retry")
  retryEventRole(@Param("id") id: string) {
    return this.discordRole.retryEventRole(id);
  }

  // ─── Discord reconciliation (F04, staff) ─────────────────────────────────

  // Post, thread, role and per-user membership sync state for one event.
  @Get(":id/discord/status")
  discordStatus(@Param("id") id: string) {
    return this.discordRole.eventDiscordStatus(id);
  }

  // Retry private thread creation; resets the automatic retry budget.
  @Post(":id/thread/retry")
  retryEventThread(@Param("id") id: string) {
    return this.discordRole.retryEventThread(id);
  }

  // Recompute who should have role/thread access and re-apply it for everyone.
  @Post(":id/discord/memberships/repair")
  repairMemberships(@Param("id") id: string) {
    return this.discordRole.repairEventMemberships(id);
  }

  // ─── Backup DM candidates ─────────────────────────────────────────────────

  @Get(":id/backup-dm/candidates")
  listBackupDmCandidates(@Param("id") id: string) {
    return this.events.listBackupDmCandidates(id);
  }

  // ─── Seating groups ───────────────────────────────────────────────────────

  // Create a seating group; creator is auto-added as ACCEPTED member.
  @Post(":id/seating-groups")
  createSeatingGroup(
    @Param("id") id: string,
    @Body() body: { userId: string; splitPolicy?: "DO_NOT_SPLIT" | "SPLIT_IF_NEEDED" | "ORGANIZER_DECIDES" },
  ) {
    return this.events.createSeatingGroup(id, body.userId, body.splitPolicy);
  }

  // Join a seating group by group ID.
  @Post(":id/seating-groups/:groupId/join")
  joinSeatingGroup(
    @Param("id") _id: string,
    @Param("groupId") groupId: string,
    @Body() body: { userId: string },
  ) {
    return this.events.joinSeatingGroup(groupId, body.userId);
  }

  // Leave a seating group (marks member DECLINED).
  @Post(":id/seating-groups/:groupId/leave")
  leaveSeatingGroup(
    @Param("id") _id: string,
    @Param("groupId") groupId: string,
    @Body() body: { userId: string },
  ) {
    return this.events.leaveSeatingGroup(groupId, body.userId);
  }

  // Update the split policy on a seating group (creator only).
  @Patch(":id/seating-groups/:groupId/policy")
  updateSeatingGroupPolicy(
    @Param("id") _id: string,
    @Param("groupId") groupId: string,
    @Body() body: { userId: string; splitPolicy: "DO_NOT_SPLIT" | "SPLIT_IF_NEEDED" | "ORGANIZER_DECIDES" },
  ) {
    return this.events.updateSeatingGroupPolicy(groupId, body.userId, body.splitPolicy);
  }

  // Get the caller's seating group for an event (null if not in one).
  @Get(":id/seating-groups/mine")
  getMySeatingGroup(
    @Param("id") id: string,
    @Query("userId") userId: string,
  ) {
    return this.events.getMySeatingGroup(id, userId);
  }

  // Admin: list all seating groups for an event.
  @Get(":id/seating-groups")
  listSeatingGroups(@Param("id") id: string) {
    return this.events.listSeatingGroups(id);
  }

  // ─── Signup preferences ───────────────────────────────────────────────────

  // Upsert a signup preference (avoid player, avoid DM, prefer DM, etc.).
  @Post(":id/preferences")
  upsertPreference(
    @Param("id") id: string,
    @Body() body: unknown & { userId?: string },
  ) {
    const userId =
      body !== null && typeof body === "object" && "userId" in body
        ? String((body as { userId: unknown }).userId)
        : "";
    return this.events.upsertPreference(id, userId, body);
  }

  // Delete a preference by ID (only the owning user may delete).
  @Delete(":id/preferences/:prefId")
  deletePreference(
    @Param("id") _id: string,
    @Param("prefId") prefId: string,
    @Body() body: { userId: string },
  ) {
    return this.events.deletePreference(prefId, body.userId);
  }

  // Return the caller's own preferences — no other users' data is exposed.
  @Get(":id/preferences/mine")
  listMyPreferences(
    @Param("id") id: string,
    @Query("userId") userId: string,
  ) {
    return this.events.listMyPreferences(id, userId);
  }

  // Admin: list all preferences for an event (includes sensitive avoid data).
  @Get(":id/preferences")
  listAllPreferences(@Param("id") id: string) {
    return this.events.listAllPreferences(id);
  }

  @Post(":id/publish")
  async publishEvent(
    @Param("id") id: string,
    @Body() body: { actorDiscordId?: string } = {},
  ) {
    const actorDiscordId = body.actorDiscordId ?? "system";
    // P05: a draft is made live (jobs, role, thread) before its first post.
    await this.events.publishDraft(id, actorDiscordId);
    return this.discordPosts.publishEventPost(id, actorDiscordId);
  }

  @Post(":id/attendance")
  confirmAttendance(@Param("id") id: string, @Body() body: unknown) {
    return this.events.confirmAttendance(id, body);
  }
}

function requireActor(actorId: string | undefined): string {
  if (!actorId || !/^\d{5,25}$/.test(actorId)) {
    throw new BadRequestException("x-artemis-actor-id header with a Discord user id is required");
  }
  return actorId;
}

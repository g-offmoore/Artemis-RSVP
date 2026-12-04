import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from "@nestjs/common";
import { CalendarFeedGuildScopeGuard } from "../common/guild-scope.guard.js";
import { Public } from "../common/public.decorator.js";
import { CalendarFeedsService } from "./calendar-feeds.service.js";

// P04 feed management. These routes keep the internal API token and the
// guild guard; only the .ics route below is public.
@Controller("api/v1/calendar-feeds")
@UseGuards(CalendarFeedGuildScopeGuard)
export class CalendarFeedsController {
  constructor(private readonly feeds: CalendarFeedsService) {}

  @Get()
  list(@Query("guildId") guildId: string | undefined) {
    return this.feeds.listFeeds(requireGuild(guildId));
  }

  @Post()
  create(@Body() body: unknown, @Headers("x-artemis-guild-id") guildId: string | undefined) {
    return this.feeds.createFeed(body, guildId);
  }

  // Static routes are matched before ":id", so these are not read as ids.
  @Get("personal")
  personalStatus(@Query("guildId") guildId: string | undefined, @Headers("x-artemis-actor-id") actor: string | undefined) {
    return this.feeds.personalStatus(requireGuild(guildId), requireActor(actor));
  }

  @Post("personal")
  createPersonal(
    @Body() body: { guildId?: unknown } | undefined,
    @Headers("x-artemis-actor-id") actor: string | undefined,
  ) {
    const guildId = typeof body?.guildId === "string" ? body.guildId : undefined;
    return this.feeds.createPersonal(requireGuild(guildId), requireActor(actor));
  }

  @Delete("personal")
  revokePersonal(@Query("guildId") guildId: string | undefined, @Headers("x-artemis-actor-id") actor: string | undefined) {
    return this.feeds.revokePersonal(requireGuild(guildId), requireActor(actor));
  }

  @Post("personal/revoke-all")
  revokeAllPersonal(@Body() body: { guildId?: unknown } | undefined) {
    const guildId = typeof body?.guildId === "string" ? body.guildId : undefined;
    return this.feeds.revokeAllPersonal(requireGuild(guildId));
  }

  @Delete(":id")
  revoke(@Param("id") id: string, @Headers("x-artemis-guild-id") guildId: string | undefined) {
    return this.feeds.revokeFeed(id, requireGuild(guildId));
  }
}

// The subscription URL itself. @Public() skips the internal token and guild
// header; the capability token in the path is the authorization instead, and
// it only ever opens the one feed it was made for.
@Controller("api/v1/calendar")
@Public()
export class CalendarPublicController {
  constructor(private readonly feeds: CalendarFeedsService) {}

  @Get(":file")
  @Header("x-robots-tag", "noindex")
  @Header("referrer-policy", "no-referrer")
  async feed(@Param("file") file: string, @Res({ passthrough: true }) reply: HeaderReply) {
    const body = await this.feeds.renderFeed(file);
    // Set only once the feed exists: a 404 is sent by the error filter as
    // JSON, which Fastify refuses to send under a text/calendar type.
    reply.header("content-type", "text/calendar; charset=utf-8");
    reply.header("cache-control", "private, max-age=300");
    return body;
  }
}

type HeaderReply = { header(name: string, value: string): unknown };

function requireGuild(guildId: string | undefined): string {
  if (!guildId) throw new BadRequestException("guildId is required");
  return guildId;
}

function requireActor(actorId: string | undefined): string {
  if (!actorId || !/^\d{5,25}$/.test(actorId)) {
    throw new BadRequestException("x-artemis-actor-id header with a Discord user id is required");
  }
  return actorId;
}

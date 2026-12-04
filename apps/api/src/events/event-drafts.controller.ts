import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Headers,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import { EventDraftGuildScopeGuard } from "../common/guild-scope.guard.js";
import { EventDraftsService } from "./event-drafts.service.js";

// P03 preview/confirm. The bot asserts the acting Discord user in
// x-artemis-actor-id; the guild guard checks the draft's guild.
@Controller("api/v1/event-drafts")
@UseGuards(EventDraftGuildScopeGuard)
export class EventDraftsController {
  constructor(private readonly drafts: EventDraftsService) {}

  @Post()
  create(@Body() body: unknown, @Headers("x-artemis-guild-id") guildId: string | undefined) {
    return this.drafts.create(body, guildId);
  }

  @Post(":id/confirm")
  confirm(@Param("id") id: string, @Headers("x-artemis-actor-id") actorId: string | undefined) {
    return this.drafts.confirm(id, requireActor(actorId));
  }

  @Delete(":id")
  discard(@Param("id") id: string, @Headers("x-artemis-actor-id") actorId: string | undefined) {
    return this.drafts.discard(id, requireActor(actorId));
  }
}

function requireActor(actorId: string | undefined): string {
  if (!actorId || !/^\d{5,25}$/.test(actorId)) {
    throw new BadRequestException("x-artemis-actor-id header with a Discord user id is required");
  }
  return actorId;
}

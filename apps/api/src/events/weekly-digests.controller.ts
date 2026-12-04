import { Body, Controller, Delete, Get, Param, Post, Query, UseGuards } from "@nestjs/common";
import { WeeklyDigestGuildScopeGuard } from "../common/guild-scope.guard.js";
import { WeeklyDigestService } from "./weekly-digest.service.js";

// P07: staff configure pinned weekly digests. The guard checks the body or
// query guildId for list/create and the digest's own guild for :id routes.
@Controller("api/v1/weekly-digests")
@UseGuards(WeeklyDigestGuildScopeGuard)
export class WeeklyDigestsController {
  constructor(private readonly digests: WeeklyDigestService) {}

  @Get()
  list(@Query("guildId") guildId: string) {
    return this.digests.list(guildId);
  }

  @Post()
  create(@Body() body: unknown) {
    return this.digests.create(body);
  }

  @Post(":id/refresh")
  refresh(@Param("id") id: string) {
    return this.digests.refreshNow(id);
  }

  @Delete(":id")
  remove(@Param("id") id: string) {
    return this.digests.remove(id);
  }
}

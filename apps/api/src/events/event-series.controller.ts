import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { EventSeriesGuildScopeGuard } from "../common/guild-scope.guard.js";
import { EventSeriesService } from "./event-series.service.js";

@Controller("api/v1/series")
@UseGuards(EventSeriesGuildScopeGuard)
export class EventSeriesController {
  constructor(private readonly series: EventSeriesService) {}

  @Post()
  create(@Body() body: unknown) {
    return this.series.create(body);
  }

  // Q02: preview a recurrence spec (guildId in the body is scope-checked).
  @Post("recurrence-preview")
  preview(@Body() body: unknown) {
    return this.series.previewSpec(body);
  }

  @Get()
  list(@Query("guildId") guildId: string) {
    return this.series.list(guildId);
  }

  @Get(":id")
  get(@Param("id") id: string) {
    return this.series.get(id);
  }

  @Post(":id/generate")
  generate(@Param("id") id: string, @Body() body: unknown) {
    return this.series.generate(id, body);
  }

  // Q02: next slots Generate would create; read-only.
  @Get(":id/upcoming-slots")
  upcomingSlots(@Param("id") id: string, @Query("count") count?: string) {
    return this.series.upcomingSlots(id, count ? Number(count) : undefined);
  }

  // Q02: edit schedule/template for new occurrences, or this and following.
  @Patch(":id/schedule")
  updateSchedule(@Param("id") id: string, @Body() body: unknown) {
    return this.series.updateSchedule(id, body);
  }

  @Patch(":id/event-type")
  updateEventType(@Param("id") id: string, @Body() body: unknown) {
    return this.series.updateEventType(id, body);
  }
}

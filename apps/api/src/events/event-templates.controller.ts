import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { EventTemplateGuildScopeGuard } from "../common/guild-scope.guard.js";
import { EventCopiesService } from "./event-copies.service.js";

// P05: reusable event templates. The guild guard checks a template's own
// guild for :id routes and the guildId query for the list.
@Controller("api/v1/event-templates")
@UseGuards(EventTemplateGuildScopeGuard)
export class EventTemplatesController {
  constructor(private readonly copies: EventCopiesService) {}

  @Get()
  list(@Query("guildId") guildId: string) {
    return this.copies.listTemplates(guildId);
  }

  @Get(":id")
  get(@Param("id") id: string) {
    return this.copies.getTemplate(id);
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body() body: unknown) {
    return this.copies.updateTemplate(id, body);
  }

  @Delete(":id")
  remove(@Param("id") id: string) {
    return this.copies.deleteTemplate(id);
  }

  // Creates a draft event from the template.
  @Post(":id/events")
  createEvent(@Param("id") id: string, @Body() body: unknown) {
    return this.copies.createFromTemplate(id, body);
  }
}

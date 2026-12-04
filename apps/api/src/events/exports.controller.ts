import { Controller, Get, Query, Res, UseGuards } from "@nestjs/common";
import { GuildScopeGuard } from "../common/guild-scope.guard.js";
import { ExportsService } from "./exports.service.js";

type HeaderReply = { header(name: string, value: string): unknown };

// Q06: CSV exports. The guard checks the guildId query against the caller's
// guild header; the service limits every scope to that guild.
@Controller("api/v1/exports")
@UseGuards(GuildScopeGuard)
export class ExportsController {
  constructor(private readonly exports: ExportsService) {}

  @Get()
  async csv(@Query() query: Record<string, string>, @Res({ passthrough: true }) reply: HeaderReply) {
    const result = await this.exports.export(query);
    reply.header("content-type", "text/csv; charset=utf-8");
    reply.header("content-disposition", `attachment; filename="${result.filename}"`);
    reply.header("cache-control", "no-store");
    reply.header("x-artemis-export-rows", String(result.rows));
    reply.header("x-artemis-export-truncated", String(result.truncated));
    return result.csv;
  }
}

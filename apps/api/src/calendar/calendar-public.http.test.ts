import "reflect-metadata";
import { Module, NotFoundException } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, NestFastifyApplication } from "@nestjs/platform-fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AllExceptionsFilter } from "../common/all-exceptions.filter.js";
import { AlertService } from "../common/alert.service.js";
import { CalendarPublicController } from "./calendar-feeds.controller.js";
import { CalendarFeedsService } from "./calendar-feeds.service.js";

// Sends real HTTP requests through Fastify and the global error filter, which
// is where an unknown feed once turned into a 500.
const renderFeed = vi.fn();
const sendOpsAlert = vi.fn().mockResolvedValue(undefined);

@Module({
  controllers: [CalendarPublicController],
  providers: [
    { provide: CalendarFeedsService, useValue: { renderFeed } },
    { provide: AlertService, useValue: { sendOpsAlert } },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
class TestModule {}

describe("public calendar route over HTTP (P04)", () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await NestFactory.create<NestFastifyApplication>(TestModule, new FastifyAdapter({ logger: false }), {
      logger: false,
    });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("serves a feed as text/calendar", async () => {
    renderFeed.mockResolvedValueOnce("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n");
    const res = await app.inject({ method: "GET", url: "/api/v1/calendar/abc.ics" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("text/calendar; charset=utf-8");
    expect(res.headers["cache-control"]).toBe("private, max-age=300");
    expect(res.body).toContain("BEGIN:VCALENDAR");
  });

  it("answers an unknown or revoked link with a plain 404, not a 500", async () => {
    renderFeed.mockRejectedValueOnce(new NotFoundException("Calendar not found"));
    const res = await app.inject({ method: "GET", url: "/api/v1/calendar/abc.ics" });
    expect(res.statusCode).toBe(404);
    expect(res.headers["content-type"]).toContain("application/json");
    expect(sendOpsAlert).not.toHaveBeenCalled();
  });
});

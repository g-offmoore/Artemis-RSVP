import { Module } from "@nestjs/common";
import { AlertModule } from "../common/alert.module.js";
import { MetricsModule } from "../metrics/metrics.module.js";
import { PrismaModule } from "../prisma/prisma.module.js";
import { JobsModule } from "../jobs/jobs.module.js";
import { DiscordEventPostService } from "./discord-event-post.service.js";
import { DiscordRoleService } from "./discord-role.service.js";
import { EventDraftsController } from "./event-drafts.controller.js";
import { EventDraftsService } from "./event-drafts.service.js";
import { EventCopiesService } from "./event-copies.service.js";
import { EventTemplatesController } from "./event-templates.controller.js";
import { ExportsController } from "./exports.controller.js";
import { ExportsService } from "./exports.service.js";
import { ScheduledPublishService } from "./scheduled-publish.service.js";
import { NativeEventsService } from "./native-events.service.js";
import { WaitlistOffersService } from "./waitlist-offers.service.js";
import { WaitlistOffersController } from "./waitlist-offers.controller.js";
import { WeeklyDigestService } from "./weekly-digest.service.js";
import { WeeklyDigestsController } from "./weekly-digests.controller.js";
import { EventSeriesController } from "./event-series.controller.js";
import { EventSeriesService } from "./event-series.service.js";
import { EventsController } from "./events.controller.js";
import { EventsService } from "./events.service.js";
import { MessageJobsService } from "./message-jobs.service.js";
import { MessageJobWorkerService } from "./message-job-worker.service.js";

@Module({
  imports: [PrismaModule, MetricsModule, AlertModule, JobsModule],
  controllers: [EventsController, EventSeriesController, EventDraftsController, EventTemplatesController, WeeklyDigestsController, ExportsController, WaitlistOffersController],
  providers: [
    EventsService,
    DiscordEventPostService,
    DiscordRoleService,
    MessageJobsService,
    MessageJobWorkerService,
    EventSeriesService,
    EventDraftsService,
    EventCopiesService,
    ExportsService,
    ScheduledPublishService,
    NativeEventsService,
    WaitlistOffersService,
    WeeklyDigestService,
  ],
  exports: [EventsService, DiscordEventPostService, DiscordRoleService, MessageJobsService, EventSeriesService],
})
export class EventsModule {}

import { Module } from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { AlertModule } from "./common/alert.module.js";
import { AllExceptionsFilter } from "./common/all-exceptions.filter.js";
import { ApiTokenGuard } from "./common/api-token.guard.js";
import { ZodExceptionFilter } from "./common/zod-exception.filter.js";
import { AmbassadorsModule } from "./ambassadors/ambassadors.module.js";
import { CalendarModule } from "./calendar/calendar.module.js";
import { CampaignsModule } from "./campaigns/campaigns.module.js";
import { EventsModule } from "./events/events.module.js";
import { GuildSettingsModule } from "./guild-settings/guild-settings.module.js";
import { HealthController } from "./health/health.controller.js";
import { JobsModule } from "./jobs/jobs.module.js";
import { MetricsModule } from "./metrics/metrics.module.js";
import { PrismaModule } from "./prisma/prisma.module.js";

@Module({
  imports: [PrismaModule, MetricsModule, AlertModule, JobsModule, EventsModule, GuildSettingsModule, AmbassadorsModule, CampaignsModule, CalendarModule],
  controllers: [HealthController],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ApiTokenGuard,
    },
    {
      provide: APP_FILTER,
      useClass: AllExceptionsFilter,
    },
    {
      provide: APP_FILTER,
      useClass: ZodExceptionFilter,
    },
  ],
})
export class AppModule {}

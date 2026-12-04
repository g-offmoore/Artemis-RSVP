import { Module } from "@nestjs/common";
import { PrismaModule } from "../prisma/prisma.module.js";
import { CalendarFeedsController, CalendarPublicController } from "./calendar-feeds.controller.js";
import { CalendarFeedsService } from "./calendar-feeds.service.js";

@Module({
  imports: [PrismaModule],
  controllers: [CalendarFeedsController, CalendarPublicController],
  providers: [CalendarFeedsService],
})
export class CalendarModule {}

import { Body, Controller, Get, Param, Post, UseGuards } from "@nestjs/common";
import { EventGuildScopeGuard, WaitlistOfferGuildScopeGuard } from "../common/guild-scope.guard.js";
import { WaitlistOffersService } from "./waitlist-offers.service.js";

// Q03: claim or decline an offered seat (bot, from the offer DM), and the
// staff list of offers for an event.
@Controller("api/v1")
export class WaitlistOffersController {
  constructor(private readonly offers: WaitlistOffersService) {}

  @Post("waitlist-offers/:id/claim")
  @UseGuards(WaitlistOfferGuildScopeGuard)
  claim(@Param("id") id: string, @Body() body: unknown) {
    return this.offers.claim(id, body);
  }

  @Post("waitlist-offers/:id/decline")
  @UseGuards(WaitlistOfferGuildScopeGuard)
  decline(@Param("id") id: string, @Body() body: unknown) {
    return this.offers.decline(id, body);
  }

  @Get("events/:id/waitlist-offers")
  @UseGuards(EventGuildScopeGuard)
  list(@Param("id") id: string) {
    return this.offers.list(id);
  }
}

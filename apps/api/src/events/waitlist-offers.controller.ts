import { Body, Controller, Get, Param, Post, UseGuards } from "@nestjs/common";
import { EventGuildScopeGuard, WaitlistOfferGuildScopeGuard } from "../common/guild-scope.guard.js";
import { DiscordEventPostService } from "./discord-event-post.service.js";
import { WaitlistOffersService } from "./waitlist-offers.service.js";

// Q03: claim or decline an offered seat (bot, from the offer DM), and the
// staff list of offers for an event.
@Controller("api/v1")
export class WaitlistOffersController {
  constructor(
    private readonly offers: WaitlistOffersService,
    private readonly posts: DiscordEventPostService,
  ) {}

  @Post("waitlist-offers/:id/claim")
  @UseGuards(WaitlistOfferGuildScopeGuard)
  async claim(@Param("id") id: string, @Body() body: unknown) {
    const outcome = await this.offers.claim(id, body);
    // A claim seats people, so the post's seat count changes.
    if (outcome.status === "CLAIMED") {
      const eventId = await this.offers.eventIdFor(id);
      if (eventId) void this.posts.refreshIfPosted(eventId);
    }
    return outcome;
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

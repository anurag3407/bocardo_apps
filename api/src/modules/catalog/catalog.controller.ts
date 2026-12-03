import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import type { AuthUser } from '../../common/auth/auth-user';
import { MaybeUser, OptionalAuth, Public } from '../../common/auth/decorators';
import { RateLimit } from '../../common/rate-limit/rate-limit.guard';
import {
  HomeFeedDto,
  HomeFeedQueryDto,
  NearbyQueryDto,
  RestaurantDetailDto,
  RestaurantDetailQueryDto,
  RestaurantListDto,
  SearchQueryDto,
  SearchResultDto,
} from './catalog.dto';
import { CatalogService } from './catalog.service';
import { HomeFeedService } from './home-feed.service';

@ApiTags('catalog')
@Controller()
export class CatalogController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly home: HomeFeedService,
  ) {}

  /** Recommendation rows for the home screen; personalised when the caller is signed in. */
  @Public()
  @OptionalAuth()
  @Get('home-feed')
  @RateLimit(60, 60)
  @ZodResponse({ type: HomeFeedDto })
  homeFeed(@Query() q: HomeFeedQueryDto, @MaybeUser() user?: AuthUser) {
    return this.home.feed(q.lat, q.lng, user?.id, q.vegMode);
  }

  @Public()
  @Get('restaurants')
  @ZodResponse({ type: RestaurantListDto })
  nearby(@Query() q: NearbyQueryDto) {
    return this.catalog.nearby(q);
  }

  @Public()
  @Get('restaurants/:id')
  @ZodResponse({ type: RestaurantDetailDto })
  detail(@Param('id', ParseUUIDPipe) id: string, @Query() q: RestaurantDetailQueryDto) {
    return this.catalog.detail(id, q.lat, q.lng);
  }

  @Public()
  @Get('search')
  @RateLimit(60, 60)
  @ZodResponse({ type: SearchResultDto })
  search(@Query() q: SearchQueryDto) {
    return this.catalog.search(q);
  }
}

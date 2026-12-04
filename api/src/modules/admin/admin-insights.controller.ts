import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import type { AuthUser } from '../../common/auth/auth-user';
import { Can, CurrentUser, Roles } from '../../common/auth/decorators';
import {
  AccessMatrixDto,
  AnalyticsDto,
  AnalyticsQueryDto,
  ApprovalsDto,
  ApprovalsQueryDto,
} from './admin.dto';
import { AdminInsightsService } from './admin-insights.service';
import { AdminAnalyticsService } from './admin-analytics.service';
import { CustomerAnalyticsDto, OpsAnalyticsDto, PartnerAnalyticsDto } from './admin-analytics.dto';

@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin')
export class AdminInsightsController {
  constructor(
    private readonly insights: AdminInsightsService,
    private readonly deep: AdminAnalyticsService,
  ) {}

  /** The caller's permissions plus the full role → permission matrix the console renders. */
  @Can('dashboard.view')
  @Get('access')
  @ZodResponse({ type: AccessMatrixDto })
  access(@CurrentUser() user: AuthUser) {
    return this.insights.access(user);
  }

  /** One queue for everything waiting on a human: partner applications first, oldest first. */
  @Can('approvals.view')
  @Get('approvals')
  @ZodResponse({ type: ApprovalsDto })
  approvals(@Query() q: ApprovalsQueryDto) {
    return this.insights.approvals(q);
  }

  @Can('analytics.view')
  @Get('analytics')
  @ZodResponse({ type: AnalyticsDto })
  analytics(@Query() q: AnalyticsQueryDto) {
    return this.insights.analytics(q);
  }

  /** Speed and reliability: stage times, SLA, dispatch, zones and where orders are lost. */
  @Can('analytics.view')
  @Get('analytics/operations')
  @ZodResponse({ type: OpsAnalyticsDto })
  analyticsOperations(@Query() q: AnalyticsQueryDto) {
    return this.deep.operations(q);
  }

  /** Restaurant and rider scorecards with flags, supply and ratings. */
  @Can('analytics.view')
  @Get('analytics/partners')
  @ZodResponse({ type: PartnerAnalyticsDto })
  analyticsPartners(@Query() q: AnalyticsQueryDto) {
    return this.deep.partners(q);
  }

  /** Retention cohorts, frequency, lifetime value, sign-up conversion and coupon ROI. */
  @Can('analytics.view')
  @Get('analytics/customers')
  @ZodResponse({ type: CustomerAnalyticsDto })
  analyticsCustomers(@Query() q: AnalyticsQueryDto) {
    return this.deep.customers(q);
  }
}

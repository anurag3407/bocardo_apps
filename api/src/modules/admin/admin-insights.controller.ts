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

@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin')
export class AdminInsightsController {
  constructor(private readonly insights: AdminInsightsService) {}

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
}

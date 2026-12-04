import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import type { AuthUser } from '../../common/auth/auth-user';
import { Can, CurrentUser, Roles } from '../../common/auth/decorators';
import { RateLimit } from '../../common/rate-limit/rate-limit.guard';
import {
  AppErrorsDto,
  AppErrorsQueryDto,
  DataRowsDto,
  DataRowsQueryDto,
  DataTableListDto,
  ProductAnalyticsDto,
  ProductAnalyticsQueryDto,
} from './admin-data.dto';
import { AdminDataService } from './admin-data.service';
import { AdminTelemetryService } from './admin-telemetry.service';

@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin')
export class AdminDataController {
  constructor(
    private readonly data: AdminDataService,
    private readonly telemetry: AdminTelemetryService,
  ) {}

  /** Every table in the database, with columns and approximate size. */
  @Can('data.view')
  @Get('data/tables')
  @ZodResponse({ type: DataTableListDto })
  tables() {
    return this.data.tables();
  }

  /** Read-only rows of one table: search, filter, sort, paginate. */
  @Can('data.view')
  @Get('data/tables/:table/rows')
  @ZodResponse({ type: DataRowsDto })
  rows(@Param('table') table: string, @Query() q: DataRowsQueryDto, @CurrentUser() user: AuthUser) {
    return this.data.rows(table, q, user);
  }

  /** Up to 10,000 rows for CSV download (audited). */
  @Can('data.export')
  @Get('data/tables/:table/export')
  @RateLimit(20, 3600)
  @ZodResponse({ type: DataRowsDto })
  export(
    @Param('table') table: string,
    @Query() q: DataRowsQueryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.data.rows(table, q, user, true);
  }

  /** Usage from PostHog: active users, top events and screens, purchase funnel, consent rates. */
  @Can('analytics.view')
  @Get('product-analytics')
  @ZodResponse({ type: ProductAnalyticsDto })
  productAnalytics(@Query() q: ProductAnalyticsQueryDto) {
    return this.telemetry.productAnalytics(q);
  }

  /** App health from Sentry: open issues and crash-free sessions per app. */
  @Can('errors.view')
  @Get('app-errors')
  @ZodResponse({ type: AppErrorsDto })
  appErrors(@Query() q: AppErrorsQueryDto) {
    return this.telemetry.appErrors(q);
  }
}

import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { createZodDto, ZodResponse } from 'nestjs-zod';
import { z } from 'zod';
import type { AuthUser } from '../../common/auth/auth-user';
import { Can, CurrentUser, Roles } from '../../common/auth/decorators';
import { LedgerService } from '../finance/ledger.service';
import {
  AdminAccountListDto,
  AdminRestaurantDto,
  AdminRestaurantPageDto,
  AdminRestaurantsQueryDto,
  AdminRiderDto,
  AdminRiderPageDto,
  AdminRidersQueryDto,
  AdminUserPageDto,
  AdminUsersQueryDto,
  BlockUserDto,
  CashDepositDto,
  GrantAdminDto,
  InviteAdminDto,
  InviteAdminResultDto,
  RestaurantDocumentsDto,
  RestaurantStatusDto,
  RestaurantTermsDto,
  RiderDocumentsDto,
  RiderKycDto,
} from './admin.dto';
import { AdminAccountsService } from './admin-accounts.service';

class GrantAdminResultDto extends createZodDto(
  z.object({ userId: z.string(), adminRole: z.string().nullable() }),
) {}

@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin')
export class AdminAccountsController {
  constructor(
    private readonly accounts: AdminAccountsService,
    private readonly ledger: LedgerService,
  ) {}

  @Can('restaurants.view')
  @Get('restaurants')
  @ZodResponse({ type: AdminRestaurantPageDto })
  restaurants(@Query() q: AdminRestaurantsQueryDto) {
    return this.accounts.restaurants(q);
  }

  @Can('restaurants.view')
  @Get('restaurants/:id')
  @ZodResponse({ type: AdminRestaurantDto })
  restaurant(@Param('id', ParseUUIDPipe) id: string) {
    return this.accounts.restaurant(id);
  }

  @Can('restaurants.review')
  @Get('restaurants/:id/documents')
  @ZodResponse({ type: RestaurantDocumentsDto })
  restaurantDocuments(@Param('id', ParseUUIDPipe) id: string) {
    return this.accounts.getRestaurantDocuments(id);
  }

  @Can('restaurants.review')
  @Post('restaurants/:id/status')
  @ZodResponse({ type: AdminRestaurantDto, status: 200 })
  setRestaurantStatus(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RestaurantStatusDto,
  ) {
    return this.accounts.setRestaurantStatus(id, user.id, body);
  }

  @Can('restaurants.terms')
  @Patch('restaurants/:id/terms')
  @ZodResponse({ type: AdminRestaurantDto })
  setRestaurantTerms(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RestaurantTermsDto,
  ) {
    return this.accounts.setRestaurantTerms(id, user.id, body);
  }

  @Can('riders.view')
  @Get('riders')
  @ZodResponse({ type: AdminRiderPageDto })
  riders(@Query() q: AdminRidersQueryDto) {
    return this.accounts.riders(q);
  }

  @Can('riders.view')
  @Get('riders/:id')
  @ZodResponse({ type: AdminRiderDto })
  rider(@Param('id', ParseUUIDPipe) id: string) {
    return this.accounts.rider(id);
  }

  @Can('riders.review')
  @Get('riders/:id/documents')
  @ZodResponse({ type: RiderDocumentsDto })
  riderDocuments(@Param('id', ParseUUIDPipe) id: string) {
    return this.accounts.getRiderDocuments(id);
  }

  @Can('riders.review')
  @Post('riders/:id/kyc')
  @ZodResponse({ type: AdminRiderDto, status: 200 })
  setRiderKyc(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RiderKycDto,
  ) {
    return this.accounts.setRiderKyc(id, user.id, body);
  }

  @Can('riders.cash')
  @Post('riders/:id/cash-deposit')
  @ZodResponse({ type: AdminRiderDto, status: 200 })
  async cashDeposit(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CashDepositDto,
  ) {
    await this.ledger.recordCashDeposit(id, body.amountPaise, user.id);
    return this.accounts.rider(id);
  }

  @Can('customers.view')
  @Get('users')
  @ZodResponse({ type: AdminUserPageDto })
  users(@Query() q: AdminUsersQueryDto) {
    return this.accounts.users(q);
  }

  @Can('customers.block')
  @Post('users/:id/block')
  @HttpCode(204)
  async block(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: BlockUserDto,
  ) {
    await this.accounts.setBlocked(id, user.id, body.blocked, body.reason);
  }

  @Can('admins.manage')
  @Get('admins')
  @ZodResponse({ type: AdminAccountListDto })
  admins() {
    return this.accounts.listAdmins();
  }

  @Can('admins.manage')
  @Post('admins/invite')
  @ZodResponse({ type: InviteAdminResultDto, status: 200 })
  inviteAdmin(@CurrentUser() user: AuthUser, @Body() body: InviteAdminDto) {
    return this.accounts.inviteAdmin(user.id, body);
  }

  @Can('admins.manage')
  @Post('admins')
  @ZodResponse({ type: GrantAdminResultDto, status: 200 })
  grantAdmin(@CurrentUser() user: AuthUser, @Body() body: GrantAdminDto) {
    return this.accounts.grantAdmin(user.id, body);
  }
}

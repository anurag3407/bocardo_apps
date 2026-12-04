import { Body, Controller, Get, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { ZodResponse } from 'nestjs-zod';
import type { AuthUser } from '../../common/auth/auth-user';
import { MaybeUser, OptionalAuth, Public } from '../../common/auth/decorators';
import { RateLimit } from '../../common/rate-limit/rate-limit.guard';
import { ConsentStateDto, RecordConsentDto } from './consent.dto';
import { ConsentService } from './consent.service';

@ApiTags('consent')
@ApiBearerAuth()
@Controller('consent')
export class ConsentController {
  constructor(private readonly consent: ConsentService) {}

  /** The current policy version and, when signed in, the caller's last answer. */
  @Get()
  @Public()
  @OptionalAuth()
  @ZodResponse({ type: ConsentStateDto })
  state(@MaybeUser() user: AuthUser | undefined) {
    return this.consent.state(user?.id);
  }

  /** Records a consent answer (works before sign-in; linked to the account when signed in). */
  @Post()
  @Public()
  @OptionalAuth()
  @RateLimit(30, 3600)
  @ZodResponse({ type: ConsentStateDto, status: 201 })
  record(
    @MaybeUser() user: AuthUser | undefined,
    @Body() body: RecordConsentDto,
    @Req() req: FastifyRequest,
  ) {
    return this.consent.record(user?.id, body, req.ip);
  }
}

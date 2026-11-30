import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import { createZodDto, ZodResponse } from 'nestjs-zod';
import { z } from 'zod';
import type { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Public } from '../../common/auth/decorators';
import type { AppRequest } from '../../common/http/request-context';
import { CallsService } from './calls.service';

class StartCallDto extends createZodDto(
  z.object({ target: z.enum(['customer', 'rider', 'restaurant']) }),
) {}
class CallResultDto extends createZodDto(
  z.object({
    mode: z.enum(['callback', 'direct']),
    dial: z.string().nullable(),
    message: z.string(),
  }),
) {}

@ApiTags('calls')
@Controller()
export class CallsController {
  constructor(private readonly calls: CallsService) {}

  /** Used by all three apps: the platform rings the caller and bridges to the other party. */
  @ApiBearerAuth()
  @Post('orders/:id/calls')
  @ZodResponse({ type: CallResultDto, status: 200 })
  start(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: StartCallDto,
  ) {
    return this.calls.connect(user.id, id, body.target);
  }

  @Public()
  @ApiExcludeEndpoint()
  @Post('webhooks/telephony/:provider')
  @HttpCode(204)
  async status(
    @Param('provider') provider: string,
    @Query('token') token: string | undefined,
    @Query('ref') ref: string | undefined,
    @Req() request: AppRequest,
  ) {
    await this.calls.recordStatus(provider, token, formBody(request), ref);
  }

  /** Exotel's default status callback is a GET with query parameters. */
  @Public()
  @ApiExcludeEndpoint()
  @Get('webhooks/telephony/:provider')
  @HttpCode(204)
  async statusGet(
    @Param('provider') provider: string,
    @Query('token') token: string | undefined,
    @Query('ref') ref: string | undefined,
    @Req() request: AppRequest,
  ) {
    await this.calls.recordStatus(
      provider,
      token,
      Object.fromEntries(
        Object.entries(request.query as Record<string, unknown>).map(([k, v]) => [
          k,
          String(v ?? ''),
        ]),
      ),
      ref,
    );
  }
}

/**
 * Twilio/Exotel post `application/x-www-form-urlencoded`, for which Fastify has
 * no parser. rawBody is enabled globally, so decode it here.
 */
function formBody(request: AppRequest): Record<string, string> {
  const raw = request.rawBody?.toString('utf8') ?? '';
  if (raw) {
    try {
      return Object.fromEntries(new URLSearchParams(raw)) as Record<string, string>;
    } catch {
      // fall through to query parameters
    }
  }
  if (request.body && typeof request.body === 'object')
    return request.body as Record<string, string>;
  return Object.fromEntries(
    Object.entries(request.query as Record<string, unknown>).map(([k, v]) => [k, String(v ?? '')]),
  );
}

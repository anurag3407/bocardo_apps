import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { createZodDto, ZodResponse } from 'nestjs-zod';
import { z } from 'zod';
import type { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser } from '../../common/auth/decorators';
import { RateLimit } from '../../common/rate-limit/rate-limit.guard';
import { VoipService } from './voip.service';

const PartySchema = z.enum(['customer', 'rider', 'restaurant']);

export const VoipCallSchema = z
  .object({
    callId: z.string(),
    orderId: z.string(),
    orderShortCode: z.string(),
    direction: z.enum(['outgoing', 'incoming']),
    state: z.enum(['ringing', 'active', 'completed', 'declined', 'missed', 'cancelled', 'failed']),
    peer: z.object({ role: PartySchema, name: z.string() }),
    iceServers: z.array(
      z.object({
        urls: z.array(z.string()),
        username: z.string().optional(),
        credential: z.string().optional(),
      }),
    ),
    offer: z.string().nullable(),
    answer: z.string().nullable(),
    createdAt: z.string(),
    answeredAt: z.string().nullable(),
    ringTimeoutS: z.number().int(),
    maxDurationS: z.number().int(),
  })
  .meta({ id: 'VoipCall' });

class VoipCallDto extends createZodDto(VoipCallSchema.clone()) {}
class VoipCallListDto extends createZodDto(z.array(VoipCallSchema)) {}
class StartVoipCallDto extends createZodDto(z.object({ target: PartySchema })) {}
class SdpDto extends createZodDto(z.object({ sdp: z.string().min(10).max(20_000) })) {}
class EndCallDto extends createZodDto(
  z.object({ reason: z.enum(['hangup', 'timeout', 'failed']).optional() }),
) {}

/** In-app (VoIP) calling: masked, provider-free, used by all three apps. */
@ApiTags('calls')
@ApiBearerAuth()
@Controller()
export class VoipController {
  constructor(private readonly voip: VoipService) {}

  @Post('orders/:id/voip-calls')
  @RateLimit(10, 60)
  @ZodResponse({ type: VoipCallDto, status: 200 })
  start(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: StartVoipCallDto,
  ) {
    return this.voip.start(user.id, id, body.target);
  }

  @Get('calls/incoming')
  @ZodResponse({ type: VoipCallListDto })
  incoming(@CurrentUser() user: AuthUser) {
    return this.voip.incoming(user.id);
  }

  @Get('calls/:id')
  @ZodResponse({ type: VoipCallDto })
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.voip.get(user.id, id);
  }

  @Post('calls/:id/offer')
  @HttpCode(204)
  async offer(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SdpDto,
  ) {
    await this.voip.offer(user.id, id, body.sdp);
  }

  @Post('calls/:id/answer')
  @ZodResponse({ type: VoipCallDto, status: 200 })
  answer(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SdpDto,
  ) {
    return this.voip.answer(user.id, id, body.sdp);
  }

  @Post('calls/:id/decline')
  @HttpCode(204)
  async decline(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.voip.decline(user.id, id);
  }

  @Post('calls/:id/end')
  @HttpCode(204)
  async end(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: EndCallDto,
  ) {
    await this.voip.end(user.id, id, body.reason);
  }
}

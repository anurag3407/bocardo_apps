import { CanActivate, ExecutionContext, Inject, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { ENV, type Env } from '../../config/env';
import { DB, type Db } from '../../infra/database/database';
import { AppError } from '../errors/app-error';
import type { AdminRole, AppRole, AuthUser } from './auth-user';
import { ADMIN_ROLES, IS_PUBLIC, OPTIONAL_AUTH, ROLES } from './decorators';
import { TokenVerifier } from './token-verifier';

/** Global guard: authenticates every route unless marked @Public(), then enforces @Roles/@AdminRoles. */
@Injectable()
export class AuthGuard implements CanActivate {
  private readonly logger = new Logger(AuthGuard.name);
  private readonly requireAdminMfa: boolean;

  constructor(
    private readonly reflector: Reflector,
    private readonly verifier: TokenVerifier,
    @Inject(ENV) env: Env,
    @Inject(DB) private readonly db: Db,
  ) {
    // Default: enforce in strict production, relax in local dev/staging so the
    // seeded demo admin (no TOTP) keeps working.
    this.requireAdminMfa =
      env.REQUIRE_ADMIN_MFA ?? (env.NODE_ENV === 'production' && !env.ALLOW_DEV_FALLBACKS);
  }

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    const request = ctx.switchToHttp().getRequest<FastifyRequest & { user?: AuthUser }>();
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) {
      const optional = this.reflector.getAllAndOverride<boolean>(OPTIONAL_AUTH, targets);
      const bearer = request.headers.authorization;
      if (optional && bearer?.startsWith('Bearer ')) {
        // a bad or expired token just means an anonymous (non-personalised) response
        const user = await this.verifier.verify(bearer.slice('Bearer '.length)).catch(() => null);
        if (user && !user.isBlocked) request.user = user;
      }
      return true;
    }

    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw AppError.unauthorized();

    let user: Awaited<ReturnType<TokenVerifier['verify']>>;
    try {
      user = await this.verifier.verify(header.slice('Bearer '.length));
    } catch (err) {
      this.logger.debug(`token rejected: ${(err as Error).message}`);
      throw AppError.unauthorized('Session expired, please sign in again');
    }
    if (user.isBlocked) throw AppError.forbidden('This account has been blocked');
    request.user = user;

    const roles = this.reflector.getAllAndOverride<AppRole[] | undefined>(ROLES, targets);
    if (roles?.length && !roles.some((r) => user.roles.includes(r))) throw AppError.forbidden();

    const adminRoles = this.reflector.getAllAndOverride<AdminRole[] | undefined>(
      ADMIN_ROLES,
      targets,
    );
    if (adminRoles) {
      // The token's role can be up to an hour stale: a revoked or demoted admin must not keep
      // access until it expires, so the live role wins (cached briefly per instance).
      user.adminRole = await this.liveAdminRole(user.id, user.adminRole);
      request.user = user;
      const isAdmin = user.roles.includes('admin') && user.adminRole !== null;
      const allowed =
        user.adminRole === 'super_admin' ||
        (user.adminRole !== null && adminRoles.includes(user.adminRole));
      if (!isAdmin || !allowed) throw AppError.forbidden();
      if (this.requireAdminMfa && user.assuranceLevel !== 'aal2') {
        throw AppError.forbidden('Two-factor authentication is required for admin access');
      }
    }
    return true;
  }

  private async liveAdminRole(userId: string, tokenRole: AdminRole | null) {
    const hit = liveRoleCache.get(userId);
    if (hit && hit.expires > Date.now()) return hit.role;
    try {
      const row = await this.db
        .selectFrom('profiles')
        .select(['admin_role', 'is_blocked', 'roles'])
        .where('id', '=', userId)
        .executeTakeFirst();
      const role =
        row && !row.is_blocked && row.roles.includes('admin') ? (row.admin_role ?? null) : null;
      liveRoleCache.set(userId, { role, expires: Date.now() + LIVE_ROLE_TTL_MS });
      return role;
    } catch {
      // the database being briefly unreachable must not lock every admin out
      return tokenRole;
    }
  }
}

const LIVE_ROLE_TTL_MS = 30_000;
const liveRoleCache = new Map<string, { role: AdminRole | null; expires: number }>();

/** Called after an admin's role changes so this instance applies it immediately. */
export function forgetAdminRole(userId: string) {
  liveRoleCache.delete(userId);
}

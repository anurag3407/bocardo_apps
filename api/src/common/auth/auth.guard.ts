import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { DB, type Db } from '../../infra/database/database';
import { AppError } from '../errors/app-error';
import type { AdminRole, AppRole, AuthUser } from './auth-user';
import { ADMIN_ROLES, IS_PUBLIC, OPTIONAL_AUTH, ROLES } from './decorators';
import { TokenVerifier } from './token-verifier';

/** Global guard: authenticates every route unless marked @Public(), then enforces @Roles/@AdminRoles. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly verifier: TokenVerifier,
    @Inject(DB) private readonly db: Db,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    const request = ctx.switchToHttp().getRequest<FastifyRequest & { user?: AuthUser }>();
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) {
      const optional = this.reflector.getAllAndOverride<boolean>(OPTIONAL_AUTH, targets);
      const bearer = request.headers.authorization;
      if (optional && bearer?.startsWith('Bearer ')) {
        // a bad or expired token just means an anonymous (non-personalised) response
        const user = await this.authenticate(bearer.slice('Bearer '.length)).catch(() => null);
        if (user) request.user = user;
      }
      return true;
    }

    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw AppError.unauthorized();

    const user = await this.authenticate(header.slice('Bearer '.length));
    request.user = user;

    const roles = this.reflector.getAllAndOverride<AppRole[] | undefined>(ROLES, targets);
    if (roles?.length && !roles.some((r) => user.roles.includes(r))) throw AppError.forbidden();

    const adminRoles = this.reflector.getAllAndOverride<AdminRole[] | undefined>(
      ADMIN_ROLES,
      targets,
    );
    if (adminRoles) {
      const isAdmin = user.roles.includes('admin') && user.adminRole !== null;
      const allowed =
        user.adminRole === 'super_admin' ||
        (user.adminRole !== null && adminRoles.includes(user.adminRole));
      if (!isAdmin || !allowed) throw AppError.forbidden();
    }
    return true;
  }

  /**
   * A signed access token establishes identity, not continuing authorization. In
   * particular, account deletion and role revocation must work across replicas
   * without waiting for access tokens or in-process caches to expire.
   */
  private async authenticate(token: string): Promise<AuthUser> {
    const verified = await this.verifier.verify(token).catch(() => {
      throw AppError.unauthorized('Session expired, please sign in again');
    });
    if (verified.isBlocked) throw AppError.forbidden('This account has been blocked');
    const profile = await this.db
      .selectFrom('profiles')
      .select(['admin_role', 'is_blocked', 'deleted_at', 'roles'])
      .where('id', '=', verified.id)
      .executeTakeFirst()
      .catch(() => {
        throw new AppError(503, 'ACCESS_UNAVAILABLE', 'Could not verify access. Please retry shortly.');
      });
    if (!profile || profile.deleted_at || profile.is_blocked)
      throw AppError.forbidden('This account is not active');

    const roles = verified.roles.filter((role) => profile.roles.includes(role));
    return {
      id: verified.id,
      phone: verified.phone,
      email: verified.email,
      roles,
      adminRole: roles.includes('admin') ? profile.admin_role : null,
    };
  }
}

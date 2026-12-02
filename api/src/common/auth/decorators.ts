import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { AdminRole, AppRole, AuthUser } from './auth-user';
import { rolesWith, type Permission } from './permissions';

export const IS_PUBLIC = 'auth:isPublic';
export const ROLES = 'auth:roles';
export const ADMIN_ROLES = 'auth:adminRoles';

/** Skip authentication (catalogue browsing, webhooks, health). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const OPTIONAL_AUTH = 'auth:optional';
/** Public, but a valid bearer token (if sent) still populates @CurrentUser — for personalisation. */
export const OptionalAuth = () => SetMetadata(OPTIONAL_AUTH, true);

/** Like CurrentUser, but undefined on public routes called without a session. */
export const MaybeUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AuthUser | undefined => ctx.switchToHttp().getRequest().user,
);

/** Caller must hold at least one of these app roles. */
export const Roles = (...roles: AppRole[]) => SetMetadata(ROLES, roles);

/** Caller must be an admin with one of these admin roles (super_admin always passes). */
export const AdminRoles = (...roles: AdminRole[]) => SetMetadata(ADMIN_ROLES, roles);

/** Caller must be an admin whose role grants this permission (see permissions.ts). */
export const Can = (permission: Permission) => SetMetadata(ADMIN_ROLES, rolesWith(permission));

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest().user;
});

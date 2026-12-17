import type { ExecutionContext } from '@nestjs/common';
import { AuthGuard } from './auth.guard';
import { ADMIN_ROLES, IS_PUBLIC, OPTIONAL_AUTH, ROLES } from './decorators';

jest.mock('./token-verifier', () => ({ TokenVerifier: class {} }));

const active = {
  roles: ['customer', 'admin'],
  admin_role: 'finance',
  deleted_at: null,
  is_blocked: false,
};

function fixture(metadata: Record<string, unknown> = {}) {
  const request: { headers: { authorization: string }; user?: unknown } = {
    headers: { authorization: 'Bearer session' },
  };
  const ctx = {
    getHandler: () => null,
    getClass: () => null,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  const query = {
    selectFrom: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    executeTakeFirst: jest.fn().mockResolvedValue(active),
  };
  const auth = new AuthGuard(
    { getAllAndOverride: (key: string) => metadata[key] } as never,
    { verify: async () => ({ id: 'account', roles: ['customer', 'admin', 'rider'], adminRole: 'super_admin' }) } as never,
    query as never,
  );
  return { auth, ctx, request, query };
}

describe('live authorisation', () => {
  it('uses the current role on every request, including the next request after a change', async () => {
    const { auth, ctx, query, request } = fixture({ [ADMIN_ROLES]: ['finance'] });
    await expect(auth.canActivate(ctx)).resolves.toBe(true);
    expect(request.user).toMatchObject({ adminRole: 'finance', roles: ['customer', 'admin'] });
    query.executeTakeFirst.mockResolvedValueOnce({ ...active, admin_role: 'viewer' });
    await expect(auth.canActivate(ctx)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('does not trust a role missing from the profile', async () => {
    const { auth, ctx } = fixture({ [ROLES]: ['rider'] });
    await expect(auth.canActivate(ctx)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it.each([undefined, { ...active, is_blocked: true }, { ...active, deleted_at: new Date() }])(
    'rejects inactive accounts before protected routes',
    async (profile) => {
      const { auth, ctx, query } = fixture();
      query.executeTakeFirst.mockResolvedValueOnce(profile);
      await expect(auth.canActivate(ctx)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    },
  );

  it('never falls back to token privileges on database timeout', async () => {
    const { auth, ctx, query } = fixture({ [ADMIN_ROLES]: ['finance'] });
    query.executeTakeFirst.mockRejectedValueOnce(new Error('timeout'));
    await expect(auth.canActivate(ctx)).rejects.toMatchObject({ code: 'ACCESS_UNAVAILABLE' });
  });

  it('continues anonymous browsing when optional authentication cannot be verified', async () => {
    const { auth, ctx, request, query } = fixture({ [IS_PUBLIC]: true, [OPTIONAL_AUTH]: true });
    query.executeTakeFirst.mockResolvedValueOnce({ ...active, is_blocked: true });
    await expect(auth.canActivate(ctx)).resolves.toBe(true);
    expect(request.user).toBeUndefined();
  });
});

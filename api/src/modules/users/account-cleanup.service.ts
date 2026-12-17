import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { ENV, type Env } from '../../config/env';
import { DB, type Db } from '../../infra/database/database';
import { StorageService } from '../../infra/storage/storage.service';
import { OutboxRegistry } from '../../platform/outbox/outbox.registry';

@Injectable()
export class AccountCleanupService implements OnModuleInit {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly storage: StorageService,
    private readonly outbox: OutboxRegistry,
  ) {}

  onModuleInit() {
    this.outbox.on('account.identity.delete', async (payload) => {
      const id = await this.closedAccount(payload.userId);
      const key = this.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!key) throw new Error('Account cleanup is not configured');
      // Supabase soft deletion removes the sign-in, but preserves the auth.users
      // row referenced by the anonymised profile and financial records.
      const res = await fetch(`${this.env.SUPABASE_URL}/auth/v1/admin/users/${id}`, {
        method: 'DELETE',
        redirect: 'error',
        signal: AbortSignal.timeout(8_000),
        headers: { apikey: key, ...(key.startsWith('sb_secret_') ? {} : { Authorization: `Bearer ${key}` }), 'Content-Type': 'application/json' },
        body: JSON.stringify({ should_soft_delete: true }),
      });
      if (res.status === 404) {
        const error = await res.json().catch(() => null) as { code?: string; error_code?: string } | null;
        if (error?.code === 'user_not_found' || error?.error_code === 'user_not_found') return;
      }
      if (!res.ok) throw new Error('Account identity cleanup was not confirmed');
    });

    this.outbox.on('account.kyc.delete', async (payload) => {
      const id = await this.closedAccount(payload.userId);
      const paths = z.array(z.string()).parse(payload.paths);
      if (paths.some((path) => !path.startsWith(`${id}/`) || path.includes('..')))
        throw new Error('KYC cleanup path is outside the expected account');
      if (!paths.length) return;
      // A shared organisation may still rely on one of the documents.
      const retained = await this.db.selectFrom('restaurants')
        .select(['fssai_document_path', 'pan_document_path', 'gst_document_path', 'bank_cheque_document_path'])
        .where((eb) => eb.or([
          eb('fssai_document_path', 'in', paths), eb('pan_document_path', 'in', paths),
          eb('gst_document_path', 'in', paths), eb('bank_cheque_document_path', 'in', paths),
        ])).execute();
      const inUse = new Set(retained.flatMap((r) => Object.values(r)));
      await this.storage.remove('kyc-documents', paths.filter((path) => !inUse.has(path)));
    });
  }

  private async closedAccount(value: unknown): Promise<string> {
    const id = z.uuid().parse(value);
    const row = await this.db.selectFrom('profiles').select('id')
      .where('id', '=', id).where('deleted_at', 'is not', null)
      .where('is_blocked', '=', true).executeTakeFirst();
    if (!row) throw new Error('Account closure has not been confirmed');
    return id;
  }
}

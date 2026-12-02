'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/ui/toast';
import { getAdminInsightsApprovalsQueryKey, useAdminInsightsApprovals } from '@/core/api/generated/admin/admin';
import { useAccess } from '@/core/auth/use-access';
import { useRealtime } from '@/features/common/use-realtime';

/**
 * Pending work counts for the nav badges. Polls slowly and refreshes instantly when the API
 * broadcasts a new partner application on `admin:approvals`.
 */
export function useApprovalCounts() {
  const { can, ready } = useAccess();
  const allowed = ready && can('approvals.view');
  const client = useQueryClient();
  const toast = useToast();
  const approvals = useAdminInsightsApprovals({}, { query: { enabled: allowed, refetchInterval: 60_000 } });

  useRealtime(allowed ? 'admin:approvals' : null, (event, payload) => {
    if (event !== 'application_submitted') return;
    void client.invalidateQueries({ queryKey: getAdminInsightsApprovalsQueryKey() });
    const who = typeof payload.name === 'string' && payload.name ? payload.name : 'A new partner';
    toast.push(`${who} ${payload.resubmitted ? 're-submitted' : 'submitted'} a ${payload.kind} application`, 'info');
  });

  return approvals.data?.counts;
}

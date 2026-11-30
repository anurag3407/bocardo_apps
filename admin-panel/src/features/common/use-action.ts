'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/ui/toast';
import { errorMessage } from '@/core/api/api-error';

/** Wraps an admin mutation: shows toast notifications and refreshes all admin queries. */
export function useAction<TArgs, TResult>(
  fn: (args: TArgs) => Promise<TResult>,
  options?: { successMessage?: string },
) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: fn,
    onError: (e) => toast.error(errorMessage(e)),
    onSuccess: () => {
      if (options?.successMessage) toast.success(options.successMessage);
      void qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('/admin/') });
    },
  });
}

export const idempotency = () => ({ headers: { 'Idempotency-Key': crypto.randomUUID() } });

/** Native prompt fallback (prefer Modal / PromptModal for new UIs). */
export function ask(question: string, fallback = ''): string | null {
  const answer = window.prompt(question, fallback);
  return answer && answer.trim() ? answer.trim() : null;
}

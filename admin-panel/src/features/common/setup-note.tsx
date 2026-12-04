import { PlugZap } from 'lucide-react';
import type { ReactNode } from 'react';
import { Card } from '@/components/ui';

/** Shown in place of a page whose data source is not configured on the API yet. */
export function SetupNote({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <div className="flex items-start gap-4 py-2">
        <span className="grid size-11 shrink-0 place-items-center rounded-full bg-brand-soft text-brand-text">
          <PlugZap className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 text-sm">
          <h2 className="font-bold">{title}</h2>
          <div className="mt-1 space-y-2 text-muted">{children}</div>
        </div>
      </div>
    </Card>
  );
}

import { RoleGate } from '@/components/ui';
import { OverviewView } from '@/features/overview/overview-view';

export default function Page() {
  return <RoleGate permission="dashboard.view"><OverviewView /></RoleGate>;
}

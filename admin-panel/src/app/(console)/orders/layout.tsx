import { RoleGate } from '@/components/ui';

export default function OrdersLayout({ children }: LayoutProps<'/orders'>) {
  return <RoleGate permission="orders.view">{children}</RoleGate>;
}

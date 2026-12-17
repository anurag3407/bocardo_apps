'use client';

import clsx from 'clsx';
import {
  Activity,
  Bike,
  ChartLine,
  ChartPie,
  ClipboardCheck,
  Database,
  KeyRound,
  LifeBuoy,
  LogOut,
  MapPinned,
  MousePointerClick,
  Radar,
  ScrollText,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Store,
  TicketPercent,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Logo } from '@/components/ui';
import { ROLE_LABEL, type Permission } from '@/core/auth/claims';
import { supabase } from '@/core/auth/supabase-browser';
import { useAccess } from '@/core/auth/use-access';
import { useApprovalCounts } from '@/features/approvals/use-approvals';
import { ConsentPreferencesLink } from '@/components/consent/consent-banner';
import { resetTelemetry } from '@/core/telemetry/telemetry';

type Counts = NonNullable<ReturnType<typeof useApprovalCounts>>;
interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  permission: Permission;
  badge?: (c: Counts) => number;
  /** Sections shown under the item while it is open (desktop). */
  children?: { href: string; label: string }[];
}

const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: 'Business',
    items: [
      { href: '/', label: 'Overview', icon: ChartPie, permission: 'dashboard.view' },
      {
        href: '/analytics',
        label: 'Reports',
        icon: ChartLine,
        permission: 'analytics.view',
        children: [
          { href: '/analytics', label: 'Sales & growth' },
          { href: '/analytics/costs', label: 'Costs & refunds' },
          { href: '/analytics/operations', label: 'Operations' },
          { href: '/analytics/partners', label: 'Partners' },
          { href: '/analytics/customers', label: 'Customers' },
        ],
      },
      { href: '/product', label: 'App usage', icon: MousePointerClick, permission: 'analytics.view' },
      { href: '/health', label: 'App health', icon: Activity, permission: 'errors.view' },
    ],
  },
  {
    group: 'Operations',
    items: [
      {
        href: '/approvals',
        label: 'Approvals',
        icon: ClipboardCheck,
        permission: 'approvals.view',
        badge: (c) => c.restaurants + c.riders,
      },
      { href: '/live', label: 'Live map', icon: Radar, permission: 'live.view' },
      { href: '/orders', label: 'Orders', icon: ShoppingBag, permission: 'orders.view' },
    ],
  },
  {
    group: 'Network',
    items: [
      { href: '/restaurants', label: 'Restaurants', icon: Store, permission: 'restaurants.view', badge: (c) => c.restaurants },
      { href: '/riders', label: 'Riders', icon: Bike, permission: 'riders.view', badge: (c) => c.riders },
      { href: '/users', label: 'Customers', icon: Users, permission: 'customers.view' },
      { href: '/zones', label: 'Zones & pricing', icon: MapPinned, permission: 'zones.view' },
    ],
  },
  {
    group: 'Money',
    items: [
      { href: '/coupons', label: 'Coupons', icon: TicketPercent, permission: 'coupons.view' },
      { href: '/payouts', label: 'Payouts', icon: Wallet, permission: 'payouts.view', badge: (c) => c.payoutsPending },
    ],
  },
  {
    group: 'Support & settings',
    items: [
      { href: '/tickets', label: 'Support tickets', icon: LifeBuoy, permission: 'tickets.view', badge: (c) => c.tickets },
      { href: '/admins', label: 'Admins & roles', icon: KeyRound, permission: 'admins.manage' },
      { href: '/data', label: 'Data explorer', icon: Database, permission: 'data.view' },
      { href: '/audit', label: 'Audit log', icon: ScrollText, permission: 'audit.view' },
      { href: '/settings', label: 'Settings', icon: Settings, permission: 'config.manage' },
    ],
  },
];

export function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { claims, role, can } = useAccess();
  const counts = useApprovalCounts();

  const signOut = async () => {
    resetTelemetry();
    await supabase.auth.signOut({ scope: 'local' });
    router.replace('/login');
  };

  const groups = NAV.map((g) => ({ ...g, items: g.items.filter((n) => can(n.permission)) })).filter((g) => g.items.length);

  return (
    <aside className="sticky top-0 z-10 flex w-full shrink-0 flex-col bg-sidebar text-sidebar-text md:h-screen md:w-64">
      <div className="flex items-center justify-between gap-3 px-5 py-4 md:py-6">
        <div className="text-white">
          <Logo size={34} />
          <div className="mt-1 pl-[42px] text-[11px] font-semibold uppercase tracking-widest text-sky">Business desk</div>
        </div>
        <button onClick={signOut} className="rounded-lg p-2 text-sidebar-text hover:bg-white/10 md:hidden" aria-label="Sign out">
          <LogOut className="size-4" />
        </button>
      </div>

      <nav aria-label="Main menu" className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-1 md:flex-col md:gap-5 md:overflow-y-auto md:pb-0">
        {groups.map((g) => (
          <div key={g.group} className="flex gap-1 md:flex-col">
            <div className="hidden px-3 pb-1 text-[10px] font-bold uppercase tracking-widest text-white/70 md:block">{g.group}</div>
            {g.items.map((n) => {
              const active = n.href === '/' ? pathname === '/' : pathname.startsWith(n.href);
              const Icon = n.icon;
              const badge = counts && n.badge ? n.badge(counts) : 0;
              const link = (
                <Link
                  href={n.href}
                  aria-current={active ? 'page' : undefined}
                  className={clsx(
                    'group flex min-h-10 shrink-0 items-center gap-3 whitespace-nowrap rounded-xl px-3 py-2 text-sm font-medium transition',
                    active ? 'bg-sky text-ink shadow-sm' : 'hover:bg-white/8 hover:text-white',
                  )}>
                  <Icon className={clsx('size-[18px]', active ? 'text-ink' : 'text-white/70 group-hover:text-white')} strokeWidth={2.2} aria-hidden />
                  <span className="flex-1">{n.label}</span>
                  {badge > 0 ? (
                    <span
                      className={clsx(
                        'min-w-5 rounded-full px-1.5 py-0.5 text-center text-[11px] font-bold tabular-nums',
                        active ? 'bg-ink text-white' : 'bg-tangerine text-ink',
                      )}
                      aria-label={`${badge} pending`}>
                      {badge > 99 ? '99+' : badge}
                    </span>
                  ) : null}
                </Link>
              );
              const sub =
                active && n.children ? (
                  <div className="ml-[22px] hidden flex-col border-l border-white/10 pl-3 md:flex">
                    {n.children.map((c) => {
                      const on = c.href === n.href ? pathname === c.href : pathname.startsWith(c.href);
                      return (
                        <Link
                          key={c.href}
                          href={c.href}
                          aria-current={on ? 'page' : undefined}
                          className={clsx('rounded-lg px-2.5 py-1.5 text-[13px] transition', on ? 'font-semibold text-white' : 'text-white/70 hover:text-white')}>
                          {c.label}
                        </Link>
                      );
                    })}
                  </div>
                ) : null;
              return (
                <div key={n.href} className="flex shrink-0 flex-col gap-1 md:shrink">
                  {link}
                  {sub}
                </div>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="m-3 hidden items-center gap-3 rounded-xl bg-white/6 p-3 md:flex">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-lime text-sm font-black uppercase text-ink">{claims?.email?.[0] ?? 'B'}</span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-semibold text-white">{claims?.email}</div>
          <div className="flex items-center gap-1 text-[11px] text-white/70">
            <ShieldCheck className="size-3" aria-hidden />
            {role ? ROLE_LABEL[role] : '…'}
          </div>
        </div>
        <button onClick={signOut} className="rounded-lg p-2 text-white/60 transition hover:bg-white/10 hover:text-white" aria-label="Sign out" title="Sign out">
          <LogOut className="size-4" />
        </button>
      </div>
      <ConsentPreferencesLink className="mx-3 mb-3 hidden text-left text-xs text-white/70 hover:text-white md:block" />
    </aside>
  );
}

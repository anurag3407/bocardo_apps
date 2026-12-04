'use client';

import clsx from 'clsx';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Copy, Database, Download, Filter, Lock, Plus, Search, Table2, X } from 'lucide-react';
import { useMemo, useState, useSyncExternalStore } from 'react';
import { Badge, Button, ErrorNote, Modal, PageHeader, RoleGate } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { adminDataExport, useAdminDataRows, useAdminDataTables } from '@/core/api/generated/admin/admin';
import type { DataColumn, DataTableInfo } from '@/core/api/generated/model';
import { useAccess } from '@/core/auth/use-access';
import { toCsv, download } from './csv';

interface DataFilter {
  column: string;
  op: 'eq' | 'neq' | 'contains' | 'gt' | 'gte' | 'lt' | 'lte' | 'is_null' | 'not_null';
  value?: string;
}

const noSubscribe = () => () => {};
const tableFromUrl = () => new URLSearchParams(window.location.search).get('t');

const PAGE_SIZES = [25, 50, 100, 250, 500];
const OPS: { value: DataFilter['op']; label: string; needsValue: boolean }[] = [
  { value: 'eq', label: '=', needsValue: true },
  { value: 'neq', label: '≠', needsValue: true },
  { value: 'contains', label: 'contains', needsValue: true },
  { value: 'gt', label: '>', needsValue: true },
  { value: 'gte', label: '≥', needsValue: true },
  { value: 'lt', label: '<', needsValue: true },
  { value: 'lte', label: '≤', needsValue: true },
  { value: 'is_null', label: 'is empty', needsValue: false },
  { value: 'not_null', label: 'is not empty', needsValue: false },
];

/** Read-only browser over every table: search, filter, sort, page, inspect a row, export CSV. */
export function DataView() {
  const tables = useAdminDataTables({ query: { staleTime: 300_000 } });
  const [picked, setPicked] = useState<string | null>(null);
  const [tableSearch, setTableSearch] = useState('');
  // ?t=orders deep links, else orders, else the first table
  const urlKey = useSyncExternalStore(noSubscribe, tableFromUrl, () => null);
  const tableKey =
    picked ?? urlKey ?? tables.data?.find((t) => t.key === 'orders')?.key ?? tables.data?.[0]?.key ?? null;
  const select = (key: string) => {
    setPicked(key);
    const url = new URL(window.location.href);
    url.searchParams.set('t', key);
    window.history.replaceState(null, '', url);
  };

  const grouped = useMemo(() => {
    const m = new Map<string, DataTableInfo[]>();
    for (const t of tables.data ?? []) {
      if (tableSearch && !t.key.includes(tableSearch.toLowerCase())) continue;
      m.set(t.group, [...(m.get(t.group) ?? []), t]);
    }
    return [...m.entries()];
  }, [tables.data, tableSearch]);
  const table = tables.data?.find((t) => t.key === tableKey);

  return (
    <RoleGate permission="data.view">
      <PageHeader title="Data explorer" subtitle="Every table in the database, read-only. Credentials and OTP material stay redacted." />
      <ErrorNote error={tables.error} />
      <div className="grid gap-4 lg:grid-cols-[15rem_1fr]">
        <aside className="rounded-2xl border border-border bg-surface p-2 shadow-card lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto">
          <label className="mb-2 flex items-center gap-2 rounded-xl bg-surface-2 px-2.5">
            <Search className="size-3.5 text-muted" aria-hidden />
            <input value={tableSearch} onChange={(e) => setTableSearch(e.target.value)} placeholder="Find a table" className="h-8 w-full bg-transparent text-sm outline-none" aria-label="Find a table" />
          </label>
          {tables.isLoading ? <div className="space-y-2 p-2">{Array.from({ length: 8 }, (_, i) => <div key={i} className="h-5 animate-pulse rounded bg-surface-2" />)}</div> : null}
          {grouped.map(([group, items]) => (
            <div key={group} className="mb-2">
              <div className="px-2 pb-1 pt-2 text-[10px] font-bold uppercase tracking-widest text-subtle">{group}</div>
              {items.map((t) => (
                <button
                  key={t.key}
                  onClick={() => select(t.key)}
                  className={clsx(
                    'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm',
                    t.key === tableKey ? 'bg-brand-soft font-semibold text-brand-text' : 'hover:bg-surface-2',
                  )}>
                  <Table2 className="size-3.5 shrink-0 opacity-60" aria-hidden />
                  <span className="min-w-0 flex-1 truncate font-mono text-xs">{t.key}</span>
                  <span className="text-[10px] tabular-nums text-subtle">{compact(t.rowEstimate)}</span>
                </button>
              ))}
            </div>
          ))}
        </aside>
        <section className="min-w-0">{table ? <TableBrowser key={table.key} table={table} /> : null}</section>
      </div>
    </RoleGate>
  );
}

function TableBrowser({ table }: { table: DataTableInfo }) {
  const { can } = useAccess();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [search, setSearch] = useState<string | undefined>();
  const [filters, setFilters] = useState<DataFilter[]>([]);
  const [draft, setDraft] = useState<DataFilter | null>(null);
  const [sort, setSort] = useState<{ col?: string; dir: 'asc' | 'desc' }>({ dir: 'desc' });
  const [limit, setLimit] = useState(50);
  const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState<Record<string, unknown> | null>(null);
  const [exporting, setExporting] = useState(false);

  const params = {
    q: search,
    sort: sort.col,
    dir: sort.dir,
    limit,
    offset,
    filters: filters.length ? JSON.stringify(filters) : undefined,
  };
  const rows = useAdminDataRows(table.key, params, { query: { placeholderData: (prev) => prev, staleTime: 15_000 } });
  const data = rows.data;
  const columns = data?.columns ?? table.columns;

  const toggleSort = (col: DataColumn) => {
    setOffset(0);
    setSort((s) => (s.col === col.name ? { col: col.name, dir: s.dir === 'desc' ? 'asc' : 'desc' } : { col: col.name, dir: 'desc' }));
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      const res = await adminDataExport(table.key, { ...params, offset: undefined, limit: 10_000 });
      download(`${table.key}-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(res.columns.map((c) => c.name), res.rows));
      toast.success(`Exported ${res.rows.length.toLocaleString('en-IN')} rows`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExporting(false);
    }
  };

  const from = data?.rows.length ? offset + 1 : 0;
  const to = offset + (data?.rows.length ?? 0);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto flex items-center gap-2">
          <Database className="size-4 text-muted" aria-hidden />
          <h2 className="font-mono text-base font-bold">{table.key}</h2>
          <Badge>{columns.length} columns</Badge>
        </div>
        <form
          className="flex items-center gap-1 rounded-xl border border-border bg-surface px-2"
          onSubmit={(e) => {
            e.preventDefault();
            setOffset(0);
            setSearch(q.trim() || undefined);
          }}>
          <Search className="size-3.5 text-muted" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search text columns" className="h-9 w-56 bg-transparent text-sm outline-none" aria-label="Search rows" />
        </form>
        <Button variant="ghost" onClick={() => setDraft({ column: columns.find((c) => !c.redacted)?.name ?? columns[0].name, op: 'eq', value: '' })}>
          <Filter className="size-4" /> Filter
        </Button>
        <select aria-label="Rows per page" value={limit} onChange={(e) => { setLimit(Number(e.target.value)); setOffset(0); }} className="h-9 rounded-xl border border-border bg-surface px-2 text-sm">
          {PAGE_SIZES.map((s) => <option key={s} value={s}>{s} / page</option>)}
        </select>
        {can('data.export') ? (
          <Button variant="ghost" onClick={exportCsv} loading={exporting} title="Up to 10,000 rows with the current search and filters">
            <Download className="size-4" /> CSV
          </Button>
        ) : null}
      </div>

      {filters.length || draft ? (
        <div className="flex flex-wrap items-center gap-2">
          {filters.map((f, i) => (
            <span key={i} className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2.5 py-1 font-mono text-xs text-brand-text">
              {f.column} {OPS.find((o) => o.value === f.op)?.label} {f.value}
              <button onClick={() => { setFilters(filters.filter((_, j) => j !== i)); setOffset(0); }} aria-label="Remove filter"><X className="size-3" /></button>
            </span>
          ))}
          {draft ? (
            <form
              className="flex flex-wrap items-center gap-1 rounded-xl border border-border bg-surface p-1"
              onSubmit={(e) => {
                e.preventDefault();
                setFilters([...filters, draft]);
                setDraft(null);
                setOffset(0);
              }}>
              <select aria-label="Column" value={draft.column} onChange={(e) => setDraft({ ...draft, column: e.target.value })} className="h-8 rounded-lg bg-surface-2 px-2 font-mono text-xs">
                {columns.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
              </select>
              <select aria-label="Operator" value={draft.op} onChange={(e) => setDraft({ ...draft, op: e.target.value as DataFilter['op'] })} className="h-8 rounded-lg bg-surface-2 px-2 text-xs">
                {OPS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              {OPS.find((o) => o.value === draft.op)?.needsValue ? (
                <input autoFocus value={draft.value ?? ''} onChange={(e) => setDraft({ ...draft, value: e.target.value })} placeholder="value" className="h-8 w-44 rounded-lg bg-surface-2 px-2 font-mono text-xs outline-none" aria-label="Value" />
              ) : null}
              <Button type="submit" className="h-8 px-2 text-xs"><Plus className="size-3.5" /> Add</Button>
              <button type="button" onClick={() => setDraft(null)} className="p-1 text-muted" aria-label="Cancel"><X className="size-4" /></button>
            </form>
          ) : null}
        </div>
      ) : null}

      <ErrorNote error={rows.error} />
      <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-card">
        <div className={clsx('max-h-[70vh] overflow-auto', rows.isFetching && 'opacity-70')}>
          <table className="w-full border-separate border-spacing-0 text-left text-xs">
            <thead className="sticky top-0 z-[1] bg-surface-2">
              <tr>
                {columns.map((c) => (
                  <th key={c.name} className="whitespace-nowrap border-b border-border px-3 py-2 font-semibold">
                    <button onClick={() => toggleSort(c)} disabled={c.redacted} className="inline-flex items-center gap-1 font-mono hover:text-brand-text disabled:cursor-default" title={`${c.type}${c.nullable ? ' · nullable' : ''}`}>
                      {c.redacted ? <Lock className="size-3 text-subtle" aria-label="redacted" /> : null}
                      {c.name}
                      {sort.col === c.name ? (sort.dir === 'desc' ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" />) : null}
                    </button>
                    <div className="font-normal text-[10px] text-subtle">{c.type}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {!data && rows.isLoading
                ? Array.from({ length: 8 }, (_, i) => (
                    <tr key={i}>{columns.map((c) => <td key={c.name} className="border-b border-border px-3 py-2.5"><div className="h-3 w-20 animate-pulse rounded bg-surface-2" /></td>)}</tr>
                  ))
                : data?.rows.map((r, i) => (
                    <tr key={i} onClick={() => setOpen(r)} className="cursor-pointer hover:bg-brand-soft/50">
                      {columns.map((c) => (
                        <td key={c.name} className="max-w-[18rem] truncate whitespace-nowrap border-b border-border px-3 py-2 font-mono">
                          <Cell value={r[c.name]} />
                        </td>
                      ))}
                    </tr>
                  ))}
              {data && !data.rows.length ? (
                <tr><td colSpan={columns.length} className="px-3 py-12 text-center text-sm text-muted">No rows match</td></tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-between border-t border-border bg-surface-2 px-3 py-2 text-xs text-muted">
          <span className="tabular-nums">
            {from.toLocaleString('en-IN')}–{to.toLocaleString('en-IN')} of {data?.totalIsEstimate ? '~' : ''}{(data?.total ?? 0).toLocaleString('en-IN')}
          </span>
          <div className="flex gap-1">
            <Button variant="ghost" className="h-7 px-2" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - limit))} aria-label="Previous page"><ChevronLeft className="size-4" /></Button>
            <Button variant="ghost" className="h-7 px-2" disabled={!data || data.rows.length < limit} onClick={() => setOffset(offset + limit)} aria-label="Next page"><ChevronRight className="size-4" /></Button>
          </div>
        </div>
      </div>

      <Modal open={!!open} onClose={() => setOpen(null)} title={`${table.key} row`} size="lg">
        {open ? <RowDetail row={open} columns={columns} table={table} /> : null}
      </Modal>
    </div>
  );
}

function RowDetail({ row, columns, table }: { row: Record<string, unknown>; columns: DataColumn[]; table: DataTableInfo }) {
  const toast = useToast();
  const copy = async () => {
    await navigator.clipboard.writeText(JSON.stringify(row, null, 2));
    toast.success('Row copied as JSON');
  };
  return (
    <div className="flex max-h-[70vh] flex-col gap-3 overflow-y-auto">
      <div className="flex justify-end">
        <Button variant="ghost" className="h-8 text-xs" onClick={copy}><Copy className="size-3.5" /> Copy JSON</Button>
      </div>
      <dl className="divide-y divide-border rounded-xl border border-border">
        {columns.map((c) => (
          <div key={c.name} className="grid grid-cols-[10rem_1fr] gap-3 px-3 py-2 text-xs">
            <dt className="font-mono font-semibold text-muted">
              {c.name}
              {table.primaryKey.includes(c.name) ? <span className="ml-1 text-[10px] text-brand-text">PK</span> : null}
            </dt>
            <dd className="min-w-0 whitespace-pre-wrap break-all font-mono">
              {row[c.name] !== null && typeof row[c.name] === 'object' ? JSON.stringify(row[c.name], null, 2) : <Cell value={row[c.name]} full />}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Cell({ value, full }: { value: unknown; full?: boolean }) {
  if (value === null || value === undefined) return <span className="text-subtle">null</span>;
  if (value === '[redacted]') return <span className="text-subtle">•••</span>;
  if (typeof value === 'boolean') return <span className={value ? 'text-success' : 'text-muted'}>{String(value)}</span>;
  if (typeof value === 'object') return <span className="text-muted">{JSON.stringify(value).slice(0, full ? undefined : 120)}</span>;
  const s = String(value);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) {
    return <span title={s}>{new Date(s).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</span>;
  }
  return <>{full ? s : s.slice(0, 200)}</>;
}

function compact(n: number) {
  return n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n);
}

'use client';

import { useSyncExternalStore } from 'react';
import { Select } from '@/components/ui';
import { useAdminPlatformCities } from '@/core/api/generated/admin/admin';

const KEY = 'bocardo.console.city';
let sessionCity: string | undefined;
const listeners = new Set<() => void>();

function read(): string {
  if (sessionCity !== undefined) return sessionCity;
  try {
    return localStorage.getItem(KEY) ?? '';
  } catch {
    return ''; // storage unavailable (private mode) — default to all cities
  }
}

function write(id: string) {
  sessionCity = id;
  try {
    localStorage.setItem(KEY, id);
  } catch {}
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** City scope shared by dashboards; remembered per browser. */
export function useCityScope() {
  const cities = useAdminPlatformCities();
  const cityId = useSyncExternalStore(subscribe, read, () => '');
  const select = write;
  const missing = cityId && !cities.data?.some((city) => city.id === cityId);
  const picker = (
    <Select
      aria-label="Filter by city"
      className="max-w-48 truncate"
      value={cityId}
      onChange={(e) => select(e.target.value)}
      options={[
        { value: '', label: cities.isError ? 'All cities (list offline)' : 'All cities' },
        ...(missing ? [{ value: cityId, label: cities.isLoading ? 'Loading city…' : 'Unavailable city' }] : []),
        ...(cities.data ?? []).map((c) => ({ value: c.id, label: c.name })),
      ]}
    />
  );
  return { cityId: cityId || undefined, select, picker, cities: cities.data ?? [] };
}

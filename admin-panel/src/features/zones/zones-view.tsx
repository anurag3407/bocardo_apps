'use client';

import { Plus, Settings2, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, Card, ConfirmModal, ErrorNote, Input, Modal, PageHeader, RoleGate, Select } from '@/components/ui';
import {
  adminPlatformCreateCity,
  adminPlatformCreateZone,
  adminPlatformDeleteCity,
  adminPlatformDeleteZone,
  adminPlatformUpdateCity,
  adminPlatformUpdateZone,
  useAdminPlatformZones,
} from '@/core/api/generated/admin/admin';
import type { City, Zone } from '@/core/api/generated/model';
import { useAccess } from '@/core/auth/use-access';
import { useCityScope } from '@/features/common/city-picker';
import { MapView } from '@/features/common/map-view';
import { useAction } from '@/features/common/use-action';
import { formatPaise } from '@/lib/format';

const COLORS = ['#0596d1', '#15924f', '#7c3aed', '#e08a00', '#e03a45', '#0b1b26'];

/** Serviceability polygons + live pricing levers (surge, rain mode, fees). */
export function ZonesView() {
  const { can } = useAccess();
  const { cityId, select, picker, cities } = useCityScope();
  const zones = useAdminPlatformZones({ cityId });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = zones.data?.find((z) => z.id === selectedId) ?? null;

  const [cityModalOpen, setCityModalOpen] = useState(false);
  const [manageCitiesOpen, setManageCitiesOpen] = useState(false);
  const [deleteCityTarget, setDeleteCityTarget] = useState<City | null>(null);
  const [deleteZoneTarget, setDeleteZoneTarget] = useState<Zone | null>(null);
  const [newCityName, setNewCityName] = useState('');
  const [newCityTz, setNewCityTz] = useState('Asia/Kolkata');

  const [drawnCoords, setDrawnCoords] = useState<number[][][] | null>(null);
  const [newZoneName, setNewZoneName] = useState('');
  const [newZoneCityId, setNewZoneCityId] = useState('');
  const [drawReset, setDrawReset] = useState(0);
  const cityRef = useRef({ cityId, cities });
  useEffect(() => {
    cityRef.current = { cityId, cities };
  }, [cityId, cities]);

  const createCity = useAction(adminPlatformCreateCity, { successMessage: 'City created' });
  const updateCity = useAction(
    (a: { id: string; body: Parameters<typeof adminPlatformUpdateCity>[1] }) => adminPlatformUpdateCity(a.id, a.body),
    { successMessage: 'City updated' },
  );
  const deleteCity = useAction((id: string) => adminPlatformDeleteCity(id), { successMessage: 'City deleted' });
  const create = useAction(adminPlatformCreateZone, { successMessage: 'Zone created' });
  const update = useAction(
    (a: { id: string; body: Parameters<typeof adminPlatformUpdateZone>[1] }) => adminPlatformUpdateZone(a.id, a.body),
    { successMessage: 'Zone updated' },
  );
  const deleteZone = useAction((id: string) => adminPlatformDeleteZone(id), { successMessage: 'Zone deleted' });

  const polygons = useMemo(
    () => (zones.data ?? []).map((z, i) => ({ id: z.id, coordinates: z.boundary.coordinates, color: COLORS[i % COLORS.length] })),
    [zones.data],
  );
  const first = zones.data?.[0]?.boundary.coordinates[0]?.[0];

  const onDraw = (coordinates: number[][][]) => {
    setDrawnCoords(coordinates);
    setNewZoneName('');
    setNewZoneCityId(cityRef.current.cityId ?? cityRef.current.cities[0]?.id ?? '');
  };

  const closeZoneModal = () => {
    setDrawnCoords(null);
    setDrawReset((n) => n + 1);
  };

  return (
    <RoleGate permission="zones.view">
      <PageHeader
        title="Zones & pricing"
        subtitle="Use “Draw zone” on the map to add a serviceable area; fees and surge apply per zone"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {can('cities.manage') ? (
              <>
                <Button variant="secondary" onClick={() => setCityModalOpen(true)}>
                  <Plus className="size-4" /> Add city
                </Button>
                <Button variant="ghost" onClick={() => setManageCitiesOpen(true)} disabled={!cities.length}>
                  <Settings2 className="size-4" /> Manage cities
                </Button>
              </>
            ) : null}
            {picker}
          </div>
        }
      />
      <ErrorNote error={zones.error} />
      <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
        <MapView polygons={polygons} center={first ? { lng: first[0], lat: first[1] } : undefined} zoom={12} height={560} onDraw={can('zones.manage') ? onDraw : undefined} drawResetKey={drawReset} />
        <div className="flex flex-col gap-3">
          {!zones.isLoading && !zones.data?.length ? (
            <Card>
              <p className="text-sm text-muted">No zones configured for this city yet. Use the polygon tool on the map to draw one.</p>
            </Card>
          ) : null}
          {zones.data?.map((z, i) => (
            <Card key={z.id} className={selectedId === z.id ? 'border-brand' : ''}>
              <button type="button" className="flex w-full items-center justify-between text-left" onClick={() => setSelectedId(z.id === selectedId ? null : z.id)}>
                <span className="font-semibold" style={{ color: COLORS[i % COLORS.length] }}>
                  {z.name}
                </span>
                <span className="flex gap-1">
                  {z.surgeMultiplier > 1 ? <Badge tone="warning">surge ×{z.surgeMultiplier}</Badge> : null}
                  {z.rainMode ? <Badge tone="brand">rain</Badge> : null}
                  {!z.isActive ? <Badge tone="danger">inactive</Badge> : null}
                </span>
              </button>
              <p className="mt-1 text-xs text-muted">
                Delivery {formatPaise(z.deliveryBaseFeePaise)} up to {z.deliveryBaseKm} km + {formatPaise(z.deliveryPerKmPaise)}/km · platform {formatPaise(z.platformFeePaise)}
              </p>
              {selected?.id === z.id ? (
                <ZoneEditor
                  zone={z}
                  saving={update.isPending}
                  canDelete={can('zones.manage')}
                  onSave={(body) => update.mutate({ id: z.id, body })}
                  onDelete={() => setDeleteZoneTarget(z)}
                />
              ) : null}
            </Card>
          ))}
        </div>
      </div>

      <Modal
        open={!!drawnCoords}
        onClose={closeZoneModal}
        title="New serviceable zone"
        subtitle="Name the drawn polygon and assign it to a city."
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={closeZoneModal} disabled={create.isPending}>
              Cancel
            </Button>
            <Button
              loading={create.isPending}
              disabled={newZoneName.trim().length < 2 || !newZoneCityId}
              onClick={() => {
                if (!drawnCoords || !newZoneCityId) return;
                create.mutate(
                  {
                    cityId: newZoneCityId,
                    name: newZoneName.trim(),
                    boundary: { type: 'Polygon', coordinates: drawnCoords },
                  } as never,
                  { onSuccess: closeZoneModal },
                );
              }}
            >
              Create zone
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Select
            label="City"
            value={newZoneCityId}
            onChange={(e) => setNewZoneCityId(e.target.value)}
            options={cities.map((c) => ({ value: c.id, label: c.name }))}
          />
          <Input
            label="Zone name"
            placeholder="e.g. Indiranagar / Koramangala"
            value={newZoneName}
            onChange={(e) => setNewZoneName(e.target.value)}
            autoFocus
          />
        </div>
      </Modal>

      <Modal
        open={cityModalOpen}
        onClose={() => setCityModalOpen(false)}
        title="Add city"
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setCityModalOpen(false)} disabled={createCity.isPending}>
              Cancel
            </Button>
            <Button
              loading={createCity.isPending}
              disabled={newCityName.trim().length < 2}
              onClick={() => {
                createCity.mutate(
                  { name: newCityName.trim(), timezone: newCityTz.trim() || 'Asia/Kolkata' },
                  {
                    onSuccess: () => {
                      setNewCityName('');
                      setCityModalOpen(false);
                    },
                  },
                );
              }}
            >
              Create city
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Input label="City name" placeholder="e.g. Patna" value={newCityName} onChange={(e) => setNewCityName(e.target.value)} autoFocus />
          <Input label="Timezone" value={newCityTz} onChange={(e) => setNewCityTz(e.target.value)} />
        </div>
      </Modal>
      <Modal
        open={manageCitiesOpen}
        onClose={() => setManageCitiesOpen(false)}
        title="Manage cities"
        subtitle="Pause a city to stop serviceability, or delete unused cities that have no restaurants, riders, or orders."
        size="md"
        footer={
          <Button variant="ghost" onClick={() => setManageCitiesOpen(false)}>
            Done
          </Button>
        }
      >
        <div className="flex flex-col gap-2">
          {cities.map((c) => (
            <div key={c.id} className="flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-2.5">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate font-semibold text-text">{c.name}</span>
                  <Badge tone={c.isActive ? 'success' : 'danger'}>{c.isActive ? 'Active' : 'Paused'}</Badge>
                </div>
                <div className="text-xs text-muted">{c.timezone}</div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  className="h-8 px-2.5 text-xs"
                  variant="secondary"
                  loading={updateCity.isPending && updateCity.variables?.id === c.id}
                  onClick={() => updateCity.mutate({ id: c.id, body: { isActive: !c.isActive } })}
                >
                  {c.isActive ? 'Pause' : 'Activate'}
                </Button>
                <Button
                  className="h-8 px-2.5 text-xs"
                  variant="danger"
                  onClick={() => setDeleteCityTarget(c)}
                  aria-label={`Delete ${c.name}`}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      </Modal>

      <ConfirmModal
        open={!!deleteCityTarget}
        onClose={() => setDeleteCityTarget(null)}
        title={`Delete ${deleteCityTarget?.name ?? 'city'}?`}
        message="This permanently removes the city and any empty zones inside it. Cities with restaurants, riders, or orders cannot be deleted."
        confirmLabel="Delete city"
        variant="danger"
        loading={deleteCity.isPending}
        onConfirm={() => {
          if (!deleteCityTarget) return;
          const target = deleteCityTarget;
          deleteCity.mutate(target.id, {
            onSuccess: () => {
              if (cityId === target.id) select('');
              setDeleteCityTarget(null);
            },
          });
        }}
      />

      <ConfirmModal
        open={!!deleteZoneTarget}
        onClose={() => setDeleteZoneTarget(null)}
        title={`Delete ${deleteZoneTarget?.name ?? 'zone'}?`}
        message="This permanently removes the zone polygon. Zones referenced by restaurants or orders cannot be deleted."
        confirmLabel="Delete zone"
        variant="danger"
        loading={deleteZone.isPending}
        onConfirm={() => {
          if (!deleteZoneTarget) return;
          const target = deleteZoneTarget;
          deleteZone.mutate(target.id, {
            onSuccess: () => {
              if (selectedId === target.id) setSelectedId(null);
              setDeleteZoneTarget(null);
            },
          });
        }}
      />
    </RoleGate>
  );
}

function ZoneEditor({
  zone,
  saving,
  canDelete,
  onSave,
  onDelete,
}: {
  zone: Zone;
  saving: boolean;
  canDelete: boolean;
  onSave: (body: Parameters<typeof adminPlatformUpdateZone>[1]) => void;
  onDelete: () => void;
}) {
  const [f, setF] = useState({
    name: zone.name,
    surge: String(zone.surgeMultiplier),
    base: String(zone.deliveryBaseFeePaise / 100),
    baseKm: String(zone.deliveryBaseKm),
    perKm: String(zone.deliveryPerKmPaise / 100),
    platform: String(zone.platformFeePaise / 100),
    freeAbove: zone.freeDeliveryAbovePaise ? String(zone.freeDeliveryAbovePaise / 100) : '',
    rain: zone.rainMode ? 'on' : 'off',
    active: zone.isActive ? 'on' : 'off',
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const paise = (v: string) => Math.round(Number(v) * 100);

  return (
    <div className="mt-3 grid grid-cols-2 gap-2 border-t border-border pt-3">
      <div className="col-span-2">
        <Input label="Zone name" value={f.name} onChange={set('name')} />
      </div>
      <Input label="Surge ×" type="number" step="0.1" min="1" max="3" value={f.surge} onChange={set('surge')} />
      <Select label="Rain mode" value={f.rain} onChange={set('rain')} options={[{ value: 'off', label: 'Off' }, { value: 'on', label: 'On (+₹20)' }]} />
      <Input label="Base fee ₹" type="number" value={f.base} onChange={set('base')} />
      <Input label="Base km" type="number" step="0.5" value={f.baseKm} onChange={set('baseKm')} />
      <Input label="Per km ₹" type="number" value={f.perKm} onChange={set('perKm')} />
      <Input label="Platform fee ₹" type="number" value={f.platform} onChange={set('platform')} />
      <Input label="Free delivery above ₹" type="number" value={f.freeAbove} onChange={set('freeAbove')} placeholder="none" />
      <Select label="Zone" value={f.active} onChange={set('active')} options={[{ value: 'on', label: 'Active' }, { value: 'off', label: 'Paused' }]} />
      <div className="col-span-2 flex gap-2">
        <Button
          className="flex-1"
          loading={saving}
          disabled={f.name.trim().length < 2}
          onClick={() =>
            onSave({
              name: f.name.trim(),
              surgeMultiplier: Number(f.surge),
              rainMode: f.rain === 'on',
              isActive: f.active === 'on',
              deliveryBaseFeePaise: paise(f.base),
              deliveryBaseKm: Number(f.baseKm),
              deliveryPerKmPaise: paise(f.perKm),
              platformFeePaise: paise(f.platform),
              freeDeliveryAbovePaise: f.freeAbove ? paise(f.freeAbove) : null,
            })
          }
        >
          Save pricing
        </Button>
        {canDelete ? (
          <Button type="button" variant="danger" onClick={onDelete} aria-label={`Delete ${zone.name}`}>
            <Trash2 className="size-4" />
          </Button>
        ) : null}
      </div>
    </div>
  );
}

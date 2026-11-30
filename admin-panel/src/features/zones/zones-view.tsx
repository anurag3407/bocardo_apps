'use client';

import type { Map as MapboxMap } from 'mapbox-gl';
import { Plus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, Card, ErrorNote, Input, Modal, PageHeader, RoleGate, Select } from '@/components/ui';
import {
  adminPlatformCreateCity,
  adminPlatformCreateZone,
  adminPlatformUpdateZone,
  useAdminPlatformZones,
} from '@/core/api/generated/admin/admin';
import type { Zone } from '@/core/api/generated/model';
import { can } from '@/core/auth/claims';
import { useAdmin } from '@/core/auth/use-admin';
import { useCityScope } from '@/features/common/city-picker';
import { MapView } from '@/features/common/mapbox-map';
import { useAction } from '@/features/common/use-action';
import { formatPaise } from '@/lib/format';

const COLORS = ['#0596d1', '#15924f', '#7c3aed', '#e08a00', '#e03a45', '#0b1b26'];

/** Serviceability polygons + live pricing levers (surge, rain mode, fees). */
export function ZonesView() {
  const { role } = useAdmin();
  const { cityId, picker, cities } = useCityScope();
  const zones = useAdminPlatformZones({ cityId });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = zones.data?.find((z) => z.id === selectedId) ?? null;

  const [cityModalOpen, setCityModalOpen] = useState(false);
  const [newCityName, setNewCityName] = useState('');
  const [newCityTz, setNewCityTz] = useState('Asia/Kolkata');

  const [drawnCoords, setDrawnCoords] = useState<number[][][] | null>(null);
  const [newZoneName, setNewZoneName] = useState('');
  const [newZoneCityId, setNewZoneCityId] = useState('');
  const drawRef = useRef<{ deleteAll: () => void } | null>(null);
  const cityRef = useRef({ cityId, cities });
  useEffect(() => {
    cityRef.current = { cityId, cities };
  }, [cityId, cities]);

  const createCity = useAction(adminPlatformCreateCity, { successMessage: 'City created' });
  const create = useAction(adminPlatformCreateZone, { successMessage: 'Zone created' });
  const update = useAction(
    (a: { id: string; body: Parameters<typeof adminPlatformUpdateZone>[1] }) => adminPlatformUpdateZone(a.id, a.body),
    { successMessage: 'Zone updated' },
  );

  const polygons = useMemo(
    () => (zones.data ?? []).map((z, i) => ({ id: z.id, coordinates: z.boundary.coordinates, color: COLORS[i % COLORS.length] })),
    [zones.data],
  );
  const first = zones.data?.[0]?.boundary.coordinates[0]?.[0];

  const attachDraw = async (map: MapboxMap) => {
    const { default: MapboxDraw } = await import('@mapbox/mapbox-gl-draw');
    const draw = new MapboxDraw({ displayControlsDefault: false, controls: { polygon: true, trash: true } });
    drawRef.current = draw;
    map.addControl(draw as never, 'top-left');
    map.on('draw.create', (e: { features: { geometry: { coordinates: number[][][] } }[] }) => {
      const coordinates = e.features[0]?.geometry?.coordinates;
      if (!coordinates) return;
      setDrawnCoords(coordinates);
      setNewZoneName('');
      setNewZoneCityId(cityRef.current.cityId ?? cityRef.current.cities[0]?.id ?? '');
    });
  };

  const closeZoneModal = () => {
    setDrawnCoords(null);
    drawRef.current?.deleteAll();
  };

  return (
    <RoleGate allowed={['ops']}>
      <PageHeader
        title="Zones & pricing"
        subtitle="Draw a polygon (top-left tool) to add a serviceable zone"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {can(role) ? (
              <Button variant="secondary" onClick={() => setCityModalOpen(true)}>
                <Plus className="size-4" /> Add city
              </Button>
            ) : null}
            {picker}
          </div>
        }
      />
      <ErrorNote error={zones.error} />
      <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
        <MapView polygons={polygons} center={first ? { lng: first[0], lat: first[1] } : undefined} zoom={12} height={560} onReady={attachDraw} />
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
              {selected?.id === z.id ? <ZoneEditor zone={z} saving={update.isPending} onSave={(body) => update.mutate({ id: z.id, body })} /> : null}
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
    </RoleGate>
  );
}

function ZoneEditor({ zone, saving, onSave }: { zone: Zone; saving: boolean; onSave: (body: Parameters<typeof adminPlatformUpdateZone>[1]) => void }) {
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
      <Button
        className="col-span-2"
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
    </div>
  );
}

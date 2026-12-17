import { useQueryClient } from '@tanstack/react-query';
import * as Crypto from 'expo-crypto';
import { router, usePreventRemove } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, TouchableOpacity, View } from 'react-native';
import { errorMessage } from '@/core/api/api-error';
import { addressesCreate, getAddressesListQueryKey } from '@/core/api/generated/addresses/addresses';
import type { CreateAddressDtoLabel } from '@/core/api/generated/model';
import { currentLocation } from '@/core/location/current-location';
import { DeliveryMap } from '@/core/maps/delivery-map';
import {
  autocompletePlaces,
  getPlaceDetails,
  reverseGeocode,
  type PlacePrediction,
} from '@/core/maps/geocoding';
import { useDeliveryLocation } from '@/features/location/delivery-location-store';
import {
  Button,
  Card,
  Chip,
  Icon,
  Input,
  radius,
  Row,
  Screen,
  spacing,
  Text,
  useTheme,
  type IconName,
} from '@/ui';
import { track } from '@/core/telemetry';

const LABELS: CreateAddressDtoLabel[] = ['home', 'work', 'other'];
const LABEL_ICONS: Record<CreateAddressDtoLabel, IconName> = {
  home: 'home',
  work: 'briefcase',
  other: 'location',
};
const MAP_HEIGHT = 260;

/** Pin-on-map address entry with debounced Google Places Autocomplete. */
export function AddAddressScreen() {
  const t = useTheme();
  const qc = useQueryClient();
  const deliveryLocation = useDeliveryLocation((s) => s.location);
  const setLocation = useDeliveryLocation((s) => s.set);
  const [pin, setPin] = useState<{ lat: number; lng: number } | null>(null);
  const [form, setForm] = useState({
    line1: '',
    line2: '',
    landmark: '',
    city: '',
    pincode: '',
    label: 'home' as CreateAddressDtoLabel,
    edited: {} as Record<string, boolean>,
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [locating, setLocating] = useState(true);
  const [resolving, setResolving] = useState(false);
  const [camera, setCamera] = useState<typeof pin>(null);
  const [noMatches, setNoMatches] = useState(false);
  const manual = useRef(false);
  const creating = useRef(false);
  const disableBack = usePreventRemove(saving);

  // Address search states (Session Token optimization)
  const [sessionToken, setSessionToken] = useState(() => Crypto.randomUUID());
  const [searchQuery, setSearchQuery] = useState('');
  const [predictions, setPredictions] = useState<PlacePrediction[]>([]);
  const pinRef = useRef(pin);
  useEffect(() => {
    pinRef.current = pin;
  }, [pin]);
  // newest search wins; a slow older response must not repopulate the list
  const searchSeq = useRef(0);
  // a pin set from a chosen place already has its address, so reverse geocoding it is wasted spend
  const skipReverseFor = useRef<{ lat: number; lng: number } | null>(null);

  useEffect(() => {
    let current = true;
    void currentLocation().catch(() => deliveryLocation ? { lat: deliveryLocation.lat, lng: deliveryLocation.lng } : null)
      .then((coords) => {
        if (!current) return;
        setLocating(false);
        if (!manual.current && coords) {
          setCamera(coords);
          setPin(coords);
        }
      });
    return () => { current = false; };
  }, [deliveryLocation]);

  const movePin = (next: NonNullable<typeof pin>) => {
    // Only a deliberate map gesture can select a point if GPS is unavailable.
    manual.current = true;
    if (resolving || saving) return;
    setPin((previous) => {
      if (previous && Math.abs(previous.lat - next.lat) < 0.00002 && Math.abs(previous.lng - next.lng) < 0.00002) return previous;
      return next;
    });
  };

  // Prefill address components when the user moves the map pin (debounced 600ms)
  useEffect(() => {
    if (!pin) return;
    if (skipReverseFor.current?.lat === pin.lat && skipReverseFor.current?.lng === pin.lng) {
      skipReverseFor.current = null;
      return;
    }
    let current = true;
    const timer = setTimeout(async () => {
      const place = await reverseGeocode(pin.lat, pin.lng).catch(() => null);
      if (place && current) {
        setForm((f) => ({
          ...f,
          line2: f.edited.line2 ? f.line2 : place.label.slice(0, 200),
          city: f.edited.city ? f.city : (place.city ?? '').slice(0, 80),
          pincode: f.edited.pincode ? f.pincode : place.pincode ?? '',
        }));
      }
    }, 600);
    return () => { current = false; clearTimeout(timer); };
  }, [pin]);

  // Debounced so each pause in typing is one billable request, not each keystroke
  useEffect(() => {
    const q = searchQuery.trim();
    const seq = ++searchSeq.current;
    if (q.length < 3) {
      const timer = setTimeout(() => {
        if (seq === searchSeq.current) setPredictions([]);
      }, 0);
      return () => clearTimeout(timer);
    }
    const timer = setTimeout(async () => {
      const hits = await autocompletePlaces(q, sessionToken, pinRef.current ?? undefined);
      if (seq === searchSeq.current) {
        setPredictions(hits);
        setNoMatches(hits.length === 0);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [searchQuery, sessionToken]);

  const selectPlace = async (p: PlacePrediction) => {
    if (resolving || saving) return;
    manual.current = true;
    setResolving(true);
    searchSeq.current++;
    setPredictions([]);
    setSearchQuery('');
    const details = await getPlaceDetails(p.placeId, sessionToken);
    // Place Details closes the billing session, so the next search needs a new token
    setSessionToken(Crypto.randomUUID());
    setResolving(false);
    if (details) {
      setError(null);
      setCamera({ lat: details.lat, lng: details.lng });
      skipReverseFor.current = { lat: details.lat, lng: details.lng };
      setPin({ lat: details.lat, lng: details.lng });
      // line1 stays empty: the flat / house number has to come from the customer
      setForm((f) => ({
        ...f,
        edited: {},
        line2: details.label.slice(0, 200),
        city: (details.city ?? '').slice(0, 80),
        pincode: details.pincode ?? '',
      }));
    } else {
      setError('Could not locate that place. Please search again or move the map pin.');
      setPin(null);
    }
  };

  const save = async () => {
    if (!pin || resolving || creating.current || searchQuery.trim()) return;
    if (form.pincode && !/^\d{6}$/.test(form.pincode)) return setError('Enter a 6-digit pincode.');
    if (form.line1.trim().length < 3)
      return setError('Enter your flat / house number and building');
    creating.current = true;
    setSaving(true);
    setError(null);
    try {
      const created = await addressesCreate({
        label: form.label,
        line1: form.line1.trim(),
        line2: form.line2 || null,
        landmark: form.landmark || null,
        city: form.city || null,
        pincode: /^\d{6}$/.test(form.pincode) ? form.pincode : null,
        lat: pin.lat,
        lng: pin.lng,
        isDefault: false,
      });
      track('address_added', { label: form.label, serviceable: created.serviceable, city: form.city || null });
      await qc.invalidateQueries({ queryKey: getAddressesListQueryKey() });
      // Never fall back to a different delivery address after creating this one.
      setLocation({
        addressId: created.id,
        label: form.label === 'other' ? created.line1 : form.label[0].toUpperCase() + form.label.slice(1),
        lat: created.lat,
        lng: created.lng,
      });
      setSaving(false);
      disableBack();
      router.back();
      if (!created.serviceable) {
        Alert.alert('Address saved', 'This address is outside our delivery area. Select a different address to order.');
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      creating.current = false;
      setSaving(false);
    }
  };

  const field = (key: Exclude<keyof typeof form, 'edited'>) => ({
    value: form[key],
    onChangeText: (v: string) => {
      setForm((f) => ({ ...f, [key]: v, edited: { ...f.edited, [key]: true } }));
    },
  });

  return (
    <Screen
      scroll
      busy={saving}
      edges={['bottom']}
      footer={
        <Button
          title="Save address"
          icon="checkmark"
          size="lg"
          loading={saving}
          disabled={!pin || resolving || !!searchQuery.trim()}
          onPress={save}
        />
      }
    >
      {/* ── Google Places Autocomplete Search Bar ──────────────────────── */}
      <View style={{ gap: spacing.xs, zIndex: 10 }}>
        <Input
          label="Search society, building, or area"
          icon="search-outline"
          placeholder="e.g. Sector 14, Green Park, Main Road"
          value={searchQuery}
          editable={!resolving}
          onChangeText={(text) => { setNoMatches(false); setSearchQuery(text); }}
          hint={resolving ? 'Locating the address…' : noMatches && searchQuery.trim() ? 'No match. Try another search or clear it and position the map.' : undefined}
          trailing={
            searchQuery ? (
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Clear address search" hitSlop={10} onPress={() => setSearchQuery('')}>
                <Icon name="close-circle" size={18} color={t.textMuted} />
              </TouchableOpacity>
            ) : undefined
          }
        />
        {predictions.length > 0 ? (
          <Card style={styles.dropdown}>
            {predictions.map((p) => (
              <TouchableOpacity
                key={p.placeId}
                accessibilityRole="button"
                style={[styles.dropdownItem, { borderBottomColor: t.border }]}
                onPress={() => void selectPlace(p)}
              >
                <Row gap={spacing.sm}>
                  <Icon name="location-outline" size={18} color={t.brand} />
                  <View style={{ flex: 1 }}>
                    <Text variant="subheading" numberOfLines={1}>
                      {p.mainText}
                    </Text>
                    {p.secondaryText ? (
                      <Text variant="caption" muted numberOfLines={1}>
                        {p.secondaryText}
                      </Text>
                    ) : null}
                  </View>
                </Row>
              </TouchableOpacity>
            ))}
          </Card>
        ) : null}
      </View>

      {/* ── Interactive Map Pin Picker ───────────────────────────────── */}
      {pin || !locating ? (
        <View style={{ gap: spacing.sm }}>
          <View style={styles.map}>
            <DeliveryMap
              center={camera ?? undefined}
              zoom={16}
              markers={[]}
              height={MAP_HEIGHT}
              onCenterChanged={movePin}
              showUserLocation
            />
            {/* Fixed pin in center of map */}
            <View pointerEvents="none" style={styles.pinWrap}>
              <View style={[styles.tooltip, { backgroundColor: t.ink }]}>
                <Text variant="caption" color={t.textInverse} style={{ fontWeight: '700' }}>
                  {pin ? 'Order will be delivered here' : 'Search or drag to set a pin'}
                </Text>
              </View>
              <Icon name="location" size={40} color={t.brand} />
            </View>
          </View>
          <Row gap={spacing.xs} justify="center">
            <Icon name="hand-left-outline" size={14} color={t.textMuted} />
            <Text variant="caption" muted style={{ flexShrink: 1 }}>
              Move the map to place the pin at your door
            </Text>
          </Row>
        </View>
      ) : null}

      {/* ── Address Details Form ─────────────────────────────────────── */}
      <Input label="Flat / house no., building *" icon="business-outline" maxLength={200} {...field('line1')} />
      <Input label="Area / street" icon="map-outline" maxLength={200} {...field('line2')} />
      <Input
        label="Landmark"
        icon="flag-outline"
        placeholder="e.g. Near City Mall"
        maxLength={120}
        {...field('landmark')}
      />
      <Row style={{ alignItems: 'flex-start' }}>
        <View style={{ flex: 1 }}>
          <Input label="City" maxLength={80} {...field('city')} />
        </View>
        <View style={{ flex: 1 }}>
          <Input
            label="Pincode"
            keyboardType="number-pad"
            maxLength={6}
            {...field('pincode')}
          />
        </View>
      </Row>
      <View style={{ gap: spacing.sm }}>
        <Text variant="label" muted>
          Save as
        </Text>
        <Row style={{ flexWrap: 'wrap' }}>
          {LABELS.map((l) => (
            <Chip
              key={l}
              label={l[0].toUpperCase() + l.slice(1)}
              icon={LABEL_ICONS[l]}
              active={form.label === l}
              onPress={() => setForm((f) => ({ ...f, label: l }))}
            />
          ))}
        </Row>
      </View>
      {error ? (
        <Row gap={spacing.sm}>
          <Icon name="alert-circle" size={16} color={t.dangerText} />
          <Text color={t.dangerText} style={{ flex: 1 }}>
            {error}
          </Text>
        </Row>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  map: { borderRadius: radius.lg, overflow: 'hidden' },
  pinWrap: {
    position: 'absolute',
    top: MAP_HEIGHT / 2 - 74,
    left: 0,
    right: 0,
    alignItems: 'center',
    gap: 2,
  },
  tooltip: {
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
  },
  dropdown: {
    marginTop: -spacing.xs,
    borderRadius: radius.md,
    overflow: 'hidden',
    padding: 0,
  },
  dropdownItem: {
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});

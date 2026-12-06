import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { daysInMonth, formatDisplayDate, isValidIsoDate, MONTH_LABELS } from './date-utils';
import { Button } from './Button';
import { Icon, IconButton, type IconName } from './Icon';
import { Row } from './States';
import { Text } from './Text';
import { radius, spacing, useTheme } from './theme';

const MONTHS = MONTH_LABELS;
const ITEM_HEIGHT = 44;

export interface DateFieldProps {
  label?: string;
  value: string;
  onChange: (isoDate: string) => void;
  placeholder?: string;
  hint?: string;
  error?: string | null;
  icon?: IconName;
  /** Inclusive lower bound (`YYYY-MM-DD`). */
  minDate?: string;
  /** Inclusive upper bound (`YYYY-MM-DD`). */
  maxDate?: string;
  /** Initial year shown when `value` is empty. */
  defaultYear?: number;
  /** Order years top-to-bottom (`desc` is best for DOB; `asc` for future expiry dates). */
  yearOrder?: 'asc' | 'desc';
  sheetTitle?: string;
  sheetSubtitle?: string;
}

type DateParts = { year: number; month: number; day: number };

function toIso({ year, month, day }: DateParts): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseIsoParts(value: string): DateParts | null {
  if (!isValidIsoDate(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  return { year, month, day };
}

function clampParts(parts: DateParts, minDate?: string, maxDate?: string): DateParts {
  const min = minDate ? parseIsoParts(minDate) : null;
  const max = maxDate ? parseIsoParts(maxDate) : null;
  let { year, month, day } = parts;
  if (min && year < min.year) year = min.year;
  if (max && year > max.year) year = max.year;
  month = Math.max(1, Math.min(12, month));
  day = Math.max(1, Math.min(daysInMonth(year, month), day));

  let iso = toIso({ year, month, day });
  if (minDate && iso < minDate && min) return min;
  if (maxDate && iso > maxDate && max) return max;
  return { year, month, day };
}

/**
 * Pure-JS date selector using Day / Named-Month / Year columns in a bottom sheet.
 * Stores canonical `YYYY-MM-DD` while displaying `DD MMM YYYY` so month/day swaps
 * and non-existent calendar dates (e.g. Feb 30 or month 25) cannot be entered.
 */
export function DateField({
  label,
  value,
  onChange,
  placeholder = 'Select date',
  hint,
  error,
  icon = 'calendar-outline',
  minDate,
  maxDate,
  defaultYear,
  yearOrder = 'asc',
  sheetTitle,
  sheetSubtitle,
}: DateFieldProps) {
  const t = useTheme();
  const [open, setOpen] = useState(false);

  const minParts = useMemo(() => (minDate ? parseIsoParts(minDate) : null), [minDate]);
  const maxParts = useMemo(() => (maxDate ? parseIsoParts(maxDate) : null), [maxDate]);
  const currentYear = new Date().getFullYear();
  const minYear = minParts?.year ?? currentYear - 100;
  const maxYear = maxParts?.year ?? currentYear + 30;

  const initialParts = (): DateParts => {
    const existing = parseIsoParts(value);
    if (existing) return clampParts(existing, minDate, maxDate);
    const seedYear = Math.max(minYear, Math.min(maxYear, defaultYear ?? currentYear));
    return clampParts({ year: seedYear, month: 1, day: 1 }, minDate, maxDate);
  };

  const [draft, setDraft] = useState<DateParts>(initialParts);

  const dayRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const monthRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const yearRef = useRef<ComponentRef<typeof ScrollView>>(null);

  const years = useMemo(() => {
    const list: number[] = [];
    for (let y = minYear; y <= maxYear; y++) list.push(y);
    return yearOrder === 'desc' ? list.reverse() : list;
  }, [minYear, maxYear, yearOrder]);

  const maxDays = daysInMonth(draft.year, draft.month);
  const days = useMemo(() => Array.from({ length: maxDays }, (_, i) => i + 1), [maxDays]);

  const isMonthDisabled = (m: number) => {
    const startIso = toIso({ year: draft.year, month: m, day: 1 });
    const endIso = toIso({ year: draft.year, month: m, day: daysInMonth(draft.year, m) });
    if (minDate && endIso < minDate) return true;
    if (maxDate && startIso > maxDate) return true;
    return false;
  };

  const isDayDisabled = (d: number) => {
    const iso = toIso({ year: draft.year, month: draft.month, day: d });
    if (minDate && iso < minDate) return true;
    if (maxDate && iso > maxDate) return true;
    return false;
  };

  const openPicker = () => {
    setDraft(initialParts());
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const next = initialParts();
    const timer = setTimeout(() => {
      dayRef.current?.scrollTo({ y: Math.max(0, (next.day - 1) * ITEM_HEIGHT - ITEM_HEIGHT * 1.5), animated: false });
      monthRef.current?.scrollTo({ y: Math.max(0, (next.month - 1) * ITEM_HEIGHT - ITEM_HEIGHT * 1.5), animated: false });
      const yIdx = years.indexOf(next.year);
      if (yIdx >= 0) {
        yearRef.current?.scrollTo({ y: Math.max(0, yIdx * ITEM_HEIGHT - ITEM_HEIGHT * 1.5), animated: false });
      }
    }, 40);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const selectYear = (year: number) => setDraft((prev) => clampParts({ ...prev, year }, minDate, maxDate));
  const selectMonth = (month: number) => {
    if (isMonthDisabled(month)) return;
    setDraft((prev) => clampParts({ ...prev, month }, minDate, maxDate));
  };
  const selectDay = (day: number) => {
    if (isDayDisabled(day)) return;
    setDraft((prev) => clampParts({ ...prev, day }, minDate, maxDate));
  };

  const confirm = () => {
    onChange(toIso(draft));
    setOpen(false);
  };

  const hasValue = isValidIsoDate(value);
  const borderColor = error ? t.danger : open ? t.brand : t.border;

  return (
    <View style={{ gap: spacing.xs + 2 }}>
      {label ? <Text variant="label" muted>{label}</Text> : null}
      <Pressable
        onPress={openPicker}
        accessibilityRole="button"
        accessibilityLabel={label ? `${label}: ${hasValue ? formatDisplayDate(value) : placeholder}` : placeholder}
        accessibilityHint={error ?? hint}
        style={({ pressed }) => [
          styles.field,
          { borderColor, backgroundColor: pressed || open ? t.surfaceRaised : t.surface },
        ]}>
        <Icon name={icon} size={18} color={open ? t.brandText : t.textSubtle} />
        <Text
          variant="body"
          color={hasValue ? t.text : t.textSubtle}
          style={styles.valueText}
          numberOfLines={1}>
          {hasValue ? formatDisplayDate(value) : placeholder}
        </Text>
        <Icon name="chevron-down" size={18} color={t.textSubtle} />
      </Pressable>
      {error ? (
        <View style={styles.message} accessibilityLiveRegion="polite" accessibilityRole="alert">
          <Icon name="alert-circle" size={14} color={t.dangerText} />
          <Text variant="caption" color={t.dangerText} style={{ flex: 1 }}>{error}</Text>
        </View>
      ) : hint ? (
        <Text variant="caption" subtle>{hint}</Text>
      ) : null}

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <View style={[styles.backdrop, { backgroundColor: t.overlay }]}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setOpen(false)}
            accessibilityLabel="Close date picker"
          />
          <SafeAreaView edges={['bottom']} style={[styles.sheet, { backgroundColor: t.background }]}>
            <Row justify="space-between" style={{ alignItems: 'center' }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="title" style={{ fontSize: 20 }}>{sheetTitle ?? label ?? 'Select Date'}</Text>
                <Text variant="caption" muted>
                  {sheetSubtitle ?? 'Choose day, month, and year'}
                </Text>
              </View>
              <IconButton name="close" label="Close" onPress={() => setOpen(false)} size={34} />
            </Row>

            <View style={[styles.previewPill, { backgroundColor: t.brandSoft, borderColor: t.border }]}>
              <Icon name="calendar" size={18} color={t.brandText} />
              <Text variant="subheading" color={t.brandText} style={{ fontWeight: '700' }}>
                {formatDisplayDate(toIso(draft))}
              </Text>
            </View>

            <Row gap={spacing.sm} style={styles.columnsHeader}>
              <Text variant="caption" muted style={styles.colHeader}>DAY</Text>
              <Text variant="caption" muted style={[styles.colHeader, { flex: 1.2 }]}>MONTH</Text>
              <Text variant="caption" muted style={styles.colHeader}>YEAR</Text>
            </Row>

            <Row gap={spacing.sm} style={styles.columns}>
              <ScrollView
                ref={dayRef}
                showsVerticalScrollIndicator={false}
                style={[styles.column, { backgroundColor: t.surface, borderColor: t.border }]}>
                {days.map((d) => {
                  const active = draft.day === d;
                  const disabled = isDayDisabled(d);
                  return (
                    <Pressable
                      key={d}
                      disabled={disabled}
                      onPress={() => selectDay(d)}
                      style={[
                        styles.cell,
                        active && { backgroundColor: t.brandSoft },
                        disabled && { opacity: 0.3 },
                      ]}>
                      <Text
                        variant="label"
                        color={active ? t.brandText : t.text}
                        style={{ fontWeight: active ? '800' : '500', fontSize: 15 }}>
                        {String(d).padStart(2, '0')}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              <ScrollView
                ref={monthRef}
                showsVerticalScrollIndicator={false}
                style={[styles.column, { flex: 1.2, backgroundColor: t.surface, borderColor: t.border }]}>
                {MONTHS.map((name, idx) => {
                  const m = idx + 1;
                  const active = draft.month === m;
                  const disabled = isMonthDisabled(m);
                  return (
                    <Pressable
                      key={name}
                      disabled={disabled}
                      onPress={() => selectMonth(m)}
                      style={[
                        styles.cell,
                        active && { backgroundColor: t.brandSoft },
                        disabled && { opacity: 0.3 },
                      ]}>
                      <Text
                        variant="label"
                        color={active ? t.brandText : t.text}
                        style={{ fontWeight: active ? '800' : '500', fontSize: 15 }}>
                        {name}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              <ScrollView
                ref={yearRef}
                showsVerticalScrollIndicator={false}
                style={[styles.column, { backgroundColor: t.surface, borderColor: t.border }]}>
                {years.map((y) => {
                  const active = draft.year === y;
                  return (
                    <Pressable
                      key={y}
                      onPress={() => selectYear(y)}
                      style={[styles.cell, active && { backgroundColor: t.brandSoft }]}>
                      <Text
                        variant="label"
                        color={active ? t.brandText : t.text}
                        style={{ fontWeight: active ? '800' : '500', fontSize: 15 }}>
                        {y}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </Row>

            <Row gap={spacing.sm}>
              <Button
                title="Cancel"
                kind="secondary"
                size="lg"
                style={{ flex: 1 }}
                onPress={() => setOpen(false)}
              />
              <Button
                title="Confirm Date"
                icon="checkmark"
                size="lg"
                style={{ flex: 2 }}
                onPress={confirm}
              />
            </Row>
          </SafeAreaView>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1.5,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    minHeight: 52,
  },
  valueText: { flex: 1, fontSize: 16, paddingVertical: spacing.md },
  message: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    padding: spacing.lg,
    gap: spacing.md,
  },
  previewPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm + 2,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  columnsHeader: { paddingHorizontal: spacing.xs },
  colHeader: { flex: 1, textAlign: 'center', fontWeight: '700', letterSpacing: 0.6 },
  columns: { height: 220 },
  column: {
    flex: 1,
    borderRadius: radius.md,
    borderWidth: 1,
    overflow: 'hidden',
  },
  cell: {
    height: ITEM_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

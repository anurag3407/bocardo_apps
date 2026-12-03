import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';
import type { RestaurantCard as Restaurant } from '@/core/api/generated/model';
import { formatDistance, formatPaise } from '@/lib/format';
import { Badge, Card, Icon, radius, RatingBadge, Row, spacing, Text, useTheme } from '@/ui';

const CLOSED_LABEL: Record<string, string> = {
  OUTSIDE_HOURS: 'Closed now',
  BUSY: 'Not accepting orders right now',
  PAUSED: 'Temporarily closed',
  INACTIVE: 'Unavailable',
};

/** Photo-first card for the home feed (big cover, name + rating, one meta line). `compact` is the thumbnail row used in search. */
export function RestaurantCard({ restaurant: r, onPress, compact }: { restaurant: Restaurant; onPress: () => void; compact?: boolean }) {
  const t = useTheme();
  const closed = !r.isOpen && r.closedReason ? CLOSED_LABEL[r.closedReason] : null;

  if (compact) {
    return (
      <Card padded={false} onPress={onPress} style={[styles.compact, !r.isOpen && { opacity: 0.6 }]}>
        <Cover uri={r.coverImageUrl} style={styles.thumb} />
        <View style={{ flex: 1, gap: 3, justifyContent: 'center' }}>
          <Text variant="subheading" numberOfLines={1}>{r.name}</Text>
          <Row gap={6}>
            {r.ratingCount > 0 ? <RatingBadge value={r.ratingAvg} size="sm" /> : <Badge label="New" tone="brand" />}
            <Text variant="caption" muted>{r.etaMinutes} min · {formatDistance(r.distanceM)}</Text>
          </Row>
          <Text variant="caption" muted numberOfLines={1}>{r.cuisines.join(', ')}</Text>
          {closed ? <Text variant="caption" color={t.dangerText}>{closed}</Text> : null}
        </View>
      </Card>
    );
  }

  const tag = r.cuisines.slice(0, 2).join(' · ');
  return (
    <Card padded={false} onPress={onPress} style={styles.card} accessibilityLabel={`${r.name}, ${r.cuisines.join(', ')}, ${etaRange(r.etaMinutes)}`}>
      <View>
        <Cover uri={r.coverImageUrl} style={styles.cover} />
        {r.isVegOnly || tag ? (
          <View style={styles.tag}>
            {r.isVegOnly ? <View style={[styles.vegDot, { borderColor: t.lime }]}><View style={[styles.vegDotInner, { backgroundColor: t.lime }]} /></View> : null}
            <Text variant="label" color="#FFFFFF" numberOfLines={1}>{r.isVegOnly ? `Pure veg${tag ? ` · ${tag}` : ''}` : tag}</Text>
          </View>
        ) : null}
        {closed ? (
          <View style={[StyleSheet.absoluteFill, styles.closed, { backgroundColor: t.overlay }]}>
            <Text variant="subheading" color={t.textInverse}>{closed}</Text>
          </View>
        ) : null}
      </View>
      <View style={styles.body}>
        <Row justify="space-between" gap={spacing.md}>
          <Text variant="heading" numberOfLines={1} style={styles.name}>{r.name}</Text>
          {r.ratingCount > 0 ? <RatingBadge value={r.ratingAvg} size="lg" /> : <Badge label="New" tone="brand" />}
        </Row>
        <Row gap={spacing.sm}>
          <Icon name="time-outline" size={15} color={t.successText} />
          <Text variant="label" muted>{etaRange(r.etaMinutes)}</Text>
          <Sep />
          <Text variant="label" muted>{formatDistance(r.distanceM)}</Text>
          {r.costForTwoPaise ? (
            <>
              <Sep />
              <Text variant="label" muted numberOfLines={1} style={{ flexShrink: 1 }}>{formatPaise(r.costForTwoPaise)} for two</Text>
            </>
          ) : null}
        </Row>
      </View>
    </Card>
  );
}

/** "25–30 mins": a range reads as an honest estimate rather than a promise. */
function etaRange(min: number) {
  return `${min}–${min + 5} mins`;
}

function Sep() {
  const t = useTheme();
  return <View style={{ width: StyleSheet.hairlineWidth * 2, height: 12, backgroundColor: t.border }} />;
}

function Cover({ uri, style }: { uri: string | null; style: object }) {
  const t = useTheme();
  return (
    <View style={[style, { backgroundColor: t.skySoft, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }]}>
      {uri ? <Image source={uri} style={StyleSheet.absoluteFill} contentFit="cover" transition={200} /> : <Icon name="restaurant" size={36} color={t.sky} />}
    </View>
  );
}

const CARD_RADIUS = 22;

const styles = StyleSheet.create({
  card: { borderRadius: CARD_RADIUS },
  // round the photo, not the card: overflow clipping would also clip the iOS shadow
  cover: { height: 210, borderTopLeftRadius: CARD_RADIUS, borderTopRightRadius: CARD_RADIUS },
  tag: { position: 'absolute', top: spacing.md, left: spacing.md, maxWidth: '75%', flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(11,27,38,0.72)', borderRadius: radius.sm, paddingHorizontal: spacing.sm, paddingVertical: 4 },
  vegDot: { width: 13, height: 13, borderWidth: 1.5, borderRadius: 3, alignItems: 'center', justifyContent: 'center' },
  vegDotInner: { width: 5, height: 5, borderRadius: 3 },
  closed: { alignItems: 'center', justifyContent: 'center', borderTopLeftRadius: CARD_RADIUS, borderTopRightRadius: CARD_RADIUS },
  body: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.lg, gap: 6 },
  name: { flex: 1, fontSize: 19, lineHeight: 24, fontWeight: '800' },
  compact: { flexDirection: 'row', gap: spacing.md, padding: spacing.sm },
  thumb: { width: 84, height: 84, borderRadius: radius.md },
});

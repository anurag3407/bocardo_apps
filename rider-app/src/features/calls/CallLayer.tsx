import * as Notifications from 'expo-notifications';
import { useEffect, useState } from 'react';
import { Animated, AppState, Easing, Modal, Pressable, StatusBar, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { voipIncoming } from '@/core/api/generated/calls/calls';
import { useSession } from '@/core/auth/session-store';
import { useCall } from '@/core/calls/call-store';
import { accept, decline, handleCallSignal, hangup, receiveIncoming, toggleMute, toggleSpeaker } from '@/core/calls/voip-engine';
import { useRealtime } from '@/core/realtime/use-realtime';
import { Avatar, Gradient, Icon, Text, type IconName } from '@/ui';
import { useCallTopics } from './call-topics';

/** Mount once while signed in: listens for call signals and renders the full-screen call UI. */
export function CallLayer() {
  const userId = useSession((s) => s.session?.user.id);
  const [extraTopic] = useCallTopics();
  useRealtime(userId ? `user:${userId}` : null, handleCallSignal);
  useRealtime(extraTopic ?? null, (event, payload) => event.startsWith('call.') && handleCallSignal(event, payload));

  // Answer / Decline from the notification shade (and cold start from a call notification)
  useEffect(() => {
    const onResponse = (r: Notifications.NotificationResponse) => {
      const data = r.notification.request.content.data as Record<string, string> | undefined;
      if (data?.type !== 'call' || !data.callId) return;
      if (r.actionIdentifier === 'decline') void decline(data.callId);
      else
        void receiveIncoming(data.callId).then(() => {
          if (r.actionIdentifier === 'answer') void accept();
        });
    };
    const last = Notifications.getLastNotificationResponse();
    if (last) onResponse(last);
    const sub = Notifications.addNotificationResponseReceivedListener(onResponse);
    return () => sub.remove();
  }, []);

  // polling fallback: on launch and every return to foreground, pick up a call still ringing
  useEffect(() => {
    const check = () =>
      void voipIncoming()
        .then((r) => r[0] && receiveIncoming(r[0].callId))
        .catch(() => undefined);
    check();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && check());
    return () => sub.remove();
  }, []);

  return <CallScreen />;
}

function CallScreen() {
  const call = useCall();
  const visible = call.phase !== 'idle';
  const elapsed = useElapsed(call.connectedAt);

  const status =
    call.phase === 'outgoing'
      ? call.callId
        ? 'Ringing…'
        : 'Calling…'
      : call.phase === 'incoming'
        ? 'Incoming Bocardo call'
        : call.phase === 'connecting'
          ? 'Connecting…'
          : call.phase === 'active'
            ? elapsed
            : (call.endedText ?? 'Call ended');

  return (
    <Modal visible={visible} animationType="slide" statusBarTranslucent presentationStyle="fullScreen" onRequestClose={() => undefined}>
      <StatusBar barStyle="light-content" />
      <Gradient name="dusk" vertical style={StyleSheet.absoluteFill} />
      <Gradient name="brand" style={[StyleSheet.absoluteFill, { opacity: 0.55 }]} />
      <SafeAreaView style={styles.root}>
        <View style={styles.top}>
          <View style={styles.secure}>
            <Icon name="lock-closed" size={12} color="rgba(255,255,255,0.85)" />
            <Text variant="caption" color="rgba(255,255,255,0.85)">Private call · numbers stay hidden</Text>
          </View>
        </View>

        <View style={styles.center}>
          <Pulse active={call.phase === 'incoming' || call.phase === 'outgoing'}>
            <Avatar name={call.peerName || 'Bocardo'} size={124} tone={call.peerRole === 'rider' ? 'lime' : call.peerRole === 'restaurant' ? 'sun' : 'sky'} />
          </Pulse>
          <Text variant="title" color="#FFFFFF" style={styles.name} numberOfLines={2}>{call.peerName}</Text>
          {call.orderShortCode ? <Text color="rgba(255,255,255,0.75)">Order #{call.orderShortCode}</Text> : null}
          <Text variant="label" color="#FFFFFF" style={styles.status} accessibilityLiveRegion="polite">{status}</Text>
        </View>

        {call.phase === 'incoming' ? (
          <View style={styles.incomingRow}>
            <RoundButton icon="close" label="Decline" color="#F0443A" onPress={() => void decline()} big />
            <RoundButton icon="call" label="Accept" color="#22C55E" onPress={() => void accept()} big />
          </View>
        ) : call.phase === 'ended' ? (
          <View style={styles.incomingRow} />
        ) : (
          <View style={styles.controls}>
            <View style={styles.controlRow}>
              <RoundButton icon={call.speaker ? 'volume-high' : 'volume-medium-outline'} label="Speaker" active={call.speaker} onPress={toggleSpeaker} />
              <RoundButton icon={call.muted ? 'mic-off' : 'mic-outline'} label={call.muted ? 'Unmute' : 'Mute'} active={call.muted} onPress={toggleMute} />
            </View>
            <RoundButton icon="call" label="End" color="#F0443A" onPress={() => void hangup()} big rotate />
          </View>
        )}
      </SafeAreaView>
    </Modal>
  );
}

function RoundButton({ icon, label, onPress, color, active, big, rotate }: { icon: IconName; label: string; onPress: () => void; color?: string; active?: boolean; big?: boolean; rotate?: boolean }) {
  const size = big ? 72 : 60;
  const bg = color ?? (active ? '#FFFFFF' : 'rgba(255,255,255,0.18)');
  const fg = color ? '#FFFFFF' : active ? '#0B1B26' : '#FFFFFF';
  return (
    <View style={styles.btnWrap}>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={active !== undefined ? { selected: active } : undefined}
        style={({ pressed }) => [{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 0.92 : 1 }, { rotate: rotate ? '135deg' : '0deg' }] }]}>
        <Icon name={icon} size={big ? 32 : 26} color={fg} />
      </Pressable>
      <Text variant="caption" color="rgba(255,255,255,0.9)">{label}</Text>
    </View>
  );
}

/** Soft expanding rings behind the avatar while ringing. */
function Pulse({ active, children }: { active: boolean; children: React.ReactNode }) {
  const [v] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!active) return;
    const loop = Animated.loop(Animated.timing(v, { toValue: 1, duration: 1600, easing: Easing.out(Easing.quad), useNativeDriver: true }));
    loop.start();
    return () => {
      loop.stop();
      v.setValue(0);
    };
  }, [active, v]);
  return (
    <View style={styles.pulse}>
      {active
        ? [0, 1].map((i) => (
            <Animated.View
              key={i}
              style={[
                styles.ring,
                {
                  opacity: v.interpolate({ inputRange: [0, 1], outputRange: [i ? 0.25 : 0.4, 0] }),
                  transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, i ? 1.9 : 1.5] }) }],
                },
              ]}
            />
          ))
        : null}
      {children}
    </View>
  );
}

function useElapsed(since: number | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!since) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [since]);
  if (!since) return '00:00';
  const s = Math.max(0, Math.floor((now - since) / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'space-between', paddingHorizontal: 24, paddingBottom: 28 },
  top: { alignItems: 'center', paddingTop: 12 },
  secure: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.12)' },
  center: { alignItems: 'center', gap: 6 },
  name: { marginTop: 28, fontSize: 28, lineHeight: 34, textAlign: 'center' },
  status: { marginTop: 10, fontSize: 16, opacity: 0.92, fontVariant: ['tabular-nums'] },
  pulse: { width: 124, height: 124, alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', width: 124, height: 124, borderRadius: 62, backgroundColor: '#FFFFFF' },
  incomingRow: { flexDirection: 'row', justifyContent: 'space-around', minHeight: 110 },
  controls: { alignItems: 'center', gap: 28 },
  controlRow: { flexDirection: 'row', gap: 56 },
  btnWrap: { alignItems: 'center', gap: 8 },
});

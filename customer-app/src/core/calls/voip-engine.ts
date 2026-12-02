import * as Notifications from 'expo-notifications';
import { Alert, PermissionsAndroid, Platform } from 'react-native';
import InCallManager from 'react-native-incall-manager';
import { mediaDevices, RTCPeerConnection, type MediaStream } from 'react-native-webrtc';
import { errorMessage, isApiError } from '../api/api-error';
import { voipAnswer, voipDecline, voipEnd, voipGet, voipOffer, voipStart } from '../api/generated/calls/calls';
import type { StartVoipCallDtoTarget, VoipCall } from '../api/generated/model';
import { IDLE, useCall } from './call-store';

/**
 * In-app (WebRTC) masked calling — no telecom provider, no phone numbers exchanged.
 *
 * Signalling goes through the Bocardo API, which relays it over private realtime topics and
 * rings the callee with a high-priority push. Media flows peer-to-peer, or via our own TURN
 * relay when NAT forbids it. ICE is gathered fully before an SDP is sent ("non-trickle"), so a
 * call is exactly one offer and one answer, which keeps signalling to a couple of requests.
 */

const ICE_GATHER_MAX_MS = 3500;
const POLL_MS = 2500;
const DISCONNECT_GRACE_MS = 8000;

type Pc = InstanceType<typeof RTCPeerConnection>;

let pc: Pc | null = null;
let stream: MediaStream | null = null;
let timers: ReturnType<typeof setTimeout>[] = [];
let poll: ReturnType<typeof setInterval> | null = null;
let current: VoipCall | null = null;
let answering = false;

const set = useCall.setState;
const busy = () => useCall.getState().phase !== 'idle' && useCall.getState().phase !== 'ended';

const END_TEXT: Record<string, string> = {
  completed: 'Call ended',
  declined: 'Call declined',
  missed: 'No answer',
  cancelled: 'Call cancelled',
  failed: 'Call failed — check your connection',
  timeout: 'No answer',
  taken: 'Answered on another device',
  busy: 'Line busy',
};

function later(fn: () => void, ms: number) {
  timers.push(setTimeout(fn, ms));
}

async function ensureMic(): Promise<boolean> {
  if (Platform.OS !== 'android') return true; // iOS prompts on first getUserMedia
  const r = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO, {
    title: 'Allow microphone',
    message: 'Bocardo needs the microphone for in-app calls. Your phone number is never shared.',
    buttonPositive: 'Allow',
  });
  if (r === PermissionsAndroid.RESULTS.GRANTED) return true;
  Alert.alert('Microphone blocked', 'Allow microphone access in Settings to make in-app calls.');
  return false;
}

function createPeer(call: VoipCall): Pc {
  const peer = new RTCPeerConnection({
    iceServers: call.iceServers.map((s) => ({ urls: s.urls, username: s.username, credential: s.credential })),
    iceTransportPolicy: 'all',
  });
  let dropTimer: ReturnType<typeof setTimeout> | null = null;
  peer.addEventListener('connectionstatechange', () => {
    const state = peer.connectionState;
    if (state === 'connected') {
      if (dropTimer) clearTimeout(dropTimer);
      dropTimer = null;
      if (useCall.getState().phase !== 'active') {
        set({ phase: 'active', connectedAt: Date.now() });
        InCallManager.stopRingback();
        later(() => void hangup(), call.maxDurationS * 1000);
      }
    } else if (state === 'disconnected') {
      // brief network blips recover on their own; give ICE a moment before giving up
      dropTimer = setTimeout(() => void hangup('failed'), DISCONNECT_GRACE_MS);
    } else if (state === 'failed') {
      void hangup('failed');
    }
  });
  return peer;
}

async function attachMic(peer: Pc) {
  stream = await mediaDevices.getUserMedia({ audio: true, video: false });
  for (const track of stream.getTracks()) peer.addTrack(track, stream);
}

/** Resolves once ICE gathering completes (or after a cap — host+srflx+relay are in by then). */
function gathered(peer: Pc): Promise<void> {
  if (peer.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(cap);
      resolve();
    };
    const cap = setTimeout(done, ICE_GATHER_MAX_MS);
    peer.addEventListener('icegatheringstatechange', () => {
      if (peer.iceGatheringState === 'complete') done();
    });
  });
}

function startPolling() {
  stopPolling();
  poll = setInterval(() => {
    const id = useCall.getState().callId;
    if (!id) return;
    voipGet(id)
      .then((c) => {
        if (c.callId !== useCall.getState().callId) return;
        if (c.answer && c.direction === 'outgoing') void applyAnswer(c.callId, c.answer);
        if (['completed', 'declined', 'missed', 'cancelled', 'failed'].includes(c.state)) finish(c.state);
      })
      .catch(() => undefined);
  }, POLL_MS);
}

function stopPolling() {
  if (poll) clearInterval(poll);
  poll = null;
}

function teardown() {
  stopPolling();
  timers.forEach(clearTimeout);
  timers = [];
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  pc?.close();
  pc = null;
  answering = false;
  try {
    InCallManager.stopRingtone();
    InCallManager.stopRingback();
    InCallManager.stop();
  } catch {
    // native module missing in tests
  }
}

function finish(reason: string) {
  const callId = useCall.getState().callId;
  if (useCall.getState().phase === 'idle') return;
  teardown();
  if (callId) void Notifications.dismissNotificationAsync(`call-${callId}`).catch(() => undefined);
  current = null;
  set({ phase: 'ended', endedText: END_TEXT[reason] ?? 'Call ended' });
  setTimeout(() => {
    if (useCall.getState().phase === 'ended') set(IDLE);
  }, 1800);
}

// ── outgoing ────────────────────────────────────────────────────────────────

const ROLE_LABEL: Record<StartVoipCallDtoTarget, string> = {
  rider: 'Delivery partner',
  restaurant: 'Restaurant',
  customer: 'Customer',
};

export async function startOutgoing(orderId: string, target: StartVoipCallDtoTarget) {
  if (busy()) return;
  if (!(await ensureMic())) return;
  set({ ...IDLE, phase: 'outgoing', peerName: ROLE_LABEL[target], peerRole: target });
  try {
    const call = await voipStart(orderId, { target });
    current = call;
    set({ callId: call.callId, peerName: call.peer.name, orderShortCode: call.orderShortCode });
    InCallManager.start({ media: 'audio', ringback: '_DTMF_' });
    pc = createPeer(call);
    await attachMic(pc);
    const offer = await pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: false });
    await pc.setLocalDescription(offer);
    await gathered(pc);
    if (useCall.getState().callId !== call.callId) return; // hung up meanwhile
    await voipOffer(call.callId, { sdp: pc.localDescription!.sdp });
    startPolling();
    later(() => {
      if (useCall.getState().phase === 'outgoing') void hangup('timeout');
    }, (call.ringTimeoutS + 5) * 1000);
  } catch (e) {
    teardown();
    set(IDLE);
    if (isApiError(e, 'LINE_BUSY')) Alert.alert('Line busy', 'Someone on this order is already on a call. Try again in a moment.');
    else Alert.alert('Could not call', errorMessage(e));
  }
}

async function applyAnswer(callId: string, sdp: string) {
  if (!pc || callId !== useCall.getState().callId || pc.remoteDescription) return;
  await pc.setRemoteDescription({ type: 'answer', sdp });
  stopPolling();
  if (useCall.getState().phase === 'outgoing') set({ phase: 'connecting' });
}

// ── incoming ────────────────────────────────────────────────────────────────

/** Shows the ringing screen for a call (from realtime, push, a notification tap or polling). */
export async function receiveIncoming(callId: string) {
  const s = useCall.getState();
  if (s.callId === callId && s.phase !== 'ended') return;
  if (busy()) return;
  let call: VoipCall;
  try {
    call = await voipGet(callId);
  } catch {
    return;
  }
  if (call.state !== 'ringing' || call.direction !== 'incoming' || busy()) {
    void Notifications.dismissNotificationAsync(`call-${callId}`).catch(() => undefined);
    return;
  }
  current = call;
  set({
    ...IDLE,
    phase: 'incoming',
    callId,
    peerName: call.peer.name,
    peerRole: call.peer.role,
    orderShortCode: call.orderShortCode,
  });
  try {
    InCallManager.startRingtone('_DEFAULT_', [0, 800, 800], 'playback', call.ringTimeoutS);
  } catch {
    // ringtone is a nicety
  }
  startPolling(); // notices the caller hanging up even if realtime is down
  const age = (Date.now() - new Date(call.createdAt).getTime()) / 1000;
  later(() => {
    if (useCall.getState().phase === 'incoming') finish('missed');
  }, Math.max(1, call.ringTimeoutS - age) * 1000);
}

export async function accept() {
  const callId = useCall.getState().callId;
  if (!callId || answering || useCall.getState().phase !== 'incoming') return;
  answering = true;
  try {
    InCallManager.stopRingtone();
  } catch {
    // ignore
  }
  if (!(await ensureMic())) {
    answering = false;
    return;
  }
  set({ phase: 'connecting' });
  void Notifications.dismissNotificationAsync(`call-${callId}`).catch(() => undefined);
  try {
    // the caller posts its offer ~1–3 s after ringing starts (ICE gathering); wait for it
    let call = current?.offer ? current : await voipGet(callId);
    for (let i = 0; !call.offer && i < 12; i++) {
      await new Promise((r) => setTimeout(r, 800));
      if (useCall.getState().callId !== callId) return;
      call = await voipGet(callId);
    }
    if (!call.offer) throw new Error('The caller could not be reached');
    InCallManager.start({ media: 'audio' });
    pc = createPeer(call);
    await attachMic(pc);
    await pc.setRemoteDescription({ type: 'offer', sdp: call.offer });
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await gathered(pc);
    if (useCall.getState().callId !== callId) return;
    await voipAnswer(callId, { sdp: pc.localDescription!.sdp });
  } catch (e) {
    if (isApiError(e, 'CALL_OVER')) finish('taken');
    else {
      void voipEnd(callId, { reason: 'failed' }).catch(() => undefined);
      finish('failed');
      Alert.alert('Could not connect', errorMessage(e));
    }
  }
}

export async function decline(callId = useCall.getState().callId) {
  if (!callId) return;
  if (callId === useCall.getState().callId) finish('declined');
  await voipDecline(callId).catch(() => undefined);
  void Notifications.dismissNotificationAsync(`call-${callId}`).catch(() => undefined);
}

export async function hangup(reason: 'hangup' | 'timeout' | 'failed' = 'hangup') {
  const { callId } = useCall.getState();
  if (!callId) {
    finish('cancelled');
    return;
  }
  finish(reason === 'hangup' ? 'completed' : reason);
  await voipEnd(callId, { reason }).catch(() => undefined);
}

export function toggleMute() {
  const muted = !useCall.getState().muted;
  stream?.getAudioTracks().forEach((t) => (t.enabled = !muted));
  set({ muted });
}

export function toggleSpeaker() {
  const speaker = !useCall.getState().speaker;
  try {
    InCallManager.setForceSpeakerphoneOn(speaker);
  } catch {
    // ignore
  }
  set({ speaker });
}

/** Realtime signals on `user:<me>` / `restaurant:<id>`. */
export function handleCallSignal(event: string, payload: Record<string, unknown>) {
  const callId = typeof payload.callId === 'string' ? payload.callId : null;
  if (!callId) return;
  switch (event) {
    case 'call.incoming':
      void receiveIncoming(callId);
      break;
    case 'call.offer':
      if (current && current.callId === callId && typeof payload.sdp === 'string') current = { ...current, offer: payload.sdp };
      break;
    case 'call.answered':
      if (typeof payload.sdp === 'string') void applyAnswer(callId, payload.sdp);
      break;
    case 'call.taken':
      if (callId === useCall.getState().callId && useCall.getState().phase === 'incoming') finish('taken');
      break;
    case 'call.ended':
      if (callId === useCall.getState().callId) finish(typeof payload.reason === 'string' ? payload.reason : 'completed');
      else void Notifications.dismissNotificationAsync(`call-${callId}`).catch(() => undefined);
      break;
  }
}

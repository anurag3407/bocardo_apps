import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { Vibration } from 'react-native';

/**
 * Call audio on first-party Expo modules (New Architecture native): the voice-call audio
 * session, earpiece ↔ speaker routing, and the ring / ringback tones.
 */

const RINGTONE = require('../../../assets/sounds/call_ringtone.wav');
const RINGBACK = require('../../../assets/sounds/call_ringback.wav');

let tone: AudioPlayer | null = null;
let speaker = false;

const quiet = () => undefined;

function playLoop(source: number, volume: number) {
  stopTones();
  try {
    tone = createAudioPlayer(source);
    tone.loop = true;
    tone.volume = volume;
    tone.play();
  } catch {
    tone = null; // a missing tone must never break the call
  }
}

export function stopTones() {
  Vibration.cancel();
  if (!tone) return;
  try {
    tone.pause();
    tone.remove();
  } catch {
    // already released
  }
  tone = null;
}

/** Incoming call: ringtone through the speaker + vibration (silent mode silences the tone, not the buzz). */
export function startRingtone() {
  void setAudioModeAsync({ playsInSilentMode: false, interruptionMode: 'duckOthers', shouldRouteThroughEarpiece: false, allowsRecording: false })
    .catch(quiet)
    .then(() => playLoop(RINGTONE, 1));
  Vibration.vibrate([0, 800, 800], true);
}

/** Voice-call session: mic on, other audio paused, voice through the earpiece by default. */
export async function startCallAudio() {
  speaker = false;
  await setAudioModeAsync({
    playsInSilentMode: true,
    interruptionMode: 'doNotMix',
    allowsRecording: true,
    shouldPlayInBackground: true,
    shouldRouteThroughEarpiece: true,
  }).catch(quiet);
}

/** Outgoing call: the "tring-tring" the caller hears until the other side answers. */
export function startRingback() {
  playLoop(RINGBACK, 0.6);
}

export function setSpeaker(on: boolean) {
  speaker = on;
  void setAudioModeAsync({
    playsInSilentMode: true,
    interruptionMode: 'doNotMix',
    allowsRecording: true,
    shouldPlayInBackground: true,
    shouldRouteThroughEarpiece: !on,
  }).catch(quiet);
}

export const isSpeakerOn = () => speaker;

/** Back to normal media playback once the call is over. */
export function stopCallAudio() {
  stopTones();
  speaker = false;
  void setAudioModeAsync({
    playsInSilentMode: true,
    interruptionMode: 'mixWithOthers',
    allowsRecording: false,
    shouldPlayInBackground: false,
    shouldRouteThroughEarpiece: false,
  }).catch(quiet);
}

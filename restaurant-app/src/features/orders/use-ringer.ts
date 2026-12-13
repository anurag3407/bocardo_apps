import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { useEffect } from 'react';
import { Vibration } from 'react-native';

let player: AudioPlayer | null = null;
let audioModePromise: Promise<void> | null = null;

function ensureAudioMode() {
  if (!audioModePromise) {
    audioModePromise = setAudioModeAsync({
      playsInSilentMode: true,
      shouldPlayInBackground: true,
      interruptionMode: 'duckOthers',
    }).catch(() => undefined);
  }
  return audioModePromise;
}

/** One shared looping player for the whole app (a ring must never double up). */
function ringPlayer(): AudioPlayer {
  if (!player) {
    player = createAudioPlayer(require('@/assets/sounds/order_ring.wav'));
    player.loop = true;
  }
  return player;
}

/** Loops the order ring + vibration continuously while `ringing` is true until dismissed. */
export function useRinger(ringing: boolean) {
  useEffect(() => {
    const p = ringPlayer();
    if (!ringing) {
      p.pause();
      void p.seekTo(0);
      try {
        Vibration.cancel();
      } catch {
        // ignore on unsupported platforms
      }
      return;
    }

    let cancelled = false;
    const startLoop = async () => {
      await ensureAudioMode();
      if (cancelled) return;
      p.loop = true;
      p.play();
      try {
        Vibration.vibrate([0, 700, 400], true);
      } catch {
        // ignore
      }
    };
    void startLoop();

    // Keep playback active if another notification sound briefly interrupts audio focus.
    const watchdog = setInterval(() => {
      if (!cancelled && !p.playing) p.play();
    }, 2000);

    return () => {
      cancelled = true;
      clearInterval(watchdog);
      p.pause();
      try {
        Vibration.cancel();
      } catch {
        // ignore
      }
    };
  }, [ringing]);
}

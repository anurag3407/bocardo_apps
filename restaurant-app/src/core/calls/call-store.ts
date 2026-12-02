import { create } from 'zustand';

export type CallPhase = 'idle' | 'outgoing' | 'incoming' | 'connecting' | 'active' | 'ended';

export interface CallUi {
  phase: CallPhase;
  callId: string | null;
  orderShortCode: string | null;
  peerName: string;
  peerRole: 'customer' | 'rider' | 'restaurant' | null;
  muted: boolean;
  speaker: boolean;
  /** epoch ms when audio connected (drives the timer) */
  connectedAt: number | null;
  /** human text shown on the ended screen */
  endedText: string | null;
}

export const IDLE: CallUi = {
  phase: 'idle',
  callId: null,
  orderShortCode: null,
  peerName: '',
  peerRole: null,
  muted: false,
  speaker: false,
  connectedAt: null,
  endedText: null,
};

/** UI state of the (single) in-app call. The engine in voip-engine.ts is the only writer. */
export const useCall = create<CallUi>(() => IDLE);

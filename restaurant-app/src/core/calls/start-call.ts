import type { StartVoipCallDtoTarget } from '../api/generated/model';
import { startOutgoing } from './voip-engine';

/**
 * Masked calling: an in-app voice call over the internet (WebRTC). Neither side ever sees the
 * other's phone number, and there is no per-minute telecom cost.
 */
export function startCall(orderId: string, target: StartVoipCallDtoTarget) {
  return startOutgoing(orderId, target);
}

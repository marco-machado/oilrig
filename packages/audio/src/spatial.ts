import type { AudioPosition } from '@oilrig/model-api';
import { target } from './filters.ts';

export function place(node: AudioListener | PannerNode, [x, y, z]: AudioPosition, now: number, smoothing = 0.03) {
  if (!node.positionX) return node.setPosition(x, y, z);
  target(node.positionX, x, now, smoothing);
  target(node.positionY, y, now, smoothing);
  target(node.positionZ, z, now, smoothing);
}

export function orient(listener: AudioListener, forward: AudioPosition, up: AudioPosition, now: number) {
  if (!listener.forwardX) return listener.setOrientation(...forward, ...up);
  target(listener.forwardX, forward[0], now, 0.02);
  target(listener.forwardY, forward[1], now, 0.02);
  target(listener.forwardZ, forward[2], now, 0.02);
  target(listener.upX, up[0], now, 0.02);
  target(listener.upY, up[1], now, 0.02);
  target(listener.upZ, up[2], now, 0.02);
}

export function spatialPanner(ctx: BaseAudioContext, position: AudioPosition, refDistance = 1, rolloff = 1) {
  const panner = ctx.createPanner();
  panner.panningModel = 'HRTF';
  panner.distanceModel = 'inverse';
  panner.refDistance = refDistance;
  panner.rolloffFactor = rolloff;
  panner.maxDistance = 20000;
  place(panner, position, ctx.currentTime, 0);
  return panner;
}

export function stereoPanner(ctx: BaseAudioContext, pan: number) {
  const panner = ctx.createStereoPanner();
  panner.pan.value = pan;
  return panner;
}

/** Doppler shift for a source in motion, positive radial speed receding. */
export function sourceMotion(listener: AudioPosition, position: AudioPosition, velocity: AudioPosition) {
  const dx = position[0] - listener[0];
  const dy = position[1] - listener[1];
  const dz = position[2] - listener[2];
  const distance = Math.max(1, Math.hypot(dx, dy, dz));
  const radial = (velocity[0] * dx + velocity[1] * dy + velocity[2] * dz) / distance;
  return { distance, doppler: 343 / (343 + Math.max(-150, Math.min(150, radial))) };
}

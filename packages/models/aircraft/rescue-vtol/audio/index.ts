import { type AudioHost, createRotorSound } from '@oilrig/model-api';
import { dimensions } from '../definition.js';

export type { RotorInputs } from '@oilrig/model-api';

/** `length`: the fuselage's (m). The dimensions are those of the 12 m aircraft. */
export const createSound = (host: AudioHost, length = 12) => createRotorSound(host, {
  sampleUrl: new URL('./drone-loop.flac', import.meta.url).href,
  rotorHz: dimensions.rotorHz, fanHeight: dimensions.fans[0].y * length / 12,
});

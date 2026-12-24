import { type AudioHost, createRotorSound } from '@oilrig/model-api';
import { dimensions } from '../src/definition.ts';

export type { RotorInputs } from '@oilrig/model-api';

export const createSound = (host: AudioHost) => createRotorSound(host, {
  sampleUrl: new URL('./drone-loop.flac', import.meta.url).href,
  rotorHz: dimensions.rotorHz, fanHeight: dimensions.fans[0].y,
});

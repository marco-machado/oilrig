import { DIMS, type DronePose } from '@oilrig/shared';
import { expect, it } from 'vitest';
import type { SoundEngine } from '../../apps/client/src/env/audio.ts';
import { soundRotors } from '../../apps/client/src/world/drone.ts';

it('gives the aircraft its rotor speed, and a stop while it is away', () => {
  const heard: Array<Parameters<SoundEngine['runAircraft']>[1]> = [];
  const sound = { runAircraft: (_dt: number, rotors: (typeof heard)[number]) => { heard.push(rotors); } };
  const pose: DronePose = { visible: true, position: [0, 30, 0], velocity: [0, 0, -DIMS.DRONE.maxSpeed], rotor: 0.95, yaw: 0, pitch: 0, roll: 0, altitude: 30 };
  const listener = { aboard: true, inCabin: true, indoors: true };
  soundRotors(sound, 1 / 60, pose, listener);
  soundRotors(sound, 1 / 60, { ...pose, visible: false }, listener);
  const { position, velocity } = pose;
  expect(heard).toEqual([
    { position, velocity, rotorRpm: expect.closeTo(0.95 * DIMS.DRONE.rotorHz * 60), ...listener },
    { position, velocity, rotorRpm: 0, ...listener },
  ]);
});

import { DIMS, type DronePose } from '@oilrig/shared';
import { expect, it } from 'vitest';
import { SoundEngine } from '../../apps/client/src/env/audio.ts';
import { DroneSound } from '../../apps/client/src/world/drone.ts';

function audioParam() {
  return {
    value: NaN,
    setTargetAtTime(value: number) {
      this.value = value;
    },
  };
}

it('keeps rotor pitch steady aboard in chase view and applies Doppler on foot', () => {
  const sound = new SoundEngine();
  sound.setListener({ x: 0, y: 32, z: 16 }, { x: 0, y: 0, z: -1 }, { x: 0, y: 1, z: 0 });
  // Capture the values sent to the rotor voice without loading samples or playing audio.
  const playbackRate = audioParam(), gain = audioParam(), frequency = audioParam();
  Object.assign(sound, { ctx: { currentTime: 0 } });
  const rotors = new DroneSound(sound);
  Object.assign(rotors, { voice: { src: { playbackRate }, gain: { gain }, filter: { frequency }, panner: { setPosition() {} } } });
  const pose: DronePose = { visible: true, position: [0, 30, 0], velocity: [0, 0, 0], rotor: 0.95, yaw: 0, pitch: 0, roll: 0, altitude: 30 };
  rotors.set(pose, true, false);
  const hoverRate = playbackRate.value;
  pose.velocity = [0, 0, -DIMS.DRONE.maxSpeed];
  rotors.set(pose, true, false);
  expect(playbackRate.value).toBe(hoverRate);
  const exteriorGain = gain.value, exteriorCutoff = frequency.value;

  rotors.set(pose, true, true);
  expect(playbackRate.value).toBe(hoverRate);
  expect(gain.value).toBeLessThan(exteriorGain);
  expect(frequency.value).toBeLessThan(exteriorCutoff);

  rotors.set(pose, false, false);
  expect(playbackRate.value).toBeLessThan(hoverRate);
});

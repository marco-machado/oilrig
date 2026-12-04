import { DIMS, type DronePose } from '@oilrig/shared';
import { expect, it } from 'vitest';
import { prepareSteps, SoundEngine } from '../../apps/client/src/env/audio.ts';
import { DroneSound } from '../../apps/client/src/world/drone.ts';

it('matches footstep attacks within a sprite and trims silence without extending a cut', () => {
  const samples = new Float32Array(600);
  const levels = [0.12, 0.16, 0.24];
  levels.forEach((level, i) => samples.fill(level, i * 200 + 8, i * 200 + 68));
  const steps = prepareSteps(samples, 1000, [[0, 0.15], [0.2, 0.15], [0.4, 0.15]]);
  for (const [i, step] of steps.entries()) {
    expect(step.offset).toBeCloseTo(i * 0.2 + 0.007, 5);
    expect(step.offset + step.duration).toBeCloseTo(i * 0.2 + 0.15, 5);
    expect(step.gain * levels[i]).toBeCloseTo(0.16, 5);
  }
});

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

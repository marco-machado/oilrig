import type { AudioHost, AudioPosition, AudioVoice, Sound } from '@oilrig/model-api';
import { dimensions } from '../definition.js';

export interface RotorInputs {
  position: AudioPosition;
  velocity: AudioPosition;
  rotorRpm: number;
  aboard?: boolean;
  inCabin?: boolean;
  indoors?: boolean;
}

export async function createSound(host: AudioHost, length = 12) {
  const channel = host.createChannel();
  try {
    const rotor = await channel.load(new URL('./drone-loop.flac', import.meta.url).href);
    const noise = channel.noise('white');
    let motor: AudioVoice | undefined;
    let wind: AudioVoice | undefined;
    return {
      ...channel.controls,
      update(_dt, { position: [x, y, z], velocity, rotorRpm, inCabin = false, aboard = inCabin, indoors = false }) {
        const position: AudioPosition = [x, y + dimensions.fans[0].y * length / 12, z];
        const { distance, doppler } = host.sourceMotion(position, velocity);
        const rpm = Math.max(0, rotorRpm) / (dimensions.rotorHz * 60);
        if (rpm >= 0.01 && !motor?.active) {
          motor = rotor.play({ loop: true, gain: 0, position, refDistance: 14, filter: 'lowpass', outdoors: true });
        }
        channel.setIndoors(indoors && !aboard, 0.32, 900);
        motor?.update({ position });
        motor?.update({ rate: Math.max(0.3, (0.55 + 0.5 * rpm) * (aboard ? 1 : doppler)), smoothing: 0.08 });
        motor?.update({ gain: Math.min(1.2, rpm * rpm * 1.1) * (inCabin ? 0.55 : 1), smoothing: 0.15 });
        motor?.update({ frequency: inCabin ? 1800 : Math.max(500, 18000 * Math.exp(-distance / 380)), smoothing: 0.1 });

        const speed = aboard ? Math.hypot(...velocity) : 0;
        const frequency = Math.min(inCabin ? 520 : 18000, 380 + speed * 11.5);
        if (speed && !wind?.active) wind = noise.play({ loop: true, gain: 0, filter: 'bandpass', frequency, q: 1.4 });
        wind?.update({ gain: Math.min(0.5, (speed * 0.7 / 18) ** 2 * 0.6) * (inCabin ? 0.6 : 1), smoothing: 0.4 });
        wind?.update({ frequency, smoothing: 0.6 });
      },
    } satisfies Sound<RotorInputs>;
  } catch (error) {
    channel.controls.dispose();
    throw error;
  }
}

import type { AudioHost, AudioPosition, AudioVoice, Sound } from './sound.ts';

export interface RotorInputs {
  position: AudioPosition;
  velocity: AudioPosition;
  rotorRpm: number;
  /** The listener travels with the rotors: no Doppler, and no walls between. */
  aboard?: boolean;
  /** Aboard and inside, where the cabin muffles them. */
  inCabin?: boolean;
  /** The listener is in a room, with the rotors outside its walls. */
  indoors?: boolean;
}

export interface RotorConfig {
  /** A loop of the rotors at their usual speed. */
  sampleUrl: string;
  /** That speed (turns a second). */
  rotorHz: number;
  /** How high the fans sit above the aircraft's origin (m). */
  fanHeight: number;
}

/** The sound of an aircraft's rotors. The aircraft brings its own recording and dimensions. */
export async function createRotorSound(host: AudioHost, { sampleUrl, rotorHz, fanHeight }: RotorConfig) {
  const channel = host.createChannel();
  try {
    const rotor = await channel.load(sampleUrl);
    let motor: AudioVoice | undefined;
    return {
      ...channel.controls,
      update(_dt, { position: [x, y, z], velocity, rotorRpm, inCabin = false, aboard = inCabin, indoors = false }) {
        const rpm = Math.max(0, rotorRpm) / (rotorHz * 60);
        // Stopped, or gone: what was last heard dies away where it was.
        if (rpm < 0.01) return motor?.update({ gain: 0, smoothing: 0.4 });
        const position: AudioPosition = [x, y + fanHeight, z];
        const { distance, doppler } = host.sourceMotion(position, velocity);
        const walls = indoors && !aboard;
        // Air absorbs the highs over distance; walls and the cabin muffle them.
        const air = Math.max(500, 15000 * Math.exp(-distance / 380));
        const frequency = inCabin ? 1800 : walls ? Math.min(air, 900) : air;
        if (!motor?.active) motor = rotor.play({ loop: true, gain: 0, position, refDistance: 14, filter: 'lowpass', frequency });
        motor.update({ position });
        motor.update({ rate: Math.max(0.3, (0.55 + 0.5 * rpm) * (aboard ? 1 : doppler)), smoothing: 0.08 });
        motor.update({ gain: Math.min(1.2, rpm * rpm * 1.1) * (inCabin ? 0.55 : walls ? 0.32 : 1), smoothing: 0.15 });
        motor.update({ frequency, smoothing: 0.1 });
      },
    } satisfies Sound<RotorInputs>;
  } catch (error) {
    channel.controls.dispose();
    throw error;
  }
}

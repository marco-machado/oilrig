import type { AudioHost, AudioPosition, AudioVoice, Sound } from '@oilrig/model-api';

/** One instance per sliding door. Pass the remaining travel time, including on reversal. */
export interface DoorInputs { position: AudioPosition }
export type DoorEvent =
  | { type: 'slide' | 'reverse'; seconds: number; position?: AudioPosition }
  | { type: 'stop' };

/** The rollers meet the stop 1.22 s into this sample. */
const IMPACT = 1.22;
export function doorOffset(seconds: number, rate: number) {
  return Math.max(0, IMPACT - seconds * rate);
}

export async function createSound(host: AudioHost) {
  const channel = host.createChannel();
  try {
    const slide = await channel.load(new URL('./door-slide.mp3', import.meta.url).href);
    let position: AudioPosition = [0, 0, 0];
    let voice: AudioVoice | undefined;
    let stops = 0;
    return {
      ...channel.controls,
      update(_dt, inputs) {
        position = [...inputs.position];
        voice?.update({ position });
      },
      trigger(event) {
        // Cut off only an interrupted roll. A completed slide must keep its impact tail.
        if (host.now < stops) voice?.stop(0.12);
        if (event.type === 'stop') return;
        if (event.position) position = [...event.position];
        const rate = 0.96 + Math.random() * 0.08;
        const offset = doorOffset(event.seconds, rate);
        const delay = Math.max(0, event.seconds - IMPACT / rate);
        voice = slide.play({
          rate, offset, delay, fadeIn: Math.min(0.08, event.seconds), gain: 0.7,
          position, refDistance: 3, rolloff: 1.2,
        });
        stops = host.now + event.seconds;
      },
    } satisfies Sound<DoorInputs, DoorEvent>;
  } catch (error) {
    channel.controls.dispose();
    throw error;
  }
}

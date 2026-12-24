import type { AudioHost, AudioPosition, AudioVoice, Sound } from '@oilrig/model-api';

/** One instance sounds every door of a host. `id` tells them apart, and a single door needs none. */
export interface DoorInputs { id?: string; position: AudioPosition }
/** `seconds` is the remaining travel time, including on reversal. A door's `DoorMove` can be passed as it is. */
export type DoorEvent =
  | { id?: string; type: 'slide' | 'reverse'; seconds: number; position?: AudioPosition }
  | { id?: string; type: 'stop' };

interface DoorState {
  position: AudioPosition;
  voice?: AudioVoice;
  /** When its panel comes to rest, on the host's clock. */
  stops: number;
}

/** The rollers meet the stop 1.22 s into this sample. */
const IMPACT = 1.22;
export function doorOffset(seconds: number, rate: number) {
  return Math.max(0, IMPACT - seconds * rate);
}

export async function createSound(host: AudioHost) {
  const channel = host.createChannel();
  try {
    const slide = await channel.load(new URL('./door-slide.mp3', import.meta.url).href);
    const doors = new Map<string, DoorState>();
    const door = (id = 'default') => {
      let state = doors.get(id);
      if (!state) doors.set(id, state = { position: [0, 0, 0], stops: 0 });
      return state;
    };
    return {
      ...channel.controls,
      update(_dt, { id, position }) {
        const state = door(id);
        state.position = [...position];
        state.voice?.update({ position });
      },
      trigger(event) {
        const state = door(event.id);
        // Cut off only an interrupted roll. A completed slide must keep its impact tail.
        if (host.now < state.stops) state.voice?.stop(0.12);
        if (event.type === 'stop') return;
        if (event.position) state.position = [...event.position];
        const rate = 0.96 + Math.random() * 0.08;
        const offset = doorOffset(event.seconds, rate);
        const delay = Math.max(0, event.seconds - IMPACT / rate);
        state.voice = slide.play({
          rate, offset, delay, fadeIn: Math.min(0.08, event.seconds), gain: 0.7,
          position: state.position, refDistance: 3, rolloff: 1.2,
        });
        state.stops = host.now + event.seconds;
      },
    } satisfies Sound<DoorInputs, DoorEvent>;
  } catch (error) {
    channel.controls.dispose();
    throw error;
  }
}

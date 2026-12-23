import type { AudioHost, AudioPosition, AudioVoice, Sound } from '@oilrig/model-api';

export interface ElevatorInputs {
  position: AudioPosition;
  moving: boolean;
}
export interface ElevatorEvent {
  type: 'open' | 'close' | 'chime';
  position: AudioPosition;
}

export async function createSound(host: AudioHost) {
  const channel = host.createChannel();
  try {
    const [motor, doors, chime] = await Promise.all([
      channel.load(new URL('./elevator-loop.flac', import.meta.url).href),
      channel.load(new URL('./elevator-doors.mp3', import.meta.url).href),
      channel.load(new URL('./elevator-chime.mp3', import.meta.url).href),
    ]);
    let loop: AudioVoice | undefined;
    return {
      ...channel.controls,
      update(_dt, { position, moving }) {
        if (moving && !loop?.active) loop = motor.play({ loop: true, gain: 0, position, refDistance: 3 });
        loop?.update({ position });
        loop?.update({ gain: moving ? 0.55 : 0, smoothing: moving ? 0.4 : 0.25 });
      },
      trigger({ type, position }) {
        const bell = type === 'chime';
        (bell ? chime : doors).play({
          position, gain: bell ? 0.8 : 0.7, refDistance: 3, rolloff: 1.2, rate: 0.96 + Math.random() * 0.08,
        });
      },
    } satisfies Sound<ElevatorInputs, ElevatorEvent>;
  } catch (error) {
    channel.controls.dispose();
    throw error;
  }
}

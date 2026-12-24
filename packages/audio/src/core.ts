import type { AudioChannel, AudioHost, AudioPosition } from '@oilrig/model-api';
import { target } from './filters.ts';
import { buffers, channel } from './playback.ts';
import { orient, place, sourceMotion } from './spatial.ts';

/** Start or resume the context in a user gesture. Only its owner closes it. */
export function createAudioHost(context: BaseAudioContext, output: AudioNode = context.destination, { compress = true } = {}) {
  const master = context.createGain();
  const compressor = compress ? context.createDynamicsCompressor() : null;
  if (compressor) {
    compressor.threshold.value = -14;
    compressor.ratio.value = 3;
    master.connect(compressor).connect(output);
  } else {
    master.connect(output);
  }
  const cache = buffers(context);
  const channels = new Set<AudioChannel>();
  const listener: [number, number, number] = [0, 0, 0];
  let disposed = false;
  const host: AudioHost = {
    get now() { return context.currentTime; },
    listenerPosition: listener,
    sourceMotion: (position, velocity) => sourceMotion(listener, position, velocity),
    createChannel() {
      if (disposed) throw new Error('Audio host has been disposed');
      const bus = channel(context, master, cache, () => channels.delete(bus));
      channels.add(bus);
      return bus;
    },
  };
  return Object.assign(host, {
    setListener(position: AudioPosition, forward: AudioPosition = [0, 0, -1], up: AudioPosition = [0, 1, 0]) {
      if (disposed) return;
      [listener[0], listener[1], listener[2]] = position;
      place(context.listener, position, context.currentTime, 0.02);
      orient(context.listener, forward, up, context.currentTime);
    },
    setVolume(value: number) { target(master.gain, Math.max(0, value), context.currentTime, 0.1); },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const bus of channels) bus.controls.dispose();
      cache.clear();
      master.disconnect();
      compressor?.disconnect();
    },
  });
}

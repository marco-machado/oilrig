import type { AudioChannel, AudioClip, AudioVoice, VoiceOptions } from '@oilrig/model-api';
import { envelope, indoorFilter, target } from './filters.ts';
import { place, spatialPanner, stereoPanner } from './spatial.ts';

/** Share decoded samples within a host, never the mutable playback graph. */
export function buffers(ctx: BaseAudioContext) {
  const samples = new Map<string, Promise<AudioBuffer>>();
  const noises = new Map<'white' | 'brown', AudioBuffer>();
  return {
    load(url: string) {
      let sample = samples.get(url);
      if (!sample) {
        sample = fetch(url).then(async response => {
          if (!response.ok) throw new Error(`Audio sample ${url}: HTTP ${response.status}`);
          return ctx.decodeAudioData(await response.arrayBuffer());
        });
        samples.set(url, sample);
        sample.catch(() => samples.delete(url));
      }
      return sample;
    },
    noise(kind: 'white' | 'brown') {
      let buffer = noises.get(kind);
      if (!buffer) {
        buffer = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
        const samples = buffer.getChannelData(0);
        let last = 0;
        for (let i = 0; i < samples.length; i++) {
          const w = Math.random() * 2 - 1;
          last = (last + 0.02 * w) / 1.02;
          samples[i] = kind === 'white' ? w : last * 3.5;
        }
        noises.set(kind, buffer);
      }
      return buffer;
    },
    clear() {
      samples.clear();
      noises.clear();
    },
  };
}

/** Interrupt a ramp at its current level before scheduling the next gain change. */
function holdGain(param: AudioParam, now: number) {
  if (typeof param.cancelAndHoldAtTime === 'function') {
    param.cancelAndHoldAtTime(now);
  } else {
    const current = param.value;
    param.cancelScheduledValues(now);
    param.setValueAtTime(current, now);
  }
}

/** A factory may dispose a channel while its last fade is still playing. Keep every
 * source until it ends or the channel releases it, including future scheduled starts. */
export function channel(ctx: BaseAudioContext, destination: AudioNode, cache: ReturnType<typeof buffers>,
                        onDispose: () => void): AudioChannel {
  const volume = ctx.createGain();
  const environment = indoorFilter(ctx);
  environment.output.connect(volume).connect(destination);
  const voices = new Set<() => void>();
  let disposed = false;

  function play(buffer: AudioBuffer, options: VoiceOptions = {}): AudioVoice {
    if (disposed) throw new Error('Audio channel has been disposed');
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = options.loop ?? false;
    source.loopStart = options.loopStart ?? 0;
    source.playbackRate.value = options.rate ?? 1;
    const start = ctx.currentTime + (options.delay ?? 0);
    const gain = ctx.createGain();
    gain.gain.value = options.gain ?? 1;
    let fadeEnd = 0;
    if (options.gainEnvelope) envelope(gain.gain, options.gainEnvelope, start);
    else if (options.fadeIn) {
      fadeEnd = start + options.fadeIn;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(options.gain ?? 1, fadeEnd);
    }

    const filter = options.filter || options.frequencyEnvelope ? ctx.createBiquadFilter() : undefined;
    if (filter) {
      filter.type = options.filter ?? 'lowpass';
      filter.frequency.value = options.frequency ?? 18000;
      filter.Q.value = options.q ?? 1;
      if (options.frequencyEnvelope) envelope(filter.frequency, options.frequencyEnvelope, start);
      source.connect(filter).connect(gain);
    } else source.connect(gain);

    const panner = options.position && spatialPanner(ctx, options.position, options.refDistance, options.rolloff);
    const pan = panner ?? (options.pan !== undefined ? stereoPanner(ctx, options.pan) : undefined);
    const output = options.outdoors ? environment.input : volume;
    if (pan) gain.connect(pan).connect(output);
    else gain.connect(output);

    let active = true;
    function release() {
      active = false;
      voices.delete(cancel);
      source.onended = null;
      source.disconnect();
      filter?.disconnect();
      gain.disconnect();
      pan?.disconnect();
    }
    function cancel() {
      source.stop();
      release();
    }
    source.onended = release;
    const offset = options.offset ?? (source.loop ? Math.random() * buffer.duration : 0);
    source.start(start, offset, options.duration);
    voices.add(cancel);

    return {
      get active() { return active; },
      update({ gain: level, rate, position, filter: type, frequency, smoothing }) {
        if (!active) return;
        const now = ctx.currentTime;
        if (level !== undefined) {
          if (now < fadeEnd) {
            holdGain(gain.gain, now);
            fadeEnd = 0;
          }
          target(gain.gain, level, now, smoothing);
        }
        if (rate !== undefined) target(source.playbackRate, rate, now, smoothing);
        if (panner && position) place(panner, position, now, smoothing);
        if (filter && type && type !== filter.type) filter.type = type;
        if (filter && frequency !== undefined) target(filter.frequency, frequency, now, smoothing);
      },
      stop(fade = 0) {
        if (!active) return;
        if (fade <= 0) return cancel();
        active = false;
        const now = ctx.currentTime;
        holdGain(gain.gain, now);
        gain.gain.setTargetAtTime(0, now, fade / 6);
        source.stop(now + fade);
      },
    };
  }

  const clip = (buffer: AudioBuffer): AudioClip => ({
    duration: buffer.duration,
    sampleRate: buffer.sampleRate,
    getChannelData: index => buffer.getChannelData(index),
    play: options => play(buffer, options),
  });
  const stop = () => { for (const cancel of voices) cancel(); };
  return {
    load: async url => clip(await cache.load(url)),
    noise: kind => clip(cache.noise(kind)),
    setIndoors: environment.setIndoors,
    controls: {
      setVolume: value => target(volume.gain, Math.max(0, value), ctx.currentTime),
      stop,
      dispose() {
        if (disposed) return;
        disposed = true;
        stop();
        environment.input.disconnect();
        environment.output.disconnect();
        volume.disconnect();
        onDispose();
      },
    },
  };
}

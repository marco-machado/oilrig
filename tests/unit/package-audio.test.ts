import { globSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { createAudioHost } from '@oilrig/audio';
import type { AudioHost, AudioVoice, VoiceOptions, VoiceUpdate } from '@oilrig/model-api';
import { createSound as footsteps, pickStep, prepareSteps } from '@oilrig/audio/footsteps';
import { sourceMotion } from '@oilrig/audio/spatial';
import { createSound as bridge, doorOffset } from '@oilrig/bridge/audio';
import { createSound as platform } from '@oilrig/platform/audio';
import { createSound as ocean, seaLevels } from '@oilrig/ocean/audio';
import { mulberry32 } from '@oilrig/shared';
import { createSound as sky, thunderLevels, windLevels, windWander } from '@oilrig/sky/audio';
import { createSound as rain, rainSettings } from '@oilrig/particle-effects/audio';
import { createSound as manta } from '@oilrig/manta/audio';
import { dimensions as mantaDimensions } from '@oilrig/manta/definition';
import { createSound as rescue } from '@oilrig/rescue-vtol/audio';
import { dimensions as rescueDimensions } from '@oilrig/rescue-vtol/definition';
import cuts from '../../packages/audio/src/footsteps/footsteps.json' with { type: 'json' };

it('imports every standalone sound factory in Node without creating a context', () => {
  for (const factory of [createAudioHost, footsteps, platform, bridge, manta, rescue, ocean, rain, sky]) {
    expect(factory).toBeTypeOf('function');
  }
});

it('ships every sample with the package that plays it, and none with the game', () => {
  const samples = (root: string) => globSync(`${root}/**/*.{flac,mp3,ogg}`, { exclude: ['**/node_modules', '**/dist'] }).sort();
  expect(Object.values(cuts).flat()).toHaveLength(92);
  expect(samples('packages')).toEqual([
    ...Object.keys(cuts).map(key => `packages/audio/src/footsteps/steps-${key}.ogg`),
    ...['manta', 'rescue-vtol'].map(id => `packages/models/aircraft/${id}/audio/drone-loop.flac`),
    'packages/models/world/bridge/audio/door-slide.mp3',
    ...['elevator-chime.mp3', 'elevator-doors.mp3', 'elevator-loop.flac'].map(name => `packages/models/world/platform/audio/${name}`),
  ].sort());
  expect(samples('apps/client')).toEqual([]);
  // Neither aircraft may import the other, so each has its own copy of one recording.
  const [manta, rescue] = ['manta', 'rescue-vtol'].map(id => readFileSync(`packages/models/aircraft/${id}/audio/drone-loop.flac`));
  expect(manta.equals(rescue)).toBe(true);
});

it('matches step attacks without extending the cuts or repeating the last step', () => {
  const samples = new Float32Array(600);
  const levels = [0.12, 0.16, 0.24];
  levels.forEach((level, i) => samples.fill(level, i * 200 + 8, i * 200 + 68));
  const steps = prepareSteps(samples, 1000, [[0, 0.15], [0.2, 0.15], [0.4, 0.15]]);
  for (const [i, step] of steps.entries()) {
    expect(step.offset).toBeCloseTo(i * 0.2 + 0.007, 5);
    expect(step.offset + step.duration).toBeCloseTo(i * 0.2 + 0.15, 5);
    expect(step.gain * levels[i]).toBeCloseTo(0.16, 5);
    const next = pickStep(steps.length, i);
    expect(next).not.toBe(i);
    expect(steps[next]).toBeDefined();
  }
});

it('matches the bridge impact on both short reversals and full travels', () => {
  for (const seconds of [0.02, 0.23, 0.6]) {
    for (const rate of [0.96, 1, 1.04]) {
      expect(doorOffset(seconds, rate) + seconds * rate).toBeCloseTo(1.22);
    }
  }
});

it('varies pitch with radial source motion and distance, independent of scene objects', () => {
  const listener = [0, 0, 0] as const;
  const source = [0, 0, -15] as const;
  expect(sourceMotion(listener, source, [0, 0, -12]).doppler).toBeLessThan(1);
  expect(sourceMotion(listener, source, [0, 0, 12]).doppler).toBeGreaterThan(1);
  expect(sourceMotion(listener, source, [12, 0, 0])).toEqual({ distance: 15, doppler: 1 });
});

it.each([[1.744, 0.557], [3.039, 0.994]])('keeps the surf level with swell included at %s m', (waveHeight, expected) => {
  const { frequency } = seaLevels(0, { waveHeight, heightAboveSea: 24 });
  expect(Math.abs((frequency - 280) / 300 - expected)).toBeLessThan(0.03);
});

it('modulates sea wash, rooftop rain and the distant thunder roll', () => {
  const near = seaLevels(0.2, { waveHeight: 2, heightAboveSea: 2 });
  const far = seaLevels(0.2, { waveHeight: 2, heightAboveSea: 24 });
  expect(near.surf).toBeGreaterThan(far.surf);
  expect(near.wash).toBeGreaterThan(0);
  expect(far.wash).toBe(0);
  expect(rainSettings({ rain: 1, indoors: true })).toEqual({ openAir: 0, roof: 0.1 });
  expect(rainSettings({ rain: 1, indoors: false })).toEqual({ openAir: 0.22, roof: 0 });
  expect(rainSettings({ rain: 0, indoors: false })).toEqual({ openAir: 0, roof: 0 });
  expect(thunderLevels(5).peak).toBeLessThan(thunderLevels(0).peak);
  expect(thunderLevels(5).frequency).toBeLessThan(thunderLevels(0).frequency);
});

it('adds the slipstream to the wind before applying exposure', () => {
  expect(windLevels({ windSpeed: 9, exposure: 1 })).toEqual({ gain: 0.15, frequency: 605 });
  expect(windLevels({ windSpeed: 9, exposure: 0.5, slipstream: 10 })).toEqual({ gain: expect.closeTo(0.2370370, 6), frequency: 720 });
});

it.each([30, 60, 144])('keeps the wind pitch spread near 17.4 Hz at %i fps', (fps) => {
  const random = mulberry32(5);
  const inputs = { windSpeed: 9, exposure: 1 };
  const frames = 3600 * fps;
  let wander = 0, sum = 0, squares = 0;
  for (let i = 0; i < frames; i++) {
    wander = windWander(wander, 1 / fps, random);
    const hz = windLevels(inputs, wander).frequency;
    sum += hz;
    squares += hz * hz;
  }
  const spread = Math.sqrt(squares / frames - (sum / frames) ** 2);
  expect(Math.abs(spread - 17.4)).toBeLessThan(1.74);
  expect(windWander(wander, 0, random)).toBe(wander);
});

it('plays the attack and decay of thunder three seconds away', () => {
  const { host, voices } = recorder();
  sky(host).trigger({ type: 'thunder', delaySeconds: 3 });
  expect(voices[0].options.delay).toBe(3);
  expect(voices[0].options.gainEnvelope).toEqual([
    [0, 0.0001], [expect.closeTo(0.23, 6), expect.closeTo(0.5853659, 6)], [1.2, expect.closeTo(0.2926829, 6)], [5, 0.0001],
  ]);
});

/** A host that keeps time by hand and writes down what each voice is told. */
function recorder() {
  const voices: Array<{ options: VoiceOptions; stopped?: number; position?: readonly number[]; now: VoiceOptions; updates: VoiceUpdate[] }> = [];
  let channels = 0;
  const host = {
    now: 0,
    listenerPosition: [0, 0, 0],
    sourceMotion: (position, velocity) => sourceMotion([0, 0, 0], position, velocity),
    createChannel() {
      channels++;
      const clip = {
        duration: 2, sampleRate: 48000, getChannelData: () => new Float32Array(),
        play(options: VoiceOptions = {}): AudioVoice {
          const voice: (typeof voices)[number] = { options, position: options.position, now: { ...options }, updates: [] };
          voices.push(voice);
          return {
            active: true,
            update(change) {
              voice.updates.push(change);
              const { smoothing, position = voice.position, ...values } = change;
              voice.position = position;
              Object.assign(voice.now, values);
            },
            stop: fade => { voice.stopped = fade; },
          };
        },
      };
      return {
        controls: { setVolume() {}, stop() {}, dispose() {} },
        load: async () => clip, noise: () => clip, setIndoors() {},
      };
    },
  } satisfies AudioHost;
  return { host, voices, channels: () => channels };
}

it('crossfades rain going indoors and out again with only gain changes on the same two loops', () => {
  const { host, voices } = recorder();
  const sound = rain(host);
  sound.update(0, { rain: 0.5, indoors: false });
  sound.update(0.1, { rain: 0.5, indoors: true });
  sound.update(0.1, { rain: 1, indoors: false });
  expect(voices).toHaveLength(2);
  const [openAir, roof] = voices;
  for (const { options } of voices) {
    expect(options.loopStart).toBeGreaterThanOrEqual(0);
    expect(options.loopStart).toBeLessThan(2);
  }
  expect(openAir.options).toMatchObject({ loop: true, gain: 0, filter: 'highpass', frequency: 2200 });
  expect(roof.options).toMatchObject({ loop: true, gain: 0, filter: 'lowpass', frequency: 700 });
  const fade = (gain: number) => ({ gain, smoothing: 0.15 });
  expect(openAir.updates).toEqual([fade(0.11), fade(0), fade(0.22)]);
  expect(roof.updates).toEqual([fade(0), fade(0.05), fade(0)]);
});

it('sounds every door of a host through one channel, each by its own ID', async () => {
  const { host, voices, channels } = recorder();
  const doors = await bridge(host);
  doors.trigger({ type: 'slide', id: 'north', seconds: 0.6, position: [1, 0, 0] });
  doors.trigger({ type: 'slide', id: 'south', seconds: 0.6, position: [2, 0, 0] });
  expect(channels()).toBe(1);
  expect(voices.map(v => v.position)).toEqual([[1, 0, 0], [2, 0, 0]]);
  // Turning one door back leaves the other rolling.
  host.now = 0.3;
  doors.trigger({ type: 'reverse', id: 'north', seconds: 0.3 });
  expect(voices.map(v => v.stopped)).toEqual([0.12, undefined, undefined]);
  expect(voices[2].position).toEqual([1, 0, 0]);
  doors.update(0, { id: 'south', position: [5, 0, 0] });
  expect(voices.map(v => v.position)).toEqual([[1, 0, 0], [5, 0, 0], [1, 0, 0]]);
  // Both have come to rest: the next slide leaves the tails of the last ones alone.
  host.now = 2;
  doors.trigger({ type: 'slide', id: 'south', seconds: 0.6 });
  expect(voices.map(v => v.stopped)).toEqual([0.12, undefined, undefined, undefined]);
});

it('keeps a single door that has no ID working as before', async () => {
  const { host, voices } = recorder();
  const door = await bridge(host);
  door.update(0, { position: [3, 1, 0] });
  door.trigger({ type: 'slide', seconds: 0.6 });
  expect(voices[0].position).toEqual([3, 1, 0]);
  door.trigger({ type: 'stop' });
  expect(voices).toHaveLength(1);
  expect(voices[0].stopped).toBe(0.12);
});

for (const [name, create] of Object.entries({ manta, rescue })) {
  it(`muffles the ${name}'s rotors by what is between them and the listener, and leaves the wind to the sky`, async () => {
    const { host, voices } = recorder();
    const rotors = await create(host);
    const { rotorHz } = name === 'manta' ? mantaDimensions : rescueDimensions;
    const heard = (inputs: Partial<Parameters<typeof rotors.update>[1]>) => {
      rotors.update(1 / 60, { position: [0, 0, -15], velocity: [0, 0, 0], rotorRpm: rotorHz * 60, ...inputs });
      const { gain = NaN, frequency = NaN, rate = NaN } = voices[0].now;
      return { gain, frequency, rate };
    };
    const outside = heard({});
    expect(outside.gain).toBeCloseTo(1.1);
    expect(outside.rate).toBeCloseTo(1.05);
    // Flying past, the pitch follows the speed towards the listener. Aboard it is steady.
    expect(heard({ velocity: [0, 0, 20] }).rate).toBeGreaterThan(outside.rate);
    expect(heard({ velocity: [0, 0, 20], aboard: true })).toEqual(outside);
    // From a room: a third of the level and none of the highs. Aboard, no wall is between.
    expect(heard({ indoors: true })).toEqual({ gain: outside.gain * 0.32, frequency: 900, rate: outside.rate });
    expect(heard({ indoors: true, aboard: true })).toEqual(outside);
    const cabin = heard({ inCabin: true, indoors: true });
    expect(cabin).toEqual({ gain: outside.gain * 0.55, frequency: 1800, rate: outside.rate });
    // Stopped, it dies away from where and how it was last heard.
    expect(heard({ rotorRpm: 0, position: [9, 9, 9] })).toEqual({ ...cabin, gain: 0 });
    expect(voices[0].position).toEqual([0, expect.closeTo(name === 'manta' ? mantaDimensions.fans[0].y : rescueDimensions.fans[0].y), -15]);
    expect(voices).toHaveLength(1);
  });
}

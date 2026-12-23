import type { AudioEnvelope } from '@oilrig/model-api';

/** The destination of a ramp is distinct from its continuously changing value. */
const targets = new WeakMap<AudioParam, number>();
export function target(param: AudioParam, value: number, time: number, smoothing = 0.03) {
  if (targets.get(param) === value) return;
  if (smoothing > 0) param.setTargetAtTime(value, time, smoothing);
  else param.setValueAtTime(value, time);
  targets.set(param, value);
}

export function envelope(param: AudioParam, points: AudioEnvelope, start: number) {
  for (const [index, [seconds, value]] of points.entries()) {
    if (index === 0) param.setValueAtTime(value, start + seconds);
    else param.exponentialRampToValueAtTime(value, start + seconds);
  }
}

/** Outdoor sources behind walls share the same attenuation and low-pass cutoff. */
export function indoorFilter(ctx: BaseAudioContext) {
  const input = ctx.createBiquadFilter();
  input.type = 'lowpass';
  input.frequency.value = 18000;
  const output = ctx.createGain();
  input.connect(output);
  return {
    input, output,
    setIndoors(indoors: boolean, level = 0.32, cutoff = 520) {
      target(output.gain, indoors ? level : 1, ctx.currentTime, 0.25);
      target(input.frequency, indoors ? cutoff : 18000, ctx.currentTime, 0.25);
    },
  };
}

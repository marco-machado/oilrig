import { PLAYER } from '@oilrig/shared';

// Distance curves for male-avatar-01.glb at PLAYER.height. Each row is one step,
// alternating right then left. The pairs are [metres travelled, source frame at
// 24 fps]. Measure the backwards travel of the supporting ankle, then the toe
// as the heel lifts. The run covers more ground during flight, leaving the
// measured stance distances intact so a planted foot doesn't skate.
// Frame numbers continue past the loop boundary so the seam is interpolated too.
const clips = {
  walk: {
    first: 1, period: 56,
    steps: [
      [[0, 9], [0.24, 14], [0.38, 17], [0.52, 20], [0.68, 23]],
      [[0, 23], [0.146, 26], [0.372, 31], [0.513, 34], [0.685, 37]],
      [[0, 37], [0.186, 41], [0.353, 45], [0.495, 48], [0.602, 50]],
      [[0, 50], [0.139, 53], [0.308, 57], [0.334, 58], [0.512, 62], [0.681, 65]],
    ],
  },
  run: {
    first: 0, period: 31,
    steps: [
      [[0, 15], [0.33, 17], [0.49, 18], [0.67, 19], [0.88, 20], [1.45, 22], [1.65, 23]],
      [[0, 23], [0.297, 25], [0.452, 26], [0.68, 27], [1.38, 29], [1.6, 30]],
      [[0, 30], [0.163, 31], [0.305, 32], [0.4, 33], [0.55, 34], [0.76, 35], [1.45, 37.5], [1.65, 38.5]],
      [[0, 38.5], [0.059, 39], [0.216, 40], [0.374, 41], [0.534, 42], [0.76, 43], [1.4, 45], [1.6, 46]],
    ],
  },
} as const;
type Motion = keyof typeof clips;

/** Integer phases are foot plants. Both clips sample the same supporting foot
 * during a crossfade, and the local player uses the same phase for sound and bob. */
export class Gait {
  motion: Motion | 'idle' = 'idle';
  phase = 0.5;
  /** Ease out of the last stride as the motor brakes to a standstill. */
  movingWeight = 0;

  reset() {
    this.motion = 'idle';
    this.phase = 0.5;
    this.movingWeight = 0;
  }

  /** At the frame loop's 0.1 s limit even a sprint covers less than one step. */
  advance(speed: number, dt: number) {
    if (speed < 0.18) {
      this.motion = 'idle';
      this.movingWeight = 0;
      return false;
    }
    const pace = Math.min(1, speed / PLAYER.walkSpeed);
    this.movingWeight = pace * pace * (3 - 2 * pace);
    if (this.motion === 'idle') this.phase = 0.5;
    // A short step over a seam or up a ramp shouldn't interrupt a run.
    const threshold = this.motion === 'run' ? PLAYER.walkSpeed + 0.5 : (PLAYER.walkSpeed + PLAYER.runSpeed) / 2;
    this.motion = speed > threshold ? 'run' : 'walk';
    const { steps } = clips[this.motion];
    const i = Math.floor(this.phase);
    const length = steps[i].at(-1)![0];
    this.phase += Math.min(speed, PLAYER.runSpeed) * dt / length;
    if (this.phase < i + 1) return false;
    const next = (i + 1) % steps.length;
    this.phase = next + (this.phase - i - 1) * length / steps[next].at(-1)![0];
    return true;
  }

  time(motion: Motion) {
    const { steps, first, period } = clips[motion];
    const i = Math.floor(this.phase);
    const curve = steps[i];
    const distance = (this.phase - i) * curve.at(-1)![0];
    let j = 1;
    while (curve[j][0] < distance) j++;
    const [d0, f0] = curve[j - 1];
    const [d1, f1] = curve[j];
    const frame = f0 + (f1 - f0) * (distance - d0) / (d1 - d0);
    return (first + (frame - first) % period) / 24;
  }
}

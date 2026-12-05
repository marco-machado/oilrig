import { PLAYER, StairStep, stairAt, stairCoordinate, stairWeight, type StairFlight, type Vec3 } from '@oilrig/shared';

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

interface GaitSample {
  p: Vec3;
  grounded: boolean;
  vy: number;
  speed: number;
  angle: number;
  travel?: number;
}

// A short physics step can fill a whole render frame on a high-refresh display.
const STOP_DELAY = 0.06;
const RESTART_DELAY = 0.35; // Allow the previous pose to fade out before rephasing.

/** Integer phases mark forward contacts. Reverse playback lands on the other
 * end of the stance interval, well before the next integer in a sprint. */
export class Gait {
  private readonly stairs: StairFlight[];
  motion: Motion | 'idle' = 'idle';
  phase = 0.5;
  private pace = 0;
  /** Leg heading relative to the view. Positive turns left. */
  strideYaw = 0;
  private stoppedFor = 0;
  private slowFor = 0;
  private reverse = false;
  private changingDirection = false;
  stepLeft = false;
  airTime = 0;
  descent = 0;
  leadLeft = false;
  private impact = 0;
  private landingTime = 0;
  stair?: StairFlight;
  tread = 0;
  readonly stairStep = new StairStep();
  stairWeight = 0;
  private lastPosition?: Vec3;
  private alongWeight = 0;
  private nextStride: 1 | 2 = 1;
  generation = 0;

  constructor(stairs: StairFlight[] = []) {
    this.stairs = stairs;
  }

  get compression() {
    // Reach peak flexion quickly, then rise more slowly.
    const t = this.landingTime / 0.26;
    return t >= 1 ? 0 : this.impact * Math.sin(Math.PI * Math.sqrt(t));
  }

  get stairStride() {
    return this.stairStep.stride;
  }

  /** Blend the waves themselves so a phase wrapping around zero stays smooth. */
  get bob() {
    const flat = -Math.cos((this.phase - this.contactOffset) * 2 * Math.PI);
    if (!this.stairWeight) return flat;
    const step = -Math.cos(this.stairStep.progress * 2 * Math.PI);
    return flat + this.stairWeight * (step - flat);
  }

  private get contactOffset() {
    return this.reverse ? (this.motion === 'run' ? 0.26 : 0.82) : 0;
  }

  /** Ease out of the last stride as the motor brakes to a standstill. */
  get movingWeight() {
    return this.pace * this.pace * (3 - 2 * this.pace);
  }

  reset() {
    this.motion = 'idle';
    this.phase = 0.5;
    this.pace = 0;
    this.strideYaw = 0;
    this.stoppedFor = 0;
    this.slowFor = this.airTime = this.descent = this.impact = this.landingTime = 0;
    this.changingDirection = this.reverse = this.stepLeft = this.leadLeft = false;
    this.stair = undefined;
    this.stairStep.start(0, 1);
    this.tread = 0;
    this.stairWeight = this.alongWeight = 0;
    this.lastPosition = undefined;
    this.nextStride = 1;
    this.generation++;
  }

  /** Both the local motor and interpolated remote poses feed this same clock. */
  move(dt: number, { speed, angle, travel, grounded, vy, p }: GaitSample) {
    if (dt <= 0) return false;
    const last = this.lastPosition;
    this.lastPosition = p;
    if (!grounded) {
      this.stair = undefined;
      this.stairWeight = this.alongWeight = 0;
      if (!this.airTime) {
        this.leadLeft = Math.floor(this.phase) % 2 === 0;
        this.impact = 0;
      }
      this.airTime += dt;
      this.descent = Math.min(1, Math.max(0, 0.5 - vy / (2 * PLAYER.jumpSpeed)));
      this.impact = Math.max(this.impact, Math.min(1, -vy / 6));
      return false; // Retain the takeoff stride without advancing sound or bob.
    }
    if (this.airTime) {
      this.landingTime = 0;
      this.airTime = 0;
    }
    this.landingTime += dt;
    if (this.landingTime >= 0.26) this.impact = 0;
    const stairHit = this.updateStairs(p, last, speed, dt);
    const hit = this.advance(speed, dt, angle, travel);
    if (this.stairWeight < 0.5) return hit;
    if (!stairHit || speed < 0.18) return false;
    this.stepLeft = this.stairStep.left;
    return true;
  }

  private updateStairs(p: Vec3, last: Vec3 | undefined, speed: number, dt: number) {
    const previous = this.stair;
    const stair = stairAt(this.stairs, ...p);
    this.stair = stair;
    if (!stair) {
      this.stairWeight = this.alongWeight = 0;
      return false;
    }
    const dx = last ? p[0] - last[0] : 0;
    const dz = last ? p[2] - last[2] : 0;
    const distance = Math.hypot(dx, dz);
    const along = Math.abs(dx * stair.ux + dz * stair.uz);
    this.tread = stairCoordinate(stair, p[0], p[2]);
    if (previous !== stair) {
      // Keep both soles on the tread when spawning or landing at rest.
      this.alongWeight = speed < 0.18 && this.tread >= 0 && this.tread < stair.risers ? 1 : 0;
      this.nextStride = 1;
    }
    if (distance > 0 && speed >= 0.18) {
      // Use the camera-independent direction of travel, including for remote
      // avatars. Moving across a landing keeps the ordinary gait and sounds.
      const alignment = along / distance;
      const target = Math.max(0, Math.min(1, (alignment - 0.35) / 0.45));
      this.alongWeight += Math.max(-12 * dt, Math.min(12 * dt, target - this.alongWeight));
      // Between the walk and sprint rates, keep the pending stride until
      // the player clearly speeds up or slows down.
      const treadsPerSecond = along / (dt * stair.going);
      if (treadsPerSecond > 7.3) this.nextStride = 2;
      if (treadsPerSecond < 5.5) this.nextStride = 1;
    }
    const entering = previous !== stair || this.stairWeight === 0;
    this.stairWeight = stairWeight(stair, ...p) * this.alongWeight;
    if (entering) {
      this.stairStep.start(this.tread, this.nextStride);
      return false;
    }
    return this.stairStep.advance(this.tread, this.nextStride);
  }

  /** Travel angle is relative to the view, in radians. */
  advance(speed: number, dt: number, angle = 0, travel = speed * dt) {
    if (dt <= 0) return false;
    if (speed < 0.18) {
      // Freeze the feet and sound immediately. A single slow frame isn't a new stride.
      this.stoppedFor += dt;
      if (this.stoppedFor < STOP_DELAY) return false;
      this.motion = 'idle';
      this.pace = 0;
      this.strideYaw *= Math.exp(-dt * 8);
      this.slowFor = 0;
      return false;
    }
    if (this.stoppedFor >= RESTART_DELAY) this.phase = 0.5;
    this.stoppedFor = 0;
    // Walk the clip in reverse behind the player. Near a pure strafe, choose the
    // nearer leg heading so tiny changes in direction can't flip the hips around.
    const forward = Math.cos(angle);
    const left = Math.sin(angle);
    const backwards = Math.abs(forward) < 0.15 ? left * this.strideYaw < -0.1 : forward < 0;
    const heading = backwards ? Math.atan2(-left, -forward) : Math.atan2(left, forward);
    const yawStep = (heading - this.strideYaw) * (1 - Math.exp(-dt * 18));
    this.strideYaw += Math.max(-9 * dt, Math.min(9 * dt, yawStep));
    // During the turn the body can still be moving forwards along the old
    // heading. Reverse the clip only as the projected travel changes sign.
    if (this.reverse !== backwards) this.changingDirection = true;
    if (this.motion === 'idle' || Math.abs(heading - this.strideYaw) < 0.2) this.changingDirection = false;
    const projection = this.changingDirection ? Math.cos(angle - this.strideYaw) : backwards ? -1 : 1;
    this.reverse = projection < 0;

    // Let the pose brake at the motor's release rate. A single half-length step
    // should shorten the stride without blending halfway back to standing.
    this.pace = Math.max(this.pace * Math.exp(-11 * dt), Math.min(1, speed / PLAYER.walkSpeed));
    // A short step over a seam or up a ramp shouldn't interrupt a run.
    this.slowFor = speed <= PLAYER.walkSpeed + 0.5 ? this.slowFor + dt : 0;
    const running = this.stairWeight >= 0.5
      ? this.stairStride === 2
      : this.motion === 'run' ? this.slowFor < 0.045 : speed > (PLAYER.walkSpeed + PLAYER.runSpeed) / 2;
    this.motion = running ? 'run' : 'walk';
    const { steps } = clips[this.motion];
    const i = Math.floor(this.phase);
    const length = steps[i].at(-1)![0];
    // At the frame loop's 0.1 s limit even a sprint covers less than one step.
    const distance = Math.min(travel, PLAYER.runSpeed * dt) * projection;
    const before = this.phase;
    this.phase += distance / length;
    if (this.phase < i || this.phase >= i + 1) {
      const next = (i + (this.reverse ? -1 : 1) + steps.length) % steps.length;
      const excess = (this.phase - (this.reverse ? i : i + 1)) * length;
      this.phase = (next + (this.reverse ? 1 : 0) + excess / steps[next].at(-1)![0]) % steps.length;
    }
    const offset = this.contactOffset;
    const index = Math.floor(this.phase - offset);
    if ((Math.floor(before - offset) - index) % steps.length === 0) return false;
    this.stepLeft = (index + (this.reverse ? 1 : 0)) % 2 === 1;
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

import { dimensions } from '@oilrig/manta/definition';
import type { DroneFlight, DroneInput } from './drone.ts';

const rad = Math.PI / 180;

// Effective aerodynamic and inertia parameters for the two-seat passenger preset.
// The authored mesh and the collision/boarding geometry keep their own dimensions.
export const MANTA_COMFORT_CONFIG = {
  mass: 650, gravity: 9.81, hoverRpm: dimensions.rotorHz * 60, minFlightRpm: 650, maxRpm: dimensions.maxRpm,
  rotorRadius: 0.95, rotorGroundOffset: 0.65, armForward: 1.45, armLateral: 1.65,
  I_pitch: 420, I_roll: 480, I_yaw: 750, yawTorqueRatio: 0.18,
  tauMotorUp: 0.18, tauMotorDown: 0.26, spoolSeconds: 2.2, liftRpm: 1520,
  maxSpeedFwd: 10.5, maxSpeedBack: 4.5, maxSpeedLat: 5.5,
  maxAccelFwd: 2, maxAccelBack: 1.3, maxAccelLat: 1.4, maxBrakeDecel: 1.6, maxJerkHoriz: 1.2,
  maxClimbRate: 2.4, maxDescentRate: -2, maxAccelVertUp: 1.6, maxAccelVertDown: -1.3, maxJerkVert: 0.85,
  flareStartAlt: 8.5, flareDecel: 0.28, touchdownSpeed: -0.35,
  maxPitchFwd: 12 * rad, maxPitchBack: 10 * rad, maxRoll: 10 * rad, maxCombinedTilt: 14 * rad,
  wnAttitude: 2.4, zetaAttitude: 0.82, maxPitchRollRate: 18 * rad,
  maxYawRate: 22 * rad, maxYawAccel: 18 * rad,
  dragFwd: 2.4, dragBack: 4.2, dragLat: 4.8, dragVert: 5.5,
  altKp: 1.4, altKd: 2, altTiltFeedforward: 0.72, translationalLiftCoeff: 0.012,
} as const;

const cfg = MANTA_COMFORT_CONFIG;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const approach = (n: number, target: number, delta: number) => n + clamp(target - n, -delta, delta);
const drag = (v: number, k: number) => k * v * Math.abs(v) / cfg.mass;
const weight = cfg.mass * cfg.gravity;

/** Front left, front right, rear left, rear right. */
export type MotorRpm = [number, number, number, number];

function groundEffect(height: number) {
  const ratio = cfg.rotorRadius / (4 * (Math.max(0, height) + cfg.rotorGroundOffset));
  return Math.min(1.12, 1 / (1 - ratio * ratio));
}

// Account for the attitude and acceleration still to unwind as the velocity
// error closes. Without this lead the heavy airframe hunts around a stop.
function accelerate(current: number, target: number, command: number, positive: number, negative: number, dt: number) {
  const error = target - current;
  const braking = Math.abs(current) > 0.3 && current * error < 0;
  const demand = 1.1 * (error - 0.68 * command);
  const limit = braking ? cfg.maxBrakeDecel : demand > 0 ? positive : negative;
  return approach(command, clamp(demand, -limit, limit), cfg.maxJerkHoriz * dt);
}

/** Piloted Manta dynamics. DroneFlight owns world integration and contact resolution. */
export class MantaController {
  readonly rpm: MotorRpm = [0, 0, 0, 0];
  skidCompression = 0.04;
  private skidVelocity = 0;
  private forward = 0;
  private right = 0;
  private up = 0;
  private pitchRate = 0;
  private rollRate = 0;
  private yawRate = 0;
  private holdY: number | null = null;
  private time = 0;
  private inflowSpeed = 0;

  constructor(airborne: boolean) {
    if (airborne) {
      this.rpm.fill(cfg.hoverRpm);
      this.skidCompression = 0;
    }
  }

  get rotor() {
    return (this.rpm[0] + this.rpm[1] + this.rpm[2] + this.rpm[3]) / (4 * cfg.hoverRpm);
  }

  private flex(dt: number, load: number) {
    this.skidVelocity += (144 * (load - this.skidCompression) - 15.6 * this.skidVelocity) * dt;
    this.skidCompression = clamp(this.skidCompression + this.skidVelocity * dt, 0, 0.08);
  }

  // Do not wind up the descent command while a rail supports the hull, or
  // the climb command while it is trapped under a roof.
  verticalContact() {
    this.up = 0;
    this.holdY = null;
  }

  land(sink: number) {
    this.skidVelocity = Math.max(0, -sink);
    this.forward = this.right = this.up = 0;
    this.pitchRate = this.rollRate = this.yawRate = 0;
    this.holdY = null;
  }

  /** Hold the contact point fixed while the motors run up and the struts unload. */
  spool(body: DroneFlight, lift: boolean, dt: number) {
    const target = lift ? cfg.liftRpm : 0;
    const step = cfg.liftRpm * dt / cfg.spoolSeconds;
    for (let i = 0; i < 4; i++) this.rpm[i] = approach(this.rpm[i], target, step);
    const support = this.rotor ** 2 * groundEffect(0);
    this.flex(dt, 0.04 * clamp((0.95 - support) / 0.15, 0, 1));
    body.pitch *= Math.exp(-6 * dt);
    body.roll *= Math.exp(-6 * dt);
    return lift && this.rpm.every(r => r >= cfg.liftRpm);
  }

  private vertical(y: number, vy: number, stick: number, height: number, floor: number | null, ceiling: number, dt: number) {
    // A released stick arrests the climb/descent before capturing a world-space
    // height. Crossing a deck edge must not move the held altitude.
    if (stick !== 0) this.holdY = null;
    else if (this.holdY === null && Math.abs(vy) < 0.08 && Math.abs(this.up) < 0.2) this.holdY = y;
    let target = stick * (stick >= 0 ? cfg.maxClimbRate : -cfg.maxDescentRate);
    if (this.holdY !== null) target = (this.holdY - y) * cfg.altKp;
    if (floor !== null) {
      if (this.holdY !== null) this.holdY = Math.max(this.holdY, floor);
      target = Math.max(target, (floor - y) * 0.42);
    } else if (target < 0 && height < cfg.flareStartAlt) {
      // Look ahead through the velocity loop and motor lag so the flare takes
      // effect before contact even with the descent control held fully down.
      const ahead = Math.max(0, height + Math.min(0, vy) * (1 / cfg.altKd + cfg.tauMotorUp));
      target = Math.max(target, -Math.max(-cfg.touchdownSpeed, Math.sqrt(2 * cfg.flareDecel * ahead)));
    }
    target = clamp(Math.min(target, (ceiling - y) * 0.42), cfg.maxDescentRate, cfg.maxClimbRate);
    const jerk = cfg.maxJerkVert;
    const remaining = target - vy - this.up * (cfg.tauMotorUp + Math.abs(this.up) / (2 * jerk));
    const demand = clamp(remaining * cfg.altKd, cfg.maxAccelVertDown, cfg.maxAccelVertUp);
    this.up = approach(this.up, demand, jerk * dt);
  }

  /** Oilrig stores yaw positive left and roll positive left-down. The mixer
   * uses clockwise yaw and right-down roll, so invert both moments here. */
  private motors(collective: number, pitchAccel: number, rollAccel: number, yawAccel: number, dt: number) {
    const p = cfg.I_pitch * pitchAccel / (4 * cfg.armForward);
    const r = -cfg.I_roll * rollAccel / (4 * cfg.armLateral);
    const y = -cfg.I_yaw * yawAccel / (4 * cfg.yawTorqueRatio);
    const delta = [p + r - y, p - r + y, -p + r + y, -p - r - y];
    let thrust = 0;
    for (let i = 0; i < 4; i++) {
      const ratio = (collective + 4 * delta[i]) / weight;
      const target = clamp(cfg.hoverRpm * Math.sqrt(Math.max(0, ratio)), cfg.minFlightRpm, cfg.maxRpm);
      const tau = target > this.rpm[i] ? cfg.tauMotorUp : cfg.tauMotorDown;
      this.rpm[i] += (target - this.rpm[i]) * (1 - Math.exp(-dt / tau));
      thrust += weight / 4 * (this.rpm[i] / cfg.hoverRpm) ** 2;
    }
    return thrust;
  }

  fly(body: DroneFlight, input: DroneInput, dt: number, height: number, floor: number | null, ceiling: number) {
    this.time += dt;
    this.flex(dt, 0);
    const v = body.velocity;
    const speed = Math.hypot(v.x, v.z);
    const stick = Math.max(1, Math.hypot(input.forward, input.right));
    const forward = input.forward / stick * (input.forward < 0 ? cfg.maxSpeedBack : cfg.maxSpeedFwd);
    const right = input.right / stick * cfg.maxSpeedLat;
    const t = this.time;
    const turbulence = height < 3 ? 1.6 : 1;
    // Position hold damps disturbances on a vertical approach.
    const gust = clamp(height / 2, 0, 1) * turbulence * (input.up < 0 && !forward && !right ? 0.15 : 1);
    const gustPitch = gust * (0.005 * Math.sin(t * 0.73) + 0.003 * Math.sin(t * 1.91));
    const gustRoll = gust * (0.006 * Math.sin(t * 0.61 + 1.2) + 0.003 * Math.sin(t * 1.67));

    // Steer into a turn without rotating the aircraft's world-space momentum.
    const difference = input.yaw - body.yaw + 0.008 * Math.sin(t * 0.57) * gust;
    const error = Math.atan2(Math.sin(difference), Math.cos(difference));
    const yawLimit = input.forward > Math.abs(input.right) && speed > 4
      ? Math.min(cfg.maxYawRate, cfg.maxAccelLat / speed) : cfg.maxYawRate;
    const brakingRate = Math.sqrt(2 * cfg.maxYawAccel * Math.abs(error));
    const request = Math.sign(error) * Math.min(yawLimit, brakingRate, Math.abs(error) * 1.8);
    const previous = this.yawRate;
    this.yawRate = approach(previous, request, cfg.maxYawAccel * dt);
    const yawAccel = (this.yawRate - previous) / dt;
    body.yaw += this.yawRate * dt;

    const fx = -Math.sin(body.yaw), fz = -Math.cos(body.yaw);
    const vf = fx * v.x + fz * v.z, vr = -fz * v.x + fx * v.z;
    const df = drag(vf, vf >= 0 ? cfg.dragFwd : cfg.dragBack);
    const dr = drag(vr, cfg.dragLat);
    // The view defines the desired course. Clamp in the current body frame
    // so a quick mouse turn cannot command full forward speed in reverse.
    const offset = input.yaw - body.yaw;
    const cos = Math.cos(offset), sin = Math.sin(offset);
    const tf = clamp(forward * cos + right * sin, -cfg.maxSpeedBack, cfg.maxSpeedFwd);
    const tr = clamp(right * cos - forward * sin, -cfg.maxSpeedLat, cfg.maxSpeedLat);
    this.forward = accelerate(vf, tf, this.forward, cfg.maxAccelFwd, cfg.maxAccelBack, dt);
    this.right = accelerate(vr, tr, this.right, cfg.maxAccelLat, cfg.maxAccelLat, dt);
    this.vertical(body.position.y, v.y, input.up, height, floor, ceiling, dt);

    const g = cfg.gravity + this.up;
    const pitch = clamp(-Math.atan2(this.forward + df, g) + gustPitch, -cfg.maxPitchFwd, cfg.maxPitchBack);
    const roll = clamp(-Math.atan2(this.right + dr, g) - gustRoll, -cfg.maxRoll, cfg.maxRoll);
    const scale = Math.max(1, Math.hypot(pitch, roll) / cfg.maxCombinedTilt);
    const w = cfg.wnAttitude, damping = 2 * cfg.zetaAttitude * w;
    const ap = w * w * (pitch / scale - body.pitch) - damping * this.pitchRate;
    const ar = w * w * (roll / scale - body.roll) - damping * this.rollRate;
    const limit = cfg.maxPitchRollRate;
    this.pitchRate = clamp(this.pitchRate + ap * dt, -limit, limit);
    this.rollRate = clamp(this.rollRate + ar * dt, -limit, limit);
    body.pitch = clamp(body.pitch + this.pitchRate * dt, -cfg.maxPitchFwd, cfg.maxPitchBack);
    body.roll = clamp(body.roll + this.rollRate * dt, -cfg.maxRoll, cfg.maxRoll);

    const tilt = Math.max(1, Math.hypot(body.pitch, body.roll) / cfg.maxCombinedTilt);
    body.pitch /= tilt;
    body.roll /= tilt;
    const vertical = Math.cos(body.pitch) * Math.cos(body.roll);
    const ge = groundEffect(height);
    // Inflow builds and decays more slowly than forward speed. The difference
    // from steady trim yields a small dip on pitch-in and a swell on braking.
    this.inflowSpeed += (speed - this.inflowSpeed) * (1 - Math.exp(-dt / 1.8));
    const lift = 1 + cfg.translationalLiftCoeff * this.inflowSpeed;
    const compensation = 1 + cfg.altTiltFeedforward * (1 / vertical - 1);
    // Trim out steady translational lift. Without trim it adds a permanent
    // climb at cruise, consuming almost the entire available descent authority.
    const collective = cfg.mass * g * compensation / (ge * (1 + cfg.translationalLiftCoeff * speed));
    const thrust = this.motors(collective, ap, ar, yawAccel, dt);
    const ay = thrust * vertical * ge * lift / cfg.mass;
    const af = -ay * Math.tan(body.pitch) - df;
    const ax = -ay * Math.tan(body.roll) - dr;
    v.x += (fx * af - fz * ax) * dt;
    v.z += (fz * af + fx * ax) * dt;
    const over = Math.max(1, Math.hypot(v.x, v.z) / cfg.maxSpeedFwd);
    v.x /= over;
    v.z /= over;
    v.y = clamp(v.y + (ay - cfg.gravity - drag(v.y, cfg.dragVert)) * dt, cfg.maxDescentRate, cfg.maxClimbRate);
    if (floor !== null) v.y = Math.max(v.y, Math.min(0, (floor - body.position.y) / dt));
    v.y = Math.min(v.y, Math.max(0, (ceiling - body.position.y) / dt));
  }
}

import { type PerspectiveCamera, Vector3 } from 'three/webgpu';
import {
  CharacterMotor,
  type Layout,
  PLAYER,
  type StaticWorld,
  type Surface,
  type Vec3,
  inCar,
} from '@oilrig/shared';
import type { Controls } from './controls.ts';
import { Gait } from './gait.ts';

export interface PlayerEvents {
  onFootstep?: (surface: Surface | undefined, run: boolean, left: boolean) => void;
  onLand?: (surface: Surface | undefined, speed: number) => void;
  onFellInSea?: () => void;
  onInteract?: (id: string) => void;
}

/** Something the crosshair can rest on and E operates: a door, a button, the drone. */
export interface Interactable {
  id: string;
  point: Vec3;
  /** Metres from the eye. */
  reach: number;
  /** How squarely it must be looked at (cosine of the angle), default 0.55. */
  facing?: number;
}

const FIXED_DT = 1 / 120;

/** Local first-person player: client-side prediction with the shared motor. */
export class Player {
  readonly motor: CharacterMotor;
  private readonly sw: StaticWorld;
  private readonly camera: PerspectiveCamera;
  private readonly controls: Controls;
  private readonly events: PlayerEvents;
  private readonly layout: Layout;
  private acc = 0;
  private readonly previousFeet = new Vector3();
  readonly gait: Gait;
  private bobAmount = 0;
  /** Interpolated feet, before the first-person camera adds its head bob. */
  readonly feet = new Vector3();
  readonly velocity = new Vector3();
  /** A mid-air teleport has no takeoff. Arm landing audio once supported. */
  private fallSpeed: number | null = 0;
  private respawning = false;
  private readonly dir = new Vector3();
  /** A jump press waits here until a physics step uses it (some frames run no step). */
  private jumpHeld = false;
  /** What the crosshair rests on, if anything within reach. */
  focus: string | null = null;
  /** Things that can be operated this frame (set by the game loop). */
  targets: Interactable[] = [];
  frozen = false;
  /** Sitting in the drone: no walking, the camera is placed by the seat. */
  seated = false;

  constructor(sw: StaticWorld, layout: Layout, camera: PerspectiveCamera, controls: Controls, events: PlayerEvents) {
    this.sw = sw;
    this.camera = camera;
    this.controls = controls;
    this.events = events;
    this.layout = layout;
    this.motor = new CharacterMotor(sw, layout.spawn.position, layout.zones);
    this.gait = new Gait(sw.stairs);
    this.previousFeet.fromArray(layout.spawn.position);
    this.feet.copy(this.previousFeet);
    controls.yaw = layout.spawn.yaw;
  }

  teleport(p: Vec3, yaw?: number) {
    const grounded = this.motor.teleport(p);
    this.previousFeet.fromArray(p);
    this.feet.copy(this.previousFeet);
    this.velocity.set(0, 0, 0);
    this.gait.reset();
    this.bobAmount = 0;
    this.acc = 0;
    this.jumpHeld = false;
    this.fallSpeed = grounded ? 0 : null;
    if (yaw !== undefined) this.controls.yaw = yaw;
    if (!this.seated) this.placeEyes(0);
    this.respawning = false;
  }

  private placeEyes(bob: number) {
    this.camera.position.copy(this.feet);
    this.camera.position.y += PLAYER.eyeHeight + bob;
    this.camera.rotation.set(this.controls.pitch, this.controls.yaw, 0, 'YXZ');
  }

  get position(): Vec3 {
    return this.motor.state.position;
  }

  get indoors(): boolean {
    return this.motor.zoneAt('indoor');
  }

  /** Carries the player along with the elevator car if they are in it. */
  ride(prevCarY: number, carY: number) {
    if (carY !== prevCarY && !this.seated && inCar(prevCarY, this.motor.state.position)) {
      const dy = carY - prevCarY;
      this.motor.ride(dy);
      this.previousFeet.y += dy;
    }
  }

  update(dt: number) {
    const input = this.controls.sample(dt);
    if (this.seated) {
      this.focus = this.pick();
      if (input.interact && this.focus) this.events.onInteract?.(this.focus);
      return;
    }
    if (this.frozen) {
      input.forward = 0;
      input.right = 0;
      input.jump = false;
    }
    if (input.jump) this.jumpHeld = true;
    this.acc += Math.min(dt, 0.1);
    let steps = 0;
    let s = this.motor.state;
    while (this.acc >= FIXED_DT && steps < 12) {
      input.jump = this.jumpHeld;
      this.jumpHeld = false;
      this.previousFeet.fromArray(s.position);
      this.motor.step(input, FIXED_DT);
      s = this.motor.state;
      this.acc -= FIXED_DT;
      steps++;
      this.trackLanding(s);
    }

    // Use achieved movement. The motor keeps pushing at full speed against a wall.
    this.camera.position.fromArray(s.position).lerp(this.previousFeet, 1 - this.acc / FIXED_DT);
    this.velocity.subVectors(this.camera.position, this.feet).multiplyScalar(dt > 0 ? 1 / dt : 0);
    this.feet.copy(this.camera.position);
    const speed = s.grounded ? Math.hypot(this.velocity.x, this.velocity.z) : 0;
    const direction = Math.atan2(-this.velocity.x, -this.velocity.z) - this.controls.yaw;
    const hit = this.gait.move(dt, {
      speed, angle: direction, grounded: s.grounded, vy: s.velocity[1], p: this.feet.toArray(),
    });
    if (hit) {
      this.events.onFootstep?.(this.motor.groundSurface(), this.gait.motion === 'run', this.gait.stepLeft);
    }
    // Smooth the amplitude only. The low point stays locked to foot contact.
    this.bobAmount += (Math.min(1, speed / 3) - this.bobAmount) * (1 - Math.exp(-dt * 16));
    const bob = this.gait.bob * 0.035 * this.bobAmount;
    this.placeEyes(bob);

    // Interaction ray.
    this.focus = this.pick();
    if (input.interact && this.focus) this.events.onInteract?.(this.focus);

    // Fell into the sea.
    if (!this.respawning && s.position[1] < 0.2) {
      this.respawning = true;
      this.events.onFellInSea?.();
    }
  }

  private trackLanding(s: CharacterMotor['state']) {
    if (!s.grounded) {
      if (this.fallSpeed !== null) this.fallSpeed = Math.max(this.fallSpeed, -s.velocity[1]);
      return;
    }
    if (this.fallSpeed !== null && this.fallSpeed > 2) {
      this.events.onLand?.(this.motor.groundSurface(), this.fallSpeed);
    }
    this.fallSpeed = 0;
  }

  /** The target most squarely in view within its reach. */
  private pick(): string | null {
    const dir = this.camera.getWorldDirection(this.dir);
    const o = this.camera.position;
    let best: string | null = null;
    let bestScore = -Infinity;
    for (const t of this.targets) {
      const vx = t.point[0] - o.x;
      const vy = t.point[1] - o.y;
      const vz = t.point[2] - o.z;
      const dist = Math.hypot(vx, vy, vz);
      if (dist > t.reach || dist < 1e-3) continue;
      const facing = (vx * dir.x + vy * dir.y + vz * dir.z) / dist;
      if (facing < (t.facing ?? 0.55)) continue;
      const score = facing * 2 - dist / t.reach;
      if (score > bestScore) {
        best = t.id;
        bestScore = score;
      }
    }
    return best;
  }
}

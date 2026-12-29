import { GamepadInput, Pad } from './gamepad.ts';
import type { MoveInput } from '@oilrig/shared';

const PITCH_LIMIT = Math.PI / 2 - 0.01;
const DRAG_THRESHOLD = 4; // CSS pixels of slack for a click
// Chromium refuses capture for 1.25 s after a browser-handled Escape.
const UNLOCK_COOLDOWN_MS = 1300;
/** A full push of the on-screen flight stick turns the drone this fast (rad/s). */
const TOUCH_TURN = 1.2;
/** The heading it asks for runs at most this far (rad) ahead of the drone's, so a turn ends soon after the thumb lifts. */
const TOUCH_TURN_LEAD = 0.35;

export interface ControlSettings {
  sensitivity: number;
  invertY: boolean;
}

export type TouchAction = 'jump' | 'interact' | 'home' | 'view';

export type ControlMode = 'idle' | 'drag' | 'locked' | 'touch';

/**
 * Desktop play starts with drag-to-look. Pointer lock, when available, lets the player
 * look without holding a button. TouchControls supplies its own stick and look gestures.
 */
export class Controls {
  yaw = 0;
  pitch = 0;
  enabled = false;
  readonly settings: ControlSettings = { sensitivity: 1, invertY: false };
  private readonly keys = new Set<string>();
  private jumpQueued = false;
  private interactQueued = false;
  private homeQueued = false;
  private viewQueued = false;
  /** The right mouse button frees the view from the drone heading. */
  private lookHeld = false;
  readonly pad = new GamepadInput();
  usingGamepad = false;
  onDeviceChange?: (gamepad: boolean) => void;
  private readonly element: HTMLElement;
  onModeChange: ((mode: ControlMode) => void) | null = null;
  touch = false;
  private mode: ControlMode = 'idle';
  private drag: { x: number; y: number } | null = null;
  private capture: 'after-exit' | 'requested' | null = null;
  private retryOnMovement = false;
  private retryAfter = 0;
  private retryTimer = 0;
  private lockRequest = 0;
  private readonly stick = { forward: 0, right: 0, run: false };
  private touchClimb = 0;
  private touchTurn = 0;
  /** A finger on the view of a touch screen's pilot: how far it moved since the last frame (radians). Null without one. */
  private touchOrbit: { yaw: number; pitch: number } | null = null;

  constructor(element: HTMLElement) {
    this.element = element;
    this.trackDevice(document);
    window.addEventListener('gamepaddisconnected', (e) => this.pad.disconnect(e.gamepad.index));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.clearInput();
    });
    document.addEventListener('keydown', (e) => {
      if (!this.enabled || this.mode === 'idle') return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || (e.target instanceof HTMLButtonElement && e.code === 'Space')) return;
      // Some browsers deliver Escape to us, others only report the unlock.
      // Both paths leave the mouse free until a click or an explicit resume.
      if (e.key === 'Escape' && !this.touch) {
        this.cancelLockRetry();
        this.setMode('drag');
        if (document.pointerLockElement === this.element) document.exitPointerLock();
        return;
      }
      // An async join or denied resume may need a fresh gesture.
      if (this.retryOnMovement && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && /^(Key[WASD]|Arrow(Up|Down|Left|Right)|Space)$/.test(e.code)) {
        this.retryOnMovement = false;
        void this.requestLock();
      }
      this.keys.add(e.code);
      if (e.code === 'Space') {
        if (!e.repeat) this.jumpQueued = true;
        e.preventDefault();
      }
      if (e.code === 'KeyE') this.interactQueued = true;
      if (e.code === 'KeyH') this.homeQueued = true;
      if (e.code === 'KeyV' && !e.repeat) this.viewQueued = true;
    });
    document.addEventListener('keyup', (e) => this.keys.delete(e.code), { capture: true });
    window.addEventListener('blur', () => {
      // Moving into the embedded map also blurs the top-level window.
      if (document.activeElement instanceof HTMLIFrameElement && document.hasFocus()) return;
      this.cancelLockRetry();
      this.clearInput();
    });
    let dragged = false;
    element.addEventListener('mousedown', (e) => {
      if (this.mode !== 'locked' && this.mode !== 'drag') return;
      if (e.button !== 0 && e.button !== 2) return;
      if (e.button === 2) this.lookHeld = true;
      if (this.mode === 'drag') {
        dragged = false;
        this.drag = { x: e.clientX, y: e.clientY };
      }
    });
    document.addEventListener('mouseup', (e) => {
      if (e.button === 2) this.lookHeld = false;
      if (!(e.buttons & 3)) this.drag = null;
    });
    element.addEventListener('click', () => {
      // A fresh click can grant capture after an asynchronous sign-in. Never grab
      // the mouse on the click the browser synthesizes at the end of a drag.
      if (this.mode === 'drag' && !dragged) void this.requestLock();
    });
    // The right button looks around; it never opens the browser's menu over the game.
    element.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('mousemove', (e) => {
      if (this.mode === 'locked') {
        if (Math.abs(e.movementX) + Math.abs(e.movementY) >= 2) this.setGamepad(false);
        this.look(e.movementX * 0.0022, e.movementY * 0.0022);
      } else if (this.drag && (e.buttons & 3)) {
        const dx = e.clientX - this.drag.x;
        const dy = e.clientY - this.drag.y;
        if (!dragged) {
          if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
          dragged = true;
          this.cancelLockRetry();
        }
        this.drag.x = e.clientX;
        this.drag.y = e.clientY;
        this.look(dx * 0.0022, dy * 0.0022);
      }
    });
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement === this.element) {
        // Discard late grants after Escape, blur, or a return to the tablet.
        if (this.mode === 'locked') return;
        if (this.capture === 'requested') this.setMode('locked');
        else document.exitPointerLock();
      } else if (this.mode === 'locked') {
        this.retryAfter = performance.now() + UNLOCK_COOLDOWN_MS;
        this.setMode('drag');
      } else if (this.capture === 'after-exit') {
        // Resume can arrive before exitPointerLock has completed.
        void this.requestLock();
      }
    });
  }

  get locked() {
    return this.mode === 'locked' || this.mode === 'touch';
  }

  /** Turns the view by an angle in radians (before the sensitivity setting). */
  look(dx: number, dy: number) {
    const s = this.settings.sensitivity;
    this.yaw -= dx * s;
    this.pitch -= dy * s * (this.settings.invertY ? -1 : 1);
    this.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.pitch));
  }

  /** The on-screen stick: forward and right in -1..1. */
  setStick(forward: number, right: number, run: boolean) {
    this.stick.forward = forward;
    this.stick.right = right;
    this.stick.run = run;
  }

  /** The on-screen flight stick, along: climb (up to 1) or descend (down to -1). */
  setClimb(up: number) {
    this.touchClimb = up;
  }

  /** The on-screen flight stick, across: turn the drone right (up to 1) or left (down to -1). */
  setTurn(right: number) {
    this.touchTurn = right;
  }

  /** While a finger is on the view, the pilot looks around and the drone keeps to its stick. */
  setOrbit(held: boolean) {
    if (held) this.touchOrbit ??= { yaw: 0, pitch: 0 };
    else this.touchOrbit = null;
  }

  /** Moves the held view (`setOrbit`) by an angle in radians (before the sensitivity setting). */
  orbit(dx: number, dy: number) {
    if (!this.touchOrbit) return;
    const s = this.settings.sensitivity;
    this.touchOrbit.yaw -= dx * s;
    this.touchOrbit.pitch -= dy * s * (this.settings.invertY ? -1 : 1);
  }

  /** An on-screen button, as one press of its key. */
  press(action: TouchAction) {
    if (!this.enabled || this.mode === 'idle') return;
    if (action === 'jump') this.jumpQueued = true;
    else if (action === 'interact') this.interactQueued = true;
    else if (action === 'view') this.viewQueued = true;
    else this.homeQueued = true;
  }

  private setMode(mode: ControlMode) {
    if (this.mode === mode) return;
    this.cancelLockRetry();
    this.mode = mode;
    this.drag = null;
    if (mode === 'idle') this.clearInput(false);
    this.onModeChange?.(mode);
  }

  resume(source?: 'escape') {
    this.pad.blockPlay();
    this.setMode(this.touch ? 'touch' : 'drag');
    if (!this.touch && !this.usingGamepad && source !== 'escape' && typeof this.element.requestPointerLock === 'function') {
      this.retryOnMovement = true;
      // Request synchronously during the gesture that resumes play.
      if (document.pointerLockElement === this.element) this.capture = 'after-exit';
      else void this.requestLock();
    }
  }

  private cancelLockRetry() {
    this.lockRequest++;
    this.capture = null;
    this.retryOnMovement = false;
    window.clearTimeout(this.retryTimer);
  }

  private async requestLock(raw = true): Promise<void> {
    if (this.mode !== 'drag' || this.drag || !this.element.requestPointerLock || document.pointerLockElement) return;
    this.capture = 'requested';
    const request = ++this.lockRequest;
    window.clearTimeout(this.retryTimer);
    try {
      if (raw) await this.element.requestPointerLock({ unadjustedMovement: true });
      else await this.element.requestPointerLock();
    } catch (error) {
      if (request !== this.lockRequest) return;
      // Only retry immediately for browsers that don't support raw input.
      if (raw && (error instanceof TypeError || (error instanceof DOMException && error.name === 'NotSupportedError'))) {
        return this.requestLock(false);
      }
      // A quick Resume click can still be within the browser's unlock cooldown.
      // Retry once after it expires, only while that gesture remains active.
      const delay = this.retryAfter - performance.now();
      if (delay > 0 && navigator.userActivation?.isActive && error instanceof DOMException && error.name === 'SecurityError') {
        this.retryTimer = window.setTimeout(() => {
          this.retryAfter = 0;
          if (document.hasFocus() && navigator.userActivation.isActive) void this.requestLock(raw);
        }, delay);
      }
    }
  }

  release() {
    this.setMode('idle');
    if (document.pointerLockElement === this.element) document.exitPointerLock();
  }

  /** V (a click of the right stick, the on-screen view button): whether the view was switched since the last call. */
  takeView() {
    const v = this.viewQueued;
    this.viewQueued = false;
    return v && this.enabled && this.mode !== 'idle';
  }

  private clearInput(resetPad = true) {
    this.keys.clear();
    this.drag = null;
    this.lookHeld = false;
    this.touchOrbit = null;
    this.jumpQueued = this.interactQueued = this.homeQueued = this.viewQueued = false;
    this.setStick(0, 0, false);
    this.touchClimb = this.touchTurn = 0;
    this.pad.blockPlay();
    if (resetPad) this.pad.reset();
  }

  /** Events inside the same-origin map do not bubble to the main document. */
  trackDevice(doc: Document) {
    const standardInput = () => this.setGamepad(false);
    doc.addEventListener('keydown', standardInput, true);
    doc.addEventListener('pointerdown', standardInput, true);
  }

  private setGamepad(on: boolean) {
    if (this.usingGamepad === on) return;
    this.usingGamepad = on;
    if (on) this.cancelLockRetry();
    this.onDeviceChange?.(on);
  }

  pollGamepad() {
    let pads: (Gamepad | null)[] = [];
    try {
      if (!document.hidden && document.hasFocus()) pads = navigator.getGamepads?.() ?? [];
    } catch {
      // An embedding browser may deny access to the Gamepad API.
    }
    this.pad.poll(pads, performance.now());
    if (!this.pad.state) this.setGamepad(false);
    else if (this.pad.active) this.setGamepad(true);
    if (this.playPad && this.pad.pressed & Pad.RS) this.viewQueued = true;
    return this.pad;
  }

  private get playPad() {
    return this.enabled && this.mode !== 'idle' ? this.pad.playing : null;
  }

  get looking() {
    return this.enabled && this.mode !== 'idle' && (this.lookHeld || !!this.touchOrbit || !!((this.playPad?.held ?? 0) & Pad.RB));
  }

  /**
   * Keep gamepad and touch camera deltas separate from the heading, even on the very first frame
   * of RB. `heading` is the drone's own (rad), which the on-screen stick's turn stays close to.
   */
  sampleFlight(dt: number, manual: boolean, heading = this.yaw) {
    const walk = this.sample(dt, true);
    const k = this.keys;
    const pad = this.playPad;
    let up = 0;
    let turn = 0;
    let orbit = null;
    if (this.enabled && this.mode !== 'idle') {
      if (k.has('Space')) up += 1;
      if (k.has('ShiftLeft') || k.has('ShiftRight') || k.has('KeyC')) up -= 1;
      up += this.touchClimb;
      turn = this.touchTurn;
      if (manual && turn) {
        const lead = Math.atan2(Math.sin(heading - this.yaw), Math.cos(heading - this.yaw));
        if (lead * Math.sign(turn) < TOUCH_TURN_LEAD) this.yaw -= turn * TOUCH_TURN * dt * this.settings.sensitivity;
      }
      if (this.touchOrbit) {
        orbit = this.touchOrbit;
        this.touchOrbit = { yaw: 0, pitch: 0 };
      }
    }
    if (pad) {
      up += Math.max(pad.rt, pad.held & Pad.A ? 1 : 0) - Math.max(pad.lt, pad.held & Pad.B ? 1 : 0);
      const gain = dt * this.settings.sensitivity;
      if (pad.held & Pad.RB) {
        orbit = { yaw: -pad.look.x * 2.6 * gain, pitch: -pad.look.y * 2 * gain * (this.settings.invertY ? -1 : 1) };
      } else if (manual && !this.looking) {
        this.yaw -= pad.steer * 2.6 * gain;
      }
    }
    return {
      forward: walk.forward, right: walk.right, up: Math.max(-1, Math.min(1, up)),
      /** The on-screen stick's push to the side: `yaw` has it already, and on autopilot it takes over. */
      turn,
      interact: walk.interact, home: walk.home, look: this.lookHeld, orbit, yaw: this.yaw,
    };
  }

  /** Consume one frame of movement and queued button presses. */
  sample(dt: number, flying = false): MoveInput & { interact: boolean; home: boolean } {
    let forward = 0;
    let right = 0;
    const k = this.keys;
    const playing = this.enabled && this.mode !== 'idle';
    if (playing) {
      if (k.has('KeyW') || k.has('ArrowUp')) forward += 1;
      if (k.has('KeyS') || k.has('ArrowDown')) forward -= 1;
      if (k.has('KeyD') || k.has('ArrowRight')) right += 1;
      if (k.has('KeyA') || k.has('ArrowLeft')) right -= 1;
      forward += this.stick.forward;
      right += this.stick.right;
    }
    const pad = this.playPad;
    if (pad) {
      forward -= pad.move.y;
      right += pad.move.x;
      if (!flying) this.look(pad.look.x * 2.6 * dt, pad.look.y * 2 * dt);
    }
    const pressed = pad ? this.pad.pressed : 0;
    const run = playing && (k.has('ShiftLeft') || k.has('ShiftRight') || this.stick.run || (!!pad && this.pad.running));
    const jump = playing && (this.jumpQueued || !!(pressed & Pad.A));
    const interact = playing && (this.interactQueued || !!(pressed & Pad.X));
    const home = playing && (this.homeQueued || !!(pressed & Pad.Y));
    this.jumpQueued = this.interactQueued = this.homeQueued = false;
    return { forward, right, run, jump, interact, home, yaw: this.yaw };
  }
}

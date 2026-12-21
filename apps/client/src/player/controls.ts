import type { MoveInput } from '@oilrig/shared';

const PITCH_LIMIT = Math.PI / 2 - 0.01;
const DRAG_THRESHOLD = 4; // CSS pixels of slack for a click
// Chromium refuses capture for 1.25 s after a browser-handled Escape.
const UNLOCK_COOLDOWN_MS = 1300;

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
  /** Right mouse button (or RB) held: looking around without steering the drone. */
  private lookHeld = false;
  private padLook = false;
  private padPrev = { jump: false, interact: false, home: false, view: false };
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
  private touchLook = false;

  constructor(element: HTMLElement) {
    this.element = element;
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
      this.cancelLockRetry();
      this.keys.clear();
      this.lookHeld = false;
      this.drag = null;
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
        // A second Tab can arrive before exitPointerLock has completed.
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

  /** The on-screen climb and descend buttons of the drone: -1, 0 or 1. */
  setClimb(up: number) {
    this.touchClimb = up;
  }

  /** The on-screen look-around button of the drone, held like the right mouse button. */
  setLook(held: boolean) {
    this.touchLook = held;
  }

  /** An on-screen button, as one press of its key. */
  press(action: TouchAction) {
    if (!this.enabled) return;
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
    if (mode === 'idle') {
      this.keys.clear();
      this.lookHeld = false;
      this.setStick(0, 0, false);
      this.touchClimb = 0;
      this.touchLook = false;
    }
    this.onModeChange?.(mode);
  }

  resume(source?: 'escape') {
    this.setMode(this.touch ? 'touch' : 'drag');
    if (!this.touch && source !== 'escape' && typeof this.element.requestPointerLock === 'function') {
      this.retryOnMovement = true;
      // Request synchronously while the Tab keydown or Resume click is active.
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
    return v && this.enabled;
  }

  /** Whether the look-around button is held (right mouse button, RB, or the on-screen one). */
  get looking() {
    return this.enabled && (this.lookHeld || this.padLook || this.touchLook);
  }

  private gamepad(): Gamepad | null {
    const pads = navigator.getGamepads?.() ?? [];
    for (const p of pads) if (p && p.connected) return p;
    return null;
  }

  /** Flying the drone: stick in the view frame, Space climbs, Shift or C descends, H (or Y) flies home, the right mouse button (or RB) looks around. */
  sampleFlight(dt: number) {
    const walk = this.sample(dt);
    const k = this.keys;
    let up = 0;
    if (this.enabled) {
      if (k.has('Space')) up += 1;
      if (k.has('ShiftLeft') || k.has('ShiftRight') || k.has('KeyC')) up -= 1;
      up += this.touchClimb;
      const pad = this.gamepad();
      if (pad) up += (pad.buttons[7]?.value ?? 0) - (pad.buttons[6]?.value ?? 0) + (pad.buttons[0]?.pressed ? 1 : 0) - (pad.buttons[1]?.pressed ? 1 : 0);
    }
    return { forward: walk.forward, right: walk.right, up: Math.max(-1, Math.min(1, up)), interact: walk.interact, home: walk.home, look: this.looking, yaw: this.yaw };
  }

  /** Samples the current input. Consumes queued jump/interact/home presses. */
  sample(dt: number): MoveInput & { interact: boolean; home: boolean } {
    let forward = 0;
    let right = 0;
    const k = this.keys;
    if (this.enabled) {
      if (k.has('KeyW') || k.has('ArrowUp')) forward += 1;
      if (k.has('KeyS') || k.has('ArrowDown')) forward -= 1;
      if (k.has('KeyD') || k.has('ArrowRight')) right += 1;
      if (k.has('KeyA') || k.has('ArrowLeft')) right -= 1;
      forward += this.stick.forward;
      right += this.stick.right;
    }
    let run = k.has('ShiftLeft') || k.has('ShiftRight') || this.stick.run;
    let jump = this.jumpQueued;
    let interact = this.interactQueued;
    let home = this.homeQueued;
    this.jumpQueued = false;
    this.interactQueued = false;
    this.homeQueued = false;

    const pad = this.enabled ? this.gamepad() : null;
    if (pad) {
      const dz = (v: number) => (Math.abs(v) < 0.15 ? 0 : v);
      forward -= dz(pad.axes[1] ?? 0);
      right += dz(pad.axes[0] ?? 0);
      const lx = dz(pad.axes[2] ?? 0);
      const ly = dz(pad.axes[3] ?? 0);
      this.yaw -= lx * 2.6 * dt * this.settings.sensitivity;
      this.pitch -= ly * 2.0 * dt * this.settings.sensitivity * (this.settings.invertY ? -1 : 1);
      this.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.pitch));
      const pj = !!pad.buttons[0]?.pressed;
      const pi = !!pad.buttons[2]?.pressed;
      const ph = !!pad.buttons[3]?.pressed;
      const pv = !!pad.buttons[11]?.pressed;
      if (pj && !this.padPrev.jump) jump = true;
      if (pi && !this.padPrev.interact) interact = true;
      if (ph && !this.padPrev.home) home = true;
      if (pv && !this.padPrev.view) this.viewQueued = true;
      this.padPrev = { jump: pj, interact: pi, home: ph, view: pv };
      this.padLook = !!pad.buttons[5]?.pressed;
      if (pad.buttons[10]?.pressed || pad.buttons[4]?.pressed) run = true;
    } else this.padLook = false;
    return { forward, right, run, jump, interact, home, yaw: this.yaw };
  }
}

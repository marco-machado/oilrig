import { isPhone } from '../render/quality.ts';
import { el, onTap, ownTouches } from '../ui/components/dom.ts';
import { type IconName, icon } from '../ui/components/icons.ts';
import type { Controls } from './controls.ts';
import { STICK_RADIUS, stickVector } from './stick.ts';
import '../ui/touch.css';

/** Radians of turn per CSS pixel of a look drag (before the sensitivity setting). */
const LOOK_SPEED = 0.0045;
/** The stick starts where a thumb lands in this part of the screen; a drag anywhere else looks around. */
const STICK_ZONE = { width: 0.42, top: 0.3 };

/** What the on-screen controls feed: the game's Controls. */
export type TouchInput = Pick<Controls, 'look' | 'setStick' | 'setClimb' | 'setLook' | 'press'>;

export interface TouchHandlers {
  onMenu(): void;
  onChat(): void;
}

/** Where the player is, which decides the buttons shown: on foot, flying the drone, or riding in it. */
export type TouchSeat = 'foot' | 'pilot' | 'passenger';

/** True where the main way of pointing is a finger (phones and tablets), or with ?touch in the URL. */
export function wantsTouchControls(): boolean {
  return new URLSearchParams(location.search).has('touch') || isPhone();
}

/**
 * The on-screen controls of a touch screen: a stick that appears under the left thumb, a drag
 * anywhere else to look around, and buttons for what the keyboard does. All of it goes into
 * Controls, so the game reads touch like any other input.
 */
export class TouchControls {
  /** The controls' element, for the HUD to hold. */
  readonly root = el('div', { class: 'oh-touch' });
  private readonly controls: TouchInput;
  private readonly surface: HTMLElement;
  private readonly ring = el('div', { class: 'oh-touch__ring' });
  private readonly knob = el('div', { class: 'oh-touch__knob' });
  private readonly jump: HTMLButtonElement;
  private readonly descend: HTMLButtonElement;
  /** The pilot's own buttons: fly home, and look around. */
  private readonly pilotRow = el('div', { class: 'oh-touch__row' });
  private seat: TouchSeat | null = null;
  private stickPointer: number | null = null;
  private stickOrigin = { x: 0, y: 0 };
  private readonly looks = new Map<number, { x: number; y: number }>();
  /** The fingers on the world that landed while playing, also once the menu or the chat has opened over them. */
  private readonly playing = new Set<number>();
  private liftedPlaying = false;
  private climbing = 0;
  private descending = 0;

  /** `surface` is the game's canvas: touches on it move and look. */
  constructor(controls: TouchInput, surface: HTMLElement, handlers: TouchHandlers) {
    this.controls = controls;
    this.surface = surface;

    this.ring.append(this.knob);
    this.ring.hidden = true;
    this.ring.style.setProperty('--r', `${STICK_RADIUS}px`);

    this.jump = this.button('up', 'Jump, or climb in the drone', 'oh-touch__btn--jump');
    this.hold(this.jump, (down) => {
      if (down) controls.press('jump');
      this.climbing = down ? 1 : 0;
      this.syncClimb();
    });
    this.descend = this.button('down', 'Descend', 'oh-touch__btn--descend');
    this.hold(this.descend, (down) => {
      this.descending = down ? 1 : 0;
      this.syncClimb();
    });
    const use = this.button(null, 'Use', 'oh-touch__btn--use');
    use.append('Use');
    this.hold(use, (down) => down && controls.press('interact'));
    const home = this.button('home', 'Fly home', 'oh-touch__btn--home');
    this.hold(home, (down) => down && controls.press('home'));
    // Held like the right mouse button, and the same finger then drags the view: the drone
    // keeps its heading meanwhile, and the view swings back when the finger lifts.
    const look = this.button('eye', 'Look around without turning the drone (drag from here)', 'oh-touch__btn--look');
    this.hold(
      look,
      (down) => controls.setLook(down),
      (dx, dy) => controls.look(dx * LOOK_SPEED, dy * LOOK_SPEED),
    );
    const view = this.button('view', 'View from behind, and back', 'oh-touch__btn--view');
    onTap(view, () => controls.press('view'));
    const chat = this.button('chat', 'Chat', 'oh-touch__btn--chat');
    onTap(chat, () => handlers.onChat());
    const menu = this.button('menu', 'Menu', 'oh-touch__btn--menu');
    onTap(menu, () => handlers.onMenu());

    this.pilotRow.append(home, look);
    this.root.append(
      this.ring,
      el('div', { class: 'oh-touch__top' }, view, chat, menu),
      el('div', { class: 'oh-touch__pad' }, this.pilotRow, el('div', { class: 'oh-touch__row' }, this.descend, use, this.jump)),
    );
    this.root.hidden = true;
    this.setSeat('foot');

    // A thumb on the stick or on a button must not leave the other fingers' taps dead.
    ownTouches(surface);
    ownTouches(this.root);
    surface.addEventListener('pointerdown', (e) => this.down(e));
    surface.addEventListener('pointermove', (e) => this.move(e));
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) surface.addEventListener(type, (e) => this.up(e));
  }

  /** Shown while playing; hidden under the menu, the chat and the start screen. */
  setActive(on: boolean) {
    if (this.root.hidden === !on) return;
    this.root.hidden = !on;
    if (!on) this.release();
  }

  /**
   * The buttons for where the player is. Flying the drone the jump button climbs, and descend,
   * fly home and look around appear; a passenger has nothing to jump or climb with.
   */
  setSeat(seat: TouchSeat) {
    if (seat === this.seat) return;
    this.seat = seat;
    const pilot = seat === 'pilot';
    this.jump.hidden = seat === 'passenger';
    this.descend.hidden = !pilot;
    this.pilotRow.hidden = !pilot;
    this.root.classList.toggle('is-aboard', seat !== 'foot');
    // A button that went away while a finger was on it is let go.
    if (seat === 'passenger') this.climbing = 0;
    if (!pilot) {
      this.descending = 0;
      this.controls.setLook(false);
    }
    this.syncClimb();
  }

  /**
   * True when the finger that last left the world had landed there while playing: on the stick,
   * or to look around. A click the browser makes of it is no tap on the world, so a thumb that
   * lifts from the stick after another finger opened the menu does not close it again.
   */
  get endedPlay(): boolean {
    return this.liftedPlaying;
  }

  private button(name: IconName | null, label: string, cls: string): HTMLButtonElement {
    return el('button', { type: 'button', class: `oh-touch__btn ${cls}`, 'aria-label': label }, name ? icon(name) : null);
  }

  /**
   * Calls `on(true)` when a finger lands on the button and `on(false)` when it leaves, and
   * `drag` with each move of that finger in between (CSS pixels).
   */
  private hold(b: HTMLButtonElement, on: (down: boolean) => void, drag?: (dx: number, dy: number) => void) {
    let pointer: number | null = null;
    let last = { x: 0, y: 0 };
    b.addEventListener('pointerdown', (e) => {
      if (pointer !== null) return;
      pointer = e.pointerId;
      last = { x: e.clientX, y: e.clientY };
      b.setPointerCapture(e.pointerId);
      b.classList.add('is-down');
      on(true);
      e.preventDefault();
    });
    if (drag) {
      b.addEventListener('pointermove', (e) => {
        if (e.pointerId !== pointer) return;
        drag(e.clientX - last.x, e.clientY - last.y);
        last = { x: e.clientX, y: e.clientY };
      });
    }
    const end = (e: PointerEvent) => {
      if (e.pointerId !== pointer) return;
      pointer = null;
      b.classList.remove('is-down');
      on(false);
    };
    b.addEventListener('pointerup', end);
    b.addEventListener('pointercancel', end);
    b.addEventListener('lostpointercapture', end);
    b.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private syncClimb() {
    this.controls.setClimb(this.climbing - this.descending);
  }

  private down(e: PointerEvent) {
    if (this.root.hidden) return;
    this.playing.add(e.pointerId);
    try {
      this.surface.setPointerCapture(e.pointerId);
    } catch {
      // The pointer is already gone: its moves simply stop.
    }
    const inZone = e.clientX < window.innerWidth * STICK_ZONE.width && e.clientY > window.innerHeight * STICK_ZONE.top;
    if (inZone && this.stickPointer === null) {
      this.stickPointer = e.pointerId;
      this.stickOrigin = { x: e.clientX, y: e.clientY };
      // The HUD that holds the controls keeps clear of the notch, so it may not start at the screen's corner.
      const box = this.root.getBoundingClientRect();
      this.ring.style.left = `${e.clientX - box.left}px`;
      this.ring.style.top = `${e.clientY - box.top}px`;
      this.ring.hidden = false;
      this.setStick(0, 0);
    } else {
      this.looks.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    e.preventDefault();
  }

  private move(e: PointerEvent) {
    if (e.pointerId === this.stickPointer) {
      this.setStick(e.clientX - this.stickOrigin.x, e.clientY - this.stickOrigin.y);
      return;
    }
    const last = this.looks.get(e.pointerId);
    if (!last) return;
    this.controls.look((e.clientX - last.x) * LOOK_SPEED, (e.clientY - last.y) * LOOK_SPEED);
    last.x = e.clientX;
    last.y = e.clientY;
  }

  private up(e: PointerEvent) {
    if (e.type === 'pointerup') this.liftedPlaying = this.playing.has(e.pointerId);
    this.playing.delete(e.pointerId);
    this.looks.delete(e.pointerId);
    if (e.pointerId !== this.stickPointer) return;
    this.stickPointer = null;
    this.ring.hidden = true;
    this.controls.setStick(0, 0, false);
  }

  private setStick(dx: number, dy: number) {
    const s = stickVector(dx, dy);
    this.controls.setStick(s.forward, s.right, s.run);
    this.knob.style.transform = `translate(${s.knobX}px, ${s.knobY}px)`;
    this.ring.classList.toggle('is-running', s.run);
  }

  private release() {
    this.stickPointer = null;
    this.looks.clear();
    this.ring.hidden = true;
    this.climbing = 0;
    this.descending = 0;
    this.controls.setStick(0, 0, false);
    this.controls.setLook(false);
    this.syncClimb();
  }
}

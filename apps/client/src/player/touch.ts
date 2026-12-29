import { isPhone } from '../render/quality.ts';
import { el, onTap, ownTouches } from '../ui/components/dom.ts';
import { type IconName, icon } from '../ui/components/icons.ts';
import { type DialKey, TouchDials, type TouchState } from '../ui/touchDials.ts';
import { TouchNews } from '../ui/touchNews.ts';
import type { Controls } from './controls.ts';
import { flightStick, STICK_RADIUS, staysRunning, stickVector } from './stick.ts';
import '../ui/touch.css';

/** Radians of turn per CSS pixel of a look drag (before the sensitivity setting). */
const LOOK_SPEED = 0.0045;
/** A thumb that lands in this part of the screen has the left stick, wherever its dial is; a drag anywhere else looks around. */
const STICK_ZONE = { width: 0.42, top: 0.3 };
/** The knob goes this much farther out while running, onto the mark on the ring's edge. */
const RUN_REACH = 1.38;
/**
 * A second tap on a key this soon (ms) after it did something else, or after it switched the
 * autopilot, was meant for the first: boarding by a double tap does not climb out again.
 */
const DOUBLE_TAP_MS = 700;

/** What the on-screen controls feed: the game's Controls. */
export type TouchInput = Pick<Controls, 'look' | 'orbit' | 'setOrbit' | 'setStick' | 'setClimb' | 'setTurn' | 'press'>;

export interface TouchHandlers {
  onMenu(): void;
  onChat(): void;
  onPhoto(): void;
}

/** Degrees added to the field-of-view setting on a screen held upright. */
const UPRIGHT_FOV = 18;

/**
 * The vertical field of view (degrees) on a touch screen of this shape. The setting is the
 * view's height, and on an upright phone 72° of height leave some 40° across, too little to
 * find the way by: there the view opens to 90°.
 */
export function touchFov(setting: number, aspect: number): number {
  return aspect < 1 ? setting + UPRIGHT_FOV : setting;
}

/** True where the main way of pointing is a finger (phones and tablets), or with ?touch in the URL. */
export function wantsTouchControls(): boolean {
  return new URLSearchParams(location.search).has('touch') || isPhone();
}

interface Thumb {
  id: number;
  x: number;
  y: number;
}

/**
 * The on-screen controls of a touch screen: the left thumb's stick, the right thumb's dial of
 * keys, with the drone's stick in it while flying, and a drag anywhere else to look around.
 * All of it goes into Controls, so the game reads touch like any other input.
 */
export class TouchControls {
  /** The controls' element, for the HUD to hold. */
  readonly root = el('div', { class: 'oh-touch' });
  /** What people and the game say while the chat is closed. */
  readonly news: TouchNews;
  private readonly controls: TouchInput;
  private readonly surface: HTMLElement;
  private readonly handlers: TouchHandlers;
  private readonly dials = new TouchDials((key) => this.act(key));
  private state: TouchState = { seat: 'foot', grounded: true, atPad: true, use: null, hint: null, heading: 0, flight: null, autopilot: null };
  /** Where each thumb went down on its stick. */
  private left: Thumb | null = null;
  private right: Thumb | null = null;
  private running = false;
  private readonly looks = new Map<number, { x: number; y: number }>();
  private readonly held = new Map<number, DialKey>();
  private last: { key: DialKey; exit: boolean; at: number } | null = null;
  /** The fingers on the world that landed while playing, also once the menu or the chat has opened over them. */
  private readonly playing = new Set<number>();
  private liftedPlaying = false;

  /** `surface` is the game's canvas: touches on it move, look and press the dial's keys. */
  constructor(controls: TouchInput, surface: HTMLElement, handlers: TouchHandlers) {
    this.controls = controls;
    this.surface = surface;
    this.handlers = handlers;
    this.news = new TouchNews(() => handlers.onChat());

    const chat = this.button('chat', 'Chat', handlers.onChat);
    chat.append(this.news.badge);
    const menu = this.button('menu', 'Menu', handlers.onMenu);
    this.root.append(...this.dials.parts, el('div', { class: 'oh-touch__top' }, chat, menu), this.news.bubble, this.news.line);
    this.root.hidden = true;
    new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (!width) return;
      this.dials.resize(width, height);
      this.dials.draw(this.state);
      this.news.layout();
    }).observe(this.root);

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

  /** Where the player is and what there is to do and to read there. Runs every frame. */
  update(state: TouchState) {
    const moved = state.seat !== this.state.seat;
    this.state = state;
    if (moved) {
      this.root.dataset.seat = state.seat;
      // A stick that went away while a thumb was on it is let go.
      if (state.seat !== 'pilot') this.restRight();
      if (state.seat === 'passenger') this.restLeft();
      this.syncOrbit();
    }
    if (this.root.hidden) return;
    this.dials.draw(state);
    if (moved) this.news.layout();
  }

  /**
   * True when the finger that last left the world had landed there while playing: on the stick,
   * or to look around. A click the browser makes of it is no tap on the world, so a thumb that
   * lifts from the stick after another finger opened the menu does not close it again.
   */
  get endedPlay(): boolean {
    return this.liftedPlaying;
  }

  private button(name: IconName & ('chat' | 'menu'), label: string, on: () => void): HTMLButtonElement {
    const b = el('button', { type: 'button', class: `oh-touch__btn oh-touch__btn--${name}`, 'aria-label': label }, icon(name));
    onTap(b, on);
    return b;
  }

  private act(key: DialKey) {
    const { controls, state } = this;
    const exit = key === 'use' && state.seat !== 'foot';
    const at = performance.now();
    const last = this.last;
    if (last && last.key === key && (last.exit !== exit || key === 'home') && at - last.at < DOUBLE_TAP_MS) return;
    this.last = { key, exit, at };
    if (key === 'photo') this.handlers.onPhoto();
    else if (key !== 'use') controls.press(key);
    else if (exit || state.use) controls.press('interact');
  }

  private down(e: PointerEvent) {
    if (this.root.hidden) return;
    this.playing.add(e.pointerId);
    try {
      this.surface.setPointerCapture(e.pointerId);
    } catch {
      // The pointer is already gone: its moves simply stop.
    }
    const at = { x: e.clientX, y: e.clientY };
    const { seat } = this.state;
    const key = this.dials.at(at.x, at.y);
    if (key) {
      this.held.set(e.pointerId, key);
      this.dials.press(key, true);
      this.act(key);
    }
    if (!key && !this.right && this.dials.onFlightStick(at.x, at.y)) {
      this.right = { id: e.pointerId, ...at };
    } else if (!key && !this.left && seat !== 'passenger' && at.x < window.innerWidth * STICK_ZONE.width && at.y > window.innerHeight * STICK_ZONE.top) {
      this.left = { id: e.pointerId, ...at };
    } else {
      // A finger that slides off a key goes on looking around.
      this.looks.set(e.pointerId, at);
      this.syncOrbit();
    }
    e.preventDefault();
  }

  private move(e: PointerEvent) {
    if (e.pointerId === this.left?.id) {
      this.moveLeft(e.clientX - this.left.x, e.clientY - this.left.y);
      return;
    }
    if (e.pointerId === this.right?.id) {
      const [dx, dy] = [e.clientX - this.right.x, e.clientY - this.right.y];
      const { climb, turn } = flightStick(dx, dy);
      this.controls.setClimb(climb);
      this.controls.setTurn(turn);
      const knob = stickVector(dx, dy);
      this.dials.knob('fly', knob.knobX, knob.knobY);
      return;
    }
    const last = this.looks.get(e.pointerId);
    if (!last) return;
    const [dx, dy] = [(e.clientX - last.x) * LOOK_SPEED, (e.clientY - last.y) * LOOK_SPEED];
    // The pilot's view is free of the drone's heading, which only the flight stick turns.
    if (this.state.seat === 'pilot') this.controls.orbit(dx, dy);
    else this.controls.look(dx, dy);
    last.x = e.clientX;
    last.y = e.clientY;
  }

  private up(e: PointerEvent) {
    const id = e.pointerId;
    if (e.type === 'pointerup') this.liftedPlaying = this.playing.has(id);
    this.playing.delete(id);
    this.letGoOfKey(id);
    if (this.looks.delete(id)) this.syncOrbit();
    if (id === this.left?.id) this.restLeft();
    if (id === this.right?.id) this.restRight();
  }

  private moveLeft(dx: number, dy: number) {
    this.setRunning(this.state.seat === 'foot' && staysRunning(dx, dy, this.running));
    const s = stickVector(dx, dy, this.running);
    this.controls.setStick(s.forward, s.right, this.running);
    this.dials.knob('stick', s.knobX, this.running && Math.hypot(dx, dy) > STICK_RADIUS ? s.knobY * RUN_REACH : s.knobY);
  }

  private setRunning(on: boolean) {
    if (on === this.running) return;
    this.running = on;
    this.dials.setRunning(on);
  }

  private restLeft() {
    this.left = null;
    this.setRunning(false);
    this.dials.knob('stick', 0, 0);
    this.controls.setStick(0, 0, false);
  }

  private restRight() {
    this.right = null;
    this.dials.knob('fly', 0, 0);
    this.controls.setClimb(0);
    this.controls.setTurn(0);
  }

  private letGoOfKey(id: number) {
    const key = this.held.get(id);
    if (!key) return;
    this.held.delete(id);
    this.dials.press(key, false);
  }

  private syncOrbit() {
    this.controls.setOrbit(this.state.seat === 'pilot' && this.looks.size > 0);
  }

  private release() {
    this.restLeft();
    this.restRight();
    this.looks.clear();
    this.syncOrbit();
    for (const id of [...this.held.keys()]) this.letGoOfKey(id);
  }
}

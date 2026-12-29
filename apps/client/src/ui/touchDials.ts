import { el, setText, svg } from './components/dom.ts';
import { type IconName, icon } from './components/icons.ts';

/** Where the player is, which decides the controls shown: on foot, flying the drone, or riding in it. */
export type TouchSeat = 'foot' | 'pilot' | 'passenger';

/** The keys around the right thumb, in their places from the left up. A key keeps its place whether the others show or not. */
const KEYS = ['use', 'view', 'photo', 'home'] as const;
export type DialKey = (typeof KEYS)[number] | 'jump';

/** What the controls show this frame. */
export interface TouchState {
  seat: TouchSeat;
  /** The drone the player sits in stands on something. */
  grounded: boolean;
  /** The drone stands on its helipad: nowhere to fly home to. */
  atPad: boolean;
  /** On foot: what the Use key would do here, or null with nothing in reach. */
  use: string | null;
  /** On foot: a word on what is in reach when there is nothing to do about it. */
  hint: string | null;
  /** Where the camera looks, in degrees clockwise from north. */
  heading: number;
  /** The pilot's readout: metres above the helipad, m/s over the ground and m/s of climb. */
  flight: { height: number; speed: number; climb: number } | null;
  /** Flying itself home: what it is doing. */
  autopilot: string | null;
}

// The dials are drawn in units of --u (touch.css) around the middle of the thumb's stick; angles in degrees, clockwise from the right.
const RING = 70;
const KEY_FROM = 162;
const KEY_STEP = 35;
const KEY_INNER = 76;
const KEY_OUTER = 132;
const CAPTION = 147;
/** The part of the caption's circle a text can lie on. */
const CAPTION_FROM = 100;
const CAPTION_SWEEP = 230;
/** Held sideways, a screen this high (CSS pixels) has room for a band over the keys. */
const BAND_HEIGHT = 345;
/** The square the keys are drawn in, and where the stick's middle is in it. */
const KEYS_BOX = 226;
const KEYS_MIDDLE = 152;
/** How far the drawn knob follows the thumb. */
const KNOB_TRAVEL = 0.62;
/** A thumb this near the flight stick (CSS pixels) has it. */
const NEAR = 22;

const polar = (r: number, deg: number) => [r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180)].map((v) => +v.toFixed(2)) as [number, number];
const arc = (r: number, from: number, to: number) => `M${polar(r, from)}A${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${polar(r, to)}`;

/** The key at a point (units from the middle of the right thumb's stick), 'hub' on the stick or the jump button itself, or null beside them. */
export function dialAt(x: number, y: number): Exclude<DialKey, 'jump'> | 'hub' | null {
  const d = Math.hypot(x, y);
  if (d <= (RING + KEY_INNER) / 2) return 'hub';
  if (d > KEY_OUTER + 6) return null;
  const a = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  return KEYS[Math.floor((a - KEY_FROM) / KEY_STEP)] ?? null;
}

function keySlice(i: number): string {
  const from = KEY_FROM + i * KEY_STEP + 1.1;
  const to = KEY_FROM + (i + 1) * KEY_STEP - 1.1;
  return `${arc(KEY_OUTER, from, to)}L${polar(KEY_INNER, to)}A${KEY_INNER} ${KEY_INNER} 0 0 0 ${polar(KEY_INNER, from)}Z`;
}

/** The dark ring and well both sticks share, `ring` on the ring, and the four ways the knob goes. */
const stickFace = (ring: string) => `<svg viewBox="-80 -80 160 160" aria-hidden="true">
  <circle r="58" class="oh-dial__ring"/><circle r="46" class="oh-dial__well"/>${ring}<circle r="${RING}" class="oh-dial__rim"/>
  <g class="oh-dial__ways"><path d="m-6 -32 6-6 6 6" class="oh-dial__up"/><path d="m-6 32 6 6 6-6"/><path d="m-32 -6-6 6 6 6"/><path d="m32 -6 6 6-6 6"/></g>
  <circle r="20" class="oh-dial__knob"/></svg>`;

function compassRose(): string {
  const names: Record<number, string> = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' };
  let marks = '';
  for (let d = 0; d < 360; d += 15) {
    if (names[d]) marks += `<g transform="translate(${polar(58, d - 90)})"><text dy="4.6"${d ? '' : ' class="is-north"'}>${names[d]}</text></g>`;
    else marks += `<path d="M${polar(67, d - 90)}L${polar(d % 45 ? 63 : 59, d - 90)}"/>`;
  }
  return `<g class="oh-dial__rose">${marks}</g><path d="${arc(75, -122, -58)}" class="oh-dial__run"/><path d="M-6 -80h12l-6 8z" class="oh-dial__mark"/>`;
}

/** The words around the flight stick, each along its side of the ring. */
function flightWords(): string {
  const [left, right] = [polar(62.5, 170), polar(62.5, 10)];
  const sides: [string, string, string][] = [
    ['up', 'UP', arc(53.5, -170, -10)],
    ['right', 'TURN', arc(53.5, -80, 80)],
    ['left', 'TURN', arc(53.5, 100, 260)],
    ['down', 'DOWN', `M${left}A62.5 62.5 0 0 0 ${right}`],
  ];
  return sides
    .map(([side, word, path]) => `<path id="oh-dial-${side}" d="${path}" fill="none"/><text class="oh-dial__word oh-dial__word--${side}"><textPath href="#oh-dial-${side}" startOffset="50%">${word}</textPath></text>`)
    .join('');
}

const KEY_ICON: Record<Exclude<DialKey, 'jump'>, IconName> = { use: 'hand', view: 'eye', photo: 'camera', home: 'home' };
const KEY_WORDS: Record<Exclude<DialKey, 'jump'>, string[]> = { use: ['Use'], view: ['View'], photo: ['Photo'], home: ['Fly', 'home'] };

const readout = (label: string, unit: string, wide = false) => {
  const value = el('span', {});
  return { value, el: el('span', {}, el('b', wide ? { class: 'is-wide' } : {}, label), value, el('small', {}, unit)) };
};

/**
 * What a touch screen's controls look like: the compass around the left stick, the right
 * thumb's dial of keys around the flight stick (on foot, the jump button), the pilot's readout
 * and the word on what Use would do. It draws and says what is where; `TouchControls` takes the fingers.
 */
export class TouchDials {
  private readonly stick = el('div', { class: 'oh-touch__stick' }, svg(stickFace(compassRose())));
  private readonly fly = el('div', { class: 'oh-touch__fly' }, svg(stickFace(flightWords())));
  private readonly dial = el('div', { class: 'oh-touch__dial' });
  private readonly tag = el('div', { class: 'oh-touch__tag' });
  private readonly height = readout('Above pad', 'm');
  private readonly speed = readout('Speed', 'km/h', true);
  private readonly climb = readout('Climb', 'm/s');
  private readonly strip = el('div', { class: 'oh-touch__strip' }, this.height.el, this.speed.el, this.climb.el);
  private readonly keys = new Map<DialKey, HTMLButtonElement>();
  private readonly slices: SVGPathElement[];
  private readonly rose: SVGGElement;
  private readonly letters: SVGTextElement[];
  private readonly band: SVGPathElement;
  private readonly caption: SVGTextPathElement;
  /** In the order they lie over each other. */
  readonly parts: HTMLElement[];
  private size = { width: 0, height: 0 };
  private roseShown = Number.NaN;
  private captionShown = '';

  /** `act` runs a key from the keyboard or a screen reader; fingers go through `at`. */
  constructor(act: (key: DialKey) => void) {
    this.dial.append(
      svg(`<svg viewBox="${-KEYS_MIDDLE} ${-KEYS_MIDDLE} ${KEYS_BOX} ${KEYS_BOX}" aria-hidden="true">
        ${KEYS.map((_, i) => `<path class="oh-dial__key" d="${keySlice(i)}"/>`).join('')}
        <path class="oh-dial__band"/><path id="oh-dial-caption" d="${arc(CAPTION, CAPTION_FROM, CAPTION_FROM + CAPTION_SWEEP)}" fill="none"/>
        <text class="oh-dial__caption" dy="4.8"><textPath href="#oh-dial-caption"></textPath></text></svg>`),
    );
    this.slices = [...this.dial.querySelectorAll<SVGPathElement>('.oh-dial__key')];
    this.band = this.dial.querySelector('.oh-dial__band')!;
    this.caption = this.dial.querySelector('textPath')!;
    this.rose = this.stick.querySelector('.oh-dial__rose')!;
    this.letters = [...this.rose.querySelectorAll('text')];

    const jump = el('button', { type: 'button', class: 'oh-touch__btn oh-touch__btn--jump' }, 'Jump');
    this.keys.set('jump', jump);
    KEYS.forEach((name, i) => {
      const [x, y] = polar((KEY_INNER + KEY_OUTER) / 2, KEY_FROM + (i + 0.5) * KEY_STEP);
      const words = KEY_WORDS[name].flatMap((w, n) => (n ? [' ', el('span', {}, w)] : [el('span', {}, w)]));
      const b = el('button', { type: 'button', class: `oh-touch__btn oh-touch__key oh-touch__btn--${name}` }, icon(KEY_ICON[name]), el('span', { class: 'oh-touch__label' }, ...words));
      b.style.setProperty('--x', String(x));
      b.style.setProperty('--y', String(y));
      this.keys.set(name, b);
    });
    // They take no pointer (touch.css): a click here is the keyboard's or a screen reader's.
    for (const [name, b] of this.keys) b.addEventListener('click', () => act(name));
    this.parts = [this.tag, this.stick, this.dial, this.fly, ...this.keys.values(), this.strip];
  }

  /**
   * The key under a finger. The dial tests the point itself: a browser moves a fingertip to
   * the nearest button's box, and boxes around curved keys overlap their neighbors.
   */
  at(clientX: number, clientY: number): DialKey | null {
    const box = this.dial.getBoundingClientRect();
    const unit = box.width / KEYS_BOX;
    const hit = dialAt((clientX - box.left) / unit - KEYS_MIDDLE, (clientY - box.top) / unit - KEYS_MIDDLE);
    const key = hit === 'hub' ? 'jump' : hit;
    return key && !this.keys.get(key)!.hidden ? key : null;
  }

  /** Whether a finger lands on the flight stick, or close enough to mean it. */
  onFlightStick(clientX: number, clientY: number): boolean {
    if (this.fly.hidden) return false;
    const box = this.fly.getBoundingClientRect();
    return clientX > box.left - NEAR && clientX < box.right + NEAR && clientY > box.top - NEAR && clientY < box.bottom + NEAR;
  }

  /** Marks a key as held, or let go. */
  press(key: DialKey, down: boolean) {
    this.keys.get(key)!.classList.toggle('is-down', down);
    const i = (KEYS as readonly string[]).indexOf(key);
    if (i >= 0) this.slices[i].classList.toggle('is-down', down);
  }

  /** Moves a stick's knob, in CSS pixels from its middle. */
  knob(which: 'stick' | 'fly', x: number, y: number) {
    this[which].querySelector('.oh-dial__knob')!.setAttribute('transform', `translate(${(x * KNOB_TRAVEL).toFixed(1)} ${(y * KNOB_TRAVEL).toFixed(1)})`);
  }

  setRunning(on: boolean) {
    this.stick.classList.toggle('is-running', on);
  }

  /** The room the controls have (touch.css lays them out by it); the caption's place goes by it too. */
  resize(width: number, height: number) {
    this.size = { width, height };
    this.captionShown = '';
  }

  /** Runs every frame the controls are shown: it writes only what changed. */
  draw(s: TouchState) {
    const pilot = s.seat === 'pilot';
    const aboard = s.seat !== 'foot';
    this.stick.hidden = s.seat === 'passenger';
    this.stick.classList.toggle('is-flying', pilot);
    this.fly.hidden = !pilot;
    this.fly.classList.toggle('is-parked', s.grounded);
    this.strip.hidden = !pilot;
    this.keys.get('jump')!.hidden = aboard;

    // Aboard, Use is the way out, which takes a drone on the ground.
    const use = this.keys.get('use')!;
    this.show('use', !aboard || s.grounded, aboard || !!s.use);
    this.show('home', pilot && !s.atPad, !!s.autopilot);
    if (use.classList.contains('is-exit') !== aboard) {
      use.classList.toggle('is-exit', aboard);
      use.replaceChildren(icon(aboard ? 'exit' : KEY_ICON.use), el('span', { class: 'oh-touch__label' }, aboard ? 'Get out' : 'Use'));
    }
    const ready = String(!aboard && !s.use);
    if (use.getAttribute('aria-disabled') !== ready) use.setAttribute('aria-disabled', ready);

    this.drawCaption(aboard ? s.autopilot : (s.use ?? s.hint), aboard, aboard || !!s.use);
    const heading = Math.round(s.heading * 2) / 2;
    if (heading !== this.roseShown) {
      this.roseShown = heading;
      this.rose.setAttribute('transform', `rotate(${-heading})`);
      for (const t of this.letters) t.setAttribute('transform', `rotate(${heading})`);
    }
    if (s.flight) {
      const { height, speed, climb } = s.flight;
      setText(this.height.value, String(Math.round(height) || 0));
      setText(this.speed.value, String(Math.round(speed * 3.6)));
      setText(this.climb.value, Math.abs(climb) < 0.05 ? '0.0' : `${climb > 0 ? '+' : ''}${climb.toFixed(1)}`);
    }
  }

  private show(key: Exclude<DialKey, 'jump'>, on: boolean, lit: boolean) {
    const slice = this.slices[KEYS.indexOf(key)];
    const b = this.keys.get(key)!;
    b.hidden = !on;
    slice.classList.toggle('is-off', !on);
    b.classList.toggle('is-lit', lit);
    slice.classList.toggle('is-lit', lit);
  }

  /**
   * The word on what Use would do, or on what the autopilot is doing. Held upright it lies in a
   * band around the keys. Held sideways, Use's word is a straight tag that starts at the key, as
   * is the autopilot's where a band over its key would reach up into the messages.
   */
  private drawCaption(text: string | null, home: boolean, lit: boolean) {
    const { width, height } = this.size;
    const upright = width < height;
    const beside = !upright && (!home || height < BAND_HEIGHT);
    const key = `${text ?? ''}|${home}|${lit}|${upright}`;
    if (key === this.captionShown || !width) return;
    this.captionShown = key;
    this.tag.hidden = !beside || !text;
    this.tag.textContent = beside ? text : '';
    this.tag.classList.toggle('is-hint', !lit);
    const word = beside ? '' : (text ?? '');
    this.caption.textContent = word;
    this.band.classList.toggle('is-hint', !lit);
    this.caption.parentElement!.classList.toggle('is-hint', !lit);
    if (!word) {
      this.band.removeAttribute('d');
      return;
    }
    // Centered over its key, as far as the screen's edge and the left stick leave room.
    const middle = KEY_FROM + (KEYS.indexOf(home ? 'home' : 'use') + 0.5) * KEY_STEP;
    const half = (((this.caption.getComputedTextLength() / 2 + 3) / CAPTION) * 180) / Math.PI;
    const at = home ? Math.min(middle, 298 - half) : Math.max(middle, 196 + half);
    this.caption.setAttribute('startOffset', `${((at - CAPTION_FROM) / CAPTION_SWEEP) * 100}%`);
    this.band.setAttribute('d', arc(CAPTION, at - half, at + half));
  }
}

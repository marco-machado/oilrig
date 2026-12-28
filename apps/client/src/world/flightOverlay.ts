import { DIMS, MANTA_COMFORT_CONFIG, type MotorRpm } from '@oilrig/shared';
import { el, keys, reveal, setText } from '../ui/components/index.ts';
import type { FlightMode } from './drone.ts';

/** What the flight overlay shows. */
export interface FlightReadout {
  pilot: boolean;
  mode: FlightMode;
  altitude: number;
  ground: number | null;
  speed: number;
  climb: number;
  heading: number;
  /** Body attitude (radians) for the horizon. */
  pitch: number;
  roll: number;
  /** Rotor speed as a fraction of hover rpm. */
  rotor: number;
  motorRpm?: MotorRpm;
  grounded: boolean;
  /** Rotors coming up to speed for a lift-off. */
  spooling: boolean;
  seats: string;
  /** Flying itself home: what it is doing and how far it has to go (m). */
  autopilot: { stage: string; distance: number } | null;
  /** Standing on the helipad (nowhere to fly home to). */
  atPad: boolean;
}

export const distanceText = (metres: number) => (metres >= 1000 ? `${(metres / 1000).toFixed(1)} km` : `${Math.round(metres)} m`);

/** Chase instruments and the compact in-cabin fallback for a clipped or obstructed panel. */
export class FlightOverlay {
  /** The overlay's element, for the HUD to hold. */
  readonly root = el('div', { class: 'oh-flight' });
  private built: {
    values: HTMLElement[];
    hint: HTMLElement;
    mode: string;
    ap: HTMLElement;
    apStage: HTMLElement;
    apDistance: HTMLElement;
    horizon: HTMLElement;
    state: HTMLElement;
    rotorBars: HTMLElement[];
    rpm: HTMLElement;
    attitude: string;
    rotor: number;
    flightState: string;
  } | null = null;

  constructor() {
    this.root.hidden = true;
    // Wrapped controls and autopilot status change the height independently
    // of the viewport. Reserve just that much space for the chat above them.
    new ResizeObserver(([entry]) => {
      this.root.parentElement?.style.setProperty('--flight-height', `${entry.contentRect.height}px`);
    }).observe(this.root);
  }

  /** The readout to show, or null to hide the overlay. Runs every frame. */
  set(f: FlightReadout | null, summary = false, gamepad = false) {
    if (!f) {
      if (!this.root.hidden) this.root.hidden = true;
      return;
    }
    if (!this.built) {
      const gauges = el('div', { class: 'oh-gauges oh-glass' });
      // Attitude indicator: a round window on the horizon, which banks and slides with the cabin.
      const horizon = el('div', { class: 'oh-horizon__disc' }, el('div', { class: 'oh-horizon__sky' }), el('div', { class: 'oh-horizon__line' }), el('div', { class: 'oh-horizon__ticks' }));
      const state = el('span', { class: 'oh-horizon__state' }, '');
      const rotorBars = ['FL', 'FR', 'RL', 'RR'].map(title => el('i', { title }));
      const rpm = el('span', { class: 'oh-rotor__label' });
      const horizonBox = el(
        'div',
        { class: 'oh-gauge oh-gauge--horizon' },
        el('div', { class: 'oh-horizon' }, horizon, el('div', { class: 'oh-horizon__wings', 'aria-hidden': 'true' })),
        el('div', { class: 'oh-horizon__side' }, state, el('span', { class: 'oh-rotor' }, el('span', { class: 'oh-rotor__track' }, ...rotorBars), rpm)),
      );
      gauges.append(horizonBox);
      const values: HTMLElement[] = [];
      for (const [label, unit] of [
        ['ALT', 'm'],
        ['AGL', 'm'],
        ['SPD', 'km/h'],
        ['V/S', 'm/s'],
        ['HDG', '°'],
      ]) {
        const v = el('span', {});
        values.push(v);
        gauges.append(el('div', { class: 'oh-gauge' }, el('span', { class: 'oh-gauge__label' }, label), el('span', { class: 'oh-gauge__value' }, v, el('span', { class: 'oh-gauge__unit' }, unit))));
      }
      const hint = el('div', { class: 'oh-flight__hint oh-glass' });
      const apStage = el('span', {});
      const apDistance = el('span', { class: 'oh-autopilot__dist' });
      const ap = el('div', { class: 'oh-autopilot oh-glass', role: 'status' }, el('span', { class: 'oh-autopilot__dot', 'aria-hidden': 'true' }), el('b', {}, 'Autopilot'), apStage, apDistance);
      ap.hidden = true;
      this.root.append(ap, gauges, hint);
      this.built = { values, hint, mode: '', ap, apStage, apDistance, horizon, state, rotorBars, rpm, attitude: '', rotor: -1, flightState: '' };
    }
    if (this.root.hidden) this.root.hidden = false;
    this.root.classList.toggle('oh-flight--summary', summary);
    const b = this.built;
    const [alt, agl, spd, vs, hdg] = b.values;
    setText(alt, String(Math.round(f.altitude)));
    setText(agl, f.ground === null ? '—' : Math.max(0, f.ground).toFixed(1));
    setText(spd, String(Math.round(f.speed * 3.6)));
    setText(vs, `${f.climb >= 0 ? '+' : ''}${f.climb.toFixed(1)}`);
    setText(hdg, String(((Math.round(f.heading) % 360) + 360) % 360).padStart(3, '0'));
    // Horizon: nose up slides the line down; a right bank (roll < 0) tilts it anticlockwise.
    const rollDeg = (f.roll * 180) / Math.PI;
    const pitchPx = Math.max(-26, Math.min(26, (f.pitch * 180) / Math.PI * 1.6));
    const attitude = `${rollDeg.toFixed(1)}|${pitchPx.toFixed(1)}`;
    if (attitude !== b.attitude) {
      b.attitude = attitude;
      b.horizon.style.transform = `rotate(${rollDeg.toFixed(1)}deg) translateY(${pitchPx.toFixed(1)}px)`;
    }
    const rotor = Math.round(f.rotor * DIMS.DRONE.rotorHz * 60);
    if (rotor !== b.rotor) {
      b.rotor = rotor;
      setText(b.rpm, rotor + ' RPM');
    }
    b.rotorBars.forEach((bar, i) => {
      const fraction = f.motorRpm ? f.motorRpm[i] / MANTA_COMFORT_CONFIG.maxRpm : f.rotor;
      bar.style.setProperty('--level', Math.round(100 * Math.min(1, fraction)) + '%');
    });
    const flightState = f.mode;
    if (flightState !== b.flightState) {
      b.flightState = flightState;
      setText(b.state, flightState);
      b.state.dataset.state = flightState.toLowerCase();
    }
    if (f.autopilot) {
      setText(b.apStage, f.autopilot.stage);
      setText(b.apDistance, distanceText(f.autopilot.distance));
    }
    reveal(b.ap, !!f.autopilot);
    const mode = `${gamepad}|${f.pilot}|${f.grounded}|${f.spooling}|${f.seats}|${!!f.autopilot}|${f.atPad}`;
    if (mode !== b.mode) {
      b.mode = mode;
      type Hint = [string | null, string];
      const home: Hint[] = f.atPad ? [] : [[gamepad ? 'Y' : 'H', 'fly home']];
      const view: Hint = [gamepad ? 'R3' : 'V', 'view'];
      const exit: Hint = [gamepad ? 'X' : 'E', 'climb out'];
      const look: Hint = gamepad ? ['RB RS', 'free look'] : ['Right mouse', 'look around'];
      const climb = gamepad ? 'RT / A' : 'Space';
      let items: Hint[];
      if (!f.pilot) {
        items = gamepad ? [look, view] : [[null, 'Riding along · look around with the mouse'], view];
        if (f.grounded) items.unshift(exit);
      } else if (f.autopilot) {
        items = [[gamepad ? 'Y' : 'H', 'take over'], [null, 'or move the stick'], gamepad ? look : [null, 'Mouse looks around'], view];
      } else if (f.grounded) {
        items = [[climb, f.spooling ? 'hold to lift off' : 'lift off'], ...home, exit, view];
        if (gamepad) items.push(look);
      } else {
        items = [
          [gamepad ? 'LS' : 'W A S D', 'fly'], gamepad ? ['RS ↔', 'steer'] : [null, 'Mouse steers'], look,
          [climb, 'climb'], [gamepad ? 'LT / B' : 'Shift / C', 'descend'], ...home, view,
        ];
      }
      b.hint.replaceChildren(el('span', { class: 'oh-flight__seat' }, f.seats), ...items.map(([k, label]) => el('span', {}, k ? keys(k) : null, label)));
    }
  }
}

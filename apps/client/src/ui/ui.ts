import { getLayout, type PlaceDef } from '@oilrig/shared/layout/index.ts';
import { Pad, type GamepadInput } from '../player/gamepad.ts';
import { navigate, navigateMap } from './gamepad.ts';
import { buildCrew } from './crew.ts';
import { buildGuide } from './guide.ts';
import { holdInPlace, type SystemLine, type TouchNews } from './touchNews.ts';
import { action, buildTablet, clockMinute, formatTime, lighting, tabs, wallpaper, type Section } from './tablet.ts';
import { type Vec3, type Account, CLOCK_RATES, type ChatEntry, type PlayerInfo, WEATHER_KINDS, type WeatherKind, type WeatherMode, type WeatherState } from '@oilrig/shared';
import { whenLoaded } from '../loading.ts';
import { buildAccount } from './account.ts';
import { COORDS } from './coords.ts';
import type { PerfReport } from '../perf.ts';
import type { ControlMode } from '../player/controls.ts';
import { defaultQualityName, QUALITY, type QualityName, isPhone } from '../render/quality.ts';
import {
  type IconName,
  badge,
  confirmDialog,
  bars,
  button,
  drawFrameGraph,
  el,
  field,
  icon,
  input,
  kbd,
  pill,
  reveal,
  row,
  segmented,
  setButton,
  setText,
  shown,
  slider,
  sliderRow,
  statGrid,
  toggle,
} from './components/index.ts';
import './components.css';
import './screens.css';
import './tablet.css';
import { readStored } from '../storage.ts';

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
/** The HUD compass: pixels per degree, and how far its tape runs past a full turn at each end. */
const COMPASS_PX = 2;
const COMPASS_LEAD = 90;
const compass = (deg: number) => COMPASS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
/** How long a chat line takes to fade out: .oh-chat__line's transition in screens.css, and a little more. */
const CHAT_FADE_MS = 950;

export interface Settings {
  quality: QualityName;
  fov: number;
  sensitivity: number;
  invertY: boolean;
  volume: number;
  /**
   * Lower the resolution when frames run late, to hold 60 fps. Off by default: every
   * change rebuilds the post-processing targets, which freezes the game for ~1.3 s.
   */
  autoResolution: boolean;
}

function defaults(quality: QualityName): Settings {
  return { quality, fov: 72, sensitivity: 1, invertY: false, volume: 0.8, autoResolution: isPhone() };
}

const SETTINGS_KEY = 'oilrig.settings';

/** Saved settings over the defaults; a phone starts with automatic resolution on. */
export function loadSettings(defaultQuality: QualityName): Settings {
  const base = defaults(defaultQuality);
  try {
    const raw = readStored(SETTINGS_KEY);
    if (raw) return { ...base, ...JSON.parse(raw) };
  } catch {
    // storage unavailable
  }
  return base;
}

function saveSettings(s: Settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // storage unavailable
  }
}

export interface EnvChange {
  hour?: number;
  rate?: number;
  weather?: WeatherMode;
}

export interface UIHandlers {
  onSignIn(username: string, password: string): void;
  /** Join as the signed-in account (or locally, offline). */
  onJoin(): void;
  /** End the account's session (from the start screen). */
  onSignOut(): void;
  /** The display name changed in the Account section. */
  onAccountChanged(a: Account): void;
  /** Look around alone, without the server. */
  onExploreOffline(): void;
  onMenu(): void;
  onResume(source?: 'escape'): void;
  onMapChange(frame: HTMLIFrameElement | null): void;
  onChat(text: string, recipient?: string): void;
  onSettings(s: Settings, qualityChanged: boolean): void;
  onEnv(change: EnvChange): void;
  onGpuTiming(on: boolean): void;
  /** Leave the world and go back to the start screen, still signed in (confirmed in a dialog first). */
  onLeave(): void;
  /** The sun's elevation in degrees at a local hour today, for the words under the clock. */
  sunElevationAt(hour: number): number;
}

const page = (id: Section) => el('section', { class: 'oh-sheet ag-' + id });

const RATES: Record<number, [string, string]> = {
  0: ['Paused', 'The clock is stopped.'],
  1: ['1×', 'Follows the real clock at the platform.'],
  12: ['12×', 'A full day lasts 2 hours.'],
  60: ['60×', 'A full day lasts 24 minutes.'],
  240: ['240×', 'A full day lasts 6 minutes.'],
};

const WEATHER_ICON: Record<WeatherKind, IconName> = { clear: 'sun', fair: 'cloudSun', overcast: 'cloud', rain: 'rain', storm: 'storm', fog: 'fog' };

/** Words for the time of day, from the sun's elevation (degrees) and the hour. */
function dayPhase(hour: number, elevation: number) {
  if (elevation < -6) return 'Night';
  if (elevation < 0) return hour < 12 ? 'Dawn' : 'Dusk';
  if (elevation < 10) return hour < 12 ? 'Early morning' : 'Golden hour';
  return hour < 11 ? 'Morning' : hour < 14 ? 'Midday' : 'Afternoon';
}

function healthOf(r: PerfReport): ['good' | 'warn' | 'bad', string] {
  if (r.fps >= 55 && r.frameMs.p95 < 24) return ['good', 'Smooth'];
  if (r.fps >= 40) return ['warn', 'Uneven'];
  return ['bad', 'Struggling'];
}

/** DOM overlay shared by the live world, tablet, and arrival screen. */
export class UI {
  readonly root = el('div', { class: 'oh' });
  private readonly handlers: UIHandlers;
  settings: Settings;
  chatOpen = false;
  tabletOpen = false;
  private isJoined = false;

  // HUD
  private readonly hud = el('div', { class: 'oh-hud hud' });
  private readonly tabletButton = el('button', { type: 'button', 'aria-label': 'Open tablet', disabled: '' }, kbd('Tab'), 'Tablet');
  private readonly captureHint = el('span', { hidden: '' }, 'Click to capture');
  private readonly status = el('div', { class: 'oh-status oh-glass oh-joined-only' });
  private readonly clockEl = el('span', { class: 'oh-status__seg oh-status__time' }, '--:--');
  private readonly wxIcon = el('span', { class: 'oh-wx-icon' });
  private readonly wxText = el('span', {});
  private readonly windIcon = icon('wind', 'oh-wind');
  private readonly windText = el('span', {});
  private readonly windEl = el('span', { class: 'oh-status__seg' }, this.windIcon, this.windText);
  private readonly seasText = el('span', {});
  private readonly presenceDot = el('span', { class: 'oh-dot' });
  private readonly presenceText = el('span', {}, 'Offline');
  private readonly presence = el('div', { class: 'oh-presence oh-glass oh-joined-only is-offline' }, this.presenceDot, this.presenceText, icon('users'));
  private readonly compassStrip = el('div', { class: 'oh-compass__strip' });
  private readonly compass = el(
    'div',
    { class: 'oh-compass oh-glass oh-joined-only', 'aria-hidden': 'true' },
    el('div', { class: 'oh-compass__tape' }, this.compassStrip),
    el('i', { class: 'oh-compass__mark' }),
  );
  private readonly compassDeg = el('div', { class: 'oh-compass-deg oh-glass oh-joined-only', 'aria-hidden': 'true' }, '000°');
  private headingShown = Number.NaN;
  private readonly prompt = el('div', { class: 'oh-prompt oh-glass oh-joined-only' });
  private readonly shutter = el('div', { class: 'oh-shutter', 'aria-hidden': 'true' });
  private readonly toast = el('div', { class: 'oh-toast oh-glass', role: 'status' });
  private toastTimer = 0;
  private promptText: string | null = null;
  /** On a touch screen: where messages show while the chat is closed. */
  private news: TouchNews | null = null;
  private readonly chat = el('div', { class: 'oh-chat oh-joined-only' });
  private chatBurst = 0;
  private settleTimer = 0;
  private readonly chatLog = el('div', { class: 'oh-chat__log', role: 'log', 'aria-live': 'polite' });
  private readonly chatInput = input({ type: 'text', maxlength: '280', placeholder: 'Say something…', 'aria-label': 'Chat message' });
  private readonly chatBox = el(
    'div',
    { class: 'oh-chatbox' },
    this.chatInput,
    el(
      'div',
      { class: 'oh-chatbox__hint', 'aria-hidden': 'true' },
      el('span', { class: 'oh-chatbox__whisper' }, kbd('/w Name'), 'whisper'),
      el('span', {}, kbd('Enter'), 'send'),
      el('span', {}, kbd('Esc'), 'cancel'),
    ),
  );
  private readonly aboard = el('div', { class: 'oh-aboard oh-glass oh-glass--strong' });
  private players: PlayerInfo[] = [];
  private connected = false;
  private self: PlayerInfo | null = null;
  private readonly colors = new Map<string, string>();
  private clockText = '--:--';
  private hour = 12;
  private lastMinute = -1;
  private wxKey = '';
  private windDeg = Number.NaN;

  // Performance
  private readonly perfHud = el('div', { class: 'oh-perfhud oh-glass oh-glass--strong' });
  private readonly hudFps = el('span', { class: 'oh-fps__n' }, '—');
  private readonly hudHealth = pill('idle', 'Measuring');
  private readonly hudGraph = el('canvas', { class: 'oh-graph' });
  private readonly hudCaption = el('div', { class: 'oh-caption oh-caption--mono' }, ' ');
  private perfHudOn = false;
  private lastReport: PerfReport | null = null;
  private lastHistory: number[] = [];

  // Menu
  private padActive = false;
  private padCrew = false;
  private readonly padHint = el('div', { class: 'ag-pad-hint oh-glass' });
  private readonly menu = el('div', { class: 'oh-menu' });
  private readonly pages = {
    map: el('dialog', { class: 'oh-map', 'aria-label': 'Platform map' }),
    env: page('env'),
    crew: page('crew'),
    controls: page('controls'),
    settings: page('settings'),
    perf: page('perf'),
    account: page('account'),
  };
  private readonly tablet: ReturnType<typeof buildTablet>;
  private readonly crew: ReturnType<typeof buildCrew>;
  private readonly devices: ReturnType<typeof buildGuide>;
  private section: Section | null = null;
  private lastPlace = '';
  private destination?: PlaceDef;
  private readonly waypoint = el('div', { class: 'ag-waypoint oh-joined-only', hidden: '' });
  private readonly bearing = el('span', {}, '↑');
  private readonly distance = el('span');
  private phase = '';
  private lightKey = '';
  private readonly readings = el('div', { class: 'ag-readings' });
  private readonly confirm = confirmDialog();

  // Time & weather sheet
  private readonly clockBig = el('div', { class: 'oh-clock__time' }, '--:--');
  private readonly phaseEl = el('div', { class: 'oh-clock__phase' });
  private readonly hourSlider = slider({
    label: 'Time of day',
    min: 0,
    max: 24,
    step: 0.25,
    value: 12,
    sky: true,
    onInput: (v) => {
      this.dragging = true;
      this.showHour(v);
    },
    onChange: (v) => {
      this.dragging = false;
      this.handlers.onEnv({ hour: v });
    },
  });
  private readonly rateSeg = segmented(
    'Speed of the day',
    CLOCK_RATES.map((r): [number, string] => [r, RATES[r]?.[0] ?? `${r}×`]),
    -1,
    (rate) => this.handlers.onEnv({ rate }),
  );
  private readonly rateCaption = el('p', { class: 'oh-caption' });
  private readonly weatherTiles = new Map<WeatherMode, HTMLButtonElement>();
  private readonly envNote = el('span', {});
  private dragging = false;
  private envKey = '';
  private dialMinute = -1;

  // Performance sheet
  private readonly fpsBig = el('span', { class: 'oh-fps__n' }, '—');
  private readonly healthBig = pill('idle', 'Measuring');
  private readonly frameLine = el('div', { class: 'oh-caption oh-caption--mono' }, ' ');
  private readonly graph = el('canvas', { class: 'oh-graph' });
  private readonly stats = statGrid({
    cpu: 'CPU',
    gpu: 'GPU',
    long: 'Long frames',
    draws: 'Draw calls',
    tris: 'Triangles',
    compute: 'Compute',
    memory: 'Memory',
    textures: 'Textures',
    canvas: 'Canvas',
  });
  private readonly cpuBars = bars();
  private readonly perfHudToggle = toggle('Show while playing', false, (on) => this.setPerfHud(on));
  private readonly gpuToggle = toggle('GPU timing', false, (on) => this.handlers.onGpuTiming(on));

  // Sign in
  private readonly join = el('div', { class: 'oh-join' });
  private readonly serverPill = pill('checking', 'Checking the server…');
  private readonly serverLine = el('div', {}, this.serverPill.el);
  private readonly userInput = input({
    type: 'text',
    id: 'oh-user',
    maxlength: '64',
    autocomplete: 'username',
    autocapitalize: 'none',
    spellcheck: 'false',
    placeholder: 'Your username',
  });
  private readonly passInput = input({ type: 'password', id: 'oh-pass', maxlength: '256', autocomplete: 'current-password', placeholder: 'Your password' });
  private readonly credentials = el('div', { class: 'oh-join__fields' }, field('Username', this.userInput), field('Password', this.passInput));
  private readonly whoLine = el('span', { class: 'oh-join__who' });
  private readonly signUpLink = el('a', { class: 'oh-link', href: '/signup' }, 'Create an account');
  private readonly signOutLink = el('button', { type: 'button', class: 'oh-link' }, 'Sign out');
  private readonly joinLinks = el('p', { class: 'oh-join__links' }, this.whoLine, this.signUpLink, this.signOutLink);
  private readonly joinBtn = button({ label: 'Join platform', variant: 'primary', size: 'lg', block: true, trail: 'arrow', type: 'submit' });
  private readonly joinStatus = el('p', { class: 'oh-join__status', role: 'status' });
  /** The signed-in account; `undefined` until the server has said. */
  private account: Account | null | undefined = undefined;
  private signups = false;
  private accountSheet!: ReturnType<typeof buildAccount>;
  private readonly conditions = el('span', { class: 'oh-join__foot oh-eyebrow oh-enter', style: '--i: 5' });
  /** 'local': ?offline, no server expected. */
  private server: 'checking' | 'online' | 'offline' | 'local' = 'checking';
  private connecting = false;

  private readonly veil = el('div', { class: 'oh-veil', 'aria-hidden': 'true' });

  constructor(handlers: UIHandlers, settings: Settings, localName = '') {
    this.handlers = handlers;
    this.settings = settings;
    this.tablet = buildTablet(
      this.menu,
      this.pages,
      (id) => this.openSection(id),
      () => handlers.onResume(),
      () => this.askLeave(),
    );
    this.crew = buildCrew(this.pages.crew, (text, recipient) => handlers.onChat(text, recipient));
    this.devices = buildGuide(this.pages.controls);
    this.tablet.display.append(this.confirm.el);
    this.menu.append(this.padHint);
    // Only play owns the Tab shortcut. Inside the tablet the browser moves
    // focus, including across the embedded map's document boundary.
    document.addEventListener('keydown', (e) => {
      if (!this.joined || this.chatOpen || e.isComposing) return;
      if (!this.tabletOpen) {
        if (e.key !== 'Tab' || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
        if (e.target instanceof HTMLElement && e.target.matches('input:not([type=range]), textarea, select, [contenteditable]')) return;
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) this.handlers.onMenu();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return;
        if (this.confirm.open) this.confirm.dismiss();
        else if (!this.tablet.dismissPages()) {
          if (this.section) this.openSection(null);
          else this.handlers.onResume('escape');
        }
        return;
      }
      if (this.confirm.open || this.section) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) this.tablet.step(e.key === 'ArrowLeft' ? -1 : 1);
    }, { capture: true });
    this.menu.addEventListener('keydown', (e) => {
      // Keep tablet commands out of the player's key queue and HUD chat shortcuts.
      if (e.code === 'KeyT' && !this.section && e.target === this.tablet.title) return;
      if (e.code !== 'F3') e.stopPropagation();
    });
    this.buildHud();
    this.buildJoin(localName);
    this.accountSheet = buildAccount(this.pages.account, this.confirm, (a) => {
      this.account = a;
      this.refreshAccount();
      this.handlers.onAccountChanged(a);
    });
    this.buildEnv();
    this.buildSettings();
    this.buildPerf();
    this.pages.map.addEventListener('close', () => {
      if (this.section === 'map' && !this.pages.map.open) this.openSection(null);
    });
    this.refreshAccount();
    this.root.append(this.hud, this.veil, this.menu, this.join);
    document.body.appendChild(this.root);

    document.addEventListener('keydown', (e) => {
      if (e.code === 'F3') {
        e.preventDefault();
        this.setPerfHud(!this.perfHudOn);
      }
    });
    this.chatInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        const t = this.chatInput.value.trim();
        // Closed first: what comes back at once (a refusal, or the line itself offline) is news to a closed chat.
        this.closeChat();
        if (t) this.handlers.onChat(t);
      } else if (e.key === 'Escape' && !e.isComposing) {
        e.preventDefault();
        this.closeChat('escape');
      }
    });
  }

  get joined() {
    return this.isJoined;
  }

  set joined(on: boolean) {
    this.isJoined = on;
    this.hud.classList.toggle('is-joined', on);
    if (on) this.refreshIdentity();
  }

  // ---------------------------------------------------------------- sign in

  private buildJoin(localName: string) {
    this.serverPill.el.id = 'oh-join-server';
    for (const i of [this.userInput, this.passInput]) {
      i.addEventListener('input', () => {
        if (!i.hasAttribute('aria-invalid')) return;
        i.removeAttribute('aria-invalid');
        this.setStatus('');
      });
    }
    this.signOutLink.addEventListener('click', () => this.handlers.onSignOut());
    const form = el(
      'form',
      { class: 'oh-intro__card oh-glass oh-glass--strong oh-enter', style: '--i: 3', novalidate: '' },
      this.serverLine,
      localName ? el('p', { class: 'oh-join__who' }, localName) : null,
      this.credentials,
      this.joinBtn,
      this.joinStatus,
      this.joinLinks,
    );
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      this.submitJoin();
    });
    this.join.append(
      wallpaper(),
      el('div', { class: 'oh-join__scrim' }),
      el(
        'div',
        { class: 'oh-intro oh-join__col' },
        el('div', { class: 'oh-intro__brand oh-enter', style: '--i: 0' }, el('span', { class: 'oh-eyebrow' }, COORDS + '　/　South Atlantic')),
        el('h1', { class: 'oh-wordmark oh-enter', style: '--i: 1' }, 'Oilrig'),
        form,
      ),
      this.conditions,
    );
    this.join.hidden = true;
    this.refreshAccount();
  }

  /** Who is signed in, and whether people can sign up (from the server). `null`: nobody. */
  setAccount(a: Account | null, signups = this.signups) {
    this.account = a;
    this.passInput.value = '';
    this.signups = signups;
    this.accountSheet.setAccount(a);
    this.refreshAccount();
    this.refreshIdentity();
  }

  /** The sign-in card follows the server and the account: offline, signed out, or signed in. */
  private refreshAccount() {
    const online = this.server === 'online' || this.server === 'checking';
    const signedIn = !!this.account;
    this.join.classList.toggle('is-signed-in', online && signedIn);
    this.credentials.hidden = !online || signedIn || this.account === undefined;
    this.whoLine.hidden = !online || !signedIn;
    if (this.account) {
      this.whoLine.replaceChildren(
        el('span', {}, 'Signed in as ', el('b', {}, this.account.displayName)),
        el('span', { class: 'oh-join__handle' }, `@${this.account.username}`),
      );
    }
    this.signUpLink.hidden = !online || signedIn || !this.signups || this.account === undefined;
    this.signOutLink.hidden = !online || !signedIn;
    this.joinLinks.hidden = this.signUpLink.hidden && this.signOutLink.hidden;
    this.tablet.setAccount(signedIn && this.server !== 'local');
    if (!this.connecting) this.updateJoinButton();
  }

  private submitJoin() {
    if (this.connecting) return;
    if (this.server === 'offline') {
      this.handlers.onExploreOffline();
      return;
    }
    if (this.server === 'local' || this.account) {
      this.connecting = true;
      this.updateJoinButton('Connecting…');
      this.setStatus('');
      this.handlers.onJoin();
      return;
    }
    if (this.account === undefined) return;
    const username = this.userInput.value.trim();
    const missing = !username ? this.userInput : !this.passInput.value ? this.passInput : null;
    if (missing) {
      this.setStatus(missing === this.userInput ? 'Type your username.' : 'Type your password.', true);
      this.shake(missing);
      return;
    }
    this.connecting = true;
    this.updateJoinButton('Signing in…');
    this.setStatus('');
    this.handlers.onSignIn(username, this.passInput.value);
  }

  private shake(i: HTMLInputElement) {
    i.setAttribute('aria-invalid', 'true');
    i.classList.remove('oh-shake');
    void i.offsetWidth;
    i.classList.add('oh-shake');
    i.focus();
  }

  /** A sign-in that did not work: say why, keep the username. */
  signInFailed(message: string) {
    this.connecting = false;
    this.updateJoinButton();
    this.setStatus(message, true);
    this.passInput.value = '';
    this.passInput.focus();
  }

  private updateJoinButton(busyLabel?: string) {
    const showCount = this.server === 'online' && !!this.account;
    this.serverLine.hidden = showCount || this.server === 'local';
    const action = this.server === 'offline' ? 'Explore offline' : this.server === 'local' || this.account ? 'Join platform' : 'Sign in';
    const label = busyLabel ?? action;
    setButton(this.joinBtn, label, { busy: !!busyLabel });
    // Keep the action's accessible name stable as the player count changes.
    this.joinBtn.setAttribute('aria-label', label);
    if (showCount && !busyLabel) {
      this.joinBtn.append(this.serverPill.el);
      this.joinBtn.setAttribute('aria-describedby', this.serverPill.el.id);
    } else {
      this.serverLine.append(this.serverPill.el);
      this.joinBtn.removeAttribute('aria-describedby');
    }
    if (!busyLabel) this.joinBtn.append(icon('arrow', 'trail'));
  }

  /** A join that did not get in. `serverOffline`: the server could not be reached at all. */
  joinFailed(message: string, serverOffline = false) {
    this.connecting = false;
    if (serverOffline) this.setServer({ online: false });
    else {
      this.updateJoinButton();
      this.setStatus(message, true);
    }
  }

  /** Whether the server is up, from the health check; the button and the password follow it. */
  setServer(s: { online: boolean; players?: number } | 'local') {
    const previous = this.server;
    this.server = s === 'local' ? 'local' : s.online ? 'online' : 'offline';
    if (this.server === 'online') {
      const n = typeof s === 'object' ? s.players : undefined;
      this.serverPill.set('good', n === undefined ? 'Server ready' : n + ' connected');
      // A routine poll only changes the count. Leave the button and account row in place.
      if (previous === 'online') return;
    } else if (this.server === 'offline') this.serverPill.set('bad', 'Server offline');
    this.refreshAccount();
    if (this.connecting) return;
    if (this.server === 'offline') this.setStatus('You can look around on your own. The button switches back when the server returns.');
    else if (this.joinStatus.textContent?.startsWith('You can look around')) this.setStatus('');
  }

  setStatus(text: string, error = false) {
    this.joinStatus.textContent = text;
    this.joinStatus.classList.toggle('is-error', error);
  }

  showJoin() {
    reveal(this.join, true);
    whenLoaded(() => {
      this.join.classList.add('is-ready');
      if (!this.joined && this.padActive && this.credentials.hidden) this.joinBtn.focus({ preventScroll: true });
      if (!this.joined && !this.credentials.hidden) (this.userInput.value ? this.passInput : this.userInput).focus();
    });
  }

  hideOverlay() {
    reveal(this.join, false, 360);
  }

  get overlayVisible() {
    return shown(this.join) || this.pages.map.open;
  }

  /** After leaving (or being sent off): back to the start screen, with a word on why. */
  left(message = 'You left the platform.', error = false) {
    this.joined = false;
    this.setTabletOpen(false);
    this.chatOpen = false;
    this.chat.classList.remove('is-open');
    this.chatBox.remove();
    this.chatLog.replaceChildren();
    this.news?.clear();
    this.crew.reset();
    this.accountSheet.resetDrafts();
    this.chatInput.value = '';
    this.lastPlace = '';
    delete this.pages.map.dataset.overhead;
    this.pin();
    this.setPrompt(null);
    reveal(this.aboard, false);
    this.self = null;
    this.colors.clear();
    this.connecting = false;
    this.updateJoinButton();
    this.setStatus(message, error);
    this.showJoin();
  }

  /** Who this browser is aboard as (from the server's welcome). */
  setSelf(p: PlayerInfo | null) {
    this.self = p;
    if (p) this.colors.set(p.id, p.color);
    this.refreshIdentity();
  }

  // ---------------------------------------------------------------- HUD

  private buildHud() {
    this.status.append(
      this.clockEl,
      el('span', { class: 'oh-status__seg' }, this.wxIcon, this.wxText),
      this.windEl,
      el('span', { class: 'oh-status__seg', title: 'Wave height' }, icon('waves'), this.seasText),
    );
    // The tape runs past a full turn at both ends, so the window never shows where it stops.
    for (let deg = -COMPASS_LEAD; deg <= 360 + COMPASS_LEAD; deg += 15) {
      const d = ((deg % 360) + 360) % 360;
      const kind = d % 90 === 0 ? 'is-cardinal' : d % 45 === 0 ? 'is-inter' : 'is-minor';
      const pt = el('span', { class: `oh-compass__pt ${kind}${d === 0 ? ' is-north' : ''}` }, d % 45 === 0 ? COMPASS[d / 45] : d % 30 === 0 ? String(d) : '');
      pt.style.left = `${(deg + COMPASS_LEAD) * COMPASS_PX}px`;
      this.compassStrip.append(pt);
    }
    this.prompt.hidden = true;
    this.chat.append(this.chatLog);
    this.aboard.hidden = true;
    this.perfHud.append(
      el('div', { class: 'oh-perf-top' }, el('div', { class: 'oh-fps' }, this.hudFps, el('span', { class: 'oh-fps__u' }, 'FPS')), this.hudHealth.el),
      this.hudGraph,
      this.hudCaption,
    );
    this.perfHud.hidden = true;
    // Tapping back into the world closes chat on a touch screen.
    this.chatInput.addEventListener('blur', () => {
      if (this.news && this.chatOpen) this.closeChat();
    });
    this.toast.hidden = true;
    this.tabletButton.addEventListener('click', this.handlers.onMenu);
    this.hud.append(
      this.shutter,
      this.toast,
      this.status,
      this.compass,
      this.compassDeg,
      this.presence,
      this.waypoint,
      el('div', { class: 'ag-hint oh-joined-only' }, el('span', {}, this.captureHint, el('span', {}, 'Drag to look')), this.tabletButton),
      el('div', { class: 'oh-crosshair oh-joined-only' }),
      this.prompt,
      this.chat,
      el('div', { class: 'oh-hud-right' }, this.aboard, this.perfHud),
    );
  }

  /** Adds an overlay that something else keeps (the drone's flight overlay, the touch controls) on top of the HUD. */
  mount(overlay: HTMLElement) {
    this.hud.append(overlay);
  }

  /**
   * A touch screen: messages show in the touch controls while the chat is closed, a tap back
   * into the world closes the chat, and the Controls sheet starts with the touch controls.
   */
  setTouch(news: TouchNews) {
    this.news = news;
    this.devices.select(2);
    holdInPlace(this.chat, () => this.chatOpen);
    // Turning the phone changes how many lines fit.
    new ResizeObserver(() => this.toNewest()).observe(this.chatLog);
  }

  /** On a touch screen the open chat scrolls: this shows its newest line. */
  private toNewest() {
    if (this.news && this.chatOpen) this.chatLog.scrollTop = this.chatLog.scrollHeight;
  }

  /** Turns the compass to where the camera looks (degrees clockwise from north). */
  setHeading(deg: number) {
    if (!this.isJoined) return;
    const h = Math.round((((deg % 360) + 360) % 360) * 10) / 10;
    if (h === this.headingShown) return;
    this.headingShown = h;
    this.compassStrip.style.transform = `translateX(${-(h + COMPASS_LEAD) * COMPASS_PX}px)`;
    setText(this.compassDeg, `${String(Math.round(h) % 360).padStart(3, '0')}°`);
  }

  setPrompt(text: string | null) {
    if (text === this.promptText) return;
    this.promptText = text;
    if (!text) {
      this.prompt.hidden = true;
      return;
    }
    // "E · Open the door": the key becomes a keycap.
    const m = /^(\S+) · (.+)$/.exec(text);
    this.prompt.replaceChildren(...(m ? [kbd(this.padActive ? 'X' : m[1]), m[2]] : [text]));
    this.prompt.classList.toggle('is-plain', !m);
    this.prompt.hidden = false;
  }

  setClock(localHour: number, elevation?: number) {
    this.hour = localHour;
    const minute = clockMinute(localHour);
    if (minute === this.lastMinute) return;
    this.lastMinute = minute;
    this.phase = dayPhase(localHour, elevation ?? this.handlers.sunElevationAt(localHour));
    this.clockText = formatTime(minute);
    setText(this.clockEl, this.clockText);
    setText(this.tablet.time, this.clockText);
  }

  setWeather(w: WeatherState) {
    const preview = this.dragging ? Number(this.hourSlider.el.value) : this.hour;
    const lightKey = (this.dragging ? String(preview) : this.clockText) + w.kind;
    if (this.lightKey !== lightKey) {
      this.lightKey = lightKey;
      this.root.dataset.weather = w.kind;
      const phase = this.dragging ? dayPhase(preview, this.handlers.sunElevationAt(preview)) : this.phase;
      this.root.dataset.phase = phase;
      for (const [key, value] of Object.entries(lighting(preview, phase, w.kind))) {
        if (this.root.style.getPropertyValue(key) !== value) this.root.style.setProperty(key, value);
      }
    }
    const night = this.phase === 'Night';
    const name: IconName = night && w.kind === 'clear' ? 'moon' : night && w.kind === 'fair' ? 'cloud' : WEATHER_ICON[w.kind];
    const key = `${w.kind}|${name}`;
    if (key !== this.wxKey) {
      this.wxKey = key;
      this.wxIcon.replaceChildren(icon(name));
      this.tablet.setWeather(name, cap(w.kind));
      this.wxText.textContent = cap(w.kind);
    }
    const from = compass(w.windDirection + 180);
    const kn = Math.round(w.windSpeed * 1.944);
    const seas = `${w.waveHeight.toFixed(1)} m`;
    setText(this.windText, `${from} ${kn} kn`);
    setText(this.seasText, seas);
    setText(this.readings, cap(w.kind) + '　·　' + from + ' ' + kn + ' kn　·　Seas ' + seas);
    // The arrow points where the wind blows.
    const deg = Math.round(w.windDirection);
    if (deg !== this.windDeg) {
      this.windDeg = deg;
      this.windIcon.style.transform = `rotate(${deg}deg)`;
    }
    const windTitle = `Wind from the ${from}, ${kn} knots`;
    if (this.windEl.title !== windTitle) this.windEl.title = windTitle;
    const weatherText = `${cap(w.kind)} · Wind ${from} ${kn} kn · Seas ${seas}`;
    if (!this.join.hidden) setText(this.conditions, `${this.clockText} · ${weatherText}`);
  }

  setPlayers(list: PlayerInfo[], connected: boolean) {
    this.players = list;
    this.connected = connected;
    for (const p of list) this.colors.set(p.id, p.color);
    setText(this.presenceText, connected ? `${list.length} connected` : 'Offline');
    this.presence.classList.toggle('is-offline', !connected);
    this.presenceDot.className = `oh-dot${connected ? ' oh-dot--good' : ''}`;
    if (shown(this.aboard)) this.renderAboard();
    this.refreshIdentity();
  }

  private renderAboard() {
    const ul = el('ul');
    for (const p of this.players) {
      const you = this.self?.id === p.id;
      ul.append(
        el(
          'li',
          {},
          el('span', { class: 'oh-avatar oh-avatar--sm', style: `--c: ${p.color}` }, p.name[0]?.toUpperCase() ?? '?'),
          p.name,
          p.kind === 'agent' ? badge('AI') : you ? badge('YOU', true) : null,
        ),
      );
    }
    this.aboard.replaceChildren(
      el('div', { class: 'oh-eyebrow' }, this.connected ? `Crew · ${this.players.length}` : 'Crew'),
      this.connected ? ul : el('div', { class: 'oh-aboard__empty' }, 'You’re exploring offline.'),
    );
  }

  togglePlayers(show: boolean) {
    if (show) this.renderAboard();
    reveal(this.aboard, show, 200);
  }

  addChat(entry: ChatEntry | SystemLine) {
    this.crew.add(entry, this.self);
    // Not the history on coming aboard: only what is said from now on.
    if (this.news && this.isJoined && !this.chatOpen) {
      if (!('system' in entry)) this.news.say(entry, entry.from === this.self?.id || entry.from === 'local', this.colors.get(entry.from));
      else if (entry.notice) this.news.tell(entry.system, entry.notice);
    }
    const line = el('div', { class: 'oh-chat__line' });
    if ('system' in entry) {
      line.classList.add('oh-chat__line--sys');
      line.textContent = entry.system;
    } else if (entry.to) {
      // Private: "To Name" on a line this browser's player sent, the sender's name and a mark on one they got.
      const sent = entry.from === this.self?.id;
      const color = this.colors.get(sent ? entry.to.id : entry.from);
      if (color) line.style.setProperty('--c', color);
      line.classList.add('oh-chat__line--private');
      if (sent) line.append(el('b', {}, `To ${entry.to.name}`), entry.text);
      else line.append(el('b', {}, entry.name), el('span', { class: 'oh-chat__private' }, 'private'), entry.text);
    } else {
      const color = this.colors.get(entry.from);
      if (color) line.style.setProperty('--c', color);
      line.append(el('b', {}, entry.name), entry.text);
    }
    // Lines that arrive together (the history on joining) come in one after another.
    line.style.animationDelay = `${Math.min(this.chatBurst, 10) * 45}ms`;
    if (this.chatBurst++ === 0) queueMicrotask(() => (this.chatBurst = 0));
    this.glideChat(() => {
      this.chatLog.append(line);
      while (this.chatLog.childElementCount > 40) this.chatLog.firstElementChild?.remove();
    });
    this.toNewest();
    setTimeout(() => {
      line.classList.add('is-faded');
      this.settleChat();
    }, 12000);
  }

  /** Once the faded lines are out of sight, takes them out of the layout; the lines still shown glide into their places. */
  private settleChat() {
    clearTimeout(this.settleTimer);
    this.settleTimer = window.setTimeout(() => {
      if (this.chatOpen) return;
      this.glideChat(() => {
        for (const l of this.chatLog.querySelectorAll('.is-faded')) l.classList.add('is-settled');
      });
    }, CHAT_FADE_MS);
  }

  /**
   * Runs a change to the chat's layout and lets the lines already shown glide to their new
   * places (a FLIP animation) instead of jumping: up to make room for a new line, down when
   * the input box closes. A line that is
   * settled, or in a chat that is hidden, has no place to glide from or to.
   */
  private glideChat(change: () => void) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      change();
      return;
    }
    const lines = [...this.chatLog.children] as HTMLElement[];
    const placed = (l: HTMLElement) => l.getClientRects().length > 0 && !l.classList.contains('is-settled');
    const tops = lines.map((l) => (placed(l) ? l.getBoundingClientRect().top : null));
    change();
    lines.forEach((l, i) => {
      const top = tops[i];
      if (top === null || !placed(l)) return;
      const dy = top - l.getBoundingClientRect().top;
      if (Math.abs(dy) < 0.5) return;
      l.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }], { duration: 420, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', composite: 'add' });
    });
  }

  openChat() {
    this.chatOpen = true;
    this.news?.read();
    // Faded lines come back from the newest up, one after another.
    const lines = [...this.chatLog.children] as HTMLElement[];
    lines.forEach((l, i) => l.style.setProperty('--i', String(lines.length - 1 - i)));
    this.glideChat(() => {
      for (const l of lines) l.classList.remove('is-settled');
      this.chat.classList.add('is-open');
      this.chat.append(this.chatBox);
    });
    this.toNewest();
    this.chatInput.value = '';
    this.chatInput.focus();
  }

  closeChat(source?: 'escape') {
    this.chatOpen = false;
    this.chatInput.blur();
    this.glideChat(() => {
      this.chat.classList.remove('is-open');
      this.chatBox.remove();
    });
    this.settleChat();
    this.handlers.onResume(source);
  }

  setFade(on: boolean) {
    this.veil.classList.toggle('on', on);
  }

  /** A shutter flash and a note with the file name. */
  screenshotTaken(name: string) {
    this.shutter.classList.remove('is-on');
    void this.shutter.offsetWidth; // restart the flash
    this.shutter.classList.add('is-on');
    if (this.news && !this.padActive) {
      this.news.tell('Photo saved.', 'reply');
      return;
    }
    this.toast.replaceChildren(icon('camera'), el('span', {}, 'Screenshot saved'), el('span', { class: 'oh-toast__file' }, name));
    reveal(this.toast, true);
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => reveal(this.toast, false, 260), 2600);
  }

  // ---------------------------------------------------------------- menu

  setGamepad(active: boolean) {
    this.padActive = active;
    this.root.classList.toggle('is-gamepad', active);
    this.tabletButton.replaceChildren(kbd(active ? 'Menu' : 'Tab'), 'Tablet');
    const prompt = this.promptText;
    this.promptText = null;
    this.setPrompt(prompt);
    this.devices.select(active ? 1 : this.news ? 2 : 0);
    if (active) {
      this.padLegend();
      if (!this.joined && this.credentials.hidden) this.joinBtn.focus({ preventScroll: true });
      if (this.tabletOpen && !this.confirm.open && !document.activeElement?.matches('button, input, a')) this.focusTablet();
    }
  }

  private padLegend() {
    const hints = this.section === 'map'
      ? [['↑ ↓', 'Place'], ['LB / RB', 'Level'], ['A', 'Pin'], ['Y', 'View'], ['B', 'Back']]
      : [['D-pad', 'Move'], ['A', 'Select'], ['B', this.section ? 'Back' : 'Resume'], ['LB / RB', this.section ? 'Tabs' : 'Pages']];
    this.padHint.replaceChildren(...hints.map(([key, label]) => el('span', {}, kbd(key), label)));
  }

  private focusTablet() {
    if (!this.padActive) return;
    this.padLegend();
    if (this.section === 'map') return;
    const page = this.section ? this.pages[this.section] : this.menu;
    const start = this.section ? 'input:enabled, button:enabled' : '.oh-nav__item:not([hidden])';
    if (!this.section && this.menu.contains(document.activeElement) && document.activeElement?.matches('button')) return;
    const selected = this.section && page.querySelector<HTMLElement>('.ag-tabs [aria-pressed=true]');
    (selected ?? page.querySelector<HTMLElement>(start))?.focus({ preventScroll: true });
  }

  handleGamepad(pad: GamepadInput) {
    const crew = !!(this.joined && !this.tabletOpen && !this.chatOpen && pad.playing && pad.playing.held & Pad.Up);
    if (crew !== this.padCrew) {
      this.padCrew = crew;
      this.togglePlayers(crew);
    }
    if (!pad.pressed && !pad.direction) return;
    const back = pad.pressed & Pad.B;
    const menu = pad.pressed & Pad.Menu;
    if (!this.joined) {
      if (!this.connecting && !this.join.hidden && this.join.classList.contains('is-ready')) navigate(this.join, pad, this.joinBtn);
    } else if (this.chatOpen) {
      if (back || menu) this.closeChat();
    } else if (this.confirm.open) {
      if (back || menu) this.confirm.dismiss();
      else navigate(this.confirm.el, pad);
    } else if (!this.tabletOpen) {
      if (menu || pad.pressed & Pad.View) {
        this.handlers.onMenu();
        if (!menu) this.openSection('map');
      }
    } else if (back && this.tablet.dismissPages()) {
      return;
    } else if (menu || (back && !this.section)) {
      this.handlers.onResume();
    } else if (back) {
      this.openSection(null);
    } else if (this.section === 'map') {
      navigateMap(this.pages.map.querySelector('iframe'), pad);
    } else if (!this.section && pad.pressed & (Pad.LB | Pad.RB)) {
      this.tablet.step(pad.pressed & Pad.RB ? 1 : -1);
      this.menu.querySelector<HTMLElement>('.oh-nav__item:not([hidden])')?.focus();
    } else {
      navigate(this.tablet.display, pad);
    }
  }

  private refreshIdentity() {
    setText(this.tablet.count, this.connected ? this.players.length + ' connected' : 'Offline');
    this.crew.update(this.players, this.self, this.connected);
  }

  private pin(place?: PlaceDef) {
    this.destination = place;
    this.waypoint.hidden = !place;
    this.waypoint.replaceChildren(this.bearing, place?.name ?? '', this.distance);
  }

  /** World north is -Z. Keep the direction relative to the player's current view. */
  setPosition(position: Vec3) {
    if (!this.destination) return;
    const [x, y, z] = position;
    const [tx, ty, tz] = this.destination.position;
    const angle = (Math.atan2(tx - x, z - tz) * 180) / Math.PI - this.headingShown;
    this.bearing.style.transform = 'rotate(' + Math.round(angle) + 'deg)';
    setText(this.distance, Math.round(Math.hypot(tx - x, ty - y, tz - z)) + ' m');
  }

  private openSection(id: Section | null) {
    if (id === this.section) return;
    const map = this.pages.map;
    if (this.section === 'map') {
      const frame = map.querySelector('iframe');
      this.lastPlace = frame?.contentWindow?.location.hash ?? '';
      map.close();
      frame?.remove();
      this.handlers.onMapChange(null);
    }
    if (this.section === 'account') this.accountSheet.close();
    if (this.section === 'env') this.dragging = false;
    this.section = id;
    this.tablet.select(id);
    if (id === 'map') {
      // The frame is same-origin. Drop its WebGL context when switching chapters.
      const frame = el('iframe', { title: 'Platform map', src: '/map.html' + this.lastPlace });
      frame.dataset.pin = this.destination?.id ?? '';
      frame.addEventListener('load', () => {
        if (this.padActive) navigateMap(frame);
      });
      frame.addEventListener('waypoint', () => this.pin(getLayout().places.find((p) => p.id === frame.dataset.pin)));
      map.append(frame);
      map.show();
      this.handlers.onMapChange(frame);
    }
    if (id === 'perf' && this.lastReport) this.setPerf(this.lastReport, this.lastHistory);
    if (id === 'account') this.accountSheet.opened();
    if (id === 'crew') this.crew.opened();
    if (id === 'controls' && this.padActive) this.devices.select(1);
    this.focusTablet();
  }

  /** Closes the sections that need the cursor; the performance readout stays until F3. */
  closePanels() {
    this.openSection(null);
  }

  setMouseMode(mode: ControlMode) {
    // Only suggest recapturing the mouse where it has worked in this session.
    if (mode === 'locked') this.captureHint.hidden = false;
    this.hud.classList.toggle('is-drag', mode === 'drag');
    this.tabletButton.disabled = mode !== 'drag';
  }

  /** The world keeps running while the tablet is open. */
  setTabletOpen(open: boolean) {
    // Restore focus to the parent before making the tablet inert. Otherwise
    // removing a focused map frame can leave the game without document focus.
    if (!open && this.section === 'map') this.openSection(null);
    this.tabletOpen = open && this.joined;
    this.hud.classList.toggle('is-menu', this.tabletOpen);
    this.hud.inert = this.tabletOpen;
    this.menu.inert = !this.tabletOpen;
    // The tablet carries its own status bar.
    for (const e of [this.status, this.compass, this.compassDeg]) reveal(e, !this.tabletOpen);
    if (this.tabletOpen) {
      this.refreshIdentity();
      reveal(this.menu, true);
      if (this.padActive) this.focusTablet();
      else this.tablet.title.focus({ preventScroll: true });
      return;
    }
    this.tablet.dismissPages();
    if (!this.menu.hidden) reveal(this.menu, false, 220);
    this.confirm.dismiss();
    this.closePanels();
  }

  private async askLeave() {
    const leave = await this.confirm.ask({
      icon: 'logout',
      title: 'Leave the platform?',
      body: this.connected ? 'You’ll go back to the start screen, still signed in. The crew will see that you left.' : 'You’ll go back to the start screen.',
      confirm: 'Leave',
      cancel: 'Stay',
    });
    if (leave) this.handlers.onLeave();
  }

  // ---------------------------------------------------------------- time & weather

  private buildEnv() {
    const tiles = el('div', { class: 'ag-skies', role: 'group', 'aria-label': 'Weather' });
    for (const kind of ['auto', ...WEATHER_KINDS] as const) {
      const b = el('button', { type: 'button', 'aria-pressed': 'false' }, icon(kind === 'auto' ? 'compass' : WEATHER_ICON[kind]), kind === 'auto' ? 'Forecast' : cap(kind));
      b.addEventListener('click', () => this.handlers.onEnv({ weather: kind }));
      this.weatherTiles.set(kind, b);
      tiles.append(b);
    }
    this.pages.env.append(
      el('div', { class: 'oh-clock' }, this.clockBig, this.phaseEl, this.readings),
      el(
        'div',
        { class: 'ag-ruler' },
        this.hourSlider.el,
        el('div', { class: 'ag-marks', 'aria-hidden': 'true' }, ...Array.from({ length: 49 }, () => el('i'))),
        el('div', { class: 'oh-ticks', 'aria-hidden': 'true' }, ...['00', '06', '12', '18', '24'].map((t) => el('span', {}, t))),
      ),
      el('div', { class: 'ag-between' }, this.rateSeg.el, this.rateCaption),
      tiles,
      el('p', { class: 'oh-note' }, icon('users'), this.envNote),
    );
  }

  /** The time dial previews the selected hour before committing it to the world. */
  private showHour(hour: number) {
    const minute = clockMinute(hour);
    if (minute === this.dialMinute) return;
    this.dialMinute = minute;
    const time = formatTime(minute);
    setText(this.clockBig, time);
    this.hourSlider.el.setAttribute('aria-valuetext', time);
    const elevation = this.handlers.sunElevationAt(hour);
    setText(this.phaseEl, dayPhase(hour, elevation));
    this.hourSlider.el.classList.toggle('is-night', elevation < -3);
  }

  /** Reflects the shared clock and weather in the sheet. */
  setEnv(o: { hour: number; rate: number; weatherMode: WeatherMode; online: boolean; by?: string }) {
    if (!this.dragging) {
      const q = clockMinute(o.hour) === 0 ? 0 : Math.round(o.hour * 4) / 4;
      if (Number(this.hourSlider.el.value) !== q) this.hourSlider.set(q);
      this.showHour(o.hour);
    }
    const key = `${o.rate}|${o.weatherMode}|${o.online}|${o.by ?? ''}`;
    if (key === this.envKey) return;
    this.envKey = key;
    this.rateSeg.set(o.rate);
    setText(this.rateCaption, RATES[o.rate]?.[1] ?? `The day runs ${o.rate}× faster than real time.`);
    for (const [kind, b] of this.weatherTiles) b.setAttribute('aria-pressed', String(kind === o.weatherMode));
    setText(this.envNote, o.online ? `Changes apply to everyone.${o.by ? ` Last changed by ${o.by}.` : ''}` : 'Changes only affect your offline world.');
  }

  // ---------------------------------------------------------------- settings

  private buildSettings() {
    const title = el('h2');
    const hint = el('p');
    const preview = el('div', { class: 'ag-preview' });
    const aside = el('aside', { class: 'ag-aside' }, preview, el('div', { class: 'oh-eyebrow' }, 'Helipad　/　Preview'), el('div', {}, title, hint));
    let graphics = true;
    const update = () => {
      title.textContent = graphics ? cap(this.settings.quality) : this.settings.fov + '°';
      hint.textContent = graphics ? 'Changing quality reloads the world.' : 'A wider view shows more of your surroundings.';
      preview.style.transform = 'scale(' + (1 + (100 - this.settings.fov) / 85) + ')';
    };
    const apply = (patch: Partial<Settings>) => {
      const changed = patch.quality !== undefined && patch.quality !== this.settings.quality;
      this.settings = { ...this.settings, ...patch };
      update();
      saveSettings(this.settings);
      this.handlers.onSettings(this.settings, changed);
    };
    const quality = segmented(
      'Graphics quality',
      Object.keys(QUALITY).map((n): [QualityName, string] => [n as QualityName, cap(n)]),
      this.settings.quality,
      (v) => {
        quality.set(v);
        apply({ quality: v });
      },
    );
    const st = this.settings;
    const auto = toggle('Automatic resolution', st.autoResolution, (on) => apply({ autoResolution: on }));
    const invert = toggle('Invert look', st.invertY, (on) => apply({ invertY: on }));
    const fov = sliderRow({ label: 'Field of view', min: 55, max: 100, step: 1, value: st.fov, format: (v) => v + '°', onInput: (fov) => apply({ fov }) });
    const sensitivity = sliderRow({
      label: 'Look sensitivity',
      min: 0.2,
      max: 3,
      step: 0.05,
      value: st.sensitivity,
      format: (v) => v.toFixed(2) + '×',
      onInput: (sensitivity) => apply({ sensitivity }),
    });
    const volume = sliderRow({
      label: 'Volume',
      min: 0,
      max: 1,
      step: 0.05,
      value: st.volume,
      format: (v) => Math.round(v * 100) + '%',
      onInput: (volume) => apply({ volume }),
    });
    const presets = el(
      'div',
      { class: 'ag-options' },
      el('h2', {}, 'Quality'),
      quality.el,
      row('Automatic resolution', 'Reduces resolution below 60 FPS. Each adjustment pauses the game briefly.', auto),
    );
    const view = el('div', { class: 'ag-options' }, fov.el, sensitivity.el, volume.el, row('Invert look', 'Move the mouse up to look down.', invert));
    const nav = tabs('Settings sections', ['Graphics', 'View & sound'], (i) => {
      graphics = i === 0;
      presets.hidden = !graphics;
      view.hidden = graphics;
      update();
    });
    const reset = action('Restore defaults', async () => {
      const base = defaults(defaultQualityName());
      const ok = await this.confirm.ask({
        icon: 'sliders',
        title: 'Restore defaults?',
        body: 'Reset graphics, view and sound on this device. Changing quality reloads the world.',
        confirm: 'Restore defaults',
        cancel: 'Cancel',
      });
      if (!ok) return;
      quality.set(base.quality);
      auto.checked = base.autoResolution;
      invert.checked = base.invertY;
      fov.set(base.fov);
      sensitivity.set(base.sensitivity);
      volume.set(base.volume);
      apply(base);
    });
    this.pages.settings.append(
      aside,
      el('div', { class: 'ag-details' }, nav.el, presets, view, el('div', { class: 'ag-actions' }, el('small', {}, 'Saved on this device'), reset)),
    );
  }

  // ---------------------------------------------------------------- performance

  private buildPerf() {
    const copy = button({ label: 'Copy report', variant: 'primary', icon: 'copy' });
    copy.addEventListener('click', () => {
      if (!this.lastReport) return;
      const done = (ok: boolean) => {
        setButton(copy, ok ? 'Copied' : 'Couldn’t copy', { icon: ok ? 'check' : 'alert' });
        setTimeout(() => setButton(copy, 'Copy report', { icon: 'copy' }), 1600);
      };
      const text = JSON.stringify(this.lastReport, null, 2);
      if (!navigator.clipboard) done(false);
      else
        navigator.clipboard.writeText(text).then(
          () => done(true),
          () => done(false),
        );
    });
    const systems = el('div', { class: 'ag-systems' }, el('div', { class: 'oh-eyebrow' }, 'CPU time　/　ms per frame'), this.cpuBars.el);
    const nav = tabs('Performance sections', ['Systems', 'Renderer'], (index) => {
      systems.hidden = index !== 0;
      this.stats.el.hidden = index !== 1;
    });
    const probe = el('div', { class: 'ag-probe' });
    this.graph.addEventListener('pointermove', (e) => {
      const n = this.lastHistory.length;
      if (!n) return;
      const i = Math.min(n - 1, Math.max(0, Math.floor((n * e.offsetX) / this.graph.clientWidth)));
      probe.textContent = 'Frame ' + (i + 1) + '　/　' + this.lastHistory[i].toFixed(1) + ' ms';
    });
    this.graph.addEventListener('pointerleave', () => (probe.textContent = ''));
    this.pages.perf.append(
      el(
        'div',
        { class: 'ag-trace' },
        el('div', { class: 'oh-perf-top' }, el('div', { class: 'oh-fps' }, this.fpsBig, el('span', { class: 'oh-fps__u' }, 'FPS')), this.healthBig.el),
        this.graph,
        probe,
        this.frameLine,
      ),
      el(
        'div',
        { class: 'ag-details' },
        nav.el,
        systems,
        this.stats.el,
        row('Show while playing', null, this.perfHudToggle),
        row('GPU timing', 'Reloads the world.', this.gpuToggle),
        el('div', { class: 'ag-actions' }, el('small', {}, 'JSON report'), copy),
      ),
    );
  }

  /** The performance readout in the corner (F3). */
  private setPerfHud(on: boolean) {
    this.perfHudOn = on;
    this.perfHudToggle.checked = on;
    reveal(this.perfHud, on, 200);
    if (on && this.lastReport) this.setPerf(this.lastReport, this.lastHistory);
  }

  get perfOpen() {
    return this.perfHudOn || (this.tabletOpen && this.section === 'perf');
  }

  /** Draws the frame-time graphs and the numbers. */
  setPerf(r: PerfReport, history: number[]) {
    this.lastReport = r;
    this.lastHistory = history;
    const [tone, label] = healthOf(r);
    const fps = r.fps.toFixed(0);
    if (shown(this.perfHud)) {
      setText(this.hudFps, fps);
      this.hudHealth.set(tone, label);
      drawFrameGraph(this.hudGraph, history, true);
      setText(this.hudCaption, `${r.frameMs.avg.toFixed(1)} ms · p95 ${r.frameMs.p95.toFixed(1)} · max ${r.frameMs.max.toFixed(0)}`);
    }
    if (!this.tabletOpen || this.section !== 'perf') return;
    setText(this.fpsBig, fps);
    this.healthBig.set(tone, label);
    setText(this.frameLine, `${r.frameMs.avg.toFixed(1)} ms average · p95 ${r.frameMs.p95.toFixed(1)} · max ${r.frameMs.max.toFixed(0)}`);
    drawFrameGraph(this.graph, history, false);
    const st = this.stats;
    st.set('cpu', r.cpuMs.toFixed(2), 'ms');
    if (!r.gpu.enabled) st.set('gpu', 'Off');
    else if (r.gpu.renderMs === null) st.set('gpu', '…');
    else st.set('gpu', `≥${r.gpu.renderMs.toFixed(1)}`, 'ms');
    st.set('long', String(r.longFrames), `/ ${Math.min(240, r.frames)}`);
    st.set('draws', String(r.renderer.drawCalls));
    st.set('tris', (r.renderer.triangles / 1e6).toFixed(2), 'M');
    st.set('compute', String(r.renderer.computeCalls), 'disp.');
    if (r.heapMB === null) st.set('memory', String(r.renderer.geometries), 'geo.');
    else st.set('memory', r.heapMB.toFixed(0), 'MB');
    st.set('textures', String(r.renderer.textures));
    st.set('canvas', `${r.canvas.width}×${r.canvas.height}`, r.resolutionScale < 1 ? `${Math.round(r.resolutionScale * 100)}%` : `@${r.canvas.pixelRatio}`);
    this.cpuBars.set(r.sections.slice(0, 6));
    this.gpuToggle.checked = r.gpu.enabled;
  }
}

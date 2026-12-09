/**
 * The interface page: every token, component and screen on one page, made by the project's own
 * code and stylesheets. `pnpm ui-page` builds it into one file, oilrig-ui.html at the repository
 * root (scripts/ui-page.ts). Names, numbers and messages are examples; /auth is answered here.
 */
import type { Account, ApiKeyInfo, ChatEntry, PlayerInfo, WeatherMode, WeatherState } from '@oilrig/shared';
import { getLayout } from '@oilrig/shared/layout/index.ts';
import '../ui/base.css';
import '../ui/components.css';
import '../ui/screens.css';
import '../signup.css';
import './page.css';
import gameHtml from '../../index.html?raw';
import mapHtml from '../../map.html?raw';
import viewerHtml from '../../viewer.html?raw';
import studioHtml from '../../design-studio.html?raw';
import mapCss from '../map/map.css?inline';
import viewerCss from '../viewer/viewer.css?inline';
import studioCss from '../design-studio/viewer.css?inline';
import studioCatalog from '../design-studio/catalog.ts?raw';
import studioScript from '../design-studio/viewer.ts?raw';
import bridgePicture from '../../../../docs/screenshots/bridge.webp';
import firepitPicture from '../../../../docs/screenshots/firepit-lounge.webp';
import dronePicture from '../../../../docs/screenshots/drone-landing.webp';
import { drawSea, paintLoading } from '../loading.ts';
import { labels, levelOf, levels } from '../map/levels.ts';
import { createPlan } from '../map/plan.ts';
import type { PerfReport } from '../perf.ts';
import {
  ICON_NAMES, type IconName, badge, bars, brandMark, button, drawFrameGraph, el, field, group, icon, iconButton, input, kbd, keys, pill,
  row, section, segmented, setButton, slider, sliderRow, stackRow, statGrid, svg, toggle,
} from '../ui/components/index.ts';
import { COORDS } from '../ui/coords.ts';
import { showFatal } from '../ui/fatal.ts';
import { TouchControls, type TouchSeat } from '../player/touch.ts';
import { type Settings, UI } from '../ui/ui.ts';
import { FlightOverlay, type FlightReadout } from '../world/flightOverlay.ts';

// ---------------------------------------------------------------- examples

const me: PlayerInfo = { id: 'p1', name: 'Robin', color: '#f2b40c', kind: 'human' };
const crew: PlayerInfo[] = [
  me,
  { id: 'p2', name: 'Ana', color: '#7fd8e3', kind: 'human' },
  { id: 'p3', name: 'Tide', color: '#b99cff', kind: 'agent' },
  { id: 'p4', name: 'Jonas', color: '#ff8f6b', kind: 'human' },
];
const account: Account = { id: 'u1', username: 'robin', displayName: 'Robin', color: me.color };
let apiKeys: ApiKeyInfo[] = [
  { id: 'k1', name: 'Night watch agent', prefix: 'oh_7f3a', ratePerMinute: 120, created: Date.UTC(2026, 10, 2), lastUsed: Date.UTC(2026, 10, 30) },
  { id: 'k2', name: 'Weather reporter', prefix: 'oh_c41d', ratePerMinute: 120, created: Date.UTC(2026, 10, 20), lastUsed: null },
];
const weather: WeatherState = { kind: 'fair', cloudCover: 0.35, cloudDensity: 0.5, rain: 0, fog: 0, windSpeed: 6.2, windDirection: 40, waveHeight: 1.4, storminess: 0 };
const settings: Settings = { quality: 'high', fov: 72, sensitivity: 1, invertY: false, volume: 0.8, autoResolution: false };
const sunAt = (hour: number) => 75 * Math.cos(((hour - 12.25) / 24) * 2 * Math.PI) + 8;
const frameTimes = Array.from({ length: 120 }, (_, i) => (i === 71 ? 41 : i === 72 ? 24 : i % 23 === 7 ? 19.5 : 15.4 + Math.sin(i * 1.7) * 1.1 + Math.sin(i * 0.31) * 0.6));
const report: PerfReport = {
  fps: 59.6,
  frameMs: { avg: 16.8, p50: 16.5, p95: 19.6, p99: 24, max: 41 },
  longFrames: 1,
  cpuMs: 5.42,
  sections: [
    { name: 'render', ms: 2.61 },
    { name: 'ocean', ms: 0.94 },
    { name: 'physics', ms: 0.71 },
    { name: 'weather', ms: 0.48 },
    { name: 'avatars', ms: 0.39 },
    { name: 'ui', ms: 0.29 },
  ],
  gpu: { renderMs: 6.8, computeMs: 1.1, enabled: true },
  renderer: { drawCalls: 412, triangles: 1.84e6, points: 0, lines: 0, computeCalls: 9, geometries: 286, textures: 143 },
  heapMB: 212,
  canvas: { width: 2560, height: 1440, pixelRatio: 2 },
  quality: 'high',
  resolutionScale: 1,
  frames: 5000,
  hitches: [],
};
const chat: Array<ChatEntry | { system: string }> = [
  { system: 'Ana came aboard.' },
  { id: 'c1', from: 'p2', name: 'Ana', text: 'The drone is back on the pad if anyone wants a lap.', t: 0 },
  { id: 'c2', from: 'p3', name: 'Tide', text: 'Wind is from the south-west at 12 knots. Good for it.', t: 0 },
  { id: 'c3', from: 'p4', name: 'Jonas', text: 'Meet you at the firepit after.', t: 0, to: { id: me.id, name: me.name } },
  { id: 'c4', from: me.id, name: me.name, text: 'On my way down.', t: 0, to: { id: 'p4', name: 'Jonas' } },
];

// The pictures behind the screens are the README's. A blob URL keeps each one stored once.
const blobURL = (url: string) => {
  const m = /^data:([^;,]+);base64,(.*)$/.exec(url);
  return m ? URL.createObjectURL(new Blob([Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0))], { type: m[1] })) : url;
};
const backdrop = { bridge: blobURL(bridgePicture), firepit: blobURL(firepitPicture), drone: blobURL(dronePicture) };

// ---------------------------------------------------------------- the page stands in for the server and keeps still

const serverFetch = window.fetch.bind(window);
window.fetch = async (request, init) => {
  const url = String(request instanceof Request ? request.url : request);
  const at = url.indexOf('/auth/');
  if (at < 0) return serverFetch(request, init);
  const path = url.slice(at + 5);
  const method = init?.method ?? 'GET';
  const body = init?.body ? JSON.parse(String(init.body)) : {};
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  await new Promise((r) => setTimeout(r, 500));
  if (path === '/me' && method === 'GET') return json({ user: null, signups: true });
  if (path === '/me') return json({ user: { ...account, displayName: body.displayName } });
  if (path === '/signup') return json({ error: { code: 'demo', message: 'No account was created: this page only shows the interface.' } }, 400);
  if (path === '/keys' && method === 'GET') return json({ keys: apiKeys });
  if (path === '/keys') {
    const info: ApiKeyInfo = { id: `k${Date.now()}`, name: body.name, prefix: 'oh_9b2e', ratePerMinute: 120, created: Date.now(), lastUsed: null };
    apiKeys = [...apiKeys, info];
    return json({ key: 'oh_9b2e41c07a6d4f1e8b35d2a90c7e6f18', info });
  }
  if (path.startsWith('/keys/')) apiKeys = apiKeys.filter((k) => k.id !== decodeURIComponent(path.slice(6)));
  return json({ ok: true });
};

// Screens focus their first field; on this page that would scroll to the last one built.
HTMLElement.prototype.focus = () => {};
// Every screen listens on the window; Esc and F3 would act on all of them at once.
window.addEventListener('keydown', (e) => {
  if ((e.code === 'Escape' || e.code === 'F3') && !(e.composedPath()[0] instanceof HTMLInputElement)) e.stopImmediatePropagation();
}, true);

/** Runs `f` with timers of two seconds or more held back, so toasts and chat lines stay up. */
function still(f: () => void) {
  const real = window.setTimeout;
  window.setTimeout = ((handler: TimerHandler, ms?: number, ...args: unknown[]) => ((ms ?? 0) >= 2000 ? 0 : real(handler, ms, ...args))) as typeof window.setTimeout;
  try {
    f();
  } finally {
    window.setTimeout = real;
  }
}

/** Work that needs the page laid out (canvases, measured charts), run once everything is built. */
const afterLayout: Array<() => void> = [];

// ---------------------------------------------------------------- page parts

const page = el('main', { class: 'g-page' });
document.body.append(page);

function part(id: string, eyebrow: string, title: string, lede: string) {
  const e = el('section', { class: 'g-part', id }, el('div', { class: 'oh-eyebrow' }, eyebrow), el('h2', { class: 'g-h2' }, title), el('p', { class: 'g-lede' }, lede));
  page.append(e);
  return e;
}
const card = (title: string, ...children: Node[]) => el('div', { class: 'g-card' }, el('div', { class: 'oh-eyebrow' }, title), el('div', { class: 'g-card__body' }, ...children));
const line = (...children: Node[]) => el('div', { class: 'g-line' }, ...children);
const stack = (...children: Node[]) => el('div', { class: 'g-stack' }, ...children);
const pageCSS = () => [...document.querySelectorAll('style')].map((s) => s.textContent).join('\n');

/**
 * A screen's stylesheet, made to work in a board: the page's html and body become the board's,
 * and viewport units and size queries measure the board instead of the window.
 */
function forBoard(css: string) {
  return css
    .replace(/(^|[\s,{}>+~(])(?:html|:root)(?=[\s,{.:>+~[)])/g, '$1.g-html')
    .replace(/(^|[\s,{}>+~(])body(?=[\s,{.:>+~[)])/g, '$1.g-body')
    .replace(/(\d)d?vw\b/g, '$1cqw')
    .replace(/(\d)d?vh\b/g, '$1cqh')
    .replace(/@media([^{]*)\{/g, (m, query: string) => (/width|height/.test(query) ? `@container board ${query.trim().replace(/\s*,\s*/g, ' or ')}{` : m));
}
const sheets = new Map<string, CSSStyleSheet>();
function boardSheet(css: string) {
  let s = sheets.get(css);
  if (!s) {
    s = new CSSStyleSheet();
    s.replaceSync(`.g-frame{position:relative;overflow:hidden;container:board/size;transform-origin:0 0;text-align:left}
.g-html{position:absolute;inset:0;display:block;overflow:hidden}.g-body{display:block;margin:0}${forBoard(css)}`);
    sheets.set(css, s);
  }
  return s;
}

interface BoardOptions {
  w?: number;
  h?: number;
  /** The board's stylesheet: the page's own unless the screen has its own. */
  css?: string;
  /** A picture of the world behind the screen. */
  bg?: string;
  bodyClass?: string;
  htmlClass?: string;
}

/** One screen at its own size, in a shadow root of its own, scaled to fit the column. */
function board(into: HTMLElement, title: string, caption: string, o: BoardOptions, build: (html: HTMLElement, body: HTMLElement) => void) {
  const w = o.w ?? 1280;
  const h = o.h ?? 800;
  const stage = el('div', { class: 'g-board__stage' });
  stage.style.aspectRatio = `${w} / ${h}`;
  stage.style.maxWidth = `${w}px`;
  into.append(el('figure', { class: 'g-board' }, el('figcaption', {}, el('b', {}, title), el('span', {}, caption), el('span', { class: 'g-board__size' }, `${w} × ${h}`)), stage));
  const root = stage.attachShadow({ mode: 'open' });
  root.adoptedStyleSheets = [boardSheet(o.css ?? pageCSS())];
  const body = el('div', { class: `g-body${o.bodyClass ? ` ${o.bodyClass}` : ''}` });
  const html = el('div', { class: `g-html${o.htmlClass ? ` ${o.htmlClass}` : ''}` }, body);
  const frame = el('div', { class: 'g-frame' }, html);
  frame.style.width = `${w}px`;
  frame.style.height = `${h}px`;
  root.append(frame);
  if (o.bg) body.append(el('div', { id: 'app', style: `position: fixed; inset: 0; background: #0a1822 url(${o.bg}) center / cover` }));
  still(() => build(html, body));
  new ResizeObserver(() => (frame.style.transform = `scale(${stage.clientWidth / w})`)).observe(stage);
}

/** The body of another page's HTML, without its scripts. */
const bodyOf = (html: string) => /<body[^>]*>([\s\S]*)<\/body>/.exec(html)![1].replace(/<script[\s\S]*?<\/script>/g, '');

// A form inside a shadow root does not submit by itself on Enter or a submit button's click.
const submit = (e: Event, from: Element | null, submitter?: HTMLElement) => {
  const form = from?.closest('form');
  if (!form) return;
  e.preventDefault();
  form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true, submitter }));
};
document.addEventListener('click', (e) => {
  const b = (e.composedPath()[0] as Element).closest?.<HTMLButtonElement>('button[type=submit]');
  if (b && !b.disabled) submit(e, b, b);
}, true);
document.addEventListener('keydown', (e) => {
  const t = e.composedPath()[0];
  if (e.key === 'Enter' && t instanceof HTMLInputElement && !e.defaultPrevented) submit(e, t);
});

// ---------------------------------------------------------------- the game's screens, as the game makes them

function makeUI() {
  const env = { hour: 17.25, rate: 60, weatherMode: 'auto' as WeatherMode, online: true, by: 'Ana' };
  const soon = (f: () => void) => setTimeout(f, 900);
  let n = 0;
  const ui: UI = new UI(
    {
      onSignIn: () => soon(() => ui.signInFailed('Wrong username or password.')),
      onJoin: () => soon(() => ui.joinFailed('There is no world behind this page, only its interface.')),
      onSignOut: () => ui.setAccount(null, true),
      onAccountChanged() {},
      onExploreOffline: () => ui.setStatus('There is no world behind this page, only its interface.'),
      onResume() {},
      onMapChange() {},
      onChat: (text) => ui.addChat({ id: `mine${n++}`, from: me.id, name: me.name, text, t: 0 }),
      onSettings() {},
      onEnv(c) {
        if (c.hour !== undefined) env.hour = c.hour;
        if (c.rate !== undefined) env.rate = c.rate;
        if (c.weather !== undefined) env.weatherMode = c.weather;
        env.by = me.name;
        ui.setEnv(env);
        ui.setClock(env.hour);
      },
      onGpuTiming() {},
      onLeave() {},
      sunElevationAt: sunAt,
    },
    { ...settings },
  );
  return { ui, env };
}

/** The UI as it is once aboard: signed in, with company, at a quarter past five. */
function aboard() {
  const { ui, env } = makeUI();
  ui.setServer({ online: true, players: crew.length });
  ui.setAccount(account, true);
  ui.joined = true;
  ui.setSelf(me);
  ui.setPlayers(crew, true);
  ui.setClock(env.hour);
  ui.setWeather(weather);
  ui.setEnv(env);
  ui.setHeading(128);
  return ui;
}

/** A name tag and speech bubble, as the avatars hang them over a head (net/avatars.ts). */
function nameTag(name: string, o: { x: number; y: number; says?: string; agent?: boolean; isPrivate?: boolean }) {
  const tag = el('div', { class: `tag${o.agent ? ' agent' : ''}` }, name, o.agent ? el('span', { class: 'badge' }, 'AI') : null);
  const bubble = el('div', { class: `bubble${o.isPrivate ? ' is-private' : ''}` }, o.says ?? '');
  bubble.hidden = !o.says;
  return el('div', { class: 'label', style: `position: fixed; left: ${o.x}%; top: ${o.y}%; transform: translate(-50%, -100%)` }, bubble, tag);
}

const deg = (d: number) => (d * Math.PI) / 180;
/** The drone's instruments, drawn by the game's own overlay (`summary`: the short readout of the cabin). */
function instruments(f: Partial<FlightReadout>, summary = false) {
  const overlay = new FlightOverlay();
  overlay.set({
    pilot: true, mode: 'HOVER', altitude: 20, ground: 0, speed: 0, climb: 0, heading: 90, pitch: 0, roll: 0, rotor: 0,
    grounded: false, spooling: false, seats: `Pilot: ${me.name} · 1 aboard`, autopilot: null, atPad: false, ...f,
  }, summary);
  return overlay.root;
}

/** The on-screen controls of a touch screen, as the game adds them to the HUD for a seat (`thumb`: where a thumb holds the stick). */
function touchControls(ui: UI, seat: TouchSeat, thumb?: [number, number]) {
  const touch = new TouchControls({ look() {}, setStick() {}, setClimb() {}, setLook() {}, press() {} }, el('div', {}), { onMenu() {}, onChat() {} });
  touch.setSeat(seat);
  touch.setActive(true);
  if (thumb) {
    // The ring as a thumb pushing forward and a little to the right leaves it.
    const ring = touch.root.querySelector<HTMLElement>('.oh-touch__ring')!;
    ring.hidden = false;
    ring.style.left = `${thumb[0]}px`;
    ring.style.top = `${thumb[1]}px`;
    ring.querySelector<HTMLElement>('.oh-touch__knob')!.style.transform = 'translate(16px, -34px)';
  }
  ui.setTouch(() => {});
  ui.mount(touch.root);
}

function openSection(ui: UI, label: string) {
  const item = [...ui.root.querySelectorAll<HTMLElement>('.oh-nav__item')].find((b) => b.textContent?.includes(label));
  if (!item) throw new Error(`The menu has no "${label}"`);
  item.click();
}

// ---------------------------------------------------------------- masthead

page.append(
  el('header', { class: 'g-mast' },
    el('div', { class: 'oh-intro__brand' }, brandMark(40), el('span', { class: 'oh-eyebrow' }, COORDS)),
    el('h1', { class: 'oh-wordmark' }, 'Oilrig interface'),
    el('p', { class: 'g-lede' }, 'Every interface element in the project on one page: the tokens, each component in its states, and each screen. The components and the game’s screens are built by the project’s own code and stylesheets, so they respond: type in the fields, drag the sliders, open the sheets.'),
    el('nav', { class: 'g-toc', 'aria-label': 'Sections' },
      ...[['foundations', 'Foundations'], ['components', 'Components'], ['icons', 'Icons'], ['start', 'Start'], ['hud', 'In the world'], ['menu', 'Menu'], ['tools', 'Other pages']]
        .map(([id, label]) => el('a', { class: 'oh-btn oh-btn--secondary oh-btn--sm', href: `#${id}` }, label)))),
);

// ---------------------------------------------------------------- foundations

{
  const e = part('foundations', 'Foundations', 'Tokens', 'Deep-sea neutrals with a blue-teal bias; rig yellow is the one accent. Names in serif, numbers in mono, everything else in the sans.');
  const css = getComputedStyle(document.documentElement);
  const token = (name: string) => css.getPropertyValue(name).trim();
  const swatches = (title: string, names: string[]) =>
    card(title, el('div', { class: 'g-swatches' }, ...names.map((n) => el('div', { class: 'g-swatch' }, el('i', { style: `background: var(${n})` }), el('b', {}, n.replace('--oh-', '')), el('code', {}, token(n))))));
  e.append(
    el('div', { class: 'g-grid' },
      swatches('Surfaces', ['--oh-abyss', '--oh-deep', '--oh-hull', '--oh-glass', '--oh-glass-strong', '--oh-well']),
      swatches('Fills and lines', ['--oh-fill', '--oh-fill-hover', '--oh-fill-active', '--oh-line', '--oh-line-strong']),
      swatches('Ink', ['--oh-ink', '--oh-ink-2', '--oh-ink-3']),
      swatches('Accent', ['--oh-rig', '--oh-rig-hi', '--oh-rig-ink', '--oh-rig-tint', '--oh-sea']),
      swatches('Status', ['--oh-good', '--oh-warn', '--oh-bad', '--oh-bad-ink']),
      card('Sky', el('div', { class: 'g-sky' }), el('p', { class: 'oh-caption' }, '--sky: a day from midnight to midnight, behind the time-of-day dial.')),
    ),
    el('div', { class: 'g-grid' },
      card('Type', stack(
        el('div', { class: 'g-type' }, el('span', { style: 'font: 400 56px/1 var(--font-display); letter-spacing: -0.02em' }, 'Oilrig'), el('code', {}, 'Instrument Serif · wordmark, titles, the clock')),
        el('div', { class: 'g-type' }, el('span', { style: 'font: 400 16px/1.45 var(--font-ui)' }, 'The Bridge: a glass room on a converted platform.'), el('code', {}, 'Instrument Sans · interface text, 400 to 600')),
        el('div', { class: 'g-type' }, el('span', { style: 'font: 500 14px/1.3 var(--font-mono)' }, '17:15 · SW 12 kn · 1.4 m'), el('code', {}, 'JetBrains Mono · numbers, keycaps, eyebrows')),
        el('div', { class: 'g-type' }, el('span', { class: 'oh-eyebrow' }, 'Shared with everyone aboard'), el('code', {}, '.oh-eyebrow')),
        el('div', { class: 'g-type' }, el('span', { class: 'oh-caption' }, 'A full day lasts 24 minutes.'), el('code', {}, '.oh-caption')),
        el('div', { class: 'g-type' }, el('span', { class: 'oh-caption oh-caption--mono' }, '16.8 ms · p95 19.6 · 412 draws'), el('code', {}, '.oh-caption--mono')),
      )),
      card('Radius', line(...['--r-sm', '--r-md', '--r-lg', '--r-xl'].map((n) => el('div', { class: 'g-radius', style: `border-radius: var(${n})` }, el('b', {}, n.slice(2)), el('code', {}, token(n)))))),
      card('Glass and elevation', el('div', { class: 'g-glassdemo', style: `background-image: url(${backdrop.firepit})` },
        el('div', { class: 'oh-glass' }, el('b', {}, '.oh-glass'), el('code', {}, 'HUD chips')),
        el('div', { class: 'oh-glass oh-glass--strong' }, el('b', {}, '.oh-glass--strong'), el('code', {}, 'sheets, cards, dialogs')))),
      card('Focus', line(button({ label: 'Focused', variant: 'secondary' })),
        el('p', { class: 'oh-caption' }, '--focus: one ring for every control, link and map marker, a gap in the abyss colour and then rig yellow.')),
      card('Motion', el('div', { class: 'g-motion' },
        ...[['--dur-1', '--ease-std', 'presses'], ['--dur-2', '--ease-out', 'hovers, toggles'], ['--dur-3', '--ease-out', 'sheets, thumbs'], ['--dur-4', '--ease-spring', 'entrances']].map(([d, ease, use]) =>
          el('div', { class: 'g-motion__row' }, el('code', {}, `${d.slice(2)} ${token(d)} · ${ease.slice(2)}`), el('span', { class: 'g-motion__track' }, el('i', { style: `transition: left var(${d}) var(${ease})` })), el('span', { class: 'oh-caption' }, use))),
        el('p', { class: 'oh-caption' }, 'Point at a row to run it.'))),
    ),
  );
  // The focus sample shows the ring without being focused.
  const focused = e.querySelector<HTMLElement>('.g-card .oh-btn');
  focused?.style.setProperty('box-shadow', 'var(--focus)');
}

// ---------------------------------------------------------------- components

{
  const e = part('components', 'Components', 'One set of parts', 'Each one is made by its constructor in apps/client/src/ui/components and is live.');
  const variants = ['primary', 'secondary', 'ghost', 'danger', 'quiet-danger'] as const;
  const busy = button({ label: 'Signing in…', variant: 'primary' });
  setButton(busy, 'Signing in…', { busy: true });
  const disabled = button({ label: 'Disabled', variant: 'secondary' });
  disabled.disabled = true;
  const copy = button({ label: 'Copy report', variant: 'secondary', size: 'sm', icon: 'copy' });
  copy.addEventListener('click', () => {
    setButton(copy, 'Copied', { icon: 'check' });
    setTimeout(() => setButton(copy, 'Copy report', { icon: 'copy' }), 1600);
  });
  const invalid = input({ type: 'text', value: 'ro bin', 'aria-invalid': 'true' });
  const quality = segmented('Graphics quality', [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']], 'high', (v) => quality.set(v));
  const speed = segmented('Speed of the day', [[0, 'Paused'], [1, 'Real time'], [12, '2 h'], [60, '24 min'], [240, '6 min']], 60, (v) => speed.set(v));
  const dial = (label: string, value: number) => {
    const s = slider({ label, min: 0, max: 24, step: 0.25, value, sky: true, onInput: (v) => s.el.classList.toggle('is-night', sunAt(v) < -3) });
    s.el.classList.toggle('is-night', sunAt(value) < -3);
    return s.el;
  };
  const stats = statGrid({ cpu: 'CPU', gpu: 'GPU', long: 'Long frames', draws: 'Draw calls', tris: 'Triangles', canvas: 'Canvas' });
  stats.set('cpu', '5.42', 'ms');
  stats.set('gpu', '≥6.8', 'ms');
  stats.set('long', '1', '/ 240');
  stats.set('draws', '412');
  stats.set('tris', '1.84', 'M');
  stats.set('canvas', '2560×1440', '@2');
  const cpu = bars();
  cpu.set(report.sections);
  const graph = el('canvas', { class: 'oh-graph' });
  const compact = el('canvas', { class: 'oh-graph' });
  afterLayout.push(() => {
    drawFrameGraph(graph, frameTimes, false);
    drawFrameGraph(compact, frameTimes, true);
  });
  const pressable = <T extends HTMLElement>(b: T) => {
    b.addEventListener('click', () => b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')));
    return b;
  };
  const tile = (name: IconName, label: string, on = false) => pressable(el('button', { type: 'button', class: 'oh-tile', 'aria-pressed': String(on) }, icon(name), label));
  const forecast = pressable(el('button', { type: 'button', class: 'oh-tile oh-tile--wide', 'aria-pressed': 'true' },
    icon('compass'), el('span', {}, el('b', {}, 'Forecast'), el('small', {}, 'Changes on its own through the day')), icon('check', 'oh-check')));
  const avatar = (p: PlayerInfo, small = false) => el('span', { class: `oh-avatar${small ? ' oh-avatar--sm' : ''}`, style: `--c: ${p.color}` }, p.name[0]);
  const status = (text: string, error = false) => el('p', { class: `oh-form-status${error ? ' is-error' : ''}`, role: 'status' }, text);
  const navItem = (name: IconName, label: string, current: boolean, meta: Node | null = null) =>
    el('button', { type: 'button', class: 'oh-nav__item', 'aria-current': String(current) }, icon(name), label, el('span', { class: 'oh-nav__meta' }, meta, icon('chev')));
  e.append(
    el('div', { class: 'g-grid' },
      card('Button · variants', line(...variants.map((v) => button({ label: v === 'quiet-danger' ? 'Leave' : v[0].toUpperCase() + v.slice(1), variant: v })))),
      card('Button · sizes', line(button({ label: 'Small', size: 'sm' }), button({ label: 'Default' }), button({ label: 'Large', size: 'lg', variant: 'primary' }))),
      card('Button · icons and states', line(button({ label: 'Back to the world', variant: 'primary', icon: 'play' }), button({ label: 'Come aboard', variant: 'primary', trail: 'arrow' }), copy, busy, disabled)),
      card('Button · block', stack(button({ label: 'Come aboard', variant: 'primary', size: 'lg', block: true, trail: 'arrow' }), button({ label: 'Leave', variant: 'quiet-danger', block: true, icon: 'logout' }))),
      card('Icon button and links', line(iconButton('close', 'Close', () => {}), iconButton('trash', 'Revoke', () => {}), el('a', { class: 'oh-link', href: '#components' }, 'Create an account'), el('button', { type: 'button', class: 'oh-link' }, 'Sign out'))),
      card('Keycaps', line(kbd('E'), keys('W A S D'), keys('Shift / C'), keys('T / Enter'), keys('Right stick click'), kbd('/w Name'))),
      card('Badges, pills and dots', stack(
        line(badge('AI'), badge('YOU', true)),
        line(pill('good', 'Server online · 4 aboard').el, pill('warn', 'Uneven').el, pill('bad', 'Server offline').el),
        line(pill('checking', 'Checking the server…').el, pill('idle', 'Measuring').el),
        line(el('span', { class: 'oh-dot' }), el('span', { class: 'oh-dot oh-dot--good' }), el('span', { class: 'oh-dot oh-dot--warn' }), el('span', { class: 'oh-dot oh-dot--bad' }), el('span', { class: 'oh-spinner' })),
      )),
      card('Avatars', line(...crew.map((p) => avatar(p)), ...crew.map((p) => avatar(p, true)))),
      card('Text fields', stack(
        field('Username', input({ type: 'text', placeholder: 'Your username' })),
        field('New password', input({ type: 'password', value: 'correct horse' }), 'At least 8 characters'),
        field('Username', invalid, 'a-z, 0-9, _ and -'),
        status('Saved. Everyone aboard sees the new name.'),
        status('Use 3 to 24 characters: a-z, 0-9, _ and -.', true),
      )),
      card('Switch', group(
        row('Automatic resolution', 'Lowers the resolution when frames run late.', toggle('Automatic resolution', true, () => {})),
        row('Invert look', 'Move the mouse up to look down.', toggle('Invert look', false, () => {})),
      )),
      card('Segmented control', stack(quality.el, speed.el)),
      card('Sliders', stack(
        group(
          sliderRow({ label: 'Field of view', min: 55, max: 100, step: 1, value: 72, format: (v) => `${Math.round(v)}°` }).el,
          sliderRow({ label: 'Volume', min: 0, max: 1, step: 0.05, value: 0.8, format: (v) => `${Math.round(v * 100)}%` }).el,
        ),
        dial('Time of day', 9),
        el('div', { class: 'oh-ticks', 'aria-hidden': 'true' }, ...['00', '06', '12', '18', '24'].map((t) => el('span', {}, t))),
        dial('Time of day at night', 22.5),
      )),
      card('Groups and rows', section('Graphics', group(
        stackRow('Quality', 'Changing it reloads the world.', segmented('Quality', [['low', 'Low'], ['high', 'High']], 'high', () => {}).el),
        el('div', { class: 'oh-row oh-row--keys' }, el('span', { class: 'oh-row__title' }, 'Move'), keys('W A S D')),
        row('Night watch agent', 'oh_7f3a… · used 30 Nov', iconButton('trash', 'Revoke', () => {})),
      ))),
      card('Tiles', stack(forecast, el('div', { class: 'oh-tiles' },
        tile('sun', 'Clear'), tile('cloudSun', 'Fair', true), tile('cloud', 'Overcast'), tile('rain', 'Rain'), tile('storm', 'Storm'), tile('fog', 'Fog')))),
      card('Menu items', el('div', { class: 'oh-nav' }, navItem('horizon', 'Time & weather', true), navItem('gauge', 'Performance', false, kbd('F3')), navItem('compass', 'Platform map', false))),
      card('Notes', stack(
        el('p', { class: 'oh-note' }, icon('users'), el('span', {}, 'Changes apply to everyone aboard. Last changed by Ana.')),
        el('p', { class: 'oh-note' }, icon('info'), el('span', {}, 'The sliding doors open by themselves as you walk up to them.')),
      )),
      card('Stat tiles', stats.el),
      card('Bars', cpu.el),
      card('Frame graph and readout', stack(
        el('div', { class: 'oh-perf-top' }, el('div', { class: 'oh-fps' }, el('span', { class: 'oh-fps__n' }, '60'), el('span', { class: 'oh-fps__u' }, 'FPS')), pill('good', 'Smooth').el),
        graph,
        el('div', { class: 'oh-legend' },
          el('span', {}, el('i', { style: 'background: var(--oh-good)' }), 'On time'),
          el('span', {}, el('i', { style: 'background: var(--oh-warn)' }), 'Late'),
          el('span', {}, el('i', { style: 'background: var(--oh-bad)' }), 'Long frame')),
        compact,
      )),
      card('API key, shown once', el('div', { class: 'oh-keybox' },
        el('p', {}, icon('alert'), 'Copy “Night watch agent” now: it is shown only once.'),
        el('div', { class: 'oh-keybox__row' }, el('code', { class: 'oh-keybox__key' }, 'oh_9b2e41c07a6d4f1e8b35d2a90c7e6f18'), button({ label: 'Copy', variant: 'ghost', size: 'sm', icon: 'copy' })))),
      card('Brand', line(brandMark(28), brandMark(40), brandMark(56),
        el('div', { class: 'oh-brand' }, brandMark(38), el('div', {}, el('div', { class: 'oh-brand__name' }, 'Oilrig'), el('div', { class: 'oh-brand__sub' }, COORDS))))),
    ),
  );
}

// ---------------------------------------------------------------- icons

{
  const e = part('icons', 'Icons', 'Line icons', 'Drawn on a 24 px grid in the current color, stroke 1.6 with round caps.');
  e.append(el('div', { class: 'g-icons' }, ...ICON_NAMES.map((name) => el('div', { class: 'g-icon' }, icon(name), el('code', {}, name)))));
}

// ---------------------------------------------------------------- before coming aboard

{
  const e = part('start', 'Screens', 'Before coming aboard', 'The loading screen, the start screen in each of its states, the sign-up page, and what is shown when the game cannot run or start.');
  board(e, 'Loading', 'Shown before any script runs; the progress runs along the horizon.', {}, (html, body) => {
    const markup = /<div id="loader"[\s\S]*?(?=<div id="app")/.exec(gameHtml);
    if (!markup) throw new Error('index.html: no #loader before #app');
    body.innerHTML = markup[0];
    const loader = html.querySelector('#loader')!;
    paintLoading(loader, 'Compiling the ocean', 0.62);
    drawSea(loader, 1280, Math.round(800 * 0.386));
  });
  const start = (title: string, caption: string, setup: (ui: UI) => void) =>
    board(e, title, caption, { bg: backdrop.firepit }, (_, body) => {
      const { ui } = makeUI();
      ui.setClock(17.25);
      ui.setWeather(weather);
      setup(ui);
      ui.showJoin();
      body.append(ui.root);
    });
  start('Start · signed out', 'Sign-ups open. Submit it empty, or with anything, to see the field and error states.', (ui) => {
    ui.setServer({ online: true, players: 3 });
    ui.setAccount(null, true);
  });
  start('Start · signed in', 'The card names the account and the button comes aboard.', (ui) => {
    ui.setServer({ online: true, players: 3 });
    ui.setAccount(account, true);
  });
  start('Start · sign-in refused', 'The message under the button; the username is kept.', (ui) => {
    ui.setServer({ online: true, players: 0 });
    ui.setAccount(null, false);
    ui.root.querySelector<HTMLInputElement>('#oh-user')!.value = 'robin';
    ui.signInFailed('Wrong username or password.');
  });
  start('Start · server offline', 'The button becomes Explore offline until the server answers again.', (ui) => {
    ui.setAccount(null, false);
    ui.setServer({ online: false });
  });
  start('Start · back from the world', 'After leaving, or being sent off, with a word on why.', (ui) => {
    ui.setServer({ online: true, players: 2 });
    ui.setAccount(account, true);
    ui.left('You left the platform.');
  });

  // The sign-up page's own script builds it into #signup when it loads.
  const signup = el('main', { id: 'signup', hidden: '' });
  document.body.append(signup);
  const signupLoaded = import('../signup.ts');
  board(e, 'Sign up', 'Its own page at /signup, open while the server allows sign-ups.', { h: 760, bodyClass: 'oh-page' }, (_, body) => {
    void signupLoaded.then(() => {
      signup.hidden = false;
      body.append(signup);
    });
  });
  board(e, 'Sign up · closed', 'What the same page says when sign-ups are closed.', { h: 560, bodyClass: 'oh-page' }, (_, body) => {
    void signupLoaded.then(async () => {
      // The same page, built by the same script, then told what it says when the server refuses.
      await new Promise((r) => setTimeout(r, 700));
      const page = signup.querySelector('.oh-signup')!.cloneNode(true) as HTMLElement;
      page.querySelector('.oh-signup__card')!.replaceChildren(
        el('p', { class: 'oh-signup__note' }, 'Sign-ups are closed.'),
        el('p', { class: 'oh-signup__foot' }, ' ', el('a', { class: 'oh-link', href: '#start' }, 'Back to sign in')),
      );
      body.append(el('main', {}, page));
    });
  });
  board(e, 'No WebGPU', 'A browser the game cannot run in is told why.', { h: 560 }, (_, body) => {
    const app = el('div', { id: 'app' });
    body.append(app);
    showFatal(app, 'Oilrig needs WebGPU.', 'This browser does not offer it. Use a current Chrome or Edge, or Safari 26+.');
  });
  board(e, 'Could not start', 'WebGPU is there but the game failed to start: the reason, and a way to try again.', { h: 560 }, (_, body) => {
    const app = el('div', { id: 'app' });
    body.append(app);
    showFatal(app, 'WebGPU could not be initialised on this device.', 'The browser has WebGPU but could not start it on this graphics card. Updating the browser or the graphics driver may help.', true);
  });
}

// ---------------------------------------------------------------- in the world

{
  const e = part('hud', 'Screens', 'In the world', 'The HUD passes the pointer through to the world: conditions, compass, who is aboard, the prompt, chat, name tags, the drone’s instruments, and the on-screen controls of a touch screen.');
  board(e, 'On foot', 'Status, compass and heading, presence, crosshair, prompt, chat (public, system and private lines), name tags and speech bubbles.', { bg: backdrop.bridge }, (_, body) => {
    const ui = aboard();
    ui.setPrompt('E · Call the elevator');
    for (const c of chat) ui.addChat(c);
    body.append(ui.root,
      nameTag('Ana', { x: 62, y: 44, says: 'The drone is back on the pad if anyone wants a lap.' }),
      nameTag('Tide', { x: 80, y: 52, agent: true }),
      nameTag('Jonas', { x: 38, y: 50, says: 'Meet you at the firepit after.', isPrivate: true }));
  });
  board(e, 'Chat open, who’s aboard, performance, screenshot', 'T opens the chat box, Tab holds the list, F3 the readout, P takes a screenshot.', { bg: backdrop.firepit }, (_, body) => {
    const ui = aboard();
    ui.setPrompt('E · Climb in');
    for (const c of chat) ui.addChat(c);
    body.append(ui.root);
    ui.openChat();
    ui.togglePlayers(true);
    // The readout's switch, as F3 or the Performance sheet would flip it.
    ui.root.querySelector<HTMLInputElement>('input[aria-label="Show while playing"]')!.click();
    ui.screenshotTaken('oilrig-2026-12-07-171502.png');
    afterLayout.push(() => ui.setPerf(report, frameTimes));
  });
  const seats = (n: number) => `Pilot: ${me.name} · ${n} aboard`;
  board(e, 'Flying the drone', 'Attitude, rotor speed and the five readouts, with the keys for the seat.', { bg: backdrop.drone }, (_, body) => {
    const ui = aboard();
    for (const c of chat.slice(1, 3)) ui.addChat(c);
    body.append(ui.root);
    ui.mount(instruments({ mode: 'CRUISE', altitude: 64, ground: 44, speed: 52 / 3.6, climb: 0.4, heading: 128, roll: deg(-9), pitch: deg(5 / 1.6), rotor: 0.86, seats: seats(2) }));
  });
  board(e, 'Drone on autopilot', 'H flies it home: the stage and the distance to go sit above the instruments.', { bg: backdrop.drone }, (_, body) => {
    const ui = aboard();
    body.append(ui.root);
    ui.mount(instruments({ mode: 'AUTO', altitude: 48, ground: 28, speed: 61 / 3.6, climb: -1.2, heading: 302, roll: deg(4), pitch: deg(-3 / 1.6), rotor: 0.78, autopilot: { stage: 'Flying home', distance: 1300 } }));
  });
  board(e, 'Drone parked, small window', 'On the pad, and how the HUD folds on a narrow screen.', { w: 520, h: 800, bg: backdrop.drone }, (_, body) => {
    const ui = aboard();
    body.append(ui.root);
    ui.mount(instruments({ mode: 'PARKED', altitude: 20, ground: 0, heading: 90, grounded: true, atPad: true }));
  });
  const phone = { w: 844, h: 390, htmlClass: 'is-touch' };
  board(e, 'On foot, touch screen', 'A phone held sideways: the stick appears under the left thumb, a drag anywhere else looks around, and the prompt can be tapped.', { ...phone, bg: backdrop.bridge }, (_, body) => {
    const ui = aboard();
    touchControls(ui, 'foot', [150, 280]);
    ui.setPrompt('E · Call the elevator');
    for (const c of chat.slice(0, 3)) ui.addChat(c);
    body.append(ui.root);
  });
  board(e, 'Flying the drone, touch screen', 'The pilot’s buttons: climb and descend, fly home, and the eye to drag the view from without turning the drone.', { ...phone, bg: backdrop.drone }, (_, body) => {
    const ui = aboard();
    body.append(ui.root);
    ui.mount(instruments({ mode: 'CRUISE', altitude: 64, ground: 44, speed: 52 / 3.6, climb: 0.4, heading: 128, roll: deg(-9), pitch: deg(5 / 1.6), rotor: 0.86, seats: seats(2) }));
    touchControls(ui, 'pilot');
  });
  board(e, 'Flying the drone, touch screen upright', 'The same buttons above the instruments on a phone held upright.', { w: 390, h: 844, htmlClass: 'is-touch', bg: backdrop.drone }, (_, body) => {
    const ui = aboard();
    body.append(ui.root);
    ui.mount(instruments({ mode: 'HOVER', altitude: 31, ground: 11, speed: 4 / 3.6, climb: 0, heading: 90, rotor: 0.8 }));
    touchControls(ui, 'pilot');
  });
}

// ---------------------------------------------------------------- the menu

{
  const e = part('menu', 'Screens', 'The menu', 'Esc frees the cursor: the world keeps running and the rail opens over it, with one section sheet beside it at a time.');
  const menu = (title: string, caption: string, section: string | null, then?: (ui: UI) => void, o: BoardOptions = {}) =>
    board(e, title, caption, { bg: backdrop.firepit, ...o }, (_, body) => {
      const ui = aboard();
      body.append(ui.root);
      ui.setCursorFree(true);
      if (section) openSection(ui, section);
      then?.(ui);
    });
  menu('Menu', 'Who you are, the way back, the sections and Leave.', null);
  menu('Account', 'Display name, password and API keys for AI agents; a new key is shown once.', 'Account', (ui) => {
    setTimeout(() => {
      const form = ui.root.querySelector<HTMLFormElement>('.oh-form--inline')!;
      form.querySelector('input')!.value = 'Harbour pilot';
      form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
    }, 1200);
  }, { h: 1180 });
  menu('Account · revoking a key', 'Revoking asks first, in the same dialog as Leave.', 'Account', (ui) => {
    setTimeout(() => ui.root.querySelector<HTMLElement>('button[aria-label^="Revoke"]')?.click(), 1200);
  });
  menu('Time & weather', 'Shared with everyone aboard: the hour, how fast the day runs, and the weather.', 'Time & weather');
  menu('Settings', 'Saved on the device.', 'Settings');
  menu('Performance', 'Frame times, counts, CPU by system, and the report to copy.', 'Performance', (ui) => afterLayout.push(() => ui.setPerf(report, frameTimes)), { h: 980 });
  menu('Controls', 'Keyboard and mouse, on foot and in the drone.', 'Controls', undefined, { h: 1100 });
  menu('Controls · gamepad and touch screen', 'The same sheet, further down. On a touch screen its own section comes first.', 'Controls', (ui) => afterLayout.push(() => {
    const scroller = ui.root.querySelector<HTMLElement>('.oh-sheet:not([hidden]) .oh-sheet__body');
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  }), { h: 1100 });
  menu('Leave', 'Leaving asks first.', null, (ui) => {
    const leave = [...ui.root.querySelectorAll<HTMLElement>('.oh-rail button')].find((b) => b.textContent?.trim() === 'Leave');
    if (!leave) throw new Error('The rail has no Leave button');
    leave.click();
  });
  menu('Menu on a small window', 'The same rail and sheet on a narrow screen.', 'Settings', undefined, { w: 520, h: 900 });
}

// ---------------------------------------------------------------- other pages

{
  const e = part('tools', 'Other pages', 'Map, objects and Design Studio', 'Three pages with styles of their own. Their markup and styles are the real ones; the 3D views are left out (the map shows its flat plan instead), and the lists hold examples.');
  const placeholder = (text: string) =>
    el('div', { style: 'position: absolute; inset: 0; display: grid; place-items: center; font: 500 11px/1.3 ui-monospace, monospace; letter-spacing: 0.14em; text-transform: uppercase; opacity: 0.45; pointer-events: none' }, text);
  const pick = (root: ParentNode) => <T extends Element = HTMLElement>(selector: string) => {
    const found = root.querySelector<T>(selector);
    if (!found) throw new Error(`No ${selector}`);
    return found;
  };

  board(e, 'Platform map', 'At /map.html, and in a dialog from the menu (where Close map replaces the home link). Shown in top view; the flat plan the page falls back to without WebGL stands in for the 3D model.',
    { css: `${pageCSS()}\n${mapCss}`, h: 820, bodyClass: 'oh overhead' }, (html, body) => {
      body.innerHTML = bodyOf(mapHtml);
      const $ = pick(html);
      const { places } = getLayout();
      const number = (i: number) => String(i + 1).padStart(2, '0');
      const level = levels[0];
      const group = places.filter((p) => levelOf(p) === level);
      const chosen = group.find((p) => p.id === 'terrace') ?? group[0];
      $('header a').prepend(brandMark(30));
      $('#position').textContent = COORDS;
      const view = $<HTMLButtonElement>('#view');
      view.setAttribute('aria-pressed', 'true');
      view.replaceChildren(icon('compass'), '3D view');
      for (const [i, l] of levels.entries()) {
        const first = places.find((p) => levelOf(p) === l)!;
        const layers = svg(`<svg viewBox="0 0 28 26" aria-hidden="true">${levels.map((_, j) => `<path transform="translate(0 ${j * 5})" fill="${i === j ? 'currentColor' : 'none'}" d="M2 8 14 2 26 8 14 14Z"/>`).reverse().join('')}</svg>`);
        $('#levels').append(el('a', { href: `#${first.id}`, 'aria-current': String(l === level) }, layers, l.name));
      }
      $('#count').textContent = String(group.length).padStart(2, '0');
      $('#places').replaceChildren(...group.map((p, i) => el('a', { href: `#${p.id}`, 'aria-current': String(p === chosen) }, el('span', {}, number(i)), p.name, icon('chev'))));
      $('#detail').replaceChildren(el('h2', {}, chosen.name), el('code', {}, chosen.id),
        el('div', { class: 'coords' }, ...chosen.position.map((v, i) => el('span', {}, el('b', {}, 'XYZ'[i]), `${Number(v.toFixed(2))} m`))));
      const markers = $('#markers');
      markers.replaceChildren(...group.map((p, i) => el('a', { class: 'marker', href: `#${p.id}`, 'aria-label': p.name, 'aria-current': String(p === chosen) },
        el('span', { class: 'line' }), el('span', { class: 'pin' }), el('span', { class: 'badge' }, el('b', {}, number(i)), el('span', {}, labels[p.id]?.[2] ?? p.name)))));
      const chart = $('#chart');
      const show = createPlan($<HTMLCanvasElement>('canvas'), (project) => {
        const w = chart.clientWidth;
        const h = chart.clientHeight;
        const k = Math.min(w / 1000, h / 670);
        for (const [i, p] of group.entries()) {
          const [x, y] = project(p.position);
          const [u, v] = labels[p.id] ?? [500, 335];
          const dx = w / 2 + (u - 500) * k - x;
          const dy = h / 2 + (v - 335) * k - y;
          const link = markers.children[i] as HTMLElement;
          link.style.transform = `translate(${x}px, ${y}px)`;
          link.style.setProperty('--dx', `${dx}px`);
          link.style.setProperty('--dy', `${dy}px`);
          link.style.setProperty('--angle', `${Math.atan2(dy, dx)}rad`);
          link.style.setProperty('--len', `${Math.hypot(dx, dy)}px`);
        }
      });
      show(level);
      html.addEventListener('click', (ev) => (ev.target as Element).closest?.('a') && ev.preventDefault());
    });

  board(e, 'Objects', 'At /viewer.html: every object in the world on its own, with the controls each one offers.', { css: `${pageCSS()}\n${viewerCss}`, bodyClass: 'viewer' }, (html, body) => {
    body.innerHTML = bodyOf(viewerHtml);
    const $ = pick(html);
    const h = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: Array<Node | string>) => {
      const node = document.createElement(tag);
      Object.assign(node, props);
      node.append(...children);
      return node;
    };
    const lists: Array<[string, Array<[string, number | null]>]> = [
      ['Vehicles', [['Manta', null], ['Tender', null]]],
      ['People', [['Avatar', null]]],
      ['Furniture', [['Outdoor sofa', 3], ['Firepit', 1]]],
      ['Fittings', [['Sliding glass door', 4], ['Elevator car', null], ['Windsock', 1], ['Ladder', 2]]],
      ['Light fixtures', [['Bollard lamp', 14], ['Helipad edge light', 16], ['Floodlight', 4], ['Downlight', 22]]],
    ];
    for (const [category, items] of lists) {
      const list = h('ul');
      for (const [name, count] of items) {
        const b = h('button', { type: 'button' }, h('span', {}, name), ...(count === null ? [] : [h('span', { className: 'v-count', title: `${count} in the layout` }, String(count))]));
        if (name === 'Bollard lamp') b.setAttribute('aria-current', 'true');
        list.append(h('li', {}, b));
      }
      $('.v-items').append(h('section', {}, h('h2', {}, category), list));
    }
    $('.v-stage').append(placeholder('The object is drawn here'));
    const brightness = h('input', { id: 'c0', type: 'range', min: '0', max: '2', step: '0.05', value: '1' });
    const out = h('output', {}, '100%');
    brightness.addEventListener('input', () => (out.textContent = `${Math.round(Number(brightness.value) * 100)}%`));
    $('.v-info').replaceChildren(
      h('p', { className: 'v-cat' }, 'Light fixtures'),
      h('h2', {}, 'Bollard lamp'),
      h('p', { className: 'v-about' }, 'Low lamp posts along the terrace paths. The band under the cap glows at night and lights the deck around it.'),
      h('dl', { className: 'v-facts' },
        h('dt', {}, 'Size'), h('dd', {}, '16 cm wide × 16 cm deep × 90 cm high'),
        h('dt', {}, 'Geometry'), h('dd', {}, '412 triangles in 3 meshes'),
        h('dt', {}, 'In the game'), h('dd', {}, h('details', {}, h('summary', {}, '14 in the layout'), h('p', { className: 'v-ids' }, h('code', {}, 'bollard-1'), h('code', {}, 'bollard-2'), h('code', {}, 'bollard-3')))),
        h('dt', {}, 'Built by'), h('dd', {}, h('code', {}, 'apps/client', h('wbr'), '/src', h('wbr'), '/world', h('wbr'), '/fixtures.ts'))),
      h('h3', {}, 'Try it'),
      h('div', { className: 'v-controls' },
        h('div', { className: 'v-row v-range' }, h('div', { className: 'v-row-head' }, h('label', { htmlFor: 'c0' }, 'Brightness'), out), brightness),
        h('div', { className: 'v-row v-toggle' }, h('input', { id: 'c1', type: 'checkbox', checked: true }), h('label', { htmlFor: 'c1' }, 'Lit')),
        h('div', { className: 'v-row' }, h('label', { htmlFor: 'c2' }, 'Finish'), h('select', { id: 'c2' }, h('option', {}, 'Powder-coated steel'), h('option', {}, 'Brushed steel'))),
        h('div', { className: 'v-row v-inline' }, h('label', { htmlFor: 'c3' }, 'Glow'), h('input', { id: 'c3', type: 'color', value: '#ffd9a0' })),
        h('div', { className: 'v-row' }, h('label', { htmlFor: 'c4' }, 'Says'), h('div', { className: 'v-text' }, h('input', { id: 'c4', type: 'text', value: 'Hello from the deck' }), h('button', { type: 'button', className: 'v-btn' }, 'Say')))),
    );
    for (const seg of html.querySelectorAll('.v-seg')) {
      seg.addEventListener('click', (ev) => {
        const b = (ev.target as Element).closest('button');
        if (b) for (const o of seg.querySelectorAll('button')) o.setAttribute('aria-pressed', String(o === b));
      });
    }
    const spin = $('[data-act="spin"]');
    spin.addEventListener('click', () => spin.setAttribute('aria-pressed', String(spin.getAttribute('aria-pressed') !== 'true')));
  });

  // Design Studio's script needs three.js; its model list and two icons are read from its sources.
  const models = [...studioCatalog.matchAll(/\{ id: '([^']+)', label: '([^']+)', title: '([^']+)', code: '([^']+)'[\s\S]*?views: \[([^\]]+)\]/g)]
    .map(([, id, label, title, code, views]) => ({ id, label, title, code, views: [...views.matchAll(/'(\w+)'/g)].map((m) => m[1]) }));
  const studioIcon = (id: string) => {
    const m = new RegExp(`\\$\\('#${id}'\\)\\.innerHTML = '([^']+)'`).exec(studioScript);
    if (!m) throw new Error(`design-studio/viewer.ts: no #${id} icon`);
    return m[1];
  };
  if (!models.length) throw new Error('design-studio/catalog.ts: no models');
  const studio = (title: string, caption: string, night: boolean) =>
    board(e, title, caption, { css: studioCss, htmlClass: night ? 'night' : '' }, (html, body) => {
      body.innerHTML = bodyOf(studioHtml);
      const $ = pick(html);
      const [model] = models;
      $('#mark').append(brandMark(30));
      $('#rotors').innerHTML = studioIcon('rotors');
      $('#reset').innerHTML = studioIcon('reset');
      for (const m of models) $('#models').append(el('button', { type: 'button', 'data-model': m.id, 'aria-pressed': String(m === model) }, m.label));
      $('h1').textContent = model.title;
      $('.registration').textContent = model.code;
      $('nav').replaceChildren(...model.views.map((v) => el('button', { type: 'button', 'data-view': v, 'aria-pressed': String(v === model.views[0]) }, v[0].toUpperCase() + v.slice(1))));
      for (const b of html.querySelectorAll<HTMLElement>('[data-time]')) b.setAttribute('aria-pressed', String((b.dataset.time === 'night') === night));
      for (const set of html.querySelectorAll('.variants, nav')) {
        set.addEventListener('click', (ev) => {
          const b = (ev.target as Element).closest<HTMLElement>('button');
          if (!b) return;
          for (const o of set.querySelectorAll('button')) o.setAttribute('aria-pressed', String(o === b));
          if (b.dataset.time) html.classList.toggle('night', b.dataset.time === 'night');
        });
      }
      $('#reference-open').addEventListener('click', () => {
        $('#reference-image').removeAttribute('src');
        $<HTMLDialogElement>('#reference').showModal();
      });
    });
  studio('Design Studio · day', 'pnpm studio: the aircraft on their own, with the lighting, cabin design and camera views.', false);
  studio('Design Studio · night', 'The same page under the night lighting.', true);
}

page.append(el('footer', { class: 'g-foot' },
  el('span', { class: 'oh-eyebrow' }, 'Built from apps/client/src/ui by pnpm ui-page'),
  el('span', { class: 'oh-caption' }, 'Names, numbers and messages are examples; nothing here talks to a server.')));

requestAnimationFrame(() => {
  for (const f of afterLayout.splice(0)) still(f);
});

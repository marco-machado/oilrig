import type { WeatherKind } from '@oilrig/shared';
import { type Child, button, el, icon, type IconName } from './components/index.ts';

const titles = {
  map: 'Platform map',
  env: 'Time & weather',
  controls: 'Controls',
  crew: 'Crew',
  settings: 'Settings',
  perf: 'Performance',
  account: 'Account',
};
export type Section = keyof typeof titles;
const groups: Section[][] = [
  ['map', 'env', 'controls'],
  ['crew', 'settings', 'perf'],
];

export function action(label: string, onClick?: () => void) {
  return button({ label, variant: 'primary', trail: 'arrow', type: onClick ? 'button' : 'submit', onClick });
}

export function link(className: string, click: () => void, ...children: Child[]) {
  const b = el('button', { type: 'button', class: 'ag-link ' + className }, ...children);
  b.addEventListener('click', click);
  return b;
}

export function tabs(label: string, names: string[], changed: (index: number) => void) {
  const buttons = names.map((name, i) => link('', () => select(i), name));
  function select(index: number) {
    buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(index === i)));
    changed(index);
  }
  select(0);
  return { el: el('div', { class: 'ag-tabs', role: 'group', 'aria-label': label }, ...buttons), select };
}

export function photo(index: number) {
  const art = el('div', { class: 'ag-photo', 'aria-hidden': 'true' });
  art.style.setProperty('--tile', (index % 2) * 100 + '% ' + Math.floor(index / 2) * 50 + '%');
  return art;
}

export function wallpaper() {
  return el('div', { class: 'ag-sky', 'aria-hidden': 'true' }, el('div', { class: 'ag-rain' }));
}

// Converting epoch milliseconds to solar hours can put an exact hour a fraction
// of a millisecond before its boundary. Normalize at the source clock's precision.
export function clockMinute(hour: number) {
  return Math.floor(Math.round(hour * 3_600_000) / 60_000) % 1440;
}

export function formatTime(minute: number) {
  return String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0');
}

/** Two columns, four rows of the same view. Golden hour uses the full resolution still. */
export function lighting(hour: number, phase: string, sky: WeatherKind) {
  const night = phase === 'Night',
    twilight = phase === 'Dusk' || phase === 'Dawn';
  const golden = phase === 'Golden hour';
  const storm = sky === 'storm',
    rain = sky === 'rain',
    fog = sky === 'fog';
  const cloud = storm || rain || fog || sky === 'overcast';
  const daylight = Math.max(0, Math.sin(((hour - 5.5) * Math.PI) / 13));
  const warmth = golden ? 1 : twilight ? 0.65 : night ? 0 : (1 - daylight) * 0.57;
  const frame = storm ? 6 : fog ? 7 : cloud ? 5 : night ? 4 : phase === 'Dawn' ? 2 : phase === 'Dusk' ? 3 : golden ? -1 : sky === 'clear' ? 0 : 1;
  const shade = night ? (cloud ? 0.4 : 1) : twilight ? (cloud ? 0.68 : 0.9) : golden ? 1 : 0.84 + 0.16 * daylight;
  const ambient = (night ? 0.45 : phase === 'Dusk' ? 0.69 : phase === 'Dawn' ? 0.8 : 1 + daylight * 0.08) * (storm ? 0.6 : rain ? 0.72 : cloud ? 0.88 : 1);
  return {
    '--picture': frame === -1 ? 'var(--sunset)' : 'var(--skies)',
    '--offset': frame === -1 ? 'center' : (frame % 2) * 100 + '% ' + (Math.floor(frame / 2) * 100) / 3 + '%',
    '--crop': frame === -1 ? '100% 100%' : '200% 400%',
    '--grade': 'brightness(' + shade * (rain ? 0.73 : 1) + ') saturate(' + (sky === 'clear' ? 1.13 : rain ? 0.65 : 1) + ')',
    '--wash': night ? 'linear-gradient(#081a37,#12305e)' : 'linear-gradient(165deg,#dd8561,#ffbe7c 48%,#834738)',
    '--tint': String(night ? (cloud ? 0.35 : sky === 'fair' ? 0.12 : 0) : frame === -1 ? 0 : warmth * 0.26),
    '--ambient': 'brightness(' + ambient + ') saturate(' + (cloud ? 0.53 : night ? 0.72 : 1) + ')',
  };
}

export function buildTablet(menu: HTMLElement, pages: Record<Section, HTMLElement>, open: (id: Section | null) => void, resume: () => void, leave: () => void) {
  const weather = el('span', { class: 'ag-weather' });
  const time = el('span');
  const count = el('span', {}, 'Offline');
  const conditions = link('', () => open('env'), weather, time);
  const presence = el(
    'div',
    { class: 'ag-presence' },
    conditions,
    el('i'),
    link('', () => open('crew'), count),
  );
  const back = link('ag-back', () => open(null), icon('chev'), 'Oilrig');
  back.setAttribute('aria-label', 'Tablet home');
  const title = el('h1', { tabindex: '-1' });
  const heading = el('header', { class: 'ag-heading' }, back, title, presence);
  for (const id of Object.keys(pages) as Section[]) pages[id].setAttribute('aria-label', titles[id]);

  const cards = groups.flat().map((id, index) => link('oh-nav__item', () => open(id), photo(index), el('span', { class: 'ag-label' }, titles[id]), icon('arrow')));
  const perGroup = groups[0].length;
  let current = 0;
  const dashes = groups.map((group, i) => {
    const b = link('', () => show(i));
    b.setAttribute('aria-label', 'Show ' + group.map((id) => titles[id]).join(', '));
    return b;
  });
  const grid = el('div', { class: 'ag-cards', 'aria-live': 'polite', 'aria-atomic': 'true' }, ...cards);
  function show(index: number) {
    current = index;
    cards.forEach((card, i) => (card.hidden = Math.floor(i / perGroup) !== index));
    dashes.forEach((b, i) => b.setAttribute('aria-current', String(index === i)));
  }
  function step(delta: number) {
    const refocus = grid.contains(document.activeElement);
    show((current + delta + groups.length) % groups.length);
    if (refocus) cards[current * perGroup].focus();
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      grid.animate(
        [
          { opacity: 0.3, transform: 'translateX(' + 30 * delta + 'px)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 270 },
      );
    }
  }
  show(0);
  const prev = link('ag-prev', () => step(-1), icon('chev'));
  const next = link('ag-next', () => step(1), icon('chev'));
  prev.setAttribute('aria-label', 'Previous cards');
  next.setAttribute('aria-label', 'Next cards');
  const reel = el('div', { class: 'ag-reel', role: 'region', 'aria-label': 'Tablet pages' }, prev, grid, next);
  let start: Touch | null = null;
  reel.addEventListener(
    'touchstart',
    (e) => {
      start = e.touches.length === 1 ? e.touches[0] : null;
    },
    { passive: true },
  );
  reel.addEventListener('touchend', (e) => {
    if (start === null) return;
    const end = e.changedTouches[0];
    const dx = start.clientX - end.clientX;
    if (end.identifier === start.identifier && Math.abs(dx) > Math.max(40, Math.abs(start.clientY - end.clientY))) {
      if (e.cancelable) e.preventDefault();
      step(Math.sign(dx));
    }
    start = null;
  });
  const pager = el('div', { class: 'ag-dashes' }, ...dashes);
  // Keep the same buttons in the same slots across every chapter. On a
  // phone, the six card destinations share a disclosure above the footer.
  const shortcuts = new Map<Section, HTMLButtonElement>();
  function shortcut(id: Section) {
    const b = link('ag-jump', () => {
      dismissPages();
      open(id);
    }, id === 'map' ? 'Map' : id === 'env' ? 'Weather' : titles[id]);
    shortcuts.set(id, b);
    return b;
  }
  const toggle = link('ag-jump ag-pages', () => {
    if (!dismissPages()) toggle.setAttribute('aria-expanded', 'true');
  }, 'Pages', icon('up'));
  toggle.setAttribute('aria-expanded', 'false');
  const sections = el('div', { class: 'ag-sections' }, ...groups.flat().map(shortcut));
  const account = shortcut('account');
  account.hidden = true;
  const exit = link('ag-jump', leave, 'Leave');
  const play = action('Resume', resume);
  const footer = el('nav', { class: 'ag-footer', 'aria-label': 'Tablet navigation' }, toggle, sections, account, exit, play);
  function dismissPages() {
    if (toggle.getAttribute('aria-expanded') !== 'true') return false;
    toggle.setAttribute('aria-expanded', 'false');
    if (sections.contains(document.activeElement)) toggle.focus();
    return true;
  }
  const display = el('div', { class: 'ag-display' }, heading, reel, pager, ...Object.values(pages), footer);
  const frame = el('div', { class: 'ag-frame' }, el('div', { class: 'ag-hands' }), display, el('div', { class: 'ag-grip' }));
  menu.append(frame);
  // Keep native tab order through the sheets and the map. Wrap only at the
  // outer edges so the browser chrome and the game don't take focus.
  display.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || e.ctrlKey || e.metaKey || e.altKey) return;
    const first = back.hidden ? conditions : back;
    if (e.shiftKey ? e.target === first || (back.hidden && e.target === title) : e.target === play) {
      e.preventDefault();
      (e.shiftKey ? play : first).focus();
    }
  });
  function dismissOutside(e: Event) {
    if (e.target instanceof Node && !toggle.contains(e.target) && !sections.contains(e.target)) dismissPages();
  }
  display.addEventListener('pointerdown', dismissOutside);
  display.addEventListener('focusin', dismissOutside);
  // The painted frame, glass and foreground thumbs share one coordinate space.
  new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect;
    if (!width || !height) return;
    const compact = width < 1050 || height < 595;
    frame.classList.toggle('is-compact', compact);
    const portrait = width < height;
    if (!portrait) dismissPages();
    frame.classList.toggle('is-portrait', portrait);
    const scale = compact ? Math.min(width / 1320, height / 800) : Math.min(width / 1672, height / 941);
    frame.style.setProperty('--scale', String(scale));
  }).observe(menu);
  menu.addEventListener('click', (e) => {
    if (e.target === menu || e.target === frame) {
      if (display.dataset.page === 'map') open(null);
      else resume();
    }
  });
  let previous: HTMLElement | null = null;
  function select(id: Section | null) {
    if (id && display.dataset.page === 'home') previous = document.activeElement as HTMLElement;
    display.dataset.page = id ?? 'home';
    reel.hidden = pager.hidden = !!id;
    back.hidden = !id;
    title.textContent = id ? titles[id] : 'Oilrig';
    for (const [key, page] of Object.entries(pages)) page.hidden = id !== key;
    for (const [key, b] of shortcuts) b.setAttribute('aria-current', String(key === id));
    if (!menu.hidden && !menu.classList.contains('is-leaving')) {
      const target = !id && previous && display.contains(previous) && previous.getClientRects().length ? previous : title;
      target.focus({ preventScroll: true });
    }
    if (!id) previous = null;
  }
  menu.hidden = true;
  select(null);
  return {
    display,
    title,
    dismissPages,
    select,
    step,
    time,
    count,
    setAccount(available: boolean) {
      account.hidden = !available;
    },
    setWeather(name: IconName, label: string) {
      weather.replaceChildren(icon(name));
      weather.title = label;
      weather.setAttribute('aria-label', label);
    },
  };
}

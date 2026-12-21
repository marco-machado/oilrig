import { Pad, type GamepadInput } from '../player/gamepad.ts';

const horizontal = '.ag-heading, .ag-cards, .ag-footer, .ag-tabs, .oh-seg, .ag-skies, .ag-actions, .oh-dialog__actions';
const visible = (item: HTMLElement) => !item.closest('[hidden], [inert], .is-leaving') && item.getClientRects().length > 0;

function focus(item?: HTMLElement | null) {
  if (!item) return;
  item.focus({ preventScroll: true });
  item.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function cycle(items: HTMLElement[], current: HTMLElement | null, delta: number) {
  const index = current ? items.indexOf(current) : -1;
  return items[(index + delta + items.length) % items.length];
}

/** Navigate real controls, so validation, confirmation and saved settings share the mouse path. */
export function navigate(root: HTMLElement, pad: GamepadInput, start?: HTMLElement | null) {
  const items = [...root.querySelectorAll<HTMLElement>('button:enabled, input:enabled, a[href]')]
    .filter(item => visible(item) && !item.matches('.ag-prev, .ag-next, .ag-dashes button'));
  const current = items.find(item => item === document.activeElement) ?? (start && items.includes(start) ? start : items[0]);
  if (!current) return;
  if (current !== document.activeElement) focus(current);
  if (pad.pressed & Pad.A) {
    current.click();
    return;
  }
  const delta = pad.pressed & Pad.RB ? 1 : pad.pressed & Pad.LB ? -1 : 0;
  if (delta) {
    const group = current.closest('.ag-tabs') ?? root.querySelector('.oh-sheet:not([hidden]) .ag-tabs') ?? root.querySelector('.ag-footer');
    if (!group) return;
    const options = items.filter(item => group.contains(item) && item.hasAttribute(group.matches('.ag-tabs') ? 'aria-pressed' : 'aria-current'));
    const next = cycle(options, group.querySelector('[aria-pressed=true], [aria-current=true]'), delta);
    focus(next);
    next?.click();
    return;
  }
  const dir = pad.direction;
  if (!dir) return;
  const step = dir === 'up' || dir === 'left' ? -1 : 1;
  const sideways = dir === 'left' || dir === 'right';
  if (sideways && current instanceof HTMLInputElement && current.type === 'range') {
    current.stepUp(step);
    current.dispatchEvent(new Event('input', { bubbles: true }));
    current.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }
  // Group by the logical rows, independent of tablet scaling, animation and scroll position.
  const rowOf = (item: HTMLElement) => item.closest(horizontal) ?? item;
  const rows = [...new Set(items.map(rowOf))];
  const row = rowOf(current);
  const siblings = items.filter(item => rowOf(item) === row);
  if (sideways || rows.length === 1) {
    focus(cycle(siblings, current, step));
  } else {
    const target = rows[(rows.indexOf(row) + step + rows.length) % rows.length];
    const choices = items.filter(item => rowOf(item) === target);
    focus(choices.find(item => item.matches('[aria-pressed=true], [aria-current=true]')) ?? choices[Math.min(siblings.indexOf(current), choices.length - 1)]);
  }
}

/** The map is a same-origin document. Its links already select, focus and redraw each place. */
export function navigateMap(frame: HTMLIFrameElement | null, pad?: GamepadInput) {
  const doc = frame?.contentDocument;
  if (!doc) return;
  const pressed = pad?.pressed ?? 0;
  const dir = pad?.direction;
  const level = (pressed & Pad.LB) || dir === 'left' ? -1 : (pressed & Pad.RB) || dir === 'right' ? 1 : 0;
  const place = dir === 'up' ? -1 : dir === 'down' ? 1 : 0;
  if (pressed & Pad.A) doc.querySelector<HTMLButtonElement>('#detail button')?.click();
  else if (pressed & Pad.Y) doc.querySelector<HTMLButtonElement>('#view:not([hidden])')?.click();
  else if (level || place) {
    const options = [...doc.querySelectorAll<HTMLElement>(level ? '#levels a' : '#places a')];
    cycle(options, options.find(item => item.getAttribute('aria-current') === 'true') ?? null, level || place)?.click();
  }
  focus(doc.querySelector('#places a[aria-current=true]'));
}

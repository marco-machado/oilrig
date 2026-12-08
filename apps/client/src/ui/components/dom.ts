export type Child = Node | string | null | undefined | false;

/** Creates an element with attributes and children (strings become text). */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const c of children) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
}

let tpl: HTMLTemplateElement | undefined;

/** Parses trusted, static SVG markup (the icon set) into an element. */
export function svg(markup: string): SVGSVGElement {
  // Made on first use: this module is also loaded where there is no document (the unit tests).
  tpl ??= document.createElement('template');
  tpl.innerHTML = markup;
  return tpl.content.firstElementChild!.cloneNode(true) as SVGSVGElement;
}

/**
 * Calls `action` for a tap or a click on an element. A finger acts as it lifts, because a
 * browser makes no click of a tap while another finger is down (in the game, a thumb on the
 * stick). A mouse and a keyboard click.
 */
export function onTap(target: HTMLElement, action: () => void) {
  target.addEventListener('touchend', (e) => {
    // One the browser took for itself (a scroll) is not a tap, and no click follows it either.
    if (!e.cancelable) return;
    // The finger has acted: no click, which would land on whatever the action uncovered.
    e.preventDefault();
    const box = target.getBoundingClientRect();
    const lifted = [...e.changedTouches].some((t) => t.target instanceof Node && target.contains(t.target) && t.clientX >= box.left && t.clientX <= box.right && t.clientY >= box.top && t.clientY <= box.bottom);
    if (lifted) action();
  });
  target.addEventListener('click', () => action());
}

/**
 * Keeps the touches that land on an element the page's own. A browser makes a scroll of the
 * first move the page lets pass (one that `touch-action: none` then drops), and from there
 * until every finger has lifted Chrome lets no touch event be cancelled, another finger's
 * included: `onTap` then takes none of them for a tap. Taking each move keeps them cancelable.
 */
export function ownTouches(target: HTMLElement) {
  target.addEventListener(
    'touchmove',
    (e) => {
      if (e.cancelable) e.preventDefault();
    },
    { passive: false },
  );
}

/** Sets text only when it changed: most HUD setters run every frame. */
export function setText(e: Element, text: string) {
  if (e.textContent !== text) e.textContent = text;
}

const leaving = new WeakMap<HTMLElement, number>();

/**
 * Shows or hides an element. Showing restarts its entrance animation (it comes back from
 * display: none); hiding first plays the exit animation its `.is-leaving` rule defines.
 */
export function reveal(e: HTMLElement, on: boolean, leaveMs = 220) {
  const t = leaving.get(e);
  if (on) {
    if (t !== undefined) {
      clearTimeout(t);
      leaving.delete(e);
    }
    e.classList.remove('is-leaving');
    e.hidden = false;
    return;
  }
  if (e.hidden || t !== undefined) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    e.hidden = true;
    return;
  }
  e.classList.add('is-leaving');
  leaving.set(
    e,
    window.setTimeout(() => {
      leaving.delete(e);
      e.classList.remove('is-leaving');
      e.hidden = true;
    }, leaveMs),
  );
}

/** Whether an element is shown and not on its way out. */
export function shown(e: HTMLElement) {
  return !e.hidden && !leaving.has(e);
}

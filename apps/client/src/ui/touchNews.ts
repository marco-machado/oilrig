import type { ChatEntry } from '@oilrig/shared';
import { el, onTap } from './components/dom.ts';

/** A line from the game rather than from a person. */
export interface SystemLine {
  system: string;
  /**
   * Whether a touch screen shows it over the view, where there is no room for the whole chat:
   * 'act' asks for something now, 'reply' answers what the player just did. Without one it
   * waits in the chat.
   */
  notice?: Notice;
}
export type Notice = 'act' | 'reply';

const BUBBLE_MS = 8000;
const OWN_BUBBLE_MS = 2500;
const NOTICE_MS: Record<Notice, number> = { act: 8000, reply: 3000 };
const GAP = 8;

/**
 * Safari scrolls the page to bring a field above its keyboard, and the panel the field is in
 * with it. This keeps an open panel where the styles put it, and undoes the scroll afterwards.
 */
export function holdInPlace(panel: HTMLElement, isOpen: () => boolean) {
  let by = 0;
  // A page where the panel never opens keeps its own scroll. Safari may scroll more than once as the keyboard goes, so this stays on.
  let opened = false;
  const hold = () => {
    if (isOpen()) {
      opened = true;
      by = Math.max(0, by + Number.parseFloat(getComputedStyle(panel).top) - panel.getBoundingClientRect().top);
      panel.style.translate = `0 ${by}px`;
      return;
    }
    if (!opened) return;
    by = 0;
    panel.style.translate = '';
    if (window.scrollY) window.scrollTo(0, 0);
  };
  window.visualViewport?.addEventListener('resize', hold);
  window.visualViewport?.addEventListener('scroll', hold);
  window.addEventListener('scroll', hold);
}

/**
 * The chat of a touch screen while it is closed: the last thing someone said, in a bubble that
 * opens the chat, one line for the game's own news, and a count of unread messages on the chat button.
 */
export class TouchNews {
  readonly bubble = el('button', { type: 'button', class: 'oh-touch__bubble', 'aria-live': 'polite' });
  readonly line = el('div', { class: 'oh-touch__news', role: 'status' });
  readonly badge = el('i', { class: 'oh-touch__badge' });
  private unread = 0;
  private bubbleTimer = 0;
  private lineTimer = 0;

  constructor(onReply: () => void) {
    this.bubble.hidden = this.line.hidden = this.badge.hidden = true;
    onTap(this.bubble, onReply);
  }

  /** Something a person said. Their own message shows briefly, as the sign that it was sent. */
  say(entry: ChatEntry, mine: boolean, color?: string) {
    if (!mine) this.setUnread(this.unread + 1);
    const name = el('b', {}, mine ? 'You' : entry.name);
    if (color) name.style.color = color;
    this.bubble.replaceChildren(el('span', {}, name, entry.to ? el('small', {}, 'private ') : null, entry.text));
    this.bubble.hidden = false;
    this.place(this.bubble, this.line);
    clearTimeout(this.bubbleTimer);
    this.bubbleTimer = window.setTimeout(() => (this.bubble.hidden = true), mine ? OWN_BUBBLE_MS : BUBBLE_MS);
  }

  tell(text: string, notice: Notice) {
    // What asks for something now is not replaced by a word on a tap.
    if (notice === 'reply' && !this.line.hidden && this.line.classList.contains('is-act')) return;
    this.line.classList.toggle('is-act', notice === 'act');
    this.line.textContent = text;
    this.line.hidden = false;
    this.place(this.line, this.bubble);
    clearTimeout(this.lineTimer);
    this.lineTimer = window.setTimeout(() => (this.line.hidden = true), NOTICE_MS[notice]);
  }

  /** The chat is open: everything has been seen. */
  read() {
    this.setUnread(0);
    this.bubble.hidden = true;
  }

  clear() {
    this.read();
    this.line.hidden = true;
  }

  /** Places both again after the screen or the seat changed. */
  layout() {
    this.bubble.style.translate = this.line.style.translate = '';
    this.place(this.line, this.bubble);
  }

  private setUnread(n: number) {
    this.unread = n;
    this.badge.textContent = String(n);
    this.badge.hidden = n === 0;
  }

  /** Held upright, the two share a column: the one that comes second goes below, and the first stays where it is. */
  private place(e: HTMLElement, other: HTMLElement) {
    e.style.translate = '';
    if (e.hidden || other.hidden) return;
    const a = e.getBoundingClientRect();
    const b = other.getBoundingClientRect();
    if (a.right <= b.left || b.right <= a.left || a.bottom + GAP <= b.top || b.bottom + GAP <= a.top) return;
    e.style.translate = `0 ${Math.round(b.bottom + GAP - a.top)}px`;
  }
}

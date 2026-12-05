import type { PlayerInfo } from '@oilrig/shared';

/** What a line typed in the chat box asks for. */
export type ChatCommand =
  | { type: 'say'; text: string }
  | { type: 'whisper'; to: PlayerInfo; text: string }
  | { type: 'invalid'; message: string };

const WHISPER = /^\/w(\s+|$)/i;

/**
 * Reads a line typed in the chat box. `/w Name message` is a private line to the person or
 * agent aboard of that name, in any case; names can have spaces. A line that starts with more
 * than one name aboard (Ana and Ana Maria) goes to nobody: a private line must not reach the
 * wrong one, so the sender puts the name meant in double quotes (`/w "Ana" Maria left`).
 * Anything else is said to everyone.
 */
export function parseChat(line: string, aboard: readonly PlayerInfo[], selfId: string): ChatCommand {
  const m = WHISPER.exec(line);
  if (!m) return { type: 'say', text: line };
  const rest = line.slice(m[0].length);
  const quoted = rest.startsWith('"');
  const lead = (p: PlayerInfo) => (quoted ? `"${p.name}"` : p.name);
  const named = (p: PlayerInfo) => {
    const n = lead(p);
    return rest.slice(0, n.length).toLowerCase() === n.toLowerCase() && (rest.length === n.length || /\s/.test(rest[n.length]));
  };
  const all = aboard.filter(named);
  // Nobody whispers to themselves: the sender's own name is not meant when another's starts the line too.
  const others = all.filter((p) => p.id !== selfId);
  const found = others.length ? others : all;
  const to = found[0];
  if (!to) {
    const word = quoted ? /^"([^"]*)/.exec(rest)![1] : rest.split(/\s/)[0];
    return { type: 'invalid', message: word ? `Nobody called ${word} is aboard.` : 'Write /w, then a name and your message.' };
  }
  if (found.length > 1) {
    const names = found.filter((p, i) => found.findIndex((q) => q.name.toLowerCase() === p.name.toLowerCase()) === i);
    if (names.length === 1) return { type: 'invalid', message: `More than one aboard is called ${to.name}.` };
    const list = `${names.slice(0, -1).map((p) => p.name).join(', ')} and ${names.at(-1)!.name}`;
    const forms = names.map((p) => `/w "${p.name}" ${rest.slice(p.name.length).trim()}`.trimEnd());
    return { type: 'invalid', message: `${list} are ${names.length === 2 ? 'both' : 'all'} aboard: write ${forms.join(' or ')}.` };
  }
  if (to.id === selfId) return { type: 'invalid', message: 'That is you: whisper to someone else.' };
  const text = rest.slice(lead(to).length).trim();
  if (!text) return { type: 'invalid', message: `Write a message after ${to.name}.` };
  return { type: 'whisper', to, text };
}

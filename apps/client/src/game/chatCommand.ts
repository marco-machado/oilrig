import type { PlayerInfo } from '@oilrig/shared';

/** What a line typed in the chat box asks for. */
export type ChatCommand =
  | { type: 'say'; text: string }
  | { type: 'whisper'; to: PlayerInfo; text: string }
  | { type: 'invalid'; message: string };

const WHISPER = /^\/w(\s+|$)/i;

/**
 * Reads a line typed in the chat box. `/w Name message` is a private line to the person or
 * agent aboard of that name, in any case; names can have spaces, so the longest name aboard
 * that the text starts with is the one meant. Anything else is said to everyone.
 */
export function parseChat(line: string, aboard: readonly PlayerInfo[], selfId: string): ChatCommand {
  const m = WHISPER.exec(line);
  if (!m) return { type: 'say', text: line };
  const rest = line.slice(m[0].length);
  const named = (p: PlayerInfo) => rest.slice(0, p.name.length).toLowerCase() === p.name.toLowerCase() && (rest.length === p.name.length || /\s/.test(rest[p.name.length]));
  const to = aboard.filter(named).sort((a, b) => b.name.length - a.name.length)[0];
  if (!to) {
    const word = rest.split(/\s/)[0];
    return { type: 'invalid', message: word ? `Nobody called ${word} is aboard.` : 'Write /w, then a name and your message.' };
  }
  if (to.id === selfId) return { type: 'invalid', message: 'That is you: whisper to someone else.' };
  const text = rest.slice(to.name.length).trim();
  if (!text) return { type: 'invalid', message: `Write a message after ${to.name}.` };
  return { type: 'whisper', to, text };
}

import { describe, expect, it } from 'vitest';
import type { PlayerInfo } from '@oilrig/shared';
import { parseChat } from '../../apps/client/src/game/chatCommand.ts';

// What the chat box makes of a typed line: /w Name message whispers to someone aboard.

const person = (id: string, name: string, kind: PlayerInfo['kind'] = 'human'): PlayerInfo => ({ id, name, color: '#fff', kind });
const ME = person('me', 'Marco');
const ANA = person('ana', 'Ana');
const ANA_MARIA = person('anamaria', 'Ana Maria');
const SCOUT = person('scout', 'Scout', 'agent');
const ABOARD = [ME, ANA, ANA_MARIA, SCOUT];
const parse = (line: string) => parseChat(line, ABOARD, ME.id);

describe('the chat box', () => {
  it('says anything that is not /w to everyone, as typed', () => {
    expect(parse('Hello, deck!')).toEqual({ type: 'say', text: 'Hello, deck!' });
    expect(parse('/wave at the boat')).toEqual({ type: 'say', text: '/wave at the boat' });
    expect(parse('so /w is how you whisper')).toEqual({ type: 'say', text: 'so /w is how you whisper' });
  });

  it('whispers to the person or agent of that name, in any case', () => {
    expect(parse('/w Ana meet me at the firepit')).toEqual({ type: 'whisper', to: ANA, text: 'meet me at the firepit' });
    expect(parse('/W ana  over here ')).toEqual({ type: 'whisper', to: ANA, text: 'over here' });
    expect(parse('/w scout what do you see?')).toEqual({ type: 'whisper', to: SCOUT, text: 'what do you see?' });
  });

  it('takes the longest name aboard the line starts with, so names can have spaces', () => {
    expect(parse('/w Ana Maria hello')).toEqual({ type: 'whisper', to: ANA_MARIA, text: 'hello' });
    expect(parse('/w ana maria')).toEqual({ type: 'invalid', message: 'Write a message after Ana Maria.' });
    // A name has to end where a word ends: "Anabel" is nobody here.
    expect(parse('/w Anabel hi')).toEqual({ type: 'invalid', message: 'Nobody called Anabel is aboard.' });
  });

  it('says why, and sends nothing, for nobody of that name, no message, no name, or oneself', () => {
    expect(parse('/w Zoe are you there?')).toEqual({ type: 'invalid', message: 'Nobody called Zoe is aboard.' });
    expect(parse('/w Ana')).toEqual({ type: 'invalid', message: 'Write a message after Ana.' });
    expect(parse('/w')).toEqual({ type: 'invalid', message: 'Write /w, then a name and your message.' });
    expect(parse('/w marco note to self')).toEqual({ type: 'invalid', message: 'That is you: whisper to someone else.' });
  });
});

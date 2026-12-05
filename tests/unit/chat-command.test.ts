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

  it('takes a name with spaces when only that name aboard starts the line', () => {
    expect(parseChat('/w Ana Maria hello', [ME, ANA_MARIA], ME.id)).toEqual({ type: 'whisper', to: ANA_MARIA, text: 'hello' });
    // A name has to end where a word ends: "Anabel" is nobody here, and "Ana" alone is only Ana.
    expect(parse('/w Anabel hi')).toEqual({ type: 'invalid', message: 'Nobody called Anabel is aboard.' });
    expect(parse('/w Ana Mar is here')).toEqual({ type: 'whisper', to: ANA, text: 'Mar is here' });
  });

  it('sends nothing when the line starts with more than one name aboard, and says how to quote the one meant', () => {
    expect(parse('/w Ana Maria left')).toEqual({ type: 'invalid', message: 'Ana and Ana Maria are both aboard: write /w "Ana" Maria left or /w "Ana Maria" left.' });
    expect(parse('/w ana maria')).toEqual({ type: 'invalid', message: 'Ana and Ana Maria are both aboard: write /w "Ana" maria or /w "Ana Maria".' });
  });

  it('leaves the sender’s own name out of it: nobody whispers to themselves', () => {
    // Ana writes to Ana Maria: only one of the two names can be meant.
    expect(parseChat('/w Ana Maria hi', ABOARD, ANA.id)).toEqual({ type: 'whisper', to: ANA_MARIA, text: 'hi' });
    expect(parseChat('/w Ana hello', ABOARD, ANA.id)).toEqual({ type: 'invalid', message: 'That is you: whisper to someone else.' });
  });

  it('takes a name in double quotes as written, in any case', () => {
    expect(parse('/w "Ana" Maria left')).toEqual({ type: 'whisper', to: ANA, text: 'Maria left' });
    expect(parse('/w "ana maria" left')).toEqual({ type: 'whisper', to: ANA_MARIA, text: 'left' });
    expect(parse('/w "Ana Maria"')).toEqual({ type: 'invalid', message: 'Write a message after Ana Maria.' });
    expect(parse('/w "Ana Mar" is here')).toEqual({ type: 'invalid', message: 'Nobody called Ana Mar is aboard.' });
    expect(parse('/w "Marco" hi')).toEqual({ type: 'invalid', message: 'That is you: whisper to someone else.' });
  });

  it('sends nothing to a name more than one aboard goes by, quoted or not', () => {
    const twins = [ME, SCOUT, person('scout2', 'scout')];
    const message = 'More than one aboard is called Scout.';
    expect(parseChat('/w "Scout" hello', twins, ME.id)).toEqual({ type: 'invalid', message });
    expect(parseChat('/w scout hello', twins, ME.id)).toEqual({ type: 'invalid', message });
  });

  it('says why, and sends nothing, for nobody of that name, no message, no name, or oneself', () => {
    expect(parse('/w Zoe are you there?')).toEqual({ type: 'invalid', message: 'Nobody called Zoe is aboard.' });
    expect(parse('/w Ana')).toEqual({ type: 'invalid', message: 'Write a message after Ana.' });
    expect(parse('/w')).toEqual({ type: 'invalid', message: 'Write /w, then a name and your message.' });
    expect(parse('/w marco note to self')).toEqual({ type: 'invalid', message: 'That is you: whisper to someone else.' });
  });
});

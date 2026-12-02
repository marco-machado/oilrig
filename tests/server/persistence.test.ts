import { describe, expect, it } from 'vitest';
import { Player, member, restart } from './helpers.ts';

// The server forgets everything in memory when it stops; what people changed is saved.

describe('world state across restarts', () => {
  it('keeps the clock, the weather mode and the chat', async () => {
    const m = await member('Keeper');
    const [p] = await Player.join(m);
    p.send({ type: 'setenv', hour: 21, rate: 0, weather: 'fog' });
    const ctl = await p.next('envctl');
    p.send({ type: 'chat', text: 'Remember this.' });
    await p.next('chat', (c) => c.entry.text === 'Remember this.');
    p.close();
    await p.closed;

    await restart();

    const [again, w2] = await Player.join(m);
    expect(w2.clock).toEqual(ctl.clock);
    expect(w2.weatherMode).toBe('fog');
    // The doors are automatic and nobody stands at one: all shut.
    expect(Object.values(w2.doors)).toEqual(Object.values(w2.doors).map(() => false));
    expect(w2.chat.at(-1)).toMatchObject({ text: 'Remember this.', from: m.account.id });
    again.close();
  });
});

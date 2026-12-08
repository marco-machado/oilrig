import { describe, expect, it } from 'vitest';
import { HourlyBudget, refusedLine } from '../../apps/server/src/refused.ts';

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';
const report = { cause: 'no-adapter', webgl2: true, gpu: 'ANGLE (AMD, Radeon RX 6600 (radeonsi), OpenGL 4.6)' };

/** The record a log line carries, as whoever reads the log would parse it. */
const read = (line: string) => JSON.parse(line.slice('[refused] '.length));

describe('the log line for a refused visitor', () => {
  it('carries the cause, WebGL2, the graphics card and the browser', () => {
    const line = refusedLine(report, UA)!;
    expect(line.startsWith('[refused] ')).toBe(true);
    expect(read(line)).toEqual({ ...report, ua: UA });
  });

  it('records a browser with no WebGL2 and one that sent no user-agent', () => {
    expect(read(refusedLine({ cause: 'no-api', webgl2: false, gpu: null }, undefined)!)).toEqual({ cause: 'no-api', webgl2: false, gpu: null, ua: '' });
  });

  it('is one line whatever the strings hold', () => {
    const line = refusedLine({ ...report, gpu: 'a\n[refused] {"cause":"no-api"}' }, 'b\r\n[refused] forged')!;
    expect(line).not.toMatch(/[\r\n]/);
    expect(read(line).gpu).toBe('a\n[refused] {"cause":"no-api"}');
  });

  it('keeps 300 characters of a user-agent', () => {
    expect(read(refusedLine(report, 'x'.repeat(5000))!).ua).toHaveLength(300);
  });

  it('refuses what is not a report', () => {
    expect(refusedLine(null, UA)).toBeNull();
    expect(refusedLine('no-api', UA)).toBeNull();
    expect(refusedLine({ ...report, cause: 'bored' }, UA)).toBeNull();
    expect(refusedLine({ cause: 'no-api', gpu: null }, UA)).toBeNull();
    expect(refusedLine({ ...report, gpu: 'x'.repeat(201) }, UA)).toBeNull();
  });

  it('leaves out anything else that was sent', () => {
    expect(read(refusedLine({ ...report, name: 'someone' }, UA)!)).toEqual({ ...report, ua: UA });
  });
});

describe('the hourly budget', () => {
  it('lets its limit through, then nothing until the hour is over', () => {
    const budget = new HourlyBudget(3);
    const t = 1_000_000;
    expect([budget.take(t), budget.take(t + 1), budget.take(t + 2)]).toEqual([true, true, true]);
    expect(budget.take(t + 3)).toBe(false);
    expect(budget.take(t + 3_599_999)).toBe(false);
    expect(budget.take(t + 3_600_000)).toBe(true);
  });
});

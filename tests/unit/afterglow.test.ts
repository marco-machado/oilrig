import { describe, expect, it } from 'vitest';
import { clockMinute, formatTime, lighting } from '../../apps/client/src/ui/tablet.ts';

describe('Afterglow wallpaper', () => {
  it('uses the shared sun phase and changes the cover with the sky', () => {
    expect(lighting(17, 'Golden hour', 'fair')['--picture']).toBe('var(--sunset)');
    expect(lighting(17, 'Golden hour', 'storm')['--picture']).toBe('var(--skies)');
    expect(lighting(12, 'Midday', 'clear')['--offset']).toBe('0% 0%');
    expect(lighting(12, 'Midday', 'fair')['--offset']).toBe('100% 0%');
    expect(lighting(6, 'Dawn', 'fair')['--offset']).not.toBe(lighting(18, 'Dusk', 'fair')['--offset']);
    expect(lighting(12, 'Midday', 'fog')['--offset']).toBe('100% 100%');
  });

  it('retains storm clouds overnight while dimming both the sky and hands', () => {
    const day = lighting(12, 'Midday', 'storm');
    const night = lighting(0, 'Night', 'storm');
    expect(day['--offset']).toBe(night['--offset']);
    expect(day['--grade']).not.toBe(night['--grade']);
    expect(day['--ambient']).not.toBe(night['--ambient']);
    expect(night['--offset']).not.toBe(lighting(0, 'Night', 'clear')['--offset']);
  });
});

it('keeps exact solar clock boundaries despite submillisecond floating-point errors', () => {
  expect(formatTime(clockMinute(12 - 1e-10))).toBe('12:00');
  expect(formatTime(clockMinute(24 - 1e-10))).toBe('00:00');
  expect(formatTime(clockMinute(24))).toBe('00:00');
  expect(formatTime(clockMinute(12 - 1 / 3600))).toBe('11:59');
});

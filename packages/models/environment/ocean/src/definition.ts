import type { Definition } from '@oilrig/model-api';

export { seaHeight } from './seaState.ts';

export const quality = {
  low: { N: 128, rings: 220, sectors: 320 },
  medium: { N: 256, rings: 320, sectors: 480 },
  high: { N: 256, rings: 420, sectors: 720 },
  ultra: { N: 512, rings: 560, sectors: 1024 },
};
const offset = (label: string) => ({
  type: 'range' as const, label, min: -1000, max: 1000, step: 0.1, initial: 0, unit: ' m',
});
export const definition = {
  id: 'ocean', version: '0.1.0',
  parameters: {
    quality: {
      type: 'select', label: 'Resolution', initial: 'medium',
      options: Object.keys(quality).map(value => ({ value, label: value })),
    },
    windSpeed: { type: 'range', label: 'Wind speed', min: 0, max: 50, step: 0.1, initial: 8, unit: ' m/s' },
    windDirection: { type: 'range', label: 'Wind direction', min: 0, max: 360, step: 1, initial: 300, unit: '°' },
    rain: { type: 'range', label: 'Rain', min: 0, max: 1, step: 0.01, initial: 0 },
    wash: { type: 'range', label: 'Rotor wash', min: 0, max: 1, step: 0.01, initial: 0 },
    washX: offset('Wash X'),
    washZ: offset('Wash Z'),
    sunElevation: { type: 'range', label: 'Sun elevation', min: -90, max: 90, step: 0.1, initial: 35, unit: '°' },
    sunAzimuth: { type: 'range', label: 'Sun azimuth', min: 0, max: 360, step: 0.1, initial: 120, unit: '°' },
    sunIntensity: { type: 'range', label: 'Sun intensity', min: 0, max: 1000, step: 1, initial: 180 },
    sunColor: { type: 'color', label: 'Sunlight', initial: '#fff4e4' },
    fogColor: { type: 'color', label: 'Sky light', initial: '#b9c2d4' },
  },
} satisfies Definition;

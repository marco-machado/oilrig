import type { Definition } from '@oilrig/model-api';

const amount = (label: string, initial = 0) => ({
  type: 'range' as const, label, initial, min: 0, max: 1, step: 0.01,
});
const meters = (label: string, initial = 0, min = -1000) => ({
  type: 'range' as const, label, initial, min, max: 1000, step: 0.1, unit: ' m',
});
const rain = {
  rain: amount('Rain', 0.7),
  drops: { type: 'range' as const, label: 'Drops', min: 100, max: 32000, step: 100, initial: 12000 },
  night: amount('Night lights'),
  lightning: amount('Lightning'),
  fogColor: { type: 'color' as const, label: 'Sky light', initial: '#b9c2d4' },
  surfaceY: meters('Surface height'),
  coverX: meters('Roof X'),
  coverZ: meters('Roof Z'),
  coverY: meters('Roof height', 3),
  coverWidth: meters('Roof width', 0, 0),
  coverDepth: meters('Roof depth', 0, 0),
};
const wind = {
  windSpeed: { type: 'range' as const, label: 'Wind speed', min: 0, max: 50, step: 0.1, initial: 5, unit: ' m/s' },
  windDirection: { type: 'range' as const, label: 'Wind direction', min: 0, max: 360, step: 1, initial: 90, unit: '°' },
};
const surface = {
  surfaceWidth: meters('Splash surface width', 40, 0),
  surfaceDepth: meters('Splash surface depth', 40, 0),
};
const spray = {
  sprayStrength: amount('Rotor wash', 0.75),
  sprayX: meters('Spray X'),
  sprayY: meters('Spray height'),
  sprayZ: meters('Spray Z'),
  sprayLight: { type: 'color' as const, label: 'Spray light', initial: '#ffffff' },
};

const version = '0.1.0';
export const streaks = { id: 'rain-streaks', version, parameters: { ...rain, ...wind } } satisfies Definition;
export const splashes = { id: 'rain-splashes', version, parameters: { ...rain, ...surface } } satisfies Definition;
export const rotor = { id: 'rotor-spray', version, parameters: spray } satisfies Definition;
export const definition = {
  id: 'particle-effects', version,
  parameters: { ...rain, ...wind, ...surface, ...spray },
} satisfies Definition;

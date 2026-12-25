import type { Definition } from '@oilrig/model-api';

const angle = (label: string, initial: number, elevation = false) => ({
  type: 'range' as const, label, min: elevation ? -90 : 0, max: elevation ? 90 : 360, step: 0.1, initial, unit: '°',
});
const fraction = (label: string, initial = 0) => ({
  type: 'range' as const, label, min: 0, max: 1, step: 0.01, initial,
});

export const definition = {
  id: 'sky', version: '0.1.0',
  parameters: {
    sunAzimuth: angle('Sun azimuth', 120),
    sunElevation: angle('Sun elevation', 35, true),
    moonAzimuth: angle('Moon azimuth', 300),
    moonElevation: angle('Moon elevation', -35, true),
    starRotation: angle('Star rotation', 0),
    cloudCover: fraction('Cloud coverage', 0.3),
    cloudDensity: fraction('Cloud density', 0.4),
    windSpeed: { type: 'range', label: 'Wind speed', min: 0, max: 50, step: 0.1, initial: 5, unit: ' m/s' },
    windDirection: angle('Wind direction', 90),
    haze: fraction('Haze'),
    storm: fraction('Storm'),
    lightning: { type: 'range', label: 'Lightning', min: 0, max: 0.02, step: 0.001, initial: 0 },
  },
} satisfies Definition;

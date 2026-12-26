import { readStored } from '../storage.ts';

export type QualityName = 'low' | 'medium' | 'high' | 'ultra';

export interface Quality {
  name: QualityName;
  pixelRatio: number;
  maxPixelRatio: number;
  shadowMapSize: number;
  shadowDistance: number;
  ao: boolean;
  aoScale: number;
  bloom: boolean;
  traa: boolean;
  ssr: boolean;
  /** Layers of noise in the clouds. */
  cloudLayers: number;
  rainDrops: number;
  grassDensity: number;
}

export const QUALITY: Record<QualityName, Quality> = {
  low: {
    name: 'low',
    pixelRatio: 0.75,
    maxPixelRatio: 2,
    shadowMapSize: 1024,
    shadowDistance: 90,
    ao: false,
    aoScale: 0.5,
    bloom: false,
    traa: true,
    ssr: false,
    cloudLayers: 4,
    rainDrops: 6000,
    grassDensity: 120,
  },
  medium: {
    name: 'medium',
    pixelRatio: 1,
    maxPixelRatio: 1.5,
    shadowMapSize: 2048,
    shadowDistance: 140,
    ao: true,
    aoScale: 0.5,
    bloom: true,
    traa: true,
    ssr: false,
    cloudLayers: 4,
    rainDrops: 12000,
    grassDensity: 220,
  },
  high: {
    name: 'high',
    pixelRatio: 1,
    maxPixelRatio: 2,
    shadowMapSize: 2048,
    shadowDistance: 180,
    ao: true,
    aoScale: 0.5,
    bloom: true,
    traa: true,
    ssr: false,
    cloudLayers: 5,
    rainDrops: 20000,
    grassDensity: 340,
  },
  ultra: {
    name: 'ultra',
    pixelRatio: 1.5,
    maxPixelRatio: 2,
    shadowMapSize: 4096,
    shadowDistance: 220,
    ao: true,
    aoScale: 1,
    bloom: true,
    traa: true,
    ssr: true,
    cloudLayers: 5,
    rainDrops: 32000,
    grassDensity: 480,
  },
};

const KEY = 'oilrig.quality';

export function loadQualityName(): QualityName {
  try {
    const v = readStored(KEY);
    if (v && v in QUALITY) return v as QualityName;
  } catch {
    // storage unavailable
  }
  return defaultQualityName();
}

/**
 * The preset of a first visit: High, or Low on a phone or tablet (main pointer a finger),
 * whose GPU and memory are a fraction of a desktop's. The Settings sheet changes it as usual.
 */
export function defaultQualityName(): QualityName {
  return isPhone() ? 'low' : 'high';
}

/** A phone or tablet: a touch screen whose main pointer is a finger. */
export function isPhone(): boolean {
  return typeof matchMedia === 'function' && navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse)').matches;
}

export function saveQualityName(q: QualityName) {
  try {
    localStorage.setItem(KEY, q);
  } catch {
    // storage unavailable
  }
}

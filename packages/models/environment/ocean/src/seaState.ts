// The same two spectra drive the ocean simulation and the weather report.
export const GRAVITY = 9.81;
export const DEPTH = 500;
/** Seconds for every wave to complete a whole number of cycles. */
export const SEA_PERIOD = 1200;

export interface SeaParams {
  windSpeed: number;
  /** Direction the wind blows toward, degrees clockwise from north. */
  windDirection: number;
  fetch: number;
  scale: number;
  spreadBlend: number;
  swell: number;
  peakEnhancement: number;
  shortWavesFade: number;
  tailFalloff: number;
  tailFloor: number;
}

export const SWELL: SeaParams = {
  windSpeed: 12,
  windDirection: 320,
  fetch: 400_000,
  scale: 0.1,
  spreadBlend: 0.97,
  swell: 0.88,
  peakEnhancement: 4.5,
  shortWavesFade: 2.5,
  tailFalloff: 1.7,
  tailFloor: 0.15,
};

export const LOCAL_DEFAULTS: Omit<SeaParams, 'windSpeed' | 'windDirection'> = {
  fetch: 60_000,
  scale: 1,
  spreadBlend: 0.78,
  swell: 0.4,
  peakEnhancement: 3.3,
  shortWavesFade: 0.03,
  tailFalloff: 0,
  tailFloor: 0.45,
};

export function swellScale(windSpeed: number) {
  return Math.pow(Math.min(Math.max(windSpeed / 10.5, 0.35), 1.7), 0.7);
}

/** World convention: our +x east, -z north. Spectrum angle is atan2(kz, kx). */
function windAngle(directionDeg: number) {
  const d = (directionDeg * Math.PI) / 180;
  return Math.atan2(-Math.cos(d), Math.sin(d));
}

export function spectrumParams(d: SeaParams, scaleMul = 1) {
  const ws = Math.max(d.windSpeed, 1.5);
  return {
    scale: d.scale * scaleMul,
    angle: windAngle(d.windDirection),
    spreadBlend: d.spreadBlend,
    swell: Math.min(Math.max(d.swell, 0.01), 1),
    alpha: 0.076 * Math.pow((GRAVITY * d.fetch) / (ws * ws), -0.22),
    peakOmega: 22 * Math.pow((ws * d.fetch) / (GRAVITY * GRAVITY), -0.33),
    gamma: d.peakEnhancement,
    shortWavesFade: d.shortWavesFade,
    tailFalloff: d.tailFalloff,
    tailFloor: d.tailFloor,
  };
}

/** Integral of JONSWAP times the short-wave fade in spectrum.ts. The directional spread integrates to one. */
export function waveVariance(p: ReturnType<typeof spectrumParams>) {
  const step = 0.002;
  const depthFactor = Math.sqrt(DEPTH / GRAVITY);
  const scale = p.scale * p.alpha * GRAVITY ** 2;
  const logGamma = Math.log(p.gamma);
  let sum = 0;
  for (let omega = 0.2; omega <= 25; omega += step) {
    const omega2 = omega ** 2;
    const k = omega2 / GRAVITY;
    const omegaH = omega * depthFactor;
    const tma = omegaH < 1 ? 0.5 * omegaH ** 2 : omegaH < 2 ? 1 - 0.5 * (2 - omegaH) ** 2 : 1;
    const sigma = omega < p.peakOmega ? 0.07 : 0.09;
    const delta = (omega - p.peakOmega) / (sigma * p.peakOmega);
    const r = Math.exp(-0.5 * delta ** 2);
    const ratio = p.peakOmega / omega;
    const tail = Math.max(Math.min(ratio, 1), p.tailFloor) ** p.tailFalloff;
    const ratio2 = ratio ** 2;
    const peak = Math.exp(-1.25 * ratio2 * ratio2 + logGamma * r);
    const jonswap = scale * tma * peak * tail / (omega2 * omega2 * omega);
    sum += jonswap * Math.exp(-((p.shortWavesFade * k) ** 2));
  }
  return sum * step;
}

// Only the swell's scale varies with the wind, so integrate it once for the whole table.
const windStep = 0.5;
const swellVariance = waveVariance(spectrumParams(SWELL));
const heights = Array.from({ length: 50 / windStep + 1 }, (_, i) => {
  const windSpeed = i * windStep;
  const local = spectrumParams({ ...LOCAL_DEFAULTS, windSpeed, windDirection: 0 });
  const m0 = waveVariance(local) + swellVariance * swellScale(windSpeed);
  return 4 * Math.sqrt(m0);
});

/** Significant wave height in metres for a wind speed in m/s. */
export function seaHeight(windSpeed: number) {
  const index = Math.max(0, Math.min(windSpeed / windStep, heights.length - 1));
  const i = Math.floor(index);
  const j = Math.ceil(index);
  return heights[i] + (heights[j] - heights[i]) * (index - i);
}

/** Highest view direction (unit y) hidden by the sea, or -2 if a crest could reach the camera. */
export function coversBelow(height: number, windSpeed: number, radius: number) {
  // Significant height is four standard deviations. Allow 10% for the fixed waves to differ from the average.
  const sigma = 1.1 * seaHeight(windSpeed) / 4;
  if (height <= 5 * sigma) return -2;
  // Allow for a deeper trough somewhere along the rim, sideways wave motion and the grid snapping to the camera.
  const drop = height + 6.5 * sigma;
  return -drop / Math.hypot(drop, radius * 0.95);
}

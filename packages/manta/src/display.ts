import { CanvasTexture, DoubleSide, MeshPhysicalNodeMaterial, SRGBColorSpace } from 'three/webgpu';
import { float, texture } from 'three/tsl';
import type { Lighting } from './finishes.ts';
import { dimensions } from './definition.ts';

export interface Telemetry {
  rotorRpm: number;
  altitude: number;
  agl: number | null;
  speed: number;
  climb: number;
  heading: number;
  pitch: number;
  roll: number;
  occupied: boolean;
  mode?: string;
}

export const MONO = '"JetBrains Mono Variable", ui-monospace, Menlo, monospace';

/** An attitude indicator: a round window on the horizon, with the aircraft's wings across it. */
export function attitude(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number, pitch: number, roll: number) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(cx, cy);
  ctx.rotate(roll);
  ctx.translate(0, pitch * radius * 1.8);
  const sky = ctx.createLinearGradient(0, -radius, 0, 0);
  sky.addColorStop(0, '#3581a0');
  sky.addColorStop(1, '#81c8dd');
  ctx.fillStyle = sky;
  ctx.fillRect(-3 * radius, -4 * radius, 6 * radius, 4 * radius);
  ctx.fillStyle = '#615347';
  ctx.fillRect(-3 * radius, 0, 6 * radius, 4 * radius);
  ctx.fillStyle = '#e4ece5';
  ctx.fillRect(-2 * radius, -1, 4 * radius, 2);
  for (const tick of [-2, -1, 1, 2]) {
    const width = Math.abs(tick) === 2 ? 26 : 13;
    ctx.fillRect(-width / 2, tick * 15, width, 1.7);
  }
  ctx.restore();
  ctx.strokeStyle = '#d4b461';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(cx - 32, cy);
  ctx.lineTo(cx - 10, cy);
  ctx.lineTo(cx, cy + 6);
  ctx.lineTo(cx + 10, cy);
  ctx.lineTo(cx + 32, cy);
  ctx.stroke();
}

/**
 * The pilot's flight display: a canvas drawn from the pose, shown through `material`. Laid out
 * for a glass three times as wide as it is high (the Manta's), on a 768 x 256 grid: the
 * attitude on the left, then two rows of three, the mode over the rotors' speed and five
 * readings. `bar` is where the rotors' speed is drawn, for whoever reads the canvas.
 */
export function flightDisplay(faceAspect: number, U: Lighting) {
  const W = 768, H = 256;
  const canvas = document.createElement('canvas');
  canvas.height = H;
  canvas.width = Math.round(H * faceAspect);
  const ctx = canvas.getContext('2d')!;
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 8;
  const material = new MeshPhysicalNodeMaterial({
    name: 'Flight display glass', color: 0x05080a, roughness: 0.42, metalness: 0.015, specularIntensity: 0.24,
    clearcoat: 0.06, clearcoatRoughness: 0.40, side: DoubleSide,
  });
  material.emissiveNode = texture(map).rgb.mul(float(0.92).div(U.exposure.clamp(0.07, 3)));
  let previous = '';
  let elapsed = 0;
  // A late font load only dirties the panel once. A parked aircraft never uploads it every frame.
  void document.fonts.ready.then(() => { previous = ''; });

  const labels = ['ALT', 'AGL', 'SPD', 'V/S', 'HDG'];
  const units = ['m', 'm', 'km/h', 'm/s', '°'];
  /** Where each reading goes: the mode has the first cell of the grid, the readings the other five. */
  const cell = (i: number) => ({ x: 214 + ((i + 1) % 3) * 168, y: i < 2 ? 30 : 136 });
  const bar = { x: cell(-1).x, y: cell(-1).y + 50, width: 84, height: 7 };

  function update(dt: number, pose: Telemetry) {
    const rotor = Math.round(Math.max(0, pose.rotorRpm) / (dimensions.rotorHz * 60) * 100);
    const power = pose.occupied || rotor > 2;
    if (!power) {
      if (previous !== 'off') {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        map.needsUpdate = true;
        previous = 'off';
      }
      return;
    }
    // Sample moving instruments at 15 Hz. Boarding and font changes draw immediately.
    elapsed += dt;
    if (dt > 0 && previous && previous !== 'off' && elapsed < 1 / 15) return;
    elapsed = 0;
    const { altitude, agl, speed, climb, heading, pitch, roll } = pose;
    const state = pose.mode ?? (rotor < 3 ? 'PARKED' : agl !== null && agl < 0.2 ? 'RUN UP' : 'FLIGHT');
    const values = [String(Math.round(altitude)), agl === null ? '—' : Math.max(0, agl).toFixed(1),
      String(Math.round(speed * 3.6)), (climb >= 0 ? '+' : '') + climb.toFixed(1),
      String((Math.round(heading) % 360 + 360) % 360).padStart(3, '0')];
    const key = [state, rotor, pitch.toFixed(2), roll.toFixed(2), ...values].join('/');
    if (key === previous) return;
    previous = key;
    ctx.setTransform(canvas.width / W, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    attitude(ctx, 122, 128, 66, pitch, roll);
    ctx.textBaseline = 'alphabetic';
    // The mode, and the rotors' speed under it.
    const first = cell(-1);
    ctx.fillStyle = '#e0ebe8';
    ctx.font = '500 27px ' + MONO;
    ctx.letterSpacing = '3px';
    ctx.fillText(state, first.x, first.y + 28);
    ctx.letterSpacing = '0px';
    ctx.fillStyle = '#435458';
    ctx.fillRect(bar.x, bar.y, bar.width, bar.height);
    ctx.fillStyle = '#84e5ed';
    ctx.fillRect(bar.x, bar.y, 8 + (bar.width - 8) * Math.min(1, rotor / 100), bar.height);
    ctx.fillStyle = '#b4c9cd';
    ctx.font = '500 19px ' + MONO;
    ctx.fillText('RPM', first.x + 94, first.y + 61);
    ctx.fillStyle = '#33464c';
    ctx.fillRect(first.x - 14, 125, 3 * 168 - 8, 2);
    for (let i = 0; i < labels.length; i++) {
      const { x, y } = cell(i);
      if ((i + 1) % 3) ctx.fillRect(x - 14, y + 4, 2, 80);
    }
    for (let i = 0; i < labels.length; i++) {
      const { x, y } = cell(i);
      ctx.fillStyle = '#7de3ed';
      ctx.font = '500 24px ' + MONO;
      ctx.letterSpacing = '3px';
      ctx.fillText(labels[i], x, y + 24);
      ctx.letterSpacing = '0px';
      ctx.fillStyle = '#f2f3e9';
      ctx.font = '400 46px ' + MONO;
      ctx.fillText(values[i], x - 2, y + 76);
      const width = ctx.measureText(values[i]).width;
      ctx.fillStyle = '#c5d2d2';
      ctx.font = '400 20px ' + MONO;
      ctx.fillText(units[i], x + 3 + width, i === 4 ? y + 52 : y + 75);
    }
    map.needsUpdate = true;
  }
  return { material, update, bar };
}

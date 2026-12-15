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

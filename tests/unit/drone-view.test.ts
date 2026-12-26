import { describe, expect, it } from 'vitest';
import type { DronePose, Vec3 } from '@oilrig/shared';
import { CameraLag } from '../../apps/client/src/game/chaseCamera.ts';
import { blendPose, sprayStrength, swayPose } from '../../apps/client/src/world/drone.ts';

// What a browser adds to the drone's pose before it draws it: the hover's unrest, the frames
// between two steps of the flight model, and the camera that follows it from behind.

describe('the drone as a browser shows it', () => {
  const hovering = { visible: true, position: [80, 60, 0] as Vec3, velocity: [0, 0, 0] as Vec3, yaw: 0, pitch: 0, roll: 0, rotor: 1, altitude: 60 };

  it.each([
    [0.85, 0, 0, 0.2],
    [0.85, 0, 0.5, 0.6],
    [0.85, 0, 1, 1],
    [0.85, 6, 1, 0.5],
    [0.65, 0, 1, 0.25],
    [0.45, 0, 1, 0],
    [0.85, 12, 1, 0],
  ])('raises spray at rotor %f, height %i m and deck wetness %f', (rotor, height, wetness, strength) => {
    expect(sprayStrength(rotor, height, wetness)).toBeCloseTo(strength, 10);
  });

  it('hovers a little unsteadily in still air, is knocked about in a storm, and stands still on its skids', () => {
    /** The farthest the shown drone gets from its place (m) and the most it tilts (rad), over two minutes. */
    const unrest = (wind: number) => {
      let off = 0;
      let tilt = 0;
      for (let t = 0; t < 120; t += 0.05) {
        const p = swayPose(hovering, t, wind);
        off = Math.max(off, Math.hypot(p.position[0] - 80, p.position[1] - 60, p.position[2]));
        tilt = Math.max(tilt, Math.abs(p.pitch), Math.abs(p.roll));
      }
      return { off, tilt };
    };
    const calm = unrest(0);
    const storm = unrest(17);
    expect(calm.off).toBeGreaterThan(0.02);
    expect(calm.off).toBeLessThan(0.08);
    expect(calm.tilt).toBeLessThan(0.015);
    expect(storm.off).toBeGreaterThan(calm.off * 2.5);
    expect(storm.tilt).toBeGreaterThan(calm.tilt * 2.5);
    expect(storm.off).toBeLessThan(0.5); // still a machine holding its place
    expect(swayPose({ ...hovering, grounded: true }, 3, 17)).toEqual({ ...hovering, grounded: true });
  });

  it('is drawn between two steps of the flight model, turning the short way round', () => {
    const a = { ...hovering, yaw: Math.PI - 0.1, pitch: 0.1 };
    const b = { ...hovering, position: [80.25, 60, 0] as Vec3, velocity: [30, 0, 0] as Vec3, yaw: -Math.PI + 0.1, pitch: 0.2, grounded: false };
    const mid = blendPose(a, b, 0.5);
    expect(mid.position[0]).toBeCloseTo(80.125, 6);
    expect(Math.abs(Math.cos(mid.yaw) + 1)).toBeLessThan(1e-9); // through south, not back round by north
    expect(mid.pitch).toBeCloseTo(0.15, 6);
    expect(mid.velocity).toEqual([30, 0, 0]);
    expect(mid.grounded).toBe(false);
    expect(blendPose(a, b, 1).position).toEqual(b.position);
  });

  it('interpolates each fan and lowers the cabin without moving the skid contact pose', () => {
    const a: DronePose = { ...hovering, motorRpm: [1500, 1700, 1700, 1500], skidCompression: 0 };
    const b: DronePose = { ...hovering, motorRpm: [1400, 1400, 1400, 1400], skidCompression: 0.04 };
    const mid = blendPose(a, b, 0.5);
    expect(mid.motorRpm).toEqual([1450, 1550, 1550, 1450]);
    expect(mid.skidCompression).toBeCloseTo(0.02);
    expect(swayPose({ ...mid, grounded: true }, 2).position[1]).toBeCloseTo(59.98);
    expect(mid.position[1]).toBe(60);
  });

  it('seen from behind, it draws ahead of the camera as it speeds up and the camera catches up at a steady speed', () => {
    const trail = new CameraLag();
    const dt = 1 / 60;
    let v = 0;
    let behind = trail.update([0, 0, 0], dt);
    for (let t = 0; t < 3; t += dt) behind = trail.update([(v += 6 * dt), 0, 0], dt);
    expect(behind.x).toBeLessThan(-1);
    expect(behind.x).toBeGreaterThan(-1.5);
    expect(Math.abs(behind.z) + Math.abs(behind.y)).toBeLessThan(1e-9);
    for (let t = 0; t < 4; t += dt) behind = trail.update([v, 0, 0], dt);
    expect(Math.abs(behind.x)).toBeLessThan(0.02);
  });
});

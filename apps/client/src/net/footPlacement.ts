import { MathUtils, Quaternion, Vector3, type Bone, type Group, type Skeleton } from 'three/webgpu';
import type { Gait } from '../player/gait.ts';

const up = new Vector3(0, 1, 0);
const { clamp, smoothstep, lerp } = MathUtils;

function angleDelta(a: number, b: number) {
  return Math.atan2(Math.sin(a - b), Math.cos(a - b));
}

/** The mixer owns the base pose. Save and restore only the joints we correct,
 * including on frames where Three reuses the previous animation sample. */
export function createFootPlacement(root: Group, skeleton: Skeleton) {
  const bone = (name: string) => skeleton.getBoneByName('mixamorig' + name)!;
  const hips = bone('Hips');
  const animatedHips = hips.position.clone();
  const legs = ['Left', 'Right'].map(side => {
    const thigh = bone(side + 'UpLeg');
    const shin = bone(side + 'Leg');
    const foot = bone(side + 'Foot');
    const hip = thigh.getWorldPosition(new Vector3());
    const knee = shin.getWorldPosition(new Vector3());
    const rest = foot.getWorldPosition(new Vector3());
    return {
      thigh, shin, foot, rest, hip, knee,
      upper: hip.distanceTo(knee), lower: knee.distanceTo(rest),
      neutral: foot.getWorldQuaternion(new Quaternion()),
      target: new Vector3(), rotation: new Quaternion(),
      animated: [thigh, shin, foot].map(joint => ({ joint, q: joint.quaternion.clone() })),
      yaw: 0, lift: 0,
    };
  });
  let applied = false;
  function restore() {
    if (!applied) return;
    hips.position.copy(animatedHips);
    for (const leg of legs) {
      for (const { joint, q } of leg.animated) joint.quaternion.copy(q);
    }
    applied = false;
  }

  // Let the neck and waist take small turns. On a larger turn, swing the
  // leading foot first, then bring the supporting foot around to join it.
  type Leg = typeof legs[number];
  let pivot: Leg | undefined;
  let from = 0, arc = 0, elapsed = 0;
  let pivoting = false;
  function heading(gait: Gait, dt: number, reset: boolean) {
    const view = root.rotation.y;
    if (reset || gait.motion !== 'idle' || gait.airTime || gait.stairWeight || Math.abs(gait.strideYaw) > 0.01) {
      for (const leg of legs) {
        leg.yaw = view + gait.strideYaw;
        leg.lift = 0;
      }
      pivoting = false;
      pivot = undefined;
      return gait.strideYaw;
    }
    const [left, right] = legs;
    if (!pivot) {
      const dl = angleDelta(view, left.yaw), dr = angleDelta(view, right.yaw);
      const apart = Math.abs(angleDelta(left.yaw, right.yaw));
      if (Math.max(Math.abs(dl), Math.abs(dr)) > 0.52 || apart > 0.001) {
        if (apart > 0.001) pivot = Math.abs(dl) > Math.abs(dr) ? left : right;
        else pivot = dl > 0 ? left : right;
        from = pivot.yaw;
        arc = clamp(angleDelta(view, from), -1.4, 1.4);
        elapsed = 0;
      }
    }
    if (pivot) {
      elapsed += dt;
      const t = Math.min(1, elapsed / 0.14);
      pivot.yaw = from + arc * smoothstep(t, 0, 1);
      pivot.lift = Math.sin(Math.PI * t) * 0.08;
      if (t === 1) pivot = undefined;
    }
    pivoting = !!pivot || Math.abs(angleDelta(left.yaw, right.yaw)) > 0.001;
    return angleDelta(left.yaw + angleDelta(right.yaw, left.yaw) / 2, view);
  }

  const axis = new Vector3(), pole = new Vector3(), point = new Vector3(), origin = new Vector3();
  const q = new Quaternion(), delta = new Quaternion();
  function aim(joint: Bone, end: Bone, target: Vector3) {
    joint.getWorldPosition(point);
    const current = end.getWorldPosition(axis).sub(point).normalize();
    const goal = pole.subVectors(target, point).normalize();
    delta.setFromUnitVectors(current, goal);
    joint.getWorldQuaternion(q);
    delta.multiply(q).premultiply(q.invert());
    joint.quaternion.multiply(delta);
  }

  // Solve the triangle from hip to ankle, with the knee pointing forwards.
  function solve(leg: Leg, yaw: number) {
    const { thigh, shin, foot, target, hip, knee, upper, lower } = leg;
    thigh.getWorldPosition(hip);
    axis.subVectors(target, hip);
    const length = clamp(axis.length(), 0.001, upper + lower);
    axis.normalize();
    pole.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    pole.addScaledVector(axis, -pole.dot(axis)).normalize();
    const along = (length * length + upper * upper - lower * lower) / (2 * length);
    const bend = Math.sqrt(Math.max(0, upper * upper - along * along));
    knee.copy(hip).addScaledVector(axis, along).addScaledVector(pole, bend);
    aim(thigh, shin, knee);
    aim(shin, foot, target);
    foot.quaternion.copy(shin.getWorldQuaternion(q).invert().multiply(leg.rotation));
  }

  let stairMotion = 0;
  function placeOnStair(leg: Leg, i: number, gait: Gait, yaw: number) {
    const stair = gait.stair!;
    const { lower, support, upper, left, progress: t } = gait.stairStep;
    const swing = (i === 0) !== left;
    const facing = -Math.sin(yaw) * stair.ux - Math.cos(yaw) * stair.uz;
    const side = i === 0 ? -0.115 : 0.115;
    // Keep the shoes separated even when standing across a flight.
    const cross = Math.cos(yaw) * stair.ux - Math.sin(yaw) * stair.uz;
    let x = support + 0.5 + side * cross / stair.going;
    let y = clamp(support + 1, 0, stair.risers) * stair.rise;
    if (swing) {
      // Lift before crossing the riser. Descending retraces the same arc.
      const y0 = clamp(lower + 1, 0, stair.risers);
      const y1 = clamp(upper + 1, 0, stair.risers);
      const lift = lerp(y0, y1, smoothstep(t, 0, 0.8)) * stair.rise + 0.105 * Math.sin(Math.PI * t);
      x += stairMotion * (lerp(lower, upper, smoothstep(t, 0.16, 0.96)) - support);
      y = lerp(y, lift, stairMotion);
    }
    // On an interrupted step the toe can reach the next riser before the
    // normal swing does. Lift it progressively as the leading edge approaches.
    const edge = x + Math.abs(facing) * 0.25;
    const level = Math.floor(edge);
    const clearance = level + 1 + smoothstep(edge - level, 0.79, 1);
    y = Math.max(y, clamp(clearance, 0, stair.risers) * stair.rise);
    const along = (x - gait.tread) * stair.going - 0.07 * facing;
    const lateral = side * facing;
    point.set(
      origin.x + stair.ux * along - stair.uz * lateral,
      stair.bottom[1] + y + leg.rest.y,
      origin.z + stair.uz * along + stair.ux * lateral,
    );
    leg.target.lerp(point, gait.stairWeight);
    leg.rotation.slerp(q.setFromAxisAngle(up, yaw).multiply(leg.neutral), gait.stairWeight);
  }

  function apply(gait: Gait, turn: number, dt: number) {
    const weight = gait.stairWeight;
    const stair = weight > 0;
    const yaw = root.rotation.y + turn;
    const compression = gait.compression;
    if (!stair) stairMotion = 0;
    if (gait.airTime || (!stair && !pivoting && !compression)) return;
    applied = true;
    animatedHips.copy(hips.position);
    root.getWorldPosition(origin);
    let lowerBy = compression * 0.14 + weight * 0.085;
    if (stair) {
      const moving = gait.motion === 'idle' ? 0 : 1;
      stairMotion += (moving - stairMotion) * (dt === 0 ? 1 : 1 - Math.exp(-dt * 18));
    }
    for (const [i, leg] of legs.entries()) {
      for (const { joint, q } of leg.animated) q.copy(joint.quaternion);
      leg.foot.getWorldPosition(leg.target);
      leg.foot.getWorldQuaternion(leg.rotation);
      if (pivoting) {
        leg.target.copy(leg.rest).applyAxisAngle(up, leg.yaw).add(origin);
        leg.target.y += leg.lift;
        leg.rotation.setFromAxisAngle(up, leg.yaw).multiply(leg.neutral);
      }
      if (stair) placeOnStair(leg, i, gait, yaw);
      // Keep the longer leg within reach, even at the last instant of support.
      leg.thigh.getWorldPosition(leg.hip);
      const reach = leg.upper + leg.lower - 0.002;
      const dx = leg.hip.x - leg.target.x, dz = leg.hip.z - leg.target.z;
      const height = Math.sqrt(Math.max(0, reach * reach - dx * dx - dz * dz));
      lowerBy = Math.max(lowerBy, leg.hip.y - leg.target.y - height);
    }
    hips.position.y -= lowerBy / hips.parent!.getWorldScale(point).y;
    for (const leg of legs) solve(leg, yaw);
  }

  return { restore, heading, apply };
}

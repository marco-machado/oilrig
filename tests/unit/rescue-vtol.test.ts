import { describe, expect, it } from 'vitest';
import { createRescueVTOL } from '@marco.machado/rescue-vtol';

describe('Heavy Rescue VTOL', () => {
  it('rejects invalid fuselage lengths', () => {
    for (const length of [0, -1, NaN, Infinity]) {
      expect(() => createRescueVTOL({ length })).toThrow(RangeError);
    }
  });

  it('measures the airframe relative to a host placement group', () => {
    const { group, validate } = createRescueVTOL();
    const before = validate();
    const stand = group.clone(false);
    stand.position.set(42, 20, -6);
    stand.rotation.y = Math.PI / 4;
    stand.scale.setScalar(2);
    stand.add(group);
    stand.updateMatrixWorld();
    expect(validate()).toEqual(before);
  });

  it('reports the standing airframe bounds and recomputes ground contact after movement', () => {
    const { group, validate } = createRescueVTOL();
    const { dimensions, minY, isGrounded, nacelleCount, meshCount } = validate();
    expect(group.name).toBe('VTOL_Root');
    expect(nacelleCount).toBe(4);
    expect(dimensions.x).toBeCloseTo(8.16 + 3.12, 3);
    expect(dimensions.y).toBeCloseTo(3.54, 3);
    expect(dimensions.z).toBeCloseTo(12, 3);
    expect(Math.abs(minY)).toBeLessThan(0.002);
    expect(isGrounded).toBe(true);
    const half = createRescueVTOL({ length: 6 }).validate();
    expect(half.dimensions.distanceTo(dimensions.clone().multiplyScalar(0.5))).toBeLessThan(0.001);
    expect(half.isGrounded).toBe(true);
    const meshes = group.getObjectsByProperty('isMesh', true);
    expect(meshCount).toBe(meshes.length);
    expect(meshes.every(m => m.castShadow && m.receiveShadow)).toBe(true);
    group.traverse(node => {
      expect(node.name).not.toBe('');
      expect(node.scale.x).toBeGreaterThan(0);
    });

    group.position.y = 0.01;
    expect(validate().isGrounded).toBe(false);
    group.position.y = 0.003;
    expect(validate().isGrounded).toBe(true);
  });

  it('counter-rotates diagonal pairs and tilts all four ducts toward the nose', () => {
    const { group, update } = createRescueVTOL();
    const fans = ['FL', 'FR', 'RL', 'RR'].map(id => group.getObjectByName('Nacelle_' + id)!);
    const rotors = fans.map(fan => fan.getObjectByName('Rotor_Assembly')!);
    const parked = rotors.map(r => r.rotation.y);
    const spin = [-1, 1, 1, -1]; // clockwise is negative Y, looking down from above
    update(1 / 120); // 900 rpm for 1/120 s = 1/8 of a turn
    for (const [i, fan] of fans.entries()) {
      const centre = fan.getWorldPosition(fan.position.clone());
      expect(centre.x).toBeCloseTo((i % 2 ? 1 : -1) * (i < 2 ? 4.08 : 2.88));
      expect(centre.y).toBeCloseTo(i < 2 ? 2.75 : 3.05);
      expect(centre.z).toBeCloseTo(i < 2 ? -0.8 : 4.4);
      expect(rotors[i].children.filter(child => child.name.startsWith('Blade_'))).toHaveLength(4);
      expect(Math.sin(rotors[i].rotation.y - parked[i])).toBeCloseTo(spin[i] * Math.SQRT1_2, 6);
    }
    update(1 / 8, { rotorRpm: 60, nacelleTiltRad: Math.PI / 6 });
    for (const [i, fan] of fans.entries()) {
      expect(Math.sin(rotors[i].rotation.y - parked[i])).toBeCloseTo(spin[i], 6);
      expect(fan.up.clone().applyQuaternion(fan.quaternion).z).toBeCloseTo(-0.5, 6);
    }
    const stopped = rotors.map(r => r.rotation.y);
    update(0.1, { rotorRpm: 0 });
    expect(rotors.map(r => r.rotation.y)).toEqual(stopped);
    for (const fan of fans) expect(fan.rotation.x).toBeCloseTo(0);
  });
});

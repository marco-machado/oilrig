import { createRescueVTOL } from '@marco.machado/rescue-vtol';
import { MeshStandardMaterial, type Mesh } from 'three';
import type { Values } from '../parameters.ts';

export { createRescueVTOL };

export function rescue() {
  const aircraft = createRescueVTOL();
  const hull = aircraft.group.getObjectsByProperty('isMesh', true)
    .flatMap(part => [(part as Mesh).material].flat()).find(material => material.name === 'matHullOlive');
  return {
    ...aircraft,
    update(dt: number, values: Values) {
      aircraft.group.scale.setScalar(Number(values.length) / 12);
      if (hull instanceof MeshStandardMaterial) hull.color.set(String(values.color));
      aircraft.update(dt, { rotorRpm: Number(values.rotorRpm), nacelleTiltRad: Number(values.tilt) * Math.PI / 180 });
    },
  };
}

type XYZ = [number, number, number];
export const dimensions: {
  fans: { x: number; y: number; z: number; radius: number }[];
  fanRim: { width: number; height: number };
  blades: number; rotorHz: number;
  body: { nose: number; tail: number; halfWidth: number; roof: number; belly: number; floor: number };
  skids: { x: number; front: number; back: number };
  seats: XYZ[]; seatedEye: number; seatedHips: number; boardingPitch: number; clearRadius: number;
};
type Range = { type: 'range'; label: string; min: number; max: number; step: number; initial: number; unit: string };
export const definition: {
  id: 'rescue-vtol'; version: string;
  parameters: { length: Range; color: { type: 'color'; label: string; initial: string }; rotorRpm: Range; tilt: Range };
  parts: { id: string; kind: 'seat' | 'camera' | 'boarding' | 'landing' | 'attachment' | 'collider'; position: XYZ; size?: XYZ }[];
};

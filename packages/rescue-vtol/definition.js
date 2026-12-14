/** Drawing coordinates in metres at the 12 m reference length. */
export const dimensions = {
  fans: [{ x: 4.08, y: 2.75, z: -0.8, radius: 1.32 }, { x: 2.88, y: 3.05, z: 4.4, radius: 1.32 }],
  fanRim: { width: 0.24, height: 0.95 },
  blades: 4, rotorHz: 15,
  body: { nose: -6, tail: 6, halfWidth: 1.94, roof: 3.6, belly: 0.4, floor: 1.4 },
  skids: { x: 1.56, front: -3.84, back: 1.08 },
  seats: [[-0.53, 1.88, -3.5], [0.53, 1.88, -3.5]],
  seatedEye: 0.78, seatedHips: 0.87, boardingPitch: -0.08, clearRadius: 9,
};
export const definition = {
  id: 'rescue-vtol', version: '0.1.0',
  parameters: {
    length: { type: 'range', label: 'Fuselage length', min: 6, max: 18, step: 0.1, initial: 12, unit: ' m' },
    color: { type: 'color', label: 'Hull paint', initial: '#4b5338' },
    rotorRpm: { type: 'range', label: 'Rotor speed', min: 0, max: 900, step: 1, initial: 0, unit: ' rpm' },
    tilt: { type: 'range', label: 'Nacelle tilt', min: 0, max: 90, step: 1, initial: 0, unit: '°' },
  },
  parts: [
    ...dimensions.seats.map((position, i) => ({ id: i ? 'Passenger' : 'Pilot', kind: 'seat', position })),
    ...dimensions.seats.map(([x,y,z], i) => ({ id: i ? 'Passenger eye' : 'Pilot eye', kind: 'camera', position: [x,y + dimensions.seatedEye,-6.1] })),
    { id: 'Entry', kind: 'boarding', position: [-2.65, 0, -3.5] },
    { id: 'Nose gear', kind: 'landing', position: [0, 0, dimensions.skids.front] },
    ...[-1, 1].map(side => ({ id: side < 0 ? 'Left gear' : 'Right gear', kind: 'landing',
      position: [side * dimensions.skids.x, 0, dimensions.skids.back] })),
    { id: 'Hoist', kind: 'attachment', position: [1.65, 1.32, -1.25] },
    { id: 'Hull', kind: 'collider', position: [0, 2, 0], size: [3.88, 3.2, 12] },
  ],
};

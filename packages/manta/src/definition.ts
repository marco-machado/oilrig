export const dimensions = {
  /**
   * The fans on the right side, front then rear: hub centre and the radius the blades sweep.
   * The left side mirrors them in x. They stand at chest height, so nobody walks under them:
   * a parked drone is walked around.
   */
  fans: [
    { x: 3.0, y: 1.46, z: -1.3, radius: 1.325 },
    { x: 3.185, y: 1.46, z: 1.605, radius: 1.32 },
  ] as ReadonlyArray<{ readonly x: number; readonly y: number; readonly z: number; readonly radius: number }>,
  /** The ring round each fan: how far it stands out beyond the blades, and its height above and below their plane. */
  fanRim: { width: 0.112, height: 0.134 } as const,
  blades: 4,
  /** Revolutions per second the fans are drawn turning at, at hover rpm. */
  rotorHz: 4.14,
  /** Hull: nose and tail tips along z, widest half-width, roof and keel heights above the skids, the cabin floor. */
  body: { nose: -3.32, tail: 3.34, halfWidth: 1.18, roof: 2.22, belly: 0.4, floor: 0.611 } as const,
  /**
   * The two runners it stands on: how far each is from the centre line, and the ends (z) of the
   * flat patch it bears on. The hull reaches 1.6 m beyond them at each end and 0.4 m to each side.
   */
  skids: { x: 0.802, front: -1.7, back: 1.6 } as const,
  /** Nobody may stand this close to the pad centre while it lands: its fans reach 5 m out. */
  clearRadius: 7,
  /** Seats in the body frame (cushion top): the pilot on the left, the passenger on the right. */
  seats: [
    [-0.455, 0.97, -0.69],
    [0.455, 0.97, -0.69],
  ] as ReadonlyArray<readonly [number, number, number]>,
  /** Eye height above the seat cushion. */
  seatedEye: 0.78,
  /** Resting view pitch when boarding, in radians below the horizon. */
  boardingPitch: -0.08,
  /** Hips above the feet of a seated avatar (its root sits this far below the cushion). */
  seatedHips: 0.87,
} as const;

const range = (label: string, unit: string, min: number, max: number, initial = 0) =>
  ({ type: 'range' as const, label, unit, min, max, initial, step: 1 });

const { body, skids, seats, seatedEye, rotorHz } = dimensions;
const point = (x: number, y: number, z: number): [number, number, number] => [x, y, z];
export const definition = {
  id: 'manta', version: '0.1.0',
  parameters: {
    rotorRpm: range('Rotor speed', ' rpm', 0, Math.round(rotorHz * 60)),
    altitude: range('Altitude', ' m', 0, 10000, 20),
    agl: range('Height above ground', ' m', 0, 10000),
    speed: range('Airspeed', ' m/s', 0, 150),
    climb: range('Vertical speed', ' m/s', -30, 30),
    heading: range('Heading', '°', 0, 359),
    pitch: range('Pitch', '°', -90, 90),
    roll: range('Roll', '°', -180, 180),
    occupied: { type: 'toggle' as const, label: 'Cockpit power', initial: true },
  },
  parts: [
    ...seats.map(([x,y,z], i) => ({ id: i ? 'Passenger' : 'Pilot', kind: 'seat' as const, position: point(x,y,z) })),
    ...seats.map(([x,y,z], i) => ({ id: i ? 'Passenger eye' : 'Pilot eye', kind: 'camera' as const, position: point(x,y + seatedEye,z) })),
    ...[-1, 1].flatMap(side => [skids.front, skids.back].map(z => ({
      id: (side < 0 ? 'Left' : 'Right') + (z < 0 ? ' forward' : ' aft'), kind: 'landing' as const, position: point(side * skids.x, 0, z),
    }))),
    { id: 'Entry', kind: 'boarding', position: point(-1.8, 0, -2.887) },
    { id: 'Belly', kind: 'attachment', position: point(0, body.belly, 0) },
    { id: 'Hull', kind: 'collider', position: point(0, (body.roof + body.belly) / 2, (body.nose + body.tail) / 2),
      size: point(2 * body.halfWidth, body.roof - body.belly, body.tail - body.nose) },
  ] as const,
};

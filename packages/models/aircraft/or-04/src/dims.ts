/** OR-04 dimensions in metres. X points right, Y up from the skids and −Z forward. */
export const OR04 = {
  /** Duct (rotor) centres: (±armX, ductY, ±armZ). */
  armX: 3.7,
  armZ: 3.45,
  ductY: 3.15,
  ductRadius: 1.5,
  blades: 3,
  /** Propeller revolutions per second at hover rpm. */
  rotorHz: 19,
  /** Fuselage: nose and tail tips along z, widest half-width, roof and belly heights above the skids. */
  body: { nose: -2.85, tail: 2.55, halfWidth: 1.22, roof: 2.32, belly: 0.74, floor: 0.78 },
  /** Seats (cushion top): pilot front left, then front right, rear left, rear right. */
  seats: [
    [-0.56, 1.22, -0.62],
    [0.56, 1.22, -0.62],
    [-0.56, 1.22, 0.58],
    [0.56, 1.22, 0.58],
  ],
  /** Eye height above the seat cushion, and the pitch of the pilot's resting view (rad). */
  seatedEye: 0.78,
  boardingPitch: -0.08,
} as const;

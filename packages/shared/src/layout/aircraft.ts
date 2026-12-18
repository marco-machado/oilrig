import { Registry, preset, type Definition, type Part, type XYZ } from '@oilrig/model-api';
import { definition as manta, dimensions as pod } from '@oilrig/manta/definition';
import { definition as rescue, dimensions as vtol } from '@oilrig/rescue-vtol/definition';
import { MANTA_COMFORT_CONFIG as comfort } from '../sim/manta.ts';
import selected from './aircraft.json' with { type: 'json' };

/** Only reviewed airframes can participate in the simulation. No renderer imports here. */
export const fleet = new Registry<Definition>([manta, rescue]);

export function configureAircraft(input: unknown) {
  const { preset: config } = fleet.resolve(input);
  const heavy = config.model === rescue.id;
  const d = heavy ? vtol : pod;
  const scale = heavy ? Number(config.parameters.length) / 12 : 1;
  const scalePoint = ([x, y, z]: XYZ): XYZ => [x * scale, y * scale, z * scale];
  const points = (kind: Part['kind']) => config.parts.filter(p => p.kind === kind).map(p => scalePoint(p.position));
  const box = config.parts.find(p => p.kind === 'collider')!;
  const [width, height, length] = scalePoint(box.size!);
  const [cx, cy, cz] = scalePoint(box.position);
  const landing = points('landing');
  const boarding = points('boarding')[0];
  const halfHub = Math.min(...d.fans.map(f => f.x)) * scale;
  if (width / 2 >= halfHub || Math.abs(boarding[0]) <= width / 2 || boarding[1] !== 0 ||
      Math.hypot(boarding[0], boarding[2]) > (heavy ? Math.max(6, 7 * scale) : 6) ||
      cy + height / 2 <= d.body.floor * scale || Math.abs(cz) >= length / 2) {
    throw new Error('Hull or entry point is incompatible with the aircraft.');
  }
  // The flight solver assumes an upright landing plane and a hull centred across X.
  if (cx !== 0 || cy - height / 2 < 0 || landing.some(p => p[1] !== 0)) {
    throw new Error('Aircraft requires a centred hull above the floor and contact points at Y = 0.');
  }
  return {
    ...d, model: config.model, parameters: config.parameters, scale,
    parts: config.parts, signature: signature(config),
    body: { nose: cz - length / 2, tail: cz + length / 2, halfWidth: width / 2,
      belly: cy - height / 2, roof: cy + height / 2, floor: d.body.floor * scale },
    fans: d.fans.map(f => ({ x: f.x * scale, y: f.y * scale, z: f.z * scale, radius: f.radius * scale })),
    fanRim: { width: d.fanRim.width * scale, height: d.fanRim.height * scale },
    clearRadius: d.clearRadius * scale,
    seats: points('seat'), cameras: points('camera'), landing,
    boarding, attachments: points('attachment'),
    boardReach: heavy ? Math.max(6, 7 * scale) : 6,
    maxSpeed: heavy ? 24 : comfort.maxSpeedFwd, maxClimb: heavy ? 5 : comfort.maxClimbRate,
    maxDescent: heavy ? 4 : -comfort.maxDescentRate, maxYawRate: heavy ? 1.1 : comfort.maxYawRate,
  };
}

// Compatibility identifier for the hello message, never a security credential.
function signature(config: unknown) {
  let hash = 2166136261;
  for (const char of JSON.stringify(config)) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return (hash >>> 0).toString(16);
}

// Clients in a shared world always use the deployment preset. An offline session
// can preview a different aircraft without writing a new preset or restarting Vite.
function selection() {
  const location = (globalThis as { location?: { search: string } }).location;
  if (location) {
    const query = new URLSearchParams(location.search);
    const id = query.get('aircraft');
    if (query.has('offline') && (id === manta.id || id === rescue.id)) return preset(fleet.get(id));
  }
  return selected;
}
export const activeAircraft = configureAircraft(selection());

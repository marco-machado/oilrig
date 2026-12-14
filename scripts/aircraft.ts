import { readFile, writeFile } from 'node:fs/promises';
import { preset } from '@marco.machado/model-api';
import { fleet, configureAircraft } from '@oilrig/shared/layout/aircraft.ts';

// This command is for the developer preparing a build. No running game accepts
// executable content or physical data from the local file picker.
const [source, option] = process.argv.slice(2);
if (!source || (option && option !== '--write')) {
  throw new Error('Usage: pnpm aircraft <manta | rescue-vtol | path.preset.json> [--write]');
}
const data = source.endsWith('.json')
  ? fleet.resolve(JSON.parse(await readFile(source, 'utf8'))).preset
  : preset(fleet.get(source));
const aircraft = configureAircraft(data);
console.log(aircraft.model, data.version, '·', aircraft.seats.length, 'seats ·', aircraft.landing.length, 'ground contacts');
if (option === '--write') {
  await writeFile(new URL('../packages/shared/src/layout/aircraft.json', import.meta.url), JSON.stringify(data, null, 2) + '\n');
  console.log('Saved the deployment preset. Rebuild the client and restart the server together.');
} else {
  console.log('Validated only. Pass --write to set the deployment preset.');
}

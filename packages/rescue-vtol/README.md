# @marco.machado/rescue-vtol

A procedural rescue aircraft for Three.js. Each call to `createRescueVTOL` builds a new group with four tilting fans, counter-rotating rotors and six wheels. Geometry and materials are generated locally. The host supplies Three.js, lighting, a camera and a render loop.

## Install

Copy the archive into your project and run

```sh
npm install three@0.187.0 ./marco.machado-rescue-vtol-0.1.0.tgz
```

TypeScript projects can install the matching declarations with `npm install -D @types/three@0.187.0`. The package includes its own types. For a project using an import map, you can also copy `createRescueVTOL.js` and `definition.js` together and map `three` to the same Three.js module your scene uses.

## Use in a scene

```js
import { createRescueVTOL } from '@marco.machado/rescue-vtol';

const aircraft = createRescueVTOL({ length: 12 });
scene.add(aircraft.group);

// Inside the host's frame loop, before rendering
aircraft.update(deltaSeconds, { rotorRpm: 900, nacelleTiltRad: Math.PI / 6 });
```

The model uses metres, with +Y up, the nose along −Z and the wheels on y = 0. Set `length` to a positive, finite fuselage length to scale the entire aircraft. The default is 12 m.

Pass the current controls on each update. Omitted values return to their defaults.

| Control | Default | Meaning |
| --- | --- | --- |
| `rotorRpm` | 900 | Revolutions per minute. Set to 0 to stop the rotors. |
| `nacelleTiltRad` | 0 | Radians from vertical. Positive values tilt thrust toward the nose. |

Call `aircraft.update(0, { nacelleTiltRad: Math.PI / 6 })` to set a 30° tilt without advancing the rotors. The model has no internal clock.

`aircraft.validate()` returns the current bounding dimensions as a Three.js `Vector3`, the lowest point (`minY`), ground contact within 5 mm (`isGrounded`), `nacelleCount` and `meshCount`. Measurements are relative to the group's parent. Put world placement on a parent group to check ground contact on a raised landing pad.

## Portable controls and data

Three.js is the only runtime peer. Import `definition` and `dimensions` from `@marco.machado/rescue-vtol/definition` for the ordered physical layout and field schemas without loading Three.js.

For an inspector, `createModel({ length: 12, tilt: 30, color: '#4b5338', rotorRpm: 0 })` returns an instance with a group and an update function that retains partial patches. Its tilt uses degrees. The 12 m reference drawing scales around ground level. Multiply reference contact and camera coordinates by `length / 12` once. The host supplies simulation, crew positions, cameras, lighting and controls.

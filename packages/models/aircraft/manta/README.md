# @oilrig/manta

A procedural two-seat aircraft for Three.js r187. This private workspace shares rendering helpers with other models through `@oilrig/geometry`. Use a browser with canvas support and `WebGPURenderer` from `three/webgpu` for node materials. The host owns the scene, lighting, placement and clock.

```ts
import { createManta } from '@oilrig/manta';

const manta = createManta();
scene.add(manta.group);
manta.update(deltaSeconds, {
  rotorRpm: 200, altitude: 150, agl: 125,
  speed: 22, climb: 2, heading: 270,
  pitch: 0.1, roll: 0, occupied: true,
});
```

Give the native factory full inputs every frame. Use metres, m/s, radians for pitch and roll, degrees for heading, and `null` for unavailable AGL. Optional inputs include mode, exposure, night blend and linear RGB ambient illumination. The model renders a canvas instrument panel, rotor blur and lamp materials. Add scene lights in your host. Local axes are +Y up and −Z forward with the skids at Y = 0.

For generic inspectors, `createModel(options)` retains flat parameter patches and uses degrees for pitch and roll. Import `definition` and `dimensions` from `@oilrig/manta/definition` for geometry and control metadata without importing Three.js. `setLayout(parts)` positions the chairs. The host places its cameras and colliders.

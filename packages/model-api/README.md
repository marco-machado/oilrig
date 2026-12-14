# @marco.machado/model-api

Portable data contracts for procedural Three.js models. The runtime has no dependency on a DOM, renderer or game. TypeScript applications using `Model<T>` need matching Three.js declarations.

```ts
import { Registry, preset, type Definition } from '@marco.machado/model-api';

const catalog = new Registry<Definition>();
catalog.register({
  id: 'wheel', version: '1.0.0',
  parameters: { rpm: { type: 'range', label: 'RPM', min: 0, max: 1000, step: 1, initial: 0 } },
});
const saved = preset(catalog.get('wheel'), { rpm: 300 });
const { definition, preset: restored } = catalog.resolve(JSON.parse(JSON.stringify(saved)));
```

A definition contains field schemas and optional ordered parts. Kinds are seat, camera, landing, boarding, attachment and collider. Positions and full box sizes use XYZ reference metres. Model IDs and versions must match exactly. Supply all declared parts in order or omit them to use defaults. `readPreset` rejects unknown control keys and invalid values. `parseValue` normalizes form or URL input.

A model returns `group` and optionally `update(dt, inputs)`, `setLayout(parts)` and `dispose()`. Each instance owns its local state. Its host owns world transforms, time in seconds, simulation and rendering. Pass zero seconds to pose it immediately.

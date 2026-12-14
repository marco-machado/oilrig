# @marco.machado/design-studio

Embeddable Three.js model inspector. Install the matching `@marco.machado/model-api` package and Three.js 0.187.0 alongside this archive. It requires a browser with WebGPU or WebGL2. The renderer and UI are created only when mounted.

```ts
import { mountStudio } from '@marco.machado/design-studio';
import { definition, createModel } from '@marco.machado/manta';

const studio = await mountStudio(document.querySelector<HTMLElement>('#studio')!, [
  { ...definition, createModel },
]);
const json = JSON.stringify(studio.snapshot());
await studio.load(JSON.parse(json));
// On teardown
studio.dispose();
```

Use a container with a defined height. The example uses the optional Manta package. Any trusted factory returning a Three.js group and optional update function works. The inspector accepts `createModel(options)` returning an instance or a promise. The host may also provide a label and `layoutScale(values)` for nested scaling.

The package exports the parameter form, metadata editor, GLB reader, snapshot encoder, model cleanup and isolated preview utilities individually. Register only trusted code with `mountStudio`. Use `sandboxPreview` with a bundled runtime to review a single external ES module in an opaque iframe. Browser isolation does not provide resource limits. Inspect saved code before integrating it into a game.

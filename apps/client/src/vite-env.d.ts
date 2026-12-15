/// <reference types="vite/client" />

declare module 'three/addons/lighting/LightProbeGridUtils.js' {
  import type { Scene } from 'three/webgpu';
  export function replaceSunLights(scene: Scene): object[] | null;
  export function restoreSunLights(scene: Scene, replacements: object[]): void;
}

declare module 'virtual:studio-gallery' {
  export const studioHtml: string, studioCss: string;
  export const studioCatalog: { id: string; label: string; title: string; code: string; views: string[] }[];
}

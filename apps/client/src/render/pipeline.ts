import {
  BlendMode, type Camera, CustomBlending, type Material, type Node, NoToneMapping, NormalBlending, OneFactor, OneMinusSrcAlphaFactor, RenderPipeline, type Scene,
  UnsignedByteType, type WebGPURenderer,
} from 'three/webgpu';
import {
  abs, add, dot, float, Fn, max, metalness, mix, mrt, normalize, normalView, output, pass, pow, renderOutput, roughness, rtt, sample, saturate, select, sign, smoothstep, vec2, vec3, vec4, velocity,
} from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { traa } from 'three/addons/tsl/display/TRAANode.js';
import { lensflare } from 'three/addons/tsl/display/LensflareNode.js';
import { ssr } from 'three/addons/tsl/display/SSRNode.js';
import { U } from '../state.ts';
import type { Quality } from './quality.ts';
import { indirectLight } from './stableClusteredLighting.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * 1 for a surface that is in the depth buffer, 0 for one that is seen through and writes no
 * depth: rain, flames, clear glass, the blur of the rotors. The depth under such a surface is
 * still that of whatever is behind it, so its own normal and roughness do not belong there:
 * with them the occlusion pass shaded the surface's outline (dark streaks of rain, a dark star
 * over the fire pit) and the reflections were cut out of the floor behind it.
 */
const inDepth: any = Fn((builder: any) => {
  const m = builder.material;
  return float(m && m.transparent === true && m.depthWrite === false ? 0 : 1);
})();

/**
 * Scene pass with MRT (colour, normals, velocity) → GTAO → exposure → TRAA → bloom +
 * lens flare → rain. Tone mapping and colour space conversion happen at the pipeline output.
 *
 * The rain is added last because a drop is in a pixel for a single frame. TRAA mixes only a small
 * part of each frame into its history, which took away half of the rain's light at 60 frames a
 * second and more at 30. All rain has one color, `rain.light`, so all it needs is a channel for
 * how much of it a pixel shows: the blue of the velocity target, which nothing else uses.
 */
export function createPipeline(
  renderer: WebGPURenderer, scene: Scene, camera: Camera, q: Quality, rain: { light: Node<'vec3'>; materials: readonly Material[] },
) {
  const isRain = (builder: any) => rain.materials.includes(builder.material);
  const withoutRain: any = Fn((builder: any) => (isRain(builder) ? vec4(0) : output))();
  const maskedVelocity: any = Fn((builder: any) => {
    if (isRain(builder)) return vec4(0, 0, (output as any).a, 0);
    const m = builder.material;
    return m && m.transparent === true && m.depthWrite === false ? vec4(0) : vec4(velocity as any, 0, 1);
  })();
  const pipeline = new RenderPipeline(renderer);
  const scenePass = pass(scene, camera);
  const needsNormals = q.ao || q.ssr;
  const LUMA = vec3(0.2126, 0.7152, 0.0722);
  // The view normal folded into two channels (octahedral), and in the third the share of the
  // fragment's light that is indirect.
  const normalAndIndirect: any = Fn(() => {
    const n: any = normalView;
    const p: any = n.xy.div(abs(n.x).add(abs(n.y)).add(abs(n.z)));
    const folded: any = select(n.z.greaterThanEqual(0), p, vec2(1).sub(abs(p.yx)).mul(vec2(select(p.x.greaterThanEqual(0), 1, -1), select(p.y.greaterThanEqual(0), 1, -1))));
    const share = saturate(dot(indirectLight, LUMA).div(dot((output as any).rgb, LUMA).max(1e-5)));
    return vec3(folded.mul(0.5).add(0.5), share);
  })();
  const unfold = (e: any) => {
    const f: any = e.xy.mul(2).sub(1);
    const z = float(1).sub(abs(f.x)).sub(abs(f.y));
    const t = saturate(z.negate());
    return normalize(vec3(f.x.sub(t.mul(sign(f.x))), f.y.sub(t.mul(sign(f.y))), z));
  };
  const targets = mrt({
    output: q.traa ? withoutRain : output,
    ...(needsNormals ? { normal: vec4(normalAndIndirect.mul(inDepth), inDepth) } : {}),
    ...(q.traa ? { velocity: maskedVelocity } : {}),
    ...(q.ssr ? { metalrough: vec4((metalness as any).mul(inDepth), (roughness as any).mul(inDepth), 0, inDepth) } : {}),
  });
  // The alpha written above decides, through the blend, whether a surface replaces what the
  // normal and material targets hold or leaves it. (Three writes them unblended by default.)
  const keepBehind = new BlendMode(NormalBlending);
  if (needsNormals) targets.setBlendMode('normal', keepBehind);
  if (q.traa) {
    // The same for the two values that are 0 or 1 in alpha, and it adds up the rain, whose alpha is 0.
    const addRain = new BlendMode(CustomBlending);
    addRain.blendSrc = OneFactor;
    addRain.blendDst = OneMinusSrcAlphaFactor;
    targets.setBlendMode('velocity', addRain);
  }
  if (q.ssr) targets.setBlendMode('metalrough', keepBehind);
  scenePass.setMRT(targets);
  const color = scenePass.getTextureNode('output');
  const depth = scenePass.getTextureNode('depth');
  const normalTex = needsNormals ? scenePass.getTextureNode('normal') : null;
  // Configure attachments before the scene-pass precompile. Packed normals are in [0, 1].
  if (normalTex) scenePass.getTexture('normal').type = UnsignedByteType;
  const normal = sample((uv: any) => unfold(normalTex!.sample(uv)));
  let lit: any = color;
  if (q.ao) {
    const aoPass = ao(depth, normal, camera);
    aoPass.resolutionScale = q.aoScale;
    aoPass.useTemporalFiltering = q.traa;
    aoPass.radius.value = 0.6;
    aoPass.thickness.value = 1.0;
    const aoValue = aoPass.getTextureNode().r;
    // Occlusion belongs to the indirect light. Direct light keeps 40% of it, which grounds planters.
    const share = (normalTex!.b as any).max(0.4);
    lit = vec4(lit.rgb.mul(mix(float(1), pow(aoValue, 1.4), share)), color.a);
  }
  if (q.ssr) {
    // Screen-space reflections (Ultra): the platform in the sea, wet teak, polished floors.
    const mr = scenePass.getTextureNode('metalrough');
    // Four channels although two are read: the blend needs the alpha.
    scenePass.getTexture('metalrough').type = UnsignedByteType;
    // Non-stochastic SSRNode weights hits by metalnessNode and skips pixels where it is 0.
    // Feed an effective reflectivity so smooth dielectrics (sea, wet teak, honed floors)
    // reflect while rough surfaces (plaster, foam, fabric, rust) early-discard.
    const reflectivity = max(mr.r, smoothstep(0.55, 0.15, mr.g).mul(0.55)).mul(smoothstep(0.65, 0.45, mr.g));
    const reflections: any = ssr(color, depth, normal, {
      metalnessNode: reflectivity,
      roughnessNode: mr.g,
      reflectNonMetals: false,
      camera,
    });
    reflections.resolutionScale = 0.5;
    reflections.maxDistance.value = 60;
    reflections.thickness.value = 0.5;
    reflections.maxLuminance.value = 100;
    lit = vec4(lit.rgb.add(reflections.rgb.mul(0.55)), color.a);
  }
  const exposed = vec4(lit.rgb.mul(U.exposure).min(60000), float(1));
  // TRAA reads depth from the scene. Its full-screen colour input needs no depth attachment.
  let out: any = q.traa ? traa(rtt(exposed, null, null, { depthBuffer: false }), depth, scenePass.getTextureNode('velocity'), camera) : exposed;
  if (q.bloom) {
    const b = bloom(out, 0.08, 0.4, 1.2);
    // Passing the bloom node itself makes lensflare upsample it into a full-size copy first.
    // Three r187 calls this getTextureNode(), although its declarations still say getTexture().
    const flare: any = lensflare((b as any).getTextureNode(), { threshold: float(6), ghostAttenuationFactor: float(40), ghostSpacing: float(0.22) });
    out = add(out, b).add(flare.mul(0.08));
  }
  if (q.traa) out = vec4(out.rgb.add(rain.light.mul(scenePass.getTextureNode('velocity').b).mul(U.exposure)), 1);
  // A light grade on the display values: a little contrast, cooler shadows and warmer lights. Not without tone mapping: then the
  // picture is the light itself, for a test to add up.
  if (renderer.toneMapping !== NoToneMapping) {
    pipeline.outputColorTransform = false;
    const shown: any = renderOutput(out).toVar();
    const luma: any = dot(shown.rgb, LUMA);
    const curve: any = mix(shown.rgb, shown.rgb.mul(shown.rgb).mul(float(3).sub(shown.rgb.mul(2))), 0.18);
    const split = mix(vec3(-0.004, 0, 0.01), vec3(0.01, 0.003, -0.012), luma);
    out = vec4(saturate(mix(vec3(luma), curve, 0.92).add(split)), 1);
  }
  pipeline.outputNode = out;
  // The scene pass too, so its pipelines can be compiled before the first frame.
  return Object.assign(pipeline, { scenePass });
}

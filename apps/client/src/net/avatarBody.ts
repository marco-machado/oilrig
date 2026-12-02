import {
  Bone, BufferAttribute, type BufferGeometry, CapsuleGeometry, CylinderGeometry, MeshStandardNodeMaterial,
  Skeleton, SkinnedMesh, Sphere, SphereGeometry, Vector3,
} from 'three/webgpu';
import { attribute, color, float, materialColor, select } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const HIP_X = 0.09;

function joint(parent: Bone, x: number, y: number) {
  const bone = new Bone();
  bone.position.set(x, y, 0);
  parent.add(bone);
  return bone;
}

function rig() {
  const pelvis = new Bone();
  const head = joint(pelvis, 0, 1.66);
  const legs = [joint(pelvis, -HIP_X, 0.93), joint(pelvis, HIP_X, 0.93)] as const;
  const knees = legs.map(leg => joint(leg, 0, -0.44));
  const arms = [joint(pelvis, -0.195, 1.42), joint(pelvis, 0.195, 1.42)] as const;
  const elbows = arms.map(arm => joint(arm, 0, -0.31));
  return { pelvis, head, legs, knees, arms, elbows, bones: [pelvis, head, ...legs, ...knees, ...arms, ...elbows] };
}

// Each part is rigidly attached to one joint. Its palette index preserves both color and roughness.
const SHIRT = 0, SKIN = 1, PANTS = 2;
function buildGeometry(r: ReturnType<typeof rig>) {
  const pieces: BufferGeometry[] = [];
  function part(geo: BufferGeometry, joint: Bone, localY: number, palette: number) {
    const pivot = joint.getWorldPosition(new Vector3());
    geo.translate(pivot.x, pivot.y + localY, pivot.z);
    const count = geo.getAttribute('position').count;
    const indices = new Uint16Array(count * 4);
    const weights = new Float32Array(count * 4);
    const index = r.bones.indexOf(joint);
    for (let i = 0; i < count; i++) {
      indices[4 * i] = index;
      weights[4 * i] = 1;
    }
    geo.setAttribute('skinIndex', new BufferAttribute(indices, 4));
    geo.setAttribute('skinWeight', new BufferAttribute(weights, 4));
    geo.setAttribute('outfitPart', new BufferAttribute(new Float32Array(count).fill(palette), 1));
    pieces.push(geo);
  }

  part(new CapsuleGeometry(0.125, 0.38, 6, 14).scale(1.2, 1, 1), r.pelvis, 1.155, SHIRT);
  part(new CylinderGeometry(0.05, 0.055, 0.14, 12), r.pelvis, 1.515, SKIN);
  part(new SphereGeometry(0.12, 18, 14).scale(0.82, 1, 0.92), r.head, 0, SKIN);
  for (let side = 0; side < 2; side++) {
    part(new CapsuleGeometry(0.07, 0.44, 4, 10), r.legs[side], -0.44 / 2, PANTS);
    part(new CapsuleGeometry(0.055, 0.435, 4, 10), r.knees[side], -0.435 / 2, PANTS);
    part(new CapsuleGeometry(0.05, 0.31, 4, 10), r.arms[side], -0.31 / 2, SHIRT);
    part(new CapsuleGeometry(0.042, 0.368, 4, 10), r.elbows[side], -0.368 / 2, SHIRT);
  }
  return mergeGeometries(pieces, false)!;
}

let geometry: BufferGeometry | undefined;
const outfit = attribute('outfitPart', 'float');
const skin = outfit.equal(SKIN);
const pants = outfit.equal(PANTS);
const bodyColor = select(skin, color(0xd9b49a).rgb, select(pants, color(0x2a2f36).rgb, materialColor.rgb));
const bodyRoughness = select(skin, float(0.7), select(pants, float(0.85), float(0.75)));

export function createAvatarBody(shirt: string) {
  const r = rig();
  geometry ??= buildGeometry(r);
  const material = new MeshStandardNodeMaterial({ color: shirt });
  material.colorNode = bodyColor;
  material.roughnessNode = bodyRoughness;
  const mesh = new SkinnedMesh(geometry, material);
  mesh.add(r.pelvis);
  mesh.bind(new Skeleton(r.bones));
  mesh.castShadow = true;
  // Encloses standing, walking and seated poses without recomputing skinned bounds each frame.
  mesh.boundingSphere = new Sphere(new Vector3(0, 0.93, 0), 1.15);
  return { mesh, head: r.head, legs: r.legs, knees: r.knees, arms: r.arms, elbows: r.elbows };
}

import {
  AnimationClip, AnimationMixer, type Bone, Group, type MeshStandardMaterial, MeshStandardNodeMaterial,
  Quaternion, QuaternionKeyframeTrack, type SkinnedMesh, Sphere, Vector3, VectorKeyframeTrack,
} from 'three/webgpu';
import { materialColor, mix, smoothstep, texture } from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { DIMS, PLAYER } from '@oilrig/shared';

// The GLB is one unit tall, faces +Z and has its soles just below the origin in the idle clip.
const SCALE = PLAYER.height;
const SOLE = 0.005;
const HIPS = 'mixamorigHips';

/** Pose the idle skeleton once in model space, before it is turned to face the game's -Z. */
function seatedClip(scene: Group, idle: AnimationClip) {
  const mixer = new AnimationMixer(scene);
  mixer.clipAction(idle).play();
  mixer.update(0);
  const mesh = scene.getObjectByProperty('isSkinnedMesh', true) as SkinnedMesh;
  const bone = (name: string) => mesh.skeleton.getBoneByName('mixamorig' + name)!;
  // The limbs have different local axes. Bend them about the model's horizontal axis.
  function bend(joint: Bone, radians: number, axis = new Vector3(1, 0, 0)) {
    axis.applyQuaternion(joint.getWorldQuaternion(new Quaternion()).invert());
    joint.rotateOnAxis(axis, radians);
  }
  for (const side of ['Left', 'Right']) {
    const thigh = side === 'Left' ? 1.655 : 1.61;
    bend(bone(side + 'UpLeg'), -thigh);
    bend(bone(side + 'Leg'), thigh);
    bend(bone(side + 'Arm'), -0.27);
    const forearm = bone(side + 'ForeArm');
    bend(forearm, -0.8);
    bend(forearm, side === 'Left' ? -0.3 : 0.3, new Vector3(0, 1, 0));
  }
  // The hip joint sits about 10 cm above the cushion, with the feet on the cabin floor.
  const height = (DIMS.DRONE.seatedHips + 0.1) / SCALE - SOLE;
  const clip = new AnimationClip('seated', 1, [
    new VectorKeyframeTrack(HIPS + '.position', [0], [0, height, 0]),
    ...mesh.skeleton.bones.map(b => new QuaternionKeyframeTrack(b.name + '.quaternion', [0], b.quaternion.toArray())),
  ]);
  mixer.stopAllAction();
  return clip;
}

export async function loadAvatarModel() {
  const { scene, animations } = await new GLTFLoader().loadAsync('/models/avatars/male-avatar-01.glb');
  for (const clip of animations) {
    // Only the hips translate. Drop redundant bind-pose tracks, and keep the vertical bob
    // but remove the different horizontal origins (the run starts 0.55 units forward).
    clip.tracks = clip.tracks.filter(t => t.name.endsWith('.quaternion') || t.name === HIPS + '.position');
    const hips = clip.tracks.find(t => t.name === HIPS + '.position')!;
    for (let i = 0; i < hips.values.length; i += 3) hips.values[i] = hips.values[i + 2] = 0;
    clip.optimize();
  }
  const idle = animations.find(c => c.name.startsWith('Standing'))!;
  const walk = animations.find(c => c.name.startsWith('walk'))!;
  const run = animations.find(c => c.name.startsWith('run'))!;
  const seated = seatedClip(scene, idle);
  const mesh = scene.getObjectByProperty('isSkinnedMesh', true) as SkinnedMesh;
  const source = mesh.material as MeshStandardMaterial;
  // The shirt is the only blue part of the atlas. Preserve its fabric shading and leave
  // skin, hair, shorts and shoes in the original texture, shared by the whole crew.
  const albedo = texture(source.map!).rgb;
  const shirt = smoothstep(0.012, 0.065, albedo.b.sub(albedo.r));
  const colorNode = mix(albedo, materialColor.rgb.mul(albedo.b.div(0.22)), shirt);
  return { scene, idle, walk, run, seated, colorNode, roughness: source.roughness };
}

export type AvatarModel = Awaited<ReturnType<typeof loadAvatarModel>>;

export function createAvatarBody(model: AvatarModel, shirt: string) {
  const root = new Group();
  const figure = clone(model.scene);
  figure.rotation.y = Math.PI;
  figure.scale.setScalar(SCALE);
  figure.position.y = SOLE * SCALE;
  root.add(figure);
  const mesh = figure.getObjectByProperty('isSkinnedMesh', true) as SkinnedMesh;
  const material = new MeshStandardNodeMaterial({ color: shirt, roughness: model.roughness });
  material.colorNode = model.colorNode;
  mesh.material = material;
  mesh.castShadow = mesh.receiveShadow = true;
  // Covers all poses without scanning the skinned vertices each frame.
  mesh.boundingSphere = new Sphere(new Vector3(0, 0.5, 0), 0.7);

  const mixer = new AnimationMixer(figure);
  const idle = mixer.clipAction(model.idle);
  const walk = mixer.clipAction(model.walk);
  const run = mixer.clipAction(model.run);
  const seated = mixer.clipAction(model.seated);
  const actions = [idle, walk, run, seated];
  const head = mesh.skeleton.getBoneByName('mixamorigHead')!;
  let current = idle.play();
  mixer.update(0);
  const animatedHead = head.quaternion.clone();

  function pose(speed: number, pitch: number, dt: number, sitting = false) {
    if (sitting && current === seated) return;
    const next = sitting ? seated : speed < 0.1 ? idle : speed > (PLAYER.walkSpeed + PLAYER.runSpeed) / 2 ? run : walk;
    // Restore the clip's head rotation before the mixer samples it, even on a held keyframe.
    head.quaternion.copy(animatedHead);
    if (current !== next) {
      if (!next.isRunning()) next.reset().setEffectiveWeight(0).play();
      current = next;
    }
    // Blend even interrupted strides without ever exposing the underlying T-pose.
    const step = sitting || dt === 0 ? 1 : Math.min(1, dt * 20);
    for (const action of actions) {
      if (!action.isRunning()) continue;
      action.weight += ((action === current ? 1 : 0) - action.weight) * step;
      if (action !== current && action.weight < 0.001) action.stop();
    }
    // Approximate planted-foot speeds in the source clips (m/s). Limit the walk cadence
    // because the game walks considerably faster than the recorded stroll.
    if (current === walk) walk.timeScale = Math.min(1.8, speed / 1.15);
    if (current === run) run.timeScale = speed / 3.8;
    mixer.update(dt);
    animatedHead.copy(head.quaternion);
    head.rotateZ(pitch * 0.6);
  }

  function dispose() {
    mixer.stopAllAction();
    mixer.uncacheRoot(figure);
    mesh.dispose();
    mesh.skeleton.dispose();
    material.dispose();
  }

  return { root, mesh, material, pose, dispose };
}

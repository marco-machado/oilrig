import {
  AnimationClip, AnimationMixer, type Bone, Group, type MeshStandardMaterial, MeshStandardNodeMaterial,
  Quaternion, QuaternionKeyframeTrack, type SkinnedMesh, Sphere, Vector3, VectorKeyframeTrack,
} from 'three/webgpu';
import { materialColor, mix, smoothstep, texture } from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { DIMS, PLAYER } from '@oilrig/shared';
import type { Gait } from '../player/gait.ts';

// The GLB is one unit tall, faces +Z and has its soles just below the origin in the idle clip.
const SCALE = PLAYER.height;
const SOLE = 0.005;
const HIPS = 'mixamorigHips';

/** Bake the corrections into the shared run once, before optimizing its 24 fps tracks.
 * In the source rig +Y points along each limb and +Z is the direction of travel. */
function runningPose(scene: Group, clip: AnimationClip) {
  const mixer = new AnimationMixer(scene);
  const source = mixer.clipAction(clip.clone()).play();
  const tracks = new Map(clip.tracks.map(t => [t.name, t]));
  const bone = (name: string) => scene.getObjectByName('mixamorig' + name) as Bone;
  const left = bone('LeftToeBase');
  const right = bone('RightToeBase');
  const rotation = new Quaternion();
  const direction = new Vector3();
  const up = new Vector3(0, 1, 0);
  const times = tracks.get(HIPS + '.position')!.times;

  // Aim in model space while retaining the twist from the original performance.
  function aim(joint: Bone, angle: number, lateral: number) {
    direction.set(lateral, -Math.cos(angle), Math.sin(angle)).normalize();
    direction.applyQuaternion(joint.getWorldQuaternion(rotation).invert());
    joint.quaternion.multiply(rotation.setFromUnitVectors(up, direction));
  }

  for (const [i, time] of times.entries()) {
    source.time = time;
    mixer.update(0);
    const l = left.getWorldPosition(new Vector3());
    const r = right.getWorldPosition(new Vector3());
    // Open the stride only while both shoes are clear of the deck.
    const flight = Math.min(1, Math.max(0, (Math.min(l.y, r.y) * SCALE - 0.055) / 0.075));
    for (const side of ['Left', 'Right']) {
      const sign = side === 'Left' ? 1 : -1;
      const thigh = bone(side + 'UpLeg');
      const axis = new Vector3(1, 0, 0).applyQuaternion(thigh.getWorldQuaternion(rotation).invert());
      thigh.rotateOnAxis(axis, sign * Math.sign(r.z - l.z) * flight * 0.1);

      const arm = bone(side + 'Arm');
      const forearm = bone(side + 'ForeArm');
      direction.copy(up).applyQuaternion(arm.getWorldQuaternion(rotation));
      const swing = Math.atan2(direction.z, -direction.y) * 0.78;
      // Let the elbows clear the ribs, then bring the hands in on the forward swing.
      aim(arm, swing, sign * 0.24);
      const forward = Math.sin(swing);
      aim(forearm, swing + 1.58 + 0.32 * forward, -sign * (0.17 + 0.18 * forward));
      for (const joint of [thigh, arm, forearm]) {
        joint.quaternion.toArray(tracks.get(joint.name + '.quaternion')!.values, i * 4);
      }
    }
  }
  mixer.stopAllAction();
}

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
    // The run's keys start at 1/24 s. Interpolate from the final pose across the
    // seam instead of holding the first key for a frame and snapping on every loop.
    if (clip.name.startsWith('run')) {
      for (const track of clip.tracks) {
        const last = track.values.slice(-track.getValueSize());
        track.times = new Float32Array([0, ...track.times]);
        track.values = new Float32Array([...last, ...track.values]);
      }
      runningPose(scene, clip);
    }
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
  const moving = { idle, walk, run };
  const head = mesh.skeleton.getBoneByName('mixamorigHead')!;
  idle.play();
  mixer.update(0);
  const animatedHead = head.quaternion.clone();

  /** A null gait is the fixed seated pose. */
  function pose(gait: Gait | null, pitch: number, dt: number) {
    if (!gait && seated.isScheduled() && seated.weight === 1) return;
    const next = gait ? moving[gait.motion] : seated;
    // Restore the clip's head rotation before the mixer samples it, even on a held keyframe.
    head.quaternion.copy(animatedHead);
    // Blend even interrupted strides without ever exposing the underlying T-pose.
    const weight = gait ? gait.movingWeight : 1;
    const step = !gait || dt === 0 ? 1 : 1 - Math.exp(-dt * (weight < 1 ? 14 : 26));
    for (const action of actions) {
      const target = action === idle ? 1 - weight : action === next ? weight : 0;
      if (!action.isScheduled()) {
        if (!target) continue;
        action.reset().setEffectiveWeight(0).play();
      }
      action.weight += (target - action.weight) * step;
      if (!target && action.weight < 0.001) action.stop();
    }
    if (gait) {
      // The mixer handles the weights. Only the gait clock advances the legs.
      walk.paused = run.paused = true;
      walk.time = gait.time('walk');
      run.time = gait.time('run');
    }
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

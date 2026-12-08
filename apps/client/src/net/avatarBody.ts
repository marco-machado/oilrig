import {
  AnimationClip, AnimationMixer, type Bone, Group, type MeshStandardMaterial, MeshStandardNodeMaterial,
  Quaternion, QuaternionKeyframeTrack, type SkinnedMesh, Sphere, Vector3, VectorKeyframeTrack,
} from 'three/webgpu';
import { materialColor, mix, smoothstep, texture } from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { DIMS, PLAYER } from '@oilrig/shared';
import type { Gait } from '../player/gait.ts';
import { createFootPlacement } from './footPlacement.ts';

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

// The limbs have different local axes. Pose them about the model's axes before
// the figure is turned to face the game's -Z.
function bend(joint: Bone, radians: number, axis = new Vector3(1, 0, 0)) {
  axis.applyQuaternion(joint.getWorldQuaternion(new Quaternion()).invert());
  joint.rotateOnAxis(axis, radians);
}

/** Drive, tuck, then extend for contact. The gait samples these keys by vertical
 * speed so a ceiling hit or a long drop can go straight into the descent. */
function jumpClip(scene: Group, idle: AnimationClip, leadLeft: boolean) {
  const mixer = new AnimationMixer(scene);
  mixer.clipAction(idle).play();
  mixer.update(0);
  const { skeleton } = scene.getObjectByProperty('isSkinnedMesh', true) as SkinnedMesh;
  const bone = (name: string) => skeleton.getBoneByName('mixamorig' + name)!;
  const rest = skeleton.bones.map(b => b.quaternion.clone());
  const values = skeleton.bones.map(() => [] as number[]);
  for (const [drive, trailing, knee, elbow, reach] of [
    [0.76, -0.22, 0.91, 0.85, 0.56],
    [1.07, 0.26, 1.29, 1.12, 0.68],
    [0.28, 0.04, 0.38, 0.36, 0.19],
  ]) {
    skeleton.bones.forEach((b, i) => b.quaternion.copy(rest[i]));
    bend(bone('Spine'), 0.15);
    bend(bone('Head'), -0.12);
    for (const side of ['Left', 'Right']) {
      const leading = (side === 'Left') === leadLeft;
      const thigh = leading ? drive : trailing;
      const flex = leading ? knee : knee * 0.8;
      bend(bone(side + 'UpLeg'), -thigh);
      bend(bone(side + 'Leg'), flex);
      bend(bone(side + 'Foot'), thigh - flex + (leading ? 0.08 : 0.24));
      bend(bone(side + 'Arm'), leading ? reach : -reach);
      bend(bone(side + 'ForeArm'), -elbow);
    }
    skeleton.bones.forEach((b, i) => values[i].push(...b.quaternion.toArray()));
  }
  const tracks = skeleton.bones.map((b, i) => new QuaternionKeyframeTrack(b.name + '.quaternion', [0, 0.5, 1], values[i]));
  const hips = new VectorKeyframeTrack(HIPS + '.position', [0], bone('Hips').position.toArray());
  mixer.stopAllAction();
  return new AnimationClip(leadLeft ? 'jumpLeft' : 'jumpRight', 1, [hips, ...tracks]).optimize();
}

function seatedClip(scene: Group, idle: AnimationClip) {
  const mixer = new AnimationMixer(scene);
  mixer.clipAction(idle).play();
  mixer.update(0);
  const mesh = scene.getObjectByProperty('isSkinnedMesh', true) as SkinnedMesh;
  const bone = (name: string) => mesh.skeleton.getBoneByName('mixamorig' + name)!;
  // The legs as the figure has them (m): thigh, shin, and the ankle above the sole.
  scene.updateMatrixWorld(true);
  const at = (name: string) => scene.worldToLocal(bone(name).getWorldPosition(new Vector3()));
  const thighLength = at('LeftUpLeg').distanceTo(at('LeftLeg')) * SCALE;
  const shinLength = at('LeftLeg').distanceTo(at('LeftFoot')) * SCALE;
  const ankle = (at('LeftFoot').y + SOLE) * SCALE;
  // The hip joint sits about 10 cm above the cushion, and the cushion as far above the cabin
  // floor as the drone's seats are: this is how far below the hips the ankles come to rest.
  const D = DIMS.DRONE;
  const drop = D.seats[0][1] - D.body.floor + 0.1 - ankle;
  for (const side of ['Left', 'Right']) {
    // The knees a little above the hips, one more than the other. On a low seat the shins
    // slope forward to bring the feet down, and the ankles turn to keep the soles level on
    // the floor; on a seat too high for that they hang straight.
    const lift = side === 'Left' ? 0.134 : 0.089;
    const lean = Math.acos(Math.min(1, Math.max(0, (drop + thighLength * Math.sin(lift)) / shinLength)));
    bend(bone(side + 'UpLeg'), -(Math.PI / 2 + lift));
    bend(bone(side + 'Leg'), Math.PI / 2 + lift - lean);
    bend(bone(side + 'Foot'), lean);
    bend(bone(side + 'Arm'), -0.27);
    const forearm = bone(side + 'ForeArm');
    bend(forearm, -0.8);
    bend(forearm, side === 'Left' ? -0.3 : 0.3, new Vector3(0, 1, 0));
  }
  const height = (D.seatedHips + 0.1) / SCALE - SOLE;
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
  const jumpLeft = jumpClip(scene, idle, true);
  const jumpRight = jumpClip(scene, idle, false);
  const mesh = scene.getObjectByProperty('isSkinnedMesh', true) as SkinnedMesh;
  const source = mesh.material as MeshStandardMaterial;
  // The shirt is the only blue part of the atlas. Preserve its fabric shading and leave
  // skin, hair, shorts and shoes in the original texture, shared by the whole crew.
  const albedo = texture(source.map!).rgb;
  const shirt = smoothstep(0.012, 0.065, albedo.b.sub(albedo.r));
  const colorNode = mix(albedo, materialColor.rgb.mul(albedo.b.div(0.22)), shirt);
  return { scene, idle, walk, run, seated, jumpLeft, jumpRight, colorNode, roughness: source.roughness };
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
  const jumpLeft = mixer.clipAction(model.jumpLeft);
  const jumpRight = mixer.clipAction(model.jumpRight);
  const actions = [idle, walk, run, seated, jumpLeft, jumpRight];
  const moving = { idle, walk, run };
  const spine = mesh.skeleton.getBoneByName('mixamorigSpine')!;
  const head = mesh.skeleton.getBoneByName('mixamorigHead')!;
  idle.play();
  mixer.update(0);
  const animatedHead = head.quaternion.clone();
  const animatedSpine = spine.quaternion.clone();
  const feet = createFootPlacement(root, mesh.skeleton);
  let generation = -1;

  /** A null gait is the fixed seated pose. */
  function pose(gait: Gait | null, pitch: number, dt: number) {
    if (!gait && seated.isScheduled() && seated.weight === 1) return;
    const jump = gait?.leadLeft ? jumpLeft : jumpRight;
    const flying = gait && gait.airTime > 0;
    const next = !gait ? seated : flying ? jump : moving[gait.motion];
    feet.restore();
    // Remove the look offsets before sampling, even on a held keyframe.
    head.quaternion.copy(animatedHead);
    spine.quaternion.copy(animatedSpine);
    // Blend even interrupted strides without ever exposing the underlying T-pose.
    const weight = !gait || flying ? 1 : gait.movingWeight;
    const reset = !gait || generation !== gait.generation || dt === 0;
    generation = gait?.generation ?? -1;
    const blendRate = flying || gait?.compression ? 32 : weight < 1 ? 14 : 26;
    const step = reset ? 1 : 1 - Math.exp(-dt * blendRate);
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
      jump.paused = true;
      jump.time = Math.min(0.9999, gait.descent);
    }
    mixer.update(dt);
    animatedHead.copy(head.quaternion);
    animatedSpine.copy(spine.quaternion);
    // Turn the feet along the path, sharing the turn back toward the view
    // between the waist and neck. Leave the root (and name tag) facing the view.
    const turn = gait ? feet.heading(gait, dt, reset) : 0;
    figure.rotation.y = Math.PI + turn;
    const twist = Math.max(-1.65, Math.min(1.65, turn));
    spine.rotateY(-twist * 0.55);
    head.rotateY(-twist * 0.45);
    head.rotateZ(pitch * 0.6);
    if (gait) feet.apply(gait, turn, dt);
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

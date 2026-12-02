import { Group } from 'three/webgpu';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { InterpolationBuffer, NET, type PlayerInfo, type PlayerPose, type Vec3 } from '@oilrig/shared';
import { createAvatarBody } from './avatarBody.ts';

/** A body and the frame of its feet. */
interface Figure extends ReturnType<typeof createAvatarBody> {
  root: Group;
  phase: number;
}

interface Avatar extends Figure {
  info: PlayerInfo;
  buffer: InterpolationBuffer;
  label: CSS2DObject;
  tag: HTMLElement;
  bubble: HTMLElement;
  bubbleUntil: number;
}

/** A speech bubble that has had its time plays its exit animation, then hides. */
function expireBubble(a: Avatar, now: number) {
  if (a.bubble.hidden || now <= a.bubbleUntil) return;
  if (now > a.bubbleUntil + 260) {
    a.bubble.hidden = true;
    a.bubble.classList.remove('is-leaving');
  } else if (!a.bubble.classList.contains('is-leaving')) {
    a.bubble.classList.add('is-leaving');
  }
}

export interface SeatedPose {
  position: Vec3;
  yaw: number;
  pitch?: number;
  roll?: number;
}

/**
 * Sitting in the drone: thighs level, shins down to the cabin floor (0.44 below the cushion),
 * hands on the lap. The root is the feet frame; the caller puts it DRONE.seatedHips below the
 * cushion in the body frame, so the hips rest on the seat whatever the cabin's bank.
 */
function sit(a: Figure, seat: SeatedPose) {
  a.root.visible = true;
  a.root.position.set(seat.position[0], seat.position[1], seat.position[2]);
  a.root.rotation.set(seat.pitch ?? 0, seat.yaw, seat.roll ?? 0, 'YXZ');
  a.head.rotation.x = 0;
  a.legs[0].rotation.x = a.legs[1].rotation.x = 1.5;
  a.knees[0].rotation.x = a.knees[1].rotation.x = -1.45;
  a.arms[0].rotation.x = a.arms[1].rotation.x = 0.35;
  a.elbows[0].rotation.x = a.elbows[1].rotation.x = 1.1;
}

/** Standing or walking: limbs swing with the distance covered. */
function stride(a: Figure, s: { p: Vec3; yaw: number; pitch: number; speed: number }, dt: number) {
  a.root.visible = true;
  a.root.position.set(s.p[0], s.p[1], s.p[2]);
  a.root.rotation.set(0, s.yaw, 0, 'YXZ');
  a.head.rotation.x = s.pitch * 0.6;
  a.phase += dt * Math.min(s.speed, 7) * 2.6;
  const swing = Math.sin(a.phase) * Math.min(1, s.speed / 3) * 0.55;
  a.legs[0].rotation.x = swing;
  a.legs[1].rotation.x = -swing;
  a.knees[0].rotation.x = a.knees[1].rotation.x = 0;
  a.arms[0].rotation.x = -swing * 0.8;
  a.arms[1].rotation.x = swing * 0.8;
  a.elbows[0].rotation.x = a.elbows[1].rotation.x = 0.1;
}

/** Procedural figures for the other people on board, with name tags and chat bubbles. */
export class Avatars {
  readonly group = new Group();
  private readonly avatars = new Map<string, Avatar>();
  /** This browser's own player, drawn only for the view from behind. */
  private self: (Figure & { color: string }) | null = null;
  private preparedBody?: ReturnType<typeof createAvatarBody>;
  selfId: string | null = null;

  /** The first crew member reuses the body whose skinning pipelines were compiled during loading. */
  prepareBody() {
    this.preparedBody ??= createAvatarBody('#ffffff');
    return this.preparedBody.mesh;
  }

  add(info: PlayerInfo) {
    if (info.id === this.selfId || this.avatars.has(info.id)) return;
    const root = new Group();
    const body = this.preparedBody ?? createAvatarBody(info.color);
    this.preparedBody = undefined;
    body.mesh.material.color.set(info.color);
    root.add(body.mesh);

    const tagEl = document.createElement('div');
    tagEl.className = 'tag';
    tagEl.append(info.name);
    if (info.kind === 'agent') {
      // AI agents look like everyone else, with a small badge on the name tag.
      tagEl.classList.add('agent');
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = 'AI';
      tagEl.append(badge);
    }
    // Name tag and speech bubble share one label anchored at its bottom edge, so the
    // bubble stacks above the tag at any distance instead of overlapping it.
    const labelEl = document.createElement('div');
    labelEl.className = 'label';
    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    bubble.hidden = true;
    labelEl.append(bubble, tagEl);
    const label = new CSS2DObject(labelEl);
    label.center.set(0.5, 1);
    label.position.set(0, 1.98, 0);
    root.add(label);

    root.visible = false;
    this.group.add(root);
    this.avatars.set(info.id, {
      info,
      root,
      ...body,
      buffer: new InterpolationBuffer(),
      phase: 0,
      label,
      tag: tagEl,
      bubble,
      bubbleUntil: 0,
    });
  }

  /** Someone's display name changed. */
  rename(id: string, name: string) {
    const a = this.avatars.get(id);
    if (!a) return;
    a.info = { ...a.info, name };
    a.tag.firstChild!.textContent = name;
  }

  remove(id: string) {
    const a = this.avatars.get(id);
    if (!a) return;
    a.label.element.remove();
    this.group.remove(a.root);
    a.mesh.dispose();
    a.mesh.skeleton.dispose();
    a.mesh.material.dispose();
    this.avatars.delete(id);
  }

  clear() {
    for (const id of [...this.avatars.keys()]) this.remove(id);
  }

  snapshot(t: number, poses: PlayerPose[]) {
    for (const p of poses) {
      const a = this.avatars.get(p.id);
      if (!a) continue;
      a.buffer.push({ t, p: p.p, yaw: p.yaw, pitch: p.pitch, speed: p.speed });
    }
    for (const a of this.avatars.values()) a.buffer.hold(t);
  }

  say(id: string, text: string) {
    const a = this.avatars.get(id);
    if (!a) return;
    a.bubble.textContent = text;
    // Pop in again for each new message, even over one still showing.
    a.bubble.classList.remove('is-leaving');
    a.bubble.hidden = true;
    void a.bubble.offsetWidth;
    a.bubble.hidden = false;
    a.bubbleUntil = performance.now() + 7000;
  }

  /** `seated`: people in the drone, their feet (root) placed in its cabin, following its attitude. */
  update(serverNow: number, dt: number, seated?: Map<string, SeatedPose>) {
    const renderT = serverNow - NET.interpolationDelayMs;
    const now = performance.now();
    for (const [id, a] of this.avatars) {
      const seat = seated?.get(id);
      if (seat) sit(a, seat);
      else {
        const s = a.buffer.sample(renderT);
        if (!s) continue;
        stride(a, s, dt);
      }
      expireBubble(a, now);
    }
  }

  /**
   * This browser's own player as the view from behind shows them: seated in the drone, or on
   * foot where they stand. `null` hides the figure (the view from the eyes has no body).
   */
  showSelf(color: string, pose: { seat: SeatedPose } | { p: Vec3; yaw: number; pitch: number; speed: number } | null, dt = 0) {
    if (!pose) {
      if (this.self) this.self.root.visible = false;
      return;
    }
    if (!this.self) {
      const root = new Group();
      const body = createAvatarBody(color);
      root.add(body.mesh);
      this.group.add(root);
      this.self = { ...body, root, phase: 0, color };
    }
    if (this.self.color !== color) {
      this.self.color = color;
      this.self.mesh.material.color.set(color);
    }
    if ('seat' in pose) sit(this.self, pose.seat);
    else stride(this.self, pose, dt);
  }

  get count() {
    return this.avatars.size;
  }

  /** Where the others stand (feet), leaving out anyone `skip` names (people seated in the drone). */
  standing(skip: (id: string) => boolean): Vec3[] {
    const out: Vec3[] = [];
    for (const [id, a] of this.avatars) {
      if (!a.root.visible || skip(id)) continue;
      out.push([a.root.position.x, a.root.position.y, a.root.position.z]);
    }
    return out;
  }
}

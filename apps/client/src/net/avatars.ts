import { Group, type PerspectiveCamera, Vector3 } from 'three/webgpu';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { InterpolationBuffer, NET, type PlayerInfo, type PlayerPose, type StairFlight, type Vec3 } from '@oilrig/shared';
import { Gait } from '../player/gait.ts';
import { type AvatarModel, createAvatarBody, loadAvatarModel } from './avatarBody.ts';

/** A body and the frame of its feet. */
type Figure = ReturnType<typeof createAvatarBody>;

interface Avatar extends Figure {
  info: PlayerInfo;
  buffer: InterpolationBuffer;
  gait: Gait;
  label: CSS2DObject;
  projected: Vector3;
  tagWidth: number;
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
 * Sitting in the drone: thighs level, shins down to the cabin floor (as far below the cushion
 * as DRONE.seats and DRONE.body.floor say), hands on the lap. The root is the feet frame; the caller puts it DRONE.seatedHips below the
 * cushion in the body frame, so the hips rest on the seat whatever the cabin's bank.
 */
function sit(a: Figure, seat: SeatedPose) {
  a.root.visible = true;
  a.root.position.set(seat.position[0], seat.position[1], seat.position[2]);
  a.root.rotation.set(seat.pitch ?? 0, seat.yaw, seat.roll ?? 0, 'YXZ');
  a.pose(null, 0, 0);
}

/** Place the figure at the player's feet as the movement clips blend. */
function stride(a: Figure, s: { p: Vec3; yaw: number; pitch: number }, gait: Gait, dt: number) {
  a.root.visible = true;
  a.root.position.set(s.p[0], s.p[1], s.p[2]);
  a.root.rotation.set(0, s.yaw, 0, 'YXZ');
  a.pose(gait, s.pitch, dt);
}

/** Animated figures for the other people on board, with name tags and chat bubbles. */
export class Avatars {
  readonly group = new Group();
  private readonly avatars = new Map<string, Avatar>();
  private readonly crew: Avatar[] = [];
  private crewLabel?: CSS2DObject;
  /** This browser's own player, drawn only for the view from behind. */
  private self: (Figure & { color: string }) | null = null;
  private preparedBody?: Figure;
  private readonly model: AvatarModel;
  private readonly stairs: StairFlight[];
  selfId: string | null = null;

  private constructor(model: AvatarModel, stairs: StairFlight[]) {
    this.model = model;
    this.stairs = stairs;
  }

  static async create(stairs: StairFlight[] = []) {
    return new Avatars(await loadAvatarModel(), stairs);
  }

  /** The first visible player reuses the body compiled during loading. */
  prepareBody() {
    this.preparedBody ??= createAvatarBody(this.model, '#ffffff');
    return this.preparedBody;
  }

  private body(color: string) {
    const body = this.preparedBody ?? createAvatarBody(this.model, color);
    this.preparedBody = undefined;
    body.material.color.set(color);
    return body;
  }

  add(info: PlayerInfo) {
    if (info.id === this.selfId || this.avatars.has(info.id)) return;
    const body = this.body(info.color);
    const { root } = body;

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
      ...body,
      buffer: new InterpolationBuffer(),
      gait: new Gait(this.stairs),
      label,
      projected: new Vector3(),
      tagWidth: 0,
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
    a.tagWidth = 0;
  }

  remove(id: string) {
    const a = this.avatars.get(id);
    if (!a) return;
    a.label.element.remove();
    this.group.remove(a.root);
    a.dispose();
    this.avatars.delete(id);
  }

  clear() {
    for (const id of [...this.avatars.keys()]) this.remove(id);
    if (this.crewLabel) this.crewLabel.visible = false;
  }

  snapshot(t: number, poses: PlayerPose[]) {
    for (const p of poses) {
      const a = this.avatars.get(p.id);
      if (!a) continue;
      a.buffer.push({ t, p: p.p, yaw: p.yaw, pitch: p.pitch, speed: p.speed, grounded: p.grounded });
    }
    for (const a of this.avatars.values()) a.buffer.hold(t);
  }

  /** `privately`: a private line to this browser's player, which the bubble marks as such. */
  say(id: string, text: string, privately = false) {
    const a = this.avatars.get(id);
    if (!a) return;
    a.bubble.textContent = text;
    a.bubble.classList.toggle('is-private', privately);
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
      a.label.visible = true;
      if (seat) {
        a.gait.reset();
        sit(a, seat);
      } else {
        const s = a.buffer.sample(renderT);
        if (!s) continue;
        // A held snapshot can still report the last moving speed. Use displacement
        // on screen for the stride, and the reported speed for walk/run selection.
        const dx = s.p[0] - a.root.position.x;
        const dz = s.p[2] - a.root.position.z;
        const distance = Math.hypot(dx, dz);
        const dy = s.p[1] - a.root.position.y;
        const discontinuity = !a.root.visible || distance > 1 || Math.abs(dy) > 1;
        if (discontinuity) a.gait.reset();
        const moving = !discontinuity && distance > 0;
        const vy = discontinuity || dt <= 0 ? 0 : dy / dt;
        a.gait.move(dt, {
          p: s.p, grounded: s.grounded ?? true, vy,
          speed: moving ? s.speed : 0, angle: Math.atan2(-dx, -dz) - s.yaw,
          travel: moving ? distance : 0,
        });
        stride(a, s, a.gait, dt);
      }
      expireBubble(a, now);
    }
  }

  /** Collapse overlapping seat tags into one count. Speech stays attached to its speaker. */
  arrangeCrewLabels(seated: Map<string, SeatedPose>, camera: PerspectiveCamera, aboard: boolean, chase: boolean) {
    if (this.crewLabel) this.crewLabel.visible = false;
    const crew = this.crew;
    crew.length = 0;
    for (const id of seated.keys()) {
      const a = this.avatars.get(id);
      if (!a) continue;
      if (aboard && chase) a.label.visible = !a.bubble.hidden;
      else crew.push(a);
    }
    if (crew.length < 2) return;
    camera.updateMatrixWorld();
    let overlap = false;
    for (const a of crew) {
      const p = a.label.getWorldPosition(a.projected).project(camera);
      if (p.z > 1 || p.z < -1) continue;
      // Cache the measured width once CSS2D has mounted the label.
      if (!a.tagWidth && a.tag.isConnected && a.label.element.style.display !== 'none') a.tagWidth = a.tag.offsetWidth;
      for (const b of crew) {
        if (b === a) break;
        const q = b.projected;
        if (q.z > 1 || q.z < -1) continue;
        const width = (a.tagWidth || 80) + (b.tagWidth || 80) + 12;
        if (Math.abs(p.x - q.x) * innerWidth < width && Math.abs(p.y - q.y) * innerHeight < 56) overlap = true;
      }
    }
    if (!overlap) return;
    for (const a of crew) a.label.visible = !a.bubble.hidden;
    if (aboard || crew.some(a => !a.bubble.hidden)) return;
    if (!this.crewLabel) {
      const tag = document.createElement('div');
      tag.className = 'tag';
      this.crewLabel = new CSS2DObject(tag);
      this.crewLabel.center.set(0.5, 1);
      this.group.add(this.crewLabel);
    }
    const label = this.crewLabel;
    const text = `${crew.length} aboard`;
    if (label.element.textContent !== text) label.element.textContent = text;
    label.position.set(0, 0, 0);
    for (const a of crew) label.position.add(a.root.position);
    label.position.divideScalar(crew.length);
    label.position.y += 3.2;
    label.visible = true;
  }

  /**
   * This browser's own player as the view from behind shows them: seated in the drone, or on
   * foot where they stand. `null` hides the figure (the view from the eyes has no body).
   */
  showSelf(color: string, pose: { seat: SeatedPose } | { p: Vec3; yaw: number; pitch: number; gait: Gait } | null, dt = 0) {
    if (!pose) {
      if (this.self) this.self.root.visible = false;
      return;
    }
    if (!this.self) {
      this.self = { ...this.body(color), color };
      this.group.add(this.self.root);
    }
    if (this.self.color !== color) {
      this.self.color = color;
      this.self.material.color.set(color);
    }
    if ('seat' in pose) sit(this.self, pose.seat);
    else {
      // Reset the pose on reveal so first-person turns never become queued pivots.
      stride(this.self, pose, pose.gait, this.self.root.visible ? dt : 0);
    }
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

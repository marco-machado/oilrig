import type { CloudState } from '@oilrig/model-api';
import { cloudsAfter, type WeatherState } from '@oilrig/shared';

type Wind = Pick<WeatherState, 'windSpeed' | 'windDirection'>;
type Snapshot = { t: number; clouds: CloudState; weather: Wind };
const EASE_SECONDS = 2;

/** Predict between complete snapshots. Each correction expires independently, so a
 * second packet halfway through a correction does not restart its two seconds. */
export class CloudMotion {
  private predicted: CloudState;
  private pending: Snapshot | null = null;
  private readonly offsets: (CloudState & { left: number })[] = [];

  constructor(initial: CloudState = { x: 0, z: 0, time: 0 }) {
    this.predicted = initial;
  }

  receive(snapshot: Snapshot) {
    // If several arrived while the tab was asleep, only the latest is needed.
    this.pending = snapshot;
  }

  advance(dt: number, serverNow: number, wind: Wind): CloudState {
    this.predicted = cloudsAfter(this.predicted, wind, dt);
    if (this.pending) {
      const { t, clouds, weather } = this.pending;
      this.pending = null;
      const target = cloudsAfter(clouds, weather, Math.max(0, serverNow - t) / 1000);
      // Adopt the new prediction immediately. Fade out the difference on screen.
      this.offsets.push({
        x: this.predicted.x - target.x, z: this.predicted.z - target.z,
        time: this.predicted.time - target.time, left: EASE_SECONDS,
      });
      this.predicted = target;
    }
    if (!this.offsets.length) return this.predicted;
    const shown = { ...this.predicted };
    for (const offset of this.offsets) {
      offset.left -= dt;
      const weight = Math.max(0, offset.left / EASE_SECONDS);
      shown.x += offset.x * weight;
      shown.z += offset.z * weight;
      shown.time += offset.time * weight;
    }
    while (this.offsets.length && this.offsets[0].left <= 0) this.offsets.shift();
    return shown;
  }
}

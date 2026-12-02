import { expect, it, vi } from 'vitest';
import { NET, type ServerMessage } from '@oilrig/shared';
import { makeWorld, who } from './helpers.ts';

it('sends rounded changes to sparse clients and restores a full baseline after a skipped tick or a join', async () => {
  const world = await makeWorld();
  vi.useFakeTimers();
  const socket = () => {
    const snapshots: Extract<ServerMessage, { type: 'snapshot' }>[] = [];
    let skip = false;
    return {
      snapshots,
      skipNext() {
        skip = true;
      },
      send: () => {},
      close: () => {},
      sendRaw(json: string) {
        const m = JSON.parse(json) as ServerMessage;
        if (m.type === 'snapshot') {
          if (skip) {
            skip = false;
            return false;
          }
          snapshots.push(m);
        }
        return true;
      },
    };
  };
  const watcher = socket();
  const legacy = socket();
  const tick = () => vi.advanceTimersByTime(1000 / NET.snapshotHz);
  try {
    world.join(watcher, who('Watcher'), true);
    const member = world.join(legacy, who('Legacy'));
    const agent = world.addAgent('Walker', [1, 2, 3], 0);
    world.start();
    tick();
    expect(watcher.snapshots.at(-1)?.players).toHaveLength(3);
    world.setAgentPose(agent, [1.0001, 2, 3], 0, 0, 0, true);
    tick();
    expect(watcher.snapshots.at(-1)?.players).toHaveLength(0);
    expect(legacy.snapshots.at(-1)?.players).toHaveLength(3);
    world.setAgentPose(agent, [1, 2, 3], 0.5, 0, 0, true);
    tick();
    expect(watcher.snapshots.at(-1)?.players.map(p => p.yaw)).toEqual([0.5]);
    watcher.skipNext();
    world.setAgentPose(agent, [2, 2, 3], 0.5, 0, 0, true);
    tick();
    tick();
    expect(watcher.snapshots.at(-1)?.players).toHaveLength(3);
    expect(watcher.snapshots.at(-1)?.players.find(p => p.id === agent.info.id)?.p).toEqual([2, 2, 3]);
    const replacement = socket();
    world.join(replacement, who('Watcher'), true);
    tick();
    expect(replacement.snapshots.at(-1)?.players).toHaveLength(3);
    tick();
    expect(replacement.snapshots.at(-1)?.players).toHaveLength(0);
    // An observer can see a reliable leave and join between two snapshots.
    world.disconnect(member, legacy);
    world.join(socket(), who('Legacy'));
    tick();
    expect(replacement.snapshots.at(-1)?.players.map(p => p.id)).toEqual([member.info.id]);
  } finally {
    world.stop();
    vi.useRealTimers();
  }
});

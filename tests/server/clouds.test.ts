import { cloudsAfter, EnvMsg, WelcomeMsg } from '@oilrig/shared';
import { expect, it } from 'vitest';
import { member, Player, server } from './helpers.ts';

it('shares the active cloud layer with late arrivals and starts fresh after an idle period', async () => {
  const early = await member('Early'), late = await member('Late');
  const [a, welcome] = await Player.join(early);
  const zero = { x: 0, z: 0, time: 0 };
  expect(WelcomeMsg.parse(welcome).clouds).toEqual(zero);
  // Pausing the sun must not pause the wind.
  a.send({ type: 'setenv', rate: 0 });
  await a.next('envctl', m => m.clock.rate === 0);
  const first = EnvMsg.parse(await a.next('env'));
  expect(first.clouds.time).toBeGreaterThan(0);
  expect(Math.hypot(first.clouds.x, first.clouds.z)).toBeGreaterThan(0);
  expect(first.weather).not.toHaveProperty('clouds');

  const [b, arrival] = await Player.join(late);
  expect(WelcomeMsg.parse(arrival).clouds.time).toBeGreaterThanOrEqual(first.clouds.time);
  const next = await b.next('env');
  const same = await a.next('env', m => m.t === next.t);
  expect(next.clouds).toEqual(same.clouds);
  expect(next.clouds.time).toBeGreaterThan(first.clouds.time);
  const after = await b.next('env', m => m.t > next.t);
  expect(after.clouds).toEqual(cloudsAfter(next.clouds, after.weather, (after.t - next.t) / 1000));

  a.close();
  b.close();
  await Promise.all([a.closed, b.closed]);
  await expect.poll(() => server.runtime!.world.humanCount).toBe(0);
  server.checkIdle();
  expect(server.running).toBe(false);
  const [back, fresh] = await Player.join(early);
  expect(fresh.clouds).toEqual(zero);
  back.close();
});

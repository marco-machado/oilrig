import { Euler, Quaternion, type Scene, Timer, Vector3 } from 'three/webgpu';
import { bodyToWorld, DIMS, PLAYER, type Vec3, type WeatherState, carPanel, celestialAt, elevatorPanels, elevatorPose, gateOpen, inCar, seatPosition, seatedFeet } from '@oilrig/shared';
import { hideLoading } from '../loading.ts';
import type { Interactable } from '../player/player.ts';
import { touchFov } from '../player/touch.ts';
import { lampLightAt } from '../render/localLight.ts';
import type { createPipeline } from '../render/pipeline.ts';
import { saveScreenshot } from '../screenshot.ts';
import { U } from '../state.ts';
import { cabinPose, flightMode, flightReadout, soundRotors, swayPose, touchState } from '../world/drone.ts';
import type { Game } from './game.ts';
import { promptFor } from './interact.ts';
import { RING } from './stage.ts';

/** The frame loop: one call advances the shared simulations, the player and the scene, and renders. */
export function createFrame(g: Game, pipeline: ReturnType<typeof createPipeline>) {
  const { atmosphere, avatars, camera, controls, dbg, doors, drone, dynRes, furniture, interior, labels, lamps, lampsAround, layout, lights, ocean, off, prof, props, rain, renderer, sound, sw, tender } =
    g.stage;
  const seat = g.seat;
  const chase = g.chase;
  const chaseAt = new Vector3();
  /** Where this player's own figure stands, for the view from behind. */
  const selfWalk = { p: [0, 0, 0] as Vec3, yaw: 0, pitch: 0, gait: g.player.gait };
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  const timer = new Timer();
  timer.connect(document);
  let introAngle = 0.6;
  let parkedKey = '';
  let renderedScale = dynRes.scale;
  const lampProbe = new Vector3();
  const sunDir = new Vector3();
  const listenerFwd = new Vector3();
  const listenerUp = new Vector3();
  /** The seated view: the cabin's attitude, the look around it, and the rotor shake. */
  const bodyQ = new Quaternion();
  const viewQ = new Quaternion();
  const shakeQ = new Quaternion();
  const bodyE = new Euler();
  const viewE = new Euler();
  const shakeE = new Euler();
  let uiTick = 0;
  // Kept between frames, so a frame does not build them again.
  let fixedWeather: WeatherState | null = null;
  let celestialAtMs = NaN;
  let celestial!: ReturnType<typeof celestialAt>;
  const gatesOpen: boolean[] = DIMS.ELEVATOR.stops.map(() => false);
  const liftCentre: [number, number, number] = [(DIMS.ELEVATOR.x0 + DIMS.ELEVATOR.x1) / 2, 0, (DIMS.ELEVATOR.z0 + DIMS.ELEVATOR.z1) / 2];
  const seated = new Map<string, { position: Vec3; yaw: number; pitch: number; roll: number }>();
  const stats = { frames: 0, gpuReady: false };
  /** Whoever the doors' sensors can see from this browser: its own player, when on foot. */
  const onFoot: Vec3[] = [];
  const liftTargets: Interactable[] = elevatorPanels().map((p) => ({ id: `lift-call-${p.stop}`, point: p.position, reach: 2.6, facing: 0.6 }));

  const frame = () => {
    const { net, player, ui } = g;
    prof.beginFrame();
    timer.update();
    const rawDt = timer.getDelta();
    const dt = Math.min(rawDt, 0.1);
    ui.handleGamepad(controls.pollGamepad());
    /** Played by the on-screen controls, not by a gamepad on the same device. */
    const byTouch = !!g.touch && !controls.usingGamepad;
    let prompt: string | null = null;
    g.simTime += dt;
    const simTime = g.simTime;
    U.time.value = simTime;

    const realNow = g.now();
    const renderT = realNow - 110;
    const gms = g.gameNow(realNow, simTime);
    // Weather: the server's (eased between its once-a-second updates) or the local one.
    const target = g.online && g.serverWeather ? g.serverWeather : g.localWeather.sample(gms, Date.now());
    if (!g.shownWeather) g.shownWeather = { ...target };
    else {
      const k = Math.min(1, dt * 1.5);
      const sw0 = g.shownWeather;
      for (const key of ['cloudCover', 'cloudDensity', 'rain', 'fog', 'windSpeed', 'waveHeight', 'storminess'] as const) sw0[key] += (target[key] - sw0[key]) * k;
      let dd = target.windDirection - sw0.windDirection;
      if (dd > 180) dd -= 360;
      if (dd < -180) dd += 360;
      sw0.windDirection = (sw0.windDirection + dd * k + 360) % 360;
      sw0.kind = target.kind;
    }
    const weather: WeatherState = dbg.weather ? Object.assign((fixedWeather ??= { ...g.shownWeather }), g.shownWeather, dbg.weather) : g.shownWeather;
    // The sky's geometry changes only with the game clock, which a fixed hour stops.
    if (gms !== celestialAtMs) {
      celestialAtMs = gms;
      celestial = celestialAt(gms);
    }

    // Elevator: the car and the gates follow the shared timeline; riders move with the car.
    prof.begin('elevator');
    if (!g.online) {
      g.localLift.update(Date.now());
      g.liftState = g.localLift.state;
    }
    const liftNow = elevatorPose(g.liftState, realNow);
    for (let i = 0; i < gatesOpen.length; i++) gatesOpen[i] = gateOpen(liftNow, i);
    sw.setElevator(liftNow.y, gatesOpen);
    if (g.joined) player.ride(g.carY, liftNow.y);
    if (liftNow.phase !== g.liftPhase) {
      if (liftNow.phase === 'closing' || liftNow.phase === 'opening') {
        const { door, z0 } = DIMS.ELEVATOR;
        const position: Vec3 = [(door.x0 + door.x1) / 2, liftNow.y + 1.2, z0];
        if (liftNow.phase === 'opening' && g.liftPhase === 'travel') sound.ringElevator('chime', position);
        sound.ringElevator(liftNow.phase === 'closing' ? 'close' : 'open', position);
      }
      g.liftPhase = liftNow.phase;
    }
    g.carY = liftNow.y;
    if (g.calling && (performance.now() > g.calling.until || (liftNow.stop === g.calling.stop && liftNow.phase !== 'closing'))) g.calling = null;
    liftCentre[1] = liftNow.y + 1.2;
    sound.runElevator(dt, liftCentre, liftNow.phase === 'travel');
    prof.end('elevator');

    // Drone schedule (offline) and pose.
    prof.begin('drone');
    if (!g.online && !dbg.drone) {
      g.localDrone.update(Date.now());
      if (g.localDrone.state !== g.droneState) seat.set(g.localDrone.state, [...g.localCrew.seats], g.joined);
    }
    const parked = g.droneState.phase === 'landed' ? `${g.droneState.from.join(',')},${g.droneState.padYaw}` : '';
    if (parked !== parkedKey) {
      parkedKey = parked;
      sw.setDrone(parked ? { position: g.droneState.from, yaw: g.droneState.padYaw } : null);
    }
    prof.end('drone');

    // The player: walking, or seated in the drone (and flying it from the pilot's seat).
    prof.begin('player');
    if (dbg.camera) {
      camera.position.set(dbg.camera.position[0], dbg.camera.position[1], dbg.camera.position[2]);
      camera.lookAt(dbg.camera.target[0], dbg.camera.target[1], dbg.camera.target[2]);
    } else if (!g.joined) {
      introAngle += dt * 0.03;
      camera.position.set(6 + Math.cos(introAngle) * 105, 34, Math.sin(introAngle) * 105);
      camera.lookAt(6, 14, 0);
    } else if (player.seated && seat.mine !== null) {
      if (controls.takeView()) chase.toggle();
      const input = controls.sampleFlight(dt, seat.mine === 0 && !seat.autopilot, seat.flight?.yaw);
      seat.pilot(dt, input);
      const pose = seat.current(realNow, renderT);
      if (input.interact) seat.climbOut(pose);
      if (player.seated && seat.mine !== null) {
        // The seat follows the cabin's bank and pitch (and its hover sway), and so does the
        // view: strapped in, the pilot sees the horizon tilt. Looking out of the cabin, that
        // is a share of the real lean (cabinPose), the same one the drone is drawn with below.
        const swayed = swayPose(pose, simTime, weather.windSpeed);
        const shown = chase.on ? swayed : cabinPose(swayed);
        const eye = bodyToWorld(shown.position, DIMS.DRONE.cameras[seat.mine], shown);
        const speed = Math.hypot(shown.velocity[0], shown.velocity[2]);
        player.teleport(seatedFeet(shown, seat.mine));
        if (chase.on) {
          // From behind: the camera swings round the drone with the view, above its roof, so
          // the drone sits low in the picture with the way ahead over it.
          const behind = chase.trail.update(shown.velocity, dt);
          chase.place(camera, chaseAt.set(shown.position[0] + behind.x, shown.position[1] + behind.y + DIMS.DRONE.body.roof + 0.6, shown.position[2] + behind.z), seat.viewYaw(pose), clamp(seat.viewPitch() - 0.2, -1.35, 0.5), 14, dt, true);
        } else {
          camera.position.set(eye[0], eye[1], eye[2]);
          bodyQ.setFromEuler(bodyE.set(shown.pitch, shown.yaw, shown.roll, 'YXZ'));
          viewQ.setFromEuler(viewE.set(seat.viewPitch(), seat.viewYaw(pose) - shown.yaw, 0, 'YXZ'));
          camera.quaternion.copy(bodyQ).multiply(viewQ);
        }
        // A touch of rotor shake in the cabin, and a wider view at speed.
        if (!shown.grounded && !chase.on) {
          const shake = 0.0012 * Math.min(1, shown.rotor) * (0.6 + 0.4 * Math.min(1, speed / 15));
          shakeE.set(Math.sin(simTime * 61) * shake, Math.sin(simTime * 47 + 1) * shake, Math.sin(simTime * 53 + 2) * shake);
          camera.quaternion.multiply(shakeQ.setFromEuler(shakeE));
        }
        g.fovKick += ((shown.grounded ? 0 : 7 * Math.min(1, speed / DIMS.DRONE.maxSpeed)) - g.fovKick) * Math.min(1, dt * 3);
      }
      ui.setPrompt(null);
    } else {
      g.fovKick += (0 - g.fovKick) * Math.min(1, dt * 3);
      // What can be operated from here: elevator buttons, the drone if it is landed.
      const targets = [...liftTargets];
      if (inCar(liftNow.y, player.position)) targets.push({ id: 'lift-car', point: carPanel(liftNow.y), reach: 2.4, facing: 0.35 });
      const dp = seat.last;
      if (dp && dp.visible && dp.grounded && g.crew.some((c) => c === null)) targets.push({ id: 'drone', point: [dp.position[0], dp.position[1] + 1.6, dp.position[2]], reach: DIMS.DRONE.boardReach + 2, facing: 0.45 });
      player.targets = targets;
      if (controls.takeView()) chase.toggle();
      player.update(dt);
      if (g.respawnTimer > 0) {
        g.respawnTimer -= dt;
        if (g.respawnTimer <= 0) {
          player.teleport(layout.respawn.position, layout.respawn.yaw);
          if (g.online) net.send({ type: 'respawn' });
          player.frozen = false;
          ui.setFade(false);
        }
      }
      prompt = promptFor(g, player.focus, liftNow);
      // The on-screen controls say it beside their Use key.
      ui.setPrompt(byTouch ? null : prompt);
    }
    // Also run on the exact frame of disembarkation or respawn.
    if (chase.on && g.joined && !dbg.camera && !player.seated) {
      player.feet.toArray(selfWalk.p);
      selfWalk.yaw = controls.yaw;
      selfWalk.pitch = controls.pitch;
      chase.place(camera, chaseAt.set(camera.position.x, camera.position.y + 0.3, camera.position.z), controls.yaw, clamp(controls.pitch, -1.35, 1.2), 3.4, dt, false);
    }
    const fovBase = g.touch ? touchFov(g.baseFov, camera.aspect) : g.baseFov;
    const fovNow = Math.round((fovBase + g.fovKick) * 10) / 10;
    if (fovNow !== camera.fov) {
      camera.fov = fovNow;
      camera.updateProjectionMatrix();
    }
    prof.end('player');

    // Draw the drone and update the instruments for whoever sits in it.
    prof.begin('drone');
    const dpose = seat.current(realNow, renderT);
    seat.last = dpose;
    const swayedPose = swayPose(dpose, simTime, weather.windSpeed);
    const shownPose = player.seated && seat.mine !== null && !chase.on ? cabinPose(swayedPose) : swayedPose;
    const under = dpose.visible ? g.ground(dpose.position) : null;
    if (dpose.visible) {
      // Out on the ring where the spray billows, beyond the landing light's spot under the drone.
      let e = 0;
      for (const [dx, dz] of RING) e += lampLightAt(lamps, lampProbe.set(dpose.position[0] + dx * 2, (under ?? 0) + 0.8, dpose.position[2] + dz * 2));
      drone.sprayLamplight = e / RING.length;
    }
    const mode = flightMode(dpose, dpose.grounded, !!seat.flight?.spooling, !!seat.autopilot);
    drone.update(shownPose, dt, under, g.crew.some((c) => c !== null), mode);
    // Keep free look unobstructed. Facing forward, whoever cannot see the whole of the pilot's
    // display (on a narrow screen, or looking up from it) gets a readout instead.
    const seatIndex = player.seated ? seat.mine : null;
    const aboard = seatIndex !== null;
    // A touch screen has a readout of its own, in reach of the eye and clear of the thumbs.
    const summary = aboard && !byTouch && !chase.on && Math.abs(seat.viewPitch()) < 0.45
      && Math.cos(seat.viewYaw(dpose) - dpose.yaw) > 0.8
      && !drone.manta?.displayFits(camera);
    seat.overlay.set(aboard && !byTouch && (chase.on || summary) ? flightReadout(g, dpose, under, mode) : null, summary, controls.usingGamepad);
    prof.end('drone');

    prof.begin('net');
    if (g.joined && g.online && realNow - g.lastPose >= net.poseIntervalMs) {
      g.lastPose = realNow;
      const s = player.motor.state;
      net.send({ type: 'pose', seq: g.poseSeq++, p: [...s.position], v: [player.velocity.x, s.velocity[1], player.velocity.z], yaw: controls.yaw, pitch: controls.pitch, grounded: s.grounded });
      if (seat.flight) {
        const fp = seat.flight.pose;
        net.send({ type: 'drone', p: fp.position, v: fp.velocity, yaw: fp.yaw, pitch: fp.pitch, roll: fp.roll, rotor: fp.rotor,
          motorRpm: fp.motorRpm, skidCompression: fp.skidCompression, grounded: seat.flight.grounded });
      }
    }
    prof.end('net');

    prof.begin('audio');
    camera.getWorldDirection(listenerFwd);
    const heading = (Math.atan2(listenerFwd.x, -listenerFwd.z) * 180) / Math.PI; // -z is north
    ui.setHeading(heading);
    g.touch?.update(touchState(aboard ? flightReadout(g, dpose, under, mode) : null, prompt, heading));
    listenerUp.set(0, 1, 0).applyQuaternion(camera.quaternion);
    sound.setListener(camera.position, listenerFwd, listenerUp);
    const inCabin = player.seated && !chase.on;
    const indoors = g.joined && (player.seated ? inCabin : player.indoors);
    soundRotors(sound, dt, dpose, { aboard: player.seated, inCabin, indoors });
    sound.update(dt, {
      heightAboveSea: camera.position.y - PLAYER.eyeHeight,
      windSpeed: weather.windSpeed,
      waveHeight: weather.waveHeight,
      rain: weather.rain,
      indoors,
      inCabin,
      slipstream: player.seated ? Math.hypot(...dpose.velocity) : 0,
    });
    prof.end('audio');

    prof.time('atmosphere', () => {
      const clouds = g.clouds.advance(dt, realNow, weather);
      atmosphere.update(dt, camera.position, celestial, weather, lampsAround(camera.position), clouds);
    });
    g.updatePlatform(liftNow);
    if (!off.has('probes')) {
      const baked = prof.time('interior', () => interior.update(sunDir.fromArray(celestial.sunDirection), weather.cloudCover, U.nightLights.value, atmosphere.sun.shadow.intensity));
      if (baked) prof.note(baked);
    }
    if (!off.has('ocean')) prof.time('ocean', () => ocean.update(g.online ? realNow / 1000 : simTime, dt, weather.windDirection));
    prof.time('tender', () => tender.update(dt, camera.position));
    prof.begin('world');
    furniture.update(simTime);
    props.update();
    lights.update(simTime);
    // The sliding doors: open where the server says so, or where this browser's own sensor sees
    // its player (sooner than the server's word arrives; offline, the only sensor there is).
    onFoot.length = 0;
    if (g.joined && !player.seated) onFoot.push(player.position);
    for (const c of g.doorSensors.update(performance.now(), onFoot, (id) => g.doorsNear.has(id))) {
      if (c.open) g.doorsNear.add(c.id);
      else g.doorsNear.delete(c.id);
    }
    for (const d of layout.doors) doors.setOpen(d.id, g.doorsNear.has(d.id) || (g.online && g.doorsSaid.get(d.id) === true));
    doors.update(dt);
    rain.update(drone.group.visible ? drone.group.matrixWorld : null);
    prof.end('world');
    prof.time('avatars', () => {
      seated.clear();
      for (let i = 0; i < g.crew.length; i++) {
        const id = g.crew[i];
        if (id && id !== g.selfId) seated.set(id, { position: seatPosition(shownPose, i, -DIMS.DRONE.seatedHips), yaw: shownPose.yaw, pitch: shownPose.pitch, roll: shownPose.roll });
      }
      avatars.update(g.now(), dt, seated);
      avatars.arrangeCrewLabels(seated, camera, aboard, chase.on);
      avatars.showSelf(
        g.selfColor,
        !chase.on || !g.joined || dbg.camera || (seatIndex === null && chase.close)
          ? null
          : seatIndex !== null
            ? { seat: { position: seatPosition(shownPose, seatIndex, -DIMS.DRONE.seatedHips), yaw: shownPose.yaw, pitch: shownPose.pitch, roll: shownPose.roll } }
            : selfWalk,
        dt,
      );
    });
    prof.time('ui', () => {
      ui.setClock(celestial.localHour, celestial.sunElevation);
      ui.setPosition(aboard ? dpose.position : player.position);
      ui.setWeather(weather);
      if (++uiTick % 15 === 0) {
        ui.setEnv({
          hour: celestial.localHour,
          rate: dbg.hour === undefined ? g.clock.rate : dbg.timeScale,
          weatherMode: dbg.weather?.kind ?? (g.online ? g.weatherMode : g.localWeather.mode),
          online: g.online,
          by: g.envBy,
        });
        if (ui.perfOpen) ui.setPerf(prof.report(), prof.history());
      }
    });

    // A resolution change resizes every post-processing target in this render.
    if (dynRes.scale !== renderedScale) {
      prof.note(`resolution ${renderedScale}→${dynRes.scale}`);
      renderedScale = dynRes.scale;
    }
    // Where the sea covers the sky in this render the sky is not shaded. Only here: the
    // environment map and the probe bakes (earlier in the frame) see the sky without the sea.
    atmosphere.sky.hiddenBelow.value = off.has('ocean') ? -2 : ocean.coversBelow(camera.position.y);
    prof.time('render', () => pipeline.render());
    atmosphere.sky.hiddenBelow.value = -2;
    if (g.shotWanted) {
      g.shotWanted = false;
      saveScreenshot(renderer.domElement).then(
        (name) => ui.screenshotTaken(name),
        (err: Error) => ui.addChat({ system: `Screenshot failed: ${err.message}`, notice: 'reply' }),
      );
    }
    // Only the avatars carry CSS labels: traversing them alone is much cheaper than the scene.
    if (!off.has('labels')) prof.time('labels', () => labels.render(avatars.group as unknown as Scene, camera));
    stats.frames++;
    dynRes.update(rawDt * 1000, simTime);
    prof.resolutionScale = dynRes.scale;
    prof.endFrame();
    if (stats.frames === 3) hideLoading();
  };

  return { frame, stats };
}

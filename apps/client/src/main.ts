import { REVISION } from 'three/webgpu';
import { U } from './state.ts';
import { UI } from './ui/ui.ts';
import { showFatal } from './ui/fatal.ts';
import { Player } from './player/player.ts';
import { TouchControls, wantsTouchControls } from './player/touch.ts';
import { reportRefused } from './refused.ts';
import { createPipeline } from './render/pipeline.ts';
import { isPhone } from './render/quality.ts';
import { hideLoading, setLoading } from './loading.ts';
import { createFrame } from './game/frame.ts';
import { Game } from './game/game.ts';
import { interact } from './game/interact.ts';
import { createNet } from './game/messages.ts';
import { precompile } from './game/precompile.ts';
import { Session } from './game/session.ts';
import { buildStage } from './game/stage.ts';
import { DroneSeat } from './world/drone.ts';

/**
 * Starts the game: builds the stage, wires the parts of the game together (they find each other
 * through the Game), compiles the first frame's shaders and starts the frame loop.
 */
async function boot() {
  const app = document.getElementById('app')!;
  if (!('gpu' in navigator)) {
    hideLoading();
    // A phone or tablet gets WebGPU with its system, not by changing browser.
    const needs = isPhone()
      ? 'On iPhone and iPad that takes iOS or iPadOS 26 or later, in any browser; on Android, a current Chrome on Android 12 or later.'
      : 'Use a current Chrome or Edge, or Safari 26+.';
    showFatal(app, 'Oilrig needs WebGPU.', `This browser does not offer it. ${needs}`);
    reportRefused('no-api');
    return;
  }
  const stage = await buildStage(app);
  if (!stage) return;
  const { avatars, camera, controls, dbg, doors, drone, furniture, labels, layout, platform, prof, renderer, scene, sound, sw, tender } = stage;

  const g = new Game(stage);
  g.seat = new DroneSeat(g);
  g.session = new Session(g);
  const ui = (g.ui = new UI(g.session.uiHandlers(), stage.settings, dbg.name));
  ui.mount(g.seat.overlay.root);
  const player = (g.player = new Player(sw, layout, camera, controls, {
    onFootstep: (surface, run, left) => sound.footstep(surface, run, 1, left),
    onLand: (surface, speed) => sound.footstep(surface, true, Math.min(2, speed / 4)),
    onInteract: (id) => interact(g, id),
    onFellInSea: () => {
      ui.setFade(true);
      player.frozen = true;
      g.respawnTimer = 0.8;
    },
  }));
  g.net = createNet(g);

  const openChat = () => {
    // Close the tablet so the HUD can receive focus before opening chat.
    ui.setTabletOpen(false);
    ui.openChat();
    controls.release();
  };
  // A touch screen: the on-screen sticks and keys, and no pointer lock (see Controls.touch).
  if (wantsTouchControls()) {
    const touch = (g.touch = new TouchControls(controls, renderer.domElement, {
      onMenu: () => controls.release(),
      onChat: openChat,
      onPhoto: () => (g.shotWanted = true),
    }));
    controls.touch = true;
    document.documentElement.classList.add('is-touch');
    ui.mount(touch.root);
    ui.setTouch(touch.news);
  }

  controls.onDeviceChange = (gamepad) => {
    ui.setGamepad(gamepad);
    if (g.touch) {
      document.documentElement.classList.toggle('is-touch', !gamepad);
      g.touch.setActive(!gamepad && controls.locked && g.joined);
    }
  };
  controls.onModeChange = (mode) => {
    if (mode === 'idle') ui.togglePlayers(false);
    ui.setTabletOpen(mode === 'idle' && g.joined && !ui.chatOpen);
    ui.setMouseMode(mode);
    g.touch?.setActive(mode === 'touch' && g.joined && !controls.usingGamepad);
  };
  renderer.domElement.addEventListener('click', () => {
    if (!g.joined || ui.overlayVisible) return;
    // A thumb lifting from the stick under the menu or the chat is not a tap on the world.
    if (g.touch?.endedPlay) return;
    if (ui.chatOpen) ui.closeChat();
  });
  document.addEventListener('keydown', (e) => {
    if (!g.joined || ui.overlayVisible) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if (ui.tabletOpen && e.code === 'Enter') return;
    if (e.code === 'KeyT' || e.code === 'Enter') {
      e.preventDefault();
      openChat();
    }
    if (e.code === 'KeyL' && !e.repeat && !ui.tabletOpen && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      ui.togglePlayers(true);
    }
    if (e.code === 'KeyP' && !e.repeat) {
      e.preventDefault();
      g.shotWanted = true;
    }
  });
  document.addEventListener('keyup', (e) => {
    if (e.code === 'KeyL') ui.togglePlayers(false);
  });
  window.addEventListener('blur', () => ui.togglePlayers(false));

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    labels.setSize(window.innerWidth, window.innerHeight);
  });

  const pipeline = createPipeline(renderer, scene, camera, stage.q, stage.rain);

  await setLoading('Compiling shaders…', 0.65);
  if (Number.parseInt(REVISION, 10) >= 187) await precompile(g, pipeline);
  else await renderer.compileAsync(scene, camera);
  await setLoading('Warming up the ocean and lighting…', 0.9);
  const { frame, stats } = createFrame(g, pipeline);
  (window as unknown as Record<string, unknown>).__oilrig = {
    stats,
    perf: prof,
    camera,
    player,
    renderer,
    doors,
    sound,
    layout,
    avatars,
    U,
    drone,
    tender,
    furniture,
    sw,
    platform,
    lift: platform.lift,
    droneState: () => g.droneState,
    crew: () => g.crew,
    flight: () => g.seat.flight,
    liftState: () => g.liftState,
    localLift: g.localLift,
    dbg,
    interact: (id: string) => interact(g, id),
    clock: () => g.clock,
    controls,
    ui,
    weatherMode: () => (g.online ? g.weatherMode : g.localWeather.mode),
  };
  ui.showJoin();
  g.session.startServerCheck();
  if (dbg.camera) ui.hideOverlay();

  renderer.setAnimationLoop(frame);
}

boot().catch((err) => {
  console.error(err);
  hideLoading();
  const app = document.getElementById('app');
  if (app) showFatal(app, 'Oilrig could not start.', String(err?.message ?? err), true);
});

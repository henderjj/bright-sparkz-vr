#!/usr/bin/env node
/**
 * Headless XR smoke test for the starter.
 *
 * Drives the IWSDK managed browser (an emulated Meta Quest 3, through IWER,
 * IWSDK's browser-based XR emulator) with the @iwsdk/cli surface:
 *
 *  0. enters an immersive session, picks Play solo on the start screen with
 *     a controller ray, and works the game menu (Y) with the ray;
 *  1. checks this player's own hands are drawn and posed by the controller
 *     (flat, fist, point, thumbs-up);
 *  1b. walks with the thumbstick from off the room's centre and checks the
 *     head stops at the table and the wall, then snap turns about the head,
 *     pulls the player along by the grip, and jumps across the table;
 *  1c. picks a character height and seated play and checks the eyes and
 *     hands are raised to it;
 *  2. checks the 90 Hz request ran and the platform report (spike S8);
 *  3. drives the car with the trigger, and lets it coast to a stop;
 *  4. drives too fast into a bend: the car slides, sparks and comes off, a
 *     ring marks the place, and it settles on the table;
 *  5. lifts the car out by hand, sees the ghost car over the slot, drops it
 *     in, drops it beside the track, and restarts from the game menu;
 *  6. switches to tracked hands (spike S9) and picks the car up with a pinch;
 *  7. checks the perf CSV has rows, then re-enters XR with the frame-rate
 *     API removed, as desktop Chrome and Edge over Link may have it, and
 *     checks the game measures the refresh rate instead; IWSDK's controller
 *     models never loaded and no console errors were logged.
 *
 * Add a numbered step for each feature you add (see the building skill in
 * .claude/skills/), with a screenshot where it helps a review.
 *
 * Usage: npm run test:xr   (starts the dev runtime headless if needed)
 * Exit code 0 = all checks passed. Screenshots go to artifacts/.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

const CLI = fileURLToPath(new URL('../node_modules/@iwsdk/cli/dist/cli.js', import.meta.url));
const ROOT = fileURLToPath(new URL('..', import.meta.url));

// CLI calls and page evaluations go through a worker thread that keeps the
// CLI loaded and one browser connection open (see scripts/iwsdk-worker.mjs);
// a fresh process per call cost about a second each. IWSDK_SPAWN=1 goes back
// to a process per call.
const shared = new SharedArrayBuffer(8 + 32 * 1024 * 1024);
const header = new Int32Array(shared, 0, 2);
const worker = process.env.IWSDK_SPAWN
  ? null
  : new Worker(new URL('./iwsdk-worker.mjs', import.meta.url), { workerData: { root: ROOT, shared } });
worker?.unref();

/**
 * An error from the emulated browser no longer answering (a command timing
 * out, an empty or garbled reply, the page gone), as opposed to a check
 * failing. If one stops the test before any check has failed, the script
 * exits with STALLED, and CI runs it once more (.github/workflows/ci.yml).
 */
const STALLED = 75;
const BROWSER_GONE =
  /evaluation timed out|browser_command_timeout|browser_not_launched|browser_relaunched|outcome_unknown|automation is not available|managed application page|frame is unavailable|has been closed|Target closed/i;
function stalled(message) {
  return Object.assign(new Error(message), { stalled: true });
}

/** Sends a request to the worker and waits for its answer: { stdout } or { error }. */
function ask(request) {
  Atomics.store(header, 0, 0);
  worker.postMessage(request);
  if (Atomics.wait(header, 0, 0, 300000) === 'timed-out') throw stalled(`no answer to ${JSON.stringify(request)} in 300 s`);
  const text = new TextDecoder().decode(new Uint8Array(shared, 8, Atomics.load(header, 1)).slice());
  return JSON.parse(text);
}

// Mirrors src/sim/play-area.ts.
const TABLE = { x: 0, z: -1.25, height: 0.8, halfW: 1.6, halfD: 0.8 };
const TRIGGER = 0; // gamepad button indices
const SQUEEZE = 1;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function iwsdk(args, input) {
  // A screenshot waits for the page to draw; on a runner drawing a frame or
  // more a second, one has outlasted the browser's 27 s limit and left the
  // page stuck (Track & Barrel VR, 31 October 2026). Screenshots are
  // pictures, not checks: skip them well before the page is that slow.
  if (args[1] === 'screenshot' && slowestFrameMs() > 400) {
    console.log(`      (no screenshot for ${args.at(-1)}: the page is drawing a frame every ${Math.round(slowestFrameMs())} ms)`);
    return null;
  }
  const argv = [CLI, ...args];
  if (input !== undefined) argv.push('--input-json', JSON.stringify(input));
  let stdout;
  let stderr = '';
  if (worker) {
    const reply = ask({ kind: 'cli', argv: argv.slice(1) });
    if (reply.error) {
      const message = `iwsdk ${args.join(' ')}: ${reply.error}`;
      throw BROWSER_GONE.test(reply.error) ? stalled(message) : new Error(message);
    }
    stdout = reply.stdout;
    stderr = reply.stderr ?? '';
  } else
    try {
      stdout = execFileSync(process.execPath, argv, {
        cwd: ROOT,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: 32 * 1024 * 1024,
      });
    } catch (error) {
      stdout = error.stdout ?? '';
      stderr = error.stderr ?? '';
    }
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    // A screenshot is a picture for people to look at, not a check: on a slow
    // runner one has failed with the page still working, so say so and go on.
    if (args[1] === 'screenshot') {
      console.log(`      (no screenshot for ${args.at(-1)}: ${`${stdout}${stderr}`.replace(/\s+/g, ' ').slice(0, 600)})`);
      return null;
    }
    throw stalled(`iwsdk ${args.join(' ')}: unparseable output\n${stdout}${stderr ? `\nstderr: ${stderr.slice(0, 2000)}` : ''}`);
  }
  if (!parsed.ok) {
    if (args[1] === 'screenshot') {
      console.log(`      (no screenshot for ${args.at(-1)}: ${JSON.stringify(parsed.error).slice(0, 600)})`);
      return null;
    }
    const message = `iwsdk ${args.join(' ')} failed: ${JSON.stringify(parsed.error)}`;
    throw BROWSER_GONE.test(message) ? stalled(message) : new Error(message);
  }
  return parsed.data;
}

/** Evaluate an expression in the app frame (needs --allow-browser-automation). */
function evalInApp(expression) {
  if (worker) {
    let reply = ask({ kind: 'eval', expression });
    // Straight after a screenshot that timed out, the page can still be busy
    // and an evaluation through the CLI comes back empty: try again.
    for (let retry = 0; retry < 6 && !reply.error && !reply.stdout; retry++) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000);
      reply = ask({ kind: 'eval', expression });
    }
    if (reply.error) {
      const message = `evaluating ${expression.slice(0, 80)}: ${reply.error}`;
      throw BROWSER_GONE.test(reply.error) ? stalled(message) : new Error(message);
    }
    if (!reply.stdout) throw stalled(`evaluating ${expression.slice(0, 80)}: no answer`);
    const data = JSON.parse(reply.stdout);
    if (!data.ok) throw new Error(`iwsdk browser run failed: ${JSON.stringify(data.error)}`);
    return data.data.result?.value ?? data.data.result;
  }
  const file = 'artifacts/.eval.mjs';
  writeFileSync(
    `${ROOT}/${file}`,
    `export default async function run({ page, frame }) {\n` +
      `  const target = frame ?? page;\n` +
      `  return await target.evaluate(() => (${expression}));\n}\n`,
  );
  try {
    const data = iwsdk(['browser', 'run', file, '--timeout', '20000']);
    return data.result?.value ?? data.result;
  } finally {
    rmSync(`${ROOT}/${file}`, { force: true });
  }
}

const results = [];
function check(name, pass, detail) {
  results.push({ name, pass });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!pass && process.env.GITHUB_ACTIONS) {
    // An annotation shows on the run summary without needing the full log.
    console.log(`::error title=XR check failed::${name}${detail ? ` (${detail})` : ''}`.replace(/\r?\n/g, ' '));
  }
}

async function waitFor(label, fn, timeoutMs = 60000, intervalMs = 500) {
  // Timeouts are set for a page drawing a few frames a second; on a runner
  // drawing slower than that (software rendering, up to a second a frame),
  // allow proportionally longer.
  const deadline = Date.now() + timeoutMs * Math.min(4, Math.max(1, slowestFrameMs() / 300));
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(intervalMs);
  }
  const message = `Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`;
  throw lastError?.stalled ? stalled(message) : new Error(message);
}

/**
 * Controller poses are in the XR origin's space; the origin can drift from the
 * world origin (locomotion), so convert world targets into it.
 */
function toOrigin(p) {
  const o = evalInApp('window.__debug.world.player.position.toArray()');
  return { x: p[0] - o[0], y: p[1] - o[1], z: p[2] - o[2] };
}

const fmt = (p) => p.map((v) => v.toFixed(3)).join(', ');
const onTable = (p) =>
  Math.abs(p[0] - TABLE.x) < TABLE.halfW && Math.abs(p[2] - TABLE.z) < TABLE.halfD && p[1] > TABLE.height && p[1] < TABLE.height + 0.1;

async function ensureRuntime() {
  console.log('Starting (or attaching to) the headless dev runtime...');
  iwsdk(['dev', 'up', '--headless', '--allow-browser-automation', '--timeout', '120000']);
  await waitFor('managed browser', () => iwsdk(['dev', 'status']).state?.browserCommandReady === true, 180000, 2000);
  try {
    evalInApp('1');
  } catch (error) {
    if (!String(error.message).includes('automation')) throw error;
    console.log('Restarting the runtime with browser automation enabled...');
    iwsdk(['dev', 'down']);
    iwsdk(['dev', 'up', '--headless', '--allow-browser-automation', '--timeout', '120000']);
    await waitFor('managed browser', () => iwsdk(['dev', 'status']).state?.browserCommandReady === true, 180000, 2000);
  }
}

/** World position of element `id` on scene panel `panel`. */
function elementPosition(panel, id) {
  return evalInApp(
    `(() => { const w = window.__debug.world; const p = w.getSceneObject('${panel}').getElementById('${id}').getWorldPosition(w.player.head.position.clone()); return [p.x, p.y, p.z]; })()`,
  );
}

/** Set once XR has started, so the app's frame times can be read. */
let appRunning = false;

/** The slowest frame a ray click has had to wait for so far, to log when it grows. */
let slowestClickFrameMs = 400;

/** Point the right controller's ray at `target` from a little in front of the head, and pull the trigger. */
async function rayClick(target) {
  const from = [target[0] + 0.2, target[1] - 0.45, target[2] + 0.55];
  iwsdk(['xr', 'set-transform'], { device: 'controller-right', position: toOrigin(from) });
  const o = toOrigin(target);
  iwsdk(['xr', 'look-at'], { device: 'controller-right', target: o });
  // Clicks closer together than the slow CLI calls used to space them (a
  // couple of seconds) were sometimes lost on CI runners, so aim, wait,
  // click and wait about as long as before. Software rendering can drop to a
  // frame or two a second with the menu open, and a press shorter than a
  // frame is never seen, so the trigger is held for two and a half of the
  // slowest recent frames (at least half a second), the waits stretched to
  // match. The panels count a press however long it is held
  // (src/sim/button-press.ts), so the pointer library's 0.8 s click window
  // doesn't drop these.
  const frameMs = slowestFrameMs();
  const holdMs = Math.min(4000, Math.max(500, 2.5 * frameMs));
  const settleMs = Math.max(1000, 3 * frameMs);
  if (frameMs > slowestClickFrameMs + 100) {
    slowestClickFrameMs = frameMs;
    console.log(`      (ray clicks: frames up to ${Math.round(frameMs)} ms, so the trigger is held ${Math.round(holdMs)} ms)`);
  }
  await sleep(settleMs);
  iwsdk(['xr', 'select'], { device: 'controller-right', duration: emulatorSeconds(holdMs, frameMs) });
  await sleep(holdMs + settleMs);
}

/**
 * The emulator's own clock moves on by a frame's time, but by no more than
 * 100 ms a frame (IWER as bundled by @iwsdk/vite-plugin-dev 1.2.0). A hold
 * of `wallMs` on a page drawing a frame every `frameMs` is then this many of
 * the emulator's seconds: at 600 ms a frame a 1.5 s hold is 250 ms of its
 * time. Asked for 1.5 s instead, it holds for 15 frames, 9 s.
 */
function emulatorSeconds(wallMs, frameMs) {
  const EMULATOR_FRAME_CAP_MS = 100;
  return (wallMs * Math.min(1, EMULATOR_FRAME_CAP_MS / Math.max(frameMs, 1))) / 1000;
}

/** The slowest frame the page drew in its last full second, in ms (0 if not known yet). */
function slowestFrameMs() {
  // Not before the app is up: an evaluation during a reload can wait 20 s.
  if (!appRunning) return 0;
  try {
    const ms = Number(evalInApp('window.__perf?.recorder.latest.frameMax ?? 0'));
    // A frame over 2 s is a stall (a reload, a screenshot), not the pace to click at.
    return Number.isFinite(ms) ? Math.min(ms, 2000) : 0;
  } catch {
    return 0;
  }
}

/**
 * The controller pointer on the open game menu (docs/menu-pointer.md): aimed
 * at a button, the beam reaches it and the reticle sits on it, both drawn
 * over the panel with IWSDK's own short ray and dot hidden, and the button is
 * named as hovered; aimed off the panel, the beam is a short one and the
 * reticle goes.
 */
async function menuPointer() {
  await rayClick(elementPosition('menu-panel', 'menu-settings'));
  await rayClick(elementPosition('menu-panel', 'settings-tab-look'));
  const target = elementPosition('menu-panel', 'row-sparks-1');
  const from = [target[0] + 0.2, target[1] - 0.45, target[2] + 0.55];
  iwsdk(['xr', 'set-transform'], { device: 'controller-right', position: toOrigin(from) });
  iwsdk(['xr', 'look-at'], { device: 'controller-right', target: toOrigin(target) });
  const want = Math.hypot(target[0] - from[0], target[1] - from[1], target[2] - from[2]);
  const pointer = () => evalInApp('window.__menuPointer.state("right")');
  const on = await waitFor(
    'the pointer on a menu button',
    () => {
      const p = pointer();
      return p.hover === 'row-sparks-1' && p.reticleShown && p;
    },
    8000,
  ).catch(pointer);
  const off = Math.hypot(on.reticleAt[0] - target[0], on.reticleAt[1] - target[1], on.reticleAt[2] - target[2]);
  check(
    'Aimed at a menu button, the beam reaches it and the reticle sits on it, drawn over the panel, the button hovered',
    on.look === 'hit' &&
      on.beamShown &&
      Math.abs(on.length - want) < 0.03 &&
      on.reticleShown &&
      off < 0.03 &&
      on.hover === 'row-sparks-1' &&
      on.drawnOver &&
      on.iwsdkHidden,
    `${on.look}, beam ${on.length.toFixed(3)} m of ${want.toFixed(3)}, reticle ${(off * 100).toFixed(1)} cm off, hover ${on.hover}, over ${on.drawnOver}, IWSDK's hidden ${on.iwsdkHidden}`,
  );
  // Aimed up past the panel's top: a short beam to find it with, no reticle.
  iwsdk(['xr', 'look-at'], { device: 'controller-right', target: toOrigin([target[0], target[1] + 3, target[2]]) });
  const miss = await waitFor(
    'the pointer off the panel',
    () => {
      const p = pointer();
      return p.look === 'search' && p;
    },
    8000,
  ).catch(pointer);
  check(
    'Aimed off the open menu, the pointer draws a short beam and no reticle',
    miss.look === 'search' && miss.beamShown && !miss.reticleShown && miss.hover === null && miss.length < 1,
    `${miss.look}, beam ${miss.length.toFixed(2)} m, reticle ${miss.reticleShown}, hover ${miss.hover}`,
  );
}

/**
 * 0. The start screen stands in front of the player as VR starts, and a
 *    controller ray picks Play solo on it, after which nothing is left in
 *    front of them. Y on the left controller opens the game menu in front
 *    of them and stops the game, the ray turns the sparks down and up again
 *    in Settings, picks seated play, steps the height and picks a skin
 *    tone, and another press closes it.
 */
async function startScreenAndMenu() {
  const start = await waitFor(
    'the start screen in front of the player',
    () => {
      const s = evalInApp(
        '({ page: window.__startScreen.page, visible: window.__startScreen.visible, at: window.__startScreen.position() })',
      );
      return s.visible && s.at[2] < -0.5 ? s : null;
    },
    10000,
  ).catch(() =>
    evalInApp('({ page: window.__startScreen.page, visible: window.__startScreen.visible, at: window.__startScreen.position() })'),
  );
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-start-screen.png'], {});
  const screen = () =>
    evalInApp(
      '({ page: window.__startScreen.page, mode: window.__startScreen.mode, visible: window.__startScreen.visible, setup: window.__startScreen.setup })',
    );
  /** Press element `id` of the start screen with the ray, and wait for what it does. */
  const press = async (id, done) => {
    await rayClick(elementPosition('start-panel', id));
    return waitFor(`${id} pressed`, () => (done(screen()) ? screen() : null), 8000).catch(screen);
  };
  await press('start-single', (s) => s.page === 'setup');
  // On the car standing in the slot: the ray goes through it to the slot.
  const car = await press('setup-tab-car-picture', (s) => s.setup.stage === 'car' && s.setup.cars === 6);
  await sleep(500);
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-setup-car.png'], {});
  await press('setup-mode-free', (s) => s.setup.mode === 'free');
  await press('setup-tab-rules', (s) => s.setup.stage === 'rules');
  const rules = await press('setup-opponent-none', () => evalInApp('window.__startScreen.chosen("setup-opponent-none")'));
  check(
    'The set-up screen picks the car, the way to play and the rules with the ray',
    car.setup.stage === 'car' && car.setup.cars === 6 && rules.setup.mode === 'free' && evalInApp('window.__settings.rivals') === 0,
    `${car.setup.cars} cars on the ${car.setup.stage} stage, then ${rules.setup.mode}, ${rules.setup.stage}`,
  );
  const after = await press('setup-go', (s) => s.page === null && !s.visible);
  check(
    'The start screen stands in front of the player in VR, and Start driving clears it away',
    start.page === 'home' && start.visible && after.page === null && after.mode === 'solo' && !after.visible,
    `shown ${start.page} at ${fmt(start.at)}, then ${after.page ?? 'closed'} (${after.mode})`,
  );

  const menuButton = async () => {
    iwsdk(['xr', 'set-gamepad-state'], { device: 'controller-left', buttons: [{ index: 4, value: 1 }] });
    await sleep(300);
    iwsdk(['xr', 'set-gamepad-state'], { device: 'controller-left', buttons: [{ index: 4, value: 0 }] });
    await sleep(300);
  };
  // Low in a chair and leaning to one side as it opens, the menu is where the start screen was: over the table, clear of what is on it.
  const seat = evalInApp('window.__debug.world.player.head.position.toArray()');
  iwsdk(['xr', 'set-transform'], { device: 'headset', position: { x: 0.15, y: 1.1, z: 0.1 } });
  await sleep(500);
  await menuButton();
  await sleep(500);
  const low = evalInApp('({ at: window.__gameMenu.position(), inRoom: window.__startScreen.standing })');
  const bottom = low.at[1] - 0.41;
  check(
    'The menus stand in one place over the table, clear of the track, however low the player sits',
    low.inRoom &&
      low.at.every((v, i) => Math.abs(v - start.at[i]) < 0.001) &&
      onTable([low.at[0], TABLE.height + 0.05, low.at[2]]) &&
      bottom > TABLE.height + 0.14,
    `at ${fmt(low.at)} and ${fmt(start.at)}, its lower edge ${((bottom - TABLE.height) * 100).toFixed(0)} cm over the table`,
  );
  await menuButton();
  iwsdk(['xr', 'set-transform'], { device: 'headset', position: { x: seat[0], y: seat[1], z: seat[2] } });
  await sleep(500);
  await menuButton();
  const opened = evalInApp(
    '({ open: window.__gameMenu.open, at: window.__gameMenu.position(), leave: window.__gameMenu.text("menu-start"), paused: window.__pause.on })',
  );
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-game-menu.png'], {});
  await menuPointer();
  const sparks = () => evalInApp('({ level: window.__settings.sparks, lit: window.__gameMenu.selected("row-sparks-1") })');
  await rayClick(elementPosition('menu-panel', 'row-sparks-1'));
  const less = sparks();
  await rayClick(elementPosition('menu-panel', 'row-sparks-0'));
  const full = sparks();
  const seatedNow = () => evalInApp('window.__body.state.choice.seated');
  await rayClick(elementPosition('menu-panel', 'settings-tab-moving'));
  await rayClick(elementPosition('menu-panel', 'row-seated-1'));
  const seated = seatedNow();
  await rayClick(elementPosition('menu-panel', 'row-seated-2'));
  const standing = seatedNow() === false;
  await rayClick(elementPosition('menu-panel', 'row-seated-0'));
  const detect = evalInApp('window.__body.state.choice.seated === null && window.__body.state.seated === false');
  const heightNow = () => evalInApp('window.__body.state.choice.height');
  await rayClick(elementPosition('menu-panel', 'height-up'));
  const up1 = heightNow();
  await rayClick(elementPosition('menu-panel', 'height-up'));
  const up2 = heightNow();
  await rayClick(elementPosition('menu-panel', 'height-own'));
  const own = heightNow();
  const swatches = () =>
    evalInApp(
      `(() => { const a = window.__debug.world.getSceneObject('menu-panel'); const out = []; for (let i = 0; i < 5; i++) { const size = a.getElementById('skin-' + i + '-dot').size.peek(); out.push({ ring: window.__gameMenu.selected('skin-' + i + '-dot'), round: Math.abs(size[0] - size[1]) < 0.5 }); } return out; })()`,
    );
  await rayClick(elementPosition('menu-panel', 'settings-tab-look'));
  await rayClick(elementPosition('menu-panel', 'skin-4'));
  await rayClick(elementPosition('menu-panel', 'skin-1'));
  const skins = swatches();
  const ringed = skins.map((c, i) => (c.ring ? i : -1)).filter((i) => i >= 0);
  await menuButton();
  const closed = evalInApp('({ open: window.__gameMenu.open, paused: window.__pause.on })');
  check(
    'The skin swatches are round, and only the one picked last has a ring',
    skins.every((c) => c.round) && ringed.length === 1 && ringed[0] === 1 && evalInApp('window.__settings.skin') === 1,
    `ringed ${ringed.join(', ') || 'none'}, ${skins.filter((c) => !c.round).length} not round`,
  );
  check(
    'Y opens the game menu in front of the player and stops the game, its ray turns the sparks down and up, and it closes again',
    opened.open &&
      opened.at[2] < -0.5 &&
      opened.paused &&
      opened.leave === 'Main menu' &&
      less.level === 'reduced' &&
      less.lit &&
      full.level === 'full' &&
      !full.lit &&
      !closed.open &&
      !closed.paused,
    `opened ${opened.open} at ${fmt(opened.at)}, ${opened.paused ? 'paused' : 'going on'}, sparks ${less.level} then ${full.level}, closed ${JSON.stringify(closed)}`,
  );
  check(
    "The game menu picks seated or standing play, or goes by the player's height, and steps the character height 5 cm at a time",
    seated && standing && detect && up1 > 0 && Math.abs(up2 - up1 - 0.05) < 1e-6 && own === 0,
    `seated ${seated}, standing ${standing}, standing when left to detect ${detect}, height ${up1} then ${up2} m, then ${own === 0 ? 'their own' : own}`,
  );

  // B on the right controller closes the menu too.
  const bButton = async () => {
    iwsdk(['xr', 'set-gamepad-state'], { device: 'controller-right', buttons: [{ index: 4, value: 1 }] });
    await sleep(300);
    iwsdk(['xr', 'set-gamepad-state'], { device: 'controller-right', buttons: [{ index: 4, value: 0 }] });
    await sleep(300);
  };
  await menuButton();
  const reopened = evalInApp('({ open: window.__gameMenu.open, restart: window.__gameMenu.shown("menu-restart") })');
  await rayClick(elementPosition('menu-panel', 'menu-settings'));
  const onSettings = evalInApp('window.__gameMenu.page');
  await bButton();
  const backOnce = evalInApp('({ open: window.__gameMenu.open, page: window.__gameMenu.page })');
  await bButton();
  const backedOut = evalInApp('window.__gameMenu.open');
  check(
    'B goes one page back, and closes the game menu from its first, which offers Restart',
    reopened.open && reopened.restart && onSettings === 'settings' && backOnce.open && backOnce.page === 'game' && !backedOut,
    `reopened ${JSON.stringify(reopened)}, on ${onSettings}, after B ${JSON.stringify(backOnce)}, open after another ${backedOut}`,
  );
  iwsdk(['xr', 'set-device-state'], {});
}

/** Press Y on the left controller: opens or closes the game menu. */
async function menuButtonPress() {
  iwsdk(['xr', 'set-gamepad-state'], { device: 'controller-left', buttons: [{ index: 4, value: 1 }] });
  await sleep(300);
  iwsdk(['xr', 'set-gamepad-state'], { device: 'controller-left', buttons: [{ index: 4, value: 0 }] });
  await sleep(300);
}

async function main() {
  mkdirSync(`${ROOT}/artifacts`, { recursive: true });
  await ensureRuntime();
  const startedAt = Date.now();
  // Start from the game's defaults: settings a run saves stay in the managed
  // browser's profile, and the rerun after a stalled browser (or a local run
  // after one stopped part way) would start with them.
  evalInApp('(localStorage.clear(), true)');

  try {
    iwsdk(['browser', 'reload'], {});
  } catch (error) {
    // On CI the first reload after start-up has died with no output, and the managed browser has not come back by
    // itself (runtime status and wait never relaunch it): relaunch it explicitly, wait for its bridge, retry once.
    console.log(`Reload failed, relaunching the managed browser and retrying once: ${error.message}`);
    try {
      iwsdk(['runtime', 'recover'], {});
    } catch (recoverError) {
      console.log(`Recover: ${recoverError.message}`);
    }
    await waitFor('managed browser', () => iwsdk(['dev', 'status']).state?.browserCommandReady === true, 180000, 2000);
    iwsdk(['browser', 'reload'], {});
  }
  if (process.env.THROTTLE) {
    // Slow the page's CPU, to see how the checks fare on a slow CI runner.
    const file = 'artifacts/.throttle.mjs';
    writeFileSync(
      `${ROOT}/${file}`,
      `export default async function run({ cdp }) {\n  await cdp.send('Emulation.setCPUThrottlingRate', { rate: ${Number(process.env.THROTTLE)} });\n  return true;\n}\n`,
    );
    try {
      iwsdk(['browser', 'run', file]);
    } finally {
      rmSync(`${ROOT}/${file}`, { force: true });
    }
  }
  await waitFor('XR offer after reload', () => {
    const { result } = iwsdk(['xr', 'status'], {});
    return result.sessionOffered || result.sessionActive;
  });
  if (!iwsdk(['xr', 'status'], {}).result.sessionActive) {
    iwsdk(['xr', 'enter'], {});
  }
  // Reset the emulated headset and controllers (buttons, poses) left over
  // from any earlier session.
  iwsdk(['xr', 'set-device-state'], {});
  iwsdk(['xr', 'set-gamepad-state'], { device: 'controller-right', buttons: [{ index: SQUEEZE, value: 0 }] });
  appRunning = true;
  check('XR session active', iwsdk(['xr', 'status'], {}).result.sessionActive);
  await sleep(500);
  await startScreenAndMenu();
  const ownHands = evalInApp('({ shown: window.__ownHands.shown(), right: window.__ownHands.position("right") })');
  check(
    'This player sees their own hands',
    ownHands.shown.length === 2,
    `shown: ${ownHands.shown.join(', ') || 'none'}, right at ${fmt(ownHands.right)}`,
  );
  // 1a. Phase 3 posed hands: the fingers follow the controller's trigger,
  //     grip and touch sensors. A picture of each named pose, held up in
  //     front of the face against the sky.
  iwsdk(['xr', 'set-transform'], { device: 'headset', position: { x: 0.5, y: 1.6, z: 0 } });
  iwsdk(['xr', 'look-at'], { device: 'headset', target: { x: 2, y: 1.75, z: 0 } });
  iwsdk(['xr', 'set-transform'], {
    device: 'controller-right',
    position: { x: 0.8, y: 1.6, z: 0.09 },
    orientation: { pitch: -45, yaw: 0, roll: 0 },
  });
  iwsdk(['xr', 'set-transform'], {
    device: 'controller-left',
    position: { x: 0.8, y: 1.6, z: -0.09 },
    orientation: { pitch: -45, yaw: 0, roll: 0 },
  });
  const handPoses = {
    // Trigger (0) and thumbstick (2) touch sensors, trigger and grip (1) pulls.
    flat: [
      { index: 0, value: 0, touched: false },
      { index: 1, value: 0 },
      { index: 2, value: 0, touched: false },
    ],
    fist: [
      { index: 0, value: 1, touched: true },
      { index: 1, value: 1 },
      { index: 2, value: 0, touched: true },
    ],
    point: [
      { index: 0, value: 0, touched: false },
      { index: 1, value: 1 },
      { index: 2, value: 0, touched: true },
    ],
    'thumbs-up': [
      { index: 0, value: 1, touched: true },
      { index: 1, value: 1 },
      { index: 2, value: 0, touched: false },
    ],
  };
  // Touch something first: until a controller reports a touch, its sensors
  // count as unknown and the hand rests on the controller.
  iwsdk(['xr', 'set-gamepad-state'], { device: 'controller-right', buttons: [{ index: 2, value: 0, touched: true }] });
  iwsdk(['xr', 'set-gamepad-state'], { device: 'controller-left', buttons: [{ index: 2, value: 0, touched: true }] });
  await sleep(200);
  const posesSeen = [];
  for (const [name, buttons] of Object.entries(handPoses)) {
    iwsdk(['xr', 'set-gamepad-state'], { device: 'controller-right', buttons });
    iwsdk(['xr', 'set-gamepad-state'], { device: 'controller-left', buttons });
    const seen = await waitFor(
      `the ${name} pose`,
      () => {
        const p = evalInApp('[window.__ownHands.pose("left"), window.__ownHands.pose("right")]');
        return p[0] === name && p[1] === name && p;
      },
      5000,
    ).catch(() => evalInApp('[window.__ownHands.pose("left"), window.__ownHands.pose("right")]'));
    posesSeen.push(`${name}: ${seen.join('/')}`);
    iwsdk(['browser', 'screenshot', '--output-file', `artifacts/xr-hands-${name}.png`], {});
  }
  check(
    'The controllers pose the hands: flat, fist, pointing and thumbs-up',
    posesSeen.every((line) => {
      const [name, seen] = line.split(': ');
      return seen === `${name}/${name}`;
    }),
    posesSeen.join(', '),
  );
  for (const device of ['controller-right', 'controller-left']) {
    iwsdk(['xr', 'set-gamepad-state'], {
      device,
      buttons: [
        { index: 0, value: 0, touched: false },
        { index: 1, value: 0 },
        { index: 2, value: 0, touched: false },
      ],
    });
  }
  // 1a2. The hand controller is in the throttle hand, and its trigger follows the finger.
  iwsdk(['xr', 'set-gamepad-state'], {
    device: 'controller-right',
    buttons: [
      { index: 0, value: 0.6, touched: true },
      { index: 2, value: 0, touched: true },
    ],
  });
  const held = await waitFor(
    'the trigger to follow',
    () => {
      const t = evalInApp('window.__ownHands.throttle()');
      return t && Math.abs(t.pull - 0.6) < 0.05 && t;
    },
    5000,
  ).catch(() => evalInApp('window.__ownHands.throttle()'));
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-hand-controller.png'], {});
  check(
    'The throttle hand holds the controller, and its trigger moves with the pull',
    held?.side === 'right' && Math.abs(held.pull - 0.6) < 0.05,
    JSON.stringify(held),
  );
  iwsdk(['xr', 'set-gamepad-state'], {
    device: 'controller-right',
    buttons: [
      { index: 0, value: 0, touched: false },
      { index: 2, value: 0, touched: false },
    ],
  });
  iwsdk(['xr', 'set-device-state'], {});

  // 1b. Thumbstick walking stops the head at the table and the walls wherever
  //     the player stands in their room: here 0.8 m behind and 0.5 m left of its middle.
  const walk = evalInApp('window.__walk.bounds');
  const wallX = walk.x + walk.halfWidth;
  // Mirrors TABLE_MARGIN in src/sim/room-walk.ts.
  const edgeZ = TABLE.z + TABLE.halfD + 0.2;
  const walkHead = () => evalInApp('window.__walk.head()');
  const thumbstick = (device, x, y) =>
    iwsdk(['xr', 'set-gamepad-state'], {
      device,
      axes: [
        { index: 0, value: x },
        { index: 1, value: y },
      ],
    });
  iwsdk(['xr', 'set-transform'], { device: 'headset', position: { x: -0.5, y: 1.6, z: 0.8 } });
  iwsdk(['xr', 'look-at'], { device: 'headset', target: { x: -0.5, y: 1.4, z: -3 } });
  await sleep(300);
  thumbstick('controller-right', 0, -1);
  const atTable = await waitFor(
    'walk to the table',
    () => {
      const p = walkHead();
      return p[2] < edgeZ + 0.01 && p;
    },
    8000,
  ).catch(() => walkHead());
  thumbstick('controller-right', 1, 0);
  const atWall = await waitFor(
    'walk to the right wall',
    () => {
      const p = walkHead();
      return p[0] > wallX - 0.01 && p;
    },
    8000,
  ).catch(() => walkHead());
  await sleep(500);
  const stopped = walkHead();
  thumbstick('controller-right', 0, 0);
  check(
    'Walking takes the head to the table and along it to the wall, and no further',
    Math.abs(atTable[2] - edgeZ) < 0.02 && Math.abs(stopped[0] - wallX) < 0.02 && Math.abs(stopped[2] - edgeZ) < 0.02,
    `head at the table ${fmt(atTable)}, at the right wall ${fmt(atWall)}, stopped at ${fmt(stopped)}; table edge ${edgeZ.toFixed(2)}, wall ${wallX.toFixed(2)}`,
  );
  thumbstick('controller-left', 1, 0);
  await sleep(300);
  thumbstick('controller-left', 0, 0);
  const snapped = { head: walkHead(), yaw: evalInApp('window.__debug.world.player.rotation.y') };
  check(
    'The stick on the hand without the throttle snap turns about the head',
    Math.abs(snapped.yaw + Math.PI / 4) < 0.01 && Math.hypot(snapped.head[0] - stopped[0], snapped.head[2] - stopped[2]) < 0.01,
    `yaw ${((snapped.yaw * 180) / Math.PI).toFixed(0)}°, head moved ${(Math.hypot(snapped.head[0] - stopped[0], snapped.head[2] - stopped[2]) * 100).toFixed(1)} cm`,
  );
  // The You page's choices: turn 90 degrees with the right stick, and no walking.
  evalInApp("(Object.assign(window.__settings, { turn: 90, turnStick: 'right', walk: 0 }), true)");
  thumbstick('controller-right', -1, 0);
  await sleep(300);
  thumbstick('controller-right', 0, 0);
  const beforeWalk = walkHead();
  thumbstick('controller-left', -1, 0);
  await sleep(800);
  thumbstick('controller-left', 0, 0);
  const picked = { head: walkHead(), yaw: evalInApp('window.__debug.world.player.rotation.y') };
  evalInApp("(Object.assign(window.__settings, { turn: 45, turnStick: 'auto', walk: 1.5 }), true)");
  check(
    'Snap turn takes the angle and the stick chosen, and stick walking can be turned off',
    Math.abs(picked.yaw - Math.PI / 4) < 0.01 && Math.hypot(picked.head[0] - beforeWalk[0], picked.head[2] - beforeWalk[2]) < 0.01,
    `yaw ${((snapped.yaw * 180) / Math.PI).toFixed(0)}° then ${((picked.yaw * 180) / Math.PI).toFixed(0)}°`,
  );
  // Back to the start for the checks below, which place hands in room space.
  const home = () =>
    evalInApp('(window.__debug.world.player.position.set(0, 0, 0), window.__debug.world.player.rotation.set(0, 0, 0), true)');
  home();
  iwsdk(['xr', 'set-transform'], { device: 'headset', position: { x: 0, y: 1.6, z: 0 } });

  // Pulling: squeeze on empty space, move the hand 30 cm left, and the player goes 30 cm right.
  const squeeze = (device, value) => iwsdk(['xr', 'set-gamepad-state'], { device, buttons: [{ index: SQUEEZE, value }] });
  iwsdk(['xr', 'set-transform'], { device: 'controller-left', position: { x: 0, y: 1.2, z: -0.2 } });
  await sleep(300);
  const beforePull = walkHead();
  squeeze('controller-left', 1);
  await waitFor('the pull to start', () => evalInApp('window.__walk.pulling().includes("left")'), 5000).catch(() => null);
  iwsdk(['xr', 'animate-to'], { device: 'controller-left', position: { x: -0.3, y: 1.2, z: -0.2 }, duration: 0.6 });
  // A moment still, so letting go doesn't flick.
  await sleep(1500);
  const pulled = walkHead();
  squeeze('controller-left', 0);
  await waitFor('the pull to end', () => evalInApp('window.__walk.pulling().length') === 0, 5000).catch(() => null);
  check(
    'Squeezing empty space and pulling slides the player the other way, at the same height',
    Math.abs(pulled[0] - beforePull[0] - 0.3) < 0.03 &&
      Math.abs(pulled[1] - beforePull[1]) < 0.01 &&
      Math.abs(pulled[2] - beforePull[2]) < 0.03,
    `head from ${fmt(beforePull)} to ${fmt(pulled)}`,
  );
  await sleep(500);
  home();

  // Jumping: the turning stick forward shows the spots, pointing picks the one across the table, and letting go jumps.
  const jump = () => evalInApp('({ aiming: window.__jump.aiming, spot: window.__jump.spot, shown: window.__jump.shown })');
  const pushAndPoint = async (at, want) => {
    iwsdk(['xr', 'set-transform'], { device: 'controller-left', position: toOrigin([walkHead()[0] - 0.2, 1.2, walkHead()[2]]) });
    iwsdk(['xr', 'look-at'], { device: 'controller-left', target: toOrigin(at) });
    thumbstick('controller-left', 0, -1);
    return waitFor(
      'the spot pointed at',
      () => {
        const j = jump();
        return j.aiming && j.spot === want && j;
      },
      8000,
    ).catch(jump);
  };
  await sleep(300);
  const across = evalInApp('window.__jump.spots[4]');
  const aimed = await pushAndPoint([across.x, 1, across.z], 4);
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-jump.png'], {});
  thumbstick('controller-left', 0, 0);
  const landed = await waitFor(
    'the jump',
    () => {
      const p = walkHead();
      return Math.hypot(p[0] - across.x, p[2] - across.z) < 0.02 && !evalInApp('window.__jump.blinking') && p;
    },
    8000,
  ).catch(() => walkHead());
  // Which way the head looks: along +Z, back at the table.
  const looks = evalInApp(
    '(() => { const e = window.__debug.world.player.head.matrixWorld.elements; return [-e[8], -e[10]].map((v) => v / Math.hypot(e[8], e[10])); })()',
  );
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-jumped.png'], {});
  check(
    'The turning stick forward shows the spots round the table, and letting go jumps to the one pointed at, facing the table',
    aimed.spot === 4 &&
      aimed.shown === 7 &&
      Math.hypot(landed[0] - across.x, landed[2] - across.z) < 0.02 &&
      Math.abs(landed[1] - pulled[1]) < 0.01 &&
      looks[1] > 0.99,
    `spot ${aimed.spot} of ${aimed.shown}, head at ${fmt(landed)}, looking ${looks.map((v) => v.toFixed(2)).join(', ')}`,
  );
  home();
  await sleep(300);
  // Pointed at the ceiling, no spot is picked and letting go stays put.
  const none = await pushAndPoint([-0.2, 4, 0.05], -1);
  thumbstick('controller-left', 0, 0);
  await waitFor('the spots to go', () => !jump().aiming, 5000).catch(() => null);
  await sleep(500);
  const stayed = walkHead();
  check(
    'Letting go while pointing away from every spot jumps nowhere',
    none.aiming && none.spot === -1 && Math.hypot(stayed[0], stayed[2]) < 0.02,
    `spot ${none.spot}, head at ${fmt(stayed)}`,
  );

  // 1c. Character height and seated play: a chosen height puts the eyes at
  //     it, seated play lifts a seated player to standing eye height, and
  //     back at their own height nothing moves. The rig carries the hands.
  iwsdk(['xr', 'set-transform'], { device: 'headset', position: { x: 0, y: 1.6, z: 0 } });
  await sleep(300);
  const bodyState = () =>
    evalInApp('({ ...window.__body.state, rigY: window.__debug.world.player.position.y, hand: window.__ownHands.position("right") })');
  evalInApp('(window.__body.choose({ height: 1.8, seated: false }), true)');
  const tall = await waitFor(
    'the 1.8 m character',
    () => {
      const b = bodyState();
      return Math.abs(b.eye - 1.67) < 0.01 && b;
    },
    5000,
  ).catch(() => bodyState());
  check(
    'A chosen character height puts the eyes at it',
    Math.abs(tall.eye - 1.67) < 0.01 && Math.abs(tall.rigY - 0.07) < 0.01,
    `eyes at ${tall.eye?.toFixed(3)} m, rig raised ${tall.rigY?.toFixed(3)} m`,
  );
  iwsdk(['xr', 'set-transform'], { device: 'headset', position: { x: 0, y: 1.15, z: 0 } });
  await sleep(300);
  evalInApp('(window.__body.choose({ height: 0, seated: true }), true)');
  // Mirrors SEATED_EYE in src/sim/body-height.ts.
  const seatedEye = 1.45;
  const seated = await waitFor(
    'seated play',
    () => {
      const b = bodyState();
      return Math.abs(b.eye - seatedEye) < 0.01 && b;
    },
    5000,
  ).catch(() => bodyState());
  check(
    'Seated play lifts a seated player to a little under average eye height, hands too',
    Math.abs(seated.eye - seatedEye) < 0.01 && Math.abs(seated.rigY - (seatedEye - 1.15)) < 0.01 && seated.hand[1] > tall.hand[1] + 0.2,
    `eyes at ${seated.eye?.toFixed(3)} m for ${seatedEye.toFixed(3)} m, rig raised ${seated.rigY?.toFixed(3)} m, right hand at ${fmt(seated.hand)}`,
  );
  evalInApp('(window.__body.choose({ height: 0, seated: false }), true)');
  iwsdk(['xr', 'set-transform'], { device: 'headset', position: { x: 0, y: 1.6, z: 0 } });
  await sleep(300);
  const own = bodyState();
  check('At their own height, standing, the player is not moved', own.rigY === 0 && own.offset === 0, `rig at ${own.rigY} m`);
  iwsdk(['xr', 'set-device-state'], {});
  iwsdk(['xr', 'set-device-state'], {});

  // 2. The frame-rate system ran when the session started.
  const rateLog = await waitFor(
    'frame-rate log',
    () => iwsdk(['browser', 'logs'], { count: 200, since: startedAt }).result.find((e) => e.message.includes('[FrameRate]')),
    15000,
  ).catch(() => null);
  check('90 Hz requested on session start', rateLog !== null, rateLog?.message);

  // 2b. The platform report (spike S8) describes the emulated Quest 3.
  const platform = await waitFor(
    'platform report',
    () => evalInApp('window.__platform.mine && window.__platform.mine.inputs.length > 0 ? window.__platform.mine : null'),
    10000,
  ).catch(() => null);
  check(
    'Platform report lists the session',
    platform !== null && platform.hzSource === 'reported' && platform.canSetRate && platform.inputs.some((i) => i.includes('controller')),
    platform
      ? `${platform.hz} Hz ${platform.hzSource}, multiview ${platform.multiview}, layers ${platform.layers}, ${platform.buffer}, [${platform.inputs.join('; ')}], features [${platform.features.join(', ')}]`
      : 'none',
  );

  // 3. The trigger is the throttle.
  const car = () => evalInApp('({ ...window.__car.state(), place: window.__car.place, at: window.__car.position() })');
  const trigger = (value) =>
    iwsdk(['xr', 'set-gamepad-state'], { device: 'controller-right', buttons: [{ index: TRIGGER, value, touched: value > 0 }] });
  evalInApp('(window.__car.restart(), true)');
  iwsdk(['xr', 'look-at'], { device: 'headset', target: { x: 0, y: 0.8, z: -1.2 } });
  await sleep(500);
  const grid = car();
  const crunched = () => evalInApp('window.__car.crunches()');
  const quiet = crunched();
  check('The car waits on the grid', grid.place === 'slot' && grid.speed === 0 && onTable(grid.at), `at ${fmt(grid.at)}`);
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-race-room.png'], {});
  trigger(0.4);
  const driven = await waitFor(
    'the car to drive off',
    () => {
      const c = car();
      return c.speed > 0.5 && c.distance > grid.distance + 0.2 && c;
    },
    10000,
    100,
  ).catch(() => car());
  const crunchedIn = crunched();
  trigger(0);
  const stopped2 = await waitFor(
    'the car to stop',
    () => {
      const c = car();
      return c.speed === 0 && c;
    },
    15000,
  ).catch(() => car());
  check(
    'The trigger drives the car, and letting go stops it in its slot',
    driven.speed > 0.5 && driven.place === 'slot' && stopped2.speed === 0 && stopped2.place === 'slot',
    `${driven.speed.toFixed(2)} m/s at ${driven.distance.toFixed(2)} m, then ${stopped2.speed} m/s at ${stopped2.distance.toFixed(2)} m`,
  );
  const letGo = crunched();
  check(
    'The trigger crunches as it is pulled and as it is let go',
    crunchedIn > quiet && letGo > crunchedIn,
    `${crunchedIn - quiet} buzzes on the way in, ${letGo - crunchedIn} on the way out`,
  );

  // A asks for a lane change where the track has one.
  evalInApp("(window.__track.choose('2'), true)");
  await sleep(500);
  const press = async (index) => {
    iwsdk(['xr', 'set-gamepad-state'], { device: 'controller-right', buttons: [{ index, value: 1 }] });
    await sleep(400);
    iwsdk(['xr', 'set-gamepad-state'], { device: 'controller-right', buttons: [{ index, value: 0 }] });
    await sleep(400);
  };
  const asked = () => evalInApp('({ change: window.__car.state().change, arrow: window.__car.shown().arrow })');
  await press(3);
  const asking = asked();
  await press(3);
  const notAsking = asked();
  check(
    'A asks to change lane, shown by an arrow over the car, and A again takes it back',
    asking.change && asking.arrow && !notAsking.change && !notAsking.arrow,
    `${JSON.stringify(asking)} then ${JSON.stringify(notAsking)}`,
  );
  evalInApp("(window.__track.choose('1'), true)");
  await sleep(500);

  // 4. Full throttle takes it off at the first bend, sparking. The page keeps
  //    count, so nothing that passes between two looks is missed.
  const before = evalInApp('({ crashes: window.__car.crashes, made: window.__sparks.made })');
  evalInApp('(window.__car.restart(), true)');
  trigger(1);
  await waitFor('the car to come off', () => evalInApp('window.__car.crashes') > before.crashes, 15000, 100).catch(() => null);
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-crash.png'], {});
  trigger(0);
  const settled = await waitFor(
    'the car to settle',
    async () => {
      const a = car();
      await sleep(400);
      const b = car();
      return Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1], a.at[2] - b.at[2]) < 0.002 && b;
    },
    20000,
  ).catch(() => car());
  const crash = evalInApp(
    '({ crashes: window.__car.crashes, made: window.__sparks.made, most: window.__sparks.most, ring: window.__car.shown().ring })',
  );
  check(
    'Full throttle into a bend takes the car off, and it settles on the table with a ring where it left',
    crash.crashes === before.crashes + 1 && settled.place === 'loose' && onTable(settled.at) && crash.ring,
    `${settled.place} at ${fmt(settled.at)}, ring ${crash.ring}`,
  );
  check(
    'It sparks pulling away and throws a shower as it leaves, never more than 300 at once',
    crash.made - before.made > 100 && crash.most <= 300,
    `${crash.made - before.made} sparks, ${crash.most} at once`,
  );

  // 5. Lifted out by hand, held over the slot, dropped in.
  evalInApp('(window.__car.restart(), true)');
  await sleep(300);
  const start = car();
  const handAt = (p, duration = 0.4) => iwsdk(['xr', 'animate-to'], { device: 'controller-right', position: toOrigin(p), duration });
  const place = (want) => waitFor(`the car to be ${want}`, () => evalInApp('window.__car.place') === want, 5000, 200).catch(() => null);
  handAt(start.at);
  await sleep(900);
  squeeze('controller-right', 1);
  await place('held');
  const lifted = [start.at[0] - 0.05, start.at[1] + 0.3, start.at[2] + 0.1];
  handAt(lifted);
  await sleep(1200);
  const up = { ...car(), ghost: evalInApp('window.__car.shown().ghost') };
  handAt([start.at[0] - 0.05, start.at[1] + 0.02, start.at[2]]);
  await waitFor('the ghost car', () => evalInApp('window.__car.shown().ghost'), 5000, 200).catch(() => null);
  await sleep(600);
  const over = { ...car(), ghost: evalInApp('window.__car.shown().ghost') };
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-ghost.png'], {});
  squeeze('controller-right', 0);
  await place('slot');
  const back = car();
  check(
    'A hand lifts the car out; held over the slot a ghost shows where it goes, and letting go drops it in',
    up.place === 'held' &&
      Math.hypot(up.at[0] - lifted[0], up.at[1] - lifted[1], up.at[2] - lifted[2]) < 0.05 &&
      !up.ghost &&
      over.ghost &&
      back.place === 'slot' &&
      back.speed === 0 &&
      Math.abs(back.distance - start.distance + 0.05) < 0.02,
    `${up.place} at ${fmt(up.at)}, ghost ${up.ghost} then ${over.ghost}, back in the ${back.place} ${((back.distance - start.distance) * 100).toFixed(1)} cm on`,
  );
  // Let go beside the track, it lies there until it is put back.
  handAt(back.at);
  await sleep(900);
  squeeze('controller-right', 1);
  await place('held');
  handAt([back.at[0], back.at[1] + 0.08, back.at[2] + 0.22]);
  await sleep(1500);
  squeeze('controller-right', 0);
  await place('loose');
  await sleep(1500);
  const beside = car();
  check('Let go beside the track, the car drops onto the table', beside.place === 'loose' && onTable(beside.at), `at ${fmt(beside.at)}`);
  // Pointed at from further off, it says a squeeze brings it over.
  iwsdk(['xr', 'set-transform'], { device: 'controller-left', position: toOrigin([beside.at[0] - 0.2, 1.2, beside.at[2] + 0.5]) });
  iwsdk(['xr', 'look-at'], { device: 'controller-left', target: toOrigin(beside.at) });
  const fetch = await waitFor(
    'the label on the car',
    () => {
      const p = evalInApp("window.__menuPointer.state('left')");
      return p.key === 'car:0' && p;
    },
    5000,
    200,
  ).catch(() => evalInApp("window.__menuPointer.state('left')"));
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-fetch.png'], {});
  check(
    'A hand pointing at a car lying loose shows a beam to it, and says how to fetch it',
    fetch.beamShown && fetch.label.startsWith('Your car'),
    fetch.label.replace(/\n/g, ' / '),
  );
  iwsdk(['xr', 'set-device-state'], {});
  await menuButtonPress();
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-car-menu.png'], {});
  // Change set-up opens the set-up screen over the game.
  await rayClick(elementPosition('menu-panel', 'menu-setup'));
  await rayClick(elementPosition('start-panel', 'setup-tab-car'));
  await rayClick(elementPosition('start-panel', 'setup-magnet-none'));
  const magnet = evalInApp('window.__settings.magnet');
  await rayClick(elementPosition('start-panel', 'setup-magnet-standard'));
  // Another track, then back to the oval.
  await rayClick(elementPosition('start-panel', 'setup-tab-track'));
  await rayClick(elementPosition('start-panel', 'setup-card-5'));
  const other = evalInApp('window.__track.name');
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-setup-in-game.png'], {});
  await rayClick(elementPosition('start-panel', 'setup-card-0'));
  check('Change set-up, over the game, lays another track', other === 'Flyover' && evalInApp('window.__track.name') === 'Oval', other);
  // Name a track of their own with the panel's keys, and find it among the saved ones.
  await rayClick(elementPosition('start-panel', 'setup-back'));
  evalInApp("(window.__track.choose('2'), window.__track.choose(window.__track.code), true)");
  await menuButtonPress();
  await rayClick(elementPosition('menu-panel', 'menu-save'));
  await rayClick(elementPosition('start-panel', 'type-clear'));
  await rayClick(elementPosition('start-panel', 'type-x'));
  await rayClick(elementPosition('start-panel', 'type-r'));
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-name-track.png'], {});
  await rayClick(elementPosition('start-panel', 'name-save'));
  // Back on the game menu, which has nothing left to save.
  const saveGone = !evalInApp("window.__gameMenu.shown('menu-save')");
  await rayClick(elementPosition('menu-panel', 'menu-design'));
  await rayClick(elementPosition('start-panel', 'setup-from-mine'));
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-saved-tracks.png'], {});
  evalInApp("(window.__track.choose('1'), true)");
  await rayClick(elementPosition('start-panel', 'setup-card-0'));
  const mine = evalInApp(
    '({ title: window.__track.title, card: window.__startScreen.chosen("setup-card-0"), files: window.__startScreen.shown("setup-import"), rename: window.__startScreen.shown("setup-rename") })',
  );
  check(
    'A track is named with the ray, shows among the saved ones on Design, and goes on the table from there; no file buttons in VR',
    saveGone && mine.title === 'Xr' && mine.card && mine.rename && !mine.files,
    `${saveGone ? 'saved' : 'still to save'}, ${JSON.stringify(mine)}`,
  );
  await rayClick(elementPosition('start-panel', 'setup-delete'));
  await rayClick(elementPosition('start-panel', 'setup-delete'));
  evalInApp("(window.__track.choose('1'), true)");
  await rayClick(elementPosition('start-panel', 'setup-back'));
  await menuButtonPress();
  await rayClick(elementPosition('menu-panel', 'menu-restart'));
  const restarted = await waitFor(
    'the restart',
    () => {
      const c = car();
      return c.place === 'slot' && c;
    },
    5000,
  ).catch(() => car());
  const open = evalInApp('window.__gameMenu.open');
  check(
    'Change set-up takes the magnet out, and Back to the grid puts the car on the grid without the trigger driving it off',
    magnet === 'none' &&
      evalInApp('window.__settings.magnet') === 'standard' &&
      !open &&
      restarted.place === 'slot' &&
      Math.abs(restarted.distance - grid.distance) < 0.001,
    `magnet ${magnet}, car in the ${restarted.place} at ${restarted.distance.toFixed(3)} m, menu ${open ? 'open' : 'closed'}`,
  );
  iwsdk(['xr', 'set-device-state'], {});

  // 5b. Building: a section pulled off the track and clicked back on, one taken from the rack, quick add by pointing.
  evalInApp("(window.__build.ask('start'), true)");
  await sleep(600);
  const built = () =>
    evalInApp('({ count: window.__build.count, problems: window.__build.report.problems.map((p) => p.text), hint: window.__build.hint })');
  const whole = built();
  const straight = evalInApp(
    "window.__build.sections.find((s) => s.kind === 'straight' && Math.abs(s.middle.x) < 0.7 && s.middle.z > -1.2).middle",
  );
  const height = 0.83;
  const pointer = (side) => evalInApp(`window.__menuPointer.state('${side}')`);
  const labelled = (side, words) =>
    waitFor(
      `the label "${words}"`,
      () => {
        const p = pointer(side);
        return p.label.includes(words) && p;
      },
      5000,
      200,
    ).catch(() => pointer(side));
  handAt([straight.x, height, straight.z]);
  const inReach = await labelled('right', 'lift it out');
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-build-reach.png'], {});
  check(
    'Building, a hand over a section says that a squeeze lifts it out, and draws no beam',
    inReach.label.startsWith('Straight') && !inReach.beamShown,
    inReach.label.replace(/\n/g, ' / '),
  );
  squeeze('controller-right', 1);
  await waitFor('a section in the hand', () => evalInApp("window.__build.held('right')"), 5000, 200).catch(() => null);
  handAt([straight.x, height + 0.25, straight.z + 0.1]);
  await sleep(1000);
  const lifted2 = built();
  handAt([straight.x + 0.03, height + 0.02, straight.z + 0.02]);
  await waitFor('it to snap', () => evalInApp("window.__build.held('right')?.snaps"), 5000, 200).catch(() => null);
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-build.png'], {});
  squeeze('controller-right', 0);
  await sleep(700);
  const joined = built();
  check(
    'Building, a hand pulls a section off the track, and near its place it clicks back on',
    whole.problems.length === 0 &&
      lifted2.count === whole.count - 1 &&
      lifted2.problems.length === 1 &&
      joined.count === whole.count &&
      joined.problems.length === 0,
    `${whole.count} sections, ${lifted2.count} with one lifted, then ${joined.count} (${joined.problems.join('; ') || 'ready to race'})`,
  );
  const slot = evalInApp("window.__build.rack().find((s) => s.kind === 'r1' && s.side === 1)");
  handAt([slot.x, slot.y + 0.03, slot.z]);
  await sleep(1000);
  squeeze('controller-right', 1);
  await waitFor('a part in the hand', () => evalInApp("window.__build.held('right')"), 5000, 200).catch(() => null);
  handAt([0, 0.9, -1.25]);
  await sleep(1000);
  squeeze('controller-right', 0);
  await sleep(600);
  const extra = built();
  // Point at one of its open ends from above and pull the trigger.
  const end = evalInApp('window.__build.ends()[0]');
  const aimAt = (side, from, at) => {
    iwsdk(['xr', 'set-transform'], { device: `controller-${side}`, position: toOrigin(from) });
    iwsdk(['xr', 'look-at'], { device: `controller-${side}`, target: toOrigin(at) });
  };
  aimAt('right', [end.x, 1.25, end.z + 0.35], [end.x, 0.81, end.z]);
  const offered = await labelled('right', 'Trigger: add it');
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-quick-add.png'], {});
  trigger(1);
  await sleep(400);
  trigger(0);
  await sleep(500);
  const quick = built();
  check(
    'A section comes off the rack onto the table, and pointing at an open end and pulling the trigger adds another',
    extra.count === whole.count + 1 && quick.count === whole.count + 2 && offered.beamShown && offered.reticleShown && offered.length > 0.4,
    `${extra.count} then ${quick.count} sections, offered "${offered.label.replace(/\n/g, ' / ')}", beam ${offered.length.toFixed(2)} m`,
  );
  // The throttle hand's lower button takes it back.
  const lowerButton = (value) => iwsdk(['xr', 'set-gamepad-state'], { device: 'controller-right', buttons: [{ index: 3, value }] });
  lowerButton(1);
  await sleep(400);
  lowerButton(0);
  const undone = await waitFor('the undo', () => built().count === quick.count - 1, 5000, 200).catch(() => false);
  // Both hands point at once, each at its own thing: the left at a plus, changing the piece with its own stick, the right banking a bend.
  const turnedAt = () => evalInApp('window.__debug.world.player.rotation.y');
  const facing = turnedAt();
  const bend = evalInApp(
    "(() => { const s = window.__build.sections.find((s) => ['r2', 'r3'].includes(s.kind) && !s.bank); return { id: s.id, ...s.middle }; })()",
  );
  const plus = evalInApp('window.__build.ends()[0]');
  aimAt('left', [plus.x - 0.1, 1.2, plus.z + 0.4], [plus.x, 0.81, plus.z]);
  aimAt('right', [bend.x, 1.25, bend.z + 0.3], [bend.x, 0.81, bend.z]);
  const leftFirst = await labelled('left', 'Trigger: add it');
  const rightBend = await labelled('right', 'bank this bend');
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-build-both-hands.png'], {});
  thumbstick('controller-left', 1, 0);
  const leftNext = await waitFor('the next piece', () => pointer('left').label !== leftFirst.label && pointer('left'), 5000, 200).catch(
    () => pointer('left'),
  );
  thumbstick('controller-left', 0, 0);
  trigger(1);
  await sleep(400);
  trigger(0);
  const banked = await waitFor(
    'the bend to bank',
    () => evalInApp(`window.__build.sections.find((s) => s.id === ${bend.id})?.bank`),
    5000,
    200,
  ).catch(() => false);
  check(
    'Each hand points for itself: one changes the piece at a plus with its own stick while the other banks a bend with its trigger',
    undone === true &&
      leftFirst.key.startsWith('end') &&
      rightBend.key.startsWith('bend') &&
      leftNext.key.startsWith('end') &&
      leftNext.label !== leftFirst.label &&
      Math.abs(turnedAt() - facing) < 1e-6 &&
      banked === 1 &&
      built().count === extra.count,
    `undo ${undone}, left "${leftFirst.label.split('\n')[0]}" then "${leftNext.label.split('\n')[0]}", right "${rightBend.label.split('\n')[0]}", banked ${banked}`,
  );
  // Again for a 30 degree bank, which stands up into the beam, and once more to lay it flat.
  const bankNow = () => evalInApp(`window.__build.sections.find((s) => s.id === ${bend.id})?.bank`);
  const banks = [];
  for (const [tip, to] of [
    ['bank this bend 30°', 2],
    ['lay this bend flat', 0],
  ]) {
    await labelled('right', tip);
    if (to === 0) iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-steep-bend.png'], {});
    trigger(1);
    await sleep(400);
    trigger(0);
    banks.push(await waitFor(`bank ${to}`, () => bankNow() === to, 5000, 200).catch(() => bankNow()));
  }
  check(
    'The trigger banks a bend at 30 degrees next, and then lays it flat',
    banks.every((b) => b === true) && built().count === extra.count,
    `banked ${banks.join(', ')}`,
  );
  aimAt('left', [-0.4, 1.0, 0.2], [-0.4, 1.4, 1]);
  // A barrier from the rack: one clipped on where the hand points, then the whole of that side, then all of those off again.
  const barriers = () => evalInApp('window.__build.sections.filter((s) => s.barriers).length');
  const pullTrigger = async (label, test) => {
    trigger(1);
    const done = await waitFor(label, () => test(barriers()) && barriers(), 5000, 200).catch(barriers);
    trigger(0);
    await sleep(400);
    return done;
  };
  const shelf = evalInApp("window.__build.rack().find((s) => s.kind === 'barrier' && s.side === 1)");
  handAt([shelf.x, shelf.y + 0.03, shelf.z]);
  await sleep(1000);
  squeeze('controller-right', 1);
  await waitFor('a barrier in the hand', () => evalInApp("window.__build.held('right')?.barrier"), 5000, 200).catch(() => null);
  aimAt('right', [straight.x, 1.25, straight.z + 0.35], [straight.x, 0.81, straight.z + 0.05]);
  const toClip = await labelled('right', 'Trigger: clip it on');
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-build-barrier.png'], {});
  const oneOn = await pullTrigger('a barrier clipped on', (n) => n === 1);
  thumbstick('controller-right', 1, 0);
  await labelled('right', 'clip on all along');
  thumbstick('controller-right', 0, 0);
  const allOn = await pullTrigger('barriers all along that side', (n) => n > 5);
  const toRemove = await labelled('right', 'take off all along');
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-build-barriers.png'], {});
  const allOff = await pullTrigger('the barriers off again', (n) => n === 0);
  squeeze('controller-right', 0);
  await sleep(500);
  check(
    'A barrier from the rack clips onto the edge pointed at, the stick does the whole of that side, and the trigger takes them off again',
    toClip.beamShown && oneOn === 1 && allOn > 5 && toRemove.label.startsWith('Barrier') && allOff === 0 && built().count === extra.count,
    `${oneOn}, then ${allOn}, then ${allOff} sections with barriers, "${toClip.label.replace(/\n/g, ' / ')}"`,
  );
  // A jump while a green plus is offered: nothing is added or changed, and a part in the hand comes too.
  handAt([slot.x, slot.y + 0.03, slot.z]);
  await sleep(1000);
  squeeze('controller-right', 1);
  await waitFor('a part in the hand', () => evalInApp("window.__build.held('right')"), 5000, 200).catch(() => null);
  const carried = await pushAndPoint([across.x, 1, across.z], 4);
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-build-jump.png'], {});
  thumbstick('controller-left', 0, 0);
  await waitFor('the jump', () => walkHead()[2] < -2.4, 8000).catch(() => null);
  await sleep(500);
  const beyond = { at: walkHead(), held: evalInApp("!!window.__build.held('right')"), count: built().count };
  check(
    'Building, the jump brings the part in the hand and leaves the track alone',
    carried.spot === 4 && beyond.at[2] < -2.4 && beyond.held && beyond.count === extra.count,
    `head at ${fmt(beyond.at)}, ${beyond.held ? 'still holding' : 'dropped'}, ${beyond.count} sections`,
  );
  home();
  squeeze('controller-right', 0);
  await sleep(500);
  // Building, the table's edge stops nobody: walk into the middle of it, where the menu opens ahead, and on ending the player is put back beside it.
  iwsdk(['xr', 'set-transform'], { device: 'headset', position: { x: 0, y: 1.6, z: 0 } });
  iwsdk(['xr', 'look-at'], { device: 'headset', target: { x: 0, y: 1.2, z: -3 } });
  await sleep(300);
  thumbstick('controller-right', 0, -1);
  await waitFor('the walk into the table', () => walkHead()[2] < TABLE.z + 0.3, 8000, 100).catch(() => null);
  thumbstick('controller-right', 0, 0);
  await sleep(300);
  const inside = walkHead();
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-build-inside.png'], {});
  await menuButtonPress();
  await sleep(500);
  const menuAt = elementPosition('menu-panel', 'menu-about');
  const menuFrom = Math.hypot(menuAt[0] - inside[0], menuAt[2] - inside[2]);
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-build-inside-menu.png'], {});
  await menuButtonPress();
  evalInApp("(window.__build.ask('cancel'), true)");
  const outside = await waitFor(
    'the player put back beside the table',
    () => {
      const p = walkHead();
      return Math.abs(p[2] - TABLE.z) > TABLE.halfD + 0.4 && !evalInApp('window.__jump.blinking') && p;
    },
    8000,
    100,
  ).catch(() => walkHead());
  check(
    'Building, the player can walk into the table and open the menu there, and is put back beside it when building ends',
    Math.abs(inside[2] - TABLE.z) < TABLE.halfD && menuFrom > 0.8 && menuFrom < 1.8 && Math.abs(outside[2] - TABLE.z) > TABLE.halfD + 0.4,
    `head in the table at ${fmt(inside)}, the menu ${menuFrom.toFixed(2)} m away, then at ${fmt(outside)}`,
  );
  home();
  await sleep(300);
  evalInApp("(window.__build.ask('start'), true)");
  await sleep(500);
  // A new layout starts from an empty table, with nothing of the old track's gantry left, and cancelling brings that back.
  evalInApp("(window.__build.ask('cancel'), true)");
  await sleep(500);
  const lights = () => evalInApp("window.__debug.world.scene.getObjectByName('Start Lights').visible");
  const litBefore = lights();
  await menuButtonPress();
  await rayClick(elementPosition('menu-panel', 'menu-design'));
  // The one just left half built is offered first.
  const startFrom = evalInApp('window.__startScreen.setup.stage');
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-design.png'], {});
  await rayClick(elementPosition('start-panel', 'setup-from-new'));
  await rayClick(elementPosition('start-panel', 'setup-go'));
  const empty = await waitFor('the empty table', () => evalInApp('window.__build.on') && built().count === 0 && !lights(), 5000, 200).catch(
    () => false,
  );
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-new-layout.png'], {});
  evalInApp("(window.__build.ask('cancel'), true)");
  await sleep(500);
  const after = { lights: lights(), sections: evalInApp('window.__track.sections') };
  check(
    'Design offers the track left half built; an empty table has no start lights left behind, and the old track comes back',
    litBefore && startFrom === 'draft' && empty === true && after.lights && after.sections === whole.count,
    `lights ${litBefore}, offered ${startFrom}, empty ${empty}, then ${after.sections} sections, lights ${after.lights}`,
  );
  // With part of the track gone, a sign offers to finish the loop: point at it and pull the trigger.
  evalInApp("(window.__build.ask('cancel'), window.__build.ask('start'), true)");
  await sleep(500);
  evalInApp('window.__build.remove(window.__build.sections.slice(5, 8).map((s) => s.id))');
  const offer = await waitFor('the offer to finish the loop', () => evalInApp('window.__build.offer'), 20000, 200).catch(() => null);
  if (offer) {
    const [x, y, z] = offer.at;
    iwsdk(['xr', 'set-transform'], { device: 'controller-right', position: toOrigin([x, 1.2, z + 0.5]) });
    iwsdk(['xr', 'look-at'], { device: 'controller-right', target: toOrigin([x, y, z]) });
    await waitFor('the sign to light', () => evalInApp('window.__build.offer?.aimed'), 5000, 200).catch(() => null);
  }
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-finish-loop.png'], {});
  const cut = built();
  trigger(1);
  await waitFor('the loop finished', () => built().problems.length === 0, 5000, 200).catch(() => null);
  trigger(0);
  await sleep(500);
  const finished = built();
  check(
    'Pointing at the sign over a gap and pulling the trigger finishes the loop',
    offer !== null && cut.problems.length === 1 && finished.problems.length === 0 && finished.count === cut.count + offer.laid - offer.off,
    `${cut.count} sections ("${cut.hint}"), then ${finished.count} (${finished.problems.join('; ') || 'ready to race'})`,
  );
  // With the loop whole again, the menu and the boards compare its lanes.
  await menuButtonPress();
  const compared = await waitFor(
    'the lanes compared',
    () => evalInApp("/lane/.test(window.__gameMenu.text('menu-about')) && window.__gameMenu.text('menu-about')"),
    5000,
    200,
  ).catch(() => '');
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-build-lanes.png'], {});
  check('A finished loop says how its two lanes compare', /lane.* m.*(ven|air|dvantage)/.test(compared), compared || 'nothing');
  await menuButtonPress();
  evalInApp("(window.__build.ask('cancel'), true)");
  await sleep(500);
  iwsdk(['xr', 'set-device-state'], {});

  // 5c. Another car, and a time trial: a lap driven by the computer driver sets a record, and its ghost runs the next.
  await menuButtonPress();
  await rayClick(elementPosition('menu-panel', 'menu-setup'));
  await rayClick(elementPosition('start-panel', 'setup-tab-car'));
  // The coupe is on the second page of cards.
  await rayClick(elementPosition('start-panel', 'setup-cars-on'));
  await rayClick(elementPosition('start-panel', 'setup-car-sixties'));
  await rayClick(elementPosition('start-panel', 'setup-number-ten'));
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-car-choice.png'], {});
  const chosen = evalInApp('({ car: window.__settings.car, number: window.__settings.number })');
  const seen = evalInApp('window.__car.all().find((c) => c.id === 0)');
  check(
    'The set-up screen changes the car, the style with it, and its number',
    chosen.car === 'sixties' && chosen.number === 17 && seen.model === 'sixties' && seen.number === 17,
    `${JSON.stringify(chosen)}, on the track ${seen.model} ${seen.number}`,
  );
  await rayClick(elementPosition('start-panel', 'setup-mode-race'));
  await rayClick(elementPosition('start-panel', 'setup-tab-rules'));
  await rayClick(elementPosition('start-panel', 'setup-opponent-medium'));
  const pair = await waitFor(
    'a computer car',
    () => {
      const all = evalInApp('window.__car.all()');
      return all.length === 2 && all[1].model === all[0].model && all;
    },
    5000,
  ).catch(() => evalInApp('window.__car.all()'));
  // Night, picked with the ray: the room goes dark and both cars' lamps come on. Then day again for the race.
  const night = () =>
    evalInApp('({ dark: window.__night.dark, glows: window.__night.glows, lamps: window.__night.lamps.map((l) => l.head) })');
  await rayClick(elementPosition('start-panel', 'setup-night-1'));
  const fallen = await waitFor(
    'night to fall',
    () => {
      const n = night();
      return n.dark === 1 && n;
    },
    20000,
  ).catch(night);
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-night.png'], {});
  await rayClick(elementPosition('start-panel', 'setup-night-0'));
  const risen = await waitFor(
    'day to come back',
    () => {
      const n = night();
      return n.dark === 0 && n;
    },
    20000,
  ).catch(night);
  check(
    "Night, picked on the set-up screen, darkens the room and lights both cars' lamps; Day puts them out",
    fallen.dark === 1 && fallen.glows === 8 && fallen.lamps.every((l) => l === 1) && risen.dark === 0 && risen.glows === 0,
    `${JSON.stringify(fallen)}, then ${JSON.stringify(risen)}`,
  );
  // The page watches the wait before the lights itself, with the trigger pulled for its first second, so a slow reply can't miss it.
  evalInApp(`(() => {
    const seen = (window.__early = { looks: 0, moved: 0, done: false });
    window.__startScreen.click('setup-go');
    const places = () => window.__car.all().map((c) => c.distance);
    const from = places();
    window.__car.drive(0.5);
    let until = Infinity;
    const timer = setInterval(() => {
      const now = performance.now();
      if (window.__race.waiting) {
        if (until === Infinity) until = now + 1000;
        seen.looks++;
        seen.moved = Math.max(seen.moved, ...places().map((d, i) => Math.abs(d - from[i])));
      } else if (until !== Infinity) until = 0;
      if (now < until) return;
      clearInterval(timer);
      window.__car.drive(null);
      seen.done = true;
    }, 30);
    return true;
  })()`);
  const early = await waitFor('the wait before the lights', () => evalInApp('window.__early.done && window.__early'), 10000).catch(() =>
    evalInApp('window.__early'),
  );
  check(
    'Before the first light of a race the trigger does nothing and no car moves',
    early.looks > 0 && early.moved === 0,
    JSON.stringify(early),
  );
  await waitFor('the race', () => evalInApp('window.__race.phase') === 'racing', 15000).catch(() => null);
  const setOff = await waitFor('the computer car to set off', () => evalInApp('window.__car.all()[1]?.speed') > 0.2, 8000).catch(
    () => false,
  );
  check(
    'Alone, one computer car of the same type starts in the other lane and races',
    pair.length === 2 &&
      pair[0].lane !== pair[1].lane &&
      pair[1].model === 'sixties' &&
      pair[1].paint !== pair[0].paint &&
      setOff !== false,
    pair.map((c) => `${c.model} ${c.number} in lane ${c.lane}`).join(', '),
  );
  // The menu stops the race, and going on is counted down.
  await menuButtonPress();
  const places = () => evalInApp('({ on: window.__pause.on, at: window.__car.all().map((c) => c.progress) })');
  const stood = places();
  await sleep(1000);
  const later = places();
  evalInApp(`(() => {
    const seen = (window.__counted = []);
    const timer = setInterval(() => {
      const { count, on } = window.__pause;
      if (count > 0 && seen.at(-1) !== count) seen.push(count);
      if (!on) clearInterval(timer);
    }, 30);
    return true;
  })()`);
  await menuButtonPress();
  const goingOn = await waitFor(
    'the race to go on',
    () => {
      const p = places();
      return !p.on && p.at[1] !== later.at[1] && p;
    },
    15000,
  ).catch(places);
  const counted = evalInApp('window.__counted');
  check(
    'Alone, the menu stops the race where it is, and closing it counts down before the cars go on',
    stood.on && later.on && stood.at.every((p, i) => p === later.at[i]) && !goingOn.on && goingOn.at[1] !== later.at[1] && counted[0] === 3,
    `${stood.on ? 'stopped' : 'going on'} at ${stood.at.map((p) => p.toFixed(3))}, then ${later.at.map((p) => p.toFixed(3))}, counted ${counted.join(' ')}`,
  );
  // The Developer page, turned on by pressing the version five times. Skip to the last lap from it, and with the trigger still held each car goes slowly round and stops at the start.
  await menuButtonPress();
  await rayClick(elementPosition('menu-panel', 'menu-settings'));
  const devBefore = evalInApp("window.__gameMenu.shown('settings-tab-developer')");
  const dev = evalInApp(
    "(() => { for (let i = 0; i < 5; i++) window.__gameMenu.click('settings-version'); return { on: window.__settings.dev, page: window.__gameMenu.settingsPage, tab: window.__gameMenu.shown('settings-tab-developer') }; })()",
  );
  check(
    'Five presses on the version turn the Developer page on',
    !devBefore && dev.on && dev.tab && dev.page === 'developer',
    JSON.stringify(dev),
  );
  await sleep(500);
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-developer.png'], {});
  await rayClick(elementPosition('menu-panel', 'menu-last-lap'));
  evalInApp('(window.__car.drive(0.3), true)');
  const flagged = await waitFor('the chequered flags', () => evalInApp('window.__race.flags.out'), 60000).catch(() => false);
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-finish.png'], {});
  const parkedCars = await waitFor(
    'both cars back at the start',
    () => {
      const all = evalInApp('window.__car.all()');
      return all.length === 2 && all.every((c) => c.slowLap === 'home' && c.speed === 0) && all;
    },
    90000,
  ).catch(() => evalInApp('window.__car.all()'));
  check(
    'At the finish the flags come out and each car drives itself slowly back to the start',
    flagged && parkedCars.every((c) => c.slowLap === 'home' && c.speed === 0 && c.progress > 0.2 && c.progress < 0.3),
    parkedCars.map((c) => `${c.slowLap} at ${c.progress.toFixed(2)} m, lane ${c.lane}`).join(', '),
  );
  const standings = await waitFor(
    'the results',
    () => {
      const r = evalInApp(
        "({ open: window.__gameMenu.open, shown: window.__gameMenu.shown('menu-results'), title: window.__gameMenu.text('menu-title'), first: window.__gameMenu.text('result-0-name'), again: window.__gameMenu.text('menu-again') })",
      );
      return r.open && r.shown && r;
    },
    15000,
  ).catch(() => evalInApp("({ open: window.__gameMenu.open, title: window.__gameMenu.text('menu-title') })"));
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-results.png'], {});
  check(
    'Once home, the results come up by themselves, offering to race again',
    standings.open && standings.again === 'Race again',
    JSON.stringify(standings),
  );
  // Put away with Y. The player's own trigger, let go and pulled again: the race is over, so the car stays where it is until another is set up.
  await menuButtonPress();
  evalInApp('(window.__car.drive(null), true)');
  const pull = async (value) => {
    iwsdk(['xr', 'set-gamepad-state'], { device: 'controller-right', buttons: [{ index: 0, value }] });
    await sleep(1500);
  };
  await pull(0);
  await pull(1);
  const still = evalInApp('window.__car.state()');
  await pull(0);
  check(
    'Once the race is over the trigger does nothing, even let go and pulled again',
    still.slowLap === 'home' && still.speed === 0 && Math.abs(still.progress - parkedCars[0].progress) < 0.002,
    `${still.slowLap} at ${still.progress.toFixed(3)} m, ${still.speed} m/s`,
  );
  await menuButtonPress();
  await rayClick(elementPosition('menu-panel', 'menu-setup'));
  await rayClick(elementPosition('start-panel', 'setup-mode-free'));
  const freed = await waitFor('the car to be given back', () => evalInApp('window.__car.state().slowLap') === 'off', 5000).catch(
    () => false,
  );
  check('Choosing another way to play gives the car back to its driver', freed !== false);
  await rayClick(elementPosition('start-panel', 'setup-tab-rules'));
  await rayClick(elementPosition('start-panel', 'setup-opponent-none'));
  await rayClick(elementPosition('start-panel', 'setup-mode-trial'));
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-time-trial-menu.png'], {});
  evalInApp('(window.__trial.clear(), true)');
  await rayClick(elementPosition('start-panel', 'setup-go'));
  evalInApp('(window.__car.drive(0.35), true)');
  const motor = await waitFor(
    'the motor to be heard',
    () => {
      const m = evalInApp('window.__sounds.motors()[0]');
      return m?.hz > 270 && m.gain > 0.03 && m;
    },
    8000,
  ).catch(() => evalInApp('window.__sounds.motors()[0]'));
  check('The motor turns faster and is heard as the car drives off', motor?.hz > 270 && motor.gain > 0.03, JSON.stringify(motor));
  const recorded = await waitFor(
    'a timed lap',
    () => {
      const t = evalInApp('({ ...window.__trial.state(), ghost: window.__trial.ghost() })');
      return t.record > 0 && t.ghost && t;
    },
    90000,
  ).catch(() => evalInApp('({ ...window.__trial.state(), ghost: window.__trial.ghost() })'));
  iwsdk(['xr', 'look-at'], { device: 'headset', target: { x: 0, y: 0.8, z: -1.2 } });
  await sleep(300);
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-time-trial.png'], {});
  check(
    'A time trial lap sets a record, and its ghost drives the next lap',
    recorded.on && recorded.record > 1 && recorded.ghost !== null && onTable(recorded.ghost),
    JSON.stringify(recorded),
  );
  // Off the track with the car set to go back by itself: the page watches, from the crash to the next time over the line.
  evalInApp(`(() => {
    const before = window.__trial.state().laps;
    const seen = (window.__spoilt = { invalid: false, returned: false, counted: null, done: false });
    window.__settings.autoReturn = true;
    window.__car.knockOff();
    const timer = setInterval(() => {
      const { invalid, laps } = window.__trial.state();
      if (invalid) {
        seen.invalid = true;
        seen.returned ||= window.__car.place === 'slot';
      } else if (seen.invalid) {
        seen.counted = laps - before;
        seen.done = true;
        window.__settings.autoReturn = false;
        clearInterval(timer);
      }
    }, 30);
    return true;
  })()`);
  const spoilt = await waitFor('the spoilt lap to end', () => evalInApp('window.__spoilt.done && window.__spoilt'), 90000).catch(() =>
    evalInApp('window.__spoilt'),
  );
  check(
    'Coming off spoils a time trial lap: the car goes back by itself, and the lap does not count',
    spoilt.invalid && spoilt.returned && spoilt.counted === 0,
    JSON.stringify(spoilt),
  );
  const heard = evalInApp('window.__sounds.played');
  check('Cars, crashes and laps make their sounds', heard.crash > 0 && heard.click > 0 && heard.best > 0, JSON.stringify(heard));
  evalInApp("(window.__car.drive(-1), window.__settings.mode = 'free', window.__car.restart(), true)");
  await sleep(500);

  // 6. Spike S9: tracked hands, gripping by pinching (the emulator's hands
  //    can pinch but not make a fist; fists are unit-tested).
  iwsdk(['xr', 'set-input-mode'], { mode: 'hand' });
  await sleep(500);
  const handOffset = (side) => {
    const { result } = iwsdk(['xr', 'get-transform'], { device: `hand-${side}` });
    const grip = evalInApp(
      `window.__debug.world.player.gripSpaces.${side}.getWorldPosition(window.__debug.world.player.position.clone()).toArray()`,
    );
    const o = toOrigin(grip);
    return { x: result.position.x - o.x, y: result.position.y - o.y, z: result.position.z - o.z };
  };
  const handTo = (side, target, duration, offset) => {
    const o = toOrigin(target);
    iwsdk(['xr', 'animate-to'], {
      device: `hand-${side}`,
      position: { x: o.x + offset.x, y: o.y + offset.y, z: o.z + offset.z },
      duration,
    });
  };
  const rightOffset = handOffset('right');
  handTo('right', car().at, 0.5, rightOffset);
  await sleep(700);
  iwsdk(['xr', 'set-select-value'], { device: 'hand-right', value: 1 });
  await place('held');
  handTo('right', [0.1, 1.3, -0.6], 0.6, rightOffset);
  await sleep(1000);
  const pinched = car();
  check('A pinching hand picks up the car', pinched.place === 'held' && pinched.at[1] > TABLE.height + 0.3, `at ${fmt(pinched.at)}`);
  iwsdk(['xr', 'set-select-value'], { device: 'hand-right', value: 0 });
  await sleep(1500);
  iwsdk(['xr', 'set-input-mode'], { mode: 'controller' });
  await sleep(300);

  // 7. Perf log.
  const rows = evalInApp('window.__perf.recorder.rows.length');
  check('Perf CSV is recording', rows > 2, `${rows - 1} rows`);

  // 8. A runtime without the frame-rate API (desktop browsers over Link may
  //    lack it): the game skips the request and measures the rate instead.
  iwsdk(['xr', 'exit'], {});
  await waitFor('XR session to end', () => !iwsdk(['xr', 'status'], {}).result.sessionActive, 10000);
  await sleep(2500);
  const flatHz = evalInApp("window.__perf.recorder.rows.at(-1).split(',')[1]");
  check('Leaving VR stops budgeting frames at the headset rate', flatHz === '60', `latest perf row at ${flatHz} Hz`);
  evalInApp(`(() => {
    const proto = Object.getPrototypeOf(window.__debug.world.session ?? {}) ?? {};
    const target = window.XRSession?.prototype ?? proto;
    Object.defineProperty(target, 'frameRate', { configurable: true, get: () => undefined });
    Object.defineProperty(target, 'supportedFrameRates', { configurable: true, get: () => undefined });
    Object.defineProperty(target, 'updateTargetFrameRate', { configurable: true, value: undefined });
  })()`);
  const pcStart = Date.now();
  await waitFor('XR offer', () => iwsdk(['xr', 'status'], {}).result.sessionOffered, 10000);
  iwsdk(['xr', 'enter'], {});
  const pcRateLog = await waitFor(
    'frame-rate log',
    () => iwsdk(['browser', 'logs'], { count: 200, since: pcStart }).result.find((e) => e.message.includes('[FrameRate] supported')),
    15000,
  ).catch(() => null);
  check('No rate request without the frame-rate API', pcRateLog?.message.includes('requesting=none') === true, pcRateLog?.message);
  const pcPlatform = await waitFor(
    'measured platform report',
    () => evalInApp("window.__platform.mine && window.__platform.mine.hzSource === 'measured' ? window.__platform.mine : null"),
    // The measurement needs 30 frames (src/perf/refresh-rate.ts): at a second a frame, 12 s isn't enough.
    Math.max(12000, 40 * slowestFrameMs()),
  ).catch(() => null);
  check(
    'Refresh rate is measured instead',
    pcPlatform !== null && pcPlatform.hz > 0 && !pcPlatform.canSetRate,
    pcPlatform ? `~${pcPlatform.hz} Hz` : `report ${JSON.stringify(evalInApp('window.__platform.mine'))}`,
  );
  // Hold the left wrist up to see the HUD's platform lines.
  iwsdk(['xr', 'animate-to'], { device: 'controller-left', position: toOrigin([-0.03, 1.38, -0.3]), duration: 0.3 });
  iwsdk(['xr', 'look-at'], { device: 'headset', target: { x: -0.03, y: 1.4, z: -0.3 } });
  await sleep(800);
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-pcvr-hud.png'], {});

  // The game draws its own gloves; IWSDK's controller and hand models (from
  // a CDN, which CI's runners can reach) must not load behind them.
  const inputModels = evalInApp('window.__ownHands.inputModels()');
  check("IWSDK's controller and hand models stay unloaded", inputModels.length === 0, `loaded: ${inputModels.join(', ') || 'none'}`);

  // Console.
  const { result: logs } = iwsdk(['browser', 'logs'], { level: 'error', count: 20, since: startedAt });
  // Controller models come from a CDN the cloud test runner can't reach; a
  // headset can. Ignore only those fetch failures.
  const errors = logs
    .map((entry) => entry.message)
    .filter((m) => !(m.includes('ERR_TUNNEL_CONNECTION_FAILED') || m.includes('webxr-input-profiles')))
    // Module requests cancelled by the page reload at the start of the test.
    .filter((m) => !m.includes('net::ERR_ABORTED'));
  check('No console errors', errors.length === 0, errors.slice(0, 3).join(' | '));

  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exitCode = failed === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error(`ERROR  ${error.message}`);
  // Stopped by the browser, not by a failed check: CI may run it again.
  const retry = error.stalled === true && results.every((r) => r.pass);
  if (retry) console.error(`The emulated browser stopped answering after ${results.length} passed checks (exit ${STALLED}).`);
  if (process.env.GITHUB_ACTIONS) {
    const title = retry ? 'XR test stopped: the emulated browser stopped answering' : 'XR test aborted';
    console.log(`::${retry ? 'warning' : 'error'} title=${title}::${error.message}`.replace(/\r?\n/g, ' '));
  }
  process.exitCode = retry ? STALLED : 1;
});

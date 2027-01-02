#!/usr/bin/env node
/**
 * Two-player network test (spike S4). Builds nothing itself: run `npm run
 * build` first. Starts the local lobby and `vite preview` (which proxies
 * /parties to the lobby), opens the game in two separate browser profiles,
 * joins both to one lobby, and checks:
 *
 * - both reach "connected" over a direct WebRTC data channel;
 * - a third player is turned away (two-player lobbies);
 * - a pose sent by one arrives intact at the other, fingers too;
 * - the opponent moves smoothly while the sender walks in a circle;
 * - the same at about 150 ms RTT with jitter and 1% loss (simulated);
 * - when the host leaves, the other player becomes host and can be rejoined;
 * - voice (spike S5): Chromium's fake microphone (a periodic beep) reaches the
 *   opponent, muting silences it, and the loopback route starts;
 * - throwing and catching (spike S7): the two players throw a block back
 *   and forth across the table; catches that look caught on the catcher's
 *   side stay caught, and the thrower sees the block in the catcher's hand,
 *   on a clean link and at 150 ms RTT;
 * - the lobby lifecycle (spike S10): stepping away, going quiet and a broken
 *   connection;
 * - the practice opponent catches the player's throws and throws them back.
 *
 * Add a check for each feature that two players share (see the building
 * skill in .claude/skills/): what the guest does reaches the host, and both
 * see the host's result, on a clean link and at 150 ms RTT.
 *
 * Writes measured RTT, packet rate and route to artifacts/net-report.json.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const PREVIEW_PORT = 4173;
// The IWSDK Vite plugin serves HTTPS with a local development certificate.
const BASE = `https://localhost:${PREVIEW_PORT}/`;
const QUIET = 'blocks=1&hud=0';

const results = [];
function check(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!pass && process.env.GITHUB_ACTIONS) {
    console.log(`::error title=Net check failed::${name}${detail ? ` (${detail})` : ''}`.replace(/\r?\n/g, ' '));
  }
}

const children = [];
function start(command, args, readyText) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], env: process.env, detached: true });
    children.push(child);
    let output = '';
    const timer = setTimeout(() => reject(new Error(`${command} ${args.join(' ')} did not start:\n${output}`)), 30000);
    const onData = (data) => {
      output += data;
      if (output.includes(readyText)) {
        clearTimeout(timer);
        resolve(child);
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => reject(new Error(`${command} exited with ${code}:\n${output}`)));
  });
}

async function waitFor(label, fn, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await fn();
    if (last) {
      return last;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${label} (last: ${JSON.stringify(last)})`);
}

const state = (page) => page.evaluate(() => window.__net?.session.state ?? 'loading');

async function openPlayer(browser, query, initScript) {
  // A small window keeps software rendering of four pages fast enough for the
  // frame-by-frame motion checks.
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 320, height: 200 } });
  const page = await context.newPage();
  if (initScript) {
    await page.addInitScript(initScript);
  }
  if (process.env.THROTTLE) {
    // Slow the page's CPU, to see how the timing checks fare on a slow CI runner.
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.THROTTLE) });
  }
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
    if (process.env.ONLY_THROW && /^\[Throw/.test(m.text())) console.log(`    ${query.slice(0, 18)} ${m.text()}`);
    if (/^\[(Net|Game|Throw|Bot)\]/.test(m.text())) console.log(`    ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${BASE}?${QUIET}&${query}`);
  await waitFor('the game to load', async () => (await state(page)) !== 'loading', 60000);
  return { context, page, errors };
}

/** Off the set-up screen a friend's arrival brings up, and to the table, as Back does. */
async function toTheTable(...players) {
  for (const p of players) {
    await waitFor('the set-up screen', () => p.page.evaluate(() => window.__startScreen.page === 'setup'), 10000);
    await p.page.evaluate(() => window.__startScreen.click('setup-back'));
  }
}

/**
 * Sender walks its head around a 0.5 m circle at 1 rad/s; the receiver
 * records what it draws each frame. A visible backward step reads as judder.
 */
async function measureMotion(sender, receiver, seconds) {
  await sender.page.evaluate(() => {
    const pose = {
      head: { px: 0, py: 1.6, pz: 0, qx: 0, qy: 0, qz: 0, qw: 1 },
      left: { px: -0.2, py: 1.1, pz: -0.3, qx: 0, qy: 0, qz: 0, qw: 1 },
      right: { px: 0.2, py: 1.1, pz: -0.3, qx: 0, qy: 0, qz: 0, qw: 1 },
      flags: 3,
    };
    const t0 = performance.now();
    // When each packet went out, by the sender's clock (the last few hundred).
    const sends = (window.__testSends = []);
    // Evaluated at send time, so each packet's timestamp matches its pose.
    window.__net.setTestPose((now) => {
      sends.push(now);
      if (sends.length > 400) sends.shift();
      const t = (now - t0) / 1000;
      pose.head.px = 0.5 * Math.cos(t);
      pose.head.pz = 0.5 * Math.sin(t);
      return pose;
    });
  });
  await new Promise((r) => setTimeout(r, 600)); // fill the jitter buffer
  // Until then the receiver can still be drawing its way from the last pose
  // onto the circle: on a slow runner with 150 ms RTT, 600 ms isn't always
  // enough. Start once three frames in a row are on the circle (or after 3 s).
  await receiver.page.evaluate(
    () =>
      new Promise((resolve) => {
        let onCircle = 0;
        const end = performance.now() + 3000;
        const frame = () => {
          const p = window.__net.remotePose();
          onCircle = p && Math.abs(Math.hypot(p.head.px, p.head.pz) - 0.5) < 0.01 ? onCircle + 1 : 0;
          if (onCircle >= 3 || performance.now() > end) resolve();
          else requestAnimationFrame(frame);
        };
        frame();
      }),
  );
  const before = await netStats(receiver.page);
  const sentFrom = await sender.page.evaluate(() => performance.now());
  // At least `seconds`, and on a slow runner (from six frames a second down to two) on until there are enough
  // frames to judge, up to ten times as long: the checks need 20 of them.
  const samples = await receiver.page.evaluate(
    (ms) =>
      new Promise((resolve) => {
        const out = [];
        const start = performance.now();
        const frame = () => {
          const p = window.__net.remotePose();
          if (p) out.push([p.head.px, p.head.pz, performance.now(), window.__net.remoteAtMs, window.__net.lateFrames]);
          const took = performance.now() - start;
          if (took < ms || (out.length < 25 && took < ms * 10)) requestAnimationFrame(frame);
          else resolve(out);
        };
        frame();
      }),
    seconds * 1000,
  );
  // Angle along the circle for each drawn frame; it should only ever advance,
  // at an even speed (1 rad/s) against the time the drawn pose describes.
  // That time, not when this callback ran: the test's frame callback can run
  // before or after the game's in a frame, and on a slow page frames take
  // 100 ms or more, so callback times would make even motion look jerky.
  const angles = samples.map(([x, z]) => Math.atan2(z, x));
  let backwards = 0;
  const backSteps = [];
  let maxRate = 0;
  let maxGapMs = 0;
  const rates = [];
  let last = 0;
  let lastFrom = 0;
  let starved = 0;
  for (let i = 1; i < angles.length; i++) {
    let d = angles[i] - angles[last];
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    // Ignore backward steps under 15 mm: a sender frame hitch or a lost packet
    // can make the brief extrapolation overshoot by about a centimetre.
    if (d < -0.03) {
      backwards++;
      backSteps.push(`${i}:${d.toFixed(4)}`);
    }
    const dt = samples[i][3] - samples[last][3];
    maxGapMs = Math.max(maxGapMs, samples[i][2] - samples[i - 1][2]);
    if (dt < 8) continue; // the same game frame read twice; measure over the next
    // A frame drawn with no packet to draw towards (late: the pose buffer ran dry and held the last pose) and
    // the catch-up once one comes judge the sender's stall, not the drawing: on slow runners the sender's page has
    // stopped for one to three seconds (packets 3.6 s apart under the simulated lag), longer than any buffer can
    // hide, and the next frame jumps to where it should be (fastest 4 to 12 rad/s, nine nightly failures from
    // 2026-11-24 to 12-13). Speed is judged over the frames the buffer could draw smoothly; backward steps and the
    // circle over every frame.
    if (samples[i][4] > samples[lastFrom][4]) {
      starved++;
    } else {
      rates.push((d * 1000) / dt);
      maxRate = Math.max(maxRate, (d * 1000) / dt);
    }
    lastFrom = last;
    last = i;
  }
  const radiusError = Math.max(...samples.map(([x, z]) => Math.abs(Math.hypot(x, z) - 0.5)));
  rates.sort((a, b) => a - b);
  const median = rates[Math.floor(rates.length / 2)] ?? 0;
  // How far off the circle a drawn pose may be. The receiver draws straight lines between the poses it was sent,
  // and a straight line between two points of a circle cuts inside it: by 0.03 mm for packets 22 ms apart (45 Hz,
  // a headset), by 9 mm for packets 375 ms apart (a page sends one with each frame, and a slow runner draws a
  // frame that seldom), by 35 mm when one of those is lost. That much is geometry, not judder, so the 20 mm
  // allowance grows with the widest gap between the packets the receiver had to draw from: the sender's own
  // record of when it sent them, a lost packet joining the gaps on either side of it.
  const after = await netStats(receiver.page);
  const sends = await sender.page.evaluate(() => window.__testSends);
  const lost = Math.max(0, after.lost - before.lost);
  // The receiver draws the past, so the first frames were drawn from packets sent before the sampling began.
  const from = sentFrom - Math.max(before.renderDelayMs, after.renderDelayMs) - 100;
  let first = sends.findIndex((t) => t > from);
  first = Math.max(0, (first < 0 ? sends.length : first) - 1);
  let packetGapMs = 0;
  for (let i = first; i + 1 + lost < sends.length; i++) {
    packetGapMs = Math.max(packetGapMs, sends[i + 1 + lost] - sends[i]);
  }
  const chord = 0.5 * (1 - Math.cos(packetGapMs / 2000)); // 0.5 m circle at 1 rad/s
  const radiusAllowed = Math.max(0.02, chord + 0.01);
  return {
    frames: samples.length,
    backwards,
    backSteps,
    maxRate,
    median,
    maxGapMs,
    radiusError,
    radiusAllowed,
    packetGapMs,
    lost,
    starved,
  };
}

/** What a motion check found, for its line in the log. */
function motionDetail(m) {
  return (
    `${m.frames} frames, ${m.backwards} backward steps ${m.backSteps.join(' ')}, fastest ${m.maxRate.toFixed(2)} rad/s vs median ${m.median.toFixed(2)} ` +
    `(${m.starved} steps after a dry buffer not judged), ` +
    `longest frame ${m.maxGapMs.toFixed(0)} ms, off circle by ${(m.radiusError * 1000).toFixed(1)} mm ` +
    `(${(m.radiusAllowed * 1000).toFixed(0)} mm allowed: packets up to ${m.packetGapMs.toFixed(0)} ms apart, ${m.lost} lost)`
  );
}

/** Loudest level of the opponent's voice over `ms`. */
function peakVoiceLevel(page, ms) {
  return page.evaluate(
    (duration) =>
      new Promise((resolve) => {
        let peak = 0;
        const end = performance.now() + duration;
        const tick = () => {
          peak = Math.max(peak, window.__net.voice.remoteLevel());
          if (performance.now() < end) setTimeout(tick, 10);
          else resolve(peak);
        };
        tick();
      }),
    ms,
  );
}

/**
 * `fetches`: act more like a person, for the practice opponent, whose throws
 * leave up to a frame late on a slow page, and can pass between two frames.
 * Reach for a block once it is flying, as the opponent does (up to REACH m),
 * and pick up one of theirs that has fallen (the opponent never does, so one
 * missed catch would end the throwing).
 */
const throwLoop = ([mine, other, seed, first, durationMs, fetches = false]) => {
  let rnd = seed;
  const random = () => (rnd = (rnd * 16807) % 2147483647) / 2147483647;
  const jitter = (p, r) => p.map((v) => v + (random() * 2 - 1) * r);
  const T = window.__throw;
  const N = window.__net;
  const me = N.session.isHost ? 0 : 1;
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const FLIGHT = 0.5,
    SWING_MS = 250,
    WINDUP_MS = 300,
    REACH = 0.25,
    HAND_SPEED = 4;
  let last = performance.now();
  const s = {
    phase: 'ready',
    since: performance.now(),
    hand: jitter(mine, 0.1),
    squeeze: false,
    from: null,
    start: null,
    v: null,
    throws: 0,
    catches: 0,
    kept: 0,
    lost: 0,
    misses: 0,
    pickups: 0,
    remoteHeldSince: 0,
    maxHeldError: 0,
    heldChecks: 0,
    released: false,
    done: false,
    endAt: performance.now() + durationMs,
  };
  window.__throwScript = s;
  T.stats.maxHandoverOffset = 0;
  T.stats.handoverOffsets.length = 0;
  const set = (phase) => {
    s.phase = phase;
    s.since = performance.now();
  };
  T.setTestHand('right', (now) => {
    const t = now - s.since;
    let p = s.hand;
    let squeeze = s.squeeze;
    if (s.phase === 'windup') {
      const k = Math.min(1, t / WINDUP_MS);
      p = s.from.map((v, i) => v + (s.start[i] - v) * k);
      squeeze = true;
    } else if (s.phase === 'swing') {
      const k = t / 1000; // keeps moving through the release, as a real arm does
      p = s.start.map((v, i) => v + s.v[i] * k);
      squeeze = t < SWING_MS;
      // The hand lets go here, in the frame the game reads it. Only then may
      // the script move on: if its own frame callback ran first and put the
      // hand back at rest, the game would see the hand stop dead at the
      // release and throw at two-thirds speed.
      if (!squeeze) s.released = true;
    }
    return { x: p[0], y: p[1], z: p[2], squeeze };
  });
  if (first) {
    T.place(0, ...s.hand);
    s.squeeze = true;
  }
  const tick = () => {
    const now = performance.now();
    const o = T.objects()[0];
    const held = o.heldBy === 'right';
    const t = now - s.since;
    const dt = (now - last) / 1000;
    last = now;
    if (s.phase === 'ready') {
      if (held) {
        set('holding');
      } // A slow page sees it only once a frame: squeeze if it could be here by the next.
      else if (o.remote && o.speed > 1.5 && !o.remoteHeld && (fetches || dist(o.pos, s.hand) < 0.6 + o.speed * dt)) {
        s.squeeze = true;
        set('catching');
      } else if (o.owner === me && !o.remote && o.speed < 0.2 && t > 1500 && now < s.endAt) {
        // It fell: pick it up again.
        s.pickups++;
        T.place(0, ...s.hand);
        s.squeeze = true;
      } else if (fetches && o.remote && !o.remoteHeld && o.speed < 0.2 && t > 1500 && now < s.endAt) {
        // Theirs, and it fell: reach for it, and squeeze once the hand is there.
        s.pickups++;
        s.hand = o.pos.slice();
        set('fetching');
      }
    } else if (s.phase === 'fetching') {
      if (held) {
        set('holding');
      } else if (t > 2000) {
        s.squeeze = false;
        s.hand = jitter(mine, 0.1);
        set('ready');
      } else if (t > 500) s.squeeze = true;
    } else if (s.phase === 'catching') {
      if (held) {
        s.catches++;
        s.pendingCatch = true;
        set('holding');
      } else if (t > (fetches ? 1000 : 700)) {
        s.misses++;
        s.squeeze = false;
        set('ready');
      } else if (fetches) {
        const step = Math.min(1, (HAND_SPEED * dt) / (dist(o.pos, s.hand) || 1));
        const to = s.hand.map((v, i) => v + (o.pos[i] - v) * step);
        const out = Math.max(1, dist(to, mine) / REACH);
        s.hand = to.map((v, i) => mine[i] + (v - mine[i]) / out);
      }
    } else if (s.phase === 'holding') {
      if (!held) {
        // The host had it first: the hand let go.
        if (s.pendingCatch) s.lost++;
        s.pendingCatch = false;
        s.squeeze = false;
        set('ready');
      } else {
        if (s.pendingCatch && t > 400) {
          s.pendingCatch = false;
          if (!o.pending && o.owner === me) s.kept++;
          else s.lost++;
        }
        if (t > 600 && now < s.endAt) {
          const target = jitter(other, 0.08);
          s.v = [0, 1, 2].map((i) => (target[i] - mine[i]) / FLIGHT + (i === 1 ? 0.5 * 9.81 * FLIGHT : 0));
          s.start = mine.map((v, i) => v - (s.v[i] * SWING_MS) / 1000);
          s.from = s.hand.slice();
          set('windup');
        }
      }
    } else if (s.phase === 'windup') {
      if (t > WINDUP_MS) set('swing');
    } else if (s.phase === 'swing') {
      if (s.released) {
        s.released = false;
        s.throws++;
        s.squeeze = false;
        s.hand = jitter(mine, 0.1);
        set('ready');
      }
    }
    // Thrower's view: once the opponent has held the block for half a
    // second, it should be drawn in their drawn hand.
    if (o.remote && o.remoteHeld) {
      if (!s.remoteHeldSince) s.remoteHeldSince = now;
      const r = N.remotePose();
      if (r && now - s.remoteHeldSince > 500) {
        s.heldChecks++;
        const err = dist(o.pos, [r.right.px, r.right.py, r.right.pz]);
        if (err > s.maxHeldError) {
          s.maxHeldError = err;
          s.worstHeld = {
            block: o.pos.map((v) => +v.toFixed(2)),
            hand: [r.right.px, r.right.py, r.right.pz].map((v) => +v.toFixed(2)),
            heldMs: Math.round(now - s.remoteHeldSince),
            phase: s.phase,
            epoch: o.epoch,
          };
        }
      }
    } else {
      s.remoteHeldSince = 0;
    }
    // (A last catch is still to be seen kept, or lost.)
    if (now < s.endAt + (s.pendingCatch ? 6000 : 1500)) requestAnimationFrame(tick);
    else {
      T.setTestHand('right', null);
      s.done = true;
    }
  };
  requestAnimationFrame(tick);
};

/**
 * The two players throw block 0 back and forth with scripted right hands:
 * the host stands behind the start (right), the guest leans over the table (left),
 * about 2.3 m apart. Each throw aims within 8 cm of
 * the other player's catch spot with a 0.5 s flight; each catcher holds
 * its hand within 10 cm of its spot and squeezes when the block, as drawn on
 * its own screen, comes within 60 cm, like a person reacting to what they
 * see (sooner on a page so slow that it would be past by the next frame). A
 * block that falls is picked up again by its owner.
 */
/**
 * Wait until pose packets flow both ways. A freshly loaded page connects
 * before its first frames, so on a slow runner it can be seconds before it
 * sends poses or picks anything up.
 */
async function waitForPoses(pages, count = 30) {
  const received = () => Promise.all(pages.map((p) => p.page.evaluate(() => window.__net.received)));
  const start = await received();
  await waitFor('pose packets both ways', async () => (await received()).every((n, i) => n - start[i] >= count), 20000);
}

/** The fewest throws a run is judged by. */
const LEAST_THROWS = 6;

/** Throw for `seconds`, or on a slow page for as long as `LEAST_THROWS` take, up to four times that. */
async function throwAndCatch(host, guest, seconds) {
  const HOST_SPOT = [0.6, 1.2, 0.9];
  const GUEST_SPOT = [-0.6, 1.3, -1.1];
  await host.page.evaluate(throwLoop, [HOST_SPOT, GUEST_SPOT, 12345, true, seconds * 4000]);
  await guest.page.evaluate(throwLoop, [GUEST_SPOT, HOST_SPOT, 54321, false, seconds * 4000]);
  const began = Date.now();
  const thrown = () => Promise.all([host, guest].map((p) => p.page.evaluate(() => window.__throwScript.throws)));
  await waitFor(
    'enough throws',
    async () => {
      const [h, g] = await thrown();
      const time = Date.now() - began;
      return time > seconds * 4000 || (time > seconds * 1000 && h + g >= LEAST_THROWS);
    },
    (seconds * 4 + 15) * 1000,
  );
  await Promise.all([host, guest].map((p) => p.page.evaluate(() => (window.__throwScript.endAt = performance.now()))));
  await waitFor(
    'the throwing to finish',
    async () => (await Promise.all([host, guest].map((p) => p.page.evaluate(() => window.__throwScript.done)))).every(Boolean),
    15000,
  );
  const read = (p) =>
    p.page.evaluate(() => {
      // The script's own working state, left out of the report.
      const omit = [
        'done',
        'phase',
        'since',
        'hand',
        'squeeze',
        'from',
        'start',
        'v',
        'pendingCatch',
        'remoteHeldSince',
        'released',
        'endAt',
      ];
      const rest = Object.fromEntries(Object.entries(window.__throwScript).filter(([key]) => !omit.includes(key)));
      return {
        ...rest,
        handoverOffset: window.__throw.stats.maxHandoverOffset,
        handoverOffsets: window.__throw.stats.handoverOffsets.slice(),
        refused: window.__throw.stats.refused,
      };
    });
  return { host: await read(host), guest: await read(guest) };
}

/** Checks for one throwAndCatch run. */
function checkThrows(label, r, maxSlide) {
  const catches = r.host.catches + r.guest.catches;
  const kept = r.host.kept + r.guest.kept;
  const throws = r.host.throws + r.guest.throws;
  const detail = `${throws} throws, ${catches} caught (host ${r.host.catches}, guest ${r.guest.catches}), ${kept} kept, ${r.host.misses + r.guest.misses} missed, ${r.host.pickups + r.guest.pickups} picked up again`;
  check(
    `Throws are caught (${label})`,
    throws >= LEAST_THROWS && catches >= 0.6 * throws && r.host.catches > 0 && r.guest.catches > 0,
    detail,
  );
  check(`Catches that look caught stay caught (${label})`, catches > 0 && kept >= 0.9 * catches, detail);
  const heldError = Math.max(r.host.maxHeldError, r.guest.maxHeldError);
  check(
    `The thrower sees the block in the catcher's hand (${label})`,
    r.host.heldChecks > 0 && r.guest.heldChecks > 0 && heldError < 0.15,
    `largest gap ${(heldError * 100).toFixed(1)} cm: ${JSON.stringify((r.host.maxHeldError > r.guest.maxHeldError ? r.host : r.guest).worstHeld)}`,
  );
  // When the catch reaches the thrower, their view of the block slides from
  // its own flight to the catcher's hand; it should be a nudge, not a jump.
  // Judged on the median hand-over: the worst one depends mostly on the frame
  // rate of the cloud's software-rendered pages (15-30 fps), which sets how
  // far a block moves between the catcher's catch checks.
  const slides = [...r.host.handoverOffsets, ...r.guest.handoverOffsets].sort((a, b) => a - b);
  const median = slides.length ? slides[slides.length >> 1] : Number.POSITIVE_INFINITY;
  const worst = slides.length ? slides[slides.length - 1] : Number.NaN;
  check(
    `The hand-over looks smooth to the thrower (${label})`,
    median < maxSlide,
    `median slide ${(median * 100).toFixed(0)} cm (limit ${(maxSlide * 100).toFixed(0)} cm), worst ${(worst * 100).toFixed(0)} cm over ${slides.length} hand-overs`,
  );
}

async function lobbyChecks(browser, host, guest) {
  // Your colours: each player's pick, told on connecting and on changing.
  const colors = async () =>
    Promise.all([host, guest].map((p) => p.page.evaluate(() => ({ mine: window.__net.color, theirs: window.__net.remoteColor }))));
  const [h0, g0] = await colors();
  // The set-up screen's swatches pick a colour.
  const pick = (g0.mine + 1) % 8;
  await guest.page.evaluate((i) => window.__startScreen.click(`setup-colour-${i}`), pick);
  const recolored = await waitFor(
    'the host to see the new coat',
    async () => {
      const [h] = await colors();
      return h.theirs === pick ? h : null;
    },
    3000,
  ).catch(() => null);
  check(
    'Each player sees the coat colour the other picked',
    h0.theirs === g0.mine && g0.theirs === h0.mine && recolored !== null,
    `host sees ${h0.theirs} (guest wears ${g0.mine}), guest sees ${g0.theirs} (host wears ${h0.mine}), then ${recolored ? `host sees ${recolored.theirs}` : 'no change seen'}`,
  );

  // Microphone up front, on a page that hasn't joined a lobby. This page also
  // pretends to have a VR headset, for the Enter VR button.
  const solo = await openPlayer(browser, 'name=Di', () => {
    const xr = navigator.xr ?? {};
    window.__vrRequests = 0;
    xr.isSessionSupported = async (mode) => mode === 'immersive-vr';
    xr.requestSession = async (mode, options) => {
      window.__vrRequests++;
      window.__vrOptions = options;
      throw new DOMException('No headset in this test', 'NotSupportedError');
    };
    if (!navigator.xr) {
      Object.defineProperty(navigator, 'xr', { value: Object.assign(xr, { addEventListener() {}, removeEventListener() {} }) });
    }
  });
  const mic = (page) =>
    page.evaluate(() => ({
      text: document.getElementById('lobby-mic').textContent,
      button: getComputedStyle(document.getElementById('lobby-allow-mic')).display !== 'none',
      open: window.__net.voice.micTrack !== null,
    }));
  const before = await mic(solo.page);
  if (before.button) {
    await solo.page.evaluate(() => document.getElementById('lobby-allow-mic').click());
  }
  const after = await waitFor(
    'the microphone to be allowed',
    async () => {
      const m = await mic(solo.page);
      return m.text.startsWith('Microphone allowed') ? m : null;
    },
    5000,
  ).catch(() => null);
  check(
    'A page asks for the microphone up front without keeping it open',
    after !== null && !after.button && !after.open,
    `before: "${before.text}"${before.button ? ' with the Allow button' : ''}; after: ${after ? `"${after.text}", mic ${after.open ? 'open' : 'closed'}` : 'never allowed'}`,
  );

  // The page's own Enter VR button stays once a lobby is joined (the browser's
  // offer can be withdrawn then), and asks for a VR session.
  const enterVr = () =>
    solo.page.evaluate(() => {
      const b = document.getElementById('lobby-enter-vr');
      return b !== null && getComputedStyle(b).display !== 'none';
    });
  const shownSolo = await waitFor('the Enter VR button', enterVr, 5000).catch(() => false);
  // Di hosts a game: the set-up screen comes straight up with its code, and Back gives it up again.
  await solo.page.evaluate(() => window.__startScreen.click('start-host'));
  const hosting = await waitFor(
    'Di waiting for a friend',
    async () =>
      (await state(solo.page)) === 'waiting'
        ? solo.page.evaluate(() => {
            const s = window.__startScreen;
            const seen = { page: s.page, title: s.text('setup-title'), code: s.text('setup-code'), go: s.text('setup-go') };
            const inUrl = new URLSearchParams(location.search).get('room');
            s.click('setup-back');
            // The race it set up is kept for next time; the checks of what is kept, below, start from nothing.
            localStorage.removeItem('bright-sparkz.settings');
            return { ...seen, inUrl, after: s.page, room: window.__net.room };
          })
        : null,
    10000,
  ).catch(() => null);
  check(
    'Hosting goes straight to the set-up screen, with the code on it',
    hosting !== null &&
      hosting.page === 'setup' &&
      /^[A-Z]{4}$/.test(hosting.code) &&
      hosting.code === hosting.inUrl &&
      hosting.go === 'Drive while you wait' &&
      hosting.after === 'home' &&
      hosting.room === '',
    JSON.stringify(hosting),
  );
  // Di joins a lobby of her own by typing its code on the start screen's keypad: the fourth letter joins.
  await solo.page.evaluate(() => {
    const s = window.__startScreen;
    s.click('start-join');
    for (const key of ['S', 'V', 'del', 'W', 'R', 'T']) {
      s.click(`key-${key}`);
    }
  });
  const typed = await waitFor(
    'Di waiting in the lobby',
    async () =>
      (await state(solo.page)) === 'waiting'
        ? solo.page.evaluate(() => ({
            page: window.__startScreen.page,
            status: window.__startScreen.text('start-lobby-status'),
            title: window.__startScreen.text('start-lobby-title'),
            url: location.search,
          }))
        : null,
    10000,
  ).catch(() => null);
  check(
    'The start screen joins a lobby typed on its keypad',
    typed !== null &&
      typed.page === 'lobby' &&
      typed.title === 'SWRT' &&
      typed.status === 'Nobody else is in game SWRT yet.' &&
      typed.url.includes('room=SWRT'),
    JSON.stringify(typed),
  );
  const shownInLobby = await enterVr();
  await solo.page.evaluate(() => document.getElementById('lobby-enter-vr').click());
  const requests = await waitFor('a VR session request', () => solo.page.evaluate(() => window.__vrRequests), 3000).catch(() => 0);
  check(
    'The page has its own Enter VR button, kept after joining a lobby',
    shownSolo && shownInLobby && requests > 0,
    `shown ${shownSolo ? 'solo' : 'not solo'}, ${shownInLobby ? 'and' : 'but not'} in a lobby; ${requests} session request(s) on click`,
  );
  // A PC browser (this one) isn't asked for WebXR Layers (sessionInitFor in src/vr-messages.ts).
  const vrOptions = await solo.page.evaluate(() => window.__vrOptions ?? null);
  check(
    'A PC VR request leaves out WebXR Layers and keeps the floor',
    vrOptions !== null && !vrOptions.optionalFeatures.includes('layers') && vrOptions.optionalFeatures.includes('local-floor'),
    JSON.stringify(vrOptions),
  );
  // A refused request says why under the button, and the button can be pressed again.
  const vrNote = await waitFor(
    "the reason VR didn't start",
    () =>
      solo.page.evaluate(() => {
        const note = document.getElementById('lobby-vr-status');
        const b = document.getElementById('lobby-enter-vr');
        return note && getComputedStyle(note).display !== 'none' && note.textContent.startsWith("VR didn't start")
          ? { text: note.textContent, disabled: b.disabled }
          : null;
      }),
    3000,
  ).catch(() => null);
  check(
    'A refused VR request says why on the lobby panel',
    vrNote !== null && vrNote.text.includes('No headset in this test') && !vrNote.disabled,
    vrNote ? `"${vrNote.text}", button ${vrNote.disabled ? 'disabled' : 'ready'}` : 'no reason shown',
  );

  // The game menu changes the frame rate straight away, and keeps the choice.
  const hz = await solo.page.evaluate(() => {
    const m = window.__gameMenu;
    m.toggle(true);
    const before = m.selected('row-hz-2');
    m.click('row-hz-0');
    return {
      label: m.text('row-hz-label'),
      lit90Before: before,
      lit72: m.selected('row-hz-0'),
      hz: window.__settings.hz,
      stored: localStorage.getItem('bright-sparkz.settings'),
    };
  });
  check(
    'The game menu changes the frame rate straight away',
    hz.label === 'Frame rate (Hz)' && hz.lit90Before && hz.lit72 && hz.hz === 72 && hz.stored === 'hz=72',
    JSON.stringify(hz),
  );
  const height = await solo.page.evaluate(() => {
    const m = window.__gameMenu;
    m.click('height-up');
    m.click('height-up');
    m.click('height-down');
    const result = {
      shown: m.text('height-value'),
      height: window.__body.state.choice.height,
      ownLit: m.selected('height-own'),
      stored: localStorage.getItem('bright-sparkz.settings'),
    };
    m.click('height-own');
    result.backToOwn = window.__body.state.choice.height === 0 && m.selected('height-own');
    m.toggle(false);
    return result;
  });
  // Not in VR, the player's own height isn't measured: steps go from 1.75 m.
  check(
    "The game menu steps the character height 5 cm at a time, keeps it, and goes back to the player's own",
    height.shown === '1.80 m' && height.height === 1.8 && !height.ownLit && height.stored === 'hz=72&height=1.8' && height.backToOwn,
    JSON.stringify(height),
  );

  // One that is read as the game loads: turning shadows on saves the choice and loads the page again with it.
  await Promise.all([
    solo.page.waitForNavigation({ waitUntil: 'load' }),
    solo.page.evaluate(() => {
      window.__gameMenu.toggle(true);
      // Not before this reply is out: the page goes with it.
      setTimeout(() => window.__gameMenu.click('row-shadows-1'), 50);
    }),
  ]);
  await waitFor('the game to reload', async () => (await state(solo.page).catch(() => 'loading')) !== 'loading', 60000);
  const saved = await solo.page.evaluate(() => {
    window.__gameMenu.toggle(true);
    return {
      shadows: window.__settings.shadows,
      hz: window.__settings.hz,
      url: location.search,
      stored: localStorage.getItem('bright-sparkz.settings'),
      shown: window.__gameMenu.selected('row-shadows-1'),
    };
  });
  check(
    'A setting read as the game loads is saved and loads the page again, keeping the others',
    saved.shadows === true && saved.shown && saved.hz === 72 && !saved.url.includes('shadows') && saved.url.includes('name=Di'),
    `shadows ${saved.shadows ? 'on' : 'off'} (${saved.shown ? '' : 'not '}lit in the menu), ${saved.hz} Hz, URL ${saved.url}, saved ${saved.stored}`,
  );
  await solo.context.close();
}

/** Spike S10: what one player sees of the opponent. */
const lobby = (page) =>
  page.evaluate(() => ({
    status: window.__opponent.status,
    paused: window.__opponent.paused,
    signVisible: window.__opponent.signVisible,
    message: window.__opponent.message,
  }));

/** Make `page` look hidden (headset off or tab switched), or visible again, through the real visibilitychange path. */
function setPageHidden(page, hidden) {
  return page.evaluate((h) => {
    Object.defineProperty(document, 'visibilityState', { value: h ? 'hidden' : 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

/** Wait for `page`'s lobby status to become `status`; returns what it saw then. */
function waitForOpponent(page, status, timeoutMs = 10000) {
  return waitFor(
    `lobby status ${status}`,
    async () => {
      const c = await lobby(page);
      return c.status === status ? c : null;
    },
    timeoutMs,
  ).catch(() => null);
}

/**
 * Spike S10: the game pauses when the opponent can't play and carries on
 * when they're back. `host` and `guest` are connected players.
 */
async function lifecycleChecks(host, guest) {
  // The guest takes off the headset: the host's game waits.
  await setPageHidden(guest.page, true);
  const away = await waitForOpponent(host.page, 'away');
  if (process.env.SHOT_DIR) {
    await host.page.setViewportSize({ width: 960, height: 600 });
    await host.page.evaluate(() =>
      document.querySelectorAll('body > div:not(#scene-container)').forEach((e) => {
        e.style.display = 'none';
      }),
    );
    await host.page.waitForTimeout(500);
    await host.page.screenshot({ path: `${process.env.SHOT_DIR}/lobby-away.png` });
  }
  check(
    'An opponent who steps away pauses the game, with a sign saying so',
    away !== null && away.paused && away.signVisible,
    away ? `"${away.message}"` : 'host never saw the opponent away',
  );
  await setPageHidden(guest.page, false);
  const back = await waitForOpponent(host.page, 'together');
  check(
    'The game carries on when the opponent is back',
    back !== null && !back.paused && !back.signVisible,
    back ? `status ${back.status}` : 'never back',
  );

  // Nothing arrives from the guest for 3 s (a frozen page or a dying network).
  await host.page.evaluate(() => window.__net.session.blackout(3000));
  const silent = await waitForOpponent(host.page, 'silent', 5000);
  const recovered = await waitForOpponent(host.page, 'together', 8000);
  check(
    'An opponent who goes quiet pauses the game until packets flow again',
    silent !== null && silent.paused && recovered !== null,
    silent ? `"${silent.message}"` : 'never reported silent',
  );

  // The guest's connection fails: both get back into the room on their own.
  // Reconnecting can take under a second, so look at each side's status history.
  // It keeps only the last 16, so count from the total ever seen, not its length.
  const started = Date.now();
  const mark = (page) => page.evaluate(() => window.__opponent.changes);
  const [hostMark, guestMark] = [await mark(host.page), await mark(guest.page)];
  const since = (page, from) =>
    page.evaluate((n) => {
      const { history, changes } = window.__opponent;
      return history.slice(Math.max(0, history.length - (changes - n)));
    }, from);
  await guest.page.evaluate(() => window.__net.session.breakConnection());
  let reconnected = true;
  await waitFor(
    'both reconnected',
    async () => (await state(host.page)) === 'connected' && (await state(guest.page)) === 'connected',
    30000,
  ).catch(() => {
    reconnected = false;
  });
  const seconds = (Date.now() - started) / 1000;
  const rejoins = await guest.page.evaluate(() => window.__net.session.rejoins);
  const after = reconnected ? await waitForOpponent(host.page, 'together') : null;
  await waitForOpponent(guest.page, 'together');
  const hostSaw = await since(host.page, hostMark);
  const guestSaw = await since(guest.page, guestMark);
  const pausedOn = (seen) => seen.some((st) => st === 'reconnecting' || st === 'waiting');
  check(
    'A failed connection reconnects by itself and the game carries on',
    reconnected && rejoins >= 1 && pausedOn(hostSaw) && pausedOn(guestSaw) && after !== null,
    `guest saw ${guestSaw.join(' > ')}, host saw ${hostSaw.join(' > ')}, back in ${seconds.toFixed(1)} s after ${rejoins} rejoin(s)`,
  );
}

/**
 * The practice opponent: one scripted player (the host) and a page set to
 * play as the bot. The player rings the bell, cranks alone, hauls alone and
 * throws to the bot; the bot should make each of those two-player things work.

/**
 * The practice opponent: one scripted player (the host) and a page set to
 * play as the bot. The player throws to the bot, which catches and throws
 * back. Add a check here for each two-player job the bot learns.
 */
/** Both pages' view of the cars and the race, taken as nearly together as can be. */
function bothSee(host, guest) {
  const look = () => ({
    me: window.__car.me,
    cars: window.__car.all(),
    track: window.__track.name,
    bumps: window.__car.bumps,
    phase: window.__race.phase,
    goIn: window.__race.goIn(),
    news: window.__race.news,
  });
  return Promise.all([host.page.evaluate(look), guest.page.evaluate(look)]);
}

/** The cars and the race (docs/racing.md), between two players. */
async function raceChecks(host, guest) {
  const [h0, g0] = await bothSee(host, guest);
  check(
    'Each player has a car of their own, side by side in different lanes',
    h0.me === 0 &&
      g0.me === 1 &&
      h0.cars.length === 2 &&
      g0.cars.length === 2 &&
      h0.cars.every((c, i) => c.lane === g0.cars[i].lane) &&
      h0.cars[0].lane !== h0.cars[1].lane,
    `host drives ${h0.me}, guest ${g0.me}, ${h0.cars.length} and ${g0.cars.length} cars`,
  );

  await guest.page.evaluate(() => window.__track.choose('4'));
  const same = await waitFor(
    'the new track on both pages',
    async () => {
      const [h, g] = await bothSee(host, guest);
      return h.track === 'Crossroads' && g.track === 'Crossroads';
    },
    5000,
  ).catch(() => false);
  check('The guest picks a track and both have it', same);
  await host.page.evaluate(() => window.__track.choose('1'));
  await waitFor('the oval again', async () => (await bothSee(host, guest))[1].track === 'Oval', 5000);

  // The guest drives: the host sees the car where the guest has it.
  await guest.page.evaluate(() => window.__car.drive(0.3));
  await guest.page.waitForTimeout(2500);
  let worst = 0;
  let speed = 0;
  for (let i = 0; i < 8; i++) {
    const [h, g] = await bothSee(host, guest);
    const a = h.cars[1].at;
    const b = g.cars[1].at;
    worst = Math.max(worst, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
    speed = Math.max(speed, g.cars[1].speed);
    await guest.page.waitForTimeout(250);
  }
  check(
    "The host sees the guest's car where the guest has it",
    speed > 0.8 && worst < 0.35,
    `${speed.toFixed(2)} m/s, at most ${(worst * 100).toFixed(0)} cm apart (two frames of a slow test page are up to 20)`,
  );

  // It comes off, and the host puts it back for them.
  await guest.page.evaluate(() => {
    window.__car.drive(null);
    window.__car.knockOff();
  });
  await guest.page.waitForTimeout(2500);
  const [hOff, gOff] = await bothSee(host, guest);
  const lying = Math.hypot(...hOff.cars[1].at.map((v, i) => v - gOff.cars[1].at[i]));
  await host.page.evaluate(() => window.__car.help(1));
  const back = await waitFor(
    "the guest's car back in its slot",
    async () => {
      const [h, g] = await bothSee(host, guest);
      return h.cars[1].place === 'slot' && g.cars[1].place === 'slot' && g.cars[1].owned;
    },
    5000,
  ).catch(() => false);
  check(
    "A car that comes off lies in the same place for both, and one player puts back the other's",
    gOff.cars[1].place === 'loose' && hOff.cars[1].place === 'loose' && lying < 0.05 && back,
    `${gOff.cars[1].place}, ${(lying * 100).toFixed(1)} cm apart, then ${back ? 'back' : 'not back'}`,
  );

  // Contact: the host runs into the back of the guest's standing car.
  await guest.page.evaluate(() => window.__car.put(0, 3.2));
  await host.page.evaluate(() => window.__car.put(0, 2.6));
  await host.page.waitForTimeout(500);
  const [hB] = await bothSee(host, guest);
  await host.page.evaluate(() => window.__car.put(0, 2.6, 1.8));
  await host.page.waitForTimeout(1500);
  const [hA, gA] = await bothSee(host, guest);
  check(
    'A car run into from behind is knocked on, on both pages',
    hA.bumps > hB.bumps && gA.bumps > 0 && gA.cars[1].distance > 3.21,
    `${hA.bumps - hB.bumps} knock(s), the guest's car moved ${((gA.cars[1].distance - 3.2) * 100).toFixed(0)} cm`,
  );

  // The host turns the table to the traditional style: every car changes to its opposite number, on plain track.
  // Computer cars, left on from playing alone, stay away: two cars race, never more.
  await host.page.evaluate(() => window.__startScreen.click('setup-car-grandprix'));
  await Promise.all([host, guest].map((n) => n.page.evaluate(() => void (window.__settings.rivals = 1))));
  const models = () => Promise.all([host, guest].map((n) => n.page.evaluate(() => window.__car.all().map((c) => c.model))));
  const small = await waitFor(
    'traditional cars',
    async () => {
      const m = await models();
      return m.every((cars) => cars.length === 2 && cars.every((c) => c === 'grandprix')) && m;
    },
    5000,
  ).catch(models);
  check(
    "The host's car sets the style for the table, and no computer car joins two players",
    small.every((cars) => cars.length === 2 && cars.every((c) => c === 'grandprix')),
    small.map((cars) => cars.join(', ')).join(' / '),
  );
  await host.page.evaluate(() => window.__startScreen.click('setup-car-hypercar'));
  await waitFor('modern cars again', async () => (await models()).flat().every((c) => c === 'hypercar'), 5000).catch(() => null);

  // The guest picks another car and number (one of the other style does nothing), and the host puts everyone on their magnet.
  await guest.page.evaluate(() => {
    const m = window.__startScreen;
    m.click('setup-car-sixties');
    m.click('setup-car-formula');
    m.click('setup-number-ten');
    m.click('setup-magnet-none');
  });
  await host.page.evaluate(() => {
    window.__startScreen.click('setup-magnet-strong');
    window.__startScreen.click('setup-sameMagnet-1');
  });
  const looks = () =>
    Promise.all(
      [host, guest].map((n) =>
        n.page.evaluate(() => {
          const { model, number, magnet } = window.__car.all().find((c) => c.id === 1);
          return { model, number, magnet };
        }),
      ),
    );
  await waitFor('the same car', async () => (await looks()).every((c) => c.model === 'formula' && c.magnet === 'strong'), 5000).catch(
    () => null,
  );
  const [hC, gC] = await looks();
  check(
    "The guest's car, number and the host's magnet show on both pages",
    [hC, gC].every((c) => c.model === 'formula' && c.number === 17 && c.magnet === 'strong'),
    `host ${JSON.stringify(hC)}, guest ${JSON.stringify(gC)}`,
  );
  await guest.page.evaluate(() => {
    const m = window.__startScreen;
    m.click('setup-car-hypercar');
    m.click('setup-magnet-standard');
  });
  await host.page.evaluate(() => {
    window.__startScreen.click('setup-magnet-standard');
    window.__startScreen.click('setup-sameMagnet-0');
  });

  // Night falls on both pages when the host picks it, and day comes back. A car without headlamps sits it out.
  await guest.page.evaluate(() => window.__startScreen.click('setup-car-formula'));
  const both = (cars) => waitFor(cars, async () => (await models()).every((m) => m.join() === cars), 20000).catch(() => false);
  const byDay = await both('hypercar,formula');
  const dark = () =>
    Promise.all([host, guest].map((n) => n.page.evaluate(() => ({ dark: window.__night.dark, lamps: window.__night.lamps }))));
  await host.page.evaluate(() => window.__startScreen.click('setup-night-1'));
  const night = await waitFor(
    'night on both pages',
    async () => {
      const seen = await dark();
      return seen.every((s) => s.dark === 1 && s.lamps.every((l) => l.head > 0 && l.tail > 0)) && seen;
    },
    20000,
  ).catch(dark);
  const swapped = await both('hypercar,hypercar');
  await host.page.evaluate(() => window.__startScreen.click('setup-night-0'));
  const restored = await both('hypercar,formula');
  await guest.page.evaluate(() => window.__startScreen.click('setup-car-hypercar'));
  const day = await waitFor('day on both pages', async () => (await dark()).every((s) => s.dark === 0), 20000).catch(() => false);
  check(
    'Night, picked by the host, falls on both pages with both cars lit, and Day ends it',
    day && night.every((s) => s.dark === 1 && s.lamps.every((l) => l.head > 0 && l.tail > 0)),
    `${JSON.stringify(night)}, ${day ? 'day again' : 'still dark'}`,
  );
  check(
    'A car without headlamps gives way to one with them at night on both pages, and is back by day',
    byDay && swapped && restored,
    JSON.stringify({ byDay, swapped, restored }),
  );

  // A race of two laps, set up by the host from the menu, with nothing on the screen that is only for playing alone.
  const hostSetup = await host.page.evaluate(() => {
    const [m, s] = [window.__gameMenu, window.__startScreen];
    m.toggle(true);
    const paused = window.__pause.on;
    m.click('menu-setup');
    s.click('setup-mode-race');
    s.click('setup-tab-rules');
    const seen = {
      paused,
      title: s.text('setup-title'),
      opponent: s.shown('setup-rule-opponent'),
      magnets: s.shown('setup-rule-sameMagnet'),
    };
    s.click('setup-back');
    return { ...seen, page: s.page };
  });
  check(
    'Change set-up opens over a shared game, with the rules two players have, and Back returns to it',
    !hostSetup.paused && hostSetup.page === null && hostSetup.title.startsWith('Playing') && !hostSetup.opponent && hostSetup.magnets,
    JSON.stringify(hostSetup),
  );
  const agreed = await waitFor('race mode on the guest', () => guest.page.evaluate(() => window.__settings.mode === 'race'), 5000).catch(
    () => false,
  );
  // The guest's screen shows the host's race and can't change it. It is left open, for the race to put away.
  const watched = await guest.page.evaluate(() => {
    const [m, s] = [window.__gameMenu, window.__startScreen];
    m.toggle(true);
    m.click('menu-setup');
    const before = { mode: window.__settings.mode, laps: window.__settings.laps };
    for (const id of ['setup-mode-trial', 'setup-tab-rules', 'setup-laps-25']) s.click(id);
    return {
      same: before.mode === window.__settings.mode && before.laps === window.__settings.laps,
      race: s.chosen('setup-mode-race'),
      other: s.shown('setup-laps-25'),
      go: s.text('setup-go'),
      page: s.page,
    };
  });
  check(
    "The guest's set-up screen shows the host's race and leaves it alone",
    agreed && watched.page === 'setup' && watched.same && watched.race && !watched.other && watched.go === 'Go to the table',
    JSON.stringify(watched),
  );
  await host.page.evaluate(() => {
    window.__settings.laps = 2;
  });
  // Each page watches for the wait before the lights itself and pulls its trigger then, so a slow page can't be read too late.
  const triggers = Promise.all(
    [host, guest].map((p) =>
      p.page.evaluate(async () => {
        const seen = { looks: 0, moved: 0 };
        const pause = () => new Promise((r) => setTimeout(r, 30));
        const give = performance.now() + 15000;
        while (!window.__race.waiting && performance.now() < give) await pause();
        const from = window.__car.state().distance;
        const until = performance.now() + 1200;
        window.__car.drive(0.5);
        while (performance.now() < until) {
          await pause();
          if (!window.__race.waiting) break;
          seen.looks++;
          seen.moved = Math.max(seen.moved, Math.abs(window.__car.state().distance - from));
        }
        window.__car.drive(null);
        return seen;
      }),
    ),
  );
  await guest.page.evaluate(() => window.__race.start());
  await waitFor('the lights', async () => (await bothSee(host, guest))[1].phase === 'lights', 5000).catch(() => null);
  const early = await triggers;
  const madeWay = await guest.page.evaluate(() => window.__startScreen.page === null);
  check(
    'Before the first light the trigger does nothing on either page',
    early.every((e) => e.looks > 0 && e.moved === 0),
    JSON.stringify(early),
  );
  const [hL, gL] = await bothSee(host, guest);
  check(
    "The host's race starts for both in different lanes, off the set-up screen, and the lights go out together",
    madeWay &&
      hL.cars[0].lane !== hL.cars[1].lane &&
      gL.cars[0].lane !== gL.cars[1].lane &&
      hL.phase === 'lights' &&
      gL.phase === 'lights' &&
      Math.abs(hL.goIn - gL.goIn) < 60,
    `out in ${hL.goIn.toFixed(0)} and ${gL.goIn.toFixed(0)} ms`,
  );
  await waitFor('the start', async () => (await bothSee(host, guest))[0].phase === 'racing', 10000);
  await Promise.all([host.page.evaluate(() => window.__car.drive(0.34)), guest.page.evaluate(() => window.__car.drive(0.3))]);
  await waitFor('the finish', async () => (await bothSee(host, guest))[0].phase === 'done', 60000).catch(() => null);
  await host.page.waitForTimeout(400);
  const [hF, gF] = await bothSee(host, guest);
  const result = (n) => n.lines.map((l) => `${l.id}:${l.place}:${l.finish.toFixed(2)}`).join(' ');
  check(
    'Both boards show the same result',
    hF.phase === 'done' && gF.phase === 'done' && hF.news.lines.length === 2 && result(hF.news) === result(gF.news),
    `host ${result(hF.news)}, guest ${result(gF.news)}`,
  );
  // Both triggers are still held: the game drives each car round to the start all the same, and both pages see them there.
  const parked = (s) => s.cars.length === 2 && s.cars.every((c) => c.speed === 0 && c.progress > 0.2 && c.progress < 0.3);
  const home = await waitFor(
    'both cars back at the start',
    async () => {
      const seen = await bothSee(host, guest);
      return seen.every(parked) && seen;
    },
    90000,
  ).catch(() => bothSee(host, guest));
  const flags = await Promise.all([host, guest].map((p) => p.page.evaluate(() => window.__race.flags)));
  const where = (s) => s.cars.map((c) => `${c.lane}:${c.progress.toFixed(2)}`).join(' ');
  check(
    'After the finish both see the flags out and both cars stopped back at the start',
    home.every(parked) && flags.every((f) => f.out && f.cars.every(Boolean)),
    `host ${where(home[0])}, guest ${where(home[1])}`,
  );
  // Let go and pull again: still nobody can drive.
  for (const throttle of [0, 1]) {
    await Promise.all([host, guest].map((p) => p.page.evaluate((t) => window.__car.drive(t), throttle)));
    await host.page.waitForTimeout(1500);
  }
  const after = await bothSee(host, guest);
  check('Once the race is over neither trigger drives', after.every(parked), `host ${where(after[0])}, guest ${where(after[1])}`);
  await Promise.all([host.page.evaluate(() => window.__car.drive(null)), guest.page.evaluate(() => window.__car.drive(null))]);
  // The results come up for both by themselves, and go for both when one of them races again.
  const menus = () =>
    Promise.all(
      [host, guest].map((n) =>
        n.page.evaluate(() => {
          const m = window.__gameMenu;
          return {
            open: m.open,
            title: m.text('menu-title'),
            names: [m.text('result-0-name'), m.text('result-1-name')],
            phase: window.__race.phase,
          };
        }),
      ),
    );
  const results = await waitFor(
    'the results',
    async () => {
      const m = await menus();
      return m.every((n) => n.open && n.names.includes('You')) && m;
    },
    15000,
  ).catch(menus);
  await guest.page.evaluate(() => window.__gameMenu.click('menu-again'));
  const again = await waitFor(
    'another race',
    async () => {
      const m = await menus();
      return m.every((n) => !n.open && n.phase === 'lights') && m;
    },
    5000,
  ).catch(menus);
  check(
    'The results come up for both players, and either one racing again closes them for both',
    results.every((n) => n.open && n.names.includes('You')) &&
      results.map((n) => n.title).includes('You won!') &&
      again.every((n) => !n.open && n.phase === 'lights'),
    `${results.map((n) => `${n.title} ${n.names.join(', ')}`).join(' / ')}, then ${again.map((n) => `${n.phase}${n.open ? ' behind the menu' : ''}`).join(' / ')}`,
  );
  await host.page.evaluate(() => {
    window.__startScreen.click('setup-mode-free');
    window.__settings.rivals = 0;
  });
  await guest.page.evaluate(() => void (window.__settings.rivals = 0));
}

/** Building a track together (docs/course-editor.md). */
async function buildChecks(host, guest) {
  const both = () => {
    const look = () => ({
      on: window.__build.on,
      ids: window.__build.sections
        .map((s) => s.id)
        .sort((a, b) => a - b)
        .join(),
      barriers: window.__build.sections.reduce((n, s) => n + (s.barriers ?? 0), 0),
      problems: window.__build.report.problems.length,
      track: window.__track.code,
      name: window.__track.name,
      cars: window.__car.all().length,
    });
    return Promise.all([host.page.evaluate(look), guest.page.evaluate(look)]);
  };
  const until = (label, test) =>
    waitFor(
      label,
      async () => {
        const [h, g] = await both();
        return test(h, g) && { h, g };
      },
      6000,
    ).catch(() => null);
  await guest.page.evaluate(() => window.__build.ask('start'));
  const begun = await until('both building', (h, g) => h.on && g.on && h.ids === g.ids && h.cars === 0 && g.cars === 0);
  check('The guest starts building, and both see the same sections with the cars away', begun !== null);

  // Both reach for the same section at once: one gets it, and both end with the same layout.
  const id = await host.page.evaluate(() => window.__build.sections[3].id);
  const take = (p) => p.page.evaluate((i) => window.__build.remove([i]), id);
  await Promise.all([take(host), take(guest)]);
  await host.page.waitForTimeout(600);
  const clash = await until('the same layout', (h, g) => h.ids === g.ids && h.problems === 1 && g.problems === 1);
  // The guest closes the gap again, undoes it and does it over.
  await guest.page.evaluate(() => window.__build.ask('close'));
  const closed = await until('the loop closed', (h, g) => h.ids === g.ids && h.problems === 0 && g.problems === 0);
  await guest.page.evaluate(() => window.__build.ask('undo'));
  const undone = await until('the undo', (h, g) => h.ids === g.ids && h.problems === 1 && g.problems === 1);
  await host.page.evaluate(() => window.__build.ask('redo'));
  const redone = await until('the redo', (h, g) => h.ids === g.ids && h.problems === 0 && g.problems === 0);
  check(
    'Two players building at once keep one layout, through a clash, closing the loop, undo and redo',
    clash !== null && closed !== null && undone !== null && redone !== null,
    `clash ${clash !== null}, closed ${closed !== null}, undone ${undone !== null}, redone ${redone !== null}`,
  );
  // The guest clips barriers along both edges, and the host takes one off again.
  await guest.page.evaluate(() => window.__build.fence(window.__build.sections.map((s) => ({ id: s.id, edge: 3 }))));
  const fenced = await until('the barriers', (h, g) => h.barriers > 20 && h.barriers === g.barriers);
  await host.page.evaluate(() => window.__build.fence([{ id: window.__build.sections[2].id, edge: 1 }]));
  const fewer = await until('one barrier fewer', (h, g) => h.barriers === (fenced?.h.barriers ?? 0) - 1 && h.barriers === g.barriers);
  await guest.page.evaluate(() => window.__build.ask('finish'));
  const raced = await until('the built track', (h, g) => !h.on && !g.on && h.track === g.track && h.name === 'Your track' && g.cars === 2);
  check(
    'The built track is laid for both, barriers and all, with the cars back on it',
    fenced !== null && fewer !== null && raced !== null,
    `${fenced?.h.barriers} barriers, then ${fewer?.h.barriers}`,
  );

  // Race on it brings both to the set-up screen with the track on it, the host to start a race and the guest to pick a car.
  const setups = () =>
    Promise.all(
      [host, guest].map((p) =>
        p.page.evaluate(() => {
          const s = window.__startScreen;
          return { page: s.page, track: s.text('setup-tab-track-name'), go: s.text('setup-go') };
        }),
      ),
    );
  const ready = await waitFor(
    'both on the set-up screen',
    async () => {
      const seen = await setups();
      return seen.every((s) => s.page === 'setup' && s.track === 'Your track') && seen;
    },
    5000,
  ).catch(setups);
  check(
    'Race on it takes both players to the set-up screen with what they built',
    ready.every((s) => s.page === 'setup' && s.track === 'Your track') &&
      ready[0].go.startsWith('Start') &&
      ready[1].go === 'Go to the table',
    JSON.stringify(ready),
  );

  // Named on the host's page, it has that name on both; the guest keeps it too, and moves it through a backup file.
  const press = (p, ...ids) => p.page.evaluate((list) => list.forEach((id) => window.__startScreen.click(id)), ids);
  const kept = () =>
    guest.page.evaluate(() =>
      JSON.parse(localStorage.getItem('bright-sparkz.library') ?? '[]')
        .map((t) => t.name)
        .join(),
    );
  await press(host, 'setup-save', 'type-clear', 'type-o', 'type-u', 'type-r', 'type-s', 'name-save');
  const named = await until('the name', (h, g) => h.name === 'Ours' && g.name === 'Ours');
  await press(guest, 'setup-save', 'name-save', 'setup-mode-design', 'setup-from-mine');
  const saved = await kept();
  const [download] = await Promise.all([guest.page.waitForEvent('download'), press(guest, 'setup-export-all')]);
  const file = await download.path();
  await press(guest, 'setup-delete', 'setup-delete');
  const emptied = await kept();
  const [chooser] = await Promise.all([guest.page.waitForEvent('filechooser'), press(guest, 'setup-import')]);
  await chooser.setFiles(file);
  const back = await waitFor('the import', async () => (await kept()) === 'Ours', 6000).catch(() => null);
  const said = await guest.page.evaluate(() => window.__startScreen.text('setup-summary'));
  check(
    'A track named by one is named for both, and a saved one comes back from its backup file',
    named !== null && saved === 'Ours' && emptied === '' && back !== null && said === 'Added 1 track.',
    `named ${named !== null}, saved "${saved}", after deleting "${emptied}", after importing "${await kept()}", "${said}"`,
  );
  // A new layout is a track of its own: neither page offers to save it over the one that was there.
  const ours = await host.page.evaluate(() => window.__track.code);
  await host.page.evaluate(() => window.__track.choose('2'));
  const bowl = (await until('the bowl', (h, g) => h.name === 'Speed Bowl' && g.name === 'Speed Bowl'))?.g.track;
  await host.page.evaluate((code) => window.__track.choose(code, 'Ours'), ours);
  await until('ours again', (h, g) => h.name === 'Ours' && g.name === 'Ours');
  await guest.page.evaluate(() => window.__build.ask('new'));
  const blank = await until('both on an empty table', (h, g) => h.on && g.on && h.ids === '' && g.ids === '');
  await guest.page.evaluate((code) => window.__build.lay(code), bowl);
  await until('the new layout', (h, g) => h.ids !== '' && h.ids === g.ids);
  await guest.page.evaluate(() => window.__build.ask('finish'));
  const fresh = await until('the new track', (h, g) => !h.on && !g.on && h.track === bowl && g.track === bowl);
  const names = [];
  for (const p of [host, guest]) {
    await press(p, 'setup-save');
    names.push(await p.page.evaluate(() => window.__startScreen.text('name-value')));
    await press(p, 'name-cancel');
  }
  check(
    'A new layout starts from an empty table for both, and is offered a name of its own',
    blank !== null && fresh !== null && names.every((n) => n && !n.startsWith('Ours')),
    `empty ${blank !== null}, raced ${fresh !== null}, names offered ${names.join(', ')}`,
  );
  // Left half built, it waits on the guest's Design, and both go on with it from there.
  await host.page.evaluate(() => window.__track.choose('1'));
  await until('the oval', (h, g) => g.name === 'Oval');
  // Raced on without a change, it is still the Oval and not a track of their own.
  await guest.page.evaluate(() => window.__build.ask('start'));
  await until('both looking it over', (h, g) => h.on && g.on && h.ids !== '');
  await guest.page.evaluate(() => window.__build.ask('finish'));
  const same = await waitFor(
    'the set-up screens again',
    async () => {
      const seen = await setups();
      return seen.every((p) => p.page === 'setup') && seen;
    },
    5000,
  ).catch(setups);
  const called = await Promise.all([host, guest].map((p) => p.page.evaluate(() => window.__track.name)));
  check(
    'A ready-made track raced on without a change keeps its name for both',
    same.every((s) => s.page === 'setup' && s.track === 'Oval') && called.every((n) => n === 'Oval'),
    JSON.stringify([same, called]),
  );
  await guest.page.evaluate(() => window.__build.ask('start'));
  await until('both building again', (h, g) => h.on && g.on && h.ids !== '' && h.ids === g.ids);
  await guest.page.evaluate(() => window.__build.remove(window.__build.sections.slice(3, 6).map((s) => s.id)));
  const half = await until('the gap', (h, g) => h.ids === g.ids && h.problems > 0 && g.problems > 0);
  await guest.page.evaluate(() => window.__build.ask('cancel'));
  await until('the oval back', (h, g) => !h.on && !g.on);
  await guest.page.evaluate(() => {
    window.__gameMenu.toggle(true);
    window.__gameMenu.click('menu-design');
  });
  const waiting = await guest.page.evaluate(() => window.__startScreen.setup.stage);
  await press(guest, 'setup-go');
  const count = (seen) => seen?.ids.split(',').length;
  const resumed = await until('the half built track', (h, g) => h.on && g.on && h.ids === g.ids && count(h) === count(half?.h));
  await guest.page.evaluate(() => window.__build.ask('cancel'));
  await until('the oval once more', (h, g) => !h.on && !g.on && h.cars === 2 && g.cars === 2);
  check(
    'A track left half built waits on Design, and both carry on with it',
    half !== null && waiting === 'draft' && resumed !== null,
    `${count(half?.h)} sections, then Design opens on ${waiting}, and ${resumed ? count(resumed.g) : 'no'} sections are back`,
  );
}

async function botChecks(browser) {
  const me = await openPlayer(browser, 'room=BOTS&name=Fay');
  await waitFor('Fay waiting in the lobby', async () => (await state(me.page)) === 'waiting');
  const bot = await openPlayer(browser, 'room=BOTS&bot=1');
  await waitFor('the bot to join', async () => (await state(me.page)) === 'connected' && (await state(bot.page)) === 'connected');
  await toTheTable(me);

  // The player stands at the table, facing the opponent across it.
  const HEAD = [0, 1.6, 0.1];
  await me.page.evaluate(
    (head) =>
      window.__net.setTestPose({
        head: { px: head[0], py: head[1], pz: head[2], qx: 0, qy: 0, qz: 0, qw: 1 },
        left: { px: 0, py: 0, pz: 0, qx: 0, qy: 0, qz: 0, qw: 1 },
        right: { px: 0, py: 0, pz: 0, qx: 0, qy: 0, qz: 0, qw: 1 },
        flags: 0,
      }),
    HEAD,
  );

  // Throwing: the player throws to the bot's hand; the bot catches and throws back to the player's chest.
  await me.page.waitForTimeout(2000);
  const botHand = await me.page.evaluate(() => {
    const r = window.__net.remotePose();
    return r ? [r.right.px, r.right.py, r.right.pz] : null;
  });
  const botHead = await bot.page.evaluate(() => window.__bot.head);
  const dx = botHead[0] - HEAD[0];
  const dz = botHead[2] - HEAD[2];
  const flat = Math.hypot(dx, dz);
  const chest = [HEAD[0] + (dx / flat) * 0.3, HEAD[1] - 0.45, HEAD[2] + (dz / flat) * 0.3];
  await me.page.evaluate(throwLoop, [chest, botHand ?? [0.45, 1.2, 0.05], 777, true, 20000, true]);
  await waitFor('the throwing to finish', () => me.page.evaluate(() => window.__throwScript.done), 35000);
  const thrown = await me.page.evaluate(() => {
    const { throws, catches, misses, pickups } = window.__throwScript;
    return { throws, catches, misses, pickups };
  });
  const botStats = await bot.page.evaluate(() => ({ ...window.__bot.stats }));
  check(
    'Practice opponent: catches throws and throws them back to the player',
    thrown.throws >= 2 && botStats.catches >= thrown.throws - 1 && botStats.throws >= 2 && thrown.catches >= botStats.throws - 1,
    `player threw ${thrown.throws} and caught ${thrown.catches} back (${thrown.misses} missed, ${thrown.pickups} picked up); bot caught ${botStats.catches} and threw ${botStats.throws}`,
  );

  // It has been driving its own car all the while.
  const lapped = await me.page.evaluate(() => ({ laps: window.__race.news.lines[1]?.laps ?? 0, cars: window.__car.all().length }));
  check('Practice opponent: drives its car round', lapped.laps >= 3, `${lapped.laps} laps`);
  // It helps build: after the player's change it adds a piece of its own.
  await me.page.evaluate(() => window.__build.ask('start'));
  await waitFor('the bot building', () => bot.page.evaluate(() => window.__build.on), 5000);
  const left = await me.page.evaluate(() => {
    window.__build.remove(window.__build.sections.slice(3, 6).map((s) => s.id));
    return window.__build.count;
  });
  const added = await waitFor('a piece from the bot', () => me.page.evaluate((n) => window.__build.count === n + 1, left), 20000).catch(
    () => false,
  );
  check('Practice opponent: adds a section to a track being built', added);

  const errors = [...me.errors, ...bot.errors].filter((m) => !m.includes('net::ERR_') && !m.includes('Failed to load resource'));
  await me.context.close();
  await bot.context.close();
  return errors;
}

async function netStats(page) {
  return page.evaluate(() => {
    const n = window.__net;
    return {
      srtt: n.session.clock.stats.srtt,
      jitter: n.session.clock.stats.jitter,
      received: n.received,
      sent: n.sent,
      lost: n.session.report.lost,
      route: n.session.report.candidates,
      connectMs: n.session.connectMs,
      renderDelayMs: n.renderDelayMs,
      packetIntervalMs: n.packetIntervalMs,
      arrivalJitterMs: n.arrivalJitterMs,
      lateFrames: n.lateFrames,
      host: n.session.isHost,
      audioJitterBufferMs: n.session.report.audioJitterBufferMs,
      audioLost: n.session.report.audioLost,
      audioConcealed: n.session.report.audioConcealed,
      audioBytesReceived: n.session.report.audioBytesReceived,
      audioContext: n.voice.audioState,
    };
  });
}

async function main() {
  console.log('Starting the local lobby and the preview server...');
  await start(process.execPath, ['--experimental-strip-types', '--no-warnings', 'lobby/dev-server.ts'], 'listening');
  await start('npx', ['vite', 'preview', '--port', String(PREVIEW_PORT), '--strictPort'], 'Local');

  const browser = await chromium.launch({
    args: [
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      // A fake microphone that beeps, granted without a prompt, and audio without a click.
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
    ],
  });
  const report = {};
  try {
    if (process.env.ONLY_BOT) {
      // Quick loop for the practice opponent.
      const botErrors = await botChecks(browser);
      check('No console errors', botErrors.length === 0, botErrors.slice(0, 3).join(' | '));
      return;
    }
    const room = 'TEST';
    // ONLY_THROW=lag runs the quick throwing loop at about 150 ms RTT.
    const quickLag = process.env.ONLY_THROW === 'lag' ? '&netlag=60&netjitter=20&netloss=0.01' : '';
    const a = await openPlayer(browser, `room=${room}&name=Ann${quickLag}`);
    await waitFor('Ann waiting in the lobby', async () => (await state(a.page)) === 'waiting');
    const b = await openPlayer(browser, `room=${room}&name=Bo${quickLag}`);
    await waitFor('both connected', async () => (await state(a.page)) === 'connected' && (await state(b.page)) === 'connected');
    check('Two players connect over WebRTC', true);
    // Opened from a link with the lobby code, each page's start screen shows
    // the lobby, and the set-up screen once the two are connected: the host's
    // to choose the race, the guest's to choose their car.
    const startScreens = () =>
      Promise.all(
        [a, b].map((p) =>
          p.page.evaluate(() => ({
            page: window.__startScreen.page,
            mode: window.__startScreen.mode,
            visible: window.__startScreen.visible,
            title: window.__startScreen.text('setup-title'),
            code: window.__startScreen.text('setup-code'),
            go: window.__startScreen.text('setup-go'),
            stage: window.__startScreen.setup.stage,
            chimes: window.__sounds.played.friend ?? 0,
          })),
        ),
      );
    const stepped = await waitFor(
      'the set-up screens',
      async () => {
        const s = await startScreens();
        return s.every((x) => x.page === 'setup' && x.visible) ? s : null;
        // A cold CI runner can take over 5 s to load the panels on the first pages.
      },
      10000,
    ).catch(() => null);
    check(
      'A friend joining brings up the set-up screen for both, the host with the race to start and the guest with their car to pick',
      stepped !== null &&
        stepped.every((x) => x.mode === 'link' && x.code === room && x.chimes > 0) &&
        stepped[0].title === 'Playing Bo' &&
        stepped[0].go.startsWith('Start') &&
        stepped[1].title === 'Playing Ann' &&
        stepped[1].stage === 'car' &&
        stepped[1].go === 'Go to the table',
      JSON.stringify(stepped ?? (await startScreens())),
    );
    await toTheTable(a, b);
    if (process.env.ONLY_LIFECYCLE) {
      // Quick loop for spike S10: just pausing and reconnecting.
      await lifecycleChecks(a, b);
      return;
    }
    if (process.env.ONLY_BUILD) {
      // Quick loop for building a track together, and saving it.
      await buildChecks(a, b);
      return;
    }
    if (process.env.ONLY_THROW) {
      // Quick loop for tuning spike S7: just the throwing.
      const r = await throwAndCatch(a, b, 10);
      console.log(JSON.stringify(r, null, 1));
      checkThrows('only', r, quickLag ? 0.25 : 0.12);
      return;
    }

    const c = await openPlayer(browser, `room=${room}&name=Cy`);
    const cState = await waitFor('the third player to be refused', async () => {
      const s = await state(c.page);
      return s === 'full' ? s : null;
    });
    check('A third player is turned away', cState === 'full');
    await c.context.close();

    // A still pose arrives intact.
    const sent = {
      head: { px: 0.3, py: 1.52, pz: -0.45, qx: 0, qy: Math.sin(Math.PI / 12), qz: 0, qw: Math.cos(Math.PI / 12) },
      left: { px: 0.05, py: 1.1, pz: -0.7, qx: 0.2, qy: 0, qz: 0, qw: Math.sqrt(0.96) },
      right: { px: 0.55, py: 1.05, pz: -0.7, qx: 0, qy: 0, qz: -0.3, qw: Math.sqrt(0.91) },
      flags: 3,
      // Posed hands: the left flat, the right pointing.
      leftFingers: { index: 0.12, grip: 0.1, thumb: 0 },
      rightFingers: { index: 0.12, grip: 1, thumb: 1 },
    };
    await a.page.evaluate((pose) => window.__net.setTestPose(pose), sent);
    // How far what Bo's page draws is from what Ann's sent.
    const poseError = (got) => {
      let posErr = Infinity;
      let rotDot = 0;
      if (got) {
        posErr = 0;
        rotDot = 1;
        for (const k of ['head', 'left', 'right']) {
          posErr = Math.max(posErr, Math.hypot(got[k].px - sent[k].px, got[k].py - sent[k].py, got[k].pz - sent[k].pz));
          const dot = Math.abs(got[k].qx * sent[k].qx + got[k].qy * sent[k].qy + got[k].qz * sent[k].qz + got[k].qw * sent[k].qw);
          rotDot = Math.min(rotDot, dot);
        }
      }
      return { posErr, rotDot, intact: posErr < 0.002 && rotDot > 0.9999 && got?.flags === 3 };
    };
    // Wait for it rather than a fixed time: Ann's page sends the pose with its next frame and Bo's draws it a
    // buffer's delay later, on a frame of its own. With a frame every 400 ms (a slow runner) that is over a
    // second, and Bo's page would be read while still drawing its way over from the last pose.
    const remotePose = () => b.page.evaluate(() => window.__net.remotePose());
    const got = await waitFor(
      'the still pose to be drawn',
      async () => {
        const pose = await remotePose();
        return poseError(pose).intact ? pose : null;
      },
      10000,
    ).catch(remotePose);
    const { posErr, rotDot, intact } = poseError(got);
    check(
      'Head and hand poses arrive intact',
      intact,
      `position error ${(posErr * 1000).toFixed(2)} mm, rotation error ${((Math.acos(Math.min(1, rotDot)) * 2 * 180) / Math.PI).toFixed(3)}°`,
    );
    const fingers = await b.page.evaluate(() => {
      const pose = window.__net.remotePose();
      const hand = window.__debug.world.scene.getObjectByName("Opponent's Right Hand");
      // Bone 3 is the index finger's last bone; bone 6 the middle finger's; bone 0 the wrist.
      const at = (i) => hand.skeleton.bones[i].getWorldPosition(hand.position.clone());
      return {
        left: pose?.leftFingers,
        right: pose?.rightFingers,
        index: hand && at(3).distanceTo(at(0)),
        middle: hand && at(6).distanceTo(at(0)),
      };
    });
    const near = (a, b) => a !== undefined && Math.abs(a - b) < 0.01;
    check(
      "Finger poses arrive and pose the opponent's hands",
      near(fingers.left?.index, 0.12) &&
        near(fingers.left?.thumb, 0) &&
        near(fingers.right?.grip, 1) &&
        near(fingers.right?.index, 0.12) &&
        fingers.index > 0.145 &&
        fingers.middle < 0.105,
      `left ${JSON.stringify(fingers.left)}, right ${JSON.stringify(fingers.right)}, the drawn index reaches ${fingers.index?.toFixed(3)} m, the middle ${fingers.middle?.toFixed(3)} m`,
    );
    // The right hand takes the controller (kind 2), with its trigger half in; the opponent has a skin tone of their own.
    await a.page.evaluate((pose) => window.__net.setTestPose(pose), {
      ...sent,
      rightFingers: { index: 0.7, grip: 0.2, thumb: 1 },
      holds: 2 << 4,
    });
    await a.page.evaluate(() => window.__gameMenu.click('skin-3'));
    const drawn = () =>
      b.page.evaluate(() => {
        const part = (name) => window.__debug.world.scene.getObjectByName(name);
        return {
          missing: ["Opponent's Helmet", "Opponent's Left Hand", "Opponent's Right Hand"].filter((name) => !part(name)?.visible),
          throttle: window.__net.opponentThrottle(),
          skin: part("Opponent's Right Hand")?.material.color.getHexString(),
        };
      });
    const before = await drawn();
    const driver = await waitFor(
      'the controller in their hand',
      async () => {
        const d = await drawn();
        return d.throttle === 'right' && d.skin !== before.skin && d;
      },
      5000,
    ).catch(drawn);
    check(
      'The opponent is a helmet and two hands, with the controller in their throttle hand and their own skin tone',
      driver.missing.length === 0 && driver.throttle === 'right',
      `missing ${driver.missing.join(', ') || 'nothing'}, controller in ${driver.throttle}, skin ${driver.skin}`,
    );
    await raceChecks(a, b);
    await buildChecks(a, b);
    if (process.env.SHOT_DIR) {
      // A picture of the opponent facing this player, for checking the avatar by eye.
      const facing = { qx: 0, qy: 1, qz: 0, qw: 0 };
      await a.page.evaluate((pose) => window.__net.setTestPose(pose), {
        head: { px: 0, py: 1.62, pz: -1.3, ...facing },
        left: { px: -0.22, py: 1.05, pz: -1.0, ...facing },
        right: { px: 0.22, py: 1.05, pz: -1.0, ...facing },
        flags: 3,
        leftFingers: { index: 0.2, grip: 0.3, thumb: 0.3 },
        rightFingers: { index: 0.6, grip: 0.3, thumb: 1 },
        holds: 2 << 4,
      });
      const size = b.page.viewportSize();
      await b.page.setViewportSize({ width: 960, height: 600 });
      await b.page.evaluate(() =>
        document.querySelectorAll('body > div:not(#scene-container)').forEach((e) => {
          e.style.display = 'none';
        }),
      );
      await b.page.waitForTimeout(1500);
      await b.page.screenshot({ path: `${process.env.SHOT_DIR}/opponent.png` });
      // Back to the small page: software rendering at full size slows the timing checks that follow.
      await b.page.setViewportSize(size);
    }

    // Voice: the fake microphone beeps about once a second.
    const voicePeak = await peakVoiceLevel(b.page, 2500);
    check('Opponent voice arrives', voicePeak > 0.01, `peak level ${voicePeak.toFixed(3)}`);
    // The game menu's mute buttons: Ann mutes her microphone, then Bo turns Ann's voice off.
    for (const p of [a, b]) {
      await p.page.evaluate(() => {
        window.__gameMenu.toggle(true);
        window.__gameMenu.click('menu-settings');
      });
    }
    await a.page.evaluate(() => window.__gameMenu.click('row-mic-1'));
    await new Promise((r) => setTimeout(r, 500));
    const mutedPeak = await peakVoiceLevel(b.page, 2500);
    const mutedLit = await a.page.evaluate(() => window.__gameMenu.selected('row-mic-1'));
    check(
      'Mute silences the microphone',
      mutedPeak < 0.002 && mutedLit,
      `peak level ${mutedPeak.toFixed(4)}, Muted ${mutedLit ? '' : 'not '}highlighted`,
    );
    await a.page.evaluate(() => window.__gameMenu.click('row-mic-0'));
    await b.page.evaluate(() => window.__gameMenu.click('row-opponent-1'));
    await new Promise((r) => setTimeout(r, 500));
    const opponentMutedPeak = await peakVoiceLevel(b.page, 2500);
    await b.page.evaluate(() => window.__gameMenu.click('row-opponent-0'));
    await new Promise((r) => setTimeout(r, 500));
    const opponentBackPeak = await peakVoiceLevel(b.page, 2500);
    for (const p of [a, b]) await p.page.evaluate(() => window.__gameMenu.toggle(false));
    check(
      'Muting the opponent silences their voice, and unmuting brings it back',
      opponentMutedPeak < 0.002 && opponentBackPeak > 0.01,
      `peak level muted ${opponentMutedPeak.toFixed(4)}, unmuted ${opponentBackPeak.toFixed(3)}`,
    );

    // Spike S8: each player sees the other's platform report, with the microphone named.
    const lobbies = await waitFor(
      'platform reports',
      async () => {
        const r = await Promise.all([a, b].map((p) => p.page.evaluate(() => window.__platform?.opponent)));
        return r.every((c) => c && c.mic !== 'not open') ? r : null;
      },
      10000,
    ).catch(() => null);
    check(
      'Players swap platform reports',
      lobbies !== null,
      lobbies ? `Ann sees "${lobbies[0].browser} on ${lobbies[0].os}, mic ${lobbies[0].mic}"` : '',
    );

    await lobbyChecks(browser, a, b);

    const motion = await measureMotion(a, b, 3);
    report.local = { ...(await netStats(b.page)), motion };
    check(
      'Opponent moves smoothly (local network)',
      motion.frames >= 20 &&
        motion.starved <= motion.frames / 2 &&
        motion.backwards === 0 &&
        motion.maxRate < Math.max(3, motion.median * 4) &&
        motion.radiusError < motion.radiusAllowed,
      motionDetail(motion),
    );
    const s = report.local;
    check(
      'Round trip measured',
      Number.isFinite(s.srtt) && s.srtt < 50,
      `RTT ${s.srtt?.toFixed(1)} ms, route ${s.route}, connected in ${s.connectMs.toFixed(0)} ms`,
    );
    check('Pose packets arrive at about 45 Hz with no loss', s.lost === 0 && s.received > 100, `${s.received} received, ${s.lost} lost`);

    // Host leaves: Bo becomes host and Ann can come back.
    await a.context.close();
    await waitFor('Bo to be told the opponent left', async () => (await state(b.page)) === 'waiting');
    const boHost = await b.page.evaluate(() => window.__net.session.isHost);
    check('The remaining player becomes host', boHost);
    const left = await waitForOpponent(b.page, 'waiting');
    check('The game waits for an opponent who left', left !== null && left.paused && left.signVisible, left ? `"${left.message}"` : '');
    const a2 = await openPlayer(browser, `room=${room}&name=Ann`);
    await waitFor('reconnected', async () => (await state(a2.page)) === 'connected' && (await state(b.page)) === 'connected');
    check('A player can rejoin', true);
    // Bo, only just left, stays at the table.
    await toTheTable(a2);
    await waitForPoses([a2, b]);

    const throwsLocal = await throwAndCatch(b, a2, 14);
    report.throwsLocal = throwsLocal;
    checkThrows('local network', throwsLocal, 0.12);
    await lifecycleChecks(b, a2);
    await a2.context.close();
    await b.context.close();
    await b.context.close();

    // The plan's worst playable case: about 150 ms RTT (60 ms each way plus
    // 0 to 20 ms jitter on each side, which also reorders packets) and 1% loss.
    const lag = 'netlag=60&netjitter=20&netloss=0.01&voiceloop=1';
    const d = await openPlayer(browser, `room=LAGS&name=Di&${lag}`);
    const e = await openPlayer(browser, `room=LAGS&name=Ed&${lag}`);
    await waitFor('lagged pair connected', async () => (await state(d.page)) === 'connected' && (await state(e.page)) === 'connected');
    await toTheTable(d, e);
    await waitForPoses([d, e]);
    await new Promise((r) => setTimeout(r, 2500)); // let RTT and jitter settle
    const lagMotion = await measureMotion(d, e, 3);
    report.lagged = { ...(await netStats(e.page)), motion: lagMotion };
    const l = report.lagged;
    check(
      'RTT reflects simulated lag',
      l.srtt > 115 && l.srtt < 200,
      `RTT ${l.srtt.toFixed(1)} ms, arrival jitter ${l.arrivalJitterMs.toFixed(1)} ms, packet interval ${l.packetIntervalMs.toFixed(1)} ms, render delay ${l.renderDelayMs.toFixed(0)} ms`,
    );
    check(
      'Opponent moves smoothly (simulated lag and jitter)',
      lagMotion.frames >= 20 &&
        lagMotion.starved <= lagMotion.frames / 2 &&
        lagMotion.backwards === 0 &&
        lagMotion.maxRate < Math.max(3, lagMotion.median * 4) &&
        lagMotion.radiusError < lagMotion.radiusAllowed,
      motionDetail(lagMotion),
    );

    const loopVoice = await peakVoiceLevel(e.page, 2500);
    const loopActive = await e.page.evaluate(() => window.__net.voice.loopbackActive);
    check('Voice through the loopback route', loopActive && loopVoice > 0.01, `loopback ${loopActive}, peak level ${loopVoice.toFixed(3)}`);

    const throwsLagged = await throwAndCatch(d, e, 14);
    report.throwsLagged = throwsLagged;
    checkThrows('150 ms RTT', throwsLagged, 0.25);

    await d.context.close();
    await e.context.close();
    const botErrors = await botChecks(browser);

    const errors = [...a.errors, ...b.errors, ...d.errors, ...e.errors, ...botErrors].filter(
      (m) => !m.includes('net::ERR_') && !m.includes('Failed to load resource'),
    );
    check('No console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  } finally {
    await browser.close();
    mkdirSync('artifacts', { recursive: true });
    writeFileSync('artifacts/net-report.json', JSON.stringify({ report, results }, null, 2));
  }
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exitCode = failed === 0 ? 0 : 1;
}

main()
  .catch((error) => {
    console.error(`ERROR  ${error.message}`);
    if (process.env.GITHUB_ACTIONS) {
      console.log(`::error title=Net test aborted::${error.message}`.replace(/\r?\n/g, ' '));
    }
    process.exitCode = 1;
  })
  .finally(() => {
    // Each server runs in its own process group so npx's children stop too.
    for (const child of children) {
      try {
        process.kill(-child.pid);
      } catch {
        // already gone
      }
    }
  });

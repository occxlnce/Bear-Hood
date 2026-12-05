// Bear-hood desktop pet: the "brain". Runs in the renderer, decides what the pet does,
// moves the window around the screen, and reacts to the cursor, clicks, drags and idle time.
import { createMascot } from './mascot.js';
import { setupTalk } from './talk.js';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lerp = (a, b, k) => a + (b - a) * k;
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const ease = (k) => (k < .5 ? 2 * k * k : 1 - ((-2 * k + 2) ** 2) / 2);
function weighted(list) { // [[item, weight], ...]
  const tot = list.reduce((s, [, w]) => s + w, 0); let r = Math.random() * tot;
  for (const [it, w] of list) { if ((r -= w) <= 0) return it; } return list[0][0];
}

const BASE = 'sleepy';
const bubbleEl = document.getElementById('bubble');
let bubbleTimer = 0;
let talk = null; // voice (ElevenLabs), set up once the mascot exists
function say(text, secs = 3, quiet = false) {
  bubbleEl.textContent = text; bubbleEl.classList.add('on');
  if (!quiet) talk?.speak(text);
  clearTimeout(bubbleTimer); bubbleTimer = setTimeout(() => bubbleEl.classList.remove('on'), secs * 1000);
}

class Cancel extends Error {}

async function main() {
  const [glbBuffer, initialSettings] = await Promise.all([window.pet.loadModel(), window.pet.getSettings()]);
  let settings = initialSettings;
  const m = await createMascot(document.getElementById('stage'), { glbBuffer, copyCanvas: settings.renderMode !== 'direct' });
  console.warn('render mode', settings.renderMode || 'copy', 'gpu', settings.gpu !== false);
  m.setExpression(BASE);
  window.__m = m;

  // ---------------------------------------------------------------- world state
  let S = settings.px;                       // window size (px)
  let pos = null;                            // window top-left (screen px)
  let sentPos = { x: NaN, y: NaN };
  let cursor = { x: 0, y: 0, vx: 0, vy: 0 };
  let displays = [];
  let idle = 0;
  let mouseOn = false, ignoring = true;
  let lean = { z: 0, y: 0, x: 0 };
  let leanTarget = { z: 0, y: 0, x: 0 };
  let gazeLock = null;                       // {x,y} screen point to look at instead of cursor
  const center = () => ({ x: pos.x + S / 2, y: pos.y + S / 2 });

  function displayAt(x, y) {
    if (!displays.length) return { x: 0, y: 0, width: 1920, height: 1080 };
    let best = displays[0], bd = Infinity;
    for (const d of displays) {
      const dx = clamp(x, d.x, d.x + d.width) - x, dy = clamp(y, d.y, d.y + d.height) - y, dd = dx * dx + dy * dy;
      if (dd < bd) { bd = dd; best = d; }
    }
    return best;
  }
  const curDisplay = () => displayAt(center().x, center().y);
  function clampPos(p, d = displayAt(p.x + S / 2, p.y + S / 2)) {
    // keep the whole bear on screen (the window has transparent padding around it)
    return { x: clamp(p.x, d.x - S * .17, d.x + d.width - S * .83), y: clamp(p.y, d.y - S * .08, d.y + d.height - S * .88) };
  }
  function randomSpot(d = curDisplay(), margin = .1) {
    const mx = d.width * margin, my = d.height * margin;
    return clampPos({ x: rand(d.x + mx, d.x + d.width - mx) - S / 2, y: rand(d.y + my, d.y + d.height - my) - S / 2 }, d);
  }
  const groundY = (d = curDisplay()) => d.y + d.height - S * .88;

  // ---------------------------------------------------------------- action runner
  let runId = 0, current = null, motion = null, timers = [];
  function run(name, fn) {
    const id = ++runId; current = name;
    motion = null; timers = timers.filter((t) => { t.bad(new Cancel()); return false; });
    gazeLock = null; leanTarget = { z: 0, y: 0, x: 0 }; m.setThrust(null);
    m.setJetpack(false); m.setFloating(true); m.setMaxFps(0);
    const ctx = {
      id,
      alive: () => id === runId,
      check() { if (id !== runId) throw new Cancel(); },
      wait: (sec) => new Promise((ok, bad) => { if (id !== runId) return bad(new Cancel()); timers.push({ t: sec, ok, bad }); }),
      moveTo: (to, opts = {}) => new Promise((ok, bad) => {
        if (id !== runId) return bad(new Cancel());
        const from = { ...pos }, dist = Math.hypot(to.x - from.x, to.y - from.y);
        const dur = opts.dur ?? clamp(dist / (opts.speed || 140), .3, 12);
        const arc = opts.arc ?? 0;
        const dd = curDisplay();
        const ctrl = { x: (from.x + to.x) / 2, y: Math.max(dd.y - S * .05, Math.min(from.y, to.y) - arc * dist) };
        motion = { from, to, ctrl, dur, t: 0, ok, bad, style: opts.style || 'float', ease: opts.ease || ease };
      }),
      trick: async (name, dur, o) => { if (id !== runId) throw new Cancel(); await m.trick(name, dur, o); if (id !== runId) throw new Cancel(); },
    };
    const p = (async () => { try { await fn(ctx); } catch (e) { if (!(e instanceof Cancel)) console.error(e); } finally { if (id === runId) { current = null; m.setThrust(null); } } })();
    return p;
  }

  // ---------------------------------------------------------------- behaviours
  let nextActionIn = 6, nextMoodIn = 5, moodHold = 0;

  async function wander(c) {
    m.setExpression(pick([BASE, BASE, 'happy', 'suspicious', 'cool']));
    await c.moveTo(randomSpot(), { speed: rand(90, 170) });
    if (Math.random() < .3) await c.trick('hop', 1.1);
    m.setExpression(BASE);
  }

  async function jetFlight(c, target) {
    const d = Math.random() < .3 && displays.length > 1 ? pick(displays) : curDisplay();
    const to = target || randomSpot(d, .12);
    m.setJetpack(true); m.setExpression(pick(['angry', 'cool']));
    m.setThrust(.35); await c.wait(.8);
    say(pick(['Wheee!', 'Liftoff!', 'Zoom!', 'Hold my hood!', 'To infinity!']), 1.6);
    m.setThrust(1.3);
    const dist = Math.hypot(to.x - pos.x, to.y - pos.y);
    await c.moveTo(to, { dur: clamp(dist / 650, 1, 2.6), arc: .35, style: 'jet' });
    m.setThrust(.6); m.setExpression('surprised'); await c.wait(.7);
    m.setThrust(.2); await c.wait(.5);
    m.setThrust(null); m.setJetpack(false); m.setExpression('happy'); await c.wait(1.6);
    m.setExpression(BASE);
  }

  async function blastoff(c) {
    m.takeoff();
    while (m.busy()) await c.wait(.2);
    m.setJetpack(false);
  }

  async function inPlaceTrick(c, name) {
    const which = name || pick(['spin', 'flip', 'backflip', 'hop', 'wiggle']);
    if (which === 'spin') { m.setExpression('cool'); await c.trick('spin', 1.1); await c.wait(1.8); }
    else if (which === 'flip') { m.setExpression('happy'); await c.trick('flip', 1.1, { dir: Math.random() < .5 ? -1 : 1 }); await c.wait(1); }
    else if (which === 'backflip') { m.setExpression('surprised'); await c.trick('backflip', 1.1); m.setExpression('happy'); await c.wait(1.4); }
    else if (which === 'hop') { m.setExpression('happy'); await c.trick('hop', 1.2); await c.wait(.6); }
    else if (which === 'wiggle') { m.setExpression('confused'); await c.trick('wiggle', 1.2); await c.wait(.8); }
    m.setExpression(BASE);
  }

  async function peek(c) {
    const d = curDisplay();
    const left = center().x < d.x + d.width / 2;
    const y = clamp(pos.y, d.y + d.height * .15, d.y + d.height * .7);
    const edge = clampPos({ x: left ? d.x - S : d.x + d.width, y }, d);
    await c.moveTo(edge, { speed: 220 });
    m.setExpression('suspicious'); gazeLock = { x: d.x + d.width / 2, y: y + S / 2 };
    leanTarget = { z: left ? -.3 : .3, y: left ? .35 : -.35, x: 0 };
    await c.wait(rand(2.5, 4));
    m.setExpression('surprised'); gazeLock = null; leanTarget = { z: 0, y: 0, x: 0 };
    await c.trick('hop', .7);
    m.setExpression('wink');
    await c.moveTo(clampPos({ x: left ? d.x + S * .6 : d.x + d.width - S * 1.6, y }), { speed: 260 });
    m.setExpression(BASE);
  }

  async function follow(c, secs = 9) {
    m.setExpression('love'); say('Ooh, what’s that?', 2);
    let t = 0;
    while (t < secs) {
      const target = clampPos({ x: cursor.x - S * .5 + (cursor.x > center().x ? -S * .45 : S * .45), y: cursor.y - S * .55 });
      await c.moveTo(target, { dur: .25, ease: (k) => k, style: 'float' });
      t += .25;
    }
    m.setExpression('happy'); await c.wait(1); m.setExpression(BASE);
  }

  async function nap(c, { manual = false } = {}) {
    m.setExpression('sleepy');
    await c.moveTo({ x: pos.x, y: groundY() }, { speed: 120 });
    m.setFloating(false); m.setExpression('sleeping'); m.setMaxFps(24);
    await c.wait(manual ? 25 : 1e9);
    await wake(c);
  }

  async function wake(c) {
    m.setMaxFps(0); m.setFloating(true); m.setExpression('surprised');
    await c.trick('hop', 1);
    say(pick(['Oh! You’re back!', 'I wasn’t sleeping!', '*yawn* hi', 'Missed you!']), 2.5);
    m.setExpression('happy'); await c.wait(1.5);
    m.setExpression(BASE);
    await c.moveTo(clampPos({ x: pos.x, y: pos.y - S * .9 }), { speed: 100 });
  }

  function chooseAction() {
    const list = [[(c) => inPlaceTrick(c), 30]];
    if (settings.wander) list.push([wander, 45], [jetFlight, 13], [peek, 7], [blastoff, 5]);
    run('auto', weighted(list));
  }

  function doCommand({ type, arg }) {
    if (type === 'expression') { run('mood', async (c) => { m.setExpression(arg); await c.wait(arg === 'sleeping' ? 20 : 6); m.setExpression(BASE); }); }
    else if (type === 'voice-chatter') talk?.chatter();
    else if (type === 'jarvis-listen') talk?.listen(arg || {});
    else if (type === 'voice-stop') talk?.stop();
    else if (type === 'aware') setEye(arg);
    else if (type === 'pet-action') petAction(arg);
    else if (type === 'jarvis-thinking') talk?.thinking(arg);
    else if (type === 'jarvis-reply' || type === 'jarvis-say') talk?.reply(arg);
    else if (type === 'summon') {
      thrown = null; drag = null;
      if (cursor && Number.isFinite(cursor.x)) { pos = clampPos({ x: cursor.x - S / 2, y: cursor.y - S / 2 }); sentPos = { x: NaN, y: NaN }; }
      run('summon', async (c) => { m.setExpression('surprised'); await c.trick('hop', .8); say(pick(['I’m here!', 'You called?', 'Boo!']), 2); m.setExpression('happy'); await c.wait(1.5); m.setExpression(BASE); });
    }
    else if (type === 'come') run('come', (c) => jetFlight(c, clampPos({ x: cursor.x - S / 2, y: cursor.y - S * .9 })));
    else if (type === 'trick') {
      const map = { jetflight: (c) => jetFlight(c), blastoff, peek, follow: (c) => follow(c, 10), nap: (c) => nap(c, { manual: true }) };
      run('trick:' + arg, map[arg] || ((c) => inPlaceTrick(c, arg)));
    }
  }
  function petAction(a) {
    if (a === 'come') return doCommand({ type: 'come' });
    if (a === 'bigger' || a === 'smaller') { window.pet.resizeBy(a === 'bigger' ? 1.25 : 0.8); run('size', async (c) => { m.setExpression(a === 'bigger' ? 'cool' : 'surprised'); await c.trick('hop', .7); await c.wait(1); m.setExpression(BASE); }); return; }
    if (a === 'wake') { run('wake', wake); return; }
    if (a === 'stop') { run('stop', async (c) => { m.setExpression(BASE); await c.wait(.1); }); return; }
    if (a === 'dance') { run('trick:dance', async (c) => { m.setExpression('happy'); say(pick(['♪ ♫', 'Watch this.', 'Dance break!']), 1.6, true); for (let i = 0; i < 2; i++) { await c.trick('dance', 2.4); } m.setExpression('cool'); await c.wait(1.2); m.setExpression(BASE); }); return; }
    if (a === 'nod' || a === 'shake' || a === 'wiggle') { run('trick:' + a, async (c) => { m.setExpression(a === 'nod' ? 'happy' : a === 'shake' ? 'skeptical' : 'confused'); await c.trick(a, 1.1); await c.wait(.8); m.setExpression(BASE); }); return; }
    doCommand({ type: 'trick', arg: a });
  }

  // eye badge: shows while Sombra is allowed to see the screen, blinks when it takes a look
  const eye = document.getElementById('eye');
  function setEye(a = {}) {
    eye.classList.toggle('on', !!a.screen);
    if (a.glance) { eye.classList.add('glance'); setTimeout(() => eye.classList.remove('glance'), 1500); }
  }

  window.pet.onCommand(doCommand);
  window.pet.onSettings((s) => {
    if (Number.isFinite(s.px) && s.px !== S && pos) {
      if (s.anchored) { S = s.px; } else { const c = center(); S = s.px; pos = { x: c.x - S / 2, y: c.y - S / 2 }; }
      sentPos = { x: NaN, y: NaN };
    } else if (Number.isFinite(s.px)) S = s.px;
    settings = s;
  });

  // ---------------------------------------------------------------- mouse: hit test, click, drag, throw
  let drag = null, thrown = null, clicks = [], clickTimer = 0, hoverT = 0, hovered = false, startleCool = 0;
  const stage = document.getElementById('stage');
  stage.addEventListener('contextmenu', (e) => { e.preventDefault(); window.pet.contextMenu(); });
  // ---- resize grip (bottom-right corner, shows while you hover the bear)
  const grip = document.getElementById('grip');
  let gripShowT = 0, resizing = null;
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.stopPropagation(); e.preventDefault();
    setIgnore(false);
    try { grip.setPointerCapture(e.pointerId); } catch {}
    resizing = { s0: S, sx: e.screenX, sy: e.screenY };
    say('Drag to resize', 1.2, true);
  });
  grip.addEventListener('pointermove', (e) => {
    if (!resizing) return;
    const want = Math.round((resizing.s0 + ((e.screenX - resizing.sx) + (e.screenY - resizing.sy)) / 2) / 4) * 4;
    if (!Number.isFinite(want) || want === resizing.last) return;
    resizing.last = want;
    if (!resizing.raf) resizing.raf = requestAnimationFrame(() => { if (resizing) { resizing.raf = 0; window.pet.setSizeAnchored(resizing.last); } });
  });
  const endResize = () => { resizing = null; };
  grip.addEventListener('pointerup', endResize);
  grip.addEventListener('pointercancel', endResize);
  grip.addEventListener('lostpointercapture', endResize);

  // ---- drag: follow the pointer's own screen position (falls back to the cursor feed)
  let dragPt = null;
  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !pos) return;
    setIgnore(false);
    try { stage.setPointerCapture(e.pointerId); } catch {}
    const px = Number.isFinite(e.screenX) ? e.screenX : cursor.x, py = Number.isFinite(e.screenY) ? e.screenY : cursor.y;
    dragPt = { x: px, y: py };
    drag = { ox: px - pos.x, oy: py - pos.y, sx: px, sy: py, t0: performance.now(), moved: false, hist: [] };
  });
  stage.addEventListener('pointermove', (e) => { if (drag && Number.isFinite(e.screenX) && Number.isFinite(e.screenY)) dragPt = { x: e.screenX, y: e.screenY }; });
  const cancelDrag = () => { if (drag) endDrag(null); };
  stage.addEventListener('pointercancel', cancelDrag);
  // if the button-up got lost, the next move with no buttons held ends the drag
  window.addEventListener('pointermove', (e) => { if (drag && e.buttons === 0 && performance.now() - drag.t0 > 150) endDrag(e); });
  window.addEventListener('mousemove', (e) => { if (drag && e.buttons === 0 && performance.now() - drag.t0 > 150) endDrag(e); });
  window.addEventListener('blur', cancelDrag);
  stage.addEventListener('pointerup', (e) => endDrag(e));
  function endDrag(e) {
    if (!drag) return;
    const d = drag; drag = null; dragPt = null;
    if (e) { try { stage.releasePointerCapture(e.pointerId); } catch {} }
    if (!d.moved) { if (e) onClick(); return; }
    // throw velocity from the last ~80ms
    const now = performance.now(), h = d.hist.filter((p) => now - p.t < 90);
    let vx = 0, vy = 0;
    if (h.length > 1) { const a = h[0], b = h[h.length - 1], dt = Math.max(.016, (b.t - a.t) / 1000); vx = (b.x - a.x) / dt; vy = (b.y - a.y) / dt; }
    if (Math.hypot(vx, vy) > 700) {
      m.setExpression('surprised'); say(pick(['Waaah!', 'Yeet!', 'Whoaaa!']), 1.2);
      thrown = { vx: clamp(vx, -4000, 4000), vy: clamp(vy, -4000, 4000), bounces: 0 };
      run('thrown', async () => { await new Promise(() => {}); }); // placeholder so auto actions don't start
    } else {
      run('dropped', async (c) => { m.setExpression('happy'); await c.trick('hop', .9); await c.wait(.6); m.setExpression(BASE); });
    }
  }

  function onClick() {
    if (current === 'nap' || current?.startsWith?.('trick:nap') || m.state().expression === 'sleeping') { run('wake', wake); return; }
    const now = performance.now();
    clicks = clicks.filter((t) => now - t < 2500); clicks.push(now);
    if (clicks.length >= 6) {
      clicks = [];
      run('annoyed', async (c) => { m.setExpression('angry'); say(pick(['Hey!', 'Stop poking me!', 'Rude.']), 1.8); await c.trick('shake', 1); await c.wait(1.2); m.setExpression('skeptical'); await c.wait(1.5); m.setExpression(BASE); });
      return;
    }
    if (clickTimer) { clearTimeout(clickTimer); clickTimer = 0; run('dbl', (c) => jetFlight(c)); return; }
    clickTimer = setTimeout(() => {
      clickTimer = 0;
      run('click', weighted([
        [async (c) => { m.setExpression('happy'); await c.trick('hop', 1); await c.wait(.8); m.setExpression(BASE); }, 3],
        [async (c) => { m.setExpression('cool'); await c.trick('spin', 1); await c.wait(1.6); m.setExpression(BASE); }, 2],
        [async (c) => { m.setExpression('wink'); await c.wait(1.4); m.setExpression(BASE); }, 2],
        [async (c) => { m.setExpression('love'); await c.trick('nod', 1); await c.wait(1.4); m.setExpression(BASE); }, 2],
        [async (c) => { m.setExpression('surprised'); await c.trick('backflip', 1.1); m.setExpression('happy'); await c.wait(1); m.setExpression(BASE); }, 1.5],
        [async (c) => { m.setExpression('confused'); await c.trick('wiggle', 1); await c.wait(1); m.setExpression(BASE); }, 1],
      ]));
    }, 260);
  }

  // ---------------------------------------------------------------- resize: scroll over the bear, or +/- keys
  function resizeBy(f) {
    window.pet.resizeBy(f);
  }
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    const steps = clamp(-e.deltaY / 100, -3, 3) || (e.deltaY > 0 ? -1 : 1);
    resizeBy(Math.pow(1.06, steps));
  }, { passive: false });
  window.addEventListener('keydown', (e) => {
    if (e.key === '+' || e.key === '=') resizeBy(1.12);
    else if (e.key === '-' || e.key === '_') resizeBy(1 / 1.12);
  });

  let gripOn = false;
  function setGrip(v) { if (v !== gripOn) { gripOn = v; grip.classList.toggle('on', v); } }
  function setIgnore(v) { if (v !== ignoring) { ignoring = v; window.pet.ignoreMouse(v); } }

  // ---------------------------------------------------------------- ticks from main (cursor, idle, displays)
  let hitEvery = 0, lastCursorT = performance.now(), wasIdle = false;
  window.pet.onTick((msg) => {
    const now = performance.now(), dtc = Math.max(.008, (now - lastCursorT) / 1000); lastCursorT = now;
    cursor.vx = lerp(cursor.vx, (msg.cx - cursor.x) / dtc, .4); cursor.vy = lerp(cursor.vy, (msg.cy - cursor.y) / dtc, .4);
    cursor.x = msg.cx; cursor.y = msg.cy; idle = msg.idle;
    if (msg.displays) { displays = msg.displays; console.warn('pet view: displays', JSON.stringify(displays), 'size', S, 'window', msg.wx, msg.wy); }
    if (!pos) { pos = { x: msg.wx, y: msg.wy }; }
    // hit-test (cursor relative to the actual window position)
    const lx = msg.cx - msg.wx, ly = msg.cy - msg.wy;
    const inside = lx >= 0 && ly >= 0 && lx < S && ly < S;
    if (!inside) mouseOn = false;
    else if (++hitEvery % 2 === 0) {
      const onGrip = gripShowT > 0 && lx > S - 34 && ly > S - 34;
      mouseOn = onGrip || m.hit(lx, ly);
      if (mouseOn) gripShowT = 2.5;
    }
    setGrip(gripShowT > 0 || !!resizing);
    setIgnore(!(mouseOn || drag || resizing));
    if (drag) {
      const dp = dragPt || cursor;
      const dd = Math.hypot(dp.x - drag.sx, dp.y - drag.sy);
      if (!drag.moved && dd > 6) {
        drag.moved = true; clearTimeout(clickTimer); clickTimer = 0;
        run('drag', async () => { m.setExpression('surprised'); say(pick(['Whoa!', 'Where are we going?', 'Wheee!']), 1.5); await new Promise(() => {}); });
      }
      drag.hist.push({ t: now, x: dp.x, y: dp.y }); if (drag.hist.length > 12) drag.hist.shift();
    }
    // idle → sleep / wake
    const isIdle = settings.sleepWhenIdle && idle >= settings.idleSeconds;
    if (isIdle && !wasIdle && !drag) run('nap', (c) => nap(c));
    if (!isIdle && wasIdle && current === 'nap') run('wake', wake);
    wasIdle = isIdle;
  });

  // ---------------------------------------------------------------- per-frame update
  let fpsN = 0, fpsT = performance.now();
  m.onTick((dt) => {
    fpsN++; if (performance.now() - fpsT > 3000) { window.__fps = fpsN / 3; fpsN = 0; fpsT = performance.now(); if (window.__debug || performance.now() < 90000) console.warn('fps', window.__fps.toFixed(1), current, JSON.stringify(pos), m.state().expression); }
    if (!pos) return;
    const prev = { ...pos };
    // timers
    for (let i = timers.length - 1; i >= 0; i--) { const t = timers[i]; t.t -= dt; if (t.t <= 0) { timers.splice(i, 1); t.ok(); } }
    let style = 'float';
    if (drag && drag.moved) {
      const dp = dragPt || cursor;
      pos = { x: dp.x - drag.ox, y: dp.y - drag.oy };
    } else if (thrown) {
      pos.x += thrown.vx * dt; pos.y += thrown.vy * dt;
      const f = Math.exp(-1.6 * dt); thrown.vx *= f; thrown.vy *= f;
      const d = curDisplay(), c = clampPos(pos, d);
      if (c.x !== pos.x) { thrown.vx *= -.65; thrown.bounces++; m.trick('wiggle', .5); }
      if (c.y !== pos.y) { thrown.vy *= -.65; thrown.bounces++; m.trick('wiggle', .5); }
      pos = c;
      if (Math.hypot(thrown.vx, thrown.vy) < 60) {
        const b = thrown.bounces; thrown = null;
        run('landed', async (c2) => { m.setExpression('confused'); await c2.trick('dizzy', 1.8); if (b > 1) say(pick(['@_@', 'Again! Again!', 'Everything’s spinning…']), 2); m.setExpression(b > 1 ? 'happy' : BASE); await c2.wait(1.2); m.setExpression(BASE); });
      }
    } else if (motion) {
      motion.t += dt; const k = clamp(motion.t / motion.dur, 0, 1), e = motion.ease(k), u = 1 - e;
      pos = { x: u * u * motion.from.x + 2 * u * e * motion.ctrl.x + e * e * motion.to.x, y: u * u * motion.from.y + 2 * u * e * motion.ctrl.y + e * e * motion.to.y };
      style = motion.style;
      if (k >= 1) { const ok = motion.ok; motion = null; ok(); }
    }
    gripShowT -= dt;
    // never let it wander off the visible screen (and never send a broken position)
    if (!Number.isFinite(pos.x) || !Number.isFinite(pos.y)) { pos = Number.isFinite(sentPos.x) ? { ...sentPos } : randomSpot(); motion = null; thrown = null; }
    pos = clampPos(pos);
    // lean from velocity
    const vx = (pos.x - prev.x) / dt, vy = (pos.y - prev.y) / dt;
    const jet = style === 'jet';
    const want = {
      z: leanTarget.z - clamp(vx / (jet ? 900 : 500), -1, 1) * (jet ? .75 : .35),
      y: leanTarget.y + clamp(vx / 900, -1, 1) * .35,
      x: leanTarget.x + clamp(vy / 900, -1, 1) * .3,
    };
    const lk = 1 - Math.exp(-dt * 6);
    lean = { z: lerp(lean.z, want.z, lk), y: lerp(lean.y, want.y, lk), x: lerp(lean.x, want.x, lk) };
    m.setLean(lean.z, lean.y, lean.x);
    // gaze toward cursor (or a locked point)
    const hs = m.headScreen(), hx = pos.x + hs.x, hy = pos.y + hs.y;
    const g = gazeLock || cursor;
    const gx = clamp((g.x - hx) / 700, -.65, .65), gy = clamp(-(g.y - hy) / 700, -.5, .5);
    m.setGaze(m.state().expression === 'suspicious' && !gazeLock ? 0 : gx, gy);
    // move window; leave particles behind
    if (isNaN(sentPos.x) || Math.abs(pos.x - sentPos.x) >= .5 || Math.abs(pos.y - sentPos.y) >= .5) {
      if (!isNaN(sentPos.x)) m.scrollWorld(Math.round(pos.x) - Math.round(sentPos.x), Math.round(pos.y) - Math.round(sentPos.y));
      window.pet.move(pos.x, pos.y); sentPos = { ...pos };
    }

    // hover reactions
    startleCool -= dt;
    if (mouseOn && !drag) hoverT += dt; else hoverT = Math.max(0, hoverT - dt * 2);
    const idleBusy = current && current !== 'hover';
    if (hoverT > .8 && !hovered && !idleBusy) { hovered = true; m.setExpression(Math.random() < .35 ? 'love' : 'happy'); }
    if (hoverT === 0 && hovered) { hovered = false; if (!idleBusy) m.setExpression(BASE); }
    // startle when the cursor rushes past
    const cd = Math.hypot(cursor.x - hx, cursor.y - hy), cs = Math.hypot(cursor.vx, cursor.vy);
    if (!current && startleCool <= 0 && cd < S * .9 && cs > 2600) {
      startleCool = 8;
      run('startle', async (c) => { m.setExpression('surprised'); await c.trick('hop', .6); await c.wait(.9); m.setExpression(pick(['skeptical', 'suspicious'])); await c.wait(1.5); m.setExpression(BASE); });
    }

    // autonomous schedule
    if (!current && !drag && !thrown && !hovered) {
      nextActionIn -= dt; nextMoodIn -= dt;
      if (moodHold > 0) { moodHold -= dt; if (moodHold <= 0) m.setExpression(BASE); }
      if (nextMoodIn <= 0) {
        nextMoodIn = rand(7, 16); moodHold = rand(2, 4.5);
        m.setExpression(weighted([['happy', 3], ['suspicious', 2], ['skeptical', 1.5], ['cool', 1.5], ['confused', 1], ['wink', 1], ['love', .7]]));
      }
      if (nextActionIn <= 0) {
        const [a, b] = { chill: [25, 55], normal: [9, 22], hyper: [3, 8] }[settings.tricksEvery] || [9, 22];
        nextActionIn = rand(a, b); moodHold = 0;
        chooseAction();
      }
    }
  });

  talk = setupTalk({ m, say, isBusy: () => !!current || m.busy() || !!drag || !!thrown, act: (fn) => run('talk', fn) });

  // self-heal: if the bear stops being drawn (GPU hiccup), reload the page
  let blank = 0, stalls = 0;
  setInterval(async () => {
    if (document.hidden || m.state().flying || m.busy()) { blank = 0; return; }
    const ok = await Promise.race([m.probeVisible(), new Promise((r) => setTimeout(() => r(null), 3000))]);
    // pixel reads are unreliable on some GPUs, so a blank read is only logged; a stalled render loop reloads
    if (ok === false && blank++ === 0) console.warn('probe saw no pixels (not reloading)');
    if (ok === true) blank = 0;
    if (ok === null) { stalls++; console.error('render loop stalled'); if (stalls >= 2) { console.error('reloading'); location.reload(); } } else stalls = 0;
  }, 4000);

  if (settings.firstRun) {
    setTimeout(() => { say('Hi! Drag me, click me, double-click for jetpack. Right-click for tricks!', 7); window.pet.firstRunDone(); }, 1200);
  }
}

main().catch((e) => { console.error(e); say('Could not load the bear: ' + e.message, 30); });

// Knit bear-hood mascot: live rig (eyes, lids, expressions, float, jetpack, take-off).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const PI = Math.PI;
const lerp = (a, b, k) => a + (b - a) * k;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const ease = (k) => (k < .5 ? 2 * k * k : 1 - ((-2 * k + 2) ** 2) / 2);
const rand = (a, b) => a + Math.random() * (b - a);

// ---------------------------------------------------------------- expressions
// per eye: up = upper-lid cover (fraction of PI from top), low = lower-lid cover from bottom,
// tilt = lid rotation (+ = inner corner down), lx/ly = gaze, ps = pupil scale
const E = (up, low, tilt, lx, ly, ps = 1, extra = {}) => ({ up, low, tilt, lx, ly, ps, heart: 0, arc: 0, ...extra });
export const EXPRESSIONS = {
  sleepy:     { label: 'Sleepy',     L: E(.5, .03, .04, .06, .12),   R: E(.5, .03, .04, .06, .12) },
  suspicious: { label: 'Side-eye',   L: E(.6, .32, -.08, .62, .02), R: E(.6, .32, .1, .62, .02) },
  blink:      { label: 'Eyes shut',  L: E(.5, .5, 0, 0, 0),          R: E(.5, .5, 0, 0, 0) },
  surprised:  { label: 'Surprised',  L: E(.17, .04, 0, 0, .05, .58), R: E(.17, .04, 0, 0, .05, .58), sym: 'alert' },
  angry:      { label: 'Angry',      L: E(.52, .3, .42, 0, .02),     R: E(.52, .3, .42, 0, .02), sym: 'anger' },
  skeptical:  { label: 'Skeptical',  L: E(.42, .06, -.12, -.5, .02),  R: E(.62, .2, .14, -.5, .02) },
  happy:      { label: 'Happy',      L: E(.5, .5, 0, 0, 0, 1, { arc: 1 }), R: E(.5, .5, 0, 0, 0, 1, { arc: 1 }) },
  wink:       { label: 'Wink',       L: E(.42, .05, 0, .05, .05),    R: E(.5, .5, 0, 0, 0, 1, { arc: 1 }), sym: 'alert' },
  confused:   { label: 'Confused',   L: E(.38, .05, -.1, .25, .62),   R: E(.38, .05, -.1, .25, .62), sym: 'question', tilt: .12 },
  love:       { label: 'In love',    L: E(.34, .05, 0, 0, .05, 1.1, { heart: 1 }), R: E(.34, .05, 0, 0, .05, 1.1, { heart: 1 }), sym: 'hearts' },
  cool:       { label: 'Cool',       L: E(.5, .05, 0, 0, 0),          R: E(.5, .05, 0, 0, 0), shades: 1 },
  sleeping:   { label: 'Asleep',     L: E(.5, .5, 0, 0, 0),          R: E(.5, .5, 0, 0, 0), sym: 'zzz', sleep: 1 },
};
const EYE_KEYS = ['up', 'low', 'tilt', 'lx', 'ly', 'ps', 'heart', 'arc'];

// ---------------------------------------------------------------- canvas textures
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const ORANGE = '#f0561c';
function heartPath(g, x, y, s) {
  g.beginPath(); g.moveTo(x, y + s * .35);
  g.bezierCurveTo(x, y, x - s * .5, y, x - s * .5, y + s * .35);
  g.bezierCurveTo(x - s * .5, y + s * .65, x, y + s * .8, x, y + s);
  g.bezierCurveTo(x, y + s * .8, x + s * .5, y + s * .65, x + s * .5, y + s * .35);
  g.bezierCurveTo(x + s * .5, y, x, y, x, y + s * .35); g.closePath();
}
const SYMBOLS = {
  alert: canvasTex(256, 256, (g) => {
    g.strokeStyle = ORANGE; g.lineCap = 'round'; g.lineWidth = 20;
    [[60, 120, 120, 60], [70, 150, 180, 140], [60, 185, 130, 225]].forEach(([a, b, c, d]) => { g.beginPath(); g.moveTo(a, b); g.lineTo(c, d); g.stroke(); });
  }),
  anger: canvasTex(256, 256, (g) => {
    g.strokeStyle = '#e0301e'; g.lineWidth = 26; g.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      g.save(); g.translate(128, 128); g.rotate(i * PI / 2 + PI / 4);
      g.beginPath(); g.arc(70, 0, 42, PI * .62, PI * 1.38); g.stroke(); g.restore();
    }
  }),
  question: canvasTex(256, 256, (g) => {
    g.fillStyle = ORANGE; g.font = '900 210px Fredoka, system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('?', 128, 140);
  }),
  hearts: canvasTex(256, 256, (g) => {
    g.fillStyle = '#e8352a'; heartPath(g, 150, 40, 110); g.fill(); heartPath(g, 70, 140, 70); g.fill();
  }),
  zzz: canvasTex(256, 256, (g) => {
    g.fillStyle = '#1a1a1a'; g.textAlign = 'center'; g.textBaseline = 'middle';
    [[70, 190, 70], [130, 130, 90], [195, 60, 110]].forEach(([x, y, s]) => { g.font = `900 ${s}px Fredoka, system-ui, sans-serif`; g.fillText('Z', x, y); });
  }),
};
const flameTex = canvasTex(128, 128, (g) => {
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, 'rgba(255,250,215,1)'); r.addColorStop(.3, 'rgba(255,196,70,.95)');
  r.addColorStop(.62, 'rgba(250,105,20,.6)'); r.addColorStop(1, 'rgba(230,60,0,0)');
  g.fillStyle = r; g.fillRect(0, 0, 128, 128);
});
const smokeTex = canvasTex(128, 128, (g) => {
  for (let i = 0; i < 26; i++) {
    const x = 64 + rand(-22, 22), y = 64 + rand(-22, 22), rr = rand(18, 34);
    const r = g.createRadialGradient(x, y, 0, x, y, rr);
    r.addColorStop(0, 'rgba(255,255,255,.22)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  }
});
const shadowTex = canvasTex(128, 128, (g) => {
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, 'rgba(0,0,0,.55)'); r.addColorStop(.6, 'rgba(0,0,0,.18)'); r.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = r; g.fillRect(0, 0, 128, 128);
});

// ---------------------------------------------------------------- eye rig
const EYE_R = 0.146, LID_R = EYE_R * 1.13;
class Eye {
  constructor(side, skin) {
    this.side = side; // -1 = left (viewer's left), +1 = right
    this.g = new THREE.Group(); this.g.position.set(side * 0.27, -0.035, 1.07);
    this.skin = skin;
    const white = new THREE.MeshPhysicalMaterial({ color: 0xf2f0ec, emissive: 0x1c1c1c, roughness: .42, clearcoat: .35, clearcoatRoughness: .3, sheen: .3, sheenColor: 0xffffff });
    this.g.add(new THREE.Mesh(new THREE.SphereGeometry(EYE_R, 56, 36), white));
    this.look = new THREE.Group(); this.g.add(this.look);
    const pupilMat = new THREE.MeshPhysicalMaterial({ color: 0x050505, roughness: .22, clearcoat: .8, clearcoatRoughness: .1 });
    this.pupil = new THREE.Mesh(new THREE.SphereGeometry(0.07, 40, 20), pupilMat);
    this.pupil.scale.set(1, 1, .3); this.pupil.position.z = EYE_R - 0.012; this.look.add(this.pupil);
    // heart pupil
    const hs = new THREE.Shape(); const s = 0.11;
    hs.moveTo(0, -s * .55); hs.bezierCurveTo(-s * .1, -s * .4, -s * .55, -s * .15, -s * .5, s * .15);
    hs.bezierCurveTo(-s * .45, s * .45, -s * .05, s * .5, 0, s * .2); hs.bezierCurveTo(s * .05, s * .5, s * .45, s * .45, s * .5, s * .15);
    hs.bezierCurveTo(s * .55, -s * .15, s * .1, -s * .4, 0, -s * .55);
    const hg = new THREE.ExtrudeGeometry(hs, { depth: .012, bevelEnabled: true, bevelThickness: .01, bevelSize: .008, bevelSegments: 4, curveSegments: 24 });
    hg.center();
    this.heart = new THREE.Mesh(hg, new THREE.MeshPhysicalMaterial({ color: 0xd8231f, roughness: .25, clearcoat: 1 }));
    this.heart.position.z = EYE_R + 0.004; this.look.add(this.heart);
    // lids
    this.upPivot = new THREE.Group(); this.lowPivot = new THREE.Group();
    this.g.add(this.upPivot, this.lowPivot);
    this.upPivot.scale.set(1.12, 1.06, 1); this.lowPivot.scale.set(1.1, 1, 1);
    this.upMesh = new THREE.Mesh(undefined, skin); this.upLip = new THREE.Mesh(undefined, skin);
    this.lowMesh = new THREE.Mesh(undefined, skin); this.lowLip = new THREE.Mesh(undefined, skin);
    this.upPivot.add(this.upMesh, this.upLip); this.lowPivot.add(this.lowMesh, this.lowLip);
    // happy arc crease
    this.arcMat = new THREE.MeshStandardMaterial({ color: 0x2a0d04, roughness: .6, transparent: true, opacity: 0 });
    const pts = []; for (let i = 0; i <= 24; i++) { const a = PI * (.25 + .5 * i / 24); pts.push(new THREE.Vector3(Math.cos(a) * .1, Math.sin(a) * .07 - .045, 0)); }
    const arcCurve = new THREE.CatmullRomCurve3(pts.map((p) => p.setZ(Math.sqrt(Math.max(LID_R ** 2 - p.x ** 2 - p.y ** 2, 0)) + .004)));
    this.arc = new THREE.Mesh(new THREE.TubeGeometry(arcCurve, 32, .009, 8), this.arcMat); this.arc.scale.x = 1.12;
    this.g.add(this.arc);
    this.cur = {}; this.k = {};
  }
  static cap(theta, bottom) {
    const g = new THREE.SphereGeometry(LID_R, 56, 22, 0, PI * 2, bottom ? PI - theta : 0, theta);
    const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 3, uv.getY(i) * 1.5);
    return g;
  }
  static lip(theta, bottom) {
    const rr = LID_R * Math.sin(theta), tube = 0.016;
    const g = new THREE.TorusGeometry(Math.max(rr - tube * .4, .001), tube, 12, 64);
    g.rotateX(PI / 2); g.translate(0, (bottom ? -1 : 1) * LID_R * Math.cos(theta), 0); return g;
  }
  apply(p, blink) {
    const up = clamp(lerp(p.up, .5, blink), .08, .5) * PI;
    const low = clamp(lerp(p.low, .5, blink), .02, .5) * PI;
    const key = up.toFixed(3) + '|' + low.toFixed(3);
    if (key !== this.key) {
      this.key = key;
      for (const m of [this.upMesh, this.upLip, this.lowMesh, this.lowLip]) m.geometry?.dispose();
      this.upMesh.geometry = Eye.cap(up + .015, false); this.upLip.geometry = Eye.lip(up + .015, false);
      this.lowMesh.geometry = Eye.cap(low, true); this.lowLip.geometry = Eye.lip(low, true);
    }
    this.lowPivot.visible = low > .07 * PI;
    // inner corner of left eye is +x; tilt rotates around the forward axis
    this.upPivot.rotation.set(.04, 0, this.side * p.tilt);
    this.lowPivot.rotation.set(0, 0, this.side * p.tilt * .3);
    this.look.rotation.set(-p.ly * .55, p.lx * .6, 0);
    this.pupil.scale.set(p.ps * (1 - p.heart), p.ps * (1 - p.heart), .3);
    this.pupil.visible = p.heart < .98;
    this.heart.scale.setScalar(Math.max(p.heart, .001) * (1 + .08 * Math.sin(performance.now() / 140)));
    this.heart.visible = p.heart > .02;
    this.arcMat.opacity = p.arc; this.arc.visible = p.arc > .02;
  }
}

// ---------------------------------------------------------------- jetpack
function makeJetpack() {
  const g = new THREE.Group();
  const metal = new THREE.MeshPhysicalMaterial({ color: 0xc9ccd1, metalness: 1, roughness: .28, clearcoat: .4 });
  const dark = new THREE.MeshPhysicalMaterial({ color: 0x2a2b2e, metalness: .8, roughness: .45 });
  const red = new THREE.MeshPhysicalMaterial({ color: 0xb3241c, roughness: .35, clearcoat: .7 });
  const nozzles = [];
  for (const s of [-1, 1]) {
    const c = new THREE.Group();
    const prof = [[0, .36], [.1, .355], [.15, .33], [.165, .29], [.165, -.22], [.155, -.27], [.12, -.3], [0, -.3]].map(([r, y]) => new THREE.Vector2(r, y));
    c.add(new THREE.Mesh(new THREE.LatheGeometry(prof, 48), metal));
    const band = new THREE.Mesh(new THREE.CylinderGeometry(.171, .171, .06, 48), red); band.position.y = .2; c.add(band);
    const band2 = new THREE.Mesh(new THREE.CylinderGeometry(.17, .17, .025, 48), dark); band2.position.y = -.1; c.add(band2);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(.11, .14, .07, 40), dark); cap.position.y = .37; c.add(cap);
    const noz = new THREE.Mesh(new THREE.CylinderGeometry(.1, .13, .14, 40, 1, true), dark); noz.position.y = -.36; c.add(noz);
    const glow = new THREE.Mesh(new THREE.CircleGeometry(.1, 32), new THREE.MeshBasicMaterial({ color: 0xffb040, transparent: true, opacity: 0, toneMapped: false }));
    glow.rotation.x = PI / 2; glow.position.y = -.42; c.add(glow);
    const coneGeo = new THREE.ConeGeometry(.105, 1, 28, 10, true); coneGeo.translate(0, .5, 0); coneGeo.rotateX(PI);
    const cols = []; const pos = coneGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) { const k = clamp(-pos.getY(i), 0, 1); const c3 = new THREE.Color().lerpColors(new THREE.Color(0xfff6d0), new THREE.Color(0xff4d0a), Math.pow(k, .6)); cols.push(c3.r, c3.g, c3.b); }
    coneGeo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    const cone = new THREE.Mesh(coneGeo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: .95, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
    cone.position.y = -.42; cone.scale.set(1, .001, 1); c.add(cone); glow.userData.cone = cone;
    // strap to the head
    const strap = new THREE.Mesh(new THREE.BoxGeometry(.06, .5, .05), dark); strap.position.set(-s * .12, .05, -.02); strap.rotation.z = s * .25; c.add(strap);
    c.position.set(s * 0.98, -0.45, -0.18); c.rotation.set(0.12, 0, s * -0.06);
    g.add(c);
    const n = new THREE.Object3D(); n.position.y = -.44; c.add(n); nozzles.push({ n, glow });
  }
  return { g, nozzles };
}

// ---------------------------------------------------------------- particles
class Particles {
  constructor(scene, tex, blending, max) {
    this.list = []; this.pool = [];
    for (let i = 0; i < max; i++) {
      const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, blending, transparent: true, depthWrite: false, toneMapped: blending !== THREE.NormalBlending || tex !== flameTex ? true : false }));
      m.visible = false; scene.add(m); this.pool.push(m);
    }
  }
  emit(pos, vel, life, s0, s1, color, a0 = 1) {
    const m = this.pool.pop(); if (!m) return;
    m.visible = true; m.position.copy(pos); m.material.color.set(color); m.material.rotation = rand(0, PI * 2);
    this.list.push({ m, vel: vel.clone(), life, t: 0, s0, s1, a0 });
  }
  shift(v) { for (const p of this.list) p.m.position.add(v); }
  update(dt) {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i]; p.t += dt;
      const k = p.t / p.life;
      if (k >= 1) { p.m.visible = false; this.pool.push(p.m); this.list.splice(i, 1); continue; }
      p.m.position.addScaledVector(p.vel, dt); p.vel.multiplyScalar(1 - 1.6 * dt);
      p.m.scale.setScalar(lerp(p.s0, p.s1, Math.sqrt(k)));
      p.m.material.opacity = p.a0 * (1 - k) * Math.min(1, k * 8);
    }
  }
}

// ---------------------------------------------------------------- mascot
export async function createMascot(stage, { glbBuffer, copyCanvas = false } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.AgXToneMapping; renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  stage.prepend(renderer.domElement);
  // "copy" mode: some Windows GPUs don't show a WebGL canvas inside a transparent window,
  // so draw each frame into an ordinary 2D canvas and show that instead.
  let view2d = null, ctx2d = null;
  if (copyCanvas) {
    view2d = document.createElement('canvas'); view2d.className = 'view2d';
    ctx2d = view2d.getContext('2d');
    renderer.domElement.style.cssText += ';position:absolute;inset:0;';
    view2d.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;';
    stage.appendChild(view2d);
  }
  // GPU resets (sleep/resume, driver hiccups, fast resizing) can lose the WebGL context: reload to get the bear back
  renderer.domElement.addEventListener('webglcontextlost', (e) => {
    e.preventDefault(); console.error('webgl context lost');
    const t = setTimeout(() => location.reload(), 1500);
    renderer.domElement.addEventListener('webglcontextrestored', () => { clearTimeout(t); console.warn('webgl context restored'); }, { once: true });
  });
  const scene = new THREE.Scene();
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = .6;
  const key = new THREE.DirectionalLight(0xffffff, 2.3); key.position.set(-3.2, 3.6, 4.2); scene.add(key);
  const fill = new THREE.DirectionalLight(0xffffff, .55); fill.position.set(4.2, .8, 3.2); scene.add(fill);
  const rim = new THREE.DirectionalLight(0xffffff, 1.7); rim.position.set(2.5, 3.2, -4.5); scene.add(rim);
  const cam = new THREE.PerspectiveCamera(24, 1, .05, 200);
  cam.position.set(0, .35, 9.4); cam.lookAt(0, .05, 0);

  // load head
  const gltf = await new Promise((ok, bad) => new GLTFLoader().parse(glbBuffer, '', ok, bad));

  const mover = new THREE.Group(); const body = new THREE.Group(); const head = new THREE.Group();
  scene.add(mover); mover.add(body); body.add(head); head.add(gltf.scene);
  let skin = null, knitMat = null;
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    if (o.material.map) o.material.map.anisotropy = 8;
    if (o.name.startsWith('Face')) { skin = o.material; }
    else if (o.material.sheen !== undefined && o.material.name.startsWith('Knit')) {
      knitMat = o.material;
      const m = o.material; m.envMapIntensity = .18; m.sheen = .2; m.sheenColor?.setRGB(.3, .3, .3); m.color.setRGB(.32, .32, .32);
      if (m.normalScale) m.normalScale.setScalar(1.3);
    }
  });
  skin.color.setRGB(0.29, 0.078, 0.024); skin.roughness = .45; skin.clearcoat = .18; skin.clearcoatRoughness = .4; skin.envMapIntensity = .7;
  if (skin.normalScale) skin.normalScale.setScalar(.6);
  const eyes = [new Eye(-1, skin), new Eye(1, skin)]; eyes.forEach((e) => head.add(e.g));
  // talking: a knit bulge over the hidden mouth that puffs with the voice
  const puffGeo = new THREE.SphereGeometry(.2, 40, 24);
  { const uv = puffGeo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 4.5, uv.getY(i) * 2.6); }
  const mouthPuff = new THREE.Mesh(puffGeo, knitMat || skin); mouthPuff.scale.set(1, .62, .4);
  const PUFF_Z = .9; mouthPuff.position.set(0, -.43, PUFF_Z); head.add(mouthPuff);

  // sunglasses
  const shades = new THREE.Group();
  {
    const mat = new THREE.MeshPhysicalMaterial({ color: 0x050505, roughness: .08, metalness: .2, clearcoat: 1, clearcoatRoughness: .05 });
    for (const s of [-1, 1]) {
      const sh = new THREE.Shape(); const w = .17, h = .1, r = .05;
      sh.moveTo(-w + r, h); sh.lineTo(w - r, h); sh.quadraticCurveTo(w, h, w, h - r); sh.lineTo(w - .02, -h + r);
      sh.quadraticCurveTo(w - .03, -h, w - .03 - r, -h); sh.lineTo(-w + .05 + r, -h); sh.quadraticCurveTo(-w + .03, -h, -w + .02, -h + r);
      sh.lineTo(-w, h - r); sh.quadraticCurveTo(-w, h, -w + r, h);
      const geo = new THREE.ExtrudeGeometry(sh, { depth: .02, bevelEnabled: true, bevelThickness: .012, bevelSize: .012, bevelSegments: 4 });
      const lens = new THREE.Mesh(geo, mat); lens.position.set(s * .27, -.03, 0); lens.rotation.y = s * .18; if (s < 0) lens.scale.x = -1;
      shades.add(lens);
    }
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(.16, .035, .03), mat); bridge.position.set(0, .04, -.01); shades.add(bridge);
    for (const s of [-1, 1]) { const arm = new THREE.Mesh(new THREE.BoxGeometry(.03, .03, .5), mat); arm.position.set(s * .45, .04, -.25); arm.rotation.y = s * -.35; shades.add(arm); }
    shades.position.set(0, -.06, 1.24); shades.scale.set(1.3, 1.45, 1); head.add(shades);
  }
  // symbol sprite
  const sym = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false })); sym.position.set(.95, .85, .4); sym.scale.setScalar(0); body.add(sym);
  // jetpack
  const jet = makeJetpack(); body.add(jet.g);
  // ground shadow
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 2.6), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }));
  shadow.rotation.x = -PI / 2; shadow.position.y = -1.42; shadow.visible = false; scene.add(shadow);
  const flames = new Particles(scene, flameTex, THREE.NormalBlending, 260);
  const smoke = new Particles(scene, smokeTex, THREE.NormalBlending, 220);

  // ------------------------------------------------ state
  const st = {
    expr: 'sleepy', floating: true, jetpack: false, autoBlink: true,
    eyeL: { ...EXPRESSIONS.sleepy.L }, eyeR: { ...EXPRESSIONS.sleepy.R },
    shades: 0, symK: 0, symName: null, headTilt: 0, thrust: 0, flight: null, blinkT: 0, nextBlink: 2.5, squash: 0, popT: 0,
    // desktop-pet controls
    gaze: { x: 0, y: 0 }, gazeCur: { x: 0, y: 0 }, lean: { z: 0, y: 0, x: 0 }, extThrust: null, trick: null, offY: 0,
  };
  const listeners = new Set(); const tickers = new Set();
  const notify = () => listeners.forEach((f) => f(api.state()));

  function setExpression(name) {
    if (!EXPRESSIONS[name]) return;
    st.expr = name; st.popT = 0; notify();
  }

  // ------------------------------------------------ flight
  function takeoff() {
    if (st.flight) return;
    st.jetpack = true; st.flight = { t: 0, prevExpr: st.expr }; setExpression('angry'); notify();
  }

  const clock = new THREE.Clock();
  const tmpV = new THREE.Vector3(), tmpD = new THREE.Vector3();
  let t = 0;
  let lastDraw = 0;
  function frame(now) {
    if (st.minFrameMs && now - lastDraw < st.minFrameMs) { requestAnimationFrame(frame); return; }
    lastDraw = now;
    const dt = Math.min(clock.getDelta(), st.dtCap || 1 / 20); t += dt;
    const ex = EXPRESSIONS[st.expr];
    // ---- eyes lerp
    const k = 1 - Math.exp(-dt * 12);
    for (const [cur, tgt] of [[st.eyeL, ex.L], [st.eyeR, ex.R]]) for (const kk of EYE_KEYS) cur[kk] = lerp(cur[kk], tgt[kk], k);
    st.shades = lerp(st.shades, ex.shades ? 1 : 0, 1 - Math.exp(-dt * 9));
    // blink
    const closedExpr = ex.L.up >= .49 && ex.L.low >= .49;
    st.nextBlink -= dt;
    if (st.autoBlink && st.nextBlink <= 0 && !closedExpr && !st.shades) { st.blinkT = .001; st.nextBlink = rand(2.2, 5.2); }
    let blink = 0;
    if (st.blinkT > 0) { st.blinkT += dt; const b = st.blinkT / .22; blink = b < .45 ? b / .45 : Math.max(0, 1 - (b - .45) / .55); if (b >= 1) st.blinkT = 0; }
    st.gazeCur.x = lerp(st.gazeCur.x, st.gaze.x, 1 - Math.exp(-dt * 10)); st.gazeCur.y = lerp(st.gazeCur.y, st.gaze.y, 1 - Math.exp(-dt * 10));
    const gzk = (ex.sleep || closedExpr) ? 0 : 1;
    const gL = { ...st.eyeL, lx: clamp(st.eyeL.lx + st.gazeCur.x * gzk, -.9, .9), ly: clamp(st.eyeL.ly + st.gazeCur.y * gzk, -.7, .8) };
    const gR = { ...st.eyeR, lx: clamp(st.eyeR.lx + st.gazeCur.x * gzk, -.9, .9), ly: clamp(st.eyeR.ly + st.gazeCur.y * gzk, -.7, .8) };
    eyes[0].apply(gL, blink); eyes[1].apply(gR, blink);
    shades.visible = st.shades > .02; shades.position.y = -.06 + (1 - st.shades) * .9; shades.scale.set(1.3 * (.6 + .4 * st.shades), 1.45 * (.6 + .4 * st.shades), 1);
    shades.children.forEach((c) => { c.material.transparent = st.shades < 1; c.material.opacity = st.shades; });
    // symbol
    const want = ex.sym || null;
    if (want !== st.symName) { st.symK = lerp(st.symK, 0, 1 - Math.exp(-dt * 18)); if (st.symK < .02) { st.symName = want; if (want) sym.material.map = SYMBOLS[want], sym.material.needsUpdate = true; } }
    else if (want) st.symK = lerp(st.symK, 1, 1 - Math.exp(-dt * 10));
    st.popT += dt;
    const wob = st.symName === 'zzz' ? Math.sin(t * 1.5) * .06 : Math.sin(st.popT * 14) * Math.exp(-st.popT * 4) * .25;
    sym.scale.setScalar(.48 * st.symK * (1 + wob)); sym.position.y = .85 + (st.symName === 'zzz' ? (t * .25) % .3 : 0);
    sym.material.rotation = st.symName === 'zzz' ? 0 : Math.sin(t * 2) * .08;
    sym.visible = st.symK > .01;

    // ---- body motion: float / bounce / flight
    let y = 0, x = 0, rz = (ex.tilt || 0), ry = 0, sq = 0;
    const sleep = ex.sleep ? 1 : 0;
    if (st.floating && !st.flight) {
      const ph = t * (sleep ? 1.3 : 2.3);
      y = .16 + .1 * Math.sin(ph);
      sq = -.025 * Math.cos(ph) * (sleep ? .5 : 1);
    } else if (!st.flight) {
      // resting on the ground, gentle breathing
      sq = .012 * Math.sin(t * 1.8);
    }
    if (st.jetpack && !st.flight) st.thrust = lerp(st.thrust, st.floating ? .45 : 0, 1 - Math.exp(-dt * 6));
    if (!st.jetpack && !st.flight) st.thrust = lerp(st.thrust, 0, 1 - Math.exp(-dt * 8));

    if (st.flight) {
      const f = st.flight; f.t += dt; const T = f.t;
      if (T < .7) {               // anticipation: crouch
        const a = ease(T / .7); y = lerp(st.floating ? .16 : 0, -.05, a); sq = .09 * a; st.thrust = lerp(st.thrust, .25, .1);
      } else if (T < 1.7) {       // ignite and lift
        const a = (T - .7) / 1; y = -.05 + ease(a) * .55; sq = -.06 * Math.sin(a * PI); st.thrust = 1;
        x = Math.sin(T * 40) * .01 * (1 - a);
        if (T - dt < .7) for (let i = 0; i < 26; i++) smoke.emit(tmpV.set(rand(-1.2, 1.2), -1.35, rand(-.6, .6)), tmpD.set(rand(-2, 2), rand(.1, .6), rand(-.5, .5)), rand(1.2, 2.0), .3, .9, 0xe0e0e0, .5);
      } else if (T < 4.2) {       // lean and blast off up-right
        const a = (T - 1.7) / 2.5, e2 = a * a;
        y = .5 + e2 * 5.5; x = e2 * 12; rz = -.75 * ease(Math.min(1, a * 2.2)); ry = .55 * ease(Math.min(1, a * 2)); st.thrust = 1.3;
      } else if (T < 4.9) {       // off screen
        y = 30; st.thrust = 0;
      } else if (T < 7.4) {       // drop back in from above, braking
        const a = ease((T - 4.9) / 2.5); y = lerp(6, st.floating ? .16 : 0, a); x = 0; st.thrust = .8 - .4 * a;
        if (f.landExpr !== 1) { f.landExpr = 1; setExpression('surprised'); }
      } else {
        st.flight = null; setExpression(f.prevExpr === 'angry' ? 'sleepy' : f.prevExpr); y = st.floating ? .16 : 0;
      }
      f.x = x; f.y = y;
    }
    let rx = 0, extraRy = 0, extraRz = 0;
    st.talkS = lerp(st.talkS || 0, st.talk || 0, 1 - Math.exp(-dt * 25));
    sq += st.talkS * .03; rx += st.talkS * .05;
    mouthPuff.position.z = PUFF_Z + st.talkS * .075; mouthPuff.scale.x = 1 + st.talkS * .12;
    if (!st.flight) { rz += st.lean.z; ry += st.lean.y; rx += st.lean.x; if (st.extThrust !== null) st.thrust = lerp(st.thrust, st.extThrust, 1 - Math.exp(-dt * 8)); }
    if (st.trick && !st.flight) {
      const tr = st.trick; tr.t += dt; const a = clamp(tr.t / tr.dur, 0, 1);
      if (tr.name === 'spin') extraRy = ease(a) * PI * 2;
      else if (tr.name === 'flip') { extraRz = ease(a) * PI * 2 * tr.dir; y += Math.sin(a * PI) * .5; }
      else if (tr.name === 'backflip') { rx -= ease(a) * PI * 2; y += Math.sin(a * PI) * .6; }
      else if (tr.name === 'hop') { const hh = Math.abs(Math.sin(a * PI * 2)); y += hh * .45; sq += (hh < .15 ? .08 : -.05) * (1 - a); }
      else if (tr.name === 'nod') rx += Math.sin(a * PI * 4) * .25 * (1 - a);
      else if (tr.name === 'shake') extraRy += Math.sin(a * PI * 6) * .45 * (1 - a);
      else if (tr.name === 'dizzy') { extraRz += Math.sin(tr.t * 9) * .18 * (1 - a); x += Math.sin(tr.t * 9) * .12 * (1 - a); }
      else if (tr.name === 'wiggle') { extraRz += Math.sin(tr.t * 22) * .12 * (1 - a); }
      else if (tr.name === 'dance') {
        const b = tr.t * PI * 3.2;                       // ~1.6 beats per second
        y += Math.abs(Math.sin(b)) * .28; x += Math.sin(b / 2) * .35;
        extraRz += Math.sin(b / 2) * .32; extraRy += Math.sin(b / 4) * .5; rx += Math.cos(b) * .08;
        sq += (Math.abs(Math.sin(b)) < .2 ? .06 : -.02);
      }
      if (a >= 1) { const done = tr.done; st.trick = null; done?.(); }
    }
    mover.position.set(x, y + st.offY, 0);
    body.rotation.z = lerp(body.rotation.z, rz, st.flight ? 1 : 1 - Math.exp(-dt * 6)) ;
    body.rotation.y = lerp(body.rotation.y, ry, st.flight ? 1 : 1 - Math.exp(-dt * 6));
    body.rotation.x = lerp(body.rotation.x, 0, 1 - Math.exp(-dt * 6));
    head.rotation.set(rx, extraRy, extraRz);
    st.squash = lerp(st.squash, sq, 1 - Math.exp(-dt * 14));
    body.scale.set(1 + st.squash, 1 - st.squash, 1 + st.squash);
    // jetpack visibility (slides in)
    jet.g.visible = st.jetpack || !!st.flight;
    jet.g.scale.setScalar(jet.g.visible ? lerp(jet.g.scale.x || .01, 1, 1 - Math.exp(-dt * 10)) : .01);
    // flames & smoke
    if (jet.g.visible && st.thrust > .02 && mover.position.y < 20 && !st.paused) {
      for (const { n, glow } of jet.nozzles) {
        n.getWorldPosition(tmpV); tmpD.set(0, -1, 0).applyQuaternion(n.getWorldQuaternion(new THREE.Quaternion()));
        glow.material.opacity = Math.min(1, st.thrust) * (.75 + .25 * Math.random());
        const cone = glow.userData.cone; const fl = .85 + .3 * Math.random();
        cone.visible = true; cone.scale.set(.9 + .25 * st.thrust, (.25 + .75 * st.thrust) * fl, .9 + .25 * st.thrust);
        const rate = Math.round(3 + st.thrust * 5);
        for (let i = 0; i < rate; i++) {
          const v = tmpD.clone().multiplyScalar(rand(3, 5) * st.thrust).add(new THREE.Vector3(rand(-.25, .25), rand(-.2, .2), rand(-.25, .25)));
          flames.emit(tmpV.clone().addScaledVector(tmpD, rand(0, .08)), v, rand(.12, .24), .26 * (.6 + st.thrust * .5), .05, i % 3 ? 0xffb347 : 0xfff1c0);
        }
        if (Math.random() < .2 + st.thrust * .35) smoke.emit(tmpV.clone().addScaledVector(tmpD, .5 * st.thrust), tmpD.clone().multiplyScalar(rand(.6, 1.4) * st.thrust).add(new THREE.Vector3(rand(-.3, .3), rand(0, .3), rand(-.3, .3))), rand(.9, 1.6), .18, .55 + .35 * st.thrust, 0xd6d6d6, .4);
      }
    } else jet.nozzles.forEach(({ glow }) => { glow.material.opacity = 0; glow.userData.cone.visible = false; });
    flames.update(dt); smoke.update(dt);
    // shadow
    const h = Math.max(0, mover.position.y);
    shadow.material.opacity = clamp(1 - h / 3, 0, 1) * .75; shadow.scale.setScalar(clamp(.78 - h * .2, .3, .85));
    shadow.position.x = mover.position.x * .3;

    renderer.render(scene, cam);
    if (ctx2d) {
      const c = renderer.domElement;
      if (view2d.width !== c.width || view2d.height !== c.height) { view2d.width = c.width; view2d.height = c.height; }
      ctx2d.clearRect(0, 0, view2d.width, view2d.height); ctx2d.drawImage(c, 0, 0);
    }
    if (st.probe) { // is anything actually drawn around the head?
      const pr = st.probe; st.probe = null;
      try {
        const gl = renderer.getContext(), v = new THREE.Vector3(); head.getWorldPosition(v); v.project(cam);
        const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, n = 24;
        const px = clamp(Math.round((v.x + 1) / 2 * W) - n / 2, 0, W - n), py = clamp(Math.round((v.y + 1) / 2 * H) - n / 2, 0, H - n);
        let buf;
        if (ctx2d) buf = ctx2d.getImageData(px, H - py - n, n, n).data; // 2D canvas is top-down
        else { buf = new Uint8Array(n * n * 4); gl.readPixels(px, py, n, n, gl.RGBA, gl.UNSIGNED_BYTE, buf); }
        let any = false; for (let i = 3; i < buf.length; i += 4) if (buf[i] > 0) { any = true; break; }
        pr(any);
      } catch { pr(true); }
    }
    for (const f of tickers) f(dt, t);
    requestAnimationFrame(frame);
  }

  function size() {
    const w = stage.clientWidth, h = stage.clientHeight; renderer.setSize(w, h, false);
    cam.aspect = w / h; cam.fov = 25; cam.updateProjectionMatrix();
  }
  new ResizeObserver(size).observe(stage); size();
  requestAnimationFrame(frame);

  const api = {
    setExpression, takeoff,
    blink() { st.blinkT = .001; },
    setFloating(v) { st.floating = !!v; notify(); },
    setJetpack(v) { st.jetpack = !!v; notify(); },
    setAutoBlink(v) { st.autoBlink = !!v; notify(); },
    state: () => ({ expression: st.expr, floating: st.floating, jetpack: st.jetpack, autoBlink: st.autoBlink, flying: !!st.flight }),
    onChange(f) { listeners.add(f); return () => listeners.delete(f); },
    view(name) {
      const D = 7.6, el = .07, ang = { front: 0, q34: -.5, side: -PI / 2, back: PI }[name] ?? 0;
      return { D, el, ang };
    },
    camera: cam, renderer,
    // desktop-pet extras
    setTalk(v) { st.talk = clamp(v, 0, 1); },             // 0..1 voice loudness
    setGaze(x, y) { st.gaze.x = x; st.gaze.y = y; },
    setLean(z = 0, y = 0, x = 0) { st.lean.z = z; st.lean.y = y; st.lean.x = x; },
    setThrust(v) { st.extThrust = v; },          // null = automatic
    setOffsetY(v) { st.offY = v; },
    setDtCap(v) { st.dtCap = v; },
    probeVisible() { return new Promise((ok) => { st.probe = ok; }); },
    setMaxFps(n) { st.minFrameMs = n ? 1000 / n - 2 : 0; },
    trick(name, dur = 1, opts = {}) { if (st.flight) return Promise.resolve(); st.trick?.done?.(); return new Promise((ok) => { st.trick = { name, dur, t: 0, dir: opts.dir || 1, done: ok }; }); },
    // the window moved by (dx, dy) screen px: leave particles behind in "screen space"
    scrollWorld(dx, dy) {
      const k = (2 * cam.position.z * Math.tan((cam.fov * PI / 180) / 2)) / Math.max(1, stage.clientHeight);
      const v = new THREE.Vector3(-dx * k, dy * k, 0); flames.shift(v); smoke.shift(v);
    },
    busy: () => !!(st.trick || st.flight),
    onTick(f) { tickers.add(f); return () => tickers.delete(f); },
    // hit-test: is a screen-space point (CSS px inside the canvas) on the mascot?
    hit(px, py) {
      const r = renderer.domElement.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2((px - r.left) / r.width * 2 - 1, -(py - r.top) / r.height * 2 + 1), cam);
      return ray.intersectObject(mover, true).some((h) => h.object.visible && h.object.type === 'Mesh');
    },
    // project the head centre to CSS px in the canvas (for gaze maths)
    headScreen() { const v = new THREE.Vector3(); head.getWorldPosition(v); v.project(cam); const r = renderer.domElement.getBoundingClientRect(); return { x: (v.x + 1) / 2 * r.width, y: (1 - v.y) / 2 * r.height }; },
  };
  const ray = new THREE.Raycaster();
  // poll flight end for listeners
  setInterval(() => { if (!st.flight && api._wasFlying) { api._wasFlying = false; notify(); } if (st.flight) api._wasFlying = true; }, 250);
  return api;
}

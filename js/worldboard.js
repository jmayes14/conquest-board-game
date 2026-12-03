// The 3D world board: a game board on a table, with a living ocean, raised
// countries, stacks of army tokens, city lights and a capture effect.
import * as THREE from "three";
import { MapControls } from "three/addons/controls/MapControls.js";
import { active } from "./events.js";

const WHITE = new THREE.Color(1, 1, 1), GRAY = new THREE.Color(0.25, 0.27, 0.3);
const BASE_H = 0.3;
const heightFor = n => BASE_H + 0.09 * Math.sqrt(n || 0);
// the playing area (ocean) on the board
const OX0 = -66, OX1 = 66, OZ0 = -35, OZ1 = 29, OW = OX1 - OX0, OD = OZ1 - OZ0;
const MAX_CHIPS = 16;
const chipsFor = n => n <= 10 ? n : Math.min(MAX_CHIPS, 10 + Math.ceil(Math.log2(n / 10) * 3));

// shared shader code: gives fragment shaders the world x/z position
const VXZ_DECL = "varying vec2 vXZ;\n";
function addWorldXZ(shader) {
  shader.vertexShader = VXZ_DECL + shader.vertexShader.replace("#include <begin_vertex>",
    "#include <begin_vertex>\nvXZ = (modelMatrix * vec4(transformed, 1.0)).xz;");
  shader.fragmentShader = VXZ_DECL + shader.fragmentShader;
}

function skyScene() {
  const sky = new THREE.Scene();
  const m = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: {},
    vertexShader: "varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
    fragmentShader: `varying vec3 vDir;
      void main(){
        float h = vDir.y;
        vec3 zenith = vec3(0.18, 0.38, 0.72), horizon = vec3(0.85, 0.9, 0.95), ground = vec3(0.08, 0.09, 0.1);
        vec3 c = h > 0.0 ? mix(horizon, zenith, pow(h, 0.6)) : mix(horizon, ground, pow(-h, 0.4));
        vec3 sunDir = normalize(vec3(-0.6, 0.55, -0.45));
        c += vec3(1.0, 0.9, 0.7) * pow(max(dot(vDir, sunDir), 0.0), 300.0) * 6.0;
        gl_FragColor = vec4(c, 1.0);
      }` });
  sky.add(new THREE.Mesh(new THREE.SphereGeometry(50, 48, 24), m));
  return sky;
}
const loader = new THREE.TextureLoader();
function dataTexture(url, { color = false, repeat = null } = {}) {
  const t = loader.load(url);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  else t.flipY = false; // board textures: first row = north edge of the board
  t.anisotropy = 8;
  return t;
}
// texture coordinates on the board from world position (so terrain lines up with the map)
function boardUV(g) {
  const p = g.attributes.position, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) { uv[i * 2] = (p.getX(i) - OX0) / OW; uv[i * 2 + 1] = (p.getZ(i) - OZ0) / OD; }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return g;
}

function glowTexture() {
  const c = document.createElement("canvas"); c.width = c.height = 64;
  const x = c.getContext("2d"), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.25, "rgba(255,255,255,0.55)"); g.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export class WorldBoard {
  constructor(el, map) {
    this.el = el; this.map = map;
    this.onClick = null; this.onHover = null;
    this.hl = { selected: null, targets: new Set(), sources: new Set() };
    this.flashes = new Map();
    this.inks = new Map();
    this.glow = glowTexture();

    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true });
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.0;
    el.appendChild(r.domElement);

    const scene = this.scene = new THREE.Scene();
    scene.background = new THREE.Color(0x07090c);
    scene.fog = new THREE.Fog(0x07090c, 150, 300);
    // a bright sky for the water (and the shiny pieces) to reflect
    const pmrem = new THREE.PMREMGenerator(r);
    scene.environment = pmrem.fromScene(skyScene(), 0.02).texture;

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 800);
    const ctl = this.controls = new MapControls(this.camera, r.domElement);
    ctl.enableDamping = true; ctl.dampingFactor = 0.09;
    ctl.minDistance = 8; ctl.maxDistance = 260; ctl.maxPolarAngle = 1.15; ctl.zoomToCursor = true;

    scene.add(new THREE.HemisphereLight(0xcfe3ff, 0x20262e, 0.45));
    // a lower, warm sun: longer shadows make the countries stand up off the sea
    const sun = new THREE.DirectionalLight(0xffe6c4, 2.6);
    sun.position.set(-40, 42, -30); sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    Object.assign(sun.shadow.camera, { left: -80, right: 80, top: 50, bottom: -50, near: 10, far: 240 });
    sun.shadow.bias = -0.0004;
    scene.add(sun);

    this.reliefN = dataTexture("data/relief-normal.jpg");
    this.reliefD = dataTexture("data/relief-detail.jpg");
    this.buildTable(); this.buildOcean(); this.buildOtherLands(); this.buildCountries();
    this.buildSeaLinks(); this.buildRings(); this.buildTokens(); this.buildCityLights(); this.buildLabels(); this.buildSparks();

    this.ray = new THREE.Raycaster(); this.ptr = new THREE.Vector2();
    const dom = r.domElement;
    dom.addEventListener("pointermove", e => {
      const t = this.pick(e);
      if (t !== this.hover) {
        this.hover = t; dom.style.cursor = t == null ? "" : "pointer";
        this.hoverLine.geometry.dispose();
        this.hoverLine.geometry = t == null ? new THREE.BufferGeometry() : this.outlineOf(this.map.territories[t].polys);
        this.hoverLine.visible = t != null;
      }
      this.onHover && this.onHover(t, e);
    });
    dom.addEventListener("pointerleave", () => { this.hover = null; this.onHover && this.onHover(null); });
    dom.addEventListener("pointerdown", e => { this.down = [e.clientX, e.clientY]; this.fly = null; });
    dom.addEventListener("wheel", () => { this.fly = null; }, { passive: true });
    dom.addEventListener("pointerup", e => {
      if (!this.down) return;
      const moved = Math.hypot(e.clientX - this.down[0], e.clientY - this.down[1]);
      this.down = null;
      if (moved < 6 && this.onClick) this.onClick(this.pick(e), e);
    });

    this.resize(); addEventListener("resize", () => this.resize());
    this.clock = new THREE.Clock(); this.last = 0;
    r.setAnimationLoop(() => this.frame());
  }

  /* ---------- the table and the board's frame ---------- */
  buildTable() {
    // dark wood, drawn once on a canvas
    const c = document.createElement("canvas"); c.width = c.height = 1024;
    const x = c.getContext("2d");
    x.fillStyle = "#24170f"; x.fillRect(0, 0, 1024, 1024);
    for (let i = 0; i < 260; i++) {
      const y0 = Math.random() * 1024, amp = 4 + Math.random() * 10, f = 0.002 + Math.random() * 0.004;
      x.strokeStyle = Math.random() < 0.5 ? `rgba(0,0,0,${0.08 + Math.random() * 0.15})` : `rgba(120,80,45,${0.05 + Math.random() * 0.08})`;
      x.lineWidth = 0.5 + Math.random() * 2.5; x.beginPath();
      for (let px = 0; px <= 1024; px += 8) x.lineTo(px, y0 + Math.sin(px * f * Math.PI * 2 + i) * amp);
      x.stroke();
    }
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(5, 5); tex.anisotropy = 8;
    const table = new THREE.Mesh(new THREE.PlaneGeometry(700, 700), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.75, envMapIntensity: 0.3 }));
    table.rotation.x = -Math.PI / 2; table.position.y = -1.4; table.receiveShadow = true;
    this.scene.add(table);

    const R = 2.8, H = 1.5, y = -0.75 + H / 2 + 0.1; // rail thickness, height
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x14110e, roughness: 0.35, metalness: 0.2, envMapIntensity: 0.8 });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xc9a14a, roughness: 0.28, metalness: 0.95 });
    const box = (w, h, d, px, py, pz, m) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(px, py, pz); b.castShadow = b.receiveShadow = true; this.scene.add(b); };
    box(OW + 2 * R, 1.0, OD + 2 * R, 0, -0.95, (OZ0 + OZ1) / 2, frameMat); // board base (top sits below the waves)
    box(OW + 2 * R, H, R, 0, y, OZ0 - R / 2, frameMat);
    box(OW + 2 * R, H, R, 0, y, OZ1 + R / 2, frameMat);
    box(R, H, OD, OX0 - R / 2, y, (OZ0 + OZ1) / 2, frameMat);
    box(R, H, OD, OX1 + R / 2, y, (OZ0 + OZ1) / 2, frameMat);
    const ty = y + H / 2 + 0.02, tw = 0.22; // thin gold trim on the inner edge
    box(OW + tw * 2, 0.06, tw, 0, ty, OZ0 - tw / 2, goldMat);
    box(OW + tw * 2, 0.06, tw, 0, ty, OZ1 + tw / 2, goldMat);
    box(tw, 0.06, OD, OX0 - tw / 2, ty, (OZ0 + OZ1) / 2, goldMat);
    box(tw, 0.06, OD, OX1 + tw / 2, ty, (OZ0 + OZ1) / 2, goldMat);
  }

  /* ---------- ocean: shallow water and foam near every coast ---------- */
  coastTexture() {
    const W = 1024, H = 512, c = document.createElement("canvas"); c.width = W; c.height = H;
    const x = c.getContext("2d");
    x.fillStyle = "#000"; x.fillRect(0, 0, W, H); x.fillStyle = "#fff";
    const tx = v => (v - OX0) / OW * W, tz = v => (v - OZ0) / OD * H;
    const draw = polys => polys.forEach(poly => { x.beginPath(); poly.forEach(ring => ring.forEach(([a, b], i) => i ? x.lineTo(tx(a), tz(b)) : x.moveTo(tx(a), tz(b)))); x.fill("evenodd"); });
    this.map.territories.forEach(T => draw(T.polys));
    this.map.other.forEach(o => draw(o.polys));
    const land = x.getImageData(0, 0, W, H).data, base = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) base[i] = land[i * 4] / 255;
    const blur = (src, r) => { // three box-blur passes ≈ a soft gaussian
      let a = Float32Array.from(src), b = new Float32Array(W * H);
      for (let pass = 0; pass < 3; pass++) {
        for (let yy = 0; yy < H; yy++) { let s = 0; for (let xx = -r; xx < W + r; xx++) { s += a[yy * W + Math.min(W - 1, Math.max(0, xx + r))] - a[yy * W + Math.min(W - 1, Math.max(0, xx - r - 1))]; if (xx >= 0 && xx < W) b[yy * W + xx] = s / (2 * r + 1); } }
        for (let xx = 0; xx < W; xx++) { let s = 0; for (let yy = -r; yy < H + r; yy++) { s += b[Math.min(H - 1, Math.max(0, yy + r)) * W + xx] - b[Math.min(H - 1, Math.max(0, yy - r - 1)) * W + xx]; if (yy >= 0 && yy < H) a[yy * W + xx] = s / (2 * r + 1); } }
      }
      return a;
    };
    const wide = blur(base, 5), near = blur(base, 1), shelf = blur(base, 16);
    const out = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) { out[i * 4] = Math.min(255, wide[i] * 255 * 1.6); out[i * 4 + 1] = near[i] * 255; out[i * 4 + 2] = Math.min(255, shelf[i] * 255 * 2.2); out[i * 4 + 3] = 255; }
    const tex = new THREE.DataTexture(out, W, H); tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
    return tex;
  }

  buildOcean() {
    const g = new THREE.PlaneGeometry(OW, OD, 1, 1); g.rotateX(-Math.PI / 2); g.translate(0, 0, (OZ0 + OZ1) / 2);
    const normals = dataTexture("data/waternormals.jpg", { repeat: [26, 13] });
    const m = new THREE.MeshPhysicalMaterial({ color: 0x041c33, roughness: 0.07, metalness: 0.0, normalMap: normals, normalScale: new THREE.Vector2(0.28, 0.28),
      envMapIntensity: 1.0, clearcoat: 0.3, clearcoatRoughness: 0.15 });
    this.oceanU = { uCoast: { value: this.coastTexture() }, uTime: { value: 0 } };
    m.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, this.oceanU);
      addWorldXZ(shader);
      shader.fragmentShader = "uniform sampler2D uCoast; uniform float uTime;\n" + shader.fragmentShader
        .replace("#include <color_fragment>", `#include <color_fragment>
          vec2 cuv = vec2((vXZ.x - (${OX0.toFixed(1)})) / ${OW.toFixed(1)}, (vXZ.y - (${OZ0.toFixed(1)})) / ${OD.toFixed(1)});
          vec4 co = texture2D(uCoast, cuv);
          float wide = co.r, nearC = co.g, shelf = co.b;
          // open ocean deep navy -> continental shelf blue -> turquoise shallows
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.02, 0.10, 0.19), smoothstep(0.0, 0.7, shelf) * 0.8);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03, 0.24, 0.28), smoothstep(0.25, 0.95, wide) * 0.55);
          float bands = smoothstep(0.1, 0.4, wide) * (1.0 - smoothstep(0.5, 0.8, wide)) * pow(0.5 + 0.5 * sin(wide * 30.0 - uTime * 1.2), 10.0);
          float edge = smoothstep(0.25, 0.55, nearC);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.88, 0.96, 1.0), clamp(bands * 0.04 + edge * 0.3, 0.0, 1.0));`)
        // two layers of ripples drifting in different directions
        .replace("vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;",
          `vec3 mapN = normalize((texture2D(normalMap, vNormalMapUv + vec2(uTime * 0.006, uTime * 0.004)).xyz * 2.0 - 1.0)
                     + (texture2D(normalMap, vNormalMapUv * 1.9 + vec2(-uTime * 0.004, uTime * 0.007)).xyz * 2.0 - 1.0));`);
    };
    const water = new THREE.Mesh(g, m); water.receiveShadow = true; water.position.y = 0.02;
    this.scene.add(water);
    const pos = [];
    for (let x = -60; x <= 60; x += 7.5) pos.push(x, 0.06, OZ0 + 1, x, 0.06, OZ1 - 1);
    for (let z = -30; z <= 24; z += 6) pos.push(OX0 + 1, 0.06, z, OX1 - 1, 0.06, z);
    const gg = new THREE.BufferGeometry(); gg.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    this.scene.add(new THREE.LineSegments(gg, new THREE.LineBasicMaterial({ color: 0x8cc8ee, transparent: true, opacity: 0.06 })));
  }

  shapesOf(polys) {
    // drop repeated points (they break the rounded edges)
    const clean = ring => { const out = ring.filter((p, i) => { const q = ring[(i + ring.length - 1) % ring.length]; return Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) > 1e-4; }); return out.length >= 3 ? out : ring; };
    polys = polys.map(p => p.map(clean));
    return polys.map(([outer, ...holes]) => {
      const s = new THREE.Shape(outer.map(([x, y]) => new THREE.Vector2(x, -y)));
      holes.forEach(h => s.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, -y)))));
      return s;
    });
  }
  outlineOf(polys) { // flat outline at the top of a country (y = 1, scaled with the country)
    const pos = [];
    polys.forEach(p => p.forEach(ring => ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length];
      pos.push(a[0], 1.002, a[1], b[0], 1.002, b[1]);
    })));
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    return g;
  }

  extrude(polys) {
    // rounded edges catch the light; if a tricky shape breaks the rounding, use plain edges
    let g = new THREE.ExtrudeGeometry(this.shapesOf(polys), { depth: 1, bevelEnabled: true, bevelThickness: 0.1, bevelSize: 0.035, bevelSegments: 2, curveSegments: 1 });
    if (g.attributes.position.array.some(Number.isNaN)) {
      g.dispose();
      g = new THREE.ExtrudeGeometry(this.shapesOf(polys), { depth: 1.1, bevelEnabled: false });
      g.rotateX(-Math.PI / 2); g.translate(0, -0.1, 0);
    } else { g.rotateX(-Math.PI / 2); g.translate(0, -0.1, 0); }
    return boardUV(g);
  }

  buildOtherLands() { // Greenland, Western Sahara, territories: shown but not part of the game
    const mat = new THREE.MeshStandardMaterial({ color: 0x6b7178, roughness: 0.9, normalMap: this.reliefN, normalScale: new THREE.Vector2(1.2, -1.2), envMapIntensity: 0.3 });
    this.map.other.forEach(o => {
      if (!o.polys.length) return;
      const m = new THREE.Mesh(this.extrude(o.polys), mat); m.scale.y = 0.2; m.receiveShadow = m.castShadow = true;
      this.scene.add(m);
    });
  }

  /* ---------- countries: real terrain + owner color, and the "ink" capture effect ---------- */
  buildCountries() {
    const lineMat = new THREE.LineBasicMaterial({ color: 0x0a0f16, transparent: true, opacity: 0.6 });
    const detail = { uDetail: { value: this.reliefD } };
    const countryShader = function (shader) {
      Object.assign(shader.uniforms, this.userData.ink, detail);
      addWorldXZ(shader);
      shader.fragmentShader = "uniform vec3 uInkFrom; uniform vec2 uInkOrigin; uniform float uInkR; uniform sampler2D uDetail;\n" + shader.fragmentShader
        .replace("#include <color_fragment>", `#include <color_fragment>
          // land detail from satellite images: deserts a bit lighter, forests a bit darker
          vec2 duv = vec2((vXZ.x - (${OX0.toFixed(1)})) / ${OW.toFixed(1)}, (vXZ.y - (${OZ0.toFixed(1)})) / ${OD.toFixed(1)});
          float det = texture2D(uDetail, duv).r;
          diffuseColor.rgb *= 0.86 + (det - 0.5) * 0.6;
          float dInk = distance(vXZ, uInkOrigin);
          float inkIn = 1.0 - smoothstep(uInkR - 0.35, uInkR, dInk);
          float inkRim = smoothstep(uInkR - 0.9, uInkR - 0.15, dInk) * inkIn;
          diffuseColor.rgb = mix(uInkFrom * (0.86 + (det - 0.5) * 0.6), diffuseColor.rgb, inkIn);`)
        .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
          totalEmissiveRadiance += diffuseColor.rgb * inkRim * 1.4;`);
    };
    this.countries = this.map.territories.map(T => {
      const g = this.extrude(T.polys);
      const top = new THREE.MeshStandardMaterial({ color: 0x888888, roughness: 0.78, normalMap: this.reliefN, normalScale: new THREE.Vector2(1.6, -1.6), envMapIntensity: 0.25 });
      top.userData.ink = { uInkFrom: { value: new THREE.Color() }, uInkOrigin: { value: new THREE.Vector2() }, uInkR: { value: 1e4 } };
      top.onBeforeCompile = countryShader;
      const side = new THREE.MeshStandardMaterial({ color: 0x555555, roughness: 0.85, envMapIntensity: 0.2 });
      const mesh = new THREE.Mesh(g, [top, side]);
      mesh.castShadow = mesh.receiveShadow = true; mesh.userData.t = T.id;
      mesh.scale.y = BASE_H;
      mesh.add(new THREE.LineSegments(this.outlineOf(T.polys), lineMat));
      this.scene.add(mesh);
      const verts = T.polys.flatMap(p => p[0]);
      return { mesh, top, side, verts, color: new THREE.Color(this.map.regionColor(T.region)), h: BASE_H, goal: BASE_H };
    });
    this.selLine = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffe066, depthTest: false }));
    this.selLine.renderOrder = 20; this.scene.add(this.selLine);
  }

  buildSeaLinks() {
    this.linkLines = [];
    this.linkMat = null; this.closedMat = new THREE.LineDashedMaterial({ color: 0xff4d4d, dashSize: 0.3, gapSize: 0.22, transparent: true, opacity: 0.9 });
    const mat = this.linkMat = new THREE.LineDashedMaterial({ color: 0xcfe9ff, dashSize: 0.35, gapSize: 0.28, transparent: true, opacity: 0.45 });
    this.map.seaLinks.forEach(([a, b, d]) => {
      if (d < 0.45) return;
      const A = this.map.territories[a], B = this.map.territories[b];
      const pa = new THREE.Vector3(A.label[0], 0.3, A.label[1]), pb = new THREE.Vector3(B.label[0], 0.3, B.label[1]);
      const arc = (p, q) => {
        const mid = p.clone().add(q).multiplyScalar(0.5); mid.y = 0.6 + p.distanceTo(q) * 0.12;
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(new THREE.QuadraticBezierCurve3(p, mid, q).getPoints(40)), mat);
        line.computeLineDistances(); this.scene.add(line);
        this.linkLines.push({ line, a, b });
      };
      if (Math.abs(pa.x - pb.x) < 60) return arc(pa, pb);
      const [w, e] = pa.x < pb.x ? [pa, pb] : [pb, pa], z = (pa.z + pb.z) / 2;
      arc(w, new THREE.Vector3(OX0 + 0.5, 0.3, z)); arc(e, new THREE.Vector3(OX1 - 0.5, 0.3, z));
    });
  }

  /* ---------- army tokens: a stack of game chips on every country ---------- */
  buildTokens() {
    const n = this.map.territories.length * MAX_CHIPS;
    const geo = new THREE.CylinderGeometry(1, 1, 1, 28);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.32, metalness: 0.25, envMapIntensity: 1.0 });
    this.chips = new THREE.InstancedMesh(geo, mat, n);
    this.chips.castShadow = true; this.chips.count = n; this.chips.frustumCulled = false;
    this.chips.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < n; i++) this.chips.setColorAt(i, WHITE);
    this.stacks = this.map.territories.map(T => ({ n: 0, show: 0, r: THREE.MathUtils.clamp(T.size * 0.07, 0.13, 0.32), drop: 0 }));
    this.scene.add(this.chips);
  }

  /* ---------- city lights ---------- */
  buildCityLights() {
    const pts = [];
    this.map.territories.forEach(T => pts.push({ t: T.id, x: (T.capitalXY || T.label)[0], z: (T.capitalXY || T.label)[1], cap: true }));
    (this.map.cities || []).forEach(([t, x, z]) => pts.push({ t, x, z, cap: false }));
    this.lightPts = pts;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(pts.length * 3), 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(new Float32Array(pts.length * 3), 3));
    const m = new THREE.PointsMaterial({ size: 0.9, map: this.glow, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    this.lights = new THREE.Points(g, m); this.lights.renderOrder = 6;
    this.scene.add(this.lights);
  }

  /* ---------- sparks for the capture effect ---------- */
  buildSparks() {
    const N = 900;
    this.spark = { N, next: 0, pos: new Float32Array(N * 3), vel: new Float32Array(N * 3), life: new Float32Array(N), col: new Float32Array(N * 3) };
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.spark.pos, 3));
    g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    const m = new THREE.PointsMaterial({ size: 0.45, map: this.glow, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    this.sparkPts = new THREE.Points(g, m); this.sparkPts.frustumCulled = false; this.sparkPts.renderOrder = 15;
    this.scene.add(this.sparkPts);
  }
  burst(x, y, z, color, count = 70) {
    const S = this.spark, c = new THREE.Color(color);
    for (let k = 0; k < count; k++) {
      const i = S.next; S.next = (S.next + 1) % S.N;
      const a = Math.random() * Math.PI * 2, sp = 1.5 + Math.random() * 3.5;
      S.pos.set([x, y, z], i * 3);
      S.vel.set([Math.cos(a) * sp, 3 + Math.random() * 5, Math.sin(a) * sp], i * 3);
      S.life[i] = 0.7 + Math.random() * 0.6;
      const w = Math.random() < 0.3 ? WHITE : c;
      S.col.set([w.r, w.g, w.b], i * 3);
    }
  }

  // Badges sit over each country. In crowded places (Europe, the Middle East, the Caribbean...)
  // they're pushed apart so none overlap, and a thin line points back to the country.
  // Spread out the badges in `set` so none overlap at the current zoom. Badges keep the same
  // size on screen, so how much map they cover depends on how far away the camera is.
  layoutBadges(set, camDist) {
    const T = this.map.territories, ids = [...set];
    const DX = 0.054 * camDist * 1.12, DZ = 0.022 * camDist * 1.35; // badge footprint on the map (+ a little gap)
    const P = ids.map(i => [...T[i].label]);
    for (let it = 0; it < 350; it++) {
      let moved = false;
      for (let a = 0; a < P.length; a++) for (let b = a + 1; b < P.length; b++) {
        const dx = P[b][0] - P[a][0], dz = P[b][1] - P[a][1];
        const ox = DX - Math.abs(dx), oz = DZ - Math.abs(dz);
        if (ox <= 0 || oz <= 0) continue;
        moved = true;
        // push apart along whichever direction needs the smaller move
        if (ox / DX < oz / DZ) { const p = ox / 2 * Math.sign(dx || (a % 2 ? 1 : -1)); P[a][0] -= p * 0.6; P[b][0] += p * 0.6; }
        else { const p = oz / 2 * Math.sign(dz || (b % 2 ? 1 : -1)); P[a][1] -= p * 0.6; P[b][1] += p * 0.6; }
      }
      const pull = moved ? 0.02 : 0.06; // gently pull each badge back toward its own country
      P.forEach((q, k) => { q[0] += (T[ids[k]].label[0] - q[0]) * pull; q[1] += (T[ids[k]].label[1] - q[1]) * pull; });
    }
    this.badgeGoal = T.map(t => [...t.label]);
    ids.forEach((id, k) => this.badgeGoal[id] = P[k]);
    this.layoutDist = camDist; this.layoutKey = this.focusSet;
  }

  buildLabels() {
    this.badgeGoal = this.map.territories.map(t => [...t.label]);
    this.badgeXZ = this.map.territories.map(t => [...t.label]);
    this.layoutDist = 0;
    this.labels = this.map.territories.map((T, i) => {
      const cv = document.createElement("canvas"); cv.width = 176; cv.height = 72;
      const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, sizeAttenuation: false }));
      sp.scale.set(0.054, 0.022, 1); sp.renderOrder = 10; sp.position.set(this.badgeXZ[i][0], 1, this.badgeXZ[i][1]); sp.visible = false;
      sp.userData.t = i;
      this.scene.add(sp);
      return { sp, cv, tex, n: null, color: null, moved: false };
    });
    // pointer lines from moved badges back to their country
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(this.labels.length * 6), 3));
    this.leaders = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthTest: false }));
    this.leaders.renderOrder = 9; this.leaders.frustumCulled = false;
    this.scene.add(this.leaders);
    // white outline for the country under the mouse
    this.hoverLine = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false }));
    this.hoverLine.renderOrder = 19; this.hoverLine.visible = false; this.scene.add(this.hoverLine);
  }
  drawLabel(L, n, color, flag) {
    const x = L.cv.getContext("2d");
    x.clearRect(0, 0, 176, 72);
    x.fillStyle = "rgba(8,14,24,0.92)"; x.strokeStyle = color; x.lineWidth = 7;
    x.beginPath(); x.roundRect(5, 6, 166, 60, 30); x.fill(); x.stroke();
    x.textBaseline = "middle";
    x.font = "42px 'Apple Color Emoji','Segoe UI Emoji','Noto Color Emoji',sans-serif"; x.textAlign = "center";
    x.fillText(flag, 54, 40);
    x.fillStyle = "#fff"; x.font = "800 38px Inter, system-ui, sans-serif"; x.textAlign = "center";
    x.fillText(n, 118, 39);
    L.tex.needsUpdate = true;
  }

  /* ---------- event effects ---------- */
  buildRings() { this.rings = []; }
  ring(t, color, size = 12) { // a wave rolling out across the sea from a country
    const [x, z] = this.map.territories[t].label;
    const m = new THREE.Mesh(new THREE.RingGeometry(0.85, 1, 64), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide }));
    m.rotation.x = -Math.PI / 2; m.position.set(x, 0.35, z); m.renderOrder = 7;
    this.scene.add(m);
    this.rings.push({ m, t0: performance.now(), size });
  }
  shake(t) { this.countries[t].shake = performance.now(); }
  eventFx(ev) {
    const color = { drought: "#c88b3a", tsunami: "#7fd6ff", earthquake: "#ff9a5a", hurricane: "#b8c7d9", pandemic: "#8be07a", volcano: "#ff5a2a",
      rebellion: "#ff5a5a", harvest: "#ffd966", borderWar: "#ff4040", oil: "#ffd966", protests: "#ff9a5a" }[ev.id] || "#ffffff";
    (ev.territories || []).forEach((t, i) => setTimeout(() => this.flash(t, color, 1600), i * 40));
    const c = ev.epicenter ?? (ev.territories || [])[0];
    if (c != null) {
      (ev.territories || []).length > 1 ? this.showCountries(ev.territories, 4) : this.focus(c);
      if (["tsunami", "earthquake", "volcano", "pandemic"].includes(ev.id)) {
        [0, 450, 900].forEach(d => setTimeout(() => this.ring(c, color, ev.id === "tsunami" ? 22 : 10), d));
      }
      if (["earthquake", "volcano", "borderWar"].includes(ev.id)) (ev.territories || [c]).forEach(t => this.shake(t));
    }
  }

  /* ---------- called by the game ---------- */
  update(S) {
    this.S = S;
    // lasting event effects: dusty drought regions, red closed sea routes
    this.tint = new Map();
    if (S) {
      active(S, "noBonus").forEach(e => this.map.regions[e.region].territories.forEach(t => this.tint.set(t, new THREE.Color("#b07a35"))));
      const closed = active(S, "seaClosed");
      this.linkLines.forEach(L => {
        const A = this.map.territories[L.a], B = this.map.territories[L.b];
        const shut = closed.some(e => e.t === L.a || e.t === L.b || (e.region != null && (e.region === A.region || e.region === B.region)));
        L.line.material = shut ? this.closedMat : this.linkMat;
      });
    }
    this.map.territories.forEach(T => {
      const C = this.countries[T.id], L = this.labels[T.id], K = this.stacks[T.id];
      const col = S ? S.players[S.owner[T.id]].color : this.map.regionColor(T.region);
      C.color.set(col);
      C.side.color.set(col).multiplyScalar(0.38);
      C.goal = S ? heightFor(S.armies[T.id]) : BASE_H;
      const n = S ? S.armies[T.id] : 0;
      const chips = chipsFor(n);
      if (chips > K.n) K.drop = 1;
      K.n = chips; K.color = col;
      if (S && (L.n !== n || L.color !== col)) { this.drawLabel(L, n, col, T.flag); L.n = n; L.color = col; }
    });
  }

  // a country changes hands: the new color spreads from the attacker's side, then sparks
  capture(t, from, oldColor) {
    const C = this.countries[t], A = this.map.territories[from].label;
    let o = C.verts[0], bd = Infinity;
    C.verts.forEach(v => { const d = (v[0] - A[0]) ** 2 + (v[1] - A[1]) ** 2; if (d < bd) { bd = d; o = v; } });
    let far = 0; C.verts.forEach(v => far = Math.max(far, Math.hypot(v[0] - o[0], v[1] - o[1])));
    C.top.userData.ink.uInkFrom.value.set(oldColor);
    C.top.userData.ink.uInkOrigin.value.set(o[0], o[1]);
    C.top.userData.ink.uInkR.value = 0;
    this.inks.set(t, { t0: performance.now(), far: far + 0.6, burst: false });
  }

  setHighlight(h) {
    this.hl = { selected: h.selected ?? null, targets: h.targets || new Set(), sources: h.sources || new Set() };
    const t = this.hl.selected;
    if (t == null) { this.selLine.visible = false; return; }
    this.selLine.geometry.dispose();
    this.selLine.geometry = this.outlineOf(this.map.territories[t].polys);
    this.selLine.visible = true;
  }

  flash(t, color, ms = 700) { this.flashes.set(t, { c: new THREE.Color(color), t0: performance.now(), ms }); }
  focus(t) { this.showCountries([t]); }

  // smoothly fly the camera to show a box of the map {x0, x1, z0, z1}
  flyTo(box, ms = 1100) {
    const a = this.el.clientWidth / this.el.clientHeight, tan = Math.tan(THREE.MathUtils.degToRad(19));
    const side = this.el.clientWidth > 900 ? 0.72 : 1; // side panels cover part of the screen on wide screens
    const w = box.x1 - box.x0, h = box.z1 - box.z0;
    const d = Math.max(w / (2 * tan * a * side), (h * 1.1) / (2 * tan), 12);
    const tgt = new THREE.Vector3((box.x0 + box.x1) / 2, 0, (box.z0 + box.z1) / 2);
    const pos = tgt.clone().add(new THREE.Vector3(0, d * 0.9, d * 0.44));
    this.fly = { p0: this.camera.position.clone(), t0: this.controls.target.clone(), p1: pos, t1: tgt, start: performance.now(), ms };
  }
  // fly to fit a few countries (e.g. an attacker and its target)
  showCountries(ts, pad = 5) {
    const L = ts.map(t => this.map.territories[t].label);
    const xs = L.map(l => l[0]), zs = L.map(l => l[1]);
    this.flyTo({ x0: Math.min(...xs) - pad, x1: Math.max(...xs) + pad, z0: Math.min(...zs) - pad, z1: Math.max(...zs) + pad });
  }
  showWorld() { this.flyTo({ x0: -64, x1: 64, z0: -32, z1: 26 }); }

  pick(e) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.ptr.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.ray.setFromCamera(this.ptr, this.camera);
    const badge = this.ray.intersectObjects(this.labels.filter(L => L.sp.visible).map(L => L.sp), false)[0];
    if (badge) return badge.object.userData.t; // badges are easier to hit than tiny countries
    const hit = this.ray.intersectObjects(this.countries.map(c => c.mesh), false)[0];
    return hit ? hit.object.userData.t : null;
  }

  home() {
    const a = this.el.clientWidth / this.el.clientHeight, tan = Math.tan(THREE.MathUtils.degToRad(19));
    const dist = Math.max(146 / (2 * tan * a), 70 / (2 * tan)) * 0.93;
    this.controls.target.set(0, 0, -3);
    this.camera.position.set(0, dist * 0.82, dist * 0.57 - 3);
    this.scene.fog.near = dist + 60; this.scene.fog.far = dist + 260;
  }

  resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    const mode = w / h < 0.8 ? "p" : w / h < 1.4 ? "n" : "w";
    if (mode !== this.mode) { this.mode = mode; this.home(); }
  }

  frame() {
    const time = this.clock.getElapsedTime(), dt = Math.min(0.05, time - this.last), now = performance.now();
    this.last = time;
    if (this.fly) {
      const k = Math.min(1, (now - this.fly.start) / this.fly.ms), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      this.camera.position.lerpVectors(this.fly.p0, this.fly.p1, e);
      this.controls.target.lerpVectors(this.fly.t0, this.fly.t1, e);
      if (k >= 1) this.fly = null;
    }
    const t = this.controls.target, cx = THREE.MathUtils.clamp(t.x, -62, 62) - t.x, cz = THREE.MathUtils.clamp(t.z, -32, 26) - t.z;
    if (cx || cz) { t.x += cx; t.z += cz; this.camera.position.x += cx; this.camera.position.z += cz; }
    this.controls.update();

    this.oceanU.uTime.value = time;

    // capture ink spreading
    this.inks.forEach((k, i) => {
      const s = Math.min(1, (now - k.t0) / 1300), e = s * s * (3 - 2 * s);
      this.countries[i].top.userData.ink.uInkR.value = e * k.far;
      if (!k.burst && s > 0.55) {
        k.burst = true;
        const T = this.map.territories[i];
        this.burst(T.label[0], this.countries[i].h + 0.3, T.label[1], this.countries[i].color, Math.round(40 + 30 * Math.min(1, T.size / 4)));
      }
      if (s >= 1) { this.countries[i].top.userData.ink.uInkR.value = 1e4; this.inks.delete(i); }
    });

    // badges: re-spread them when the camera settles at a new zoom or continent
    {
      const cd = this.camera.position.distanceTo(this.controls.target);
      if (!this.fly && this.S && (this.layoutKey !== this.focusSet || Math.abs(cd - this.layoutDist) / (this.layoutDist || 1) > 0.12)) {
        const set = this.focusSet ? [...this.focusSet] : this.map.territories.filter(T => T.size / cd > 0.045).map(T => T.id);
        this.layoutBadges(set, cd);
      }
      this.badgeXZ.forEach((b, i) => { const g = this.badgeGoal[i]; b[0] += (g[0] - b[0]) * 0.15; b[1] += (g[1] - b[1]) * 0.15; });
    }

    // country colors, heights, labels
    const { selected, targets, sources } = this.hl;
    const pulse = 0.5 + 0.5 * Math.sin(time * 5);
    const camDist = this.camera.position.distanceTo(this.controls.target);
    const c = new THREE.Color(), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3();
    let chipI = 0;
    this.countries.forEach((C, i) => {
      c.copy(C.color);
      if (i === selected) c.lerp(WHITE, 0.4);
      else if (targets.has(i)) c.lerp(WHITE, 0.1 + 0.32 * pulse);
      else if (sources.has(i)) c.lerp(WHITE, 0.05 + 0.12 * pulse);
      const f = this.flashes.get(i);
      if (f) { const k = 1 - (now - f.t0) / f.ms; if (k <= 0) this.flashes.delete(i); else c.lerp(f.c, Math.min(1, k * 1.5) * 0.85); }
      const tint = this.tint && this.tint.get(i);
      if (tint) c.lerp(tint, 0.38 + 0.08 * Math.sin(time * 1.5));
      if (i === this.hover) c.lerp(WHITE, 0.15);
      // countries outside the continent you're looking at fade back
      if (this.focusSet && !this.focusSet.has(i) && i !== selected && !targets.has(i)) c.lerp(GRAY, 0.55).multiplyScalar(0.3);
      C.top.color.copy(c);
      C.h += (C.goal + (i === selected ? 0.15 : 0) + (i === this.hover ? 0.22 : 0) - C.h) * 0.12;
      C.mesh.scale.y = C.h;
      if (C.shake) { const k = 1 - (now - C.shake) / 1200; if (k <= 0) { C.shake = 0; C.mesh.position.x = 0; } else C.mesh.position.x = Math.sin(now * 0.07) * 0.18 * k; }

      // chip stack
      const K = this.stacks[i], T = this.map.territories[i];
      K.drop = Math.max(0, K.drop - dt * 3);
      const ch = K.r * 0.34;
      const base = new THREE.Color(K.color || "#888");
      for (let j = 0; j < K.n && this.S; j++) {
        const lift = j === K.n - 1 ? K.drop * K.drop * 1.5 : 0;
        v.set(T.label[0], C.h + ch * (j + 0.5) * 1.06 + lift, T.label[1]);
        sc.set(K.r, ch, K.r);
        m4.compose(v, q, sc); this.chips.setMatrixAt(chipI, m4);
        c.copy(base).multiplyScalar(j % 2 ? 0.78 : 1.0);
        this.chips.setColorAt(chipI, c);
        chipI++;
      }
      const L = this.labels[i];
      L.sp.position.x = this.badgeXZ[i][0]; L.sp.position.z = this.badgeXZ[i][1];
      L.moved = Math.hypot(this.badgeXZ[i][0] - T.label[0], this.badgeXZ[i][1] - T.label[1]) > 0.012 * camDist;
      L.sp.position.y = L.moved ? C.h + 0.6 : C.h + ch * K.n * 1.06 + 0.35;
      // every country on the continent you're viewing shows its badge; elsewhere only big ones
      const inView = this.focusSet && this.focusSet.has(i);
      L.sp.visible = !!this.S && (inView || T.size / camDist > 0.045 || i === selected || targets.has(i) || i === this.hover);
      const lp = this.leaders.geometry.attributes.position.array, o = i * 6;
      if (L.sp.visible && L.moved) { lp[o] = T.label[0]; lp[o + 1] = C.h + 0.02; lp[o + 2] = T.label[1]; lp[o + 3] = L.sp.position.x; lp[o + 4] = L.sp.position.y; lp[o + 5] = L.sp.position.z; }
      else for (let k = 0; k < 6; k++) lp[o + k] = 0;
    });
    this.chips.count = chipI;
    this.chips.instanceMatrix.needsUpdate = true;
    if (this.chips.instanceColor) this.chips.instanceColor.needsUpdate = true;
    if (selected != null) this.selLine.scale.y = this.countries[selected].h;
    if (this.hover != null) this.hoverLine.scale.y = this.countries[this.hover].h;
    this.leaders.geometry.attributes.position.needsUpdate = true;

    // city lights: brighter where more armies are stationed
    const lp = this.lights.geometry.attributes.position.array, lc = this.lights.geometry.attributes.color.array;
    this.lightPts.forEach((L, k) => {
      const n = this.S ? this.S.armies[L.t] : 4;
      const glow = (L.cap ? 0.55 : 0.32) + (L.cap ? 0.45 : 0.25) * Math.min(1, n / 12);
      const tw = 0.9 + 0.1 * Math.sin(time * 2.3 + k * 1.7);
      lp[k * 3] = L.x; lp[k * 3 + 1] = this.countries[L.t].h + 0.04; lp[k * 3 + 2] = L.z;
      lc[k * 3] = glow * tw; lc[k * 3 + 1] = glow * tw * 0.8; lc[k * 3 + 2] = glow * tw * 0.5;
    });
    this.lights.geometry.attributes.position.needsUpdate = true;
    this.lights.geometry.attributes.color.needsUpdate = true;

    // event rings
    this.rings = this.rings.filter(R => {
      const k = (now - R.t0) / 2600;
      if (k >= 1) { this.scene.remove(R.m); R.m.geometry.dispose(); R.m.material.dispose(); return false; }
      R.m.scale.setScalar(0.5 + R.size * k); R.m.material.opacity = 0.85 * (1 - k);
      return true;
    });

    // sparks
    const S = this.spark, sc2 = this.sparkPts.geometry.attributes.color.array;
    for (let i = 0; i < S.N; i++) {
      if (S.life[i] <= 0) { sc2[i * 3] = sc2[i * 3 + 1] = sc2[i * 3 + 2] = 0; continue; }
      S.life[i] -= dt;
      S.vel[i * 3 + 1] -= 9 * dt;
      for (let a = 0; a < 3; a++) S.pos[i * 3 + a] += S.vel[i * 3 + a] * dt;
      const k = Math.max(0, Math.min(1, S.life[i] / 0.6));
      for (let a = 0; a < 3; a++) sc2[i * 3 + a] = S.col[i * 3 + a] * k;
    }
    this.sparkPts.geometry.attributes.position.needsUpdate = true;
    this.sparkPts.geometry.attributes.color.needsUpdate = true;

    this.renderer.render(this.scene, this.camera);
  }
}

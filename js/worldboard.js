// The 3D world board: a game board on a table, with a living ocean, raised
// countries, army tokens, capital lights and a capture effect.
import * as THREE from "three";
import { MapControls } from "three/addons/controls/MapControls.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { HorizontalTiltShiftShader } from "three/addons/shaders/HorizontalTiltShiftShader.js";
import { VerticalTiltShiftShader } from "three/addons/shaders/VerticalTiltShiftShader.js";
import { active } from "./events.js";

const WHITE = new THREE.Color(1, 1, 1), GRAY = new THREE.Color(0.25, 0.27, 0.3);
const BASE_H = 0.45; // thin pieces on a board
const heightFor = () => BASE_H; // the board stays flat; tokens show army counts, and countries pop up when hovered
// the playing area (ocean) on the board
const OX0 = -66, OX1 = 66, OZ0 = -35, OZ1 = 29, OW = OX1 - OX0, OD = OZ1 - OZ0;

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
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.12;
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

    scene.add(new THREE.HemisphereLight(0xfff1dc, 0x3a2e22, 0.8)); // warm, soft model-room light
    // a lower, warm sun: longer shadows make the countries stand up off the sea
    const sun = new THREE.DirectionalLight(0xffe2b8, 2.3);
    sun.position.set(-38, 60, -22); sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    Object.assign(sun.shadow.camera, { left: -80, right: 80, top: 50, bottom: -50, near: 10, far: 240 });
    sun.shadow.bias = -0.0004;
    scene.add(sun);

    this.reliefN = dataTexture("data/relief-normal.jpg");
    this.reliefD = dataTexture("data/relief-detail.jpg");
    this.buildTable(); this.buildOcean(); this.buildOtherLands(); this.buildCountries();
    this.buildSeaLinks(); this.buildRings(); this.buildCityLights(); this.lights.visible = false; this.buildLabels(); this.buildSparks();
    this.buildComposer();

    this.ray = new THREE.Raycaster(); this.ptr = new THREE.Vector2();
    const dom = r.domElement;
    dom.addEventListener("pointermove", e => {
      const t = this.pick(e);
      if (t !== this.hover) {
        this.hover = t; dom.style.cursor = t == null ? "" : "pointer";
        this.hoverLine.geometry.dispose();
        this.hoverLine.geometry = t == null ? new LineSegmentsGeometry() : this.fatOutline(this.map.territories[t].polys);
        this.hoverLine.visible = false; // the pop-up is enough; no outline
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
    const blur = (src, r) => { // three box-blur passes ≈ a soft gaussian (edges repeat the border pixel)
      let a = Float32Array.from(src), b = new Float32Array(W * H);
      const cl = (v, n) => v < 0 ? 0 : v >= n ? n - 1 : v;
      for (let pass = 0; pass < 3; pass++) {
        for (let yy = 0; yy < H; yy++) {
          const row = yy * W; let s = 0;
          for (let k = -r; k <= r; k++) s += a[row + cl(k, W)];
          for (let xx = 0; xx < W; xx++) { b[row + xx] = s / (2 * r + 1); s += a[row + cl(xx + r + 1, W)] - a[row + cl(xx - r, W)]; }
        }
        for (let xx = 0; xx < W; xx++) {
          let s = 0;
          for (let k = -r; k <= r; k++) s += b[cl(k, H) * W + xx];
          for (let yy = 0; yy < H; yy++) { a[yy * W + xx] = s / (2 * r + 1); s += b[cl(yy + r + 1, H) * W + xx] - b[cl(yy - r, H) * W + xx]; }
        }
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
    const m = new THREE.MeshStandardMaterial({ color: 0x1d6fa8, roughness: 0.3, metalness: 0.0, normalMap: normals, normalScale: new THREE.Vector2(0.1, 0.1),
      envMapIntensity: 0.25 }); // toy water: bright and simple, only a little sky reflection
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
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.26, 0.45), smoothstep(0.0, 0.7, shelf) * 0.8);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.12, 0.62, 0.66), smoothstep(0.2, 0.95, wide) * 0.75);
          float bands = smoothstep(0.1, 0.4, wide) * (1.0 - smoothstep(0.5, 0.8, wide)) * pow(0.5 + 0.5 * sin(wide * 30.0 - uTime * 1.2), 10.0);
          float edge = smoothstep(0.25, 0.55, nearC);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.88, 0.96, 1.0), clamp(edge * 0.35, 0.0, 1.0));`)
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

  // the same outline as thick lines (WebGL's normal lines are always 1 pixel thin)
  fatOutline(polys) {
    const g = new LineSegmentsGeometry();
    g.setPositions(this.outlineOf(polys).attributes.position.array);
    return g;
  }
  lineMat(color, width, extra = {}) {
    const m = new LineMaterial({ color, linewidth: width, transparent: true, ...extra });
    (this.lineMats = this.lineMats || []).push(m);
    return m;
  }

  // inset > 0 pulls the shape in a little, leaving a thin gap to its neighbors (like puzzle pieces)
  extrude(polys, inset = 0) {
    // rounded edges catch the light; if a tricky shape breaks them, fall back to plain edges
    let g = new THREE.ExtrudeGeometry(this.shapesOf(polys), { depth: 1, bevelEnabled: true, bevelThickness: 0.1, bevelSize: 0.03, bevelOffset: -inset, bevelSegments: 2, curveSegments: 1 });
    if (g.attributes.position.array.some(Number.isNaN)) {
      g.dispose();
      // plain edges: shrink each piece a touch toward its own middle instead
      const shrunk = inset ? polys.map(p => {
        const o = p[0], cx = o.reduce((a, q) => a + q[0], 0) / o.length, cz = o.reduce((a, q) => a + q[1], 0) / o.length;
        const span = Math.max(0.05, Math.max(...o.map(q => Math.hypot(q[0] - cx, q[1] - cz))));
        const k = Math.max(0.7, 1 - inset / span);
        return p.map(r => r.map(q => [cx + (q[0] - cx) * k, cz + (q[1] - cz) * k]));
      }) : polys;
      g = new THREE.ExtrudeGeometry(this.shapesOf(shrunk), { depth: 1.1, bevelEnabled: false });
    }
    g.rotateX(-Math.PI / 2); g.translate(0, -0.1, 0);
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
    // a dark board layer under all the land: it shows through the gaps between countries
    const slabs = this.map.territories.map(T => { const g = new THREE.ExtrudeGeometry(this.shapesOf(T.polys), { depth: 1, bevelEnabled: false }); g.rotateX(-Math.PI / 2); g.deleteAttribute("uv"); return g; });
    const slab = new THREE.Mesh(mergeGeometries(slabs, false), new THREE.MeshStandardMaterial({ color: 0x2a1f16, roughness: 0.95, envMapIntensity: 0.2 }));
    slab.scale.y = 0.2; slab.receiveShadow = true; this.scene.add(slab);
    slabs.forEach(g => g.dispose());
    const detail = { uDetail: { value: this.reliefD } };
    const countryShader = function (shader) {
      Object.assign(shader.uniforms, this.userData.ink, detail);
      addWorldXZ(shader);
      shader.fragmentShader = "uniform vec3 uInkFrom; uniform vec2 uInkOrigin; uniform float uInkR; uniform sampler2D uDetail;\n" + shader.fragmentShader
        .replace("#include <color_fragment>", `#include <color_fragment>
          // land detail from satellite images: deserts a bit lighter, forests a bit darker
          vec2 duv = vec2((vXZ.x - (${OX0.toFixed(1)})) / ${OW.toFixed(1)}, (vXZ.y - (${OZ0.toFixed(1)})) / ${OD.toFixed(1)});
          float det = texture2D(uDetail, duv).r;
          diffuseColor.rgb *= 0.95 + (det - 0.5) * 0.25;
          float dInk = distance(vXZ, uInkOrigin);
          float inkIn = 1.0 - smoothstep(uInkR - 0.35, uInkR, dInk);
          float inkRim = smoothstep(uInkR - 0.9, uInkR - 0.15, dInk) * inkIn;
          diffuseColor.rgb = mix(uInkFrom * (0.95 + (det - 0.5) * 0.25), diffuseColor.rgb, inkIn);`)
        .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
          totalEmissiveRadiance += diffuseColor.rgb * inkRim * 1.4;`);
    };
    this.countries = this.map.territories.map(T => {
      const g = this.extrude(T.polys, Math.min(0.06, T.size * 0.05)); // pulled in a touch: a thin line between neighbors
      const top = new THREE.MeshStandardMaterial({ color: 0x888888, roughness: 0.9, normalMap: this.reliefN, normalScale: new THREE.Vector2(0.6, -0.6), envMapIntensity: 0.2 });
      top.userData.ink = { uInkFrom: { value: new THREE.Color() }, uInkOrigin: { value: new THREE.Vector2() }, uInkR: { value: 1e4 } };
      top.onBeforeCompile = countryShader;
      const side = new THREE.MeshStandardMaterial({ color: 0x6e4f36, roughness: 0.95, envMapIntensity: 0.15 }); // earthy cliff
      const mesh = new THREE.Mesh(g, [top, side]);
      mesh.castShadow = mesh.receiveShadow = true; mesh.userData.t = T.id;
      mesh.scale.y = BASE_H;
      this.scene.add(mesh);
      const verts = T.polys.flatMap(p => p[0]);
      return { mesh, top, side, verts, color: new THREE.Color(this.map.regionColor(T.region)), h: BASE_H, goal: BASE_H };
    });
    this.selLine = new LineSegments2(new LineSegmentsGeometry(), this.lineMat(0xffd84d, 2.4, { depthTest: false }));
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

  /* ---------- diorama: little low-poly mountains and trees on the land ---------- */
  buildDecor() {
    const paint = (g, hex) => { g = g.toNonIndexed(); const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; } g.setAttribute("color", new THREE.BufferAttribute(a, 3)); g.deleteAttribute("uv"); return g; };
    const at = (g, y) => { g.translate(0, y, 0); return g; };
    const rock = paint(at(new THREE.ConeGeometry(0.36, 0.6, 5), 0.3), 0x8b8075);
    const snow = paint(at(new THREE.ConeGeometry(0.16, 0.26, 5), 0.47), 0xf4f7fa);
    const leaves = paint(at(new THREE.ConeGeometry(0.15, 0.4, 6), 0.29), 0x3f7a3a);
    const trunk = paint(at(new THREE.CylinderGeometry(0.03, 0.036, 0.11, 5), 0.055), 0x6b4a2b);
    const per = this.map.territories.map(() => []);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    (this.map.decor || []).forEach(([t, x, z, kind, size, cap], k) => {
      if (kind === 0 && size < 1.05) return; // only the big mountain ranges
      if (kind === 1 && k % 10) return;       // just a few trees
      size *= kind === 0 ? 0.6 : 0.85;
      q.setFromAxisAngle(up, (x * 7.3 + z * 3.1) % (Math.PI * 2));
      m4.compose(new THREE.Vector3(x, 0, z), q, new THREE.Vector3(size, size * (kind ? 1 : 0.9 + (size - 1) * 0.4), size));
      const parts = kind === 0 ? (cap ? [rock, snow] : [rock]) : [leaves, trunk];
      parts.forEach(g => per[t].push(g.clone().applyMatrix4(m4)));
    });
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.85, envMapIntensity: 0.3 });
    per.forEach((gs, t) => {
      if (!gs.length) return;
      const mesh = new THREE.Mesh(mergeGeometries(gs, false), mat);
      mesh.castShadow = true; mesh.receiveShadow = true;
      this.scene.add(mesh); this.countries[t].decor = mesh;
      gs.forEach(g => g.dispose());
    });
  }

  /* ---------- "miniature" look: blur the top and bottom of the view (tilt-shift) ---------- */
  buildComposer() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    const target = new THREE.WebGLRenderTarget(w, h, { samples: 4, type: THREE.HalfFloatType });
    this.composer = new EffectComposer(this.renderer, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    const hp = new ShaderPass(HorizontalTiltShiftShader), vp = new ShaderPass(VerticalTiltShiftShader);
    hp.uniforms.r.value = vp.uniforms.r.value = 0.52; // the sharp band sits a bit above the middle
    this.tilt = [hp, vp];
    this.composer.addPass(hp); this.composer.addPass(vp);
    this.composer.addPass(new OutputPass());
    this.composer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.composer.setSize(w, h);
    hp.uniforms.h.value = 0.7 / w; vp.uniforms.v.value = 0.7 / h;
  }

  /* ---------- city lights ---------- */
  buildCityLights() {
    const pts = [];
    this.map.territories.forEach(T => pts.push({ t: T.id, x: (T.capitalXY || T.label)[0], z: (T.capitalXY || T.label)[1], cap: true }));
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
  /* ---------- army tokens ----------
     One round token per country (like a poker chip): the army count in big bold numbers,
     the owner's color as a thick ring. Tokens stay the same size on screen at any zoom,
     spread apart in crowded places with a thin line back to their country.
     The country's name shows in a tag under the token when it matters or when zoomed in. */
  shortName(n) {
    const fix = { "United Arab Emirates": "UAE", "Central African Republic": "C. African Rep.", "Bosnia and Herzegovina": "Bosnia & Herz.",
      "Saint Vincent and the Grenadines": "St Vincent", "Dominican Republic": "Dominican Rep.", "Equatorial Guinea": "Eq. Guinea",
      "Republic of the Congo": "Congo", "São Tomé and Príncipe": "São Tomé", "Papua New Guinea": "Papua N. Guinea",
      "Marshall Islands": "Marshall Is.", "Solomon Islands": "Solomon Is." };
    return fix[n] || n.replace(/ and /g, " & ").replace(/^Saint /, "St ");
  }

  buildLabels() {
    this.labelGoal = this.map.territories.map(t => [...t.label]);
    this.labelXZ = this.map.territories.map(t => [...t.label]);
    this.layoutSig = "";
    const sprite = (w, h) => {
      const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
      const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, sizeAttenuation: false }));
      sp.visible = false; this.scene.add(sp);
      return { sp, cv, tex };
    };
    this.labels = this.map.territories.map((T, i) => {
      const tok = sprite(160, 160); tok.sp.renderOrder = 11; tok.sp.userData.t = i;
      const tag = sprite(256, 64); tag.sp.renderOrder = 10; tag.sp.center.set(0.5, 1.55); // sits just under the token
      this.drawTag(tag, T);
      return { tok, tag, key: "", vis: false, s: 0.03, n: 0, color: "#888" };
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(this.labels.length * 6), 3));
    this.leaders = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, depthTest: false }));
    this.leaders.renderOrder = 9; this.leaders.frustumCulled = false;
    this.scene.add(this.leaders);
    this.hoverLine = new LineSegments2(new LineSegmentsGeometry(), this.lineMat(0xffffff, 3, { depthTest: false }));
    this.hoverLine.renderOrder = 19; this.hoverLine.visible = false; this.scene.add(this.hoverLine);
  }

  drawToken(L, n, color) {
    // a small solid disc in the owner's color with a white number, like a map pin
    const x = L.tok.cv.getContext("2d"), c = 80, r = 54;
    x.clearRect(0, 0, 160, 160);
    x.save(); x.shadowColor = "rgba(0,0,0,0.45)"; x.shadowBlur = 10; x.shadowOffsetY = 4;
    x.fillStyle = color; x.beginPath(); x.arc(c, c, r, 0, Math.PI * 2); x.fill(); x.restore();
    const shine = x.createLinearGradient(0, c - r, 0, c + r); // a gentle top light
    shine.addColorStop(0, "rgba(255,255,255,0.22)"); shine.addColorStop(0.55, "rgba(255,255,255,0)"); shine.addColorStop(1, "rgba(0,0,0,0.18)");
    x.fillStyle = shine; x.beginPath(); x.arc(c, c, r, 0, Math.PI * 2); x.fill();
    x.strokeStyle = "rgba(255,255,255,0.9)"; x.lineWidth = 6; x.beginPath(); x.arc(c, c, r - 3, 0, Math.PI * 2); x.stroke();
    const str = String(n), size = str.length >= 3 ? 50 : 66;
    x.font = `800 ${size}px Inter, system-ui, sans-serif`; x.textAlign = "center"; x.textBaseline = "middle";
    x.lineJoin = "round"; x.strokeStyle = "rgba(0,0,0,0.35)"; x.lineWidth = 6; x.strokeText(str, c, c + 3);
    x.fillStyle = "#fff"; x.fillText(str, c, c + 3);
    L.tok.tex.needsUpdate = true;
  }

  drawTag(tag, T) {
    const name = this.shortName(T.name).toUpperCase(), x = tag.cv.getContext("2d");
    x.font = "700 28px Inter, system-ui, sans-serif";
    if ("letterSpacing" in x) x.letterSpacing = "1.5px";
    const w = Math.ceil(x.measureText(name).width + name.length * 1.5 + 28);
    tag.cv.width = w; tag.cv.height = 52;
    x.font = "700 28px Inter, system-ui, sans-serif";
    if ("letterSpacing" in x) x.letterSpacing = "1.5px";
    x.fillStyle = "rgba(8,14,22,0.82)"; x.beginPath(); x.roundRect(1, 1, w - 2, 50, 25); x.fill();
    x.fillStyle = "#f2f6fa"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText(name, w / 2, 27);
    tag.aspect = w / 52; tag.tex.needsUpdate = true;
  }

  // spread tokens so none overlap at the current zoom (tokens keep the same size on screen)
  layoutLabels(vis, camDist) {
    const T = this.map.territories;
    const R = vis.map(i => { const d = this.labels[i].s * camDist * 1.12; return { i, w: d, h: d * 1.12, p: [...T[i].label] }; });
    for (let it = 0; it < 320; it++) {
      let any = false;
      for (let a = 0; a < R.length; a++) for (let b = a + 1; b < R.length; b++) {
        const A = R[a], B = R[b];
        const dx = B.p[0] - A.p[0], dz = B.p[1] - A.p[1];
        const ox = (A.w + B.w) / 2 - Math.abs(dx), oz = (A.h + B.h) / 2 - Math.abs(dz);
        if (ox <= 0 || oz <= 0) continue;
        any = true;
        if (ox / (A.w + B.w) < oz / (A.h + B.h)) { const d = ox * Math.sign(dx || (a % 2 ? 1 : -1)) * 0.3; A.p[0] -= d; B.p[0] += d; }
        else { const d = oz * Math.sign(dz || (b % 2 ? 1 : -1)) * 0.3; A.p[1] -= d; B.p[1] += d; }
      }
      const k = any ? 0.015 : 0.05; // gently pull each token back toward its own country
      R.forEach(r => { r.p[0] += (T[r.i].label[0] - r.p[0]) * k; r.p[1] += (T[r.i].label[1] - r.p[1]) * k; });
    }
    R.forEach(r => this.labelGoal[r.i] = r.p);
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
      const C = this.countries[T.id], L = this.labels[T.id];
      const col = S ? (S.owner[T.id] >= 0 ? S.players[S.owner[T.id]].color : "#b4bcc6") : this.map.regionColor(T.region); // light gray = neutral
      C.color.set(col);
      C.goal = S ? heightFor(S.armies[T.id]) : BASE_H;
      const n = S ? S.armies[T.id] : 0;
      L.n = n; L.color = col;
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
    this.selLine.geometry = this.fatOutline(this.map.territories[t].polys);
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
    const tok = this.ray.intersectObjects(this.labels.filter(L => L.tok.sp.visible).map(L => L.tok.sp), false)[0];
    if (tok) return tok.object.userData.t; // tokens are easier to hit than tiny countries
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
    if (this.composer) { this.composer.setSize(w, h); this.tilt.forEach((p, i) => p.uniforms[i ? "v" : "h"].value = (i ? 0.7 / h : 0.7 / w)); }
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    (this.lineMats || []).forEach(m => m.resolution.set(w, h));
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

    // country colors, heights, labels
    const { selected, targets, sources } = this.hl;
    // sea routes only show for the country you point at or picked (and closed routes, so you notice them)
    this.linkLines.forEach(L => { L.line.visible = L.line.material === this.closedMat || [selected, this.hover].some(i => i != null && (i === L.a || i === L.b)); });
    const pulse = 0.5 + 0.5 * Math.sin(time * 5);
    const camDist = this.camera.position.distanceTo(this.controls.target);
    const c = new THREE.Color();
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
      if (this.focusSet && !this.focusSet.has(i) && i !== selected && !targets.has(i)) c.lerp(GRAY, 0.2).multiplyScalar(0.72);
      C.top.color.copy(c);
      const lift = i === this.hover ? 1.2 : i === selected ? 0.7 : targets.has(i) ? 0.2 : 0; // hovered country pops up
      C.h += (C.goal + lift - C.h) * 0.14;
      // hovered / selected countries also grow, so tiny ones (Togo, Israel, Luxembourg) become easy to see
      const T0 = this.map.territories[i];
      const grow = i === this.hover || i === selected ? THREE.MathUtils.clamp((0.045 * camDist) / T0.size, 1.04, 2.2) : 1;
      C.k = (C.k || 1) + (grow - (C.k || 1)) * 0.16;
      const [cx, cz] = T0.label;
      C.mesh.scale.set(C.k, C.h, C.k);
      let shakeX = 0;
      if (C.shake) { const k = 1 - (now - C.shake) / 1200; if (k <= 0) C.shake = 0; else shakeX = Math.sin(now * 0.07) * 0.18 * k; }
      C.mesh.position.set(cx * (1 - C.k) + shakeX, 0, cz * (1 - C.k)); // grow around the country's middle
      if (C.decor) { C.decor.position.set(C.mesh.position.x, C.h, C.mesh.position.z); C.decor.scale.set(C.k, 1, C.k); }

      // token: size (a bit bigger for big armies) and whether it shows
      const T = this.map.territories[i], L = this.labels[i];
      const inView = !!this.focusSet && this.focusSet.has(i); // world view: only big countries show pins
      const key3 = i === this.hover || i === selected || targets.has(i);
      L.s = Math.min(0.033, 0.025 + 0.0025 * Math.log2(Math.max(1, L.n)));
      // countries with just 1 army hide their pin (less clutter) unless you point at or pick them
      L.vis = !!this.S && (key3 || (L.n > 1 && (inView || T.size / camDist > 0.045)));
      // the name tag: when it matters, or for big countries when zoomed in
      L.showTag = L.vis && (key3 || (inView && T.size / camDist > 0.07));
      if (L.vis) {
        const key = `${L.n}|${L.color}`;
        if (L.key !== key) { this.drawToken(L, L.n, L.color); L.key = key; }
      }
    });
    // spread tokens apart when what's shown (or the zoom) changes
    const vis = this.labels.map((L, i) => L.vis ? i : -1).filter(i => i >= 0);
    const sig = vis.join(",") + "|" + Math.round(camDist / 3);
    if (!this.fly && sig !== this.layoutSig) { this.layoutSig = sig; this.labelGoal = this.map.territories.map(t => [...t.label]); this.layoutLabels(vis, camDist); }
    const ldr = this.leaders.geometry.attributes.position.array;
    this.labels.forEach((L, i) => {
      const T = this.map.territories[i], C = this.countries[i], g = this.labelGoal[i], b = this.labelXZ[i];
      b[0] += (g[0] - b[0]) * 0.2; b[1] += (g[1] - b[1]) * 0.2;
      const moved = Math.hypot(b[0] - T.label[0], b[1] - T.label[1]) > L.s * camDist * 0.45;
      const y = C.h + (moved ? 0.7 : 0.45);
      const big = 1;
      L.tok.sp.visible = L.vis; L.tok.sp.position.set(b[0], y, b[1]); L.tok.sp.scale.set(L.s * big, L.s * big, 1);
      L.tag.sp.visible = L.showTag; L.tag.sp.position.set(b[0], y, b[1]);
      L.tag.sp.scale.set(0.013 * L.tag.aspect, 0.013, 1);
      L.tag.sp.center.set(0.5, 1.2 + (L.s * big) / 0.013 * 0.5);
      const o = i * 6;
      if (L.vis && moved) { ldr[o] = T.label[0]; ldr[o + 1] = C.h + 0.02; ldr[o + 2] = T.label[1]; ldr[o + 3] = b[0]; ldr[o + 4] = y; ldr[o + 5] = b[1]; }
      else for (let k = 0; k < 6; k++) ldr[o + k] = 0;
    });
    // outlines follow their country's pop-up and growth
    const fit = (line, t) => { const C = this.countries[t]; line.scale.set(C.k || 1, C.h, C.k || 1); line.position.copy(C.mesh.position); };
    if (selected != null) fit(this.selLine, selected);
    if (this.hover != null) fit(this.hoverLine, this.hover);
    this.leaders.geometry.attributes.position.needsUpdate = true;

    // city lights: brighter where more armies are stationed
    const lp = this.lights.geometry.attributes.position.array, lc = this.lights.geometry.attributes.color.array;
    this.lightPts.forEach((L, k) => {
      const n = this.S ? this.S.armies[L.t] : 4;
      const glow = 0.3 + 0.35 * Math.min(1, n / 12);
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

    this.renderer.render(this.scene, this.camera); // clean look: no blur
  }
}

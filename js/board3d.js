// The 3D board: islands made of hex tiles, water, army pieces and labels.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { hash } from "./map.js";

const WHITE = new THREE.Color(1, 1, 1);

export class Board3D {
  constructor(el, map) {
    this.el = el; this.map = map;
    this.onClick = null; this.onHover = null;
    this.hl = { selected: null, targets: new Set(), sources: new Set() };
    this.flashes = new Map();
    this.lineMats = [];

    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true });
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.05;
    el.appendChild(r.domElement);

    const scene = this.scene = new THREE.Scene();
    scene.background = new THREE.Color(0x06111c);
    scene.fog = new THREE.Fog(0x06111c, 70, 150);

    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 500);
    this.camera.position.set(0, 50, 40);
    const ctl = this.controls = new OrbitControls(this.camera, r.domElement);
    ctl.target.set(0, 0, 1.5); ctl.enableDamping = true; ctl.dampingFactor = 0.08;
    ctl.minDistance = 16; ctl.maxDistance = 150; ctl.maxPolarAngle = 1.22; ctl.screenSpacePanning = false;

    scene.add(new THREE.HemisphereLight(0xcfe6ff, 0x1a2a3a, 0.9));
    const sun = new THREE.DirectionalLight(0xffe9c9, 2.3);
    sun.position.set(26, 48, 20); sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 32, bottom: -32, near: 10, far: 130 });
    sun.shadow.bias = -0.0006;
    scene.add(sun);

    this.buildWater(); this.buildHexes(); this.buildLines(); this.buildLinks(); this.buildPieces(); this.buildIslandLabels();

    this.ray = new THREE.Raycaster(); this.ptr = new THREE.Vector2();
    const dom = r.domElement;
    dom.addEventListener("pointermove", e => {
      const t = this.pick(e);
      if (t !== this.hover) { this.hover = t; dom.style.cursor = t == null ? "" : "pointer"; }
      this.onHover && this.onHover(t, e);
    });
    dom.addEventListener("pointerleave", () => { this.hover = null; this.onHover && this.onHover(null); });
    dom.addEventListener("pointerdown", e => { this.down = [e.clientX, e.clientY]; });
    dom.addEventListener("pointerup", e => {
      if (!this.down) return;
      const moved = Math.hypot(e.clientX - this.down[0], e.clientY - this.down[1]);
      this.down = null;
      if (moved < 6 && this.onClick) this.onClick(this.pick(e), e);
    });

    this.resize(); addEventListener("resize", () => this.resize());
    this.clock = new THREE.Clock();
    r.setAnimationLoop(() => this.frame());
  }

  buildWater() {
    const g = new THREE.PlaneGeometry(260, 260, 130, 130); g.rotateX(-Math.PI / 2);
    this.waterPos = g.attributes.position;
    this.waterBase = Float32Array.from(this.waterPos.array);
    const m = new THREE.MeshStandardMaterial({ color: 0x175a86, roughness: 0.28, metalness: 0.15, flatShading: true });
    this.water = new THREE.Mesh(g, m); this.water.position.y = 0.12; this.water.receiveShadow = true;
    this.scene.add(this.water);

    // lighter shallow water around coasts
    const S = this.map.shallows;
    const sg = new THREE.CylinderGeometry(1, 1, 0.05, 6);
    const sm = new THREE.MeshStandardMaterial({ color: 0x3fb3c4, roughness: 0.4, transparent: true, opacity: 0.45, depthWrite: false });
    const shallow = new THREE.InstancedMesh(sg, sm, S.length);
    const m4 = new THREE.Matrix4();
    S.forEach(([x, z], i) => { m4.makeTranslation(x, 0.2, z); shallow.setMatrixAt(i, m4); });
    this.scene.add(shallow);
  }

  buildHexes() {
    const H = this.map.hexes, n = H.length, CAP = this.map.CAP;
    const baseGeo = new THREE.CylinderGeometry(0.985, 1.0, 1, 6); baseGeo.translate(0, 0.5, 0);
    const capGeo = new THREE.CylinderGeometry(0.9, 0.985, CAP, 6); capGeo.translate(0, CAP / 2, 0);
    this.base = new THREE.InstancedMesh(baseGeo, new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true }), n);
    this.caps = new THREE.InstancedMesh(capGeo, new THREE.MeshStandardMaterial({ roughness: 0.55, flatShading: true }), n);
    const m = new THREE.Matrix4(), c = new THREE.Color();
    this.jit = new Float32Array(n);
    H.forEach((h, i) => {
      m.makeScale(1, h.h + 0.6, 1); m.setPosition(h.x, -0.6, h.z); this.base.setMatrixAt(i, m);
      c.set(this.map.islands[this.map.territories[h.t].island].biome).offsetHSL(0, 0, (hash(h.c + 3, h.r) - 0.5) * 0.08 - (h.coast ? 0.06 : 0));
      this.base.setColorAt(i, c);
      m.makeTranslation(h.x, h.h, h.z); this.caps.setMatrixAt(i, m);
      this.caps.setColorAt(i, c);
      this.jit[i] = (hash(h.c, h.r + 9) - 0.5) * 0.05;
    });
    for (const mesh of [this.base, this.caps]) { mesh.castShadow = mesh.receiveShadow = true; this.scene.add(mesh); }
    this.tColor = this.map.territories.map(T => new THREE.Color(this.map.islands[T.island].biome));
  }

  fatLines(arr, opts) {
    const g = new LineSegmentsGeometry(); g.setPositions(arr);
    const mat = new LineMaterial({ transparent: true, ...opts });
    this.lineMats.push(mat);
    return new LineSegments2(g, mat);
  }

  buildLines() {
    this.scene.add(this.fatLines(this.map.borders, { color: 0x0a1520, linewidth: 1.6, opacity: 0.75 }));
    this.selMat = new LineMaterial({ color: 0xffe066, linewidth: 4, transparent: true });
    this.tgtMat = new LineMaterial({ color: 0xffffff, linewidth: 3, transparent: true });
    this.lineMats.push(this.selMat, this.tgtMat);
    this.outlines = this.map.outlines.map(arr => {
      const g = new LineSegmentsGeometry(); g.setPositions(arr);
      const l = new LineSegments2(g, this.tgtMat); l.visible = false; l.renderOrder = 5;
      this.scene.add(l); return l;
    });
  }

  buildLinks() {
    const mat = new THREE.LineDashedMaterial({ color: 0xd8f0ff, dashSize: 0.55, gapSize: 0.4, transparent: true, opacity: 0.8 });
    this.map.seaLinks.forEach(([a, b]) => {
      const A = new THREE.Vector3(...this.map.territories[a].piece), B = new THREE.Vector3(...this.map.territories[b].piece);
      const mid = A.clone().add(B).multiplyScalar(0.5); mid.y = Math.max(A.y, B.y) + 2.5 + A.distanceTo(B) * 0.08;
      const pts = new THREE.QuadraticBezierCurve3(A, mid, B).getPoints(60);
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat);
      line.computeLineDistances(); this.scene.add(line);
    });
  }

  buildPieces() {
    const prof = [[0, 0], [0.62, 0], [0.62, 0.12], [0.5, 0.2], [0.34, 0.32], [0.25, 0.62], [0.21, 0.9], [0.38, 0.98], [0.38, 1.06], [0.2, 1.12],
      [0.31, 1.26], [0.33, 1.42], [0.25, 1.56], [0.12, 1.63], [0, 1.65]].map(([x, y]) => new THREE.Vector2(x, y));
    const geo = new THREE.LatheGeometry(prof, 28);
    this.pieces = this.map.territories.map(T => {
      const g = new THREE.Group(); g.position.set(...T.piece);
      const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xcccccc, metalness: 0.35, roughness: 0.32 }));
      mesh.castShadow = true; mesh.userData.t = T.id; g.add(mesh);
      const cv = document.createElement("canvas"); cv.width = 128; cv.height = 72;
      const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
      sp.scale.set(1.75, 0.98, 1); sp.position.y = 2.45; sp.renderOrder = 10; g.add(sp);
      this.scene.add(g);
      return { g, mesh, sp, cv, tex, n: null, color: null, pop: 0, scale: 1 };
    });
  }

  drawLabel(P, n, color) {
    const x = P.cv.getContext("2d");
    x.clearRect(0, 0, 128, 72);
    x.fillStyle = "rgba(8,14,24,0.88)"; x.strokeStyle = color; x.lineWidth = 6;
    x.beginPath(); x.roundRect(6, 6, 116, 60, 30); x.fill(); x.stroke();
    x.fillStyle = "#fff"; x.font = "800 40px Inter, system-ui, sans-serif"; x.textAlign = "center"; x.textBaseline = "middle";
    x.fillText(n, 64, 38);
    P.tex.needsUpdate = true;
  }

  buildIslandLabels() {
    this.map.islands.forEach(is => {
      const cv = document.createElement("canvas"); cv.width = 512; cv.height = 96;
      const x = cv.getContext("2d");
      x.font = "700 46px Cinzel, Georgia, serif"; x.textAlign = "center"; x.textBaseline = "middle";
      x.fillStyle = "rgba(220,240,255,0.85)"; x.fillText(is.name.toUpperCase() + "  +" + is.bonus, 256, 50);
      const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
      sp.scale.set(8, 1.5, 1); sp.position.set(is.c[0], 0.9, is.c[1] + is.r[1] + 1.6);
      this.scene.add(sp);
    });
    document.fonts && document.fonts.ready.then(() => { /* redraw once fonts load */
      this.scene.children.filter(o => o.isSprite).forEach(o => o.material.map.needsUpdate = true);
    });
  }

  // called whenever the game state changes
  update(S) {
    const T = this.map.territories;
    T.forEach(t => {
      const P = this.pieces[t.id];
      const col = S ? S.players[S.owner[t.id]].color : this.map.islands[t.island].biome;
      this.tColor[t.id].set(col).lerp(new THREE.Color(this.map.islands[t.island].biome), 0.18);
      const n = S ? S.armies[t.id] : "";
      P.g.visible = !!S;
      if (P.n !== n || P.color !== col) {
        if (P.n !== null && P.n !== n) P.pop = 1;
        P.mesh.material.color.set(col);
        this.drawLabel(P, n, col);
        P.n = n; P.color = col;
        P.scale = 0.8 + 0.14 * Math.log2(Math.max(1, n || 1));
      }
    });
  }

  setHighlight(h) {
    this.hl = { selected: h.selected ?? null, targets: h.targets || new Set(), sources: h.sources || new Set() };
    this.outlines.forEach((l, t) => {
      const sel = t === this.hl.selected, tg = this.hl.targets.has(t);
      l.visible = sel || tg; l.material = sel ? this.selMat : this.tgtMat;
    });
  }

  flash(t, color) { this.flashes.set(t, { c: new THREE.Color(color), t0: performance.now() }); }

  focus(t) { // gently slide the camera toward a territory
    const [x, , z] = this.map.territories[t].piece;
    this.focusTo = new THREE.Vector3(x * 0.5, 0, z * 0.5 + 1.5);
  }

  pick(e) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.ptr.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.ray.setFromCamera(this.ptr, this.camera);
    const hit = this.ray.intersectObjects([this.caps, this.base, ...this.pieces.map(p => p.mesh)], false)[0];
    if (!hit) return null;
    if (hit.object.userData.t != null) return hit.object.userData.t;
    return this.map.hexes[hit.instanceId].t;
  }

  resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    // portrait phones: turn the camera sideways so the wide map fits; narrow windows: step back
    const a = w / h, mode = a < 0.8 ? "portrait" : a < 1.4 ? "narrow" : "wide";
    if (mode !== this.fit) {
      this.fit = mode;
      if (mode === "portrait") this.camera.position.set(66, 82, 1.5);
      else this.camera.position.set(0, ...(mode === "narrow" ? [65, 52] : [50, 40]));
      const d = this.camera.position.length();
      this.scene.fog.near = d + 10; this.scene.fog.far = d + 90;
    }
    this.camera.updateProjectionMatrix();
    this.lineMats.forEach(m => m.resolution.set(w, h));
  }

  frame() {
    const time = this.clock.getElapsedTime(), now = performance.now();
    if (this.focusTo) { this.controls.target.lerp(this.focusTo, 0.04); if (this.controls.target.distanceTo(this.focusTo) < 0.05) this.focusTo = null; }
    this.controls.update();

    // waves
    const p = this.waterPos.array, b = this.waterBase;
    for (let i = 0; i < p.length; i += 3) {
      const x = b[i], z = b[i + 2];
      p[i + 1] = 0.09 * Math.sin(x * 0.35 + time * 1.1) + 0.07 * Math.sin(z * 0.42 - time * 0.9) + 0.04 * Math.sin((x + z) * 0.8 + time * 1.7);
    }
    this.waterPos.needsUpdate = true;

    // territory colors + highlights + flashes
    const c = new THREE.Color(), { selected, targets, sources } = this.hl;
    const pulse = 0.5 + 0.5 * Math.sin(time * 5);
    const fl = new Map();
    this.flashes.forEach((f, t) => { const k = 1 - (now - f.t0) / 700; if (k <= 0) this.flashes.delete(t); else fl.set(t, [f.c, k]); });
    this.map.hexes.forEach((h, i) => {
      c.copy(this.tColor[h.t]).offsetHSL(0, 0, this.jit[i]);
      if (h.t === selected) c.lerp(WHITE, 0.38);
      else if (targets.has(h.t)) c.lerp(WHITE, 0.12 + 0.28 * pulse);
      else if (sources.has(h.t)) c.lerp(WHITE, 0.06 + 0.1 * pulse);
      const f = fl.get(h.t); if (f) c.lerp(f[0], f[1] * 0.85);
      this.caps.setColorAt(i, c);
    });
    this.caps.instanceColor.needsUpdate = true;
    this.tgtMat.opacity = 0.45 + 0.55 * pulse;

    // pieces: gentle bob + pop when the number changes
    this.pieces.forEach((P, t) => {
      P.pop = Math.max(0, P.pop - 0.05);
      const s = P.scale * (1 + 0.35 * Math.sin(P.pop * Math.PI));
      P.mesh.scale.setScalar(s);
      P.mesh.position.y = t === selected ? 0.25 + 0.12 * Math.sin(time * 4) : 0;
      P.sp.position.y = P.mesh.position.y + 1.65 * s + 0.75;
    });

    this.renderer.render(this.scene, this.camera);
  }
}

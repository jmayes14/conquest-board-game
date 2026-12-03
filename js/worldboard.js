// The 3D world board: every country is a raised 3D shape on an ocean table.
// Countries grow taller as they hold more armies.
import * as THREE from "three";
import { MapControls } from "three/addons/controls/MapControls.js";

const WHITE = new THREE.Color(1, 1, 1);
const BASE_H = 0.3;
const heightFor = n => BASE_H + 0.17 * Math.sqrt(n || 0);

export class WorldBoard {
  constructor(el, map) {
    this.el = el; this.map = map;
    this.onClick = null; this.onHover = null;
    this.hl = { selected: null, targets: new Set(), sources: new Set() };
    this.flashes = new Map();

    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true });
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.05;
    el.appendChild(r.domElement);

    const scene = this.scene = new THREE.Scene();
    scene.background = new THREE.Color(0x050d17);
    scene.fog = new THREE.Fog(0x050d17, 110, 230);

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 600);
    const ctl = this.controls = new MapControls(this.camera, r.domElement);
    ctl.enableDamping = true; ctl.dampingFactor = 0.09;
    ctl.minDistance = 8; ctl.maxDistance = 260; ctl.maxPolarAngle = 1.15; ctl.zoomToCursor = true;

    scene.add(new THREE.HemisphereLight(0xd6ebff, 0x1a2633, 0.95));
    const sun = new THREE.DirectionalLight(0xffeccc, 2.2);
    sun.position.set(30, 70, 35); sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    Object.assign(sun.shadow.camera, { left: -70, right: 70, top: 45, bottom: -45, near: 10, far: 200 });
    sun.shadow.bias = -0.0004;
    scene.add(sun);

    this.buildOcean(); this.buildOtherLands(); this.buildCountries(); this.buildSeaLinks(); this.buildLabels();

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

  shapesOf(polys) {
    return polys.map(([outer, ...holes]) => {
      const s = new THREE.Shape(outer.map(([x, y]) => new THREE.Vector2(x, -y)));
      holes.forEach(h => s.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, -y)))));
      return s;
    });
  }
  // flat outline segments at the top of a country (geometry space, y = 1)
  outlineOf(polys) {
    const pos = [];
    polys.forEach(p => p.forEach(ring => ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length];
      pos.push(a[0], 1.002, a[1], b[0], 1.002, b[1]);
    })));
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    return g;
  }

  buildOcean() {
    const g = new THREE.PlaneGeometry(320, 200, 160, 100); g.rotateX(-Math.PI / 2);
    this.waterPos = g.attributes.position; this.waterBase = Float32Array.from(this.waterPos.array);
    const m = new THREE.MeshStandardMaterial({ color: 0x0f4a73, roughness: 0.3, metalness: 0.15, flatShading: true });
    const water = new THREE.Mesh(g, m); water.position.set(0, 0, -3); water.receiveShadow = true;
    this.scene.add(water);
    // faint latitude / longitude grid, like an old map
    const pos = [];
    for (let x = -60; x <= 60; x += 7.5) pos.push(x, 0.06, -32, x, 0.06, 26);
    for (let z = -30; z <= 24; z += 6) pos.push(-62, 0.06, z, 62, 0.06, z);
    const gg = new THREE.BufferGeometry(); gg.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    this.scene.add(new THREE.LineSegments(gg, new THREE.LineBasicMaterial({ color: 0x5fa8d8, transparent: true, opacity: 0.12 })));
  }

  buildOtherLands() { // Greenland, Western Sahara, territories: shown, but not part of the game
    const mat = new THREE.MeshStandardMaterial({ color: 0x55606b, roughness: 0.9 });
    this.map.other.forEach(o => {
      if (!o.polys.length) return;
      const g = new THREE.ExtrudeGeometry(this.shapesOf(o.polys), { depth: 1, bevelEnabled: false }); g.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(g, mat); m.scale.y = 0.12; m.receiveShadow = true;
      m.userData.other = o.name;
      this.scene.add(m);
    });
  }

  buildCountries() {
    const lineMat = new THREE.LineBasicMaterial({ color: 0x08111c, transparent: true, opacity: 0.55 });
    this.countries = this.map.territories.map(T => {
      const g = new THREE.ExtrudeGeometry(this.shapesOf(T.polys), { depth: 1, bevelEnabled: false });
      g.rotateX(-Math.PI / 2);
      const top = new THREE.MeshStandardMaterial({ color: 0x888888, roughness: 0.55 });
      const side = new THREE.MeshStandardMaterial({ color: 0x555555, roughness: 0.8 });
      const mesh = new THREE.Mesh(g, [top, side]);
      mesh.castShadow = mesh.receiveShadow = true; mesh.userData.t = T.id;
      mesh.scale.y = BASE_H;
      mesh.add(new THREE.LineSegments(this.outlineOf(T.polys), lineMat));
      this.scene.add(mesh);
      return { mesh, top, side, color: new THREE.Color(this.map.regionColor(T.region)), h: BASE_H, goal: BASE_H };
    });
    // a clear outline for the selected country
    this.selLine = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffe066, depthTest: false }));
    this.selLine.renderOrder = 20; this.scene.add(this.selLine);
  }

  buildSeaLinks() {
    const mat = new THREE.LineDashedMaterial({ color: 0xcfe9ff, dashSize: 0.35, gapSize: 0.28, transparent: true, opacity: 0.55 });
    this.map.seaLinks.forEach(([a, b, d]) => {
      if (d < 0.45) return; // very short crossings are obvious already
      const A = this.map.territories[a], B = this.map.territories[b];
      // join the two countries at their closest coasts
      const pa = new THREE.Vector3(A.label[0], 0.3, A.label[1]), pb = new THREE.Vector3(B.label[0], 0.3, B.label[1]);
      const arc = (p, q) => {
        const mid = p.clone().add(q).multiplyScalar(0.5); mid.y = 0.6 + p.distanceTo(q) * 0.12;
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(new THREE.QuadraticBezierCurve3(p, mid, q).getPoints(40)), mat);
        line.computeLineDistances(); this.scene.add(line);
      };
      if (Math.abs(pa.x - pb.x) < 60) return arc(pa, pb);
      // crosses the Pacific: leave one edge of the map and come back on the other
      const [w, e] = pa.x < pb.x ? [pa, pb] : [pb, pa], z = (pa.z + pb.z) / 2;
      arc(w, new THREE.Vector3(-64, 0.3, z)); arc(e, new THREE.Vector3(64, 0.3, z));
    });
  }

  buildLabels() { // army-count badges: same size on screen at any zoom
    this.labels = this.map.territories.map(T => {
      const cv = document.createElement("canvas"); cv.width = 128; cv.height = 72;
      const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, sizeAttenuation: false }));
      sp.scale.set(0.036, 0.02, 1); sp.renderOrder = 10; sp.position.set(T.label[0], 1, T.label[1]); sp.visible = false;
      this.scene.add(sp);
      return { sp, cv, tex, n: null, color: null };
    });
  }

  drawLabel(L, n, color) {
    const x = L.cv.getContext("2d");
    x.clearRect(0, 0, 128, 72);
    x.fillStyle = "rgba(8,14,24,0.9)"; x.strokeStyle = color; x.lineWidth = 7;
    x.beginPath(); x.roundRect(6, 6, 116, 60, 30); x.fill(); x.stroke();
    x.fillStyle = "#fff"; x.font = "800 40px Inter, system-ui, sans-serif"; x.textAlign = "center"; x.textBaseline = "middle";
    x.fillText(n, 64, 38);
    L.tex.needsUpdate = true;
  }

  update(S) {
    this.S = S;
    this.map.territories.forEach(T => {
      const C = this.countries[T.id], L = this.labels[T.id];
      const col = S ? S.players[S.owner[T.id]].color : this.map.regionColor(T.region);
      C.color.set(col);
      C.side.color.set(col).multiplyScalar(0.55);
      C.goal = S ? heightFor(S.armies[T.id]) : BASE_H;
      const n = S ? S.armies[T.id] : null;
      if (S && (L.n !== n || L.color !== col)) { this.drawLabel(L, n, col); L.n = n; L.color = col; }
    });
  }

  setHighlight(h) {
    this.hl = { selected: h.selected ?? null, targets: h.targets || new Set(), sources: h.sources || new Set() };
    const t = this.hl.selected;
    if (t == null) { this.selLine.visible = false; return; }
    this.selLine.geometry.dispose();
    this.selLine.geometry = this.outlineOf(this.map.territories[t].polys);
    this.selLine.visible = true;
  }

  flash(t, color) { this.flashes.set(t, { c: new THREE.Color(color), t0: performance.now() }); }

  focus(t) {
    const [x, z] = this.map.territories[t].label;
    this.focusTo = new THREE.Vector3(x, 0, z);
  }

  pick(e) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.ptr.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.ray.setFromCamera(this.ptr, this.camera);
    const hit = this.ray.intersectObjects(this.countries.map(c => c.mesh), false)[0];
    return hit ? hit.object.userData.t : null;
  }

  home() {
    const a = this.el.clientWidth / this.el.clientHeight;
    // step back until the whole world (about 120 wide) fits the screen
    const fitW = 128 / (2 * Math.tan(THREE.MathUtils.degToRad(19)) * a), fitH = 62 / (2 * Math.tan(THREE.MathUtils.degToRad(19)));
    const dist = Math.max(fitW, fitH) * 0.95;
    this.controls.target.set(0, 0, -2);
    this.camera.position.set(0, dist * 0.82, dist * 0.57 - 2);
    this.scene.fog.near = dist + 40; this.scene.fog.far = dist + 160;
  }

  resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    const mode = w / h < 0.8 ? "p" : w / h < 1.4 ? "n" : "w";
    if (mode !== this.mode) { this.mode = mode; this.home(); }
  }

  frame() {
    const time = this.clock.getElapsedTime(), now = performance.now();
    if (this.focusTo) {
      const d = this.focusTo.clone().sub(this.controls.target).multiplyScalar(0.06);
      this.controls.target.add(d); this.camera.position.add(d);
      if (d.length() < 0.01) this.focusTo = null;
    }
    // keep the map on screen
    const t = this.controls.target, cx = THREE.MathUtils.clamp(t.x, -60, 60) - t.x, cz = THREE.MathUtils.clamp(t.z, -30, 24) - t.z;
    if (cx || cz) { t.x += cx; t.z += cz; this.camera.position.x += cx; this.camera.position.z += cz; }
    this.controls.update();

    const p = this.waterPos.array, b = this.waterBase;
    for (let i = 0; i < p.length; i += 3) {
      const x = b[i], z = b[i + 2];
      p[i + 1] = 0.05 * Math.sin(x * 0.3 + time * 1.0) + 0.04 * Math.sin(z * 0.37 - time * 0.8) + 0.025 * Math.sin((x + z) * 0.7 + time * 1.6);
    }
    this.waterPos.needsUpdate = true;

    const { selected, targets, sources } = this.hl;
    const pulse = 0.5 + 0.5 * Math.sin(time * 5);
    const camDist = this.camera.position.distanceTo(this.controls.target);
    const c = new THREE.Color();
    this.countries.forEach((C, i) => {
      c.copy(C.color);
      if (i === selected) c.lerp(WHITE, 0.4);
      else if (targets.has(i)) c.lerp(WHITE, 0.1 + 0.32 * pulse);
      else if (sources.has(i)) c.lerp(WHITE, 0.05 + 0.12 * pulse);
      const f = this.flashes.get(i);
      if (f) { const k = 1 - (now - f.t0) / 700; if (k <= 0) this.flashes.delete(i); else c.lerp(f.c, k * 0.85); }
      if (i === this.hover) c.lerp(WHITE, 0.15);
      C.top.color.copy(c);
      C.h += (C.goal + (i === selected ? 0.15 : 0) - C.h) * 0.12;
      C.mesh.scale.y = C.h;
      // badges: show when zoomed in enough for this country, or when it matters right now
      const L = this.labels[i], T = this.map.territories[i];
      L.sp.position.y = C.h + 0.05;
      L.sp.visible = !!this.S && (T.size / camDist > 0.03 || i === selected || targets.has(i) || i === this.hover);
    });
    if (selected != null) this.selLine.scale.y = this.countries[selected].h;

    this.renderer.render(this.scene, this.camera);
  }
}

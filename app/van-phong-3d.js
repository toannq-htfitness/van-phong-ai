// Văn phòng 3D (Bản 2): thị trấn nhỏ, mỗi phòng là một ngôi nhà hở mái để nhìn thấy nhân sự bên trong.
// Mỗi nhân sự (áo hoodie, mặt phát sáng) là một việc; màu áo theo phòng, màu ba lô theo brand.
// Đang làm → ngồi bàn gõ máy; chờ → xếp hàng ngoài sân; chờ Sếp → xếp hàng sân Nhà Sếp; xong → ra cổng.
// Phòng rảnh → nhân sự ngồi Căng tin. Tony (áo len đen, quần vàng, cốc cà phê) luôn ở nhà Thư ký.
// Bố cục theo lưu đồ (docs/luu-do.md): hàng sau = chiến lược, giữa = Sếp / Tony, trước = sản xuất, ngoài cùng = phát hành.
import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.160.0/+esm";
import { OrbitControls } from "https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/controls/OrbitControls.js/+esm";
import { RoundedBoxGeometry } from "https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/geometries/RoundedBoxGeometry.js/+esm";

const COLS = [-12, -4, 4, 12], ROWS = [-13.5, -4.5, 4.5, 13.5];
const STREETS = ROWS.map((z) => z + 4.5), AVENUES = [-16, -8, 0, 8, 16];
const GATE = new THREE.Vector3(0, 0, 24);
const HW = 5, HD = 4.2, HZ = -1, WALL = 1.5; // nhà: rộng, sâu, lệch về sau trong lô, cao tường
const FRONT = HZ + HD / 2; // mép trước nhà so với tâm lô

// Vị trí (cột, hàng), loại nhà và màu phòng (màu áo nhân sự, biển, mái hiên).
const LAYOUT = {
  "Học kiến thức mới": [0, 0, "work", 0x7d8fc8], "Nghiên cứu": [1, 0, "work", 0x58a1a3], "Lập kế hoạch": [2, 0, "work", 0x9a80c2], _lib: [3, 0, "lib", 0xa27a52],
  _canteen: [0, 1, "rest", 0xc98d4f], "nha-sep": [1, 1, "boss", 0xb5562b], "Thư ký Tony": [2, 1, "tony", 0x7b5a3e], "bao-cao": [3, 1, "work", 0xc6a032],
  "Viết content": [0, 2, "work", 0xdf8f5a], "design-anh": [1, 2, "work", 0xd9788c], Video: [2, 2, "work", 0xcf6a58],
  "Đăng bài": [1, 3, "work", 0x5a8dd0], "Phiếu base": [2, 3, "work", 0x6ca866],
};
const FREE = [[3, 2], [0, 3], [3, 3]];
const BRAND = { HFP: 0x22426a, HFA: 0xe07a1f, HFI: 0x2f8f6a, TLG: 0xb3261e, STEPUP: 0xe8b923, "CA-NHAN": 0x7a6f9b };
const PIN = { "dang-lam": 0x34c77b, cho: 0xa7a29a, "cho-sep": 0xffa726, loi: 0xff4d4d, done: 0x34c77b };
const PAL = {
  light: { bg: 0xf3ede3, ground: 0xd9d3c8, road: 0xbcb6ac, line: 0xf7f3ec, lot: 0xebe2d3, wall: 0xf1e7d6, trim: 0x8b6b4a, floor: 0xd6bf98, cornice: 0x9c958b, grass: 0xb3c49a, leaf: 0x9fb586, hemi: [0xffffff, 0xd8c9ad, 1.25], sun: 1.7 },
  dark: { bg: 0x1d1913, ground: 0x2e2a24, road: 0x3b3731, line: 0x8f887c, lot: 0x4a4339, wall: 0x6e6352, trim: 0x5b4532, floor: 0x7a6548, cornice: 0x5e5850, grass: 0x4f5c40, leaf: 0x56684a, hemi: [0xbfc8e0, 0x3a3024, 1.15], sun: 1.0 },
};
const reduce = matchMedia("(prefers-reduced-motion: reduce)");
const darkQ = matchMedia("(prefers-color-scheme: dark)");
const V = (x, z) => new THREE.Vector3(x, 0, z);
const near = (list, v) => list.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) - 1e-6 ? b : a));

export function mount(el, { onTask, onHouse } = {}) {
  const stage = document.createElement("div"); stage.className = "o3d-stage";
  const labels = document.createElement("div"); labels.className = "o3d-labels";
  el.append(stage, labels);

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  stage.appendChild(renderer.domElement);
  renderer.domElement.setAttribute("role", "img");
  renderer.domElement.setAttribute("aria-label", "Văn phòng 3D: các phòng là những ngôi nhà, nhân sự áo hoodie là các việc đang chạy. Chạm nhân sự để mở việc, chạm nhà để xem danh sách.");

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 1, 0.5, 400);
  const controls = new OrbitControls(camera, renderer.domElement);
  Object.assign(controls, { enableDamping: true, dampingFactor: 0.08, screenSpacePanning: false, minPolarAngle: 0.3, maxPolarAngle: 1.2, minDistance: 10, maxDistance: 110 });

  const hemi = new THREE.HemisphereLight(0xffffff, 0xdddddd, 1.2); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff3e0, 1.6); sun.position.set(-20, 34, 18); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -32, right: 32, top: 32, bottom: -32, near: 1, far: 110 }); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.02;
  scene.add(sun);

  // ---- Vật liệu dùng chung (màu nền đổi theo sáng / tối) ----
  const themed = {};
  const T = (name) => (themed[name] ||= new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }));
  const cache = new Map();
  const M = (color, o = {}) => { const k = color + JSON.stringify(o); if (!cache.has(k)) cache.set(k, new THREE.MeshStandardMaterial({ color, roughness: 0.7, ...o })); return cache.get(k); };
  const sh = (m, cast = true) => { m.castShadow = cast; m.receiveShadow = true; return m; };
  const at = (m, x, y, z) => { m.position.set(x, y, z); return m; };
  const rbox = (w, h, d, mat, r = 0.06) => sh(new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2, h / 2, d / 2)), mat));
  const box = (w, h, d, mat) => sh(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat));
  const ball = (r, mat, seg = 16) => sh(new THREE.Mesh(new THREE.SphereGeometry(r, seg, Math.round(seg * 0.75)), mat));
  const cyl = (rt, rb, h, mat, seg = 14) => sh(new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat));
  const shade = (hex, k) => new THREE.Color(hex).lerp(new THREE.Color(k > 0 ? 0xffffff : 0x000000), Math.abs(k)).getHex();

  // ---- Mặt đất, đường, cây, đèn ----
  const ground = sh(box(40, 0.4, 48, T("ground")), false); at(ground, 0, -0.2, 3); scene.add(ground);
  const roadZ = [-18, ...STREETS];
  for (const z of roadZ) { const r = sh(box(34, 0.04, 2, T("road")), false); at(r, 0, 0.02, z); scene.add(r); for (let x = -15; x <= 15; x += 1.6) { if (AVENUES.some((ax) => Math.abs(ax - x) < 1.2)) continue; const d = box(0.7, 0.02, 0.09, T("line")); d.castShadow = false; at(d, x, 0.05, z); scene.add(d); } }
  for (const x of AVENUES) { const r = sh(box(2, 0.045, 36, T("road")), false); at(r, x, 0.022, 0); scene.add(r); for (let z = -17; z <= 17; z += 1.6) { if (roadZ.some((rz) => Math.abs(rz - z) < 1.2)) continue; const d = box(0.09, 0.02, 0.7, T("line")); d.castShadow = false; at(d, x, 0.05, z); scene.add(d); } }
  { const r = sh(box(2, 0.045, GATE.z - 18, T("road")), false); at(r, 0, 0.022, (GATE.z + 18) / 2); scene.add(r); }
  const gate = new THREE.Group();
  for (const x of [-1.4, 1.4]) gate.add(at(rbox(0.36, 2.6, 0.36, M(0x8b6b4a)), x, 1.3, 0));
  gate.add(at(rbox(3.4, 0.5, 0.42, M(0xb5562b), 0.12), 0, 2.7, 0));
  gate.position.set(0, 0, GATE.z - 0.8); scene.add(gate);
  function tree(x, z, s = 1) {
    const t = new THREE.Group();
    t.add(at(cyl(0.12 * s, 0.16 * s, 0.9 * s, M(0x8b6b4a), 8), 0, 0.45 * s, 0));
    t.add(at(ball(0.75 * s, T("leaf"), 12), 0, 1.35 * s, 0), at(ball(0.55 * s, T("leaf"), 10), 0.35 * s, 1.75 * s, 0.1 * s), at(ball(0.5 * s, T("leaf"), 10), -0.35 * s, 1.65 * s, -0.15 * s));
    t.position.set(x, 0, z); scene.add(t);
  }
  for (const [x, z, s] of [[-18.5, -16, 1.1], [18.5, -16, 1], [-18.5, -6, 0.9], [18.5, 3, 1.1], [-18.5, 10, 1], [18.5, 14, 0.9], [-18.5, 20, 1.1], [18.5, 21, 1], [-5, 21.5, 0.9], [5, 21.5, 1]]) tree(x, z, s);
  const lampMat = M(0xffd48a, { emissive: 0xffc061, emissiveIntensity: 0 });
  for (const x of [-8, 8]) for (const z of STREETS) {
    const l = new THREE.Group(); l.add(at(cyl(0.05, 0.07, 2.4, M(0x6b665e), 8), 0, 1.2, 0), at(ball(0.16, lampMat, 10), 0, 2.45, 0));
    l.position.set(x + 1.15, 0, z - 1.15); scene.add(l);
  }

  // ---- Biển tên (chữ vẽ bằng canvas) ----
  function signTexture(text, bg) {
    const c = document.createElement("canvas"); c.width = 640; c.height = 140;
    const g = c.getContext("2d"), col = "#" + new THREE.Color(bg).getHexString();
    g.fillStyle = col; g.beginPath(); g.roundRect(4, 4, 632, 132, 30); g.fill();
    g.strokeStyle = "rgba(255,255,255,.85)"; g.lineWidth = 6; g.beginPath(); g.roundRect(14, 14, 612, 112, 22); g.stroke();
    let fs = 64; const font = () => `700 ${fs}px system-ui, "Segoe UI", Roboto, sans-serif`; g.font = font();
    while (g.measureText(text).width > 560 && fs > 30) { fs -= 2; g.font = font(); }
    g.fillStyle = "#fff"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(text, 320, 74);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
  }

  // ---- Nhà ----
  const houses = new Map();
  const housePick = [];
  function awning(g, color, w, y, z) {
    const n = 7, sw = w / n;
    for (let i = 0; i < n; i++) { const s = box(sw, 0.06, 0.6, M(i % 2 ? 0xfbf7f0 : color)); s.position.set(-w / 2 + sw * (i + 0.5), y, z + 0.26); s.rotation.x = 0.42; g.add(s); }
    for (let i = 0; i < n; i++) { const f = ball(sw / 2, M(i % 2 ? 0xfbf7f0 : color), 8); f.scale.set(1, 0.5, 0.35); at(f, -w / 2 + sw * (i + 0.5), y - 0.14, z + 0.54); g.add(f); }
  }
  // ---- Nội thất + chỗ làm việc riêng từng phòng ----
  // Mỗi chỗ làm (station): chỗ đứng / ngồi, hướng nhìn, tư thế làm việc, đồ cầm tay, hiệu ứng đồ đạc khi có người làm.
  const BZ = HZ - HD / 2 + 0.12; // mặt trong tường sau (toạ độ trong lô)
  const glowMat = (color) => new THREE.MeshStandardMaterial({ color: 0x2b3440, emissive: color, emissiveIntensity: 0, roughness: 0.4 });
  function chair(g, x, z, color, rot = 0) {
    const c = new THREE.Group(); c.position.set(x, 0.3, z); c.rotation.y = rot; const m = M(shade(color, 0.35));
    c.add(at(rbox(0.48, 0.08, 0.44, m, 0.04), 0, 0.12, 0), at(rbox(0.48, 0.5, 0.08, m, 0.04), 0, 0.38, 0.22), at(cyl(0.03, 0.03, 0.2, M(0x6b665e), 6), 0, -0.02, 0));
    g.add(c);
  }
  function desk(g, x, z, color, kind = "pc") {
    const d = new THREE.Group(); d.position.set(x, 0.3, z); const glow = [];
    d.add(at(rbox(1.15, 0.07, 0.6, M(0xc9a479), 0.03), 0, 0.45, 0));
    for (const [lx, lz] of [[-0.5, -0.22], [0.5, -0.22], [-0.5, 0.22], [0.5, 0.22]]) d.add(at(box(0.05, 0.45, 0.05, M(0x8b6b4a)), lx, 0.22, lz));
    const screen = (sx, w) => {
      d.add(at(rbox(w + 0.08, 0.4, 0.05, M(0x2d2a27), 0.02), sx, 0.78, -0.18), at(box(0.06, 0.14, 0.06, M(0x2d2a27)), sx, 0.55, -0.18));
      const m = glowMat(color); glow.push(m); d.add(at(new THREE.Mesh(new THREE.PlaneGeometry(w, 0.32), m), sx, 0.78, -0.152));
    };
    if (kind === "pc") screen(0, 0.54);
    if (kind === "edit") { screen(-0.29, 0.46); screen(0.29, 0.46); }
    if (kind === "pc" || kind === "edit") d.add(at(rbox(0.4, 0.03, 0.14, M(0xe9e4da), 0.01), 0, 0.5, 0.05));
    if (kind === "write") { // bàn viết: giấy, sổ, ống bút, đèn bàn
      for (let i = 0; i < 3; i++) { const p = box(0.3, 0.012, 0.4, M(0xfbfaf7)); at(p, -0.05 + i * 0.03, 0.495 + i * 0.012, 0.02); p.rotation.y = -0.2 + i * 0.18; d.add(p); }
      d.add(at(rbox(0.26, 0.04, 0.34, M(shade(color, -0.1)), 0.02), 0.36, 0.5, -0.05));
      d.add(at(cyl(0.05, 0.05, 0.14, M(0x6b665e), 10), -0.42, 0.55, -0.16));
      for (const [px, c] of [[-0.44, 0xd9534f], [-0.4, 0x5a8dd0]]) d.add(at(cyl(0.008, 0.008, 0.2, M(c), 5), px, 0.62, -0.16));
      d.add(at(cyl(0.015, 0.015, 0.42, M(0x6b665e), 6), 0.45, 0.7, -0.2));
      const lamp = new THREE.MeshStandardMaterial({ color: 0xf2d68f, emissive: 0xffc861, emissiveIntensity: 0, roughness: 0.5, side: THREE.DoubleSide });
      glow.push(lamp); const sh2 = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.14, 12, 1, true), lamp); at(sh2, 0.4, 0.9, -0.15); sh2.rotation.z = 0.5; d.add(sh2);
    }
    g.add(d); chair(g, x, z + 0.62, color);
    return (on, now) => glow.forEach((m) => { m.emissiveIntensity = on ? 0.85 + Math.sin(now / 180) * 0.1 : 0; });
  }
  function easel(g, x, z, color) { // giá vẽ + tranh dần hiện màu khi đang vẽ
    const e = new THREE.Group(); e.position.set(x, 0.24, z);
    for (const [lx, lz, rx, rz] of [[-0.3, 0.12, -0.12, 0.12], [0.3, 0.12, -0.12, -0.12], [0, -0.25, 0.25, 0]]) { const l = box(0.05, 1.5, 0.05, M(0x8b6b4a)); at(l, lx, 0.75, lz); l.rotation.set(rx, 0, rz); e.add(l); }
    const cv = new THREE.Group(); cv.position.set(0, 1.12, 0.12); cv.rotation.x = -0.14; e.add(cv);
    cv.add(rbox(0.9, 0.68, 0.04, M(0xfbfaf7), 0.02));
    const blobs = [[color, -0.18, 0.08, 0.17], [0x7d8fc8, 0.16, 0.12, 0.13], [0xf0d27a, 0.05, -0.15, 0.15], [0x6ca866, -0.24, -0.18, 0.09]].map(([c, bx, by, r]) => {
      const m = new THREE.MeshStandardMaterial({ color: c, transparent: true, opacity: 0.35, roughness: 0.8 });
      cv.add(at(new THREE.Mesh(new THREE.CircleGeometry(r, 18), m), bx, by, 0.025)); return m;
    });
    e.add(at(box(0.8, 0.04, 0.12, M(0x8b6b4a)), 0, 0.74, 0.16));
    g.add(e);
    const pal = new THREE.Group(); pal.position.set(x + 0.62, 0.24, z + 0.35);
    pal.add(at(cyl(0.16, 0.16, 0.5, M(0x8b6b4a), 10), 0, 0.25, 0), at(cyl(0.2, 0.2, 0.03, M(0xe9dcc4), 14), 0, 0.52, 0));
    [0xd9534f, 0x5a8dd0, 0xf0d27a, 0x6ca866].forEach((c, i) => pal.add(at(ball(0.035, M(c), 6), Math.cos(i * 1.6) * 0.1, 0.55, Math.sin(i * 1.6) * 0.1)));
    g.add(pal);
    return (on, now) => blobs.forEach((m, i) => { m.opacity = on ? 0.3 + 0.7 * Math.min(1, Math.max(0, ((now / 2600 + i * 0.22) % 1.6) - 0.1)) : 0.35; });
  }
  function wallBoard(g, x, type, color) { // bảng trên tường sau: ghim điều tra / kanban / biểu đồ
    const b = new THREE.Group(); b.position.set(x, 1.05, BZ + 0.03); g.add(b);
    b.add(rbox(1.7, 1.0, 0.05, M(type === "cork" ? 0xc8a27a : 0xfbfaf7), 0.03));
    b.add(at(box(1.76, 0.05, 0.08, M(0x8b6b4a)), 0, -0.52, 0.02));
    if (type === "cork") {
      const pts = [[-0.55, 0.25], [0.1, 0.3], [0.55, 0.15], [-0.35, -0.2], [0.3, -0.25]];
      pts.forEach(([px, py], i) => { b.add(at(box(0.26, 0.2, 0.01, M([0xfbfaf7, 0xf0d27a, 0xfbfaf7, 0xe7a8a0, 0xfbfaf7][i])), px, py, 0.03), at(ball(0.03, M(0xd9534f), 6), px, py + 0.07, 0.045)); });
      const line = new THREE.BufferGeometry().setFromPoints([0, 3, 1, 4, 2].map((i) => new THREE.Vector3(pts[i][0], pts[i][1] + 0.07, 0.05)));
      b.add(new THREE.Line(line, new THREE.LineBasicMaterial({ color: 0xc0392b })));
      const lens = new THREE.Group(); lens.add(new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.015, 6, 16), M(0x6b665e)), at(new THREE.Mesh(new THREE.CircleGeometry(0.08, 14), M(0xbfe3f0, { transparent: true, opacity: 0.5 })), 0, 0, 0));
      b.add(at(lens, 0, 0, 0.09));
      return (on, now) => { lens.visible = on; if (on) lens.position.set(Math.sin(now / 900) * 0.5, Math.cos(now / 700) * 0.25, 0.09); };
    }
    if (type === "kanban") {
      for (const cx of [-0.28, 0.28]) b.add(at(box(0.015, 0.85, 0.01), cx, 0, 0.03));
      const notes = [];
      [[-0.56, 0.25, 0xf0d27a], [-0.56, -0.05, 0xe7a8a0], [0, 0.25, 0xb3c49a], [0.56, 0.25, 0xf0d27a], [0.56, -0.05, 0xb3c49a]].forEach(([nx, ny, c]) => b.add(at(box(0.22, 0.2, 0.01, M(c)), nx, ny, 0.035)));
      const mover = at(box(0.22, 0.2, 0.012, M(color)), -0.56, -0.32, 0.04); b.add(mover); notes.push(mover);
      return (on, now) => { const k = on ? (now / 3000) % 1 : 0; mover.position.x = -0.56 + Math.min(1, k * 1.3) * 1.12; };
    }
    // biểu đồ cột tăng dần khi đang làm báo cáo
    const bars = [0.3, 0.5, 0.42, 0.7].map((h, i) => { const m = box(0.22, 1, 0.02, M([color, shade(color, 0.3), color, 0x6ca866][i])); m.castShadow = false; at(m, -0.5 + i * 0.33, -0.4, 0.035); b.add(m); m.userData.h = h; return m; });
    b.add(at(box(1.4, 0.015, 0.01, M(0x6b665e)), 0, -0.4, 0.03));
    return (on, now) => bars.forEach((m, i) => { const h = m.userData.h * (on ? 0.55 + 0.45 * Math.abs(Math.sin(now / 1400 + i * 0.7)) : 1); m.scale.y = h; m.position.y = -0.4 + h / 2; });
  }
  function shelf(g, x, z) {
    const s = new THREE.Group(); s.position.set(x, 0.24, z);
    s.add(at(rbox(2, 1.6, 0.5, M(0x8b6b4a), 0.04), 0, 0.8, 0));
    const books = [0x7d8fc8, 0xdf8f5a, 0x6ca866, 0xd9788c, 0xc6a032, 0x58a1a3];
    for (let r = 0; r < 3; r++) for (let b = 0; b < 8; b++) s.add(at(box(0.18, 0.36, 0.36, M(books[(r * 3 + b) % 6])), -0.75 + b * 0.21, 0.3 + r * 0.5, 0.08));
    g.add(s);
  }
  function ringLight(g, x, z, color) { // giá điện thoại + đèn vòng để quay / đăng bài
    const r = new THREE.Group(); r.position.set(x, 0.24, z); g.add(r);
    r.add(at(cyl(0.025, 0.03, 1.4, M(0x6b665e), 6), 0, 0.7, 0), at(cyl(0.25, 0.25, 0.03, M(0x6b665e), 12), 0, 0.02, 0));
    const lm = new THREE.MeshStandardMaterial({ color: 0xfbfaf7, emissive: 0xfff3d6, emissiveIntensity: 0 });
    r.add(at(new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.035, 8, 24), lm), 0, 1.45, 0), at(rbox(0.1, 0.18, 0.02, M(0x2d2a27), 0.01), 0, 1.45, 0.01));
    const plane = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.22, 3), M(0xfbfaf7)); plane.rotation.x = Math.PI / 2; plane.scale.set(1, 1, 0.25); plane.visible = false; g.add(plane);
    return (on, now) => {
      lm.emissiveIntensity = on ? 1.2 : 0; plane.visible = on;
      if (on) { const k = (now / 2200) % 1; plane.position.set(x + Math.sin(k * 6) * 0.3, 1.6 + k * 2.2, z + 0.6 + k * 2.5); }
    };
  }
  function furnish(g, info, key, kind, color) {
    const S = (lx, lz, tx, tz, pose, seated, prop, anim) => info.stations.push({ pos: V(info.pos.x + lx, info.pos.z + lz), look: V(info.pos.x + tx, info.pos.z + tz), pose, seated, prop, anim });
    const dz = HZ - 0.55;
    const deskSt = (x, k = "pc", pose = "type", prop = null) => S(x, dz + 0.62, x, dz - 1, pose, true, prop, desk(g, x, dz, color, k));
    const boardSt = (type, prop) => { const a = wallBoard(g, -1.3, type, color); S(-1.3, BZ + 1.0, -1.3, BZ - 1, "point", false, prop, a); deskSt(0.35); deskSt(1.6); };
    if (key === "Viết content") { deskSt(-1.45, "write", "write", "pen"); deskSt(0, "write", "write", "pen"); deskSt(1.45, "pc", "type"); for (const [px, pz] of [[-0.7, -0.4], [0.8, -0.2], [-1.9, 0.2]]) g.add(at(ball(0.07, M(0xfbfaf7), 6), px, 0.33, pz)); return; }
    if (key === "design-anh") { for (const x of [-1.45, 0, 1.45]) S(x, -1.15, x, -2.5, "paint", false, "brush", easel(g, x, -2.0, color)); return; }
    if (key === "Video") { // trường quay: phông, 2 đèn softbox, máy quay trên chân, bàn dựng 2 màn hình
      g.add(at(rbox(2.5, 1.45, 0.05, M(0xa9bf92), 0.03), -0.95, 0.24 + 0.75, BZ + 0.03), at(box(2.5, 0.02, 1.0, M(0xa9bf92)), -0.95, 0.31, BZ + 0.5));
      const soft = new THREE.MeshStandardMaterial({ color: 0xfbfaf7, emissive: 0xfff3d6, emissiveIntensity: 0 });
      for (const [sx, sz, ry] of [[-2.0, -1.2, 0.9], [0.55, -2.55, -0.6]]) {
        const l = new THREE.Group(); l.position.set(sx, 0.24, sz); l.rotation.y = ry; g.add(l);
        l.add(at(cyl(0.025, 0.03, 1.3, M(0x6b665e), 6), 0, 0.65, 0), at(rbox(0.5, 0.4, 0.28, M(0x2d2a27), 0.04), 0, 1.4, 0), at(new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.34), soft), 0, 1.4, 0.15));
      }
      const cam = new THREE.Group(); cam.position.set(0.3, 0.24, -0.75); cam.rotation.y = Math.atan2(-1.2, -1.5); g.add(cam);
      for (const a of [0, 2.1, 4.2]) { const l = box(0.03, 1.1, 0.03, M(0x2d2a27)); at(l, Math.sin(a) * 0.15, 0.53, Math.cos(a) * 0.15); l.rotation.set(Math.cos(a) * 0.25, 0, -Math.sin(a) * 0.25); cam.add(l); }
      cam.add(at(rbox(0.3, 0.24, 0.42, M(0x2d2a27), 0.04), 0, 1.15, 0));
      const lens = cyl(0.08, 0.1, 0.18, M(0x444038), 12); lens.rotation.x = Math.PI / 2; at(lens, 0, 1.15, 0.28); cam.add(lens);
      const rec = new THREE.MeshStandardMaterial({ color: 0x5a1a1a, emissive: 0xff2a2a, emissiveIntensity: 0 }); cam.add(at(ball(0.035, rec, 8), 0.1, 1.3, 0.1));
      const clap = new THREE.Group(); clap.position.set(-2.0, 0.33, 0.6); clap.rotation.y = 0.4; g.add(clap);
      clap.add(rbox(0.32, 0.03, 0.24, M(0x2d2a27), 0.01)); for (let i = 0; i < 3; i++) clap.add(at(box(0.05, 0.035, 0.24, M(0xfbfaf7)), -0.1 + i * 0.1, 0.01, 0));
      S(-0.95, BZ + 0.75, 0.3, -0.75, "talk", false, null, (on) => { soft.emissiveIntensity = on ? 1.3 : 0; });
      S(0.55, -0.2, -0.95, BZ + 0.75, "camera", false, null, (on, now) => { rec.emissiveIntensity = on && Math.sin(now / 300) > 0 ? 2 : 0; });
      S(1.6, dz + 0.62, 1.6, dz - 1, "type", true, null, desk(g, 1.6, dz, color, "edit"));
      return;
    }
    if (key === "Nghiên cứu") return boardSt("cork", "glass");
    if (key === "Lập kế hoạch") return boardSt("kanban", "pen");
    if (key === "bao-cao") return boardSt("chart", "pen");
    if (key === "Học kiến thức mới") { // giá sách + bàn đọc tròn
      shelf(g, -1.2, BZ + 0.3); S(-1.2, BZ + 1.05, -1.2, BZ - 1, "browse", false, null, null);
      g.add(at(cyl(0.55, 0.55, 0.06, M(0xc9a479), 18), 0.95, 0.85, -1.3), at(cyl(0.05, 0.07, 0.6, M(0x6b665e), 8), 0.95, 0.55, -1.3));
      for (const [cx, rot] of [[0.1, -Math.PI / 2], [1.8, Math.PI / 2]]) {
        chair(g, cx, -1.3, color, rot);
        const bk = new THREE.Group(); bk.position.set(0.95 + (cx < 1 ? -0.28 : 0.28), 0.9, -1.3); bk.rotation.y = rot;
        bk.add(at(box(0.18, 0.02, 0.24, M(0xfbfaf7)), -0.09, 0, 0), at(box(0.18, 0.02, 0.24, M(0xfbfaf7)), 0.09, 0, 0), at(box(0.38, 0.015, 0.26, M(color)), 0, -0.012, 0)); g.add(bk);
        S(cx, -1.3, 0.95, -1.3, "read", true, null, null);
      }
      return;
    }
    if (key === "Đăng bài") { for (const x of [-1.45, 0]) S(x, -1.25, x, -2.6, "phone", false, "phone", ringLight(g, x, -2.15, color)); deskSt(1.45); return; }
    if (key === "Phiếu base") { // quầy duyệt phiếu + tủ hồ sơ
      g.add(at(rbox(2.9, 0.62, 0.6, M(0xa27a52), 0.04), -0.75, 0.55, -2.2), at(rbox(3.0, 0.06, 0.7, M(0xf1e7d6), 0.03), -0.75, 0.89, -2.2));
      for (const [px, n] of [[-1.9, 6], [-0.75, 3], [0.35, 8]]) for (let i = 0; i < n; i++) g.add(at(box(0.3, 0.012, 0.4, M(i % 3 ? 0xfbfaf7 : 0xf0d27a)), px, 0.93 + i * 0.014, -2.2));
      const cab = new THREE.Group(); cab.position.set(1.7, 0.24, -2.45); g.add(cab);
      cab.add(at(rbox(0.8, 1.35, 0.6, M(0x9c958b), 0.04), 0, 0.68, 0));
      const drawers = [0.3, 0.7, 1.1].map((y) => { const d = new THREE.Group(); d.position.set(0, y, 0.31); d.add(rbox(0.7, 0.34, 0.04, M(0xb4ada3), 0.02), at(box(0.2, 0.03, 0.04, M(0x6b665e)), 0, 0.05, 0.03)); cab.add(d); return d; });
      for (const x of [-1.4, -0.1]) S(x, -1.5, x, -2.6, "stamp", false, "stamp", null);
      S(1.7, -1.55, 1.7, -2.6, "file", false, null, (on, now) => { drawers[1].position.z = 0.31 + (on ? 0.25 + Math.sin(now / 700) * 0.15 : 0); });
      return;
    }
    if (kind === "tony") { deskSt(-1.45); deskSt(0); return; }
    for (const x of [-1.45, 0, 1.45]) deskSt(x);
  }
  // Đồ cầm tay khi làm: bút, cọ, điện thoại, con dấu, kính lúp.
  function makeProp(type) {
    const g = new THREE.Group();
    if (type === "pen" || type === "brush") {
      const s = cyl(0.018, 0.018, 0.3, M(type === "brush" ? 0x8b6b4a : 0x2d2a27), 6); s.rotation.x = Math.PI / 2; at(s, 0, 0, 0.12); g.add(s);
      g.add(at(ball(type === "brush" ? 0.035 : 0.02, M(type === "brush" ? 0xdf8f5a : 0x5a8dd0), 6), 0, 0, 0.28));
    }
    if (type === "phone") { g.add(rbox(0.14, 0.03, 0.25, M(0x2d2a27), 0.012)); g.add(at(new THREE.Mesh(new THREE.PlaneGeometry(0.12, 0.22), M(0x8fd3ff, { emissive: 0x5ab8ff, emissiveIntensity: 0.9 })), 0, 0.017, 0)); g.children[1].rotation.x = -Math.PI / 2; at(g, 0, 0, 0.1); }
    if (type === "stamp") { const h = cyl(0.035, 0.045, 0.16, M(0x7b5a3e), 8); at(h, 0, 0.02, 0.06); g.add(h, at(rbox(0.16, 0.05, 0.12, M(0xd9534f), 0.015), 0, -0.07, 0.06)); }
    if (type === "glass") { const r = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.014, 6, 14), M(0x6b665e)); at(r, 0, 0, 0.2); g.add(r, at(cyl(0.015, 0.015, 0.14, M(0x7b5a3e), 6), 0, 0, 0.08)); g.children[1].rotation.x = Math.PI / 2; }
    return g;
  }
  // Tư thế làm việc theo loại chỗ làm (tay trái arms[0], tay phải arms[1]).
  function workPose(p, kind, t, still) {
    const L = p.arms[0], R = p.arms[1], hd = p.head, k = still ? 0 : 1, sn = Math.sin, cs = Math.cos;
    L.rotation.set(0, 0, -0.12); R.rotation.set(0, 0, 0.12); hd.rotation.set(0, 0, 0);
    if (kind === "type") { L.rotation.x = -1.25 + sn(t * 9) * 0.12 * k; R.rotation.x = -1.25 + cs(t * 10) * 0.12 * k; }
    else if (kind === "write") { L.rotation.x = -1.0; R.rotation.x = -1.15 + sn(t * 6) * 0.08 * k; R.rotation.z = 0.12 + sn(t * 12) * 0.12 * k; hd.rotation.x = 0.32; }
    else if (kind === "read") { L.rotation.set(-0.95, 0, -0.35); R.rotation.set(-0.95, 0, 0.35); hd.rotation.x = 0.35; hd.rotation.y = sn(t * 0.7) * 0.15 * k; }
    else if (kind === "paint") { R.rotation.x = -1.75 + sn(t * 4) * 0.25 * k; R.rotation.z = 0.12 + sn(t * 2.5) * 0.25 * k; L.rotation.set(-0.7, 0, -0.3); hd.rotation.z = sn(t * 0.8) * 0.08 * k; }
    else if (kind === "point") { R.rotation.x = -2.2 + sn(t * 2) * 0.15 * k; R.rotation.z = 0.25 + sn(t * 1.3) * 0.15 * k; hd.rotation.x = -0.15; hd.rotation.y = sn(t * 0.9) * 0.15 * k; }
    else if (kind === "talk") { L.rotation.set(-0.6 + sn(t * 3) * 0.4 * k, 0, -0.35); R.rotation.set(-0.6 + sn(t * 3 + 1.6) * 0.4 * k, 0, 0.35); hd.rotation.y = sn(t * 1.3) * 0.25 * k; hd.rotation.x = sn(t * 5) * 0.05 * k; }
    else if (kind === "camera") { L.rotation.set(-1.35, 0, -0.25); R.rotation.set(-1.35, 0, 0.25); hd.rotation.x = 0.12; hd.rotation.y = sn(t * 0.6) * 0.1 * k; }
    else if (kind === "phone") { L.rotation.set(-1.55, 0, -0.3); R.rotation.set(-1.55 + sn(t * 12) * 0.03 * k, 0, 0.3); hd.rotation.x = 0.35; }
    else if (kind === "stamp") { L.rotation.x = -1.0; R.rotation.x = -1.35 + Math.abs(sn(t * 4)) * 0.7 * k; hd.rotation.x = 0.3; }
    else if (kind === "browse") { R.rotation.x = -2.5 + sn(t * 1.5) * 0.2 * k; L.rotation.x = -0.3; hd.rotation.x = -0.3; hd.rotation.y = sn(t * 0.8) * 0.2 * k; }
    else if (kind === "file") { L.rotation.x = -1.2 + sn(t * 2) * 0.15 * k; R.rotation.x = -1.2 + sn(t * 2) * 0.15 * k; hd.rotation.x = 0.2; }
  }
  function plant(g, x, z, s = 1) {
    g.add(at(cyl(0.16 * s, 0.12 * s, 0.28 * s, M(0xb07a52), 10), x, 0.32 + 0.14 * s, z));
    g.add(at(ball(0.26 * s, T("leaf"), 10), x, 0.32 + 0.42 * s, z));
  }
  function makeSign(g, w, y, z) {
    const s = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 0.219), new THREE.MeshBasicMaterial({ transparent: true }));
    at(s, 0, y, z); s.rotation.x = -0.55; g.add(s);
    for (const sx of [-w / 3, w / 3]) g.add(at(box(0.06, y - 0.18 - WALL, 0.06, M(0x6b665e)), sx, (y + 0.18 + WALL) / 2 - 0.2, z - 0.1));
    return s;
  }
  function buildHouse(key, kind, color, col, row) {
    const x = COLS[col], z = ROWS[row], g = new THREE.Group(); g.position.set(x, 0, z);
    g.add(at(rbox(6, 0.18, 7, T("lot"), 0.3), 0, 0.09, 0));
    for (const sx of [-1, 1]) { // luống cây trước sân
      g.add(at(rbox(1.5, 0.12, 0.7, T("grass"), 0.1), sx * 2.1, 0.22, 3.0));
      g.add(at(ball(0.32, T("leaf"), 10), sx * 2.4, 0.42, 3.0), at(ball(0.26, T("leaf"), 10), sx * 1.85, 0.38, 2.95));
      for (let i = 0; i < 3; i++) g.add(at(ball(0.07, M([0xe7a8a0, 0xf0d27a, 0xffffff][i]), 6), sx * (1.6 + i * 0.35), 0.38, 3.25));
    }
    const info = { key, kind, color, g, pos: V(x, z), stations: [], seats: [], busy: false };
    if (kind === "rest") {
      // Căng tin: quầy cà phê + 2 bàn tròn có ô che.
      g.add(at(rbox(4.6, 0.95, 0.9, M(0xa27a52), 0.08), 0, 0.65, -2.2), at(rbox(4.8, 0.08, 1.05, M(0xf1e7d6), 0.04), 0, 1.15, -2.2));
      g.add(at(rbox(0.5, 0.55, 0.4, M(0x3a3633), 0.06), -1.4, 1.45, -2.3), at(cyl(0.08, 0.07, 0.16, M(0xffffff), 10), -1.0, 1.28, -2.1));
      awning(g, color, 4.8, 2.15, -2.6);
      for (const px of [-2.35, 2.35]) g.add(at(box(0.12, 2.2, 0.12, M(0x8b6b4a)), px, 1.1, -2.6));
      info.sign = makeSign(g, 3.6, 2.95, -2.75);
      for (const tx of [-1.35, 1.35]) {
        g.add(at(cyl(0.6, 0.6, 0.06, M(0xf1e7d6), 18), tx, 0.85, 0.8), at(cyl(0.05, 0.07, 0.6, M(0x6b665e), 8), tx, 0.52, 0.8));
        g.add(at(cyl(0.03, 0.03, 2.2, M(0x6b665e), 6), tx, 1.9, 0.8));
        g.add(at(sh(new THREE.Mesh(new THREE.ConeGeometry(0.7, 0.3, 8, 1, true), M(color, { side: THREE.DoubleSide }))), tx, 3.0, 0.8));
        for (let k = 0; k < 4; k++) {
          const a = k * Math.PI / 2 + Math.PI / 4, sx = tx + Math.cos(a) * 0.95, sz = 0.8 + Math.sin(a) * 0.95;
          info.seats.push({ p: V(x + sx, z + sz), face: V(x + tx, z + 0.8) });
          g.add(at(cyl(0.2, 0.2, 0.08, M(0xc9a479), 10), sx, 0.46, sz), at(cyl(0.04, 0.04, 0.3, M(0x6b665e), 6), sx, 0.3, sz));
        }
      }
    } else {
      g.add(at(box(HW, 0.12, HD, T("floor")), 0, 0.24, HZ));
      g.add(at(box(HW, WALL, 0.2, T("wall")), 0, 0.18 + WALL / 2, HZ - HD / 2 + 0.1));
      for (const sx of [-1, 1]) g.add(at(box(0.2, WALL, HD, T("wall")), sx * (HW / 2 - 0.1), 0.18 + WALL / 2, HZ));
      g.add(at(box(HW + 0.2, 0.18, 0.34, T("cornice")), 0, 0.18 + WALL + 0.09, HZ - HD / 2 + 0.1));
      for (const sx of [-1, 1]) g.add(at(box(0.34, 0.18, HD + 0.2, T("cornice")), sx * (HW / 2 - 0.1), 0.18 + WALL + 0.09, HZ));
      for (const sx of [-1, 1]) { // cột, tường thấp phía trước để nhìn vào trong
        g.add(at(box(0.22, WALL + 0.18, 0.22, T("trim")), sx * (HW / 2 - 0.1), 0.18 + (WALL + 0.18) / 2, FRONT));
        g.add(at(box(1.5, 0.55, 0.16, T("wall")), sx * 1.6, 0.18 + 0.27, FRONT));
        g.add(at(box(1.6, 0.06, 0.24, T("trim")), sx * 1.6, 0.18 + 0.57, FRONT));
      }
      g.add(at(box(HW, 0.22, 0.24, T("trim")), 0, 0.18 + WALL + 0.07, FRONT));
      awning(g, color, HW - 0.2, 0.18 + WALL - 0.12, FRONT);
      info.sign = makeSign(g, 4.2, 0.18 + WALL + 0.75, FRONT - 0.05);
      info.signFixed = { boss: "Nhà Sếp", lib: "Thư viện", tony: "Thư ký Tony" }[kind] || null;
      g.add(at(rbox(1, 0.6, 0.05, M(shade(color, 0.55)), 0.03), -1.4, 1.2, HZ - HD / 2 + 0.22), at(rbox(0.6, 0.6, 0.05, M(shade(color, 0.2)), 0.03), 1.6, 1.15, HZ - HD / 2 + 0.22));
      plant(g, HW / 2 - 0.5, FRONT - 0.5, 1);
      if (kind === "work" || kind === "tony") furnish(g, info, key, kind, color);
      if (kind === "tony") {
        g.add(at(rbox(0.6, 0.9, 0.5, M(0x3a3633), 0.06), 1.6, 0.7, HZ - 1.4), at(cyl(0.07, 0.06, 0.12, M(0xffffff), 10), 1.6, 1.22, HZ - 1.25));
        info.tonySpot = V(x + 1.6, z + HZ - 0.5);
      }
      if (kind === "boss") {
        g.add(at(rbox(2.2, 0.09, 0.95, M(0x8b6b4a), 0.04), 0, 0.98, HZ - 0.6), at(rbox(2.0, 0.62, 0.8, M(0x7b5a3e), 0.05), 0, 0.62, HZ - 0.6));
        g.add(at(rbox(0.9, 0.12, 0.8, M(0xb5562b), 0.05), 0, 0.62, HZ + 0.35), at(rbox(0.9, 1.0, 0.14, M(0xb5562b), 0.06), 0, 1.0, HZ + 0.7));
        g.add(at(rbox(0.5, 0.34, 0.04, M(0x2d2a27), 0.02), -0.5, 1.22, HZ - 0.85));
        const flag = new THREE.Group(); flag.add(at(cyl(0.03, 0.03, 1.4, M(0x6b665e), 6), 0, 0.7, 0), at(box(0.5, 0.3, 0.02, M(0xb5562b)), 0.26, 1.22, 0));
        flag.position.set(-HW / 2 + 0.5, 0.24, HZ - HD / 2 + 0.5); g.add(flag);
      }
      if (kind === "lib") {
        for (const sx of [-1.2, 1.2]) shelf(g, sx, HZ - HD / 2 + 0.45);
        g.add(at(cyl(0.6, 0.6, 0.06, M(0xc9a479), 16), 0, 0.85, HZ + 0.6), at(cyl(0.06, 0.08, 0.55, M(0x6b665e), 8), 0, 0.55, HZ + 0.6));
      }
    }
    g.traverse((m) => { if (m.isMesh) { m.userData.houseKey = key; housePick.push(m); } });
    scene.add(g);
    const lbl = document.createElement("button"); lbl.type = "button"; lbl.className = "o3d-lbl"; lbl.dataset.house = key; lbl.hidden = true;
    lbl.addEventListener("click", () => onHouse && onHouse(key)); labels.appendChild(lbl);
    Object.assign(info, { lbl, labelY: kind === "rest" ? 3.7 : 3.4, labelZ: kind === "rest" ? -2.6 : FRONT });
    houses.set(key, info); return info;
  }
  function park(col, row) { // lô trống: công viên nhỏ
    const x = COLS[col], z = ROWS[row], g = new THREE.Group(); g.position.set(x, 0, z);
    g.add(at(rbox(6, 0.18, 7, T("lot"), 0.3), 0, 0.09, 0), at(rbox(5, 0.1, 5.8, T("grass"), 0.4), 0, 0.2, 0));
    g.add(at(rbox(1.4, 0.08, 0.45, M(0xa27a52), 0.03), 0, 0.55, 1.6), at(rbox(1.4, 0.4, 0.08, M(0xa27a52), 0.03), 0, 0.78, 1.38));
    for (const bx of [-0.6, 0.6]) g.add(at(box(0.08, 0.35, 0.4, M(0x6b665e)), bx, 0.36, 1.6));
    scene.add(g); tree(x - 1.4, z - 1.5, 1.1); tree(x + 1.5, z - 0.8, 0.9);
  }

  // ---- Nhân sự áo hoodie ----
  const people = new Map();
  const peoplePick = [];
  const faceMat = new THREE.MeshStandardMaterial({ color: 0xffd36b, emissive: 0xffb52e, emissiveIntensity: 0.9, roughness: 0.25 });
  function hoodie(color, pack) {
    const g = new THREE.Group(), hips = new THREE.Group(); hips.position.y = 0.55; g.add(hips);
    const cloth = M(color, { roughness: 0.9 }), dark = M(shade(color, -0.18), { roughness: 0.9 }), pants = M(0xe6e0d6, { roughness: 0.9 }), shoe = M(0xfbfaf7, { roughness: 0.6 });
    const legs = [-1, 1].map((s) => { const l = new THREE.Group(); l.position.set(s * 0.13, 0, 0); l.add(at(sh(new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.26, 4, 10), pants)), 0, -0.2, 0), at(rbox(0.21, 0.14, 0.34, shoe, 0.06), 0, -0.45, 0.05)); hips.add(l); return l; });
    const torso = sh(new THREE.Mesh(new THREE.CapsuleGeometry(0.27, 0.22, 6, 14), cloth)); at(torso, 0, 0.3, 0); torso.scale.set(1, 1, 0.85); hips.add(torso);
    hips.add(at(rbox(0.3, 0.12, 0.06, dark, 0.03), 0, 0.2, 0.22));
    const arms = [-1, 1].map((s) => { const a = new THREE.Group(); a.position.set(s * 0.31, 0.44, 0); a.rotation.z = s * 0.12; a.add(at(sh(new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 0.26, 4, 10), cloth)), 0, -0.19, 0), at(ball(0.075, M(0xf4efe6), 10), 0, -0.4, 0)); hips.add(a); return a; });
    const head = new THREE.Group(); head.position.y = 0.88; hips.add(head);
    const hood = ball(0.4, cloth, 20); hood.scale.set(1, 0.96, 0.95); head.add(hood);
    const face = new THREE.Mesh(new THREE.SphereGeometry(0.3, 18, 14), faceMat); face.scale.set(1, 0.92, 0.5); at(face, 0, 0, 0.25); head.add(face);
    for (const ex of [-0.1, 0.1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), M(0x5a3a12)); e.scale.set(0.8, 1.35, 0.5); at(e, ex, 0.03, 0.415); head.add(e); }
    head.add(at(new THREE.Mesh(new THREE.TorusGeometry(0.31, 0.04, 8, 24), cloth), 0, 0, 0.27));
    hips.add(at(rbox(0.36, 0.42, 0.17, M(pack), 0.08), 0, 0.33, -0.27));
    const pinMat = new THREE.MeshStandardMaterial({ color: PIN.cho, emissive: PIN.cho, emissiveIntensity: 0.9 });
    const pin = at(new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), pinMat), 0, 2.02, 0); g.add(pin);
    g.scale.setScalar(1.25);
    return { g, hips, legs, arms, head, pinMat, pin };
  }
  function addPerson(id, color, pack, pos) {
    const p = hoodie(color, pack);
    Object.assign(p, { id, path: [], phase: Math.random() * 6, house: null, spot: pos.clone(), face: 0, mode: "cho", seated: false });
    p.g.position.copy(pos);
    p.g.traverse((m) => { if (m.isMesh) { m.userData.taskId = id; peoplePick.push(m); } });
    scene.add(p.g); people.set(id, p); return p;
  }
  function removePerson(p) {
    scene.remove(p.g); people.delete(p.id);
    for (let i = peoplePick.length - 1; i >= 0; i--) if (peoplePick[i].userData.taskId === p.id) peoplePick.splice(i, 1);
  }
  function dropProp(p) { if (p.prop) { p.arms[1].remove(p.prop); p.prop = null; } }
  function sit(p, on) {
    p.seated = on;
    p.hips.position.y = on ? 0.5 : 0.55;
    p.legs.forEach((l) => { l.rotation.x = on ? -1.45 : 0; });
  }

  // ---- Tony: áo len đen, quần vàng, cốc cà phê ----
  let tony = null;
  function buildTony() {
    const g = new THREE.Group(), skin = M(0xf6d8c2, { roughness: 0.6 }), sweater = M(0x2b2a29, { roughness: 0.95 }), hair = M(0x2a211c, { roughness: 0.8 });
    const legs = [-1, 1].map((s) => { const l = new THREE.Group(); l.position.set(s * 0.15, 0.6, 0); l.add(at(cyl(0.15, 0.17, 0.55, M(0xd9a441, { roughness: 0.95 }), 12), 0, -0.28, 0), at(rbox(0.16, 0.08, 0.24, M(0xfbfaf7), 0.04), 0, -0.56, 0.04)); g.add(l); return l; });
    const body = sh(new THREE.Mesh(new THREE.CapsuleGeometry(0.33, 0.25, 6, 14), sweater)); at(body, 0, 0.88, 0); body.scale.set(1.05, 1, 0.85); g.add(body);
    const armL = new THREE.Group(); armL.position.set(-0.36, 1.08, 0); armL.rotation.z = 0.15;
    armL.add(at(sh(new THREE.Mesh(new THREE.CapsuleGeometry(0.1, 0.3, 4, 10), sweater)), 0, -0.22, 0), at(ball(0.07, skin, 10), 0, -0.45, 0)); g.add(armL);
    // kẹp hồ sơ của thư ký (cầm tay trái)
    const clip = new THREE.Group(); clip.position.set(0.02, -0.5, 0.1); clip.rotation.set(0.2, 0, 0);
    clip.add(rbox(0.24, 0.32, 0.02, M(0x8b6b4a), 0.01), at(box(0.2, 0.26, 0.005, M(0xfbfaf7)), 0, -0.01, 0.013), at(box(0.1, 0.03, 0.02, M(0x6b665e)), 0, 0.15, 0.015));
    armL.add(clip);
    const armR = new THREE.Group(); armR.position.set(0.36, 1.08, 0); g.add(armR);
    armR.add(at(sh(new THREE.Mesh(new THREE.CapsuleGeometry(0.1, 0.3, 4, 10), sweater)), 0, -0.22, 0), at(ball(0.07, skin, 10), 0, -0.45, 0.02));
    const cup = new THREE.Group(); cup.position.set(-0.05, -0.47, 0.14);
    cup.add(at(cyl(0.085, 0.075, 0.17, M(0xf2d68f, { roughness: 0.5 }), 14), 0, 0, 0), at(new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.015, 6, 12), M(0xf2d68f)), 0.09, 0, 0));
    armR.add(cup);
    const steam = [0, 1, 2].map((i) => { const s = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false })); s.userData.k = i / 3; cup.add(s); return s; });
    const head = new THREE.Group(); head.position.y = 1.55; g.add(head);
    const face = ball(0.4, skin, 22); face.scale.set(1, 0.95, 0.92); head.add(face);
    for (const s of [-1, 1]) head.add(at(ball(0.08, skin, 8), s * 0.4, -0.02, 0));
    const cap = ball(0.42, hair, 20); cap.scale.set(1.02, 0.7, 1); at(cap, 0, 0.17, -0.04); head.add(cap);
    for (const [hx, hz, rz] of [[-0.25, 0.28, 0.5], [0, 0.32, 0], [0.25, 0.28, -0.5], [0.05, 0.18, 0.2]]) { const t = sh(new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.28, 6), hair)); at(t, hx, 0.3 + hz * 0.3, hz - 0.15); t.rotation.z = rz; t.rotation.x = 0.5; head.add(t); }
    { const fr = ball(0.22, hair, 12); fr.scale.set(1.5, 0.45, 0.6); at(fr, 0.03, 0.17, 0.28); fr.rotation.z = -0.15; head.add(fr); }
    for (const s of [-1, 1]) {
      const e = box(0.11, 0.018, 0.02, M(0x2a211c)); at(e, s * 0.13, -0.04, 0.37); e.rotation.z = s * -0.12; e.castShadow = false; head.add(e);
      head.add(at(new THREE.Mesh(new THREE.CircleGeometry(0.055, 12), M(0xf2a7a0, { transparent: true, opacity: 0.6 })), s * 0.21, -0.12, 0.355));
    }
    head.add(at(box(0.06, 0.012, 0.02, M(0x7a4a3a)), 0, -0.17, 0.37));
    g.add(at(new THREE.Mesh(new THREE.OctahedronGeometry(0.12), M(0xffd36b, { emissive: 0xffb52e, emissiveIntensity: 0.8 })), 0, 2.25, 0));
    g.scale.setScalar(1.3);
    g.traverse((m) => { if (m.isMesh) { m.userData.houseKey = "Thư ký Tony"; housePick.push(m); } });
    scene.add(g);
    return { g, armR, armL, legs, head, steam, path: [], until: 0, look: null, stay: 0, mode: "tuan", last: "Thư ký Tony", phase: 0 };
  }
  // Tony đi tuần: lần lượt ghé các nhà đang làm việc (không có thì ghé tất cả), đứng ngó vào vài giây.
  // Có nhân sự vừa tới Nhà Sếp trình duyệt → Tony bỏ dở, tới Nhà Sếp đứng cạnh bàn nhận bàn giao.
  const tonyQ = new Set();
  function tonyNext() {
    const sep = houses.get("nha-sep");
    if (tonyQ.size && sep) return { mode: "giao", to: V(sep.pos.x + 1.6, sep.pos.z + HZ + 0.9), look: V(sep.pos.x, sep.pos.z + FRONT + 1.6), stay: 6500 };
    const order = [...houses.values()].filter((h) => h.key !== "_lib").sort((a, b) => a.pos.z - b.pos.z || a.pos.x - b.pos.x);
    const hot = order.filter((h) => h.busy || h.key === "nha-sep" || [...people.values()].some((p) => p.house === h.key && !p.leaving));
    const list = hot.length > 1 ? hot : order;
    const i = list.findIndex((h) => h.key === tony.last), h = list[(i + 1) % list.length];
    tony.last = h.key;
    return { mode: "tuan", to: V(h.pos.x + 2.3, h.pos.z + FRONT + 0.55), look: V(h.pos.x, h.pos.z + HZ), stay: 3500 };
  }
  function tonyGo(n) { Object.assign(tony, { mode: n.mode, look: n.look, stay: n.stay, path: route(tony.g.position, n.to) }); }

  // ---- Đường đi: ra cửa → phố → đại lộ → phố → vào sân → chỗ đứng ----
  const rowOf = (z) => near(ROWS, z), colOf = (x) => near(COLS, x);
  const beyond = (p) => p.z > STREETS.at(-1) + 1;
  function route(from, to) {
    const pts = [];
    let sA;
    if (beyond(from)) { pts.push(V(0, STREETS.at(-1))); sA = STREETS.at(-1); }
    else {
      const r = rowOf(from.z), cx = colOf(from.x);
      if (from.z < r + FRONT + 0.3) pts.push(V(cx, r + FRONT + 0.5));
      sA = r + 4.5; pts.push(V(cx, sA));
    }
    const sB = beyond(to) ? STREETS.at(-1) : rowOf(to.z) + 4.5, tx = beyond(to) ? 0 : colOf(to.x);
    if (Math.abs(sA - sB) > 0.1) { const av = near(AVENUES, (pts.at(-1).x + tx) / 2); pts.push(V(av, sA), V(av, sB)); }
    pts.push(V(tx, sB));
    if (!beyond(to)) { const r = rowOf(to.z); if (to.z < r + FRONT + 0.3) pts.push(V(tx, r + FRONT + 0.5)); }
    pts.push(to.clone());
    return pts.filter((p, i) => (i === 0 ? p.distanceTo(from) > 0.05 : p.distanceTo(pts[i - 1]) > 0.05));
  }
  const yard = (h, i) => V(h.pos.x - 1.65 + (i % 4) * 1.1, h.pos.z + FRONT + 1.05 + Math.floor(i / 4) * 1.05); // xếp hàng ngoài sân, 4 người / hàng

  // ---- Căng tin: nhân sự các phòng đang rảnh ----
  const resting = [];
  let restSig = "";
  function setResting(keys) {
    const h = houses.get("_canteen"); if (!h) return;
    keys = keys.slice(0, h.seats.length);
    const sig = keys.join("|"); if (sig === restSig) return; restSig = sig;
    while (resting.length) scene.remove(resting.pop().g);
    keys.forEach((k, i) => {
      const s = h.seats[i], col = houses.get(k)?.color ?? (LAYOUT[k] || [])[3] ?? 0xb9b2a4;
      const p = hoodie(col, 0xd8d2c8); p.g.position.copy(s.p); p.g.rotation.y = Math.atan2(s.face.x - s.p.x, s.face.z - s.p.z);
      sit(p, true); p.phase = Math.random() * 6; scene.add(p.g); resting.push(p);
    });
  }

  // ---- Theme ----
  function applyTheme() {
    const P = PAL.light; // luôn ban ngày, tông sáng
    scene.background = new THREE.Color(P.bg);
    for (const k of Object.keys(themed)) if (P[k] !== undefined) themed[k].color.set(P[k]);
    hemi.color.set(P.hemi[0]); hemi.groundColor.set(P.hemi[1]); hemi.intensity = P.hemi[2]; sun.intensity = P.sun;
    lampMat.emissiveIntensity = 0;
  }
  darkQ.addEventListener?.("change", applyTheme);

  // ---- Cập nhật dữ liệu ----
  let first = true;
  function update({ groups = [], tasks = [], resting: rest = [], states = {} } = {}) {
    const restKeys = Array.isArray(rest) ? rest : [];
    let free = 0;
    const want = [...groups.map((gp) => ({ key: gp.key, ten: gp.ten, bat: gp.bat, codes: gp.codes })), { key: "_lib", ten: "Thư viện", bat: true, codes: [] }, { key: "_canteen", ten: "Căng tin", bat: true, codes: [] }];
    for (const gp of want) {
      let h = houses.get(gp.key);
      if (!h) {
        const L = LAYOUT[gp.key] || [...(FREE[free++] || [3, 3]), "work", 0x9a958b];
        h = buildHouse(gp.key, L[2], gp.bat === false ? 0x9a958b : L[3], L[0], L[1]);
      }
      if (h.sign && h.ten !== gp.ten) { h.sign.material.map = signTexture(h.signFixed || gp.ten, h.color); h.sign.material.needsUpdate = true; }
      Object.assign(h, { ten: gp.ten, codes: gp.codes, bat: gp.bat });
    }
    if (first) {
      const used = new Set([...houses.values()].map((h) => `${COLS.indexOf(h.pos.x)},${ROWS.indexOf(h.pos.z)}`));
      FREE.forEach(([c, r]) => { if (!used.has(`${c},${r}`)) park(c, r); });
    }
    if (!tony && houses.get("Thư ký Tony")) { tony = buildTony(); tony.g.position.copy(houses.get("Thư ký Tony").tonySpot); tony.g.rotation.y = -0.45; }
    const byRoom = (room) => { for (const h of houses.values()) if (h.codes?.includes(room)) return h; return houses.get("nha-sep"); };

    const live = new Set(), used = new Map();
    const sorted = [...tasks].sort((a, b) => a.urgency - b.urgency || a.id - b.id).slice(0, 40);
    for (const t of sorted) {
      live.add(t.id);
      const mode = t.status === "dang-lam" ? "dang-lam" : t.status === "cho-sep" || t.room === "nha-sep" ? "cho-sep" : t.status === "loi" ? "loi" : "cho";
      const home = byRoom(t.room), h = (mode === "cho-sep" && houses.get("nha-sep")) || home; if (!h) continue;
      let target = null, st = null;
      if (mode === "dang-lam" && h.stations.length) {
        const i = used.get(h.key + ":d") || 0; used.set(h.key + ":d", i + 1);
        if (i < h.stations.length) { st = h.stations[i]; target = st.pos.clone(); }
      }
      if (!target) { const i = used.get(h.key + ":y") || 0; used.set(h.key + ":y", i + 1); target = yard(h, i); }
      let p = people.get(t.id);
      if (!p) p = addPerson(t.id, home?.color ?? 0x9a958b, BRAND[t.brand] ?? 0x8a8a8a, first ? target : GATE.clone());
      p.leaving = false; p.mode = mode; p.title = t.title; p.pinMat.color.set(PIN[mode]); p.pinMat.emissive.set(PIN[mode]);
      if (p.st !== st) { dropProp(p); p.st = st; }
      if (p.spot.distanceTo(target) > 0.05 || p.house !== h.key) {
        if (first || reduce.matches) { p.g.position.copy(target); p.path = []; }
        else { if (p.seated) sit(p, false); dropProp(p); p.path = route(p.g.position, target); }
        p.house = h.key; p.spot = target;
      }
      p.lookAt = st ? st.look : V(h.pos.x, h.pos.z + HZ);
      if (first && h.key === "nha-sep") tonyQ.add(p.id);
    }
    for (const p of people.values()) if (!live.has(p.id) && !p.leaving) {
      p.leaving = true; p.mode = "done"; p.st = null; dropProp(p); p.pinMat.color.set(PIN.done); p.pinMat.emissive.set(PIN.done);
      if (reduce.matches) removePerson(p); else { if (p.seated) sit(p, false); p.path = route(p.g.position, GATE.clone()); }
    }
    for (const h of houses.values()) { // nhãn nổi: số việc
      const inH = (t) => h.codes?.includes(t.room);
      const doing = sorted.filter((t) => inH(t) && t.status === "dang-lam").length;
      // Chờ lượt / giữ hạn mức lấy từ app (WF.roomState); không có thì đếm việc xếp hàng như cũ.
      const rs = states[h.key];
      const queued = rs ? rs.queued : sorted.filter((t) => inH(t) && t.status === "cho").length, held = rs ? rs.held : 0;
      const wait = sorted.filter((t) => (h.key === "nha-sep" ? t.room === "nha-sep" || t.status === "cho-sep" : inH(t) && t.status === "cho-sep")).length;
      const errs = sorted.filter((t) => inH(t) && t.status === "loi").length;
      h.busy = doing > 0;
      const chips = h.key === "nha-sep" ? (wait ? [`<b class="w">${wait} chờ anh</b>`] : [])
        : h.key === "_canteen" ? (restKeys.length ? [`${Math.min(restKeys.length, 8)} người nghỉ`] : [])
        : [doing ? `<b class="d">${doing} đang làm</b>` : "", queued ? `${queued} chờ lượt` : "", held ? `${held} giữ hạn mức` : "", wait ? `<b class="w">${wait} hỏi anh</b>` : "", errs ? `<b class="e">${errs} lỗi</b>` : ""].filter(Boolean);
      h.lbl.innerHTML = chips.join(" · "); h.lbl.hidden = !chips.length; h.lbl.setAttribute("aria-label", `${h.ten}: ${h.lbl.textContent}`);
      h.lbl.classList.toggle("busy", !!doing); h.lbl.classList.toggle("wait", !!wait); h.lbl.classList.toggle("err", !!errs);
    }
    setResting(restKeys);
    if (first) applyTheme();
    first = false;
  }

  // ---- Chạm / bấm ----
  const ray = new THREE.Raycaster(), ptr = new THREE.Vector2(); let down = null;
  const toPtr = (e) => { const b = renderer.domElement.getBoundingClientRect(); ptr.set(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1); ray.setFromCamera(ptr, camera); };
  renderer.domElement.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY]; });
  renderer.domElement.addEventListener("pointerup", (e) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return; down = null; toPtr(e);
    const hp = ray.intersectObjects(peoplePick, false)[0];
    if (hp && onTask) return onTask(hp.object.userData.taskId);
    const hh = ray.intersectObjects(housePick, false)[0];
    if (hh && onHouse) onHouse(hh.object.userData.houseKey);
  });
  renderer.domElement.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" || e.buttons) return; toPtr(e);
    const hp = ray.intersectObjects(peoplePick, false)[0];
    renderer.domElement.style.cursor = hp ? "pointer" : "grab";
    renderer.domElement.title = hp ? people.get(hp.object.userData.taskId)?.title || "" : "";
  });

  // ---- Kích thước, vòng lặp ----
  let W = 1, H = 1, framed = false;
  function resize() { const r = el.getBoundingClientRect(); W = Math.max(1, r.width); H = Math.max(1, r.height); renderer.setSize(W, H, false); camera.aspect = W / H; camera.updateProjectionMatrix(); }
  function frameCamera() {
    const a = W / H, dist = a < 0.8 ? 40 : a < 1.2 ? 34 : 28;
    camera.position.set(dist * 0.12, dist * 0.8, dist * 0.6 - 1); controls.target.set(0, 0, -1); controls.update();
  }
  new ResizeObserver(resize).observe(el);
  if (/[?&]demo/.test(location.search)) window.__o3d = { camera, controls, tony: () => tony && { pos: tony.g.position.toArray().map((n) => +n.toFixed(1)), mode: tony.mode, last: tony.last, path: tony.path.length, q: tonyQ.size } }; // chỉ để xem thử ở chế độ demo

  let running = false, last = performance.now(), raf = 0;
  const tmp = new THREE.Vector3();
  function tick(now) {
    raf = 0; if (!running) return;
    const dt = Math.min(0.25, (now - last) / 1000); last = now; // máy chậm / tab nền vẫn đi đúng tốc độ
    const still = reduce.matches;
    for (const p of [...people.values()]) {
      if (p.path.length) {
        const goal = p.path[0]; tmp.subVectors(goal, p.g.position); tmp.y = 0;
        const dist = tmp.length(), step = 3.6 * dt;
        if (dist <= step) {
          p.g.position.copy(goal); p.path.shift();
          if (!p.path.length && p.leaving) { removePerson(p); continue; }
          if (!p.path.length && p.house === "nha-sep" && p.mode === "cho-sep") tonyQ.add(p.id); // tới trình Sếp → gọi Tony nhận bàn giao
        }
        else { tmp.normalize(); p.g.position.addScaledVector(tmp, step); p.face = Math.atan2(tmp.x, tmp.z); }
        p.phase += dt * 11;
        p.g.position.y = Math.abs(Math.sin(p.phase)) * 0.06;
        p.legs[0].rotation.x = Math.sin(p.phase) * 0.6; p.legs[1].rotation.x = -Math.sin(p.phase) * 0.6;
        p.arms[0].rotation.x = -Math.sin(p.phase) * 0.55; p.arms[1].rotation.x = Math.sin(p.phase) * 0.55;
      } else {
        const want = !!(p.st && p.st.seated);
        if (p.seated !== want) sit(p, want);
        if (p.st && p.st.prop && !p.prop && p.mode === "dang-lam") { p.prop = makeProp(p.st.prop); at(p.prop, 0, -0.44, 0.04); p.arms[1].add(p.prop); }
        if (p.lookAt) p.face = Math.atan2(p.lookAt.x - p.g.position.x, p.lookAt.z - p.g.position.z);
        p.g.position.y = 0; p.phase += dt * 9;
        if (!p.seated) p.legs.forEach((l) => { l.rotation.x = 0; });
        if (p.st && p.mode === "dang-lam") workPose(p, p.st.pose, now / 1000 + p.id, still);
        else {
          p.arms[0].rotation.set(0, 0, -0.12); p.arms[1].rotation.set(0, 0, 0.12); p.head.rotation.set(0, 0, 0);
          p.head.rotation.z = p.mode === "loi" && !still ? Math.sin(now / 220) * 0.18 : 0;
          p.head.rotation.x = p.mode === "cho-sep" && !still ? Math.sin(now / 600) * 0.06 : 0;
        }
        p.pinMat.emissiveIntensity = (p.mode === "cho-sep" || p.mode === "loi") && !still ? 0.5 + 0.7 * Math.abs(Math.sin(now / 320)) : 0.9;
      }
      p.pin.position.y = 2.02 + (still ? 0 : Math.sin(now / 400 + p.id) * 0.05);
      let d = p.face - p.g.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d)); p.g.rotation.y += d * Math.min(1, dt * 10);
    }
    for (const h of houses.values()) for (const st of h.stations) { // đồ đạc chạy theo người đang làm (màn hình, đèn, tranh, máy quay…)
      if (!st.anim) continue;
      let on = false; for (const p of people.values()) if (p.st === st && !p.path.length && p.mode === "dang-lam") { on = true; break; }
      st.anim(on, still ? 0 : now);
    }
    for (const p of resting) { p.phase += dt; p.head.rotation.y = still ? 0 : Math.sin(p.phase) * 0.3; p.arms[1].rotation.x = -1.0 - (still ? 0 : Math.max(0, Math.sin(p.phase * 0.7)) * 0.8); p.arms[0].rotation.x = -0.9; }
    if (tony) {
      const T = tony;
      if (!T.path.length && T.mode === "giao" && now > T.until) { tonyQ.clear(); T.mode = "xong"; } // nhận bàn giao xong
      if (!still && !T.path.length && now > T.until) tonyGo(tonyNext());
      let walking = false;
      if (T.path.length) {
        walking = true;
        const goal = T.path[0]; tmp.subVectors(goal, T.g.position); tmp.y = 0;
        const dist = tmp.length(), step = 2.6 * dt;
        if (dist <= step) {
          T.g.position.copy(goal); T.path.shift();
          if (T.path.length && T.mode === "tuan" && tonyQ.size) tonyGo(tonyNext()); // đang tuần mà có người tới trình Sếp → rẽ sang Nhà Sếp
          if (!T.path.length) { T.until = now + T.stay; walking = false; }
        } else { tmp.normalize(); T.g.position.addScaledVector(tmp, step); T.face = Math.atan2(tmp.x, tmp.z); }
      } else if (T.look) T.face = Math.atan2(T.look.x - T.g.position.x, T.look.z - T.g.position.z);
      if (T.face !== undefined) { let d = T.face - T.g.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d)); T.g.rotation.y += d * Math.min(1, dt * 8); }
      T.phase += dt * 9;
      T.g.position.y = walking ? Math.abs(Math.sin(T.phase)) * 0.05 : 0;
      T.legs[0].rotation.x = walking ? Math.sin(T.phase) * 0.5 : 0; T.legs[1].rotation.x = walking ? -Math.sin(T.phase) * 0.5 : 0;
      const handing = !walking && T.mode === "giao" && !T.path.length;
      T.armL.rotation.x = handing ? -1.25 + Math.sin(now / 300) * 0.05 : walking ? Math.sin(T.phase) * 0.35 : -0.35; // giơ kẹp hồ sơ ghi chép khi nhận bàn giao
      const k = (now / 5200) % 1, sip = !still && !walking && !handing && k > 0.78 ? Math.sin(((k - 0.78) / 0.22) * Math.PI) : 0;
      tony.armR.rotation.x = -0.75 - sip * 1.1; tony.armR.rotation.z = -0.25 - sip * 0.35;
      tony.head.rotation.x = handing ? 0.15 + Math.sin(now / 400) * 0.08 : -sip * 0.15;
      tony.head.rotation.y = !walking && !handing && !still ? Math.sin(now / 1100) * 0.4 : 0; // ngó quanh khi đi tuần
      tony.head.rotation.z = still ? 0 : Math.sin(now / 1400) * 0.05;
      for (const s of tony.steam) { const q = (now / 1800 + s.userData.k) % 1; s.position.set(Math.sin(q * 6 + s.userData.k * 4) * 0.03, 0.12 + q * 0.4, 0); s.scale.setScalar(0.6 + q); s.material.opacity = still ? 0 : 0.6 * (1 - q); }
    }
    controls.update();
    renderer.render(scene, camera);
    placeLabels();
    raf = requestAnimationFrame(tick);
  }
  const v = new THREE.Vector3();
  function placeLabels() {
    for (const h of houses.values()) {
      if (h.lbl.hidden) continue;
      v.set(h.pos.x, h.labelY, h.pos.z + h.labelZ).project(camera);
      const vis = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
      h.lbl.style.display = vis ? "" : "none";
      if (vis) h.lbl.style.transform = `translate(${((v.x + 1) / 2) * W}px, ${((1 - v.y) / 2) * H}px) translate(-50%, -100%)`;
    }
  }
  function setVisible(on) {
    if (on === running) return;
    running = on;
    if (on) { resize(); if (!framed) { frameCamera(); framed = true; } last = performance.now(); if (!raf) raf = requestAnimationFrame(tick); }
    else if (raf) { cancelAnimationFrame(raf); raf = 0; }
  }
  document.addEventListener("visibilitychange", () => { if (document.hidden) { if (raf) cancelAnimationFrame(raf); raf = 0; } else if (running && !raf) { last = performance.now(); raf = requestAnimationFrame(tick); } });
  return { update, setVisible, resetView: frameCamera };
}

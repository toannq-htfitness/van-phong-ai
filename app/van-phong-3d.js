// Văn phòng 3D (Bản 2): mỗi nhà là một nhóm phòng, mỗi robot là một việc đang chạy.
// Robot đi theo đường phố từ nhà này sang nhà khác khi việc chuyển bước, xếp hàng trước nhà khi chờ,
// đứng trước Nhà Sếp khi chờ duyệt, ra cổng khi xong. Robot rảnh ngồi ở Căng tin.
// Bố cục theo lưu đồ (docs/luu-do.md): hàng sau = chiến lược, giữa = Sếp / Tony, trước = sản xuất, ngoài cùng = phát hành.
import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.160.0/+esm";
import { OrbitControls } from "https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/controls/OrbitControls.js/+esm";

const COLS = [-10.5, -3.5, 3.5, 10.5], ROWS = [-12, -4, 4, 12];
const STREETS = ROWS.map((z) => z + 4), AVENUES = [-14, -7, 0, 7, 14], GATE = new THREE.Vector3(0, 0, 21);
// Vị trí (cột, hàng) và loại của từng nhà, theo khóa nhóm trong rooms.json ("nha" hoặc mã phòng).
const LAYOUT = {
  "Học kiến thức mới": [0, 0, "plan"], "Nghiên cứu": [1, 0, "plan"], "Lập kế hoạch": [2, 0, "plan"], _lib: [3, 0, "lib"],
  _canteen: [0, 1, "rest"], "nha-sep": [1, 1, "boss"], "Thư ký Tony": [2, 1, "tony"], "bao-cao": [3, 1, "tony"],
  "Viết content": [0, 2, "make"], "design-anh": [1, 2, "make"], Video: [2, 2, "make"],
  "Đăng bài": [1, 3, "ship"], "Phiếu base": [2, 3, "ship"],
};
const FREE = [[3, 2], [0, 3], [3, 3]];
const ROOF = { plan: 0x8b80d9, make: 0x36a47f, ship: 0x3a84c4, boss: 0xd4683a, tony: 0xc99a2e, lib: 0xa8703f, rest: 0x7d9b68, off: 0x9a958b };
const BRAND = { HFP: 0x22426a, HFA: 0xe07a1f, HFI: 0x2f8f6a, TLG: 0xb3261e, STEPUP: 0xe8b923, "CA-NHAN": 0x7a6f9b };
const TIP = { "dang-lam": 0x3ddc84, cho: 0x9a9a9a, "cho-sep": 0xffb020, loi: 0xff4040, done: 0x3ddc84, rest: 0x6fa8ff };
const THEME = {
  light: { bg: 0xf6f1e9, ground: 0xe8ddc9, street: 0xd7c9b0, wall: 0xfbf6ee, door: 0x6b5338, hemi: [0xffffff, 0xcbb994, 1.1], sun: 1.6, win: 0x5a6b7a, tree: 0x6f9e5a },
  dark: { bg: 0x17140f, ground: 0x2e281f, street: 0x3d362a, wall: 0x6a604f, door: 0x2a2117, hemi: [0xb8c2dd, 0x3a3024, 1.25], sun: 1.15, win: 0x2b3440, tree: 0x3f6b3a },
};
const reduce = matchMedia("(prefers-reduced-motion: reduce)");
const darkQ = matchMedia("(prefers-color-scheme: dark)");

export function mount(el, { onTask, onHouse } = {}) {
  const canvasWrap = document.createElement("div"); canvasWrap.className = "o3d-stage";
  const labels = document.createElement("div"); labels.className = "o3d-labels";
  el.append(canvasWrap, labels);

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  canvasWrap.appendChild(renderer.domElement);
  renderer.domElement.setAttribute("aria-label", "Văn phòng 3D: các nhà và robot đang làm việc. Chạm vào robot để mở việc, chạm tên nhà để xem danh sách.");
  renderer.domElement.setAttribute("role", "img");

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.5, 300);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.dampingFactor = 0.08; controls.enablePan = true; controls.screenSpacePanning = false;
  controls.minPolarAngle = 0.35; controls.maxPolarAngle = 1.25; controls.minDistance = 14; controls.maxDistance = 90;
  controls.target.set(0, 0, 3);

  const hemi = new THREE.HemisphereLight(0xffffff, 0xcccccc, 1); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 1.5); sun.position.set(-18, 30, 16); sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024); Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 90 }); sun.shadow.bias = -0.0008;
  scene.add(sun);

  const mats = {}; // vật liệu dùng chung, đổi màu theo sáng / tối
  const mat = (k, color, opt = {}) => (mats[k] ||= new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, flatShading: true, ...opt }));
  const shadow = (m, cast = true) => { m.castShadow = cast; m.receiveShadow = true; return m; };

  // ---- Mặt đất, đường phố, cây ----
  const ground = shadow(new THREE.Mesh(new THREE.BoxGeometry(36, 0.6, 40), mat("ground", 0)), false); ground.position.set(0, -0.3, 4.5); scene.add(ground);
  for (const z of STREETS) { const s = shadow(new THREE.Mesh(new THREE.BoxGeometry(31, 0.04, 1.4), mat("street", 0)), false); s.position.set(0, 0.02, z); scene.add(s); }
  for (const x of AVENUES) { const s = shadow(new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.05, STREETS.at(-1) - STREETS[0] + 1.4), mat("street", 0)), false); s.position.set(x, 0.025, (STREETS[0] + STREETS.at(-1)) / 2); scene.add(s); }
  { const s = shadow(new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.05, GATE.z - STREETS.at(-1) + 1)), false); s.material = mat("street", 0); s.position.set(0, 0.025, (GATE.z + STREETS.at(-1)) / 2); scene.add(s); }
  const gate = new THREE.Group();
  for (const x of [-1.3, 1.3]) { const p = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.35, 2.4, 0.35), mat("gate", 0x8a6a45))); p.position.set(x, 1.2, 0); gate.add(p); }
  { const b = shadow(new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.35, 0.4), mat("gateTop", 0xb5562b))); b.position.y = 2.45; gate.add(b); }
  gate.position.set(0, 0, GATE.z - 0.6); scene.add(gate);
  const treeSpots = [[-14.5, -15], [14.5, -15], [-14.5, 8], [10.5, 4], [12.5, 2.5], [-14.5, 16], [14.5, 16], [6, 18], [-6, 18], [14.5, -6]];
  for (const [x, z] of treeSpots) {
    const t = new THREE.Group();
    const trunk = shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 0.8, 6), mat("trunk", 0x7a5a3a))); trunk.position.y = 0.4;
    const top = shadow(new THREE.Mesh(new THREE.ConeGeometry(0.75, 1.7, 7), mat("tree", 0))); top.position.y = 1.55;
    t.add(trunk, top); t.position.set(x, 0, z); t.rotation.y = x * z; scene.add(t);
  }

  // ---- Nhà ----
  const houses = new Map(); // key → { pos, w, d, h, kind, win, puffs, label, busy }
  const pickables = [];
  function buildHouse(key, kind, col, row) {
    const big = kind === "boss", w = big ? 5.4 : kind === "rest" ? 4.6 : 4.2, d = big ? 4.4 : 3.6, h = big ? 2.6 : 2;
    const x = COLS[col], z = ROWS[row], g = new THREE.Group(); g.position.set(x, 0, z);
    const roofMat = new THREE.MeshStandardMaterial({ color: ROOF[kind], roughness: 0.8, flatShading: true });
    const winMat = new THREE.MeshStandardMaterial({ color: 0x5a6b7a, emissive: 0xffc861, emissiveIntensity: 0, roughness: 0.4, flatShading: true });
    if (kind === "rest") {
      // Căng tin: mái che, bàn tròn.
      for (const [px, pz] of [[-1.9, -1.4], [1.9, -1.4], [-1.9, 1.4], [1.9, 1.4]]) { const p = shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 2.2, 6), mat("pole", 0x8a6a45))); p.position.set(px, 1.1, pz); g.add(p); }
      const roof = shadow(new THREE.Mesh(new THREE.ConeGeometry(3.4, 1.1, 4, 1), roofMat)); roof.position.y = 2.75; roof.rotation.y = Math.PI / 4; roof.scale.set(1, 1, 0.8); g.add(roof);
      const table = shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 0.12, 14), mat("table", 0xd9b98a))); table.position.y = 0.75; g.add(table);
      const leg = shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 0.75, 6), mat("pole", 0))); leg.position.y = 0.37; g.add(leg);
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.08, 0.18, 8), mat("cup", 0xffffff)); cup.position.set(0.3, 0.9, 0.1); g.add(cup);
    } else {
      const body = shadow(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat("wall", 0))); body.position.y = h / 2; g.add(body);
      const roof = shadow(new THREE.Mesh(new THREE.ConeGeometry(Math.hypot(w, d) / 2 + 0.25, big ? 1.8 : 1.4, 4, 1), roofMat));
      roof.position.y = h + (big ? 0.9 : 0.7); roof.rotation.y = Math.PI / 4; roof.scale.set(w / Math.hypot(w, d) * 1.42, 1, d / Math.hypot(w, d) * 1.42); g.add(roof);
      const door = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.25, 0.08), mat("door", 0)); door.position.set(0, 0.62, d / 2 + 0.03); g.add(door);
      for (const wx of [-w / 2 + 0.75, w / 2 - 0.75]) { const wi = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.55, 0.06), winMat); wi.position.set(wx, h * 0.6, d / 2 + 0.03); g.add(wi); }
      const ch = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.4, 1, 0.4), mat("chimney", 0x9b7b5b))); ch.position.set(w / 2 - 0.8, h + 0.9, -d / 4); g.add(ch);
      if (kind === "boss") { // cột cờ
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.6, 6), mat("pole", 0)); pole.position.set(-w / 2 + 0.5, h + 2.1, 0); g.add(pole);
        const flag = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.42, 0.03), mat("flag", 0xb5562b)); flag.position.set(-w / 2 + 0.88, h + 2.65, 0); g.add(flag);
      }
      if (kind === "tony") { // ăng-ten của thư ký
        const dish = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.4, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2.2), mat("dish", 0xe8e4dc))); dish.rotation.x = -0.9; dish.position.set(-w / 2 + 0.8, h + 1.1, 0.2); g.add(dish);
      }
      if (kind === "lib") { // chồng sách trước cửa
        [0x3a84c4, 0xd4683a, 0x36a47f].forEach((c, i) => { const b = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.14, 0.45), mat("book" + i, c))); b.position.set(w / 2 - 0.5, 0.07 + i * 0.15, d / 2 + 0.5); b.rotation.y = i * 0.3; g.add(b); });
      }
    }
    const puffs = [];
    if (kind !== "rest") for (let i = 0; i < 3; i++) {
      const p = new THREE.Mesh(new THREE.SphereGeometry(0.22, 7, 5), new THREE.MeshStandardMaterial({ color: 0xeeeeee, transparent: true, opacity: 0, flatShading: true }));
      p.position.set(w / 2 - 0.8, h + 1.5, -d / 4); p.userData.phase = i / 3; g.add(p); puffs.push(p);
    }
    g.traverse((m) => { if (m.isMesh) { m.userData.houseKey = key; pickables.push(m); } });
    scene.add(g);
    const lbl = document.createElement("button"); lbl.type = "button"; lbl.className = "o3d-lbl"; lbl.dataset.house = key;
    lbl.addEventListener("click", () => onHouse && onHouse(key)); labels.appendChild(lbl);
    const info = { key, kind, g, pos: new THREE.Vector3(x, 0, z), w, d, h, roofMat, winMat, puffs, lbl, busy: false, slots: 0 };
    houses.set(key, info); return info;
  }

  // ---- Robot ----
  const robots = new Map(); // id → robot
  const robotPick = [];
  function makeRobot(color, tipColor) {
    const g = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.1, flatShading: true });
    const body = shadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 0.38, 3, 8), bodyMat)); body.position.y = 0.55;
    const head = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.44, 0.5), mat("head", 0xf4f1ea, { roughness: 0.5 }))); head.position.y = 1.18;
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.18, 0.03), mat("visor", 0x1d2430, { roughness: 0.3 })); visor.position.set(0, 1.2, 0.26);
    const eyeMat = mat("eye", 0x7fe9ff, { emissive: 0x4fd8ff, emissiveIntensity: 1.2 });
    for (const ex of [-0.11, 0.11]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.045, 6, 4), eyeMat); e.position.set(ex, 1.2, 0.28); g.add(e); }
    const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.26, 4), mat("stalk", 0x666666)); stalk.position.y = 1.52;
    const tipMat = new THREE.MeshStandardMaterial({ color: tipColor, emissive: tipColor, emissiveIntensity: 1.1, roughness: 0.4 });
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.075, 8, 6), tipMat); tip.position.y = 1.68;
    const armMat = bodyMat;
    const arms = [-1, 1].map((s) => { const a = shadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.3, 2, 6), armMat)); a.position.set(s * 0.38, 0.62, 0); g.add(a); return a; });
    g.add(body, head, visor, stalk, tip);
    g.scale.setScalar(1.3);
    return { g, body, head, tipMat, bodyMat, arms };
  }
  function addRobot(id, color, at) {
    const r = makeRobot(color, TIP.cho);
    r.id = id; r.g.position.copy(at); r.path = []; r.phase = Math.random() * 6; r.house = null; r.spot = at.clone(); r.face = 0;
    r.g.traverse((m) => { if (m.isMesh) { m.userData.taskId = id; robotPick.push(m); } });
    scene.add(r.g); robots.set(id, r); return r;
  }
  function removeRobot(r) {
    scene.remove(r.g); robots.delete(r.id);
    for (let i = robotPick.length - 1; i >= 0; i--) if (robotPick[i].userData.taskId === r.id) robotPick.splice(i, 1);
  }

  const near = (list, v) => list.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a));
  function route(from, to) {
    const sA = near(STREETS, from.z), sB = near(STREETS, to.z), pts = [];
    const v = (x, z) => new THREE.Vector3(x, 0, z);
    if (from.z > STREETS.at(-1) + 0.5) pts.push(v(0, from.z), v(0, sA)); else pts.push(v(from.x, sA));
    if (Math.abs(sA - sB) > 0.1) { const av = near(AVENUES, (from.x + to.x) / 2); pts.push(v(av, sA), v(av, sB)); }
    if (to.z > STREETS.at(-1) + 0.5) pts.push(v(0, sB), v(0, to.z)); else pts.push(v(to.x, sB), to.clone());
    return pts.filter((p, i) => i === 0 || p.distanceTo(pts[i - 1]) > 0.05);
  }

  // Chỗ đứng của robot quanh một nhà: đang làm → trước cửa; chờ → hàng trên phố; chờ Sếp → vòng cung trước Nhà Sếp.
  function spot(h, mode, i) {
    const p = h.pos, front = p.z + h.d / 2;
    if (h.kind === "boss") { const n = i % 7, ring = Math.floor(i / 7), a = (n - 3) * 0.42; return new THREE.Vector3(p.x + Math.sin(a) * (2.6 + ring * 1.1), 0, front - 0.2 + Math.cos(a) * (1.3 + ring * 1.1)); }
    if (mode === "dang-lam") return new THREE.Vector3(p.x + (i % 3 - 1) * 1.1, 0, front + 0.95 + Math.floor(i / 3) * 1);
    const s = p.z + 4; return new THREE.Vector3(p.x - 1.4 + (i % 4) * 0.95, 0, s + 0.2 + Math.floor(i / 4) * 0.95);
  }

  // ---- Căng tin: robot nghỉ ----
  const resting = [];
  function setResting(n) {
    const h = houses.get("_canteen"); if (!h) return;
    n = Math.min(n, 8);
    while (resting.length > n) scene.remove(resting.pop().g);
    while (resting.length < n) {
      const i = resting.length, a = (i / 8) * Math.PI * 2 + 0.4, r = makeRobot(0xb9b2a4, TIP.rest);
      r.g.position.set(h.pos.x + Math.cos(a) * 1.6, 0, h.pos.z + Math.sin(a) * 1.4); r.g.scale.setScalar(1.05); r.g.rotation.y = Math.atan2(-Math.cos(a), -Math.sin(a));
      r.phase = Math.random() * 6; scene.add(r.g); resting.push(r);
    }
  }

  // ---- Theme ----
  function applyTheme() {
    const T = darkQ.matches ? THEME.dark : THEME.light;
    scene.background = new THREE.Color(T.bg);
    mats.ground.color.set(T.ground); mats.street.color.set(T.street); mats.wall.color.set(T.wall); mats.door.color.set(T.door); mats.tree.color.set(T.tree);
    hemi.color.set(T.hemi[0]); hemi.groundColor.set(T.hemi[1]); hemi.intensity = T.hemi[2]; sun.intensity = T.sun;
    for (const h of houses.values()) h.winMat.color.set(T.win);
    needFrame = true;
  }
  mat("wall", 0); mat("door", 0); mat("pole", 0x8a6a45);
  darkQ.addEventListener?.("change", applyTheme);

  // ---- Cập nhật dữ liệu ----
  let first = true;
  function update({ groups = [], tasks = [], resting: nRest = 0 } = {}) {
    // Nhà: tạo theo nhóm phòng (một lần), kèm Thư viện và Căng tin.
    const keys = new Set();
    let free = 0;
    const want = [...groups.map((gp) => ({ key: gp.key, ten: gp.ten, bat: gp.bat, codes: gp.codes })), { key: "_lib", ten: "Thư viện", bat: true, codes: [] }, { key: "_canteen", ten: "Căng tin", bat: true, codes: [] }];
    for (const gp of want) {
      keys.add(gp.key);
      let h = houses.get(gp.key);
      if (!h) {
        const L = LAYOUT[gp.key] || [...(FREE[free++] || [3, 3]), "make"];
        h = buildHouse(gp.key, gp.bat === false ? "off" : L[2], L[0], L[1]);
      }
      h.ten = gp.ten; h.codes = gp.codes; h.bat = gp.bat;
    }
    const byRoom = (room) => { for (const h of houses.values()) if (h.codes && h.codes.includes(room)) return h; return houses.get("nha-sep"); };

    // Robot: một con cho mỗi việc chưa xong.
    const live = new Set(), counts = new Map();
    const sorted = [...tasks].sort((a, b) => a.urgency - b.urgency || a.id - b.id);
    for (const t of sorted.slice(0, 40)) {
      live.add(t.id);
      const h = (t.status === "cho-sep" && houses.get("nha-sep")) || byRoom(t.room); if (!h) continue;
      const mode = t.status === "dang-lam" ? "dang-lam" : t.status === "cho-sep" || t.room === "nha-sep" ? "cho-sep" : t.status === "loi" ? "loi" : "cho";
      const ck = h.key + (mode === "dang-lam" ? ":w" : ":q"), i = counts.get(ck) || 0; counts.set(ck, i + 1);
      const target = spot(h, mode, i);
      let r = robots.get(t.id);
      if (!r) r = addRobot(t.id, BRAND[t.brand] ?? 0x8a8a8a, first ? target : GATE.clone());
      r.leaving = false; r.mode = mode; r.title = t.title; r.tipMat.color.set(TIP[mode]); r.tipMat.emissive.set(TIP[mode]);
      if (r.house !== h.key || r.spot.distanceTo(target) > 0.05) {
        if (first || reduce.matches) { r.g.position.copy(target); r.path = []; }
        else if (r.house !== h.key) r.path = route(r.g.position, target);
        else r.path = [target.clone()];
        r.house = h.key; r.spot = target;
      }
      r.faceHouse = h.kind === "boss" ? h.pos : new THREE.Vector3(h.pos.x, 0, h.pos.z);
    }
    for (const r of robots.values()) if (!live.has(r.id) && !r.leaving) {
      r.leaving = true; r.mode = "done"; r.tipMat.color.set(TIP.done); r.tipMat.emissive.set(TIP.done);
      if (reduce.matches) removeRobot(r); else r.path = route(r.g.position, GATE.clone());
    }
    // Nhà bận: cửa sổ sáng, ống khói bốc khói. Nhãn: tên + số việc.
    for (const h of houses.values()) {
      const doing = sorted.filter((t) => h.codes?.includes(t.room) && t.status === "dang-lam").length;
      const queued = sorted.filter((t) => h.codes?.includes(t.room) && t.status === "cho").length;
      const wait = sorted.filter((t) => (h.key === "nha-sep" ? t.room === "nha-sep" || t.status === "cho-sep" : h.codes?.includes(t.room) && t.status === "cho-sep")).length;
      const errs = sorted.filter((t) => h.codes?.includes(t.room) && t.status === "loi").length;
      h.busy = doing > 0; h.winMat.emissiveIntensity = doing ? 1.1 : 0;
      const chips = h.key === "nha-sep" ? (wait ? [`<b class="w">${wait} chờ anh</b>`] : [])
        : h.key === "_canteen" ? (nRest ? [`${Math.min(nRest, 8)} robot đang nghỉ`] : [])
        : [doing ? `<b class="d">${doing} đang làm</b>` : "", queued ? `${queued} chờ` : "", wait ? `<b class="w">${wait} hỏi anh</b>` : "", errs ? `<b class="e">${errs} lỗi</b>` : ""].filter(Boolean);
      h.lbl.innerHTML = `<span>${esc(h.ten)}</span>${chips.length ? `<small>${chips.join(" · ")}</small>` : ""}`;
      h.lbl.classList.toggle("busy", !!doing); h.lbl.classList.toggle("wait", !!wait); h.lbl.classList.toggle("err", !!errs);
    }
    setResting(nRest);
    if (first) applyTheme();
    first = false; needFrame = true;
  }

  // ---- Chạm / bấm ----
  const ray = new THREE.Raycaster(), ptr = new THREE.Vector2(); let down = null;
  renderer.domElement.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY]; });
  renderer.domElement.addEventListener("pointerup", (e) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return; down = null;
    const b = renderer.domElement.getBoundingClientRect();
    ptr.set(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1);
    ray.setFromCamera(ptr, camera);
    const hitR = ray.intersectObjects(robotPick, false)[0];
    if (hitR && onTask) return onTask(hitR.object.userData.taskId);
    const hitH = ray.intersectObjects(pickables, false)[0];
    if (hitH && onHouse) onHouse(hitH.object.userData.houseKey);
  });
  renderer.domElement.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse") return;
    const b = renderer.domElement.getBoundingClientRect();
    ptr.set(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1);
    ray.setFromCamera(ptr, camera);
    const hit = ray.intersectObjects(robotPick, false)[0];
    renderer.domElement.style.cursor = hit ? "pointer" : "grab";
    renderer.domElement.title = hit ? (robots.get(hit.object.userData.taskId)?.title || "") : "";
  });
  controls.addEventListener("change", () => { needFrame = true; });

  // ---- Kích thước, vòng lặp ----
  let W = 0, H = 0;
  function resize() {
    const r = el.getBoundingClientRect(); W = Math.max(1, r.width); H = Math.max(1, r.height);
    renderer.setSize(W, H, false); camera.aspect = W / H; camera.updateProjectionMatrix();
    needFrame = true;
  }
  function frameCamera() {
    const aspect = W / H, dist = aspect < 0.8 ? 66 : aspect < 1.2 ? 54 : 47;
    camera.position.set(dist * 0.12, dist * 0.84, dist * 0.52 + 2); controls.target.set(0, 0, 2); controls.update();
  }
  const ro = new ResizeObserver(() => { resize(); }); ro.observe(el);

  let running = false, needFrame = true, last = performance.now(), raf = 0;
  const tmp = new THREE.Vector3();
  function tick(now) {
    raf = 0; if (!running) return;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const still = reduce.matches;
    let moving = false;
    for (const r of [...robots.values()]) {
      if (r.path.length) {
        moving = true;
        const goal = r.path[0]; tmp.subVectors(goal, r.g.position); tmp.y = 0;
        const dist = tmp.length(), step = 4.2 * dt;
        if (dist <= step) { r.g.position.copy(goal); r.path.shift(); if (!r.path.length && r.leaving) { removeRobot(r); continue; } }
        else { tmp.normalize(); r.g.position.addScaledVector(tmp, step); r.face = Math.atan2(tmp.x, tmp.z); }
        r.phase += dt * 12;
        r.g.position.y = Math.abs(Math.sin(r.phase)) * 0.08;
        r.arms[0].rotation.x = Math.sin(r.phase) * 0.6; r.arms[1].rotation.x = -Math.sin(r.phase) * 0.6;
      } else {
        if (r.faceHouse) r.face = Math.atan2(r.faceHouse.x - r.g.position.x, r.faceHouse.z - r.g.position.z);
        r.phase += dt * (r.mode === "dang-lam" ? 7 : 2);
        r.g.position.y = still ? 0 : r.mode === "dang-lam" ? Math.abs(Math.sin(r.phase)) * 0.05 : 0;
        const work = r.mode === "dang-lam" && !still;
        r.arms[0].rotation.x = work ? -1.2 + Math.sin(r.phase * 1.3) * 0.35 : 0; r.arms[1].rotation.x = work ? -1.2 + Math.cos(r.phase * 1.3) * 0.35 : 0;
        r.g.rotation.z = r.mode === "loi" && !still ? Math.sin(now / 250) * 0.12 : 0;
        r.tipMat.emissiveIntensity = r.mode === "cho-sep" || r.mode === "loi" ? 0.6 + 0.6 * Math.abs(Math.sin(now / 300)) : 1.1;
        if (work || r.mode === "cho-sep" || r.mode === "loi") moving = true;
      }
      let d = r.face - r.g.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d)); r.g.rotation.y += d * Math.min(1, dt * 10);
    }
    for (const r of resting) { r.phase += dt * 1.5; r.head.rotation.y = still ? 0 : Math.sin(r.phase) * 0.35; }
    for (const h of houses.values()) for (const p of h.puffs) {
      if (!h.busy || still) { p.material.opacity = 0; continue; }
      const k = ((now / 2200) + p.userData.phase) % 1;
      p.position.y = h.h + 1.5 + k * 1.6; p.scale.setScalar(0.6 + k * 0.9); p.material.opacity = 0.55 * (1 - k);
    }
    controls.update();
    renderer.render(scene, camera); needFrame = false;
    placeLabels();
    const busyAny = [...houses.values()].some((h) => h.busy) || resting.length;
    if (moving || busyAny || needFrame) raf = requestAnimationFrame(tick);
    else setTimeout(() => { if (running && !raf) raf = requestAnimationFrame(tick); }, 400);
  }
  const v = new THREE.Vector3();
  function placeLabels() {
    for (const h of houses.values()) {
      v.set(h.pos.x, (h.kind === "rest" ? 3.5 : h.h + (h.kind === "boss" ? 2.6 : 2)), h.pos.z).project(camera);
      const vis = v.z < 1 && v.x > -1.1 && v.x < 1.1 && v.y > -1.1 && v.y < 1.1;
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
  let framed = false;
  document.addEventListener("visibilitychange", () => { if (document.hidden) { if (raf) cancelAnimationFrame(raf); raf = 0; } else if (running && !raf) { last = performance.now(); raf = requestAnimationFrame(tick); } });
  function resetView() { frameCamera(); needFrame = true; }
  return { update, setVisible, resetView };
}

function esc(s) { return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

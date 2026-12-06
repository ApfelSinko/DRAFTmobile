const canvas = document.getElementById('cad-canvas');
const ctx = canvas.getContext('2d');
const cam = { x: 0, y: 0, zoom: 1.0 };
const GRID_STEP = 20, INF_LEN = 10000;
const opts = { snapGrid: true, snapObj: true, ortho: false, showStamp: true };
const curStyle = { dash: 'solid', width: 2, color: '#2c302e', fontSize: 16 };
const angleCfg = { arcs: '1', mode: 'deg', greek: 'α', customDeg: 45, customText: '', dir: -1 };

let layers = new Array(
  { id: 'main', name: 'Основной контур', visible: true, locked: false },
  { id: 'aux', name: 'Построения', visible: true, locked: false },
  { id: 'dims', name: 'Размеры и текст', visible: true, locked: false }
);
let activeLayerId = 'main', shapes = new Array(), history = new Array();
let selectedIdx = -1, draftShape = null, snapIndicator = null, areaSubSegments = new Array();

function isMobileView() {
  return window.innerWidth <= 768;
}

function resizeCanvas() {
  const r = canvas.parentElement.getBoundingClientRect();
  canvas.width = Math.max(1, Math.floor(r.width));
  canvas.height = Math.max(1, Math.floor(r.height));
  render();
}
window.addEventListener('resize', resizeCanvas);

function getNextPointName(list) {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', subs = '₀₁₂₃₄₅₆₇₈₉';
  const cnt = list.filter(s => s.type === 'point').length;
  const ch = letters.charAt(cnt % 26), cyc = Math.floor(cnt / 26);
  return cyc === 0 ? ch : ch + String(cyc).split('').map(d => subs.charAt(+d)).join('');
}

function renderLayersUI() {
  const el = document.getElementById('layers-list');
  if (!el) return;
  el.innerHTML = layers.map(l => `
    <div class="layer-item ${l.id === activeLayerId ? 'active' : ''}" onclick="activeLayerId='${l.id}';renderLayersUI()">
      <span>${l.name}</span>
      <div class="layer-btns" onclick="event.stopPropagation()">
        <button type="button" onclick="toggleLayerProp('${l.id}','visible')">${l.visible ? '👁️' : '🚫'}</button>
        <button type="button" onclick="toggleLayerProp('${l.id}','locked')">${l.locked ? '🔒' : '🔓'}</button>
      </div>
    </div>`).join('');
}

function toggleLayerProp(id, p) {
  const l = layers.find(x => x.id === id);
  if (l) {
    Reflect.set(l, p, !Reflect.get(l, p));
    renderLayersUI();
    render();
  }
}

function addLayer() {
  const id = 'l_' + Date.now();
  layers.push({ id, name: 'Слой ' + (layers.length + 1), visible: true, locked: false });
  activeLayerId = id;
  renderLayersUI();
}
function isLayerVisible(id) {
  const l = layers.find(x => x.id === (id || 'main'));
  return l ? l.visible : true;
}

function isLayerLocked(id) {
  const l = layers.find(x => x.id === (id || 'main'));
  return l ? l.locked : false;
}

function saveHistory() {
  history.push(JSON.stringify(shapes));
  if (history.length > 40) history.shift();
}

function undo() {
  if (!history.length) return;
  shapes = JSON.parse(history.pop());
  selectedIdx = -1;
  draftShape = null;
  areaSubSegments = new Array();
  render();
}

function toggleOpt(k, b) {
  Reflect.set(opts, k, !Reflect.get(opts, k));
  b.classList.toggle('active', Reflect.get(opts, k));
  render();
}

function toggleStamp() {
  opts.showStamp = !opts.showStamp;
  document.getElementById('stamp-btn').classList.toggle('active', opts.showStamp);
  render();
}

function clearSheet() {
  if (!shapes.length) return;
  saveHistory();
  shapes = new Array();
  selectedIdx = -1;
  draftShape = null;
  areaSubSegments = new Array();
  render();
}

function screenToWorld(sx, sy) {
  return {
    x: (sx - canvas.width / 2 - cam.x) / cam.zoom,
    y: (sy - canvas.height / 2 - cam.y) / cam.zoom
  };
}

function makeInfiniteLine(px, py, ux, uy) {
  return {
    x1: px - ux * INF_LEN,
    y1: py - uy * INF_LEN,
    x2: px + ux * INF_LEN,
    y2: py + uy * INF_LEN
  };
}

function circleFrom3Points(p1, p2, p3) {
  const d = 2 * (p1.x * (p2.y - p3.y) + p2.x * (p3.y - p1.y) + p3.x * (p1.y - p2.y));
  if (Math.abs(d) < 0.001) return null;
  const ux = ((p1.x ** 2 + p1.y ** 2) * (p2.y - p3.y) + (p2.x ** 2 + p2.y ** 2) * (p3.y - p1.y) + (p3.x ** 2 + p3.y ** 2) * (p1.y - p2.y)) / d;
  const uy = ((p1.x ** 2 + p1.y ** 2) * (p3.x - p2.x) + (p2.x ** 2 + p2.y ** 2) * (p1.x - p3.x) + (p3.x ** 2 + p3.y ** 2) * (p2.x - p1.x)) / d;
  return { cx: ux, cy: uy, r: Math.hypot(p1.x - ux, p1.y - uy) };
}
function getShapeSegments(s) {
  if (new Array('line', 'infline', 'arrow', 'dim').includes(s.type)) {
    return new Array({ x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2 });
  }
  if (s.type === 'rect') {
    return new Array(
      { x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y1 },
      { x1: s.x2, y1: s.y1, x2: s.x2, y2: s.y2 },
      { x1: s.x2, y1: s.y2, x2: s.x1, y2: s.y2 },
      { x1: s.x1, y1: s.y2, x2: s.x1, y2: s.y1 }
    );
  }
  if (s.type === 'poly' && s.pts && s.pts.length > 1) {
    const segs = new Array();
    for (let i = 0; i < s.pts.length - 1; i++) {
      segs.push({ x1: s.pts.at(i).x, y1: s.pts.at(i).y, x2: s.pts.at(i + 1).x, y2: s.pts.at(i + 1).y });
    }
    return segs;
  }
  return new Array();
}

function intersectSegs(a, b) {
  const den = (a.x1 - a.x2) * (b.y1 - b.y2) - (a.y1 - a.y2) * (b.x1 - b.x2);
  if (Math.abs(den) < 1e-6) return null;
  const t = ((a.x1 - b.x1) * (b.y1 - b.y2) - (a.y1 - b.y1) * (b.x1 - b.x2)) / den;
  const u = -((a.x1 - a.x2) * (a.y1 - b.y1) - (a.y1 - a.y2) * (a.x1 - b.x1)) / den;
  return (t >= -1e-5 && t <= 1 + 1e-5 && u >= -1e-5 && u <= 1 + 1e-5)
    ? { x: a.x1 + t * (a.x2 - a.x1), y: a.y1 + t * (a.y2 - a.y1), t }
    : null;
}

function intersectSegCircle(seg, cx, cy, r) {
  const dx = seg.x2 - seg.x1, dy = seg.y2 - seg.y1, fx = seg.x1 - cx, fy = seg.y1 - cy;
  const a = dx * dx + dy * dy, b = 2 * (fx * dx + fy * dy), c = fx * fx + fy * fy - r * r;
  let disc = b * b - 4 * a * c;
  if (disc < 0 || a < 1e-6) return new Array();
  disc = Math.sqrt(disc);
  const pts = new Array();
  new Array((-b - disc) / (2 * a), (-b + disc) / (2 * a)).forEach(t => {
    if (t >= -1e-5 && t <= 1 + 1e-5) pts.push({ x: seg.x1 + t * dx, y: seg.y1 + t * dy, t });
  });
  return pts;
}

function findCircleNear(wx, wy) {
  let best = null, bestDiff = (isMobileView() ? 36 : 25) / cam.zoom;
  shapes.forEach(s => {
    if (!isLayerVisible(s.layer)) return;
    if (s.type === 'circle') {
      const r = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
      const diff = Math.abs(Math.hypot(wx - s.x1, wy - s.y1) - r);
      if (diff < bestDiff) { bestDiff = diff; best = { cx: s.x1, cy: s.y1, r }; }
    } else if (s.type === 'circle3' && s.pts.length === 3) {
      const c = circleFrom3Points(s.pts.at(0), s.pts.at(1), s.pts.at(2));
      if (c) {
        const diff = Math.abs(Math.hypot(wx - c.cx, wy - c.cy) - c.r);
        if (diff < bestDiff) { bestDiff = diff; best = c; }
      }
    }
  });
  return best;
}
function buildConstructedLine(tool, pts, style, cfg) {
  if (tool === 'infline' && pts.length >= 2) {
    const dx = pts.at(1).x - pts.at(0).x, dy = pts.at(1).y - pts.at(0).y, l = Math.hypot(dx, dy) || 1;
    return { type: 'infline', ...makeInfiniteLine(pts.at(0).x, pts.at(0).y, dx / l, dy / l), style };
  }
  if (tool === 'fixedAngle' && pts.length >= 2) {
    const v = pts.at(0), p1 = pts.at(1), a = Math.atan2(p1.y - v.y, p1.x - v.x) + ((cfg.customDeg || 45) * Math.PI / 180) * cfg.dir;
    return { type: 'infline', ...makeInfiniteLine(v.x, v.y, Math.cos(a), Math.sin(a)), auxPts: new Array({ ...v }), style };
  }
  if (tool === 'perp' && pts.length >= 2) {
    const mx = (pts.at(0).x + pts.at(1).x) / 2, my = (pts.at(0).y + pts.at(1).y) / 2;
    const dx = pts.at(1).x - pts.at(0).x, dy = pts.at(1).y - pts.at(0).y, l = Math.hypot(dx, dy) || 1;
    const ux = dx / l, uy = dy / l, nx = -uy, ny = ux;
    return { type: 'infline', ...makeInfiniteLine(mx, my, nx, ny), auxPts: new Array({ x: mx, y: my }), rightMark: { vx: mx, vy: my, ux, uy, nx, ny }, style };
  }
  if (tool === 'perpFrom' && pts.length >= 2) {
    const dx = pts.at(1).x - pts.at(0).x, dy = pts.at(1).y - pts.at(0).y, l = Math.hypot(dx, dy) || 1;
    const ux = dx / l, uy = dy / l, nx = -uy, ny = ux;
    return { type: 'infline', ...makeInfiniteLine(pts.at(0).x, pts.at(0).y, nx, ny), auxPts: new Array({ ...pts.at(0) }), rightMark: { vx: pts.at(0).x, vy: pts.at(0).y, ux, uy, nx, ny }, style };
  }
  if (tool === 'parallel' && pts.length >= 3) {
    const dx = pts.at(1).x - pts.at(0).x, dy = pts.at(1).y - pts.at(0).y, l = Math.hypot(dx, dy) || 1;
    return { type: 'infline', ...makeInfiniteLine(pts.at(2).x, pts.at(2).y, dx / l, dy / l), auxPts: new Array({ ...pts.at(2) }), style };
  }
  if (tool === 'perpTo' && pts.length >= 3) {
    const dx = pts.at(1).x - pts.at(0).x, dy = pts.at(1).y - pts.at(0).y, l2 = dx * dx + dy * dy || 1, l = Math.sqrt(l2);
    const ux = dx / l, uy = dy / l, nx = -uy, ny = ux, t = ((pts.at(2).x - pts.at(0).x) * dx + (pts.at(2).y - pts.at(0).y) * dy) / l2;
    const foot = { x: pts.at(0).x + t * dx, y: pts.at(0).y + t * dy };
    return { type: 'infline', ...makeInfiniteLine(foot.x, foot.y, nx, ny), auxPts: new Array(foot, { ...pts.at(2) }), rightMark: { vx: foot.x, vy: foot.y, ux, uy, nx, ny }, style };
  }
  if (tool === 'bisector' && pts.length >= 3) {
    const v = pts.at(0), p1 = pts.at(1), p2 = pts.at(2), d1 = Math.hypot(p1.x - v.x, p1.y - v.y) || 1, d2 = Math.hypot(p2.x - v.x, p2.y - v.y) || 1;
    let bx = (p1.x - v.x) / d1 + (p2.x - v.x) / d2, by = (p1.y - v.y) / d1 + (p2.y - v.y) / d2, bl = Math.hypot(bx, by);
    if (bl < 0.001) { bx = -(p1.y - v.y) / d1; by = (p1.x - v.x) / d1; } else { bx /= bl; by /= bl; }
    return { type: 'infline', ...makeInfiniteLine(v.x, v.y, bx, by), auxPts: new Array({ ...v }), style };
  }
  return null;
}

function buildTangentLine(c, p, style, dir) {
  const dx = p.x - c.cx, dy = p.y - c.cy, d = Math.hypot(dx, dy);
  if (d < c.r - 2) return null;
  const ba = Math.atan2(dy, dx);
  if (Math.abs(d - c.r) <= 3) {
    return { type: 'infline', ...makeInfiniteLine(p.x, p.y, -Math.sin(ba), Math.cos(ba)), auxPts: new Array({ ...p }), style };
  }
  const ta = ba + dir * Math.acos(c.r / d), tx = c.cx + c.r * Math.cos(ta), ty = c.cy + c.r * Math.sin(ta);
  const ux = tx - p.x, uy = ty - p.y, l = Math.hypot(ux, uy) || 1;
  return { type: 'infline', ...makeInfiniteLine(tx, ty, ux / l, uy / l), auxPts: new Array({ x: tx, y: ty }, { ...p }), style };
}

function buildBiTangentLine(c1, c2, style, dir) {
  const dx = c2.cx - c1.cx, dy = c2.cy - c1.cy, d = Math.hypot(dx, dy);
  if (d < 1e-3) return null;
  const r2 = dir === -1 ? c2.r : -c2.r, dr = c1.r - r2;
  if (Math.abs(dr) > d) return null;
  const na = Math.atan2(dy, dx) + Math.acos(dr / d), nx = Math.cos(na), ny = Math.sin(na);
  const t1 = { x: c1.cx + c1.r * nx, y: c1.cy + c1.r * ny }, t2 = { x: c2.cx + r2 * nx, y: c2.cy + r2 * ny };
  const ux = t2.x - t1.x, uy = t2.y - t1.y, l = Math.hypot(ux, uy) || 1;
  return { type: 'infline', ...makeInfiniteLine(t1.x, t1.y, ux / l, uy / l), auxPts: new Array(t1, t2), style };
}
function updateParametricDependencies(list) {
  const ptMap = new Map();
  list.forEach(s => { if (s.type === 'point' && s.id) ptMap.set(s.id, { x: s.x1, y: s.y1 }); });
  list.forEach(s => {
    if (!s.refs) return;
    if (s.refs.p1 && ptMap.has(s.refs.p1)) { const p = ptMap.get(s.refs.p1); s.x1 = p.x; s.y1 = p.y; }
    if (s.refs.p2 && ptMap.has(s.refs.p2)) { const p = ptMap.get(s.refs.p2); s.x2 = p.x; s.y2 = p.y; }
    if (s.refs.pts && s.pts) {
      s.refs.pts.forEach((pid, idx) => {
        if (pid && ptMap.has(pid) && s.pts.at(idx)) s.pts.splice(idx, 1, { ...ptMap.get(pid) });
      });
    }
    if (s.constructTool && s.refs.cPts && s.rawConstructPts) {
      const res = s.rawConstructPts.map((rp, idx) => {
        const pid = s.refs.cPts.at(idx);
        if (pid && ptMap.has(pid)) {
          s.rawConstructPts.splice(idx, 1, { ...ptMap.get(pid) });
          return s.rawConstructPts.at(idx);
        }
        return rp;
      });
      const rb = buildConstructedLine(s.constructTool, res, s.style, s.constructCfg || { customDeg: 45, dir: -1 });
      if (rb) { s.x1 = rb.x1; s.y1 = rb.y1; s.x2 = rb.x2; s.y2 = rb.y2; s.auxPts = rb.auxPts; s.rightMark = rb.rightMark; }
    }
  });
}

function extractSubSegmentAt(wx, wy) {
  let best = null, bd = (isMobileView() ? 24 : 14) / cam.zoom;
  shapes.forEach(s => {
    if (!isLayerVisible(s.layer)) return;
    getShapeSegments(s).forEach(seg => {
      const l2 = (seg.x2 - seg.x1) ** 2 + (seg.y2 - seg.y1) ** 2;
      if (!l2) return;
      const t = Math.max(0, Math.min(1, ((wx - seg.x1) * (seg.x2 - seg.x1) + (wy - seg.y1) * (seg.y2 - seg.y1)) / l2));
      const d = Math.hypot(wx - (seg.x1 + t * (seg.x2 - seg.x1)), wy - (seg.y1 + t * (seg.y2 - seg.y1)));
      if (d < bd) { bd = d; best = { seg, t }; }
    });
  });
  if (!best) return null;
  const { seg, t: ct } = best, ts = new Array(0, 1);
  shapes.forEach(o => {
    if (!isLayerVisible(o.layer)) return;
    getShapeSegments(o).forEach(os => {
      if (os.x1 === seg.x1 && os.y1 === seg.y1 && os.x2 === seg.x2 && os.y2 === seg.y2) return;
      const h = intersectSegs(seg, os);
      if (h && h.t > 1e-4 && h.t < 1 - 1e-4) ts.push(h.t);
    });
  });
  ts.sort((a, b) => a - b);
  let tL = 0, tR = 1;
  for (let i = 0; i < ts.length - 1; i++) {
    if (ct >= ts.at(i) - 1e-4 && ct <= ts.at(i + 1) + 1e-4) { tL = ts.at(i); tR = ts.at(i + 1); break; }
  }
  return {
    x1: seg.x1 + tL * (seg.x2 - seg.x1),
    y1: seg.y1 + tL * (seg.y2 - seg.y1),
    x2: seg.x1 + tR * (seg.x2 - seg.x1),
    y2: seg.y1 + tR * (seg.y2 - seg.y1)
  };
}

function updateAreaMeasureBox() {
  const box = document.getElementById('measure-box'), sc = 10 / GRID_STEP;
  if (!areaSubSegments.length) {
    box.innerHTML = 'Выбери «Площадь/Перим.» и кликай по сторонам замкнутого контура.';
    return;
  }
  let pPx = 0;
  areaSubSegments.forEach(s => { pPx += Math.hypot(s.x2 - s.x1, s.y2 - s.y1); });
  const rem = areaSubSegments.map(s => ({ ...s })), chain = new Array(rem.shift()), eps = 2.0;
  while (rem.length > 0) {
    const tail = chain.at(-1);
    let fi = -1, fl = false;
    for (let i = 0; i < rem.length; i++) {
      if (Math.hypot(rem.at(i).x1 - tail.x2, rem.at(i).y1 - tail.y2) < eps) { fi = i; fl = false; break; }
      if (Math.hypot(rem.at(i).x2 - tail.x2, rem.at(i).y2 - tail.y2) < eps) { fi = i; fl = true; break; }
    }
    if (fi === -1) break;
    const nxt = rem.splice(fi, 1).at(0);
    chain.push(fl ? { x1: nxt.x2, y1: nxt.y2, x2: nxt.x1, y2: nxt.y1 } : nxt);
  }
  const closed = chain.length >= 3 && rem.length === 0 && Math.hypot(chain.at(-1).x2 - chain.at(0).x1, chain.at(-1).y2 - chain.at(0).y1) < eps;
  if (closed) {
    let a2 = 0;
    chain.forEach(s => { a2 += (s.x1 * s.y2 - s.x2 * s.y1); });
    box.innerHTML = `✅ <b>Контур замкнут (${chain.length} стор.)</b><br>Площадь S: <b>${(Math.abs(a2) * 0.5 * sc * sc).toFixed(1)} мм²</b><br>Периметр P: <b>${(pPx * sc).toFixed(1)} мм</b>`;
  } else {
    box.innerHTML = `Выбрано отрезков: <b>${areaSubSegments.length}</b><br>Сумма длин: <b>${(pPx * sc).toFixed(1)} мм</b><br><i>Кликни остальные стороны, чтобы замкнуть контур.</i>`;
  }
}
function getSnappedPoint(sx, sy, anchor = null) {
  let wPt = screenToWorld(sx, sy);
  snapIndicator = null;
  if ((opts.ortho || shiftDown) && anchor) {
    if (Math.abs(wPt.x - anchor.x) > Math.abs(wPt.y - anchor.y)) wPt.y = anchor.y;
    else wPt.x = anchor.x;
  }
  if (opts.snapObj) {
    const tol = (isMobileView() ? 24 : 14) / cam.zoom;
    let bd = tol, bp = null;
    const consider = (px, py, kind, prio = 0, ptId = null) => {
      const rd = Math.hypot(wPt.x - px, wPt.y - py);
      if (rd < tol && (rd - prio) < bd) { bd = rd - prio; bp = { x: px, y: py, kind, ptId }; }
    };
    const segs = new Array(), circs = new Array();
    shapes.forEach(s => {
      if (!isLayerVisible(s.layer)) return;
      if (s.type === 'point') consider(s.x1, s.y1, 'node', 6, s.id);
      if (new Array('line', 'arrow', 'dim').includes(s.type)) {
        consider(s.x1, s.y1, 'node', 3);
        consider(s.x2, s.y2, 'node', 3);
        consider((s.x1 + s.x2) / 2, (s.y1 + s.y2) / 2, 'node', 2);
      } else if (s.type === 'rect') {
        consider(s.x1, s.y1, 'node', 3);
        consider(s.x2, s.y1, 'node', 3);
        consider(s.x2, s.y2, 'node', 3);
        consider(s.x1, s.y2, 'node', 3);
      } else if (s.type === 'circle') {
        consider(s.x1, s.y1, 'node', 3);
        circs.push({ cx: s.x1, cy: s.y1, r: Math.hypot(s.x2 - s.x1, s.y2 - s.y1) });
      } else if (s.type === 'circle3' && s.pts.length === 3) {
        const c = circleFrom3Points(s.pts.at(0), s.pts.at(1), s.pts.at(2));
        if (c) { consider(c.cx, c.cy, 'node', 3); circs.push(c); }
      } else if (s.type === 'poly') {
        s.pts.forEach(p => consider(p.x, p.y, 'node', 3));
      }
      if (s.auxPts) s.auxPts.forEach(p => consider(p.x, p.y, 'node', 3));
      getShapeSegments(s).forEach(sg => segs.push(sg));
    });
    for (let i = 0; i < segs.length; i++) {
      for (let j = i + 1; j < segs.length; j++) {
        const h = intersectSegs(segs.at(i), segs.at(j));
        if (h) consider(h.x, h.y, 'cross', 4);
      }
      circs.forEach(c => intersectSegCircle(segs.at(i), c.cx, c.cy, c.r).forEach(h => consider(h.x, h.y, 'cross', 4)));
    }
    segs.forEach(sg => {
      const dx = sg.x2 - sg.x1, dy = sg.y2 - sg.y1, l2 = dx * dx + dy * dy;
      if (l2 > 0) {
        const t = Math.max(0, Math.min(1, ((wPt.x - sg.x1) * dx + (wPt.y - sg.y1) * dy) / l2));
        consider(sg.x1 + t * dx, sg.y1 + t * dy, 'edge', 0);
      }
    });
    circs.forEach(c => {
      const d = Math.hypot(wPt.x - c.cx, wPt.y - c.cy) || 1;
      consider(c.cx + ((wPt.x - c.cx) / d) * c.r, c.cy + ((wPt.y - c.cy) / d) * c.r, 'edge', 0);
    });
    if (bp) {
      snapIndicator = bp;
      return { x: bp.x, y: bp.y, ptId: bp.ptId };
    }
  }
  if (opts.snapGrid) {
    wPt.x = Math.round(wPt.x / GRID_STEP) * GRID_STEP;
    wPt.y = Math.round(wPt.y / GRID_STEP) * GRID_STEP;
  }
  return { x: wPt.x, y: wPt.y, ptId: null };
}
function drawRightAngleMark(vx, vy, ux, uy, nx, ny) {
  ctx.save();
  ctx.setLineDash(new Array());
  const sz = 9;
  ctx.beginPath();
  ctx.moveTo(vx + ux * sz, vy + uy * sz);
  ctx.lineTo(vx + ux * sz + nx * sz, vy + uy * sz + ny * sz);
  ctx.lineTo(vx + nx * sz, vy + ny * sz);
  ctx.stroke();
  ctx.restore();
}

function drawShape(s, sel = false) {
  if (!isLayerVisible(s.layer)) return;
  ctx.save();
  ctx.strokeStyle = sel ? '#c2593f' : s.style.color;
  ctx.lineWidth = s.style.width * (sel ? 1.5 : 1);
  ctx.setLineDash(s.style.dash === 'dashed' ? new Array(10, 6) : s.style.dash === 'center' ? new Array(16, 4, 3, 4) : new Array());
  ctx.fillStyle = sel ? '#c2593f' : s.style.color;

  if (s.type === 'point') {
    ctx.setLineDash(new Array());
    ctx.beginPath(); ctx.arc(s.x1, s.y1, 4, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(s.x1, s.y1, 7, 0, Math.PI * 2); ctx.stroke();
    if (s.label) { ctx.font = 'bold 14px sans-serif'; ctx.fillText(s.label, s.x1 + 9, s.y1 - 8); }
  } else if (s.type === 'line' || s.type === 'infline') {
    ctx.beginPath(); ctx.moveTo(s.x1, s.y1); ctx.lineTo(s.x2, s.y2); ctx.stroke();
    if (s.rightMark) drawRightAngleMark(s.rightMark.vx, s.rightMark.vy, s.rightMark.ux, s.rightMark.uy, s.rightMark.nx, s.rightMark.ny);
  } else if (s.type === 'rect') {
    ctx.strokeRect(s.x1, s.y1, s.x2 - s.x1, s.y2 - s.y1);
  } else if (s.type === 'circle') {
    ctx.beginPath(); ctx.arc(s.x1, s.y1, Math.hypot(s.x2 - s.x1, s.y2 - s.y1), 0, Math.PI * 2); ctx.stroke();
  } else if (s.type === 'circle3') {
    if (s.pts.length === 2) {
      ctx.setLineDash(new Array(4, 4));
      ctx.beginPath(); ctx.moveTo(s.pts.at(0).x, s.pts.at(0).y); ctx.lineTo(s.pts.at(1).x, s.pts.at(1).y); ctx.stroke();
    } else if (s.pts.length === 3) {
      const c = circleFrom3Points(s.pts.at(0), s.pts.at(1), s.pts.at(2));
      if (c && c.r < 6000) { ctx.beginPath(); ctx.arc(c.cx, c.cy, c.r, 0, Math.PI * 2); ctx.stroke(); }
    }
  } else if (s.type === 'poly' && s.pts.length > 1) {
    ctx.beginPath();
    s.pts.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
    ctx.stroke();
  } else if (s.type === 'arc') {
    if (s.pts.length === 2) {
      ctx.setLineDash(new Array(4, 4));
      ctx.beginPath(); ctx.moveTo(s.pts.at(0).x, s.pts.at(0).y); ctx.lineTo(s.pts.at(1).x, s.pts.at(1).y); ctx.stroke();
    } else if (s.pts.length === 3) {
      const c = circleFrom3Points(s.pts.at(0), s.pts.at(1), s.pts.at(2));
      if (c && c.r < 4000) {
        const a1 = Math.atan2(s.pts.at(0).y - c.cy, s.pts.at(0).x - c.cx);
        const a3 = Math.atan2(s.pts.at(2).y - c.cy, s.pts.at(2).x - c.cx);
        const cr = (s.pts.at(1).x - s.pts.at(0).x) * (s.pts.at(2).y - s.pts.at(0).y) - (s.pts.at(1).y - s.pts.at(0).y) * (s.pts.at(2).x - s.pts.at(0).x);
        ctx.beginPath(); ctx.arc(c.cx, c.cy, c.r, a1, a3, cr < 0); ctx.stroke();
      }
    }
  }
  else if (s.type === 'angle') {
    ctx.setLineDash(new Array());
    if (s.pts.length >= 2) {
      ctx.beginPath(); ctx.moveTo(s.pts.at(0).x, s.pts.at(0).y); ctx.lineTo(s.pts.at(1).x, s.pts.at(1).y); ctx.stroke();
    }
    if (s.pts.length === 3) {
      ctx.beginPath(); ctx.moveTo(s.pts.at(0).x, s.pts.at(0).y); ctx.lineTo(s.pts.at(2).x, s.pts.at(2).y); ctx.stroke();
      const v = s.pts.at(0), p1 = s.pts.at(1), p2 = s.pts.at(2);
      const a1 = Math.atan2(p1.y - v.y, p1.x - v.x), a2 = Math.atan2(p2.y - v.y, p2.x - v.x);
      let diff = a2 - a1;
      while (diff <= -Math.PI) diff += Math.PI * 2;
      while (diff > Math.PI) diff -= Math.PI * 2;
      const cfg = s.angleCfg || { arcs: '1', mode: 'deg', greek: 'α', customText: '' };
      const deg = Math.abs((diff * 180) / Math.PI).toFixed(1);
      const bR = Math.min(38, Math.hypot(p1.x - v.x, p1.y - v.y) * 0.55, Math.hypot(p2.x - v.x, p2.y - v.y) * 0.55);
      const midA = a1 + diff / 2;
      if (cfg.arcs === 'right') {
        drawRightAngleMark(v.x, v.y, Math.cos(a1), Math.sin(a1), Math.cos(a1 + diff), Math.sin(a1 + diff));
      } else {
        const cnt = cfg.arcs === '2' ? 2 : cfg.arcs === '3' ? 3 : 1;
        for (let k = 0; k < cnt; k++) {
          ctx.beginPath(); ctx.arc(v.x, v.y, bR + k * 5, a1, a1 + diff, diff < 0); ctx.stroke();
        }
        if (cfg.arcs === 'tick') {
          ctx.beginPath();
          ctx.moveTo(v.x + Math.cos(midA) * (bR - 5), v.y + Math.sin(midA) * (bR - 5));
          ctx.lineTo(v.x + Math.cos(midA) * (bR + 5), v.y + Math.sin(midA) * (bR + 5));
          ctx.stroke();
        }
      }
      const lbl = cfg.mode === 'none' ? '' : cfg.mode === 'custom' ? (cfg.customText || '') : cfg.mode === 'greek' ? cfg.greek : cfg.mode === 'both' ? `${cfg.greek} = ${deg}°` : `${deg}°`;
      if (lbl) {
        const lR = bR + (cfg.arcs === '3' ? 24 : 18);
        const tx = v.x + Math.cos(midA) * lR, ty = v.y + Math.sin(midA) * lR;
        const bw = Math.max(32, lbl.length * 8 + 10);
        ctx.font = 'bold 13px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillStyle = '#f6f3eb'; ctx.fillRect(tx - bw / 2, ty - 9, bw, 18);
        ctx.fillStyle = sel ? '#c2593f' : s.style.color; ctx.fillText(lbl, tx, ty);
      }
    }
  }
  else if (s.type === 'eqMark') {
    ctx.setLineDash(new Array());
    const mx = (s.x1 + s.x2) / 2, my = (s.y1 + s.y2) / 2;
    const dx = s.x2 - s.x1, dy = s.y2 - s.y1, len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len, nx = -uy, ny = ux;
    const mode = s.markStyle || '1', tickH = 7;
    if (mode === 'tick') {
      ctx.beginPath();
      for (let t = -9; t <= 9; t += 1.5) {
        const px = mx + ux * t + nx * Math.sin(t * 0.6) * 3.5;
        const py = my + uy * t + ny * Math.sin(t * 0.6) * 3.5;
        if (t === -9) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();
    } else {
      const cnt = mode === '2' ? 2 : mode === '3' ? 3 : 1;
      const gap = 4.5, startOff = -((cnt - 1) * gap) / 2;
      for (let k = 0; k < cnt; k++) {
        const off = startOff + k * gap, cx = mx + ux * off, cy = my + uy * off;
        ctx.beginPath(); ctx.moveTo(cx - nx * tickH, cy - ny * tickH); ctx.lineTo(cx + nx * tickH, cy + ny * tickH); ctx.stroke();
      }
    }
  } else if (s.type === 'arrow' || s.type === 'dim') {
    ctx.setLineDash(new Array());
    ctx.beginPath(); ctx.moveTo(s.x1, s.y1); ctx.lineTo(s.x2, s.y2); ctx.stroke();
    const ang = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
    const head = (px, py, d) => {
      ctx.beginPath(); ctx.moveTo(px, py);
      ctx.lineTo(px - Math.cos(d - 0.35) * 11, py - Math.sin(d - 0.35) * 11);
      ctx.lineTo(px - Math.cos(d + 0.35) * 11, py - Math.sin(d + 0.35) * 11);
      ctx.closePath(); ctx.fill();
    };
    head(s.x2, s.y2, ang);
    if (s.type === 'dim') {
      head(s.x1, s.y1, ang + Math.PI);
      const mm = Math.round((Math.hypot(s.x2 - s.x1, s.y2 - s.y1) / GRID_STEP) * 10);
      const mx = (s.x1 + s.x2) / 2, my = (s.y1 + s.y2) / 2;
      ctx.font = 'bold 13px monospace'; ctx.textAlign = 'center';
      ctx.fillStyle = '#f6f3eb'; ctx.fillRect(mx - 28, my - 18, 56, 16);
      ctx.fillStyle = sel ? '#c2593f' : s.style.color; ctx.fillText(mm + ' мм', mx, my - 6);
    }
  } else if (s.type === 'text') {
    ctx.font = `600 ${s.style.fontSize}px 'Segoe UI', sans-serif`;
    ctx.textBaseline = 'top';
    ctx.fillText(s.text, s.x1, s.y1);
  }
  ctx.restore();
}
function render() {
  updateParametricDependencies(shapes);
  ctx.fillStyle = '#f6f3eb';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.translate(canvas.width / 2 + cam.x, canvas.height / 2 + cam.y);
  ctx.scale(cam.zoom, cam.zoom);

  const l = (-canvas.width / 2 - cam.x) / cam.zoom, r = (canvas.width / 2 - cam.x) / cam.zoom;
  const t = (-canvas.height / 2 - cam.y) / cam.zoom, b = (canvas.height / 2 - cam.y) / cam.zoom;

  for (let x = Math.floor(l / GRID_STEP) * GRID_STEP; x < r; x += GRID_STEP) {
    ctx.strokeStyle = Math.round(x / GRID_STEP) % 5 === 0 ? 'rgba(77,110,93,0.22)' : 'rgba(77,110,93,0.09)';
    ctx.lineWidth = 1 / cam.zoom;
    ctx.beginPath(); ctx.moveTo(x, t); ctx.lineTo(x, b); ctx.stroke();
  }
  for (let y = Math.floor(t / GRID_STEP) * GRID_STEP; y < b; y += GRID_STEP) {
    ctx.strokeStyle = Math.round(y / GRID_STEP) % 5 === 0 ? 'rgba(77,110,93,0.22)' : 'rgba(77,110,93,0.09)';
    ctx.lineWidth = 1 / cam.zoom;
    ctx.beginPath(); ctx.moveTo(l, y); ctx.lineTo(r, y); ctx.stroke();
  }

  shapes.forEach((s, idx) => drawShape(s, idx === selectedIdx));
  if (draftShape) drawShape(draftShape, false);

  if (areaSubSegments.length > 0) {
    ctx.save(); ctx.strokeStyle = '#3b7a57'; ctx.lineWidth = 4 / cam.zoom;
    areaSubSegments.forEach(sg => { ctx.beginPath(); ctx.moveTo(sg.x1, sg.y1); ctx.lineTo(sg.x2, sg.y2); ctx.stroke(); });
    ctx.restore();
  }

  if (snapIndicator) {
    ctx.save();
    const mob = isMobileView();
    const sz = (mob ? 9 : 6) / cam.zoom;
    ctx.lineWidth = (mob ? 2.5 : 2) / cam.zoom;
    if (snapIndicator.kind === 'cross') {
      ctx.strokeStyle = '#c2593f'; ctx.beginPath();
      ctx.moveTo(snapIndicator.x - sz, snapIndicator.y - sz); ctx.lineTo(snapIndicator.x + sz, snapIndicator.y + sz);
      ctx.moveTo(snapIndicator.x + sz, snapIndicator.y - sz); ctx.lineTo(snapIndicator.x - sz, snapIndicator.y + sz); ctx.stroke();
    } else if (snapIndicator.kind === 'edge') {
      ctx.strokeStyle = '#4d6e5d'; ctx.beginPath();
      ctx.moveTo(snapIndicator.x, snapIndicator.y - sz); ctx.lineTo(snapIndicator.x + sz, snapIndicator.y);
      ctx.lineTo(snapIndicator.x, snapIndicator.y + sz); ctx.lineTo(snapIndicator.x - sz, snapIndicator.y); ctx.closePath(); ctx.stroke();
    } else {
      ctx.strokeStyle = '#2b7a53'; ctx.strokeRect(snapIndicator.x - sz, snapIndicator.y - sz, sz * 2, sz * 2);
    }
    ctx.restore();
  }
  ctx.restore();

  if (opts.showStamp) {
    const mob = isMobileView();
    const bw = mob ? 186 : 270, bh = mob ? 52 : 74, pad = mob ? 8 : 16;
    const x = canvas.width - bw - pad, y = canvas.height - bh - pad;
    ctx.fillStyle = 'rgba(252,250,245,0.93)'; ctx.strokeStyle = '#2c302e'; ctx.lineWidth = mob ? 1.2 : 1.5;
    ctx.fillRect(x, y, bw, bh); ctx.strokeRect(x, y, bw, bh);
    if (mob) {
      ctx.beginPath(); ctx.moveTo(x, y + 19); ctx.lineTo(x + bw, y + 19); ctx.moveTo(x, y + 36); ctx.lineTo(x + bw, y + 36); ctx.stroke();
      ctx.fillStyle = '#2c302e'; ctx.font = 'bold 10px sans-serif'; ctx.textAlign = 'left'; ctx.fillText('DRAFT // CAD', x + 7, y + 13);
      ctx.font = '10px monospace'; ctx.fillText(`М ${Math.round(cam.zoom * 100)}% • Объектов: ${shapes.length}`, x + 7, y + 31);
      ctx.fillStyle = '#6c736e'; ctx.fillText('А4 • ' + new Date().toLocaleDateString('ru-RU'), x + 7, y + 47);
    } else {
      ctx.beginPath(); ctx.moveTo(x, y + 26); ctx.lineTo(x + bw, y + 26); ctx.moveTo(x, y + 50); ctx.lineTo(x + bw, y + 50);
      ctx.moveTo(x + 170, y); ctx.lineTo(x + 170, y + bh); ctx.stroke();
      ctx.fillStyle = '#2c302e'; ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'left'; ctx.fillText('ЧЕРТЁЖ // PARAMETRIC CAD', x + 10, y + 17);
      ctx.font = '11px monospace'; ctx.fillText('Масштаб: ' + Math.round(cam.zoom * 100) + '%', x + 178, y + 17);
      ctx.fillText('Объектов: ' + shapes.length, x + 10, y + 42); ctx.fillText('Лист А4', x + 178, y + 42);
      ctx.fillStyle = '#6c736e'; ctx.fillText('Дата: ' + new Date().toLocaleDateString('ru-RU'), x + 10, y + 66);
    }
  }
}

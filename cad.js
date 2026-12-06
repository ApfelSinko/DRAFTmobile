const canvas = document.getElementById('cad-canvas');
const ctx = canvas.getContext('2d');
const GRID_PX = 20;

let shapes = [];
let history = [];
let layers = [
  { id: 'main', name: 'Основной контур', visible: true, color: '#2c302e' },
  { id: 'aux',  name: 'Построения',      visible: true, color: '#5c768d' },
  { id: 'dim',  name: 'Размеры и текст', visible: true, color: '#8c4a32' }
];
let activeLayer = 'main';
let curTool = 'select';
let curStyle = { dash: 'solid', width: 2, color: '#2c302e', fontSize: 16 };
let opts = { snapGrid: true, snapObj: true, ortho: false, showStamp: true };
let angleCfg = { arcs: '1', mode: 'deg', greek: 'α', customDeg: 45, dir: -1, customText: '' };

let view = { x: 0, y: 0, zoom: 1 };
let draft = null;
let polyPts = [];
let areaSel = [];
let selectedIdx = -1;
let dragOffset = null;
let dragVertex = null;
let snapPt = null;
let isPanning = false;
let panStart = { x: 0, y: 0 };
let mousePos = { x: 0, y: 0 };
let pendingModalAction = null;

function saveState() {
  history.push(JSON.stringify(shapes));
  if (history.length > 45) history.shift();
}

function undo() {
  if (!history.length) return;
  shapes = JSON.parse(history.pop());
  selectedIdx = -1;
  polyPts = [];
  draft = null;
  const finBtn = document.getElementById('finish-poly-btn');
  if (finBtn) finBtn.style.display = 'none';
  render();
}

function renderLayers() {
  const box = document.getElementById('layers-list');
  if (!box) return;
  box.innerHTML = '';
  layers.forEach(l => {
    const div = document.createElement('div');
    div.className = 'layer-item' + (l.id === activeLayer ? ' active' : '');
    div.innerHTML = `<span onclick="activeLayer='${l.id}';renderLayers()">${l.name}</span>
      <div>
        <button class="mini" onclick="toggleLayerVis('${l.id}')">${l.visible ? '👁' : '🚫'}</button>
        <span style="display:inline-block;width:11px;height:11px;border-radius:50%;background:${l.color};vertical-align:middle;margin-left:4px;"></span>
      </div>`;
    box.appendChild(div);
  });
}

function toggleLayerVis(id) {
  const l = layers.find(x => x.id === id);
  if (l) { l.visible = !l.visible; renderLayers(); render(); }
}

function addLayer() {
  const name = prompt('Название нового слоя:', 'Детали ' + (layers.length + 1));
  if (!name) return;
  const cols = ['#4d6e5d', '#6b5b95', '#884c39', '#3b6e8c'];
  const id = 'layer_' + Date.now();
  layers.push({ id, name, visible: true, color: cols[layers.length % cols.length] });
  activeLayer = id;
  renderLayers();
}

function toWorld(sx, sy) {
  return { x: (sx - view.x) / view.zoom, y: (sy - view.y) / view.zoom };
}

function toScreen(wx, wy) {
  return { x: wx * view.zoom + view.x, y: wy * view.zoom + view.y };
}

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function applyOrtho(base, pt) {
  if (!opts.ortho || !base) return pt;
  return Math.abs(pt.x - base.x) > Math.abs(pt.y - base.y)
    ? { x: pt.x, y: base.y }
    : { x: base.x, y: pt.y };
}

function circleFrom3Pts(p1, p2, p3) {
  const D = 2 * (p1.x * (p2.y - p3.y) + p2.x * (p3.y - p1.y) + p3.x * (p1.y - p2.y));
  if (Math.abs(D) < 1e-5) return null;
  const ux = ((p1.x ** 2 + p1.y ** 2) * (p2.y - p3.y) + (p2.x ** 2 + p2.y ** 2) * (p3.y - p1.y) + (p3.x ** 2 + p3.y ** 2) * (p1.y - p2.y)) / D;
  const uy = ((p1.x ** 2 + p1.y ** 2) * (p3.x - p2.x) + (p2.x ** 2 + p2.y ** 2) * (p1.x - p3.x) + (p3.x ** 2 + p3.y ** 2) * (p2.x - p1.x)) / D;
  const c = { x: ux, y: uy };
  return { c, r: dist(c, p1) };
}

function projOnSeg(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  if (!l2) return { x: a.x, y: a.y, t: 0 };
  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2;
  return { x: a.x + t * dx, y: a.y + t * dy, t };
}

function lineLineIntersect(a1, a2, b1, b2, segOnly = false) {
  const d = (a1.x - a2.x) * (b1.y - b2.y) - (a1.y - a2.y) * (b1.x - b2.x);
  if (Math.abs(d) < 1e-6) return null;
  const t = ((a1.x - b1.x) * (b1.y - b2.y) - (a1.y - b1.y) * (b1.x - b2.x)) / d;
  const u = -((a1.x - a2.x) * (a1.y - b1.y) - (a1.y - a2.y) * (a1.x - b1.x)) / d;
  if (segOnly && (t < 0 || t > 1 || u < 0 || u > 1)) return null;
  return { x: a1.x + t * (a2.x - a1.x), y: a1.y + t * (a2.y - a1.y) };
}

function lineCircleIntersect(p1, p2, c, r) {
  const dx = p2.x - p1.x, dy = p2.y - p1.y;
  const fx = p1.x - c.x, fy = p1.y - c.y;
  const a = dx * dx + dy * dy, b = 2 * (fx * dx + fy * dy), cc = fx * fx + fy * fy - r * r;
  let disc = b * b - 4 * a * cc;
  if (disc < 0 || a < 1e-8) return [];
  disc = Math.sqrt(disc);
  return [(-b - disc) / (2 * a), (-b + disc) / (2 * a)]
    .filter(t => t >= 0 && t <= 1)
    .map(t => ({ x: p1.x + t * dx, y: p1.y + t * dy }));
}

function circleCircleIntersect(c1, r1, c2, r2) {
  const d = dist(c1, c2);
  if (d > r1 + r2 || d < Math.abs(r1 - r2) || d < 1e-6) return [];
  const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, r1 * r1 - a * a));
  const x2 = c1.x + a * (c2.x - c1.x) / d;
  const y2 = c1.y + a * (c2.y - c1.y) / d;
  return [
    { x: x2 + h * (c2.y - c1.y) / d, y: y2 - h * (c2.x - c1.x) / d },
    { x: x2 - h * (c2.y - c1.y) / d, y: y2 + h * (c2.x - c1.x) / d }
  ];
}

function getSnapPoints() {
  const pts = [];
  const segs = [];
  const circles = [];

  shapes.forEach(s => {
    const l = layers.find(x => x.id === s.layer);
    if (l && !l.visible) return;
    if (s.type === 'point') pts.push({ x: s.p.x, y: s.p.y, kind: 'Точка' });
    if (['line', 'dim', 'arrow', 'eqMark'].includes(s.type)) {
      pts.push({ x: s.p1.x, y: s.p1.y, kind: 'Конец' }, { x: s.p2.x, y: s.p2.y, kind: 'Конец' });
      pts.push({ x: (s.p1.x + s.p2.x) / 2, y: (s.p1.y + s.p2.y) / 2, kind: 'Середина' });
      segs.push([s.p1, s.p2]);
    }
    if (s.type === 'poly') {
      s.pts.forEach((p, i) => {
        pts.push({ x: p.x, y: p.y, kind: 'Узел' });
        if (i < s.pts.length - 1) {
          pts.push({ x: (p.x + s.pts[i + 1].x) / 2, y: (p.y + s.pts[i + 1].y) / 2, kind: 'Середина' });
          segs.push([p, s.pts[i + 1]]);
        }
      });
    }
    if (s.type === 'rect') {
      const c = [
        { x: s.p1.x, y: s.p1.y }, { x: s.p2.x, y: s.p1.y },
        { x: s.p2.x, y: s.p2.y }, { x: s.p1.x, y: s.p2.y }
      ];
      c.forEach((p, i) => {
        const n = c[(i + 1) % 4];
        pts.push({ ...p, kind: 'Угол' }, { x: (p.x + n.x) / 2, y: (p.y + n.y) / 2, kind: 'Середина' });
        segs.push([p, n]);
      });
    }
    if (s.type === 'circle' || s.type === 'arc') {
      pts.push({ x: s.c.x, y: s.c.y, kind: 'Центр' });
      if (s.type === 'circle') {
        pts.push(
          { x: s.c.x + s.r, y: s.c.y, kind: 'Квадрант' }, { x: s.c.x - s.r, y: s.c.y, kind: 'Квадрант' },
          { x: s.c.x, y: s.c.y + s.r, kind: 'Квадрант' }, { x: s.c.x, y: s.c.y - s.r, kind: 'Квадрант' }
        );
        circles.push({ c: s.c, r: s.r });
      } else {
        pts.push(
          { x: s.c.x + s.r * Math.cos(s.a1), y: s.c.y + s.r * Math.sin(s.a1), kind: 'Конец дуги' },
          { x: s.c.x + s.r * Math.cos(s.a2), y: s.c.y + s.r * Math.sin(s.a2), kind: 'Конец дуги' }
        );
      }
    }
  });

  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const hit = lineLineIntersect(segs[i][0], segs[i][1], segs[j][0], segs[j][1], true);
      if (hit) pts.push({ ...hit, kind: 'Пересечение' });
    }
    circles.forEach(ci => lineCircleIntersect(segs[i][0], segs[i][1], ci.c, ci.r)
      .forEach(p => pts.push({ ...p, kind: 'Пересечение' })));
  }
  for (let i = 0; i < circles.length; i++) {
    for (let j = i + 1; j < circles.length; j++) {
      circleCircleIntersect(circles[i].c, circles[i].r, circles[j].c, circles[j].r)
        .forEach(p => pts.push({ ...p, kind: 'Пересечение' }));
    }
  }
  return pts;
}

function getSnapped(rawPt) {
  snapPt = null;
  if (opts.snapObj) {
    let best = null, minD = 18 / view.zoom;
    for (const p of getSnapPoints()) {
      const d = dist(rawPt, p);
      if (d < minD) { minD = d; best = p; }
    }
    if (best) { snapPt = best; return { x: best.x, y: best.y }; }
  }
  if (opts.snapGrid) {
    const step = GRID_PX / 2;
    return { x: Math.round(rawPt.x / step) * step, y: Math.round(rawPt.y / step) * step };
  }
  return rawPt;
}

function findRefPoint(id) {
  if (!id) return null;
  const s = shapes.find(x => x.id === id);
  if (!s) return null;
  if (s.type === 'point') return s.p;
  if (s.type === 'circle' || s.type === 'arc') return s.c;
  if (s.type === 'line') return s.p1;
  return null;
}

function updateParametrics() {
  shapes.forEach(s => {
    if (!s.param) return;
    const p = s.param;
    const refA = findRefPoint(p.aId), refB = findRefPoint(p.bId), refC = findRefPoint(p.cId);
    const refLine = shapes.find(x => x.id === p.lineId);
    const refCirc = shapes.find(x => x.id === p.circId);

    if (p.kind === 'midpoint' && refA && refB) {
      s.p = { x: (refA.x + refB.x) / 2, y: (refA.y + refB.y) / 2 };
    }
    if (p.kind === 'perpBisector' && refA && refB) {
      const mx = (refA.x + refB.x) / 2, my = (refA.y + refB.y) / 2;
      const ang = Math.atan2(refB.y - refA.y, refB.x - refA.x) + Math.PI / 2;
      s.p1 = { x: mx - Math.cos(ang) * p.len, y: my - Math.sin(ang) * p.len };
      s.p2 = { x: mx + Math.cos(ang) * p.len, y: my + Math.sin(ang) * p.len };
    }
    if (p.kind === 'bisector' && refA && refB && refC) {
      const a1 = Math.atan2(refA.y - refB.y, refA.x - refB.x);
      const a2 = Math.atan2(refC.y - refB.y, refC.x - refB.x);
      let diff = a2 - a1;
      while (diff > Math.PI) diff -= 2 * Math.PI;
      while (diff < -Math.PI) diff += 2 * Math.PI;
      const mid = a1 + diff / 2;
      s.p1 = { x: refB.x, y: refB.y };
      s.p2 = { x: refB.x + Math.cos(mid) * p.len, y: refB.y + Math.sin(mid) * p.len };
    }
    if (p.kind === 'perpFrom' && refA && refLine && refLine.p1) {
      const pr = projOnSeg(refA, refLine.p1, refLine.p2);
      s.p1 = { x: refA.x, y: refA.y };
      s.p2 = { x: pr.x, y: pr.y };
    }
    if (p.kind === 'perpTo' && refA && refLine && refLine.p1) {
      const ang = Math.atan2(refLine.p2.y - refLine.p1.y, refLine.p2.x - refLine.p1.x) + Math.PI / 2;
      s.p1 = { x: refA.x, y: refA.y };
      s.p2 = { x: refA.x + Math.cos(ang) * p.len, y: refA.y + Math.sin(ang) * p.len };
    }
    if (p.kind === 'parallel' && refA && refLine && refLine.p1) {
      const ang = Math.atan2(refLine.p2.y - refLine.p1.y, refLine.p2.x - refLine.p1.x);
      s.p1 = { x: refA.x - Math.cos(ang) * p.len, y: refA.y - Math.sin(ang) * p.len };
      s.p2 = { x: refA.x + Math.cos(ang) * p.len, y: refA.y + Math.sin(ang) * p.len };
    }
    if (p.kind === 'fixedAngle' && refA && refLine && refLine.p1) {
      const base = Math.atan2(refLine.p2.y - refLine.p1.y, refLine.p2.x - refLine.p1.x);
      const rad = base + p.dir * (p.deg * Math.PI / 180);
      s.p1 = { x: refA.x, y: refA.y };
      s.p2 = { x: refA.x + Math.cos(rad) * p.len, y: refA.y + Math.sin(rad) * p.len };
    }
    if (p.kind === 'tangent' && refA && refCirc && refCirc.c) {
      const d = dist(refA, refCirc.c);
      if (d >= refCirc.r) {
        const base = Math.atan2(refA.y - refCirc.c.y, refA.x - refCirc.c.x);
        const alpha = Math.acos(refCirc.r / d);
        const ang = base + p.sign * alpha;
        s.p1 = { x: refA.x, y: refA.y };
        s.p2 = { x: refCirc.c.x + refCirc.r * Math.cos(ang), y: refCirc.c.y + refCirc.r * Math.sin(ang) };
      }
    }
    if (p.kind === 'circle3' && refA && refB && refC) {
      const res = circleFrom3Pts(refA, refB, refC);
      if (res) { s.c = res.c; s.r = res.r; }
    }
    if (p.kind === 'angle' && refA && refB && refC) {
      s.p1 = { ...refA }; s.v = { ...refB }; s.p2 = { ...refC };
    }
  });
}

function commonTangents(c1, r1, c2, r2) {
  const res = [];
  const d = dist(c1, c2);
  if (d < 1e-5) return res;
  const base = Math.atan2(c2.y - c1.y, c2.x - c1.x);
  if (d >= Math.abs(r1 - r2)) {
    const a = Math.acos((r1 - r2) / d);
    [-1, 1].forEach(s => {
      const ang = base + s * a;
      res.push({
        p1: { x: c1.x + r1 * Math.cos(ang), y: c1.y + r1 * Math.sin(ang) },
        p2: { x: c2.x + r2 * Math.cos(ang), y: c2.y + r2 * Math.sin(ang) }
      });
    });
  }
  if (d >= r1 + r2) {
    const a = Math.acos((r1 + r2) / d);
    [-1, 1].forEach(s => {
      const ang = base + s * a;
      res.push({
        p1: { x: c1.x + r1 * Math.cos(ang), y: c1.y + r1 * Math.sin(ang) },
        p2: { x: c2.x - r2 * Math.cos(ang), y: c2.y - r2 * Math.sin(ang) }
      });
    });
  }
  return res;
}

function pointToSegDist(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  if (!l2) return dist(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return dist(p, { x: a.x + t * dx, y: a.y + t * dy });
}

function hitTest(pt) {
  const tol = 18 / view.zoom; // Увеличенный допуск для комфортного нажатия пальцем
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i];
    const l = layers.find(x => x.id === s.layer);
    if (l && !l.visible) continue;
    if (s.type === 'point' && dist(pt, s.p) < tol * 1.4) return i;
    if (['line', 'dim', 'arrow', 'eqMark'].includes(s.type) && pointToSegDist(pt, s.p1, s.p2) < tol) return i;
    if (s.type === 'angle' && dist(pt, s.v) < tol * 2) return i;
    if (s.type === 'poly') {
      for (let j = 0; j < s.pts.length - 1; j++) {
        if (pointToSegDist(pt, s.pts[j], s.pts[j + 1]) < tol) return i;
      }
    }
    if (s.type === 'rect') {
      const c = [
        { x: s.p1.x, y: s.p1.y }, { x: s.p2.x, y: s.p1.y },
        { x: s.p2.x, y: s.p2.y }, { x: s.p1.x, y: s.p2.y }
      ];
      for (let j = 0; j < 4; j++) {
        if (pointToSegDist(pt, c[j], c[(j + 1) % 4]) < tol) return i;
      }
    }
    if (s.type === 'circle' && Math.abs(dist(pt, s.c) - s.r) < tol) return i;
    if (s.type === 'arc' && Math.abs(dist(pt, s.c) - s.r) < tol) return i;
    if (s.type === 'text' && dist(pt, s.p) < tol * 2.2) return i;
  }
  return -1;
}

function getControlPoints(s) {
  if (!s) return [];
  if (s.type === 'point' || s.type === 'text') return [{ key: 'p', pt: s.p }];
  if (['line', 'dim', 'arrow', 'rect', 'eqMark'].includes(s.type)) return [{ key: 'p1', pt: s.p1 }, { key: 'p2', pt: s.p2 }];
  if (s.type === 'angle') return [{ key: 'p1', pt: s.p1 }, { key: 'v', pt: s.v }, { key: 'p2', pt: s.p2 }];
  if (s.type === 'circle' || s.type === 'arc') return [{ key: 'c', pt: s.c }, { key: 'r', pt: { x: s.c.x + s.r, y: s.c.y } }];
  if (s.type === 'poly') return s.pts.map((pt, idx) => ({ key: 'poly_' + idx, pt }));
  return [];
}

function drawAngleMark(s, col) {
  const r = 28 / view.zoom;
  let a1 = Math.atan2(s.p1.y - s.v.y, s.p1.x - s.v.x);
  let a2 = Math.atan2(s.p2.y - s.v.y, s.p2.x - s.v.x);
  let diff = a2 - a1;
  while (diff <= -Math.PI) diff += 2 * Math.PI;
  while (diff > Math.PI) diff -= 2 * Math.PI;
  const deg = Math.abs(diff * 180 / Math.PI);

  ctx.save();
  ctx.strokeStyle = col;
  ctx.fillStyle = col;
  ctx.lineWidth = 1.6 / view.zoom;
  const isRight = s.arcs === 'right' || Math.abs(deg - 90) < 0.8;

  if (isRight) {
    const sz = 16 / view.zoom;
    const u1 = { x: Math.cos(a1), y: Math.sin(a1) };
    const u2 = { x: Math.cos(a1 + diff), y: Math.sin(a1 + diff) };
    ctx.beginPath();
    ctx.moveTo(s.v.x + u1.x * sz, s.v.y + u1.y * sz);
    ctx.lineTo(s.v.x + (u1.x + u2.x) * sz, s.v.y + (u1.y + u2.y) * sz);
    ctx.lineTo(s.v.x + u2.x * sz, s.v.y + u2.y * sz);
    ctx.stroke();
  } else {
    const cnt = s.arcs === 'tick' ? 1 : (+s.arcs || 1);
    for (let i = 0; i < cnt; i++) {
      ctx.beginPath();
      ctx.arc(s.v.x, s.v.y, r + i * (5 / view.zoom), a1, a1 + diff, diff < 0);
      ctx.stroke();
    }
    if (s.arcs === 'tick') {
      const mid = a1 + diff / 2;
      const tLen = 5 / view.zoom;
      ctx.beginPath();
      ctx.moveTo(s.v.x + (r - tLen) * Math.cos(mid), s.v.y + (r - tLen) * Math.sin(mid));
      ctx.lineTo(s.v.x + (r + tLen) * Math.cos(mid), s.v.y + (r + tLen) * Math.sin(mid));
      ctx.stroke();
    }
  }

  let label = '';
  const mode = s.mode || 'deg';
  if (mode === 'custom' && s.customText) label = s.customText;
  else if (mode === 'deg') label = deg.toFixed(1) + '°';
  else if (mode === 'greek') label = s.greek || 'α';
  else if (mode === 'both') label = `${s.greek || 'α'} = ${deg.toFixed(1)}°`;

  if (label) {
    const mid = a1 + diff / 2;
    const lr = r + (s.arcs === '3' ? 24 : 18) / view.zoom;
    ctx.font = `600 ${(s.fontSize || 15) / view.zoom}px Inter, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, s.v.x + lr * Math.cos(mid), s.v.y + lr * Math.sin(mid));
  }
  ctx.restore();
}

function drawEqualMark(s, col) {
  const mx = (s.p1.x + s.p2.x) / 2, my = (s.p1.y + s.p2.y) / 2;
  const ang = Math.atan2(s.p2.y - s.p1.y, s.p2.x - s.p1.x);
  const nx = -Math.sin(ang), ny = Math.cos(ang);
  const tx = Math.cos(ang), ty = Math.sin(ang);
  const h = 7 / view.zoom, sp = 4 / view.zoom;
  ctx.save();
  ctx.strokeStyle = col;
  ctx.lineWidth = 1.8 / view.zoom;
  if (s.ticks === 'tick') {
    ctx.beginPath();
    for (let t = -8; t <= 8; t += 2) {
      const px = mx + tx * (t / view.zoom) + nx * Math.sin(t * 0.7) * (4 / view.zoom);
      const py = my + ty * (t / view.zoom) + ny * Math.sin(t * 0.7) * (4 / view.zoom);
      t === -8 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
    }
    ctx.stroke();
  } else {
    const cnt = +s.ticks || 1;
    for (let i = 0; i < cnt; i++) {
      const off = (i - (cnt - 1) / 2) * sp;
      ctx.beginPath();
      ctx.moveTo(mx + tx * off - nx * h, my + ty * off - ny * h);
      ctx.lineTo(mx + tx * off + nx * h, my + ty * off + ny * h);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawGrid() {
  const step = GRID_PX * view.zoom;
  if (step < 5) return;
  const ox = view.x % step, oy = view.y % step;
  ctx.lineWidth = 1;
  for (let x = ox; x < canvas.width; x += step) {
    const idx = Math.round((x - view.x) / step);
    ctx.strokeStyle = idx % 5 === 0 ? '#dcd5c7' : '#eae4d7';
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvas.height); ctx.stroke();
  }
  for (let y = oy; y < canvas.height; y += step) {
    const idx = Math.round((y - view.y) / step);
    ctx.strokeStyle = idx % 5 === 0 ? '#dcd5c7' : '#eae4d7';
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvas.width, y); ctx.stroke();
  }
}

function drawShape(s, isSel, isArea) {
  const l = layers.find(x => x.id === s.layer);
  if (l && !l.visible) return;
  ctx.save();
  const col = isArea ? '#2f6f4e' : (isSel ? '#b85432' : (s.color || '#2c302e'));
  ctx.strokeStyle = col;
  ctx.fillStyle = col;
  ctx.lineWidth = ((isArea ? (s.width || 2) + 1.5 : (s.width || 2))) / view.zoom;
  if (s.dash === 'dashed') ctx.setLineDash([8 / view.zoom, 5 / view.zoom]);
  if (s.dash === 'center') ctx.setLineDash([14 / view.zoom, 4 / view.zoom, 2 / view.zoom, 4 / view.zoom]);

  if (s.type === 'point') {
    ctx.beginPath();
    ctx.arc(s.p.x, s.p.y, 4 / view.zoom, 0, Math.PI * 2);
    ctx.fill();
    if (s.name) {
      ctx.font = `700 ${(s.fontSize || 16) / view.zoom}px Inter, sans-serif`;
      ctx.fillText(s.name, s.p.x + 7 / view.zoom, s.p.y - 7 / view.zoom);
    }
  } else if (s.type === 'line') {
    ctx.beginPath(); ctx.moveTo(s.p1.x, s.p1.y); ctx.lineTo(s.p2.x, s.p2.y); ctx.stroke();
  } else if (s.type === 'arrow') {
    ctx.beginPath(); ctx.moveTo(s.p1.x, s.p1.y); ctx.lineTo(s.p2.x, s.p2.y); ctx.stroke();
    const a = Math.atan2(s.p2.y - s.p1.y, s.p2.x - s.p1.x), hl = 12 / view.zoom;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(s.p2.x, s.p2.y);
    ctx.lineTo(s.p2.x - hl * Math.cos(a - 0.35), s.p2.y - hl * Math.sin(a - 0.35));
    ctx.lineTo(s.p2.x - hl * Math.cos(a + 0.35), s.p2.y - hl * Math.sin(a + 0.35));
    ctx.closePath(); ctx.fill();
  } else if (s.type === 'eqMark') {
    drawEqualMark(s, col);
  } else if (s.type === 'angle') {
    drawAngleMark(s, col);
  } else if (s.type === 'poly') {
    ctx.beginPath();
    s.pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
    ctx.stroke();
  } else if (s.type === 'rect') {
    ctx.strokeRect(s.p1.x, s.p1.y, s.p2.x - s.p1.x, s.p2.y - s.p1.y);
  } else if (s.type === 'circle') {
    ctx.beginPath(); ctx.arc(s.c.x, s.c.y, s.r, 0, Math.PI * 2); ctx.stroke();
  } else if (s.type === 'arc') {
    ctx.beginPath(); ctx.arc(s.c.x, s.c.y, s.r, s.a1, s.a2, s.ccw); ctx.stroke();
  } else if (s.type === 'dim') {
    ctx.setLineDash([3 / view.zoom, 3 / view.zoom]);
    ctx.beginPath(); ctx.moveTo(s.p1.x, s.p1.y); ctx.lineTo(s.p2.x, s.p2.y); ctx.stroke();
    ctx.setLineDash([]);
    const lenMm = (dist(s.p1, s.p2) / GRID_PX * 10).toFixed(1) + ' мм';
    const mx = (s.p1.x + s.p2.x) / 2, my = (s.p1.y + s.p2.y) / 2;
    ctx.font = `${12 / view.zoom}px JetBrains Mono, monospace`;
    ctx.fillStyle = '#8c4a32';
    ctx.fillText(lenMm, mx + 4 / view.zoom, my - 5 / view.zoom);
  } else if (s.type === 'text') {
    ctx.font = `600 ${(s.fontSize || 16) / view.zoom}px Inter, sans-serif`;
    ctx.fillText(s.text, s.p.x, s.p.y);
  }
  ctx.restore();
}

function render() {
  updateParametrics();
  ctx.fillStyle = '#f6f3eb';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  drawGrid();

  ctx.save();
  ctx.translate(view.x, view.y);
  ctx.scale(view.zoom, view.zoom);

  shapes.forEach((s, i) => drawShape(s, i === selectedIdx, areaSel.includes(i)));

  if (selectedIdx >= 0 && shapes[selectedIdx]) {
    ctx.fillStyle = '#4d6e5d';
    getControlPoints(shapes[selectedIdx]).forEach(cp => {
      ctx.beginPath();
      ctx.arc(cp.pt.x, cp.pt.y, 7 / view.zoom, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  if (draft) {
    ctx.globalAlpha = 0.72;
    drawShape(draft, false, false);
    ctx.globalAlpha = 1;
  }

  if (polyPts.length) {
    ctx.strokeStyle = '#4d6e5d';
    ctx.lineWidth = 2 / view.zoom;
    ctx.beginPath();
    polyPts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
    ctx.lineTo(mousePos.x, mousePos.y);
    ctx.stroke();
  }
  ctx.restore();

  if (snapPt) {
    const sp = toScreen(snapPt.x, snapPt.y);
    ctx.strokeStyle = '#b85432';
    ctx.lineWidth = 2;
    ctx.strokeRect(sp.x - 6, sp.y - 6, 12, 12);
    ctx.fillStyle = '#b85432';
    ctx.font = '600 11px Inter, sans-serif';
    ctx.fillText(snapPt.kind, sp.x + 10, sp.y - 7);
  }

  if (opts.showStamp) drawTitleBlock();
}

function drawTitleBlock() {
  const isCompact = canvas.width < 430;
  const w = isCompact ? Math.min(240, canvas.width - 20) : 290;
  const h = isCompact ? 56 : 70;
  const x = canvas.width - w - 10;
  const y = canvas.height - h - 10;
  const date = new Date().toLocaleDateString('ru-RU');

  ctx.save();
  ctx.fillStyle = 'rgba(252,250,245,0.92)';
  ctx.strokeStyle = '#2c302e';
  ctx.lineWidth = 1.3;
  ctx.fillRect(x, y, w, h);
  ctx.strokeRect(x, y, w, h);

  const r1 = h * 0.36, r2 = h * 0.68, colSplit = w * 0.65;
  ctx.beginPath();
  ctx.moveTo(x, y + r1); ctx.lineTo(x + w, y + r1);
  ctx.moveTo(x, y + r2); ctx.lineTo(x + w, y + r2);
  ctx.moveTo(x + colSplit, y); ctx.lineTo(x + colSplit, y + h);
  ctx.stroke();

  ctx.fillStyle = '#2c302e';
  ctx.font = `700 ${isCompact ? 9 : 10}px JetBrains Mono, monospace`;
  ctx.fillText('ЧЕРТЕЖ // PARAMETRIC CAD', x + 7, y + r1 - 5);
  ctx.font = `${isCompact ? 9 : 10}px JetBrains Mono, monospace`;
  ctx.fillText(`Масшт.: ${Math.round(view.zoom * 100)}%`, x + colSplit + 6, y + r1 - 5);
  ctx.fillText(`Объектов: ${shapes.length}`, x + 7, y + r2 - 5);
  ctx.fillText('МОБ. ЛИСТ', x + colSplit + 6, y + r2 - 5);
  ctx.fillText(`ДАТА: ${date}`, x + 7, y + h - 5);
  ctx.restore();
}

function exportPNG() {
  const link = document.createElement('a');
  link.download = 'draft-cad-mobile.png';
  link.href = canvas.toDataURL('image/png');
  link.click();
}

function saveJSON() {
  const blob = new Blob([JSON.stringify({ shapes, layers }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'draft-project.json';
  a.click();
}

function loadJSON(e) {
  const file = e.target.files[0];
  if (!file) return;
  const r = new FileReader();
  r.onload = ev => {
    const data = JSON.parse(ev.target.result);
    if (data.shapes) {
      saveState();
      shapes = data.shapes;
      if (data.layers) layers = data.layers;
      renderLayers();
      render();
    }
  };
  r.readAsText(file);
}

function clearSheet() {
  if (!confirm('Очистить весь чертеж?')) return;
  saveState();
  shapes = [];
  selectedIdx = -1;
  polyPts = [];
  draft = null;
  areaSel = [];
  render();
}

function resizeCanvas() {
  const rect = canvas.parentElement.getBoundingClientRect();
  canvas.width = rect.width;
  canvas.height = rect.height;
  render();
}

window.addEventListener('resize', resizeCanvas);
renderLayers();
resizeCanvas();


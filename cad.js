if (!Array.prototype.at) {
  Array.prototype.at = function (n) {
    n = Math.trunc(n) || 0;
    if (n < 0) n += this.length;
    return (n < 0 || n >= this.length) ? undefined : this[n];
  };
}

window.addEventListener('error', function (e) {
  const errBox = document.createElement('div');
  errBox.style.cssText = 'position:fixed;top:0;left:0;right:0;background:#c2593f;color:#fff;padding:8px;font-size:12px;z-index:99999;';
  errBox.textContent = 'Ошибка JS: ' + e.message + ' (' + (e.filename || '').split('/').pop() + ':' + e.lineno + ')';
  document.body.appendChild(errBox);
});

(function enforceMobileOnly() {
  const isMobileUA = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
  const hasTouch = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
  if (!isMobileUA && !hasTouch) {
    const showBlocker = () => {
      const blocker = document.createElement('div');
      blocker.id = 'desktop-blocker';
      blocker.style.display = 'flex';
      blocker.innerHTML = '<h2>📱 Только для смартфонов</h2><p>Этот САПР-редактор работает исключительно на сенсорных мобильных устройствах.</p>';
      document.body.appendChild(blocker);
    };
    if (document.body) showBlocker();
    else window.addEventListener('DOMContentLoaded', showBlocker);
    throw new Error('Desktop access blocked: Mobile device required.');
  }
})();

const canvas = document.getElementById('cad-canvas');
const ctx = canvas.getContext('2d');

function resizeCanvas() {
  const rect = canvas.parentElement.getBoundingClientRect();
  canvas.width = rect.width || window.innerWidth;
  canvas.height = rect.height || (window.innerHeight - 128);
  render();
}
window.addEventListener('resize', resizeCanvas);

const cam = { x: 0, y: 0, zoom: 1.0 };
const GRID_STEP = 20;
const INF_LEN = 10000;
const STORAGE_KEY = 'mobile_cad_autosave_v1';

const opts = { snapGrid: true, snapObj: true, ortho: false, showStamp: false };
const curStyle = { dash: 'solid', width: 2.5, color: '#2c302e', fontSize: 16 };
const angleCfg = { arcs: '1', mode: 'deg', greek: 'α', customDeg: 45, dir: -1 };

let layers = new Array(
  { id: 'main', name: 'Основной контур', visible: true, locked: false },
  { id: 'aux', name: 'Построения', visible: true, locked: false },
  { id: 'dims', name: 'Размеры и текст', visible: true, locked: false }
);
let activeLayerId = 'main';
let shapes = new Array(), history = new Array(), selectedIdx = -1, draftShape = null, snapIndicator = null;
let areaSubSegments = new Array();

function autoSaveProject() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      layers,
      activeLayerId,
      shapes
    }));
  } catch (e) {
    console.warn('Ошибка автосохранения:', e);
  }
}

function loadAutoSavedProject() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (Array.isArray(data.layers) && data.layers.length) layers = data.layers;
    if (data.activeLayerId) activeLayerId = data.activeLayerId;
    if (Array.isArray(data.shapes)) shapes = data.shapes;
  } catch (e) {
    console.warn('Ошибка восстановления проекта:', e);
  }
}

function initMobileUI() {
  const actions = document.querySelector('.actions');
  if (actions && !document.getElementById('mobile-layers-btn')) {
    const drawerBtn = document.createElement('button');
    drawerBtn.id = 'mobile-layers-btn';
    drawerBtn.textContent = '📑 Слои';
    drawerBtn.onclick = () => document.querySelector('.right-panel')?.classList.toggle('open');
    actions.prepend(drawerBtn);
  }
  const wrap = document.querySelector('.canvas-wrap');
  if (wrap && !document.getElementById('finish-poly-btn')) {
    const polyBtn = document.createElement('button');
    polyBtn.id = 'finish-poly-btn';
    polyBtn.textContent = '✅ Завершить полилинию';
    polyBtn.onclick = () => { if (typeof finishPolylineMobile === 'function') finishPolylineMobile(); };
    wrap.appendChild(polyBtn);
  }
}
initMobileUI();

function getNextPointName(shapesList) {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const subDigits = '₀₁₂₃₄₅₆₇₈₉';
  const count = shapesList.filter(s => s.type === 'point').length;
  const letter = letters.charAt(count % 26);
  const cycle = Math.floor(count / 26);
  if (cycle === 0) return letter;
  return letter + String(cycle).split('').map(d => subDigits.charAt(Number(d))).join('');
}

function renderLayersUI() {
  const list = document.getElementById('layers-list');
  if (!list) return;
  list.innerHTML = layers.map(l => `
    <div class="layer-item ${l.id === activeLayerId ? 'active' : ''}" onclick="activeLayerId='${l.id}';renderLayersUI();autoSaveProject()">
      <span>${l.name}</span>
      <div class="layer-btns" onclick="event.stopPropagation()">
        <button onclick="toggleLayerProp('${l.id}','visible')">${l.visible ? '👁️' : '🚫'}</button>
        <button onclick="toggleLayerProp('${l.id}','locked')">${l.locked ? '🔒' : '🔓'}</button>
      </div>
    </div>
  `).join('');
}

function toggleLayerProp(id, prop) {
  const l = layers.find(x => x.id === id);
  if (l) { l[prop] = !l[prop]; renderLayersUI(); render(); autoSaveProject(); }
}

function addLayer() {
  const id = 'layer_' + Date.now();
  layers.push({ id, name: 'Слой ' + (layers.length + 1), visible: true, locked: false });
  activeLayerId = id; renderLayersUI(); autoSaveProject();
}

function isLayerVisible(layerId) { const l = layers.find(x => x.id === (layerId || 'main')); return l ? l.visible : true; }
function isLayerLocked(layerId) { const l = layers.find(x => x.id === (layerId || 'main')); return l ? l.locked : false; }

function saveHistory() { history.push(JSON.stringify(shapes)); if (history.length > 40) history.shift(); }

function undo() {
  if (!history.length) return;
  shapes = JSON.parse(history.pop());
  selectedIdx = -1; draftShape = null; areaSubSegments = new Array();
  if (typeof updatePolyBtn === 'function') updatePolyBtn();
  render(); autoSaveProject();
}

function toggleOpt(key, btn) { opts[key] = !opts[key]; btn.classList.toggle('active', opts[key]); render(); }
function toggleStamp() { opts.showStamp = !opts.showStamp; document.getElementById('stamp-btn')?.classList.toggle('active', opts.showStamp); render(); }

function clearSheet() {
  if (!shapes.length) return;
  saveHistory(); shapes = new Array(); selectedIdx = -1; draftShape = null; areaSubSegments = new Array();
  if (typeof updatePolyBtn === 'function') updatePolyBtn();
  render(); autoSaveProject();
}

function screenToWorld(sx, sy) { return { x: (sx - canvas.width / 2 - cam.x) / cam.zoom, y: (sy - canvas.height / 2 - cam.y) / cam.zoom }; }
function makeInfiniteLine(px, py, ux, uy) {
  return { x1: px - ux * INF_LEN, y1: py - uy * INF_LEN, x2: px + ux * INF_LEN, y2: py + uy * INF_LEN };
}

function circleFrom3Points(p1, p2, p3) {
  const d = 2 * (p1.x * (p2.y - p3.y) + p2.x * (p3.y - p1.y) + p3.x * (p1.y - p2.y));
  if (Math.abs(d) < 0.001) return null;
  const ux = ((p1.x ** 2 + p1.y ** 2) * (p2.y - p3.y) + (p2.x ** 2 + p2.y ** 2) * (p3.y - p1.y) + (p3.x ** 2 + p3.y ** 2) * (p1.y - p2.y)) / d;
  const uy = ((p1.x ** 2 + p1.y ** 2) * (p3.x - p2.x) + (p2.x ** 2 + p2.y ** 2) * (p1.x - p3.x) + (p3.x ** 2 + p3.y ** 2) * (p2.x - p1.x)) / d;
  return { cx: ux, cy: uy, r: Math.hypot(p1.x - ux, p1.y - uy) };
}

function getShapeSegments(s) {
  if (new Array('line', 'infline', 'arrow', 'dim').includes(s.type)) return new Array({ x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2 });
  if (s.type === 'rect') return new Array(
    { x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y1 }, { x1: s.x2, y1: s.y1, x2: s.x2, y2: s.y2 },
    { x1: s.x2, y1: s.y2, x2: s.x1, y2: s.y2 }, { x1: s.x1, y1: s.y2, x2: s.x1, y2: s.y1 }
  );
  if (s.type === 'poly' && s.pts && s.pts.length > 1) {
    const segs = new Array();
    for (let i = 0; i < s.pts.length - 1; i++) {
      const pA = s.pts.at(i), pB = s.pts.at(i + 1);
      segs.push({ x1: pA.x, y1: pA.y, x2: pB.x, y2: pB.y });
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
  if (t >= -1e-5 && t <= 1 + 1e-5 && u >= -1e-5 && u <= 1 + 1e-5) return { x: a.x1 + t * (a.x2 - a.x1), y: a.y1 + t * (a.y2 - a.y1), t };
  return null;
}

function intersectSegCircle(seg, cx, cy, r) {
  const dx = seg.x2 - seg.x1, dy = seg.y2 - seg.y1, fx = seg.x1 - cx, fy = seg.y1 - cy;
  const a = dx * dx + dy * dy, b = 2 * (fx * dx + fy * dy), c = fx * fx + fy * fy - r * r;
  let disc = b * b - 4 * a * c;
  if (disc < 0 || a < 1e-6) return new Array();
  disc = Math.sqrt(disc);
  const pts = new Array();
  new Array((-b - disc) / (2 * a), (-b + disc) / (2 * a)).forEach(t => { if (t >= -1e-5 && t <= 1 + 1e-5) pts.push({ x: seg.x1 + t * dx, y: seg.y1 + t * dy, t }); });
  return pts;
}

function findCircleNear(wx, wy) {
  let best = null, bestDiff = 35 / cam.zoom;
  shapes.forEach(s => {
    if (!isLayerVisible(s.layer)) return;
    if (s.type === 'circle') {
      const r = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
      const diff = Math.abs(Math.hypot(wx - s.x1, wy - s.y1) - r);
      if (diff < bestDiff) { bestDiff = diff; best = { cx: s.x1, cy: s.y1, r }; }
    } else if (s.type === 'circle3' && s.pts && s.pts.length === 3) {
      const c = circleFrom3Points(s.pts.at(0), s.pts.at(1), s.pts.at(2));
      if (c) { const diff = Math.abs(Math.hypot(wx - c.cx, wy - c.cy) - c.r); if (diff < bestDiff) { bestDiff = diff; best = c; } }
    }
  });
  return best;
}

function buildConstructedLine(tool, pts, style, cfg) {
  const p0 = pts.at(0), p1 = pts.at(1), p2 = pts.at(2);
  if (tool === 'infline' && pts.length >= 2) {
    const dx = p1.x - p0.x, dy = p1.y - p0.y, len = Math.hypot(dx, dy) || 1;
    return { type: 'infline', ...makeInfiniteLine(p0.x, p0.y, dx / len, dy / len), style };
  }
  if (tool === 'fixedAngle' && pts.length >= 2) {
    const baseAng = Math.atan2(p1.y - p0.y, p1.x - p0.x);
    const targetAng = baseAng + ((cfg.customDeg || 45) * Math.PI / 180) * cfg.dir;
    return { type: 'infline', ...makeInfiniteLine(p0.x, p0.y, Math.cos(targetAng), Math.sin(targetAng)), auxPts: new Array({ ...p0 }), style };
  }
  if (tool === 'perp' && pts.length >= 2) {
    const mx = (p0.x + p1.x) / 2, my = (p0.y + p1.y) / 2;
    const dx = p1.x - p0.x, dy = p1.y - p0.y, len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len, nx = -uy, ny = ux;
    return { type: 'infline', ...makeInfiniteLine(mx, my, nx, ny), auxPts: new Array({ x: mx, y: my }), rightMark: { vx: mx, vy: my, ux, uy, nx, ny }, style };
  }
  if (tool === 'perpFrom' && pts.length >= 2) {
    const dx = p1.x - p0.x, dy = p1.y - p0.y, len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len, nx = -uy, ny = ux;
    return { type: 'infline', ...makeInfiniteLine(p0.x, p0.y, nx, ny), auxPts: new Array({ ...p0 }), rightMark: { vx: p0.x, vy: p0.y, ux, uy, nx, ny }, style };
  }
  if (tool === 'parallel' && pts.length >= 3) {
    const dx = p1.x - p0.x, dy = p1.y - p0.y, len = Math.hypot(dx, dy) || 1;
    return { type: 'infline', ...makeInfiniteLine(p2.x, p2.y, dx / len, dy / len), auxPts: new Array({ ...p2 }), style };
  }
  if (tool === 'perpTo' && pts.length >= 3) {
    const dx = p1.x - p0.x, dy = p1.y - p0.y, lenSq = dx * dx + dy * dy || 1;
    const len = Math.sqrt(lenSq), ux = dx / len, uy = dy / len, nx = -uy, ny = ux;
    const t = ((p2.x - p0.x) * dx + (p2.y - p0.y) * dy) / lenSq;
    const foot = { x: p0.x + t * dx, y: p0.y + t * dy };
    return { type: 'infline', ...makeInfiniteLine(foot.x, foot.y, nx, ny), auxPts: new Array(foot, { ...p2 }), rightMark: { vx: foot.x, vy: foot.y, ux, uy, nx, ny }, style };
  }
  if (tool === 'bisector' && pts.length >= 3) {
    const d1 = Math.hypot(p1.x - p0.x, p1.y - p0.y) || 1, d2 = Math.hypot(p2.x - p0.x, p2.y - p0.y) || 1;
    let bx = (p1.x - p0.x) / d1 + (p2.x - p0.x) / d2, by = (p1.y - p0.y) / d1 + (p2.y - p0.y) / d2;
    const bLen = Math.hypot(bx, by);
    if (bLen < 0.001) { bx = -(p1.y - p0.y) / d1; by = (p1.x - p0.x) / d1; } else { bx /= bLen; by /= bLen; }
    return { type: 'infline', ...makeInfiniteLine(p0.x, p0.y, bx, by), auxPts: new Array({ ...p0 }), style };
  }
  return null;
}

function buildTangentLine(c, p, style, dir) {
  const dx = p.x - c.cx, dy = p.y - c.cy, d = Math.hypot(dx, dy);
  if (d < c.r - 2) return null;
  const baseAng = Math.atan2(dy, dx);
  if (Math.abs(d - c.r) <= 4) return { type: 'infline', ...makeInfiniteLine(p.x, p.y, -Math.sin(baseAng), Math.cos(baseAng)), auxPts: new Array({ ...p }), style };
  const alpha = Math.acos(c.r / d), tAng = baseAng + dir * alpha;
  const tx = c.cx + c.r * Math.cos(tAng), ty = c.cy + c.r * Math.sin(tAng);
  const ux = tx - p.x, uy = ty - p.y, len = Math.hypot(ux, uy) || 1;
  return { type: 'infline', ...makeInfiniteLine(tx, ty, ux / len, uy / len), auxPts: new Array({ x: tx, y: ty }, { ...p }), style };
}

function buildBiTangentLine(c1, c2, style, dir) {
  const dx = c2.cx - c1.cx, dy = c2.cy - c1.cy, d = Math.hypot(dx, dy);
  if (d < 1e-3) return null;
  const r2Eff = dir === -1 ? c2.r : -c2.r, dr = c1.r - r2Eff;
  if (Math.abs(dr) > d) return null;
  const nAng = Math.atan2(dy, dx) + Math.acos(dr / d), nx = Math.cos(nAng), ny = Math.sin(nAng);
  const t1 = { x: c1.cx + c1.r * nx, y: c1.cy + c1.r * ny }, t2 = { x: c2.cx + r2Eff * nx, y: c2.cy + r2Eff * ny };
  const tx = t2.x - t1.x, ty = t2.y - t1.y, len = Math.hypot(tx, ty) || 1;
  return { type: 'infline', ...makeInfiniteLine(t1.x, t1.y, tx / len, ty / len), auxPts: new Array(t1, t2), style };
}
function updateParametricDependencies(shapesList) {
  const ptMap = {};
  shapesList.forEach(s => { if (s.type === 'point' && s.id) ptMap[s.id] = { x: s.x1, y: s.y1 }; });

  shapesList.forEach(s => {
    if (!s.refs) return;
    if (s.refs.p1 && ptMap[s.refs.p1]) { s.x1 = ptMap[s.refs.p1].x; s.y1 = ptMap[s.refs.p1].y; }
    if (s.refs.p2 && ptMap[s.refs.p2]) { s.x2 = ptMap[s.refs.p2].x; s.y2 = ptMap[s.refs.p2].y; }
    if (s.refs.pts && s.pts) {
      s.refs.pts.forEach((pid, idx) => {
        if (pid && ptMap[pid] && s.pts.at(idx)) { s.pts.splice(idx, 1, { x: ptMap[pid].x, y: ptMap[pid].y }); }
      });
    }
    if (s.constructTool && s.refs.cPts && s.rawConstructPts) {
      const resolved = s.rawConstructPts.map((rawPt, idx) => {
        const pid = s.refs.cPts.at(idx);
        if (pid && ptMap[pid]) {
          s.rawConstructPts.splice(idx, 1, { x: ptMap[pid].x, y: ptMap[pid].y });
          return s.rawConstructPts.at(idx);
        }
        return rawPt;
      });
      const rebuilt = buildConstructedLine(s.constructTool, resolved, s.style, s.constructCfg || { customDeg: 45, dir: -1 });
      if (rebuilt) {
        s.x1 = rebuilt.x1; s.y1 = rebuilt.y1; s.x2 = rebuilt.x2; s.y2 = rebuilt.y2;
        s.auxPts = rebuilt.auxPts; s.rightMark = rebuilt.rightMark;
      }
    }
  });
}

function extractSubSegmentAt(wx, wy) {
  let bestSeg = null, bestDist = 22 / cam.zoom;
  shapes.forEach(s => {
    if (!isLayerVisible(s.layer)) return;
    getShapeSegments(s).forEach(seg => {
      const l2 = (seg.x2 - seg.x1) ** 2 + (seg.y2 - seg.y1) ** 2;
      if (l2 === 0) return;
      const t = Math.max(0, Math.min(1, ((wx - seg.x1) * (seg.x2 - seg.x1) + (wy - seg.y1) * (seg.y2 - seg.y1)) / l2));
      const d = Math.hypot(wx - (seg.x1 + t * (seg.x2 - seg.x1)), wy - (seg.y1 + t * (seg.y2 - seg.y1)));
      if (d < bestDist) { bestDist = d; bestSeg = { seg, t }; }
    });
  });
  if (!bestSeg) return null;

  const { seg, t: clickT } = bestSeg;
  const ts = new Array(0, 1);
  shapes.forEach(other => {
    if (!isLayerVisible(other.layer)) return;
    getShapeSegments(other).forEach(oSeg => {
      if (oSeg.x1 === seg.x1 && oSeg.y1 === seg.y1 && oSeg.x2 === seg.x2 && oSeg.y2 === seg.y2) return;
      const hit = intersectSegs(seg, oSeg);
      if (hit && hit.t > 1e-4 && hit.t < 1 - 1e-4) ts.push(hit.t);
    });
  });
  ts.sort((a, b) => a - b);

  let tL = 0, tR = 1;
  for (let i = 0; i < ts.length - 1; i++) {
    if (clickT >= ts.at(i) - 1e-4 && clickT <= ts.at(i + 1) + 1e-4) { tL = ts.at(i); tR = ts.at(i + 1); break; }
  }
  const dx = seg.x2 - seg.x1, dy = seg.y2 - seg.y1;
  return { x1: seg.x1 + tL * dx, y1: seg.y1 + tL * dy, x2: seg.x1 + tR * dx, y2: seg.y1 + tR * dy };
}

function updateAreaMeasureBox() {
  const box = document.getElementById('measure-box');
  if (!box) return;
  const scale = 10 / GRID_STEP;
  if (!areaSubSegments.length) {
    box.innerHTML = 'Выбери «Площадь/Перим.» и тапай по сторонам замкнутого контура.';
    return;
  }
  let perimPx = 0;
  areaSubSegments.forEach(s => { perimPx += Math.hypot(s.x2 - s.x1, s.y2 - s.y1); });
  const perimMM = (perimPx * scale).toFixed(1);

  const rem = areaSubSegments.map(s => ({ ...s }));
  const chain = new Array(rem.shift());
  const eps = 2.0;

  while (rem.length > 0) {
    const tail = chain.at(-1);
    let foundIdx = -1, flip = false;
    for (let i = 0; i < rem.length; i++) {
      const item = rem.at(i);
      if (Math.hypot(item.x1 - tail.x2, item.y1 - tail.y2) < eps) { foundIdx = i; flip = false; break; }
      if (Math.hypot(item.x2 - tail.x2, item.y2 - tail.y2) < eps) { foundIdx = i; flip = true; break; }
    }
    if (foundIdx === -1) break;
    const nxt = rem.splice(foundIdx, 1).at(0);
    chain.push(flip ? { x1: nxt.x2, y1: nxt.y2, x2: nxt.x1, y2: nxt.y1 } : nxt);
  }

  const firstSeg = chain.at(0), lastSeg = chain.at(-1);
  const isClosed = chain.length >= 3 && rem.length === 0 &&
    Math.hypot(lastSeg.x2 - firstSeg.x1, lastSeg.y2 - firstSeg.y1) < eps;

  if (isClosed) {
    let area2 = 0;
    chain.forEach(s => { area2 += (s.x1 * s.y2 - s.x2 * s.y1); });
    const areaMM2 = (Math.abs(area2) * 0.5 * scale * scale).toFixed(1);
    box.innerHTML = `✅ <b>Контур замкнут (${chain.length} стор.)</b><br>Площадь S: <b>${areaMM2} мм²</b><br>Периметр P: <b>${perimMM} мм</b>`;
  } else {
    box.innerHTML = `Выбрано отрезков: <b>${areaSubSegments.length}</b><br>Сумма длин: <b>${perimMM} мм</b>`;
  }
}

function getSnappedPoint(sx, sy, anchorPt = null) {
  let wPt = screenToWorld(sx, sy);
  snapIndicator = null;

  if (opts.ortho && anchorPt) {
    if (Math.abs(wPt.x - anchorPt.x) > Math.abs(wPt.y - anchorPt.y)) wPt.y = anchorPt.y;
    else wPt.x = anchorPt.x;
  }

  if (opts.snapObj) {
    const tol = 24 / cam.zoom;
    let bestDist = tol, bestPt = null;

    const consider = (px, py, kind, priority = 0, ptId = null) => {
      const rawD = Math.hypot(wPt.x - px, wPt.y - py);
      if (rawD < tol && (rawD - priority) < bestDist) {
        bestDist = rawD - priority;
        bestPt = { x: px, y: py, kind, ptId };
      }
    };

    const allSegs = new Array(), allCircles = new Array();

    shapes.forEach(s => {
      if (!isLayerVisible(s.layer)) return;
      if (s.type === 'point') consider(s.x1, s.y1, 'node', 6, s.id);
      if (new Array('line', 'arrow', 'dim').includes(s.type)) {
        consider(s.x1, s.y1, 'node', 3); consider(s.x2, s.y2, 'node', 3);
        consider((s.x1 + s.x2) / 2, (s.y1 + s.y2) / 2, 'node', 2);
      } else if (s.type === 'rect') {
        consider(s.x1, s.y1, 'node', 3); consider(s.x2, s.y1, 'node', 3);
        consider(s.x2, s.y2, 'node', 3); consider(s.x1, s.y2, 'node', 3);
      } else if (s.type === 'circle') {
        const r = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
        consider(s.x1, s.y1, 'node', 3); allCircles.push({ cx: s.x1, cy: s.y1, r });
      } else if (s.type === 'circle3' && s.pts && s.pts.length === 3) {
        const c = circleFrom3Points(s.pts.at(0), s.pts.at(1), s.pts.at(2));
        if (c) { consider(c.cx, c.cy, 'node', 3); allCircles.push(c); }
      } else if (s.type === 'poly' && s.pts) {
        s.pts.forEach(p => consider(p.x, p.y, 'node', 3));
      }
      if (s.auxPts) s.auxPts.forEach(p => consider(p.x, p.y, 'node', 3));
      getShapeSegments(s).forEach(seg => allSegs.push(seg));
    });

    for (let i = 0; i < allSegs.length; i++) {
      for (let j = i + 1; j < allSegs.length; j++) {
        const hit = intersectSegs(allSegs.at(i), allSegs.at(j));
        if (hit) consider(hit.x, hit.y, 'cross', 4);
      }
      for (const c of allCircles) {
        intersectSegCircle(allSegs.at(i), c.cx, c.cy, c.r).forEach(hit => consider(hit.x, hit.y, 'cross', 4));
      }
    }

    for (const seg of allSegs) {
      const dx = seg.x2 - seg.x1, dy = seg.y2 - seg.y1, l2 = dx * dx + dy * dy;
      if (l2 > 0) {
        const t = Math.max(0, Math.min(1, ((wPt.x - seg.x1) * dx + (wPt.y - seg.y1) * dy) / l2));
        consider(seg.x1 + t * dx, seg.y1 + t * dy, 'edge', 0);
      }
    }
    for (const c of allCircles) {
      const d = Math.hypot(wPt.x - c.cx, wPt.y - c.cy) || 1;
      consider(c.cx + ((wPt.x - c.cx) / d) * c.r, c.cy + ((wPt.y - c.cy) / d) * c.r, 'edge', 0);
    }

    if (bestPt) { snapIndicator = bestPt; return { x: bestPt.x, y: bestPt.y, ptId: bestPt.ptId }; }
  }

  if (opts.snapGrid) {
    wPt.x = Math.round(wPt.x / GRID_STEP) * GRID_STEP;
    wPt.y = Math.round(wPt.y / GRID_STEP) * GRID_STEP;
  }
  return { x: wPt.x, y: wPt.y, ptId: null };
}
function drawRightAngleMark(vx, vy, ux, uy, nx, ny) {
  ctx.save(); ctx.setLineDash(new Array());
  const sz = 9;
  ctx.beginPath(); ctx.moveTo(vx + ux * sz, vy + uy * sz);
  ctx.lineTo(vx + ux * sz + nx * sz, vy + uy * sz + ny * sz);
  ctx.lineTo(vx + nx * sz, vy + ny * sz); ctx.stroke(); ctx.restore();
}

function drawShape(s, isSelected = false) {
  if (!isLayerVisible(s.layer)) return;
  ctx.save();
  ctx.strokeStyle = isSelected ? '#c2593f' : s.style.color;
  ctx.lineWidth = s.style.width * (isSelected ? 1.5 : 1);
  ctx.setLineDash(s.style.dash === 'dashed' ? new Array(10, 6) : s.style.dash === 'center' ? new Array(16, 4, 3, 4) : new Array());
  ctx.fillStyle = isSelected ? '#c2593f' : s.style.color;

  if (s.type === 'point') {
    ctx.setLineDash(new Array());
    ctx.beginPath(); ctx.arc(s.x1, s.y1, 5, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(s.x1, s.y1, 9, 0, Math.PI * 2); ctx.stroke();
    if (s.label) { ctx.font = 'bold 15px sans-serif'; ctx.fillText(s.label, s.x1 + 11, s.y1 - 9); }
  } else if (s.type === 'line' || s.type === 'infline') {
    ctx.beginPath(); ctx.moveTo(s.x1, s.y1); ctx.lineTo(s.x2, s.y2); ctx.stroke();
    if (s.rightMark) drawRightAngleMark(s.rightMark.vx, s.rightMark.vy, s.rightMark.ux, s.rightMark.uy, s.rightMark.nx, s.rightMark.ny);
  } else if (s.type === 'rect') {
    ctx.strokeRect(s.x1, s.y1, s.x2 - s.x1, s.y2 - s.y1);
  } else if (s.type === 'circle') {
    ctx.beginPath(); ctx.arc(s.x1, s.y1, Math.hypot(s.x2 - s.x1, s.y2 - s.y1), 0, Math.PI * 2); ctx.stroke();
  } else if (s.type === 'circle3' && s.pts) {
    const p0 = s.pts.at(0), p1 = s.pts.at(1), p2 = s.pts.at(2);
    if (s.pts.length === 2) { ctx.setLineDash(new Array(4, 4)); ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke(); }
    else if (s.pts.length === 3) {
      const c = circleFrom3Points(p0, p1, p2);
      if (c && c.r < 6000) {
        ctx.beginPath(); ctx.arc(c.cx, c.cy, c.r, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash(new Array());
        ctx.beginPath(); ctx.moveTo(c.cx - 4, c.cy); ctx.lineTo(c.cx + 4, c.cy); ctx.moveTo(c.cx, c.cy - 4); ctx.lineTo(c.cx, c.cy + 4); ctx.stroke();
      }
    }
  } else if (s.type === 'poly' && s.pts) {
    if (s.pts.length > 1) { ctx.beginPath(); s.pts.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)); ctx.stroke(); }
  } else if (s.type === 'arc' && s.pts) {
    const p0 = s.pts.at(0), p1 = s.pts.at(1), p2 = s.pts.at(2);
    if (s.pts.length === 2) { ctx.setLineDash(new Array(4, 4)); ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke(); }
    else if (s.pts.length === 3) {
      const c = circleFrom3Points(p0, p1, p2);
      if (c && c.r < 4000) {
        const a1 = Math.atan2(p0.y - c.cy, p0.x - c.cx), a3 = Math.atan2(p2.y - c.cy, p2.x - c.cx);
        const cross = (p1.x - p0.x) * (p2.y - p0.y) - (p1.y - p0.y) * (p2.x - p0.x);
        ctx.beginPath(); ctx.arc(c.cx, c.cy, c.r, a1, a3, cross < 0); ctx.stroke();
      }
    }
  } else if (s.type === 'angle' && s.pts) {
    ctx.setLineDash(new Array());
    const v = s.pts.at(0), p1 = s.pts.at(1), p2 = s.pts.at(2);
    if (s.pts.length >= 2) { ctx.beginPath(); ctx.moveTo(v.x, v.y); ctx.lineTo(p1.x, p1.y); ctx.stroke(); }
    if (s.pts.length === 3) {
      ctx.beginPath(); ctx.moveTo(v.x, v.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
      const a1 = Math.atan2(p1.y - v.y, p1.x - v.x), a2 = Math.atan2(p2.y - v.y, p2.x - v.x);
      let diff = a2 - a1;
      while (diff <= -Math.PI) diff += Math.PI * 2;
      while (diff > Math.PI) diff -= Math.PI * 2;
      const cfg = s.angleCfg || { arcs: '1', mode: 'deg', greek: 'α' };
      const deg = Math.abs((diff * 180) / Math.PI).toFixed(1);
      const baseR = Math.min(38, Math.hypot(p1.x - v.x, p1.y - v.y) * 0.55, Math.hypot(p2.x - v.x, p2.y - v.y) * 0.55);
      const midA = a1 + diff / 2;

      if (cfg.arcs === 'right') drawRightAngleMark(v.x, v.y, Math.cos(a1), Math.sin(a1), Math.cos(a1 + diff), Math.sin(a1 + diff));
      else {
        const count = cfg.arcs === '2' ? 2 : cfg.arcs === '3' ? 3 : 1;
        for (let k = 0; k < count; k++) { ctx.beginPath(); ctx.arc(v.x, v.y, baseR + k * 5, a1, a1 + diff, diff < 0); ctx.stroke(); }
        if (cfg.arcs === 'tick') {
          ctx.beginPath(); ctx.moveTo(v.x + Math.cos(midA) * (baseR - 5), v.y + Math.sin(midA) * (baseR - 5));
          ctx.lineTo(v.x + Math.cos(midA) * (baseR + 5), v.y + Math.sin(midA) * (baseR + 5)); ctx.stroke();
        }
      }
      const labelTxt = cfg.mode === 'none' ? '' : cfg.mode === 'greek' ? cfg.greek : cfg.mode === 'both' ? `${cfg.greek} = ${deg}°` : `${deg}°`;
      if (labelTxt) {
        const labelR = baseR + (cfg.arcs === '3' ? 24 : 18);
        const tx = v.x + Math.cos(midA) * labelR, ty = v.y + Math.sin(midA) * labelR;
        const boxW = Math.max(32, labelTxt.length * 8 + 10);
        ctx.font = 'bold 13px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillStyle = '#f6f3eb'; ctx.fillRect(tx - boxW / 2, ty - 9, boxW, 18);
        ctx.fillStyle = isSelected ? '#c2593f' : s.style.color; ctx.fillText(labelTxt, tx, ty);
      }
    }
  } else if (s.type === 'arrow' || s.type === 'dim') {
    ctx.setLineDash(new Array());
    ctx.beginPath(); ctx.moveTo(s.x1, s.y1); ctx.lineTo(s.x2, s.y2); ctx.stroke();
    const ang = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
    const head = (px, py, d) => {
      ctx.beginPath(); ctx.moveTo(px, py);
      ctx.lineTo(px - Math.cos(d - 0.35) * 11, py - Math.sin(d - 0.35) * 11);
      ctx.lineTo(px - Math.cos(d + 0.35) * 11, py - Math.sin(d + 0.35) * 11); ctx.closePath(); ctx.fill();
    };
    head(s.x2, s.y2, ang);
    if (s.type === 'dim') {
      head(s.x1, s.y1, ang + Math.PI);
      const distMM = Math.round((Math.hypot(s.x2 - s.x1, s.y2 - s.y1) / GRID_STEP) * 10);
      const mx = (s.x1 + s.x2) / 2, my = (s.y1 + s.y2) / 2;
      ctx.font = 'bold 13px monospace'; ctx.textAlign = 'center';
      ctx.fillStyle = '#f6f3eb'; ctx.fillRect(mx - 28, my - 18, 56, 16);
      ctx.fillStyle = isSelected ? '#c2593f' : s.style.color; ctx.fillText(distMM + ' мм', mx, my - 6);
    }
  } else if (s.type === 'text') {
    ctx.font = `600 ${s.style.fontSize}px sans-serif`; ctx.textBaseline = 'top';
    ctx.fillText(s.text, s.x1, s.y1);
  }
  ctx.restore();
}
function render() {
  updateParametricDependencies(shapes);
  ctx.fillStyle = '#f6f3eb'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.save(); ctx.translate(canvas.width / 2 + cam.x, canvas.height / 2 + cam.y); ctx.scale(cam.zoom, cam.zoom);

  const l = (-canvas.width / 2 - cam.x) / cam.zoom, r = (canvas.width / 2 - cam.x) / cam.zoom;
  const t = (-canvas.height / 2 - cam.y) / cam.zoom, b = (canvas.height / 2 - cam.y) / cam.zoom;

  for (let x = Math.floor(l / GRID_STEP) * GRID_STEP; x < r; x += GRID_STEP) {
    ctx.strokeStyle = Math.round(x / GRID_STEP) % 5 === 0 ? 'rgba(77,110,93,0.22)' : 'rgba(77,110,93,0.09)';
    ctx.lineWidth = 1 / cam.zoom; ctx.beginPath(); ctx.moveTo(x, t); ctx.lineTo(x, b); ctx.stroke();
  }
  for (let y = Math.floor(t / GRID_STEP) * GRID_STEP; y < b; y += GRID_STEP) {
    ctx.strokeStyle = Math.round(y / GRID_STEP) % 5 === 0 ? 'rgba(77,110,93,0.22)' : 'rgba(77,110,93,0.09)';
    ctx.lineWidth = 1 / cam.zoom; ctx.beginPath(); ctx.moveTo(l, y); ctx.lineTo(r, y); ctx.stroke();
  }

  shapes.forEach((s, idx) => drawShape(s, idx === selectedIdx));
  if (draftShape) drawShape(draftShape, false);

  if (areaSubSegments.length > 0) {
    ctx.save();
    ctx.strokeStyle = '#3b7a57';
    ctx.lineWidth = 5 / cam.zoom;
    areaSubSegments.forEach(seg => {
      ctx.beginPath(); ctx.moveTo(seg.x1, seg.y1); ctx.lineTo(seg.x2, seg.y2); ctx.stroke();
    });
    ctx.restore();
  }

  if (snapIndicator) {
    ctx.save();
    const sz = 8 / cam.zoom; ctx.lineWidth = 2.5 / cam.zoom;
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
  if (opts.showStamp) drawTitleBlock();
}

function drawTitleBlock() {
  const bw = 210, bh = 60, x = canvas.width - bw - 10, y = canvas.height - bh - 10;
  ctx.fillStyle = 'rgba(252,250,245,0.94)'; ctx.strokeStyle = '#2c302e'; ctx.lineWidth = 1.2;
  ctx.fillRect(x, y, bw, bh); ctx.strokeRect(x, y, bw, bh);
  ctx.beginPath(); ctx.moveTo(x, y + 22); ctx.lineTo(x + bw, y + 22);
  ctx.moveTo(x, y + 42); ctx.lineTo(x + bw, y + 42); ctx.stroke();
  ctx.fillStyle = '#2c302e'; ctx.font = 'bold 10px sans-serif'; ctx.textAlign = 'left';
  ctx.fillText('ЧЕРТЁЖ // DRAFT MOBILE', x + 8, y + 15);
  ctx.font = '10px monospace'; ctx.fillText(`Масштаб: ${Math.round(cam.zoom * 100)}% | Объектов: ${shapes.length}`, x + 8, y + 36);
  ctx.fillStyle = '#6c736e'; ctx.fillText('Дата: ' + new Date().toLocaleDateString('ru-RU'), x + 8, y + 55);
}

loadAutoSavedProject();
renderLayersUI();
resizeCanvas();

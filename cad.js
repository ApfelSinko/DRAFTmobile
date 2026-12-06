const GRID_STEP = 25;
const PX_PER_MM = 2.5;

const state = {
  tool: 'select',
  objects: [],
  layers: [
    { id: 'layer_main', name: 'Основной контур', visible: true, locked: false },
    { id: 'layer_const', name: 'Построения', visible: true, locked: false },
    { id: 'layer_annot', name: 'Размеры и текст', visible: true, locked: false }
  ],
  activeLayerId: 'layer_main',
  history: [],
  camera: { x: 0, y: 0, zoom: 1 },
  snapGrid: true, snapObject: true, ortho: false, showStamp: false,
  selectedId: null, tempPoints: [], tempRefs: [], selectedObjRef: null,
  hoverSnap: null, cursorWorld: { x: 0, y: 0 }, pointCounter: 0, areaChain: [],
  angleOpt: { arcs: 1, labelMode: 'deg', greek: 'α', expr: '90°-α' },
  tickOpt: { count: 1 },
  tangentOpt: { internal: false },
  rayOpt: { angleDeg: 45, ccw: true }
};

const canvas = document.getElementById('cadCanvas');
const ctx = canvas.getContext('2d');

function init() {
  buildToolbar();
  buildSymbolPad();
  bindEvents();
  resizeCanvas();
  state.camera.x = canvas.width / 2;
  state.camera.y = canvas.height / 2;
  renderLayers();
  saveHistory();
  requestAnimationFrame(renderLoop);
}
function buildToolbar() {
  const tb = document.getElementById('toolbar');
  tb.innerHTML = '';
  TOOLS_LIST.forEach(t => {
    const btn = document.createElement('button');
    btn.className = 'tool-btn' + (t.id === state.tool ? ' active' : '');
    btn.dataset.tool = t.id;
    btn.innerHTML = `<span class="icon">${t.icon}</span><span class="label">${t.label}</span>`;
    btn.onclick = () => selectTool(t.id);
    tb.appendChild(btn);
  });
}

function buildSymbolPad() {
  const pad = document.getElementById('symbolPad');
  MATH_SYMBOLS.forEach(sym => {
    const b = document.createElement('button');
    b.className = 'sym-btn';
    b.textContent = sym;
    b.onclick = () => { const inp = document.getElementById('modalInput'); inp.value += sym; inp.focus(); };
    pad.appendChild(b);
  });
}

function selectTool(toolId) {
  state.tool = toolId;
  state.tempPoints = []; state.tempRefs = []; state.selectedObjRef = null;
  if (toolId !== 'area') state.areaChain = [];
  document.querySelectorAll('.tool-btn').forEach(b => b.classList.toggle('active', b.dataset.tool === toolId));
  const info = TOOLS_LIST.find(t => t.id === toolId);
  document.getElementById('toolHint').textContent = info ? info.hint : '';
  document.getElementById('btnPolyDone').classList.toggle('hidden', toolId !== 'polyline');
  updateContextPopup();
}

function updateContextPopup() {
  const pop = document.getElementById('contextPopup');
  pop.innerHTML = '';
  if (state.tool === 'angleMark') {
    pop.classList.remove('hidden');
    pop.innerHTML = `
      <button data-a="1" class="${state.angleOpt.arcs===1?'active':''}">1 дуга</button>
      <button data-a="2" class="${state.angleOpt.arcs===2?'active':''}">2 дуги</button>
      <button data-a="3" class="${state.angleOpt.arcs===3?'active':''}">3 дуги</button>
      <button data-a="tick" class="${state.angleOpt.arcs==='tick'?'active':''}">Дуга+штрих</button>
      <button data-a="90" class="${state.angleOpt.arcs==='90'?'active':''}">90° ┐</button>
      <select id="angLabelMode">
        <option value="deg" ${state.angleOpt.labelMode==='deg'?'selected':''}>Градусы (°)</option>
        <option value="greek" ${state.angleOpt.labelMode==='greek'?'selected':''}>Буква (α)</option>
        <option value="both" ${state.angleOpt.labelMode==='both'?'selected':''}>α = °</option>
        <option value="expr" ${state.angleOpt.labelMode==='expr'?'selected':''}>Формула</option>
        <option value="none" ${state.angleOpt.labelMode==='none'?'selected':''}>Без текста</option>
      </select>`;
    pop.querySelectorAll('button').forEach(b => b.onclick = () => { state.angleOpt.arcs = isNaN(b.dataset.a) ? b.dataset.a : Number(b.dataset.a); updateContextPopup(); });
    pop.querySelector('#angLabelMode').onchange = e => state.angleOpt.labelMode = e.target.value;
  } else if (state.tool === 'tickMark') {
    pop.classList.remove('hidden');
    pop.innerHTML = `<button data-t="1" class="${state.tickOpt.count===1?'active':''}">| (1)</button><button data-t="2" class="${state.tickOpt.count===2?'active':''}">|| (2)</button><button data-t="3" class="${state.tickOpt.count===3?'active':''}">||| (3)</button><button data-t="wave" class="${state.tickOpt.count==='wave'?'active':''}">∿ Волна</button>`;
    pop.querySelectorAll('button').forEach(b => b.onclick = () => { state.tickOpt.count = b.dataset.t === 'wave' ? 'wave' : Number(b.dataset.t); updateContextPopup(); });
  } else if (state.tool === 'commonTangent') {
    pop.classList.remove('hidden');
    pop.innerHTML = `<button data-int="0" class="${!state.tangentOpt.internal?'active':''}">Внешние</button><button data-int="1" class="${state.tangentOpt.internal?'active':''}">Внутренние</button>`;
    pop.querySelectorAll('button').forEach(b => b.onclick = () => { state.tangentOpt.internal = b.dataset.int === '1'; updateContextPopup(); });
  } else if (state.tool === 'angleRay') {
    pop.classList.remove('hidden');
    pop.innerHTML = `<span>Угол (°):</span><input type="number" id="rayDegInp" value="${state.rayOpt.angleDeg}" style="width:65px"><button id="rayDirBtn">${state.rayOpt.ccw ? '↺ Против ЧС' : '↻ По ЧС'}</button>`;
    pop.querySelector('#rayDegInp').oninput = e => state.rayOpt.angleDeg = parseFloat(e.target.value) || 0;
    pop.querySelector('#rayDirBtn').onclick = () => { state.rayOpt.ccw = !state.rayOpt.ccw; updateContextPopup(); };
  } else {
    pop.classList.add('hidden');
  }
}
function nextPointName() {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const idx = state.pointCounter++;
  const char = letters[idx % 26];
  const sub = Math.floor(idx / 26);
  if (sub === 0) return char;
  const subs = '₀₁₂₃₄₅₆₇₈₉';
  return char + String(sub).split('').map(d => subs[Number(d)]).join('');
}

function getCurrentStyle() {
  return {
    lineType: document.getElementById('lineType').value,
    lineWidth: parseFloat(document.getElementById('lineWidth').value),
    color: document.getElementById('strokeColor').value,
    fontSize: parseInt(document.getElementById('fontSize').value, 10)
  };
}

function isLayerEditable(layerId) {
  const l = state.layers.find(x => x.id === layerId);
  return l && l.visible && !l.locked;
}

function resolvePoint(pt, refId) {
  if (refId) {
    const target = state.objects.find(o => o.id === refId && o.type === 'point');
    if (target) return { x: target.x, y: target.y };
  }
  return pt;
}

function recomputeParametrics() {
  for (const obj of state.objects) {
    if (obj.refs && obj.pts) obj.pts = obj.pts.map((p, i) => resolvePoint(p, obj.refs[i]));
    if (obj.type === 'circle' && obj.refs) {
      if (obj.refs[0]) obj.center = resolvePoint(obj.center, obj.refs[0]);
      if (obj.refs[1]) { const edge = resolvePoint(null, obj.refs[1]); if (edge) obj.r = Geom.dist(obj.center, edge); }
    }
    if ((obj.type === 'circle3' || obj.type === 'arc3') && obj.refs) {
      obj.p1 = resolvePoint(obj.p1, obj.refs[0]);
      obj.p2 = resolvePoint(obj.p2, obj.refs[1]);
      obj.p3 = resolvePoint(obj.p3, obj.refs[2]);
      const c = Geom.circleFrom3Points(obj.p1, obj.p2, obj.p3);
      if (c) { obj.center = c.center; obj.r = c.r; }
    }
    if ((obj.type === 'parallel' || obj.type === 'perpTo' || obj.type === 'perpFrom') && obj.baseObjId) {
      const base = state.objects.find(o => o.id === obj.baseObjId);
      const through = resolvePoint(obj.through, obj.throughRef);
      if (base && base.pts && base.pts.length >= 2 && through) {
        obj.through = through;
        const a = base.pts[0], b = base.pts[1];
        if (obj.type === 'parallel') obj.pts = [through, { x: through.x + (b.x - a.x), y: through.y + (b.y - a.y) }];
        else if (obj.type === 'perpTo') { const proj = Geom.projectPointOnLine(through, a, b); obj.pts = [through, { x: proj.x, y: proj.y }]; }
        else if (obj.type === 'perpFrom') { const dx = b.x - a.x, dy = b.y - a.y; obj.pts = [through, { x: through.x - dy, y: through.y + dx }]; }
      }
    }
    if (obj.type === 'perpBisector' && obj.refs) {
      const p1 = resolvePoint(obj.p1, obj.refs[0]), p2 = resolvePoint(obj.p2, obj.refs[1]);
      const mid = Geom.midpoint(p1, p2), dx = p2.x - p1.x, dy = p2.y - p1.y;
      obj.p1 = p1; obj.p2 = p2; obj.pts = [mid, { x: mid.x - dy, y: mid.y + dx }];
    }
    if (obj.type === 'bisector' && obj.refs) {
      const a = resolvePoint(obj.a, obj.refs[0]), v = resolvePoint(obj.v, obj.refs[1]), b = resolvePoint(obj.b, obj.refs[2]);
      let diff = Math.atan2(b.y - v.y, b.x - v.x) - Math.atan2(a.y - v.y, a.x - v.x);
      while (diff <= -Math.PI) diff += 2 * Math.PI;
      while (diff > Math.PI) diff -= 2 * Math.PI;
      const midAng = Math.atan2(a.y - v.y, a.x - v.x) + diff / 2;
      obj.a = a; obj.v = v; obj.b = b;
      obj.pts = [v, { x: v.x + Math.cos(midAng) * 150, y: v.y + Math.sin(midAng) * 150 }];
    }
  }
}
function findSnap(worldPos) {
  const tol = 15 / state.camera.zoom;
  let best = null;

  if (state.snapObject) {
    for (const obj of state.objects) {
      const layer = state.layers.find(l => l.id === obj.layerId);
      if (!layer || !layer.visible) continue;
      if (obj.type === 'point') {
        const d = Geom.dist(worldPos, obj);
        if (d < tol && (!best || d < best.dist)) best = { x: obj.x, y: obj.y, kind: 'node', refId: obj.id, dist: d };
      }
      if (obj.pts) {
        for (const p of obj.pts) {
          const d = Geom.dist(worldPos, p);
          if (d < tol && (!best || d < best.dist)) best = { x: p.x, y: p.y, kind: 'node', refId: null, dist: d };
        }
        if (obj.type === 'segment' && obj.pts.length === 2) {
          const mid = Geom.midpoint(obj.pts[0], obj.pts[1]);
          const d = Geom.dist(worldPos, mid);
          if (d < tol && (!best || d < best.dist)) best = { x: mid.x, y: mid.y, kind: 'node', refId: null, dist: d };
        }
      }
      if (obj.center) {
        const d = Geom.dist(worldPos, obj.center);
        if (d < tol && (!best || d < best.dist)) best = { x: obj.center.x, y: obj.center.y, kind: 'node', refId: obj.refs?.[0] || null, dist: d };
      }
    }

    if (!best) {
      const lines = state.objects.filter(o => o.pts && o.pts.length >= 2);
      const circles = state.objects.filter(o => o.center && o.r);
      for (let i = 0; i < lines.length; i++) {
        for (let j = i + 1; j < lines.length; j++) {
          const inter = Geom.lineLineIntersection(lines[i].pts[0], lines[i].pts[1], lines[j].pts[0], lines[j].pts[1], lines[i].type === 'segment', lines[j].type === 'segment');
          if (inter) {
            const d = Geom.dist(worldPos, inter);
            if (d < tol && (!best || d < best.dist)) best = { x: inter.x, y: inter.y, kind: 'cross', refId: null, dist: d };
          }
        }
        for (const c of circles) {
          for (const inter of Geom.lineCircleIntersection(lines[i].pts[0], lines[i].pts[1], c.center, c.r, lines[i].type === 'segment')) {
            const d = Geom.dist(worldPos, inter);
            if (d < tol && (!best || d < best.dist)) best = { x: inter.x, y: inter.y, kind: 'cross', refId: null, dist: d };
          }
        }
      }
    }

    if (!best) {
      for (const obj of state.objects) {
        const layer = state.layers.find(l => l.id === obj.layerId);
        if (!layer || !layer.visible) continue;
        if (obj.type === 'segment' && obj.pts.length === 2) {
          const res = Geom.distToSegment(worldPos, obj.pts[0], obj.pts[1]);
          if (res.dist < tol && (!best || res.dist < best.dist)) best = { x: res.point.x, y: res.point.y, kind: 'edge', refId: null, dist: res.dist };
        } else if (obj.center && obj.r) {
          const d = Math.abs(Geom.dist(worldPos, obj.center) - obj.r);
          if (d < tol && (!best || d < best.dist)) {
            const ang = Math.atan2(worldPos.y - obj.center.y, worldPos.x - obj.center.x);
            best = { x: obj.center.x + obj.r * Math.cos(ang), y: obj.center.y + obj.r * Math.sin(ang), kind: 'edge', refId: null, dist: d };
          }
        }
      }
    }
  }

  let res = best ? { x: best.x, y: best.y, kind: best.kind, refId: best.refId } : { x: worldPos.x, y: worldPos.y, kind: null, refId: null };
  if (!best && state.snapGrid) { res.x = Math.round(res.x / GRID_STEP) * GRID_STEP; res.y = Math.round(res.y / GRID_STEP) * GRID_STEP; }
  if (state.ortho && state.tempPoints.length > 0) {
    const anchor = state.tempPoints[state.tempPoints.length - 1];
    if (Math.abs(res.x - anchor.x) > Math.abs(res.y - anchor.y)) res.y = anchor.y; else res.x = anchor.x;
  }
  return res;
}

function hitTest(worldPos) {
  const tol = 16 / state.camera.zoom;
  for (let i = state.objects.length - 1; i >= 0; i--) {
    const obj = state.objects[i];
    const layer = state.layers.find(l => l.id === obj.layerId);
    if (!layer || !layer.visible) continue;
    if (obj.type === 'point' || obj.type === 'text') { if (Geom.dist(worldPos, obj) < tol * 1.3) return obj; }
    else if (obj.type === 'segment' || obj.type === 'dimension' || obj.type === 'leader') { if (Geom.distToSegment(worldPos, obj.pts[0], obj.pts[1]).dist < tol) return obj; }
    else if (['line', 'parallel', 'perpTo', 'perpFrom', 'perpBisector', 'bisector', 'tangent', 'angleRay'].includes(obj.type)) { if (Geom.distToLine(worldPos, obj.pts[0], obj.pts[1]).dist < tol) return obj; }
    else if (obj.type === 'polyline' || obj.type === 'rect') {
      for (let j = 0; j < obj.pts.length - 1; j++) if (Geom.distToSegment(worldPos, obj.pts[j], obj.pts[j + 1]).dist < tol) return obj;
    } else if (obj.center && obj.r) { if (Math.abs(Geom.dist(worldPos, obj.center) - obj.r) < tol) return obj; }
    else if (obj.type === 'angleMark' && obj.v) { if (Geom.dist(worldPos, obj.v) < tol * 2.2) return obj; }
  }
  return null;
}
function handleCanvasTap(worldPos) {
  if (!isLayerEditable(state.activeLayerId) && !['select', 'area'].includes(state.tool)) {
    alert('Активный слой скрыт или заблокирован!');
    return;
  }
  const snap = findSnap(worldPos);
  const pt = { x: snap.x, y: snap.y };
  const ref = snap.refId;
  const style = getCurrentStyle();

  switch (state.tool) {
    case 'select': { const hit = hitTest(worldPos); state.selectedId = hit ? hit.id : null; break; }
    case 'erase': {
      const hit = hitTest(worldPos);
      if (hit && isLayerEditable(hit.layerId)) { state.objects = state.objects.filter(o => o.id !== hit.id); saveHistory(); }
      break;
    }
    case 'point': {
      state.objects.push({ id: 'obj_' + Date.now() + Math.random(), type: 'point', layerId: state.activeLayerId, x: pt.x, y: pt.y, name: nextPointName(), style });
      saveHistory(); break;
    }
    case 'segment': case 'line': case 'rect': case 'dimension': case 'leader': {
      state.tempPoints.push(pt); state.tempRefs.push(ref);
      if (state.tempPoints.length === 2) {
        const [p1, p2] = state.tempPoints, [r1, r2] = state.tempRefs;
        if (state.tool === 'rect') {
          state.objects.push({ id: 'obj_' + Date.now(), type: 'rect', layerId: state.activeLayerId, pts: [p1, { x: p2.x, y: p1.y }, p2, { x: p1.x, y: p2.y }, p1], style });
        } else if (state.tool === 'leader') {
          openTextModal('Подпись выноски', '', txt => { state.objects.push({ id: 'obj_' + Date.now(), type: 'leader', layerId: state.activeLayerId, pts: [p1, p2], text: txt, style }); saveHistory(); });
        } else {
          state.objects.push({ id: 'obj_' + Date.now(), type: state.tool, layerId: state.activeLayerId, pts: [p1, p2], refs: [r1, r2], ticks: null, style });
        }
        state.tempPoints = []; state.tempRefs = [];
        if (state.tool !== 'leader') saveHistory();
      }
      break;
    }
    case 'polyline': { state.tempPoints.push(pt); state.tempRefs.push(ref); break; }
    case 'circle': {
      state.tempPoints.push(pt); state.tempRefs.push(ref);
      if (state.tempPoints.length === 2) {
        const [c, edge] = state.tempPoints;
        state.objects.push({ id: 'obj_' + Date.now(), type: 'circle', layerId: state.activeLayerId, center: c, r: Geom.dist(c, edge), refs: [...state.tempRefs], style });
        state.tempPoints = []; state.tempRefs = []; saveHistory();
      }
      break;
    }
    case 'circle3': case 'arc3': {
      state.tempPoints.push(pt); state.tempRefs.push(ref);
      if (state.tempPoints.length === 3) {
        const [p1, p2, p3] = state.tempPoints;
        const c = Geom.circleFrom3Points(p1, p2, p3);
        if (c) { state.objects.push({ id: 'obj_' + Date.now(), type: state.tool, layerId: state.activeLayerId, p1, p2, p3, center: c.center, r: c.r, refs: [...state.tempRefs], style }); saveHistory(); }
        state.tempPoints = []; state.tempRefs = [];
      }
      break;
    }
    case 'parallel': case 'perpFrom': {
      if (!state.selectedObjRef) {
        const hit = hitTest(worldPos);
        if (hit && hit.pts && hit.pts.length >= 2) state.selectedObjRef = hit;
      } else {
        state.objects.push({ id: 'obj_' + Date.now(), type: state.tool, layerId: state.activeLayerId, baseObjId: state.selectedObjRef.id, through: pt, throughRef: ref, pts: [pt, pt], style });
        recomputeParametrics(); state.selectedObjRef = null; saveHistory();
      }
      break;
    }
    case 'perpTo': {
      if (state.tempPoints.length === 0) { state.tempPoints.push(pt); state.tempRefs.push(ref); }
      else {
        const hit = hitTest(worldPos);
        if (hit && hit.pts && hit.pts.length >= 2) {
          state.objects.push({ id: 'obj_' + Date.now(), type: 'perpTo', layerId: state.activeLayerId, baseObjId: hit.id, through: state.tempPoints[0], throughRef: state.tempRefs[0], pts: [state.tempPoints[0], state.tempPoints[0]], style });
          recomputeParametrics(); state.tempPoints = []; state.tempRefs = []; saveHistory();
        }
      }
      break;
    }
    case 'perpBisector': {
      state.tempPoints.push(pt); state.tempRefs.push(ref);
      if (state.tempPoints.length === 2) {
        state.objects.push({ id: 'obj_' + Date.now(), type: 'perpBisector', layerId: state.activeLayerId, p1: state.tempPoints[0], p2: state.tempPoints[1], refs: [...state.tempRefs], pts: [pt, pt], style });
        recomputeParametrics(); state.tempPoints = []; state.tempRefs = []; saveHistory();
      }
      break;
    }
    case 'bisector': case 'angleMark': {
      state.tempPoints.push(pt); state.tempRefs.push(ref);
      if (state.tempPoints.length === 3) {
        const [a, v, b] = state.tempPoints;
        if (state.tool === 'bisector') {
          state.objects.push({ id: 'obj_' + Date.now(), type: 'bisector', layerId: state.activeLayerId, a, v, b, refs: [...state.tempRefs], pts: [v, v], style });
          recomputeParametrics();
        } else {
          state.objects.push({ id: 'obj_' + Date.now(), type: 'angleMark', layerId: state.activeLayerId, a, v, b, refs: [...state.tempRefs], opt: { ...state.angleOpt }, customLabel: '', style });
        }
        state.tempPoints = []; state.tempRefs = []; saveHistory();
      }
      break;
    }
    case 'tangent': {
      if (!state.selectedObjRef) { const hit = hitTest(worldPos); if (hit && hit.center && hit.r) state.selectedObjRef = hit; }
      else {
        Geom.tangentsFromPoint(pt, state.selectedObjRef.center, state.selectedObjRef.r).forEach(pair => {
          state.objects.push({ id: 'obj_' + Date.now() + Math.random(), type: 'tangent', layerId: state.activeLayerId, pts: pair, style });
        });
        state.selectedObjRef = null; saveHistory();
      }
      break;
    }
    case 'commonTangent': {
      const hit = hitTest(worldPos);
      if (hit && hit.center && hit.r) {
        if (!state.selectedObjRef) state.selectedObjRef = hit;
        else if (state.selectedObjRef.id !== hit.id) {
          Geom.commonTangents(state.selectedObjRef.center, state.selectedObjRef.r, hit.center, hit.r, state.tangentOpt.internal).forEach(pair => {
            state.objects.push({ id: 'obj_' + Date.now() + Math.random(), type: 'tangent', layerId: state.activeLayerId, pts: pair, style });
          });
          state.selectedObjRef = null; saveHistory();
        }
      }
      break;
    }
    case 'angleRay': {
      state.tempPoints.push(pt); state.tempRefs.push(ref);
      if (state.tempPoints.length === 2) {
        const [v, dirPt] = state.tempPoints;
        const baseAng = Math.atan2(dirPt.y - v.y, dirPt.x - v.x);
        const rad = (state.rayOpt.angleDeg * Math.PI) / 180;
        const targetAng = state.rayOpt.ccw ? baseAng - rad : baseAng + rad;
        state.objects.push({ id: 'obj_' + Date.now(), type: 'angleRay', layerId: state.activeLayerId, pts: [v, { x: v.x + Math.cos(targetAng) * 200, y: v.y + Math.sin(targetAng) * 200 }], style });
        state.tempPoints = []; state.tempRefs = []; saveHistory();
      }
      break;
    }
    case 'tickMark': { const hit = hitTest(worldPos); if (hit && hit.type === 'segment') { hit.ticks = state.tickOpt.count; saveHistory(); } break; }
    case 'trim': { performTrim(worldPos); break; }
    case 'area': { handleAreaClick(worldPos); break; }
    case 'text': {
      openTextModal('Вставка текста и символов', '', txt => {
        if (txt.trim()) { state.objects.push({ id: 'obj_' + Date.now(), type: 'text', layerId: state.activeLayerId, x: pt.x, y: pt.y, text: txt, style }); saveHistory(); }
      });
      break;
    }
  }
}
function finishPolyline() {
  if (state.tempPoints.length >= 2) {
    state.objects.push({ id: 'obj_' + Date.now(), type: 'polyline', layerId: state.activeLayerId, pts: [...state.tempPoints], refs: [...state.tempRefs], style: getCurrentStyle() });
    saveHistory();
  }
  state.tempPoints = []; state.tempRefs = [];
}

function performTrim(worldPos) {
  const hit = hitTest(worldPos);
  if (!hit || !hit.pts || hit.pts.length < 2) return;
  const a = hit.pts[0], b = hit.pts[1];
  const isSeg = hit.type === 'segment';
  const tClick = Geom.projectPointOnLine(worldPos, a, b).t;
  const tList = isSeg ? [0, 1] : [-50, 50];

  for (const other of state.objects) {
    if (other.id === hit.id) continue;
    if (other.pts && other.pts.length >= 2) {
      const inter = Geom.lineLineIntersection(a, b, other.pts[0], other.pts[1], isSeg, other.type === 'segment');
      if (inter) tList.push(inter.t);
    }
    if (other.center && other.r) {
      Geom.lineCircleIntersection(a, b, other.center, other.r, isSeg).forEach(p => tList.push(Geom.projectPointOnLine(p, a, b).t));
    }
  }
  tList.sort((x, y) => x - y);
  let leftT = tList[0], rightT = tList[tList.length - 1];
  for (let i = 0; i < tList.length - 1; i++) {
    if (tClick >= tList[i] - 1e-4 && tClick <= tList[i + 1] + 1e-4) { leftT = tList[i]; rightT = tList[i + 1]; break; }
  }
  const pAt = t => ({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
  state.objects = state.objects.filter(o => o.id !== hit.id);
  if (isSeg) {
    if (leftT > 0.001) state.objects.push({ ...hit, id: 'obj_' + Date.now() + '_1', pts: [a, pAt(leftT)], refs: null });
    if (rightT < 0.999) state.objects.push({ ...hit, id: 'obj_' + Date.now() + '_2', pts: [pAt(rightT), b], refs: null });
  }
  saveHistory();
}

function handleAreaClick(worldPos) {
  const hit = hitTest(worldPos);
  if (!hit || hit.type !== 'segment') return;
  const idx = state.areaChain.findIndex(s => s.id === hit.id);
  if (idx >= 0) state.areaChain.splice(idx, 1); else state.areaChain.push(hit);
  computePolygonArea();
}

function computePolygonArea() {
  const box = document.getElementById('areaReadout');
  if (state.areaChain.length < 3) { box.innerHTML = `Выбрано сегментов: <b>${state.areaChain.length}</b>. Выберите минимум 3 отрезка замкнутого контура.`; return; }
  const segs = state.areaChain.map(s => ({ a: s.pts[0], b: s.pts[1] }));
  const poly = [segs[0].a, segs[0].b];
  const used = new Set([0]);
  const eps = 2.0;

  while (used.size < segs.length) {
    const tail = poly[poly.length - 1];
    let found = false;
    for (let i = 0; i < segs.length; i++) {
      if (used.has(i)) continue;
      if (Geom.dist(tail, segs[i].a) < eps) { poly.push(segs[i].b); used.add(i); found = true; break; }
      else if (Geom.dist(tail, segs[i].b) < eps) { poly.push(segs[i].a); used.add(i); found = true; break; }
    }
    if (!found) break;
  }

  if (used.size !== segs.length || Geom.dist(poly[0], poly[poly.length - 1]) >= eps) {
    box.innerHTML = `Выбрано сегментов: <b>${state.areaChain.length}</b>. Контур пока не замкнут.`; return;
  }
  poly.pop();
  let areaPx2 = 0, perimPx = 0;
  for (let i = 0; i < poly.length; i++) {
    const p1 = poly[i], p2 = poly[(i + 1) % poly.length];
    areaPx2 += (p1.x * p2.y - p2.x * p1.y);
    perimPx += Geom.dist(p1, p2);
  }
  const areaMm2 = Math.abs(areaPx2 / 2) / (PX_PER_MM * PX_PER_MM);
  const perimMm = perimPx / PX_PER_MM;
  box.innerHTML = `<div style="color:var(--area);font-weight:700">✔ Контур замкнут (${poly.length} углов)</div><div>Площадь <b>S</b> = <b>${areaMm2.toFixed(1)} мм²</b></div><div>Периметр <b>P</b> = <b>${perimMm.toFixed(1)} мм</b></div>`;
  document.getElementById('sideDrawer').classList.remove('hidden');
}
function handleDoubleTap(worldPos) {
  const hit = hitTest(worldPos);
  if (!hit) return;
  if (hit.type === 'point') openTextModal('Имя точки', hit.name, val => { if (val.trim()) { hit.name = val.trim(); saveHistory(); } });
  else if (hit.type === 'angleMark') openTextModal('Подпись угла (напр. 90°-α)', hit.customLabel || '', val => { hit.customLabel = val; if (val) hit.opt.labelMode = 'custom'; saveHistory(); });
  else if (hit.type === 'text' || hit.type === 'leader') openTextModal('Редактировать текст', hit.text || '', val => { hit.text = val; saveHistory(); });
}

function transformSelected(mode) {
  const obj = state.objects.find(o => o.id === state.selectedId);
  if (!obj || !isLayerEditable(obj.layerId)) return;
  let cx = 0, cy = 0;
  if (obj.type === 'point' || obj.type === 'text') { cx = obj.x; cy = obj.y; }
  else if (obj.center) { cx = obj.center.x; cy = obj.center.y; }
  else if (obj.pts) { cx = obj.pts.reduce((s, p) => s + p.x, 0) / obj.pts.length; cy = obj.pts.reduce((s, p) => s + p.y, 0) / obj.pts.length; }

  const applyPt = p => mode === 'rotate' ? { x: cx - (p.y - cy), y: cy + (p.x - cx) } : { x: 2 * cx - p.x, y: p.y };
  if (obj.pts) obj.pts = obj.pts.map(applyPt);
  if (obj.center) obj.center = applyPt(obj.center);
  if (obj.p1 && obj.p2 && obj.p3) { obj.p1 = applyPt(obj.p1); obj.p2 = applyPt(obj.p2); obj.p3 = applyPt(obj.p3); }
  if (obj.type === 'point' || obj.type === 'text') { const np = applyPt(obj); obj.x = np.x; obj.y = np.y; }
  recomputeParametrics(); saveHistory();
}

function saveHistory() {
  state.history.push(JSON.stringify({ objects: state.objects, pointCounter: state.pointCounter }));
  if (state.history.length > 40) state.history.shift();
}

function undo() {
  if (state.history.length <= 1) return;
  state.history.pop();
  const prev = JSON.parse(state.history[state.history.length - 1]);
  state.objects = prev.objects; state.pointCounter = prev.pointCounter; state.selectedId = null;
}

function renderLayers() {
  const list = document.getElementById('layerList');
  list.innerHTML = '';
  state.layers.forEach(l => {
    const li = document.createElement('li');
    li.className = 'layer-item' + (l.id === state.activeLayerId ? ' active' : '');
    li.innerHTML = `<span class="layer-name">${l.name}</span><div class="layer-actions"><button data-act="vis">${l.visible ? '👁️' : '🚫'}</button><button data-act="lock">${l.locked ? '🔒' : '🔓'}</button></div>`;
    li.onclick = e => {
      const act = e.target.dataset?.act;
      if (act === 'vis') l.visible = !l.visible;
      else if (act === 'lock') l.locked = !l.locked;
      else state.activeLayerId = l.id;
      renderLayers();
    };
    list.appendChild(li);
  });
}

let modalCallback = null;
function openTextModal(title, initialVal, cb) {
  document.getElementById('modalTitle').textContent = title;
  const inp = document.getElementById('modalInput');
  inp.value = initialVal; modalCallback = cb;
  document.getElementById('textModal').classList.remove('hidden');
  setTimeout(() => inp.focus(), 50);
}
function renderLoop() { drawCanvas(false); requestAnimationFrame(renderLoop); }

function drawCanvas(forExport = false) {
  const w = canvas.width, h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#f6f3eb'; ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.translate(state.camera.x, state.camera.y);
  ctx.scale(state.camera.zoom, state.camera.zoom);
  if (!forExport) drawGrid(w, h);

  for (const obj of state.objects) {
    const layer = state.layers.find(l => l.id === obj.layerId);
    if (!layer || !layer.visible) continue;
    const isSel = !forExport && (obj.id === state.selectedId || state.areaChain.some(s => s.id === obj.id));
    const isArea = !forExport && state.areaChain.some(s => s.id === obj.id);
    drawObject(obj, isSel, isArea);
  }

  if (!forExport && state.tempPoints.length > 0) {
    ctx.save(); ctx.strokeStyle = '#4d6e5d'; ctx.setLineDash([5, 5]); ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(state.tempPoints[0].x, state.tempPoints[0].y);
    for (let i = 1; i < state.tempPoints.length; i++) ctx.lineTo(state.tempPoints[i].x, state.tempPoints[i].y);
    ctx.lineTo(state.cursorWorld.x, state.cursorWorld.y); ctx.stroke(); ctx.restore();
  }
  if (!forExport && state.hoverSnap && state.hoverSnap.kind) drawSnapMarker(state.hoverSnap);
  ctx.restore();
  if (state.showStamp) drawStamp(w, h);
}

function drawGrid(w, h) {
  const z = state.camera.zoom;
  const left = -state.camera.x / z, top = -state.camera.y / z, right = (w - state.camera.x) / z, bottom = (h - state.camera.y) / z;
  const startX = Math.floor(left / GRID_STEP) * GRID_STEP, startY = Math.floor(top / GRID_STEP) * GRID_STEP;
  for (let x = startX; x <= right; x += GRID_STEP) {
    ctx.strokeStyle = Math.round(x / GRID_STEP) % 5 === 0 ? 'rgba(77,110,93,0.22)' : 'rgba(77,110,93,0.09)';
    ctx.lineWidth = 1 / z; ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, bottom); ctx.stroke();
  }
  for (let y = startY; y <= bottom; y += GRID_STEP) {
    ctx.strokeStyle = Math.round(y / GRID_STEP) % 5 === 0 ? 'rgba(77,110,93,0.22)' : 'rgba(77,110,93,0.09)';
    ctx.lineWidth = 1 / z; ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(right, y); ctx.stroke();
  }
}

function drawObject(obj, isSel, isArea) {
  ctx.save();
  ctx.strokeStyle = isArea ? '#3b7a57' : (isSel ? '#c2593f' : (obj.style?.color || '#2c302e'));
  ctx.fillStyle = ctx.strokeStyle;
  ctx.lineWidth = (obj.style?.lineWidth || 2) + (isSel ? 1.2 : 0);
  if (obj.style?.lineType === 'dashed') ctx.setLineDash([8, 5]);
  else if (obj.style?.lineType === 'center') ctx.setLineDash([14, 4, 2, 4]);
  else ctx.setLineDash([]);
  const fSize = obj.style?.fontSize || 15;
  ctx.font = `600 ${fSize}px sans-serif`;

  if (obj.type === 'point') {
    ctx.beginPath(); ctx.arc(obj.x, obj.y, 4, 0, Math.PI * 2); ctx.fill(); ctx.fillText(obj.name, obj.x + 7, obj.y - 7);
  } else if (obj.type === 'segment') {
    const [a, b] = obj.pts;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    if (obj.ticks) drawTicks(a, b, obj.ticks);
  } else if (['line', 'parallel', 'perpTo', 'perpFrom', 'perpBisector', 'bisector', 'tangent', 'angleRay'].includes(obj.type)) {
    const [a, b] = obj.pts, dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
    const startMult = (obj.type === 'bisector' || obj.type === 'angleRay') ? 0 : -3000;
    ctx.beginPath(); ctx.moveTo(a.x + ux * startMult, a.y + uy * startMult); ctx.lineTo(a.x + ux * 3000, a.y + uy * 3000); ctx.stroke();
    if (['perpTo', 'perpFrom', 'perpBisector'].includes(obj.type)) {
      const p = obj.type === 'perpTo' ? b : a, s = 12, nx = -uy, ny = ux;
      ctx.setLineDash([]); ctx.beginPath(); ctx.moveTo(p.x + ux * s, p.y + uy * s); ctx.lineTo(p.x + ux * s + nx * s, p.y + uy * s + ny * s); ctx.lineTo(p.x + nx * s, p.y + ny * s); ctx.stroke();
    }
  } else if (obj.type === 'polyline' || obj.type === 'rect') {
    ctx.beginPath(); ctx.moveTo(obj.pts[0].x, obj.pts[0].y);
    for (let i = 1; i < obj.pts.length; i++) ctx.lineTo(obj.pts[i].x, obj.pts[i].y);
    ctx.stroke();
  } else if (obj.type === 'circle' || obj.type === 'circle3') {
    ctx.beginPath(); ctx.arc(obj.center.x, obj.center.y, obj.r, 0, Math.PI * 2); ctx.stroke();
  } else if (obj.type === 'arc3') {
    const a1 = Math.atan2(obj.p1.y - obj.center.y, obj.p1.x - obj.center.x), a3 = Math.atan2(obj.p3.y - obj.center.y, obj.p3.x - obj.center.x);
    const cross = (obj.p2.x - obj.p1.x) * (obj.p3.y - obj.p1.y) - (obj.p2.y - obj.p1.y) * (obj.p3.x - obj.p1.x);
    ctx.beginPath(); ctx.arc(obj.center.x, obj.center.y, obj.r, a1, a3, cross < 0); ctx.stroke();
  } else if (obj.type === 'dimension') {
    const [a, b] = obj.pts;
    ctx.setLineDash([]); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    drawArrow(a, b); drawArrow(b, a);
    const mid = Geom.midpoint(a, b);
    ctx.fillText(`${(Geom.dist(a, b) / PX_PER_MM).toFixed(1)} мм`, mid.x + 5, mid.y - 6);
  } else if (obj.type === 'leader') {
    const [a, b] = obj.pts;
    drawArrow(b, a); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(b.x + 45, b.y); ctx.stroke();
    ctx.fillText(obj.text || '', b.x + 4, b.y - 5);
  } else if (obj.type === 'angleMark') drawAngleMark(obj);
  else if (obj.type === 'text') ctx.fillText(obj.text, obj.x, obj.y);
  ctx.restore();
}

function drawTicks(a, b, count) {
  const mid = Geom.midpoint(a, b), ang = Math.atan2(b.y - a.y, b.x - a.x);
  ctx.save(); ctx.translate(mid.x, mid.y); ctx.rotate(ang); ctx.setLineDash([]);
  if (count === 'wave') { ctx.beginPath(); ctx.moveTo(-6, -4); ctx.bezierCurveTo(-2, -9, 2, 9, 6, 4); ctx.stroke(); }
  else { for (let i = 0; i < count; i++) { const off = (i - (count - 1) / 2) * 5; ctx.beginPath(); ctx.moveTo(off, -7); ctx.lineTo(off, 7); ctx.stroke(); } }
  ctx.restore();
}

function drawArrow(from, to) {
  const ang = Math.atan2(to.y - from.y, to.x - from.x), len = 10;
  ctx.beginPath(); ctx.moveTo(to.x, to.y); ctx.lineTo(to.x - len * Math.cos(ang - 0.35), to.y - len * Math.sin(ang - 0.35));
  ctx.moveTo(to.x, to.y); ctx.lineTo(to.x - len * Math.cos(ang + 0.35), to.y - len * Math.sin(ang + 0.35)); ctx.stroke();
}

function drawAngleMark(obj) {
  const a = resolvePoint(obj.a, obj.refs?.[0]), v = resolvePoint(obj.v, obj.refs?.[1]), b = resolvePoint(obj.b, obj.refs?.[2]);
  const u1 = Math.atan2(a.y - v.y, a.x - v.x), u2 = Math.atan2(b.y - v.y, b.x - v.x);
  let diff = u2 - u1;
  while (diff <= -Math.PI) diff += 2 * Math.PI;
  while (diff > Math.PI) diff -= 2 * Math.PI;
  const deg = Math.abs((diff * 180) / Math.PI), ccw = diff < 0;
  ctx.setLineDash([]);
  if (obj.opt.arcs === '90') {
    const s = 16, p1 = { x: v.x + Math.cos(u1) * s, y: v.y + Math.sin(u1) * s }, p2 = { x: v.x + Math.cos(u2) * s, y: v.y + Math.sin(u2) * s };
    ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p1.x + p2.x - v.x, p1.y + p2.y - v.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
  } else {
    const n = obj.opt.arcs === 'tick' ? 1 : Number(obj.opt.arcs || 1);
    for (let i = 0; i < n; i++) { ctx.beginPath(); ctx.arc(v.x, v.y, 24 + i * 5, u1, u2, ccw); ctx.stroke(); }
    if (obj.opt.arcs === 'tick') { const midA = u1 + diff / 2; ctx.beginPath(); ctx.moveTo(v.x + Math.cos(midA) * 19, v.y + Math.sin(midA) * 19); ctx.lineTo(v.x + Math.cos(midA) * 29, v.y + Math.sin(midA) * 29); ctx.stroke(); }
  }
  const m = obj.opt.labelMode;
  const label = m === 'deg' ? `${deg.toFixed(1)}°` : m === 'greek' ? (obj.opt.greek || 'α') : m === 'both' ? `${obj.opt.greek || 'α'} = ${deg.toFixed(1)}°` : m === 'expr' ? (obj.opt.expr || '90°-α') : m === 'custom' ? (obj.customLabel || '') : '';
  if (label) { const midA = u1 + diff / 2; ctx.fillText(label, v.x + Math.cos(midA) * 42 - 10, v.y + Math.sin(midA) * 42 + 4); }
}

function drawSnapMarker(snap) {
  const s = 6 / state.camera.zoom; ctx.save(); ctx.lineWidth = 2 / state.camera.zoom;
  if (snap.kind === 'node') { ctx.strokeStyle = '#3b7a57'; ctx.strokeRect(snap.x - s, snap.y - s, s * 2, s * 2); }
  else if (snap.kind === 'cross') { ctx.strokeStyle = '#c2593f'; ctx.beginPath(); ctx.moveTo(snap.x - s, snap.y - s); ctx.lineTo(snap.x + s, snap.y + s); ctx.moveTo(snap.x + s, snap.y - s); ctx.lineTo(snap.x - s, snap.y + s); ctx.stroke(); }
  else if (snap.kind === 'edge') { ctx.strokeStyle = '#4d6e5d'; ctx.beginPath(); ctx.moveTo(snap.x, snap.y - s); ctx.lineTo(snap.x + s, snap.y); ctx.lineTo(snap.x, snap.y + s); ctx.lineTo(snap.x - s, snap.y); ctx.closePath(); ctx.stroke(); }
  ctx.restore();
}

function drawStamp(w, h) {
  const sw = 230, sh = 76, x = w - sw - 12, y = h - sh - 12;
  ctx.save(); ctx.fillStyle = '#fcfaf5'; ctx.strokeStyle = '#2c302e'; ctx.lineWidth = 1.5;
  ctx.fillRect(x, y, sw, sh); ctx.strokeRect(x, y, sw, sh);
  ctx.fillStyle = '#2c302e'; ctx.font = 'bold 12px sans-serif'; ctx.fillText('◈ DRAFT PARAMETRIC CAD', x + 10, y + 20);
  ctx.font = '11px sans-serif';
  ctx.fillText(`Формат: Лист А4 | Масштаб: ${Math.round(state.camera.zoom * 100)}%`, x + 10, y + 38);
  ctx.fillText(`Объектов: ${state.objects.length} | Дата: ${new Date().toLocaleDateString('ru-RU')}`, x + 10, y + 56);
  ctx.restore();
}
function screenToWorld(sx, sy) {
  return { x: (sx - state.camera.x) / state.camera.zoom, y: (sy - state.camera.y) / state.camera.zoom };
}

function moveObjectBy(obj, dx, dy) {
  if (!obj || (dx === 0 && dy === 0)) return;
  const movedPointIds = new Set();
  const shiftRef = refId => {
    if (!refId || movedPointIds.has(refId)) return false;
    const ptObj = state.objects.find(o => o.id === refId && o.type === 'point');
    if (ptObj && isLayerEditable(ptObj.layerId)) { ptObj.x += dx; ptObj.y += dy; movedPointIds.add(refId); return true; }
    return false;
  };

  if (obj.type === 'point' || obj.type === 'text') { obj.x += dx; obj.y += dy; }
  else if (obj.type === 'circle') { if (!shiftRef(obj.refs?.[0]) && obj.center) { obj.center.x += dx; obj.center.y += dy; } if (obj.refs?.[1]) shiftRef(obj.refs[1]); }
  else if (obj.type === 'circle3' || obj.type === 'arc3') {
    ['p1', 'p2', 'p3'].forEach((k, idx) => { if (!shiftRef(obj.refs?.[idx]) && obj[k]) { obj[k].x += dx; obj[k].y += dy; } });
    if (obj.center) { obj.center.x += dx; obj.center.y += dy; }
  } else if (obj.type === 'angleMark' || obj.type === 'bisector') {
    ['a', 'v', 'b'].forEach((k, idx) => { if (!shiftRef(obj.refs?.[idx]) && obj[k]) { obj[k].x += dx; obj[k].y += dy; } });
  } else if (obj.type === 'perpBisector') {
    ['p1', 'p2'].forEach((k, idx) => { if (!shiftRef(obj.refs?.[idx]) && obj[k]) { obj[k].x += dx; obj[k].y += dy; } });
  } else if (['parallel', 'perpTo', 'perpFrom'].includes(obj.type)) {
    if (!shiftRef(obj.throughRef) && obj.through) { obj.through.x += dx; obj.through.y += dy; }
  } else if (obj.pts) {
    obj.pts.forEach((p, idx) => { if (!shiftRef(obj.refs?.[idx])) { p.x += dx; p.y += dy; } });
  }
}

function bindEvents() {
  window.addEventListener('resize', resizeCanvas);
  let draggedObj = null, dragLastWorld = null, didDragMove = false;
  let isPanning = false, lastTouchPos = null, pinchDist = null, tapStartPos = null, lastTapTime = 0;

  canvas.addEventListener('pointerdown', e => {
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    const rect = canvas.getBoundingClientRect(), sx = e.clientX - rect.left, sy = e.clientY - rect.top, world = screenToWorld(sx, sy);
    tapStartPos = { x: sx, y: sy }; lastTouchPos = { x: sx, y: sy }; didDragMove = false;
    if (state.tool === 'select') {
      const hit = hitTest(world);
      if (hit && isLayerEditable(hit.layerId)) {
        draggedObj = hit; state.selectedId = hit.id;
        dragLastWorld = state.snapGrid ? { x: Math.round(world.x / GRID_STEP) * GRID_STEP, y: Math.round(world.y / GRID_STEP) * GRID_STEP } : { x: world.x, y: world.y };
        return;
      }
      if (!hit) isPanning = true;
    }
  });

  canvas.addEventListener('pointermove', e => {
    const rect = canvas.getBoundingClientRect(), sx = e.clientX - rect.left, sy = e.clientY - rect.top, world = screenToWorld(sx, sy);
    state.hoverSnap = findSnap(world);
    state.cursorWorld = { x: state.hoverSnap.x, y: state.hoverSnap.y };
    document.getElementById('coordDisplay').textContent = `X: ${(state.cursorWorld.x / PX_PER_MM).toFixed(0)} Y: ${(-state.cursorWorld.y / PX_PER_MM).toFixed(0)}`;

    if (draggedObj && dragLastWorld) {
      let curr = draggedObj.type === 'point' ? findSnap(world) : (state.snapGrid ? { x: Math.round(world.x / GRID_STEP) * GRID_STEP, y: Math.round(world.y / GRID_STEP) * GRID_STEP } : world);
      const dx = curr.x - dragLastWorld.x, dy = curr.y - dragLastWorld.y;
      if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) { moveObjectBy(draggedObj, dx, dy); recomputeParametrics(); dragLastWorld = { x: curr.x, y: curr.y }; didDragMove = true; }
    } else if (isPanning && lastTouchPos) {
      state.camera.x += sx - lastTouchPos.x; state.camera.y += sy - lastTouchPos.y; lastTouchPos = { x: sx, y: sy };
    }
  });

  canvas.addEventListener('pointerup', e => {
    const rect = canvas.getBoundingClientRect(), sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    if (draggedObj) { if (didDragMove) saveHistory(); draggedObj = null; dragLastWorld = null; }
    isPanning = false;
    if (tapStartPos && Math.hypot(sx - tapStartPos.x, sy - tapStartPos.y) < 10) {
      const world = screenToWorld(sx, sy), now = Date.now();
      if (now - lastTapTime < 320) handleDoubleTap(world); else handleCanvasTap(world);
      lastTapTime = now;
    }
    tapStartPos = null;
  });

  canvas.addEventListener('wheel', e => { e.preventDefault(); applyZoom(e.deltaY < 0 ? 1.12 : 0.89, e.offsetX, e.offsetY); }, { passive: false });
  canvas.addEventListener('touchmove', e => {
    if (e.touches.length === 2) {
      e.preventDefault(); isPanning = false; draggedObj = null;
      const t1 = e.touches[0], t2 = e.touches[1], d = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      if (pinchDist) applyZoom(d / pinchDist, (t1.clientX + t2.clientX) / 2, (t1.clientY + t2.clientY) / 2);
      pinchDist = d;
    }
  }, { passive: false });
  canvas.addEventListener('touchend', () => { pinchDist = null; });

  document.getElementById('btnPolyDone').onclick = finishPolyline;
  document.getElementById('btnUndo').onclick = undo;
  document.getElementById('btnRotate').onclick = () => transformSelected('rotate');
  document.getElementById('btnMirror').onclick = () => transformSelected('mirror');
  document.getElementById('btnTogglePanel').onclick = () => document.getElementById('sideDrawer').classList.toggle('hidden');
  document.getElementById('btnCloseDrawer').onclick = () => document.getElementById('sideDrawer').classList.add('hidden');
  document.getElementById('btnMoreMenu').onclick = () => document.getElementById('moreDropdown').classList.toggle('hidden');
  document.getElementById('btnToggleStamp').onclick = () => { state.showStamp = !state.showStamp; document.getElementById('moreDropdown').classList.add('hidden'); };

  document.getElementById('btnSaveJson').onclick = () => {
    const blob = new Blob([JSON.stringify({ layers: state.layers, objects: state.objects, pointCounter: state.pointCounter }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'drawing-project.json'; a.click();
    document.getElementById('moreDropdown').classList.add('hidden');
  };
  document.getElementById('btnLoadJson').onclick = () => { document.getElementById('fileInput').click(); document.getElementById('moreDropdown').classList.add('hidden'); };
  document.getElementById('fileInput').onchange = e => {
    const file = e.target.files[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => { const p = JSON.parse(ev.target.result); if (p.objects) state.objects = p.objects; if (p.layers) state.layers = p.layers; if (p.pointCounter) state.pointCounter = p.pointCounter; renderLayers(); saveHistory(); };
    reader.readAsText(file);
  };
  document.getElementById('btnExportPng').onclick = () => { drawCanvas(true); const a = document.createElement('a'); a.href = canvas.toDataURL('image/png'); a.download = 'drawing-draft.png'; a.click(); document.getElementById('moreDropdown').classList.add('hidden'); };
  document.getElementById('btnClear').onclick = () => { state.objects = []; state.pointCounter = 0; state.areaChain = []; saveHistory(); document.getElementById('moreDropdown').classList.add('hidden'); };
  document.getElementById('btnAddLayer').onclick = () => { const id = 'layer_' + Date.now(); state.layers.push({ id, name: `Слой ${state.layers.length + 1}`, visible: true, locked: false }); state.activeLayerId = id; renderLayers(); };
  document.getElementById('btnResetArea').onclick = () => { state.areaChain = []; document.getElementById('areaReadout').textContent = 'Контур сброшен. Выберите отрезки заново.'; };
  document.getElementById('toggleGrid').onclick = e => { state.snapGrid = !state.snapGrid; e.target.classList.toggle('active', state.snapGrid); };
  document.getElementById('toggleSnap').onclick = e => { state.snapObject = !state.snapObject; e.target.classList.toggle('active', state.snapObject); };
  document.getElementById('toggleOrtho').onclick = e => { state.ortho = !state.ortho; e.target.classList.toggle('active', state.ortho); };
  document.getElementById('btnCloseModal').onclick = () => document.getElementById('textModal').classList.add('hidden');
  document.getElementById('btnModalConfirm').onclick = () => { const val = document.getElementById('modalInput').value; document.getElementById('textModal').classList.add('hidden'); if (modalCallback) modalCallback(val); };
}

function applyZoom(factor, cx, cy) {
  const newZoom = Math.max(0.25, Math.min(5, state.camera.zoom * factor));
  const ratio = newZoom / state.camera.zoom;
  state.camera.x = cx - (cx - state.camera.x) * ratio;
  state.camera.y = cy - (cy - state.camera.y) * ratio;
  state.camera.zoom = newZoom;
  document.getElementById('zoomDisplay').textContent = `${Math.round(newZoom * 100)}%`;
}

function resizeCanvas() { const ws = document.querySelector('.workspace'); canvas.width = ws.clientWidth; canvas.height = ws.clientHeight; }
init();

let activeTool = 'select', isPanning = false, spaceDown = false, shiftDown = false;
let panStart = { x: 0, y: 0 }, moveStart = null, pendingModalAction = null, constructPts = new Array();

const toolHints = {
  select: 'Перетащи точку — привязанные линии перестроятся! Двойной клик по точке или углу — изменить подпись',
  trim: 'Кликни по участку прямой или отрезка, чтобы усечь его до ближайших пересечений',
  point: 'Кликни в нужное место, чтобы поставить точку и задать ей имя',
  line: 'ЛКМ — начало отрезка, второй клик — конец',
  infline: 'Укажи 2 точки — через них пройдёт бесконечная прямая',
  poly: 'Кликай узлы ломаной • ПКМ, Enter или «✔ Готово» завершают полилинию',
  rect: 'ЛКМ — первый угол прямоугольника, второй клик — противоположный угол',
  circle: 'ЛКМ — центр окружности, второй клик — радиус',
  circle3: 'Укажи 3 точки на окружности',
  arc: 'Укажи 3 точки на дуге: начало, вершину изгиба и конец',
  parallel: '1-й и 2-й клик — опорная прямая, 3-й клик — точка параллельной прямой',
  perpTo: '1-й и 2-й клик — опорная прямая, 3-й клик — точка, через которую пройдёт перпендикуляр',
  perpFrom: '1-й клик — точка восставления перпендикуляра, 2-й — направление опорной прямой',
  perp: 'Укажи 2 точки отрезка — система построит срединный перпендикуляр',
  bisector: '1-й клик — вершина угла, 2-й и 3-й — точки на его сторонах',
  tangent: '1-й клик — по окружности, 2-й клик — точка касания или внешняя точка',
  biTangent: 'Кликни по 1-й окружности, затем по 2-й (тип касательной справа)',
  fixedAngle: '1-й клик — вершина угла, 2-й клик — направление первой стороны (градусы справа)',
  arrow: 'ЛКМ — начало выноски, второй клик — остриё стрелки',
  dim: 'Укажи две точки — инструмент измерит расстояние в миллиметрах',
  angle: '1-й клик — вершина угла, 2-й и 3-й — точки на сторонах (своя подпись справа)',
  eqMark: 'Укажи 2 точки концов отрезка, чтобы поставить штрихи равенства (число штрихов справа)',
  area: 'Кликай по отдельным отрезкам/сторонам между пересечениями, чтобы замкнуть контур',
  text: 'Кликни в любое место чертежа, чтобы разместить текст с символами и индексами',
  erase: 'Кликни по элементу, чтобы удалить его'
};

function selectTool(t) {
  activeTool = t; draftShape = null; constructPts = new Array();
  if (t !== 'area') areaSubSegments = new Array();
  document.querySelectorAll('.toolbar .tool').forEach(b => b.classList.toggle('active', b.dataset.tool === t));
  const hintEl = document.getElementById('tool-hint');
  if (hintEl) hintEl.textContent = Reflect.get(toolHints, t) || '';
  const angPanel = document.getElementById('angle-panel');
  if (angPanel) angPanel.style.display = new Array('angle', 'eqMark', 'fixedAngle', 'tangent', 'biTangent').includes(t) ? 'flex' : 'none';
  const finBtn = document.getElementById('finish-poly-btn');
  if (finBtn) finBtn.style.display = t === 'poly' ? 'inline-block' : 'none';
  render();
}

function insAngleSym(sym) {
  const inp = document.getElementById('ang-custom-text');
  const st = inp.selectionStart || inp.value.length;
  inp.value = inp.value.slice(0, st) + sym + inp.value.slice(st);
  angleCfg.customText = inp.value;
  angleCfg.mode = 'custom';
  document.getElementById('ang-mode').value = 'custom';
  inp.focus();
}

function finishPoly() {
  if (activeTool === 'poly' && draftShape && draftShape.pts.length > 1) {
    draftShape.pts.pop(); draftShape.refs.pts.pop(); saveHistory(); shapes.push(draftShape); draftShape = null; render();
  }
}
function resetAreaSelection() { areaSubSegments = new Array(); updateAreaMeasureBox(); render(); }
function insSym(sym) {
  const inp = document.getElementById('text-input'), st = inp.selectionStart || inp.value.length;
  inp.value = inp.value.slice(0, st) + sym + inp.value.slice(st); inp.focus(); inp.selectionStart = inp.selectionEnd = st + sym.length;
}
function trimAtPoint(wx, wy) {
  const idx = hitTest(wx, wy);
  if (idx === -1 || isLayerLocked(shapes.at(idx).layer)) return;
  const s = shapes.at(idx);
  if (s.type !== 'line' && s.type !== 'infline') return;
  const tSeg = { x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2 }, dx = s.x2 - s.x1, dy = s.y2 - s.y1, l2 = dx * dx + dy * dy || 1;
  const cT = Math.max(0, Math.min(1, ((wx - s.x1) * dx + (wy - s.y1) * dy) / l2)), ts = new Array(0, 1);
  shapes.forEach((o, oi) => {
    if (oi === idx || !isLayerVisible(o.layer)) return;
    getShapeSegments(o).forEach(sg => { const h = intersectSegs(tSeg, sg); if (h && h.t > 1e-4 && h.t < 1 - 1e-4) ts.push(h.t); });
    if (o.type === 'circle') intersectSegCircle(tSeg, o.x1, o.y1, Math.hypot(o.x2 - o.x1, o.y2 - o.y1)).forEach(h => { if (h.t > 1e-4 && h.t < 1 - 1e-4) ts.push(h.t); });
    else if (o.type === 'circle3' && o.pts.length === 3) { const c = circleFrom3Points(o.pts.at(0), o.pts.at(1), o.pts.at(2)); if (c) intersectSegCircle(tSeg, c.cx, c.cy, c.r).forEach(h => { if (h.t > 1e-4 && h.t < 1 - 1e-4) ts.push(h.t); }); }
  });
  ts.sort((a, b) => a - b); if (ts.length <= 2) return;
  let tL = 0, tR = 1;
  for (let i = 0; i < ts.length - 1; i++) if (cT >= ts.at(i) - 1e-4 && cT <= ts.at(i + 1) + 1e-4) { tL = ts.at(i); tR = ts.at(i + 1); break; }
  saveHistory(); shapes.splice(idx, 1);
  const ptAt = t => ({ x: s.x1 + t * dx, y: s.y1 + t * dy });
  if (tL > 1e-4) { const pA = ptAt(0), pB = ptAt(tL); shapes.push({ type: 'line', layer: s.layer, x1: pA.x, y1: pA.y, x2: pB.x, y2: pB.y, style: { ...s.style } }); }
  if (tR < 1 - 1e-4) { const pC = ptAt(tR), pD = ptAt(1); shapes.push({ type: 'line', layer: s.layer, x1: pC.x, y1: pC.y, x2: pD.x, y2: pD.y, style: { ...s.style } }); }
  render();
}

function getShapePoints(s) { return s.pts ? s.pts : s.x2 !== undefined ? new Array({ x: s.x1, y: s.y1 }, { x: s.x2, y: s.y2 }) : new Array({ x: s.x1, y: s.y1 }); }
function rotateSelected() {
  if (selectedIdx === -1 || isLayerLocked(shapes.at(selectedIdx).layer)) return;
  saveHistory(); const s = shapes.at(selectedIdx), pts = getShapePoints(s);
  const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length, cy = pts.reduce((a, p) => a + p.y, 0) / pts.length;
  const rot = (px, py) => ({ x: cx - (py - cy), y: cy + (px - cx) });
  if (s.pts) s.pts = s.pts.map(p => rot(p.x, p.y));
  else if (s.x2 !== undefined) { const p1 = rot(s.x1, s.y1), p2 = rot(s.x2, s.y2); s.x1 = p1.x; s.y1 = p1.y; s.x2 = p2.x; s.y2 = p2.y; }
  delete s.rightMark; delete s.refs; render();
}
function mirrorSelected() {
  if (selectedIdx === -1 || isLayerLocked(shapes.at(selectedIdx).layer)) return;
  saveHistory(); const s = shapes.at(selectedIdx), pts = getShapePoints(s);
  const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
  if (s.pts) s.pts.forEach(p => { p.x = 2 * cx - p.x; });
  else if (s.x2 !== undefined) { s.x1 = 2 * cx - s.x1; s.x2 = 2 * cx - s.x2; }
  delete s.rightMark; delete s.refs; render();
}
function hitTest(wx, wy) {
  const tol = (window.innerWidth <= 768 ? 16 : 10) / cam.zoom;
  const dSeg = (px, py, x1, y1, x2, y2) => {
    const l2 = (x2 - x1) ** 2 + (y2 - y1) ** 2;
    if (!l2) return Math.hypot(px - x1, py - y1);
    const t = Math.max(0, Math.min(1, ((px - x1) * (x2 - x1) + (py - y1) * (y2 - y1)) / l2));
    return Math.hypot(px - (x1 + t * (x2 - x1)), py - (y1 + t * (y2 - y1)));
  };
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes.at(i); if (!isLayerVisible(s.layer)) continue;
    if (s.type === 'point') { if (Math.hypot(wx - s.x1, wy - s.y1) < tol + 6) return i; }
    else if (s.type === 'eqMark') { if (Math.hypot(wx - (s.x1 + s.x2) / 2, wy - (s.y1 + s.y2) / 2) < tol + 8) return i; }
    else if (new Array('line', 'infline', 'arrow', 'dim').includes(s.type)) { if (dSeg(wx, wy, s.x1, s.y1, s.x2, s.y2) < tol) return i; }
    else if (s.type === 'rect') { if (wx >= Math.min(s.x1, s.x2) - tol && wx <= Math.max(s.x1, s.x2) + tol && wy >= Math.min(s.y1, s.y2) - tol && wy <= Math.max(s.y1, s.y2) + tol) return i; }
    else if (s.type === 'circle') { if (Math.abs(Math.hypot(wx - s.x1, wy - s.y1) - Math.hypot(s.x2 - s.x1, s.y2 - s.y1)) < tol) return i; }
    else if (s.type === 'circle3' && s.pts.length === 3) { const c = circleFrom3Points(s.pts.at(0), s.pts.at(1), s.pts.at(2)); if (c && Math.abs(Math.hypot(wx - c.cx, wy - c.cy) - c.r) < tol) return i; }
    else if (s.pts) { for (let k = 0; k < s.pts.length - 1; k++) if (dSeg(wx, wy, s.pts.at(k).x, s.pts.at(k).y, s.pts.at(k + 1).x, s.pts.at(k + 1).y) < tol) return i; }
    else if (s.type === 'text') { if (wx >= s.x1 - 5 && wx <= s.x1 + s.text.length * s.style.fontSize * 0.6 + 5 && wy >= s.y1 - 5 && wy <= s.y1 + s.style.fontSize + 5) return i; }
  }
  return -1;
}

const INF_2 = new Array('infline', 'perp', 'perpFrom', 'fixedAngle');
const INF_3 = new Array('parallel', 'perpTo', 'bisector');
const SHP_3 = new Array('arc', 'circle3', 'angle');

canvas.addEventListener('dblclick', e => {
  const r = canvas.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top, w = screenToWorld(sx, sy), idx = hitTest(w.x, w.y);
  if (idx === -1 || isLayerLocked(shapes.at(idx).layer)) return;
  if (shapes.at(idx).type === 'point') {
    openInputModal(sx, sy, shapes.at(idx).label || '', 'Переименовать точку', val => { saveHistory(); shapes.at(idx).label = val; render(); });
  } else if (shapes.at(idx).type === 'angle') {
    const cfg = shapes.at(idx).angleCfg || { arcs: '1', mode: 'deg', greek: 'α', customText: '' };
    openInputModal(sx, sy, cfg.customText || '', 'Подпись угла (напр. 90°-α, α+β; пусто — градусы)', val => {
      saveHistory();
      if (val) { cfg.customText = val; cfg.mode = 'custom'; } else cfg.mode = 'deg';
      shapes.at(idx).angleCfg = cfg; render();
    });
  }
});
canvas.addEventListener('contextmenu', e => { e.preventDefault(); finishPoly(); });
canvas.addEventListener('mousedown', e => {
  const r = canvas.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
  if (e.button === 1 || spaceDown) { isPanning = true; panStart = { x: e.clientX - cam.x, y: e.clientY - cam.y }; return; }
  if (e.button !== 0) return;
  if (activeTool === 'select') {
    const w = screenToWorld(sx, sy); selectedIdx = hitTest(w.x, w.y);
    if (selectedIdx !== -1 && !isLayerLocked(shapes.at(selectedIdx).layer)) { saveHistory(); moveStart = { x: w.x, y: w.y }; }
    render(); return;
  }
  if (isLayerLocked(activeLayerId)) { alert('Активный слой заблокирован 🔒'); return; }
  const pt = getSnappedPoint(sx, sy);
  if (activeTool === 'trim') { const w = screenToWorld(sx, sy); trimAtPoint(w.x, w.y); return; }
  if (activeTool === 'erase') {
    const w = screenToWorld(sx, sy), idx = hitTest(w.x, w.y);
    if (idx !== -1 && !isLayerLocked(shapes.at(idx).layer)) { saveHistory(); shapes.splice(idx, 1); render(); }
    return;
  }
  if (activeTool === 'area') {
    const w = screenToWorld(sx, sy), sub = extractSubSegmentAt(w.x, w.y);
    if (sub) {
      const ei = areaSubSegments.findIndex(s => Math.hypot(s.x1 - sub.x1, s.y1 - sub.y1) < 1 && Math.hypot(s.x2 - sub.x2, s.y2 - sub.y2) < 1);
      if (ei !== -1) areaSubSegments.splice(ei, 1); else areaSubSegments.push(sub);
      updateAreaMeasureBox(); render();
    }
    return;
  }
  if (activeTool === 'point') {
    openInputModal(sx, sy, getNextPointName(shapes), 'Имя новой точки', val => {
      saveHistory();
      shapes.push({ type: 'point', id: 'pt_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), label: val, layer: activeLayerId, x1: pt.x, y1: pt.y, style: { ...curStyle } });
      render();
    });
    return;
  }
  if (activeTool === 'text') {
    openInputModal(sx, sy, '', 'Надпись', val => {
      if (val) { saveHistory(); shapes.push({ type: 'text', layer: activeLayerId, x1: pt.x, y1: pt.y, text: val, style: { ...curStyle } }); render(); }
    });
    return;
  }
  if (activeTool === 'tangent') {
    if (!constructPts.length) { const w = screenToWorld(sx, sy), c = findCircleNear(w.x, w.y); if (c) constructPts.push(c); }
    else { const b = buildTangentLine(constructPts.at(0), pt, { ...curStyle }, angleCfg.dir); if (b) { saveHistory(); b.layer = activeLayerId; shapes.push(b); } constructPts = new Array(); draftShape = null; }
    render(); return;
  }
  if (activeTool === 'biTangent') {
    const w = screenToWorld(sx, sy), c = findCircleNear(w.x, w.y); if (!c) return;
    constructPts.push(c);
    if (constructPts.length === 2) { const b = buildBiTangentLine(constructPts.at(0), constructPts.at(1), { ...curStyle }, angleCfg.dir); if (b) { saveHistory(); b.layer = activeLayerId; shapes.push(b); } constructPts = new Array(); }
    render(); return;
  }
  if (INF_2.includes(activeTool) || INF_3.includes(activeTool)) {
    const need = INF_2.includes(activeTool) ? 2 : 3; constructPts.push(pt);
    if (constructPts.length < need) draftShape = { type: 'line', layer: activeLayerId, x1: constructPts.at(0).x, y1: constructPts.at(0).y, x2: pt.x, y2: pt.y, style: { ...curStyle, dash: 'dashed' } };
    else {
      const b = buildConstructedLine(activeTool, constructPts, { ...curStyle }, { ...angleCfg });
      if (b) { saveHistory(); b.layer = activeLayerId; b.constructTool = activeTool; b.constructCfg = { ...angleCfg }; b.rawConstructPts = constructPts.map(p => ({ x: p.x, y: p.y })); b.refs = { cPts: constructPts.map(p => p.ptId || null) }; shapes.push(b); }
      constructPts = new Array(); draftShape = null;
    }
    render(); return;
  }
  if (activeTool === 'poly') {
    if (!draftShape) draftShape = { type: 'poly', layer: activeLayerId, pts: new Array({ x: pt.x, y: pt.y }, { x: pt.x, y: pt.y }), refs: { pts: new Array(pt.ptId || null, null) }, style: { ...curStyle } };
    else { const l = draftShape.pts.length - 1; draftShape.pts.splice(l, 1, { x: pt.x, y: pt.y }); draftShape.refs.pts.splice(l, 1, pt.ptId || null); draftShape.pts.push({ x: pt.x, y: pt.y }); draftShape.refs.pts.push(null); }
    render(); return;
  }
  if (SHP_3.includes(activeTool)) {
    const ex = activeTool === 'angle' ? { angleCfg: { ...angleCfg } } : {};
    if (!draftShape) draftShape = { type: activeTool, layer: activeLayerId, pts: new Array({ x: pt.x, y: pt.y }, { x: pt.x, y: pt.y }), refs: { pts: new Array(pt.ptId || null, null) }, style: { ...curStyle }, ...ex };
    else if (draftShape.pts.length === 2) { draftShape.pts.splice(1, 1, { x: pt.x, y: pt.y }); draftShape.refs.pts.splice(1, 1, pt.ptId || null); draftShape.pts.push({ x: pt.x, y: pt.y }); draftShape.refs.pts.push(null); }
    else { draftShape.pts.splice(2, 1, { x: pt.x, y: pt.y }); draftShape.refs.pts.splice(2, 1, pt.ptId || null); saveHistory(); shapes.push(draftShape); draftShape = null; }
    render(); return;
  }
  if (!draftShape) {
    const exMark = activeTool === 'eqMark' ? { markStyle: angleCfg.arcs } : {};
    draftShape = { type: activeTool, layer: activeLayerId, x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y, refs: { p1: pt.ptId || null, p2: null }, style: { ...curStyle }, ...exMark };
  } else {
    const ep = getSnappedPoint(sx, sy, { x: draftShape.x1, y: draftShape.y1 });
    draftShape.x2 = ep.x; draftShape.y2 = ep.y; draftShape.refs.p2 = ep.ptId || null;
    saveHistory(); shapes.push(draftShape); draftShape = null;
  }
  render();
});
canvas.addEventListener('mousemove', e => {
  const r = canvas.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
  if (isPanning) { cam.x = e.clientX - panStart.x; cam.y = e.clientY - panStart.y; render(); return; }
  const anc = (activeTool !== 'tangent' && activeTool !== 'biTangent' && constructPts.length) ? constructPts.at(-1) : draftShape && (draftShape.x1 !== undefined ? { x: draftShape.x1, y: draftShape.y1 } : draftShape.pts.at(-2));
  const pt = getSnappedPoint(sx, sy, anc);
  document.getElementById('coords-readout').textContent = `X: ${Math.round((pt.x / GRID_STEP) * 10)} мм | Y: ${Math.round((-pt.y / GRID_STEP) * 10)} мм | Масштаб: ${Math.round(cam.zoom * 100)}%`;
  if (activeTool === 'select' && moveStart && selectedIdx !== -1) {
    const w = screenToWorld(sx, sy), tp = shapes.at(selectedIdx).type === 'point' ? (opts.snapGrid ? { x: Math.round(w.x / GRID_STEP) * GRID_STEP, y: Math.round(w.y / GRID_STEP) * GRID_STEP } : w) : pt;
    const dx = tp.x - moveStart.x, dy = tp.y - moveStart.y, s = shapes.at(selectedIdx);
    if (s.pts) s.pts.forEach(p => { p.x += dx; p.y += dy; });
    else { s.x1 += dx; s.y1 += dy; if (s.x2 !== undefined) { s.x2 += dx; s.y2 += dy; } }
    if (s.auxPts) s.auxPts.forEach(p => { p.x += dx; p.y += dy; });
    if (s.rightMark) { s.rightMark.vx += dx; s.rightMark.vy += dy; }
    moveStart = tp; render(); return;
  }
  if (activeTool === 'tangent' && constructPts.length === 1) { draftShape = buildTangentLine(constructPts.at(0), pt, { ...curStyle }, angleCfg.dir); if (draftShape) draftShape.layer = activeLayerId; render(); return; }
  if (constructPts.length > 0 && activeTool !== 'biTangent') {
    const need = INF_2.includes(activeTool) ? 2 : 3;
    if (constructPts.length === need - 1) { draftShape = buildConstructedLine(activeTool, constructPts.concat(new Array(pt)), { ...curStyle }, { ...angleCfg }); if (draftShape) draftShape.layer = activeLayerId; }
    else if (draftShape) { draftShape.x2 = pt.x; draftShape.y2 = pt.y; }
    render(); return;
  }
  if (draftShape) { if (draftShape.type === 'poly' || SHP_3.includes(draftShape.type)) draftShape.pts.splice(-1, 1, { x: pt.x, y: pt.y }); else { draftShape.x2 = pt.x; draftShape.y2 = pt.y; } }
  render();
});

window.addEventListener('mouseup', () => { isPanning = false; moveStart = null; });
canvas.addEventListener('wheel', e => {
  e.preventDefault(); const r = canvas.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top, b = screenToWorld(sx, sy);
  cam.zoom = Math.max(0.25, Math.min(5.0, cam.zoom * (e.deltaY < 0 ? 1.12 : 0.89)));
  const a = screenToWorld(sx, sy); cam.x += (a.x - b.x) * cam.zoom; cam.y += (a.y - b.y) * cam.zoom; render();
}, { passive: false });

function openInputModal(sx, sy, def, title, cb) {
  pendingModalAction = cb; const m = document.getElementById('text-modal'), i = document.getElementById('text-input');
  document.getElementById('modal-title').textContent = title;
  m.style.left = Math.max(10, Math.min(canvas.width - 335, sx)) + 'px'; m.style.top = Math.max(10, Math.min(canvas.height - 155, sy)) + 'px';
  m.style.display = 'flex'; i.value = def; setTimeout(() => { i.focus(); i.select(); }, 10);
}
function confirmText() {
  const m = document.getElementById('text-modal'), v = document.getElementById('text-input').value.trim(); m.style.display = 'none';
  if (pendingModalAction) { const fn = pendingModalAction; pendingModalAction = null; fn(v); }
}
document.getElementById('text-input').addEventListener('keydown', e => { if (e.key === 'Enter') confirmText(); if (e.key === 'Escape') { document.getElementById('text-modal').style.display = 'none'; pendingModalAction = null; } });
window.addEventListener('keydown', e => {
  if (document.activeElement.tagName === 'INPUT') return;
  if (e.code === 'Space') spaceDown = true; if (e.key === 'Shift') shiftDown = true;
  if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') { e.preventDefault(); undo(); }
  if ((e.key === 'Delete' || e.key === 'Backspace') && selectedIdx !== -1 && !isLayerLocked(shapes.at(selectedIdx).layer)) { saveHistory(); shapes.splice(selectedIdx, 1); selectedIdx = -1; render(); }
  if (e.key === 'Escape') { draftShape = null; constructPts = new Array(); selectedIdx = -1; areaSubSegments = new Array(); render(); }
  if (e.key === 'Enter' && activeTool === 'poly') finishPoly();
});
window.addEventListener('keyup', e => { if (e.code === 'Space') spaceDown = false; if (e.key === 'Shift') shiftDown = false; });

function saveJSON() { const b = new Blob(new Array(JSON.stringify({ layers, shapes }, null, 2)), { type: 'application/json' }), a = document.createElement('a'); a.download = 'drawing-project.json'; a.href = URL.createObjectURL(b); a.click(); }
function loadJSON(e) { const f = e.target.files.item(0); if (!f) return; const rd = new FileReader(); rd.onload = ev => { try { saveHistory(); const d = JSON.parse(ev.target.result); if (Array.isArray(d)) shapes = d; else { layers = d.layers || layers; shapes = d.shapes || new Array(); } selectedIdx = -1; renderLayersUI(); render(); } catch (err) { alert('Ошибка чтения файла'); } }; rd.readAsText(f); }
function exportPNG() { selectedIdx = -1; snapIndicator = null; render(); const a = document.createElement('a'); a.download = 'drawing-draft.png'; a.href = canvas.toDataURL('image/png'); a.click(); }

let lastTouchDist = 0, lastTouchMid = null, isTwoFinger = false;
function simMouse(t, x, y) { canvas.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 })); }
canvas.addEventListener('touchstart', e => {
  e.preventDefault();
  if (e.touches.length === 1) { isTwoFinger = false; const t = e.touches.item(0); simMouse('mousemove', t.clientX, t.clientY); simMouse('mousedown', t.clientX, t.clientY); }
  else if (e.touches.length === 2) { isTwoFinger = true; const t1 = e.touches.item(0), t2 = e.touches.item(1); lastTouchDist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY); lastTouchMid = { x: (t1.clientX + t2.clientX) / 2, y: (t1.clientY + t2.clientY) / 2 }; }
}, { passive: false });
canvas.addEventListener('touchmove', e => {
  e.preventDefault();
  if (e.touches.length === 1 && !isTwoFinger) { const t = e.touches.item(0); simMouse('mousemove', t.clientX, t.clientY); }
  else if (e.touches.length === 2) {
    const t1 = e.touches.item(0), t2 = e.touches.item(1), d = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY), m = { x: (t1.clientX + t2.clientX) / 2, y: (t1.clientY + t2.clientY) / 2 };
    if (lastTouchMid && lastTouchDist > 0) {
      cam.x += m.x - lastTouchMid.x; cam.y += m.y - lastTouchMid.y;
      const r = canvas.getBoundingClientRect(), sx = m.x - r.left, sy = m.y - r.top, b = screenToWorld(sx, sy);
      cam.zoom = Math.max(0.25, Math.min(5.0, cam.zoom * (d / lastTouchDist)));
      const a = screenToWorld(sx, sy); cam.x += (a.x - b.x) * cam.zoom; cam.y += (a.y - b.y) * cam.zoom; render();
    }
    lastTouchDist = d; lastTouchMid = m;
  }
}, { passive: false });
canvas.addEventListener('touchend', e => {
  e.preventDefault();
  if (!isTwoFinger && e.changedTouches.length === 1) { const t = e.changedTouches.item(0); simMouse('mouseup', t.clientX, t.clientY); }
  if (e.touches.length === 0) { isTwoFinger = false; lastTouchDist = 0; lastTouchMid = null; }
}, { passive: false });

renderLayersUI();
resizeCanvas();

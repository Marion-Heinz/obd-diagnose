// Sell Notizen – Renderer
import { getStroke } from './vendor/perfect-freehand.mjs';
import * as pdfjsLib from './vendor/pdf.min.mjs';
pdfjsLib.GlobalWorkerOptions.workerSrc = './vendor/pdf.worker.min.mjs';

const PDFOPTS = { cMapUrl: './vendor/cmaps/', cMapPacked: true, standardFontDataUrl: './vendor/standard_fonts/' };
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const r1 = (v) => Math.round(v * 10) / 10;
const DPR = () => window.devicePixelRatio || 1;
const PAGE_W = 794, PAGE_H = 1123; // A4 bei 96 dpi

// ---------- Werkzeuge ----------
const PENS = {
  pen:      { name: 'Fineliner', thinning: 0.12, smoothing: 0.62, streamline: 0.42, sizes: [1.4, 2.2, 3.4] },
  fountain: { name: 'Füller',    thinning: 0.62, smoothing: 0.6,  streamline: 0.5,  sizes: [2.4, 3.8, 6] },
  highlighter: { name: 'Textmarker', sizes: [12, 18, 26] },
  eraser:   { sizes: [8, 16, 30] },
  text:     { sizes: [12, 16, 22] }
};
const INK = ['#1d1d1f', '#1f5fa8', '#b3261e', '#1e7d3a', '#7b3fa0', '#e08a00', '#ffffff'];
const HL = ['#ffe94d', '#8ef08a', '#7fd3ff', '#ff9ccf', '#ffb35c'];
const SUBJECT_COLORS = ['#1f5fa8', '#b3261e', '#1e7d3a', '#7b3fa0', '#e08a00', '#2b8a8a', '#6b6b6b'];

const st = {
  tool: 'pen',
  color: { pen: INK[0], fountain: INK[1], highlighter: HL[0], text: INK[0] },
  size: { pen: 1, fountain: 1, highlighter: 1, eraser: 1, text: 1 },
  zoom: 1,
  finger: false
};

// ---------- Daten ----------
let lib = { subjects: [], notes: [] };
let curSubject = 'all';
let cur = null; // { note, history, future, pdf:{}, blobs:{}, dirty }
const strokeCache = new WeakMap();

async function loadLib() {
  lib = (await sell.readJSON('library.json')) || { subjects: [], notes: [] };
  lib.subjects ||= []; lib.notes ||= [];
}
const saveLib = () => sell.writeJSON('library.json', lib);
const notePath = (id, f = 'note.json') => `Notizen/${id}/${f}`;
const assetPath = (id, f) => `Notizen/${id}/assets/${f}`;

// ---------- Dialoge ----------
function ask(text, def = '', withInput = true) {
  return new Promise((res) => {
    $('#mtext').textContent = text;
    const inp = $('#minput');
    inp.classList.toggle('hidden', !withInput);
    inp.value = def;
    $('#modal').classList.remove('hidden');
    if (withInput) setTimeout(() => { inp.focus(); inp.select(); }, 0);
    const done = (v) => { $('#modal').classList.add('hidden'); $('#mok').onclick = $('#mcancel').onclick = inp.onkeydown = null; res(v); };
    $('#mok').onclick = () => done(withInput ? inp.value.trim() : true);
    $('#mcancel').onclick = () => done(withInput ? null : false);
    inp.onkeydown = (e) => { if (e.key === 'Enter') done(inp.value.trim()); if (e.key === 'Escape') done(null); };
  });
}
const confirmBox = (t) => ask(t, '', false);
function ctxMenu(x, y, items) {
  const m = $('#ctx'); m.innerHTML = '';
  for (const it of items) {
    if (it === '-') { m.appendChild(document.createElement('hr')); continue; }
    const b = document.createElement('button'); b.textContent = it.label;
    if (it.danger) b.className = 'danger';
    b.onclick = () => { m.classList.add('hidden'); it.fn(); };
    m.appendChild(b);
  }
  m.classList.remove('hidden');
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
  m.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
}
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#ctx')) $('#ctx').classList.add('hidden'); }, true);
let statusT;
function status(t) { const s = $('#status'); s.textContent = t; clearTimeout(statusT); statusT = setTimeout(() => (s.textContent = ''), 2500); }

// =====================================================================
// Bibliothek
// =====================================================================
function subjectById(id) { return lib.subjects.find((s) => s.id === id); }
function renderSubjects() {
  const ul = $('#subjects'); ul.innerHTML = '';
  const entries = [{ id: 'all', name: 'Alle Notizen', color: '#999' }, ...lib.subjects, { id: 'none', name: 'Ohne Fach', color: '#ccc' }];
  for (const s of entries) {
    const li = document.createElement('li');
    li.className = curSubject === s.id ? 'active' : '';
    const n = s.id === 'all' ? lib.notes.length : lib.notes.filter((x) => (s.id === 'none' ? !subjectById(x.subject) : x.subject === s.id)).length;
    li.innerHTML = `<span class="dot" style="background:${s.color}"></span><span class="nm"></span><span class="cnt">${n}</span>`;
    li.querySelector('.nm').textContent = s.name;
    li.onclick = () => { curSubject = s.id; renderSubjects(); renderGrid(); };
    if (s.id !== 'all' && s.id !== 'none') {
      li.oncontextmenu = (e) => { e.preventDefault(); ctxMenu(e.clientX, e.clientY, [
        { label: 'Umbenennen …', fn: async () => { const v = await ask('Neuer Name des Fachs:', s.name); if (v) { s.name = v; await saveLib(); renderSubjects(); renderGrid(); } } },
        { label: 'Farbe wechseln', fn: async () => { s.color = SUBJECT_COLORS[(SUBJECT_COLORS.indexOf(s.color) + 1) % SUBJECT_COLORS.length]; await saveLib(); renderSubjects(); renderGrid(); } },
        '-',
        { label: 'Fach löschen (Notizen bleiben erhalten)', danger: true, fn: async () => {
          if (!(await confirmBox(`Fach „${s.name}“ löschen? Die Notizen werden nach „Ohne Fach“ verschoben.`))) return;
          lib.subjects = lib.subjects.filter((x) => x !== s);
          lib.notes.forEach((x) => { if (x.subject === s.id) x.subject = null; });
          if (curSubject === s.id) curSubject = 'all';
          await saveLib(); renderSubjects(); renderGrid();
        } }
      ]); };
    }
    if (s.id !== 'all') {
      li.ondragover = (e) => { e.preventDefault(); li.classList.add('drop'); };
      li.ondragleave = () => li.classList.remove('drop');
      li.ondrop = async (e) => {
        e.preventDefault(); li.classList.remove('drop');
        const n = lib.notes.find((x) => x.id === e.dataTransfer.getData('text/note'));
        if (n) { n.subject = s.id === 'none' ? null : s.id; await saveLib(); renderSubjects(); renderGrid(); }
      };
    }
    ul.appendChild(li);
  }
}
function fmtDate(t) { return new Date(t).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }); }
function renderGrid() {
  const q = $('#search').value.trim().toLowerCase();
  const sort = $('#sort').value;
  let list = lib.notes.filter((n) => curSubject === 'all' || (curSubject === 'none' ? !subjectById(n.subject) : n.subject === curSubject));
  if (q) list = list.filter((n) => (n.title + ' ' + (n.x || '')).toLowerCase().includes(q));
  list.sort((a, b) => (sort === 'title' ? a.title.localeCompare(b.title, 'de') : (b[sort] || 0) - (a[sort] || 0)));
  const sub = subjectById(curSubject);
  $('#libTitle').textContent = curSubject === 'all' ? 'Alle Notizen' : curSubject === 'none' ? 'Ohne Fach' : sub?.name || '';
  const g = $('#grid'); g.innerHTML = '';
  $('#empty').classList.toggle('hidden', list.length > 0);
  for (const n of list) {
    const c = document.createElement('div'); c.className = 'card'; c.draggable = true;
    const s = subjectById(n.subject);
    c.innerHTML = `<div class="thumb">${n.thumb ? `<img src="${n.thumb}">` : '✎'}</div><div class="t"></div><div class="m">${s ? `<span class="dot" style="background:${s.color}"></span>` : ''}<span>${fmtDate(n.modified)}</span>${n.audio ? '<span>· ♫</span>' : ''}</div>`;
    c.querySelector('.t').textContent = n.title;
    c.onclick = () => openNote(n.id);
    c.ondragstart = (e) => e.dataTransfer.setData('text/note', n.id);
    c.oncontextmenu = (e) => { e.preventDefault(); ctxMenu(e.clientX, e.clientY, [
      { label: 'Öffnen', fn: () => openNote(n.id) },
      { label: 'Umbenennen …', fn: async () => { const v = await ask('Neuer Titel:', n.title); if (v) { n.title = v; const d = await sell.readJSON(notePath(n.id)); if (d) { d.title = v; await sell.writeJSON(notePath(n.id), d); } await saveLib(); renderGrid(); } } },
      ...lib.subjects.filter((x) => x.id !== n.subject).map((x) => ({ label: `Verschieben nach „${x.name}“`, fn: async () => { n.subject = x.id; await saveLib(); renderSubjects(); renderGrid(); } })),
      '-',
      { label: 'In den Papierkorb', danger: true, fn: async () => {
        if (!(await confirmBox(`„${n.title}“ in den Papierkorb verschieben? (Ordner „Papierkorb“ im Ablageordner – wiederherstellbar)`))) return;
        await sell.trashNote(n.id); lib.notes = lib.notes.filter((x) => x !== n); await saveLib(); renderSubjects(); renderGrid();
      } }
    ]); };
    g.appendChild(c);
  }
}
async function showLibrary() {
  if (cur) await closeNote();
  $('#editor').classList.add('hidden'); $('#library').classList.remove('hidden');
  renderSubjects(); renderGrid();
}

function newNoteData(title, subject) {
  const t = Date.now();
  return { id: uid(), title, subject, created: t, modified: t, paper: 'lined', pcolor: '#ffffff', pages: [blankPage()], audio: [] };
}
function blankPage(w = PAGE_W, h = PAGE_H) { return { id: uid(), w, h, s: [], tx: [], im: [] }; }
function libEntry(note) {
  let e = lib.notes.find((x) => x.id === note.id);
  if (!e) { e = { id: note.id }; lib.notes.push(e); }
  Object.assign(e, { title: note.title, subject: note.subject ?? null, created: note.created, modified: note.modified, audio: note.audio.length > 0,
    x: note.pages.flatMap((p) => p.tx.map((t) => t.text)).join(' ').slice(0, 6000) + ' ' + (note.srcName || '') });
  return e;
}
async function createNote() {
  const subj = subjectById(curSubject) ? curSubject : null;
  const n = newNoteData('Notiz vom ' + new Date().toLocaleDateString('de-DE'), subj);
  await sell.writeJSON(notePath(n.id), n); libEntry(n); await saveLib();
  openNote(n.id);
}
async function pdfPagesFromBytes(noteId, bytes) {
  const f = 'doc-' + uid() + '.pdf';
  await sell.writeBin(assetPath(noteId, f), bytes);
  const doc = await pdfjsLib.getDocument({ data: bytes.slice(), ...PDFOPTS }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const vp = (await doc.getPage(i)).getViewport({ scale: 1 });
    const w = PAGE_W, h = Math.round((vp.height / vp.width) * PAGE_W);
    pages.push({ ...blankPage(w, h), bg: { f, n: i } });
  }
  doc.destroy();
  return pages;
}
async function importPdf() {
  const r = await sell.openFile({ title: 'PDF importieren', filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (!r) return;
  if (cur) await closeNote();
  const subj = subjectById(curSubject) ? curSubject : null;
  const n = newNoteData(r.name.replace(/\.pdf$/i, ''), subj);
  n.paper = 'blank'; n.srcName = r.name;
  try { n.pages = await pdfPagesFromBytes(n.id, r.data); }
  catch (e) { await confirmBox('Die PDF-Datei konnte nicht gelesen werden: ' + e.message); return; }
  await sell.writeJSON(notePath(n.id), n); libEntry(n); await saveLib();
  openNote(n.id);
}

// =====================================================================
// Editor
// =====================================================================
async function openNote(id) {
  const note = await sell.readJSON(notePath(id));
  if (!note) { await confirmBox('Notiz nicht gefunden.'); return; }
  note.audio ||= [];
  cur = { note, history: [], future: [], pdf: {}, blobs: {}, dirty: false, sel: null };
  $('#library').classList.add('hidden'); $('#editor').classList.remove('hidden');
  $('#noteTitle').value = note.title;
  st.zoom = Math.min(1.25, Math.max(0.6, ($('#scroller').clientWidth - 90) / PAGE_W));
  $('#scroller').scrollTop = 0;
  buildPages();
  updatePaperButtons(); renderAudioPanel();
}
async function closeNote() {
  if (!cur) return;
  if (rec) await stopRecording();
  stopPlayback();
  clearSel();
  await flushSave(true);
  for (const u of Object.values(cur.blobs)) URL.revokeObjectURL(u);
  for (const p of Object.values(cur.pdf)) { try { (await p).destroy?.(); } catch {} }
  cur = null;
  $('#pages').innerHTML = '';
  $$('.panel').forEach((p) => p.classList.add('hidden'));
}

// ---------- Speichern ----------
let saveT = null;
function markDirty() {
  if (!cur) return;
  cur.dirty = true; cur.note.modified = Date.now();
  clearTimeout(saveT); saveT = setTimeout(() => flushSave(false), 800);
}
async function flushSave(withThumb) {
  clearTimeout(saveT);
  if (!cur) return;
  const note = cur.note;
  if (cur.dirty) {
    await sell.writeJSON(notePath(note.id), note);
    cur.dirty = false; status('Gespeichert');
  }
  const e = libEntry(note);
  if (withThumb || !e.thumb) {
    try { const c = await renderPageToCanvas(note.pages[0], 220 / note.pages[0].w); e.thumb = c.toDataURL('image/jpeg', 0.8); } catch {}
  }
  await saveLib();
}

// ---------- Verlauf ----------
function snapshot(pi) {
  cur.history.push(pi < 0 ? { pi, d: JSON.stringify(cur.note.pages) } : { pi, d: JSON.stringify(cur.note.pages[pi]) });
  if (cur.history.length > 80) cur.history.shift();
  cur.future = [];
}
function restore(from, to) {
  const h = from.pop(); if (!h) return;
  if (h.pi < 0) { to.push({ pi: -1, d: JSON.stringify(cur.note.pages) }); cur.note.pages = JSON.parse(h.d); buildPages(true); }
  else { to.push({ pi: h.pi, d: JSON.stringify(cur.note.pages[h.pi]) }); cur.note.pages[h.pi] = JSON.parse(h.d); refreshPage(h.pi); }
  clearSel(); markDirty();
}
const undo = () => cur && restore(cur.history, cur.future);
const redo = () => cur && restore(cur.future, cur.history);

// ---------- Seiten aufbauen ----------
let observer = null;
function buildPages(keepScroll) {
  const sc = $('#scroller');
  const ratio = keepScroll ? sc.scrollTop / Math.max(1, sc.scrollHeight) : 0;
  const box = $('#pages'); box.innerHTML = '';
  observer?.disconnect();
  observer = new IntersectionObserver((ents) => { for (const e of ents) if (e.isIntersecting) renderPage(+e.target.dataset.pi); }, { root: sc, rootMargin: '600px 0px' });
  cur.note.pages.forEach((p, i) => box.appendChild(makePageEl(p, i)));
  $('#zoomLabel').textContent = Math.round(st.zoom * 100) + ' %';
  if (keepScroll) sc.scrollTop = ratio * sc.scrollHeight;
}
function makePageEl(p, i) {
  const z = st.zoom, dpr = DPR();
  const wrap = document.createElement('div'); wrap.className = 'pagewrap'; wrap.dataset.pi = i;
  wrap.style.width = p.w * z + 'px'; wrap.style.height = p.h * z + 'px';
  const pg = document.createElement('div'); pg.className = 'page';
  pg.style.width = p.w + 'px'; pg.style.height = p.h + 'px'; pg.style.transform = `scale(${z})`;
  for (const cls of ['bg', 'ink', 'live']) {
    const c = document.createElement('canvas'); c.className = cls;
    c.width = Math.round(p.w * z * dpr); c.height = Math.round(p.h * z * dpr);
    c.style.width = p.w + 'px'; c.style.height = p.h + 'px';
    pg.appendChild(c);
  }
  const ov = document.createElement('div'); ov.className = 'overlay'; pg.appendChild(ov);
  wrap.appendChild(pg);
  const num = document.createElement('div'); num.className = 'pagenum'; num.textContent = i + 1; wrap.appendChild(num);
  const pm = document.createElement('button'); pm.className = 'pagemenu'; pm.textContent = '⋯'; pm.title = 'Seite';
  pm.onclick = (e) => pageMenu(e, i); wrap.appendChild(pm);
  attachPointer(wrap, i);
  observer.observe(wrap);
  return wrap;
}
function pageEl(i) { return $(`.pagewrap[data-pi="${i}"]`); }
function ctxOf(i, cls) {
  const w = pageEl(i); if (!w) return null;
  const c = w.querySelector('canvas.' + cls), ctx = c.getContext('2d');
  const k = st.zoom * DPR();
  ctx.setTransform(k, 0, 0, k, 0, 0);
  return ctx;
}
function renderPage(i) {
  const w = pageEl(i); if (!w || w.dataset.rendered) return;
  w.dataset.rendered = '1';
  renderBg(i); renderInk(i); renderOverlay(i);
}
function refreshPage(i) { renderBg(i); renderInk(i); renderOverlay(i); }

function paperColor() { return cur.note.pcolor || '#ffffff'; }
function isDark(c) { const n = parseInt(c.slice(1), 16); return ((n >> 16) & 255) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11 < 110; }
function drawPaper(ctx, p, paper, color) {
  ctx.fillStyle = color; ctx.fillRect(0, 0, p.w, p.h);
  const lc = isDark(color) ? 'rgba(255,255,255,0.16)' : 'rgba(80,130,190,0.28)';
  ctx.strokeStyle = lc; ctx.fillStyle = lc; ctx.lineWidth = 0.8;
  if (paper === 'lined') {
    ctx.beginPath(); for (let y = 110; y < p.h - 30; y += 32) { ctx.moveTo(0, y); ctx.lineTo(p.w, y); } ctx.stroke();
    ctx.strokeStyle = isDark(color) ? 'rgba(255,120,120,.3)' : 'rgba(210,80,80,.35)';
    ctx.beginPath(); ctx.moveTo(84, 0); ctx.lineTo(84, p.h); ctx.stroke();
  } else if (paper === 'grid') {
    ctx.beginPath();
    for (let y = 22; y < p.h; y += 22) { ctx.moveTo(0, y); ctx.lineTo(p.w, y); }
    for (let x = 22; x < p.w; x += 22) { ctx.moveTo(x, 0); ctx.lineTo(x, p.h); }
    ctx.stroke();
  } else if (paper === 'dots') {
    for (let y = 22; y < p.h; y += 22) for (let x = 22; x < p.w; x += 22) { ctx.beginPath(); ctx.arc(x, y, 1.1, 0, 7); ctx.fill(); }
  }
}
function getPdf(f) {
  if (!cur.pdf[f]) cur.pdf[f] = sell.readBin(assetPath(cur.note.id, f)).then((b) => pdfjsLib.getDocument({ data: b, ...PDFOPTS }).promise);
  return cur.pdf[f];
}
async function drawPdfPage(ctx, p, k, docGetter) {
  const doc = await docGetter(p.bg.f);
  const page = await doc.getPage(p.bg.n);
  const vp1 = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: (p.w / vp1.width) * k });
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  ctx.restore();
}
async function renderBg(i) {
  const p = cur.note.pages[i], ctx = ctxOf(i, 'bg'); if (!ctx) return;
  if (p.bg) {
    try { await drawPdfPage(ctx, p, st.zoom * DPR(), getPdf); }
    catch (e) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, p.w, p.h); ctx.fillStyle = '#b3261e'; ctx.fillText('PDF-Seite konnte nicht geladen werden', 40, 40); }
  } else drawPaper(ctx, p, cur.note.paper, paperColor());
}

// ---------- Tinte ----------
function outline(s) {
  let path = strokeCache.get(s);
  if (path) return path;
  const pen = PENS[s.t] || PENS.pen;
  const pts = getStroke(s.p, { size: s.s * 2, thinning: pen.thinning, smoothing: pen.smoothing, streamline: pen.streamline, simulatePressure: !!s.m, last: true,
    start: { taper: s.t === 'fountain' ? 6 : 0, cap: true }, end: { taper: s.t === 'fountain' ? 10 : 0, cap: true } });
  path = new Path2D();
  if (pts.length) {
    path.moveTo(pts[0][0], pts[0][1]);
    for (let k = 1; k < pts.length; k++) {
      const [x0, y0] = pts[k], [x1, y1] = pts[(k + 1) % pts.length];
      path.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
    }
    path.closePath();
  }
  strokeCache.set(s, path);
  return path;
}
function drawStroke(ctx, s, alpha = 1) {
  if (s.t === 'hl') {
    ctx.save();
    ctx.globalAlpha = 0.38 * alpha; ctx.globalCompositeOperation = 'multiply';
    ctx.strokeStyle = s.c; ctx.lineWidth = s.s; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(s.p[0][0], s.p[0][1]);
    for (const q of s.p) ctx.lineTo(q[0], q[1]);
    if (s.p.length === 1) ctx.lineTo(s.p[0][0] + 0.1, s.p[0][1]);
    ctx.stroke(); ctx.restore();
  } else {
    ctx.save(); ctx.globalAlpha = alpha; ctx.fillStyle = s.c; ctx.fill(outline(s)); ctx.restore();
  }
}
function strokeAlpha(s) {
  if (!play || !s.r || s.r.a !== play.id) return 1;
  return s.r.t <= play.el.currentTime * 1000 ? 1 : 0.13;
}
function renderInk(i) {
  const p = cur.note.pages[i], ctx = ctxOf(i, 'ink'); if (!ctx) return;
  ctx.clearRect(0, 0, p.w, p.h);
  for (const s of p.s) if (s.t === 'hl') drawStroke(ctx, s, strokeAlpha(s));
  for (const s of p.s) if (s.t !== 'hl') drawStroke(ctx, s, strokeAlpha(s));
}

// ---------- Text & Bilder ----------
async function blobUrl(f) {
  if (!cur.blobs[f]) {
    const b = await sell.readBin(assetPath(cur.note.id, f));
    const ext = f.split('.').pop().toLowerCase();
    cur.blobs[f] = URL.createObjectURL(new Blob([b], { type: ext === 'png' ? 'image/png' : ext === 'webm' ? 'audio/webm' : ext === 'm4a' ? 'audio/mp4' : 'image/jpeg' }));
  }
  return cur.blobs[f];
}
function renderOverlay(i) {
  const w = pageEl(i); if (!w) return;
  const ov = w.querySelector('.overlay'), p = cur.note.pages[i];
  ov.innerHTML = '';
  for (const im of p.im) {
    const el = document.createElement('img'); el.className = 'pimg'; el.dataset.id = im.id;
    Object.assign(el.style, { left: im.x + 'px', top: im.y + 'px', width: im.w + 'px', height: im.h + 'px' });
    blobUrl(im.f).then((u) => (el.src = u));
    ov.appendChild(el);
  }
  // Bilder liegen unter der Tinte: deshalb auf der Hintergrund-Ebene einsortieren
  const pg = w.querySelector('.page'); pg.insertBefore(ov, pg.querySelector('canvas.ink'));
  let tov = w.querySelector('.toverlay');
  if (!tov) { tov = document.createElement('div'); tov.className = 'overlay toverlay'; tov.style.pointerEvents = 'none'; pg.appendChild(tov); }
  tov.innerHTML = '';
  for (const t of p.tx) tov.appendChild(makeTextBox(t, i));
  if (cur.sel && cur.sel.pi === i) drawSelection();
}
function makeTextBox(t, pi) {
  const el = document.createElement('div'); el.className = 'tbox'; el.dataset.id = t.id;
  el.textContent = t.text;
  Object.assign(el.style, { left: t.x + 'px', top: t.y + 'px', fontSize: t.fs + 'px', color: t.c, maxWidth: (cur.note.pages[pi].w - t.x - 10) + 'px' });
  const editable = st.tool === 'text';
  el.contentEditable = editable ? 'plaintext-only' : 'false';
  el.style.pointerEvents = editable ? 'auto' : 'none';
  let before = null;
  el.onfocus = () => { before = JSON.stringify(cur.note.pages[pi]); };
  el.oninput = () => { t.text = el.innerText; t.w = el.offsetWidth; markDirty(); };
  el.onblur = () => {
    const p = cur.note.pages[pi];
    if (!el.innerText.trim()) { p.tx = p.tx.filter((x) => x !== t); el.remove(); }
    if (before && before !== JSON.stringify(p)) { cur.history.push({ pi, d: before }); cur.future = []; }
    markDirty();
  };
  el.onkeydown = (e) => { if (e.key === 'Escape') el.blur(); e.stopPropagation(); };
  return el;
}
function setTextEditable() {
  const on = st.tool === 'text';
  $$('.tbox').forEach((el) => { el.contentEditable = on ? 'plaintext-only' : 'false'; el.style.pointerEvents = on ? 'auto' : 'none'; });
  $$('.toverlay').forEach((o) => (o.style.pointerEvents = 'none'));
}

// ---------- Zeiger / Zeichnen ----------
let spaceHand = false;
function effectiveTool() { return spaceHand ? 'hand' : st.tool; }
function attachPointer(wrap, i) {
  let mode = null, curStroke = null, lasso = null, moveStart = null, panStart = null, recordedT = 0;
  const pos = (e) => { const r = wrap.getBoundingClientRect(); return [(e.clientX - r.left) / st.zoom, (e.clientY - r.top) / st.zoom]; };
  wrap.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('.pagemenu') || e.target.closest('.tbox')) return;
    if (e.pointerType === 'touch' && !st.finger) return; // Finger blättert, Stift schreibt
    const tool = effectiveTool();
    const [x, y] = pos(e);
    if (tool === 'hand') { mode = 'pan'; panStart = [e.clientX, e.clientY, $('#scroller').scrollLeft, $('#scroller').scrollTop]; try { wrap.setPointerCapture(e.pointerId); } catch {} return; }
    if (tool === 'text') { e.preventDefault(); addText(i, x, y); return; }
    try { wrap.setPointerCapture(e.pointerId); } catch {}
    if (tool === 'lasso') {
      if (cur.sel && cur.sel.pi === i && inBox(x, y, cur.sel.box)) { mode = 'move'; moveStart = [x, y]; snapshot(i); return; }
      clearSel(); mode = 'lasso'; lasso = [[x, y]]; return;
    }
    clearSel();
    if (tool === 'eraser') { mode = 'erase'; snapshot(i); cur.__erased = false; eraseAt(i, x, y); return; }
    mode = 'draw';
    const t = tool === 'highlighter' ? 'hl' : tool;
    const pen = PENS[tool];
    curStroke = { t, c: st.color[tool], s: pen.sizes[st.size[tool]], p: [[r1(x), r1(y), e.pointerType === 'pen' ? r1p(e.pressure) : 0.5]] };
    if (e.pointerType !== 'pen') curStroke.m = 1;
    if (rec) curStroke.r = { a: rec.id, t: Math.round(performance.now() - rec.t0) };
  });
  wrap.addEventListener('pointermove', (e) => {
    if (!mode) return;
    let evs = e.getCoalescedEvents ? e.getCoalescedEvents() : []; if (!evs.length) evs = [e];
    if (mode === 'pan') { const sc = $('#scroller'); sc.scrollLeft = panStart[2] - (e.clientX - panStart[0]); sc.scrollTop = panStart[3] - (e.clientY - panStart[1]); return; }
    if (mode === 'draw') {
      for (const ev of evs) { const [x, y] = pos(ev); curStroke.p.push([r1(x), r1(y), ev.pointerType === 'pen' ? r1p(ev.pressure) : 0.5]); }
      const ctx = ctxOf(i, 'live'); const p = cur.note.pages[i];
      ctx.clearRect(0, 0, p.w, p.h); strokeCache.delete(curStroke); drawStroke(ctx, curStroke);
    } else if (mode === 'erase') {
      for (const ev of evs) { const [x, y] = pos(ev); eraseAt(i, x, y); }
    } else if (mode === 'lasso') {
      const [x, y] = pos(e); lasso.push([x, y]);
      const ctx = ctxOf(i, 'live'); const p = cur.note.pages[i];
      ctx.clearRect(0, 0, p.w, p.h);
      ctx.save(); ctx.setLineDash([5, 4]); ctx.strokeStyle = '#1f5fa8'; ctx.lineWidth = 1.3; ctx.fillStyle = 'rgba(31,95,168,.06)';
      ctx.beginPath(); lasso.forEach(([a, b], k) => (k ? ctx.lineTo(a, b) : ctx.moveTo(a, b))); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
    } else if (mode === 'move') {
      const [x, y] = pos(e); moveSel(x - moveStart[0], y - moveStart[1]); moveStart = [x, y];
    }
  });
  const end = () => {
    if (!mode) return;
    const p = cur.note.pages[i];
    if (mode === 'draw' && curStroke) {
      ctxOf(i, 'live').clearRect(0, 0, p.w, p.h);
      snapshot(i); p.s.push(curStroke); strokeCache.delete(curStroke);
      renderInk(i); markDirty();
    } else if (mode === 'erase') {
      if (!cur.__erased) cur.history.pop(); else markDirty();
    } else if (mode === 'lasso') {
      ctxOf(i, 'live').clearRect(0, 0, p.w, p.h);
      if (lasso.length > 3) selectLasso(i, lasso);
    } else if (mode === 'move') { markDirty(); drawSelection(); }
    mode = null; curStroke = null; lasso = null;
  };
  wrap.addEventListener('pointerup', end);
  wrap.addEventListener('pointercancel', end);
}
const r1p = (v) => Math.round(Math.max(0.05, v || 0.5) * 100) / 100;

function distSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  let t = l ? ((px - ax) * dx + (py - ay) * dy) / l : 0; t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
function eraseAt(i, x, y) {
  const p = cur.note.pages[i], rad = PENS.eraser.sizes[st.size.eraser];
  const keep = p.s.filter((s) => {
    const lim = rad + s.s / 2;
    for (let k = 0; k < s.p.length; k++) {
      const a = s.p[k], b = s.p[k + 1] || a;
      if (distSeg(x, y, a[0], a[1], b[0], b[1]) < lim) return false;
    }
    return true;
  });
  if (keep.length !== p.s.length) { p.s = keep; cur.__erased = true; renderInk(i); }
  // Radierer-Cursor
  const ctx = ctxOf(i, 'live'); ctx.clearRect(0, 0, p.w, p.h);
  ctx.save(); ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.arc(x, y, rad, 0, 7); ctx.stroke(); ctx.restore();
  clearTimeout(cur.__ec); cur.__ec = setTimeout(() => ctxOf(i, 'live')?.clearRect(0, 0, p.w, p.h), 250);
}

// ---------- Text einfügen ----------
function addText(i, x, y) {
  const p = cur.note.pages[i];
  const t = { id: uid(), x: r1(x), y: r1(y - 10), fs: PENS.text.sizes[st.size.text], c: st.color.text, text: '' };
  p.tx.push(t);
  const tov = pageEl(i).querySelector('.toverlay');
  const el = makeTextBox(t, i); tov.appendChild(el);
  setTimeout(() => el.focus(), 0);
}

// ---------- Lasso-Auswahl ----------
function inPoly(x, y, poly) {
  let ins = false;
  for (let a = 0, b = poly.length - 1; a < poly.length; b = a++) {
    const [xi, yi] = poly[a], [xj, yj] = poly[b];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) ins = !ins;
  }
  return ins;
}
const inBox = (x, y, b) => b && x >= b[0] && y >= b[1] && x <= b[2] && y <= b[3];
function selectLasso(i, poly) {
  const p = cur.note.pages[i];
  const strokes = p.s.filter((s) => s.p.filter((q) => inPoly(q[0], q[1], poly)).length >= s.p.length * 0.5);
  const tx = p.tx.filter((t) => inPoly(t.x + 10, t.y + t.fs / 2, poly));
  const im = p.im.filter((m) => inPoly(m.x + m.w / 2, m.y + m.h / 2, poly));
  if (!strokes.length && !tx.length && !im.length) return;
  cur.sel = { pi: i, strokes, tx, im };
  drawSelection();
}
function selBox() {
  const s = cur.sel; let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  const add = (x, y) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  for (const st_ of s.strokes) for (const q of st_.p) { add(q[0] - st_.s, q[1] - st_.s); add(q[0] + st_.s, q[1] + st_.s); }
  for (const t of s.tx) { const el = $(`.tbox[data-id="${t.id}"]`); add(t.x, t.y); add(t.x + (el?.offsetWidth || 60), t.y + (el?.offsetHeight || t.fs * 1.4)); }
  for (const m of s.im) { add(m.x, m.y); add(m.x + m.w, m.y + m.h); }
  return [x0 - 6, y0 - 6, x1 + 6, y1 + 6];
}
function drawSelection() {
  $$('.selrect').forEach((e) => e.remove());
  $$('.sel').forEach((e) => e.classList.remove('sel'));
  if (!cur?.sel) { $('#selMenu').classList.add('hidden'); return; }
  const s = cur.sel; s.box = selBox();
  const w = pageEl(s.pi); if (!w) return;
  const r = document.createElement('div'); r.className = 'selrect';
  Object.assign(r.style, { left: s.box[0] + 'px', top: s.box[1] + 'px', width: s.box[2] - s.box[0] + 'px', height: s.box[3] - s.box[1] + 'px', pointerEvents: 'none' });
  w.querySelector('.page').appendChild(r);
  const wr = w.getBoundingClientRect();
  const m = $('#selMenu'); m.classList.remove('hidden');
  m.style.left = Math.max(8, wr.left + s.box[0] * st.zoom) + 'px';
  m.style.top = Math.max(76, wr.top + s.box[1] * st.zoom - 44) + 'px';
}
function clearSel() { if (cur) cur.sel = null; drawSelection(); }
function moveSel(dx, dy) {
  const s = cur.sel;
  for (const k of s.strokes) { for (const q of k.p) { q[0] = r1(q[0] + dx); q[1] = r1(q[1] + dy); } strokeCache.delete(k); }
  for (const t of s.tx) { t.x = r1(t.x + dx); t.y = r1(t.y + dy); }
  for (const m of s.im) { m.x = r1(m.x + dx); m.y = r1(m.y + dy); }
  renderInk(s.pi);
  if (s.tx.length || s.im.length) renderOverlay(s.pi); else drawSelection();
}
function scaleSel(f) {
  const s = cur.sel; snapshot(s.pi);
  const b = selBox(), cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
  const sc = (x, c) => r1(c + (x - c) * f);
  for (const k of s.strokes) { for (const q of k.p) { q[0] = sc(q[0], cx); q[1] = sc(q[1], cy); } k.s = Math.max(0.5, r1(k.s * f)); strokeCache.delete(k); }
  for (const t of s.tx) { t.x = sc(t.x, cx); t.y = sc(t.y, cy); t.fs = Math.max(6, r1(t.fs * f)); }
  for (const m of s.im) { m.x = sc(m.x, cx); m.y = sc(m.y, cy); m.w = r1(m.w * f); m.h = r1(m.h * f); }
  renderInk(s.pi); renderOverlay(s.pi); markDirty();
}
function selAction(a) {
  const s = cur?.sel; if (!s) return;
  const p = cur.note.pages[s.pi];
  if (a === 'delete') {
    snapshot(s.pi);
    p.s = p.s.filter((x) => !s.strokes.includes(x)); p.tx = p.tx.filter((x) => !s.tx.includes(x)); p.im = p.im.filter((x) => !s.im.includes(x));
    cur.sel = null; renderInk(s.pi); renderOverlay(s.pi); drawSelection(); markDirty();
  } else if (a === 'duplicate') {
    snapshot(s.pi);
    const cp = (o) => ({ ...JSON.parse(JSON.stringify(o)), id: uid() });
    const ns = s.strokes.map((k) => { const c = JSON.parse(JSON.stringify(k)); c.p.forEach((q) => { q[0] += 20; q[1] += 20; }); return c; });
    const nt = s.tx.map((t) => { const c = cp(t); c.x += 20; c.y += 20; return c; });
    const ni = s.im.map((m) => { const c = cp(m); c.x += 20; c.y += 20; return c; });
    p.s.push(...ns); p.tx.push(...nt); p.im.push(...ni);
    cur.sel = { pi: s.pi, strokes: ns, tx: nt, im: ni };
    renderInk(s.pi); renderOverlay(s.pi); markDirty();
  } else if (a === 'bigger') scaleSel(1.15);
  else if (a === 'smaller') scaleSel(1 / 1.15);
}
function recolorSel(c, isHl) {
  const s = cur?.sel; if (!s) return false;
  snapshot(s.pi);
  for (const k of s.strokes) if ((k.t === 'hl') === isHl) k.c = c;
  if (!isHl) for (const t of s.tx) t.c = c;
  renderInk(s.pi); renderOverlay(s.pi); markDirty();
  return true;
}

// ---------- Seitenmenü ----------
function pageMenu(e, i) {
  e.stopPropagation();
  ctxMenu(e.clientX, e.clientY, [
    { label: 'Leere Seite danach einfügen', fn: () => { snapshot(-1); cur.note.pages.splice(i + 1, 0, blankPage()); buildPages(true); markDirty(); } },
    { label: 'Seite duplizieren', fn: () => { snapshot(-1); const c = JSON.parse(JSON.stringify(cur.note.pages[i])); c.id = uid(); cur.note.pages.splice(i + 1, 0, c); buildPages(true); markDirty(); } },
    { label: 'Seite nach oben', fn: () => { if (i < 1) return; snapshot(-1); const a = cur.note.pages; [a[i - 1], a[i]] = [a[i], a[i - 1]]; buildPages(true); markDirty(); } },
    { label: 'Seite nach unten', fn: () => { const a = cur.note.pages; if (i >= a.length - 1) return; snapshot(-1); [a[i + 1], a[i]] = [a[i], a[i + 1]]; buildPages(true); markDirty(); } },
    '-',
    { label: 'Seite löschen', danger: true, fn: () => { if (cur.note.pages.length < 2) return status('Die letzte Seite kann nicht gelöscht werden'); snapshot(-1); cur.note.pages.splice(i, 1); buildPages(true); markDirty(); } }
  ]);
}
function visiblePage() {
  const sc = $('#scroller').getBoundingClientRect(), mid = sc.top + sc.height / 2;
  let best = 0, bd = 1e9;
  $$('.pagewrap').forEach((w) => { const r = w.getBoundingClientRect(); const d = mid < r.top ? r.top - mid : mid > r.bottom ? mid - r.bottom : 0; if (d < bd) { bd = d; best = +w.dataset.pi; } });
  return best;
}

// ---------- Bilder ----------
async function insertImageBytes(bytes, ext) {
  if (!cur) return;
  const f = 'img-' + uid() + '.' + ext;
  await sell.writeBin(assetPath(cur.note.id, f), bytes);
  const url = await blobUrl(f);
  const img = new Image(); img.src = url; await img.decode().catch(() => {});
  const i = visiblePage(), p = cur.note.pages[i];
  let w = img.naturalWidth || 300, h = img.naturalHeight || 200;
  const max = p.w * 0.6; if (w > max) { h = (h * max) / w; w = max; }
  snapshot(i);
  p.im.push({ id: uid(), f, x: r1((p.w - w) / 2), y: r1(Math.min(p.h - h - 20, 140)), w: r1(w), h: r1(h) });
  renderOverlay(i); markDirty();
  status('Bild eingefügt – mit dem Lasso verschieben oder skalieren');
}
async function insertImage() {
  if (!cur) return;
  const r = await sell.openFile({ title: 'Bild einfügen', filters: [{ name: 'Bilder', extensions: ['png', 'jpg', 'jpeg'] }] });
  if (r) await insertImageBytes(r.data, /\.png$/i.test(r.name) ? 'png' : 'jpg');
}
async function appendPdf() {
  if (!cur) return;
  const r = await sell.openFile({ title: 'PDF-Seiten anhängen', filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (!r) return;
  try { const pages = await pdfPagesFromBytes(cur.note.id, r.data); snapshot(-1); cur.note.pages.push(...pages); buildPages(true); markDirty(); }
  catch (e) { confirmBox('PDF konnte nicht gelesen werden: ' + e.message); }
}

// ---------- Export / Vorschaubild ----------
function loadImg(url) { return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; }); }
async function renderPageToCanvas(p, k, note = cur.note, assets = null) {
  const c = document.createElement('canvas'); c.width = Math.round(p.w * k); c.height = Math.round(p.h * k);
  const ctx = c.getContext('2d'); ctx.setTransform(k, 0, 0, k, 0, 0);
  if (p.bg) await drawPdfPage(ctx, p, k, getPdf); else drawPaper(ctx, p, note.paper, note.pcolor || '#fff');
  for (const m of p.im) { try { ctx.drawImage(await loadImg(await blobUrl(m.f)), m.x, m.y, m.w, m.h); } catch {} }
  for (const s of p.s) if (s.t === 'hl') drawStroke(ctx, s);
  for (const s of p.s) if (s.t !== 'hl') drawStroke(ctx, s);
  for (const t of p.tx) {
    ctx.fillStyle = t.c; ctx.font = `${t.fs}px "Helvetica Neue", Helvetica, sans-serif`; ctx.textBaseline = 'top';
    const maxW = p.w - t.x - 18; let y = t.y + 2 + t.fs * 0.15;
    for (const para of t.text.split('\n')) {
      let line = '';
      for (const word of para.split(' ')) {
        const test = line ? line + ' ' + word : word;
        if (ctx.measureText(test).width > maxW && line) { ctx.fillText(line, t.x + 4, y); y += t.fs * 1.35; line = word; } else line = test;
      }
      ctx.fillText(line, t.x + 4, y); y += t.fs * 1.35;
    }
  }
  return c;
}
async function exportPdf() {
  if (!cur) return;
  await flushSave(false);
  status('PDF wird erstellt …');
  const { jsPDF } = window.jspdf;
  const pages = cur.note.pages;
  const pt = (v) => v * 0.75;
  const doc = new jsPDF({ unit: 'pt', format: [pt(pages[0].w), pt(pages[0].h)], orientation: pages[0].w > pages[0].h ? 'l' : 'p', compress: true });
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    if (i) doc.addPage([pt(p.w), pt(p.h)], p.w > p.h ? 'l' : 'p');
    const c = await renderPageToCanvas(p, 2.4);
    doc.addImage(c.toDataURL('image/jpeg', 0.9), 'JPEG', 0, 0, pt(p.w), pt(p.h), undefined, 'FAST');
  }
  const name = cur.note.title.replace(/[\/:*?"<>|]/g, '-') + '.pdf';
  const out = await sell.savePdf(name, new Uint8Array(doc.output('arraybuffer')));
  status(out ? 'Exportiert: ' + out : 'Export abgebrochen');
}

// ---------- Papier ----------
function updatePaperButtons() {
  $$('#paperTypes button').forEach((b) => b.classList.toggle('active', b.dataset.paper === cur.note.paper));
  $$('#paperColors button').forEach((b) => b.classList.toggle('active', b.dataset.pcolor === paperColor()));
}
function setPaper(kind, color) {
  snapshot(-1);
  if (kind) cur.note.paper = kind; if (color) cur.note.pcolor = color;
  cur.note.pages.forEach((p, i) => { if (!p.bg && pageEl(i)?.dataset.rendered) renderBg(i); });
  updatePaperButtons(); markDirty();
}

// ---------- Audio ----------
let rec = null, play = null;
async function startRecording() {
  if (!cur) return;
  const ok = await sell.askMic();
  if (!ok) { confirmBox('Kein Mikrofonzugriff. Bitte in den Systemeinstellungen › Datenschutz & Sicherheit › Mikrofon „Sell Notizen“ erlauben.'); return; }
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch (e) { confirmBox('Mikrofon nicht verfügbar: ' + e.message); return; }
  const mime = MediaRecorder.isTypeSupported?.('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/mp4';
  const mr = new MediaRecorder(stream, { mimeType: mime });
  const chunks = [];
  mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec = { id: uid(), mr, stream, chunks, t0: performance.now(), noteId: cur.note.id, ext: mime.startsWith('audio/mp4') ? 'm4a' : 'webm', mime: mime.split(';')[0] };
  mr.start(1000);
  $('#recBtn').classList.add('on');
  recTick();
}
function recTick() {
  if (!rec) { $('#recBtn').textContent = '● Aufnahme'; return; }
  $('#recBtn').textContent = '■ ' + fmtTime((performance.now() - rec.t0) / 1000);
  setTimeout(recTick, 500);
}
function stopRecording() {
  return new Promise((res) => {
    const r = rec; if (!r) return res();
    r.mr.onstop = async () => {
      r.stream.getTracks().forEach((t) => t.stop());
      const buf = new Uint8Array(await new Blob(r.chunks, { type: r.mime }).arrayBuffer());
      const f = 'audio-' + r.id + '.' + r.ext;
      await sell.writeBin(assetPath(r.noteId, f), buf);
      if (cur && cur.note.id === r.noteId) {
        const n = cur.note.audio.length + 1;
        cur.note.audio.push({ id: r.id, f, dur: Math.round((performance.now() - r.t0) / 1000), created: Date.now(), name: 'Aufnahme ' + n });
        markDirty(); renderAudioPanel();
      }
      res();
    };
    rec = null; $('#recBtn').classList.remove('on'); $('#recBtn').textContent = '● Aufnahme';
    r.mr.stop();
  });
}
function fmtTime(s) { s = Math.max(0, Math.floor(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
function renderAudioPanel() {
  const p = $('#audioPanel'); p.innerHTML = '<div class="ptitle">Aufnahmen</div>';
  if (!cur || !cur.note.audio.length) { p.insertAdjacentHTML('beforeend', '<div style="color:#7a7670">Noch keine Aufnahmen. Mit „● Aufnahme“ starten. Während der Aufnahme geschriebene Notizen werden beim Abspielen synchron wiedergegeben.</div>'); return; }
  for (const a of cur.note.audio) {
    const row = document.createElement('div'); row.className = 'arow';
    const playing = play && play.id === a.id;
    row.innerHTML = `<button class="pl">${playing && !play.el.paused ? '❚❚' : '▶'}</button><div class="an"><div class="nm"></div><input type="range" min="0" max="${a.dur}" step="0.1" value="${playing ? play.el.currentTime : 0}"><div class="tm">${playing ? fmtTime(play.el.currentTime) : '0:00'} / ${fmtTime(a.dur)}</div></div><button class="mn">⋯</button>`;
    row.querySelector('.nm').textContent = a.name;
    row.querySelector('.pl').onclick = () => togglePlay(a);
    row.querySelector('input').oninput = (e) => { if (!play || play.id !== a.id) startPlay(a, +e.target.value); else play.el.currentTime = +e.target.value; };
    row.querySelector('.mn').onclick = (e) => ctxMenu(e.clientX, e.clientY, [
      { label: 'Umbenennen …', fn: async () => { const v = await ask('Name der Aufnahme:', a.name); if (v) { a.name = v; markDirty(); renderAudioPanel(); } } },
      { label: 'Aufnahme entfernen', danger: true, fn: async () => { if (!(await confirmBox(`„${a.name}“ aus der Notiz entfernen?`))) return; if (play?.id === a.id) stopPlayback(); cur.note.audio = cur.note.audio.filter((x) => x !== a); markDirty(); renderAudioPanel(); } }
    ]);
    a.__row = row;
    p.appendChild(row);
  }
}
async function startPlay(a, at = 0) {
  stopPlayback();
  const el = new Audio(await blobUrl(a.f));
  play = { id: a.id, el, a };
  el.addEventListener('loadedmetadata', () => { if (el.duration === Infinity) { el.currentTime = 1e7; el.addEventListener('timeupdate', function f() { el.removeEventListener('timeupdate', f); el.currentTime = at; }); } else el.currentTime = at; }, { once: true });
  el.ontimeupdate = () => { replayInk(); const row = a.__row; if (row) { row.querySelector('input').value = el.currentTime; row.querySelector('.tm').textContent = fmtTime(el.currentTime) + ' / ' + fmtTime(a.dur); } };
  el.onended = () => { renderAudioPanel(); };
  el.onpause = el.onplay = () => { const b = a.__row?.querySelector('.pl'); if (b) b.textContent = el.paused ? '▶' : '❚❚'; };
  el.play();
  replayInk();
}
function togglePlay(a) {
  if (play && play.id === a.id) { play.el.paused ? play.el.play() : play.el.pause(); return; }
  startPlay(a, 0);
}
function stopPlayback() {
  if (!play) return;
  const id = play.id; play.el.pause(); play = null;
  if (cur) cur.note.pages.forEach((p, i) => { if (p.s.some((s) => s.r?.a === id) && pageEl(i)?.dataset.rendered) renderInk(i); });
}
let lastReplay = 0;
function replayInk() {
  if (!play || !cur) return;
  const now = performance.now(); if (now - lastReplay < 120) return; lastReplay = now;
  cur.note.pages.forEach((p, i) => { if (p.s.some((s) => s.r?.a === play.id) && pageEl(i)?.dataset.rendered) renderInk(i); });
}

// ---------- Werkzeugleiste ----------
function renderPalette() {
  const tool = st.tool;
  const cbox = $('#colors'); cbox.innerHTML = '';
  const showColors = ['pen', 'fountain', 'highlighter', 'text'].includes(tool) || tool === 'lasso';
  const list = tool === 'highlighter' ? HL : INK;
  if (showColors) for (const c of list) {
    const b = document.createElement('button'); b.className = 'sw' + (st.color[tool] === c ? ' active' : ''); b.style.background = c; b.title = c;
    b.onclick = () => {
      if (cur?.sel && recolorSel(c, tool === 'highlighter')) return;
      if (tool === 'lasso') return;
      st.color[tool] = c; renderPalette();
    };
    cbox.appendChild(b);
  }
  const sbox = $('#sizes'); sbox.innerHTML = '';
  const sz = PENS[tool]?.sizes;
  if (sz) sz.forEach((v, k) => {
    const b = document.createElement('button'); b.className = 'sz' + (st.size[tool] === k ? ' active' : '');
    const d = [5, 8, 12][k]; b.innerHTML = `<i style="width:${d}px;height:${d}px"></i>`; b.title = ['fein', 'mittel', 'breit'][k];
    b.onclick = () => { st.size[tool] = k; renderPalette(); };
    sbox.appendChild(b);
  });
}
function setTool(t) {
  st.tool = t;
  $$('.tool').forEach((b) => b.classList.toggle('active', b.dataset.tool === t));
  if (t !== 'lasso') clearSel();
  $('#scroller').classList.toggle('handmode', t === 'hand');
  setTextEditable(); renderPalette();
}
function setZoom(z) {
  if (!cur) return;
  st.zoom = Math.max(0.4, Math.min(3, z));
  clearSel(); buildPages(true);
}

// ---------- Ereignisse ----------
$$('.tool').forEach((b) => (b.onclick = () => setTool(b.dataset.tool)));
$('#undoBtn').onclick = undo; $('#redoBtn').onclick = redo;
$('#zoomIn').onclick = () => setZoom(st.zoom * 1.2);
$('#zoomOut').onclick = () => setZoom(st.zoom / 1.2);
$('#backBtn').onclick = showLibrary;
$('#noteTitle').oninput = (e) => { if (cur) { cur.note.title = e.target.value || 'Ohne Titel'; markDirty(); } };
$('#noteTitle').onkeydown = (e) => { if (e.key === 'Enter') e.target.blur(); };
$('#recBtn').onclick = () => (rec ? stopRecording() : startRecording());
$('#audioBtn').onclick = () => { $('#morePanel').classList.add('hidden'); renderAudioPanel(); $('#audioPanel').classList.toggle('hidden'); };
$('#moreBtn').onclick = () => { $('#audioPanel').classList.add('hidden'); $('#morePanel').classList.toggle('hidden'); };
$$('#paperTypes button').forEach((b) => (b.onclick = () => setPaper(b.dataset.paper)));
$$('#paperColors button').forEach((b) => (b.onclick = () => setPaper(null, b.dataset.pcolor)));
$('#addPageBtn').onclick = () => { snapshot(-1); cur.note.pages.push(blankPage()); buildPages(true); markDirty(); setTimeout(() => pageEl(cur.note.pages.length - 1)?.scrollIntoView({ behavior: 'smooth' }), 50); };
$('#insertImageBtn').onclick = () => { $('#morePanel').classList.add('hidden'); insertImage(); };
$('#appendPdfBtn').onclick = () => { $('#morePanel').classList.add('hidden'); appendPdf(); };
$('#exportBtn').onclick = () => { $('#morePanel').classList.add('hidden'); exportPdf(); };
$$('#selMenu button').forEach((b) => (b.onclick = () => selAction(b.dataset.sel)));
$('#newNoteBtn').onclick = createNote;
$('#importPdfBtn').onclick = importPdf;
$('#search').oninput = renderGrid; $('#sort').onchange = renderGrid;
$('#addSubject').onclick = async () => {
  const v = await ask('Name des neuen Fachs:'); if (!v) return;
  const s = { id: uid(), name: v, color: SUBJECT_COLORS[lib.subjects.length % SUBJECT_COLORS.length] };
  lib.subjects.push(s); curSubject = s.id; await saveLib(); renderSubjects(); renderGrid();
};
$('#revealDir').onclick = () => sell.revealDir();
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('.panel') && !e.target.closest('#audioBtn') && !e.target.closest('#moreBtn') && !e.target.closest('#ctx')) $$('.panel').forEach((p) => p.classList.add('hidden'));
});
$('#scroller').addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); setZoom(st.zoom * (e.deltaY < 0 ? 1.06 : 1 / 1.06)); } }, { passive: false });
$('#scroller').addEventListener('scroll', () => { if (cur?.sel) drawSelection(); });
const typing = () => { const a = document.activeElement; return a && (a.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(a.tagName)); };
document.addEventListener('keydown', (e) => {
  if (!cur || $('#editor').classList.contains('hidden') || typing() || !$('#modal').classList.contains('hidden')) return;
  if (e.metaKey || e.ctrlKey) return;
  const map = { p: 'pen', f: 'fountain', h: 'highlighter', e: 'eraser', l: 'lasso', t: 'text' };
  if (map[e.key]) { setTool(map[e.key]); e.preventDefault(); }
  else if (e.key === ' ') { if (!spaceHand) { spaceHand = true; $('#scroller').classList.add('handmode'); } e.preventDefault(); }
  else if ((e.key === 'Backspace' || e.key === 'Delete') && cur.sel) { selAction('delete'); e.preventDefault(); }
  else if (e.key === 'Escape') clearSel();
});
document.addEventListener('keyup', (e) => { if (e.key === ' ') { spaceHand = false; $('#scroller').classList.toggle('handmode', st.tool === 'hand'); } });
document.addEventListener('paste', async (e) => {
  if (!cur || typing()) return;
  for (const it of e.clipboardData.items) if (it.type.startsWith('image/')) {
    const b = new Uint8Array(await it.getAsFile().arrayBuffer());
    await insertImageBytes(b, it.type.includes('png') ? 'png' : 'jpg'); e.preventDefault(); return;
  }
});
sell.onMenu(async (cmd) => {
  const inEditor = !!cur;
  switch (cmd) {
    case 'newNote': if (cur) await closeNote(); return createNote();
    case 'importPdf': return importPdf();
    case 'insertImage': return inEditor && insertImage();
    case 'exportPdf': return inEditor && exportPdf();
    case 'library': return showLibrary();
    case 'undo': if (typing()) return document.execCommand('undo'); return undo();
    case 'redo': if (typing()) return document.execCommand('redo'); return redo();
    case 'zoomIn': return setZoom(st.zoom * 1.2);
    case 'zoomOut': return setZoom(st.zoom / 1.2);
    case 'zoomReset': return setZoom(1);
    case 'flush': if (rec) await stopRecording(); return flushSave(true);
    case 'chooseDir': {
      const d = await sell.chooseDir(); if (!d) return;
      if (cur) await closeNote();
      await loadLib(); $('#dirLabel').textContent = d; showLibrary(); return;
    }
  }
});
window.addEventListener('resize', () => cur?.sel && drawSelection());
const stylusGuard = (e) => { if ([...e.touches].some((t) => t.touchType === 'stylus') || (st.finger && e.target.closest('.pagewrap'))) e.preventDefault(); };
$('#scroller').addEventListener('touchstart', stylusGuard, { passive: false });
$('#scroller').addEventListener('touchmove', stylusGuard, { passive: false });
let pinch = 1;
document.addEventListener('gesturestart', (e) => { e.preventDefault(); pinch = 1; });
document.addEventListener('gesturechange', (e) => { e.preventDefault(); if (!cur) return; pinch = e.scale; $('#pages').style.transform = `scale(${pinch})`; $('#pages').style.transformOrigin = 'center top'; });
document.addEventListener('gestureend', (e) => { e.preventDefault(); $('#pages').style.transform = ''; if (cur && Math.abs(pinch - 1) > 0.05) setZoom(st.zoom * pinch); });
const fingerBox = $('#fingerDraw');
if (fingerBox) fingerBox.onchange = () => { st.finger = fingerBox.checked; document.body.classList.toggle('fingerdraw', st.finger); };

// ---------- Start ----------
(async () => {
  $('#dirLabel').textContent = await sell.dir();
  await loadLib();
  setTool('pen');
  showLibrary();
})();

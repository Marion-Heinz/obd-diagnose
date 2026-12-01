// Sell Notizen – iPad/Browser-Fassung: ersetzt die Mac-Schnittstelle durch Speicher im Browser (IndexedDB)
(function () {
  const DB = 'sell-notizen', STORE = 'files';
  let dbp = null;
  function db() {
    if (!dbp) dbp = new Promise((res, rej) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  async function tx(mode, fn) {
    const d = await db();
    return new Promise((res, rej) => {
      const t = d.transaction(STORE, mode), s = t.objectStore(STORE);
      let out; const r = fn(s);
      if (r) r.onsuccess = () => (out = r.result);
      t.oncomplete = () => res(out);
      t.onerror = t.onabort = () => rej(t.error);
    });
  }
  const get = (k) => tx('readonly', (s) => s.get(k));
  const put = (k, v) => tx('readwrite', (s) => s.put(v, k));
  const keys = () => tx('readonly', (s) => s.getAllKeys());
  const del = (k) => tx('readwrite', (s) => s.delete(k));

  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  function pickFile(accept) {
    return new Promise((res) => {
      const i = document.createElement('input');
      i.type = 'file'; i.accept = accept; i.style.display = 'none';
      document.body.appendChild(i);
      i.onchange = async () => {
        const f = i.files[0]; i.remove();
        if (!f) return res(null);
        res({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) });
      };
      i.addEventListener('cancel', () => { i.remove(); res(null); });
      i.click();
    });
  }
  // Datei übergeben: eigener Knopf, damit iPadOS das Teilen-Menü zulässt
  function offerFile(name, bytes, type, label) {
    return new Promise((res) => {
      const file = new File([bytes], name, { type });
      const ov = document.createElement('div');
      ov.className = 'modal';
      ov.innerHTML = `<div class="mbox"><div></div><div class="mbtns" style="margin-top:14px"><button class="c">Schließen</button><button class="primary s"></button></div></div>`;
      ov.querySelector('div > div').textContent = `„${name}“ ist fertig.`;
      ov.querySelector('.s').textContent = label;
      document.body.appendChild(ov);
      ov.querySelector('.c').onclick = () => { ov.remove(); res(null); };
      ov.querySelector('.s').onclick = async () => {
        try {
          if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); }
          else { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
          ov.remove(); res(name);
        } catch (e) { if (e && e.name === 'AbortError') return; ov.remove(); res(null); }
      };
    });
  }
  const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = (s) => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };

  async function exportBackup() {
    const out = {};
    for (const k of await keys()) {
      if (k.startsWith('Papierkorb/')) continue;
      const v = await get(k);
      out[k] = v instanceof Uint8Array ? { b: b64(v) } : { j: v };
    }
    const d = new Date().toISOString().slice(0, 10);
    const bytes = new TextEncoder().encode(JSON.stringify({ app: 'Sell Notizen', v: 1, files: out }));
    await offerFile(`Sell Notizen Sicherung ${d}.sellnotizen`, bytes, 'application/json', 'In „Dateien“ sichern');
  }
  async function importBackup() {
    const f = await pickFile('.sellnotizen,application/json');
    if (!f) return;
    let data;
    try { data = JSON.parse(new TextDecoder().decode(f.data)); } catch { alert('Die Datei ist keine Sicherung von Sell Notizen.'); return; }
    if (!data || data.app !== 'Sell Notizen') { alert('Die Datei ist keine Sicherung von Sell Notizen.'); return; }
    const lib = (await get('library.json')) || { subjects: [], notes: [] };
    const inLib = data.files['library.json']?.j || { subjects: [], notes: [] };
    for (const [k, v] of Object.entries(data.files)) {
      if (k === 'library.json') continue;
      await put(k, v.b ? unb64(v.b) : v.j);
    }
    // Zusammenführen statt überschreiben
    for (const s of inLib.subjects) if (!lib.subjects.some((x) => x.id === s.id)) lib.subjects.push(s);
    for (const n of inLib.notes) { const i = lib.notes.findIndex((x) => x.id === n.id); if (i < 0) lib.notes.push(n); else if ((n.modified || 0) > (lib.notes[i].modified || 0)) lib.notes[i] = n; }
    await put('library.json', lib);
    location.reload();
  }

  let menuFn = null;
  window.sell = {
    dir: async () => 'Auf diesem iPad gespeichert',
    revealDir: exportBackup,
    chooseDir: async () => null,
    readJSON: async (k) => (await get(k)) ?? null,
    writeJSON: (k, o) => put(k, JSON.parse(JSON.stringify(o))),
    writeBin: (k, b) => put(k, new Uint8Array(b)),
    readBin: async (k) => (await get(k)) ?? null,
    trashNote: async (id) => {
      const pre = `Notizen/${id}/`, stamp = Date.now();
      for (const k of await keys()) if (k.startsWith(pre)) { await put(`Papierkorb/${id}_${stamp}/` + k.slice(pre.length), await get(k)); await del(k); }
      return true;
    },
    openFile: (opts) => pickFile((opts.filters || []).flatMap((f) => f.extensions.map((e) => '.' + e)).join(',')),
    savePdf: (name, bytes) => offerFile(name, bytes, 'application/pdf', 'PDF teilen / sichern'),
    askMic: async () => true,
    onMenu: (fn) => { menuFn = fn; }
  };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && menuFn) menuFn('flush'); });
  document.addEventListener('DOMContentLoaded', () => {
    const r = document.getElementById('revealDir');
    if (r) {
      r.textContent = 'Sicherung exportieren';
      const imp = document.createElement('button'); imp.className = 'link'; imp.textContent = 'Sicherung importieren'; imp.style.display = 'block'; imp.style.marginTop = '6px';
      imp.onclick = importBackup; r.after(imp);
    }
  });
  if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
})();

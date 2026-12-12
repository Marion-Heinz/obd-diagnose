// Offline-Unterstützung.
// Die Seite selbst wird immer zuerst aus dem Netz geholt, damit Updates sofort ankommen.
// Nur ohne Netz (oder wenn es länger als 4 s dauert) wird die gespeicherte Version verwendet.
const CACHE='obd-v3';
const FILES=['./','./index.html','./manifest.webmanifest','./icon-192.png','./icon-512.png','./icon-maskable-512.png','./apple-touch-icon.png'];
self.addEventListener('install',e=>{ e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES.map(f=>new Request(f,{cache:'reload'})))).then(()=>self.skipWaiting())); });
self.addEventListener('activate',e=>{ e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())); });
self.addEventListener('fetch',e=>{
  const r=e.request; if(r.method!=='GET') return;
  const u=new URL(r.url);
  if(u.origin==='https://cdnjs.cloudflare.com' && u.pathname.startsWith('/ajax/libs/pdf.js/')){
    // PDF-Programm für die Handbücher: einmal laden, dann offline aus dem Speicher
    e.respondWith(caches.open(CACHE).then(async c=>(await c.match(r)) || fetch(r).then(res=>{ if(res.ok) c.put(r,res.clone()); return res; })));
    return;
  }
  if(u.origin!==location.origin) return;
  if(r.mode==='navigate'){
    // Netz zuerst, am HTTP-Cache des Browsers vorbei
    e.respondWith(caches.open(CACHE).then(async c=>{
      const net=fetch(r.url,{cache:'no-store'}).then(res=>{ if(res.ok) c.put('./index.html',res.clone()); return res; });
      const timeout=new Promise(res=>setTimeout(()=>res(null),4000));
      const first=await Promise.race([net.catch(()=>null),timeout]);
      if(first) return first;
      const hit=await c.match('./index.html');
      if(hit){ e.waitUntil(net.catch(()=>{})); return hit; }
      return net.catch(()=>new Response('Offline – bitte mit Internet einmal öffnen.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}}));
    }));
    return;
  }
  // Symbole usw.: aus dem Speicher, im Hintergrund aktualisieren
  e.respondWith(caches.open(CACHE).then(async c=>{
    const hit=await c.match(r);
    const net=fetch(r).then(res=>{ if(res.ok) c.put(r,res.clone()); return res; }).catch(()=>null);
    if(hit){ e.waitUntil(net); return hit; }
    return (await net) || new Response('',{status:504});
  }));
});

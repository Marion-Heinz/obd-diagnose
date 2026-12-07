// Feder Notizen – Offline-Unterstützung.
// Die Seite kommt zuerst aus dem Netz (Updates sofort), ohne Netz aus dem Speicher.
const CACHE='feder-v1';
const FILES=['./','./index.html','./manifest.webmanifest','./icon-192.png','./icon-512.png','./icon-maskable-512.png','./apple-touch-icon.png','./vendor/pdf.min.js','./vendor/pdf.worker.min.js'];
self.addEventListener('install',e=>{ e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES.map(f=>new Request(f,{cache:'reload'})))).then(()=>self.skipWaiting())); });
self.addEventListener('activate',e=>{ e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('feder-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())); });
self.addEventListener('fetch',e=>{
  const r=e.request; if(r.method!=='GET') return;
  const u=new URL(r.url);
  if(u.origin!==location.origin){
    // Schriftart: aus dem Speicher, sonst Netz
    if(u.hostname.endsWith('fonts.googleapis.com')||u.hostname.endsWith('fonts.gstatic.com')){
      e.respondWith(caches.open(CACHE).then(async c=>{const hit=await c.match(r);if(hit)return hit;try{const res=await fetch(r);if(res.ok||res.type==='opaque')c.put(r,res.clone());return res}catch(_){return new Response('',{status:504})}}));
    }
    return;
  }
  if(r.mode==='navigate'){
    e.respondWith(caches.open(CACHE).then(async c=>{
      const net=fetch(r.url,{cache:'no-store'}).then(res=>{ if(res.ok) c.put('./index.html',res.clone()); return res; });
      const first=await Promise.race([net.catch(()=>null),new Promise(res=>setTimeout(()=>res(null),3500))]);
      if(first) return first;
      const hit=await c.match('./index.html');
      if(hit){ e.waitUntil(net.catch(()=>{})); return hit; }
      return net.catch(()=>new Response('Offline – bitte einmal mit Internet öffnen.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}}));
    }));
    return;
  }
  e.respondWith(caches.open(CACHE).then(async c=>{
    const hit=await c.match(r);
    const net=fetch(r).then(res=>{ if(res.ok) c.put(r,res.clone()); return res; }).catch(()=>null);
    if(hit){ e.waitUntil(net); return hit; }
    return (await net) || new Response('',{status:504});
  }));
});

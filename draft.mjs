// Only the current tab has the key and the page map.
const day = 86400000;
const slot = 'erap.pdf.' + location.pathname + ':' + (window.frameElement?.dataset.owner || 'standalone');
let db, secret, state, unsafe = false;
const note = document.getElementById('draft');
function guard(e) { e.preventDefault(); e.returnValue = true; }
export function saving() {
  if (!note) return;
  window.addEventListener('beforeunload', guard);
  note.textContent = 'Sauvegarde locale en cours…';
}
function done(message) {
  window.removeEventListener('beforeunload', guard);
  note.textContent = message;
}
export function exported() {
  if (unsafe) done('Téléchargement demandé. Vérifie le fichier avant de quitter.');
}
export function failed() {
  unsafe = true;
  saving();
  note.textContent = 'Récupération non garantie. Télécharge le PDF avant de quitter.';
}
function transact(action) {
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('files','readwrite');
    tx.onabort=()=>reject(tx.error);
    const request=action(tx.objectStore('files'));
    tx.oncomplete=()=>resolve(request?.result);
  });
}
export function forget(ids) {
  if (ids?.length) transact(store=>{for(const id of ids) store.delete(id);}).catch(()=>{});
}
export function discard() {
  if (!note) return;
  try {
    sessionStorage.removeItem(slot);
    forget(state?.ids);
    state=null; secret=null;
    done('Brouillon retiré de cet onglet.');
  } catch { failed(); }
}
async function key() {
  return crypto.subtle.importKey('raw',new Uint8Array(secret),'AES-GCM',false,['encrypt','decrypt']);
}
export async function restore() {
  if (!note) return;
  db=await new Promise((resolve,reject)=>{
    const req=indexedDB.open('erap-pdf-v1',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('files').createIndex('expiry','expiry');
    req.onerror=req.onblocked=()=>reject(new Error('Stockage indisponible'));
    req.onsuccess=()=>resolve(req.result);
  });
  await transact(store=>{
    const req=store.index('expiry').openKeyCursor(IDBKeyRange.upperBound(Date.now()));
    req.onsuccess=()=>{const c=req.result;if(c){store.delete(c.primaryKey);c.continue();}};
  });
  state=JSON.parse(sessionStorage.getItem(slot));
  if (!state) return;
  if (Date.now()>=state.expiry) {discard();note.textContent='Brouillon expiré après 24 h.';return;}
  secret=state.secret;
  const k=await key(), files=[];
  for (const [i,id] of state.ids.entries()) {
    const {iv,data}=await transact(store=>store.get(id));
    const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv},k,data);
    files.push(new File([bytes],state.names[i],{type:'application/pdf'}));
  }
  return {...state,files};
}
export async function cache(docs) {
  if (!note) return;
  secret ??= Array.from(crypto.getRandomValues(new Uint8Array(32)));
  const k=await key();
  for (const doc of docs) {
    if (doc.cacheId) continue;
    const id=crypto.randomUUID(), iv=crypto.getRandomValues(new Uint8Array(12));
    const data=await crypto.subtle.encrypt({name:'AES-GCM',iv},k,doc.bytes);
    const expiry=Date.now()+day;
    await transact(store=>store.add({expiry,iv,data},id));
    if (doc.digest) doc.bytes=null;
    doc.cacheId=id; doc.expiry=expiry;
  }
}
export function checkpoint(pages,selected,options) {
  if (!note) return;
  if (!pages.length) { try {sessionStorage.removeItem(slot);done("Aucune page à restaurer.");} catch {failed();} return; }
  if (unsafe) return failed();
  try {
    const docs=[...new Set(pages.map(p=>p.doc))];
    const ids=docs.map(d=>d.cacheId);
    const expiry=Math.min(...docs.map(d=>d.expiry));
    if (ids.some(id=>!id) || !(expiry>Date.now())) throw Error();
    const next={secret,ids,expiry,...options,titles:pages.map(p=>p.titles),names:docs.map(d=>d.name),
      filename:document.getElementById('filename').value,
      active:pages.findIndex(p=>p.id===selected),
      order:pages.map(p=>[docs.indexOf(p.doc),p.index,p.turn])};
    sessionStorage.setItem(slot,JSON.stringify(next));
    state=next;
    done('Brouillon local sauvegardé dans cet onglet · jusqu’au '+new Date(expiry).toLocaleString('fr-CA'));
  } catch {failed();}
}

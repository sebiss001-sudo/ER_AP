import {signatureTool, drawSignature, rotateStamp} from './signature.mjs';
import * as draft from './draft.mjs';
import * as pdfjs from './vendor/pdf-fusion/pdf.min.mjs';

const root = new URL('./vendor/pdf-fusion/', import.meta.url);
pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', root).href;
const { PDFDocument, PDFName, PDFArray, PDFDict } = globalThis.PDFLib;
const $ = id => document.getElementById(id);
const list = $('pages'), input = $('files'), save = $('save'), clear = $('clear'), download = $('download');
const MAX_BYTES = 80 * 1024 * 1024, MAX_PAGES = 200;
const documents = new Set();
let pages = [], selected = null, nextId = 1, busy = false, dragging = null;
let preview = $('preview'), previewSeq = 0, previewRender, downloadUrl;
const text = value => $('status').textContent = value;
const plural = n => n > 1 ? 's' : '';
const nameKey = x => PDFName.of(x);

function warn(message) {
  const line = document.createElement('p');
  line.textContent = message;
  $('issues').append(line);
  $('warnings').hidden = false;
  $('warnings').scrollIntoView({block:'nearest'});
}
$('dismiss').onclick = () => {
  $('issues').replaceChildren();
  $('warnings').hidden = true;
};
function updatePager() {
  const i = pages.findIndex(p => p.id === selected);
  $('prev').disabled = busy || i <= 0;
  $('next').disabled = busy || i < 0 || i >= pages.length - 1;
  $('preview-title').textContent = i < 0 ? 'Aperçu' : (i+1) + ' / ' + pages.length;
}
function step(delta) {
  const page = pages[pages.findIndex(p => p.id === selected) + delta];
  if (!page || busy) return;
  select(page.id);
  const row = rowFor(page.id);
  if (row) list.scrollTop += row.getBoundingClientRect().top - list.getBoundingClientRect().top;
}
$('prev').onclick = () => step(-1);
$('next').onclick = () => step(1);
function invalidateDownload() {
  $('open-help').hidden = true;
  if (downloadUrl) URL.revokeObjectURL(downloadUrl);
  downloadUrl = null;
  $('open-pdf').removeAttribute('href');
  download.hidden = true;
  if (pages.length) $('size').textContent = '≈ '+formatSize(pages.reduce((n,p)=>n+p.doc.size/p.doc.viewer.numPages,0));
  download.removeAttribute('href');
}
const marked = new Set(), historyStack = [];
let zoom = 1, sourceIndex = 0;
const formatSize = bytes => bytes < 1048576 ? Math.ceil(bytes/1024)+' ko' : (bytes/1048576).toFixed(1)+' Mo';
let anchor = null, panelMode = 'tiles', keepOriginal = true, fileTitles = true;
function checkPages(ids) {
  marked.clear();
  ids.forEach(id=>marked.add(id));
  for (const row of list.children) row.querySelector('.mark').checked=marked.has(Number(row.dataset.id));
  batchControls();
}
function selectRange(p) {
  const first = pages.findIndex(item=>item.id===(anchor ?? selected));
  const last = pages.indexOf(p);
  const start = first<0 ? last : first;
  checkPages(pages.slice(Math.min(start,last),Math.max(start,last)+1).map(item=>item.id));
}
if ($('all')) $('all').onclick=()=>checkPages(pages.map(p=>p.id));
for (const mode of ['tiles','titles','outlines']) {
  $(mode)?.addEventListener('click',()=>{
    panelMode=mode;
    renderPanel();
  });
}
async function readTitles(viewer, name) {
  const titles = new Map();
  async function visit(entries,parent=null) {
    for (const entry of entries || []) {
      let ancestor=parent;
      try {
        const dest = typeof entry.dest==='string' ? await viewer.getDestination(entry.dest) : entry.dest;
        if (dest?.length) {
          const index = Number.isInteger(dest[0]) ? dest[0] : await viewer.getPageIndex(dest[0]);
          if (!titles.has(index)) titles.set(index,[]);
          ancestor=crypto.randomUUID();
          titles.get(index).push({title:entry.title,original:true,id:ancestor,parent});
        }
      } catch { warn(name+' — destination de signet illisible.'); }
      await visit(entry.items,ancestor);
    }
  }
  try { await visit(await viewer.getOutline()); }
  catch { warn(name+' — impossible de lire les signets.'); }
  return titles;
}
function bookmarks(ordered) {
  const result=[];
  ordered.forEach((p,i)=>{
    if (fileTitles && p.doc!==ordered[i-1]?.doc) result.push({i,title:p.doc.name.replace(/\.pdf$/i,''),file:true});
    for (const item of p.titles || []) {
      if (!item.original || keepOriginal) result.push({i,title:item.title,item});
    }
  });
  return result;
}
function enableBlockDrag(panel,line,move) {
  const label=line.firstElementChild;
  const grip=document.createElement('span');
  grip.className='block-grip';
  grip.setAttribute('aria-hidden','true');
  grip.textContent='⠿';
  label.prepend(grip);
  label.classList.add('block-label');
  let drag, target, moved=false;
  label.onpointerdown=e=>{
    if (busy || !e.isPrimary || e.button!==0) return;
    moved=false;
    drag={id:e.pointerId,x:e.clientX,y:e.clientY};
    label.setPointerCapture(e.pointerId);
  };
  function locate(x,y) {
    const hit=document.elementFromPoint(x,y);
    let next=hit?.closest('#panel .panel-row');
    if (!next && panel.contains(hit)) {
      // Entre deux lignes, viser le voisin du côté opposé au bloc déplacé.
      const rows=[...panel.querySelectorAll('.panel-row')];
      const above=y<line.getBoundingClientRect().top;
      next=(above ? rows : rows.reverse()).find(row=>{
        const box=row.getBoundingClientRect();
        return above ? box.top>=y : box.bottom<=y;
      });
    }
    if (target===next) return;
    target?.classList.remove('drop-above','drop-below');
    target=next;
    if (target && target!==line) target.classList.add(target.offsetTop<line.offsetTop?'drop-above':'drop-below');
  }
  function scroll() {
    if (!drag || !moved || !line.isConnected) return;
    const {x,y}=drag, bounds=panel.getBoundingClientRect();
    if (x>=bounds.left && x<=bounds.right) {
      if (y<bounds.top+24) panel.scrollTop-=9;
      if (y>bounds.bottom-24) panel.scrollTop+=9;
    }
    locate(x,y);
    requestAnimationFrame(scroll);
  }
  label.onpointermove=e=>{
    if (e.pointerId!==drag?.id) return;
    if (!moved) {
      if (Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5) return;
      moved=true;
      line.classList.add('moving');
      requestAnimationFrame(scroll);
    }
    drag.x=e.clientX;drag.y=e.clientY;
  };
  label.addEventListener('click',e=>{
    if (moved && e.detail) e.stopImmediatePropagation();
  },true);
  label.onpointerup=label.onpointercancel=label.onlostpointercapture=e=>{
    if (e.pointerId!==drag?.id) return;
    drag=null;
    line.classList.remove('moving');
    if (moved && e.type==='pointerup') locate(e.clientX,e.clientY);
    target?.classList.remove('drop-above','drop-below');
    const index=[...panel.querySelectorAll('.panel-row')].indexOf(target);
    target=null;
    if (moved && e.type==='pointerup' && index>=0) move(index);
  };
}
function renderPanel() {
  const panel=$('panel');
  if (!panel) return;
  for (const id of ['tiles','titles','outlines']) $(id).setAttribute('aria-pressed',String(id===panelMode));
  panel.hidden = panelMode==='tiles';
  list.hidden = !panel.hidden;
  document.querySelector('.rail-title').hidden = !panel.hidden;
  $('scale').hidden = !panel.hidden;
  panel.replaceChildren();
  if (panel.hidden) return;
  function note(value) {
    const line=document.createElement('p');
    line.textContent=value;
    panel.append(line);
  }
  function row(block,label,...actions) {
    const p=block[0];
    const line=document.createElement('div');
    line.className='panel-row';
    line.style.setProperty('--source',p.doc.color);
    line.dataset.page=p.id;
    line.classList.toggle('active',block.some(x=>x.id===selected));
    line.append(button(label,label,()=>select(p.id),busy),...actions);
    panel.append(line);
    return line;
  }
  if (panelMode==='titles') {
    note('Glisse le nom du document ou sa poignée ⠿ jusqu’à la ligne bleue, ou utilise les flèches.');
    const blocks=[];
    for (const p of pages) {
      if (blocks.at(-1)?.[0].doc!==p.doc) blocks.push([]);
      blocks.at(-1).push(p);
    }
    let start=1;
    blocks.forEach((block,i)=>{
      function moveBlock(index) {
        if (busy || i===index) return;
        snapshot();
        blocks.splice(i,1);
        blocks.splice(index,0,block);
        pages=blocks.flat();
        selected=block[0].id;
        refreshEdit('Bloc déplacé.');
      }
      const range=block.length>1 ? start+'–'+(start+block.length-1) : start;
      const line=row(block,block[0].doc.name+' · p. '+range,
        button('Sélectionner ce bloc','✓',()=>checkPages(block.map(p=>p.id)),busy),
        button('Monter le bloc','↑',()=>moveBlock(i-1),busy || !i),
        button('Descendre le bloc','↓',()=>moveBlock(i+1),busy || i===blocks.length-1));
      if (!busy && blocks.length>1) enableBlockDrag(panel,line,moveBlock);
      start+=block.length;
    });
    return;
  }
  function toggle(label,on,set) {
    const wrap=document.createElement('label'), box=document.createElement('input');
    box.type='checkbox'; box.checked=on; box.disabled=busy;
    box.onchange=()=>{snapshot();set(box.checked);refreshEdit('Signets mis à jour.');};
    wrap.append(box,label);panel.append(wrap);
  }
  toggle('Conserver les signets d’origine',keepOriginal,v=>keepOriginal=v);
  toggle('Créer un signet par bloc',fileTitles,v=>fileTitles=v);
  panel.append(button('Ajouter un signet','+ Ajouter un signet',()=>{
    const title=prompt('Titre du signet pour la page active')?.trim();
    if (!title) return;
    snapshot();
    pages=pages.map(p=>p.id===selected ? {...p,titles:[...p.titles,{title}]} : p);
    refreshEdit('Signet ajouté.');
  },busy || !selected));
  note('Les signets suivent leur page dans le PDF exporté.');
  for (const {i,title,item} of bookmarks(pages)) {
    const remove=button('Supprimer le signet','×',()=>{
      snapshot();
      pages=pages.map((p,j)=>i===j ? {...p,titles:p.titles.filter(v=>v!==item)} : p);
      refreshEdit('Signet supprimé.');
    },busy);
    row([pages[i]],(i+1)+' · '+title,...(item?[remove]:[]));
  }
}
function batchControls() {
  if ($('all')) {
    $('all').disabled=busy || !pages.length;
    $('extract').disabled=busy || !marked.size;
    $('extract').textContent=marked.size ? 'Extraire ('+marked.size+')' : 'Extraire';
    $('sign').disabled=busy || !selected;
  }
  $('batch').hidden = $('uncheck').hidden = !marked.size;
  $('batch').textContent = 'Retirer (' + marked.size + ')';
  for (const id of ['batch','uncheck','left','right']) $(id).disabled = busy || !pages.length;
  const target=marked.size ? marked.size===1 ? 'la page cochée' : 'les '+marked.size+' pages cochées' : 'la page active';
  for (const [id,label] of [['left','Tourner '+target+' à gauche'],['right','Tourner '+target+' à droite'],['position','Déplacer '+target]]) {
    if ($(id)) $(id).setAttribute('aria-label',$(id).title=label);
  }
  if ($('position')) $('position').disabled = busy || pages.length < 2;
  $('undo').disabled = busy || !historyStack.length;
}
const signature=signatureTool({
  current:()=>pages.find(p=>p.id===selected),
  checked:()=>[...marked], locked:()=>busy, warn, status:text,
  hasStamp:id=>pages.some(p=>p.id===id && p.stamp),
  edit(ids,stamp) {
    if (busy || !ids.length) return;
    if (typeof stamp==='function' && pages.some(p=>ids.includes(p.id) && !p.width)) {
      return warn('Dimensions indisponibles. Décoche les pages sans aperçu avant de signer.');
    }
    snapshot();
    pages=pages.map(p=>ids.includes(p.id) ? {...p,stamp:typeof stamp==='function' ? stamp(p) : stamp} : p);
    if (!ids.includes(selected)) select(ids[0]);
    checkpoint();invalidateDownload();showPages();signature.show();
    text(stamp ? 'Signature appliquée à '+ids.length+' page'+plural(ids.length)+'. Glisse pour déplacer ou utilise la poignée pour redimensionner.' : 'Signature retirée.');
  },
  forget(id) {
    const clean=p=>p.stamp && p.stamp.asset.id!==id ? {...p,stamp:null} : p;
    const changed=pages.some(p=>p.stamp && p.stamp.asset.id!==id);
    pages=pages.map(clean);
    for (const state of historyStack) state.pages=state.pages.map(clean);
    if (changed) { invalidateDownload();checkpoint();showPages(); }
    else if (downloadUrl) invalidateDownload();
  }
});
function checkpoint() {
  const stamps=pages.map(({stamp})=>{
    if (!stamp || stamp.asset.id!==signature?.asset?.id) return null;
    const {x,y,w,asset}=stamp;
    return {x,y,w,id:asset.id};
  });
  draft.checkpoint(pages,selected,{keepOriginal,fileTitles,stamps});
}
function snapshot() {
  historyStack.push({pages:pages.slice(), selected, checked:[...marked], keepOriginal, fileTitles});
  if (historyStack.length > 20) historyStack.shift();
}
function refreshEdit(message) {
  releaseUnused();
  checkpoint();
  invalidateDownload();
  showPages();
  void showPreview();
  text(message);
}
function undo() {
  if (busy || !historyStack.length) return;
  const last = historyStack.pop();
  pages = last.pages;
  ({keepOriginal,fileTitles}=last);
  selected = last.selected;
  marked.clear();
  last.checked.forEach(id => marked.add(id));
  refreshEdit('Modification annulée.');
}
$('undo').onclick = undo;
$('uncheck').onclick = () => {marked.clear(); showPages();};
$('batch').onclick = () => remove(selected, true);
function rotate(delta, id) {
  if (busy || !pages.length) return;
  snapshot();
  const ids = id ? new Set([id]) : marked.size ? marked : new Set([selected]);
  if (id) selected = id;
  pages = pages.map(p => ids.has(p.id) ? {...p, turn:(p.turn+delta+360)%360,
    stamp:p.stamp && p.width ? rotateStamp(p,delta) : p.stamp} : p);
  refreshEdit('Rotation de 90° appliquée à ' + ids.size + ' page' + plural(ids.size) + '.');
}
$('left').onclick = () => rotate(-90);
$('right').onclick = () => rotate(90);
$('grid').onclick = () => {
  const grid = document.body.classList.toggle('grid');
  $('grid').setAttribute('aria-pressed',String(grid));
  $('grid').textContent = grid ? '◧ Aperçu' : '▦ Grille';
  rowFor(selected)?.scrollIntoView({block:'nearest'});
};
$('scale').oninput = e => document.body.style.setProperty('--tile', e.target.value+'px');
const split = $('split');
function resizeRail(percent) {
  const value = Math.max(0,Math.min(100,Math.round(percent)));
  document.body.style.setProperty('--rail',value+'%');
  split.setAttribute('aria-valuenow',value);
}
split.onpointerdown = e => {if (e.button===0) split.setPointerCapture(e.pointerId);};
split.onpointermove = e => {
  if (!split.hasPointerCapture(e.pointerId)) return;
  const rect = split.parentElement.getBoundingClientRect();
  resizeRail(100*(e.clientX-rect.left)/rect.width);
};
split.onkeydown = e => {
  if (['ArrowLeft','ArrowRight'].includes(e.key)) {
    e.preventDefault();
    resizeRail(Number(split.getAttribute('aria-valuenow'))+(e.key==='ArrowLeft'?-4:4));
  }
};
split.ondblclick = () => resizeRail(35);
const view = $('view');
function fitPreview() {
  if (!view.clientWidth || preview.hidden) return;
  const ratio = Math.min((view.clientWidth-22)/preview.width,(view.clientHeight-16)/preview.height);
  preview.style.width = Math.max(1,preview.width*ratio*zoom)+'px';
  $('fit').textContent = Math.round(100*zoom)+' %';
  view.style.touchAction = zoom===1 ? 'pan-y pinch-zoom' : 'auto';
}
const previewSize=()=>Math.min(6000,Math.max(1350,view.clientWidth,view.clientHeight)*zoom*devicePixelRatio);
new ResizeObserver(()=>{
  fitPreview();
  if (preview.hidden || previewSize()<=Number(preview.dataset.requested)) return;
  clearTimeout(zoomTimer);
  zoomTimer=setTimeout(()=>showPreview(true),150);
}).observe(view);
let zoomTimer,limitShown=false;
function setZoom(value) {
  const x = (view.scrollLeft + view.clientWidth/2) / view.scrollWidth;
  const y = (view.scrollTop + view.clientHeight/2) / view.scrollHeight;
  zoom = value;
  fitPreview();
  view.scrollTo(x*view.scrollWidth-view.clientWidth/2, y*view.scrollHeight-view.clientHeight/2);
  clearTimeout(zoomTimer);
  zoomTimer = setTimeout(() => showPreview(true), 150);
}
$('minus').onclick = () => setZoom(Math.max(.5,zoom-.25));
$('plus').onclick = () => setZoom(Math.min(4,zoom+.25));
$('fit').onclick = () => setZoom(1);
$('full').onclick = () => {
  const expanded = document.body.classList.toggle('expanded');
  $('full').textContent = expanded ? '×' : '⛶';
  $('full').title = expanded ? 'Quitter le plein écran' : 'Plein écran';
  $('full').setAttribute('aria-label',$('full').title);
};
document.addEventListener('keydown', e => {
  if ($('signature')?.open) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='a' && !e.target.matches('input,textarea') && !busy) {
    e.preventDefault(); checkPages(pages.map(p=>p.id)); return;
  }
  if (e.key==='Escape' && document.body.classList.contains('expanded')) {
    e.preventDefault(); $('full').click(); return;
  }
  if (e.target.matches('input,#split')) return;
  if ((e.ctrlKey || e.metaKey) && e.key==='z') {e.preventDefault(); undo();}
  if (zoom>1 && view.contains(e.target)) return;
  if (e.key==='ArrowRight') step(1);
  if (e.key==='ArrowLeft') step(-1);
});
let swipe;
view.ontouchstart = e => {swipe = !e.target.closest?.('#stamp') && e.touches.length===1 && zoom===1 ? e.touches[0] : null;};
view.ontouchend = e => {
  if (!swipe) return;
  const end=e.changedTouches[0], dx=end.clientX-swipe.clientX;
  if (Math.abs(dx)>48 && Math.abs(dx)>2*Math.abs(end.clientY-swipe.clientY)) step(dx<0?1:-1);
  swipe=null;
};

function controls() {
  batchControls();
  renderPanel();
  if (!downloadUrl) $('size').textContent = pages.length ? '≈ '+formatSize(pages.reduce((n,p)=>n+p.doc.size/p.doc.viewer.numPages,0)) : '';
  updatePager();
  input.disabled = busy;
  document.querySelector('[for="files"]').setAttribute('aria-disabled', String(busy));
  save.disabled = busy || !pages.length;
  clear.disabled = busy || (!pages.length && !historyStack.length);
  $('filename').disabled = busy;
  $('count').textContent = `${pages.length} page${plural(pages.length)}`;
  $('rail-empty').hidden = Boolean(pages.length);
  $('drop-zone').setAttribute('aria-busy', String(busy));
}
function button(label, icon, action, disabled) {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = icon; b.title = label; b.setAttribute('aria-label', label);
  b.disabled = Boolean(disabled); b.addEventListener('click', action);
  return b;
}
function rowFor(id) { return list.querySelector(`li[data-id="${id}"]`); }
function showPages(focus) {
  const frag = document.createDocumentFragment();
  pages.forEach((p, i) => {
    const li = document.createElement('li'); li.dataset.id = p.id;
    li.classList.toggle('selected', p.id === selected);
    const name = `${p.doc.name} · p. ${p.index + 1}`;
    const choose = button(`Page ${i + 1} : ${name}`, '', e => {
      if (e.shiftKey) selectRange(p);
      else anchor=p.id;
      select(p.id);
    }, busy);
    choose.title = name+' · Maj + clic pour sélectionner une plage'; choose.className = 'select'; choose.setAttribute('aria-pressed', String(p.id === selected));
    const label = document.createElement('span'); label.className = 'label'; label.textContent = (p.stamp?'✎ ':'')+`${i + 1}. ${name}`;
    if (p.thumb) {
      const img = new Image(); img.src = p.thumb; img.alt = ''; img.draggable=false;
      const sheet=document.createElement('span');
      sheet.className='sheet';
      img.style.transform='rotate('+p.turn+'deg)';
      sheet.append(img); choose.append(sheet);
    }
    choose.append(label);
    if (p.warning) choose.append("Aperçu indisponible");
    const moves = document.createElement('div'); moves.className = 'moves';
    moves.append(
      button(`Monter la page ${i + 1}`, '↑', () => move(p.id, i - 1, 'up'), busy || i === 0),
      button(`Descendre la page ${i + 1}`, '↓', () => move(p.id, i + 1, 'down'), busy || i === pages.length - 1),
      button(`Retirer la page ${i + 1}`, '×', () => remove(p.id), busy)
    );
    const grip = document.createElement('span'); grip.className = 'drag-grip';
    grip.textContent = '⠿'; grip.title = 'Glisser pour déplacer';
    grip.setAttribute('aria-hidden', 'true');
    li.style.setProperty('--source',p.doc.color);
    const mark = document.createElement('input');
    mark.type='checkbox'; mark.className='mark'; mark.checked=marked.has(p.id); mark.disabled=busy;
    mark.setAttribute('aria-label','Sélectionner la page '+(i+1));
    mark.onclick=e=>{if(e.shiftKey) selectRange(p);else anchor=p.id;};
    mark.onchange=()=>{if(mark.checked) marked.add(p.id); else marked.delete(p.id); batchControls();};
    moves.insertBefore(button('Tourner la page '+(i+1),'↻',()=>rotate(90,p.id),busy),moves.lastChild);
    li.append(choose, grip, mark, moves); frag.append(li);
  });
  list.replaceChildren(frag); controls();
  if (focus) {
    const row = rowFor(focus.id);
    const moveButton = row?.querySelectorAll('.moves button')[focus.direction === 'up' ? 0 : 1];
    (focus.direction && !moveButton?.disabled ? moveButton : row?.querySelector('.select'))?.focus();
  }
}
$('position')?.addEventListener('click', () => {
  const ids = marked.size ? marked : new Set([selected]);
  const group = pages.filter(p=>ids.has(p.id));
  if (!group.length || busy) return;
  const max = pages.length-group.length+1;
  const answer = prompt('Première position du groupe (1 à '+max+')');
  if (answer === null || busy) return;
  const position = Number(answer);
  if (!Number.isInteger(position) || position<1 || position>max) return warn('Position invalide.');
  snapshot();
  pages = pages.filter(p=>!ids.has(p.id));
  pages.splice(position-1,0,...group);
  selected = group[0].id;
  refreshEdit('Déplacement à la position '+position+'.');
  rowFor(selected)?.scrollIntoView({block:'nearest'});
});
function move(id, target, direction) {
  const from = pages.findIndex(p => p.id === id);
  if (busy || from < 0 || target < 0 || target >= pages.length || from === target) return;
  if (!direction && marked.has(id) && marked.has(pages[target].id)) return;
  snapshot();
  if (!direction && marked.has(id) && marked.size>1) {
    const dest = pages[target], group = pages.filter(p=>marked.has(p.id));
    pages = pages.filter(p=>!marked.has(p.id));
    target = pages.indexOf(dest) + Number(target>from);
    pages.splice(target,0,...group);
  } else {
    const [page] = pages.splice(from, 1);
    pages.splice(target, 0, page);
  }
  selected=id;
  void showPreview();
  checkpoint();
  invalidateDownload(); showPages({id, direction}); text(`Page déplacée à la position ${target + 1}.`);
}
function releaseUnused() {
  const retained = new Set(pages.map(p=>p.doc));
  for (const item of historyStack) for (const p of item.pages) retained.add(p.doc);
  for (const doc of documents) if (!retained.has(doc)) release(doc);
}
function release(doc) { if (doc.cacheId) draft.forget([doc.cacheId]); documents.delete(doc); void doc.task.destroy().catch(() => {}); }
function remove(id, batch=false) {
  if (busy) return;
  const ids=batch ? marked : new Set([id]);
  const i=pages.findIndex(p=>ids.has(p.id));
  if (i<0) return;
  snapshot();
  pages=pages.filter(p=>!ids.has(p.id));
  if (ids.has(selected)) selected=pages[Math.min(i,pages.length-1)]?.id ?? null;
  if(batch) marked.clear(); else marked.delete(id);
  refreshEdit('Suppression effectuée. Annuler permet de restaurer les pages.');
}
function select(id) {
  selected = id;
  updatePager();
  renderPanel();
  for (const row of list.children) {
    const on = Number(row.dataset.id) === id;
    row.classList.toggle('selected', on);
    row.querySelector('.select').setAttribute('aria-pressed', String(on));
  }
  void showPreview();
}
// PDF.js can omit oversized images without rejecting the render promise.
const MAX_PIXELS = 32_000_000;
function oversized(resources, seen = new Set()) {
  const objects = resources?.lookup(nameKey('XObject'));
  if (!objects || seen.has(objects)) return false;
  seen.add(objects);
  for (const key of objects.keys()) {
    const dict = objects.lookup(key)?.dict;
    if (!dict) continue;
    const number = k => dict.lookup(nameKey(k))?.asNumber?.();
    if (number('Width') * number('Height') > MAX_PIXELS ||
        oversized(dict.lookup(nameKey('Resources')), seen)) return true;
  }
  return false;
}
async function renderPage(p, canvas, max, seq) {
  const page = await p.doc.viewer.getPage(p.index + 1);
  if (seq !== undefined && seq !== previewSeq) return;
  try {
    const limit = navigator.maxTouchPoints > 0 ? 8000000 : 16000000;
    const base = page.getViewport({scale: 1});
    if (seq===undefined) {
      p.width=base.width;p.height=base.height;
      if (oversized(p.doc.source.getPage(p.index).node.Resources())) throw new Error();
    }
    const requested=max/Math.max(base.width,base.height);
    const ceiling=Math.sqrt(limit/(base.width*base.height));
    const viewport = page.getViewport({rotation:(page.rotate+p.turn)%360, scale:Math.min(requested,ceiling)});
    canvas.width = 1;
    canvas.height = Math.max(1, Math.floor(viewport.height));
    canvas.width = Math.max(1, Math.floor(viewport.width));
    const task = page.render({canvas, viewport, annotationMode: pdfjs.AnnotationMode.ENABLE});
    if (seq !== undefined) previewRender = task;
    await task.promise;
    return requested>ceiling;
  } finally { if (seq===undefined) page.cleanup(); }
}
async function showPreview(refine=false) {
  clearTimeout(zoomTimer);
  const seq = ++previewSeq;
  if (previewRender) {
    previewRender.cancel();
    await previewRender.promise.catch(() => {});
    if (seq !== previewSeq) return;
  }
  if (!refine) { if ($('stamp')) $('stamp').hidden=true; preview.hidden = true; preview.width = preview.height = 1; }
  const p = pages.find(x => x.id === selected);
  const caption = $('preview-caption');
  if (!p) { caption.textContent = 'Sélectionne une vignette pour agrandir la page.'; return; }
  const label = `${p.doc.name} · page ${p.index + 1}`;
  if (p.warning) { caption.textContent = label + ' · ' + p.warning; return; }
  caption.textContent = `${label} · Chargement…`;
  // Au zoom, garder le rendu visible jusqu’à la fin du nouveau dessin.
  const target = refine && !preview.hidden ? preview.cloneNode(false) : preview;
  try {
    const max=previewSize();
    const limited=await renderPage(p,target,max,seq);
    if (seq !== previewSeq) return;
    target.dataset.requested=limited ? 6000 : max;
    if (target !== preview) {
      const previous = preview;
      previous.replaceWith(target);
      preview = target;
      previous.width = previous.height = 1;
    }
    preview.hidden = false; fitPreview(); if (!refine) view.scrollTo(0,0); caption.textContent = label;
    if (limited && !limitShown) {
      caption.textContent+=' · Résolution maximale atteinte pour cet appareil.';
      limitShown=true;
    }
    signature?.show();
  } catch {
    if (seq === previewSeq) caption.textContent = `${label} · Aperçu non disponible`;
  } finally {
    if (refine && target !== preview) target.width = target.height = 1;
    if (seq === previewSeq) previewRender = null;
  }
}

async function addFiles(files, saved=null) {
  if (!files.length) return;
  if (busy) {
    for (const file of files) warn(file.name + ' — fichier non ajouté. Une opération est en cours. Réessaie ensuite.');
    return;
  }
  busy = true;
  try {
    showPages();
    await importFiles(files, saved);
  } catch (error) {
    if (saved) throw error;
    draft.failed();
    warn('Importation interrompue. Vérifie les pages ajoutées.');
  } finally {
    busy = false;
    showPages();
  }
}
async function importFiles(files, saved) {
  if (!saved) draft.saving();

  releaseUnused();
  const active = new Set(pages.map(p=>p.doc));
  let added = 0, totalSize = [...active].reduce((sum, d) => sum + d.size, 0);
  for (const file of files) {
    let task;
    try {
      if (file.size + totalSize > MAX_BYTES) throw new Error('la limite est de 80 Mio au total');
      if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') throw new Error('ce fichier n’est pas un PDF');
      text(`Lecture de ${file.name}…`);
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!new TextDecoder().decode(bytes.subarray(0, 1024)).includes('%PDF-')) throw new Error('ce fichier n’est pas un PDF valide');
      const digest = crypto.subtle && new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
      const duplicate = [...documents].find(d=>d.size===bytes.length &&
        (digest ? digest.every((v,i)=>v===d.digest[i]) : d.bytes.every((v,i)=>v===bytes[i])));
      if (duplicate) warn(file.name+' — contenu identique à '+duplicate.name+'. Les deux exemplaires sont inclus.');
      let source;
      try { source = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true }); }
      catch (e) {
        if (/encrypt/i.test(e?.name+' '+e?.message)) throw new Error('le PDF est protégé; utilise une copie non protégée');
        try { source = await PDFDocument.load(bytes, { updateMetadata:false, throwOnInvalidObject:false }); }
        catch { throw new Error('le PDF est illisible ou endommagé'); }
        warn(file.name+' — fichier réparé, vérifier le résultat.');
      }
      const size = source.getPageCount();
      if (!size) throw new Error('ce PDF ne contient aucune page');
      if (size > MAX_PAGES || (!saved && size + pages.length > MAX_PAGES)) throw new Error('la limite est de 200 pages au total');
      const acro = source.catalog.getAcroForm();
      const signatures = acro?.getAllFields().filter(([field]) =>
        field.getInheritableAttribute(nameKey('FT'))?.toString()==='/Sig') || [];
      if (signatures.some(([field]) => field.V())) {
        throw new Error('la fusion invaliderait la signature numérique');
      }
      if (acro?.dict.has(nameKey('XFA'))) throw new Error('les formulaires XFA ne sont pas pris en charge');
      let previewBytes = bytes;
      if (acro && source.getForm().getFields().length) {
        if (!saved && !confirm(file.name+' — Aplatir le formulaire ? Les champs ne seront plus modifiables.')) {
          throw new Error('ajout annulé pour les formulaires modifiables');
        }
        try {
          // pdf-lib attend une apparence même pour une case de signature vide.
          for (const [field] of signatures) {
            for (const widget of field.getWidgets()) {
              if (!widget.getAppearances()?.normal) {
                const blank = source.context.formXObject([], {BBox:[0,0,1,1]});
                widget.setNormalAppearance(source.context.register(blank));
              }
            }
          }
          source.getForm().flatten();
          previewBytes = await source.save();
        } catch {
          throw new Error('formulaire impossible à aplatir');
        }
      }
      task = pdfjs.getDocument({
        data: previewBytes.slice(), enableXfa: false, isEvalSupported: false, stopAtErrors: true,
        cMapUrl: new URL('cmaps/', root).href, cMapPacked: true,
        wasmUrl: new URL('wasm/', root).href, standardFontDataUrl: new URL('standard_fonts/', root).href,
        iccUrl: new URL('iccs/', root).href, maxImageSize: MAX_PIXELS, canvasMaxAreaInBytes: 16_777_216,
      });
      const viewer = await task.promise;
      if (viewer.numPages !== size) throw new Error('le nombre de pages ne concorde pas');
      const doc = { bytes, digest, color:'hsl('+((205+sourceIndex++*137)%360)+' 74% 43%)', name: file.name, source, viewer, task, size: file.size };
      const removed=[];
      for (const page of source.getPages()) keepStaticAnnotations(page,removed);
      if (removed.length) {
        const types=[...new Set(removed)].join(', ');
        warn(file.name+' — '+removed.length+' annotation'+plural(removed.length)+' ('+types+') '+(removed.length===1?'ne sera pas conservée':'ne seront pas conservées')+" à l'export.");
      }
      const titles = await readTitles(viewer,file.name);
      if (saved) {
        if (digest) doc.bytes=null;
        doc.cacheId=saved.ids[documents.size];
        doc.expiry=saved.expiry;
      }
      if (!saved) snapshot();
      documents.add(doc); totalSize += file.size; task = null;
      for (let i = 0; i < size; i++) {
        if (saved && !saved.order.some(([d,n])=>d===documents.size-1 && n===i)) continue;
        text('Lecture de '+file.name+' · page '+(i+1)+' / '+size);
        const p = { id: nextId++, turn:0, index: i, doc, titles:titles.get(i)||[] };
        const canvas = document.createElement('canvas');
        try {
          await renderPage(p, canvas, 220); p.thumb = canvas.toDataURL('image/png'); }
        catch {
          p.warning = 'Aperçu indisponible. Page conservée dans le PDF.';
          warn(file.name + ' · page ' + (i+1) + ' — ' + p.warning);
        }
        finally { canvas.width = canvas.height = 1; }
        pages.push(p); added++;
      }
    } catch (err) {
      if (saved) throw err;
      warn(`${file.name} : ${err.message || 'impossible d’ouvrir le PDF'}.`);
      if (task) await task.destroy().catch(() => {});
    }
  }
  if (saved) {
    const docs=[...documents];
    keepOriginal=saved.keepOriginal ?? true;
    fileTitles=saved.fileTitles ?? true;
    pages=saved.order.map(([d,n,turn],i)=>{
      const p=pages.find(p=>p.doc===docs[d] && p.index===n);
      p.turn=turn;
      const stamp=saved.stamps?.[i];
      if (stamp && stamp.id===signature?.asset?.id) p.stamp={...stamp,asset:signature.asset};
      if (saved.titles?.[i]) p.titles=saved.titles[i];
      return p;
    });
    if (saved.stamps?.some((stamp,i)=>stamp && !pages[i].stamp)) warn('Signature mémorisée introuvable. Vérifie les pages avant l’export.');
    selected=pages[saved.active]?.id;
    $('filename').value=saved.filename;
  } else {
    try {await draft.cache(documents);} catch {draft.failed();}
  }
  if (added) invalidateDownload();
  if (!selected) selected = pages[0]?.id ?? null;
  checkpoint();
  void showPreview();
  text(`${added} page${plural(added)} ajoutée${plural(added)}.`.trim());
}

const supportedAnnotations = new Set(['/Text','/FreeText','/Line','/Square','/Circle','/Polygon','/PolyLine','/Highlight','/Underline','/Squiggly','/StrikeOut','/Stamp','/Caret','/Ink']);
function keepStaticAnnotations(page,removed) {
  if (!removed) page.node.delete(nameKey('AA'));
  const annots = page.node.lookupMaybe(nameKey('Annots'), PDFArray);
  if (!annots) return;
  for (let i = annots.size() - 1; i >= 0; i--) {
    const ann = annots.lookupMaybe(i, PDFDict);
    const subtype = ann?.get(nameKey('Subtype'))?.toString();
    if (subtype === '/Link') {
      const action = ann.lookupMaybe(nameKey('A'), PDFDict);
      const uri = action?.lookup(nameKey('URI'))?.decodeText?.();
      if (action?.lookup(nameKey('S'))?.toString() === '/URI' && /^(https?:\/\/|mailto:)/i.test(uri)) {
        if (removed) continue;
        const context = page.doc.context;
        annots.set(i, context.register(context.obj({
          Type:'Annot', Subtype:'Link', Rect:ann.lookup(nameKey('Rect')), Border:[0,0,0],
          A:{S:'URI', URI:globalThis.PDFLib.PDFString.of(uri)}
        })));
        continue;
      }
    }
    if (!ann || !supportedAnnotations.has(subtype)) {
      if (removed) removed.push(subtype?.slice(1) || 'inconnu');
      else annots.remove(i);
      continue;
    }
    if (removed) continue;
    for (const k of ['A','AA','JS','Popup','Parent','IRT','FS','Sound','Movie','RichMediaContent']) ann.delete(nameKey(k));
  }
}
function addBookmarks(out, ordered) {
  const ctx = out.context;
  const root = ctx.obj({Type:'Outlines'});
  const parent = ctx.register(root);
  const nodes=bookmarks(ordered).map(b=>({...b,children:[]}));
  const byId=new Map(nodes.filter(b=>b.item?.id).map(b=>[b.item.id,b]));
  const roots=[];
  for (const node of nodes) {
    const ancestor=byId.get(node.item?.parent);
    (ancestor?.children || roots).push(node);
  }
  function append(container,parentRef,list) {
    let previous, last, count=0;
    for (const {i,title,children} of list) {
      const item=ctx.obj({
        Title:globalThis.PDFLib.PDFHexString.fromText(title),
        Parent:parentRef, Dest:[out.getPage(i).ref, 'Fit']
      });
      const ref=ctx.register(item);
      if (previous) {
        previous.set(nameKey('Next'),ref);
        item.set(nameKey('Prev'),last);
      } else container.set(nameKey('First'),ref);
      previous=item;
      last=ref;
      count+=1+append(item,ref,children);
    }
    if (count) {
      container.set(nameKey('Last'),last);
      container.set(nameKey('Count'),ctx.obj(count));
    }
    return count;
  }
  if (!append(root,parent,roots)) return;
  out.catalog.set(nameKey('Outlines'), parent);
}
// Copier le catalogue avec les pages pour partager les mêmes références de calques.
async function copyWithLayers(out, source, indices, layers) {
  const properties = source.catalog.lookupMaybe(nameKey('OCProperties'), PDFDict);
  if (!properties) return out.copyPages(source, indices);
  if (!(properties.lookup(nameKey('D')) instanceof PDFDict) ||
      !(properties.lookup(nameKey('OCGs')) instanceof PDFArray)) {
    warn('Calques incomplets. Pages copiées sans calques. Vérifie leur visibilité.');
    return out.copyPages(source, indices);
  }
  const node = source.getPage(indices[0]).node;
  const key = nameKey('ERAPLayers'+crypto.randomUUID());
  node.set(key, properties);
  let copies;
  try { copies = await out.copyPages(source, indices); }
  finally { node.delete(key); }
  const copied = copies[0].node.lookup(key);
  copies[0].node.delete(key);
  const groups = copied.lookup(nameKey('OCGs'), PDFArray).asArray();
  const config = copied.lookup(nameKey('D'), PDFDict);
  const enabled = config.lookupMaybe(nameKey('ON'), PDFArray)?.asArray() || [];
  const disabled = config.lookupMaybe(nameKey('OFF'), PDFArray)?.asArray() || [];
  const hidden = config.lookup(nameKey('BaseState'))?.toString()==='/OFF';
  layers.all.push(...groups);
  layers.off.push(...groups.filter(ref=>disabled.includes(ref) || (hidden && !enabled.includes(ref))));
  return copies;
}
$('extract')?.addEventListener('click',()=>exportPDF(true));
async function exportPDF(extract=false) {
  if (busy || !pages.length || (extract && !marked.size)) return;
  const ordered = extract ? pages.filter(p=>marked.has(p.id)) : pages.slice();
  const basename = ($('filename').value.trim().replace(/\.pdf$/i,'').replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').replace(/[. ]+$/g,'') || 'PDF-combine') + (extract ? '-selection' : '');
  busy = true;
  try {
    showPages(); invalidateDownload(); text('Assemblage du PDF…');
    const out = await PDFDocument.create();
    const layers = {all:[], off:[]};
    // Une seule copie par source conserve les ressources partagées.
    const groups = new Map(), copies = new Map(), images = new Map();
    for (const p of ordered) {
      if (!groups.has(p.doc)) groups.set(p.doc, []);
      groups.get(p.doc).push(p);
    }
    for (const [doc, group] of groups) {
      const batch = await copyWithLayers(out, doc.source, group.map(p => p.index), layers);
      group.forEach((p, i) => copies.set(p, batch[i]));
    }
    for (const p of ordered) {
      const page = copies.get(p);
      const angle=page.getRotation().angle;
      if (p.turn || angle<0 || angle>=360) page.setRotation(globalThis.PDFLib.degrees(((angle+p.turn)%360+360)%360));
      keepStaticAnnotations(page);
      await drawSignature(out,page,p,images);
      out.addPage(page);
    }
    out.setTitle(basename);
    addBookmarks(out, ordered);
    if (layers.all.length) out.catalog.set(nameKey('OCProperties'), out.context.obj({
      OCGs:layers.all, D:{BaseState:'ON', OFF:layers.off, Order:layers.all}
    }));
    const bytes = await out.save({updateFieldAppearances: false});
    downloadUrl = URL.createObjectURL(new Blob([bytes], {type:'application/pdf'}));
    download.href = downloadUrl; download.download = `${basename}.pdf`; download.hidden = false;
    $('open-help').hidden = false;
    $('open-pdf').href = downloadUrl;
    $('size').textContent = formatSize(bytes.length);
    download.click();
    if (!extract) draft.exported();
    text(`PDF prêt : ${ordered.length} page${plural(ordered.length)}. Si le téléchargement ne démarre pas, utilise « Télécharger à nouveau ».`);
  } catch (err) {
    text(`Impossible de créer le PDF : ${err.message || 'erreur de lecture'}.`);
  } finally { busy = false; showPages(); (extract ? $('extract') : save).focus(); }
}
input.addEventListener('change', () => { const files = [...input.files]; input.value = ''; void addFiles(files); });
const drop = $('drop-zone');
drop.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); if (!busy) drop.classList.add('is-drop'); } });
drop.addEventListener('dragleave', () => drop.classList.remove('is-drop'));
drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('is-drop'); void addFiles([...e.dataTransfer.files]); });
list.addEventListener('pointerdown', e => {
  const grip = e.target.closest('.drag-grip,.select'), row = grip?.closest('li');
  if (busy || !row || e.button !== 0 || e.pointerType==='touch') return;
  e.preventDefault();
  dragging = {x:e.clientX,y:e.clientY,id:Number(row.dataset.id), pointer:e.pointerId};
  grip.setPointerCapture(e.pointerId);
});
list.addEventListener('pointermove', e => {
  if (e.pointerId !== dragging?.pointer) return;
  if (!dragging.active && Math.hypot(e.clientX-dragging.x,e.clientY-dragging.y)<5) return;
  if (!dragging.active) {
    dragging.active=true;
    rowFor(dragging.id)?.classList.add('moving');
    requestAnimationFrame(scrollDrag);
  }
  dragging.x=e.clientX;
  dragging.y=e.clientY;
});
function scrollDrag() {
  if (!dragging?.active) return;
  const e={clientX:dragging.x,clientY:dragging.y};
  requestAnimationFrame(scrollDrag);
  const bounds = list.getBoundingClientRect();
  if (e.clientX >= bounds.left && e.clientX <= bounds.right) {
    if (e.clientY < bounds.top + 24) list.scrollTop -= 9;
    if (e.clientY > bounds.bottom - 24) list.scrollTop += 9;
  }
  const target = document.elementFromPoint(e.clientX, e.clientY)?.closest('#pages > li');
  for (const row of list.children) row.classList.toggle('drag-target', row === target);
}
function finishDrag(e) {
  if (e.pointerId !== dragging?.pointer) return;
  const {id:source,active} = dragging;
  rowFor(source)?.classList.remove('moving');
  dragging = null;
  list.querySelector('.drag-target')?.classList.remove('drag-target');
  if (!active || e.type !== 'pointerup') return;
  const id = Number(document.elementFromPoint(e.clientX, e.clientY)?.closest('#pages > li')?.dataset.id);
  move(source, pages.findIndex(p => p.id === id));
}
for (const type of ['pointerup','pointercancel','lostpointercapture']) list.addEventListener(type, finishDrag);
for (const type of ['dragover','drop']) document.addEventListener(type, e => { if (!e.dataTransfer.types.includes('Files') || e.defaultPrevented) return;
  e.preventDefault();
  if (type === 'drop') void addFiles([...e.dataTransfer.files]); });
clear.addEventListener('click', () => {
  historyStack.length=0; marked.clear();
  anchor=null; keepOriginal=fileTitles=true;
  signature?.cancel();
  draft.discard();
  $('dismiss').click();
  selected = null; pages = []; invalidateDownload(); void showPreview();
  for (const doc of documents) release(doc);
  showPages(); input.focus(); text('Tous les PDF ont été retirés de l’outil.');
});
$('filename').addEventListener('input', ()=>{invalidateDownload();checkpoint();});
save.addEventListener('click', () => void exportPDF());
async function boot() {
  if (!$("draft")) {showPages();return;}
  busy=true;
  showPages();
  try {
    await signature?.restore();
    const saved=await draft.restore();
    busy=false;
    if (saved) {
      await addFiles(saved.files,saved);
      text('Brouillon restauré après actualisation.');
    }
  } catch {
    busy=false;
    pages=[]; selected=null;
    for (const doc of documents) release(doc);
    draft.failed();
    warn('Stockage local inaccessible ou brouillon illisible. Vérifie les documents avant de continuer.');
  }
  showPages();
}
window.addEventListener('erap-logout',draft.discard);
void boot();

// Une seule signature mémorisée par compte et par origine, hors du brouillon.
const owner = window.frameElement?.dataset.owner || 'standalone';
async function vault(action) {
  const db = await new Promise((resolve,reject)=>{
    const request=indexedDB.open('erap-signatures',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('images');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=request.onblocked=()=>reject(Error('Stockage indisponible'));
  });
  try {
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('images','readwrite');
      const request=action(tx.objectStore('images'));
      tx.oncomplete=()=>resolve(request.result);
      tx.onabort=()=>reject(tx.error);
    });
  } finally { db.close(); }
}
async function store(asset) {
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const data=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(JSON.stringify(asset)));
  await vault(s=>s.put({key,iv,data},owner));
}
async function load() {
  const saved=await vault(s=>s.get(owner));
  if (!saved) return;
  const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:saved.iv},saved.key,saved.data);
  return JSON.parse(new TextDecoder().decode(bytes));
}
const $=id=>document.getElementById(id);
const clamp=(n,max)=>Math.max(0,Math.min(n,max));
function rect(stamp, width, height) {
  const w=Math.min(stamp.w,height*stamp.asset.ratio/width);
  const h=w*width/height/stamp.asset.ratio;
  return {x:clamp(stamp.x,1-w),y:clamp(stamp.y,1-h),w,h};
}

export async function drawSignature(out,page,p,images) {
  const stamp=p.stamp;
  if (!stamp) return;
  const {asset}=stamp;
  if (!images.has(asset.id)) images.set(asset.id,await out.embedPng(asset.png));
  const source=await p.doc.viewer.getPage(p.index+1);
  const rotation=page.getRotation().angle;
  const viewport=source.getViewport({scale:1,rotation});
  const {width,height}=viewport;
  const r=rect(stamp,width,height);
  // L’origine de drawImage est le coin inférieur gauche de l’image affichée.
  const [x,y]=viewport.convertToPdfPoint(r.x*width,(r.y+r.h)*height);
  page.drawImage(images.get(asset.id),{x,y,width:r.w*width/source.userUnit,
    height:r.h*height/source.userUnit,rotate:globalThis.PDFLib.degrees(rotation)});
}

export function signatureTool({current,checked,edit,warn,status,forget,locked}) {
  const modal=$('signature'), sheet=$('sheet'), overlay=$('stamp'), ink=$('ink');
  if (!modal) return;
  const ctx=ink.getContext('2d',{willReadFrequently:true});
  let remembered, pending, gesture, drawn=false, generation=0, pen=null;
  function resetInk() {
    ctx.clearRect(0,0,ink.width,ink.height);
    drawn=false;pen=null;
    $('png').value='';
    $('sign-error').textContent='';
  }
  function cancel() {
    pending=null;
    sheet.classList.remove('placing');
  }
  function show(stamp=current()?.stamp) {
    overlay.hidden=!stamp || $('preview').hidden;
    if (overlay.hidden) {overlay.querySelector('img').removeAttribute('src');return;}
    const r=rect(stamp,$('preview').width,$('preview').height);
    overlay.querySelector('img').src=stamp.asset.png;
    Object.assign(overlay.style,{left:r.x*100+'%',top:r.y*100+'%',width:r.w*100+'%',height:r.h*100+'%'});
  }
  function point(e,element) {
    const r=element.getBoundingClientRect();
    return [(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height];
  }
  ink.onpointerdown=e=>{
    const [x,y]=point(e,ink);
    pen=e.pointerId;
    ink.setPointerCapture(pen);
    ctx.strokeStyle='#162e57';ctx.lineWidth=4;ctx.lineCap='round';ctx.lineJoin='round';
    ctx.beginPath();ctx.moveTo(x*ink.width,y*ink.height);
  };
  ink.onpointermove=e=>{
    if (e.pointerId!==pen) return;
    const [x,y]=point(e,ink);
    ctx.lineTo(x*ink.width,y*ink.height);ctx.stroke();drawn=true;
  };
  ink.onlostpointercapture=()=>{pen=null;};
  $('blank').onclick=resetInk;
  async function paint(blob) {
    const token=generation;
    const image=await createImageBitmap(blob);
    try {
      if (token!==generation || !modal.open) return;
      resetInk();
      const scale=Math.min(ink.width/image.width,ink.height/image.height);
      const w=image.width*scale,h=image.height*scale;
      ctx.drawImage(image,(ink.width-w)/2,(ink.height-h)/2,w,h);
      drawn=true;
    } finally {image.close();}
  }
  $('png').onchange=async e=>{
    const file=e.target.files[0];
    if (!file) return;
    try {
      if (file.type!=='image/png' || file.size>10*1024*1024) throw Error();
      await paint(file);
    } catch { $('sign-error').textContent='Choisis un PNG lisible de 10 Mio maximum.'; }
  };
  $('sign').onclick=async()=>{
    if (locked() || !current()) return;
    cancel();
    if (document.body.classList.contains('grid')) $('grid').click();
    modal.querySelector('form').reset();
    resetInk();
    $('multiple').disabled=!checked().length;
    $('multiple').checked=!$('multiple').disabled;
    $('forget').hidden=!remembered;
    modal.showModal();
    if (remembered) {
      try {
        const img=new Image(); img.src=remembered.ink || remembered.png;
        await img.decode();
        await paint(img);
        $('remember').checked=true;
      } catch { $('sign-error').textContent='Impossible de charger la signature.'; }
    }
  };
  function capture() {
    const pixels=ctx.getImageData(0,0,ink.width,ink.height).data;
    let left=ink.width,top=ink.height,right=-1,bottom=-1;
    for (let i=0;i<pixels.length;i+=4) {
      if (!pixels[i+3]) continue;
      const x=i/4%ink.width,y=Math.floor(i/4/ink.width);
      left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x);bottom=Math.max(bottom,y);
    }
    if (right<0) throw Error('Trace ta signature ou importe un PNG.');
    const label=[$('signer').value.trim(),$('dated').checked?new Date().toLocaleDateString('fr-CA'):''].filter(Boolean).join(' · ');
    const c=document.createElement('canvas'), g=c.getContext('2d');
    const width=right-left+1,height=bottom-top+1;
    g.font='26px sans-serif';
    c.width=Math.max(width,Math.min(960,Math.ceil(g.measureText(label).width)));
    c.height=height+(label?40:0);
    g.drawImage(ink,left,top,width,height,(c.width-width)/2,0,width,height);
    if (label) {
      g.fillStyle='#162e57';g.font='26px sans-serif';g.textAlign='center';
      g.fillText(label,c.width/2,height+30,c.width);
    }
    return {id:crypto.randomUUID(),ink:ink.toDataURL(),png:c.toDataURL('image/png'),ratio:c.width/c.height};
  }
  $('forget').onclick=async()=>{
    try {
      await vault(s=>s.delete(owner));
      remembered=null;
      $('remember').checked=false;$('forget').hidden=true;
      resetInk();forget(null);show();
    } catch { $('sign-error').textContent='Suppression impossible sur cet appareil.'; }
  };
  $('place').onclick=async()=>{
    if (!drawn) { $('sign-error').textContent='Trace ta signature ou importe un PNG.';return; }
    const token=generation;
    $('place').disabled=true;
    try {
      let asset=capture();
      if ($('remember').checked) {
        if (remembered?.png===asset.png) asset=remembered;
        else {
          if (remembered && !confirm('Remplacer la signature mémorisée ? Les anciennes signatures ne seront plus restaurées.')) return;
          await store(asset);
          remembered=asset;
        }
      }
      if (token!==generation || !modal.open) return;
      pending={asset,ids:$('multiple').checked ? checked() : [current().id]};
      modal.close();
      sheet.classList.add('placing');
      status('Clique dans la page pour placer la signature. Échap pour annuler.');
    } catch { $('sign-error').textContent='Signature indisponible. Vérifie l’image ou décoche la mémorisation.'; }
    finally { $('place').disabled=false; }
  };
  modal.onclose=()=>{generation++;resetInk();$('signer').value='';};
  document.addEventListener('keydown',e=>{if (e.key==='Escape' && pending) {cancel();status('Placement annulé.');}});
  sheet.addEventListener('click',e=>{
    if (!pending || locked() || e.target!==$('preview')) return;
    const [x,y]=point(e,$('preview'));
    const {asset,ids}=pending;
    cancel();
    edit(ids,{asset,x,y,w:.24});
  });
  $('erase').onclick=()=>edit([current().id],null);
  overlay.onpointerdown=e=>{
    if (locked() || e.target===$('erase')) return;
    e.stopPropagation();
    const stamp=current().stamp;
    gesture={stamp,id:current().id,start:point(e,$('preview')),resize:e.target===$('resize')};
    overlay.setPointerCapture(e.pointerId);
  };
  overlay.onpointermove=e=>{
    if (!gesture || gesture.id!==current()?.id) return;
    const [x,y]=point(e,$('preview'));
    const {start,stamp,resize}=gesture;
    const r=rect(stamp,$('preview').width,$('preview').height);
    const dx=x-start[0],dy=y-start[1];
    gesture.next={...stamp,x:r.x,y:r.y,...(resize ? {w:Math.max(.05,clamp(r.w+dx,1))} : {x:r.x+dx,y:r.y+dy})};
    show(gesture.next);
  };
  overlay.onpointerup=()=>{
    if (gesture?.next && gesture.id===current()?.id) edit([gesture.id],gesture.next);
    gesture=null;
  };
  overlay.onpointercancel=()=>{gesture=null;show();};
  function close() {
    generation++;cancel();gesture=null;
    if (modal.open) modal.close();
    resetInk();forget(remembered?.id);
    show();
  }
  window.addEventListener('erap-close',close);
  window.addEventListener('pagehide',close);
  return {show,cancel,close,async restore(){
    try { remembered=await load(); }
    catch { warn('Mémorisation locale des signatures indisponible.'); }
  },get asset(){return remembered;}};
}

(() => {
  const link = document.getElementById('combine-pdf-link');
  const dialog = document.getElementById('fusion-pdf-dialog');
  const frame = document.getElementById('fusion-pdf-frame');
  Object.assign(dialog.style, {
    width:'100vw', height:'100dvh', maxHeight:'none', margin:'0', borderRadius:'0'
  });
  const flag='erap.open.'+location.pathname;
  const home=document.getElementById('mode-screen');
  function reopen() {
    if (home.classList.contains('hidden')) return;
    observer.disconnect();
    try { if (sessionStorage.getItem(flag)==='yes' && dialog.showModal) link.click(); } catch {}
  }
  const observer=new MutationObserver(reopen);
  link.addEventListener('click', event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !dialog.showModal) return;
    event.preventDefault();
    try {
      frame.dataset.owner = app.getActiveAccount?.()?.homeAccountId || document.getElementById('mode-user').textContent || 'demo';
    } catch { frame.dataset.owner = 'demo'; }
    if (!frame.hasAttribute('src')) frame.src = link.href;
    dialog.showModal();
    try {sessionStorage.setItem(flag,'yes');} catch {}
  });
  observer.observe(home,{attributes:true,attributeFilter:['class']});
  reopen();
  dialog.addEventListener('close', () => {
    try {sessionStorage.removeItem(flag);} catch {}
    frame.contentWindow?.dispatchEvent(new Event('erap-close'));
    link.focus();
  });
  for (const id of ['mode-logout', 'logout-btn']) {
    document.getElementById(id)?.addEventListener('click', () => {
      frame.contentWindow?.dispatchEvent(new Event('erap-logout'));
      try {
        sessionStorage.removeItem(flag);
        const prefix='erap.pdf.'+new URL(link.href).pathname+':';
        for (const key of Object.keys(sessionStorage)) if(key.startsWith(prefix)) sessionStorage.removeItem(key);
      } catch {}
      frame.removeAttribute('src');
    }, { capture: true });
  }
})();

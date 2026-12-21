(() => {
  const link = document.getElementById('combine-pdf-link');
  const dialog = document.getElementById('fusion-pdf-dialog');
  const frame = document.getElementById('fusion-pdf-frame');
  link.addEventListener('click', event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !dialog.showModal) return;
    event.preventDefault();
    if (!frame.hasAttribute('src')) frame.src = link.href;
    dialog.showModal();
  });
  dialog.addEventListener('close', () => link.focus());
  for (const id of ['mode-logout', 'logout-btn']) {
    document.getElementById(id)?.addEventListener('click', () => frame.removeAttribute('src'), { capture: true });
  }
})();

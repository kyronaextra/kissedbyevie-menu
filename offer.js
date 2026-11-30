(function() {
  const openBtn = document.getElementById('openFreeDropbox');
  const modal = document.getElementById('freeDropboxModal');
  const closeBtn = document.getElementById('closeFreeDropboxBtn');
  const backdrop = document.getElementById('closeFreeDropbox');

  function openModal() {
    if (modal) {
      modal.hidden = false;
      document.body.style.overflow = 'hidden';
    }
  }
  function closeModal() {
    if (modal) {
      modal.hidden = true;
      document.body.style.overflow = '';
    }
  }

  if (openBtn) openBtn.addEventListener('click', openModal);
  if (closeBtn) closeBtn.addEventListener('click', closeModal);
  if (backdrop) backdrop.addEventListener('click', closeModal);
  document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape' && modal && !modal.hidden) closeModal();
  });
})();

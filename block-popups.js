// Guard against double injection (all_frames + document_start).
if (!window.__playImdbPopupBlockerInstalled) {
  window.__playImdbPopupBlockerInstalled = true;

  // #1 — window.open non-remplaçable (empêche un script de le réassigner)
  try {
    Object.defineProperty(window, 'open', {
      value: function () {
        return null;
      },
      writable: false,
      configurable: false
    });
  } catch (e) {
    // Fallback si defineProperty échoue dans ce contexte
    try {
      window.open = function () {
        return null;
      };
    } catch (x) { /* ignore */ }
  }

  // Intercepte les clics sur <a target="_blank"> en phase capture
  document.addEventListener('click', function (e) {
    const target = e.target && e.target.closest && e.target.closest('a');
    if (target && target.target === '_blank') {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  // #2 — Intercepte les <form target="_blank">
  document.addEventListener('submit', function (e) {
    if (e.target && e.target.target === '_blank') {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  // #2 (retiré) — plus de monkey-patch global de Element.prototype.setAttribute :
  // trop intrusif pour le player et pour les scripts du provider.
}

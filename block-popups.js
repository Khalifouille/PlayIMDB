// #1 — window.open non-remplaçable (empêche un script de le réassigner)
try {
  Object.defineProperty(window, 'open', {
    value: function () {
      console.log('[Play IMDb] Blocked popup attempt from video provider.');
      return null;
    },
    writable: false,
    configurable: false
  });
} catch (e) {
  // Fallback si defineProperty échoue dans ce contexte
  window.open = function () {
    console.log('[Play IMDb] Blocked popup attempt from video provider.');
    return null;
  };
}

// Intercepte les clics sur <a target="_blank"> en phase capture
document.addEventListener('click', function (e) {
  const target = e.target.closest && e.target.closest('a');
  if (target && target.target === '_blank') {
    e.preventDefault();
    e.stopPropagation();
    console.log('[Play IMDb] Blocked _blank link click.');
  }
}, true);

// #2 — Intercepte les <form target="_blank">
document.addEventListener('submit', function (e) {
  if (e.target && e.target.target === '_blank') {
    e.preventDefault();
    e.stopPropagation();
    console.log('[Play IMDb] Blocked _blank form submit.');
  }
}, true);

// #2 — Neutralise setAttribute('target', '_blank') posé dynamiquement
try {
  const origSetAttr = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    if (this.tagName === 'A' && String(name).toLowerCase() === 'target' && value === '_blank') {
      console.log('[Play IMDb] Stripped target="_blank" attribute.');
      return;
    }
    return origSetAttr.call(this, name, value);
  };
} catch (e) { /* ignore */ }
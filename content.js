(function () {
  const BASE_URL = 'https://proxy.garageband.rocks/embed';

  // SVG Icons
  const playIcon = `<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>`;
  const closeIcon = `<svg viewBox="0 0 24 24"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>`;
  const newTabIcon = `<svg viewBox="0 0 24 24"><path d="M19 19H5V5h7V3H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2v-7h-2v7zM14 3v2h3.59l-9.83 9.83 1.41 1.41L19 6.41V10h2V3h-7z"/></svg>`;
  const pipIcon = `<svg viewBox="0 0 24 24"><path d="M19 7h-8v6h8V7zm2-4H3c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 16.01H3V4.98h18v14.03z"/></svg>`;

  let overlayElement = null;
  let overlayToken = 0;
  let extensionEnabled = true;
  let hasAutoPlayed = false;
  let currentImdbId = null;
  let rafId = null;
  let lastSavedImdbId = null; // #5 — évite les écritures storage redondantes

  function init() {
    chrome.storage.local.get({ enableExtension: true }, (settings) => {
      extensionEnabled = settings.enableExtension;
      handleRouteChange();
    });

    // #4 — Observer debouncé via requestAnimationFrame
    const observer = new MutationObserver(() => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        handleRouteChange();
      });
    });

    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  function handleRouteChange() {
    if (!extensionEnabled) {
      removeButton();
      return;
    }

    const info = getImdbInfo();
    const newId = info ? info.imdb_id : null;

    // #1 — détecte changement de page (SPA) OU h1 réinjecté par React
    if (newId !== currentImdbId) {
      currentImdbId = newId;
      removeButton();
      if (info) injectButton(info);
    } else if (info && !document.querySelector('.play-imdb-btn-wrapper')) {
      injectButton(info);
    }

    // #2 — play=1 robuste via URLSearchParams
    const wantsPlay = new URLSearchParams(location.search).get('play') === '1';
    if (wantsPlay && !hasAutoPlayed && info) {
      hasAutoPlayed = true;
      openPlayer(info);
    } else if (!wantsPlay) {
      hasAutoPlayed = false;
    }
  }

  function getImdbInfo() {
    const segments = window.location.pathname.split('/').filter(Boolean);
    const titleIndex = segments.indexOf('title');
    if (titleIndex === -1 || !segments[titleIndex + 1] || !segments[titleIndex + 1].startsWith('tt')) {
      return null;
    }
    const imdb_id = segments[titleIndex + 1].split('?')[0];

    let media_type = 'movie'; // default to movie
    const ogTypeElement = document.querySelector('meta[property="og:type"]');
    if (ogTypeElement && ogTypeElement.content) {
      media_type = ogTypeElement.content;
    } else if (document.body && /TV Series|Série télévisée|Série TV|TV Mini Series|Mini-série/i.test(document.body.innerText)) {
      media_type = 'video.tv_show';
    }

    return { imdb_id, media_type };
  }

  function removeButton() {
    const btn = document.querySelector('.play-imdb-btn-wrapper');
    if (btn) btn.remove();
  }

  function scrapeMovieDetails(info) {
    const h1 = document.querySelector('h1');
    if (!h1) return null;
    const titleText = h1.innerText;
    const ratingSpan = document.querySelector('[data-testid="hero-rating-bar__aggregate-rating__score"] span');
    const rating = ratingSpan ? ratingSpan.innerText.replace(/\/10$/, '') : 'N/A';
    let runtime = '';
    const inlineLists = document.querySelectorAll('ul.ipc-inline-list');
    for (const ul of inlineLists) {
      const texts = [...ul.children].map(li => li.innerText.trim());
      const rt = texts.find(t => t.match(/^\d+h( \d+m)?$|^\d+m$/));
      if (rt) {
        runtime = rt;
        break;
      }
    }
    let genre = '';
    const genreContainer = document.querySelector('[data-testid="genres"]') || document.querySelector('[data-testid="interests"]');
    if (genreContainer) {
      genre = genreContainer.querySelector('.ipc-chip__text')?.innerText || '';
    }
    if (!genre) {
      const genreLinks = [...document.querySelectorAll('a[href*="genres="]')].map(el => el.innerText.trim()).filter(Boolean);
      if (genreLinks.length > 0) genre = genreLinks[0];
    }
    let metaText = [runtime, genre].filter(Boolean).join(' • ');
    if (!metaText) metaText = 'Details unavailable';
    const posterImg = document.querySelector('.ipc-poster img');
    const posterSrc = posterImg ? posterImg.src : null;
    return {
      title: titleText,
      rating: rating,
      meta: metaText,
      imdbId: info.imdb_id,
      posterSrc: posterSrc,
      media_type: info.media_type
    };
  }

  function injectButton(info) {
    const h1 = document.querySelector('h1');
    if (!h1) return;

    const targetContainer = h1.parentElement;
    if (!targetContainer) return;
    targetContainer.classList.add('play-imdb-title-grid');

    // #5 — n'écrit dans storage que si l'ID a changé
    const movieData = scrapeMovieDetails(info);
    if (movieData && movieData.imdbId !== lastSavedImdbId) {
      lastSavedImdbId = movieData.imdbId;
      chrome.storage.local.set({ lastMovie: movieData });
    }

    const wrapper = document.createElement('div');
    wrapper.className = 'play-imdb-btn-wrapper';

    const btn = document.createElement('button');
    btn.className = 'play-imdb-btn';
    btn.setAttribute('aria-label', 'Play this title');
    btn.innerHTML = `${playIcon} PlayIMDb`;

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      openPlayer(info);
    });

    wrapper.appendChild(btn);
    targetContainer.appendChild(wrapper);
  }

  function getVideoUrl(info) {
    if (info.customUrl) return info.customUrl;
    let video_url = `${BASE_URL}/movie/${info.imdb_id}`;
    if (info.media_type === 'video.tv_show' || info.media_type === 'video.episode') {
      video_url = `${BASE_URL}/tv/${info.imdb_id}?autonext=1`;
    }
    return video_url;
  }

  function openPlayer(info) {
    if (overlayElement) return;
    overlayToken++;
    const myToken = overlayToken;

    // #3 — try/catch pour ne jamais laisser body bloqué en no-scroll
    try {
      const video_url = getVideoUrl(info);

      overlayElement = document.createElement('div');
      overlayElement.className = 'play-imdb-overlay';
      overlayElement.setAttribute('role', 'dialog');
      overlayElement.setAttribute('aria-modal', 'true');

      // Header
      const header = document.createElement('div');
      header.className = 'play-imdb-overlay-header';
      const closeBtn = document.createElement('button');
      closeBtn.className = 'play-imdb-close-btn';
      closeBtn.setAttribute('aria-label', 'Close player');
      closeBtn.innerHTML = closeIcon;
      closeBtn.addEventListener('click', closePlayer);
      header.appendChild(closeBtn);

      // Player Container
      const playerContainer = document.createElement('div');
      playerContainer.className = 'play-imdb-player-container';
      const iframe = document.createElement('iframe');
      iframe.className = 'play-imdb-iframe';
      iframe.src = video_url;
      // #7 — allow complet, pas de sandbox (provider incompatible)
      iframe.allow = 'autoplay; fullscreen; picture-in-picture; encrypted-media; clipboard-write';
      playerContainer.appendChild(iframe);

      // Footer
      const footer = document.createElement('div');
      footer.className = 'play-imdb-overlay-footer';
      if ('documentPictureInPicture' in window) {
        const pipBtn = document.createElement('button');
        pipBtn.className = 'play-imdb-pip-btn';
        pipBtn.innerHTML = `Picture-in-Picture (PiP) ${pipIcon}`;
        pipBtn.addEventListener('click', async () => {
          try {
            const pipWindow = await window.documentPictureInPicture.requestWindow({ width: 800, height: 450 });

            const style = pipWindow.document.createElement('style');
            style.textContent = `
              body { margin: 0; padding: 0; background: #000; overflow: hidden; }
              iframe { width: 100vw; height: 100vh; border: none; display: block; }
            `;
            pipWindow.document.head.appendChild(style);

            pipWindow.document.body.appendChild(iframe);

            pipWindow.addEventListener('pagehide', () => {
              if (playerContainer) {
                playerContainer.appendChild(iframe);
              }
            });

            overlayElement._pipWindow = pipWindow;
          } catch (e) {
            console.error('Failed to open PiP', e);
          }
        });
        footer.appendChild(pipBtn);
      }

      const newTabBtn = document.createElement('button');
      newTabBtn.className = 'play-imdb-new-tab-btn';
      newTabBtn.innerHTML = `Open in New Tab ${newTabIcon}`;
      newTabBtn.addEventListener('click', () => {
        chrome.runtime.sendMessage({ action: 'open_new_tab', url: video_url });
      });
      footer.appendChild(newTabBtn);

      overlayElement.appendChild(header);
      overlayElement.appendChild(playerContainer);
      overlayElement.appendChild(footer);

      // #11 — mémorise le focus précédent pour le restaurer à la fermeture
      overlayElement._previousActive = document.activeElement;

      document.body.appendChild(overlayElement);
      document.body.classList.add('play-imdb-no-scroll');
      document.documentElement.classList.add('play-imdb-player-open');

      // Force reflow
      void overlayElement.offsetWidth;
      overlayElement.classList.add('play-imdb-active');

      // Event Listeners
      overlayElement.addEventListener('click', (e) => {
        if (e.target === overlayElement) closePlayer();
      });

      document.addEventListener('keydown', handleKeyDown);
      document.addEventListener('keydown', trapFocus); // #11

      closeBtn.focus();
    } catch (err) {
      console.error('[Play IMDb] openPlayer failed:', err);
      // Nettoyage en cas d'échec
      document.body.classList.remove('play-imdb-no-scroll');
      document.documentElement.classList.remove('play-imdb-player-open');
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('keydown', trapFocus);
      if (overlayElement) {
        overlayElement.remove();
        overlayElement = null;
      }
    }
  }

  function closePlayer() {
    if (!overlayElement) return;
    const myToken = overlayToken;

    if (overlayElement._pipWindow && !overlayElement._pipWindow.closed) {
      overlayElement._pipWindow.close();
    }

    overlayElement.classList.remove('play-imdb-active');
    document.body.classList.remove('play-imdb-no-scroll');
    document.removeEventListener('keydown', handleKeyDown);
    document.removeEventListener('keydown', trapFocus); // #11

    // #11 — restaure le focus
    const prev = overlayElement._previousActive;
    if (prev && typeof prev.focus === 'function') {
      try { prev.focus(); } catch { /* ignore */ }
    }

    setTimeout(() => {
      if (overlayToken === myToken && overlayElement) {
        overlayElement.remove();
        overlayElement = null;
        document.documentElement.classList.remove('play-imdb-player-open');
      }
    }, 250);
  }

  function handleKeyDown(e) {
    if (e.key === 'Escape') {
      closePlayer();
    }
  }

  // #11 — Focus trap dans le modal
  function trapFocus(e) {
    if (e.key !== 'Tab' || !overlayElement) return;
    const f = [...overlayElement.querySelectorAll(
      'button, iframe, [href], input, [tabindex]:not([tabindex="-1"])'
    )].filter(el => el.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  // Listen for messages from popup
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'open_player') {
      try {
        const u = new URL(request.url);
        if (!['https:', 'http:'].includes(u.protocol) ||
            !u.hostname.endsWith('garageband.rocks')) {
          sendResponse({ error: 'invalid_url' });
          return;
        }
        openPlayer({ imdb_id: request.url.split('/').pop(), media_type: 'custom', customUrl: request.url });
        sendResponse({ success: true });
      } catch {
        sendResponse({ error: 'invalid_url' });
      }
    } else if (request.action === 'get_movie_info') {
      const info = getImdbInfo();
      sendResponse(info ? scrapeMovieDetails(info) : null);
    }
  });

  // Run immediately!
  init();

})();

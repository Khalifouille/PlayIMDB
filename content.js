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
  let buttonContainer = null; // conteneur h1 sur lequel la classe de grille a été posée

  const PRIMARY_LD_TYPES = ['Movie', 'TVSeries', 'TVMiniSeries', 'TVEpisode', 'TVMovie', 'TVSpecial', 'VideoGame', 'TVSeason'];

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

    const newId = getImdbIdFromUrl();

    // #1 — détecte changement de page (SPA) OU h1 réinjecté par React
    if (newId !== currentImdbId) {
      currentImdbId = newId;
      // Changement de route : on ferme le player immédiatement (sans animation)
      // pour qu'il ne reste pas au-dessus de la nouvelle page.
      if (overlayElement) closePlayer(true);
      removeButton();
      if (newId) {
        const info = getImdbInfo();
        if (info) injectButton(info);
      }
    } else if (newId && !document.querySelector('.play-imdb-btn-wrapper')) {
      const info = getImdbInfo();
      if (info) injectButton(info);
    }

    // #2 — play=1 robuste via URLSearchParams
    const wantsPlay = new URLSearchParams(location.search).get('play') === '1';
    if (wantsPlay && !hasAutoPlayed && newId) {
      const info = getImdbInfo();
      if (info) {
        hasAutoPlayed = true;
        openPlayer(info);
        // Retire play=1 de l'URL : un refresh ne rouvrira pas le player.
        try {
          const cleanUrl = new URL(location.href);
          cleanUrl.searchParams.delete('play');
          history.replaceState(history.state, '', cleanUrl.toString());
        } catch { /* ignore */ }
      }
    } else if (!wantsPlay) {
      hasAutoPlayed = false;
    }
  }

  function getImdbIdFromUrl() {
    const segments = window.location.pathname.split('/').filter(Boolean);
    const titleIndex = segments.indexOf('title');
    if (titleIndex === -1) return null;
    const segment = segments[titleIndex + 1];
    if (!segment || !/^tt\d+$/.test(segment)) return null;
    return segment;
  }

  function readJsonLdEntities() {
    const entities = [];
    const add = (value) => {
      if (!value || typeof value !== 'object') return;
      if (Array.isArray(value)) {
        value.forEach(add);
        return;
      }
      entities.push(value);
      if (Array.isArray(value['@graph'])) value['@graph'].forEach(add);
    };
    document.querySelectorAll('script[type="application/ld+json"]').forEach((script) => {
      const raw = (script.textContent || '').trim();
      if (!raw) return;
      try {
        add(JSON.parse(raw));
      } catch { /* JSON-LD invalide : ignoré */ }
    });
    return entities;
  }

  function ldTypes(entity) {
    const type = entity && entity['@type'];
    if (Array.isArray(type)) return type;
    return type ? [type] : [];
  }

  function findTitleEntity() {
    const entities = readJsonLdEntities();
    const candidates = entities.filter((entity) => ldTypes(entity).some((type) => PRIMARY_LD_TYPES.includes(type)));
    if (!candidates.length) return null;

    // 1. Entité dont l'URL/@id correspond à l'ID de la page courante
    const pageId = getImdbIdFromUrl();
    if (pageId) {
      const exact = candidates.find((entity) =>
        [entity.url, entity['@id']].some((value) => extractImdbIdFromUrl(value) === pageId)
      );
      if (exact) return exact;
    }
    // 2. Une page épisode peut contenir à la fois TVSeries et TVEpisode :
    //    on privilégie toujours TVEpisode.
    const episode = candidates.find((entity) => ldTypes(entity).includes('TVEpisode'));
    if (episode) return episode;
    return candidates[0];
  }

  function extractImdbIdFromUrl(url) {
    const match = /\/title\/(tt\d+)/.exec(String(url || ''));
    return match ? match[1] : null;
  }

  function extractEpisodeContext(entity) {
    const context = {};
    if (!entity) return context;
    const isEpisode = ldTypes(entity).includes('TVEpisode') || !!entity.partOfSeries;
    if (!isEpisode) return context;

    let series = entity.partOfSeries;
    if (Array.isArray(series)) series = series[0];
    if (typeof series === 'string') {
      const seriesId = extractImdbIdFromUrl(series);
      if (seriesId) context.seriesId = seriesId;
    } else if (series && typeof series === 'object') {
      const seriesId = extractImdbIdFromUrl(series.url) || extractImdbIdFromUrl(series['@id']);
      if (seriesId) context.seriesId = seriesId;
      if (typeof series.name === 'string' && series.name.trim()) context.seriesTitle = series.name.trim();
    }

    const season = entity.partOfSeason;
    const seasonNumber = season && typeof season === 'object' ? Number(season.seasonNumber) : NaN;
    if (Number.isFinite(seasonNumber)) context.season = seasonNumber;
    const episodeNumber = Number(entity.episodeNumber);
    if (Number.isFinite(episodeNumber)) context.episode = episodeNumber;

    return context;
  }

  // Fallback DOM si le JSON-LD de la page épisode ne contient qu'une entité
  // TVSeries (sans partOfSeries / seasonNumber / episodeNumber).
  function extractEpisodeContextFromDom(currentId) {
    const context = {};
    const linkSelectors = [
      'a[data-testid="hero-title-block__series-link"]',
      '[data-testid="hero-title-block__series-link"] a',
      'a[data-testid="breadcrumb-link"]',
      'nav[data-testid="breadcrumb"] a[href*="/title/tt"]',
      '[data-testid="breadcrumb"] a[href*="/title/tt"]'
    ];
    let seriesLink = null;
    let explicitSeriesLink = false;
    for (const selector of linkSelectors) {
      const link = document.querySelector(selector);
      if (!link) continue;
      const id = extractImdbIdFromUrl(link.getAttribute('href') || link.href);
      if (id && id !== currentId) {
        seriesLink = link;
        explicitSeriesLink = true;
        context.seriesId = id;
        break;
      }
    }
    if (!seriesLink) {
      // Dernier recours : remonter depuis le h1 vers un lien de série proche.
      const h1 = document.querySelector('h1');
      const scope = h1 && (
        h1.closest('[data-testid="hero-title-block"], section') ||
        (h1.parentElement && h1.parentElement.parentElement)
      );
      if (scope) {
        for (const link of scope.querySelectorAll('a[href*="/title/tt"]')) {
          const id = extractImdbIdFromUrl(link.getAttribute('href') || link.href);
          const text = (link.textContent || '').trim();
          if (id && id !== currentId && text.length > 0 && text.length < 80) {
            seriesLink = link;
            context.seriesId = id;
            break;
          }
        }
      }
    }
    if (!seriesLink) return {};

    const seriesTitle = (seriesLink.textContent || '').trim();
    if (seriesTitle) context.seriesTitle = seriesTitle;

    let season = null;
    let episode = null;
    const episodePattern = /^S(\d+)\s*[.\-x]\s*E(\d+)$/i;
    const candidates = document.querySelectorAll(
      '[data-testid="hero-title-block__metadata"], [data-testid="hero-title-block__metadata"] *, a, ul.ipc-inline-list li'
    );
    for (const el of candidates) {
      const text = (el.textContent || '').trim();
      if (!text || text.length > 40) continue;
      const match = episodePattern.exec(text);
      if (match) {
        season = Number(match[1]);
        episode = Number(match[2]);
        break;
      }
    }
    if (season == null || episode == null) {
      for (const el of candidates) {
        const text = (el.textContent || '').trim();
        if (!text || text.length > 160) continue;
        const match = /Season\s*(\d+)\D{1,20}Episode\s*(\d+)/i.exec(text);
        if (match) {
          season = Number(match[1]);
          episode = Number(match[2]);
          break;
        }
      }
    }
    if (season != null && episode != null && Number.isFinite(season) && Number.isFinite(episode)) {
      context.season = season;
      context.episode = episode;
    }
    // Un lien générique trouvé près du h1 ne suffit pas : sans motif SxxEyy,
    // on risque de confondre une page série avec une page épisode.
    if (!explicitSeriesLink && season == null) return {};
    return context;
  }

  function resolveMediaType(entity) {
    const types = ldTypes(entity);
    if (types.some((type) => type === 'TVSeries' || type === 'TVMiniSeries' || type === 'TVSeason')) return 'video.tv_show';
    if (types.includes('TVEpisode')) return 'video.episode';
    if (types.some((type) => type === 'Movie' || type === 'TVMovie' || type === 'TVSpecial' || type === 'VideoGame')) return 'video.movie';

    // Fallback : meta og:type (plus de lecture coûteuse de body.innerText)
    const ogType = document.querySelector('meta[property="og:type"]');
    if (ogType && ogType.content) {
      const value = ogType.content.trim();
      if (/tv_show|tv_miniseries/i.test(value)) return 'video.tv_show';
      if (/episode/i.test(value)) return 'video.episode';
      return value;
    }
    return 'movie';
  }

  function getImdbInfo() {
    const imdb_id = getImdbIdFromUrl();
    if (!imdb_id) return null;
    const entity = findTitleEntity();
    let media_type = resolveMediaType(entity);
    let context = extractEpisodeContext(entity);
    // Si le JSON-LD est incomplet (TVEpisode sans partOfSeries, page avec
    // seulement l'entité TVSeries, etc.), on complète avec le DOM.
    if (media_type !== 'video.tv_show' &&
        (!context.seriesId || context.season == null || context.episode == null)) {
      const domContext = extractEpisodeContextFromDom(imdb_id);
      if (domContext.seriesId) {
        context = { ...domContext, ...context };
        if (!context.seriesId) context.seriesId = domContext.seriesId;
        if (media_type !== 'video.episode') media_type = 'video.episode';
      }
    }
    return { imdb_id, media_type, ...context };
  }

  function removeButton() {
    if (buttonContainer) {
      buttonContainer.classList.remove('play-imdb-title-grid');
      buttonContainer = null;
    }
    const btn = document.querySelector('.play-imdb-btn-wrapper');
    if (btn) btn.remove();
  }

  function formatIsoDuration(value) {
    if (!value) return '';
    const match = /^P(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?|(\d+)D)$/i.exec(String(value).trim());
    if (!match) return '';
    const hours = Number(match[1] || 0) + Number(match[4] || 0) * 24;
    const minutes = Number(match[2] || 0);
    if (!hours && !minutes) return '';
    if (hours) return minutes ? `${hours}h ${minutes}m` : `${hours}h`;
    return `${minutes}m`;
  }

  function getGenreList(entity) {
    if (!entity || entity.genre == null) return [];
    const raw = Array.isArray(entity.genre) ? entity.genre : [entity.genre];
    return raw
      .flatMap((item) => String(item).split(','))
      .map((item) => item.trim())
      .filter(Boolean);
  }

  function getPosterUrl(entity) {
    const image = entity && entity.image;
    if (typeof image === 'string' && image.trim()) return image.trim();
    if (image && typeof image === 'object') {
      if (typeof image.url === 'string' && image.url.trim()) return image.url.trim();
      if (Array.isArray(image.url) && typeof image.url[0] === 'string') return image.url[0];
      if (typeof image.contentUrl === 'string' && image.contentUrl.trim()) return image.contentUrl.trim();
    }
    const posterImg = document.querySelector('.ipc-poster img');
    return posterImg ? posterImg.src : null;
  }

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  function scrapeMovieDetails(info) {
    const entity = findTitleEntity();
    const h1 = document.querySelector('h1');
    if (!entity && !h1) return null;
    const entityIsEpisode = !!entity && ldTypes(entity).includes('TVEpisode');
    const episodePageWithoutEpisodeEntity = info.media_type === 'video.episode' && !entityIsEpisode;

    let titleText = entity && typeof entity.name === 'string' ? entity.name.trim() : '';
    if (episodePageWithoutEpisodeEntity && h1) {
      const h1Title = h1.innerText.trim();
      if (h1Title) titleText = h1Title;
    }
    if (!titleText && h1) titleText = h1.innerText.trim();
    if (!titleText) titleText = 'Unknown';

    let rating = 'N/A';
    const aggregateRating = entity && entity.aggregateRating;
    const ratingSpan = document.querySelector('[data-testid="hero-rating-bar__aggregate-rating__score"] span');
    if (episodePageWithoutEpisodeEntity && ratingSpan) {
      rating = ratingSpan.innerText.replace(/\/10$/, '');
    } else if (aggregateRating && aggregateRating.ratingValue != null) {
      rating = String(aggregateRating.ratingValue).replace(/\/10$/, '');
    } else if (ratingSpan) {
      rating = ratingSpan.innerText.replace(/\/10$/, '');
    }

    let runtime = '';
    const isoDuration = entity && (entity.duration || (entity.partOfSeries && entity.partOfSeries.duration));
    runtime = formatIsoDuration(isoDuration);
    if (episodePageWithoutEpisodeEntity || !runtime) {
      const domRuntime = (() => {
        for (const ul of document.querySelectorAll('ul.ipc-inline-list')) {
          const texts = [...ul.children].map((li) => li.innerText.trim());
          const found = texts.find((text) => /^\d+h( \d+m)?$|^\d+m$/.test(text));
          if (found) return found;
        }
        return '';
      })();
      if (domRuntime) runtime = domRuntime;
    }
    if (!runtime) {
      for (const ul of document.querySelectorAll('ul.ipc-inline-list')) {
        const texts = [...ul.children].map((li) => li.innerText.trim());
        const found = texts.find((text) => /^\d+h( \d+m)?$|^\d+m$/.test(text));
        if (found) {
          runtime = found;
          break;
        }
      }
    }

    const genres = getGenreList(entity);
    let genre = genres[0] || '';
    if (!genre) {
      const genreContainer = document.querySelector('[data-testid="genres"]') || document.querySelector('[data-testid="interests"]');
      if (genreContainer) {
        genre = genreContainer.querySelector('.ipc-chip__text')?.innerText || '';
      }
      if (!genre) {
        const genreLinks = [...document.querySelectorAll('a[href*="genres="]')].map((el) => el.innerText.trim()).filter(Boolean);
        if (genreLinks.length > 0) genre = genreLinks[0];
      }
    }

    const context = extractEpisodeContext(entity);
    const season = info.season != null ? info.season : context.season;
    const episode = info.episode != null ? info.episode : context.episode;
    const episodeCode = season != null && episode != null ? `S${pad2(season)}E${pad2(episode)}` : '';

    let metaText = [episodeCode, runtime, genre].filter(Boolean).join(' • ');
    if (!metaText) metaText = 'Details unavailable';
    const posterSrc = getPosterUrl(entity);
    const yearMatch = entity && typeof entity.datePublished === 'string' ? /^(\d{4})/.exec(entity.datePublished) : null;

    return {
      title: titleText,
      rating: rating,
      meta: metaText,
      imdbId: info.imdb_id,
      posterSrc: posterSrc,
      media_type: info.media_type,
      year: yearMatch ? Number(yearMatch[1]) : null,
      genres: genres,
      contentRating: entity && typeof entity.contentRating === 'string' ? entity.contentRating : '',
      description: entity && typeof entity.description === 'string' ? entity.description : '',
      // Contexte série/épisode (TVEpisode)
      season: season != null ? season : null,
      episode: episode != null ? episode : null,
      seriesId: info.seriesId || context.seriesId || null,
      seriesTitle: info.seriesTitle || context.seriesTitle || null
    };
  }

  function injectButton(info) {
    const h1 = document.querySelector('h1');
    if (!h1) return;

    const targetContainer = h1.parentElement;
    if (!targetContainer) return;
    targetContainer.classList.add('play-imdb-title-grid');
    buttonContainer = targetContainer;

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
      // Re-lit les métadonnées au clic : le JSON-LD peut avoir été injecté
      // après le premier rendu de la page.
      openPlayer(getImdbInfo() || info);
    });

    wrapper.appendChild(btn);
    targetContainer.appendChild(wrapper);
  }

  function getVideoUrl(info) {
    if (info.customUrl) return info.customUrl;
    let video_url = `${BASE_URL}/movie/${info.imdb_id}`;
    if (info.media_type === 'video.tv_show' || info.media_type === 'video.episode') {
      // Pour un épisode, le provider attend l'ID de la série + la saison et
      // l'épisode en query string (et non l'ID IMDb de l'épisode).
      const tvId = info.seriesId || info.imdb_id;
      video_url = `${BASE_URL}/tv/${tvId}?autonext=1`;
      if (info.media_type === 'video.episode' && info.season != null && info.episode != null) {
        video_url += `&season=${encodeURIComponent(info.season)}&episode=${encodeURIComponent(info.episode)}`;
      }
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

  function closePlayer(immediate) {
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

    const removeOverlay = () => {
      if (overlayToken === myToken && overlayElement) {
        overlayElement.remove();
        overlayElement = null;
        document.documentElement.classList.remove('play-imdb-player-open');
      }
    };
    if (immediate) {
      removeOverlay();
    } else {
      setTimeout(removeOverlay, 250);
    }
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
        const host = u.hostname.toLowerCase();
        if (!['https:', 'http:'].includes(u.protocol) ||
            !(host === 'garageband.rocks' || host.endsWith('.garageband.rocks'))) {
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

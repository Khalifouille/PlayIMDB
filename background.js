function isAllowedEmbedUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
    const host = url.hostname.toLowerCase();
    return host === 'garageband.rocks' || host.endsWith('.garageband.rocks');
  } catch {
    return false;
  }
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action !== 'open_new_tab') return;
  if (!request.url || !isAllowedEmbedUrl(request.url)) {
    sendResponse({ error: 'invalid_url' });
    return;
  }

  const targetUrl = request.url;
  chrome.tabs.query({ url: 'https://*.garageband.rocks/*' }, (tabs) => {
    // Sans permission host sur ce domaine, la requête peut échouer :
    // on ouvre alors simplement un nouvel onglet.
    if (chrome.runtime.lastError) {
      chrome.tabs.create({ url: targetUrl });
      sendResponse({ success: true });
      return;
    }
    const existing = (tabs || []).find((tab) => tab.url === targetUrl);
    if (existing) {
      chrome.tabs.update(existing.id, { active: true });
      if (existing.windowId != null) chrome.windows.update(existing.windowId, { focused: true });
    } else {
      chrome.tabs.create({ url: targetUrl });
    }
    sendResponse({ success: true });
  });
  return true; // async sendResponse
});

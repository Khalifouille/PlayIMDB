chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'open_new_tab' && request.url) {
    chrome.tabs.query({ url: request.url }, (tabs) => {
      if (tabs.length) {
        chrome.tabs.update(tabs[0].id, { active: true });
        chrome.windows.update(tabs[0].windowId, { focused: true });
      } else {
        chrome.tabs.create({ url: request.url });
      }
      sendResponse({ success: true });
    });
    return true; // async sendResponse
  }
});
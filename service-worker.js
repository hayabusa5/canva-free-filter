chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.set({
    canvaFreeFilterEnabled: true,
    canvaFreeFilterMode: "hide"
  });
});

chrome.action.onClicked.addListener((tab) => {
  if (!tab.id || !tab.url || !tab.url.startsWith("https://www.canva.com/")) {
    return;
  }

  chrome.tabs.sendMessage(tab.id, { type: "canva-free-filter:toggle-panel" });
});

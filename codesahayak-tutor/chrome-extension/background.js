chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "ask-sahayak",
    title: "Ask Sahayak about this",
    contexts: ["selection"],
  });
  chrome.contextMenus.create({
    id: "explain-page",
    title: "Sahayak: explain this page",
    contexts: ["page"],
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  // Must open the panel synchronously inside the user gesture.
  chrome.sidePanel.open({ windowId: tab.windowId });
  const pendingAsk =
    info.menuItemId === "ask-sahayak"
      ? `Explain this to me simply:\n\n${info.selectionText}`
      : "Explain what this page / problem is about and how I should start.";
  chrome.storage.session.set({ pendingAsk });
});

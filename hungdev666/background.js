chrome.runtime.onInstalled.addListener(() => {
  console.log('SportForum Extension installed');
  
  // Store extension info in storage
  chrome.storage.local.set({
    extensionId: 'sportforum-access-extension',
    extensionVersion: '1.0',
    installed: true,
    installDate: new Date().toISOString()
  });
});

// Handle extension startup
chrome.runtime.onStartup.addListener(() => {
  console.log('SportForum Extension started');
});

// Listen for messages from content scripts
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'GET_EXTENSION_INFO') {
    sendResponse({
      id: 'sportforum-access-extension',
      version: '1.0',
      active: true
    });
  }
});

// Inject content script into all tabs when extension is installed
chrome.runtime.onInstalled.addListener(() => {
  chrome.tabs.query({}, (tabs) => {
    tabs.forEach(tab => {
      if (tab.url && (
        tab.url.startsWith('http://localhost:3000') ||
        tab.url.startsWith('https://www.fcsports.online') ||
        tab.url.startsWith('http://www.fcsports.online') ||
        tab.url.startsWith('https://yourdomain.com')
      )) {
        chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['content.js']
        }).catch(err => {
          console.log('Could not inject into tab:', tab.url);
        });
      }
    });
  });
});
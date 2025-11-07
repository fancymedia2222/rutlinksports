
(function() {
  const EXTENSION_ID = 'sportforum-access-extension';
  const EXTENSION_VERSION = '1.0';
  
  console.log('SportForum Extension Content Script Loaded');
  
  function injectExtensionInfo() {
    const script = document.createElement('script');
    script.textContent = `
      (function() {
        window.SPORTFORUM_EXTENSION = {
          id: '${EXTENSION_ID}',
          version: '${EXTENSION_VERSION}',
          active: true
        };
        
        const originalFetch = window.fetch;
        window.fetch = function(url, options = {}) {
          console.log('Fetch intercepted:', url);
          
          if (!options.headers) {
            options.headers = {};
          }
          
          if (options.headers instanceof Headers) {
            options.headers.set('X-Extension-ID', '${EXTENSION_ID}');
            options.headers.set('X-Extension-Version', '${EXTENSION_VERSION}');
          } else {
            options.headers['X-Extension-ID'] = '${EXTENSION_ID}';
            options.headers['X-Extension-Version'] = '${EXTENSION_VERSION}';
          }
          
          console.log('Headers added to fetch:', options.headers);
          return originalFetch.call(this, url, options);
        };
        
        const originalXHROpen = XMLHttpRequest.prototype.open;
        const originalXHRSend = XMLHttpRequest.prototype.send;
        
        XMLHttpRequest.prototype.open = function(method, url, async, user, password) {
          this._extensionUrl = url;
          return originalXHROpen.apply(this, arguments);
        };
        
        XMLHttpRequest.prototype.send = function(data) {
          try {
            this.setRequestHeader('X-Extension-ID', '${EXTENSION_ID}');
            this.setRequestHeader('X-Extension-Version', '${EXTENSION_VERSION}');
            console.log('XHR headers added');
          } catch (e) {
            console.warn('Could not add headers to XHR:', e);
          }
          return originalXHRSend.apply(this, arguments);
        };
        
        console.log('SportForum Extension injected into page context');
      })();
    `;
    
    (document.head || document.documentElement).appendChild(script);
    script.remove();
  }
                                              
  // Inject immediately if DOM is ready, otherwise wait
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', injectExtensionInfo);
  } else {
    injectExtensionInfo();
  }
  
  // Also inject on window load to ensure it works
  window.addEventListener('load', injectExtensionInfo);
  
  // Send message to background script to confirm extension is active
  if (chrome?.runtime?.sendMessage) {
    chrome.runtime.sendMessage({ type: 'CONTENT_SCRIPT_LOADED', url: window.location.href });
  }
})();
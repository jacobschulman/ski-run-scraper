/* Generated into the Pages build only. Source records retain their original paths and bytes. */
(() => {
  const config = window.SKI_ARCHIVE_CONFIG;
  const root = new URL('../', document.currentScript.src);
  function archiveUrl(input) {
    const original = String(input);
    const url = new URL(original, document.baseURI);
    if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname)) return original;
    const path = url.pathname.slice(root.pathname.length);
    const match = path.match(/^data\/(?:.*\/)?(\d{4}-\d{2}-\d{2})\.(?:json|ndjson)$/);
    if (!match || match[1] >= config.cutoff) return original;
    return new URL(path, config.rawBase).href + url.search + url.hash;
  }
  window.SkiArchive = { url: archiveUrl };
  const originalFetch = window.fetch.bind(window);
  window.fetch = (input, options) => {
    const request = input instanceof Request;
    const original = request ? input.url : String(input);
    const target = archiveUrl(original);
    if (target === original) return originalFetch(input, options);
    return originalFetch(request ? new Request(target, input) : target, options);
  };
  document.addEventListener('click', event => {
    const link = event.target.closest?.('a[href]');
    if (link) link.href = archiveUrl(link.href);
  }, true);
})();

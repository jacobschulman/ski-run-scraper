/* Generated into the Pages build only. Source records retain their original paths and bytes. */
(() => {
  const config = window.SKI_DATA_CONFIG;
  const root = new URL('../', document.currentScript.src);
  function repositoryUrl(input) {
    const original = String(input);
    const url = new URL(original, document.baseURI);
    if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname)) return original;
    const path = url.pathname.slice(root.pathname.length);
    if (!/^data\/.*\.(?:json|ndjson)$/.test(path) || path === 'data/manifest.json') return original;
    return new URL(path, config.dataBase).href + url.search + url.hash;
  }
  window.SkiData = { url: repositoryUrl };
  const originalFetch = window.fetch.bind(window);
  window.fetch = (input, options) => {
    const request = input instanceof Request;
    const original = request ? input.url : String(input);
    const target = repositoryUrl(original);
    if (target === original) return originalFetch(input, options);
    return originalFetch(request ? new Request(target, input) : target, options);
  };
  document.addEventListener('click', event => {
    const link = event.target.closest?.('a[href]');
    if (link) link.href = repositoryUrl(link.href);
  }, true);
})();

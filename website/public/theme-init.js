/* Runs render-blocking in <head> (CSP script-src 'self' compliant).
 * Color scheme follows CSS prefers-color-scheme: light / dark live with zero JS.
 * This script only:
 * 1. marks the document as JS-enabled.
 * 2. sets <html lang> before first paint: explicit /en routes stay "en", while
 *    the root "/" route selects ja/en from the browser language preference
 *    (defaulting to "en" when neither matches). */
(function () {
  try {
    var el = document.documentElement;
    el.classList.add('js');
    var path = location.pathname || '/';
    if (path === '/en' || path.indexOf('/en/') === 0) {
      el.setAttribute('lang', 'en');
      return;
    }
    var langs =
      navigator.languages && navigator.languages.length
        ? navigator.languages
        : navigator.language
          ? [navigator.language]
          : [];
    var chosen = 'en';
    for (var i = 0; i < langs.length; i++) {
      var tag = String(langs[i] || '').toLowerCase();
      if (tag === 'ja' || tag.indexOf('ja-') === 0) {
        chosen = 'ja';
        break;
      }
      if (tag === 'en' || tag.indexOf('en-') === 0) {
        chosen = 'en';
        break;
      }
    }
    el.setAttribute('lang', chosen);
  } catch (e) {
    /* no-op: lang falls back to static document attribute */
  }
})();

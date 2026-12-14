// Runs before the first paint (a classic, blocking script; no inline code,
// the Content-Security-Policy forbids it). Applies the theme and language
// remembered on this device. src/ui/prefs.ts uses the same keys.
(function () {
  'use strict';
  var root = document.documentElement;
  try {
    var theme = window.localStorage.getItem('xq-theme');
    var lang = window.localStorage.getItem('xq-lang');
    if (theme === 'light' || theme === 'dark') {
      root.setAttribute('data-theme', theme);
    }
    if (lang === 'uz' || lang === 'en') {
      root.setAttribute('lang', lang);
    }
  } catch {
    // Storage blocked (some privacy modes): keep the defaults.
  }
})();

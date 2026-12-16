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
      // Browser chrome colour; THEME_COLORS in src/ui/prefs.ts.
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) {
        meta.setAttribute('content', theme === 'light' ? '#f4f6f9' : '#0b0f14');
      }
    }
    if (lang === 'uz' || lang === 'en') {
      root.setAttribute('lang', lang);
    }
  } catch {
    // Storage blocked (some privacy modes): keep the defaults.
  }
})();

/* Gallery sync is not needed for the first paint. Load it after the menu is usable. */
(function () {
  'use strict';
  function load(src) {
    return new Promise(function (resolve) {
      var script = document.createElement('script');
      script.src = src;
      script.onload = resolve;
      script.onerror = resolve;
      document.body.appendChild(script);
    });
  }
  function start() {
    load('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js')
      .then(function () { return load('/member-config.js'); })
      .then(function () { return load('/public-gallery.js?v=20261129-y3k-1'); });
  }
  if (window.requestIdleCallback) window.requestIdleCallback(start, {timeout: 2500});
  else window.addEventListener('load', function () { window.setTimeout(start, 800); });
})();

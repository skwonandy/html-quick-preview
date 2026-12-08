/**
 * Script injected into HTML pages shown in the preview iframe (served as /__preview/inject.js).
 * - Reloads on save notifications (SSE) and restores the scroll position
 * - Routes link clicks: navigate in the tab, open a file, or open in the external browser
 * - Reports the current page to the parent (webview) and handles back / forward / reload / navigate from it
 */
export const INJECT_SCRIPT = String.raw`(function () {
  if (window.__htmlPreviewInjected) return;
  window.__htmlPreviewInjected = true;
  if (window.parent === window) return;

  function post(msg) {
    msg.__htmlPreview = true;
    window.parent.postMessage(msg, '*');
  }

  function onLoad(fn) {
    if (document.readyState === 'complete') fn(); else window.addEventListener('load', fn);
  }

  // Chromium may skip the fragment scroll when a cross-origin iframe loads a new page,
  // so scroll to the #target ourselves.
  function scrollToHash() {
    if (!location.hash || location.hash === '#') return;
    var id;
    try { id = decodeURIComponent(location.hash.slice(1)); } catch (e) { id = location.hash.slice(1); }
    var target = document.getElementById(id) || document.getElementsByName(id)[0];
    if (target) target.scrollIntoView();
  }

  var scrollKey = '__htmlPreviewScroll:' + location.pathname + location.search;
  var saved = null;
  try {
    saved = sessionStorage.getItem(scrollKey);
    if (saved) sessionStorage.removeItem(scrollKey);
  } catch (e) {}
  if (saved) {
    onLoad(function () {
      try {
        var xy = JSON.parse(saved);
        window.scrollTo(xy[0], xy[1]);
      } catch (e) {}
    });
  } else {
    onLoad(scrollToHash);
  }

  function reloadKeepingScroll() {
    try { sessionStorage.setItem(scrollKey, JSON.stringify([window.scrollX, window.scrollY])); } catch (e) {}
    location.reload();
  }

  try {
    var events = new EventSource('/__preview/events');
    events.addEventListener('reload', reloadKeepingScroll);
  } catch (e) {}

  function notify() {
    post({ type: 'location', path: location.pathname, hash: location.hash, title: document.title });
  }
  notify();
  window.addEventListener('hashchange', function () { scrollToHash(); notify(); });
  window.addEventListener('popstate', notify);
  window.addEventListener('load', notify);

  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0) return;
    var el = e.target;
    if (el && el.nodeType !== 1) el = el.parentElement;
    var a = el && el.closest ? el.closest('a[href]') : null;
    if (!a || a.hasAttribute('download')) return;
    var raw = a.getAttribute('href') || '';
    if (raw.charAt(0) === '#' || /^\s*javascript:/i.test(raw)) return;
    var url;
    try { url = new URL(a.href, location.href); } catch (err) { return; }

    if (url.origin !== location.origin) {
      if (/^(https?|mailto|tel):$/.test(url.protocol)) {
        e.preventDefault();
        post({ type: 'external', url: url.href });
      }
      return;
    }
    if (url.pathname.indexOf('/__preview/') === 0) return;

    var p = url.pathname;
    if (/\.html?$/i.test(p) || p.charAt(p.length - 1) === '/') {
      var target = (a.getAttribute('target') || '').toLowerCase();
      if (target === '_parent' || target === '_top') {
        // Stay inside the preview instead of replacing the webview.
        e.preventDefault();
        location.href = url.href;
      } else if (target && target !== '_self') {
        // _blank and named targets open a new preview tab.
        e.preventDefault();
        post({ type: 'openNewTab', path: url.pathname + url.search + url.hash });
      }
      return;
    }
    e.preventDefault();
    post({ type: 'openFile', path: p, hash: url.hash });
  }, false);

  // Forward shortcuts to the parent so editor keybindings (Ctrl+P etc.) work while the iframe has focus.
  document.addEventListener('keydown', function (e) {
    if (!(e.ctrlKey || e.metaKey || e.altKey) && !/^F\d+$/.test(e.key)) return;
    if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      if (e.key === 'ArrowLeft') history.back(); else history.forward();
      return;
    }
    post({
      type: 'key', key: e.key, code: e.code, keyCode: e.keyCode,
      ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, shiftKey: e.shiftKey, repeat: e.repeat
    });
  }, true);

  window.addEventListener('message', function (e) {
    var d = e.data;
    if (e.source !== window.parent || !d || !d.__htmlPreview) return;
    if (d.type === 'back') history.back();
    else if (d.type === 'forward') history.forward();
    else if (d.type === 'reload') reloadKeepingScroll();
    else if (d.type === 'navigate' && typeof d.path === 'string') location.href = d.path;
  });
})();
`;

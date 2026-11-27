// Loaded synchronously in <head>, before any stylesheet paints, so there is no flash of the wrong theme.
(function () {
  try {
    var t = localStorage.getItem('paydate:theme');
    if (t !== 'light' && t !== 'dark') t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', t);
  } catch (e) {
    document.documentElement.setAttribute('data-theme', 'light');
  }
})();

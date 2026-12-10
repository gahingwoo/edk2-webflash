// Before first paint: the theme from localStorage.theme ("light" or "dark"),
// else the system setting. PatternFly's dark theme is the class
// pf-v6-theme-dark on <html>.
(function () {
  var t = null;
  try { t = localStorage.getItem('theme'); } catch (e) { /* no storage */ }
  var media = window.matchMedia('(prefers-color-scheme: dark)');
  function apply() {
    document.documentElement.classList.toggle('pf-v6-theme-dark', t === 'dark' || (t !== 'light' && media.matches));
  }
  apply();
  media.addEventListener('change', apply);
  // The moon and sun button at the end of the masthead. A click saves the
  // choice, which then wins over the system setting.
  document.addEventListener('click', function (e) {
    if (!e.target.closest('#theme-toggle')) return;
    t = document.documentElement.classList.contains('pf-v6-theme-dark') ? 'light' : 'dark';
    try { localStorage.setItem('theme', t); } catch (err) { /* no storage */ }
    apply();
  });
})();

'use strict';
(() => {
  // ---- tab tampilan (pola WAI-ARIA tabs, panah kiri/kanan)
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  const select = (tab, focus) => {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
    }
    if (focus) tab.focus();
  };
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => select(t, false));
    t.addEventListener('keydown', (e) => {
      const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (d) { e.preventDefault(); select(tabs[(i + d + tabs.length) % tabs.length], true); }
      if (e.key === 'Home') { e.preventDefault(); select(tabs[0], true); }
      if (e.key === 'End') { e.preventDefault(); select(tabs[tabs.length - 1], true); }
    });
  });

  // ---- tombol salin
  for (const b of document.querySelectorAll('.copy')) {
    b.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(b.dataset.copy);
        b.textContent = 'Tersalin';
        b.dataset.done = '';
      } catch {
        b.textContent = 'Salin manual';
      }
      setTimeout(() => { b.textContent = 'Salin'; delete b.dataset.done; }, 2200);
    });
  }

  // ---- versi & ukuran file dari rilis terbaru di GitHub (halaman tetap jalan bila gagal)
  const mb = (n) => `${Math.round(n / 1048576)} MB`;
  fetch('https://api.github.com/repos/ykswar/ssh-deck/releases/latest', { headers: { Accept: 'application/vnd.github+json' } })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((rel) => {
      const ver = String(rel.tag_name || '').replace(/^v/, '');
      if (/^\d+\.\d+\.\d+/.test(ver)) for (const el of document.querySelectorAll('[data-version]')) el.textContent = `Versi ${ver}`;
      for (const a of rel.assets || []) {
        const m = /^SSH-Deck-mac-(arm64|x64)\.dmg$/.exec(a.name);
        if (!m) continue;
        for (const el of document.querySelectorAll(`[data-size="${m[1]}"]`)) el.textContent = mb(a.size);
      }
    })
    .catch(() => {});
})();

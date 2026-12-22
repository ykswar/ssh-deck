'use strict';
(() => {
  const EN = document.documentElement.lang === 'en';
  const T = EN
    ? { copied: 'Copied', manual: 'Copy manually', copy: 'Copy', version: 'Version' }
    : { copied: 'Tersalin', manual: 'Salin manual', copy: 'Salin', version: 'Versi' };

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
        b.textContent = T.copied;
        b.dataset.done = '';
      } catch {
        b.textContent = T.manual;
      }
      setTimeout(() => { b.textContent = T.copy; delete b.dataset.done; }, 2200);
    });
  }

  // ---- pengunjung Windows: tombol Windows jadi yang utama
  if (/Windows/i.test(navigator.userAgent)) {
    const cta = document.querySelector('.hero .cta');
    const w = cta && cta.querySelector('[data-win]');
    if (w) {
      for (const b of cta.querySelectorAll('.btn')) { b.classList.toggle('btn-primary', b === w); b.classList.toggle('btn-ghost', b !== w); }
      cta.prepend(w);
    }
  }

  // ---- versi & ukuran file dari rilis terbaru di GitHub (halaman tetap jalan bila gagal)
  const mb = (n) => `${Math.round(n / 1048576)} MB`;
  fetch('https://api.github.com/repos/ykswar/ssh-deck/releases/latest', { headers: { Accept: 'application/vnd.github+json' } })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((rel) => {
      const ver = String(rel.tag_name || '').replace(/^v/, '');
      if (/^\d+\.\d+\.\d+/.test(ver)) for (const el of document.querySelectorAll('[data-version]')) el.textContent = `${T.version} ${ver}`;
      for (const a of rel.assets || []) {
        // Tombol Windows menuju halaman rilis; diarahkan ke file langsung hanya bila installer-nya memang sudah ada
        const w = /^SSH-Deck-win-(arm64|x64)-setup\.exe$/.exec(a.name);
        if (w) {
          for (const el of document.querySelectorAll(`[data-win="${w[1]}"]`)) el.href = `https://github.com/ykswar/ssh-deck/releases/latest/download/${a.name}`;
          for (const el of document.querySelectorAll(`[data-size="win-${w[1]}"]`)) el.textContent = mb(a.size);
          continue;
        }
        const m = /^SSH-Deck-mac-(arm64|x64)\.dmg$/.exec(a.name);
        if (!m) continue;
        for (const el of document.querySelectorAll(`[data-size="${m[1]}"]`)) el.textContent = mb(a.size);
      }
    })
    .catch(() => {});
})();

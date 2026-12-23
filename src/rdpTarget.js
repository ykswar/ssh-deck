'use strict';
// Menentukan spec + kredensial untuk koneksi RDP di dalam tab (dipakai mesin IronRDP dan Guacamole).

const line = (v) => String(v ?? '').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 256);

/** @returns {Promise<{spec, password, sessionId}|{error, cancelled?}>} */
async function resolveRdpTarget({ store, prompt }, connId, target, opts = {}) {
  let spec;
  let secrets = { password: '' };
  const sessionId = target && target.sessionId ? target.sessionId : null;
  if (sessionId) {
    const s = store.getSession(sessionId);
    if (!s || s.type !== 'rdp') return { error: 'Session RDP tidak ditemukan' };
    spec = { ...s };
    secrets = await store.getSecrets(s.id);
    store.touchSession(s.id);
  } else if (target && target.spec) {
    try { spec = store._clean({ ...target.spec, type: 'rdp' }); } catch (e) { return { error: e.message }; }
  } else return { error: 'Target tidak valid' };

  // NLA butuh username + password sebelum login, jadi ditanyakan di sini bila belum lengkap.
  let password = typeof opts.oncePassword === 'string' && opts.oncePassword ? opts.oncePassword : secrets.password || '';
  if (!spec.username || !password || opts.forcePrompt) {
    const canSave = !!sessionId && store.cipher.available();
    const r = await prompt({
      kind: 'rdpLogin', tabId: opts.tabId || connId, canSave, retry: !!opts.forcePrompt,
      host: spec.host, username: spec.username || '', domain: spec.domain || '',
    });
    if (!r || r.cancelled) return { error: 'Dibatalkan', cancelled: true };
    spec.username = line(r.username) || spec.username;
    spec.domain = r.domain !== undefined ? line(r.domain) : spec.domain;
    password = String(r.value || '').replace(/[\x00\r\n]/g, '').slice(0, 512);
    if (r.save && sessionId && password) {
      const cur = store.getSession(sessionId);
      if (cur && (cur.username !== spec.username || (cur.domain || '') !== (spec.domain || ''))) {
        await store.upsertSession({ ...cur, username: spec.username, domain: spec.domain });
      }
      await store.setSecret(sessionId, 'password', password);
    }
  }
  return { spec, password, sessionId };
}

module.exports = { resolveRdpTarget };

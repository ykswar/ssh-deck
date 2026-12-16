'use strict';
// Tes integrasi GuacManager ↔ guacd ↔ server RDP (FreeRDP shadow, NLA, user winuser/WinP@ss1).
// Jalankan: node test/guac.test.js   (guacd di 127.0.0.1:4822, RDP di 127.0.0.1:3389)
const assert = require('assert');
const os = require('os');
const fs = require('fs');
const path = require('path');
const net = require('net');
const {
  GuacManager, InstructionReader, toInstruction, rdpValues, splitHostPort, startGuacdDocker, findDocker,
} = require('../src/guacManager');
const { Store } = require('../src/store');

const RDP_USER = 'winuser';
const RDP_PW = 'WinP@ss1';
const cipher = { available: () => true, encrypt: (s) => Buffer.from(s).toString('base64'), decrypt: (s) => Buffer.from(s, 'base64').toString() };

function parseAll(text) {
  const r = new InstructionReader(64 << 20);
  r.push(text);
  const out = [];
  let i;
  while ((i = r.next())) out.push(i);
  return { out, rest: r.buf };
}

async function step(name, fn) {
  process.stdout.write(`• ${name} … `);
  await fn();
  console.log('OK');
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guac-test-'));
  const store = new Store(dir, cipher);
  const events = [];
  const prompts = [];
  let promptAnswer = null;
  const mgr = new GuacManager({
    emit: (ch, ...a) => events.push([ch, ...a]),
    prompt: async (req) => { prompts.push(req); return promptAnswer; },
    store,
  });
  const dataFor = (id) => events.filter((e) => e[0] === 'guac:data' && e[1] === id).map((e) => e[2]).join('');
  const waitFor = async (pred, ms = 15000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { if (pred()) return true; await new Promise((r) => setTimeout(r, 100)); }
    return false;
  };

  await step('parser: code point, surrogate, instruksi terpotong', async () => {
    const ins = toInstruction('clipboard', '1', 'héllo 😀 dunia');
    assert.strictEqual(ins, '9.clipboard,1.1,13.héllo 😀 dunia;');
    const r = new InstructionReader();
    r.push(ins.slice(0, 20));
    assert.strictEqual(r.next(), null);
    r.push(ins.slice(20) + '4.sync,3.123;');
    assert.deepStrictEqual(r.next(), ['clipboard', '1', 'héllo 😀 dunia']);
    assert.deepStrictEqual(r.next(), ['sync', '123']);
    assert.strictEqual(r.next(), null);
    const bad = new InstructionReader();
    bad.push('x.abc;');
    assert.throws(() => bad.next(), /tidak valid/);
    const bad2 = new InstructionReader();
    bad2.push('3.abc#');
    assert.throws(() => bad2.next(), /tidak valid/);
  });

  await step('rdpValues: loopback → host.docker.internal, gateway, nilai berbahaya kosong', async () => {
    const v = rdpValues({ host: '127.0.0.1', port: 3390, username: 'u', domain: 'D', screen: 'fullscreen', audio: 'off', clipboard: false, gateway: 'gw.corp:8443' },
      { password: 'p' }, { width: 1000, height: 700, dpi: 192, timezone: 'Asia/Jakarta' }, { guacdDocker: true });
    assert.strictEqual(v.hostname, 'host.docker.internal');
    assert.strictEqual(v['resize-method'], 'display-update');
    assert.strictEqual(v['disable-audio'], 'true');
    assert.strictEqual(v['disable-copy'], 'true');
    assert.strictEqual(v['ignore-cert'], '', 'default bukan abaikan sertifikat');
    assert.strictEqual(v['cert-tofu'], 'true', 'default TOFU');
    assert.strictEqual(v['gateway-hostname'], 'gw.corp');
    assert.strictEqual(v['gateway-port'], '8443');
    for (const k of ['enable-drive', 'drive-path', 'enable-sftp', 'recording-path', 'typescript-path', 'enable-printing']) assert.strictEqual(v[k], '');
    const v2 = rdpValues({ host: '127.0.0.1', screen: '1920x1080', certMode: 'strict' }, {}, { width: 1, height: 1, dpi: 96 }, { guacdDocker: false });
    assert.strictEqual(v2.hostname, '127.0.0.1');
    assert.strictEqual(v2['resize-method'], '');
    assert.strictEqual(v2['ignore-cert'], '');
    assert.strictEqual(v2['cert-tofu'], '');
    assert.strictEqual(rdpValues({ host: 'h', certMode: 'ignore' }, {}, { width: 1, height: 1, dpi: 96 }, {})['ignore-cert'], 'true');
    assert.deepStrictEqual(splitHostPort('[fe80::1]:3389', 1), { host: 'fe80::1', port: 3389 });
    assert.deepStrictEqual(splitHostPort('gw', 443), { host: 'gw', port: 443 });
  });

  await step('store: field RDP & setting guacd divalidasi', async () => {
    const s = store._clean({ type: 'rdp', host: '10.1.1.1', rdpMode: 'weird', security: 'bogus', ignoreCert: false, screen: '1280x720' });
    assert.strictEqual(s.rdpMode, 'embedded');
    assert.strictEqual(s.security, 'any');
    assert.strictEqual(s.certMode, 'strict', 'ignoreCert:false lama → strict');
    assert.strictEqual(store._clean({ type: 'rdp', host: 'h' }).certMode, 'tofu');
    assert.strictEqual(store._clean({ type: 'rdp', host: 'h', certMode: 'evil' }).certMode, 'tofu');
    assert.strictEqual(s.screen, '1280x720');
    store.updateSettings({ guacdHost: 'evil host\n;rm', guacdPort: 99999 });
    assert.strictEqual(store.data.settings.guacdHost, '127.0.0.1');
    assert.strictEqual(store.data.settings.guacdPort, 65535);
    store.updateSettings({ guacdHost: '127.0.0.1', guacdPort: 4822, guacdDocker: false });
  });

  const sess = await store.upsertSession({ type: 'rdp', name: 'Win Test', host: '127.0.0.1', port: 3389, username: RDP_USER, savePassword: true }, { password: RDP_PW });
  const opts = { width: 1024, height: 768, dpi: 96, image: ['image/png', 'image/jpeg', '../../evil'], audio: [], timezone: 'Asia/Jakarta' };

  await step('connect sukses: handshake, ready, gambar desktop, sync', async () => {
    const r = await mgr.open('c1', { sessionId: sess.id }, opts);
    assert.ok(r.ok, r.error);
    assert.ok(r.connectionId.startsWith('$'), `connection id: ${r.connectionId}`);
    assert.strictEqual(r.certFallback, true, 'guacd 1.3 tidak kenal cert-tofu → fallback dilaporkan');
    assert.strictEqual(prompts.length, 0, 'password tersimpan → tidak bertanya');
    const got = await waitFor(() => /4\.sync,/.test(dataFor('c1')) && /3\.img,|3\.png,/.test(dataFor('c1')));
    assert.ok(got, 'tidak ada img/sync dari guacd');
    const { out } = parseAll(dataFor('c1'));
    const ops = new Set(out.map((x) => x[0]));
    assert.ok(ops.has('size'), 'instruksi size');
    const size = out.find((x) => x[0] === 'size' && x[1] === '0');
    assert.ok(size, 'size layer 0');
    console.log(`\n    layar remote ${size[2]}×${size[3]}, opcode: ${[...ops].join(' ')}`);
    assert.ok(mgr.activeCount() === 1);
    const h = store.data.history.find((x) => x.kind === 'rdp');
    assert.ok(h && h.username === RDP_USER);
  });

  await step('input & sync dari client diteruskan, koneksi tetap hidup', async () => {
    const { out } = parseAll(dataFor('c1'));
    const lastSync = out.filter((x) => x[0] === 'sync').pop();
    mgr.send('c1', toInstruction('sync', lastSync[1]));
    mgr.send('c1', toInstruction('mouse', 200, 200, 0) + toInstruction('key', 0x61, 1) + toInstruction('key', 0x61, 0));
    mgr.send('c1', toInstruction('size', 1100, 700));
    mgr.send('c1', 123); // diabaikan (bukan string)
    mgr.send('nope', 'x'); // id tak dikenal diabaikan
    const before = dataFor('c1').length;
    await waitFor(() => dataFor('c1').length > before, 5000);
    assert.ok(!events.some((e) => e[0] === 'guac:closed' && e[1] === 'c1'), 'koneksi tidak boleh tertutup');
    mgr.report('c1', 'connected');
    assert.strictEqual(store.data.history.find((x) => x.kind === 'rdp').status, 'connected');
  });

  await step('disconnect bersih', async () => {
    mgr.close('c1');
    assert.strictEqual(mgr.activeCount(), 0);
    mgr.send('c1', toInstruction('nop')); // setelah tutup: aman
  });

  await step('password salah → guacd kirim error 769 (CLIENT_UNAUTHORIZED)', async () => {
    const r = await mgr.open('c2', { spec: { host: '127.0.0.1', port: 3389, username: RDP_USER } }, { ...opts, oncePassword: 'salah' });
    assert.ok(r.ok, r.error);
    const ok = await waitFor(() => /5\.error,/.test(dataFor('c2')), 20000);
    assert.ok(ok, 'tidak ada instruksi error');
    const err = parseAll(dataFor('c2')).out.find((x) => x[0] === 'error');
    console.log(`\n    guacd: "${err[1]}" kode ${err[2]} (0x${(+err[2]).toString(16)})`);
    assert.strictEqual(+err[2], 0x0301);
    await waitFor(() => events.some((e) => e[0] === 'guac:closed' && e[1] === 'c2'), 5000);
    mgr.close('c2');
  });

  await step('tanpa password tersimpan → prompt; batal → tidak connect', async () => {
    promptAnswer = { cancelled: true };
    const r = await mgr.open('c3', { spec: { host: '127.0.0.1', username: RDP_USER } }, opts);
    assert.ok(!r.ok && r.cancelled);
    const pr = prompts.pop();
    assert.strictEqual(pr.kind, 'rdpLogin');
    assert.strictEqual(pr.username, RDP_USER);
    assert.ok(!('password' in pr), 'password tidak boleh dikirim ke renderer');
    promptAnswer = { value: RDP_PW, save: false };
    const r2 = await mgr.open('c4', { spec: { host: '127.0.0.1', username: RDP_USER } }, opts);
    assert.ok(r2.ok, r2.error);
    assert.ok(await waitFor(() => /4\.sync,/.test(dataFor('c4'))));
    mgr.close('c4');
  });

  await step('session tanpa username → login lengkap ditanya, username ikut tersimpan', async () => {
    const s3 = await store.upsertSession({ type: 'rdp', name: 'NoUser', host: '127.0.0.1', savePassword: true });
    promptAnswer = { username: ` ${RDP_USER}\r\n`, domain: '', value: RDP_PW, save: true };
    const r = await mgr.open('c4b', { sessionId: s3.id }, opts);
    assert.ok(r.ok, r.error);
    const pr = prompts.pop();
    assert.strictEqual(pr.kind, 'rdpLogin');
    assert.strictEqual(pr.username, '');
    assert.ok(await waitFor(() => /4\.sync,/.test(dataFor('c4b'))), 'login dengan username dari prompt gagal');
    assert.strictEqual(store.getSession(s3.id).username, RDP_USER, 'username dibersihkan & disimpan');
    assert.strictEqual((await store.getSecrets(s3.id)).password, RDP_PW);
    mgr.close('c4b');
  });

  await step('forcePrompt + simpan password ke Keychain', async () => {
    promptAnswer = { value: RDP_PW, save: true };
    await store.setSecret(sess.id, 'password', 'lama');
    const r = await mgr.open('c5', { sessionId: sess.id }, { ...opts, forcePrompt: true });
    assert.ok(r.ok, r.error);
    assert.strictEqual((await store.getSecrets(sess.id)).password, RDP_PW);
    mgr.close('c5');
  });

  await step('ukuran tetap dari session (1280×720) dipakai, bukan ukuran tab', async () => {
    const s2 = await store.upsertSession({ type: 'rdp', name: 'Fixed', host: '127.0.0.1', username: RDP_USER, screen: '1280x720', savePassword: true }, { password: RDP_PW });
    const r = await mgr.open('c6', { sessionId: s2.id }, { ...opts, width: 3000, height: 2000 });
    assert.ok(r.ok, r.error);
    assert.strictEqual(r.size.width, 1280);
    assert.strictEqual(r.size.height, 720);
    mgr.close('c6');
  });

  await step('sertifikat "wajib valid" menolak sertifikat self-signed server', async () => {
    const s4 = await store.upsertSession({ type: 'rdp', name: 'Strict', host: '127.0.0.1', username: RDP_USER, certMode: 'strict', savePassword: true }, { password: RDP_PW });
    const r = await mgr.open('c6b', { sessionId: s4.id }, opts);
    assert.ok(r.ok, r.error);
    assert.strictEqual(r.certFallback, false);
    assert.ok(await waitFor(() => /5\.error,/.test(dataFor('c6b')), 20000), 'harus error');
    const err = parseAll(dataFor('c6b')).out.find((x) => x[0] === 'error');
    console.log(`\n    strict: "${err[1]}" kode 0x${(+err[2]).toString(16)}`);
    mgr.close('c6b');
  });

  await step('connId & ukuran divalidasi', async () => {
    const r = await mgr.open('../../bad id', { sessionId: sess.id }, opts);
    assert.ok(!r.ok);
    const r2 = await mgr.open('c7', { spec: { host: 'bad host;x' } }, opts);
    assert.ok(!r2.ok && /tidak valid/.test(r2.error));
  });

  await step('guacd mati → code GUACD_DOWN', async () => {
    store.updateSettings({ guacdPort: 4999 });
    const r = await mgr.open('c8', { sessionId: sess.id }, opts);
    assert.ok(!r.ok);
    assert.strictEqual(r.code, 'GUACD_DOWN');
    const chk = await mgr.checkGuacd();
    assert.ok(!chk.ok);
    store.updateSettings({ guacdPort: 4822 });
    assert.ok((await mgr.checkGuacd()).ok);
  });

  await step('server palsu yang bukan guacd → gagal rapi', async () => {
    const fake = net.createServer((c) => { c.write('HTTP/1.1 400 Bad Request\r\n\r\n'); });
    await new Promise((r) => fake.listen(4998, '127.0.0.1', r));
    store.updateSettings({ guacdPort: 4998 });
    const r = await mgr.open('c9', { sessionId: sess.id }, opts);
    assert.ok(!r.ok && /tidak valid/.test(r.error), r.error);
    fake.close();
    store.updateSettings({ guacdPort: 4822 });
  });

  await step('startGuacdDocker dengan docker palsu: argumen tetap, PATH diset', async () => {
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'fakedocker-'));
    const logf = path.join(bin, 'calls.log');
    const fakeDocker = path.join(bin, 'docker');
    fs.writeFileSync(fakeDocker, `#!/bin/sh\necho "$@" >> ${logf}\necho "PATH=$PATH" >> ${logf}\ncase "$1" in\n  info) echo 27.0.0;;\n  container) exit 1;;\n  run) echo abc123;;\nesac\n`, { mode: 0o755 });
    assert.strictEqual(findDocker(['/nope/docker', fakeDocker]), fakeDocker);
    const steps = [];
    const r = await startGuacdDocker({ docker: fakeDocker, port: 4822, onProgress: (m) => steps.push(m) });
    assert.ok(r.ok, JSON.stringify(r));
    const log = fs.readFileSync(logf, 'utf8');
    assert.ok(log.includes('run -d --name sshdeck-guacd --restart unless-stopped -p 127.0.0.1:4822:4822 guacamole/guacd:1.6.0'), log);
    assert.ok(log.includes(`PATH=${bin}:`), 'PATH diawali folder docker');
    const r2 = await startGuacdDocker({ docker: null });
    assert.strictEqual(r2.code, 'NO_DOCKER');
  });

  console.log('\nSEMUA TES GUACAMOLE LULUS');
  process.exit(0);
})().catch((e) => { console.error('\nGAGAL:', e && e.stack || e); process.exit(1); });

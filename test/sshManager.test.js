'use strict';
// Tes integrasi SshManager + Store terhadap sshd lokal (127.0.0.1:2222).
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { Store } = require('../src/store');
const { SshManager } = require('../src/sshManager');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sshdeck-'));
const cipher = {
  available: () => true,
  encrypt: (s) => 'ENC:' + Buffer.from(s).toString('base64'),
  decrypt: (s) => Buffer.from(s.slice(4), 'base64').toString(),
};
const store = new Store(path.join(tmp, 'data'), cipher);
const events = [];
let answers = [];
const prompts = [];
const mgr = new SshManager({
  emit: (ch, ...a) => events.push([ch, ...a]),
  prompt: async (req) => {
    prompts.push(req);
    const fn = answers.shift();
    if (!fn) throw new Error('Prompt tak terduga: ' + JSON.stringify(req));
    return fn(req);
  },
  store,
  logDir: path.join(tmp, 'logs'),
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const output = (tab) => events.filter((e) => e[0] === 'ssh:data' && e[1] === tab).map((e) => e[2]).join('');
async function waitFor(fn, ms = 8000) {
  const t = Date.now();
  while (Date.now() - t < ms) { if (fn()) return; await wait(50); }
  throw new Error('waitFor timeout');
}
const step = (m) => console.log('✔', m);
// meniru handler IPC di main.js
const conn = (...a) => mgr.connect(...a).catch((e) => ({ ok: false, error: e.message }));

(async () => {
  // 1. password session: host key prompt + password salah lalu benar + simpan
  const s1 = await store.upsertSession({ name: 'Test PW', host: '127.0.0.1', port: 2222, username: 'tester', authType: 'password', logging: true, savePassword: true });
  answers = [
    (r) => { assert.strictEqual(r.kind, 'hostkey'); assert.ok(!r.changed); assert.match(r.fingerprint, /^SHA256:/); return { accept: true }; },
    (r) => { assert.strictEqual(r.kind, 'password'); assert.ok(r.canSave); return { value: 'wrong', save: false }; },
    (r) => { assert.strictEqual(r.kind, 'password'); assert.match(r.title, /salah/); return { value: 'S3cret!pw', save: true }; },
  ];
  let res = await conn('tab1', { sessionId: s1.id }, { cols: 100, rows: 30 });
  assert.deepStrictEqual(res, { ok: true });
  assert.strictEqual(answers.length, 0);
  assert.ok(store.getKnownHost('127.0.0.1:2222'));
  assert.strictEqual((await store.getSecrets(s1.id)).password, 'S3cret!pw');
  step('password auth + retry + host key accept + simpan password');

  mgr.write('tab1', 'echo hello-$((40+2)); printf "\\033[31mRED\\033[0m\\n"\r');
  await waitFor(() => /hello-42/.test(output('tab1')));
  mgr.resize('tab1', 140, 40);
  mgr.write('tab1', 'stty size\r');
  await waitFor(() => /40 140/.test(output('tab1')));
  step('shell I/O + resize');

  // 2. SFTP di koneksi yang sama
  const home = await mgr.sftpRealpath('tab1', '.');
  assert.strictEqual(home, '/home/tester');
  const local = path.join(tmp, 'up');
  fs.mkdirSync(path.join(local, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(local, 'a.txt'), 'A'.repeat(1000));
  fs.writeFileSync(path.join(local, 'sub', 'b.bin'), Buffer.alloc(3 * 1024 * 1024, 7));
  const single = path.join(tmp, 'single.txt');
  fs.writeFileSync(single, 'single-file');
  const up = await mgr.sftpUpload('tab1', [local, single], home);
  assert.ok(up.every((x) => x.ok), JSON.stringify(up));
  let ls = await mgr.sftpList('tab1', home);
  assert.ok(ls.items.find((x) => x.name === 'up' && x.isDir));
  assert.ok(ls.items.find((x) => x.name === 'single.txt' && !x.isDir && x.size === 11));
  const sub = await mgr.sftpList('tab1', home + '/up/sub');
  assert.strictEqual(sub.items[0].size, 3 * 1024 * 1024);
  const prog = events.filter((e) => e[0] === 'transfer:progress').map((e) => e[1]);
  assert.ok(prog.some((p) => p.state === 'done' && p.direction === 'up' && p.total === 1000 + 3 * 1024 * 1024));
  step('SFTP upload file + folder rekursif + progress');

  await mgr.sftpMkdir('tab1', home + '/newdir');
  await mgr.sftpRename('tab1', home + '/single.txt', home + '/newdir/renamed.txt');
  const dl = path.join(tmp, 'dl');
  fs.mkdirSync(dl);
  const down = await mgr.sftpDownload('tab1', [{ path: home + '/up', isDir: true }, { path: home + '/newdir/renamed.txt', isDir: false }], dl);
  assert.ok(down.every((x) => x.ok), JSON.stringify(down));
  assert.strictEqual(fs.readFileSync(path.join(dl, 'up', 'sub', 'b.bin')).length, 3 * 1024 * 1024);
  assert.strictEqual(fs.readFileSync(path.join(dl, 'renamed.txt'), 'utf8'), 'single-file');
  const down2 = await mgr.sftpDownload('tab1', [{ path: home + '/newdir/renamed.txt', isDir: false }], dl);
  assert.ok(down2[0].localPath.endsWith('renamed (1).txt'));
  step('SFTP mkdir/rename/download rekursif + nama unik');

  await mgr.sftpDelete('tab1', [{ path: home + '/up', isDir: true }, { path: home + '/newdir', isDir: true }]);
  ls = await mgr.sftpList('tab1', home);
  assert.ok(!ls.items.find((x) => x.name === 'up' || x.name === 'newdir'));
  step('SFTP delete rekursif');

  // 3. disconnect oleh user -> status closed + log tanpa ANSI
  mgr.disconnect('tab1');
  await waitFor(() => events.some((e) => e[0] === 'ssh:status' && e[1] === 'tab1' && e[2] === 'closed'));
  const logs = fs.readdirSync(path.join(tmp, 'logs'));
  assert.strictEqual(logs.length, 1);
  const logTxt = fs.readFileSync(path.join(tmp, 'logs', logs[0]), 'utf8');
  assert.ok(logTxt.includes('hello-42') && logTxt.includes('RED') && !logTxt.includes('\x1b'));
  step('disconnect + log file bersih dari ANSI');

  // 4. reconnect pakai password tersimpan: tanpa prompt sama sekali
  answers = [];
  res = await conn('tab1', { sessionId: s1.id }, {});
  assert.deepStrictEqual(res, { ok: true });
  mgr.disconnect('tab1', true);
  step('reconnect pakai password tersimpan + host key dikenali');

  // 5. key terenkripsi -> prompt passphrase + simpan, lalu reconnect tanpa prompt
  const s2 = await store.upsertSession({ name: 'Key enc', host: '127.0.0.1', port: 2222, username: 'tester', authType: 'key', keyPath: '/tmp/sshtest/userkey_enc', savePassword: true });
  answers = [(r) => { assert.strictEqual(r.kind, 'passphrase'); return { value: 'kpass', save: true }; }];
  res = await conn('tab2', { sessionId: s2.id }, { kind: 'sftp' });
  assert.deepStrictEqual(res, { ok: true });
  assert.strictEqual((await store.getSecrets(s2.id)).passphrase, 'kpass');
  const ls2 = await mgr.sftpList('tab2', '.');
  assert.strictEqual(ls2.path, '/home/tester');
  mgr.disconnect('tab2', true);
  answers = [];
  res = await conn('tab2', { sessionId: s2.id }, { kind: 'sftp' });
  assert.deepStrictEqual(res, { ok: true });
  mgr.disconnect('tab2', true);
  step('private key ber-passphrase + SFTP-only tab');

  // 6. quick connect (auto) dengan key tanpa passphrase
  answers = [];
  res = await conn('tab3', { quick: { host: '127.0.0.1', port: 2222, username: 'tester', keyPath: '/tmp/sshtest/userkey_plain' } }, {});
  assert.deepStrictEqual(res, { ok: true });
  mgr.disconnect('tab3', true);
  step('quick connect (auto key)');

  // 7. quick connect auto tanpa key -> fallback ke prompt password
  answers = [(r) => { assert.strictEqual(r.kind, 'password'); assert.ok(!r.canSave); return { value: 'S3cret!pw' }; }];
  res = await conn('tab4', { quick: { host: '127.0.0.1', port: 2222, username: 'tester' } }, {});
  assert.deepStrictEqual(res, { ok: true });
  mgr.disconnect('tab4', true);
  step('quick connect fallback password');

  // 8. user membatalkan prompt password
  answers = [() => ({ cancelled: true })];
  res = await conn('tab5', { quick: { host: '127.0.0.1', port: 2222, username: 'tester' } }, {});
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.error, 'Login dibatalkan');
  step('cancel login');

  // 9. host key berubah -> prompt changed, ditolak -> gagal
  store.setKnownHost('127.0.0.1:2222', { fingerprint: 'SHA256:FAKE', keyType: 'ssh-ed25519' });
  answers = [(r) => { assert.strictEqual(r.kind, 'hostkey'); assert.ok(r.changed); assert.strictEqual(r.oldFingerprint, 'SHA256:FAKE'); return { accept: false }; }];
  res = await conn('tab6', { sessionId: s1.id }, {});
  assert.strictEqual(res.ok, false);
  assert.strictEqual(store.getKnownHost('127.0.0.1:2222').fingerprint, 'SHA256:FAKE');
  step('host key berubah ditolak: ' + res.error);

  // 10. port tertutup
  answers = [];
  res = await conn('tab7', { quick: { host: '127.0.0.1', port: 2299, username: 'x' } }, {});
  assert.strictEqual(res.ok, false);
  assert.match(res.error, /ditolak/);
  step('port tertutup: ' + res.error);

  // 11. history
  const hist = store.data.history;
  assert.ok(hist.some((h) => h.status === 'closed' && h.logFile));
  assert.ok(hist.some((h) => h.status === 'failed'));
  step(`history tercatat (${hist.length} entri)`);

  // 12. export/import tanpa secret
  const g = store.upsertGroup({ name: 'Prod' });
  store.moveSession(s1.id, g.id);
  const exp = store.exportData();
  assert.ok(!JSON.stringify(exp).includes('ENC:'));
  const store2 = new Store(path.join(tmp, 'data2'), cipher);
  assert.strictEqual(store2.importData(exp), 2);
  assert.strictEqual(store2.data.groups[0].name, 'Prod');
  assert.strictEqual(store2.data.sessions.find((s) => s.name === 'Test PW').groupId, store2.data.groups[0].id);
  const pub = store.publicState();
  assert.ok(!JSON.stringify(pub).includes('ENC:'));
  assert.ok(pub.sessions.find((s) => s.id === s1.id).hasPassword);
  step('export/import + publicState tanpa secret');

  // 13. file data.json permission 600 & tidak ada password plaintext
  const raw = fs.readFileSync(path.join(tmp, 'data', 'data.json'), 'utf8');
  assert.ok(!raw.includes('S3cret!pw') && !raw.includes('kpass'));
  assert.strictEqual(fs.statSync(path.join(tmp, 'data', 'data.json')).mode & 0o777, 0o600);
  step('data.json 0600 tanpa password plaintext');

  // 14. keamanan: nama file berbahaya & path traversal
  const { safeRemoteName, insideDir } = require('../src/sshManager');
  for (const bad of ['..', '.', '../x', 'a/b', 'a\\b', 'x\0y', 'a\nb', '']) assert.strictEqual(safeRemoteName(bad), null, bad);
  assert.strictEqual(safeRemoteName('normal file.txt'), 'normal file.txt');
  assert.ok(insideDir('/tmp/a', '/tmp/a/b/c'));
  assert.ok(!insideDir('/tmp/a', '/tmp/a/../b'));
  assert.ok(!insideDir('/tmp/a', '/tmp/ab'));
  step('validasi nama file remote & insideDir');

  // 15. symlink loop di server & lokal tidak membuat rekursi tak berujung
  require('child_process').execSync("su tester -c 'mkdir -p ~/loopdir/sub && echo hi > ~/loopdir/sub/f.txt && ln -sfn .. ~/loopdir/sub/up && ln -sfn /etc ~/loopdir/etc'");
  store.clearKnownHosts();
  answers = [() => ({ accept: true })];
  res = await conn('tab8', { sessionId: s1.id }, { kind: 'sftp' });
  assert.deepStrictEqual(res, { ok: true });
  const dl2 = path.join(tmp, 'dl2'); fs.mkdirSync(dl2);
  const r15 = await mgr.sftpDownload('tab8', [{ path: '/home/tester/loopdir', isDir: true }], dl2);
  assert.ok(r15[0].ok, JSON.stringify(r15));
  assert.strictEqual(r15[0].skipped, 2);
  assert.strictEqual(fs.readFileSync(path.join(dl2, 'loopdir', 'sub', 'f.txt'), 'utf8'), 'hi\n');
  assert.ok(!fs.existsSync(path.join(dl2, 'loopdir', 'etc')));
  const lloop = path.join(tmp, 'lloop'); fs.mkdirSync(path.join(lloop, 'a'), { recursive: true });
  fs.writeFileSync(path.join(lloop, 'a', 'x.txt'), 'x'); fs.symlinkSync('..', path.join(lloop, 'a', 'back'));
  const r15b = await mgr.sftpUpload('tab8', [lloop], '/home/tester');
  assert.ok(r15b[0].ok, JSON.stringify(r15b));
  const up15 = await mgr.sftpList('tab8', '/home/tester/lloop/a');
  assert.deepStrictEqual(up15.items.map((x) => x.name), ['x.txt']);
  await mgr.sftpDelete('tab8', [{ path: '/home/tester/lloop', isDir: true }, { path: '/home/tester/loopdir', isDir: true }]);
  mgr.disconnect('tab8', true);
  step('symlink loop di server & lokal aman (dilewati)');

  // 16. injeksi CR/LF ke field RDP/SSH ditolak, startup command hasil import perlu konfirmasi
  await assert.rejects(() => store.upsertSession({ type: 'rdp', host: '10.0.0.1\r\ndrivestoredirect:s:*' }), /tidak valid/);
  const gw = await store.upsertSession({ type: 'rdp', host: '10.0.0.1', gateway: 'gw\nx' });
  assert.strictEqual(gw.gateway, 'gwx'); // baris baru dibuang, tidak bisa menyisipkan setting
  await assert.rejects(() => store.upsertSession({ type: 'rdp', host: '10.0.0.1', gateway: 'gw x' }), /tidak valid/);
  const rd = await store.upsertSession({ type: 'rdp', host: '10.0.0.1', username: 'adm\r\nalternate shell:s:cmd', domain: 'CO\nRP' });
  assert.strictEqual(rd.username, 'admalternate shell:s:cmd');
  assert.strictEqual(rd.domain, 'CORP');
  await assert.rejects(() => store.upsertSession({ host: 'evil host' }), /tidak valid/);
  const nimp = store.importData({ sessions: [{ name: 'imp', host: '127.0.0.1', port: 2222, username: 'tester', authType: 'password', startupCmd: 'echo IMPORTED-OK' }] });
  assert.strictEqual(nimp, 1);
  const imp = store.data.sessions.find((x) => x.name === 'imp');
  assert.strictEqual(imp.confirmStartup, true);
  await store.setSecret(imp.id, 'password', 'S3cret!pw');
  store.clearKnownHosts();
  answers = [() => ({ accept: true }), (r) => { assert.strictEqual(r.kind, 'confirmStartup'); assert.strictEqual(r.cmd, 'echo IMPORTED-OK'); return { accept: false }; }];
  res = await conn('tab9', { sessionId: imp.id }, {});
  assert.deepStrictEqual(res, { ok: true });
  await wait(1200);
  assert.ok(!/IMPORTED-OK\r?\n/.test(output('tab9').replace('echo IMPORTED-OK', '')), 'startup command tidak boleh jalan');
  assert.strictEqual(store.getSession(imp.id).confirmStartup, true);
  mgr.disconnect('tab9', true);
  answers = [(r) => ({ accept: true })];
  res = await conn('tab10', { sessionId: imp.id }, {});
  await waitFor(() => /IMPORTED-OK/.test(output('tab10')));
  assert.ok(!store.getSession(imp.id).confirmStartup);
  mgr.disconnect('tab10', true);
  step('injeksi CR/LF ditolak + startup command import wajib konfirmasi');

  // 17. helper Windows: nama file lokal aman & pemilihan ssh-agent
  const { localName, agentPath, WIN_OPENSSH_AGENT } = require('../src/sshManager');
  for (const [i, o] of [['a:b.txt', 'a_b.txt'], ['CON', '_CON'], ['nul.txt', '_nul.txt'], ['x. ', 'x__'], ['ok.log', 'ok.log'], ['a<b>|?*"', 'a_b_____']]) assert.strictEqual(localName(i, 'win32'), o);
  assert.strictEqual(localName('a:b', 'darwin'), 'a:b');
  assert.strictEqual(agentPath({}, 'win32', () => true), WIN_OPENSSH_AGENT);
  assert.strictEqual(agentPath({}, 'win32', () => false), null);
  assert.strictEqual(agentPath({ SSH_AUTH_SOCK: '/x' }, 'darwin'), '/x');
  assert.strictEqual(agentPath({}, 'darwin', () => true), null);
  step('Windows: nama file disanitasi, ssh-agent lewat named pipe');

  // 18. daftar tema harus sama di store, CSS, warna terminal, dan menu
  const readSrc = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  for (const t of ['dark', 'light', 'samudra', 'hutan', 'senja', 'fosfor', 'kertas']) {
    assert.ok(readSrc('renderer/styles.css').includes(`html[data-theme="${t}"]`), `CSS ${t}`);
    assert.ok(readSrc('renderer/app.js').includes(`\n    ${t}: {`), `TERM_THEMES ${t}`);
    assert.ok(readSrc('src/main.js').includes(`['${t}', `), `menu ${t}`);
    assert.ok(new RegExp(`const THEMES = .*'${t}'`).test(readSrc('src/store.js')), `store ${t}`);
  }
  step('Tema konsisten di semua lapisan');

  console.log('\nSEMUA TES LULUS');
  process.exit(0);
})().catch((e) => { console.error('GAGAL:', e); console.error('prompts:', prompts.map((p) => p.kind)); process.exit(1); });

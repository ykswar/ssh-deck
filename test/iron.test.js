'use strict';
// Tes proxy RDCleanPath (IronManager) terhadap server TLS tiruan.
const assert = require('assert');
const net = require('net');
const tls = require('tls');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { IronManager, ReactivationGate, readTlv, der, derInt, ctx } = require('../src/ironManager');
const { Store } = require('../src/store');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'iron-'));
const mkCert = (n) => {
  const k = path.join(tmp, `${n}.key`); const c = path.join(tmp, `${n}.crt`);
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', k, '-out', c, '-days', '2', '-subj', `/CN=${n}`], { stdio: 'ignore' });
  return { key: fs.readFileSync(k), cert: fs.readFileSync(c) };
};
const X224 = Buffer.from('030000130ee000000000000100080003000000', 'hex');
const request = (x = X224) => der(0x30, Buffer.concat([ctx(0, derInt(3390)), ctx(2, der(0x0c, Buffer.from('evil.example:1'))), ctx(3, der(0x0c, Buffer.from('ipc'))), ctx(6, der(0x04, x))]));
const reply = (type, val) => { const b = Buffer.from('030000130ed00000123400020008000200000000', 'hex').subarray(0, 19); b[11] = type; b.writeUInt32LE(val, 15); return b; };
const step = (m) => console.log(`✔ ${m}`);

function rdpServer(state) {
  const srv = net.createServer((s) => {
    s.on('error', () => {});
    s.once('data', (d) => {
      state.x224 = Buffer.from(d);
      s.write(state.reply);
      if (state.reply[11] !== 2 || state.plain) return;
      const t = new tls.TLSSocket(s, { isServer: true, ...state.cert });
      t.on('error', () => {});
      t.on('data', (x) => { if (x.toString() === 'bye') t.end(); else t.write(Buffer.concat([Buffer.from('echo:'), x])); });
    });
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv)));
}

(async () => {
  const cipher = { available: () => true, encrypt: (s) => Buffer.from(s).toString('base64'), decrypt: (s) => Buffer.from(s, 'base64').toString() };
  const store = new Store(path.join(tmp, 'data'), cipher);
  const events = [];
  const prompts = [];
  let answer = { accept: false };
  const m = new IronManager({ store, emit: (...a) => events.push(a), prompt: async (r) => { prompts.push(r); return answer; }, timeoutMs: 3000 });
  const a = mkCert('a'); const b = mkCert('b');
  const state = { reply: reply(2, 2), cert: a };
  const srv = await rdpServer(state);
  const { port } = srv.address();
  let n = 0;
  const wait = async (f) => { for (let i = 0; i < 200; i++) { const r = f(); if (r) return r; await new Promise((x) => setTimeout(x, 20)); } throw new Error('timeout menunggu event'); };
  const go = async (extra = {}, req = request()) => {
    const id = `t${++n}`;
    const r = await m.open(id, { spec: { name: 'x', host: '127.0.0.1', port, username: 'u', certMode: 'tofu', ...extra } }, { oncePassword: 'pw' });
    assert.ok(r.ok, r.error);
    m.send(id, new Uint8Array(req));
    return { id, r, data: () => Buffer.concat(events.filter((e) => e[0] === 'iron:data' && e[1] === id).map((e) => e[2])), closed: () => events.find((e) => e[0] === 'iron:closed' && e[1] === id) };
  };

  let c = await go();
  const res = await wait(() => c.data().length && c.data());
  const seq = readTlv(res, 0);
  const tags = []; for (let o = 0; o < seq.body.length;) { const f = readTlv(seq.body, o); tags.push(f.tag); o = f.next; }
  assert.deepStrictEqual(tags, [0xa0, 0xa6, 0xa7, 0xa9]);
  assert.ok(state.x224.equals(X224));
  assert.strictEqual(prompts.length, 0);
  step('handshake: X.224 diteruskan, TLS naik, sertifikat dikirim, tujuan dari permintaan renderer diabaikan');

  m.send(c.id, new Uint8Array(Buffer.from('halo')));
  await wait(() => c.data().toString('latin1').endsWith('echo:halo'));
  assert.strictEqual(m.activeCount(), 1);
  m.send(c.id, new Uint8Array(Buffer.from('bye')));
  await wait(c.closed); assert.strictEqual(c.closed()[2], ''); assert.strictEqual(m.activeCount(), 0);
  step('relay dua arah, tutup bersih');

  state.cert = b;
  c = await go(); await wait(c.closed);
  assert.ok(prompts[0].changed && prompts[0].rdp && prompts[0].oldFingerprint !== prompts[0].fingerprint);
  assert.match(c.closed()[2], /tidak disetujui/);
  answer = { accept: true };
  c = await go(); await wait(() => m.conns.get(c.id) && m.conns.get(c.id).state === 'relay'); m.close(c.id);
  c = await go(); await wait(() => m.conns.get(c.id) && m.conns.get(c.id).state === 'relay'); m.close(c.id);
  assert.strictEqual(prompts.length, 2);
  step('sertifikat berubah: ditolak tanpa persetujuan, diingat setelah disetujui');

  c = await go({ certMode: 'strict' }); await wait(c.closed); assert.match(c.closed()[2], /tidak valid/);
  step('mode strict menolak self-signed');

  state.reply = reply(3, 2); c = await go(); await wait(c.closed); assert.match(c.closed()[2], /kode 2/);
  state.reply = reply(2, 0); c = await go(); await wait(c.closed); assert.match(c.closed()[2], /RDP standar/);
  c = await go({}, Buffer.from('sampah')); await wait(c.closed);
  c = await go({ port: 1 }); await wait(c.closed); assert.match(c.closed()[2], /ditolak/);
  step('error negosiasi, server tanpa TLS, permintaan rusak, dan port tertutup');

  const mcs = (ch, body) => { const h = Buffer.from([3, 0, 0, 0, 2, 0xf0, 0x80, 0x68, 0, 1, ch >> 8, ch & 255, 0x70, 0x80 | (body.length >> 8), body.length & 255]); h.writeUInt16BE(h.length + body.length, 2); return Buffer.concat([h, body]); };
  const share = (type, t2 = 0) => { const b = Buffer.alloc(20); b.writeUInt16LE(20, 0); b.writeUInt16LE(0x10 | type, 2); b[14] = t2; return b; };
  const P = { mcsResp: Buffer.from('0300000c02f0807f66000000', 'hex'), deact: mcs(1003, share(6)), demand: mcs(1003, share(1)), sync: mcs(1003, share(7, 0x1f)), font: mcs(1003, share(7, 0x28)), snd: mcs(1005, Buffer.from('suara-1')), snd2: mcs(1005, Buffer.from('suara-2')), fast: Buffer.from([0, 5, 1, 2, 3]) };
  const credssp = Buffer.from('3003020106', 'hex');
  const input = Buffer.concat([P.mcsResp, P.snd, P.deact, P.snd, P.fast, P.demand, P.snd2, P.sync, P.font, P.snd]);
  const want = Buffer.concat([credssp, P.mcsResp, P.snd, P.deact, P.fast, P.demand, P.sync, P.font, P.snd, P.snd2, P.snd]);
  for (const size of [input.length, 64, 7]) { // paket utuh maupun terpotong-potong
    const g = new ReactivationGate(); const out = [...g.push(credssp)];
    for (let i = 0; i < input.length; i += size) out.push(...g.push(input.subarray(i, i + size)));
    assert.ok(Buffer.concat(out).equals(want), `potongan ${size}`);
  }
  step('paket channel ditahan selama reaktivasi, urutan & isi tetap');

  srv.close(); m.closeAll();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('\nSEMUA TES IRONRDP LULUS');
  process.exit(0);
})().catch((e) => { console.error('GAGAL', e); process.exit(1); });

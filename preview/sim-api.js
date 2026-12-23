// Simulasi window.api untuk preview SSH Deck di browser (tanpa Electron / SSH asli).
// Semua data dummy, tersimpan di memori saja (hilang saat reload).
(() => {
  const L = {};
  const on = (ch) => (fn) => { (L[ch] = L[ch] || []).push(fn); return () => { L[ch] = L[ch].filter((f) => f !== fn); }; };
  const emit = (ch, ...a) => (L[ch] || []).forEach((f) => { try { f(...a); } catch (e) { console.error(e); } });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const uid = () => Math.random().toString(36).slice(2, 10);
  const now = Date.now();
  const H = 3600000;
  const D = 24 * H;

  // ------------------------------------------------------------------ data
  const st = {
    groups: [
      { id: 'g1', name: 'Datacenter — Core', collapsed: false },
      { id: 'g2', name: 'Kantor Cabang', collapsed: false },
      { id: 'g3', name: 'Lab', collapsed: true },
    ],
    sessions: [
      { id: 's1', groupId: 'g1', name: 'core-router-01', host: 'core-rtr01.example.net', port: 22, username: 'admin', authType: 'password', savePassword: true, hasPassword: true, color: '#4f8cff', lastUsed: now - 2 * H, startupCmd: '', logging: true, notes: '' },
      { id: 's2', groupId: 'g1', name: 'backup-server', host: 'backup01.example.net', port: 22, username: 'root', authType: 'key', keyPath: '~/.ssh/id_ed25519', savePassword: true, color: '#33c27f', lastUsed: now - 3 * H, startupCmd: '', logging: false, notes: '' },
      { id: 's3', groupId: 'g1', name: 'legacy-app', host: 'legacy01.example.net', port: 22, username: 'admin', authType: 'password', savePassword: true, hasPassword: true, color: '', startupCmd: '', logging: false, notes: 'SSH dari jaringan ini sering diblok firewall' },
      { id: 's4', groupId: 'g2', name: 'Bastion Linux', host: '198.51.100.41', port: 22, username: 'opsadmin', authType: 'password', savePassword: true, hasPassword: true, color: '#f2b440', lastUsed: now - 6 * H, startupCmd: '', logging: false, notes: '' },
      { id: 's5', groupId: 'g2', name: 'Wireless controller', host: '198.51.100.10', port: 22, username: 'admin', authType: 'password', savePassword: false, color: '#f0596b', startupCmd: '', logging: false, notes: '' },
      { id: 's6', groupId: 'g3', name: 'Mac mini lab', host: '192.168.1.50', port: 22, username: 'dev', authType: 'agent', savePassword: false, color: '', startupCmd: '', logging: false, notes: '' },
      { id: 's8', groupId: 'g2', type: 'rdp', name: 'Jump Windows (RDP)', host: '198.51.100.50', port: 3389, username: 'administrator', domain: 'CORP', authType: 'password', savePassword: true, hasPassword: true, color: '#ff8a4c', screen: 'fullscreen', clipboard: true, audio: 'local', multimon: false, adminSession: false, gateway: '', rdpMode: 'embedded', security: 'any', certMode: 'tofu', logging: false, notes: '', lastUsed: now - 5 * H },
      { id: 's9', groupId: 'g1', type: 'rdp', name: 'Windows App Server', host: '192.0.2.21', port: 3389, username: 'administrator', domain: '', authType: 'password', savePassword: false, color: '', screen: '1920x1080', clipboard: true, audio: 'off', multimon: false, adminSession: true, gateway: '', rdpMode: 'embedded', security: 'any', certMode: 'tofu', logging: false, notes: '' },
      { id: 's7', groupId: null, name: 'Jump host', host: 'jump.example.net', port: 2222, username: 'ops', authType: 'key', keyPath: '~/.ssh/id_rsa', savePassword: false, color: '#b38cff', startupCmd: '', logging: false, notes: '' },
    ],
    history: [
      { id: 'h1', sessionId: 's1', name: 'core-router-01', host: 'core-rtr01.example.net', port: 22, username: 'admin', kind: 'ssh', start: now - 2 * H, connectedAt: now - 2 * H + 1500, end: now - H, status: 'closed', logFile: '/logs/core-router-01.log' },
      { id: 'h2', sessionId: 's2', name: 'backup-server', host: 'backup01.example.net', port: 22, username: 'root', kind: 'sftp', start: now - 3 * H, connectedAt: now - 3 * H + 900, end: now - 2.6 * H, status: 'closed' },
      { id: 'h3', sessionId: 's3', name: 'legacy-app', host: 'legacy01.example.net', port: 22, username: 'admin', kind: 'ssh', start: now - 4 * H, status: 'failed', error: 'No route to host', end: now - 4 * H + 3000 },
      { id: 'h5', sessionId: 's8', name: 'Jump Windows (RDP)', host: '198.51.100.50', port: 3389, username: 'CORP\\administrator', kind: 'rdp', start: now - 5 * H, connectedAt: now - 5 * H + 1200, status: 'launched' },
      { id: 'h4', sessionId: null, name: 'root@10.0.0.5', host: '10.0.0.5', port: 22, username: 'root', kind: 'ssh', start: now - D - 2 * H, connectedAt: now - D - 2 * H + 800, end: now - D - H, status: 'closed' },
    ],
    settings: {
      theme: 'system', fontSize: 13, fontFamily: 'Menlo, Monaco, "SF Mono", Consolas, "DejaVu Sans Mono", monospace', scrollback: 10000,
      copyOnSelect: true, rightClickPaste: true, keepaliveSec: 30, logAll: false, confirmClose: true, historyLimit: 500, sidebarWidth: 270, sftpPanelDefault: true,
      guacdHost: '127.0.0.1', guacdPort: 4822, guacdDocker: true, rdpHiDpi: true,
    },
    known: new Set(['core-rtr01.example.net:22', 'backup01.example.net:22', '198.51.100.41:22', '192.168.1.50:22']),
  };
  const pub = (s) => { const { secret, ...r } = s; return { ...r, hasPassword: !!s.hasPassword }; };
  const state = () => ({
    groups: clone(st.groups), sessions: st.sessions.map(pub), history: clone(st.history), settings: clone(st.settings),
    knownHostsCount: st.known.size, encryptionAvailable: true,
    logDir: '/Users/demo/Library/Application Support/SSH Deck/logs', downloadsDir: '/Users/demo/Downloads', platform: 'darwin',
  });

  // ------------------------------------------------------------------ fake filesystem per host
  const fsCache = {};
  const f = (name, size, ageH, perms = '-rw-r--r--') => ({ name, size, mtime: now - ageH * H, isDir: false, isLink: false, perms });
  const d = (name, ageH, perms = 'drwxr-xr-x') => ({ name, size: 4096, mtime: now - ageH * H, isDir: true, isLink: false, perms });
  function fsFor(host, user) {
    const key = `${user}@${host}`;
    if (fsCache[key]) return fsCache[key];
    const home = user === 'root' ? '/root' : `/home/${user}`;
    const tree = {
      '/': [d('etc', 900), d('home', 900), d('opt', 400), d('root', 50, 'drwx------'), d('tmp', 1), d('var', 900)],
      '/etc': [f('hosts', 412, 300), f('ssh_config', 1650, 800), f('crontab', 722, 900)],
      '/home': user === 'root' ? [d('installer', 100)] : [d(user, 10)],
      '/opt': [d('app', 400)],
      '/opt/app': [f('README.txt', 1200, 400)],
      '/tmp': [f('ks-script-x1.log', 2300, 30)],
      '/var': [d('log', 2)],
      '/var/log': [f('messages', 18234112, 0.2), f('secure', 412880, 0.5), f('cron', 90122, 1)],
    };
    tree[home] = [
      f('.bashrc', 3771, 960), f('.profile', 807, 960), d('.ssh', 900, 'drwx------'),
      d('backup', 70), d('logs', 1), d('scripts', 280),
      f('diag-core-rtr01-20261215.tar.gz', 343420845, 6),
      f('diag-core-rtr02-20261215.tar.gz', 324973275, 6.1),
      f('healthcheck.sh', 154673, 3000, '-rwxr-xr-x'),
      f('bgp_table_dump.txt', 5402507, 3800),
      f('netflow-export-2026-11.csv', 375501365, 3700),
    ];
    tree[`${home}/.ssh`] = [f('authorized_keys', 742, 900, '-rw-------'), f('known_hosts', 2210, 20)];
    tree[`${home}/backup`] = [f('config-20261201.tar.gz', 18234112, 340), f('config-20261208.tar.gz', 18301776, 170)];
    tree[`${home}/logs`] = [f('collector.log', 9123341, 0.1), f('upgrade.log', 77120, 200)];
    tree[`${home}/scripts`] = [f('backup.sh', 2214, 280, '-rwxr-xr-x'), f('check_bgp.py', 6320, 30, '-rwxr-xr-x')];
    fsCache[key] = { home, tree };
    return fsCache[key];
  }
  const norm = (p) => {
    const parts = [];
    for (const x of p.split('/')) { if (!x || x === '.') continue; if (x === '..') parts.pop(); else parts.push(x); }
    return `/${parts.join('/')}`;
  };
  const resolve = (fs, cwd, p) => {
    if (!p || p === '.') return cwd;
    if (p === '~') return fs.home;
    if (p.startsWith('~/')) return norm(`${fs.home}/${p.slice(2)}`);
    return norm(p.startsWith('/') ? p : `${cwd}/${p}`);
  };
  const split = (p) => { const i = p.lastIndexOf('/'); return [i <= 0 ? '/' : p.slice(0, i), p.slice(i + 1)]; };

  // ------------------------------------------------------------------ prompts
  let pseq = 0;
  const pending = {};
  const ask = (req) => new Promise((res) => { const reqId = `p${++pseq}`; pending[reqId] = res; emit('prompt:request', { reqId, ...req }); });
  const fakeFp = (host) => {
    let h = 0; for (const c of host) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    let s = ''; for (let i = 0; i < 43; i++) { h = (h * 1103515245 + 12345) >>> 0; s += abc[h % 64]; }
    return `SHA256:${s}`;
  };

  // ------------------------------------------------------------------ connections
  const conns = {};
  const addHist = (e) => { const x = { id: uid(), start: Date.now(), status: 'connecting', ...e }; st.history.unshift(x); return x; };

  async function connect(tabId, target, opts = {}) {
    const old = conns[tabId];
    if (old) old.dead = true;
    let spec;
    if (target.sessionId) spec = { ...st.sessions.find((s) => s.id === target.sessionId) };
    else spec = { name: `${target.quick.username}@${target.quick.host}`, ...target.quick, port: +target.quick.port || 22, authType: 'auto' };
    const c = { tabId, spec, kind: opts.kind || 'ssh', line: '', ready: false, dead: false, cols: opts.cols || 120 };
    conns[tabId] = c;
    const label = `${spec.username}@${spec.host}:${spec.port}`;
    const h = addHist({ sessionId: target.sessionId || null, name: spec.name, host: spec.host, port: spec.port, username: spec.username, kind: c.kind });
    const fail = (msg, code = 'failed') => { h.status = 'failed'; h.error = msg; h.end = Date.now(); emit('ssh:status', tabId, code, msg); return { ok: false, error: msg }; };

    emit('ssh:status', tabId, 'connecting', `Menghubungkan ke ${label} …`);
    await wait(450);
    if (c.dead) return { ok: false, error: 'Dibatalkan' };
    if (/legacy01/.test(spec.host)) { await wait(900); return fail('No route to host'); }
    if (/^10\.99\./.test(spec.host)) { await wait(1200); return fail(`Timeout saat menghubungkan ke ${spec.host}:${spec.port}`); }

    const hp = `${spec.host}:${spec.port}`;
    if (!st.known.has(hp)) {
      const r = await ask({ kind: 'hostkey', host: spec.host, port: spec.port, keyType: 'ssh-ed25519', fingerprint: fakeFp(spec.host), changed: false });
      if (!r || !r.accept) return fail('Host key ditolak');
      st.known.add(hp);
    }
    const sess = target.sessionId ? st.sessions.find((s) => s.id === target.sessionId) : null;
    const needPw = spec.authType === 'password' || spec.authType === 'auto';
    let pw = sess && sess.hasPassword && !opts.forcePrompt ? 'saved' : (opts.oncePassword || '');
    if (needPw) {
      for (let tries = 0; tries < 3 && !pw; tries++) {
        const r = await ask({ kind: 'password', tabId, title: tries ? `Password salah — coba lagi (${label})` : `Password untuk ${label}`, canSave: !!sess });
        if (!r || r.cancelled) return fail('Login dibatalkan');
        if (r.value === 'salah' || !r.value) continue;
        pw = r.value;
        if (r.save && sess) { sess.hasPassword = true; sess.savePassword = true; }
      }
      if (!pw) return fail('Autentikasi gagal (username/password/key salah)', 'auth-failed');
    }
    await wait(350);
    if (c.dead) return { ok: false, error: 'Dibatalkan' };
    c.ready = true;
    c.fs = fsFor(spec.host, spec.username || 'root');
    c.cwd = c.fs.home;
    h.status = 'connected'; h.connectedAt = Date.now(); c.hist = h;
    if (sess) sess.lastUsed = Date.now();
    emit('ssh:status', tabId, 'connected', `Terhubung ke ${label}`);
    if (c.kind === 'ssh') {
      out(c, `Last login: ${new Date(now - 3 * H).toString().slice(0, 24)} from 10.8.0.14\r\n`);
      if (/core-rtr|backup01/.test(spec.host)) out(c, '\x1b[90mAuthorized access only — all activity is monitored\x1b[0m\r\n');
      out(c, '\x1b[90m(Ini simulasi. Coba: ls, ll, cd, pwd, cat, df -h, uptime, clear, exit — atau ketik help)\x1b[0m\r\n');
      prompt(c);
      if (spec.startupCmd) { for (const ch of `${spec.startupCmd}\r`) write(tabId, ch); }
    }
    return { ok: true };
  }

  const out = (c, s) => { if (!c.dead) emit('ssh:data', c.tabId, s); };
  const short = (c) => (c.cwd === c.fs.home ? '~' : c.cwd.startsWith(`${c.fs.home}/`) ? `~${c.cwd.slice(c.fs.home.length)}` : c.cwd);
  const host1 = (c) => c.spec.host.split('.')[0];
  const prompt = (c) => out(c, `\x1b[1;32m${c.spec.username || 'root'}@${host1(c)}\x1b[0m:\x1b[1;34m${short(c)}\x1b[0m${c.spec.username === 'root' ? '#' : '$'} `);
  const pad = (s, n, right) => { s = String(s); return right ? s.padStart(n) : s.padEnd(n); };
  const lsDate = (ms) => { const x = new Date(ms); const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][x.getMonth()]; return `${M} ${pad(x.getDate(), 2, true)} ${pad(x.getHours(), 2, true).replace(' ', '0')}:${String(x.getMinutes()).padStart(2, '0')}`; };
  const color = (it) => (it.isDir ? `\x1b[1;34m${it.name}\x1b[0m` : it.perms.includes('x') ? `\x1b[1;32m${it.name}\x1b[0m` : /\.(tbz2|tar|gz|xz|zip)$/.test(it.name) ? `\x1b[1;31m${it.name}\x1b[0m` : it.name);

  function run(c, cmdline) {
    const [cmd, ...args] = cmdline.trim().split(/\s+/);
    const user = c.spec.username || 'root';
    const list = (p) => c.fs.tree[p];
    switch (cmd) {
      case '': break;
      case 'help': out(c, 'Perintah simulasi: ls [-la], ll, cd, pwd, cat, whoami, hostname, uptime, date, df -h, free -m, uname -a, echo, mkdir, touch, rm, clear, exit\r\n'); break;
      case 'pwd': out(c, `${c.cwd}\r\n`); break;
      case 'whoami': out(c, `${user}\r\n`); break;
      case 'hostname': out(c, `${c.spec.host}\r\n`); break;
      case 'date': out(c, `${new Date().toString().slice(0, 24)} WIB\r\n`); break;
      case 'uptime': out(c, ` ${new Date().toTimeString().slice(0, 8)} up 213 days,  4:02,  2 users,  load average: 0.41, 0.38, 0.35\r\n`); break;
      case 'uname': out(c, args.includes('-a') ? `Linux ${host1(c)} 5.14.0-427.el9.x86_64 #1 SMP PREEMPT_DYNAMIC x86_64 GNU/Linux\r\n` : 'Linux\r\n'); break;
      case 'echo': out(c, `${args.join(' ')}\r\n`); break;
      case 'clear': out(c, '\x1b[2J\x1b[3J\x1b[H'); break;
      case 'df': out(c, 'Filesystem      Size  Used Avail Use% Mounted on\r\n/dev/sda2        96G   41G   51G  45% /\r\ntmpfs           7.8G  6.7G  1.1G  86% /tmp\r\n/dev/sdb1       1.8T  1.1T  700G  62% /data\r\n'); break;
      case 'free': out(c, '               total        used        free      shared  buff/cache   available\r\nMem:           15884        9213        1180         412        5490        5931\r\nSwap:           8191         310        7881\r\n'); break;
      case 'ls': case 'll': {
        const long = cmd === 'll' || args.some((a) => /^-\w*l/.test(a));
        const all = cmd === 'll' || args.some((a) => /^-\w*a/.test(a));
        const target = resolve(c.fs, c.cwd, args.find((a) => !a.startsWith('-')) || '.');
        const items = list(target);
        if (!items) { out(c, `ls: cannot access '${target}': No such file or directory\r\n`); break; }
        const vis = items.filter((i) => all || !i.name.startsWith('.')).sort((a, b) => a.name.localeCompare(b.name));
        if (long) {
          out(c, `total ${Math.round(vis.reduce((s, i) => s + i.size, 0) / 1024)}\r\n`);
          for (const i of vis) out(c, `${i.perms}  1 ${pad(user, 6)} ${pad(user, 6)} ${pad(i.size, 10, true)} ${lsDate(i.mtime)} ${color(i)}\r\n`);
        } else out(c, `${vis.map(color).join('  ')}\r\n`);
        break;
      }
      case 'cd': {
        const t = resolve(c.fs, c.cwd, args[0] || '~');
        if (list(t)) c.cwd = t; else out(c, `bash: cd: ${args[0]}: No such file or directory\r\n`);
        break;
      }
      case 'cat': {
        if (!args[0]) break;
        const [dir, name] = split(resolve(c.fs, c.cwd, args[0]));
        const it = (list(dir) || []).find((i) => i.name === name);
        if (!it) out(c, `cat: ${args[0]}: No such file or directory\r\n`);
        else if (it.isDir) out(c, `cat: ${args[0]}: Is a directory\r\n`);
        else if (it.size > 200000) out(c, `\x1b[90m(file ${(it.size / 1048576).toFixed(1)} MB — tidak ditampilkan di simulasi)\x1b[0m\r\n`);
        else out(c, `# ${name}\r\n# isi file contoh untuk simulasi\r\nHOST=${c.spec.host}\r\nUPDATED=${new Date(it.mtime).toISOString().slice(0, 10)}\r\n`);
        break;
      }
      case 'mkdir': case 'touch': {
        if (!args[0]) break;
        const p = resolve(c.fs, c.cwd, args[0]);
        const [dir, name] = split(p);
        const items = list(dir);
        if (!items) { out(c, `${cmd}: cannot create '${args[0]}': No such file or directory\r\n`); break; }
        if (!items.some((i) => i.name === name)) {
          items.push(cmd === 'mkdir' ? d(name, 0) : f(name, 0, 0));
          if (cmd === 'mkdir') c.fs.tree[p] = [];
        }
        break;
      }
      case 'rm': {
        const a = args.filter((x) => !x.startsWith('-'))[0];
        if (!a) break;
        const p = resolve(c.fs, c.cwd, a);
        const [dir, name] = split(p);
        const items = list(dir) || [];
        const i = items.findIndex((x) => x.name === name);
        if (i < 0) out(c, `rm: cannot remove '${a}': No such file or directory\r\n`);
        else if (items[i].isDir && !args.some((x) => /r/.test(x))) out(c, `rm: cannot remove '${a}': Is a directory\r\n`);
        else { items.splice(i, 1); delete c.fs.tree[p]; }
        break;
      }
      case 'exit': case 'logout':
        out(c, 'logout\r\n');
        setTimeout(() => close(c), 150);
        return;
      case 'sudo': out(c, `[sudo] password for ${user}: \r\nSorry, sudo tidak tersedia di simulasi.\r\n`); break;
      default: out(c, `bash: ${cmd}: command not found\r\n`);
    }
    prompt(c);
  }

  function close(c) {
    if (c.dead) return;
    c.dead = true;
    c.ready = false;
    if (c.hist) { c.hist.status = 'closed'; c.hist.end = Date.now(); }
    emit('ssh:status', c.tabId, 'closed', 'Koneksi terputus');
  }

  function write(tabId, data) {
    const c = conns[tabId];
    if (!c || !c.ready || c.kind !== 'ssh') return;
    for (let i = 0; i < data.length; i++) {
      const ch = data[i];
      if (ch === '\x1b') { while (i < data.length && !/[A-Za-z~]/.test(data[i + 1] || 'A')) i++; i++; continue; }
      if (ch === '\r') { out(c, '\r\n'); const l = c.line; c.line = ''; run(c, l); continue; }
      if (ch === '\x7f') { if (c.line) { c.line = c.line.slice(0, -1); out(c, '\b \b'); } continue; }
      if (ch === '\x03') { c.line = ''; out(c, '^C\r\n'); prompt(c); continue; }
      if (ch === '\x0c') { out(c, '\x1b[2J\x1b[H'); prompt(c); out(c, c.line); continue; }
      if (ch === '\t') continue;
      if (ch >= ' ') { c.line += ch; out(c, ch); }
    }
  }

  // ------------------------------------------------------------------ SFTP
  const getC = (t) => { const c = conns[t]; if (!c || !c.ready) throw new Error('Tidak terhubung'); return c; };
  const ok = (data) => ({ ok: true, data });
  const err = (e) => ({ ok: false, error: e.message || String(e) });
  const localSizes = {};
  let tseq = 0;
  async function simTransfer(tabId, direction, name, total) {
    const t = { id: `t${++tseq}`, tabId, direction, name, transferred: 0, total, state: 'running', files: 1 };
    const steps = Math.max(6, Math.min(30, Math.round(total / 20e6)));
    for (let i = 1; i <= steps; i++) {
      await wait(110);
      t.transferred = Math.round((total * i) / steps);
      emit('transfer:progress', { ...t });
    }
    t.state = 'done';
    emit('transfer:progress', { ...t });
  }

  const sftp = {
    async list(t, p) {
      try {
        const c = getC(t);
        await wait(120);
        const path = resolve(c.fs, c.cwd, p);
        const items = c.fs.tree[path];
        if (!items) throw new Error(`No such file: ${path}`);
        return ok({ path, items: clone(items) });
      } catch (e) { return err(e); }
    },
    async realpath(t, p) { try { const c = getC(t); return ok(resolve(c.fs, c.cwd, p)); } catch (e) { return err(e); } },
    async mkdir(t, p) {
      try {
        const c = getC(t); const [dir, name] = split(p); const items = c.fs.tree[dir];
        if (items.some((i) => i.name === name)) throw new Error('Failure (sudah ada)');
        items.push(d(name, 0)); c.fs.tree[p] = []; return ok();
      } catch (e) { return err(e); }
    },
    async rename(t, a, b) {
      try {
        const c = getC(t); const [da, na] = split(a); const [db, nb] = split(b);
        const src = c.fs.tree[da]; const dst = c.fs.tree[db];
        if (!dst) throw new Error('Folder tujuan tidak ada');
        const i = src.findIndex((x) => x.name === na); const it = src.splice(i, 1)[0];
        it.name = nb; it.mtime = Date.now(); dst.push(it);
        if (it.isDir) { c.fs.tree[b] = c.fs.tree[a] || []; delete c.fs.tree[a]; }
        return ok();
      } catch (e) { return err(e); }
    },
    async remove(t, entries) {
      try {
        const c = getC(t);
        await wait(200);
        for (const e of entries) {
          const [dir, name] = split(e.path); const items = c.fs.tree[dir] || [];
          const i = items.findIndex((x) => x.name === name); if (i >= 0) items.splice(i, 1);
          delete c.fs.tree[e.path];
        }
        return ok();
      } catch (e) { return err(e); }
    },
    async chmod(t, p, mode) {
      try {
        const c = getC(t); const [dir, name] = split(p);
        const it = c.fs.tree[dir].find((x) => x.name === name);
        const s = 'rwxrwxrwx'.split('').map((ch, i) => ((mode >> (8 - i)) & 1 ? ch : '-')).join('');
        it.perms = it.perms[0] + s; return ok();
      } catch (e) { return err(e); }
    },
    async upload(t, paths, dir) {
      try {
        const c = getC(t); const res = [];
        for (const lp of paths) {
          const name = lp.split('/').pop();
          const size = localSizes[lp] ?? (Math.round(Math.random() * 80e6) + 200e3);
          await simTransfer(t, 'up', name, size);
          const items = c.fs.tree[dir];
          const i = items.findIndex((x) => x.name === name); if (i >= 0) items.splice(i, 1);
          items.push(f(name, size, 0));
          res.push({ name, ok: true });
        }
        return ok(res);
      } catch (e) { return err(e); }
    },
    async download(t, entries, dir) {
      try {
        const c = getC(t); const res = [];
        for (const e of entries) {
          const [pd, name] = split(e.path);
          const it = (c.fs.tree[pd] || []).find((x) => x.name === name);
          const total = it && !it.isDir ? it.size : 25e6;
          await simTransfer(t, 'down', name, Math.min(total, 400e6));
          res.push({ name, ok: true, localPath: `${dir}/${name}` });
        }
        return ok(res);
      } catch (e) { return err(e); }
    },
  };


  // ------------------------------------------------------------------ serial console (simulasi perangkat)
  const SIM_PORTS = [
    { portId: 'sp1', portName: 'cu.usbserial-A10KPA01', displayName: 'FT232R USB UART', vendorId: '0403', productId: '6001', serialNumber: 'A10KPA01', device: 'pa' },
    { portId: 'sp2', portName: 'cu.usbserial-1410', displayName: 'USB-Serial Controller (PL2303)', vendorId: '067b', productId: '2303', serialNumber: '', device: 'cisco' },
  ];
  const busyPorts = new Set();
  let lastPicked = null;
  const encoder = new TextEncoder();

  function makeDevice(kind, cfg, send) {
    const garbled = +cfg.baudRate !== 9600; // dua perangkat simulasi ini pakai 9600 8N1
    const o = (s) => send(encoder.encode(s));
    const junk = () => { let s = ''; for (let i = 0; i < 3; i++) s += String.fromCharCode(0x80 + Math.floor(Math.random() * 120)); return s; };
    let line = '';
    let stopped = false;
    const dev = { input() {}, brk() {}, stop() { stopped = true; } };

    if (kind === 'pa') {
      let st = 'login';
      const host = 'PA-3220';
      const pr = () => o(st === 'conf' ? `admin@${host}(active)# ` : `admin@${host}(active)> `);
      const ok = (s) => o(s.replace(/\n/g, '\r\n'));
      const cmd = (c) => {
        const t = c.trim().replace(/\s+/g, ' ');
        if (st === 'conf') {
          if (t === 'exit' || t === 'quit') { ok('Exiting configuration mode\n'); st = 'op'; }
          else if (t === 'commit') { ok('Commit job 1847 is in progress. Use Ctrl+C to return to command prompt\n.....55%..........100%\nConfiguration committed successfully\n'); }
          else if (t === 'show deviceconfig system hostname' || t === 'show') ok(`hostname ${host};\n`);
          else if (t === '') { /* nothing */ } else if (t.startsWith('set ')) { /* diam = sukses */ } else ok('Invalid syntax.\n');
          ok('\n[edit]\n'); pr(); return;
        }
        if (t === '') { pr(); return; }
        if (t === 'show system info') ok(`\nhostname: ${host}\nip-address: 10.20.0.11\nnetmask: 255.255.255.0\ndefault-gateway: 10.20.0.1\nmac-address: 00:1b:17:00:aa:01\ntime: ${new Date().toString().slice(0, 24)}\nuptime: 41 days, 3:22:10\nfamily: 3200\nmodel: PA-3220\nserial: 012001012345\nsw-version: 11.1.6-h1\napp-version: 8925-9201\nthreat-version: 8925-9201\nha-mode: Active-Passive\nha-state: active\n\n`);
        else if (t === 'show clock') ok(`${new Date().toString().slice(0, 24)} WIB\n`);
        else if (t === 'show high-availability state') ok('\nGroup 1:\n  Mode: Active-Passive\n  Local Information:\n    State: active (last 41 days)\n    Priority: 100\n    Preemptive: no\n  Peer Information:\n    State: passive (last 41 days)\n    Connection status: up\n  Configuration Synchronization:\n    Running Configuration: synchronized\n\n');
        else if (t === 'show interface management') ok('\nName: Management Interface\nLink status:\n  Runtime link speed/duplex/state: 1000/full/up\nIp address: 10.20.0.11\nNetmask: 255.255.255.0\nDefault gateway: 10.20.0.1\n\n');
        else if (t === 'show session info') ok('\nNumber of sessions supported:     1048576\nNumber of allocated sessions:     18233\nPacket rate:                      41522/s\nThroughput:                       812331 kbps\n\n');
        else if (t === 'configure') { ok('Entering configuration mode\n[edit]\n'); st = 'conf'; }
        else if (t === 'exit' || t === 'quit') { st = 'login'; ok(`\n\n${host} login: `); return; }
        else ok(`Unknown command: ${t.split(' ')[0]}\nInvalid syntax.\n`);
        pr();
      };
      dev.input = (d) => {
        for (const ch of d) {
          if (stopped) return;
          if (garbled) { if (ch === '\r' || Math.random() < 0.6) o(junk()); continue; }
          if (ch === '\r') {
            const l = line; line = '';
            if (st === 'login') {
              if (!l) { ok(`\n${host} login: `); continue; }
              dev.user = l; st = 'pw'; ok('\nPassword: '); continue;
            }
            if (st === 'pw') {
              if (!l) { ok('\nLogin incorrect\n\n'); st = 'login'; ok(`${host} login: `); continue; }
              st = 'op';
              ok(`\nLast login: ${new Date(Date.now() - 86400000).toString().slice(0, 24)} on ttyS0\n\nNumber of failed attempts since last successful login: 0\n\n\n`);
              pr(); continue;
            }
            o('\r\n'); cmd(l); continue;
          }
          if (ch === '\x7f' || ch === '\b') { if (line) { line = line.slice(0, -1); if (st !== 'pw') o('\b \b'); } continue; }
          if (ch === '\x03') { line = ''; o('\r\n'); if (st === 'op' || st === 'conf') pr(); else ok(`${host} login: `); continue; }
          if (ch === '?' && (st === 'op' || st === 'conf')) {
            ok(st === 'conf' ? '\n> commit  > exit  > set  > show\n' : '\n> clear  > configure  > debug  > exit  > ping  > request  > set  > show  > test\n');
            pr(); o(line); continue;
          }
          if (ch >= ' ') { line += ch; if (st !== 'pw') o(ch); }
        }
      };
      dev.brk = () => { if (!garbled) { ok('\n[BREAK]\n'); if (st === 'op' || st === 'conf') pr(); } };
      return dev;
    }

    // Cisco switch
    let mode = 'user';
    const host = 'SW-CORE-01';
    const pr = () => o(`${host}${mode === 'conf' ? '(config)#' : mode === 'priv' ? '#' : '>'}`);
    const ok = (s) => o(s.replace(/\n/g, '\r\n'));
    const cmd = (c) => {
      const t = c.trim().replace(/\s+/g, ' ');
      if (t === '') { pr(); return; }
      if (mode === 'conf') {
        if (t === 'end' || t === 'exit') { mode = 'priv'; ok(`\n${new Date().toString().slice(4, 24)}: %SYS-5-CONFIG_I: Configured from console by console\n`); }
        else if (!/^(hostname|interface|description|switchport|vlan|ip|no|shutdown)\b/.test(t)) ok("% Invalid input detected at '^' marker.\n");
        pr(); return;
      }
      if (t === 'enable' || t === 'en') { mode = 'priv'; }
      else if (t === 'disable') mode = 'user';
      else if (/^sh(ow)? ver(sion)?$/.test(t)) ok('Cisco IOS Software, C2960X Software (C2960X-UNIVERSALK9-M), Version 15.2(7)E8, RELEASE SOFTWARE (fc1)\nROM: Bootstrap program is C2960X boot loader\nSW-CORE-01 uptime is 18 weeks, 2 days, 6 hours, 11 minutes\nModel number                    : WS-C2960X-48FPD-L\nSystem serial number            : FOC2213X0AB\n');
      else if (/^sh(ow)? ip int(erface)? br(ief)?$/.test(t)) ok('Interface              IP-Address      OK? Method Status                Protocol\nVlan1                  unassigned      YES NVRAM  administratively down down\nVlan10                 10.20.10.2      YES NVRAM  up                    up\nGigabitEthernet1/0/1   unassigned      YES unset  up                    up\nGigabitEthernet1/0/2   unassigned      YES unset  down                  down\nTe1/0/1                unassigned      YES unset  up                    up\n');
      else if (/^(conf(igure)? t(erminal)?)$/.test(t) && mode === 'priv') { ok('Enter configuration commands, one per line.  End with CNTL/Z.\n'); mode = 'conf'; }
      else if (t === 'exit' || t === 'logout') { mode = 'user'; ok('\n\n\nSW-CORE-01 con0 is now available\n\n\n\n\n\nPress RETURN to get started.\n\n\n'); dev.idle = true; return; }
      else ok(`${' '.repeat(host.length + 1)}^\n% Invalid input detected at '^' marker.\n\n`);
      pr();
    };
    dev.input = (d) => {
      for (const ch of d) {
        if (stopped) return;
        if (garbled) { if (ch === '\r' || Math.random() < 0.6) o(junk()); continue; }
        if (ch === '\r') {
          const l = line; line = '';
          if (dev.idle !== false) { dev.idle = false; ok('\n'); pr(); continue; }
          o('\r\n'); cmd(l); continue;
        }
        if (ch === '\x7f' || ch === '\b') { if (line) { line = line.slice(0, -1); o('\b \b'); } continue; }
        if (ch === '\x03' || ch === '\x1a') { line = ''; o('^Z\r\n'); if (mode === 'conf') mode = 'priv'; pr(); continue; }
        if (ch === '?') { ok('?\nExec commands:\n  configure  disable  enable  exit  show\n'); pr(); o(line); continue; }
        if (ch >= ' ') { line += ch; o(ch); }
      }
    };
    dev.brk = () => { if (!garbled) { ok('\n'); pr(); } };
    return dev;
  }

  const serialBackend = {
    async open(cfg, cb) {
      await wait(250);
      let p = cfg.portName ? SIM_PORTS.find((x) => x.portName === cfg.portName) : null;
      if (!p) {
        const r = await ask({ kind: 'serialPick', missing: cfg.portName || '', ports: SIM_PORTS.map(({ device, ...x }) => x) });
        if (!r || !r.portId) throw new Error('Tidak ada port dipilih');
        p = SIM_PORTS.find((x) => x.portId === r.portId);
      }
      lastPicked = { portName: p.portName, displayName: p.displayName };
      if (busyPorts.has(p.portId)) throw new Error('Port sedang dipakai (aplikasi lain atau tab lain)');
      busyPorts.add(p.portId);
      await wait(200);
      const dev = makeDevice(p.device, cfg, (bytes) => cb.onData(bytes));
      let open = true;
      return {
        label: p.portName,
        write: async (d) => { if (open) dev.input(d); },
        sendBreak: async () => dev.brk(),
        close: async () => { open = false; dev.stop(); busyPorts.delete(p.portId); },
      };
    },
  };

  // ------------------------------------------------------------------ RDP: guacd + desktop Windows simulasi
  // Mengirim instruksi protokol Guacamole sungguhan ke renderer, jadi UI tab RDP di preview = UI di app.
  const sim = { guacdUp: false };
  const rdpDesk = {};
  const rdpHist = {};
  let simClip = '';
  const b64 = (s) => { let bin = ''; for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b); return btoa(bin); };
  const unb64 = (b) => { try { return new TextDecoder().decode(Uint8Array.from(atob(b), (c) => c.charCodeAt(0))); } catch { return ''; } };
  const ins = (...a) => window.Guacamole.Parser.toInstruction(a);
  const clampN = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(v)));
  const NOTE = 'Ini desktop Windows SIMULASI di preview SSH Deck.\n\nKetik apa saja di sini. Coba juga:\n  • ⌘A lalu ⌘C — teks tersalin ke clipboard Mac\n  • ⌘V — tempel dari clipboard Mac\n  • tombol keyboard di toolbar — Ctrl+Alt+Del\n  • ubah lebar jendela — resolusi remote ikut menyesuaikan\n\n';

  class FakeDesktop {
    constructor(id, spec, o) {
      this.id = id; this.spec = spec; this.text = NOTE; this.sel = false; this.mods = {}; this.btn = 0;
      this.menu = false; this.locked = false; this.dead = false; this.sid = 100; this.clip = '';
      this.parser = new window.Guacamole.Parser();
      this.parser.oninstruction = (op, args) => this.onIns(op, args);
      this.resize(o.width, o.height, o.dpi);
      this.timer = setInterval(() => { if (!this.locked) this.flush(this.taskbarRect()); }, 20000);
    }
    out(s) { if (!this.dead) emit('guac:data', this.id, s); }
    resize(w, h, dpi) {
      this.k = Math.min(2, Math.max(1, (dpi || 96) / 96));
      this.w = clampN(w, 800, 3000); this.h = clampN(h, 500, 2000);
      this.c = document.createElement('canvas'); this.c.width = this.w; this.c.height = this.h;
      this.L = this.w / this.k; this.H = this.h / this.k;
      this.out(ins('size', 0, this.w, this.h));
      this.flush(null);
    }
    // ---- gambar (koordinat logis, dikali skala DPI)
    draw() {
      const x = this.c.getContext('2d'); const { L, H } = this;
      x.setTransform(this.k, 0, 0, this.k, 0, 0);
      const g = x.createLinearGradient(0, 0, L, H);
      g.addColorStop(0, '#0a2a6b'); g.addColorStop(0.55, '#1b5fc4'); g.addColorStop(1, '#79b4ff');
      x.fillStyle = g; x.fillRect(0, 0, L, H);
      for (const [cx, cy, r, a] of [[0.78, 0.35, 0.45, 0.35], [0.25, 0.85, 0.4, 0.25]]) {
        const rg = x.createRadialGradient(cx * L, cy * H, 0, cx * L, cy * H, r * L);
        rg.addColorStop(0, `rgba(190,220,255,${a})`); rg.addColorStop(1, 'rgba(190,220,255,0)');
        x.fillStyle = rg; x.fillRect(0, 0, L, H);
      }
      if (this.locked) { this.drawLock(x); return; }
      const ui = '"Segoe UI", system-ui, -apple-system, sans-serif';
      // ikon desktop
      [['Recycle Bin', '#9fb4cc'], ['This PC', '#7cc4ff'], ['Logs', '#f2c14e']].forEach(([n, col], i) => {
        const y0 = 20 + i * 92;
        x.fillStyle = col; this.rr(x, 30, y0, 44, 40, 6); x.fill();
        x.fillStyle = '#fff'; x.font = `12px ${ui}`; x.textAlign = 'center'; x.fillText(n, 52, y0 + 58); x.textAlign = 'left';
      });
      // jendela Command Prompt
      const cw = Math.min(520, L * 0.36); const cx0 = L - cw - 40; const cy0 = 40;
      this.win(x, cx0, cy0, cw, 210, 'Administrator: Command Prompt', '#0c0c0c', '#1f1f1f', '#e6e6e6');
      x.fillStyle = '#cccccc'; x.font = '13px Consolas, "Cascadia Mono", Menlo, monospace';
      const user = this.spec.username || 'administrator';
      [`C:\\Users\\${user}> hostname`, this.host(), `C:\\Users\\${user}> whoami`, `${(this.spec.domain || 'WORKGROUP').toLowerCase()}\\${user}`, `C:\\Users\\${user}> _`]
        .forEach((t, i) => x.fillText(t, cx0 + 12, cy0 + 56 + i * 20));
      // jendela Notepad (tempat mengetik)
      const n = this.noteRect();
      this.win(x, n.x, n.y, n.w, n.h, 'catatan.txt - Notepad', '#ffffff', '#f3f3f3', '#1b1b1b');
      x.fillStyle = '#444'; x.font = `12.5px ${ui}`;
      ['File', 'Edit', 'Format', 'View', 'Help'].forEach((m, i) => x.fillText(m, n.x + 12 + i * 52, n.y + 50));
      x.fillStyle = '#e5e5e5'; x.fillRect(n.x, n.y + 58, n.w, 1);
      x.font = '15px Consolas, "Cascadia Mono", Menlo, monospace';
      const lines = this.wrap(x, this.text, n.w - 28);
      const maxL = Math.floor((n.h - 80) / 20);
      const shown = lines.slice(-maxL);
      if (this.sel) { x.fillStyle = '#cce4ff'; shown.forEach((t, i) => x.fillRect(n.x + 12, n.y + 68 + i * 20, Math.max(6, x.measureText(t).width + 4), 20)); }
      x.fillStyle = '#111';
      shown.forEach((t, i) => x.fillText(t, n.x + 14, n.y + 84 + i * 20));
      const last = shown[shown.length - 1] || '';
      x.fillStyle = '#111'; x.fillRect(n.x + 15 + x.measureText(last).width, n.y + 70 + (shown.length - 1) * 20, 1.5, 18);
      // watermark kejujuran
      x.fillStyle = 'rgba(255,255,255,.55)'; x.font = `600 12px ${ui}`;
      x.fillText(`SIMULASI · ${this.host()} · bukan server sungguhan`, 16, H - 60);
      this.drawTaskbar(x, ui);
      if (this.menu) this.drawMenu(x, ui);
    }
    host() { return /^[\d.]+$/.test(this.spec.host) ? 'JUMP-WIN01' : String(this.spec.host).split('.')[0].toUpperCase(); }
    noteRect() { const w = Math.min(760, this.L * 0.52); const h = Math.min(470, this.H * 0.62); return { x: Math.max(130, this.L * 0.12), y: Math.max(60, this.H * 0.14), w, h }; }
    taskbarRect() { return { x: 0, y: this.H - 46, w: this.L, h: 46 }; }
    startRect() { return { x: this.L / 2 - 92, y: this.H - 40, w: 34, h: 34 }; }
    menuRect() { return { x: this.L / 2 - 230, y: this.H - 46 - 360, w: 460, h: 350 }; }
    rr(x, a, b, w, h, r) { x.beginPath(); x.roundRect(a, b, w, h, r); }
    win(x, a, b, w, h, title, body, bar, fg) {
      x.save(); x.shadowColor = 'rgba(0,0,0,.35)'; x.shadowBlur = 24; x.shadowOffsetY = 8;
      x.fillStyle = body; this.rr(x, a, b, w, h, 8); x.fill(); x.restore();
      x.save(); this.rr(x, a, b, w, h, 8); x.clip();
      x.fillStyle = bar; x.fillRect(a, b, w, 32);
      x.fillStyle = fg; x.font = '12.5px "Segoe UI", system-ui, sans-serif'; x.fillText(title, a + 14, b + 21);
      x.strokeStyle = fg; x.lineWidth = 1.2; x.beginPath();
      x.moveTo(a + w - 112, b + 16); x.lineTo(a + w - 102, b + 16);
      x.rect(a + w - 72, b + 11, 9, 9);
      x.moveTo(a + w - 30, b + 11); x.lineTo(a + w - 21, b + 20); x.moveTo(a + w - 21, b + 11); x.lineTo(a + w - 30, b + 20);
      x.stroke(); x.restore();
    }
    wrap(x, text, maxW) {
      const out = [];
      for (const para of text.split('\n')) {
        let cur = '';
        for (const ch of para) { if (x.measureText(cur + ch).width > maxW) { out.push(cur); cur = ch; } else cur += ch; }
        out.push(cur);
      }
      return out;
    }
    drawTaskbar(x, ui) {
      const t = this.taskbarRect();
      x.fillStyle = 'rgba(22,26,36,.94)'; x.fillRect(t.x, t.y, t.w, t.h);
      const s = this.startRect();
      x.fillStyle = this.menu ? 'rgba(255,255,255,.14)' : 'rgba(255,255,255,0)'; this.rr(x, s.x - 3, s.y - 3, s.w + 6, s.h + 6, 6); x.fill();
      x.fillStyle = '#5aa9ff'; x.beginPath(); x.arc(s.x + s.w / 2, s.y + s.h / 2, 11, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#16202f'; x.beginPath(); x.arc(s.x + s.w / 2, s.y + s.h / 2, 4.5, 0, Math.PI * 2); x.fill();
      [['#f2c14e', 'F'], ['#ffffff', 'N'], ['#0c0c0c', '>_']].forEach(([col, lb], i) => {
        const bx = this.L / 2 - 40 + i * 46; x.fillStyle = col; this.rr(x, bx, t.y + 9, 28, 28, 5); x.fill();
        x.fillStyle = col === '#ffffff' ? '#333' : col === '#0c0c0c' ? '#ddd' : '#5b4300'; x.font = `600 11px ${ui}`; x.textAlign = 'center'; x.fillText(lb, bx + 14, t.y + 27); x.textAlign = 'left';
      });
      const d = new Date(); const p = (n) => String(n).padStart(2, '0');
      x.fillStyle = '#e8eaed'; x.font = `12px ${ui}`; x.textAlign = 'right';
      x.fillText(`${p(d.getHours())}:${p(d.getMinutes())}`, this.L - 16, t.y + 20);
      x.fillText(`${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`, this.L - 16, t.y + 37);
      x.fillText('ENG', this.L - 104, t.y + 28); x.textAlign = 'left';
    }
    drawMenu(x, ui) {
      const m = this.menuRect();
      x.save(); x.shadowColor = 'rgba(0,0,0,.4)'; x.shadowBlur = 30; x.fillStyle = 'rgba(32,36,46,.97)'; this.rr(x, m.x, m.y, m.w, m.h, 10); x.fill(); x.restore();
      x.fillStyle = '#9aa4b2'; x.font = `600 12px ${ui}`; x.fillText('Pinned', m.x + 24, m.y + 30);
      ['Notepad', 'Command Prompt', 'Event Viewer', 'Services', 'Task Manager', 'Server Manager'].forEach((n, i) => {
        const cx = m.x + 34 + (i % 3) * 140; const cy = m.y + 50 + Math.floor(i / 3) * 96;
        x.fillStyle = ['#ffffff', '#0c0c0c', '#6fb3ff', '#9ad48a', '#f29f4e', '#c39bff'][i]; this.rr(x, cx + 34, cy, 36, 36, 7); x.fill();
        x.fillStyle = '#e8eaed'; x.font = `12px ${ui}`; x.textAlign = 'center'; x.fillText(n, cx + 52, cy + 56); x.textAlign = 'left';
      });
      x.fillStyle = 'rgba(255,255,255,.08)'; x.fillRect(m.x, m.y + m.h - 54, m.w, 54);
      x.fillStyle = '#e8eaed'; x.font = `12.5px ${ui}`;
      x.fillText(`${this.spec.domain ? `${this.spec.domain}\\` : ''}${this.spec.username || 'administrator'}`, m.x + 24, m.y + m.h - 22);
      x.fillText('⏻', m.x + m.w - 36, m.y + m.h - 22);
    }
    drawLock(x) {
      const ui = '"Segoe UI", system-ui, sans-serif';
      x.fillStyle = 'rgba(8,24,60,.78)'; x.fillRect(0, 0, this.L, this.H);
      x.fillStyle = '#fff'; x.font = `20px ${ui}`;
      ['Lock', 'Switch user', 'Sign out', 'Change a password', 'Task Manager'].forEach((t, i) => x.fillText(t, this.L / 2 - 90, this.H / 2 - 110 + i * 44));
      x.font = `14px ${ui}`; x.strokeStyle = '#fff'; x.lineWidth = 1.5; this.rr(x, this.L - 140, this.H - 70, 100, 34, 4); x.stroke();
      x.fillText('Cancel', this.L - 112, this.H - 48);
      x.fillStyle = 'rgba(255,255,255,.6)'; x.font = `12px ${ui}`; x.fillText('Ctrl+Alt+Del diterima · klik Cancel atau tekan Esc', 24, this.H - 24);
    }
    // ---- kirim ke client: hanya area yang berubah
    flush(r) {
      if (this.dead) return;
      this.draw();
      const k = this.k;
      const R = r ? { x: Math.max(0, Math.floor(r.x * k)), y: Math.max(0, Math.floor(r.y * k)), w: Math.ceil(r.w * k), h: Math.ceil(r.h * k) } : { x: 0, y: 0, w: this.w, h: this.h };
      R.w = Math.min(R.w, this.w - R.x); R.h = Math.min(R.h, this.h - R.y);
      if (R.w <= 0 || R.h <= 0) return;
      const t = document.createElement('canvas'); t.width = R.w; t.height = R.h;
      t.getContext('2d').drawImage(this.c, R.x, R.y, R.w, R.h, 0, 0, R.w, R.h);
      const data = t.toDataURL('image/png').split(',')[1];
      const s = ++this.sid;
      this.out(ins('img', s, 14, 0, 'image/png', R.x, R.y) + ins('blob', s, data) + ins('end', s) + ins('sync', Date.now()));
    }
    noteDirty() { const n = this.noteRect(); this.flush({ x: n.x - 4, y: n.y - 4, w: n.w + 8, h: n.h + 8 }); }
    sendClip(text) {
      const s = ++this.sid;
      this.out(ins('clipboard', s, 'text/plain') + ins('blob', s, b64(text)) + ins('end', s));
    }
    // ---- input dari client
    onIns(op, a) {
      if (op === 'key') this.key(+a[0], a[1] === '1');
      else if (op === 'mouse') this.mouse(+a[0], +a[1], +a[2]);
      else if (op === 'size') { this.resize(+a[0], +a[1], this.k * 96); }
      else if (op === 'clipboard') { this.inClip = { s: a[0], d: '' }; }
      else if (op === 'blob' && this.inClip && a[0] === this.inClip.s) { this.inClip.d += a[1]; this.out(ins('ack', a[0], 'OK', 0)); }
      else if (op === 'end' && this.inClip && a[0] === this.inClip.s) { this.clip = unb64(this.inClip.d); this.inClip = null; }
      else if (op === 'disconnect') this.stop();
    }
    key(k, down) {
      if ([0xffe3, 0xffe4, 0xffe9, 0xffea, 0xffe1, 0xffe2].includes(k)) { this.mods[k] = down; return; }
      if (!down) return;
      const ctrl = this.mods[0xffe3] || this.mods[0xffe4];
      const alt = this.mods[0xffe9] || this.mods[0xffea];
      if (ctrl && alt && k === 0xffff) { this.locked = true; this.menu = false; this.flush(null); return; }
      if (this.locked) { if (k === 0xff1b) { this.locked = false; this.flush(null); } return; }
      if (k === 0xff1b && this.menu) { this.menu = false; this.flush(null); return; }
      if (ctrl) {
        const c = String.fromCharCode(k).toLowerCase();
        if (c === 'a') { this.sel = true; this.noteDirty(); }
        else if (c === 'c' || c === 'x') {
          const t = this.sel ? this.text : this.text.split('\n').filter(Boolean).pop() || '';
          this.clip = t; this.sendClip(t);
          if (c === 'x' && this.sel) { this.text = ''; this.sel = false; this.noteDirty(); }
        } else if (c === 'v') { this.insert(this.clip); }
        return;
      }
      if (k === 0xff08) { if (this.sel) { this.text = ''; this.sel = false; } else this.text = [...this.text].slice(0, -1).join(''); this.noteDirty(); return; }
      if (k === 0xff0d || k === 0xff8d) { this.insert('\n'); return; }
      if (k === 0xff09) { this.insert('    '); return; }
      let ch = '';
      if (k >= 0x20 && k <= 0xff) ch = String.fromCharCode(k);
      else if (k >= 0x1000100 && k <= 0x110ffff) ch = String.fromCodePoint(k - 0x1000000);
      if (ch) this.insert(ch);
    }
    insert(t) {
      if (!t) return;
      if (this.sel) { this.text = ''; this.sel = false; }
      this.text = (this.text + t).slice(-20000);
      this.noteDirty();
    }
    mouse(px, py, mask) {
      const pressed = (mask & 1) && !(this.btn & 1);
      this.btn = mask;
      if (!pressed) return;
      const x = px / this.k; const y = py / this.k;
      const inR = (r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
      if (this.locked) { if (x > this.L - 150 && y > this.H - 80) { this.locked = false; this.flush(null); } return; }
      if (inR(this.startRect())) { this.menu = !this.menu; this.flush(null); return; }
      if (this.menu && !inR(this.menuRect())) { this.menu = false; this.flush(null); return; }
      if (this.sel && inR(this.noteRect())) { this.sel = false; this.noteDirty(); }
    }
    stop() { this.dead = true; clearInterval(this.timer); }
  }

  async function guacOpen(connId, target, opts = {}) {
    await wait(350);
    const set = st.settings;
    if (!sim.guacdUp || +set.guacdPort !== 4822 || !['127.0.0.1', 'localhost'].includes(set.guacdHost)) {
      return { ok: false, code: 'GUACD_DOWN', error: `guacd tidak bisa dihubungi di ${set.guacdHost}:${set.guacdPort}` };
    }
    const sess = target.sessionId ? st.sessions.find((x) => x.id === target.sessionId) : null;
    const spec = sess ? { ...sess } : { port: 3389, ...target.spec };
    let pw = opts.oncePassword || (sess && sess.hasPassword ? '••saved••' : '');
    if (!spec.username || !pw || opts.forcePrompt) {
      const r = await ask({ kind: 'rdpLogin', canSave: !!sess, retry: !!opts.forcePrompt, host: spec.host, username: spec.username || '', domain: spec.domain || '' });
      if (!r || r.cancelled) return { ok: false, cancelled: true, error: 'Dibatalkan' };
      spec.username = r.username; spec.domain = r.domain; pw = r.value;
      if (r.save && sess && pw) Object.assign(sess, { hasPassword: true, savePassword: true, username: r.username, domain: r.domain });
    }
    const h = addHist({ sessionId: sess ? sess.id : null, name: spec.name || spec.host, host: spec.host, port: +spec.port || 3389, username: spec.domain ? `${spec.domain}\\${spec.username}` : spec.username, kind: 'rdp' });
    rdpHist[connId] = h;
    if (sess) sess.lastUsed = Date.now();
    const fixed = /^(\d+)x(\d+)$/.exec(spec.screen || '');
    const size = fixed ? { width: +fixed[1], height: +fixed[2], dpi: 96 } : { width: opts.width, height: opts.height, dpi: opts.dpi };
    setTimeout(() => {
      const fail = (msg, code) => { emit('guac:data', connId, ins('error', msg, code)); setTimeout(() => emit('guac:closed', connId), 30); };
      if (/^10\.99\./.test(spec.host)) return fail('Unable to connect to RDP server', 0x0207);
      if (pw === 'salah') return fail('Authentication failure (invalid credentials?)', 0x0301);
      rdpDesk[connId] = new FakeDesktop(connId, spec, size);
    }, 700);
    return { ok: true, connectionId: '$sim', host: spec.host, port: +spec.port || 3389, size, viaDocker: false };
  }

  // ------------------------------------------------------------------ API
  window.api = {
    getState: async () => state(),
    saveSession: async (s, secrets = {}) => {
      if (s.type !== 'serial' && !String(s.host || '').trim()) throw new Error('Host wajib diisi');
      let x = s.id && st.sessions.find((y) => y.id === s.id);
      if (!x) { x = { id: uid(), created: Date.now() }; st.sessions.push(x); }
      Object.assign(x, s, { id: x.id, name: s.name || `${s.username ? `${s.username}@` : ''}${s.host}`, port: +s.port || 22 });
      if (!s.savePassword) x.hasPassword = false; else if (secrets.password || secrets.passphrase) x.hasPassword = true;
      return pub(x);
    },
    deleteSession: async (id) => { st.sessions = st.sessions.filter((s) => s.id !== id); },
    duplicateSession: async (id) => { const s = st.sessions.find((x) => x.id === id); const c = { ...s, id: uid(), name: `${s.name} (copy)` }; st.sessions.push(c); return pub(c); },
    moveSession: async (id, g) => { const s = st.sessions.find((x) => x.id === id); if (s) s.groupId = g || null; },
    clearSecret: async (id) => { const s = st.sessions.find((x) => x.id === id); if (s) s.hasPassword = false; },
    saveGroup: async (g) => {
      let x = g.id && st.groups.find((y) => y.id === g.id);
      if (!x) { x = { id: uid(), collapsed: false }; st.groups.push(x); }
      x.name = g.name; st.groups.sort((a, b) => a.name.localeCompare(b.name)); return clone(x);
    },
    deleteGroup: async (id, all) => {
      st.groups = st.groups.filter((g) => g.id !== id);
      if (all) st.sessions = st.sessions.filter((s) => s.groupId !== id); else st.sessions.forEach((s) => { if (s.groupId === id) s.groupId = null; });
    },
    collapseGroup: async (id, c) => { const g = st.groups.find((x) => x.id === id); if (g) g.collapsed = c; },
    saveSettings: async (p) => { Object.assign(st.settings, p); st.settings.fontSize = Math.min(32, Math.max(8, +st.settings.fontSize || 13)); return clone(st.settings); },
    clearHistory: async () => { st.history = []; },
    clearKnownHosts: async () => { st.known.clear(); },
    exportData: async () => '/Users/demo/Documents/ssh-deck-sessions.json',
    importData: async () => 0,
    pickKeyFile: async () => '~/.ssh/id_ed25519',
    pickFiles: async () => ['/Users/demo/Downloads/backup-config.tar.gz', '/Users/demo/Documents/notes.txt'],
    pickFolder: async () => '/Users/demo/Downloads',
    openLogDir: async () => {}, showItem: async () => {}, openExternal: async () => {},
    clipboardWrite: async (t) => { simClip = String(t || ''); try { await navigator.clipboard.writeText(simClip); } catch { /* dibatasi browser */ } },
    clipboardRead: async () => simClip,
    pathForFile: (file) => { const p = `/Users/demo/${file.name}`; localSizes[p] = file.size; return p; },
    connect,
    write,
    resize: (t, cols) => { if (conns[t]) conns[t].cols = cols; },
    disconnect: async (t, silent) => { const c = conns[t]; if (!c) return; if (silent) { c.dead = true; if (c.hist && c.hist.status === 'connected') { c.hist.status = 'closed'; c.hist.end = Date.now(); } } else close(c); },
    sftp,
    onData: on('ssh:data'), onStatus: on('ssh:status'), onTransfer: on('transfer:progress'), onPrompt: on('prompt:request'), onMenu: on('menu'),
    serialBackend,
    rdpAppStatus: async () => ({ app: '/Applications/Windows App.app', platform: 'darwin' }),
    rdpLaunch: async (target, once) => {
      const sess = target.sessionId ? st.sessions.find((x) => x.id === target.sessionId) : null;
      const spec = sess || { name: target.spec.host, port: 3389, ...target.spec };
      const h = addHist({ sessionId: sess ? sess.id : null, name: spec.name || spec.host, host: spec.host, port: +spec.port || 3389, username: spec.domain ? `${spec.domain}\\${spec.username}` : (spec.username || ''), kind: 'rdp' });
      await wait(700);
      if (/^10\.99\./.test(spec.host)) { h.status = 'failed'; h.end = Date.now(); h.error = `Timeout: ${spec.host}:${spec.port || 3389} tidak menjawab`; return { ok: false, error: h.error }; }
      h.status = 'launched'; h.connectedAt = Date.now();
      if (sess) sess.lastUsed = Date.now();
      return { ok: true, app: 'Windows App', copied: !!((sess && sess.hasPassword) || once), simulated: true };
    },
    guacOpen,
    guacSend: (connId, data) => { const d = rdpDesk[connId]; if (d && !d.dead) { try { d.parser.receive(data); } catch (e) { console.error(e); } } },
    guacClose: async (connId) => { const d = rdpDesk[connId]; if (d) { d.stop(); delete rdpDesk[connId]; } const h = rdpHist[connId]; if (h && !h.end) h.end = Date.now(); },
    guacReport: async (connId, status, msg) => { const h = rdpHist[connId]; if (!h) return; if (status === 'connected') { h.status = 'connected'; h.connectedAt = Date.now(); } else if (status === 'failed') { h.status = 'failed'; h.error = msg; } },
    guacdCheck: async () => ({ ok: sim.guacdUp && +st.settings.guacdPort === 4822, host: st.settings.guacdHost, port: st.settings.guacdPort }),
    guacdInfo: async () => ({ command: `docker run -d --name sshdeck-guacd --restart unless-stopped -p 127.0.0.1:${st.settings.guacdPort}:4822 guacamole/guacd:1.6.0`, docker: true }),
    guacdStart: async () => {
      for (const [m, t] of [['Mengecek Docker…', 500], ['Download & menjalankan guacd (pertama kali ±1 menit)…', 1800], ['Menunggu guacd siap…', 700]]) { emit('guacd:progress', m); await wait(t); }
      if (+st.settings.guacdPort !== 4822) return { ok: false, error: 'Container jalan tapi port guacd belum terbuka.' };
      sim.guacdUp = true;
      return { ok: true };
    },
    onGuacData: on('guac:data'), onGuacClosed: on('guac:closed'), onGuacdProgress: on('guacd:progress'),
    // rekaman video di demo: potongannya ditahan di memori lalu diunduh lewat browser
    recStart: async (ext) => { const id = `rec${Date.now()}`; st.recs = st.recs || {}; st.recs[id] = { ext, parts: [], size: 0 }; return id; },
    recWrite: async (id, b) => { const r = st.recs[id]; r.parts.push(b); r.size += b.length; },
    recStop: async (id) => (st.recs[id] ? { size: st.recs[id].size } : null),
    recSave: async (id, name) => {
      const r = st.recs[id];
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(r.parts, { type: `video/${r.ext}` }));
      a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      return name;
    },
    recDrop: async (id) => { delete st.recs[id]; },
    saveText: async (name) => { await wait(200); return `/Users/demo/Documents/${name}`; },
    serialList: async () => { await wait(150); return SIM_PORTS.map((x) => x.portName); },
    serialPrefer: async () => {},
    serialLastPicked: async () => lastPicked,
    historyAdd: async (e) => addHist(e).id,
    historyUpdate: async (id, patch) => { const x = st.history.find((y) => y.id === id); if (x) Object.assign(x, patch); },
    logOpen: async (name) => ({ id: uid(), file: `/Users/demo/Library/Application Support/SSH Deck/logs/${name}.log` }),
    logWrite: () => {},
    logClose: async () => {},
    respondPrompt: (reqId, v) => { const fn = pending[reqId]; if (fn) { delete pending[reqId]; fn(v); } },
  };

  // Shortcut keyboard ala menu macOS (di app asli ditangani menu Electron)
  // ⌘W / ⌘N / ⌘R tidak dipakai di preview karena dipakai browser (tutup tab / window baru / reload).
  const KEYS = { k: 'quickConnect', d: 'duplicateTab', b: 'toggleSftp', ',': 'settings', '=': 'fontUp', '-': 'fontDown', 0: 'fontReset' };
  document.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    let a = KEYS[k];
    if (e.shiftKey && k === 'n') a = 'newGroup';
    if (e.shiftKey && k === 'l') a = 'toggleTheme';
    if (e.shiftKey && k === 'k') a = 'clearTerm';
    if (e.shiftKey && k === 's') a = 'newConsole';
    if (e.shiftKey && k === 'e') a = 'exportScreen';
    if (!a) return;
    e.preventDefault(); e.stopPropagation();
    emit('menu', a);
  }, true);
})();

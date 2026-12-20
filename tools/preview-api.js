// In-browser stand-in for the Nexus server, used only by the static preview (tools/preview.mjs).
// PINs, the admin page and the lock screen all work, stored in this browser only:
//   0000 = Admin/Founder, 1234 = DEMO, and any PIN you generate in Admin settings.
// "Forgot PIN?" codes: the preview shows the code on screen (123456) instead of sending it.
(function () {
  var KEY = 'nexus.preview.db', DAY = 864e5, UNLOCK = 3 * DAY;
  var now = function () { return Date.now(); };
  var load = function () { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch (e) { return null; } };
  var db = load() || { pins: [], session: null, visits: [], demoVisits: [] }; db.signups = db.signups || []; db.chats = db.chats || {};
  var save = function () { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { /* */ } };
  var rid = function () { return 'pin-' + Math.random().toString(36).slice(2, 12); };
  var mk = function (o) { var r = Object.assign({ id: rid(), admin: false, owner: false, demo: false, revoked: false, expiresAt: null, createdAt: now(), lastUsed: null, bind: {} }, o); db.pins.push(r); save(); return r; };
  if (!db.pins.some(function (p) { return p.owner; })) mk({ name: 'Admin/Founder', pin: '0000', admin: true, owner: true });
  if (!db.pins.some(function (p) { return p.demo; })) mk({ name: 'DEMO', pin: '1234', demo: true });
  var access = function (r) { return r.revoked ? 'revoked' : r.expiresAt && r.expiresAt <= now() ? 'expired' : 'active'; };
  var me = function () { var s = db.session; if (!s || s.exp <= now()) return null; var r = db.pins.filter(function (p) { return p.id === s.id; })[0]; return r && access(r) === 'active' ? r : null; };
  var newPin = function () { for (;;) { var p = String(Math.floor(100000 + Math.random() * 900000)); if (!db.pins.some(function (x) { return x.pin === p; }) && p !== '123456') return p; } };
  var fails = 0;
  var ok = function (b) { return { status: 200, body: Object.assign({ ok: true }, b) }; };
  var err = function (s, e, code) { return { status: s, body: { error: e, code: code } }; };
  var list = function () {
    return db.pins.map(function (r) { return { id: r.id, name: r.name, admin: r.admin, owner: r.owner, demo: r.demo, access: access(r), revoked: r.revoked, expiresAt: r.expiresAt, createdAt: r.createdAt, lastUsed: r.lastUsed, pin: r.pin, bound: r.bind || {}, hasLogins: false }; })
      .sort(function (a, b) { return (b.owner - a.owner) || (b.demo - a.demo) || (b.admin - a.admin) || a.createdAt - b.createdAt; });
  };
  var stats = function () {
    var t = now(), days = [];
    for (var i = 6; i >= 0; i--) { var d = new Date(t - i * DAY).toISOString().slice(0, 10); var v = db.visits.filter(function (x) { return new Date(x).toISOString().slice(0, 10) === d; }).length; days.push({ date: d, visits: v, unique: v ? 1 : 0 }); }
    var today = days[6].visits, m = me();
    return { activeNow: 1, signedInNow: m && !m.demo ? 1 : 0, demoNow: m && m.demo ? 1 : 0, activeToday: 1, namesNow: m && !m.demo ? [m.name] : [], visitsToday: today, uniqueToday: today ? 1 : 0,
      visits7d: days.reduce(function (a, d) { return a + d.visits; }, 0), days: days, visitsAll: db.visits.length, since: db.visits[0] || null,
      demo: { visits: db.demoVisits.length, people: db.demoVisits.length ? 1 : 0, today: db.demoVisits.filter(function (x) { return t - x < DAY; }).length, since: db.demoVisits[0] || null } };
  };
  var ROUTES = {
    'version': function () { return ok({ platform: 'preview', deriv: '2.10.0', capital: '2.6.0', crypto: '2.2.0', build: 'preview' }); },
    'health': function () { return ok({}); },
    'stats': function (b) { if (b && b.kind === 'visit') { db.visits.push(now()); save(); } return ok({}); },
    'prefs': function () { return ok({ prefs: null }); },
    'lessons': function () { return ok({ platform: 'binary', mode: 'normal', why: 'Preview', total: 0, all: 0, recent: { n: 0, wr: null, be: 0.5, streak: 0 }, global: { n: 0, wr: null, streak: 0 }, avoid: [], favour: [], brains: {} }); },
    'ai/turbo': function () { return ok({ configured: false }); }, 'ai/jev': function () { return ok({ configured: false }); },
    'account/status': function () {
      var r = me(); if (!r) return ok({ gate: true, unlocked: false });
      return ok({ gate: true, unlocked: true, name: r.name, admin: r.admin, owner: r.owner, demo: r.demo, expiresAt: Math.min(db.session.exp, r.expiresAt || Infinity), accessEndsAt: r.expiresAt, bybit: 'none', persistent: false });
    },
    'account/unlock': function (b) {
      var r = db.pins.filter(function (p) { return p.pin === String(b.pin || ''); })[0];
      if (!r) { fails++; return err(401, 'Wrong PIN (' + Math.max(0, 5 - fails) + ' tries left)', 'BadPin'); }
      if (access(r) !== 'active') return err(403, access(r) === 'expired' ? 'This PIN\'s access has ended — ask the admin to extend it' : 'This PIN has been switched off — ask the admin', 'PinRevoked');
      fails = 0; r.lastUsed = now(); db.session = { id: r.id, exp: now() + UNLOCK }; if (r.demo) db.demoVisits.push(now()); save();
      return ok({ name: r.name, admin: r.admin, demo: r.demo, expiresAt: db.session.exp, restored: [], ls: {} });
    },
    'account/sync': function () { return ok({ saved: [] }); },
    'account/lock': function () { db.session = null; save(); return ok({}); },
    'account/admin': function (b, method) {
      var m = me(); if (!m || !m.admin) return err(403, 'Admin only');
      if (method === 'GET') return ok({ pins: list(), me: m.id, stats: stats(), signups: db.signups.slice().reverse() });
      var r = db.pins.filter(function (p) { return p.id === b.id; })[0], out = {};
      var days = b.days == null || b.days === '' ? null : Math.max(1, Math.round(+b.days));
      if (b.action !== 'create' && !r) return err(404, 'No such PIN');
      if (r && r.owner) return err(400, 'The Admin/Founder PIN can\'t be switched off, removed, renamed or limited — use the Telegram code to replace it');
      if (r && r.demo && ['delete', 'role', 'newpin', 'rename', 'reset'].indexOf(b.action) >= 0) return err(400, 'The DEMO profile can only be switched off/on or given an end date');
      if (r && r.id === m.id && ['revoke', 'delete', 'role', 'newpin'].indexOf(b.action) >= 0) return err(400, 'You can\'t do that to the PIN you are signed in with');
      switch (b.action) {
        case 'create': { var n = mk({ name: String(b.name || 'Unnamed').slice(0, 40), pin: newPin(), admin: !!b.admin, expiresAt: days ? now() + days * DAY : null }); out = { pin: n.pin, id: n.id }; break; }
        case 'newpin': r.pin = newPin(); out = { pin: r.pin, id: r.id, name: r.name }; break;
        case 'revoke': r.revoked = true; break;
        case 'restore': r.revoked = false; if (r.expiresAt && r.expiresAt <= now()) r.expiresAt = null; break;
        case 'days': r.expiresAt = days ? now() + days * DAY : null; break;
        case 'role': r.admin = !!b.admin; break;
        case 'rename': r.name = String(b.name || r.name).slice(0, 40); break;
        case 'reset': r.bind = {}; break;
        case 'delete': db.pins = db.pins.filter(function (p) { return p !== r; }); break;
        default: return err(400, 'Unknown action');
      }
      save(); return ok(Object.assign(out, { pins: list(), me: m.id }));
    },
    'signup': function (b) {
      var c = String(b.contact || '').trim();
      if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(c)) return err(400, 'Enter a valid email address');
      if (db.signups.some(function (x) { return x.contact.toLowerCase() === c.toLowerCase(); })) return ok({ already: true, count: db.signups.length });
      db.signups.push({ contact: c, t: now() }); save(); return ok({ count: db.signups.length });
    },
    'support': function (b, method, url) {
      var q = /[?&]t=([a-z0-9]+)/i.exec(url || ''), tid = method === 'GET' ? q && q[1] : b.t, t = db.chats[tid] || (db.chats[tid] = []);
      if (method === 'GET') { var after = Number((/[?&]after=(\d+)/.exec(url) || [])[1] || 0); return ok({ msgs: t.filter(function (m) { return m.i >= after; }) }); }
      var start = t.length, addm = function (from, text, src) { var m = { i: t.length, from: from, text: text, t: now() }; if (src) m.src = src; t.push(m); };
      if (b.img) b.mode = 'human';
      addm('user', String(b.text || ''), b.img);
      if (b.mode === 'human') addm('system', 'Message goes to the Nexus team and their response appears here.');
      else addm('ai', 'Preview answer: on the live site the Nexus AI answers here. Tip — press “Try the demo” (PIN 1234) to watch Nexus trade on simulated markets.');
      save(); return ok({ msgs: t.slice(start) });
    },
    'account/inbox': function (b, method, url) {
      var mm = me(); if (!mm || !mm.admin) return err(403, 'Admin only');
      db.inboxRead = db.inboxRead || {};
      var entry = function (tid) {
        var t = db.chats[tid] || [], vis = t.filter(function (m) { return m.from === 'user' || m.from === 'owner'; }), last = vis[vis.length - 1] || t[t.length - 1] || { t: now(), text: '', from: 'user' };
        var readI = db.inboxRead[tid] == null ? -1 : db.inboxRead[tid];
        return { tid: tid, short: tid.slice(-6).toUpperCase(), who: 'Visitor ' + tid.slice(-4).toUpperCase(), where: 'home', first: (t[0] || last).t, last: last.t, lastText: last.text, lastFrom: last.from, unread: t.filter(function (m) { return m.from === 'user' && m.i > readI; }).length, total: t.length };
      };
      db.inboxHidden = db.inboxHidden || {};
      var human = Object.keys(db.chats).filter(function (k) { return db.chats[k].some(function (m) { return m.from === 'system' || m.from === 'owner'; }); });
      var q = /[?&]t=([a-z0-9]+)/i.exec(url || ''), tid = method === 'GET' ? q && q[1] : b.t;
      var thread = function (id, mark) { var t = db.chats[id] || []; if (mark && t.length) { db.inboxRead[id] = t[t.length - 1].i; save(); } var e = entry(id); return { id: id, short: e.short, who: e.who, where: e.where, created: e.first, msgs: t }; };
      if (method === 'GET' && !tid) { var list = human.map(function (k) { var e = entry(k); e.hidden = !!db.inboxHidden[k]; return e; }).sort(function (x, y) { return y.last - x.last; }); return ok({ threads: list, owner: !!mm.owner, unread: list.reduce(function (n, e) { return n + e.unread; }, 0) }); }
      if (!db.chats[tid]) return err(404, 'No such chat');
      db.inboxAsk = db.inboxAsk || {};
      if (b.action === 'ask') {
        var last = (db.chats[tid] || []).filter(function (m) { return m.from === 'user'; }).slice(-1)[0];
        var n = { q: String(b.q || 'Draft a reply'), a: 'Preview (on the live site the AI reads the chat and answers here). A reply you could send: "Thanks for reaching out' + (last && last.text ? ' about \u201c' + String(last.text).slice(0, 60) + '\u201d' : '') + ' \u2014 we\'re looking into it and will get back to you here shortly."', by: mm.owner ? 'Main admin' : mm.name, t: now() };
        (db.inboxAsk[tid] = db.inboxAsk[tid] || []).push(n); save(); return ok({ note: n, notes: db.inboxAsk[tid] });
      }
      if (b.action === 'hide') { db.inboxHidden[tid] = !!b.hidden; save(); return ok({ hidden: !!b.hidden }); }
      if (method === 'GET' || b.action === 'read') { var th = thread(tid, !/peek=1/.test(url || '')); th.hidden = !!db.inboxHidden[tid]; th.notes = (db.inboxAsk || {})[tid] || []; return ok({ thread: th }); }
      var text = String(b.text || '').trim(); if (!text && !b.img) return err(400, 'Write a reply first');
      var om = { i: db.chats[tid].length, from: 'owner', text: text, t: now(), by: mm.owner ? 'Main admin' : mm.name }; if (b.img) om.src = b.img;
      db.chats[tid].push(om); save();
      return ok({ thread: thread(tid, true), telegram: true });
    },
    'account/owner': function (b) {
      if (b.action === 'channels' || b.action === 'connect-telegram') return ok({ telegram: true, telegramBot: true, email: true });
      if (b.action === 'send') return ok({ sentTo: ['this preview — the code is 123456'] });
      if (b.action === 'set') {
        if (String(b.code) !== '123456') return err(400, 'Wrong code (the preview code is 123456)');
        var o = db.pins.filter(function (p) { return p.owner; })[0]; o.pin = newPin(); db.session = { id: o.id, exp: now() + UNLOCK }; save();
        return ok({ name: o.name, pin: o.pin, ls: {} });
      }
      return err(400, 'Unknown action');
    },
  };
  var f = window.fetch.bind(window);
  window.fetch = function (u, o) {
    var s = String((u && u.url) || u), m = /\/api\/([^?#]+)/.exec(s);
    if (!m) return f(u, o);
    var route = m[1].replace(/\/$/, ''), h = ROUTES[route], method = (o && o.method) || 'GET', body = {};
    try { body = o && o.body ? JSON.parse(o.body) : {}; } catch (e) { /* */ }
    var r = h ? h(body, method, s) : err(404, 'Not available in the preview');
    return new Promise(function (res) { setTimeout(function () { res(new Response(JSON.stringify(r.body), { status: r.status, headers: { 'Content-Type': 'application/json' } })); }, 120); });
  };
})();

'use strict';
/* =====================================================================================================
   Termine (Modul „Dienste & Termine“): wer eingeladen ist, Einladung per Push oder E-Mail, Antwort ohne App
   - Eingeladen: alle Mitglieder (Standard) oder Abteilungen (aus der Mitgliederverwaltung, Hook memberGroups) und/oder einzelne Mitglieder.
     Nur Eingeladene sehen den Termin in der App, können antworten und bekommen Einladung und Erinnerungen.
   - Einladung: wer die App mit Push hat, bekommt Push; alle anderen Eingeladenen mit eigener E-Mail-Adresse eine E-Mail mit zwei Knöpfen
     „Ich komme“ / „Ich komme nicht“. Jede Person nur einmal (aw_invite); nachträglich Eingeladene bekommen die Einladung beim nächsten „Einladen“.
   - Antwort-Link: zufälliges Token je Mitglied und Termin, gespeichert nur als Hash (token_h). Die Seite /p/arbeitseinsatz/#t=… (Mitglieder-App-Adresse)
     zeigt nur diesen Termin und die eigene Antwort; gültig, solange der Termin offen ist und die Person eingeladen bleibt.
   ===================================================================================================== */
const crypto = require('crypto');
const { deD } = require('../../src/util');

const tokH = t => crypto.createHash('sha256').update('aw:' + String(t)).digest('hex');   // Antwort-Link nachschlagen – der Link selbst wird nirgends gespeichert
const TOKEN_RE = /^[A-Za-z0-9_-]{30,40}$/;
const MODES = ['standard', 'custom', 'push'];
const one = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const multi = (v, max) => String(v == null ? '' : v).replace(/\r/g, '').replace(/[\u0000-\u0009\u000b-\u001f<>]/g, ' ').trim().slice(0, max);
const fill = (t, v) => String(t).replace(/\{Vorname\}/g, v.Vorname || '').replace(/\{Verein\}/g, v.Verein || '');
/** Gruß am Ende („Viele Grüße …“) abtrennen: im HTML stehen Karte und Knöpfe davor */
const splitGreeting = t => { const b = String(t).split(/\n{2,}/); const last = b[b.length - 1] || ''; return b.length > 1 && /^(viele|beste|liebe|freundliche|sportliche|herzliche)?\s*grü(ß|ss)e/i.test(last) ? [b.slice(0, -1).join('\n\n'), last] : [t, '']; };

function tables(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS aw_invite (
  id INTEGER PRIMARY KEY, event_id INTEGER NOT NULL REFERENCES aw_event(id), member_id INTEGER NOT NULL REFERENCES members(id),
  via TEXT NOT NULL,                 -- push | mail
  token_h TEXT,                      -- Hash des Antwort-Links (nur bei mail)
  sent_at TEXT NOT NULL DEFAULT (datetime('now','localtime')), UNIQUE(event_id, member_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_awi_token ON aw_invite(token_h) WHERE token_h IS NOT NULL;
`);
}

function activate(ctx, sh) {
  const db = ctx.db, { bad, int, rateLimit, rateLimitKey } = ctx, { P, admin, ACTIVE } = sh;
  tables(db);
  ctx.addColumns('aw_event', { invite: 'TEXT' });   // Eingeladen: NULL = alle Mitglieder, sonst JSON { depts: [IDs], members: [IDs] }
  const mv = () => ctx.isModuleActive('mitglieder');
  const club = () => ctx.getSetting('club_name', 'Verein');
  const fromMv = (name, ...a) => { const x = ctx.callHooksSync(name, ...a).find(y => y.id === 'mitglieder'); return x ? x.result : null; };
  const asyncMv = async (name, ...a) => { const x = (await ctx.callHooks(name, ...a)).find(y => y.id === 'mitglieder'); return x ? x.result : null; };

  /* ---------------------------------------------------------------- Eingeladen */
  const spec = e => { try { const s = e && e.invite ? JSON.parse(e.invite) : null; return s && (s.depts || []).length + (s.members || []).length ? { depts: s.depts || [], members: s.members || [] } : null; } catch (x) { return null; } };
  const activeIds = () => db.prepare(`SELECT m.id FROM members m WHERE ${ACTIVE}`).all().map(r => r.id);
  const deptList = () => (mv() ? (fromMv('departments') || []).filter(d => d.active) : []);
  /** Zwischenspeicher für eine Anfrage: Abteilungs-Mitglieder und aktive Mitglieder nur einmal laden */
  function cache() {
    let groups = null, act = null;
    return {
      dept: id => { if (!groups) groups = new Map(((mv() && fromMv('memberGroups')) || []).filter(g => /^abt:\d+$/.test(g.key)).map(g => [Number(g.key.slice(4)), g.ids])); return groups.get(Number(id)) || []; },
      active: () => (act || (act = new Set(activeIds()))),
    };
  }
  /** Eingeladene eines Termins → Set der Mitglieds-IDs; null = alle Mitglieder. Ohne Mitgliederverwaltung zählen nur einzeln Gewählte. */
  function invitedSet(e, c = cache()) {
    const s = spec(e); if (!s) return null;
    const out = new Set(s.members.map(Number));
    for (const d of s.depts) for (const id of c.dept(d)) out.add(Number(id));
    const act = c.active();
    return new Set([...out].filter(id => act.has(id)));
  }
  const canSee = (e, mid, c) => { const s = invitedSet(e, c); return !s || s.has(Number(mid)); };
  /** alle Eingeladenen (aktive Mitglieder), auch bei „alle“ */
  const targets = (e, c = cache()) => [...(invitedSet(e, c) || c.active())];
  /** Auswahl aus der Anfrage: 'alle' | null | { depts, members } → { v: JSON oder null } | { error } */
  function specInput(x) {
    if (x === undefined) return { keep: true };
    if (!x || x === 'alle' || x.all) return { v: null };
    const ds = new Set(deptList().map(d => d.id)), act = new Set(activeIds());
    const depts = [...new Set((Array.isArray(x.depts) ? x.depts : []).map(Number))].filter(d => ds.has(d)).slice(0, 50);
    const members = [...new Set((Array.isArray(x.members) ? x.members : []).map(Number))].filter(id => act.has(id)).slice(0, 2000);
    if (!depts.length && !members.length) return { error: 'Bitte Abteilungen oder Personen wählen – oder „Alle Mitglieder“.' };
    return { v: JSON.stringify({ depts, members }) };
  }
  /** fürs Protokoll und die Liste: „alle Mitglieder“ bzw. [„Abteilung Tennis“, „Adler, Felix“ …] */
  function specLabel(json) {
    const s = spec({ invite: json }); if (!s) return ['alle Mitglieder'];
    const dn = new Map(deptList().map(d => [d.id, d.name])), lf = ctx.require('./db').lastFirst;
    const names = s.members.length ? db.prepare('SELECT id, name FROM members WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify(s.members)).map(r => lf(r.name)).sort((a, b) => a.localeCompare(b, 'de')) : [];
    const gone = s.depts.filter(d => !dn.has(d)).length;   // Mitgliederverwaltung aus oder Abteilung gelöscht: sichtbar machen statt still leer
    return [...s.depts.filter(d => dn.has(d)).map(d => `Abteilung ${dn.get(d)}`), ...(gone ? [mv() ? (gone === 1 ? '1 gelöschte Abteilung' : `${gone} gelöschte Abteilungen`) : (gone === 1 ? '1 Abteilung (nur mit Mitgliederverwaltung)' : `${gone} Abteilungen (nur mit Mitgliederverwaltung)`)] : []), ...names];
  }
  /** Auswahl für das Fenster (Abteilungen mit Zahl der Personen) */
  const options = () => { const c = cache(); return { depts: deptList().map(d => ({ id: d.id, name: d.name, n: c.dept(d.id).filter(id => c.active().has(Number(id))).length })) }; };

  /* ---------------------------------------------------------------- Einladung */
  const linkBase = () => {   // öffentliche Adresse (Tunnel), sonst die lokale Adresse der Mitglieder-App – wie der Gast-Link im Spielbetrieb
    const pub = ctx.getSetting('ext_tunnel', '0') === '1' ? String(ctx.getSetting('ext_tunnel_url', '') || '').replace(/\/+$/, '') : '';
    const u = pub || String(ctx.getSetting('app_url', '') || '').replace(/\/+$/, '');
    return /^https?:\/\//i.test(u) ? u : '';
  };
  const when = e => `${sh.WDL[sh.isoDow(e.date)]}, ${deD(e.date)}${e.start ? ` ab ${e.start} Uhr` : ''}`;
  const openPosts = e => sh.bringOf(e.id).filter(p => p.taken < p.need);
  /** Standardtext (Platzhalter {Vorname} setzt Clubwerk je Person ein) */
  function template(e) {
    const posts = openPosts(e);
    const text = [`Hallo {Vorname},`, '',
      `wir laden dich herzlich zu unserer ${e.title} ein: ${when(e)}${e.place ? `, ${e.place}` : ''}.`, '',
      e.deadline ? `Bitte sag uns bis zum ${deD(e.deadline)} Bescheid, ob du kommst.` : 'Bitte sag uns Bescheid, ob du kommst.',
      ...(posts.length ? ['', `Jeder bringt etwas mit – gesucht werden noch: ${posts.map(p => `${p.label} (${p.need - p.taken})`).join(', ')}. Was du mitbringst, trägst du bei „Ich komme“ ein.`] : []),
      ...(e.note ? ['', e.note] : []),
      '', 'Viele Grüße', '{Verein}'].join('\n');
    return { subject: `Einladung: ${e.title} am ${deD(e.date)}`, text };
  }
  /** Mitglieder mit eigener, gültiger E-Mail-Adresse (Mitgliederverwaltung) → [{ id, name, first, email }] – jede Person einzeln, auch in Familien */
  async function mailTargets(ids) {
    const infos = mv() && ids.length ? (await asyncMv('memberInfos', ids)) || new Map() : new Map();
    return ids.map(id => infos.get(id)).filter(m => m && m.email && ctx.mail.mailOk(m.email)).map(m => ({ id: m.id, name: m.name, first: m.first_name || String(m.name || '').split(' ')[0], email: m.email }));
  }
  /** Wer bekäme was? → { push: [IDs], mail: [{ id, name, first, email }], none: [IDs], done: n, why } */
  async function plan(e, mode) {
    const c = cache(), all = targets(e, c);
    const done = new Set([...db.prepare('SELECT member_id FROM aw_invite WHERE event_id = ?').all(e.id), ...db.prepare('SELECT member_id FROM aw_signup WHERE event_id = ?').all(e.id)].map(r => r.member_id));
    const todo = all.filter(id => !done.has(id));
    const subs = ctx.push.enabled('termin') ? ctx.push.subscribed(todo) : new Set();
    const push = todo.filter(id => subs.has(id)), rest = todo.filter(id => !subs.has(id));
    const base = linkBase(), mailOn = ctx.mail.ready() && Boolean(base) && mode !== 'push';
    const mail = mailOn ? await mailTargets(rest) : [];
    const mailIds = new Set(mail.map(m => m.id));
    const why = mode === 'push' ? '' : !mv() ? 'Ohne Mitgliederverwaltung gibt es keine E-Mail-Adressen – nur Push.' : !ctx.mail.ready() ? 'Kein Postfach eingerichtet (Einstellungen › Postfach) – nur Push.'
      : !base ? 'Keine Adresse der Mitglieder-App eingetragen (Einstellungen › Mitglieder-App) – ohne sie gibt es keinen Antwort-Link, nur Push.' : '';
    return { push, mail, mailOn: mailOn && mv(), none: rest.filter(id => !mailIds.has(id)), done: all.length - todo.length, total: all.length, why };
  }
  /** Einladungs-Mail an eine Person – dieselbe für Versand, Vorschau und Muster (Mailart arbeitseinsatz.termin). link = persönlicher Antwort-Link */
  function inviteMsg(e, t, m, link, posts, user) {
    const v = { Vorname: m.first, Verein: club() }, subject = fill(t.subject, v).replace(/\s+/g, ' ').trim(), text = fill(t.text, v).trim(), [main, greet] = splitGreeting(text);
    const yes = `${link}&a=ja`, no = `${link}&a=nein`;
    const card = { before: main, title: e.title, after: greet,
      rows: [['Wann', `${when(e)}${e.end ? ` bis ${e.end} Uhr` : ''}`], ['Wo', e.place || ''], ['Antwort bis', e.deadline ? deD(e.deadline) : ''], ['Mitbringliste', posts.map(x => `${x.label} – noch ${x.need - x.taken} gesucht`).join(' · ')]],
      buttons: [{ label: 'Ich komme', url: yes }, { label: 'Ich komme nicht', url: no, outline: true }] };
    return { mailart: 'arbeitseinsatz.termin', raw: true, to: m.email, subject, text: `${text}\n\nIch komme: ${yes}\nIch komme nicht: ${no}`, card, hide: [yes, no, link],
      log: { art: 'termin', memberId: m.id, by: user || null, name: m.name, hide: [yes, no, link] } };   // unter Nachrichten › Gesendet ohne den persönlichen Link
  }
  const PLATZHALTER = '#t=vorschau-ohne-code';
  /** Vorschau „Einladen“: die E-Mails, die gleich rausgehen (Empfänger ohne Push) – ohne Antwort-Link, ohne Eintrag „eingeladen“ */
  async function vorschau(p) {
    const e = termin(p.id); if (!e) throw Object.assign(new Error('Termin nicht gefunden.'), { status: 404 });
    const mode = MODES.includes(p.mode) ? p.mode : 'standard';
    const t = mode === 'custom' ? { subject: one(p.subject, 200), text: multi(p.text, 6000) } : template(e);
    const pl = await plan(e, mode), base = linkBase() || 'https://app.dein-verein.de', posts = openPosts(e);
    return pl.mail.map(m => ({ ...inviteMsg(e, t, m, `${base}/p/arbeitseinsatz/${PLATZHALTER}`, posts, null), platzhalter: true }));
  }
  /** Muster mit erfundenem Termin und Mitglied */
  function muster() {
    const e = { id: 0, title: 'Weihnachtsfeier', date: '2026-12-12', start: '18:00', end: '23:00', place: 'Vereinsheim', deadline: '2026-12-05', note: '' };
    const posts = [{ label: 'Salat', need: 4, taken: 2 }, { label: 'Kuchen', need: 2, taken: 1 }];
    const t = { subject: `Einladung: ${e.title} am ${deD(e.date)}`, text: ['Hallo {Vorname},', '', `wir laden dich herzlich zu unserer ${e.title} ein: ${when(e)}, ${e.place}.`, '', `Bitte sag uns bis zum ${deD(e.deadline)} Bescheid, ob du kommst.`, '', 'Viele Grüße', '{Verein}'].join('\n') };
    return { ...inviteMsg(e, t, { id: 0, first: 'Max', name: 'Max Mustermann', email: 'max.mustermann@beispiel.de' }, `https://app.dein-verein.de/p/arbeitseinsatz/${PLATZHALTER}`, posts, null), platzhalter: true };
  }
  /** Einladen: Push an die mit Push-Abo, E-Mail mit persönlichem Link an die übrigen mit Adresse; jede Person nur einmal */
  async function send(e, opt, user) {
    const mode = MODES.includes(opt && opt.mode) ? opt.mode : 'standard';
    let t = template(e);
    if (mode === 'custom') {
      t = { subject: one(opt.subject, 200), text: multi(opt.text, 6000) };
      if (!t.subject || !t.text) return { error: 'Betreff oder Text der Einladung ist leer.' };
    }
    const p = await plan(e, mode);
    const mark = db.prepare("INSERT INTO aw_invite(event_id, member_id, via, token_h) VALUES (?,?,?,?) ON CONFLICT(event_id, member_id) DO NOTHING");
    // Push zuerst: eingeladen gilt nur, wen ein Handy wirklich erreicht hat – die übrigen bekommen (wenn möglich) gleich die E-Mail
    let pushed = [];
    if (p.push.length) {
      const r = await ctx.push.send(p.push, 'termin', { title: `Neuer Termin: ${e.title}`, body: `${when(e)}${e.deadline ? ` · Antwort bis ${deD(e.deadline)}` : ''}`, url: './#arbeitseinsatz', tag: `aw-termin-${e.id}` }).catch(() => ({}));
      pushed = (r && r.reached) || [];
      for (const id of pushed) mark.run(e.id, id, 'push', null);
    }
    const missed = p.push.filter(id => !pushed.includes(id));
    if (missed.length && p.mailOn) p.mail.push(...(await mailTargets(missed)));
    let mailed = 0, failed = 0, waiting = 0;
    const base = linkBase(), posts = openPosts(e);
    for (const m of p.mail) {
      const tok = crypto.randomBytes(24).toString('base64url'), link = `${base}/p/arbeitseinsatz/#t=${tok}`;
      if (!mark.run(e.id, m.id, 'mail', tokH(tok)).changes) continue;   // gleichzeitig schon eingeladen
      try {
        const r = await ctx.mail.send(inviteMsg(e, t, m, link, posts, user));
        if (r && r.queued) waiting++; else mailed++;   // wartet (Tresor gesperrt, Stundengrenze): geht von selbst raus, steht unter „Gesendet“ als „sendet“
      } catch (x) { failed++; db.prepare('DELETE FROM aw_invite WHERE event_id = ? AND member_id = ?').run(e.id, m.id); }   // beim nächsten „Einladen“ erneut
    }
    const none = p.none.length + missed.filter(id => !p.mail.some(m => m.id === id)).length;
    ctx.audit(user || null, 'Termin: eingeladen', `${e.title} ${deD(e.date)}: ${pushed.length} per Push, ${mailed} per E-Mail${waiting ? `, ${waiting} E-Mail(s) warten auf den Versand` : ''}${failed ? `, ${failed} E-Mail(s) fehlgeschlagen` : ''}${none ? `, ${none} nicht erreicht` : ''}${mode === 'custom' ? ' · angepasster Text' : mode === 'push' ? ' · nur Push' : ''}`);
    return { push: pushed.length, mail: mailed + waiting, waiting, failed, none, done: p.done };
  }
  const termin = id => db.prepare("SELECT * FROM aw_event WHERE id = ? AND kind = 'termin'").get(int(id));
  admin.get('/events/:id/invite', P, ctx.asyncRoute(async (req, res) => {
    const e = termin(req.params.id); if (!e) return bad(res, 'Nicht gefunden.', 404);
    const p = await plan(e, 'standard');
    res.json({ push: p.push.length, mail: p.mail.length, none: p.none.length, done: p.done, total: p.total, why: p.why, ...template(e), active: !e.cancelled && sh.isOpen(e) });
  }));
  admin.post('/events/:id/invite', P, ctx.asyncRoute(async (req, res) => {
    const e = termin(req.params.id); if (!e || e.cancelled || !sh.isOpen(e)) return bad(res, 'Dieser Termin ist nicht (mehr) offen.');
    const r = await send(e, req.body || {}, req.user); if (r.error) return bad(res, r.error);
    res.json(r);
  }));

  /* ---------------------------------------------------------------- Antwort-Link (ohne App, ohne Anmeldung) */
  /** Token → { e, member } – nur solange der Termin offen ist und die Person eingeladen bleibt */
  function byToken(tok) {
    if (typeof tok !== 'string' || !TOKEN_RE.test(tok)) return null;
    const h = tokH(tok), r = db.prepare('SELECT event_id, member_id, token_h FROM aw_invite WHERE token_h = ?').get(h);
    if (!r || !crypto.timingSafeEqual(Buffer.from(r.token_h, 'hex'), Buffer.from(h, 'hex'))) return null;
    const e = db.prepare("SELECT * FROM aw_event WHERE id = ? AND kind = 'termin' AND cancelled = 0").get(r.event_id);
    const m = db.prepare(`SELECT m.id, m.name FROM members m WHERE m.id = ? AND ${ACTIVE}`).get(r.member_id);
    return e && m && sh.isOpen(e) && canSee(e, m.id) ? { e, member: m } : null;
  }
  const GONE = 'Dieser Link gilt nicht (mehr) – der Termin ist vorbei, abgesagt oder du bist nicht mehr eingeladen. Bitte melde dich beim Verein.';
  /** nur dieser Termin und die eigene Antwort – keine Namen anderer */
  const view = x => { const t = sh.termApp(x.e, x.member.id); delete t.ics;
    return { ...t, first: String(x.member.name || '').split(' ')[0], club: club(), contact: sh.cfg().contact || '', max_persons: sh.MAX_PERSONS }; };
  // gebremst je Adresse und je Link (Schlüssel: Hash des Links – das Token selbst steht nirgends); ungültig, abgelaufen und nie vergeben antworten gleich
  const perToken = (k, n) => rateLimitKey(k, n, 60000, req => tokH(req.params.token));
  ctx.public.get('/t/:token', rateLimit('awlink', 60, 60000), perToken('awlinkt', 30), (req, res) => {
    const x = byToken(req.params.token); if (!x) return res.status(404).json({ error: GONE });
    res.set('Cache-Control', 'no-store').json(view(x));
  });
  ctx.public.post('/t/:token', rateLimit('awlinkw', 20, 60000), perToken('awlinktw', 10), (req, res) => {
    const x = byToken(req.params.token); if (!x) return res.status(404).json({ error: GONE });
    const r = sh.saveAnswer(x.e, x.member, req.body || {}, 'link'); if (r.error) return bad(res, r.error);
    res.set('Cache-Control', 'no-store').json(view(x));
  });

  const dropEvent = id => db.prepare('DELETE FROM aw_invite WHERE event_id = ?').run(id);
  /** Mitglied zusammengeführt (intoId) oder gelöscht: einzeln Eingeladene stehen als ID in aw_event.invite – dort umschreiben bzw. entfernen */
  function memberRemoved(fromId, intoId) {
    for (const e of db.prepare("SELECT id, invite FROM aw_event WHERE invite IS NOT NULL").all()) {
      const s = spec(e); if (!s || !s.members.includes(Number(fromId))) continue;
      const members = [...new Set(s.members.map(id => (id === Number(fromId) ? (intoId ? Number(intoId) : null) : id)).filter(Boolean))];
      db.prepare('UPDATE aw_event SET invite = ? WHERE id = ?').run(JSON.stringify({ depts: s.depts, members }), e.id);
    }
  }
  return { cache, memberRemoved, invitedSet, canSee, targets, specInput, specLabel, options, send, dropEvent, vorschau, muster };
}

module.exports = { activate, tokH };

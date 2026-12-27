'use strict';
/* =====================================================================================================
   Termine (Modul „Dienste & Termine“): wer eingeladen ist, Einladung per Push oder E-Mail, Antwort ohne App
   - Eingeladen: alle Mitglieder (Standard) oder Abteilungen (aus der Mitgliederverwaltung, Hook memberGroups) und/oder einzelne Mitglieder.
     Nur Eingeladene sehen den Termin in der App, können antworten und bekommen Einladung und Erinnerungen.
   - Einladung: jede eingeladene Person mit eigener E-Mail-Adresse bekommt eine E-Mail mit zwei Knöpfen „Ich komme“ / „Ich komme nicht“,
     wer die App mit Push hat, zusätzlich Push. Je Person und Weg nur einmal (aw_invite.push / .mail); beim nächsten „Einladen“ bekommen
     nachträglich Eingeladene beides und bisher nur per Push Eingeladene die E-Mail nachgereicht. Wer schon geantwortet hat, bekommt nichts mehr.
   - Erinnern („Ohne Antwort erinnern“, und am Tag der Antwortfrist von selbst): Push und E-Mail an alle Eingeladenen ohne Antwort.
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
  via TEXT NOT NULL,                 -- push | mail | beide (Anzeige; maßgeblich sind push und mail)
  token_h TEXT,                      -- Hash des Antwort-Links aus der Einladungs-Mail
  sent_at TEXT NOT NULL DEFAULT (datetime('now','localtime')), UNIQUE(event_id, member_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_awi_token ON aw_invite(token_h) WHERE token_h IS NOT NULL;
CREATE TABLE IF NOT EXISTS aw_link (            -- weitere Antwort-Links (Erinnerungs-Mails); der Link der Einladung bleibt gültig
  token_h TEXT PRIMARY KEY, event_id INTEGER NOT NULL REFERENCES aw_event(id), member_id INTEGER NOT NULL REFERENCES members(id),
  sent_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
`);
}

function activate(ctx, sh) {
  const db = ctx.db, { bad, int, rateLimit, rateLimitKey } = ctx, { P, admin, ACTIVE } = sh;
  tables(db);
  // push: NULL | 'offen' (Push läuft gerade – ein Neustart nimmt es zurück) | 'ja' (ein Handy hat ihn angenommen); mail: 1 = Einladungs-Mail ging raus
  ctx.addColumns('aw_invite', { push: 'TEXT', mail: 'INTEGER NOT NULL DEFAULT 0' });
  db.prepare("UPDATE aw_invite SET push = 'ja' WHERE push IS NULL AND via IN ('push','beide')").run();   // Einladungen von vorher: ein Weg je Person
  db.prepare("UPDATE aw_invite SET mail = 1 WHERE mail = 0 AND via IN ('mail','beide')").run();
  ctx.addColumns('aw_event', { invite: 'TEXT' });
  ctx.addColumns('aw_event', { invite_text: 'TEXT', invite_auto: 'INTEGER NOT NULL DEFAULT 0', remind_text: 'TEXT', remind_at: 'TEXT', remind_n: 'INTEGER' });   // zuletzt verwendeter angepasster Text { subject, text, at, base } je Termin (Einladung / Erinnerung); Haken „Neue Mitglieder automatisch nachladen“   // Eingeladen: NULL = alle Mitglieder, sonst JSON { depts: [IDs], members: [IDs] }
  const mv = () => ctx.isModuleActive('mitglieder');
  const club = () => ctx.getSetting('club_name', 'Verein');
  const fromMv = (name, ...a) => { const x = ctx.callHooksSync(name, ...a).find(y => y.id === 'mitglieder'); return x ? x.result : null; };
  const asyncMv = async (name, ...a) => { const x = (await ctx.callHooks(name, ...a)).find(y => y.id === 'mitglieder'); return x ? x.result : null; };

  /* ---------------------------------------------------------------- Eingeladen */
  /* leere Auswahl (alle einzeln Eingeladenen gelöscht) bleibt „niemand“ – nie „alle Mitglieder“; anlegen lässt sie sich nicht (specInput) */
  const spec = e => { try { const s = e && e.invite ? JSON.parse(e.invite) : null; return s && (Array.isArray(s.depts) || Array.isArray(s.members)) ? { depts: s.depts || [], members: s.members || [] } : null; } catch (x) { return null; } };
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
  function specInput(x, cur) {   // cur: gespeicherte Auswahl (JSON) – ist sie leer (Eingeladene gelöscht) und kommt sie leer zurück, bleibt sie
    if (x === undefined) return { keep: true };
    if (!x || x === 'alle' || x.all) return { v: null };
    const ds = new Set(deptList().map(d => d.id)), act = new Set(activeIds());
    const depts = [...new Set((Array.isArray(x.depts) ? x.depts : []).map(Number))].filter(d => ds.has(d)).slice(0, 50);
    const members = [...new Set((Array.isArray(x.members) ? x.members : []).map(Number))].filter(id => act.has(id)).slice(0, 2000);
    if (!depts.length && !members.length) {
      const was = typeof cur === 'string' ? spec({ invite: cur }) : null, leer = v => !Array.isArray(v) || !v.length;
      if (was && !was.depts.length && !was.members.length && leer(x.depts) && leer(x.members)) return { v: cur };
      return { error: 'Bitte Abteilungen oder Personen wählen – oder „Alle Mitglieder“.' };
    }
    return { v: JSON.stringify({ depts, members }) };
  }
  /** fürs Protokoll und die Liste: „alle Mitglieder“ bzw. [„Abteilung Tennis“, „Adler, Felix“ …] */
  function specLabel(json) {
    const s = spec({ invite: json }); if (!s) return ['alle Mitglieder'];
    if (!s.depts.length && !s.members.length) return ['niemand (die eingeladenen Personen wurden gelöscht)'];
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
      `wir laden dich herzlich ein: „${e.title}“ am ${when(e)}${e.place ? `, ${e.place}` : ''}.`, '',
      e.deadline ? `Bitte sag uns bis zum ${deD(e.deadline)} Bescheid, ob du kommst.` : 'Bitte sag uns Bescheid, ob du kommst.',
      ...(posts.length ? ['', `Jeder bringt etwas mit – gesucht werden noch: ${posts.map(p => `${p.label} (${p.need - p.taken})`).join(', ')}. Was du mitbringst, trägst du bei „Ich komme“ ein.`] : []),
      ...(e.note ? ['', e.note] : []),
      '', 'Viele Grüße', '{Verein}'].join('\n');
    return { subject: `Einladung: ${e.title} am ${deD(e.date)}`, text };
  }
  /** Mitglieder mit eigener, gültiger E-Mail-Adresse (Mitgliederverwaltung) → [{ id, name, first, email }] – jede Person einzeln, auch in Familien */
  async function mailTargets(ids) {
    const infos = mv() && ids.length ? (await asyncMv('memberInfos', ids)) || new Map() : new Map();
    const okMail = a => Boolean(a) && ctx.mail.mailOk(a);   // Tresor gesperrt: Platzhalter-Adresse (gesperrt-<id>@clubwerk.invalid) zählt – die Mail wartet und geht nach dem Entsperren an die echte Adresse
    // ohne eigene Adresse: die des Familienoberhaupts, sonst die des Zahlers (wie beim Austritt in der Mitgliederverwaltung) – die Antwort bleibt je Person
    const need = [...new Set([...infos.values()].filter(m => m && !okMail(m.email)).flatMap(m => [m.family_of, m.payer]).filter(x => x && !infos.has(x)))];
    const more = need.length ? (await asyncMv('memberInfos', need)) || new Map() : new Map();
    const info = id => infos.get(id) || more.get(id);
    const first = m => m.first_name || String(m.name || '').split(' ')[0];
    return ids.map(id => { const m = infos.get(id); if (!m) return null;
      if (okMail(m.email)) return { id: m.id, name: m.name, first: first(m), email: m.email, via: null };
      const h = [m.family_of, m.payer].map(x => x && x !== id ? info(x) : null).find(x => x && okMail(x.email));
      return h ? { id: m.id, name: m.name, first: first(m), email: h.email, via: h.name, viaFirst: first(h) } : null; }).filter(Boolean);
  }
  /** Wer bekäme was? → { push: [IDs], mail: [{ id, name, first, email }], nach: E-Mails an bisher nur per Push Eingeladene, neu, done: schon über alle
   *  möglichen Wege eingeladen, none: weder App mit Push noch E-Mail, answered: haben schon geantwortet, total, why } – wer geantwortet hat, bekommt nichts */
  async function plan(e, mode, only) {
    const c = cache(), all = targets(e, c);
    const answered = new Set(db.prepare('SELECT member_id FROM aw_signup WHERE event_id = ?').all(e.id).map(r => r.member_id));
    const rows = new Map(db.prepare('SELECT member_id, push, mail FROM aw_invite WHERE event_id = ?').all(e.id).map(r => [r.member_id, r]));
    const open = all.filter(id => !answered.has(id) && (!only || only.includes(id))), row = id => rows.get(id) || {};
    const subs = ctx.push.enabled('termin') ? ctx.push.subscribed(open) : new Set();
    const push = open.filter(id => subs.has(id) && row(id).push !== 'ja');
    const base = linkBase(), mailOn = ctx.mail.ready() && Boolean(base) && mode !== 'push';
    const withMail = mv() ? await mailTargets(open) : [], hasMail = new Set(withMail.map(m => m.id));
    const mail = mailOn ? withMail.filter(m => !row(m.id).mail) : [];
    const pushSet = new Set(push), mailSet = new Set(mail.map(m => m.id));
    const why = mode === 'push' ? '' : !mv() ? 'Ohne Mitgliederverwaltung gibt es keine E-Mail-Adressen – nur Push.' : !ctx.mail.ready() ? 'Kein Postfach eingerichtet (Einstellungen › Postfach) – nur Push.'
      : !base ? 'Keine Adresse der Mitglieder-App eingetragen (Einstellungen › Mitglieder-App) – ohne sie gibt es keinen Antwort-Link, nur Push.' : '';
    return { via: mail.filter(x => x.via).length, push, mail, mailOn: mailOn && mv(), nach: mail.filter(m => row(m.id).push === 'ja').length, neu: open.filter(id => !rows.has(id) && (pushSet.has(id) || mailSet.has(id))).length,
      done: open.filter(id => rows.has(id) && !pushSet.has(id) && !mailSet.has(id)).length, none: open.filter(id => !subs.has(id) && !hasMail.has(id) && !rows.has(id)).length,
      answered: all.filter(id => answered.has(id)).length, total: all.length, why };
  }
  /** Einladungs-Mail an eine Person – dieselbe für Versand, Vorschau und Muster (Mailart arbeitseinsatz.termin). link = persönlicher Antwort-Link */
  function inviteMsg(e, t, m, link, posts, user) {
    // ohne eigene Adresse geht die Mail an das Familienoberhaupt bzw. den Zahler: Anrede an diese Person, ein Satz sagt, für wen die Einladung gilt
    const v = { Vorname: m.via ? m.viaFirst : m.first, Verein: club() }, subject = fill(t.subject, v).replace(/\s+/g, ' ').trim() + (m.via ? ` (für ${m.name})` : '');
    let text = fill(t.text, v).trim();
    if (m.via) { const satz = `Diese Einladung gilt für ${m.name}, für die keine eigene E-Mail-Adresse hinterlegt ist. Bitte antworte für diese Person mit den Knöpfen unten.`; text = /^[^\n]*\n\n/.test(text) ? text.replace(/^([^\n]*)\n\n/, (_, g) => `${g}\n\n${satz}\n\n`) : `${text}\n\n${satz}`; }
    const [main, greet] = splitGreeting(text);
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
    const t = { subject: `Einladung: ${e.title} am ${deD(e.date)}`, text: ['Hallo {Vorname},', '', `wir laden dich herzlich ein: „${e.title}“ am ${when(e)}, ${e.place}.`, '', `Bitte sag uns bis zum ${deD(e.deadline)} Bescheid, ob du kommst.`, '', 'Viele Grüße', '{Verein}'].join('\n') };
    return { ...inviteMsg(e, t, { id: 0, first: 'Max', name: 'Max Mustermann', email: 'max.mustermann@beispiel.de' }, `https://app.dein-verein.de/p/arbeitseinsatz/${PLATZHALTER}`, posts, null), platzhalter: true };
  }
  /* Einladen läuft als Hintergrundauftrag (ctx.versand, src/versand.js): die Anfrage antwortet sofort mit der Auftragsnummer, das Fenster zeigt den Fortschritt.
     Je Termin höchstens ein laufender Versand. Vorbereitung: Push an die mit Push-Abo (vorher als eingeladen vermerkt – ein Neustart mittendrin schickt nichts doppelt,
     wer nicht erreicht wurde, wird wieder frei und bekommt die E-Mail), danach je Person eine E-Mail mit persönlichem Link, gebaut erst beim Senden. */
  const VIA = "via = CASE WHEN COALESCE(push, '') = 'ja' AND mail = 1 THEN 'beide' WHEN mail = 1 THEN 'mail' ELSE 'push' END";
  /** Push gleich unterwegs: vorläufig vermerken (niemand anderes schickt ihn gleichzeitig) */
  const pushMark = (eid, mid) => db.prepare("INSERT INTO aw_invite(event_id, member_id, via, push) VALUES (?,?,'push','offen') ON CONFLICT(event_id, member_id) DO UPDATE SET push = 'offen' WHERE push IS NULL").run(eid, mid);
  /** nach dem Push: angenommen → 'ja', sonst zurücknehmen; leere Zeilen weg (auch nach einem Neustart mitten im Push) */
  const pushSettle = (eid, reached) => db.transaction(() => {
    for (const id of reached) db.prepare("UPDATE aw_invite SET push = 'ja' WHERE event_id = ? AND member_id = ? AND push = 'offen'").run(eid, id);
    db.prepare("UPDATE aw_invite SET push = NULL WHERE event_id = ? AND push = 'offen'").run(eid);
    db.prepare('DELETE FROM aw_invite WHERE event_id = ? AND push IS NULL AND mail = 0').run(eid);
    db.prepare(`UPDATE aw_invite SET ${VIA} WHERE event_id = ?`).run(eid);
  })();
  /** E-Mail gleich unterwegs: vermerken mit Hash des Links → false, wenn sie schon eine bekam */
  const mailMark = (eid, mid, h) => db.prepare(`INSERT INTO aw_invite(event_id, member_id, via, token_h, mail) VALUES (?,?,'mail',?,1) ON CONFLICT(event_id, member_id) DO UPDATE SET mail = 1, token_h = excluded.token_h, ${VIA.replace(/mail = 1/g, '1')} WHERE mail = 0`).run(eid, mid, h).changes > 0;
  const mailUndo = (eid, mid) => db.transaction(() => {
    db.prepare(`UPDATE aw_invite SET mail = 0, token_h = NULL WHERE event_id = ? AND member_id = ?`).run(eid, mid);
    db.prepare('DELETE FROM aw_invite WHERE event_id = ? AND member_id = ? AND push IS NULL AND mail = 0').run(eid, mid);
    db.prepare(`UPDATE aw_invite SET ${VIA} WHERE event_id = ? AND member_id = ?`).run(eid, mid);
  })();
  const textOf = (e, p) => (p.mode === 'custom' ? { subject: p.subject, text: p.text } : template(e));
  ctx.versand.art('termin', {
    async start(job, add) {
      const e = termin(job.params.id); if (!e || e.cancelled || !sh.isOpen(e)) throw new Error('Dieser Termin ist nicht (mehr) offen.');
      pushSettle(e.id, []);   // vorläufige Push-Vermerke einer unterbrochenen Vorbereitung zurücknehmen (ein zweiter Push mit demselben Kennzeichen ersetzt auf dem Handy den ersten)
      const p = await plan(e, job.params.mode, job.params.only);
      for (const id of p.push) pushMark(e.id, id);
      let reached = [];
      if (p.push.length) {
        const r = await ctx.push.send(p.push, 'termin', { title: `Neuer Termin: ${e.title}`, body: `${when(e)}${e.deadline ? ` · Antwort bis ${deD(e.deadline)}` : ''}`, url: './#arbeitseinsatz', tag: `aw-termin-${e.id}` }).catch(() => ({}));
        reached = (r && r.reached) || [];
      }
      pushSettle(e.id, reached);
      add(p.mail.map(m => ({ member_id: m.id })));
      return { push: reached.length, nach: p.nach, none: p.none, done: p.done, answered: p.answered };
    },
    async item(it, job, sendMail) {
      const e = termin(job.params.id); if (!e || e.cancelled || !sh.isOpen(e)) return { skip: 'Termin nicht mehr offen' };
      if (!canSee(e, it.member_id)) return { skip: 'nicht mehr eingeladen' };
      if (db.prepare('SELECT 1 FROM aw_signup WHERE event_id = ? AND member_id = ?').get(e.id, it.member_id)) return { skip: 'hat inzwischen geantwortet' };
      const [m] = await mailTargets([it.member_id]); if (!m) return { skip: 'keine E-Mail-Adresse mehr' };
      const tok = crypto.randomBytes(24).toString('base64url'), link = `${linkBase()}/p/arbeitseinsatz/#t=${tok}`;
      if (!mailMark(e.id, m.id, tokH(tok))) return { skip: 'hat die E-Mail schon' };
      try { return await sendMail(inviteMsg(e, textOf(e, job.params), m, link, openPosts(e), job.by)); }   // wartet (Tresor gesperrt, Stundengrenze): geht von selbst raus
      catch (x) { mailUndo(e.id, m.id); throw x; }   // beim nächsten „Einladen“ erneut
    },
    done(job, st) {
      const e = termin(job.params.id) || { title: job.title, date: '' }, i = st.info || {};
      ctx.audit(job.by, 'Termin: eingeladen', `${e.title} ${e.date ? deD(e.date) : ''}: ${i.push || 0} per Push, ${st.ok + st.waiting} per E-Mail${i.nach ? ` (davon ${i.nach} nachgereicht an bisher nur per Push Eingeladene)` : ''}${st.waiting ? `, ${st.waiting} E-Mail(s) warten auf den Versand` : ''}${st.failed.length ? `, ${st.failed.length} E-Mail(s) fehlgeschlagen` : ''}${i.none ? `, ${i.none} nicht erreicht` : ''}${job.params.auto ? ' · automatisch nachgeladen' : ''}${job.params.mode === 'custom' ? ' · angepasster Text' : job.params.mode === 'push' ? ' · nur Push' : ''}${st.state === 'abgebrochen' ? ` · abgebrochen: ${st.note}` : ''}`);
    },
  });
  /** Text der Erinnerung („Ohne Antwort erinnern“, Antwortfrist) – {Vorname} und {Verein} setzt Clubwerk je Person ein */
  const remindDefault = e => ({ subject: `Erinnerung: ${e.title} am ${deD(e.date)}`, text: ['Hallo {Vorname},', '', `von dir fehlt uns noch die Antwort zu „${e.title}“ am ${when(e)}${e.place ? `, ${e.place}` : ''}.`, '',
    e.deadline ? `Bitte sag uns bis zum ${deD(e.deadline)} Bescheid, ob du kommst.` : 'Bitte sag uns Bescheid, ob du kommst.', '', 'Viele Grüße', '{Verein}'].join('\n') });
  /** Text der Erinnerung eines Auftrags oder einer Vorschau: angepasst (mode custom) oder Standardtext */
  const remindText = (e, p) => (p && p.mode === 'custom' && p.subject && p.text ? { subject: p.subject, text: p.text } : remindDefault(e));
  /* Erinnerungs-Mail: je Person ein eigener Antwort-Link (aw_link) – der Link aus der Einladung gilt weiter. Höchstens eine Erinnerung je Termin gleichzeitig. */
  ctx.versand.art('termin-erinnerung', {
    async item(it, job, sendMail) {
      const e = termin(job.params.id); if (!e || e.cancelled || !sh.isOpen(e)) return { skip: 'Termin nicht mehr offen' };
      if (!canSee(e, it.member_id)) return { skip: 'nicht mehr eingeladen' };
      if (db.prepare('SELECT 1 FROM aw_signup WHERE event_id = ? AND member_id = ?').get(e.id, it.member_id)) return { skip: 'hat inzwischen geantwortet' };
      const [m] = await mailTargets([it.member_id]); if (!m) return { skip: 'keine E-Mail-Adresse mehr' };
      const tok = crypto.randomBytes(24).toString('base64url'), link = `${linkBase()}/p/arbeitseinsatz/#t=${tok}`;
      db.prepare('INSERT INTO aw_link(token_h, event_id, member_id) VALUES (?,?,?)').run(tokH(tok), e.id, m.id);
      return sendMail(remindMsg(e, m, link, job.by, job.params));
    },
  });
  /** Erinnerungs-Mail an eine Person – für Versand, Vorschau und Muster (Mailart arbeitseinsatz.termin-erinnerung) */
  function remindMsg(e, m, link, user, p) { return { ...inviteMsg(e, remindText(e, p), m, link, openPosts(e), user), mailart: 'arbeitseinsatz.termin-erinnerung' }; }
  /** Wer bekäme die Erinnerung? → { open: IDs ohne Antwort, push: IDs mit Push-Abo, mail: [{ id, name, first, email, via }], none, why } */
  async function remindPlan(e) {
    const answered = new Set(db.prepare('SELECT member_id FROM aw_signup WHERE event_id = ?').all(e.id).map(r => r.member_id));
    const open = targets(e).filter(id => !answered.has(id));
    const subs = ctx.push.enabled('termin') ? ctx.push.subscribed(open) : new Set();
    const mailOn = ctx.mail.ready() && Boolean(linkBase()) && mv();
    const mail = mailOn ? await mailTargets(open) : [], has = new Set(mail.map(m => m.id));
    const why = !mv() ? 'Ohne Mitgliederverwaltung gibt es keine E-Mail-Adressen – nur Push.' : !ctx.mail.ready() ? 'Kein Postfach eingerichtet (Einstellungen › Postfach) – nur Push.'
      : !linkBase() ? 'Keine Adresse der Mitglieder-App eingetragen (Einstellungen › Mitglieder-App) – ohne sie gibt es keinen Antwort-Link, nur Push.' : '';
    return { open, push: open.filter(id => subs.has(id)), mail, none: open.filter(id => !subs.has(id) && !has.has(id)).length, why };
  }
  /** Ohne Antwort erinnern: Push an alle Eingeladenen ohne Antwort mit App und – außer bei mode „push“ – E-Mail (im Hintergrund) an alle mit Adresse.
   *  opt: { mode: standard | custom | push, subject, text }; ohne opt (automatische Erinnerung vor Fristende) gilt der gemerkte Text, solange der Termin unverändert ist. → { n, push, mail, job } oder { error } */
  async function remind(e, user, opt) {
    if (!sh.isOpen(e)) return { error: 'Dieser Termin ist nicht (mehr) offen.' };
    if (ctx.versand.running(`erinnerung:${e.id}`)) return { error: 'Für diesen Termin läuft gerade schon eine Erinnerung.' };   // auch kein zweiter Push
    const sv = savedRemind(e), t = opt || (sv && !isStale(e, sv) ? { mode: 'custom', ...sv } : {});
    const mode = MODES.includes(t.mode) ? t.mode : 'standard', params = { id: e.id, mode };
    if (mode === 'custom') { Object.assign(params, { subject: one(t.subject, 200), text: multi(t.text, 6000) }); if (!params.subject || !params.text) return { error: 'Betreff oder Text der Erinnerung ist leer.' }; }
    const p = await remindPlan(e);
    if (mode === 'custom' && opt && !ctx.versand.running(`erinnerung:${e.id}`)) saveRemind(e, params, user);   // gleich beim Klick merken
    if (p.open.length) ctx.push.send(p.open, 'termin', { title: `Bitte antworten: ${e.title}`, body: `${when(e)}${e.deadline ? ` · Antwort bis ${deD(e.deadline)}` : ''}`, url: './#arbeitseinsatz', tag: `aw-termin-${e.id}` }).catch(() => {});
    const list = mode === 'push' ? [] : p.mail;
    const job = list.length ? ctx.versand.start({ art: 'termin-erinnerung', key: `erinnerung:${e.id}`, title: e.title, params, items: list.map(m => ({ member_id: m.id })), by: user }).id : null;
    const n = new Set([...p.push, ...list.map(m => m.id)]).size;   // wer über Push oder E-Mail erreicht wird – „Zuletzt erinnert am … (an n Mitglieder)“
    if (n) db.prepare("UPDATE aw_event SET remind_at = datetime('now','localtime'), remind_n = ? WHERE id = ?").run(n, e.id);
    return { n: p.open.length, push: p.push.length, mail: list.length, job };
  }
  const remindMuster = () => { const e = { id: 0, title: 'Weihnachtsfeier', date: '2026-12-12', start: '18:00', end: '23:00', place: 'Vereinsheim', deadline: '2026-12-05', note: '' };
    return { ...inviteMsg(e, remindText(e), { id: 0, first: 'Max', name: 'Max Mustermann', email: 'max.mustermann@beispiel.de' }, `https://app.dein-verein.de/p/arbeitseinsatz/${PLATZHALTER}`, [], null), mailart: 'arbeitseinsatz.termin-erinnerung', platzhalter: true }; };
  async function remindVorschau(p) {
    const e = termin(p.id); if (!e) throw Object.assign(new Error('Termin nicht gefunden.'), { status: 404 });
    const t = p.mode === 'custom' ? { mode: 'custom', subject: one(p.subject, 200), text: multi(p.text, 6000) } : {};
    if (t.mode === 'custom' && (!t.subject || !t.text)) throw Object.assign(new Error('Betreff oder Text der Erinnerung ist leer.'), { status: 400 });
    const base = linkBase() || 'https://app.dein-verein.de';
    return (await remindPlan(e)).mail.map(m => ({ ...remindMsg(e, m, `${base}/p/arbeitseinsatz/${PLATZHALTER}`, null, t), platzhalter: true }));
  }
  /** Zuletzt verwendeten angepassten Text je Termin merken (Platzhalter bleiben stehen) */
  const savedText = e => { try { const t = e && e.invite_text ? JSON.parse(e.invite_text) : null; return t && t.subject && t.text ? t : null; } catch (x) { return null; } };
  const factsOf = e => crypto.createHash('sha1').update(JSON.stringify([e.title, e.date, e.start, e.end, e.place, e.deadline, e.note])).digest('hex').slice(0, 16);   // Angaben des Termins, die im Standardtext stehen (ohne Mitbringliste, die sich mit jeder Zusage ändert)
  const savedRemind = e => { try { const t = e && e.remind_text ? JSON.parse(e.remind_text) : null; return t && t.subject && t.text ? t : null; } catch (x) { return null; } };
  const isStale = (e, t = savedText(e)) => Boolean(t && t.base && t.base !== factsOf(e));
  const TXT_LABELS = { subject: 'Betreff', text: ['Text', 'text'] };
  function saveText(e, p, user) {
    const before = savedText(e) || {}, at = db.prepare("SELECT datetime('now','localtime') AS t").get().t.slice(0, 16);
    db.prepare('UPDATE aw_event SET invite_text = ? WHERE id = ?').run(JSON.stringify({ subject: p.subject, text: p.text, at, base: factsOf(e) }), e.id);
    const d = ctx.auditDiff(TXT_LABELS, before, p); if (d) ctx.audit(user, 'Termin: Einladungstext gemerkt', `${e.title} ${deD(e.date)}: ${d}`);
  }
  function saveRemind(e, p, user) {
    const before = savedRemind(e) || {}, at = db.prepare("SELECT datetime('now','localtime') AS t").get().t.slice(0, 16);
    db.prepare('UPDATE aw_event SET remind_text = ? WHERE id = ?').run(JSON.stringify({ subject: p.subject, text: p.text, at, base: factsOf(e) }), e.id);
    const d = ctx.auditDiff(TXT_LABELS, before, p); if (d) ctx.audit(user, 'Termin: Erinnerungstext gemerkt', `${e.title} ${deD(e.date)}: ${d}`);
  }
  /** Einladen starten → { job } bzw. { job, running: true } (läuft schon) oder { error } */
  function send(e, opt, user, only) {   // only: nur der interne Nachlade-Lauf (Liste der Mitglieds-IDs), nie aus der Anfrage
    const mode = MODES.includes(opt && opt.mode) ? opt.mode : 'standard';
    const params = { id: e.id, mode, ...(only ? { only, auto: true } : {}) };
    if (mode === 'custom') {
      Object.assign(params, { subject: one(opt.subject, 200), text: multi(opt.text, 6000) });
      if (!params.subject || !params.text) return { error: 'Betreff oder Text der Einladung ist leer.' };
    }
    if (mode === 'custom' && !only && !ctx.versand.running(`termin:${e.id}`)) saveText(e, params, user);   // gleich beim Klick merken, nicht erst nach dem Versand (läuft schon einer, startet nichts und merkt nichts)
    const r = ctx.versand.start({ art: 'termin', key: `termin:${e.id}`, title: e.title, params, by: user });
    return { job: r.id, ...(r.running ? { running: true } : {}) };
  }
  const termin = id => db.prepare("SELECT * FROM aw_event WHERE id = ? AND kind = 'termin'").get(int(id));
  admin.get('/events/:id/invite', P, ctx.asyncRoute(async (req, res) => {
    const e = termin(req.params.id); if (!e) return bad(res, 'Nicht gefunden.', 404);
    const p = await plan(e, 'standard');
    res.json({ push: p.push.length, mail: p.mail.length, via: p.via, nach: p.nach, neu: p.neu, none: p.none, done: p.done, answered: p.answered, total: p.total, why: p.why, ...template(e), saved: savedText(e), stale: isStale(e), auto: Boolean(e.invite_auto), active: !e.cancelled && sh.isOpen(e), job: ctx.versand.running(`termin:${e.id}`) });
  }));
  admin.post('/events/:id/invite', P, (req, res) => {
    const e = termin(req.params.id); if (!e || e.cancelled || !sh.isOpen(e)) return bad(res, 'Dieser Termin ist nicht (mehr) offen.');
    const r = send(e, req.body || {}, req.user); if (r.error) return bad(res, r.error);
    if (r.running) return res.status(409).json({ error: 'Für diesen Termin werden gerade schon Einladungen verschickt.', job: r.job, running: true });
    res.json(r);
  });
  /* Ohne Antwort erinnern: Vorschau (Zahlen, Text) und Senden – das Fenster im Browser zeigt erst, dann sendet es */
  admin.get('/events/:id/ask', P, ctx.asyncRoute(async (req, res) => {
    const e = termin(req.params.id); if (!e) return bad(res, 'Nicht gefunden.', 404);
    const p = await remindPlan(e), sv = savedRemind(e);
    res.json({ push: p.push.length, mail: p.mail.length, via: p.mail.filter(m => m.via).length, none: p.none, total: p.open.length, why: p.why, remind_at: e.remind_at, remind_n: e.remind_n, ...remindDefault(e), saved: sv, stale: isStale(e, sv), active: !e.cancelled && sh.isOpen(e), job: ctx.versand.running(`erinnerung:${e.id}`) });
  }));
  admin.post('/events/:id/ask', P, ctx.asyncRoute(async (req, res) => {
    const e = termin(req.params.id); if (!e || e.cancelled) return bad(res, 'Nicht gefunden.', 404);
    const r = await remind(e, req.user, req.body || {}); if (r.error) return bad(res, r.error);
    const m = (req.body || {}).mode, wer = `${r.n} ${r.n === 1 ? 'Mitglied' : 'Mitglieder'}`;
    ctx.audit(req.user, 'Termin: um Antwort gebeten', `${e.title} ${deD(e.date)}: ${wer} (${r.push} per Push, ${r.mail} per E-Mail)${m === 'custom' ? ' · angepasster Text' : m === 'push' ? ' · nur Push' : ''}`);
    res.json({ ok: true, count: r.n, push: r.push, mail: r.mail, job: r.job });
  }));
  admin.delete('/events/:id/ask', P, (req, res) => {
    const e = termin(req.params.id); if (!e) return bad(res, 'Nicht gefunden.', 404);
    if (savedRemind(e)) { db.prepare('UPDATE aw_event SET remind_text = NULL WHERE id = ?').run(e.id); ctx.audit(req.user, 'Termin: Erinnerungstext zurückgesetzt', `${e.title} ${deD(e.date)}: wieder der Standardtext`); }
    res.json({ ok: true });
  });
  admin.post('/events/:id/invite-auto', P, (req, res) => {
    const e = termin(req.params.id); if (!e || e.cancelled || !sh.isOpen(e)) return bad(res, 'Dieser Termin ist nicht (mehr) offen.');
    const on = (req.body || {}).on ? 1 : 0;
    if (on !== (e.invite_auto ? 1 : 0)) { db.prepare('UPDATE aw_event SET invite_auto = ? WHERE id = ?').run(on, e.id); ctx.audit(req.user, 'Termin: Neue automatisch nachladen', `${e.title} ${deD(e.date)}: ${on ? 'ein' : 'aus'}`); }
    res.json({ ok: true });
  });
  /** Täglich (Tagesjob des Moduls): Neue in der Auswahl „Eingeladen“ ohne Einladung nachladen – nur Termine mit Haken, offener Antwortfrist und mindestens einer früheren Einladung */
  async function nachladen(today) {
    for (const e of db.prepare("SELECT * FROM aw_event WHERE kind = 'termin' AND invite_auto = 1 AND cancelled = 0 AND COALESCE(deadline, date) >= ?").all(today)) {
      try {
      if (!sh.isOpen(e) || !db.prepare('SELECT 1 FROM aw_invite WHERE event_id = ?').get(e.id)) continue;
      const have = new Set(db.prepare('SELECT member_id FROM aw_invite WHERE event_id = ?').all(e.id).map(r => r.member_id));
      const only = targets(e).filter(id => !have.has(id)); if (!only.length) continue;
      const t = isStale(e) ? null : savedText(e), mode = t ? 'custom' : 'standard';   // veralteter Text (Termin seither geändert) → Standardtext
      const p = await plan(e, mode, only); if (!p.push.length && !p.mail.length) continue;
      send(e, { mode, ...(t ? { subject: t.subject, text: t.text } : {}) }, { name: 'Clubwerk', username: 'Clubwerk' }, only);
      } catch (x) { console.error('Termin: Neue nachladen', e.id, x.message); }   // ein Termin darf die übrigen und den Tageslauf nicht stoppen
    }
  }
  admin.delete('/events/:id/invite', P, (req, res) => {
    const e = termin(req.params.id); if (!e) return bad(res, 'Nicht gefunden.', 404);
    if (savedText(e)) { db.prepare('UPDATE aw_event SET invite_text = NULL WHERE id = ?').run(e.id); ctx.audit(req.user, 'Termin: Einladungstext zurückgesetzt', `${e.title} ${deD(e.date)}: wieder der Standardtext`); }
    res.json({ ok: true });
  });
  ctx.versand.routen(admin, P);

  /* ---------------------------------------------------------------- Antwort-Link (ohne App, ohne Anmeldung) */
  /** Token → { e, member } – nur solange der Termin offen ist und die Person eingeladen bleibt */
  function byToken(tok) {
    if (typeof tok !== 'string' || !TOKEN_RE.test(tok)) return null;
    const h = tokH(tok), r = db.prepare('SELECT event_id, member_id, token_h FROM aw_invite WHERE token_h = ?').get(h) || db.prepare('SELECT event_id, member_id, token_h FROM aw_link WHERE token_h = ?').get(h);   // Einladung oder Erinnerung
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

  const dropEvent = id => { db.prepare('DELETE FROM aw_invite WHERE event_id = ?').run(id); db.prepare('DELETE FROM aw_link WHERE event_id = ?').run(id); };
  /** Mitglied zusammengeführt (intoId) oder gelöscht: einzeln Eingeladene stehen als ID in aw_event.invite – dort umschreiben bzw. entfernen */
  function memberRemoved(fromId, intoId) {
    for (const e of db.prepare("SELECT id, invite FROM aw_event WHERE invite IS NOT NULL").all()) {
      const s = spec(e); if (!s || !s.members.includes(Number(fromId))) continue;
      const members = [...new Set(s.members.map(id => (id === Number(fromId) ? (intoId ? Number(intoId) : null) : id)).filter(Boolean))];
      db.prepare('UPDATE aw_event SET invite = ? WHERE id = ?').run(JSON.stringify({ depts: s.depts, members }), e.id);
    }
  }
  return { nachladen, cache, memberRemoved, invitedSet, canSee, targets, specInput, specLabel, options, send, dropEvent, vorschau, muster, remind, remindMuster, remindVorschau };
}

module.exports = { activate, tokH };

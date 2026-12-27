'use strict';
/* =====================================================================================================
   Modul „Helferdienste“ (früher „Arbeitseinsatz & Thekendienst“)
   Dienstpläne für Veranstaltungen (Tage mit Schichten), Arbeitseinsätze und Thekendienste planen, Mitglieder tragen sich in der App ein, stempeln am Tablet oder melden ihre Stunden.
   Soll je Mitglied (Vorgabe, Beitragsart, Alter, eigene Ausnahme), Ist aus bestätigten Stunden, Familien gemeinsam.
   Nicht geleistete Stunden landen im Beitragslauf der Mitglieder (Stundensatz).
   ===================================================================================================== */
const { pad, today, nowTs, isDate, addDays, deD, euro } = require('../../src/util');   // gemeinsame Helfer des Kerns (auch als ctx.util)
const isTime = s => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(s || ''));
const hm = m => `${Math.floor(Math.abs(m) / 60)}:${pad(Math.abs(m) % 60)} h`;
const txt = (v, max = 120) => String(v == null ? '' : v).replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const isoDow = s => { const d = new Date(s + 'T12:00:00Z').getUTCDay(); return d === 0 ? 7 : d; };
const WDL = ['', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
const ageAt = (b, day) => { if (!isDate(b)) return null; let a = +day.slice(0, 4) - +b.slice(0, 4); if (day.slice(5) < b.slice(5)) a--; return a; };
const MIN_COUNT = 5;   // Einsätze unter 5 Minuten werden nicht gewertet
const KIND = { arbeit: 'Arbeitseinsatz', theke: 'Thekendienst', dienst: 'Dienst', sonstiges: 'Sonstiges', termin: 'Termin' };
const MAX_PERSONS = 10;   // Termin: Zusage mit höchstens so vielen Personen (einschließlich sich selbst)
const CANCEL_H = 24;   // austragen in der App bis 24 Stunden vor Beginn – danach nur über die Verwaltung

function tables(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS aw_event (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL DEFAULT 'arbeit', title TEXT NOT NULL, date TEXT NOT NULL, start TEXT, end TEXT, place TEXT,
  slots INTEGER, note TEXT, cancelled INTEGER NOT NULL DEFAULT 0, created_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS aw_signup (
  id INTEGER PRIMARY KEY, event_id INTEGER NOT NULL REFERENCES aw_event(id), member_id INTEGER NOT NULL REFERENCES members(id), reminded INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')), UNIQUE(event_id, member_id)
);
CREATE TABLE IF NOT EXISTS aw_entry (
  id INTEGER PRIMARY KEY, member_id INTEGER NOT NULL REFERENCES members(id), event_id INTEGER REFERENCES aw_event(id),
  date TEXT NOT NULL, minutes INTEGER, text TEXT, in_at TEXT, out_at TEXT,
  status TEXT NOT NULL DEFAULT 'offen',              -- laeuft | offen | bestaetigt | abgelehnt
  source TEXT NOT NULL DEFAULT 'verwaltung',         -- verwaltung | app | tablet
  by_user TEXT, reviewed_by TEXT, reviewed_at TEXT, reason TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_awe_member ON aw_entry(member_id, date);
CREATE INDEX IF NOT EXISTS ix_awe_event ON aw_entry(event_id);   -- Stunden je Einsatz in den Listen (planung/n-plus-1.md)
CREATE INDEX IF NOT EXISTS ix_awe_date ON aw_entry(date);        -- Übersicht: Stunden eines Jahres statt aller Jahre
CREATE INDEX IF NOT EXISTS ix_awe_open ON aw_entry(date) WHERE status = 'offen';         -- gemeldete, noch nicht bestätigte Stunden
CREATE INDEX IF NOT EXISTS ix_awe_run ON aw_entry(member_id) WHERE status = 'laeuft';   -- gerade eingestempelt
CREATE TABLE IF NOT EXISTS aw_exempt (member_id INTEGER NOT NULL PRIMARY KEY REFERENCES members(id), note TEXT, until_date TEXT, created_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
CREATE TABLE IF NOT EXISTS aw_plan (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, from_date TEXT NOT NULL, to_date TEXT NOT NULL, place TEXT, note TEXT,
  counts INTEGER NOT NULL DEFAULT 1, published INTEGER NOT NULL DEFAULT 1, sales_event_id INTEGER, created_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS aw_extern (
  id INTEGER PRIMARY KEY, event_id INTEGER NOT NULL REFERENCES aw_event(id), name TEXT NOT NULL, note TEXT, created_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS aw_target (member_id INTEGER NOT NULL REFERENCES members(id), year INTEGER NOT NULL, minutes INTEGER, note TEXT, PRIMARY KEY(member_id, year));
-- Kalender der Vereins-Homepage (Abo-Link): letzter erfolgreich abgerufener Stand, nur lesen
-- Mitbringliste eines Termins: Posten mit Anzahl gesucht (z. B. „Salat – 4“); wer was bringt, steht in aw_signup.bring_id/bring_text
CREATE TABLE IF NOT EXISTS aw_bring (id INTEGER PRIMARY KEY, event_id INTEGER NOT NULL REFERENCES aw_event(id), label TEXT NOT NULL, need INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS ix_awb_event ON aw_bring(event_id);
CREATE TABLE IF NOT EXISTS aw_ical (id INTEGER PRIMARY KEY, uid TEXT, date TEXT NOT NULL, start TEXT, end_date TEXT, end TEXT, title TEXT NOT NULL, place TEXT, note TEXT);
`);
}

function activate(ctx) {
  const NK = n => ctx.require('./db').nameKey(n, 'mitglied');   // Sortierung: Nachname, Vorname
  const db = ctx.db;
  tables(db);
  const { need, bad, int, rateLimit } = ctx;
  const S = ctx.setting, SET = ctx.setSetting2;
  const P = need('arbeitseinsatz');
  const admin = ctx.admin, T = ctx.tablet, M = ctx.member;
  // Dauerhafte Einsätze (z. B. Thekendienst): ganzjährig ohne festen Termin, am Tablet wählbar solange aktiv
  ctx.addColumns('aw_event', {
    permanent: 'INTEGER NOT NULL DEFAULT 0',
    // Dienstpläne: Schichten gehören zu einer Veranstaltung (plan_id); counts = zählt zu den Arbeitsstunden
    plan_id: 'INTEGER', counts: 'INTEGER NOT NULL DEFAULT 1',
    // Termine: Antwortfrist und „Bitte um Antwort“ schon verschickt
    deadline: 'TEXT', asked: 'INTEGER NOT NULL DEFAULT 0',
    // Termine: Zahl der Zusagen in der Mitglieder-App zeigen (bestehende Termine: ja)
    show_count: 'INTEGER NOT NULL DEFAULT 1',
    // Termin = Eintrag im Vereinskalender der Homepage: UID des Eintrags, sein Tag und Stand (Zeit, Ort) beim Verknüpfen bzw. letzten Übernehmen
    ical_uid: 'TEXT', ical_date: 'TEXT', ical_seen: 'TEXT' });
  db.exec('CREATE INDEX IF NOT EXISTS ix_awe_ical ON aw_event(ical_uid) WHERE ical_uid IS NOT NULL');
  // Dienstplan = Eintrag im Vereinskalender (wie beim Termin): UID, Tag und Stand (Zeit, Ort, Dauer) beim Verknüpfen bzw. letzten Übernehmen
  ctx.addColumns('aw_plan', { ical_uid: 'TEXT', ical_date: 'TEXT', ical_seen: 'TEXT' });
  db.exec('CREATE INDEX IF NOT EXISTS ix_awp_ical ON aw_plan(ical_uid) WHERE ical_uid IS NOT NULL');
  // Antworten auf Termine: bisherige Eintragungen gelten als Zusage mit einer Person
  ctx.addColumns('aw_signup', { answer: "TEXT NOT NULL DEFAULT 'ja'", persons: 'INTEGER NOT NULL DEFAULT 1', note: 'TEXT',
    // Mitbringliste: gewählter Posten und was genau (z. B. „Nudelsalat“) – nur bei einer Zusage
    bring_id: 'INTEGER', bring_text: 'TEXT',
    answered_at: 'TEXT' });   // Zeitpunkt der letzten geänderten Antwort (Verwaltung: neueste Rückmeldungen oben); ältere Einträge ohne: Anmeldezeit
  if (S('seed_theke') !== '1') {
    if (!db.prepare("SELECT 1 FROM aw_event WHERE permanent = 1 AND kind = 'theke'").get()) db.prepare("INSERT INTO aw_event(kind, title, date, permanent, created_by) VALUES ('theke', 'Thekendienst', date('now','localtime'), 1, 'Clubwerk')").run();
    SET('seed_theke', '1');
  }
  const uname = ctx.userName;
  const ar = fn => ctx.asyncRoute(fn);
  const cfg = () => ({
    default_minutes: parseInt(S('default_minutes', '240'), 10) || 0, min_age: parseInt(S('min_age', '12'), 10) || 0, max_age: parseInt(S('max_age', '0'), 10) || 0,
    rate_cents: parseInt(S('rate_cents', '1500'), 10) || 0, pool_family: S('pool_family', '1') === '1', exempt_passive: S('exempt_passive', '1') === '1',
    year_mode: ['beitrag', 'geschaeft'].includes(S('year_mode', 'kalender')) ? S('year_mode', 'kalender') : 'kalender', prorate: S('prorate', '1') === '1', tablet_auto: S('tablet_auto', '1') === '1', hours: S('hours', '1') !== '0', app_show: S('app_show', '1') !== '0',
    app_report: S('app_report', '1') === '1', start_year: parseInt(S('start_year', '0'), 10) || 0, remind_date: S('remind_date', ''), remind_events: S('remind_events', '1') === '1', round: parseInt(S('round', '15'), 10) || 1, text: S('text', ''),
    contact: S('contact', ''), notify: S('notify', ''), ical_url: S('ical_url', ''),
  });
  const mv = () => ctx.isModuleActive('mitglieder');
  /* Mitglieder-App zeigt Stunden: „Arbeitsstunden nutzen“ an und „In der Mitglieder-App anzeigen“ an (aus: keine Stundendaten in der App-Antwort, die Verwaltung rechnet weiter) */
  const appHours = () => { const c = cfg(); return c.hours && c.app_show; };
  const hook = async (name, ...a) => { const r = await ctx.callHooks(name, ...a); const x = r.find(y => y.id === 'mitglieder'); return x ? x.result : null; };
  const yearStart = () => { const mode = cfg().year_mode; if (mode === 'geschaeft') return `${String(ctx.geschaeftsjahr.month()).padStart(2, '0')}-01`; if (mode !== 'beitrag') return '01-01'; const x = ctx.callHooksSync('clubInfo').find(y => y.id === 'mitglieder'); return (x && x.result.yearStart) || '01-01'; };
  /** Jahr Y → Zeitraum [from, to] */
  const period = y => { const ys = yearStart(); return { from: `${y}-${ys}`, to: addDays(`${y + 1}-${ys}`, -1) }; };
  const yearOf = day => { const ys = yearStart(); return day.slice(5) >= ys ? +day.slice(0, 4) : +day.slice(0, 4) - 1; };
  const yearArg = v => { const y = int(v); return y >= 1900 && y <= 2200 ? y : null; };   // Jahr aus der Anfrage – Unsinn (Text, -1, 99999) zählt als „nicht angegeben“
  const yearLabel = y => (yearStart() === '01-01' ? String(y) : `${y}/${String(y + 1).slice(2)}`);
  // abgerechnet wird erst ab dem Jahr, in dem das Modul eingeführt wurde (frühere Jahre hat niemand erfasst)
  if (!S('start_year')) SET('start_year', yearOf(today()));

  /* ---------------------------------------------------------------- Soll / Ist */
  function people() {
    return db.prepare(`SELECT m.id, m.name, m.active FROM members m WHERE m.kind = 'mitglied' AND m.deleted = 0 AND m.pending = 0 ORDER BY name_key(m.name, m.kind)`).all();
  }
  /** Soll in Minuten für ein Mitglied im Jahr y → { minutes, why } */
  async function target(id, y, info, pre = null) {   // pre: vorab geladene Ausnahmen, Einstellungen und Zeitraum (Übersicht: einmal statt je Mitglied)
    const c = pre ? pre.c : cfg(); const per = pre ? pre.per : period(y);
    const ov = pre ? pre.ov.get(id) : db.prepare('SELECT * FROM aw_target WHERE member_id = ? AND year = ?').get(id, y);
    if (ov && ov.minutes != null) return { minutes: ov.minutes, why: ov.note ? `Ausnahme: ${ov.note}` : 'eigene Vorgabe' };
    // dauerhaft befreit: Stunden zählen weiter, aber kein Soll und nichts wird eingezogen
    const ex = pre ? pre.ex.get(id) : db.prepare('SELECT * FROM aw_exempt WHERE member_id = ?').get(id);
    if (ex && (!ex.until_date || ex.until_date >= per.from)) return { minutes: 0, why: `befreit${ex.until_date ? ' bis ' + ex.until_date.split('-').reverse().join('.') : ''}${ex.note ? ': ' + ex.note : ''}`, exempt: true, until: ex.until_date, note: ex.note };
    const i = info !== undefined ? info : (mv() ? await hook('memberInfo', id) : null);
    let base = c.default_minutes, why = 'Vorgabe';
    if (i) {
      if (i.entry_date && i.entry_date > per.to) return { minutes: 0, why: 'noch nicht Mitglied' };
      if (i.exit_date && i.exit_date < per.from) return { minutes: 0, why: 'ausgetreten' };
      if (c.exempt_passive && ['passiv', 'ehren', 'ruhend'].includes(i.status)) return { minutes: 0, why: i.status === 'ehren' ? 'Ehrenmitglied' : 'passiv' };
      const a = ageAt(i.birth_date, per.from);
      if (a != null && c.min_age && a < c.min_age) return { minutes: 0, why: `unter ${c.min_age} Jahre` };
      if (a != null && c.max_age && a > c.max_age) return { minutes: 0, why: `über ${c.max_age} Jahre` };
      if (i.fee && i.fee.work_minutes != null) { base = i.fee.work_minutes; why = base ? `laut Beitrag „${i.fee.name}“` : `befreit („${i.fee.name}“)`; }
      if (base && c.prorate) {   // Ein-/Austritt im Jahr: anteilig nach vollen Monaten
        const from = i.entry_date && i.entry_date > per.from ? i.entry_date : per.from, to = i.exit_date && i.exit_date < per.to ? i.exit_date : per.to;
        const months = (+to.slice(0, 4) - +from.slice(0, 4)) * 12 + (+to.slice(5, 7) - +from.slice(5, 7)) + 1;
        if (months < 12) { base = Math.round(base * Math.max(0, months) / 12 / c.round) * c.round; why += ` · anteilig ${months} Monate`; }
      }
    } else {
      const m = db.prepare('SELECT active FROM members WHERE id = ?').get(id);
      if (!m || !m.active) return { minutes: 0, why: 'ausgeblendet' };
    }
    return { minutes: base, why };
  }
  const doneMinutes = (ids, y) => { if (!ids.length) return 0; const p = period(y); return db.prepare(`SELECT COALESCE(SUM(minutes),0) n FROM aw_entry WHERE status = 'bestaetigt' AND date BETWEEN ? AND ? AND member_id IN (${ids.map(() => '?').join(',')})`).get(p.from, p.to, ...ids).n; };
  const openMinutes = (ids, y) => { if (!ids.length) return 0; const p = period(y); return db.prepare(`SELECT COALESCE(SUM(minutes),0) n FROM aw_entry WHERE status = 'offen' AND date BETWEEN ? AND ? AND member_id IN (${ids.map(() => '?').join(',')})`).get(p.from, p.to, ...ids).n; };

  /** Übersicht für ein Jahr: je Person und je Familie (Zahler) */
  async function overview(y) {
    const c = cfg(), p0 = period(y);
    const rows = [];
    // je Jahr einmal laden statt je Mitglied (Übersicht und Beitragslauf laufen über alle Mitglieder)
    const sums = st => new Map(db.prepare(`SELECT member_id, SUM(minutes) n FROM aw_entry WHERE status = ? AND date BETWEEN ? AND ? GROUP BY member_id`).all(st, p0.from, p0.to).map(r => [r.member_id, r.n]));
    const doneBy = sums('bestaetigt'), openBy = sums('offen');
    const pre = { c, per: p0, ov: new Map(db.prepare('SELECT * FROM aw_target WHERE year = ?').all(y).map(r => [r.member_id, r])), ex: new Map(db.prepare('SELECT * FROM aw_exempt').all().map(r => [r.member_id, r])) };
    const withMv = mv(), list = people();
    // Mitgliedsdaten und Familien aller auf einmal (Mitgliederverwaltung: memberInfos/familiesOf) statt je Mitglied
    const infos = withMv ? await hook('memberInfos', list.map(p => p.id)) : null, fams0 = withMv ? await hook('familiesOf', list.map(p => p.id)) : null;
    for (const p of list) {
      const info = infos ? infos.get(p.id) || null : null;
      if (info && info.status === 'ausgetreten' && info.exit_date && info.exit_date < p0.from) continue;
      const t = await target(p.id, y, info, pre);
      const done = doneBy.get(p.id) || 0, open = openBy.get(p.id) || 0;
      const fam = fams0 ? fams0.get(p.id) || null : null;
      rows.push({ id: p.id, name: p.name, target: t.minutes, why: t.why, done, open, head: fam ? fam.head : p.id, exempt: Boolean(t.exempt), exempt_until: t.exempt ? t.until || null : null, exempt_note: t.exempt ? t.note || '' : '', override: Boolean(pre.ov.get(p.id) && pre.ov.get(p.id).minutes != null) });
    }
    const groups = new Map();
    for (const r of rows) { const k = c.pool_family ? r.head : r.id; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
    const fams = [...groups.entries()].map(([head, list]) => {
      const tg = list.reduce((s, r) => s + r.target, 0), dn = list.reduce((s, r) => s + r.done, 0);
      const miss = Math.max(0, tg - dn);
      const hn = (rows.find(r => r.id === head) || list[0]).name;
      return { head, name: hn, members: list.map(r => r.id), target: tg, done: dn, open: list.reduce((s, r) => s + r.open, 0), missing: miss, cents: Math.round(miss / 60 * c.rate_cents) };
    }).filter(f => f.target > 0 || f.done > 0);
    const famOf = new Map(fams.flatMap(f => f.members.map(id => [id, f])));
    for (const r of rows) { const f = famOf.get(r.id); r.family = f && f.members.length > 1 ? f.head : null; }
    const p = period(y);
    return { year: y, label: yearLabel(y), from: p.from, to: p.to, closed: p.to < today(), rate_cents: c.rate_cents, pool: c.pool_family, rows, families: fams.sort((a, b) => b.missing - a.missing || NK(a.name).localeCompare(NK(b.name), 'de')),
      totals: { target: fams.reduce((s, f) => s + f.target, 0), done: fams.reduce((s, f) => s + f.done, 0), missing: fams.reduce((s, f) => s + f.missing, 0), cents: fams.reduce((s, f) => s + f.cents, 0), people: rows.filter(r => r.target > 0).length } };
  }

  /* ---------------------------------------------------------------- Verwaltung */
  admin.get('/meta', P, (req, res) => {
    const y = yearOf(today());
    res.json({ cfg: cfg(), club: ctx.getSetting('club_name', ''), year: y, years: [y + 1, y, y - 1, y - 2].map(v => ({ y: v, label: yearLabel(v) })), mv: mv(), today: today(), pending: db.prepare("SELECT COUNT(*) n FROM aw_entry WHERE status = 'offen'").get().n,
      running: db.prepare("SELECT COUNT(*) n FROM aw_entry WHERE status = 'laeuft'").get().n, members: people().filter(p => p.active).map(p => ({ id: p.id, name: p.name })), invite_depts: inv.options().depts });
  });
  admin.get('/overview', P, ar(async (req, res) => res.json(await overview(yearArg(req.query.year) || yearOf(today())))));
  admin.get('/overview.xlsx', P, ar(async (req, res) => {
    const o = await overview(yearArg(req.query.year) || yearOf(today()));
    const wb = ctx.xlsx.book();
    ctx.xlsx.sheet(wb, 'Arbeitsstunden ' + o.label, [{ header: 'Mitglied', width: 28 }, { header: 'Soll (h)', width: 10 }, { header: 'Geleistet (h)', width: 13 }, { header: 'Offen gemeldet (h)', width: 17 }, { header: 'Begründung Soll', width: 34 }],
      o.rows.map(r => [r.name, r.target / 60, r.done / 60, r.open / 60, r.why]));
    ctx.xlsx.sheet(wb, o.pool ? 'Familien' : 'Abrechnung', [{ header: o.pool ? 'Zahler / Familie' : 'Mitglied', width: 28 }, { header: 'Soll (h)', width: 10 }, { header: 'Geleistet (h)', width: 13 }, { header: 'Fehlend (h)', width: 12 }, { header: 'Betrag (€)', width: 12 }],
      o.families.map(f => [f.name, f.target / 60, f.done / 60, f.missing / 60, f.cents / 100]));
    await ctx.xlsx.send(res, `Arbeitsstunden_${o.label.replace('/', '-')}.xlsx`, wb);
  }));
  /* Dauerhafte Befreiung vom Arbeitseinsatz (Mitglied kann Stunden leisten, es wird aber nichts abgerechnet) */
  admin.get('/exempt', P, (req, res) => res.json(db.prepare('SELECT e.*, m.name FROM aw_exempt e JOIN members m ON m.id = e.member_id ORDER BY name_key(m.name, m.kind)').all()));
  admin.put('/exempt', P, (req, res) => {
    const b = req.body || {}; const id = int(b.member_id);
    const m = db.prepare("SELECT id, name FROM members WHERE id = ? AND kind = 'mitglied'").get(id); if (!m) return bad(res, 'Bitte ein Mitglied wählen.');
    if (b.until && !isDate(b.until)) return bad(res, 'Ungültiges Datum.');
    db.prepare('INSERT INTO aw_exempt(member_id, note, until_date, created_by) VALUES (?,?,?,?) ON CONFLICT(member_id) DO UPDATE SET note = excluded.note, until_date = excluded.until_date').run(id, txt(b.note, 120) || null, b.until || null, uname(req));
    ctx.audit(req.user, 'Arbeitseinsatz: Mitglied befreit', `${m.name}${b.until ? ' bis ' + deD(b.until) : ''}${b.note ? ' – ' + txt(b.note, 120) : ''}`);
    res.json({ ok: true });
  });
  admin.delete('/exempt/:id', P, (req, res) => {
    const m = db.prepare('SELECT name FROM members WHERE id = ?').get(int(req.params.id));
    db.prepare('DELETE FROM aw_exempt WHERE member_id = ?').run(int(req.params.id));
    ctx.audit(req.user, 'Arbeitseinsatz: Befreiung aufgehoben', m ? m.name : '');
    res.json({ ok: true });
  });
  admin.put('/target', P, (req, res) => {
    const b = req.body || {}; const id = int(b.member_id), y = int(b.year);
    if (!db.prepare("SELECT 1 FROM members WHERE id = ? AND kind = 'mitglied'").get(id) || y < 2000) return bad(res, 'Nicht gefunden.', 404);
    if (b.minutes === null || b.minutes === '') db.prepare('DELETE FROM aw_target WHERE member_id = ? AND year = ?').run(id, y);
    else { const m = Math.round(Number(b.minutes)); if (!Number.isFinite(m) || m < 0 || m > 20000) return bad(res, 'Ungültige Stundenzahl.'); db.prepare('INSERT INTO aw_target(member_id, year, minutes, note) VALUES (?,?,?,?) ON CONFLICT(member_id, year) DO UPDATE SET minutes = excluded.minutes, note = excluded.note').run(id, y, m, txt(b.note, 80) || null); }
    ctx.audit(req.user, 'Arbeitsstunden: Soll geändert', `${db.prepare('SELECT name FROM members WHERE id = ?').get(id).name} ${y}: ${b.minutes == null || b.minutes === '' ? 'Standard' : hm(+b.minutes)}`);
    res.json({ ok: true });
  });

  /* Einsätze */
  const evInput = b => {
    const o = { kind: KIND[b.kind] ? b.kind : 'arbeit', title: txt(b.title, 80), date: b.date, start: isTime(b.start) ? b.start : null, end: isTime(b.end) ? b.end : null, place: txt(b.place, 80) || null, slots: b.slots ? Math.max(1, Math.min(500, int(b.slots))) : null, note: txt(b.note, 500) || null,
      plan_id: b.plan_id ? int(b.plan_id) : null, counts: b.counts === undefined ? 1 : (b.counts ? 1 : 0), deadline: isDate(b.deadline) ? b.deadline : null,
      show_count: b.show_count === undefined || b.show_count === null ? 1 : (b.show_count && b.show_count !== '0' ? 1 : 0) };
    if (o.kind === 'termin') { o.counts = 0; o.plan_id = null; } else { o.deadline = null; o.show_count = 1; }
    { const iv = inv.specInput(b.invite_to, b.invite); if (iv.error) return { error: iv.error }; o.invite = o.kind !== 'termin' ? null : iv.keep ? (b.invite === undefined || typeof b.invite === 'string' || b.invite === null ? b.invite || null : null) : iv.v; }   // invite_to aus der Anfrage, sonst bleibt der gespeicherte Stand   // ein Termin zählt nie zu den Arbeitsstunden und gehört zu keinem Dienstplan
    if (o.plan_id) { const pl = db.prepare('SELECT * FROM aw_plan WHERE id = ?').get(o.plan_id); if (!pl) return { error: 'Dienstplan nicht gefunden.' }; if (o.date < pl.from_date || o.date > pl.to_date) return { error: `Der Tag muss zwischen ${deD(pl.from_date)} und ${deD(pl.to_date)} liegen.` }; if (!KIND[b.kind]) o.kind = 'dienst'; }
    if (o.title.length < 2) return { error: 'Bitte eintragen, was zu tun ist (z. B. „Theke“).' };
    if (!isDate(o.date)) return { error: 'Bitte ein Datum angeben.' };
    if (o.deadline && o.deadline > o.date) return { error: 'Die Antwortfrist liegt nach dem Termin.' };
    if (o.start && o.end && o.end === o.start) return { error: 'Beginn und Ende sind gleich.' };   // Ende vor Beginn = über Mitternacht (z. B. 23:30–02:00)
    return { v: o };
  };
  /* ---------------------------------------------------------------- Mitbringliste eines Termins */
  const MAX_BRING = 20;   // höchstens so viele Posten je Termin
  /** Posten aus der Anfrage: [{ id?, label, need }] – Zeilen ohne Bezeichnung fallen weg; undefined = Liste bleibt, wie sie ist */
  const bringInput = list => {
    if (list === undefined) return { v: undefined };
    if (!Array.isArray(list)) return { error: 'Mitbringliste: ungültige Angabe.' };
    const v = list.map(x => ({ id: int((x || {}).id) || null, label: txt((x || {}).label, 60), need: Math.max(1, Math.min(99, int((x || {}).need) || 1)) })).filter(x => x.label);
    if (v.length > MAX_BRING) return { error: `Höchstens ${MAX_BRING} Posten je Termin.` };
    return { v };
  };
  /** Posten eines Termins mit der Zahl der Einträge (nur Zusagen zählen) */
  const bringOf = id => db.prepare("SELECT b.id, b.label, b.need, (SELECT COUNT(*) FROM aw_signup s WHERE s.bring_id = b.id AND s.answer = 'ja') taken FROM aw_bring b WHERE b.event_id = ? ORDER BY b.sort, b.id").all(id);
  const bringText = list => list.map(x => `${x.label} (${x.need})`);   // fürs Protokoll als Liste: auditDiff zeigt alt → neu auch bei langen Listen
  /** Posten speichern: vorhandene ändern, neue anlegen, fehlende löschen – ein Posten mit Einträgen wird nie still gelöscht (Fehler, die Einträge bleiben) */
  const saveBring = (eventId, list) => {
    const old = bringOf(eventId), keep = new Set(list.map(x => x.id).filter(Boolean));
    for (const o of old) if (!keep.has(o.id) && o.taken) throw Object.assign(new Error(`„${o.label}“ hat schon ${o.taken === 1 ? 'einen Eintrag' : `${o.taken} Einträge`} – der Posten bleibt. Erst unter „Antworten“ ändern, dann löschen; oder nur die Anzahl verkleinern.`), { status: 400 });
    for (const o of old) if (!keep.has(o.id)) db.prepare('DELETE FROM aw_bring WHERE id = ?').run(o.id);
    list.forEach((x, i) => {
      if (x.id && old.some(o => o.id === x.id)) db.prepare('UPDATE aw_bring SET label = ?, need = ?, sort = ? WHERE id = ?').run(x.label, x.need, i, x.id);
      else db.prepare('INSERT INTO aw_bring(event_id, label, need, sort) VALUES (?,?,?,?)').run(eventId, x.label, x.need, i);
    });
  };
  /** Termin nicht mehr Termin oder gelöscht: Posten weg, Einträge in den Zusagen ebenso */
  const dropBring = id => { db.prepare('UPDATE aw_signup SET bring_id = NULL, bring_text = NULL WHERE event_id = ?').run(id); db.prepare('DELETE FROM aw_bring WHERE event_id = ?').run(id); };
  /** Posten für eine Zusage prüfen: gehört zum Termin und ist nicht schon voll (eigener bisheriger Eintrag zählt nicht) – synchron, also auch bei gleichzeitigen Zusagen sicher */
  const bringCheck = (e, mid, bringId) => {
    if (!bringId) return null;
    const p = db.prepare('SELECT * FROM aw_bring WHERE id = ? AND event_id = ?').get(bringId, e.id);
    if (!p) return 'Diesen Posten gibt es auf der Mitbringliste nicht (mehr).';
    const n = db.prepare("SELECT COUNT(*) n FROM aw_signup WHERE bring_id = ? AND answer = 'ja' AND member_id != ?").get(p.id, mid).n;
    return n >= p.need ? `„${p.label}“ ist schon vollständig – bitte etwas anderes wählen.` : null;
  };
  const PLAN_LABELS = { from_date: 'Erster Tag', to_date: 'Letzter Tag', place: 'Ort' };   // Protokoll: Übernehmen aus dem Vereinskalender
  const EV_LABELS = { title: 'Titel', date: 'Datum', start: 'Von', end: 'Bis', place: 'Ort', slots: 'Höchstzahl', deadline: 'Antwort bis', note: ['Hinweis', 'text'], show_count: ['Zahl der Zusagen in der App', 'bool'], bring: ['Mitbringliste', 'list'], invite: ['Eingeladen', 'list'] };
  /** Antworten auf einen Termin: Zusagen (mit Personen), Absagen und wer noch nicht geantwortet hat */
  const ACTIVE = "m.kind = 'mitglied' AND m.active = 1 AND m.deleted = 0 AND m.pending = 0";
  /* Eingeladen (alle, Abteilungen, einzelne), Einladung per Push/E-Mail und Antwort-Link: eigene Datei; Helfer, die weiter unten entstehen, über Getter */
  const inv = require('./einladung').activate(ctx, { P, admin, ACTIVE, WDL, isoDow, MAX_PERSONS, get isOpen() { return isOpen; }, get bringOf() { return bringOf; }, get termApp() { return termApp; }, get saveAnswer() { return saveAnswer; }, cfg });
  /** Zusagen, Absagen und „ohne Antwort“ – ohne Antwort zählen nur Eingeladene */
  const answerStats = (e, c) => {
    const r = db.prepare("SELECT COALESCE(SUM(s.answer = 'ja'), 0) yes, COALESCE(SUM(CASE WHEN s.answer = 'ja' THEN s.persons END), 0) persons, COALESCE(SUM(s.answer = 'nein'), 0) no FROM aw_signup s JOIN members m ON m.id = s.member_id WHERE s.event_id = ? AND " + ACTIVE).get(e.id);
    const answered = new Set(db.prepare('SELECT member_id FROM aw_signup WHERE event_id = ?').all(e.id).map(x => x.member_id));
    return { yes_n: r.yes, persons: r.persons, no_n: r.no, open_n: inv.targets(e, c).filter(id => !answered.has(id)).length, invite_label: inv.specLabel(e.invite), invite_all: !e.invite };
  };
  const eventRow = (e, c) => ({ ...e, signups: db.prepare("SELECT s.member_id, m.name, s.persons FROM aw_signup s JOIN members m ON m.id = s.member_id WHERE s.event_id = ? AND s.answer = 'ja' ORDER BY name_key(m.name, m.kind)").all(e.id),
    hours: db.prepare("SELECT COUNT(*) n, COALESCE(SUM(minutes),0) min FROM aw_entry WHERE event_id = ? AND status IN ('offen','bestaetigt')").get(e.id), ...(e.kind === 'termin' ? { ...answerStats(e, c), bring: bringOf(e.id), invite: inv.invitedSet(e, c) ? JSON.parse(e.invite) : null } : {}) });
  admin.get('/events', P, (req, res) => {
    const past = req.query.past === '1';
    const perm = past && req.query.perm !== '1' ? [] : db.prepare('SELECT * FROM aw_event WHERE permanent = 1 ORDER BY cancelled, title COLLATE NOCASE').all();
    const ix = calIndex();   // Vereinskalender: Zustand der Verknüpfung und Vorschlag je Termin und Einsatz (ohne Abo-Link leer)
    res.json([...perm, ...db.prepare(`SELECT * FROM aw_event WHERE permanent = 0 AND plan_id IS NULL AND ${past ? 'date < ?' : 'date >= ?'} ORDER BY date ${past ? 'DESC' : 'ASC'}, start LIMIT 200`).all(today())]
      .map((c => e => (e.permanent ? (({ ical_seen, ...x }) => (void ical_seen, x))(eventRow(e, c)) : calOut1('event', eventRow(e, c), ix)))(inv.cache())));
  });
  admin.post('/events', P, ar(async (req, res) => {
    const r = evInput({ ...(req.body || {}), ...((req.body || {}).permanent && !isDate((req.body || {}).date) ? { date: today() } : {}) }); if (r.error) return bad(res, r.error);
    const br = bringInput((req.body || {}).bring); if (br.error) return bad(res, br.error);
    const cal = ((req.body || {}).permanent && r.v.kind !== 'termin') || r.v.plan_id ? { keep: true } : calInput((req.body || {}).ical, 'event', 0); if (cal.error) return bad(res, cal.error);   // dauerhafte Dienste und Schichten: ohne Verknüpfung
    const repeat = Math.max(0, Math.min(52, int((req.body || {}).repeat_weeks)));
    const ids = [];
    const perm = (req.body || {}).permanent && r.v.kind !== 'termin' ? 1 : 0;
    for (let i = 0; i <= (perm ? 0 : repeat); i++) { const v = { ...r.v, date: addDays(r.v.date, 7 * i), cancelled: (req.body || {}).active === false ? 1 : 0, permanent: perm }; const k = Object.keys(v); ids.push(Number(db.prepare(`INSERT INTO aw_event(${k.join(',')}, created_by) VALUES (${k.map(() => '?').join(',')}, ?)`).run(...k.map(x => v[x]), uname(req)).lastInsertRowid)); }
    if (r.v.kind === 'termin' && br.v && br.v.length) for (const id of ids) saveBring(id, br.v.map(x => ({ ...x, id: null })));
    if (cal.v) calSave(req, 'event', { id: ids[0] }, cal, r.v);   // bei Wiederholung nur der erste
    ctx.audit(req.user, `${KIND[r.v.kind]} angelegt`, `${r.v.title} ${deD(r.v.date)}${repeat ? ` (+${repeat} Wochen)` : ''}${r.v.kind === 'termin' && br.v && br.v.length ? ` · Mitbringliste: ${bringText(br.v).join(', ')}` : ''}`);
    // gleich einladen (Push bzw. E-Mail mit Antwort-Link): invite = true (Standardtext) oder { mode, subject, text }
    const iv = (req.body || {}).invite;
    const jobs = [];   // Versand im Hintergrund (Fortschritt: GET versand?ids=…)
    if (r.v.kind === 'termin' && iv && (req.body || {}).active !== false) for (const id of ids) { const x = inv.send(db.prepare('SELECT * FROM aw_event WHERE id = ?').get(id), iv === true ? {} : iv, req.user); if (x.job) jobs.push(x.job); }
    res.json({ ids, ...(jobs.length ? { jobs } : {}) });
  }));
  admin.put('/events/:id', P, (req, res) => {
    const e = db.prepare('SELECT * FROM aw_event WHERE id = ?').get(int(req.params.id)); if (!e) return bad(res, 'Nicht gefunden.', 404);
    const r = evInput({ ...e, ...(req.body || {}) }); if (r.error) return bad(res, r.error);
    if (r.v.kind === 'termin' && e.kind !== 'termin' && db.prepare('SELECT 1 FROM aw_entry WHERE event_id = ?').get(e.id)) return bad(res, 'Zu diesem Einsatz gibt es schon Stunden – er kann kein Termin werden.');
    const k = Object.keys(r.v);
    const b = req.body || {};
    const off = b.active !== undefined ? !b.active : b.cancelled !== undefined ? Boolean(b.cancelled) : Boolean(e.cancelled);
    const perm = r.v.kind === 'termin' ? 0 : b.permanent !== undefined ? (b.permanent ? 1 : 0) : e.permanent;
    const br = bringInput(b.bring); if (br.error) return bad(res, br.error);
    const cal = perm || e.plan_id ? { v: null } : calInput(b.ical, 'event', e.id); if (cal.error) return bad(res, cal.error);   // dauerhaft (Thekendienst): ohne Verknüpfung
    const before = { ...e, date: deD(e.date), deadline: e.deadline ? deD(e.deadline) : null, bring: e.kind === 'termin' ? bringText(bringOf(e.id)) : [], invite: inv.specLabel(e.invite) };
    try {
      db.transaction(() => {
        if (e.kind === 'termin' && r.v.kind !== 'termin') { db.prepare("DELETE FROM aw_signup WHERE event_id = ? AND answer = 'nein'").run(e.id); dropBring(e.id); inv.dropEvent(e.id); }   // Absagen und Mitbringliste gibt es nur bei Terminen
        if (r.v.kind === 'termin' && br.v) saveBring(e.id, br.v);
        db.prepare(`UPDATE aw_event SET ${k.map(x => `${x} = ?`).join(', ')}, cancelled = ?, permanent = ? WHERE id = ?`).run(...k.map(x => r.v[x]), off ? 1 : 0, perm, e.id);
        calSave(req, 'event', e, cal, r.v);   // neu verknüpft, gewechselt oder gelöst (gleicher Eintrag: Stand bleibt)
      })();
    } catch (x) { if (x.status) return bad(res, x.message); throw x; }
    if (r.v.kind === 'termin') { const d = ctx.auditDiff(EV_LABELS, before, { ...r.v, date: deD(r.v.date), deadline: r.v.deadline ? deD(r.v.deadline) : null, bring: bringText(bringOf(e.id)), invite: inv.specLabel(r.v.invite) }); if (d) ctx.audit(req.user, 'Termin geändert', `${e.title} ${deD(e.date)}: ${d}`); }
    res.json({ ok: true });
  });
  /* aktivieren / deaktivieren: deaktivierte Einsätze stehen nicht am Tablet und nicht in der Mitglieder-App, es gibt keine Erinnerungen */
  admin.post('/events/:id/active', P, (req, res) => {
    const e = db.prepare('SELECT * FROM aw_event WHERE id = ?').get(int(req.params.id)); if (!e) return bad(res, 'Nicht gefunden.', 404);
    const on = Boolean((req.body || {}).active);
    db.prepare('UPDATE aw_event SET cancelled = ? WHERE id = ?').run(on ? 0 : 1, e.id);
    ctx.audit(req.user, on ? 'Einsatz aktiviert' : 'Einsatz deaktiviert', `${e.title} ${deD(e.date)}`);
    res.json({ ok: true, active: on });
  });
  admin.delete('/events/:id', P, (req, res) => {
    const e = db.prepare('SELECT * FROM aw_event WHERE id = ?').get(int(req.params.id)); if (!e) return bad(res, 'Nicht gefunden.', 404);
    if (db.prepare('SELECT 1 FROM aw_entry WHERE event_id = ?').get(e.id)) return bad(res, 'Zu diesem Einsatz gibt es schon Stunden – stattdessen deaktivieren.');
    dropBring(e.id); inv.dropEvent(e.id); db.prepare('DELETE FROM aw_signup WHERE event_id = ?').run(e.id); db.prepare('DELETE FROM aw_extern WHERE event_id = ?').run(e.id); db.prepare('DELETE FROM aw_event WHERE id = ?').run(e.id);
    ctx.audit(req.user, e.kind === 'termin' ? 'Termin gelöscht' : 'Einsatz gelöscht', `${e.title} ${deD(e.date)}`);
    res.json({ ok: true });
  });
  admin.post('/events/:id/signup', P, (req, res) => {
    const e = db.prepare('SELECT * FROM aw_event WHERE id = ?').get(int(req.params.id)); const mid = int((req.body || {}).member_id);
    if (!e || !db.prepare('SELECT 1 FROM members WHERE id = ?').get(mid)) return bad(res, 'Nicht gefunden.', 404);
    const b = req.body || {};
    if (b.remove) db.prepare('DELETE FROM aw_signup WHERE event_id = ? AND member_id = ?').run(e.id, mid);
    else if (e.kind === 'termin') {   // Verwaltung trägt die Antwort eines Mitglieds ein (z. B. telefonisch): Zusage mit Personen oder Absage
      const ans = b.answer === 'nein' ? 'nein' : 'ja', persons = ans === 'ja' ? Math.max(1, Math.min(MAX_PERSONS, int(b.persons) || 1)) : 0;
      // Mitbringliste: nur mitgeschickt wird geändert (Antwort/Personen ändern lässt den Eintrag stehen); bei „kommt nicht“ fällt er weg
      const old = db.prepare('SELECT bring_id, bring_text FROM aw_signup WHERE event_id = ? AND member_id = ?').get(e.id, mid) || {};
      const bid = ans !== 'ja' ? null : b.bring_id === undefined ? old.bring_id || null : int(b.bring_id) || null;
      const btx = !bid ? null : b.bring_text === undefined ? old.bring_text || null : txt(b.bring_text, 60) || null;
      if (bid && bid !== old.bring_id) { const err = bringCheck(e, mid, bid); if (err) return bad(res, err); }
      db.prepare("INSERT INTO aw_signup(event_id, member_id, answer, persons, bring_id, bring_text, answered_at) VALUES (?,?,?,?,?,?,datetime('now','localtime')) ON CONFLICT(event_id, member_id) DO UPDATE SET answered_at = CASE WHEN aw_signup.answer IS excluded.answer THEN aw_signup.answered_at ELSE datetime('now','localtime') END, answer = excluded.answer, persons = excluded.persons, bring_id = excluded.bring_id, bring_text = excluded.bring_text").run(e.id, mid, ans, persons, bid, btx);
      const bl = bid ? db.prepare('SELECT label FROM aw_bring WHERE id = ?').get(bid).label : '';
      ctx.audit(req.user, 'Termin: Antwort eingetragen', `${db.prepare('SELECT name FROM members WHERE id = ?').get(mid).name}: ${e.title} ${deD(e.date)} – ${ans === 'ja' ? `kommt${persons > 1 ? ` mit ${persons} Personen` : ''}${bl ? `, bringt ${bl}${btx ? ` (${btx})` : ''}` : ''}` : 'kommt nicht'}`);
    } else db.prepare('INSERT OR IGNORE INTO aw_signup(event_id, member_id) VALUES (?,?)').run(e.id, mid);
    res.json({ ok: true });
  });
  /* Termin: wer kommt (mit Personen), wer nicht, wer hat noch nicht geantwortet – nur für die Verwaltung */
  const answersOf = id => {
    const rows = db.prepare('SELECT s.member_id, m.name, s.answer, s.persons, s.note, s.bring_id, s.bring_text, b.label AS bring_label, COALESCE(s.answered_at, s.created_at) AS at FROM aw_signup s JOIN members m ON m.id = s.member_id LEFT JOIN aw_bring b ON b.id = s.bring_id WHERE s.event_id = ? ORDER BY name_key(m.name, m.kind)').all(id);
    const answered = new Set(rows.map(r => r.member_id)), yes = rows.filter(r => r.answer === 'ja');
    const neu = l => [...l].sort((a, b) => (b.at > a.at) - (b.at < a.at)).map(({ at, ...r }) => r);   // Zusagen und Absagen: neueste Rückmeldung oben, gleich alt nach Name; ohne Antwort nach Name
    // Übersicht je Posten: wer bringt was (Namen nur für die Verwaltung)
    const bring = bringOf(id).map(p => ({ ...p, who: yes.filter(r => r.bring_id === p.id).map(r => ({ member_id: r.member_id, name: r.name, text: r.bring_text || '' })) }));
    return { yes: neu(yes), no: neu(rows.filter(r => r.answer === 'nein')), bring,
      none: (set => db.prepare('SELECT m.id AS member_id, m.name FROM members m WHERE ' + ACTIVE + ' ORDER BY name_key(m.name, m.kind)').all().filter(r => !answered.has(r.member_id) && (!set || set.has(r.member_id))))(inv.invitedSet(db.prepare('SELECT * FROM aw_event WHERE id = ?').get(id))) };
  };
  admin.get('/events/:id/answers', P, (req, res) => {
    const e = db.prepare("SELECT * FROM aw_event WHERE id = ? AND kind = 'termin'").get(int(req.params.id)); if (!e) return bad(res, 'Nicht gefunden.', 404);
    res.json({ event: e, ...answersOf(e.id) });
  });
  admin.get('/events/:id/answers.xlsx', P, ar(async (req, res) => {
    const e = db.prepare("SELECT * FROM aw_event WHERE id = ? AND kind = 'termin'").get(int(req.params.id)); if (!e) return bad(res, 'Nicht gefunden.', 404);
    const a = answersOf(e.id);
    const wb = ctx.xlsx.book();
    const bt = r => (r.bring_label ? `${r.bring_label}${r.bring_text ? ': ' + r.bring_text : ''}` : '');
    const ws = ctx.xlsx.sheet(wb, 'Antworten', [{ header: 'Name', width: 30 }, { header: 'Antwort', width: 18 }, { header: 'Personen', width: 11 }, { header: 'Bringt mit', width: 34 }, { header: 'Anmerkung', width: 40 }], [
      ...a.yes.map(r => [lf(r.name), 'kommt', r.persons, bt(r), r.note || '']), ...a.no.map(r => [lf(r.name), 'kommt nicht', '', '', r.note || '']), ...a.none.map(r => [lf(r.name), 'keine Antwort', '', '', ''])]);
    ws.addRow([]); ws.addRow(['Zusagen insgesamt', '', a.yes.reduce((x, r) => x + r.persons, 0)]).font = { bold: true };
    await ctx.xlsx.send(res, `Termin_${e.title.replace(/[^\w\-äöüÄÖÜß ]/g, '').replace(/ /g, '_')}.xlsx`, wb);
  }));
  /* Aufgaben mit Verantwortlichem und Frist: eigene Datei, nutzt dieselben Helfer */
  const aufg = require('./aufgaben').activate(ctx, { P, admin, M, uname, tellAdmins, S, SET });
  /** Einsatz abschließen: allen Eingetragenen die Stunden gutschreiben */
  admin.post('/events/:id/close', P, (req, res) => {
    const e = db.prepare('SELECT * FROM aw_event WHERE id = ?').get(int(req.params.id)); if (!e) return bad(res, 'Nicht gefunden.', 404);
    const b = req.body || {}; const list = Array.isArray(b.members) ? b.members.map(Number) : [];
    if (!e.counts) return bad(res, 'Dieser Dienst zählt nicht zu den Arbeitsstunden.');
    const min = Math.round(Number(b.minutes)); if (!Number.isFinite(min) || min <= 0 || min > 1440) return bad(res, 'Bitte die Dauer angeben.');
    if (min < MIN_COUNT) return bad(res, 'Einsätze unter 5 Minuten werden nicht gewertet.');
    let n = 0;
    for (const mid of list) {
      if (!db.prepare('SELECT 1 FROM members WHERE id = ?').get(mid) || db.prepare("SELECT 1 FROM aw_entry WHERE event_id = ? AND member_id = ? AND status != 'abgelehnt'").get(e.id, mid)) continue;
      db.prepare("INSERT INTO aw_entry(member_id, event_id, date, minutes, text, status, source, by_user, reviewed_by, reviewed_at) VALUES (?,?,?,?,?, 'bestaetigt', 'verwaltung', ?, ?, ?)").run(mid, e.id, e.date, min, e.title, uname(req), uname(req), nowTs());
      n++;
    }
    ctx.audit(req.user, 'Arbeitsstunden gutgeschrieben', `${e.title} ${deD(e.date)}: ${n} × ${hm(min)}`);
    res.json({ ok: true, count: n });
  });

  /* ---------------------------------------------------------------- Dienstpläne (Veranstaltungen mit Schichten) */
  const lf = ctx.require('./db').lastFirst;
  const helperRows = (ids) => {   // Helfer mehrerer Dienste mit zwei Abfragen statt zwei je Dienst (Profilbild-Kennung kommt aus derselben Zeile)
    const out = new Map(ids.map(id => [id, []])); if (!ids.length) return out;
    const q = ids.map(() => '?').join(',');
    for (const r of db.prepare(`SELECT s.event_id, s.member_id, m.name, m.photo, m.photo_use FROM aw_signup s JOIN members m ON m.id = s.member_id WHERE s.event_id IN (${q}) ORDER BY name_key(m.name, m.kind)`).all(...ids))
      out.get(r.event_id).push({ member_id: r.member_id, name: r.name, ln: lf(r.name), ph: ctx.require('./photos').version({ photo: r.photo, photo_use: r.photo_use }, 'helfer') });
    for (const r of db.prepare(`SELECT event_id, id AS extern_id, name, note FROM aw_extern WHERE event_id IN (${q}) ORDER BY id`).all(...ids)) { const { event_id, ...x } = r; out.get(event_id).push({ ...x, ln: x.name, extern: true }); }
    return out;
  };
  const helpersOf = id => helperRows([id]).get(id);
  const shiftRow = e => { const hp = helpersOf(e.id); return { ...e, helpers: hp, taken: hp.length, hours: db.prepare("SELECT COUNT(*) n, COALESCE(SUM(minutes),0) min FROM aw_entry WHERE event_id = ? AND status IN ('offen','bestaetigt')").get(e.id) }; };
  const planStats = p => {
    const sh = db.prepare('SELECT * FROM aw_event WHERE plan_id = ? AND cancelled = 0').all(p.id).map(shiftRow);
    const need = sh.reduce((x, e) => x + (e.slots || 0), 0), filled = sh.reduce((x, e) => x + (e.slots ? Math.min(e.taken, e.slots) : 0), 0);
    return { ...p, shifts: sh.length, need, filled, helpers: sh.reduce((x, e) => x + e.taken, 0), open: sh.filter(e => e.slots && e.taken < e.slots).length,
      sales: p.sales_event_id && ctx.drinks ? ctx.drinks.event(p.sales_event_id) : null };
  };
  const planInput = (b, cur = {}) => {
    const g = k => (b[k] !== undefined ? b[k] : cur[k]);
    const o = { title: txt(g('title'), 80), from_date: g('from_date'), to_date: g('to_date') || g('from_date'), place: txt(g('place'), 80) || null, note: txt(g('note'), 800) || null,
      counts: g('counts') === undefined ? 1 : (g('counts') ? 1 : 0), published: g('published') === undefined ? 1 : (g('published') ? 1 : 0) };
    if (o.title.length < 2) return { error: 'Bitte einen Namen eintragen (z. B. „Kirmes 2026“).' };
    if (!isDate(o.from_date) || !isDate(o.to_date)) return { error: 'Bitte die Tage angeben.' };
    if (o.to_date < o.from_date) return { error: 'Der letzte Tag liegt vor dem ersten.' };
    if ((Date.parse(o.to_date) - Date.parse(o.from_date)) / 86400000 > 31) return { error: 'Ein Dienstplan umfasst höchstens 31 Tage.' };
    return { v: o };
  };
  admin.get('/plans', P, (req, res) => {
    const past = req.query.past === '1';
    const ix = calIndex();   // Vereinskalender: Zustand der Verknüpfung und Vorschlag je Dienstplan
    res.json(db.prepare(`SELECT * FROM aw_plan WHERE ${past ? 'to_date < ?' : 'to_date >= ?'} ORDER BY from_date ${past ? 'DESC' : 'ASC'} LIMIT 100`).all(today()).map(p => calOut1('plan', planStats(p), ix)));
  });
  admin.get('/plans/:id', P, (req, res) => {
    const p = db.prepare('SELECT * FROM aw_plan WHERE id = ?').get(int(req.params.id)); if (!p) return bad(res, 'Nicht gefunden.', 404);
    res.json({ plan: calOut1('plan', planStats(p), calIndex()), shifts: db.prepare('SELECT * FROM aw_event WHERE plan_id = ? ORDER BY date, start IS NULL, start, id').all(p.id).map(shiftRow), drinks: Boolean(ctx.drinks && ctx.drinks.active()) });
  });
  admin.post('/plans', P, (req, res) => {
    const r = planInput(req.body || {}); if (r.error) return bad(res, r.error);
    const cal = calInput((req.body || {}).ical, 'plan', 0); if (cal.error) return bad(res, cal.error);
    const k = Object.keys(r.v);
    const id = Number(db.prepare(`INSERT INTO aw_plan(${k.join(',')}, created_by) VALUES (${k.map(() => '?').join(',')}, ?)`).run(...k.map(x => r.v[x]), uname(req)).lastInsertRowid);
    ctx.audit(req.user, 'Dienstplan angelegt', `${r.v.title} ${deD(r.v.from_date)}`);
    if (cal.v) calSave(req, 'plan', { id }, cal, r.v);
    res.json({ id });
  });
  admin.put('/plans/:id', P, (req, res) => {
    const p = db.prepare('SELECT * FROM aw_plan WHERE id = ?').get(int(req.params.id)); if (!p) return bad(res, 'Nicht gefunden.', 404);
    const r = planInput(req.body || {}, p); if (r.error) return bad(res, r.error);
    const cal = calInput((req.body || {}).ical, 'plan', p.id); if (cal.error) return bad(res, cal.error);
    const out = db.prepare('SELECT COUNT(*) n FROM aw_event WHERE plan_id = ? AND (date < ? OR date > ?)').get(p.id, r.v.from_date, r.v.to_date).n;
    if (out) return bad(res, `${out} ${out === 1 ? 'Schicht' : 'Schichten'} liegen außerhalb der neuen Tage – erst verschieben oder löschen.`);
    const k = Object.keys(r.v);
    db.prepare(`UPDATE aw_plan SET ${k.map(x => `${x} = ?`).join(', ')} WHERE id = ?`).run(...k.map(x => r.v[x]), p.id);
    if (r.v.counts !== p.counts) db.prepare('UPDATE aw_event SET counts = ? WHERE plan_id = ?').run(r.v.counts, p.id);
    calSave(req, 'plan', p, cal, r.v);
    { const d = ctx.auditDiff({ title: 'Titel', from_date: 'Von', to_date: 'Bis', place: 'Ort', note: ['Hinweis', 'text'], counts: ['Zählt als Arbeitsstunden', 'bool'] }, { ...p, from_date: deD(p.from_date), to_date: deD(p.to_date) }, { ...r.v, from_date: deD(r.v.from_date), to_date: deD(r.v.to_date) }); if (d) ctx.audit(req.user, 'Dienstplan geändert', `${p.title}: ${d}`); }
    res.json({ ok: true });
  });
  admin.delete('/plans/:id', P, (req, res) => {
    const p = db.prepare('SELECT * FROM aw_plan WHERE id = ?').get(int(req.params.id)); if (!p) return bad(res, 'Nicht gefunden.', 404);
    if (db.prepare('SELECT 1 FROM aw_entry e JOIN aw_event v ON v.id = e.event_id WHERE v.plan_id = ?').get(p.id)) return bad(res, 'Zu diesem Dienstplan gibt es schon gutgeschriebene Stunden – er bleibt erhalten.');
    db.transaction(() => {
      for (const e of db.prepare('SELECT id FROM aw_event WHERE plan_id = ?').all(p.id)) { db.prepare('DELETE FROM aw_signup WHERE event_id = ?').run(e.id); db.prepare('DELETE FROM aw_extern WHERE event_id = ?').run(e.id); }
      db.prepare('DELETE FROM aw_event WHERE plan_id = ?').run(p.id); db.prepare('DELETE FROM aw_plan WHERE id = ?').run(p.id);
    })();
    ctx.audit(req.user, 'Dienstplan gelöscht', p.title); res.json({ ok: true });
  });
  /* als Vorlage: gleicher Plan an neuen Tagen (z. B. Kirmes im nächsten Jahr) – ohne Helfer */
  admin.post('/plans/:id/copy', P, (req, res) => {
    const p = db.prepare('SELECT * FROM aw_plan WHERE id = ?').get(int(req.params.id)); if (!p) return bad(res, 'Nicht gefunden.', 404);
    const b = req.body || {}; if (!isDate(b.from_date)) return bad(res, 'Bitte den ersten Tag angeben.');
    const off = Math.round((Date.parse(b.from_date) - Date.parse(p.from_date)) / 86400000);
    let id;
    db.transaction(() => {
      id = Number(db.prepare('INSERT INTO aw_plan(title, from_date, to_date, place, note, counts, published, created_by) VALUES (?,?,?,?,?,?,0,?)').run(txt(b.title, 80) || p.title, b.from_date, addDays(p.to_date, off), p.place, p.note, p.counts, uname(req)).lastInsertRowid);
      for (const e of db.prepare('SELECT * FROM aw_event WHERE plan_id = ?').all(p.id)) db.prepare('INSERT INTO aw_event(kind, title, date, start, end, place, slots, note, plan_id, counts, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(e.kind, e.title, addDays(e.date, off), e.start, e.end, e.place, e.slots, e.note, id, e.counts, uname(req));
    })();
    ctx.audit(req.user, 'Dienstplan kopiert', `${p.title} → ${deD(b.from_date)}`);
    res.json({ id });
  });
  /* in den Verkauf übernehmen: Veranstaltung mit Name und Datum anlegen */
  admin.post('/plans/:id/sales', P, (req, res) => {
    const p = db.prepare('SELECT * FROM aw_plan WHERE id = ?').get(int(req.params.id)); if (!p) return bad(res, 'Nicht gefunden.', 404);
    if (!ctx.drinks || !ctx.drinks.active()) return bad(res, 'Das Modul „Verkauf“ ist nicht aktiv.');
    if (!req.user.perms.includes('veranstaltungen')) return bad(res, 'Veranstaltungen im Verkauf anlegen darf nur, wer das Recht „Veranstaltungen & Deckel“ (Modul Verkauf) hat.', 403);
    if (p.sales_event_id && ctx.drinks.event(p.sales_event_id)) return bad(res, 'Diese Veranstaltung gibt es im Verkauf schon.');
    const id = ctx.drinks.createEvent(p.title, p.from_date, req.user);
    db.prepare('UPDATE aw_plan SET sales_event_id = ? WHERE id = ?').run(id, p.id);
    res.json({ ok: true, id });
  });
  /* Helfer ohne Mitgliedschaft (z. B. vom Nachbarverein) – nur die Verwaltung trägt sie ein */
  admin.post('/events/:id/extern', P, (req, res) => {
    const e = db.prepare('SELECT * FROM aw_event WHERE id = ?').get(int(req.params.id)); if (!e) return bad(res, 'Nicht gefunden.', 404);
    const name = txt((req.body || {}).name, 60); if (name.length < 2) return bad(res, 'Bitte einen Namen eintragen.');
    db.prepare('INSERT INTO aw_extern(event_id, name, note, created_by) VALUES (?,?,?,?)').run(e.id, name, txt((req.body || {}).note, 120) || null, uname(req));
    ctx.audit(req.user, 'Helfer ohne Mitgliedschaft eingetragen', `${name}: ${e.title} ${deD(e.date)}`);
    res.json({ ok: true });
  });
  admin.delete('/extern/:id', P, (req, res) => {
    const x = db.prepare('SELECT x.name, e.title, e.date FROM aw_extern x JOIN aw_event e ON e.id = x.event_id WHERE x.id = ?').get(int(req.params.id));
    db.prepare('DELETE FROM aw_extern WHERE id = ?').run(int(req.params.id));
    if (x) ctx.audit(req.user, 'Helfer ohne Mitgliedschaft entfernt', `${x.name}: ${x.title} ${deD(x.date)}`);
    res.json({ ok: true });
  });
  admin.get('/plans/:id/xlsx', P, ar(async (req, res) => {
    const p = db.prepare('SELECT * FROM aw_plan WHERE id = ?').get(int(req.params.id)); if (!p) return bad(res, 'Nicht gefunden.', 404);
    const wb = ctx.xlsx.book(); const ws = ctx.xlsx.sheet(wb, 'Dienstplan', [{ width: 18 }, { width: 28 }, { width: 10 }, { width: 40 }, { width: 40 }]);
    ws.addRow([`${ctx.getSetting('club_name', '')} – Dienstplan ${p.title}`]).font = { bold: true, size: 14 };
    let day = null;
    for (const e of db.prepare('SELECT * FROM aw_event WHERE plan_id = ? AND cancelled = 0 ORDER BY date, start IS NULL, start, id').all(p.id).map(shiftRow)) {
      if (e.date !== day) { day = e.date; ws.addRow([]); ws.addRow([`${WDL[isoDow(day)]}, ${deD(day)}`]).font = { bold: true, size: 12 }; const hr = ws.addRow(['Wann', 'Was', 'Helfer', 'Namen', 'Infos']); hr.font = { bold: true }; }
      const r = ws.addRow([e.start ? (e.end ? `${e.start}–${e.end}` : `ab ${e.start} Uhr`) : '', e.title, e.slots ? `${e.taken} / ${e.slots}` : String(e.taken), e.helpers.map(x => x.ln).join('\n'), e.note || '']);
      r.alignment = { vertical: 'top', wrapText: true };
    }
    await ctx.xlsx.send(res, `Dienstplan_${p.title.replace(/[^\w\-äöüÄÖÜß ]/g, '').replace(/ /g, '_')}.xlsx`, wb);
  }));

  /* Stunden */
  /** Zahlen für die Reiter („Zu bestätigen“, „Eingestempelt“) – ohne die Listen selbst zu laden */
  admin.get('/entries/zaehler', P, (req, res) => res.json({ offen: db.prepare("SELECT COUNT(*) n FROM aw_entry WHERE status = 'offen'").get().n, laeuft: db.prepare("SELECT COUNT(*) n FROM aw_entry WHERE status = 'laeuft'").get().n }));   // über die Teilindizes ix_awe_open / ix_awe_run
  admin.get('/entries', P, (req, res) => {
    const q = req.query, w = [], a = [];
    if (q.status && q.status !== 'alle') { w.push('e.status = ?'); a.push(q.status); }
    if (q.member) { w.push('e.member_id = ?'); a.push(int(q.member)); }
    if (yearArg(q.year)) { const p = period(yearArg(q.year)); w.push('e.date BETWEEN ? AND ?'); a.push(p.from, p.to); }
    const where = w.length ? 'WHERE ' + w.join(' AND ') : '';
    const lim = int(q.limit);   // mit ?limit= seitenweise ({ rows, total }), sonst wie bisher bis 1000 Zeilen als Liste
    if (lim > 0) {
      const total = db.prepare(`SELECT COUNT(*) n FROM aw_entry e ${where}`).get(...a).n;
      return res.json({ total, rows: db.prepare(`SELECT e.*, m.name, v.title AS event_title FROM aw_entry e JOIN members m ON m.id = e.member_id LEFT JOIN aw_event v ON v.id = e.event_id ${where} ORDER BY e.status = 'offen' DESC, e.date DESC, e.id DESC LIMIT ? OFFSET ?`).all(...a, Math.min(lim, 1000), Math.max(0, int(q.offset) || 0)) });
    }
    res.json(db.prepare(`SELECT e.*, m.name, v.title AS event_title FROM aw_entry e JOIN members m ON m.id = e.member_id LEFT JOIN aw_event v ON v.id = e.event_id ${where} ORDER BY e.status = 'offen' DESC, e.date DESC, e.id DESC LIMIT 1000`).all(...a));
  });
  const entryInput = (b, cur = {}) => {
    const o = { date: b.date !== undefined ? b.date : cur.date, minutes: b.minutes !== undefined ? Math.round(Number(b.minutes)) : cur.minutes, text: b.text !== undefined ? txt(b.text, 140) || null : cur.text || null, event_id: b.event_id !== undefined ? (b.event_id ? int(b.event_id) : null) : cur.event_id || null };
    if (!isDate(o.date) || o.date > today()) return { error: 'Bitte ein Datum (nicht in der Zukunft) angeben.' };
    if (!Number.isFinite(o.minutes) || o.minutes <= 0 || o.minutes > 1440) return { error: 'Bitte die Dauer angeben (höchstens 24 Stunden).' };
    if (o.minutes < MIN_COUNT) return { error: 'Einsätze unter 5 Minuten werden nicht gewertet.' };
    if (o.event_id && !db.prepare("SELECT 1 FROM aw_event WHERE id = ? AND kind <> 'termin'").get(o.event_id)) return { error: 'Einsatz nicht gefunden.' };   // zu einem Termin gibt es keine Stunden
    return { v: o };
  };
  admin.post('/entries', P, (req, res) => {
    const b = req.body || {}; const ids = (Array.isArray(b.member_ids) ? b.member_ids : [b.member_id]).map(Number).filter(Boolean);
    if (!ids.length) return bad(res, 'Bitte ein Mitglied wählen.');
    const r = entryInput(b); if (r.error) return bad(res, r.error);
    for (const mid of ids) db.prepare("INSERT INTO aw_entry(member_id, event_id, date, minutes, text, status, source, by_user, reviewed_by, reviewed_at) VALUES (?,?,?,?,?, 'bestaetigt', 'verwaltung', ?, ?, ?)").run(mid, r.v.event_id, r.v.date, r.v.minutes, r.v.text, uname(req), uname(req), nowTs());
    ctx.audit(req.user, 'Arbeitsstunden nachgetragen', `${ids.length} ${ids.length === 1 ? 'Mitglied' : 'Mitglieder'}, ${hm(r.v.minutes)} am ${deD(r.v.date)}`);
    res.json({ ok: true });
  });
  const mName = id => (db.prepare('SELECT name FROM members WHERE id = ?').get(id) || {}).name || '–';
  const fuers = e => ({ date: deD(e.date), minutes: hm(e.minutes), text: e.text, event: e.event_id ? (db.prepare('SELECT title FROM aw_event WHERE id = ?').get(e.event_id) || {}).title : null });   // lesbar fürs Protokoll
  admin.put('/entries/:id', P, (req, res) => {
    const e = db.prepare('SELECT * FROM aw_entry WHERE id = ?').get(int(req.params.id)); if (!e) return bad(res, 'Nicht gefunden.', 404);
    if (e.status === 'laeuft') return bad(res, 'Dieser Einsatz läuft noch – erst ausstempeln.');
    const r = entryInput(req.body || {}, e); if (r.error) return bad(res, r.error);
    db.prepare('UPDATE aw_entry SET date = ?, minutes = ?, text = ?, event_id = ? WHERE id = ?').run(r.v.date, r.v.minutes, r.v.text, r.v.event_id, e.id);
    { const d = ctx.auditDiff({ date: 'Datum', minutes: 'Dauer', text: 'Tätigkeit', event: 'Einsatz' }, fuers(e), fuers(r.v)); if (d) ctx.audit(req.user, 'Arbeitsstunden geändert', `${mName(e.member_id)}: ${d}`); }
    res.json({ ok: true });
  });
  admin.post('/entries/review', P, (req, res) => {
    const b = req.body || {}; const ids = Array.isArray(b.ids) ? b.ids.map(Number) : [];
    const st = b.approve ? 'bestaetigt' : 'abgelehnt';
    let n = 0;
    for (const id of ids) n += db.prepare("UPDATE aw_entry SET status = ?, reviewed_by = ?, reviewed_at = ?, reason = ? WHERE id = ? AND status IN ('offen','bestaetigt','abgelehnt')").run(st, uname(req), nowTs(), b.approve ? null : txt(b.reason, 140) || null, id).changes;
    ctx.audit(req.user, b.approve ? 'Arbeitsstunden bestätigt' : 'Arbeitsstunden abgelehnt', `${n} Einträge`);
    res.json({ ok: true, count: n });
  });
  admin.delete('/entries/:id', P, (req, res) => {
    const e = db.prepare('SELECT * FROM aw_entry WHERE id = ?').get(int(req.params.id));
    db.prepare('DELETE FROM aw_entry WHERE id = ?').run(int(req.params.id));
    if (e) ctx.audit(req.user, 'Arbeitsstunden gelöscht', `${mName(e.member_id)}: ${e.status === 'laeuft' ? 'eingestempelt' : hm(e.minutes)} am ${deD(e.date)}`);
    res.json({ ok: true });
  });
  admin.post('/entries/:id/stop', P, (req, res) => {
    const e = db.prepare("SELECT * FROM aw_entry WHERE id = ? AND status = 'laeuft'").get(int(req.params.id)); if (!e) return bad(res, 'Läuft nicht.', 404);
    stop(e, 'offen'); ctx.audit(req.user, 'Arbeitsstunden ausgestempelt', `${mName(e.member_id)} am ${deD(e.date)}`); res.json({ ok: true });
  });

  const SET_LABELS = { default_minutes: 'Minuten je Mitglied und Jahr', rate_cents: ['Stundensatz für fehlende Stunden', 'euro'], min_age: 'Ab Alter', max_age: 'Bis Alter', year_mode: 'Abrechnungsjahr',
    start_year: 'Abrechnen ab Jahr', round: 'Am Tablet runden auf (Minuten)', remind_date: 'Erinnerung an fehlende Stunden', text: ['Hinweis für Mitglieder', 'text'], contact: 'Ansprechpartner (Absagen, Fristen)', notify: 'Absagen per E-Mail an',
    pool_family: ['Familien gemeinsam zählen', 'bool'], exempt_passive: ['Passive und Ehrenmitglieder befreit', 'bool'], prorate: ['Bei Ein- oder Austritt anteilig', 'bool'], tablet_auto: ['Tablet-Stunden sofort bestätigt', 'bool'],
    hours: ['Arbeitsstunden nutzen', 'bool'], app_show: ['Stunden in der Mitglieder-App anzeigen', 'bool'], app_report: ['Stunden in der App melden', 'bool'], remind_events: ['Helfer am Vortag erinnern', 'bool'] };
  admin.put('/settings', P, (req, res) => {
    const b = req.body || {};
    const before = cfg();
    const num = (k, lo, hi) => { if (b[k] !== undefined) SET(k, Math.max(lo, Math.min(hi, int(b[k])))); };
    num('default_minutes', 0, 20000); num('start_year', 2000, 2100); num('min_age', 0, 99); num('max_age', 0, 120); num('rate_cents', 0, 100000); num('round', 1, 60);
    for (const k of ['hours', 'app_show', 'pool_family', 'exempt_passive', 'prorate', 'tablet_auto', 'app_report', 'remind_events']) if (b[k] !== undefined) SET(k, b[k] ? '1' : '0');
    if (b.year_mode !== undefined) SET('year_mode', ['beitrag', 'geschaeft'].includes(b.year_mode) ? b.year_mode : 'kalender');
    if (b.remind_date !== undefined) { if (b.remind_date && !/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(b.remind_date)) return bad(res, 'Ungültiges Datum für die Erinnerung (TT.MM.).'); SET('remind_date', b.remind_date || ''); }
    if (b.text !== undefined) SET('text', txt(b.text, 600));
    if (b.contact !== undefined) SET('contact', txt(b.contact, 120));
    if (b.notify !== undefined) { const l = String(b.notify || '').split(/[,;\s]+/).filter(Boolean); if (l.some(x => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x))) return bad(res, 'Bitte gültige E-Mail-Adressen eintragen (mehrere mit Komma).'); SET('notify', l.slice(0, 5).join(', ')); }
    { const diff = ctx.auditDiff(SET_LABELS, before, cfg()); if (diff) ctx.audit(req.user, 'Dienste & Termine: Einstellungen geändert', diff); }
    res.json({ ok: true, cfg: cfg() });
  });

  /* ---------------------------------------------------------------- Kalender der Vereins-Homepage
     Abo-Link (webcal:// oder https://) stündlich abrufen, Termine der nächsten 13 Monate speichern; die Homepage bleibt die Quelle.
     Klappt ein Abruf nicht, bleibt der letzte Stand. Beispieladressen (…example…) und die Demo-Kopie rufen nichts ab. */
  const ical = ctx.require('./ical');
  const ICAL_MAX = 2 * 1024 * 1024;
  const icalUid = e => e.uid || 'cw-' + require('crypto').createHash('sha1').update([e.date, e.title].join('|')).digest('hex').slice(0, 16);   // Einträge ohne UID: Tag und Titel
  for (const r of db.prepare("SELECT id, date, title FROM aw_ical WHERE uid IS NULL OR uid = ''").all()) db.prepare('UPDATE aw_ical SET uid = ? WHERE id = ?').run(icalUid(r), r.id);   // gespeichert vor der Verknüpfung mit Terminen
  const aussen = ctx.require('./aussenabruf');
  const icalUrl = v => { const u = String(v || '').trim().replace(/^webcal:\/\//i, 'https://'); return !u ? '' : /^https?:\/\/[^\s/?#]+[^\s]*$/i.test(u) && u.length <= 500 ? u : null; };
  const icalHost = u => { try { return new URL(u).hostname.toLowerCase(); } catch (e) { return ''; } };
  const icalSample = u => /(^|\.)example(\.(org|com|net))?$/.test(icalHost(u)) || /^dein-verein\./.test(icalHost(u));
  const icalState = () => { const j = k => { try { return JSON.parse(S(k, 'null')); } catch (e) { return null; } }; return { ok: j('ical_ok'), err: j('ical_err'), n: db.prepare('SELECT COUNT(*) n FROM aw_ical').get().n }; };
  let icalRun = null;
  function icalSync() {
    const url = S('ical_url');
    if (!url || icalSample(url) || process.env.CW_DEMO_KOPIE === '1') return Promise.resolve(icalState());
    if (icalRun) return icalRun;
    icalRun = (async () => {
      try {
        /* Schutz vor Anfragen ins eigene Netz: nur https, öffentliche Adressen, Prüfung bei jeder Weiterleitung (src/aussenabruf.js) */
        const r = await aussen.abrufen(url, { headers: { 'User-Agent': 'Clubwerk', Accept: 'text/calendar, text/plain;q=0.5' }, timeout: 15000, max: ICAL_MAX });
        if (r.status < 200 || r.status > 299) throw new Error(`Die Homepage antwortet mit Fehler ${r.status}.`);
        const text = r.body.toString('utf8');
        if (!/BEGIN:VCALENDAR/.test(text)) throw new Error('Unter dieser Adresse liegt kein Kalender (keine iCal-Datei).');
        const list = ical.events(text, { from: today(), to: addDays(today(), 400), max: 300 });
        db.transaction(() => {
          db.prepare('DELETE FROM aw_ical').run();
          const ins = db.prepare('INSERT INTO aw_ical(uid, date, start, end_date, end, title, place, note) VALUES (?,?,?,?,?,?,?,?)');
          for (const e of list) ins.run(icalUid(e), e.date, e.start || null, e.end_date || null, e.end || null, e.title, e.place || null, e.note || null);
        })();
        SET('ical_ok', JSON.stringify({ at: nowTs(), n: list.length })); SET('ical_err', 'null');
      } catch (e) {
        const msg = e.code === 'ETIMEOUT' ? 'Die Homepage hat nicht rechtzeitig geantwortet.' : e.code === 'EGROSS' ? 'Die Kalenderdatei ist zu groß (höchstens 2 MB).' :
          e.code === 'EPRIVAT' || e.code === 'EADRESSE' ? e.message : e.code === 'EWEITER' ? 'Die Homepage leitet zu oft weiter.' : /fetch failed|ENOTFOUND|ECONNREFUSED|EAI_AGAIN|EDEMO/.test(`${e.message} ${e.cause && e.cause.code}`) ? 'Die Homepage ist nicht erreichbar.' : txt(e.message, 200);
        SET('ical_err', JSON.stringify({ at: nowTs(), error: msg }));
      } finally { icalRun = null; }
      return icalState();
    })();
    return icalRun;
  }
  admin.get('/ical', P, (req, res) => res.json({ url: S('ical_url'), sample: icalSample(S('ical_url')), ...icalState(), next: db.prepare('SELECT date, start, title FROM aw_ical WHERE date >= ? ORDER BY date, start LIMIT 3').all(today()) }));
  admin.put('/ical', P, ar(async (req, res) => {
    const u = icalUrl((req.body || {}).url);
    if (u === null) return bad(res, 'Bitte den Abo-Link des Kalenders eintragen (beginnt mit webcal:// oder https://).');
    if (u && !icalSample(u)) { try { aussen.ziel(u); } catch (e) { return bad(res, e.message); } }
    const before = S('ical_url');
    if (u !== before) {
      SET('ical_url', u); SET('ical_ok', 'null'); SET('ical_err', 'null'); db.prepare('DELETE FROM aw_ical').run();
      ctx.audit(req.user, 'Dienste & Termine: Kalender der Homepage', u ? `Abo-Link ${before ? 'geändert' : 'eingetragen'}: ${u}` : 'Abo-Link entfernt');
    }
    res.json({ url: u, sample: icalSample(u), ...(u ? await icalSync() : icalState()) });
  }));
  admin.post('/ical/sync', P, rateLimit('awical', 10, 60000), ar(async (req, res) => res.json({ url: S('ical_url'), sample: icalSample(S('ical_url')), ...(await icalSync()) })));
  const icalList = (from, to, max) => db.prepare('SELECT id, uid, date, start, end_date, end, title, place, note FROM aw_ical WHERE COALESCE(end_date, date) >= ? AND date <= ? ORDER BY date, start IS NOT NULL, start, title LIMIT ?').all(from, to, max);

  /* ---------------------------------------------------------------- Vereinskalender ↔ Termin, Einsatz oder Dienstplan
     Steht ein Termin, Einsatz oder Dienstplan auch im Kalender der Homepage, verknüpft die Verwaltung beide (UID des Kalendereintrags, stabil über Abrufe; bei Serien zusätzlich der Tag).
     Ein Kalendereintrag gehört höchstens zu einem davon. Die App zeigt einen verknüpften Eintrag dann nicht zusätzlich – Termin, Einsatz oder Dienstplan steht an seiner Stelle.
     Ändert die Homepage Datum, Zeit oder Ort, zeigt die Verwaltung einen Hinweis; überschrieben wird nur auf Knopfdruck. Ohne Abo-Link gibt es weder Auswahl noch Hinweise.
     Arten (typ): 'event' = Termin oder Einsatz (aw_event ohne dauerhafte und ohne Schichten), 'plan' = Dienstplan (aw_plan) – gleiche Spalten ical_uid/ical_date/ical_seen. */
  const icalOn = () => Boolean(S('ical_url'));
  /* Felder, die der Vereinskalender ändern kann: Termin/Einsatz Tag, Beginn, Ende, Ort; Dienstplan erster und letzter Tag und Ort (Schichten haben eigene Zeiten) */
  const CAL_KEYS = { event: ['date', 'start', 'end', 'place'], plan: ['date', 'end_date', 'place'] };
  const dayDiff = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5);
  const calOwn = (typ, o) => (typ === 'plan' ? { date: o.from_date, end_date: o.to_date, start: '', end: '', place: o.place || '' } : { date: o.date, end_date: o.date, start: o.start || '', end: o.end || '', place: o.place || '' });
  const calRow = r => ({ date: r.date, end_date: r.end_date || r.date, start: r.start || '', end: r.end || '', place: r.place || '' });
  /* gemerkter Stand: Zeit, Ort und Dauer in Tagen – der Tag selbst steht in ical_date (so verschiebt ihn auch die Demo mit) */
  const calSnap = r => JSON.stringify({ start: r.start || '', end: r.end || '', place: r.place || '', days: dayDiff(r.date, r.end_date || r.date) });
  const calKind = (typ, o) => (typ === 'plan' ? 'Dienstplan' : o.kind === 'termin' ? 'Termin' : 'Einsatz');
  /* Protokoll: ganze Sätze je Art (übersetzbar) */
  const CAL_LOG = {
    link: { Termin: 'Termin mit dem Vereinskalender verknüpft', Einsatz: 'Einsatz mit dem Vereinskalender verknüpft', Dienstplan: 'Dienstplan mit dem Vereinskalender verknüpft' },
    unlink: { Termin: 'Termin: Verknüpfung mit dem Vereinskalender gelöst', Einsatz: 'Einsatz: Verknüpfung mit dem Vereinskalender gelöst', Dienstplan: 'Dienstplan: Verknüpfung mit dem Vereinskalender gelöst' },
    keep: { Termin: 'Termin: Änderung im Vereinskalender nicht übernommen', Einsatz: 'Einsatz: Änderung im Vereinskalender nicht übernommen', Dienstplan: 'Dienstplan: Änderung im Vereinskalender nicht übernommen' },
    take: { Termin: 'Termin aus dem Vereinskalender aktualisiert', Einsatz: 'Einsatz aus dem Vereinskalender aktualisiert', Dienstplan: 'Dienstplan aus dem Vereinskalender aktualisiert' },
  };
  const calLog = (req, what, typ, o, more = '') => ctx.audit(req.user, CAL_LOG[what][calKind(typ, o)], `${o.title} ${deD(calOwn(typ, o).date)}${more}`);
  /** passende Zeile zu einer UID: die am gemerkten Tag; nur eine Zeile (Eintrag verlegt) zählt, solange der gemerkte Tag nicht vorbei ist –
      sonst wäre es bei einer Serie schon der nächste Tag (Vergangenes ruft Clubwerk nicht ab) */
  const calPick = (rows, date) => (!rows || !rows.length ? null : rows.find(r => r.date === date) || (rows.length === 1 && date >= today() ? rows[0] : null));
  /** Kalenderzeilen nach UID und die Zeilen, die schon an einem Termin, Einsatz oder Dienstplan hängen (eine Abfrage je Tabelle) → taken: aw_ical.id → { typ, o } */
  function calIndex() {
    const rows = icalOn() ? db.prepare('SELECT id, uid, date, start, end_date, end, title, place, note FROM aw_ical ORDER BY date, start').all() : [];
    const byUid = new Map(); for (const r of rows) { if (!byUid.has(r.uid)) byUid.set(r.uid, []); byUid.get(r.uid).push(r); }
    const linked = !rows.length ? [] : [   // Termine zuerst (wie vor den Einsätzen): bei doppelter Verknüpfung aus alten Ständen gewinnt der Termin
      ...db.prepare("SELECT * FROM aw_event WHERE ical_uid IN (SELECT uid FROM aw_ical) AND permanent = 0 AND plan_id IS NULL ORDER BY kind <> 'termin', id").all().map(o => ({ typ: 'event', o })),
      ...db.prepare('SELECT * FROM aw_plan WHERE ical_uid IN (SELECT uid FROM aw_ical) ORDER BY id').all().map(o => ({ typ: 'plan', o }))];
    const taken = new Map();
    for (const t of linked) { const r = calPick(byUid.get(t.o.ical_uid), t.o.ical_date); if (r && !taken.has(r.id)) taken.set(r.id, t); }
    return { rows, byUid, taken };
  }
  const calIs = (t, typ, id) => Boolean(t) && t.typ === typ && t.o.id === id;
  /* Ähnlichkeit zweier Titel (Buchstabenpaare, ohne Groß-/Kleinschreibung und Akzente; enthält einer den anderen = gleich) */
  const normT = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, ' ').trim();
  const titleSim = (a, b) => {
    const x = normT(a), y = normT(b); if (!x || !y) return 0; if (x === y || (x.length >= 4 && y.includes(x)) || (y.length >= 4 && x.includes(y))) return 1;
    const g = t => { const o = new Set(); for (let i = 0; i < t.length - 1; i++) o.add(t.slice(i, i + 2)); return o; }, A = g(x), B = g(y);
    let n = 0; for (const p of A) if (B.has(p)) n++; return A.size + B.size ? 2 * n / (A.size + B.size) : 0;
  };
  const SIM = 0.5;   // ab hier gilt ein Titel als ähnlich
  const toMin = t => (isTime(t) ? +t.slice(0, 2) * 60 + +t.slice(3) : null);
  const calScore = (e, r) => { const a = toMin(e.start), b = toMin(r.start); return titleSim(e.title, r.title) + (a != null && b != null ? (a === b ? 0.3 : Math.abs(a - b) <= 60 ? 0.15 : 0) : 0); };
  const onDay = (r, day) => r.date === day || (r.date < day && (r.end_date || r.date) >= day);
  /** Zustand der Verknüpfung für die Zeile: ok | geaendert (mit den Feldern, die sich gegenüber Termin, Einsatz oder Dienstplan unterscheiden) | weg */
  function calState(typ, o, ix) {
    if (!o.ical_uid || !icalOn()) return null;
    const own = calOwn(typ, o), r = calPick(ix.byUid.get(o.ical_uid), o.ical_date);
    if (!r) return { state: own.end_date < today() || (o.ical_date || '') < today() ? 'ok' : 'weg' };   // Vergangenes ruft Clubwerk nicht mehr ab
    let seen = {}; try { seen = JSON.parse(o.ical_seen || '{}') || {}; } catch (x) { seen = {}; }   // kaputter Stand: alles gilt als geändert
    seen.date = o.ical_date;
    const now = calRow(r);
    /* letzter Tag (Dienstplan): geändert nur, wenn die Homepage die Dauer ändert – wird alles verschoben, wandert der eigene letzte Tag mit (auch wenn der Plan länger ist) */
    const differs = k => (k === 'end_date' ? seen.days == null || dayDiff(now.date, now.end_date) !== seen.days : now[k] !== String(seen[k] == null ? '' : seen[k]));
    const changes = CAL_KEYS[typ].filter(k => differs(k) && now[k] !== own[k]).map(k => ({ k, now: now[k], was: own[k] }));
    /* Dauer geändert, letzter Tag aber gleich (nur der erste Tag verschoben): beim Übernehmen gilt der letzte Tag der Homepage, er wandert nicht mit */
    return { state: changes.length ? 'geaendert' : 'ok', title: r.title, changes, ...(typ === 'plan' && differs('end_date') ? { lenChanged: true } : {}) };
  }
  /** Vorschlag für einen unverknüpften Termin, Einsatz oder Dienstplan: freier Kalendereintrag am (ersten) Tag mit ähnlichem Titel */
  function calHint(typ, o, ix) {
    const own = calOwn(typ, o);
    if (o.ical_uid || o.cancelled || own.date < today() || !ix.rows.length) return null;
    const me = { title: o.title, start: own.start };
    const best = ix.rows.filter(r => onDay(r, own.date) && !ix.taken.has(r.id) && titleSim(o.title, r.title) >= SIM).sort((a, b) => calScore(me, b) - calScore(me, a))[0];
    return best ? { uid: best.uid, date: best.date, title: best.title, start: best.start || '' } : null;
  }
  /** für die Listen der Verwaltung: Zustand und Vorschlag dazu, der gemerkte Stand nicht */
  const calOut1 = (typ, o, ix) => { const { ical_seen, ...x } = o; void ical_seen; return { ...x, ical: calState(typ, o, ix), ical_hint: calHint(typ, o, ix) }; };
  const calOut = r => ({ uid: r.uid, date: r.date, start: r.start || '', end: r.end || '', end_date: r.end_date && r.end_date !== r.date ? r.end_date : '', title: r.title, place: r.place || '', note: r.note || '' });
  /* Auswahl im Fenster: Einträge des Tages (ohne die, die an etwas anderem hängen), der passendste zuerst und als Vorschlag markiert; event=<id> bzw. plan=<id>: das Eigene */
  admin.get('/ical/tag', P, (req, res) => {
    const day = String(req.query.date || ''), typ = req.query.plan ? 'plan' : 'event', id = int(typ === 'plan' ? req.query.plan : req.query.event) || 0; if (!isDate(day)) return bad(res, 'Ungültiges Datum.');
    const ix = calIndex(), me = { title: String(req.query.title || ''), start: String(req.query.start || '') };
    const list = ix.rows.filter(r => onDay(r, day) && (!ix.taken.has(r.id) || calIs(ix.taken.get(r.id), typ, id))).map(r => ({ ...calOut(r), score: calScore(me, r), similar: titleSim(me.title, r.title) >= SIM })).sort((a, b) => b.score - a.score);
    res.json({ on: icalOn(), rows: list.map((r, i) => ({ ...r, best: i === 0 && r.similar })) });
  });
  /* Termine-Seite: kommende Einträge des Vereinskalenders, die noch kein Termin, Einsatz oder Dienstplan sind */
  admin.get('/ical/offen', P, (req, res) => {
    const ix = calIndex(), d = today();
    res.json({ on: icalOn(), rows: ix.rows.filter(r => (r.end_date || r.date) >= d && !ix.taken.has(r.id)).slice(0, 12).map(calOut) });
  });
  /** Verknüpfung aus der Anfrage prüfen: undefined = bleibt, null = lösen, { uid, date } = mit diesem Eintrag */
  function calInput(v, typ, id) {
    if (v === undefined) return { keep: true };
    if (!v || !v.uid) return { v: null };
    const ix = calIndex(), r = (ix.byUid.get(String(v.uid)) || []).find(x => x.date === v.date);
    if (!r) return { error: 'Diesen Eintrag gibt es im Vereinskalender nicht (mehr).' };
    const other = ix.taken.get(r.id); if (other && !calIs(other, typ, id)) return { error: `Dieser Eintrag im Vereinskalender gehört schon zu „${other.o.title}“ am ${deD(calOwn(other.typ, other.o).date)}.` };
    return { v: r };
  }
  /** gewechselt oder gelöst? (gleicher Eintrag: Stand bleibt) */
  const calChanged = (o, cal) => !cal.keep && (cal.v ? !(o.ical_uid === cal.v.uid && o.ical_date === cal.v.date) : Boolean(o.ical_uid));
  const calSet = (typ, id, r) => db.prepare(`UPDATE ${typ === 'plan' ? 'aw_plan' : 'aw_event'} SET ical_uid = ?, ical_date = ?, ical_seen = ? WHERE id = ?`).run(r ? r.uid : null, r ? r.date : null, r ? calSnap(r) : null, id);
  /** nach dem Speichern: neu verknüpft, gewechselt oder gelöst – speichern und protokollieren */
  const calSave = (req, typ, before, cal, after) => { if (!calChanged(before, cal)) return; calSet(typ, before.id, cal.v); calLog(req, cal.v ? 'link' : 'unlink', typ, after, cal.v ? ` = ${cal.v.title} ${deD(cal.v.date)}` : ''); };
  /* Hinweis in der Zeile: Änderung übernehmen, Hinweis ausblenden (Stand merken) oder Verknüpfung lösen – gleich für Termin, Einsatz und Dienstplan */
  function calAction(req, res, typ, o) {
    if (!o || !o.ical_uid) return bad(res, 'Nicht gefunden.', 404);
    const act = String((req.body || {}).action || '');
    if (act === 'loesen') { calSet(typ, o.id, null); calLog(req, 'unlink', typ, o); return res.json({ ok: true }); }
    const ix = calIndex(), r = calPick(ix.byUid.get(o.ical_uid), o.ical_date); if (!r) return bad(res, 'Der Eintrag steht nicht mehr im Vereinskalender.');
    if (act === 'behalten') { calSet(typ, o.id, r); calLog(req, 'keep', typ, o); return res.json({ ok: true }); }
    if (act !== 'uebernehmen') return bad(res, 'Unbekannte Aktion.');
    /* nur die Felder, die der Hinweis als geändert zeigt – was die Verwaltung selbst eingetragen hat und die Homepage nicht geändert hat, bleibt */
    const cs = calState(typ, o, ix) || { changes: [] }, ch = new Set(cs.changes.map(c => c.k)), now = calRow(r);
    const place = ch.has('place') ? txt(now.place, 80) || null : o.place;
    const hasHours = id => db.prepare(typ === 'plan' ? 'SELECT 1 FROM aw_entry e JOIN aw_event v ON v.id = e.event_id WHERE v.plan_id = ?' : 'SELECT 1 FROM aw_entry WHERE event_id = ?').get(id);
    if (typ === 'plan') {   // Dienstplan: Tage und Ort; die Schichten wandern mit dem ersten Tag mit
      const from = ch.has('date') ? now.date : o.from_date, to = ch.has('end_date') || cs.lenChanged ? now.end_date : addDays(o.to_date, dayDiff(o.from_date, from)), off = dayDiff(o.from_date, from);
      if (to < from) return bad(res, 'Der letzte Tag liegt vor dem ersten.');
      if (dayDiff(from, to) > 31) return bad(res, 'Ein Dienstplan umfasst höchstens 31 Tage.');
      if (off && hasHours(o.id)) return bad(res, 'Zu diesem Dienstplan gibt es schon Stunden – bitte die Tage im Dienstplan selbst ändern.');
      const shifts = db.prepare('SELECT id, date FROM aw_event WHERE plan_id = ?').all(o.id);
      const out = shifts.filter(x => addDays(x.date, off) < from || addDays(x.date, off) > to).length;
      if (out) return bad(res, `${out} ${out === 1 ? 'Schicht läge' : 'Schichten lägen'} außerhalb der neuen Tage – bitte im Dienstplan anpassen.`);
      db.transaction(() => {
        db.prepare('UPDATE aw_plan SET from_date = ?, to_date = ?, place = ? WHERE id = ?').run(from, to, place, o.id);
        if (off) for (const x of shifts) { db.prepare('UPDATE aw_event SET date = ? WHERE id = ?').run(addDays(x.date, off), x.id); db.prepare('UPDATE aw_signup SET reminded = 0 WHERE event_id = ?').run(x.id); }   // Erinnerung am Vortag des neuen Tages
        calSet(typ, o.id, r);
      })();
      const d = ctx.auditDiff(PLAN_LABELS, { from_date: deD(o.from_date), to_date: deD(o.to_date), place: o.place }, { from_date: deD(from), to_date: deD(to), place });
      calLog(req, 'take', typ, o, d ? ': ' + d : '');
      return res.json({ ok: true });
    }
    const v = { date: ch.has('date') ? now.date : o.date, start: ch.has('start') ? (isTime(now.start) ? now.start : null) : o.start, end: ch.has('end') ? (isTime(now.end) ? now.end : null) : o.end, place };
    if (v.start && v.end === v.start) v.end = null;
    if (v.date !== o.date && hasHours(o.id)) return bad(res, 'Zu diesem Einsatz gibt es schon Stunden – bitte das Datum im Einsatz selbst ändern.');
    const deadline = o.deadline && o.deadline > v.date ? v.date : o.deadline;   // Antwortfrist liegt sonst nach dem Termin
    db.transaction(() => {
      db.prepare('UPDATE aw_event SET date = ?, start = ?, end = ?, place = ?, deadline = ? WHERE id = ?').run(v.date, v.start, v.end, v.place, deadline, o.id);
      if (v.date !== o.date) db.prepare('UPDATE aw_signup SET reminded = 0 WHERE event_id = ?').run(o.id);   // Erinnerung am Vortag des neuen Tages
      calSet(typ, o.id, r);
    })();
    const d = ctx.auditDiff(EV_LABELS, { ...o, date: deD(o.date), deadline: o.deadline ? deD(o.deadline) : null }, { ...o, ...v, date: deD(v.date), deadline: deadline ? deD(deadline) : null });
    calLog(req, 'take', typ, o, d ? ': ' + d : '');
    return res.json({ ok: true });
  }
  admin.post('/events/:id/ical', P, (req, res) => calAction(req, res, 'event', db.prepare('SELECT * FROM aw_event WHERE id = ? AND permanent = 0 AND plan_id IS NULL').get(int(req.params.id))));
  admin.post('/plans/:id/ical', P, (req, res) => calAction(req, res, 'plan', db.prepare('SELECT * FROM aw_plan WHERE id = ?').get(int(req.params.id))));
  /** Kalenderzeilen, die dieses Mitglied in der App schon als Termin (aktiv, eingeladen), Einsatz (aktiv, noch nicht vorbei) oder Dienstplan (veröffentlicht) sieht → aw_ical.id → { typ, o } */
  const calHidden = (memberId, ic) => {
    const ix = calIndex(), out = new Map(), d = today();
    for (const [rid, t] of ix.taken) {
      const o = t.o;
      const seen = t.typ === 'plan' ? o.published && o.to_date >= d : !o.cancelled && o.date >= d && isOpen(o) && (o.kind !== 'termin' || inv.canSee(o, memberId, ic));
      if (seen) out.set(rid, t);
    }
    return out;
  };

  /* ---------------------------------------------------------------- Tablet: ein- und ausstempeln */
  function stop(e, status) {
    const out = nowTs();
    let min = Math.round((Date.parse(out.replace(' ', 'T')) - Date.parse(e.in_at.replace(' ', 'T'))) / 60000);
    const r = cfg().round; min = Math.max(r, Math.round(min / r) * r);
    db.prepare('UPDATE aw_entry SET out_at = ?, minutes = ?, status = ? WHERE id = ?').run(out, Math.min(min, 1440), status, e.id);
    return Math.min(min, 1440);
  }
  T.get('/state', (req, res) => {
    const day = today();
    res.json({ text: cfg().text, events: db.prepare("SELECT e.id, e.kind, CASE WHEN p.title IS NOT NULL THEN p.title || ' · ' || e.title ELSE e.title END AS title, e.start, e.end, e.place, e.permanent FROM aw_event e LEFT JOIN aw_plan p ON p.id = e.plan_id WHERE (e.date = ? OR e.permanent = 1) AND e.cancelled = 0 AND (e.counts = 1 OR e.permanent = 1) ORDER BY e.permanent, e.start, e.title").all(day),
      running: db.prepare("SELECT e.id, e.member_id, m.name, e.in_at, v.title FROM aw_entry e JOIN members m ON m.id = e.member_id LEFT JOIN aw_event v ON v.id = e.event_id WHERE e.status = 'laeuft' ORDER BY name_key(m.name, m.kind)").all().map(r => ({ ...r, ln: lf(r.name) })),
      people: db.prepare("SELECT id, name, pin_hash IS NOT NULL AS pin FROM members WHERE kind = 'mitglied' AND active = 1 AND deleted = 0 AND pending = 0 ORDER BY name_key(name, kind)").all().map(p => ({ ...p, ln: lf(p.name) })) });
  });
  T.post('/start', rateLimit('awtab', 60, 60000), (req, res) => {
    if (!cfg().hours) return bad(res, 'Arbeitsstunden werden nicht genutzt.', 403);
    const b = req.body || {}; const mid = ctx.auth.checkTabletToken(b.token);
    if (!mid || typeof mid !== 'number') return bad(res, 'Sitzung abgelaufen – bitte Namen neu wählen.', 401);
    if (db.prepare("SELECT 1 FROM aw_entry WHERE member_id = ? AND status = 'laeuft'").get(mid)) return bad(res, 'Du bist schon eingestempelt.');
    const ev = b.event_id ? db.prepare("SELECT * FROM aw_event WHERE id = ? AND (date = ? OR permanent = 1) AND cancelled = 0 AND kind <> 'termin'").get(int(b.event_id), today()) : null;
    const own = txt(b.text, 140);
    const text = ev ? (own ? `${ev.title}: ${own}`.slice(0, 160) : ev.title) : own;   // beim Einsatz ist die Beschreibung freiwillig
    if (!ev && text.length < 3) return bad(res, db.prepare('SELECT 1 FROM aw_event WHERE (date = ? OR permanent = 1) AND cancelled = 0').get(today()) ? 'Bitte einen Einsatz wählen oder kurz eintragen, was du machst.' : 'Bitte kurz eintragen, was du machst.');
    db.prepare("INSERT INTO aw_entry(member_id, event_id, date, text, in_at, status, source) VALUES (?,?,?,?,?, 'laeuft', 'tablet')").run(mid, ev ? ev.id : null, today(), text, nowTs());
    ctx.auth.dropTabletToken(b.token);
    res.json({ ok: true });
  });
  T.post('/stop', rateLimit('awtab', 60, 60000), (req, res) => {
    if (!cfg().hours) return bad(res, 'Arbeitsstunden werden nicht genutzt.', 403);
    const b = req.body || {}; const mid = ctx.auth.checkTabletToken(b.token);
    if (!mid || typeof mid !== 'number') return bad(res, 'Sitzung abgelaufen – bitte Namen neu wählen.', 401);
    const e = db.prepare("SELECT * FROM aw_entry WHERE member_id = ? AND status = 'laeuft'").get(mid);
    if (!e) return bad(res, 'Du bist nicht eingestempelt.');
    ctx.auth.dropTabletToken(b.token);
    // unter 5 Minuten (z. B. versehentlich eingestempelt): wird nicht gewertet und verworfen
    const raw = Math.round((Date.parse(nowTs().replace(' ', 'T')) - Date.parse(e.in_at.replace(' ', 'T'))) / 60000);
    if (raw < MIN_COUNT) { db.prepare('DELETE FROM aw_entry WHERE id = ?').run(e.id); return res.json({ ok: true, minutes: Math.max(0, raw), discarded: true }); }
    const hasPin = Boolean(db.prepare('SELECT pin_hash FROM members WHERE id = ?').get(mid).pin_hash);
    const min = stop(e, cfg().tablet_auto && hasPin ? 'bestaetigt' : 'offen');
    res.json({ ok: true, minutes: min, confirmed: cfg().tablet_auto && hasPin });
  });

  /* ---------------------------------------------------------------- Mitglieder-App „Dienste“ */
  const startMs = e => Date.parse(`${e.date}T${e.start || '00:00'}:00`);
  const canLeave = e => Date.now() <= startMs(e) - CANCEL_H * 3600000;
  /** Ende eines Dienstes (über Mitternacht: am Folgetag; ohne Uhrzeit: Ende des Tages) */
  const endMs = e => { if (!e.end) return Date.parse(`${e.date}T23:59:59`); let t = Date.parse(`${e.date}T${e.end}:00`); if (e.start && e.end <= e.start) t += 86400000; return t; };
  /** Eintragen geht, bis der Dienst vorbei ist – gleiche Regel für Anzeige und Eintragen */
  const isOpen = e => Date.now() < endMs(e);
  /** Info an die Verwaltung (Einstellungen → „Absagen an“) */
  function tellAdmins(subject, lines) {
    const to = cfg().notify; if (!to || !ctx.mail.ready()) return;
    ctx.mail.send(MAILS.admins(to, subject, lines)).catch(() => {});
  }
  /* Mails des Moduls – dieselben Beschreibungen für Versand und Muster (Einstellungen › E-Mails, hooks.mailArten unten) */
  const MAILS = {
    admins: (to, subject, lines) => ({ mailart: 'arbeitseinsatz.hinweis', to, subject: `${subject} – ${ctx.getSetting('club_name', 'Verein')}`, text: [...lines, '', 'Die Dienstpläne siehst du in der Verwaltung unter „Dienste & Termine“.'].join('\n') }),
    /** s: Dienst (title, kind, date, start, place), planTitle: Name des Dienstplans */
    erinnerung: (to, s, planTitle, club) => ({ mailart: 'arbeitseinsatz.erinnerung', to, subject: `Erinnerung: ${s.title} morgen`, text: [`Hallo,`, '', `du hast dich für morgen eingetragen: ${KIND[s.kind]} „${s.title}“${planTitle ? ` (${planTitle})` : ''} am ${deD(s.date)}${s.start ? ` um ${s.start} Uhr` : ''}${s.place ? `, ${s.place}` : ''}.`, '', `Falls etwas dazwischenkommt: ${cfg().contact ? `bitte bei ${cfg().contact} melden.` : 'bitte beim Verein melden.'}`, '', 'Danke für deine Hilfe!', club].join('\n') }),
    /** f: Familie/Person { name, members, done, target }, o: Jahr { label, to } */
    stunden: (to, f, o, c, club) => ({ mailart: 'arbeitseinsatz.stunden', to, subject: `Arbeitsstunden ${o.label} – ${club}`, text: [`Hallo ${f.name},`, '', `${f.members.length > 1 ? 'eure Familie hat' : 'du hast'} in ${o.label} bisher ${hm(f.done)} von ${hm(f.target)} Arbeitsstunden geleistet.`,
      `Bis ${deD(o.to)} ist noch Zeit – offene Einsätze und Thekendienste findest du in der Mitglieder-App unter „Dienste“.`, c.rate_cents ? `Nicht geleistete Stunden berechnen wir mit ${euro(c.rate_cents)} je Stunde.` : '', '', 'Viele Grüße', club].filter((x, i, a) => x || a[i - 1]).join('\n') }),
  };
  const MUSTER_AN = 'max.mustermann@beispiel.de', clubN = () => ctx.getSetting('club_name', 'Verein');
  ctx.hooks.mailArten = () => [
    { id: 'termin', name: 'Einladung zu einem Termin', anlass: 'Unter Termine › „Einladen“ – an alle Eingeladenen mit E-Mail-Adresse (wer die App hat, bekommt zusätzlich Push), mit den Knöpfen „Ich komme“ und „Ich komme nicht“.', empfaenger: 'eingeladene Mitglieder mit E-Mail-Adresse',
      muster: () => inv.muster(), vorschau: p => inv.vorschau(p) },
    { id: 'termin-erinnerung', name: 'Erinnerung an einen Termin', anlass: 'Unter Termine › Antworten › „Ohne Antwort erinnern“ (nach Vorschau und „Erinnern“) und am Tag der Antwortfrist – an Eingeladene ohne Antwort mit E-Mail-Adresse (zusätzlich Push).', empfaenger: 'eingeladene Mitglieder ohne Antwort',
      muster: () => inv.remindMuster(), vorschau: p => inv.remindVorschau(p) },
    { id: 'hinweis', name: 'Hinweis an die Verwaltung (Dienste)', anlass: 'Wenn sich jemand in der Mitglieder-App aus einem Dienst austrägt oder eine Aufgabe zurückgibt.', empfaenger: 'Adresse unter „Absagen an“', auto: true,
      muster: () => MAILS.admins(MUSTER_AN, `Absage: Thekendienst ${deD(addDays(today(), 3))}`, ['Max Mustermann hat sich in der Mitglieder-App ausgetragen:', '', 'Sommerfest · Thekendienst', `${WDL[isoDow(addDays(today(), 3))]}, ${deD(addDays(today(), 3))} · 18:00–21:00 Uhr`, 'Jetzt 2 von 3 Helfer eingetragen.']) },
    { id: 'erinnerung', name: 'Erinnerung an einen Dienst', anlass: 'Am Tag vor einem Dienst, für den sich jemand eingetragen hat.', empfaenger: 'eingetragenes Mitglied', auto: true,
      muster: () => MAILS.erinnerung(MUSTER_AN, { title: 'Thekendienst', kind: 'theke', date: addDays(today(), 1), start: '18:00', place: 'Vereinsheim' }, 'Sommerfest', clubN()) },
    { id: 'stunden', name: 'Stand der Arbeitsstunden', anlass: 'Einmal im Jahr am eingestellten Tag, wenn noch Arbeitsstunden fehlen.', empfaenger: 'Mitglied bzw. Oberhaupt der Familie', auto: true,
      muster: () => MAILS.stunden(MUSTER_AN, { name: 'Max Mustermann', members: [1], done: 240, target: 600 }, { label: today().slice(0, 4), to: `${today().slice(0, 4)}-12-31` }, { rate_cents: 1500 }, clubN()) },
    { id: 'aufgabe', name: 'Erinnerung an eine Aufgabe', anlass: 'Kurz vor der Frist einer Aufgabe und noch einmal, wenn sie überfällig ist.', empfaenger: 'zuständiges Mitglied', auto: true,
      muster: () => aufg.mailOf(MUSTER_AN, 'Aufgabe: Hecke schneiden', `eine Aufgabe von dir ist bald fällig: „Hecke schneiden“ bis ${deD(addDays(today(), 3))}.`, clubN()) },
  ];
  /** Termin: Antwortfrist (bis einschließlich dieses Tages) – ohne Frist bis zum Ende des Termins */
  const deadlineOk = e => !e.deadline || today() <= e.deadline;
  /** Mitglieder sehen nur die Summe der Personen – Namen und Absagen sieht die Verwaltung */
  const personsYes = id => db.prepare("SELECT COALESCE(SUM(persons), 0) n FROM aw_signup WHERE event_id = ? AND answer = 'ja'").get(id).n;
  /** Antworten zu mehreren Terminen auf einmal: Summe der Zusagen je Termin und die eigene Antwort */
  const termInfo = (ids, member) => {
    const q = ids.map(() => '?').join(','), total = new Map(), mine = new Map(), bring = new Map(ids.map(i => [i, []]));
    if (!ids.length) return { total, mine, bring };
    for (const r of db.prepare(`SELECT event_id, COALESCE(SUM(persons), 0) n FROM aw_signup WHERE answer = 'ja' AND event_id IN (${q}) GROUP BY event_id`).all(...ids)) total.set(r.event_id, r.n);
    for (const r of db.prepare(`SELECT event_id, answer, persons, note, bring_id, bring_text FROM aw_signup WHERE member_id = ? AND event_id IN (${q})`).all(member, ...ids)) mine.set(r.event_id, r);
    // Mitbringliste ohne Namen: je Posten, was schon kommt (nur der Text) und wie viele noch gesucht sind
    const posts = new Map();
    for (const r of db.prepare(`SELECT id, event_id, label, need FROM aw_bring WHERE event_id IN (${q}) ORDER BY sort, id`).all(...ids)) { const p = { id: r.id, label: r.label, need: r.need, taken: 0, items: [] }; posts.set(r.id, p); bring.get(r.event_id).push(p); }
    if (posts.size) for (const r of db.prepare(`SELECT bring_id, bring_text FROM aw_signup WHERE answer = 'ja' AND event_id IN (${q}) AND bring_id IS NOT NULL ORDER BY id`).all(...ids)) { const p = posts.get(r.bring_id); if (p) { p.taken++; p.items.push(r.bring_text || ''); } }
    return { total, mine, bring };
  };
  const termApp = (e, id, info) => {
    info = info || termInfo([e.id], id);
    const mine = info.mine.get(e.id), total = info.total.get(e.id) || 0, ja = Boolean(mine && mine.answer === 'ja');
    const free = e.slots ? Math.max(0, e.slots - total + (ja ? mine.persons : 0)) : null;
    // „Zahl der Zusagen zeigen“ aus: die App bekommt die Summe gar nicht erst (bei Höchstzahl bleibt „noch n Plätze frei“)
    return { id: e.id, title: e.title, date: e.date, start: e.start, end: e.end, place: e.place, note: e.note, slots: e.slots, deadline: e.deadline, persons_total: e.show_count ? total : null, free, answer: mine ? mine.answer : null,
      persons: ja ? mine.persons : 0, my_note: mine ? mine.note || '' : '', can: deadlineOk(e),
      bring: info.bring.get(e.id) || [], my_bring: ja ? mine.bring_id || null : null, my_bring_text: ja ? mine.bring_text || '' : '', ics: ctx.calendarLink({ uid: `aw-${e.id}`, date: e.date, start: e.start, end: e.end, title: e.title, place: e.place, note: e.note }) };
  };
  M.get('/me', ar(async (req, res) => {
    const id = req.member.id, y = yearOf(today());
    const fam = mv() && cfg().pool_family ? await hook('familyOf', id) : null;
    const ids = fam ? fam.members : [id];
    const hrs = appHours();   // Stunden aus oder in der App nicht angezeigt: kein Soll, keine Stunden, nichts zum Melden
    let tg = 0; if (hrs) for (const x of ids) tg += (await target(x, y)).minutes;
    const done = hrs ? doneMinutes(ids, y) : 0, open = hrs ? openMinutes(ids, y) : 0;
    const mine = hrs ? await target(id, y) : null;
    const ic = inv.cache();
    const terminRows = db.prepare("SELECT * FROM aw_event WHERE kind = 'termin' AND cancelled = 0 AND date >= ? ORDER BY date, start LIMIT 60").all(today()).filter(e => isOpen(e) && inv.canSee(e, id, ic)).slice(0, 40);   // nur Termine, zu denen das Mitglied eingeladen ist
    const tinfo = termInfo(terminRows.map(e => e.id), id);
    const termine = terminRows.map(e => termApp(e, id, tinfo));
    const planRows = db.prepare('SELECT * FROM aw_plan WHERE published = 1 AND to_date >= ? ORDER BY from_date LIMIT 10').all(today());
    const shiftsOf = new Map(planRows.map(p => [p.id, db.prepare('SELECT * FROM aw_event WHERE plan_id = ? AND cancelled = 0 ORDER BY date, start IS NULL, start, id').all(p.id)]));
    const singles = db.prepare("SELECT * FROM aw_event e WHERE e.date >= ? AND e.cancelled = 0 AND e.permanent = 0 AND e.plan_id IS NULL AND e.kind <> 'termin' ORDER BY e.date, e.start LIMIT 60").all(today()).filter(isOpen).slice(0, 40);
    const helpers = helperRows([...singles.map(e => e.id), ...[...shiftsOf.values()].flat().map(e => e.id)]);   // alle Helferlisten zusammen: keine Abfragen je Dienst
    /* Mitglieder sehen die Namen der Mitglieder; externe Helfer (Nichtmitglieder) nur als Anzahl – „+ n weitere“ */
    const shiftApp = e => { const hp = helpers.get(e.id); return { id: e.id, kind: e.kind, title: e.title, date: e.date, start: e.start, end: e.end, place: e.place, note: e.note, slots: e.slots, counts: Boolean(e.counts),
      taken: hp.length, mine: hp.some(x => x.member_id === id), helpers: hp.filter(x => !x.extern).map(x => x.name), more: hp.filter(x => x.extern).length, faces: hp.filter(x => x.ph).map(x => ({ id: x.member_id, v: x.ph })), canLeave: canLeave(e), open: isOpen(e),
      ics: hp.some(x => x.member_id === id) ? ctx.calendarLink({ uid: `aw-${e.id}`, date: e.date, start: e.start, end: e.end, title: e.title, place: e.place, note: e.note }) : null }; };
    /* Vereinskalender: ausgeblendet wird nur, was diese Antwort wirklich zeigt (Listen haben Obergrenzen) */
    const seenIds = { plan: new Set(planRows.map(p => p.id)), event: new Set([...terminRows, ...singles].map(e => e.id)) };
    const shown = hide => new Map([...hide].filter(([, t]) => seenIds[t.typ].has(t.o.id)));
    const plans = planRows.map(p => ({ id: p.id, title: p.title, from_date: p.from_date, to_date: p.to_date, place: p.place, note: p.note, counts: Boolean(p.counts),
      shifts: shiftsOf.get(p.id).map(shiftApp) }));
    res.json({ hours: hrs, year: yearLabel(y), to: period(y).to, family: ids.length > 1, target: tg, done, open, mine, rate_cents: cfg().rate_cents, text: cfg().text, report: hrs && cfg().app_report, contact: cfg().contact, cancel_h: CANCEL_H, today: today(),
      plans, termine, aufgaben: aufg.mine(id), kalender: (hide => icalList(today(), addDays(today(), 400), 60).filter(e => !hide.has(e.id)))(shown(calHidden(id, ic))).map(({ id: _i, uid: _u, ...e }) => ({ ...e, ics: ctx.calendarLink({ ...e, uid: 'ical-' + require('crypto').createHash('sha1').update([e.date, e.start, e.title].join('|')).digest('hex').slice(0, 16) }) })),
      events: singles.map(shiftApp),
      entries: !hrs ? [] : db.prepare(`SELECT e.id, e.date, e.minutes, e.text, e.status, e.reason, m.name FROM aw_entry e JOIN members m ON m.id = e.member_id WHERE e.member_id IN (${ids.map(() => '?').join(',')}) AND e.date >= ? ORDER BY e.date DESC LIMIT 40`).all(...ids, period(y).from) });
  }));
  M.post('/signup', rateLimit('awsig', 60, 60000), ar(async (req, res) => {
    const b = req.body || {}, mid = req.member.id; const e = db.prepare('SELECT * FROM aw_event WHERE id = ? AND cancelled = 0 AND permanent = 0').get(int(b.event_id));
    const plan = e && e.plan_id ? db.prepare('SELECT * FROM aw_plan WHERE id = ?').get(e.plan_id) : null;
    if (!e || (plan && !plan.published)) return bad(res, 'Dieser Dienst ist nicht (mehr) offen.');
    if (e.kind === 'termin') return bad(res, 'Bei einem Termin bitte „Ich komme“ oder „Ich komme nicht“ wählen.');
    if (!b.remove && !isOpen(e)) return bad(res, 'Dieser Dienst ist schon vorbei – eintragen geht nicht mehr.');
    if (b.remove) {
      if (!db.prepare('SELECT 1 FROM aw_signup WHERE event_id = ? AND member_id = ?').get(e.id, mid)) return res.json({ ok: true });
      if (!canLeave(e)) return bad(res, `Austragen geht in der App nur bis ${CANCEL_H} Stunden vor Beginn. Bitte melde dich bei ${cfg().contact || 'der Vereinsleitung'} – dort wirst du ausgetragen.`);
      db.prepare('DELETE FROM aw_signup WHERE event_id = ? AND member_id = ?').run(e.id, mid);
      ctx.audit({ username: 'app', name: req.member.name }, 'Helferdienst: ausgetragen', `${req.member.name}: ${e.title} ${deD(e.date)}${e.start ? ' ' + e.start : ''}`);
      tellAdmins(`Absage: ${e.title} ${deD(e.date)}`, [`${req.member.name} hat sich in der Mitglieder-App ausgetragen:`, '', `${plan ? plan.title + ' · ' : ''}${e.title}`, `${WDL[isoDow(e.date)]}, ${deD(e.date)}${e.start ? ` · ${e.start}${e.end ? '–' + e.end : ''} Uhr` : ''}`,
        `Jetzt ${helpersOf(e.id).length}${e.slots ? ` von ${e.slots}` : ''} Helfer eingetragen.`]);
      return res.json({ ok: true });
    }
    if (e.slots && helpersOf(e.id).length >= e.slots) return bad(res, 'Leider schon voll.');
    const clash = e.start ? db.prepare('SELECT v.* FROM aw_signup s JOIN aw_event v ON v.id = s.event_id WHERE s.member_id = ? AND v.date = ? AND v.id != ? AND v.cancelled = 0 AND v.kind <> \'termin\'').all(mid, e.date, e.id)
      .find(v => { const ve = !v.end || v.end <= v.start ? '24:00' : v.end, ee = !e.end || e.end <= e.start ? '24:00' : e.end; return v.start && v.start < ee && ve > e.start; }) : null;
    if (clash) return bad(res, `Zu dieser Zeit bist du schon eingetragen: ${clash.title} ${clash.start}${clash.end ? '–' + clash.end : ''} Uhr.`);
    db.prepare('INSERT OR IGNORE INTO aw_signup(event_id, member_id) VALUES (?,?)').run(e.id, mid);
    res.json({ ok: true });
  }));
  /* Termin: „Ich komme“ (mit Personen) oder „Ich komme nicht“ – änderbar bis zur Antwortfrist */
  /** Antwort eines Mitglieds speichern (App und persönlicher Link aus der E-Mail) → { error } | { ok } – wer nicht eingeladen ist, kann nicht antworten */
  function saveAnswer(e, member, b, via) {
    const mid = member.id;
    if (!e || !isOpen(e) || !inv.canSee(e, mid)) return { error: 'Dieser Termin ist nicht (mehr) offen.' };
    if (b.answer !== 'ja' && b.answer !== 'nein') return { error: 'Bitte „Ich komme“ oder „Ich komme nicht“ wählen.' };
    if (!deadlineOk(e)) return { error: `Die Antwortfrist ist am ${deD(e.deadline)} abgelaufen. Bitte melde dich bei ${cfg().contact || 'der Vereinsleitung'}.` };
    const persons = b.answer === 'ja' ? Math.max(1, Math.min(MAX_PERSONS, int(b.persons) || 1)) : 0;
    const old = db.prepare('SELECT answer, persons, bring_id, bring_text FROM aw_signup WHERE event_id = ? AND member_id = ?').get(e.id, mid);
    if (b.answer === 'ja' && e.slots) {
      const free = e.slots - personsYes(e.id) + (old && old.answer === 'ja' ? old.persons : 0);
      if (persons > free) return { error: free > 0 ? `Leider sind nur noch ${free} ${free === 1 ? 'Platz' : 'Plätze'} frei.` : 'Leider schon voll.' };
    }
    // Mitbringliste: bei „Ich komme nicht“ fällt der Eintrag weg; ohne Posten kein Text. Prüfen und Schreiben ohne await dazwischen – zwei gleichzeitige Zusagen können einen vollen Posten nicht überbuchen
    const bid = b.answer === 'ja' ? int(b.bring_id) || null : null, btx = bid ? txt(b.bring_text, 60) || null : null;
    if (bid && !(old && old.answer === 'ja' && old.bring_id === bid)) { const err = bringCheck(e, mid, bid); if (err) return { error: err }; }   // eigener Eintrag bleibt, auch wenn der Posten inzwischen verkleinert wurde
    db.prepare("INSERT INTO aw_signup(event_id, member_id, answer, persons, note, bring_id, bring_text, answered_at) VALUES (?,?,?,?,?,?,?,datetime('now','localtime')) ON CONFLICT(event_id, member_id) DO UPDATE SET answered_at = CASE WHEN aw_signup.answer IS excluded.answer THEN aw_signup.answered_at ELSE datetime('now','localtime') END, answer = excluded.answer, persons = excluded.persons, note = excluded.note, bring_id = excluded.bring_id, bring_text = excluded.bring_text")
      .run(e.id, mid, b.answer, persons, txt(b.note, 100) || null, bid, btx);
    const bl = bid ? db.prepare('SELECT label FROM aw_bring WHERE id = ?').get(bid).label : '';
    if (!old || old.answer !== b.answer || old.persons !== persons || (old.bring_id || null) !== bid || (old.bring_text || null) !== btx) ctx.audit({ username: via, name: member.name }, 'Termin: Antwort', `${member.name}${via === 'link' ? ' (Link aus der E-Mail)' : ''}: ${e.title} ${deD(e.date)} – ${b.answer === 'ja' ? `kommt${persons > 1 ? ` mit ${persons} Personen` : ''}${bl ? `, bringt ${bl}${btx ? ` (${btx})` : ''}` : ''}` : 'kommt nicht'}`);
    return { ok: true };
  }
  M.post('/answer', rateLimit('awans', 60, 60000), (req, res) => {
    const b = req.body || {};
    const r = saveAnswer(db.prepare("SELECT * FROM aw_event WHERE id = ? AND kind = 'termin' AND cancelled = 0").get(int(b.event_id)), req.member, b, 'app');
    if (r.error) return bad(res, r.error);
    res.json({ ok: true });
  });
  M.post('/report', rateLimit('awrep', 20, 3600000), (req, res) => {
    if (!appHours() || !cfg().app_report) return bad(res, 'Stunden meldet bei uns der Vorstand.', 403);
    const b = req.body || {}; const r = entryInput(b); if (r.error) return bad(res, r.error);
    if ((r.v.text || '').length < 3) return bad(res, 'Bitte kurz beschreiben, was du gemacht hast.');
    db.prepare("INSERT INTO aw_entry(member_id, event_id, date, minutes, text, status, source) VALUES (?,?,?,?,?, 'offen', 'app')").run(req.member.id, r.v.event_id, r.v.date, r.v.minutes, r.v.text);
    res.json({ ok: true });
  });

  /* ---------------------------------------------------------------- Beitragslauf (Mitgliederverwaltung) */
  ctx.hooks.beitragsPositionen = async ({ until }) => {
    const out = []; const c = cfg();
    if (!c.hours || !c.rate_cents) return out;
    for (let y = yearOf(until) - 1; y >= yearOf(until) - 3; y--) {
      const p = period(y); if (p.to >= until || y < c.start_year) continue;
      const o = await overview(y);
      for (const f of o.families) if (f.cents > 0) out.push({ member_id: f.head, ext_key: `aw-${y}-${f.head}`, kind: 'arbeitsstunden', cents: f.cents, due_date: addDays(p.to, 1), period_from: p.from, period_to: p.to,
        text: `Arbeitsstunden ${yearLabel(y)}: ${hm(f.missing).replace(' h', '')} h nicht geleistet × ${euro(c.rate_cents)}` });
    }
    return out;
  };
  /* Mitglied löschen: kommende Einsätze und noch nicht bestätigte Stunden sperren (bestätigte Stunden sind Verlauf) */
  ctx.hooks.privacyRecord = () => [{ purpose: 'Arbeitseinsätze und Dienste planen, Arbeitsstunden nachweisen und abrechnen', data: 'Name, Anmeldungen, Antworten auf Termine (Personen, Anmerkung, was man mitbringt), geleistete Stunden, Befreiungen, Vorgaben', persons: 'Mitglieder; externe Helfer nur mit Namen' },
    { purpose: 'Aufgaben des Vorstands zuteilen und die Erledigung festhalten', data: 'Name der zugeteilten Person, Aufgabe, Frist, Erledigt-Vermerk, kurze Rückmeldung', persons: 'Mitglieder mit einer zugeteilten Aufgabe' }];
  ctx.hooks.retention = aufg.retention;
  ctx.hooks.memberRemoved = (fromId, intoId) => { inv.memberRemoved(fromId, intoId); return aufg.memberRemoved(fromId, intoId); };   // Aufgaben und einzeln Eingeladene
  /* Datenauskunft: Anmeldungen, Stunden, Befreiung und eigene Vorgaben */
  ctx.hooks.memberData = id => ({
    anmeldungen: db.prepare("SELECT e.date AS datum, e.title AS einsatz, s.created_at AS angemeldet, CASE WHEN e.kind = 'termin' THEN s.answer END AS antwort, CASE WHEN e.kind = 'termin' AND s.answer = 'ja' THEN s.persons END AS personen, s.note AS anmerkung, b.label AS bringt, s.bring_text AS bringt_was FROM aw_signup s JOIN aw_event e ON e.id = s.event_id LEFT JOIN aw_bring b ON b.id = s.bring_id WHERE s.member_id = ? ORDER BY e.date").all(id),
    stunden: db.prepare('SELECT date AS datum, minutes AS minuten, text, status, source AS quelle, reason AS grund FROM aw_entry WHERE member_id = ? ORDER BY date').all(id),
    befreiung: db.prepare('SELECT note AS grund, until_date AS bis FROM aw_exempt WHERE member_id = ?').get(id) || null,
    vorgaben: db.prepare('SELECT year AS jahr, minutes AS minuten, note AS grund FROM aw_target WHERE member_id = ? ORDER BY year').all(id),
    aufgaben: aufg.memberData(id),
  });
  ctx.hooks.memberLinks = id => {
    const out = [];
    const n = db.prepare('SELECT COUNT(*) n FROM aw_signup s JOIN aw_event e ON e.id = s.event_id WHERE s.member_id = ? AND s.answer = \'ja\' AND e.date >= ? AND e.cancelled = 0').get(id, today()).n;
    if (n) out.push(`Für ${n} ${n === 1 ? 'kommenden Einsatz' : 'kommende Einsätze'} eingetragen`);
    const o = db.prepare("SELECT COUNT(*) n FROM aw_entry WHERE member_id = ? AND status IN ('offen', 'laeuft')").get(id).n;
    if (o) out.push(`${o} noch nicht bestätigte ${o === 1 ? 'Stundenmeldung' : 'Stundenmeldungen'}`);
    return out;
  };
  /* Mitglieder-App „Für mich“: eigene Dienste bis „until“ (next) und fehlende Arbeitsstunden (todo, gleiche Rechnung wie der Bereich, mit Familien-Topf)
     samt Zahl der freien Dienste bis „until“, die zählen – Antippen springt zu den freien Diensten */
  const HF = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 }), hh = m => `${HF.format((m || 0) / 60)} h`;
  ctx.hooks.forMe = async (id, { until }) => {
    const d = today(), now = nowTs().slice(11, 16), ic = inv.cache();
    const next = db.prepare(`SELECT e.*, s.persons FROM aw_signup s JOIN aw_event e ON e.id = s.event_id WHERE s.member_id = ? AND s.answer = 'ja' AND e.cancelled = 0 AND e.permanent = 0 AND e.date >= ? AND e.date <= ? ORDER BY e.date, e.start IS NULL, e.start LIMIT 6`).all(id, d, until)
      .filter(e => (e.date > d || !e.end || e.end > now) && (e.kind !== 'termin' || inv.canSee(e, id, ic))).slice(0, 5).map(e => ({ at: e.date, start: e.start || '', end: e.end || '', title: e.title, sub: [e.place, e.kind === 'termin' && e.persons > 1 ? `${e.persons} Personen` : ''].filter(Boolean).join(' · '),
        ...(e.kind === 'termin' ? { focus: 'termin' } : {}) }));
    // Termine ohne Antwort, Frist noch nicht abgelaufen: ein Hinweis über alle künftigen Termine (ohne Zeitgrenze, ohne Knöpfe) – Antippen springt in den Reiter „Termine“
    const open = db.prepare(`SELECT e.* FROM aw_event e WHERE e.kind = 'termin' AND e.cancelled = 0 AND e.date >= ? AND NOT EXISTS (SELECT 1 FROM aw_signup s WHERE s.event_id = e.id AND s.member_id = ?)
      ORDER BY COALESCE(e.deadline, e.date), e.date, e.start IS NULL, e.start`).all(d, id).filter(e => isOpen(e) && deadlineOk(e) && inv.canSee(e, id, ic));
    const ask = open.length ? [{ title: open.length === 1 ? 'Termine: 1 Antwort offen' : `Termine: ${open.length} Antworten offen`,
      sub: [open[0].title, open[0].deadline ? `Antwort bis ${deD(open[0].deadline).slice(0, 6)}` : `am ${deD(open[0].date).slice(0, 6)}`].join(' · '), focus: 'termin:' + open[0].id, tr: true }] : [];
    const y = yearOf(d);
    const fam = mv() && cfg().pool_family ? await hook('familyOf', id) : null;
    const ids = fam ? fam.members : [id];
    let tg = 0; for (const x of ids) tg += (await target(x, y)).minutes;
    const miss = tg - doneMinutes(ids, y);
    // Vereinskalender der Homepage: die nächsten (höchstens 3) bis „until“, Antippen öffnet den Reiter „Termine“
    // verknüpft mit Termin, Einsatz oder Dienstplan, den das Mitglied sieht: dieser steht an seiner Stelle (zugesagt bzw. eingetragen: steht schon oben; Termin abgesagt: mit Schild;
    // fehlende Antwort meldet schon „Termine: … Antworten offen“; Einsatz oder Dienstplan ohne Eintrag: Antippen öffnet die Dienste)
    const hide = calHidden(id, ic), hv = [...hide.values()], ph = a => a.map(() => '?').join(',');
    const evIds = hv.filter(t => t.typ === 'event').map(t => t.o.id), plIds = hv.filter(t => t.typ === 'plan').map(t => t.o.id);
    const mine = new Map(evIds.length ? db.prepare(`SELECT event_id, answer FROM aw_signup WHERE member_id = ? AND event_id IN (${ph(evIds)})`).all(id, ...evIds).map(x => [x.event_id, x.answer]) : []);
    const inPlan = new Set(plIds.length ? db.prepare(`SELECT DISTINCT e.plan_id FROM aw_signup s JOIN aw_event e ON e.id = s.event_id WHERE s.member_id = ? AND e.cancelled = 0 AND e.plan_id IN (${ph(plIds)})`).all(id, ...plIds).map(x => x.plan_id) : []);
    const there = t => (t.typ === 'plan' ? inPlan.has(t.o.id) : mine.get(t.o.id) === 'ja');
    const linkedItem = ({ typ, o }) => (typ === 'plan' ? { at: o.from_date < d ? d : o.from_date, start: '', end: '', title: o.title, sub: [o.to_date !== o.from_date ? `bis ${deD(o.to_date).slice(0, 6)}` : '', o.place ? String(o.place).split(',')[0] : ''].filter(Boolean).join(' · '), focus: 'dienste' }
      : o.kind !== 'termin' ? { at: o.date, start: o.start || '', end: o.end || '', title: o.title, sub: o.place || '', focus: 'dienste' }
      : { at: o.date, start: o.start || '', end: o.end || '', title: o.title, sub: o.place || '', focus: 'termin:' + o.id, ...(mine.get(o.id) === 'nein' ? { chip: 'abgesagt' } : {}) });
    next.push(...icalList(d, until, 6).filter(e => e.date > d || !(e.end || e.start) || (e.end || e.start) > now || (e.end_date || e.date) > d).filter(e => !hide.has(e.id) || !there(hide.get(e.id))).slice(0, 3)
      .map(e => hide.has(e.id) ? linkedItem(hide.get(e.id)) : ({ at: e.date < d ? d : e.date, start: e.date < d ? '' : e.start || '', end: e.date < d || (e.end_date && e.end_date !== e.date) ? '' : e.end || '', title: e.title, sub: [e.end_date && e.end_date !== e.date ? `bis ${deD(e.end_date).slice(0, 6)}` : '', e.place ? String(e.place).split(',')[0] : '', 'Vereinskalender'].filter(Boolean).join(' · '), focus: 'kalender' })));
    const tasks = aufg.forMe(id);   // eigene Aufgaben mit Frist (zuerst, weil sie eine Frist haben)
    if (!appHours() || miss <= 0) return { next, todo: [...tasks, ...ask] };
    // freie Dienste wie im Bereich: einzelne Termine und Schichten veröffentlichter Dienstpläne, noch nicht vorbei, nicht voll, ich noch nicht dabei
    const free = db.prepare(`SELECT e.* FROM aw_event e LEFT JOIN aw_plan p ON p.id = e.plan_id WHERE e.date >= ? AND e.date <= ? AND e.cancelled = 0 AND e.permanent = 0 AND e.counts = 1
      AND (e.plan_id IS NULL OR p.published = 1) AND NOT EXISTS (SELECT 1 FROM aw_signup s WHERE s.event_id = e.id AND s.member_id = ?)`).all(d, until, id).filter(e => isOpen(e) && (!e.slots || helpersOf(e.id).length < e.slots)).length;
    return { next, todo: [...tasks, ...ask, { title: ids.length > 1 ? 'Arbeitsstunden der Familie' : 'Arbeitsstunden', sub: [`noch ${hh(miss)} bis ${deD(period(y).to)}`, free ? `${free} ${free === 1 ? 'freier Dienst' : 'freie Dienste'}` : ''].filter(Boolean).join(' · '), focus: free ? 'frei' : '', tr: true }] };
  };
  /* Kalender-Abo der Mitglieder-App: eigene Dienste und zugesagte Termine (ohne dauerhafte Dienste) */
  ctx.hooks.calendarEvents = (id, { from, to }) => db.prepare(`SELECT e.* FROM aw_signup s JOIN aw_event e ON e.id = s.event_id WHERE s.member_id = ? AND s.answer = 'ja' AND e.cancelled = 0 AND e.permanent = 0 AND e.date >= ? AND e.date <= ? ORDER BY e.date, e.start LIMIT 300`)
    .all(id, from, to).filter((ic => e => e.kind !== 'termin' || inv.canSee(e, id, ic))(inv.cache())).map(e => ({ uid: `aw-${e.id}`, date: e.date, start: e.start || '', end: e.end || '', title: e.kind === 'termin' ? e.title : `${KIND[e.kind] || 'Dienst'}: ${e.title}`, place: e.place || '' }));
  ctx.hooks.pushEvents = () => [
    { id: 'erinnerung', label: 'Erinnerung an den Dienst', desc: 'Am Vortag eines Einsatzes oder Thekendienstes, für den du eingetragen bist.', default: true },
    { id: 'aufgabe', label: 'Erinnerung an eine Aufgabe', desc: 'Kurz vor der Frist einer Aufgabe, die dir der Vorstand zugeteilt hat, und einmal, wenn die Frist abgelaufen ist.', default: true },
    { id: 'termin', label: 'Erinnerung an einen Termin', desc: 'Neue Termine mit Bitte um Antwort, kurz vor Ablauf der Antwortfrist und am Vortag eines Termins, zu dem du zugesagt hast.', default: true },
  ];
  /* Einrichtungs-Assistent (Verein › Einrichtung): eigene Schritte – zeigen auf die vorhandenen Karten, done prüft die eigenen Daten */
  /* Probe-Wiederherstellung: Zählerstände (nur Anzahlen) */
  ctx.hooks.probeCounts = () => [{ label: 'Dienste und Termine', n: db.prepare("SELECT COUNT(*) n FROM aw_event").get().n }, { label: 'Einträge', n: db.prepare("SELECT COUNT(*) n FROM aw_entry").get().n }];
  /* „Arbeitsstunden nutzen“ aus: Stundenseiten, Soll-Karten und das Stempeln am Tablet verschwinden (Daten bleiben erhalten) */
  ctx.hooks.adminHidden = () => (cfg().hours ? [] : ['arbeitseinsatz', 'aw-stunden']);
  ctx.hooks.tabletVisible = () => cfg().hours;
  ctx.hooks.appStundenAus = () => !appHours();   // fragt die Mitgliederverwaltung: Posten „Arbeitsstunden“ in „Meine Daten“ und „Offen“ der App ausblenden
  ctx.hooks.arbeitsstundenAktiv = () => cfg().hours;   // fragt die Mitgliederverwaltung (Beitragsart-Spalte, Beitragslauf)
  ctx.hooks.setupSteps = () => !cfg().hours ? [] : [
    { id: 'regeln', title: 'Dienste & Termine: Soll und Abrechnung', text: 'Wie viele Stunden jedes Mitglied im Jahr leisten soll und was fehlende Stunden kosten. Vorschlagswerte sind eingestellt.', page: 'aw-einstellungen', card: ['Soll', 'Abrechnung'] },
  ];
  /** Zahl an der Seitenleiste der Verwaltung (api/admin/badges): Stunden, die auf Bestätigung warten */
  ctx.hooks.adminBadges = user => (user.perms.includes('arbeitseinsatz') ? { 'aw-stunden': db.prepare("SELECT COUNT(*) n FROM aw_entry WHERE status = 'offen'").get().n } : {});
  ctx.hooks.overview = async () => {
    const pend = db.prepare("SELECT COUNT(*) n FROM aw_entry WHERE status = 'offen'").get().n;
    if (!cfg().hours) return { kpis: [], alerts: aufg.overdueAlert() };
    const y = yearOf(today()); const o = await overview(y);
    return { kpis: [{ l: `Stunden geleistet ${o.label}`, v: `${Math.round(o.totals.done / 60)} von ${Math.round(o.totals.target / 60)} h` }, { l: 'zu bestätigen', v: pend }],
      alerts: [...(pend ? [{ level: 'a', text: `${pend} gemeldete Arbeitsstunden warten auf Bestätigung.` }] : []), ...aufg.overdueAlert()] };
  };
  /* Suche (Strg/⌘ K): Dienstpläne nach Titel oder Ort, Sprung in die Detailansicht */
  ctx.hooks.search = s => {
    const w = s.where('title', 'place');
    const rows = db.prepare(`SELECT id, title, from_date, to_date, place, published FROM aw_plan WHERE ${w.sql}`).all(...w.args);
    return [{ group: 'Dienstpläne', art: 'dienstplan', page: 'aw-plaene', detail: true, hits: s.pick(rows, r => [r.title, r.place]).map(r => ({ id: r.id, label: r.title, person: false, score: r._score,
      sub: [r.from_date === r.to_date ? deD(r.from_date) : `${deD(r.from_date)} – ${deD(r.to_date)}`, r.place, r.published ? '' : 'Entwurf'] })) }];
  };
  const CONFIG_KEYS = ['default_minutes', 'min_age', 'max_age', 'rate_cents', 'pool_family', 'exempt_passive', 'year_mode', 'prorate', 'tablet_auto', 'hours', 'app_show', 'app_report', 'remind_date', 'remind_events', 'round', 'text', 'start_year', 'notify', 'contact', 'ical_url', 'task_keep_months'];
  ctx.hooks.exportConfig = () => ({ settings: Object.fromEntries(CONFIG_KEYS.map(k => [k, S(k)])) });
  // nur bekannte Schlüssel übernehmen – eine fremde Datei darf keine beliebigen Einstellungen anlegen
  ctx.hooks.importConfig = d => { let n = 0; for (const [k, v] of Object.entries((d && d.settings) || {})) if (typeof v === 'string' && CONFIG_KEYS.includes(k)) { SET(k, v.slice(0, 600)); n++; } return `${n} Einstellungen übernommen – Dienste, Termine und Stunden gehören nicht dazu`; };

  /* ---------------------------------------------------------------- Erinnerungen */
  async function daily() {
    try {
      if (!ctx.isActive()) return;
      await icalSync();
      await aufg.daily({ mailOk: ctx.mail.ready() && ctx.isModuleActive('mitglieder'), mailOf: id => hook('memberAddress', id), club: ctx.getSetting('club_name', '') });
      const c = cfg(), club = ctx.getSetting('club_name', '');
      const mailOk = ctx.mail.ready() && ctx.isModuleActive('mitglieder');
      const mailOf = id => hook('memberAddress', id);   // { email, … } aus der Mitgliederverwaltung
      if (c.remind_events) {
        const tm = addDays(today(), 1);
        for (const s of db.prepare('SELECT e.*, s.id AS signup_id, s.member_id FROM aw_signup s JOIN aw_event e ON e.id = s.event_id WHERE e.date = ? AND e.cancelled = 0 AND e.permanent = 0 AND e.kind <> \'termin\' AND s.answer = \'ja\' AND s.reminded = 0').all(tm)) {
          db.prepare('UPDATE aw_signup SET reminded = 1 WHERE id = ?').run(s.signup_id);   // (bis 3.18 stand hier die Termin-Nummer – die Erinnerung ging stündlich erneut raus)
          // Push (ohne Mitgliederverwaltung und ohne Postfach möglich), E-Mail zusätzlich
          ctx.push.send([s.member_id], 'erinnerung', { title: `Morgen: ${s.title}`, body: `${KIND[s.kind] || 'Dienst'} am ${WDL[isoDow(s.date)]}${s.start ? ' ab ' + s.start + ' Uhr' : ''}${s.place ? ' · ' + s.place : ''}`, url: './#arbeitseinsatz', tag: `aw-${s.id}` }).catch(() => {});
          const m = mailOk ? await mailOf(s.member_id) : null;
          if (!m || !m.email) continue;
          await ctx.mail.send(MAILS.erinnerung(m.email, s, s.plan_id ? (db.prepare('SELECT title FROM aw_plan WHERE id = ?').get(s.plan_id) || {}).title || '' : '', club)).catch(() => {});
        }
      }
      // Termine: Erinnerung am Vortag an alle, die zugesagt haben, und eine Bitte um Antwort an alle ohne Antwort, wenn die Frist (sonst der Termin) morgen oder heute ist
      {
        const tm = addDays(today(), 1);
        const ic = inv.cache();
        for (const s of db.prepare("SELECT e.*, s.id AS signup_id, s.member_id, s.persons FROM aw_signup s JOIN aw_event e ON e.id = s.event_id WHERE e.kind = 'termin' AND e.date = ? AND e.cancelled = 0 AND s.answer = 'ja' AND s.reminded = 0").all(tm)) {
          db.prepare('UPDATE aw_signup SET reminded = 1 WHERE id = ?').run(s.signup_id);
          if (!inv.canSee(s, s.member_id, ic)) continue;   // nicht mehr eingeladen
          ctx.push.send([s.member_id], 'termin', { title: `Morgen: ${s.title}`, body: `${WDL[isoDow(s.date)]}${s.start ? ' ab ' + s.start + ' Uhr' : ''}${s.place ? ' · ' + s.place : ''}${s.persons > 1 ? ` · ${s.persons} Personen` : ''}`, url: './#arbeitseinsatz', tag: `aw-t-${s.id}` }).catch(() => {});
        }
        if (S('nachlade_tag') !== today()) { SET('nachlade_tag', today()); await inv.nachladen(today()); }   // einmal täglich: Neue bei Terminen mit Haken einladen
        for (const e of db.prepare("SELECT * FROM aw_event WHERE kind = 'termin' AND cancelled = 0 AND asked = 0 AND COALESCE(deadline, date) BETWEEN ? AND ?").all(today(), tm)) {
          db.prepare('UPDATE aw_event SET asked = 1 WHERE id = ?').run(e.id);
          if (isOpen(e)) await inv.remind(e, null).catch(x => console.error('Termin: Erinnerung', e.id, x.message));   // läuft gerade eine Erinnerung von Hand, ersetzt sie die automatische (keine zweite am selben Tag)
        }
      }
      if (mailOk && c.hours && c.remind_date && today().slice(5) === c.remind_date && S('reminded_year') !== today().slice(0, 4)) {
        SET('reminded_year', today().slice(0, 4));
        const o = await overview(yearOf(today()));
        for (const f of o.families.filter(x => x.target > x.done)) {
          const m = await mailOf(f.head); if (!m || !m.email) continue;
          await ctx.mail.send(MAILS.stunden(m.email, f, o, c, club)).catch(() => {});
          await new Promise(r => setTimeout(r, 200));
        }
      }
    } catch (e) { console.error('Arbeitseinsatz (täglich):', e.message); }
  }
  setTimeout(daily, process.env.CW_TEST_FAST ? 1500 : 20000).unref();
  setInterval(daily, process.env.CW_TEST_FAST ? 1500 : 60 * 60000).unref();
}

module.exports = { activate };

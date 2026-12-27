'use strict';
/* =====================================================================================================
   Modul „Plätze“
   Plätze (Tennis, Padel …) und Geräte (Ballmaschine, Leihschläger …) buchen – in der Mitglieder-App (auch von unterwegs,
   siehe Anleitung „Externer Zugang“) und am Tablet im Vereinsheim.
   Regeln: Öffnungszeiten und Zeitraster je Platz, Höchstdauer, Vorlauf in Tagen, Kontingent offener Buchungen je Mitglied
   (Mitspieler zählen mit), Gäste mit Gastgebühr (offener Posten in der Mitgliederverwaltung), Warteliste.
   Verwaltung: Belegungsplan, Buchen für Mitglieder, Serienbuchungen (Training, Mannschaften) und Sperren (Wartung, Turnier).
   ===================================================================================================== */
const { pad, today, nowTs, isDate, addDays, deD, euro } = require('../../src/util');   // gemeinsame Helfer des Kerns (auch als ctx.util)
const konfigio = require('../../src/konfigio');   // gemeinsame Regeln für Funktionsexport/-import
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
const isTime = s => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(s || '')) || s === '24:00';
const tm = s => (isTime(s) ? +s.slice(0, 2) * 60 + +s.slice(3, 5) : null);
const hhmm = m => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const isoDow = s => { const d = new Date(s + 'T12:00:00Z').getUTCDay(); return d === 0 ? 7 : d; };   // 1 = Montag … 7 = Sonntag
const WD = ['', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const txt = (v, max = 120) => String(v == null ? '' : v).replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const J = (v, d) => { try { const x = JSON.parse(v); return x == null ? d : x; } catch (e) { return d; } };
const TYPE = { buchung: 'Buchung', serie: 'Serie', sperre: 'Sperre' };

function tables(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS bk_resource (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL DEFAULT 'platz', name TEXT NOT NULL, area TEXT, note TEXT,
  days TEXT NOT NULL DEFAULT '1234567', open_from TEXT NOT NULL DEFAULT '08:00', open_to TEXT NOT NULL DEFAULT '22:00',
  slot_min INTEGER NOT NULL DEFAULT 60, max_min INTEGER NOT NULL DEFAULT 120, quantity INTEGER NOT NULL DEFAULT 1, guest_fee_cents INTEGER,
  active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 100, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS bk_booking (
  id INTEGER PRIMARY KEY, resource_id INTEGER NOT NULL REFERENCES bk_resource(id), date TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'buchung',                 -- buchung | serie | sperre
  member_id INTEGER REFERENCES members(id), partners TEXT NOT NULL DEFAULT '[]', guests TEXT NOT NULL DEFAULT '[]',
  fee_cents INTEGER NOT NULL DEFAULT 0, charge_id INTEGER, series_id INTEGER, title TEXT, note TEXT,
  status TEXT NOT NULL DEFAULT 'aktiv',                 -- aktiv | storniert
  source TEXT NOT NULL DEFAULT 'app',                   -- app | tablet | verwaltung
  created_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')), cancelled_at TEXT, cancelled_by TEXT, cancel_reason TEXT
);
CREATE INDEX IF NOT EXISTS ix_bk_day ON bk_booking(date, resource_id, status);
CREATE TABLE IF NOT EXISTS bk_series (
  id INTEGER PRIMARY KEY, type TEXT NOT NULL, title TEXT NOT NULL, resources TEXT NOT NULL, weekdays TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL,
  from_date TEXT NOT NULL, to_date TEXT NOT NULL, member_id INTEGER, note TEXT, active INTEGER NOT NULL DEFAULT 1, created_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS bk_label (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL DEFAULT '#2f6fd6', sort INTEGER NOT NULL DEFAULT 100, active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS bk_rights (
  member_id INTEGER NOT NULL PRIMARY KEY REFERENCES members(id), series INTEGER NOT NULL DEFAULT 0, labels TEXT NOT NULL DEFAULT '[]', note TEXT, updated_by TEXT, updated_at TEXT
);
/* von Hand gebuchte Gebühren (Vorstand): bei Mitgliedern Forderung in der Mitgliederverwaltung (charge_id), sonst aufs Verkaufskonto (sale_id) */
CREATE TABLE IF NOT EXISTS bk_fee (
  id INTEGER PRIMARY KEY, member_id INTEGER NOT NULL, name TEXT NOT NULL, date TEXT NOT NULL, text TEXT NOT NULL, cents INTEGER NOT NULL,
  charge_id INTEGER, sale_id INTEGER, cancelled_at TEXT, created_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS bk_wait (
  id INTEGER PRIMARY KEY, resource_id INTEGER NOT NULL, date TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, member_id INTEGER NOT NULL,
  notified_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')), UNIQUE(resource_id, date, start, member_id)
);`);
}

function activate(ctx) {
  const db = ctx.db;
  tables(db);
  const { need, bad, int, rateLimit, rateLimitKey } = ctx;
  const S = ctx.setting, SET = ctx.setSetting2;
  const ALL = ['buchung', 'buchung_buchen', 'buchung_stornieren', 'buchung_serien', 'buchung_einstellungen', 'buchung_gaeste'];
  const P = need(...ALL);                                   // Belegung ansehen (jedes Recht des Moduls)
  const PS = need('buchung_serien'), PE = need('buchung_einstellungen'), PB = need('buchung_buchen');
  const may = (req, p) => req.user.perms.includes(p);
  { const add = ctx.addColumns;
    add('bk_rights', {
      for_others: 'INTEGER NOT NULL DEFAULT 0',   // darf in der App für andere Mitglieder buchen
      all_labels: 'INTEGER NOT NULL DEFAULT 0',   // darf mit allen aktiven Buchungsarten buchen
      depts: "TEXT NOT NULL DEFAULT '[]'" });     // Trainer („Kein Mitglied“): Abteilungen, deren Plätze er buchen darf
    add('bk_resource', {
      department_id: 'INTEGER',
      outsiders: "TEXT NOT NULL DEFAULT 'gebuehr'",   // gebuehr | gesperrt
      outsider_fee_cents: 'INTEGER NOT NULL DEFAULT 500',
      deleted: 'INTEGER NOT NULL DEFAULT 0',   // gelöscht, aber vergangene Buchungen bleiben im Protokoll
      // 3.17: Mitspieler-Pflicht je Platz, Allein-Training (z. B. „Ballwand“), Geräte als Mitspieler (z. B. Ballmaschine)
      partner_required: 'INTEGER NOT NULL DEFAULT 0',
      solo_label: 'TEXT',                              // NULL = kein Allein-Training
      as_partner: 'INTEGER NOT NULL DEFAULT 0' });     // Gerät: „als Mitspieler buchbar“ (auf allen Plätzen)
    add('bk_booking', {
      booked_by_id: 'INTEGER',                         // gebucht von (Mitglied, das für ein anderes gebucht hat)
      label_id: 'INTEGER',
      partner_device_id: 'INTEGER',                    // verknüpfte Gerätebuchung (id in bk_booking)
      solo: 'INTEGER NOT NULL DEFAULT 0',
      platzfee_cents: 'INTEGER',                       // davon Platzgebühr (NULL = Buchung von früher, dann aus der Gastgebühr geschätzt)
      ext_key: 'TEXT' });                              // 3.20: Spielplan-Import (Schlüssel je Spiel)
    add('bk_series', { label_id: 'INTEGER', rule: 'TEXT' });   // 3.20: Wiederholungsregel je Serie (täglich, wöchentlich, alle n Wochen, monatlich)
    add('bk_label', {
      use_mode: "TEXT NOT NULL DEFAULT 'verwaltung'",   // verwaltung | alle | auswahl
      use_functions: "TEXT NOT NULL DEFAULT '[]'",      // Ämter aus der Mitgliederverwaltung
      use_members: "TEXT NOT NULL DEFAULT '[]'",
      free_rules: 'INTEGER NOT NULL DEFAULT 0' });      // Vereinstermin: ohne Höchstdauer, Kontingent, Vorlauf, Gebühren
    db.exec('CREATE INDEX IF NOT EXISTS ix_bk_booking_ext ON bk_booking(ext_key)');
    // verknüpfte Gerätebuchungen: „… NOT IN (SELECT partner_device_id …)“ las sonst bei jeder Platzansicht alle Buchungen aller Jahre (planung/n-plus-1.md)
    db.exec('CREATE INDEX IF NOT EXISTS ix_bk_device ON bk_booking(partner_device_id) WHERE partner_device_id IS NOT NULL');
    // Gebühren: Monatsliste nur aus den (wenigen) Buchungen mit Gebühr statt aus allen
    db.exec('CREATE INDEX IF NOT EXISTS ix_bk_fee ON bk_booking(date) WHERE fee_cents > 0'); }
  const admin = ctx.admin, T = ctx.tablet, M = ctx.member;
  let ms = null;   // Mitspielersuche (unten eingebunden)
  const uname = ctx.userName;
  const ar = fn => ctx.asyncRoute(fn);
  const mv = () => ctx.isModuleActive('mitglieder');
  const hook = async (name, ...a) => { const r = await ctx.callHooks(name, ...a); const x = r.find(y => y.id === 'mitglieder'); return x ? x.result : null; };
  /* Gebühr (Forderung in den Mitgliedern) schon eingezogen oder bezahlt? Dann lässt sie sich hier nicht mehr zurücknehmen –
     die Mitgliederverwaltung lehnt das ab (Geld darf nicht still verschwinden). Vorher prüfen statt hinterher „storniert“ anzeigen. */
  const chargeLocked = id => { if (!id || !mv()) return false; const r = ctx.callHooksSync('chargeStatus', [id]).find(y => y.id === 'mitglieder'); const st = r && r.result && r.result[id]; return Boolean(st && (st.teil || ['eingezogen', 'bezahlt'].includes(st.status))); };
  const LOCKED = 'Die Gebühr dieser Buchung ist schon eingezogen oder bezahlt – die Buchung lässt sich deshalb nicht mehr ändern. Stornieren geht; die Gebühr klärt dann der Vorstand in den Mitgliedern.';
  /** Gebühr zurücknehmen → true, wenn die Mitgliederverwaltung sie storniert hat (oder es keine gibt) */
  const dropCharge = async (id, reason, by) => !id || (await ctx.callHooks('cancelCharge', id, reason, by)).some(y => y.id === 'mitglieder' && y.result);
  const mvSync = (name, ...a) => { const x = ctx.callHooksSync(name, ...a).find(y => y.id === 'mitglieder'); return x ? x.result : null; };   // null ohne Mitgliederverwaltung

  const DEF = { advance_days: '7', max_open_platz: '2', max_open_artikel: '2', count_partners: '1', max_partners: '3', max_guests: '3', guest_fee_cents: '500',
    cancel_before_min: '0', show_names: '1', show_now: '1', rules: '', tablet_booking: '1', notify_partners: '1', waitlist: '1', max_waits: '3',
    allowed_status: 'aktiv,ehren', blocked_fees: '', code_lead_min: '15' };
  const cfg = () => {
    const n = k => { const v = parseInt(S(k, DEF[k]), 10); return Number.isFinite(v) ? v : parseInt(DEF[k], 10); };
    return { advance_days: n('advance_days'), max_open_platz: n('max_open_platz'), max_open_artikel: n('max_open_artikel'), count_partners: S('count_partners', '1') === '1',
      max_partners: n('max_partners'), max_guests: n('max_guests'), guest_fee_cents: n('guest_fee_cents'), cancel_before_min: n('cancel_before_min'),
      show_names: S('show_names', '1') === '1', show_now: S('show_now', '1') === '1', rules: S('rules', ''), tablet_booking: S('tablet_booking', '1') === '1', notify_partners: S('notify_partners', '1') === '1',
      waitlist: S('waitlist', '1') === '1', max_waits: n('max_waits'), code_lead_min: Math.max(0, Math.min(60, n('code_lead_min'))),
      allowed_status: S('allowed_status', DEF.allowed_status).split(',').filter(Boolean), blocked_fees: S('blocked_fees', '').split(',').map(Number).filter(Boolean) };
  };
  // Buchungsarten (Kennzeichnung von Vereinsbuchungen, z. B. Training, Medenspiel) – Vorlagen beim ersten Start
  if (S('labels_seeded') !== '1') {
    if (!db.prepare('SELECT 1 FROM bk_label').get()) { const ins = db.prepare('INSERT INTO bk_label(name, color, sort) VALUES (?,?,?)');
      [['Training', '#2f6fd6'], ['Medenspiel', '#e07b16'], ['Turnier', '#8a4fd6'], ['Kurs', '#1f9a6b'], ['Platzpflege', '#7a7f87']].forEach(([n, c], i) => ins.run(n, c, (i + 1) * 10)); }
    SET('labels_seeded', '1');
  }
  const labels = (all = false) => db.prepare(`SELECT * FROM bk_label ${all ? '' : 'WHERE active = 1'} ORDER BY sort, name COLLATE NOCASE`).all();
  const labelOf = id => (id ? db.prepare('SELECT id, name, color FROM bk_label WHERE id = ?').get(id) : null);
  const labelRow = id => (id ? db.prepare('SELECT * FROM bk_label WHERE id = ?').get(int(id)) : null);
  /** aktuelle Ämter eines Mitglieds (Mitgliederverwaltung → Ehrungen & Ämter), klein geschrieben */
  const functionsOf = mid => (mvSync('functionsOf', mid) || []).map(x => x.toLowerCase());
  const functionNames = () => mvSync('functionNames') || [];
  /** Sonderrechte einzelner Mitglieder in der App (Serien anlegen, bestimmte Buchungsarten) */
  const rightsOf = mid => { const r = mid ? db.prepare('SELECT * FROM bk_rights WHERE member_id = ?').get(mid) : null; return { series: Boolean(r && r.series), forOthers: Boolean(r && r.for_others), allLabels: Boolean(r && r.all_labels), labels: r ? J(r.labels, []).map(Number) : [] }; };
  /** darf dieses Mitglied (App, Tablet) mit der Buchungsart buchen? */
  const labelForMember = (l, mid) => {
    if (!l || !l.active || !mid) return false;
    const rt = rightsOf(mid);
    if (l.use_mode === 'alle' || rt.allLabels || rt.labels.includes(l.id)) return true;
    if (l.use_mode !== 'auswahl') return false;
    if (J(l.use_members, []).map(Number).includes(mid)) return true;
    const f = J(l.use_functions, []).map(x => String(x).trim().toLowerCase()); if (!f.length) return false;
    return functionsOf(mid).some(x => f.includes(x));
  };
  /** in der Verwaltung: „Plätze, Buchungsarten & Einstellungen“ darf alle; sonst wie das verknüpfte Mitglied (bei „nur bestimmte“) */
  const labelForUser = (req, l) => {
    if (!l || !l.active) return false;
    if (req.user.perms.includes('buchung_einstellungen') || l.use_mode !== 'auswahl') return true;
    return Boolean(req.user.member_id) && labelForMember(l, req.user.member_id);
  };
  // Beim ersten Start zwei Beispielplätze, damit man sieht, wie es aussieht (frei änderbar)
  if (S('seeded') !== '1') {
    if (!db.prepare('SELECT 1 FROM bk_resource').get()) {
      const ins = db.prepare("INSERT INTO bk_resource(kind, name, area, sort) VALUES (?,?,?,?)");
      ins.run('platz', 'Platz 1', 'Plätze', 10); ins.run('platz', 'Platz 2', 'Plätze', 20);
    }
    SET('seeded', '1');
  }

  /* ---------------------------------------------------------------- Helfer */
  const resources = (all = false) => db.prepare(`SELECT * FROM bk_resource WHERE deleted = 0 ${all ? '' : 'AND active = 1'} ORDER BY sort, kind DESC, name COLLATE NOCASE`).all();
  const resource = id => db.prepare('SELECT * FROM bk_resource WHERE id = ?').get(int(id));
  // Personen, die buchen und Mitspieler sein können: Mitglieder und „Kein Mitglied“ (Trainer – in der App nur mit Freischaltung „Buchen“)
  const memberRow = id => db.prepare("SELECT id, name, kind FROM members WHERE id = ? AND kind IN ('mitglied','nichtmitglied') AND active = 1 AND deleted = 0 AND pending = 0").get(int(id));
  const people = () => db.prepare("SELECT id, name, kind FROM members WHERE kind IN ('mitglied','nichtmitglied') AND active = 1 AND deleted = 0 AND pending = 0 ORDER BY name_key(name, kind)").all();
  const photos = ctx.require('./photos');   // Profilbilder (nur wenn das Mitglied sie für die Platzbuchung freigegeben hat)
  const { lastFirst, nameKey } = ctx.require('./db');   // Anzeige „Nachname, Vorname“
  const nameOf = id => (db.prepare('SELECT name FROM members WHERE id = ?').get(id) || {}).name || '?';
  /** Geräte, die als Mitspieler gebucht werden können (Ballmaschine …) */
  const partnerDevices = () => db.prepare("SELECT id, name FROM bk_resource WHERE deleted = 0 AND active = 1 AND kind = 'artikel' AND as_partner = 1 ORDER BY sort, name COLLATE NOCASE").all();
  /** verknüpfte Gerätebuchung einer Platzbuchung (aktiv) → { booking, name } oder null */
  const deviceOf = b => { if (!b.partner_device_id) return null; const d = db.prepare("SELECT b.*, r.name AS rname FROM bk_booking b JOIN bk_resource r ON r.id = b.resource_id WHERE b.id = ? AND b.status = 'aktiv'").get(b.partner_device_id); return d ? { booking: d, name: d.rname } : null; };
  const soloLabelOf = (b, res = resource) => (b.solo ? (res(b.resource_id) || {}).solo_label || 'allein' : null);
  /** Nachschlagen für Listen: Mitglieder, Buchungsarten, Plätze und Gerätebuchungen je einmal vorab laden (bei Bedarf),
      statt einer Abfrage je Eintrag – gleiche Ergebnisse wie nameOf, labelOf, resource und deviceOf */
  function lookups() {
    const lazy = sql => { let m = null; return () => m || (m = new Map(db.prepare(sql).all().map(x => [x.id, x]))); };
    const mem = lazy('SELECT id, name, photo, photo_use FROM members'), lab = lazy('SELECT id, name, color FROM bk_label'), res = lazy('SELECT * FROM bk_resource');
    const dev = lazy("SELECT b.id, b.resource_id, r.name AS rname FROM bk_booking b JOIN bk_resource r ON r.id = b.resource_id WHERE b.status = 'aktiv' AND b.id IN (SELECT partner_device_id FROM bk_booking WHERE partner_device_id IS NOT NULL)");
    return { member: id => mem().get(id) || null, name: id => (mem().get(id) || {}).name || '?', label: id => (id ? lab().get(id) : null), res: id => res().get(int(id)),
      dev: b => { const d = b.partner_device_id ? dev().get(b.partner_device_id) : null; return d ? { booking: d, name: d.rname } : null; } };
  }
  const single = { name: nameOf, label: labelOf, res: resource, dev: deviceOf };   // einzeln abfragen (einzelne Buchung)
  /* Platzcode für Tore mit Codetastatur (Modul Zugang): lib/platzcode.js */
  const pc = require('./lib/platzcode').activate(ctx, { J, resource, S, nameOf });
  /* Gästebuchung mit PayPal über die externe Buchungsseite (lib/gaeste.js, planung/gaestebuchung.md) */
  const gast = require('./lib/gaeste').activate(ctx, { J, txt, resource, resources: () => resources(), free, tm, hhmm, isoDow, WD, pc, S, SET, ALL, cancel: (b, by, reason) => cancel(b, by, reason) });
  /** Spielerliste zum Anzeigen im Fenster: Personen „Nachname, Vorname“ sortiert, dann Gäste; Vereinsbuchungen (kein Mitglied) unverändert */
  const playerList = (b, lk) => {
    const persons = [b.member_id, ...J(b.partners, [])].filter(Boolean).map(id => lk.name(id)).sort((x, y) => nameKey(x).localeCompare(nameKey(y), 'de')).map(n => lastFirst(n));
    const club = b.member_id ? [] : [b.title || (lk.label(b.label_id) || {}).name || 'Verein'];
    return [...club, ...persons, ...normGuests(J(b.guests, [])).map(guestLabel)];
  };
  const bview = (b, { me = null, names = true, full = false, lk = single } = {}) => {
    const partners = J(b.partners, []), guests = normGuests(J(b.guests, []));
    const mine = me != null && (b.member_id === me || partners.includes(me));
    const show = full || mine || (names && b.type === 'buchung');
    const lab = lk.label(b.label_id);
    const dev = b.type === 'buchung' ? lk.dev(b) : null;
    const out = { id: b.id, resource_id: b.resource_id, date: b.date, start: b.start, end: b.end, type: b.type, series: b.series_id ? true : undefined, label: lab ? { name: lab.name, color: lab.color } : null, title: b.type === 'buchung' && !lab ? null : (b.title || (lab && lab.name) || null), mine, own: me != null && b.member_id === me,
      who: show && b.type === 'buchung' ? [b.member_id ? lk.name(b.member_id) : (b.title || (lab && lab.name) || 'Verein'), ...partners.map(lk.name), ...guests.map(guestLabel)] : null,
      list: show && b.type === 'buchung' ? playerList(b, lk) : null,
      partner_device_name: dev ? dev.name : null, solo_label: b.type === 'buchung' ? soloLabelOf(b, lk.res) : null };   // Anzeige „Muster, Max + Ballmaschine“ bzw. „… · Ballwand“
    if (full) Object.assign(out, { booked_by: b.booked_by_id ? lk.name(b.booked_by_id) : null, member_id: b.member_id, partners, guests, fee_cents: b.fee_cents, charge_id: b.charge_id, series_id: b.series_id, note: b.note, source: b.source, status: b.status, created_by: b.created_by, created_at: b.created_at, title: b.title, partner_device_id: b.partner_device_id || null, solo: Boolean(b.solo), has_code: pc.wants(b, lk.res(b.resource_id)), guest: gast.isGuest(b) || undefined });
    return out;
  };
  const dayBookings = date => db.prepare("SELECT * FROM bk_booking WHERE date = ? AND status = 'aktiv' ORDER BY start").all(date);
  /** belegt: Sperre blockiert den Platz ganz, sonst zählt die Menge (Geräte, z. B. 4 Leihschläger) */
  function free(r, date, s, e, exceptId = 0) {
    const ov = db.prepare("SELECT type FROM bk_booking WHERE resource_id = ? AND date = ? AND status = 'aktiv' AND start < ? AND end > ? AND id != ?").all(r.id, date, hhmm(e), hhmm(s), exceptId);
    if (ov.some(x => x.type === 'sperre')) return false;
    return ov.length < Math.max(1, r.quantity || 1);
  }
  /** Zeit im Raster und in den Öffnungszeiten? → Fehlertext oder null */
  function gridError(r, date, s, e, { admin: isAdmin = false, noMax = false } = {}) {
    if (!isDate(date)) return 'Bitte ein gültiges Datum wählen.';
    if (s == null || e == null || e <= s) return 'Bitte Beginn und Dauer wählen.';
    if (isAdmin) return null;   // die Verwaltung darf auch außerhalb des Rasters (z. B. Sperre ganztags)
    if (!String(r.days || '').includes(String(isoDow(date)))) return `${r.name} ist ${WD[isoDow(date)]} nicht buchbar.`;
    const o = tm(r.open_from), c = tm(r.open_to);
    if (s < o || e > c) return `${r.name} ist von ${r.open_from} bis ${r.open_to} Uhr buchbar.`;
    if ((s - o) % r.slot_min || (e - s) % r.slot_min) return `Bitte im ${r.slot_min}-Minuten-Raster buchen.`;
    if (!noMax && e - s > r.max_min) return `Höchstens ${r.max_min >= 60 && r.max_min % 60 === 0 ? `${r.max_min / 60} Std.` : `${r.max_min} Min.`} am Stück.`;
    return null;
  }
  /** offene (noch nicht vorbei) Buchungen eines Mitglieds je Art */
  /** War die Person schon in der Buchung, die gerade geändert wird (gleiche Art)? Dann ändert die Änderung ihr Kontingent nicht – sie darf auch am Maximum ändern. */
  function wasIn(mid, kind, editId) {
    if (!editId) return false;
    const o = db.prepare('SELECT b.member_id, b.partners, r.kind FROM bk_booking b JOIN bk_resource r ON r.id = b.resource_id WHERE b.id = ?').get(editId);
    return Boolean(o && o.kind === kind && (o.member_id === mid || J(o.partners, []).includes(mid)));
  }
  function openCount(mid, kind, exceptId = 0) {
    const d = today(), n = hhmm(nowMin()), cp = cfg().count_partners;
    // Gerätebuchungen, die als Mitspieler an einer Platzbuchung hängen (Ballmaschine), zählen nicht fürs Kontingent
    // Spiele der Turniere (ext_key „tu:…“) zählen auch nicht – sie sind Vereinstermine
    return db.prepare(`SELECT b.id, b.member_id, b.partners FROM bk_booking b JOIN bk_resource r ON r.id = b.resource_id WHERE b.status = 'aktiv' AND b.type = 'buchung' AND r.kind = ? AND b.id != ?
      AND b.date >= ? AND (b.date > ? OR b.end > ?) AND (b.ext_key IS NULL OR b.ext_key NOT LIKE 'tu:%') AND b.id NOT IN (SELECT partner_device_id FROM bk_booking WHERE partner_device_id IS NOT NULL AND status = 'aktiv')`).all(kind, exceptId, d, d, n)
      .filter(b => b.member_id === mid || (cp && J(b.partners, []).includes(mid))).length;
  }
  /** gleiche Person zur gleichen Zeit schon gebucht (gleiche Art)? */
  function personBusy(mid, kind, date, s, e, exceptId = 0) {
    return db.prepare(`SELECT b.member_id, b.partners FROM bk_booking b JOIN bk_resource r ON r.id = b.resource_id WHERE b.status = 'aktiv' AND b.type = 'buchung' AND r.kind = ? AND b.date = ? AND b.start < ? AND b.end > ? AND b.id != ?
      AND b.id NOT IN (SELECT partner_device_id FROM bk_booking WHERE partner_device_id IS NOT NULL AND status = 'aktiv')`)
      .all(kind, date, hhmm(e), hhmm(s), exceptId).some(b => b.member_id === mid || J(b.partners, []).includes(mid));
  }
  /** Gäste: [{ name, partner }] – partner = Mitglied eines Partnervereins (keine Gastgebühr); alte Einträge waren nur Namen */
  const normGuests = list => (Array.isArray(list) ? list : []).map(g => (typeof g === 'string' ? { name: txt(g, 60), partner: false } : { name: txt(g && g.name, 60), partner: Boolean(g && g.partner) })).filter(g => g.name);
  /** Eckdaten einer Buchung als Zeilen [Bezeichnung, Wert] – für die Infokarte der E-Mail und die Textfassung */
  const summaryRows = b => {
    const r = resource(b.resource_id) || { name: 'Platz' };
    return [['Platz', r.name], ['Wann', `${WD[isoDow(b.date)]}, ${deD(b.date)} · ${b.start}–${b.end} Uhr`], ['Gebucht von', b.member_id ? nameOf(b.member_id) : 'Verein'],
      ['Spieler', `${playerList(b, single).join('; ')}${deviceOf(b) ? ` + ${deviceOf(b).name}` : ''}${b.solo ? ` · ${soloLabelOf(b)}` : ''}`]].filter(([, v]) => v);
  };
  /* Mail-Kontingent je buchendem Mitglied: höchstens 20 Mitspieler-Mails je Stunde. Buchen → Stornieren → Buchen ließe sich sonst
     beliebig wiederholen und würde das Vereinspostfach zum Spam-Versender an ausgesuchte Mitglieder machen. Darüber hinaus
     geht die Aktion normal weiter, nur ohne Mail. Aktionen der Verwaltung (budget = null) zählen nicht. */
  const mailBudget = ctx.require('./security').budget({ max: 20, windowMs: 3600000 });
  /** Mitspieler (und ggf. Bucher) informieren – Buchung, Änderung oder Storno. budget: Mitglieds-ID, auf deren Kontingent die Mails gehen */
  function mailPlayers(b, kind, { by = null, reason = '', toBooker = false, old = null, budget = null, selbst = false } = {}) {   // selbst: selbst zugesagt (Mitspielersuche) – Push ohne Fenster „Austragen“
    const ids = [...new Set([...(toBooker && b.member_id ? [b.member_id] : []), ...J(b.partners, [])])].filter(id => id !== by);
    if (!ids.length) return;
    const pushEv = kind === 'storno' ? 'storno' : kind === 'aenderung' ? 'aenderung' : 'einladung';
    { // Push (kurz, unabhängig von der E-Mail-Einstellung „Mitspieler informieren“)
      const r0 = resource(b.resource_id) || { name: 'Platz' };
      ctx.push.send(ids, pushEv, { title: kind === 'storno' ? `Storniert: ${r0.name} ${deD(b.date)}` : kind === 'aenderung' ? `Geändert: ${r0.name} ${deD(b.date)}` : `${nameOf(b.member_id)} hat dich eingetragen`, body: `${r0.name} am ${WD[isoDow(b.date)]} ${deD(b.date)} um ${b.start} Uhr${kind === 'storno' && reason ? ' – ' + reason : ''}`, url: `./#buchung/${pushEv === 'einladung' && !selbst ? 'a' : 'b'}${b.id}`, tag: `buchung-${pushEv}-${b.id}` }).catch(() => {});
    }
    if (!cfg().notify_partners || (budget != null && !mailBudget.take('m' + budget, ids.length))) return;   // keine Mail (abgeschaltet oder Tageslimit)
    notify(ids, ...playersParts(b, kind, { by, reason, old })).catch(() => {});
  }
  /** Inhalt der Mitspieler-Mail (Buchung, Änderung, Storno) – für Versand und Vorschau */
  function playersParts(b, kind, { by = null, reason = '', old = null } = {}) {
    const r = resource(b.resource_id) || { name: 'Platz' };
    const ro = old ? resource(old.resource_id) || r : null;
    const moved = old && (old.date !== b.date || old.start !== b.start || old.end !== b.end || old.resource_id !== b.resource_id) ? `${ro.name}, ${WD[isoDow(old.date)]} ${deD(old.date)} · ${old.start}–${old.end} Uhr` : '';
    const code = kind === 'storno' ? null : pc.mailRow(b), rows = [...summaryRows(b), ...(code ? [code] : [])];   // Platzcode fürs Tor (nie in der Storno-Mail)
    return TEXTE.players(kind, { rName: r.name, wd: WD[isoDow(b.date)], date: b.date, start: b.start, byName: by ? nameOf(by) : '', bookerName: nameOf(b.member_id), reason, moved, rows, calendar: kind === 'storno' ? null : calendarFor(b) });
  }
  /* Texte der Mails an Mitglieder – aus festen Werten, damit Versand, Vorschau und Muster (Einstellungen › E-Mails) dieselben sind.
     Jede liefert [Betreff, Zeilen, Infokarte, Mailart] für notify() */
  const TEXTE = {
    players(kind, { rName, wd, date, start, byName, bookerName, reason, moved, rows, calendar }) {
      const when = `${rName} am ${wd} ${deD(date)} um ${start} Uhr`;
      const head = kind === 'storno' ? `Storniert: ${when}` : kind === 'aenderung' ? `Geändert: ${when}` : when;
      const intro = kind === 'storno' ? `${byName || 'Der Verein'} hat diese Buchung storniert${reason ? ` (Grund: ${reason})` : ''}:`
        : kind === 'aenderung' ? `${byName || 'Der Verein'} hat die Buchung geändert${moved ? ` (vorher: ${moved})` : ''}. So sieht sie jetzt aus:`
        : `${bookerName} hat dich als Mitspieler eingetragen:`;
      const outro = kind === 'storno' ? 'Der Platz ist damit wieder frei.' : 'Viel Spaß beim Spielen! Alle Buchungen siehst du in der Mitglieder-App unter „Plätze“.';
      return [head, [intro, '', ...rows.map(([k, v]) => `${k}: ${v}`), '', outro], null, { heading: kind === 'storno' ? 'Buchung storniert' : kind === 'aenderung' ? 'Buchung geändert' : 'Du bist als Mitspieler eingetragen', intro, title: when, rows, outro,
        calendar }, kind === 'storno' ? 'buchung.storno' : kind === 'aenderung' ? 'buchung.aenderung' : 'buchung.mitspieler'];
    },
    ausgetragen: (when, name, rows) => { const intro = `${name} hat sich aus deiner Buchung ausgetragen:`, outro = 'Die Buchung bleibt bestehen. Mitspieler kannst du in der Mitglieder-App unter „Plätze“ ändern.';
      return [`${name} spielt nicht mit: ${when}`, [intro, '', ...rows.map(([k, v]) => `${k}: ${v}`), '', outro], null, { heading: 'Mitspieler ausgetragen', intro, title: when, rows, outro }, 'buchung.ausgetragen']; },
    sperre: (rn, wd, date, start, end, grund) => [`Buchung storniert: ${rn} ${deD(date)}`, [`Deine Buchung ${rn} am ${deD(date)} um ${start} Uhr musste leider storniert werden.`, `Grund: ${grund}`], 'storno',
      { intro: 'Deine Buchung musste leider storniert werden:', title: `${rn} · ${wd} ${deD(date)}`, rows: [['Platz', rn], ['Wann', `${wd}, ${deD(date)} · ${start}–${end} Uhr`], ['Grund', grund]], outro: '' }, 'buchung.sperre'],
    platzcode: (when, rows, calendar) => { const intro = 'Du hast am Tablet gebucht. Mit diesem Code öffnest du das Tor:';
      return [`Platzcode: ${when}`, [intro, '', ...rows.map(([k, v]) => `${k}: ${v}`), '', 'Gib den Code an deine Gäste weiter. Den Code siehst du auch in der Mitglieder-App unter „Plätze“.'], null,
        { heading: 'Dein Platzcode', intro, title: when, rows, outro: 'Gib den Code an deine Gäste weiter. Den Code siehst du auch in der Mitglieder-App unter „Plätze“.', calendar }, 'buchung.platzcode']; },
    fuerdich: (when, byName, rows, calendar) => { const intro = `${byName} hat für dich gebucht:`;
      return [`Für dich gebucht: ${when}`, [intro, '', ...rows.map(([k, v]) => `${k}: ${v}`), '', `Ändern oder stornieren kann die Buchung auch ${byName.split(' ')[0]}.`], 'einladung',
        { heading: 'Für dich gebucht', intro, title: when, rows, outro: 'Viel Spaß beim Spielen!', calendar }, 'buchung.fuerdich']; },
    warteliste: (rName, wd, date, start, end) => [`Frei geworden: ${rName} ${deD(date)}`, [`Du stehst auf der Warteliste – ${rName} am ${wd} ${deD(date)} um ${start} Uhr ist jetzt frei.`, '', 'Schnell sein lohnt sich: Gebucht ist erst, wenn du in der Mitglieder-App unter „Plätze“ zugreifst.'], 'warteliste',
      { intro: 'Du stehst auf der Warteliste – dieser Termin ist jetzt frei:', title: `${rName} · ${wd} ${deD(date)}`, rows: [['Platz', rName], ['Wann', `${wd}, ${deD(date)} · ${start}–${end} Uhr`]], outro: 'Schnell sein lohnt sich: Gebucht ist erst, wenn du in der Mitglieder-App buchst.' }, 'buchung.warteliste'],
  };
  /** „Deine Buchung musste leider storniert werden“ (Platzsperre, Mannschaftsspiel …) an die Buchende/den Buchenden */
  function notifyLockCancel(b, grund) {
    const rn = (resource(b.resource_id) || { name: 'Platz' }).name, wd = WD[isoDow(b.date)];
    notify([b.member_id], ...TEXTE.sperre(rn, wd, b.date, b.start, b.end, grund)).catch(() => {});
  }
  /** Buchung am Tablet: der Buchende hat den Platzcode nur auf dem Bildschirm gesehen – kurze Mail mit Code (nur an ihn, ohne Push) */
  function mailTabletCode(id) {
    const b = db.prepare('SELECT * FROM bk_booking WHERE id = ?').get(id), code = b && pc.mailRow(b); if (!code) return;
    const r = resource(b.resource_id) || { name: 'Platz' }, when = `${r.name} am ${WD[isoDow(b.date)]} ${deD(b.date)} um ${b.start} Uhr`, rows = [...summaryRows(b), code];
    notify([b.member_id], ...TEXTE.platzcode(when, rows, calendarFor(b))).catch(() => {});
  }
  /** „Max hat für dich gebucht“ – an das Mitglied, für das gebucht wurde (Push und E-Mail, auch ohne Handy) */
  function mailBookedFor(b, by) {
    const r = resource(b.resource_id) || { name: 'Platz' };
    const when = `${r.name} am ${WD[isoDow(b.date)]} ${deD(b.date)} um ${b.start} Uhr`;
    const code = pc.mailRow(b), rows = [...summaryRows(b), ...(code ? [code] : [])];
    notify([b.member_id], ...TEXTE.fuerdich(when, nameOf(by), rows, calendarFor(b))).catch(() => {});
  }
  const guestLabel = g => `${g.name} (${g.partner ? 'Gast, Partnerverein' : 'Gast'})`;
  const feeOf = (r, c = null) => (r.guest_fee_cents != null ? r.guest_fee_cents : (c || cfg()).guest_fee_cents);   // c: Einstellungen, wenn schon geladen

  /* ---------- Wer darf buchen? (Mitgliedsstatus, Beitragsart, Abteilung – aus der Mitgliederverwaltung) ---------- */
  const STATUS = { aktiv: 'aktiv', passiv: 'passiv', ehren: 'Ehrenmitglied', ruhend: 'ruhend', ausgetreten: 'ausgetreten' };
  const infoCache = new Map();
  async function info(id) {
    const c = infoCache.get(id); if (c && c.at > Date.now() - 30000) return c.v;
    const v = mv() ? await hook('memberInfo', id).catch(() => null) : null;
    infoCache.set(id, { at: Date.now(), v }); return v;
  }
  /** wie info, aber für viele Mitglieder auf einmal: was nicht mehr im Zwischenspeicher liegt, mit einer Sammelabfrage (memberInfos) nachladen */
  async function infos(ids) {
    const now = Date.now(), miss = ids.filter(id => { const c = infoCache.get(id); return !(c && c.at > now - 30000); });
    if (miss.length) {
      const m = mv() ? await hook('memberInfos', miss).catch(() => null) : null;
      for (const id of miss) infoCache.set(id, { at: now, v: m ? m.get(id) || null : null });
    }
    return new Map(ids.map(id => [id, infoCache.get(id).v]));
  }
  /** Trainer = Konto „Kein Mitglied“: keine Gebühren, kein Kontingent, Abteilungsplätze nur mit eingetragener Abteilung (Sonderrechte) */
  const isTrainer = id => (db.prepare('SELECT kind FROM members WHERE id = ?').get(int(id)) || {}).kind === 'nichtmitglied';
  const trainerDepts = id => J((db.prepare('SELECT depts FROM bk_rights WHERE member_id = ?').get(int(id)) || {}).depts, []).map(Number);
  /** → null (darf) oder Grund */
  async function notAllowed(id) {
    if (!mv() || isTrainer(id)) return null;   // Mitgliedsstatus und Beitragsart gibt es nur für Mitglieder
    return whyNot(await info(id), cfg());
  }
  /** Grund aus den Mitgliedsdaten i (memberInfo) und den Einstellungen c – oder null */
  function whyNot(i, c) {
    if (!i) return null;
    const st = i.status || 'aktiv';   // ohne erfasste Mitgliedsdaten gilt „aktiv“
    if (!c.allowed_status.includes(st)) return `Mit der Mitgliedschaft „${STATUS[st] || st}“ kann nicht gebucht werden.`;
    if (i.fee && c.blocked_fees.includes(i.fee.id)) return `Mit der Beitragsart „${i.fee.name}“ kann nicht gebucht werden.`;
    return null;
  }
  const deptName = id => ((mvSync('departments') || []).find(d => d.id === id) || {}).name || 'Abteilung';
  const departments = () => (mvSync('departments') || []).filter(d => d.active).map(d => ({ id: d.id, name: d.name }));
  const feeList = () => mvSync('fees') || [];
  async function eligiblePeople(exceptId) {   // Einstellungen und Modulprüfung einmal, nicht je Mitglied
    const list = people().filter(p => p.id !== exceptId);
    if (!mv()) return list;
    const c = cfg(), out = [], all = await infos(list.map(p => p.id));
    for (const p of list) if (!whyNot(all.get(p.id), c)) out.push(p);
    return out;
  }

  /** Wer von ids (ohne Trainer) nicht zur Abteilung des Platzes gehört – diese zahlen Platzgebühr oder dürfen nicht */
  async function nichtInAbteilung(r, ids) {
    const out = [];
    if (r.department_id && mv()) for (const p of ids) { if (isTrainer(p)) continue; const i = await info(p); if (!i || !(i.departments || []).includes(r.department_id)) out.push(p); }
    return out;
  }
  /** Platzgebühr je fremder Person, die auf diesem Platz bei Buchungen von mid anfällt → { cents, dept } oder null (kein Abteilungsplatz, vorbehalten, Trainer, Vereinstermin) */
  function platzgebuehrJe(r, mid, labelId) {
    if (!r || !r.department_id || !mv() || r.outsiders === 'gesperrt' || !(r.outsider_fee_cents > 0) || !mid || isTrainer(mid)) return null;
    const l = labelId ? labelRow(labelId) : null;
    return l && l.free_rules ? null : { cents: r.outsider_fee_cents, dept: deptName(r.department_id) };
  }
  /** Was wäre an Platzgebühr angefallen? Für den Hinweis dort, wo keine berechnet wird (Verwaltung beim Neuanlegen, App-Serien) → { cents, count, each } */
  async function platzgebuehrSonst(r, mid, partners, labelId) {
    const g = platzgebuehrJe(r, mid, labelId), n = g ? (await nichtInAbteilung(r, [mid, ...partners])).length : 0;
    return { cents: n * (g ? g.cents : 0), count: n, each: g ? g.cents : 0 };
  }
  /** Platz einer Abteilung für mid und Mitspieler: wirft, wenn er vorbehalten ist → wer Platzgebühr zahlt. club = Vereinstermin (ausgenommen) */
  async function abteilungsfremde(r, mid, partners, club) {
    if (club || !r.department_id || !mv()) return [];
    // Trainer: nur mit der Abteilung des Platzes – sonst gar nicht (auch nicht gegen Gebühr)
    for (const p of [mid, ...partners]) if (isTrainer(p) && !trainerDepts(p).includes(r.department_id)) throw new Error(`${r.name} gehört zur Abteilung ${deptName(r.department_id)} – ${p === mid ? 'als Trainer kannst du hier nur buchen' : `${nameOf(p)} kann hier als Trainer nur mitspielen`}, wenn die Abteilung bei den Sonderrechten eingetragen ist.`);
    const out = await nichtInAbteilung(r, [mid, ...partners]);
    if (out.length && r.outsiders === 'gesperrt') throw new Error(`${r.name} ist der Abteilung ${deptName(r.department_id)} vorbehalten${out.includes(mid) ? '' : ` – ${out.map(nameOf).join(', ')} ${out.length > 1 ? 'sind' : 'ist'} nicht dabei`}.`);
    return out;
  }

  /**
   * Prüft eine Buchung (alle Regeln) und berechnet die Gebühren → { r, date, s, e, partners, guests, fee, lines }
   * dry: für die Preisvorschau (ohne Platzordnung)
   */
  async function check(mid, b, { dry = false, exceptId = 0 } = {}) {
    const c = cfg();
    const r = resource(b.resource_id);
    if (!r || !r.active) throw new Error('Diesen Platz gibt es nicht (mehr).');
    const why = await notAllowed(mid); if (why) throw new Error(why);
    const label = b.label_id ? labelRow(b.label_id) : null;
    if (b.label_id && !labelForMember(label, mid)) throw new Error('Diese Buchungsart darfst du nicht verwenden.');
    const club = Boolean(label && label.free_rules);   // Vereinstermin (z. B. Medenspiel): ohne Höchstdauer, Kontingent, Vorlauf und Gebühren
    const date = String(b.date || ''), s = tm(b.start), e = s == null ? null : s + int(b.minutes);
    const ge = gridError(r, date, s, e, { noMax: club }); if (ge) throw new Error(ge);
    const d0 = today();
    if (date < d0 || (date === d0 && e <= nowMin() + 5)) throw new Error('Diese Zeit ist schon vorbei.');
    if (date > addDays(d0, club ? 365 : c.advance_days)) throw new Error(`Gebucht werden kann höchstens ${c.advance_days} Tage im Voraus.`);
    if (!dry && c.rules && !b.accept) throw new Error('Bitte die Platzordnung bestätigen.');
    const partners = [...new Set((Array.isArray(b.partners) ? b.partners : []).map(Number).filter(x => Number.isInteger(x) && x !== mid))].slice(0, 10);
    if (partners.length > (club ? 10 : c.max_partners)) throw new Error(`Höchstens ${club ? 10 : c.max_partners} Mitspieler.`);
    const guests = normGuests(b.guests);
    if (guests.length > (club ? 10 : c.max_guests)) throw new Error(`Höchstens ${club ? 10 : c.max_guests} Gäste.`);
    if (!dry && guests.some(g => g.name.length < 3)) throw new Error('Bitte für jeden Gast den Namen eintragen.');
    for (const p of partners) {
      if (!memberRow(p)) throw new Error('Ein Mitspieler wurde nicht gefunden.');
      // ohne Namen und Grund: Mitgliedsstatus und Beitragsart anderer gehen niemanden etwas an (sonst ließen sie sich über die Preisvorschau abfragen)
      if (await notAllowed(p)) throw new Error('Ein Mitspieler kann gerade nicht mitspielen.');
    }
    // Mitspieler-Pflicht, Gerät als Mitspieler (Ballmaschine), Allein-Training (Ballwand) – nur auf Plätzen; Vereinstermine sind ausgenommen
    let device = null, solo = false;
    if (r.kind === 'platz') {
      if (b.partner_device) {
        device = resource(b.partner_device);
        if (!device || device.deleted || !device.active || device.kind !== 'artikel' || !device.as_partner) throw new Error('Dieses Gerät kann nicht als Mitspieler gebucht werden.');
        if (!String(device.days || '').includes(String(isoDow(date))) || s < tm(device.open_from) || e > tm(device.open_to)) throw new Error(`${device.name} ist zu dieser Zeit nicht buchbar (${WD[isoDow(date)]} ${device.open_from}–${device.open_to} Uhr).`);
        const devOld = exceptId ? (db.prepare('SELECT partner_device_id FROM bk_booking WHERE id = ?').get(exceptId) || {}).partner_device_id : null;
        if (!free(device, date, s, e, devOld || 0)) throw new Error(`${device.name} ist um ${hhmm(s)} belegt.`);
      }
      if (b.solo) { if (!r.solo_label) throw new Error(`Auf ${r.name} ist Allein-Training nicht vorgesehen.`); solo = true; }
      if (r.partner_required && !club && !partners.length && !guests.length && !device && !solo) {
        const opts = ['Mitglied', 'Gast', ...partnerDevices().map(x => x.name), ...(r.solo_label ? [r.solo_label] : [])];
        throw new Error(`Auf diesem Platz ist ein Mitspieler Pflicht – ${opts.slice(0, -1).join(', ')} oder ${opts[opts.length - 1]}.`);
      }
    }
    // Platz einer Abteilung: Abteilungsmitglieder frei, andere zahlen Platzgebühr (oder dürfen gar nicht)
    let outsiders = await abteilungsfremde(r, mid, partners, club);
    const lines = [];
    const trainer = isTrainer(mid);   // Trainer zahlen keinerlei Gebühren (Gast- und Platzgebühr) – der Vorstand kann unter „Gebühren“ von Hand buchen
    if (trainer && !club) outsiders = [];
    const paying = club || trainer ? 0 : guests.filter(g => !g.partner).length;
    if (club) lines.push({ text: `${label.name} – Vereinstermin ohne Gebühr`, cents: 0 });
    else if (trainer) lines.push({ text: 'Trainer – ohne Gebühr', cents: 0 });
    else if (paying && feeOf(r)) lines.push({ text: `Gastgebühr ${paying} × ${euro(feeOf(r))}`, cents: paying * feeOf(r) });
    if (!club && !trainer && guests.length > paying) lines.push({ text: guests.length - paying === 1 ? 'Gast aus Partnerverein – ohne Gebühr' : `Gäste aus Partnerverein (${guests.length - paying}) – ohne Gebühr`, cents: 0 });
    const platzfee = outsiders.length * (r.outsider_fee_cents || 0);
    if (platzfee) lines.push({ text: `Platzgebühr ${outsiders.length} × ${euro(r.outsider_fee_cents)} (nicht in der Abteilung ${deptName(r.department_id)}: ${outsiders.map(p => nameOf(p).split(' ')[0]).join(', ')})`, cents: platzfee });
    const fee = lines.reduce((x, l) => x + l.cents, 0);
    const max = r.kind === 'artikel' ? c.max_open_artikel : c.max_open_platz;
    // Meldungen zu Mitspielern nennen Namen nur, wenn die Belegung Namen zeigt (show_names) – sonst ließe sich abfragen, wer wann spielt
    for (const p of club ? [] : [mid, ...(c.count_partners ? partners : [])].filter(p => !isTrainer(p))) {   // Trainer: ohne Kontingent
      if (max && !wasIn(p, r.kind, exceptId) && openCount(p, r.kind, exceptId) >= max) throw new Error(p === mid ? `Du hast schon die höchste Zahl offener Buchungen (${max}) – erst wenn eine vorbei ist, geht die nächste.` : (c.show_names ? `${nameOf(p)} hat schon die höchste Zahl offener Buchungen (${max}).` : 'Ein Mitspieler hat schon die höchste Zahl offener Buchungen.'));
    }
    for (const p of [mid, ...partners]) if (personBusy(p, r.kind, date, s, e, exceptId)) throw new Error(p === mid ? 'Du hast zu dieser Zeit schon gebucht.' : (c.show_names ? `${nameOf(p)} hat zu dieser Zeit schon gebucht.` : 'Ein Mitspieler hat zu dieser Zeit schon gebucht.'));
    return { r, date, s, e, partners, guests, fee, platzfee, lines, label, club, title: label ? txt(b.title, 80) || null : null, device, solo };
  }

  /**
   * Buchung durch ein Mitglied (App oder Tablet) – alle Regeln.
   * b = { resource_id, date, start, minutes, partners: [ids], guests: [names], accept }
   */
  /* Änderungen derselben Buchung nacheinander: Zwischen Prüfen und Gebühr liegen await-Schritte – zwei gleichzeitige Änderungen
     (Doppeltipp, zwei Handys) nähmen sonst dieselbe alte Gebühr zweimal zurück und legten zwei neue an */
  const editing = new Set();
  async function memberBook(mid, b, source, opts = {}) {
    const editId = int(b.id) || 0;
    if (!editId) return memberBookOnce(mid, b, source, opts);
    if (editing.has(editId)) throw new Error('Diese Buchung wird gerade geändert – bitte kurz warten und neu laden.');
    editing.add(editId);
    try { return await memberBookOnce(mid, b, source, opts); } finally { editing.delete(editId); }
  }
  async function memberBookOnce(mid, b, source, { by = null, onlyPartners = false } = {}) {   // onlyPartners: Zusage der Mitspielersuche – nur ein-/ausgetragene Mitspieler bekommen Nachricht   // by = Mitglied, das für mid bucht (Sonderrecht „für andere buchen“)
    const editId = int(b.id) || 0;
    const old = editId ? db.prepare("SELECT * FROM bk_booking WHERE id = ? AND status = 'aktiv'").get(editId) : null;
    if (editId) {
      if (!old || old.member_id !== mid || old.type !== 'buchung' || (by && old.booked_by_id !== by)) throw new Error('Diese Buchung kannst du nicht ändern.');
      if (!canCancelNow(old)) throw new Error('Diese Buchung kann nicht mehr geändert werden.');
      if (chargeLocked(old.charge_id)) throw new Error(LOCKED);
    }
    const p = await check(mid, b, { exceptId: editId });
    // Zusage über die Mitspielersuche: Nur die neue Person kostet Platzgebühr. Was für die übrigen gilt, bleibt, wie es bei der Buchung war
    // (z. B. in der Verwaltung ohne Platzgebühr eingetragen) – sonst stimmte der Betrag nicht, den die Zusage nennt.
    if (onlyPartners && platzgebuehrJe(p.r, mid, b.label_id)) {
      const erlassen = (await nichtInAbteilung(p.r, [mid, ...J(old.partners, [])])).length * p.r.outsider_fee_cents - (old.platzfee_cents || 0);
      const neu = Math.max(0, p.platzfee - erlassen), z = p.lines.find(l => l.cents && l.text.startsWith('Platzgebühr'));
      if (neu !== p.platzfee) {
        p.lines = p.lines.filter(l => l !== z);
        const n = neu / p.r.outsider_fee_cents;
        if (neu) p.lines.push({ text: Number.isInteger(n) ? `Platzgebühr ${n} × ${euro(p.r.outsider_fee_cents)}` : `Platzgebühr zusammen ${euro(neu)}`, cents: neu });
        p.fee += neu - p.platzfee; p.platzfee = neu;
      }
    }
    const { r, date, s, e, partners, guests, fee, platzfee, lines, label, title, club, device, solo } = p;
    let id = editId;
    db.transaction(() => {   // Prüfen und Eintragen in einem Schritt: zwei gleichzeitige Buchungen können sich nicht überholen
      if (old && !db.prepare("SELECT 1 FROM bk_booking WHERE id = ? AND status = 'aktiv'").get(old.id)) throw new Error('Diese Buchung wurde inzwischen storniert.');   // gleichzeitig storniert
      if (!free(r, date, s, e, editId)) throw new Error('Gerade eben hat jemand anderes gebucht – bitte eine andere Zeit wählen.');
      // Kontingent und Doppelbelegung der Personen noch einmal hier (check() lief vor dem await, inzwischen kann eine zweite
      // Anfrage desselben Mitglieds – Doppeltipp in der App – auf einem anderen Platz eingetragen worden sein)
      const c = cfg(), max = r.kind === 'artikel' ? c.max_open_artikel : c.max_open_platz;
      for (const p of club ? [] : [mid, ...(c.count_partners ? partners : [])].filter(p => !isTrainer(p))) if (max && !wasIn(p, r.kind, editId) && openCount(p, r.kind, editId) >= max) throw new Error(p === mid ? `Du hast schon die höchste Zahl offener Buchungen (${max}) – erst wenn eine vorbei ist, geht die nächste.` : (c.show_names ? `${nameOf(p)} hat schon die höchste Zahl offener Buchungen (${max}).` : 'Ein Mitspieler hat schon die höchste Zahl offener Buchungen.'));
      for (const p of [mid, ...partners]) if (personBusy(p, r.kind, date, s, e, editId)) throw new Error(p === mid ? 'Du hast zu dieser Zeit schon gebucht.' : (c.show_names ? `${nameOf(p)} hat zu dieser Zeit schon gebucht.` : 'Ein Mitspieler hat zu dieser Zeit schon gebucht.'));
      // Gerät als Mitspieler: eigene Buchung auf dem Gerät im selben Zeitfenster, verknüpft über partner_device_id
      const devOld = old ? deviceOf(old) : null;
      let devId = null;
      if (device) {
        if (!free(device, date, s, e, devOld ? devOld.booking.id : 0)) throw new Error(`${device.name} ist um ${hhmm(s)} belegt.`);
        if (devOld && devOld.booking.resource_id === device.id) { db.prepare('UPDATE bk_booking SET date = ?, start = ?, end = ? WHERE id = ?').run(date, hhmm(s), hhmm(e), devOld.booking.id); devId = devOld.booking.id; }
        else devId = Number(db.prepare("INSERT INTO bk_booking(resource_id, date, start, end, type, member_id, fee_cents, source, created_by) VALUES (?,?,?,?,'buchung',?,0,?,?)").run(device.id, date, hhmm(s), hhmm(e), mid, source, nameOf(mid)).lastInsertRowid);
      }
      if (devOld && devOld.booking.id !== devId) db.prepare("UPDATE bk_booking SET status = 'storniert', cancelled_at = ?, cancelled_by = ?, cancel_reason = 'Buchung geändert' WHERE id = ?").run(nowTs(), nameOf(mid), devOld.booking.id);
      if (old) db.prepare('UPDATE bk_booking SET resource_id = ?, date = ?, start = ?, end = ?, partners = ?, guests = ?, fee_cents = ?, platzfee_cents = ?, label_id = ?, title = ?, charge_id = NULL, partner_device_id = ?, solo = ? WHERE id = ?')
        .run(r.id, date, hhmm(s), hhmm(e), JSON.stringify(partners), JSON.stringify(guests), fee, platzfee, label ? label.id : null, title, devId, solo ? 1 : 0, id);
      else id = Number(db.prepare('INSERT INTO bk_booking(resource_id, date, start, end, type, member_id, partners, guests, fee_cents, platzfee_cents, source, created_by, label_id, title, partner_device_id, solo, booked_by_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(r.id, date, hhmm(s), hhmm(e), 'buchung', mid, JSON.stringify(partners), JSON.stringify(guests), fee, platzfee, source, nameOf(by || mid), label ? label.id : null, title, devId, solo ? 1 : 0, by || null).lastInsertRowid);
    })();
    // alte Gebühr zurücknehmen, neue anlegen (Gast- und Platzgebühr: offener Posten beim buchenden Mitglied)
    if (old && old.charge_id) await dropCharge(old.charge_id, 'Buchung geändert', nameOf(mid));
    if (fee && mv()) {
      const cid = await hook('createCharge', { member_id: mid, text: `${r.name} ${deD(date)} ${hhmm(s)}: ${lines.filter(l => l.cents).map(l => l.text.replace(/ \(.*\)$/, '')).join(', ')}`, cents: fee, due_date: date, kind: 'sonstiges', ext_key: `bk-${id}${old ? '-' + Date.now() : ''}`, by: nameOf(mid) });
      if (cid) db.prepare('UPDATE bk_booking SET charge_id = ? WHERE id = ?').run(cid, id);
    }
    db.prepare('DELETE FROM bk_wait WHERE member_id = ? AND resource_id = ? AND date = ? AND start = ?').run(mid, r.id, date, hhmm(s));
    const now = db.prepare('SELECT * FROM bk_booking WHERE id = ?').get(id);
    codeAfterEdit(old, now);
    if (old) {
      if (onlyPartners) mailChange(old, now, { by: by || mid, budget: by || mid, quiet: true });
      else mailChange(old, now, { by: by || mid, toBooker: Boolean(by), budget: by || mid });
      if (old.start !== now.start || old.end !== now.end || old.date !== now.date || old.resource_id !== now.resource_id) await wakeWaitlist(old);
    } else {
      if (partners.length) mailPlayers(now, 'buchung', { budget: by || mid, by });
      if (by) mailBookedFor(now, by);
    }
    return { id, fee_cents: fee, lines, platzcode: pc.view(db.prepare('SELECT * FROM bk_booking WHERE id = ?').get(id)) };
  }
  /** Platzcode nach Buchen/Ändern: neu vergeben, wenn jemand ausgetragen wurde oder der Platz wechselt (wer raus ist, kennt den alten);
      beim reinen Verschieben bleibt er – das Zeitfenster folgt der Buchung von selbst */
  function codeAfterEdit(old, now) {
    if (!now) return;
    if (!old) { pc.ensure(now); return; }
    const gone = (a, b) => J(a, []).some(x => !J(b, []).map(y => JSON.stringify(y)).includes(JSON.stringify(x)));
    if (old.resource_id !== now.resource_id || old.member_id !== now.member_id || gone(old.partners, now.partners) || gone(old.guests, now.guests)) pc.renew(now.id);
    else if (old.date !== now.date && pc.clash(now)) pc.renew(now.id);   // auf einen Tag verschoben, an dem dieser Code schon vergeben ist
    else pc.ensure(now);
  }
  /** Änderung: neue Mitspieler bekommen die normale Buchungs-Mail, entfernte eine Storno-Mail, gebliebene (und ggf. der Bucher) eine Änderungs-Mail */
  function mailChange(old, now, { by = null, toBooker = false, budget = null, quiet = false } = {}) {   // Mail-Einstellung prüft mailPlayers (Push kommt immer)
    const a = J(old.partners, []), b = J(now.partners, []);
    const added = b.filter(x => !a.includes(x)), removed = a.filter(x => !b.includes(x)), kept = b.filter(x => a.includes(x));
    if (added.length) mailPlayers({ ...now, partners: JSON.stringify(added) }, 'buchung', { budget, selbst: quiet });
    if (removed.length) mailPlayers({ ...old, partners: JSON.stringify(removed) }, 'storno', { by, budget });
    if (quiet) return;   // nur Mitspieler ein-/ausgetragen (Mitspielersuche): keine Änderungs-Mail an alle übrigen
    const moved = old.date !== now.date || old.start !== now.start || old.end !== now.end || old.resource_id !== now.resource_id;
    if (moved || old.guests !== now.guests || added.length || removed.length) mailPlayers({ ...now, partners: JSON.stringify(kept) }, 'aenderung', { by, toBooker, old, budget });
  }

  /** E-Mail an Mitglieder (Adresse aus der Mitgliederverwaltung) */
  /** eine Mitteilung an ein Mitglied (a = Adresse aus der Mitgliederverwaltung) – Versand und Vorschau */
  function notifyMail(a, subject, lines, card, mailart) {
    const hi = `Hallo ${String(a.name || '').split(' ')[0]},`, club = ctx.getSetting('club_name', 'Verein');
    // card = { title, rows, intro, outro }: gestaltete Infokarte in der HTML-Mail (Textfassung bleibt wie bisher)
    // Kalender: Knopf „Zu deinem Kalender hinzufügen“ in der Infokarte (Link auf die .ics-Datei) – kein Anhang
    const cal = card && card.calendar;
    const mc = card ? { heading: card.heading, before: [hi, '', card.intro || ''].join('\n'), title: card.title, rows: card.rows, after: [card.outro || '', '', 'Viele Grüße', club].join('\n'),
      calendar: cal ? { url: cal.url } : null } : null;
    const calLine = cal ? ['', `Zu deinem Kalender hinzufügen: ${cal.url}`] : [];
    return { mailart: mailart || 'buchung.mitteilung', to: a.email, subject: `${subject} – ${club}`, text: [hi, '', ...lines, ...calLine, '', 'Viele Grüße', club].join('\n'), card: mc, vorschauName: a.name || '' };
  }
  async function notify(ids, subject, lines, pushEvent = null, card = null, mailart = null) {
    if (pushEvent && ctx.push) ctx.push.send(ids, pushEvent, { title: subject, body: String((lines || []).find(l => l && !/^Hallo/.test(l)) || ''), url: './#buchung', tag: `buchung-${pushEvent}` }).catch(() => {});
    if (!ctx.mail.ready() || !mv()) return 0;
    let n = 0;
    for (const id of ids) {
      const a = await hook('memberAddress', id).catch(() => null);
      if (!a || !a.email) continue;
      try { await ctx.mail.send(notifyMail(a, subject, lines, card, mailart)); n++; } catch (e) { console.error('Plätze: E-Mail nicht versendet:', e.message); }
    }
    return n;
  }

  /* ---------- Termine einer Serie: nur diesen · diesen und folgende · gesamte Serie ----------
     scope 'one' | 'following' | 'all' (all = alle kommenden, Vergangenes bleibt als Verlauf stehen) */
  const SCOPES = ['one', 'following', 'all'];
  function seriesTargets(b, scope) {
    if (!b.series_id || scope === 'one') return [b];
    return db.prepare("SELECT * FROM bk_booking WHERE series_id = ? AND status = 'aktiv' AND date >= ? ORDER BY date, start, id").all(b.series_id, scope === 'following' ? b.date : today());
  }
  async function scopeCancel(b, scope, by, reason = '') {
    const list = seriesTargets(b, scope);
    for (const x of list) await cancel(x, by, reason || (scope === 'one' ? 'Einzeltermin abgesagt' : 'Serie beendet'));
    const sx = b.series_id ? db.prepare('SELECT * FROM bk_series WHERE id = ?').get(b.series_id) : null;
    if (sx && scope !== 'one') {
      if (scope === 'all' || b.date <= sx.from_date) db.prepare('UPDATE bk_series SET active = 0, to_date = MAX(from_date, ?) WHERE id = ?').run(addDays(today(), -1), sx.id);
      else db.prepare('UPDATE bk_series SET to_date = ? WHERE id = ?').run(addDays(b.date, -1), sx.id);
    }
    return list.length;
  }
  /** Ändern im gewählten Umfang. f = { resource_id, start, end, title, note, label_id, member_id } (fehlende Felder bleiben).
      Belegte Tage: Serien lassen sie aus, Sperren stornieren die Buchungen dort (nur mit force). preview → nur zählen. */
  async function scopeEdit(b, scope, f, { by, force = false, preview = false, admin = false, noMax = false } = {}) {
    const list = seriesTargets(b, scope);
    const sx = b.series_id ? db.prepare('SELECT * FROM bk_series WHERE id = ?').get(b.series_id) : null;
    const multi = sx && J(sx.resources, []).length > 1;
    const changeRes = f.resource_id != null && int(f.resource_id) !== b.resource_id && !(multi && scope !== 'one');
    const nr = changeRes ? resource(f.resource_id) : null;
    if (changeRes && (!nr || nr.deleted)) throw new Error('Bitte einen Platz wählen.');
    if (changeRes && !admin) {   // aus der App: nur auf einen freigegebenen Platz derselben Art, nie auf einen, der einer anderen Abteilung vorbehalten ist
      const or = resource(b.resource_id);
      if (!nr.active || !or || nr.kind !== or.kind) throw new Error('Diesen Platz gibt es nicht (mehr).');
      if (nr.department_id && nr.outsiders === 'gesperrt' && nr.department_id !== or.department_id) throw new Error(`${nr.name} ist der Abteilung ${deptName(nr.department_id)} vorbehalten – bitte über die Verwaltung verlegen.`);
    }
    const s = tm(f.start != null ? f.start : b.start), e = tm(f.end != null ? f.end : b.end);
    if (s == null || e == null || e <= s) throw new Error('Bitte die Uhrzeit prüfen.');
    const ids = new Set(list.map(x => x.id));
    const plan = [];
    for (const t of list) {
      const r = nr || resource(t.resource_id);
      const ge = gridError(r, t.date, s, e, { admin, noMax });
      if (ge) { if (scope === 'one') throw new Error(ge); plan.push({ t, r, skip: ge }); continue; }
      const clash = db.prepare("SELECT * FROM bk_booking WHERE resource_id = ? AND date = ? AND status = 'aktiv' AND start < ? AND end > ? AND id != ?").all(r.id, t.date, hhmm(e), hhmm(s), t.id).filter(c => !ids.has(c.id));
      plan.push({ t, r, clash });
    }
    const clashes = plan.filter(p => p.clash && p.clash.length);
    const out = { count: plan.filter(p => !p.skip).length, skipped: plan.filter(p => p.skip).map(p => ({ date: p.t.date, why: p.skip })), clash: clashes.map(p => ({ date: p.t.date, items: p.clash.map(c => bview(c, { full: true })) })) };
    if (preview) return out;
    if (clashes.length && !force) throw Object.assign(new Error(`${clashes.length} ${clashes.length === 1 ? 'Termin überschneidet' : 'Termine überschneiden'} sich mit anderen Buchungen.`), { status: 409, data: out });
    const title = f.title !== undefined ? (txt(f.title, 80) || null) : undefined;
    const label = f.label_id !== undefined ? (f.label_id ? labelRow(f.label_id) : null) : undefined;
    const mid = f.member_id !== undefined ? (f.member_id ? memberRow(f.member_id) : null) : undefined;
    let changed = 0; const skipped = out.skipped.map(x => x.date), cancelled = [];
    for (const p of plan) {
      if (p.skip) continue;
      if (p.clash.length) {
        if (p.t.type === 'sperre') { for (const c of p.clash.filter(c => c.type !== 'sperre')) { await cancel(c, by, `Platz gesperrt: ${p.t.title || ''}`); cancelled.push(c); } }
        else { skipped.push(p.t.date); continue; }
      }
      db.prepare(`UPDATE bk_booking SET resource_id = ?, start = ?, end = ?${title !== undefined ? ', title = @t' : ''}${f.note !== undefined ? ', note = @n' : ''}${label !== undefined ? ', label_id = @l' : ''}${mid !== undefined ? ', member_id = @m' : ''} WHERE id = @id`.replace('resource_id = ?, start = ?, end = ?', 'resource_id = @r, start = @s, end = @e'))
        .run({ r: p.r.id, s: hhmm(s), e: hhmm(e), t: title === undefined ? null : title, n: txt(f.note, 300) || null, l: label ? label.id : null, m: mid ? mid.id : null, id: p.t.id });
      codeAfterEdit(p.t, db.prepare('SELECT * FROM bk_booking WHERE id = ?').get(p.t.id));   // Trainer gewechselt oder anderer Platz: neuer Platzcode (der bisherige kennt den alten)
      changed++;
    }
    // Serie fortschreiben: „alle“ ändert die Serie selbst, „folgende“ teilt sie (bis gestern alt, ab diesem Termin neu)
    if (sx && scope !== 'one' && changed) {
      const upd = { start: hhmm(s), end: hhmm(e) };
      if (changeRes) upd.resources = JSON.stringify([nr.id]);
      if (title !== undefined && title) upd.title = title;
      if (f.note !== undefined) upd.note = txt(f.note, 300) || null;
      if (label !== undefined) upd.label_id = label ? label.id : null;
      if (mid !== undefined) upd.member_id = mid ? mid.id : null;
      if (scope === 'all' || b.date <= sx.from_date) {
        const k = Object.keys(upd); db.prepare(`UPDATE bk_series SET ${k.map(x => `${x} = ?`).join(', ')} WHERE id = ?`).run(...k.map(x => upd[x]), sx.id);
      } else {
        const nx = { ...sx, ...upd, from_date: b.date }; delete nx.id; delete nx.created_at;
        const k = Object.keys(nx);
        const nid = Number(db.prepare(`INSERT INTO bk_series(${k.join(',')}) VALUES (${k.map(() => '?').join(',')})`).run(...k.map(x => nx[x])).lastInsertRowid);
        db.prepare('UPDATE bk_series SET to_date = ? WHERE id = ?').run(addDays(b.date, -1), sx.id);
        db.prepare(`UPDATE bk_booking SET series_id = ? WHERE series_id = ? AND date >= ?`).run(nid, sx.id, b.date);
      }
    }
    for (const c of cancelled) if (c.member_id && c.type === 'buchung') notifyLockCancel(c, b.title || 'Platzsperre');
    return { changed, skipped: [...new Set(skipped)], cancelled: cancelled.length };
  }

  /** Stornieren (Mitglied, Tablet oder Verwaltung) + Gastgebühr zurücknehmen + Warteliste benachrichtigen */
  async function cancel(b, by, reason = '') {
    db.prepare("UPDATE bk_booking SET status = 'storniert', cancelled_at = ?, cancelled_by = ?, cancel_reason = ? WHERE id = ? AND status = 'aktiv'").run(nowTs(), by, txt(reason, 160) || null, b.id);
    if (b.charge_id && !(await dropCharge(b.charge_id, `Buchung storniert${reason ? ': ' + txt(reason, 80) : ''}`, by)))   // Buchung ist storniert, die Gebühr nicht – sichtbar machen
      ctx.audit({ username: 'system', name: by || 'System' }, 'Plätze: Gebühr nicht storniert', `${(resource(b.resource_id) || {}).name || ''} ${deD(b.date)} ${b.start}: Die Gebühr ${euro(b.fee_cents || 0)} ist schon eingezogen oder bezahlt – bitte in den Mitgliedern stornieren (Guthaben oder zurückgezahlt).`);
    // Gerät als Mitspieler (Ballmaschine) hängt an der Platzbuchung: mit stornieren; wird die Gerätebuchung selbst storniert, Verknüpfung lösen
    const dev = deviceOf(b);
    if (dev) { db.prepare("UPDATE bk_booking SET status = 'storniert', cancelled_at = ?, cancelled_by = ?, cancel_reason = ? WHERE id = ? AND status = 'aktiv'").run(nowTs(), by, txt(reason, 160) || 'Platzbuchung storniert', dev.booking.id); await wakeWaitlist(dev.booking); }
    db.prepare('UPDATE bk_booking SET partner_device_id = NULL WHERE partner_device_id = ?').run(b.id);
    if (ms) ms.bookingCancelled(b.id);   // Mitspielersuche: Gesuch zu dieser Buchung endet
    await wakeWaitlist(b);
  }
  async function wakeWaitlist(b) {
    if (!cfg().waitlist || b.date < today()) return;
    const r = resource(b.resource_id); if (!r) return;
    const s = tm(b.start), e = tm(b.end);
    const ws = db.prepare('SELECT * FROM bk_wait WHERE resource_id = ? AND date = ? AND notified_at IS NULL AND start < ? AND end > ?').all(b.resource_id, b.date, hhmm(e), hhmm(s));
    for (const w of ws) {
      if (!free(r, w.date, tm(w.start), tm(w.end))) continue;
      db.prepare('UPDATE bk_wait SET notified_at = ? WHERE id = ?').run(nowTs(), w.id);
      notify([w.member_id], ...TEXTE.warteliste(r.name, WD[isoDow(w.date)], w.date, w.start, w.end)).catch(() => {});
    }
  }

  /** Tagesplan für Anzeige (App, Tablet, Verwaltung) */
  function dayPlan(date, { me = null, full = false, kind = null } = {}) {
    const c = cfg();
    const rs = resources(full).filter(r => !kind || r.kind === kind), lk = lookups();
    return { date, dow: isoDow(date), resources: rs.map(r => ({ id: r.id, kind: r.kind, name: r.name, area: r.area || (r.kind === 'artikel' ? 'Geräte' : 'Plätze'), note: r.note, open_from: r.open_from, open_to: r.open_to,
      slot_min: r.slot_min, max_min: r.max_min, quantity: r.quantity, department: r.department_id ? deptName(r.department_id) : null, outsiders: r.outsiders, outsider_fee_cents: r.outsider_fee_cents, open_today: String(r.days).includes(String(isoDow(date))), guest_fee_cents: feeOf(r, c), active: Boolean(r.active), days: r.days,
      partner_required: Boolean(r.partner_required), solo_label: r.solo_label || null, as_partner: Boolean(r.as_partner) })),
      devices: partnerDevices(),   // Geräte, die als Mitspieler wählbar sind (Ballmaschine …)
      bookings: dayBookings(date).filter(b => rs.some(r => r.id === b.resource_id)).map(b => bview(b, { me, names: c.show_names, full, lk })),
      waits: me != null ? db.prepare('SELECT id, resource_id, start, end FROM bk_wait WHERE member_id = ? AND date = ?').all(me, date) : [] };
  }
  const myUpcoming = mid => {
    const d = today(), n = hhmm(nowMin()), fo = rightsOf(mid).forOthers, lim = cfg().cancel_before_min, key = S('ics_key'), lk = lookups();
    // verknüpfte Gerätebuchungen (Ballmaschine zur Platzbuchung) erscheinen nicht einzeln – die Platzbuchung zeigt „+ Ballmaschine“
    return db.prepare(`SELECT b.*, r.name AS rname, r.kind FROM bk_booking b JOIN bk_resource r ON r.id = b.resource_id WHERE b.status = 'aktiv' AND b.type = 'buchung' AND b.date >= ? AND (b.date > ? OR b.end > ?)
      AND b.id NOT IN (SELECT partner_device_id FROM bk_booking WHERE partner_device_id IS NOT NULL AND status = 'aktiv') ORDER BY b.date, b.start`).all(d, d, n)
      .filter(b => b.member_id === mid || J(b.partners, []).includes(mid) || (b.booked_by_id === mid && fo)).map(b => { const dev = lk.dev(b), own = b.member_id === mid, forOther = !own && b.booked_by_id === mid && fo;
        return { ...bview(b, { me: mid, full: false, lk }), who: bview(b, { me: b.member_id, full: false, lk }).who, list: bview(b, { me: b.member_id, full: false, lk }).list, others: playerList(b, lk).filter(x => x !== lastFirst(lk.name(mid))), resource: b.rname, kind: b.kind, fee_cents: own ? b.fee_cents : 0, own, for_name: forOther ? lk.name(b.member_id) : null, booked_by: own && b.booked_by_id ? lk.name(b.booked_by_id) : null,
        ...(cc => ({ canCancel: Boolean(cc.ok), cancelNote: cc.ok ? null : cc.why, partner: cc.partner, booker: cc.partner ? lk.name(b.member_id) : null }))(cancelCheck(b, mid, { lim, fo })), canLeave: Boolean(leaveCheck(b, mid, lim).ok), canEdit: (own || forOther) && !isTu(b) && canCancelNow(b, lim), ics: icsUrl(b.id, key), platzcode: pc.view(b),
        ...((own || forOther) && !isTu(b) ? { edit: { for_member: forOther ? b.member_id : null, resource_id: b.resource_id, partners: J(b.partners, []), guests: normGuests(J(b.guests, [])), label_id: b.label_id || null, title: b.label_id ? b.title || '' : '', partner_device: dev ? dev.booking.resource_id : null, solo: Boolean(b.solo) } } : {}) }; });
  };
  const isTu = b => /^tu:/.test(b.ext_key || '');   // Spiel aus dem Modul „Turniere“ – verlegen und absagen nur dort
  const canCancelNow = (b, lim = cfg().cancel_before_min) => { const st = Date.parse(`${b.date}T${b.start}:00`); return Date.now() <= st - lim * 60000; };
  /** Darf Mitglied me diese Buchung stornieren? Buchende, wer mit Sonderrecht für sie gebucht hat, und jeder eingetragene Mitspieler
      (Entscheidung 03.11.2026) – alle mit derselben Frist. → { ok, own, partner, forOther, why } (why: Meldung, wenn nicht) */
  function cancelCheck(b, me, { lim = cfg().cancel_before_min, fo = null } = {}) {
    const own = b.member_id === me, forOther = !own && b.booked_by_id === me && (fo != null ? fo : rightsOf(me).forOthers);
    const partner = !own && !forOther && J(b.partners, []).includes(me), r = { own, partner, forOther };
    if (isTu(b)) return { ...r, why: own || partner ? 'Dieser Termin gehört zu einem Turnierspiel – bitte unter „Turniere“ verlegen oder absagen.' : 'Diese Buchung kannst du nicht stornieren.' };
    if (b.type !== 'buchung') return { ...r, why: 'Diese Buchung kannst du nicht stornieren.' };
    if (!own && !partner && !forOther) return { ...r, why: b.member_id && cfg().show_names ? `Gebucht hat ${nameOf(b.member_id)} – nur er/sie oder ein Mitspieler kann stornieren.` : 'Nur wer gebucht hat oder mitspielt, kann stornieren.' };
    if (!canCancelNow(b, lim)) return { ...r, why: lim ? `Stornieren geht nur bis ${lim} Minuten vor Beginn.` : 'Die Buchung hat schon begonnen.' };
    return { ...r, ok: true };
  }
  /** Darf Mitglied me sich selbst aus dieser Buchung austragen? Nur eingetragene Mitspieler (nicht die Buchenden), mit derselben Frist wie Stornieren */
  function leaveCheck(b, me, lim = cfg().cancel_before_min) {
    if (!b || b.status !== 'aktiv' || b.type !== 'buchung' || b.member_id === me || !J(b.partners, []).includes(me)) return { why: 'Hier bist du nicht als Mitspieler eingetragen.' };
    if (isTu(b)) return { why: 'Dieser Termin gehört zu einem Turnierspiel – bitte unter „Turniere“ verlegen oder absagen.' };
    if (!canCancelNow(b, lim)) return { why: lim ? `Austragen geht nur bis ${lim} Minuten vor Beginn.` : 'Die Buchung hat schon begonnen.' };
    return { ok: true };
  }
  /** Mitspieler trägt sich selbst aus (App, auch aus dem Push „… hat dich eingetragen“). Die Buchung bleibt; die Gebühr wird ohne ihn neu
      berechnet (z. B. Platzgebühr eines Nicht-Abteilungsmitglieds), solange sie nicht eingezogen ist; der Platzcode wird neu vergeben;
      die Buchenden bekommen Bescheid (Push „Mitspieler ausgetragen“ und E-Mail). */
  async function partnerLeave(b, me) {
    const rest = J(b.partners, []).filter(x => x !== me);
    let fee = b.fee_cents, platzfee = b.platzfee_cents, lines = null;
    try {   // Gebühr ohne diese Person (wie die Preisvorschau); greifen die Regeln nicht mehr (z. B. Mitspieler-Pflicht), bleibt sie
      const dev = deviceOf(b);
      const q = await check(b.member_id, { resource_id: b.resource_id, date: b.date, start: b.start, minutes: tm(b.end) - tm(b.start), partners: rest, guests: J(b.guests, []), label_id: b.label_id || null, title: b.title || '',
        partner_device: dev ? dev.booking.resource_id : null, solo: Boolean(b.solo) }, { dry: true, exceptId: b.id });
      fee = q.fee; platzfee = q.platzfee; lines = q.lines;
    } catch (e) { /* Regeln greifen ohne diese Person nicht mehr – Gebühr bleibt unverändert */ }
    // nur sinken (in der Verwaltung erlassene Gebühren bleiben erlassen); schon eingezogen/bezahlt: Geld klärt der Vorstand
    if (fee > b.fee_cents || chargeLocked(b.charge_id)) { fee = b.fee_cents; platzfee = b.platzfee_cents; }
    const u = db.prepare("UPDATE bk_booking SET partners = ?, fee_cents = ?, platzfee_cents = ? WHERE id = ? AND status = 'aktiv' AND partners = ?").run(JSON.stringify(rest), fee, platzfee, b.id, b.partners);
    if (!u.changes) throw new Error('Die Buchung wurde inzwischen geändert – bitte neu laden.');
    if (fee !== b.fee_cents) {
      if (b.charge_id) await dropCharge(b.charge_id, 'Mitspieler ausgetragen', nameOf(me));
      let cid = null;
      if (fee && b.member_id) cid = await hook('createCharge', { member_id: b.member_id, text: `${(resource(b.resource_id) || { name: 'Platz' }).name} ${deD(b.date)} ${b.start}: ${(lines || []).filter(l => l.cents).map(l => l.text.replace(/ \(.*\)$/, '')).join(', ')}`, cents: fee, due_date: b.date, kind: 'sonstiges', ext_key: `bk-${b.id}-${Date.now()}`, by: nameOf(me) });
      db.prepare('UPDATE bk_booking SET charge_id = ? WHERE id = ?').run(cid || null, b.id);
    }
    const now = db.prepare('SELECT * FROM bk_booking WHERE id = ?').get(b.id);
    codeAfterEdit(b, now);   // wer raus ist, kennt den alten Platzcode
    if (ms) ms.partnerLeft(b.id, me);
    ctx.audit({ username: 'app', name: nameOf(me) }, 'Plätze: Mitspieler ausgetragen (App)', `${(resource(b.resource_id) || { name: 'Platz' }).name} ${deD(b.date)} ${b.start}–${b.end}, gebucht von ${b.member_id ? nameOf(b.member_id) : 'Verein'} – ausgetragen: ${nameOf(me)}`);
    const an = [...new Set([b.member_id, b.booked_by_id].filter(Boolean))];   // Buchende und wer für sie gebucht hat
    if (an.length) {
      const r = resource(b.resource_id) || { name: 'Platz' }, when = `${r.name} am ${WD[isoDow(b.date)]} ${deD(b.date)} um ${b.start} Uhr`, code = pc.mailRow(now);
      const parts = TEXTE.ausgetragen(when, nameOf(me), [...summaryRows(now), ...(code ? [code] : [])]);
      if (ctx.push) ctx.push.send(an, 'ausgetragen', { title: parts[0], body: when, url: `./#buchung/b${b.id}`, tag: `buchung-ausgetragen-${b.id}` }).catch(() => {});
      if (cfg().notify_partners && mailBudget.take('m' + me, an.length)) notify(an, parts[0], parts[1], null, parts[3], parts[4]).catch(() => {});
    }
    if (rest.length && pc.mailRow(now)) mailPlayers(now, 'aenderung', { by: me, budget: me, old: b });   // übrige Mitspieler: neuer Platzcode
  }
  /** Storno durch ein Mitglied (App oder Tablet): Gebühr und Gerät wie beim Buchenden; als Mitspieler mit Vermerk, Benachrichtigung an Buchende und übrige Mitspieler */
  async function memberCancel(b, me, c, where) {
    await cancel(b, c.partner ? `${nameOf(me)} (Mitspieler)` : nameOf(me));
    mailPlayers(b, 'storno', { by: me, budget: me, toBooker: c.forOther || c.partner });
    if (c.partner) ctx.audit({ username: where, name: nameOf(me) }, `Buchung storniert (Mitspieler, ${where === 'app' ? 'App' : 'Tablet'})`, `${(resource(b.resource_id) || { name: 'Platz' }).name} ${deD(b.date)} ${b.start}–${b.end}, gebucht von ${nameOf(b.member_id)} – storniert von ${nameOf(me)}`);
  }

  /* ---------- Platzgebühren (Gast- und Platzgebühr): offen, bezahlt, storniert ----------
     Mit Mitgliederverwaltung hängt an der Buchung eine Forderung (charge_id), deren Status einmal gesammelt abgefragt wird (Hook chargeStatus).
     Ohne Mitgliederverwaltung gibt es keine Zahlungsverfolgung – alle Gebühren gelten als „offen“ mit entsprechendem Hinweis. */
  const feeText = (b, r) => {
    const paying = normGuests(J(b.guests, [])).filter(g => !g.partner).length, parts = [];
    if (paying) parts.push(`Gastgebühr (${paying} ${paying === 1 ? 'Gast' : 'Gäste'})`);
    if (b.platzfee_cents != null ? b.platzfee_cents > 0 : b.fee_cents - paying * feeOf(r) > 0) parts.push('Platzgebühr');
    return parts.join(', ') || 'Gebühr';
  };
  /** Gebührenposten eines Zeitraums → { rows, tracked } · rows: { id, member_id, member, date, start, end, resource, text, fee_cents, status, paid_at, charge_id } */
  async function feeRows({ from, to, memberId = null } = {}) {
    const w = ["b.status = 'aktiv'", "b.type = 'buchung'", 'b.fee_cents > 0'], a = [];
    if (from) { w.push('b.date >= ?'); a.push(from); }
    if (to) { w.push('b.date <= ?'); a.push(to); }
    if (memberId) { w.push('b.member_id = ?'); a.push(memberId); }
    const rows = db.prepare(`SELECT b.*, r.name AS rname FROM bk_booking b JOIN bk_resource r ON r.id = b.resource_id WHERE ${w.join(' AND ')} ORDER BY b.date DESC, b.start DESC LIMIT 5000`).all(...a);
    const tracked = mv();
    const man = db.prepare(`SELECT * FROM bk_fee WHERE cancelled_at IS NULL AND (@from IS NULL OR date >= @from) AND (@to IS NULL OR date <= @to)
      AND (@mid IS NULL OR member_id = @mid) ORDER BY date DESC, id DESC LIMIT 2000`).all({ from: from || null, to: to || null, mid: memberId || null });
    const st = tracked ? (await hook('chargeStatus', [...rows.map(b => b.charge_id), ...man.map(f => f.charge_id)].filter(Boolean)).catch(() => null)) || {} : {};
    const sales = ctx.drinks && man.some(f => f.sale_id) ? ctx.drinks.chargeStatus(man.map(f => f.sale_id).filter(Boolean)) : {};
    // bezahlter Betrag: bei geteilten Posten nur, was wirklich ankam (ein stornierter Rest zählt nicht)
    const bezahltCents = (c, status, cents) => (c && c.paid_cents != null ? c.paid_cents : status === 'bezahlt' ? cents : 0);
    const manRows = man.map(f => {
      const c = f.charge_id ? st[f.charge_id] : null, sv = f.sale_id ? sales[f.sale_id] : null;
      const status = sv ? (sv === 'abgerechnet' ? 'bezahlt' : sv) : !tracked ? 'unbekannt' : c && c.status === 'bezahlt' ? 'bezahlt' : c && c.status === 'storniert' ? 'storniert' : 'offen';
      return { id: 'f' + f.id, fee_id: f.id, manual: true, member_id: f.member_id, member: lastFirst(f.member_id ? nameOf(f.member_id) : f.name), date: f.date, start: null, end: null, resource: f.sale_id ? 'aufs Verkaufskonto' : '', text: f.text, fee_cents: f.cents, open_cents: c && c.teil ? c.open_cents : f.cents, paid_cents: bezahltCents(c, status, f.cents), status, paid_at: c ? c.paid_at || null : null, charge_id: f.charge_id };
    });
    const lk = lookups();
    return { tracked, rows: [...rows.map(b => {
      const c = b.charge_id ? st[b.charge_id] : null;
      // offen = Forderung weder bezahlt noch storniert (keine Forderung angelegt → ebenfalls offen); ohne Mitgliederverwaltung: unbekannt (zählt als offen)
      const status = !tracked ? 'unbekannt' : c && c.status === 'bezahlt' ? 'bezahlt' : c && c.status === 'storniert' ? 'storniert' : 'offen';
      return { id: b.id, member_id: b.member_id, member: b.member_id ? lastFirst(lk.name(b.member_id)) : 'Verein', date: b.date, start: b.start, end: b.end, resource: b.rname, text: feeText(b, lk.res(b.resource_id) || {}), fee_cents: b.fee_cents, open_cents: c && c.teil ? c.open_cents : b.fee_cents, paid_cents: bezahltCents(c, status, b.fee_cents), status, paid_at: c ? c.paid_at || null : null, charge_id: b.charge_id || null };
    }), ...manRows].sort((a, b) => String(b.date).localeCompare(String(a.date))) };
  }
  const isOpenFee = x => x.status === 'offen' || x.status === 'unbekannt';
  const sumOf = rows => rows.reduce((x, r) => x + r.fee_cents, 0);
  const openSum = rows => rows.reduce((x, r) => x + r.open_cents, 0);   // bei Teilzahlung nur der Rest
  const NO_TRACK = 'Ohne das Modul Mitglieder gibt es keine Zahlungsverfolgung – die Gebühren werden nur aufgelistet.';

  /* ---------- Kalender (.ics) – Link mit Prüfsumme, damit das Handy ihn ohne Anmeldung öffnen kann ---------- */
  const crypto = require('crypto');
  if (!S('ics_key')) SET('ics_key', crypto.randomBytes(24).toString('hex'));
  const icsToken = (id, key = S('ics_key')) => crypto.createHmac('sha256', key).update('bk' + id).digest('hex').slice(0, 32);
  const icsUrl = (id, key) => `api/p/buchung/ics/${id}?k=${icsToken(id, key)}`;
  const utc = (d, t) => new Date(`${d}T${t === '24:00' ? '23:59' : t}:00`).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const icsEsc = v => String(v || '').replace(/\\/g, '\\\\').replace(/[;,]/g, m => '\\' + m).replace(/\r?\n/g, '\\n');
  /** Kalender für eine Buchung in Mails: Link auf die .ics-Datei über die Adresse der Mitglieder-App (ohne Adresse kein Knopf) */
  function calendarFor(b) {
    const base = ctx.appUrl();
    return b && b.id && base ? { url: `${base}/${icsUrl(b.id)}` } : null;
  }
  function icsText(b) {
    const r = resource(b.resource_id) || { name: 'Platz' };
    const players = [b.member_id ? nameOf(b.member_id) : null, ...J(b.partners, []).map(nameOf), ...normGuests(J(b.guests, [])).map(g => g.name)].filter(Boolean);
    const club = ctx.getSetting('club_name', 'Verein');
    const ci = ctx.clubAddress(), addr = [ci.street, ci.city].filter(Boolean).join(', ');
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Clubwerk//Buchung//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
      `UID:bk-${b.id}@clubwerk`, `DTSTAMP:${utc(today(), hhmm(nowMin()))}`, `DTSTART:${utc(b.date, b.start)}`, `DTEND:${utc(b.date, b.end)}`,
      `SUMMARY:${icsEsc(`${r.name} – ${club}`)}`, `LOCATION:${icsEsc(addr ? `${club}, ${addr}` : club)}`, `DESCRIPTION:${icsEsc(`Spieler: ${players.join(', ')}`)}`,
      'BEGIN:VALARM', 'TRIGGER:-PT1H', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc(r.name)}`, 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n') + '\r\n';
    return ics;
  }
  ctx.public.get('/ics/:id', (req, res) => {
    const id = int(req.params.id), k = String(req.query.k || '');
    const ok = /^[0-9a-f]{32}$/.test(k) && crypto.timingSafeEqual(Buffer.from(k), Buffer.from(icsToken(id)));   // nur Hex: Umlaute ergäben ungleich lange Puffer (Fehler 500)
    const b = ok ? db.prepare("SELECT * FROM bk_booking WHERE id = ? AND status = 'aktiv'").get(id) : null;
    if (!b) return res.status(404).type('text/plain; charset=utf-8').send('Diese Buchung gibt es nicht (mehr).');
    const ics = icsText(b);
    res.set({ 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': `inline; filename="buchung-${b.date}.ics"`, 'Cache-Control': 'no-store' }).send(ics);
  });

  /* Mitspielersuche (Gesuche, Zusagen, Übergang in die Buchung): lib/mitspieler.js */
  ms = require('./lib/mitspieler').activate(ctx, { M: ctx.member, admin: ctx.admin, P, need, S, SET, J, tm, hhmm, nowMin, WD, isoDow, bad, int, ar, txt, addDays, cfg, memberBook, notAllowed, openCount, personBusy, isTrainer, platzgebuehrJe, nichtInAbteilung,
    resource, nameOf, lastFirst, photos, isTu, canCancelNow, rateLimit, rateLimitKey, uname: req => uname(req) });

  /* ================================================================= Mitglieder-App (/api/m/buchung/…) */
  /** Für wen wird gebucht? Ohne Angabe für sich selbst; sonst nur mit Sonderrecht „für andere buchen“ (und beim Ändern nur eigene Fremdbuchungen) */
  function actingFor(me, b) {
    const old = int(b.id) ? db.prepare("SELECT * FROM bk_booking WHERE id = ? AND status = 'aktiv'").get(int(b.id)) : null;
    let target = me;
    if (old && old.member_id !== me && old.booked_by_id === me) target = old.member_id;
    else if (!old && int(b.for_member) && int(b.for_member) !== me) target = int(b.for_member);
    if (target === me) return { target, by: null };
    if (!rightsOf(me).forOthers) return { error: 'Für andere buchen darfst du nicht – bitte bei der Verwaltung melden.' };
    const m = memberRow(target); if (!m) return { error: 'Dieses Mitglied gibt es nicht.' };
    return { target, by: me };
  }
  M.post('/quote', rateLimit('bkq', 120, 60000), ar(async (req, res) => {   // Preisvorschau vor dem Buchen
    const b = req.body || {}, a = actingFor(req.member.id, b); if (a.error) return bad(res, a.error, 403);
    const own = int(b.id) ? db.prepare("SELECT id FROM bk_booking WHERE id = ? AND member_id = ? AND status = 'aktiv'").get(int(b.id), a.target) : null;
    if (b.series) return res.json({ ok: true, fee_cents: 0, lines: [], serie_platzgebuehr_cents: (await platzgebuehrSonst(resource(b.resource_id), a.target, [], int(b.label_id))).cents });   // Serien: ohne Mitspieler, Gäste und Gebühr
    try { const q = await check(a.target, b, { dry: true, exceptId: own ? own.id : 0 }); res.json({ ok: true, fee_cents: q.fee, lines: q.lines }); } catch (e) { bad(res, e.message); }
  }));
  M.get('/me', ar(async (req, res) => {
    const mid = req.member.id, c = cfg(), rt = rightsOf(mid);
    const date = isDate(req.query.date) ? req.query.date : today();
    const max = addDays(today(), c.advance_days);
    res.json({ today: today(), now: hhmm(nowMin()), max, settings: { show_now: c.show_now, advance_days: c.advance_days, max_partners: c.max_partners, max_guests: c.max_guests, rules: c.rules, waitlist: c.waitlist,
      max_open_platz: c.max_open_platz, max_open_artikel: c.max_open_artikel, cancel_before_min: c.cancel_before_min },
      plan: date >= today() && date <= max ? dayPlan(date, { me: mid }) : { date, resources: [], bookings: [], waits: [] },
      mine: myUpcoming(mid), waits: db.prepare(`SELECT w.id, w.date, w.start, w.end, w.notified_at, r.name AS resource FROM bk_wait w JOIN bk_resource r ON r.id = w.resource_id WHERE w.member_id = ? AND w.date >= ? ORDER BY w.date, w.start`).all(mid, today()),
      people: (await eligiblePeople(mid)).map(p => ({ ...p, ln: lastFirst(p.name) })), blocked: await notAllowed(mid),
      labels: labels().filter(l => labelForMember(l, mid)).map(l => ({ id: l.id, name: l.name, color: l.color, free_rules: Boolean(l.free_rules) })),
      rights: { series: rt.series, forOthers: rt.forOthers },
      ms: ms.on(),   // Reiter „Mitspieler“ (Mitspielersuche eingeschaltet)
      // Platzcodes der eigenen Serientermine (Training, Mannschaft) für heute und morgen – je Termin ein eigener Code
      seriesCodes: db.prepare(`SELECT b.*, r.name AS rname FROM bk_booking b JOIN bk_resource r ON r.id = b.resource_id WHERE b.status = 'aktiv' AND b.type = 'serie' AND b.member_id = ? AND b.date BETWEEN ? AND ? ORDER BY b.date, b.start`).all(mid, today(), addDays(today(), 1))
        .filter(b => b.date > today() || b.end > hhmm(nowMin())).map(b => ({ id: b.id, date: b.date, start: b.start, end: b.end, title: b.title, resource: b.rname, platzcode: pc.view(b) })).filter(x => x.platzcode),
      series: rt.series ? db.prepare("SELECT * FROM bk_series WHERE member_id = ? AND active = 1 AND to_date >= ? AND type = 'serie' ORDER BY from_date").all(mid, today()).map(x => ({ id: x.id, title: x.title, weekdays: x.weekdays, start: x.start, end: x.end, from_date: x.from_date, to_date: x.to_date, rule_text: ruleText(x),
        resources: J(x.resources, []).map(id => (resource(id) || {}).name).filter(Boolean), count: db.prepare("SELECT COUNT(*) n FROM bk_booking WHERE series_id = ? AND status = 'aktiv' AND date >= ?").get(x.id, today()).n })) : [] });
  }));
  // je Mitglied (nicht nur je Adresse – draußen teilen sich viele Handys eine Adresse, drinnen könnte eine wechseln): 10 Aktionen je Minute
  const perMember = rateLimitKey('bkmem', 10, 60000, req => 'm' + req.member.id);
  M.post('/book', rateLimit('bkapp', 60, 60000), perMember, ar(async (req, res) => {
    const a = actingFor(req.member.id, req.body || {}); if (a.error) return bad(res, a.error, 403);
    try { const r = await memberBook(a.target, req.body || {}, 'app', { by: a.by }); if (!a.by && !int((req.body || {}).id) && int((req.body || {}).ms)) ms.booked(a.target, int(req.body.ms), r.id); res.json({ ok: true, ...r, ics: icsUrl(r.id), for_name: a.by ? nameOf(a.target) : null }); } catch (e) { bad(res, e.message); }
  }));
  M.post('/leave', rateLimit('bkapp', 60, 60000), perMember, ar(async (req, res) => {   // als Mitspieler austragen (die Buchung bleibt)
    const b = db.prepare('SELECT * FROM bk_booking WHERE id = ?').get(int((req.body || {}).id));
    const c = leaveCheck(b, req.member.id); if (!c.ok) return bad(res, c.why);
    if (editing.has(b.id)) return bad(res, 'Diese Buchung wird gerade geändert – bitte kurz warten und neu laden.');
    editing.add(b.id);   // wie memberBook: Austragen und Ändern derselben Buchung nicht gleichzeitig (sonst doppelte Gebühr)
    try { await partnerLeave(b, req.member.id); res.json({ ok: true }); } catch (e) { bad(res, e.message); } finally { editing.delete(b.id); }
  }));
  M.post('/cancel', rateLimit('bkapp', 60, 60000), perMember, ar(async (req, res) => {
    const b = db.prepare("SELECT * FROM bk_booking WHERE id = ? AND status = 'aktiv'").get(int((req.body || {}).id));
    if (!b) return bad(res, 'Diese Buchung kannst du nicht stornieren.');
    const c = cancelCheck(b, req.member.id); if (!c.ok) return bad(res, c.why);
    await memberCancel(b, req.member.id, c, 'app');
    res.json({ ok: true });
  }));
  /* Serien in der App – nur mit Sonderrecht (Verwaltung → Plätze → Einstellungen → Wer darf buchen?) */
  M.post('/series', rateLimit('bkser', 20, 60000), ar(async (req, res) => {
    const mid = req.member.id, b = req.body || {};
    if (!rightsOf(mid).series) return bad(res, 'Serien anlegen darfst du nicht – bitte bei der Verwaltung melden.', 403);
    const why = await notAllowed(mid); if (why) return bad(res, why);
    const r = resource(b.resource_id); if (!r || !r.active) return bad(res, 'Diesen Platz gibt es nicht (mehr).');
    const label = b.label_id ? labelRow(b.label_id) : null;
    if (b.label_id && !labelForMember(label, mid)) return bad(res, 'Diese Buchungsart darfst du nicht verwenden.');
    const s = tm(b.start), e = s == null ? null : s + int(b.minutes);
    if (!isDate(b.date) || b.date < today()) return bad(res, 'Bitte einen Tag ab heute wählen.');
    const ge = gridError(r, b.date, s, e, { noMax: Boolean(label && label.free_rules) }); if (ge) return bad(res, ge);
    if (!isDate(b.until) || b.until < b.date) return bad(res, 'Bitte angeben, bis wann die Serie läuft.');
    if (addDays(b.date, 366) < b.until) return bad(res, 'Höchstens ein Jahr am Stück.');
    const title = (label && txt(b.title, 80)) || (label ? label.name : `${nameOf(mid)} (Serie)`);
    const ri = ruleInput({ ...b, weekdays: b.freq === 'weekly' || !b.freq ? (b.weekdays || String(isoDow(b.date))) : '' }, b.date);
    const sx = { type: 'serie', title, resources: JSON.stringify([r.id]), weekdays: ri.weekdays, start: hhmm(s), end: hhmm(e), from_date: b.date, to_date: b.until, member_id: mid, note: null, label_id: label ? label.id : null, rule: JSON.stringify(ri.rule) };
    const days = seriesDays(sx);
    if (!days.length) return bad(res, 'In diesem Zeitraum liegt kein Termin – bitte Zeitraum oder Wiederholung prüfen.');
    try { await abteilungsfremde(r, mid, [], Boolean(label && label.free_rules)); } catch (x) { return bad(res, x.message); }   // Platz einer Abteilung: dieselbe Regel wie bei Einzelbuchungen
    const busy = d => db.prepare("SELECT 1 FROM bk_booking WHERE resource_id = ? AND date = ? AND status = 'aktiv' AND start < ? AND end > ?").get(r.id, d, hhmm(e), hhmm(s));
    if (b.preview) return res.json({ days: days.length, rule: ruleText(sx), busy: days.filter(busy).map(deD) });
    let id, made = 0; const skipped = [];
    db.transaction(() => {
      const k = Object.keys(sx);
      id = Number(db.prepare(`INSERT INTO bk_series(${k.join(',')}, created_by) VALUES (${k.map(() => '?').join(',')}, ?)`).run(...k.map(x => sx[x]), nameOf(mid)).lastInsertRowid);
      const ins = db.prepare("INSERT INTO bk_booking(resource_id, date, start, end, type, member_id, title, series_id, source, created_by, label_id) VALUES (?,?,?,?,'serie',?,?,?,'app',?,?)");
      for (const d of days) { if (busy(d)) { skipped.push(deD(d)); continue; } ins.run(r.id, d, hhmm(s), hhmm(e), mid, title, id, nameOf(mid), sx.label_id); made++; }
    })();
    ctx.audit({ username: 'app', name: nameOf(mid) }, 'Serie angelegt (App)', `${nameOf(mid)}: ${title}, ${r.name} ${WD[isoDow(b.date)]} ${hhmm(s)}–${hhmm(e)}, ${made} Termine${skipped.length ? `, ${skipped.length} belegt ausgelassen` : ''}`);
    res.json({ ok: true, id, made, skipped });
  }));
  M.post('/series/:id/end', ar(async (req, res) => {
    const sx = db.prepare("SELECT * FROM bk_series WHERE id = ? AND member_id = ? AND active = 1").get(int(req.params.id), req.member.id);
    if (!sx) return bad(res, 'Diese Serie kannst du nicht beenden.');
    const fut = db.prepare("SELECT * FROM bk_booking WHERE series_id = ? AND status = 'aktiv' AND date >= ?").all(sx.id, today());
    for (const b0 of fut) await cancel(b0, nameOf(req.member.id), 'Serie beendet');
    db.prepare('UPDATE bk_series SET active = 0, to_date = MAX(from_date, ?) WHERE id = ?').run(addDays(today(), -1), sx.id);
    ctx.audit({ username: 'app', name: nameOf(req.member.id) }, 'Serie beendet (App)', `${sx.title}: ${fut.length} Termine entfernt`);
    res.json({ ok: true, removed: fut.length });
  }));
  /** eigene Serie in der App: nur diesen · diesen und folgende · gesamte Serie – absagen oder Uhrzeit/Platz ändern */
  M.post('/series-booking/:id', rateLimit('bkapp', 60, 60000), perMember, ar(async (req, res) => {
    const mid = req.member.id, x = req.body || {}, scope = SCOPES.includes(x.scope) ? x.scope : 'one';
    const b0 = db.prepare("SELECT * FROM bk_booking WHERE id = ? AND status = 'aktiv'").get(int(req.params.id));
    if (!b0 || b0.member_id !== mid || !b0.series_id || b0.type !== 'serie') return bad(res, 'Diesen Serientermin kannst du nicht ändern.');
    if (!canCancelNow(b0)) return bad(res, cfg().cancel_before_min ? `Ändern geht nur bis ${cfg().cancel_before_min} Minuten vor Beginn.` : 'Der Termin hat schon begonnen.');
    try {
      if (x.action === 'cancel') {
        const n = await scopeCancel(b0, scope, nameOf(mid));
        ctx.audit({ username: 'app', name: nameOf(mid) }, 'Serie: Termine abgesagt (App)', `${b0.title} · ${({ one: 'nur dieser', following: 'dieser und folgende', all: 'alle kommenden' })[scope]} · ${n} ${n === 1 ? 'Termin' : 'Termine'}`);
        return res.json({ ok: true, cancelled: n });
      }
      const f = x.fields || {}, lab = b0.label_id ? labelRow(b0.label_id) : null;
      const start = f.start, end = f.start && f.minutes ? hhmm(tm(f.start) + int(f.minutes)) : f.end;
      const r = await scopeEdit(b0, scope, { start, end, resource_id: f.resource_id }, { by: nameOf(mid), preview: Boolean(x.preview), force: Boolean(x.force), noMax: Boolean(lab && lab.free_rules) });
      if (!x.preview) ctx.audit({ username: 'app', name: nameOf(mid) }, 'Serie: Termine geändert (App)', `${b0.title} · ${({ one: 'nur dieser', following: 'dieser und folgende', all: 'alle kommenden' })[scope]} · ${r.changed} geändert${r.skipped.length ? `, ${r.skipped.length} ausgelassen` : ''}`);
      res.json({ ok: true, ...r });
    } catch (e) { res.status(e.status || 400).json({ error: e.message, ...(e.data || {}) }); }
  }));
  M.post('/wait', rateLimit('bkapp', 60, 60000), perMember, (req, res) => {
    const c = cfg(), b = req.body || {}, mid = req.member.id;
    if (!c.waitlist) return bad(res, 'Die Warteliste ist ausgeschaltet.');
    if (b.remove) { db.prepare('DELETE FROM bk_wait WHERE id = ? AND member_id = ?').run(int(b.id), mid); return res.json({ ok: true }); }
    const r = resource(b.resource_id); const s = tm(b.start), e = s == null ? null : s + int(b.minutes || (r && r.slot_min));
    if (!r || !r.active) return bad(res, 'Diesen Platz gibt es nicht.');
    const ge = gridError(r, String(b.date || ''), s, e); if (ge) return bad(res, ge);
    if (b.date < today() || b.date > addDays(today(), c.advance_days)) return bad(res, 'Für diesen Tag geht keine Warteliste.');
    if (free(r, b.date, s, e)) return bad(res, 'Die Zeit ist frei – einfach buchen.');
    if (db.prepare('SELECT COUNT(*) n FROM bk_wait WHERE member_id = ? AND date >= ?').get(mid, today()).n >= c.max_waits) return bad(res, `Höchstens ${c.max_waits} Einträge auf der Warteliste.`);
    try { db.prepare('INSERT INTO bk_wait(resource_id, date, start, end, member_id) VALUES (?,?,?,?,?)').run(r.id, b.date, hhmm(s), hhmm(e), mid); } catch (x) { return bad(res, 'Du stehst schon auf der Warteliste.'); }
    res.json({ ok: true });
  });

  /* ================================================================= Tablet (/api/tablet/x/buchung/…) */
  T.get('/state', ar(async (req, res) => {
    const c = cfg();
    const ok = new Set((await eligiblePeople(0)).map(p => p.id));
    // Tag wählbar wie in der Mitglieder-App: heute bis Vorlauf (advance_days)
    const max = addDays(today(), c.advance_days), q = String(req.query.date || '');
    const date = isDate(q) && q >= today() && q <= max ? q : today();
    res.json({ today: today(), date, max, now: hhmm(nowMin()), booking: c.tablet_booking, rules: c.rules, max_partners: c.max_partners, max_guests: c.max_guests, plan: dayPlan(date, { me: null }),
      people: c.tablet_booking ? db.prepare("SELECT id, name, pin_hash IS NOT NULL AS pin, photo, photo_use FROM members WHERE kind IN ('mitglied','nichtmitglied') AND active = 1 AND deleted = 0 AND pending = 0 ORDER BY name_key(name, kind)").all().filter(p => ok.has(p.id)).map(({ photo, photo_use, ...p }) => ({ ...p, ln: lastFirst(p.name), ph: photos.version({ photo, photo_use }, 'buchung') })) : [] });
  }));
  // Buchen und Stornieren am Tablet nur mit PIN (zentrale PIN des Mitglieds, wie im Verkauf)
  const tabletMember = (req, res) => {
    const mid = ctx.auth.checkTabletToken((req.body || {}).token);
    if (!mid || typeof mid !== 'number') { bad(res, 'Sitzung abgelaufen – bitte Namen neu wählen.', 401); return null; }
    const m = db.prepare('SELECT pin_hash FROM members WHERE id = ?').get(mid);
    if (!m || !m.pin_hash) { res.status(403).json({ error: 'Kein PIN vergeben – zum Buchen und Stornieren am Tablet bitte zuerst eine PIN festlegen.', needPin: true }); return null; }
    return mid;
  };
  T.post('/quote', rateLimit('bktab', 120, 60000), ar(async (req, res) => {
    const mid = ctx.auth.checkTabletToken((req.body || {}).token);
    if (!mid || typeof mid !== 'number') return bad(res, 'Sitzung abgelaufen – bitte Namen neu wählen.', 401);
    const d = isDate(String((req.body || {}).date || '')) ? req.body.date : today();
    try { const q = await check(mid, { ...(req.body || {}), date: d }, { dry: true }); res.json({ ok: true, fee_cents: q.fee, lines: q.lines }); } catch (e) { bad(res, e.message); }
  }));
  T.post('/book', rateLimit('bktab', 60, 60000), ar(async (req, res) => {
    if (!cfg().tablet_booking) return bad(res, 'Buchen am Tablet ist ausgeschaltet.');
    const mid = tabletMember(req, res); if (!mid) return;
    const b = req.body || {};
    const d = isDate(String(b.date || '')) ? b.date : today();   // Vorlauf und Regeln prüft memberBook wie in der App
    try { const r = await memberBook(mid, { ...b, id: 0, date: d }, 'tablet'); ctx.auth.dropTabletToken(b.token); res.json({ ok: true, ...r }); if (r.platzcode && r.platzcode.code) mailTabletCode(r.id); } catch (e) { bad(res, e.message); }
  }));
  T.post('/cancel', rateLimit('bktab', 60, 60000), ar(async (req, res) => {
    const mid = tabletMember(req, res); if (!mid) return;
    const b = db.prepare("SELECT * FROM bk_booking WHERE id = ? AND status = 'aktiv'").get(int((req.body || {}).id));
    if (!b) return bad(res, 'Diese Buchung kannst du nicht stornieren.');
    const c = cancelCheck(b, mid, { fo: false }); if (!c.ok) return bad(res, c.why);   // am Tablet wie bisher ohne „für andere“: Buchende und Mitspieler
    await memberCancel(b, mid, c, 'tablet'); ctx.auth.dropTabletToken(req.body.token);
    res.json({ ok: true });
  }));

  T.post('/series-cancel', rateLimit('bktab', 60, 60000), ar(async (req, res) => {   // eigener Serientermin am Tablet: nur heute / ab heute / ganze Serie
    const mid = tabletMember(req, res); if (!mid) return;
    const x = req.body || {}, scope = SCOPES.includes(x.scope) ? x.scope : 'one';
    const b0 = db.prepare("SELECT * FROM bk_booking WHERE id = ? AND status = 'aktiv'").get(int(x.id));
    if (!b0 || b0.member_id !== mid || !b0.series_id || b0.type !== 'serie') return bad(res, 'Diesen Serientermin kannst du nicht absagen.');
    if (!canCancelNow(b0)) return bad(res, 'Absagen geht jetzt nicht mehr.');
    const n = await scopeCancel(b0, scope, nameOf(mid)); ctx.auth.dropTabletToken(x.token);
    ctx.audit({ username: 'tablet', name: nameOf(mid) }, 'Serie: Termine abgesagt (Tablet)', `${b0.title} · ${({ one: 'nur dieser', following: 'dieser und folgende', all: 'alle kommenden' })[scope]} · ${n} ${n === 1 ? 'Termin' : 'Termine'}`);
    res.json({ ok: true, cancelled: n });
  }));

  /* ================================================================= Verwaltung */
  admin.get('/meta', P, (req, res) => res.json({ today: today(), settings: cfg(), labels: labels(true).map(l => ({ ...l, use_functions: J(l.use_functions, []), use_members: J(l.use_members, []), free_rules: Boolean(l.free_rules), usable: labelForUser(req, l) })), functions: functionNames(), can: Object.fromEntries(ALL.map(p => [p, may(req, p)])), resources: resources(true), people: people(), departments: departments(), fees: feeList(), mv: mv(), codeDoors: pc.on() ? pc.doorList() : null, canCodeDoors: req.user.perms.includes('zugang'),
    counts: { today: db.prepare("SELECT COUNT(*) n FROM bk_booking WHERE date = ? AND status = 'aktiv' AND type = 'buchung'").get(today()).n } }));
  admin.get('/day', P, (req, res) => res.json(dayPlan(isDate(req.query.date) ? req.query.date : today(), { full: true })));
  admin.get('/week', P, (req, res) => {   // Wochenansicht eines Platzes (7 Tage nebeneinander)
    const from = isDate(req.query.from) ? req.query.from : today();
    const r = resource(req.query.resource) || resources()[0];
    if (!r) return res.json({ days: [], bookings: [], resource: null });
    const lk = lookups(), days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
    res.json({ resource: { ...r, guest_fee_cents: feeOf(r) }, days: days.map(d => ({ date: d, open: String(r.days).includes(String(isoDow(d))) })),
      bookings: db.prepare("SELECT * FROM bk_booking WHERE resource_id = ? AND date BETWEEN ? AND ? AND status = 'aktiv' ORDER BY date, start").all(r.id, days[0], days[6]).map(b => bview(b, { full: true, lk })) });
  });
  admin.get('/bookings', P, (req, res) => {   // Liste (Suche, Auswertung)
    const lk = lookups(), from = isDate(req.query.from) ? req.query.from : today(), to = isDate(req.query.to) ? req.query.to : addDays(from, 30);
    res.json(db.prepare(`SELECT b.*, r.name AS resource FROM bk_booking b JOIN bk_resource r ON r.id = b.resource_id WHERE b.date BETWEEN ? AND ? ${req.query.all ? '' : "AND b.status = 'aktiv'"} ORDER BY b.date, b.start LIMIT 2000`).all(from, to)
      .map(b => ({ ...bview(b, { full: true, lk }), resource: b.resource })));
  });
  /* Gebühren (Reiter „Gebühren“): ?from&to&status=alle|offen|bezahlt */
  admin.get('/fees', P, ar(async (req, res) => {
    // Standard: Geschäftsjahr des Vereins (ctx.geschaeftsjahr; „year“ = Startjahr), sonst frei from/to
    const G = ctx.geschaeftsjahr, gy = /^\d{4}$/.test(String(req.query.year || '')) ? +req.query.year : G.yearOf(today()), gr = G.range(gy);
    const from = isDate(req.query.from) ? req.query.from : gr.from, to = isDate(req.query.to) ? req.query.to : gr.to;
    const { rows, tracked } = await feeRows({ from, to });
    const f = String(req.query.status || 'alle');
    const open = rows.filter(isOpenFee), paid = rows.filter(x => x.status === 'bezahlt');
    res.json({ from, to, tracked, note: tracked ? null : NO_TRACK, rows: f === 'offen' ? open : f === 'bezahlt' ? paid : rows,
      totals: { all: { count: rows.length, cents: sumOf(rows) }, open: { count: open.length, cents: openSum(open) }, paid: { count: paid.length, cents: [...paid, ...open].reduce((x, r) => x + r.paid_cents, 0) } },
      year: gy, label: G.label(gy), years: G.yearsOf(db.prepare('SELECT DISTINCT substr(date,1,7) m FROM bk_booking WHERE fee_cents > 0').all().map(r => r.m), today()).map(v => ({ y: v, label: G.label(v) })), fiscal: G.month() });
  }));
  /* Gebühr von Hand buchen (Vorstand): Mitglied → Forderung in der Mitgliederverwaltung; Trainer („Kein Mitglied“) oder ohne
     Mitgliederverwaltung → aufs Verkaufskonto (bezahlt mit dem Verkauf unter Abrechnung) */
  admin.post('/fees/manual', PB, ar(async (req, res) => {
    const b = req.body || {}, m = memberRow(b.member_id);
    if (!m) return bad(res, 'Bitte eine Person wählen.');
    const cents = int(b.cents), text = txt(b.text, 80) || 'Platzgebühr', date = isDate(b.date) ? b.date : today();
    if (!(cents >= 10 && cents <= 100000)) return bad(res, 'Betrag bitte zwischen 0,10 € und 1.000 €.');
    let charge = null, sale = null;
    if (m.kind === 'mitglied' && mv()) {
      charge = await hook('createCharge', { member_id: m.id, text: `${text} (${deD(date)})`, cents, due_date: date, kind: 'sonstiges', ext_key: `bkf-${Date.now()}`, by: uname(req) });
      if (!charge) return bad(res, 'Die Forderung konnte nicht angelegt werden (Mitglieder).');
    } else if (ctx.drinks && ctx.drinks.active()) {
      try { sale = ctx.drinks.charge(m.id, cents, `${text} ${deD(date)}`, req.user); } catch (e) { return bad(res, e.message); }
    } else return bad(res, 'Ohne die Module Mitglieder und Verkauf lässt sich keine Gebühr buchen.');
    const id = Number(db.prepare('INSERT INTO bk_fee(member_id, name, date, text, cents, charge_id, sale_id, created_by) VALUES (?,?,?,?,?,?,?,?)').run(m.id, m.name, date, text, cents, charge || null, sale || null, uname(req)).lastInsertRowid);
    ctx.audit(req.user, 'Plätze: Gebühr gebucht', `${m.name}: ${text} ${euro(cents)}${sale ? ' (aufs Verkaufskonto)' : ''}`);
    res.json({ ok: true, id, to: sale ? 'verkauf' : 'forderung' });
  }));
  admin.post('/fees/manual/:id/cancel', PB, ar(async (req, res) => {
    const f = db.prepare('SELECT * FROM bk_fee WHERE id = ? AND cancelled_at IS NULL').get(int(req.params.id));
    if (!f) return bad(res, 'Diese Gebühr gibt es nicht (mehr).', 404);
    if (f.charge_id && !mv()) return bad(res, 'Die Gebühr steht als Forderung in der Mitgliederverwaltung – dafür muss das Modul Mitglieder eingeschaltet sein.');
    if (chargeLocked(f.charge_id)) return bad(res, 'Diese Gebühr ist schon eingezogen oder bezahlt – bitte in den Mitgliedern stornieren (Guthaben oder zurückgezahlt).');
    if (f.sale_id) { try { ctx.drinks.cancelCharge(f.sale_id, uname(req)); } catch (e) { return bad(res, e.message); } }
    if (f.charge_id && !(await dropCharge(f.charge_id, 'Gebühr storniert', uname(req)))) return bad(res, 'Die Gebühr ließ sich in den Mitgliedern nicht stornieren – bitte dort klären.');
    db.prepare("UPDATE bk_fee SET cancelled_at = datetime('now','localtime') WHERE id = ?").run(f.id);
    ctx.audit(req.user, 'Plätze: Gebühr storniert', `${f.name}: ${f.text} ${euro(f.cents)}`);
    res.json({ ok: true });
  }));
  /** Buchungsfenster der Verwaltung: Platzgebühr, die in der App oder am Tablet anfiele (hier wird keine berechnet) */
  admin.post('/platzgebuehr', PB, ar(async (req, res) => {
    const b = req.body || {}, mid = b.member_id ? memberRow(b.member_id) : null;
    const partners = [...new Set((Array.isArray(b.partners) ? b.partners : []).map(Number))].filter(x => mid && x !== mid.id && memberRow(x)).slice(0, 20);
    res.json(mid ? await platzgebuehrSonst(resource(b.resource_id), mid.id, partners, int(b.label_id)) : { cents: 0, count: 0, each: 0 });
  }));
  /* Buchen in der Verwaltung: für ein Mitglied (ohne Kontingent/Vorlauf) oder als Sperre / Vereinsbuchung */
  async function adminSave(req, res, editId = 0) {
    const b = req.body || {};
    const old = editId ? db.prepare("SELECT * FROM bk_booking WHERE id = ? AND status = 'aktiv'").get(editId) : null;
    if (editId && !old) return bad(res, 'Diese Buchung gibt es nicht (mehr).', 404);
    if (old && gast.isGuest(old)) return bad(res, 'Gastbuchungen lassen sich nicht ändern – der Gast hat genau diese Zeit bezahlt. Bei Bedarf stornieren: Der Gast bekommt sein Geld zurück (Plätze › Gäste).');
    const type = old ? old.type : (b.type === 'sperre' ? 'sperre' : 'buchung');
    if (type === 'serie') return bad(res, 'Termine einer Serie werden über „Serien & Sperren“ geändert.');
    if (type === 'sperre' ? !may(req, 'buchung_serien') : !may(req, 'buchung_buchen')) return bad(res, type === 'sperre' ? 'Sperren anlegen und ändern darf nur, wer das Recht „Serien & Sperren“ hat.' : 'Für andere buchen und Buchungen ändern darf nur, wer das Recht „Für andere buchen“ hat.', 403);
    const r = resource(b.resource_id); if (!r) return bad(res, 'Bitte einen Platz wählen.');
    const s = tm(b.start), e = tm(b.end);
    const ge = gridError(r, String(b.date || ''), s, e, { admin: true }); if (ge) return bad(res, ge);
    const mid = b.member_id ? memberRow(b.member_id) : null;
    if (b.member_id && !mid) return bad(res, 'Mitglied nicht gefunden.');
    const label = b.label_id ? labelRow(b.label_id) : null;
    if (b.label_id && !label) return bad(res, 'Diese Buchungsart gibt es nicht.');
    if (label && !(old && old.label_id === label.id) && !labelForUser(req, label)) return bad(res, `Die Buchungsart „${label.name}“ dürfen nur bestimmte Personen verwenden.`, 403);
    const title = txt(b.title, 80) || (label ? label.name : '');
    if (type === 'sperre' && title.length < 2) return bad(res, 'Bitte einen Grund für die Sperre eintragen (z. B. „Platzpflege“).');
    if (type === 'buchung' && !mid && title.length < 2) return bad(res, 'Bitte ein Mitglied wählen, eine Buchungsart wählen oder einen Titel eintragen (z. B. „Training Jugend“).');
    const partners = [...new Set((Array.isArray(b.partners) ? b.partners : []).map(Number))].filter(x => x !== (mid && mid.id) && memberRow(x));
    const guests = normGuests(b.guests).filter(g => g.name.length >= 3).slice(0, 10);
    const conflicts = db.prepare("SELECT * FROM bk_booking WHERE resource_id = ? AND date = ? AND status = 'aktiv' AND start < ? AND end > ? AND id != ?").all(r.id, b.date, hhmm(e), hhmm(s), editId);
    // Gastgebühr: bei Änderung neu berechnen (alte zurücknehmen, neue anlegen) – geht nicht, wenn die alte schon eingezogen/bezahlt ist
    const paying = label && label.free_rules ? 0 : guests.filter(g => !g.partner).length;
    // Ändert sich nichts, wovon die Gebühr abhängt (Platz, Mitglied, Mitspieler, Gäste, Buchungsart), bleibt sie, wie sie ist. Sonst: Gastgebühr neu,
    // dazu die Platzgebühr, wenn die Buchung schon eine hatte – beim Neuanlegen in der Verwaltung gibt es sie nicht.
    const gastListe = g => JSON.stringify(normGuests(g).map(x => [x.name, Boolean(x.partner)]));
    const gleich = old && old.resource_id === r.id && old.member_id === (mid ? mid.id : null) && (old.label_id || null) === (label ? label.id : null)
      && String(J(old.partners, []).map(Number).sort()) === String([...partners].sort()) && gastListe(J(old.guests, [])) === gastListe(guests);
    const zahlt = mid && b.fee !== false && mv() && !(label && label.free_rules) && !isTrainer(mid.id);   // Trainer: ohne Gebühr
    const hatte = old && old.member_id && old.charge_id && old.fee_cents && (old.platzfee_cents != null ? old.platzfee_cents > 0 : old.fee_cents > normGuests(J(old.guests, [])).filter(g => !g.partner).length * feeOf(resource(old.resource_id) || r));
    const platzfee = zahlt && !gleich && hatte ? (await nichtInAbteilung(r, [mid.id, ...partners])).length * (r.outsider_fee_cents || 0) : 0;
    const fee = gleich ? old.fee_cents : zahlt ? paying * feeOf(r) + platzfee : 0;
    const feeChanges = old && (old.charge_id || old.fee_cents) && !gleich && (fee !== old.fee_cents || !mid || old.member_id !== mid.id);
    if (feeChanges && chargeLocked(old.charge_id)) return bad(res, 'Die Gebühr dieser Buchung ist schon eingezogen oder bezahlt – Gäste oder Mitglied lassen sich deshalb nicht mehr ändern. Bitte die Gebühr zuerst in den Mitgliedern stornieren.');
    let id = editId;
    try {
      db.transaction(() => {
        if (type === 'buchung' && !free(r, b.date, s, e, editId)) throw new Error('Zu dieser Zeit ist schon gebucht.');
        if (type === 'sperre' && conflicts.length && !b.force) throw Object.assign(new Error(`${conflicts.length} ${conflicts.length === 1 ? 'Buchung' : 'Buchungen'} liegen in dieser Zeit.`), { conflicts });
        // hängt ein Gerät als Mitspieler an der Buchung (Ballmaschine), wandert es mit – wenn es zur neuen Zeit frei ist
        const dev = old ? deviceOf(old) : null;
        if (dev) { const dr = resource(dev.booking.resource_id); if (dr && !free(dr, b.date, s, e, dev.booking.id)) throw new Error(`${dr.name} ist um ${hhmm(s)} belegt.`); db.prepare('UPDATE bk_booking SET date = ?, start = ?, end = ? WHERE id = ?').run(b.date, hhmm(s), hhmm(e), dev.booking.id); }
        if (old) db.prepare('UPDATE bk_booking SET resource_id = ?, date = ?, start = ?, end = ?, member_id = ?, partners = ?, guests = ?, title = ?, note = ?, label_id = ? WHERE id = ?')
          .run(r.id, b.date, hhmm(s), hhmm(e), mid ? mid.id : null, JSON.stringify(partners), JSON.stringify(guests), title || null, txt(b.note, 300) || null, label ? label.id : null, id);
        else id = Number(db.prepare('INSERT INTO bk_booking(resource_id, date, start, end, type, member_id, partners, guests, fee_cents, title, note, source, created_by, label_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
          .run(r.id, b.date, hhmm(s), hhmm(e), type, mid ? mid.id : null, JSON.stringify(partners), JSON.stringify(guests), 0, title || null, txt(b.note, 300) || null, 'verwaltung', uname(req), label ? label.id : null).lastInsertRowid);
      })();
    } catch (x) { return res.status(x.conflicts ? 409 : 400).json({ error: x.message, conflicts: (x.conflicts || []).map(c => bview(c, { full: true })) }); }
    if (type === 'sperre' && b.force) for (const c of conflicts.filter(x => x.type !== 'sperre')) {
      await cancel(c, uname(req), `Platz gesperrt: ${title}`);
      if (c.member_id) notifyLockCancel(c, title);
    }
    if (feeChanges) {
      if (old.charge_id) await dropCharge(old.charge_id, 'Buchung geändert', uname(req));
      db.prepare('UPDATE bk_booking SET fee_cents = 0, platzfee_cents = 0, charge_id = NULL WHERE id = ?').run(id);
    }
    const cur = db.prepare('SELECT fee_cents FROM bk_booking WHERE id = ?').get(id);
    if (fee && !cur.fee_cents) {
      const cid = await hook('createCharge', { member_id: mid.id, text: platzfee ? `${paying ? 'Gast- und ' : ''}Platzgebühr ${r.name} ${deD(b.date)} ${hhmm(s)}${paying ? ` (Gäste: ${paying})` : ''}` : `Gastgebühr ${r.name} ${deD(b.date)} ${hhmm(s)} (Gäste: ${paying})`, cents: fee, due_date: b.date, kind: 'sonstiges', ext_key: `bk-${id}${old ? '-' + Date.now() : ''}`, by: uname(req) });
      db.prepare('UPDATE bk_booking SET fee_cents = ?, platzfee_cents = ?, charge_id = ? WHERE id = ?').run(fee, platzfee, cid || null, id);
    }
    codeAfterEdit(old, db.prepare('SELECT * FROM bk_booking WHERE id = ?').get(id));
    if (old) {
      const now = db.prepare('SELECT * FROM bk_booking WHERE id = ?').get(id);
      if (type === 'buchung' && b.notify !== false) mailChange(old, now, { toBooker: Boolean(now.member_id) });
      if (old.start !== now.start || old.end !== now.end || old.date !== now.date || old.resource_id !== now.resource_id) await wakeWaitlist(old);
    }
    ctx.audit(req.user, old ? (type === 'sperre' ? 'Sperre geändert' : 'Buchung geändert (Verwaltung)') : (type === 'sperre' ? 'Platz gesperrt' : 'Platz gebucht (Verwaltung)'), `${r.name} ${deD(b.date)} ${hhmm(s)}–${hhmm(e)} ${title || (mid ? mid.name : '')}`);
    res.json({ id });
  }
  /* Buchen in der Verwaltung: für ein Mitglied (ohne Kontingent/Vorlauf) oder als Sperre / Vereinsbuchung */
  admin.post('/bookings', P, ar(async (req, res) => adminSave(req, res)));
  admin.put('/bookings/:id', P, ar(async (req, res) => adminSave(req, res, int(req.params.id))));
  /** Termin einer Serie/Sperre: nur diesen · diesen und folgende · gesamte Serie – stornieren oder ändern */
  admin.post('/bookings/:id/scope', P, ar(async (req, res) => {
    const b0 = db.prepare("SELECT * FROM bk_booking WHERE id = ? AND status = 'aktiv'").get(int(req.params.id));
    if (!b0) return bad(res, 'Diese Buchung gibt es nicht (mehr).', 404);
    const x = req.body || {}, scope = SCOPES.includes(x.scope) ? x.scope : 'one';
    if ((b0.series_id || b0.type !== 'buchung') && !may(req, 'buchung_serien')) return bad(res, 'Serien und Sperren ändern darf nur, wer das Recht „Serien & Sperren“ hat.', 403);
    if (b0.type === 'buchung' && !b0.series_id && !may(req, 'buchung_stornieren') && x.action === 'cancel') return bad(res, 'Dafür fehlt das Recht „Stornieren“ (Modul Plätze).', 403);
    // Ändern einer Einzelbuchung braucht dasselbe Recht wie PUT /bookings/:id (sonst reicht „Belegung ansehen“ zum Verlegen)
    if (x.action !== 'cancel' && b0.type === 'buchung' && !b0.series_id && !may(req, 'buchung_buchen')) return bad(res, 'Für andere buchen und Buchungen ändern darf nur, wer das Recht „Für andere buchen“ hat.', 403);
    if (x.action !== 'cancel' && gast.isGuest(b0)) return bad(res, 'Gastbuchungen lassen sich nicht ändern – der Gast hat genau diese Zeit bezahlt. Bei Bedarf stornieren: Der Gast bekommt sein Geld zurück (Plätze › Gäste).');
    if (x.action !== 'cancel' && x.fields && x.fields.label_id != null && int(x.fields.label_id) !== b0.label_id) {
      const label = labelRow(int(x.fields.label_id));
      if (label && !labelForUser(req, label)) return bad(res, `Die Buchungsart „${label.name}“ dürfen nur bestimmte Personen verwenden.`, 403);
    }
    try {
      if (x.action === 'cancel') {
        const n = await scopeCancel(b0, scope, uname(req), txt(x.reason, 160));
        ctx.audit(req.user, 'Serie: Termine storniert (Verwaltung)', `${b0.title || '#' + b0.id} · ${({ one: 'nur dieser', following: 'dieser und folgende', all: 'alle kommenden' })[scope]} · ${n} ${n === 1 ? 'Termin' : 'Termine'}`);
        return res.json({ ok: true, cancelled: n });
      }
      const f = x.fields || {};
      const r = await scopeEdit(b0, scope, f, { by: uname(req), force: Boolean(x.force), preview: Boolean(x.preview), admin: true });
      if (!x.preview) ctx.audit(req.user, 'Serie: Termine geändert (Verwaltung)', `${b0.title || '#' + b0.id} · ${({ one: 'nur dieser', following: 'dieser und folgende', all: 'alle kommenden' })[scope]} · ${r.changed} geändert${r.skipped.length ? `, ${r.skipped.length} ausgelassen` : ''}${r.cancelled ? `, ${r.cancelled} storniert` : ''}`);
      res.json({ ok: true, ...r });
    } catch (e) { res.status(e.status || 400).json({ error: e.message, ...(e.data || {}) }); }
  }));
  /* Platzcode einer Buchung ansehen (z. B. für eine Mannschaft ohne App) – nur mit Buchungs- bzw. Serienrecht, jedes Ansehen steht im Protokoll */
  admin.get('/bookings/:id/code', need('buchung_buchen', 'buchung_serien'), (req, res) => {
    const b = db.prepare("SELECT * FROM bk_booking WHERE id = ? AND status = 'aktiv'").get(int(req.params.id));
    if (!b) return bad(res, 'Diese Buchung gibt es nicht (mehr).', 404);
    const v = pc.view(b); if (!v) return bad(res, 'Für diese Buchung gibt es keinen Platzcode (dem Platz sind keine Tore zugeordnet).', 404);
    if (v.code) ctx.audit(req.user, 'Plätze: Platzcode angesehen', `${(resource(b.resource_id) || {}).name || ''} ${deD(b.date)} ${b.start}–${b.end}`);
    res.json(v);
  });
  admin.post('/bookings/:id/cancel', P, ar(async (req, res) => {
    const b = db.prepare("SELECT * FROM bk_booking WHERE id = ? AND status = 'aktiv'").get(int(req.params.id));
    if (!b) return bad(res, 'Nicht gefunden.', 404);
    if (b.type === 'sperre' ? !(may(req, 'buchung_serien') || may(req, 'buchung_stornieren')) : !may(req, 'buchung_stornieren')) return bad(res, 'Buchungen stornieren darf nur, wer das Recht „Stornieren“ (Modul Plätze) hat.', 403);
    const reason = txt((req.body || {}).reason, 160);
    await cancel(b, uname(req), reason);
    if (b.type === 'buchung' && (req.body || {}).notify !== false) mailPlayers(b, 'storno', { reason, toBooker: true });
    ctx.audit(req.user, 'Buchung storniert (Verwaltung)', `#${b.id} ${b.date} ${b.start}${reason ? ' – ' + reason : ''}`);
    res.json({ ok: true });
  }));

  /* ---------- Buchungsprotokoll: alle Buchungen eines Jahres (auch stornierte), filterbar, als CSV ---------- */
  const logRows = q => {
    const y = Math.max(2000, Math.min(2100, int(q.year) || Number(today().slice(0, 4))));
    const w = ['b.date BETWEEN ? AND ?'], a = [`${y}-01-01`, `${y}-12-31`];
    if (int(q.resource)) { w.push('b.resource_id = ?'); a.push(int(q.resource)); }
    const f = String(q.f || 'alle');
    if (f === 'storniert') w.push("b.status = 'storniert'"); else if (q.cancelled !== '1' && f !== 'alle') w.push("b.status = 'aktiv'");
    if (f === 'mitglieder') w.push("b.type = 'buchung' AND b.member_id IS NOT NULL AND b.label_id IS NULL");
    if (f === 'gast') w.push("b.guests NOT IN ('[]', '')");
    if (f === 'label') w.push('b.label_id IS NOT NULL');
    if (f === 'sperre') w.push("b.type = 'sperre'");
    const order = q.sort === 'eingetragen' ? 'b.created_at DESC, b.id DESC' : 'b.date DESC, b.start DESC, b.id DESC';
    const now = `${today()} ${hhmm(nowMin())}`, lk = lookups();
    let rows = db.prepare(`SELECT b.*, r.name AS rname FROM bk_booking b JOIN bk_resource r ON r.id = b.resource_id WHERE ${w.join(' AND ')} ORDER BY ${order} LIMIT 5000`).all(...a).map(b => {
      const lab = lk.label(b.label_id), partners = J(b.partners, []), guests = normGuests(J(b.guests, []));
      const people = [b.member_id, ...partners].filter(Boolean).map(id => ({ id, name: lastFirst(lk.name(id)), ph: photos.version(lk.member(id), 'buchung') }));
      return { id: b.id, date: b.date, start: b.start, end: b.end, type: b.type, resource: b.rname, resource_id: b.resource_id, label: lab ? { name: lab.name, color: lab.color } : null, title: b.title,
        people, guests: guests.map(g => g.name + (g.partner ? ' (Partnerverein)' : '')), fee_cents: b.fee_cents, source: b.source, created_by: b.created_by, created_at: b.created_at,
        status: b.status === 'storniert' ? 'storniert' : `${b.date} ${b.end}` <= now ? 'abgeschlossen' : `${b.date} ${b.start}` <= now ? 'laeuft' : 'anstehend',
        cancelled_at: b.cancelled_at, cancelled_by: b.cancelled_by, cancel_reason: b.cancel_reason, series_id: b.series_id };
    });
    const t = String(q.q || '').trim().toLowerCase();
    if (t) rows = rows.filter(r => [r.resource, r.title, r.label && r.label.name, r.created_by, ...r.people.map(p => p.name), ...r.guests].filter(Boolean).join(' ').toLowerCase().includes(t));
    return { year: y, rows };
  };
  admin.get('/log', P, (req, res) => {
    const { year, rows } = logRows(req.query);
    res.json({ year, total: rows.length, rows: rows.slice(0, Math.max(1, Math.min(1500, int(req.query.n) || 200))),   // seitenweise: ?n= Zeilen (Standard 200), „Weitere anzeigen“ holt mehr
       years: [...new Set([Number(today().slice(0, 4)), ...db.prepare('SELECT DISTINCT substr(date,1,4) y FROM bk_booking').all().map(r => +r.y)])].sort((a, b) => b - a) });
  });
  admin.get('/log.csv', P, (req, res) => {
    const { year, rows } = logRows(req.query);
    // Zellen, die Excel als Formel auswerten würde (=, +, -, @, Tab, CR am Anfang – z. B. aus Gastnamen), mit ' entschärfen
    const q = v => { let s = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
    const ST = { storniert: 'storniert', abgeschlossen: 'abgeschlossen', laeuft: 'läuft', anstehend: 'anstehend' };
    const out = ['Datum;Von;Bis;Platz;Art;Buchungsart;Titel;Spieler;Gäste;Gebühr;Status;Storniert von;Grund;Eingetragen;Quelle;Von wem'].concat(rows.map(r => [deD(r.date), r.start, r.end, r.resource, TYPE[r.type], r.label ? r.label.name : '', r.title || '', r.people.map(p => p.name).join(' / '), r.guests.join(' / '),
      r.fee_cents ? (r.fee_cents / 100).toFixed(2).replace('.', ',') : '', ST[r.status], r.cancelled_by || '', r.cancel_reason || '', r.created_at, r.source, r.created_by || ''].map(q).join(';')));
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="buchungsprotokoll-${year}.csv"` }).send('\ufeff' + out.join('\r\n'));
  });

  /* ---------- Auswertung (Dashboard): Auslastung je Platz und gesamt ---------- */
  admin.get('/stats', P, (req, res) => {
    const y = Math.max(2000, Math.min(2100, int(req.query.year) || Number(today().slice(0, 4))));
    const all = resources(true).filter(r => r.kind === 'platz');
    const sel = req.query.resource ? all.filter(r => r.id === int(req.query.resource)) : all;
    const ids = sel.map(r => r.id);
    const t0 = today(), look = lookups();
    const calc = yy => {
      const from = `${yy}-01-01`, to = `${yy}-12-31`;
      const rows = ids.length ? db.prepare(`SELECT * FROM bk_booking WHERE date BETWEEN ? AND ? AND type != 'sperre' AND resource_id IN (${ids.map(() => '?').join(',')})`).all(from, to, ...ids) : [];
      const act = rows.filter(b => b.status === 'aktiv'), can = rows.filter(b => b.status === 'storniert' && b.type === 'buchung');
      const mins = b => Math.max(0, tm(b.end) - tm(b.start));
      // verfügbare Zeit: Öffnungszeiten an buchbaren Tagen, im laufenden Jahr bis heute; Sperren abziehen
      const until = yy === Number(t0.slice(0, 4)) ? t0 : to;
      let avail = 0;
      const lockRows = ids.length ? db.prepare(`SELECT resource_id, start, end FROM bk_booking WHERE type = 'sperre' AND status = 'aktiv' AND date BETWEEN ? AND ? AND resource_id IN (${ids.map(() => '?').join(',')})`).all(from, until, ...ids) : [];
      const perRes = sel.map(r => {
        let a = 0;
        if (from <= until) for (let d = from; d <= until; d = addDays(d, 1)) if (String(r.days).includes(String(isoDow(d)))) a += tm(r.open_to) - tm(r.open_from);
        const locks = lockRows.filter(b => b.resource_id === r.id).reduce((x, b) => x + Math.max(0, tm(b.end) - tm(b.start)), 0);
        a = Math.max(0, a - locks); avail += a;
        const used = act.filter(b => b.resource_id === r.id && b.date <= until).reduce((x, b) => x + mins(b), 0);
        const all2 = act.filter(b => b.resource_id === r.id).reduce((x, b) => x + mins(b), 0);
        return { id: r.id, name: r.name, area: r.area, minutes: all2, used, avail: a, rate: a ? used / a : 0, count: act.filter(b => b.resource_id === r.id).length };
      });
      const usedAll = perRes.reduce((x, r) => x + r.used, 0);
      const month = Array.from({ length: 12 }, (_, i) => act.filter(b => +b.date.slice(5, 7) === i + 1).reduce((x, b) => x + mins(b), 0));
      const monthCount = Array.from({ length: 12 }, (_, i) => act.filter(b => +b.date.slice(5, 7) === i + 1).length);
      const monthCan = Array.from({ length: 12 }, (_, i) => can.filter(b => +b.date.slice(5, 7) === i + 1).length);
      const players = new Set(); act.forEach(b => { if (b.member_id) players.add(b.member_id); J(b.partners, []).forEach(x => players.add(x)); });
      return { from, to, until, act, can, mins, perRes, avail, usedAll, month, monthCount, monthCan, players: players.size,
        guests: act.filter(b => normGuests(J(b.guests, [])).length).length, labeled: act.filter(b => b.label_id).length, minutes: act.reduce((x, b) => x + mins(b), 0) };
    };
    const c = calc(y), p = calc(y - 1);
    // Kalender: Minuten je Tag
    const days = {}; c.act.forEach(b => { days[b.date] = (days[b.date] || 0) + c.mins(b); });
    // Wochentag × Stunde: belegte Stunden (anteilig)
    const grid = Array.from({ length: 7 }, () => Array(24).fill(0));
    c.act.forEach(b => { const d = isoDow(b.date) - 1, s0 = tm(b.start), e0 = tm(b.end); for (let h = Math.floor(s0 / 60); h * 60 < e0; h++) { const ov = Math.min(e0, (h + 1) * 60) - Math.max(s0, h * 60); if (ov > 0 && h < 24) grid[d][h] += ov / 60; } });
    const lo = sel.length ? Math.min(...sel.map(r => tm(r.open_from))) : 8 * 60, hi = sel.length ? Math.max(...sel.map(r => tm(r.open_to))) : 22 * 60;
    // nach Art: Buchungsart, Mitgliederbuchung, Serie ohne Buchungsart
    const kinds = new Map();
    c.act.forEach(b => { const l = look.label(b.label_id); const k = l ? l.name : b.type === 'serie' ? 'Serie ohne Buchungsart' : 'Mitgliederbuchung'; const v = kinds.get(k) || { name: k, color: l ? l.color : b.type === 'serie' ? '#7a7f87' : null, minutes: 0, count: 0 }; v.minutes += c.mins(b); v.count++; kinds.set(k, v); });
    // Sperren als eigene Art (Platzpflege, Turniere …)
    if (ids.length) { const lk = db.prepare(`SELECT * FROM bk_booking WHERE date BETWEEN ? AND ? AND type = 'sperre' AND status = 'aktiv' AND resource_id IN (${ids.map(() => '?').join(',')})`).all(c.from, c.to, ...ids);
      for (const b of lk) { const l = look.label(b.label_id); const k = l ? l.name : 'Gesperrt'; const v = kinds.get(k) || { name: k, color: l ? l.color : '#b0b4ba', minutes: 0, count: 0, lock: !l }; v.minutes += c.mins(b); v.count++; kinds.set(k, v); } }
    // Wer spielt am meisten? (Bucher und Mitspieler, Stunden)
    const pm = new Map(); c.act.filter(b => b.type === 'buchung').forEach(b => { for (const id of [b.member_id, ...J(b.partners, [])].filter(Boolean)) pm.set(id, (pm.get(id) || 0) + c.mins(b)); });
    const top = [...pm.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([id, m]) => ({ name: lastFirst(look.name(id)), minutes: m }));
    const app = c.act.filter(b => b.type === 'buchung' && b.source !== 'verwaltung' && b.created_at);
    const lead = app.length ? app.reduce((x, b) => x + Math.max(0, (Date.parse(b.date + 'T' + b.start) - Date.parse(String(b.created_at).replace(' ', 'T'))) / 86400000), 0) / app.length : null;
    const pick = x => ({ minutes: x.minutes, count: x.act.length, cancelled: x.can.length, rate: x.avail ? x.usedAll / x.avail : 0, players: x.players, guests: x.guests, labeled: x.labeled, month: x.month, monthCount: x.monthCount, monthCan: x.monthCan });
    res.json({ year: y, years: [...new Set([Number(t0.slice(0, 4)), ...db.prepare("SELECT DISTINCT substr(date,1,4) y FROM bk_booking").all().map(r => +r.y)])].sort((a, b) => b - a),
      resources: all.map(r => ({ id: r.id, name: r.name })), resource: req.query.resource ? int(req.query.resource) : null, until: c.until,
      cur: pick(c), prev: pick(p), perRes: c.perRes.map(r => ({ ...r, prevRate: (p.perRes.find(x => x.id === r.id) || {}).rate || 0 })), days, grid, hours: [Math.floor(lo / 60), Math.ceil(hi / 60)],
      kinds: [...kinds.values()].sort((a, b) => b.minutes - a.minutes), top, lead });
  });

  /* ---------- Plätze & Geräte ---------- */
  const resInput = (b, cur = {}) => {
    const g = k => (b[k] !== undefined ? b[k] : cur[k]);
    const v = { kind: g('kind') === 'artikel' ? 'artikel' : 'platz', name: txt(g('name'), 60), area: txt(g('area'), 40) || null, note: txt(g('note'), 200) || null,
      days: [...new Set(String(g('days') || '').replace(/[^1-7]/g, '').split(''))].sort().join(''), open_from: String(g('open_from') || ''), open_to: String(g('open_to') || ''),
      slot_min: int(g('slot_min')), max_min: int(g('max_min')), quantity: Math.max(1, Math.min(99, int(g('quantity')) || 1)),
      guest_fee_cents: g('guest_fee_cents') === null || g('guest_fee_cents') === '' || g('guest_fee_cents') === undefined ? null : Math.max(0, Math.min(100000, int(g('guest_fee_cents')))),
      active: g('active') === undefined ? 1 : (g('active') ? 1 : 0), sort: int(g('sort')) || 100,
      department_id: int(g('department_id')) || null, outsiders: g('outsiders') === 'gesperrt' ? 'gesperrt' : 'gebuehr', outsider_fee_cents: Math.max(0, Math.min(100000, int(g('outsider_fee_cents')))),
      // Mitspieler-Pflicht und Allein-Training nur bei Plätzen, „als Mitspieler buchbar“ nur bei Geräten
      partner_required: g('kind') === 'artikel' ? 0 : (g('partner_required') ? 1 : 0), solo_label: g('kind') === 'artikel' ? null : (txt(g('solo_label'), 30) || null), as_partner: g('kind') === 'artikel' && g('as_partner') ? 1 : 0 };
    { const d = pc.doorsInput(b.code_doors); if (d !== undefined && v.kind === 'platz') v.code_doors = d; }   // Tore für den Platzcode (Modul Zugang)
    if (v.department_id && !departments().some(d => d.id === v.department_id)) return { error: 'Diese Abteilung gibt es nicht.' };
    if (v.name.length < 2) return { error: 'Bitte einen Namen eintragen (z. B. „Platz 1“).' };
    if (!v.days) return { error: 'Bitte mindestens einen Wochentag wählen.' };
    if (!isTime(v.open_from) || !isTime(v.open_to) || tm(v.open_to) <= tm(v.open_from)) return { error: 'Bitte die Buchungszeiten prüfen (von … bis …).' };
    if (![15, 30, 45, 60, 90, 120].includes(v.slot_min)) return { error: 'Das Zeitraster ist 15, 30, 45, 60, 90 oder 120 Minuten.' };
    if (v.max_min < v.slot_min || v.max_min % v.slot_min || v.max_min > 24 * 60) return { error: 'Die Höchstdauer muss ein Vielfaches des Rasters sein.' };
    if ((tm(v.open_to) - tm(v.open_from)) % v.slot_min) return { error: 'Die Buchungszeit muss ins Raster passen (z. B. 08:00–22:00 bei 60 Minuten).' };
    return { v };
  };
  admin.get('/resources', P, (req, res) => res.json(resources(true).map(r => ({ ...r, future: db.prepare("SELECT COUNT(*) n FROM bk_booking WHERE resource_id = ? AND status = 'aktiv' AND date >= ?").get(r.id, today()).n }))));
  /** Reihenfolge (Belegungsplan, App, Tablet): ids in der gewünschten Reihenfolge */
  admin.put('/resources/order', PE, (req, res) => {
    const ids = (Array.isArray((req.body || {}).ids) ? req.body.ids : []).map(Number).filter(Number.isInteger);
    const all = resources(true).map(r => r.id);
    if (!ids.length || ids.some(id => !all.includes(id))) return bad(res, 'Unbekannter Platz oder unbekanntes Gerät.');
    const order = [...new Set(ids), ...all.filter(id => !ids.includes(id))];
    const up = db.prepare('UPDATE bk_resource SET sort = ? WHERE id = ?');
    db.transaction(() => order.forEach((id, i) => up.run((i + 1) * 10, id)))();
    ctx.audit(req.user, 'Plätze: Reihenfolge der Plätze geändert', order.map(id => (resource(id) || {}).name).join(', '));
    res.json({ ok: true });
  });
  /** Tore für den Platzcode geändert? Nur mit dem Recht „Zugang“ (sonst könnte das Buchungsrecht ein fremdes Tor freigeben) – Protokoll und Warnung */
  const codeDoorsChanged = (req, res, cur, v) => {
    if (v.code_doors === undefined || v.code_doors === ((cur && cur.code_doors) || '[]')) { delete v.code_doors; return false; }
    if (!req.user.perms.includes('zugang')) { bad(res, 'Die Tore für den Platzcode darf nur ändern, wer auch das Recht „Zugang einrichten“ hat.', 403); return null; }
    return true;
  };
  const codeDoorsTold = (req, name, before, after) => {
    const t = `${name}: ${pc.doorNames(before)} → ${pc.doorNames(after)}`;
    ctx.audit(req.user, 'Plätze: Tore für den Platzcode geändert', t);
    ctx.securityAlert('tore', `Im Modul Plätze wurden die Tore für den Platzcode geändert (von ${uname(req)}): ${t}. War das so geplant? Sonst bitte in der Verwaltung prüfen.`, { key: name });
  };
  admin.post('/resources', PE, (req, res) => {
    const r = resInput(req.body || {}); if (r.error) return bad(res, r.error);
    const dc = codeDoorsChanged(req, res, null, r.v); if (dc === null) return;
    if ((req.body || {}).sort === undefined) r.v.sort = (db.prepare('SELECT MAX(sort) AS m FROM bk_resource WHERE deleted = 0').get().m || 0) + 10;   // neue ans Ende
    const k = Object.keys(r.v);
    const id = Number(db.prepare(`INSERT INTO bk_resource(${k.join(',')}) VALUES (${k.map(() => '?').join(',')})`).run(...k.map(x => r.v[x])).lastInsertRowid);
    ctx.audit(req.user, 'Plätze: angelegt', r.v.name); if (dc) codeDoorsTold(req, r.v.name, '[]', r.v.code_doors); res.json({ id });
  });
  admin.put('/resources/:id', PE, (req, res) => {
    const cur = resource(req.params.id); if (!cur || cur.deleted) return bad(res, 'Nicht gefunden.', 404);
    const r = resInput(req.body || {}, cur); if (r.error) return bad(res, r.error);
    const dc = codeDoorsChanged(req, res, cur, r.v); if (dc === null) return;
    const k = Object.keys(r.v);
    db.prepare(`UPDATE bk_resource SET ${k.map(x => `${x} = ?`).join(', ')} WHERE id = ?`).run(...k.map(x => r.v[x]), cur.id);
    if (dc) codeDoorsTold(req, r.v.name, cur.code_doors, r.v.code_doors);
    { const lesbar = x => ({ ...x, department_id: x.department_id ? deptName(x.department_id) : null, outsiders: x.outsiders === 'gesperrt' ? 'dürfen nicht buchen' : 'buchen mit Platzgebühr' });
      const d = ctx.auditDiff({ name: 'Name', active: ['Buchbar', 'bool'], open_from: 'Von', open_to: 'Bis', guest_fee_cents: ['Gastgebühr', 'euro'], department_id: 'Gehört der Abteilung', outsiders: 'Andere Mitglieder', outsider_fee_cents: ['Platzgebühr', 'euro'] }, lesbar(cur), lesbar(r.v));
      if (d) ctx.audit(req.user, 'Plätze: Platz geändert', `${cur.name}: ${d}`); }
    res.json({ ok: true });
  });
  admin.delete('/resources/:id', PE, (req, res) => {
    const cur = resource(req.params.id); if (!cur || cur.deleted) return bad(res, 'Nicht gefunden.', 404);
    // Nur kommende Buchungen (auch Serien und Sperren) verhindern das Löschen
    const d = today(), t = hhmm(nowMin());
    const fut = db.prepare("SELECT COUNT(*) AS n, MIN(date || ' ' || start) AS first FROM bk_booking WHERE resource_id = ? AND status = 'aktiv' AND (date > ? OR (date = ? AND end > ?))").get(cur.id, d, d, t);
    if (fut.n) return bad(res, `„${cur.name}“ hat noch ${fut.n} kommende ${fut.n === 1 ? 'Buchung' : 'Buchungen'} (nächste am ${deD(fut.first.slice(0, 10))} um ${fut.first.slice(11)} Uhr) – erst stornieren oder verlegen, oder auf „inaktiv“ setzen.`, 409);
    db.prepare('DELETE FROM bk_wait WHERE resource_id = ?').run(cur.id);
    if (db.prepare('SELECT 1 FROM bk_booking WHERE resource_id = ?').get(cur.id)) {
      db.prepare('UPDATE bk_resource SET deleted = 1, active = 0 WHERE id = ?').run(cur.id);   // vergangene Buchungen bleiben in Protokoll und Auswertung
    } else db.prepare('DELETE FROM bk_resource WHERE id = ?').run(cur.id);
    ctx.audit(req.user, 'Plätze: Platz/Gerät gelöscht', cur.name);
    res.json({ ok: true });
  });

  /* ---------- Serien & Sperren (wöchentlich, Zeitraum) ---------- */
  admin.get('/series', P, (req, res) => res.json(db.prepare('SELECT * FROM bk_series ORDER BY active DESC, to_date DESC, id DESC').all().map(x => ({ ...x, resources: J(x.resources, []), label: labelOf(x.label_id), rule: ruleOf(x), rule_text: ruleText(x),
    games: ruleOf(x).freq === 'import' ? db.prepare("SELECT COUNT(DISTINCT ext_key) n FROM bk_booking WHERE series_id = ? AND status = 'aktiv' AND date >= ?").get(x.id, today()).n : null,
    member: x.member_id ? nameOf(x.member_id) : null, count: db.prepare("SELECT COUNT(*) n FROM bk_booking WHERE series_id = ? AND status = 'aktiv' AND date >= ?").get(x.id, today()).n }))));
  /* ---------- Wiederholungsregel einer Serie ----------
     { freq: 'daily'|'weekly'|'monthly'|'import', interval: 1…12, monthly: 'day'|'nth' } – Wochentage stehen weiter in sx.weekdays.
     Ohne Regel (Serien bis 3.19): wöchentlich an den Wochentagen. */
  const ruleOf = sx => { const r = J(sx.rule, null) || {}; return { freq: ['daily', 'weekly', 'monthly', 'import'].includes(r.freq) ? r.freq : 'weekly', interval: Math.max(1, Math.min(12, int(r.interval) || 1)), monthly: r.monthly === 'nth' ? 'nth' : 'day' }; };
  function ruleInput(b, fromDate) {
    const freq = ['daily', 'weekly', 'monthly'].includes(b.freq) ? b.freq : 'weekly';
    const interval = Math.max(1, Math.min(12, int(b.interval) || 1));
    const rule = { freq, interval, monthly: b.monthly === 'nth' ? 'nth' : 'day' };
    let weekdays = [...new Set(String(b.weekdays || '').replace(/[^1-7]/g, '').split(''))].sort().join('');
    if (freq !== 'weekly' || !weekdays) weekdays = freq === 'weekly' && !weekdays ? '' : String(isoDow(fromDate));
    return { rule, weekdays };
  }
  const WDLONG = ['', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
  const nthOf = d => { const day = +d.slice(8, 10); const n = Math.ceil(day / 7); const last = +addDays(d, 7).slice(5, 7) !== +d.slice(5, 7); return { n, last }; };
  /** Text wie „jeden Di, Do“, „alle 2 Wochen Di“, „täglich“, „monatlich am 15.“, „monatlich am 2. Dienstag“ */
  function ruleText(sx) {
    const r = ruleOf(sx), wd = String(sx.weekdays || '').split('').filter(Boolean).map(d => WD[+d]).join(', ');
    if (r.freq === 'import') return 'Spielplan';
    if (r.freq === 'daily') return r.interval === 1 ? 'täglich' : `alle ${r.interval} Tage`;
    if (r.freq === 'monthly') {
      const k = r.interval === 1 ? 'monatlich' : `alle ${r.interval} Monate`;
      if (r.monthly === 'nth') { const { n } = nthOf(sx.from_date); return `${k} am ${n >= 5 ? 'letzten' : n + '.'} ${WDLONG[isoDow(sx.from_date)]}`; }
      return `${k} am ${+sx.from_date.slice(8, 10)}.`;
    }
    return r.interval === 1 ? `jeden ${wd}` : `alle ${r.interval} Wochen ${wd}`;
  }
  function seriesDays(sx) {
    const out = [], r = ruleOf(sx), wd = String(sx.weekdays || ''), f = sx.from_date;
    if (r.freq === 'import') return out;
    const monday = d => addDays(d, 1 - isoDow(d));
    const dayNo = d => Math.round(Date.parse(d + 'T12:00:00Z') / 86400000);
    const w0 = dayNo(monday(f)), d0 = dayNo(f);
    const { n: nth } = nthOf(f), dow0 = isoDow(f), dom0 = +f.slice(8, 10), m0 = +f.slice(0, 4) * 12 + +f.slice(5, 7) - 1;
    for (let d = f, i = 0; d <= sx.to_date && i < 800; d = addDays(d, 1), i++) {
      if (r.freq === 'daily') { if ((dayNo(d) - d0) % r.interval === 0) out.push(d); continue; }
      if (r.freq === 'weekly') { if (wd.includes(String(isoDow(d))) && Math.round((dayNo(monday(d)) - w0) / 7) % r.interval === 0) out.push(d); continue; }
      const m = +d.slice(0, 4) * 12 + +d.slice(5, 7) - 1;
      if ((m - m0) % r.interval !== 0) continue;
      if (r.monthly === 'day') { if (+d.slice(8, 10) === dom0) out.push(d); continue; }
      if (isoDow(d) !== dow0) continue;
      const x = nthOf(d);
      if (nth >= 5 ? x.last : x.n === nth) out.push(d);
    }
    return out;
  }
  /* ---------- Spielplan-Import (Verband): einfügen, CSV/Excel oder .ics → Vereinstermine (Sperren) je Mannschaft ----------
     Wiederholter Import erkennt Spiele am Schlüssel (Mannschaft + Heim + Gast) und verschiebt sie bei Verlegung, statt doppelt zu buchen. */
  const IMP = ctx.require('./spielplan');   // Spielplan-Leser (Kern)
  const impKey = g => `imp:${IMP.norm(g.teamBase || g.team)}:${IMP.norm(g.home)}:${IMP.norm(g.guest)}`;
  const impTeams = () => { try { return JSON.parse(S('import_teams', '{}')) || {}; } catch (e) { return {}; } };
  /** Vorschlag je Mannschaft: 2er → 1 Platz 3 Std., 4er → 2 Plätze 4 Std., 6er → 3 Plätze 5 Std. (sonst 2 Plätze, 3 Std.) */
  function teamDefault(team, size) {
    const saved = impTeams()[IMP.norm(team) || '_'];
    const courts = resources().filter(r => r.kind === 'platz');
    if (saved) return { resources: saved.resources.filter(id => courts.some(r => r.id === id)), hours: saved.hours };
    const n = size ? Math.max(1, Math.min(courts.length, Math.ceil(size / 2))) : Math.min(2, courts.length);
    return { resources: courts.slice(0, n).map(r => r.id), hours: size === 2 ? 3 : size === 6 ? 5 : size === 4 ? 4 : 3 };
  }
  const futureByKey = key => db.prepare("SELECT * FROM bk_booking WHERE ext_key = ? AND status = 'aktiv' AND date >= ? ORDER BY date, resource_id").all(key, today());
  admin.post('/import/parse', PS, ar(async (req, res) => {
    const b = req.body || {};
    let parsed; try { parsed = await IMP.parse(b); } catch (e) { return bad(res, e.message); }
    const club = txt(b.club, 80) || S('import_club', '') || IMP.guessClub(parsed.games) || ctx.getSetting('club_name', '');
    IMP.numberTeams(parsed.games, club);   // „Herren 30 2“: zweite Mannschaft getrennt
    const d0 = today(), teams = {};
    const games = parsed.games.map(g => {
      const key = impKey(g), home = IMP.isHomeGame(g, club), ex = futureByKey(key);
      const t = g.team || '–';
      if (!teams[t]) teams[t] = { team: t, size: g.size, count: 0, ...teamDefault(g.team, g.size) };
      teams[t].count++;
      const same = ex.length && ex[0].date === g.date && ex[0].start === g.start;
      return { ...g, key, isHome: home, past: g.date < d0, noTime: !g.start, status: !ex.length ? 'neu' : same ? 'vorhanden' : 'verlegt', was: ex.length && !same ? { date: ex[0].date, start: ex[0].start } : null };
    });
    res.json({ club, games, skipped: parsed.skipped.slice(0, 30), teams: Object.values(teams), courts: resources().filter(r => r.kind === 'platz').map(r => ({ id: r.id, name: r.name })) });
  }));
  /** Spielplan übernehmen (Heimspiele als Platzbelegung) – von der Verwaltung und vom Spielbetrieb (Hook) genutzt → { status, body } */
  async function applyImport(b, user) {
    const d0 = today();
    const label = b.label_id ? labelOf(int(b.label_id)) : null;
    const teamCfg = b.teams && typeof b.teams === 'object' ? b.teams : {};
    const plan = [], problems = [], moved2 = [];
    if (Array.isArray(b.games)) IMP.numberTeams(b.games, b.club || S('import_club', '') || ctx.getSetting('club_name', ''));
    // Spiele zur gleichen Zeit (z. B. Damen und Herren am Sonntag um 9): Plätze nicht doppelt vergeben – die spätere Mannschaft bekommt freie andere Plätze
    const taken = [];   // { id, date, s, e }
    const courtsAll = resources().filter(r => r.kind === 'platz');
    const overlapsTaken = (rid, date, s, e) => taken.some(t => t.id === rid && t.date === date && t.s < e && t.e > s);
    const gamesIn = (Array.isArray(b.games) ? b.games : []).slice(0, 500).slice().sort((a, c) => String(a.date).localeCompare(String(c.date)) || String(a.start).localeCompare(String(c.start)));
    for (const g0 of gamesIn) {
      const g = { date: String(g0.date || ''), start: String(g0.start || ''), team: txt(g0.team, 40), teamBase: g0.teamBase ? txt(g0.teamBase, 40) : null, home: txt(g0.home, 80), guest: txt(g0.guest, 80), league: txt(g0.league, 80), minutes: int(g0.minutes) || 0 };
      if (!isDate(g.date) || g.date < d0) { problems.push(`${g.home} – ${g.guest}: liegt in der Vergangenheit`); continue; }
      if (tm(g.start) == null) { problems.push(`${deD(g.date)} ${g.home} – ${g.guest}: keine Uhrzeit`); continue; }
      const tc = teamCfg[g.team || '–'] || {};
      let rs = [...new Set((Array.isArray(tc.resources) ? tc.resources : []).map(Number))].map(resource).filter(r => r && !r.deleted && r.kind === 'platz');
      if (!rs.length) { problems.push(`${g.team || 'Mannschaft'}: keine Plätze gewählt`); continue; }
      const hours = Math.max(1, Math.min(12, Number(tc.hours) || 4));
      const s = tm(g.start), e = Math.min(24 * 60, s + (g.minutes || hours * 60));
      if (rs.some(r => overlapsTaken(r.id, g.date, s, e))) {
        const alt = courtsAll.filter(r => !overlapsTaken(r.id, g.date, s, e)).sort((a, c) => (rs.some(x => x.id === a.id) ? -1 : 0) - (rs.some(x => x.id === c.id) ? -1 : 0)).slice(0, rs.length);
        if (alt.length < rs.length) { problems.push(`${deD(g.date)} ${g.start} ${g.team || ''}: nicht genug freie Plätze (gleichzeitig mit einem anderen Spiel)`); continue; }
        moved2.push(`${deD(g.date)} ${g.start} ${g.team || 'Spiel'} → ${alt.map(r => r.name).join(', ')}`);
        rs = alt;
      }
      for (const r of rs) taken.push({ id: r.id, date: g.date, s, e });
      const key = impKey(g), ex = futureByKey(key);
      const club = txt(b.club, 80) || '';
      const opp = club && IMP.norm(g.home).includes(IMP.norm(club)) ? g.guest : club && IMP.norm(g.guest).includes(IMP.norm(club)) ? g.home : `${g.home} – ${g.guest}`;
      const title = txt(`${g.team ? g.team + ' gegen ' : 'Spiel gegen '}${opp}`, 80);
      const sameSlot = ex.length && ex.every(x => x.date === g.date && x.start === hhmm(s) && x.end === hhmm(e)) && ex.length === rs.length && rs.every(r => ex.some(x => x.resource_id === r.id));
      const exIds = new Set(ex.map(x => x.id));
      const clash = sameSlot ? [] : rs.flatMap(r => db.prepare("SELECT * FROM bk_booking WHERE resource_id = ? AND date = ? AND status = 'aktiv' AND start < ? AND end > ?").all(r.id, g.date, hhmm(e), hhmm(s)).filter(c => !exIds.has(c.id) && c.ext_key !== key));
      plan.push({ g, rs, s, e, key, ex, title, status: !ex.length ? 'neu' : sameSlot ? 'vorhanden' : 'verlegt', clash });
    }
    const clashes = plan.filter(p => p.clash.length).map(p => ({ date: p.g.date, start: p.g.start, title: p.title, items: p.clash.map(c => bview(c, { full: true })) }));
    const sum = { neu: plan.filter(p => p.status === 'neu').length, verlegt: plan.filter(p => p.status === 'verlegt').length, vorhanden: plan.filter(p => p.status === 'vorhanden').length, problems, reassigned: moved2, clash: clashes };
    if (b.preview) return { status: 200, body: sum };
    const memberClash = clashes.reduce((n, c) => n + c.items.filter(x => x.type !== 'sperre').length, 0);
    if (memberClash && !b.force) return { status: 409, body: { error: `${memberClash} bestehende Buchung(en) liegen zu Spielzeiten und würden storniert.`, ...sum } };
    const by = user.name || user.username || String(user), toCancel = [];
    // je Mannschaft eine Serie „Spielplan <Mannschaft>“ (Typ Sperre) – damit lassen sich alle Spiele einer Mannschaft gemeinsam ändern oder entfernen
    const seriesFor = (team, rs, dates) => {
      const title = `Spielplan ${team || 'Verein'}`;
      let sx = db.prepare("SELECT * FROM bk_series WHERE type = 'sperre' AND active = 1 AND title = ? AND rule LIKE '%\"import\"%'").get(title);
      const from = dates.reduce((a, c) => (c < a ? c : a)), to = dates.reduce((a, c) => (c > a ? c : a));
      if (!sx) {
        const id = Number(db.prepare("INSERT INTO bk_series(type, title, resources, weekdays, start, end, from_date, to_date, note, label_id, rule, created_by) VALUES ('sperre', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
          .run(title, JSON.stringify(rs.map(r => r.id)), String(isoDow(from)), '00:00', '24:00', from, to, 'aus dem Spielplan-Import', label ? label.id : null, JSON.stringify({ freq: 'import', interval: 1 }), by).lastInsertRowid);
        return id;
      }
      db.prepare('UPDATE bk_series SET from_date = MIN(from_date, ?), to_date = MAX(to_date, ?), resources = ? WHERE id = ?').run(from, to, JSON.stringify([...new Set([...J(sx.resources, []), ...rs.map(r => r.id)])]), sx.id);
      return sx.id;
    };
    const byTeam = {};
    for (const p of plan) (byTeam[p.g.team || '–'] = byTeam[p.g.team || '–'] || []).push(p);
    let made = 0, moved = 0;
    db.transaction(() => {
      for (const [team, ps] of Object.entries(byTeam)) {
        const sid = seriesFor(team === '–' ? '' : team, [...new Map(ps.flatMap(p => p.rs).map(r => [r.id, r])).values()], ps.map(p => p.g.date));
        const ins = db.prepare("INSERT INTO bk_booking(resource_id, date, start, end, type, title, note, series_id, source, created_by, label_id, ext_key) VALUES (?,?,?,?,'sperre',?,?,?,'import',?,?,?)");
        for (const p of ps) {
          if (p.status === 'vorhanden') continue;
          toCancel.push(...p.clash.filter(c => c.type !== 'sperre'));
          if (p.status === 'verlegt') { for (const x of p.ex) db.prepare("UPDATE bk_booking SET status = 'storniert', cancelled_at = ?, cancelled_by = ?, cancel_reason = 'Spiel verlegt (Spielplan-Import)' WHERE id = ?").run(nowTs(), by, x.id); moved++; }
          else made++;
          const note = [p.g.league, `${p.g.home} – ${p.g.guest}`].filter(Boolean).join(' · ').slice(0, 300);
          for (const r of p.rs) ins.run(r.id, p.g.date, hhmm(p.s), hhmm(p.e), p.title, note, sid, by, label ? label.id : null, p.key);
        }
      }
    })();
    for (const c of toCancel) {
      const b0 = db.prepare('SELECT * FROM bk_booking WHERE id = ?').get(c.id); if (!b0 || b0.status !== 'aktiv') continue;
      await cancel(b0, by, 'Platz belegt: Mannschaftsspiel');
      if (b0.member_id && b0.type === 'buchung') notifyLockCancel(b0, 'Mannschaftsspiel');
    }
    // Vorgaben je Mannschaft und Vereinsname fürs nächste Mal merken
    const saved = impTeams();
    for (const [team, tc] of Object.entries(teamCfg)) if (tc && Array.isArray(tc.resources)) saved[IMP.norm(team === '–' ? '' : team) || '_'] = { resources: tc.resources.map(Number).filter(Boolean), hours: Math.max(1, Math.min(12, Number(tc.hours) || 4)) };
    SET('import_teams', JSON.stringify(saved));
    if (txt(b.club, 80)) SET('import_club', txt(b.club, 80));
    ctx.audit(user, 'Spielplan importiert', `${made} neu, ${moved} verlegt, ${sum.vorhanden} unverändert${toCancel.length ? `, ${toCancel.length} Buchungen storniert` : ''}`);
    return { status: 200, body: { ok: true, made, moved, same: sum.vorhanden, cancelled: toCancel.length, problems } };
  }
  admin.post('/import/apply', PS, ar(async (req, res) => {
    const b = req.body || {};
    const r = await applyImport(b, req.user);
    // Spielbetrieb aktiv: alle erkannten Spiele (auch Auswärtsspiele) dort als Spieltage übernehmen
    if (r.status === 200 && !b.preview && Array.isArray(b.all) && b.all.length) {
      const sp = (await ctx.callHooks('spielplanGames', { games: b.all.slice(0, 1000), club: txt(b.club, 80), user: req.user })).find(x => x.id === 'spielbetrieb');
      if (sp && sp.result) r.body.spielbetrieb = sp.result;
    }
    res.status(r.status).json(r.body);
  }));
  /* Spielbetrieb: Heimspiele mit den gemerkten Plätzen je Mannschaft belegen */
  ctx.hooks.bookImportedGames = async ({ games, club, user, preview = false, force = false }) => {
    const saved = impTeams(), teams = {};
    for (const g of games || []) { const k = g.team || '–'; const t = saved[IMP.norm(g.team || '') || '_']; if (t) teams[k] = t; }
    const r = await applyImport({ games: (games || []).filter(g => teams[g.team || '–']), club, teams, preview, force }, user || 'Spielbetrieb');   // nur Mannschaften mit gemerkten Plätzen
    return { status: r.status, ...r.body, noCourts: [...new Set((games || []).map(g => g.team || '–').filter(k => !teams[k]))] };
  };

  /* ---------- Turniere (Clubmeisterschaft): freie Zeiten und Spieltermine für die Spieler eines Spiels ----------
     Ein Spiel ist eine Buchung mit Buchungsart (z. B. „Clubmeisterschaft“, legt sich beim ersten Spiel selbst an), Titel und Schlüssel „tu:…“.
     Es gelten: Öffnungszeiten, Raster, Sperren, belegte Plätze und Doppelbelegung der Spieler.
     Es gelten nicht: Vorlauf, Höchstdauer, Kontingent, Gebühren, Platzordnung, Mitgliedsstatus – ein Spiel ist ein Vereinstermin. */
  const matchMinutes = (r, min) => Math.ceil(Math.max(30, int(min) || 120) / r.slot_min) * r.slot_min;
  const matchLabel = name => {
    const n = txt(name, 40) || 'Turnier';
    const l = db.prepare('SELECT * FROM bk_label WHERE lower(name) = lower(?)').get(n);
    if (l) return l;
    const id = Number(db.prepare("INSERT INTO bk_label(name, color, sort, use_mode, free_rules) VALUES (?, '#8a4fd6', 90, 'verwaltung', 1)").run(n).lastInsertRowid);
    return labelRow(id);
  };
  /** freie Zeiten eines Tages → { courts: [{ id, name }], slots: [{ resource_id, start, end }] } (nur Plätze; except = eigene Buchung beim Verlegen) */
  ctx.hooks.matchSlots = ({ date, minutes, members = [], except = 0 }) => {
    if (!isDate(date) || date < today()) return { courts: [], slots: [] };
    const courts = resources().filter(r => r.kind === 'platz' && String(r.days || '').includes(String(isoDow(date))));
    const slots = [], nowM = date === today() ? nowMin() : -1;
    for (const r of courts) {
      const dur = matchMinutes(r, minutes);
      for (let s = tm(r.open_from); s + dur <= tm(r.open_to); s += r.slot_min) {
        if (s <= nowM) continue;
        if (!free(r, date, s, s + dur, int(except))) continue;
        if (members.some(m => personBusy(int(m), 'platz', date, s, s + dur, int(except)))) continue;
        slots.push({ resource_id: r.id, start: hhmm(s), end: hhmm(s + dur) });
      }
    }
    return { courts: courts.map(r => ({ id: r.id, name: r.name })), slots };
  };
  /** Spiel buchen oder verlegen (id = bisherige Buchung) → { id, resource, date, start, end } oder { error } mit verständlichem Text */
  ctx.hooks.matchBook = a => matchBook(a).catch(e => ({ error: e.message }));
  async function matchBook({ key, id = 0, resource_id, date, start, minutes, members = [], title, label = 'Turnier', by = 'Turniere' }) {
    const r = resource(resource_id);
    if (!r || !r.active || r.deleted || r.kind !== 'platz') throw new Error('Diesen Platz gibt es nicht (mehr).');
    const ids = [...new Set(members.map(Number).filter(x => Number.isInteger(x) && x > 0))];
    if (!ids.length || !/^tu:[\w:-]{1,60}$/.test(String(key || ''))) throw new Error('Ungültiges Spiel.');
    const s = tm(start), e = s == null ? null : s + matchMinutes(r, minutes);
    const ge = gridError(r, String(date || ''), s, e, { noMax: true }); if (ge) throw new Error(ge);
    if (date < today() || (date === today() && s <= nowMin())) throw new Error('Diese Zeit ist schon vorbei.');
    const old = int(id) ? db.prepare("SELECT * FROM bk_booking WHERE id = ? AND status = 'aktiv' AND ext_key = ?").get(int(id), key) : null;
    const except = old ? old.id : 0;
    const lab = matchLabel(label);
    let bid = except;
    db.transaction(() => {
      if (!free(r, date, s, e, except)) throw new Error(`${r.name} ist um ${hhmm(s)} Uhr schon belegt – bitte eine andere Zeit wählen.`);
      for (const m of ids) if (personBusy(m, 'platz', date, s, e, except)) throw new Error(`${lastFirst(nameOf(m))} hat zu dieser Zeit schon einen Platz gebucht.`);
      if (old) db.prepare('UPDATE bk_booking SET resource_id = ?, date = ?, start = ?, end = ?, member_id = ?, partners = ?, title = ?, label_id = ?, reminded = 0 WHERE id = ?')
        .run(r.id, date, hhmm(s), hhmm(e), ids[0], JSON.stringify(ids.slice(1)), txt(title, 160) || lab.name, lab.id, old.id);
      else bid = Number(db.prepare("INSERT INTO bk_booking(resource_id, date, start, end, type, member_id, partners, fee_cents, title, label_id, source, created_by, ext_key) VALUES (?,?,?,?,'buchung',?,?,0,?,?,'verwaltung',?,?)")
        .run(r.id, date, hhmm(s), hhmm(e), ids[0], JSON.stringify(ids.slice(1)), txt(title, 160) || lab.name, lab.id, txt(by, 60), key).lastInsertRowid);
    })();
    codeAfterEdit(old, db.prepare('SELECT * FROM bk_booking WHERE id = ?').get(bid));   // Spieler ausgewechselt oder anderer Platz: neuer Platzcode
    if (old && (old.date !== date || old.start !== hhmm(s) || old.resource_id !== r.id)) await wakeWaitlist(old);
    return { id: bid, resource: r.name, date, start: hhmm(s), end: hhmm(e) };
  }
  /** Spieltermin absagen (Buchung stornieren, Warteliste benachrichtigen) */
  ctx.hooks.matchCancel = async ({ id, by = 'Turniere', reason = '' }) => {
    const b = db.prepare("SELECT * FROM bk_booking WHERE id = ? AND status = 'aktiv'").get(int(id));
    if (!b || !isTu(b)) return false;
    await cancel(b, txt(by, 60), reason || 'Spieltermin abgesagt');
    return true;
  };
  /** Stand der Spieltermine (auch in der Verwaltung oder über die Platzsperre storniert) → { id: { status, resource, date, start, end } } */
  ctx.hooks.matchBookings = ids => {
    const list = (ids || []).map(Number).filter(Number.isInteger).slice(0, 2000);
    if (!list.length) return {};
    return Object.fromEntries(db.prepare(`SELECT b.id, b.status, b.date, b.start, b.end, r.name AS resource FROM bk_booking b JOIN bk_resource r ON r.id = b.resource_id WHERE b.id IN (${list.map(() => '?').join(',')})`).all(...list)
      .map(b => [b.id, { status: b.status, resource: b.resource, date: b.date, start: b.start, end: b.end }]));
  };
  /** Plätze für die Zuordnung im Turniermodul → [{ id, name }] */
  ctx.hooks.courtList = () => resources().filter(r => r.kind === 'platz').map(r => ({ id: r.id, name: r.name }));
  /**
   * Flutlicht (Automatik): aktive Buchungen auf Plätzen in einem Zeitraum, ohne Sperren →
   * [{ id, resource_id, date, start, end, kind: 'buchung'|'serie'|'verein'|'turnier', member_id }]
   * 'buchung' = Einzelbuchung einer Person ohne Buchungsart (nur dafür kann Lichtgeld anfallen); Serien, Buchungen mit Buchungsart
   * (Training, Punktspiel …), Buchungen ohne Person bzw. für Mannschaft/Verein und Turnierspiele sind Vereinsbuchungen.
   */
  ctx.hooks.courtSchedule = ({ from, to } = {}) => {
    if (!isDate(from) || !isDate(to)) return [];
    return db.prepare(`SELECT b.id, b.resource_id, b.date, b.start, b.end, b.type, b.series_id, b.label_id, b.member_id, b.ext_key, m.kind AS member_kind
      FROM bk_booking b JOIN bk_resource r ON r.id = b.resource_id LEFT JOIN members m ON m.id = b.member_id
      WHERE b.status = 'aktiv' AND b.type <> 'sperre' AND r.kind = 'platz' AND b.date >= ? AND b.date <= ? ORDER BY b.date, b.start`).all(from, to)
      .map(b => ({ id: b.id, resource_id: b.resource_id, date: b.date, start: b.start, end: b.end, member_id: b.member_id || null,
        kind: isTu(b) ? 'turnier' : b.type === 'serie' || b.series_id ? 'serie' : b.label_id || !b.member_id || !['mitglied', 'nichtmitglied'].includes(b.member_kind) ? 'verein' : 'buchung' }));
  };
  /**
   * Turniertag: Plätze sperren (Sperren mit Schlüssel „tu:…“). locks = gewünschter Stand [{ resource_id, date, start, end }] –
   * fehlende Sperren entstehen, nicht mehr gewünschte fallen weg; Buchungen in der Zeit werden storniert (mit Nachricht).
   * preview: nur zählen → { made, removed, conflicts: [{ resource, date, start, end, title }] }
   */
  ctx.hooks.courtLock = async ({ key, locks = [], title = 'Turnier', by = 'Turniere', preview = false }) => {
    if (!/^tu:[\w:-]{1,60}$/.test(String(key || ''))) return { error: 'Ungültiger Schlüssel.' };
    const want = (locks || []).slice(0, 200).map(l => ({ r: resource(l.resource_id), date: String(l.date || ''), s: tm(l.start), e: tm(l.end) === 0 ? 1440 : tm(l.end) }))
      .filter(l => l.r && l.r.kind === 'platz' && !l.r.deleted && isDate(l.date) && l.s != null && l.e > l.s);
    const have = db.prepare("SELECT * FROM bk_booking WHERE ext_key = ? AND type = 'sperre' AND status = 'aktiv'").all(key);
    const same = (b, l) => b.resource_id === l.r.id && b.date === l.date && b.start === hhmm(l.s) && b.end === hhmm(l.e);
    const drop = have.filter(b => !want.some(l => same(b, l))), add = want.filter(l => !have.some(b => same(b, l)));
    const conflicts = add.flatMap(l => db.prepare("SELECT * FROM bk_booking WHERE resource_id = ? AND date = ? AND status = 'aktiv' AND type != 'sperre' AND start < ? AND end > ?").all(l.r.id, l.date, hhmm(l.e), hhmm(l.s)));
    const view = c => ({ resource: (resource(c.resource_id) || {}).name, date: c.date, start: c.start, end: c.end, title: c.title || (c.member_id ? lastFirst(nameOf(c.member_id)) : '') });
    if (preview) return { made: add.length, removed: drop.length, conflicts: conflicts.map(view) };
    const t = txt(title, 160) || 'Turnier', who = txt(typeof by === 'string' ? by : by && (by.name || by.username), 60) || 'Turniere';
    db.transaction(() => {
      for (const b of drop) db.prepare("UPDATE bk_booking SET status = 'storniert', cancelled_at = ?, cancelled_by = ?, cancel_reason = 'Turnier-Sperre aufgehoben' WHERE id = ?").run(nowTs(), who, b.id);
      const ins = db.prepare("INSERT INTO bk_booking(resource_id, date, start, end, type, title, source, created_by, ext_key) VALUES (?,?,?,?,'sperre',?,'verwaltung',?,?)");
      for (const l of add) ins.run(l.r.id, l.date, hhmm(l.s), hhmm(l.e), t, who, key);
    })();
    for (const b of drop) await wakeWaitlist(b);
    for (const c of conflicts) {
      const b0 = db.prepare("SELECT * FROM bk_booking WHERE id = ? AND status = 'aktiv'").get(c.id); if (!b0) continue;
      await cancel(b0, who, `Platz gesperrt: ${t}`);
      if (b0.member_id && b0.type === 'buchung') notifyLockCancel(b0, t);
    }
    if (add.length || drop.length) ctx.audit(by, add.length ? 'Platz gesperrt' : 'Sperre aufgehoben', `${t}: ${add.length} gesperrt, ${drop.length} aufgehoben${conflicts.length ? `, ${conflicts.length} Buchungen storniert` : ''}`);
    return { made: add.length, removed: drop.length, cancelled: conflicts.length };
  };

  admin.post('/series', PS, ar(async (req, res) => {
    const b = req.body || {};
    const type = b.type === 'sperre' ? 'sperre' : 'serie';
    const label = b.label_id ? labelOf(int(b.label_id)) : null;
    let title = txt(b.title, 80) || (label ? label.name : ''); const rs = [...new Set((Array.isArray(b.resources) ? b.resources : []).map(Number))].map(resource).filter(Boolean);
    const { rule, weekdays } = ruleInput(b, isDate(b.from_date) ? b.from_date : today());
    const s = tm(b.start), e = tm(b.end);
    if (!rs.length) return bad(res, 'Bitte mindestens einen Platz wählen.');
    if (!weekdays) return bad(res, 'Bitte mindestens einen Wochentag wählen.');
    if (s == null || e == null || e <= s) return bad(res, 'Bitte die Uhrzeit prüfen.');
    if (!isDate(b.from_date) || !isDate(b.to_date) || b.to_date < b.from_date) return bad(res, 'Bitte den Zeitraum prüfen.');
    if (b.from_date < today()) return bad(res, 'Der Zeitraum beginnt in der Vergangenheit.');
    if (addDays(b.from_date, 400) < b.to_date) return bad(res, 'Höchstens ein gutes Jahr am Stück.');
    const mid = b.member_id ? memberRow(b.member_id) : null;
    // Titel ist freiwillig: sonst Buchungsart, gebuchtes Mitglied oder einfach „Serie“/„Sperre“
    if (title.length < 2 && type === 'serie' && !mid) return bad(res, 'Bitte ein Mitglied wählen, eine Buchungsart wählen oder einen Titel eintragen (z. B. „Training Jugend“).');
    if (title.length < 2) title = (mid && mid.name) || 'Sperre';
    const sx = { type, title, resources: JSON.stringify(rs.map(r => r.id)), weekdays, start: hhmm(s), end: hhmm(e), from_date: b.from_date, to_date: b.to_date, member_id: mid ? mid.id : null, note: txt(b.note, 300) || null, label_id: label ? label.id : null, rule: JSON.stringify(rule) };
    const days = seriesDays(sx);
    if (!days.length) return bad(res, 'In diesem Zeitraum liegt kein Termin – bitte Zeitraum oder Wiederholung prüfen.');
    // Überschneidungen vorab zeigen; Sperren stornieren auf Wunsch die betroffenen Buchungen, Serien lassen belegte Tage aus
    const clash = [];
    for (const r of rs) for (const d of days) for (const c of db.prepare("SELECT * FROM bk_booking WHERE resource_id = ? AND date = ? AND status = 'aktiv' AND start < ? AND end > ?").all(r.id, d, hhmm(e), hhmm(s))) clash.push({ ...bview(c, { full: true }), resource: r.name });
    if (b.preview) return res.json({ days: days.length * rs.length, dates: days.slice(0, 400), rule: ruleText(sx), clash });
    let id, made = 0, skipped = 0;
    const toCancel = [];
    db.transaction(() => {
      const k = Object.keys(sx);
      id = Number(db.prepare(`INSERT INTO bk_series(${k.join(',')}, created_by) VALUES (${k.map(() => '?').join(',')}, ?)`).run(...k.map(x => sx[x]), uname(req)).lastInsertRowid);
      const ins = db.prepare('INSERT INTO bk_booking(resource_id, date, start, end, type, member_id, title, note, series_id, source, created_by, label_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
      for (const r of rs) for (const d of days) {
        const cl = clash.filter(c => c.resource_id === r.id && c.date === d);
        if (type === 'serie' && cl.length) { skipped++; continue; }
        if (type === 'sperre') toCancel.push(...cl.filter(c => c.type !== 'sperre'));
        ins.run(r.id, d, hhmm(s), hhmm(e), type === 'sperre' ? 'sperre' : 'serie', sx.member_id, title, sx.note, id, 'verwaltung', uname(req), sx.label_id); made++;
      }
    })();
    for (const c of toCancel) {
      const b0 = db.prepare('SELECT * FROM bk_booking WHERE id = ?').get(c.id);
      await cancel(b0, uname(req), `Platz gesperrt: ${title}`);
      if (b0.member_id && b0.type === 'buchung') notifyLockCancel(b0, title);
    }
    ctx.audit(req.user, type === 'sperre' ? 'Sperre angelegt' : 'Serienbuchung angelegt', `${title}: ${made} Termine${skipped ? `, ${skipped} belegt ausgelassen` : ''}${toCancel.length ? `, ${toCancel.length} storniert` : ''}`);
    res.json({ id, made, skipped, cancelled: toCancel.length });
  }));
  admin.post('/series/:id/end', PS, ar(async (req, res) => {   // beenden: künftige Termine entfernen (Vergangenes bleibt)
    const sx = db.prepare('SELECT * FROM bk_series WHERE id = ?').get(int(req.params.id)); if (!sx) return bad(res, 'Nicht gefunden.', 404);
    const fut = db.prepare("SELECT * FROM bk_booking WHERE series_id = ? AND status = 'aktiv' AND date >= ?").all(sx.id, today());
    for (const b of fut) await cancel(b, uname(req), 'Serie beendet');
    db.prepare('UPDATE bk_series SET active = 0, to_date = MIN(to_date, ?) WHERE id = ?').run(addDays(today(), -1) < sx.from_date ? sx.from_date : addDays(today(), -1), sx.id);
    ctx.audit(req.user, sx.type === 'sperre' ? 'Sperre aufgehoben' : 'Serie beendet', `${sx.title}: ${fut.length} Termine entfernt`);
    res.json({ ok: true, removed: fut.length });
  }));

  /* ---------- Buchungsarten ---------- */
  const labelInput = b => {
    const arr = v => (Array.isArray(v) ? v : J(v, []));
    const v = { name: txt(b.name, 40), color: /^#[0-9a-f]{6}$/i.test(String(b.color || '')) ? String(b.color).toLowerCase() : '#2f6fd6', sort: int(b.sort) || 100, active: b.active === undefined ? 1 : (b.active ? 1 : 0),
      use_mode: ['alle', 'auswahl'].includes(b.use_mode) ? b.use_mode : 'verwaltung',
      use_functions: JSON.stringify([...new Set(arr(b.use_functions).map(x => txt(x, 60)).filter(Boolean))].slice(0, 30)),
      use_members: JSON.stringify([...new Set(arr(b.use_members).map(Number).filter(x => Number.isInteger(x) && x > 0))].slice(0, 200)),
      free_rules: b.free_rules ? 1 : 0 };
    if (v.name.length < 2) return { error: 'Bitte einen Namen für die Buchungsart eintragen (z. B. „Training“).' };
    return { v };
  };
  admin.get('/labels', P, (req, res) => res.json(labels(true).map(l => ({ ...l, use_functions: J(l.use_functions, []), use_members: J(l.use_members, []), free_rules: Boolean(l.free_rules), used: db.prepare("SELECT COUNT(*) n FROM bk_booking WHERE label_id = ? AND status = 'aktiv' AND date >= ?").get(l.id, today()).n }))));
  admin.post('/labels', PE, (req, res) => {
    const r = labelInput(req.body || {}); if (r.error) return bad(res, r.error);
    if (db.prepare('SELECT 1 FROM bk_label WHERE lower(name) = lower(?)').get(r.v.name)) return bad(res, 'Diese Buchungsart gibt es schon.');
    const id = Number(db.prepare('INSERT INTO bk_label(name, color, sort, active, use_mode, use_functions, use_members, free_rules) VALUES (?,?,?,?,?,?,?,?)').run(r.v.name, r.v.color, r.v.sort, r.v.active, r.v.use_mode, r.v.use_functions, r.v.use_members, r.v.free_rules).lastInsertRowid);
    ctx.audit(req.user, 'Plätze: Buchungsart angelegt', r.v.name);
    res.json({ id });
  });
  admin.put('/labels/:id', PE, (req, res) => {
    const cur = db.prepare('SELECT * FROM bk_label WHERE id = ?').get(int(req.params.id)); if (!cur) return bad(res, 'Nicht gefunden.', 404);
    const r = labelInput({ ...cur, ...(req.body || {}) }); if (r.error) return bad(res, r.error);
    db.prepare('UPDATE bk_label SET name = ?, color = ?, sort = ?, active = ?, use_mode = ?, use_functions = ?, use_members = ?, free_rules = ? WHERE id = ?').run(r.v.name, r.v.color, r.v.sort, r.v.active, r.v.use_mode, r.v.use_functions, r.v.use_members, r.v.free_rules, cur.id);
    ctx.audit(req.user, 'Plätze: Buchungsart geändert', r.v.name);
    res.json({ ok: true });
  });
  admin.delete('/labels/:id', PE, (req, res) => {
    const cur = db.prepare('SELECT * FROM bk_label WHERE id = ?').get(int(req.params.id)); if (!cur) return bad(res, 'Nicht gefunden.', 404);
    if (db.prepare('SELECT 1 FROM bk_booking WHERE label_id = ?').get(cur.id) || db.prepare('SELECT 1 FROM bk_series WHERE label_id = ?').get(cur.id)) return bad(res, 'Die Buchungsart wird schon verwendet – stattdessen auf „inaktiv“ setzen.');
    db.prepare('DELETE FROM bk_label WHERE id = ?').run(cur.id); ctx.audit(req.user, 'Plätze: Buchungsart gelöscht', cur.name); res.json({ ok: true });
  });

  /* ---------- Sonderrechte einzelner Mitglieder (App) ---------- */
  admin.get('/rights', P, (req, res) => res.json(db.prepare('SELECT r.*, m.name, m.kind FROM bk_rights r JOIN members m ON m.id = r.member_id ORDER BY name_key(m.name, m.kind)').all().map(r => ({ ...r, series: Boolean(r.series), for_others: Boolean(r.for_others), all_labels: Boolean(r.all_labels), labels: J(r.labels, []), depts: J(r.depts, []) }))));
  const rechteWeg = (req, id) => { if (db.prepare('DELETE FROM bk_rights WHERE member_id = ?').run(id).changes) ctx.audit(req.user, 'Plätze: Sonderrechte entfernt', nameOf(id)); };
  admin.put('/rights', PE, (req, res) => {
    const b = req.body || {}; const m = memberRow(b.member_id); if (!m) return bad(res, 'Bitte ein Mitglied wählen.');
    const ls = [...new Set((Array.isArray(b.labels) ? b.labels : []).map(Number))].filter(id => labelRow(id));
    const known = new Set(departments().map(d => d.id));
    const ds = m.kind === 'nichtmitglied' ? [...new Set((Array.isArray(b.depts) ? b.depts : []).map(Number))].filter(id => known.has(id)) : [];   // nur für Trainer
    if (!b.series && !b.for_others && !b.all_labels && !ls.length && !ds.length) { rechteWeg(req, m.id); return res.json({ ok: true, removed: true }); }
    db.prepare('INSERT INTO bk_rights(member_id, series, for_others, all_labels, labels, depts, note, updated_by, updated_at) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(member_id) DO UPDATE SET series = excluded.series, for_others = excluded.for_others, all_labels = excluded.all_labels, labels = excluded.labels, depts = excluded.depts, note = excluded.note, updated_by = excluded.updated_by, updated_at = excluded.updated_at')
      .run(m.id, b.series ? 1 : 0, b.for_others ? 1 : 0, b.all_labels ? 1 : 0, JSON.stringify(b.all_labels ? [] : ls), JSON.stringify(ds), txt(b.note, 120) || null, uname(req), nowTs());
    ctx.audit(req.user, 'Plätze: Sonderrechte', `${m.name}: ${[b.series ? 'Serien' : '', b.for_others ? 'für andere buchen' : '', b.all_labels ? 'alle Buchungsarten' : '', ...(b.all_labels ? [] : ls).map(id => labelRow(id).name), ...ds.map(id => `Abteilung ${deptName(id)}`)].filter(Boolean).join(', ')}`);
    res.json({ ok: true });
  });
  admin.delete('/rights/:id', PE, (req, res) => { rechteWeg(req, int(req.params.id)); res.json({ ok: true }); });

  /* ---------- Einstellungen ---------- */
  admin.get('/settings', P, (req, res) => res.json(cfg()));
  // Bezeichnungen fürs Protokoll (wie in den Einstellungen)
  const SET_LABELS = { advance_days: 'Vorlauf (Tage im Voraus)', max_open_platz: 'Offene Platzbuchungen je Mitglied', max_open_artikel: 'Offene Gerätebuchungen je Mitglied',
    cancel_before_min: ['Stornieren bis … vor Beginn (Min.)'], max_partners: 'Mitspieler höchstens', max_guests: 'Gäste höchstens', guest_fee_cents: ['Gastgebühr je Gast', 'euro'], max_waits: 'Warteliste: Einträge je Mitglied', code_lead_min: 'Platzcode gilt ab … vor Beginn (Min.)',
    count_partners: ['Mitspieler zählen beim Kontingent', 'bool'], notify_partners: ['Mitspieler bekommen eine E-Mail', 'bool'], show_names: ['Namen in der Belegung sichtbar', 'bool'],
    show_now: ['„Jetzt auf der Anlage“ in der App', 'bool'], waitlist: ['Warteliste', 'bool'], tablet_booking: ['Am Tablet buchen', 'bool'], allowed_status: ['Wer darf buchen', 'list'], blocked_fees: ['Gesperrte Beitragsarten', 'text'], rules: ['Platzordnung', 'text'] };
  admin.put('/settings', PE, (req, res) => {
    const b = req.body || {};
    const before = cfg();
    const num = (k, min, max) => { if (b[k] !== undefined) SET(k, Math.max(min, Math.min(max, int(b[k])))); };
    num('advance_days', 0, 365); num('max_open_platz', 0, 50); num('max_open_artikel', 0, 50); num('max_partners', 0, 10); num('max_guests', 0, 10);
    num('guest_fee_cents', 0, 100000); num('cancel_before_min', 0, 7 * 24 * 60); num('max_waits', 1, 20); num('code_lead_min', 0, 60);
    for (const k of ['count_partners', 'show_names', 'show_now', 'tablet_booking', 'notify_partners', 'waitlist']) if (b[k] !== undefined) SET(k, b[k] ? '1' : '0');
    if (b.allowed_status !== undefined) SET('allowed_status', (Array.isArray(b.allowed_status) ? b.allowed_status : []).filter(x => ['aktiv', 'passiv', 'ehren', 'ruhend'].includes(x)).join(','));
    if (b.blocked_fees !== undefined) SET('blocked_fees', (Array.isArray(b.blocked_fees) ? b.blocked_fees : []).map(Number).filter(Number.isInteger).slice(0, 50).join(','));
    infoCache.clear();
    if (b.rules !== undefined) SET('rules', String(b.rules).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f<>]/g, '').slice(0, 2000));
    const diff = ctx.auditDiff(SET_LABELS, before, cfg());
    if (diff) ctx.audit(req.user, 'Plätze: Einstellungen geändert', diff);
    res.json({ ok: true, settings: cfg() });
  });

  /* für den Kern: Konto zusammengeführt (intoId) oder gelöscht (null) – synchron in der Transaktion des Kerns, vor dem generischen
     Umhängen der Spalten mit Fremdschlüssel (bk_booking.member_id, bk_rights). Hier: Warteliste, Serien und Mitspieler-Listen (JSON). */
  /* Mitglied löschen: kommende Buchungen (auch als Mitspieler), laufende Serien, Warteliste – Vergangenes bleibt als Verlauf */
  /* GoBD (src/gobd.js): Gebühren werden als Forderung (Mitgliederverwaltung) oder Verkauf bezahlt und dort gebucht; hier nur Journal und Erlösarten */
  ctx.hooks.gobdTables = () => [{ table: 'bk_fee', date: 'date' }, { table: 'bk_gast', date: 'date', paid: gast.gobdPaid }];
  ctx.hooks.gobdKeys = () => [
    { key: 'bk.platz', label: 'Platz- und Gastgebühren (Buchungssystem)', sphere: 'zweck', prefix: 'bk-' },
    { key: 'bk.gebuehr', label: 'Von Hand gebuchte Gebühren (Buchungssystem)', sphere: 'zweck', prefix: 'bkf-' },
    ...gast.gobdKeys(),
  ];
  ctx.hooks.privacyRecord = () => [{ purpose: 'Buchung von Plätzen und Geräten, Gebühren für Gäste', data: 'Name, gebuchte Zeiten, Mitspieler und Gäste, Gebühren, Warteliste', persons: 'Mitglieder und ihre Gäste' }, ms.privacy(), gast.privacy()];
  ctx.hooks.retention = () => [...ms.retention(), ...gast.retention()];
  /* Datenauskunft: eigene Buchungen und solche als Mitspieler, Gebühren, Warteliste, Sonderrechte */
  ctx.hooks.memberData = id => ({
    buchungen: db.prepare(`SELECT b.date AS datum, b.start AS von, b.end AS bis, r.name AS platz, b.status, b.partners AS mitspieler, b.guests AS gaeste, b.fee_cents AS gebuehr_cent, b.source AS quelle,
      CASE WHEN b.member_id = ? THEN 'gebucht' ELSE 'Mitspieler' END AS rolle FROM bk_booking b JOIN bk_resource r ON r.id = b.resource_id
      WHERE b.member_id = ? OR EXISTS (SELECT 1 FROM json_each(b.partners) j WHERE j.value = ?) ORDER BY b.date, b.start`).all(id, id, id),
    gebuehren: db.prepare('SELECT date AS datum, text, cents AS cent, cancelled_at AS storniert FROM bk_fee WHERE member_id = ? ORDER BY date').all(id),
    warteliste: db.prepare('SELECT w.date AS datum, w.start AS von, r.name AS platz FROM bk_wait w JOIN bk_resource r ON r.id = w.resource_id WHERE w.member_id = ?').all(id),
    sonderrechte: db.prepare('SELECT series AS serien, labels AS kennzeichen, note AS notiz FROM bk_rights WHERE member_id = ?').get(id) || null,
    ...ms.memberData(id),
  });
  ctx.hooks.memberLinks = id => {
    const d0 = today(), out = [];
    const n = db.prepare(`SELECT COUNT(*) n FROM bk_booking b WHERE b.status = 'aktiv' AND b.date >= ? AND (b.member_id = ? OR EXISTS (SELECT 1 FROM json_each(b.partners) j WHERE j.value = ?))`).get(d0, id, id).n;
    if (n) out.push(`${n} ${n === 1 ? 'kommende Buchung' : 'kommende Buchungen'}`);
    const s = db.prepare('SELECT COUNT(*) n FROM bk_series WHERE member_id = ? AND active = 1 AND to_date >= ?').get(id, d0).n;
    if (s) out.push(`${s} ${s === 1 ? 'laufende Serie' : 'laufende Serien'}`);
    if (db.prepare('SELECT 1 FROM bk_wait WHERE member_id = ? AND date >= ?').get(id, d0)) out.push('Auf der Warteliste');
    { const sales = db.prepare('SELECT sale_id FROM bk_fee WHERE member_id = ? AND cancelled_at IS NULL AND sale_id IS NOT NULL').all(id).map(r => r.sale_id);
      const open = sales.length && ctx.drinks ? Object.values(ctx.drinks.chargeStatus(sales)).filter(x => x === 'offen').length : 0;
      if (open) out.push(`${open} offene ${open === 1 ? 'Gebühr' : 'Gebühren'} aufs Verkaufskonto`); }
    return out;
  };
  /** Mitglied anonymisiert: der Name steht auch als „gebucht von“ an Buchungen und Serien */
  ctx.hooks.memberAnonymized = (id, name, label) => {
    db.prepare('UPDATE bk_booking SET created_by = CASE WHEN created_by = @name THEN @label ELSE created_by END, cancelled_by = CASE WHEN cancelled_by = @name THEN @label ELSE cancelled_by END WHERE (member_id = @id OR booked_by_id = @id) AND @name IN (created_by, cancelled_by)').run({ id, name, label });
    db.prepare("UPDATE bk_booking SET cancelled_by = @label || ' (Mitspieler)' WHERE cancelled_by = @name || ' (Mitspieler)' AND EXISTS (SELECT 1 FROM json_each(partners) j WHERE j.value = @id)").run({ id, name, label });
    for (const t of ['bk_booking', 'bk_series']) db.prepare(`UPDATE ${t} SET title = replace(title, @name, @label) WHERE member_id = @id AND title = @name || ' (Serie)'`).run({ id, name, label });
    db.prepare('UPDATE bk_series SET created_by = @label WHERE member_id = @id AND created_by = @name').run({ id, name, label });
  };
  ctx.hooks.memberRemoved = (fromId, intoId) => {
    ms.memberRemoved(fromId, intoId);
    if (intoId) {
      for (const w of db.prepare('SELECT id FROM bk_wait WHERE member_id = ?').all(fromId)) {
        try { db.prepare('UPDATE bk_wait SET member_id = ? WHERE id = ?').run(intoId, w.id); } catch (e) { db.prepare('DELETE FROM bk_wait WHERE id = ?').run(w.id); }   // steht dort schon
      }
      db.prepare('UPDATE bk_series SET member_id = ? WHERE member_id = ?').run(intoId, fromId);
      db.prepare('UPDATE bk_fee SET member_id = ? WHERE member_id = ?').run(intoId, fromId);
    } else {
      db.prepare('DELETE FROM bk_wait WHERE member_id = ?').run(fromId);
      db.prepare('UPDATE bk_series SET member_id = NULL WHERE member_id = ?').run(fromId);   // Serie läuft als Vereinstermin weiter
    }
    // Mitspieler: ID ersetzen bzw. entfernen; wird jemand dadurch sein eigener Mitspieler, fällt der Eintrag weg
    const upd = db.prepare('UPDATE bk_booking SET partners = ? WHERE id = ?');
    for (const b of db.prepare(`SELECT id, member_id, partners FROM bk_booking WHERE partners LIKE '%' || ? || '%'`).all(String(fromId))) {
      const list = J(b.partners, []);
      if (!list.includes(fromId)) continue;
      const next = [...new Set(list.map(x => (x === fromId ? intoId : x)))].filter(x => x != null && x !== (intoId && b.member_id === fromId ? intoId : b.member_id));
      upd.run(JSON.stringify(next), b.id);
    }
  };

  /* Namen der Plätze und Geräte für andere Module (z. B. Orte im Mängelmelder) */
  ctx.hooks.placeNames = () => resources().map(r => r.name);

  /* ---------- Übersicht, Funktionsdatei ---------- */
  /* Einrichtungs-Assistent (Verein › Einrichtung): eigene Schritte – zeigen auf die vorhandenen Karten, done prüft die eigenen Daten */
  /* Probe-Wiederherstellung: Zählerstände (nur Anzahlen) */
  ctx.hooks.probeCounts = () => [{ label: 'Platzbuchungen', n: db.prepare("SELECT COUNT(*) n FROM bk_booking").get().n }, { label: 'Plätze und Geräte', n: db.prepare("SELECT COUNT(*) n FROM bk_resource").get().n }];
  ctx.hooks.setupSteps = () => [
    { id: 'plaetze', title: 'Plätze anlegen', text: 'Welche Plätze und Geräte gebucht werden können, mit Namen, Bereich und Öffnungszeiten. Zwei Beispielplätze sind schon da.', page: 'bk-plaetze', card: [], leer: !resources().length },
    { id: 'regeln', title: 'Regeln fürs Buchen', text: 'Wie weit im Voraus, wie lange und wer buchen darf. Vorschlagswerte sind eingestellt.', page: 'bk-einstellungen', card: ['Buchen', 'Wer darf buchen'] },
  ];
  ctx.hooks.overview = async () => {
    const d = today(), n = hhmm(nowMin());
    const t = db.prepare("SELECT COUNT(*) n FROM bk_booking WHERE date = ? AND status = 'aktiv' AND type = 'buchung'").get(d).n;
    const nowB = db.prepare("SELECT COUNT(*) n FROM bk_booking WHERE date = ? AND status = 'aktiv' AND start <= ? AND end > ?").get(d, n, n).n;
    // offene Platzgebühren: mit Mitgliederverwaltung alle unbezahlten (eine Abfrage, chargeStatus einmal), ohne: alle Gebühren des laufenden Jahres
    const { rows, tracked } = await feeRows(mv() ? {} : { from: ctx.geschaeftsjahr.startOf(d) });   // ohne Mitgliederverwaltung: seit Beginn des Geschäftsjahres
    const open = rows.filter(isOpenFee), sum = openSum(open);
    // Kachel wie beim Verkauf: groß die offenen Gebühren, darunter die Belegung – kein Hinweis-Banner
    const rep = ms.reportedCount();   // gemeldete Gesuche der Mitspielersuche
    return { kpis: [{ l: 'Buchungen heute', v: ctx.T('{0} heute', [t]) }, { l: tracked ? 'Offene Gebühren' : 'Gebühren dieses Geschäftsjahr', v: euro(sum) }, { l: 'belegt', v: `${nowB} von ${resources().filter(r => r.kind === 'platz').length}` }, { l: 'offene Posten', v: open.length }], alerts: (rep ? [{ level: 'a', text: ctx.T(rep === 1 ? 'Ein Gesuch der Mitspielersuche wurde gemeldet.' : '{0} Gesuche der Mitspielersuche wurden gemeldet.', [rep]), link: 'Ansehen' }] : []).concat(gast.overview() || []) };
  };
  /* Mitglieder-App „Für mich“: next = eigene Buchungen (auch als Mitspieler) bis zum Tag „until“; news = Platz von der Warteliste frei geworden,
     kommende Buchung wegen einer Platzsperre storniert (letzte 14 Tage) – je einmal, bis das Mitglied sie antippt */
  /* Kalender-Abo der Mitglieder-App: eigene Platzbuchungen (als Bucher oder Mitspieler), ohne Namen der anderen */
  ctx.hooks.calendarEvents = (mid, { from, to }) => db.prepare(`SELECT b.*, r.name AS rname FROM bk_booking b JOIN bk_resource r ON r.id = b.resource_id WHERE b.status = 'aktiv' AND b.type = 'buchung' AND b.date >= ? AND b.date <= ?
      AND (b.member_id = ? OR b.partners LIKE '%' || ? || '%') ORDER BY b.date, b.start LIMIT 400`).all(from, to, mid, String(mid))
    .filter(b => b.member_id === mid || J(b.partners, []).includes(mid)).map(b => ({ uid: `bk-${b.id}`, date: b.date, start: b.start, end: b.end === '24:00' ? '23:59' : b.end, title: b.rname, place: ctx.getSetting('club_name', '') }));
  ctx.hooks.forMe = (mid, { until }) => {
    const d = today(), n = hhmm(nowMin()), me = nameOf(mid);
    const mine = b => b.member_id === mid || J(b.partners, []).includes(mid);
    const when = b => `${WD[isoDow(b.date)]} ${deD(b.date)} · ${b.start}–${b.end}`;
    const next = db.prepare(`SELECT b.*, r.name AS rname FROM bk_booking b JOIN bk_resource r ON r.id = b.resource_id WHERE b.status = 'aktiv' AND b.type = 'buchung' AND b.date >= ? AND (b.date > ? OR b.end > ?) AND b.date <= ?
      AND (b.member_id = ? OR b.partners LIKE '%' || ? || '%') AND (b.ext_key IS NULL OR b.ext_key NOT LIKE 'tu:%') AND b.id NOT IN (SELECT partner_device_id FROM bk_booking WHERE partner_device_id IS NOT NULL AND status = 'aktiv') ORDER BY b.date, b.start LIMIT 20`).all(d, d, n, until, mid, String(mid))
      .filter(mine).slice(0, 5).map(b => {
        const others = (bview(b, { me: mid }).who || []).filter(x => x !== me).map(x => String(x).split(/[ ,]+/)[0]);   // Vornamen wie unter „Meine Buchungen“ – lange Namen und „(Gast …)“ brächen die Zeile sonst mehrfach um
        return { at: b.date, start: b.start, end: b.end, title: b.rname, sub: others.length ? `Platzbuchung · mit ${others.join(', ')}` : 'Platzbuchung', accent: true, focus: `b${b.id}` };
      });
    const free = db.prepare(`SELECT w.id, w.date, w.start, w.end, r.name AS rname FROM bk_wait w JOIN bk_resource r ON r.id = w.resource_id WHERE w.member_id = ? AND w.notified_at IS NOT NULL AND w.date >= ? AND w.date <= ? ORDER BY w.date, w.start LIMIT 3`).all(mid, d, until)
      .filter(w => w.date > d || w.end > n).map(w => ({ key: `wait-${w.id}`, title: `Platz frei geworden: ${w.rname}`, sub: `${when(w)} – jetzt buchen`, tr: true }));
    const lock = db.prepare(`SELECT b.*, r.name AS rname FROM bk_booking b JOIN bk_resource r ON r.id = b.resource_id WHERE b.status = 'storniert' AND b.type = 'buchung' AND b.cancel_reason LIKE 'Platz gesperrt%'
      AND b.date >= ? AND b.cancelled_at >= datetime('now','localtime','-14 days') AND (b.member_id = ? OR b.partners LIKE '%' || ? || '%') ORDER BY b.date, b.start LIMIT 10`).all(d, mid, String(mid))
      .filter(mine).slice(0, 3).map(b => ({ key: `sperre-${b.id}`, title: `Buchung storniert: ${b.rname}`, sub: `${when(b)} · ${b.cancel_reason}`, tr: true }));
    return { next, news: [...lock, ...free], todo: ms.todo(mid) };
  };
  // Sicherheitswarnungen („Sicherheit & Betrieb“, Einstellungen › Sicherheit)
  ctx.hooks.securityEvents = () => [{ id: 'tore', label: 'Plätze: Tore für den Platzcode geändert', level: 'a', push: 'Im Modul Plätze wurden die Tore für den Platzcode geändert.' },
    { id: 'gast_live', label: 'Plätze: Gästebuchung auf PayPal Live umgestellt', level: 'a', push: 'Die Gästebuchung wurde auf PayPal Live umgestellt.' },
    { id: 'gast_schluessel', label: 'Plätze: neuer Schlüssel für die Gästebuchung', level: 'a', push: 'Für die Gästebuchung wurde ein neuer Schlüssel erzeugt.' },
    { id: 'gast_gesperrt', label: 'Plätze: Gästebuchung wartet nach dem Neustart auf die Anmeldung', level: 'a', push: 'Gästebuchung pausiert – bitte in der Verwaltung anmelden.' }];
  /* Mailarten (Einstellungen › E-Mails, Vorschau vor dem Storno): Muster mit erfundenen Werten über dieselben Texte (TEXTE, notifyMail, Gästebuchung: gastMail) */
  const MUSTER = { name: 'Max Mustermann', email: 'max.mustermann@beispiel.de' };
  const mDay = () => addDays(today(), 2), mWd = () => WD[isoDow(mDay())], mPlatz = () => (resources()[0] || { name: 'Platz 1' }).name;
  const mRows = (extra = []) => [['Platz', mPlatz()], ['Wann', `${mWd()}, ${deD(mDay())} · 18:00–19:00 Uhr`], ['Gebucht von', 'Mustermann, Max'], ['Spieler', 'Mustermann, Max; Beispiel, Erika'], ...extra];
  const mCal = { url: 'https://app.dein-verein.de/kalender/e/muster.ics' };
  const mWhen = () => `${mPlatz()} am ${mWd()} ${deD(mDay())} um 18:00 Uhr`;
  const asMail = parts => notifyMail(MUSTER, parts[0], parts[1], parts[3], parts[4]);
  const mPlayers = kind => asMail(TEXTE.players(kind, { rName: mPlatz(), wd: mWd(), date: mDay(), start: '18:00', byName: kind === 'buchung' ? '' : 'Erika Beispiel', bookerName: 'Erika Beispiel', reason: kind === 'storno' ? 'Turnier' : '',
    moved: kind === 'aenderung' ? `${mPlatz()}, ${mWd()} ${deD(mDay())} · 17:00–18:00 Uhr` : '', rows: kind === 'storno' ? mRows() : mRows([['Platzcode', '4711']]), calendar: kind === 'storno' ? null : mCal }));
  const failE = (m, status) => Object.assign(new Error(m), { status });
  ctx.hooks.mailArten = () => [
    { id: 'mitspieler', name: 'Als Mitspieler eingetragen', anlass: 'Wenn jemand ein Mitglied bei einer Buchung als Mitspieler einträgt (Einstellung „Mitspieler bekommen eine E-Mail“).', empfaenger: 'Mitspieler', auto: true, muster: () => mPlayers('buchung') },
    { id: 'aenderung', name: 'Buchung geändert', anlass: 'Wenn eine Buchung verschoben oder geändert wird.', empfaenger: 'Mitspieler und ggf. Bucher', auto: true, muster: () => mPlayers('aenderung') },
    { id: 'storno', name: 'Buchung storniert', anlass: 'Wenn eine Buchung storniert wird – in der App oder von der Verwaltung.', empfaenger: 'Bucher und Mitspieler', recht: ['buchung_stornieren'],
      muster: () => mPlayers('storno'), vorschau: async (p, req) => {
        const b = db.prepare("SELECT * FROM bk_booking WHERE id = ? AND status = 'aktiv' AND type = 'buchung'").get(int(p.id));
        if (!b) throw failE('Diese Buchung gibt es nicht (mehr).', 404);
        if (!may(req, 'buchung_stornieren')) throw failE('Buchungen stornieren darf nur, wer das Recht „Stornieren“ (Modul Plätze) hat.', 403);
        if (!cfg().notify_partners || !ctx.mail.ready() || !mv()) return [];   // wie mailPlayers: ohne die Einstellung geht keine Mail raus
        const parts = playersParts(b, 'storno', { reason: txt(p.reason, 160) }), out = [];
        for (const id of new Set([...(b.member_id ? [b.member_id] : []), ...J(b.partners, [])])) { const a = await hook('memberAddress', id).catch(() => null); if (a && a.email) out.push(notifyMail(a, parts[0], parts[1], parts[3], parts[4])); }
        return out;
      } },
    { id: 'ausgetragen', name: 'Mitspieler ausgetragen', anlass: 'Wenn sich ein Mitspieler in der App selbst aus einer Buchung austrägt (Einstellung „Mitspieler bekommen eine E-Mail“).', empfaenger: 'Bucher', auto: true,
      muster: () => asMail(TEXTE.ausgetragen(mWhen(), 'Erika Beispiel', mRows())) },
    { id: 'sperre', name: 'Buchung wegen Sperre storniert', anlass: 'Wenn eine Platzsperre, ein Mannschaftsspiel oder eine Serie eine Buchung verdrängt.', empfaenger: 'Bucher', auto: true,
      muster: () => asMail(TEXTE.sperre(mPlatz(), mWd(), mDay(), '18:00', '19:00', 'Platzpflege')) },
    { id: 'platzcode', name: 'Platzcode nach Buchung am Tablet', anlass: 'Nach einer Buchung am Tablet, wenn der Platz Tore mit Code hat.', empfaenger: 'Bucher', auto: true,
      muster: () => asMail(TEXTE.platzcode(mWhen(), mRows([['Platzcode', '4711']]), mCal)) },
    { id: 'fuerdich', name: 'Für dich gebucht', anlass: 'Wenn jemand für ein anderes Mitglied bucht.', empfaenger: 'Mitglied, für das gebucht wurde', auto: true,
      muster: () => asMail(TEXTE.fuerdich(mWhen(), 'Erika Beispiel', mRows([['Platzcode', '4711']]), mCal)) },
    { id: 'warteliste', name: 'Platz frei geworden (Warteliste)', anlass: 'Wenn ein Termin von der Warteliste frei wird.', empfaenger: 'Mitglied auf der Warteliste', auto: true,
      muster: () => asMail(TEXTE.warteliste(mPlatz(), mWd(), mDay(), '18:00', '19:00')) },
    ...gast.mailArten(),
  ];
  /* Push-Anlässe (der Vorstand gibt frei, das Mitglied wählt je Handy) */
  ctx.hooks.pushEvents = () => [
    { id: 'einladung', label: 'Als Mitspieler eingetragen', desc: 'Jemand hat dich bei einer Buchung als Mitspieler eingetragen.', default: true },
    { id: 'aenderung', label: 'Buchung geändert', desc: 'Eine Buchung, bei der du dabei bist, wurde verschoben oder geändert.', default: true },
    { id: 'storno', label: 'Buchung storniert', desc: 'Eine Buchung, bei der du dabei bist, wurde storniert – auch durch den Verein (Platzsperre).', default: true },
    { id: 'ausgetragen', label: 'Mitspieler ausgetragen', desc: 'Ein Mitspieler hat sich aus deiner Buchung ausgetragen.', default: true },
    { id: 'warteliste', label: 'Platz frei geworden', desc: 'Ein Termin von deiner Warteliste ist frei geworden.', default: true },
    { id: 'erinnerung', label: 'Erinnerung vor dem Spiel', desc: 'Kurz vor deiner Buchung – an Buchende und Mitspieler.', default: true, lead: { default: 120, label: 'Vorlauf' } },
    ...ms.pushEvents(),
  ];
  try { db.exec('ALTER TABLE bk_booking ADD COLUMN reminded INTEGER NOT NULL DEFAULT 0'); } catch (e) { if (!/duplicate column/i.test(e.message)) console.error('Spalte ergänzen:', e.message); }   // nur „gibt es schon“ ist erwartet
  const andere = require('./lib/andere');
  async function remind() {
    if (!ctx.isActive() || !ctx.push || !ctx.push.enabled('erinnerung')) return;
    const lead = ctx.push.lead('erinnerung') || 120;
    const d = today(), nowM = nowMin(), from = nowM, to = nowM + lead;
    const rows = db.prepare("SELECT * FROM bk_booking WHERE status = 'aktiv' AND type = 'buchung' AND date = ? AND reminded = 0 AND member_id IS NOT NULL").all(d)
      .filter(b => { const st = tm(b.start); return st >= from && st <= to; });
    for (const b of rows) {
      db.prepare('UPDATE bk_booking SET reminded = 1 WHERE id = ?').run(b.id);
      const r = resource(b.resource_id) || { name: 'Platz' };
      const ids = [...new Set([b.member_id, ...J(b.partners, [])])];
      // Jeder sieht die anderen Beteiligten (Bucher und Mitspieler), nie sich selbst
      for (const id of ids) {
        const others = andere(ids, id, nameOf);
        await ctx.push.send([id], 'erinnerung', { title: `Gleich: ${r.name} um ${b.start} Uhr`, body: `Deine Buchung ${r.name} ${deD(b.date)} ${b.start}–${b.end} Uhr${others.length ? ' – mit ' + others.join(', ') : ''}`, url: './#buchung', tag: `buchung-erinnerung-${b.id}` }).catch(() => {});
      }
    }
  }
  setInterval(() => remind().catch(() => {}), process.env.CW_TEST_FAST ? 1500 : 60000).unref();
  setTimeout(() => remind().catch(() => {}), 5000).unref();
  ctx.hooks.exportConfig = () => ({ labels: db.prepare('SELECT name, color, sort, active, use_mode, use_functions, free_rules FROM bk_label').all().map(l => ({ ...l, use_functions: J(l.use_functions, []) })), settings: Object.fromEntries([...Object.keys(DEF).filter(k => k !== 'blocked_fees').map(k => [k, S(k, DEF[k])]), ...Object.entries(ms.settingsOut()), ...Object.entries(gast.exportSettings())]),
    resources: db.prepare('SELECT r.kind, r.name, r.area, r.note, r.days, r.open_from, r.open_to, r.slot_min, r.max_min, r.quantity, r.guest_fee_cents, r.outsiders, r.outsider_fee_cents, r.active, r.sort, r.partner_required, r.solo_label, r.as_partner, r.department_id, r.guest_on, r.guest_days, r.guest_from, r.guest_to, r.guest_price_cents, r.guest_min, r.guest_ahead FROM bk_resource r WHERE r.deleted = 0').all().map(({ department_id, ...r }) => ({ ...r, department: (departments().find(x => x.id === department_id) || {}).name || null })) });
  /* Import: gleicher Name (ohne Groß-/Kleinschreibung) → aktualisieren, sonst neu anlegen, nie löschen */
  ctx.hooks.importConfig = (d, { user } = {}) => {
    if (!d || typeof d !== 'object') throw new Error('Leere Funktionsdatei.');
    const z = konfigio.zaehler(), gaesteDuerfen = !user || user.perms.includes('buchung_gaeste'); let ungueltig = 0, gastDaten = false;
    db.transaction(() => {
      for (const [k, v] of Object.entries(d.settings || {})) if ((k in DEF || k in ms.settingsOut()) && k !== 'blocked_fees' && typeof v === 'string') SET(k, v.slice(0, 2000));   // Mitspielersuche: ungültige Werte fallen beim Lesen auf die Vorgabe zurück
      gastDaten = Object.keys(d.settings || {}).some(k => k.startsWith('gast_'));
      if (gaesteDuerfen) gast.importSettings(d.settings);   // Gästebuchung: nur Anzeige und Regeln – Schlüssel, PayPal-Zugang und Einschalten nie aus der Datei
      const res = new Map(db.prepare('SELECT * FROM bk_resource WHERE deleted = 0').all().map(r => [r.name.toLowerCase(), r]));
      const deps = departments();
      for (const { code_doors, ...r } of konfigio.liste(d.resources, 100)) {   // Tore für den Platzcode nie aus der Datei (Export enthält sie nicht; ändern nur mit Recht „Zugang“ und Warnung)
        const dep = r.department ? deps.find(x => String(x.name).toLowerCase() === String(r.department).trim().toLowerCase()) : null;
        const found = res.get(String(r.name || '').trim().toLowerCase());
        const x = resInput({ ...r, department_id: dep ? dep.id : (found ? found.department_id : null) }, found || {}); if (x.error) { ungueltig++; continue; }
        z('Plätze/Geräte', konfigio.schreibe(db, 'bk_resource', x.v, found));
        if (!found) res.set(x.v.name.toLowerCase(), { ...x.v, id: Number(db.prepare('SELECT id FROM bk_resource WHERE deleted = 0 AND name = ?').pluck().get(x.v.name)) });
        if (gaesteDuerfen) gast.importCourt(res.get(x.v.name.toLowerCase()).id, r);   // Gästebuchung je Platz (geprüft wie in der Verwaltung)
      }
      const lab = new Map(db.prepare('SELECT * FROM bk_label').all().map(l => [l.name.toLowerCase(), l]));
      for (const l of konfigio.liste(d.labels, 50)) {
        const found = lab.get(String(l.name || '').trim().toLowerCase());
        const x = labelInput({ ...(found ? { use_members: found.use_members } : {}), ...l }); if (x.error) { ungueltig++; continue; }
        z('Buchungsarten', konfigio.schreibe(db, 'bk_label', x.v, found));
        if (!found) lab.set(x.v.name.toLowerCase(), { ...x.v, id: Number(db.prepare('SELECT id FROM bk_label WHERE name = ?').pluck().get(x.v.name)) });
      }
    })();
    if (ungueltig) z.hinweis(`${ungueltig} ungültige Einträge übersprungen`);
    if (gastDaten && !gaesteDuerfen) z.hinweis('Gästebuchung nicht übernommen – dafür fehlt dir das Recht „Gästebuchung“');
    return z.text();
  };
  // Warteliste aufräumen (vergangene Tage)
  setInterval(() => { try { db.prepare('DELETE FROM bk_wait WHERE date < ?').run(today()); } catch (e) { console.error('Plätze: Warteliste nicht aufgeräumt:', e.message); } }, 6 * 3600 * 1000).unref();
}

module.exports = { activate };

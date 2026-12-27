'use strict';
/* =====================================================================================================
   Modul „Buchhaltung“ (erste Ausbaustufe)
   1. Rechnungen an Firmen/Sponsoren (z. B. Bandenwerbung) und an Mitglieder – Umsatzsteuer je Position, fortlaufende Nummer,
      offen/bezahlt, Zahlungserinnerung per E-Mail. Firmen werden einmal angelegt, mit ihren jährlichen Positionen →
      „Jahresrechnungen erstellen“ für alle Sponsoren auf einmal. Rechnungen an Mitglieder landen (mit aktiver Mitgliederverwaltung)
      zusätzlich als offener Posten beim Mitglied und können so per Lastschrift eingezogen werden.
   2. Spendenquittungen (Zuwendungsbestätigungen nach amtlichem Muster): Geldspende, Sachspende, Verzicht auf Aufwandserstattung –
      für Mitglieder, Firmen oder einmalige Spender.
   3. Ausgaben mit Beleg, Kassenbuch und Einnahmen-Überschuss-Rechnung (lib/kasse.js).
   ===================================================================================================== */
const pdf = require('./lib/pdf');

let C, db;
const VATS = [0, 7, 19];
const konfigio = require('../../src/konfigio');   // gemeinsame Regeln für Funktionsexport/-import
const { pad, today, isDate, addDays, deD, euro, addColumns } = require('../../src/util');   // gemeinsame Helfer des Kerns (auch als ctx.util)
const txt = (v, max = 200) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f<>]/g, '').replace(/[ \t]+/g, ' ').trim().slice(0, max);
const one = (v, max) => txt(v, max).replace(/[\r\n]+/g, ' ');
const mailOk = v => !v || /^[^\s@<>,;]+@[^\s@<>,;]+\.[a-z]{2,}$/i.test(String(v));
const J = (v, d) => { try { const x = JSON.parse(v); return x == null ? d : x; } catch (e) { return d; } };

function createTables() {
  db.exec(`
CREATE TABLE IF NOT EXISTS bh_partner (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, contact TEXT, street TEXT, zip TEXT, city TEXT, country TEXT, email TEXT, phone TEXT, vat_id TEXT, customer_no TEXT,
  items TEXT NOT NULL DEFAULT '[]',          -- jährliche Rechnungspositionen [{ text, qty, unit_cents, vat }]
  note TEXT, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS bh_invoice (
  id INTEGER PRIMARY KEY, no TEXT NOT NULL UNIQUE, year INTEGER NOT NULL, kind TEXT NOT NULL,      -- partner | member
  partner_id INTEGER, member_id INTEGER, recipient TEXT NOT NULL, date TEXT NOT NULL, due_date TEXT, period TEXT, intro TEXT, note TEXT,
  items TEXT NOT NULL, net INTEGER NOT NULL, vat INTEGER NOT NULL, gross INTEGER NOT NULL, small_business INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'offen',                                                            -- offen | bezahlt | storniert
  paid_at TEXT, paid_via TEXT, sent_at TEXT, reminders INTEGER NOT NULL DEFAULT 0, reminded_at TEXT, charge_id INTEGER, yearly INTEGER,
  cancel_reason TEXT, created_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_bh_inv ON bh_invoice(status, due_date);
CREATE TABLE IF NOT EXISTS bh_donation (
  id INTEGER PRIMARY KEY, no TEXT NOT NULL UNIQUE, year INTEGER NOT NULL, donor_type TEXT NOT NULL,  -- member | partner | einmalig
  member_id INTEGER, partner_id INTEGER, donor TEXT NOT NULL, kind TEXT NOT NULL,                     -- geld | sach | verzicht
  date TEXT NOT NULL, cents INTEGER NOT NULL, item TEXT, sach_origin TEXT, sach_docs INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'aktiv', sent_at TEXT, cancel_reason TEXT, created_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);`);
  addColumns(db, 'bh_partner', { department_id: 'INTEGER' });
  addColumns(db, 'bh_invoice', {
    refund_via: 'TEXT', refund_at: 'TEXT',   // Storno einer schon bezahlten Rechnung: Zahlweg (bar | ueberweisung | verrechnet) und Tag der Rückzahlung – der Eingang bleibt stehen
    department_id: 'INTEGER', account_id: 'INTEGER',
    bank: 'TEXT',   // Bankverbindung zum Zeitpunkt der Rechnung (bleibt so, auch wenn das Konto später geändert wird)
    // GoBD: das ausgegebene PDF bleibt genau so erhalten (Datei unter belege/buchhaltung, Prüfsumme hier) – auch wenn sich Anschrift, Steuernummer o. Ä. später ändern
    pdf_file: 'TEXT', pdf_sha: 'TEXT', storno_file: 'TEXT', storno_sha: 'TEXT' });
  addColumns(db, 'bh_donation', { pdf_file: 'TEXT', pdf_sha: 'TEXT' });
}

/* ---------------------------------------------------------------- Einstellungen */
const DEF = { tax_no: '', vat_id: '', vat_default: '19', small_business: '0', inv_prefix: 'R-', due_days: '14',
  footer: '', intro: '', don_prefix: 'SQ-', finanzamt: '', fa_tax_no: '', bescheid_type: 'freistellung', bescheid_date: '', veranlagungszeitraum: '',
  zwecke: 'des Sports (§ 52 Abs. 2 Satz 1 Nr. 21 AO)', signer: '', signer_role: 'Vorsitzende/r', place: '', aus_prefix: 'A-', vorsteuer: '0', cash_map: '{}' };
const S = k => C.setting(k, DEF[k] != null ? DEF[k] : '');
const mvSync = (name, ...a) => { const x = C.callHooksSync(name, ...a).find(y => y.id === 'mitglieder'); return x ? x.result : null; };   // null ohne Mitgliederverwaltung
function settings() {
  const o = Object.fromEntries(Object.keys(DEF).map(k => [k, S(k)]));
  o.small_business = o.small_business === '1'; o.vat_default = Number(o.vat_default) || 0; o.due_days = Number(o.due_days) || 14;
  o.address = C.clubAddress();   // Anschrift und Kontakt zentral (Einstellungen › Verein), in der Buchhaltung nur angezeigt
  return o;
}
/** Bankverbindung als Momentaufnahme für eine Rechnung */
const snap = a => (a ? { id: a.id, name: a.name, holder: a.holder || '', iban: a.iban, bic: a.bic || '', bank: a.bank || '' } : null);
function club(acc) {
  const s = settings(), ad = s.address;
  const a = acc || snap(C.bank.def()) || {};
  return { name: C.getSetting('club_name', 'Verein'), street: ad.street, city: ad.city, iban: a.iban || '', bic: a.bic || '', bank: a.bank || '', holder: a.holder || '',
    tax_no: s.tax_no, vat_id: s.vat_id, phone: ad.phone, email: ad.email, footer: s.footer,
    finanzamt: s.finanzamt, fa_tax_no: s.fa_tax_no, bescheid_type: s.bescheid_type, bescheid_date: s.bescheid_date, veranlagungszeitraum: s.veranlagungszeitraum, zwecke: s.zwecke,
    signer: s.signer, signer_role: s.signer_role, place: s.place || String(ad.city || '').replace(/^\d{4,5}\s*/, '') };
}

/* ---------------------------------------------------------------- Helfer */
function cleanItems(raw) {
  const out = [];
  for (const it of (Array.isArray(raw) ? raw : []).slice(0, 40)) {
    const text = txt(it && it.text, 300); if (!text) continue;
    const qty = Math.round(Number(String(it.qty == null ? 1 : it.qty).replace(',', '.')) * 100) / 100;
    const unit = Math.round(Number(it.unit_cents));
    const vat = VATS.includes(Number(it.vat)) ? Number(it.vat) : 0;
    if (!Number.isFinite(qty) || qty <= 0 || qty > 100000) throw new Error(`„${text}“: Menge prüfen.`);
    if (!Number.isFinite(unit) || Math.abs(unit) > 100000000) throw new Error(`„${text}“: Betrag prüfen.`);
    out.push({ text, qty, unit_cents: unit, vat });
  }
  return out;
}
/** Summen: Positionen sind Netto-Beträge; USt je Satz auf die Summe des Satzes gerundet */
function totals(items, smallBusiness) {
  const by = {};
  let net = 0;
  for (const it of items) { const line = Math.round(it.qty * it.unit_cents); net += line; const v = smallBusiness ? 0 : it.vat; by[v] = (by[v] || 0) + line; }
  const vat = smallBusiness ? 0 : Object.entries(by).reduce((s, [r, n]) => s + Math.round(n * Number(r) / 100), 0);
  return { net, vat, gross: net + vat };
}
function nextNo(table, prefix, year) {
  const pre = `${prefix}${year}-`;
  const last = db.prepare(`SELECT no FROM ${table} WHERE no LIKE ? ESCAPE '\\' ORDER BY length(no) DESC, no DESC LIMIT 1`).get(pre.replace(/[%_]/g, '\\$&') + '%');
  const n = last ? (parseInt(last.no.slice(pre.length), 10) || 0) + 1 : 1;
  return pre + pad(n, 4);
}
const departments = () => (mvSync('departments') || []).filter(d => d.active).map(d => ({ id: d.id, name: d.name }));
const partnerRow = id => db.prepare('SELECT * FROM bh_partner WHERE id = ?').get(id);
async function memberAddr(id) {
  const r = (await C.callHooks('memberAddress', id)).find(x => x.result);
  if (r) return r.result;
  const m = db.prepare("SELECT id, name FROM members WHERE id = ? AND kind = 'mitglied'").get(id);
  return m ? { id: m.id, name: m.name } : null;
}
const addrOfPartner = p => ({ name: p.name, contact: p.contact || '', street: p.street || '', zip: p.zip || '', city: p.city || '', country: p.country || '', email: p.email || '' });
const addrOfMember = m => ({ name: m.name, street: m.street || '', zip: m.zip || '', city: m.city || '', country: m.country && m.country !== 'Deutschland' ? m.country : '', email: m.email || '', member_no: m.member_no || '' });

function invView(r) {
  const today0 = today();
  return { ...r, recipient: J(r.recipient, {}), items: J(r.items, []), bank: J(r.bank, null), small_business: Boolean(r.small_business), overdue: r.status === 'offen' && r.due_date && r.due_date < today0 };
}
/** Rechnungen an Mitglieder: Status aus der Mitgliederverwaltung übernehmen (dort wird per Lastschrift/Zahlung gebucht) */
async function syncMemberInvoices() {
  // auch „bezahlt“ aus der Mitgliederverwaltung: wird der Posten dort wieder offen (Rücklastschrift, Zuordnung aufgehoben), ist es die Rechnung auch
  const rows = db.prepare("SELECT id, charge_id, status FROM bh_invoice WHERE kind = 'member' AND charge_id IS NOT NULL AND (status = 'offen' OR (status = 'bezahlt' AND paid_via = 'Mitgliederverwaltung'))").all();
  if (!rows.length) return;
  const r = (await C.callHooks('chargeStatus', rows.map(x => x.charge_id))).find(x => x.id === 'mitglieder');
  if (!r || !r.result) return;
  for (const x of rows) {
    const st = r.result[x.charge_id];
    if (!st || x.status === st.status) continue;
    if (st.status === 'offen' || st.status === 'eingezogen') { if (x.status === 'bezahlt') db.prepare("UPDATE bh_invoice SET status = 'offen', paid_at = NULL, paid_via = NULL WHERE id = ?").run(x.id); }
    else if (st.status === 'bezahlt') db.prepare("UPDATE bh_invoice SET status = 'bezahlt', paid_at = ?, paid_via = 'Mitgliederverwaltung' WHERE id = ?").run(st.paid_at || today(), x.id);
    else if (st.status === 'storniert') db.prepare("UPDATE bh_invoice SET status = 'storniert', cancel_reason = 'in der Mitgliederverwaltung storniert' WHERE id = ?").run(x.id);
  }
}
function pdfInvoice(inv, { title } = {}) {
  const v = invView(inv);
  const reminder = Boolean(title);
  const note = [v.status === 'storniert' ? `Diese Rechnung wurde storniert${v.cancel_reason ? ` (${v.cancel_reason})` : ''} und ist nicht zu bezahlen.` : '', reminder ? '' : v.note].filter(Boolean).join('\n\n');
  return pdf.invoice(club(v.bank), { no: v.no, date: v.date, due_date: v.due_date, period: v.period, title: title || 'Rechnung', recipient: v.recipient,
    customer_no: v.recipient.member_no || (v.partner_id ? (partnerRow(v.partner_id) || {}).customer_no : '') || '', items: v.items, small_business: v.small_business,
    intro: reminder ? '' : v.intro, note, direct_debit: Boolean(v.kind === 'member' && v.charge_id && v.recipient.payment === 'lastschrift') });
}
function pdfDonation(d) {
  return pdf.donation(club(), { no: d.no, kind: d.kind, donor: J(d.donor, {}), cents: d.cents, date: d.date, item: d.item, sach_origin: d.sach_origin, sach_docs: Boolean(d.sach_docs) });
}
const fileName = (pre, no) => `${pre}_${String(no).replace(/[^\w-]+/g, '_')}.pdf`;
/* ---------- Belege einfrieren (GoBD, § 14b UStG, § 50 EStDV): Rechnung, Stornorechnung und Zuwendungsbestätigung werden beim ersten Erzeugen
   als Datei abgelegt; danach liefert Clubwerk immer genau diese Datei. Eine veränderte Datei fällt über die Prüfsumme auf. */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const belegDir = () => path.join(C.require('./db').DATA_DIR, 'belege', 'buchhaltung');
const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');
async function frozen(table, row, col, name, make) {
  const shaCol = col.replace('_file', '_sha'), vault = C.require('./vault');   // mit Tresor verschlüsselt abgelegt (wie Mitglieder-Dokumente)
  if (row[col]) {
    const file = path.join(belegDir(), path.basename(row[col]));
    let buf = null, bad = false;
    if (fs.existsSync(file)) { try { buf = vault.readFile(file); } catch (e) { if (vault.locked && vault.locked()) throw e; bad = true; } }
    if (buf && sha256(buf) === row[shaCol]) return buf;
    if (buf || bad) throw new Error(`Die gespeicherte Belegdatei ${row.no} wurde verändert (Prüfsumme stimmt nicht). Bitte den Steuerberater informieren und die Datei aus einer Sicherung holen.`);
    C.audit('Clubwerk', 'Beleg neu erzeugt', `${row.no}: Datei fehlte (z. B. nach dem Zurückspielen nur der Datenbank)`);
  }
  const buf = await make();
  fs.mkdirSync(belegDir(), { recursive: true });
  // nie eine vorhandene Datei überschreiben (z. B. nach dem Zurückspielen einer älteren Datenbank wird eine Nummer erneut vergeben)
  let file = name; for (let i = 2; fs.existsSync(path.join(belegDir(), file)); i++) file = name.replace(/\.pdf$/, `-${i}.pdf`);
  vault.writeFile(path.join(belegDir(), file + '.cwtmp'), buf); fs.renameSync(path.join(belegDir(), file + '.cwtmp'), path.join(belegDir(), file));
  db.prepare(`UPDATE ${table} SET ${col} = ?, ${shaCol} = ? WHERE id = ?`).run(file, sha256(buf), row.id);
  return buf;
}
const invoicePdf = r => (r.status === 'storniert'
  ? frozen('bh_invoice', r, 'storno_file', fileName('Rechnung', r.no).replace(/\.pdf$/, '_storniert.pdf'), () => pdfInvoice(r))
  : frozen('bh_invoice', r, 'pdf_file', fileName('Rechnung', r.no), () => pdfInvoice(r)));
const donationPdf = d => frozen('bh_donation', d, 'pdf_file', fileName('Zuwendungsbestaetigung', d.no), () => pdfDonation(d));

/* ---------------------------------------------------------------- Aktivierung */
function activate(ctx) {
  C = ctx; db = ctx.db;
  createTables();
  const { need, bad, int } = ctx;
  const P = need('buchhaltung');
  const admin = ctx.admin;
  const ar = fn => ctx.asyncRoute(fn);
  const uname = ctx.userName;
  const VIA_KA = 'kontoauszug';   // per Kontoauszug bezahlt (Zuordnung im Kontoauszug)

  /* ---------- Ausgaben, Kassenbuch, EÜR (lib/kasse.js) ---------- */
  const K = require('./lib/kasse')(ctx, { txt, one, nextNo, S, pdf, club });
  admin.put('/aus/settings', need('ausgaben'), (req, res) => {
    const b = req.body || {}, before = { aus_prefix: S('aus_prefix'), vorsteuer: S('vorsteuer') === '1' }, err = [];
    applySettings({ aus_prefix: b.aus_prefix, vorsteuer: b.vorsteuer === undefined ? undefined : Boolean(b.vorsteuer) }, err);
    const diff = ctx.auditDiff({ aus_prefix: 'Nummernkreis der Ausgaben', vorsteuer: ['Vorsteuerabzug', 'bool'] }, before, { aus_prefix: S('aus_prefix'), vorsteuer: S('vorsteuer') === '1' });
    if (diff) ctx.audit(req.user, 'Buchhaltung: Einstellungen der Ausgaben geändert', diff);
    res.json({ ok: true });
  });

  /* ---------- Übersicht ---------- */
  admin.get('/meta', P, ar(async (req, res) => {
    await syncMemberInvoices();
    const y = Number(today().slice(0, 4));   // Kalenderjahr: Spenden (Zuwendungsbestätigungen gelten je Kalenderjahr), Jahresrechnungen
    const G = ctx.geschaeftsjahr, gy = G.yearOf(today()), gr = G.range(gy);   // Geschäftsjahr: „Bezahlt …“ und Jahresfilter der Rechnungen
    const sum = (where, ...a) => db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(gross),0) c FROM bh_invoice WHERE ${where}`).get(...a);
    // Eingänge am Zahltag, auch wenn die Rechnung später storniert wurde; Rückzahlungen am Tag der Rückzahlung (wie gobdTables)
    const bezahlt = (from, to) => { const a = sum("(status = 'bezahlt' OR (status = 'storniert' AND refund_via IS NOT NULL)) AND substr(COALESCE(paid_at, date),1,10) BETWEEN ? AND ?", from, to);
      const zurueck = sum("status = 'storniert' AND refund_via IS NOT NULL AND substr(COALESCE(paid_at, date),1,10) BETWEEN ? AND ? AND refund_at BETWEEN ? AND ?", from, to, from, to).n;   // im selben Zeitraum zurückgezahlt: zählt nicht als bezahlte Rechnung
      return { n: a.n - zurueck, c: a.c - sum("status = 'storniert' AND refund_via IS NOT NULL AND refund_at BETWEEN ? AND ?", from, to).c }; };
    const members = db.prepare("SELECT m.id, m.name, m.active FROM members m WHERE m.kind = 'mitglied' ORDER BY m.active DESC, name_key(m.name, m.kind)").all();
    const nos = mvSync('memberNumbers') || {};
    res.json({ today: today(), year: y, gj: { year: gy, label: G.label(gy), fiscal: G.month(), years: Array.from({ length: 6 }, (_, i) => ({ y: gy - i, label: G.label(gy - i) })) }, settings: settings(), mv: ctx.isModuleActive('mitglieder'), mail: ctx.mail.ready(),
      kpis: { open: sum("status = 'offen'"), overdue: sum("status = 'offen' AND due_date < ?", today()), paidYear: bezahlt(gr.from, gr.to),
        donations: db.prepare("SELECT COUNT(*) n, COALESCE(SUM(cents),0) c FROM bh_donation WHERE status = 'aktiv' AND year = ?").get(y) },
      partners: db.prepare('SELECT id, name, active, department_id FROM bh_partner ORDER BY active DESC, name COLLATE NOCASE').all(),
      accounts: C.bank.list().map(a => ({ id: a.id, name: a.name, iban: a.iban, is_default: a.is_default, departments: a.departments })), departments: departments(),
      members: members.map(m => ({ id: m.id, name: m.name, active: m.active, member_no: nos[m.id] || null })),
      donationReady: Boolean(S('finanzamt') && (S('fa_tax_no') || S('tax_no')) && S('bescheid_date') && S('zwecke')) });
  }));

  /* ---------- Einstellungen ---------- */
  admin.get('/settings', P, (req, res) => res.json(settings()));
  /** Einstellungen prüfen und speichern (Verwaltung und Funktionsimport gleich) – Fehler landen in err */
  function applySettings(b, err) {
    for (const k of ['tax_no', 'vat_id', 'finanzamt', 'fa_tax_no', 'veranlagungszeitraum', 'signer', 'signer_role', 'place']) if (b[k] !== undefined) C.setSetting2(k, one(b[k], 120));
    for (const k of ['footer', 'intro', 'zwecke']) if (b[k] !== undefined) C.setSetting2(k, txt(b[k], 600));
    if (b.vat_default !== undefined) C.setSetting2('vat_default', String(VATS.includes(Number(b.vat_default)) ? Number(b.vat_default) : 19));
    if (b.small_business !== undefined) C.setSetting2('small_business', b.small_business ? '1' : '0');
    if (b.due_days !== undefined) C.setSetting2('due_days', String(Math.max(0, Math.min(120, int(b.due_days)))));
    for (const k of ['inv_prefix', 'don_prefix', 'aus_prefix']) if (b[k] !== undefined) C.setSetting2(k, String(b[k]).replace(/[^A-Za-z0-9-]/g, '').slice(0, 8));
    if (b.vorsteuer !== undefined) C.setSetting2('vorsteuer', b.vorsteuer === true || b.vorsteuer === '1' ? '1' : '0');
    if (b.bescheid_type !== undefined) C.setSetting2('bescheid_type', b.bescheid_type === 'feststellung' ? 'feststellung' : 'freistellung');
    if (b.bescheid_date !== undefined) { if (b.bescheid_date && !isDate(b.bescheid_date)) err.push('Das Datum des Bescheids ist ungültig.'); else C.setSetting2('bescheid_date', b.bescheid_date || ''); }
  }
  admin.put('/settings', P, (req, res) => {
    const b = req.body || {}; const err = [];
    const before = settings();
    applySettings(b, err);
    { const L = { street: 'Straße', city: 'PLZ und Ort', tax_no: 'Steuernummer', vat_id: 'USt-IdNr.', phone: 'Telefon', email: 'E-Mail', finanzamt: 'Finanzamt', fa_tax_no: 'Steuernummer (Finanzamt)', veranlagungszeitraum: 'Veranlagungszeitraum',
        signer: 'Unterschrift', signer_role: 'Funktion', place: 'Ort', footer: ['Fußzeile', 'text'], intro: ['Einleitung', 'text'], zwecke: ['Satzungszwecke', 'text'], vat_default: 'Umsatzsteuer (Standard, %)', small_business: ['Kleinunternehmer', 'bool'],
        due_days: 'Zahlungsziel (Tage)', inv_prefix: 'Rechnungsnummer-Vorsilbe', don_prefix: 'Quittungsnummer-Vorsilbe', aus_prefix: 'Ausgabennummer-Vorsilbe', vorsteuer: ['Vorsteuerabzug', 'text'], bescheid_type: 'Art des Bescheids', bescheid_date: 'Datum des Bescheids' };
      const diff = ctx.auditDiff(L, before, settings()); if (diff) ctx.audit(req.user, 'Buchhaltung: Einstellungen geändert', diff); }
    if (err.length) return bad(res, err.join(' '));
    res.json({ ok: true, settings: settings() });
  });

  /* ---------- Firmen & Sponsoren ---------- */
  const partnerInput = (b, cur = {}) => {
    const v = k => (b[k] !== undefined ? b[k] : cur[k]);
    const out = { name: one(v('name'), 100), contact: one(v('contact'), 80) || null, street: one(v('street'), 100) || null, zip: one(v('zip'), 10) || null, city: one(v('city'), 60) || null,
      country: one(v('country'), 40) || null, email: one(v('email'), 120).toLowerCase() || null, phone: one(v('phone'), 40) || null, vat_id: one(v('vat_id'), 20) || null,
      customer_no: one(v('customer_no'), 20) || null, note: txt(v('note'), 400) || null, department_id: Number(v('department_id')) || null, active: v('active') === undefined ? 1 : (v('active') ? 1 : 0) };
    if (out.name.length < 2) return { error: 'Bitte den Namen der Firma eintragen.' };
    if (!mailOk(out.email)) return { error: 'Die E-Mail-Adresse ist ungültig.' };
    try { out.items = JSON.stringify(b.items !== undefined ? cleanItems(b.items) : J(cur.items, [])); } catch (e) { return { error: e.message }; }
    return { v: out };
  };
  const partnerView = p => ({ ...p, items: J(p.items, []), invoices: db.prepare("SELECT COUNT(*) n FROM bh_invoice WHERE partner_id = ?").get(p.id).n,
    open: db.prepare("SELECT COALESCE(SUM(gross),0) c FROM bh_invoice WHERE partner_id = ? AND status = 'offen'").get(p.id).c,
    lastYearly: (db.prepare('SELECT MAX(yearly) y FROM bh_invoice WHERE partner_id = ? AND status != \'storniert\'').get(p.id) || {}).y || null });
  admin.get('/partners', P, (req, res) => res.json(db.prepare('SELECT * FROM bh_partner ORDER BY active DESC, name COLLATE NOCASE').all().map(partnerView)));
  admin.post('/partners', P, (req, res) => {
    const r = partnerInput(req.body || {}); if (r.error) return bad(res, r.error);
    const k = Object.keys(r.v);
    const id = Number(db.prepare(`INSERT INTO bh_partner(${k.join(',')}) VALUES (${k.map(() => '?').join(',')})`).run(...k.map(x => r.v[x])).lastInsertRowid);
    ctx.audit(req.user, 'Buchhaltung: Firma angelegt', r.v.name);
    res.json({ id });
  });
  admin.put('/partners/:id', P, (req, res) => {
    const cur = partnerRow(int(req.params.id)); if (!cur) return bad(res, 'Nicht gefunden.', 404);
    const r = partnerInput(req.body || {}, cur); if (r.error) return bad(res, r.error);
    const k = Object.keys(r.v);
    db.prepare(`UPDATE bh_partner SET ${k.map(x => `${x} = ?`).join(', ')} WHERE id = ?`).run(...k.map(x => r.v[x]), cur.id);
    if (k.some(x => (r.v[x] ?? null) !== (cur[x] ?? null))) ctx.audit(req.user, 'Buchhaltung: Firma geändert', cur.name === r.v.name ? cur.name : `${cur.name} → ${r.v.name}`);
    res.json({ ok: true });
  });
  admin.delete('/partners/:id', P, (req, res) => {
    const cur = partnerRow(int(req.params.id)); if (!cur) return bad(res, 'Nicht gefunden.', 404);
    if (db.prepare('SELECT 1 FROM bh_invoice WHERE partner_id = ?').get(cur.id) || db.prepare('SELECT 1 FROM bh_donation WHERE partner_id = ?').get(cur.id))
      return bad(res, 'Für diese Firma gibt es schon Rechnungen oder Spendenquittungen – stattdessen auf „inaktiv“ setzen.');
    db.prepare('DELETE FROM bh_partner WHERE id = ?').run(cur.id);
    ctx.audit(req.user, 'Buchhaltung: Firma gelöscht', cur.name);
    res.json({ ok: true });
  });

  /* ---------- Rechnungen ---------- */
  async function createInvoice(b, by, { yearly = null } = {}) {
    const kind = b.kind === 'member' ? 'member' : 'partner';
    let recipient, partner = null, memberId = null;
    if (kind === 'partner') { partner = partnerRow(int(b.partner_id)); if (!partner) throw new Error('Bitte eine Firma wählen.'); recipient = addrOfPartner(partner); }
    else { const m = await memberAddr(int(b.member_id)); if (!m) throw new Error('Bitte ein Mitglied wählen.'); memberId = m.id; recipient = addrOfMember(m); recipient.payment = m.payment || null; }
    const items = cleanItems(b.items);
    if (!items.length) throw new Error('Bitte mindestens eine Position eintragen.');
    const s = settings();
    const date = isDate(b.date) ? b.date : today();
    const due = isDate(b.due_date) ? b.due_date : addDays(date, s.due_days);
    if (due < date) throw new Error('Das Zahlungsziel liegt vor dem Rechnungsdatum.');
    const t = totals(items, s.small_business);
    if (t.gross <= 0) throw new Error('Der Rechnungsbetrag muss größer als 0 sein.');
    const year = Number(date.slice(0, 4));
    const dept = Number(b.department_id) || (partner && partner.department_id) || null;
    const acc = snap(C.bank.pick({ id: Number(b.account_id) || null, department: dept }));
    let id, no;
    db.transaction(() => {
      no = nextNo('bh_invoice', s.inv_prefix, year);
      id = Number(db.prepare(`INSERT INTO bh_invoice(no, year, kind, partner_id, member_id, recipient, date, due_date, period, intro, note, items, net, vat, gross, small_business, yearly, created_by)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(no, year, kind, partner ? partner.id : null, memberId, JSON.stringify(recipient), date, due, one(b.period, 80) || null,
        txt(b.intro !== undefined ? b.intro : s.intro, 600) || null, txt(b.note, 600) || null, JSON.stringify(items), t.net, t.vat, t.gross, s.small_business ? 1 : 0, yearly, by || null).lastInsertRowid);
      db.prepare('UPDATE bh_invoice SET department_id = ?, account_id = ?, bank = ? WHERE id = ?').run(dept, acc ? acc.id : null, acc ? JSON.stringify(acc) : null, id);
    })();
    // an Mitglieder: zusätzlich offener Posten in der Mitgliederverwaltung (Lastschrift/Überweisung wird dort gebucht)
    if (kind === 'member' && C.isModuleActive('mitglieder') && b.as_charge !== false) {
      const r = (await C.callHooks('createCharge', { member_id: memberId, text: `Rechnung ${no}: ${items[0].text}${items.length > 1 ? ' u. a.' : ''}`, cents: t.gross, due_date: due, kind: 'sonstiges', ext_key: `bh-inv-${id}`, by })).find(x => x.id === 'mitglieder');
      if (r && r.result) db.prepare('UPDATE bh_invoice SET charge_id = ? WHERE id = ?').run(r.result, id);
    }
    try { await invoicePdf(db.prepare('SELECT * FROM bh_invoice WHERE id = ?').get(id)); } catch (e) { console.error('Buchhaltung – Rechnung einfrieren:', e.message); }
    return { id, no };
  }
  admin.get('/invoices', P, ar(async (req, res) => {
    await syncMemberInvoices();
    const q = req.query, w = [], a = [];
    if (q.status && q.status !== 'alle') { if (q.status === 'ueber') { w.push("status = 'offen' AND due_date < ?"); a.push(today()); } else { w.push('status = ?'); a.push(q.status); } }
    if (q.year) { const r = ctx.geschaeftsjahr.range(int(q.year)); w.push('date BETWEEN ? AND ?'); a.push(r.from, r.to); }   // Geschäftsjahr (Startjahr) nach Rechnungsdatum
    if (q.partner) { w.push('partner_id = ?'); a.push(int(q.partner)); }
    res.json(db.prepare(`SELECT * FROM bh_invoice ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY date DESC, id DESC LIMIT 1000`).all(...a).map(invView));
  }));
  admin.post('/invoices', P, ar(async (req, res) => {
    try {
      const r = await createInvoice(req.body || {}, uname(req));
      ctx.audit(req.user, 'Rechnung erstellt', r.no);
      if ((req.body || {}).send) { const s = await sendInvoice(r.id, req); return res.json({ ...r, ...s }); }
      res.json(r);
    } catch (e) { bad(res, e.message); }
  }));
  const invOr404 = (req, res) => { const r = db.prepare('SELECT * FROM bh_invoice WHERE id = ?').get(int(req.params.id)); if (!r) bad(res, 'Nicht gefunden.', 404); return r; };
  admin.get('/invoices/:id', P, (req, res) => { const r = invOr404(req, res); if (r) res.json(invView(r)); });
  admin.get('/invoices/:id/pdf', P, ar(async (req, res) => {
    const r = invOr404(req, res); if (!r) return;
    let buf;
    try { buf = req.query.reminder ? await pdfInvoice(r, { title: `${Number(req.query.reminder) > 1 ? req.query.reminder + '. ' : ''}Zahlungserinnerung` }) : await invoicePdf(r); } catch (e) { return bad(res, e.message, 409); }
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${fileName('Rechnung', r.no)}"` }).send(buf);
  }));
  /** Rechnung bzw. Zahlungserinnerung als Mail – dieselbe für Versand, Vorschau und Muster (Mailarten buchhaltung.rechnung / buchhaltung.erinnerung).
      preview: kein Beleg einfrieren (eine noch nicht abgelegte Rechnung wird nur gezeichnet) */
  async function invoiceMail(r, user, { reminder = false, preview = false } = {}) {
    const v = invView(r);
    const n = reminder ? r.reminders + 1 : 0;
    const title = reminder ? `${n > 1 ? n + '. ' : ''}Zahlungserinnerung` : 'Rechnung';
    const buf = reminder ? await pdfInvoice(r, { title }) : preview && !r.pdf_file && !r.storno_file ? await pdfInvoice(r) : await invoicePdf(r);
    const cl = club(v.bank);
    const greet = v.recipient.contact ? `Guten Tag ${v.recipient.contact},` : 'Guten Tag,';
    const lines = reminder
      ? [greet, '', `unsere Rechnung ${r.no} vom ${deD(r.date)} über ${euro(r.gross)} war am ${deD(r.due_date)} fällig. Vielleicht ist sie im Alltag untergegangen – wir bitten freundlich um Überweisung.`, 'Sollten Sie inzwischen gezahlt haben, betrachten Sie diese Erinnerung bitte als gegenstandslos.']
      : v.kind === 'member' && r.charge_id && v.recipient.payment === 'lastschrift' ? [greet, '', `anbei erhalten Sie unsere Rechnung ${r.no} über ${euro(r.gross)}.`, 'Der Betrag wird wie gewohnt per SEPA-Lastschrift von Ihrem Konto eingezogen.']
      : [greet, '', `anbei erhalten Sie unsere Rechnung ${r.no} über ${euro(r.gross)}.`, `Bitte überweisen Sie den Betrag bis zum ${deD(r.due_date)}${cl.iban ? ` auf das Konto ${cl.iban.replace(/(.{4})/g, '$1 ').trim()}` : ''} unter Angabe der Rechnungsnummer.`];
    return { mailart: reminder ? 'buchhaltung.erinnerung' : 'buchhaltung.rechnung', to: v.recipient.email, subject: `${title} ${r.no} – ${cl.name}`, text: [...lines, '', 'Vielen Dank!', '', 'Mit freundlichen Grüßen', cl.name].join('\n'),
      attachments: [{ filename: fileName(reminder ? 'Zahlungserinnerung' : 'Rechnung', r.no), content: buf }],
      log: { art: reminder ? 'mahnung' : 'rechnung', memberId: r.member_id || null, by: user || null, name: v.recipient.name || '' } };
  }
  /* Rechnungen, deren Mail gerade entsteht oder verschickt wird: Ein Doppelklick oder eine zweite Person löste sonst eine zweite Mail aus */
  const imVersand = new Set();
  const versandSperre = fn => ar(async (req, res) => {
    const id = int(req.params.id);
    if (imVersand.has(id)) return bad(res, 'Diese Rechnung wird gerade verschickt – bitte einen Moment warten.', 409);
    imVersand.add(id);
    try { await fn(req, res); } finally { imVersand.delete(id); }
  });
  async function sendInvoice(id, req, { reminder = false } = {}) {
    const r = db.prepare('SELECT * FROM bh_invoice WHERE id = ?').get(id);
    const v = invView(r);
    if (!ctx.mail.ready()) throw new Error('Für den Versand ist noch kein Postfach eingerichtet (Einstellungen → Postfach).');
    if (!v.recipient.email) throw new Error(`Für ${v.recipient.name} ist keine E-Mail-Adresse hinterlegt – bitte das PDF ausdrucken oder die Adresse ergänzen.`);
    const n = reminder ? r.reminders + 1 : 0;
    await ctx.mail.send(await invoiceMail(r, req.user, { reminder }));
    if (reminder) db.prepare('UPDATE bh_invoice SET reminders = ?, reminded_at = ? WHERE id = ?').run(n, ctx.nowTs(), r.id);
    else db.prepare('UPDATE bh_invoice SET sent_at = ? WHERE id = ?').run(ctx.nowTs(), r.id);
    ctx.audit(req.user, reminder ? 'Zahlungserinnerung verschickt' : 'Rechnung verschickt', r.no);   // ohne Adresse: Empfänger liegen im Tresor
    return { sent: true, to: v.recipient.email };
  }
  admin.post('/invoices/:id/send', P, versandSperre(async (req, res) => {
    const r = invOr404(req, res); if (!r) return;
    if (r.status === 'storniert') return bad(res, 'Die Rechnung ist storniert.');
    try { res.json(await sendInvoice(r.id, req)); } catch (e) { bad(res, e.message); }
  }));
  admin.post('/invoices/:id/remind', P, versandSperre(async (req, res) => {
    const r = invOr404(req, res); if (!r) return;
    if (r.status !== 'offen') return bad(res, 'Nur offene Rechnungen lassen sich anmahnen.');
    if (r.charge_id) { const st = ((await ctx.callHooks('chargeStatus', [r.charge_id])).find(x => x.id === 'mitglieder') || {}).result || {};
      if ((st[r.charge_id] || {}).teil) return bad(res, 'Ein Teil dieser Rechnung ist schon bezahlt – die Erinnerung würde den vollen Betrag nennen. Den Rest bitte in den Mitgliedern unter „Offene Posten“ anmahnen.'); }
    try { res.json(await sendInvoice(r.id, req, { reminder: true })); } catch (e) { bad(res, e.message); }
  }));
  /* Rechnung an ein Mitglied mit Posten in der Mitgliederverwaltung: bezahlt wird dort mitgebucht. Steckt der Posten schon in einer
     Lastschrift (oder ist die Mitgliederverwaltung aus), würde „bezahlt“ hier nur die Rechnung ändern – das Mitglied zahlte doppelt. */
  const NO_MV = 'Zu dieser Rechnung gehört ein Posten in der Mitgliederverwaltung – bitte erst die Mitgliederverwaltung einschalten.';
  async function chargeBlock(r) {
    if (!r.charge_id) return '';
    if (!ctx.isModuleActive('mitglieder')) return NO_MV;
    const st = ((await ctx.callHooks('chargeStatus', [r.charge_id])).find(x => x.id === 'mitglieder') || {}).result || {};
    const c = st[r.charge_id];
    return c && c.status === 'eingezogen' ? 'Der zugehörige Posten steckt gerade in einer Lastschrift – das Geld kommt über den Einzug. Kommt die Lastschrift zurück, die Zahlung bitte in der Mitgliederverwaltung buchen.' : '';
  }
  admin.post('/invoices/:id/paid', P, ar(async (req, res) => {
    const r = invOr404(req, res); if (!r) return;
    if (r.status !== 'offen') return bad(res, 'Diese Rechnung ist nicht offen.');
    { const e = await chargeBlock(r); if (e) return bad(res, e); }
    const b = req.body || {};
    const date = isDate(b.date) ? b.date : today(), via = ['ueberweisung', 'bar', 'lastschrift', 'verrechnet'].includes(b.via) ? b.via : 'ueberweisung';
    db.prepare("UPDATE bh_invoice SET status = 'bezahlt', paid_at = ?, paid_via = ? WHERE id = ?").run(date, via, r.id);
    if (r.charge_id) await ctx.callHooks('chargePaid', r.charge_id, date, via);
    ctx.audit(req.user, 'Rechnung bezahlt', `${r.no} ${euro(r.gross)} (${via})`);
    res.json({ ok: true });
  }));
  admin.post('/invoices/:id/unpaid', P, (req, res) => {
    const r = invOr404(req, res); if (!r) return;
    if (r.status !== 'bezahlt' || r.kind === 'member') return bad(res, r.kind === 'member' ? 'Zahlungen von Mitgliedern werden in den Mitgliedern gebucht.' : 'Die Rechnung ist nicht als bezahlt markiert.');
    if (r.paid_via === VIA_KA) return bad(res, 'Diese Rechnung ist per Kontoauszug bezahlt – bitte dort die Zuordnung aufheben.');
    db.prepare("UPDATE bh_invoice SET status = 'offen', paid_at = NULL, paid_via = NULL WHERE id = ?").run(r.id);
    ctx.audit(req.user, 'Rechnung wieder offen', r.no);
    res.json({ ok: true });
  });
  const REFUND = { bar: 'bar zurückgezahlt', ueberweisung: 'zurücküberwiesen', verrechnet: 'noch nicht zurückgezahlt' };
  admin.post('/invoices/:id/cancel', P, ar(async (req, res) => {
    const r = invOr404(req, res); if (!r) return;
    if (r.status === 'storniert') return bad(res, 'Schon storniert.');
    const reason = one((req.body || {}).reason, 200);
    if (reason.length < 3) return bad(res, 'Bitte kurz begründen.');
    if (r.charge_id && !ctx.isModuleActive('mitglieder')) return bad(res, NO_MV);
    // schon bezahlt: nie still stornieren – erst sagen, was mit dem Geld passiert (Rechnungen mit Posten klärt die Mitgliederverwaltung, siehe unten)
    const paid = r.status === 'bezahlt' && !r.charge_id, refund = (req.body || {}).refund;
    if (paid && !REFUND[refund]) return res.status(409).json({ error: `Diese Rechnung ist schon bezahlt (${euro(r.gross)}). Bitte wählen: bar zurückgezahlt, zurücküberwiesen oder noch nicht zurückgezahlt.`, refund: true, cents: r.gross });
    if (paid && refund === 'bar') { const nein = K.hooks.barRueckzahlung(steuerTeile(r).map(([key, cents]) => ({ key, cents }))); if (nein) return bad(res, nein); }
    if (r.charge_id) {
      const out = (await ctx.callHooks('cancelCharge', r.charge_id, reason, uname(req))).find(x => x.id === 'mitglieder');
      if (ctx.isModuleActive('mitglieder') && !out) return bad(res, 'Der zugehörige Posten bei den Mitgliedern lässt sich hier nicht stornieren (laufende Lastschrift oder schon bezahlt) – bitte dort stornieren, die Rechnung folgt dann von selbst.');
    }
    db.prepare("UPDATE bh_invoice SET status = 'storniert', cancel_reason = ?, refund_via = ?, refund_at = ? WHERE id = ?").run(reason, paid ? refund : null, paid ? today() : null, r.id);
    ctx.audit(req.user, 'Rechnung storniert', `${r.no}: ${reason}${paid ? ` – ${euro(r.gross)} ${REFUND[refund]}` : ''}`);
    try { await invoicePdf(db.prepare('SELECT * FROM bh_invoice WHERE id = ?').get(r.id)); } catch (e) { console.error('Buchhaltung – Storno einfrieren:', e.message); }
    res.json({ ok: true });
  }));
  /* Jahresrechnungen: alle aktiven Firmen mit hinterlegten Positionen, je Jahr nur einmal */
  admin.get('/yearly', P, (req, res) => {
    const year = int(req.query.year) || Number(today().slice(0, 4));
    const s = settings();
    res.json({ year, rows: db.prepare("SELECT * FROM bh_partner WHERE active = 1 ORDER BY name COLLATE NOCASE").all().map(p => {
      const items = J(p.items, []); const t = totals(items, s.small_business);
      const done = db.prepare("SELECT no FROM bh_invoice WHERE partner_id = ? AND yearly = ? AND status != 'storniert'").get(p.id, year);
      return { id: p.id, name: p.name, email: p.email, items, gross: t.gross, done: done ? done.no : null };
    }).filter(r => r.items.length) });
  });
  admin.post('/yearly', P, ar(async (req, res) => {
    if (!ctx.uhrOk()) return bad(res, ctx.uhrMsg, 409);   // falsche Uhrzeit nach dem Start: keine Jahresrechnungen mit falschem Datum
    const b = req.body || {};
    const year = int(b.year) || Number(today().slice(0, 4));
    const ids = new Set((Array.isArray(b.partner_ids) ? b.partner_ids : []).map(Number));
    const out = [], skipped = [];
    for (const p of db.prepare('SELECT * FROM bh_partner WHERE active = 1 ORDER BY name COLLATE NOCASE').all()) {
      if (ids.size && !ids.has(p.id)) continue;
      const items = J(p.items, []); if (!items.length) continue;
      if (db.prepare("SELECT 1 FROM bh_invoice WHERE partner_id = ? AND yearly = ? AND status != 'storniert'").get(p.id, year)) { skipped.push(p.name); continue; }
      try {
        const r = await createInvoice({ kind: 'partner', partner_id: p.id, items, date: b.date, due_date: b.due_date, period: one(b.period, 80) || `${year}` }, uname(req), { yearly: year });
        let sent = false; if (b.send && p.email && ctx.mail.ready()) { try { await sendInvoice(r.id, req); sent = true; } catch (e) { console.error('Buchhaltung: Rechnung angelegt, aber nicht versendet:', e.message); } }
        out.push({ ...r, name: p.name, sent });
      } catch (e) { skipped.push(`${p.name} (${e.message})`); }
    }
    ctx.audit(req.user, 'Jahresrechnungen erstellt', `${year}: ${out.length} ${out.length === 1 ? 'Rechnung' : 'Rechnungen'}`);
    res.json({ created: out, skipped });
  }));

  /* ---------- Spendenquittungen ---------- */
  const donView = d => ({ ...d, donor: J(d.donor, {}), sach_docs: Boolean(d.sach_docs) });
  admin.get('/donations', P, (req, res) => {
    const q = req.query, w = [], a = [];
    if (q.year) { w.push('year = ?'); a.push(int(q.year)); }
    if (q.status && q.status !== 'alle') { w.push('status = ?'); a.push(q.status); }
    res.json(db.prepare(`SELECT * FROM bh_donation ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY date DESC, id DESC LIMIT 1000`).all(...a).map(donView));
  });
  admin.post('/donations', P, ar(async (req, res) => {
    const b = req.body || {};
    if (!(S('finanzamt') && (S('fa_tax_no') || S('tax_no')) && S('bescheid_date') && S('zwecke'))) return bad(res, 'Bitte zuerst unter Buchhaltung → Einstellungen die Angaben zum Freistellungsbescheid eintragen (Finanzamt, Steuernummer, Datum, Zwecke).');
    const type = ['member', 'partner', 'einmalig'].includes(b.donor_type) ? b.donor_type : 'einmalig';
    let donor, memberId = null, partnerId = null;
    if (type === 'member') { const m = await memberAddr(int(b.member_id)); if (!m) return bad(res, 'Bitte ein Mitglied wählen.'); memberId = m.id; donor = { name: m.name, street: m.street || '', zip: m.zip || '', city: m.city || '', email: m.email || '' }; }
    else if (type === 'partner') { const p = partnerRow(int(b.partner_id)); if (!p) return bad(res, 'Bitte eine Firma wählen.'); partnerId = p.id; donor = { name: p.name, street: p.street || '', zip: p.zip || '', city: p.city || '', email: p.email || '' }; }
    else { const d = b.donor || {}; donor = { name: one(d.name, 100), street: one(d.street, 100), zip: one(d.zip, 10), city: one(d.city, 60), email: one(d.email, 120).toLowerCase() }; if (donor.name.length < 3) return bad(res, 'Bitte Namen des Spenders eintragen.'); if (!mailOk(donor.email)) return bad(res, 'Die E-Mail-Adresse ist ungültig.'); }
    if (!donor.street || !donor.city) return bad(res, `Für die Spendenquittung braucht es die vollständige Anschrift von ${donor.name}.`);
    const kind = ['geld', 'sach', 'verzicht'].includes(b.kind) ? b.kind : 'geld';
    const cents = Math.round(Number(b.cents));
    if (!Number.isFinite(cents) || cents <= 0 || cents > 100000000) return bad(res, 'Bitte den Betrag bzw. Wert eintragen.');
    if (!isDate(b.date) || b.date > today()) return bad(res, 'Bitte den Tag der Zuwendung angeben (nicht in der Zukunft).');
    const item = txt(b.item, 600);
    if (kind === 'sach' && item.length < 5) return bad(res, 'Bei einer Sachspende bitte genau beschreiben, was gespendet wurde (Bezeichnung, Alter, Zustand, Kaufpreis).');
    if (kind === 'verzicht' && item.length < 5) return bad(res, 'Bitte angeben, auf welche Aufwendungen verzichtet wurde (z. B. Fahrtkosten Turnier am …).');
    const year = Number(b.date.slice(0, 4));
    let id, no;
    db.transaction(() => {
      no = nextNo('bh_donation', S('don_prefix'), year);
      id = Number(db.prepare('INSERT INTO bh_donation(no, year, donor_type, member_id, partner_id, donor, kind, date, cents, item, sach_origin, sach_docs, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(no, year, type, memberId, partnerId, JSON.stringify(donor), kind, b.date, cents, item || null, kind === 'sach' ? (['betrieb', 'privat'].includes(b.sach_origin) ? b.sach_origin : 'unbekannt') : null, b.sach_docs ? 1 : 0, uname(req)).lastInsertRowid);
    })();
    ctx.audit(req.user, 'Spendenquittung erstellt', `${no}: ${euro(cents)}`);   // ohne Spendernamen (Tresor)
    try { await donationPdf(db.prepare('SELECT * FROM bh_donation WHERE id = ?').get(id)); } catch (e) { console.error('Buchhaltung – Quittung einfrieren:', e.message); }
    res.json({ id, no });
  }));
  const donOr404 = (req, res) => { const r = db.prepare('SELECT * FROM bh_donation WHERE id = ?').get(int(req.params.id)); if (!r) bad(res, 'Nicht gefunden.', 404); return r; };
  admin.get('/donations/:id/pdf', P, ar(async (req, res) => {
    const d = donOr404(req, res); if (!d) return;
    let buf; try { buf = await donationPdf(d); } catch (e) { return bad(res, e.message, 409); }
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${fileName('Zuwendungsbestaetigung', d.no)}"` }).send(buf);
  }));
  /** Zuwendungsbestätigung als Mail – für Versand, Vorschau und Muster (Mailart buchhaltung.spende) */
  async function donationMail(d, user, { preview = false } = {}) {
    const v = donView(d), cl = club();
    return { mailart: 'buchhaltung.spende', to: v.donor.email, subject: `Ihre Zuwendungsbestätigung ${d.no} – ${cl.name}`,
      text: ['Guten Tag,', '', `herzlichen Dank für Ihre ${d.kind === 'sach' ? 'Sachspende' : 'Spende'} vom ${deD(d.date)} über ${euro(d.cents)}!`, 'Die Zuwendungsbestätigung für das Finanzamt finden Sie im Anhang.', '', 'Mit freundlichen Grüßen', cl.name].join('\n'),
      attachments: [{ filename: fileName('Zuwendungsbestaetigung', d.no), content: preview && !d.pdf_file ? await pdfDonation(d) : await donationPdf(d) }],
      log: { art: 'spende', memberId: d.member_id || null, by: user || null, name: v.donor.name || '' } };
  }
  /* Mailarten (Einstellungen › E-Mails, Vorschau vor dem Senden): Muster mit erfundenen Werten über dieselben Funktionen */
  const fail = (m, status) => Object.assign(new Error(m), { status });
  const MUSTER_ADDR = { name: 'Max Mustermann', street: 'Musterweg 12', zip: '12345', city: 'Musterstadt', email: 'max.mustermann@beispiel.de', member_no: '1001' };
  const musterInv = () => ({ id: 0, no: `${settings().inv_prefix || 'R-'}${today().slice(0, 4)}-0042`, kind: 'partner', date: today(), due_date: today(), period: '', status: 'offen', reminders: 0, partner_id: null, member_id: null, charge_id: null,
    recipient: JSON.stringify({ ...MUSTER_ADDR, name: 'Muster GmbH', contact: 'Max Mustermann' }), items: JSON.stringify([{ text: 'Bandenwerbung Platz 1, Saison', qty: 1, unit_cents: 25000, vat: 19 }]),
    bank: null, small_business: S('small_business') === '1' ? 1 : 0, net: 25000, vat: 4750, gross: 29750, intro: '', note: '' });
  const invFor = async (p, req, reminder) => {
    const r = db.prepare('SELECT * FROM bh_invoice WHERE id = ?').get(int(p.id));
    if (!r) throw fail('Rechnung nicht gefunden.', 404);
    if (r.status === 'storniert') throw fail('Die Rechnung ist storniert.');
    if (!invView(r).recipient.email) throw fail('Für diesen Empfänger ist keine E-Mail-Adresse hinterlegt.');
    return [await invoiceMail(r, req.user, { reminder, preview: true })];
  };
  ctx.hooks.mailArten = () => [
    { id: 'rechnung', name: 'Rechnung', anlass: 'Wenn eine Rechnung per E-Mail verschickt wird.', empfaenger: 'Firma, Sponsor oder Mitglied', recht: ['buchhaltung'],
      muster: () => invoiceMail(musterInv(), null, { preview: true }), vorschau: (p, req) => invFor(p, req, false) },
    { id: 'erinnerung', name: 'Zahlungserinnerung', anlass: 'Wenn zu einer überfälligen Rechnung eine Zahlungserinnerung verschickt wird.', empfaenger: 'Firma, Sponsor oder Mitglied', recht: ['buchhaltung'],
      muster: () => invoiceMail(musterInv(), null, { reminder: true, preview: true }), vorschau: (p, req) => invFor(p, req, true) },
    { id: 'spende', name: 'Zuwendungsbestätigung', anlass: 'Wenn eine Spendenquittung per E-Mail verschickt wird.', empfaenger: 'Spender', recht: ['buchhaltung'],
      muster: () => donationMail({ id: 0, no: `${S('don_prefix') || 'S'}${today().slice(0, 4)}-0007`, kind: 'geld', date: today(), cents: 15000, item: null, sach_origin: null, sach_docs: 0, member_id: null, status: 'aktiv', donor: JSON.stringify(MUSTER_ADDR) }, null, { preview: true }),
      vorschau: async (p, req) => {
        const d = db.prepare('SELECT * FROM bh_donation WHERE id = ?').get(int(p.id));
        if (!d) throw fail('Spendenquittung nicht gefunden.', 404);
        if (d.status !== 'aktiv') throw fail('Diese Spendenquittung ist storniert.');
        if (!donView(d).donor.email) throw fail('Für diesen Spender ist keine E-Mail-Adresse hinterlegt.');
        return [await donationMail(d, req.user, { preview: true })];
      } },
  ];
  admin.post('/donations/:id/send', P, ar(async (req, res) => {
    const d = donOr404(req, res); if (!d) return;
    if (d.status !== 'aktiv') return bad(res, 'Diese Spendenquittung ist storniert.');
    const v = donView(d);
    if (!ctx.mail.ready()) return bad(res, 'Für den Versand ist noch kein Postfach eingerichtet (Einstellungen → Postfach).');
    if (!v.donor.email) return bad(res, `Für ${v.donor.name} ist keine E-Mail-Adresse hinterlegt – bitte das PDF ausdrucken.`);
    await ctx.mail.send(await donationMail(d, req.user));
    db.prepare('UPDATE bh_donation SET sent_at = ? WHERE id = ?').run(ctx.nowTs(), d.id);
    ctx.audit(req.user, 'Spendenquittung verschickt', d.no);   // ohne Adresse (Tresor)
    res.json({ sent: true, to: v.donor.email });
  }));
  admin.post('/donations/:id/cancel', P, (req, res) => {
    const d = donOr404(req, res); if (!d) return;
    if (d.status !== 'aktiv') return bad(res, 'Schon storniert.');
    const reason = one((req.body || {}).reason, 200); if (reason.length < 3) return bad(res, 'Bitte kurz begründen.');
    db.prepare("UPDATE bh_donation SET status = 'storniert', cancel_reason = ? WHERE id = ?").run(reason, d.id);
    ctx.audit(req.user, 'Spendenquittung storniert', `${d.no}: ${reason}`);
    res.json({ ok: true });
  });

  /* ---------- Übersicht, Erinnerungen, Funktionsdatei ---------- */
  /* für den Kern: Konto zusammengeführt (intoId) oder gelöscht (null) – Rechnungen und Spendenbescheinigungen behalten den Empfängertext,
     der Verweis aufs Mitglied wandert bzw. entfällt (keine Fremdschlüssel, daher hier) */
  /* Mitglied löschen: offene Rechnungen sperren (bezahlte, stornierte und Spendenquittungen bleiben mit Namen erhalten) */
  ctx.hooks.privacyRecord = () => [...K.hooks.privacyRecord(), { purpose: 'Rechnungen und Spendenquittungen, Buchführung', data: 'Name, Anschrift, Rechnungen, Zahlungen, Spenden', persons: 'Mitglieder, Sponsoren, Geschäftspartner, Spender', frist: 'Rechnungen und Quittungen als Belege 8 Jahre, Bücher 10 Jahre (gesetzlich), nicht automatisch gelöscht' }];
  /* Datenauskunft: Rechnungen und Spendenquittungen an das Mitglied */
  ctx.hooks.memberData = id => ({
    rechnungen: db.prepare('SELECT no AS nummer, date AS datum, recipient AS empfaenger, gross AS brutto_cent, status FROM bh_invoice WHERE member_id = ? ORDER BY date').all(id),
    spenden: db.prepare('SELECT no AS nummer, date AS datum, kind AS art, cents AS cent, status FROM bh_donation WHERE member_id = ? ORDER BY date').all(id),
  });
  ctx.hooks.memberLinks = id => {
    const n = db.prepare("SELECT COUNT(*) n FROM bh_invoice WHERE member_id = ? AND status = 'offen'").get(id).n;
    return n ? [`${n} offene ${n === 1 ? 'Rechnung' : 'Rechnungen'}`] : [];
  };
  ctx.hooks.memberRemoved = (fromId, intoId) => {
    for (const t of ['bh_invoice', 'bh_donation']) db.prepare(`UPDATE ${t} SET member_id = ? WHERE member_id = ?`).run(intoId, fromId);
  };
  /* Kontoauszug (Kern: src/kontoauszug.js): Zahlungseingänge den offenen Rechnungen zuordnen. Rechnungen an Mitglieder mit Posten
     in der Mitgliederverwaltung bucht nur diese (die Rechnung zieht über chargeStatus nach) – nie beides. */
  const hasNo = (purpose, no) => { const n = String(no).toUpperCase().replace(/[^A-Z0-9]/g, ''); return n.length >= 4 && new RegExp(`(?<![A-Z0-9])${[...n].join('[\\s./_-]*')}(?![0-9])`).test(String(purpose || '').toUpperCase()); };
  const openInvoices = () => db.prepare("SELECT * FROM bh_invoice WHERE status = 'offen' ORDER BY date, id").all().filter(r => !(r.charge_id && ctx.isModuleActive('mitglieder')));
  const invWho = r => { const n = J(r.recipient, {}).name || ''; return r.kind === 'member' ? ctx.require('./db').lastFirst(n) : n; };
  ctx.hooks.paymentPerm = () => 'buchhaltung';
  ctx.hooks.paymentDebits = K.hooks.paymentDebits;   // Abbuchungen im Kontoauszug behalten: sie werden zu Ausgaben
  ctx.hooks.paymentCandidates = entries => {
    const inv = openInvoices(), out = K.hooks.paymentCandidates(entries);
    for (const e of entries) {
      if (e.kind !== 'eingang' || e.cents <= 0) continue;
      for (const r of inv) {
        if (!hasNo(e.purpose, r.no)) continue;
        if (e.cents === r.gross) out.push({ entry: e.id, key: `i:${r.id}`, label: `Rechnung ${r.no} – ${invWho(r)}`, cents: r.gross, level: 'sicher' });
        else if (e.cents > r.gross) out.push({ entry: e.id, key: `i:${r.id}`, label: `Rechnung ${r.no} – ${invWho(r)}`, cents: r.gross, level: 'wahrscheinlich', note: `Überzahlung – Rechnung ${euro(r.gross)}, ${euro(e.cents - r.gross)} bleiben ohne Zuordnung` });
      }
    }
    return out;
  };
  ctx.hooks.paymentTargets = () => [...openInvoices().map(r => ({ key: `i:${r.id}`, label: `Rechnung ${r.no} – ${invWho(r)}`, sub: `vom ${deD(r.date)}`, cents: r.gross, kind: 'zahlung' })), ...K.hooks.paymentTargets()];
  ctx.hooks.applyPayment = (key, o) => {
    if (String(key).startsWith('a:')) return K.hooks.applyPayment(String(key), o);
    const e = o.entry;
    const r = db.prepare('SELECT * FROM bh_invoice WHERE id = ?').get(Number(String(key).replace(/^i:/, '')));
    const no = msg => Object.assign(new Error(msg), { fachlich: true });
    if (!r || !/^i:\d+$/.test(key)) throw no('Diese Rechnung gibt es nicht.');
    if (r.status !== 'offen') throw no(`Rechnung ${r.no} ist nicht mehr offen.`);
    if (r.charge_id && ctx.isModuleActive('mitglieder')) throw no(`Rechnung ${r.no} wird über die offenen Posten der Mitglieder bezahlt.`);
    if (e.kind !== 'eingang' || e.cents < r.gross) throw no(`Der Betrag reicht nicht für Rechnung ${r.no} (${euro(r.gross)}) – Teilzahlungen bitte in der Buchhaltung klären.`);
    db.prepare("UPDATE bh_invoice SET status = 'bezahlt', paid_at = ?, paid_via = ? WHERE id = ? AND status = 'offen'").run(e.booking_date, VIA_KA, r.id);
    return { cents: r.gross, label: `Rechnung ${r.no} – ${invWho(r)}`, ref: { id: r.id, date: e.booking_date } };
  };
  ctx.hooks.undoPayment = (key, ref) => {
    if (String(key).startsWith('a:')) return K.hooks.undoPayment(String(key), ref);
    const r = ref && db.prepare('SELECT * FROM bh_invoice WHERE id = ?').get(ref.id);
    if (r && r.status === 'storniert' && r.refund_via) throw Object.assign(new Error(`Rechnung ${r.no} ist storniert und das Geld als Rückzahlung gebucht – die Zuordnung bleibt deshalb bestehen.`), { fachlich: true });
    if (!r || r.status !== 'bezahlt' || r.paid_via !== VIA_KA || r.paid_at !== ref.date) throw Object.assign(new Error(`Rechnung ${r ? r.no : ''} wurde inzwischen geändert – bitte das zuerst zurücknehmen.`), { fachlich: true });
    db.prepare("UPDATE bh_invoice SET status = 'offen', paid_at = NULL, paid_via = NULL WHERE id = ?").run(r.id);
    return true;
  };
  /* Einrichtungs-Assistent (Verein › Einrichtung): eigene Schritte – zeigen auf die vorhandenen Karten, done prüft die eigenen Daten */
  /* Probe-Wiederherstellung: Zählerstände (nur Anzahlen) */
  ctx.hooks.probeCounts = () => [{ label: 'Belege', n: db.prepare("SELECT COUNT(*) n FROM bh_invoice").get().n }, { label: 'Firmen und Personen', n: db.prepare("SELECT COUNT(*) n FROM bh_partner").get().n }, ...K.hooks.probeCounts()];
  ctx.hooks.setupSteps = () => [
    { id: 'rechnungen', title: 'Rechnungen und Steuer', text: 'Nummernkreis, Zahlungsziel und Angaben zum Finanzamt für Rechnungen und Spendenquittungen.', page: 'bh-einstellungen', card: ['Rechnungen', 'Steuer & Finanzamt'], leer: !S('tax_no') && !S('fa_tax_no') && !S('vat_id') },
  ];
  /** Zahl an der Seitenleiste der Verwaltung (api/admin/badges): überfällige Rechnungen (Stand wie in der Übersicht des Moduls) */
  ctx.hooks.adminBadges = async user => {
    if (!user.perms.includes('buchhaltung')) return {};
    await syncMemberInvoices();
    return { 'bh-rechnungen': db.prepare("SELECT COUNT(*) n FROM bh_invoice WHERE status = 'offen' AND due_date < ?").get(today()).n };
  };
  ctx.hooks.overview = async user => {
    await syncMemberInvoices();
    const open = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(gross),0) c FROM bh_invoice WHERE status = 'offen'").get();
    const over = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(gross),0) c FROM bh_invoice WHERE status = 'offen' AND due_date < ?").get(today());
    const alerts = [...(over.n ? [{ level: 'a', text: `${over.n} ${over.n === 1 ? 'Rechnung' : 'Rechnungen'} überfällig (${euro(over.c)}) – Zahlungserinnerung schicken?`, go: 'bh-rechnungen', link: 'Ansehen' }] : []), ...(user && user.perms && user.perms.includes('ausgaben') ? K.hooks.overview() : [])];
    const y = Number(today().slice(0, 4));
    const pend = db.prepare("SELECT COUNT(*) n FROM bh_partner p WHERE p.active = 1 AND p.items != '[]' AND NOT EXISTS (SELECT 1 FROM bh_invoice i WHERE i.partner_id = p.id AND i.yearly = ? AND i.status != 'storniert')").get(y).n;
    return { kpis: [{ l: 'Offene Rechnungen', v: euro(open.c) }, { l: 'Rechnungen offen', v: open.n, note: open.n === 1 ? ctx.T('{0} Rechnung offen', [open.n]) : ctx.T('{0} Rechnungen offen', [open.n]) }, { l: `Jahresrechnungen ${y} offen`, v: pend }], alerts };
  };
  /* Suche (Strg/⌘ K): Rechnungen nach Nummer oder Empfänger, Firmen nach Name oder Kundennummer – ohne Beträge und Bankdaten.
     Der Empfänger steht verschlüsselt (Tresor); gesperrt zählt der Name der Firma bzw. des Mitglieds, Rechnungen an Mitglieder fallen dann weg (Personen). */
  ctx.hooks.search = s => {
    const lf = ctx.require('./db').lastFirst;
    const inv = db.prepare('SELECT i.id, i.no, i.kind, i.date, i.status, i.recipient, p.name AS pname, m.name AS mname FROM bh_invoice i LEFT JOIN bh_partner p ON p.id = i.partner_id LEFT JOIN members m ON m.id = i.member_id').all()
      .filter(r => !(s.locked && r.kind === 'member')).map(r => { const n = J(r.recipient, {}).name || (r.kind === 'member' ? r.mname : r.pname) || ''; return { ...r, who: r.kind === 'member' ? lf(n) : n }; });
    const w = s.where('name', 'customer_no');
    const firms = db.prepare(`SELECT id, name, city, active FROM bh_partner WHERE ${w.sql}`).all(...w.args);
    return [
      { group: 'Rechnungen', art: 'rechnung', page: 'bh-rechnungen', hits: s.pick(inv, r => [r.who, r.no]).map(r => ({ id: r.id, label: r.who || r.no, person: r.kind === 'member', score: r._score,
        sub: [`${ctx.T('Nr.')} ${r.no}`, deD(r.date), r.status] })) },
      { group: 'Firmen & Sponsoren', art: 'firma', page: 'bh-firmen', hits: s.pick(firms, r => [r.name]).map(r => ({ id: r.id, label: r.name, person: false, score: r._score, sub: [r.city, r.active ? '' : 'inaktiv'] })) },
    ];
  };
  /* GoBD (src/gobd.js): Tabellen fürs Änderungsjournal, Zahlungseingänge je Erlösart (Rechnungen mit offenem Posten bucht die Mitgliederverwaltung) */
  const rateKey = (inv, v) => `bh.${inv.kind === 'member' ? 'mitglied' : 'firma'}.${inv.small_business ? 0 : VATS.includes(Number(v)) ? Number(v) : 19}`;
  /** Rechnungsbetrag je Steuersatz → [[Erlösart, Cent brutto]] */
  const steuerTeile = inv => {
    const by = new Map();
    for (const it of J(inv.items, [])) { const k = rateKey(inv, it.vat); by.set(k, (by.get(k) || 0) + Math.round((Number(it.qty) || 0) * (Number(it.unit_cents) || 0))); }
    const parts = [...by.entries()].map(([k, net]) => [k, net + Math.round(net * Number(k.split('.').pop()) / 100)]);   // wie totals(): USt je Satz gerundet
    if (parts.length) parts[parts.length - 1][1] += inv.gross - parts.reduce((t, [, c]) => t + c, 0);   // Rundung: Summe = Rechnungsbetrag
    return parts;
  };
  ctx.hooks.gobdTables = () => [
    { table: 'bh_invoice', date: 'date', paid: inv => {
      if (!(inv.status === 'bezahlt' || (inv.status === 'storniert' && inv.refund_via)) || !inv.paid_at || (inv.charge_id && ctx.isModuleActive('mitglieder'))) return [];
      const parts = steuerTeile(inv); if (!parts.length) return [];
      const name = () => (J((db.prepare('SELECT recipient FROM bh_invoice WHERE id = ?').get(inv.id) || {}).recipient, {}) || {}).name || '';   // Empfänger steht verschlüsselt (Tresor), nicht im Journal – erst lesen, wenn ein Export ihn braucht
      const viaOf = ctx.require('./gobd').viaOf, buche = (sign, via, date, text, x) => parts.map(([key, cents]) => ({ cents: sign * cents, key, via: viaOf(via), date, text, doc: inv.no, ...x, get name() { return name(); } }));
      return [...buche(1, inv.paid_via, inv.paid_at, `Rechnung ${inv.no}`), ...(inv.status === 'storniert' ? buche(-1, inv.refund_via, inv.refund_at, `Rückzahlung: Rechnung ${inv.no}`, { rueck: 1 }) : [])];   // Eingang bleibt, Rückzahlung an ihrem Tag
    } },
    { table: 'bh_donation', date: 'date' },
    { table: 'bh_partner', date: null, cols: ['id', 'name', 'contact', 'street', 'zip', 'city', 'country', 'vat_id', 'customer_no', 'active'] },
    ...K.hooks.gobdTables(),
  ];
  ctx.hooks.barRueckzahlung = K.hooks.barRueckzahlung;
  ctx.hooks.gobdKeys = () => [
    ...VATS.map(v => ({ key: `bh.firma.${v}`, label: `Rechnungen an Firmen und Sponsoren (${v} % USt)`, sphere: 'wgb' })),
    ...VATS.map(v => ({ key: `bh.mitglied.${v}`, label: `Rechnungen an Mitglieder ohne offenen Posten (${v} % USt)`, sphere: '' })),
    ...K.hooks.gobdKeys(),
  ];
  ctx.hooks.exportConfig = () => ({ settings: Object.fromEntries(Object.keys(DEF).filter(k => k !== 'cash_map').map(k => [k, S(k)])),   // Zuordnung der Bareinnahmen zu Kassen gilt nur in dieser Installation
    partners: db.prepare('SELECT name, contact, street, zip, city, country, email, phone, vat_id, customer_no, items, note, active FROM bh_partner').all(), ...K.hooks.exportConfig() });
  /* Import: gleicher Firmenname (ohne Groß-/Kleinschreibung) → aktualisieren, sonst neu anlegen, nie löschen */
  ctx.hooks.importConfig = (data, { user } = {}) => {
    if (!data || typeof data !== 'object') throw new Error('Leere Funktionsdatei.');
    const z = konfigio.zaehler(); let ungueltig = 0;
    db.transaction(() => {
      if (data.settings && typeof data.settings === 'object') {   // gleiche Prüfung wie in der Verwaltung (Vorsilben, E-Mail, Datum …)
        const st = Object.fromEntries(Object.entries(data.settings).filter(([k, v]) => k in DEF && k !== 'cash_map' && typeof v === 'string' && !(k === 'email' && !v))), e = [];
        if (st.small_business !== undefined) st.small_business = st.small_business === '1';   // im Export steht „0“/„1“ als Text
        applySettings(st, e); if (e.length) ungueltig += e.length;
      }
      const have = new Map(db.prepare('SELECT * FROM bh_partner').all().map(p => [p.name.toLowerCase(), p]));
      for (const p of konfigio.liste(data.partners, 500)) {
        const found = have.get(String(p.name || '').trim().toLowerCase());
        const r = partnerInput(p.items !== undefined ? { ...p, items: J(p.items, []) } : p, found || {}); if (r.error) { ungueltig++; continue; }
        z('Firmen', konfigio.schreibe(db, 'bh_partner', r.v, found));
        if (!found) have.set(r.v.name.toLowerCase(), { ...r.v, id: Number(db.prepare('SELECT id FROM bh_partner WHERE name = ?').pluck().get(r.v.name)) });
      }
      // Ausgabearten und Kassen: wie in der Verwaltung nur mit dem Recht „Ausgaben & Kasse“
      if (!user || user.perms.includes('ausgaben')) ungueltig += K.hooks.importConfig(data, z, konfigio);
      else if ((data.expenseTypes || []).length || (data.cashes || []).length) z.hinweis('Ausgabearten und Kassen nicht übernommen – dafür fehlt dir das Recht „Ausgaben & Kasse“');
    })();
    if (ungueltig) z.hinweis(`${ungueltig} ungültige Einträge übersprungen`);
    z.hinweis('Bankkonten stehen unter Einstellungen → Bankkonten');
    return z.text();
  };
}

module.exports = { activate, totals, cleanItems };

'use strict';
/* Zentraler E-Mail-Versand: ein Postfach für alle Module (Bestellung, Zeiterfassung, Erweiterungen).
   Eingetragen unter Einstellungen → Postfach. */
const { getSetting, setSetting } = require('./db');

const K = k => 'mail_smtp_' + k;
const geheim = () => require('./geheim');

function config() {
  const g = k => getSetting(K(k), '');
  const user = g('user');
  // Passwort liegt im Tresor (src/geheim.js) – gesperrt nach einem Neustart: Mails warten (parked)
  const num = (k, def, max) => { const n = parseInt(getSetting(K(k), ''), 10); return n > 0 ? Math.min(n, max) : def; };
  return { host: g('host'), port: Number(g('port')) || 587, user, pass: geheim().get(K('pass'), ''), from: g('from') || user,
    perConn: num('perconn', 20, 500), perHour: num('perhour', 0, 100000) };   // Mails je Verbindung (Standard 20) und je Stunde (0 = unbegrenzt)
}
const ready = () => { const s = config(); return Boolean(s.host && s.from); };
const validMails = v => String(v || '').split(/[,;\s]+/).map(x => x.trim()).filter(Boolean);
const mailOk = v => validMails(v).length > 0 && validMails(v).every(m => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m));
/** Für die Verwaltung: ohne Passwort */
const publicConfig = () => { const s = config(); return { host: s.host, port: s.port, user: s.user, from: s.from, hasPass: Boolean(s.pass) || geheim().has(K('pass')), passLocked: geheim().locked(K('pass')), ready: ready(),
  perConn: s.perConn, perHour: s.perHour || '', queued: queueInfo() }; };

function save(b) {
  const host = String(b.host || '').trim(), from = String(b.from || '').trim(), user = String(b.user || '').trim();
  const port = parseInt(b.port, 10) || 587;
  if (host && !/^[a-z0-9.-]+$/i.test(host)) throw new Error('Bitte nur den Servernamen eintragen, z. B. mail.gmx.net.');
  if (port < 1 || port > 65535) throw new Error('Ungültiger Port.');
  if (from && !mailOk(from)) throw new Error('Absender bitte als E-Mail-Adresse.');
  for (const [k, v] of [['host', host], ['port', String(port)], ['user', user.slice(0, 200)], ['from', from]]) setSetting(K(k), v);
  if (b.pass !== undefined && b.pass !== '') geheim().set(K('pass'), String(b.pass).slice(0, 300));
  if (b.clearPass) geheim().drop(K('pass'));
  // Drosselung: leer = Standard (je Verbindung) bzw. unbegrenzt (je Stunde)
  for (const [k, f, max] of [['perconn', 'perConn', 500], ['perhour', 'perHour', 100000]]) {
    if (b[f] === undefined) continue;
    const raw = String(b[f]).trim(), n = parseInt(raw, 10);
    if (raw && (!(n >= 1) || n > max || String(n) !== raw)) throw new Error(`Bitte bei „Mails je ${f === 'perConn' ? 'Verbindung' : 'Stunde'}“ eine ganze Zahl von 1 bis ${max} eintragen (oder leer lassen).`);
    setSetting(K(k), raw);
  }
  return `${host}:${port}${user ? ' · ' + user : ''}`;
}

function transport(pool, perConn) {
  const s = config();
  if (!s.host || !s.from) throw new Error('Kein Postfach eingerichtet (Einstellungen → Postfach).');
  const nodemailer = require('nodemailer');
  // Demo-Postfach (Beispieldaten): Endung .invalid gibt es nie (RFC 2606) – Mails gelten als gesendet, verlassen aber nie den Rechner
  if (/\.invalid$/i.test(s.host)) return { s, t: nodemailer.createTransport({ jsonTransport: true }) };
  // 465 = verschlüsselt von Anfang an, 587 = Verschlüsselung (STARTTLS) ist Pflicht – sonst könnte jemand sie unterdrücken und das Passwort mitlesen
  return { s, t: nodemailer.createTransport({ host: s.host, port: s.port, secure: s.port === 465, requireTLS: s.port === 587, auth: s.user ? { user: s.user, pass: s.pass } : undefined,
    connectionTimeout: 20000, greetingTimeout: 20000, socketTimeout: 30000, ...(pool ? { pool: true, maxConnections: 1, maxMessages: perConn || s.perConn } : {}) }) };
}
/** Absender: immer das Vereinspostfach (sonst landen Mails im Spam), optional mit Anzeigenamen */
const fromOf = (s, fromName) => (fromName ? { name: String(fromName).replace(/[\r\n"<>]/g, ' ').slice(0, 80), address: s.from } : s.from);
function message(s, { to, cc, bcc, replyTo, subject, text, html, attachments, fromName, raw, card, plainOnly }) {
  if (!mailOk(to)) throw new Error('Keine gültige Empfänger-Adresse.');
  // Anhänge aus dem Tresor (verschlüsselte Dokumente) entschlüsselt mitschicken
  if (attachments && attachments.some(a => a && a.path)) {
    const vault = require('./vault');
    attachments = attachments.map(a => (a && a.path ? (() => { const { path: p, ...rest } = a; return { ...rest, content: vault.readFile(p) }; })() : a));
  }
  if (cc && !mailOk(cc)) throw new Error('Ungültige Adresse bei „Kopie an“.');
  if (replyTo && !mailOk(replyTo)) throw new Error('Ungültige Antwortadresse.');
  if (!raw) {   // Systemmails in der Sprache der Anfrage bzw. der Vereinssprache – selbst geschriebene Mails bleiben, wie sie sind
    const i18n = require('./i18n');
    subject = i18n.tr(String(subject || '')); text = i18n.tr(String(text || ''));
    if (card) card = { ...card, heading: card.heading ? i18n.tr(String(card.heading)) : card.heading, title: card.title ? i18n.tr(String(card.title)) : card.title, before: card.before != null ? i18n.tr(String(card.before)) : card.before, after: card.after != null ? i18n.tr(String(card.after)) : card.after,
      rows: (card.rows || []).map(([k, v]) => [i18n.tr(String(k)), v]), steps: card.steps ? card.steps.map(t => i18n.tr(String(t))) : card.steps, button: card.button && card.button !== true ? { ...card.button, label: i18n.tr(String(card.button.label || '')), note: card.button.note ? i18n.tr(String(card.button.note)) : card.button.note } : card.button,
      calendar: card.calendar ? { ...card.calendar, label: i18n.tr(String(card.calendar.label || 'Zu deinem Kalender hinzufügen')) } : card.calendar };
  }
  // Gestaltete HTML-Fassung (Logo, Vereinsfarbe, Infokarte) – die Textfassung bleibt für Mailprogramme ohne HTML
  if (!html && !plainOnly) {
    try { const r = require('./mailtpl').render({ subject, text, card }); html = r.html; attachments = [...(attachments || []), ...r.attachments]; } catch (e) { console.error('E-Mail-Layout:', e.message); }
  }
  return { from: fromOf(s, fromName), to: validMails(to).join(', '), cc: cc ? validMails(cc).join(', ') : undefined, bcc: bcc ? validMails(bcc).join(', ') : undefined,
    replyTo: replyTo || undefined, subject, text, html: html || undefined, attachments };
}

/** Dieselbe Mail wie beim Versand, aber nicht verschickt – für Vorschau, Muster und „Gesendet“ (src/mailarten.js):
    → { from, to, cc, subject, text, html, attachments } (Logo als Anhang mit cid, Anhänge aus dem Tresor entschlüsselt) */
function build(o) {
  const { direct, log, mailart, hide, platzhalter, ...rest } = o || {};
  const s = config();
  return message({ ...s, from: s.from || 'postfach@verein.invalid' }, rest);
}
/* Jede Versandstelle nennt ihre Mailart (mail.send({ mailart: '<modul>.<art>', … }), angemeldet in src/mailarten.js bzw. hooks.mailArten).
   Fehlt sie, geht die Mail trotzdem raus – nur ein Hinweis im Log (die Testreihe „mailart“ findet solche Stellen schon vorher). */
const warned = new Set();
function checkArt(o) {
  const k = o && o.mailart;
  let ok = false; try { ok = Boolean(k) && require('./mailarten').known(k); } catch (e) { ok = true; }
  if (!ok && !warned.has(String(k))) { warned.add(String(k)); console.error(`E-Mail ohne angemeldete Mailart (${k || 'keine'}): ${String(o && o.subject || '').slice(0, 60)}`); }
}

/** send({ to, cc, replyTo, subject, text, html, attachments, fromName, raw, card }) – card = { before, title, rows: [[k, v]], after, button } für die Infokarte im HTML */
/* Tresor gesperrt (nach einem Neustart, bis sich ein Admin anmeldet): Die Adressen der Mitglieder sind dann Platzhalter
   (gesperrt-<id>@clubwerk.invalid), und das Postfach-Passwort liegt ebenfalls im Tresor. Solche Mails warten verschlüsselt
   und gehen nach dem Entsperren raus – ohne Postfach-Passwort (z. B. Weiterleitung im eigenen Netz) nur die mit Platzhaltern. */
function parked(o, pre) {
  const vault = require('./vault');
  if (!vault.on() || !vault.locked()) return false;
  if (!geheim().locked(K('pass')) && !(vault.hasPlaceholder(o.to) || vault.hasPlaceholder(o.cc) || vault.hasPlaceholder(o.bcc))) return false;
  if (pre) pre(o);
  vault.queueMail(o);
  return true;
}
/* ---------- Vorübergehende Fehler (4xx) und Drosselung ----------
   Antwortet der Mailserver mit 4xx (z. B. 451 „Mails per session limit exceeded“, 421, 450, 452), ist das kein Fehlschlag: die Mail wartet und wird
   automatisch nachgeholt (Pausen 1, 5, 15, dann 60 Minuten, höchstens 24 Stunden). 5xx (z. B. unbekannte Adresse) bleibt sofort ein Fehler.
   Einzelmails warten in derselben Tabelle wie die Mails bei gesperrtem Tresor (vault_mail, Spalte due = nächster Versuch). */
const BACKOFF_MIN = [1, 5, 15, 60], GIVE_UP_MS = 24 * 3600 * 1000, HOUR = 3600 * 1000;
const temporary = e => { const c = Number(e && e.responseCode); return c >= 400 && c < 500; };
const limitHit = e => temporary(e) && /limit|too many|exceed|per (session|connection|hour|day)|rate/i.test(String((e && e.response) || (e && e.message) || ''));
/** Wartezeit in Millisekunden vor dem n-ten Wiederholen (n ab 0) */
const backoffMs = n => BACKOFF_MIN[Math.min(n, BACKOFF_MIN.length - 1)] * (Number(process.env.CW_MAIL_BACKOFF_UNIT) || 60000);   // CW_MAIL_BACKOFF_UNIT: nur für Tests
const sentLog = [];   // Zeitpunkte erfolgreicher Sendungen der letzten Stunde (nur im Speicher; nach einem Neustart beginnt die Zählung neu)
const noteSent = () => { sentLog.push(Date.now()); };
/** 0 = darf senden, sonst Millisekunden bis wieder ein Platz in der Stunde frei ist */
function hourWait() {
  const lim = config().perHour; if (!lim) return 0;
  const now = Date.now(); while (sentLog.length && sentLog[0] <= now - HOUR) sentLog.shift();
  return sentLog.length >= lim ? sentLog[0] + HOUR - now + 1000 : 0;
}
const shortErr = e => String((e && e.message) || e || '').replace(/\s+/g, ' ').slice(0, 300);
function defer(o, e, ms, since) { require('./vault').queueMail(o, { due: Date.now() + ms, since: since || Date.now(), error: shortErr(e) }); }
function queueInfo() {
  try { const r = require('./vault').dueInfo(); return r; } catch (e) { return { n: 0, next: null }; }
}

/** Verlauf „Automatisch“ unter Nachrichten › Gesendet (src/mailer.js recordAuto) – ein Fehler dort darf den Versand nie stören */
function logAuto(log, o, state, err, msg) {
  if (!log) return null;
  try { return require('./mailer').recordAuto(log, o, state, err, msg); } catch (e) { console.error('Mail-Verlauf:', e.message); return null; }
}
/** log = { art, memberId, by, name, via, hide: [Text …] } – vom Vorstand ausgelöste Einzelmails (Willkommen, Austritt, Einladung, Mahnung) erscheinen so mit Text unter Nachrichten › Gesendet;
    hide: Texte (z. B. Einladungslink), die dort nie im Klartext stehen sollen */
/** eine Mail über eine eigene Verbindung → async build(s) → fertige Nachricht (kein Postfach: Fehler sofort, ohne Eintrag im Verlauf) */
const once = () => { const { s, t } = transport(false); return async build => { const msg = build(s); await t.sendMail(msg); return msg; }; };
/** via: Versandweg für viele Mails (bulk().send) – sonst eine eigene Verbindung je Mail */
async function send(o, via) {
  if (!require('./vereinsname').isSet()) throw new Error(require('./vereinsname').MSG);
  checkArt(o);
  const { direct, log, mailart, hide, platzhalter, ...rest } = o;   // direct: Fehler sofort melden statt warten (Testmail)
  if (parked(rest, q => { q.logId = logAuto(log, o, 'wartet') || undefined; })) return { queued: true };
  const wait = direct ? 0 : hourWait();
  if (wait > 0) { rest.logId = logAuto(log, o, 'wartet') || undefined; defer(rest, 'Stundengrenze erreicht', wait); return { queued: true, waiting: true }; }
  const run = via || once();
  try { const msg = await run(s => message(s, rest)); noteSent(); logAuto(log, o, 'ok', null, msg); }
  catch (e) {
    if (!direct && temporary(e)) { rest.logId = logAuto(log, o, 'wartet') || undefined; defer(rest, e, backoffMs(0)); return { queued: true, waiting: true }; }
    logAuto(log, o, 'fehler', e); throw e;
  }
}
/** Viele Mails nacheinander über eine Verbindung: const x = session(); await x.send({…}); x.close(); x.reopen(n) = neue Verbindung mit höchstens n Mails */
function session(perConn) {
  if (!require('./vereinsname').isSet()) throw new Error(require('./vereinsname').MSG);
  let cur = transport(true, perConn); let n = perConn || cur.s.perConn;
  const close = () => { try { cur.t.close(); } catch (e) { /* schon geschlossen */ } };
  return { get perConn() { return n; },
    send: async o => { checkArt(o); const { mailart, hide, platzhalter, ...rest } = o; if (parked(rest)) return { queued: true }; const msg = message(cur.s, rest); await cur.t.sendMail(msg); noteSent(); return { msg }; },
    reopen: m => { close(); n = m || n; cur = transport(true, n); }, close };
}

/** Massenversand (src/versand.js): bulk().send(o) wirkt wie send(o) – Tresor, Stundengrenze, 4xx = warten, Verlauf „Gesendet“ –, aber alle Mails
    gehen über EINE Verbindung zum Postfach (Pool, eine Verbindung, höchstens „Mails je Verbindung“, danach eine neue). Meldet der Server
    „zu viele Mails je Verbindung“, halbiert sich die Zahl und dieselbe Mail geht gleich über eine neue Verbindung (wie bei Rundschreiben). close() am Ende. */
function bulk() {
  let cur = null, perConn = 0, tries = 0;
  const close = () => { if (cur) { try { cur.t.close(); } catch (e) { /* schon geschlossen */ } cur = null; } };
  const via = async build => {
    for (;;) {
      if (!cur) { cur = transport(true, perConn || undefined); perConn = perConn || cur.s.perConn; }
      const msg = build(cur.s);
      try { await cur.t.sendMail(msg); tries = 0; return msg; }
      catch (e) {
        close();   // nach jedem Fehler eine frische Verbindung
        if (limitHit(e) && perConn > 1 && tries < 8) { perConn = Math.max(1, Math.floor(perConn / 2)); tries++; continue; }
        throw e;
      }
    }
  };
  return { send: o => send(o, via), close, get perConn() { return perConn; } };
}

/** Wartende Mails aus der Warteschlange (Tresor entsperrt / Zeit abgelaufen) abarbeiten */
let flushing = false;
async function flushQueue() {
  if (flushing) return 0; flushing = true;
  try {
    const vault = require('./vault');
    return await vault.flushMail(async (o, row) => {
      const wait = hourWait();
      if (wait > 0) return { retry: { ms: wait, error: 'Stundengrenze erreicht', keep: true } };
      const { s, t } = transport(false);
      try { await t.sendMail(message(s, o)); noteSent(); if (o.logId) require('./mailer').markAuto(o.logId, 'ok'); }
      catch (e) { if (temporary(e)) return { retry: { ms: backoffMs(row.tries || 0), error: shortErr(e) } }; throw e; }
    }, { giveUpMs: GIVE_UP_MS });
  } finally { flushing = false; }
}
setInterval(() => { flushQueue().catch(e => console.error('E-Mail-Warteschlange:', e.message)); }, Number(process.env.CW_MAIL_TICK) || 60000).unref();

module.exports = { config, publicConfig, ready, save, send, bulk, build, session, validMails, mailOk, temporary, limitHit, backoffMs, hourWait, flushQueue, GIVE_UP_MS };

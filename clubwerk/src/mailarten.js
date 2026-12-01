'use strict';
/* Mailarten: jede E-Mail, die Clubwerk verschickt, gehört zu einer angemeldeten Art – mit Name, Anlass und einem Muster.
   - Kern: CORE unten. Module melden ihre Arten über hooks.mailArten = () => [{ id, name, anlass, empfaenger, recht, muster, vorschau }] an
     (Schlüssel „<modul>.<id>“; nur aktive Module erscheinen – jedes Modul bleibt einzeln nutzbar).
   - Versand: mail.send({ mailart: '<modul>.<id>', … }). Die Testreihe „mailart“ prüft, dass jede Versandstelle eine angemeldete Art nennt.
   - muster() → dieselbe Mail-Beschreibung wie beim Versand ({ to, subject, text, card, attachments … }), gefüllt mit erfundenen Beispielwerten.
   - vorschau(params, req) → die echten Mails, die die Verwaltung gleich auslöst: [o, …] oder { total, item(i) } (nur erzeugen, nichts verändern,
     keine neuen Codes/Links anlegen). Darf werfen (Fehlermeldung mit status 403/404).
   Gerendert wird immer mit mail.build() – derselben Funktion wie beim Versand (src/mail.js → src/mailtpl.js), nur ohne Versand.
   Links mit persönlichem Code (Einladung, Antwort-Links, Kalender-Abo) ersetzt entschaerfen() durch ungültige Platzhalter: in Vorschau, Testmail und „Gesendet“. */
const { getSetting, setSetting, audit, lastFirst } = require('./db');

const PH_URL = 'https://link-ungueltig.invalid/vorschau';
const HIDDEN = '[Code ausgeblendet]';
const URL_RX = /https?:\/\/[^\s"'<>()]+/gi;
/** sieht ein Link nach persönlichem Code aus? (Einladung #i=…, Parameter wie t=/token=/code=, lange Zufalls- oder Signaturteile) */
function tokenUrl(u) {
  if (/#i=[A-Za-z0-9_-]{8,}/.test(u)) return true;
  if (/[?&#;](?:t|tok|token|k|key|code|c|s|sig|a|antwort)=[A-Za-z0-9_.~%-]{12,}/i.test(u)) return true;
  if (/[0-9a-f]{16,}/i.test(u.replace(/^https?:\/\/[^/]+/i, ''))) return true;
  return u.replace(/^https?:\/\/[^/]+/i, '').split(/[/?#.&=;]+/).some(seg => seg.length >= 20 && /\d/.test(seg) && /[A-Za-z]/.test(seg));
}
const escHtml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Text oder HTML ohne Geheimnisse: hide = Texte, die nie erscheinen dürfen (Links → Platzhalter-Link, sonst „[Code ausgeblendet]“), dazu jeder Link mit Code.
    → { text, n } (n = Zahl der Ersetzungen). links: false = nur hide ersetzen (selbst geschriebene Rundmail: ihre Links sind gewollt und bleiben, wie sie rausgingen) */
function entschaerfen(str, hide, { links = true } = {}) {
  let t = String(str == null ? '' : str), n = 0;
  for (const h of (hide || []).map(String).filter(x => x.length >= 6)) {
    const to = /^https?:\/\//i.test(h) ? PH_URL : HIDDEN;
    for (const v of new Set([h, escHtml(h)])) { const parts = t.split(v); if (parts.length > 1) { n += parts.length - 1; t = parts.join(to); } }
  }
  if (links) t = t.replace(URL_RX, u => { if (u.startsWith(PH_URL) || !tokenUrl(u)) return u; n++; return PH_URL; });
  return { text: t, n };
}

/* ---------- Katalog ---------- */
/** @type {(all?: boolean) => any[]} */
let modulesRef = () => [];   // vom Kern gesetzt (plugins.js): (alle) => [[id, { name, hooks, recht }]] – ohne „alle“ nur aktive Module
const MUSTER_AN = 'max.mustermann@beispiel.de';
const club = () => getSetting('club_name', 'Verein');
/** Mailarten des Kerns (ohne Modul): Rundmail, Bestellung, Postfach-Test, Sicherheit & Betrieb, Störung, Mitglieder-App */
function core() {
  const mailer = () => require('./mailer'), ma = () => require('./memberapp');
  return [
    { id: 'rundmail', name: 'Nachricht an Mitglieder (Rundmail)', anlass: 'Wenn jemand unter Nachrichten eine E-Mail schreibt und sendet.', empfaenger: 'gewählte Mitglieder und Adressen', recht: ['email'],
      muster: () => mailer().rundMuster(), vorschau: (p, req) => mailer().rundVorschau(p, req) },
    { id: 'bestellung', name: 'Bestellung an den Lieferanten', anlass: 'Wenn unter Bestellung „Bestellung jetzt senden“ gewählt wird.', empfaenger: 'Lieferant', recht: ['bestellung', 'lieferungen'],
      muster: () => require('./bestellmail').muster(), vorschau: p => require('./bestellmail').vorschau(p) },
    { id: 'postfachtest', name: 'Testmail des Postfachs', anlass: 'Wenn unter Einstellungen › Postfach „Testmail senden“ gewählt wird.', empfaenger: 'eingetragene Adresse', recht: ['einstellungen'],
      muster: () => postfachTest(MUSTER_AN) },
    { id: 'sicherheit', name: 'Sicherheitshinweis', anlass: 'Sofort bei einer roten Sicherheitswarnung (höchstens einige am Tag).', empfaenger: 'Verwaltung mit Recht „Sicherheitswarnungen“', auto: true,
      muster: () => require('./security').musterMail('warnung') },
    { id: 'sicherheit-bericht', name: 'Bericht Sicherheit & Betrieb', anlass: 'Regelmäßig, wenn neue Warnungen vorliegen.', empfaenger: 'Verwaltung mit Recht „Sicherheitswarnungen“', auto: true,
      muster: () => require('./security').musterMail('bericht') },
    { id: 'stoerung', name: 'Störung eines Geräts', anlass: 'Wenn ein Gerät (z. B. Licht, Tür, Beregnung) nicht schaltet.', empfaenger: 'Empfänger der Karte „Benachrichtigungen“ des Moduls', auto: true,
      muster: () => require('./stoerung').musterMail() },
    { id: 'app-einladung', name: 'Einladung zur Mitglieder-App', anlass: 'Wenn die Verwaltung ein Mitglied per E-Mail zur App einlädt.', empfaenger: 'Mitglied', recht: ['mitglieder', 'konten'],
      muster: () => ma().inviteMuster(), vorschau: (p, req) => ma().inviteVorschau(p, req) },
    { id: 'app-freigeschaltet', name: 'Mitglieder-App freigeschaltet', anlass: 'Sofort, nachdem ein Handy für ein Mitglied freigeschaltet wurde (Sicherheitshinweis).', empfaenger: 'Mitglied', auto: true,
      muster: () => ma().pairedMuster() },
  ];
}
/** Testmail unter Einstellungen › Postfach (dieselbe Beschreibung für Versand und Muster) */
const postfachTest = to => ({ mailart: 'kern.postfachtest', direct: true, to, subject: `Test – ${club()}`, text: 'Diese Testnachricht kommt von Clubwerk. Der E-Mail-Versand funktioniert.' });

function catalog(all = false) {
  const out = core().map(a => ({ ...a, key: 'kern.' + a.id, modul: 'kern', modulName: 'Clubwerk' }));
  for (const [id, m] of modulesRef(all)) {
    let arts = [];
    try { arts = m.hooks && typeof m.hooks.mailArten === 'function' ? m.hooks.mailArten() : []; } catch (e) { console.error(`Mailarten (${id}):`, e.message); arts = []; }
    for (const a of arts || []) if (a && /^[a-z0-9_-]{1,40}$/.test(String(a.id)) && typeof a.muster === 'function') out.push({ ...a, key: `${id}.${a.id}`, modul: id, modulName: m.name || id, recht: a.recht ? [].concat(a.recht) : m.recht ? [m.recht] : ['einstellungen'] });
  }
  return out;
}
const get = key => catalog().find(a => a.key === key) || null;
/** angemeldete Mailart? Auch Arten abgeschalteter Module zählen (ihre Versandstellen laufen dann ohnehin nicht) */
function known(key) {
  if (!/^[a-z0-9_-]+\.[a-z0-9_-]+$/.test(String(key || ''))) return false;
  return catalog(true).some(a => a.key === key);
}

/* ---------- Vorschau ---------- */
const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });
const dataUrl = a => `data:${a.contentType || 'application/octet-stream'};base64,${Buffer.from(a.content || '').toString('base64')}`;
/** cid:…-Bilder (Logo) als data:-Bild einsetzen – das iframe der Vorschau lädt nichts nach */
function inlineCids(html, attachments) {
  let h = String(html || '');
  for (const a of attachments || []) if (a && a.cid && a.content) h = h.split(`cid:${a.cid}`).join(dataUrl(a));
  return h;
}
/** gespeichertes HTML aus „Gesendet“: Logo ist nur ein Verweis – das aktuelle Logo einsetzen (ohne Logo: leeres Bild) */
function inlineLogo(html) {
  const lg = require('./mailtpl').logo();
  return String(html || '').split('cid:vereinslogo@clubwerk').join(lg ? dataUrl(lg) : 'data:image/gif;base64,R0lGODlhAQABAAAAACw=');
}
const size = a => (a && a.content ? Buffer.byteLength(a.content) : null);
/** Items einer Vorschau → { total, item(i) } */
async function itemsOf(art, params, req, musterMode) {
  if (musterMode) return { total: 1, item: async () => ({ ...(await art.muster(req)), muster: true }) };
  if (typeof art.vorschau !== 'function') throw fail('Für diese E-Mail gibt es nur das Muster.', 404);
  const r = await art.vorschau(params || {}, req);
  if (Array.isArray(r)) return { total: r.length, item: async i => r[i] };
  if (r && typeof r.item === 'function') return { total: Math.max(0, Number(r.total) || 0), item: async i => r.item(i) };
  throw fail('Keine Vorschau möglich.');
}
/** Links mit Code ersetzen nur in Mails von Clubwerk – eine selbst geschriebene Rundmail hat keine Codes, ihre Links bleiben unverändert */
const optOf = o => ({ links: o.mailart !== 'kern.rundmail' });
/** Empfänger für die Zeile „An“: Mitglieder als „Nachname, Vorname“, Firmen und Lieferanten unverändert, im Muster nur die Adresse */
function nameOf(o) {
  const n = String((o.log && o.log.name) || o.vorschauName || '');
  if (!n || o.muster) return '';
  return (o.log && o.log.memberId) || o.vorschauPerson ? lastFirst(n) : n;
}
/** eine Mail fertig für die Anzeige: dasselbe HTML wie beim Versand, Logo eingesetzt, Codes ersetzt */
function view(o) {
  const msg = require('./mail').build(o), opt = optOf(o);
  const html = entschaerfen(inlineCids(msg.html || '', msg.attachments), o.hide, opt), text = entschaerfen(msg.text || '', o.hide, opt);
  return {
    to: msg.to, cc: msg.cc || '', name: nameOf(o), subject: entschaerfen(msg.subject || '', o.hide, opt).text,
    html: msg.html ? html.text : '', text: text.text, plain: !msg.html,
    files: (msg.attachments || []).filter(a => a && !a.cid).map(a => ({ name: String(a.filename || 'Anhang'), size: size(a) })),
    platzhalter: Boolean(o.platzhalter) || html.n + text.n > 0, muster: Boolean(o.muster),
  };
}
/** darf req.user die echte Vorschau dieser Art sehen? (Recht, das die Mail auslöst) – Muster: Recht „Einstellungen“ oder das Recht der Art */
function allowed(art, req, musterMode) {
  const p = req.user ? req.user.perms : [];
  const need = art.recht && art.recht.length ? art.recht : ['einstellungen'];
  return need.some(x => p.includes(x)) || (musterMode && p.includes('einstellungen'));
}

/* ---------- Routen ---------- */
function routes(admin, { need, bad }) {
  const pick = req => {
    const b = req.body || {}, art = get(String(b.art || ''));
    if (!art) throw fail('Diese E-Mail-Art gibt es nicht (Modul abgeschaltet?).', 404);
    const musterMode = Boolean(b.muster);
    if (!allowed(art, req, musterMode)) throw fail('Dafür fehlt dir die Berechtigung.', 403);
    return { art, musterMode, i: Math.max(0, parseInt(b.i, 10) || 0), params: b.params && typeof b.params === 'object' ? b.params : {} };
  };
  const oops = (res, e) => { if (!e.status) console.error('E-Mail-Vorschau:', e.message); bad(res, e.status ? e.message : `Vorschau nicht möglich: ${e.message}`, e.status || 400); };
  /** Liste aller Mailarten der aktiven Module (Einstellungen › E-Mails) */
  admin.get('/mail/arten', need('einstellungen'), (req, res) => {
    res.json({ club: club(), ready: require('./mail').ready(), me: myMail(req.user),
      arten: catalog().map(a => ({ key: a.key, modul: a.modul, modulName: a.modulName, name: a.name, anlass: a.anlass || '', empfaenger: a.empfaenger || '', auto: Boolean(a.auto) })) });
  });
  /** eine Mail der Vorschau: { art, params, i, muster } → { total, i, mail: { to, subject, html, files, platzhalter, muster }, me } */
  admin.post('/mail/vorschau', async (req, res) => {
    try {
      const { art, musterMode, i, params } = pick(req);
      const it = await itemsOf(art, params, req, musterMode);
      if (!it.total) return res.json({ total: 0, i: 0, mail: null, name: art.name, me: myMail(req.user) });
      const k = Math.min(i, it.total - 1), o = await it.item(k);
      res.json({ total: it.total, i: k, name: art.name, mail: view(o), me: myMail(req.user), ready: require('./mail').ready() });
    } catch (e) { oops(res, e); }
  });
  /** dieselbe Mail an die eigene Adresse: Betreff „[Test] …“, Links mit Code ersetzt, höchstens 10 je Stunde und Benutzer, Protokoll */
  const limit = require('./security').budget({ max: Number(process.env.CW_TESTMAIL_MAX) || 10, windowMs: 3600000, size: 500 });
  admin.post('/mail/vorschau/test', async (req, res) => {
    try {
      const { art, musterMode, i, params } = pick(req);
      const mail = require('./mail');
      if (!mail.ready()) throw fail('Es ist noch kein Postfach eingerichtet (Einstellungen › Postfach).');
      let to = myMail(req.user);
      const typed = String((req.body || {}).email || '').trim().toLowerCase();
      if (!to) {
        // eine neue Adresse festlegen darf nur, wer ohnehin frei schreiben darf (Recht „E-Mail“, wie unter Nachrichten › Mein Absender) –
        // sonst ginge über „An mich senden“ eigener Text (z. B. Bestellung) über das Vereinspostfach an eine beliebige fremde Adresse
        if (!req.user.perms.includes('email')) throw fail('Für Testmails fehlt deine eigene E-Mail-Adresse. Sie wird mit dem Mitglied verknüpft, das zu deinem Benutzerkonto gehört, oder von jemandem mit dem Recht „Nachrichten schreiben“ unter Nachrichten › Mein Absender eingetragen.');
        if (!/^[^@\s<>,;"]+@[^@\s<>,;"]+\.[^@\s<>,;"]+$/.test(typed) || typed.length > 120) throw fail('Bitte eine gültige E-Mail-Adresse eintragen.');
        saveMyMail(req.user, typed); to = typed;
      }
      if (!limit.take(String(req.user.id))) throw fail('Höchstens 10 Testmails je Stunde – bitte später noch einmal.', 429);
      const it = await itemsOf(art, params, req, musterMode);
      if (!it.total) throw fail('Es gibt gerade keine Empfänger für diese E-Mail.');
      const o = await it.item(Math.min(i, it.total - 1));
      const msg = mail.build(o);
      const opt = optOf(o), html = msg.html ? entschaerfen(msg.html, o.hide, opt).text : undefined, text = entschaerfen(msg.text || '', o.hide, opt).text;
      await mail.send({ mailart: art.key, direct: true, raw: true, to, subject: `[Test] ${entschaerfen(msg.subject || '', o.hide, opt).text}`, html, text, attachments: msg.attachments, fromName: o.fromName, plainOnly: !msg.html });
      audit(req.user, 'Testmail an mich gesendet', `${art.name}${musterMode ? ' (Muster)' : ''} an ${to}`);
      res.json({ ok: true, to });
    } catch (e) { oops(res, e); }
  });
}
/** E-Mail-Adresse des angemeldeten Verwaltungs-Benutzers: dieselbe wie „Antwortadresse“ unter Mein Konto (sonst die Adresse des verknüpften Mitglieds) */
function myMail(user) {
  try { return require('./mailer').identity(user).reply_to || ''; } catch (e) { return ''; }
}
function saveMyMail(user, email) {
  let cur = {}; try { cur = JSON.parse(getSetting('mail_id_' + user.id, '{}')) || {}; } catch (e) { cur = {}; }
  setSetting('mail_id_' + user.id, JSON.stringify({ ...cur, reply_to: email }));
  audit(user, 'Eigene E-Mail-Adresse gespeichert', `${email} (für Testmails und Antworten)`);
}

module.exports = { setModules: fn => { modulesRef = fn; }, catalog, get, known, entschaerfen, tokenUrl, inlineLogo, inlineCids, view, routes, postfachTest, MUSTER_AN, PH_URL };

'use strict';
/* ---------- Erweiterungen ----------
   Eine Erweiterung ist ein Ordner mit
     erweiterung.json   { id, name, version, beschreibung, minApp, perms: {schlüssel: Text},
                          tablet: { label, seite }, verwaltung: { label, recht } }
     server.js          module.exports = { activate(ctx) }   (optional)
     public/            Dateien, erreichbar unter /x/<id>/ (z. B. Tablet-Seite index.html, admin.js für die Verwaltung)
   Gesucht wird in den mitgelieferten Erweiterungen (/app/erweiterungen) und im Ordner EXT_DIR
   (Home Assistant: /share/clubwerk/erweiterungen, per Samba erreichbar).
   Aktiv/inaktiv wird in der Verwaltung geschaltet und gilt sofort – Daten bleiben beim Ausschalten erhalten. */
const fs = require('fs');
const path = require('path');
const express = require('express');
const { db, getSetting, setSetting, audit, auditDiff } = require('./db');
const auth = require('./auth');
const rechte = require('./rechte');
const APP_VERSION = require('../package.json').version;
// Verkauf hat eine eigene Modulversion (package.json „verkaufVersion“) – die Add-on-Version zählt alles zusammen
const VERKAUF_VERSION = require('../package.json').verkaufVersion || APP_VERSION;
const memberapp = require('./memberapp');

const UPLOAD_DIR = path.join(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), 'erweiterungen');   // über die Verwaltung hochgeladen
const SOURCES = [
  { dir: path.join(__dirname, '..', 'erweiterungen'), source: 'mitgeliefert' },
  { dir: UPLOAD_DIR, source: 'hochgeladen' },
  { dir: process.env.EXT_DIR || '/share/clubwerk/erweiterungen', source: 'nachinstalliert' },
];
const ID_RE = /^[a-z0-9][a-z0-9-]{1,40}$/;
const crypto = require('crypto');
/* Nur geprüfte Erweiterungen laufen: Alles, was nicht mitgeliefert ist (hochgeladen oder per Samba in den Ordner gelegt),
   wird erst ausgeführt, wenn das Adminkonto genau diesen Stand freigegeben hat. Ändert sich auch nur eine Datei,
   ist die Freigabe weg. So kann niemand über den freigegebenen Netzwerkordner Programmcode einschleusen. */
function dirHash(dir) {
  const h = crypto.createHash('sha256'); let n = 0, size = 0;
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(d, e.name);
      if (e.isSymbolicLink()) throw new Error('enthält Verknüpfungen (Symlinks)');
      if (e.isDirectory()) walk(full);
      else if (e.isFile()) { const b = fs.readFileSync(full); size += b.length; if (++n > 2000 || size > 50 * 1024 * 1024) throw new Error('zu groß'); h.update(path.relative(dir, full) + '\0').update(b).update('\0'); }
    }
  };
  walk(dir);
  return h.digest('hex');
}
const approvedKey = id => `plugin_approved_${id}`;
/* Freigegebene Erweiterungen aus dem Netzwerkordner laufen aus einer eigenen Kopie in /data (nicht per Samba erreichbar).
   Änderungen im Netzwerkordner erreichen so weder den Programmcode noch die Dateien der Verwaltungsseite –
   sie erscheinen nur als „neue Version zum Prüfen“. */
const APPROVED_DIR = path.join(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), 'erweiterungen-freigegeben');
function snapshot(id, src, expected) {
  fs.mkdirSync(APPROVED_DIR, { recursive: true, mode: 0o700 });
  const tmp = path.join(APPROVED_DIR, `.${id}-${Date.now()}`);
  fs.cpSync(src, tmp, { recursive: true, dereference: false, verbatimSymlinks: true });
  const got = dirHash(tmp);   // Kopie selbst prüfen – falls sich der Ordner während des Kopierens geändert hat
  if (expected && got !== expected) { fs.rmSync(tmp, { recursive: true, force: true }); throw new Error('Die Dateien haben sich während der Freigabe geändert – bitte die Liste neu laden und erneut prüfen.'); }
  const dest = path.join(APPROVED_DIR, id);
  fs.rmSync(dest, { recursive: true, force: true });
  fs.renameSync(tmp, dest);
  return got;
}
const RESERVED_PERMS = new Set(['benutzer', 'einstellungen', 'deinstallieren']);
const plugins = new Map();   // id -> { meta, dir, source, error, hooks }

/* Eingebaute Module: verhalten sich in der Verwaltung wie Erweiterungen (ein-/ausschaltbar),
   ihr Code steckt aber im Kern. Getränke = Tablet-Buchung, Artikel, Lieferungen, Bestand, Veranstaltungen, Abrechnung … */
const DRINK_PERMS = ['lieferungen', 'bestand', 'bestellung', 'buchungen', 'export', 'abrechnung', 'veranstaltungen', 'uebernahme', 'artikel'];
plugins.set('getraenke', {
  builtin: true, dir: null, source: 'mitgeliefert', error: null, hooks: {},   // ein Modul wie alle anderen (nur der Code steckt im Kern)
  meta: { id: 'getraenke', name: 'Verkauf', version: VERKAUF_VERSION, standardAktiv: true, kurz: 'Am Tablet buchen statt Strichliste.',
    beschreibung: 'Verkauf am Tablet statt Strichliste – Getränke, Speisen, Vereinsartikel, Bälle … Artikel und Preise, Konten & PINs, Lieferungen & Belege einlesen, Bestand, Bestellung, Veranstaltungen, Gäste-Deckel, Abrechnung & Export.',
    perms: Object.fromEntries(DRINK_PERMS.map(k => [k, auth.PERMS[k]])), tablet: { label: 'Verkauf', seite: '' } },
});

/* Saubere Adressen am Tablet: /plaetze/, /helferdienste/ … statt /x/<id>/. Der Pfad kommt aus „tablet.pfad“ im Manifest (sonst die ID);
   belegte Namen (Dateien der Hauptseite, api, x …) bleiben bei /x/<id>/. Verkauf liegt unter /verkauf. */
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
let reservedCache = null;
function reservedPaths() {
  if (!reservedCache) {
    reservedCache = new Set(['api', 'x', 'app', 'm', 'p', 'verkauf', 'logo', 'gate', 'admin', 'index', 'manifest', 'vereinsicon', 'vereinsicon-maskable', 'demo']);
    try { for (const f of fs.readdirSync(PUBLIC_DIR)) reservedCache.add(f.replace(/\.[^.]*$/, '').toLowerCase()); } catch (e) { /* ohne Ordner nichts reserviert */ }
  }
  return reservedCache;
}
function tabletSlug(p) {
  if (!p || !p.meta.tablet) return null;
  if (p.builtin) return p.meta.id === 'getraenke' ? 'verkauf' : null;
  const want = String(p.meta.tablet.pfad || p.meta.id).toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(want) || reservedPaths().has(want)) return null;
  for (const q of plugins.values()) if (q !== p && !q.builtin && q.meta.tablet && String(q.meta.tablet.pfad || q.meta.id).toLowerCase() === want && q.meta.id < p.meta.id) return null;   // doppelt: der erste gewinnt
  return want;
}
/** HTML der Tablet-Seite mit <base>, damit relative Adressen auf /x/<id>/ zeigen – null, wenn es keine eigene Seite gibt */
function tabletPage(id, baseHref) {
  const p = plugins.get(id);
  if (!p || p.builtin || p.error || !tabletSlug(p) || p.meta.tablet.seite) return null;
  let html;
  try { html = fs.readFileSync(path.join(p.dir, 'public', 'index.html'), 'utf8').replace(/<head([^>]*)>/i, `<head$1>\n<base href="${baseHref}">`); } catch (e) { return null; }
  // Seite ohne eigene Kopfzeile (Beregnung teilt sie mit ihrer Webapp): Kopfzeile gleich ins HTML – per Skript nachträglich eingefügt,
  // baute sie sich nach jedem Modulwechsel sichtbar neu auf
  // Schriften gleich mit dem HTML anfordern (wie Verwaltung und App): kommt die Ziffernschrift erst später, springt die Seite (Lighthouse
  // Tablet › Plätze am Handy: Layoutsprung 0,18 durch barlow-condensed-600, planung/leitfaeden.md) – zentral hier statt in jeder Modulseite
  const fonts = ['jakarta-latin.woff2', 'barlow-condensed-600.woff2'].filter(f => !html.includes(f)).map(f => `<link rel="preload" href="../../fonts/${f}" as="font" type="font/woff2" crossorigin>`).join('\n');
  if (fonts) html = html.replace(`<base href="${baseHref}">`, m => m + '\n' + fonts);
  if (!/id="gkHeader"/.test(html)) html = html.replace(/<body([^>]*)>/i, `<body$1>\n<header id="gkHeader"></header>\n<script src="../../nav.js" data-base="../../" data-active="${id}"></script>`);
  return require('./versioniert').html(html);
}
/** Pfade aller Tablet-Seiten der Module (/<pfad>/) – ohne Tablet leiten sie zur Verwaltung um */
const tabletSlugs = () => new Set([...plugins.values()].map(tabletSlug).filter(Boolean));
/** Adresse der Tablet-Seite (relativ zur Startseite) */
function tabletHref(p) {
  const slug = tabletSlug(p), seite = String(p.meta.tablet.seite || '');
  if (p.builtin) return slug || '';
  return slug && !seite ? `${slug}/` : `x/${p.meta.id}/${seite}`;
}

const verNum = v => String(v || '0').split('.').map(n => parseInt(n, 10) || 0).reduce((a, n) => a * 1000 + n, 0);
const activeKey = id => `ext_${id}_active`;
const isUninstalled = id => getSetting(`ext_${id}_uninstalled`, '0') === '1';
function isActive(id) {
  const p = plugins.get(id);
  return Boolean(p && !p.error && !isUninstalled(id) && getSetting(activeKey(id), p.meta.standardAktiv ? '1' : '0') === '1');
}

function discover() {
  for (const { dir, source } of SOURCES) {
    // Lesekopie der Teil-Wiederherstellung: Die Sicherung kann von einer fremden Installation stammen – ihre Erweiterungen und deren
    // Freigaben (plugin_approved_* in ihrer Datenbank) sind nicht geprüft. Nur der mitgelieferte Code dieses Pakets läuft.
    if (process.env.CW_LESEKOPIE === '1' && source !== 'mitgeliefert') continue;
    let names = [];
    try { names = fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name); } catch (e) { continue; }
    for (const name of names) {
      const pdir = path.join(dir, name);
      let meta;
      try { meta = JSON.parse(fs.readFileSync(path.join(pdir, 'erweiterung.json'), 'utf8')); } catch (e) { continue; }
      const id = String(meta.id || '');
      if (!ID_RE.test(id)) { console.error(`Erweiterung in ${pdir}: ungültige id`); continue; }
      if (plugins.has(id)) { console.error(`Erweiterung „${id}“ doppelt – ${pdir} wird ignoriert`); continue; }
      const p = { meta: { name: id, version: '0', ...meta, id }, dir: pdir, source, error: null, hooks: {} };
      if (source !== 'mitgeliefert') p.meta.standardAktiv = false;   // fremde Erweiterungen schalten sich nie selbst ein
      if (meta.minApp && verNum(APP_VERSION) < verNum(meta.minApp)) p.error = `braucht Clubwerk ${meta.minApp} oder neuer (installiert: ${APP_VERSION})`;
      if (!p.error && source === 'hochgeladen') {   // liegt in /data – nicht per Samba erreichbar
        let hash = null; try { hash = dirHash(pdir); } catch (e) { p.error = 'Erweiterung ' + e.message; }
        p.hash = hash;
        if (hash && getSetting(approvedKey(id), '') !== hash) { p.unapproved = true; p.error = 'Noch nicht freigegeben (geändert). Das Adminkonto muss sie unter Einstellungen → Module prüfen und freigeben.'; }
      } else if (!p.error && source === 'nachinstalliert') {
        let live = null; try { live = dirHash(pdir); } catch (e) { p.error = 'Erweiterung ' + e.message; }
        p.hash = live;
        const snap = path.join(APPROVED_DIR, id); let snapHash = null;
        try { if (fs.existsSync(snap)) snapHash = dirHash(snap); } catch (e) { snapHash = null; }
        const ok = snapHash && getSetting(approvedKey(id), '') === snapHash;
        if (ok) {
          // freigegebene Kopie verwenden (auch ihre erweiterung.json)
          try { const m2 = JSON.parse(fs.readFileSync(path.join(snap, 'erweiterung.json'), 'utf8')); if (m2.id === id) Object.assign(p.meta, { name: id, version: '0', ...m2, id, standardAktiv: false }); } catch (e) { /* Kopie ohne lesbare Beschreibung: Name bleibt die Kennung */ }
          p.dir = snap; p.liveDir = pdir;
          if (live && live !== snapHash) { p.pending = true; p.error = null; }
        } else if (!p.error) {
          p.unapproved = true;
          p.error = 'Noch nicht freigegeben. Das Adminkonto muss sie unter Einstellungen → Module prüfen und freigeben.';
        }
      }
      plugins.set(id, p);
    }
  }
}

function load({ app, admin, helpers }) {
  discover();
  for (const p of plugins.values()) {
    if (p.builtin) continue;
    const id = p.meta.id;
    // Rechte der Erweiterung bekannt machen (nur sichtbar, solange sie aktiv ist)
    if (p.error) continue;   // nicht freigegeben oder fehlerhaft: kein Code, keine Dateien, keine Rechte
    for (const [k, v] of Object.entries(p.meta.perms || {})) if (/^[a-z0-9_]{2,40}$/.test(k) && !auth.PERMS[k] && !RESERVED_PERMS.has(k)) auth.PERMS[k] = rechte.normalize(v).label || k;   // Text oder { label, hint, … }
    const guard = (req, res, next) => (isActive(id) ? next() : res.status(404).json({ error: 'Diese Erweiterung ist nicht aktiv.' }));
    // Seiten und Dateien einer ausgeschalteten Erweiterung: Text für Seiten, JSON für alles unter /api/
    const inactive = (req, res) => (req.originalUrl.startsWith('/api/') ? res.status(404).json({ error: 'Diese Erweiterung ist nicht aktiv.' }) : res.status(404).type('text/plain; charset=utf-8').send('Erweiterung nicht aktiv'));
    const pub = path.join(p.dir, 'public');
    const slug = tabletSlug(p);
    if (fs.existsSync(pub) && slug && !p.meta.tablet.seite && fs.existsSync(path.join(pub, 'index.html'))) {
      // Seite unter /<pfad>/ ausliefern; <base> lässt alle relativen Adressen (Skripte, Stile, API) weiter auf /x/<id>/ zeigen –
      // so funktioniert sie auch hinter der Home-Assistant-Seitenleiste (Ingress) unverändert
      const page = (req, res) => {
        if (!isActive(id)) return inactive(req, res);
        if (!req.path.endsWith('/')) return res.redirect(302, `${slug}/` + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''));
        const html = tabletPage(id, `../x/${id}/`);
        if (!html) return res.status(404).end();
        res.setHeader('Cache-Control', 'no-cache'); res.type('html').send(html);
      };
      app.get([`/${slug}`, `/${slug}/`, `/${slug}/index.html`], page);
      // alte Adresse /x/<id>/ → neue Adresse (Lesezeichen und Tablets mit gespeicherter Seite)
      app.get([`/x/${id}/`, `/x/${id}/index.html`], (req, res) => res.redirect(302, `../../${slug}/` + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '')));
    }
    if (fs.existsSync(pub)) app.use(`/x/${id}`, (req, res, next) => (isActive(id) ? next() : inactive(req, res)),
      /* Skripte des Moduls: mit fremder Modulversion in der Adresse (?v=…; Tablet-Seiten hängen die Paketversion an) war die Verwaltung noch vom alten Stand offen und lädt ein Modul erst jetzt nach –
         dann nicht die neue Datei unterschieben, sondern 409 (die Verwaltung bietet „Neu laden“ an). Sonst vorgepackt (src/vorgepackt.js). */
      (req, res, next) => {
        if ((req.method !== 'GET' && req.method !== 'HEAD') || !/^\/[\w.-]+\.js$/.test(req.path)) return next();
        const f = path.join(pub, req.path.slice(1));
        if (!fs.existsSync(f)) return next();
        if (typeof req.query.v === 'string' && req.query.v !== p.meta.version && req.query.v !== APP_VERSION) return res.status(409).set('Cache-Control', 'no-store').type('text').send('Clubwerk wurde aktualisiert – bitte die Seite neu laden.');
        return require('./vorgepackt').datei(req, res, f, 'application/javascript', req.query.v === p.meta.version ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
      // mit der aktuellen Modulversion in der Adresse (?v=…, Verwaltung lädt so) ein Jahr im Zwischenspeicher – eine neue Version hat eine neue
      // Adresse; sonst kurz nachfragen (ETag → 304). Vorher fragte die Verwaltung bei jedem Aufruf alle Modul-Skripte neu nach (planung/leitfaeden.md)
      express.static(pub, { setHeaders: res => res.setHeader('Cache-Control', res.req && res.req.query.v === p.meta.version ? 'public, max-age=31536000, immutable' : 'no-cache') }));
    const serverFile = path.join(p.dir, 'server.js');
    if (!fs.existsSync(serverFile)) continue;
    try {
      const tablet = express.Router(), adminR = express.Router(), member = express.Router(), publicR = express.Router();
      app.use(`/api/tablet/x/${id}`, guard, tablet);       // Passwortschutz der Buchungsseite greift hier mit
      admin.use(`/x/${id}`, guard, adminR);                 // nur angemeldete Admins
      const ctx = {
        id, meta: p.meta, appVersion: APP_VERSION, tablet, admin: adminR, db, getSetting, setSetting, audit, auditDiff, auth,
        isActive: () => isActive(id), require: name => require(name), ...helpers,
        setting: (k, d = '') => getSetting(`ext_${id}_${k}`, d), setSetting2: (k, v) => setSetting(`ext_${id}_${k}`, v == null ? '' : String(v)),   // Einstellungen des Moduls: lesen (mit Vorgabe) · schreiben (immer als Text)
        calendarLink: ev => require('./kalender').eventLink(ev),   // Link auf die .ics-Datei eines einzelnen Termins für „In den Kalender“ (Mitglieder-App)
        clubAddress: () => ({ street: getSetting('club_street', ''), city: getSetting('club_city', ''), email: getSetting('club_email', ''), phone: getSetting('club_phone', ''), web: getSetting('club_web', '') }),   // Anschrift und Kontakt des Vereins (Einstellungen › Verein)
        // Zugangsdaten fremder Dienste (API-Schlüssel, Passwörter, Tokens): nur über ctx.geheim – liegen im Tresor, Name bekommt ext_<id>_ (planung/geheimnisse.md)
        geheim: require('./geheim').fuerModul(id),
        // Geschäftsjahr des Vereins (Kern-Einstellung): month() · yearOf(tag) · range(jahr) → { from, to } · startOf/endOf(tag) · label(jahr) → „2026/27“ · yearsOf(tage, heute)
        geschaeftsjahr: require('./geschaeftsjahr'),
        hooks: p.hooks, mail: require('./mail'),   // zentraler E-Mail-Versand (Einstellungen → Postfach)
        // Massenversand im Hintergrund mit Fortschritt (src/versand.js): art(name, { start, item, unklar, done }) · start({ art, key, title, params, items, by }) → { id } · routen(admin, P)
        versand: require('./versand').fuerModul(id),
        // Push-Benachrichtigungen (Mitglieder-App): Anlässe meldet das Modul über hooks.pushEvents an; send(ids, 'anlass', { title, body, url, tag })
        // Sicherheitswarnungen („Sicherheit & Betrieb“): Arten meldet das Modul über hooks.securityEvents an; securityAlert('art', text, { key, member })
        securityAlert: (ev, text, opts) => require('./security').securityAlert(`${id}.${ev}`, text, opts),
        // Benachrichtigung bei Störungen (Karte „Benachrichtigungen“, GK.stoerungKarte): E-Mail-Empfänger, Push an Verwaltungsnutzer, optional notify-Dienst von Home Assistant
        stoerung: (st => ({ ...st, einrichten: o => st.einrichten(o, adminR) }))(require('./stoerung').fuerModul(id, p.meta)),
        push: { send: (ids, ev, msg) => require('./push').send(ids, `${id}.${ev}`, msg), enabled: ev => require('./push').enabled(`${id}.${ev}`), lead: ev => require('./push').lead(`${id}.${ev}`), subscribed: ids => require('./push').subscribed(ids) },   // subscribed: wer hat Push (Set der IDs)
        addColumns: (table, cols) => require('./util').addColumns(db, table, cols),   // fehlende Spalten nachrüsten: { spalte: 'TEXT …' } → Namen der neu angelegten
        userName: req => (req.user && (req.user.name || req.user.username)) || '',   // Name des angemeldeten Admins für Protokoll und „erstellt von“
        xlsx: require('./xlsx'),   // Excel-Ausgabe: book() · sheet(wb, name, columns, rows, { freeze }) · safe(text) · buffer(wb) · send(res, dateiname, wb)
        bank: require('./bank'),   // Bankkonten des Vereins: list() · get(id) · def() · forDepartment(id) · pick({ id, department })
        // Übersetzen: ctx.T('Text {0}', [wert]) in der Sprache der Anfrage bzw. der Vereinssprache (Fehlermeldungen, E-Mails, Excel und PDF übersetzt der Kern selbst)
        T: (t, v) => require('./i18n').T(t, v), lang: () => require('./i18n').current(),
        member, access: memberapp.access,
        // öffentlich erreichbar über den Port der Mitglieder-App (z. B. Online-Mitgliedsantrag): /api/p/<id>/…, Seiten aus public/online unter /p/<id>/
        public: publicR,
        /** Hooks anderer aktiver Module aufrufen: callHooks('name', …) → [{ id, result }] (Fehler einzelner Module werden übersprungen) */
        callHooks: async (name, ...args) => {
          const out = [];
          for (const q of plugins.values()) {
            if (q.meta.id === id || typeof q.hooks[name] !== 'function' || !isActive(q.meta.id)) continue;
            try { out.push({ id: q.meta.id, name: q.meta.name, result: await q.hooks[name](...args) }); } catch (e) { console.error(`Hook ${name} (${q.meta.id}):`, e.message); }
          }
          return out;
        },
        /** wie callHooks, aber für Hooks, die sofort antworten (keine Promises) – für Abfragen mitten in einer Berechnung */
        callHooksSync: (name, ...args) => {
          const out = [];
          for (const q of plugins.values()) {
            // Anonymisieren betrifft auch die Daten ausgeschalteter Module – sonst bliebe der Name dort stehen
            if (q.meta.id === id || typeof q.hooks[name] !== 'function' || !(isActive(q.meta.id) || name === 'memberAnonymized')) continue;
            try { out.push({ id: q.meta.id, name: q.meta.name, result: q.hooks[name](...args) }); } catch (e) { console.error(`Hook ${name} (${q.meta.id}):`, e.message); }
          }
          return out;
        },
        isModuleActive: other => isActive(other),
        /** Uhr plausibel? false nach einem Start mit falscher Uhrzeit (src/uhr.js) – dann keine Geldläufe und keine zeitgesteuerten Geräte */
        uhrOk: () => require('./uhr').ok(),
        uhrMsg: require('./uhr').MSG,
        /** Adresse der Mitglieder-App (https) für Links in E-Mails, z. B. Kalender – leer, wenn keine eingetragen ist */
        appUrl: () => memberapp.appUrl(),
        /** E-Mail-Einladung zur Mitglieder-App für eine eigene Mail des Moduls (Willkommens-Mail): state(id) → { ok, reason, email }, create(id, user) → { url, until, steps, note, to, revoke } */
        appInvite: { state: mid => memberapp.mailInviteState(mid), create: (mid, user) => memberapp.mailInviteFor(mid, user), preview: mid => memberapp.invitePreview(mid),   // preview: Link mit Platzhalter, legt nichts an (E-Mail-Vorschau)
          /** Anleitung „Mitglieder-App einrichten“ als Anhang ({ filename, content }) in der Vereinssprache */
          guide: async () => { const g = require('./appanleitung'), l = g.langNow(); return { filename: g.FILE(l), content: await g.pdf(l), contentType: 'application/pdf' }; } },
        /** Nachrichten, die ein Mitglied in der App hat (für die Datenauskunft) */
        messagesOf: id => require('./nachrichten').dataOf(id),
        autoMailsOf: id => require('./mailer').autoOf(id),   // vom Vorstand ausgelöste Mails (Willkommen, Austritt, Einladung, Mahnung) mit Text – für die Auskunft
        // Home-Assistant-Geräte gehören genau einem Modul: z. B. kann der Türöffner nicht als Beregnungs-Zone eingetragen werden
        entityOwner: ent => { for (const q of plugins.values()) { if (q.meta.id === id || typeof q.hooks.usedEntities !== 'function') continue; try { if (q.hooks.usedEntities().includes(ent)) return q.meta.name; } catch (e) { console.error(`Modul ${q.meta.id}: belegte Geräte nicht lesbar:`, e.message); } } return null; },   // Mitglieder-App: Router unter /api/m/<id>, Freischaltungen je Mitglied
      };
      if (p.meta.mitgliederApp) memberapp.register(id, { name: p.meta.name, label: p.meta.mitgliederApp.label || p.meta.name, kopf: p.meta.mitgliederApp.kopf, order: p.meta.mitgliederApp.order,
        dir: p.dir, router: member, hooks: p.hooks, isActive: () => isActive(id), perm: p.meta.verwaltung ? p.meta.verwaltung.recht : null, scripts: sharedScripts(p.meta),
        open: p.meta.mitgliederApp.alle === true, away: p.meta.mitgliederApp.unterwegs !== false,
        konto: p.meta.mitgliederApp.imKonto === true,   // steht in der App unter „Mein Konto“ statt in Leiste und „Mehr“ (z. B. Meine Daten)
        nonMembers: p.meta.mitgliederApp.keinMitglied === true,   // auch für Konten „Kein Mitglied“ (z. B. Trainer) – nur mit eigener Freischaltung
          // schaltet etwas im Verein (Türen, Beregnung): nach einer Kopplung von unterwegs ohne zweiten Faktor erst nach dem ersten Besuch im Vereins-WLAN
          sensitive: p.meta.mitgliederApp.vertraulich === true || p.meta.mitgliederApp.unterwegs === false });   // alle = für jedes gekoppelte Handy ohne eigene Freischaltung
      memberapp.registerPublic(id, { router: publicR, dir: p.dir, isActive: () => isActive(id) });
      require(serverFile).activate(ctx);
    } catch (e) {
      p.error = 'Fehler beim Laden: ' + e.message;
      console.error(`Erweiterung „${id}“:`, e);
    }
  }
  require('./security').setModules(() => [...plugins.values()].filter(q => isActive(q.meta.id)).map(q => [q.meta.id, { name: q.meta.name, hooks: q.hooks }]));
  // Mailarten (src/mailarten.js): Katalog nur aus aktiven Modulen; known() kennt auch die Arten abgeschalteter Module
  require('./mailarten').setModules(all => [...plugins.values()].filter(q => all || isActive(q.meta.id)).map(q => [q.meta.id, { name: q.meta.name, hooks: q.hooks, recht: q.meta.verwaltung ? q.meta.verwaltung.recht : null }]));
  const n = [...plugins.values()];
  if (n.length) console.log('Erweiterungen:', n.map(p => `${p.meta.id} ${p.meta.version}${p.error ? ' (Fehler)' : isActive(p.meta.id) ? ' (aktiv)' : ''}`).join(', '));
}

/** Gemeinsame Skripte eines Moduls (erweiterung.json „skripte“), die Verwaltung und Mitglieder-App vor admin.js bzw. member.js laden */
const sharedScripts = meta => (Array.isArray(meta.skripte) ? meta.skripte : []).filter(f => typeof f === 'string' && /^[a-z0-9_-]+\.js$/.test(f) && !['admin.js', 'member.js'].includes(f));

function list() {
  return [...plugins.values()].sort((a, b) => String(a.meta.name).localeCompare(String(b.meta.name), 'de')).map(p => ({ id: p.meta.id, name: p.meta.name, version: p.meta.version, description: p.meta.beschreibung || '', short: p.meta.kurz ? String(p.meta.kurz).slice(0, 140) : String(p.meta.beschreibung || '').split(/(?<=[.:–])\s/)[0].slice(0, 140),
    source: p.source, error: p.error, unapproved: Boolean(p.unapproved), pending: Boolean(p.pending), hash: (p.unapproved || p.pending) && p.hash ? p.hash : undefined, active: isActive(p.meta.id), installed: !isUninstalled(p.meta.id), perms: Object.keys(p.meta.perms || {}),
    tablet: p.meta.tablet || null, verwaltung: p.meta.verwaltung || null, builtin: Boolean(p.builtin), app: Boolean(p.meta.mitgliederApp),
    configIO: !p.error && typeof p.hooks.exportConfig === 'function' && typeof p.hooks.importConfig === 'function',
    adminScript: !p.builtin && !p.error && fs.existsSync(path.join(p.dir, 'public', 'admin.js')), scripts: sharedScripts(p.meta) }));
}

/** Verzeichnis der Verwaltungsseiten eines mitgelieferten Moduls (verwaltung-index.json, zur Bauzeit aus admin.js erzeugt: werkzeuge/verwaltung-index.js).
 *  Nur wenn es zur Modulversion passt; Fremd-Module haben nie eins (ihr Code läuft nie auf dem Server) – die Verwaltung lädt sie sofort. */
const indexCache = new Map();
function adminIndex(id) {
  const p = plugins.get(id);
  if (!p || p.source !== 'mitgeliefert' || p.builtin || !p.dir) return null;
  const c = indexCache.get(id); if (c && c.version === p.meta.version) return c.index;
  let index = null;
  try { const j = JSON.parse(fs.readFileSync(path.join(p.dir, 'verwaltung-index.json'), 'utf8')); if (j.version === p.meta.version && Array.isArray(j.varianten)) index = j.varianten; } catch (e) { /* kein Verzeichnis: sofort laden */ }
  indexCache.set(id, { version: p.meta.version, index });
  return index;
}

function setActive(id, on, user) {
  const p = plugins.get(id);
  if (!p) throw new Error('Erweiterung nicht gefunden.');
  if (on && p.error) throw new Error(p.error);
  if (on && isUninstalled(id)) throw new Error('Das Modul ist nicht installiert – erst installieren.');
  const was = isActive(id);
  setSetting(activeKey(id), on ? '1' : '0');
  audit(user, on ? 'Erweiterung aktiviert' : 'Erweiterung deaktiviert', `${p.meta.name} ${p.meta.version}`);
  require('./gobd').ensure();   // Änderungsjournal: Tabellen des Moduls erfassen
  // Hook „deactivate“: laufende Vorgänge beenden (z. B. Beregnung: offene Ventile schließen) – darf das Ausschalten nicht verhindern
  if (was && !on && typeof p.hooks.deactivate === 'function') {
    Promise.resolve().then(() => p.hooks.deactivate(user)).catch(e => console.error(`Erweiterung „${id}“ beim Deaktivieren:`, e.message));
  }
}

/* Zentrale Reihenfolge der Module – dieselbe wie im Menü der Verwaltung (registerPage order); unbekannte Module dahinter */
const MODULE_ORDER = ['getraenke', 'buchung', 'spielbetrieb', 'nachrichten', 'turniere', 'arbeitseinsatz', 'zeiterfassung', 'beregnung', 'flutlicht', 'zugang', 'maengel', 'schluessel', 'mitglieder', 'buchhaltung'];
const orderPos = id => { const i = MODULE_ORDER.indexOf(id); return i < 0 ? MODULE_ORDER.length : i; };

/** Module, deren Tablet-Seite sich ein- und ausschalten lässt (Hook tabletSwitch = { get, set }): für Einstellungen › Tablet › „am Tablet zeigen“ */
function tabletSwitches() {
  const out = [];
  for (const p of plugins.values()) {
    if (!isActive(p.meta.id) || !p.meta.tablet || !p.hooks.tabletSwitch) continue;
    try { out.push({ id: p.meta.id, label: String(p.meta.tablet.label || p.meta.name), on: Boolean(p.hooks.tabletSwitch.get()) }); } catch (e) { console.error(`Modul ${p.meta.id}: Tablet-Schalter nicht lesbar (ausgeblendet):`, e.message); }
  }
  return out.map((x, i) => ({ x, i })).sort((a, b) => orderPos(a.x.id) - orderPos(b.x.id) || a.i - b.i).map(o => o.x);
}
function setTabletSwitch(id, on) {
  const p = plugins.get(id);
  if (!p || !isActive(id) || !p.hooks.tabletSwitch) return false;
  p.hooks.tabletSwitch.set(Boolean(on));
  return true;
}

/** Einträge für die Kopfzeile am Tablet: aktive Erweiterungen (falls sie sich zeigen wollen), in der zentralen Reihenfolge */
function tabletNav() {
  const out = [];
  for (const p of plugins.values()) {
    if (!isActive(p.meta.id) || !p.meta.tablet) continue;
    try { if (p.hooks.tabletVisible && !p.hooks.tabletVisible()) continue; } catch (e) { continue; }
    out.push({ id: p.meta.id, label: String(p.meta.tablet.label || p.meta.name), href: tabletHref(p) });
  }
  return out.map((x, i) => ({ x, i })).sort((a, b) => orderPos(a.x.id) - orderPos(b.x.id) || a.i - b.i).map(o => o.x);
}

/** Rechte nur von aktiven Erweiterungen anzeigen */
function visiblePerms() {
  const hidden = new Set();
  for (const p of plugins.values()) if (!isActive(p.meta.id)) Object.keys(p.meta.perms || {}).forEach(k => hidden.add(k));
  return Object.fromEntries(Object.entries(auth.PERMS).filter(([k]) => !hidden.has(k)));
}

/** Rechte nach Modulen gruppiert (src/rechte.js). onlyActive: nur eingeschaltete Module (für jeden Angemeldeten – die Rechte
 *  verraten die installierten Module); sonst auch ausgeschaltete, damit dort vergebene Rechte sichtbar bleiben (Benutzer & Rechte). */
function permCatalog({ onlyActive = false } = {}) {
  const mods = [...plugins.values()].filter(p => !p.error && (!onlyActive || isActive(p.meta.id))).map((p, i) => ({ p, i }))
    .sort((a, b) => orderPos(a.p.meta.id) - orderPos(b.p.meta.id) || a.i - b.i)
    .map(({ p }) => ({ id: p.meta.id, name: p.meta.name, active: isActive(p.meta.id), perms: p.builtin ? {} : Object.fromEntries(Object.entries(p.meta.perms || {}).filter(([k]) => auth.PERMS[k] && !RESERVED_PERMS.has(k))) }));
  return rechte.catalog(mods, k => auth.PERMS[k] !== undefined && permEffective(k));
}
/** Recht wirkt gerade (sein Modul ist eingeschaltet) */
const permEffective = k => { for (const p of plugins.values()) if (p.meta.perms && p.meta.perms[k] !== undefined && !isActive(p.meta.id)) return false; return true; };
auth.setPermFilter(permEffective);
/** auchAus: auch ausgeschaltete Module – ihre Daten bleiben liegen und müssen beim Löschen und Zusammenführen mitgehen */
const withHook = (name, { auchAus = false } = {}) => [...plugins.values()].filter(p => !p.builtin && !p.error && (auchAus || isActive(p.meta.id)) && typeof p.hooks[name] === 'function');
const activeIds = () => [...plugins.values()].filter(p => isActive(p.meta.id)).map(p => p.meta.id);

/* ---------- Erweiterung als ZIP hochladen (wird beim nächsten Neustart geladen) ---------- */
async function installZip(buf) {
  const JSZip = require('jszip');
  let zip;
  try { zip = await JSZip.loadAsync(buf); } catch (e) { throw new Error('Die Datei ist kein gültiges ZIP-Archiv.'); }
  const files = Object.values(zip.files).filter(f => !f.dir && !/(^|\/)(__MACOSX|\.DS_Store)/.test(f.name));
  if (!files.length || files.length > 500) throw new Error('Das ZIP enthält keine oder zu viele Dateien.');
  // angegebene Größe vor dem Entpacken prüfen (gegen „ZIP-Bomben“)
  if (require('./util').zipSize(files) > 20 * 1024 * 1024) throw new Error('Die Erweiterung ist zu groß (höchstens 20 MB).');
  // erweiterung.json direkt im ZIP oder in genau einem Ordner darin
  const metaFile = files.filter(f => /(^|\/)erweiterung\.json$/.test(f.name)).sort((a, b) => a.name.length - b.name.length)[0];
  if (!metaFile) throw new Error('Im ZIP fehlt die Datei „erweiterung.json“.');
  const root = metaFile.name.slice(0, -'erweiterung.json'.length);
  let meta;
  const budget = require('./util').zipBudget(20 * 1024 * 1024, 'Die Erweiterung ist zu groß (höchstens 20 MB).');
  try { meta = JSON.parse(await budget.read(metaFile, 'string')); } catch (e) { throw e.tooBig ? e : new Error('„erweiterung.json“ ist kein gültiges JSON.'); }
  const id = String(meta.id || '');
  if (!ID_RE.test(id)) throw new Error('Ungültige id in „erweiterung.json“ (nur Kleinbuchstaben, Ziffern, Bindestrich).');
  const existing = plugins.get(id);
  if (existing && existing.source !== 'hochgeladen') throw new Error(`„${id}“ ist bereits als mitgeliefertes Modul vorhanden und kann nicht ersetzt werden.`);
  if (meta.minApp && verNum(APP_VERSION) < verNum(meta.minApp)) throw new Error(`Diese Erweiterung braucht Clubwerk ${meta.minApp} oder neuer (installiert: ${APP_VERSION}).`);
  let total = 0;
  const out = [];
  const unsafe = require('./util').zipUnsafe(zip);
  if (unsafe) throw new Error(`Ungültiger Dateipfad im ZIP: ${unsafe.unsafeOriginalName}`);
  for (const f of files) {
    if (!f.name.startsWith(root)) continue;
    const rel = f.name.slice(root.length);
    if (!rel || rel.includes('..') || rel.startsWith('/') || /[\\:]/.test(rel)) throw new Error(`Ungültiger Dateipfad im ZIP: ${f.name}`);
    const data = await budget.read(f);
    total += data.length;
    if (total > 20 * 1024 * 1024) throw new Error('Die Erweiterung ist zu groß (höchstens 20 MB).');
    out.push([rel, data]);
  }
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const tmp = path.join(UPLOAD_DIR, `.${id}-${Date.now()}`);
  for (const [rel, data] of out) { const t = path.join(tmp, rel); fs.mkdirSync(path.dirname(t), { recursive: true }); fs.writeFileSync(t, data); }
  const dest = path.join(UPLOAD_DIR, id);
  const update = fs.existsSync(dest);
  if (update) fs.rmSync(dest, { recursive: true, force: true });
  fs.renameSync(tmp, dest);
  // Hochgeladen vom Adminkonto = geprüft und freigegeben (genau dieser Stand)
  setSetting(approvedKey(id), dirHash(dest));
  return { id, name: meta.name || id, version: meta.version || '', update };
}
/** Erweiterung aus dem Netzwerkordner freigeben – genau den Stand mit der Prüfsumme, die dem Admin angezeigt wurde; wirksam nach Neustart */
function approve(id, expected) {
  const p = plugins.get(id);
  if (!p || p.source === 'mitgeliefert' || p.builtin) throw new Error('Nur hochgeladene oder nachinstallierte Erweiterungen brauchen eine Freigabe.');
  if (!/^[0-9a-f]{64}$/.test(String(expected || ''))) throw new Error('Prüfsumme fehlt – bitte die Liste neu laden.');
  const src = p.liveDir || p.dir;
  if (dirHash(src) !== expected) throw new Error('Die Dateien wurden seit dem Anzeigen geändert – bitte die Liste neu laden und erneut prüfen.');
  const hash = p.source === 'nachinstalliert' ? snapshot(id, src, expected) : expected;
  setSetting(approvedKey(id), hash);
  return { name: p.meta.name, hash };
}
function removeUploaded(id) {
  const p = plugins.get(id);
  if (!p || p.source !== 'hochgeladen') throw new Error('Nur hochgeladene Erweiterungen lassen sich hier entfernen.');
  fs.rmSync(path.join(UPLOAD_DIR, id), { recursive: true, force: true });
  return p.meta.name;
}
const get = id => plugins.get(id);

/** Ordner der geladenen, freigegebenen Erweiterungen (für deren Sprachdateien) */
const dirs = () => [...plugins.values()].filter(p => p.dir && !p.error && !p.unapproved && !p.pending).map(p => p.dir);

module.exports = { tabletSlugs, tabletPage, dirs, load, list, adminIndex, setActive, isActive, tabletNav, tabletSwitches, setTabletSwitch, orderPos, visiblePerms, permCatalog, activeIds, withHook, installZip, removeUploaded, approve, get };

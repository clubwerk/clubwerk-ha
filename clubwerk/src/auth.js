// @ts-check
'use strict';
const crypto = require('crypto');
const { db, getSetting, setSetting } = require('./db');

/* Hashes für alles, was ein Mensch eingibt (Passwort, PIN, Code): scrypt mit Salt. Asynchron (Härtung 31): scrypt rechnet im
   Thread-Pool von Node und hält den Server nicht an (x86 ~40 ms, Raspberry Pi ~200 ms je Prüfung).
   Formate:  „salt:hash“                 – Passwörter, Codes, ältere PINs
             „pf1:<kennung>:salt:hash“   – PINs mit Pfeffer (src/pfeffer.js): scrypt über HMAC(Pfeffer, PIN) */
const scrypt = (s, salt) => new Promise((ok, no) => crypto.scrypt(s, salt, 32, (e, k) => (e ? no(e) : ok(k))));
async function hashSecret(secret) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${(await scrypt(String(secret), salt)).toString('hex')}`;
}
/** PIN speichern (4–6 Ziffern) – mit Pfeffer, damit sich PINs aus einer Datenbank-Kopie nicht durchprobieren lassen.
 *  Wartet der Pfeffer noch auf das Entsperren (Wiederherstellung auf neuem Gerät), vorerst ohne – wird beim nächsten Prüfen umgestellt. */
async function hashPin(pin) {
  const pf = require('./pfeffer'), id = pf.bereit();
  if (!id) return hashSecret(pin);
  const salt = crypto.randomBytes(16).toString('hex');
  return `pf1:${id}:${salt}:${(await scrypt(pf.mix(id, String(pin)), salt)).toString('hex')}`;
}
/** PIN-Hash im alten Format (ohne Pfeffer) und Pfeffer bereit → nach erfolgreichem Prüfen neu speichern */
const pinUmstellen = stored => typeof stored === 'string' && !stored.startsWith('pf1:') && Boolean(require('./pfeffer').bereit());

async function verifySecret(secret, stored) {
  if (!stored || typeof stored !== 'string' || !stored.includes(':')) return false;
  if (String(secret).length > 200) return false;            // überlange Eingaben gar nicht erst rechnen
  let input = String(secret), parts = stored.split(':');
  if (parts[0] === 'pf1') {
    if (parts.length !== 4) return false;
    input = require('./pfeffer').mix(parts[1], input);      // wirft (423/409), wenn der Pfeffer fehlt – mit Meldung für die Oberfläche
    parts = parts.slice(2);
  }
  const [salt, hash] = parts;
  const ref = Buffer.from(hash || '', 'hex');
  if (ref.length !== 32) return false;
  return crypto.timingSafeEqual(ref, await scrypt(input, salt));
}

/* Prüfen nacheinander je Schlüssel (Konto, Mitglied, Gerät): Seit scrypt asynchron rechnet, könnten sonst viele gleichzeitige
   Anfragen alle die Sperre „noch nicht gesperrt“ lesen, bevor der erste Fehlversuch zählt. fn liest den Zähler deshalb erst
   innerhalb der Reihe. */
const reihen = new Map();
function nacheinander(key, fn) {
  const vor = reihen.get(key) || Promise.resolve();
  const p = vor.then(() => fn());
  const ende = p.then(() => {}, () => {});
  reihen.set(key, ende);
  ende.then(() => { if (reihen.get(key) === ende) reihen.delete(key); });
  return p;
}

/** Selbst gewählte PIN prüfen (Tablet, Mitglieder-App) → Fehlertext oder '' – 4 bis 6 Ziffern, keine leicht zu erratende
 *  (alle gleich wie 1111, lückenlos auf- oder absteigend wie 1234 oder 9876) */
function pinProblem(pin) {
  const p = typeof pin === 'string' ? pin : '';
  if (!/^\d{4,6}$/.test(p)) return 'Die PIN muss 4 bis 6 Ziffern haben.';
  const steps = new Set([...p].slice(1).map((c, i) => Number(c) - Number(p[i])));
  if (steps.size === 1 && [0, 1, -1].includes([...steps][0])) return 'Diese PIN ist zu leicht zu erraten (z. B. 1111 oder 1234) – bitte eine andere wählen.';
  return '';
}

/* ---------- Rechte ---------- */
/** Rechte, die Module auf die eigenen Abteilungen einschränken (nur diese wirken in Rollen „nur eigene Abteilung(en)“) */
const DEPT_PERMS = ['mitglieder', 'email'];

const PERMS = {
  lieferungen: 'Lieferungen & Belege hochladen',
  bestand: 'Bestand, Inventur & Abgleich',
  bestellung: 'Bestellung vorbereiten (Bestellmail)',
  buchungen: 'Buchungen stornieren & nachtragen',
  export: 'Aktuellen Stand ansehen & als Excel exportieren (z. B. Kassenprüfer)',
  abrechnung: 'Abrechnung: Konten als abgerechnet markieren (inkl. Export)',
  veranstaltungen: 'Veranstaltungen verwalten (Liste führen, „hat bezahlt“ abhaken)',
  uebernahme: 'Offene Veranstaltungsbeträge auf die Getränkeliste übernehmen (Kassierer)',
  artikel: 'Artikel & Preise',
  konten: 'Mitglieder anlegen & neue bestätigen',
  app: 'Mitglieder-App einrichten: Bereiche, Reiter, Benachrichtigungen & Name (Adresse und Sicherheit nur mit „Einstellungen“)',
  email: 'Nachrichten an Mitglieder schreiben – per E-Mail, in der App und als Push (Verein → Nachrichten)',
  kontoauszug: 'Kontoauszüge einlesen und zuordnen (zusätzlich „Einzug“ bzw. „Buchhaltung“)',
  deinstallieren: 'Module deinstallieren und wieder installieren (vorher Pflicht-Sicherung)',
  sicherheit: 'Sicherheitswarnungen erhalten und ansehen – per Push, E-Mail und unter Einstellungen › Sicherheit',
};

/* Rechte abgeschalteter Module zählen nicht (setzt plugins.js) */
/** @type {(perm: string) => boolean} */
let permFilter = () => true;
function setPermFilter(fn) { permFilter = fn; }
const parse = v => { try { const x = JSON.parse(v || '[]'); return Array.isArray(x) ? x : []; } catch (e) { return []; } };
/** Rollen eines Benutzers (aus admin_roles) */
function rolesOf(u) {
  const ids = parse(u && u.roles).map(Number).filter(Number.isInteger);
  if (!ids.length) return [];
  return db.prepare(`SELECT * FROM admin_roles WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids).map(r => ({ ...r, perms: parse(r.perms) }));
}
/**
 * Rechte eines Benutzers → { perms, deptOnly }
 *  perms    = alles, was er darf (Einzelrechte + Rollen)
 *  deptOnly = Rechte, die er NUR über Rollen „nur eigene Abteilung(en)“ hat (das Modul schränkt sie auf diese Abteilungen ein)
 */
function permInfo(u) {
  if (!u) return { perms: [], deptOnly: [] };
  if (u.role === 'oberadmin') return { perms: [...Object.keys(PERMS).filter(p => permFilter(p)), 'benutzer', 'einstellungen'], deptOnly: [] };
  const ok = p => PERMS[p] && permFilter(p);
  const full = new Set(parse(u.perms).filter(ok)), scoped = new Set();
  // Rollen „nur eigene Abteilung(en)“ geben nur Rechte, die ein Modul wirklich auf Abteilungen einschränkt – andere würden sonst für alle gelten
  for (const r of rolesOf(u)) for (const p of r.perms.filter(ok)) if (!r.dept_scope) full.add(p); else if (DEPT_PERMS.includes(p)) scoped.add(p);
  return { perms: [...new Set([...full, ...scoped])], deptOnly: [...scoped].filter(p => !full.has(p)) };
}

/** Darf dieser Benutzer das Mitglied verwalten? Volle Rechte „Mitglieder“/„Mitglieder anlegen“ → ja;
 *  „Mitglieder“ nur für eigene Abteilung(en) → nur Mitglieder dieser Abteilungen (fragt die Mitgliederverwaltung). */
function memberAllowed(user, memberId) {
  if (!user) return false;
  const dept = user.deptOnly || [];
  if (user.perms.includes('konten') || (user.perms.includes('mitglieder') && !dept.includes('mitglieder'))) return true;
  return dept.includes('mitglieder') && inDepts(user, memberId);
}
/** Gehört das Mitglied zu einer Abteilung dieses Benutzers? (Rollen „nur eigene Abteilung(en)“) */
function inDepts(user, memberId) {
  if (!(user.depts || []).length) return false;
  try { return require('./plugins').withHook('memberInScope').some(p => p.hooks.memberInScope(memberId, user.depts)); } catch (e) { return false; }
}
/** Hat der Benutzer dieses Recht für dieses Mitglied? Ein Recht nur für eigene Abteilungen gilt nur für deren Mitglieder. */
const permFor = (user, perm, memberId) => user.perms.includes(perm) && (!(user.deptOnly || []).includes(perm) || inDepts(user, memberId));

const DUMMY_HASH = (() => { const salt = crypto.randomBytes(16).toString('hex'); return `${salt}:${crypto.scryptSync(crypto.randomBytes(8).toString('hex'), salt, 32).toString('hex')}`; })();   // einmal beim Start

/* ---------- Admin-Sitzungen (im Speicher, 8 Stunden) ---------- */
const ADMIN_TTL_MS = 8 * 60 * 60 * 1000;
const ADMIN_MAX_MS = 24 * 60 * 60 * 1000;   // spätestens nach 24 h neu anmelden, auch bei Dauerbetrieb
/* Verwaltung am Tablet (Pfad …/tadmin/, Cookie gtadm): eigene Sitzung, getrennt von admin.html im selben Browser. Das Tablet meldet
   nach 60 s ohne Eingabe ab; der Server beendet die Sitzung spätestens nach 3 Minuten ohne Anfrage und nach 4 Stunden. */
const TABLET_ADMIN_TTL_MS = 3 * 60 * 1000;
const TABLET_ADMIN_MAX_MS = 4 * 60 * 60 * 1000;
const sessions = new Map(); // token -> { userId, scope, tablet, expiresAt, maxAt }
const FAILS_MAX = 5000;     // Obergrenze, damit erfundene Benutzernamen den Speicher nicht füllen

function adminConfigured() {
  return db.prepare('SELECT COUNT(*) n FROM admin_users').get().n > 0;
}

/** mustChange: Startpasswort, das ein Admin vergeben hat – der Benutzer muss es beim ersten Anmelden ersetzen (Spalte pw_change) */
async function createUser({ username, name, password, role = 'admin', perms = [], builtin = false, roles = [], departments = [], memberId = null, mustChange = false }) {
  const pwHash = await hashSecret(password);
  const r = db.prepare('INSERT INTO admin_users(username, name, pw_hash, role, perms, builtin, roles, departments, member_id, pw_change) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(username, name || username, pwHash, role, JSON.stringify(perms.filter(p => PERMS[p])), builtin ? 1 : 0, JSON.stringify(roles), JSON.stringify(departments), memberId, mustChange && !builtin ? 1 : 0);
  vaultHook('onPassword', Number(r.lastInsertRowid), password);
  return Number(r.lastInsertRowid);
}

/* Tresor (verschlüsselte persönliche Daten): Anmeldung entsperrt ihn, neue Passwörter bekommen eine Schlüsselkopie */
function vaultHook(fn, ...a) { try { require('./vault')[fn](...a); } catch (e) { console.error('Tresor:', e.message); } }
/** mustChange: Ein Admin hat das Passwort für jemand anderen gesetzt (Startpasswort). Jedes andere Setzen hebt die Pflicht auf. */
async function setPassword(userId, pw, { mustChange = false } = {}) {
  const h = await hashSecret(pw);
  db.prepare('UPDATE admin_users SET pw_hash = ?, pw_change = ? WHERE id = ?').run(h, mustChange ? 1 : 0, userId);
  vaultHook('onPassword', userId, pw);
  for (const [k, v] of sessions) if (v.userId === userId) sessions.delete(k);
}

/* Sperre je Benutzername UND Absender-Adresse: Ein Angreifer kann sich selbst aussperren, aber nicht den echten Admin
   (der von seinem eigenen Gerät aus weiter hineinkommt). Zusätzlich zählt ein Zähler je Benutzername alle Fehlversuche
   (für die Warnung im Protokoll). */
const userFails = new Map();
// Je Konto über alle Absender: nach je 20 Fehlversuchen Pause (15 Min., dann doppelt …). Gegen Angreifer mit vielen Adressen.
// Über die Home-Assistant-Seitenleiste (trusted) gilt diese Pause nicht – so kann niemand den echten Admin aussperren.
const accountLimit = require('./security').limiter({ per: 20, baseMs: 15 * 60000 });
// Je Benutzername und Absender: nach je 5 Fehlversuchen Pause, die sich verdoppelt (5 Min., 10, 20 … höchstens 24 h)
const ipLimit = require('./security').limiter({ per: 5, baseMs: 5 * 60000, size: FAILS_MAX });
/* Bekannte Geräte: Nach einer erfolgreichen Anmeldung bekommt das Gerät ein signiertes Cookie. Die Pause je Konto (20 Fehlversuche)
   gilt für bekannte Geräte nicht – so kann ein Fremder im WLAN den echten Admin nicht mit falschen Passwörtern aussperren. */
const DEVICE_COOKIE = 'gdev';
function deviceSecret() {
  let k = getSetting('admin_device_secret');
  if (!k) { k = crypto.randomBytes(32).toString('hex'); setSetting('admin_device_secret', k); }
  return k;
}
const deviceSig = (name, rnd) => crypto.createHmac('sha256', deviceSecret()).update('geraet:' + name + ':' + rnd).digest('hex');
function deviceCookie(username, secure) {
  const name = String(username || '').trim().toLowerCase(), rnd = crypto.randomBytes(12).toString('hex');
  return `${DEVICE_COOKIE}=${encodeURIComponent(name)}.${rnd}.${deviceSig(name, rnd)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${365 * 24 * 3600}${secure ? '; Secure' : ''}`;
}
function knownDevice(req, username) {
  const parts = String(parseCookies(req)[DEVICE_COOKIE] || '').split('.'), sig = parts.pop(), rnd = parts.pop(), n = parts.join('.');   // Benutzernamen dürfen Punkte enthalten
  const name = String(username || '').trim().toLowerCase();
  if (!n || !rnd || !sig || n !== name || !/^[0-9a-f]{24}$/.test(rnd) || !/^[0-9a-f]{64}$/.test(sig)) return false;
  return crypto.timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(deviceSig(name, rnd), 'hex'));
}

function login(username, pw, ip = '', scope = 'admin', opts = {}) {
  const name = String(username || '').trim().toLowerCase();
  return nacheinander('login:' + name, () => loginJetzt(name, pw, ip, scope, opts));
}
async function loginJetzt(name, pw, ip, scope, { trusted = false, known = false, tablet = false }) {
  const key = name + '|' + String(ip || '');
  const now = Date.now();
  if (ipLimit.blocked(key)) return { ok: false, error: 'Zu viele Fehlversuche. Bitte in ein paar Minuten erneut versuchen.' };
  const accMin = trusted || known ? 0 : accountLimit.blocked(name);
  if (accMin) return { ok: false, error: `Für dieses Konto gab es zu viele Fehlversuche – Anmeldung in ${accMin} Min. wieder möglich (über die Home-Assistant-Seitenleiste sofort).` };
  const u = db.prepare('SELECT * FROM admin_users WHERE username = ? AND active = 1').get(name);
  const ok = await verifySecret(pw, u ? u.pw_hash : DUMMY_HASH);   // gleiche Rechenzeit, auch wenn es den Namen nicht gibt
  if (!u || !ok) {
    const { locked } = ipLimit.fail(key);
    const uf = userFails.get(name) || { n: 0, since: now };
    if (now - uf.since > 24 * 3600000) { uf.n = 0; uf.since = now; }
    uf.n++; if (userFails.size > FAILS_MAX) userFails.delete(userFails.keys().next().value); userFails.set(name, uf);
    if (!trusted && !known && u) accountLimit.fail(name);   // nur echte Konten zählen (erfundene Namen füllen sonst die Liste)
    return { ok: false, error: 'Benutzername oder Passwort falsch.', locked, manyFails: uf.n === 25 || uf.n === 100 };
  }
  ipLimit.ok(key); accountLimit.ok(name);
  if (scope === 'admin') vaultHook('onLogin', u.id, pw);
  db.prepare("UPDATE admin_users SET last_login = datetime('now','localtime') WHERE id = ?").run(u.id);
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, tablet ? { userId: u.id, scope, tablet: true, expiresAt: now + TABLET_ADMIN_TTL_MS, maxAt: now + TABLET_ADMIN_MAX_MS }
    : { userId: u.id, scope, expiresAt: now + ADMIN_TTL_MS, maxAt: now + ADMIN_MAX_MS });
  return { ok: true, token, mustChange: Boolean(u.pw_change) };
}

function logout(token) { sessions.delete(token); }
function dropUserSessions(userId) { for (const [k, v] of sessions) if (v.userId === userId) sessions.delete(k); }

function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(p => {
    const i = p.indexOf('=');
    if (i <= 0) return;
    const v = p.slice(i + 1).trim();
    try { out[p.slice(0, i).trim()] = decodeURIComponent(v); } catch (e) { out[p.slice(0, i).trim()] = v; }
  });
  return out;
}

/* Sitzungen haben einen Bereich: „admin“ (Verwaltung, Cookie gadmin) oder „beregnung“ (Anmeldung in der Beregnungs-Webapp,
   Cookie gbereg). Eine Anmeldung in der Beregnung öffnet so nie die Verwaltung.
   Die Verwaltung am Tablet (req.cwTablet, Pfad …/tadmin/) liest nur ihr eigenes Cookie gtadm und nur Tablet-Sitzungen. */
const COOKIE_OF = { admin: 'gadmin', beregnung: 'gbereg' };
const sessionCookie = (req, scope = 'admin') => (scope === 'admin' && req.cwTablet ? 'gtadm' : COOKIE_OF[scope] || 'gadmin');
/** Angemeldeter Benutzer oder null. Wer noch ein Startpasswort hat (mustChange), gilt überall als nicht angemeldet –
 *  nur requireAdmin (Passwort ändern) und der Anmeldestand fragen mit startPw: true. */
function currentUser(req, scope = 'admin', { startPw = false } = {}) {
  const token = parseCookies(req)[sessionCookie(req, scope)];
  const s = token && sessions.get(token);
  if (!s || s.expiresAt < Date.now() || s.maxAt < Date.now()) { if (s) sessions.delete(token); return null; }
  if ((s.scope || 'admin') !== scope || Boolean(s.tablet) !== Boolean(scope === 'admin' && req.cwTablet)) return null;
  const u = userById(s.userId);
  if (!u) { sessions.delete(token); return null; }
  if (u.mustChange && !startPw) return null;
  s.expiresAt = Date.now() + (s.tablet ? TABLET_ADMIN_TTL_MS : ADMIN_TTL_MS);
  return { ...u, token };
}
/** Benutzer mit seinen heutigen Rechten – null, wenn gesperrt oder gelöscht (auch für Aufträge, die nach einem Neustart weiterlaufen) */
function userById(id) {
  const u = db.prepare('SELECT id, username, name, role, perms, roles, departments, member_id, active, builtin, pw_change FROM admin_users WHERE id = ?').get(id);
  if (!u || !u.active) return null;
  const pi = permInfo(u), { pw_change: pc, ...rest } = u;
  return { ...rest, mustChange: Boolean(pc), perms: pi.perms, deptOnly: pi.deptOnly, depts: parse(u.departments).map(Number).filter(Number.isInteger) };
}

/* Startpasswort: Bis der Benutzer ein eigenes Passwort festgelegt hat, öffnet seine Sitzung nur „Passwort ändern“ (POST /api/admin/password);
   Abmelden liegt außerhalb dieses Routers. Alles andere lehnt der Server ab – nicht nur die Oberfläche. */
const START_PW_MSG = 'Bitte zuerst ein eigenes Passwort festlegen. Das Startpasswort gilt nur für die erste Anmeldung.';
function requireAdmin(req, res, next) {
  const u = currentUser(req, 'admin', { startPw: true });
  if (!u) return res.status(401).json({ error: 'Bitte anmelden.' });
  if (u.mustChange && !(req.method === 'POST' && req.path === '/password')) return res.status(403).json({ error: START_PW_MSG, mustChange: true });
  req.user = u;
  next();
}

/** Middleware: mindestens eines der Rechte nötig. */
function need(...perms) {
  const f = (req, res, next) => {
    if (req.user && perms.some(p => req.user.perms.includes(p))) return next();
    res.status(403).json({ error: 'Dafür fehlt dir die Berechtigung. Bitte an einen Admin mit allen Rechten wenden.' });
  };
  f.cwPerms = perms;   // für die Adressliste der Testreihe rmatrix (src/routen.js)
  return f;
}

/* ---------- Tablet-Freigaben (kurzlebig, nach PIN-Prüfung) ---------- */
const TABLET_TTL_MS = 3 * 60 * 1000;
const tabletTokens = new Map(); // token -> { memberId, expiresAt }

/** ohnePin: Konto ohne PIN-Nachweis geöffnet (Schalter „Andere dürfen für mich buchen“). Solche Freigaben gelten nur für
 *  checkTabletTokenBuchen (Buchen/Rückgängig am Tablet); checkTabletToken – der PIN-Nachweis für Konto, PIN, Platzbuchung,
 *  Helferdienste, Mängelmelder – lehnt sie ab. */
function issueTabletToken(memberId, { ohnePin = false } = {}) {
  const token = crypto.randomBytes(16).toString('hex');
  tabletTokens.set(token, { memberId, ohnePin, expiresAt: Date.now() + TABLET_TTL_MS });
  return token;
}

function lookupTabletToken(token, mitOhnePin) {
  const t = token && tabletTokens.get(token);
  if (!t || t.expiresAt < Date.now()) {
    if (t) tabletTokens.delete(token);
    return false;
  }
  if (t.ohnePin && !mitOhnePin) return false;
  t.expiresAt = Date.now() + TABLET_TTL_MS;
  return t.memberId;
}
const checkTabletToken = token => lookupTabletToken(token, false);
const checkTabletTokenBuchen = token => lookupTabletToken(token, true);

function dropTabletToken(token) { tabletTokens.delete(token); }

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of sessions) if (v.expiresAt < now) sessions.delete(k);
  for (const [k, v] of tabletTokens) if (v.expiresAt < now) tabletTokens.delete(k);
}, 60 * 1000).unref();

module.exports = {
  PERMS, DEPT_PERMS, hashSecret, hashPin, pinUmstellen, verifySecret, nacheinander, pinProblem, permInfo, setPermFilter, memberAllowed, permFor, deviceCookie, knownDevice,
  START_PW_MSG, adminConfigured, createUser, setPassword, login, logout, dropUserSessions, parseCookies, sessionCookie, currentUser, userById, requireAdmin, need,
  issueTabletToken, checkTabletToken, checkTabletTokenBuchen, dropTabletToken,
};

'use strict';
/* ---------- Zugang: Türen, Tore und Schlösser über Home Assistant ----------
   Herstellerneutral: jede Tür ist ein Gerät in Home Assistant –
     lock      Schloss (lock.*)                 → aufschließen / abschließen
     impulse   Türöffner/Relais (switch.* oder button.*) → öffnen (Impuls für einige Sekunden)
     cover     Tor/Antrieb (cover.*)            → öffnen / schließen
   optional ein Türkontakt (binary_sensor.*) für „steht offen“.
   Wer darf wann? Freischaltung je Mitglied in der Mitglieder-App (ein QR-Code, eine PIN – src/memberapp.js)
   plus Zeitprofil (Wochentage, Uhrzeiten, Türen). Ein Profil ist Standard und wird bei jeder Freischaltung vergeben.
   Geöffnet wird in der Mitglieder-App (Bereich „Türen“), optional zusätzlich am Tablet (Name wählen + App-PIN).
   Es wird nie automatisch abgeschlossen. */
const crypto = require('crypto');
let db, getSetting, setSetting, audit, H, express, access, lastFirst, T = require('./lib/tastatur');
const MOD = 'zugang';
const APP = 'app';   // Geräte-Kopplung der Mitglieder-App

/* Hersteller im Auswahlfeld: filtert die Geräteliste (Integration in HA). Neue einfach ergänzen. */
const VENDORS = [
  { id: 'nuki', name: 'Nuki', integration: 'nuki', setup: 'Integration „Nuki“ (oder Nuki über Matter)' },
  { id: 'matter', name: 'Matter-Schlösser (z. B. Nuki, Aqara, Yale, Eve)', integration: 'matter', setup: 'Integration „Matter“' },
  { id: 'yale', name: 'Yale', integration: 'yale', setup: 'Integration „Yale“' },
  { id: 'tedee', name: 'tedee', integration: 'tedee', setup: 'Integration „tedee“' },
  { id: 'switchbot', name: 'SwitchBot', integration: 'switchbot', setup: 'Integration „SwitchBot“ (Bluetooth)' },
  { id: 'homekit', name: 'HomeKit-Geräte', integration: 'homekit_controller', setup: 'Integration „HomeKit-Gerät“' },
  { id: 'shelly', name: 'Shelly-Relais (Türöffner, Motorschloss, Tor)', integration: 'shelly', setup: 'Integration „Shelly“' },
  { id: 'esphome', name: 'ESPHome (Eigenbau)', integration: 'esphome', setup: 'Integration „ESPHome“' },
  { id: 'other', name: 'Gemischt / anderer Hersteller (alle Geräte aus Home Assistant)', integration: null, setup: 'passende Integration in Home Assistant' },
];
const TYPES = { lock: ['lock'], impulse: ['switch', 'button'], cover: ['cover'] };
const DAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const DEF = {
  vendor: 'other', doors: [], profiles: [], wlanOnly: true, header: false, appName: 'Zugang', subtitle: 'Türen öffnen',
  notify: '', openAlertMin: 0, blockAll: false, blockDays: [],
};
const ha = require('../../src/ha');   // Home Assistant (gemeinsam mit Beregnung bzw. Zugang)
const G = require('../../src/geraete');   // Geräte neu zuordnen: Rechte und eigenes Passwort
const Monat = require('../../src/monatsprotokoll');   // Protokoll je Monat: Liste, Excel, Auszug für die Sicherung
const { pad, today, nowTs: localTs } = require('../../src/util');   // gemeinsame Helfer des Kerns (auch als ctx.util)
/* IDs von Türen und Zeitprofilen werden nie doppelt vergeben – auch nicht nach dem Löschen (Protokoll und Freischaltungen verweisen darauf).
   Die Prüfung in cleanCfg() arbeitet auf einer Kopie (`used`) ohne Datenbankzugriff; gespeichert wird erst mit der Konfiguration (saveUsedIds). */
function usedIds() {
  let u; try { u = new Set(JSON.parse(getSetting('ext_zugang_used_ids', '[]'))); } catch (e) { u = new Set(); }
  const c = cfg(); for (const d of c.doors || []) u.add(d.id); for (const p of c.profiles || []) u.add(p.id);   // vorhandene zählen immer als vergeben
  return u;
}
/** Eine mitgeschickte ID annehmen, wenn sie gültig ist und hier noch nie vergeben war (wird in `used` als vergeben gemerkt) */
function freshId(used, id, re) {
  if (!re.test(String(id || ''))) return false;
  if (used.has(String(id))) return false;
  used.add(String(id));
  return true;
}
function newId(used) {
  let id; do { id = crypto.randomBytes(4).toString('hex'); } while (used.has(id));
  used.add(id);
  return id;
}
const saveUsedIds = used => setSetting('ext_zugang_used_ids', JSON.stringify([...used]));

function defaultProfiles() {
  const all = { 0: [['00:00', '24:00']], 1: [['00:00', '24:00']], 2: [['00:00', '24:00']], 3: [['00:00', '24:00']], 4: [['00:00', '24:00']], 5: [['00:00', '24:00']], 6: [['00:00', '24:00']] };
  const day = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map(d => [d, [['07:00', '23:00']]]));
  return [
    { id: 'mitglied', name: 'Mitglied', doors: 'all', windows: day, isDefault: true },
    { id: 'immer', name: 'Rund um die Uhr', doors: 'all', windows: all, isDefault: false },
  ];
}
function cfg() {
  let c = {};
  try { c = JSON.parse(getSetting('ext_zugang_cfg', '{}')) || {}; } catch (e) { c = {}; }
  const out = { ...DEF, ...c };
  for (const k of ['doors', 'profiles', 'blockDays']) if (!Array.isArray(out[k])) out[k] = [];
  if (!out.profiles.length) out.profiles = defaultProfiles();
  if (!out.profiles.some(p => p.isDefault)) out.profiles[0].isDefault = true;
  if (!VENDORS.some(v => v.id === out.vendor)) out.vendor = 'other';
  return out;
}
const save = c => setSetting('ext_zugang_cfg', JSON.stringify(c));

function createTables() {
  db.exec(`
CREATE TABLE IF NOT EXISTS zugang_log (
  id     INTEGER PRIMARY KEY,
  at     TEXT NOT NULL,
  who    TEXT,
  door   TEXT,
  action TEXT NOT NULL,               -- auf | zu | oeffnen | abgelehnt | fehler | freischaltung | alarm | sperre
  detail TEXT
);
CREATE INDEX IF NOT EXISTS ix_zugang_log_at ON zugang_log(at);
`);
  // Mitglied zum Eintrag: nur so lässt sich der Name beim Anonymisieren sicher entfernen (Einträge von früher haben keins)
  if (!db.prepare('PRAGMA table_info(zugang_log)').all().some(c => c.name === 'member_id')) db.exec('ALTER TABLE zugang_log ADD COLUMN member_id INTEGER');
  // ältere Fassung (2.2): eigene Tabelle zugang_members → gemeinsame Freischaltungen der Mitglieder-App
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'zugang_members'").get()) {
    db.exec(`INSERT OR IGNORE INTO member_access(member_id, module, profile, valid_until, blocked) SELECT member_id, 'zugang', profile_id, valid_until, blocked FROM zugang_members;
      DROP TABLE zugang_members;`);
  }
}
/** who: Mitglied ({ id, name }) oder Name eines Benutzers der Verwaltung */
const log = (action, who, door, detail) => db.prepare('INSERT INTO zugang_log(at, who, member_id, door, action, detail) VALUES (?,?,?,?,?,?)')
  .run(localTs(), (who && typeof who === 'object' ? who.name : who) || null, who && typeof who === 'object' ? who.id : null, door || null, action, detail || null);

/* =================== Zeitprofile =================== */
const toMin = s => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s)); return m ? +m[1] * 60 + +m[2] : null; };
/** erlaubt das Profil diesen Zeitpunkt? (Zeitfenster über Mitternacht werden unterstützt, z. B. 18:00–02:00) */
function profileAllows(p, d = new Date()) {
  const wd = d.getDay(), t = d.getHours() * 60 + d.getMinutes();
  const win = day => ((p.windows || {})[day] || []).map(([a, b]) => [toMin(a), toMin(b)]).filter(([a, b]) => a !== null && b !== null);
  for (const [a, b] of win(wd)) { if (a < b ? (t >= a && t < b) : a > b ? t >= a : false) return true; }
  for (const [a, b] of win((wd + 6) % 7)) { if (a > b && t < b) return true; }   // Fenster von gestern über Mitternacht
  return false;
}
function nextAllowed(p, d = new Date()) {
  const x = new Date(d); x.setSeconds(0, 0);
  for (let i = 0; i < 8 * 24 * 12; i++) {
    x.setMinutes(x.getMinutes() + 5 - (x.getMinutes() % 5));
    if (profileAllows(p, x)) {
      const sameDay = x.toDateString() === d.toDateString();
      const tm = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).toDateString() === x.toDateString();
      return `${sameDay ? 'heute' : tm ? 'morgen' : DAYS[x.getDay()]} ${pad(x.getHours())}:${pad(x.getMinutes())} Uhr`;
    }
  }
  return null;
}
function profileText(p) {
  const fmt = day => ((p.windows || {})[day] || []).map(([a, b]) => (a === '00:00' && b === '24:00' ? 'ganztägig' : `${a}–${b}`)).join(', ');
  const groups = [];
  for (const d of [1, 2, 3, 4, 5, 6, 0]) {
    const f = fmt(d) || 'geschlossen';
    const last = groups[groups.length - 1];
    if (last && last.f === f) last.to = d; else groups.push({ from: d, to: d, f });
  }
  if (groups.length === 1) return groups[0].f === 'ganztägig' ? 'rund um die Uhr' : `täglich ${groups[0].f}`;
  return groups.map(g => `${DAYS[g.from]}${g.to !== g.from ? '–' + DAYS[g.to] : ''} ${g.f}`).join(' · ');
}
function blockedToday(c) {
  const t = today();
  return (c.blockDays || []).find(b => b.from <= t && t <= (b.to || b.from)) || null;
}

/** darf dieses Mitglied diese Tür jetzt? → { ok } | { ok:false, reason } */
function mayOpen(memberId, door, c = cfg()) {
  if (c.blockAll) return { ok: false, reason: 'Der Zugang ist vom Vorstand vorübergehend für alle gesperrt.' };
  const bd = blockedToday(c);
  if (bd) return { ok: false, reason: `Heute gesperrt${bd.note ? ': ' + bd.note : ''}.` };
  const chk = access.check(memberId, MOD);
  if (!chk.ok) return { ok: false, reason: chk.reason };
  const p = c.profiles.find(x => x.id === chk.row.profile) || c.profiles.find(x => x.isDefault);
  if (!p) return { ok: false, reason: 'Kein Zeitprofil zugeordnet.' };
  if (door && p.doors !== 'all' && !(p.doors || []).includes(door.id)) return { ok: false, reason: `${door.name} ist für dich nicht freigegeben.`, hide: true };
  if (H && !H.uhrOk() && profileText(p) !== 'rund um die Uhr') return { ok: false, reason: 'Die Uhrzeit von Clubwerk stimmt gerade nicht – Zugang nach Zeitprofil ist gesperrt, bis sie stimmt.', time: true };
  if (!profileAllows(p)) { const n = nextAllowed(p); return { ok: false, reason: n ? `Jetzt nicht – wieder möglich ab ${n}.` : 'Dein Zeitprofil erlaubt derzeit keinen Zugang.', time: true, next: n }; }
  return { ok: true, profile: p };
}

/* =================== Home Assistant =================== */
/** Zustände aus Home Assistant – gemeinsamer Zwischenspeicher im Kern (eine Abfrage für alle Geräte-Module) */
const states = force => ha.states(force ? 1000 : 3000);
/** Geräteliste für die Verwaltung. strict (Benutzer ohne „alle Rechte“): nur Geräte der Hersteller-Integration – nennt
 *  Home Assistant sie nicht (oder „Gemischt / anderer Hersteller“), keine schaltbaren Geräte. Türkontakte bleiben (nur lesend). */
async function deviceList(c, strict) {
  const st = await states(true);
  const out = { lock: [], switch: [], button: [], cover: [], binary_sensor: [], keypad: [] };
  const v = VENDORS.find(x => x.id === c.vendor);
  const ids = await G.integrationSet(v && v.integration);   // null: alles anbieten (nur mit allen Rechten)
  for (const s of st.values()) {
    const dom = s.entity_id.split('.')[0];
    if (T.RE_KEYPAD.test(s.entity_id)) {   // Codetastatur: Sensor/Text/Ereignis, der den eingetippten Code meldet (wie Geräte: nur aus der Integration, außer mit allen Rechten)
      if ((ids && !ids.has(s.entity_id)) || (!ids && strict)) continue;
      out.keypad.push({ ref: s.entity_id, name: `${(s.attributes && s.attributes.friendly_name) || s.entity_id} (${s.entity_id})`, ...(ha.codeQuelle(s) ? {} : { weitere: true }) }); continue;
    }
    if (!out[dom]) continue;
    if (dom === 'binary_sensor' && !['door', 'garage_door', 'opening', 'window', 'lock'].includes(s.attributes && s.attributes.device_class)) continue;
    if (dom !== 'binary_sensor' && ((ids && !ids.has(s.entity_id)) || (!ids && strict))) continue;
    out[dom].push({ ref: s.entity_id, name: `${(s.attributes && s.attributes.friendly_name) || s.entity_id} (${s.entity_id})` });
  }
  for (const k of Object.keys(out)) out[k].sort((a, b) => a.name.localeCompare(b.name, 'de'));
  return { list: out, filtered: Boolean(ids), restricted: Boolean(strict && !ids) };
}
/** Zustand einer Tür für die Anzeige */
function doorState(door, st) {
  const s = st && st.get(door.ref);
  const sensor = door.sensor && st && st.get(door.sensor);
  const open = sensor ? sensor.state === 'on' : null;
  let state = 'unbekannt', can = [];
  if (!s || ['unavailable', 'unknown'].includes(s.state)) state = 'nicht erreichbar';
  else if (door.type === 'lock') {
    state = { locked: 'verschlossen', unlocked: 'aufgeschlossen', open: 'offen', opening: 'öffnet …', locking: 'schließt ab …', unlocking: 'schließt auf …', jammed: 'blockiert!' }[s.state] || s.state;
    can = s.state === 'locked' ? ['auf'] : ['auf', 'zu'];
  } else if (door.type === 'cover') {
    state = { open: 'offen', closed: 'geschlossen', opening: 'öffnet …', closing: 'schließt …' }[s.state] || s.state;
    can = ['auf', 'zu'];
  } else { state = open === null ? 'bereit' : ''; can = ['oeffnen']; }
  if (open !== null) state = open ? (state && door.type !== 'impulse' ? `${state} · Tür steht offen` : 'Tür steht offen') : (state && door.type !== 'impulse' ? `${state} · Tür zu` : 'Tür zu');
  return { state, can, jammed: s && s.state === 'jammed', offline: !s || ['unavailable', 'unknown'].includes(s.state), open };
}
const pulseTimers = new Map();
async function act(door, action) {
  const dom = door.ref.split('.')[0];
  if (door.type === 'lock') {
    if (action === 'zu') await ha.call('POST', '/services/lock/lock', { entity_id: door.ref });
    else await ha.call('POST', '/services/lock/unlock', { entity_id: door.ref });
  } else if (door.type === 'cover') {
    await ha.call('POST', `/services/cover/${action === 'zu' ? 'close_cover' : 'open_cover'}`, { entity_id: door.ref });
  } else if (dom === 'button') {
    await ha.call('POST', '/services/button/press', { entity_id: door.ref });
  } else {
    clearTimeout((pulseTimers.get(door.id) || {}).timer);
    const sec = Math.max(1, Math.min(30, parseInt(door.pulseSec, 10) || 3));
    // Ausschalten schon vor dem Einschalten vormerken: auch eine Zeitüberschreitung beim Einschalten endet sicher mit „aus“
    const off = () => pulseOff(door);
    pulseTimers.set(door.id, { timer: setTimeout(off, sec * 1000), off });
    await ha.call('POST', '/services/switch/turn_on', { entity_id: door.ref });
  }
}
/* Impuls-Schalter ausschalten: bei einem Fehler nach 2, 4, 8 … s erneut (höchstens 5-mal), dann Sicherheitswarnung – danach
   übernimmt watch(): Steht ein Impuls-Schalter länger als seine Impulsdauer an (auch nach einem Neustart), schaltet es ihn aus. */
async function pulseOff(door, n = 0) {
  pulseTimers.delete(door.id);
  try { await ha.call('POST', '/services/switch/turn_off', { entity_id: door.ref }); }
  catch (e) {
    if (n < 5) { const t = setTimeout(() => pulseOff(door, n + 1), (process.env.CW_TEST_FAST ? 200 : 2000) * 2 ** n); pulseTimers.set(door.id, { timer: t, off: () => pulseOff(door, n + 1) }); return; }
    pulseAlert(door, e.message);
  }
}
function pulseAlert(door, why) {
  stuckTold.add(door.id);   // watch() versucht es weiter, ohne erneut zu melden
  log('alarm', null, door.name, `Türöffner ließ sich nicht ausschalten (${why})`);
  notify(`${door.name}: Türöffner ließ sich nicht ausschalten (${why}).`);
  H.securityAlert('oeffner', `Zugang: Der Türöffner von ${door.name} ließ sich nicht ausschalten (${why}). Die Tür ist womöglich dauerhaft offen. Clubwerk versucht es weiter – bitte vor Ort prüfen.`, { key: door.id });
}
// Störung melden: E-Mail-Empfänger, Push und (früher eingetragen) notify-Dienst von Home Assistant – zentral in src/stoerung.js
const notify = text => H.stoerung.melden(text);

/* Tür steht zu lange offen → einmal melden. Impuls-Schalter, die länger als ihre Impulsdauer an sind (Ausschalten gescheitert,
   Neustart während des Impulses, von Hand in Home Assistant eingeschaltet) → ausschalten und melden. */
const openSince = new Map(), stuckTold = new Set(), onSeen = new Map();
const pulseDoors = c => c.doors.filter(d => d.type === 'impulse' && d.ref.split('.')[0] === 'switch');
async function watch() {
  const c = cfg(), alertOpen = c.openAlertMin && c.doors.some(d => d.sensor);
  if (!alertOpen && !pulseDoors(c).length) return;   // nichts zu beobachten: Home Assistant nicht abfragen
  let st; try { st = await states(); } catch (e) { return; }
  for (const d of pulseDoors(c)) {
    const s = st.get(d.ref);
    if (!s || s.state !== 'on') { stuckTold.delete(d.id); onSeen.delete(d.id); continue; }
    if (!onSeen.has(d.id)) onSeen.set(d.id, Date.now());
    const since = Date.parse(s.last_changed || '') || onSeen.get(d.id);   // seit wann an (laut Home Assistant, sonst seit dem ersten Blick)
    if (pulseTimers.has(d.id) || Date.now() - since <= ((parseInt(d.pulseSec, 10) || 3) + 10) * 1000) continue;   // Impuls läuft noch
    try {
      await ha.call('POST', '/services/switch/turn_off', { entity_id: d.ref });
      if (!stuckTold.has(d.id)) { log('alarm', null, d.name, 'Türöffner stand dauerhaft an – ausgeschaltet'); notify(`${d.name}: Der Türöffner stand dauerhaft an und wurde ausgeschaltet.`); H.securityAlert('oeffner', `Zugang: Der Türöffner von ${d.name} stand länger als seine Impulsdauer an und wurde ausgeschaltet. Bitte prüfen, ob die Tür zu ist.`, { key: d.id }); }
    }
    catch (e) { if (!stuckTold.has(d.id)) pulseAlert(d, e.message); }
    stuckTold.add(d.id);
  }
  if (!alertOpen) return;
  for (const d of c.doors.filter(x => x.sensor)) {
    const s = st.get(d.sensor);
    if (s && s.state === 'on') {
      const o = openSince.get(d.id) || { since: Date.now(), told: false };
      if (!o.told && Date.now() - o.since > c.openAlertMin * 60000) { o.told = true; log('alarm', null, d.name, `steht seit ${c.openAlertMin} Minuten offen`); notify(`${d.name} steht seit über ${c.openAlertMin} Minuten offen.`); H.securityAlert('offen', `Zugang: ${d.name} steht seit über ${c.openAlertMin} Minuten offen.`, { key: d.id }); }
      openSince.set(d.id, o);
    } else openSince.delete(d.id);
  }
}

/* =================== Webapp-Schnittstelle =================== */
/* Vereins-WLAN: dieselbe Regel wie der Kern (Mitglieder-App → „Vereinsnetz“; das interne Home-Assistant-Netz zählt nie) */
let clubNet = null;
function isLocalIp(ip) {
  if (clubNet) return clubNet(ip);
  ip = String(ip || '').replace(/^::ffff:/, '');
  if (/^172\.30\.3[23]\./.test(ip)) return false;
  return /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(ip) || ip === '::1' || /^f[cd][0-9a-f]{2}:/i.test(ip) || /^fe80:/i.test(ip);
}
function viewFor(memberId, c) {
  let st = null, error = null;
  return states().then(s => { st = s; }).catch(e => { error = e.message; }).then(() => {
    const doors = [];
    for (const d of c.doors) {
      const m = mayOpen(memberId, d, c);
      if (m.hide) continue;
      doors.push({ id: d.id, name: d.name, type: d.type, ...doorState(d, st), allowed: m.ok, reason: m.ok ? null : m.reason });
    }
    const zm = access.get(memberId, MOD);
    const p = zm && (c.profiles.find(x => x.id === zm.profile) || c.profiles.find(x => x.isDefault));
    return { online: Boolean(st), error, doors, profile: p ? { name: p.name, text: profileText(p) } : null,
      validUntil: zm && zm.valid_until ? zm.valid_until.split('-').reverse().join('.') : null };
  });
}
/* Abgelehnte Öffnungen je Tag zählen: ab 10 je Mitglied bzw. 30 insgesamt eine Sicherheitswarnung (gelb, Tagesmail) */
const REJ_MEMBER = 10, REJ_ALL = 30;
let rej = { day: '', all: 0, by: new Map() };
function countReject(member, door) {
  const day = today();   // lokaler Tag (toISOString zählte zwischen 0 und 2 Uhr noch den Vortag)
  if (rej.day !== day) rej = { day, all: 0, by: new Map() };
  const n = (rej.by.get(member.id) || 0) + 1; rej.all++;
  if (rej.by.size < 5000 || rej.by.has(member.id)) rej.by.set(member.id, n);
  if (n === REJ_MEMBER) H.securityAlert('abgelehnt', `Zugang: Für ${member.name} wurde heute schon ${n}-mal eine Türöffnung abgelehnt (zuletzt ${door.name}). Bitte im Zugangsprotokoll nachsehen.`, { key: 'm' + member.id, member: member.id });
  if (rej.all === REJ_ALL) H.securityAlert('abgelehnt', `Zugang: Heute wurden schon ${REJ_ALL} Türöffnungen abgelehnt. Bitte im Zugangsprotokoll nachsehen.`, { key: 'alle' });
}
/** Tür schalten – gemeinsam für App und Tablet */
async function operate(res, c, member, door, action, where) {
  const m = mayOpen(member.id, door, c);
  if (!m.ok) { log('abgelehnt', member, door.name, m.reason); countReject(member, door); return res.status(403).json({ error: m.reason }); }
  try {
    await act(door, action === 'oeffnen' ? 'auf' : action);
    log(action, member, door.name, where || null);
    res.json({ ok: true });
  } catch (e) {
    log('fehler', member, door.name, e.message);
    notify(`${door.name} ließ sich nicht ${action === 'zu' ? 'abschließen' : 'öffnen'} (${e.message}).`);
    if (action === 'zu') H.securityAlert('abschliessen', `Zugang: ${door.name} ließ sich nicht abschließen (${e.message}). Bitte vor Ort prüfen.`, { key: door.id });
    res.status(502).json({ error: `${door.name} reagiert nicht – bitte erneut versuchen.` });
  }
}
const pickDoor = (c, b, res) => {
  const door = c.doors.find(d => d.id === String(b.door));
  if (!door) { res.status(404).json({ error: 'Unbekannte Tür.' }); return null; }
  if (!['auf', 'zu', 'oeffnen'].includes(b.action)) { res.status(400).json({ error: 'Unbekannte Aktion.' }); return null; }
  return door;
};

/* Mitglieder-App: /api/m/zugang/… (Gerät + Freischaltung prüft der Kern, die PIN req.pinOk()) */
function memberRoutes(r, ctx) {
  r.get('/status', async (req, res) => res.json(await viewFor(req.member.id, cfg())));
  // Bremse je Adresse zusätzlich zum Schreib-Limit je Gerät des Kerns: Türimpulse im Dauerfeuer und PIN-Prüfungen (scrypt) kosten
  r.post('/door', ctx.rateLimit('zmdoor', 12, 60000), async (req, res) => {
    const c = cfg();
    if (c.wlanOnly && (req.away || req.viaTunnel || !isLocalIp(req.socket.remoteAddress))) return res.status(403).json({ error: 'Öffnen geht nur im Vereins-WLAN.' });
    const door = pickDoor(c, req.body || {}, res); if (!door) return;
    if (!await req.pinOk()) return;
    await operate(res, c, req.member, door, req.body.action);
  });
}

/* Vereinstablet (optional): Name wählen + App-PIN */
/* Schutz am Tablet (Zählung falscher PINs: src/geraete.js) – die Tablet-Seite ist nur erreichbar, wenn sie unter Einstellungen › Tablet eingeschaltet ist.
   Nach 10 Fehlversuchen schaltet sich das Öffnen am Tablet ab (Warnung an den Vorstand), bis ein Admin es wieder einschaltet. */
const tabletPin = G.tabletPin({
  texte: { ip: 'Zu viele falsche PINs an diesem Gerät – bitte in 30 Minuten erneut versuchen oder die Mitglieder-App benutzen.',
    member: 'Für diesen Namen wurde am Tablet zu oft eine falsche PIN eingegeben – bitte in 30 Minuten erneut versuchen oder die Mitglieder-App benutzen.' },
  pruefen: (id, pin) => H.invites.checkMember(APP, id, pin),
  name: id => { const m = db.prepare('SELECT name FROM members WHERE id = ?').get(id); return m ? m.name : String(id); },
  sperren: who => {
    const c = cfg(); c.header = false; save(c);
    log('sperre', null, null, 'Öffnen am Tablet nach 10 falschen PINs abgeschaltet');
    H.securityAlert('tablet', 'Am Vereinstablet wurde beim Öffnen der Türen 10-mal eine falsche App-PIN eingegeben (zuletzt für „' + who + '“). Das Öffnen am Tablet ist deshalb abgeschaltet. In der Verwaltung unter Zugang → Einstellungen kann es wieder eingeschaltet werden. Die Mitglieder-App funktioniert weiter.');
  },
});
function tabletRoutes(r, ctx) {
  const { rateLimit } = ctx;
  // nur, wenn „am Tablet anzeigen“ eingeschaltet ist – sonst gibt es diese Seite gar nicht
  r.use((req, res, next) => (cfg().header ? next() : res.status(404).json({ error: 'Zugang am Tablet ist nicht eingeschaltet.' })));
  r.get('/info', (req, res) => { const c = cfg(); res.json({ club: getSetting('club_name', 'Unser Verein'), appName: c.appName, subtitle: c.subtitle }); });
  r.get('/members', (req, res) => {
    res.json({ members: db.prepare(`SELECT m.id, m.name FROM member_access a JOIN members m ON m.id = a.member_id
      JOIN member_devices d ON d.member_id = m.id AND d.scope = ? AND d.token_hash IS NOT NULL
      WHERE a.module = ? AND a.blocked = 0 AND m.active = 1 AND m.deleted = 0 ORDER BY name_key(m.name, m.kind)`).all(APP, MOD).map(m => ({ ...m, ln: lastFirst(m.name) })) });
  });
  r.get('/status', async (req, res) => {
    const c = cfg();
    let st = null; try { st = await states(); } catch (e) { /* Home Assistant offline: Antwort zeigt online = false */ }
    res.json({ online: Boolean(st), doors: c.doors.map(d => ({ id: d.id, name: d.name, type: d.type, ...doorState(d, st) })) });
  });
  r.post('/door', rateLimit('zdoor', 30, 60000), async (req, res) => {
    const c = cfg();
    const b = req.body || {};
    const door = pickDoor(c, b, res); if (!door) return;
    const id = parseInt(b.member, 10);
    if (!id) return res.status(400).json({ error: 'Bitte deinen Namen wählen.' });
    if (c.wlanOnly && !isLocalIp(req.socket.remoteAddress)) return res.status(403).json({ error: 'Öffnen geht nur im Vereins-WLAN.' });
    const chk = await tabletPin(req, res, id, b.pin); if (!chk) return;
    await operate(res, c, { id: chk.memberId, name: chk.name }, door, b.action, 'am Tablet');
  });
}

/* =================== Verwaltung =================== */
/** Eingaben prüfen und zur fertigen Konfiguration zusammensetzen – OHNE etwas zu speichern. → { out, commit }
 *  commit() schreibt nach save(out) die Nebenwirkungen: neu vergebene IDs merken, Mitglieder mit gelöschtem Zeitprofil auf den Standard setzen. */
function cleanCfg(b, cleanName) {
  const c = cfg();
  const doorMap = new Map();   // alte/fremde Tür-ID → vergebene ID (für die Zeitprofile)
  const out = { ...c };
  const used = usedIds();
  let idsChanged = false, profilesChanged = false;
  if (b.vendor !== undefined) { if (!VENDORS.some(v => v.id === b.vendor)) throw new Error('Unbekannter Hersteller.'); out.vendor = b.vendor; }
  for (const k of ['wlanOnly', 'header', 'blockAll']) if (b[k] !== undefined) out[k] = Boolean(b[k]);
  if (b.appName !== undefined) out.appName = cleanName(b.appName, 20) || 'Zugang';
  if (b.subtitle !== undefined) out.subtitle = cleanName(b.subtitle, 40);
  if (b.notify !== undefined) { const n = String(b.notify || '').trim().replace(/^notify\./, ''); out.notify = /^[a-z0-9_]{1,80}$/.test(n) ? n : ''; }
  if (b.openAlertMin !== undefined) out.openAlertMin = Math.max(0, Math.min(1440, parseInt(b.openAlertMin, 10) || 0));
  if (b.doors !== undefined) {
    if (!Array.isArray(b.doors) || b.doors.length > 50) throw new Error('Höchstens 50 Türen.');
    const seen = new Set();
    const curDoors = new Set((c.doors || []).map(x => x.id));
    doorMap.clear();
    out.doors = b.doors.map((d, i) => {
      const name = cleanName(d && d.name, 30);
      if (!name) throw new Error(`Tür ${i + 1} braucht einen Namen.`);
      const type = TYPES[d.type] ? d.type : null;
      if (!type) throw new Error(`${name}: bitte die Art wählen.`);
      const ref = String(d.ref || '').trim();
      if (!new RegExp(`^(${TYPES[type].join('|')})\\.[a-z0-9_]+$`).test(ref)) throw new Error(`${name}: bitte ein passendes Gerät auswählen.`);
      { const own = H.entityOwner(ref); if (own) throw new Error(`${name}: „${ref}“ gehört schon zum Modul ${own} und kann hier nicht verwendet werden.`); }
      const sensor = String(d.sensor || '').trim();
      if (sensor && !/^binary_sensor\.[a-z0-9_]+$/.test(sensor)) throw new Error(`${name}: ungültiger Türkontakt.`);
      const keypad = String(d.keypad || '').trim();   // Codetastatur für Platzcodes (lib/tastatur.js)
      if (keypad && !T.RE_KEYPAD.test(keypad)) throw new Error(`${name}: ungültige Codetastatur.`);
      if (keypad) { const own = H.entityOwner(keypad); if (own) throw new Error(`${name}: „${keypad}“ gehört schon zum Modul ${own} und kann hier nicht verwendet werden.`); }
      // vorhandene Tür behält ihre ID; eine neue ID wird nur angenommen, wenn sie hier noch nie vergeben war – sonst neu
      const keep = !seen.has(d.id) && (curDoors.has(String(d.id)) || freshId(used, d.id, /^[a-f0-9]{8}$/));
      const id = keep ? String(d.id) : newId(used);
      if (!curDoors.has(id)) idsChanged = true;
      if (d.id) doorMap.set(String(d.id), id);
      seen.add(id);
      return { id, name, type, ref, sensor, keypad, pulseSec: Math.max(1, Math.min(30, parseInt(d.pulseSec, 10) || 3)) };
    });
    // Türen, die es nicht mehr gibt, aus den Profilen entfernen
    for (const p of out.profiles) if (p.doors !== 'all') p.doors = (p.doors || []).map(id => doorMap.get(id) || id).filter(id => seen.has(id));
  }
  if (b.profiles !== undefined) {
    if (!Array.isArray(b.profiles) || !b.profiles.length || b.profiles.length > 30) throw new Error('Mindestens ein, höchstens 30 Zeitprofile.');
    const doorIds = new Set(out.doors.map(d => d.id));
    const curProfiles = new Set((c.profiles || []).map(x => x.id));
    const seen = new Set();
    out.profiles = b.profiles.map((p, i) => {
      const name = cleanName(p && p.name, 30);
      if (!name) throw new Error(`Zeitprofil ${i + 1} braucht einen Namen.`);
      const windows = {};
      for (let d = 0; d < 7; d++) {
        const list = Array.isArray(p.windows && p.windows[d]) ? p.windows[d] : [];
        windows[d] = list.slice(0, 6).map(([a, z]) => {
          const am = toMin(a), zm = toMin(z);
          if (am === null || zm === null || am > 1440 || zm > 1440 || am === zm || am >= 1440) throw new Error(`${name}: ungültige Uhrzeit am ${DAYS[d]} (Format 07:00–23:00).`);
          return [`${pad(Math.floor(am / 60))}:${pad(am % 60)}`, `${pad(Math.floor(zm / 60))}:${pad(zm % 60)}`];
        });
      }
      const keep = !seen.has(p.id) && (curProfiles.has(String(p.id)) || freshId(used, p.id, /^[a-z0-9]{3,20}$/));
      const id = keep ? String(p.id) : newId(used);
      if (!curProfiles.has(id)) idsChanged = true;
      seen.add(id);
      return { id, name, doors: p.doors === 'all' ? 'all' : (Array.isArray(p.doors) ? p.doors.map(x => doorMap.get(String(x)) || x).filter(x => doorIds.has(x)) : []), windows, isDefault: Boolean(p.isDefault) };
    });
    const defs = out.profiles.filter(p => p.isDefault);
    out.profiles.forEach(p => { p.isDefault = false; });
    (defs[0] || out.profiles[0]).isDefault = true;
    profilesChanged = true;
  }
  if (b.blockDays !== undefined) {
    if (!Array.isArray(b.blockDays) || b.blockDays.length > 50) throw new Error('Ungültige Sperrtage.');
    out.blockDays = b.blockDays.map(x => {
      const from = String(x.from || ''), to = String(x.to || x.from || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from) throw new Error('Sperrtage: bitte gültige Daten (von ≤ bis).');
      return { from, to, note: cleanName(x.note, 60) || '' };
    }).sort((a, b2) => a.from.localeCompare(b2.from));
  }
  const commit = () => {
    if (idsChanged) saveUsedIds(used);
    if (profilesChanged) {   // Mitglieder mit gelöschtem Profil → Standard
      const def = out.profiles.find(p => p.isDefault).id;
      const ids = out.profiles.map(p => p.id);
      db.prepare(`UPDATE member_access SET profile = ? WHERE module = 'zugang' AND (profile IS NULL OR profile NOT IN (${ids.map(() => '?').join(',')}))`).run(def, ...ids);
    }
  };
  return { out, commit };
}

/** Geänderte Türgeräte dem Vorstand melden (Einstellungen und Funktionsimport) – auch beim ersten Eintragen */
function doorAlert(before, out, who) {
  const refs = c2 => (c2.doors || []).map(d => `${d.name}=${d.ref}${d.keypad ? ` + Tastatur ${d.keypad}` : ''}`).sort().join(', ');
  if (refs(before) !== refs(out)) H.securityAlert('tueren', `Im Modul Zugang wurden die Türen geändert (von ${who}). Vorher: ${refs(before) || '–'} · Jetzt: ${refs(out) || '–'}. War das so geplant? Sonst bitte in der Verwaltung prüfen.`);
}
/** Türen, denen ein Gerät neu zugeordnet wird (neue Tür oder anderes Gerät an derselben Tür – die Zeitprofile hängen an der Tür) */
const neueGeraete = (before, out) => {   // auch eine neue Codetastatur zählt: sie öffnet die Tür
  const alt = new Map((before.doors || []).map(d => [d.id, d]));
  return out.doors.flatMap(d => { const o = alt.get(d.id); return [...(!o || o.ref !== d.ref ? [d.ref] : []), ...(d.keypad && (!o || o.keypad !== d.keypad) ? [d.keypad] : [])]; });
};
const vendorInfo = c => { const v = VENDORS.find(x => x.id === c.vendor) || VENDORS[VENDORS.length - 1]; return { name: v.name, integration: v.integration, free: !v.integration }; };
/** Geräte-Regeln (src/geraete.js) für eine fertig geprüfte Konfiguration – gibt die geprüften Geräte zurück */
const geraetePruefen = async (before, out, o) => { const changed = neueGeraete(before, out); await G.pruefen({ changed, vendor: vendorInfo(out), vendorChanged: out.vendor !== before.vendor, ...o, info: o }); return new Set(changed); };
/** nach dem Warten neu berechnet: kamen inzwischen (gleichzeitige Änderung) andere Geräte dazu, die nicht geprüft wurden? */
const nachgeprueft = (geprueft, before, out) => { if (neueGeraete(before, out).some(r => !geprueft.has(r))) throw new Error('Die Türen wurden gerade gleichzeitig geändert – bitte die Seite neu laden und noch einmal speichern.'); };
function activate(ctx) {
  try { clubNet = ctx.require('./memberapp').isClubNet; } catch (e) { clubNet = null; }
  ({ db, getSetting, setSetting, audit } = ctx); ({ lastFirst } = ctx.require('./db'));
  express = ctx.require('express');
  H = ctx;
  createTables();
  const { need, bad, cleanName } = ctx;
  ctx.hooks.tabletVisible = () => { const c = cfg(); return Boolean(c.header && c.doors.length); };
  // Schalter „am Tablet zeigen“ liegt zentral unter Einstellungen › Tablet (Schlüssel header bleibt)
  ctx.hooks.tabletSwitch = { get: () => Boolean(cfg().header), set: on => { const c = cfg(); c.header = on; save(c); } };
  ctx.hooks.usedEntities = () => cfg().doors.flatMap(d => [d.ref, ...(d.keypad ? [d.keypad] : [])]);
  /* Platzcode (Modul Plätze): Türen, die ein Platz für seinen Code wählen kann – nur solche mit Codetastatur */
  ctx.hooks.codeDoors = () => cfg().doors.map(d => ({ id: d.id, name: d.name, keypad: Boolean(d.keypad) }));
  T = require('./lib/tastatur').activate(ctx, { cfg, act, log, notify, ha });
  ctx.stoerung.einrichten({ seite: 'zugang-verlauf', ha: { get: () => cfg().notify, set: v => { const c = cfg(); c.notify = v; save(c); } } });
  ctx.hooks.pushEvents = () => [ctx.stoerung.pushAnlass('Störung beim Zugang', 'Eine Tür ließ sich nicht öffnen oder abschließen, ein Türöffner blieb an, eine Tür steht zu lange offen oder an einer Codetastatur wurden viele falsche Codes eingetippt.')];
  // Sicherheitswarnungen („Sicherheit & Betrieb“, Einstellungen › Sicherheit)
  ctx.hooks.securityEvents = () => [
    { id: 'tablet', label: 'Zugang: viele falsche PINs am Tablet', level: 'r', push: 'Zugang: viele falsche PINs am Tablet – das Öffnen am Tablet ist aus.' },
    { id: 'tueren', label: 'Zugang: Türen geändert', level: 'r', push: 'Im Modul Zugang wurden die Türen geändert.' },
    { id: 'abschliessen', label: 'Tür ließ sich nicht abschließen', level: 'r', push: 'Eine Tür ließ sich nicht abschließen – bitte prüfen.' },
    { id: 'offen', label: 'Tür steht zu lange offen', level: 'a', push: 'Eine Tür steht zu lange offen.' },
    { id: 'oeffner', label: 'Türöffner ließ sich nicht ausschalten', level: 'r', push: 'Ein Türöffner ließ sich nicht ausschalten – bitte prüfen.' },
    { id: 'abgelehnt', label: 'Viele abgelehnte Türöffnungen', level: 'a', push: 'Auffällig viele abgelehnte Türöffnungen.' },
    { id: 'tastatur', label: 'Codetastatur nach falschen Codes gesperrt', level: 'r', push: 'An einer Codetastatur wurden viele falsche Codes eingetippt.' },
  ];
  /* Datenschutz: Türöffnungen zeigen, wer wann da war – nach der Frist löschen (Einstellungen › Datenschutz, src/datenschutz.js) */
  const keepDays = () => Math.min(365, Math.max(7, parseInt(ctx.setting('keep_days', '30'), 10) || 30));
  ctx.hooks.retention = () => [{ id: 'protokoll', label: 'Türöffnungen', text: 'Wer wann welche Tür geöffnet hat.', unit: 'tage', value: keepDays(), def: 30, min: 7, max: 365,
    due: cut => db.prepare('SELECT COUNT(*) n FROM zugang_log WHERE at < ?').get(cut).n,
    purge: cut => db.prepare('DELETE FROM zugang_log WHERE at < ?').run(cut).changes, set: v => ctx.setSetting2('keep_days', String(v)) }];
  ctx.hooks.privacyRecord = () => [{ purpose: 'Zutritt zu Vereinsheim und Anlage, Aufklärung von Missbrauch und Schäden', data: 'Name, Tür, Zeitpunkt und Ergebnis jeder Öffnung; Freischaltung und Zeitprofil je Mitglied', persons: 'Mitglieder mit Zugang' }];
  /* Datenauskunft (Mitgliederverwaltung): Einträge des Mitglieds im Türprotokoll, ältere ohne Mitglieds-ID unter seinem Namen */
  ctx.hooks.memberData = id => {
    const m = db.prepare('SELECT name FROM members WHERE id = ?').get(id);
    return m ? { tueroeffnungen: db.prepare('SELECT at AS zeit, door AS tuer, action AS aktion, detail FROM zugang_log WHERE member_id = ? OR (member_id IS NULL AND who = ?) ORDER BY at').all(id, m.name) } : null;
  };
  ctx.hooks.memberAnonymized = (id, name, label, eindeutig) => {
    db.prepare('UPDATE zugang_log SET who = ? WHERE member_id = ?').run(label, id);
    if (eindeutig) db.prepare('UPDATE zugang_log SET who = ? WHERE member_id IS NULL AND who = ?').run(label, name);
  };
  ctx.hooks.memberRemoved = (fromId, intoId) => { db.prepare('UPDATE zugang_log SET member_id = ? WHERE member_id = ?').run(intoId || null, fromId); };
  // Beim Beenden (Update, Neustart): laufende Türimpulse sofort abschalten – sonst bliebe ein Türöffner-Relais an
  ctx.hooks.shutdown = async () => { const p = [...pulseTimers.values()]; for (const t of p) clearTimeout(t.timer); await Promise.all(p.map(t => t.off())); };
  access = ctx.access;
  const tr = express.Router(); tabletRoutes(tr, ctx); ctx.tablet.use(tr);
  memberRoutes(ctx.member, ctx);
  ctx.hooks.accessOptions = () => { const c = cfg(); return { profiles: c.profiles.map(p => ({ id: p.id, name: p.name, isDefault: p.isDefault, text: profileText(p) })), defaultProfile: (c.profiles.find(p => p.isDefault) || c.profiles[0]).id, profilesPage: 'zugang-freischaltungen', profilesPerm: 'zugang', profilesLabel: 'Zugang › Freischaltungen' }; };
  /* Funktionsexport/-import: Türen, Zeitprofile, Sperrtage, Einstellungen – ohne Freischaltungen und Protokoll */
  ctx.hooks.exportConfig = () => { const c = cfg(); const { blockAll, ...rest } = c; void blockAll; return { ...rest, keepDays: keepDays() }; };
  ctx.hooks.importConfig = async (data, info = {}) => {
    if (!data || typeof data !== 'object') throw new Error('Leere Funktionsdatei.');
    const keys = ['vendor', 'doors', 'profiles', 'wlanOnly', 'header', 'appName', 'subtitle', 'notify', 'openAlertMin', 'blockDays'];
    const b = Object.fromEntries(keys.filter(k => data[k] !== undefined).map(k => [k, data[k]]));
    const geprueft = await geraetePruefen(cfg(), cleanCfg(b, ctx.cleanName).out, info);   // Geräte neu zuordnen: Rechte und eigenes Passwort (in der Vorschau nur needPassword)
    const before = cfg();
    const { out, commit } = cleanCfg(b, ctx.cleanName);   // nach dem Warten neu (sonst ginge eine Änderung dazwischen verloren)
    nachgeprueft(geprueft, before, out);
    db.transaction(() => { save(out); commit(); })();
    if (!info.dry) doorAlert(before, out, info.user ? `${info.user.name || info.user.username} per Funktionsimport` : 'Funktionsimport');   // Geräte über den Import geändert: gleiche Warnung wie in den Einstellungen
    if (Number.isInteger(data.keepDays) && data.keepDays >= 7 && data.keepDays <= 365) ctx.setSetting2('keep_days', String(data.keepDays));
    return `${out.doors.length} Türen, ${out.profiles.length} Zeitprofile${out.blockDays.length ? `, ${out.blockDays.length} Sperrzeiträume` : ''}`;
  };
  /* Einrichtungs-Assistent (Verein › Einrichtung): eigene Schritte – zeigen auf die vorhandenen Karten, done prüft die eigenen Daten */
  /* Probe-Wiederherstellung: Zählerstände (nur Anzahlen) */
  ctx.hooks.probeCounts = () => [{ label: 'Türprotokoll', n: db.prepare("SELECT COUNT(*) n FROM zugang_log").get().n }];
  ctx.hooks.setupSteps = () => [
    { id: 'anbindung', title: 'Anbindung der Türen', text: 'Welcher Hersteller die Schlösser steuert – Clubwerk schaltet sie über Home Assistant.', page: 'zugang-einstellungen', card: ['Anbindung'], leer: !ha.available() },
    { id: 'tueren', title: 'Türen anlegen', text: 'Türen, Tore und Schlösser mit dem passenden Gerät aus Home Assistant – danach unter „Bedienen“ einmal testweise öffnen.', page: 'zugang-tueren', card: [], done: cfg().doors.length > 0 },
  ];
  ctx.hooks.overview = async () => {
    const c = cfg();
    const alerts = [];
    if (c.blockAll) alerts.push({ level: 'r', text: 'Zugang ist für alle gesperrt.' });
    let st = null; try { st = await states(); } catch (e) { if (c.doors.length) alerts.push({ level: 'r', text: 'Keine Verbindung zu den Schlössern.', detail: e.message }); }
    let open = 0;
    for (const d of c.doors) {
      const x = doorState(d, st);
      if (st && x.offline) alerts.push({ level: 'r', text: `${d.name}: nicht erreichbar` });
      if (x.jammed) alerts.push({ level: 'r', text: `${d.name}: Schloss blockiert` });
      const k = T.info(d);
      if (k.keypadLockedUntil) alerts.push({ level: 'r', text: ctx.T('{0}: Codetastatur gesperrt bis {1} Uhr', [d.name, k.keypadLockedUntil]) });
      if (k.keypadOffline) alerts.push({ level: 'a', text: ctx.T('{0}: Codetastatur nicht erreichbar', [d.name]) });
      if (x.open) open++;
      if (st && d.type === 'lock' && !x.offline && st.get(d.ref) && st.get(d.ref).state !== 'locked') alerts.push({ level: 'a', text: `${d.name} ist aufgeschlossen` });
    }
    const n = access.list(MOD).length;
    const today0 = localTs().slice(0, 10);
    const opened = db.prepare("SELECT COUNT(*) n FROM zugang_log WHERE at >= ? AND action IN ('auf','oeffnen')").get(today0).n;
    return { kpis: [{ l: 'Türen', v: (n => n === 1 ? ctx.T('{0} Tür', [n]) : ctx.T('{0} Türen', [n]))(c.doors.length) }, { l: 'Freigeschaltet', v: n }, { l: 'Heute geöffnet', v: opened }, ...(open ? [{ l: 'Türen offen', v: open, warn: true }] : [])], alerts };
  };

  const admin = ctx.admin;
  admin.get('/config', need('zugang'), async (req, res) => {
    const c = cfg();
    let devices = null, filtered = false, error = null;
    const full = G.full(req.user);
    let restricted = false;
    try { const d = await deviceList(c, !full); devices = d.list; filtered = d.filtered; restricted = d.restricted; } catch (e) { error = e.message; }
    // full: freie Gerätewahl („Gemischt / anderer Hersteller“) und Geräte außerhalb der Integration nur mit allen Rechten
    res.json({ cfg: c, vendors: VENDORS.map(({ id, name, setup, integration }) => ({ id, name, setup, free: !integration })), devices, filtered, restricted, full, error, haAvailable: ha.available(),
      profileTexts: Object.fromEntries(c.profiles.map(p => [p.id, profileText(p)])) });
  });
  // Geräte neu zuordnen nur mit eigenem Passwort (src/geraete.js) – falsche Versuche je Benutzer gebremst
  admin.put('/config', need('zugang'), async (req, res) => {
    const b = req.body || {};
    const pw = await G.bestaetigt(req, res, ctx.ownPwOk); if (!pw) return;
    let geprueft;
    try { geprueft = await geraetePruefen(cfg(), cleanCfg(b, cleanName).out, { user: req.user, confirmed: pw.confirmed }); }
    catch (e) { if (G.antwort(res, e)) return; return bad(res, e.message); }
    let out, commit;
    const before = cfg();
    try { ({ out, commit } = cleanCfg(b, cleanName)); nachgeprueft(geprueft, before, out); } catch (e) { return bad(res, e.message); }   // prüft nur, schreibt nichts
    db.transaction(() => { save(out); commit(); })();   // Konfiguration, vergebene IDs und Zeitprofil-Zuordnungen zusammen
    if (before.blockAll !== out.blockAll) { log('sperre', ctx.userName(req), null, out.blockAll ? 'Zugang für alle gesperrt' : 'Sperre für alle aufgehoben'); audit(req.user, out.blockAll ? 'Zugang: alle gesperrt' : 'Zugang: Sperre aufgehoben', ''); }
    else audit(req.user, 'Zugang eingerichtet', `${out.doors.length} Türen, ${out.profiles.length} Zeitprofile`);
    // Geänderte Türgeräte (oder ein neues „Wer darf immer“-Profil) dem Vorstand melden
    doorAlert(before, out, ctx.userName(req));
    res.json({ ok: true, cfg: out, profileTexts: Object.fromEntries(out.profiles.map(p => [p.id, profileText(p)])) });
  });
  admin.get('/doors', need('zugang', 'zugang_bedienen'), async (req, res) => {
    const c = cfg();
    let st = null, error = null; try { st = await states(true); } catch (e) { error = e.message; }
    res.json({ error, blockAll: c.blockAll, doors: c.doors.map(d => ({ id: d.id, name: d.name, type: d.type, ...doorState(d, st), ...T.info(d) })) });
  });
  admin.post('/doors/:id/keypad-unlock', need('zugang', 'zugang_bedienen'), (req, res) => {
    const door = cfg().doors.find(d => d.id === req.params.id);
    if (!door || !door.keypad) return bad(res, 'Unbekannte Tür.', 404);
    if (T.unlock(door.id)) { log('sperre', ctx.userName(req), door.name, 'Sperre der Codetastatur aufgehoben'); audit(req.user, 'Zugang: Sperre der Codetastatur aufgehoben', door.name); }
    res.json({ ok: true });
  });
  admin.post('/doors/:id/:action', need('zugang', 'zugang_bedienen'), async (req, res) => {
    const door = cfg().doors.find(d => d.id === req.params.id);
    const action = ['auf', 'zu', 'oeffnen'].includes(req.params.action) ? req.params.action : null;
    if (!door || !action) return bad(res, 'Unbekannte Tür oder Aktion.', 404);
    const who = ctx.userName(req);
    try { await act(door, action === 'oeffnen' ? 'auf' : action); log(action, who, door.name, 'Fernbedienung aus der Verwaltung'); audit(req.user, 'Zugang: Fernbedienung', `${door.name}: ${action}`); res.json({ ok: true }); }
    catch (e) { log('fehler', who, door.name, e.message); bad(res, `${door.name} reagiert nicht: ${e.message}`, 502); }
  });
  /* Notfall: Zugang über die App für alle sperren bzw. freigeben – auch mit „Zugang bedienen“ (ändert sonst nichts an der Einrichtung) */
  admin.put('/block-all', need('zugang', 'zugang_bedienen'), (req, res) => {
    const on = Boolean((req.body || {}).on);
    let raw = {}; try { raw = JSON.parse(getSetting('ext_zugang_cfg', '{}')) || {}; } catch (e) { raw = {}; }
    if (Boolean(raw.blockAll) !== on) {
      save({ ...raw, blockAll: on });
      log('sperre', ctx.userName(req), null, on ? 'Zugang für alle gesperrt' : 'Sperre für alle aufgehoben');
      audit(req.user, on ? 'Zugang: alle gesperrt' : 'Zugang: Sperre aufgehoben', '');
    }
    res.json({ ok: true, blockAll: on });
  });
  /* Freischaltungen: zentral in der Mitglieder-App (src/memberapp.js) – hier nur die Übersicht fürs Modul */
  admin.get('/members', need('zugang'), (req, res) => {
    const c = cfg();
    const rows = access.list(MOD).map(a => {
      const d = db.prepare("SELECT device, last_used, token_hash IS NOT NULL AS paired, invite_expires FROM member_devices WHERE scope = ? AND member_id = ?").get(APP, a.member_id);
      return { member_id: a.member_id, name: a.name, profile: a.profile, valid_until: a.valid_until, blocked: Boolean(a.blocked), away: Boolean(a.away),
        device: d ? (d.paired ? 'gekoppelt' : d.invite_expires >= Date.now() ? 'eingeladen' : 'abgelaufen') : 'ohne Handy', device_label: d ? d.device : null, last_used: d ? d.last_used : null };
    });
    const have = new Set(rows.map(r => r.member_id));
    const members = db.prepare("SELECT id, name, kind FROM members WHERE kind IN ('mitglied','nichtmitglied') AND active = 1 AND deleted = 0 AND pending = 0 ORDER BY name_key(name, kind)").all().filter(m => !have.has(m.id));
    res.json({ rows, members, profiles: c.profiles.map(p => ({ id: p.id, name: p.name, isDefault: p.isDefault })) });
  });
  /* Protokoll (Monatsliste, Excel, Auszug für die nächtliche Datensicherung) */
  const A = { auf: 'Aufgeschlossen', zu: 'Abgeschlossen', oeffnen: 'Geöffnet', abgelehnt: 'Abgelehnt', fehler: 'Fehler', freischaltung: 'Freischaltung', alarm: 'Alarm', sperre: 'Sperre' };
  Monat.einrichten(ctx, admin, {
    perm: need('zugang'), cur: () => localTs().slice(0, 7),
    months: () => db.prepare('SELECT DISTINCT substr(at,1,7) m FROM zugang_log ORDER BY m DESC').all().map(r => r.m),
    rows: m => db.prepare('SELECT * FROM zugang_log WHERE at >= ? AND at < ? ORDER BY at DESC, id DESC').all(m + '-01', Monat.nextMonth(m) + '-01'),
    sheet: m => `Zugang ${m}`, file: m => `zugang-${m}.xlsx`, backup: m => `Zugang-Protokoll_${m}.xlsx`,
    columns: [{ header: 'Zeitpunkt', key: 'at', width: 18 }, { header: 'Aktion', key: 'action', width: 16 }, { header: 'Tür', key: 'door', width: 22 }, { header: 'Wer', key: 'who', width: 24 }, { header: 'Hinweis', key: 'detail', width: 50 }],
    row: r => ({ ...r, at: r.at.slice(0, 10).split('-').reverse().join('.') + ' ' + r.at.slice(11, 16), action: A[r.action] || r.action }),
  });


  setInterval(() => { if (ctx.isActive()) watch(); }, process.env.CW_TEST_FAST ? 1000 : 30000).unref();
}

module.exports = { activate, profileAllows, profileText, nextAllowed };

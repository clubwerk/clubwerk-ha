'use strict';
/* =====================================================================================================
   Massenversand im Hintergrund – ein Baustein für alle Stellen, die viele E-Mails auf einmal schicken
   (Einladungen zu Terminen, Mahnungen, Rechnungen, SEPA-Vorabinformation, Nachrichten an eine Mannschaft …).
   - Die Anfrage legt einen Auftrag an und antwortet sofort mit seiner Nummer. Ein Arbeiter im Server schickt eine Mail nach der anderen
     über EINE Verbindung zum Postfach (mail.bulk: Pool, Stundengrenze, 4xx = wartet und wird nachgeholt) und zählt mit.
     Die Verwaltung zeigt den Stand im selben Fenster (GK.versand) – schließen geht, der Versand läuft weiter.
   - Je Schlüssel (z. B. „arbeitseinsatz.termin:42“) läuft höchstens ein Auftrag: ein zweiter Start bekommt den laufenden zurück.
   - Je Empfänger eine Zeile: offen → senden → ok | wartet | fehler | skip. Gespeichert werden nur die Mitglieds-ID und kleine Angaben des Moduls
     (z. B. Termin, gewählter Text der Einladung für alle), nie Adressen, persönliche Links, Codes oder Schlüssel – die Mail baut das Modul erst beim Senden (art.item).
     Fertige Aufträge werden nach 60 Tagen gelöscht.
   - Neustart: angefangene Aufträge laufen weiter. Wer beim Neustart gerade „senden“ war, bekommt keine zweite Mail, sondern steht als
     Fehler mit Grund im Ergebnis (art.unklar kann prüfen, ob die Mail doch raus ist). Eine unterbrochene Vorbereitung (art.start) läuft
     noch einmal – sie muss deshalb wiederholbar sein (wer schon bedient ist, wird übersprungen).
   Module: ctx.versand.art(name, { start?, item, unklar?, done? }) · ctx.versand.start({ art, key, title, params, items, by, perm }) ·
           ctx.versand.status(id) · ctx.versand.running(key) · ctx.versand.routen(admin, P) (GET …/versand?ids=1,2)
   ===================================================================================================== */
const { db, lastFirst, nameKey } = require('./db');
const { nowTs } = require('./util');
const mail = require('./mail');

db.exec(`
CREATE TABLE IF NOT EXISTS versand_job (
  id INTEGER PRIMARY KEY AUTOINCREMENT, art TEXT NOT NULL, key TEXT NOT NULL, title TEXT NOT NULL DEFAULT '',
  params TEXT NOT NULL DEFAULT '{}',     -- Angaben des Moduls (ohne Adressen, Links, Codes)
  info TEXT NOT NULL DEFAULT '{}',       -- Ergebnis der Vorbereitung, z. B. { push: 45 }
  state TEXT NOT NULL DEFAULT 'laeuft',  -- start (Vorbereitung) | laeuft | fertig | abgebrochen
  note TEXT, by_id INTEGER, by_name TEXT, by_user TEXT, created_at TEXT NOT NULL, finished_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_versand_key ON versand_job(key, state);
CREATE TABLE IF NOT EXISTS versand_item (
  id INTEGER PRIMARY KEY AUTOINCREMENT, job_id INTEGER NOT NULL REFERENCES versand_job(id) ON DELETE CASCADE,
  member_id INTEGER REFERENCES members(id), ref TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'offen', error TEXT, at TEXT
);
CREATE INDEX IF NOT EXISTS ix_versand_item ON versand_item(job_id, status);
`);

const J = (v, d) => { try { const x = JSON.parse(v); return x == null ? d : x; } catch (e) { return d; } };
const short = e => String((e && e.message) || e || 'unbekannter Fehler').replace(/\s+/g, ' ').trim().slice(0, 300);
const UNKLAR = 'Der Server wurde während dieser E-Mail neu gestartet – ob sie ankam, ist unklar. Clubwerk schickt sie nicht noch einmal.';
const ARTEN = new Map();
const pause = () => (process.env.CW_MAIL_DELAY != null ? Number(process.env.CW_MAIL_DELAY) : 100);
/* Verbindungsfehler (Postfach nicht erreichbar, Anmeldung abgelehnt): nach drei hintereinander nicht jeden Einzelnen durchprobieren */
const connErr = e => Boolean(e && (e.code === 'EAUTH' || (!e.responseCode && /^E(CONN|SOCKET|TIMEDOUT|DNS|CONNECTION)/.test(String(e.code || '')))));   // EAUTH trägt den Code des Servers (535)

/** Art eines Massenversands anmelden (beim Start des Moduls) – erst danach laufen ihre Aufträge (auch angefangene nach einem Neustart)
 *  def = { start: async (job, add) => info, item: async (it, job, send) => send(mail) | { skip: Grund }, unklar: async (it, job) => true, done: (job, st) => {} }
 *  it = { id, member_id, ref }; job = { id, key, title, params, info, by }; send = Versandweg (mail.bulk().send) */
function art(name, def) {
  if (!def || typeof def.item !== 'function') throw new Error('versand.art: item fehlt');
  ARTEN.set(name, def);
  setTimeout(() => loop(), Number(process.env.CW_VERSAND_RESUME_MS) || 3000).unref();
}
const jobOf = r => ({ id: r.id, art: r.art, key: r.key, title: r.title, params: J(r.params, {}), info: J(r.info, {}), by: r.by_id != null || r.by_user ? { id: r.by_id, name: r.by_name, username: r.by_user } : null });
const runningRow = key => db.prepare("SELECT * FROM versand_job WHERE key = ? AND state IN ('start','laeuft') ORDER BY id LIMIT 1").get(String(key));
/** laufender Auftrag dieses Schlüssels → Nummer oder null */
const running = key => { const r = runningRow(key); return r ? r.id : null; };
/** letzter Auftrag dieses Schlüssels (laufend oder fertig) → Nummer oder null */
const last = key => { const r = db.prepare('SELECT id FROM versand_job WHERE key = ? ORDER BY id DESC LIMIT 1').get(String(key)); return r ? r.id : null; };

/** Auftrag anlegen → { id, running: true } wenn für key schon einer läuft (dann nichts Neues), sonst { id }.
 *  items: [{ member_id, ref }] – oder leer, wenn art.start die Empfänger erst ermittelt. by = req.user */
function start({ art: a, key, title = '', params = {}, items = [], by = null }) {
  const def = ARTEN.get(a); if (!def) throw new Error(`Unbekannte Versandart ${a}`);
  const r = db.transaction(() => {
    const cur = runningRow(key); if (cur) return { id: cur.id, running: true };
    const id = Number(db.prepare('INSERT INTO versand_job(art, key, title, params, state, by_id, by_name, by_user, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(a, String(key), String(title).slice(0, 200), JSON.stringify(params || {}), def.start ? 'start' : 'laeuft', by && by.id != null ? by.id : null, by ? String(by.name || by.username || '').slice(0, 120) || null : null, by && by.username ? String(by.username).slice(0, 120) : null, nowTs()).lastInsertRowid);
    add(id, items);
    return { id };
  })();
  if (!r.running) setImmediate(() => loop());
  return r;
}
function add(jobId, items) {
  const ins = db.prepare('INSERT INTO versand_item(job_id, member_id, ref) VALUES (?,?,?)');
  for (const it of items || []) ins.run(jobId, it.member_id != null ? Number(it.member_id) : null, JSON.stringify(it.ref || {}));
}

/** Stand eines Auftrags für die Verwaltung → { id, title, state, total, open, ok, waiting, failed: [{ name, reason }], skipped: […], info, note, by, at, fin } */
function status(id) {
  const j = db.prepare('SELECT * FROM versand_job WHERE id = ?').get(Number(id)); if (!j) return null;
  const rows = db.prepare('SELECT i.status, i.error, m.name, m.kind FROM versand_item i LEFT JOIN members m ON m.id = i.member_id WHERE i.job_id = ?').all(j.id);
  const n = s => rows.filter(r => r.status === s).length;
  const list = s => rows.filter(r => r.status === s).map(r => ({ key: nameKey(r.name || '', r.kind || 'mitglied'), name: r.name ? lastFirst(r.name, r.kind || 'mitglied') : 'Gelöschtes Mitglied', reason: r.error || '' }))
    .sort((a, b) => a.key.localeCompare(b.key, 'de')).map(({ key, ...x }) => x);
  return { id: j.id, art: j.art, title: j.title, state: j.state, total: rows.length, open: n('offen') + n('senden'), ok: n('ok'), waiting: n('wartet'),
    failed: list('fehler'), skipped: list('skip'), info: J(j.info, {}), note: j.note || null, by: j.by_name || null, at: j.created_at, fin: j.finished_at || null };
}

/* ---------- Arbeiter: ein Auftrag nach dem anderen, eine Mail nach der anderen ---------- */
let busy = false;
async function loop() {
  if (busy) return; busy = true;
  try {
    for (;;) {
      const j = db.prepare("SELECT * FROM versand_job WHERE state IN ('start','laeuft') ORDER BY id").all().find(x => ARTEN.has(x.art));
      if (!j) break;
      await runJob(j);
    }
  } catch (e) { console.error('Versand:', e.message); }
  finally { busy = false; }
}
const setItem = db.prepare('UPDATE versand_item SET status = ?, error = ?, at = ? WHERE id = ?');
async function runJob(row) {
  const def = ARTEN.get(row.art), job = jobOf(row);
  // nach einem Neustart: wer gerade „senden“ war, bekommt nichts Zweites
  for (const it of db.prepare("SELECT * FROM versand_item WHERE job_id = ? AND status = 'senden'").all(job.id)) {
    let sent = false; try { sent = def.unklar ? Boolean(await def.unklar({ id: it.id, member_id: it.member_id, ref: J(it.ref, {}) }, job)) : false; } catch (e) { sent = false; }
    setItem.run(sent ? 'ok' : 'fehler', sent ? null : UNKLAR, nowTs(), it.id);
  }
  try {
    if (row.state === 'start') {
      const got = [];
      job.info = (await def.start(job, items => { got.push(...(items || [])); })) || {};
      db.transaction(() => { add(job.id, got); db.prepare("UPDATE versand_job SET state = 'laeuft', info = ? WHERE id = ?").run(JSON.stringify(job.info), job.id); })();   // Empfänger und Zustand zusammen: ein Neustart wiederholt die Vorbereitung ganz oder gar nicht
    }
    const bulk = mail.bulk(), next = db.prepare("SELECT * FROM versand_item WHERE job_id = ? AND status = 'offen' ORDER BY id LIMIT 1");
    let down = 0;
    try {
      for (let it; (it = next.get(job.id));) {
        setItem.run('senden', null, nowTs(), it.id);
        let st = 'ok', why = null;
        try {
          const r = await def.item({ id: it.id, member_id: it.member_id, ref: J(it.ref, {}) }, job, bulk.send);
          if (r && r.skip) { st = 'skip'; why = String(r.skip).slice(0, 300); }
          else if (r && r.queued) { st = 'wartet'; why = 'wartet auf den Versand (Stundengrenze des Postfachs, vorübergehender Fehler oder gesperrter Tresor) – geht von selbst raus'; }
          down = 0;
        } catch (e) { st = 'fehler'; why = short(e); down = connErr(e) ? down + 1 : 0; }
        setItem.run(st, why, nowTs(), it.id);
        if (down >= 3) {   // Postfach nicht erreichbar: die übrigen nicht einzeln je 20 Sekunden versuchen
          db.prepare("UPDATE versand_item SET status = 'fehler', error = ?, at = ? WHERE job_id = ? AND status = 'offen'").run(`Nicht gesendet – das Postfach war nicht erreichbar (${why})`.slice(0, 300), nowTs(), job.id);
          break;
        }
        if (pause()) await new Promise(ok => setTimeout(ok, pause()));
      }
    } finally { bulk.close(); }
    db.prepare("UPDATE versand_job SET state = 'fertig', finished_at = ? WHERE id = ?").run(nowTs(), job.id);
  } catch (e) {
    // Vorbereitung oder Arbeiter gescheitert: nichts still verlieren – der Auftrag steht als abgebrochen mit Grund da
    console.error('Versand', job.id, e.message);
    db.prepare("UPDATE versand_item SET status = 'fehler', error = ?, at = ? WHERE job_id = ? AND status IN ('offen','senden')").run(`Nicht gesendet: ${short(e)}`.slice(0, 300), nowTs(), job.id);
    db.prepare("UPDATE versand_job SET state = 'abgebrochen', note = ?, finished_at = ? WHERE id = ?").run(short(e), nowTs(), job.id);
  }
  if (def.done) { try { await def.done(job, status(job.id)); } catch (e) { console.error('Versand: Abschluss', job.id, e.message); } }
}
// Sicherheitsnetz: Aufträge, deren Art sich erst später angemeldet hat oder deren Arbeiter ausgestiegen ist
setInterval(() => { loop(); }, 30000).unref();
// fertige Aufträge nach 60 Tagen löschen (nur Zahlen und Mitglieds-IDs; der Verlauf der Mails steht unter Nachrichten › Gesendet)
function purge() { try { db.prepare("DELETE FROM versand_item WHERE job_id IN (SELECT id FROM versand_job WHERE state IN ('fertig','abgebrochen') AND finished_at < datetime('now','localtime','-60 days'))").run(); db.prepare("DELETE FROM versand_job WHERE state IN ('fertig','abgebrochen') AND finished_at < datetime('now','localtime','-60 days')").run(); } catch (e) { console.error('Versand: Aufräumen', e.message); } }
purge(); setInterval(purge, 24 * 3600 * 1000).unref();

/** Stand für die Verwaltung eines Moduls: GET <modul>/versand?ids=1,2 – nur Aufträge der eigenen Arten (Präfix „<modul>.“) */
function routen(admin, P, prefix) {
  admin.get('/versand', P, (req, res) => {
    const ids = String(req.query.ids || '').split(',').map(Number).filter(n => Number.isInteger(n) && n > 0).slice(0, 60);
    res.set('Cache-Control', 'no-store').json(ids.map(status).filter(x => x && x.art.startsWith(prefix + '.')));
  });
}
/** für ctx: Arten bekommen das Präfix des Moduls (arbeitseinsatz.termin) */
const fuerModul = id => ({
  art: (name, def) => art(`${id}.${name}`, def),
  start: o => start({ ...o, art: `${id}.${o.art}`, key: `${id}.${o.key}` }),
  running: key => running(`${id}.${key}`), last: key => last(`${id}.${key}`),
  status: x => { const s = status(x); return s && s.art.startsWith(id + '.') ? s : null; },
  routen: (admin, P) => routen(admin, P, id),
});

module.exports = { art, start, status, running, last, routen, fuerModul, loop, UNKLAR };

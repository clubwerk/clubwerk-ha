'use strict';
/**
 * Gemeinsame kleine Helfer für Kern und Erweiterungen (Datum, Zeit, Geld, HTML).
 * Erweiterungen bekommen sie als `ctx.util`; die mitgelieferten Module binden sie direkt ein (require('../../src/util')).
 *
 * Datums-/Zeitkonvention (siehe ERWEITERUNGEN.md → „Datums-/Zeitformate“):
 *  - Fachliche Zeitpunkte und Tage stehen in der Datenbank in lokaler Zeit ohne Zonenangabe: 'JJJJ-MM-TT' bzw. 'JJJJ-MM-TT HH:MM:SS'
 *    (wie SQLites datetime('now','localtime')). today()/nowTs() liefern genau dieses Format.
 *  - Millisekunden seit 1970 (Date.now()) nur für Zeitgeber und Sperren (z. B. irr_steps, locked_until bei Geräten).
 */
const pad = (n, len = 2) => String(n).padStart(len, '0');
/** heutiges Datum in lokaler Zeit: 'JJJJ-MM-TT' */
/** aktuelle Zeit als Date – die Stelle für neuen Code, nie `new Date()` direkt (im Testbetrieb stellt src/testuhr.js diese Uhr) */
const jetzt = () => new Date();
const today = () => { const d = jetzt(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
/** Zeitstempel in lokaler Zeit: 'JJJJ-MM-TT HH:MM:SS' (optional für ein bestimmtes Date-Objekt) */
const nowTs = (d = jetzt()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
/** Zeitstempel für Dateinamen: 'JJJJ-MM-TT_HHMMSS' (lokale Zeit) */
const fileStamp = (d = jetzt()) => nowTs(d).replace(' ', '_').replace(/:/g, '');
/** gültiges Datum 'JJJJ-MM-TT' (Form und Kalender, z. B. kein 2024-13-45)? */
const isDate = s => { if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false; const t = Date.parse(s + 'T00:00:00Z'); return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s; };   // 30.02. gibt es nicht (Date.parse rollt es still auf den 02.03.)
/** Tage zu einem Datum 'JJJJ-MM-TT' addieren (negativ = zurück) – kalenderrein, ohne Zeitzonen-/Sommerzeiteffekte */
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** Monate zu einem Datum 'JJJJ-MM-TT' addieren (negativ = zurück); fehlt der Tag im Zielmonat, gilt dessen letzter Tag */
const addMonths = (s, n) => { const [y, m, d] = s.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1 + n, 1)); const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate(); t.setUTCDate(Math.min(d, last)); return t.toISOString().slice(0, 10); };
/** 'JJJJ-MM-TT…' → 'TT.MM.JJJJ'; leer → ''; alles andere unverändert als Text */
const deD = s => (s == null || s === '' ? '' : /^\d{4}-\d{2}-\d{2}/.test(String(s)) ? `${String(s).slice(8, 10)}.${String(s).slice(5, 7)}.${String(s).slice(0, 4)}` : String(s));
/** Cent → '1.234,56 €' (deutsches Währungsformat) */
const euro = c => ((c || 0) / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
/** HTML-Sonderzeichen entschärfen (null/undefined → '') */
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

/** ZIP vor dem Entpacken prüfen (gegen „ZIP-Bomben“ und Pfad-Tricks): angegebene Gesamtgröße und erster unsicherer Pfad */
const zipSize = files => files.reduce((a, f) => a + ((f._data && f._data.uncompressedSize) || 0), 0);
const zipUnsafe = zip => Object.values(zip.files).find(f => f.unsafeOriginalName && f.unsafeOriginalName !== f.name);
/** Entpacken mit Obergrenze: Die Größenangaben im ZIP (zipSize) kann der Ersteller fälschen – deshalb beim Entpacken mitzählen und
 *  abbrechen, sobald das gemeinsame Kontingent aller Dateien (max Bytes) überschritten ist. read(f, 'string'|'nodebuffer') */
function zipBudget(max, msg = 'Das ZIP-Archiv ist zu groß.') {
  let left = max;
  return {
    read: (f, as = 'nodebuffer') => new Promise((resolve, reject) => {
      const parts = []; let done = false;
      const h = f.internalStream('uint8array');
      const stop = e => { if (!done) { done = true; try { h.pause(); } catch (x) { /* Datenstrom schon zu */ } reject(e); } };
      h.on('data', d => { if (done) return; left -= d.length; if (left < 0) return stop(Object.assign(new Error(msg), { tooBig: true })); parts.push(Buffer.from(d.buffer, d.byteOffset, d.length)); })
        .on('error', stop)
        .on('end', () => { if (done) return; done = true; const b = Buffer.concat(parts); resolve(as === 'string' ? b.toString('utf8') : b); })
        .resume();
    }),
  };
}
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Dateiformat am Inhalt erkennen (nicht an Endung oder Angabe des Browsers): 'png' | 'jpg' | 'webp' | 'gif' | 'pdf' | 'heic' | null */
function imageType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return null;
  const s = (a, b) => buf.subarray(a, b).toString('latin1');
  if (buf.subarray(0, 8).equals(PNG_SIG)) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (s(0, 4) === 'RIFF' && s(8, 12) === 'WEBP') return 'webp';
  if (s(0, 4) === 'GIF8') return 'gif';
  if (s(0, 5) === '%PDF-') return 'pdf';
  if (s(4, 8) === 'ftyp' && /^(heic|heix|hevc|heim|heis|mif1|msf1)$/.test(s(8, 12))) return 'heic';
  return null;
}
/** SQL-Bezeichner (Tabelle, Spalte) in Anführungszeichen */
const qid = n => `"${String(n).replace(/"/g, '""')}"`;
/** Farbe mischen: to = 'white' | 'black' | '#rrggbb', t = Anteil (0 = Farbe, 1 = Ziel) */
function mixColor(hex, to, t) {
  const a = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const b = to === 'white' ? [255, 255, 255] : to === 'black' ? [0, 0, 0] : [1, 3, 5].map(i => parseInt(to.slice(i, i + 2), 16));
  return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('');
}
/** Hochgeladene Excel-Datei (.xlsx) laden – mit Obergrenze für die entpackte Größe: ExcelJS hält die ganze Mappe im Speicher (etwa das Zehnfache
 *  der XML-Daten), eine kleine, stark gepackte Datei könnte Clubwerk sonst den Speicher nehmen. Mitgezählt wird beim Entpacken (zipBudget). */
const EXCEL_MAX = 30 * 1024 * 1024;
async function excelLaden(buf, fehler = 'Die Excel-Datei lässt sich nicht lesen.') {
  const wb = new (require('exceljs').Workbook)();
  try {
    const zip = await require('jszip').loadAsync(buf), budget = zipBudget(EXCEL_MAX, 'Die Excel-Datei ist zu groß.');
    if (zipSize(Object.values(zip.files)) > EXCEL_MAX) throw Object.assign(new Error('Die Excel-Datei ist zu groß.'), { tooBig: true });
    for (const f of Object.values(zip.files)) if (!f.dir) await budget.read(f);
    await wb.xlsx.load(buf);
  } catch (e) { throw new Error(e.tooBig ? e.message : fehler); }
  return wb;
}
/** Excel-Datei (.xlsx) lesen und die Überschriftenzeile suchen: in jedem Blatt die ersten `rows` Zeilen, je Schlüssel aus `want`
 *  ({ schlüssel: [normierte Überschriften] }) die erste passende Spalte. Gefunden, sobald ok(spalten) stimmt → { ws, cols, head } oder null.
 *  Wirft verständliche Fehler, wenn die Datei kein .xlsx ist (Text notXlsx) oder sich nicht lesen lässt. */
async function readSheet(buf, { want, norm, rows, ok, notXlsx }) {
  if (!buf || buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) throw new Error(notXlsx);
  const wb = await excelLaden(buf);
  for (const ws of wb.worksheets) {
    for (let r = 1; r <= Math.min(ws.rowCount, rows); r++) {
      const cols = {};
      ws.getRow(r).eachCell((cell, col) => { const h = norm(cell.text); for (const [k, list] of Object.entries(want)) if (!cols[k] && list.includes(h)) cols[k] = col; });
      if (ok(cols)) return { ws, cols, head: r };
    }
  }
  return null;
}
/** Satzende anhängen, außer der Text endet schon auf „.“ (z. B. Vereinsname „… e. V.“) – nie „..“ */
const endDot = s => { const t = String(s == null ? '' : s).replace(/\s+$/, ''); return /[.!?]$/.test(t) ? t : t + '.'; };
/** Unterschrift aus dem Unterschriftsfeld prüfen: PNG als Data-URL. Die Maße im Bildkopf werden begrenzt (höchstens 1200 × 1200) – ein winzig gepacktes PNG
 *  mit riesigen Maßen ließe sonst beim PDF-Bau Gigabytes an Speicher reservieren und den Server blockieren. */
const sigOk = s => {
  if (typeof s !== 'string' || s.length >= 280000 || !/^data:image\/png;base64,[A-Za-z0-9+/=]{400,}$/.test(s)) return false;
  return pngHeil(Buffer.from(s.slice(22), 'base64'), 1200);
};
/** PNG ganz prüfen, so wie es der PDF-Bau liest (pdfkit → png-js): Blöcke mit Prüfsumme, Bildkopf (Bittiefe nach PNG-Norm, verschachtelt nur ab 8 Bit,
 *  höchstens max × max), Bilddaten vollständig entpackbar (mit Größengrenze) und genau so lang wie der Kopf verspricht, jede Zeile mit
 *  gültigem Filter. png-js entpackt asynchron und wirft Fehler im Rückruf – kein try/catch fängt sie, Clubwerk beendet sich
 *  (uncaughtException). Deshalb darf nur ein Bild in einen PDF-Bau, das hier ohne Fehler durchläuft. */
/** Maße eines JPEG aus dem ersten SOF-Block (Blöcke der Reihe nach wie ein Decoder) → { w, h } oder null (abgeschnitten, kein SOF).
 *  Für Bilder, die andere Geräte anzeigen: ein kleines JPEG mit riesigen Maßen im Kopf ließe dort Gigabytes reservieren. */
function jpegMasse(b) {
  try {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
      if (m === 0xd8 || m === 0x01 || m === 0xff || (m >= 0xd0 && m <= 0xd7)) { i += m === 0xff ? 1 : 2; continue; }
      i += 2 + b.readUInt16BE(i + 2);
    }
  } catch (e) { return null; }   // abgeschnittene Datei: keine Maße
  return null;
}
const PNG_KOPF = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/* erlaubte Bittiefen je Farbtyp (PNG-Norm): Grau 1–16, RGB 8/16, Palette 1–8, Grau+Alpha 8/16, RGBA 8/16 */
const PNG_TIEFE = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
/* Adam7: Startspalte, Startzeile, Abstand x, Abstand y je Durchgang */
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
function pngHeil(buf, max = 1200) {
  try {
    if (!Buffer.isBuffer(buf) || buf.length < 45 || !buf.subarray(0, 8).equals(PNG_KOPF)) return false;
    const zlib = require('zlib'), idat = [];
    let p = 8, w = 0, h = 0, ch = 0, bd = 0, il = 0, plte = false, ende = false;
    while (p + 12 <= buf.length) {
      const len = buf.readUInt32BE(p), typ = buf.toString('latin1', p + 4, p + 8);
      if (len > buf.length - p - 12) return false;
      if (typeof zlib.crc32 === 'function' && (zlib.crc32(buf.subarray(p + 4, p + 8 + len)) >>> 0) !== buf.readUInt32BE(p + 8 + len)) return false;   // crc32 erst ab Node 22.2 – das Entpacken unten prüft trotzdem
      const d = buf.subarray(p + 8, p + 8 + len);
      if (p === 8) {
        if (typ !== 'IHDR' || len !== 13) return false;
        w = d.readUInt32BE(0); h = d.readUInt32BE(4); bd = d[8]; il = d[12]; ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[d[9]] || 0;
        if (!(w > 0 && h > 0 && w <= max && h <= max) || !ch || !PNG_TIEFE[d[9]].includes(bd) || d[10] !== 0 || d[11] !== 0 || il > 1) return false;
        if (il && bd < 8) return false;   // verschachtelt mit weniger als 8 Bit: png-js rechnet dann mit Bruchteilen von Bytes
        if (d[9] === 3) plte = null;   // Palettenbild: braucht PLTE vor den Bilddaten
      } else if (typ === 'PLTE') plte = true;
      else if (typ === 'tRNS' && bd !== 8) return false;   // Transparenz liest png-js nur bei 8 Bit richtig (sonst Pixelmüll bzw. falsche Maske im PDF)
      else if (typ === 'IDAT') { if (plte === null) return false; idat.push(d); }
      else if (typ === 'IEND') { ende = true; break; }
      p += 12 + len;
    }
    if (!ende || !idat.length) return false;
    // Zeilen (je Durchgang bei Adam7): 1 Filterbyte + Bytes der Pixel, aufgerundet
    const zeilen = [];
    for (const [x0, y0, dx, dy] of il ? ADAM7 : [[0, 0, 1, 1]]) {
      const pw = Math.ceil((w - x0) / dx), ph = Math.ceil((h - y0) / dy);
      if (pw > 0 && ph > 0) for (let y = 0; y < ph; y++) zeilen.push(1 + Math.ceil(pw * ch * bd / 8));
    }
    const soll = zeilen.reduce((a, b) => a + b, 0), roh = zlib.inflateSync(Buffer.concat(idat), { maxOutputLength: soll + 1 });
    if (roh.length !== soll) return false;
    for (let i = 0, q = 0; i < zeilen.length; q += zeilen[i++]) if (roh[q] > 4) return false;
    return true;
  } catch (e) { return false; }   // kaputte oder zu große Bilddaten
}
/** Fehlende Spalten einer Tabelle nachrüsten: addColumns(db, 'tabelle', { spalte: 'TEXT NOT NULL DEFAULT …' }) → Namen der neu angelegten Spalten
 *  (Module: ctx.addColumns(tabelle, spalten); der Rückgabewert erlaubt einmalige Umzüge, z. B. `if (addColumns(…).includes('x')) db.exec('UPDATE …')`) */
function addColumns(db, table, cols) {
  const have = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name));
  const added = [];
  for (const [c, def] of Object.entries(cols)) if (!have.has(c)) { db.exec(`ALTER TABLE ${table} ADD COLUMN ${c} ${def}`); added.push(c); }
  return added;
}
/** nächster Monat zu 'JJJJ-MM' */
const nextMonth = m => { const [y, mo] = m.split('-').map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${pad(mo + 1)}`; };
/** Cent → '1.234,56 €' als schlichter Text (gewöhnliches Leerzeichen vor dem €, für PDF und Excel-Zellen; euro() oben ist die Währungsschreibweise) */
const euroText = c => (Math.round(c || 0) / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
module.exports = { imageType, excelLaden, readSheet, qid, mixColor, sigOk, pngHeil, jpegMasse, endDot, pad, jetzt, today, nowTs, fileStamp, isDate, addDays, addMonths, deD, euro, esc, zipSize, zipUnsafe, zipBudget, addColumns, nextMonth, euroText };

// @ts-check
'use strict';
/* 6-stellige Codes, mit denen am Tablet etwas zur Unterschrift geöffnet wird (Schlüsselübergabe, Beitrittserklärung).
   Gespeichert sind sie gesalzen (scrypt, auth.hashSecret) – das bleibt so. Zwei Bausteine dazu:
   - vorfilter(): Codes, die seit dem Start vergeben wurden, merkt sich der Server nur im Speicher als HMAC mit einem
     Zufallsschlüssel (nichts davon in Datenbank oder Sicherung). Ein falscher Code kostet so kein scrypt, ein richtiger genau eines.
     Nur Codes von vor einem Neustart (höchstens 3 Std. gültig) werden wie bisher der Reihe nach geprüft.
     Dazu eine kurze Sperre je Vorgang: Ein falscher Code gehört zu keinem bestimmten Vorgang, er zählt deshalb bei allen wartenden.
     Nach 10 falschen Codes nimmt ein Vorgang 5 Minuten lang keinen Code an – immer gleich lang, damit ihn niemand dauerhaft lahmlegt;
     ein neuer Code aus der Verwaltung (merke) gilt sofort, und wer den Vorgang an seinem Tablet schon geöffnet hat, kann dort zu Ende unterschreiben. Von außen sind „falsch“ und „richtig, aber gesperrt“ nicht zu unterscheiden:
     gleiche Antwort, und beides zählt als Fehlversuch des Tablets (sonst verriete die ausbleibende Sperre des Tablets einen Treffer).
   - bremse(): Sperre je Tablet (Adresse) mit wachsender Dauer. Über alle Tablets zusammen nur eine Sicherheitswarnung, keine Sperre –
     sonst legte ein einziges Gerät mit wechselnden Adressen die Code-Eingabe aller Tablets immer länger lahm. */
const crypto = require('crypto');
const security = require('./security');
const GUELTIG_MS = 3 * 3600000;

/** gesperrt(anzahl): Vorgänge, die gerade neu gesperrt wurden (fürs Protokoll, ohne Code)
 *  @param {{ gesperrt?: (anzahl: number) => void }} [o] */
function vorfilter({ gesperrt } = {}) {
  const key = crypto.randomBytes(32), tag = c => crypto.createHmac('sha256', key).update(String(c)).digest('base64');
  const tags = new Map(), ids = new Map();   // Tag → id, id → { tag, bis }
  const offen = new Map();   // id → { wer, bis }: am Tablet „wer“ mit dem richtigen Code geöffnet
  const zu = (id, wer) => je.blocked(id) && !(wer && offen.has(id) && offen.get(id).wer === wer && offen.get(id).bis > Date.now());
  const je = security.limiter({ per: 10, baseMs: 5 * 60000, maxMs: 5 * 60000 });
  async function suche(code, { einer, alle, pruefe }, wer) {
    const id = tags.get(tag(code));
    if (id !== undefined) { const r = einer(id); return r && !zu(id, wer) && await pruefe(r) ? r : null; }
    for (const r of alle()) if (!ids.has(r.id) && !zu(r.id, wer) && await pruefe(r)) return r;
    return null;
  }
  return {
    merke(id, code) {
      const now = Date.now();
      for (const [i, m] of ids) if (m.bis < now) { ids.delete(i); offen.delete(i); if (tags.get(m.tag) === i) tags.delete(m.tag); }
      const alt = ids.get(id); if (alt && tags.get(alt.tag) === id) tags.delete(alt.tag);
      const t = tag(code); tags.set(t, id); ids.set(id, { tag: t, bis: now + GUELTIG_MS });
      offen.delete(id); je.ok(id);   // neuer Code: Sperre aufgehoben, Zähler von vorn
    },
    /** wer: Tablet (Adresse), das den Vorgang öffnet; einer(id) → wartende Zeile oder nichts; alle() → wartende Zeilen; pruefe(zeile) → Promise des scrypt-Vergleichs (auth.verifySecret ist asynchron) */
    async finde(code, zugriff, wer) {
      const r = await suche(code, zugriff, wer);
      if (r) { if (!je.blocked(r.id)) je.ok(r.id); if (wer) offen.set(r.id, { wer, bis: Date.now() + GUELTIG_MS }); return r; }
      const neu = zugriff.alle().filter(x => !je.blocked(x.id) && je.fail(x.id).locked).length;
      if (neu && gesperrt) gesperrt(neu);
      return null;
    },
    /** Minuten, bis alle wartenden Vorgänge wieder Codes annehmen (0 = keiner gesperrt) */
    wartet: ({ alle }) => alle().reduce((m, r) => Math.max(m, je.blocked(r.id)), 0),
  };
}

/** alarmTablet(): ein Tablet ist gesperrt worden; alarmAlle(): über alle Tablets mehr als 30 falsche Codes in 15 Minuten */
function bremse({ alarmTablet, alarmAlle }) {
  const je = security.limiter({ per: 8, baseMs: 15 * 60000 }), alle = security.budget({ max: 30, windowMs: 15 * 60000 });
  let gemeldet = 0;
  return {
    wartet: ip => je.blocked(ip),
    falsch(ip) {
      if (je.fail(ip).locked && alarmTablet) alarmTablet();
      if (!alle.take('*') && Date.now() - gemeldet > 15 * 60000) { gemeldet = Date.now(); alarmAlle(); }
    },
    richtig: ip => je.ok(ip),
  };
}

/** Antwort auf einen Code, der nichts öffnet → { status, text } (minuten = vorfilter.wartet) */
const ABGELEHNT = minuten => (minuten
  ? { status: 429, text: `Der Code stimmt nicht oder ist nach mehreren falschen Eingaben kurz gesperrt – bitte ${minuten} Min. warten oder in der Verwaltung einen neuen Code erzeugen.` }
  : { status: 404, text: 'Der Code stimmt nicht oder ist abgelaufen.' });

module.exports = { vorfilter, bremse, ABGELEHNT };

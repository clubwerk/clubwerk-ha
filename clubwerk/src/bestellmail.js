'use strict';
/* Bestellung an den Lieferanten (Lager › Bestellung › „Per E-Mail senden“): eine Beschreibung der Mail für Versand, Vorschau und Muster (src/mailarten.js). */
const { getSetting } = require('./db');

/** b = { to, cc, subject, text } wie im Fenster „Bestellung senden“, user = wer sendet */
const of = (b, user) => ({ mailart: 'kern.bestellung', direct: true, to: String(b.to || '').trim(), cc: String(b.cc || '').trim(), subject: String(b.subject || '').trim().slice(0, 200), text: String(b.text || '').slice(0, 20000),
  log: { art: 'bestellung', by: user || null, name: getSetting('order_supplier', '') } });
/** Vorschau aus dem Fenster – ohne gültige Adresse zeigt sie die gespeicherte des Lieferanten */
function vorschau(p) {
  const ok = v => require('./mail').mailOk(String(v || '').trim());
  const to = ok(p.to) ? p.to : ok(getSetting('order_email', '')) ? getSetting('order_email', '') : 'lieferant@beispiel.de';
  return [of({ ...p, to, cc: ok(p.cc) ? p.cc : '' }, null)];
}
const muster = () => of({ to: 'bestellung@getraenke-beispiel.de', subject: `Bestellung ${getSetting('club_name', 'Verein')}`,
  text: 'Hallo,\n\nwir bestellen zur Lieferung am Donnerstag:\n- 10 × Apfelschorle 0,5 l (Kiste)\n- 6 × Mineralwasser still 0,75 l (Kiste)\n- 4 × Helles 0,5 l (Kiste)\n\nVielen Dank!\n\nViele Grüße\nDer Vorstand' }, null);
module.exports = { of, vorschau, muster };

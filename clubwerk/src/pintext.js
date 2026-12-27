'use strict';
/* Texte nach einer falschen PIN – überall gleich (Tablet, Mitglieder-App, Beregnung, Zeiterfassung). Die Zahl der Restversuche kennt nur, wer die
   Fehlversuche zählt. Aufrufen nur, wenn es die PIN gibt und sie geprüft wurde: Ob jemand eine PIN hat, verrät die Meldung nicht. */
const falsch = rest => (rest === 1 ? 'PIN falsch – noch 1 Versuch.' : `PIN falsch – noch ${rest} Versuche.`);
const gesperrt = min => (min > 90 ? `Zu viele falsche PINs – noch ${Math.ceil(min / 60)} Stunden gesperrt.` : min <= 1 ? 'Zu viele falsche PINs – noch 1 Minute gesperrt.' : `Zu viele falsche PINs – noch ${min} Minuten gesperrt.`);
/** Tablet (Verkauf): mit dem Ausweg, wenn jemand seine PIN vergessen hat */
const gesperrtVorstand = min => (min > 90 ? `Zu viele falsche PINs – noch ${Math.ceil(min / 60)} Stunden gesperrt. Der Vorstand kann die PIN zurücksetzen.` : min <= 1 ? 'Zu viele falsche PINs – noch 1 Minute gesperrt. Der Vorstand kann die PIN zurücksetzen.' : `Zu viele falsche PINs – noch ${min} Minuten gesperrt. Der Vorstand kann die PIN zurücksetzen.`);
module.exports = { falsch, gesperrt, gesperrtVorstand };

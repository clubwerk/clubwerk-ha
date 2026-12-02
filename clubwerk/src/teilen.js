'use strict';
/* Gemeinsame Dateien für die eigenen Ports (Mitglieder-App mit den öffentlichen Seiten /p/…, Beregnungs-Webapp): Stile, Schriften, Symbole,
   theme-init.js, Vereinsfarbe (theme.css) und Sprachdatei (i18n.js) – direkt aus diesem Prozess, nicht per HTTP über den Hauptserver.
   Anlass: Unter Last gab das Relais nach 5 s auf; fehlte theme-init.js, brachen Seiten mit „CW is not defined“ ab (Zug 2026.12.3, Antwortseite englisch).
   teilen(app, { cache }) – cache(req, datei) → Cache-Control (Standard: Schriften/Symbole eine Woche, sonst no-cache mit ETag). */
const path = require('path');
const PUB = path.join(__dirname, '..', 'public');
const DATEIEN = [['/style.css', 'text/css'], ['/kit.css', 'text/css'], ['/icon-192.png', 'image/png'], ['/icon-512.png', 'image/png'], ['/fonts/jakarta-latin.woff2', 'font/woff2'],
  ['/fonts/jakarta-latin-ext.woff2', 'font/woff2'], ['/fonts/barlow-condensed-600.woff2', 'font/woff2'], ['/theme-init.js', 'application/javascript']];
/** @type {(req: any, datei: string) => string} */
const standard = (req, p) => (/\.(woff2|png)$/.test(p) ? 'public, max-age=604800' : 'no-cache');
const farbe = (v) => (typeof v === 'string' && /^[0-9a-f]{6}$/i.test(v) ? '#' + v.toLowerCase() : null);

function teilen(app, { cache = standard } = {}) {
  // wie der Hauptserver mit express.static (ETag, 304 beim Nachfragen) – aber nur genau diese Dateien
  const st = require('express').static(PUB, { index: false, fallthrough: false, setHeaders: (res, file) => res.setHeader('Cache-Control', cache(res.req, file)) });
  for (const [p, t] of DATEIEN) app.get(p, (req, res, next) => { res.type(t); st(req, res, e => { if (e) { console.error(`${p} nicht lesbar (${e.message})`); if (!res.headersSent) res.status(404).end(); } else next(); }); });
  // Vereinsfarbe wie /theme.css am Hauptserver (src/logo.js); ?vorschau=rrggbb[&vorschau2=rrggbb] für den Design-Prüfstand
  app.get('/theme.css', (req, res) => {
    const { getSetting, clubColor } = require('./db'), theme = require('./theme'), pv = farbe(req.query.vorschau);
    res.type('text/css').set('Cache-Control', 'no-cache').send(pv ? theme.themeCss(pv, farbe(req.query.vorschau2) || '') : theme.themeCss(clubColor(), farbe(String(getSetting('club_color2', '')).replace(/^#/, '')) || ''));
  });
  app.get('/i18n.js', (req, res) => require('./i18n').sendPage(req, res));
}
module.exports = { teilen };

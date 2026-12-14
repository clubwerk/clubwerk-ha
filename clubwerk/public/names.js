'use strict';
/* Namenszerlegung im Browser – eine Kopie für Verwaltung (admin.js) und Tablet (tablet.js), gleiches Verhalten wie
   db.splitPersonName/nameKey auf dem Server: „von/van/de …“ gehören zum Nachnamen, sortiert wird nach dem Kern
   (von der Heide → H); „Müller, Karl“ wird erkannt; Mannschaften & Sonderkonten bleiben unverändert.
   Verfügbar als window.CWNames = { NAME_PART, splitName, coreLast, lastFirst, nameKey }. */
(() => {
  const NAME_PART = new Set(['von', 'van', 'vom', 'zu', 'zum', 'zur', 'de', 'der', 'den', 'la', 'le', 'di', 'da', 'ten', 'op', 'del', 'dos']);
  /** „Anna von der Heide“ → { first: 'Anna', last: 'von der Heide' }; „Müller, Karl“ → { first: 'Karl', last: 'Müller' } */
  function splitName(name) {
    const n = String(name || '').trim().replace(/\s+/g, ' ');
    if (n.includes(',')) { const [l, ...f] = n.split(','); return { first: f.join(',').trim(), last: l.trim() }; }
    const w = n.split(' ');
    if (w.length < 2) return { first: '', last: n };
    let i = w.length - 1;
    while (i > 1 && NAME_PART.has(w[i - 1].toLowerCase())) i--;
    return { first: w.slice(0, i).join(' '), last: w.slice(i).join(' ') };
  }
  /** Nachname ohne Partikel (für Sortierung und Anfangsbuchstaben): „von der Heide“ → „Heide“ */
  const coreLast = name => { const l = splitName(name).last; return l.split(' ').filter(x => !NAME_PART.has(x.toLowerCase())).join(' ') || l; };
  /** Personenkonten (wie db.js): Mitglieder und „Kein Mitglied“ (z. B. Trainer) */
  const isPerson = kind => !kind || kind === 'mitglied' || kind === 'nichtmitglied';
  /** Anzeige „Nachname, Vorname“ („von der Heide, Anna“); Mannschaften & Sonderkonten unverändert */
  function lastFirst(name, kind) {
    const n = String(name || '').trim().replace(/\s+/g, ' ');
    if (!isPerson(kind) || n.includes(',')) return n;
    const { first, last } = splitName(n);
    return first ? `${last}, ${first}` : last;
  }
  /** Sortierschlüssel wie db.nameKey auf dem Server (Umlaute, Akzente, Kern des Nachnamens, dann Vorname) */
  const deKey = v => String(v == null ? '' : v).toLocaleLowerCase('de').replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ß/g, 'ss')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  const nameKey = (name, kind) => (!isPerson(kind) ? deKey(name) : deKey(coreLast(name)) + '\u0001' + deKey(splitName(name).first));
  /** Initialen für Avatare und Belegungsblöcke: nur Buchstaben (Unicode, auch Umlaute) – Klammerzusätze wie „(Gast)“, Anführungszeichen,
   *  Zahlen und Satzzeichen zählen nie. Standard: erster + letzter Namensteil („Max Muster“, „Muster, Max“ → „MM“; ein Wort → zwei Buchstaben);
   *  { erste: true }: die ersten zwei Namensteile (Vereinsname „TC Grün-Weiß Musterstadt“ → „TG“). Ohne Buchstaben „?“. */
  function initials(name, opt) {
    const teile = s => s.split(/[\s.]+/).map(x => x.replace(/^[^\p{L}]+/u, '')).filter(Boolean);
    const n = String(name || '').replace(/\([^)]*\)?/g, ' ');
    const L = (x, i) => (Array.from(x)[i] || '');
    let s;
    if (n.includes(',') && !(opt && opt.erste)) {   // „Nachname, Vorname“ in der angezeigten Reihenfolge: „Albers, Bernd Karl“ → AB, „von der Heide, Anna“ → HA
      const [l, ...f] = n.split(','), lw = teile(l).filter(x => !NAME_PART.has(x.toLowerCase())), fw = teile(f.join(' '));
      s = L(lw[0] || teile(l)[0] || '', 0) + L(fw[0] || '', 0);
    } else {
      const w = teile(n.replace(/,/g, ' '));
      s = !w.length ? '' : w.length === 1 ? L(w[0], 0) + L(w[0], 1) : opt && opt.erste ? L(w[0], 0) + L(w[1], 0) : L(w[0], 0) + L(w[w.length - 1], 0);
    }
    return Array.from(s).map(c => Array.from(c.toLocaleUpperCase('de'))[0]).slice(0, 2).join('') || '?';   /* je Buchstabe einer („ß“ → S, nie „SS“) */
  }
  /** Kurzname „Max M.“ (aus „Max Muster“ und „Muster, Max“); ein Zusatz in Klammern bleibt dahinter stehen und wird nie zum Anfangsbuchstaben:
   *  „Lukas Beispiel (Gast)“ → „Lukas B. (Gast)“ (früher „Lukas (.“) */
  function shortName(name) {
    const t = String(name || '').trim(), zus = (t.match(/\s*(\([^)]*\))\s*$/) || [])[1], b = (zus ? t.slice(0, t.lastIndexOf(zus)) : t).trim();
    let k = b;
    if (b.includes(',')) { const [l, f] = b.split(',').map(x => x.trim()); k = f && l ? `${f.split(/\s+/)[0]} ${l[0]}.` : f || l; }
    else { const w = b.split(/\s+/); if (w.length > 1) k = `${w[0]} ${w[w.length - 1][0]}.`; }
    return [k, zus].filter(Boolean).join(' ');
  }
  window.CWNames = { NAME_PART, splitName, coreLast, lastFirst, nameKey, initials, shortName };
})();

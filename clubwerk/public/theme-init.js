/* Vor dem ersten Zeichnen: Darstellung setzen (kein Aufblitzen) und die Sprache laden. Beide Wahlen liegen nur in diesem Browser.
   Darstellung (cw_theme): 'light', 'dark', 'hc' (Hoher Kontrast) oder nichts = wie das Gerät (hell/dunkel, „Mehr Kontrast“ → Hoher Kontrast).
   Ergebnis: <html data-theme="light|dark"> und bei Hohem Kontrast zusätzlich data-contrast="hoch".
   Am Tablet kann der Verein die Darstellung festlegen (nav.js → CWTheme.tablet); eingebettete Seiten übernehmen sie vom Rahmen. */
(function () {
  var root = document.documentElement;
  var mq = function (q) { return !!(window.matchMedia && matchMedia(q).matches); };
  var mine = function () { var t = null; try { t = localStorage.getItem('cw_theme'); } catch (e) { t = null; } return t === 'light' || t === 'dark' || t === 'hc' ? t : 'auto'; };
  var apply = function (t) {
    var dark = t === 'dark' || (t === 'auto' && mq('(prefers-color-scheme: dark)'));
    var hc = t === 'hc' || (t === 'auto' && mq('(prefers-contrast: more)'));
    root.setAttribute('data-theme', dark ? 'dark' : 'light');
    if (hc) root.setAttribute('data-contrast', 'hoch'); else root.removeAttribute('data-contrast');
    try { window.dispatchEvent(new Event('cw-darstellung')); } catch (e) { /* sehr alte Browser: ohne Ereignis */ }   // z. B. Mitglieder-App: Farbe der Statusleiste zum Sonderdesign
  };
  var parentTk = function () { try { return window.top !== window && window.parent.document.documentElement.getAttribute('data-tk-theme'); } catch (e) { return null; } };
  var now = function () { return root.getAttribute('data-tk-theme') || parentTk() || mine(); };
  apply(now());
  // „wie das Gerät“: Wechsel am Gerät (z. B. abends dunkel) sofort übernehmen
  if (window.matchMedia) ['(prefers-color-scheme: dark)', '(prefers-contrast: more)'].forEach(function (q) { var m = matchMedia(q); var f = function () { apply(now()); }; m.addEventListener('change', f); });
  window.CWTheme = {
    choice: mine,
    set: function (t) { try { if (t === 'auto') localStorage.removeItem('cw_theme'); else localStorage.setItem('cw_theme', t); } catch (e) { /* privat */ } apply(now()); },
    tablet: function (t) { if (t && t !== 'auto') root.setAttribute('data-tk-theme', t); else root.removeAttribute('data-tk-theme'); apply(now()); },
  };
  // Sprache: eigene Wahl in diesem Browser, sonst die Vereinssprache (Mitglieder-App: sonst die Sprache des Handys, falls vorhanden)
  var l = null;
  try { l = localStorage.getItem('cw_lang'); } catch (e) { l = null; }
  var me = document.currentScript, base = me && me.src ? me.src.replace(/[^\/]*(\?.*)?$/, '') : '';
  // Verwaltung (admin.html: data-start): Anmeldestand, Module und Vereinsauftritt gleich anfordern – parallel zu den Skripten statt erst nach admin.js
  if (me && me.getAttribute('data-start')) window.CW_START = fetch(base + me.getAttribute('data-start')).then(function (r) { return r.json(); });
  var q = 'l=' + encodeURIComponent(l || 'auto');
  if (!l && root.getAttribute('data-lang-auto') === 'browser') q += '&b=' + encodeURIComponent(((navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || '']).join(',')).slice(0, 200));
  // Ersatz, falls die Sprachdatei nicht lädt (Netz, Server ausgelastet): Platzhalter füllen, Text bleibt Deutsch – Modul-Skripte rufen T() direkt auf und
  // stürzten sonst ab („T is not defined“, Fund Wackler-Jagd 11.11.2026, Mitglieder-App englisch). i18n.js ersetzt ihn durch die echte Übersetzung.
  if (!window.T) window.T = function (t, v) { if (v && Array.isArray(v)) { var o = {}; for (var i = 0; i < v.length; i++) o[i] = v[i]; v = o; } return String(t == null ? '' : t).replace(/\{(\w+)\}/g, function (m, k) { return v && v[k] !== undefined ? v[k] : m; }); };
  document.write('<script src="' + base + 'i18n.js?' + q + '"><\/script>');
})();

/* Kleine Helfer für alle Oberflächen (statt je Seite neu geschrieben): CW.esc (Text für HTML maskieren), CW.euro (Cent als „1,50 €“ in der Sprache der Seite –
   der Formatierer entsteht beim ersten Betrag, also nach dem Laden der Sprache). */
(function () {
  var EUR = null;
  window.CW = {
    esc: function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]; }); },
    euro: function (c) { return (EUR = EUR || new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' })).format((c || 0) / 100); },
  };
})();

/* Ein gemeinsamer Beobachter für den Seiteninhalt (statt eines MutationObserver je Baustein): CWDom.beobachte(fn, { typen, ziel }).
   typen: Arten von Änderungen, die fn braucht ('childList' ist der Standard, dazu 'attributes' – nur class und hidden, mit Vorwert – und 'characterData');
   ziel: Element (oder Funktion dazu), in dem sie liegen müssen. fn bekommt nur die passenden Änderungen. Reihenfolge: wie angemeldet. */
(function () {
  var subs = [], mo = null;
  var verteilen = function (recs) {
    for (var i = 0; i < subs.length; i++) {
      var s = subs[i], z = typeof s.ziel === 'function' ? s.ziel() : s.ziel, mine = [];
      for (var j = 0; j < recs.length; j++) { var r = recs[j]; if (s.typen.indexOf(r.type) >= 0 && (!z || z.contains(r.target))) mine.push(r); }
      if (mine.length) s.fn(mine);
    }
  };
  var an = function () {
    if (mo || !document.body) return;
    mo = new MutationObserver(verteilen);
    mo.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden'], attributeOldValue: true });
  };
  window.CWDom = {
    beobachte: function (fn, o) {
      subs.push({ fn: fn, typen: (o && o.typen) || ['childList'], ziel: o && o.ziel });
      if (document.body) an(); else document.addEventListener('DOMContentLoaded', an);
    },
  };
})();

/* Planblöcke (Belegungs- und Zeitpläne: .bk-blk, .bkm-blk, .tl-plan .blk): nur ganze Zeilen zeigen. Was nicht mehr ganz in den Block passt, wird ausgeblendet
   statt unten angeschnitten; ein langer Titel endet an einer Zeilengrenze. Kein „…“ – der volle Text steht beim Antippen (02.11.2026, „Julia F.“ halb sichtbar). */
(function () {
  var SEL = '.bk-blk, .bkm-blk, .tl-plan .blk';
  var fit = function (b) {
    var kids = [].slice.call(b.children); if (!kids.length || !b.clientHeight) return;
    kids.forEach(function (k) { k.style.display = ''; k.style.maxHeight = ''; k.style.overflow = ''; k.removeAttribute('data-zeilen'); });
    var cs = getComputedStyle(b), innen = b.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom), oben = b.getBoundingClientRect().top + b.clientTop + parseFloat(cs.paddingTop);
    for (var i = 0; i < kids.length; i++) {
      var r = kids[i].getBoundingClientRect(); if (r.bottom - oben <= innen + 0.5) continue;
      var lh = parseFloat(getComputedStyle(kids[i]).lineHeight) || 15, n = Math.floor((innen - (r.top - oben)) / lh + 0.01);
      if (n >= 1 || i === 0) { kids[i].style.maxHeight = Math.max(1, n) * lh + 'px'; kids[i].style.overflow = 'hidden'; kids[i].setAttribute('data-zeilen', Math.max(1, n)); i++; }
      for (; i < kids.length; i++) kids[i].style.display = 'none';
    }
  };
  var plan = 0, alle = function () { plan = 0; document.querySelectorAll(SEL).forEach(fit); };
  var los = function () { if (!plan) plan = requestAnimationFrame(alle); };
  var start = function () { CWDom.beobachte(los); addEventListener('resize', los); los(); };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();

/* Barrierefreiheit für Screenreader (WCAG 1.3.1, 4.1.2, 4.1.3; planung/leitfaeden.md) – ändert nichts am Aussehen:
   - Reiter: Knöpfe in einer Reiterleiste ([role=tablist]) sind Reiter (role=tab); der Knopf mit „on“ ist ausgewählt (aria-selected).
     Knöpfe, deren Auswahl ein Modul selbst pflegt (aria-selected von Anfang an gesetzt), bleiben unberührt.
   - Überschriften: Ebenen springen nicht (Seitentitel Ebene 1, Kartenüberschrift h3 → Ebene 2). Nur die angesagte Ebene (aria-level)
     ändert sich, nie das Element oder sein Stil; die erste Überschrift einer Seite bleibt, wie sie ist. */
(function () {
  var vis = function (e) { return !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length); };
  var reiter = function () {
    document.querySelectorAll('[role="tablist"] > button').forEach(function (b) {
      if (!b.hasAttribute('role')) b.setAttribute('role', 'tab');
      if (b.hasAttribute('aria-selected') && !b.hasAttribute('data-cw-sel')) return;
      var s = b.classList.contains('on') ? 'true' : 'false';
      if (b.getAttribute('aria-selected') !== s) { b.setAttribute('aria-selected', s); b.setAttribute('data-cw-sel', ''); }
    });
  };
  var ebenen = function () {
    var prev = 0;
    document.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]').forEach(function (h) {
      var eigen = h.getAttribute('data-cw-ebene'), nat = eigen ? Number(eigen) : Number(h.getAttribute('aria-level')) || Number(h.tagName.slice(1)) || 2;
      if (!vis(h)) return;
      var lv = prev && nat > prev + 1 ? prev + 1 : nat;
      if (lv !== nat) { if (h.getAttribute('aria-level') !== String(lv)) h.setAttribute('aria-level', String(lv)); if (!eigen) h.setAttribute('data-cw-ebene', String(nat)); }
      else if (eigen) { if (/^H[1-6]$/.test(h.tagName) && Number(h.tagName.slice(1)) === nat) h.removeAttribute('aria-level'); else h.setAttribute('aria-level', String(nat)); h.removeAttribute('data-cw-ebene'); }
      prev = lv;
    });
  };
  // Kurzmeldungen („Gespeichert.“, Fehler) werden angesagt, ohne den Fokus zu verschieben (WCAG 4.1.3)
  var meldung = function () { var t = document.getElementById('toast'); if (t && !t.hasAttribute('role')) { t.setAttribute('role', 'status'); t.setAttribute('aria-live', 'polite'); } };
  // Fenster und Blätter (Tablet, Mitglieder-App, Module) sind für Screenreader Dialoge mit ihrer Überschrift als Name (WCAG 4.1.2);
  // die Verwaltung setzt das schon im HTML und führt zusätzlich den Fokus (admin.js)
  var fenster = function () {
    document.querySelectorAll('.overlay > .dialog, .vh-sheet > .vh-box').forEach(function (d, i) {
      if (!d.hasAttribute('role')) { d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); }
      if (!vis(d)) return;
      var h = d.querySelector('h1, h2, h3'); if (!h) return;
      if (!h.id) h.id = 'cwDlgT' + i;
      if (d.getAttribute('aria-labelledby') !== h.id) d.setAttribute('aria-labelledby', h.id);
    });
  };
  /* Fokus in Fenstern von Tablet und Mitglieder-App (die Verwaltung hat #askOverlay und führt ihn selbst, admin.js): beim Öffnen ins Fenster, Tab bleibt darin,
     Escape schließt wie „Abbrechen“/„Schließen“, danach geht es zurück an den Knopf davor. PIN-Fenster nehmen auch die Ziffern einer Tastatur. */
  var offen = null, davor = null;
  var fokus = function () {
    if (document.getElementById('askOverlay')) return;
    var l = [].filter.call(document.querySelectorAll('.overlay > .dialog, .vh-sheet > .vh-box'), vis), d = l[l.length - 1] || null, a = document.activeElement;
    if (d && d !== offen) { if (!offen) davor = a && a !== document.body && !d.contains(a) ? a : null; offen = d; if (!d.contains(a)) { d.tabIndex = -1; d.style.outline = 'none'; d.focus({ preventScroll: true }); } return; }
    if (d) { if (!a || a === document.body) { d.tabIndex = -1; d.focus({ preventScroll: true }); } return; }
    if (offen) { offen = null; var z = davor; davor = null; if (z && z.isConnected && vis(z) && (!a || a === document.body || !vis(a))) z.focus({ preventScroll: true }); }
  };
  var ORIG = function (b) { var t = (b.textContent || '').trim(); return window.CWI18N && CWI18N.orig ? CWI18N.orig(t) : t; };
  /** Der Knopf, mit dem man ein Fenster ohne Folgen verlässt – Escape und „Zurück“ (CWZurueck, unten) drücken ihn */
  var zuKnopf = function (d) { return [].filter.call(d.querySelectorAll('button'), function (b) { return vis(b) && !b.disabled && /^(Abbrechen|Schließen|Zurück|Fertig|Später|Nein|Behalten|Doch behalten|Doch dabei|Verstanden)$/.test(ORIG(b)); })[0]; };
  document.addEventListener('keydown', function (e) {
    var d = offen; if (!d || !vis(d) || e.defaultPrevented || document.getElementById('askOverlay')) return;
    var feld = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target || {}).tagName || '');
    if (e.key === 'Escape') { var x = zuKnopf(d); if (x) { e.preventDefault(); x.click(); } return; }
    if (e.key === 'Tab') {
      var f = [].filter.call(d.querySelectorAll('button,a[href],input,select,textarea,[tabindex]:not([tabindex^="-"])'), function (b) { return vis(b) && !b.disabled; }); if (!f.length) return;
      var i = f.indexOf(document.activeElement);
      if (e.shiftKey ? i <= 0 : i === f.length - 1 || i < 0 && !d.contains(document.activeElement)) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); }
      return;
    }
    if (!feld && /^([0-9]|Backspace)$/.test(e.key)) { var k = d.querySelector('.pad [data-k="' + (e.key === 'Backspace' ? 'del' : e.key) + '"]'); if (k) { e.preventDefault(); k.click(); } }
  });
  /* Beschriftung und Feld gehören zusammen, auch wenn sie nur untereinanderstehen (<label>…</label><input>) */
  var felder = function () {
    document.querySelectorAll('.vh-sheet label:not([for])').forEach(function (l, i) {
      var f = l.nextElementSibling; if (l.querySelector('input, select, textarea') || !f || !/^(INPUT|SELECT|TEXTAREA)$/.test(f.tagName) || f.hasAttribute('aria-label')) return;
      if (!f.id) f.id = 'cwF' + i + '_' + document.querySelectorAll('[id^="cwF"]').length;
      l.htmlFor = f.id;
    });
    document.querySelectorAll('.vh-err:not([role])').forEach(function (f) { f.setAttribute('role', 'alert'); });   // Fehlerzeile wird angesagt
  };
  var plan = 0, alle = function () { plan = 0; meldung(); reiter(); fenster(); fokus(); felder(); ebenen(); };
  var los = function () { if (!plan) plan = requestAnimationFrame(alle); };
  var start = function () { CWDom.beobachte(los, { typen: ['childList', 'attributes'] }); los(); };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
  window.CWA11y = { jetzt: alle, zuKnopf: zuKnopf };   // Tests/Prüfstand: sofort anwenden statt aufs nächste Bild zu warten
})();

/* „Zurück“ (Android-Taste, Wischgeste am iPhone, Browser) – ein Baustein für alle Oberflächen: CWZurueck.
   Reihenfolge: erst das oberste Fenster, dann der vorige Reiter bzw. Bereich, erst auf der Startansicht verlässt „Zurück“ die Seite.
   - Fenster (.overlay, .vh-sheet, Handy-Menü der Verwaltung, Bereiche mit einem sichtbaren [data-zurueck]-Knopf) brauchen nichts zu tun: Solange eines
     offen ist, liegt genau ein Eintrag mehr im Verlauf, egal wie viele es sind. „Zurück“ schließt wie Escape (gleiche Rückfragen); bleibt etwas offen, geht es
     auf diesen Eintrag wieder vor. Schließt ein Knopf das letzte Fenster, wird der Eintrag zurückgenommen oder zum neuen Bereich – nie ein toter Schritt.
     Fenster, die man nicht ohne Folgen verlassen kann (Handy freischalten, Anmelden), zählen nicht.
   - Bereiche melden Verwaltung und Mitglieder-App: CWZurueck.an({ start, gehe(ort), adresse(ort) [sonst ohne #…], frage() }) → zuletzt offener Ort nach dem Neuladen;
     CWZurueck.ort(ort) bei jedem Wechsel (gleicher Ort: nichts). frage() liefert bei ungespeicherten Eingaben eine Rückfrage (Promise<boolean>), sonst nichts.
   - Reiter (.tabs in #main, .vh-seg mit data-tab in #sec) werden am Tippen erkannt; „Zurück“ tippt den vorigen wieder an.
   Eintrag im Verlauf (history.state): cwz, n laufende Nummer, o Ort, f Fenster, r Reiter [[Leiste, Reiter]], v voriger Ort [Ort, Nummer]. */
(function () {
  if (!window.history || !history.pushState) return;
  var o = {}, ort = null, tief = -1, unterwegs = null, plan = 0, weg = false, nach = [], klick = null, soll = null, selbst = false, geholt = -1;
  var st = function () { var s = history.state; return s && s.cwz ? s : null; };
  var hand = function () { history.scrollRestoration = 'manual'; };   // „Zurück“ auf den Eintrag davor scrollt die Seite sonst an eine alte Stelle
  var setze = function (n, wo, f, r, dazu, adr) {
    var a = st(), v = !a ? null : dazu && a.o !== wo ? [a.o, a.n] : a.v, s = { cwz: 1, n: n, o: wo, f: f ? 1 : 0, r: r || [], v: v }; hand();
    try { history[dazu ? 'pushState' : 'replaceState'](s, '', adr === false || !o.adresse || wo === null ? undefined : o.adresse(wo)); tief = n; } catch (e) { /* Safari: zu viele Einträge in kurzer Zeit – der nächste Abgleich holt es nach */ }
  };
  // Weicht die Seite nach „Zurück“ aus (Bereich nicht mehr erlaubt), ersetzt der neue Ort den geholten Eintrag – läge er darüber, käme man nie weiter zurück
  var ortNeu = function (s, wo, statt) { var e = s.f || statt || s.n === geholt; geholt = -1; setze(e ? s.n : s.n + 1, wo, 0, null, !e); };
  // Mitglieder-App (nennt keine Adresse): ohne #…, nur ein Übernahme-Code (#k=…) bleibt stehen, solange er gebraucht wird
  var code = '', schlicht = function () { if (/^#k=/.test(location.hash)) code = location.hash; return location.pathname + location.search + code; };
  /* ---- Fenster ---- */
  var knopf = function () { return [].filter.call(document.querySelectorAll('[data-zurueck]'), function (b) { return b.offsetParent !== null; })[0]; };
  var fenster = function () {
    var verw = document.getElementById('askOverlay'), l = document.querySelectorAll('.overlay:not(.hidden), .vh-sheet.show');
    for (var i = l.length - 1; i >= 0; i--) if (verw || CWA11y.zuKnopf(l[i])) return l[i];
    return document.querySelector('#side.open') || knopf() || null;
  };
  var schliessen = function (w) {
    if (w.id === 'side') w.classList.remove('open');
    else if (w.hasAttribute('data-zurueck')) w.click();
    else { CWA11y.jetzt(); w.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); }
  };
  /* ---- Reiter ---- */
  var wert = function (b) { for (var i = 0; i < b.attributes.length; i++) { var a = b.attributes[i]; if (/^data-(?!cw)/.test(a.name)) return a.name + '=' + a.value; } return ''; };
  var leisten = function () {
    return [].filter.call(document.querySelectorAll('#main .tabs, #sec .vh-seg'), function (l) {
      return !/drinktabs|wizsteps/.test(l.className) && (l.classList.contains('tabs') || l.getAttribute('role') === 'tablist' || l.querySelector('[data-tab]'));
    }).map(function (l) {
      var b = [].filter.call(l.children, function (x) { return x.tagName === 'BUTTON'; }), an = b.filter(function (x) { return x.classList.contains('on'); })[0];
      return { l: l, b: b, id: b.map(wert).join('|'), an: an ? wert(an) : '' };
    }).filter(function (x) { return x.an; });
  };
  var von = function (r, id) { for (var i = 0; r && i < r.length; i++) if (r[i][0] === id) return r[i][1]; return null; };
  document.addEventListener('click', function (e) {
    var b = !selbst && e.target.closest && e.target.closest('.tabs > button, .vh-seg > button'); if (!b) return;
    var l = leisten().filter(function (x) { return x.l === b.parentNode; })[0]; if (!l) return;
    soll = null; klick = l.an === wert(b) ? null : { id: l.id, k: wert(b) };
  }, true);
  var reiter = function (s) {
    var l = leisten(), i, x, b;
    if (soll) {   // nach „Zurück“ oder Neuladen: die Reiter dieses Eintrags wieder antippen, sobald ihre Leiste da ist
      if (Date.now() > soll.bis) soll = null;
      for (i = 0; soll && i < l.length; i++) {
        x = von(soll.r, l[i].id); if (x === null || x === l[i].an) continue;
        b = l[i].b.filter(function (y) { return wert(y) === x; })[0];
        soll.r = soll.r.filter(function (y) { return y[0] !== l[i].id; });
        if (b) { selbst = true; try { b.click(); } finally { selbst = false; } planen(); return; }
      }
      if (soll && soll.r.every(function (y) { return l.some(function (z) { return z.id === y[0] && z.an === y[1]; }); })) soll = null;
      if (soll) return;
    }
    var r = l.map(function (y) { return [y.id, y.an]; });
    if (klick) {
      var neu = von(r, klick.id); if (neu !== null && neu !== klick.k) return;   // noch nicht umgeschaltet (lädt oder fragt nach)
      var alt = von(s.r, klick.id); klick = null;
      if (neu !== null && alt !== null && alt !== neu) { setze(s.n + 1, s.o, 0, r, true); return; }
    }
    if (JSON.stringify(r) !== JSON.stringify(s.r)) setze(s.n, s.o, 0, r);
  };
  /* ---- Abgleich: ein Schritt vom Verlauf zu dem, was auf der Seite offen ist ---- */
  var planen = function () { if (!plan) plan = setTimeout(abgleich, 0); };
  var gehen = function (d, fn) {   // im Verlauf springen, ohne dass es als „Zurück“ zählt
    var u = unterwegs = { n: tief + d, fn: fn }; history.go(d);
    setTimeout(function () { if (unterwegs === u) { unterwegs = null; planen(); } }, 1500);
  };
  function abgleich() {
    plan = 0; if (weg || unterwegs) return;
    var s = st(), f = Boolean(fenster());
    if (!s) { if (!f) return; setze(tief + 1, ort, 0, null, false, false); s = st(); if (!s) return; }   // erstes Fenster einer Seite ohne Bereiche; eine neue Adresse (#…) liest die Seite selbst
    var gleich = ort === null || s.o === ort;
    if (!gleich) { ortNeu(s, ort); s = st(); }
    if (f) { if (!s.f) setze(s.n + 1, s.o, 1, s.r, true); return; }
    if (s.f) { gehen(-1); return; }
    if (ort === null) return;
    if (o.adresse && new URL(o.adresse(ort), location.href).href !== location.href) setze(s.n, ort, 0, s.r);
    reiter(s);
    while (nach.length && !unterwegs) nach.shift()();
  }
  addEventListener('popstate', function () {
    var s = st(), alt = tief, w;
    if (unterwegs) { var u = unterwegs; unterwegs = null; if (s && s.n === u.n) { tief = s.n; if (u.fn) u.fn(); planen(); return; } }
    if (!s) return;
    tief = s.n;
    if (s.n < alt && (w = fenster())) {
      schliessen(w);
      if (fenster()) { gehen(alt - s.n); return; }
    }
    if (s.f) { history.back(); return; }   // Eintrag eines Fensters, das es nicht mehr gibt (Vorwärts, andere Seite, neue Adresse bei offenem Fenster)
    var wechsel = ort !== null && s.o !== ort, l = wechsel || ort === null ? [] : leisten().filter(function (x) { var y = von(s.r, x.id); return y !== null && y !== x.an; });
    if (!wechsel && !l.length) { planen(); return; }
    var frage = o.frage && o.frage(), ziel = s.n;
    if (frage) {   // ungespeicherte Eingaben: stehen bleiben, fragen, dann erst gehen
      gehen(alt - s.n, function () { frage().then(function (ja) { if (ja) { nach.push(function () { history.go(ziel - tief); }); planen(); } }); });
      return;
    }
    klick = null; soll = { r: s.r, bis: Date.now() + 5000 };
    if (wechsel) { ort = s.o; geholt = s.n; o.gehe(s.o); }
    planen();
  });
  // Seite wird verlassen oder neu geladen: jetzt nicht mehr im Verlauf springen (das bräche das Laden ab); Downloads lösen dasselbe aus, darum nur kurz
  addEventListener('beforeunload', function () { weg = true; setTimeout(function () { weg = false; planen(); }, 3000); });
  addEventListener('pagehide', function () { weg = true; try { history.scrollRestoration = 'auto'; } catch (e) { /* Safari beim Schließen */ } });
  addEventListener('pageshow', function () { weg = false; if (st()) hand(); planen(); });
  window.CWZurueck = {
    an: function (x) { o = x; if (!o.adresse) o.adresse = schlicht; var s = st(); if (!s) return null; geholt = s.n; soll = { r: s.r, bis: Date.now() + 5000 }; return s.o; },
    ort: function (wo, statt) {   // statt: der bisherige Ort ist ungültig (Datensatz gelöscht) und wird ersetzt
      var s = st(); if (ort !== wo) { soll = ort === null ? soll : null; klick = null; } ort = wo;
      if (!s) {
        if (tief < 0 && wo !== o.start) { setze(0, o.start); setze(1, wo, 0, null, true); }   // Einstieg über einen Link: darunter liegt die Startansicht
        else setze(tief + 1, wo);
      } else if (!unterwegs) {
        tief = s.n;
        if (s.o !== wo && s.v && s.v[0] === wo && String(s.o).indexOf(wo + '/') === 0) gehen(s.v[1] - s.n);   // „← Zurück“ einer Detailansicht: im Verlauf zurück, statt die Liste noch einmal obendrauf zu legen
        else if (s.o !== wo) ortNeu(s, wo, statt);
        else geholt = -1;   // angekommen
      }
      planen();
    },
  };
  var s0 = st(); if (s0) tief = s0.n;
  CWDom.beobachte(planen, { typen: ['childList', 'attributes'] }); planen();
})();

/* iPhone/iPad: Cursor in Fenstern an der richtigen Stelle. Liegt ein Eingabefeld in einem festen Fenster (position: fixed – .overlay,
   .vh-sheet, Menüs) und ist die Seite dahinter weit gescrollt, zeichnet Safari beim Aufklappen der Tastatur den blinkenden Cursor
   versetzt, oft deutlich unter dem Feld (WebKit-Fehler 300690/300952, iOS 26; ähnlich schon 176896, iOS 11 – Ursache ist immer der
   Scrollstand der Seite hinter dem festen Fenster). Solange ein solches Feld den Fokus hat, steht die Seite deshalb mit Scrollstand 0
   still (body fest, um den alten Stand nach oben verschoben – sie sieht unverändert aus); danach geht es an derselben Stelle weiter.
   Nur auf Touch-Geräten und nur während der Eingabe – das Öffnen und Schließen der Fenster bleibt ohne Neuzeichnen (style.css). */
(function () {
  if (!window.matchMedia || !matchMedia('(pointer: coarse)').matches) return;
  var y = null;
  var feld = function (e) { return !!e && (e.isContentEditable || e.tagName === 'TEXTAREA' || (e.tagName === 'INPUT' && !/^(checkbox|radio|range|color|file|button|submit|reset|image|hidden|date|time|datetime-local|month|week)$/.test(e.type))); };
  var imFenster = function (e) { for (; e && e !== document.body; e = e.parentElement) if (getComputedStyle(e).position === 'fixed') return true; return false; };
  var los = function () { if (y === null) return; var s = document.body.style, z = y; y = null; s.position = s.top = s.left = s.right = ''; window.scrollTo(0, z); };
  var noch = function () { if (y === null) return; var a = document.activeElement; if (feld(a) && imFenster(a)) setTimeout(noch, 250); else los(); };   // auch wenn das Fenster samt Feld entfernt wird (kein focusout); Datum/Uhrzeit öffnen eine Auswahl, keine Tastatur
  document.addEventListener('focusin', function (ev) {
    var a = ev.target, sy = window.scrollY;
    if (y !== null || sy < 1 || !document.body || !feld(a) || !imFenster(a)) return;
    var s = document.body.style; y = sy; s.position = 'fixed'; s.top = -sy + 'px'; s.left = s.right = '0';
    setTimeout(noch, 250);
  }, true);
})();

/* Dateiauswahl per Skript (CWPick.file). Das Dateifeld hängt unsichtbar im DOM und wird festgehalten, bis „change“ oder „cancel“ kam.
   Ein losgelöstes <input type=file> (createElement + click, ohne es einzuhängen) verliert in iOS-Safari/WebKit während des langen
   Dateiauswahl-Dialogs sein „change“: das Element wird aufgeräumt, die Auswahl kommt nie an – kein Fehler, keine Meldung (Fehler 07.11.2026,
   Mitglied › Dokumente am iPhone). Darum nie `createElement('input')` mit type=file selbst bauen, immer hier durch (Regel in sicherheit-regeln.js).
   CWPick.file(accept, { multiple, capture }) → Promise<File|null> (mit multiple: Liste); null bzw. [] bei Abbruch. */
(function () {
  var offen = [];   // Verweis, solange der Dialog offen ist
  window.CWPick = {
    file: function (accept, o) {
      o = o || {};
      return new Promise(function (res) {
        var i = document.createElement('input'), fertig = false;
        i.type = 'file'; if (accept) i.accept = accept; if (o.multiple) i.multiple = true; if (o.capture) i.setAttribute('capture', o.capture);
        i.setAttribute('aria-hidden', 'true'); i.tabIndex = -1;
        i.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
        var ende = function () {
          if (fertig) return; fertig = true;
          var l = [].slice.call(i.files || []);
          setTimeout(function () { var k = offen.indexOf(i); if (k >= 0) offen.splice(k, 1); if (i.parentNode) i.parentNode.removeChild(i); }, 0);
          res(o.multiple ? l : (l[0] || null));
        };
        i.addEventListener('change', ende); i.addEventListener('cancel', ende);
        offen.push(i); (document.body || document.documentElement).appendChild(i);
        i.click();
      });
    },
  };
})();

/* Trennpunkt „·“ nie am Zeilenanfang (Regel punkt-zeilenanfang, Fund 09.11.2026: „Kinder und Jugendliche / · 60,00 €“).
   Zentral für alle Oberflächen: Das Leerzeichen vor jedem „·“ in sichtbarem Text wird ein festes (U+00A0), so bricht eine Zeile nur nach
   dem Punkt um – „Name ·“ / „60,00 €“. Gilt für Text, den Seiten später einsetzen (MutationObserver), nie für Eingabefelder, Code oder
   Skripte. Die Übersetzung erkennt den Trenner mit festem Leerzeichen genauso (i18n-core.js). */
(function () {
  var RE = /[ \t\n\r]+·(?=[\s\u00a0]|$)/g, SKIP = /^(SCRIPT|STYLE|TEXTAREA|PRE|CODE|OPTION|TITLE)$/;
  var fix = function (n) {
    var v = n.nodeValue; if (!v || v.indexOf('·') < 0 || !RE.test(v)) return; RE.lastIndex = 0;
    var p = n.parentNode; if (!p || p.nodeType !== 1 || SKIP.test(p.tagName) || p.isContentEditable) return;
    var w = v.replace(RE, ' ·'); if (w !== v) n.nodeValue = w;
  };
  var walk = function (root) {
    if (root.nodeType === 3) { fix(root); return; }
    if (root.nodeType !== 1 || SKIP.test(root.tagName)) return;
    var it = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), n; while ((n = it.nextNode())) fix(n);
  };
  var start = function () {
    walk(document.body);
    CWDom.beobachte(function (list) {
      for (var i = 0; i < list.length; i++) {
        var r = list[i];
        if (r.type === 'characterData') fix(r.target);
        else for (var j = 0; j < r.addedNodes.length; j++) walk(r.addedNodes[j]);
      }
    }, { typen: ['childList', 'characterData'] });
  };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
  // Kopieren: das feste Leerzeichen vor „·“ nie in die Zwischenablage – dort steht wieder ein normales
  document.addEventListener('copy', function (ev) {
    var sel = window.getSelection && window.getSelection(), t = sel ? String(sel) : '';
    if (!t || t.indexOf('\u00a0·') < 0 || !ev.clipboardData) return;
    var a = document.activeElement; if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA')) return;   // Eingaben bleiben, wie sie sind
    ev.clipboardData.setData('text/plain', t.replace(/\u00a0·/g, ' ·')); ev.preventDefault();
  });
})();
/* Zähler an Schaltflächen („Anträge 3“, „Gäste-Deckel 1“): der Name nennt die Zahl getrennt („Anträge, 3“) statt „Anträge3“ – für alle Oberflächen (planung/ui-review.md Punkt 14, Regel knopf-name-zaehler) */
(function () {
  var q = 0;
  function run() {
    q = 0;
    var bs = document.querySelectorAll('button:not([aria-label]), a[href]:not([aria-label]), [role=tab]:not([aria-label]), [data-cwc]');
    for (var i = 0; i < bs.length; i++) {
      var b = bs[i], last = b.lastElementChild;
      if (!last || last.children.length || typeof last.className !== 'string' || !/badge|cnt|count|zaehler|num/i.test(last.className) || !/^\d{1,4}$/.test(last.textContent.trim())) continue;
      var n = last.textContent.trim(), all = b.textContent, lab = all.slice(0, all.lastIndexOf(n)).replace(/\s+/g, ' ').trim();
      if (!lab) continue;
      last.setAttribute('aria-hidden', 'true'); b.setAttribute('data-cwc', '1'); b.setAttribute('aria-label', lab + ', ' + n);
    }
  }
  function sched() { if (!q) q = requestAnimationFrame(run); }
  function start() { CWDom.beobachte(sched, { typen: ['childList', 'characterData'] }); sched(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();

/* Hinweis vor einer Zeitgrenze (WCAG 2.2.1 „Zeitbegrenzung anpassbar“, planung/leitfaeden-2.md): Wo am Tablet eine Abmeldung oder ein
   Zurück-zum-Start nach einer Zeit ohne Eingabe Eingaben verwirft, erscheint vorher ein Fenster mit Countdown und einem Knopf zum Bleiben.
   Rolle alertdialog (wird beim Öffnen angesagt), Fokus auf dem Knopf, danach zurück an die vorige Stelle. Jede Eingabe zählt wie der Knopf:
   Die aufrufende Seite misst die Zeit selbst und schließt den Hinweis bei Eingabe (CWZeit.weg), der Knopf ruft zusätzlich o.weiter auf.
   CWZeit.hinweis({ titel, text, knopf, ende: Zeitpunkt in ms, weiter }) · CWZeit.weg() · CWZeit.offen() */
(function () {
  var box = null, iv = null, zurueck = null;
  var weg = function () {
    clearInterval(iv); iv = null; if (!box) return;
    var hatte = box.contains(document.activeElement);
    box.parentNode && box.parentNode.removeChild(box); box = null;
    if (hatte && zurueck && zurueck.isConnected && zurueck.focus) zurueck.focus({ preventScroll: true });
    zurueck = null;
  };
  window.CWZeit = {
    hinweis: function (o) {
      weg();
      zurueck = document.activeElement;
      var rest = function () { return Math.max(0, Math.ceil((o.ende - Date.now()) / 1000)); };
      box = document.createElement('div'); box.className = 'cw-zeit';
      box.innerHTML = '<div class="cw-zeit-k" role="alertdialog" aria-modal="true" aria-labelledby="cwZeitT" aria-describedby="cwZeitD">'
        + '<div class="cw-zeit-n" aria-hidden="true"></div><h2 id="cwZeitT"></h2><p id="cwZeitD"></p><button type="button" class="cw-zeit-b"></button></div>';
      var n = box.querySelector('.cw-zeit-n'), b = box.querySelector('button');
      box.querySelector('h2').textContent = o.titel; box.querySelector('p').textContent = o.text; b.textContent = o.knopf;
      n.textContent = rest();
      b.addEventListener('click', function () { weg(); if (o.weiter) o.weiter(); });
      document.body.appendChild(box);
      b.focus({ preventScroll: true });
      iv = setInterval(function () { if (box) n.textContent = rest(); }, 250);
    },
    weg: weg,
    offen: function () { return Boolean(box); },
  };
})();

/* Überblenden zwischen Seiten (style.css: @view-transition): Wird ein Seitenwechsel abgebrochen (z. B. Tablet kehrt zum Start zurück, während schon neu geladen wird),
   verwirft der Browser die Überblendung und meldet das als unbehandelten Skriptfehler „Transition was skipped“. Das ist gewollt – hier auffangen (Fund Wackler-Jagd 11.11.2026, Testreihe zeithin). */
(function () {
  var still = function (e) { var t = e.viewTransition; if (t) ['ready', 'finished', 'updateCallbackDone'].forEach(function (k) { if (t[k] && t[k].catch) t[k].catch(function () {}); }); };
  window.addEventListener('pageswap', still); window.addEventListener('pagereveal', still);
})();

/* Verwaltung im Tablet-Rahmen (verwaltung.html bettet …/tadmin/admin.html ein; der Prüfstand setzt window.__cwTabRahmen): <html class="tabrahmen"> –
   die Vereinskarte der Seitenleiste entfällt (die Tablet-Kopfzeile zeigt den Verein schon).
   <html class="cw-liste"> gilt bis 1279 px, im Tablet-Rahmen bis 1399 px (echte Tablets haben 1024, 1180, 1280 oder 1366 px): die Verwaltung zeigt kompakte
   Tabellen dann als Liste statt als Tabelle (admin.html). */
(function () {
  var rahmen = /\/tadmin\//.test(location.pathname) || window.__cwTabRahmen, root = document.documentElement;
  if (rahmen) root.classList.add('tabrahmen');
  var mq = matchMedia('(max-width: ' + (rahmen ? 1399 : 1279) + 'px)');
  var setze = function () { root.classList.toggle('cw-liste', mq.matches); };
  setze(); mq.addEventListener('change', setze);
})();

/* Zoom-Sperre für Tablet-Seiten (Baustein CWZoom; Wunsch 11.11.2026: „Auf dem Tablet sollte man nirgends zoomen können, nur in der Verwaltung“;
   WCAG 1.4.4 bewusst zugunsten des gemeinsamen Theken-Tablets abgewogen, planung/tablet-aufraeumen.md). nav.js ruft CWZoom.sperren() auf allen Tablet-Seiten auf
   (außer der Verwaltung), Tablet › Beregnung selbst. Viewport ohne Zoom, dazu Abfangen der Pinch-Gesten (iPad-Safari ignoriert user-scalable=no) und kein
   Doppeltipp-Zoom (touch-action; touchend wird bewusst nicht abgefangen, das schluckte schnelle Doppeltipps auf Knöpfen). */
(function () {
  window.CWZoom = {
    sperren: function () {
      var vp = document.querySelector('meta[name="viewport"]');
      if (vp) vp.setAttribute('content', vp.getAttribute('content').replace(/,?\s*(maximum-scale|minimum-scale|user-scalable)\s*=\s*[^,]*/g, '') + [',', 'maximum-scale=1,', 'user-scalable=no'].join(' '));
      ['gesturestart', 'gesturechange', 'gestureend'].forEach(function (ev) { document.addEventListener(ev, function (e) { e.preventDefault(); }, { passive: false }); });
      document.documentElement.style.touchAction = 'manipulation';
    },
  };
})();

/* Weiches Ausblenden – einmal für alle Oberflächen: Schließt eine Seite ein Fenster (.overlay bekommt „hidden“: Verwaltung, Tablet) oder ein Blatt
   (.vh-sheet verliert „show“: Tablet-Seiten der Module, Mitglieder-App, Beregnung), ist es sofort zu (ein Tipp trifft nie eine verblassende Ebene);
   nur die Abdunklung klingt 0,16 s nach. Egal, wie die Seite es schließt. Das Einblenden steht in den Stilen (style.css, admin.html, kit.css). */
(function () {
  var glow = null, anim = null;
  var nachklingen = function (e, ebene) {
    if (!e.animate || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
    if (!glow) {
      glow = document.createElement('div'); glow.className = 'cw-abblenden'; glow.setAttribute('aria-hidden', 'true');
      glow.style.cssText = 'display:none;position:fixed;top:0;right:0;bottom:0;left:0;pointer-events:none'; document.body.appendChild(glow);
    }
    if (anim) anim.cancel();
    glow.style.zIndex = ebene; glow.style.background = getComputedStyle(e).backgroundColor; glow.style.display = 'block';
    anim = glow.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'ease-in', fill: 'forwards' });
    anim.onfinish = function () { glow.style.display = 'none'; };
  };
  var hat = function (v, k) { return new RegExp('(^|\\s)' + k + '(\\s|$)').test(v || ''); };
  var start = function () {
    CWDom.beobachte(function (recs) {
      recs.forEach(function (r) {
        var e = r.target;
        if (r.attributeName !== 'class' || !e.classList) return;
        if (e.classList.contains('overlay') && e.classList.contains('hidden') && !hat(r.oldValue, 'hidden')) nachklingen(e, 19);
        else if (e.classList.contains('vh-sheet') && !e.classList.contains('show') && hat(r.oldValue, 'show')) nachklingen(e, 100);
      });
    }, { typen: ['attributes'] });
  };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();

/* Hervorhebung nach einem Sprung (Buchung, Turniere, Spielbetrieb, Verwaltungs-Suche …): CWHit.flash(element).
   Der Rahmen (.cw-hl in kit.css) steht 0,9 s – gezählt werden nur wirklich gezeichnete Bilder (ein Bild zählt höchstens 0,1 s): rechnet ein Handy nach
   dem Sprung noch (Bilder, Kalender), läuft die Zeit nicht ab, bevor man den Rahmen sieht. Danach blendet er in 0,6 s aus (.aus, fill-mode forwards)
   und wird erst bei „animationend“ entfernt – nie mit einem Zeitgeber mitten in der Animation. */
(function () {
  var HALTEN = 900;
  window.CWHit = {
    flash: function (el) {
      if (!el) return;
      if (el.__cwHl) el.__cwHl();
      el.classList.remove('cw-hl', 'aus'); void el.offsetWidth;
      el.classList.add('cw-hl');
      var t, gesehen = 0, letzte = 0, weg = false;
      var fertig = function (e) {
        if (e && e.target !== el && el.tagName !== 'TR') return;   // Tabellenzeile: die Zellen blenden aus
        if (weg) return; weg = true;
        el.removeEventListener('animationend', fertig); clearTimeout(t); el.__cwHl = null; el.classList.remove('cw-hl', 'aus');
      };
      el.__cwHl = fertig;
      var tick = function (now) {
        if (weg) return;
        if (!el.isConnected) { fertig(); return; }
        if (letzte) gesehen += Math.min(now - letzte, 100);
        letzte = now;
        if (gesehen >= HALTEN) {
          el.addEventListener('animationend', fertig); el.classList.add('aus');
          t = setTimeout(fertig, 3000);   // Rückfall, falls die Animation nie läuft (Element versteckt)
          return;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    },
  };
})();

'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const EUR = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });   // einmal anlegen statt je Betrag
  const euro = c => EUR.format(c / 100);
  const esc = CW.esc;
  const IDLE_MS = 60 * 1000;      // nach 60 s ohne Eingabe zurück zum Start
  const WARN_MS = 10 * 1000;      // 10 s vorher Hinweis mit Countdown (CWZeit, WCAG 2.2.1)
  const DONE_MS = 20 * 1000;      // Bestätigung 20 s sichtbar (Rückgängig möglich)

  let state = { members: [], articles: [], event: null };
  let letter = null;
  let session = null;   // { token, member?, event?, mode }
  let cart = new Map(); // articleId -> qty
  let customs = [];     // frei eingegebene Beträge: { cents, note }
  // Schlüssel je Warenkorb-Absenden: Wiederholt das Tablet dieselbe Anfrage (Doppeltipp, WLAN-Aussetzer), bucht der
  // Server nicht noch einmal, sondern antwortet mit dem ersten Ergebnis. Neue Auswahl → neuer Schlüssel.
  let bookReqId = null;
  const newReqId = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : Date.now().toString(36) + Math.random().toString(36).slice(2, 12));
  let evFilter = '';
  let idleTimer = null, warnTimer = null;

  async function api(url, body) {
    const opts = body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    const r = await fetch(url, opts);
    const data = await r.json().catch(() => ({}));
    if (r.status === 401 && data.gate) { showGate(data.unset); throw Object.assign(new Error(data.error), { status: 401, gate: true }); }
    if (!r.ok) throw Object.assign(new Error(data.error || 'Fehler'), { status: r.status });
    return data;
  }

  /* ---------- Optionaler Passwortschutz der Buchungsseite ---------- */
  let gateShown = false;
  function showGate(unset) {
    try { sessionStorage.removeItem(STATE_KEY); } catch (e) { /* egal */ }
    $('gate').classList.toggle('unset', Boolean(unset));
    if (unset) {   // noch kein Passwort vergeben: Hinweis statt Eingabefeld, alle 30 s neu prüfen
      $('gateTitle').textContent = 'Tablet noch nicht eingerichtet';
      $('gateText').textContent = 'Zum Schutz der Mitgliederdaten braucht das Tablet ein Passwort. Bitte in der Verwaltung unter Einstellungen › Tablet › „Passwort für das Tablet“ eins festlegen – danach hier eingeben.';
      clearTimeout(showGate.t); showGate.t = setTimeout(() => { gateShown = false; load(); }, 30000);
    } else {
      $('gateTitle').textContent = 'Seite gesperrt';
      $('gateText').innerHTML = 'Bitte das Tablet-Passwort des Vereins eingeben. Dieses Gerät bleibt danach freigeschaltet.';
    }
    if (gateShown) return;
    gateShown = true;
    session = null;
    $('overlay').classList.add('hidden');
    $('gate').classList.remove('hidden');
    fetch('api/branding').then(r => r.json()).then(b => {
      $('gateClub').textContent = b.clubName || '';
      if (b.logo) { $('gateLogo').onerror = () => $('gateLogoBox').classList.add('hidden'); $('gateLogo').src = b.logo; $('gateLogoBox').classList.remove('hidden'); }
    }).catch(() => {});
    $('gatePw').value = ''; $('gateErr').textContent = '';
    setTimeout(() => $('gatePw').focus(), 50);
  }
  async function gateLogin() {
    $('gateErr').textContent = '';
    try {
      const r = await fetch('api/gate/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: $('gatePw').value }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { $('gateErr').textContent = d.error || 'Das hat nicht geklappt.'; $('gatePw').select(); return; }
      gateShown = false;
      $('gate').classList.add('hidden');
      load();
    } catch (e) { $('gateErr').textContent = 'Keine Verbindung zum Server.'; }
  }
  $('gateGo').onclick = gateLogin;
  $('gatePw').addEventListener('keydown', e => { if (e.key === 'Enter') gateLogin(); });

  function toast(msg, error = false) {
    const t = $('toast');
    t.textContent = msg;
    t.className = 'toast' + (error ? ' error' : '');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => t.classList.add('hidden'), 3500);
  }

  /* ---------- Bildschirm wach halten (die Uhr stellt nav.js) ---------- */
  async function keepAwake() {
    try { if ('wakeLock' in navigator) await navigator.wakeLock.request('screen'); } catch (e) { /* egal */ }
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { keepAwake(); load(); } });

  /* ---------- Sortierung nach Nachname ---------- */
  // wie in der Verwaltung und auf dem Server (names.js): „von/van/de …“ gehören zum Nachnamen, sortiert wird nach dem Kern (von der Heide → H)
  const { splitName, coreLast, lastFirst, nameKey } = window.CWNames;
  const person = k => k === 'mitglied' || k === 'nichtmitglied';   // Personenkonten: Mitglieder und „Kein Mitglied“ (z. B. Trainer)
  const byName = (a, b) => { const x = nameKey(a.name, a.kind), y = nameKey(b.name, b.kind); return x < y ? -1 : x > y ? 1 : 0; };
  const initial = m => coreLast(m.name).charAt(0).toLocaleUpperCase('de').replace(/[ÄÖÜ]/, c => ({ Ä: 'A', Ö: 'O', Ü: 'U' }[c]));

  /* ---------- Startseite ---------- */
  let stateJson = '';
  async function load() {
    let next;
    try {
      next = await api('api/tablet/state');
    } catch (e) {
      if (!e.gate) toast('Keine Verbindung zum Server.', true);
      return;
    }
    // Unveränderte Daten nicht neu zeichnen: Der Neuaufbau aller Kacheln (samt Fotos) ließ die Startseite nach „Abbrechen“,
    // „Zurück zur Übersicht“ und alle 60 s sichtbar flackern
    const json = JSON.stringify(next);
    state = next;
    if (json === stateJson) return;
    stateJson = json;
    try { sessionStorage.setItem(STATE_KEY, json); } catch (e) { /* ohne Speicher: beim nächsten Seitenwechsel kurz ohne Namen */ }
    // Vereinsname, Logo und Farbe setzt die gemeinsame Kopfzeile (nav.js)
    renderStart();
    later(preloadImages);
  }
  /* Artikelbilder schon auf der Startseite holen und entpacken: Sonst erschienen sie beim ersten Namen nach dem Laden der Seite
     (jeder Reiterwechsel lädt sie neu) erst nach und nach über rund eine Sekunde – die Artikelseite „blinkte“ (Fehler 04.11.2026).
     Die Bilder bleiben über die Verweise im Speicher; aus dem Zwischenspeicher des Browsers kommen sie ohne neue Übertragung. */
  const imgKeep = new Map();
  // erst wenn die Startseite gezeichnet ist (zwei Bilder später) und der Browser Leerlauf hat – sonst verzögerte das Vorladen die Namen
  const later = f => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => (window.requestIdleCallback ? requestIdleCallback(f, { timeout: 1500 }) : f()), 300)));
  function preloadImages() {
    const want = new Set([...(state.articles || []), ...((state.event && state.event.articles) || [])].filter(a => a.image).map(a => 'api/tablet/artikelbild/' + encodeURIComponent(a.image)));
    for (const u of [...imgKeep.keys()]) if (!want.has(u)) imgKeep.delete(u);
    for (const u of want) if (!imgKeep.has(u)) { const i = new Image(); i.alt = ''; i.src = u; if (i.decode) i.decode().catch(() => {}); imgKeep.set(u, i); }
  }
  // Letzter Stand der Startseite im Tablet-Tab (sessionStorage endet mit dem Tab): Beim Zurückkehren von einem anderen Reiter
  // (Plätze, Dienste …) steht die Namensliste sofort da. Vorher zeigte die Überblendung für einige Bilder eine leere Verkaufsseite
  // („Gerade oft hier“, „Alle Mitglieder“ ohne Kacheln, „Ich bin neu“), bis die Daten vom Server kamen (2026.11)
  const STATE_KEY = 'cw.tablet.verkauf';

  const initials = n => esc(CWNames.initials(n));
  /* „Bier alkoholfrei 0,33“ → Name „Bier alkoholfrei“ + Größe „0,33 l“ (für die zweite Zeile der Kachel) */
  const splitSize = n => { const m = String(n).match(/^(.+?)\s+(\d+[,.]\d+)\s*(l|ml|cl)?$/i); return m ? { name: m[1], size: m[2].replace('.', ',') + ' ' + (m[3] || 'l') } : { name: String(n), size: '' }; };
  const card = (m, cls = '') => {
    const { first: fn, last: ln } = splitName(m.name);
    return `<button data-id="${m.id}" class="${cls}${m.pending ? ' pending' : ''}"><i class="av">${m.ph ? `<img src="api/tablet/photo/${m.id}?u=verkauf&v=${esc(m.ph)}" alt="" loading="lazy">` : initials(m.name)}</i><span class="nm"><b>${esc(ln)}${m.pending ? '<span class="tag">neu</span>' : ''}</b><span>${esc(fn) || '&nbsp;'}</span></span></button>`;
  };

  const guestCard = g => {
    const tag = g.paid ? '<span class="tag ok">bezahlt</span>' : '';
    return `<button data-g="${g.id}" class="${g.paid ? 'paid' : ''} ${g.memberId ? '' : 'manual'}"><i class="av">${initials(g.name)}</i>
      <span class="nm"><b>${esc(g.memberId ? lastFirst(g.name, g.kind) : g.name)}${tag}</b><span>${g.memberId ? (g.kind === 'nichtmitglied' ? 'Kein Mitglied' : g.kind === 'mannschaft' ? 'Mannschaft' : 'Mitglied') : 'Gast'}${g.open_cents ? ` · <span class="amt">${euro(g.open_cents)} offen</span>` : ''}</span></span></button>`;
  };
  /* Artikel: eigenes Bild, Symbol oder Kürzel */
  const tileStyle = a => (!a.image && a.icon && window.ArtIcons && ArtIcons.has(a.icon) ? ArtIcons.style(a.icon) : '');
  // Artikelbilder sofort laden (nicht „lazy“): wird die Kachelseite neu aufgebaut, erscheinen sie aus dem Zwischenspeicher, ohne kurz leer zu blinken
  const artInner = (a, sz) => a.image ? `<img src="api/tablet/artikelbild/${encodeURIComponent(a.image)}" alt="">`
    : a.icon && window.ArtIcons && ArtIcons.has(a.icon) ? ArtIcons.svg(a.icon, sz) : initials(a.name);

  function renderEventList() {
    const ev = state.event;
    const all = (ev.guests || []);
    const q = evFilter.trim().toLocaleLowerCase('de');
    const list = q ? all.filter(g => g.name.toLocaleLowerCase('de').includes(q)) : all;
    $('evHead').innerHTML = `Liste „${esc(ev.name)}“ <small>${all.length} ${all.length === 1 ? 'Name' : 'Namen'} · A–Z</small>`;
    $('evSearch').classList.toggle('hidden', all.length < 16);
    $('evNames').innerHTML = list.map(guestCard).join('') ||
      `<div class="tk-empty" style="grid-column:1/-1">${all.length ? 'Kein Name passt zur Suche.' : 'Noch niemand auf der Liste – mit „+ Namen hinzufügen“ den eigenen Namen eintragen.'}</div>`;
  }

  /* Namensliste: Sortierung, Anfangsbuchstaben, Suchtexte und Kacheln einmal je Datenstand aufbereiten. Buchstabe, Suche und „Alle“
     blenden danach nur Kacheln ein und aus – bisher wurde bei jedem Tipp die ganze Liste neu sortiert und neu gezeichnet
     (bei 300 Namen auf einem langsamen Tablet jedes Mal spürbar, 2026.11 Tablet-Verkauf-Tempo) */
  let peopleCache = null;
  function peopleOf() {
    if (peopleCache && peopleCache.json === stateJson) return peopleCache;
    const list = state.members.filter(m => person(m.kind) && !m.hidden)
      .map(m => ({ m, key: nameKey(m.name, m.kind), ini: initial(m), q1: m.name.toLocaleLowerCase('de'), q2: lastFirst(m.name).toLocaleLowerCase('de') }))
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const have = [...new Set(list.map(x => x.ini))].filter(l => /^[A-Z]$/.test(l)).sort();
    return (peopleCache = { json: stateJson, list, have, html: list.map(x => card(x.m)).join('') });
  }
  /** nur schreiben, wenn sich der Inhalt geändert hat (spart Neuaufbau samt Fotos) */
  const setHtml = (el, h) => { if (el.__h !== h) { el.innerHTML = h; el.__h = h; } };

  function renderStart() {
    $('start').classList.remove('warten');   // Abschnitte erst mit Daten zeigen (index.html)
    const ev = state.event;
    $('eventBanner').classList.toggle('hidden', !ev);
    $('evBox').classList.toggle('hidden', !ev);
    $('normalBox').classList.toggle('hidden', Boolean(ev));
    $('special').classList.toggle('hidden', Boolean(ev));   // während der Veranstaltung nur deren Liste
    if (ev) {
      $('eventName').textContent = ev.name;
      $('eventNote').textContent = state.nurAnschreiben ? 'Namen antippen und anschreiben' : 'Namen antippen und anschreiben – bezahlt wird am Ende bar oder mit Karte';
      $('eventBtn').classList.toggle('hidden', Boolean(state.nurAnschreiben));   // „Nur anschreiben“: kein Barverkauf ohne Namen
      renderEventList();
    }

    const P = peopleOf();
    const topIds = new Set(state.top || []);
    const top = P.list.filter(x => topIds.has(x.m.id)).map(x => x.m);   // nur zusätzliche Schnellauswahl – alle stehen weiterhin unten in der Gesamtliste

    // Gäste-Deckel: offene Deckel oben, damit Gäste ihren schnell wiederfinden
    const tabs = ev ? [] : (state.tabs || []);
    $('tabsBox').classList.toggle('hidden', !tabs.length || Boolean(letter));
    setHtml($('tabs'), tabs.map(t => `<button class="tabt" data-tab="${t.id}"><i class="av">${initials(t.name)}</i><span class="nm"><b>${esc(t.name)}</b><span>${euro(t.open_cents)} offen</span></span></button>`).join('') +
      '<button class="addtab" data-tabnew="1"><i class="av">+</i><span class="nm"><b>Neuer Deckel</b><span>für Gäste</span></span></button>');

    const q = ($('nameSearch').value || '').trim().toLocaleLowerCase('de');
    $('nameClear').classList.toggle('hidden', !q);
    // Gerade oft hier: nur ohne Buchstabenfilter und ohne Suche, alphabetisch
    const showTop = !letter && !q && top.length > 0;
    $('topBox').classList.toggle('hidden', !showTop);
    setHtml($('top'), showTop ? top.map(m => card(m, 'hero')).join('') : '');   // Hauptkarten in der Vereinsfarbe
    $('topNote').textContent = `in den letzten ${state.topDays || 30} Tagen · A–Z`;
    $('allHead').textContent = q ? `Treffer für „${$('nameSearch').value.trim()}“` : letter ? `Mitglieder mit „${letter}“` : 'Alle Mitglieder (A–Z)';
    if (q) $('tabsBox').classList.add('hidden');

    // nur vorhandene Anfangsbuchstaben, gleichmäßig über die Breite verteilt
    const have = P.have;
    $('letters').classList.toggle('hidden', Boolean(q));
    $('letters').classList.toggle('few', have.length < 12);
    setHtml($('letters'), `<button class="all ${letter ? '' : 'on'}" data-l="">Alle</button>` +
      have.map(l => `<button data-l="${l}" class="${letter === l ? 'on' : ''}">${l}</button>`).join(''));
    // Gesamtliste immer vollständig (die häufigen stehen oben zusätzlich)
    const names = $('names');
    if (names.__h !== P.html) {
      names.innerHTML = P.html + '<div class="tk-empty hidden" style="grid-column:1/-1">Kein Name passt – oder „Ich bin neu“ antippen.</div>';
      names.__h = P.html;
    }
    const kids = names.children;
    let shown = 0;
    P.list.forEach((x, i) => {
      const on = q ? x.q1.includes(q) || x.q2.includes(q) : letter ? x.ini === letter : true;
      if (kids[i].classList.contains('hidden') === on) kids[i].classList.toggle('hidden', !on);
      if (on) shown++;
    });
    kids[P.list.length].classList.toggle('hidden', shown > 0);

    // ganz unten: Mannschaften/Gruppen, Verein (kostenfrei), Gast
    const teams = state.members.filter(m => m.kind === 'mannschaft' && (!q || m.name.toLocaleLowerCase('de').includes(q)));
    setHtml($('teams'), teams.map(m => `<button data-id="${m.id}"><i class="av">${initials(m.name)}</i><span class="nm"><b>${esc(m.name)}</b><span>Mannschaft</span></span></button>`).join(''));
    $('teamBox').classList.toggle('hidden', !teams.length);
    const special = state.members.filter(m => m.kind === 'verein' || (m.kind === 'gast' && !state.nurAnschreiben));
    const nTabs = (state.tabs || []).length;
    setHtml($('special'), special.map(m => `<button class="${m.kind}" data-id="${m.id}">${m.kind === 'verein' ? 'Verein · kostenfrei' : 'Gast · bar zahlen'}</button>`).join('') +
      (ev ? '' : `<button class="deckel" data-tabnew="1">Gäste-Deckel${nTabs ? `<span class="cnt">${nTabs}</span>` : ''}</button>`));
  }

  $('nameSearch').addEventListener('input', () => { letter = null; renderStart(); });
  $('nameClear').addEventListener('click', () => { $('nameSearch').value = ''; renderStart(); $('nameSearch').focus(); });
  $('letters').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    letter = b.dataset.l || null;
    renderStart();
  });
  ['special', 'teams', 'names', 'top'].forEach(id => $(id).addEventListener('click', e => {
    const b = e.target.closest('button[data-id]'); if (!b) return;
    const m = state.members.find(x => x.id === Number(b.dataset.id));
    if (m) chooseMember(m);
  }));
  /* ---------- Gäste-Deckel ---------- */
  ['tabs', 'special'].forEach(id => $(id).addEventListener('click', e => {
    if (e.target.closest('[data-tabnew]')) { newTabDialog(); return; }
    const b = e.target.closest('button[data-tab]'); if (!b) return;
    openTab(Number(b.dataset.tab));
  }));
  const tabSession = r => openBooking({ token: r.token, tab: r.tab, open: r.open_cents, mode: 'tab' });
  async function openTab(id) {
    try { tabSession(await api('api/tablet/unlock', { tabId: id })); } catch (e) { toast(e.message, true); load(); }
  }
  function newTabDialog() {
    const open = state.tabs || [];
    openDialog(`<h2>Neuer Gäste-Deckel</h2>
      <div class="muted">${state.nurAnschreiben ? 'Für Gäste und die gegnerische Mannschaft: den Tag über anschreiben.' : 'Für Gäste und die gegnerische Mannschaft: den Tag über anschreiben, vor der Heimfahrt bar oder mit Karte bezahlen.'}</div>
      <input class="big" id="tName" placeholder="z. B. Jan Müller" autocomplete="off" autocapitalize="words" maxlength="60">
      <div class="sugg" id="tSugg"></div>
      <div class="err" id="tErr"></div>
      <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:6px"><button class="btn" id="tCancel">Abbrechen</button><button class="btn primary" id="tOk">Deckel öffnen</button></div>`);
    const draw = () => {
      const q = $('tName').value.trim().toLocaleLowerCase('de');
      const hits = q.length < 2 ? [] : open.filter(t => t.name.toLocaleLowerCase('de').includes(q)).slice(0, 5);
      $('tSugg').innerHTML = hits.map(t => `<button data-tab="${t.id}">${esc(t.name)}<small>schon offen · ${euro(t.open_cents)}</small></button>`).join('');
    };
    $('tName').oninput = () => { draw(); bumpIdle(); };
    setTimeout(() => $('tName').focus(), 50);
    $('tCancel').onclick = closeDialog;
    $('tSugg').onclick = e => { const b = e.target.closest('[data-tab]'); if (b) { closeDialog(); openTab(Number(b.dataset.tab)); } };
    const go = async () => {
      try { const r = await api('api/tablet/tab', { name: $('tName').value }); closeDialog(); tabSession(r); }
      catch (e) { $('tErr').textContent = e.message; }
    };
    $('tOk').onclick = go;
    $('tName').onkeydown = e => { if (e.key === 'Enter') go(); };
  }
  $('payBtn').addEventListener('click', () => {
    if (!session || session.mode !== 'tab') return;
    if (cart.size || customs.length) { toast('Erst die Auswahl anschreiben oder entfernen, dann bezahlen.', true); return; }
    const cents = session.open || 0;
    openDialog(`<h2>Deckel „${esc(session.tab.name)}“ bezahlen</h2>
      <div class="muted">${cents ? 'Erst kassieren, dann hier antippen, wie bezahlt wurde.' : 'Auf dem Deckel steht nichts – er wird einfach geschlossen.'}</div>
      <div class="amount">${euro(cents)}</div>
      <div class="paybtns">
        ${cents ? `<button class="btn primary" data-pay="bar">Bar bezahlt</button><button class="btn" data-pay="karte">Mit Karte bezahlt</button>`
          : '<button class="btn primary" data-pay="bar">Deckel schließen</button>'}
      </div>
      <div style="display:flex;justify-content:center;margin-top:12px"><button class="btn ghost" id="pCancel">Abbrechen</button></div>`);
    $('pCancel').onclick = closeDialog;
    $('dialog').onclick = async e => {
      const b = e.target.closest('[data-pay]'); if (!b) return;
      b.disabled = true;
      try {
        const r = await api('api/tablet/tab/pay', { token: session.token, method: b.dataset.pay });
        $('dialog').onclick = null;
        $('dialog').innerHTML = `<div class="done"><div class="big">✓</div><h2>${r.cents ? 'Bezahlt – danke!' : 'Deckel geschlossen'}</h2>
          <div class="total">${euro(r.cents)}</div>
          ${r.cents ? `<div class="${r.method === 'bar' ? 'cashhint' : 'freehint'}">${r.method === 'bar' ? `Bitte ${euro(r.cents)} bar in die Kasse` : 'Mit Karte bezahlt'}</div>` : ''}
          <div class="muted" style="margin-top:6px">Deckel „${esc(r.name)}“ ist geschlossen.</div>
          <div class="row"><button class="btn primary" id="okBtn">Fertig</button></div></div>`;
        session = null;
        const fin = () => { clearTimeout(fin.t); closeDialog(); backToStart(); };
        fin.t = setTimeout(fin, 15000);
        $('okBtn').onclick = fin;
      } catch (err) { b.disabled = false; toast(err.message, true); }
    };
  });

  $('evSearch').addEventListener('input', () => { evFilter = $('evSearch').value; renderEventList(); });
  $('evNames').addEventListener('click', e => {
    const b = e.target.closest('button[data-g]'); if (!b) return;
    const g = (state.event.guests || []).find(x => x.id === Number(b.dataset.g));
    if (g) chooseGuest(g);
  });
  async function chooseGuest(g) {
    const open = r => openBooking({ token: r.token, guest: r.guest, event: r.event, open: r.open_cents, private: r.private, mode: 'guest' });
    if (!g.hasPin) {
      try { open(await api('api/tablet/unlock', { guestId: g.id })); } catch (e) { toast(e.message, true); load(); }
      return;
    }
    const check = async pin => {
      try { const r = await api('api/tablet/unlock', { guestId: g.id, pin }); closeDialog(); open(r); return true; }
      catch (e) { check.lastError = e.message; return false; }
    };
    pinDialog(g.memberId ? lastFirst(g.name, g.kind) : g.name, 'Bitte deine PIN eingeben', check, { max: 8 });
  }

  /* Namen auf die Veranstaltungsliste setzen: Mitglied suchen oder frei eintragen */
  $('evAdd').addEventListener('click', () => {
    const people = state.members.filter(m => person(m.kind) || m.kind === 'mannschaft');
    const onList = new Set((state.event.guests || []).filter(g => g.memberId).map(g => g.memberId));
    openDialog(`<h2>Namen hinzufügen</h2>
      <div class="muted">Namen tippen und aus der Mitgliederliste wählen – oder als Gast frei eintragen.</div>
      <input class="big" id="gName" placeholder="z. B. Müller oder Opa Heinz" autocomplete="off" autocapitalize="words" maxlength="60">
      <div class="sugg" id="gSugg"></div>
      <div class="err" id="gErr"></div>
      <div style="display:flex;justify-content:flex-end;margin-top:6px"><button class="btn" id="gCancel">Abbrechen</button></div>`);
    const draw = () => {
      const t = $('gName').value.trim(), q = t.toLocaleLowerCase('de');
      const hits = q.length < 2 ? [] : people.filter(m => m.name.toLocaleLowerCase('de').includes(q))
        .sort(byName).slice(0, 7);
      const exact = hits.some(m => m.name.toLocaleLowerCase('de') === q);
      $('gSugg').innerHTML = hits.map(m => `<button data-m="${m.id}">${esc(lastFirst(m.name, m.kind))}<small>${onList.has(m.id) ? 'steht schon auf der Liste' : (m.kind === 'mannschaft' ? 'Mannschaft' : m.kind === 'nichtmitglied' ? 'Kein Mitglied' : 'Mitglied')}</small></button>`).join('') +
        (t.length >= 2 && !exact ? `<button class="free" data-free="1">„${esc(t)}“ als Gast eintragen<small>ohne Mitgliedskonto</small></button>` : '');
    };
    $('gName').oninput = () => { draw(); bumpIdle(); };
    setTimeout(() => $('gName').focus(), 50);
    $('gCancel').onclick = closeDialog;
    $('gSugg').onclick = async e => {
      const b = e.target.closest('button'); if (!b) return;
      const body = b.dataset.m ? { memberId: Number(b.dataset.m) } : { name: $('gName').value };
      try {
        const r = await api('api/tablet/event/guest', body);
        closeDialog();
        await load();
        if (r.needPin) { chooseGuest({ id: r.guest.id, name: r.guest.name, hasPin: true }); return; }
        openBooking({ token: r.token, guest: r.guest, event: r.event, open: r.open_cents, private: r.private, mode: 'guest' });
      } catch (err) { $('gErr').textContent = err.message; }
    };
  });

  $('eventBtn').addEventListener('click', async () => {
    try {
      const r = await api('api/tablet/unlock', { eventId: state.event.id });
      openBooking({ token: r.token, event: r.event, mode: 'event' });
    } catch (e) { toast(e.message, true); load(); }
  });

  /* ---------- Neu im Verein ---------- */
  $('newBtn').addEventListener('click', () => {
    openDialog(`<h2>Neu im Verein?</h2>
      <div class="muted">Trag dich mit Vor- und Nachnamen ein. Du kannst sofort buchen – der Vorstand bestätigt deinen Eintrag später.</div>
      <input class="big" id="nmName" placeholder="Vorname Nachname" autocomplete="off" autocapitalize="words" maxlength="60">
      <div class="err" id="nmErr"></div>
      <div class="row" style="display:flex;gap:10px;justify-content:flex-end;margin-top:10px">
        <button class="btn" id="nmCancel">Abbrechen</button><button class="btn primary" id="nmOk">Eintragen & buchen</button></div>`);
    setTimeout(() => $('nmName').focus(), 50);
    $('nmCancel').onclick = closeDialog;
    const go = async () => {
      try {
        const r = await api('api/tablet/member', { name: $('nmName').value });
        closeDialog();
        openBooking({ token: r.token, member: r.member, balance: r.balance, eventOpen: r.eventOpen_cents, private: r.private, mode: person(r.member.kind) ? 'mitglied' : r.member.kind });
        toast('Willkommen! Du stehst jetzt in der Liste.');
      } catch (e) { $('nmErr').textContent = e.message; }
    };
    $('nmOk').onclick = go;
    $('nmName').onkeydown = e => { if (e.key === 'Enter') go(); };
  });

  /* ---------- PIN ---------- */
  function pinDialog(title, sub, onDone, { allowEmpty = false, max = 6, ohne = null } = {}) {   // max 8 beim Entsperren: aus der Mitglieder-App übernommene PINs können länger sein
    let pin = '';
    const draw = (err = '') => {
      $('dialog').innerHTML = GKPin.pad(esc(title), esc(sub), pin.length)
        + (allowEmpty ? '<div style="text-align:center;margin-top:12px"><button class="btn small ghost" data-k="none">PIN entfernen</button></div>' : '')
        + (ohne ? '<div style="text-align:center;margin-top:12px"><button class="btn" data-k="ohne">Ohne PIN buchen</button><div class="muted" style="margin-top:6px;font-size:14px">Offener Betrag und Verlauf bleiben dabei verborgen.</div></div>' : '');
      $('perr').textContent = err;
    };
    draw();
    $('overlay').classList.remove('hidden'); pinWeg();
    $('dialog').onclick = async e => {
      const k = e.target.closest('[data-k]'); if (!k) return;
      const key = k.dataset.k;
      bumpIdle();
      if (key === 'x') { closeDialog(); return; }
      if (key === 'ohne') { await ohne(); return; }
      if (key === 'none') { const r = await onDone(''); if (r !== false) closeDialog(); return; }
      if (key === 'ok') {
        if (pin.length < 4) { draw('Mindestens 4 Ziffern.'); return; }
        const r = await onDone(pin);
        if (r === false) { pin = ''; draw(onDone.lastError || 'PIN falsch.'); } else closeDialog();
        return;
      }
      if (key === 'del') pin = pin.slice(0, -1); else if (pin.length < max) pin += key;
      draw();
    };
  }
  /* PIN-Fenster vor der Anmeldung: weggegangen, ohne etwas einzugeben → schließt nach derselben Zeit wie die Buchungsseite */
  let pinT = 0;
  function pinWeg() { clearTimeout(pinT); if (!session) pinT = setTimeout(() => { if (!session && $('dots')) closeDialog(); }, IDLE_MS); }
  /** Fenster öffnen – setzt immer auch einen Klick-Handler des vorigen Fensters zurück */
  function openDialog(html) { $('dialog').onclick = null; $('dialog').innerHTML = html; $('overlay').classList.remove('hidden'); }
  function closeDialog() { $('overlay').classList.add('hidden'); $('dialog').onclick = null; $('dialog').innerHTML = ''; }

  async function chooseMember(m) {
    if (!m.hasPin) {
      try {
        const r = await api('api/tablet/unlock', { memberId: m.id });
        if (r.ohnePin) { chooseMember({ ...m, hasPin: true, offen: true }); return; }
        openBooking({ token: r.token, member: r.member, balance: r.balance, eventOpen: r.eventOpen_cents, private: r.private, mode: person(r.member.kind) ? 'mitglied' : r.member.kind });
        if (person(r.member.kind)) askFirstPin();   // PIN ist eine Zentralfunktion – beim ersten Mal festlegen lassen
      } catch (e) {
        if (e.status === 401 && !e.gate) { chooseMember({ ...m, hasPin: true }); return; }   // PIN eben erst in der App festgelegt, die Liste hier ist noch vom alten Stand
        toast(e.message, true);
      }
      return;
    }
    const check = async pin => {
      try {
        const r = await api('api/tablet/unlock', { memberId: m.id, pin });
        closeDialog();
        openBooking({ token: r.token, member: r.member, balance: r.balance, eventOpen: r.eventOpen_cents, private: r.private, mode: person(r.member.kind) ? 'mitglied' : r.member.kind });
        return true;
      } catch (e) { check.lastError = e.message; return false; }
    };
    // „Andere dürfen für mich buchen“: Das Mitglied hat erlaubt, dass man ohne PIN für es bucht (ohne Einsicht)
    const ohne = m.offen ? async () => {
      try {
        const r = await api('api/tablet/unlock', { memberId: m.id });
        closeDialog();
        openBooking({ token: r.token, member: r.member, private: false, ohnePin: true, mode: 'mitglied' });
      } catch (e) {
        if (e.status === 401 && !e.gate) { chooseMember({ ...m, offen: false }); return; }   // Schalter inzwischen aus: nur noch mit PIN
        closeDialog(); toast(e.message, true);
      }
    } : null;
    pinDialog(lastFirst(m.name, m.kind), m.offen ? 'PIN eingeben – oder ohne PIN buchen' : 'Bitte deine PIN eingeben', check, { max: 8, ohne });
  }

  /* ---------- Buchen ---------- */
  function openBooking(s) {
    session = s;
    cart = new Map(); customs = [];
    $('start').classList.add('hidden');
    $('booking').classList.remove('hidden');
    document.body.classList.add('bookmode');
    const isEvent = s.mode === 'event', isGuest = s.mode === 'guest', isTab = s.mode === 'tab';
    $('whoName').textContent = isTab ? 'Deckel: ' + s.tab.name : isEvent ? 'Barverkauf · ' + s.event.name
      : isGuest ? (s.guest.memberId ? lastFirst(s.guest.name) : s.guest.name)
      : person(s.member.kind) ? lastFirst(s.member.name) : s.member.name;
    $('cancelBtn').textContent = isTab || isEvent ? 'Zurück' : 'Zurück zur Übersicht';
    const whoN = isEvent ? s.event.name : isTab ? s.tab.name : isGuest ? s.guest.name : s.member.name;
    $('whoAv').innerHTML = isEvent ? '€' : initials(whoN);
    const note = $('whoNote');
    note.className = 'note';
    if (isTab) { note.textContent = 'Wird auf den Deckel angeschrieben' + (s.open ? ` · bisher offen: ${euro(s.open)}` : '') + ' · bezahlt wird vor der Heimfahrt'; note.classList.add('cash'); }
    else if (isEvent) { note.textContent = 'Barverkauf ohne Namen – bitte direkt bar bezahlen.'; note.classList.add('cash'); }
    else if (isGuest) { note.textContent = `Wird auf der Liste „${s.event.name}“ angeschrieben` + (s.private && s.open ? ` · bisher offen: ${euro(s.open)}` : '') + ' · bezahlt wird am Ende'; note.classList.add('cash'); }
    else if (s.mode === 'verein') { note.textContent = 'Kostenfrei – wird gezählt, aber niemandem berechnet.'; note.classList.add('free'); }
    else if (s.mode === 'gast') { note.textContent = 'Gast – bitte direkt bar bezahlen.'; note.classList.add('cash'); }
    else if (s.ohnePin) note.textContent = 'Ohne PIN gebucht – das Mitglied hat das erlaubt · offener Betrag und Verlauf bleiben verborgen';
    else note.textContent = (s.private ? `offen ${euro(s.balance.cents)} · ` : '') + 'antippen = 1 Stück'
      + (s.member.pending ? ' · neu – wird vom Vorstand bestätigt' : '') + (!s.private && s.mode === 'mitglied' ? ' · mit eigener PIN siehst du hier deinen offenen Betrag' : '');
    // Datenschutz: Konto/Liste nur, wenn das Konto mit PIN geschützt ist
    const own = Boolean(s.private) && (s.mode === 'mitglied' || s.mode === 'mannschaft' || isGuest);
    $('accBtn').classList.toggle('hidden', !own);
    $('accBtn').textContent = 'Mein Konto';
    if (isGuest) $('accBtn').classList.add('hidden');      // Liste steht direkt rechts
    $('tabBox').classList.toggle('hidden', !isGuest && !isTab);
    $('tabHead').textContent = isTab ? 'Bisher auf dem Deckel' : 'Bisher auf der Liste';
    $('payBtn').classList.toggle('hidden', !isTab || Boolean(state.nurAnschreiben && s.open));   // „Nur anschreiben“: kein Bezahlen am Tablet, leeren Deckel nur schließen
    if (isGuest || isTab) loadTab();
    $('pinBtn').classList.toggle('hidden', s.mode !== 'mitglied' || Boolean(s.ohnePin));
    $('offenBtn').classList.toggle('hidden', s.mode !== 'mitglied' || Boolean(s.ohnePin) || !(s.member && s.member.hasPin));
    $('pinBtn').textContent = s.member && s.member.hasPin ? 'PIN ändern' : 'PIN festlegen';
    renderArticles();
    renderCart();
    window.scrollTo(0, 0);
    bumpIdle();
  }

  const articles = () => (state.event ? state.event.articles : state.articles);

  /* Veranstaltung: was steht bisher auf der Liste dieses Namens (für das Thekenpersonal) */
  async function loadTab() {
    try {
      const r = await api('api/tablet/account?token=' + encodeURIComponent(session.token));
      const st = x => x.transferred_at ? 'übernommen' : x.payment_id ? (x.method === 'karte' ? 'Karte' : 'bar') : '';
      $('tabList').innerHTML = r.rows.map(x => `<li class="${x.payment_id || x.transferred_at ? 'paid' : ''}"><span class="q">${x.qty}×</span><span>${esc(x.name)}${st(x) ? ` <small>(${st(x)})</small>` : ''}</span><span class="t">${euro(x.total_cents)}</span></li>`).join('')
        || '<li class="empty" style="display:block">Noch nichts angeschrieben.</li>';
      $('tabSum').textContent = euro(r.open_cents);
      if (session && session.mode === 'tab') { session.open = r.open_cents; $('payBtn').textContent = r.open_cents ? `Bezahlen: ${euro(r.open_cents)}` : 'Deckel schließen'; $('payBtn').classList.toggle('hidden', Boolean(state.nurAnschreiben && r.open_cents)); }
    } catch (e) { $('tabBox').classList.add('hidden'); }
  }

  // Zuletzt gezeichnete Artikelkacheln (ohne Auswahl): Öffnet das nächste Mitglied dieselben Artikel, bleiben Kacheln, Bilder und
  // Anordnung stehen und nur die Auswahl wird abgeglichen – der Neuaufbau samt Anordnungssuche kostete auf einem langsamen Tablet
  // bei jedem Namen spürbar Zeit (2026.11, Tablet-Verkauf-Tempo)
  let catsHtml = '';
  function renderArticles() {
    const cats = [];
    for (const a of articles()) {
      let c = cats.find(x => x.name === a.category);
      if (!c) { c = { name: a.category, items: [] }; cats.push(c); }
      c.items.push(a);
    }
    const free = session && session.mode !== 'verein';
    // kleine Kategorien (Snacks, Bälle, Kaffee …) nebeneinander, damit alles auf einen Blick passt
    const html = '<div class="cats-flow">' + cats.map(c => `
      <div class="cat" data-n="${c.items.length}"><h3>${esc(c.name)}</h3><div class="arts">
        ${c.items.map(a => {
          const nm = splitSize(a.name);
          return `<button data-a="${a.id}" class="${a.soldOut ? 'out' : ''}" aria-label="${esc(a.name)}, ${euro(a.price_cents)}">
            <span class="ti ${a.image ? 'img' : ''}" style="${tileStyle(a)}">${artInner(a, 28)}</span>
            <span class="tx"><b>${esc(nm.name)}</b><span class="sub">${nm.size ? esc(nm.size) + ' · ' : ''}<span class="num">${euro(a.price_cents)}</span></span></span></button>`;
        }).join('')}
      </div></div>`).join('') +
      (free ? `<div class="cat" data-n="1"><h3>Sonstiges</h3><div class="arts">
        <button data-custom="1" class="custom"><span class="ti" style="--ib:transparent;--if:var(--muted)">${window.ArtIcons ? ArtIcons.svg('muenze', 28) : '€'}</span>
        <span class="tx"><b>Freier Betrag</b><span class="sub">z. B. Essen</span></span></button></div></div>` : '') + '</div>';
    if (html !== catsHtml || !$('cats').firstChild) {
      $('cats').innerHTML = html; catsHtml = html;
      // schon geladene und entpackte Bilder (preloadImages) selbst einsetzen: erscheinen im ersten Bild statt nach und nach
      $('cats').querySelectorAll('.ti img').forEach(img => { const k = imgKeep.get(img.getAttribute('src')); if (k && k.complete && k.naturalWidth) img.replaceWith(k); });
    }
    const byId = new Map(articles().map(a => [a.id, a]));
    $('cats').querySelectorAll('button[data-a]').forEach(b => syncTile(b, byId.get(Number(b.dataset.a))));
    updateCustomTile();
    layoutCats();
  }

  /** Spaltenzahl und Kachelbreite aus der verfügbaren Breite berechnen – alle Kacheln exakt gleich breit.
   *  Ziel: jeder Name vollständig lesbar (bis 3 Zeilen) UND kein Scrollen. Probiert Kachelhöhe (normal → flacher)
   *  und Mindestbreite (mehr Spalten → breitere Kacheln) durch und nimmt die erste Kombination, die beides schafft –
   *  sonst die mit den wenigsten gekürzten Namen ohne Scrollen. */
  function layoutCats() {
    const flow = $('cats').querySelector('.cats-flow'); if (!flow) return;
    const W = flow.clientWidth; if (!W) return;
    const gap = parseFloat(getComputedStyle(flow).getPropertyValue('--gap')) || 8;
    const box = $('bkMain');
    const names = [...flow.querySelectorAll('.arts .tx b')];
    const cats = [...flow.querySelectorAll('.cat')];
    /* Packen wie Tetris auf einem festen Raster: Spalten = Kachelbreite, Zeilen = „Band“ (Überschrift + eine Kachelreihe).
       Große Kategorien werden ausgeglichen verteilt (7 Artikel bei 6 Spalten → 4 + 3 statt 6 + 1), kleine rücken in Lücken
       neben andere. Jede Kategorie landet am höchsten freien Platz, bei Gleichstand möglichst links – so bleibt die
       Reihenfolge weitgehend erhalten und alle Überschriften und Kacheln fluchten waagerecht und senkrecht. */
    const apply = (tmin, dens, packed = true, extra = 0) => {
      flow.style.removeProperty('--th');
      const cols = Math.max(1, Math.floor((W + gap) / (tmin + gap)));
      const tw = Math.floor(((W - (cols - 1) * gap) / cols) * 100) / 100 - 0.01;
      flow.classList.remove('xxl', 'xl', 'd1', 'd2', 'd3', 'd4', 'd5', 'packed'); if (dens) flow.classList.add(dens);
      flow.style.setProperty('--tw', tw + 'px');
      if (!packed || cols === 1) {   // klassisch: jede Kategorie in Lesereihenfolge, so breit wie möglich (bei nur einer Spalte gibt es nichts zu packen, das Raster ließe dort nur Lücken)
        flow.style.height = '';
        cats.forEach(c => { c.style.left = c.style.top = ''; c.style.setProperty('--span', Math.min(cols, Number(c.dataset.n) || 1)); });
        return;
      }
      flow.classList.add('packed');
      const cs = getComputedStyle(flow);
      const th = (parseFloat(cs.getPropertyValue('--th')) || 60) + extra, rg = parseFloat(cs.rowGap) || 12;
      if (extra) flow.style.setProperty('--th', th + 'px');
      const head = 22;                       // Überschrift (16 px) + Abstand (6 px)
      const band = head + th + rg;           // Höhe einer Rasterzeile
      flow.style.setProperty('--brg', (band - th) + 'px');
      // mehrere Anordnungen durchspielen (eingestellte Reihenfolge / große Kategorien zuerst, große Kategorien
      // ausgeglichen oder volle Breite) und die mit den wenigsten Zeilen nehmen – bei Gleichstand die gewohnte Reihenfolge
      const place = (order, balanced) => {
        const grid = [], pos = new Map();
        const free = (x, y, w, r) => { for (let yy = y; yy < y + r; yy++) for (let xx = x; xx < x + w; xx++) if (grid[yy] && grid[yy][xx]) return false; return true; };
        let rows = 0;
        for (const c of order) {
          const n = Number(c.dataset.n) || 1;
          const r = Math.ceil(n / cols), w = balanced ? Math.min(cols, Math.ceil(n / r)) : Math.min(cols, n);
          const rr = Math.ceil(n / w);
          let px = 0, py = 0;
          search: for (let y = 0; ; y++) for (let x = 0; x + w <= cols; x++) if (free(x, y, w, rr)) { px = x; py = y; break search; }
          for (let yy = py; yy < py + rr; yy++) { grid[yy] = grid[yy] || []; for (let xx = px; xx < px + w; xx++) grid[yy][xx] = 1; }
          rows = Math.max(rows, py + rr);
          pos.set(c, { x: px, y: py, w });
        }
        return { rows, pos };
      };
      const bySize = [...cats].sort((a, b) => (Number(b.dataset.n) || 1) - (Number(a.dataset.n) || 1));
      let plan = null;
      for (const [order, balanced] of [[cats, true], [cats, false], [bySize, true], [bySize, false]]) {
        const p = place(order, balanced);
        if (!plan || p.rows < plan.rows) plan = p;
      }
      for (const c of cats) {
        const p = plan.pos.get(c);
        c.style.setProperty('--span', p.w);
        c.style.left = (p.x * (tw + gap)) + 'px';
        c.style.top = (p.y * band) + 'px';
      }
      const rows = plan.rows;
      flow.dataset.rows = rows;
      flow.style.height = (rows * band - rg) + 'px';
    };
    // Dieselben Kacheln auf demselben Platz wie beim letzten Mal: gemerkte Anordnung nehmen statt neu zu suchen
    // (jeder Suchdurchgang ist ein vollständiges Layout aller Kacheln)
    const keyNow = () => `${flow.clientWidth}|${box ? box.clientWidth + 'x' + box.clientHeight : ''}|${document.fonts ? document.fonts.status : ''}`;
    const key = keyNow(), sig = hashStr(catsHtml) + '/' + (layoutCats.css = layoutCats.css || hashStr([...document.querySelectorAll('style')].map(x => x.textContent).join('')));
    if (layoutCats.memo && layoutCats.memo.sig === sig && layoutCats.memo.keys.includes(key)) {
      if (layoutCats.flow !== flow) { const m = layoutCats.memo; apply(m.tmin, m.dens, m.packed, m.extra); layoutCats.flow = flow; }
      return;
    }
    // gekürzt = mehr Zeilen als erlaubt ODER ein Wort passt nicht in eine Zeile (sonst bricht der Browser mitten im Wort um)
    const ctx2d = (layoutCats.cv = layoutCats.cv || document.createElement('canvas')).getContext('2d');
    // Alle Namen teilen dieselbe Schrift (eine Regel in index.html): Schrift einmal je Durchgang lesen und die Wortbreiten je Schrift merken –
    // bei vielen Artikeln (400 und mehr) kostete das Auslesen jedes Namens in jedem der bis zu 80 Durchgänge mehrere Sekunden
    const widthOf = new Map();
    let font = '';
    const wordTooLong = b => {
      const key = font + '|' + b.textContent;
      let w = widthOf.get(key);
      if (w === undefined) { ctx2d.font = font; w = Math.max(...b.textContent.split(/\s+/).map(x => ctx2d.measureText(x).width)); widthOf.set(key, w); }
      return w > b.clientWidth + 0.5;
    };
    const measure = () => {
      if (names.length) { const cs = getComputedStyle(names[0]); font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`; }
      return {
        scroll: box ? Math.max(0, box.scrollHeight - box.clientHeight - 1) : 0,
        cut: names.filter(b => b.scrollHeight > b.clientHeight + 1 || b.scrollWidth > b.clientWidth + 1 || wordTooLong(b)).length,
      };
    };
    // Auch über ein Neuladen der Seite hinweg (Wechsel zwischen den Reitern des Tablets): Ergebnis mit Fingerabdruck der Kacheln und des Stils
    // im Gerät gemerkt – vor der Übernahme einmal nachgemessen (Scrollen und gekürzte Namen wie damals), sonst wird neu gesucht
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) || 'null'); } catch (e) { saved = null; }
    if (saved && saved.sig === sig && Array.isArray(saved.keys) && saved.keys.includes(key)) {
      apply(saved.tmin, saved.dens, saved.packed, saved.extra);
      const m = measure();
      if (m.scroll === saved.scroll && m.cut === saved.cut) { layoutCats.memo = saved; layoutCats.flow = flow; return; }
    }
    let best = null;
    const DENS = ['xxl', 'xl', '', 'd1', 'd2', 'd3', 'd4', 'd5'], TMIN = [150, 170, 190, 215, 240];
    // Sehr lange Artikellisten (ab 80) scrollen auf jedem Tablet: dort zählt die kleinste Scrollhöhe, und die liefern die dichtesten Stufen –
    // die übrigen Durchgänge (je ein vollständiges Layout aller Kacheln, bei 400 Artikeln rund 8 s auf einem langsamen Tablet) entfallen
    outer: for (let d = names.length > 80 ? DENS.length - 2 : 0; d < DENS.length; d++) {
      for (const tmin of TMIN) {
        for (const packed of [true, false]) {
          apply(tmin, DENS[d], packed);
          const m = measure();
          const score = (m.scroll ? 1e6 + m.scroll * 1000 : 0) + m.cut * 100 + d * 10 + TMIN.indexOf(tmin) + (packed ? 0 : 0.5);
          if (!best || score < best.score) best = { score, tmin, dens: DENS[d], packed };
          if (!m.scroll && !m.cut) break outer;
        }
      }
    }
    apply(best.tmin, best.dens, best.packed);
    let extra = 0;
    // übrigen Platz nach unten auf die Kachelhöhe verteilen (größere, leichter zu treffende Kacheln), höchstens +16 px
    if (best.packed && box) {
      const spare = box.getBoundingClientRect().bottom - (parseFloat(getComputedStyle(box).paddingBottom) || 0) - flow.getBoundingClientRect().bottom - 2;
      const rows = Number(flow.dataset.rows) || 1;
      const add = Math.min(16, Math.floor(spare / rows));
      if (add > 2) { apply(best.tmin, best.dens, true, add); if (measure().scroll) apply(best.tmin, best.dens, true); else extra = add; }
    }
    // Schlüssel vor und nach der Anordnung merken (eine Scrollleiste kann die Breite ändern)
    const fin = measure();
    const memo = { sig, keys: [...new Set([key, keyNow()])], tmin: best.tmin, dens: best.dens, packed: best.packed, extra, scroll: fin.scroll, cut: fin.cut };
    layoutCats.memo = memo; layoutCats.flow = flow;
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(memo)); } catch (e) { /* ohne Speicher: nur bis zum Neuladen gemerkt */ }
  }
  const LAYOUT_KEY = 'cw.tablet.anordnung';
  /** kurzer Fingerabdruck eines Textes (FNV-1a) – für die gemerkte Anordnung */
  const hashStr = t => { let h = 0x811c9dc5; for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36) + ':' + t.length; };
  window.addEventListener('resize', () => { if (session) layoutCats(); });

  /* Freier Betrag: Ziffernblock wie an der Kasse (3-5-0 → 3,50 €) */
  function amountDialog() {
    let digits = '', note = '';
    const chips = ['Essen', 'Kuchen', 'Startgeld', 'Spende', 'Sonstiges'];
    const draw = (err = '') => {
      const cents = Number(digits || '0');
      $('dialog').innerHTML = `<h2>Betrag eingeben</h2><div class="muted">Für alles, was nicht auf der Liste steht.</div>
        <div class="amount">${euro(cents)}</div>
        <div class="chips">${chips.map(c => `<button data-c="${c}" class="${note === c ? 'on' : ''}">${c}</button>`).join('')}</div>
        <div class="pad">
          ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-k="${n}">${n}</button>`).join('')}
          <button class="fn" data-k="del" aria-label="Letzte Ziffer löschen">⌫</button><button data-k="0">0</button><button class="fn" data-k="00">00</button>
        </div>
        <div class="err">${esc(err)}</div>
        <div style="display:flex;gap:10px;justify-content:flex-end"><button class="btn" data-k="x">Abbrechen</button><button class="btn primary" data-k="ok">Hinzufügen</button></div>`;
    };
    draw();
    $('overlay').classList.remove('hidden');
    $('dialog').onclick = e => {
      bumpIdle();
      const c = e.target.closest('[data-c]');
      if (c) { note = note === c.dataset.c ? '' : c.dataset.c; draw(); return; }
      const k = e.target.closest('[data-k]'); if (!k) return;
      const key = k.dataset.k;
      if (key === 'x') { closeDialog(); return; }
      if (key === 'del') digits = digits.slice(0, -1);
      else if (key === 'ok') {
        const cents = Number(digits || '0');
        if (cents < 10) { draw('Bitte einen Betrag eingeben.'); return; }
        if (cents > 50000) { draw('Höchstens 500 €.'); return; }
        customs.push({ cents, note });
        closeDialog(); updateCustomTile(); renderCart(); return;
      } else if (digits.length < 5) digits = (digits + key).replace(/^0+/, '').slice(0, 5);
      draw();
    };
  }

  /* Nach einer Mengenänderung nur die betroffene Kachel anpassen (Haken, Zahl, Vorlesetext) – kein Neuaufbau der Seite
     und keine neue Anordnung der Kacheln. So bleibt schnelles Tippen flüssig, auch auf älteren Tablets. */
  function setBadge(ti, n) {
    let bd = ti.querySelector('.badge');
    if (n && !bd) { bd = document.createElement('span'); bd.className = 'badge'; ti.appendChild(bd); }
    if (n) bd.textContent = n; else if (bd) bd.remove();
  }
  function syncTile(b, a) {
    if (!a) return;
    const q = cart.get(a.id) || 0;
    b.classList.toggle('sel', q > 0);
    const label = `${a.name}, ${euro(a.price_cents)}${q ? ', ausgewählt: ' + q : ''}`;
    if (b.getAttribute('aria-label') !== label) b.setAttribute('aria-label', label);
    setBadge(b.querySelector('.ti'), q);
  }
  function updateTile(id) {
    const b = $('cats').querySelector(`button[data-a="${id}"]`), a = articles().find(x => x.id === id);
    if (!b || !a) { renderArticles(); return; }
    syncTile(b, a);
  }
  function updateCustomTile() {
    const b = $('cats').querySelector('button[data-custom]'); if (!b) return;
    b.classList.toggle('sel', customs.length > 0);
    setBadge(b.querySelector('.ti'), customs.length);
  }

  function renderCart() {
    bookReqId = null;                                   // Warenkorb hat sich geändert → nächstes Absenden ist eine neue Anfrage
    const items = [...cart.entries()].map(([id, q]) => ({ a: articles().find(x => x.id === id), q })).filter(x => x.a);
    $('cartList').innerHTML = (items.length || customs.length)
      ? items.map(({ a, q }) => { const nm = splitSize(a.name); return `<li><b class="nm">${esc(nm.name)}</b><span class="sb" title="${q} × ${euro(a.price_cents)}">${nm.size ? esc(nm.size) : euro(a.price_cents)}</span>
          <span class="st"><button data-m="${a.id}" aria-label="${esc(a.name)} weniger">−</button><b>${q}</b><button data-p="${a.id}" aria-label="${esc(a.name)} mehr">+</button></span>
          <b class="ls">${euro(a.price_cents * q)}</b></li>`; }).join('') +
        customs.map((c, i) => `<li><b class="nm">Freier Betrag</b><span class="sb">${c.note ? esc(c.note) : 'ohne Angabe'}</span>
          <span class="st"><span></span><b>1</b><button data-cx="${i}" aria-label="entfernen">✕</button></span><b class="ls">${euro(c.cents)}</b></li>`).join('')
      : '<li class="empty">Artikel antippen,<br>um sie hinzuzufügen.</li>';
    const sum = items.reduce((s, { a, q }) => s + a.price_cents * q, 0) + customs.reduce((s, c) => s + c.cents, 0);
    $('cartSum').textContent = session && session.mode === 'verein' ? '0,00 €' : euro(sum);
    const n = items.reduce((s, x) => s + x.q, 0) + customs.length;
    $('cartCount').textContent = n ? (n === 1 ? '1 Artikel' : `${n} Artikel`) : '';
    $('bookBtn').disabled = !n;
    $('clearBtn').disabled = !n;
    const md = session && session.mode;
    $('bookBtn').textContent = md === 'guest' || md === 'tab' ? 'Anschreiben' : md === 'verein' ? 'Kostenfrei buchen' : md === 'gast' ? 'Bar bezahlt – buchen'
      : md === 'event' ? 'Bar kassiert – buchen' : md === 'mannschaft' ? 'Auf das Mannschaftskonto' : 'Auf mein Konto buchen';
    $('cbN').textContent = $('cartCount').textContent; $('cbS').textContent = $('cartSum').textContent; $('cbGo').textContent = $('bookBtn').textContent; cartBar();
  }
  /* Schmale Tablets im Hochformat und Handys: die Auswahl steht unter den Artikeln. Solange ihr Buchen-Knopf nicht im Bild ist, bleiben Summe und Knopf unten fest sichtbar. */
  let knopfDa = true;
  const cartBar = () => $('cartBar').classList.toggle('hidden', knopfDa || !session || $('bookBtn').disabled);
  if (window.IntersectionObserver) new IntersectionObserver(es => { knopfDa = es[es.length - 1].isIntersecting; cartBar(); }, { threshold: .9 }).observe($('bookBtn'));
  $('cbGo').addEventListener('click', () => $('bookBtn').click());
  $('clearBtn').addEventListener('click', () => { cart = new Map(); customs = []; renderArticles(); renderCart(); bumpIdle(); });

  $('cats').addEventListener('click', e => {
    if (e.target.closest('button[data-custom]')) { amountDialog(); return; }
    const b = e.target.closest('button[data-a]'); if (!b) return;
    const id = Number(b.dataset.a);
    cart.set(id, Math.min(99, (cart.get(id) || 0) + 1));
    updateTile(id); renderCart(); bumpIdle();
  });
  $('cartList').addEventListener('click', e => {
    const cx = e.target.closest('[data-cx]');
    if (cx) { customs.splice(Number(cx.dataset.cx), 1); updateCustomTile(); renderCart(); bumpIdle(); return; }
    const p = e.target.closest('[data-p]'), m = e.target.closest('[data-m]');
    if (!p && !m) return;
    const id = Number((p || m).dataset[p ? 'p' : 'm']);
    if (p) cart.set(id, Math.min(99, cart.get(id) + 1));
    else { const q = cart.get(id) - 1; if (q > 0) cart.set(id, q); else cart.delete(id); }
    updateTile(id); renderCart(); bumpIdle();
  });

  $('cancelBtn').addEventListener('click', () => backToStart());

  async function doBook() {
    const items = [...cart.entries()].map(([articleId, qty]) => ({ articleId, qty }))
      .concat(customs.map(c => ({ custom: true, cents: c.cents, note: c.note })));
    if (!items.length) return;
    const btns = [$('bookBtn')];
    btns.forEach(b => { b.disabled = true; });
    if (!bookReqId) bookReqId = newReqId();           // bleibt bei einem erneuten Versuch desselben Warenkorbs gleich
    try {
      const r = await api('api/tablet/book', { token: session.token, items, requestId: bookReqId });
      bookReqId = null;
      showDone(r);
    } catch (e) {
      toast(e.message, true);
      if (e.status && e.status !== 401 && e.status < 500) bookReqId = null;   // fachlich abgelehnt → nächster Versuch ist eine neue Anfrage
      if (e.status === 401) backToStart(); else btns.forEach(b => { b.disabled = false; });
    }
  }
  $('bookBtn').addEventListener('click', () => doBook());

  function showDone(r) {
    const ids = r.bookings.map(b => b.id);
    const listTotal = r.bookings.reduce((s, b) => s + b.list_cents, 0);
    let hint = '';
    if (r.tab) hint = `<div class="freehint" style="background:var(--amber-soft);color:var(--amber)">Auf den Deckel „${esc(r.tab.name)}“ angeschrieben – jetzt offen: ${euro(r.open_cents || 0)}<br><span style="font-weight:400">Bezahlt wird vor der Heimfahrt – dann den Deckel antippen und „Bezahlen“.</span></div>`;
    else if (r.kind === 'event' && r.paid_cash === 0) hint = `<div class="freehint" style="background:var(--amber-soft);color:var(--amber)">Angeschrieben auf der Liste „${esc(r.event || '')}“${r.private ? ` – jetzt offen: ${euro(r.open_cents || 0)}` : ''}${state.nurAnschreiben ? '' : '<br><span style="font-weight:400">Bezahlt wird am Ende bar oder mit Karte.</span>'}</div>`;
    else if (r.kind === 'gast' || r.kind === 'event') hint = `<div class="cashhint">Bitte ${euro(r.total_cents)} bar in die Kasse</div>`;
    else if (r.kind === 'verein') hint = `<div class="freehint">Kostenfrei gebucht (Wert ${euro(listTotal)})</div>`;
    else hint = r.private ? `<div class="muted">Neuer offener Betrag: <b>${euro(r.balance.cents)}</b></div>` : (session && session.ohnePin ? `<div class="muted">Auf das Konto von ${esc(lastFirst(session.member.name))} gebucht.</div>` : '<div class="muted">Auf dein Konto gebucht.</div>');
    openDialog(`<div class="done">
      <div class="big">✓</div><h2>Gebucht!</h2>
      <ul>${r.bookings.map(b => `<li>${b.qty > 1 || !/^Betrag/.test(b.name) ? b.qty + ' × ' : ''}${esc(b.name)}</li>`).join('')}</ul>
      <div class="total">${r.kind === 'verein' ? '0,00 €' : euro(r.total_cents)}</div>
      ${hint}
      <div class="row">
        ${r.kind === 'event' ? '' : '<button class="btn danger" id="undoBtn">Rückgängig</button>'}
        <button class="btn primary" id="okBtn">Fertig</button>
      </div>
      <div class="muted" id="countdown" style="margin-top:10px"></div></div>`);
    let left = DONE_MS / 1000;
    const cd = () => { $('countdown') && ($('countdown').textContent = `Schließt automatisch in ${left} s`); };
    cd();
    clearInterval(showDone.iv);
    showDone.iv = setInterval(() => { left--; cd(); if (left <= 0) finish(); }, 1000);
    const finish = () => { clearInterval(showDone.iv); closeDialog(); backToStart(); };
    $('okBtn').onclick = finish;
    if ($('undoBtn')) $('undoBtn').onclick = async () => {
      try {
        await api('api/tablet/undo', { token: session.token, bookingIds: ids });
        clearInterval(showDone.iv);
        closeDialog();
        toast('Buchung zurückgenommen – jetzt die Auswahl ändern oder „Zurück zur Übersicht“.');
        if (session.mode === 'guest') load();
        if (session.mode === 'guest' || session.mode === 'tab') loadTab();
        renderArticles(); renderCart(); bumpIdle();
      } catch (e) { toast(e.message, true); }
    };
    stopIdle();
  }

  /* ---------- Mein Konto / PIN ---------- */
  $('accBtn').addEventListener('click', async () => {
    try {
      const r = await api('api/tablet/account?token=' + encodeURIComponent(session.token));
      const when = x => new Date(x.created_at.replace(' ', 'T')).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
      if (session.mode === 'guest') {
        const st = x => x.transferred_at ? 'auf Konto übernommen' : x.payment_id ? (x.method === 'karte' ? 'mit Karte bezahlt' : 'bar bezahlt') : 'offen';
        openDialog(`<h2>Meine Liste</h2><div class="muted">${esc(r.guest.name)} · ${esc(r.event)}</div>
          <div class="amount sm">${euro(r.open_cents)}<small>offen</small></div>
          <table class="acc">${r.rows.map(x => `<tr><td>${when(x)}</td><td>${x.qty} × ${esc(x.name)}<br><span class="muted" style="font-size:13px">${st(x)}</span></td><td class="r">${euro(x.total_cents)}</td></tr>`).join('') || '<tr><td>Noch nichts angeschrieben.</td></tr>'}</table>
          <div style="margin-top:16px;text-align:right"><button class="btn primary" id="closeAcc">Schließen</button></div>`);
        $('closeAcc').onclick = closeDialog;
        bumpIdle();
        return;
      }
      openDialog(`<h2>Mein Konto</h2>
        <div class="muted">${r.lastSettled ? 'zuletzt abgerechnet am ' + new Date(r.lastSettled.replace(' ', 'T')).toLocaleDateString('de-DE') : 'noch nicht abgerechnet'}</div>
        <div class="amount sm">${euro(r.balance.cents)}<small>offen</small></div>
        ${r.eventOpen_cents ? `<div class="muted" style="margin:-4px 0 10px">+ ${euro(r.eventOpen_cents)} auf einer Veranstaltungsliste noch offen</div>` : ''}
        <table class="acc">${r.rows.map(x => `<tr><td>${new Date(x.created_at.replace(' ', 'T')).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</td>
          <td>${x.qty} × ${esc(x.name)}${x.event ? `<br><span class="muted" style="font-size:13px">${esc(x.event)}${x.kind === 'event' ? ' · Veranstaltungsliste' : (x.transferred_at ? ' · übernommen' : '')}</span>` : ''}</td><td class="r">${euro(x.total_cents)}</td></tr>`).join('') || '<tr><td>Noch keine Buchungen.</td></tr>'}</table>
        <div style="margin-top:16px;text-align:right"><button class="btn primary" id="closeAcc">Schließen</button></div>`);
      $('closeAcc').onclick = closeDialog;
      bumpIdle();
    } catch (e) { toast(e.message, true); if (e.status === 401) backToStart(); }
  });

  /* ---------- PIN (zentral: Verkauf, Platzbuchung, Helferdienste) ---------- */
  function afterPin() {
    session.member.hasPin = true; session.private = true;
    $('accBtn').classList.toggle('hidden', false);
    $('pinBtn').textContent = 'PIN ändern';
    load();
  }
  /** neue PIN zweimal eingeben und speichern (cur = bisherige PIN, leer beim ersten Mal) */
  function setNewPin(cur, sub) {
    pinDialog('Neue PIN', sub || '4 bis 6 Ziffern – gilt für Verkauf, Platzbuchung, Helferdienste und die Mitglieder-App', async pin1 => {
      closeDialog();
      setTimeout(() => pinDialog('PIN wiederholen', 'Zur Sicherheit noch einmal eingeben', async pin2 => {
        if (pin2 !== pin1) { closeDialog(); setTimeout(() => { toast('Die beiden PINs stimmen nicht überein – bitte noch einmal.', true); setNewPin(cur, sub); }, 0); return true; }
        try {
          await api('api/tablet/pin', { token: session.token, currentPin: cur, newPin: pin1 });
          afterPin();
          toast('PIN gespeichert – sie gilt ab jetzt im ganzen Vereinsheim. „Mein Konto“ ist jetzt sichtbar.');
          return true;
        } catch (e) { toast(e.message, true); return true; }
      }), 0);
      return true;
    });
  }
  /** erstes Mal ohne PIN: gleich zum Festlegen auffordern */
  function askFirstPin() {
    openDialog(`<h2>Kein PIN vergeben</h2><div class="muted" style="margin:6px 0 4px;line-height:1.5">Lege jetzt deine PIN fest. Sie schützt dein Konto und gilt für alles im Vereinsheim – Verkauf, Platzbuchung (Buchen und Stornieren nur mit PIN), Helferdienste und die Mitglieder-App.</div>
      <div class="pinchoice"><button class="btn" data-c="later">Später</button><button class="btn primary" data-c="set">PIN festlegen</button></div>`);
    $('dialog').onclick = e => {
      const c = e.target.closest('[data-c]'); if (!c) return;
      bumpIdle(); closeDialog();
      if (c.dataset.c === 'set') setTimeout(() => setNewPin(''), 0);
    };
  }
  /* „Andere dürfen für mich buchen“: nur das Mitglied selbst (Sitzung mit PIN), jederzeit wieder ausschaltbar */
  $('offenBtn').addEventListener('click', () => {
    const an = Boolean(session.member.offen);
    openDialog(`<h2>Andere dürfen für mich buchen</h2>
      <div class="muted" style="margin:6px 0 4px;line-height:1.5">Ist das eingeschaltet, kann jemand für dich buchen – zum Beispiel ein Getränk mitbringen –, ohne deine PIN zu kennen. Dein offener Betrag, dein Verlauf und deine PIN bleiben dabei verborgen. Du kannst es hier jederzeit wieder ausschalten.</div>
      <div class="pinchoice"><button class="btn" data-c="x">Abbrechen</button><button class="btn primary" data-c="${an ? 'aus' : 'an'}">${an ? 'Ausschalten' : 'Einschalten'}</button></div>`);
    $('dialog').onclick = async e => {
      const c = e.target.closest('[data-c]'); if (!c) return;
      bumpIdle(); closeDialog();
      if (c.dataset.c === 'x') return;
      try {
        const r = await api('api/tablet/offen', { token: session.token, an: c.dataset.c === 'an' });
        session.member.offen = r.offen;
        toast(r.offen ? 'Eingeschaltet: Andere dürfen für dich buchen.' : 'Ausgeschaltet: Ohne deine PIN kann niemand für dich buchen.');
        load();
      } catch (err) { toast(err.message, true); }
    };
  });
  $('pinBtn').addEventListener('click', () => {
    if (!session.member.hasPin) { setNewPin(''); return; }
    pinDialog('Aktuelle PIN', 'Zur Sicherheit erst die bisherige PIN eingeben', async cur => { closeDialog(); setTimeout(() => setNewPin(cur), 0); return true; }, { max: 8 });
  });

  /* ---------- Zurück zum Start ---------- */
  function stopIdle() { clearTimeout(idleTimer); clearTimeout(warnTimer); window.CWZeit.weg(); }
  function bumpIdle() {
    stopIdle();
    if (!session) return;
    const ende = Date.now() + IDLE_MS;
    warnTimer = setTimeout(() => window.CWZeit.hinweis(cart.size || customs.length
      ? { titel: 'Gleich wird abgebrochen', text: 'Ohne Eingabe wird deine Auswahl in wenigen Sekunden verworfen – nichts wird gebucht.', knopf: 'Weiter auswählen', ende, weiter: bumpIdle }
      : { titel: 'Du wirst gleich abgemeldet', text: 'Ohne Eingabe geht es in wenigen Sekunden zurück zur Namensliste.', knopf: 'Angemeldet bleiben', ende, weiter: bumpIdle }), IDLE_MS - WARN_MS);
    idleTimer = setTimeout(() => { stopIdle(); toast('Zeit abgelaufen – nichts gebucht.'); closeDialog(); backToStart(); }, IDLE_MS);
  }
  function backToStart() {
    if (session) api('api/tablet/logout', { token: session.token }).catch(() => {});
    const filtered = Boolean(letter || evFilter || ($('nameSearch') && $('nameSearch').value));
    session = null; cart = new Map(); customs = []; cartBar(); bookReqId = null; letter = null; evFilter = ''; $('evSearch').value = '';
    stopIdle();
    $('booking').classList.add('hidden');
    $('start').classList.remove('hidden');
    document.body.classList.remove('bookmode');
    if ($('nameSearch')) $('nameSearch').value = '';
    window.scrollTo(0, 0);
    if (filtered) renderStart();   // Filter zurücksetzen sofort zeigen; load() zeichnet nur bei geänderten Daten neu
    load();
  }
  document.addEventListener('pointerdown', () => { if (session) bumpIdle(); else if ($('dots')) pinWeg(); keepAwake(); }, { passive: true });

  setInterval(() => { if (!session) load(); }, 60 * 1000);
  /* Der Browser stellt beim Zurückkehren (Reiter „Verkauf“, Zurück-Taste, Neuladen) alte Eingaben wieder her oder füllt sie vor –
     dann stünde ein alter Suchbegriff oben, ohne dass gefiltert wird. Deshalb bei jedem Anzeigen leeren. */
  const clearSearch = () => { let ch = false; for (const id of ['nameSearch', 'evSearch']) { const el = $(id); if (el && el.value) { el.value = ''; ch = true; } } if (ch && !session) { letter = null; evFilter = ''; if (state.members.length) renderStart(); } };
  try { const last = sessionStorage.getItem(STATE_KEY); if (last) { state = JSON.parse(last); stateJson = last; renderStart(); later(preloadImages); } } catch (e) { /* neu laden */ }
  clearSearch();
  window.addEventListener('pageshow', clearSearch);
  load();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();

'use strict';
/* Verwaltung „Helferdienste“: Übersicht · Dienstpläne (Detailansicht) · Einsätze · Stunden · Einstellungen */
(() => {
  const GK = window.GK;
  const { $, esc, euro, toast, fail, dialog, closeDialog, ask, deDate, deTime, toCents, centsToInput } = GK;
  const api = (url, method, body) => GK.api('x/arbeitseinsatz/' + url, method, body);
  const BASE = 'api/admin/x/arbeitseinsatz/';
  const KIND = { arbeit: 'Arbeitseinsatz', theke: 'Thekendienst', dienst: 'Dienst', sonstiges: 'Sonstiges', termin: 'Termin' };
  const EST = { laeuft: ['b', 'läuft'], offen: ['a', 'zu bestätigen'], bestaetigt: ['g', 'bestätigt'], abgelehnt: ['', 'abgelehnt'] };
  const SRC = { verwaltung: 'Verwaltung', app: 'App', tablet: 'Tablet' };
  const st = { meta: null, year: null, past: false, ppast: false, es: 'offen', tf: 'offen' };
  const HF = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 });   // einmal anlegen statt je Zeile
  const h = m => `${HF.format((m || 0) / 60)} h`;
  const toMin = v => Math.round(Number(String(v || '').replace(',', '.')) * 60);
  const CALK = { date: 'Datum', end_date: 'Letzter Tag', start: 'Beginn', end: 'Ende', place: 'Ort' };   // Felder, die der Vereinskalender ändern kann
  const pill = ([c, t]) => `<span class="pill ${c}">${esc(t)}</span>`;
  const opt = (v, l, s) => `<option value="${esc(v)}" ${String(v) === String(s ?? '') ? 'selected' : ''}>${esc(l)}</option>`;
  const val = id => ($(id) ? $(id).value.trim() : '');
  const bar = (done, target) => { const p = target ? Math.min(100, Math.round(done / target * 100)) : 100; return `<span class="aw-bar"><i style="width:${p}%;background:var(--brand)"></i></span>`; };

  if (!document.getElementById('awStyle')) {
    const s = document.createElement('style'); s.id = 'awStyle';
    s.textContent = `
      .aw-bar { display: inline-block; width: 120px; height: 8px; border-radius: 4px; background: var(--line); overflow: hidden; vertical-align: middle; }
      .aw-bar i { display: block; height: 100%; border-radius: 4px; }
      .aw-grid { display: grid; grid-template-columns: repeat(var(--c, 3), minmax(0, 1fr)); gap: 14px 16px; }
      .aw-grid .w2 { grid-column: span 2; } .aw-grid .wall { grid-column: 1 / -1; }
      @media (max-width: 760px) { .aw-grid { grid-template-columns: 1fr; } .aw-grid .w2 { grid-column: auto; } }
      .aw-sub { background: var(--hover); }   /* ganze Zeile hinterlegen – in der Handy-Liste wurden sonst einzelne graue Kästen je Zelle daraus (02.11.2026) */ .aw-sub td:first-child { padding-left: 28px !important; }
      @media (max-width: 700px) { #awTbl td.aw-why { flex: 1 1 100%; } }   /* Handy wie jede kompakte Liste: Name und „Pflichtstunden …“ oben, darunter der Grund, dann die Werte – je über die volle Breite, so passen auch Kommastunden und lange Beträge (B-7); die Grund-Zelle hat in der Kopfzeile eine unsichtbare Spalte (Spaltennamen je Zelle) */
      @media (max-width: 700px) { #awTbl td:first-child .pill { min-height: 0; padding: 0; background: none; color: var(--muted); } }   /* „Familie · 4“ als schlichter Text: Zeile bleibt in der Höhe einer Handy-Liste (B-7) */
      @media (max-width: 700px) { .aw-std td:not(:first-child) .pill { height: auto; min-height: 0; padding: 0; border: 0; background: none; font-size: 13px; line-height: 16px; } }   /* Handy: Status als farbiger Text in der Werte-Zeile – so bleibt der Eintrag kompakt, auch wenn der Titel umbricht (3.101) */   /* Handy: ein langer Name steht neben „Pflichtstunden …“ nicht als Wortsäule – passt er nicht, rutscht der Knopf darunter (3.101) */
      .aw-ev { display: grid; grid-template-columns: 76px minmax(0, 1fr) auto; gap: 16px; align-items: start; padding: 14px 0; border-top: 1px solid var(--line-soft); }
      .aw-ev:first-of-type { border-top: 0; }
      .aw-ev .acts, .aw-ev .aw-acts { align-self: center; } .aw-acts { display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; } .aw-acts > .acts:empty { display: none; }   /* Einsätze und Termine: je Art verschiedene Knöpfe vorn, „Deaktivieren | Bearbeiten“ als eigenes Paar – am Handy steht das Paar in jeder Zeile an derselben Stelle (Regel spalten-fluchten) */   /* Datumskästchen oben bündig mit dem Titel, auch wenn das Schild umbricht; die Knöpfe rechts bleiben mittig (09.11.2026) */
      .aw-ev .aw-tog { min-width: 112px; justify-content: center; }
      .aw-date.perm b { font-size: 26px; line-height: 1; } .aw-date.perm span { font-size: 10.5px; letter-spacing: .02em; }
      .aw-ev.off .aw-date, .aw-ev.off h4 > span[translate], .aw-ev.off .muted { opacity: .55; }
      .aw-date { width: 76px; height: 64px; border-radius: 14px; background: var(--brand-soft); color: var(--brand-ink); display: flex; flex-direction: column; align-items: center; justify-content: center; font-weight: 700; line-height: 1.1; }
      .aw-date b { font-family: var(--num); font-size: 22px; font-weight: 600; font-variant-numeric: tabular-nums; } .aw-date span { font-size: 12px; text-transform: uppercase; letter-spacing: .04em; }
      .aw-ev h4 { margin: 0 0 4px; font-size: 15.5px; } .aw-ev .muted { font-size: 13px; }
      .aw-ev .acts { display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
      .aw-people { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
      .aw-ev > .banner.aw-cal { grid-column: 2 / -1; margin: 0; } .aw-calb { display: flex; gap: 8px; flex-wrap: wrap; margin-left: auto; }   /* Hinweis Vereinskalender in der Termin-Zeile: Text links, Knöpfe rechts (schmal: darunter) */
      .aw-calrow { margin: 0 0 12px; } .aw-calrow > .banner { margin: 0; }   /* Dienstplan-Ansicht: Hinweis Vereinskalender über den Tagen */
      .aw-kalb { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 8px; align-self: center; }   /* Aus dem Vereinskalender: drei gleich breite Knöpfe (Termin | Einsatz | Dienstplan) */
      .aw-kalb .btn { justify-content: center; }
      @media (max-width: 1279px) { .aw-ev > .aw-kalb { grid-column: 2 / -1; justify-self: start; } }   /* schmaler (auch 1024 und im Tablet-Rahmen): unter dem Text, damit ein langer Titel Platz behält */
      .aw-pl .aw-prog { display: flex; align-items: center; gap: 10px; margin-top: 8px; }
      .aw-note { display: flex; flex-direction: column; gap: 4px; white-space: pre-wrap; }
      .aw-dh { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 4px; } .aw-dh h3 { margin: 0; }
      .aw-sh { display: grid; grid-template-columns: 120px minmax(0, 1fr) auto; gap: 16px; align-items: start; padding: 14px 0; border-top: 1px solid var(--line-soft); }
      .aw-dh + .aw-sh { border-top: 0; } .aw-sh.off { opacity: .5; }
      .aw-when b { font-family: var(--num); font-size: 15px; font-weight: 600; font-variant-numeric: tabular-nums; line-height: 24px; }
      .aw-what { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-height: 24px; } .aw-what b { font-size: 15px; }
      .aw-sh .acts { display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
      .pill.aw-free { background: transparent; border: 1px dashed var(--line); color: var(--faint); }
      .aw-xadd { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: end; margin-top: 8px; } .aw-xadd .btn { height: 40px; min-height: 40px; }
      .pill.aw-ph { padding-left: 2px; display: inline-flex; align-items: center; gap: 6px; } .pill.aw-ph img { width: 20px; height: 20px; border-radius: 50%; object-fit: cover; }
      .aw-lbl { font-size: 13px; font-weight: 600; color: var(--muted); }
      @media (max-width: 760px) { .aw-sh { grid-template-columns: 1fr; gap: 6px; } .aw-sh .acts { justify-content: flex-start; }
        .aw-ev { grid-template-columns: 64px minmax(0, 1fr); } .aw-ev > .acts, .aw-ev > .aw-acts { grid-column: 1 / -1; justify-content: flex-start; } .aw-acts { display: grid; } .aw-ev > .banner.aw-cal, .aw-ev > .aw-kalb { grid-column: 1 / -1; } .aw-ev > .aw-kalb { grid-auto-flow: row; justify-self: stretch; } .aw-calb { flex-basis: 100%; margin-left: 0; display: grid; grid-template-columns: minmax(0, 1fr); }   /* Handy: Knöpfe untereinander in voller Breite (kein Umbruch in „Nicht übernehmen“) */ .aw-ev > .aw-acts { justify-self: stretch; justify-content: stretch; } .aw-ev > .acts > .btn { flex: 1 1 0; justify-content: center; } .aw-acts > .acts { display: flex; flex-wrap: wrap; } .aw-acts > .acts > .btn { flex: 1 1 0; min-width: max-content; justify-content: center; } .aw-ev > .aw-kalb { grid-auto-flow: row; grid-template-columns: repeat(2, minmax(0, 1fr)); } .aw-kalb > .btn:first-child { grid-column: 1 / -1; } }   /* Handy: jede Knopfgruppe füllt die Zeile – Paare nebeneinander gleich breit, „Als Termin mit Zusage“ über „Als Einsatz | Als Dienstplan“ (04.12.2026: Termin-Knöpfe links gequetscht, Kalender-Knöpfe über die ganze Breite; Regel knopfsaeule-schmal)   /* Knöpfe unter den Text, sonst wird er zur Wortsäule */
      /* Fenster „Antworten“: ein Raster mit festen Spalten für alle Blöcke (Name | Antwort | Anzahl | Bringt mit), leere Zellen bleiben als Platz; kein eigener Scrollbereich (01.12.2026) */
      .aw-ar { display: grid; grid-template-columns: minmax(0, 1fr) 160px 64px; gap: 8px 12px; align-items: center; min-height: 48px; padding: 4px 0; box-sizing: border-box; border-top: 1px solid var(--line-soft); }
      .aw-amb .aw-ar { grid-template-columns: minmax(0, 1fr) 160px 64px 212px; } .dialog.wide:has(> .aw-amb) { width: min(1000px, 100%); } .aw-al .aw-ar:first-child { border-top: 0; } .aw-an { min-width: 0; overflow-wrap: anywhere; }
      .aw-ar > select { width: 100%; } .aw-ar > input { width: 100%; height: 40px; padding: 0 8px; border: 1px solid var(--line); border-radius: 10px; background: var(--card); color: var(--ink); text-align: center; box-sizing: border-box; }
      .aw-ar:not(.aw-ja) > input[data-p], .aw-ar:not(.aw-ja) > select[data-b] { visibility: hidden; }
      .aw-ar.aw-ahd { min-height: 0; padding: 14px 0 6px; border-top: 0; align-items: end; } .aw-ahd > h3 { margin: 0; } .aw-ahd > span { font-size: 12px; } .aw-ahd + .aw-al > .aw-ar:first-child { border-top: 0; }
      @media (min-width: 761px) and (max-width: 1023px) { .aw-amb .aw-ar { grid-template-columns: 160px 64px 212px; padding: 8px 0; } .aw-amb .aw-ar > .aw-an { grid-column: 1 / -1; } .aw-amb .aw-ahd > span { display: none; } }   /* mit Mitbringliste, Tablet: Name über der Zeile, darunter die drei Felder in festen Spalten – sonst wird der Name zur schmalen Spalte */
      @media (max-width: 760px) { .aw-ar, .aw-amb .aw-ar { grid-template-columns: minmax(0, 1fr) 64px; padding: 8px 0; } .aw-ar > .aw-an, .aw-ar > select[data-b] { grid-column: 1 / -1; }
        .aw-ar:not(.aw-ja) > select[data-b], .aw-ahd > span { display: none; } }   /* Handy: Name oben, darunter Antwort und Anzahl, Mitbringen in voller Breite */
      .aw-cons { display: flex; flex-direction: column; gap: 10px; } .aw-cons label.chk { align-items: flex-start; line-height: 1.4; } .aw-cons input { margin-top: 2px; flex: none; }
      .aw-pick { border: 1px solid var(--line); border-radius: 12px; padding: 6px 10px; min-height: 44px; box-sizing: border-box; margin-top: 10px; }
      .aw-bq { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; } .aw-bq .btn { height: 40px; min-height: 40px; }
      .aw-brow { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px 12px; align-items: baseline; padding: 8px 0; border-top: 1px solid var(--line-soft); } .aw-brow:first-child { border-top: 0; }
      .aw-brow > .aw-bwho { grid-column: 1 / -1; overflow-wrap: anywhere; }   /* Posten, „0 von 5“ und Schild in einer Linie, die Namen darunter */
      .aw-cols { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 8px 16px; padding: 8px 0 4px; }   /* Mitglieder zum Ankreuzen in voller Länge, das Filterfeld klebt oben (.dkopf) – kein zweiter Scrollbereich im Fenster */`;
    document.head.appendChild(s);
  }

  /** Rückfrage im selben Fenster (statt eines zweiten): Überschrift, Text, Knopf mit dem Ergebnis; „Abbrechen“ führt zurück */
  function confirmIn(title, text, okLabel, onOk, back) {
    $('dialog').innerHTML = `<h2>${esc(title)}</h2><p class="muted" style="white-space:pre-line">${esc(text)}</p>
      <div class="btns"><button class="btn ghost" id="cfX">Abbrechen</button><button class="btn danger" id="cfOk">${esc(okLabel)}</button></div>`;
    $('cfX').onclick = back;
    $('cfOk').onclick = () => GK.busy($('cfOk'), onOk);
  }
  /** Überschrift und Einleitung einer Seite; die Einleitung ist höchstens ein Satz */
  const head = (title, lead) => { $('main').innerHTML = `<h2 class="page">${esc(title)}</h2>${lead ? `<p class="lead">${esc(lead)}</p>` : ''}`; };
  /** Filterchips (Baustein `.chips`): [[schlüssel, Beschriftung, Zahl?]] */
  const chips = (id, list, cur, own) => `<div class="chips"${own ? ' style="margin:4px 0 12px"' : ''} id="${id}" role="group" aria-label="Filter">${list.map(([k, l, n]) => `<button type="button" data-f="${k}" class="${cur === k ? 'on' : ''}" aria-pressed="${cur === k}">${esc(l)}<span class="cnt">${n != null ? n : ''}</span></button>`).join('')}</div>`;
  const onChips = (id, fn) => { $(id).onclick = e => { const b = e.target.closest('[data-f]'); if (b) fn(b.dataset.f); }; };
  /** Zahl „zu bestätigen“ am Reiter „Stunden“ und im Menü nach jeder Änderung neu holen */
  function refreshPending() { if (GK.refreshBadges) GK.refreshBadges(); }
  const noH = () => Boolean(st.meta && st.meta.cfg && st.meta.cfg.hours === false);   // „Arbeitsstunden nutzen“ aus: alles zu Stunden ausblenden
  const metaNow = async () => { st.meta = await api('meta'); st.year = st.year || st.meta.year; return st.meta; };

  /* ---------------------------------------------------------------- Übersicht */
  async function renderUebersicht() {
    await metaNow();
    const o = await api('overview?year=' + st.year);
    const open = new Set();
    head('Übersicht', 'Soll und geleistete Stunden je Mitglied. Wer sein Soll nicht schafft, zahlt den Stundensatz im Beitragslauf.');
    const rowOf = id => o.rows.find(r => r.id === id) || {};
    const exOf = x => x.members.every(id => rowOf(id).exempt);
    const PASS = { fehlt: x => x.missing > 0, fertig: x => x.missing === 0 && !exOf(x), befreit: x => x.members.some(id => rowOf(id).exempt), alle: () => true };
    const CNT = Object.fromEntries(Object.entries(PASS).map(([k, f]) => [k, o.families.filter(f).length]));
    if (!st.of || !PASS[st.of]) st.of = 'fehlt';
    $('main').insertAdjacentHTML('beforeend', `${!st.meta.mv ? '<div class="banner a"><span>Ohne das Modul „Mitglieder“ gilt die Vorgabe für alle gleich; Familien, Alter, Beitragsarten und die Abrechnung brauchen es.</span></div>' : ''}
      ${st.meta.pending ? `<div class="banner a"><span>${T(st.meta.pending === 1 ? '{0} Stundenmeldung wartet auf deine Bestätigung.' : '{0} Stundenmeldungen warten auf deine Bestätigung.', [st.meta.pending])}</span><a href="#aw-stunden" data-go="aw-stunden">Zu den Stunden →</a></div>` : ''}
      <div class="filterbar"><label class="f" style="flex-direction:row;align-items:center;gap:8px">Jahr<select id="awYear" data-nodirty>${st.meta.years.map(y => opt(y.y, y.label, st.year)).join('')}</select></label>
        <span class="muted s">${deDate(o.from)} – ${deDate(o.to)}${o.closed ? ' · abgeschlossen' : ''}</span></div>
      <div class="kpis"><div class="kpi"><div class="l">Soll gesamt</div><div class="v">${h(o.totals.target)}</div></div><div class="kpi"><div class="l">geleistet</div><div class="v">${h(o.totals.done)}</div></div>
        <div class="kpi ${o.totals.missing ? 'warn' : ''}"><div class="l">fehlen noch</div><div class="v">${h(o.totals.missing)}</div></div><div class="kpi"><div class="l">entspricht (${euro(o.rate_cents)}/h)</div><div class="v">${euro(o.totals.cents)}</div></div></div>
      <div class="filterbar"><label class="search"><span aria-hidden="true">${GK.icon('suche', 16)}</span><input id="awQ" placeholder="Name suchen"></label>
        ${chips('awSeg', [['fehlt', 'Fehlen noch', CNT.fehlt], ['fertig', 'Erledigt', CNT.fertig], ['befreit', 'Befreit', CNT.befreit], ['alle', 'Alle', CNT.alle]], st.of)}</div>
      <div class="card" style="padding:0 20px"><table class="tbl kompakt" id="awTbl"></table><p class="empty" id="awEmpty" hidden></p></div>
      <p class="muted s">${o.pool ? 'Familien werden gemeinsam gezählt: das Soll aller Angehörigen zusammen, geleistet ist, was irgendwer aus der Familie gemacht hat.' : ''} ${o.closed ? 'Die fehlenden Stunden kommen beim nächsten Beitragslauf als Posten „Arbeitsstunden“ dazu.' : `Abgerechnet wird nach Ablauf (${deDate(o.to)}) im Beitragslauf.`}</p>`);
    GK.tabTools(`<a class="btn" href="${BASE}overview.xlsx?year=${o.year}">Excel</a>`, $('awTbl'));
    const goLink = $('main').querySelector('[data-go]'); if (goLink) goLink.onclick = e => { e.preventDefault(); GK.go(goLink.dataset.go); };
    $('awYear').onchange = () => { st.year = +val('awYear'); renderUebersicht().catch(fail); };
    const draw = () => {
      const q = val('awQ').toLowerCase(), f = st.of;
      const fams = o.families.filter(x => PASS[f](x) && (!q || x.members.some(id => (rowOf(id).name || '').toLowerCase().includes(q))));
      $('awTbl').innerHTML = `<tr><th>${o.pool ? 'Familie / Mitglied' : 'Mitglied'}</th><th hidden></th><th class="r">Soll</th><th class="r">geleistet</th><th class="k-weg hide-md">Fortschritt</th><th class="r hide-md k-weg">gemeldet</th><th class="r">fehlt</th><th class="r">Betrag</th><th></th></tr>`
        + (fams.length ? fams.map(x => {
          const many = x.members.length > 1;
          const head = `<tr><td class="k-1z">${many ? `<button class="btn small ghost" data-tg="${x.head}" style="min-width:32px;padding:0 8px" aria-label="${T(open.has(x.head) ? 'Familie zuklappen' : 'Familie aufklappen')}">${open.has(x.head) ? '−' : '+'}</button> ` : ''}<b>${esc(GK.lastFirst(x.name))}</b>${many ? ` <span class="pill">Familie · ${x.members.length}</span>` : `${rowOf(x.head).exempt ? ' <span class="pill g">befreit</span>' : ''}`}</td><td class="k-mob aw-why">${many ? '' : esc(rowOf(x.head).why)}</td>
            <td class="r">${h(x.target)}</td><td class="r">${h(x.done)}</td><td class="k-weg hide-md">${bar(x.done, x.target)}</td><td class="r hide-md k-weg">${x.open ? h(x.open) : '<span class="muted s">–</span>'}</td>
            <td class="r ${x.missing ? 'neg' : ''}">${x.missing ? h(x.missing) : '✓'}</td><td class="r">${x.cents ? euro(x.cents) : '<span class="muted s">–</span>'}</td>
            <td class="r">${many ? '' : `<button class="btn small" data-tgt="${x.head}">Pflichtstunden …</button>`}</td></tr>`;
          const subs = many && open.has(x.head) ? x.members.map(id => { const r = rowOf(id); return `<tr class="aw-sub"><td class="k-1z">${esc(GK.lastFirst(r.name))}${r.exempt ? ' <span class="pill g">befreit</span>' : ''}</td><td class="k-mob aw-why">${esc(r.why)}</td><td class="r">${h(r.target)}${r.override ? ' <span class="pill b">eigen</span>' : ''}</td><td class="r">${h(r.done)}</td><td class="k-weg hide-md"></td><td class="r hide-md k-weg">${r.open ? h(r.open) : ''}</td><td></td><td></td><td class="r"><button class="btn small" data-tgt="${id}">Pflichtstunden …</button></td></tr>`; }).join('') : '';
          return head + subs;
        }).join('') : '');
      $('awTbl').hidden = !fams.length; $('awEmpty').hidden = !!fams.length;
      $('awEmpty').textContent = o.families.length ? 'Keine Treffer.' : 'Noch niemand mit Soll – die Vorgabe steht unter Einstellungen › Soll.';
      $('awTbl').querySelectorAll('[data-tg]').forEach(b => { b.onclick = () => { const k = +b.dataset.tg; if (open.has(k)) open.delete(k); else open.add(k); draw(); }; });
      $('awTbl').querySelectorAll('[data-tgt]').forEach(b => { b.onclick = () => targetDialog(rowOf(+b.dataset.tgt), o, () => renderUebersicht().catch(fail)); });
    };
    draw();
    $('awQ').oninput = draw;
    onChips('awSeg', f => { st.of = f; $('awSeg').querySelectorAll('[data-f]').forEach(x => { x.classList.toggle('on', x.dataset.f === f); x.setAttribute('aria-pressed', x.dataset.f === f); }); draw(); });
  }
  function targetDialog(r, o, after) {
    let mode = r.exempt ? 'befreit' : r.override ? 'eigen' : 'auto';
    dialog(`<h2>Pflichtstunden · ${esc(GK.lastFirst(r.name))}</h2><p class="muted" style="margin-top:0">${esc(o.label)} · derzeit <b>${h(r.target)}</b> (${esc(r.why)})</p>
      <div class="seg" id="tgS" style="width:fit-content;margin:0 0 16px">${[['auto', 'Automatisch'], ['eigen', 'Eigenes Soll'], ['befreit', 'Befreit']].map(([k, l]) => `<button type="button" data-m="${k}">${l}</button>`).join('')}</div>
      <p class="muted s" id="tgH" style="margin:0 0 14px"></p>
      <div class="aw-grid" style="--c:2">
        <label class="f tg-e">Soll in Stunden (nur ${esc(o.label)})<input id="tgM" inputmode="decimal" value="${r.override ? String(r.target / 60).replace('.', ',') : ''}"></label>
        <label class="f tg-b">Befreit bis (leer = dauerhaft)<input id="tgU" type="date" value="${esc(r.exempt_until || '')}"></label>
        <label class="f tg-g">Grund<input id="tgN" maxlength="120" value="${esc(r.exempt ? r.exempt_note || '' : '')}" placeholder="z. B. Vorstandsamt, Trainer"></label></div>
      <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="tgOk">Speichern</button></div>`);
    const HINT = { auto: 'Soll nach den Regeln unter Einstellungen (Vorgabe, Beitragsart, Alter, Status).', eigen: 'Abweichendes Soll nur für diesen Zeitraum.',
      befreit: 'Keine Pflichtstunden – auch als aktives Mitglied. Geleistete Stunden werden weiter erfasst, fehlende werden nicht berechnet.' };
    const paint = () => {
      $('tgS').querySelectorAll('[data-m]').forEach(b => b.classList.toggle('on', b.dataset.m === mode));
      $('tgH').textContent = HINT[mode];
      $('dialog').querySelector('.tg-e').style.display = mode === 'eigen' ? '' : 'none';
      $('dialog').querySelector('.tg-b').style.display = mode === 'befreit' ? '' : 'none';
      $('dialog').querySelector('.tg-g').style.display = mode === 'auto' ? 'none' : '';
    };
    $('tgS').onclick = e => { const b = e.target.closest('[data-m]'); if (b) { mode = b.dataset.m; paint(); } };
    paint();
    $('c').onclick = closeDialog;
    $('tgOk').onclick = () => GK.busy($('tgOk'), async () => {
      try {
        if (mode === 'befreit') {
          if (r.override) await api('target', 'PUT', { member_id: r.id, year: o.year, minutes: null, note: '' });
          await api('exempt', 'PUT', { member_id: r.id, note: val('tgN'), until: val('tgU') });
        } else {
          if (r.exempt) await api('exempt/' + r.id, 'DELETE');
          await api('target', 'PUT', { member_id: r.id, year: o.year, minutes: mode === 'eigen' && val('tgM') !== '' ? toMin(val('tgM')) : null, note: mode === 'eigen' ? val('tgN') : '' });
        }
        closeDialog(); toast('Gespeichert.'); after();
      } catch (e) { fail(e); }
    });
  }
  async function addEntries(after, preset = {}) {
    const ev = (await api('events?past=1&perm=1')).filter(e => e.kind !== 'termin');
    const people = st.meta.members;
    dialog(`<h2>Stunden nachtragen</h2>
      <div class="aw-grid" style="--c:3"><label class="f">Datum<input id="aeD" type="date" value="${preset.date || st.meta.today}" max="${st.meta.today}"></label><label class="f">Dauer in Stunden<input id="aeM" inputmode="decimal" placeholder="z. B. 2,5"></label>
        <label class="f">Einsatz (optional)<select id="aeE"><option value="">–</option>${ev.map(e => opt(e.id, e.permanent ? `${e.title} (dauerhaft)` : `${deDate(e.date)} ${e.title}`, preset.event)).join('')}</select></label>
        <label class="f wall">Was wurde gemacht?<textarea id="aeT" data-grow rows="1" placeholder="z. B. Plätze abziehen, Hecke schneiden"></textarea></label></div>
      <div class="dkopf" style="margin-top:6px"><label class="f">Mitglieder (mehrere möglich)<input id="aeQ" placeholder="filtern …" data-nodirty></label></div>
      <div class="aw-cols" id="aeL">${people.map(p => `<label class="chk" data-n="${esc(p.name.toLowerCase())}"><input type="checkbox" value="${p.id}" ${(preset.members || []).includes(p.id) ? 'checked' : ''}> ${esc(GK.lastFirst(p.name))}</label>`).join('')}</div>
      <p class="muted s">Nachgetragene Stunden gelten sofort als bestätigt.</p>
      <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="aeOk">Eintragen</button></div>`);
    $('c').onclick = closeDialog;
    $('aeQ').oninput = () => { const q = val('aeQ').toLowerCase(); $('aeL').querySelectorAll('[data-n]').forEach(l => { l.style.display = !q || l.dataset.n.includes(q) ? '' : 'none'; }); };
    $('aeOk').onclick = () => GK.busy($('aeOk'), async () => {
      const ids = [...$('aeL').querySelectorAll('input:checked')].map(i => +i.value);
      try { await api('entries', 'POST', { member_ids: ids, date: val('aeD'), minutes: toMin(val('aeM')), event_id: val('aeE') || null, text: val('aeT') }); closeDialog(); toast(`${ids.length} × eingetragen.`); after(); } catch (e) { fail(e); }
    });
  }

  /* ---------------------------------------------------------------- Einsätze */
  /** Mitbringliste als Schild: „Mitbringliste: noch 4 gesucht“ bzw. „Mitbringliste vollständig“ */
  const bringOpen = list => (list || []).reduce((n, p) => n + Math.max(0, p.need - p.taken), 0);
  const bringPill = list => (list && list.length ? pill(bringOpen(list) ? ['a', `Mitbringliste: noch ${bringOpen(list)} gesucht`] : ['g', 'Mitbringliste vollständig']) : '');
  /** Reiter „Einsätze“ (Helfer-Arten: Arbeitseinsatz, Dienst, Thekendienst, dauerhaft) und „Termine“ (Termine mit Zu- und Absage) – gleiche Liste, gleiche Bausteine */
  const renderTermine = () => renderEinsaetze('termin');
  /* Vereinskalender der Homepage – gleich für Termin, Einsatz und Dienstplan (path: 'events/<id>' bzw. 'plans/<id>'):
     Hinweis in der Zeile (geändert, nicht mehr da, Vorschlag zum Verknüpfen), Schild „im Vereinskalender“; überschrieben wird nur auf Knopfdruck */
  const calVal = (k, v) => (!v ? T('leer') : k === 'date' || k === 'end_date' ? deDate(v) : v);
  const calPill = o => (o.ical && o.ical.state === 'ok' ? pill(['b', 'im Vereinskalender']) : '');
  const calNote = (o, path) => {
    const c = o.ical; if (o.cancelled || (!c && !o.ical_hint)) return '';
    const note = (tone, text, btns) => `<div class="banner ${tone} aw-cal"><span>${esc(text)}</span><span class="aw-calb">${btns}</span></div>`;
    if (c && c.state === 'geaendert') return note('a', T('Im Vereinskalender geändert: {0}', [c.changes.map(x => T('{0} {1} statt {2}', [T(CALK[x.k]), calVal(x.k, x.now), calVal(x.k, x.was)])).join(' · ')]),
      `<button class="btn small" data-cala="uebernehmen" data-calp="${path}">Übernehmen</button><button class="btn small ghost" data-cala="behalten" data-calp="${path}">Nicht übernehmen</button>`);
    if (c && c.state === 'weg') return note('a', T('Nicht mehr im Vereinskalender.'), `<button class="btn small" data-cala="loesen" data-calp="${path}">Verknüpfung lösen</button>`);
    if (!c && o.ical_hint) return note('b', T('Steht auch im Vereinskalender („{0}“) – verknüpfen?', [o.ical_hint.title]), `<button class="btn small" data-calv="${path}">Verknüpfen …</button>`);
    return '';
  };
  const CAL_MSG = { uebernehmen: 'Aus dem Vereinskalender übernommen.', behalten: 'Bleibt, wie es ist.', loesen: 'Verknüpfung gelöst.' };
  /** Knöpfe der Hinweise verdrahten; link(path) öffnet das Fenster mit dem Vorschlag */
  const calWire = (el, again, link) => {
    el.querySelectorAll('[data-cala]').forEach(b => { b.onclick = () => GK.busy(b, async () => { try { await api(`${b.dataset.calp}/ical`, 'POST', { action: b.dataset.cala }); toast(T(CAL_MSG[b.dataset.cala])); again(); } catch (x) { fail(x); } }); });
    el.querySelectorAll('[data-calv]').forEach(b => { b.onclick = () => link(b.dataset.calv); });
  };
  /** Feld „Gleicher Eintrag im Vereinskalender“ im Fenster (Termin, Einsatz, Dienstplan): Einträge am gewählten Tag, der passendste zuerst; nur mit Abo-Link und wenn es an dem Tag Einträge gibt.
      q: 'event' | 'plan', o: das Bearbeitete (oder null), vk.preset/vk.calPick wie beim Fenster, now() → { date, title, start }, off() → Feld gerade nicht passend (dauerhaft) */
  function calField(sel, wrap, q, o, vk, now, off = () => false) {
    let rows = [], done = false, on = false, want = vk.preset ? { uid: vk.preset.uid, date: vk.preset.date } : vk.calPick || (o && o.ical_uid ? { uid: o.ical_uid, date: o.ical_date } : null), keep = false;
    const opt2 = (v, l, s2) => `<option value="${esc(v)}"${s2 ? ' selected' : ''}>${esc(l)}</option>`;
    const paint = () => { if ($(wrap)) $(wrap).style.display = on && (rows.length || keep) && !off() ? '' : 'none'; };
    const load = async () => {
      const n = now(); let r; try { r = await api(`ical/tag?date=${encodeURIComponent(n.date)}&title=${encodeURIComponent(n.title)}&start=${encodeURIComponent(n.start || '')}&${q}=${o ? o.id : 0}`); } catch (x) { r = { on: false, rows: [] }; }
      if (!$(sel)) return;   // Fenster inzwischen zu
      rows = r.rows; done = true; on = r.on;
      const at = want ? rows.findIndex(x => x.uid === want.uid && x.date === want.date) : -1;
      keep = at < 0 && Boolean(want) && Boolean(o) && o.ical_uid === want.uid;   // verknüpft, aber der Eintrag liegt an einem anderen Tag: bleibt, bis man etwas anderes wählt
      $(sel).innerHTML = opt2('', T('nicht verknüpft'), at < 0 && !keep) + (keep ? opt2('keep', T('wie bisher verknüpft (anderer Tag)'), true) : '')
        + rows.map((x, i) => opt2(String(i), (x.best ? T('Vorschlag:') + ' ' : '') + [x.title, x.start ? `${x.start}${x.end ? '–' + x.end : ''} Uhr` : T('ganztags'), x.place.split(',')[0]].filter(Boolean).join(' · '), i === at)).join('');
      paint();
    };
    $(sel).onchange = () => { const v = $(sel).value; want = v === '' ? null : v === 'keep' ? want : rows[+v]; };
    load();
    return {
      load, paint,
      read: () => {
        if (off()) return undefined;
        if (!done && (vk.preset || vk.calPick) && want) return { uid: want.uid, date: want.date };   // Auswahl noch nicht geladen: Vorschlag bzw. übernommenen Eintrag trotzdem verknüpfen
        if (!$(wrap) || $(wrap).style.display === 'none') return undefined; const v = $(sel).value; return v === 'keep' ? undefined : v === '' ? null : { uid: rows[+v].uid, date: rows[+v].date };
      },
    };
  }
  async function renderEinsaetze(mode = 'einsatz') {
    await metaNow();
    const tm = mode === 'termin', mine = e => (e.kind === 'termin') === tm, pastKey = tm ? 'tpast' : 'past';
    const [coming, gone, kal] = await Promise.all([api('events'), api('events?past=1'), tm ? api('ical/offen') : null]).then(([a, b, c]) => [a.filter(mine), b.filter(mine), c || { on: false, rows: [] }]);
    const list = st[pastKey] ? gone : coming;
    const wd = d => new Date(d + 'T12:00:00').toLocaleDateString('de-DE', { weekday: 'short' });
    const perm = list.filter(e => e.permanent), dated = list.filter(e => !e.permanent);
    const kalRow = (r, i) => `<div class="aw-ev"><div class="aw-date"><b>${r.date.slice(8, 10)}.${r.date.slice(5, 7)}.</b><span>${wd(r.date)}</span></div>
        <div style="min-width:0"><h4><span translate="no">${esc(r.title)}</span></h4><div class="muted">${[r.start ? `${r.start}${r.end ? '–' + r.end : ''} Uhr` : T('ganztags'), r.end_date ? T('bis {0}', [deDate(r.end_date)]) : '', r.place].filter(Boolean).map(esc).join(' · ')}</div></div>
        <div class="aw-kalb"><button class="btn small" data-calt="${i}">Als Termin mit Zusage</button><button class="btn small" data-cale="${i}">Als Einsatz</button><button class="btn small" data-calpl="${i}">Als Dienstplan</button></div></div>`;
    const row = e => `<div class="aw-ev${e.cancelled ? ' off' : ''}"${e.bring && e.bring.length ? ' data-bring' : ''}>
        ${e.permanent ? '<div class="aw-date perm"><b>∞</b><span>ganzjährig</span></div>' : `<div class="aw-date"><b>${e.date.slice(8, 10)}.${e.date.slice(5, 7)}.</b><span>${wd(e.date)}</span></div>`}
        <div style="min-width:0"><h4><span translate="no">${esc(e.title)}</span>${tm ? '' : ' ' + pill(e.kind === 'theke' ? ['b', KIND[e.kind]] : ['', KIND[e.kind]])}${e.cancelled ? ' ' + pill(['a', 'deaktiviert']) : ''}${tm ? '' : (x => (x ? ' ' + x : ''))(calPill(e))}</h4>
          <div class="muted">${(e.permanent ? [e.cancelled ? 'am Tablet nicht wählbar' : 'am Tablet jederzeit wählbar', e.place, e.hours.n ? `${h(e.hours.min)} erfasst` : '']
            : e.kind === 'termin' ? [e.start ? `${e.start}${e.end ? '–' + e.end : ''} Uhr` : '', e.place, e.deadline ? `Antwort bis ${deDate(e.deadline)}` : '', e.slots ? `höchstens ${e.slots} Personen` : '', e.show_count ? '' : 'Zahl der Zusagen in der App ausgeblendet', e.invite_all ? '' : T('Eingeladen: {0}', [(e.invite_label || []).join(', ')])]
            : [e.start ? `${e.start}${e.end ? '–' + e.end : ''} Uhr` : '', e.place, e.slots ? `${e.signups.length} von ${e.slots} Plätzen` : `${e.signups.length} eingetragen`, e.hours.n ? `${h(e.hours.min)} erfasst` : '']).filter(Boolean).map(esc).join(' · ')}</div>
          ${e.kind === 'termin' ? `<div class="aw-people">${pill(['g', `${e.yes_n} ${e.yes_n === 1 ? 'Zusage' : 'Zusagen'} · ${e.persons} ${e.persons === 1 ? 'Person' : 'Personen'}`])}${pill(['', `${e.no_n} ${e.no_n === 1 ? 'Absage' : 'Absagen'}`])}${e.open_n ? pill(['a', `${e.open_n} ohne Antwort`]) : ''}${bringPill(e.bring)}${e.invite_auto ? pill(['b', 'lädt Neue automatisch nach']) : ''}${calPill(e)}</div>`
          : !e.permanent && e.signups.length ? `<div class="aw-people">${e.signups.map(s => `<span class="pill g">${esc(GK.lastFirst(s.name))}</span>`).join('')}</div>` : ''}</div>
        <div class="aw-acts"><div class="acts">${!noH() && !e.permanent && e.kind !== 'termin' && e.date <= st.meta.today ? `<button class="btn small" data-evc="${e.id}">Stunden gutschreiben</button>` : ''}${e.permanent ? '' : e.kind === 'termin' ? `<button class="btn small" data-eva2="${e.id}">Antworten</button>${e.cancelled || e.date < st.meta.today ? '' : `<button class="btn small" data-evi="${e.id}">Einladen …</button>`}` : `<button class="btn small" data-evp="${e.id}">Helfer</button>`}</div><div class="acts"><button class="btn small aw-tog" data-eva="${e.id}" data-on="${e.cancelled ? 1 : 0}">${e.cancelled ? 'Aktivieren' : 'Deaktivieren'}</button><button class="btn small" data-eve="${e.id}">Bearbeiten</button></div></div>${e.permanent ? '' : calNote(e, 'events/' + e.id)}</div>`;
    const past = st[pastKey];
    if (tm) head('Termine', 'Vereinstermine mit Zu- und Absage, Mitbringliste und Einladung. Mitglieder antworten in der App unter „Dienste › Termine“.');
    else head('Einsätze', 'Arbeitseinsätze, Dienste und Thekendienste. Mitglieder tragen sich in der App unter „Dienste“ ein.');
    $('main').insertAdjacentHTML('beforeend', `<div class="toolbar"><button class="btn primary" id="evNew">${tm ? '+ Neuer Termin' : '+ Neuer Einsatz'}</button></div>
      ${chips('evSeg', [['kommend', 'Kommende', coming.filter(e => !e.permanent).length], ['vergangen', 'Vergangene', gone.length]], past ? 'vergangen' : 'kommend', true)}
      ${past || tm ? '' : `<div class="card"><h3>Dauerhaft (ganzjährig)</h3><p class="muted s" style="margin-top:0">Ohne festen Termin, z. B. Thekendienst. Solange aktiv, wählt man ihn am Tablet beim Einstempeln.</p>${perm.length ? perm.map(row).join('') : '<p class="empty">Keiner – beim Anlegen „Dauerhaft“ ankreuzen.</p>'}</div>`}
      <div class="card"><h3>${tm ? (past ? 'Vergangene Termine' : 'Kommende Termine') : past ? 'Vergangene Einsätze' : 'Kommende Einsätze'}</h3>${dated.length ? dated.map(row).join('')
        : `<p class="empty">${tm ? (past ? 'Keine vergangenen Termine.' : 'Nichts geplant – oben „+ Neuer Termin“ anlegen.') : past ? 'Keine vergangenen Einsätze.' : 'Nichts geplant – oben „+ Neuer Einsatz“ anlegen.'}</p>`}</div>
      ${tm && !past && kal.on ? `<div class="card" id="awKal"><h3>Aus dem Vereinskalender</h3><p class="muted s" style="margin-top:0">Einträge der Homepage, die noch kein Termin, Einsatz oder Dienstplan sind. Übernommen stehen sie in der App nur noch einmal – mit Zu- und Absage oder zum Eintragen.</p>
        ${kal.rows.length ? kal.rows.map(kalRow).join('') : '<p class="empty">Alle kommenden Einträge sind schon übernommen – oder der Kalender der Homepage ist leer.</p>'}</div>` : ''}`);
    const again = () => renderEinsaetze(mode).catch(fail);
    onChips('evSeg', f => { st[pastKey] = f === 'vergangen'; again(); });
    $('evNew').onclick = () => eventDialog(null, again, mode);
    const el = $('main');
    el.querySelectorAll('[data-eve]').forEach(b => { b.onclick = () => eventDialog(list.find(e => e.id === +b.dataset.eve), again, mode); });
    el.querySelectorAll('[data-eva2]').forEach(b => { b.onclick = () => answersDialog(list.find(e => e.id === +b.dataset.eva2), again); });
    el.querySelectorAll('[data-evi]').forEach(b => { b.onclick = () => inviteDialog(list.find(e => e.id === +b.dataset.evi), again); });
    el.querySelectorAll('[data-evp]').forEach(b => { b.onclick = () => helpers(list.find(e => e.id === +b.dataset.evp), again); });
    el.querySelectorAll('[data-eva]').forEach(b => { b.onclick = async () => {
      const on = b.dataset.on === '1', e = list.find(x => x.id === +b.dataset.eva);
      try { await api(`events/${e.id}/active`, 'POST', { active: on }); toast(on ? `„${e.title}“ ist aktiv – steht am Tablet und in der Mitglieder-App.` : `„${e.title}“ ist deaktiviert – nicht am Tablet, nicht in der Mitglieder-App.`); again(); } catch (x) { fail(x); }
    }; });
    el.querySelectorAll('[data-evc]').forEach(b => { b.onclick = () => closeEvent(list.find(e => e.id === +b.dataset.evc), again); });
    calWire(el, again, path => { const e = list.find(x => 'events/' + x.id === path); eventDialog(e, again, mode, { calPick: e.ical_hint }); });
    /* Aus dem Vereinskalender: als Termin, Einsatz oder Dienstplan – Fenster vorbelegt, beim Speichern verknüpft */
    el.querySelectorAll('[data-calt]').forEach(b => { b.onclick = () => eventDialog(null, again, 'termin', { preset: kal.rows[+b.dataset.calt] }); });
    el.querySelectorAll('[data-cale]').forEach(b => { b.onclick = () => eventDialog(null, again, 'einsatz', { preset: kal.rows[+b.dataset.cale], saved: T('Einsatz gespeichert – er steht unter „Einsätze“.') }); });
    el.querySelectorAll('[data-calpl]').forEach(b => { b.onclick = () => planDialog(null, id => GK.openDetail('dienstplan', id), { preset: kal.rows[+b.dataset.calpl] }); });
  }
  /* ---------------------------------------------------------------- Aufgaben */
  /** Frist als Wort: „überfällig“, „heute fällig“, „morgen fällig“, „in 6 Tagen fällig“ – dazu die Farbe des Schildes */
  const dueTag = t => t.status === 'erledigt' ? ['g', 'erledigt'] : t.days < 0 ? ['r', 'überfällig'] : t.days === 0 ? ['a', 'heute fällig'] : t.days === 1 ? ['a', 'morgen fällig'] : t.days <= 3 ? ['a', `in ${t.days} Tagen fällig`] : ['', `in ${t.days} Tagen fällig`];
  async function renderAufgaben() {
    await metaNow();
    const d = await api('tasks?f=' + st.tf);
    const list = d.items, wd = x => new Date(x + 'T12:00:00').toLocaleDateString('de-DE', { weekday: 'short' });
    const row = t => `<div class="aw-ev${t.status === 'erledigt' ? ' off' : ''}">
        <div class="aw-date"><b>${t.due.slice(8, 10)}.${t.due.slice(5, 7)}.</b><span>${wd(t.due)}</span></div>
        <div style="min-width:0"><h4><span translate="no" id="tkt${t.id}">${esc(t.title)}</span> ${pill(dueTag(t))}${t.member_id ? '' : ' ' + pill(['a', 'ohne Person'])}</h4>
          <div class="muted">${[t.member_id ? GK.lastFirst(t.name) : '', `Frist ${deDate(t.due)}`, t.status === 'erledigt' && t.done_at ? T('erledigt am {0}', [deDate(t.done_at.slice(0, 10))]) + (t.done_by === 'mitglied' ? ' ' + T('(von der Person selbst)') : '') : '',
            t.returned && !t.member_id ? (t.returned_name ? T('zurückgegeben von {0}', [GK.lastFirst(t.returned_name)]) : T('zurückgegeben')) : ''].filter(Boolean).map(esc).join(' · ')}</div>
          ${t.note ? `<div class="muted" translate="no" style="white-space:pre-wrap">${esc(t.note)}</div>` : ''}${t.feedback ? `<div class="muted">Rückmeldung: <span translate="no">${esc(t.feedback)}</span></div>` : ''}</div>
        <div class="acts">${t.status === 'erledigt' ? `<button class="btn small" data-tk-open="${t.id}">Wieder öffnen</button>` : `<button class="btn small" data-tk-done="${t.id}" aria-label="${esc(T('Als erledigt markieren'))}" aria-describedby="tkt${t.id}">Erledigt</button>`}<button class="btn small" data-tk-edit="${t.id}">Bearbeiten</button></div></div>`;
    head('Aufgaben', 'Wer macht was bis wann? Teile eine Aufgabe einer Person zu – sie sieht sie in der App und hakt sie ab.');
    $('main').insertAdjacentHTML('beforeend', `<div class="toolbar"><button class="btn primary" id="tkNew">+ Neue Aufgabe</button></div>
      <div class="filterbar">${chips('tkSeg', [['offen', 'Offen', d.counts.offen], ['ueberfaellig', 'Überfällig', d.counts.ueberfaellig], ['erledigt', 'Erledigt', d.counts.erledigt], ['alle', 'Alle', d.counts.alle]], st.tf)}</div>
      <div class="card"><h3>${esc({ offen: 'Offene Aufgaben', ueberfaellig: 'Überfällige Aufgaben', erledigt: 'Erledigte Aufgaben', alle: 'Alle Aufgaben' }[st.tf])}</h3>${list.length ? list.map(row).join('')
        : `<p class="empty">${st.tf === 'offen' ? 'Keine offene Aufgabe – oben „+ Neue Aufgabe“ anlegen.' : st.tf === 'ueberfaellig' ? 'Nichts überfällig.' : st.tf === 'erledigt' ? 'Noch nichts erledigt.' : 'Noch keine Aufgabe angelegt.'}</p>`}</div>`);
    const again = () => renderAufgaben().catch(fail);
    onChips('tkSeg', f => { st.tf = f; again(); });
    $('tkNew').onclick = () => taskDialog(null, again);
    const el = $('main');
    el.querySelectorAll('[data-tk-edit]').forEach(b => { b.onclick = () => taskDialog(list.find(t => t.id === +b.dataset.tkEdit), again); });
    el.querySelectorAll('[data-tk-done]').forEach(b => { b.onclick = () => GK.busy(b, async () => { try { await api(`tasks/${b.dataset.tkDone}/done`, 'POST', { done: true }); toast('Als erledigt abgehakt.'); again(); } catch (x) { fail(x); } }); });
    el.querySelectorAll('[data-tk-open]').forEach(b => { b.onclick = () => GK.busy(b, async () => { try { await api(`tasks/${b.dataset.tkOpen}/done`, 'POST', { done: false }); toast('Wieder offen.'); again(); } catch (x) { fail(x); } }); });
  }
  function taskDialog(t, after) {
    const people = st.meta.members;
    dialog(`<h2>${t ? 'Aufgabe bearbeiten' : 'Neue Aufgabe'}</h2><div class="aw-grid" style="--c:3">
      <label class="f wall">Was ist zu tun?<textarea id="tkT" required data-grow rows="1" maxlength="120" placeholder="z. B. Pokale für die Clubmeisterschaft bestellen">${esc(t ? t.title : '')}</textarea></label>
      <label class="f">Verantwortlich<select id="tkM">${opt('', 'noch niemand', t ? t.member_id : '')}${people.map(p => opt(p.id, GK.lastFirst(p.name), t ? t.member_id : '')).join('')}</select></label>
      <label class="f">Frist<input id="tkD" type="date" value="${esc(t ? t.due : '')}"></label>
      <label class="f">Erinnerung (Tage vorher)<input id="tkR" inputmode="numeric" maxlength="2" value="${t ? t.remind_days : 3}"></label>
      <label class="f wall">Notiz (freiwillig)<textarea id="tkN" data-grow rows="2" maxlength="500" placeholder="Was genau? Wo gibt es Näheres?">${esc(t ? t.note : '')}</textarea></label></div>
      <p class="muted s">Bei Erinnerung 0 gibt es keine Vorab-Erinnerung. Bitte keine persönlichen Daten Dritter in die Notiz schreiben. Nur die zugeteilte Person und die Verwaltung sehen die Aufgabe.</p>
      ${t ? '<div class="row" style="margin-top:18px"><button class="btn danger" id="tkDel">Aufgabe löschen …</button></div>' : ''}
      <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="tkOk">Speichern</button></div>`);
    $('c').onclick = closeDialog;
    $('tkOk').onclick = () => GK.busy($('tkOk'), async () => {
      const body = { title: val('tkT'), member_id: val('tkM') || null, due: val('tkD'), remind_days: val('tkR') === '' ? 3 : val('tkR'), note: val('tkN') };
      try { if (t) await api('tasks/' + t.id, 'PUT', body); else await api('tasks', 'POST', body); closeDialog(); toast('Gespeichert.'); after(); } catch (x) { fail(x); }
    });
    if ($('tkDel')) $('tkDel').onclick = () => confirmIn(T('Aufgabe „{0}“ löschen?', [t.title]), 'Sie verschwindet auch aus der Mitglieder-App.', 'Aufgabe löschen', async () => {
      try { await api('tasks/' + t.id, 'DELETE'); closeDialog(); toast('Aufgabe gelöscht.'); after(); } catch (x) { fail(x); }
    }, () => taskDialog(t, after));
  }
  /** mode: 'termin' (Reiter „Termine“: Art fest) oder 'einsatz' (Reiter „Einsätze“: nur Helfer-Arten) */
  /** vk.preset = Eintrag des Vereinskalenders (neuer Termin daraus, vorbelegt und verknüpft), vk.calPick = vorgeschlagener Eintrag zum Verknüpfen */
  function eventDialog(e, after, mode = e && e.kind === 'termin' ? 'termin' : 'einsatz', vk = {}) {
    const dur = e && e.start && e.end ? '' : '', tmMode = mode === 'termin', d0 = e || vk.preset || null;
    const kinds = Object.entries(KIND).filter(([k]) => (k === 'termin') === tmMode);
    dialog(`<h2>${tmMode ? (e ? 'Termin bearbeiten' : 'Neuer Termin') : e ? 'Einsatz bearbeiten' : 'Neuer Einsatz'}</h2><div class="aw-grid" style="--c:3">
      <label class="f"${tmMode ? ' style="display:none"' : ''}>Art<select id="evK">${kinds.map(([k, l]) => opt(k, l, e ? e.kind : kinds[0][0])).join('')}</select></label><label class="f ${tmMode ? 'wall' : 'w2'}">Titel<textarea id="evT" required data-grow rows="1" placeholder="${tmMode ? 'z. B. Weihnachtsfeier' : 'z. B. Frühjahrsputz Plätze'}">${esc(d0 ? d0.title : '')}</textarea></label>
      <label class="chk wall aw-notermin" style="min-height:32px"><input type="checkbox" id="evPm" ${e && e.permanent ? 'checked' : ''}> Dauerhaft – ganzjährig ohne festen Termin (z. B. Thekendienst), am Tablet jederzeit wählbar</label>
      <label class="f aw-dated">Datum<input id="evD" type="date" value="${esc(d0 ? d0.date : st.meta.today)}"></label><label class="f aw-dated">Von<input id="evS" type="time" value="${esc(d0 ? d0.start || '' : '')}"></label><label class="f aw-dated">Bis<input id="evE" type="time" value="${esc(d0 ? d0.end || '' : '')}"></label>
      <label class="f w2" id="evPL">Ort / Treffpunkt<input id="evP" value="${esc(d0 ? d0.place || '' : '')}"></label><label class="f aw-dated"><span id="evNL">Helfer gesucht (leer = beliebig)</span><input id="evN" inputmode="numeric" value="${e && e.slots ? e.slots : ''}"></label>
      <label class="chk w2 aw-termin" style="min-height:40px;align-self:end"><input type="checkbox" id="evSC" ${!e || e.show_count !== 0 ? 'checked' : ''}> Zahl der Zusagen in der App zeigen</label>
      <label class="f aw-dated aw-termin">Antwort bis (leer = bis zum Termin)<input id="evF" type="date" value="${esc(e ? e.deadline || '' : '')}"></label>
      <label class="f wall">Hinweis<input id="evX" value="${esc(d0 ? d0.note || '' : '')}" placeholder="${tmMode ? 'z. B. Bitte Begleitung angeben' : 'z. B. Arbeitshandschuhe mitbringen'}"></label>
      ${e ? '' : '<label class="f aw-dated">Wiederholen (Wochen)<input id="evR" inputmode="numeric" placeholder="0"></label>'}
      <label class="chk ${e ? 'wall' : 'w2'}" id="evAL" style="min-height:40px;align-self:end"><input type="checkbox" id="evA" ${!e || !e.cancelled ? 'checked' : ''}> Aktiv – steht am Tablet und in der Mitglieder-App</label>
      <label class="f wall" id="evCalL" style="display:none">Gleicher Eintrag im Vereinskalender<select id="evCal"></select></label>
      <div class="wall aw-termin"><h3 class="aw-lbl" style="margin:0 0 8px">Eingeladen</h3><div class="aw-cons" role="radiogroup" aria-label="${esc(T('Eingeladen'))}">
          <label class="chk"><input type="radio" name="evIt" value="alle" ${e && e.invite ? '' : 'checked'}> Alle Mitglieder</label>
          <label class="chk"><input type="radio" name="evIt" value="wahl" ${e && e.invite ? 'checked' : ''}> ${st.meta.invite_depts.length ? 'Bestimmte Abteilungen und Personen' : 'Bestimmte Personen'}</label></div>
        <div class="aw-pick" id="evItP"></div>
        <p class="muted s" id="evItH" style="margin:6px 0 0">Nur Eingeladene sehen den Termin in der App, können antworten und bekommen Einladung und Erinnerungen.</p></div>
      <div class="wall aw-termin"><h3 class="aw-lbl" style="margin:0 0 4px">Mitbringliste (freiwillig)</h3><p class="muted s" style="margin:0 0 8px">Was gesucht wird und wie oft, z. B. Salat – 4. Mitglieder wählen bei „Ich komme“ einen Posten und schreiben, was genau sie mitbringen.</p>
        <div class="aw-grid" style="--c:3" id="evBL"></div><div class="row" style="margin-top:8px"><button class="btn small" type="button" id="evBA">+ Posten</button></div></div>
      ${e ? '' : '<label class="chk wall aw-termin" style="min-height:32px"><input type="checkbox" id="evInv" checked> Nach dem Speichern einladen (Push in der App oder E-Mail mit Antwort-Link)</label>'}</div>
      ${e ? `<div class="row" style="margin-top:18px"><button class="btn danger" id="evDel">${tmMode ? 'Termin löschen …' : 'Einsatz löschen …'}</button></div>` : ''}
      <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="evOk">Speichern</button></div>`);
    void dur;
    /* Mitbringliste: je Posten Bezeichnung und Anzahl; ein Posten mit Einträgen lässt sich nur verkleinern, nicht entfernen (die Einträge gingen sonst still verloren) */
    const bringRow = p => `<label class="f w2" data-br="${p.id || ''}">Posten<textarea data-bl data-grow rows="1" maxlength="60" placeholder="z. B. Salat">${esc(p.label || '')}</textarea></label>
      <label class="f" data-bn>${p.taken ? esc(T('Anzahl gesucht ({0} eingetragen)', [p.taken])) : 'Anzahl gesucht'}<span class="aw-bq"><input data-bq inputmode="numeric" maxlength="2" value="${p.need || 1}"><button class="btn" type="button" data-bx title="${esc(p.taken ? T('Hat schon Einträge – erst unter „Antworten“ ändern') : T('Posten entfernen'))}" ${p.taken ? 'disabled' : ''}>Entfernen</button></span></label>`;
    const bringAdd = p => { $('evBL').insertAdjacentHTML('beforeend', bringRow(p)); const rows = $('evBL').querySelectorAll('[data-bx]'), bx = rows[rows.length - 1], ta = $('evBL').querySelectorAll('[data-bl]'); GK.fit(ta[ta.length - 1]);
      bx.onclick = () => { const q = bx.closest('[data-bn]'), l = q.previousElementSibling; l.remove(); q.remove(); }; };
    ((e && e.bring) || []).forEach(bringAdd);
    $('evBA').onclick = () => { bringAdd({}); const ins = $('evBL').querySelectorAll('[data-bl]'); ins[ins.length - 1].focus(); };
    /* Eingeladen: Abteilungen (aus der Mitgliederverwaltung) und einzelne Mitglieder als Chips – gleiche Bedienung wie die Empfänger unter Nachrichten */
    const itSpec = { groups: ((e && e.invite && e.invite.depts) || []).map(v => ({ t: 'dept', v })), members: ((e && e.invite && e.invite.members) || []).slice() };
    const people = st.meta.members.map(p => ({ id: p.id, name: GK.lastFirst(p.name), info: '' })).sort((a, b) => a.name.localeCompare(b.name, 'de'));
    if (GK.chipPicker) GK.chipPicker($('evItP'), itSpec, { groups: st.meta.invite_depts.map(d => ({ t: 'dept', v: d.id, label: T('Abteilung {0}', [d.name]), n: d.n })), members: people }, { placeholder: T(st.meta.invite_depts.length ? 'Abteilung oder Name …' : 'Name …') });
    const itPaint = () => { const w = ($('dialog').querySelector('input[name=evIt]:checked') || {}).value === 'wahl'; $('evItP').style.display = w ? '' : 'none'; };
    $('dialog').querySelectorAll('input[name=evIt]').forEach(r => { r.onchange = itPaint; }); itPaint();
    const itRead = () => (($('dialog').querySelector('input[name=evIt]:checked') || {}).value === 'wahl' ? { depts: itSpec.groups.filter(g => g.t === 'dept').map(g => +g.v), members: itSpec.members.slice() } : 'alle');
    const bringRead = () => [...$('evBL').querySelectorAll('[data-br]')].map(l => ({ id: +l.dataset.br || null, label: l.querySelector('[data-bl]').value.trim(), need: +l.nextElementSibling.querySelector('[data-bq]').value || 1 })).filter(x => x.label);
    const pmPaint = () => { const tm = val('evK') === 'termin', pm = $('evPm').checked && !tm; $('dialog').querySelectorAll('.aw-dated').forEach(x => { x.style.display = pm ? 'none' : ''; });
      $('dialog').querySelectorAll('.aw-termin').forEach(x => { x.style.display = tm ? '' : 'none'; }); $('dialog').querySelectorAll('.aw-notermin').forEach(x => { x.style.display = tm ? 'none' : ''; });
      $('evNL').textContent = tm ? 'Höchstzahl (leer = beliebig)' : 'Helfer gesucht (leer = beliebig)'; $('evPL').classList.toggle('wall', pm); $('evPL').classList.toggle('w2', !pm); if (!e) { $('evAL').classList.toggle('wall', pm); $('evAL').classList.toggle('w2', !pm); } };
    $('evPm').onchange = () => { if ($('evPm').checked && val('evK') === 'arbeit' && !val('evT')) { $('evK').value = 'theke'; $('evT').value = 'Thekendienst'; GK.fit($('evT')); } pmPaint(); };
    $('evK').onchange = pmPaint;
    pmPaint();
    /* Gleicher Eintrag im Vereinskalender (nicht bei dauerhaften Diensten) */
    const cf = calField('evCal', 'evCalL', 'event', e, vk, () => ({ date: val('evD'), title: val('evT'), start: val('evS') }), () => $('evPm').checked && val('evK') !== 'termin');
    $('evD').addEventListener('change', cf.load); $('evPm').addEventListener('change', cf.paint); $('evK').addEventListener('change', cf.paint);
    $('c').onclick = closeDialog;
    $('evOk').onclick = () => GK.busy($('evOk'), async () => {
      if (!val('evT').trim() && val('evK') === 'termin') { $('evT').dataset.feld = 'evT'; GK.formError(null, 'Bitte einen Titel eintragen, z. B. „Sommerfest“.', 'evT'); return; }
      const body = { permanent: $('evPm').checked, kind: val('evK'), title: val('evT'), date: val('evD') || st.meta.today, start: val('evS'), end: val('evE'), place: val('evP'), slots: val('evN') || null, note: val('evX'), deadline: val('evF') || null, ical: cf.read(), ...(val('evK') === 'termin' ? { show_count: $('evSC').checked, bring: bringRead(), invite_to: itRead() } : {}) };
      try {
        if (e) { await api('events/' + e.id, 'PUT', { ...body, active: $('evA').checked }); closeDialog(); toast('Gespeichert.'); after(); return; }
        const r = await api('events', 'POST', { ...body, active: $('evA').checked, repeat_weeks: val('evR') || 0 });
        const inviteNow = body.kind === 'termin' && $('evInv') && $('evInv').checked && $('evA').checked;
        closeDialog(); toast(vk.saved || 'Gespeichert.'); after();
        if (inviteNow) { const n = (await api('events')).find(x => x.id === r.ids[0]); if (n) inviteDialog(n, after, null, r.ids.slice(1)); }   // gleich das Fenster „Einladen“: Wege und Text prüfen, dann senden (bei Wiederholung für alle Termine)
      } catch (x) { fail(x); }
    });
    if ($('evDel')) $('evDel').onclick = () => (tmMode ? confirmIn(T('Termin „{0}“ löschen?', [e.title]), e.yes_n + e.no_n ? T('{0} Antworten und die Mitbringliste werden mit entfernt.', [e.yes_n + e.no_n]) : 'Der Termin verschwindet aus der Mitglieder-App.', 'Termin löschen', async () => {
      try { await api('events/' + e.id, 'DELETE'); closeDialog(); toast('Termin gelöscht.'); after(); } catch (x) { fail(x); }
    }, () => eventDialog(e, after, mode)) : confirmIn(`Einsatz „${e.title}“ löschen?`, e.signups && e.signups.length ? `${e.signups.length} eingetragene Helfer werden mit entfernt.` : 'Der Einsatz verschwindet aus Tablet und Mitglieder-App.', 'Einsatz löschen', async () => {
      try { await api('events/' + e.id, 'DELETE'); closeDialog(); toast('Einsatz gelöscht.'); after(); } catch (x) { fail(x); }
    }, () => eventDialog(e, after, mode)));
  }
  /** „Zuletzt erinnert am … (an n Mitglieder)“ – sonst (Antworten) nichts bzw. nie (Fenster „Erinnern“) „Noch nicht erinnert.“ */
  const erinnert = (d, nie = '') => { const t = d.remind_at ? T(d.remind_n === 1 ? 'Zuletzt erinnert am {0} um {1} Uhr (an 1 Mitglied)' : 'Zuletzt erinnert am {0} um {1} Uhr (an {2} Mitglieder)', [deDate(d.remind_at.slice(0, 10)), d.remind_at.slice(11, 16), d.remind_n]) : nie && T(nie); return t ? `<p class="muted s aw-erinnert" style="margin:6px 0 0">${esc(t)}</p>` : ''; };
  /** Termin: wer kommt (mit Personen), wer nicht, wer hat noch nicht geantwortet – die Verwaltung kann auch für ein Mitglied antworten (z. B. telefonisch) */
  async function answersDialog(e, after) {
    const d = await api(`events/${e.id}/answers`).catch(fail); if (!d) return;
    const sum = d.yes.reduce((x, r) => x + r.persons, 0);
    const BR = d.bring, bringLine = r => (r.answer === 'ja' && r.bring_label ? `${T('bringt {0}', [r.bring_label])}${r.bring_text ? `: ${r.bring_text}` : ''}` : '');
    /* eine Zeile je Mitglied mit festen Spalten: Name | Antwort | Anzahl | Bringt mit – Anzahl und Posten nur bei „kommt“ sichtbar, ihr Platz bleibt sonst frei */
    const person = r => `<div class="aw-ar${r.answer === 'ja' ? ' aw-ja' : ''}" data-m="${r.member_id}"><span class="aw-an" translate="no">${esc(GK.lastFirst(r.name))}${r.note ? ` <span class="muted">· ${esc(r.note)}</span>` : ''}${bringLine(r) ? ` <span class="muted" data-bt="${r.member_id}">· ${esc(bringLine(r))}</span>` : ''}</span>${sel(r)}</div>`;
    /* Posten für ein Mitglied mitsetzen: volle Posten nicht wählbar (außer dem eigenen) */
    const bsel = r => `<select data-b="${r.member_id}" aria-label="${esc(T('Bringt mit'))}">${opt('', 'bringt nichts mit', r.bring_id || '')}${BR.map(p => { const full = p.taken >= p.need && p.id !== r.bring_id; return `<option value="${p.id}" ${p.id === r.bring_id ? 'selected' : ''} ${full ? 'disabled' : 'translate="no"'}>${esc(full ? T('{0} (vollständig)', [p.label]) : p.label)}</option>`; }).join('')}</select>`;
    const sel = r => `<select data-a="${r.member_id}" aria-label="Antwort">${opt('', 'keine Antwort', r.answer || '')}${opt('ja', 'kommt', r.answer || '')}${opt('nein', 'kommt nicht', r.answer || '')}</select><input data-p="${r.member_id}" inputmode="numeric" value="${r.persons || 1}" aria-label="Personen">${BR.length ? bsel(r) : ''}`;
    /* Übersicht je Posten mit Namen („Nachname, Vorname“) – nur hier, die App zeigt keine Namen */
    const bringBox = !BR.length ? '' : `<h3 class="aw-lbl" style="margin:14px 0 6px">Mitbringliste</h3><div>${BR.map(p => `<div class="aw-brow"><span><b translate="no">${esc(p.label)}</b> <span class="muted">${esc(T('{0} von {1}', [p.taken, p.need]))}</span></span>${pill(p.taken >= p.need ? ['g', 'vollständig'] : ['a', `noch ${p.need - p.taken} gesucht`])}
      <span class="muted s aw-bwho" translate="no">${p.who.length ? p.who.map(w => esc(GK.lastFirst(w.name) + (w.text ? ` (${w.text})` : ''))).join(' · ') : `<span translate="yes">${esc('noch niemand')}</span>`}</span></div>`).join('')}</div>`;
    /* die Überschrift des ersten Blocks trägt die Spaltenköpfe (am Handy ausgeblendet, dort benennen die Felder sich selbst) */
    const block = (title, list, kopf) => `<div class="aw-ar aw-ahd"><h3 class="aw-lbl">${esc(title)} (${list.length})</h3>${kopf && list.length ? `<span class="aw-lbl">Antwort</span><span class="aw-lbl">Anzahl</span>${BR.length ? '<span class="aw-lbl">Bringt mit</span>' : ''}` : ''}</div>${list.length ? `<div class="aw-al">${list.map(person).join('')}</div>` : '<p class="empty">Niemand.</p>'}`;
    dialog(`<h2>Antworten: ${esc(e.title)}</h2><p class="muted" style="margin-top:0">${esc([deDate(e.date), e.start ? `${e.start} Uhr` : '', e.deadline ? `Antwort bis ${deDate(e.deadline)}` : ''].filter(Boolean).join(' · '))}</p>
      <div class="dkopf"><div class="aw-people" style="margin:0">${pill(['g', `${d.yes.length} ${d.yes.length === 1 ? 'Zusage' : 'Zusagen'} · ${sum} ${sum === 1 ? 'Person' : 'Personen'}${e.slots ? ` von ${e.slots}` : ''}`])}${pill(['', `${d.no.length} ${d.no.length === 1 ? 'Absage' : 'Absagen'}`])}${d.none.length ? pill(['a', `${d.none.length} ohne Antwort`]) : ''}</div></div>
      ${erinnert(d.event)}<div${BR.length ? ' class="aw-amb"' : ''}>${bringBox}${block('Kommen', d.yes, true)}${block('Kommen nicht', d.no)}${block('Noch keine Antwort', d.none)}</div>
      <div class="btns"><a class="btn" href="${BASE}events/${e.id}/answers.xlsx" id="anX">Excel</a>${e.cancelled || e.date < st.meta.today ? '' : '<button class="btn" id="anInv">Einladen …</button>'}<button class="btn" id="anAsk" ${d.none.length && !e.cancelled ? '' : 'disabled'}>Ohne Antwort erinnern</button><button class="btn primary" id="c">Fertig</button></div>`, !!BR.length);   // mit Mitbringliste breites Fenster: vier Spalten, der Name behält Platz
    const dlg = $('dialog');
    dlg.querySelectorAll('select[data-a]').forEach(sl => { sl.onchange = async () => {
      const id = +sl.dataset.a, p = dlg.querySelector(`input[data-p="${id}"]`);
      try { await api(`events/${e.id}/signup`, 'POST', sl.value ? { member_id: id, answer: sl.value, persons: +p.value || 1 } : { member_id: id, remove: true }); sl.closest('.aw-ar').classList.toggle('aw-ja', sl.value === 'ja'); toast('Gespeichert.'); answersDialog(e, after); } catch (x) { fail(x); }   // neu laden: Zähler, Gruppen und Mitbringliste stimmen sofort
    }; });
    // Posten ändern: neu laden, damit Übersicht und „vollständig“ stimmen (ein anderer Posten bekommt keinen alten Text)
    dlg.querySelectorAll('select[data-b]').forEach(bs => { bs.onchange = async () => {
      const id = +bs.dataset.b, r = d.yes.find(x => x.member_id === id), p = dlg.querySelector(`input[data-p="${id}"]`);
      try { await api(`events/${e.id}/signup`, 'POST', { member_id: id, answer: 'ja', persons: +p.value || 1, bring_id: +bs.value || null, ...(r && r.bring_id === (+bs.value || null) ? {} : { bring_text: '' }) }); toast('Gespeichert.'); answersDialog(e, after); } catch (x) { fail(x); answersDialog(e, after); }
    }; });
    dlg.querySelectorAll('input[data-p]').forEach(p => { p.onchange = () => { const sl = dlg.querySelector(`select[data-a="${p.dataset.p}"]`); if (sl.value === 'ja') api(`events/${e.id}/signup`, 'POST', { member_id: +p.dataset.p, answer: 'ja', persons: +p.value || 1 }).then(() => toast('Gespeichert.')).catch(fail); }; });
    if ($('anInv')) $('anInv').onclick = () => inviteDialog(e, after, () => answersDialog(e, after));
    $('anAsk').onclick = () => askDialog(e, after, () => answersDialog(e, after));
    $('c').onclick = () => { closeDialog(); after(); };
  }
  /** Wahl „Standardtext / vor dem Versenden anpassen / nur Push“ und das Feld für Betreff und Text – gemeinsam für Einladen und Erinnern (p: Kennung der Elemente, head: schon übersetzte Überschrift, d: Antwort des Servers mit subject, text, saved, stale) */
  function textBlock(d, p, head) {
    const modes = `<h3 class="aw-lbl" style="margin:14px 0 8px">${esc(head)}</h3>
      <div class="aw-cons" role="radiogroup" aria-label="${esc(head)}">
        <label class="chk"><input type="radio" name="${p}Mode" value="standard" ${d.saved && !d.stale ? '' : 'checked'}> Standardtext senden</label>
        <label class="chk"><input type="radio" name="${p}Mode" value="custom" ${d.saved && !d.stale ? 'checked' : ''}> Vor dem Versenden anpassen</label>
        <label class="chk"><input type="radio" name="${p}Mode" value="push"> Nur Push (keine E-Mail)</label></div>`;
    const edit = `      <div id="${p}Edit" class="aw-grid" style="--c:1;margin-top:12px;display:none">
        <label class="f">Betreff<input id="${p}Sub" maxlength="200" translate="no" value="${esc(d.saved ? d.saved.subject : d.subject)}"></label>
        <label class="f">Text<textarea id="${p}Txt" style="min-height:220px" maxlength="6000" translate="no">${esc(d.saved ? d.saved.text : d.text)}</textarea></label>
        <p class="muted s" style="margin:0">{Vorname} und {Verein} setzt Clubwerk für jede Person ein. Die Angaben zum Termin und die Knöpfe „Ich komme“ / „Ich komme nicht“ kommen von selbst dazu. Clubwerk merkt sich den zuletzt verwendeten Text für diesen Termin.</p>${d.saved ? `<p class="muted s" style="margin:0;display:flex;gap:12px;align-items:center;flex-wrap:wrap">${d.stale ? `<span>${esc(T('Der Termin wurde seit dem letzten Versand geändert – bitte den Text prüfen.'))}</span>` : ''}<span>${esc(T('Zuletzt verwendeter Text vom {0}, {1}', [`${d.saved.at.slice(8, 10)}.${d.saved.at.slice(5, 7)}.`, d.saved.at.slice(11, 16)]))}</span><button class="btn small" id="${p}Reset" type="button">${esc(T('Standardtext wiederherstellen'))}</button></p>` : ''}</div>`;
    return { modes, edit };
  }
  /** Einladen: Push für alle mit Push in der App, E-Mail mit Antwort-Link für die übrigen Eingeladenen mit Adresse – wer schon eingeladen ist oder geantwortet hat, bekommt nichts.
   *  Text: Standardtext senden, vor dem Versenden anpassen (der zuletzt verwendete Text bleibt je Termin gemerkt) oder nur Push. */
  async function inviteDialog(e, after, back, more = [], keep = null) {
    const d = await api(`events/${e.id}/invite`).catch(fail); if (!d) return;
    if (d.job) return inviteProgress(e, [d.job], after);   // läuft schon ein Versand für diesen Termin: dessen Fortschritt statt eines neuen Starts
    const tb = textBlock(d, 'iv', T('E-Mail an die Eingeladenen'));
    dialog(`<h2>Einladen: <span translate="no">${esc(e.title)}</span></h2><p class="muted" style="margin-top:0">${esc([deDate(e.date), e.start ? `${e.start} Uhr` : '', e.deadline ? `Antwort bis ${deDate(e.deadline)}` : ''].filter(Boolean).join(' · '))}</p>
      <div class="aw-people" style="margin:0 0 4px">${pill(['g', T('{0} per Push', [d.push])])}<span id="ivMailP">${pill(['g', T('{0} per E-Mail', [d.mail - (d.via || 0)])])}${d.via ? pill(['g', T('{0} per E-Mail an Familienoberhaupt/Zahler', [d.via])]) : ''}${d.nach ? pill(['b', T('{0} E-Mails nachgereicht (bisher nur Push)', [d.nach])]) : ''}</span>${d.none ? pill(['a', T('{0} weder App noch E-Mail', [d.none])]) : ''}${d.done ? pill(['', T('{0} schon eingeladen', [d.done])]) : ''}${d.answered ? pill(['', T('{0} haben schon geantwortet', [d.answered])]) : ''}</div>
      <p class="muted s" style="margin:6px 0 0">${esc(T('Wer eine E-Mail-Adresse hat, bekommt die E-Mail; wer die App mit Push hat, zusätzlich Push. Eine Person kann in beiden Zahlen stehen.'))}</p>
      ${d.why ? `<p class="muted s" style="margin:6px 0 0">${esc(d.why)}</p>` : ''}${more.length ? `<p class="muted s" style="margin:6px 0 0">${esc(T('Die Einladung geht auch zu den {0} weiteren Terminen der Wiederholung (Zahlen oben: erster Termin).', [more.length]))}</p>` : ''}${d.active ? '' : `<p class="muted s" style="margin:6px 0 0">${esc('Der Termin ist vorbei oder deaktiviert – einladen geht nicht mehr.')}</p>`}
      ${tb.modes}
      <label class="chk" style="margin-top:12px"><input type="checkbox" id="ivAuto" data-nodirty ${d.auto ? 'checked' : ''}> Neue Mitglieder automatisch nachladen</label>
      <p class="muted s" style="margin:4px 0 0">${esc(T('Einmal täglich lädt Clubwerk Mitglieder ein, die neu zur Auswahl „Eingeladen“ gehören – mit dem zuletzt gespeicherten Text dieses Termins, solange die Antwortfrist läuft.'))}</p>
      ${tb.edit}
      <div class="btns"><button class="btn ghost" id="c">${back ? 'Zurück' : 'Abbrechen'}</button><button class="btn" id="ivPrev">Vorschau</button><button class="btn primary" id="ivOk">Einladen</button></div>`);
    if (keep) { const r = $('dialog').querySelector(`input[name=ivMode][value="${keep.mode}"]`); if (r) r.checked = true; $('ivSub').value = keep.subject; $('ivTxt').value = keep.text; }   // zurück aus der Vorschau
    const mode = () => ($('dialog').querySelector('input[name=ivMode]:checked') || {}).value || 'standard';
    const paint = () => { const m = mode(); $('ivEdit').style.display = m === 'custom' ? '' : 'none'; $('ivMailP').style.opacity = m === 'push' ? '.45' : ''; $('ivOk').disabled = !d.active || !(more.length || d.push + (m === 'push' ? 0 : d.mail)); $('ivPrev').disabled = m === 'push' || !d.mail; };
    $('dialog').querySelectorAll('input[name=ivMode]').forEach(r => { r.onchange = paint; }); paint();
    $('c').onclick = () => { if (back) back(); else closeDialog(); };
    $('ivAuto').onchange = () => api(`events/${e.id}/invite-auto`, 'POST', { on: $('ivAuto').checked }).then(() => toast('Gespeichert.')).catch(x => { $('ivAuto').checked = !$('ivAuto').checked; fail(x); });
    if ($('ivReset')) $('ivReset').onclick = () => GK.busy($('ivReset'), async () => { try { await api(`events/${e.id}/invite`, 'DELETE'); inviteDialog(e, after, back, more); } catch (x) { fail(x); } });
    // genau die E-Mails, die „Einladen“ verschickt (Mailart arbeitseinsatz.termin) – mit Platzhalter statt Antwort-Link
    $('ivPrev').onclick = () => { const k = { mode: mode(), subject: val('ivSub'), text: $('ivTxt').value };
      GK.mailVorschau({ art: 'arbeitseinsatz.termin', params: { id: e.id, ...k }, titel: T('Vorschau der Einladung'), zurueck: () => inviteDialog(e, after, back, more, k) }).catch(fail); };
    $('ivOk').onclick = () => GK.busy($('ivOk'), async () => {
      const body = mode() === 'custom' ? { mode: 'custom', subject: val('ivSub'), text: $('ivTxt').value } : { mode: mode() }, jobs = [];
      try {
        // der Versand läuft im Server weiter; die Anfrage kommt sofort mit der Auftragsnummer zurück (läuft schon einer: dessen Nummer)
        for (const id of [e.id, ...more]) { try { jobs.push((await api(`events/${id}/invite`, 'POST', body)).job); } catch (x) { if (x.status === 409 && x.job) jobs.push(x.job); else throw x; } }
      } catch (x) { if (!jobs.length) return fail(x); toast(x.message, true); }
      inviteProgress(e, jobs, after);
    });
  }
  /** Ohne Antwort erinnern: wie „Einladen“ erst ansehen, dann senden – Zahlen (Push / E-Mail / keins von beiden), Text prüfen und anpassen, Vorschau im Mail-Rahmen.
   *  Nichts geht ohne „Erinnern“ raus; die automatische Erinnerung vor Fristende nimmt denselben gemerkten Text. */
  async function askDialog(e, after, back, keep = null) {
    const d = await api(`events/${e.id}/ask`).catch(fail); if (!d) return;
    if (d.job) return inviteProgress(e, [d.job], after, 'Erinnern');   // läuft schon eine Erinnerung für diesen Termin
    const tb = textBlock(d, 'rm', T('E-Mail an alle ohne Antwort'));
    dialog(`<h2>Erinnern: <span translate="no">${esc(e.title)}</span></h2><p class="muted" style="margin-top:0">${esc([deDate(e.date), e.start ? `${e.start} Uhr` : '', e.deadline ? `Antwort bis ${deDate(e.deadline)}` : ''].filter(Boolean).join(' · '))}</p>
      <div class="aw-people" style="margin:0 0 4px">${pill(['g', T('{0} per Push', [d.push])])}<span id="rmMailP">${pill(['g', T('{0} per E-Mail', [d.mail - (d.via || 0)])])}${d.via ? pill(['g', T('{0} per E-Mail an Familienoberhaupt/Zahler', [d.via])]) : ''}</span>${d.none ? pill(['a', T('{0} weder App noch E-Mail', [d.none])]) : ''}</div>
      <p class="muted s" style="margin:6px 0 0">${esc(T('Erinnert werden alle Eingeladenen, die noch nicht geantwortet haben. Wer eine E-Mail-Adresse hat, bekommt die E-Mail; wer die App mit Push hat, zusätzlich Push. Eine Person kann in beiden Zahlen stehen.'))}</p>
      ${d.why ? `<p class="muted s" style="margin:6px 0 0">${esc(d.why)}</p>` : ''}${d.active ? '' : `<p class="muted s" style="margin:6px 0 0">${esc(T('Der Termin ist vorbei oder deaktiviert – erinnern geht nicht mehr.'))}</p>`}
      ${erinnert(d, 'Noch nicht erinnert.')}
      ${tb.modes}
      <p class="muted s" style="margin:12px 0 0">${esc(T('Einmal vor Ende der Antwortfrist erinnert Clubwerk noch einmal von selbst – mit dem zuletzt gespeicherten Text dieses Termins.'))}</p>
      ${tb.edit}
      <div class="btns"><button class="btn ghost" id="c">${back ? 'Zurück' : 'Abbrechen'}</button><button class="btn" id="rmPrev">Vorschau</button><button class="btn primary" id="rmOk">Erinnern</button></div>`);
    if (keep) { const r = $('dialog').querySelector(`input[name=rmMode][value="${keep.mode}"]`); if (r) r.checked = true; $('rmSub').value = keep.subject; $('rmTxt').value = keep.text; }   // zurück aus der Vorschau
    const mode = () => ($('dialog').querySelector('input[name=rmMode]:checked') || {}).value || 'standard';
    const paint = () => { const m = mode(); $('rmEdit').style.display = m === 'custom' ? '' : 'none'; $('rmMailP').style.opacity = m === 'push' ? '.45' : ''; $('rmOk').disabled = !d.active || !(d.push + (m === 'push' ? 0 : d.mail)); $('rmPrev').disabled = m === 'push' || !d.mail; };
    $('dialog').querySelectorAll('input[name=rmMode]').forEach(r => { r.onchange = paint; }); paint();
    $('c').onclick = () => { if (back) back(); else closeDialog(); };
    if ($('rmReset')) $('rmReset').onclick = () => GK.busy($('rmReset'), async () => { try { await api(`events/${e.id}/ask`, 'DELETE'); askDialog(e, after, back); } catch (x) { fail(x); } });
    $('rmPrev').onclick = () => { const k = { mode: mode(), subject: val('rmSub'), text: $('rmTxt').value };
      GK.mailVorschau({ art: 'arbeitseinsatz.termin-erinnerung', params: { id: e.id, ...k }, titel: T('Vorschau der Erinnerung'), zurueck: () => askDialog(e, after, back, k) }).catch(fail); };
    $('rmOk').onclick = () => GK.busy($('rmOk'), async () => {
      try {
        const r = await api(`events/${e.id}/ask`, 'POST', mode() === 'custom' ? { mode: 'custom', subject: val('rmSub'), text: $('rmTxt').value } : { mode: mode() });
        if (r.job) inviteProgress(e, [r.job], after, 'Erinnern'); else { closeDialog(); after(); toast(T('{0} per Push erinnert.', [r.push])); }
      } catch (x) { fail(x); }
    });
  }
  /** Fortschritt der Einladung im Fenster – schließen geht, der Versand läuft weiter; am Ende das Ergebnis */
  function inviteProgress(e, jobs, after, was = 'Einladen') {
    dialog(`<h2>${esc(was)}: <span translate="no">${esc(e.title)}</span></h2><div id="ivProg"></div>
      <div class="btns"><button class="btn primary" id="ivDone">${esc(T('Schließen'))}</button></div>`);
    $('ivDone').onclick = () => { closeDialog(); after(); };
    GK.versand($('ivProg'), () => api('versand?ids=' + jobs.join(',')), { onDone: () => { if ($('ivDone')) $('ivDone').textContent = T('Fertig'); } }).catch(fail);
  }
  function helpers(e, after) {
    const people = st.meta.members;
    dialog(`<h2>Helfer: ${esc(e.title)}</h2><p class="muted" style="margin-top:0">${deDate(e.date)} · Mitglieder tragen sich normalerweise selbst in der App ein; hier kannst du ergänzen oder austragen.</p>
      <div class="dkopf"><label class="f">Filtern<input id="hpQ" data-nodirty></label></div><div class="aw-cols" id="hpL">${people.map(p => `<label class="chk" data-n="${esc(p.name.toLowerCase())}"><input type="checkbox" value="${p.id}" ${e.signups.some(s => s.member_id === p.id) ? 'checked' : ''}> ${esc(GK.lastFirst(p.name))}</label>`).join('')}</div>
      <div class="btns"><button class="btn primary" id="c">Fertig</button></div>`);
    $('hpQ').oninput = () => { const q = val('hpQ').toLowerCase(); $('hpL').querySelectorAll('[data-n]').forEach(l => { l.style.display = !q || l.dataset.n.includes(q) ? '' : 'none'; }); };
    $('hpL').querySelectorAll('input').forEach(i => { i.onchange = () => api(`events/${e.id}/signup`, 'POST', { member_id: +i.value, remove: !i.checked }).catch(fail); });
    $('c').onclick = () => { closeDialog(); after(); };
  }
  function closeEvent(e, after) {
    const def = e.start && e.end ? (((+e.end.slice(0, 2) * 60 + +e.end.slice(3)) - (+e.start.slice(0, 2) * 60 + +e.start.slice(3))) + 1440) % 1440 || '' : '';
    dialog(`<h2>Stunden gutschreiben: ${esc(e.title)}</h2><p class="muted" style="margin-top:0">Alle angekreuzten Helfer bekommen die Stunden bestätigt. Wer schon Stunden zu diesem Einsatz hat, wird übersprungen.</p>
      <label class="f" style="max-width:240px">Dauer in Stunden<input id="ceM" inputmode="decimal" value="${def ? String(def / 60).replace('.', ',') : ''}"></label>
      <div class="aw-cols" style="margin-top:12px" id="ceL">${(e.signups.length ? e.signups : []).map(s => `<label class="chk"><input type="checkbox" value="${s.member_id}" checked> ${esc(GK.lastFirst(s.name))}</label>`).join('') || '<p class="empty" style="grid-column:1/-1">Niemand eingetragen – über „Helfer“ ergänzen oder „Stunden nachtragen“ nutzen.</p>'}</div>
      <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="ceOk" ${e.signups.length ? '' : 'disabled'}>Gutschreiben</button></div>`);
    $('c').onclick = closeDialog;
    $('ceOk').onclick = () => GK.busy($('ceOk'), async () => { try { const r = await api(`events/${e.id}/close`, 'POST', { minutes: toMin(val('ceM')), members: [...$('ceL').querySelectorAll('input:checked')].map(i => +i.value) }); closeDialog(); toast(`${r.count} Helfer gutgeschrieben.`); after(); } catch (x) { fail(x); } });
  }

  /* ---------------------------------------------------------------- Dienstpläne (Veranstaltungen mit Schichten) */
  const WDL = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
  const dayLong = d => `${WDL[new Date(d + 'T12:00:00').getDay()]}, ${deDate(d)}`;
  const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const when = e => (e.start ? (e.end ? `${e.start}–${e.end}` : `ab ${e.start} Uhr`) : 'ganztags');
  const fill = e => (e.slots ? (e.taken >= e.slots ? ['g', '✓ voll'] : ['a', `${e.slots - e.taken} fehlen`]) : ['b', `${e.taken} dabei`]);
  const rangeTxt = p => (p.from_date === p.to_date ? dayLong(p.from_date) : `${deDate(p.from_date)} – ${deDate(p.to_date)}`);
  async function renderPlaene() {
    await metaNow();
    const [coming, gone] = await Promise.all([api('plans'), api('plans?past=1')]);
    const list = st.ppast ? gone : coming;
    const card = p => `<div class="aw-ev aw-pl" data-pl="${p.id}">
        <div class="aw-date"><span>${new Date(p.from_date + 'T12:00:00').toLocaleDateString('de-DE', { weekday: 'short' })}</span><b>${p.from_date.slice(8, 10)}.${p.from_date.slice(5, 7)}.</b></div>
        <div style="min-width:0"><h4><span translate="no">${esc(p.title)}</span>${p.published ? '' : ' ' + pill(['a', 'Entwurf'])}${p.counts || noH() ? '' : ' ' + pill(['', 'zählt nicht als Arbeitsstunden'])}${p.sales ? ' ' + pill(['b', 'im Verkauf']) : ''}${(x => (x ? ' ' + x : ''))(calPill(p))}</h4>
          <div class="muted">${[rangeTxt(p), p.place, `${p.shifts} ${p.shifts === 1 ? 'Schicht' : 'Schichten'}`, p.need ? `${p.filled} von ${p.need} Helfern` : `${p.helpers} Helfer`].filter(Boolean).map(esc).join('\u00a0· ')}</div>
          ${p.need ? `<div class="aw-prog"><span class="aw-bar"><i style="width:${Math.round(p.filled / p.need * 100)}%;background:var(--brand)"></i></span><span class="muted s">${p.open ? `${p.open} ${p.open === 1 ? 'Schicht' : 'Schichten'} noch nicht voll` : 'alle Schichten voll'}</span></div>` : ''}</div>
        <div class="acts"><button class="btn small" data-po="${p.id}">Öffnen</button></div>${calNote(p, 'plans/' + p.id)}</div>`;
    head('Dienstpläne', 'Veranstaltungen mit Tagen und Schichten, z. B. Kirmes oder Turnier. Mitglieder tragen sich in der App ein.');
    $('main').insertAdjacentHTML('beforeend', `<div class="toolbar"><button class="btn primary" id="plNew">+ Neuer Dienstplan</button></div>
      ${chips('plSeg', [['kommend', 'Kommende', coming.length], ['vergangen', 'Vergangene', gone.length]], st.ppast ? 'vergangen' : 'kommend', true)}
      <div class="card"><h3>${st.ppast ? 'Vergangene Dienstpläne' : 'Dienstpläne'}</h3>${list.length ? list.map(card).join('')
        : `<p class="empty">${st.ppast ? 'Keine vergangenen Dienstpläne.' : 'Noch kein Dienstplan – oben „+ Neuer Dienstplan“, z. B. „Kirmes 2026“ mit Tagen und Schichten.'}</p>`}</div>`);
    onChips('plSeg', f => { st.ppast = f === 'vergangen'; renderPlaene().catch(fail); });
    calWire($('main'), () => renderPlaene().catch(fail), path => { const p = list.find(x => 'plans/' + x.id === path); planDialog(p, () => renderPlaene().catch(fail), { calPick: p.ical_hint }); });
    $('plNew').onclick = () => planDialog(null, id => GK.openDetail('dienstplan', id));
    $('main').querySelectorAll('[data-po]').forEach(b => { b.onclick = () => GK.openDetail('dienstplan', +b.dataset.po); });
  }
  /** vk.preset = Eintrag des Vereinskalenders (neuer Dienstplan daraus, vorbelegt und verknüpft), vk.calPick = vorgeschlagener Eintrag zum Verknüpfen */
  function planDialog(p, after, vk = {}) {
    const k = vk.preset, d0 = p || (k ? { title: k.title, from_date: k.date, to_date: k.end_date || k.date, place: k.place, note: k.note } : null);
    dialog(`<h2>${p ? 'Dienstplan bearbeiten' : 'Neuer Dienstplan'}</h2><div class="aw-grid" style="--c:4">
      <label class="f w2">Veranstaltung<input id="pT" required value="${esc(d0 ? d0.title : '')}" placeholder="z. B. Kirmes 2026"></label><label class="f">Erster Tag<input id="pF" type="date" required value="${esc(d0 ? d0.from_date : st.meta.today)}"></label><label class="f">Letzter Tag<input id="pU" type="date" required value="${esc(d0 ? d0.to_date : st.meta.today)}"></label>
      <label class="f wall">Ort<input id="pP" value="${esc(d0 ? d0.place || '' : '')}" placeholder="z. B. Festzelt am Vereinsheim"></label>
      <label class="f wall">Infos für alle Helfer<textarea id="pN" rows="3" placeholder="z. B. Bitte ein paar Minuten vor Schichtbeginn da sein. Nach Ende wird gemeinsam aufgeräumt.">${esc(d0 ? d0.note || '' : '')}</textarea></label>
      <label class="f wall" id="pCalL" style="display:none">Gleicher Eintrag im Vereinskalender<select id="pCal"></select></label>
      <label class="chk w2"${noH() ? ' style="display:none"' : ''}><input type="checkbox" id="pC" ${!p || p.counts ? 'checked' : ''}> Zählt zu den Arbeitsstunden</label>
      <label class="chk w2"><input type="checkbox" id="pV" ${!p || p.published ? 'checked' : ''}> Veröffentlicht – in der Mitglieder-App sichtbar</label></div>
      ${p ? '' : '<p class="muted s" style="margin:10px 0 0">Schichten mit Uhrzeit und Aufgabe (Theke, Küche, Kasse …) legst du nach dem Speichern je Tag an – auch mehrere zur selben Zeit.</p>'}
      ${p ? '<div class="row" style="margin-top:18px"><button class="btn danger" id="pDel">Dienstplan löschen …</button></div>' : ''}
      <div class="btns${p ? '' : ' lang'}"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="pOk">${p ? 'Speichern' : 'Speichern und Schichten anlegen'}</button></div>`, true);
    const cf = calField('pCal', 'pCalL', 'plan', p, vk, () => ({ date: val('pF'), title: val('pT'), start: '' }));
    $('pF').onchange = () => { if (val('pU') < val('pF')) $('pU').value = val('pF'); cf.load(); };
    $('c').onclick = closeDialog;
    const save = (btn, shifts) => GK.busy(btn, async () => {
      const body = { title: val('pT'), from_date: val('pF'), to_date: val('pU'), place: val('pP'), note: val('pN'), counts: $('pC').checked, published: $('pV').checked, ical: cf.read() };
      try {
        const r = p ? await api('plans/' + p.id, 'PUT', body) : await api('plans', 'POST', body); closeDialog(); toast('Gespeichert.'); after(p ? p.id : r.id);
        if (shifts) { const days = []; for (let x = body.from_date; x <= body.to_date; x = addDays(x, 1)) days.push(x); setTimeout(() => shiftDialog({ id: r.id, counts: body.counts }, days, null, body.from_date, () => GK.openDetail('dienstplan', r.id), true), 150); }
      } catch (x) { fail(x); }
    });
    $('pOk').onclick = () => save($('pOk'), !p);
    if ($('pDel')) $('pDel').onclick = () => confirmIn(`Dienstplan „${p.title}“ löschen?`, `Alle ${p.shifts} ${p.shifts === 1 ? 'Schicht' : 'Schichten'} und ${p.helpers} Eintragungen werden mit gelöscht.`, 'Dienstplan löschen', async () => {
      try { await api('plans/' + p.id, 'DELETE'); closeDialog(); toast('Dienstplan gelöscht.'); after(null); } catch (x) { fail(x); }
    }, () => planDialog(p, after, vk));
  }

  /** Detailansicht „Dienstplan“: Überschrift = Veranstaltung, eine Reiterzeile mit „← Alle Dienstpläne“ und den Aktionen rechts */
  GK.registerDetail({
    key: 'dienstplan', page: 'aw-plaene', back: 'Alle Dienstpläne', perm: 'arbeitseinsatz',
    load: async id => {
      await metaNow();
      const d = await api('plans/' + id).catch(() => null); if (!d) return null;
      const p = d.plan;
      return { title: p.title, lead: [rangeTxt(p), p.place, p.need ? `${p.filled} von ${p.need} Helfern` : `${p.helpers} Helfer`].filter(Boolean).join('\u00a0· '), tabs: [['schichten', 'Schichten'], ['weitergeben', 'Weitergeben']], d };
    },
    render: async (reiter, body, rec, id) => (reiter === 'weitergeben' ? showWeitergeben(body, rec.d, id) : showPlan(body, rec.d, id)),
  });
  async function showPlan(el, d, id) {
    const p = d.plan, days = []; for (let x = p.from_date; x <= p.to_date; x = addDays(x, 1)) days.push(x);
    const row = e => `<div class="aw-sh${e.cancelled ? ' off' : ''}">
        <div class="aw-when"><b>${esc(when(e))}</b></div>
        <div style="min-width:0"><div class="aw-what"><b translate="no">${esc(e.title)}</b>${pill(fill(e))}${e.counts || noH() ? '' : ' ' + pill(['', 'zählt nicht'])}${e.hours.n && !noH() ? ' ' + pill(['g', `${h(e.hours.min)} gutgeschrieben`]) : ''}</div>
          ${e.note ? `<div class="muted s">${esc(e.note)}</div>` : ''}
          <div class="aw-people">${e.helpers.length ? e.helpers.map(x => `<span class="pill ${x.extern ? '' : 'g'}${x.ph ? ' aw-ph' : ''}" translate="no">${x.ph ? `<img src="api/admin/photo/${x.member_id}?v=${esc(x.ph)}" alt="" loading="lazy" decoding="async">` : ''}${esc(x.ln)}${x.extern ? ' · Gast' : ''}</span>`).join('') : '<span class="muted s">noch niemand</span>'}${e.slots && e.taken < e.slots ? Array.from({ length: Math.min(8, e.slots - e.taken) }, () => '<span class="pill aw-free">frei</span>').join('') : ''}</div></div>
        <div class="acts">${!noH() && e.date <= st.meta.today && e.counts && e.helpers.some(x => !x.extern) ? `<button class="btn small" data-sc="${e.id}">Stunden gutschreiben</button>` : ''}<button class="btn small" data-sh="${e.id}">Helfer</button><button class="btn small" data-se="${e.id}">Bearbeiten</button></div></div>`;
    el.innerHTML = `${(n => (n ? `<div class="aw-calrow">${n}</div>` : ''))(calNote(p, 'plans/' + p.id))}${p.note ? `<div class="card aw-note"><b>Infos für alle Helfer</b><div>${esc(p.note)}</div></div>` : ''}
      <div class="aw-people" style="margin-bottom:12px">${p.published ? pill(['g', 'veröffentlicht']) : pill(['a', 'Entwurf – in der App noch nicht sichtbar'])}${noH() ? '' : p.counts ? pill(['b', 'zählt zu den Arbeitsstunden']) : pill(['', 'zählt nicht als Arbeitsstunden'])}${p.sales ? pill(['b', `im Verkauf: ${p.sales.name}`]) : ''}${calPill(p)}</div>
      ${days.map(day => { const sh = d.shifts.filter(e => e.date === day);
        return `<div class="card"><div class="aw-dh"><h3>${esc(dayLong(day))}</h3><button class="btn small" data-add="${day}">+ Schicht</button></div>${sh.length ? sh.map(row).join('') : '<p class="empty">Noch keine Schicht – mit „+ Schicht“ Uhrzeit und Aufgabe anlegen.</p>'}</div>`; }).join('')}`;
    GK.tabTools(`<button class="btn" id="plEd">Bearbeiten</button><button class="btn" id="plPrint">Drucken</button><a class="btn" href="${BASE}plans/${p.id}/xlsx">Excel</a>${p.published ? '' : '<button class="btn primary" id="plPub">Veröffentlichen</button>'}`, el);
    const again = () => GK.openDetail('dienstplan', id);
    $('plEd').onclick = () => planDialog(p, x => { if (!x) GK.closeDetail(); else again(); });
    calWire(el, again, () => planDialog(p, x => { if (!x) GK.closeDetail(); else again(); }, { calPick: p.ical_hint }));
    $('plPrint').onclick = () => printPlan(p, d.shifts, days);
    if ($('plPub')) $('plPub').onclick = async () => { try { await api('plans/' + p.id, 'PUT', { published: true }); toast('Veröffentlicht – Mitglieder sehen den Plan jetzt in der App.'); again(); } catch (x) { fail(x); } };
    el.querySelectorAll('[data-add]').forEach(b => { b.onclick = () => shiftDialog(p, days, null, b.dataset.add, again); });
    el.querySelectorAll('[data-se]').forEach(b => { b.onclick = () => shiftDialog(p, days, d.shifts.find(e => e.id === +b.dataset.se), null, again); });
    el.querySelectorAll('[data-sh]').forEach(b => { b.onclick = () => shiftHelpers(d.shifts.find(e => e.id === +b.dataset.sh), again); });
    el.querySelectorAll('[data-sc]').forEach(b => { b.onclick = () => { const e = d.shifts.find(x => x.id === +b.dataset.sc); closeEvent({ ...e, signups: e.helpers.filter(x => !x.extern) }, again); }; });
  }
  /** Reiter „Weitergeben“: den Plan als Vorlage kopieren oder in den Verkauf übernehmen */
  function showWeitergeben(el, d, id) {
    const p = d.plan;
    el.innerHTML = `<div class="card"><h3>Als Vorlage kopieren</h3><p class="muted s" style="margin-top:0">Gleiche Schichten an neuen Tagen, z. B. für nächstes Jahr. Helfer werden nicht übernommen.</p><div class="row"><button class="btn" id="plCopy">Als Vorlage kopieren …</button></div></div>
      ${d.drinks && !p.sales ? '<div class="card"><h3>In den Verkauf übernehmen</h3><p class="muted s" style="margin-top:0">Legt den Dienstplan als Veranstaltung im Verkauf an, alle Artikel zum Normalpreis.</p><div class="row"><button class="btn" id="plSale">In den Verkauf übernehmen …</button></div></div>' : ''}`;
    if ($('plSale')) $('plSale').onclick = async () => { if (!await ask(`„${p.title}“ als Veranstaltung im Verkauf anlegen (am ${deDate(p.from_date)}, alle Artikel zum Normalpreis)?`, { ok: 'Übernehmen' })) return; try { await api(`plans/${p.id}/sales`, 'POST', {}); toast('Im Verkauf unter „Veranstaltungen“ angelegt.'); GK.openDetail('dienstplan', id); } catch (x) { fail(x); } };
    $('plCopy').onclick = async () => {
      dialog(`<h2>Als Vorlage kopieren</h2><p class="muted" style="margin-top:0">Gleiche Schichten an neuen Tagen – z. B. für die Kirmes im nächsten Jahr. Helfer werden nicht übernommen, der neue Plan ist zunächst ein Entwurf.</p>
        <div class="aw-grid" style="--c:2"><label class="f">Name<input id="cpT" value="${esc(p.title.replace(/\d{4}/, y => +y + 1))}"></label><label class="f">Erster Tag<input id="cpF" type="date" value="${addDays(p.from_date, 364)}"></label></div>
        <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="cpOk">Kopieren</button></div>`);
      $('c').onclick = closeDialog;
      $('cpOk').onclick = () => GK.busy($('cpOk'), async () => { try { const r = await api(`plans/${p.id}/copy`, 'POST', { title: val('cpT'), from_date: val('cpF') }); closeDialog(); toast('Kopiert.'); GK.openDetail('dienstplan', r.id); } catch (x) { fail(x); } });
    };
  }
  function shiftDialog(p, days, e, day, after, more) {
    dialog(`<h2>${e ? 'Schicht bearbeiten' : 'Neue Schicht'}</h2><div class="aw-grid" style="--c:4">
      <label class="f w2">Tag<select id="shD">${days.map(x => opt(x, dayLong(x), e ? e.date : day)).join('')}</select></label><label class="f">Von<input id="shS" type="time" value="${esc(e ? e.start || '' : '')}"></label><label class="f">Bis (optional)<input id="shE" type="time" value="${esc(e ? e.end || '' : '')}"></label>
      <label class="f w2">Was<input id="shT" value="${esc(e ? e.title : '')}" placeholder="z. B. Theke, Sektbar, Kasse, Zeltaufbau" list="shTL"><datalist id="shTL">${['Theke', 'Sektbar', 'Kasse', 'Grill', 'Kuchentheke', 'Aufbau', 'Abbau', 'Zeltaufbau', 'Aufräumen', 'Einlass'].map(x => `<option value="${x}">`).join('')}</datalist></label>
      <label class="f w2">Helfer gesucht (leer = beliebig viele)<input id="shN" inputmode="numeric" value="${e && e.slots ? e.slots : ''}" placeholder="z. B. 8"></label>
      <label class="f wall">Infos zur Schicht<input id="shX" value="${esc(e ? e.note || '' : '')}" placeholder="z. B. Bitte ein paar Minuten vorher einfinden"></label>
      <label class="chk w2"${noH() ? ' style="display:none"' : ''}><input type="checkbox" id="shC" ${(e ? e.counts : p.counts) ? 'checked' : ''}> Zählt zu den Arbeitsstunden</label>
      ${e ? `<label class="chk w2"><input type="checkbox" id="shA" ${e.cancelled ? '' : 'checked'}> Aktiv (sonst ausgeblendet)</label>` : ''}</div>
      <p class="muted s" style="margin:10px 0 0">Ohne Ende erscheint „ab 16 Uhr“. Ein Ende vor dem Beginn gilt als nach Mitternacht (z. B. 23:30–02:00).</p>
      ${e ? '<div class="row" style="margin-top:18px"><button class="btn danger" id="shDel">Schicht löschen …</button></div>' : ''}
      <div class="btns">${e ? '' : `<label class="chk" style="margin-right:auto"><input type="checkbox" id="shMore"${more ? ' checked' : ''}> Danach weitere Schicht anlegen</label>`}<button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="shOk">Speichern</button></div>`, true);
    $('c').onclick = closeDialog;
    $('shOk').onclick = () => GK.busy($('shOk'), async () => {
      const body = { plan_id: p.id, kind: 'dienst', date: val('shD'), start: val('shS'), end: val('shE'), title: val('shT'), slots: val('shN') || null, note: val('shX'), counts: $('shC').checked };
      try {
        if (e) await api('events/' + e.id, 'PUT', { ...body, active: $('shA').checked }); else await api('events', 'POST', { ...body, active: true });
        const more = $('shMore') && $('shMore').checked; closeDialog(); toast('Gespeichert.'); after();
        if (more) setTimeout(() => shiftDialog(p, days, null, body.date, after), 150);
      } catch (x) { fail(x); }
    });
    if ($('shDel')) $('shDel').onclick = () => confirmIn(`Schicht „${e.title}“ (${when(e)}) löschen?`, e.taken ? `${e.taken} eingetragene Helfer werden mit entfernt.` : 'Die Schicht verschwindet aus dem Dienstplan.', 'Schicht löschen', async () => {
      try { await api('events/' + e.id, 'DELETE'); closeDialog(); toast('Schicht gelöscht.'); after(); } catch (x) { fail(x); }
    }, () => shiftDialog(p, days, e, day, after));
  }
  function shiftHelpers(e, after) {
    const people = st.meta.members;
    const draw = () => {
      $('shxL').innerHTML = e.helpers.filter(x => x.extern).map(x => `<span class="pill">${esc(x.name)} <button type="button" class="btn small ghost" data-rx="${x.extern_id}" style="height:22px;padding:0 6px" aria-label="entfernen">×</button></span>`).join('') || '<span class="muted s">keine</span>';
      $('shxL').querySelectorAll('[data-rx]').forEach(b => { b.onclick = async () => { try { await api('extern/' + b.dataset.rx, 'DELETE'); e.helpers = e.helpers.filter(x => x.extern_id !== +b.dataset.rx); draw(); } catch (x) { fail(x); } }; });
    };
    dialog(`<h2>Helfer: ${esc(e.title)} · ${esc(when(e))}</h2><p class="muted" style="margin-top:0">${esc(dayLong(e.date))}${e.slots ? ` · ${e.slots} gesucht` : ''} · Mitglieder tragen sich in der App ein; hier ergänzen oder austragen – auch nach Ablauf der 24-Stunden-Frist.</p>
      <div class="dkopf"><label class="f">Mitglieder filtern<input id="hpQ" data-nodirty placeholder="Name"></label></div><div class="aw-cols" id="hpL">${people.map(m => `<label class="chk" data-n="${esc(m.name.toLowerCase())}"><input type="checkbox" value="${m.id}" ${e.helpers.some(s => s.member_id === m.id) ? 'checked' : ''}> ${esc(GK.lastFirst(m.name))}</label>`).join('')}</div>
      <div class="f" style="margin-top:14px"><span class="aw-lbl">Helfer ohne Mitgliedschaft (z. B. vom Nachbarverein)</span><div class="aw-people" id="shxL"></div>
        <div class="aw-xadd"><label class="f"><input id="shxN" placeholder="Vor- und Nachname" maxlength="60" aria-label="Vor- und Nachname"></label><button class="btn" id="shxA">Hinzufügen</button></div></div>
      <div class="btns"><button class="btn primary" id="c">Fertig</button></div>`, true);
    draw();
    $('hpQ').oninput = () => { const q = val('hpQ').toLowerCase(); $('hpL').querySelectorAll('[data-n]').forEach(l => { l.style.display = !q || l.dataset.n.includes(q) ? '' : 'none'; }); };
    $('hpL').querySelectorAll('input').forEach(i => { i.onchange = () => api(`events/${e.id}/signup`, 'POST', { member_id: +i.value, remove: !i.checked }).catch(fail); });
    $('shxA').onclick = async () => { const n = val('shxN'); if (n.length < 2) return; try { await api(`events/${e.id}/extern`, 'POST', { name: n }); const d = await api('plans/' + e.plan_id); e.helpers = d.shifts.find(x => x.id === e.id).helpers; $('shxN').value = ''; draw(); } catch (x) { fail(x); } };
    $('c').onclick = () => { closeDialog(); after(); };
  }
  /** Aushang wie die bisherige Tabelle: je Tag Wann · Was · Helfer · Status · Infos */
  function printPlan(p, shifts, days) {
    const w = window.open('', '_blank'); if (!w) return toast('Bitte Pop-ups für die Verwaltung erlauben.', true);
    const club = (st.meta.club || document.title || '').replace(/\s*–.*$/, '');
    w.document.write(`<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Dienstplan ${esc(p.title)}</title><style>
      body { font: 13px/1.4 system-ui, -apple-system, 'Segoe UI', sans-serif; color: #1b1f1c; margin: 24px; } h1 { font-size: 22px; margin: 0 0 4px; } .sub { color: #555; margin: 0 0 18px; }
      h2 { font-size: 15px; margin: 22px 0 6px; } table { width: 100%; border-collapse: collapse; table-layout: fixed; } th, td { border: 1px solid #c9cfcb; padding: 6px 8px; text-align: left; vertical-align: top; }
      th { background: #eef2ef; font-size: 12px; } td.st { text-align: center; font-weight: 700; } .ok { color: #1f7a35; } .miss { color: #b26a00; } .free { color: #9aa29d; } .note { color: #444; }
      @page { size: A4; margin: 14mm; } tr { break-inside: avoid; }</style></head><body>
      <h1>${esc(club ? club + ' – ' : '')}Dienstplan ${esc(p.title)}</h1><p class="sub">${esc([rangeTxt(p), p.place].filter(Boolean).join(' · '))}${p.note ? `<br>${esc(p.note)}` : ''}</p>
      ${days.map(day => { const sh = shifts.filter(e => e.date === day && !e.cancelled); if (!sh.length) return '';
        return `<h2>${esc(dayLong(day))}</h2><table><colgroup><col style="width:16%"><col style="width:20%"><col style="width:30%"><col style="width:10%"><col style="width:24%"></colgroup><tr><th>Wann</th><th>Was</th><th>Helfer</th><th>Status</th><th>Infos</th></tr>
          ${sh.map(e => `<tr><td>${esc(when(e))}</td><td><b>${esc(e.title)}</b>${e.slots ? `<br><span class="note">${e.slots} Personen</span>` : ''}</td><td>${e.helpers.map(x => esc(x.ln)).join('<br>')}${e.slots && e.taken < e.slots ? `${e.taken ? '<br>' : ''}<span class="free">${Array.from({ length: e.slots - e.taken }, () => '________').join('<br>')}</span>` : ''}</td>
            <td class="st ${e.slots && e.taken < e.slots ? 'miss' : 'ok'}">${e.slots ? (e.taken >= e.slots ? '✓' : `${e.slots - e.taken} fehlen`) : e.taken}</td><td class="note">${esc(e.note || '')}</td></tr>`).join('')}</table>`; }).join('')}
      <script>window.onload = () => setTimeout(() => window.print(), 300);<\/script></body></html>`);
    w.document.close();
  }

  /* ---------------------------------------------------------------- Stunden */
  async function renderStunden() {
    await metaNow();
    // „Alle“ seitenweise (erst 150, der Rest auf Knopfdruck); die Zahlen der Reiter kommen getrennt, ohne die Listen zu laden
    const paged = st.es === 'alle', lim = st.esN || 150;
    const [res, cnt] = await Promise.all([api(`entries?status=${st.es}${paged ? '&year=' + st.year + '&limit=' + lim : ''}`), api('entries/zaehler')]);
    const rows = paged ? res.rows : res, total = paged ? res.total : rows.length;
    const nOpen = cnt.offen, nRun = cnt.laeuft;
    head('Stunden', 'Gemeldete und gestempelte Stunden bestätigen oder ablehnen.');
    $('main').insertAdjacentHTML('beforeend', `<div class="toolbar">${st.es === 'offen' && rows.length ? '<button class="btn" id="esNo">Ausgewählte ablehnen</button>' : ''}<button class="btn ${st.es === 'offen' && rows.length ? '' : 'primary'}" id="esAdd">Stunden nachtragen …</button>${st.es === 'offen' && rows.length ? '<button class="btn primary" id="esOk">Ausgewählte bestätigen</button>' : ''}</div>
      ${chips('esSeg', [['offen', 'Zu bestätigen', nOpen], ['laeuft', 'Eingestempelt', nRun], ['alle', 'Alle']], st.es, true)}
      <div class="card">${rows.length ? `<table class="tbl kompakt aw-std"><tr><th>${st.es === 'offen' ? '<label class="chk"><input type="checkbox" id="esAll" checked aria-label="alle"> Mitglied</label>' : 'Mitglied'}</th><th>Datum</th><th>Tätigkeit</th><th class="k-weg k-eng">Quelle</th><th>Status</th><th class="r">Dauer</th><th></th></tr>
        ${rows.map(r => `<tr class="${r.status === 'abgelehnt' ? 'off' : ''}">
          <td class="k-1z">${st.es === 'offen' ? `<label class="chk"><input type="checkbox" data-id="${r.id}" checked> <b>${esc(GK.lastFirst(r.name))}</b></label>` : `<b>${esc(GK.lastFirst(r.name))}</b>`}<div class="muted s k-sum" translate="no">${esc(r.event_title || r.text || '')}</div></td><td class="nw">${deDate(r.date)}${r.in_at ? `<span class="muted s k-weg hide-md"> ${r.in_at.slice(11, 16)}${r.out_at ? '–' + r.out_at.slice(11, 16) : ''}</span>` : ''}</td>
          <td class="k-1z k-weg" title="${esc(r.reason || '')}"><span translate="no">${esc(r.event_title || r.text || '')}</span>${r.reason ? ` <span class="muted s k-weg">${esc(r.reason)}</span>` : ''}</td><td class="k-weg k-eng">${esc(SRC[r.source] || r.source)}</td><td class="nw${st.es === 'alle' ? '' : ' k-weg'}">${pill(EST[r.status] || ['', r.status])}</td>
          <td class="r">${r.minutes ? h(r.minutes) : ''}</td><td class="r nw">${r.status === 'laeuft' ? `<button class="btn small" data-stop="${r.id}">Ausstempeln</button>` : `<button class="btn small" data-ed="${r.id}">Ändern</button>`}</td></tr>`).join('')}</table>`
        : `<p class="empty">${st.es === 'offen' ? 'Nichts zu bestätigen.' : st.es === 'laeuft' ? 'Niemand eingestempelt.' : 'Keine Einträge.'}</p>`}${total > rows.length ? `<p style="text-align:center;margin:14px 0"><button class="btn small" type="button" id="esMore">Weitere ${Math.min(150, total - rows.length)} anzeigen</button> <span class="muted s">noch ${total - rows.length}</span></p>` : ''}</div>`);
    const el = $('main');
    if ($('esMore')) $('esMore').onclick = () => { st.esN = lim + 150; const y0 = window.scrollY; renderStunden().then(() => window.scrollTo(0, y0)).catch(fail); };
    const again = () => { refreshPending(); renderStunden().catch(fail); };
    onChips('esSeg', f => { st.es = f; st.esN = 0; again(); });
    $('esAdd').onclick = () => addEntries(again);
    const sel = () => [...el.querySelectorAll('[data-id]')].filter(c => c.checked).map(c => +c.dataset.id);
    if ($('esAll')) $('esAll').onchange = () => el.querySelectorAll('[data-id]').forEach(c => { c.checked = $('esAll').checked; });
    if ($('esOk')) $('esOk').onclick = () => GK.busy($('esOk'), async () => { try { const r = await api('entries/review', 'POST', { ids: sel(), approve: true }); toast(`${r.count} bestätigt.`); again(); } catch (e) { fail(e); } });
    if ($('esNo')) $('esNo').onclick = async () => { const reason = await GK.askText('Gemeldete Stunden ablehnen?\nDas Mitglied sieht den Grund in der App.', '', { ok: 'Ablehnen', label: 'Grund' }); if (reason == null) return; try { await api('entries/review', 'POST', { ids: sel(), approve: false, reason }); again(); } catch (e) { fail(e); } };
    el.querySelectorAll('[data-stop]').forEach(b => { b.onclick = async () => { try { await api(`entries/${b.dataset.stop}/stop`, 'POST', {}); toast('Ausgestempelt – bitte bestätigen.'); again(); } catch (e) { fail(e); } }; });
    el.querySelectorAll('[data-ed]').forEach(b => { b.onclick = () => entryDialog(rows.find(x => x.id === +b.dataset.ed), again); });
  }
  function entryDialog(r, again) {
    dialog(`<h2>Eintrag ändern</h2><p class="muted" style="margin-top:0">${esc(GK.lastFirst(r.name))}</p><div class="aw-grid" style="--c:2"><label class="f">Datum<input id="edD" type="date" value="${r.date}"></label><label class="f">Dauer in Stunden<input id="edM" inputmode="decimal" value="${String((r.minutes || 0) / 60).replace('.', ',')}"></label>
      <label class="f wall">Tätigkeit<input id="edT" value="${esc(r.text || '')}"></label></div>
      <div class="row" style="margin-top:18px"><button class="btn danger" id="edDel">Eintrag löschen …</button></div>
      <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="edOk">Speichern</button></div>`);
    $('c').onclick = closeDialog;
    $('edOk').onclick = () => GK.busy($('edOk'), async () => { try { await api('entries/' + r.id, 'PUT', { date: val('edD'), minutes: toMin(val('edM')), text: val('edT') }); closeDialog(); again(); } catch (e) { fail(e); } });
    $('edDel').onclick = () => confirmIn(`Eintrag von ${GK.lastFirst(r.name)} löschen?`, `${deDate(r.date)}, ${r.minutes ? h(r.minutes) : 'ohne Dauer'}${r.text ? ' · ' + r.text : ''}. Die Stunden zählen dann nicht mehr zum Soll.`, 'Eintrag löschen', async () => {
      try { await api('entries/' + r.id, 'DELETE'); closeDialog(); toast('Eintrag gelöscht.'); again(); } catch (e) { fail(e); }
    }, () => entryDialog(r, again));
  }

  /* ---------------------------------------------------------------- Einstellungen */
  /** Karten untereinander (Reihenfolge nach planung/menues.md 3.1), je Karte ein Thema und ein „Speichern“, das nur die eigenen Felder schreibt */
  async function renderEinstellungen() {
    const c = (await metaNow()).cfg;
    const dateTxt = c.remind_date ? c.remind_date.split('-').reverse().join('.') : '';
    const foot = id => `<div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn primary" id="${id}">Speichern</button></div>`;
    head('Einstellungen', 'Soll, Abrechnung, Tablet und Erinnerungen der Dienste & Termine.');
    $('main').insertAdjacentHTML('beforeend', `<div class="card" data-set="stunden"><h3>Arbeitsstunden</h3>
        <label class="chk"><input type="checkbox" id="sHrs" ${c.hours ? 'checked' : ''}> Arbeitsstunden nutzen (Soll, Stundenmeldung, Abrechnung)</label>
        <label class="chk"><input type="checkbox" id="sShow" ${c.app_show ? 'checked' : ''} ${c.hours ? '' : 'disabled'}> In der Mitglieder-App anzeigen (Meine Stunden, Stunden melden, Soll, Beträge)</label>
        <p class="muted s">Ohne Häkchen nutzt der Verein nur Dienste, Termine und Aufgaben: Soll, Stunden und Abrechnung verschwinden in Verwaltung, Mitglieder-App und Tablet, der Beitragslauf bekommt keinen Posten „Arbeitsstunden“. Bereits erfasste Stunden bleiben erhalten. Ohne Häkchen bei „In der Mitglieder-App anzeigen“ läuft in der Verwaltung alles weiter (Soll, Erfassen, Abrechnung, Erinnerungen), die Mitglieder-App zeigt aber nichts zu Stunden; Dienste, Termine und Aufgaben bleiben.</p>${foot('sSaveHrs')}</div>
      <div class="card" data-set="soll"><h3>Soll</h3><div class="aw-grid" style="--c:3">
        <label class="f">Stunden je Mitglied und Jahr<input id="sDef" inputmode="decimal" value="${String(c.default_minutes / 60).replace('.', ',')}"></label>
        <label class="f">Ab Alter (0 = alle)<input id="sMin" inputmode="numeric" value="${c.min_age}"></label><label class="f">Bis Alter (0 = ohne Grenze)<input id="sMax" inputmode="numeric" value="${c.max_age}"></label></div>
        <div class="aw-grid" style="--c:3;margin-top:14px">   <!-- drei Spalten wie die Felder darüber: Häkchen fluchten mit ihnen (02.11.2026) -->
          <label class="chk w2"><input type="checkbox" id="sPool" ${c.pool_family ? 'checked' : ''}> Familien gemeinsam zählen (Abrechnung beim Hauptzahler)</label>
          <label class="chk"><input type="checkbox" id="sPass" ${c.exempt_passive ? 'checked' : ''}> Passive und Ehrenmitglieder sind befreit</label>
          <label class="chk w2"><input type="checkbox" id="sPro" ${c.prorate ? 'checked' : ''}> Bei Ein- oder Austritt im Jahr anteilig</label></div>
        <p class="muted s">Ein eigenes Soll je Beitragsart legst du unter Mitglieder › Beiträge fest, Ausnahmen einzelner Mitglieder in der Übersicht über „Pflichtstunden …“.</p>${foot('sSaveSoll')}</div>
      <div class="card" data-set="abrechnung"><h3>Abrechnung</h3><div class="aw-grid" style="--c:3">
        <label class="f">Stundensatz für fehlende Stunden<input id="sRate" inputmode="decimal" value="${centsToInput(c.rate_cents)}"></label>
        <label class="f">Abrechnungsjahr<select id="sYear">${opt('kalender', 'Kalenderjahr (01.01.–31.12.)', c.year_mode)}${opt('beitrag', 'wie das Beitragsjahr der Mitglieder', c.year_mode)}${opt('geschaeft', 'wie das Geschäftsjahr des Vereins', c.year_mode)}</select></label>
        <label class="f">Abrechnen ab Jahr<input id="sStart" inputmode="numeric" value="${c.start_year}"></label></div>
        <p class="muted s">Fehlende Stunden kommen im Beitragslauf als Posten „Arbeitsstunden“ dazu.</p>${foot('sSaveAbr')}</div>
      <div class="card" data-set="tablet"><h3>Tablet & App</h3><div class="aw-grid" style="--c:1">
        <label class="f" style="max-width:320px">Am Tablet runden auf (Minuten)<input id="sRound" inputmode="numeric" value="${c.round}"></label>
        <label class="chk"><input type="checkbox" id="sTab" ${c.tablet_auto ? 'checked' : ''}> Am Tablet gestempelte Stunden (mit PIN) gelten sofort als bestätigt</label>
        <label class="chk"><input type="checkbox" id="sApp" ${c.app_report ? 'checked' : ''}> Mitglieder dürfen Stunden in der App melden (Vorstand bestätigt)</label></div>${foot('sSaveTab')}</div>
      <div class="card" data-set="befreit" data-nodirty><h3>Befreite Mitglieder</h3><p class="muted s" style="margin-top:0">Befreite leisten Stunden wie alle (sie werden erfasst), haben aber kein Soll. Änderungen gelten sofort.</p>
        <div class="aw-grid" style="--c:4"><label class="f">Mitglied<select id="exM"><option value="">– wählen –</option>${(st.meta.members || []).map(m => opt(m.id, GK.lastFirst(m.name))).join('')}</select></label>
          <label class="f">Grund<input id="exN" placeholder="z. B. Vorstand"></label><label class="f">Befreit bis (leer = dauerhaft)<input id="exU" type="date"></label>
          <label class="f"><span>&nbsp;</span><button class="btn" id="exAdd">Befreien</button></label></div>
        <div id="exList" style="margin-top:12px"></div></div>
      <div class="card" data-set="benachrichtigung"><h3>Benachrichtigungen & Kontakt</h3><div class="aw-grid" style="--c:2">
        <label class="f">Erinnerung an fehlende Stunden per E-Mail am (TT.MM., leer = aus)<input id="sRem" value="${esc(dateTxt)}" placeholder="z. B. 01.09."></label>
        <label class="chk" style="align-self:end;min-height:40px"><input type="checkbox" id="sEvR" ${c.remind_events ? 'checked' : ''}> Helfer am Vortag per E-Mail erinnern</label>
        <label class="f">Absagen per E-Mail an (mehrere mit Komma)<input id="sNot" value="${esc(c.notify || '')}" placeholder="z. B. vorstand@verein.de"></label>
        <label class="f">Ansprechpartner (Absagen, Fristen)<input id="sCon" value="${esc(c.contact || '')}" placeholder="z. B. Max, 0170 1234567"></label>
        <label class="f wall">Hinweis für Mitglieder (App und Tablet)<input id="sText" value="${esc(c.text)}" placeholder="z. B. Ab 12 Jahren 4 Std. im Jahr"></label></div>
        <p class="muted s">Mitglieder können sich in der App bis 24 Stunden vor Beginn austragen, die Verwaltung bekommt dann eine E-Mail. Danach gilt der Ansprechpartner. Er erscheint auch, wenn die Antwortfrist eines Termins abgelaufen ist, und in der Erinnerung am Vortag. Ist keiner eingetragen, verweist Clubwerk allgemein auf den Verein.</p>${foot('sSaveBen')}</div>
      <div class="card" data-set="kalender" data-nodirty><h3>Kalender der Homepage</h3>
        <p class="muted s" style="margin-top:0">Hat eure Homepage einen Kalender zum Abonnieren, zeigt die Mitglieder-App seine Termine unter „Dienste › Termine“ und in „Für mich“. Clubwerk holt sie stündlich ab; gepflegt werden sie weiter auf der Homepage.</p>
        <div class="aw-grid" style="--c:1"><label class="f">Abo-Link des Kalenders<textarea id="icU" data-grow rows="1" inputmode="url" spellcheck="false" autocomplete="off" placeholder="z. B. webcal://dein-verein.de/?ical=1"></textarea></label></div>
        <div id="icSt" class="muted s" style="margin-top:10px"></div>
        <div class="row" style="justify-content:flex-end;margin-top:12px;gap:8px"><button class="btn" id="icNow">Jetzt abrufen</button><button class="btn primary" id="icSave">Speichern</button></div></div>
      <div id="sFunc"></div>`);
    if (!c.hours) {   // Arbeitsstunden aus: Karten zu Soll, Abrechnung, Tablet-Stempeln und Befreiung sowie die Erinnerung an fehlende Stunden entfallen
      for (const k of ['soll', 'abrechnung', 'tablet', 'befreit']) { const k2 = $('main').querySelector(`[data-set="${k}"]`); if (k2) k2.remove(); }
      if ($('sRem')) $('sRem').closest('label').remove();
      { const l = $('sEvR').closest('label'); l.classList.add('wall'); l.style.alignSelf = 'start'; }   // Häkchen allein in der Zeile, darunter Absagen und Ansprechpartner nebeneinander
    }
    GK.watch($('main'));
    // jede Karte schreibt nur ihre eigenen Felder; danach neu zeichnen
    const save = (btn, body) => { $(btn).onclick = () => GK.busy($(btn), async () => {
      try { await api('settings', 'PUT', body()); GK.clean(); toast('Gespeichert.'); renderEinstellungen().catch(fail); } catch (e) { fail(e); }
    }); };
    $('sHrs').onchange = () => { $('sShow').disabled = !$('sHrs').checked; };   // ohne Arbeitsstunden wirkt „In der Mitglieder-App anzeigen“ nicht (der Stand bleibt gespeichert)
    $('sSaveHrs').onclick = () => GK.busy($('sSaveHrs'), async () => {   // Menü und Seiten ändern sich: nach dem Speichern neu laden
      try { await api('settings', 'PUT', { hours: $('sHrs').checked, app_show: $('sShow').checked }); GK.clean(); toast('Gespeichert.'); setTimeout(() => location.reload(), 500); } catch (e) { fail(e); }
    });
    if (c.hours) {
    save('sSaveSoll', () => ({ default_minutes: toMin(val('sDef')), min_age: +val('sMin') || 0, max_age: +val('sMax') || 0, pool_family: $('sPool').checked, exempt_passive: $('sPass').checked, prorate: $('sPro').checked }));
    save('sSaveAbr', () => ({ rate_cents: toCents(val('sRate') || '0'), year_mode: val('sYear'), start_year: +val('sStart') || undefined }));
    save('sSaveTab', () => ({ round: +val('sRound') || 1, tablet_auto: $('sTab').checked, app_report: $('sApp').checked }));
    }
    save('sSaveBen', () => { const rm = c.hours ? /^(\d{1,2})\.(\d{1,2})\.?$/.exec(val('sRem')) : null; return { ...(c.hours ? { remind_date: rm ? `${rm[2].padStart(2, '0')}-${rm[1].padStart(2, '0')}` : '' } : {}), remind_events: $('sEvR').checked, notify: val('sNot'), contact: val('sCon'), text: val('sText') }; });
    const exLoad = async () => {
      const l = await api('exempt');
      $('exList').innerHTML = l.length ? `<table class="tbl kompakt">${l.map(x => `<tr><td class="k-1z"><b>${esc(GK.lastFirst(x.name))}</b></td><td>${esc(x.note || '')}</td><td class="nw">${x.until_date ? 'bis ' + deDate(x.until_date) : 'dauerhaft'}</td><td class="r"><button class="btn small" data-exd="${x.member_id}">Aufheben</button></td></tr>`).join('')}</table>` : '<p class="empty">Niemand befreit – oben ein Mitglied wählen und „Befreien“.</p>';
      $('exList').querySelectorAll('[data-exd]').forEach(b => { b.onclick = async () => { try { await api('exempt/' + b.dataset.exd, 'DELETE'); toast('Befreiung aufgehoben.'); exLoad(); } catch (e) { fail(e); } }; });
    };
    if (c.hours) $('exAdd').onclick = async () => { try { await api('exempt', 'PUT', { member_id: +val('exM'), note: val('exN'), until: val('exU') }); $('exM').value = ''; $('exN').value = ''; $('exU').value = ''; toast('Befreit.'); exLoad(); } catch (e) { fail(e); } };
    if (c.hours) exLoad().catch(fail);
    // Kalender der Homepage: Stand (zuletzt abgerufen, Zahl der Termine, Fehler) und die nächsten Termine
    const icShow = s => {
      $('icNow').disabled = !s.url || s.sample;
      const ok = s.ok ? `Zuletzt abgerufen ${deDate(s.ok.at.slice(0, 10))} ${s.ok.at.slice(11, 16)} Uhr: ${s.ok.n === 1 ? '1 Termin' : `${s.ok.n} Termine`}.` : '';
      const err = s.err ? `<span style="color:var(--red)">Abruf am ${deDate(s.err.at.slice(0, 10))} ${s.err.at.slice(11, 16)} Uhr: ${esc(s.err.error)}${s.ok ? ' Es gilt der letzte Stand.' : ''}</span>` : '';
      $('icSt').innerHTML = !s.url ? 'Kein Kalender eingetragen.' : s.sample ? `Beispieladresse – wird nicht abgerufen. ${s.n === 1 ? '1 Termin' : `${s.n} Termine`} aus den Beispieldaten.` : [ok, err].filter(Boolean).join('<br>') || 'Noch nicht abgerufen.';
      if (s.next && s.next.length) $('icSt').insertAdjacentHTML('beforeend', `<br>Als Nächstes: ${s.next.map(e => `<span translate="no">${esc(e.title)}</span> (${deDate(e.date)}${e.start ? ' ' + e.start : ''})`).join('\u00a0· ')}`);
    };
    api('ical').then(s => { $('icU').value = s.url || ''; GK.fit($('icU')); icShow(s); }).catch(fail);
    $('icSave').onclick = () => GK.busy($('icSave'), async () => { try { const s = await api('ical', 'PUT', { url: val('icU') }); $('icU').value = s.url || ''; GK.fit($('icU')); icShow({ ...s, next: (await api('ical')).next }); toast(s.url ? 'Gespeichert.' : 'Kalender entfernt.'); } catch (e) { fail(e); } });
    $('icNow').onclick = () => GK.busy($('icNow'), async () => { try { await api('ical/sync', 'POST', {}); icShow(await api('ical')); } catch (e) { fail(e); } });
    if (GK.funcBox) GK.funcBox($('sFunc'), 'arbeitseinsatz', 'Dienste & Termine', () => renderEinstellungen().catch(fail));
  }

  void deTime;
  /* Reiter: Übersicht · Dienstpläne · Einsätze · Aufgaben · Stunden · Einstellungen (Abzeichen am Reiter „Stunden“) */
  const G = { key: 'arbeitseinsatz', label: 'Dienste & Termine', icon: 'arbeit', order: 3 };
  GK.registerPage({ key: 'arbeitseinsatz', title: 'Übersicht', perm: 'arbeitseinsatz', render: renderUebersicht, group: G });
  GK.registerPage({ key: 'aw-plaene', title: 'Dienstpläne', perm: 'arbeitseinsatz', render: renderPlaene, group: G });
  GK.registerPage({ key: 'aw-einsaetze', title: 'Einsätze', perm: 'arbeitseinsatz', render: () => renderEinsaetze('einsatz'), group: G });
  GK.registerPage({ key: 'aw-termine', title: 'Termine', perm: 'arbeitseinsatz', render: renderTermine, group: G });
  GK.registerPage({ key: 'aw-aufgaben', title: 'Aufgaben', perm: 'arbeitseinsatz', render: renderAufgaben, group: G });
  GK.registerPage({ key: 'aw-stunden', title: 'Stunden', perm: 'arbeitseinsatz', render: renderStunden, group: G });
  GK.registerPage({ key: 'aw-einstellungen', title: 'Einstellungen', perm: 'arbeitseinsatz', render: renderEinstellungen, group: G });
  // Suche (Strg/⌘ K): Reiter findet sie von selbst, hier Aktionen und Einstellungskarten der Helferdienste
  if (GK.registerSearch) GK.registerSearch([
    { label: 'Dienstplan anlegen', page: 'aw-plaene', btn: '+ Neuer Dienstplan', kind: 'aktion', words: 'Veranstaltung Schichten Kirmes Turnier' },
    { label: 'Einsatz oder Thekendienst anlegen', page: 'aw-einsaetze', btn: '+ Neuer Einsatz', kind: 'aktion', words: 'Arbeitseinsatz Thekendienst Dienst Helfer' },
    { label: 'Termin mit Zu- und Absage anlegen', page: 'aw-termine', btn: '+ Neuer Termin', kind: 'aktion', words: 'Termin Weihnachtsfeier Versammlung Feier Einladung Zusage Absage Antwort Teilnehmerliste Mitbringliste' },
    { label: 'Mitglieder zu einem Termin einladen', page: 'aw-termine', kind: 'aktion', words: 'Einladung einladen E-Mail Push Antwort-Link Abteilung eingeladen' },
    { label: 'Aufgabe anlegen und zuteilen', page: 'aw-aufgaben', btn: '+ Neue Aufgabe', kind: 'aktion', words: 'Aufgabe Verantwortlicher Frist erledigt zuteilen Pokale bestellen To-do' },
    { label: 'Überfällige Aufgaben', page: 'aw-aufgaben', kind: 'aktion', words: 'Aufgaben überfällig offen erledigt Frist' },
    { label: 'Stunden bestätigen', page: 'aw-stunden', kind: 'aktion', words: 'Arbeitsstunden bestätigen ablehnen freigeben gemeldet' },
    { label: 'Stunden nachtragen', page: 'aw-stunden', btn: 'Stunden nachtragen', kind: 'aktion', words: 'Arbeitsstunden nachtragen eintragen' },
    { label: 'Dienstplan als Vorlage kopieren', page: 'aw-plaene', kind: 'aktion', words: 'Vorlage kopieren nächstes Jahr Kirmes' },
    { label: 'Dienstplan in den Verkauf übernehmen', page: 'aw-plaene', kind: 'aktion', words: 'Veranstaltung Verkauf Getränke' },
    { label: 'Pflichtstunden einzelner Mitglieder', page: 'arbeitseinsatz', btn: 'Pflichtstunden', kind: 'aktion', words: 'Soll befreien Ausnahme Arbeitsstunden' },
    { label: 'Arbeitsstunden als Excel', page: 'arbeitseinsatz', btn: 'Excel', kind: 'aktion', words: 'Export Liste' },
    { label: 'Arbeitsstunden nutzen oder abschalten', page: 'aw-einstellungen', card: 'Arbeitsstunden', words: 'Stunden ausschalten Soll Abrechnung nur Dienste und Termine' },
    { label: 'Soll der Arbeitsstunden', page: 'aw-einstellungen', card: 'Soll', feature: 'aw-stunden', words: 'Stunden je Mitglied Alter Familien gemeinsam Passive Ehrenmitglieder anteilig Eintritt Austritt' },
    { label: 'Abrechnung der Arbeitsstunden', page: 'aw-einstellungen', card: 'Abrechnung', feature: 'aw-stunden', words: 'Stundensatz fehlende Stunden Abrechnungsjahr Beitragsjahr Beitragslauf' },
    { label: 'Stunden am Tablet und in der App', page: 'aw-einstellungen', card: 'Tablet & App', feature: 'aw-stunden', words: 'runden Minuten sofort bestätigt melden Stempeln' },
    { label: 'Befreite Mitglieder (Dienste & Termine)', page: 'aw-einstellungen', card: 'Befreite Mitglieder', feature: 'aw-stunden', words: 'befreien Ausnahme Vorstand' },
    { label: 'Erinnerungen und Absagen der Dienste & Termine', page: 'aw-einstellungen', card: 'Benachrichtigungen & Kontakt', words: 'Erinnerung E-Mail Vortag Absagen Kontakt Ansprechpartner Frist Hinweis fehlende Stunden' },
    { label: 'Kalender der Homepage (Abo-Link)', page: 'aw-einstellungen', card: 'Kalender der Homepage', words: 'webcal iCal ics Abo Homepage Kalender Termine Vereinskalender' },
    { label: 'Einstellungen der Dienste & Termine übertragen', page: 'aw-einstellungen', card: 'Einstellungen übertragen', kind: 'aktion', words: 'Export Import Datei' },
  ]);
  // Zähler: gemeldete Stunden, die noch zu bestätigen sind (am Reiter „Stunden“, im Menü die Summe)
  // Zahl am Reiter „Stunden“: Server-Hook adminBadges (server.js)
})();

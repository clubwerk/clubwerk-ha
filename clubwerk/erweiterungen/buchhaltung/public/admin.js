'use strict';
/* Verwaltung „Buchhaltung“: Rechnungen · Spendenquittungen · Firmen & Sponsoren · Ausgaben · Kassenbuch · Auswertung · Einstellungen */
(() => {
  const GK = window.GK;
  const { $, esc, euro, toast, fail, dialog, closeDialog, ask, askText, deDate, toCents, centsToInput } = GK;
  const api = (url, method, body) => GK.api('x/buchhaltung/' + url, method, body);
  const BASE = 'api/admin/x/buchhaltung/';
  const st = { meta: null, inv: { status: 'offen', year: '' }, don: { year: '' } };
  const ISTAT = { offen: ['a', 'offen'], bezahlt: ['g', 'bezahlt'], storniert: ['', 'storniert'] };
  const DKIND = { geld: 'Geldspende', sach: 'Sachspende', verzicht: 'Verzicht auf Aufwandserstattung' };
  const VIA = { ueberweisung: 'Überweisung', bar: 'bar', lastschrift: 'Lastschrift', verrechnet: 'verrechnet', Mitgliederverwaltung: 'über die Mitglieder', kontoauszug: 'Kontoauszug' };
  const opt = (v, l, sel) => `<option value="${esc(v)}" ${String(v) === String(sel ?? '') ? 'selected' : ''}>${esc(l)}</option>`;
  const val = id => ($(id) ? $(id).value.trim() : undefined);
  const eur = c => `<span class="num">${euro(c)}</span>`;
  const nm = t => `<span class="num">${esc(t)}</span>`;
  const X = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  const pill = ([c, t]) => `<span class="pill ${c}">${esc(t)}</span>`;

  if (!document.getElementById('bhStyle')) {
    const s = document.createElement('style'); s.id = 'bhStyle';
    s.textContent = `
      .bh-grid { display: grid; grid-template-columns: repeat(var(--c, 3), minmax(0, 1fr)); gap: 14px 16px; }
      .bh-grid .w2 { grid-column: span 2; } .bh-grid .wall { grid-column: 1 / -1; }
      @media (max-width: 900px) { .bh-grid { grid-template-columns: 1fr 1fr; } .bh-grid .w2 { grid-column: 1 / -1; } }
      @media (max-width: 560px) { .bh-grid { grid-template-columns: 1fr; } }
      #dialog .seg { width: fit-content; max-width: 100%; margin: 0 0 14px; }
      .bh-items { display: flex; flex-direction: column; gap: 8px; margin: 4px 0 8px; }
      .bh-item { display: grid; grid-template-columns: minmax(0, 1fr) 76px 116px 92px 40px; gap: 8px; align-items: center; }
      .bh-item.h { font-size: 12px; letter-spacing: .05em; text-transform: uppercase; color: var(--faint); font-weight: 700; }
      .bh-item textarea.t { width: 100%; min-width: 0; box-sizing: border-box; min-height: 40px; padding: 9px 10px; line-height: 20px; resize: none; overflow: hidden; display: block; border: 1px solid var(--line); border-radius: 10px; background: var(--field); font: inherit; font-size: 14px; font-weight: 500; line-height: 20px; color: var(--ink); } .bh-item textarea.t:focus { outline: none; border-color: var(--brand); box-shadow: 0 0 0 3px var(--brand-soft); }
      .bh-item input, .bh-item select { width: 100%; min-width: 0; box-sizing: border-box; height: 40px; padding: 0 10px; border: 1px solid var(--line); border-radius: 10px; background: var(--field); font: inherit; font-size: 14px; font-weight: 500; color: var(--ink); }
      .bh-item input:focus, .bh-item select:focus { outline: none; border-color: var(--brand); box-shadow: 0 0 0 3px var(--brand-soft); }
      .bh-item > span { padding: 0 2px; } .bh-item > .btn { height: 40px; min-height: 40px; width: 40px; padding: 0; }   /* Entfernen-Knopf so hoch wie die Felder der Zeile */
      label.f.bh-yr { flex-direction: row; align-items: center; gap: 8px; } label.f.bh-yr select { width: auto; min-width: 96px; }
      #biHint:empty { display: none; }
      .bh-item .n { text-align: right; }
      @media (max-width: 640px) { .bh-item { grid-template-columns: 1fr 1fr 40px; } .bh-item .t { grid-column: 1 / -1; } .bh-item.h { display: none; } .bh-item .q { grid-column: 1; } .bh-item .u { grid-column: 2; } .bh-item .v { grid-column: 1 / span 2; } }
      .bh-sum { display: grid; grid-template-columns: auto auto; justify-content: end; gap: 4px 24px; font-variant-numeric: tabular-nums; margin: 8px 0 4px; }
      .bh-sum span:nth-child(even) { text-align: right; } .bh-sum .tot { font-weight: 800; font-size: 16px; }
      .bh-acts { display: flex; gap: 6px; justify-content: flex-end; flex-wrap: wrap; }
      .bh-addr { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 4px 16px; margin: 0 0 10px; }
      .bh-addr dt { color: var(--muted); } .bh-addr dd { margin: 0; overflow-wrap: anywhere; }
      .bh-sub { display: block; font-size: 12.5px; color: var(--muted); margin-top: 2px; }
      .bh-tbl span.num:not(.bh-sub), .bh-tbl b.num, #dialog span.num, .bh-sub.num { font-size: 1.15em; }   /* Anzeigetafel-Ziffern sind schmaler: etwas größer, damit sie neben der Textschrift gleich hoch wirken */
      @media (min-width: 761px) { .bh-tbl td { height: 52px; } }
      @media (max-width: 1100px) { .bh-tbl .hm, .bh-tbl .bh-sub { display: none; } .bh-tbl.ax .k-1z .bh-sub:not(.k-weg) { display: block; } }
      .frm.bh-coins + .frm.bh-coins { margin-top: 12px; }   /* Münzen und Scheine im Formularraster (4 Spalten), fluchten mit „Gezählt am“ */
      @media (max-width: 640px) { .frm.bh-coins { grid-template-columns: repeat(2, minmax(0, 1fr)); } .frm.bh-coins > .w1 { grid-column: span 1; } }
      .bh-beleg { margin: 12px 0 0; border: 1px solid var(--line); border-radius: 12px; overflow: hidden; background: var(--hover); text-align: center; }
      .bh-beleg img { display: block; max-width: 100%; max-height: 60vh; margin: 0 auto; object-fit: contain; }
      /* EÜR: Aufstellung wie auf Papier – auch am Handy Bezeichnung links, Betrag rechts, „Einnahmen“/„Ausgaben“ als Zwischenzeile (keine Karte je Zeile) */
      .bh-euer { width: 100%; border-collapse: collapse; font-size: 14px; } .bh-euer td { padding: 10px 0; border-top: 1px solid var(--line); vertical-align: top; } .bh-euer td.r { padding-left: 16px; text-align: right; white-space: nowrap; font-family: var(--num); font-weight: 600; font-variant-numeric: tabular-nums; }
      .bh-euer th { padding: 14px 0 8px; text-align: left; font-size: 12px; line-height: 16px; letter-spacing: .05em; text-transform: uppercase; color: var(--muted); }
      .bh-euer tr.tot td { border-top: 2px solid var(--line2); }`;
    document.head.appendChild(s);
  }

  const PAGE = {
    'bh-rechnungen': ['Rechnungen', 'Rechnungen an Firmen, Sponsoren und Mitglieder – mit fortlaufender Nummer, Umsatzsteuer je Position und Zahlungserinnerung.'],
    'bh-firmen': ['Firmen & Sponsoren', 'Einmal anlegen, jedes Jahr wiederverwenden: Anschrift, Ansprechperson und die jährlichen Positionen (z. B. Bandenwerbung).'],
    'bh-spenden': ['Spendenquittungen', 'Zuwendungsbestätigungen nach amtlichem Muster – Geldspende, Sachspende oder Verzicht auf Aufwandserstattung.'],
    'bh-einstellungen': ['Einstellungen', 'Rechnungen, Steuerangaben, Spendenquittungen, Ausgaben und Kassen. Anschrift und Bankkonten pflegst du zentral unter Einstellungen.'],
    'bh-ausgaben': ['Ausgaben', 'Alles, was Geld kostet – mit Beleg, vom Bankkonto oder aus der Kasse. Stornieren statt löschen.'],
    'bh-kasse': ['Kassenbuch', 'Bargeld je Kasse: Bareinnahmen, Barausgaben und Geldtransit, gezählt im Kassensturz und je Monat festgeschrieben.'],
    'bh-euer': ['EÜR', 'Einnahmen-Überschuss-Rechnung je Sphäre – Einnahmen und Ausgaben, die durch Clubwerk laufen.'],
  };
  const loadMeta = async () => { st.meta = await api('meta'); return st.meta; };
  function pageRender(key, fn) {
    return async () => {
      const m = GK.can('buchhaltung') ? await loadMeta() : null, [title, lead] = PAGE[key];   // nur „Ausgaben“: Einstellungen ohne Rechnungen
      const noBank = m && key === 'bh-rechnungen' && !m.accounts.length;
      const noFa = m && key === 'bh-spenden' && !m.donationReady;
      $('main').innerHTML = `<h2 class="page">${esc(title)}</h2><p class="lead">${esc(lead)}</p>
        <div id="bhBody"></div>`;
      st.note = (noBank ? '<div class="banner a"><span>Für Rechnungen fehlt noch ein Bankkonto des Vereins.</span><a href="#einstellungen" data-bank>Anlegen →</a></div>' : '')
        + (noFa ? '<div class="banner a"><span>Für Spendenquittungen fehlen noch die Angaben zum Freistellungsbescheid.</span><a href="#bh-einstellungen" data-steuer>Eintragen →</a></div>' : '');
      await fn($('bhBody'));
      $('main').querySelectorAll('[data-bank]').forEach(a => { a.onclick = e => { e.preventDefault(); GK.openSettings ? GK.openSettings('bank') : GK.go('einstellungen'); }; });
      $('main').querySelectorAll('[data-steuer]').forEach(a => { a.onclick = () => { try { sessionStorage.setItem('bh_goto', 'Steuer & Finanzamt'); } catch (e) { /* ohne Speicher: Seite öffnet sich oben */ } }; });
    };
  }

  /* ---------------- Positionen-Editor (Rechnungen und Jahrespositionen) ---------------- */
  function itemsEditor(box, items, { onChange } = {}) {
    const vatDef = st.meta.settings.vat_default;
    const sb = st.meta.settings.small_business;
    let rows = (items && items.length ? items : [{ text: '', qty: 1, unit_cents: 0, vat: vatDef }]).map(x => ({ ...x }));
    const read = () => { box.querySelectorAll('.bh-item[data-i]').forEach(r => { const i = +r.dataset.i; rows[i] = { text: r.querySelector('.t').value, qty: Number(String(r.querySelector('.q').value).replace(',', '.')) || 0, unit_cents: toCents(r.querySelector('.u').value || '0'), vat: sb ? 0 : +r.querySelector('.v').value }; }); };
    const sums = () => {
      let net = 0; const by = {};
      for (const r of rows) { if (!r.text.trim()) continue; const l = Math.round(r.qty * r.unit_cents); net += l; by[r.vat] = (by[r.vat] || 0) + l; }
      const vats = Object.entries(by).filter(([v]) => +v > 0).map(([v, n]) => [v, Math.round(n * v / 100)]);
      const vat = vats.reduce((s, x) => s + x[1], 0);
      return { net, vats, gross: net + vat };
    };
    const paint = () => {
      const t = sums();
      box.innerHTML = `<div class="bh-items"><div class="bh-item h"><span>Leistung</span><span class="n">Menge</span><span class="n">${sb ? 'Preis' : 'Preis netto'}</span><span>${sb ? '' : 'USt'}</span><span></span></div>
        ${rows.map((r, i) => `<div class="bh-item" data-i="${i}"><textarea class="t" data-grow rows="1" placeholder="z. B. Bandenwerbung Sportplatz 3 × 1 m" aria-label="Leistung">${esc(r.text)}</textarea>
          <input class="q n" value="${esc(String(r.qty).replace('.', ','))}" inputmode="decimal" aria-label="Menge">
          <input class="u n" value="${r.unit_cents ? centsToInput(r.unit_cents) : ''}" inputmode="decimal" placeholder="0,00" aria-label="Einzelpreis">
          ${sb ? '<span class="v"></span>' : `<select class="v" aria-label="Umsatzsteuer">${[19, 7, 0].map(v => opt(v, v ? v + ' %' : 'ohne', r.vat)).join('')}</select>`}
          <button class="btn small ghost danger-h" data-rm="${i}" aria-label="Position entfernen" ${rows.length < 2 ? 'disabled' : ''}>${X}</button></div>`).join('')}</div>
        <div class="row" style="justify-content:space-between;align-items:flex-start"><button class="btn small" data-add>+ Position</button>
          <div class="bh-sum"><span>Netto</span><span>${eur(t.net)}</span>${t.vats.map(([v, c]) => `<span>USt ${v} %</span><span>${eur(c)}</span>`).join('')}<span class="tot">Gesamt</span><span class="tot">${eur(t.gross)}</span></div></div>
        ${sb ? '<p class="muted s" style="margin:0">Kleinunternehmer: keine Umsatzsteuer (§ 19 UStG) – der Hinweis steht auf der Rechnung.</p>' : ''}`;
      box.querySelector('[data-add]').onclick = () => { read(); rows.push({ text: '', qty: 1, unit_cents: 0, vat: vatDef }); paint(); box.querySelector(`.bh-item[data-i="${rows.length - 1}"] .t`).focus(); };
      box.querySelectorAll('[data-rm]').forEach(b => { b.onclick = () => { read(); rows.splice(+b.dataset.rm, 1); paint(); }; });
      box.querySelectorAll('input, select').forEach(x => { x.onchange = () => { read(); paint(); if (onChange) onChange(); }; });
    };
    paint();
    return { get: () => { read(); return rows.filter(r => r.text.trim()); } };
  }

  /* ---------------- Rechnungen ---------------- */
  async function showInvoices(el) {
    const m = st.meta, f = st.inv, k = m.kpis;
    const q = new URLSearchParams({ status: f.status, ...(f.year ? { year: f.year } : {}) });
    const [rows, hint] = await Promise.all([api('invoices?' + q), GK.kontoauszugHint ? GK.kontoauszugHint() : '']);
    el.innerHTML = `<div class="kpis"><div class="kpi"><div class="l">Offen</div><div class="v">${euro(k.open.c)}</div><div class="s muted">${k.open.n} ${k.open.n === 1 ? 'Rechnung' : 'Rechnungen'}</div></div>
        <div class="kpi"><div class="l">Überfällig</div><div class="v ${k.overdue.n ? 'neg' : ''}">${euro(k.overdue.c)}</div><div class="s muted">${k.overdue.n} ${k.overdue.n === 1 ? 'Rechnung' : 'Rechnungen'}</div></div>
        <div class="kpi"><div class="l">Bezahlt ${esc(m.gj.label)}</div><div class="v">${euro(k.paidYear.c)}</div><div class="s muted">${k.paidYear.n} ${k.paidYear.n === 1 ? 'Rechnung' : 'Rechnungen'}</div></div></div>
      <div class="filterbar"><div class="chips" id="biS" role="group" aria-label="Status">${[['offen', 'Offen', k.open.n], ['ueber', 'Überfällig', k.overdue.n], ['bezahlt', 'Bezahlt'], ['storniert', 'Storniert'], ['alle', 'Alle']].map(([k, l, n]) => `<button type="button" data-f="${k}" class="${f.status === k ? 'on' : ''}" aria-pressed="${f.status === k}">${l}${n ? `<span class="cnt">${n}</span>` : ''}</button>`).join('')}</div>
        <label class="f bh-yr">${esc(GK.T(m.gj.fiscal > 1 ? 'Geschäftsjahr' : 'Jahr'))}<select id="biY" data-nodirty>${opt('', 'alle', f.year)}${m.gj.years.map(y => opt(y.y, y.label, f.year)).join('')}</select></label></div>
      ${hint ? `<p class="muted s" style="margin:-6px 0 12px">${esc(hint)}</p>` : ''}
      <div class="card" ${rows.length ? 'style="padding:0 20px"' : ''}>${rows.length ? `<table class="tbl bh-tbl kompakt"><tr><th>Empfänger</th><th>Nr.</th><th class="hm">Datum</th><th class="hm">Fällig</th><th class="r">Betrag</th><th>Status</th><th></th></tr>
        ${rows.map(r => `<tr class="${r.status === 'storniert' ? 'off' : ''}"><td class="k-1z" title="${esc(r.kind === 'member' ? GK.lastFirst(r.recipient.name) : r.recipient.name)}"><b>${esc(r.kind === 'member' ? GK.lastFirst(r.recipient.name) : r.recipient.name)}</b><span class="bh-sub">${r.kind === 'member' ? 'Mitglied' : 'Firma'}${r.period ? ' · ' + esc(r.period) : ''}${r.sent_at ? ' · verschickt' : ''}${r.reminders ? ` · ${r.reminders}× erinnert` : ''}</span></td>
          <td class="nw k-lbl">${nm(r.no)}</td>
          <td class="hm nw k-weg">${nm(deDate(r.date))}</td><td class="hm nw k-weg ${r.overdue ? 'neg' : ''}">${nm(deDate(r.due_date))}</td><td class="r">${euro(r.gross)}</td>
          <td>${pill(r.overdue ? ['r', 'überfällig'] : ISTAT[r.status])}${r.status === 'bezahlt' && r.paid_at ? `<span class="bh-sub num">${deDate(r.paid_at)}</span>` : ''}</td>
          <td><div class="bh-acts"><a class="btn small hm" href="${BASE}invoices/${r.id}/pdf" target="_blank" rel="noopener">PDF</a>${r.status === 'offen' && !(r.kind === 'member' && r.charge_id) ? `<button class="btn small" data-paid="${r.id}">Bezahlt</button>` : ''}<button class="btn small" data-inv="${r.id}">Details</button></div></td></tr>`).join('')}</table>`
        : `<p class="empty">Keine Rechnungen${f.status !== 'alle' ? ' mit diesem Status' : ''} – mit „+ Neue Rechnung“ oben rechts legst du die erste an.</p>`}</div>`;
    // Knopfleiste ganz oben: Clubwerk setzt sie rechts in die Reiterzeile
    const acts = '<button class="btn" id="biYear" type="button">Jahresrechnungen …</button><button class="btn primary" id="biNew" type="button">+ Neue Rechnung</button>';
    el.insertAdjacentHTML('afterbegin', `<div class="toolbar">${acts}</div>${st.note}`);
    $('biS').querySelectorAll('button').forEach(b => { b.onclick = () => { f.status = b.dataset.f; showInvoices(el).catch(fail); }; });
    $('biY').onchange = () => { f.year = val('biY'); showInvoices(el).catch(fail); };
    const reload = async () => { await loadMeta(); await showInvoices(el); if (GK.refreshBadges) GK.refreshBadges(); };
    $('biNew').onclick = () => invoiceDialog({}, reload);
    $('biYear').onclick = () => yearlyDialog(reload).catch(fail);
    el.querySelectorAll('[data-inv]').forEach(b => { b.onclick = () => invoiceActions(rows.find(r => r.id === +b.dataset.inv), reload); });
    el.querySelectorAll('[data-paid]').forEach(b => { b.onclick = () => paidDialog(rows.find(r => r.id === +b.dataset.paid), reload, null); });
  }

  function invoiceDialog(pre, after) {
    const m = st.meta;
    let kind = pre.kind || 'partner';
    const due = d => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + m.settings.due_days); return x.toISOString().slice(0, 10); };
    const activePartners = m.partners.filter(p => p.active);
    dialog(`<h2>Neue Rechnung</h2>
      <div class="seg" role="tablist"><button data-k="partner">an Firma / Sponsor</button><button data-k="member">an Mitglied</button></div>
      <div class="bh-grid" style="--c:3">
        <label class="f wall" id="biRecL">Empfänger<select id="biRec" required></select><span class="muted s" id="biHint" style="font-weight:500"></span></label>
        <label class="f">Rechnungsdatum<input id="biD" type="date" value="${m.today}"></label>
        <label class="f">Zahlbar bis<input id="biDue" type="date" value="${due(m.today)}"></label>
        <label class="f">Leistungszeitraum<input id="biPer" placeholder="z. B. Saison ${m.year}/${String(m.year + 1).slice(2)}"></label>
        ${m.departments.length ? `<label class="f">Abteilung (optional)<select id="biDep">${opt('', '– Verein –')}${m.departments.map(d => opt(d.id, d.name)).join('')}</select></label>` : ''}
        <label class="f ${m.departments.length ? 'w2' : 'wall'}">Konto auf der Rechnung<select id="biAcc"></select></label>
      </div>
      <h3 style="margin:18px 0 6px">Positionen</h3><div id="biItems"></div>
      <label class="f" style="margin-top:10px">Hinweis auf der Rechnung (optional)<textarea id="biNote" rows="2" placeholder="z. B. Vielen Dank für die Unterstützung unserer Jugendabteilung!"></textarea></label>
      <label class="chk" style="margin-top:10px"><input type="checkbox" id="biSend" ${m.mail ? '' : 'disabled'}> Gleich per E-Mail an den Empfänger senden${m.mail ? '' : ' <span class="muted s">(kein Postfach eingerichtet)</span>'}</label>
      <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="biOk">Rechnung erstellen</button></div>`, true);
    let ed = null;
    const fillRec = () => {
      el('[data-k]').forEach(b => b.classList.toggle('on', b.dataset.k === kind));
      const list = kind === 'partner' ? activePartners : m.members;
      $('biRec').innerHTML = `<option value="">– bitte wählen –</option>${list.map(x => opt(x.id, kind === 'member' ? `${GK.lastFirst(x.name, 'mitglied')}${x.member_no ? ' (' + x.member_no + ')' : ''}${x.active ? '' : ' – inaktiv'}` : x.name, kind === 'partner' ? pre.partner_id : pre.member_id)).join('')}`;
      $('biHint').textContent = kind === 'member' ? (m.mv ? 'wird zusätzlich offener Posten beim Mitglied' : '') : (activePartners.length ? '' : 'noch keine Firma angelegt');
      if (kind === 'partner' && !activePartners.length) $('biHint').innerHTML = '<a href="#bh-firmen" id="biToP">Firma anlegen →</a>';
      if ($('biToP')) $('biToP').onclick = closeDialog;
    };
    function el(sel) { return $('dialog').querySelectorAll(sel); }
    el('[data-k]').forEach(b => { b.onclick = () => { kind = b.dataset.k; fillRec(); if (typeof fillAcc === 'function') fillAcc(); }; });
    $('biRec').onchange = () => {   // Firma gewählt: Jahrespositionen vorschlagen, wenn noch nichts eingetragen ist
      if (kind !== 'partner') return;
      const cur = ed.get();
      if (cur.length && cur.some(x => x.unit_cents)) return;
      api('partners').then(ps => { const p = ps.find(x => x.id === +val('biRec')); if (p && p.items.length) ed = itemsEditor($('biItems'), p.items); }).catch(() => {});
    };
    $('biD').onchange = () => { if (val('biD')) $('biDue').value = due(val('biD')); };
    // Konto: Abteilung (gewählt oder von der Firma) → zugeordnetes Konto, sonst Standardkonto
    let accTouched = false;
    const accFor = dep => (dep && m.accounts.find(a => a.departments.includes(+dep))) || m.accounts.find(a => a.is_default) || m.accounts[0];
    const fillAcc = () => {
      if (accTouched) return;
      const pDep = kind === 'partner' ? (m.partners.find(x => x.id === +val('biRec')) || {}).department_id : null;
      if ($('biDep') && pDep && !val('biDep')) $('biDep').value = String(pDep);
      const a = accFor($('biDep') ? val('biDep') : pDep);
      $('biAcc').innerHTML = m.accounts.length ? m.accounts.map(x => opt(x.id, `${x.name} · ${x.iban.slice(0, 4)} … ${x.iban.slice(-4)}`, a && a.id)).join('') : '<option value="">kein Bankkonto angelegt</option>';
    };
    $('biAcc').onchange = () => { accTouched = true; };
    if ($('biDep')) $('biDep').onchange = fillAcc;
    const recChange = $('biRec').onchange; $('biRec').onchange = () => { recChange(); fillAcc(); };
    fillRec(); fillAcc();
    ed = itemsEditor($('biItems'), pre.items);
    $('c').onclick = closeDialog;
    $('biOk').onclick = () => GK.busy($('biOk'), async () => {
      const body = { kind, partner_id: kind === 'partner' ? +val('biRec') || null : null, member_id: kind === 'member' ? +val('biRec') || null : null, period: val('biPer'), department_id: $('biDep') ? +val('biDep') || null : null, account_id: +val('biAcc') || null, date: val('biD'), due_date: val('biDue'), items: ed.get(), note: $('biNote').value, send: $('biSend').checked };
      if (!val('biRec')) return toast('Bitte den Empfänger wählen.', true);
      $('biOk').disabled = true;
      try {
        const r = await api('invoices', 'POST', body);
        closeDialog();
        toast(`Rechnung ${r.no} erstellt${r.sent ? ` und an ${r.to} geschickt` : ''}.`);
        after();
      } catch (e) { fail(e); $('biOk').disabled = false; }
    });
  }

  function invoiceActions(r, after) {
    const open = r.status === 'offen';
    const remindN = r.reminders + 1;
    dialog(`<h2>Rechnung ${esc(r.no)}</h2>
      <p class="muted" style="margin-top:0">${esc(r.recipient.name)} · ${eur(r.gross)} · vom ${nm(deDate(r.date))}${r.due_date ? `, fällig ${nm(deDate(r.due_date))}` : ''}</p>
      <table class="tbl kompakt" style="margin-bottom:12px">${r.items.map(i => `<tr><td>${esc(i.text)}</td><td class="r">${nm(String(i.qty).replace('.', ',') + ' × ')}${eur(i.unit_cents)}</td><td class="r">${r.small_business ? '' : i.vat + ' %'}</td></tr>`).join('')}</table>
      <p class="s" style="margin:0 0 4px">Status: ${pill(r.overdue ? ['r', 'überfällig'] : ISTAT[r.status])}${r.status === 'bezahlt' ? ` am ${deDate(r.paid_at)}${r.paid_via ? ' (' + esc(VIA[r.paid_via] || r.paid_via) + ')' : ''}` : ''}${r.status === 'storniert' && r.cancel_reason ? ` – ${esc(r.cancel_reason)}` : ''}</p>
      <p class="muted s" style="margin:0">${r.sent_at ? `Verschickt am ${deDate(r.sent_at.slice(0, 10))}` : 'Noch nicht verschickt'}${r.recipient.email ? ` · ${esc(r.recipient.email)}` : ' · keine E-Mail-Adresse'}${r.reminders ? ` · ${r.reminders}. Erinnerung am ${deDate(String(r.reminded_at).slice(0, 10))}` : ''}</p>
      ${r.kind === 'member' && r.charge_id ? '<p class="muted s">Steht als offener Posten bei den Mitgliedern und kann dort per Lastschrift eingezogen werden.</p>' : ''}
      ${r.status !== 'storniert' ? '<div class="dz"><button class="btn ghost danger" id="iaX">Rechnung stornieren …</button></div>' : ''}
      <div class="btns" style="flex-wrap:wrap">
        <a class="btn" href="${BASE}invoices/${r.id}/pdf" target="_blank" rel="noopener">PDF</a>
        ${r.status !== 'storniert' ? `<button class="btn" id="iaSend">${r.sent_at ? 'Erneut senden' : 'Per E-Mail senden'}</button>${r.recipient.email ? '<button class="btn" id="iaPrev">Vorschau</button>' : ''}` : ''}
        ${open && r.due_date && r.due_date < st.meta.today ? `<button class="btn" id="iaRem">${remindN > 1 ? remindN + '. ' : ''}Erinnerung senden</button>${r.recipient.email ? '<button class="btn" id="iaRemPrev">Vorschau Erinnerung</button>' : ''}` : ''}
        ${open && r.kind !== 'member' ? '<button class="btn primary" id="iaPaid">Als bezahlt buchen</button>' : ''}
        ${open && r.kind === 'member' && !r.charge_id ? '<button class="btn primary" id="iaPaid">Als bezahlt buchen</button>' : ''}
        ${r.status === 'bezahlt' && r.kind !== 'member' ? '<button class="btn" id="iaUn">Wieder offen</button>' : ''}
        <button class="btn ghost" id="c">Schließen</button></div>`, true);
    $('c').onclick = closeDialog;
    const run = async (p, msg) => { try { const x = await p; closeDialog(); toast(typeof msg === 'function' ? msg(x) : msg); after(); } catch (e) { fail(e); } };
    if ($('iaPrev')) $('iaPrev').onclick = () => GK.mailVorschau({ art: 'buchhaltung.rechnung', params: { id: r.id }, titel: `Rechnung ${r.no}`, zurueck: () => invoiceActions(r, after) });
    if ($('iaRemPrev')) $('iaRemPrev').onclick = () => GK.mailVorschau({ art: 'buchhaltung.erinnerung', params: { id: r.id }, titel: `Zahlungserinnerung ${r.no}`, zurueck: () => invoiceActions(r, after) });
    if ($('iaSend')) $('iaSend').onclick = () => run(api(`invoices/${r.id}/send`, 'POST'), x => `An ${x.to} verschickt.`);
    if ($('iaRem')) $('iaRem').onclick = async () => { if (await ask(`Zahlungserinnerung an ${r.recipient.name} senden?\n\nRechnung ${r.no} über ${euro(r.gross)}, fällig seit ${deDate(r.due_date)}.`, { ok: 'Senden', danger: false })) run(api(`invoices/${r.id}/remind`, 'POST'), x => `Erinnerung an ${x.to} verschickt.`); };
    if ($('iaUn')) $('iaUn').onclick = () => run(api(`invoices/${r.id}/unpaid`, 'POST'), 'Wieder offen.');
    if ($('iaPaid')) $('iaPaid').onclick = () => paidDialog(r, after, () => invoiceActions(r, after));
    if ($('iaX')) $('iaX').onclick = async () => {
      if (r.status === 'bezahlt' && !r.charge_id) return refundDialog(r, after, () => invoiceActions(r, after));
      const why = await askText(`Rechnung ${r.no} stornieren?\nDie Nummer bleibt vergeben, die Rechnung zählt nicht mehr als offen.`, '', { ok: 'Stornieren', label: 'Begründung' });
      if (why == null) return;
      run(api(`invoices/${r.id}/cancel`, 'POST', { reason: why }), 'Storniert.');
    };
  }

  /** Schon bezahlte Rechnung stornieren: Was passiert mit dem Geld? Der Eingang bleibt stehen, die Rückzahlung ist eine Buchung von heute. */
  function refundDialog(r, after, back) {
    dialog(`<h2>Bezahlte Rechnung stornieren</h2><p class="muted" style="margin-top:0">${nm(r.no)} · ${esc(r.recipient.name)} · ${eur(r.gross)} · bezahlt am ${deDate(r.paid_at)}${r.paid_via ? ` (${esc(VIA[r.paid_via] || r.paid_via)})` : ''}</p>
      <label class="f">Begründung<input id="irR" maxlength="200" placeholder="z. B. Vertrag aufgehoben"></label>
      <p class="s" style="margin:14px 0 6px">Was passiert mit dem Geld?</p>
      <div style="display:flex;flex-direction:column;gap:10px"><label class="chk"><input type="radio" name="irV" value="bar"> Heute bar zurückgezahlt</label>
      <label class="chk"><input type="radio" name="irV" value="ueberweisung"> Heute zurücküberwiesen</label>
      <label class="chk"><input type="radio" name="irV" value="verrechnet"> Noch nicht zurückgezahlt – wird mit einer späteren Rechnung verrechnet</label></div>
      ${r.paid_via === 'kontoauszug' ? '<p class="s" style="margin:12px 0 0">Gehört die Zahlung zu einer anderen Rechnung? Dann nicht stornieren, sondern zuerst im Kontoauszug die Zuordnung aufheben.</p>' : ''}
      <p class="muted s" id="irF" aria-live="polite" style="margin:8px 0 0">Der Zahlungseingang bleibt stehen, die Rückzahlung wird mit heutigem Datum gebucht.</p>
      <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn danger" id="irOk">Stornieren</button></div>`);
    $('c').onclick = back;
    const via = () => (document.querySelector('[name="irV"]:checked') || {}).value;
    document.querySelectorAll('[name="irV"]').forEach(x => { x.onchange = () => { $('irF').innerHTML = `${via() === 'bar' ? `Die Kasse sinkt heute um ${euro(r.gross)}.` : via() === 'ueberweisung' ? `Das Bankkonto sinkt heute um ${euro(r.gross)}, die Kasse bleibt unverändert.` : `Kasse und Bankkonto bleiben unverändert. Die nächste Rechnung an diesen Empfänger mit dem Zahlungsweg „${esc(VIA.verrechnet)}“ buchen.`} Der Zahlungseingang vom ${deDate(r.paid_at)} bleibt stehen.`; }; });
    $('irOk').onclick = () => GK.busy($('irOk'), async () => {
      if (val('irR').length < 3) return toast('Bitte kurz begründen.', true);
      if (!via()) return toast('Bitte wählen, was mit dem Geld passiert.', true);
      try { await api(`invoices/${r.id}/cancel`, 'POST', { reason: val('irR'), refund: via() }); closeDialog(); toast('Storniert.'); after(); } catch (e) { fail(e); }
    });
  }

  /** Zahlung buchen; zurück = Fenster der Rechnung (Abbrechen führt dorthin), null = Abbrechen schließt */
  function paidDialog(r, after, back) {
    dialog(`<h2>Zahlung buchen</h2><p class="muted" style="margin-top:0">${nm(r.no)} · ${esc(r.recipient.name)} · ${eur(r.gross)}</p>
      <div class="bh-grid" style="--c:2"><label class="f">Eingegangen am<input id="ipD" type="date" value="${st.meta.today}"></label>
      <label class="f">Zahlungsweg<select id="ipV">${['ueberweisung', 'bar', 'lastschrift', 'verrechnet'].map(v => opt(v, VIA[v], 'ueberweisung')).join('')}</select></label></div>
      <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="ipOk">Bezahlt</button></div>`);
    $('c').onclick = back || closeDialog;
    $('ipOk').onclick = () => GK.busy($('ipOk'), async () => {
      try { await api(`invoices/${r.id}/paid`, 'POST', { date: val('ipD'), via: val('ipV') }); closeDialog(); toast('Als bezahlt gebucht.'); after(); } catch (e) { fail(e); }
    });
  }

  async function yearlyDialog(after) {
    const m = st.meta;
    let year = m.year;
    const paint = async () => {
      const y = await api('yearly?year=' + year);
      const todo = y.rows.filter(r => !r.done);
      dialog(`<h2>Jahresrechnungen</h2>
        <p class="muted" style="margin-top:0">Für jede Firma mit hinterlegten Jahrespositionen eine Rechnung – je Jahr nur einmal. Positionen pflegst du unter „Firmen &amp; Sponsoren“.</p>
        <div class="bh-grid" style="--c:3"><label class="f">Jahr<select id="yrY">${[m.year + 1, m.year, m.year - 1].map(v => opt(v, v, year)).join('')}</select></label>
          <label class="f">Rechnungsdatum<input id="yrD" type="date" value="${m.today}"></label>
          <label class="f">Leistungszeitraum<input id="yrP" value="${year}"></label></div>
        ${y.rows.length ? `<table class="tbl kompakt" style="margin-top:12px"><tr><th style="width:36px"><input type="checkbox" id="yrAll" ${todo.length ? 'checked' : 'disabled'} aria-label="alle"></th><th>Firma</th><th class="r">Betrag</th><th></th></tr>
          ${y.rows.map(r => `<tr class="${r.done ? 'off' : ''}"><td><input type="checkbox" data-yr="${r.id}" ${r.done ? 'disabled' : 'checked'} aria-label="${esc(r.name)}"></td><td><b>${esc(r.name)}</b><span class="bh-sub">${esc(r.items.map(i => i.text).join(', '))}</span></td>
            <td class="r">${euro(r.gross)}</td><td class="r">${r.done ? `<span class="pill g">${esc(r.done)}</span>` : r.email ? '' : '<span class="muted s">ohne E-Mail</span>'}</td></tr>`).join('')}</table>`
          : '<p class="empty" style="margin-top:12px">Noch keine Firma mit Jahrespositionen angelegt.</p>'}
        <label class="chk" style="margin-top:12px"><input type="checkbox" id="yrSend" ${m.mail ? '' : 'disabled'}> Gleich per E-Mail verschicken (wo eine Adresse hinterlegt ist)</label>
        <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="yrOk" ${todo.length ? '' : 'disabled'}>${todo.length} ${todo.length === 1 ? 'Rechnung' : 'Rechnungen'} erstellen</button></div>`, true);
      $('c').onclick = closeDialog;
      $('yrY').onchange = () => { year = +val('yrY'); paint().catch(fail); };
      const boxes = () => [...$('dialog').querySelectorAll('[data-yr]:not(:disabled)')];
      const count = () => { const n = boxes().filter(b => b.checked).length; $('yrOk').textContent = `${n} ${n === 1 ? 'Rechnung' : 'Rechnungen'} erstellen`; $('yrOk').disabled = !n; };
      if ($('yrAll')) $('yrAll').onchange = () => { boxes().forEach(b => { b.checked = $('yrAll').checked; }); count(); };
      boxes().forEach(b => { b.onchange = count; });
      $('yrOk').onclick = () => GK.busy($('yrOk'), async () => {
        const ids = boxes().filter(b => b.checked).map(b => +b.dataset.yr);
        $('yrOk').disabled = true;
        try {
          const r = await api('yearly', 'POST', { year, date: val('yrD'), period: val('yrP'), partner_ids: ids, send: $('yrSend').checked });
          closeDialog();
          const sent = r.created.filter(x => x.sent).length;
          toast(`${r.created.length} ${r.created.length === 1 ? 'Rechnung' : 'Rechnungen'} erstellt${sent ? `, ${sent} verschickt` : ''}${r.skipped.length ? ` – übersprungen: ${r.skipped.join(', ')}` : ''}.`, r.skipped.length > 0);
          after();
        } catch (e) { fail(e); $('yrOk').disabled = false; }
      });
    };
    await paint();
  }

  /* ---------------- Firmen & Sponsoren ---------------- */
  async function showPartners(el) {
    const rows = await api('partners');
    const sb = st.meta.settings.small_business;
    const yearSum = p => p.items.reduce((s, i) => { const l = Math.round(i.qty * i.unit_cents); return s + l + (sb ? 0 : Math.round(l * i.vat / 100)); }, 0);
    el.innerHTML = `<div class="filterbar"><label class="search"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="bpQ" placeholder="Firma suchen" data-nodirty></label>
        </div>
      <div class="card" ${rows.length ? 'style="padding:0 20px"' : ''}>${rows.length ? `<table class="tbl bh-tbl kompakt" id="bpT"><tr><th>Firma</th><th class="hm">Ansprechperson</th><th class="r">Jahresbetrag</th><th class="r hm">Offen</th><th class="hm">Zuletzt</th><th></th></tr>
        ${rows.map(p => `<tr class="${p.active ? '' : 'off'}" data-q="${esc((p.name + ' ' + (p.city || '') + ' ' + (p.contact || '')).toLowerCase())}"><td class="k-1z" title="${esc(p.name)}"><b>${esc(p.name)}</b><span class="bh-sub">${esc([p.zip, p.city].filter(Boolean).join(' ') || '–')}${p.active ? '' : ' · inaktiv'}</span></td>
          <td class="hm k-weg">${esc(p.contact || '–')}${p.email ? `<span class="bh-sub">${esc(p.email)}</span>` : ''}</td>
          <td class="r">${p.items.length ? euro(yearSum(p)) : '<span class="muted s">–</span>'}</td><td class="r hm">${p.open ? euro(p.open) : '<span class="muted s">–</span>'}</td>
          <td class="hm k-weg">${p.lastYearly ? `Jahresrechnung ${p.lastYearly}` : p.invoices ? `${p.invoices} ${p.invoices === 1 ? 'Rechnung' : 'Rechnungen'}` : '<span class="muted s">–</span>'}</td>
          <td><div class="bh-acts"><button class="btn small hm" data-bill="${p.id}" ${p.active ? '' : 'disabled'}>Rechnung</button><button class="btn small" data-ed="${p.id}">Bearbeiten</button></div></td></tr>`).join('')}</table>`
        : '<p class="empty">Noch keine Firmen angelegt – mit „+ Firma anlegen“ oben rechts legst du Sponsoren einmal an, mit ihren jährlichen Positionen.</p>'}</div>`;
    const acts = '<button class="btn primary" id="bpNew" type="button">+ Firma anlegen</button>';
    el.insertAdjacentHTML('afterbegin', `<div class="toolbar">${acts}</div>`);
    const reload = async () => { await loadMeta(); await showPartners(el); };
    $('bpNew').onclick = () => partnerDialog(null, reload);
    $('bpQ').oninput = () => { const q = val('bpQ').toLowerCase(); el.querySelectorAll('#bpT tr[data-q]').forEach(tr => { tr.style.display = tr.dataset.q.includes(q) ? '' : 'none'; }); };
    el.querySelectorAll('[data-ed]').forEach(b => { b.onclick = () => partnerDialog(rows.find(p => p.id === +b.dataset.ed), reload); });
    el.querySelectorAll('[data-bill]').forEach(b => { b.onclick = () => { const p = rows.find(x => x.id === +b.dataset.bill); invoiceDialog({ kind: 'partner', partner_id: p.id, items: p.items }, () => GK.go('bh-rechnungen')); }; });
  }

  function partnerDialog(p, after) {
    const v = k => esc((p && p[k]) || '');
    dialog(`<h2>${p ? esc(p.name) : 'Firma anlegen'}</h2>
      <div class="bh-grid" style="--c:4">
        <label class="f w2">Firma / Name<input id="pN" value="${v('name')}" placeholder="z. B. Autohaus Beispiel GmbH"></label>
        <label class="f">Kundennummer<input id="pK" value="${v('customer_no')}" placeholder="optional"></label>
        <label class="f">Abteilung<select id="pD">${opt('', '– Verein –', p && p.department_id)}${st.meta.departments.map(d => opt(d.id, d.name, p && p.department_id)).join('')}</select></label>
        <label class="f">Ansprechperson<input id="pC" value="${v('contact')}" placeholder="z. B. Frau Muster"></label>
        <label class="f">E-Mail (Rechnungsversand)<textarea id="pE" data-grow rows="1" inputmode="email" autocapitalize="off" spellcheck="false">${v('email')}</textarea></label>
        <label class="f">Telefon<input id="pT" value="${v('phone')}"></label>
        <label class="f">USt-IdNr.<input id="pV" value="${v('vat_id')}" placeholder="optional"></label>
        <label class="f">Straße und Hausnummer<input id="pS" value="${v('street')}"></label>
        <label class="f">PLZ<input id="pZ" value="${v('zip')}" inputmode="numeric"></label>
        <label class="f">Ort<input id="pO" value="${v('city')}"></label>
        <label class="f">Land<input id="pL" value="${v('country')}" placeholder="leer = Deutschland"></label>
      </div>
      <h3 style="margin:18px 0 2px">Jahrespositionen</h3><p class="muted s" style="margin:0 0 6px">Was diese Firma jedes Jahr bekommt – z. B. Bandenwerbung, Trikotwerbung, Anzeige im Vereinsheft. Leer lassen, wenn nur einzeln abgerechnet wird.</p>
      <div id="pItems"></div>
      <label class="f" style="margin-top:10px">Notiz (intern)<textarea id="pNo" rows="2">${v('note')}</textarea></label>
      ${p ? `<label class="chk" style="margin-top:10px"><input type="checkbox" id="pA" ${p.active ? 'checked' : ''}> Aktiv (inaktive Firmen bekommen keine Jahresrechnung)</label>` : ''}
      ${p ? '<div class="dz"><button class="btn ghost danger" id="pDel">Löschen</button></div>' : ''}
      <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="pOk">Speichern</button></div>`, true);
    const ed = itemsEditor($('pItems'), p ? p.items : [], {});
    if (!(p && p.items.length)) { /* leerer Editor: eine leere Zeile, wird beim Speichern ignoriert */ }
    $('c').onclick = closeDialog;
    $('pOk').onclick = () => GK.busy($('pOk'), async () => {
      const body = { name: val('pN'), customer_no: val('pK'), contact: val('pC'), email: val('pE'), phone: val('pT'), street: val('pS'), vat_id: val('pV'), zip: val('pZ'), city: val('pO'), country: val('pL'), department_id: +val('pD') || null, note: $('pNo').value, items: ed.get(), ...(p ? { active: $('pA').checked } : {}) };
      try { if (p) await api('partners/' + p.id, 'PUT', body); else await api('partners', 'POST', body); closeDialog(); toast('Gespeichert.'); after(); } catch (e) { fail(e); }
    });
    if ($('pDel')) $('pDel').onclick = async () => {
      if (!await ask(`„${p.name}“ löschen?\n\nGeht nur, solange es keine Rechnungen oder Spendenquittungen für diese Firma gibt.`)) return;
      try { await api('partners/' + p.id, 'DELETE'); closeDialog(); toast('Gelöscht.'); after(); } catch (e) { fail(e); }
    };
  }

  /* ---------------- Spendenquittungen ---------------- */
  async function showDonations(el) {
    const m = st.meta, f = st.don;
    const rows = await api('donations?' + new URLSearchParams(f.year ? { year: f.year } : {}));
    const years = []; for (let y = m.year; y >= m.year - 5; y--) years.push(y);
    const act = rows.filter(r => r.status === 'aktiv');
    const cnt = n => `${n} ${n === 1 ? 'Quittung' : 'Quittungen'}`;
    el.innerHTML = `<div class="kpis"><div class="kpi"><div class="l">Bestätigt ${m.year}</div><div class="v">${euro(m.kpis.donations.c)}</div><div class="s muted">${m.kpis.donations.n} ${m.kpis.donations.n === 1 ? 'Quittung' : 'Quittungen'}</div></div>
        <div class="kpi"><div class="l">Geldspenden${f.year ? ' ' + f.year : ''}</div><div class="v">${euro(act.filter(r => r.kind === 'geld').reduce((s, r) => s + r.cents, 0))}</div><div class="s muted">${cnt(act.filter(r => r.kind === 'geld').length)}</div></div>
        <div class="kpi"><div class="l">Sachspenden &amp; Verzicht${f.year ? ' ' + f.year : ''}</div><div class="v">${euro(act.filter(r => r.kind !== 'geld').reduce((s, r) => s + r.cents, 0))}</div><div class="s muted">${cnt(act.filter(r => r.kind !== 'geld').length)}</div></div></div>
      <div class="filterbar"><label class="f bh-yr">Jahr<select id="bdY" data-nodirty>${opt('', 'alle', f.year)}${years.map(y => opt(y, y, f.year)).join('')}</select></label>
        </div>
      <div class="card" ${rows.length ? 'style="padding:0 20px"' : ''}>${rows.length ? `<table class="tbl bh-tbl kompakt"><tr><th>Nr.</th><th>Spender</th><th class="hm">Art</th><th class="hm">Tag der Zuwendung</th><th class="r">Betrag</th><th></th></tr>
        ${rows.map(r => `<tr class="${r.status !== 'aktiv' ? 'off' : ''}"><td class="nw"><b class="num">${esc(r.no)}</b></td>
          <td class="k-1z" title="${esc(r.donor_type === 'member' ? GK.lastFirst(r.donor.name) : r.donor.name)}"><b>${esc(r.donor_type === 'member' ? GK.lastFirst(r.donor.name) : r.donor.name)}</b><span class="bh-sub">${{ member: 'Mitglied', partner: 'Firma', einmalig: 'einmaliger Spender' }[r.donor_type]}${r.sent_at ? ' · verschickt' : ''}${r.status !== 'aktiv' ? ' ' + pill(['', 'storniert']) : ''}</span></td>
          <td class="hm k-weg">${esc(DKIND[r.kind])}</td><td class="hm nw k-weg">${nm(deDate(r.date))}</td><td class="r">${euro(r.cents)}</td>
          <td><div class="bh-acts"><a class="btn small" href="${BASE}donations/${r.id}/pdf" target="_blank" rel="noopener">PDF</a>${r.status === 'aktiv' ? `<button class="btn small" data-dsend="${r.id}" ${r.donor.email && m.mail ? '' : 'disabled'}>Senden</button><button class="btn small ghost" data-dx="${r.id}">Storno</button>` : ''}</div></td></tr>`).join('')}</table>`
        : `<p class="empty">Noch keine Spendenquittungen${m.donationReady ? ' – mit „+ Neue Spendenquittung“ oben rechts stellst du die erste aus.' : ' – trage zuerst unter Einstellungen die Angaben zum Freistellungsbescheid ein.'}</p>`}</div>`;
    const acts = `<button class="btn primary" id="bdNew" type="button" ${m.donationReady ? '' : 'disabled title="Erst die Angaben zum Freistellungsbescheid eintragen"'}>+ Neue Spendenquittung</button>`;
    el.insertAdjacentHTML('afterbegin', `<div class="toolbar">${acts}</div>${st.note}`);
    const reload = async () => { await loadMeta(); await showDonations(el); };
    $('bdY').onchange = () => { f.year = val('bdY'); showDonations(el).catch(fail); };
    $('bdNew').onclick = () => donationDialog(reload);
    // Senden: Rückfrage mit der Mail darunter (dieselbe wie beim Versand, Art buchhaltung.spende)
    el.querySelectorAll('[data-dsend]').forEach(b => { b.onclick = () => { const r = rows.find(x => x.id === +b.dataset.dsend);
      dialog(`<h2>Spendenquittung ${esc(r.no)} senden?</h2><p class="muted" style="margin-top:0" translate="no">${esc(r.donor.email)}</p><div id="dsMv"></div>
        <div class="btns"><button class="btn ghost" id="dsX" type="button">Abbrechen</button><button class="btn primary" id="dsOk" type="button">Senden</button></div>`, true);
      GK.mailVorschau.einbetten($('dsMv'), { art: 'buchhaltung.spende', params: { id: r.id } });
      $('dsX').onclick = closeDialog;
      $('dsOk').onclick = () => GK.busy($('dsOk'), async () => { try { const x = await api(`donations/${r.id}/send`, 'POST'); closeDialog(); toast(`An ${x.to} verschickt.`); reload(); } catch (e) { fail(e); } });
    }; });
    el.querySelectorAll('[data-dx]').forEach(b => { b.onclick = async () => { const r = rows.find(x => x.id === +b.dataset.dx); const why = await askText(`Spendenquittung ${r.no} stornieren?\nNur, wenn sie falsch ausgestellt wurde. Die Nummer bleibt vergeben.`, '', { ok: 'Stornieren', label: 'Begründung' }); if (why == null) return; try { await api(`donations/${r.id}/cancel`, 'POST', { reason: why }); toast('Storniert.'); reload(); } catch (e) { fail(e); } }; });
  }

  function donationDialog(after) {
    const m = st.meta;
    let who = 'member', kind = 'geld';
    dialog(`<h2>Neue Spendenquittung</h2>
      <div class="seg" id="dWho"><button data-w="member">Mitglied</button><button data-w="partner">Firma</button><button data-w="einmalig">einmaliger Spender</button></div>
      <div id="dDonor"></div>
      <div class="seg" id="dKind" style="margin-top:16px"><button data-k="geld">Geldspende</button><button data-k="sach">Sachspende</button><button data-k="verzicht">Verzicht auf Erstattung</button></div>
      <div class="bh-grid" style="--c:2">
        <label class="f"><span id="dCL">Betrag in €</span><input id="dC" inputmode="decimal" placeholder="0,00"></label>
        <label class="f">Tag der Zuwendung<input id="dD" type="date" value="${m.today}" max="${m.today}"></label>
        <label class="f wall" id="dIL">Beschreibung<textarea id="dI" rows="3"></textarea></label>
        <div class="wall" id="dSach"></div>
      </div>
      <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="dOk">Spendenquittung erstellen</button></div>`, true);
    const seg = (id, attr, cur) => $(id).querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset[attr] === cur));
    const donor = () => {
      seg('dWho', 'w', who);
      $('dDonor').innerHTML = who === 'member' ? `<label class="f">Mitglied<select id="dM"><option value="">– bitte wählen –</option>${m.members.map(x => opt(x.id, `${GK.lastFirst(x.name, 'mitglied')}${x.member_no ? ' (' + x.member_no + ')' : ''}`)).join('')}</select></label>`
        : who === 'partner' ? `<label class="f">Firma<select id="dP"><option value="">– bitte wählen –</option>${m.partners.map(x => opt(x.id, x.name)).join('')}</select></label>`
        : `<div class="bh-grid" style="--c:3"><label class="f w2">Name<input id="dN" placeholder="Vor- und Nachname bzw. Firma"></label><label class="f">E-Mail (optional)<input id="dE" type="email"></label>
            <label class="f w2">Straße und Hausnummer<input id="dS"></label><label class="f">PLZ und Ort<input id="dO" placeholder="12345 Musterstadt"></label></div>`;
    };
    const art = () => {
      seg('dKind', 'k', kind);
      $('dCL').textContent = kind === 'geld' ? 'Betrag in €' : kind === 'sach' ? 'Wert der Sachspende in €' : 'Verzichteter Betrag in €';
      $('dIL').style.display = kind === 'geld' ? 'none' : '';
      $('dI').placeholder = kind === 'sach' ? 'Genaue Bezeichnung: was, Alter, Zustand, ursprünglicher Kaufpreis – z. B. 10 Trainingsbälle Größe 5, neu, Rechnung liegt vor' : 'Welche Aufwendungen? z. B. Fahrtkosten zum Turnier in Musterstadt am 12.09., 240 km × 0,30 €';
      $('dSach').innerHTML = kind === 'sach' ? `<div class="bh-grid" style="--c:2"><label class="f">Herkunft<select id="dSo">${opt('privat', 'aus dem Privatvermögen')}${opt('betrieb', 'aus dem Betriebsvermögen')}${opt('unbekannt', 'keine Angabe des Spenders')}</select></label>
          <label class="chk" style="align-self:end;min-height:40px"><input type="checkbox" id="dSd"> Unterlagen zur Wertermittlung liegen vor</label></div>`
        : kind === 'verzicht' ? '<p class="muted s" style="margin:0">Voraussetzung: Der Anspruch auf Erstattung wurde vorher vertraglich oder per Satzung/Vorstandsbeschluss eingeräumt, und der Verein hätte zahlen können.</p>' : '';
    };
    $('dWho').querySelectorAll('button').forEach(b => { b.onclick = () => { who = b.dataset.w; donor(); }; });
    $('dKind').querySelectorAll('button').forEach(b => { b.onclick = () => { kind = b.dataset.k; art(); }; });
    donor(); art();
    $('c').onclick = closeDialog;
    $('dOk').onclick = () => GK.busy($('dOk'), async () => {
      const zc = (val('dO') || '').match(/^(\d{4,5})\s+(.+)$/);
      const body = { donor_type: who, kind, cents: toCents(val('dC') || '0'), date: val('dD'), item: kind === 'geld' ? '' : $('dI').value,
        member_id: who === 'member' ? +val('dM') || null : null, partner_id: who === 'partner' ? +val('dP') || null : null,
        donor: who === 'einmalig' ? { name: val('dN'), email: val('dE'), street: val('dS'), zip: zc ? zc[1] : '', city: zc ? zc[2] : val('dO') } : undefined,
        sach_origin: kind === 'sach' ? val('dSo') : undefined, sach_docs: kind === 'sach' ? $('dSd').checked : undefined };
      $('dOk').disabled = true;
      try {
        const r = await api('donations', 'POST', body);
        closeDialog(); toast(`Spendenquittung ${r.no} erstellt.`); window.open(`${BASE}donations/${r.id}/pdf`, '_blank', 'noopener'); after();
      } catch (e) { fail(e); $('dOk').disabled = false; }
    });
  }

  /* ---------------- Einstellungen ---------------- */
  /* Karten untereinander (Reihenfolge nach den Regeln der Verwaltung), je Karte ein Thema und ein Speichern – jede Karte sendet nur ihre Felder */
  const SET_SECS = [['rechnungen', 'Rechnungen'], ['steuer', 'Steuer & Finanzamt'], ['spenden', 'Spendenquittungen'], ['absender', 'Briefkopf & Bankkonten'], ['ausgaben', 'Ausgaben & Kasse'], ['transfer', 'Einstellungen übertragen']];
  const AUS_CARDS = () => (GK.can('ausgaben') ? '<div class="card" data-set="ausgaben" id="bsAus"></div><div class="card" data-set="ausgaben" id="bsTypes"></div><div class="card" data-set="ausgaben" id="bsCash"></div><div class="card" data-set="ausgaben" id="bsMap"></div>' : '');
  async function showSettings(el) {
    if (!GK.can('buchhaltung')) {   // nur „Ausgaben“: Karten der Ausgaben und Kassen
      el.innerHTML = AUS_CARDS();
      if (GK.sectionize) GK.sectionize({ root: el, secs: SET_SECS, store: 'cw_setsec_bh' });
      GK.watch(el);
      await ausSettings(el);
      return;
    }
    const s = await api('settings'), ad = s.address || {};
    const inp = (k, l, o = {}) => `<label class="f ${o.cls || ''}">${esc(l)}<input id="bs_${k}" value="${esc(s[k] ?? '')}" ${o.ph ? `placeholder="${esc(o.ph)}"` : ''} ${o.type ? `type="${o.type}"` : ''}></label>`;
    const save = id => `<div class="btns"><button class="btn primary" data-save="${id}" type="button">Speichern</button></div>`;
    const addr = [['Straße', ad.street], ['PLZ und Ort', ad.city], ['E-Mail', ad.email], ['Telefon', ad.phone]];
    const m = st.meta;
    el.innerHTML = `
      <div class="card" data-set="rechnungen"><h3>Rechnungen</h3>
        <div class="bh-grid">${inp('inv_prefix', 'Nummernkreis', { ph: 'R-' })}<label class="f">Zahlungsziel (Tage)<input id="bs_due_days" type="number" min="0" max="120" value="${s.due_days}"></label>
          <label class="f wall">Einleitungstext<textarea id="bs_intro" rows="2" placeholder="z. B. Vielen Dank für Ihre Unterstützung! Wir berechnen Ihnen folgende Leistungen:">${esc(s.intro)}</textarea></label>
          <label class="f wall">Fußzeile (optional)<input id="bs_footer" value="${esc(s.footer)}" placeholder="z. B. Amtsgericht … VR 1234"></label></div>
        <p class="muted s">Nummern laufen je Jahr: ${esc(s.inv_prefix)}${new Date().getFullYear()}-0001, -0002 …</p>${save('rechnungen')}</div>
      <div class="card" data-set="steuer"><h3>Steuer & Finanzamt</h3><p class="muted s" style="margin-top:0">Gilt für Rechnungen und Spendenquittungen. Werbeleistungen sind beim Verein in der Regel umsatzsteuerpflichtig – im Zweifel die Steuerberatung fragen.</p>
        <div class="bh-grid">${inp('tax_no', 'Steuernummer')}${inp('vat_id', 'USt-IdNr.', { ph: 'optional' })}
          <label class="f">Umsatzsteuer (Vorgabe)<select id="bs_vat_default">${[19, 7, 0].map(v => opt(v, v ? v + ' %' : 'ohne', s.vat_default)).join('')}</select></label>
          <label class="chk wall" style="min-height:40px"><input type="checkbox" id="bs_small_business" ${s.small_business ? 'checked' : ''}> Kleinunternehmer (§ 19 UStG, keine USt)</label>
          ${inp('finanzamt', 'Finanzamt', { ph: 'z. B. Finanzamt Musterstadt' })}${inp('fa_tax_no', 'Steuernummer (beim Finanzamt)', { ph: s.tax_no ? 'leer = ' + s.tax_no + ' (wie bei Rechnungen)' : 'leer = wie bei Rechnungen' })}
          <label class="f">Art des Bescheids<select id="bs_bescheid_type">${opt('freistellung', 'Freistellungsbescheid', s.bescheid_type)}${opt('feststellung', 'Feststellungsbescheid (§ 60a AO)', s.bescheid_type)}</select></label>
          <label class="f">Datum des Bescheids<input id="bs_bescheid_date" type="date" value="${esc(s.bescheid_date)}"></label>
          ${inp('veranlagungszeitraum', 'Veranlagungszeitraum', { ph: 'z. B. 2022 bis 2024' })}</div>
        <p class="muted s">Die Spendenbestätigung ist nur gültig, solange der Bescheid nicht älter als 5 Jahre ist (Feststellungsbescheid: 3 Jahre).</p>${save('steuer')}</div>
      <div class="card" data-set="spenden"><h3>Spendenquittungen</h3>
        <div class="bh-grid">${inp('don_prefix', 'Nummernkreis', { ph: 'SQ-' })}${inp('place', 'Ort der Ausstellung', { ph: 'leer = Ort des Vereins' })}
          <label class="f wall">Begünstigte Zwecke<textarea id="bs_zwecke" data-grow rows="1">${esc(s.zwecke)}</textarea></label>
          ${inp('signer', 'Unterschrift (Name)')}${inp('signer_role', 'Funktion')}</div>${save('spenden')}</div>
      <div class="card" data-set="absender"><h3>Briefkopf & Bankkonten</h3>
        <p class="muted s" style="margin-top:0">Anschrift, E-Mail und Telefon stehen im Briefkopf jeder Rechnung und Spendenquittung. Sie gelten für den ganzen Verein – <a href="#einstellungen" id="bsToClub">ändern unter Einstellungen › Verein</a>.</p>
        <dl class="bh-addr">${addr.map(([l, v]) => `<dt>${esc(l)}</dt><dd>${v ? esc(v) : '<span class="muted">–</span>'}</dd>`).join('')}</dl>
        <p class="muted s">Auf der Rechnung steht das Bankkonto der Abteilung, sonst das Standardkonto – im Rechnungsfenster änderbar. <a href="#einstellungen" id="bsToBank">Bankkonten ändern unter Einstellungen › Bankkonten</a>.</p>
        ${m.accounts.length ? `<table class="tbl kompakt">${m.accounts.map(a => `<tr><td class="k-1z"><b>${esc(a.name)}</b>${a.is_default ? ' <span class="pill g">Standard</span>' : ''}</td><td class="nw">${nm(a.iban.replace(/(.{4})/g, '$1 ').trim())}</td><td>${a.departments.length ? esc(a.departments.map(id => (m.departments.find(d => d.id === id) || {}).name || '?').join(', ')) : '<span class="muted s">alle</span>'}</td></tr>`).join('')}</table>` : '<p class="empty">Noch kein Bankkonto angelegt – unter Einstellungen › Bankkonten eintragen.</p>'}</div>
      ${AUS_CARDS()}<div id="bhFunc" data-set="transfer"></div>`;
    if (GK.funcBox) GK.funcBox($('bhFunc'), 'buchhaltung', 'Buchhaltung', () => showSettings(el).catch(fail));
    if (GK.sectionize) GK.sectionize({ root: el, secs: SET_SECS, store: 'cw_setsec_bh' });
    GK.watch(el);
    if (GK.can('ausgaben')) await ausSettings(el);
    const toCore = (e, bank) => { e.preventDefault(); if (bank && GK.openSettings) GK.openSettings('bank'); else GK.go('einstellungen'); };
    $('bsToClub').onclick = e => toCore(e, false);
    $('bsToBank').onclick = e => toCore(e, true);
    el.querySelectorAll('[data-save]').forEach(btn => { btn.onclick = () => GK.busy(btn, async () => {
      const b = {};
      for (const x of btn.closest('.card').querySelectorAll('[id^="bs_"]')) { const k = x.id.slice(3); b[k] = x.type === 'checkbox' ? x.checked : x.value.trim(); }
      try { await api('settings', 'PUT', b); GK.clean(); toast('Gespeichert.'); await loadMeta(); } catch (e) { fail(e); }
    }); });
    // Sprung aus dem Hinweis „Angaben zum Freistellungsbescheid“: zur Karte scrollen
    let go = null; try { go = sessionStorage.getItem('bh_goto'); sessionStorage.removeItem('bh_goto'); } catch (e) { /* ohne Speicher */ }
    if (go) { const c = [...el.querySelectorAll('.card h3')].find(h => h.textContent.trim() === go); if (c) c.scrollIntoView({ block: 'start' }); }
  }

  /* ================= Ausgaben, Kassenbuch, Auswertung (lib/kasse.js) ================= */
  const ax = { meta: null, f: { status: 'aktiv', year: '', type: '' }, cash: null, month: '', year: '' };
  const SPH = { ideell: 'Ideeller Bereich', verm: 'Vermögensverwaltung', zweck: 'Zweckbetrieb', wgb: 'Wirtschaftlicher Geschäftsbetrieb', '': 'Ohne Sphäre' };
  const MON = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
  const monLabel = m => `${GK.T(MON[Number(m.slice(5, 7)) - 1])} ${m.slice(0, 4)}`;
  const addMon = (m, n) => { const d = new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const axMeta = async () => { ax.meta = await api('aus/meta'); return ax.meta; };
  const COINS = [50000, 20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50, 20, 10, 5, 2, 1];
  const coinLabel = c => (c >= 500 ? `${c / 100} €` : `${c} ct`);
  /** Seitenkopf wie bei den übrigen Reitern (ohne Daten der Rechnungen – mit nur „Ausgaben“ oder „Kassenprüfung“) */
  function axRender(key, fn) {
    return async () => {
      const [title, lead] = PAGE[key];
      $('main').innerHTML = `<h2 class="page">${esc(title)}</h2><p class="lead">${esc(lead)}</p><div id="bhBody"></div>`;
      await axMeta();
      await fn($('bhBody'));
    };
  }
  /** Foto verkleinern (längste Seite 2000 px, JPEG) – auch HEIC, soweit der Browser es anzeigen kann; PDF und Unlesbares unverändert */
  async function shrink(file) {
    if (!/^image\//.test(file.type) && !/\.(heic|heif)$/i.test(file.name)) return file;
    try {
      const url = URL.createObjectURL(file), img = new Image();
      await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = url; });
      const k = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
      if (k === 1 && file.type === 'image/jpeg' && file.size < 1.5e6) { URL.revokeObjectURL(url); return file; }
      const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
      return blob && blob.size < file.size ? blob : file;
    } catch (e) { return file; }   // z. B. HEIC in Chrome: Original hochladen
  }
  async function uploadBeleg(file) {
    const body = await shrink(file);
    const r = await fetch(BASE + 'expenses/beleg', { method: 'POST', headers: { 'X-Clubwerk': '1', 'Content-Type': 'application/octet-stream' }, body });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Fehler beim Hochladen');
    return d;
  }
  async function fileDl(url, name) {
    const r = await fetch(url, { headers: { 'X-Clubwerk': '1' } });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || 'Fehler'); }
    const u = URL.createObjectURL(await r.blob()), a = document.createElement('a');
    a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000);
  }

  /* ---------------- Ausgaben ---------------- */
  async function showExpenses(el) {
    const m = ax.meta, f = ax.f;
    if (!f.year) f.year = String(m.gj.year);
    const q = new URLSearchParams({ status: f.status, year: f.year, ...(f.type ? { type: f.type } : {}) });
    const [rows, sug] = await Promise.all([api('expenses?' + q), m.canEdit ? api('expenses-suggest') : { deliveries: [], debits: [] }]);
    const act = rows.filter(r => r.status === 'aktiv');
    const tot = l => l.reduce((s, r) => s + r.gross, 0);
    const yl = (m.gj.years.find(y => String(y.y) === f.year) || {}).label || f.year;
    const nSug = sug.deliveries.length + sug.debits.length;
    el.innerHTML = `${m.canEdit ? '<div class="toolbar"><button class="btn primary" id="axNew" type="button">+ Neue Ausgabe</button></div>' : ''}
      <div class="kpis"><div class="kpi"><div class="l">Ausgaben ${esc(yl)}</div><div class="v">${euro(tot(act))}</div><div class="s muted">${act.length} ${act.length === 1 ? 'Ausgabe' : 'Ausgaben'}</div></div>
        <div class="kpi"><div class="l">Vom Bankkonto</div><div class="v">${euro(tot(act.filter(r => r.paid_from === 'bank')))}</div><div class="s muted">${act.filter(r => r.paid_from === 'bank' && !r.bank).length} ohne Kontoauszug</div></div>
        <div class="kpi"><div class="l">Aus der Kasse</div><div class="v">${euro(tot(act.filter(r => r.paid_from === 'kasse')))}</div><div class="s muted">${act.filter(r => !r.beleg).length} mit Eigenbeleg</div></div></div>
      ${nSug ? `<div class="card" id="axSug"><h3>Zu erfassen <span class="pill a">${nSug}</span></h3><p class="muted s" style="margin-top:0">Lieferungen aus dem Verkauf und Abbuchungen aus dem Kontoauszug, zu denen es noch keine Ausgabe gibt. Mit „Erfassen …“ sind Betrag, Datum und Empfänger schon eingetragen.</p>
        <table class="tbl kompakt bh-tbl ax">${sug.deliveries.map(d => `<tr><td class="k-1z"><b translate="no">${esc(d.supplier)}</b><span class="bh-sub">Lieferung${d.doc_no ? ' ' + esc(d.doc_no) : ''}${d.beleg ? ' · mit Beleg' : ''}</span></td><td class="nw k-weg">${nm(deDate(d.date))}</td><td class="r">${euro(d.cents)}</td><td class="r"><button class="btn small" data-sd="${d.id}">Erfassen …</button></td></tr>`).join('')}
          ${sug.debits.map(d => `<tr><td class="k-1z"><b translate="no">${esc(d.name || 'Abbuchung')}</b><span class="bh-sub">Abbuchung · <span translate="no">${esc(d.purpose || d.account)}</span></span></td><td class="nw k-weg">${nm(deDate(d.date))}</td><td class="r">${euro(-d.cents)}</td><td class="r"><button class="btn small" data-sb="${d.id}">Erfassen …</button></td></tr>`).join('')}</table></div>` : ''}
      <div class="filterbar"><div class="chips" id="axS" role="group" aria-label="Status">${[['aktiv', 'Gebucht'], ['storniert', 'Storniert'], ['alle', 'Alle']].map(([k, l]) => `<button type="button" data-f="${k}" class="${f.status === k ? 'on' : ''}" aria-pressed="${f.status === k}">${l}</button>`).join('')}</div>
        <label class="f bh-yr">${esc(GK.T(m.gj.fiscal > 1 ? 'Geschäftsjahr' : 'Jahr'))}<select id="axY" data-nodirty>${m.gj.years.map(y => opt(y.y, y.label, f.year)).join('')}</select></label>
        <label class="f bh-yr">Art<select id="axT" data-nodirty>${opt('', 'alle', f.type)}${m.types.map(t => opt(t.id, t.name, f.type)).join('')}</select></label></div>
      <div class="card" ${rows.length ? 'style="padding:0 20px"' : ''}>${rows.length ? `<table class="tbl bh-tbl kompakt ax"><tr><th>Empfänger</th><th>Nr.</th><th class="hm">Datum</th><th class="hm">Bezahlt</th><th class="r">Betrag</th><th>Beleg</th><th></th></tr>
        ${rows.map(r => `<tr class="${r.status === 'storniert' ? 'off' : ''}"><td class="k-1z" title="${esc(r.payee)}"><b translate="no">${esc(r.payee)}</b><span class="bh-sub k-weg"><span translate="no">${esc(r.purpose)}</span> · ${esc(r.type)}</span></td>
          <td class="nw k-lbl">${nm(r.no)}</td><td class="hm nw k-weg">${nm(deDate(r.date))}</td><td class="hm k-weg">${esc(r.paid_from === 'kasse' ? r.cash : r.account)}${r.bank ? ' <span class="pill g">Kontoauszug</span>' : ''}</td>
          <td class="r">${euro(r.gross)}</td><td>${r.status === 'storniert' ? pill(['', 'storniert']) : r.beleg ? pill(['g', 'Beleg']) : pill(['a', 'Eigenbeleg'])}</td>
          <td class="r"><span class="acts"><button class="btn ico" data-ax="${r.id}" title="${esc(GK.T('Details'))}" aria-label="${esc(GK.T('Details'))}"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button></span></td></tr>`).join('')}</table>`
        : `<p class="empty">Keine Ausgaben${f.status !== 'alle' ? ' mit diesem Status' : ''} in diesem Zeitraum${m.canEdit ? ' – mit „+ Neue Ausgabe“ oben rechts erfasst du die erste' : ''}.</p>`}</div>`;
    const reload = () => showExpenses(el).catch(fail);
    $('axS').querySelectorAll('button').forEach(b => { b.onclick = () => { f.status = b.dataset.f; reload(); }; });
    $('axY').onchange = () => { f.year = $('axY').value; reload(); };
    $('axT').onchange = () => { f.type = $('axT').value; reload(); };
    if ($('axNew')) $('axNew').onclick = () => expenseDialog({}, reload);
    el.querySelectorAll('[data-sd]').forEach(b => { b.onclick = () => { const d = sug.deliveries.find(x => x.id === +b.dataset.sd); expenseDialog({ delivery: d, date: d.date, gross: d.cents, payee: d.supplier, purpose: `Lieferung${d.doc_no ? ' ' + d.doc_no : ''}`, type: m.types.find(t => /Getränke/.test(t.name) && t.active) }, reload); }; });
    el.querySelectorAll('[data-sb]').forEach(b => { b.onclick = () => { const d = sug.debits.find(x => x.id === +b.dataset.sb); expenseDialog({ debit: d, date: d.date, gross: -d.cents, payee: d.name, purpose: d.purpose, account_id: d.account_id }, reload); }; });
    el.querySelectorAll('[data-ax]').forEach(b => { b.onclick = () => expenseDetail(rows.find(r => r.id === +b.dataset.ax), reload); });
  }

  function expenseDialog(pre, after) {
    const m = ax.meta, cashes = m.cashes.filter(c => c.active);
    let from = pre.debit ? 'bank' : pre.from || 'bank', token = null, eigen = false;
    const lock = Boolean(pre.debit);   // Abbuchung: Betrag und Konto stehen fest
    dialog(`<h2>${pre.delivery ? 'Lieferung als Ausgabe erfassen' : pre.debit ? 'Abbuchung als Ausgabe erfassen' : 'Neue Ausgabe'}</h2>
      <div class="frm">
        <label class="f w1">Bezahlt am<input id="axD" type="date" value="${esc(pre.date || m.today)}" max="${m.today}" required></label>
        <label class="f w1">Betrag (€, brutto)<input id="axC" inputmode="decimal" value="${pre.gross ? centsToInput(pre.gross) : ''}" ${lock ? 'readonly' : ''} required aria-describedby="axErr"></label>
        <label class="f">Empfänger<input id="axP" list="axPL" maxlength="100" value="${esc(pre.payee || '')}" placeholder="z. B. Platzbau Muster GmbH" required autocomplete="off"></label>
        <datalist id="axPL">${m.partners.map(p => `<option value="${esc(p.name)}">`).join('')}</datalist>
        <label class="f">Ausgabeart<select id="axT2" required><option value="">– bitte wählen –</option>${m.types.filter(t => t.active).map(t => opt(t.id, t.name, pre.type ? pre.type.id : '')).join('')}</select></label>
        <label class="f">Wofür<textarea id="axW" data-grow rows="1" maxlength="200" placeholder="z. B. Ziegelmehl für Platz 3" required>${esc(pre.purpose || '')}</textarea></label>
        ${m.vorsteuer ? `<label class="f w1">Umsatzsteuer<select id="axV">${[19, 7, 0].map(v => opt(v, v ? v + ' %' : 'ohne', 19)).join('')}</select></label>` : ''}
      </div>
      <h3 style="margin:16px 0 8px">Bezahlt von</h3>
      ${lock ? `<p class="muted s" style="margin:0 0 4px" translate="no">${esc(pre.debit.account)} · Abbuchung vom ${esc(deDate(pre.debit.date))}</p>` : `<div class="seg" role="tablist" id="axFrom"><button type="button" data-fr="bank">Bankkonto</button><button type="button" data-fr="kasse" ${cashes.length ? '' : 'disabled'}>Kasse</button></div>`}
      <div class="frm" id="axSrc"></div>
      <h3 style="margin:16px 0 8px">Beleg</h3>
      <div id="axBel"></div>
      <p class="err" id="axErr" role="alert" aria-live="polite"></p>
      <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="axOk">Ausgabe speichern</button></div>`, true);
    const src = () => {
      if (lock) { $('axSrc').innerHTML = ''; return; }
      $('axFrom').querySelectorAll('[data-fr]').forEach(b => b.classList.toggle('on', b.dataset.fr === from));
      $('axSrc').innerHTML = from === 'kasse'
        ? `<label class="f">Kasse<select id="axK">${cashes.map(c => opt(c.id, c.name, (cashes.find(x => x.is_default) || cashes[0]).id)).join('')}</select></label>`
        : `<label class="f">Bankkonto<select id="axA">${m.accounts.length ? m.accounts.map(a => opt(a.id, `${a.name} · ${a.iban}`, pre.account_id || (m.accounts.find(x => x.is_default) || m.accounts[0]).id)).join('') : '<option value="">kein Bankkonto angelegt</option>'}</select></label>`;
    };
    const bel = () => {
      const dl = pre.delivery && pre.delivery.beleg;
      $('axBel').innerHTML = token ? `<p style="margin:0" class="s"><span class="pill g">Beleg hochgeladen</span> <span class="muted">${esc(token.label)}</span> <button type="button" class="btn small ghost" id="axRm">Anderen wählen</button></p>`
        : dl ? '<p class="muted s" style="margin:0">Der Beleg der Lieferung wird übernommen und eingefroren.</p>'
          : eigen ? `<label class="f">Warum gibt es keinen Beleg? (Eigenbeleg)<textarea id="axE" rows="2" maxlength="300" placeholder="z. B. Parkschein ohne Quittung, Fahrt zum Verbandstag am …"></textarea></label><p style="margin:6px 0 0"><button type="button" class="btn small ghost" id="axE0">Doch Beleg hinzufügen</button></p>`
            : `<div class="row" style="gap:8px;flex-wrap:wrap"><button type="button" class="btn" id="axCam">Foto aufnehmen</button><button type="button" class="btn" id="axFile">Datei wählen (Foto oder PDF)</button><button type="button" class="btn ghost" id="axE1">Kein Beleg vorhanden …</button></div>
              <p class="muted s" style="margin:6px 0 0">Der Beleg wird beim Speichern eingefroren und lässt sich danach nicht mehr ersetzen.</p>`;
      const pick = async capture => {
        const fl = await window.CWPick.file(capture ? 'image/*' : 'image/jpeg,image/png,image/heic,image/heif,application/pdf,.heic,.pdf', capture ? { capture: 'environment' } : {});
        if (!fl) return;
        $('axErr').textContent = 'Wird hochgeladen …';
        try { const r = await uploadBeleg(fl); token = { id: r.token, label: `${fl.name || 'Foto'} (${Math.max(1, Math.round(r.size / 1024))} KB)` }; $('axErr').textContent = ''; bel(); } catch (e) { GK.formError($('axErr'), e.message); }
      };
      if ($('axCam')) $('axCam').onclick = () => pick(true);
      if ($('axFile')) $('axFile').onclick = () => pick(false);
      if ($('axE1')) $('axE1').onclick = () => { eigen = true; bel(); $('axE').focus(); };
      if ($('axE0')) $('axE0').onclick = () => { eigen = false; bel(); };
      if ($('axRm')) $('axRm').onclick = () => { token = null; bel(); };
    };
    if (!lock) $('axFrom').querySelectorAll('[data-fr]').forEach(b => { b.onclick = () => { from = b.dataset.fr; src(); }; });
    src(); bel();
    $('c').onclick = closeDialog;
    $('axOk').onclick = () => GK.busy($('axOk'), async () => {
      const body = { date: $('axD').value, gross: toCents($('axC').value || '0'), payee: $('axP').value.trim(), type_id: +$('axT2').value || null, purpose: $('axW').value.trim(),
        vat_rate: $('axV') ? +$('axV').value : 0, paid_from: lock ? 'bank' : from, account_id: lock ? pre.debit.account_id : $('axA') ? +$('axA').value || null : null, cash_id: $('axK') ? +$('axK').value : null,
        beleg: token ? token.id : null, eigenbeleg: eigen && $('axE') ? $('axE').value.trim() : '', delivery_id: pre.delivery ? pre.delivery.id : null, bank_entry_id: pre.debit ? pre.debit.id : null,
        partner_id: (m.partners.find(p => p.name === $('axP').value.trim()) || {}).id || null };
      $('axErr').textContent = '';
      try { const r = await api('expenses', 'POST', body); closeDialog(); toast(`Ausgabe ${r.no} gespeichert.`); after(); } catch (e) { GK.formError($('axErr'), e.message); }
    });
  }

  function expenseDetail(r, after) {
    const img = r.beleg && /^image\/(jpeg|png)$/.test(r.beleg_mime), url = `${BASE}expenses/${r.id}/beleg`;
    dialog(`<h2>Ausgabe ${esc(r.no)}</h2>
      <p class="muted" style="margin-top:0"><span translate="no">${esc(r.payee)}</span> · ${eur(r.gross)} · ${nm(deDate(r.date))}</p>
      <dl class="bh-addr"><dt>Wofür</dt><dd translate="no">${esc(r.purpose)}</dd><dt>Ausgabeart</dt><dd>${esc(r.type)}</dd>
        <dt>Bezahlt von</dt><dd>${esc(r.paid_from === 'kasse' ? r.cash : r.account)}${r.bank ? ' – mit Kontoauszug abgeglichen' : ''}</dd>
        ${r.vat ? `<dt>Vorsteuer</dt><dd>${eur(r.vat)} (${r.vat_rate} %)</dd>` : ''}
        <dt>Erfasst</dt><dd>${esc(deDate(String(r.created_at).slice(0, 10)))}${r.created_by ? ` · ${esc(r.created_by)}` : ''}</dd>
        ${r.status === 'storniert' ? `<dt>Storniert</dt><dd>${esc(deDate(String(r.cancelled_at).slice(0, 10)))} – ${esc(r.cancel_reason || '')}</dd>` : ''}
        ${r.eigenbeleg ? `<dt>Eigenbeleg</dt><dd>${esc(r.eigenbeleg)}</dd>` : ''}</dl>
      ${img ? `<div class="bh-beleg"><img src="${url}" alt="Beleg ${esc(r.no)}" loading="lazy" decoding="async"></div>` : ''}
      ${r.status === 'aktiv' && ax.meta.canEdit ? '<div class="dz"><button class="btn ghost danger" id="axX">Ausgabe stornieren …</button></div>' : ''}
      <div class="btns" style="flex-wrap:wrap">${r.beleg ? `<a class="btn" href="${url}" target="_blank" rel="noopener">Beleg öffnen</a>` : ''}<button class="btn ghost" id="c">Schließen</button></div>`, true);
    $('c').onclick = closeDialog;
    if ($('axX')) $('axX').onclick = async () => {
      const why = await askText(`Ausgabe ${r.no} stornieren?\nDie Nummer und der Beleg bleiben erhalten, die Ausgabe zählt nicht mehr${r.paid_from === 'kasse' ? ' und das Geld kommt rechnerisch in die Kasse zurück' : ''}.`, '', { ok: 'Stornieren', label: 'Begründung' });
      if (why == null) return;
      try { await api(`expenses/${r.id}/cancel`, 'POST', { reason: why }); closeDialog(); toast('Storniert.'); after(); } catch (e) { fail(e); }
    };
  }

  /* ---------------- Kassenbuch ---------------- */
  async function showCash(el) {
    const m = ax.meta, cashes = m.cashes;
    if (!ax.cash || !cashes.some(c => c.id === ax.cash)) ax.cash = (cashes.find(c => c.is_default) || cashes[0] || {}).id;
    if (!ax.month) ax.month = m.today.slice(0, 7);
    if (!ax.cash) { el.innerHTML = '<p class="empty">Noch keine Kasse angelegt.</p>'; return; }
    const b = await api(`cash/${ax.cash}/book?month=${ax.month}`);
    const ein = b.rows.filter(r => r.cents > 0).reduce((s, r) => s + r.cents, 0), aus = -b.rows.filter(r => r.cents < 0).reduce((s, r) => s + r.cents, 0);
    const startM = b.cash.start_date.slice(0, 7), nowM = m.today.slice(0, 7);
    const months = []; for (let k = nowM; k >= startM && months.length < 36; k = addMon(k, -1)) months.push(k);
    if (!months.includes(ax.month)) months.push(ax.month);
    const ed = m.canEdit && b.cash.active;
    el.innerHTML = `<div class="toolbar">${ed ? '<button class="btn" id="kbMove" type="button">Geldtransit …</button><button class="btn primary" id="kbCount" type="button">Kassensturz …</button>' : ''}</div>
      <div class="filterbar">${cashes.length > 1 ? `<div class="chips" id="kbC" role="group" aria-label="Kasse">${cashes.filter(c => c.active || c.id === ax.cash).map(c => `<button type="button" data-c="${c.id}" class="${c.id === ax.cash ? 'on' : ''}" aria-pressed="${c.id === ax.cash}" translate="no">${esc(c.name)}</button>`).join('')}</div>` : ''}
        <label class="f bh-yr">Monat<select id="kbM" data-nodirty>${months.sort().reverse().map(k => opt(k, monLabel(k), ax.month)).join('')}</select></label></div>
      ${b.closed ? `<div class="banner g"><span>${esc(GK.T('Festgeschrieben am {0} – dieser Monat ist unveränderlich. Korrekturen erscheinen als Buchung in einem offenen Monat.', [deDate(String(b.closed.at).slice(0, 10))]))}</span></div>` : b.before ? '' : b.canClose && ed ? `<div class="banner a"><span>${esc(monLabel(ax.month))} ist abgelaufen und noch nicht festgeschrieben.</span><button class="btn small" id="kbClose" type="button">Monat festschreiben …</button></div>` : ''}
      <div class="kpis"><div class="kpi"><div class="l">Anfangsbestand</div><div class="v">${euro(b.opening)}</div><div class="s muted">${esc(deDate(`${ax.month}-01`))}</div></div>
        <div class="kpi"><div class="l">Einnahmen / Ausgaben</div><div class="v"><span class="num">${euro(ein)}</span></div><div class="s muted">${esc(GK.T('Ausgaben {0}', [euro(aus)]))}</div></div>
        <div class="kpi"><div class="l">${b.closed ? 'Endbestand' : ax.month === nowM ? 'Bestand laut Kassenbuch' : 'Endbestand'}</div><div class="v">${euro(b.closing)}</div><div class="s muted">${b.counts.length ? esc(GK.T('Zuletzt gezählt am {0}', [deDate(b.counts[b.counts.length - 1].date)])) : esc(GK.T('in diesem Monat nicht gezählt'))}</div></div></div>
      <div class="card" ${b.rows.length ? 'style="padding:0 20px"' : ''}>${b.before ? `<p class="empty">${esc(GK.T('Die Kasse beginnt am {0}.', [deDate(b.cash.start_date)]))}</p>` : b.rows.length ? `<table class="tbl bh-tbl kompakt ax"><tr><th>Text</th><th>Datum</th><th class="hm">Beleg</th><th class="r">Einnahme</th><th class="r">Ausgabe</th><th class="r">Bestand</th></tr>
        ${b.rows.map(r => `<tr class="${r.src === 'storno' ? 'off' : ''}"><td class="k-1z"><b>${cbText(r)}</b>${r.sub ? `<span class="bh-sub k-weg"${r.src === 'move' || r.src === 'storno' ? ' translate="no"' : ''}>${esc(r.sub)}</span>` : ''}</td><td class="nw">${nm(deDate(r.date))}</td>
          <td class="nw hm k-weg">${r.doc ? nm(r.doc) : ''}</td><td class="r k-lbl">${r.cents > 0 ? euro(r.cents) : ''}</td><td class="r k-lbl">${r.cents < 0 ? euro(-r.cents) : ''}</td><td class="r k-lbl"><b class="num">${euro(r.balance)}</b>
          ${ed && r.src === 'move' && r.kind !== 'differenz' && !b.closed ? `<button class="btn small ghost" data-mx="${r.id}" title="Stornieren" aria-label="Stornieren">${X}</button>` : ''}</td></tr>`).join('')}</table>`
        : `<p class="empty">${esc(GK.T('Keine Buchungen in diesem Monat.'))}${ed ? ' ' + esc(GK.T('Barausgaben erfasst du unter „Ausgaben“, Geld von oder zur Bank mit „Geldtransit …“.')) : ''}</p>`}</div>
      <div class="row" style="justify-content:flex-end;gap:8px;margin:0 0 16px"><span class="muted s" style="margin-right:auto;align-self:center">${esc(GK.T('Kassenbuch des Monats'))}</span><button class="btn" id="kbPdf" type="button">PDF</button><button class="btn" id="kbXls" type="button">Excel</button></div>
      ${b.counts.length ? `<div class="card"><h3>Kassenstürze im ${esc(monLabel(ax.month))}</h3><table class="tbl kompakt">${b.counts.map(c => `<tr><td class="k-1z"><b>${esc(deDate(c.date))}</b><span class="bh-sub k-weg">${esc(c.created_by || '')}${c.reason ? ` · <span translate="no">${esc(c.reason)}</span>` : ''}</span></td><td class="r k-lbl">gezählt ${euro(c.counted_cents)}</td><td class="r k-lbl">Soll ${euro(c.soll_cents)}</td><td class="r">${c.diff_cents ? pill(['a', `${GK.T('Differenz')} ${euro(c.diff_cents)}`]) : pill(['g', 'stimmt'])}</td></tr>`).join('')}</table></div>` : ''}`;
    const reload = () => showCash(el).catch(fail);
    if ($('kbC')) $('kbC').querySelectorAll('[data-c]').forEach(x => { x.onclick = () => { ax.cash = +x.dataset.c; reload(); }; });
    $('kbM').onchange = () => { ax.month = $('kbM').value; reload(); };
    const file = ext => `Kassenbuch_${b.cash.name.replace(/[^\wäöüÄÖÜß-]+/g, '_')}_${ax.month}.${ext}`;
    $('kbPdf').onclick = () => GK.busy($('kbPdf'), () => fileDl(`${BASE}cash/${ax.cash}/book.pdf?month=${ax.month}`, file('pdf')).catch(fail));
    $('kbXls').onclick = () => GK.busy($('kbXls'), () => fileDl(`${BASE}cash/${ax.cash}/book.xlsx?month=${ax.month}`, file('xlsx')).catch(fail));
    if ($('kbCount')) $('kbCount').onclick = () => countDialog(b.cash, reload);
    if ($('kbMove')) $('kbMove').onclick = () => moveDialog(b.cash, reload);
    if ($('kbClose')) $('kbClose').onclick = async () => {
      if (!await ask(`${monLabel(ax.month)} der ${b.cash.name} festschreiben?\n\nEndbestand ${euro(b.closing)}${b.counts.length ? '' : '\nIn diesem Monat wurde die Kasse nicht gezählt – am besten erst einen Kassensturz machen.'}\n\nDanach lässt sich in diesem Monat nichts mehr buchen; Korrekturen erscheinen im nächsten offenen Monat.`, { ok: 'Festschreiben', danger: false })) return;
      try { await api(`cash/${ax.cash}/close`, 'POST', { month: ax.month }); toast('Festgeschrieben.'); await axMeta(); reload(); } catch (e) { fail(e); }
    };
    el.querySelectorAll('[data-mx]').forEach(x => { x.onclick = async () => {
      const why = await askText('Diese Kassenbuchung stornieren?\nSie bleibt sichtbar, eine Gegenbuchung von heute hebt sie auf.', '', { ok: 'Stornieren', label: 'Begründung' });
      if (why == null) return;
      try { await api(`cash/moves/${x.dataset.mx}/cancel`, 'POST', { reason: why }); toast('Storniert.'); reload(); } catch (e) { fail(e); }
    }; });
  }

  // Kassenbuch-Zeile: Empfänger und Zweck einer Ausgabe sind Vereinstexte (nicht übersetzen), feste Texte schon
  function cbText(r) {
    const aus = r.src === 'aus' || (r.src === 'storno' && !String(r.doc).startsWith('K-'));
    if (!aus) return esc(r.text);
    const m = /^Storno: (.*)$/.exec(r.text);
    return m ? `${esc(GK.T('Storno'))}: <span translate="no">${esc(m[1])}</span>` : `<span translate="no">${esc(r.text)}</span>`;
  }

  function countDialog(cash, after) {
    dialog(`<h2>Kassensturz – <span translate="no">${esc(cash.name)}</span></h2>
      <p class="muted s" style="margin-top:0">Geld zählen und je Schein und Münze die Anzahl eintragen. Weicht das Ergebnis vom Kassenbuch ab, bucht Clubwerk die Differenz mit deiner Begründung.</p>
      <div class="frm bh-coins"><label class="f w1">Gezählt am<input id="ksD" type="date" value="${ax.meta.today}" max="${ax.meta.today}"></label></div>
      <div class="frm bh-coins">${COINS.map(c => `<label class="f w1">${coinLabel(c)}<input data-coin="${c}" inputmode="numeric" placeholder="0" autocomplete="off"></label>`).join('')}</div>
      <div class="bh-sum" aria-live="polite"><span>Gezählt</span><span id="ksSum" class="num">${euro(0)}</span><span>Laut Kassenbuch</span><span id="ksSoll" class="num">–</span><span class="tot">Differenz</span><span id="ksDiff" class="num tot">–</span></div>
      <label class="f" id="ksRL">Begründung der Differenz<input id="ksR" maxlength="200" placeholder="z. B. Wechselgeld falsch"></label>
      <p class="err" id="ksErr" role="alert" aria-live="polite"></p>
      <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="ksOk">Kassensturz speichern</button></div>`, true);
    let soll = null;
    const counted = () => [...document.querySelectorAll('[data-coin]')].reduce((s, i) => s + (parseInt(i.value, 10) || 0) * Number(i.dataset.coin), 0);
    const paint = () => { const c = counted(); $('ksSum').textContent = euro(c); $('ksSoll').textContent = soll == null ? '–' : euro(soll); const d = soll == null ? null : c - soll; $('ksDiff').textContent = d == null ? '–' : euro(d); $('ksRL').style.display = d ? '' : 'none'; };
    const loadSoll = async () => { try { const r = await api(`cash/${cash.id}/soll?date=${$('ksD').value}`); soll = r.soll; GK.formError($('ksErr'), r.closed ? GK.T('Dieser Tag liegt in einem festgeschriebenen Monat.') : ''); } catch (e) { soll = null; } paint(); };
    document.querySelectorAll('[data-coin]').forEach(i => { i.oninput = paint; });
    $('ksD').onchange = loadSoll; loadSoll();
    $('c').onclick = closeDialog;
    $('ksOk').onclick = () => GK.busy($('ksOk'), async () => {
      const coins = {}; document.querySelectorAll('[data-coin]').forEach(i => { const n = parseInt(i.value, 10); if (n > 0) coins[i.dataset.coin] = n; });
      try { const r = await api(`cash/${cash.id}/count`, 'POST', { date: $('ksD').value, coins, reason: $('ksR').value.trim() }); closeDialog(); toast(r.diff ? `Gespeichert – Differenz ${euro(r.diff)} gebucht.` : 'Gespeichert – die Kasse stimmt.'); after(); } catch (e) { GK.formError($('ksErr'), e.message); }
    });
  }

  function moveDialog(cash, after) {
    const m = ax.meta, others = m.cashes.filter(c => c.active && c.id !== cash.id);
    let kind = 'in';
    dialog(`<h2>Geldtransit – <span translate="no">${esc(cash.name)}</span></h2>
      <div class="seg" role="tablist" id="mvK"><button type="button" data-k="in">Von der Bank in die Kasse</button><button type="button" data-k="out">Aus der Kasse zur Bank</button>${others.length ? '<button type="button" data-k="kasse">An andere Kasse</button>' : ''}</div>
      <div class="frm"><label class="f w1">Datum<input id="mvD" type="date" value="${m.today}" max="${m.today}"></label><label class="f w1">Betrag (€)<input id="mvC" inputmode="decimal" required></label>
        <span id="mvTo" class="f-slot"></span>
        <label class="f wall">Notiz (optional)<textarea id="mvN" data-grow rows="1" maxlength="120" placeholder="z. B. Wechselgeld für das Sommerfest"></textarea></label></div>
      <p class="err" id="mvErr" role="alert" aria-live="polite"></p>
      <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="mvOk">Buchen</button></div>`, true);
    const paint = () => {
      $('mvK').querySelectorAll('[data-k]').forEach(b => b.classList.toggle('on', b.dataset.k === kind));
      $('mvTo').outerHTML = kind === 'kasse' ? `<label class="f" id="mvTo">An Kasse<select id="mvO">${others.map(c => opt(c.id, c.name)).join('')}</select></label>`
        : `<label class="f" id="mvTo">Bankkonto<select id="mvA">${m.accounts.length ? m.accounts.map(a => opt(a.id, `${a.name} · ${a.iban}`, (m.accounts.find(x => x.is_default) || m.accounts[0]).id)).join('') : '<option value="">kein Bankkonto angelegt</option>'}</select></label>`;
    };
    $('mvK').querySelectorAll('[data-k]').forEach(b => { b.onclick = () => { kind = b.dataset.k; paint(); }; });
    paint();
    $('c').onclick = closeDialog;
    $('mvOk').onclick = () => GK.busy($('mvOk'), async () => {
      const body = { date: $('mvD').value, cents: toCents($('mvC').value || '0'), text: $('mvN').value.trim(), ...(kind === 'kasse' ? { kind: 'umbuchung', other_cash_id: +$('mvO').value } : { kind: 'transit', direction: kind, account_id: +$('mvA').value || null }) };
      try { await api(`cash/${cash.id}/move`, 'POST', body); closeDialog(); toast('Gebucht.'); after(); } catch (e) { GK.formError($('mvErr'), e.message); }
    });
  }

  /* ---------------- Auswertung (EÜR) ---------------- */
  async function showEuer(el) {
    const m = ax.meta;
    if (!ax.year) ax.year = String(m.gj.year);
    const e = await api(`euer?year=${ax.year}`);
    const keys = ['ideell', 'verm', 'zweck', 'wgb', ''].filter(k => e.spheres[k].ein.length || e.spheres[k].aus.length);
    el.innerHTML = `<div class="toolbar"><button class="btn" id="euXls" type="button">Excel</button></div>
      <div class="filterbar"><label class="f bh-yr">${esc(GK.T(m.gj.fiscal > 1 ? 'Geschäftsjahr' : 'Jahr'))}<select id="euY" data-nodirty>${m.gj.years.map(y => opt(y.y, y.label, ax.year)).join('')}</select></label></div>
      ${e.warn.map(w => `<div class="banner a"><span>${esc(GK.T('Mehr als {0} € Einnahmen im Bereich „{1}“ – bitte mit dem Steuerberater klären, ob Steuern anfallen (Grenze gilt für das ganze Jahr, einschließlich Umsatzsteuer).', [(w.limit / 100).toLocaleString('de-DE'), GK.T(SPH[w.sphere])]))}</span></div>`).join('')}
      <div class="kpis"><div class="kpi"><div class="l">Einnahmen</div><div class="v">${euro(e.total.ein)}</div><div class="s muted">${esc(e.label)}</div></div>
        <div class="kpi"><div class="l">Ausgaben</div><div class="v">${euro(e.total.aus)}</div><div class="s muted">${e.vorsteuer != null ? esc(GK.T('davon Vorsteuer {0}', [euro(e.vorsteuer)])) : esc(GK.T('brutto'))}</div></div>
        <div class="kpi"><div class="l">Überschuss</div><div class="v ${e.total.ein - e.total.aus < 0 ? 'neg' : ''}">${euro(e.total.ein - e.total.aus)}</div><div class="s muted">${esc(GK.T('Einnahmen − Ausgaben'))}</div></div></div>
      <p class="muted s">Gezählt wird, was durch Clubwerk läuft – nach Zahlungstag, je Sphäre aus Einstellungen › Buchführung. Bankumsätze außerhalb von Clubwerk (z. B. Zinsen) fehlen hier.</p>
      ${keys.length ? keys.map(k => { const x = e.spheres[k]; return `<div class="card"><h3>${esc(GK.T(SPH[k]))}</h3><table class="bh-euer">
          ${x.ein.length ? `<tr><th colspan="2">Einnahmen</th></tr>${x.ein.map(i => `<tr><td>${esc(i.label)}</td><td class="r">${euro(i.cents)}</td></tr>`).join('')}` : ''}
          ${x.aus.length ? `<tr><th colspan="2">Ausgaben</th></tr>${x.aus.map(i => `<tr><td>${esc(i.label)}</td><td class="r">${euro(-i.cents)}</td></tr>`).join('')}` : ''}
          <tr class="tot"><td><b>Überschuss</b></td><td class="r"><b class="num ${x.saldo < 0 ? 'neg' : ''}">${euro(x.saldo)}</b></td></tr></table></div>`; }).join('')
        : `<div class="card"><p class="empty">${esc(GK.T('Keine Einnahmen und Ausgaben in diesem Zeitraum.'))}</p></div>`}`;
    $('euY').onchange = () => { ax.year = $('euY').value; showEuer(el).catch(fail); };
    $('euXls').onclick = () => GK.busy($('euXls'), () => fileDl(`${BASE}euer.xlsx?year=${ax.year}`, `EUER_${e.label.replace('/', '-')}.xlsx`).catch(fail));
  }

  /* ---------------- Einstellungen: Ausgaben & Kasse ---------------- */
  async function ausSettings(el) {
    const m = await axMeta(), cash = await api('cash');
    const box = id => el.querySelector(`#${id}`);
    box('bsAus').innerHTML = `<h3>Ausgaben</h3>
      <div class="frm"><label class="f w1">Nummernkreis<input id="bsaP" value="${esc(m.prefix)}" maxlength="8" placeholder="A-"></label>
        <label class="chk w3" style="align-self:end;min-height:40px"><input type="checkbox" id="bsaV" ${m.vorsteuer ? 'checked' : ''}> Verein ist vorsteuerabzugsberechtigt (Steuersatz je Ausgabe, Vorsteuer im DATEV-Export)</label></div>
      <p class="muted s">Nummern laufen je Jahr: ${esc(m.prefix)}${new Date().getFullYear()}-0001, -0002 … Ohne Vorsteuerabzug werden Ausgaben brutto erfasst – im Zweifel die Steuerberatung fragen.</p>
      <div class="btns"><button class="btn primary" id="bsaSave" type="button">Speichern</button></div>`;
    box('bsTypes').innerHTML = `<h3>Ausgabearten</h3>
      <p class="muted s" style="margin-top:0">Konto und Sphäre je Ausgabeart stellst du unter Einstellungen › Buchführung ein (wie bei den Erlösarten).</p>
      <table class="tbl kompakt">${m.types.map(t => `<tr class="${t.active ? '' : 'off'}"><td class="k-1z"><b>${esc(t.name)}</b><span class="bh-sub">${esc(GK.T(SPH[t.sphere] || 'Ohne Sphäre'))}</span></td>
        <td class="r nw"><button class="btn small" data-tr="${t.id}">Umbenennen</button> <button class="btn small" data-ta="${t.id}">${t.active ? 'Stilllegen' : 'Wieder aktiv'}</button></td></tr>`).join('')}</table>
      <div class="frm" style="margin-top:12px"><label class="f">Neue Ausgabeart<input id="bstN" maxlength="60" placeholder="z. B. Jugendfahrten"></label>
        <label class="f w1">Sphäre<select id="bstS">${['ideell', 'verm', 'zweck', 'wgb'].map(k => opt(k, GK.T(SPH[k]), 'ideell')).join('')}</select></label><span class="w1 frm-acts"><button class="btn" id="bstAdd" type="button">+ Hinzufügen</button></span></div>`;
    box('bsCash').innerHTML = `<h3>Kassen</h3>
      <p class="muted s" style="margin-top:0">Jede Bargeldkasse mit Anfangsbestand. Bareinnahmen aus Verkauf, Veranstaltungen und Rechnungen laufen in die Hauptkasse, wenn unten nichts anderes eingestellt ist.</p>
      <table class="tbl kompakt">${cash.map(c => `<tr class="${c.active ? '' : 'off'}"><td class="k-1z"><b translate="no">${esc(c.name)}</b>${c.is_default ? ' <span class="pill g">Hauptkasse</span>' : ''}<span class="bh-sub k-weg">${esc(GK.T('seit {0} mit {1}', [deDate(c.start_date), euro(c.start_cents)]))}${c.closed_until ? ' · ' + esc(GK.T('festgeschrieben bis {0}', [deDate(c.closed_until)])) : ''}</span></td>
        <td class="r k-lbl">${euro(c.balance)}</td><td class="r"><button class="btn small" data-ce="${c.id}">Ändern …</button></td></tr>`).join('')}</table>
      <div class="btns"><button class="btn" id="bscAdd" type="button">+ Kasse</button></div>`;
    const act = cash.filter(c => c.active);
    if (act.length > 1) {
      const map = await api('cash-map');
      box('bsMap').innerHTML = `<h3>Bareinnahmen je Kasse</h3><p class="muted s" style="margin-top:0">In welche Kasse fließt bares Geld je Erlösart? Ohne Auswahl in die Hauptkasse.</p>
        <table class="tbl kompakt">${map.map((k, i) => `<tr><td class="k-1z"><b id="bsCm${i}">${esc(k.label)}</b><span class="bh-sub">${esc(k.module || '')}</span></td><td class="r"><select data-cm="${esc(k.key)}" aria-labelledby="bsCm${i}" style="min-width:180px">${opt('', GK.T('Hauptkasse'), k.cash_id || '')}${act.map(c => opt(c.id, c.name, k.cash_id || '').replace('<option ', '<option translate="no" ')).join('')}</select></td></tr>`).join('')}</table>
        <div class="btns"><button class="btn primary" id="bsmSave" type="button">Speichern</button></div>`;
      $('bsmSave').onclick = () => GK.busy($('bsmSave'), async () => { const mm = {}; el.querySelectorAll('[data-cm]').forEach(s => { if (s.value) mm[s.dataset.cm] = +s.value; }); try { await api('cash-map', 'PUT', { map: mm }); GK.clean(); toast('Gespeichert.'); } catch (e) { fail(e); } });
    } else box('bsMap').remove();
    const again = () => ausSettings(el).catch(fail);
    $('bsaSave').onclick = () => GK.busy($('bsaSave'), async () => { try { await api('aus/settings', 'PUT', { aus_prefix: $('bsaP').value.trim(), vorsteuer: $('bsaV').checked }); GK.clean(); toast('Gespeichert.'); again(); } catch (e) { fail(e); } });
    $('bstAdd').onclick = () => GK.busy($('bstAdd'), async () => { try { await api('types', 'POST', { name: $('bstN').value.trim(), sphere: $('bstS').value }); GK.clean(); toast('Angelegt.'); again(); } catch (e) { fail(e); } });
    el.querySelectorAll('[data-tr]').forEach(b => { b.onclick = async () => { const t = m.types.find(x => x.id === +b.dataset.tr); const n = await askText('Ausgabeart umbenennen', t.name, { ok: 'Umbenennen', label: 'Name' }); if (n == null) return; try { await api(`types/${t.id}`, 'PUT', { name: n }); toast('Umbenannt.'); again(); } catch (e) { fail(e); } }; });
    el.querySelectorAll('[data-ta]').forEach(b => { b.onclick = async () => { const t = m.types.find(x => x.id === +b.dataset.ta); try { await api(`types/${t.id}`, 'PUT', { active: !t.active }); toast('Gespeichert.'); again(); } catch (e) { fail(e); } }; });
    const cashDlg = c => {
      dialog(`<h2>${c ? 'Kasse ändern' : 'Neue Kasse'}</h2>
        <div class="frm"><label class="f">Name<input id="cdN" maxlength="40" value="${esc(c ? c.name : '')}" placeholder="z. B. Turnierkasse"></label>
          <label class="f w1">Beginnt am<input id="cdD" type="date" value="${esc(c ? c.start_date : m.today)}"></label><label class="f w1">Anfangsbestand (€)<input id="cdC" inputmode="decimal" value="${centsToInput(c ? c.start_cents : 0)}"></label>
          ${c ? `<label class="chk wall"><input type="checkbox" id="cdH" ${c.is_default ? 'checked disabled' : ''}> Hauptkasse (Bareinnahmen ohne eigene Zuordnung)</label><label class="chk wall"><input type="checkbox" id="cdA" ${c.active ? 'checked' : ''} ${c.is_default ? 'disabled' : ''}> In Betrieb</label>` : ''}</div>
        <p class="muted s">Den Anfangsbestand kannst du ändern, solange in der Kasse noch nichts gebucht ist.</p>
        <p class="err" id="cdErr" role="alert" aria-live="polite"></p>
        <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="cdOk">Speichern</button></div>`);
      $('c').onclick = closeDialog;
      $('cdOk').onclick = () => GK.busy($('cdOk'), async () => {
        const body = { name: $('cdN').value.trim(), start_date: $('cdD').value, start_cents: toCents($('cdC').value || '0') };
        if (c) { body.is_default = $('cdH').checked && !c.is_default ? true : undefined; body.active = $('cdA').checked; }
        try { await api(c ? `cash/${c.id}` : 'cash', c ? 'PUT' : 'POST', body); closeDialog(); toast('Gespeichert.'); again(); } catch (e) { GK.formError($('cdErr'), e.message); }
      });
    };
    $('bscAdd').onclick = () => cashDlg(null);
    el.querySelectorAll('[data-ce]').forEach(b => { b.onclick = () => cashDlg(cash.find(c => c.id === +b.dataset.ce)); });
  }

  const G = { key: 'buchhaltung', label: 'Buchhaltung', icon: 'buchhaltung', order: 8 };   // Menüposition (siehe Kern: feste Modulreihenfolge)
  // Reiter in fester Folge: Rechnungen · Spendenquittungen · Firmen & Sponsoren · Einstellungen (die Schlüssel der Seiten bleiben gleich)
  GK.registerPage({ key: 'bh-rechnungen', title: 'Rechnungen', perm: 'buchhaltung', render: pageRender('bh-rechnungen', showInvoices), group: G });
  GK.registerPage({ key: 'bh-spenden', title: 'Spendenquittungen', perm: 'buchhaltung', render: pageRender('bh-spenden', showDonations), group: G });
  GK.registerPage({ key: 'bh-firmen', title: 'Firmen & Sponsoren', perm: 'buchhaltung', render: pageRender('bh-firmen', showPartners), group: G });
  const AXP = ['ausgaben', 'kassenpruefung'];   // Kassenprüfer sehen Ausgaben, Kassenbuch und Auswertung (nur lesen)
  GK.registerPage({ key: 'bh-ausgaben', title: 'Ausgaben', perm: AXP, render: axRender('bh-ausgaben', showExpenses), group: G });
  GK.registerPage({ key: 'bh-kasse', title: 'Kassenbuch', perm: AXP, render: axRender('bh-kasse', showCash), group: G });
  GK.registerPage({ key: 'bh-euer', title: 'EÜR', perm: AXP, render: axRender('bh-euer', showEuer), group: G });
  // Kontoauszug (Kern): hier nur ohne Mitgliederverwaltung – sonst unter „Beiträge & Zahlungen“
  if (GK.kontoauszugRegister && !(GK.modules && GK.modules().includes('mitglieder'))) GK.kontoauszugRegister(G);
  GK.registerPage({ key: 'bh-einstellungen', title: 'Einstellungen', perm: ['buchhaltung', 'ausgaben'], render: pageRender('bh-einstellungen', showSettings), group: G });
  // Suche (Strg/⌘ K), Datensätze: Rechnung in der Liste „Alle“ hervorheben, Firma in ihrer Liste
  if (GK.registerHit) {
    GK.registerHit('rechnung', { before: () => { st.inv.status = 'alle'; st.inv.year = ''; }, find: id => $('main').querySelector(`[data-inv="${Number(id)}"]`)?.closest('tr') });
    GK.registerHit('firma', { find: id => $('main').querySelector(`#bpT [data-ed="${Number(id)}"]`)?.closest('tr') });
  }
  // Suche (Strg/⌘ K): Reiter, Einstellungskarten und Aktionen der Buchhaltung
  if (GK.registerSearch) GK.registerSearch([
    { label: 'Rechnung schreiben', page: 'bh-rechnungen', btn: '+ Neue Rechnung', kind: 'aktion', in: 'Rechnungen', words: 'Rechnung Sponsor Firma', boost: 1 },
    { label: 'Jahresrechnungen', page: 'bh-rechnungen', btn: 'Jahresrechnungen', kind: 'aktion', in: 'Rechnungen', words: 'Sponsoren jährlich Bandenwerbung' },
    { label: 'Offene und überfällige Rechnungen', page: 'bh-rechnungen', seg: 'Überfällig', kind: 'aktion', in: 'Rechnungen', words: 'Mahnung Erinnerung Zahlung offen bezahlt' },
    { label: 'Firma oder Sponsor anlegen', page: 'bh-firmen', btn: '+ Firma', kind: 'aktion', in: 'Firmen & Sponsoren', words: 'Sponsor Partner Firma', boost: 1 },
    { label: 'Spendenquittung ausstellen', page: 'bh-spenden', btn: '+ Neue Spendenquittung', kind: 'aktion', in: 'Spendenquittungen', words: 'Spende Zuwendungsbestätigung Quittung', boost: 1 },
    { label: 'Rechnungen (Nummernkreis, Zahlungsziel, Einleitung, Fußzeile)', page: 'bh-einstellungen', card: 'Rechnungen', perm: 'buchhaltung', in: 'Einstellungen', words: 'Nummernkreis Zahlungsziel Einleitung Fußzeile Rechnungsnummer' },
    { label: 'Steuer & Finanzamt (Steuernummer, Umsatzsteuer, Freistellungsbescheid)', page: 'bh-einstellungen', card: 'Steuer & Finanzamt', perm: 'buchhaltung', in: 'Einstellungen', words: 'Steuernummer USt Umsatzsteuer Kleinunternehmer Finanzamt Freistellungsbescheid Feststellungsbescheid Veranlagungszeitraum' },
    { label: 'Spendenquittungen (Zwecke, Unterschrift, Ort, Nummernkreis)', page: 'bh-einstellungen', card: 'Spendenquittungen', perm: 'buchhaltung', in: 'Einstellungen', words: 'Zwecke Unterschrift Funktion Ort Nummernkreis Zuwendungsbestätigung' },
    { label: 'Briefkopf und Bankkonten auf Rechnungen', page: 'bh-einstellungen', card: 'Briefkopf', perm: 'buchhaltung', in: 'Einstellungen', words: 'Anschrift Absender Telefon Konto IBAN' },
    { label: 'Einstellungen der Buchhaltung übertragen', page: 'bh-einstellungen', card: 'Einstellungen übertragen', kind: 'aktion', in: 'Einstellungen', words: 'Export Import Datei', perm: 'buchhaltung' },
    { label: 'Ausgabe erfassen', page: 'bh-ausgaben', btn: '+ Neue Ausgabe', kind: 'aktion', in: 'Ausgaben', words: 'Beleg Quittung Rechnung bezahlt Foto Kassenbon Auslage', perm: 'ausgaben', boost: 1 },
    { label: 'Kassensturz (Kasse zählen)', page: 'bh-kasse', btn: 'Kassensturz', kind: 'aktion', in: 'Kassenbuch', words: 'zählen Bargeld Kasse Bestand Differenz Zählprotokoll', perm: 'ausgaben', boost: 1 },
    { label: 'Geldtransit zwischen Kasse und Bank', page: 'bh-kasse', btn: 'Geldtransit', kind: 'aktion', in: 'Kassenbuch', words: 'einzahlen abheben Wechselgeld Bank Kasse Umbuchung', perm: 'ausgaben' },
    { label: 'Einnahmen-Überschuss-Rechnung (EÜR)', page: 'bh-euer', kind: 'aktion', in: 'EÜR', words: 'Auswertung Jahresabschluss Sphäre Überschuss Kassenprüfung Freigrenze', perm: ['ausgaben', 'kassenpruefung'] },
    { label: 'Ausgaben: Nummernkreis und Vorsteuer', page: 'bh-einstellungen', card: 'Ausgaben', in: 'Einstellungen', words: 'Vorsteuer Nummernkreis brutto netto', perm: 'ausgaben' },
    { label: 'Ausgabearten', page: 'bh-einstellungen', card: 'Ausgabearten', in: 'Einstellungen', words: 'Kategorie Ausgabe Art Sphäre', perm: 'ausgaben' },
    { label: 'Kassen (Anfangsbestand, Hauptkasse)', page: 'bh-einstellungen', card: 'Kassen', in: 'Einstellungen', words: 'Kasse Thekenkasse Turnierkasse Anfangsbestand Bargeld', perm: 'ausgaben' },
  ]);
  // Zahl am Reiter „Rechnungen“: Server-Hook adminBadges (server.js)
})();

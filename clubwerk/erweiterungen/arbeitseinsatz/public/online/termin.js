'use strict';
/* Antwort auf eine Einladung ohne App: persönlicher Link aus der E-Mail /p/arbeitseinsatz/#t=<token>[&a=ja|nein].
   Zeigt nur diesen Termin und die eigene Antwort (Mitbringliste ohne Namen). Gespeichert wird erst mit dem Knopf – ein Programm,
   das Links in E-Mails vorab öffnet, sagt so nichts zu oder ab. Bausteine aus kit.css wie die Mitglieder-App. */
(() => {
  const st = document.createElement('style');
  st.textContent = `
    .tm-when { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 12px; align-items: center; }
    .tm-when strong { display: block; font-size: 15px; line-height: 1.3; } .tm-when small { display: block; color: var(--muted); font-size: 12.5px; margin-top: 3px; line-height: 1.35; overflow-wrap: anywhere; }
    .tm-card h3 { align-items: center; } .tm-card .vh-lead { margin: 10px 0 0; }
    .tm-br { margin-top: 12px; } .tm-br h4 { margin: 0 0 6px; font-size: 13px; font-weight: 700; color: var(--muted); }
    .tm-br .vh-tx strong, .tm-br .vh-tx small { overflow: visible; overflow-wrap: anywhere; -webkit-hyphens: auto; hyphens: auto; } .tm-br .vh-chip { flex: none; }
    .tm-ans { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin: 0 0 14px; }
    .tm-form label { display: block; font-size: 13px; font-weight: 700; color: var(--muted); margin: 0 0 4px; }
    .tm-form .vh-input, .tm-form .vh-select { font-size: 16px; min-height: 48px; }
    .tm-grow { padding: 12px 14px; line-height: 1.4; resize: none; overflow: hidden; font: inherit; font-size: 16px; display: block; }   /* „Was genau?“ wächst mit, statt langen Text abzuschneiden */`;
  document.head.appendChild(st);
  const el = document.getElementById('sec');
  const hash = location.hash;
  const tok = (hash.match(/[#&]t=([A-Za-z0-9_-]{30,40})/) || [])[1] || '';
  let pick = (hash.match(/[&]a=(ja|nein)\b/) || [])[1] || null;
  const esc = CW.esc, T = (s, a = []) => (window.T ? window.T(s, a) : String(s).replace(/\{(\d)\}/g, (m, i) => a[i]));
  const WD = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'], WS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  const deD = d => (d ? new Date(d + 'T12:00:00').toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
  const toast = (t, err) => { const x = document.getElementById('toast'); x.textContent = t; x.className = 'vh-toast show' + (err ? ' err' : ''); clearTimeout(toast.t); toast.t = setTimeout(() => { x.className = 'vh-toast'; }, 2600); };
  const logo = document.getElementById('logo');
  logo.onload = () => document.getElementById('logoBox').classList.remove('hidden');
  logo.src = '../../logo';
  const api = async (method, body) => {
    let r; try { r = await fetch('../../api/p/arbeitseinsatz/t/' + tok, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' }); }
    catch (e) { throw new Error('Keine Verbindung – bitte gleich noch einmal versuchen.'); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Das hat nicht geklappt.');
    return d;
  };
  let d = null;
  function draw() {
    document.getElementById('club').textContent = d.club; document.title = `${d.title} – ${d.club}`;
    const chip = d.answer === 'ja' ? `<span class="vh-chip g">${d.persons > 1 ? esc(T('du kommst ({0} Personen)', [d.persons])) : 'du kommst'}</span>` : d.answer === 'nein' ? '<span class="vh-chip">du kommst nicht</span>' : d.can ? '<span class="vh-chip a">Antwort fehlt</span>' : '';
    const freeTxt = d.free == null ? '' : d.free === 0 ? 'ausgebucht' : d.free === 1 ? 'noch 1 Platz frei' : T('noch {0} Plätze frei', [d.free]);
    const count = [!d.persons_total ? '' : d.persons_total === 1 ? 'bisher 1 Person zugesagt' : T('bisher {0} Personen zugesagt', [d.persons_total]), freeTxt].filter(Boolean).join(' · ');
    const items = p => { const n = p.items.filter(Boolean), rest = p.items.length - n.length; return [n.join(', '), rest ? T(rest === 1 ? '1 ohne nähere Angabe' : '{0} ohne nähere Angabe', [rest]) : ''].filter(Boolean).join(' · '); };
    const bring = d.bring.length ? `<div class="tm-br"><h4>Mitbringliste</h4><div class="vh-rows">${d.bring.map(p => `<div><span class="vh-tx"><strong translate="no">${esc(p.label)}</strong>${p.items.length ? `<small translate="no">${esc(items(p))}</small>` : ''}</span>${p.taken >= p.need ? '<span class="vh-chip g">vollständig</span>' : `<span class="vh-chip a">${esc(T('noch {0} gesucht', [p.need - p.taken]))}</span>`}</div>`).join('')}</div></div>` : '';
    const when = `${d.start ? (d.end ? `${d.start}–${d.end}` : `ab ${d.start}`) : 'ganztags'}${d.place ? ' · ' : ''}`;
    const ans = pick || d.answer || null;
    const bp = d.my_bring ? d.bring.find(p => p.id === d.my_bring) : null;
    const mineTxt = d.answer !== 'ja' ? '' : [d.persons === 1 ? T('Du kommst mit 1 Person') : T('Du kommst mit {0} Personen', [d.persons]), bp ? (d.my_bring_text ? T('bringst {0} mit: {1}', [bp.label, d.my_bring_text]) : T('bringst {0} mit', [bp.label])) : ''].filter(Boolean).join(' · ');
    const form = !d.can ? `${mineTxt ? `<p class="vh-lead">${esc(mineTxt)}</p>` : ''}<p class="vh-lead">${esc(`Die Antwortfrist ist abgelaufen${d.answer ? '' : ' – du hast nicht geantwortet'}.`)} ${esc(`Änderungen bitte über ${d.contact || 'den Verein'}.`)}</p>`
      : `<div class="tm-ans"><button class="vh-btn sm${ans === 'ja' ? '' : ' sec'}" data-a="ja" aria-pressed="${ans === 'ja'}">Ich komme</button><button class="vh-btn sm${ans === 'nein' ? '' : ' sec'}" data-a="nein" aria-pressed="${ans === 'nein'}">Ich komme nicht</button></div>
        ${ans === 'ja' ? `<div class="tm-form"><label for="tmP">Wie viele Personen kommen? (mit dir)</label><input class="vh-input" id="tmP" type="number" inputmode="numeric" min="1" max="${d.max_persons}" value="${d.persons || 1}">
          ${d.bring.length ? `<label for="tmB">Ich bringe mit (freiwillig)</label><select class="vh-select" id="tmB"><option value="">nichts</option>${d.bring.map(p => { const full = p.taken >= p.need && p.id !== d.my_bring;
            return `<option value="${p.id}" ${p.id === d.my_bring ? 'selected' : ''} ${full ? 'disabled' : 'translate="no"'}>${esc(full ? T('{0} (vollständig)', [p.label]) : p.label)}</option>`; }).join('')}</select>
          <div id="tmBW"><label for="tmBT">Was genau? (freiwillig)</label><textarea class="vh-input tm-grow" id="tmBT" rows="1" maxlength="60" placeholder="z. B. Nudelsalat">${esc(d.my_bring_text)}</textarea></div>` : ''}
          <label for="tmN">Anmerkung (freiwillig)</label><input class="vh-input" id="tmN" maxlength="100" value="${esc(d.my_note)}" placeholder="z. B. Vegetarier dabei"></div>` : ''}
        ${ans ? `<div class="vh-err" id="tmE"></div><button class="vh-btn wide" id="tmOk">${ans === 'ja' ? (d.answer === 'ja' ? 'Änderung speichern' : 'Zusagen') : d.answer === 'nein' ? 'Absage speichern' : 'Absagen'}</button>` : ''}`;
    el.innerHTML = `<div class="vh-card tm-card"><h3><span translate="no">${esc(d.title)}</span>${chip}</h3>
        <div class="tm-when"><span class="vh-date"><b>${d.date.slice(8, 10)}.${d.date.slice(5, 7)}.</b><span>${esc(T(WS[new Date(d.date + 'T12:00:00').getDay()]))}</span></span>
          <div style="min-width:0"><strong>${esc(`${T(WD[new Date(d.date + 'T12:00:00').getDay()])}, ${deD(d.date)}`)}</strong><small>${esc(when)}<span translate="no">${esc(d.place || '')}</span></small>${d.note ? `<small translate="no">${esc(d.note)}</small>` : ''}</div></div>
        ${count ? `<p class="vh-lead">${esc(count)}</p>` : ''}${bring}</div>
      <div class="vh-card"><h3>${esc(T('Hallo {0}!', [d.first]))}</h3>
        <p class="vh-lead">${d.deadline ? esc(T('Bitte antworte bis {0}. Ändern geht bis dahin über diesen Link.', [deD(d.deadline)])) : 'Ändern geht bis zum Termin über diesen Link.'} Diese Seite ist nur für dich – den Link bitte nicht weitergeben.</p>
        ${form}</div>`;
    el.querySelectorAll('[data-a]').forEach(b => { b.onclick = () => { pick = b.dataset.a; draw(); }; });
    const bs = el.querySelector('#tmB'), bw = el.querySelector('#tmBW');
    if (bs) { const tx = el.querySelector('#tmBT'), grow = () => { tx.value = tx.value.replace(/\s*\n\s*/g, ' '); tx.style.height = 'auto'; tx.style.height = tx.scrollHeight + 'px'; }, paint = () => { bw.style.display = bs.value ? '' : 'none'; grow(); };
      paint(); tx.oninput = grow; bs.onchange = () => { tx.value = +bs.value === d.my_bring ? d.my_bring_text : ''; paint(); }; }
    const ok = el.querySelector('#tmOk');
    if (ok) ok.onclick = async () => {
      const ja = ans === 'ja', v = id => (el.querySelector(id) || {}).value || '';
      ok.disabled = true;
      try {
        d = await api('POST', ja ? { answer: 'ja', persons: v('#tmP'), note: v('#tmN'), bring_id: v('#tmB') || null, bring_text: v('#tmB') ? v('#tmBT') : '' } : { answer: 'nein', note: d.my_note });
        pick = null; draw(); toast(ja ? 'Zugesagt – danke!' : 'Abgesagt – danke für die Antwort.');
      } catch (e) { ok.disabled = false; const x = el.querySelector('#tmE'); if (x) x.textContent = e.message; }
    };
  }
  if (!tok) { el.innerHTML = '<div class="vh-empty">Dieser Link ist unvollständig. Bitte öffne ihn noch einmal aus der E-Mail.</div>'; return; }
  api('GET').then(x => { d = x; draw(); }).catch(e => { el.innerHTML = `<div class="vh-empty">${esc(e.message)}</div>`; });
})();

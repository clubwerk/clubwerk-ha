'use strict';
/* Tablet: Arbeitseinsatz ein- und ausstempeln (Name wählen, PIN wie bei den Getränken) */
(() => {
  const $ = id => document.getElementById(id);
  const esc = CW.esc;
  const BASE = '../../api/tablet/';
  let state = { running: [], events: [], people: [] };
  const toast = GKTab.toast(4000);
  const call = (p, body) => GKTab.api(BASE + p, body);
  const since = ts => { const m = Math.max(0, Math.round((Date.now() - new Date(ts.replace(' ', 'T')).getTime()) / 60000)); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };

  /** Datumsblock wie überall (Verwaltung, Mitglieder-App): Datum groß, Wochentag klein darunter */
  const dateBlk = d => { const x = new Date((d || new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)) + 'T12:00:00'); return `<span class="tk-date"><b>${String(x.getDate()).padStart(2, '0')}.${String(x.getMonth() + 1).padStart(2, '0')}.</b><span>${x.toLocaleDateString('de-DE', { weekday: 'short' }).replace('.', '')}</span></span>`; };
  async function load() {
    try { state = await call('x/arbeitseinsatz/state'); } catch (e) { if (!e.gate) toast('Keine Verbindung zum Server.', true); return; }
    GKMerk.merken('arbeitseinsatz', state);
    zeigen();
  }
  function zeigen() {
    $('running').innerHTML = state.running.length ? state.running.map(r => `<button class="tk-tile on" data-r="${r.member_id}"><i class="av">${esc(CWNames.initials(r.name))}</i><span class="tk-txt"><b>${esc(r.ln)}</b><span>${esc(r.title || '')} · seit ${r.in_at.slice(11, 16)} Uhr</span></span><span class="t">${since(r.in_at)}</span></button>`).join('')
      : '<div class="tk-empty">Niemand eingestempelt.</div>';
    $('events').innerHTML = state.events.filter(e => !e.permanent).length ? state.events.filter(e => !e.permanent).map(e => `<div class="tk-tile">${dateBlk(e.date)}<span class="tk-txt"><b translate="no">${esc(e.title)}</b><span>${[e.start ? `<span class="num">${esc(e.start)}${e.end ? '–' + esc(e.end) : ''}</span> Uhr` : '', e.place ? esc(e.place) : ''].filter(Boolean).join(' · ') || (e.kind === 'theke' ? 'Thekendienst' : 'Arbeitseinsatz')}</span></span></div>`).join('')
      : '<div class="tk-empty">Heute ist nichts geplant – du kannst trotzdem einen Einsatz beginnen.</div>';
    $('note').textContent = state.text || '';
    $('running').querySelectorAll('[data-r]').forEach(b => { b.onclick = () => { const p = state.people.find(x => x.id === +b.dataset.r) || { id: +b.dataset.r, name: b.querySelector('b').textContent, pin: true }; confirmStop(p, state.running.find(x => x.member_id === p.id)); }; });
  }

  const { dlg, closeDlg } = GKTab;
  $('overlay').addEventListener('mousedown', e => { if (e.target === $('overlay')) closeDlg(); });

  function pickName() {
    const busy = new Set(state.running.map(r => r.member_id));
    dlg(`<h2>Wer bist du?</h2><div class="sub">Einsatz beginnen</div><input class="q" id="q" placeholder="Namen eingeben" autocomplete="off"><div class="vh-names" id="nm"></div><div class="dlg-btns" style="grid-template-columns:1fr"><button id="x">Abbrechen</button></div>`);
    const draw = () => {   // im Vereinsheim keine Namen vorschlagen – erst nach Eingabe (mind. 2 Buchstaben)
      const q = $('q').value.trim().toLowerCase();
      const hits = q.length < 2 ? [] : state.people.filter(p => !busy.has(p.id) && (p.name.toLowerCase().includes(q) || (p.ln || '').toLowerCase().includes(q))).slice(0, 30);
      $('nm').innerHTML = q.length < 2 ? '<div class="vh-names-hint">Bitte die ersten Buchstaben des Vor- oder Nachnamens eingeben.</div>' : hits.length ? hits.map(p => `<button data-p="${p.id}" translate="no"><span>${esc(p.ln || p.name)}</span></button>`).join('') : '<div class="vh-names-hint">Niemand gefunden.</div>';
      $('nm').querySelectorAll('[data-p]').forEach(b => { b.onclick = () => unlock(state.people.find(p => p.id === +b.dataset.p), 'Einsatz beginnen', tok => chooseWork(tok)); });
    };
    draw(); $('q').oninput = draw; $('x').onclick = closeDlg; setTimeout(() => $('q').focus(), 50);
  }
  /** PIN wie bei den Getränken (ohne PIN: direkt) */
  function unlock(p, title, next) {
    const go = async pin => {
      try { const r = await call('unlock', { memberId: p.id, pin }); if (!pin && r.ohnePin) return mitPin(); next(r.token); }
      catch (e) { if (e.gate) return closeDlg(); if (!pin && e.status === 401) return mitPin(); if ($('perr')) return e.message; toast(e.message, true); }
    };
    const mitPin = () => { p.pin = true; unlock(p, title, next); };   // PIN eben erst in der App festgelegt, die Liste hier ist noch vom alten Stand
    if (!p.pin) return go('');
    GKPin.ask({ show: dlg, close: closeDlg, title: esc(window.CWNames.lastFirst(p.name)), sub: `Bitte deine PIN eingeben – ${esc(title)}`, auto: true }, go);
  }
  function chooseWork(token) {
    const evs = state.events;
    const dated = evs.filter(e => !e.permanent);
    let sel = dated.length === 1 ? dated[0].id : null;   // genau ein Einsatz heute: gleich ausgewählt (dauerhafte wie Thekendienst nicht)
    dlg(`<h2>Was machst du?</h2><div class="sub">${evs.length ? 'Auswählen – eine Beschreibung ist dann freiwillig. Sonst kurz beschreiben.' : 'Kurz beschreiben, was du machst.'}</div>
      ${evs.length ? `<div class="choice">${evs.map(e => `<button data-e="${e.id}">${esc(e.title)}${e.start && !e.permanent ? ` · ${e.start} Uhr` : ''}</button>`).join('')}</div>` : ''}
      <input class="q" id="wt" placeholder="" style="margin-top:10px" autocomplete="off">
      <div class="perr" id="perr"></div><div class="dlg-btns"><button id="x">Abbrechen</button><button class="ok" id="ok">Einstempeln</button></div>`);
    const paint = () => {
      $('dialog').querySelectorAll('[data-e]').forEach(b => b.classList.toggle('on', +b.dataset.e === sel));
      $('wt').placeholder = sel ? 'optional: was genau, z. B. Hecke schneiden' : 'z. B. Hecke schneiden';
      $('perr').textContent = '';
    };
    const start = async body => { try { await call('x/arbeitseinsatz/start', { token, ...body }); closeDlg(); toast('Eingestempelt – danke fürs Mithelfen!'); load(); } catch (e) { $('perr').textContent = e.message; } };
    $('dialog').querySelectorAll('[data-e]').forEach(b => { b.onclick = () => { sel = sel === +b.dataset.e ? null : +b.dataset.e; paint(); }; });
    $('ok').onclick = () => start({ event_id: sel || undefined, text: $('wt').value });
    $('wt').onkeydown = e => { if (e.key === 'Enter') $('ok').click(); };
    $('x').onclick = closeDlg;
    paint();
  }
  /** Vor dem Ausstempeln nachfragen (verhindert versehentliches Beenden) */
  function confirmStop(p, r) {
    const m = r ? Math.max(0, Math.round((Date.now() - new Date(r.in_at.replace(' ', 'T')).getTime()) / 60000)) : 0;
    const short = m < 5;
    dlg(`<h2>Ausstempeln?</h2><div class="sub"><b translate="no">${esc(p.name)}</b>${r ? ` · ${esc(r.title || 'Einsatz')}<br>seit <span class="num">${r.in_at.slice(11, 16)}</span> Uhr · <span class="num">${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}</span> Std.` : ''}</div>
      ${short ? '<div class="perr" style="margin-top:0">Weniger als 5 Minuten – das wird nicht gewertet und verworfen.</div>' : ''}
      <div class="dlg-btns"><button id="x">Abbrechen</button><button class="ok" id="ok">Ausstempeln</button></div>`);
    $('x').onclick = closeDlg;
    $('ok').onclick = () => unlock(p, 'Einsatz beenden', tok => finish(tok));
  }
  async function finish(token) {
    try {
      const r = await call('x/arbeitseinsatz/stop', { token });
      if (r.discarded) { dlg(`<h2>Nicht gewertet</h2><div class="sub">Weniger als 5 Minuten – der Einsatz wurde verworfen.</div><div class="dlg-btns" style="grid-template-columns:1fr"><button class="ok" id="x">OK</button></div>`); $('x').onclick = closeDlg; setTimeout(closeDlg, 6000); load(); return; }
      dlg(`<h2>Danke!</h2><div class="sub">${Math.floor(r.minutes / 60)}:${String(r.minutes % 60).padStart(2, '0')} Stunden ${r.confirmed ? 'gutgeschrieben' : 'erfasst – der Vorstand bestätigt sie'}.</div><div class="dlg-btns" style="grid-template-columns:1fr"><button class="ok" id="x">Fertig</button></div>`);
      $('x').onclick = closeDlg; setTimeout(closeDlg, 6000); load();
    } catch (e) { closeDlg(); toast(e.message, true); }
  }
  $('startBtn').onclick = pickName;

  GKTab.gate(load, closeDlg);
  setInterval(() => { if ($('overlay').classList.contains('hidden')) load(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  { const last = GKMerk.holen('arbeitseinsatz'); if (last && last.running) { state = last; zeigen(); } }   // letzter Stand sofort, danach frisch (nav.js, GKMerk)
  load();
})();

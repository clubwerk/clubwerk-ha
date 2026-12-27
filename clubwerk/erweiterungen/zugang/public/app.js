'use strict';
/* Zugang am Vereinstablet (optional): Name wählen + App-PIN. Die PIN wird nie gemerkt. */
(() => {
  const API = '../../api/tablet/x/zugang/';
  const $ = id => document.getElementById(id);
  const esc = CW.esc;
  let doors = [], members = [], pending = null, timer = null;
  function toast(msg, err) { const t = $('toast'); t.textContent = msg; t.className = 'vh-toast show' + (err ? ' err' : ''); clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('show'), 3500); }
  async function refresh() {
    clearTimeout(timer);
    try {
      const v = await (await fetch(API + 'status')).json();
      doors = v.doors || [];
      $('dot').className = 'vh-dot ' + (v.online ? 'ok' : 'err');
      $('st').textContent = v.online ? 'Verbunden' : 'Keine Verbindung zu den Schlössern';
      $('doors').innerHTML = window.ZugangDoors.html(doors, esc, false);
      document.querySelectorAll('[data-d]').forEach(b => { b.onclick = () => ask(b.dataset.d, b.dataset.a); });
    } catch (e) { $('dot').className = 'vh-dot err'; $('st').textContent = 'Keine Verbindung zum Server'; }
    timer = setTimeout(refresh, 8000);
  }
  function ask(id, action) {
    const d = doors.find(x => x.id === id);
    pending = { id, action };
    $('title').textContent = `${d.name}: ${window.ZugangDoors.label(d, action)}`;
    $('q').value = ''; drawNames(); $('dialog').innerHTML = ''; $('wer').classList.remove('hidden');
    $('sheet').classList.add('show'); setTimeout(() => $('q').focus(), 50);
  }
  /** im Vereinsheim keine Namen vorschlagen – erst nach Eingabe (mind. 2 Buchstaben), wie überall am Tablet */
  function drawNames() {
    const q = $('q').value.trim().toLowerCase();
    const hits = q.length < 2 ? [] : members.filter(m => m.name.toLowerCase().includes(q) || (m.ln || '').toLowerCase().includes(q)).slice(0, 12);
    $('nm').innerHTML = q.length < 2 ? '<div class="vh-names-hint">Bitte die ersten Buchstaben des Vor- oder Nachnamens eingeben.</div>'
      : hits.length ? hits.map(m => `<button type="button" data-m="${m.id}" translate="no"><span>${esc(m.ln || m.name)}</span></button>`).join('') : '<div class="vh-names-hint">Kein Treffer.</div>';
    $('nm').querySelectorAll('[data-m]').forEach(b => { b.onclick = () => pinFuer(members.find(m => m.id === +b.dataset.m)); });
  }
  $('q').oninput = drawNames;
  const zu = () => { $('sheet').classList.remove('show'); $('dialog').innerHTML = ''; pending = null; };
  $('no').onclick = zu;
  /** Name gewählt: Ziffernfeld wie überall am Tablet (nav.js); die PIN wird am gemeinsamen Tablet nie gemerkt */
  function pinFuer(m) {
    $('wer').classList.add('hidden');
    GKPin.ask({ show: html => { $('dialog').innerHTML = html; }, close: zu, title: `<span translate="no">${esc(m.ln || m.name)}</span>`, sub: `${esc($('title').textContent)}<br><span>Bitte deine PIN eingeben</span>`, min: 4, minText: 'Mindestens 4 Ziffern.', max: 8 }, async pin => {
      const p = pending; if (!p) return undefined;
      const r = await fetch(API + 'door', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ door: p.id, action: p.action, member: m.id, pin }) }).catch(() => null);
      if (!r) return 'Keine Verbindung zum Server';
      const d = await r.json().catch(() => ({}));
      if (r.status === 401) return d.error || 'Falsche PIN';
      if (!r.ok) toast(d.error || 'Fehler', true); else toast('Wird ausgeführt …');
      zu(); setTimeout(refresh, 1200);
      return undefined;
    });
  }
  // nur abfragen, wenn Zugang am Tablet eingeschaltet ist (sonst antwortet die Schnittstelle 404)
  (window.GKNav ? GKNav.imTablet('zugang') : Promise.resolve(true)).then(an => {
    if (!an) { $('dot').className = 'vh-dot err'; $('st').textContent = 'Am Tablet nicht eingeschaltet'; return; }
    fetch(API + 'members').then(r => r.json()).then(j => { members = j.members || []; }).catch(() => {});
    refresh();
  });
})();

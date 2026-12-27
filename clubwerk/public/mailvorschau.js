/* E-Mail-Vorschau für die ganze Verwaltung (GK.mailVorschau): zeigt genau die Mail, die der Server beim Versand erzeugt
   (POST api/admin/mail/vorschau → src/mailarten.js, dieselbe Funktion wie der Versand), mit den echten Werten je Empfänger.
   - GK.mailVorschau({ art, params, muster, titel }) öffnet ein Fenster; GK.mailVorschau.einbetten(host, opts) zeigt sie in einem vorhandenen Fenster.
   - Mehrere Empfänger: ‹ 1 von 23 › · Ansicht Handy/PC · hell/dunkel (dunkel = Annäherung an Mailprogramme im Dunkelmodus) · „An mich senden“.
   - Darstellung im iframe mit sandbox (ohne Skripte) und srcdoc; Logo und eingebettete Bilder kommen als data:-Bild vom Server.
   Wird vor admin.js geladen und meldet sich über CW_PAGES an. */
(window.CW_PAGES = window.CW_PAGES || []).push(GK => {
  'use strict';
  const { $, esc, api, toast, fail, dialog, closeDialog, askText, busy } = GK;
  const T = (s, v) => (GK.T ? GK.T(s, v) : s);
  const sget = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const sset = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ohne Speicher: Standard */ } };

  const style = document.createElement('style');
  style.textContent = `
  .mv-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin:0 0 12px}
  .mv-nav{display:inline-flex;align-items:center;gap:6px}.mv-nav .btn{min-width:44px;justify-content:center}
  .mv-nav span{font-variant-numeric:tabular-nums;font-weight:600;min-width:72px;text-align:center}
  .mv-segs{display:flex;flex-wrap:wrap;gap:8px;margin-left:auto}
  .mv-kv{display:grid;grid-template-columns:96px minmax(0,1fr);gap:6px 12px;font-size:14px;margin:0 0 12px}
  .mv-kv dt{color:var(--muted)}.mv-kv dd{margin:0;min-width:0;overflow-wrap:anywhere}
  .mv-files{display:flex;flex-wrap:wrap;gap:6px}.mv-files span{display:inline-block;padding:3px 10px;border:1px solid var(--edge);border-radius:999px;font-size:13px;background:var(--card);max-width:100%;overflow-wrap:anywhere}
  .mv-files small{color:var(--muted);margin-left:6px;white-space:nowrap}
  .mv-stage{position:relative;width:100%;overflow:hidden;border:1px solid var(--edge);border-radius:var(--r-tile);box-shadow:var(--shadow);background:var(--bg)}
  .mv-stage iframe{position:absolute;top:0;left:0;border:0;background:#fff;transform-origin:0 0}
  .mv-stage.dunkel iframe{background:#1b1d1c}
  .mv-plain{white-space:pre-wrap;overflow-wrap:anywhere;padding:16px 18px;font-size:14.5px;line-height:1.55;margin:0;background:var(--card);border:1px solid var(--edge);border-radius:var(--r-tile)}
  .mv-test{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin:12px 0 0}.mv-test .muted{min-width:0;overflow-wrap:anywhere}
  .mv-hint{margin:0 0 10px}
  .mv-arten{display:grid;gap:0;margin:0 0 6px}.mv-art{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 16px;align-items:center;padding:10px 0;border-top:1px solid var(--line-soft)}
  .mv-art:first-child{border-top:0}.mv-art b{display:block;overflow-wrap:anywhere}.mv-art .muted{display:block;overflow-wrap:anywhere}
  .mv-mod{margin:16px 0 2px}.mv-mod:first-of-type{margin-top:4px}
  @media (max-width:560px){.mv-segs{margin-left:0;width:100%}.mv-segs .seg{flex:1}.mv-segs .seg button{flex:1;justify-content:center}.mv-bar{align-items:stretch}.mv-nav{width:100%;justify-content:space-between}
    .mv-kv{grid-template-columns:76px minmax(0,1fr)}.mv-test .btn{width:100%;justify-content:center}
    .mv-art{grid-template-columns:minmax(0,1fr)}.mv-art .btn{width:100%;justify-content:center}}`;
  document.head.appendChild(style);

  const kb = n => (n == null ? '' : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1).replace('.', ',')} MB`);
  /* Dunkelmodus der Mailprogramme nachgestellt (Annäherung): Farben umkehren, Bilder (Logo) zurückdrehen */
  const DARK = '<style>html{filter:invert(1) hue-rotate(180deg);background:#fff}img{filter:invert(1) hue-rotate(180deg)}</style>';
  const withDark = (h, dark) => (!dark ? h : /<head[^>]*>/i.test(h) ? h.replace(/<head[^>]*>/i, m => m + DARK) : DARK + h);
  const W = { handy: 375, pc: 760 }, H = { handy: 640, pc: 600 };

  /** Mail-Ansicht in host zeichnen. opts: { art, params, muster, i, onTotal(n) } → { reload() } */
  function einbetten(host, opts = {}) {
    const st = { i: Math.max(0, opts.i || 0), size: sget('cw_mv_size') === 'pc' ? 'pc' : 'handy', dark: sget('cw_mv_dark') === '1', d: null };
    let ro = null;
    const fit = () => {
      const stage = host.querySelector('.mv-stage'), fr = stage && stage.querySelector('iframe'); if (!fr) return;
      const w = W[st.size], h = H[st.size], k = Math.min(1, (stage.clientWidth || w) / w);
      fr.style.width = w + 'px'; fr.style.height = h + 'px'; fr.style.transform = `scale(${k})`;
      fr.style.left = Math.max(0, (stage.clientWidth - w * k) / 2) + 'px';
      stage.style.height = Math.round(h * k) + 'px';
    };
    const seg = (key, items, cur, label) => `<div class="seg" role="radiogroup" aria-label="${esc(T(label))}">${items.map(([k, l]) => `<button type="button" data-${key}="${k}" class="${cur === k ? 'on' : ''}" aria-pressed="${cur === k}">${esc(T(l))}</button>`).join('')}</div>`;
    const draw = () => {
      const d = st.d, m = d && d.mail;
      if (!m) { host.innerHTML = `<p class="empty">${esc(T('Gerade gibt es keine Empfänger für diese E-Mail.'))}</p>`; return; }
      host.innerHTML = `
        ${m.muster ? `<div class="banner b mv-hint">${esc(T('Muster mit Beispielwerten – so sieht die E-Mail aus; Namen, Beträge und Daten sind erfunden.'))}</div>` : ''}
        <div class="mv-bar">
          ${d.total > 1 ? `<div class="mv-nav"><button type="button" class="btn small" data-mv-go="-1" ${st.i ? '' : 'disabled'} aria-label="${esc(T('Vorheriger Empfänger'))}">‹</button><span>${esc(T('{0} von {1}', [st.i + 1, d.total]))}</span><button type="button" class="btn small" data-mv-go="1" ${st.i < d.total - 1 ? '' : 'disabled'} aria-label="${esc(T('Nächster Empfänger'))}">›</button></div>` : ''}
          ${m.plain ? '' : `<div class="mv-segs">${seg('mv-size', [['handy', 'Handy'], ['pc', 'PC']], st.size, 'Bildschirm')}${seg('mv-dark', [['0', 'Hell'], ['1', 'Dunkel']], st.dark ? '1' : '0', 'Farbe')}</div>`}
        </div>
        <dl class="mv-kv"><dt>${esc(T('An'))}</dt><dd translate="no">${m.name ? `${esc(m.name)} · ` : ''}${esc(m.to)}${m.cc ? ` <span class="muted s">(${esc(T('Kopie an'))} ${esc(m.cc)})</span>` : ''}</dd>
          <dt>${esc(T('Betreff'))}</dt><dd translate="no"><b>${esc(m.subject)}</b></dd>
          ${m.files.length ? `<dt>${esc(T('Anhänge'))}</dt><dd class="mv-files" translate="no">${m.files.map(f => `<span>${esc(f.name)}${f.size ? `<small>${kb(f.size)}</small>` : ''}</span>`).join('')}</dd>` : ''}</dl>
        ${m.platzhalter ? `<p class="muted s mv-hint">${esc(T('Links mit persönlichem Code (z. B. Einladung oder Antwort-Knöpfe) sind hier und in der Testmail durch ungültige Platzhalter ersetzt – das Mitglied bekommt seinen echten Link.'))}</p>` : ''}
        ${st.dark && !m.plain ? `<p class="muted s mv-hint">${esc(T('Dunkel ist eine Annäherung – jedes Mailprogramm färbt im Dunkelmodus etwas anders um.'))}</p>` : ''}
        ${m.plain ? `<pre class="mv-plain" translate="no">${esc(m.text)}</pre>` : `<div class="mv-stage${st.dark ? ' dunkel' : ''}"><iframe sandbox title="${esc(T('Vorschau der E-Mail'))}" srcdoc="${esc(withDark(m.html, st.dark))}"></iframe></div>`}
        <div class="mv-test"><button type="button" class="btn" data-mv-test>${esc(T('An mich senden'))}</button>
          <span class="muted s">${d.me ? esc(T('Als Testmail mit „[Test]“ im Betreff an {0}.', [d.me])) : esc(T('Als Testmail mit „[Test]“ im Betreff an deine eigene Adresse.'))}</span></div>`;
      fit();
      if (window.ResizeObserver) { if (ro) ro.disconnect(); ro = new ResizeObserver(fit); const sg = host.querySelector('.mv-stage'); if (sg) ro.observe(sg); }
    };
    const load = async () => {
      st.d = await api('mail/vorschau', 'POST', { art: opts.art, params: opts.params || {}, muster: Boolean(opts.muster), i: st.i });
      st.i = st.d.i || 0;
      if (opts.onTotal) opts.onTotal(st.d.total);
      draw();
    };
    host.onclick = async e => {
      const b = e.target.closest('button'); if (!b || !host.contains(b)) return;
      if (b.dataset.mvGo) { st.i = Math.max(0, st.i + Number(b.dataset.mvGo)); await busy(b, () => load().catch(fail)); }
      else if (b.dataset.mvSize) { st.size = b.dataset.mvSize; sset('cw_mv_size', st.size); draw(); }
      else if (b.dataset.mvDark != null) { st.dark = b.dataset.mvDark === '1'; sset('cw_mv_dark', st.dark ? '1' : '0'); draw(); }
      else if (b.dataset.mvTest != null) {
        let email;
        if (!st.d.me) {
          email = await askText(T('An welche Adresse sollen deine Testmails gehen?\nSie wird in deinem Benutzerkonto gespeichert (auch als Antwortadresse für Nachrichten).'), '', { ok: T('Speichern und senden'), label: T('E-Mail') });
          if (email == null) return;
        }
        await busy(b, async () => {
          try { const r = await api('mail/vorschau/test', 'POST', { art: opts.art, params: opts.params || {}, muster: Boolean(opts.muster), i: st.i, email }); st.d.me = r.to; draw(); toast(T('Testmail an {0} verschickt.', [r.to])); }
          catch (err) { fail(err); }
        });
      }
    };
    host.innerHTML = `<p class="muted">${esc(T('Vorschau wird erzeugt …'))}</p>`;
    const ready = load().catch(err => { host.innerHTML = `<div class="banner r">${esc(err.message || String(err))}</div>`; });
    return { reload: load, ready };
  }

  /** Vorschau im eigenen Fenster. opts: { art, params, muster, titel, zurueck } – zurueck(): statt Schließen zurück in das aufrufende Fenster */
  function zeigen(opts = {}) {
    dialog(`<h2>${esc(opts.titel || T('Vorschau der E-Mail'))}</h2><div id="mailvBody"></div>
      <div class="btns"><button class="btn primary" id="mailvClose">${esc(T(opts.zurueck ? 'Zurück' : 'Schließen'))}</button></div>`, true);
    $('mailvClose').onclick = () => (opts.zurueck ? opts.zurueck() : closeDialog());
    return einbetten($('mailvBody'), opts).ready;
  }
  GK.mailVorschau = Object.assign(zeigen, { einbetten });

  /** Einstellungen › E-Mails: jede E-Mail-Art aller aktiven Module mit Muster (erfundene Beispielwerte) */
  GK.mailArtenKarte = async el => {
    const r = await api('mail/arten');
    const byMod = [];
    for (const a of r.arten) { let g = byMod.find(x => x.m === a.modul); if (!g) { g = { m: a.modul, name: a.modulName, arten: [] }; byMod.push(g); } g.arten.push(a); }
    el.innerHTML = `<h3>${esc(T('E-Mails'))}</h3>
      <p class="muted s mt0">${esc(T('Alle E-Mails, die Clubwerk verschickt – je Modul, mit Anlass und Empfänger. „Muster ansehen“ zeigt die E-Mail genau so, wie sie ankommt, mit erfundenen Beispielwerten. Vor dem Senden zeigt jede Stelle der Verwaltung dieselbe Vorschau mit den echten Empfängern.'))}</p>
      ${r.ready ? '' : `<div class="banner a m-0-0-12">${esc(T('Das Postfach ist noch nicht eingerichtet – ansehen geht, senden noch nicht.'))}</div>`}
      ${byMod.map(g => `<p class="muted s mv-mod"><b>${esc(T(g.name))}</b></p><div class="mv-arten">${g.arten.map(a => `<div class="mv-art"><div><b>${esc(T(a.name))}</b>
        <span class="muted s">${esc(T(a.anlass))}${a.empfaenger ? ` ${esc(T('An:'))} ${esc(T(a.empfaenger))}.` : ''}${a.auto ? ` · ${esc(T('automatisch'))}` : ''}</span></div>
        <button type="button" class="btn small" data-mv-art="${esc(a.key)}">${esc(T('Muster ansehen'))}</button></div>`).join('')}</div>`).join('')}`;
    el.onclick = e => { const b = e.target.closest('[data-mv-art]'); if (!b) return; const a = r.arten.find(x => x.key === b.dataset.mvArt); zeigen({ art: a.key, muster: true, titel: T('Muster: {0}', [T(a.name)]) }).catch(fail); };
  };
  /** gespeicherte Mail aus „Gesendet“ (fertiges HTML) im selben Rahmen anzeigen – ohne Server-Aufruf */
  GK.mailRahmen = html => `<div class="mv-stage mv-fest"><iframe sandbox title="${esc(T('Gesendete E-Mail'))}" srcdoc="${esc(html)}"></iframe></div>`;
  const passFest = stage => {
    const fr = stage.querySelector('iframe'), w = Math.min(W.pc, Math.max(320, stage.clientWidth)), k = Math.min(1, stage.clientWidth / w);
    fr.style.width = w + 'px'; fr.style.height = H.pc + 'px'; fr.style.transform = `scale(${k})`; fr.style.left = Math.max(0, (stage.clientWidth - w * k) / 2) + 'px'; stage.style.height = Math.round(H.pc * k) + 'px';
  };
  let roFest = null;   // ein Beobachter für die gerade sichtbare gesendete Mail – beim Neuzeichnen (Zustellstand) der alte weg
  GK.mailRahmenPassen = root => {
    if (roFest) roFest.disconnect();
    roFest = window.ResizeObserver ? new ResizeObserver(es => es.forEach(e => passFest(e.target))) : null;
    root.querySelectorAll('.mv-fest').forEach(stage => { passFest(stage); if (roFest) roFest.observe(stage); });
  };
});

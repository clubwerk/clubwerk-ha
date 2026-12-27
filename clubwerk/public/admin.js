'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const T = window.T || ((s, v) => String(s).replace(/\{(\w+)\}/g, (m, k) => (v && v[k] !== undefined ? v[k] : m)));   // Übersetzen (i18n.js); ohne Sprachdatei bleibt Deutsch
  const esc = CW.esc;
  // Formatierer einmal anlegen – toLocaleString baut sie sonst bei jedem Betrag/Datum neu (bei langen Listen spürbar langsam)
  const EUR = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }), NUM = new Intl.NumberFormat('de-DE');
  const DT = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const euro = c => EUR.format((c || 0) / 100);
  const num = n => NUM.format(Number(n || 0));
  const deDate = d => (d ? d.slice(0, 10).split('-').reverse().join('.') : '');
  const deTime = t => (t ? DT.format(new Date(t.replace(' ', 'T'))) : '');
  const pinInfo = m => m.pin_changed_at ? `<div class="muted s">${m.hasPin ? 'geändert' : (m.pin_changed_by && m.pin_changed_by !== 'Mitglied' ? 'zurückgesetzt' : 'entfernt')} ${deTime(m.pin_changed_at)}${m.pin_changed_by && m.pin_changed_by !== 'Mitglied' ? ' · ' + esc(m.pin_changed_by) : ''}</div>` : '';
  const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  /** Geschäftsjahr mit Startjahr y bei Beginnmonat m: „2026“ (Kalenderjahr) bzw. „2026/27“ (src/geschaeftsjahr.js label) */
  const gjLabel = (y, m) => (+m > 1 ? `${y}/${String(+y + 1).slice(2)}` : String(y));
  /** Eingetippter Betrag → Cent: „2,50“, „2.50“, „1.250,00“ und „1.250“ (Tausenderpunkt nur vor genau drei Ziffern), auch mit „€“. Unlesbares → NaN – so ein Betrag geht nie an den Server (betragOk). */
  const toCents = v => {
    let s = String(v ?? '').replace(/[\s€]/g, '');
    if (s.includes(',') || /^-?[1-9]\d{0,2}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
    return Math.round(Number(s.replace(',', '.')) * 100);
  };
  const betragOk = (k, v) => { if (typeof v === 'number' && Number.isNaN(v) && /cents|gross/.test(k)) throw new Error(T('Bitte den Betrag als Zahl eintragen, z. B. 2,50.')); return v; };
  const centsToInput = c => ((c || 0) / 100).toFixed(2).replace('.', ',');
  const KIND = { mitglied: 'Mitglied', nichtmitglied: 'Kein Mitglied', mannschaft: 'Mannschaft', verein: 'Verein (kostenfrei)', gast: 'Gast (bar)' };
  const isPerson = k => k === 'mitglied' || k === 'nichtmitglied';   // Personenkonten (Vorname, PIN, Tablet)
  const BKIND = { konto: ['Konto', 'g'], verein: ['Verein frei', 'b'], gast: ['Gast bar', 'a'], event: ['Veranstaltung', 'a'] };
  const DOCKIND = { rechnung: 'Rechnung', gutschrift: 'Gutschrift', lieferung: 'Lieferschein', kassenbon: 'Kassenbon' };

  async function api(url, method = 'GET', body) {
    const opts = { method, headers: { 'X-Clubwerk': '1' } };
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body, betragOk); }
    const r = await fetch('api/admin/' + url, opts);
    const data = await r.json().catch(() => ({}));
    // 401 mit pwWrong = falsches Passwort bei einer Bestätigung: angemeldet bleiben, nur die Meldung zeigen
    if (r.status === 401 && !data.pwWrong && !url.startsWith('login') && !url.startsWith('setup')) { showLogin(); throw new Error(data.error || 'Bitte anmelden.'); }
    if (r.status === 403 && data.mustChange) { start(); throw new Error(data.error); }   // Startpasswort noch nicht ersetzt: zurück zu „Eigenes Passwort festlegen“
    if (r.status === 423 && data.vaultLocked) throw Object.assign(new Error(data.error), { status: 423, vaultLocked: true });
    if (!r.ok) throw Object.assign(new Error(data.error || 'Fehler'), { status: r.status, odd: data.odd, links: data.links, needPassword: Boolean(data.needPassword), field: data.field, job: data.job });   // job: laufender Versand (409, src/versand.js)
    // Jede Änderung frischt die Zähler an Reitern und Menü auf (zentral statt an jeder Stelle eines Moduls; gebündelt, falls mehrere Aufrufe kurz nacheinander kommen). Suche und GoBD-Prüfung sind nur Abfragen per POST.
    if (method !== 'GET' && !/^(login|logout|setup|suche$|gobd\/pruefen$)/.test(url)) { clearTimeout(api.zaehler); api.zaehler = setTimeout(() => refreshBadges().catch(() => { /* Zähler sind nur Anzeige */ }), 300); }
    return data;
  }

  function toast(msg, error = false) {
    const t = $('toast');
    t.textContent = msg;
    t.className = 'toast' + (error ? ' error' : '');
    clearTimeout(toast.t); toast.seit = Date.now();
    toast.t = setTimeout(() => t.classList.add('hidden'), error ? 6000 : 3000);
  }
  const fail = e => toast(e.message, !e.cancelled);   // cancelled: bewusst abgebrochen (z. B. Passwortabfrage) – Hinweis, kein Fehler
  /** Bestätigung mit dem eigenen Passwort, wenn der Server danach fragt (428 needPassword) – z. B. Geräte in Zugang und Beregnung zuordnen.
   *  call(pw) wird erst ohne, dann mit dem eingegebenen Passwort aufgerufen. text: Rückfrage (erste Zeile = Überschrift). */
  async function withPassword(call, text) {
    try { return await call(); } catch (e) {
      if (!e.needPassword) throw e;
      const pw = await askText(text || e.message, '', { password: true, ok: 'Bestätigen' });
      if (pw === null || pw === '') throw Object.assign(new Error('Abgebrochen – nichts gespeichert.'), { cancelled: true });
      return call(pw);
    }
  }
  /** Fehler beim Aufbau einer Seite: Tresor verschlossen → Hinweis mit „Öffnen“ statt nur einer Meldung */
  const pageFail = e => (e && e.vaultLocked ? vaultLockedPage() : e && e.modulFehlt ? modulFehltPage(e) : fail(e));
  /** Doppelklick-Schutz: Knopf sperren, solange fn() läuft (Beschriftung bleibt), danach wieder freigeben – auch bei Fehlern.
   *  Verwendung: $('xOk').onclick = () => busy($('xOk'), async () => { … }); */
  async function busy(btn, fn) {
    if (btn && btn.disabled) return undefined;
    if (btn) btn.disabled = true;
    try { return await fn(); }
    finally { if (btn && btn.isConnected) btn.disabled = false; }
  }

  /** Fehler in einem Fenster sichtbar machen – nie stilles Nichtstun nach einem Klick auf den Hauptknopf. Nennt der Fehler ein Feld
   *  (e.field vom Server oder field; Wert von data-feld am Feld, im Fenster oder in der Karte des Kastens), steht die Meldung direkt am Feld: rot umrandet, in den Blick gescrollt, mit Fokus.
   *  Sonst steht sie im Kasten box (.err) und wird in den Blick gescrollt. Leere Meldung räumt auf.
   *  Verwendung: catch (e) { GK.formError($('xErr'), e); } bzw. GK.formError($('xErr'), 'Bitte … eintragen.', 'role') */
  function formError(box, e, field) {
    const msg = typeof e === 'string' ? e : (e && e.message) || '';
    const root = (box && (box.closest('.dialog') || box.closest('.card'))) || $('dialog');   // auch auf einer Seite: das Feld in derselben Karte (z. B. GK.stoerungKarte)
    root.querySelectorAll('.f-bad').forEach(c => { c.classList.remove('f-bad'); c.querySelectorAll('.f-err').forEach(x => x.remove()); c.querySelectorAll('[aria-invalid]').forEach(x => x.removeAttribute('aria-invalid')); });
    if (box) box.textContent = '';
    if (!msg) return;
    const k = field || (e && e.field), t = k && root.querySelector(`[data-feld="${k}"]`);
    if (!t) {
      if (!box) { toast(msg, true); return; }
      box.setAttribute('role', 'alert'); box.textContent = msg; box.scrollIntoView({ block: 'nearest' }); return;
    }
    feldFehler(t, msg, k);
  }
  function feldFehler(t, msg, k) {
    const c = t.closest('label.f') || t, inp = t.matches('input, select, textarea') ? t : c.querySelector('input, select, textarea');
    const m = document.createElement('span'); m.className = 'f-err'; m.setAttribute('role', 'alert'); m.textContent = msg;
    c.classList.add('f-bad'); c.append(m);
    if (inp) { inp.setAttribute('aria-invalid', 'true'); m.id = (inp.id || k) + 'Fehler'; inp.setAttribute('aria-describedby', m.id); }
    const weg = () => { c.classList.remove('f-bad'); m.remove(); if (inp) inp.removeAttribute('aria-invalid'); };
    c.addEventListener(inp ? 'input' : 'pointerdown', weg, { once: true });
    c.scrollIntoView({ block: 'center' });
    if (inp) inp.focus({ preventScroll: true });
  }
  /** Pflichtfelder eines Fensters vor dem Absenden prüfen: alle leeren auf einmal rot markieren, das erste bekommt den Fokus. → true, wenn alles ausgefüllt ist.
   *  auswahl: weitere Felder, die gerade Pflicht sind (CSS-Auswahl) · voll(feld): eigene Prüfung, z. B. für Dateien */
  function pflichtOk(auswahl = '', voll = i => i.value.trim()) {
    const d = $('dialog'), leer = [...d.querySelectorAll('[required]' + (auswahl ? ', ' + auswahl : ''))].filter(i => { const c = i.closest('label.f'); return c && c.getClientRects().length && !voll(i); });
    formError(null, '');
    leer.reverse().forEach(i => feldFehler(i, T('Bitte ausfüllen.'), i.id));
    return !leer.length;
  }

  /** Karte „Benachrichtigungen“ bei Störungen – ein Baustein für alle Module (Server: src/stoerung.js über ctx.stoerung.einrichten).
   *  E-Mail-Empfänger (geprüft, Fehler am Feld), Hinweis auf Postfach und Push-Freigabe, eingeklappt der notify-Dienst von Home Assistant
   *  (nur Module, die ihn früher hatten). GK.stoerungKarte(el, { mod, anlass, push, vorne, speichern }) füllt el und speichert selbst;
   *  vorne: eigenes HTML des Moduls vor den Empfängern, speichern: async () => {…} speichert dessen Felder vorher. */
  async function stoerungKarte(el, o) {
    const d = await api(`x/${o.mod}/stoerung`), k = 'st' + o.mod;
    const link = (attr, label) => `<a href="#" ${attr} class="m0">${esc(T(label))}</a>`;
    el.innerHTML = `<div class="card" data-card="benachrichtigungen"><h3>${esc(T('Benachrichtigungen'))}</h3>
      ${!d.postfach ? `<div class="banner a m-0-0-12"><span>${esc(T('E-Mails gehen erst, wenn das Vereinspostfach eingerichtet ist:'))} ${can('einstellungen') ? link('data-st-mail', 'Einstellungen › Postfach') : esc(T('ein Admin mit Recht „Einstellungen“ richtet es unter Einstellungen › Postfach ein.'))}</span></div>`
        : !d.vereinsname ? `<div class="banner a m-0-0-12"><span>${esc(T('Ohne Vereinsnamen verschickt Clubwerk keine E-Mails und keine Push-Hinweise:'))} ${can('einstellungen') ? link('data-st-verein', 'Einstellungen › Verein') : esc(T('ein Admin mit Recht „Einstellungen“ trägt ihn unter Einstellungen › Verein ein.'))}</span></div>` : ''}
      ${o.vorne || ''}
      <label class="f" data-feld="stoerungMail">${esc(T('E-Mail-Empfänger (mehrere mit Komma)'))}<textarea id="${k}Mail" data-grow rows="1" inputmode="email" autocomplete="off" spellcheck="false" maxlength="1300" placeholder="${esc(T('z. B. platzwart@dein-verein.de'))}">${esc(d.mail)}</textarea></label>
      <p class="muted s m-8-0-0">${esc(T(o.anlass))}</p>
      <p class="muted s m-8-0-0">${esc(T(o.push))} ${d.push ? esc(T('Der Vorstand hat diese Push-Hinweise freigegeben.')) : esc(T('Push-Hinweise dafür sind noch nicht freigegeben.'))} ${can('app') || can('einstellungen') ? link('data-st-push', 'Mitglieder-App › Benachrichtigungen') : ''}</p>
      ${d.ha === null ? '' : `<details class="mt10"><summary>${esc(T('Zusätzlich an Home Assistant (notify-Dienst, für Fortgeschrittene)'))}${d.ha ? ` · ${esc(d.ha)}` : ''}</summary>
        <label class="f mt10" data-feld="stoerungHa">${esc(T('Name des notify-Dienstes (optional)'))}<input id="${k}Ha" autocomplete="off" spellcheck="false" maxlength="90" value="${esc(d.ha)}" placeholder="${esc(T('z. B. mobile_app_handy_vorstand'))}"></label>
        <p class="muted s m-8-0-0">${esc(T('Der Name des Handys in Home Assistant (Mitteilungsdienst „notify“). Nur nötig, wenn die Meldungen auch in der Home-Assistant-App ankommen sollen.'))}</p></details>`}
      <div class="err ta-l" id="${k}Err"></div>
      <div class="btns"><button class="btn primary" id="${k}Save">${esc(T('Speichern'))}</button></div></div>`;
    watch(el);
    const on = (sel, fn) => { const a = el.querySelector(sel); if (a) a.onclick = e => { e.preventDefault(); fn(); }; };
    on('[data-st-mail]', () => GK.openSettings('mail'));
    on('[data-st-verein]', () => GK.openSettings('verein'));
    on('[data-st-push]', () => { sset('cw_appsec', 'push'); go('app'); });
    const btn = $(`${k}Save`);
    btn.onclick = () => busy(btn, async () => {
      formError($(`${k}Err`), '');
      try {
        if (o.speichern) await o.speichern();
        await api(`x/${o.mod}/stoerung`, 'PUT', { mail: $(`${k}Mail`).value, ...($(`${k}Ha`) ? { ha: $(`${k}Ha`).value } : {}) });
        clean(); toast(T('Gespeichert.')); await stoerungKarte(el, o);
      } catch (e) { formError($(`${k}Err`), e); }
    });
  }

  /** Mitglied löschen – derselbe Weg in „Mitglieder & Konten“ und in der Mitgliederverwaltung. Hängt es noch irgendwo
   *  (Beitrag, Zahler, Mannschaft, kommende Buchung …), löscht der Server nicht und nennt, was erst zu lösen ist. */
  async function deleteMember(m, done) {
    const nm = lastFirst(m.name, m.kind);
    if (!await ask(`„${nm}“ löschen?\n\nDas Konto verschwindet aus allen Listen und vom Tablet. Frühere Buchungen und Abrechnungen bleiben mit dem Namen erhalten.`)) return;
    try { await api('members/' + m.id, 'DELETE'); closeDialog(); toast(`„${nm}“ gelöscht.`); done(); }
    catch (e) {
      if (!e.links) { fail(e); return; }
      dialog(`<h2>„${esc(nm)}“ kann noch nicht gelöscht werden</h2><p class="muted">Bitte zuerst lösen:</p>
        <ul style="margin:8px 0 0;padding-left:20px;line-height:1.6">${e.links.map(l => `<li>${esc(l)}</li>`).join('')}</ul>
        <div class="btns"><button class="btn primary" id="dlOk" type="button">OK</button></div>`);
      $('dlOk').onclick = closeDialog;
    }
  }
  function dialog(html, wide = false) {
    const ov = $('overlay'), d = $('dialog'), h = () => (d.querySelector('h2') || {}).textContent;
    // Zeichnet sich ein offenes Fenster neu (z. B. nach „+“ in einer Liste oder „+ Gastspieler/in anlegen“), bleibt es, wo es war – vorher sprang es nach oben
    // und das gerade Aufgeklappte lag unter der Fußleiste. Innere Listen behalten ihren Scrollstand ebenso.
    const alt = ov.classList.contains('hidden') ? null : { t: h(), top: ov.scrollTop, innen: [...d.querySelectorAll('*')].filter(e => e.scrollTop > 0).map(e => [e.className, [...d.getElementsByClassName(e.className.split(' ')[0] || 'x')].indexOf(e), e.scrollTop]) };
    d.className = 'dialog' + (wide ? ' wide' : '');
    d.onchange = null;   // Ereignis-Handler eines früheren Dialogs (z. B. Serien-Dialog) gelten nicht weiter
    d.innerHTML = html;
    markRequired(d);
    ov.classList.remove('hidden');
    if (!alt || alt.t !== h()) dlgEingabe = false;
    if (alt && alt.t === h()) {
      alt.innen.forEach(([c, i, y]) => { const e = c && d.getElementsByClassName(c.split(' ')[0])[i]; if (e) e.scrollTop = y; });
      ov.scrollTop = alt.top;
    } else ov.scrollTop = 0;
    dialogMehr();
  }
  /* Fußleiste eines langen Fensters: Schatten, solange darunter noch Inhalt folgt – so sieht man, dass er weitergeht und nicht abgeschnitten ist */
  function dialogMehr() { const ov = $('overlay'), f = ov && $('dialog').querySelector(':scope > .btns:last-child'); if (f) f.classList.toggle('mehr', ov.scrollTop + ov.clientHeight < ov.scrollHeight - 2); }
  document.addEventListener('scroll', e => { if (e.target && e.target.id === 'overlay') dialogMehr(); }, { capture: true, passive: true });
  window.addEventListener('resize', dialogMehr);
  /* Knopfzeilen am Handy (Raster in admin.html): passt eine Beschriftung nicht einzeilig in die halbe Breite, steht die ganze Zeile in einer Spalte – gleich breit und einzeilig (09.11.2026) */
  (function () {
     let t = 0;
    /* Ohne die Zeile umzuschalten messen: Breite der Beschriftung (Schrift des Knopfs) plus Innenabstand gegen die Spaltenbreite des Rasters
       (auto-fit, mindestens 150 px, wie admin.html). Früher wurde die Markierung zum Messen kurz entfernt – das ließ die Seite kurz schrumpfen,
       und WebKit am Handy (resize schon beim Scrollen, Adressleiste) blieb danach 52 px vor dem Seitenende hängen (Prüfstand nicht-erreichbar, 09.11.2026). */
    const cv = document.createElement('canvas').getContext('2d');
    const textW = c => { const cs = getComputedStyle(c); cv.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`; return cv.measureText(c.textContent.replace(/\s+/g, ' ').trim()).width + (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) + (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.borderRightWidth) || 0); };
    const einspaltig = r => {
      const bs = [...r.children].filter(c => c.matches('.btn') && c.offsetParent !== null); if (bs.length < 2) return false;
      const cs = getComputedStyle(r), gap = parseFloat(cs.columnGap) || 0, W = r.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
      const cols = Math.max(1, Math.min(bs.length, Math.floor((W + gap) / (150 + gap)))); if (cols < 2) return false;
      const colW = (W - gap * (cols - 1)) / cols;
      return bs.length % cols !== 0 || bs.some(c => textW(c) > colW + 1);   // 3 Knöpfe in 2 Spalten: nie 2+1 mit halbem Knopf allein (Hauptknopf unter dem Nebenknopf) – dann alle untereinander in voller Breite
    };
    let breite = innerWidth;
    /* Zeilen in ausgeblendeten Bereichen (Reiter, aufklappbare Abschnitte) haben beim Aufbau keine Breite und lassen sich nicht messen: sie werden beobachtet
       und beim Sichtbarwerden neu gemessen – sonst blieb z. B. Einstellungen › Sicherheit am Handy zweispaltig mit Text am Knopfrand (14.11.2026). */
    const versteckt = new Set(), ro = new ResizeObserver(es => { let neu = false; es.forEach(e => { if (e.contentRect.width > 0 || !e.target.isConnected) { ro.unobserve(e.target); versteckt.delete(e.target); neu = neu || e.contentRect.width > 0; } }); if (neu) requestAnimationFrame(later); });   // erst im nächsten Bild messen: Layout-Änderung im Beobachter selbst gäbe „ResizeObserver loop …“
    const fit = () => { t = 0; if (innerWidth > 700 && !document.querySelector('[data-einspaltig]')) return; versteckt.forEach(r => { if (!r.isConnected) { ro.unobserve(r); versteckt.delete(r); } }); document.querySelectorAll(':is(.row, .btns, .acts):not(.tbl *, .knopfspalte, :has(> .btn.ico)):not(:has(> :not(.btn, span:empty))):has(> .btn ~ .btn)').forEach(r => { if (!r.offsetParent && !versteckt.has(r)) { versteckt.add(r); ro.observe(r); } const soll = innerWidth <= 700 && einspaltig(r); if (soll !== r.hasAttribute('data-einspaltig')) { if (soll) r.dataset.einspaltig = ''; else delete r.dataset.einspaltig; } }); };
    const later = () => { if (!t) { t = 1; queueMicrotask(fit); } };   // einmal je Änderungsschub, vor dem nächsten Bild
    CWDom.beobachte(later); window.addEventListener('resize', () => { if (innerWidth !== breite) { breite = innerWidth; later(); } }); later();
    if (document.fonts) { document.fonts.ready.then(later); document.fonts.addEventListener && document.fonts.addEventListener('loadingdone', later); }   // Webschrift geladen: Breiten neu messen (vorher misst die Ersatzschrift – „Bestellung jetzt senden“ lief in WebKit über)   // nur bei geänderter Breite (die Höhe ändert sich am Handy schon beim Scrollen)
  })();
  function closeDialog() { $('overlay').classList.add('hidden'); $('dialog').innerHTML = ''; dlgEingabe = false; }
  /* Escape und ein Klick neben das Fenster schließen es – ist schon etwas eingetippt, erst nach Rückfrage (nur Fenster mit „Abbrechen“: die anderen speichern sofort) */
  let dlgEingabe = false;
  $('dialog').addEventListener('input', e => { if (e.target.matches('textarea, input:not([type=checkbox], [type=radio], [type=search], [placeholder*="uchen"])')) dlgEingabe = true; });
  async function dialogWeg() {
    const abbr = [...$('dialog').querySelectorAll('.btns .btn')].some(b => [T('Abbrechen'), 'Abbrechen'].includes(b.textContent.trim()));
    if (dlgEingabe && abbr && !await ask('Eingaben verwerfen?\n\nWas du hier eingetragen hast, ist noch nicht gespeichert.', { ok: 'Verwerfen', danger: true })) return;
    closeDialog();
  }

  /* ---------- Rückfragen im eigenen Fenster (statt Browser-Dialog) ---------- */
  const nl2br = t => esc(t).replace(/\n/g, '<br>');
  /* Personen wie sortiert anzeigen: „Nachname, Vorname“ („von der Heide, Anna“) – gemeinsame Zerlegung aus names.js */
  const { lastFirst } = window.CWNames;
  const pName = m => esc(lastFirst(m.name, m.kind));
  /** Rückfrage-Fenster (#askBox) öffnen: bind(done) setzt die Knöpfe, Escape bricht überall gleich ab (→ cancel) */
  function askBoxOpen(html, cancel, bind) {
    const vorher = document.activeElement;
    return new Promise(resolve => {
      $('askBox').innerHTML = html;
      $('askOverlay').classList.remove('hidden');
      const key = e => { if (e.key === 'Escape') done(cancel); };
      const done = v => { $('askOverlay').classList.add('hidden'); document.removeEventListener('keydown', key); resolve(v);
        requestAnimationFrame(() => { const a = document.activeElement; if (vorher && vorher.isConnected && !vorher.closest('[inert]') && $('askOverlay').classList.contains('hidden') && (!a || a === document.body || a === $('dialog') || $('askBox').contains(a))) vorher.focus({ preventScroll: true }); });   // zurück an den Knopf, der gefragt hat
      };
      document.addEventListener('keydown', key);
      bind(done);
    });
  }
  /** ask(text, {title, ok, danger}) → Promise<boolean>. Erste Zeile wird zur Überschrift, wenn kein Titel angegeben ist. */
  function ask(text, o = {}) {
    const parts = String(text).split('\n\n');
    const title = o.title || parts.shift();
    const body = o.title ? String(text) : parts.join('\n\n');
    const danger = o.danger ?? (/löschen|entziehen|sperren|zurücknehmen|zurücksetzen|wiederherstellen|trennen|ausschalten|abmelden|neu starten|stornieren/i.test(title + body) || /entfernen|verwerfen/i.test(title));
    const okLabel = o.ok || (/löschen/i.test(title) ? 'Löschen' : /stornieren/i.test(title) ? 'Stornieren' : danger ? 'Ja, ausführen' : 'OK');
    return askBoxOpen(`<h2>${nl2br(title)}</h2>${body ? `<p>${nl2br(body)}</p>` : ''}
      <div class="btns">${o.okOnly ? '' : '<button class="btn ghost" id="askNo">Abbrechen</button>'}<button class="btn ${danger ? 'danger' : 'primary'}" id="askOk">${esc(okLabel)}</button></div>`, false, done => {
      if ($('askNo')) $('askNo').onclick = () => done(false);
      $('askOk').onclick = () => done(true);
      (danger && $('askNo') ? $('askNo') : $('askOk')).focus();   // Enter löst nie versehentlich etwas Endgültiges aus
    });
  }
  /** askText(text, value, {ok}) → Promise<string|null> */
  function askText(text, value = '', o = {}) {
    const parts = String(text).split(/\n+/); const title = parts.shift();
    const danger = o.danger ?? /löschen|entfernen|stornieren|wiederherstellen|ausschalten|anonymisieren|ablehnen|beenden/i.test(title);
    return askBoxOpen(`<h2>${esc(title)}</h2>${parts.length ? `<p>${nl2br(parts.join('\n'))}</p>` : ''}
        <label class="f mt14">${esc(o.label || (o.password ? 'Passwort' : 'Eingabe'))}<input id="askIn" value="${esc(value)}" autocomplete="off" type="${o.password ? 'password' : 'text'}"></label>
        <div class="btns">${o.okOnly ? '' : '<button class="btn ghost" id="askNo">Abbrechen</button>'}<button class="btn ${danger ? 'danger' : 'primary'}" id="askOk">${esc(o.ok || 'OK')}</button></div>`, null, done => {
      if ($('askNo')) $('askNo').onclick = () => done(null);
      $('askOk').onclick = () => done($('askIn').value);
      $('askIn').onkeydown = e => { if (e.key === 'Enter') done($('askIn').value); };
      $('askIn').focus(); $('askIn').select();
    });
  }

  /* ---------- Zeitgeber einer Ansicht ----------
     GK.later(fn, ms, owner) / GK.every(fn, ms, owner): laufen nur, solange owner (ein Element der Ansicht, z. B. Feld oder Karte)
     im Dokument steht – ohne owner nur, solange die Seite nicht gewechselt wurde. Ein Intervall endet dann von selbst.
     Sonst greifen verzögerte Abläufe (Vorschau, Zählen, Abfragen) nach dem Wechsel auf Elemente der alten Ansicht zu
     (Konsolenfehler) oder fragen den Server weiter ab. Rückgabe wie setTimeout (für clearTimeout/clearInterval). */
  const viewAlive = (gen, owner) => (owner ? owner.isConnected : go.gen === gen);
  function later(fn, ms, owner) { const gen = go.gen; return setTimeout(() => { if (viewAlive(gen, owner)) fn(); }, ms); }
  function every(fn, ms, owner) { const gen = go.gen; const h = setInterval(() => { if (viewAlive(gen, owner)) fn(); else clearInterval(h); }, ms); return h; }

  /* ---------- Karte neben einer Liste (.mlayout > .mcol > .mdetail) ----------
     GK.klebend(el): Die Karte klebt oben, solange sie ins Fenster passt. Ist sie höher, scrollt sie mit der Seite, bis ihr Ende zu sehen ist,
     und bleibt dann stehen (negatives top) – so gibt es nie einen eigenen Scrollbalken, und am Seitenende endet sie bündig mit der Liste. */
  const kleb = new Set();
  window.addEventListener('resize', () => kleb.forEach(f => f()));
  function klebend(el) {
    if (!el) return;
    const f = () => { if (!el.isConnected) { kleb.delete(f); return; } el.style.setProperty('--mtop', Math.min(20, window.innerHeight - el.offsetHeight - 20) + 'px'); };
    kleb.add(f); f(); if (window.ResizeObserver) new ResizeObserver(f).observe(el);
  }

  /* ---------- Ungespeicherte Änderungen ---------- */
  let dirty = false;
  let closeMenusBound = false;   // Seite „Module“: Klick-außerhalb-Listener nur einmal registrieren
  /** Formularbereich beobachten: jede Eingabe darin markiert „ungespeichert“. Beobachtet wird nur bis zum nächsten Seiten- oder Reiterwechsel
   *  (sonst zählte ein bleibender Bereich wie #main auf jeder späteren Seite mit). Suche, Filter, Sortierung und Reiter zählen nie. */
  const watched = new Set();
  const NODIRTY = '[data-nodirty], .filterbar, .tabtools, .tabs, .search, [role="search"], [type="search"], .srt-sel';
  function watch(el) { if (el) watched.add(el); }
  const unwatch = () => watched.clear();
  ['input', 'change'].forEach(ev => document.addEventListener(ev, e => {
    const t = e.target;
    if (!(t instanceof Element) || !t.matches('input, select, textarea') || t.closest(NODIRTY)) return;
    for (const w of watched) { if (!w.isConnected) watched.delete(w); else if (w.contains(t)) { dirty = true; return; } }
  }, true));
  const clean = () => { dirty = false; };
  async function leaveOk() {
    if (!dirty) return true;
    const ok = await ask('Änderungen verwerfen?\n\nDu hast hier etwas geändert, aber noch nicht gespeichert.', { ok: 'Verwerfen', danger: true });
    if (ok) dirty = false;
    return ok;
  }
  window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

  /** Reiterleiste (ein Baustein für alle Seiten): Schalter mit Attribut `attr` (z. B. data-tab), list = [[key, label]].
   *  opts: cur (aktiver Reiter), pick(k) (zeigt den Inhalt), role (role="tablist"/"tab"), label (aria-label), cls, id, badge(k) (HTML hinter der Beschriftung),
   *  leave (Standard: vor dem Wechsel nach ungespeicherten Änderungen fragen), stop (Klick nicht weitergeben). bar.show(k) wechselt, bar.reload() zeigt den aktuellen neu. */
  function tabBar(list, attr, { cur = null, pick, role = false, label = '', cls = '', id = '', badge = () => '', leave = true, stop = false }) {
    const bar = document.createElement('div'); bar.className = ('tabs ' + cls).trim(); if (id) bar.id = id;
    if (role) bar.setAttribute('role', 'tablist'); if (label) bar.setAttribute('aria-label', label);
    bar.innerHTML = list.map(([k, l]) => `<button type="button"${role ? ' role="tab"' : ''} ${attr}="${esc(k)}"${k === cur ? ' class="on"' : ''}>${esc(l)}${badge(k)}</button>`).join('');
    const show = async k => {
      if (k !== cur && leave && !(await leaveOk())) return;
      if (leave) unwatch();
      cur = k;
      bar.querySelectorAll(`[${attr}]`).forEach(b => { b.classList.toggle('on', b.getAttribute(attr) === k); if (b.getAttribute(attr) === k) revealTab(b); });
      await pick(k);
    };
    bar.querySelectorAll(`[${attr}]`).forEach(b => { b.onclick = e => { if (stop) e.stopPropagation(); show(b.getAttribute(attr)); }; });
    bar.show = show; bar.reload = () => { const k = cur; cur = null; return show(k); };
    return bar;
  }
  /** Reiter innerhalb einer Seite. tabs: [[key, label]], merkt sich den Reiter je Seite. */
  function tabs(el, key, list, onShow) {
    const store = `tab_${key}`;
    let cur = sessionStorage.getItem(store);
    if (!list.some(t => t[0] === cur)) cur = list[0][0];
    el.innerHTML = '<div class="tabbody"></div>';
    const body = el.querySelector('.tabbody');
    const bar = tabBar(list, 'data-tab', {
      pick: async k => { sessionStorage.setItem(store, k); body.innerHTML = '<p class="muted">Lade …</p>'; try { await onShow(k, body); } catch (e) { fail(e); } },
    });
    el.prepend(bar); bar.show(cur);
    return { reload: bar.reload };
  }
  /** Reiterleiste bei Platzmangel: aktiven Reiter mittig hineinscrollen und die Kanten weich auslaufen lassen (Hinweis auf weitere Reiter) */
  function tabFade(bar) {
    const more = bar.scrollWidth > bar.clientWidth + 1;
    bar.classList.toggle('more-l', more && bar.scrollLeft > 1);
    bar.classList.toggle('more-r', more && bar.scrollLeft + bar.clientWidth < bar.scrollWidth - 1);
    if (more && ![...bar.children].some(c => c.classList.contains('tabarrow'))) {   // Pfeile an den Kanten für die Maus (nur mit Zeigegerät sichtbar, admin.html); Tastatur und Wischen laufen über die Reiter selbst (Punkt 8)
      const mk = (c, ch) => { const x = document.createElement('span'); x.classList.add('tabarrow', c); x.setAttribute('aria-hidden', 'true'); x.innerHTML = icon('pfeil', 14);
        x.onclick = () => bar.scrollBy({ left: (c === 'l' ? -1 : 1) * Math.max(160, bar.clientWidth * .6), behavior: 'smooth' }); return x; };
      bar.prepend(mk('l')); bar.append(mk('r'));
      const on = [...bar.children].find(c => c.classList.contains('on')); if (on) return revealTab(on);   // die Pfeile verbreitern den Inhalt: sonst liegt der letzte Reiter halb unter dem Pfeil
    }
    if (!bar.dataset.fade) { bar.dataset.fade = '1'; bar.addEventListener('scroll', () => tabFade(bar), { passive: true }); }
  }
  /** Knöpfe der Reiterzeile neben die Reiter setzen, wenn beide Platz haben; sonst darunter (Klasse .beside, siehe admin.html) */
  function fitTools() {
    requestAnimationFrame(() => document.querySelectorAll('#main .tabrow:not(.detailrow)').forEach(row => {
      const t = [...row.children].find(c => c.classList.contains('tabs')), box = [...row.children].find(c => c.classList.contains('tabtools')); if (!t) return;
      row.classList.remove('beside', 'stack'); if (t.scrollWidth > t.clientWidth + 1) { if (box && box.childElementCount) row.classList.add('stack'); tabFade(t); return; }   // Reiter allein zu breit: wischbar wie am Handy
      if (box && box.childElementCount) {
        row.classList.add('beside'); if (t.scrollWidth > t.clientWidth + 1 || row.scrollWidth > row.clientWidth + 1 || box.offsetTop > t.offsetTop + 8) row.classList.remove('beside');
        if (!row.classList.contains('beside')) row.classList.add('stack');   // Knöpfe unter den Reitern: die Reiterleiste füllt die Zeile und schließt rechts bündig mit der Knopfreihe ab
      }
      tabFade(t);
    }));
  }
  function revealTab(b) {
    const bar = b.parentNode; if (!bar) return;
    if (bar.scrollWidth > bar.clientWidth) bar.scrollLeft = Math.max(0, b.offsetLeft - (bar.clientWidth - b.offsetWidth) / 2);
    tabFade(bar);
  }
  window.addEventListener('resize', () => { document.querySelectorAll('#main .tabs').forEach(tabFade); fitTools(); });
  $('overlay').addEventListener('mousedown', e => { if (e.target === $('overlay') && !$('dialog').dataset.sticky) dialogWeg(); });
  /* Fenster für Tastatur und Screenreader (WCAG 2.1.1, 2.4.3, 4.1.2; planung/leitfaeden.md): Ist ein Fenster offen, liegt der Fokus darin
     (das Fenster selbst, kein Feld – am Handy springt sonst die Tastatur auf), die Seite dahinter ist für Tab und Screenreader gesperrt (inert),
     nach dem Schließen geht der Fokus zurück an den Knopf, der es geöffnet hat. Escape schließt wie ein Klick neben das Fenster
     (nicht bei Fenstern, die das nicht erlauben – data-sticky). Rückfragen (#askOverlay) haben ihr eigenes Escape. Aussehen unverändert. */
  (function () {
    const ov = $('overlay'), ask = $('askOverlay'), dlg = $('dialog'), box = $('askBox');
    const offen = o => !o.classList.contains('hidden');
    let zurueck = null;
    const titel = (b, id) => { const h = b.querySelector('h2, h3'); if (h) { if (!h.id) h.id = id; b.setAttribute('aria-labelledby', h.id); } else b.removeAttribute('aria-labelledby'); };
    const sync = () => {
      const a = offen(ov), q = offen(ask), app = $('app');
      if (app) app.inert = a || q;
      ov.inert = q;   // Rückfrage über einem Fenster: nur die Rückfrage ist bedienbar
      if (a) titel(dlg, 'dialogT'); if (q) titel(box, 'askT');
      const top = q ? box : a ? dlg : null;
      if (top) { if (!top.contains(document.activeElement)) { if (!zurueck && document.activeElement !== document.body) zurueck = document.activeElement; top.focus({ preventScroll: true }); } return; }
      const z = zurueck; zurueck = null;
      if (z && z.isConnected && !z.closest('[inert]') && (document.activeElement === document.body || !document.activeElement)) z.focus({ preventScroll: true });
    };
    const mo = new MutationObserver(sync);
    [ov, ask].forEach(o => mo.observe(o, { attributes: true, attributeFilter: ['class'] }));
    [dlg, box].forEach(b => mo.observe(b, { childList: true }));
    document.addEventListener('keydown', e => { if (e.key !== 'Escape' || offen(ask) || e.defaultPrevented) return;
      const drueber = document.getElementById('artDlg');   // Artikel-Fenster über dem Beleg: nur dieses schließt
      if (drueber) drueber.querySelector('[data-a="cancel"]').click(); else if (offen(ov) && !dlg.dataset.sticky) dialogWeg(); });
  })();

  /* Lange Tabellen: erst 150 Zeilen, der Rest auf Knopfdruck – sonst baut der Browser tausende Zeilen auf einmal auf.
     rows: fertige <tr>-Zeilen, cols: Spaltenzahl. Knöpfe in den Zeilen über einen Klick auf die Tabelle anbinden, dann wirken sie auch in nachgeladenen Zeilen. */
  const MORE_STEP = 150, moreRest = new Map(); let moreSeq = 0;
  const moreRow = (id, left, cols) => `<tr class="more"><td colspan="${cols}" style="text-align:center"><button class="btn small" type="button" data-more="${id}">Weitere ${Math.min(MORE_STEP, left)} anzeigen</button> <span class="muted s">noch ${left}</span></td></tr>`;
  /** paged (optional): { total, loaded(), load() } – der Server liefert die Seiten, der Knopf holt die nächste (load gibt fertige Zeilen zurück) */
  function moreRows(rows, cols, paged) {
    if (paged) {
      const id = String(++moreSeq); moreRest.set(id, { rows: [], cols, paged });
      if (moreRest.size > 20) moreRest.delete(moreRest.keys().next().value);
      return rows.join('') + moreRow(id, paged.total - paged.loaded(), cols);
    }
    if (rows.length <= MORE_STEP) return rows.join('');
    const id = String(++moreSeq); moreRest.set(id, { rows: rows.slice(MORE_STEP), cols });
    if (moreRest.size > 20) moreRest.delete(moreRest.keys().next().value);   // Listen früherer Ansichten vergessen
    return rows.slice(0, MORE_STEP).join('') + moreRow(id, rows.length - MORE_STEP, cols);
  }
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-more]'), m = b && moreRest.get(b.dataset.more); if (!m) return;
    const tr = b.closest('tr'), table = tr.closest('table');
    let next;
    if (m.paged) {
      if (b.disabled) return; b.disabled = true;
      try { next = await m.paged.load(); } catch (err) { b.disabled = false; return fail(err); }
      const left = m.paged.total - m.paged.loaded();
      tr.insertAdjacentHTML('beforebegin', next.join('') + (left > 0 && next.length ? moreRow(b.dataset.more, left, m.cols) : ''));
      tr.remove(); if (left <= 0 || !next.length) moreRest.delete(b.dataset.more);
    } else {
      next = m.rows.splice(0, MORE_STEP);
      tr.insertAdjacentHTML('beforebegin', next.join('') + (m.rows.length ? moreRow(b.dataset.more, m.rows.length, m.cols) : ''));
      tr.remove(); if (!m.rows.length) moreRest.delete(b.dataset.more);
    }
    labelTables(table.parentNode);
  });

  /* Handy: Spaltennamen an jede Tabellenzelle hängen (für die Kartenansicht) */
  /* Liste in Kartenform: Die letzte Betragsspalte steht in jeder Karte an derselben Stelle – am Ende der Zeile, rechtsbündig (k-betrag, admin.html). Auch ohne Kopfzeile; Betrag deutsch oder englisch */
  function betragSpalte(t) {
    const alle = [...t.querySelectorAll('tr')].filter(tr => tr.querySelector('td')), n = Math.max(0, ...alle.map(tr => tr.children.length)), zeilen = alle.filter(tr => tr.children.length === n);
    const geld = z => z.matches('td.r:not(.k-weg):not(.k-oben):not(.k-feld)') && /^[+\-−–]?\s?(\d[\d.]*,\d\d\s?€|€\s?\d[\d,]*\.\d\d)$/.test(z.textContent.trim());
    let c = n - 1; while (c > 0 && !zeilen.some(tr => geld(tr.children[c]))) c--;
    alle.forEach(tr => [...tr.children].forEach((z, k) => { const an = c > 0 && k === c && tr.children.length === n; if (z.classList.contains('k-betrag') !== an) z.classList.toggle('k-betrag', an); }));
  }
  function labelTables(root) {
    root.querySelectorAll('table.tbl').forEach(t => {
      if (t.classList.contains('kompakt')) betragSpalte(t);
      const head = t.querySelector('tr'); if (!head || !head.querySelector('th')) return;
      const names = [...head.children].map(th => th.textContent.trim());
      /* Zahlen (auch mit Einheit) sind am Handy ohne Spaltenüberschrift nicht zu deuten („72,75 h 0 h 72,75 h“): reine Zahlen bekommen sie immer, Werte mit Einheit, sobald zwei Spalten dieselbe Einheit haben (k-zahl) */
      const kompakt = t.classList.contains('kompakt'), REIN = /^[+\-−–]?\s?\d[\d.]*(,\d+)?$/, WERT = /^[+\-−–]?\s?\d[\d.]*([,:]\d+)?\s?(€|h|Std\.|Min\.|%|Stück)?$/, DATUM = /^\d{1,2}\.\d{1,2}\.(\d{2,4})?$/;
      const zahl = z => { const v = z.textContent.trim(); return !DATUM.test(v) && (WERT.test(v) || Boolean(z.querySelector('input:not([type=checkbox]):not([type=radio])'))); };
      const EIN = z => (z.textContent.trim().match(/[^\d\s.,:+\-−–]+$/) || [''])[0], spalten = {}; if (kompakt) t.querySelectorAll('tr').forEach(tr => { if (tr !== head) [...tr.children].forEach((z, c) => { if (c && !z.classList.contains('k-weg') && zahl(z) && !REIN.test(z.textContent.trim())) (spalten[EIN(z)] = spalten[EIN(z)] || new Set()).add(c); }); });
      t.querySelectorAll('tr').forEach(tr => { if (tr === head) return; let i = 0; [...tr.children].forEach(td => {
        if (!td.hasAttribute('data-label')) td.setAttribute('data-label', td.colSpan > 1 ? '' : names[i] || '');
        if (t.classList.contains('kompakt') && td.tagName === 'TD') td.classList.toggle('k-lang', td.textContent.trim().length > 40);
        /* Liste (Handy, Tablet): eine reine Zahl (auch Datum oder Uhrzeit allein) ohne Einheit oder Wort verliert ohne Spalte ihren Sinn („24“, „0“ – Gebinde? Mindestbestand?) – sie bekommt ihre Spaltenüberschrift als kleine graue Beschriftung (k-zbl); „–“ ohne Wert fällt in der Tablet-Liste weg (k-dash) */
        if (t.classList.contains('kompakt') && td.tagName === 'TD') { const v = td.textContent.trim(); td.classList.toggle('k-zbl', i > 0 && !td.classList.contains('k-lbl') && /^([+\-−–]?\d+([.,]\d{1,3})?|\d{1,2}\.\d{1,2}\.(\d{2,4})?|\d{1,2}:\d{2})$/.test(v) && !!(td.getAttribute('data-label') || names[i])); td.classList.toggle('k-dash', v === '–'); td.classList.toggle('k-zahl', i > 0 && !td.classList.contains('k-lbl') && zahl(td) && (REIN.test(v) || (spalten[EIN(td)] || '').size > 1) && !!td.getAttribute('data-label')); }   // Handy-Liste: nur lange Werte teilen sich den Rest der Zeile (dürfen mit … enden), kurze stehen ganz da
        // Wert + Zusatzzeile (z. B. „jährlich“ / „anteilig“) zusammenhalten, damit die Kartenansicht sie rechtsbündig untereinander zeigt
        if (td.tagName === 'TD' && !td.classList.contains('r') && !td.querySelector(':scope > .tcell, input, select, textarea, button')
          && [...td.childNodes].filter(n => n.nodeType === 1 || (n.nodeType === 3 && n.textContent.trim())).length > 1) {
          const w = document.createElement('div'); w.className = 'tcell'; while (td.firstChild) w.appendChild(td.firstChild); td.appendChild(w);
        }
        i += td.colSpan || 1; }); });
      /* Spalten ohne einen einzigen Wert (jede Zelle leer, kein Knopf, Feld oder Schild) fallen samt Kopf weg – sonst bleibt eine leere Spalte mit Lücke
         (Fehler 11.11.2026: „Abteilungen“ ohne Inhalt). Nur Tabellen, deren Zeilen alle so viele Zellen haben wie der Kopf. */
      const rows = [...t.querySelectorAll('tr')].filter(tr => tr !== head), n = head.children.length;
      if (rows.length && rows.every(tr => tr.children.length === n && !tr.querySelector('[colspan]')) && !t.classList.contains('k-alle-spalten')) {
        const inhalt = ['img', 'svg', 'input', 'select', 'textarea', 'button', 'a', '.pill', '.av'].join(',');
        for (let c = 0; c < n; c++) {
          const leer = rows.every(tr => { const z = tr.children[c]; return !z.textContent.trim() && !z.querySelector(inhalt); });
          head.children[c].classList.toggle('k-leer', leer); rows.forEach(tr => tr.children[c].classList.toggle('k-leer', leer));
        }
      }
    });
  }
  /* Einzeilige Textfelder, die nie abschneiden: <textarea data-grow rows="1"> bricht langen Text um und wächst mit (Enter schaltet nicht um, Zeilenumbrüche fallen weg).
     Für Werte, die länger als das Feld sein können (Betreff, Link, Bezeichnung); wer den Wert per Skript setzt, ruft GK.fit(feld) auf. */
  const growFit = t => { t.style.height = 'auto'; t.style.height = Math.max(40, t.scrollHeight + (t.offsetHeight - t.clientHeight)) + 'px'; };
  const growAll = root => root.querySelectorAll('textarea[data-grow]').forEach(growFit);
  document.addEventListener('input', e => { const t = e.target; if (t.matches && t.matches('textarea[data-grow]')) { if (/\n/.test(t.value)) t.value = t.value.replace(/\s*\n\s*/g, ' '); growFit(t); } });
  document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches && e.target.matches('textarea[data-grow]')) e.preventDefault(); });
  addEventListener('resize', () => growAll(document));
  CWDom.beobachte(() => { labelTables(document); growAll(document); }, { ziel: document.getElementById('app') });
  CWDom.beobachte(() => { labelTables($('dialog')); growAll($('dialog')); }, { ziel: $('dialog') });

  /* ---------- Anmeldung ---------- */
  let me = null, permCat = [];   // permCat: Rechte je eingeschaltetem Modul mit Namen (Hinweis „Dafür fehlt dir das Recht …“)
  const can = p => Boolean(me && me.perms.includes(p));

  let SCHEME = 'http';   // Schema der direkten Adressen (Tablet, Mitglieder-App, Beregnung)
  const AFTER_SHELL = [];   // nach dem Aufbau der Verwaltung (GK.afterShell), z. B. der Einrichtungs-Assistent beim ersten Start
  let tabletPwMissing = false, clubNetsMissing = false, tabletOnUI = true;   // tabletOnUI: Tablet im Vereinsheim eingeschaltet (Einstellungen › Tablet)
  let startStatus = null, startSettings = null;   // Antwort von api/admin/status beim letzten Start (Demo-Hinweis u. a.)
  async function start() {
    // Anfrage schon aus dem Kopf der Seite (theme-init.js, data-start): Anmeldestand, Module und Vereinsauftritt in einem Umlauf
    const pre = window.CW_START; window.CW_START = null;
    const s = (pre && await pre.catch(() => null)) || await fetch('api/admin/status?ext=1').then(r => r.json());
    if (s.brand) brand = s.brand; else await loadBrand();
    permCat = s.permCatalog || [];
    SCHEME = s.https ? 'https' : 'http'; tabletOnUI = s.tablet !== false;
    if (!s.configured) return showSetup(s.modules || [], s);
    if (!s.loggedIn) return showLogin();
    if (s.mustChange) return showStartPw(s.mustChange);
    startStatus = s;
    me = s.user; tabletPwMissing = Boolean(s.tabletPwMissing); clubNetsMissing = Boolean(s.clubNetsMissing);
    startSettings = s.ext && s.ext.settings;   // Grundeinstellungen kamen mit (spart api/admin/settings beim Aufbau)
    await loadExtensions(s.ext).catch(() => {});
    showShell();
    AFTER_SHELL.forEach(fn => Promise.resolve().then(fn).catch(e => console.warn(e)));
    if (brand.iconNeeded) makeAppIcon().catch(e => console.warn('App-Symbol:', e));
  }

  /* ---------- Erweiterungen: Verwaltungsseiten der aktiven Erweiterungen ----------
     Mitgelieferte Module bringen ein Verzeichnis ihrer Anmeldungen mit (verwaltung-index.json, zur Bauzeit erzeugt): daraus entstehen Seitenleiste, Reiter,
     Suche und Detail-Arten sofort, das Skript lädt erst beim Öffnen einer seiner Seiten (loadModule). Fremd-Module ohne Verzeichnis laden wie bisher sofort.
     „?alle=1“ in der Adresse lädt alle Module sofort (Gleichlauf-Prüfung in der Testreihe admintempo). */
  let extLoaded = new Set();
  let loadingExt = null;   // Modul, dessen admin.js gerade lädt – registerPage merkt sich so, welche Seite zu welchem Modul gehört
  const LAZY = {};         // Modul → { id, version, scripts }, solange sein Skript noch nicht geladen ist
  const MODLOAD = {};      // Modul → laufendes Laden (Promise)
  const PROVIDES = {};     // Baustein für Kernseiten (z. B. drinksCollect) → Modul, das ihn bereitstellt
  const ALLE = /[?&]alle=1\b/.test(location.search);
  const extUrl = (x, f) => `x/${x.id}/${f}?v=${encodeURIComponent(x.version)}`;
  /** Läuft gerade das Skript eines nachgeladenen Moduls (Rückgabe: seine id)? Seine Anmeldungen stehen dann schon aus dem Verzeichnis da. */
  const lazyNow = () => { const c = document.currentScript; return (c && c.dataset && c.dataset.cwLazy) || ''; };
  async function loadExtensions(pre) {
    const r = pre || await api('extensions');
    cache.extLinks = r.links || [];
    cache.modules = r.modules || [];
    cache.nurAnschreiben = Boolean(r.nurAnschreiben);
    cache.appModules = r.appModules || [];
    cache.navLayout = r.navLayout || null;
    cache.hidden = new Set(r.hidden || []);
    const variante = x => (ALLE || !Array.isArray(x.index) ? null : x.index.find(v => Object.entries(v.wenn || {}).every(([m, on]) => cache.modules.includes(m) === on)));
    // Fremd-Module: alle Skripte gleichzeitig anfordern, ausgeführt werden sie unten der Reihe nach, damit registerPage jedes Skript seinem Modul zuordnet
    for (const x of r.ui) if (!extLoaded.has(x.id) && !variante(x)) for (const f of [...(x.scripts || []), 'admin.js']) {
      const l = document.createElement('link'); l.rel = 'preload'; l.as = 'script'; l.href = extUrl(x, f); document.head.appendChild(l);
    }
    for (const x of r.ui) {   // Reihenfolge wie beim sofortigen Laden – Seitenleiste und Suche sind dann gleich
      if (extLoaded.has(x.id)) continue;
      extLoaded.add(x.id);
      const v = variante(x);
      if (v) { LAZY[x.id] = { id: x.id, version: x.version, scripts: x.scripts || [] }; loadingExt = x.id; try { v.aufrufe.forEach(a => replay(x.id, a)); } finally { loadingExt = null; } continue; }
      loadingExt = x.id;
      // erst die gemeinsamen Skripte des Moduls (z. B. Kacheln, die auch Tablet und App nutzen), dann admin.js – alle mit Modulversion
      for (const f of [...(x.scripts || []), 'admin.js']) await new Promise(res => {
        const sc = document.createElement('script');
        sc.src = extUrl(x, f);
        sc.onload = res; sc.onerror = () => { console.error('Erweiterung', x.id, f, 'konnte nicht geladen werden'); res(); };
        document.head.appendChild(sc);
      });
      loadingExt = null;
    }
  }
  /** Eine Anmeldung aus dem Verzeichnis nachspielen – wie das Skript sie beim Laden machen würde, nur ohne dessen Code */
  function replay(id, [name, a, b, c]) {
    const G = window.GK;
    if (name === 'registerPage') { const r = lazyRender(id, a.key); G.registerPage({ ...a, render: r }); }
    else if (name === 'registerSearch') G.registerSearch(a);
    else if (name === 'regroup') G.regroup(a, b, c);
    else if (name === 'relabel') G.relabel(a, b);
    else if (name === 'kontoauszugRegister') { if (G.kontoauszugRegister) G.kontoauszugRegister(a, b); }
    else if (name === 'registerDetail') { if (/^[a-z0-9-]+$/.test(a.key) && a.page) DETAIL[a.key] = { page: a.page, back: a.back || 'Zurück', perm: a.perm, lazy: id }; }
    else if (name === 'registerHit') { if (/^[a-z0-9-]+$/.test(a)) HIT[a] = { tab: b && b.tab, lazy: id }; }
    else if (name === 'stellt') PROVIDES[a] = id;
  }
  /** Platzhalter für die Seite eines noch nicht geladenen Moduls: lädt das Modul, dann zeichnet die echte Seite */
  function lazyRender(id, key) {
    const r = async (...a) => {
      await loadModule(id);
      if (RENDER[key] === r) throw new Error('Seite nicht gefunden.');
      return RENDER[key](...a);
    };
    r.cwLazy = id;
    return r;
  }
  /** Skripte eines Moduls laden (gemeinsame Skripte zuerst, gleichzeitig angefordert, der Reihe nach ausgeführt); einmal je Modul */
  function loadModule(id) {
    const x = LAZY[id];
    if (!x) return Promise.resolve();
    if (MODLOAD[id]) return MODLOAD[id];
    const urls = [...x.scripts, 'admin.js'].map(f => extUrl(x, f));
    MODLOAD[id] = Promise.all(urls.map(u => new Promise((ok, no) => {
      const sc = document.createElement('script');
      sc.src = u; sc.async = false; sc.dataset.cwLazy = id;
      sc.onload = ok;
      sc.onerror = () => { sc.remove(); fetch(u, { method: 'HEAD' }).then(r => no(Object.assign(new Error(), { modulAlt: r.status === 409 }))).catch(() => no(new Error())); };
      document.head.appendChild(sc);
    }))).then(() => { delete LAZY[id]; }, e => {
      delete MODLOAD[id];
      document.querySelectorAll('script[data-cw-lazy="' + id + '"]').forEach(s => s.remove());
      throw Object.assign(e, { modulFehlt: true });
    });
    return MODLOAD[id];
  }
  /** Seite eines Moduls ließ sich nicht laden: klare Meldung statt leerer Seite – Netz weg („Erneut versuchen“) oder Clubwerk inzwischen aktualisiert („Neu laden“) */
  function modulFehltPage(e) {
    const m = $('main'); if (!m) return;
    m.innerHTML = e.modulAlt
      ? `<div class="card" id="modFehlt" style="max-width:760px"><h3>Clubwerk wurde aktualisiert</h3><p class="muted m-0-0-6">Diese Seite gehört zur neuen Version. Bitte die Verwaltung neu laden.</p><div class="row"><button type="button" class="btn primary" id="modNeu">Neu laden</button></div></div>`
      : `<div class="card" id="modFehlt" style="max-width:760px"><h3>Seite konnte nicht geladen werden</h3><p class="muted m-0-0-6">Bitte die Verbindung prüfen und es erneut versuchen.</p><div class="row"><button type="button" class="btn primary" id="modNochmal">Erneut versuchen</button></div></div>`;
    if ($('modNeu')) $('modNeu').onclick = () => location.reload();
    if ($('modNochmal')) $('modNochmal').onclick = () => go(hashOf());
  }

  let brand = { logo: null };
  /** Aus dem Vereinslogo ein quadratisches PNG fürs Handy (Home-Bildschirm) zeichnen und hochladen:
   *  Hintergrund in Vereinsfarbe, Logo groß (leere Ränder abgeschnitten) mit schmalem weißem Rahmen –
   *  rundes Logo im weißen Ring, eckiges im weißen Rahmen mit runden Ecken. Neu bei Logo- oder Farbwechsel. */
  async function makeAppIcon() {
    if (!brand.logo) return;
    const img = new Image();
    await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = brand.logo; });
    const w0 = img.naturalWidth || img.width || 512, h0 = img.naturalHeight || img.height || 512;
    // leere (durchsichtige oder weiße) Ränder des Logos finden
    const t = document.createElement('canvas'); t.width = w0; t.height = h0; const tg = t.getContext('2d', { willReadFrequently: true });
    tg.drawImage(img, 0, 0, w0, h0);
    let x0 = 0, y0 = 0, x1 = w0, y1 = h0;
    try {
      const d = tg.getImageData(0, 0, w0, h0).data, ink = (x, y) => { const i = (y * w0 + x) * 4; return d[i + 3] > 24 && (d[i] < 235 || d[i + 1] < 235 || d[i + 2] < 235); };
      let a = w0, b = h0, c2 = -1, e = -1;
      for (let y = 0; y < h0; y += 1) for (let x = 0; x < w0; x += 1) if (ink(x, y)) { if (x < a) a = x; if (x > c2) c2 = x; if (y < b) b = y; if (y > e) e = y; }
      if (c2 > a && e > b) { x0 = a; y0 = b; x1 = c2 + 1; y1 = e + 1; }
    } catch (err) { /* Bild nicht lesbar – ganzes Logo nehmen */ }
    if (!(x1 - x0 < w0 || y1 - y0 < h0) && !(() => { try { const d = tg.getImageData(0, 0, w0, h0).data; for (let i = 3; i < d.length; i += 16) if (d[i] > 24) return true; return false; } catch (err) { return true; } })())
      throw new Error('Logo ließ sich nicht zeichnen (leer)');   // sonst landet ein unsichtbares Bild in E-Mails und PDFs
    /* Ausschnitt nur über Zielkoordinaten zeichnen: Die Quell-Koordinaten von drawImage messen bei einem SVG ohne eigene Größe (nur viewBox)
       nicht in naturalWidth/-Height, der Ausschnitt verrutschte und das Logo kam halb heraus. */
    const zeichne = (g, dx, dy, kx, ky = kx) => g.drawImage(img, dx - x0 * kx, dy - y0 * ky, w0 * kx, h0 * ky);
    const w = x1 - x0, h = y1 - y0, round = Math.abs(w / h - 1) < 0.12;
    /* zwei Fassungen: normal (Logo samt Rahmen 80 % der Fläche) und „maskable“ für Android (planung/leitfaeden-2.md) – dort liegt das
       Logo samt Rahmen ganz im Kreis mit 78 % Durchmesser (Sicherheitszone 80 %), weil Android rund oder als Tropfen zuschneidet */
    const S = 512, F = 14;
    for (const mask of [true, false]) {
      const c = document.createElement('canvas'); c.width = c.height = S;
      const g = c.getContext('2d');
      g.fillStyle = /^#[0-9a-f]{6}$/i.test(brand.color || '') ? brand.color : '#1f6b3a'; g.fillRect(0, 0, S, S);
      const box = S * 0.80, D = S * 0.78, q = w * w + h * h;
      let k = Math.min((box - 2 * F) / w, (box - 2 * F) / h);
      if (mask) k = Math.min(k, round ? (D - 2 * F) / Math.max(w, h) : (-4 * F * (w + h) + Math.sqrt(16 * F * F * (w + h) ** 2 - 4 * q * (8 * F * F - D * D))) / (2 * q));   // Ecken des Rahmens auf dem Kreis
      const dw = w * k, dh = h * k, dx = (S - dw) / 2, dy = (S - dh) / 2;
      g.fillStyle = '#ffffff';
      if (round) { g.beginPath(); g.arc(S / 2, S / 2, dw / 2 + F, 0, Math.PI * 2); g.fill(); g.save(); g.beginPath(); g.arc(S / 2, S / 2, dw / 2, 0, Math.PI * 2); g.clip(); }
      else { const r = 40; g.beginPath(); g.roundRect ? g.roundRect(dx - F, dy - F, dw + 2 * F, dh + 2 * F, r) : g.rect(dx - F, dy - F, dw + 2 * F, dh + 2 * F); g.fill(); g.save(); g.beginPath(); g.rect(dx, dy, dw, dh); g.clip(); }   // nur der Ausschnitt, nicht der ganze Bildrand
      zeichne(g, dx, dy, k);
      g.restore();
      const blob = await new Promise(r => c.toBlob(r, 'image/png'));
      await fetch('api/admin/logo-icon' + (mask ? '?art=maskable' : ''), { method: 'POST', headers: { 'X-Clubwerk': '1', 'Content-Type': 'image/png' }, body: blob });
    }
    // dazu das Logo selbst als PNG (leere Ränder abgeschnitten, durchsichtig) – für PDFs (Beitrittserklärung, Rechnungen) und E-Mails,
    // die kein SVG darstellen können
    const L = 800, kk = Math.min(1, L / Math.max(w, h)) * (Math.max(w, h) < 400 ? 400 / Math.max(w, h) : 1), pc = document.createElement('canvas');
    pc.width = Math.round(w * kk); pc.height = Math.round(h * kk);
    zeichne(pc.getContext('2d'), 0, 0, pc.width / w, pc.height / h);
    const pblob = await new Promise(r => pc.toBlob(r, 'image/png'));
    await fetch('api/admin/logo-png', { method: 'POST', headers: { 'X-Clubwerk': '1', 'Content-Type': 'image/png' }, body: pblob });
    brand.iconNeeded = false;
  }
  /** nach Farb- oder Logowechsel: Symbol neu zeichnen, wenn nötig */
  const refreshIcon = () => loadBrand().then(() => { if (brand.iconNeeded && can('einstellungen')) return makeAppIcon(); }).catch(e => console.warn('App-Symbol:', e));
  const loadBrand = () => fetch('api/branding').then(r => r.json()).then(b => { brand = b; }).catch(() => {});
  const logoImg = cls => (brand.logo ? `<div class="${cls}"><img src="${esc(brand.logo)}" alt="Vereinslogo" data-logo></div>` : '');
  const wireLogos = () => document.querySelectorAll('img[data-logo]').forEach(i => { i.onerror = () => i.parentNode.remove(); });

  /* Erster Start (noch kein Adminkonto): Willkommen, Sprache, Admin-Konto – danach führt der Einrichtungs-Assistent weiter (einrichtung.js) */
  function showSetup(mods = [], st = {}) {
    window.GK.firstStart(st, logoImg('loginlogo'));
    wireLogos();
  }

  /* Verwaltung am Tablet (verwaltung.html bettet …/tadmin/admin.html ein, eigene Sitzung): nach 60 s ohne Eingabe abmelden – das Tablet
     steht für alle zugänglich. Direkt aufgerufen (admin.html, Seitenleiste von Home Assistant) bleibt man angemeldet; die Abmeldung
     am Tablet beendet nur die Tablet-Sitzung. */
  const onTablet = /\/tadmin\//.test(location.pathname);
  /* 10 s vorher erscheint ein Hinweis mit Countdown und „Angemeldet bleiben“ (WCAG 2.2.1, Entscheidung 11.11.2026; CWZeit in
     theme-init.js). Der Knopf und jede andere Eingabe geben wieder 60 s; der Knopf fragt dabei den Server, damit dessen Sitzung mitläuft. */
  const IDLE_MS = 60000, WARN_MS = 10000;
  if (onTablet) {
    let last = Date.now(), ab = false;
    ['pointerdown', 'keydown', 'input', 'wheel', 'touchstart', 'scroll'].forEach(ev => window.addEventListener(ev, () => { last = Date.now(); }, { capture: true, passive: true }));
    setInterval(async () => {
      const z = Date.now() - last;
      if (ab) return;
      if (!me || z < IDLE_MS - WARN_MS) { if (window.CWZeit.offen()) window.CWZeit.weg(); return; }
      if (z < IDLE_MS) {
        if (!window.CWZeit.offen()) window.CWZeit.hinweis({ titel: 'Du wirst gleich abgemeldet', text: 'Ohne Eingabe endet die Anmeldung an diesem Tablet in wenigen Sekunden.',
          knopf: 'Angemeldet bleiben', ende: last + IDLE_MS, weiter: () => { last = Date.now(); api('status').then(s => { if (!s.loggedIn) showLogin(); }).catch(() => {}); } });
        return;
      }
      window.CWZeit.weg(); ab = true;
      await api('logout', 'POST', {}).catch(() => {});
      ab = false; closeDialog(); showLogin(); toast('Nach einer Minute ohne Eingabe abgemeldet.');
    }, 500);
  }

  function showLogin() {
    me = null;
    $('app').innerHTML = `<main class="login card">${logoImg('loginlogo')}<h2 class="page" role="heading" aria-level="1">Verwaltung</h2>
      <p class="lead">Clubwerk – bitte anmelden.</p>
      <form id="lf" class="loginform"><label class="f">Benutzername<input id="un" autocomplete="username" autocapitalize="none" autofocus></label>
      <label class="f">Passwort<input type="password" id="pw" autocomplete="current-password"></label>
      <button class="btn primary">Anmelden</button><span class="err" id="err" role="alert"></span></form>
      ${window.top === window && tabletOnUI ? '<p class="muted s" style="margin-top:18px"><a href="./">Zurück zur Buchungsseite</a></p>' : ''}</main>`;
    wireLogos();
    $('lf').onsubmit = async e => {
      e.preventDefault();
      try { await api('login', 'POST', { username: $('un').value, password: $('pw').value }); start(); } catch (err) { $('err').textContent = err.message; }
    };
  }

  /* Startpasswort (vom Admin vergeben): nach der Anmeldung nur dieser Bildschirm – der Server lässt bis dahin nichts anderes zu */
  function showStartPw(who) {
    me = null;
    $('app').innerHTML = `<main class="login card">${logoImg('loginlogo')}<h2 class="page" role="heading" aria-level="1">Eigenes Passwort festlegen</h2>
      <p class="lead">${esc(T('Hallo {0}, dein Passwort hat ein Admin vergeben. Lege jetzt ein eigenes fest – erst danach geht es weiter.', [who.name || who.username]))}</p>
      <form id="spf" class="loginform"><input type="text" autocomplete="username" value="${esc(who.username)}" hidden>
      <label class="f">Startpasswort<input type="password" id="spCur" autocomplete="current-password" autofocus></label>
      <label class="f">Neues Passwort (mind. 8 Zeichen)<input type="password" id="spNew" autocomplete="new-password"></label>
      <label class="f">Neues Passwort wiederholen<input type="password" id="spNew2" autocomplete="new-password"></label>
      <button class="btn primary">Passwort festlegen</button><span class="err" id="spErr" role="alert"></span></form>
      <p class="muted s" style="margin-top:18px"><a href="admin.html" id="spOut">Abmelden</a></p></main>`;
    wireLogos();
    $('spOut').onclick = async e => { e.preventDefault(); await api('logout', 'POST', {}).catch(() => {}); showLogin(); };
    $('spf').onsubmit = async e => {
      e.preventDefault();
      const cur = $('spCur').value, nw = $('spNew').value;
      if (nw !== $('spNew2').value) { formError($('spErr'), T('Die beiden neuen Passwörter stimmen nicht überein.')); return; }
      if (nw && nw === cur) { formError($('spErr'), T('Bitte ein neues Passwort wählen, nicht das Startpasswort.')); return; }
      try { await api('password', 'POST', { current: cur, next: nw }); toast('Eigenes Passwort festgelegt.'); start(); } catch (err) { formError($('spErr'), err.message); }
    };
  }

  /* ---------- Rahmen ---------- */
  // [Seite, Titel, nötiges Recht (null = alle Admins)]
  let tabToolsOwner = null;   // Inhalt, zu dem die Knöpfe in der Reiterzeile gehören
  /* Reiterzeile pflegen: Knöpfe entfernen, wenn ihr Inhalt verschwindet; eine Knopfleiste (.toolbar mit nur Knöpfen) ganz oben im
     Seiteninhalt wandert automatisch rechts in die Reiterzeile – so stehen „+ Neu …“ und Co. auf allen Seiten an derselben Stelle */
  CWDom.beobachte(ms => {
    if (ms.some(m => (m.target.nodeType === 1 && m.target.closest('#main .tabrow > .tabtools')) || [...m.addedNodes].some(n => n.nodeType === 1 && (n.matches('.tabrow') || n.querySelector('.tabrow'))))) fitTools();   // Knöpfe, die eine Seite selbst in die Reiterzeile setzt (z. B. „Einrichtung fortsetzen“): neben oder unter den Reitern, bündig
    if (tabToolsOwner && !document.body.contains(tabToolsOwner)) { tabToolsOwner = null; const b = $('tabTools'); if (b) b.innerHTML = ''; }
    const box = $('tabTools'), row = box && box.parentElement; if (!row || row.parentElement !== $('main')) return;
    const next = row.nextElementSibling; if (!next) return;
    const tb = next.matches('.toolbar') ? next : next.firstElementChild && next.firstElementChild.matches('.toolbar') ? next.firstElementChild : null;
    if (!tb || tb.querySelector('input, select, textarea') || !tb.querySelector('.btn, button')) return;
    const owner = tb.nextElementSibling || tb.parentElement;
    box.replaceChildren(...tb.childNodes); tb.remove(); tabToolsOwner = owner;
    fitTools();
  });
  const PAGES = [
    ['uebersicht', 'Übersicht', null, 'start'],
    ['buchungen', 'Buchungen', 'buchungen', 'getraenke'], ['abrechnung', 'Abrechnung & Export', ['abrechnung', 'export'], 'getraenke'],
    ['veranstaltungen', 'Veranstaltungen & Deckel', ['veranstaltungen', 'uebernahme', 'abrechnung', 'export'], 'getraenke'],
    ['auswertung', 'Auswertung', ['abrechnung', 'export'], 'getraenke'],
    ['vkeinst', 'Einstellungen', ['einstellungen', 'lieferungen', 'artikel'], 'getraenke'],
    // „Lager“ ist ein eigener Menüpunkt des Moduls Verkauf (kein eigenes Modul)
    ['bestellung', 'Bestellung', 'bestellung', 'lager'], ['lieferungen', 'Lieferungen & Belege', 'lieferungen', 'lager'],
    ['bestand', 'Bestand & Inventur', 'bestand', 'lager'], ['artikel', 'Artikel', 'artikel', 'lager'],
    ['konten', 'Mitglieder & Konten', 'konten', 'verein'], ['app', 'Mitglieder-App', ['konten', 'app'], 'verein'], ['benutzer', 'Benutzer & Rechte', 'benutzer', 'verein'],
    ['sicherung', 'Datensicherung', 'einstellungen', 'system'], ['protokoll', 'Protokoll', 'einstellungen', 'system'], ['einstellungen', 'Einstellungen', null, 'verein'],
    ['konto', 'Mein Konto', null, 'konto'],   // erreichbar über den Benutzerchip, nicht im Menü
  ];
  /* Module mit mehreren Seiten: ein Menüeintrag, die Seiten als Reiter unter der Überschrift (wie bei „Verkauf“) */
  /* Feste Reihenfolge der Module im Menü (order): Verkauf 1 · Lager 1.5 · Plätze 2 · Spielbetrieb 2.5 · Helferdienste 3 · Zeiterfassung 4 · Beregnung 5 · Zugang 6 · Mängel 6.5 · Mitglieder 7 · Beiträge & Zahlungen 7.5 · Buchhaltung 8 (wie MODULE_ORDER in src/plugins.js);
     Einzelseiten geben ihre Position über registerPage({ order }) an, sonst 50 (Reihenfolge der Registrierung) */
  const MODG = { getraenke: { label: 'Verkauf', icon: 'verkauf', order: 1 }, lager: { label: 'Lager', icon: 'lager', order: 1.5 },
    system: { label: 'System', icon: 'sicherung', order: 90 } };   // System: Datensicherung · Protokoll · Einrichtung als Reiter (Seiten ohne eigene Reiter)
  /* Bereiche der Seitenleiste nach Aufgaben (Entscheidung 03.11.2026, planung/seitenleiste.md), je Bereich die Menüeinträge in fester Reihenfolge.
     Eintrag = Gruppe (getraenke, g-buchung …) oder Einzelseite. Andere Module nennen ihren Bereich mit registerPage({ bereich }), sonst „Verein“.
     Bis 9 Einträge zeigt die Leiste alles flach mit Bereichsüberschriften, darüber sind die Bereiche aufklappbar. */
  const BEREICHE = [
    ['gastro', 'Gastro', 'verkauf', ['getraenke', 'lager']],
    ['sport', 'Sport', 'pokal', ['g-buchung', 'spielbetrieb', 'turniere', 'turniertag', 'turnierplaner']],
    ['anlage', 'Anlage', 'anlage', ['beregnung', 'g-flutlicht', 'g-zugang', 'maengel', 'schluessel']],
    ['mitglieder', 'Mitglieder', 'konten', ['g-mitglieder', 'g-arbeitseinsatz', 'g-zeiterfassung', 'email', 'app', 'konten']],
    ['finanzen', 'Finanzen', 'zahlung', ['g-mv-zahlungen', 'g-buchhaltung']],
    ['verein', 'Verein', 'einstellungen', ['benutzer', 'system', 'einstellungen']],
  ];
  const BEREICH_OF = {};   // Eintrag → Bereich, aus registerPage({ bereich })
  const NAV_FLACH = 9;
  const bereichStd = k => { const b = BEREICHE.find(x => x[3].includes(k)); return b ? b[0] : BEREICHE.some(x => x[0] === BEREICH_OF[k]) ? BEREICH_OF[k] : 'verein'; };
  /* Eigene Seitenleiste des Vereins (Einstellungen › Verein › Seitenleiste, Server-Einstellung club_nav): Namen, Reihenfolge der Bereiche, Zuordnung und Reihenfolge der Einträge.
     Einträge ohne Zuordnung bleiben in ihrem Standardbereich (am Ende), unbekannte Einträge der Zuordnung fallen weg – nichts verschwindet. */
  const NAV0 = { names: {}, order: [], lists: {} };
  const navL = () => cache.navLayout || NAV0;
  const bereichOf = (k, L = navL()) => { const e = Object.keys(L.lists).find(b => L.lists[b].includes(k)); return e && BEREICHE.some(x => x[0] === e) ? e : bereichStd(k); };
  /** Bereiche in der eingestellten Reihenfolge, mit Namen (eigener oder Standard); L: andere Einstellung zum Vergleichen */
  const berList = (L = navL()) => (L.order.length ? L.order.map(b => BEREICHE.find(x => x[0] === b)).filter(Boolean) : BEREICHE).map(x => [x[0], L.names[x[0]] || x[1], x[2], x[3]]);
  const berLabel = b => (berList().find(x => x[0] === b) || [])[1];
  const berOwn = b => Boolean(navL().names[b]);   // eigener Name = Vereinstext, bleibt unübersetzt
  const navKey = p => groupOf(p) || p;   // Menüeintrag einer Seite
  const PAGE_ORDER = {};
  const PAGE_MOD = {};   // Seite → Modul (Erweiterungs-id), siehe GK.pageModule
  /** Recht ohne Abteilungs-Einschränkung („!recht“ in registerPage) */
  const canFull = p => can(p) && !((me && me.deptOnly) || []).includes(p);
  const can1 = p => (String(p).startsWith('!') ? canFull(String(p).slice(1)) : can(p));
  const canAny = r => !r || (Array.isArray(r) ? r.some(can1) : can1(r));
  const hid = k => Boolean(cache.hidden && cache.hidden.has(k));   // vom Modul ausgeblendet (Hook adminHidden)
  const allowed = p => { const x = PAGES.find(y => y[0] === p); return x && canAny(x[2]) && !hid(x[0]); };
  let page = location.hash.slice(1) || 'uebersicht';
  let cache = { articles: [], members: [], settings: {} };

  /* Symbole fürs Menü (Strichzeichnungen, 18 px) */
  const ICO = {
    pokal: '<path d="M8 21h8M12 17v4"/><path d="M7 4h10v5a5 5 0 0 1-10 0V4z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/>',
    turnier: '<path d="M3 5h6v5h5M3 19h6v-5h5"/><path d="M14 10v4"/><circle cx="18" cy="12" r="3"/>',
    kalender: '<rect x="3" y="4.5" width="18" height="16.5" rx="2.5"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/><path d="M7.5 13.5h3v3h-3z"/>',
    buchhaltung: '<path d="M6 2h9l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h5"/>',
    uebersicht: '<rect x="3" y="3" width="7" height="9" rx="2"/><rect x="14" y="3" width="7" height="5" rx="2"/><rect x="14" y="12" width="7" height="9" rx="2"/><rect x="3" y="16" width="7" height="5" rx="2"/>',
    getraenke: '<path d="M8 2h8M9 2v4.5a4 4 0 0 1-1 2.6L6.8 10.5A4 4 0 0 0 6 13v7a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-7a4 4 0 0 0-.8-2.5L16 9.1a4 4 0 0 1-1-2.6V2"/>',
    verkauf: '<path d="M5 8h14l-1.2 11.2A2 2 0 0 1 15.8 21H8.2a2 2 0 0 1-2-1.8z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
    beregnung: '<path d="M12 2.5S5.5 9.6 5.5 14a6.5 6.5 0 0 0 13 0C18.5 9.6 12 2.5 12 2.5z"/>',
    zugang: '<circle cx="8" cy="15" r="4"/><path d="m10.8 12.2 9.2-9.2M17 6l3 3M15 8l2 2"/>',
    flutlicht: '<path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/>',
    zeit: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    konten: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6"/>',
    app: '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/>',
    benutzer: '<path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6z"/>',
    sicherung: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>',
    protokoll: '<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
    einstellungen: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9 7 7M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1 7 17M17 7l2.1-2.1"/>',
    modul: '<path d="M10 3H5a2 2 0 0 0-2 2v5h3a2 2 0 1 1 0 4H3v5a2 2 0 0 0 2 2h5v-3a2 2 0 1 1 4 0v3h5a2 2 0 0 0 2-2v-5h-3a2 2 0 1 1 0-4h3V5a2 2 0 0 0-2-2h-5v3a2 2 0 1 1-4 0z"/>',
    suche: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    anlage: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9v12h14V9"/><path d="M10 21v-6h4v6"/>',
    pfeil: '<path d="m9 6 6 6-6 6"/>',
    lager: '<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/>',
    schluessel: '<circle cx="8" cy="15" r="4"/><path d="m10.8 12.2 9.2-9.2M16 7l3 3M14 9l2 2"/>',
    maengel: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
    arbeit: '<path d="M14.7 6.3a4 4 0 0 0 5 5L21 13l-8 8-3-3 1.3-1.3a4 4 0 0 0-5-5L5 13 3 11l8-8 2 2z"/><path d="m9 15-4 4"/>',
    zahlung: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19M6.5 15h4"/>',
    ausweis: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2.5"/><path d="M5.5 16.5a3.5 3.5 0 0 1 7 0M15 10h4M15 14h3"/>',
    sprache: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    tablet: '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M8 21h8"/>',
    einrichtung: '<path d="M10 6h11M10 12h11M10 18h11"/><path d="m3 6 1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17"/>',
    haken: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    ausblenden: '<path d="m3 3 18 18"/><path d="M10.6 6.1A9.8 9.8 0 0 1 12 6c5 0 9 4.5 10 6-.4.7-1.4 2-2.8 3.3M6.6 6.6C4.4 8 2.8 10.1 2 12c1 1.5 5 6 10 6 1.6 0 3-.4 4.3-1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
    abmelden: '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3"/>',
    menue: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
    punkte: '<circle cx="5" cy="12" r="1.8" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.8" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.8" fill="currentColor" stroke="none"/>',
    glocke: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  };
  const icon = (k, sz = 18) => `<svg aria-hidden="true" width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICO[k] || ICO.modul}</svg>`;
  const PAGE_ICON = { uebersicht: 'uebersicht', beregnung: 'beregnung', zugang: 'zugang', zeit: 'zeit', konten: 'konten', app: 'app', benutzer: 'benutzer', sicherung: 'sicherung', protokoll: 'protokoll', einstellungen: 'einstellungen' };
  const TAB_LABEL = { lieferungen: 'Lieferungen', bestand: 'Bestand', abrechnung: 'Abrechnung', veranstaltungen: 'Veranstaltungen & Deckel', konten: 'Mitglieder' };
  /* alte Adressen (Lesezeichen, Suche, Hinweise) führen an den neuen Ort */
  const OLD_PAGE = { deckel: 'veranstaltungen', abgleich: 'bestand' };
  const GPAGES = g => PAGES.filter(x => x[3] === g && canAny(x[2]) && !hid(x[0]));
  const DRINKS = () => [...GPAGES('getraenke'), ...GPAGES('lager')];   // alle Seiten des Moduls Verkauf (auch „Lager“)
  const groupOf = p => { const x = PAGES.find(y => y[0] === p); return x && MODG[x[3]] ? x[3] : null; };
  const GROUP_LABEL = new Proxy({ module: 'Module', verein: 'Verein', konto: 'Mein Konto' }, { get: (o, k) => (MODG[k] ? MODG[k].label : o[k]) });
  const initials = (n, o) => CWNames.initials(n, o);
  const sget = k => { try { return sessionStorage.getItem(k); } catch (e) { return null; } };
  const sset = (k, v) => { try { sessionStorage.setItem(k, v); } catch (e) { /* egal */ } };
  const theme = () => (window.CWTheme ? CWTheme.choice() : 'auto');   // 'auto' | 'light' | 'dark' | 'hc' (theme-init.js)
  let badges = {};

  /** Alle Menüeinträge (Modul-Gruppen mit Reitern und Einzelseiten), die dieser Benutzer sehen darf */
  function navItems() {
    return [
      ...Object.entries(MODG).filter(([g]) => GPAGES(g).length).map(([g, m]) => ({ k: g, order: m.order || 50, p: '__' + g, label: m.label, ic: m.icon || 'modul', badge: g })),
      ...PAGES.filter(x => x[3] === 'module' && canAny(x[2]) && !hid(x[0])).map(([k, l]) => ({ k, order: PAGE_ORDER[k] || 50, p: k, label: l, ic: PAGE_ICON[k] || 'modul', badge: k })),
      ...PAGES.filter(x => x[3] === 'verein' && canAny(x[2]) && (x[0] !== 'app' || (cache.appModules || []).length))
        .map(([k, l], i) => ({ k, order: 100 + i, p: k, label: TAB_LABEL[k] && k === 'konten' ? TAB_LABEL.konten : l, ic: PAGE_ICON[k] || 'modul', badge: k === 'konten' ? k : '' })),
    ];
  }
  /** Einträge nach Bereichen geordnet (Bereiche ohne Einträge entfallen); L: Einstellung (Standard: die des Vereins) */
  function navGroups(items, L = navL()) {
    const pos = it => { const i = (L.lists[bereichOf(it.k, L)] || []).indexOf(it.k); if (i >= 0) return i; const b = BEREICHE.find(x => x[3].includes(it.k)); return 1000 + (b ? b[3].indexOf(it.k) : 50 + it.order); };
    return berList(L).map(([b, l, ic]) => ({ b, l, ic, list: items.filter(it => bereichOf(it.k, L) === b).sort((x, y) => pos(x) - pos(y)) })).filter(x => x.list.length);
  }
  const navBtn = (it) => `<button class="nav" data-p="${it.p}">${icon(it.ic)}<span>${esc(it.label)}</span>${it.badge ? `<span class="badge hidden" data-badge="${it.badge}"></span>` : ''}</button>`;
  /** Inhalt der Leiste unter der Suche: Übersicht und die Bereiche (flach bis 9 Einträge, darüber aufklappbar) */
  function navInner() {
    const items = navItems(), bereiche = navGroups(items);
    const flach = items.length <= NAV_FLACH, offen = navOpen();
    const nm = b => `<span${berOwn(b) ? ' translate="no"' : ''}>${esc(berLabel(b))}</span>`;
    return `<button class="nav" data-p="uebersicht">${icon('uebersicht')}<span>Übersicht</span></button>` + bereiche.map(({ b, ic, list }) => (flach || bereiche.length === 1
      ? `${bereiche.length > 1 ? `<div class="grp"${berOwn(b) ? ' translate="no"' : ''}>${esc(berLabel(b))}</div>` : ''}${list.map(navBtn).join('')}`
      : `<div class="navg${offen.includes(b) ? ' open' : ''}" data-b="${b}"><button type="button" class="navb" id="nbh-${b}" aria-expanded="${offen.includes(b)}" aria-controls="nb-${b}">${icon(ic)}${nm(b)}<span class="badge hidden"></span>${icon('pfeil', 16).replace('<svg', '<svg class="chev"')}</button>
          <div class="navgi" id="nb-${b}" role="group" aria-labelledby="nbh-${b}">${list.map(navBtn).join('')}</div></div>`)).join('');
  }
  /** Leiste nach einer Änderung der Seitenleiste neu aufbauen, ohne die Seite neu zu laden */
  function navRebuild() {
    const body = document.querySelector('#side .navbody'); if (!body) return;
    [...body.children].forEach(c => { if (!c.classList.contains('search')) c.remove(); });
    body.insertAdjacentHTML('beforeend', navInner());
    setChrome(page); refreshBadges();
  }

  function showShell() {
    $('app').innerHTML = `<a class="skiplink" href="#main" id="skipMain">Zum Inhalt springen</a><div class="shell">
      <nav class="side glass" id="side">
        <div class="brandbox"><div class="mark">${brand.logo ? `<img src="${esc(brand.logo)}" alt="" data-logo>` : `<span id="clubIni">${esc(initials(brand.clubName || '', { erste: true }))}</span>`}</div>
          <div><b id="clubName" translate="no">${esc(String(brand.clubName || 'Verein').replace(/\be\.\s+V\./g, 'e.\u00a0V.'))}</b><small>Verwaltung</small></div>
          <button class="menutoggle" id="menuT" aria-label="Menü">${icon('menue', 16)}<span id="menuCur">Menü</span></button></div>
        <div class="navbody">
          <label class="search">${icon('suche')}<input id="navSearch" placeholder="Suchen" aria-label="Seiten, Einstellungen und Mitglieder suchen" autocomplete="off"><kbd>${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Strg K'}</kbd><div class="results hidden" id="navRes"></div></label>
          ${navInner()}
        </div>
        <div class="userchip"><a class="who" href="#konto" id="myAcc" title="${esc(T('Mein Konto'))} · ${esc(T(me.role === 'oberadmin' ? 'Alle Rechte' : 'Admin'))}" aria-label="Mein Konto"><div class="av">${esc(initials(me.name || me.username))}</div>
          <div class="nm"><b>${esc(me.name || me.username)}</b><span>Mein Konto</span></div></a><div class="ucbtns">
          ${window.top === window && tabletOnUI ? `<a class="iconbtn" href="./" target="_blank" title="Tablet-Seite öffnen" aria-label="Tablet-Seite öffnen">${icon('tablet', 16)}</a>` : ''}
          <button class="iconbtn" id="logout" title="Abmelden" aria-label="Abmelden">${icon('abmelden', 16)}</button></div></div>
      </nav>
      <div class="content"><div class="pagebar" id="pagebar"></div><main id="main" tabindex="-1"></main></div></div>`;
    wireLogos();
    $('side').addEventListener('click', e => {
      const h = e.target.closest('button.navb'); if (h) { navToggle(h.parentElement); return; }
      const b = e.target.closest('button.nav[data-p]'); if (!b) return;
      if (b.dataset.p.startsWith('__')) { const g = b.dataset.p.slice(2); const last = sget('cw_grp_' + g); go(last && GPAGES(g).some(x => x[0] === last) ? last : GPAGES(g)[0][0]); }
      else go(b.dataset.p);
    });
    $('side').querySelector('.navbody').addEventListener('keydown', navKeys);
    $('menuT').onclick = () => $('side').classList.toggle('open');
    $('skipMain').onclick = e => { e.preventDefault(); const m = $('main'); m.focus({ preventScroll: true }); m.scrollIntoView(); };   // Sprunglink: die Adresse (#…) ist die Seitenwahl, darum von Hand
    $('logout').onclick = async e => { e.preventDefault(); await api('logout', 'POST', {}).catch(() => {}); showLogin(); };
    bindSearch();
    (startSettings ? Promise.resolve(startSettings) : api('settings')).then(s => { startSettings = null; cache.settings = s; $('clubName').textContent = String(s.clubName).replace(/\be\.\s+V\./g, 'e.\u00a0V.');   /* „e. V.“ nie auf zwei Zeilen */ document.title = `${s.clubName} – ${T('Verwaltung')}`; if ($('clubIni')) $('clubIni').textContent = initials(s.clubName, { erste: true }); }).catch(() => {});
    refreshBadges();
    go(page);
  }

  /* Aufklappbare Bereiche: was offen ist, merkt sich das Gerät (mehrere gleichzeitig, Entscheidung 03.11.2026) */
  function navOpen() { try { const v = JSON.parse(localStorage.getItem('cw_nav_offen') || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
  function navToggle(box, on = !box.classList.contains('open')) {
    box.classList.toggle('open', on); box.querySelector('.navb').setAttribute('aria-expanded', String(on));
    const o = [...document.querySelectorAll('#side .navg.open')].map(x => x.dataset.b);
    try { localStorage.setItem('cw_nav_offen', JSON.stringify(o)); } catch (e) { /* egal */ }
  }
  /** Punkte der Einträge sammeln sich am zugeklappten Bereich (rot vor gelb) */
  function navDots() {
    document.querySelectorAll('#side .navg').forEach(g => {
      const on = [...g.querySelectorAll('.navgi .badge:not(.hidden)')], d = g.querySelector('.navb .badge');
      d.classList.toggle('hidden', !on.length); d.classList.toggle('r', on.some(x => x.classList.contains('r'))); d.classList.toggle('a', on.length > 0 && !on.some(x => x.classList.contains('r')));
    });
  }
  /** Tastatur in der Leiste: ↑/↓ von Zeile zu Zeile, → klappt einen Bereich auf (bzw. springt hinein), ← klappt zu (bzw. springt zum Bereich), Pos1/Ende */
  function navKeys(e) {
    const t = e.target; if (!(t.classList.contains('nav') || t.classList.contains('navb')) || !/^(Arrow(Up|Down|Left|Right)|Home|End)$/.test(e.key)) return;
    const all = [...$('side').querySelectorAll('.navbody button.nav, .navbody button.navb')].filter(b => b.offsetParent);
    const i = all.indexOf(t), box = t.closest('.navg');
    let n = null;
    if (e.key === 'ArrowDown') n = all[Math.min(all.length - 1, i + 1)];
    else if (e.key === 'ArrowUp') n = all[Math.max(0, i - 1)];
    else if (e.key === 'Home') n = all[0];
    else if (e.key === 'End') n = all[all.length - 1];
    else if (e.key === 'ArrowRight' && t.matches('.navb')) { if (!box.classList.contains('open')) navToggle(box, true); else n = box.querySelector('.navgi button.nav'); }
    else if (e.key === 'ArrowLeft' && box) { if (t.matches('.navb')) navToggle(box, false); else n = box.querySelector('.navb'); }
    else return;
    e.preventDefault(); if (n) n.focus();
  }

  /* ---------- Suche (Strg/⌘ K) ----------
     Findet Seiten und Reiter (automatisch aus PAGES), dazu Einstellungen, Felder und Aktionen, die Kern und Module mit GK.registerSearch anmelden.
     Ein Eintrag: { label, page, tab: [tabsKey, reiter] (GK.tabs), sec: [speicher, bereich] (Kern-Einstellungen), seg: 'Unterseite', card: 'Kartenüberschrift',
     field: 'id', btn: 'Knopftext', words: 'Synonyme …', perm, kind: 'einstellung' | 'aktion' | 'reiter', in: 'Reitername für den Pfad', boost: Vorrang (z. B. 1),
     detail: [art, id] (Datensatz in der Detailansicht öffnen, Reiter mit tab: ['detail_<art>', reiter]) } */
  const SEARCH = [];
  /** Gleichbedeutende Wörter: wer das eine sucht, findet auch das andere (normalisiert, siehe snorm) */
  // als ein Text ohne Leerzeichen geschrieben, damit die Übersetzung ihn nicht für Oberflächentext hält (Wort=Synonym,Synonym;…)
  const SYN = ('lastschrift=sepa,einzug,mandat;sepa=lastschrift,einzug;einzug=lastschrift,sepa;passwort=kennwort,pin;kennwort=passwort;pin=passwort,kennwort;'
    + 'push=benachrichtigung;benachrichtigung=push,nachricht;import=importieren,uebernehmen,einlesen;importieren=import;export=exportieren,excel,herunterladen;'
    + 'gebuehr=gebuehren,preis,kosten;preis=preise,gebuehr;mitglied=mitglieder,person;person=mitglied;logo=wappen,bild;platz=plaetze;konto=konten,iban,bankkonto;'
    + 'bankkonto=iban,konto,bank;iban=bankkonto,konto;mail=email,postfach;email=mail,postfach;sperre=sperren,gesperrt;spielplan=nuliga;nuliga=spielplan;'
    + 'sicherung=backup,datensicherung;backup=sicherung,datensicherung;getraenke=verkauf,artikel;tuer=tueren,zugang,schloss;schloss=zugang,tuer')
    .split(';').reduce((o, x) => { const [k, v] = x.split('='); o[k] = v.split(','); return o; }, {});
  const snorm = v => String(v || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, ' ').trim();
  const lev1 = (a, b) => { if (Math.abs(a.length - b.length) > 1) return false; let i = 0; while (i < a.length && a[i] === b[i]) i++; return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i); };
  /** Alle Einträge, die dieser Benutzer gerade sehen darf (Seite erlaubt, Recht vorhanden, Modul aktiv) */
  function searchIndex() {
    const pathOf = (k, extra) => { const pg = PAGES.find(x => x[0] === k); if (!pg) return []; const g = groupOf(k);
      return [g ? MODG[g].label : pg[3] === 'module' ? pg[1] : GROUP_LABEL[pg[3]] || '', g ? TAB_LABEL[k] || pg[1] : pg[3] === 'module' ? '' : pg[1], extra || ''].filter(Boolean); };
    const pages = PAGES.filter(x => canAny(x[2]) && !hid(x[0]) && RENDER[x[0]] && (x[0] !== 'app' || (cache.appModules || []).length))
      .map(([k, l, , g]) => ({ label: groupOf(k) ? TAB_LABEL[k] || l : l, page: k, kind: groupOf(k) ? 'reiter' : 'seite', words: groupOf(k) ? `${l} ${MODG[g].label}` : '', path: pathOf(k).slice(0, -1) }));
    const reg = SEARCH.filter(e => allowed(e.page) && !hid(e.feature) && canAny(e.perm)).map(e => ({ ...e, path: pathOf(e.page, e.in) }));
    // Rechte mit denselben Namen wie in Benutzer & Rechte (nach den eigentlichen Seiten gereiht)
    const rights = allowed('benutzer') ? permCat.flatMap(g => g.perms.map(p => ({ label: p.label, page: 'benutzer', tab: ['benutzer', 'rollen'], kind: 'einstellung',
      words: `Recht Rechte Rolle Berechtigung ${g.name}`, boost: -1.5, path: pathOf('benutzer', 'Rollen').concat(g.id === 'allgemein' ? [] : [g.name]) }))) : [];
    return [...pages, ...reg, ...rights].map(e => {
      const lab = snorm(e.label + ' ' + T(e.label)), words = snorm([e.words, e.words ? T(e.words) : ''].join(' ')), path = snorm(e.path.map(x => x + ' ' + T(x)).join(' ') + ' ' + (berLabel(bereichOf(navKey(e.page))) || ''));
      return { ...e, _l: lab, _lw: lab.split(' '), _lc: lab.replace(/ /g, ''), _w: words, _p: path };
    });
  }
  /** Wie gut passt ein Eintrag zur Eingabe? 0 = gar nicht. Jedes Wort der Eingabe muss irgendwo passen (auch über Synonyme oder mit einem Tippfehler). */
  const FUELLWORT = new Set(['aendern', 'bearbeiten', 'loeschen', 'entfernen', 'anlegen', 'erstellen', 'eintragen', 'finden', 'suchen', 'anzeigen', 'ansehen', 'machen', 'wie', 'wo', 'ein', 'eine', 'einen', 'einem', 'eines', 'der', 'die', 'das', 'den', 'von', 'fuer', 'change', 'edit', 'delete', 'remove', 'add', 'create', 'how', 'the', 'a', 'to']);
  function searchScore(e, toks) {
    let sum = 0;
    for (const t of toks) {
      const alts = [t, ...(SYN[t] || [])]; let best = 0;
      alts.forEach((a, i) => { const f = i ? 0.45 : 1;   // Synonym zählt weniger als das gesuchte Wort selbst
        if (e._lw.some(w => w.startsWith(a))) best = Math.max(best, 3 * f);
        else if (e._lc.includes(a)) best = Math.max(best, 2 * f);
        else if (e._w.includes(a)) best = Math.max(best, 1.5 * f);
        else if (e._p.includes(a)) best = Math.max(best, 0.5 * f);
        else if (a.length >= 5 && e._lw.some(w => lev1(a, w.slice(0, a.length)) || lev1(a, w))) best = Math.max(best, 1 * f); });
      if (!best) return 0;
      sum += best;
    }
    return sum + (e._l.startsWith(toks.join(' ')) ? 2 : 0) + (e.kind === 'seite' ? 0.3 : 0) + (e.boost || 0);   // boost: Hauptort einer Aufgabe vor ähnlichen Einträgen
  }
  /** Zum Treffer springen: Seite öffnen, Reiter/Bereich vorwählen, dann Karte bzw. Feld hineinscrollen und kurz hervorheben. Ergebnis: Ziel gefunden? */
  async function searchJump(e) {
    if (e.rec) return recordJump(e.rec);
    if (e.tab) sset('tab_' + e.tab[0], e.tab[1]);
    if (e.sec) sset(e.sec[0], e.sec[1]);
    await go(e.detail ? `${e.page}/${e.detail[0]}/${encodeURIComponent(e.detail[1])}` : e.page);
    if (!e.seg && !e.card && !e.field && !e.btn) return true;
    const orig = t => (window.CWI18N ? CWI18N.orig(t) : t).replace(/\s+/g, ' ').trim();
    const find = () => {
      const m = $('main'); if (!m) return null;
      if (e.field) return $(e.field);
      if (e.btn) return [...m.querySelectorAll('.btn, button'), ...document.querySelectorAll('#tabTools button, #tabTools a, #tabTools label')].find(b => b.offsetParent && orig(b.textContent).startsWith(e.btn));
      if (e.card) { const h = [...m.querySelectorAll('.card h3, .card h2')].find(x => x.offsetParent && orig(x.textContent).startsWith(e.card)); return h && h.closest('.card'); }
      return null;
    };
    const t0 = Date.now(); let segDone = !e.seg, el = null;
    while (Date.now() - t0 < 5000) {
      await new Promise(r => setTimeout(r, 120));
      if (!segDone) { const b = [...document.querySelectorAll('#main .seg > button, #main .chips > button')].find(x => orig(x.textContent).startsWith(e.seg)); if (b) { if (!b.classList.contains('on')) b.click(); segDone = true; } continue; }
      if (!e.card && !e.field && !e.btn) return true;
      el = find(); if (el) break;
    }
    if (!el) return false;
    markHit(e.field ? el.closest('.f, label') || el : el);
    if (e.field || e.btn) el.focus({ preventScroll: true });
    return true;
  }
  /** Ziel hineinscrollen und kurz hervorheben */
  function markHit(box) {
    const tall = box.getBoundingClientRect().height > innerHeight * 0.55;   // hohe Karten ab ihrem Anfang zeigen (unter der Kopfleiste), kleine mittig
    box.style.scrollMarginTop = '96px';
    box.scrollIntoView({ block: tall ? 'start' : 'center', behavior: 'smooth' });
    CWHit.flash(box);
  }
  /* Datensätze (ab 3.61): Der Server sucht (POST suche, src/suche.js), höchstens 5 Treffer je Art. Ein Treffer öffnet die Detailansicht
     (GK.registerDetail) oder die passende Liste und hebt den Eintrag hervor – wie, meldet das Modul mit GK.registerHit(art, { tab, before, find }). */
  const HIT = {};
  async function recordJump(r) {
    const lz = (HIT[r.art] && HIT[r.art].lazy) || (DETAIL[r.art] && DETAIL[r.art].lazy);
    if (lz) await loadModule(lz).catch(() => {});   // Filter und Fundstelle kennt erst das Skript des Moduls
    const h = HIT[r.art] || {};
    if (r.detail && DETAIL[r.art]) await go(`${r.page}/${r.art}/${encodeURIComponent(r.id)}`);
    else { if (h.tab) sset('tab_' + h.tab[0], h.tab[1]); if (h.before) h.before(r.id, r.ref); await go(r.page); }
    const t0 = Date.now();
    while (Date.now() - t0 < 5000) {
      await new Promise(res => setTimeout(res, 120));
      if (go.fin !== go.gen) continue;   // Seite zeichnet noch
      if (r.detail && DETAIL[r.art]) return Boolean(detailCur);
      if (!h.find) return true;
      const el = h.find(r.id, r.ref);
      if (el && el.offsetParent) { markHit(el); return true; }
    }
    return false;
  }
  function bindSearch() {
    const inp = $('navSearch'), box = $('navRes');
    let hits = [], sel = 0, idx = null;
    // Datensätze vom Server: erst ab 2 Zeichen und 250 ms nach dem letzten Tastendruck, Antworten je Eingabe gemerkt (bis zum nächsten Öffnen der Suche)
    const recs = new Map(); let recTimer = 0;
    const KIND = [['seite', 'Seiten & Reiter'], ['reiter', 'Seiten & Reiter'], ['einstellung', 'Einstellungen'], ['aktion', 'Aktionen']];
    const draw = keep => {
      const q = inp.value.replace(/\s+/g, ' ').trim(), toks = snorm(q).split(' ').filter(Boolean);
      if (!toks.length) { box.classList.add('hidden'); return; }
      idx = idx || searchIndex();
      const grp = k => (k === 'einstellung' ? 1 : k === 'aktion' ? 2 : 0);   // Gruppen: Seiten & Reiter · Einstellungen · Aktionen
      const suche = t => idx.map(e => ({ e, s: searchScore(e, t) })).filter(x => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 12);
      let top = suche(toks); const kern = toks.filter(t => !FUELLWORT.has(t));
      if (!top.length && kern.length && kern.length < toks.length) top = suche(kern);   // „Preis ändern“: ohne Tätigkeitswort noch einmal
      const gmax = g => Math.max(...top.filter(x => grp(x.e.kind) === g).map(x => x.s));   // Gruppe mit dem besten Treffer zuerst
      const local = top.sort((a, b) => gmax(grp(b.e.kind)) - gmax(grp(a.e.kind)) || grp(a.e.kind) - grp(b.e.kind) || b.s - a.s).map(x => ({ ...x.e, head: KIND.find(k => k[0] === x.e.kind)[1] }));
      const rd = q.length >= 2 ? recs.get(q) : null;
      const found = rd ? rd.groups.flatMap(g => g.hits.map(h => ({ rec: { art: g.art, page: g.page, detail: g.detail, id: h.id, ref: h.ref }, label: h.label, sub: h.sub, head: g.group }))) : [];
      // Datensätze stehen oben (wer einen Namen tippt, sucht meist eine Person), außer eine Seite oder Einstellung beginnt selbst mit der Eingabe;
      // dann folgen höchstens 6 Seiten und Einstellungen, damit die Liste kurz bleibt
      const lead = top.some(x => x.e._l.startsWith(toks.join(' ')));
      hits = !found.length ? local : lead ? [...local.slice(0, 6), ...found] : [...found, ...local.slice(0, 6)];
      sel = keep ? Math.min(sel, Math.max(0, hits.length - 1)) : 0; let last = '';
      const waiting = q.length >= 2 && !rd;
      box.innerHTML = (hits.length ? hits.map((x, i) => { const head = x.head !== last ? `<div class="sh"${x.rec ? ' translate="no"' : ''}>${esc(x.rec ? x.head : T(x.head))}</div>` : ''; last = x.head;
        return x.rec ? `${head}<button type="button" data-i="${i}" class="${i === sel ? 'sel' : ''}" translate="no"><b>${esc(x.label)}</b>${x.sub ? `<span>${esc(x.sub)}</span>` : ''}</button>`
          : `${head}<button type="button" data-i="${i}" class="${i === sel ? 'sel' : ''}"><b>${esc(T(x.label))}</b>${x.path.length ? `<span>${esc(x.path.map(p => T(p)).join(' › '))}</span>` : ''}</button>`; }).join('')
        : `<span class="muted s" style="padding:8px 10px">${esc(T(waiting ? 'Suche …' : 'Nichts gefunden'))}</span>`)
        + (rd && rd.locked ? `<span class="muted s" style="padding:8px 10px">${esc(T('Personen findet die Suche erst, wenn die persönlichen Daten entsperrt sind (als Admin anmelden).'))}</span>` : '');
      box.classList.remove('hidden');
    };
    const ask = () => {
      clearTimeout(recTimer);
      const q = inp.value.replace(/\s+/g, ' ').trim();
      if (q.length < 2 || recs.has(q)) return;
      recTimer = setTimeout(() => api('suche', 'POST', { q }).then(d => { recs.set(q, d); if (inp.value.replace(/\s+/g, ' ').trim() === q) draw(true); })
        .catch(() => { recs.set(q, { groups: [], locked: false }); if (inp.value.replace(/\s+/g, ' ').trim() === q) draw(true); }), 250);
    };
    const pick = i => { const x = hits[i]; if (!x) return; inp.value = ''; box.classList.add('hidden'); inp.blur(); searchJump(x).catch(() => {}); };
    inp.addEventListener('focus', () => { idx = null; recs.clear(); });   // Rechte, Module und Daten können sich geändert haben
    inp.addEventListener('input', () => { draw(); ask(); });
    inp.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, Math.min(hits.length - 1, sel + (e.key === 'ArrowDown' ? 1 : -1))); box.querySelectorAll('button').forEach((b, i) => b.classList.toggle('sel', i === sel)); }
      if (e.key === 'Enter') { e.preventDefault(); pick(sel); }
      if (e.key === 'Escape') { inp.value = ''; box.classList.add('hidden'); inp.blur(); }
    });
    box.addEventListener('mousedown', e => { const b = e.target.closest('button[data-i]'); if (b) { e.preventDefault(); pick(+b.dataset.i); } });
    inp.addEventListener('blur', () => setTimeout(() => box.classList.add('hidden'), 120));
    if (!window.__vhKey) {
      window.__vhKey = true;
      document.addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && $('navSearch')) { e.preventDefault(); $('side').classList.add('open'); $('navSearch').focus(); } });
    }
  }

  /* „?“ oben rechts: öffnet die Anleitung (PDF) des Moduls an der Stelle des aktuellen Reiters. Die Seitenzahlen je Abschnitt kommen
     einmal je Modul und Sprache vom Server (api/admin/anleitung/<modul>/seiten); der Klick selbst ist synchron, damit der neue Tab nicht blockiert wird. */
  const docLang = () => (String(document.documentElement.lang).startsWith('en') ? 'en' : 'de');
  const DOCS = {};
  function docModule() { const m = GK.pageModule(); return m === 'getraenke' ? 'verkauf' : m; }
  function docLoad() {
    const id = docModule(), k = id + docLang();
    if (!(k in DOCS)) { DOCS[k] = null; api(`anleitung/${id}/seiten?l=${docLang()}`).then(r => { DOCS[k] = r || {}; }).catch(() => { DOCS[k] = {}; }); }
  }
  function docOpen() {
    const id = docModule(), map = DOCS[id + docLang()] || {};
    let tab = ''; try { tab = sessionStorage.getItem('tab_' + page) || ''; } catch (e) { /* egal */ }
    const hit = [`${page}-${tab}`, page, 'verwaltung'].find(a => map[a]);
    window.open(`api/admin/anleitung/${id}?l=${docLang()}${hit ? '#page=' + map[hit] : ''}`, '_blank', 'noopener');
  }

  /** Menüknopf am Handy: der Bereichsname bekommt höchstens 42 % der Kopfleiste (Platz für Logo und Vereinsname bleibt). Passt er auch in kleinster Schrift (12 px) nicht hinein,
   *  steht auf dem Knopf „Menü“ – der Bereich steht in der Kopfzeile der Seite; gekürzt („…“) wird nie. */
  function menuFit() {
    const sp = $('menuCur'), btn = $('menuT'), box = sp && sp.closest('.brandbox'); if (!sp || !btn || !box) return;
    if (sp.dataset.full === undefined || sp.dataset.shown !== sp.textContent) { sp.dataset.full = sp.textContent; }
    sp.textContent = sp.dataset.full; sp.style.fontSize = ''; btn.title = '';
    if (!btn.offsetParent) return;   // Rechner: Knopf ist ausgeblendet
    const cs = getComputedStyle(btn), extra = btn.getBoundingClientRect().width - sp.getBoundingClientRect().width;
    const frei = box.clientWidth * 0.42 - extra, cv = (window.__cwMenuCv = window.__cwMenuCv || document.createElement('canvas')).getContext('2d');
    const w = px => { cv.font = `${cs.fontWeight} ${px}px ${cs.fontFamily}`; return cv.measureText(sp.dataset.full).width; };
    const base = parseFloat(getComputedStyle(sp).fontSize) || 14;
    let px = base; while (px > 12 && w(px) > frei) px -= 0.5;
    if (w(px) > frei) { sp.textContent = T('Menü'); btn.title = sp.dataset.full; sp.style.fontSize = ''; }
    else if (px < base) sp.style.fontSize = px + 'px';
    sp.dataset.shown = sp.textContent;
  }
  addEventListener('resize', () => menuFit());

  /* Menü markieren, Kopf über der Seite (Bereich + Reiter von Getränke) */
  function setChrome(p) {
    const g = groupOf(p);
    if (g) sset('cw_grp_' + g, p);
    document.querySelectorAll('#side button.nav').forEach(b => b.classList.toggle('on', g ? b.dataset.p === '__' + g : b.dataset.p === p));
    const cur = document.querySelector('#side button.nav.on');
    document.querySelectorAll('#side .navg').forEach(x => { const has = Boolean(cur && x.contains(cur)); x.classList.toggle('cur', has); if (has && !x.classList.contains('open')) navToggle(x, true); });
    const pg = PAGES.find(x => x[0] === p);
    // Menüknopf am Handy: der Bereich der Seite (ein kurzes Wort, immer einzeilig) – die Seite selbst steht als Überschrift darunter
    if ($('menuCur')) { $('menuCur').dataset.shown = ''; const eigen = pg && !['start', 'konto'].includes(pg[3]) && berOwn(bereichOf(navKey(p))); $('menuCur').textContent = !pg ? 'Menü' : ['start', 'konto'].includes(pg[3]) ? pg[1] : berLabel(bereichOf(navKey(p))) || 'Menü'; $('menuCur').toggleAttribute('translate', Boolean(eigen)); if (eigen) $('menuCur').setAttribute('translate', 'no'); menuFit(); }
    const bar = $('pagebar'); if (!bar) return;
    const help = `<button type="button" class="helpbtn" id="docHelp" title="${esc(T('Anleitung zu dieser Seite (PDF)'))}" aria-label="${esc(T('Anleitung zu dieser Seite (PDF)'))}">?</button>`;
    if (!pg || p === 'uebersicht') { bar.innerHTML = pg ? `<div class="pagebarrow"><span></span>${help}</div>` : ''; }
    else { const bb = bereichOf(navKey(p)), bl = berLabel(bb);   // Bereich · Menüeintrag, wie in der Leiste
      bar.innerHTML = `<div class="pagebarrow"><div class="crumb">${berOwn(bb) ? `<span><span translate="no">${esc(bl)}</span> · ${esc(g ? MODG[g].label : p === 'konten' ? TAB_LABEL.konten : pg[1])}</span>` : `${esc(bl)} · ${esc(g ? MODG[g].label : p === 'konten' ? TAB_LABEL.konten : pg[1])}`}</div>${help}</div>`; }
    if ($('docHelp')) { $('docHelp').onclick = docOpen; docLoad(); }
    if (!pg || p === 'uebersicht') return;
    const old = $('main') && $('main').querySelector('.tabrow:has(> .drinktabs)');
    const keep = old ? [...old.querySelectorAll('#tabTools > *')] : [];   // Knöpfe der Seite überstehen das Auffrischen der Zähler (refreshBadges)
    if (old) old.remove();
    placeDrinkTabs();
    if (keep.length && $('tabTools')) $('tabTools').append(...keep);
  }
  /* Getränke-Unterseiten als Reiter unter Überschrift und Einleitung – an derselben Stelle wie die Reiter der anderen Module */
  function placeDrinkTabs() {
    const g = groupOf(page);
    const m = $('main'); if (!m || !g || detailCur || m.querySelector('.tabrow:has(> .drinktabs)')) return;
    const h = m.querySelector(':scope > h2.page'); if (!h) return;
    h.textContent = T(MODG[g].label);   // überall gleich: Überschrift = Seite im Menü, der Reiter zeigt den Bereich
    const after = fixLead(h);
    const t = tabBar(GPAGES(g).map(([k, l]) => [k, TAB_LABEL[k] || l]), 'data-tab', {
      cur: page, cls: 'drinktabs', role: true, stop: true, leave: false, badge: k => (badges[k] ? `<span class="badge">${badges[k]}</span>` : ''),
      pick: k => go(k),   // go() fragt selbst nach ungespeicherten Änderungen
    });
    // Reiterzeile: links die Reiter, rechts die Knöpfe der Seite („+ Neu …“, Export) – siehe GK.tabTools
    const row = document.createElement('div'); row.className = 'tabrow';
    row.append(t); row.insertAdjacentHTML('beforeend', '<div class="tabtools" id="tabTools"></div>');
    after.after(row);
    const on = t.querySelector('.on'); if (on) revealTab(on); else tabFade(t);
    badgeTabs();
  }
  /* ---------- Fehlendes Recht sichtbar machen (zentral, Anlass: Kassenwart fand „Buchungen“ und „+ Betrag auf Konto“ nicht) ----------
     Reiter einer Gruppe, die wegen eines Rechts fehlen, und Knöpfe, die eine Seite mit GK.rechtFehlt(recht, 'Knopf') meldet, stehen
     unter der Reiterzeile in einem dezenten, aufklappbaren Hinweis: „Dafür fehlt dir das Recht „Buchungen“ (Modul Verkauf).“ */
  const fehltNow = new Map();   // Recht(e) → Set der Dinge, die die aktuelle Seite deswegen nicht zeigt
  function rechtFehlt(spec, was) { if (me && me.role !== 'oberadmin') { const k = JSON.stringify(spec); if (!fehltNow.has(k)) fehltNow.set(k, new Set()); fehltNow.get(k).add(was); } return ''; }
  const permOf = k => { for (const g of permCat) { const p = g.perms.find(x => x.key === k); if (p) return { label: p.label, group: g }; } return null; };
  function rechtSatz(spec) {
    const full = typeof spec === 'string' && spec.startsWith('!'), keys = (Array.isArray(spec) ? spec : [spec]).map(k => String(k).replace(/^!/, ''));
    const known = keys.map(permOf).filter(Boolean);
    if (!known.length) return T('Das geht nur mit „Alle Rechte“.');
    const g = known[0].group, names = known.map(x => `„${T(x.label)}“`).join(` ${T('oder')} `);
    const mod = g.id === 'allgemein' || known.some(x => x.group !== g) ? '' : T(g.name);   // Rechte aus verschiedenen Modulen: ohne Modulnamen
    if (full && ((me && me.deptOnly) || []).includes(keys[0])) return T('Dafür fehlt dir das Recht {0} (Modul {1}) für alle Mitglieder, nicht nur für deine Abteilung.', [names, T(g.name)]);
    if (known.length > 1) return mod ? T('Dafür fehlt dir eines der Rechte {0} (Modul {1}).', [names, mod]) : T('Dafür fehlt dir eines der Rechte {0}.', [names]);
    return mod ? T('Dafür fehlt dir das Recht {0} (Modul {1}).', [names, mod]) : T('Dafür fehlt dir das Recht {0}.', [names]);
  }
  function drawMissing() {
    const m = $('main'); if (!m || !me) return;
    const items = new Map([...fehltNow].map(([k, v]) => [k, [...v].map(x => `„${T(x)}“`)]));
    const g = groupOf(page);
    if (g && !detailCur && me.role !== 'oberadmin') for (const x of PAGES.filter(y => y[3] === g && RENDER[y[0]] && !hid(y[0]) && !canAny(y[2]))) {
      const k = JSON.stringify(x[2]); if (!items.has(k)) items.set(k, []);
      items.get(k).unshift(T('Reiter „{0}“', [T(TAB_LABEL[x[0]] || x[1])]));
    }
    const html = items.size ? `<summary>${esc(T('Manches ist ausgeblendet – warum?'))}</summary><ul>${[...items].map(([k, w]) => `<li><b>${esc(w.join(', '))}:</b> ${esc(rechtSatz(JSON.parse(k)))}</li>`).join('')}</ul>` : '';
    let box = $('rFehlt');
    if (box && box.dataset.h === html && box.parentNode === m) return;   // unverändert (der Beobachter von <main> ruft oft)
    if (!html) { if (box) box.remove(); return; }
    const open = Boolean(box && box.open);
    if (!box) { box = document.createElement('details'); box.id = 'rFehlt'; box.className = 'rfehlt'; }
    box.innerHTML = html; box.dataset.h = html; box.open = open;
    let anchor = m.querySelector(':scope > .tabrow') || m.querySelector(':scope > .leadbox') || m.querySelector(':scope > p.lead') || m.querySelector(':scope > h2.page');
    if (anchor && anchor.nextElementSibling && anchor.nextElementSibling.matches('.toolbar')) anchor = anchor.nextElementSibling;   // Knöpfe bleiben direkt unter den Reitern
    if (anchor) anchor.after(box); else m.prepend(box);
  }
  /* Zähler an den Reitern an Ort und Stelle setzen (nicht die Reiterzeile neu bauen: Knöpfe daneben und offene Fenster bleiben, wie sie sind); vorgelesen als „Anträge, 3 offen“ */
  function badgeTabs() {
    document.querySelectorAll('.drinktabs [data-tab]').forEach(b => {
      const n = badges[b.dataset.tab] || 0; let z = b.querySelector('.badge');
      if (!n) { if (z) z.remove(); b.removeAttribute('aria-label'); return; }
      if (!z) { z = document.createElement('span'); z.className = 'badge'; b.append(z); }
      z.textContent = n; z.setAttribute('aria-hidden', 'true');
      b.setAttribute('aria-label', T('{0}, {1} offen', [T(b.firstChild.textContent.trim()), n]));
    });
  }

  /* Einleitung über Reitern immer gleich hoch (2 Zeilen), damit die Reiter beim Wechsel nicht springen – längere Texte per „mehr“ aufklappen */
  function fixLead(h) {
    if (h.nextElementSibling && h.nextElementSibling.matches('.leadbox')) return h.nextElementSibling;   // schon eingerichtet (Reiter neu gesetzt)
    const box = document.createElement('div'); box.className = 'leadbox';
    while (h.nextElementSibling && h.nextElementSibling.matches('p.lead')) box.appendChild(h.nextElementSibling);
    h.after(box);
    requestAnimationFrame(() => {
      const ps = [...box.children]; if (!ps.length) return;
      if (!ps.some(x => x.scrollHeight > x.clientHeight + 1) && ps.length < 2) return;
      const b = document.createElement('button'); b.type = 'button'; b.className = 'leadmore'; b.textContent = 'mehr';
      b.onclick = e => { e.stopPropagation(); const o = box.classList.toggle('open'); b.textContent = o ? 'weniger' : 'mehr'; };
      box.appendChild(b);
    });
    return box;
  }

  async function go(p) {
    if (!(await leaveOk())) { setChrome(page); return; }
    unwatch();   // die neue Seite meldet ihre Formulare selbst wieder an
    { const t = $('toast'); if (t && !(Date.now() - toast.seit < 1000)) { clearTimeout(toast.t); t.classList.add('hidden'); } }   // Meldungen der vorigen Seite verschwinden beim Wechsel – außer sie gehört zu genau diesem Schritt („Gespeichert.“, danach zeichnet sich die Ansicht neu)
    // Detailansicht: Adresse #seite/art/id (Neuladen und Suche führen wieder hin)
    const [pk, dk, ...rest] = String(p).split('/'), did = decodeURIComponent(rest.join('/'));
    const dd = dk && DETAIL[dk];
    let det = dd && dd.page === pk && did && canAny(dd.perm) ? { key: dk, id: did } : null;
    p = pk;
    p = OLD_PAGE[p] || p;
    if (!RENDER[p] || !allowed(p)) { p = 'uebersicht'; det = null; }
    page = p; detailCur = det;
    CWZurueck.ort(ortNow());   // Adresse #seite… und Verlauf („Zurück“, theme-init.js)
    // Reiter der Module: neu einsetzen, sobald eine Seite ihren Inhalt schreibt. Nach erneuter Anmeldung (z. B. nach einem Update des Add-ons)
    // baut die Verwaltung ihr Grundgerüst neu – dann muss auch der Beobachter an das neue <main>, sonst fehlen die Reiter bis zum Neuladen.
    if ($('main') && go.obsEl !== $('main')) { if (go.obs) go.obs.disconnect(); go.obsEl = $('main'); go.obs = new MutationObserver(() => { placeDrinkTabs(); pageH1(); drawMissing(); }); go.obs.observe(go.obsEl, { childList: true }); }
    if ($('main') && go.reqEl !== $('main')) { if (go.req) go.req.disconnect(); go.reqEl = $('main'); let q = 0; go.req = new MutationObserver(() => { if (!q) q = requestAnimationFrame(() => { q = 0; markRequired($('main')); markSave($('main')); $('main').querySelectorAll('.tabs').forEach(tabFade); }); }); go.req.observe(go.reqEl, { childList: true, subtree: true }); }
    setChrome(p);
    $('side').classList.remove('open');
    $('main').onclick = null; $('main').oninput = null;
    $('main').innerHTML = '<p class="muted">Lade …</p>';
    // Seitenwechsel während eine langsame Seite noch lädt: endet die alte Seite nach der neuen, hätte sie den Inhalt überschrieben → neue Seite neu zeichnen
    const gen = go.gen = (go.gen || 0) + 1;
    const redraw = () => { const g2 = go.gen; go.fin = 0; go.stale = 0; renderCur().catch(pageFail).finally(() => { if (g2 === go.gen) { go.fin = g2; placeDrinkTabs(); drawMissing(); } }); };
    const settle = () => {
      if (gen === go.gen) { if (go.stale === gen) redraw(); else { go.fin = gen; placeDrinkTabs(); drawMissing(); } return; }
      // alte Seite fertig: aktuelle schon fertig → neu zeichnen, sonst merken (die aktuelle zeichnet sich am Ende neu)
      if (go.fin === go.gen) redraw(); else go.stale = go.gen;
    };
    renderCur().catch(pageFail).finally(settle);
    window.scrollTo(0, 0);
  }
  const hashOf = () => page + (detailCur ? `/${detailCur.key}/${encodeURIComponent(detailCur.id)}` : '');
  const renderCur = () => { fehltNow.clear(); return detailCur ? renderDetail(detailCur) : RENDER[page](); };   // jede Ansicht meldet fehlende Rechte selbst neu (GK.rechtFehlt)

  window.addEventListener('hashchange', () => { const p = location.hash.slice(1); if (me && p && p !== hashOf() && !(history.state && history.state.cwz)) go(p); });   // Einträge mit cwz: „Zurück“ (CWZurueck) hat die Seite schon gewechselt
  /* „Zurück“ (theme-init.js): Ort = Adresse, im Einrichtungs-Assistenten mit „|Schritt“ – so geht es dort zum vorigen Schritt */
  const ortNow = () => { const w = window.GK.wiz && window.GK.wiz.auf(page); return hashOf() + (w ? '|' + w : ''); };
  CWZurueck.an({ start: 'uebersicht', adresse: wo => '#' + wo.split('|')[0],
    gehe: wo => { const [p, w] = wo.split('|'); if (!me) { page = p; return; }   // abgemeldet: erst nach dem Anmelden
      if (w) window.GK.wiz.open(w); else { if (window.GK.wiz) window.GK.wiz.aus(); go(p); } },
    frage: () => (window.GK.wiz && window.GK.wiz.dirty() ? window.GK.wiz.leave : dirty ? leaveOk : null) });
  /** Seite wählen und die Verwaltung neu laden (Module geändert) */
  const neuLaden = p => { page = p; detailCur = null; CWZurueck.ort(ortNow()); location.reload(); };

  /* ---------- Detailansicht eines Datensatzes (Regel 9) ----------
     Ersetzt die Seite: Überschrift = Name des Datensatzes, darunter genau eine Reiterzeile mit „← Zurück“ und den Reitern des Datensatzes –
     die Modulreiter verschwinden so lange. Adresse #seite/art/id, der Reiter wird je Art gemerkt (wie GK.tabs). */
  const DETAIL = {};
  let detailCur = null;   // { key, id } der offenen Detailansicht
  async function renderDetail(det) {
    if (DETAIL[det.key].lazy) await loadModule(DETAIL[det.key].lazy);   // Detailansicht eines noch nicht geladenen Moduls
    const d = DETAIL[det.key];
    if (d.lazy) throw new Error('Nicht mehr vorhanden.');
    const rec = await d.load(det.id);
    if (!rec) { toast('Nicht mehr vorhanden.'); detailCur = null; CWZurueck.ort(ortNow(), true); return RENDER[page](); }
    const list = rec.tabs && rec.tabs.length ? rec.tabs : [['', '']];
    const store = 'tab_detail_' + det.key;
    let cur = sget(store); if (!list.some(t => t[0] === cur)) cur = list[0][0];
    $('main').innerHTML = `<h2 class="page" translate="no">${esc(rec.title)}</h2>${rec.lead ? `<p class="lead">${esc(rec.lead)}</p>` : ''}
      <div class="tabrow detailrow"><button type="button" class="btn ghost detback" id="detBack">← ${esc(d.back)}</button>
        <span id="detTabs"></span><div class="tabtools" id="tabTools"></div></div>
      <div class="tabbody detbody"></div>`;
    const body = $('main').querySelector('.detbody');
    $('detBack').onclick = () => go(page);
    const pick = async k => {
      sset(store, k);
      const tt = $('tabTools'); if (tt) tt.innerHTML = '';
      body.innerHTML = '<p class="muted">Lade …</p>';
      try { await d.render(k, body, rec, det.id); } catch (e) { fail(e); }
    };
    if (list[0][1]) { const bar = tabBar(list, 'data-tab', { pick, role: true }); $('detTabs').replaceWith(bar); await bar.show(cur); } else { $('detTabs').remove(); await pick(cur); }
  }

  /** Hauptüberschrift: die Seitenüberschrift (h2.page) gilt für Screenreader als Ebene 1 – so hat jede Seite genau eine (WCAG 1.3.1, planung/ui-review.md Punkt 4) */
  function pageH1() {
    const m = $('main'); if (!m) return;
    const h = m.querySelector('h2.page'); if (h && h.getAttribute('aria-level') !== '1') { h.setAttribute('role', 'heading'); h.setAttribute('aria-level', '1'); }
  }
  /** Pflichtfelder: ein Feld mit `required` bekommt in seiner Beschriftung „(Pflicht)“ (wie bei den Einwilligungen) – überall gleich, in Fenstern und auf Seiten (planung/ui-review.md Punkt 5).
   *  Module setzen nur das Attribut `required`; hier wird die Beschriftung nachgerüstet. */
  function markRequired(root) {
    (root || document).querySelectorAll('label.f:has(> input[required], > select[required], > textarea[required])').forEach(l => {
      if ([...l.children].some(c => c.classList.contains('flab'))) return;
      const t = [...l.childNodes].find(n => n.nodeType === 3 && n.textContent.trim()); if (!t) return;
      const w = document.createElement('span'), r = document.createElement('span');
      w.className = 'flab'; r.className = 'req'; r.textContent = T('(Pflicht)');
      t.replaceWith(w); w.append(t, ' ', r);
    });
  }
  /** Feste Speichern-Leiste am Handy: eine Knopfzeile mit nur „Speichern“ klebt unten am Rand, solange ihre Karte zu sehen ist – lange Formulare (Mitglied › Stammdaten) hatten den Knopf erst nach 3 000 px (Punkt 15).
   *  Die Leiste bleibt im Fluss (sticky): am Ende steht sie an ihrem Platz und verdeckt nichts. Aussehen nur ≤ 700 px (admin.html, .savebar). */
  function markSave(root) {
    (root || document).querySelectorAll('.row:not(.savebar) > .btn.primary:only-child').forEach(b => { if (/^Speichern\b/.test(b.textContent.trim()) && !b.closest('.dialog, .overlay')) b.parentElement.classList.add('savebar'); });
  }
  /** Zähler im Menü: der Punkt ist nur Zeichen – der Name des Eintrags nennt die Zahl getrennt („Mitglieder, 5 offen“), null wird nicht vorgelesen (Punkt 14) */
  function navA11y() {
    document.querySelectorAll('#side button.nav, #side button.navb').forEach(btn => {
      const kids = [...btn.children], lab = kids.find(c => c.tagName === 'SPAN' && !c.classList.contains('badge')), b = kids.find(c => c.classList.contains('badge')); if (!lab || !b) return;
      b.setAttribute('aria-hidden', 'true');
      const txt = btn.classList.contains('navb') ? [...btn.parentElement.querySelectorAll('.navgi .badge:not(.hidden)')].map(x => x.textContent.trim()) : b.classList.contains('hidden') ? [] : [b.textContent.trim()];
      const n = txt.filter(x => x !== '!').reduce((a, x) => a + (Number(x) || 0), 0);
      if (!txt.length || (!txt.includes('!') && !n)) { btn.removeAttribute('aria-label'); return; }
      const name = lab.textContent.trim();
      btn.setAttribute('aria-label', txt.includes('!') ? T('{0}, Achtung', [name]) : T('{0}, {1} offen', [name, n]));
    });
  }
  async function refreshBadges() {
    const setB = (k, n, cls) => { const b = document.querySelector(`[data-badge="${k}"]`); if (b) { b.textContent = n || ''; b.classList.toggle('hidden', !n); if (cls) b.classList.add(cls); } };
    // alle Zahlen in einer Anfrage (Kern und mitgelieferte Module, Server-Hook adminBadges); Fremd-Module zusätzlich über GK.badges
    if (refreshBadges.lauf) { refreshBadges.nochmal = true; return refreshBadges.lauf; }   // schon unterwegs: danach einmal nachholen statt doppelt fragen
    refreshBadges.lauf = api('badges').then(b => { badges = { ...badges, ...b }; }).catch(() => {}).finally(() => { refreshBadges.lauf = null; });
    await refreshBadges.lauf;
    if (refreshBadges.nochmal) { refreshBadges.nochmal = false; return refreshBadges(); }
    for (const fn of BADGE_HOOKS) { try { Object.assign(badges, await fn()); } catch (e) { /* egal */ } }
    // Menüeinträge: Seite selbst oder Summe der Seiten eines Moduls
    for (const g of Object.keys(MODG)) { const v = GPAGES(g).map(x => badges[x[0]] || 0); setB(g, v.includes('!') ? '!' : v.reduce((a, x) => a + x, 0), v.includes('!') ? 'r' : 'a'); }   // „!“ = Sicherung fehlt (rot)
    PAGES.filter(x => x[3] === 'module').forEach(([k]) => setB(k, badges[k] || 0, 'a'));
    setB('konten', groupOf('konten') ? 0 : badges.konten || 0);
    navDots(); navA11y();
    badgeTabs();
  }
  const BADGE_HOOKS = [];

  async function loadArticles() { cache.articles = await api('articles'); return cache.articles; }
  async function loadMembers() { const r = await api('members'); cache.members = r.rows; cache.seasonStart = r.seasonStart; return cache.members; }
  const articleOptions = (sel, { ignore = false, create = false, empty = '— Artikel wählen —' } = {}) =>
    `<option value="">${empty}</option>${ignore ? `<option value="ignore" ${sel === 'ignore' ? 'selected' : ''}>— ignorieren (kein Getränk) —</option>` : ''}
     ${cache.articles.filter(a => a.active || a.id === sel).map(a => `<option value="${a.id}" ${a.id === sel ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}
     ${create && can('artikel') ? '<option value="new">+ neuen Artikel anlegen …</option>' : ''}`;

  function rangeBar(from, to, id = 'rng', extra = '') {   // extra: weiteres Filterfeld in derselben Zeile (z. B. „Nur Konto“)
    return `<div class="row mb14" id="${id}">
      <label class="f">Von<input type="date" name="from" value="${from}"></label>
      <label class="f">Bis<input type="date" name="to" value="${to}"></label>${extra}
      <button class="btn" data-r="apply" data-pruefbar>Anzeigen</button>
      <button class="btn ghost" data-r="season">Geschäftsjahr</button></div>`;
  }
  function bindRange(id, cb) {
    const box = $(id);
    box.addEventListener('click', e => {
      const b = e.target.closest('[data-r]'); if (!b) return;
      // „Geschäftsjahr“: vom Beginn des laufenden Geschäftsjahres (Kern-Einstellung) bis heute
      if (b.dataset.r === 'season') { const fm = (cache.settings && cache.settings.fiscalMonth) || 1, t = today(), y = +t.slice(5, 7) >= fm ? +t.slice(0, 4) : +t.slice(0, 4) - 1; box.querySelector('[name=from]').value = `${y}-${String(fm).padStart(2, '0')}-01`; box.querySelector('[name=to]').value = t; }
      cb(box.querySelector('[name=from]').value, box.querySelector('[name=to]').value);
    });
  }

  const RENDER = {};

  /* Funktionsimport: Einstellungen eines Moduls aus einer Exportdatei übernehmen */
  function funcImport(id, name, after) {
    window.CWPick.file('.json,application/json').then(async f => {
      if (!f) return;
      let body;
      try { body = JSON.parse(await f.text()); } catch (e) { return fail(new Error('Die Datei ist keine gültige Exportdatei.')); }
      if (!body || !['clubwerk-funktion', 'vereinsheim-funktion'].includes(body.format)) return fail(new Error('Die Datei ist keine Funktions-Exportdatei von Clubwerk.'));
      if (body.module !== id) return fail(new Error(`Die Datei gehört zum Modul „${body.name || body.module}“, nicht zu „${name}“.`));
      let vorschau = '', needPw = false;
      try { const v = await api('extensions/' + id + '/import', 'POST', { ...body, dry: true }); vorschau = `Das würde passieren: ${v.summary}\n\n`; needPw = v.needPassword; } catch (e) { return fail(e); }
      if (!await ask(`Einstellungen für „${name}“ importieren?\n\nQuelle: ${body.club || 'unbekannt'}${body.exported ? ', ' + body.exported : ''}\n\n${vorschau}Gleichnamige Einträge werden aktualisiert, neue angelegt, nichts wird gelöscht. Buchungen, Protokolle und Freischaltungen bleiben erhalten.`)) return;
      try {
        // ordnet der Import Türen oder Ventilen Geräte neu zu: mit eigenem Passwort bestätigen (gleiche Regel wie in den Einstellungen des Moduls)
        const pw = needPw ? await askText('Geräte zuordnen\n\nDer Import ordnet Türen oder Ventilen Geräte aus Home Assistant neu zu. Bitte mit deinem Passwort bestätigen – der Vorstand wird zusätzlich benachrichtigt.', '', { password: true, ok: 'Importieren' }) : null;
        if (needPw && !pw) return;
        const r = await api('extensions/' + id + '/import', 'POST', needPw ? { ...body, myPassword: pw } : body);
        await ask(`Import abgeschlossen.\n\n${r.summary || ''}`, { okOnly: true, danger: false }).catch(() => {});
        if (after) after(); else location.reload();
      } catch (e) { fail(e); }
    });
  }
  /** Karte „Funktion exportieren / importieren“ für die Seite eines Moduls */
  function funcBox(el, id, name, after) {
    if (!el) return;
    el.innerHTML = `<div class="card"><h3>Einstellungen übertragen</h3>
      <p class="muted s mt0">Alle Einstellungen und Listen von „${esc(name)}“ (z. B. Artikel, Plätze, Beitragsarten) als Datei sichern oder aus einer Datei übernehmen – z. B. für einen zweiten Verein oder nach einer Neuinstallation. Beim Import werden gleichnamige Einträge aktualisiert, neue angelegt, nichts gelöscht. PINs, Passwörter und Schlüssel sind nicht enthalten.</p>
      <div class="row"><a class="btn" href="api/admin/extensions/${esc(id)}/export" download>Einstellungen exportieren</a><button class="btn" data-fbimp="1">Einstellungen importieren …</button></div></div>`;
    el.querySelector('[data-fbimp]').onclick = () => funcImport(id, name, after);
  }

  /** Sortierbare Tabelle: Klick auf die Spaltenüberschrift sortiert, zweiter Klick dreht um (aria-sort, Pfeil ▲/▼, Tastatur), am Handy eine Auswahl.
   *  cols = { schluessel: { label, cmp: (a, b) => Zahl, empty?: zeile => Leerwert (immer ans Ende), selLabel?: [aufsteigend, absteigend] } }, def = { k, d } (d: 1 oder -1).
   *  Wahl wird je Gerät gemerkt (localStorage, key). Nutzung: GK.sortKit(…).sort(zeilen), .th('k', 'Name'), .select(id), .bind(wurzel, selectElement, neuZeichnen). */
  function sortKit(key, def, cols) {
    let s = def; try { const v = JSON.parse(localStorage.getItem(key) || 'null'); if (v && cols[v.k] && (v.d === 1 || v.d === -1)) s = v; } catch (e) { /* ohne Speicher */ }
    const save = () => { try { localStorage.setItem(key, JSON.stringify(s)); } catch (e) { /* ohne Speicher */ } };
    const tie = cols[def.k].cmp;
    return {
      get: () => s,
      sort: rows => rows.slice().sort((a, b) => { const c = cols[s.k], ea = c.empty ? c.empty(a) : false, eb = c.empty ? c.empty(b) : false; return ea !== eb ? (ea ? 1 : -1) : (ea ? 0 : c.cmp(a, b) * s.d) || tie(a, b); }),
      th: (k, label, attrs = '') => `<th ${attrs} aria-sort="${s.k === k ? (s.d === 1 ? 'ascending' : 'descending') : 'none'}"><button type="button" class="srt" data-srt="${k}">${esc(label)}<span class="srt-pfeil" aria-hidden="true">${s.k === k ? (s.d === 1 ? '▲' : '▼') : ''}</span></button></th>`,
      select: id => `<label class="f mv-fsel srt-sel"><select id="${id}" data-nodirty aria-label="${esc(T('Sortieren'))}">${Object.entries(cols).map(([k, c]) => [1, -1].map(d => `<option value="${k}:${d}"${s.k === k && s.d === d ? ' selected' : ''}>${esc(T(c.selLabel ? c.selLabel[d === 1 ? 0 : 1] : c.label + (d === 1 ? ' aufsteigend' : ' absteigend')))}</option>`).join('')).join('')}</select></label>`,
      bind(root, sel, redraw) {
        const set = (k, d) => { s = { k, d }; save(); if (sel) sel.value = `${k}:${d}`; redraw(); };
        root.addEventListener('click', e => { const b = e.target.closest('[data-srt]'); if (b && root.contains(b)) set(b.dataset.srt, s.k === b.dataset.srt ? -s.d : 1); });
        if (sel) sel.onchange = () => { const [k, d] = sel.value.split(':'); set(k, +d); };
      },
    };
  }

  /* Schnittstelle für Erweiterungen (deren admin.js meldet sich hier an) */
  /** Auswahl eines Geräts aus Home Assistant (Zugang, Beregnung): passende Geräte oben, alle mit weitere: true unter „Weitere“ –
   *  so bleibt ein ungewöhnlich eingebundenes Gerät wählbar. Eine gespeicherte Auswahl, die Home Assistant nicht mehr nennt, bleibt sichtbar und gewählt.
   *  o.leer: erste Zeile, o.fehlt: Zusatz für ein fehlendes Gerät, o.kurz: nur der Name ohne Kennung (bei gleichem Namen mit Kennung) */
  function haOptions(list, sel, o = {}) {
    const short = x => x.name.replace(` (${x.ref})`, '');
    const doppelt = new Set(), seen = new Set();
    if (o.kurz) for (const x of list) { const n = short(x); if (seen.has(n)) doppelt.add(n); seen.add(n); }
    const label = x => (o.kurz && !doppelt.has(short(x)) ? short(x) : x.name);
    const opt = x => `<option value="${esc(x.ref)}" ${x.ref === sel ? 'selected' : ''}>${esc(label(x))}</option>`;
    const rest = list.filter(x => x.weitere);
    return `<option value="">${esc(T(o.leer || '– wählen –'))}</option>${sel && !list.some(x => x.ref === sel) ? `<option value="${esc(sel)}" selected>${esc(sel)} ${esc(T(o.fehlt || '– fehlt'))}</option>` : ''}`
      + list.filter(x => !x.weitere).map(opt).join('') + (rest.length ? `<optgroup label="${esc(T('Weitere'))}">${rest.map(opt).join('')}</optgroup>` : '');
  }
  window.GK = {
    /** Selbst wachsendes einzeiliges Textfeld (<textarea data-grow rows="1">) nach einer Wertänderung per Skript anpassen */
    fit: growFit,
    haOptions, sortKit, $, esc, euro, deDate, deTime, today, toCents, centsToInput, api, toast, fail, dialog, closeDialog, can, canFull, RENDER, icon, T, printHtml: (...a) => printHtml(...a), copyText: t => copyText(t),
    scheme: () => SCHEME, ask, askText, withPassword, deleteMember, watch, clean, later, every, tabs, funcBox, lastFirst, busy, formError, pflichtOk, stoerungKarte, klebend, invite: (...a) => appInvite(...a), go: p => go(p),
    /** Fortschritt eines Massenversands im Fenster (src/versand.js): GK.versand(el, () => api('versand?ids=…'), { onDone }) */
    versand: (...a) => versandStand(...a),
    me: () => me,
    /** Antwort von api/admin/status beim Start der Verwaltung (spart eine zweite Anfrage) */
    startStatus: () => startStatus,
    page: () => page, neuLaden: p => neuLaden(p),
    /** ungespeicherte Änderungen? Rückfrage „Verwerfen?“ → true = weiter */
    leaveOk: () => leaveOk(),
    /** Verwaltung neu aufbauen (nach der Ersteinrichtung) */
    restart: () => start(),
    /** fn nach dem Aufbau der Verwaltung ausführen (nach jeder Anmeldung) */
    afterShell: fn => { if (typeof fn === 'function') AFTER_SHELL.push(fn); },
    /** Tablet im Vereinsheim eingeschaltet? (Einstellungen › Tablet) */
    tabletOn: () => tabletOnUI,
    /** Einstellungen öffnen, gleich im richtigen Bereich (z. B. 'bank') */
    openSettings: sec => { sset('cw_setsec', sec); if (page === 'einstellungen') RENDER.einstellungen(); else go('einstellungen'); },
    modules: () => cache.modules || [],
    /** Modul der offenen Seite ('getraenke' für Verkauf und Lager, Erweiterungs-id, sonst 'kern') – für den Design-Prüfstand */
    pageModule: () => { const pg = PAGES.find(x => x[0] === page); return !pg ? 'kern' : ['getraenke', 'lager'].includes(pg[3]) ? 'getraenke' : PAGE_MOD[page] || 'kern'; },
    /** Knöpfe einer Seite rechts in die Reiterzeile setzen (statt in eine eigene Zeile darüber): GK.tabTools(html, owner).
     *  owner = Element des Seiteninhalts; verschwindet es (andere Ansicht), werden die Knöpfe entfernt. Rückgabe: Container oder null (Seite ohne Reiter) */
    tabTools(html, owner) {
      placeDrinkTabs();
      const box = $('tabTools'); if (!box) return null;
      box.innerHTML = html || ''; tabToolsOwner = owner || null;
      fitTools();
      return box;
    },
    /** registerPage({ key, title, perm, render, group, before, icon, tab, order, bereich })
     *  group: 'module' (eigener Menüeintrag, Standard) · 'verein' · 'system' (Reiter von „System“) · { key, label, icon, order } = Modul mit mehreren Seiten als Reiter (wie „Verkauf“)
     *  order: Position, wenn der Eintrag in BEREICHE nicht vorkommt (ohne Angabe 50 = hinten, in Registrierungsreihenfolge)
     *  bereich: Bereich der Seitenleiste für Einträge, die BEREICHE nicht kennt ('gastro' · 'sport' · 'anlage' · 'mitglieder' · 'finanzen' · 'verein', Standard 'verein') */
    registerPage({ key, title, perm, render, group, before, icon, tab, order, bereich }) {
      // nachgeladenes Modul: die Seite steht schon aus dem Verzeichnis da – nur die echte Darstellung einsetzen
      if (PAGES.some(p => p[0] === key)) { if (RENDER[key] && RENDER[key].cwLazy && RENDER[key].cwLazy === lazyNow() && typeof render === 'function') RENDER[key] = render; return; }
      if (!/^[a-z0-9-]+$/.test(key)) return;
      RENDER[key] = render;
      if (icon && ICO[icon]) PAGE_ICON[key] = icon;
      if (order) PAGE_ORDER[key] = order;
      if (loadingExt) PAGE_MOD[key] = loadingExt;
      let gk = group === 'verein' || group === 'system' ? group : 'module';
      if (group && typeof group === 'object' && /^[a-z0-9-]+$/.test(group.key || '')) { gk = 'g-' + group.key; if (!MODG[gk]) MODG[gk] = { label: group.label || title, icon: ICO[group.icon] ? group.icon : 'modul', order: group.order || 50 }; }
      if (typeof bereich === 'string') BEREICH_OF[gk.startsWith('g-') ? gk : key] = bereich;
      if (tab) TAB_LABEL[key] = tab;
      const entry = [key, title, perm || null, gk];
      const at = before ? PAGES.findIndex(p => p[0] === before) : -1;
      if (at >= 0) PAGES.splice(at, 0, entry); else PAGES.push(entry);
    },
    /** Menüeintrag umbenennen (z. B. „Mitglieder & Konten“ → „Getränkekonten & PINs“, wenn die Mitgliederverwaltung aktiv ist) */
    relabel(key, title) { if (lazyNow()) return; const p = PAGES.find(x => x[0] === key); if (p) { p[1] = title; if (TAB_LABEL[key]) TAB_LABEL[key] = title; } },
    /** Seite in einen anderen Bereich verschieben, z. B. „Konten & PINs“ zu „Verkauf“ (group: 'getraenke' | 'verein' | Modulschlüssel), optional vor eine Seite */
    regroup(key, group, { title, before, tab } = {}) {
      if (lazyNow()) return;   // schon aus dem Verzeichnis umgruppiert
      const i = PAGES.findIndex(x => x[0] === key); if (i < 0) return;
      const [p] = PAGES.splice(i, 1); p[3] = MODG[group] ? group : MODG['g-' + group] ? 'g-' + group : group;
      if (title) { p[1] = title; TAB_LABEL[key] = tab || title; }
      const to = before || (p[3] === 'getraenke' ? 'auswertung' : null);   // Verkauf: Konten steht vor Auswertung und Einstellungen
      const at = to ? PAGES.findIndex(x => x[0] === to) : -1;
      if (at >= 0) PAGES.splice(at, 0, p); else { const last = PAGES.map(x => x[3]).lastIndexOf(p[3]); PAGES.splice(last >= 0 ? last + 1 : PAGES.length, 0, p); }
    },
    /** Einträge für die Suche (Strg/⌘ K): registerSearch([{ label, page, tab, sec, seg, card, field, btn, words, perm, kind, in }]) – siehe Kommentar an SEARCH */
    registerSearch(list) { if (lazyNow()) return; for (const e of list || []) if (e && e.label && e.page) SEARCH.push({ kind: 'einstellung', words: '', ...e }); },
    /** Für den Design-Prüfstand: alle sichtbaren Sucheinträge und der Sprung dorthin (true = Ziel gefunden) */
    searchIndex: () => searchIndex(), searchJump: e => searchJump(e),
    /** Knopf fehlt wegen eines Rechts: rechtFehlt('buchungen', '+ Betrag auf Konto') → '' (für Vorlagen); der Kern nennt es im Hinweis unter der Reiterzeile */
    rechtFehlt: (recht, was) => rechtFehlt(recht, was),
    /** Sprung zu einem Datensatz-Treffer der Suche (Server-Hook „search“) ohne Detailansicht: registerHit(art, { tab: [tabsKey, reiter], before(id, ref), find(id, ref) → Element })
     *  before setzt Filter der Liste (z. B. „Alle“), find liefert die Zeile, die hervorgehoben wird. Mit Detailansicht (registerDetail, gleiche Art) ist nichts anzumelden. */
    registerHit(art, h) { if (/^[a-z0-9-]+$/.test(art) && h) HIT[art] = h; },
    /** Zahlen für Reiter-Abzeichen: fn() → { seitenschlüssel: Anzahl } */
    badges(fn) { BADGE_HOOKS.push(fn); },
    refreshBadges: () => refreshBadges(),
    /** Für Tests (admintempo): Stand von Seiten, Suche, Detail- und Treffer-Arten – gleich, ob Module sofort oder erst beim Öffnen laden */
    stand: () => ({ pages: PAGES.map(p => [...p]), search: SEARCH.map(e => JSON.stringify(e)), detail: Object.keys(DETAIL).sort().map(k => [k, DETAIL[k].page]), hit: Object.keys(HIT).sort(), geladen: Object.keys(MODLOAD), offen: Object.keys(LAZY) }),
    /** Einstellungskarten eines Moduls nach Bereichen ordnen (untereinander, mit Abschnittsüberschriften): sectionize({ root, secs: [[key, label]], keyOf }) */
    sectionize: o => sectionize(o),
    /** Detailansicht anmelden: registerDetail({ key, page, back, perm, load, render })
     *  key: Art ('mitglied'), page: Seite, zu der sie gehört, back: Text des Zurück-Knopfs (Standard „Zurück“), perm wie bei registerPage,
     *  load: async id → { title, lead, tabs: [[key, label]] } oder null (gibt es nicht mehr), render: async (reiter, body, datensatz, id) */
    registerDetail({ key, page: pg, back, perm, load, render }) { if (/^[a-z0-9-]+$/.test(key) && pg && load && render) DETAIL[key] = { page: pg, back: back || 'Zurück', perm, load, render }; },
    /** Datensatz öffnen (Adresse #seite/art/id), optional gleich in einem Reiter */
    openDetail(key, id, tab) { const d = DETAIL[key]; if (!d) return Promise.resolve(); if (tab) sset('tab_detail_' + key, tab); return go(`${d.page}/${key}/${encodeURIComponent(id)}`); },
    /** Detailansicht schließen, zurück zur Seite */
    closeDetail: () => go(page),
  };
  // Kernseiten aus eigenen Dateien (z. B. mail.js), die vor admin.js geladen wurden
  (window.CW_PAGES || []).forEach(fn => { try { fn(window.GK); } catch (e) { console.error('Seite', e); } });
  window.CW_PAGES = { push: fn => { try { fn(window.GK); } catch (e) { console.error('Seite', e); } } };

  /* Suche: Datensätze des Kerns – Konto (Zeile auswählen, Detailkarte zeigt Konto und PIN) und Artikel (Zeile hervorheben) */
  window.GK.registerHit('konto', { before: (id, ref) => { cache.mSel = Number(id); cache.mFilter = ref === 'aus' ? 'aus' : 'alle'; },
    find: id => $('main').querySelector(`#mTbl tr[data-sel="${Number(id)}"]`) || $('main').querySelector(`[data-pn="${Number(id)}"]`)?.closest('tr') });
  window.GK.registerHit('artikel', { find: id => $('main').querySelector(`[data-e="${Number(id)}"]`)?.closest('tr') });
  /* Suche: Einstellungen und Aktionen des Kerns (Seiten und Reiter findet sie von selbst) */
  const SET = sec => ['cw_setsec', sec], APS = sec => ['cw_appsec', sec], E = 'einstellungen';
  window.GK.registerSearch([
    { label: 'Vereinsname und Vereinsfarbe', page: E, sec: SET('verein'), card: 'Verein', field: 'club', words: 'Name Farbe Verein', perm: E, in: 'Verein' },
    { label: 'Zweitfarbe des Vereins', page: E, sec: SET('verein'), card: 'Verein', field: 'clubColor2', words: 'Farbe Zweitfarbe Akzent Logo', perm: E, in: 'Verein' },
    { label: 'Anschrift des Vereins', page: E, sec: SET('verein'), card: 'Verein', field: 'clubStreet', words: 'Adresse Straße PLZ Ort Anschrift Sitz Rechnung', perm: E, in: 'Verein' },
    { label: 'E-Mail und Telefon des Vereins', page: E, sec: SET('verein'), card: 'Verein', field: 'clubEmail', words: 'Kontakt Telefon Mail Rufnummer', perm: E, in: 'Verein' },
    { label: 'Webseite des Vereins', page: E, sec: SET('verein'), card: 'Verein', field: 'clubWeb', words: 'Homepage Internet Web Adresse Briefkopf', perm: E, in: 'Verein' },
    { label: 'Vereinslogo', page: E, sec: SET('verein'), card: 'Vereinslogo', words: 'Logo Wappen Bild hochladen', perm: E, in: 'Verein' },
    { label: 'Vereinssprache', page: E, sec: SET('verein'), card: 'Vereinssprache', field: 'lgClub', words: 'Sprache Englisch', perm: E, in: 'Verein' },
    { label: 'Bankkonten des Vereins', page: E, sec: SET('bank'), card: 'Bankkonten', words: 'IBAN BIC Konto Bank Vereinskonto', in: 'Bankkonten' },
    { label: 'Postfach (Versand von E-Mails)', page: E, sec: SET('mail'), card: 'Postfach', words: 'SMTP Mailserver Absender E-Mail', perm: E, in: 'Postfach' },
    { label: 'Testmail senden', page: E, sec: SET('mail'), btn: 'Testmail senden', words: 'E-Mail Postfach', perm: E, kind: 'aktion', in: 'Postfach' },
    { label: 'Vereinsnetz', page: E, sec: SET('erreichbar'), card: 'Vereinsnetz', field: 'apNets', words: 'Netz WLAN Netzwerk Gast VPN Erreichbarkeit', perm: E, in: 'Erreichbarkeit' },
    { label: 'Weitere Adressen der Verwaltung', page: E, sec: SET('erreichbar'), card: 'Weitere Adressen', words: 'Adresse Hostname Domain Rechnername DuckDNS', perm: E, in: 'Erreichbarkeit' },
    { label: 'HTTPS und Zugang von außen', page: E, sec: SET('erreichbar'), card: 'Verschlüsselung und Zugang', words: 'HTTPS Zertifikat Tunnel Cloudflare Internet', perm: E, in: 'Erreichbarkeit' },
    { label: 'Tablet-Passwort', page: E, sec: SET('tablet'), card: 'Passwort für das Tablet', words: 'Passwort Kennwort Sperre Tablet sperren', perm: E, in: 'Tablet' },
    { label: 'Alle Tablets abmelden', page: E, sec: SET('tablet'), btn: 'Alle Geräte abmelden', words: 'Geräte abmelden Tablet', perm: E, kind: 'aktion', in: 'Tablet' },
    { label: 'Seitenleiste der Verwaltung anpassen (Bereiche umbenennen, ordnen, Einträge verschieben)', page: E, sec: SET('verein'), card: 'Seitenleiste', words: 'Menü Navigation Bereiche Reihenfolge umbenennen verschieben Gastro Sport Anlage Standard', perm: E, in: 'Verein' },
    { label: 'Leiste am Tablet (Reihenfolge, Start-Reiter)', page: E, sec: SET('tablet'), card: 'Leiste am Tablet', words: 'Reihenfolge Reiter Kopfzeile Start', perm: E, in: 'Tablet' },
    { label: 'Modul am Tablet zeigen oder ausblenden', page: E, sec: SET('tablet'), card: 'Leiste am Tablet', words: 'Beregnung Zugang Türen Tablet zeigen ausblenden Schalter Kopfzeile', perm: E, in: 'Tablet' },
    { label: 'Links in der Kopfzeile', page: E, sec: SET('tablet'), card: 'Links in der Kopfzeile', words: 'Link Kopfzeile Tablet', perm: E, in: 'Tablet' },
    { label: 'Darstellung am Tablet (hell, dunkel, Hoher Kontrast)', page: E, sec: SET('tablet'), card: 'Darstellung am Tablet', field: 'tkTheme', words: 'Hoher Kontrast Sonne Theke dunkel hell Design Darstellung', perm: E, in: 'Tablet' },
        { label: 'Tablet & Home Assistant', page: E, sec: SET('tablet'), card: 'Tablet & Home Assistant', words: 'Home Assistant Tablet', perm: E, in: 'Tablet' },
    { label: 'Module ein- und ausschalten', page: E, sec: SET('module'), card: 'Module & Erweiterungen', words: 'Modul Erweiterung einschalten ausschalten deinstallieren', perm: E, in: 'Module' },
    { label: 'Einstellungen eines Moduls exportieren oder importieren', page: E, sec: SET('module'), btn: 'Einstellungen exportieren', words: 'Export Import Einstellungen übertragen Modul', perm: E, kind: 'aktion', in: 'Module' },
    { label: 'Erweiterung einspielen (ZIP)', page: E, sec: SET('module'), btn: 'Erweiterung einspielen', words: 'Modul Erweiterung', perm: E, kind: 'aktion', in: 'Module' },
    { label: 'Übersetzung verbessern oder Sprache hinzufügen', page: E, sec: SET('sprache'), card: 'Sprachen', words: 'Übersetzung Sprache', perm: E, kind: 'aktion', in: 'Sprachen' },
        { label: 'Löschfristen (Protokoll, Türen, E-Mails …)', page: E, sec: SET('datenschutz'), card: 'Löschfristen', words: 'DSGVO Datenschutz Aufbewahrung löschen Frist Protokoll', perm: E, in: 'Datenschutz', boost: 1 },
        { label: 'Datenschutzhinweis in der Mitglieder-App', page: E, sec: SET('datenschutz'), card: 'Datenschutzhinweis', field: 'dsText', words: 'DSGVO Datenschutzerklärung App Hinweis', perm: E, in: 'Datenschutz' },
        { label: 'Verzeichnis von Verarbeitungstätigkeiten', page: E, sec: SET('datenschutz'), card: 'Verzeichnis', words: 'DSGVO Verarbeitungsverzeichnis Art. 30 drucken', perm: E, in: 'Datenschutz' },
        { label: 'Update von Clubwerk', page: E, sec: SET('update'), card: 'Update von Clubwerk', words: 'Update Version aktualisieren ZIP', perm: E, in: 'Update' },
    { label: 'Mein Passwort ändern', page: 'konto', card: 'Mein Passwort', field: 'pwCur', words: 'Passwort Kennwort Konto', in: 'Mein Konto' },
    { label: 'Meine Sprache in diesem Browser', page: 'konto', card: 'Anzeige in diesem Browser', field: 'lgMine', words: 'Sprache Englisch', in: 'Mein Konto' },
    { label: 'Hell, dunkel oder Hoher Kontrast (Darstellung)', page: 'konto', card: 'Anzeige in diesem Browser', field: 'themeSel', words: 'Dunkel Hell Design Modus Darstellung Nachtmodus Kontrast', in: 'Mein Konto' },
    { label: 'Mein E-Mail-Absender', page: 'konto', card: 'Mein E-Mail-Absender', words: 'Absender Antworten Signatur Unterschrift Mail', perm: 'email', in: 'Mein Konto' },
    { label: 'Verschlüsselung der persönlichen Daten', page: 'sicherung', card: 'Verschlüsselung der persönlichen Daten', words: 'Tresor Verschlüsselung Datenschutz' },
    { label: 'Jetzt sichern', page: 'sicherung', btn: 'Jetzt sichern', words: 'Sicherung Backup', kind: 'aktion' },
    { label: 'Sicherungspasswort', page: 'sicherung', card: 'Sicherungspasswort', words: 'Passwort Sicherung Backup' },
    { label: 'Zeitplan und Aufbewahrung der Sicherungen', page: 'sicherung', card: 'Zeitplan & Aufbewahrung', words: 'Sicherung Uhrzeit aufbewahren' },
    { label: 'Sicherungsziele (Dropbox, Google Drive, NAS, Cloud)', page: 'sicherung', card: 'Sicherungsziele', words: 'Dropbox Google Drive NAS Cloud FRITZ!Box Ziel Sicherung' },
    { label: 'Wiederherstellen', page: 'sicherung', card: 'Wiederherstellen', words: 'Sicherung einspielen Backup', kind: 'aktion' },
    { label: 'Datenbank-Schnappschüsse', page: 'sicherung', card: 'Datenbank-Schnappschüsse', words: 'Schnappschuss Datenbank Sicherung' },
    { label: 'Mitglied für die App freischalten', page: 'app', perm: 'konten', sec: APS('mitglieder'), card: 'Mitglied freischalten', words: 'App Einladung QR-Code Handy koppeln', kind: 'aktion', in: 'Mitglieder' },
    { label: 'Wer sieht welchen Bereich der App?', page: 'app', perm: ['app', 'einstellungen'], sec: APS('bereiche'), card: 'Bereiche der App', words: 'App Bereiche Rechte für wen vorwählen', in: 'Bereiche' },
    { label: 'Von unterwegs nutzbare Bereiche', page: 'app', perm: 'einstellungen', sec: APS('bereiche'), card: 'Bereiche der App', words: 'App unterwegs Internet', in: 'Bereiche' },
    { label: 'Reihenfolge und Start der App-Bereiche', page: 'app', perm: ['app', 'einstellungen'], sec: APS('bereiche'), card: 'Bereiche der App', words: 'App Reihenfolge Leiste Start Reiter', in: 'Bereiche' },
    { label: 'Sonderdesigns der App (Hintergrundbild, Gruß)', page: 'app', perm: ['app', 'einstellungen'], sec: APS('einstellungen'), card: 'Sonderdesigns', words: 'App Advent Weihnachten Jubiläum Hintergrund Bild Gruß Festtag Design', in: 'Einstellungen' },
    { label: 'Thekenkonto in „Für mich“ zeigen', page: 'app', perm: ['app', 'einstellungen'], sec: APS('bereiche'), card: 'Bereiche der App', field: 'bgKonto', words: 'App Für mich Startseite Thekenkonto Verkaufskonto Kontostand offen', in: 'Bereiche' },
    { label: 'Push-Benachrichtigungen freigeben', page: 'app', perm: ['app', 'einstellungen'], sec: APS('push'), card: 'Benachrichtigungen', words: 'Push Benachrichtigung Nachricht', in: 'Benachrichtigungen' },
    { label: 'Adresse und Name der Mitglieder-App', page: 'app', perm: ['app', 'einstellungen'], sec: APS('einstellungen'), card: 'Adresse & Aussehen', field: 'apUrl', words: 'Adresse WLAN Homescreen Name Aussehen', in: 'Einstellungen' },
    { label: 'Von unterwegs erreichbar (öffentliche Adresse)', page: 'app', perm: 'einstellungen', sec: APS('einstellungen'), card: 'Adresse & Aussehen', field: 'apExtUrl', words: 'Tunnel Cloudflare Internet unterwegs öffentlich', in: 'Einstellungen' },
    { label: 'Sicherheit der App (QR-Code, Warnungen)', page: 'app', perm: 'einstellungen', sec: APS('einstellungen'), card: 'Sicherheit', words: 'QR-Code Sicherheit gesperrt', in: 'Einstellungen' },
    { label: 'Bestätigung per SMS', page: 'app', perm: 'einstellungen', sec: APS('einstellungen'), card: 'Bestätigung per SMS', words: 'SMS Stick Handy', in: 'Einstellungen' },
    { label: 'Neue Nachricht schreiben', page: 'email', tab: ['email', 'neu'], words: 'Rundmail Mail E-Mail Push App Nachricht schreiben Rundschreiben', kind: 'aktion', in: 'Neue Nachricht' },
    { label: 'Verteiler', page: 'email', tab: ['email', 'verteiler'], words: 'Verteiler Gruppe Mail', kind: 'reiter', in: 'Verteiler' },
    { label: 'Vorlagen für Nachrichten', page: 'email', tab: ['email', 'vorlagen'], words: 'Vorlage Mail E-Mail Nachricht', kind: 'reiter', in: 'Vorlagen' },
    { label: 'Benutzer anlegen', page: 'benutzer', tab: ['benutzer', 'benutzer'], btn: '+ Neuer Benutzer', words: 'Benutzer Zugang Konto', kind: 'aktion' },
    { label: 'Rollen und Rechte', page: 'benutzer', tab: ['benutzer', 'rollen'], words: 'Rolle Rechte Berechtigung', kind: 'reiter', in: 'Rollen' },
    { label: 'Änderungsprotokoll', page: 'protokoll', words: 'Protokoll Verlauf geändert wer', kind: 'reiter' },
    { label: 'Artikel anlegen', page: 'artikel', btn: '+ Neuer Artikel', words: 'Getränk Artikel Preis', kind: 'aktion' },
    { label: 'Preis eines Artikels ändern', page: 'artikel', words: 'Preis Preise ändern Getränk Artikel erhöhen', kind: 'aktion' },
    { label: 'Artikel aus Excel importieren', page: 'artikel', btn: 'Import', words: 'Import Artikel Preise Excel', kind: 'aktion' },
    { label: 'Artikel als Excel herunterladen', page: 'artikel', btn: 'Excel', words: 'Export Artikel Preise', kind: 'aktion' },
    { label: 'Reihenfolge der Kategorien', page: 'vkeinst', card: 'Reihenfolge der Kategorien', words: 'Kategorie Sortierung Artikel Tablet', perm: 'artikel', in: 'Grundregeln' },
    { label: 'Gemerkte Zuordnungen von Lieferanten-Artikeln', page: 'vkeinst', card: 'Gemerkte Zuordnungen', words: 'Lieferant Artikel Lieferung Beleg vergessen', perm: 'lieferungen', in: 'Grundregeln' },
    { label: 'Kassenpflicht und „Nur anschreiben“ (ohne Bar- und Kartenwege)', page: 'vkeinst', card: 'Kassenpflicht und „Nur anschreiben“', field: 'nurAn', words: 'Kasse TSE Kassenpflicht Bar Karte anschreiben Verkauf Tablet', perm: 'einstellungen', in: 'Tablet' },
    { label: 'Startseite am Tablet („Gerade oft hier“)', page: 'vkeinst', card: 'Gerade oft hier', field: 'topN', words: 'Verkauf Startseite Namen Tablet häufig', perm: 'einstellungen', in: 'Tablet' },
    { label: 'Einstellungen des Verkaufs exportieren oder importieren', page: 'vkeinst', card: 'Einstellungen übertragen', words: 'Export Import Einstellungen übertragen Verkauf', perm: 'einstellungen', kind: 'aktion', in: 'Einstellungen übertragen' },
    { label: 'Abgleich Lieferungen und Buchungen', page: 'bestand', card: 'Abgleich', words: 'Schwund geliefert gebucht offen Inventur Differenz', in: 'Lager' },
    { label: 'Gäste-Deckel bezahlen, übernehmen oder abschreiben', page: 'veranstaltungen', card: 'Offen', words: 'Deckel Gast bezahlen übernehmen abschreiben bar Karte', kind: 'aktion' },
    { label: 'Inventur', page: 'bestand', card: 'Aktueller Bestand', words: 'Inventur Zählung Bestand', kind: 'aktion' },
    { label: 'Bruch oder Korrektur buchen', page: 'bestand', card: 'Bruch oder Korrektur', words: 'Bruch Schwund Korrektur Bestand', kind: 'aktion' },
    { label: 'Lieferung erfassen (Beleg hochladen)', page: 'lieferungen', btn: 'Dateien wählen', words: 'Lieferung Rechnung Lieferschein Beleg', kind: 'aktion' },
    { label: 'Bestellung senden', page: 'bestellung', btn: 'Bestellung jetzt senden', words: 'Bestellung Lieferant bestellen', kind: 'aktion' },
    { label: 'Verkaufsbuchung stornieren', page: 'buchungen', words: 'Storno stornieren falsch gebucht zurücknehmen Buchung', kind: 'aktion' },
    { label: 'Buchung nachtragen', page: 'buchungen', card: 'Nachtragen', words: 'Nachtragen Strich vergessen Buchung', kind: 'aktion' },
    { label: 'Verkauf per Lastschrift einziehen', page: 'abrechnung', btn: 'Per Lastschrift einziehen', words: 'Lastschrift SEPA Einzug Verkauf', kind: 'aktion' },
    { label: 'Betrag auf Konto buchen', page: 'abrechnung', btn: '+ Betrag auf Konto', words: 'Betrag Konto Essen buchen', kind: 'aktion' },
    { label: 'Abrechnung als Excel', page: 'abrechnung', btn: 'Excel', words: 'Export Excel Abrechnung Kassenprüfer', kind: 'aktion' },
    { label: 'Konto anlegen (Verkauf)', page: 'konten', btn: '+ Neues Konto', words: 'Konto PIN Mitglied anlegen', kind: 'aktion' },
    { label: 'Konten aus Excel importieren', page: 'konten', btn: 'Import', words: 'Import Konten Liste', kind: 'aktion' },
    { label: 'Veranstaltung anlegen', page: 'veranstaltungen', card: 'Neue Veranstaltung', words: 'Veranstaltung Fest Feier Deckel', kind: 'aktion' },
  ]);

  /* =================== Übersicht =================== */
  /** Modul-Daten (Warnungen + Kennzahlen) aller aktiven Erweiterungen */
  async function moduleOverview() {
    const list = await api('overview/modules').catch(() => []);
    const pageOf = m => (PAGES.some(p => p[0] === m.page) ? m.page : PAGES.some(p => p[0] === m.id) ? m.id : null);
    return list.map(m => ({ ...m, pageKey: pageOf(m) }));
  }
  /* Hauptkarte „Zu erledigen“: Hinweise als ruhige Liste mit farbigem Strich, rote zuerst, höchstens 6 sichtbar, der Rest hinter „Alle zeigen“.
     Je Hinweis ein kurzer Satz; Einzelheiten (detail) stehen im Tooltip und auf der Seite, zu der der Link führt */
  const TODO_N = 6;
  /* Reihenfolge nach Dringlichkeit: Störungen (rot, nicht Sicherheit) → fehlende Datensicherung → übrige rote → Sicherheit und Datenschutz → Hinweise.
     Hinweise desselben Bereichs stehen zusammen unter einer Überschrift (planung/ui-review.md Punkt 2) */
  const todoRank = a => a.who === 'Datensicherung' ? 1 : a.who === 'Sicherheit' || a.who === 'Datenschutz' ? 3 : a.level === 'r' ? (a.who === 'Datenqualität' ? 2 : 0) : 4;
  const hintHtml = (a, i, follow) => `<div class="hint ${a.level === 'r' ? 'r' : 'a'}${i >= TODO_N ? ' extra' : ''}${follow ? ' follow' : ''}"><i class="bar" aria-hidden="true"></i><div class="ht">${a.who ? `<b${follow ? ' class="sr-only"' : ''}>${esc(a.who)}</b>` : ''}<span title="${esc(a.detail ? `${T(a.text)} ${T(a.detail)}` : T(a.text))}">${esc(a.text)}</span></div>${a.go ? `<a href="#${a.go}" data-go="${a.go}"${a.sec ? ` data-secstore="${a.sec[0]}" data-sec="${a.sec[1]}"` : ''}>${esc(a.link || 'Ansehen')}</a>` : ''}</div>`;
  const todoHtml = alerts => {
    const sorted = alerts.map((a, i) => ({ a, i })).sort((x, y) => todoRank(x.a) - todoRank(y.a) || (x.a.level === 'r' ? 0 : 1) - (y.a.level === 'r' ? 0 : 1) || x.i - y.i).map(x => x.a);
    const list = []; sorted.forEach(a => { const at = list.map(x => x.who).lastIndexOf(a.who); if (a.who && at >= 0 && at < list.length - 1) list.splice(at + 1, 0, a); else list.push(a); });   // gleiche Bereiche nebeneinander
    const n = list.length;
    return `<section class="todo hero"><div class="th">${icon('glocke')}<h3>Zu erledigen</h3>${n > TODO_N ? `<span class="lab num">${T('{0} von {1} Aufgaben', [TODO_N, n])}</span>` : ''}</div>
      ${n ? list.map((a, i) => hintHtml(a, i, i > 0 && a.who && list[i - 1].who === a.who)).join('') : '<p class="none">Gerade ist nichts zu tun.</p>'}
      ${n > TODO_N ? `<button type="button" class="hint more" data-showall><i class="bar" aria-hidden="true"></i><span class="ht">${T('{0} weitere Aufgaben', [n - TODO_N])}</span><b>Alle zeigen</b></button>` : ''}</section>`;
  };
  /** Ein Modul im Raster der Übersicht – Symbol, Name, Zustand, die wichtigste Zahl */
  const STATE = { r: 'Störung', a: 'Hinweis', g: 'Läuft' };
  /** „Wort: Zahl“ bricht nie so um, dass die Zahl allein steht: Zahlen hängen immer am Wort davor */
  const kpiNote = k => k.note || `${k.l}: ${String(k.v).replace(/ (?=\d)/g, '\u00a0')}`;   // k.note: fertiger Satz des Moduls („1 Rechnung offen“)
  /** Grund statt „Hinweis“: der wichtigste Hinweis des Moduls (rote zuerst) im Klartext, bei mehreren „(+2 weitere)“ (planung/ui-review.md Punkt 1) */
  const reasonNote = al => { const a = al.find(x => x.level === 'r') || al[0]; return { text: a.text, more: al.length - 1 }; };   // Text bleibt deutsch – die Oberfläche übersetzt ihn wie die Zeilen in „Zu erledigen“
  function modCell({ ic, name, state, note, val, go: g }) {   // Leerzeichen zwischen Name, Grund und Zahl: der zugängliche Name klebt sonst („Bestätigung.87“); im Raster ohne Wirkung
    const v = val == null ? '' : String(val).replace(/ /g, '\u00a0');   // Kennzahl bricht nie um: „129 von 155 h“ bleibt eine Zeile, die Einheit nie allein (Fund 09.11.2026)
    const um = /^(\d[\d.,]*)\u00a0([A-Za-zÄÖÜäöüß][^\d]*)$/.exec(v);   // „4 Plätze“ → Zahl groß, Einheit klein; „129 von 155 h“ bleibt ganz
    const vh = um ? `${esc(um[1])}<span class="vu">${esc(um[2])}</span>` : esc(v);
    const inner = `<span class="mi">${icon(ic)}</span><span class="mt"><b title="${esc(name)}">${esc(name)}</b> <small><i class="stdot ${state}" aria-hidden="true"></i>${note && note.text ? `${esc(note.text)}${note.more ? `<span class="mehr">${esc(T('(+{0} weitere)', [note.more]))}</span>` : ''}` : esc(note || STATE[state])}</small></span> <span class="v num${!um && v.length > 7 ? ' lang' : ''}">${vh}</span>`;
    return g ? `<a class="mo" href="#${g}" data-go="${g}">${inner}</a>` : `<div class="mo">${inner}</div>`;
  }
  RENDER.uebersicht = async () => {
    const drinksOn = (cache.modules || []).includes('getraenke') && DRINKS().length;
    // alle Abfragen gleich anstoßen (vorher fünf Runden nacheinander – am Handy je ein Netz-Umlauf); Fehler der Hinweise sind nur „kein Hinweis“
    const pZwei = can('einstellungen') ? Promise.all([api('backups/status').catch(() => null), window.GK.setupCard().catch(() => ''), api('datenqualitaet').catch(() => null)]) : Promise.resolve([null, '', null]);
    const pVault = can('einstellungen') || can('mitglieder') ? api('vault').catch(() => null) : null;
    const pSicher = can('sicherheit') ? api('security/alerts?counts=1').catch(() => null) : null;
    const pNeu = (cache.appModules || []).length ? api('app/new-areas').catch(() => []) : [];
    const [stock, bal, ev, del, mem, mods] = await Promise.all([
      drinksOn ? api('stock') : null, drinksOn && (can('abrechnung') || can('export')) ? api('balances') : null, drinksOn && can('veranstaltungen') ? api('events') : null,
      drinksOn && can('lieferungen') ? api('deliveries') : null, can('konten') ? api('members') : null, moduleOverview()]);
    const [bkSt, setupCard, dq] = await pZwei;
    if (page !== 'uebersicht') return;   // inzwischen woandershin gewechselt – nichts überschreiben
    const alerts = [];
    const vs = await pVault;
    if (page !== 'uebersicht') return;
    if (vs && vs.on && vs.locked) alerts.push({ level: 'r', who: 'Tresor', text: 'Tresor gesperrt – Sicherung und E-Mails warten, bitte anmelden.',   // Zugangsdaten (Postfach, Sicherung, Hydrawise) liegen im Tresor – planung/geheimnisse.md
      detail: [T('Seit dem Neustart verschlossen – dein Konto hat noch keinen Schlüssel. Ein Admin mit Schlüssel meldet sich an, oder du öffnest mit dem Wiederherstellungscode.'),
        vs.waitingMails ? T(vs.waitingMails === 1 ? '1 E-Mail wartet.' : '{0} E-Mails warten.', [vs.waitingMails]) : '',
        (vs.wartet || []).length ? T('Verschlossen: {0}.', [vs.wartet.map(x => T(x)).join(', ')]) : ''].filter(Boolean).join(' '), go: 'sicherung', link: 'Öffnen' });
    else if (vs && !vs.on && vs.may && (cache.modules || []).some(m => m === 'mitglieder' || m === 'buchhaltung')) alerts.push({ level: 'a', who: 'Datenschutz', text: 'Mitgliederdaten liegen unverschlüsselt.', detail: 'Die persönlichen Daten der Mitglieder liegen unverschlüsselt auf dem Home Assistant. Empfohlen: Verschlüsselung einschalten.', go: 'sicherung', link: 'Einschalten' });
    const sw = await pSicher;
    const swN = sw ? sw.counts.r + sw.counts.a : 0;
    if (sw && sw.uhr) alerts.push({ level: 'r', who: 'Uhrzeit', text: 'Uhrzeit falsch – Geldläufe und Automatik gesperrt.', detail: T('Die Uhr zeigt {0}, der neueste Eintrag ist von {1}. Stimmt die Uhrzeit doch, die Warnung unter Sicherheit als erledigt markieren.', [sw.uhr.jetzt, sw.uhr.neuester]), go: 'einstellungen', sec: ['cw_setsec', 'sicherheit'], link: 'Ansehen' });   // src/uhr.js
    if (swN) alerts.push({ level: sw.counts.r ? 'r' : 'a', who: 'Sicherheit', text: swN === 1 ? '1 neue Warnung – bitte ansehen.' : `${swN} neue Warnungen – bitte ansehen.`, go: 'einstellungen', sec: ['cw_setsec', 'sicherheit'], link: 'Ansehen' });
    // neu eingeschalteter Bereich der App, den noch niemand hat: „für wen freigeben?“ (öffnet das Sammel-Fenster mit diesem Bereich)
    const na = await pNeu;
    if (page !== 'uebersicht') return;
    na.forEach(x => alerts.push({ level: 'a', who: 'Mitglieder-App', text: T('Neuer Bereich „{0}“: für wen freigeben?', [T(x.label)]), go: 'app', sec: ['cw_apbulk', x.id], link: 'Freigeben …' }));
    if (bkSt && bkSt.warn && !(bkSt.wartet && vs && vs.locked)) alerts.push({ level: bkSt.hasKey ? 'r' : 'a', who: 'Datensicherung', text: bkSt.warn, go: 'sicherung', link: 'Öffnen' });
    // Datenqualität: nur Fehler (Hinweise wie fehlende Mandate melden die Module hier schon selbst)
    const dqR = dq ? dq.list.filter(c => c.count > 0 && c.level === 'r') : [];
    if (dqR.length) alerts.push({ level: 'r', who: 'Datenqualität', text: `${dqR.reduce((n, c) => n + c.count, 0)} Fehler in den Daten – bitte ansehen.`, detail: dqR.map(c => T(c.title)).join(' · '), go: 'einstellungen', sec: ['cw_setsec', 'daten'], link: 'Ansehen' });
    let drinksCard = '';
    if (drinksOn) {
      const low = stock.filter(x => x.active && x.track_stock && x.min_stock > 0 && x.stock <= x.min_stock);
      const neg = stock.filter(x => x.track_stock && x.stock < 0);
      const active = ev && ev.find(e => e.active);
      if (low.length) alerts.push({ level: 'a', who: 'Lager', text: `${low.length} Artikel fast leer: ${low.slice(0, 3).map(l => l.name).join(', ')}${low.length > 3 ? ' …' : ''}`, go: can('bestellung') ? 'bestellung' : null, link: 'Bestellen' });
      if (neg.length && can('lieferungen')) alerts.push({ level: 'r', who: 'Lager', text: `${neg.length} Artikel unter null – fehlt eine Lieferung?`, detail: neg.map(n => n.name).join(', '), go: 'lieferungen', link: 'Beleg hochladen' });
      if (active) alerts.push({ level: 'a', who: 'Veranstaltung läuft', text: `${active.name} – bar ${euro(active.expected_cents)}, angeschrieben ${euro(active.open_cents)}`, go: 'veranstaltungen', link: 'Verwalten' });
      (ev || []).filter(e => e.open_member_cents > 0 && !e.active).forEach(e => alerts.push({ level: 'a', who: e.name, text: `${euro(e.open_member_cents)} angeschrieben, noch nicht auf die Getränkeliste übertragen.`, go: 'veranstaltungen', link: 'Übertragen' }));
      const first = DRINKS()[0][0];
      drinksCard = modCell({ ic: 'verkauf', name: 'Verkauf', state: neg.length ? 'r' : low.length ? 'a' : 'g', note: neg.length ? `${neg.length} negativ` : low.length ? `${low.length} knapp` : 'Alles gut',   // nie „Alles gut“ neben der Warnung „negativer Bestand“
        val: bal ? euro(bal.total_cents) : String(stock.filter(x => x.active && x.track_stock).length), go: low.length && can('bestellung') ? 'bestellung' : first });
    }
    if (clubNetsMissing) alerts.push({ level: 'a', who: 'Sicherheit', text: 'Kein Vereinsnetz eingetragen.', detail: 'Jedes private Netz (auch Gast-WLAN oder VPN) kommt an Verwaltung und Tablet. Empfohlen: unter Mitglieder-App → Verbindung → „Vereinsnetz“ euer Netz eintragen.', go: 'app', sec: ['cw_appsec', 'verbindung'], link: 'Vereinsnetz eintragen' });
    if (tabletPwMissing && can('einstellungen')) sset('cw_setsec', 'tablet');   // „Festlegen“ öffnet gleich den richtigen Bereich
    if (tabletPwMissing) alerts.push({ level: 'r', who: 'Sicherheit', text: can('einstellungen') ? 'Für das Tablet ist noch kein Passwort vergeben – das Tablet bleibt gesperrt, bis eins festgelegt ist.' : 'Für das Tablet ist noch kein Passwort vergeben – bitte einen Admin mit Recht „Einstellungen“ bitten, eins festzulegen.', ...(can('einstellungen') ? { go: 'einstellungen', link: 'Festlegen' } : {}) });
    const pending = mem ? mem.rows.filter(m => m.pending) : [];
    if (pending.length) alerts.push({ level: 'a', who: 'Mitglieder', text: `${pending.length} neue Einträge vom Tablet zu bestätigen.`, go: 'konten', link: 'Prüfen' });
    // Ohne HTTPS gehen PIN und Geräteschlüssel der Mitglieder-App unverschlüsselt durchs WLAN – bei Türen ein echtes Risiko
    const httpsAreas = ['App', ...(cache.modules || []).includes('zugang') ? ['Türen'] : [], ...(cache.modules || []).includes('beregnung') ? ['Beregnung'] : []];
    // Ohne Türen/Beregnung trotzdem sichtbar: Passwörter der Verwaltung und PINs gehen sonst ebenfalls lesbar durchs WLAN
    if (SCHEME !== 'https' && can('einstellungen'))
      alerts.push(httpsAreas.length > 1 ? { level: 'r', who: 'Sicherheit', text: `HTTPS ist aus – ${httpsAreas.slice(0, -1).join(', ')} und ${httpsAreas[httpsAreas.length - 1]} laufen im WLAN unverschlüsselt.`, detail: 'Bitte HTTPS einschalten (Add-on-Option „HTTPS für alle Geräte“, Anleitung in der Installationsanleitung, Abschnitt 9c).', go: 'einstellungen', sec: ['cw_setsec', 'erreichbar'], link: 'Einrichten' }
        : { level: 'a', who: 'Sicherheit', text: 'HTTPS ist aus – Passwörter und PINs gehen im WLAN unverschlüsselt durchs Netz.', detail: 'Bitte HTTPS einschalten (Add-on-Option „HTTPS für alle Geräte“, Anleitung in der Installationsanleitung, Abschnitt 9c).', go: 'einstellungen', sec: ['cw_setsec', 'erreichbar'], link: 'Einrichten' });
    mods.forEach(m => m.alerts.forEach(a => alerts.push({ level: a.level, who: m.name, text: a.text, detail: a.detail, go: m.pageKey, link: a.link, sec: Array.isArray(a.sec) && a.sec.length === 2 ? a.sec.map(String) : undefined })));   // sec: Unterbereich, in dem der Hinweis erledigt wird
    const modCards = mods.map(m => {
      const bad = m.alerts.some(a => a.level === 'r'), warn = m.alerts.length;
      const gk = (PAGES.find(x => x[0] === m.pageKey) || [])[3];
      return modCell({ ic: PAGE_ICON[m.pageKey] || (MODG[gk] && MODG[gk].icon !== 'modul' ? MODG[gk].icon : null) || PAGE_ICON[m.id] || 'modul', name: m.name, state: bad ? 'r' : warn ? 'a' : 'g',
        note: warn ? reasonNote(m.alerts) : m.kpis[1] ? kpiNote(m.kpis[1]) : m.kpis[0] ? T(m.kpis[0].l) : null, val: m.kpis[0] ? m.kpis[0].v : '', go: m.pageKey });   // Grund, wenn etwas ist – sonst die zweite Zahl, sonst sagt die Beschriftung, was die Zahl zählt
    });
    const memberCard = mem && !mods.some(m => m.id === 'mitglieder') ? modCell({ ic: 'konten', name: 'Mitglieder', state: pending.length ? 'a' : 'g', note: pending.length ? `${pending.length} neu` : 'Aktive Mitglieder',
      val: String(mem.rows.filter(m => m.kind === 'mitglied' && m.active).length), go: 'konten' }) : '';
    const low = drinksOn ? stock.filter(x => x.active && x.track_stock && x.min_stock > 0 && x.stock <= x.min_stock) : [];
    const cells = [drinksCard, ...modCards, memberCard].filter(Boolean);
    const bot = [];
    if (low.length) bot.push(`<div class="card"><h3>Bestand knapp</h3><table class="tbl"><tr><th>Artikel</th><th class="r">Bestand</th><th class="r">Mindest</th></tr>
          ${low.map(l => `<tr><td>${esc(l.name)}</td><td class="r">${num(l.stock)}</td><td class="r">${num(l.min_stock)}</td></tr>`).join('')}</table></div>`);
    if (del && del.length) bot.push(`<div class="card"><h3>Letzte Lieferungen</h3><table class="tbl kompakt"><tr><th>Datum</th><th>Lieferant</th><th class="r">Einzelartikel</th></tr>
          ${del.slice(0, 6).map(x => `<tr><td>${deDate(x.date)}</td><td>${esc(x.supplier)}</td><td class="r">${num(x.total)}</td></tr>`).join('')}</table></div>`);
    if (cells.length % 2) cells.push('<div class="mo fill" aria-hidden="true"></div>');   // gleich großes Raster ohne Loch
    const d = new Date();
    $('main').innerHTML = `<div class="greet"><div><div class="date">${d.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })}</div>
        <h2 class="page">Übersicht</h2></div>
        <div class="row">${window.top === window && tabletOnUI ? `<a class="btn" href="./" target="_blank">${icon('tablet', 16)}Tablet-Seite</a>` : ''}</div></div>
      <div class="court greetline"></div>
      ${setupCard}
      <div class="ovtwo">${todoHtml(alerts)}${cells.length ? `<div class="mods2">${cells.join('')}</div>` : ''}</div>
      ${bot.length ? `<div class="${bot.length === 2 ? 'two ' : ''}ovbot">${bot.join('')}</div>` : ''}`;   // „Bestand knapp“ und „Letzte Lieferungen“ nur, wenn es etwas zu zeigen gibt
    $('main').querySelectorAll('[data-go]').forEach(a => { a.onclick = e => { e.preventDefault(); if (a.dataset.secstore) sset(a.dataset.secstore, a.dataset.sec); go(a.dataset.go); }; });   // Hinweis führt direkt in den passenden Unterbereich
    const sa = $('main').querySelector('[data-showall]'); if (sa) sa.onclick = () => { sa.closest('.todo').classList.add('all'); sa.remove(); };
    if (setupCard) window.GK.bindSetupCard($('main'));
  };

  /* =================== Lieferungen =================== */
  RENDER.lieferungen = async () => {
    await loadArticles();
    const list = await api('deliveries');
    cache.suppliers = [...new Set(list.map(d => d.supplier).filter(Boolean)), 'Lidl'].slice(0, 20);   // Vorschläge aus bisherigen Lieferungen
    $('main').innerHTML = `<h2 class="page">Lieferungen & Belege</h2>
      <p class="lead">Rechnung als PDF hierher ziehen oder fotografieren – Positionen werden automatisch erkannt und dem Bestand gutgeschrieben.</p>
      <div class="drop card" id="drop">
        <div class="big">Rechnungen hier ablegen</div>
        <div class="muted">PDF vom Lieferanten, Lidl-Kassenbon (Screenshot aus Lidl Plus oder Foto) oder sonstiger Beleg · mehrere Dateien auf einmal möglich</div>
        <div class="row">
          <label class="btn primary">Dateien wählen<input type="file" id="fileIn" accept="application/pdf,image/*" multiple hidden></label>
          <label class="btn">Foto aufnehmen<input type="file" id="camIn" accept="image/*" capture="environment" hidden></label>
          <button class="btn ghost" id="manual">Ohne Beleg erfassen</button>
        </div>
      </div>
      <div class="card"><h3>Erfasste Lieferungen</h3>
        ${list.length ? `<table class="tbl kompakt"><tr><th>Lieferdatum</th><th>Lieferant</th><th>Beleg</th><th class="r">Betrag</th><th class="r">Einzelartikel</th><th></th></tr>
        ${list.map(d => `<tr><td>${deDate(d.date)}</td><td>${esc(d.supplier)}</td>
          <td class="k-weg">${esc(DOCKIND[d.doc_kind] || '')} ${esc(d.doc_no || '')} ${d.file ? `<a href="api/admin/beleg/${encodeURIComponent(d.file)}" target="_blank">ansehen</a>` : ''}</td>
          <td class="r">${d.total_cents == null ? '' : euro(d.total_cents)}</td><td class="r k-weg">${num(d.total)}</td>
          <td class="r"><button class="btn small" data-show="${d.id}">Positionen</button> <button class="btn small danger abgesetzt" data-del="${d.id}">Löschen</button></td></tr>`).join('')}</table>`
          : '<p class="empty">Noch keine Lieferungen.</p>'}</div>`;

    const drop = $('drop');
    ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
    drop.addEventListener('drop', e => handleFiles([...e.dataTransfer.files]));
    $('fileIn').onchange = e => handleFiles([...e.target.files]);
    $('camIn').onchange = e => handleFiles([...e.target.files]);
    $('manual').onclick = () => reviewDelivery({ fileId: null, supplier: '', lines: [], docKind: 'lieferung' }, []);

    $('main').querySelectorAll('[data-show]').forEach(b => b.onclick = () => {
      const d = list.find(x => x.id === Number(b.dataset.show));
      dialog(`<h2>${esc(d.supplier)} · ${deDate(d.date)}</h2>
        <table class="tbl kompakt"><tr><th>Artikel</th><th>Lieferanten-Text</th><th class="r">Gebinde</th><th class="r">Einzelartikel lose</th><th class="r">Einzelartikel gesamt</th></tr>
        ${d.items.map(i => `<tr><td>${esc(i.name)}</td><td class="muted">${esc(i.supplier_text || '')}</td><td class="r">${num(i.crates)}</td><td class="r">${num(i.bottles)}</td><td class="r">${num(i.total)}</td></tr>`).join('')}
        <tr class="sum"><td colspan="4">Summe</td><td class="r">${num(d.total)}</td></tr></table>
        <div class="btns"><button class="btn primary" id="x">Schließen</button></div>`);
      $('x').onclick = closeDialog;
    });
    $('main').querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
      if (!await ask('Diese Lieferung samt Beleg löschen?\n\nDer Bestand wird entsprechend reduziert.')) return;
      await api('deliveries/' + b.dataset.del, 'DELETE').catch(fail);
      toast('Lieferung gelöscht.'); RENDER.lieferungen();
    });
  };

  async function handleFiles(files) {
    const queue = files.filter(Boolean);
    for (let i = 0; i < queue.length; i++) {
      const f = queue[i];
      toast(`Lese ${f.name} …`);
      let parsed;
      try {
        const r = await fetch('api/admin/upload', {
          method: 'POST', body: f,
          headers: { 'Content-Type': f.type || 'application/octet-stream', 'X-Filename': encodeURIComponent(f.name), 'X-Clubwerk': '1' },
        });
        parsed = await r.json();
        if (r.status === 401) { showLogin(); return; }
        if (!r.ok) throw new Error(parsed.error || 'Upload fehlgeschlagen');
      } catch (e) { fail(e); continue; }
      const done = await reviewDelivery(parsed, queue.slice(i + 1).map(x => x.name));
      if (done === 'abort') break;
    }
    RENDER.lieferungen();
  }

  /** Prüfdialog für einen hochgeladenen Beleg (oder leere Erfassung). Gibt 'saved' | 'skip' | 'abort' zurück. */
  function reviewDelivery(p, rest) {
    return new Promise(resolve => {
      const lines = p.lines.map(l => ({ ...l, choice: l.ignore ? 'ignore' : (l.articleId || '') }));
      if (!lines.length) lines.push({ manual: true, choice: '', crates: '', bottles: '' });
      const isPdf = p.fileId && /\.pdf$/i.test(p.fileId);
      const src = p.fileId ? 'api/admin/beleg/' + encodeURIComponent(p.fileId) : '';
      const date = p.deliveryDate || p.date || today();
      const auto = p.lines.length > 0;
      const chk = p.check ? (p.check.ok
        ? ` Summe ${euro(p.check.sum_cents)} stimmt mit dem Bon überein ✓`
        : p.allChecked
          ? `</div><div class="banner a">Alle Getränke-Positionen sind nachgerechnet ✓. Die Summe weicht um ${euro(Math.abs(p.total_cents - p.check.sum_cents))} vom Beleg ab – das liegt an unlesbaren Pfand-/Leergut-Zeilen und ist für den Bestand egal.`
          : `</div><div class="banner a">Summe der Positionen (${euro(p.check.sum_cents)}) weicht vom Beleg (${euro(p.total_cents)}) ab – bitte die markierten Mengen mit dem Bild vergleichen.`) : '';
      const info = !p.fileId ? '' : auto
        ? `<div class="banner g">${p.lines.filter(l => !l.deposit).length} Positionen ${p.ocr ? 'per Bilderkennung ' : ''}erkannt${p.lines.some(l => l.deposit) ? ` (dazu ${p.lines.filter(l => l.deposit).length} Pfand-/Leergut-Zeilen, automatisch ignoriert)` : ''}.${chk} Bitte kurz prüfen – Zuordnungen werden für das nächste Mal gemerkt.</div>`
        : `<div class="banner a">Auf diesem Beleg ist kein lesbarer Text (Foto/Scan). Bitte die Gebinde unten von Hand eintragen – der Beleg wird mitgespeichert.</div>`;
      const dup = p.duplicateOf ? `<div class="banner r">Achtung: Beleg ${esc(p.docNo)} ist bereits gespeichert (Lieferung vom ${deDate(p.duplicateOf.date)}). Bitte nicht doppelt erfassen.</div>` : '';

      dialog(`<h2>${p.fileId ? 'Beleg prüfen' : 'Lieferung erfassen'}${p.originalName ? ' · ' + esc(p.originalName) : ''}</h2>
        ${dup}${info}
        <div class="${p.fileId ? 'split' : ''}">
          ${p.fileId ? `<div class="preview">${isPdf ? `<iframe src="${src}#view=FitH"></iframe>` : `<img src="${src}" alt="Beleg">`}</div>` : ''}
          <div>
            <div class="frm mb12">   <!-- Formularraster: Kanten fluchten von Zeile zu Zeile (02.11.2026) -->
              <label class="f wall">Lieferant<input id="dSup" list="supList" value="${esc(p.supplier || '')}" placeholder="z. B. Getränkehandel Muster"></label>
              <label class="f w1">Lieferdatum<input type="date" id="dDate" value="${date}"></label>
              <label class="f w1">Belegart<select id="dKind">${Object.entries(DOCKIND).map(([k, l]) => `<option value="${k}" ${k === (p.docKind || 'lieferung') ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
              <label class="f w1">Beleg-Nr.<input id="dNo" value="${esc(p.docNo || '')}"></label>
              <label class="f w1">Betrag €<input id="dSum" value="${p.total_cents == null ? '' : centsToInput(p.total_cents)}"></label>
            </div>
            <datalist id="supList">${(cache.suppliers || []).map(x => `<option>${esc(x)}</option>`).join('')}</datalist>
            <div class="scroll" style="max-height:52vh"><table class="tbl" id="lines"></table></div>
            <div class="row" style="margin-top:10px;justify-content:space-between">
              <button class="btn small" id="addLine">+ Zeile</button>
              <div class="muted" id="sumInfo"></div>
            </div>
          </div>
        </div>
        <div class="btns">
          ${rest.length ? `<span class="muted" style="margin-right:auto;align-self:center">Danach noch ${rest.length} ${rest.length === 1 ? 'Datei' : 'Dateien'}</span>` : ''}
          <button class="btn ghost" id="cancel">${p.fileId ? 'Verwerfen' : 'Abbrechen'}</button>
          ${rest.length ? '<button class="btn" id="abort">Alle abbrechen</button>' : ''}
          <button class="btn primary" id="save">Lieferung speichern</button>
        </div>`, true);
      $('dialog').dataset.sticky = '1';

      const art = id => cache.articles.find(a => a.id === Number(id));
      function bottlesOf(l) {
        if (l.manual) { const a = art(l.choice); return (Number(l.crates) || 0) * (a ? a.crate_size : 0) + (Number(l.bottles) || 0); }
        return l.single ? Number(l.qty) || 0 : (Number(l.qty) || 0) * (Number(l.packSize) || 1);
      }
      function draw() {
        $('lines').innerHTML = `<tr><th>Auf dem Beleg</th><th class="r">Menge</th><th>Artikel in der App</th><th class="r">je Gebinde</th><th class="r">Einzelartikel</th><th></th></tr>` +
          lines.map((l, i) => l.manual
            ? `<tr><td class="muted">von Hand</td>
                <td class="r"><input class="n" data-i="${i}" data-k="crates" value="${esc(l.crates)}" placeholder="Gebinde" inputmode="numeric"><br>
                  <input class="n" data-i="${i}" data-k="bottles" value="${esc(l.bottles)}" placeholder="+ einzeln" inputmode="numeric" style="margin-top:4px"></td>
                <td><select data-i="${i}" data-k="choice">${articleOptions(Number(l.choice) || l.choice, { create: true })}</select></td>
                <td class="r muted">${art(l.choice) ? art(l.choice).crate_size + 'er' : ''}</td>
                <td class="r">${num(bottlesOf(l))}</td>
                <td><button class="btn small ghost" data-rm="${i}" aria-label="Zeile entfernen">✕</button></td></tr>`
            : `<tr class="${l.choice === 'ignore' ? 'off' : ''}"><td>${esc(l.text)}<div class="muted s">${l.noArtNo ? `${num(l.qty)} × ${euro(l.unit_cents)}` : 'Art.-Nr. ' + esc(l.artNo)}${l.checked === false ? ' · <span class="pill a">bitte Menge prüfen</span>' : (l.note ? ' · ' + esc(l.note) : '')}${l.source === 'gemerkt' ? ' · <span class="pill g">gemerkt</span>' : l.source === 'offen' ? ' · <span class="pill r">bitte zuordnen</span>' : ''}</div></td>
                <td class="r">${l.deposit ? '' : l.checked === false ? `<input class="n" style="width:56px" data-i="${i}" data-k="qty" value="${esc(l.qty)}" inputmode="numeric">` : num(l.qty)} ${l.deposit ? '' : l.single ? 'einzeln' : (l.unitLabel || 'Ki.')}</td>
                <td><select data-i="${i}" data-k="choice">${articleOptions(l.choice === 'ignore' ? 'ignore' : Number(l.choice), { ignore: true, create: true })}</select></td>
                <td class="r">${l.single || l.choice === 'ignore' ? '' : `<input class="n" style="width:56px" data-i="${i}" data-k="packSize" value="${esc(l.packSize)}" inputmode="numeric">`}</td>
                <td class="r">${l.choice === 'ignore' ? '–' : num(bottlesOf(l))}</td><td></td></tr>`).join('');
        const total = lines.filter(l => l.choice && l.choice !== 'ignore').reduce((s, l) => s + bottlesOf(l), 0);
        const open = lines.filter(l => !l.choice && (l.manual ? (l.crates || l.bottles) : true)).length;
        $('sumInfo').innerHTML = `${num(total)} Einzelartikel ins Lager` + (open ? ` · <span class="neg">${open} ${open === 1 ? 'Position' : 'Positionen'} ohne Zuordnung</span>` : '');
      }
      draw();

      $('lines').addEventListener('change', async e => {
        const el = e.target.closest('[data-i]'); if (!el) return;
        const l = lines[Number(el.dataset.i)], k = el.dataset.k;
        if (k === 'choice' && el.value === 'new') {
          const created = await articleDialog(null, { name: l.text ? prettify(l.text) : '', crate_size: l.packSize || 1 }, true);
          $('dialog').dataset.sticky = '1';
          l.choice = created ? created : '';
          draw(); return;
        }
        l[k] = k === 'choice' ? (el.value === 'ignore' ? 'ignore' : (Number(el.value) || '')) : el.value;
        draw();
      });
      $('lines').addEventListener('input', e => {
        const el = e.target.closest('input[data-i]'); if (!el) return;
        lines[Number(el.dataset.i)][el.dataset.k] = el.value;
        clearTimeout(draw.t); draw.t = later(() => { const f = document.activeElement; const sel = f && f.dataset ? [f.dataset.i, f.dataset.k] : null; draw(); if (sel) { const n = $('lines').querySelector(`[data-i="${sel[0]}"][data-k="${sel[1]}"]`); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } } }, 400, $('lines'));
      });
      $('lines').addEventListener('click', e => {
        const b = e.target.closest('[data-rm]'); if (!b) return;
        lines.splice(Number(b.dataset.rm), 1); if (!lines.length) lines.push({ manual: true, choice: '', crates: '', bottles: '' }); draw();
      });
      $('addLine').onclick = () => { lines.push({ manual: true, choice: '', crates: '', bottles: '' }); draw(); };

      const finish = async how => {
        if (how !== 'saved' && p.fileId) await api('upload/' + encodeURIComponent(p.fileId), 'DELETE').catch(() => {});
        delete $('dialog').dataset.sticky;
        closeDialog(); resolve(how);
      };
      $('cancel').onclick = () => finish('skip');
      if ($('abort')) $('abort').onclick = () => finish('abort');
      $('save').onclick = async () => {
        const items = [];
        for (const l of lines) {
          if (l.manual) {
            if (!l.choice && !l.crates && !l.bottles) continue;
            items.push({ articleId: l.choice, crates: Number(l.crates) || 0, bottles: Number(l.bottles) || 0 });
            continue;
          }
          if (l.choice === 'ignore') { items.push({ ignore: true, artNo: l.artNo, text: l.text, single: l.single }); continue; }
          const a = art(l.choice);
          const pack = Number(l.packSize) || 1;
          let crates = 0, bottles = 0;
          const q = Number(l.qty) || 0;
          if (l.single) bottles = q;
          else if (a && pack === a.crate_size) crates = q;
          else bottles = q * pack;
          items.push({ articleId: l.choice || 0, crates, bottles, artNo: l.artNo, text: l.text, packSize: pack, single: l.single, cost_cents: l.line_cents });
        }
        const sum = $('dSum').value.trim();
        try {
          await api('deliveries', 'POST', {
            date: $('dDate').value, supplier: $('dSup').value, docNo: $('dNo').value || null, docKind: $('dKind').value,
            total_cents: sum ? toCents(sum) : null, fileId: p.fileId, items,
          });
          toast('Lieferung gespeichert – Bestand aktualisiert.');
          finish('saved');
        } catch (e) { fail(e); }
      };
    });
  }
  const prettify = t => t.replace(/\b(\d{1,2})\s*\/\s*(0?,\d+)/, '$2').replace(/-€/g, '').replace(/\s+/g, ' ').trim();

  /* =================== Bestellung =================== */
  RENDER.bestellung = async () => {
    const o = await api('order');
    const st = o.settings;
    const rows = o.rows;
    $('main').innerHTML = `<h2 class="page">Bestellung</h2>
      <p class="lead">Vorschlag aus Bestand, Mindestbestand und „bestellen bis“. Gebinde anpassen und die Bestellung direkt an den Lieferanten senden – oder den Text kopieren.</p>
      <div class="card"><h3>Bestelldaten</h3><div class="frm">
        <label class="f w3">Lieferant<input id="oSup" value="${esc(st.order_supplier)}"></label>
        <label class="f w1">Kunden-Nr.<input id="oCust" value="${esc(st.customer_no)}"></label>
        <label class="f">Lieferadresse<input id="oAddr" value="${esc(st.delivery_address)}"></label>
        <label class="f w1">Absender (Name)<input id="oSender" value="${esc(st.order_sender || me.name || '')}"></label>
        <label class="f w1">Telefon für Rückfragen<input id="oPhone" value="${esc(st.order_phone)}"></label></div>
        <div class="btns"><button class="btn" id="oSave">Merken</button></div></div>
      <div class="card"><h3>Was bestellen?</h3>
        <div class="scroll"><table class="tbl kompakt"><tr><th>Artikel</th><th>Art.-Nr.</th><th class="r">Bestand</th><th class="r">Mindest</th><th class="r">bestellen bis</th><th class="r">Gebinde</th></tr>
        ${rows.map(r => `<tr class="${r.low ? '' : 'off'}"><td>${esc(r.name)} ${r.low ? '<span class="pill a">knapp</span>' : ''}<div class="muted s">${esc(r.supplier_text || '')}</div></td>
          <td>${esc(r.art_no)}</td><td class="r k-lbl ${r.stock < 0 ? 'neg' : ''}">${num(r.stock)}</td><td class="r k-weg">${num(r.min_stock)}</td><td class="r k-weg">${num(r.target_stock)}</td>
          <td class="r"><input class="n" data-o="${r.id}" value="${r.suggest || ''}" inputmode="numeric" placeholder="0"></td></tr>`).join('')}</table></div>
        <p class="muted s">Mindestbestand und „bestellen bis“ stellt man unter „Artikel“ ein. Die Artikelnummern kommen automatisch aus den hochgeladenen Rechnungen.</p></div>
      <div class="card"><h3>E-Mail</h3>
        ${o.mailReady ? '' : `<div class="banner a m-0-0-12"><span>Zum direkten Senden fehlt noch das Vereinspostfach (${o.mayMailSetup ? '<a href="#einstellungen" data-gomail class="m0">Einstellungen → Postfach</a>' : 'ein Admin mit Recht „Einstellungen“ richtet es unter Einstellungen → Postfach ein'}). Bis dahin: Text kopieren oder im E-Mail-Programm öffnen.</span></div>`}
        <div class="row"><label class="f fx1-240">An (Lieferant)<input id="oMail" type="email" value="${esc(st.order_email)}" placeholder="bestellung@lieferant.de" autocomplete="off"></label>
          <label class="f fx1-240">Kopie an (optional, z. B. Vorstand)<input id="oCc" type="email" value="${esc(st.order_cc)}" placeholder="vorstand@verein.de" autocomplete="off"></label></div>
        <label class="f mt8">Betreff<textarea id="oSubj" data-grow rows="1"></textarea></label>
        <label class="f mt8">Text<textarea id="oText" rows="16" style="font-family:inherit"></textarea></label>
        <div class="row knopfspalte" style="margin-top:10px;align-items:center"><button class="btn primary" id="oSend" ${o.mailReady ? '' : 'disabled'}>Bestellung jetzt senden</button><button class="btn" id="oPrev">Vorschau</button><button class="btn" id="oCopy">Text kopieren</button><a class="btn" id="oMailBtn" href="#">In E-Mail-Programm öffnen</a>
          <span class="muted s" id="oInfo"></span></div>
        ${o.lastSent ? `<p class="muted s m-8-0-0">Zuletzt gesendet: ${esc(deTime(o.lastSent.split(' · ')[0]))} Uhr an ${esc(o.lastSent.split(' · ')[1] || '')}</p>` : ''}</div>`;

    const build = () => {
      const lines = rows.map(r => ({ r, n: Number(($('main').querySelector(`[data-o="${r.id}"]`) || {}).value) || 0 })).filter(x => x.n > 0);
      const date = new Date().toLocaleDateString('de-DE');
      $('oSubj').value = `Bestellung ${o.clubName}${$('oCust').value ? ' (Kd.-Nr. ' + $('oCust').value + ')' : ''} vom ${date}`; growFit($('oSubj'));
      $('oText').value = `Guten Tag,\n\nhiermit bestellen wir für den ${o.clubName}${$('oCust').value ? ' (Kunden-Nr. ' + $('oCust').value + ')' : ''}:\n\n` +
        (lines.length ? lines.map(({ r, n }) => `- ${n} Gebinde ${r.supplier_text || r.name}${r.art_no ? ' (Art.-Nr. ' + r.art_no + ')' : ''}`).join('\n') : '- (bitte Mengen eintragen)') +
        `\n\nLieferadresse: ${$('oAddr').value}\nLeergut geben wir bei der Lieferung mit.\n` +
        `${$('oPhone').value ? 'Rückfragen gern unter ' + $('oPhone').value + '.\n' : ''}\nVielen Dank und viele Grüße\n${$('oSender').value}\n${o.clubName}`;
      $('oMailBtn').href = `mailto:${encodeURIComponent($('oMail').value)}?${$('oCc').value ? 'cc=' + encodeURIComponent($('oCc').value) + '&' : ''}subject=${encodeURIComponent($('oSubj').value)}&body=${encodeURIComponent($('oText').value)}`;
      $('oInfo').textContent = `${lines.length} Positionen, ${lines.reduce((s, x) => s + x.n, 0)} Gebinde`;
    };
    build();
    $('main').oninput = e => { if (e.target.closest('[data-o], #oCust, #oAddr, #oSender, #oPhone, #oMail, #oCc')) build(); };
    $('oSave').onclick = async () => {
      try {
        await api('settings/order', 'PUT', { order_supplier: $('oSup').value, order_email: $('oMail').value, order_cc: $('oCc').value, customer_no: $('oCust').value,
          delivery_address: $('oAddr').value, order_sender: $('oSender').value, order_phone: $('oPhone').value });
        toast('Bestelldaten gemerkt.');
      } catch (e) { fail(e); }
    };
    const gm = $('main').querySelector('[data-gomail]'); if (gm) gm.onclick = e => { e.preventDefault(); go('einstellungen'); };
    $('oSend').onclick = async () => {
      const to = $('oMail').value.trim(), cc = $('oCc').value.trim();
      const lines = rows.filter(r => (Number(($('main').querySelector(`[data-o="${r.id}"]`) || {}).value) || 0) > 0);
      if (!to) return fail(new Error('Bitte bei „An“ die E-Mail-Adresse des Lieferanten eintragen.'));
      if (!lines.length && !await ask('Keine Mengen eingetragen\n\nTrotzdem senden?', { danger: false, ok: 'Trotzdem senden' })) return;
      if (!await ask(`Bestellung jetzt senden?\n\nAn: ${to}${cc ? '\nKopie an: ' + cc : ''}\nBetreff: ${$('oSubj').value}\n${$('oInfo').textContent}\n\nDie E-Mail geht sofort raus und kann nicht zurückgeholt werden.`, { danger: false, ok: 'Jetzt senden' })) return;
      $('oSend').disabled = true; $('oSend').textContent = 'Wird gesendet …';
      try {
        await api('order/send', 'POST', { to, cc, subject: $('oSubj').value, text: $('oText').value });
        await ask(`Bestellung gesendet\n\nDie Bestellung ist an ${to}${cc ? ' (Kopie an ' + cc + ')' : ''} raus. Im Protokoll vermerkt.`, { okOnly: true, danger: false });
        RENDER.bestellung();
      } catch (e) { fail(e); $('oSend').disabled = false; $('oSend').textContent = 'Bestellung jetzt senden'; }
    };
    // genau die Mail, die „Bestellung jetzt senden“ verschickt (Art kern.bestellung)
    $('oPrev').onclick = () => window.GK.mailVorschau({ art: 'kern.bestellung', params: { to: $('oMail').value.trim(), cc: $('oCc').value.trim(), subject: $('oSubj').value, text: $('oText').value }, titel: 'Vorschau der Bestellung' }).catch(fail);
    $('oCopy').onclick = () => copyText(`Betreff: ${$('oSubj').value}\n\n${$('oText').value}`, 'Bestelltext kopiert – jetzt in die E-Mail einfügen.');
  };

  /* =================== Bestand =================== */
  RENDER.bestand = async () => {
    const [stock, moves] = await Promise.all([loadArticles(), api('stock/moves')]);
    const tracked = stock.filter(s => s.track_stock && s.active);
    $('main').innerHTML = `<h2 class="page">Bestand & Inventur</h2>
      <p class="lead">Soll-Bestand = Lieferungen − Buchungen ± Bruch/Korrekturen. Bei der Inventur einfach zählen und eintragen – die Differenz wird als Schwund erfasst.</p>
      <div class="card"><div class="row" style="justify-content:space-between;margin-bottom:10px"><h3 class="m0">Aktueller Bestand</h3>
        <div class="row"><label class="f">Inventur-Datum<input type="date" id="invDate" value="${today()}"></label><button class="btn primary" id="saveInv">Inventur speichern</button></div></div>
        <div class="scroll"><table class="tbl kompakt"><tr><th>Artikel</th><th class="k-breit">Kategorie</th><th class="r">Soll (Stück)</th><th class="r hide-md">Soll in Gebinden</th><th class="r hide-md">Mindestbestand</th><th class="r">Gezählt: Gebinde</th><th class="r">Gezählt: Stück</th></tr>
        ${tracked.map(s => `<tr><td>${esc(s.name)} ${s.stock <= s.min_stock && s.delivered > 0 ? '<span class="pill a">nachbestellen</span>' : ''}</td><td class="muted k-breit k-weg">${esc(s.category)}</td>
          <td class="r k-oben ${s.stock < 0 ? 'neg' : ''}">${num(s.stock)}</td>
          <td class="r muted hide-md k-weg">${s.crate_size > 1 ? `${Math.floor(Math.max(0, s.stock) / s.crate_size)} + ${Math.max(0, s.stock) % s.crate_size}` : '–'}</td>
          <td class="r hide-md k-weg">${num(s.min_stock)}</td>
          <td class="r k-feld">${s.crate_size > 1 ? `<input class="n" data-c="${s.id}" inputmode="numeric">` : '<span class="muted">–</span>'}</td>
          <td class="r k-feld"><input class="n" data-b="${s.id}" inputmode="numeric"></td></tr>`).join('')}</table></div>
        <p class="muted s">Nur ausgefüllte Zeilen werden übernommen. Leere Zeilen bleiben unverändert.</p></div>
      <div class="card"><h3>Bruch oder Korrektur buchen</h3>
        <div class="frm"><label class="f">Artikel<select id="mvArt">${articleOptions(null)}</select></label>
          <label class="f w1">Grund<select id="mvReason"><option value="bruch">Bruch</option><option value="korrektur">Korrektur (+/−)</option></select></label>
          <label class="f w1">Einzelartikel<input id="mvQty" class="n" inputmode="numeric"></label>
          <label class="f">Datum<input type="date" id="mvDate" value="${today()}"></label>
          <label class="f">Notiz<input id="mvNote"></label></div>
          <div class="btns"><button class="btn" id="mvSave">Buchen</button></div></div>
      <div class="card"><h3>Letzte Bestandsänderungen</h3>${moves.length ? `<table class="tbl kompakt"><tr><th>Datum</th><th>Artikel</th><th>Grund</th><th class="r">Einzelartikel</th><th>Notiz</th></tr>
        ${moves.map(m => `<tr><td>${deDate(m.date)}</td><td>${esc(m.name)}</td><td>${esc({ bruch: 'Bruch', korrektur: 'Korrektur', inventur: 'Inventur' }[m.reason] || m.reason)}</td><td class="r ${m.qty < 0 ? 'neg' : ''}">${num(m.qty)}</td><td class="muted k-weg">${esc(m.note || '')}</td></tr>`).join('')}</table>` : '<p class="empty">Noch keine Bestandsänderungen.</p>'}</div>
      <div class="card" id="abglCard"></div>`;
    abgleichCard($('abglCard')).catch(e => { if ($('abglCard')) $('abglCard').innerHTML = `<div class="banner r">${esc(e.message)}</div>`; });

    $('saveInv').onclick = async () => {
      const counts = [];
      for (const s of tracked) {
        const c = $('main').querySelector(`[data-c="${s.id}"]`), b = $('main').querySelector(`[data-b="${s.id}"]`);
        const cv = c ? c.value.trim() : '', bv = b.value.trim();
        if (cv === '' && bv === '') continue;
        counts.push({ articleId: s.id, counted: (Number(cv) || 0) * s.crate_size + (Number(bv) || 0) });
      }
      if (!counts.length) { toast('Bitte mindestens eine gezählte Menge eintragen.', true); return; }
      try {
        let r;
        try { r = await api('stock/inventory', 'POST', { date: $('invDate').value, counts }); }
        catch (e) {
          if (e.status !== 409 || !e.odd) throw e;
          if (!await ask('Ungewöhnlich große Abweichung – bitte prüfen:\n\n' + e.odd.join('\n') + '\n\nTrotzdem so speichern?')) return;
          r = await api('stock/inventory', 'POST', { date: $('invDate').value, counts, force: true });
        }
        toast(r.changes.length ? `Inventur gespeichert – ${r.changes.length} ${r.changes.length === 1 ? 'Abweichung' : 'Abweichungen'} erfasst.` : 'Inventur gespeichert – alles stimmt.');
        RENDER.bestand();
      } catch (e) { fail(e); }
    };
    $('mvSave').onclick = async () => {
      try {
        await api('stock/move', 'POST', { articleId: $('mvArt').value, reason: $('mvReason').value, qty: $('mvQty').value, date: $('mvDate').value, note: $('mvNote').value });
        toast('Gebucht.'); RENDER.bestand();
      } catch (e) { fail(e); }
    };
  };

  /* =================== Abgleich (Karte unter „Bestand“) =================== */
  async function abgleichCard(el, from, to) {
    const r = await api(`shrinkage?from=${from || new Date().getFullYear() + '-01-01'}&to=${to || today()}`);
    const sum = k => r.rows.reduce((s, x) => s + (x[k] || 0), 0);
    el.innerHTML = `<h3>Abgleich Lieferungen ↔ Buchungen</h3>
      <p class="muted s mt0">Was ist geliefert, was gebucht worden? „Offen“ ist noch im Lager oder wurde nicht gebucht – Klarheit bringt die Inventur.</p>
      ${rangeBar(r.from, r.to)}
      ${r.rows.length ? `<div class="scroll"><table class="tbl kompakt"><tr><th>Artikel</th><th class="k-breit">Kategorie</th><th class="r">Geliefert</th><th class="r">Konten</th><th class="r k-mid">Verein frei</th><th class="r k-mid">Gast bar</th><th class="r k-mid">Veranstaltung</th><th class="r">Bruch/Korr.</th><th class="r">Offen</th><th class="r">Inventur-Diff.</th><th class="r">Schwund €</th></tr>
      ${r.rows.map(x => `<tr><td>${esc(x.name)}</td><td class="muted k-breit">${esc(x.category)}</td><td class="r k-lbl">${num(x.delivered)}</td><td class="r k-weg">${num(x.konto)}</td><td class="r k-weg k-mid">${num(x.verein)}</td><td class="r k-weg k-mid">${num(x.gast)}</td><td class="r k-weg k-mid">${num(x.event)}</td><td class="r k-weg">${num(x.bruch + x.korrektur)}</td><td class="r k-lbl">${num(x.open)}</td><td class="r k-weg ${x.inventur < 0 ? 'neg' : ''}">${num(x.inventur)}</td><td class="r k-lbl ${x.shrink_cents ? 'neg' : ''}">${x.shrink_cents ? euro(x.shrink_cents) : ''}</td></tr>`).join('')}
      <tr class="sum"><td>Summe</td><td class="k-breit"></td><td class="r k-lbl">${num(sum('delivered'))}</td><td class="r k-weg">${num(sum('konto'))}</td><td class="r k-weg k-mid">${num(sum('verein'))}</td><td class="r k-weg k-mid">${num(sum('gast'))}</td><td class="r k-weg k-mid">${num(sum('event'))}</td><td class="r k-weg">${num(sum('bruch') + sum('korrektur'))}</td><td class="r k-lbl">${num(sum('open'))}</td><td class="r k-weg">${num(sum('inventur'))}</td><td class="r k-lbl">${euro(sum('shrink_cents'))}</td></tr></table></div>`
        : '<p class="empty">Noch keine Lieferungen oder Buchungen im Zeitraum.</p>'}`;
    bindRange('rng', (f, t) => abgleichCard(el, f, t).catch(fail));
  }

  /* =================== Buchungen =================== */
  function openLog(memberId) {
    page = 'buchungen';
    CWZurueck.ort(ortNow());
    setChrome('buchungen');
    $('main').onclick = null; $('main').oninput = null;
    RENDER.buchungen('2000-01-01', null, memberId).catch(fail);
  }
  RENDER.buchungen = async (from, to, memberId) => {
    await Promise.all([loadArticles(), loadMembers()]);
    const q = new URLSearchParams();
    if (from) q.set('from', from); if (to) q.set('to', to); if (memberId) q.set('memberId', memberId);
    if (!memberId) q.set('limit', MORE_STEP);   // erste Seite; der Rest kommt auf Knopfdruck vom Server (mit Konto-Filter bleibt die Summe oben über alle Zeilen)
    const r = await api('bookings?' + q);
    const buWas = b => [b.member_kind ? lastFirst(b.member, b.member_kind) : b.member || b.event || '', `${b.qty}× ${b.article}`, euro(b.total_cents), deTime(b.created_at)].filter(Boolean).join(' · ');
    const bookRow = b => `<tr class="${b.cancelled_at ? 'off' : ''}"><td>${deTime(b.created_at)}</td><td>${esc(b.member_kind ? lastFirst(b.member, b.member_kind) : b.member || (b.event ? 'Barverkauf ohne Namen' : ''))}${b.event ? `<div class="muted s k-weg">${esc(b.event)}</div>` : ''}</td>
        <td class="k-weg"><span class="pill ${BKIND[b.kind][1]}">${b.tab_id && b.kind === 'gast' ? (b.tab_status === 'bezahlt' ? 'Deckel · ' + (b.tab_method === 'karte' ? 'Karte' : 'bar') : 'Deckel · offen')
          : b.tab_id && b.kind === 'verein' ? 'Deckel · abgeschrieben'
          : b.kind === 'event' ? (b.event_guest_id ? (b.pay_method === 'bar' ? 'Liste · bar bezahlt' : b.pay_method === 'karte' ? 'Liste · Karte' : 'Liste · offen') : 'bar') : BKIND[b.kind][0]}</span>${b.transferred_at ? ` <span class="pill b k-weg hide-md">von ${b.tab_id ? 'Gäste-Deckel' : 'Veranstaltung'} übernommen</span>` : ''}${b.settled_id && !b.cancelled_at ? ' <span class="pill k-weg hide-md">abgerechnet</span>' : ''}</td><td>${esc(b.article)}</td><td class="r k-lbl">${b.qty}</td><td class="r">${euro(b.total_cents)}</td>
        <td class="r">${b.cancelled_at ? `storniert (${esc(b.cancelled_by)})` : `<button class="btn small danger" data-cx="${b.id}">Storno</button>`}</td></tr>`;
    $('main').innerHTML = `<h2 class="page">Buchungen</h2><p class="lead">Alle Buchungen im Zeitraum. Falschbuchungen hier stornieren oder vergessene Buchungen nachtragen.</p>
      ${rangeBar(r.from, r.to, 'rng', `<label class="f">Nur Konto<select id="bMem"><option value="">alle</option>${cache.members.map(m => `<option value="${m.id}" ${Number(memberId) === m.id ? 'selected' : ''}>${pName(m)}</option>`).join('')}</select></label>`)}
      ${memberId ? `<div class="row mb14">${(() => { const act = r.rows.filter(b => !b.cancelled_at); const konto = act.filter(b => b.kind === 'konto');
          return `<div class="kpi" style="padding:8px 14px"><div class="l">${esc((m => m ? lastFirst(m.name, m.kind) : '')(cache.members.find(m => m.id === Number(memberId))))} im Zeitraum</div>
            <div style="font-weight:700">${act.reduce((x, b) => x + b.qty, 0)} Stück · ${euro(konto.reduce((x, b) => x + b.total_cents, 0))} aufs Konto${act.length !== konto.length ? ' · dazu bar/frei/angeschrieben' : ''}</div></div>`; })()}</div>` : ''}
      <div class="card"><h3>Nachtragen</h3><div class="row" style="flex-wrap:wrap">
        <label class="f fx1-180">Konto<select id="nbMem"><option value="">– bitte wählen –</option>${cache.members.filter(m => m.active).map(m => `<option value="${m.id}" ${m.id === Number(memberId) ? 'selected' : ''}>${pName(m)}</option>`).join('')}</select></label>
        <label class="f fx1-180">Artikel<select id="nbArt">${articleOptions(null)}<option value="__betrag">— freier Betrag … —</option></select></label>
        <label class="f" id="nbQtyL">Menge<input id="nbQty" class="n" value="1" inputmode="numeric" style="width:80px"></label>
        <label class="f hidden" id="nbAmtL">Betrag €<input id="nbAmt" class="n" placeholder="0,00" inputmode="decimal" style="width:90px"></label>
        <label class="f hidden" id="nbNoteL">Wofür?<input id="nbNote" placeholder="z. B. Startgeld" maxlength="60"></label>
        <label class="f">Datum<input type="date" id="nbDate" value="${today()}"></label>
        <button class="btn" id="nbSave">Nachtragen</button></div></div>
      <div class="scroll"><table class="tbl kompakt" id="buTbl"><tr><th>Zeit</th><th>Konto</th><th>Art</th><th>Artikel</th><th class="r">Menge</th><th class="r">Betrag</th><th></th></tr>
      ${moreRows(r.rows.map(bookRow), 7, r.total > r.rows.length ? { total: r.total, loaded: () => r.rows.length, load: async () => { const x = await api('bookings?' + new URLSearchParams({ ...Object.fromEntries(q), offset: r.rows.length })); r.rows.push(...x.rows); return x.rows.map(bookRow); } } : null) }</table></div>${r.rows.length ? '' : '<p class="empty">Keine Buchungen im Zeitraum.</p>'}`;
    bindRange('rng', (f, t) => RENDER.buchungen(f, t, $('bMem').value).catch(fail));
    $('bMem').onchange = () => RENDER.buchungen(r.from, r.to, $('bMem').value).catch(fail);
    $('nbArt').onchange = () => { const amt = $('nbArt').value === '__betrag'; $('nbQtyL').classList.toggle('hidden', amt); $('nbAmtL').classList.toggle('hidden', !amt); $('nbNoteL').classList.toggle('hidden', !amt); };
    $('nbSave').onclick = async () => {
      if (!$('nbMem').value) { toast('Bitte ein Konto auswählen.', true); return; }
      const amt = $('nbArt').value === '__betrag';
      const body = amt ? { memberId: $('nbMem').value, amount_cents: toCents($('nbAmt').value || '0'), note: $('nbNote').value, date: $('nbDate').value }
        : { memberId: $('nbMem').value, articleId: $('nbArt').value, qty: $('nbQty').value, date: $('nbDate').value };
      try { await api('bookings', 'POST', body); toast('Nachgetragen.'); RENDER.buchungen(r.from, r.to, memberId); } catch (e) { fail(e); }
    };
    const again = () => RENDER.buchungen(r.from, r.to, memberId);
    const cancel = async id => {
      try { const x = await api(`bookings/${id}/cancel`, 'POST', {}); toast(x && x.message ? x.message : 'Storniert.'); } catch (e) { fail(e); }
      again();
    };
    $('buTbl').onclick = async e => {
      const b = e.target.closest('[data-cx]'); if (!b) return;
      const row = r.rows.find(x => x.id === Number(b.dataset.cx));
      if (!row || !row.settled_id) { const bar = row && row.total_cents > 0 && !row.tab_id && !row.event_guest_id && (row.kind === 'gast' || (row.kind === 'event' && row.paid_cash === 1));   // direkt bar bezahlt: Folge für die Kasse nennen
        if (await ask(`Diese Buchung stornieren?${row ? `\n\n${buWas(row)}` : ''}${bar ? `\n\n${T('Sie wurde bar bezahlt: Die Kasse sinkt heute um {0}, der Verkaufstag bleibt unverändert.', [euro(row.total_cents)])}` : ''}`, { ok: 'Stornieren', danger: true })) cancel(b.dataset.cx); return; }
      // schon abgerechnet: sagen, wo – solange aus einem Verkaufs-Einzug nichts eingezogen ist, lieber den Lauf zurücknehmen
      let st; try { st = await api(`bookings/${row.id}/settlement`); } catch (e2) { fail(e2); return; }
      dialog(`<h2>Buchung ist schon abgerechnet</h2>
        <p class="mt0">Abgerechnet über: <b>${esc(st.where)}</b>.</p>
        ${st.credit ? `<p class="muted">Stornieren bucht deshalb eine <b>Gutschrift</b> über ${euro(row.total_cents)}, die bei der nächsten Abrechnung abgezogen wird.</p>` : '<p class="muted">Der Posten dazu ist storniert – die Buchung wird normal storniert.</p>'}
        ${st.undo ? `<p class="muted">Aus diesem Verkaufs-Einzug wurde noch nichts eingezogen. Besser: <b>Lauf zurücknehmen</b> – die Buchung wird normal storniert, alle übrigen Verkaufskonten des Laufs (${st.undo.count} Posten, ${euro(st.undo.cents)}) sind wieder offen.</p>` : ''}
        <div class="btns"><button class="btn ghost" id="sxX">Abbrechen</button><button class="btn ${st.undo ? '' : 'danger'}" id="sxOk">${st.credit ? 'Gutschrift buchen' : 'Stornieren'}</button>${st.undo ? '<button class="btn primary" id="sxRun">Lauf zurücknehmen und stornieren</button>' : ''}</div>`);
      $('sxX').onclick = closeDialog;
      $('sxOk').onclick = () => { closeDialog(); cancel(row.id); };
      if ($('sxRun')) $('sxRun').onclick = () => busy($('sxRun'), async () => {
        try { await api(`bookings/${row.id}/undo-run`, 'POST', {}); await api(`bookings/${row.id}/cancel`, 'POST', {}); closeDialog(); toast('Lauf zurückgenommen und Buchung storniert – die übrigen Verkaufskonten sind wieder offen.'); } catch (e2) { fail(e2); }
        again();
      });
    };
  };

  /* ---------- Abtippliste: Beträge von Hand in die Vereinsverwaltung übertragen ---------- */
  function copyText(t, msg) {
    const done = () => toast(msg || `„${t.length > 40 ? t.slice(0, 40) + '…' : t}“ kopiert.`);
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(t).then(done, () => copyFallback(t, done));
    copyFallback(t, done);
  }
  function copyFallback(t, done) {        // im Vereins-WLAN läuft die Seite meist über http – dort gibt es keine Clipboard-API
    const ta = document.createElement('textarea');
    ta.value = t; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, t.length);
    let ok = false; try { ok = document.execCommand('copy'); } catch (e) { /* egal */ }
    ta.remove();
    ok ? done() : toast('Kopieren nicht möglich – bitte markieren und von Hand kopieren.', true);
  }
  function printHtml(html) {
    let p = $('printArea');
    if (!p) { p = document.createElement('div'); p.id = 'printArea'; document.body.appendChild(p); }
    p.innerHTML = html;
    document.body.classList.add('printing');
    const off = () => { document.body.classList.remove('printing'); p.innerHTML = ''; window.removeEventListener('afterprint', off); };
    window.addEventListener('afterprint', off);
    setTimeout(() => window.print(), 50);
  }
  const TICK_KEY = 'abtipp-erledigt';
  const ticksGet = () => { try { return JSON.parse(localStorage.getItem(TICK_KEY) || '{}'); } catch (e) { return {}; } };
  const ticksSet = t => { try { localStorage.setItem(TICK_KEY, JSON.stringify(t)); } catch (e) { /* egal */ } };
  const plain = c => ((c || 0) / 100).toFixed(2).replace('.', ',');

  async function abtippDialog(asOf, upTo) {
    const q = `asOf=${encodeURIComponent(asOf)}&upTo=${upTo}`;
    let d = await api('abtippliste?' + q);
    const mayEdit = can('abrechnung');
    const ticks = ticksGet();
    const isDone = x => ticks[x.id] === x.cents;          // Haken gilt nur, solange der Betrag gleich bleibt
    const stand = deTime(d.asOf);
    dialog(`<h2>Abtippliste für die Vereinsverwaltung</h2>
      <p class="muted mt0">Stand ${stand} Uhr – genau die Beträge aus Liste und Excel. Nach Nachnamen sortiert, Mannschaften am Ende.
        Haken setzen, sobald ein Betrag eingetragen ist; die Haken bleiben auf diesem Gerät erhalten.</p>
      <div class="row" style="flex-wrap:nowrap;margin-bottom:6px">
        <label class="f fx1-0">Buchungstext${mayEdit ? ' – Vorlage, Platzhalter {von} {bis} {jahr} {verein}' : ''}
          <input id="btTpl" value="${esc(d.template)}" maxlength="140" ${mayEdit ? '' : 'disabled'}></label>
      </div>
      <div class="row" style="flex-wrap:nowrap;margin-bottom:14px">
        <label class="f fx1-0">So wird er eingetragen<input id="btOut" value="${esc(d.text)}" readonly></label>
        <button class="btn" id="btCopy">Buchungstext kopieren</button>
      </div>
      <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:8px">
        <b id="abProg"></b><span class="muted s">Zum Kopieren auf den Betrag tippen</span>
      </div>
      <div class="scroll" style="max-height:52vh"><table class="tbl kompakt" id="abTbl">
        <tr><th style="width:44px"></th><th style="width:44px" class="r">Nr.</th><th>Nachname</th><th>Vorname</th><th class="r">Betrag</th></tr>
        ${d.rows.map((x, i) => `<tr data-row="${x.id}" class="${isDone(x) ? 'off' : ''}">
          <td><input type="checkbox" data-tick="${x.id}" ${isDone(x) ? 'checked' : ''} style="width:22px;height:22px;margin:0"></td>
          <td class="r">${i + 1}</td><td><b>${esc(x.last)}</b></td>
          <td>${isPerson(x.kind) ? esc(x.first) : '<span class="pill">Mannschaft</span>'}</td>
          <td class="r"><button class="btn small" data-copy="${plain(x.cents)}" style="min-width:96px;justify-content:flex-end">${euro(x.cents)}</button></td></tr>`).join('')}
        <tr class="sum"><td></td><td></td><td>Summe</td><td>${d.rows.length} Konten</td><td class="r">${euro(d.total_cents)}</td></tr>
      </table></div>
      <div class="btns"><button class="btn ghost" id="abReset">Haken zurücksetzen</button><button class="btn" id="abPrint">Drucken / als PDF speichern</button><button class="btn primary" id="abClose">Schließen</button></div>`, false);
    const prog = () => { const n = d.rows.filter(isDone).length; $('abProg').textContent = `${n} von ${d.rows.length} eingetragen`; };
    prog();
    $('abClose').onclick = closeDialog;
    $('btCopy').onclick = () => copyText($('btOut').value);
    $('abTbl').querySelectorAll('[data-copy]').forEach(b => b.onclick = () => copyText(b.dataset.copy));
    $('abTbl').querySelectorAll('[data-tick]').forEach(c => c.onchange = () => {
      const x = d.rows.find(y => y.id === Number(c.dataset.tick));
      if (c.checked) ticks[x.id] = x.cents; else delete ticks[x.id];
      ticksSet(ticks);
      c.closest('tr').classList.toggle('off', c.checked);
      prog();
    });
    $('abReset').onclick = () => {
      d.rows.forEach(x => delete ticks[x.id]); ticksSet(ticks);
      $('abTbl').querySelectorAll('[data-tick]').forEach(c => { c.checked = false; c.closest('tr').classList.remove('off'); });
      prog();
    };
    if (mayEdit) $('btTpl').onchange = async () => {
      try {
        await api('abtippliste/text', 'PUT', { template: $('btTpl').value });
        d = { ...d, ...(await api('abtippliste?' + q)), rows: d.rows };
        $('btTpl').value = d.template; $('btOut').value = d.text;
        toast('Buchungstext gespeichert.');
      } catch (e) { fail(e); }
    };
    $('abPrint').onclick = () => printHtml(abtippPrint(d, stand));
  }

  function abtippPrint(d, stand) {
    const rows = d.rows.map((x, i) => `<tr><td class="c"><span class="box"></span></td><td class="c">${i + 1}</td><td><b>${esc(x.last)}</b></td>
      <td>${isPerson(x.kind) ? esc(x.first) : 'Mannschaft'}</td><td class="r">${euro(x.cents)}</td></tr>`).join('');
    return `<div class="pr">
      <div class="prhead"><div><div class="prclub">${esc(d.clubName)}</div><h1>Abrechnung – Abtippliste</h1></div>
        <div class="prmeta">Stand ${esc(stand)} Uhr · ${d.rows.length} Konten · ${euro(d.total_cents)}<br>gedruckt ${esc(deTime(new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 19)))}${me ? ' von ' + esc(me.name) : ''}</div></div>
      <div class="prtext"><span>Buchungstext</span><b>${esc(d.text)}</b></div>
      <table><thead><tr><th class="c">✓</th><th class="c">Nr.</th><th>Nachname</th><th>Vorname</th><th class="r">Betrag</th></tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr><td></td><td></td><td>Summe</td><td>${d.rows.length} Konten</td><td class="r">${euro(d.total_cents)}</td></tr></tfoot></table>
    </div>`;
  }

  /* =================== Abrechnung =================== */
  /* ---------------------------------------------------------------- Verkauf: Auswertung (Dashboard) */
  const DS = (() => {
    const HEAT = ['#c5e384', '#7cc86f', '#24a03f', '#e9c46a', '#b22a2a'];
    const PAL = ['#1f6f3f', '#2f6fd6', '#e07b16', '#8a4fd6', '#1f9a6b', '#c2185b', '#00838f', '#f2b705', '#6d4c41', '#7a7f87', '#5e35b1', '#b22a2a'];
    const heat = (v, max) => (v <= 0 || !max ? null : HEAT[Math.min(4, Math.floor(v / max * 4.999))]);
    const num = v => Number(v || 0).toLocaleString('de-DE');
    function delta(cur, prev, { invert = false } = {}) {
      if (!prev && !cur) return '<span class="ds-d z">±0</span>';
      if (!prev) return '<span class="ds-d u">neu</span>';
      const d = Math.round((cur - prev) / prev * 100);
      return `<span class="ds-d ${d === 0 ? 'z' : (d > 0) !== invert ? 'u' : 'w'}">${d > 0 ? '+' : d < 0 ? '−' : '±'}${Math.abs(d)} %</span>`;
    }
    function spark(cur, prev, color) {
      const W = 260, H = 56, max = Math.max(1, ...cur, ...prev), x = i => 4 + i * (W - 8) / 11, y = v => H - 4 - v / max * (H - 10);
      const path = a => a.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
      return `<svg class="ds-spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><path d="${path(cur)} L${x(11)},${H} L${x(0)},${H} Z" fill="${color}" opacity=".14"/>
        <path d="${path(prev)}" fill="none" stroke="var(--faint)" stroke-width="1.5" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/><path d="${path(cur)}" fill="none" stroke="${color}" stroke-width="2.2" vector-effect="non-scaling-stroke"/></svg>`;
    }
    function donut(items, center, unit) {
      const tot = items.reduce((x, i) => x + i.v, 0) || 1, R = 70, C = 2 * Math.PI * R;
      const list = items.length > 10 ? [...items.slice(0, 9), { name: `Weitere (${items.length - 9})`, v: items.slice(9).reduce((x, i) => x + i.v, 0), color: 'var(--line)' }] : items;
      let off = 0;
      const segs = list.map(i => { const len = i.v / tot * C; const g = list.length > 1 ? Math.min(2, len / 3) : 0; const s0 = `<circle r="${R}" cx="90" cy="90" fill="none" stroke="${i.color}" stroke-width="26" stroke-dasharray="${Math.max(0, len - g).toFixed(2)} ${C.toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}"><title>${esc(i.name)}: ${Math.round(i.v / tot * 100)} %</title></circle>`; off += len; return s0; }).join('');
      return `<div class="ds-donut"><div class="ds-dring"><svg viewBox="0 0 180 180" width="180" height="180"><g transform="rotate(-90 90 90)"><circle r="${R}" cx="90" cy="90" fill="none" stroke="var(--hover)" stroke-width="26"/>${segs}</g></svg><div class="ds-dc"><b>${center}</b><span>${unit}</span></div></div>
        <ul class="ds-dleg">${list.map(i => `<li><i style="background:${i.color}"></i><b>${esc(i.name)}</b><span class="r">${(i.v / tot * 100).toLocaleString('de-DE', { maximumFractionDigits: 1 })} %</span></li>`).join('')}</ul></div>`;
    }
    const legend = () => `<span class="ds-leg">weniger${HEAT.map(c0 => `<i style="background:${c0}"></i>`).join('')}mehr</span>`;
    const ICO = { e: '<path d="M17 6.5A6.5 6.5 0 1 0 17 17.5M4 10h9M4 14h9"/>', u: '<path d="M7 3h10l-1 18H8L7 3z"/><path d="M7.5 9h9"/>', b: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3z"/><path d="M9 8h6M9 12h6"/>', x: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>' };
    const kpi = (k, label, val, dl, body, tone = '') => `<div class="card ds-kpi ${tone}"><div class="ds-kh"><span class="ds-ki"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICO[k]}</svg></span><span>${label}</span></div><div class="ds-kv"><b>${val}</b>${dl}</div>${body}</div>`;
    const MON = ['Jan.', 'Feb.', 'März', 'Apr.', 'Mai', 'Juni', 'Juli', 'Aug.', 'Sep.', 'Okt.', 'Nov.', 'Dez.'];
    const WD = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'], WDL = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
    const addD = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    const dowI = s => (new Date(s + 'T12:00:00Z').getUTCDay() + 6) % 7;
    /** Kalender-Heatmap eines Zeitraums (Geschäftsjahr, sonst Kalenderjahr): days = { 'YYYY-MM-DD': Wert } */
    function calendar(year, days, fmt, from = `${year}-01-01`, to = `${year}-12-31`) {
      const max = Math.max(0, ...Object.values(days));
      const start = addD(from, -dowI(from)), weeks = [], inR = day => day >= from && day <= to;
      for (let w = 0; w < 54; w++) { const wd = addD(start, w * 7); if (wd > to) break; weeks.push(wd); }
      // Monatszeile: je Monat eine Zelle über alle seine Wochen (Woche zählt zum Monat, in dem die meisten ihrer Tage liegen – ihr Donnerstag) – nichts läuft über
      const months = []; weeks.forEach(w => { const d = addD(w, 3), key = inR(d) ? d.slice(0, 7) : ''; const last = months[months.length - 1]; if (last && last.key === key) last.n++; else months.push({ key, n: 1 }); });
      return `<div class="ds-scroll" data-wischt><div class="ds-heat" style="--w:${weeks.length}"><span></span>${months.map(m => `<span class="mo" style="grid-column:span ${m.n}">${m.key ? MON[+m.key.slice(5, 7) - 1] : ''}</span>`).join('')}
        ${WD.map((n, r) => `<span class="dl">${n}</span>${weeks.map(w => { const day = addD(w, r), v = days[day] || 0, inY = inR(day);
          return `<i class="${inY ? '' : 'out'}" ${inY ? `title="${deDate(day)}: ${fmt(v)}"` : ''} style="${inY && v ? `background:${heat(v, max)}` : ''}"></i>`; }).join('')}`).join('')}</div></div>`;
    }
    /** Wochentag × Uhrzeit als Punkte */
    function bubbles(grid, [h0, h1], fmt) {
      const hours = Array.from({ length: Math.max(0, h1 - h0) }, (_, i) => h0 + i), max = Math.max(0, ...grid.flat());
      return `<div class="ds-scroll" data-wischt><div class="ds-bub" style="--h:${hours.length}"><span></span>${hours.map(h => `<span class="hh">${String(h).padStart(2, '0')}:00</span>`).join('')}
        ${WD.map((n, r) => `<span class="dl">${n}</span>${hours.map(h => { const v = grid[r][h] || 0; const sz = v ? Math.max(8, Math.round(Math.sqrt(v / max) * 40)) : 0;
          return `<span class="bc" title="${n} ${String(h).padStart(2, '0')}:00: ${fmt(v)}">${sz ? `<i style="width:${sz}px;height:${sz}px;background:${heat(v, max)}"></i>` : ''}</span>`; }).join('')}`).join('')}</div></div>`;
    }
    /** Balken je Monat; first = erster Monat (1–12) des (Geschäfts-)Jahres, cur/prev beginnen mit diesem Monat; Jahreszahlen aus labels [jetzt, Vorjahr] */
    function monthBars(cur, prev, year, fmt, first = 1, labels = [year, year - 1]) {
      const max = Math.max(1, ...cur, ...prev);
      return `<div class="ds-bars">${cur.map((_, i) => { const m = MON[(first - 1 + i) % 12]; return `<div class="ds-bar1" title="${T(m)} ${labels[0]}: ${fmt(cur[i])} · ${labels[1]}: ${fmt(prev[i])}"><div class="ds-bpair"><i class="p" style="height:${prev[i] / max * 100}%"></i><i style="height:${cur[i] / max * 100}%"></i></div><span>${T(m).slice(0, 3)}</span></div>`; }).join('')}</div>`;
    }
    return { PAL, delta, spark, donut, legend, kpi, calendar, bubbles, monthBars, num, WDL, heat };
  })();

  const svState = { year: 0, cat: '' };   // 0 = laufendes Geschäftsjahr (der Server wählt)
  RENDER.auswertung = async () => {
    const g = svState;
    $('main').innerHTML = `<h2 class="page">Auswertung</h2><p class="lead">Umsatz, verkaufte Artikel und beliebte Zeiten – was am meisten verkauft wird, im Vergleich zum Vorjahr.</p><div id="svBody"><p class="muted">Lade …</p></div>`;
    const d = await api(`sales-stats?year=${g.year}&cat=${encodeURIComponent(g.cat)}`);
    if (page !== 'auswertung') return;
    const c = d.cur, p = d.prev, num = DS.num;
    const tot = d.top.reduce((x, a) => x + a.units, 0) || 1, allUnits = c.units || 1;
    let best = [0, 0, 0]; d.grid.forEach((row, r) => row.forEach((v, h) => { if (v > best[0]) best = [v, r, h]; }));
    const byDow = d.grid.map(row => row.reduce((x, v) => x + v, 0)), bd = byDow.indexOf(Math.max(...byDow));
    const bestDay = Object.entries(d.days).sort((a, b) => b[1] - a[1])[0];
    const hl = (t, v, sub) => `<div class="ds-hlt"><span>${t}</span><b>${v}</b><small>${sub}</small></div>`;
    void tot;
    $('svBody').innerHTML = `<div class="filterbar"><select id="svY" class="ds-sel" data-nodirty>${d.years.map(y => `<option value="${y}" ${y === d.year ? 'selected' : ''}>${esc(T(d.fiscal > 1 ? 'Geschäftsjahr {0}' : 'Jahr {0}', [d.labels[y]]))}</option>`).join('')}</select>
        <select id="svC" class="ds-sel" data-nodirty><option value="">Alle Kategorien</option>${d.categories.map(k => `<option value="${esc(k)}" ${k === d.cat ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select>
        <span class="fx1"></span><span class="muted s">${d.fiscal > 1 ? `<span>${deDate(d.from)}–${deDate(d.to)}</span> · ` : ''}${d.year === d.current ? `<span>bis heute (${deDate(d.until)})</span> · ` : ''}Vergleich mit ${esc(d.prevLabel)}</span></div>
      <div class="ds-kpis">
        ${DS.kpi('e', 'Umsatz', euro(c.revenue), DS.delta(c.revenue, p.revenue), DS.spark(c.month, p.month, 'var(--brand)'))}
        ${DS.kpi('u', 'Verkaufte Artikel', num(c.units), DS.delta(c.units, p.units), DS.spark(c.monthUnits, p.monthUnits, '#e07b16'), 'o')}
        ${DS.kpi('b', 'Buchungen', num(c.count), DS.delta(c.count, p.count), DS.spark(c.monthCount, p.monthCount, '#2f6fd6'), 'b')}
        ${DS.kpi('x', 'Storniert', num(c.cancelled), DS.delta(c.cancelled, p.cancelled, { invert: true }), DS.spark(c.monthCan, p.monthCan, 'var(--red)'), 'r')}
      </div>
      <div class="card ds-hl">${hl('Bestseller', d.top[0] ? esc(d.top[0].name) : '–', d.top[0] ? `${num(d.top[0].units)} × · ${Math.round(d.top[0].units / allUnits * 100)} % aller Artikel` : '&nbsp;')}
        ${hl('Stärkster Tag', byDow[bd] ? DS.WDL[bd] : '–', bestDay ? `Rekord: ${deDate(bestDay[0])} · ${num(bestDay[1])} Artikel` : '&nbsp;')}
        ${hl('Stoßzeit', best[0] ? `${['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'][best[1]]} ${best[2]}–${best[2] + 1} Uhr` : '–', best[0] ? `${num(best[0])} Artikel im Jahr` : '&nbsp;')}
        ${hl('Ø je Buchung', c.count ? euro(c.revenue / c.count) : '–', c.count ? `${(c.units / c.count).toLocaleString('de-DE', { maximumFractionDigits: 1 })} Artikel je Buchung` : '&nbsp;')}</div>
      <div class="ds-two">
        <div class="card"><h3>Die meistverkauften Artikel</h3>${d.top.length ? `<ol class="ds-top">${d.top.map((a, i) => `<li><span class="n">${i + 1}</span><b>${esc(a.name)}</b><div class="ds-meter"><i style="width:${a.units / d.top[0].units * 100}%"></i></div><span class="r">${num(a.units)} ×</span><span class="r muted">${Math.round(a.units / allUnits * 100)} %</span>${DS.delta(a.units, a.prev)}</li>`).join('')}</ol>` : '<p class="empty">Noch keine Verkäufe in diesem Jahr.</p>'}</div>
        <div class="card"><h3>Umsatz nach Kategorie</h3>${d.cats.length ? DS.donut(d.cats.map((k, i) => ({ name: k.name, v: k.cents || k.units, color: DS.PAL[i % DS.PAL.length] })), euro(c.revenue).replace(/,\d\d\s/, ' '), 'Umsatz') : '<p class="empty">Noch keine Verkäufe.</p>'}
          ${d.kinds.length ? `<div class="ds-mini" style="--n:${Math.min(4, d.kinds.length)}">${d.kinds.slice(0, 4).map(k => `<div><span>${esc(k.name)}</span><b>${num(k.units)}</b><small>${euro(k.cents)}</small></div>`).join('')}</div>` : ''}</div>
      </div>
      <div class="card"><div class="ds-ch"><h3>${esc(T(d.fiscal > 1 ? 'Geschäftsjahr {0}' : 'Jahr {0}', [d.label]))} · ${num(c.units)} verkaufte Artikel</h3>${DS.legend()}</div>${DS.calendar(d.year, d.days, v => `${num(v)} Artikel`, d.from, d.to)}</div>
      <div class="ds-two">
        <div class="card"><div class="ds-ch"><h3>Umsatz je Monat</h3><span class="ds-leg"><i style="background:var(--brand)"></i>${esc(d.label)}<i style="background:var(--line);margin-left:10px"></i>${esc(d.prevLabel)}</span></div>${DS.monthBars(c.month, p.month, d.year, euro, d.fiscal, [d.label, d.prevLabel])}</div>
        <div class="card"><div class="ds-ch"><h3>Wann wird gekauft?</h3>${DS.legend()}</div>${DS.bubbles(d.grid, d.hours, v => `${num(v)} Artikel`)}</div>
      </div>`;
    $('svY').onchange = () => { g.year = +$('svY').value; RENDER.auswertung().catch(fail); };
    $('svC').onchange = () => { g.cat = $('svC').value; RENDER.auswertung().catch(fail); };
  };

  /** „+ Betrag auf Konto“: freier Betrag mit Text aufs Verkaufskonto – wird abgerechnet wie jede Tablet-Buchung */
  async function amountDialog(done) {
    await loadMembers();
    dialog(`<h2>Betrag auf ein Konto buchen</h2>
      <p class="muted mt0">Zum Beispiel Essen, Startgeld oder eine Kiste fürs Fest. Der Betrag steht danach auf dem Verkaufskonto und wird mit der nächsten Abrechnung bezahlt.</p>
      <label class="f">Konto<select id="amMem"><option value="">– bitte wählen –</option>${cache.members.filter(m => m.active).map(m => `<option value="${m.id}">${pName(m)}</option>`).join('')}</select></label>
      <div class="row"><label class="f" style="flex:1 1 140px">Betrag €<input id="amC" class="n" inputmode="decimal" placeholder="0,00"></label>
        <label class="f" style="flex:1 1 140px">Datum<input type="date" id="amD" value="${today()}"></label></div>
      <label class="f">Wofür?<input id="amT" maxlength="60" placeholder="z. B. Essen Sommerfest"></label>
      <div class="btns"><button class="btn ghost" id="amX">Abbrechen</button><button class="btn primary" id="amOk">Buchen</button></div>`);
    $('amX').onclick = closeDialog;
    $('amOk').onclick = () => busy($('amOk'), async () => {
      if (!$('amMem').value) { toast('Bitte ein Konto auswählen.', true); return; }
      if ($('amT').value.trim().length < 3) { toast('Bitte kurz eintragen, wofür der Betrag ist.', true); return; }
      try { await api('bookings', 'POST', { memberId: $('amMem').value, amount_cents: toCents($('amC').value || '0'), note: $('amT').value, date: $('amD').value }); closeDialog(); toast('Gebucht.'); done(); } catch (e) { fail(e); }
    });
  }

  let st_ohneLast = false;   // „Ohne Lastschrift abrechnen“ bleibt aufgeklappt, bis es jemand schließt
  RENDER.abrechnung = async (from, to) => {
    const q = new URLSearchParams(); if (from) q.set('from', from); if (to) q.set('to', to);
    const mayClose = can('abrechnung');
    const [r, hist] = await Promise.all([api('balances?' + q), mayClose ? api('settle-history') : []]);
    const used = new Set(r.rows.flatMap(x => Object.keys(x.byCategory)));
    const cats = [...(r.categories || []).filter(c => used.has(c)), ...[...used].filter(c => !(r.categories || []).includes(c))];   // Reihenfolge wie im Excel
    const s = Object.fromEntries(r.sums.map(x => [x.kind, x]));
    const xls = `api/admin/export.xlsx?from=${r.from}&to=${r.to}&asOf=${encodeURIComponent(r.asOf)}&upTo=${r.upTo}`;
    const stand = deTime(r.asOf);
    // Einzug per Lastschrift gibt es nur mit der Mitgliederverwaltung (deren Verwaltungsseite stellt GK.drinksCollect bereit)
    const sepa = (GK.drinksCollect || PROVIDES.drinksCollect) && (cache.modules || []).includes('mitglieder') && can('mitglieder_finanzen');
    const ein = sepa && r.lastschrift;   // Lastschrift ist eingerichtet: nur dieser Weg steht offen da, der andere aufklappbar darunter
    const auf = ein && st_ohneLast;
    const abtipp = r.rows.length ? '<button class="btn" id="abtipp">Abtippliste</button>' : '';
    const alle = mayClose ? (r.rows.length ? '<button class="btn" id="settleAll">Alle als abgerechnet markieren</button>' : '') : rechtFehlt('abrechnung', 'Alle als abgerechnet markieren');
    const excel = `<a class="btn ${sepa ? '' : 'primary'}" href="${xls}">Excel</a>`;
    const soGehts = `<b>1.</b> Excel herunterladen oder die <b>Abtippliste</b> öffnen (nach Nachnamen sortiert, mit fertigem Buchungstext, zum Abhaken oder Ausdrucken) · <b>2.</b> in der Vereinsverwaltung bei den Mitgliedern abbuchen ·
        <b>3.</b> hier einzelne oder alle Konten als <b>abgerechnet</b> markieren – ihr offener Betrag steht danach auf 0. Erfasst wird genau der Stand der Liste (${stand} Uhr); was danach am Tablet gebucht wird, bleibt für die nächste Abrechnung offen.`;
    $('main').innerHTML = `<h2 class="page">Abrechnung & Export</h2>
      <p class="lead">${ein ? 'Offene Beträge der Mitglieder per Lastschrift einziehen.' : sepa ? 'Offene Beträge per Lastschrift einziehen – oder die Liste außerhalb von Clubwerk abrechnen und hier als abgerechnet markieren.' : 'Liste holen, in der Vereinsverwaltung abbuchen, hier als abgerechnet markieren.'}</p>
      <div class="toolbar">
        <button class="btn ghost" id="reload">Liste aktualisieren</button>
        ${can('buchungen') ? '<button class="btn" id="addAmt">+ Betrag auf Konto</button>' : rechtFehlt('buchungen', '+ Betrag auf Konto')}
        ${ein ? '' : abtipp + alle + excel}
      </div>
      ${ein ? '' : `<details class="howto mb14"><summary>${sepa ? 'Ohne Lastschrift abrechnen – so geht\'s' : 'So geht\'s'}</summary><p class="muted s m-8-0-0">${soGehts}</p></details>`}
      ${r.eventOpen.length ? `<div class="banner r mb14">Auf ${r.eventOpen.length === 1 ? 'der Liste' : 'den Listen'} ${r.eventOpen.map(e => `„${esc(e.name)}“ (${euro(e.c)})`).join(', ')} haben Mitglieder noch offene Beträge.
        Diese erscheinen hier erst, wenn der Kassierer sie unter „Veranstaltungen“ auf die Konten übernimmt – am besten vor dem Export.</div>` : ''}
      <div class="kpis">
        <div class="kpi"><div class="l">Offen gesamt</div><div class="v">${euro(r.total_cents)}</div></div>
        <div class="kpi"><div class="l">Konten mit offenem Betrag</div><div class="v">${r.rows.length}</div></div>
        <div class="kpi"><div class="l">Stand der Liste</div><div class="v">${stand.slice(-5)}</div></div>
        <div class="kpi"><div class="l">Zuletzt abgerechnet</div><div class="v">${hist.length ? deDate(hist[0].created_at.slice(0, 10)) : '–'}</div></div>
      </div>
      ${sepa ? `<div class="card" style="margin-bottom:16px"><div class="row" style="justify-content:space-between;align-items:center">
        <div style="flex:1 1 260px;min-width:0"><h3 style="margin:0 0 4px">Per Lastschrift einziehen</h3><p class="muted s m0">Alle Mitglieder mit Mandat in einem Schritt bis zur SEPA-Datei, getrennt von den Beiträgen. Die Konten werden dabei als abgerechnet markiert; Mannschaften und Konten ohne Mandat bleiben offen.</p></div>
        <button class="btn primary" id="sepaGo">Per Lastschrift einziehen …</button></div></div>` : ''}
      ${ein ? `<details class="card" id="ohneLast"${auf ? ' open' : ''} style="margin-bottom:16px"><summary><b>Ohne Lastschrift abrechnen</b> <span class="muted s">für Mannschaften und alle, die anders zahlen</span></summary>
        <p class="muted s" style="margin:10px 0 12px">${soGehts}</p><div class="row" style="gap:8px;flex-wrap:wrap">${abtipp}${alle}${excel}</div></details>` : ''}
      <div class="scroll"><table class="tbl kompakt${ein && !auf ? ' ohne-einzeln' : ''}" id="abTbl"><tr><th>Konto</th><th class="hide-md">offen seit</th>${cats.map(c => `<th class="r hide-md">${esc(c)}</th>`).join('')}<th class="r">Betrag</th>${mayClose ? '<th class="einzeln"></th>' : ''}</tr>
        ${moreRows(r.rows.map(x => `<tr><td>${pName(x)} ${x.kind === 'mannschaft' ? '<span class="pill">Mannschaft</span>' : ''}${x.eventOpen_cents ? ` <span class="pill r" title="Noch auf einer Veranstaltungsliste offen – erst nach Übernahme auf der Getränkeliste">+ ${euro(x.eventOpen_cents)} Veranstaltung</span>` : ''}</td>
          <td class="hide-md">${deDate(x.since.slice(0, 10))}</td>${cats.map(c => `<td class="r k-lbl hide-md">${x.byCategory[c] || ''}</td>`).join('')}<td class="r">${euro(x.total_cents)}</td>
          ${mayClose ? `<td class="r einzeln"><button class="btn small" data-settle="${x.id}">Abrechnen …</button></td>` : ''}</tr>`), cats.length + 3 + (mayClose ? 1 : 0))
          || ''}
        ${r.rows.length ? `<tr class="sum"><td>Summe</td><td class="hide-md"></td>${cats.map(c => `<td class="r k-weg hide-md">${r.rows.reduce((a, x) => a + (x.byCategory[c] || 0), 0)}</td>`).join('')}<td class="r">${euro(r.total_cents)}</td>${mayClose ? '<td class="einzeln"></td>' : ''}</tr>` : ''}</table></div>${r.rows.length ? '' : '<p class="empty">Keine offenen Beträge – alles abgerechnet.</p>'}
      ${(r.mvOpen || []).length ? `<div class="card mt16"><h3>Offene Verkaufs-Posten in der Mitgliederverwaltung <span class="muted s">${r.mvOpen.length} · ${euro(r.mvOpen.reduce((a, c) => a + c.cents, 0))}</span></h3>
        <p class="muted s mt0">Schon abgerechnet oder von Hand angelegt, aber noch nicht bezahlt – sie kommen mit dem nächsten Einzug per Lastschrift mit.</p>
        <div class="scroll"><table class="tbl"><tr><th>Zahler</th><th>Posten</th><th>fällig</th><th class="r">Betrag</th></tr>
          ${r.mvOpen.map(c => `<tr><td>${esc(lastFirst(c.payer, c.payer_kind))}</td><td translate="no">${esc(c.text)}</td><td class="nw">${deDate(c.due_date)}</td><td class="r">${euro(c.cents)}</td></tr>`).join('')}</table></div></div>` : ''}
      ${mayClose ? `<div class="card mt16"><h3>Bisherige Abrechnungen</h3>
        ${hist.length ? `<table class="tbl kompakt"><tr><th>markiert am</th><th>Konten</th><th class="r">Betrag</th><th>von</th><th></th></tr>
          ${hist.map(h => `<tr><td>${deTime(h.created_at)}</td><td>${h.names ? esc(h.names) : esc(T(h.batch.startsWith('alle-') ? 'alle {0} Konten' : '{0} Konten', [h.members]))}</td>
            <td class="r">${euro(h.cents)}</td><td class="k-weg">${esc(h.by_user || '')}</td>
            <td class="r">${h.undo ? `<button class="btn small" data-undo="${esc(h.batch)}">Rückgängig</button>` : ''}</td></tr>`).join('')}</table>`
          : '<p class="empty">Noch keine Abrechnungen.</p>'}${hist.length ? `<p class="muted s" style="margin:10px 0 0">Zurücknehmen lässt sich nur die neueste Abrechnung.${sepa ? ' Wurde sie per Lastschrift eingezogen, geht das über „Beiträge & Zahlungen › Lastschriften“ mit „Verwerfen“.' : ''}</p>` : ''}</div>` : ''}
      <div class="card mt16"><h3>Auswertung für einen Zeitraum</h3>
        <p class="muted">Gilt für die Kennzahlen hier und die Blätter „Buchungen“, „Abgleich“ und „Veranstaltungen“ in der Excel-Datei.</p>
        ${rangeBar(r.from, r.to)}
        <div class="kpis">
          <div class="kpi"><div class="l">Auf Konten gebucht</div><div class="v">${euro(s.konto?.cents)}</div></div>
          <div class="kpi"><div class="l">Gäste bar & Deckel</div><div class="v">${euro(s.gast?.cents)}</div></div>
          <div class="kpi"><div class="l">Veranstaltungen (Soll)</div><div class="v">${euro(s.event?.cents)}</div></div>
          <div class="kpi"><div class="l">Kostenfrei (Wert)</div><div class="v">${euro(s.verein?.list_cents)}</div></div>
        </div></div>`;
    bindRange('rng', (f, t) => RENDER.abrechnung(f, t).catch(fail));
    $('reload').onclick = () => RENDER.abrechnung(from, to).catch(fail);
    if ($('abtipp')) $('abtipp').onclick = () => abtippDialog(r.asOf, r.upTo).catch(fail);
    if ($('sepaGo')) $('sepaGo').onclick = () => (PROVIDES.drinksCollect ? loadModule(PROVIDES.drinksCollect) : Promise.resolve()).then(() => GK.drinksCollect(() => RENDER.abrechnung(from, to).catch(fail))).catch(e => fail(e.modulFehlt ? new Error(T('Seite konnte nicht geladen werden')) : e));
    if ($('addAmt')) $('addAmt').onclick = () => amountDialog(() => RENDER.abrechnung(from, to).catch(fail)).catch(fail);
    const settle = async (ids, text) => {
      if (!await ask(text, { ok: 'Als abgerechnet markieren' })) return;
      try {
        const x = await api('settle', 'POST', ids ? { asOf: r.asOf, upTo: r.upTo, memberIds: ids } : { asOf: r.asOf, upTo: r.upTo });
        toast(`${x.members === 1 ? '1 Konto' : x.members + ' Konten'} abgerechnet (${euro(x.cents)}).`);
        RENDER.abrechnung(from, to);
      } catch (e) { fail(e); }
    };
    if ($('ohneLast')) $('ohneLast').ontoggle = () => { st_ohneLast = $('ohneLast').open; $('abTbl').classList.toggle('ohne-einzeln', !st_ohneLast); };
    if ($('settleAll')) $('settleAll').onclick = () => settle(null,
      `Alle ${r.rows.length} Konten über zusammen ${euro(r.total_cents)} als abgerechnet markieren?\n\n${sepa ? 'Clubwerk zieht diese Beträge dann nicht mehr per Lastschrift ein. Nur tun, wenn sie auf anderem Weg bezahlt sind.' : 'Nur tun, wenn die Beträge in der Vereinsverwaltung abgebucht sind.'} Erfasst wird der Stand ${stand} Uhr.`);
    $('abTbl').onclick = e => {
      const btn = e.target.closest('[data-settle]'); if (!btn) return;
      const x = r.rows.find(y => y.id === Number(btn.dataset.settle));
      settle([x.id], `${lastFirst(x.name, x.kind)}: ${euro(x.total_cents)} als abgerechnet markieren?${sepa ? '\n\nClubwerk zieht diesen Betrag dann nicht mehr per Lastschrift ein. Nur tun, wenn er auf anderem Weg bezahlt ist.' : ''}`);
    };
    $('main').querySelectorAll('[data-undo]').forEach(btn => btn.onclick = async () => {
      if (!await ask('Diese Abrechnung zurücknehmen?\n\nDie Beträge sind danach wieder offen.', { ok: 'Zurücknehmen' })) return;
      try { await api('settle/' + encodeURIComponent(btn.dataset.undo), 'DELETE'); toast('Zurückgenommen.'); RENDER.abrechnung(from, to); } catch (e) { fail(e); }
    });
  };

  /* =================== Gäste-Deckel (Abschnitt unter „Veranstaltungen & Deckel“) =================== */
  async function deckelSection(box) {
    const [r] = await Promise.all([api('tabs?days=30'), cache.members ? null : loadMembers()]);
    const mayPay = can('veranstaltungen') || can('uebernahme'), mayClose = can('uebernahme');
    const day = 86400000, now = Date.now();
    const age = t => Math.floor((now - new Date(t.created_at.replace(' ', 'T')).getTime()) / day);
    const items = t => t.items.map(i => `${i.qty}× ${esc(i.article)}`).join(', ');
    const openSum = r.open.reduce((a, t) => a + t.open_cents, 0);
    const old = r.open.filter(t => age(t) >= 1).length;
    const ST = { bezahlt: t => `<span class="pill g">${t.method === 'karte' ? 'Karte' : 'bar'} bezahlt</span>`, uebernommen: t => `<span class="pill b">übernommen${t.member ? ': ' + esc(lastFirst(t.member, t.member_kind)) : ''}</span>`,
      abgeschrieben: t => `<span class="pill r">abgeschrieben</span>${t.note ? `<div class="muted s">${esc(t.note)}</div>` : ''}` };
    box.innerHTML = `<h2 class="sec">Gäste-Deckel</h2>
      <p class="lead">Gäste schreiben am Tablet an und zahlen vor der Heimfahrt. Hier siehst du, was offen ist${mayClose ? ' und was nachträglich abgehakt, übernommen oder abgeschrieben werden kann' : ''}.</p>
      <div class="kpis">
        <div class="kpi"><div class="l">Offene Deckel</div><div class="v">${r.open.length}</div></div>
        <div class="kpi"><div class="l">Noch offen</div><div class="v">${euro(openSum)}</div></div>
        <div class="kpi"><div class="l">Heute bar bezahlt</div><div class="v">${euro(r.today.bar ? r.today.bar.c : 0)}</div></div>
        <div class="kpi"><div class="l">Heute mit Karte</div><div class="v">${euro(r.today.karte ? r.today.karte.c : 0)}</div></div>
      </div>
      ${old ? `<div class="banner r mb14">${old === 1 ? 'Ein Deckel ist' : old + ' Deckel sind'} seit mehr als einem Tag offen – vermutlich vergessen zu bezahlen.</div>` : ''}
      <div class="card"><h3>Offen</h3>
        ${r.open.length ? `<table class="tbl kompakt"><tr><th>Deckel</th><th>Angeschrieben</th><th>geöffnet</th><th class="r">offen</th><th></th></tr>
        ${r.open.map(t => `<tr><td><b>${esc(t.name)}</b>${age(t) >= 1 ? ` <span class="pill r">seit ${age(t)} ${age(t) === 1 ? 'Tag' : 'Tagen'}</span>` : ''}</td>
          <td class="k-weg muted s">${items(t) || 'noch nichts angeschrieben'}</td><td>${deTime(t.created_at)}</td><td class="r"><b>${euro(t.open_cents)}</b></td>
          <td class="r">${(mayPay && !r.nurAnschreiben) || mayClose ? `<button class="btn small" data-tx="${t.id}">Abrechnen …</button>` : ''}</td></tr>`).join('')}</table>`
          : '<p class="empty">Keine offenen Deckel.</p>'}</div>
      <div class="card mt16"><h3>Geschlossen (letzte ${r.days} Tage)</h3>
        ${r.closed.length ? `<table class="tbl kompakt"><tr><th>Deckel</th><th>Angeschrieben</th><th>geschlossen</th><th>Status</th><th class="r">Betrag</th><th>von</th><th></th></tr>
        ${r.closed.map(t => `<tr><td><b>${esc(t.name)}</b></td><td class="k-weg muted s">${items(t)}</td><td>${deTime(t.closed_at)}</td><td>${ST[t.status](t)}</td>
          <td class="r">${euro(t.status === 'abgeschrieben' ? t.sum_cents : t.cents)}</td><td class="k-weg">${esc(t.closed_by || '')}</td>
          <td class="r">${t.status === 'bezahlt' && mayPay ? `<button class="btn small" data-tr="${t.id}">Wieder öffnen</button>` : ''}</td></tr>`).join('')}</table>`
          : '<p class="muted">In diesem Zeitraum nichts geschlossen.</p>'}</div>`;
    const find = id => r.open.find(t => t.id === Number(id)) || r.closed.find(t => t.id === Number(id));
    const done = msg => { toast(msg); refreshBadges(); deckelSection(box); };
    /* Abrechnen: bar, Karte, auf ein Konto – „Abschreiben“ (rot) abgesetzt in eigener Zeile */
    box.querySelectorAll('[data-tx]').forEach(b => b.onclick = () => {
      const t = find(b.dataset.tx);
      dialog(`<h2>Deckel „${esc(t.name)}“ abrechnen</h2>
        <p class="muted">${euro(t.open_cents)} offen${items(t) ? ` – ${items(t)}` : ''}.</p>
        <div class="btns" style="justify-content:flex-start">${mayPay && !r.nurAnschreiben ? '<button class="btn" data-m="bar">Bar bezahlt</button><button class="btn" data-m="karte">Karte bezahlt</button>' : ''}${mayClose ? '<button class="btn" id="txT">Auf ein Konto übernehmen …</button>' : ''}</div>
        ${mayClose ? '<div class="dz"><button class="btn ghost danger" id="txW">Abschreiben …</button></div>' : ''}
        <div class="btns"><button class="btn ghost" id="c">Schließen</button></div>`);
      $('c').onclick = closeDialog;
      document.querySelectorAll('#overlay [data-m]').forEach(m => m.onclick = () => busy(m, async () => {
        try { await api(`tabs/${t.id}/pay`, 'POST', { method: m.dataset.m }); closeDialog(); done(m.dataset.m === 'karte' ? 'Mit Karte bezahlt – abgehakt.' : 'Bar bezahlt – abgehakt.'); } catch (e) { fail(e); }
      }));
      if ($('txT')) $('txT').onclick = () => toAccount(t);
      if ($('txW')) $('txW').onclick = () => writeOff(t);
    });
    box.querySelectorAll('[data-tr]').forEach(b => b.onclick = async () => {
      const t = find(b.dataset.tr);
      if (!await ask(`Zahlung von „${t.name}“ (${euro(t.cents)}) zurücknehmen?\n\nDer Deckel ist danach wieder offen.`, { ok: 'Zurücknehmen' })) return;
      try { await api(`tabs/${t.id}/reopen`, 'POST', {}); done('Deckel wieder geöffnet.'); } catch (e) { fail(e); }
    });
    function toAccount(t) {
      const people = cache.members.filter(m => m.active && !m.pending && (isPerson(m.kind) || m.kind === 'mannschaft'))
        .sort((a, c) => (a.kind === c.kind ? 0 : a.kind === 'mannschaft' ? -1 : 1));   // innerhalb: Reihenfolge vom Server (nach Nachname)
      dialog(`<h2>Deckel auf ein Konto übernehmen</h2>
        <p class="muted">„${esc(t.name)}“ über ${euro(t.open_cents)} wird auf das gewählte Konto gebucht und mit der nächsten Abrechnung berechnet – z. B. auf die eigene Mannschaft, die den Gegner eingeladen hat.</p>
        <label class="f">Konto<select id="ttM"><option value="">– bitte wählen –</option>${people.map(m => `<option value="${m.id}">${pName(m)}${m.kind === 'mannschaft' ? ' (Mannschaft)' : ''}</option>`).join('')}</select></label>
        <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="ok">Übernehmen</button></div>`);
      $('c').onclick = closeDialog;
      $('ok').onclick = () => busy($('ok'), async () => {
        if (!$('ttM').value) { toast('Bitte ein Konto auswählen.', true); return; }
        try { await api(`tabs/${t.id}/transfer`, 'POST', { memberId: Number($('ttM').value) }); closeDialog(); done('Auf das Konto übernommen.'); } catch (e) { fail(e); }
      });
    }
    function writeOff(t) {
      dialog(`<h2>Deckel abschreiben</h2>
        <p class="muted">„${esc(t.name)}“ über ${euro(t.open_cents)} wird nicht mehr kassiert. Die Artikel zählen als kostenfrei (Bestand stimmt weiter), die Begründung steht im Protokoll.</p>
        <label class="f">Begründung<input id="twN" placeholder="z. B. Gegner abgereist, nicht erreichbar"></label>
        <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn danger" id="ok">Abschreiben</button></div>`);
      $('c').onclick = closeDialog;
      $('ok').onclick = () => busy($('ok'), async () => {
        try { await api(`tabs/${t.id}/writeoff`, 'POST', { note: $('twN').value }); closeDialog(); done('Abgeschrieben.'); } catch (e) { fail(e); }
      });
    }
  }

  RENDER.veranstaltungen = async (keep = {}) => {
    const showEv = canAny(['veranstaltungen', 'uebernahme']);   // wer nur abrechnen darf, sieht hier nur die Deckel
    const [list, people] = showEv ? await Promise.all([api('events'), api('event-members'), loadArticles()]) : [[], []];
    const canEv = can('veranstaltungen'), canTr = can('uebernahme');
    const filt = keep.filter || {};
    const STATUS = g => {
      const p = [];
      if (g.open_cents) p.push(`<span class="pill a">offen ${euro(g.open_cents)}</span>`);
      if (g.bar_cents) p.push(`<span class="pill g">bar bezahlt ${euro(g.bar_cents)}</span>`);
      if (g.karte_cents) p.push(`<span class="pill g">Karte ${euro(g.karte_cents)}</span>`);
      if (g.transferred_cents) p.push(`<span class="pill b">auf Konten ${euro(g.transferred_cents)}</span>`);
      return p.join(' ') || '<span class="muted s">noch nichts</span>';
    };
    const guestRow = (e, g) => {
      const done = !g.open_cents && g.total_cents > 0;
      const btns = [];   // Bar, Karte und „Mitglied zuordnen“ im Fenster „Abrechnen …“ – eine Zeile bleibt auch am Handy kurz
      if (g.open_cents && (canEv || (!g.member_id && canTr))) btns.push(`<button class="btn small" data-gx="${g.id}" data-ev="${e.id}">Abrechnen …</button>`);
      if (!g.n && canEv && !e.closed_at) btns.push(`<button class="btn small ghost" data-rmg="${g.id}" data-ev="${e.id}" aria-label="Namen entfernen">✕</button>`);
      return `<tr class="${done ? 'paidrow' : ''}" data-status="${g.open_cents ? 'offen' : (g.total_cents ? 'bezahlt' : 'leer')}">
        <td><span class="gname">${esc(g.member_kind ? lastFirst(g.name, g.member_kind) : g.name)}</span> ${g.member_id ? '<span class="pill k-weg">Mitglied</span>' : '<span class="pill a">Gast – kein Konto</span>'}
          ${g.member_id && g.member_name && g.member_name !== g.name ? `<div class="muted s k-weg">→ ${esc(lastFirst(g.member_name, g.member_kind))}</div>` : ''}</td>
        <td class="r">${g.qty}</td><td class="r">${euro(g.total_cents)}</td><td>${STATUS(g)}</td>
        <td class="r ws-nw">${btns.join(' ')}</td></tr>`;
    };
    $('main').innerHTML = `<h2 class="page">Veranstaltungen</h2>
      <p class="lead">Jede Veranstaltung hat eigene Preise und eine Abrechnungsliste: Am Tablet tragen sich die Leute ein, bezahlt wird hier abgehakt.</p>
      ${showEv ? `${canEv ? `<div class="card"><h3>Neue Veranstaltung</h3><div class="row">
        <label class="f fx1-220">Name<input id="evName" placeholder="z. B. Löffelcup 2027"></label>
        <label class="f">Datum<input type="date" id="evDate" value="${today()}"></label>
        <label class="f">Artikel & Preise übernehmen von<select id="evCopy"><option value="">alle Artikel zum Normalpreis</option>${list.map(e => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}</select></label>
        <button class="btn primary" id="evAdd">Anlegen</button></div></div>` : ''}
      <datalist id="peopleList">${people.map(m => `<option value="${esc(m.name)}">`).join('')}</datalist>
      ${list.length ? '' : '<p class="empty">Noch keine Veranstaltung – oben Namen und Datum eintragen und „Anlegen“ tippen.</p>'}
      ${list.map(e => {
        const st = e.closed_at ? '<span class="pill">Kasse abgeschlossen</span>' : e.active ? '<span class="pill a">aktiv – Tablet bucht auf diese Liste</span>' : '<span class="pill b">nicht aktiv</span>';
        const f = filt[e.id] || 'alle';
        const open = e.guests.filter(g => g.open_cents);
        const memberOpen = open.filter(g => g.member_id);
        return `<div class="card" data-evcard="${e.id}"><div class="row" style="justify-content:space-between">
          <h3 class="m0">${esc(e.name)} · ${deDate(e.date)} ${st}</h3>
          ${canEv ? `<div class="row">${e.closed_at ? '' : `<button class="btn small" data-drinks="${e.id}">Artikel & Preise (${e.articles.length})</button>
            ${e.active ? `<button class="btn small" data-off="${e.id}">Deaktivieren</button>` : `<button class="btn small primary" data-on="${e.id}">Aktivieren</button>`}`}
            <button class="btn small" data-close="${e.id}">${e.closed_at ? 'Kasse neu zählen' : 'Kasse zählen & abschließen'}</button>
            ${e.active ? '' : `<button class="btn small danger abgesetzt" data-evdel="${e.id}">Löschen</button>`}</div>` : ''}</div>
        <div class="kpis mt12">
          <div class="kpi"><div class="l">Umsatz</div><div class="v">${euro(e.total_cents)}</div></div>
          <div class="kpi"><div class="l">Bar (gehört in die Kasse)</div><div class="v">${euro(e.bar_cents)}</div>${e.sale_cents ? `<div class="muted s">davon ${euro(e.sale_cents)} ohne Namen</div>` : ''}
            ${e.cash_cents != null ? `<div class="s ${e.cash_cents - e.bar_cents < 0 ? 'neg' : 'muted'}">gezählt ${euro(e.cash_cents)} · Differenz ${euro(e.cash_cents - e.bar_cents)}</div>` : ''}</div>
          <div class="kpi"><div class="l">Mit Karte bezahlt</div><div class="v">${euro(e.karte_cents)}</div></div>
          <div class="kpi"><div class="l">Auf Konten übernommen</div><div class="v">${euro(e.transferred_cents)}</div></div>
          <div class="kpi ${e.open_cents ? 'warn' : ''}"><div class="l">Noch offen</div><div class="v">${euro(e.open_cents)}</div><div class="muted s">${open.length} ${open.length === 1 ? 'Name' : 'Namen'}</div></div>
        </div>
        ${canTr && e.open_cents ? `<div class="banner a" style="display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap">
          <span>${memberOpen.length ? `Kassierer: ${memberOpen.length} ${memberOpen.length === 1 ? 'Mitglied hat' : 'Mitglieder haben'} ${euro(e.open_member_cents)} nicht direkt bezahlt.` : 'Kassierer: Alle Mitglieder sind erledigt.'}${e.open_manual.length ? ` <br><span style="font-weight:400">Nicht übernehmbar (Gast ohne Konto – erst „Mitglied zuordnen“ oder bar kassieren): ${e.open_manual.map(x => esc(x.name) + ' ' + euro(x.open_cents)).join(', ')}</span>` : ''}</span>
          ${memberOpen.length ? `<button class="btn primary" data-transfer="${e.id}">Übernehmen auf Konten (${euro(e.open_member_cents)})</button>` : ''}</div>` : ''}
        <div class="row" style="justify-content:space-between;margin:14px 0 8px">
          <h3 class="m0">Abrechnungsliste <span class="muted s">${e.guests.length} Namen</span></h3>
          <div class="row">
            <div class="seg">${['alle', 'offen', 'bezahlt'].map(k => `<button type="button" class="${f === k ? 'on' : ''}" aria-pressed="${f === k}" data-filt="${k}" data-ev="${e.id}">${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div>
            ${canEv && !e.closed_at ? `<input id="gAdd${e.id}" list="peopleList" placeholder="Name oder Mitglied …" style="min-height:36px;padding:4px 10px;border:1px solid var(--line);border-radius:10px;min-width:220px">
              <button class="btn small" data-addg="${e.id}">+ Hinzufügen</button>` : ''}
          </div></div>
        <div class="scroll evscroll"><table class="tbl kompakt evlist" data-f="${f}"><tr><th>Name</th><th class="r">Stück</th><th class="r">Betrag</th><th>Status</th><th></th></tr>
          ${e.guests.map(g => guestRow(e, g)).join('') || '<tr><td colspan="5" class="muted">Noch niemand auf der Liste – Namen hier hinzufügen oder am Tablet eintragen lassen.</td></tr>'}</table></div>
        ${e.payments.length ? `<details class="mt10"><summary>Zahlungen (${e.payments.length})</summary>
          <table class="tbl mt6"><tr><th>Zeit</th><th>Name</th><th>Art</th><th class="r">Betrag</th><th>abgehakt von</th><th></th></tr>
          ${e.payments.map(p => `<tr><td>${deTime(p.at)}</td><td>${esc(p.member_kind ? lastFirst(p.name, p.member_kind) : p.name)}</td><td>${p.method === 'bar' ? 'bar' : 'Karte'}</td><td class="r">${euro(p.cents)}</td><td>${esc(p.by_user || '')}</td>
            <td class="r">${canEv ? `<button class="btn small ghost" data-unpay="${p.id}" data-ev="${e.id}">Rückgängig</button>` : ''}</td></tr>`).join('')}</table></details>` : ''}
        <details class="mt10"><summary>Verkaufte Artikel (${e.items.reduce((t, i) => t + i.qty, 0)} Stück)</summary>
          <table class="tbl mt6"><tr><th>Artikel</th><th class="r">Menge</th><th class="r">Umsatz</th><th class="r">Verein frei</th></tr>
          ${e.items.map(i => `<tr><td>${esc(i.name)}</td><td class="r">${i.qty}</td><td class="r">${euro(i.total_cents)}</td><td class="r">${i.free_qty || ''}</td></tr>`).join('') || '<tr><td class="muted" colspan="4">Noch nichts gebucht.</td></tr>'}</table></details>
        </div>`;
      }).join('')}` : ''}
      <div id="deckelBox"></div>`;
    if (canAny(['veranstaltungen', 'uebernahme', 'abrechnung', 'export'])) deckelSection($('deckelBox')).catch(e => { if ($('deckelBox')) $('deckelBox').innerHTML = `<div class="banner r">${esc(e.message)}</div>`; });
    const again = () => RENDER.veranstaltungen({ filter: filt });
    if ($('evAdd')) $('evAdd').onclick = () => busy($('evAdd'), async () => { try { await api('events', 'POST', { name: $('evName').value, date: $('evDate').value, copyFrom: $('evCopy').value || null }); toast('Angelegt – jetzt Getränke & Preise prüfen und aktivieren.'); again(); } catch (e) { fail(e); } });
    const H = {}, run = (fn, b) => Promise.resolve(fn(b)).then(r => { if (r !== false) again(); }).catch(fail);
    const act = (sel, fn) => { H[sel] = fn; $('main').querySelectorAll(sel).forEach(b => b.onclick = () => run(fn, b)); };
    act('[data-on]', b => api(`events/${b.dataset.on}/activate`, 'POST', {}));
    act('[data-off]', b => api(`events/${b.dataset.off}/deactivate`, 'POST', {}));
    act('[data-filt]', b => { filt[b.dataset.ev] = b.dataset.filt; });
    act('[data-pay]', async b => {
      const ev = list.find(x => x.id === Number(b.dataset.ev)); const g = ev.guests.find(x => x.id === Number(b.dataset.g));
      const r = await api(`events/${ev.id}/guests/${g.id}/pay`, 'POST', { method: b.dataset.pay });
      toast(`${lastFirst(g.name, g.member_kind)}: ${euro(r.cents)} ${b.dataset.pay === 'bar' ? 'bar' : 'mit Karte'} bezahlt ✓`);
    });
    act('[data-unpay]', async b => {
      if (!await ask('Diese Zahlung zurücknehmen?\n\nDer Betrag ist dann wieder offen.', { ok: 'Zurücknehmen' })) return false;
      await api(`events/${b.dataset.ev}/payments/${b.dataset.unpay}`, 'DELETE');
    });
    act('[data-rmg]', b => api(`events/${b.dataset.ev}/guests/${b.dataset.rmg}`, 'DELETE'));
    const addGuest = async evId => {
      const v = $('gAdd' + evId).value.trim(); if (!v) return false;
      const m = people.find(x => x.name.toLocaleLowerCase('de') === v.toLocaleLowerCase('de'));
      await api(`events/${evId}/guests`, 'POST', m ? { memberId: m.id } : { name: v });
      toast(m ? `${lastFirst(m.name, m.kind)} (Mitglied) hinzugefügt.` : `„${v}“ als Gast hinzugefügt.`);
    };
    act('[data-addg]', b => addGuest(b.dataset.addg));
    $('main').querySelectorAll('input[id^="gAdd"]').forEach(i => i.onkeydown = e => { if (e.key === 'Enter') addGuest(i.id.slice(4)).then(r => { if (r !== false) again(); }).catch(fail); });
    act('[data-link]', async b => {
      const ev = list.find(x => x.id === Number(b.dataset.ev)); const g = ev.guests.find(x => x.id === Number(b.dataset.link));
      const v = await new Promise(res => {
        dialog(`<h2>„${esc(g.name)}“ einem Mitglied zuordnen</h2>
          <p class="muted">Danach kann der offene Betrag auf dessen Konto übernommen werden.</p>
          <label class="f">Mitglied<input id="lnk" list="peopleList" placeholder="Name eingeben …" autocomplete="off"></label>
          <div class="err ta-l" id="lnkErr"></div>
          <div class="btns"><button class="btn ghost" id="lc">Abbrechen</button><button class="btn primary" id="lo">Zuordnen</button></div>`);
        setTimeout(() => $('lnk')?.focus(), 30);
        $('lc').onclick = () => { closeDialog(); res(null); };
        $('lo').onclick = () => {
          const m = people.find(x => x.name.toLocaleLowerCase('de') === $('lnk').value.trim().toLocaleLowerCase('de'));
          if (!m) { formError($('lnkErr'), 'Bitte ein Mitglied aus der Liste wählen.'); return; }
          closeDialog(); res(m);
        };
      });
      if (!v) return false;
      const r = await api(`events/${ev.id}/guests/${g.id}`, 'PUT', { memberId: v.id, name: g.name });
      toast(r.merged ? `„${g.name}“ mit ${r.merged} zusammengeführt.` : `„${g.name}“ → ${v.name} zugeordnet.`);
    });
    /* Abrechnen eines Namens: bar, Karte oder (Gast ohne Konto) einem Mitglied zuordnen – dieselben Abläufe wie bisher */
    $('main').querySelectorAll('[data-gx]').forEach(b => b.onclick = () => {
      const ev = list.find(x => x.id === Number(b.dataset.ev)); const g = ev.guests.find(x => x.id === Number(b.dataset.gx));
      dialog(`<h2>„${esc(g.name)}“ abrechnen</h2><p class="muted">${euro(g.open_cents)} offen bei „${esc(ev.name)}“.</p>
        <div class="btns" style="justify-content:flex-start">${canEv && !cache.nurAnschreiben ? `<button class="btn" data-pay="bar" data-ev="${ev.id}" data-g="${g.id}">Bar bezahlt</button><button class="btn" data-pay="karte" data-ev="${ev.id}" data-g="${g.id}">Karte bezahlt</button>` : ''}
          ${!g.member_id ? `<button class="btn" data-link="${g.id}" data-ev="${ev.id}">Mitglied zuordnen …</button>` : ''}</div>
        <div class="btns"><button class="btn ghost" id="c">Schließen</button></div>`);
      $('c').onclick = closeDialog;
      document.querySelectorAll('#overlay [data-pay], #overlay [data-link]').forEach(x => x.onclick = () => { closeDialog(); run(H[x.dataset.pay ? '[data-pay]' : '[data-link]'], x); });
    });
    act('[data-transfer]', async b => {
      const ev = list.find(x => x.id === Number(b.dataset.transfer));
      const names = ev.guests.filter(g => g.open_cents && g.member_id);
      if (!await ask(`${euro(ev.open_member_cents)} von ${names.length} ${names.length === 1 ? 'Mitglied' : 'Mitgliedern'} auf die Konten übernehmen?\n\n${names.map(g => '• ' + lastFirst(g.name, g.member_kind) + ' ' + euro(g.open_cents)).join('\n')}`)) return false;
      const r = await api(`events/${ev.id}/transfer`, 'POST', {});
      toast(`${r.people} ${r.people === 1 ? 'Person' : 'Personen'} mit ${euro(r.cents)} auf die Konten übernommen.`);
    });
    act('[data-close]', async b => {
      const ev = list.find(x => x.id === Number(b.dataset.close));
      const v = await askText(`${ev.closed_at ? `„${ev.name}“: Kasse neu zählen` : `„${ev.name}“ abschließen`}\nSoll in der Kasse: ${euro(ev.bar_cents)} (Kartenzahlungen ${euro(ev.karte_cents)} sind nicht in der Kasse).\nBitte das Bargeld zählen und eintragen. Leer lassen, wenn nicht getrennt gezählt.`, ev.cash_cents == null ? '' : centsToInput(ev.cash_cents), { ok: ev.closed_at ? 'Speichern' : 'Abschließen', label: 'Gezähltes Bargeld in €' });
      if (v === null) return false;
      await api(`events/${ev.id}/close`, 'POST', { cash_cents: v.trim() ? toCents(v) : null });
      if (ev.closed_at) toast('Gespeichert.');
      else if (ev.open_cents) toast('Abgeschlossen. Offene Beträge können weiter abgehakt bzw. vom Kassierer übernommen werden.');
    });
    act('[data-evdel]', async b => {
      const ev = list.find(x => x.id === Number(b.dataset.evdel));
      if (!await ask(`Veranstaltung „${ev.name}“ (${deDate(ev.date)}) löschen?\n\n${ev.total_cents ? 'Sie verschwindet aus der Liste. Umsatz und Bestand bleiben in den Auswertungen erhalten.' : 'Es wurde noch nichts gebucht – sie wird vollständig gelöscht.'}`)) return false;
      await api(`events/${ev.id}`, 'DELETE');
      toast('Veranstaltung gelöscht.');
    });
    $('main').querySelectorAll('[data-drinks]').forEach(b => b.onclick = () => eventDrinks(list.find(x => x.id === Number(b.dataset.drinks))));
  };

  function eventDrinks(ev) {
    const chosen = new Map(ev.articles.map(a => [a.id, a.price_cents]));
    const arts = cache.articles.slice();
    dialog(`<h2>Artikel bei „${esc(ev.name)}“</h2>
      <p class="muted">Nur angehakte Artikel erscheinen während der Veranstaltung auf dem Tablet – mit dem Preis aus der rechten Spalte.</p>
      <div class="row" style="margin-bottom:8px"><button class="btn small" id="dAll">alle Artikel</button><button class="btn small" id="dNone">keine</button></div>
      <div class="scroll" style="max-height:55vh"><table class="tbl"><tr><th></th><th>Artikel</th><th class="r">Normalpreis</th><th class="r">Preis bei der Veranstaltung</th></tr>
      ${arts.map(a => `<tr class="${a.active ? '' : 'off'}"><td><input type="checkbox" data-d="${a.id}" ${chosen.has(a.id) ? 'checked' : ''}></td><td>${esc(a.name)}${a.active ? '' : ' <span class="muted s">(sonst ausgeblendet)</span>'}</td>
        <td class="r">${euro(a.price_cents)}</td><td class="r"><input class="n" data-p="${a.id}" value="${centsToInput(chosen.has(a.id) ? chosen.get(a.id) : a.price_cents)}" style="width:90px"> €</td></tr>`).join('')}</table></div>
      <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="ok">Speichern</button></div>`, true);
    $('c').onclick = closeDialog;
    $('dAll').onclick = () => $('dialog').querySelectorAll('[data-d]').forEach(x => { x.checked = true; });
    $('dNone').onclick = () => $('dialog').querySelectorAll('[data-d]').forEach(x => { x.checked = false; });
    $('ok').onclick = () => busy($('ok'), async () => {
      const articles = [...$('dialog').querySelectorAll('[data-d]:checked')].map(x => ({
        articleId: Number(x.dataset.d), price_cents: toCents($('dialog').querySelector(`[data-p="${x.dataset.d}"]`).value || '0') }));
      try { await api(`events/${ev.id}/articles`, 'PUT', { articles }); closeDialog(); toast(`${articles.length} Artikel gespeichert.`); RENDER.veranstaltungen(); } catch (e) { fail(e); }
    });
  }

  /* =================== Artikel =================== */
  /* ---------- Artikeldarstellung: eigenes Bild, Symbol oder Kürzel ---------- */
  const artAbbr = n => { const w = String(n || '').replace(/[0-9,.()]+/g, ' ').trim().split(/\s+/).filter(Boolean); return esc(((w[0] || '?')[0] + (w[1] ? w[1][0] : (w[0] || '').slice(1, 2))).toUpperCase()); };
  const artImgUrl = f => 'api/tablet/artikelbild/' + encodeURIComponent(f);
  function artTile(a, cls = '') {
    const inner = a.image ? `<img src="${artImgUrl(a.image)}" alt=""${cls.includes('lg') ? '' : ' loading=lazy'}${cls.includes('lg') ? '' : ' decoding=async'}>` : a.icon && window.ArtIcons && ArtIcons.has(a.icon) ? ArtIcons.svg(a.icon, cls.includes('lg') ? 40 : 20) : artAbbr(a.name);
    const st = !a.image && a.icon && window.ArtIcons && ArtIcons.has(a.icon) ? ` style="${ArtIcons.style(a.icon)}"` : '';
    return `<span class="atile ${cls}${a.image ? ' img' : ''}"${st}>${inner}</span>`;
  }
  /** Bild im Browser quadratisch verkleinern (384 px, eingepasst, transparenter Rand) → WebP oder PNG */
  function shrinkImage(file) {
    return new Promise((resolve, reject) => {
      if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(file.type) && !/\.(png|jpe?g|webp|svg)$/i.test(file.name)) return reject(new Error('Bitte ein Bild als PNG, JPG, WebP oder SVG wählen.'));
      if (file.size > 2 * 1024 * 1024) return reject(new Error('Das Bild ist größer als 2 MB.'));
      const url = URL.createObjectURL(file); const img = new Image();
      img.onload = () => {
        const S = 384, c = document.createElement('canvas'); c.width = S; c.height = S;
        const w = img.naturalWidth || S, h = img.naturalHeight || S, k = Math.min(S / w, S / h);
        const dw = Math.round(w * k), dh = Math.round(h * k);
        const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, (S - dw) / 2, (S - dh) / 2, dw, dh);
        URL.revokeObjectURL(url);
        c.toBlob(b => { if (b && b.type === 'image/webp') resolve(b); else c.toBlob(p => p ? resolve(p) : reject(new Error('Bild konnte nicht verarbeitet werden.')), 'image/png'); }, 'image/webp', 0.9);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Die Datei lässt sich nicht als Bild öffnen.')); };
      img.src = url;
    });
  }

  function articleDialog(a, preset = {}, nested = false) {
    return new Promise(resolve => {
      const x = a || { name: '', category: '', price_cents: 150, crate_size: 20, min_stock: 0, target_stock: 0, track_stock: 1, active: 1, sort: 100, ...preset };
      const cats = [...new Set(cache.articles.map(y => y.category))];
      // Aus dem Beleg-Dialog heraus: eigenes Fenster darüber, damit der Beleg-Dialog erhalten bleibt
      const holder = nested ? document.createElement('div') : null;
      if (nested) { holder.className = 'overlay'; holder.style.zIndex = 30; holder.innerHTML = '<div class="dialog" id="artDlg"></div>'; document.body.appendChild(holder); }
      const box = nested ? holder.querySelector('#artDlg') : $('dialog');
      const html = `<h2>${a ? 'Artikel bearbeiten' : 'Neuer Artikel'}</h2>
        <datalist id="catList">${cats.map(c => `<option>${esc(c)}</option>`).join('')}</datalist>
        <div class="frm"><label class="f w3">Name (so steht er auf dem Tablet)<input name="name" required value="${esc(x.name)}"></label>
          <label class="f w1">Kategorie<input name="category" list="catList" value="${esc(x.category)}" placeholder="z. B. Bier"></label>
          <label class="f w1">Preis €<input name="price" value="${centsToInput(x.price_cents)}" inputmode="decimal"></label>
          <label class="f w1">Einzelartikel je Gebinde<input name="crate_size" value="${x.crate_size}" inputmode="numeric"></label>
          <label class="f w1">Mindestbestand<input name="min_stock" value="${x.min_stock}" inputmode="numeric"></label>
          <label class="f w1">Bestellen bis<input name="target_stock" value="${x.target_stock || ''}" placeholder="2× Mindest" inputmode="numeric"></label></div>
        <p class="muted s" style="margin:6px 0 0">Mindestbestand und „Bestellen bis“ in Einzelartikeln (Flaschen, Tüten, Dosen …).</p>
        <div class="row mt12"><label class="chk"><input type="checkbox" name="track_stock" ${x.track_stock ? 'checked' : ''}> Bestand führen</label>
          <label class="chk"><input type="checkbox" name="active" ${x.active ? 'checked' : ''}> Auf dem Tablet anzeigen</label></div>
        <div class="artlook"><div id="aPrevT"></div><div style="min-width:0">
          <div class="seg" id="aMode">${[['icon', 'Symbol'], ['image', 'Eigenes Bild'], ['none', 'Ohne']].map(([k, l]) => `<button type="button" data-m="${k}">${l}</button>`).join('')}</div>
          <div id="aModeIcon"><div class="icgrid">${(window.ArtIcons ? ArtIcons.groups : []).map(([g, gl]) => `<div class="gl">${esc(gl)}</div>${ArtIcons.list.filter(i => i.group === g).map(i => `<button type="button" data-ic="${i.key}" title="${esc(i.label)}" aria-label="${esc(i.label)}" style="${ArtIcons.style(i.key)}">${ArtIcons.svg(i.key, 22)}</button>`).join('')}`).join('')}</div></div>
          <div id="aModeImage"><div class="imgpick"><label class="btn"><input type="file" id="aImg" accept="image/png,image/jpeg,image/webp,image/svg+xml,.png,.jpg,.jpeg,.webp,.svg" hidden>Bild wählen …</label><span class="muted s" id="aImgName"></span></div>
            <p class="muted s m-8-0-0">PNG, JPG, WebP oder SVG, höchstens 2 MB. Wird automatisch quadratisch auf 384 × 384 Pixel verkleinert. Am besten ein Logo oder Foto auf hellem oder transparentem Hintergrund.</p></div>
          <div id="aModeNone"><p class="muted s m0">Am Tablet steht dann ein Kürzel aus dem Namen in der Kachel.</p></div>
        </div></div>
        <div class="err ta-l" id="aErr"></div>
        ${a && !nested ? '<div class="dz"><button class="btn ghost danger" data-a="delete">Löschen</button></div>' : ''}
        <div class="btns"><button class="btn ghost" data-a="cancel">Abbrechen</button><button class="btn primary" data-a="save">Speichern</button></div>`;
      if (nested) box.innerHTML = html; else dialog(html);
      const done = v => { if (nested) holder.remove(); else closeDialog(); resolve(v); };
      // Darstellung am Tablet: Symbol / eigenes Bild / ohne
      const look = { mode: x.image ? 'image' : x.icon ? 'icon' : (a ? 'none' : 'icon'), icon: x.icon || null, blob: null, previewUrl: null };
      const q = sel => box.querySelector(sel);
      const drawLook = () => {
        q('#aMode').querySelectorAll('[data-m]').forEach(b => b.classList.toggle('on', b.dataset.m === look.mode));
        ['Icon', 'Image', 'None'].forEach(k => q('#aMode' + k).classList.toggle('hidden', look.mode !== k.toLowerCase()));
        q('.icgrid').querySelectorAll('[data-ic]').forEach(b => b.classList.toggle('on', b.dataset.ic === look.icon));
        const nm = q('[name=name]').value;
        const t = look.mode === 'image' ? (look.previewUrl ? `<span class="atile lg"><img src="${look.previewUrl}" alt=""></span>` : x.image ? artTile({ image: x.image }, 'lg') : `<span class="atile lg">${artAbbr(nm)}</span>`)
          : look.mode === 'icon' && look.icon ? artTile({ icon: look.icon }, 'lg') : `<span class="atile lg">${artAbbr(nm)}</span>`;
        q('#aPrevT').innerHTML = t;
      };
      drawLook();
      q('[name=name]').addEventListener('input', drawLook);
      q('#aMode').addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (!b) return; look.mode = b.dataset.m; drawLook(); });
      q('.icgrid').addEventListener('click', e => { const b = e.target.closest('[data-ic]'); if (!b) return; look.icon = b.dataset.ic; drawLook(); });
      q('#aImg').addEventListener('change', async () => {
        const f = q('#aImg').files[0]; if (!f) return;
        q('#aErr').textContent = '';
        try { look.blob = await shrinkImage(f); if (look.previewUrl) URL.revokeObjectURL(look.previewUrl); look.previewUrl = URL.createObjectURL(look.blob); q('#aImgName').textContent = f.name; drawLook(); }
        catch (err) { look.blob = null; formError(q('#aErr'), err.message); q('#aImg').value = ''; }
      });
      box.onclick = async e => {
        const b = e.target.closest('[data-a]'); if (!b) return;
        if (b.dataset.a === 'cancel') return done(null);
        if (b.dataset.a === 'delete') {
          if (!await ask(`„${a.name}“ löschen?\n\nDer Artikel verschwindet aus allen Listen und vom Tablet. Wurde er schon verkauft oder geliefert, bleiben diese alten Buchungen für Bestand und Abrechnung erhalten.`)) return;
          try { await api('articles/' + a.id, 'DELETE'); await loadArticles(); toast('Artikel gelöscht.'); done(a.id); } catch (err) { formError(box.querySelector('#aErr'), err.message); }
          return;
        }
        const f = n => box.querySelector(`[name=${n}]`);
        const body = { name: f('name').value, category: f('category').value, price_cents: toCents(f('price').value || '0'), crate_size: Number(f('crate_size').value),
          min_stock: Number(f('min_stock').value) || 0, target_stock: Number(f('target_stock').value) || 0, track_stock: f('track_stock').checked, active: f('active').checked,
          icon: look.mode === 'icon' ? look.icon : look.mode === 'none' ? null : (look.icon || null) };
        if (look.mode === 'image' && !look.blob && !x.image) { formError(box.querySelector('#aErr'), 'Bitte ein Bild wählen – oder „Symbol“ bzw. „Ohne“.'); return; }
        try {
          const r = a ? await api('articles/' + a.id, 'PUT', body) : await api('articles', 'POST', body);
          const id = a ? a.id : r.id;
          if (look.mode === 'image' && look.blob) {
            const up = await fetch(`api/admin/articles/${id}/image`, { method: 'PUT', body: look.blob, headers: { 'Content-Type': look.blob.type || 'application/octet-stream', 'X-Clubwerk': '1' } });
            const d = await up.json().catch(() => ({}));
            if (!up.ok) throw new Error(d.error || 'Bild konnte nicht gespeichert werden.');
          } else if (look.mode !== 'image' && x.image) await api(`articles/${id}/image`, 'DELETE');
          await loadArticles();
          toast('Artikel gespeichert.');
          done(a ? a.id : r.id);
        } catch (err) { formError(box.querySelector('#aErr'), err.message); }
      };
    });
  }

  RENDER.artikel = async () => {
    await loadArticles();
    $('main').innerHTML = `<h2 class="page">Artikel</h2>
      <p class="lead">Die <b>Kategorie</b> fasst Artikel in der Abrechnung zusammen. Ihre Reihenfolge stellst du unter Verkauf › Einstellungen ein.</p>
      <div class="toolbar"><button class="btn primary" id="new">+ Neuer Artikel</button>
        <button class="btn ghost" id="aImp">Import …</button><a class="btn ghost" href="api/admin/articles/export.xlsx">Excel</a></div>
      <div class="scroll"><table class="tbl kompakt"><tr><th>Artikel</th><th>Kategorie</th><th class="r">Preis</th><th class="r hide-md">Gebinde</th><th class="r">Bestand</th><th class="r hide-md">Mindest</th><th class="r hide-md">bestellen bis</th><th>Status</th><th></th></tr>
      ${cache.articles.map(a => `<tr class="${a.active ? '' : 'off'}"><td><span class="art">${artTile(a)}<span>${esc(a.name)}</span></span></td><td>${esc(a.category)}</td><td class="r">${euro(a.price_cents)}</td><td class="r hide-md">${a.crate_size}</td>
        <td class="r k-lbl">${a.track_stock ? num(a.stock) : ''}</td><td class="r hide-md">${a.track_stock ? num(a.min_stock) : ''}</td><td class="r hide-md">${a.track_stock && a.target_stock ? num(a.target_stock) : ''}</td><td>${a.active ? '<span class="pill g">aktiv</span>' : '<span class="pill">ausgeblendet</span>'}</td>
        <td class="r"><button class="btn small" data-e="${a.id}">Bearbeiten</button></td></tr>`).join('')}</table></div>${cache.articles.length ? '' : '<p class="empty">Noch keine Artikel – oben „+ Neuer Artikel“ anlegen oder mit „Import …“ aus Excel einlesen.</p>'}`;
    $('new').onclick = async () => { if (await articleDialog(null)) RENDER.artikel(); };
    $('aImp').onclick = () => {
      dialog(`<h2>Artikel aus Excel importieren</h2>
        <p class="muted">Spalten <b>Artikel</b>, <b>Kategorie</b>, <b>Preis</b>, optional <b>ID</b>, <b>Gebinde</b>, <b>Bestand führen</b>, <b>Mindestbestand</b>, <b>Bestellen bis</b>, <b>Aktiv</b>.
          Erkannt wird ein vorhandener Artikel an seiner <b>ID</b> (Spalte aus „Als Excel herunterladen“), sonst am Namen. Neue Artikel bekommen immer eine neue ID – IDs werden nie doppelt vergeben.
          Weicht ein vorhandener Artikel ab, entscheidest du je Artikel, welche Fassung gilt.</p>
        <label class="f">Datei<input type="file" id="aFile" accept=".xlsx"></label>
        <div id="aPrev"></div>
        <label class="chk hidden mt10" id="aHideL"><input type="checkbox" id="aHide"> <span id="aHideT"></span></label>
        <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="ok" disabled>Übernehmen</button></div>`, true);
      $('c').onclick = closeDialog;
      let last = null; const choice = new Map();   // Artikel-ID → 'datei' | 'bestand'
      const send = async commit => {
        const take = [...choice].filter(([, v]) => v === 'datei').map(([k]) => k).join(',');
        const r = await fetch('api/admin/articles/import-excel' + (commit ? '?commit=1&take=' + take + ($('aHide').checked ? '&hideOthers=1' : '') : ''), { method: 'POST', body: $('aFile').files[0],
          headers: { 'Content-Type': 'application/octet-stream', 'X-Clubwerk': '1' } });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || 'Import fehlgeschlagen');
        return d;
      };
      const F = { name: 'Name', category: 'Kategorie', price_cents: 'Preis', crate_size: 'Gebinde', track_stock: 'Bestand führen', min_stock: 'Mindest', target_stock: 'Bestellen bis', active: 'Aktiv' };
      const fmt = (k, v) => k === 'price_cents' ? euro(v) : (k === 'track_stock' || k === 'active') ? (v ? 'ja' : 'nein') : esc(String(v));
      const open = () => last.rows.filter(r => r.status === 'ändern' && !choice.has(r.id)).length;
      const draw = () => {
        const d = last;
        const ch = d.rows.filter(r => r.status === 'ändern');
        $('aPrev').innerHTML = `<p><b>${d.newCount}</b> neu · <b>${ch.length}</b> vorhanden mit Abweichungen · ${d.rows.filter(r => r.status === 'unverändert').length} unverändert · ${d.rows.filter(r => !['neu', 'ändern', 'unverändert'].includes(r.status)).length} übersprungen</p>
          ${ch.length ? `<div class="impdecide"><div class="row" style="align-items:center;justify-content:space-between;margin:0 0 8px"><b>Vorhandene Artikel – welche Fassung soll gelten?</b>
            <span class="row" style="gap:8px"><button class="btn small" data-all="bestand">Überall Bestand behalten</button><button class="btn small" data-all="datei">Überall Datei übernehmen</button></span></div>
            ${ch.map(r => `<div class="impcard ${choice.has(r.id) ? 'done' : ''}"><div class="impname"><b>${esc(r.current.name)}</b> <span class="muted s">ID ${r.id} · erkannt an ${r.match === 'id' ? 'der ID' : 'dem Namen'}</span></div>
              <table class="tbl"><tr><th></th>${r.diff.map(k => `<th>${F[k]}</th>`).join('')}</tr>
                <tr><td class="muted">Bestand</td>${r.diff.map(k => `<td>${fmt(k, r.current[k])}</td>`).join('')}</tr>
                <tr><td class="muted">Datei</td>${r.diff.map(k => `<td><b>${fmt(k, r[k])}</b></td>`).join('')}</tr></table>
              <div class="seg" role="radiogroup" aria-label="Fassung für ${esc(r.current.name)}"><button type="button" data-pick="${r.id}" data-v="bestand" class="${choice.get(r.id) === 'bestand' ? 'on' : ''}">Bestand behalten</button><button type="button" data-pick="${r.id}" data-v="datei" class="${choice.get(r.id) === 'datei' ? 'on' : ''}">Aus Datei übernehmen</button></div></div>`).join('')}</div>` : ''}
          <details class="mt10"><summary class="muted">Alle Zeilen der Datei anzeigen</summary>
          <div class="scroll" style="max-height:240px"><table class="tbl"><tr><th class="r">Zeile</th><th>Artikel</th><th>Kategorie</th><th class="r">Preis</th><th>Status</th></tr>
            ${d.rows.map(r => `<tr class="${r.status === 'neu' || r.status === 'ändern' ? '' : 'off'}"><td class="r">${r.line}</td><td>${esc(r.name)}${r.id ? ` <span class="muted s">ID ${r.id}</span>` : ''}</td><td>${esc(r.category)}</td><td class="r">${Number.isFinite(r.price_cents) ? euro(r.price_cents) : '–'}</td>
              <td>${r.status === 'neu' ? '<span class="pill g">neu</span>' : r.status === 'ändern' ? '<span class="pill b">abweichend</span>' : esc(r.status)}</td></tr>`).join('')}</table></div></details>`;
        $('aHideL').classList.toggle('hidden', !d.others.length);
        $('aHideT').textContent = `Artikel, die nicht in der Datei stehen, ausblenden (${d.others.length}: ${d.others.slice(0, 6).join(', ')}${d.others.length > 6 ? ' …' : ''})`;
        const n = open();
        $('ok').disabled = n > 0 || !(d.newCount + ch.length + d.others.length);
        $('ok').textContent = n ? `Noch ${n} Artikel entscheiden` : 'Übernehmen';
      };
      $('aPrev').onclick = e => {
        const p = e.target.closest('[data-pick]'), all = e.target.closest('[data-all]');
        if (p) choice.set(Number(p.dataset.pick), p.dataset.v);
        if (all) last.rows.filter(r => r.status === 'ändern').forEach(r => choice.set(r.id, all.dataset.all));
        if (p || all) draw();
      };
      $('aFile').onchange = async () => {
        $('ok').disabled = true; choice.clear();
        try { last = await send(false); draw(); } catch (e) { $('aPrev').innerHTML = `<div class="banner r">${esc(e.message)}</div>`; }
      };
      $('ok').onclick = () => busy($('ok'), async () => {
        if (open()) return;
        try { const d = await send(true); closeDialog(); toast(`${d.newCount} neu, ${d.takenCount || 0} aus der Datei übernommen, ${d.changeCount - (d.takenCount || 0)} unverändert gelassen.`); RENDER.artikel(); } catch (e) { fail(e); }
      });
    };
    $('main').querySelectorAll('[data-e]').forEach(b => b.onclick = async () => {
      if (await articleDialog(cache.articles.find(a => a.id === Number(b.dataset.e)))) RENDER.artikel();
    });
  };

  /* =================== Verkauf › Einstellungen =================== */
  /* Karten nach 3.1: Grundregeln (Kategorien, Zuordnungen) · Tablet („Gerade oft hier“) · Einstellungen übertragen – jede Karte nur mit dem Recht, das der Server dafür verlangt */
  RENDER.vkeinst = async () => {
    const mayTop = can('einstellungen'), mayMap = can('lieferungen'), mayCat = can('artikel');
    const [st, map, cats] = await Promise.all([api('settings'), mayMap ? api('supplier-map') : null, mayCat ? api('categories') : null]);
    $('main').innerHTML = `<h2 class="page">Einstellungen</h2><p class="lead">Regeln für Artikel, Lieferungen und die Startseite am Tablet.</p>
      ${mayCat ? '<div class="card" id="vkCat"></div>' : ''}
      ${mayMap ? '<div class="card" id="vkMap"></div>' : ''}
      ${mayTop ? `<div class="card" id="vkTop"><h3>Gerade oft hier am Tablet</h3>
        <div class="row"><label class="f fx1-200">Wie viele Namen (0 = ausblenden)<input id="topN" class="n" value="${st.topN}" inputmode="numeric"></label>
          <label class="f fx1-200">Zeitraum (Tage)<input id="topDays" class="n" value="${st.topDays}" inputmode="numeric"></label></div>
        <p class="muted s">Oben auf der Startseite stehen die Mitglieder mit den meisten Buchungen im Zeitraum – alphabetisch, damit niemand eine Rangliste sieht. Tablets übernehmen die Änderung innerhalb einer Minute.</p>
        <div class="btns"><button class="btn primary" id="saveTop">Speichern</button></div></div>` : ''}
      ${mayTop ? `<div class="card" id="vkKasse"><h3>Kassenpflicht und „Nur anschreiben“</h3>
        <div class="banner a" style="display:block;text-align:left">Wer Bar- oder Kartenzahlungen elektronisch erfasst, betreibt nach heutigem Stand sehr wahrscheinlich ein Kassensystem im Sinne von § 146a AO. Dafür sind eine zertifizierte technische Sicherheitseinrichtung (TSE), Belege und eine Meldung beim Finanzamt nötig – Clubwerk bringt keine TSE mit. Wer das nicht möchte, schaltet „Nur anschreiben“ ein und kassiert bar über eine offene Ladenkasse. Bitte mit dem Steuerberater klären, was für euren Verein gilt; das ist keine Rechtsberatung.</div>
        <label class="chk" style="margin-top:12px"><input type="checkbox" id="nurAn" ${st.nurAnschreiben ? 'checked' : ''}> Nur anschreiben (ohne Bar- und Kartenwege)</label>
        <p class="muted s">Eingeschaltet gibt es am Tablet keinen Barverkauf, keine Gast-Zahlung, keine Bar- oder Kartenzahlung für Deckel und Veranstaltungslisten – auch die Verwaltung lehnt sie ab. Angeschriebenes wird weiter über die Konten abgerechnet. Standard: aus.</p>
        <div class="btns"><button class="btn primary" id="saveKasse">Speichern</button></div></div>` : ''}
      ${mayTop ? '<div id="vkFunc"></div>' : ''}`;
    if (mayCat) {
      const el = $('vkCat'); let list = cats.map(c => ({ name: c.category, n: c.n, act: c.act }));
      const draw = () => {
        el.innerHTML = `<h3>Reihenfolge der Kategorien</h3>
          <p class="muted s mt0">So erscheinen die Kategorien am Tablet (von oben links nach unten rechts) und in Bestand, Abrechnung und Exporten. Die Artikel innerhalb einer Kategorie stehen alphabetisch.</p>
          ${list.length ? `<table class="tbl kompakt" id="coTbl">${list.map((c, i) => `<tr><td>${i + 1}. <b>${esc(c.name)}</b> <span class="muted s">${c.n} Artikel${c.act < c.n ? `, ${c.n - c.act} ausgeblendet` : ''}</span></td>
            <td class="r ws-nw"><button class="btn small" data-up="${i}" ${i ? '' : 'disabled'} aria-label="nach oben" style="width:46px;justify-content:center">▲</button>
              <button class="btn small" data-dn="${i}" ${i < list.length - 1 ? '' : 'disabled'} aria-label="nach unten" style="width:46px;justify-content:center">▼</button></td></tr>`).join('')}</table>`
            : '<p class="empty">Noch keine Artikel – die Kategorien entstehen mit dem ersten Artikel.</p>'}
          <div class="btns"><button class="btn ghost mr-auto" id="coAlpha">Alphabetisch</button><button class="btn primary" id="coSave" ${list.length ? '' : 'disabled'}>Speichern</button></div>`;
        el.querySelectorAll('[data-up]').forEach(b => b.onclick = () => { const i = +b.dataset.up; [list[i - 1], list[i]] = [list[i], list[i - 1]]; draw(); });
        el.querySelectorAll('[data-dn]').forEach(b => b.onclick = () => { const i = +b.dataset.dn; [list[i + 1], list[i]] = [list[i], list[i + 1]]; draw(); });
        $('coAlpha').onclick = () => { list.sort((a, b) => a.name.localeCompare(b.name, 'de', { sensitivity: 'base' })); draw(); };
        $('coSave').onclick = () => busy($('coSave'), async () => {
          try { await api('categories/order', 'PUT', { order: list.map(c => c.name) }); toast('Reihenfolge gespeichert – Tablets übernehmen sie beim nächsten Laden.'); } catch (e) { fail(e); }
        });
      };
      draw();
    }
    if (mayMap) {
      $('vkMap').innerHTML = `<h3>Gemerkte Zuordnungen von Lieferanten-Artikeln</h3>
        <p class="muted s mt0">Clubwerk merkt sich, welcher Artikel auf dem Beleg zu welchem Artikel in der App gehört. „Vergessen“ löscht nur die Zuordnung.</p>
        ${map.length ? `<div class="scroll"><table class="tbl kompakt"><tr><th>Lieferant</th><th>Art.-Nr.</th><th>Text auf dem Beleg</th><th>Artikel in der App</th><th class="r">Gebinde</th><th></th></tr>
          ${map.map(m => `<tr><td>${esc(m.supplier)}</td><td>${/^lidl:/.test(m.art_no) ? '' : esc(m.art_no)}</td><td class="k-weg">${esc(m.text || '')}</td><td>${m.article_id ? esc(m.article) : '<span class="muted">ignoriert</span>'}</td><td class="r k-lbl">${m.pack_size}</td>
            <td class="r"><button class="btn small ghost" data-sup="${esc(m.supplier)}" data-no="${esc(m.art_no)}">Vergessen</button></td></tr>`).join('')}</table></div>` : '<p class="empty">Noch keine – entsteht automatisch beim ersten Rechnungs-Upload unter Lager › Lieferungen.</p>'}`;
      $('vkMap').querySelectorAll('[data-sup]').forEach(b => b.onclick = async () => {
        await api('supplier-map', 'DELETE', { supplier: b.dataset.sup, artNo: b.dataset.no }).catch(fail); RENDER.vkeinst();
      });
    }
    if (mayTop) {
      $('saveTop').onclick = async () => {
        try { await api('settings', 'PUT', { topN: $('topN').value, topDays: $('topDays').value }); toast('Gespeichert.'); } catch (e) { fail(e); }
      };
      $('saveKasse').onclick = () => busy($('saveKasse'), async () => {
        try { await api('settings', 'PUT', { nurAnschreiben: $('nurAn').checked }); cache.nurAnschreiben = $('nurAn').checked; toast('Gespeichert – Tablets übernehmen die Änderung innerhalb einer Minute.'); } catch (e) { fail(e); }
      });
      funcBox($('vkFunc'), 'getraenke', 'Verkauf', () => RENDER.vkeinst().catch(fail));
    }
  };

  /* =================== Konten =================== */
  RENDER.konten = async () => {
    await loadMembers();
    const pending = cache.members.filter(m => m.pending);
    const others = cache.members.filter(m => !m.pending && isPerson(m.kind));
    const mvOn = (cache.modules || []).includes('mitglieder');   // dann entstehen Mitglieder nur in der Mitgliederverwaltung
    // Diese Saison nicht da: kein Buchen, kein Eintrag auf einer Veranstaltungsliste seit Saisonbeginn
    // (nur Mitglieder, die schon länger als 60 Tage angelegt sind – sonst stünde nach einem Import jeder hier)
    const cutoff = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10);
    const absent = others.filter(m => m.active && (!m.last_seen || m.last_seen.slice(0, 10) < cache.seasonStart) && m.created_at.slice(0, 10) < cutoff);
    const absentOpen = m => m.balance_cents || m.eventOpen_cents;
    const asKonten = Boolean(groupOf('konten'));
    $('main').innerHTML = `<h2 class="page">${asKonten ? 'Konten & PINs' : 'Mitglieder & Konten'}</h2>
      <p class="lead">${asKonten ? 'Konten für den Verkauf am Tablet: offene Beträge, PINs, Mannschaften, Sonderkonten. Neue Einträge vom Tablet bestätigst du hier.' : 'Neue Mitglieder tragen sich am Tablet selbst ein. Hier bestätigst du den Eintrag oder führst ihn mit einem vorhandenen Konto zusammen.'}</p>
      ${pending.length ? `<div class="card warnbox"><h3>Neu am Tablet eingetragen – bitte prüfen (${pending.length})</h3>
        <table class="tbl"><tr><th>Name (anpassbar)</th><th>eingetragen</th><th class="r">Buchungen</th><th></th></tr>
        ${pending.map(m => `<tr><td><input data-pn="${m.id}" value="${esc(m.name)}" style="min-width:220px"></td><td>${deTime(m.created_at)}</td><td class="r">${m.bookings}</td>
          <td class="r"><button class="btn small primary" data-ok="${m.id}">${mvOn ? 'Als „Kein Mitglied“ bestätigen' : 'Bestätigen'}</button>
            <button class="btn small" data-merge="${m.id}">Ist schon Mitglied …</button>
            ${m.bookings ? '' : `<button class="btn small danger" data-rm="${m.id}">Löschen</button>`}</td></tr>`).join('')}</table></div>` : ''}
      ${absent.length ? `<div class="card warnbox">
        <div class="row" style="justify-content:space-between;align-items:center"><h3 class="m0">Diese Saison nicht da (${absent.length})</h3>
          <button class="btn" id="abShow">${cache.showAbsent ? 'Liste zuklappen' : 'Liste anzeigen'}</button></div>
        ${cache.showAbsent ? `<p class="muted" style="margin:10px 0">Seit Saisonbeginn (${deDate(cache.seasonStart)}) nichts gebucht und auf keiner Veranstaltungsliste. „Entfernen“ löscht Mitglieder ohne jede Buchung; wer früher schon gebucht hat, wird nur ausgeblendet (die alten Abrechnungen bleiben erhalten, „Bearbeiten“ holt ihn zurück).</p>
          <table class="tbl kompakt"><tr><th>Name</th><th>zuletzt da</th><th>angelegt</th><th class="r">offen</th><th></th></tr>
          ${absent.map(m => `<tr><td>${pName(m)}</td><td>${m.last_seen ? deDate(m.last_seen.slice(0, 10)) : '<span class="muted">nie</span>'}</td><td>${deDate(m.created_at.slice(0, 10))}</td>
            <td class="r">${absentOpen(m) ? euro((m.balance_cents || 0) + (m.eventOpen_cents || 0)) : ''}</td>
            <td class="r">${absentOpen(m) ? '<span class="muted s">erst abrechnen</span>' : `<button class="btn small danger" data-abrm="${m.id}">${m.bookings ? 'Ausblenden' : 'Entfernen'}</button>`}</td></tr>`).join('')}</table>
          ${absent.some(m => !absentOpen(m)) ? `<div class="dz"><button class="btn danger" id="abAll">Alle ${absent.filter(m => !absentOpen(m)).length} entfernen</button></div>` : ''}` : ''}</div>` : ''}
      <div class="toolbar"><button class="btn primary" id="mNew">${asKonten ? '+ Neues Konto' : '+ Neues Mitglied'}</button><button class="btn ghost" id="mXls">Import …</button><button class="btn ghost" id="mImp">Liste einfügen …</button></div>
      <div class="kpis">${(() => { const vis = cache.members.filter(m => !m.pending && m.active);
        const open = vis.reduce((a, m) => a + (m.balance_cents || 0), 0);
        return [['Aktive Mitglieder', vis.filter(m => m.kind === 'mitglied').length], ['Mannschaften & Gruppen', vis.filter(m => m.kind === 'mannschaft').length],
          ['Mit PIN geschützt', vis.filter(m => m.hasPin).length], ['Offen auf Konten', euro(open)]].map(([l, v]) => `<div class="kpi"><div class="l">${l}</div><div class="v">${v}</div></div>`).join(''); })()}</div>
      <div class="filterbar"><label class="search"><span aria-hidden="true">${icon('suche', 16)}</span><input id="mSearch" placeholder="Name suchen" aria-label="Name suchen"></label>
        <div class="chips" id="mFilter" role="group" aria-label="Filter">${[['alle', 'Alle'], ['mitglied', 'Mitglieder'], ['nichtmitglied', 'Kein Mitglied'], ['mannschaft', 'Mannschaften'], ['sonder', 'Sonderkonten'], ['offen', 'Mit offenem Betrag'], ['aus', 'Ausgeblendet']]
          .filter(([k]) => (k !== 'sonder' || (cache.modules || []).includes('getraenke')) && (k !== 'nichtmitglied' || cache.members.some(m => m.kind === 'nichtmitglied' && !m.pending))).map(([k, l]) => `<button type="button" data-f="${k}" class="${(cache.mFilter || 'alle') === k ? 'on' : ''}" aria-pressed="${(cache.mFilter || 'alle') === k}">${l}<span class="cnt" data-cnt="${k}"></span></button>`).join('')}</div></div>
      <div class="mlayout"><div class="mlist"><div class="scroll"><table class="tbl sel kompakt" id="mTbl"></table></div><p class="empty hidden" id="mEmpty"></p></div><div class="mcol card"><aside class="mdetail" id="mDetail"></aside></div></div>`;
    const showAll = (cache.modules || []).includes('getraenke');
    const base = cache.members.filter(m => !m.pending && (showAll || (m.kind !== 'verein' && m.kind !== 'gast')));
    const FILTER = {
      alle: m => m.active, mitglied: m => m.active && m.kind === 'mitglied', nichtmitglied: m => m.active && m.kind === 'nichtmitglied', mannschaft: m => m.active && m.kind === 'mannschaft',
      sonder: m => m.active && (m.kind === 'verein' || m.kind === 'gast'), offen: m => (m.balance_cents || 0) > 0, aus: m => !m.active,
    };
    const ini = m => esc(initials(m.name));
    const pinPill = m => m.hasPin ? `<span class="pill g">${m.kind === 'mannschaft' ? 'vom Vorstand' : 'gesetzt'}</span>${m.pinLocked ? ' <span class="pill r">gesperrt</span>' : ''}${m.offen ? ' <span class="pill a" title="Andere dürfen für dieses Mitglied ohne PIN buchen">Buchen ohne PIN erlaubt</span>' : ''}` : m.kind === 'mannschaft' ? '<span class="pill r">fehlt</span>' : '<span class="muted s">ohne</span>';
    klebend($('mDetail'));
    // Detailkarte rechts neben der Liste; bei schmalen Fenstern (≤ 1100 px) als Dialog, damit die Liste nicht springt
    const narrow = () => window.matchMedia('(max-width: 1100px)').matches;
    const detail = asDialog => {
      const m = cache.members.find(x => x.id === cache.mSel);
      const el = $('mDetail');
      el.classList.toggle('empty', !m);
      if (!m) { el.innerHTML = `<div class="mempty"><span class="mi">${icon('konten', 22)}</span><b>Mitglied auswählen</b><span class="muted s">Klick auf einen Namen zeigt hier Konto, PIN und Aktionen.</span></div>`; return; }
      const html = `<div class="mhead"><span class="av lg">${ini(m)}</span><div style="min-width:0"><h3>${pName(m)}</h3><div class="row" style="gap:6px"><span class="pill">${KIND[m.kind]}</span>${m.active ? '<span class="pill g">aktiv</span>' : '<span class="pill">ausgeblendet</span>'}</div></div></div>
        <dl class="facts">
          <div><dt>Offen</dt><dd class="${m.balance_cents > 0 ? 'neg' : ''}">${euro(m.balance_cents || 0)}</dd></div>
          ${m.eventOpen_cents ? `<div><dt>Veranstaltungen offen</dt><dd>${euro(m.eventOpen_cents)}</dd></div>` : ''}
          <div><dt>PIN</dt><dd>${pinPill(m)}${pinInfo(m)}</dd></div>
          <div><dt>Zuletzt da</dt><dd>${m.last_seen ? deDate(m.last_seen.slice(0, 10)) : '<span class="muted">noch nie</span>'}</dd></div>
          <div><dt>Buchungen gesamt</dt><dd>${m.bookings || 0}</dd></div>
          <div><dt>Angelegt</dt><dd>${m.created_at ? deDate(m.created_at.slice(0, 10)) : ''}</dd></div>
        </dl>
        <div class="mact">${can('buchungen') ? `<button class="btn" data-log="${m.id}">Buchungen</button>` : ''}<button class="btn primary" data-ed="${m.id}">Bearbeiten</button>
          ${m.hasPin && m.kind !== 'mannschaft' ? `<button class="btn ghost" data-pin="${m.id}">PIN zurücksetzen</button>` : ''}</div>`;
      if (asDialog) {
        dialog(`<div class="mdetail" style="position:static;padding:0">${html}</div><div class="btns"><button class="btn ghost" id="mdClose">Schließen</button></div>`);
        $('mdClose').onclick = closeDialog;
        $('dialog').onclick = e => { if (e.target.closest('[data-ed],[data-pin],[data-log]')) { closeDialog(); $('main').onclick(e); } };   // Aktionen laufen über die Seite
      } else el.innerHTML = html;
    };
    const draw = () => {
      const q = $('mSearch').value.trim().toLowerCase();
      const f = FILTER[cache.mFilter || 'alle'] || FILTER.alle;
      const match = m => !q || m.name.toLowerCase().includes(q) || lastFirst(m.name, m.kind).toLowerCase().includes(q);
      Object.keys(FILTER).forEach(k => { const c = $('main').querySelector(`[data-cnt="${k}"]`); if (c) c.textContent = base.filter(m => FILTER[k](m) && match(m)).length; });
      const rows = base.filter(m => f(m) && match(m));
      if (cache.mSel && !rows.some(m => m.id === cache.mSel)) cache.mSel = null;   // Karte zeigt nie ein Konto, das nach Suche oder Filter nicht in der Liste steht
      $('mTbl').innerHTML = `<tr><th>Name</th><th>Typ</th><th>PIN</th><th>Zuletzt da</th><th class="r">Offen</th></tr>` +
        (rows.length ? rows.map(m => `<tr data-sel="${m.id}" class="${m.active ? '' : 'off'} ${cache.mSel === m.id ? 'on' : ''}" tabindex="0"><td><span class="who"><span class="av">${ini(m)}</span><b>${pName(m)}</b></span></td><td class="nw">${KIND[m.kind]}</td>
          <td>${pinPill(m)}</td><td class="k-weg">${m.last_seen ? deDate(m.last_seen.slice(0, 10)) : ''}</td><td class="r k-lbl">${m.balance_cents ? euro(m.balance_cents) : ''}</td></tr>`).join('') : '');
      $('mTbl').classList.toggle('hidden', !rows.length);
      $('mEmpty').classList.toggle('hidden', !!rows.length);
      $('mEmpty').textContent = base.length ? 'Keine Treffer – Suche oder Filter ändern.' : (asKonten ? 'Noch keine Konten – oben „+ Neues Konto“ anlegen.' : 'Noch keine Mitglieder – oben „+ Neues Mitglied“ anlegen.');
      detail();
    };
    draw();
    $('mSearch').oninput = draw;
    $('mFilter').onclick = e => { const b = e.target.closest('[data-f]'); if (!b) return; cache.mFilter = b.dataset.f; $('mFilter').querySelectorAll('[data-f]').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); }); draw(); };
    const pick = tr => { cache.mSel = Number(tr.dataset.sel); $('mTbl').querySelectorAll('tr[data-sel]').forEach(x => x.classList.toggle('on', x === tr)); detail(narrow()); };
    $('mTbl').onclick = e => { const tr = e.target.closest('tr[data-sel]'); if (tr) pick(tr); };
    $('mTbl').onkeydown = e => { const tr = e.target.closest('tr[data-sel]'); if (tr && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pick(tr); } };
    if ($('abShow')) $('abShow').onclick = () => { cache.showAbsent = !cache.showAbsent; RENDER.konten(); };
    const removeAbsent = async (ids, text, ok) => {
      if (!await ask(text, { ok })) return;
      try {
        const r = await api('members/remove-inactive', 'POST', { ids });
        toast([r.deleted && `${r.deleted} gelöscht`, r.hidden && `${r.hidden} ausgeblendet`, r.skipped.length && `${r.skipped.length} übersprungen`].filter(Boolean).join(', ') || 'Nichts geändert.');
        refreshBadges(); RENDER.konten();
      } catch (e) { fail(e); }
    };
    if ($('abAll')) $('abAll').onclick = () => { const ids = absent.filter(m => !absentOpen(m)).map(m => m.id);
      removeAbsent(ids, `${ids.length} Mitglieder entfernen, die diese Saison nicht da waren?\n\nOhne Buchungen → gelöscht, sonst ausgeblendet.`, 'Entfernen'); };
    $('main').querySelectorAll('[data-abrm]').forEach(b => b.onclick = () => { const m = absent.find(x => x.id === Number(b.dataset.abrm));
      removeAbsent([m.id], m.bookings ? `„${lastFirst(m.name, m.kind)}“ ausblenden?\n\nDie bisherigen Buchungen bleiben erhalten.` : `„${lastFirst(m.name, m.kind)}“ löschen?`, m.bookings ? 'Ausblenden' : 'Löschen'); });
    $('mNew').onclick = () => {
      dialog(`<h2>${mvOn ? 'Neues Konto' : 'Neues Mitglied oder Konto'}</h2>
        ${mvOn ? '<p class="muted mt0">Mitglieder legst du in der Mitgliederverwaltung an (mit Beitrag und Zahlungsdaten). Hier entstehen Konten für den Verkauf, zum Beispiel „Kein Mitglied“ für Trainer: Sie buchen am Tablet mit PIN und zahlen unter Abrechnung bar oder mit Karte.</p>' : ''}
        <div class="row"><label class="f fx1-220">Name<input id="mName" placeholder="Vorname Nachname" autocomplete="off"></label>
        <label class="f">Typ<select id="mKind">${Object.entries(KIND).filter(([k]) => !(mvOn && k === 'mitglied')).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label></div>
        <label class="f hidden mt12" id="mPinL">PIN der Mannschaft (Pflicht)<input id="mPin" inputmode="numeric" maxlength="6" placeholder="4–6 Ziffern" style="width:170px" autocomplete="off"></label>
        <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="mAdd">Anlegen</button></div>`);
      $('c').onclick = closeDialog; setTimeout(() => $('mName')?.focus(), 50);
      $('mKind').onchange = () => $('mPinL').classList.toggle('hidden', $('mKind').value !== 'mannschaft');
      $('mName').onkeydown = e => { if (e.key === 'Enter') $('mAdd').click(); };
      $('mAdd').onclick = () => busy($('mAdd'), async () => { try { const r = await api('members', 'POST', { name: $('mName').value, kind: $('mKind').value, pin: $('mPin').value }); closeDialog(); toast('Angelegt.'); cache.mSel = r.id; RENDER.konten(); } catch (e) { fail(e); } });
    };
    $('mXls').onclick = () => {
      dialog(`<h2>Mitglieder aus Excel importieren</h2>
        <p class="muted">Excel-Datei (.xlsx) mit den Spalten <b>Vorname</b> und <b>Nachname</b> (Überschrift in der ersten Zeile). Optional Spalte <b>Typ</b> = „Mannschaft“ für Mannschaften/Gruppen (Name dann in „Nachname“) und Spalte <b>PIN</b> mit der Mannschafts-PIN (4–6 Ziffern; fehlt sie, bitte danach unter „Bearbeiten“ vergeben). Weitere Spalten werden ignoriert, vorhandene Namen übersprungen.
          <a href="api/admin/members/import-vorlage.xlsx" style="color:var(--green);font-weight:600">Vorlage herunterladen</a></p>
        <label class="f">Datei<input type="file" id="xlsFile" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></label>
        <div id="xlsPrev"></div>
        <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="ok" disabled>Anlegen</button></div>`);
      $('c').onclick = closeDialog;
      const send = async commit => {
        const f = $('xlsFile').files[0];
        const r = await fetch('api/admin/members/import-excel' + (commit ? '?commit=1' : ''), { method: 'POST', body: f,
          headers: { 'Content-Type': 'application/octet-stream', 'X-Clubwerk': '1' } });
        const d = await r.json().catch(() => ({}));
        if (r.status === 401) { showLogin(); throw new Error('Bitte anmelden.'); }
        if (!r.ok) throw new Error(d.error || 'Import fehlgeschlagen');
        return d;
      };
      $('xlsFile').onchange = async () => {
        $('ok').disabled = true; $('xlsPrev').innerHTML = '<p class="muted">Wird gelesen …</p>';
        try {
          const d = await send(false);
          const cnt = st => d.rows.filter(r => r.status === st).length;
          const skip = d.rows.filter(r => r.status !== 'neu');
          $('xlsPrev').innerHTML = `<p><b>${d.newCount}</b> neue Mitglieder · ${cnt('vorhanden')} schon vorhanden${cnt('ausgeblendet') ? ` · ${cnt('ausgeblendet')} ausgeblendet` : ''}${cnt('doppelt') ? ` · ${cnt('doppelt')} doppelt in der Datei` : ''}${cnt('unvollständig') + cnt('ungültig') ? ` · ${cnt('unvollständig') + cnt('ungültig')} unvollständig/ungültig` : ''}</p>
            <div class="scroll" style="max-height:280px"><table class="tbl"><tr><th class="r">Zeile</th><th>Name</th><th>Status</th></tr>
            ${[...d.rows.filter(r => r.status === 'neu'), ...skip].map(r => `<tr${r.status === 'neu' ? '' : ' class="off"'}><td class="r">${r.line}</td><td>${esc(lastFirst(r.name, r.kind))}${r.kind === 'mannschaft' ? ` <span class="pill">Mannschaft</span>${r.pinMissing ? ' <span class="pill r">PIN fehlt</span>' : ''}` : ''}</td><td>${r.status === 'neu' ? '<span class="pill g">neu</span>' : esc(r.status)}</td></tr>`).join('')}</table></div>`;
          $('ok').textContent = d.newCount ? `${d.newCount} Mitglieder anlegen` : 'Nichts Neues';
          $('ok').disabled = !d.newCount;
        } catch (e) { $('xlsPrev').innerHTML = `<div class="banner r">${esc(e.message)}</div>`; }
      };
      $('ok').onclick = () => busy($('ok'), async () => {
        try { const d = await send(true); closeDialog(); toast(`${d.added} Mitglieder angelegt.`); RENDER.konten(); } catch (e) { fail(e); }
      });
    };
    $('mImp').onclick = () => {
      const mv = (cache.modules || []).includes('mitglieder');   // mit Mitgliederverwaltung entstehen Mitglieder nur dort
      dialog(`<h2>${mv ? 'Liste „Kein Mitglied“ einfügen' : 'Mitgliederliste einfügen'}</h2><p class="muted">Ein Name pro Zeile, z. B. aus Excel kopiert („Vorname Nachname“). Vorhandene Namen werden übersprungen.${mv ? ' Die Namen werden als „Kein Mitglied“ angelegt (z. B. Trainer). Mitglieder legst du in der Mitgliederverwaltung an.' : ''}</p>
        <label class="f"><textarea id="impText" rows="12"></textarea></label>
        <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="ok">Übernehmen</button></div>`);
      $('c').onclick = closeDialog;
      $('ok').onclick = () => busy($('ok'), async () => {
        try { const r = await api('members/import', 'POST', { text: $('impText').value, kind: mv ? 'nichtmitglied' : 'mitglied' }); closeDialog(); toast(`${r.added} angelegt, ${r.skipped} schon vorhanden.`); RENDER.konten(); } catch (e) { fail(e); }
      });
    };
    $('main').onclick = async e => {
      const ok = e.target.closest('[data-ok]'), mg = e.target.closest('[data-merge]'), rm = e.target.closest('[data-rm]');
      const pin = e.target.closest('[data-pin]'), ed = e.target.closest('[data-ed]'), log = e.target.closest('[data-log]');
      if (log) { openLog(Number(log.dataset.log)); return; }
      try {
        if (ok) {
          await api(`members/${ok.dataset.ok}/confirm`, 'POST', { name: $('main').querySelector(`[data-pn="${ok.dataset.ok}"]`).value, kind: mvOn ? 'nichtmitglied' : 'mitglied' });
          toast('Bestätigt.'); refreshBadges(); RENDER.konten();
        }
        if (rm) {
          if (!await ask('Diesen Eintrag löschen?')) return;
          await api('members/' + rm.dataset.rm, 'DELETE'); refreshBadges(); RENDER.konten();
        }
        if (mg) {
          const m = pending.find(x => x.id === Number(mg.dataset.merge));
          dialog(`<h2>„${esc(lastFirst(m.name, m.kind))}“ zusammenführen</h2>
            <p class="muted">Die ${m.bookings} ${m.bookings === 1 ? 'Buchung' : 'Buchungen'} werden auf das gewählte Konto verschoben, der doppelte Eintrag wird gelöscht.</p>
            <label class="f">Richtiges Konto<input id="mgSearch" placeholder="Name suchen"></label>
            <label class="f mt8"><select id="mgInto" size="8"></select></label>
            <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="ok2">Zusammenführen</button></div>`);
          const fill = () => {
            const q = $('mgSearch').value.trim().toLowerCase();
            $('mgInto').innerHTML = others.filter(o => !q || o.name.toLowerCase().includes(q) || lastFirst(o.name, o.kind).toLowerCase().includes(q)).map(o => `<option value="${o.id}">${pName(o)}</option>`).join('');
          };
          const ln = m.name.split(' ').pop(); $('mgSearch').value = ln; fill();
          $('mgSearch').oninput = fill;
          $('c').onclick = closeDialog;
          $('ok2').onclick = () => busy($('ok2'), async () => {
            if (!$('mgInto').value) { toast('Bitte ein Konto wählen.', true); return; }
            try { const r = await api(`members/${m.id}/merge`, 'POST', { intoId: Number($('mgInto').value) }); closeDialog(); toast(`${r.moved} ${r.moved === 1 ? 'Buchung' : 'Buchungen'} verschoben.`); refreshBadges(); RENDER.konten(); } catch (err) { fail(err); }
          });
        }
        if (pin) {
          if (!await ask('PIN zurücksetzen?\n\nDas Mitglied legt beim nächsten Mal am Tablet eine neue PIN fest. Bis dahin sind Buchen und Stornieren von Plätzen am Tablet gesperrt.', { ok: 'Zurücksetzen' })) return;
          await api(`members/${pin.dataset.pin}/reset-pin`, 'POST', {}); toast('PIN zurückgesetzt.'); RENDER.konten();
        }
        if (ed) {
          const m = cache.members.find(x => x.id === Number(ed.dataset.ed));
          const special = m.kind === 'verein' || m.kind === 'gast';
          dialog(`<h2>Konto bearbeiten</h2><div class="row"><label class="f fx1">Name<textarea id="eName" data-grow rows="1">${esc(m.name)}</textarea></label>
            <label class="f">Typ<select id="eKind">${Object.entries(KIND).filter(([k]) => !(mvOn && k === 'mitglied' && m.kind !== 'mitglied')).map(([k, l]) => `<option value="${k}" ${k === m.kind ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
            <div class="${m.kind === 'mannschaft' ? '' : 'hidden'} mt12" id="ePinRow"><label class="f">PIN der Mannschaft ${m.hasPin ? '(leer = unverändert)' : '(Pflicht)'}<input id="ePin" inputmode="numeric" maxlength="6" placeholder="4–6 Ziffern" style="width:170px" autocomplete="off"></label>
              <p class="muted s" style="margin:6px 0 0">Mannschaftskonten buchen nur mit dieser PIN. Sie wird hier vom Vorstand vergeben und kann am Tablet nicht geändert werden.</p></div>
            <label class="chk mt12"><input type="checkbox" id="eAct" ${m.active ? 'checked' : ''}> Auf dem Tablet anzeigen</label>
            ${m.kind === 'mitglied' && m.hasPin ? `<label class="chk mt12"><input type="checkbox" id="eOffen" ${m.offen ? 'checked' : ''}> Andere dürfen für mich buchen</label>
              <p class="muted s" style="margin:6px 0 0">Das Mitglied legt das am Tablet selbst fest. Ist es eingeschaltet, kann man für dieses Mitglied ohne PIN buchen – ohne Einsicht in Beträge und Verlauf.</p>` : ''}
            ${isPerson(m.kind) && !m.pending && (cache.appModules || []).length ? '<div class="card soft" id="eApp" style="margin:14px 0 0"><p class="muted">Lade …</p></div>' : ''}
            ${special ? '' : '<div class="dz"><button class="btn ghost danger" id="eDel">Löschen</button></div>'}
            <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="ok3">Speichern</button></div>`);
          $('c').onclick = closeDialog;
          $('eKind').onchange = () => $('ePinRow').classList.toggle('hidden', $('eKind').value !== 'mannschaft');
          if ($('eApp')) appBox($('eApp'), m.id).catch(fail);
          $('ok3').onclick = () => busy($('ok3'), async () => {
            try { await api('members/' + m.id, 'PUT', { name: $('eName').value, kind: $('eKind').value, active: $('eAct').checked, pin: $('ePin').value, ...($('eOffen') ? { offen: $('eOffen').checked } : {}) }); closeDialog(); RENDER.konten(); } catch (err) { fail(err); }
          });
          if ($('eDel')) $('eDel').onclick = () => deleteMember(m, () => RENDER.konten());
        }
      } catch (err) { fail(err); }
    };
  };

  /* =================== Mitglieder-App (ein QR-Code, eine PIN) =================== */
  const DEVSTAT = { gekoppelt: ['g', 'Handy freigeschaltet'], eingeladen: ['a', 'QR-Code offen'], abgelaufen: ['r', 'Einladung abgelaufen'], gesperrt: ['r', 'gesperrt (falsche PINs)'] };
  const INVKIND = { qr: 'QR-Code offen', mail: 'E-Mail-Einladung offen', brief: 'Einladungsbrief offen' };
  const hoursTxt = h => (h >= 48 ? `${h / 24} Tage` : h === 1 ? '1 Stunde' : `${h} Stunden`);
  const devPill = d => (d ? `<span class="pill ${DEVSTAT[d.status][0]}">${d.status === 'eingeladen' ? INVKIND[d.kind] || DEVSTAT.eingeladen[1] : DEVSTAT[d.status][1]}</span>${d.status === 'gekoppelt' ? ' ' + appPill(d) : ''}${d.remote ? ' <span class="pill a" title="Von unterwegs ohne SMS-Code gekoppelt – einige Bereiche schalten sich beim ersten Öffnen im Vereins-WLAN frei">Erst im Vereins-WLAN öffnen</span>' : ''}${d.verified === 'sms' ? ' <span class="pill" title="Beim Freischalten mit dem Code per SMS bestätigt">per SMS bestätigt</span>' : ''}${d.oldAddress ? ' <span class="pill a" title="Gekoppelt, bevor die öffentliche Adresse eingetragen war – funktioniert nur im Vereins-WLAN">alte Adresse – neuer QR-Code nötig</span>' : ''}` : '<span class="pill">ohne Handy</span>');
  /** Handy in einer Pille: der Zustand, bei Bedarf mit dem wichtigsten Zusatz (Einzelheiten stehen im Freigaben-Fenster) */
  const devPill1 = (d, names = stagedNames([])) => {
    if (!d) return '<span class="pill">ohne Handy</span>';
    if (d.status === 'gekoppelt' && d.oldAddress) return '<span class="pill a" title="Gekoppelt, bevor die öffentliche Adresse eingetragen war – funktioniert nur im Vereins-WLAN. Neuer QR-Code nötig.">alte Adresse</span>';
    if (d.status === 'gekoppelt' && d.remote) return `<span class="pill a k-wrap" title="${esc(wlanWhy(names))}">${esc(T('Erst im Vereins-WLAN öffnen'))}</span>`;
    if (d.status === 'gekoppelt') return appPill(d);
    return `<span class="pill ${DEVSTAT[d.status][0]}">${d.status === 'eingeladen' ? INVKIND[d.kind] || DEVSTAT.eingeladen[1] : DEVSTAT[d.status][1]}</span>`;
  };
  /** freigeschaltetes Handy: als App vom Startbildschirm genutzt oder nur im Browser (die App meldet es bei jeder Nutzung mit; ob sie installiert, aber nie geöffnet wurde, ist nicht erkennbar) */
  const appPill = d => (d.app ? `<span class="pill g" title="${esc(T('Handy freigeschaltet – zuletzt als App vom Startbildschirm genutzt: {0}', [deTime(d.app)]))}">${esc(T('App installiert'))}</span>`
    : `<span class="pill" title="${esc(T('Handy freigeschaltet – bisher nur im Browser genutzt. Ob die App installiert, aber nie geöffnet wurde, ist nicht erkennbar.'))}">${esc(T('nur im Browser'))}</span>`);
  /** Bereiche, die sich nach einer Kopplung von unterwegs erst im Vereins-WLAN freischalten (z. B. „Türen & Licht“); ohne Liste allgemein */
  const stagedNames = mods => { const n = mods.filter(m => m.sensitive).map(m => m.label || m.name); return n.length ? n.length > 1 ? n.slice(0, -1).join(', ') + ' & ' + n[n.length - 1] : n[0] : T('die sensiblen Bereiche'); };
  /** derselbe Hinweis über der Liste – nur im Filter „erst im WLAN öffnen“, wo jede Zeile so ein Handy ist (sonst stand er auch über „ohne Handy“) */
  const wlanWhyAll = names => T('Diese Handys wurden von unterwegs ohne SMS-Code freigeschaltet. Aus Sicherheitsgründen bleiben {0} gesperrt, bis das Mitglied die App einmal im Vereins-WLAN (im Vereinsheim) öffnet – dann schalten sie sich von selbst frei.', [names]);
  const wlanWhy = names => T('Dieses Handy wurde von unterwegs ohne SMS-Code freigeschaltet. Aus Sicherheitsgründen bleiben {0} gesperrt, bis das Mitglied die App einmal im Vereins-WLAN (im Vereinsheim) öffnet – dann schalten sie sich von selbst frei.', [names]);
  /** Entfernen: nur das Handy oder ganz aus der App? → 'device' | 'all' | null */
  function askRemove(name, hasDevice) {
    return askBoxOpen(`<h2>${esc(name)} entfernen</h2><p>Was soll passieren?</p>
        <div class="rmopts">${hasDevice ? `<button class="rmopt" id="rmDev"><b>Nur Handy entfernen</b><span>Die App funktioniert auf dem Handy sofort nicht mehr. Die Freischaltungen bleiben – mit einem neuen QR-Code ist das Mitglied wieder dabei.</span></button>` : ''}
          <button class="rmopt danger" id="rmAll"><b>Ganz aus der App entfernen</b><span>${hasDevice ? 'Handy und alle Freischaltungen' : 'Alle Freischaltungen'} werden gelöscht. Das Mitglied verschwindet aus der Liste und kann später wieder freigeschaltet werden.</span></button></div>
        <div class="btns"><button class="btn ghost" id="askNo">Abbrechen</button></div>`, null, done => {
      $('askNo').onclick = () => done(null);
      if ($('rmDev')) $('rmDev').onclick = () => done('device');
      $('rmAll').onclick = () => done('all');
    });
  }
  /** Entfernen ausführen – true, wenn etwas entfernt wurde */
  async function appRemove(memberId, name, hasDevice) {
    const v = await askRemove(name, hasDevice);
    if (!v) return false;
    try {
      if (v === 'device') { await api(`app/member/${memberId}/device`, 'DELETE'); toast('Handy entfernt.'); }
      else { await api(`app/member/${memberId}`, 'DELETE'); toast(`${name} ist nicht mehr in der App.`); }
      return true;
    } catch (e) { fail(e); return false; }
  }
  const appUrl = info => (info.url || `${info.https ? 'https' : 'http'}://${location.hostname}:${info.port || 5001}`).replace(/\/+$/, '');

  /** QR-Code für ein Mitglied erzeugen und anzeigen. after() wird nach „Fertig“ aufgerufen. */
  async function appInvite(memberId, after) {
    try {
      const info = await api('app/member/' + memberId);
      if (info.device && info.device.status === 'gekoppelt' && !await ask(`Neuer QR-Code für „${lastFirst(info.name)}“?\n\nDas bisher freigeschaltete Handy (${info.device.label || 'Gerät'}) verliert sofort den Zugang.`, { ok: 'Neuen QR-Code erzeugen', danger: true })) return;
      const r = await api(`app/member/${memberId}/invite`, 'POST', {});
      const url = `${appUrl(info)}/#i=${r.token}`;
      const q = await api('qr', 'POST', { url });
      const mods = info.modules.filter(m => (info.granted || {})[m.id]).map(m => m.label || m.name);
      dialog(`<h2>QR-Code für ${esc(lastFirst(r.member))}</h2>
        <p class="muted">Mit dem Handy von ${esc(r.member)} <b>direkt hier am Bildschirm</b> scannen (Kamera-App). Gilt <b>einmal</b> und ${hoursTxt(r.expiresHours)}. Dabei legt das Mitglied seine persönliche App-PIN fest. Den Code nicht abfotografieren oder weiterschicken – wer ihn zuerst scannt, bekommt den Zugang.
        ${mods.length ? `Freigeschaltet: <b>${mods.map(esc).join(', ')}</b>.` : '<b>Noch kein Bereich freigeschaltet</b> – bitte danach unter „Mitglieder-App“ ankreuzen.'}</p>
        ${!info.url ? `<div class="banner a" style="font-weight:400">Die Adresse wurde automatisch ermittelt: <b>${esc(appUrl(info))}</b>.${/\.local$/i.test(location.hostname) ? ' Adressen mit „.local“ öffnen manche Handys nicht.' : ''} Bitte einmal unter <b>Mitglieder-App → Adresse der App</b> die Adresse eintragen, unter der Handys im Vereins-WLAN Home Assistant erreichen (z. B. ohne „.local“ oder mit IP-Adresse), dann einen neuen QR-Code erzeugen.</div>` : ''}
        <div class="qrbox">${q.svg}</div>
        ${r.allowLink ? `<label class="f">Oder diesen Link schicken (nur an das Mitglied selbst)<input id="qrUrl" readonly value="${esc(url)}"></label>` : ''}
        <div class="btns">${r.allowLink ? '<button class="btn" id="qrCopy">Link kopieren</button>' : ''}<button class="btn" id="qrPrint">Drucken</button><button class="btn primary" id="qrX">Fertig</button></div>`);
      if ($('qrCopy')) $('qrCopy').onclick = () => copyText(url, 'Link kopiert.');
      $('qrPrint').onclick = () => {
        printHtml(`<div class="pr" style="text-align:center;padding-top:20mm"><h1>${esc(cache.settings.clubName || '')}</h1><p style="font-size:14pt">Mitglieder-App für <b>${esc(r.member)}</b></p>
          <div style="width:80mm;height:80mm;margin:10mm auto">${q.svg}</div><p>Mit der Handy-Kamera scannen, PIN festlegen, fertig.<br>Gilt einmal und bis ${new Date(r.expiresAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })} Uhr. Bitte persönlich übergeben.</p></div>`);
      };
      $('qrX').onclick = () => { closeDialog(); if (after) after(); };
    } catch (e) { fail(e); }
  }

  /** Briefe mit QR-Code drucken (eine Seite je Mitglied) */
  function printLetters(letters) {
    const club = cache.settings.clubName || '';
    printHtml(letters.map(l => `<div class="pr letter"><h1>${esc(club)}</h1><p style="font-size:14pt">Mitglieder-App für <b>${esc(l.name)}</b></p>
      <div style="width:70mm;height:70mm;margin:8mm auto">${l.svg}</div>
      <ol><li>Den QR-Code mit der Handy-Kamera scannen.</li><li>Falls gefragt: den Code aus der SMS eingeben.</li><li>${esc(l.pinStep || 'Deine persönliche PIN vergeben (4 bis 6 Ziffern) – du brauchst sie später bei jedem Öffnen.')}</li><li>Die App zeigt dir genau, wie sie auf deinen Home-Bildschirm kommt – das geht auf jedem Handy anders.</li></ol>
      <p style="margin-top:8mm">Gilt einmal und bis ${new Date(l.expiresAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })} Uhr. Persönlich – bitte nicht weitergeben.</p></div>`).join(''));
  }
  /** Einladung per E-Mail an ein Mitglied */
  async function inviteByMail(memberId, info, guide = true) {
    if (info.device && info.device.status === 'gekoppelt' && !await ask(`Einladung per E-Mail an „${lastFirst(info.name)}“?\n\nDas bisher freigeschaltete Handy (${info.device.label || 'Gerät'}) verliert sofort den Zugang.`, { ok: 'Einladung schicken', danger: true })) return false;
    const r = await api(`app/member/${memberId}/invite-mail`, 'POST', { guide });
    toast(`Einladung an ${r.to} geschickt – gilt ${r.days} Tage.${r.localOnly ? ' Hinweis: Ohne „Von unterwegs erreichbar“ funktioniert der Link nur im Vereins-WLAN.' : ''}`, false, 6000);
    return true;
  }
  /** Anleitung „Mitglieder-App einrichten“ (PDF) auf Deutsch oder Englisch herunterladen */
  async function guideDownload() {
    const lang = await askBoxOpen(`<h2>${esc(T('Anleitung für Mitglieder (PDF)'))}</h2><p>${esc(T('In welcher Sprache?'))}</p>
      <div class="rmopts"><button class="rmopt" data-v="de"><b>Deutsch</b><span>Mitglieder-App-einrichten.pdf</span></button><button class="rmopt" data-v="en"><b>${esc(T('Englisch'))}</b><span>Member-app-setup.pdf</span></button></div>
      <div class="btns"><button class="btn ghost" data-v="">Abbrechen</button></div>`, '', done => { $('askBox').querySelectorAll('[data-v]').forEach(b => { b.onclick = () => done(b.dataset.v); }); });
    if (!lang) return;
    const a = document.createElement('a'); a.href = `api/admin/app/anleitung.pdf?lang=${lang}`; a.download = lang === 'en' ? 'Member-app-setup.pdf' : 'Mitglieder-App-einrichten.pdf';
    document.body.appendChild(a); a.click(); a.remove();
  }
  /** Briefe als PDF (mit Anleitung) herunterladen – zum Drucken */
  function lettersPdf(b64) {
    const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([u], { type: 'application/pdf' })), a = document.createElement('a');
    a.href = url; a.download = T('Einladungsbriefe.pdf'); document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
    toast(T('Einladungsbriefe mit Anleitung als PDF heruntergeladen – bitte ausdrucken.'));
  }
  /** „Einladen …“: QR-Code am Bildschirm, per E-Mail, als Brief – und Freigabe eines von unterwegs gekoppelten Handys */
  async function inviteMenu(memberId, after) {
    try {
      const info = await api('app/member/' + memberId), iv = info.invite || {};
      let guideMail = true, guideBrief = false;
      const pick = await askBoxOpen(`<h2>${esc(lastFirst(info.name))} einladen</h2><p>Wie soll die Einladung zum Mitglied kommen?</p>
          <div class="rmopts"><button class="rmopt" data-v="qr"><b>QR-Code hier am Bildschirm</b><span>Das Mitglied scannt ihn mit dem Handy – am sichersten, weil es dabei vor Ort ist.</span></button>
            <button class="rmopt" data-v="mail" ${iv.mail ? '' : 'disabled'}><b>Per E-Mail schicken</b><span>${iv.mail ? `An ${esc(iv.email)}, gilt ${iv.days} Tage.${iv.sms ? ' Von unterwegs mit Code per SMS.' : ' Sensible Bereiche erst nach dem ersten Öffnen im Vereins-WLAN.'}` : !iv.email ? 'Keine E-Mail-Adresse in der Mitgliederverwaltung hinterlegt.' : iv.shared ? esc(T('E-Mail-Adresse gehört zu {0} – bitte per QR-Code freischalten.', [lastFirst(iv.shared.name)])) : 'Erst ein Postfach einrichten (Einstellungen → Postfach).'}</span></button>${!iv.mail && iv.email && !iv.shared ? '<a href="#einstellungen" class="rmlink" data-v="__postfach">Postfach einrichten …</a>' : ''}${iv.mail ? '<a href="#" class="rmlink" data-v="__vorschau">Vorschau der E-Mail …</a>' : ''}
            <button class="rmopt" data-v="brief"><b>Einladungsbrief drucken</b><span>QR-Code mit Anleitung auf Papier – zum Mitgeben oder per Post. Gilt ${iv.days || 7} Tage.</span></button>
            ${info.device && info.device.remote ? '<button class="rmopt" data-v="trust"><b>Bereiche im Vereins-WLAN jetzt freigeben</b><span>Das Handy wurde von unterwegs ohne SMS-Code gekoppelt. Nur freigeben, wenn sicher ist, dass es dem Mitglied gehört.</span></button>' : ''}</div>
          <div class="ivguide"><label class="chk"${iv.mail ? '' : ' hidden'}><input type="checkbox" id="ivGuideMail" checked> ${esc(T('E-Mail: Anleitung als PDF anhängen'))}</label><label class="chk"><input type="checkbox" id="ivGuideBrief"> ${esc(T('Brief: Anleitung mitdrucken'))}</label></div>
          <div class="btns"><button class="btn ghost" data-v="">Abbrechen</button></div>`, '', done => {
        $('askBox').querySelectorAll('[data-v]').forEach(b => { b.onclick = e => { e.preventDefault(); guideMail = $('ivGuideMail').checked; guideBrief = $('ivGuideBrief').checked; done(b.dataset.v); }; });
      });
      if (!pick) return;
      if (pick === '__postfach') { sset('cw_setsec', 'mail'); go('einstellungen'); return; }   // Weg zum Postfach statt nur ein Hinweis (Punkt 13)
      if (pick === '__vorschau') { window.GK.mailVorschau({ art: 'kern.app-einladung', params: { ids: [memberId], guide: guideMail }, titel: 'Vorschau der Einladung' }).catch(fail); return; }   // legt keine Einladung an
      if (pick === 'qr') return appInvite(memberId, after);
      if (pick === 'mail') { if (await inviteByMail(memberId, info, guideMail) && after) after(); return; }
      if (pick === 'trust') { await api(`app/member/${memberId}/trust`, 'POST', {}); toast('Freigegeben – alle Bereiche funktionieren jetzt auch auf diesem Handy.'); if (after) after(); return; }
      if (pick === 'brief') {
        if (info.device && info.device.status === 'gekoppelt' && !await ask(`Einladungsbrief für „${lastFirst(info.name)}“?\n\nDas bisher freigeschaltete Handy (${info.device.label || 'Gerät'}) verliert sofort den Zugang.`, { ok: 'Brief erzeugen', danger: true })) return;
        const r = await api('app/invites', 'POST', { kind: 'brief', ids: [memberId], force: true, guide: guideBrief });
        if (!r.letters.length) return toast(r.skipped.length ? r.skipped[0].reason : 'Kein Brief erzeugt.', true);
        if (r.pdf) lettersPdf(r.pdf); else printLetters(r.letters); if (after) after();
      }
    } catch (e) { fail(e); }
  }
  /** Sammelversand: Einladungen per E-Mail oder als Briefe für viele Mitglieder */
  function bulkInvites(r) {
    const mail = new Set(r.mailIds || []), shared = r.mailShared || {};
    const sharedTxt = o => (o.why === 'familie' ? T('E-Mail beim Oberhaupt') : o.why === 'zahler' ? T('E-Mail beim Zahler') : T('E-Mail bei {0}', [lastFirst(o.name)]));
    const all = [...r.rows.map(x => ({ id: x.member_id, name: x.name, kind: x.kind, dev: x.device, inApp: true })), ...r.members.map(m => ({ id: m.id, name: m.name, kind: m.kind || 'mitglied', dev: null, inApp: false }))];
    let guideMail = true, guideBrief = false;
    let showNew = false, sel = new Set(all.filter(x => x.inApp && !(x.dev && x.dev.status === 'gekoppelt')).map(x => x.id));
    const list = () => all.filter(x => x.inApp || showNew);
    const draw = () => {
      const L = list(), n = L.filter(x => sel.has(x.id)).length, nm = L.filter(x => sel.has(x.id) && mail.has(x.id)).length, ns = L.filter(x => sel.has(x.id) && shared[x.id]).length;
      dialog(`<h2>Einladungen verschicken</h2>
        <p class="muted mt0">Jedes ausgewählte Mitglied bekommt einen persönlichen Link (gilt ${r.security.inviteMailDays} Tage, einmal). Mitglieder mit bereits freigeschaltetem Handy werden übersprungen.${r.security.sms && r.security.sms.ready ? ' Von unterwegs wird mit einem Code per SMS bestätigt.' : ' Türen und Beregnung schalten sich bei Kopplung von unterwegs erst im Vereins-WLAN frei.'}</p>
        <div class="row" style="align-items:center;gap:8px 18px;margin-bottom:8px"><label class="chk"><input type="checkbox" id="ivAll" ${n && n === L.filter(x => !(x.dev && x.dev.status === 'gekoppelt')).length ? 'checked' : ''}> alle ohne Handy</label>
          ${r.members.length ? `<label class="chk"><input type="checkbox" id="ivNew" ${showNew ? 'checked' : ''}> Auch Mitglieder, die noch nicht in der App sind (${r.members.length})</label>` : ''}</div>
        <div class="invlist">${L.map(x => { const paired = x.dev && x.dev.status === 'gekoppelt'; return `<label><input type="checkbox" data-iv="${x.id}" ${sel.has(x.id) ? 'checked' : ''} ${paired ? 'disabled' : ''}><b>${pName(x)}</b>
          <span>${paired ? '<span class="pill g">Handy freigeschaltet</span>' : x.inApp ? devPill(x.dev) : '<span class="pill">neu in der App</span>'}</span><span class="muted s"${shared[x.id] ? ` title="${esc(T('E-Mail-Adresse gehört zu {0} – bitte per QR-Code freischalten.', [lastFirst(shared[x.id].name)]))}"` : ''}>${mail.has(x.id) ? 'E-Mail ✓' : shared[x.id] ? esc(sharedTxt(shared[x.id])) : 'keine E-Mail'}</span></label>`; }).join('') || '<p class="empty">Niemand.</p>'}</div>
        ${!r.security.mailReady ? '<p class="muted s m-10-0-0">Für E-Mails erst ein Postfach einrichten (Einstellungen → Postfach).</p>' : n > nm ? `<p class="muted s m-10-0-0">${n - nm - ns ? esc(T('{0} ohne E-Mail-Adresse – für sie Briefe drucken.', [n - nm - ns])) + ' ' : ''}${ns ? esc(T('{0} mit geteilter E-Mail-Adresse – nur per QR-Code (Bildschirm oder Brief).', [ns])) : ''}</p>` : ''}
        <div class="ivguide mt12"><label class="chk"><input type="checkbox" id="ivGuideMail" data-nodirty ${guideMail ? 'checked' : ''}> ${esc(T('E-Mail: Anleitung als PDF anhängen'))}</label><label class="chk"><input type="checkbox" id="ivGuideBrief" data-nodirty ${guideBrief ? 'checked' : ''}> ${esc(T('Brief: Anleitung mitdrucken'))}</label></div>
        <div class="btns"><button class="btn ghost" id="ivX">Abbrechen</button><button class="btn" id="ivBrief" ${n ? '' : 'disabled'}>${n} ${n === 1 ? 'Brief' : 'Briefe'} drucken</button><button class="btn" id="ivPrev" ${nm ? '' : 'disabled'}>Vorschau</button><button class="btn primary" id="ivMail" ${nm && r.security.mailReady ? '' : 'disabled'}>${nm} ${nm === 1 ? 'E-Mail' : 'E-Mails'} schicken</button></div>`, true);
      $('ivX').onclick = closeDialog;
      $('ivGuideMail').onchange = () => { guideMail = $('ivGuideMail').checked; }; $('ivGuideBrief').onchange = () => { guideBrief = $('ivGuideBrief').checked; };
      $('ivAll').onchange = () => { list().forEach(x => { if (!(x.dev && x.dev.status === 'gekoppelt')) { if ($('ivAll').checked) sel.add(x.id); else sel.delete(x.id); } }); draw(); };
      if ($('ivNew')) $('ivNew').onchange = () => { showNew = $('ivNew').checked; if (!showNew) r.members.forEach(m => sel.delete(m.id)); draw(); };
      $('dialog').querySelectorAll('[data-iv]').forEach(c => { c.onchange = () => { if (c.checked) sel.add(+c.dataset.iv); else sel.delete(+c.dataset.iv); draw(); }; });
      const run = kind => busy($(kind === 'mail' ? 'ivMail' : 'ivBrief'), async () => {
        const ids = list().filter(x => sel.has(x.id) && (kind === 'brief' || mail.has(x.id) || shared[x.id])).map(x => x.id);   // geteilte Adressen: Server überspringt mit Grund
        const nMail = kind === 'mail' ? ids.filter(i => mail.has(i)).length : ids.length;
        if (!await ask(kind === 'mail' ? `${nMail} ${nMail === 1 ? 'Einladung' : 'Einladungen'} per E-Mail verschicken?` : `${ids.length} ${ids.length === 1 ? 'Einladungsbrief' : 'Einladungsbriefe'} erzeugen und drucken?`, { ok: kind === 'mail' ? 'Verschicken' : 'Drucken' })) return;
        try {
          const x = await api('app/invites', 'POST', { kind, ids, guide: kind === 'mail' ? guideMail : guideBrief });
          closeDialog();
          if (kind === 'brief' && x.pdf) lettersPdf(x.pdf); else if (kind === 'brief' && x.letters.length) printLetters(x.letters);
          toast(`${x.done.length} ${kind === 'mail' ? (x.done.length === 1 ? 'E-Mail verschickt' : 'E-Mails verschickt') : (x.done.length === 1 ? 'Brief erzeugt' : 'Briefe erzeugt')}${x.skipped.length ? ` · ${x.skipped.length} übersprungen (${x.skipped.slice(0, 3).map(y => `${y.name}: ${y.reason}`).join('; ')}${x.skipped.length > 3 ? ' …' : ''})` : ''}.${x.localOnly && kind === 'mail' ? ' Ohne „Von unterwegs erreichbar“ funktionieren die Links nur im Vereins-WLAN.' : ''}`, Boolean(x.skipped.length && !x.done.length), 8000);
          RENDER.app().catch(fail);
        } catch (e) { fail(e); }
      });
      $('ivMail').onclick = () => run('mail'); $('ivBrief').onclick = () => run('brief');
      // genau die Einladungs-Mails der Auswahl (Art kern.app-einladung), „Zurück“ führt wieder in dieses Fenster
      $('ivPrev').onclick = () => window.GK.mailVorschau({ art: 'kern.app-einladung', params: { ids: list().filter(x => sel.has(x.id) && mail.has(x.id)).map(x => x.id), guide: guideMail }, titel: 'Vorschau der Einladung', zurueck: draw }).catch(fail);
    };
    draw();
  }

  /** Bereich für mehrere Mitglieder auf einmal freigeben: Bereich und „Wer?“ wählen → Vorschau → bestätigen
   *  (Türen, Beregnung, Licht: Wort FREIGEBEN und eigenes Passwort). r: Daten der Seite Mitglieder-App, pre: vorgewählter Bereich */
  async function bulkAccess(r, pre) {
    const o = await api('app/bulk-access');
    const people = [...r.rows.map(x => ({ id: x.member_id, name: x.name, kind: x.kind })), ...r.members.map(m => ({ id: m.id, name: m.name, kind: m.kind || 'mitglied' }))]
      .sort((a, b) => lastFirst(a.name, a.kind).localeCompare(lastFirst(b.name, b.kind), 'de'));
    const nAll = r.rows.filter(x => x.kind !== 'nichtmitglied').length;
    // Vorgabe: der Bereich aus dem Hinweis, sonst ein neuer Bereich, sonst der, den bisher die wenigsten haben
    const cnt = id => ((r.modules.find(m => m.id === id) || {}).count) || 0;
    let mod = o.modules.some(m => m.id === pre) ? pre : (o.modules.find(m => o.newAreas.includes(m.id)) || o.modules.slice().sort((a, b) => cnt(a.id) - cnt(b.id))[0]).id, who = 'alle', q = '';
    const sel = new Set();
    const M = () => o.modules.find(m => m.id === mod);
    const whoBody = () => (who === 'alle' ? { typ: 'alle' } : who === 'auswahl' ? { typ: 'auswahl', ids: [...sel] } : { typ: 'gruppe', key: who.slice(2) });
    const listHtml = () => { const L = people.filter(x => (M().nonMembers || x.kind !== 'nichtmitglied') && (!q || lastFirst(x.name, x.kind).toLowerCase().includes(q)));
      return L.map(x => `<label><input type="checkbox" data-bf="${x.id}" ${sel.has(x.id) ? 'checked' : ''}><b>${pName(x)}</b><span>${x.kind === 'nichtmitglied' ? '<span class="pill">Kein Mitglied</span>' : ''}</span></label>`).join('') || '<p class="empty">Niemand gefunden.</p>'; };
    const GRP = { Mitgliedsart: T('Mitgliedsart'), Abteilung: T('Abteilung') }, ART = { aktiv: T('aktiv'), passiv: T('passiv'), ehren: T('Ehrenmitglied'), ruhend: T('ruhend') };
    const step1 = () => {
      const grp = [...new Set(o.groups.map(g => g.group))];
      dialog(`<h2>Bereich für mehrere Mitglieder freigeben</h2>
        <p class="muted mt0">Schaltet einen Bereich der App für viele Mitglieder auf einmal frei – wie der Haken im Fenster „Freigaben bearbeiten“. Erst kommt eine Vorschau, geändert wird erst nach deiner Bestätigung.</p>
        <div class="frm"><label class="f">Bereich<select id="bfMod">${o.modules.map(m => `<option value="${m.id}" ${m.id === mod ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}</select></label>
          <label class="f">Wer?<select id="bfWho"><option value="alle" ${who === 'alle' ? 'selected' : ''}>${esc(T('Alle Mitglieder in der App ({0})', [nAll]))}</option>
            ${grp.map(gn => `<optgroup label="${esc(GRP[gn] || gn)}">${o.groups.filter(g => g.group === gn).map(g => `<option value="g:${esc(g.key)}" ${who === 'g:' + g.key ? 'selected' : ''}${/^art:/.test(g.key) ? '' : ' translate="no"'}>${esc(/^art:/.test(g.key) ? ART[g.key.slice(4)] || g.label : g.label)} (${g.n})</option>`).join('')}</optgroup>`).join('')}
            <option value="auswahl" ${who === 'auswahl' ? 'selected' : ''}>${esc(T('Eigene Auswahl …'))}</option></select></label></div>
        ${who === 'auswahl' ? `<div class="frm mt12"><label class="f">Suchen<input id="bfQ" type="search" value="${esc(q)}" autocomplete="off"></label><span class="muted s" id="bfN" style="align-self:end;line-height:40px">${esc(T('{0} ausgewählt', [sel.size]))}</span></div>
          <div class="invlist mt10" id="bfList">${listHtml()}</div>` : ''}
        ${M().sensitive ? `<div class="banner a" style="margin:12px 0 0;font-weight:400"><div>${esc(T('„{0}“ schaltet etwas im Verein. Zum Freigeben brauchst du gleich das Wort FREIGEBEN und dein Passwort. Handys, die von unterwegs ohne SMS-Code gekoppelt wurden, öffnen den Bereich weiterhin erst nach dem ersten Öffnen im Vereins-WLAN.', [T(M().label)]))}</div></div>` : ''}
        ${o.newAreas.includes(mod) ? `<p class="muted s m-12-0-0">${esc(T('Neuer Bereich – noch niemand hat ihn.'))} <button type="button" class="btn small ghost" id="bfSeen">${esc(T('Vorerst für niemanden – Hinweis ausblenden'))}</button></p>` : ''}
        <div class="btns"><button class="btn ghost" id="bfX" type="button">Abbrechen</button><button class="btn primary" id="bfPrev" type="button" ${who === 'auswahl' && !sel.size ? 'disabled' : ''}>Vorschau</button></div>`, true);
      $('bfX').onclick = closeDialog;
      $('bfMod').onchange = () => { mod = $('bfMod').value; if (!M().nonMembers) people.forEach(x => { if (x.kind === 'nichtmitglied') sel.delete(x.id); }); step1(); };
      $('bfWho').onchange = () => { who = $('bfWho').value; step1(); };
      const bindList = () => { $('dialog').querySelectorAll('[data-bf]').forEach(c => { c.onchange = () => { if (c.checked) sel.add(+c.dataset.bf); else sel.delete(+c.dataset.bf); $('bfN').textContent = T('{0} ausgewählt', [sel.size]); $('bfPrev').disabled = !sel.size; }; }); };
      if ($('bfQ')) { $('bfQ').oninput = () => { q = $('bfQ').value.trim().toLowerCase(); $('bfList').innerHTML = listHtml(); bindList(); }; bindList(); }
      if ($('bfSeen')) $('bfSeen').onclick = () => busy($('bfSeen'), async () => { try { await api('app/new-areas/seen', 'POST', { module: mod }); o.newAreas = o.newAreas.filter(x => x !== mod); toast('Hinweis ausgeblendet.'); step1(); } catch (e) { fail(e); } });
      $('bfPrev').onclick = () => busy($('bfPrev'), async () => { try { step2(await api('app/bulk-access/preview', 'POST', { module: mod, who: whoBody() })); } catch (e) { fail(e); } });
    };
    const names = (L, why) => `<div class="invlist bfl">${L.map(x => `<div><b>${pName(x)}</b>${why && x.reason ? `<span class="muted s">${esc(T(x.reason))}</span>` : ''}</div>`).join('')}</div>`;
    const step2 = p => {
      const n = p.add.length, sens = p.sensitive;
      dialog(`<h2>${esc(T('Vorschau: „{0}“ freigeben', [T(p.label)]))}</h2>
        <p class="muted mt0">${esc(T('Auswahl: {0}', [T(p.who)]))}</p>
        <div class="bfsum"><div><b class="num">${n}</b><span>${esc(T('bekommen ihn neu'))}</span></div><div><b class="num">${p.have.length}</b><span>${esc(T('haben ihn schon'))}</span></div><div><b class="num">${p.skip.length}</b><span>${esc(T('nicht möglich'))}</span></div></div>
        <p class="s m-12-0-0">${n ? esc(n === 1 ? T('1 Mitglied bekommt „{0}“ neu.', [T(p.label)]) : T('{0} Mitglieder bekommen „{1}“ neu.', [n, T(p.label)])) : esc(T('Niemand bekommt den Bereich neu.'))}
          ${p.noDevice ? esc(T('{0} davon noch ohne Handy – es gilt, sobald sie es koppeln.', [p.noDevice])) : ''}
          ${p.away ? esc(T('{0} mit Handy von unterwegs: erst nach dem ersten Öffnen im Vereins-WLAN.', [p.away])) : ''}</p>
        ${n ? `<details class="mt10"><summary>${esc(T('Bekommen ihn neu ({0})', [n]))}</summary>${names(p.add)}</details>` : ''}
        ${p.have.length ? `<details class="mt10"><summary>${esc(T('Haben ihn schon ({0})', [p.have.length]))}</summary>${names(p.have)}</details>` : ''}
        ${p.skip.length ? `<details class="mt10"><summary>${esc(T('Nicht möglich ({0})', [p.skip.length]))}</summary>${names(p.skip, true)}</details>` : ''}
        ${n && sens ? `<div class="frm mt14"><label class="f">${esc(T('Zur Bestätigung {0} eintippen', [p.word]))}<input id="bfWord" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>
          <label class="f">Dein Passwort<input id="bfPw" type="password" autocomplete="current-password"></label></div>` : ''}
        <p class="muted s m-12-0-0">${esc(T('Die letzte Sammel-Freigabe lässt sich unter „Freigeschaltete Mitglieder“ zurücknehmen.'))}</p>
        <div class="btns"><button class="btn ghost" id="bfBack" type="button">Zurück</button>${n ? `<button class="btn ${sens ? 'danger' : 'primary'}" id="bfGo" type="button" data-pruefbar ${sens ? 'disabled' : ''}>${esc(n === 1 ? T('1 Mitglied freigeben') : T('{0} Mitglieder freigeben', [n]))}</button>` : ''}</div>`, true);
      $('bfBack').onclick = step1;
      if (!n) return;
      const ready = () => { if (sens) $('bfGo').disabled = $('bfWord').value.trim().toUpperCase() !== p.word || !$('bfPw').value; };
      if (sens) { $('bfWord').oninput = ready; $('bfPw').oninput = ready; }
      $('bfGo').onclick = () => busy($('bfGo'), async () => {
        try {
          const x = await api('app/bulk-access', 'POST', { module: mod, who: whoBody(), token: p.token, ...(sens ? { confirm: $('bfWord').value, myPassword: $('bfPw').value } : { confirm: true }) });
          closeDialog(); toast(T('„{0}“ für {1} freigegeben.', [T(p.label), x.granted === 1 ? T('1 Mitglied') : T('{0} Mitglieder', [x.granted])])); RENDER.app().catch(fail);
        } catch (e) {
          if (e.status === 409) { fail(e); step2(await api('app/bulk-access/preview', 'POST', { module: mod, who: whoBody() }).catch(() => p)); return; }
          if (sens) { $('bfPw').value = ''; ready(); }
          fail(e);
        }
      });
    };
    step1();
  }
  async function bulkUndo(last) {
    if (!await ask(T('Sammel-Freigabe zurücknehmen?\n\n„{0}“ wird den {1} Mitgliedern wieder entzogen, die ihn am {2} gesammelt bekommen haben. Was seitdem jemand einzeln geändert hat, bleibt.', [T(last.label), last.n, deTime(last.at)]), { ok: T('Zurücknehmen') })) return;
    try { const x = await api('app/bulk-access/undo', 'POST', {}); toast(T('Zurückgenommen: {0} entzogen', [x.removed]) + (x.kept ? T(', {0} seitdem geändert – so gelassen', [x.kept]) : '') + '.'); RENDER.app().catch(fail); } catch (e) { fail(e); }
  }

  /** Gesammelt per E-Mail einladen: mode 'abgelaufen' (alle mit abgelaufener Einladung) oder 'filter' (alle im aktuellen Filter der Liste)
   *  Vorschau → Bestätigen → Versand im Hintergrund mit Fortschritt → Ergebnis (Fehlgeschlagene, ohne E-Mail-Adresse: Liste drucken oder QR-Code) */
  async function bulkInvite(mode, filter) {
    const body = { mode, filter };
    const names = (L, why) => `<div class="invlist bfl">${L.map(x => `<div><b>${pName(x)}</b>${why && x.reason ? `<span class="muted s">${esc(T(x.reason))}</span>` : ''}</div>`).join('')}</div>`;
    let guide = true;
    const preview = async () => {
      const p = await api('app/invites/bulk/preview', 'POST', body), n = p.send.length;
      dialog(`<h2>${esc(mode === 'abgelaufen' ? T('Abgelaufene neu einladen') : T('Alle einladen'))}</h2>
        <p class="muted mt0">${esc(T('Auswahl: {0}', [T(p.label)]))} · ${esc(T('Jede Person bekommt einen persönlichen Link per E-Mail (gilt {0} Tage, einmal).', [p.days]))}</p>
        ${p.problem ? `<div class="banner a" style="margin:10px 0 0;font-weight:400"><div>${esc(T(p.problem))}</div></div>` : ''}
        ${p.busy ? `<div class="banner a" style="margin:10px 0 0;font-weight:400"><div>${esc(T('Es werden gerade schon Einladungen verschickt – bitte warten, bis sie durch sind.'))}</div></div>` : ''}
        <div class="bfsum"><div><b class="num">${n}</b><span>${esc(T('per E-Mail'))}</span></div><div><b class="num">${p.noMail.length}</b><span>${esc(T('ohne E-Mail'))}</span></div><div><b class="num">${p.skip.length}</b><span>${esc(T('nicht dabei'))}</span></div></div>
        ${n ? `<details class="mt10" open><summary>${esc(T('Bekommen eine E-Mail ({0})', [n]))}</summary>${names(p.send)}</details>` : `<p class="empty mt10">${esc(T('Niemand in dieser Auswahl bekommt eine E-Mail.'))}</p>`}
        ${p.noMail.length ? `<details class="mt10"><summary>${esc(T('Ohne E-Mail-Adresse ({0})', [p.noMail.length]))}</summary>${names(p.noMail, true)}<p class="muted s m-8-0-0">${esc(T('Für sie gibt es nach dem Versand eine Liste zum Ausdrucken und den QR-Code je Mitglied.'))}</p></details>` : ''}
        ${p.skip.length ? `<details class="mt10"><summary>${esc(T('Nicht dabei ({0})', [p.skip.length]))}</summary>${names(p.skip, true)}</details>` : ''}
        ${n ? `<label class="chk mt12"><input type="checkbox" id="biGuide" data-nodirty ${guide ? 'checked' : ''}> ${esc(T('E-Mail: Anleitung als PDF anhängen'))}</label>` : ''}
        <div class="btns"><button class="btn ghost" id="biX" type="button">Abbrechen</button>${n ? `<button class="btn primary" id="biGo" type="button" ${p.problem || p.busy ? 'disabled' : ''}>${esc(n === 1 ? T('1 Einladung verschicken') : T('{0} Einladungen verschicken', [n]))}</button>` : ''}</div>`, true);
      $('biX').onclick = closeDialog;
      if (!n || !$('biGo')) return;
      $('biGuide').onchange = () => { guide = $('biGuide').checked; };
      $('biGo').onclick = () => busy($('biGo'), async () => {
        if (!await ask(n === 1 ? T('1 Einladung per E-Mail verschicken?') : T('{0} Einladungen per E-Mail verschicken?', [n]), { ok: T('Verschicken') })) return;
        try { const x = await api('app/invites/bulk', 'POST', { ...body, token: p.token, confirm: true, guide }); bulkInviteProgress(x.job); }
        catch (e) {
          if (e.status !== 409) { fail(e); return; }
          const j = (await api('app/invites/bulk').catch(() => ({}))).job;   // schon ein Versand im Gang (Doppelklick, zweites Fenster): dessen Fortschritt zeigen
          if (j && !j.fin) { bulkInviteProgress(j); return; }
          fail(e); preview().catch(fail);   // Stand hat sich seit der Vorschau geändert
        }
      });
    };
    preview().catch(fail);
  }
  /** Versand im Hintergrund (src/versand.js) im offenen Fenster: el = Platz im Fenster, load = () => api('versand?ids=…') des Moduls → [Stand je Auftrag].
   *  Läuft: „Sende E-Mails … 37 von 159“ mit Balken (Push-Zahl, sobald sie feststeht); fertig: gesendet / warten / fehlgeschlagen mit Grund.
   *  Das Fenster darf zu – der Versand läuft weiter. Fragt nur, solange el im Fenster steht. onDone(stand) einmal am Ende. → Promise des ersten Stands */
  async function versandStand(el, load, { onDone } = {}) {
    let fin = false;
    const sum2 = (L, k) => L.reduce((a, j) => a + ((j.info && j.info[k]) || 0), 0);
    const draw = L => {
      const sum = k => L.reduce((a, j) => a + (j[k] || 0), 0), all = k => L.flatMap(j => j[k] || []);
      const total = sum('total'), open = sum('open'), done = total - open, failed = all('failed'), skipped = all('skipped'), waiting = sum('waiting'), sent = sum('ok');
      const push = L.some(j => j.info && j.info.push != null) ? sum2(L, 'push') : null, prep = L.some(j => j.state === 'start'), running = L.some(j => !j.fin);
      const names = X => `<div class="invlist bfl">${X.map(x => `<div style="display:grid;gap:2px"><b>${esc(x.name)}</b>${x.reason ? `<span class="muted s">${esc(T(x.reason))}</span>` : ''}</div>`).join('')}</div>`;
      el.innerHTML = running
        ? `<p class="mt0" role="status"><b>${esc(prep ? T('Versand wird vorbereitet …') : T('Sende E-Mails …'))}</b> ${prep ? '' : esc(T('{0} von {1}', [done, total]))}</p>
          <progress max="${Math.max(total, 1)}" value="${done}" style="width:100%" aria-label="${esc(T('Fortschritt'))}"></progress>
          ${push ? `<p class="muted s m-8-0-0">${esc(T('{0} per Push erreicht.', [push]))}</p>` : ''}
          <p class="muted s m-8-0-0">${esc(T('Du kannst das Fenster schließen – der Versand läuft weiter, auch nach einem Neustart.'))}</p>`
        : `${push != null && (push || !total) ? `<p class="mt0">${esc(T('{0} per Push erreicht.', [push]))}</p>` : ''}
          ${total || !push ? `<div class="bfsum"><div><b class="num">${sent}</b><span>${esc(T('gesendet'))}</span></div><div><b class="num">${waiting}</b><span>${esc(T('warten'))}</span></div><div><b class="num">${failed.length}</b><span>${esc(T('Fehler'))}</span></div></div>` : ''}
          ${L.filter(j => j.note).map(j => `<div class="banner r mt10">${esc(T('Abgebrochen: {0}', [T(j.note)]))}</div>`).join('')}
          ${waiting ? `<p class="muted s m-8-0-0">${esc(T('Wartende E-Mails gehen von selbst raus (Stundengrenze des Postfachs oder vorübergehender Fehler) – zu sehen unter Nachrichten › Gesendet.'))}</p>` : ''}
          ${failed.length ? `<details class="mt10" open><summary>${esc(T('Fehlgeschlagen ({0})', [failed.length]))}</summary>${names(failed)}</details>` : ''}
          ${skipped.length ? `<details class="mt10"><summary>${esc(T('Übersprungen ({0})', [skipped.length]))}</summary>${names(skipped)}</details>` : ''}`;
      return !running;
    };
    const tick = async () => {
      if (fin || !el.isConnected) return;
      let L; try { L = await load(); } catch (e) { if (el.isConnected) el.innerHTML = `<div class="banner r">${esc(e.message)}</div>`; setTimeout(tick, 5000); return; }   // kurz kein Netz: weiter nachfragen, der Versand läuft im Server
      if (!el.isConnected) return;
      if (draw(L || [])) { fin = true; if (onDone) onDone(L); return; }
      setTimeout(tick, 1200);
    };
    return tick();
  }
  /** Fortschritt eines laufenden Sammelversands; fertig → Ergebnis. Das Fenster darf zu – der Versand läuft weiter. */
  function bulkInviteProgress(job) {
    if (!job) return;
    if (job.fin) { bulkInviteResult(job); return; }
    const done = job.total - job.open;
    dialog(`<h2>${esc(T('Einladungen werden verschickt'))}</h2>
      <p class="mt0" id="biProg" role="status">${esc(T('{0} von {1} erledigt', [done, job.total]))}</p>
      <progress max="${job.total}" value="${done}" style="width:100%"></progress>
      <p class="muted s m-8-0-0">${esc(T('Das kann ein paar Minuten dauern. Du kannst das Fenster schließen – der Versand läuft weiter, auch nach einem Neustart.'))}</p>
      <div class="btns"><button class="btn" id="biClose" type="button">Schließen</button></div>`, true);
    let stop = false;
    $('biClose').onclick = () => { stop = true; closeDialog(); RENDER.app().catch(fail); };
    setTimeout(async () => { if (stop || !$('biProg')) return; try { bulkInviteProgress((await api('app/invites/bulk')).job); } catch (e) { fail(e); } }, 1500);
  }
  /** Ergebnis des letzten Sammelversands */
  function bulkInviteResult(job) {
    // mit QR-Knopf: Name und Grund untereinander, Knopf rechts – jede Zeile gleich gebaut, egal wie lang der Grund ist
    const names = (L, qr) => `<div class="invlist bfl">${L.map(x => qr && x.id
      ? `<div style="flex-wrap:nowrap;align-items:center"><span style="display:grid;gap:2px;min-width:0"><b>${pName(x)}</b>${x.reason ? `<span class="muted s">${esc(T(x.reason))}</span>` : ''}</span><button type="button" class="btn small" style="flex:none" data-biqr="${x.id}">${esc(T('QR-Code …'))}</button></div>`
      : `<div><b>${pName(x)}</b>${x.reason ? `<span class="muted s">${esc(T(x.reason))}</span>` : ''}</div>`).join('')}</div>`;
    dialog(`<h2>${esc(T('Sammel-Einladung'))}</h2>
      <p class="muted mt0">${esc(T('Auswahl: {0}', [T(job.label)]))} · ${esc(deTime(job.at))} · ${esc(job.by)}</p>
      <div class="bfsum"><div><b class="num">${job.sent}</b><span>${esc(T('verschickt'))}</span></div><div><b class="num">${job.failed.length}</b><span>${esc(T('Fehler'))}</span></div><div><b class="num">${job.noMail.length}</b><span>${esc(T('ohne E-Mail'))}</span></div></div>
      ${job.failed.length ? `<details class="mt10" open><summary>${esc(T('Fehlgeschlagen ({0})', [job.failed.length]))}</summary>${names(job.failed)}<p class="muted s m-8-0-0">${esc(T('Adresse in der Mitgliederverwaltung prüfen und einzeln neu einladen.'))}</p></details>` : ''}
      ${job.noMail.length ? `<details class="mt10" open><summary>${esc(T('Ohne E-Mail-Adresse ({0})', [job.noMail.length]))}</summary>${names(job.noMail, true)}</details>` : ''}
      ${job.skipped.length ? `<details class="mt10"><summary>${esc(T('Übersprungen ({0})', [job.skipped.length]))}</summary>${names(job.skipped)}</details>` : ''}
      <p class="muted s m-12-0-0">${esc(T('Vorübergehende Fehler des Mailservers holt Clubwerk von selbst nach (Nachrichten › Gesendet).'))}</p>
      <div class="btns">${job.noMail.length ? `<button class="btn" id="biPrint" type="button">${esc(T('Liste drucken'))}</button>` : ''}<button class="btn primary" id="biOk" type="button">${esc(T('Fertig'))}</button></div>`, true);
    $('biOk').onclick = () => { closeDialog(); RENDER.app().catch(fail); };
    if ($('biPrint')) $('biPrint').onclick = () => printHtml(`<div class="pr"><h1>${esc(cache.settings.clubName || '')}</h1><h2>${esc(T('Mitglieder-App: noch ohne E-Mail-Adresse'))}</h2>
      <p>${esc(T('Bitte persönlich einladen (QR-Code am Bildschirm oder Einladungsbrief) oder die E-Mail-Adresse nachtragen.'))}</p>
      <table class="tbl"><tr><th>${esc(T('Mitglied'))}</th><th>${esc(T('Grund'))}</th><th>${esc(T('Erledigt'))}</th></tr>${job.noMail.map(x => `<tr><td>${pName(x)}</td><td>${esc(T(x.reason || ''))}</td><td>☐</td></tr>`).join('')}</table></div>`);
    $('dialog').querySelectorAll('[data-biqr]').forEach(b => { b.onclick = () => { closeDialog(); appInvite(Number(b.dataset.biqr), () => RENDER.app().catch(fail)); }; });
  }

  /** Freischaltungen eines Mitglieds (für den Bearbeiten-Dialog) – speichert sofort */
  async function appBox(el, memberId) {
    const info = await api('app/member/' + memberId);
    if (info.kind === 'nichtmitglied') info.modules = info.modules.filter(m => m.nonMembers);   // Kein Mitglied (z. B. Trainer): nur Buchen, Türen, Beregnung
    if (!info.modules.length) { el.remove(); return; }
    el.innerHTML = `<h3>Mitglieder-App</h3><p class="muted s m-0-0-8">Ein QR-Code, eine PIN – das Mitglied sieht in der App nur die angehakten Bereiche. Änderungen hier gelten sofort.</p>
      <div class="row" style="align-items:center;margin-bottom:8px">${devPill(info.device)}${info.device && info.device.label ? `<span class="muted s">${esc(info.device.label)}${info.device.last_used ? ' · zuletzt ' + deTime(info.device.last_used) : ''}</span>` : ''}</div>
      ${info.device && info.device.remote ? `<div class="banner a" style="margin:0 0 10px;font-weight:400"><div>${esc(wlanWhy(stagedNames(info.modules)))} <b>${esc(T('Was tun?'))}</b> ${esc(T('Das Mitglied öffnet die App einmal im Vereinsheim im WLAN. Ist sicher, dass das Handy dem Mitglied gehört, gibst du es selbst frei: „Einladen …“ › „Bereiche im Vereins-WLAN jetzt freigeben“.'))}</div></div>` : ''}
      ${info.modules.map(m => { const a = info.access[m.id], g = (info.granted || {})[m.id]; return `<div class="row" style="align-items:center;min-height:42px"><label class="chk" style="min-width:150px"><input type="checkbox" data-am="${m.id}" ${g ? 'checked' : ''}> ${esc(m.label || m.name)}</label>
        ${m.options && m.options.profiles && g ? (() => { const pf = m.options.profiles.find(p => p.id === (a ? a.profile : m.options.defaultProfile)); return `<span class="pill" title="${esc(pf && pf.text || '')}">${esc(pf ? pf.name : '')}</span>${m.options.profilesPage && can(m.options.profilesPerm || m.perm) ? ` <a href="#" class="s" data-aplink="${esc(m.options.profilesPage)}">ändern unter ${esc(m.options.profilesLabel || m.label || m.name)}</a>` : ''}`; })() : ''}
        ${a && a.blocked && (!m.open || info.kind === 'nichtmitglied') ? '<span class="pill r">gesperrt</span>' : ''}${g ? `<span style="margin-left:auto;display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end">${flagChks(m, a, `${memberId}:${m.id}`)}${!m.away ? `<button type="button" class="pill tg${a && a.away ? ' on' : ''}" data-aw="${memberId}:${m.id}" aria-pressed="${a && a.away ? 'true' : 'false'}" title="Ausnahme: diesen Bereich auch von unterwegs nutzen (z. B. Platzwart oder Handys mit iCloud Privat-Relay)">unterwegs</button>` : ''}</span>` : ''}</div>`; }).join('')}
      <div class="row mt8"><button class="btn small primary" id="apQr">Einladen …</button>${info.device || Object.keys(info.access || {}).length ? '<button class="btn small" id="apRm">Entfernen …</button>' : ''}</div>`;
    el.dataset.nodirty = '1';
    const reload = () => appBox(el, memberId).catch(fail);
    el.querySelectorAll('[data-am]').forEach(c => { c.onchange = async () => { try { const rr = await api(`app/member/${memberId}/access`, 'PUT', { module: c.dataset.am, grant: c.checked }); toast(rr.reinvite ? 'Freigeschaltet. Das Handy wurde aus Sicherheitsgründen entkoppelt – bitte einen neuen QR-Code erzeugen.' : c.checked ? 'Freigeschaltet.' : 'Freischaltung entzogen.'); reload(); } catch (e) { fail(e); c.checked = !c.checked; } }; });
    el.querySelectorAll('[data-aplink]').forEach(l => { l.onclick = e => { e.preventDefault(); closeDialog(); go(l.dataset.aplink); }; });
    el.querySelectorAll('[data-aw]').forEach(b => { b.onclick = () => togglePill(b, async on => {
      const [id, mod] = b.dataset.aw.split(':');
      await api(`app/member/${id}/access`, 'PUT', { module: mod, away: on }); toast(on ? 'Auch von unterwegs nutzbar.' : 'Nur noch im Vereins-WLAN.');
    }); });
    bindFlags(el);
    $('apQr').onclick = () => inviteMenu(memberId, reload);
    if ($('apRm')) $('apRm').onclick = async () => { if (await appRemove(memberId, info.name, Boolean(info.device))) reload(); };
  }

  /** zusätzliche Haken eines Bereichs je Mitglied (Hook accessOptions().flags, z. B. Buchen → „Gebühren zeigen“) – gleiche Zeile wie „auch unterwegs“ */
  /* Zusatzschalter je Bereich als dezente Schaltflächen-Pills neben dem Haken (grün = an) */
  const flagChks = (m, a, key) => ((m.options && m.options.flags) || []).map(f => { const on = Boolean(a && a.flags && a.flags[f.id]); return `<button type="button" class="pill tg${on ? ' on' : ''}" data-af="${key}:${esc(f.id)}" aria-pressed="${on}" title="${esc(f.title || '')}">${esc(f.label)}</button>`; }).join('');
  const togglePill = async (b, save) => { const on = !b.classList.contains('on'); b.disabled = true; try { await save(on); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); } catch (e) { fail(e); } finally { b.disabled = false; } };
  const bindFlags = (root, after) => root.querySelectorAll('[data-af]').forEach(b => { b.onclick = () => togglePill(b, async on => {
    const [id, mod, flag] = b.dataset.af.split(':');
    await api(`app/member/${id}/access`, 'PUT', { module: mod, flags: { [flag]: on } }); toast(on ? 'Eingeschaltet.' : 'Ausgeschaltet.'); if (after) after();
  }); });

  /** Push-Benachrichtigungen: Anlässe freigeben (Recht „Einstellungen“), Stand, Testnachricht */
  async function pushCard(el) {
    const r = await api('push');
    const mayEdit = can('einstellungen');
    const byMod = [];
    for (const e of r.events) { let g = byMod.find(x => x.m === e.moduleName); if (!g) { g = { m: e.moduleName, ev: [] }; byMod.push(g); } g.ev.push(e); }
    el.innerHTML = `<h3>Benachrichtigungen</h3>
      <p class="muted s mt0">Kurze Hinweise aufs Handy (Push) aus der Mitglieder-App – auf dem iPhone in der Home-Bildschirm-App ab iOS 16.4, auf Android im Browser. Hier legst du fest, welche Anlässe es im Verein gibt; jedes Mitglied schaltet Push je Handy nur ein oder aus – welche Hinweise kommen, entscheidest du hier zentral. Es werden nur Titel und ein Satz gesendet, nichts PIN-Pflichtiges.</p>
      <div class="row" style="gap:6px 22px;margin-bottom:6px"><span class="pill${r.subs ? ' g' : ''}">${r.subs} ${r.subs === 1 ? 'Handy' : 'Handys'} angemeldet · ${r.members} ${r.members === 1 ? 'Mitglied' : 'Mitglieder'}</span></div>
      ${byMod.map(g => `<p class="muted s" style="margin:10px 0 4px"><b>${esc(g.m)}</b></p><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(min(340px,100%),1fr));gap:10px 24px;align-items:start">${g.ev.map(e => `<label class="chk" style="align-items:flex-start;margin:0"><input type="checkbox" data-pe="${esc(e.key)}" ${e.on ? 'checked' : ''} ${mayEdit ? '' : 'disabled'}><span>${esc(e.label)}${e.desc ? `<br><span class="muted s">${esc(e.desc)}</span>` : ''}${e.lead ? `<br><span class="muted s">${esc(e.lead.label || 'Vorlauf')}: <input type="number" min="5" max="10080" step="5" data-pl="${esc(e.key)}" value="${e.lead}" ${mayEdit ? '' : 'disabled'} style="width:90px;height:36px;margin-top:6px"> Minuten</span>` : ''}</span></label>`).join('')}</div>`).join('')}
      ${mayEdit ? `<div class="row" style="justify-content:space-between;align-items:flex-end;margin-top:14px">
        <div class="row" style="align-items:flex-end"><label class="f" style="width:260px">Testnachricht an<select id="pshWho"><option value="">– Mitglied wählen –</option>${r.subscribed.map(m => `<option value="${m.id}">${pName(m)}</option>`).join('')}</select></label><button class="btn" id="pshTest" ${r.subscribed.length ? '' : 'disabled'} title="${r.subscribed.length ? '' : 'Noch kein Handy für Push angemeldet'}">Senden</button></div>
        <button class="btn primary" id="pshSave">Speichern</button></div>` : ''}
      ${r.recent.length ? `<details class="mt10"><summary class="muted s">Zuletzt gesendet (${r.recent.length})</summary><table class="tbl s"><tr><th>Zeit</th><th>Mitglied</th><th>Anlass</th><th>Titel</th><th>Ergebnis</th></tr>${r.recent.map(x => `<tr><td class="nw">${deTime(x.ts)}</td><td>${esc(x.member ? lastFirst(x.member, x.kind) : '–')}</td><td>${esc(x.event)}</td><td>${esc(x.title || '')}</td><td>${x.ok ? '<span class="pill g">gesendet</span>' : `<span class="pill r">${esc(x.info || 'Fehler')}</span>`}</td></tr>`).join('')}</table></details>` : ''}`;
    if (!mayEdit) return;
    $('pshSave').onclick = () => busy($('pshSave'), async () => {
      const events = {};
      el.querySelectorAll('[data-pe]').forEach(c => { events[c.dataset.pe] = { on: c.checked }; });
      el.querySelectorAll('[data-pl]').forEach(i => { events[i.dataset.pl] = { ...(events[i.dataset.pl] || {}), lead: +i.value }; });
      try { await api('push', 'PUT', { events }); toast('Gespeichert.'); pushCard(el).catch(fail); } catch (e) { fail(e); }
    });
    $('pshTest').onclick = () => busy($('pshTest'), async () => {
      const id = +$('pshWho').value; if (!id) { toast('Bitte ein Mitglied wählen.', true); return; }
      try { const x = await api('push/test', 'POST', { memberId: id }); toast(x.ok ? `Testnachricht gesendet (${x.sent}).` : 'Nicht gesendet' + (x.skipped ? ': ' + x.skipped : ' – kein Handy mit Abo.'), !x.ok); pushCard(el).catch(fail); } catch (e) { fail(e); }
    });
  }
  /* ---------- Sonderdesigns der Mitglieder-App (src/sonderdesign.js, planung/sonderdesign.md) ----------
     Zeitraum bis 8 Wochen (nie dauerhaft), optional jedes Jahr; Bausteine: Bild für hell, Bild für dunkel, Gruß in „Für mich“.
     Bilder werden hier im Browser verkleinert (höchstens 1290 × 2796, WebP) und gemessen: Farbe oben (Schrift steht direkt auf dem Bild) und unten (Leiste). */
  const SD_SCHRIFT = { hell: { ink: '#141a16', muted: '#56625a' }, dunkel: { ink: '#e8eee9', muted: '#a7b2aa' } };   // Schrift der App (public/style.css), wie der Server prüft
  const SD_GLAS = { hell: [255, 255, 255, 0.66], dunkel: [23, 29, 25, 0.72] };   // Leiste der App: --glass aus public/style.css, Beschriftung wie .vh-tabs button (kit.css)
  const sdLum = c => { const v = c.map(x => x / 255).map(x => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  const sdRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const sdKon = (a, b) => { const x = sdLum(a), y = sdLum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const sdHex = c => '#' + c.map(x => Math.round(x).toString(16).padStart(2, '0')).join('');
  const sdDate = d => `${d.slice(8, 10)}.${d.slice(5, 7)}.`;
  const sdZeit = x => (x.jaehrlich ? `${sdDate(x.von)}–${sdDate(x.bis)}` : `${sdDate(x.von)}${x.von.slice(0, 4)}–${sdDate(x.bis)}${x.bis.slice(0, 4)}`);
  const sdTage = x => { if (!x.von || !x.bis) return 0; const md = d => d.slice(5); const u = d => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
    return x.jaehrlich ? Math.round((u((md(x.bis) < md(x.von) ? '2005-' : '2004-') + md(x.bis)) - u('2004-' + md(x.von))) / 864e5) + 1 : Math.round((u(x.bis) - u(x.von)) / 864e5) + 1; };
  /** Bild verkleinern, als WebP (sonst JPEG) speichern und messen → { data, top, url, hints } oder Fehler (throw) */
  async function sdBild(file, art) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error(T('Bitte ein Foto als JPEG, PNG oder WebP wählen.'));
    const src = URL.createObjectURL(file);
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error(T('Das Bild lässt sich nicht öffnen.'))); i.src = src; });
    URL.revokeObjectURL(src);
    const W0 = img.naturalWidth, H0 = img.naturalHeight;
    if (W0 >= H0) throw new Error(T('Bitte ein Bild im Hochformat wählen (am besten 1290 × 2796 Pixel).'));
    if (W0 < 600) throw new Error(T('Das Bild ist zu klein (mindestens 600 Pixel breit, am besten 1290).'));
    const k = Math.min(1, 1290 / W0, 2796 / H0), w = Math.round(W0 * k), h = Math.round(H0 * k);
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h; cv.getContext('2d').drawImage(img, 0, 0, w, h);
    const blobOf = (t, q) => new Promise(r => cv.toBlob(r, t, q));
    let b = null;
    for (const q of [0.8, 0.7, 0.6]) { b = await blobOf('image/webp', q); if (!b || b.type !== 'image/webp') { b = await blobOf('image/jpeg', q + 0.02); } if (b && b.size <= 400 * 1024) break; }
    if (!b || b.size > 1024 * 1024) throw new Error(T('Das Bild ist auch verkleinert noch zu groß (höchstens 1 MB).'));
    // Messen auf einer kleinen Kopie: Mittelwert und Streuung der oberen 12 %; unten alles ab 84 % (dort kann die Leiste liegen)
    const mw = 60, mh = Math.round(60 * h / w), m = document.createElement('canvas'); m.width = mw; m.height = mh;
    const mc = m.getContext('2d', { willReadFrequently: true }); mc.drawImage(img, 0, 0, mw, mh);
    const band = (y0, y1, x0 = 0, bw = mw) => { const d = mc.getImageData(x0, y0, bw, Math.max(1, y1 - y0)).data, s = [0, 0, 0], L = []; for (let i = 0; i < d.length; i += 4) { s[0] += d[i]; s[1] += d[i + 1]; s[2] += d[i + 2]; L.push(sdLum([d[i], d[i + 1], d[i + 2]])); } const n = L.length, mean = L.reduce((a, x) => a + x, 0) / n; return { c: s.map(x => x / n), sd: Math.sqrt(L.reduce((a, x) => a + (x - mean) ** 2, 0) / n) }; };
    const o = band(0, Math.round(mh * 0.12)), S = SD_SCHRIFT[art];
    if (Math.min(sdKon(sdRgb(S.ink), o.c), sdKon(sdRgb(S.muted), o.c)) < 4.5) throw new Error(art === 'hell' ? T('Oben ist das Bild zu dunkel für die Schrift im hellen Design.') : T('Oben ist das Bild zu hell für die Schrift im dunklen Design.'));
    const g = SD_GLAS[art], mi = sdRgb(S.muted), ik = sdRgb(S.ink), schrift = [0, 1, 2].map(i => mi[i] * 0.8 + ik[i] * 0.2);
    // je Feld (ein Fünftel der Breite = ein Knopf, 3 % der Höhe ≈ Unschärfe des Glases): ein Motiv unter nur einer Beschriftung mittelt sich sonst weg
    const hoch = Math.max(1, Math.round(mh * 0.03)), breit = mw / 5;
    let lesbar = true;
    for (let y = Math.round(mh * 0.84); lesbar && y <= mh - hoch; y++) for (let k = 0; lesbar && k < 5; k++) {
      const u = band(y, y + hoch, k * breit, breit);
      lesbar = sdKon(schrift, [0, 1, 2].map(i => g[i] * g[3] + u.c[i] * (1 - g[3]))) >= 4.5;
    }
    if (!lesbar) throw new Error(art === 'hell' ? T('Unten ist das Bild zu dunkel für die Leiste im hellen Design.') : T('Unten ist das Bild zu hell für die Leiste im dunklen Design.'));
    const hints = [];
    if (w < 1170) hints.push(T('Das Bild ist klein und wirkt am Handy unscharf (am besten 1290 Pixel breit).'));
    if (o.sd > 0.06) hints.push(T('Oben ist das Bild unruhig – dort steht die Schrift direkt auf dem Bild. Ein ruhiger Himmel oder eine glatte Fläche ist besser.'));
    const data = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(',')[1]); fr.readAsDataURL(b); });
    return { data, top: sdHex(o.c), url: URL.createObjectURL(b), hints };
  }
  /** Vorschau: die echten Bausteine der App (style.css, theme.css, kit.css) in einem kleinen Rahmen – statische Nachbildung von „Für mich“, ohne Mitgliederdaten.
      Die Leiste sitzt wie in der installierten App am iPhone: 34 px (unterer sicherer Bereich) höher als im Browser (bottom: 12 + 34 px). */
  function sdVorschau(art, x) {
    const bild = x[art] && x[art].url, top = x[art] && x[art].top;
    const sv = bild ? [' data-sonder-', art, ' style="--sonder-top-', art, ':', top, ';--sonder-bild-', art, ':url(&quot;', esc(bild), '&quot;)"'].join('') : '';   // Attribute wie in der App (app.js)
    const row = (d, wd, t, sub) => `<div class="vh-fm"><span class="vh-date"><b>${d}</b><span>${esc(T(wd))}</span></span><span class="vh-tx"><strong>${esc(T(t))}</strong><small>${esc(T(sub))}</small></span></div>`;
    const g = x.gruss && x.gruss.titel ? `<div class="vh-card vh-gruss"><div class="vh-hhead"><h3>${esc(x.gruss.titel)}</h3><button type="button" class="vh-hx" tabindex="-1">✕</button></div>${x.gruss.text ? `<p>${esc(x.gruss.text)}</p>` : ''}</div>` : '';
    const doc = `<!DOCTYPE html><html lang="de" data-theme="${art === 'dunkel' ? 'dark' : 'light'}"${sv}><head><meta charset="utf-8"><link rel="stylesheet" href="style.css"><link rel="stylesheet" href="theme.css"><link rel="stylesheet" href="kit.css">
      <style>html,body{overflow:hidden} body{pointer-events:none} .sd-leiste{background:var(--glass-solid);border:1px solid var(--glass-edge);bottom:46px}</style></head><body class="vh-page"><header class="vh-top"><h1>${esc(x.club || '')}</h1><p>${esc(T('Für mich'))}</p></header>
      <main class="vh-main"><div class="vh-sec">${g}<div class="vh-card"><h3>${esc(T('Als Nächstes'))}</h3><div class="vh-rows">${row('12.12.', 'Sa', 'Weihnachtsfeier', '18:00 Uhr · Vereinsheim')}${row('14.12.', 'Mo', 'Platz 2 gebucht', '18:00–19:00')}</div></div>
      <div class="vh-card"><h3>${esc(T('Zu erledigen'))}</h3><div class="vh-rows">${row('20.12.', 'So', 'Arbeitsdienst', 'noch 2 Stunden offen')}</div></div></div>
      <div class="vh-tabs sd-leiste">${['Für mich', 'Plätze', 'Dienste', 'Mehr'].map((t, i) => `<button type="button" class="${i ? '' : 'on'}"><span>${esc(T(t))}</span></button>`).join('')}</div></main></body></html>`;
    return `<figure class="sd-vs"><div class="sd-rahmen"><iframe title="${esc(T(art === 'hell' ? 'Vorschau hell' : 'Vorschau dunkel'))}" tabindex="-1" scrolling="no" srcdoc="${esc(doc)}"></iframe></div><figcaption class="muted s">${esc(T(art === 'hell' ? 'Hell' : 'Dunkel'))}${bild ? '' : ' · ' + esc(T('ohne Bild'))}</figcaption></figure>`;
  }
  async function sonderCard(el) {
    const r = await api('app/sonder');
    const ST = { jetzt: '<span class="pill g">gilt gerade</span>', naechstes: '<span class="pill">als Nächstes</span>', ueberdeckt: '<span class="pill a" title="Ein kürzerer Zeitraum gilt gerade">überdeckt</span>', abgelaufen: '<span class="pill">abgelaufen</span>' };
    const teile = x => [x.hell && T('Bild hell'), x.dunkel && T('Bild dunkel'), x.gruss && T('Gruß')].filter(Boolean).join(', ');
    el.innerHTML = `<div class="row" style="justify-content:space-between;align-items:center;margin-bottom:6px"><h3 class="m0">Sonderdesigns</h3><button class="btn" id="sdNew" type="button">+ Neues Sonderdesign</button></div>
      <p class="muted s mt0">Für einen Zeitraum von höchstens 8 Wochen zeigt die Mitglieder-App ein eigenes Hintergrundbild (je für hell und dunkel) und oben in „Für mich“ einen Gruß – z. B. im Advent oder zum Jubiläum. Überschneiden sich zwei, gilt der kürzere.</p>
      ${r.rows.length ? `<table class="tbl kompakt" id="sdTbl"><tr><th>Name</th><th>Zeitraum</th><th>Bausteine</th><th>Stand</th><th class="r">Bearbeiten</th></tr>
        ${r.rows.map(x => `<tr data-sd="${x.id}"><td><b translate="no">${esc(x.name)}</b></td><td class="nw">${esc(sdZeit(x))}${x.jaehrlich ? ` <span class="muted s">${esc(T('jedes Jahr'))}</span>` : ''}</td><td class="k-weg">${esc(teile(x))}</td><td>${ST[x.status] || ''}</td>
          <td class="r"><span class="acts"><button class="btn ico" type="button" data-sde="${x.id}" title="${esc(T('Bearbeiten …'))}" aria-label="${esc(T('Bearbeiten'))}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg></button></span></td></tr>`).join('')}</table>`
        : '<p class="empty">Noch kein Sonderdesign. Mit „+ Neues Sonderdesign“ legst du eins an, z. B. für den Advent.</p>'}`;
    labelTables(el);
    $('sdNew').onclick = () => sonderDlg(el, null, r);
    el.querySelectorAll('[data-sde]').forEach(b => { b.onclick = () => sonderDlg(el, r.rows.find(x => x.id === Number(b.dataset.sde)), r); });
  }
  function sonderDlg(el, row, r) {
    const id = row ? row.id : 0, bildUrl = (art, v) => `api/admin/app/sonder/${id}/bild/${art}?v=${encodeURIComponent(v)}`;
    const x = { club: (cache.settings && cache.settings.clubName) || '', gruss: row && row.gruss ? { ...row.gruss } : { titel: '', text: '' },
      hell: row && row.hell ? { url: bildUrl('hell', row.hell), top: row.top_hell } : null, dunkel: row && row.dunkel ? { url: bildUrl('dunkel', row.dunkel), top: row.top_dunkel } : null };
    const neu = {};   // geänderte Bilder: { data, top } oder null (entfernen)
    const hinweis = { hell: [], dunkel: [] };
    const platz = art => `<div class="sd-bild"><b>${esc(T(art === 'hell' ? 'Bild für hell' : 'Bild für dunkel'))}</b>
      <div class="row" style="gap:8px;margin-top:6px"><label class="btn small sd-wahl">${esc(T(x[art] ? 'Anderes Bild …' : 'Bild wählen …'))}<input type="file" accept="image/jpeg,image/png,image/webp" data-sdf="${art}" hidden></label>${x[art] ? `<button class="btn small" type="button" data-sdx="${art}">${esc(T('Entfernen'))}</button>` : ''}</div>
      ${hinweis[art].map(h => `<div class="banner a" style="margin:8px 0 0;font-weight:400">${esc(h)}</div>`).join('')}</div>`;
    const draw = () => {
      $('sdBilder').innerHTML = platz('hell') + platz('dunkel');
      $('sdVor').innerHTML = sdVorschau('hell', x) + sdVorschau('dunkel', x);
      sdSkalieren();
      $('sdBilder').querySelectorAll('[data-sdf]').forEach(inp => { inp.onchange = async () => {
        const art = inp.dataset.sdf, f = inp.files && inp.files[0]; if (!f) return;
        try { const b = await sdBild(f, art); neu[art] = { data: b.data, top: b.top }; x[art] = { url: b.url, top: b.top }; hinweis[art] = b.hints; draw(); }
        catch (e) { toast(e.message, true); inp.value = ''; }
      }; });
      $('sdBilder').querySelectorAll('[data-sdx]').forEach(btn => { btn.onclick = () => { const art = btn.dataset.sdx; neu[art] = null; x[art] = null; hinweis[art] = []; draw(); }; });
    };
    const dauer = () => { const v = { von: $('sdVon').value, bis: $('sdBis').value, jaehrlich: $('sdJahr').checked }; const n = sdTage(v);
      $('sdDauer').textContent = !v.von || !v.bis ? T('Ein Tag: „Von“ und „Bis“ gleich. Höchstens 8 Wochen.') : n < 1 ? T('„Bis“ liegt vor „Von“.') : n > r.maxTage ? T('{0} Tage – höchstens 8 Wochen ({1} Tage).', [n, r.maxTage]) : n === 1 ? T('1 Tag') : T('{0} Tage', [n]); };
    dialog(`<h2>${esc(T(row ? 'Sonderdesign bearbeiten' : 'Neues Sonderdesign'))}</h2>
      <div class="frm"><label class="f wall">Name<input id="sdName" maxlength="40" value="${esc(row ? row.name : '')}" placeholder="${esc(T('z. B. Advent'))}"></label>
        <label class="f">Von<input type="date" id="sdVon" value="${esc(row ? row.von : '')}"></label><label class="f">Bis<input type="date" id="sdBis" value="${esc(row ? row.bis : '')}"></label>
        <label class="chk wall"><input type="checkbox" id="sdJahr" ${row && row.jaehrlich ? 'checked' : ''}> Jedes Jahr wiederholen (nur Tag und Monat zählen, auch über den Jahreswechsel)</label></div>
      <p class="muted s m-8-0-0" id="sdDauer"></p>
      <h3 class="mt12">Hintergrundbild</h3>
      <p class="muted s mt0">Fehlt ein Bild, zeigt die App in dieser Darstellung keins – der Gruß bleibt. Mit „Hoher Kontrast“ gibt es nie ein Bild.</p>
      <div class="sd-bilder" id="sdBilder"></div>
      <details class="mt10"><summary>Bildvorgaben</summary><ul class="muted s" style="margin:8px 0 0;padding-left:18px;line-height:1.6">
        <li>${esc(T('Hochformat 1290 × 2796 Pixel, ohne Text, Logos und erkennbare Personen; nur eigene oder frei nutzbare Bilder.'))}</li>
        <li>${esc(T('Oben (bis 15 %) ruhig: dort steht der Vereinsname direkt auf dem Bild – für hell eine helle, für dunkel eine dunkle Fläche.'))}</li>
        <li>${esc(T('Mitte (15–65 %) ruhig mit weichen Lichtern, ohne Motive – dort liegen die Karten.'))}</li>
        <li>${esc(T('Motive zwischen 65 und 83 %, mit vollständigem Fuß, mindestens 10 % vom Rand; darunter (83–100 %) nur glatter Boden – dort liegt die Leiste.'))}</li></ul></details>
      <h3 class="mt12">Gruß in „Für mich“</h3>
      <div class="frm"><label class="f wall">Überschrift<input id="sdTitel" maxlength="40" value="${esc(x.gruss.titel)}" placeholder="${esc(T('z. B. Frohe Weihnachten'))}"></label>
        <label class="f wall">Text<textarea id="sdText" maxlength="200" rows="3">${esc(x.gruss.text)}</textarea></label></div>
      <p class="muted s m-8-0-0">Reiner Text ohne Links und Emojis, höchstens 200 Zeichen. Das Mitglied kann ihn mit ✕ ausblenden; ändert ihr ihn, erscheint er neu.</p>
      <h3 class="mt12">Vorschau</h3><div class="sd-vor" id="sdVor"></div>
      ${row ? '<div class="dz"><button class="btn ghost danger" id="sdDel" type="button">Löschen …</button></div>' : ''}
      <div class="btns"><button class="btn ghost" id="sdNo" type="button">Abbrechen</button><button class="btn primary" id="sdOk" type="button">Speichern</button></div>`, true);
    draw(); dauer();
    ['sdVon', 'sdBis', 'sdJahr'].forEach(k => { $(k).addEventListener('input', dauer); $(k).addEventListener('change', dauer); });
    const gr = () => { x.gruss = { titel: $('sdTitel').value.trim(), text: $('sdText').value.trim() }; $('sdVor').innerHTML = sdVorschau('hell', x) + sdVorschau('dunkel', x); sdSkalieren(); };
    $('sdTitel').addEventListener('change', gr); $('sdText').addEventListener('change', gr);
    $('sdNo').onclick = closeDialog;
    if ($('sdDel')) $('sdDel').onclick = async () => {
      if (!await ask(T('„{0}“ löschen?', [row.name]) + '\n\n' + T('Die Mitglieder-App zeigt das Sonderdesign danach nicht mehr.'))) return;
      try { await api('app/sonder/' + id, 'DELETE'); closeDialog(); toast(T('Gelöscht.')); sonderCard(el).catch(fail); } catch (e) { fail(e); }
    };
    $('sdOk').onclick = () => busy($('sdOk'), async () => {
      gr();
      const body = { name: $('sdName').value, von: $('sdVon').value, bis: $('sdBis').value, jaehrlich: $('sdJahr').checked, gruss: x.gruss };
      for (const art of ['hell', 'dunkel']) if (art in neu) body[art] = neu[art];
      try { await api(row ? 'app/sonder/' + id : 'app/sonder', row ? 'PUT' : 'POST', body); closeDialog(); toast(T('Gespeichert – die App zeigt es im eingestellten Zeitraum.')); sonderCard(el).catch(fail); } catch (e) { fail(e); }
    });
  }
  /** Vorschau-Rahmen (390 px breite App) auf die verfügbare Breite verkleinern */
  function sdSkalieren() { document.querySelectorAll('.sd-rahmen').forEach(f => { const i = f.querySelector('iframe'); if (i && f.clientWidth) i.style.transform = `scale(${(f.clientWidth + 1) / 390})`; }); }   // + 1: das Bild reicht immer über den Rand – beim Runden blieb sonst unten ein heller Strich
  window.addEventListener('resize', sdSkalieren);
  /** SMS-Stick für den zweiten Faktor: Anschluss wählen, prüfen, einschalten, Test-SMS */
  async function smsCard(el) {
    const x = await api('app/sms');
    const st = x.status;
    const opts = [...new Set([x.device, ...x.candidates].filter(Boolean))];
    el.innerHTML = `<h3>Bestätigung per SMS <span class="pill ${x.ready ? 'g' : ''}" style="margin-left:6px">${x.ready ? 'an' : 'aus'}</span></h3>
      <p class="muted s mt0">Zweiter Faktor für Einladungen per E-Mail oder Brief: Wer die App <b>von unterwegs</b> freischaltet, bekommt einen Code per SMS an die Handynummer aus der Mitgliederverwaltung. Dafür steckt ein LTE-USB-Stick mit SIM-Karte (ohne SIM-PIN) am Home-Assistant-Rechner – ohne Internet, ohne fremden Dienst. Ohne SMS (oder ohne Handynummer) schalten sich Türen und Beregnung erst beim ersten Öffnen im Vereins-WLAN frei.</p>
      <div class="row" style="align-items:flex-end;gap:10px"><label class="f fx1-240">Anschluss des Sticks<select id="smsDev"><option value="">– wählen –</option>${opts.map(d => `<option value="${esc(d)}" ${d === x.device ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></label>
        <button class="btn" id="smsFind" type="button">Anschlüsse suchen</button><button class="btn primary" id="smsSave" type="button">Speichern</button></div>
      ${st ? `<div class="row" style="margin-top:10px;gap:6px;align-items:center">${st.ok ? '<span class="pill g">bereit</span>' : `<span class="pill r">${esc(st.error || 'nicht bereit')}</span>`}${st.model ? `<span class="pill">${esc(st.model)}</span>` : ''}${st.operator ? `<span class="pill">${esc(st.operator)}</span>` : ''}${st.signal != null ? `<span class="pill">Empfang ${st.signal} %</span>` : ''}</div>` : ''}
      <div class="row" style="align-items:center;gap:10px;margin-top:12px"><label class="chk"><input type="checkbox" id="smsOn" ${x.on ? 'checked' : ''} ${x.device ? '' : 'disabled'}> SMS-Bestätigung einschalten</label></div>
      <div class="row" style="align-items:flex-end;gap:10px;margin-top:12px"><label class="f" style="width:240px">Test an Handynummer<input id="smsNo" inputmode="tel" placeholder="0170 1234567"></label><button class="btn" id="smsTest" type="button" ${x.device ? '' : 'disabled'}>Test-SMS senden</button></div>
      <p class="muted s m-10-0-0">Geeignet sind LTE-Sticks mit seriellem Anschluss (AT-Befehle), nicht solche im „HiLink“-/Router-Modus. Nach dem Einstecken das Add-on einmal neu starten, dann „Anschlüsse suchen“. Je Mitglied höchstens 3 SMS am Tag.</p>`;
    $('smsFind').onclick = () => busy($('smsFind'), async () => {
      try { const d = await api('app/sms/detect', 'POST', {}); const ok = d.ports.filter(p => p.answers);
        if (!d.ports.length) return toast('Kein serieller Anschluss gefunden – ist der Stick eingesteckt und das Add-on danach neu gestartet?', true);
        $('smsDev').innerHTML = '<option value="">– wählen –</option>' + d.ports.map(p => `<option value="${esc(p.device)}">${esc(p.device)}${p.answers ? ' – antwortet' : ''}</option>`).join('');
        if (ok.length) $('smsDev').value = ok[0].device;
        toast(ok.length ? `${ok.length} Anschluss/Anschlüsse antworten – der erste ist ausgewählt.` : 'Anschlüsse gefunden, aber keiner antwortet auf AT-Befehle.', !ok.length);
      } catch (e) { fail(e); } });
    $('smsSave').onclick = () => busy($('smsSave'), async () => { try { await api('app/sms', 'PUT', { device: $('smsDev').value }); toast('Gespeichert.'); smsCard(el).catch(fail); } catch (e) { fail(e); } });
    $('smsOn').onchange = async () => { try { await api('app/sms', 'PUT', { on: $('smsOn').checked }); toast($('smsOn').checked ? 'SMS-Bestätigung eingeschaltet.' : 'SMS-Bestätigung ausgeschaltet.'); smsCard(el).catch(fail); } catch (e) { fail(e); $('smsOn').checked = !$('smsOn').checked; } };
    $('smsTest').onclick = () => busy($('smsTest'), async () => { try { const t = await api('app/sms/test', 'POST', { number: $('smsNo').value }); toast(`Test-SMS an ${t.to} verschickt.`); } catch (e) { fail(e); } });
  }
  RENDER.app = async () => {
    const bulkPre = sget('cw_apbulk');   // Hinweis „Neuer Bereich: für wen freigeben?“ → Fenster gleich mit diesem Bereich öffnen
    if (bulkPre) { try { sessionStorage.removeItem('cw_apbulk'); } catch (e) { /* egal */ } sset('cw_appsec', 'mitglieder'); }
    const r = await api('app');
    // Reiter nach Recht: Mitglieder freischalten (Mitglieder anlegen oder Recht eines Bereichs) · Bereiche, Benachrichtigungen, Name (Mitglieder-App einrichten) · Verbindung, Sicherheit (Einstellungen)
    const mayMem = r.mayMembers !== false, mayCfg = can('app') || can('einstellungen'), mayNet = can('einstellungen');
    const mods = r.modules;
    const oldN = r.rows.filter(x => x.device && x.device.oldAddress).length;
    // Freigaben in einem Satz: „alle Bereiche“, „alle außer Beregnung“, „keine“ oder die Anzahl – bearbeitet wird im Fenster
    const wlanNames = stagedNames(mods), nWlan = r.rows.filter(x => x.device && x.device.remote).length;
    const nExp = r.rows.filter(x => x.device && x.device.status === 'abgelaufen').length;
    // letzter Sammelversand: solange er läuft, und danach so lange, wie seine Einladungen gelten
    const ib = r.inviteBulk && (!r.inviteBulk.fin || Date.now() - Date.parse(r.inviteBulk.fin) < r.security.inviteMailDays * 86400000) ? r.inviteBulk : null;
    const apMods = x => mods.filter(m => !(x.kind === 'nichtmitglied' && !m.nonMembers));
    const apName = m => m.label || m.name;
    const apSum = x => {
      const all = apMods(x), on = all.filter(m => (x.granted || {})[m.id]), off = all.filter(m => !(x.granted || {})[m.id]);
      if (!on.length) return T('keine');
      if (!off.length) return T('alle Bereiche');
      if (off.length <= 2 && on.length > off.length) return T('alle außer {0}', [off.map(apName).join(', ')]);
      return on.length === 1 ? T('1 Bereich') : T('{0} Bereiche', [on.length]);
    };
    const apSumTitle = x => { const on = apMods(x).filter(m => (x.granted || {})[m.id]); return on.map(m => apName(m) + (x.access[m.id] && x.access[m.id].away && !m.away ? ' (' + T('auch unterwegs') + ')' : '')).join(', '); };
    const openAppDlg = id => {
      const x = r.rows.find(y => y.member_id === id); if (!x) return;
      dialog(`<h2>${pName(x)}</h2><div class="card" id="apDlg" style="box-shadow:none;padding:0;border:0;background:none"></div><div class="btns"><button class="btn" id="apDlgX">Schließen</button></div>`);
      appBox($('apDlg'), id).catch(fail);
      $('apDlgX').onclick = () => { closeDialog(); RENDER.app().catch(fail); };
    };
    const FIL = { alle: () => true, mit: x => x.device && x.device.status === 'gekoppelt', ohne: x => !x.device || x.device.status !== 'gekoppelt', eing: x => x.device && x.device.status === 'eingeladen', wlan: x => x.device && x.device.remote, alt: x => x.device && x.device.oldAddress, browser: x => x.device && x.device.status === 'gekoppelt' && !x.device.app };
    let filt = FIL[cache.apFilter] ? cache.apFilter : 'alle';
    // abgelehnte Tunnel-Anfrage der letzten 24 Stunden: Hinweis, damit der Vorstand ein falsch erkanntes Cloudflared-Add-on bemerkt
    const rj = r.tunnel.lastReject && Date.now() - Date.parse(r.tunnel.lastReject.at) < 24 * 3600000 ? r.tunnel.lastReject : null;
    $('main').innerHTML = `<h2 class="page">Mitglieder-App</h2>
      <p class="lead">Mitglieder bekommen <b>eine Einladung</b> (QR-Code, E-Mail oder Brief), nutzen <b>eine PIN</b> und sehen in der App, was für sie freigeschaltet ist.</p>
      ${mayCfg ? `<div class="card" id="apSet" data-set="einstellungen"><h3>Adresse & Aussehen</h3>
        <div class="frm"><label class="f">Adresse im Vereins-WLAN<input id="apUrl" ${can('einstellungen') ? '' : 'disabled title="Nur mit dem Recht „Einstellungen“"'} value="${esc(r.lanUrl || '')}" placeholder="${r.https ? 'https' : 'http'}://${esc(location.hostname)}:${r.port || 5001}"></label>
          <label class="f">Name auf dem Homescreen<input id="apName" maxlength="20" value="${esc(r.name)}"></label>
        ${mayNet ? `<label class="f">Öffentliche Adresse der App<input id="apExtUrl" ${can('einstellungen') ? '' : 'disabled'} value="${esc(r.tunnel.url)}" placeholder="https://app.meinverein.de"></label>
          <label class="chk" style="height:40px"><input type="checkbox" id="apExtOn" ${can('einstellungen') ? '' : 'disabled'} ${r.tunnel.on ? 'checked' : ''}> Von unterwegs erreichbar</label>` : ''}
        </div>
        ${r.lanHint ? `<div class="banner a" id="apPortHint" style="margin:10px 0 0;font-weight:400"><div>Port fehlt – meinst du <b>${esc(r.lanHint.vorschlag)}</b>? Die App läuft auf Port ${r.port || 5001}, ohne Port landet das Handy auf Port 443 und kommt nicht durch.<div class="btns" style="margin:8px 0 0;justify-content:flex-start"><button class="btn" id="apPortTake">So übernehmen</button></div></div></div>` : ''}
        <div class="btns"><a class="btn" id="apTest" target="_blank" rel="noopener">Testen ↗</a>${mayNet ? `<button class="btn" id="apExtTest" ${can('einstellungen') && r.tunnel.url ? '' : 'disabled'}>Verbindung prüfen</button>` : ''}<button class="btn primary" id="apSave">Speichern</button></div>
        ${!r.lanUrl && !(r.tunnel && r.tunnel.on) ? `<div class="banner a" style="margin:10px 0 0;font-weight:400">Noch keine Adresse eingetragen – im QR-Code landet <b>${r.https ? 'https' : 'http'}://${esc(location.hostname)}:${r.port || 5001}</b>. ${/\.local$/i.test(location.hostname) ? 'Adressen mit „.local“ öffnen manche Handys nicht – besser ohne „.local“ (z. B. <b>' + (r.https ? 'https' : 'http') + '://' + esc(location.hostname.replace(/\.local$/i, '')) + ':' + (r.port || 5001) + '</b>) oder mit der IP-Adresse von Home Assistant.' : ''}</div>` : ''}
        <p class="muted s m-8-0-0">${r.tunnel && r.tunnel.on ? `<span>Im QR-Code landet die öffentliche Adresse ${esc(r.url)} – die Adresse hier nutzt die App im Vereinsheim als lokale Route (nur mit https).</span>` : '<span>Diese Adresse landet im QR-Code.</span>'} Leer lassen = Adresse, unter der die Verwaltung gerade geöffnet ist, mit Port ${r.port || 5001}. ${r.https ? 'Mit HTTPS hier den Namen eintragen, für den das Zertifikat gilt (z. B. <code>https://dein-verein.duckdns.org:' + (r.port || 5001) + '</code>) – mit einer IP-Adresse meldet das Handy einen Zertifikatsfehler.' : `Bei Fernzugriff (z. B. Nabu Casa) oder wenn Handys „.local“-Adressen nicht öffnen, hier die Adresse im Vereins-WLAN eintragen – den Gerätenamen ohne „.local“ (z. B. <code>http://homeassistant:${r.port || 5001}</code>) oder die IP-Adresse (z. B. <code>http://192.168.178.20:${r.port || 5001}</code>).`} Mit „Testen“ prüfen.</p>
        ${mayNet ? `<p class="muted s m-12-0-0"><span class="pill ${r.tunnel.on ? 'g' : ''}">Von unterwegs ${r.tunnel.on ? 'an' : 'aus'}</span></p>
        <p class="muted s mt0">Über einen <b>Cloudflare Tunnel</b> wird nur die Mitglieder-App aus dem Internet erreichbar – ohne offenen Port am Router. Verwaltung, Tablet und Beregnung bleiben im Vereins-WLAN, auch wenn der Tunnel falsch eingestellt ist.</p>
        ${rj ? `<div class="banner a" style="margin:10px 0 0;font-weight:400">${rj.why === 'aus' ? `Zuletzt wurde eine Tunnel-Anfrage von ${esc(rj.ip)} abgelehnt (${esc(deTime(rj.at))}), weil der externe Zugang ausgeschaltet war.`
          : rj.why === 'direkt' ? `Zuletzt wurde eine direkte Anfrage aus dem Internet von ${esc(rj.ip)} abgewiesen (${esc(deTime(rj.at))}). Das deutet auf eine Portfreigabe am Router hin – bitte dort entfernen. Von unterwegs ist nur der Cloudflare Tunnel vorgesehen.`
          : `Zuletzt wurde eine Tunnel-Anfrage von ${esc(rj.ip)} abgelehnt (${esc(deTime(rj.at))}). Kommt sie vom Cloudflared-Add-on, unten unter „Tunnel-Quelle“ diese Adresse übernehmen.`}</div>` : ''}
        <details class="mt10"><summary>So richtest du den Zugang von unterwegs ein</summary>
        <ol class="muted s" style="margin:12px 0 0;padding-left:18px;line-height:1.6">
          <li>Kostenloses Konto bei Cloudflare, eure Domain dort verwalten lassen (z. B. <code>meinverein.de</code>).</li>
          <li>Cloudflare → Zero Trust → Networking → Tunnels → „Tunnel erstellen“ (Cloudflared, Docker) → Token kopieren.</li>
          <li>In Home Assistant das Add-on <b>Cloudflared</b> installieren, den Token unter „Tunnel token“ eintragen, starten.</li>
          <li>Im Tunnel unter „Routes“ → „Add route“ → „Published application“ anlegen: <code>app.meinverein.de</code> → Dienst-URL <code>${r.https ? 'https' : 'http'}://${/^\d+\.\d+\.\d+\.\d+$/.test(location.hostname) ? esc(location.hostname) : 'IP-Adresse-von-Home-Assistant'}:${r.port || 5001}</code>${r.https ? ', unter „TLS“ den Ursprungs-Servernamen (Name eures Zertifikats) eintragen' : ''}. <b>Nur diesen Port</b> freigeben.</li>
          <li>Hier die Adresse eintragen, einschalten, „Verbindung prüfen“ – neue QR-Codes enthalten dann die öffentliche Adresse und funktionieren im WLAN und unterwegs.</li></ol>
        </details>
        <p class="muted s m-8-0-0">Bereits gekoppelte Handys behalten die alte Adresse – für unterwegs bitte einen neuen QR-Code erzeugen.${oldN ? ` <b>${oldN === 1 ? '1 Handy mit alter Adresse' : `${oldN} Handys mit alter Adresse`}</b> – Filter „alte Adresse“ unten.` : ''}</p>
        ` : ''}</div>` : ''}
      ${r.tunnel.on && r.mayExt ? `<div class="card" id="apSrc" data-set="einstellungen"><h3>Tunnel-Quelle</h3>
        <p class="muted s m-0-0-8">Von welcher Adresse im Home-Assistant-Netz der Cloudflare Tunnel ankommt. Festgelegt glaubt die App die Absenderangabe des Tunnels nur noch dieser einen Adresse – auch nicht mehr dem Proxy-Add-on aus der Add-on-Konfiguration; kein anderes Add-on kann sich dann als Tunnel ausgeben. Empfohlen, sobald der Tunnel läuft. Startet das Cloudflared-Add-on später unter einer anderen Adresse, steht oben „abgelehnt“ mit der neuen Adresse – dann hier neu festlegen.</p>
        <div class="row" style="align-items:center;gap:10px">${r.tunnel.src ? `<span class="pill g">Festgelegt: ${esc(r.tunnel.src)}</span><button class="btn" id="apSrcOff" type="button">Wieder jede Adresse im Add-on-Netz zulassen</button>`
          : r.tunnel.lastOk ? `<span class="pill">Zuletzt gesehen: ${esc(r.tunnel.lastOk.ip)}</span><button class="btn primary" id="apSrcSet" type="button" data-ip="${esc(r.tunnel.lastOk.ip)}">Nur diese Quelle zulassen</button>`
          : '<span class="muted s">Noch keine Anfrage über den Tunnel seit dem letzten Neustart – einmal die öffentliche Adresse aufrufen, dann diese Seite neu laden.</span>'}
          ${r.tunnel.lastReject && r.tunnel.lastReject.why === 'quelle' && r.tunnel.src ? `<button class="btn" id="apSrcNew" type="button" data-ip="${esc(r.tunnel.lastReject.ip)}">Neue Quelle ${esc(r.tunnel.lastReject.ip)} übernehmen</button>` : ''}</div></div>` : ''}
      ${mayNet ? `<div class="card" id="apSec" data-set="einstellungen"><h3>Sicherheit</h3>
        <div class="row" style="align-items:flex-end">
          <label class="f" style="width:200px">QR-Code gültig<select id="apHours" ${can('einstellungen') ? '' : 'disabled'}>${[1, 24, 168].map(h => `<option value="${h}" ${r.security.inviteHours === h ? 'selected' : ''}>${hoursTxt(h)}</option>`).join('')}</select></label>
          <label class="f" style="width:200px">E-Mail/Brief gültig<select id="apDays" ${can('einstellungen') ? '' : 'disabled'}>${[2, 7, 14].map(d => `<option value="${d}" ${r.security.inviteMailDays === d ? 'selected' : ''}>${d} Tage</option>`).join('')}</select></label>
          <button class="btn primary" id="apSecSave" ${can('einstellungen') ? '' : 'disabled'}>Speichern</button></div>
        <label class="chk mt12"><input type="checkbox" id="apLink" data-nodirty ${can('einstellungen') ? '' : 'disabled'} ${r.security.allowLink ? 'checked' : ''}> QR-Code auch als Link zum Weiterschicken anbieten (weniger sicher)</label>
        <div class="row" style="margin-top:12px;gap:8px">
          <span class="pill ${r.https ? 'g' : 'a'}">${r.https ? 'HTTPS an' : 'ohne HTTPS'}</span>
          <span class="muted s">${r.https ? 'Die App ist verschlüsselt.' : 'Im WLAN unverschlüsselt – HTTPS in Home Assistant unter Add-on → Konfiguration → „HTTPS für alle Geräte“ einschalten (Anleitung).'} Nach 5 falschen PINs ist das Handy 5 Minuten gesperrt, ab dem 10. Fehlversuch 30 Minuten, nach ${r.security.blockAfter} ganz – dann hilft nur ein neuer QR-Code. Wer davon erfährt, steht unter Einstellungen › Sicherheit.</span></div></div>` : ''}
      ${can('einstellungen') ? '<div class="card" id="smsCard" data-nodirty data-set="einstellungen"><h3>Bestätigung per SMS</h3><p class="muted s mt0">Lade …</p></div>' : ''}
      ${mayCfg ? '<div class="card" id="sdCard" data-nodirty data-set="einstellungen"><h3>Sonderdesigns</h3><p class="muted s mt0">Lade …</p></div>' : ''}
      ${mayCfg && mods.length ? `<div class="card" id="apAreas" data-nodirty data-set="bereiche"><h3>Bereiche der App</h3>
        <p class="muted s mt0">Welche Bereiche die App zeigt, wer sie sieht, womit sie startet und in welcher Reihenfolge sie stehen.</p>
        <div class="ds-scroll"><table class="tbl kompakt" id="apAreaTbl"><tr><th>Bereich</th><th>Für wen</th>${mayNet ? '<th>Von unterwegs</th>' : ''}<th>Beim Freischalten</th><th>Start</th><th>Reihenfolge</th></tr><tbody id="bgRows"></tbody></table></div>
        <p class="muted s m-10-0-0">Aus = der Bereich ist für alle weg, Freischaltungen bleiben erhalten. „Von unterwegs“: ohne Haken nur im Vereins-WLAN.${mayNet ? ` ${!r.tunnel.on ? '<span class="pill">Tunnel aus</span> Alle Bereiche gelten als im Vereinsheim genutzt.' : r.tunnel.lanHttps ? '<span class="pill g">Lokale Route eingerichtet</span>' : '<span class="pill a">Lokale Route fehlt</span> Über die öffentliche Adresse gelten diese Bereiche im Vereinsheim als „unterwegs“.'}` : ''}</p>
        ${r.kontoOn ? `<label class="chk mt12"><input type="checkbox" id="bgKonto" ${r.formeKonto ? 'checked' : ''}> „Für mich“ zeigt auch das offene Thekenkonto (noch nicht abgerechnete Buchungen)</label>` : ''}
        <div class="btns"><button class="btn primary" id="bgSave">Speichern</button></div></div>` : ''}
      ${mayCfg ? `<div class="card" id="pushCard" data-nodirty data-set="push"><h3>Benachrichtigungen</h3><p class="muted s mt0">Lade …</p></div>` : ''}
      ${mayMem ? `<div class="card" data-set="mitglieder"><h3>Mitglied freischalten</h3>
        <div class="row"><label class="f fx1-220">Mitglied<select id="apNew"><option value="">– Mitglied wählen –</option>${r.members.map(m => `<option value="${m.id}">${pName(m)}${m.kind === 'nichtmitglied' ? ' (Kein Mitglied)' : ''}</option>`).join('')}</select></label>
          <button class="btn primary" id="apGo" style="align-self:flex-end">Freischalten & einladen …</button></div>
        <div class="row" style="margin-top:10px;gap:6px 22px;align-items:center"><span class="muted s">In der App:</span>${mods.map(m => `<label class="chk"><input type="checkbox" data-nm="${m.id}" ${m.preselect ? 'checked' : ''}> ${esc(m.label || m.name)}</label>`).join('')}</div>
        <p class="muted s m-10-0-0">Nur das freigeschaltete Handy funktioniert. Es ist dieselbe PIN wie im Verkauf am Tablet: Wer dort schon eine hat, gibt sie beim Freischalten ein; wer noch keine hat, legt sie in der App fest und sie gilt dann auch am Tablet.</p></div>
      <div class="card" data-set="mitglieder"><div class="row" style="justify-content:space-between;align-items:center;margin-bottom:6px"><h3 class="m0">Freigeschaltete Mitglieder <span class="muted s">(${r.rows.length})</span></h3><div class="row" style="gap:8px">${r.bulkCan ? '<button class="btn" id="apBulkAcc" type="button">Bereich freigeben …</button>' : ''}<button class="btn" id="apBulk" type="button">Einladungen verschicken …</button></div></div>
        ${r.bulkLast ? `<p class="muted s m-0-0-10" id="apBulkLast">${esc(T('Letzte Sammel-Freigabe: „{0}“ für {1} ({2}, {3}).', [T(r.bulkLast.label), r.bulkLast.n === 1 ? T('1 Mitglied') : T('{0} Mitglieder', [r.bulkLast.n]), deTime(r.bulkLast.at), r.bulkLast.by]))}${r.bulkLast.undo ? ` <button class="btn small" id="apBulkUndo" type="button">Zurücknehmen …</button>` : ''}</p>` : ''}
        ${ib ? `<p class="muted s m-0-0-10" id="apInvLast">${esc(ib.fin ? T('Letzte Sammel-Einladung: {0} verschickt, {1} fehlgeschlagen, {2} ohne E-Mail-Adresse ({3}, {4}).', [ib.sent, ib.failed.length, ib.noMail.length, deTime(ib.at), ib.by]) : T('Einladungen werden verschickt: {0} von {1} erledigt.', [ib.total - ib.open, ib.total]))} <button class="btn small" id="apInvRes" type="button">${esc(ib.fin ? T('Ergebnis …') : T('Fortschritt …'))}</button></p>` : ''}
        ${r.rows.length ? `<div class="chips" id="apFil" role="group" aria-label="Filter" style="margin-bottom:10px">${[['alle', 'Alle'], ['mit', 'mit Handy'], ['ohne', 'ohne Handy'], ['eing', 'eingeladen'], ['browser', 'nur im Browser'], ['wlan', 'erst im WLAN öffnen'], ['alt', 'alte Adresse']].filter(([k]) => !['alt', 'eing', 'wlan', 'browser'].includes(k) || r.rows.some(FIL[k]))
          .map(([k, l]) => `<button type="button" data-f="${k}" class="${filt === k ? 'on' : ''}">${l} <span class="cnt">${r.rows.filter(FIL[k]).length}</span></button>`).join('')}</div>
          <div class="row" id="apInvRow" style="gap:8px;margin-bottom:10px"><button class="btn" id="apInvAll" type="button">${esc(T('Alle einladen …'))}</button>${nExp ? `<button class="btn" id="apInvExp" type="button">${esc(T('Abgelaufene neu einladen …'))} <span class="cnt">${nExp}</span></button>` : ''}</div>
          ${nWlan ? `<div class="banner a" id="apWlanHint" style="margin:0 0 10px;font-weight:400"><div>${esc(wlanWhyAll(wlanNames))} <b>${esc(T('Was tun?'))}</b> ${esc(T('Das Mitglied öffnet die App einmal im Vereinsheim im WLAN. Ist sicher, dass das Handy dem Mitglied gehört, gibst du es selbst frei: „Einladen …“ › „Bereiche im Vereins-WLAN jetzt freigeben“.'))}</div></div>` : ''}
          <table class="tbl kompakt" id="apTbl"><tr><th>Mitglied</th><th>Handy</th><th>Freigaben</th><th class="hide-md nw">Zuletzt benutzt</th><th class="r">Rechte · Einladen · Entfernen</th></tr>
          ${r.rows.map(x => `<tr data-row="${x.member_id}"><td><b>${pName(x)}</b>${x.kind === 'nichtmitglied' ? ' <span class="pill">Kein Mitglied</span>' : ''}${x.device && x.device.last_used ? `<span class="k-sum muted s">${esc(T('zuletzt {0}', [deTime(x.device.last_used)]))}</span>` : ''}</td><td>${devPill1(x.device, wlanNames)}</td><td class="nw k-neben" title="${esc(apSumTitle(x))}">${esc(apSum(x))}</td>
            <td class="muted s hide-md k-weg k-dash nw">${x.device && x.device.last_used ? deTime(x.device.last_used) : '–'}</td>
            <td class="r"><span class="acts"><button class="btn ico" data-ae="${x.member_id}" title="Freigaben bearbeiten …" aria-label="Freigaben bearbeiten"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/></svg></button><button class="btn ico" data-aq="${x.member_id}" title="Einladen (QR-Code, E-Mail, Brief) …" aria-label="Einladen"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m3.5 7 8.5 6 8.5-6"/></svg></button><button class="btn ico danger-h" data-ad="${x.member_id}" title="Aus der App entfernen …" aria-label="Entfernen"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg></button></span></td></tr>`).join('')}</table>
          <p class="empty" id="apNone" style="display:none">Niemand in dieser Auswahl.</p>`
          : '<p class="empty">Noch niemand freigeschaltet.</p>'}</div>` : ''}
      <div class="card" data-set="mitglieder" id="apGuideCard"><h3>Anleitung für Mitglieder</h3>
        <p class="muted s mt0">${esc(T('Zwei Seiten mit Bildern: Einladung öffnen, PIN festlegen, App auf iPhone und Android einrichten. Mit eurem Vereinsnamen, eurer Vereinsfarbe und den eingestellten Gültigkeiten – zum Ausdrucken, Aushängen oder Weitergeben. Beim Einladen per E-Mail oder Brief kann sie mitgehen.'))}</p>
        <div class="row"><button class="btn" id="apGuide" type="button">Anleitung für Mitglieder (PDF)</button></div></div>`;
    // Unterbereiche wie in den Einstellungen; Punkt am Reiter, wenn dort etwas zu tun ist
    const APP_SECS = [['mitglieder', 'Mitglieder'], ['bereiche', 'Bereiche'], ['push', 'Benachrichtigungen'], ['einstellungen', 'Einstellungen']];
    sectionize({ secs: APP_SECS, keyOf: () => 'mitglieder', store: 'cw_appsec', label: 'Bereiche der Mitglieder-App',
      badges: { einstellungen: !mayNet ? false : rj ? (rj.why === 'direkt' ? 'Anfrage aus dem Internet abgewiesen' : 'Tunnel-Anfrage abgelehnt') : oldN ? 'Handys mit alter Adresse' : r.security.sms && r.security.sms.on && !r.security.sms.ready ? 'SMS-Stick nicht bereit' : false,
        mitglieder: r.rows.some(FIL.wlan) ? 'Handys müssen einmal im Vereins-WLAN geöffnet werden' : false } });
    watch($('apSet')); watch($('apSec'));
    $('apGuide').onclick = () => guideDownload();
    const setTest = () => { $('apTest').href = ($('apUrl').value.trim() || `${r.https ? 'https' : 'http'}://${location.hostname}:${r.port || 5001}`).replace(/\/+$/, '') + '/'; };
    if ($('apSet')) { $('apUrl').addEventListener('input', setTest); setTest(); }
    if ($('apPortTake')) $('apPortTake').onclick = () => busy($('apPortTake'), async () => { try { await api('settings/app', 'PUT', { url: r.lanHint.vorschlag }); toast('Gespeichert.'); RENDER.app().catch(fail); } catch (e) { fail(e); } });
    if ($('apSave')) $('apSave').onclick = () => busy($('apSave'), async () => { try {
      await api('settings/app', 'PUT', can('einstellungen') ? { url: $('apUrl').value, name: $('apName').value } : { name: $('apName').value });
      if ($('apExtUrl')) { await api('settings/app', 'PUT', { tunnelUrl: $('apExtUrl').value }); await api('settings/app', 'PUT', { tunnel: $('apExtOn').checked }); }
      clean(); toast($('apExtOn') && $('apExtOn').checked ? 'Gespeichert – von unterwegs erreichbar.' : 'Gespeichert.'); RENDER.app().catch(fail);
    } catch (e) { fail(e); } });
    if ($('apExtTest')) $('apExtTest').onclick = async () => {
      $('apExtTest').disabled = true;
      try { const t = await api('app/tunnel-check', 'POST', {}); if (t.ok) toast(t.on ? 'Die Mitglieder-App ist von außen erreichbar.' : 'Erreichbar – jetzt noch „eingeschaltet“ setzen und speichern.'); else toast(t.error, true); }
      catch (e) { fail(e); } finally { $('apExtTest').disabled = false; }
    };
    if ($('apSec')) $('apSecSave').onclick = async () => { try { await api('settings/app', 'PUT', { inviteHours: Number($('apHours').value), inviteMailDays: Number($('apDays').value), allowLink: $('apLink').checked }); clean(); toast('Gespeichert.'); } catch (e) { fail(e); } };
    if ($('apSec')) $('apLink').onchange = async () => { try { await api('settings/app', 'PUT', { allowLink: $('apLink').checked }); toast($('apLink').checked ? 'Link-Weitergabe erlaubt.' : 'Nur noch QR-Code am Bildschirm.'); } catch (e) { fail(e); } };
    if ($('apGo')) $('apGo').onclick = async () => {
      const id = Number($('apNew').value);
      if (!id) return toast('Bitte zuerst ein Mitglied wählen.', true);
      try {
        // angehakte Bereiche freischalten; „für alle“-Bereiche ohne Haken für dieses Mitglied abschalten
        const nonMember = (r.members.find(x => x.id === id) || {}).kind === 'nichtmitglied';   // Kein Mitglied: nur Buchen, Türen, Beregnung – und nur angehakte
        for (const c of document.querySelectorAll('[data-nm]')) { const m = mods.find(x => x.id === c.dataset.nm); if (nonMember ? c.checked && m && m.nonMembers : c.checked || (m && m.open)) await api(`app/member/${id}/access`, 'PUT', { module: c.dataset.nm, grant: c.checked }); }
        inviteMenu(id, () => RENDER.app().catch(fail));
      } catch (e) { fail(e); }
    };
    if ($('bgRows')) {   // eine Tabelle: Bereich · für wen · von unterwegs · beim Freischalten · Start · Reihenfolge – ein „Speichern“
      const AR = mods.map(m => ({ id: m.id, label: m.label || m.name, on: m.on !== false, open: Boolean(m.open), count: m.count, pre: Boolean(m.preselect), away: Boolean(m.away) }));
      let startId = r.startSection || '';
      const draw = () => {
        // „Für mich“ steht in der App immer vorn und ist ohne festen Start die Startseite
        $('bgRows').innerHTML = `<tr><td><b>Für mich</b> <span class="muted s">eigene Termine und Offenes</span></td><td class="k-weg"><span class="pill g">alle Mitglieder</span></td>${mayNet ? '<td></td>' : ''}<td></td><td><label class="chk"><input type="radio" name="bgStart" data-bgst="" aria-label="${esc(T('Start'))}" ${startId ? '' : 'checked'}><span class="ap-lbl"> Start</span></label></td><td></td></tr>`
          + AR.map((m, i) => `<tr class="${m.on ? '' : 'off'}"><td><span class="swname"><button type="button" class="switch ${m.on ? 'on' : ''}" role="switch" aria-checked="${m.on}" aria-label="${esc(m.label)} in der App zeigen" data-bgon="${i}"></button><b translate="no">${esc(m.label)}</b>${m.on ? '' : '<span class="pill">aus</span>'}</span></td>
          <td class="k-weg">${m.open ? '<span class="pill g">alle Mitglieder</span>' : `<span class="pill">nur ausgewählte</span> <span class="muted s ws-nw">${m.count === 1 ? '1 Mitglied' : `${m.count} Mitglieder`}</span>`}</td>
          ${mayNet ? `<td><label class="chk"><input type="checkbox" data-bgaway="${i}" aria-label="${esc(T('unterwegs'))}" ${m.away ? 'checked' : ''}><span class="ap-lbl"> unterwegs</span></label></td>` : ''}
          <td><label class="chk"><input type="checkbox" data-bgpre="${i}" aria-label="${esc(T('vorwählen'))}" ${m.pre ? 'checked' : ''}><span class="ap-lbl"> vorwählen</span></label></td>
          <td><label class="chk"><input type="radio" name="bgStart" data-bgst="${esc(m.id)}" aria-label="${esc(T('Start'))}" ${startId === m.id ? 'checked' : ''}><span class="ap-lbl"> Start</span></label></td>
          <td class="r"><span class="toact"><button class="btn small" data-bgup="${i}" ${i ? '' : 'disabled'} aria-label="nach vorn">↑</button><button class="btn small" data-bgdn="${i}" ${i < AR.length - 1 ? '' : 'disabled'} aria-label="nach hinten">↓</button></span></td></tr>`).join('');
        const tb = $('bgRows');
        tb.querySelectorAll('[data-bgon]').forEach(b => { b.onclick = () => { AR[+b.dataset.bgon].on = !AR[+b.dataset.bgon].on; draw(); }; });
        tb.querySelectorAll('[data-bgaway]').forEach(c => { c.onchange = () => { AR[+c.dataset.bgaway].away = c.checked; }; });
        tb.querySelectorAll('[data-bgpre]').forEach(c => { c.onchange = () => { AR[+c.dataset.bgpre].pre = c.checked; }; });
        tb.querySelectorAll('[data-bgst]').forEach(c => { c.onchange = () => { startId = c.dataset.bgst; }; });
        tb.querySelectorAll('[data-bgup]').forEach(b => { b.onclick = () => { const i = +b.dataset.bgup; [AR[i - 1], AR[i]] = [AR[i], AR[i - 1]]; draw(); }; });
        tb.querySelectorAll('[data-bgdn]').forEach(b => { b.onclick = () => { const i = +b.dataset.bgdn; [AR[i + 1], AR[i]] = [AR[i], AR[i + 1]]; draw(); }; });
        labelTables($('apAreas'));
      };
      draw();
      $('bgSave').onclick = () => busy($('bgSave'), async () => {
        const body = { sectionsOn: Object.fromEntries(AR.map(m => [m.id, m.on])), preselect: Object.fromEntries(AR.map(m => [m.id, m.pre])), moduleOrder: AR.map(m => m.id), startSection: startId, ...($('bgKonto') ? { formeKonto: $('bgKonto').checked } : {}) };
        if (mayNet) body.extModules = Object.fromEntries(AR.map(m => [m.id, m.away]));
        try { await api('settings/app', 'PUT', body); toast('Gespeichert – die App übernimmt es beim nächsten Öffnen.'); RENDER.app().catch(fail); } catch (e) { fail(e); }
      });
    }
    if ($('sdCard')) sonderCard($('sdCard')).catch(e => { if ($('sdCard')) $('sdCard').innerHTML = `<h3>Sonderdesigns</h3><p class="muted s">${esc(e.message)}</p>`; });
    if ($('smsCard')) smsCard($('smsCard')).catch(e => { if ($('smsCard')) $('smsCard').innerHTML = `<h3>Bestätigung per SMS</h3><p class="muted s">${esc(e.message)}</p>`; });
    const setSrc = ip => async () => { try { await api('settings/app', 'PUT', { tunnelSrc: ip }); toast(ip ? `Nur noch ${ip} gilt als Tunnel.` : 'Jede Adresse im Add-on-Netz gilt wieder als Tunnel.'); RENDER[page](); } catch (e) { fail(e); } };
    if ($('apSrcSet')) $('apSrcSet').onclick = setSrc($('apSrcSet').dataset.ip);
    if ($('apSrcNew')) $('apSrcNew').onclick = setSrc($('apSrcNew').dataset.ip);
    if ($('apSrcOff')) $('apSrcOff').onclick = setSrc('');
    if ($('pushCard')) pushCard($('pushCard')).catch(e => { if ($('pushCard')) $('pushCard').innerHTML = `<h3>Benachrichtigungen</h3><p class="muted s">${esc(e.message)}</p>`; });
    $('main').querySelectorAll('[data-aq]').forEach(b => { b.onclick = () => inviteMenu(Number(b.dataset.aq), () => RENDER.app().catch(fail)); });
    if ($('apBulk')) $('apBulk').onclick = () => bulkInvites(r);
    if ($('apBulkAcc')) $('apBulkAcc').onclick = () => busy($('apBulkAcc'), () => bulkAccess(r).catch(fail));
    if ($('apBulkUndo')) $('apBulkUndo').onclick = () => bulkUndo(r.bulkLast);
    if ($('apInvAll')) $('apInvAll').onclick = () => bulkInvite('filter', filt);
    if ($('apInvExp')) $('apInvExp').onclick = () => bulkInvite('abgelaufen');
    if ($('apInvRes')) $('apInvRes').onclick = () => bulkInviteProgress(ib);
    if (bulkPre && $('apBulkAcc')) bulkAccess(r, bulkPre).catch(fail);   // aus dem Hinweis „Neuer Bereich“ der Übersicht
    $('main').querySelectorAll('[data-ad]').forEach(b => { b.onclick = async () => {
      const x = r.rows.find(y => y.member_id === Number(b.dataset.ad));
      if (await appRemove(x.member_id, x.name, Boolean(x.device))) RENDER.app().catch(fail);
    }; });
    const applyFil = () => {
      let n = 0;
      r.rows.forEach(x => { const tr = $('main').querySelector(`[data-row="${x.member_id}"]`); const on = FIL[filt](x); if (tr) tr.style.display = on ? '' : 'none'; if (on) n++; });
      if ($('apNone')) $('apNone').style.display = n ? 'none' : '';
      if ($('apTbl')) $('apTbl').style.display = n ? '' : 'none';
      if ($('apWlanHint')) $('apWlanHint').style.display = filt === 'wlan' ? '' : 'none';
      if ($('apInvAll')) $('apInvAll').disabled = !n;
      $('main').querySelectorAll('#apFil [data-f]').forEach(b => b.classList.toggle('on', b.dataset.f === filt));
    };
    $('main').querySelectorAll('#apFil [data-f]').forEach(b => { b.onclick = () => { filt = cache.apFilter = b.dataset.f; applyFil(); }; });
    applyFil();
    // Am Handy zeigt die Zeile nur eine Zusammenfassung – Antippen öffnet die Bereiche dieses Mitglieds in einem Fenster
    $('main').querySelectorAll('[data-ae]').forEach(b => { b.onclick = () => openAppDlg(Number(b.dataset.ae)); });
    $('main').querySelectorAll('#apTbl tr[data-row]').forEach(tr => { tr.onclick = e => {
      if (!matchMedia('(max-width: 700px)').matches || e.target.closest('button, a, input, label, select')) return;
      openAppDlg(Number(tr.dataset.row));
    }; });
  };

  /* =================== Benutzer & Rechte =================== */
  let userTab = (() => { try { return sessionStorage.getItem('tab_benutzer') === 'rollen' ? 'rollen' : 'benutzer'; } catch (e) { return 'benutzer'; } })();   // Reiter wird gemerkt wie bei tabs()
  /* Rechte je Modul (Katalog vom Server, src/rechte.js): Gruppen in der Reihenfolge des Menüs, je Gruppe aufklappbar mit Zähler „x von y“
     und „Alle“/„Keine“. Ausgeschaltete Module erscheinen nur, wenn dort Rechte vergeben sind (eingeklappt, „Modul aus“) – so bleibt nichts
     unsichtbar vergeben und geht beim Speichern nicht verloren. Abhängigkeiten (requires) kreuzt das Fenster sichtbar mit an und sperrt das
     nötige Recht, solange es gebraucht wird; der Server prüft sie beim Speichern noch einmal. */
  const catLabel = (cat, k) => { for (const g of cat) { const p = g.perms.find(x => x.key === k); if (p) return p.label; } return ''; };
  function permPicker(cat, sel, attr, { onlyAll = {}, id = 'rPick' } = {}) {
    const has = new Set(sel);
    const groups = cat.filter(g => g.active || g.perms.some(p => has.has(p.key)));
    const req = p => p.requires.filter(r => cat.some(g => g.perms.some(x => x.key === r)));
    const row = (g, p) => `<label class="chk rperm"><input type="checkbox" ${attr}="${esc(p.key)}" data-g="${esc(g.id)}" ${has.has(p.key) ? 'checked' : ''}>
      <span><b>${esc(p.label)}</b>${p.hint ? `<span class="muted s rh">${esc(p.hint)}</span>` : ''}${req(p).length ? `<span class="muted s rh">${esc(T('Setzt „{0}“ voraus', [req(p).map(r => catLabel(cat, r)).join('“, „')]))}</span>` : ''}<span class="s rh rrole" hidden>${esc(T('Schon über eine Rolle'))}</span><span class="s rh rdep" hidden></span></span></label>`;
    return `<div class="rgrps" id="${id}">${groups.map(g => `<details class="rgrp" data-grp="${esc(g.id)}"${g.active && g.perms.some(p => has.has(p.key)) ? ' open' : ''}>
        <summary><span class="rg-t">${esc(T(g.name))}</span>${g.active ? '' : ` <span class="pill a">${esc(T('Modul aus'))}</span>`}<span class="rg-n muted s"></span></summary>
        <div class="rg-body">${g.active ? '' : `<p class="muted s m0">${esc(T('Das Modul ist ausgeschaltet – diese Rechte wirken erst wieder, wenn es eingeschaltet ist.'))}</p>`}
          <div class="rg-tools"><button type="button" class="btn small ghost" data-rall>Alle</button></div>
          <div class="permgrid">${g.perms.map(p => row(g, p)).join('')}</div>
          ${g.id === 'allgemein' && Object.keys(onlyAll).length ? `<p class="muted s m0">${esc(T('„{0}“ gibt es nur mit „Alle Rechte“.', [Object.values(onlyAll).map(x => T(x)).join('“ und „')]))}</p>` : ''}</div></details>`).join('')}</div>`;
  }
  /** Verhalten des Rechte-Bausteins: Zähler, Alle/Keine, Abhängigkeiten. extraHave(k): Recht kommt schon von anderswo (Rollen beim Benutzer) */
  function bindPicker(root, cat, attr, extraHave = () => false) {
    const box = k => root.querySelector(`[${attr}="${CSS.escape(k)}"]`);
    const all = () => [...root.querySelectorAll(`[${attr}]`)];
    const meta = k => { for (const g of cat) { const p = g.perms.find(x => x.key === k); if (p) return p; } return null; };
    const sync = changed => {
      const on = new Set(all().filter(c => c.checked).map(c => c.getAttribute(attr)));
      // gerade angekreuzt: Voraussetzungen sichtbar mit ankreuzen (beim Öffnen nie – gespeicherte Rechte bleiben, wie sie sind)
      if (changed && changed.checked) for (const r of (meta(changed.getAttribute(attr)) || { requires: [] }).requires) { const b = box(r); if (b && !b.checked && !extraHave(r)) { b.checked = true; on.add(r); } }
      for (const c of all()) {
        const k = c.getAttribute(attr), need = all().filter(x => x.checked && (meta(x.getAttribute(attr)) || { requires: [] }).requires.includes(k)).map(x => (meta(x.getAttribute(attr)) || {}).label);
        const dep = c.closest('label').querySelector('.rdep');
        c.disabled = c.checked && need.length > 0;   // wird gebraucht: erst das andere Recht abwählen
        dep.hidden = !need.length;
        dep.classList.toggle('warn', !c.checked && !extraHave(k));
        dep.textContent = !need.length ? '' : c.checked || extraHave(k) ? T('Nötig für „{0}“', [need.join('“, „')]) : T('Fehlt – nötig für „{0}“', [need.join('“, „')]);
        c.closest('label').querySelector('.rrole').hidden = !extraHave(k);
      }
      root.querySelectorAll('.rgrp').forEach(g => {
        const cs = [...g.querySelectorAll(`[${attr}]`)], n = cs.filter(c => c.checked).length;
        g.querySelector('.rg-n').textContent = T('{0} von {1}', [n, cs.length]);
        const b = g.querySelector('[data-rall]'); b.textContent = T(n === cs.length ? 'Keine' : 'Alle');
      });
    };
    root.addEventListener('change', e => { if (e.target.matches(`[${attr}]`)) sync(e.target); });
    root.querySelectorAll('[data-rall]').forEach(b => { b.onclick = () => {
      const cs = [...b.closest('.rgrp').querySelectorAll(`[${attr}]`)], fill = cs.some(c => !c.checked);
      if (fill) cs.forEach(c => { if (!c.checked) { c.checked = true; sync(c); } });
      else {   // „Keine“: was ein Recht außerhalb dieser Gruppe noch braucht, bleibt angekreuzt
        cs.forEach(c => { c.checked = false; });
        const keep = new Set(all().filter(x => x.checked).flatMap(x => (meta(x.getAttribute(attr)) || { requires: [] }).requires));
        cs.forEach(c => { if (keep.has(c.getAttribute(attr))) c.checked = true; });
      }
      sync();
    }; });
    sync();
    return { sync: () => sync(), set: keys => { const want = new Set(keys); all().forEach(c => { c.checked = want.has(c.getAttribute(attr)); }); sync(); }, get: () => all().filter(c => c.checked).map(c => c.getAttribute(attr)) };
  }
  /** Kompakte Zeile je Modul: „Verkauf: Abrechnung, Konten · Mitglieder: alle“ – für Benutzer- und Rollenliste */
  function permSummary(cat, keys) {
    const has = new Set(keys);
    return cat.map(g => {
      const mine = g.perms.filter(p => has.has(p.key)); if (!mine.length) return '';
      const what = mine.length === g.perms.length && g.perms.length > 1 ? [T('alle')] : mine.map(p => T(p.label));   // jeder Name bleibt zusammen (kein Umbruch mitten in „Beregnung bedienen“)
      return `<span class="rsum-g${g.active ? '' : ' off'}"><b class="rsum-p">${esc(T(g.name))}${g.active ? '' : ` (${esc(T('Modul aus'))})`}:</b> ${what.map(x => `<span class="rsum-p">${esc(x)}</span>`).join(', ')}</span>`;
    }).filter(Boolean).join('<span class="rsum-sep" aria-hidden="true"> · </span>');
  }
  async function userDialog(u, opt) {
    const fixed = Boolean(u && u.builtin);
    const roles = opt.roles, depts = opt.departments;
    const myRoles = u ? u.roles : [], myDepts = u ? u.departments : [], extra = u ? u.extra : [];
    const free = opt.members.filter(m => !m.linked || (u && u.member_id === m.id));
    dialog(`<h2>${fixed ? 'Adminkonto' : u ? 'Benutzer bearbeiten' : 'Neuer Benutzer'}</h2>
      ${fixed ? '<div class="banner g" style="margin-bottom:10px">Das Adminkonto hat immer alle Rechte. Name und Benutzername sind fest, es kann nicht gesperrt oder gelöscht werden – nur das Passwort lässt sich ändern.</div>' : ''}
      ${u ? `<div class="ugrid"><label class="f">Benutzername<input value="${esc(u.username)}" disabled></label><label class="f">Anzeigename<input id="uNm" value="${esc(u.name || '')}" ${fixed ? 'disabled' : ''}></label>
          ${fixed ? '' : `<label class="f wall">Verknüpftes Mitglied (optional)<select id="uMem" translate="no"><option value="">${esc(T('– keines –'))}</option>${free.map(m => `<option value="${m.id}" ${u.member_id === m.id ? 'selected' : ''}>${esc(lastFirst(m.name))}</option>`).join('')}</select></label>`}</div>`
        : `<div class="seg mb12" id="uSrc">${free.length ? '<button type="button" data-src="mem" class="on">Mitglied auswählen</button>' : ''}<button type="button" data-src="man" class="${free.length ? '' : 'on'}">Manuell anlegen</button></div>
        <div class="ugrid">
          <label class="f wall" id="uMemL">Mitglied<select id="uMem" translate="no"><option value="">${esc(T('– Mitglied wählen –'))}</option>${free.map(m => `<option value="${m.id}" data-un="${esc(m.username)}" data-nm="${esc(m.name)}">${esc(lastFirst(m.name))}</option>`).join('')}</select></label>
          <label class="f" id="uFirstL">Vorname<input id="uFirst" autocomplete="off"></label><label class="f" id="uLastL">Nachname<input id="uLast" autocomplete="off"></label>
          <label class="f">Benutzername (automatisch)<input id="uUn" disabled placeholder="Vorname-Initial + Nachname"></label><label class="f">Start-Passwort (mind. 8 Zeichen)<input id="uPw" type="text" autocomplete="off" aria-describedby="uPwHint"><span class="muted s" id="uPwHint">Muss beim ersten Anmelden geändert werden.</span></label>
        </div>`}
      ${fixed ? '' : `<h3 class="usec">Zugang</h3>
      <div class="ugrid"><label class="chk ucard"><input type="radio" name="uRole" value="admin" ${!u || u.role === 'admin' ? 'checked' : ''}> <span><b>Nach Rollen</b><br><span class="muted s">Rollen unten ankreuzen (und ggf. einzelne Rechte)</span></span></label>
        <label class="chk ucard"><input type="radio" name="uRole" value="oberadmin" ${u && u.role === 'oberadmin' ? 'checked' : ''}> <span><b>Alle Rechte</b><br><span class="muted s">wie das Adminkonto – inkl. Benutzer, Einstellungen, Datensicherung</span></span></label></div>
      <div id="uRoleBox">
        <div class="rolegrid">${roles.map(r => `<label class="chk ucard"><input type="checkbox" data-role="${r.id}" ${myRoles.includes(r.id) ? 'checked' : ''}> <span><b>${esc(r.name)}</b>${r.dept_scope ? ' <span class="pill b">eigene Abteilung</span>' : ''}<br><span class="muted s">${esc(r.description || '')}</span></span></label>`).join('') || '<p class="empty">Noch keine Rollen – unter „Rollen“ anlegen.</p>'}</div>
        <div id="uDeptBox" class="card soft mt12"><h3 class="m-0-0-8">Abteilungen für „eigene Abteilung“</h3>
          ${depts.length ? `<div class="permgrid">${depts.map(d => `<label class="chk"><input type="checkbox" data-dep="${d.id}" ${myDepts.includes(d.id) ? 'checked' : ''}> <span translate="no">${esc(d.name)}</span></label>`).join('')}</div>` : '<p class="muted m0">Abteilungen gibt es in der Mitgliederverwaltung.</p>'}</div>
        <details class="udet"${extra.length ? ' open' : ''}><summary>Zusätzliche Einzelrechte${extra.length ? ` (${extra.length})` : ''}</summary>
          <p class="muted s m-8-0-0">Nur, was die Rollen nicht schon geben. Rechte aus angekreuzten Rollen sind markiert.</p>${permPicker(opt.catalog, extra, 'data-perm', { onlyAll: opt.onlyAll, id: 'uPick' })}</details>
      </div>`}
      ${u ? `<div class="row" style="align-items:center;margin-top:14px">${fixed ? '' : `<label class="chk"><input type="checkbox" id="uAct" ${u.active ? 'checked' : ''}> Zugang aktiv</label>`}
        <button class="btn small" id="uReset">Neues Passwort vergeben</button>
        ${fixed || u.id === me.id ? '' : '<button class="btn small danger" id="uDel">Benutzer löschen</button>'}</div>` : ''}
      <div class="err ta-l" id="uErr"></div>
      <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="ok">Speichern</button></div>`);
    const sync = () => {
      if (fixed) return;
      const all = document.querySelector('[name=uRole]:checked').value === 'oberadmin';
      $('uRoleBox').classList.toggle('hidden', all);
      const scoped = [...document.querySelectorAll('[data-role]:checked')].some(c => (roles.find(r => r.id === +c.dataset.role) || {}).dept_scope);
      $('uDeptBox').classList.toggle('hidden', !scoped);
    };
    let pick = null;
    if (!fixed) {
      const viaRoles = () => new Set([...document.querySelectorAll('[data-role]:checked')].flatMap(c => (roles.find(r => r.id === +c.dataset.role) || { perms: [] }).perms));
      pick = bindPicker($('uPick'), opt.catalog, 'data-perm', k => viaRoles().has(k));
      document.querySelectorAll('[name=uRole], [data-role]').forEach(r => { r.onchange = () => { sync(); pick.sync(); }; }); sync();
    }
    let src = free.length ? 'mem' : 'man';
    let sugT = 0;
    const suggest = () => {
      if (u) return;
      if (src === 'mem') { const o = $('uMem').selectedOptions[0]; $('uUn').value = o && o.dataset.un ? o.dataset.un : ''; return; }
      clearTimeout(sugT); sugT = later(async () => { const f = $('uFirst').value.trim(), l = $('uLast').value.trim(); if (!l) { $('uUn').value = ''; return; } try { $('uUn').value = (await api(`users/suggest?first=${encodeURIComponent(f)}&last=${encodeURIComponent(l)}`)).username; } catch (e) { /* */ } }, 250, $('uLast'));
    };
    const syncSrc = () => { if (u) return; $('uMemL').classList.toggle('hidden', src !== 'mem'); $('uFirstL').classList.toggle('hidden', src === 'mem'); $('uLastL').classList.toggle('hidden', src === 'mem'); suggest(); };
    if (!u) {
      if ($('uSrc')) $('uSrc').onclick = e => { const b = e.target.closest('[data-src]'); if (!b) return; src = b.dataset.src; $('uSrc').querySelectorAll('[data-src]').forEach(x => x.classList.toggle('on', x === b)); syncSrc(); };
      $('uMem').onchange = suggest; $('uFirst').oninput = suggest; $('uLast').oninput = suggest; syncSrc();
    }
    $('c').onclick = closeDialog;
    if (u) $('uReset').onclick = async () => {
      const own = fixed || u.id === me.id;   // für das Adminkonto und sich selbst kein Startpasswort
      const pw = await askText(own ? `Neues Passwort für ${u.username}\nMindestens 8 Zeichen.` : `Neues Startpasswort für ${u.username}\nMindestens 8 Zeichen. Muss beim ersten Anmelden geändert werden.`, '', { ok: 'Passwort setzen', label: 'Neues Passwort' });
      if (!pw) return;
      const mine = await askText('Zur Bestätigung: dein eigenes Passwort', '', { ok: 'Bestätigen', password: true });
      if (!mine) return;
      try { await api(`users/${u.id}/password`, 'POST', { password: pw, myPassword: mine }); toast(own ? 'Passwort gesetzt.' : 'Startpasswort gesetzt – bitte persönlich weitergeben.'); if (!own) RENDER.benutzer(); } catch (e) { fail(e); }
    };
    if ($('uDel')) $('uDel').onclick = async () => {
      if (!await ask(`Benutzer „${u.name || u.username}“ löschen?\n\nDie Einträge im Protokoll bleiben erhalten.`)) return;
      try { await api('users/' + u.id, 'DELETE'); closeDialog(); toast('Gelöscht.'); RENDER.benutzer(); } catch (e) { fail(e); }
    };
    $('ok').onclick = () => busy($('ok'), async () => {
      const body = fixed ? {} : { role: document.querySelector('[name=uRole]:checked').value, roles: [...document.querySelectorAll('[data-role]:checked')].map(x => +x.dataset.role),
        departments: [...document.querySelectorAll('[data-dep]:checked')].map(x => +x.dataset.dep), perms: pick ? pick.get() : [] };
      if (body.role === 'oberadmin' && !(u && u.role === 'oberadmin')) {   // „alle Rechte“ vergeben: mit dem eigenen Passwort bestätigen
        const mine = await askText('Zur Bestätigung: dein eigenes Passwort', '', { ok: 'Bestätigen', password: true });
        if (!mine) return;
        body.myPassword = mine;
      }
      try {
        if (u) await api('users/' + u.id, 'PUT', fixed ? {} : { ...body, name: $('uNm').value, member_id: $('uMem').value ? +$('uMem').value : null, active: $('uAct').checked });
        else {
          const nm = src === 'mem' ? (($('uMem').selectedOptions[0] || {}).dataset || {}).nm : `${$('uFirst').value.trim()} ${$('uLast').value.trim()}`.trim();
          if (src === 'mem' && !$('uMem').value) throw new Error('Bitte ein Mitglied wählen.');
          if (src === 'man' && !$('uLast').value.trim()) throw new Error('Bitte Vor- und Nachname eintragen.');
          const r = await api('users', 'POST', { ...body, name: nm, username: $('uUn').value, member_id: src === 'mem' ? +$('uMem').value : null, password: $('uPw').value });
          toast(`Angelegt – Benutzername „${r.username}“.`);
        }
        closeDialog(); if (u) toast('Gespeichert.'); RENDER.benutzer();
      } catch (e) { formError($('uErr'), e.message); }
    });
  }

  function roleDialog(r, opt) {
    dialog(`<h2>${r ? 'Rolle bearbeiten' : 'Neue Rolle'}</h2>
      ${!r && opt.vorlagen.length ? `<div class="mb12"><div class="muted s rtpl-l">Vorlage für ein typisches Amt – füllt die Rolle zurückhaltend vor, danach frei anpassbar:</div>
        <div class="chips" id="rTpl">${opt.vorlagen.map(v => `<button type="button" data-tpl="${esc(v.id)}">${esc(T(v.name))}</button>`).join('')}</div></div>` : ''}
      <div class="ugrid"><label class="f wall">Name<input id="rNm" value="${esc(r ? r.name : '')}" maxlength="40" placeholder="z. B. Jugendwart"></label>
        <label class="f wall">Beschreibung<textarea id="rDs" data-grow rows="1" maxlength="300">${esc(r ? r.description || '' : '')}</textarea></label></div>
      <label class="chk ucard mt12"><input type="checkbox" id="rSc" ${r && r.dept_scope ? 'checked' : ''}> <span><b>Nur Mitglieder der eigenen Abteilungen</b><br><span class="muted s">Für Abteilungsleitungen: Mitglieder ihrer Abteilung sehen, Stammdaten ändern, Austritte eintragen, neue Mitglieder anlegen und Anträge mit dieser Abteilung annehmen. Welche Abteilung, steht beim Benutzer. Gilt nur für die Rechte „Mitglieder“ und „Nachrichten“ – andere Rechte bitte in einer eigenen Rolle vergeben.</span></span></label>
      <h3 class="usec">Rechte</h3>${permPicker(opt.catalog, r ? r.perms : [], 'data-rp', { onlyAll: opt.onlyAll })}
      <div class="err ta-l" id="rErr"></div>
      ${r && !r.users ? '<div class="dz"><button class="btn ghost danger" id="rDel">Löschen</button></div>' : ''}
      <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="rOk">Speichern</button></div>`);
    $('c').onclick = closeDialog;
    const pick = bindPicker($('rPick'), opt.catalog, 'data-rp');
    if ($('rTpl')) $('rTpl').onclick = e => {   // Vorlage: füllt Name, Beschreibung, Rechte und „eigene Abteilung“ vor – danach frei anpassbar
      const b = e.target.closest('[data-tpl]'); if (!b) return;
      const v = opt.vorlagen.find(x => x.id === b.dataset.tpl), prev = opt.vorlagen.find(x => x.id === $('rTpl').dataset.cur);
      if (!$('rNm').value.trim() || (prev && $('rNm').value === T(prev.name))) $('rNm').value = T(v.name);
      if (!$('rDs').value.trim() || (prev && $('rDs').value === T(prev.beschreibung))) { $('rDs').value = T(v.beschreibung); growFit($('rDs')); }
      $('rSc').checked = Boolean(v.scope); pick.set(v.perms);
      $('rTpl').dataset.cur = v.id; $('rTpl').querySelectorAll('[data-tpl]').forEach(x => x.classList.toggle('on', x === b));
      $('rPick').querySelectorAll('.rgrp').forEach(g => { g.open = Boolean(g.querySelector('[data-rp]:checked')); });
    };
    if ($('rDel')) $('rDel').onclick = async () => { if (!await ask(`Rolle „${r.name}“ löschen?`)) return; try { await api('roles/' + r.id, 'DELETE'); closeDialog(); RENDER.benutzer(); } catch (e) { fail(e); } };
    $('rOk').onclick = () => busy($('rOk'), async () => {
      const body = { name: $('rNm').value, description: $('rDs').value, dept_scope: $('rSc').checked, perms: pick.get() };
      try { if (r) await api('roles/' + r.id, 'PUT', body); else await api('roles', 'POST', body); closeDialog(); toast('Gespeichert.'); RENDER.benutzer(); } catch (e) { formError($('rErr'), e.message); }
    });
    void opt;
  }

  RENDER.benutzer = async () => {
    try { userTab = sessionStorage.getItem('tab_benutzer') === 'rollen' ? 'rollen' : 'benutzer'; } catch (e) { /* egal */ }   // auch die Suche wählt den Reiter vor
    const [users, opt] = await Promise.all([api('users'), api('users/options')]);
    const roleName = id => (opt.roles.find(r => r.id === id) || {}).name;
    const deptName = id => (opt.departments.find(d => d.id === id) || {}).name;
    $('main').innerHTML = `<h2 class="page">Benutzer & Rechte</h2>
      <p class="lead">Jeder meldet sich mit eigenem Benutzernamen an, so ist nachvollziehbar, wer was geändert hat. <b>Rollen</b> bündeln Rechte, z. B. für den Kassenwart.</p>
      <div class="tabrow"><span id="uTab"></span>
      <div class="tabtools"><button class="btn primary" id="uNew">${userTab === 'rollen' ? '+ Neue Rolle' : '+ Neuer Benutzer'}</button></div></div>
      <div class="scroll" id="uBody"></div>`;
    if (userTab === 'rollen') {
      $('uBody').innerHTML = `<table class="tbl kompakt rtab"><tr><th>Rolle</th><th>Rechte</th><th class="r">Benutzer</th><th></th></tr>
        ${opt.roles.map(r => `<tr><td><b>${esc(r.name)}</b><div class="muted s">${r.dept_scope ? '<span class="pill b">eigene Abteilung</span> ' : ''}${esc(r.description || '')}</div></td>
          <td class="k-weg k-1z k-rsum"><div class="s rsum">${permSummary(opt.catalog, r.perms) || '<span class="muted">keine</span>'}</div></td><td class="r k-lbl">${r.users}</td><td class="r"><button class="btn small" data-r="${r.id}">Bearbeiten</button></td></tr>`).join('')}</table>`;
      $('uBody').querySelectorAll('[data-r]').forEach(b => { b.onclick = () => roleDialog(opt.roles.find(x => x.id === +b.dataset.r), opt); });
    } else {
      $('uBody').innerHTML = `<table class="tbl kompakt rtab"><tr><th>Benutzer</th><th>Zugang</th><th>Letzte Anmeldung</th><th></th></tr>
        ${users.map(u => `<tr class="${u.active ? '' : 'off'}"><td><b translate="no">${esc(u.member_id && u.name ? lastFirst(u.name) : u.name || u.username)}</b><div class="muted s">${esc(u.username)}${u.member_id ? ' · Mitglied' : ''}</div></td>
          <td class="k-1z k-rsum">${u.builtin ? '<span class="pill g">Adminkonto</span>' : u.role === 'oberadmin' ? '<span class="pill g">alle Rechte</span>'
            : (() => {   // Rollen als Schilder, daneben Abteilung; darunter die Rechte je Modul – am Handy statt der Zeile nur „n Module“ (Listeneintrag höchstens 96 px)
              const keys = [...new Set([...u.perms, ...u.extra])], n = opt.catalog.filter(g => g.perms.some(p => keys.includes(p.key))).length;
              const dept = u.departments.length && u.deptOnly.length ? `<span class="muted s" translate="no">${esc(u.departments.map(deptName).filter(Boolean).join(', '))}</span>` : '';
              return `<div class="rsum-roles">${u.roles.map(id => `<span class="pill b">${esc(roleName(id) || '?')}</span>`).join('')}${dept}<span class="muted s rsum-kurz">${esc(!n ? T('keine Rechte') : n === 1 ? T('1 Modul') : T('{0} Module', [n]))}</span></div>
                <div class="s rsum rsum-voll">${n ? permSummary(opt.catalog, keys) : '<span class="muted">keine Rechte</span>'}</div>`; })()}
            ${u.active ? '' : ' <span class="pill">gesperrt</span>'}</td>
          <td>${u.startPw ? '<span class="pill a">Startpasswort noch nicht geändert</span>' : u.last_login ? deTime(u.last_login) : '<span class="muted s">noch nie</span>'}</td>
          <td class="r"><button class="btn small" data-u="${u.id}">Bearbeiten</button></td></tr>`).join('')}</table>`;
      $('uBody').querySelectorAll('[data-u]').forEach(b => { b.onclick = () => userDialog(users.find(x => x.id === Number(b.dataset.u)), opt).catch(fail); });
    }
    const uBar = tabBar([['benutzer', 'Benutzer'], ['rollen', 'Rollen']], 'data-t', {
      cur: userTab, id: 'uTab', role: true, badge: k => ` <span class="badge neutral">${k === 'rollen' ? opt.roles.length : users.length}</span>`,
      pick: k => { userTab = k; try { sessionStorage.setItem('tab_benutzer', userTab); } catch (x) { /* ohne Speicher */ } return RENDER.benutzer().catch(fail); },
    });
    $('uTab').replaceWith(uBar); revealTab(uBar.querySelector('.on'));
    $('uNew').onclick = () => (userTab === 'rollen' ? roleDialog(null, opt) : userDialog(null, opt).catch(fail));
  };

  /* =================== Datensicherung =================== */
  const size = b => (b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
  const KIND_B = { auto: 'nächtlich', manuell: 'von Hand', 'vor-wiederherstellung': 'vor Wiederherstellung', hochgeladen: 'hochgeladen', komplett: 'aus Komplettsicherung', 'vor-update': 'vor Update' };
  /* ---------- Tresor: Verschlüsselung der persönlichen Daten ---------- */
  const VAULT_WHAT = 'Adressen, Telefon, E-Mail, Geburtsdaten, Bankdaten, Unterschriften, Beitrittserklärungen, Dokumente, Profilfotos, Notizen, Änderungsverlauf und die Kontaktdaten in der Buchhaltung';
  /* ehrlich: was der Tresor schützt – und was bewusst lesbar bleibt (muss zu SPEC/FILE_DIRS in src/vault.js passen) */
  const VAULT_SCOPE = `<details class="mt10"><summary>Was genau verschlüsselt wird – und was nicht</summary>
    <div class="row" style="align-items:flex-start;gap:20px;margin-top:8px">
      <div class="fx1-240"><b>Verschlüsselt</b><ul class="s" style="margin:6px 0 0;padding-left:18px">
        <li>Mitglieder: Geburtsdatum, Anschrift, Telefon, Handy, E-Mail, Schlüsselnummer, Notizen, Zusatzfelder</li>
        <li>Bankdaten (Kontoinhaber, IBAN, BIC), Lastschrift-Dateien</li>
        <li>Online-Anträge, Änderungsanträge, Unterschriften, Änderungsverlauf</li>
        <li>Buchhaltung: Kontaktdaten der Partner, Rechnungsempfänger, Spender</li>
        <li>Gastspieler/innen: Handynummer und persönlicher Link · externe Helfer: Notiz · Spielerseiten im LK-Turnier</li>
        <li>Zugangsdaten: Postfach-Passwort, Dropbox, Sicherungsziele, Hydrawise, Schlüssel der Datensicherung (warten nach einem Neustart, bis der Tresor offen ist)</li>
        <li>E-Mail-Adressen der Empfänger von Rundmails</li>
        <li>Dateien: Mitglieder-Dokumente, Profilfotos, Mail-Anhänge</li></ul></div>
      <div class="fx1-240"><b>Bleibt lesbar</b> (wird für den Betrieb gebraucht)<ul class="s" style="margin:6px 0 0;padding-left:18px">
        <li>Namen – für Tablet, Buchungen, Suche und Sortierung</li>
        <li>Mitgliedsnummer, Status, Ein-/Austritt, Abteilungen, Beiträge, Einwilligungen</li>
        <li>Getränkekonten, Platzbuchungen, Arbeitsstunden, Spielbetrieb, Protokolle</li>
        <li>Belege der Buchhaltung, Artikelbilder, Erweiterungen</li></ul></div></div>
    <p class="muted s m-8-0-0">Der Tresor schützt vor dem Auslesen der Festplatte bzw. einer Sicherungskopie der Datenbank. Gegen jemanden, der in der laufenden Verwaltung angemeldet ist, schützen die Rechte der Admins.</p></details>`;
  function vaultSheets(code) {
    const club = esc((brand && brand.clubName) || '');
    const d = new Date().toLocaleDateString('de-DE');
    const sheet = who => `<div style="page-break-after:always;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#111;padding:28px 34px;max-width:720px">
      <div style="font-size:15px;color:#555">${club}</div>
      <h1 style="font-size:24px;margin:6px 0 4px">Wiederherstellungscode</h1>
      <div style="font-size:15px;margin-bottom:22px">für die verschlüsselten persönlichen Daten in Clubwerk · erstellt am ${d}</div>
      <div style="font:700 30px/1.3 ui-monospace,Menlo,Consolas,monospace;letter-spacing:2px;border:2px solid #111;border-radius:12px;padding:18px 16px;text-align:center">${esc(code)}</div>
      <h2 style="font-size:17px;margin:26px 0 8px">Wofür?</h2>
      <p style="font-size:14px;line-height:1.5;margin:0">Normalerweise öffnet die Anmeldung eines Admins die persönlichen Daten. Mit diesem Code öffnet man sie, wenn das nicht mehr geht – z. B. wenn niemand mehr ein Admin-Passwort kennt oder eine Sicherung auf einem neuen Gerät eingespielt wird. <b>Ohne Code und ohne Admin-Passwort sind die Daten für immer verloren.</b></p>
      <h2 style="font-size:17px;margin:20px 0 8px">So aufbewahren</h2>
      <ul style="font-size:14px;line-height:1.6;margin:0;padding-left:20px"><li>In einem verschlossenen Umschlag – <b>nicht im Vereinsheim</b>.</li><li>Nicht fotografieren, nicht in eine Cloud oder Mail.</li><li>Es gibt zwei gleiche Blätter: eins beim Vorsitz, eins beim Kassenwart.</li><li>Bei einem Vorstandswechsel in Clubwerk einen neuen Code erzeugen – der alte gilt dann nicht mehr.</li></ul>
      <h2 style="font-size:17px;margin:20px 0 8px">So benutzen</h2>
      <p style="font-size:14px;line-height:1.5;margin:0">In der Verwaltung anmelden → Datensicherung → „Verschlüsselung der persönlichen Daten“ → Code und das eigene Passwort eingeben.</p>
      <table style="width:100%;margin-top:34px;font-size:14px;border-collapse:collapse"><tr>
        <td style="width:50%;padding-right:20px"><div style="border-bottom:1px solid #111;height:30px"></div>Ausfertigung für (${who})</td>
        <td style="width:50%;padding-left:20px"><div style="border-bottom:1px solid #111;height:30px"></div>Datum, Unterschrift</td></tr></table></div>`;
    return sheet('Vorsitz') + sheet('Kassenwart');
  }
  function vaultUnlockHtml(prefix) {
    return `<div class="row" style="align-items:flex-end;gap:10px;margin-top:10px">
      <label class="f fx1-240">Wiederherstellungscode<input id="${prefix}Code" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX" autocomplete="off" autocapitalize="characters" spellcheck="false" style="font-family:ui-monospace,Menlo,Consolas,monospace;letter-spacing:1px"></label>
      <label class="f fx1-200">Dein Passwort<input id="${prefix}Pw" type="password" autocomplete="current-password"></label>
      <button class="btn primary" id="${prefix}Go" type="button">Öffnen</button></div>`;
  }
  function wireUnlock(prefix, done) {
    if (!$(prefix + 'Go')) return;
    $(prefix + 'Go').onclick = () => busy($(prefix + 'Go'), async () => {
      try { await api('vault/unlock', 'POST', { code: $(prefix + 'Code').value, password: $(prefix + 'Pw').value }); toast('Geöffnet – die persönlichen Daten sind wieder lesbar.'); done(); } catch (e) { fail(e); }
    });
  }
  /** Bereich mit persönlichen Daten aufgerufen, Tresor verschlossen: Hinweis + Öffnen mit Code */
  function vaultLockedPage() {
    if ($('vaultLock')) return;
    $('main').innerHTML = `<div class="card" id="vaultLock" style="max-width:760px"><h3>Persönliche Daten verschlossen</h3>
      <p class="muted m-0-0-6">Nach einem Neustart sind Adressen, Bankdaten und Dokumente verschlüsselt, bis sich ein Admin mit Schlüssel anmeldet. Dein Konto hat noch keinen – das passiert automatisch bei der ersten Anmeldung, während die Daten offen sind. Bis dahin hier mit dem <b>Wiederherstellungscode</b> öffnen (das Blatt beim Vorsitz bzw. Kassenwart).</p>
      <p class="muted s m0">Tablet, Buchungen, Türen und Beregnung laufen weiter; E-Mails an Mitglieder warten und gehen nach dem Öffnen raus.</p>
      ${vaultUnlockHtml('vl')}</div>`;
    wireUnlock('vl', () => RENDER[page]().catch(pageFail));
  }
  async function renderVaultCard() {
    const box = $('vaultCard'); if (!box) return;
    const v = await api('vault');
    const when = iso => (iso ? new Date(iso).toLocaleDateString('de-DE') : '–');
    let body;
    if (!v.on) body = `<div class="banner a">Ausgeschaltet – die persönlichen Daten liegen unverschlüsselt auf dem Home Assistant. Wer den Rechner mitnimmt, kann sie lesen.</div>
      <p class="muted s" style="margin:8px 0">Eingeschaltet werden ${VAULT_WHAT} verschlüsselt gespeichert. Namen, Getränkekonten, Buchungen, Türen und Beregnung bleiben lesbar – der Vereinsbetrieb läuft nach einem Neustart sofort weiter. Die Daten öffnen sich automatisch, sobald sich ein Admin anmeldet.</p>
      ${v.may ? '<div class="row"><button class="btn" id="vaOn" type="button">Verschlüsselung einschalten</button></div>' : '<p class="muted s">Einschalten kann, wer das Recht „Einstellungen“ hat.</p>'}${VAULT_SCOPE}`;
    else if (v.locked) body = `<div class="banner r">Verschlossen – seit dem letzten Neustart hat sich noch kein Admin mit Schlüssel angemeldet.${v.waitingMails ? ` ${v.waitingMails} ${v.waitingMails === 1 ? 'E-Mail' : 'E-Mails'} warten.` : ''}</div>
      <p class="muted s m-8-0-0">Dein Konto hat ${v.mine ? 'einen Schlüssel – bitte einmal ab- und wieder anmelden.' : 'noch keinen Schlüssel. Mit dem Wiederherstellungscode öffnen; danach öffnet auch deine Anmeldung die Daten.'}</p>
      ${v.mine ? '' : vaultUnlockHtml('va')}`;
    else body = `<div class="banner g">Eingeschaltet seit ${when(v.since)} – ${VAULT_WHAT} liegen verschlüsselt auf der Platte und sind nur im Arbeitsspeicher entschlüsselt.</div>
      <p class="muted s" style="margin:8px 0">Wiederherstellungscode vom ${when(v.codeAt)}. Nach einem Neustart öffnet die erste Anmeldung eines Admins die Daten${v.mine ? ' – dein Konto hat einen Schlüssel' : ''}.</p>
      ${v.may ? '<div class="row"><button class="btn" id="vaCode" type="button">Neuen Wiederherstellungscode erzeugen</button><button class="btn danger" id="vaOff" type="button">Verschlüsselung ausschalten</button></div>' : ''}${VAULT_SCOPE}`;
    box.innerHTML = `<div class="card"><h3>Verschlüsselung der persönlichen Daten</h3>${body}</div>`;
    wireUnlock('va', () => RENDER.sicherung().catch(fail));
    if ($('vaOn')) $('vaOn').onclick = () => vaultEnable(v);
    if ($('vaCode')) $('vaCode').onclick = async () => {
      const pw = await askText('Neuer Wiederherstellungscode\nDer bisherige Code gilt danach nicht mehr. Bitte dein Passwort eingeben.', '', { password: true, ok: 'Erzeugen' }); if (!pw) return;
      try { const r = await api('vault/new-code', 'POST', { password: pw }); vaultShowCode(r.code, () => { closeDialog(); renderVaultCard().catch(fail); }, 'Fertig'); } catch (e) { fail(e); }
    };
    if ($('vaOff')) $('vaOff').onclick = async () => {
      const pw = await askText('Verschlüsselung ausschalten?\nDie persönlichen Daten liegen danach wieder unverschlüsselt auf dem Home Assistant. Bitte dein Passwort eingeben.', '', { password: true, ok: 'Ausschalten' }); if (!pw) return;
      try { await api('vault/disable', 'POST', { password: pw }); toast('Verschlüsselung ausgeschaltet.'); renderVaultCard().catch(fail); } catch (e) { fail(e); }
    };
  }
  function vaultShowCode(code, next, nextLabel = 'Weiter') {
    dialog(`<h3>Wiederherstellungscode</h3>
      <p class="muted m-0-0-10">Bitte jetzt <b>zwei Blätter drucken</b> – eins für den Vorsitz, eins für den Kassenwart – und verschlossen aufbewahren, nicht im Vereinsheim. Der Code wird nur dieses eine Mal angezeigt.</p>
      <div style="font:700 24px/1.3 ui-monospace,Menlo,Consolas,monospace;letter-spacing:2px;text-align:center;border:2px solid var(--line);border-radius:12px;padding:14px 10px;margin:4px 0 14px;word-break:break-all">${esc(code)}</div>
      <div class="btns"><button class="btn" id="vcPrint" type="button">Zwei Blätter drucken</button><button class="btn primary" id="vcNext" type="button">${esc(nextLabel)}</button></div>`);
    let printed = false;
    $('vcPrint').onclick = () => { printed = true; printHtml(vaultSheets(code)); };
    $('vcNext').onclick = async () => { if (!printed && !await ask('Ohne Ausdruck weiter?\n\nDie Blätter wurden noch nicht gedruckt. Ohne Code können die Daten verloren gehen, wenn niemand mehr ein Admin-Passwort kennt.', { ok: 'Trotzdem weiter' })) return; next(); };
  }
  async function vaultEnable(v) {
    const pw = await askText('Verschlüsselung einschalten\nBitte dein Passwort eingeben. Danach zeigt Clubwerk einmalig den Wiederherstellungscode zum Ausdrucken.', '', { password: true, ok: 'Weiter' }); if (!pw) return;
    let prep; try { prep = await api('vault/prepare', 'POST', { password: pw }); } catch (e) { return fail(e); }
    const probe = () => {
      dialog(`<h3>Probe</h3>
        <p class="muted m-0-0-10">Damit niemand mit einem falsch abgeschriebenen Code dasteht: Bitte vom gedruckten Blatt die Zeichen an <b>Stelle ${prep.positions.join(', ')}</b> eintippen (ohne Bindestriche gezählt).</p>
        <label class="f">Zeichen ${prep.positions.join(' · ')}<input id="vpT" maxlength="5" autocomplete="off" autocapitalize="characters" spellcheck="false" style="font-family:ui-monospace,Menlo,Consolas,monospace;letter-spacing:4px;text-align:center;font-size:20px"></label>
        ${v.oldPlain ? `<label class="chk mt12"><input type="checkbox" id="vpDel" checked> ${v.oldPlain === 1 ? 'Den älteren, unverschlüsselten Schnappschuss' : `Die ${v.oldPlain} älteren, unverschlüsselten Schnappschüsse`} der Datenbank auf diesem Gerät löschen (empfohlen, denn dort stehen die Daten im Klartext). Die verschlüsselten Komplettsicherungen bleiben.</label>` : ''}
        <p class="muted s m-10-0-0">Das Verschlüsseln dauert wenige Sekunden. Vorher legt Clubwerk eine Sicherung an.</p>
        <div class="btns"><button class="btn ghost" id="vpC" type="button">Abbrechen</button><button class="btn" id="vpBack" type="button">Code noch einmal zeigen</button><button class="btn primary" id="vpGo" type="button">Verschlüsseln</button></div>`);
      $('vpC').onclick = closeDialog; $('vpBack').onclick = () => vaultShowCode(prep.code, probe);
      $('vpGo').onclick = () => busy($('vpGo'), async () => {
        try {
          const r = await api('vault/enable', 'POST', { password: pw, typed: $('vpT').value, deleteOld: $('vpDel') ? $('vpDel').checked : false });
          closeDialog(); toast(`Verschlüsselt${r.files ? ` – auch ${r.files} ${r.files === 1 ? 'Datei' : 'Dateien'}` : ''}${r.removed ? `, ${r.removed === 1 ? '1 alter Schnappschuss' : `${r.removed} alte Schnappschüsse`} gelöscht` : ''}.`);
          RENDER.sicherung().catch(fail);
        } catch (e) { fail(e); }
      });
      setTimeout(() => $('vpT') && $('vpT').focus(), 50);
    };
    vaultShowCode(prep.code, probe);
  }

  RENDER.sicherung = async () => {
    const [b, dx, st] = await Promise.all([api('backups'), api('dropbox'), api('backups/status')]);
    setTimeout(() => renderVaultCard().catch(fail), 0);
    const owner = me.role === 'oberadmin';
    const when = iso => (iso ? new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–');
    const fileDate = f => { const m = String(f).match(/^(\d{4})-(\d{2})-(\d{2})(?:_(\d{2})(\d{2}))?/); return m ? `${m[3]}.${m[2]}.${m[1].slice(2)}${m[4] ? `, ${m[4]}:${m[5]}` : ''}` : f; };
    // beide Listen (hier / Dropbox) gleich aufgebaut: Stand | Größe | Aktionen – gleiche Spaltenbreiten, gleicher Rahmen
    const kTable = (title, rows) => `<div class="scroll" style="max-height:40vh"><table class="tbl kompakt" style="table-layout:fixed"><tr><th>${title}</th><th class="r" style="width:110px">Größe</th><th class="r" style="width:320px"></th></tr>${rows}</table></div>`;
    const okPill = (ok, t) => `<span class="pill ${ok ? 'g' : 'a'}">${t}</span>`;
    // Ziel gestört: letzter Versuch schlug fehl und war jünger als der letzte Erfolg
    const tgBad = t => Boolean(t.enabled && t.last_error && (!t.last_ok || t.last_error.slice(0, 24) > t.last_ok));
    const tgPill = (t, bad) => (!t.enabled ? '<span class="pill">aus</span>' : t.reconnect ? '<span class="pill r">Neu verbinden</span>' : bad ? `<span class="pill r" title="${esc(t.last_error.slice(25))}">Fehler</span>` : t.last_ok ? '<span class="pill g">in Ordnung</span>' : '<span class="pill">noch nicht</span>');
    $('main').innerHTML = `<h2 class="page">Datensicherung</h2>
      <p class="lead">Jede Nacht entsteht eine <b>verschlüsselte Komplettsicherung</b> mit allem, was Clubwerk enthält, und geht an die Sicherungsziele. Öffnen lässt sie sich nur mit dem Sicherungspasswort.</p>
      ${b.restored ? `<div class="banner g">${esc(b.restored)}</div>` : ''}
      ${b.pending ? `<div class="banner a db">Beim nächsten Neustart wird <b>${esc(b.pending)}</b> wiederhergestellt${/_komplett\.db$/.test(b.pending) ? ' (mit Belegen, Bildern und Erweiterungen)' : ''}. Der aktuelle Stand wird vorher automatisch beiseitegelegt.
        <div class="row mt8"><button class="btn small primary" id="bRestart">Jetzt neu starten</button><button class="btn small" id="bCancel">Abbrechen</button></div></div>` : ''}
      ${st.warn ? `<div class="banner ${st.warnLevel || 'a'}">${esc(st.warn)}</div>` : ''}
      <div class="kpis">
        <div class="kpi ${st.last_error && !st.last_ok ? 'warn' : ''}"><div class="l">Letzte Sicherung</div><div class="v">${st.last_ok ? when(st.last_ok) : 'noch keine'}</div><div class="muted s">${esc(st.last_msg ? st.last_msg.replace(/^\d{4}-\d{2}-\d{2}: /, '') : (st.hasKey ? 'täglich ab ' + st.hour + ' Uhr' : 'Sicherungspasswort fehlt'))}</div></div>
        <div class="kpi ${st.probe_at && !st.probe_ok ? 'warn' : ''}"><div class="l">Probe-Wiederherstellung</div><div class="v">${st.probe_at ? (st.probe_ok ? 'in Ordnung' : 'Fehler') : 'noch keine'}</div><div class="muted s">${st.probe_at ? 'am ' + when(st.probe_at) : 'jeden Sonntag automatisch'}</div></div>
        <div class="kpi ${st.targetsOn && st.targetsOk < st.targetsOn ? 'warn' : ''}"><div class="l">Sicherungsziele</div><div class="v">${st.targetsOn ? `${st.targetsOk} von ${st.targetsOn} in Ordnung` : 'keins'}</div><div class="muted s">${st.targetsOn ? esc(st.targets.filter(t => t.enabled).map(t => t.name).join(' · ')) : 'Sicherung bleibt nur hier auf dem Gerät'}</div></div>
      </div>
      ${st.last_error && !st.targets.some(t => t.last_error && st.last_error.includes(t.name + ':')) ? `<div class="banner r">Letzter Fehler: ${esc(st.last_error.slice(25))}</div>` : ''}
 <div id="vaultCard"></div>
      <div class="card"><h3>Jetzt</h3><div class="row">
        <button class="btn ${st.hasKey ? 'primary' : ''}" id="bkRun" ${st.hasKey ? '' : 'disabled'}>Jetzt sichern</button>
        ${st.local[0] ? `<a class="btn" href="api/admin/backups/komplett/file/${encodeURIComponent(st.local[0].file)}">Letzte Komplettsicherung herunterladen (${size(st.local[0].size)})</a>` : ''}</div>
        <p class="muted s">Die heruntergeladene Datei (<code>.cwbackup</code>) eignet sich als zweites Exemplar außer Haus, z. B. auf einem USB-Stick. Sie ist verschlüsselt.</p>
</div>

      <div class="card" id="bkProbeCard"><h3>Probe-Wiederherstellung ${st.probe_at ? okPill(st.probe_ok && !(st.probe || {}).hinweis, st.probe_ok ? ((st.probe || {}).hinweis ? 'Hinweis' : 'in Ordnung') : 'Fehler') : ''}</h3>
        <p class="muted s mt0">Jeden Sonntag nach der Sicherung lädt Clubwerk die neueste Sicherung zurück – reihum von einem Sicherungsziel, ohne Ziel die Datei hier –, startet sich damit abgeschottet zur Probe und zählt die wichtigsten Daten. Hier wird dabei nichts verändert.</p>
        ${st.probe_at ? `<p class="m-0-0-6">${st.probe_ok ? '✓' : '✗'} ${esc(when(st.probe_at))} · ${esc(st.probe_msg)}</p>
          ${(st.probe || {}).zahlen && st.probe.zahlen.length ? `<p class="muted s m-0-0-6">${st.probe.zahlen.map(z => `${z.n.toLocaleString('de-DE')} ${esc(z.label)}`).join(' · ')}</p>` : ''}
          ${(st.probe || {}).hinweis ? `<div class="banner a">Sicherung wirkt unvollständig oder veraltet: ${esc(st.probe.hinweis)}</div>` : ''}
          ${(st.probe || {}).prev && st.probe.prev.at ? `<p class="muted s m-0-0-6">Vorherige Probe: ${esc(when(st.probe.prev.at))}${st.probe.prev.quelle ? ' · ' + esc(st.probe.prev.quelle) : ''} · ${st.probe.prev.ok ? '✓' : '✗'}</p>` : ''}` : '<p class="muted s m-0-0-6">Noch keine Probe gelaufen.</p>'}
        <div class="row"><button class="btn" id="bkProbe" ${st.hasKey && (st.local.length || st.targetsOn) ? '' : 'disabled'}>Jetzt prüfen</button></div></div>

      <div class="card"><h3>Sicherungspasswort ${okPill(st.hasKey, st.hasKey ? 'festgelegt' : 'fehlt')}</h3>
        ${st.hasKey ? `<p class="muted s mt0">Festgelegt am ${esc(deTime(st.pwAt))} Uhr. Wird es geändert, lassen sich ältere Sicherungen weiter mit dem damaligen Passwort öffnen.</p>`
          : '<p class="muted s mt0">Mit diesem Passwort werden alle Sicherungen verschlüsselt. <b>Ohne das Passwort ist eine Sicherung wertlos</b> – deshalb danach unbedingt das Notfallblatt ausdrucken und sicher verwahren (z. B. beim Kassenwart oder im Tresor).</p>'}
        ${st.pwCheckDue && owner ? '<div class="banner a" id="bkPwDue">Seit über einem halben Jahr nicht mehr geprüft: Passt das notierte Sicherungspasswort noch? Ohne das richtige Passwort sind alle Sicherungen wertlos.</div>' : ''}
        ${owner ? (st.hasKey ? `<div class="row">${st.pwCheckDue ? '<button class="btn primary" id="bkPwTest">Passwort prüfen …</button>' : ''}<button class="btn" id="bkPwChange">Passwort ändern …</button><button class="btn" id="bkSheet">Notfallblatt drucken …</button></div>` : `<div class="row">
          <label class="f fx1-180">Sicherungspasswort<input type="password" id="bkPw1" autocomplete="new-password" placeholder="mind. 10 Zeichen"></label>
          <label class="f fx1-180">Wiederholen<input type="password" id="bkPw2" autocomplete="new-password"></label>
          <label class="f fx1-180">Dein Passwort<input type="password" id="bkMy" autocomplete="current-password" placeholder="zur Bestätigung"></label>
          <button class="btn primary" id="bkPwSet" style="align-self:flex-end">Festlegen</button></div>`) : '<p class="muted s">Festlegen und ändern darf nur ein Benutzer mit allen Rechten.</p>'}</div>

      <div class="card"><h3>Zeitplan &amp; Aufbewahrung</h3><div class="row">
        <label class="f fx1-140">Uhrzeit<select id="bkHour">${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === st.hour ? 'selected' : ''}>${String(h).padStart(2, '0')}:00 Uhr</option>`).join('')}</select></label>
        <label class="f fx1-140">Tägliche behalten<input id="bkDaily" class="n" value="${st.daily}" inputmode="numeric"></label>
        <label class="f fx1-140">Wöchentliche<input id="bkWeekly" class="n" value="${st.weekly}" inputmode="numeric"></label>
        <label class="f fx1-140">Monatliche<input id="bkMonthly" class="n" value="${st.monthly}" inputmode="numeric"></label>
        <button class="btn primary" id="bkSave">Speichern</button></div>
        <label class="chk mt12"><input type="checkbox" id="bkReadable" data-nodirty ${st.readable ? 'checked' : ''}> Zusätzlich lesbare Auszüge der aktiven Module hochladen (Excel, unverschlüsselt – z. B. Getränke-Stand, Arbeitszeiten, Tür- und Beregnungsprotokoll)</label>
        <p class="muted s">Auf den Sicherungszielen bleiben die neuesten ${st.daily} Tage, dazu je Woche (${st.weekly}) und je Monat (${st.monthly}) die jüngste Sicherung – so reicht der Verlauf weit zurück, ohne dass der Speicher voll läuft. Für einzelne Ziele lässt sich das abweichend einstellen. Hier in der App bleiben die letzten 3.</p></div>

      <div class="card"><h3>Sicherungsziele ${st.targetsOn ? okPill(st.targetsOk === st.targetsOn, `${st.targetsOk} von ${st.targetsOn} in Ordnung`) : '<span class="pill a">keins eingerichtet</span>'}</h3>
        <p class="muted s mt0">Wohin die verschlüsselte Komplettsicherung jede Nacht zusätzlich geht. Am sichersten sind zwei Ziele an verschiedenen Orten – z. B. Google Drive oder Dropbox außer Haus und das NAS oder die FRITZ!Box im Vereinsheim.</p>
        ${st.targets.length ? `<div class="scroll"><table class="tbl kompakt"><tr><th>Ziel</th><th>Zuletzt erfolgreich</th><th>Status</th><th class="r"></th></tr>
          ${st.targets.map(t => { const bad = tgBad(t), pill = tgPill(t, bad); return `<tr class="${t.enabled ? '' : 'off'}"><td style="min-width:220px"><b>${esc(t.name)}</b>${t.insecure ? ' <span class="pill a">unverschlüsselt</span>' : ''}<span class="k-handy"> ${pill}</span><div class="muted s k-desk">${esc(t.typeLabel)} · ${esc(t.where)}</div></td>
            <td class="k-mob muted s k-lang">${esc(t.where)}</td>
            <td>${t.last_ok ? when(t.last_ok) : '–'}</td>
            <td class="k-desk nw">${pill}</td>
            <td class="r ws-nw"><button class="btn small" data-tgtest="${esc(t.id)}">Testen</button>${owner ? ` <button class="btn small" data-tgedit="${esc(t.id)}">Bearbeiten</button>` : ''}</td></tr>`; }).join('')}</table></div>
          ${st.targets.filter(tgBad).map(t => `<div class="banner r" style="margin:10px 0 0;display:block">${esc(t.name)}: <span>${esc(t.last_error.slice(25))}</span>${owner && t.type === 'gdrive' && t.reconnect ? `<div class="row mt8"><button class="btn small" data-gdre="${esc(t.id)}">Neu verbinden …</button></div>` : ''}</div>`).join('')}` : ''}
        <div class="row mt12">
          ${owner ? '<button class="btn" id="tgAdd">Ziel hinzufügen …</button>' : ''}
          ${owner || !dx.connected ? `<button class="btn" id="dxSetup">${dx.connected ? 'Dropbox neu verbinden …' : 'Dropbox verbinden …'}</button>` : ''}
        </div>
        ${owner ? '' : '<p class="muted s">Ziele anlegen, ändern und entfernen darf nur ein Benutzer mit allen Rechten.</p>'}
        <div id="dxLegacy"></div>
      </div>

      <div class="card"><h3>Wiederherstellen</h3>
        <p class="muted s mt0">Eine Komplettsicherung ersetzt beim nächsten Neustart <b>alles</b>: Datenbank, Belege, Bilder und Erweiterungen. Der aktuelle Stand wird vorher beiseitegelegt. ${owner ? '' : 'Wiederherstellen darf nur ein Benutzer mit allen Rechten.'}</p>
        ${st.local.length ? kTable('Hier in der App', st.local.map(x => `<tr><td>${esc(fileDate(x.file))}</td><td class="r">${size(x.size)}</td>
            <td class="r"><a class="btn small" href="api/admin/backups/komplett/file/${encodeURIComponent(x.file)}">Herunterladen</a>${owner ? ` <button class="btn small danger-h" data-krestore="local" data-file="${esc(x.file)}">Wiederherstellen …</button>` : ''}</td></tr>`).join('')) : '<p class="empty">Noch keine Komplettsicherung hier in der App.</p>'}
        ${st.targets.map(t => `<div id="tgf_${esc(t.id)}" class="mt12"></div>`).join('')}
        ${owner ? `<div class="row mt12"><label class="btn">Komplettsicherung hochladen …<input type="file" id="bkUp" accept=".cwbackup,.vhsicherung,application/octet-stream" hidden></label>
          <span class="muted s" style="align-self:center">z. B. nach einer Neuinstallation: zuerst einrichten, dann hier die Datei vom USB-Stick wählen.</span></div>` : ''}
      </div>

      <div class="card"><h3>Aus Sicherung übernehmen</h3>
        <p class="muted s mt0">Nur einzelne Module oder Teile aus einer Komplettsicherung holen – z. B. nach einer Neuinstallation die Artikel mit Bildern. Gleicher Name → aktualisiert, sonst neu. Gelöscht und ersetzt wird nichts.</p>
        ${owner ? '<div class="row"><button class="btn" id="tlOpen">Aus Sicherung übernehmen …</button></div>' : '<p class="muted s">Übernehmen darf nur ein Benutzer mit allen Rechten.</p>'}</div>

      <div class="card"><h3>Datenbank-Schnappschüsse</h3>
        <p class="muted s mt0">Zusätzlich sichert die App jede Nacht nur die Datenbank (die letzten 14 Nächte) und vor jedem Versionswechsel – praktisch, um schnell einen Fehler der letzten Tage rückgängig zu machen. Alte Schnappschüsse räumt die App selbst auf.</p>
        <div class="row mb12"><button class="btn" id="bNow">Schnappschuss jetzt</button><label class="btn">.db-Datei einspielen …<input type="file" id="bUp" accept=".db,application/octet-stream" hidden></label></div>
        ${b.list.length ? `<div class="scroll"><table class="tbl kompakt"><tr><th>Art</th><th>Stand</th><th class="r">Größe</th><th></th></tr>
        ${b.list.map(x => { const k = (x.file.match(/_(auto|manuell|vor-wiederherstellung|hochgeladen|komplett|vor-update)\.db$/) || [])[1]; return `<tr title="${esc(x.file)}">
          <td>${x.file === 'ha-snapshot.db' ? 'vor letztem HA-Backup' : esc(KIND_B[k] || 'Schnappschuss')}</td><td>${deTime(x.mtime.replace('T', ' ').slice(0, 19))}</td><td class="r">${size(x.size)}</td>
          <td class="r"><button class="btn small" data-bkdl="${esc(x.file)}">Herunterladen …</button> <button class="btn small danger-h" data-restore="${esc(x.file)}">Wiederherstellen …</button></td></tr>`; }).join('')}</table></div>` : '<p class="empty">Noch kein Schnappschuss vorhanden.</p>'}</div>`;

    // Sicherungen auf den Zielen nachladen (braucht etwas länger) – je Ziel eine Tabelle im gleichen Aufbau
    for (const t of st.targets) api(`backups/targets/${encodeURIComponent(t.id)}/files`).then(r => {
      const el = $('tgf_' + t.id); if (!el || !r.files.length) return;
      el.innerHTML = kTable('In ' + esc(t.name), r.files.map(x => `<tr><td>${esc(fileDate(x.file))}</td><td class="r">${size(x.size)}</td><td class="r">${owner ? `<button class="btn small danger-h" data-krestore="target" data-target="${esc(t.id)}" data-file="${esc(x.file)}">Wiederherstellen …</button>` : ''}</td></tr>`).join(''));
      bindRestore();
    }).catch(() => { const el = $('tgf_' + t.id); if (el) el.innerHTML = `<p class="muted s m0">${esc(t.name)}: gerade nicht erreichbar – Sicherungen dort lassen sich im Moment nicht auflisten.</p>`; });
    // alte, unverschlüsselte Dateien früherer Versionen in Dropbox
    if (dx.connected) api('backups/remote').then(r => {
      if ($('dxLegacy') && r.legacy) $('dxLegacy').innerHTML = `<div class="banner a" style="margin-top:12px;display:block">In Dropbox liegen noch ${r.legacy} Dateien aus früheren Versionen in <code>Datenbank</code> und <code>Excel</code> – <b>unverschlüsselt</b>.
        ${owner ? '<div class="row mt8"><button class="btn small" id="dxLegacyDel">Alte Dateien löschen …</button></div>' : ''}</div>`;
      if ($('dxLegacyDel')) $('dxLegacyDel').onclick = async () => {
        const pw = await askText(`Die ${r.legacy} alten, unverschlüsselten Dateien in Dropbox löschen?\n\nDie neuen, verschlüsselten Sicherungen bleiben erhalten. Bitte mit deinem Passwort bestätigen.`, '', { password: true, ok: 'Löschen' });
        if (pw === null) return;
        try { const x = await api('backups/remote/cleanup-legacy', 'POST', { myPassword: pw }); toast(`${x.removed} Dateien gelöscht.`); RENDER.sicherung(); } catch (e) { fail(e); }
      };
    }).catch(() => { /* Dropbox gerade nicht erreichbar – steht in der Zieltabelle */ });

    const notfallblatt = pw => printHtml(`<div class="pr nf">
      <div class="prhead"><div><div class="prclub">${esc(cache.settings.clubName || '')}</div><h1>Notfallblatt Datensicherung</h1></div><div class="prmeta">Clubwerk<br>erstellt am ${new Date().toLocaleDateString('de-DE')}</div></div>
      <p><b>Sicher verwahren!</b> Wer dieses Blatt hat, kann die Sicherungen des Vereins lesen. Ohne dieses Passwort lässt sich keine Sicherung wiederherstellen.</p>
      <div class="nflabel">Sicherungspasswort</div><div class="nfpw">${esc(pw)}</div>
      <h2>Wo liegen die Sicherungen?</h2>
      <ul>${st.targets.map(t => `<li>${esc(t.name)} (${esc(t.typeLabel)}): <b>${esc(t.where)}/Komplett</b></li>`).join('')}
        <li>Je Tag eine Datei, z. B. <i>2026-10-17_Clubwerk.cwbackup</i></li>
        <li>Jedes Home-Assistant-Backup enthält Clubwerk mit allen Daten (dort zurückspielen: Einstellungen → System → Backups)</li></ul>
      <h2>Wiederherstellen nach einem Totalausfall</h2>
      <ol><li>Home Assistant einrichten und das Add-on „Clubwerk“ installieren und starten.</li>
        <li>In der Seitenleiste „Clubwerk“ öffnen und mit einem beliebigen Passwort einrichten.</li>
        <li>Datensicherung → Wiederherstellen → „Komplettsicherung hochladen …“ (oder erst das Sicherungsziel wieder einrichten und dort die Sicherung wählen).</li>
        <li>Das Sicherungspasswort von diesem Blatt eingeben und das Add-on neu starten. Danach gelten wieder die alten Benutzer und Passwörter.</li></ol>
      <div class="prfoot"><span>Aufbewahrt bei: ______________________________</span><span>Datum: ____________</span></div></div>`);
    const sheetAsk = () => dialog(`<h2>Notfallblatt drucken</h2><p class="muted">Zum Drucken bitte das Sicherungspasswort eingeben – es wird nirgends gespeichert.</p>
      <label class="f">Sicherungspasswort<input type="password" id="nfPw" autocomplete="off"></label>
      <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="ok">Drucken</button></div>`);
    if ($('bkSheet')) $('bkSheet').onclick = () => {
      sheetAsk(); $('c').onclick = closeDialog;
      $('ok').onclick = () => busy($('ok'), async () => { try { await api('backups/password/check', 'POST', { password: $('nfPw').value }); const pw = $('nfPw').value; closeDialog(); notfallblatt(pw); } catch (e) { fail(e); } });
    };
    if ($('bkPwTest')) $('bkPwTest').onclick = () => {
      dialog(`<h2>Sicherungspasswort prüfen</h2><p class="muted">Bitte das notierte Sicherungspasswort eingeben (z. B. vom Notfallblatt). Es wird nur verglichen, nicht gespeichert.</p>
        <label class="f">Sicherungspasswort<input type="password" id="ptPw" autocomplete="off"></label><div id="ptMsg"></div>
        <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="ok">Prüfen</button></div>`);
      $('c').onclick = closeDialog;
      $('ok').onclick = () => busy($('ok'), async () => {
        try { await api('backups/password/check', 'POST', { password: $('ptPw').value }); closeDialog(); toast('Das Passwort stimmt.'); RENDER.sicherung(); }
        catch (e) { $('ptMsg').innerHTML = `<div class="banner r">${esc(e.message)} Das notierte Passwort passt nicht – bitte ein neues festlegen („Passwort ändern …“) und das Notfallblatt neu drucken.</div>`; }
      });
    };
    const afterSet = pw => {
      dialog(`<h2>Sicherungspasswort festgelegt</h2><div class="banner a db">Jetzt bitte das Notfallblatt ausdrucken und sicher verwahren. Ohne das Passwort lässt sich keine Sicherung wiederherstellen.</div>
        <div class="btns"><button class="btn ghost" id="c">Später</button><button class="btn primary" id="ok">Notfallblatt drucken</button></div>`);
      $('c').onclick = () => { closeDialog(); RENDER.sicherung(); };
      $('ok').onclick = () => { closeDialog(); notfallblatt(pw); RENDER.sicherung(); };
    };
    if ($('bkPwSet')) $('bkPwSet').onclick = async () => {
      if ($('bkPw1').value !== $('bkPw2').value) return fail(new Error('Die beiden Passwörter stimmen nicht überein.'));
      const pw = $('bkPw1').value;
      try { await api('backups/password', 'POST', { password: pw, myPassword: $('bkMy').value }); afterSet(pw); } catch (e) { fail(e); }
    };
    if ($('bkPwChange')) $('bkPwChange').onclick = () => {
      dialog(`<h2>Sicherungspasswort ändern</h2><p class="muted">Neue Sicherungen werden mit dem neuen Passwort verschlüsselt. Ältere Sicherungen lassen sich weiter mit dem bisherigen Passwort öffnen – das alte Notfallblatt also aufheben.</p>
        <label class="f">Neues Sicherungspasswort (mind. 10 Zeichen)<input type="password" id="cp1" autocomplete="new-password"></label>
        <label class="f">Wiederholen<input type="password" id="cp2" autocomplete="new-password"></label>
        <label class="f">Dein Passwort zur Bestätigung<input type="password" id="cpMy" autocomplete="current-password"></label>
        <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="ok">Ändern</button></div>`);
      $('c').onclick = closeDialog;
      $('ok').onclick = () => busy($('ok'), async () => {
        if ($('cp1').value !== $('cp2').value) return fail(new Error('Die beiden Passwörter stimmen nicht überein.'));
        const pw = $('cp1').value;
        try { await api('backups/password', 'POST', { password: pw, myPassword: $('cpMy').value }); closeDialog(); afterSet(pw); } catch (e) { fail(e); }
      });
    };
    $('bkRun').onclick = async () => {
      $('bkRun').disabled = true; $('bkRun').textContent = 'Sichert …';
      try { const r = await api('backups/run', 'POST', {}); toast('Gesichert: ' + r.msg.replace(/^\d{4}-\d{2}-\d{2}: /, '')); } catch (e) { fail(e); }
      RENDER.sicherung();
    };
    $('bkProbe').onclick = async () => {
      $('bkProbe').disabled = true; $('bkProbe').textContent = 'Prüft …';
      try { await api('backups/probe', 'POST', {}); toast('Probe-Wiederherstellung fertig.'); } catch (e) { fail(e); }
      RENDER.sicherung();
    };
    $('bkSave').onclick = async () => {
      try { await api('backups/settings', 'PUT', { hour: $('bkHour').value, daily: $('bkDaily').value, weekly: $('bkWeekly').value, monthly: $('bkMonthly').value }); toast('Gespeichert.'); RENDER.sicherung(); } catch (e) { fail(e); }
    };
    $('bkReadable').onchange = async () => {
      const on = $('bkReadable').checked; let myPassword;
      if (on) { myPassword = await askText('Lesbare Auszüge (Namen, Beträge, Protokolle) gehen dann unverschlüsselt zu den Sicherungszielen. Bitte mit deinem Passwort bestätigen.', '', { password: true, ok: 'Einschalten' }); if (myPassword === null) { $('bkReadable').checked = false; return; } }
      try { await api('backups/settings', 'PUT', { readable: on, myPassword }); toast(on ? 'Lesbare Auszüge werden mit hochgeladen.' : 'Nur noch die verschlüsselte Komplettsicherung.'); } catch (e) { $('bkReadable').checked = !on; fail(e); }
    };

    // Wiederherstellen aus einer Komplettsicherung
    const restoreDialog = (source, file, label, sameKey = true, target = '') => {
      dialog(`<h2>Komplettsicherung wiederherstellen?</h2>
        <div class="banner r db">Stand vom <b>${esc(label)}</b>. Beim nächsten Neustart werden Datenbank, Belege, Bilder und Erweiterungen ersetzt – alles seitdem Gebuchte und Eingetragene geht verloren. Der aktuelle Stand wird vorher beiseitegelegt.</div>
        <label class="f">Sicherungspasswort ${sameKey ? '<span class="muted s">(nur nötig, wenn die Sicherung mit einem anderen Passwort erstellt wurde)</span>' : ''}<input type="password" id="rsPw" autocomplete="off"></label>
        <label class="f">Dein Passwort zur Bestätigung<input type="password" id="rsMy" autocomplete="current-password"></label>
        <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn danger" id="ok">Wiederherstellen</button></div>`);
      $('c').onclick = closeDialog;
      $('ok').onclick = () => busy($('ok'), async () => {
        $('ok').disabled = true; $('ok').textContent = 'Entschlüsselt …';
        try {
          const r = await api('backups/komplett/restore', 'POST', { source, target, file, password: $('rsPw').value, myPassword: $('rsMy').value });
          closeDialog(); toast(`Geprüft (Stand ${new Date(r.created).toLocaleString('de-DE')}) – wird beim Neustart übernommen.`); RENDER.sicherung();
        } catch (e) { $('ok').disabled = false; $('ok').textContent = 'Wiederherstellen'; fail(e); if (e.message && /Sicherungspasswort/.test(e.message)) $('rsPw').focus(); }
      });
    };
    function bindRestore() {
      $('main').querySelectorAll('[data-krestore]').forEach(btn => btn.onclick = () => restoreDialog(btn.dataset.krestore, btn.dataset.file, fileDate(btn.dataset.file), true, btn.dataset.target || ''));
    }
    bindRestore();
    if ($('bkUp')) $('bkUp').onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      toast('Wird hochgeladen …');
      try {
        const r = await fetch('api/admin/backups/komplett/upload', { method: 'POST', body: f, headers: { 'Content-Type': 'application/octet-stream', 'X-Clubwerk': '1' } });
        const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Fehler');
        restoreDialog('upload', j.id, new Date(j.created).toLocaleString('de-DE'), j.sameKey);
      } catch (err) { fail(err); }
      e.target.value = '';
    };

    /* ---------- Aus Sicherung übernehmen (Teil-Wiederherstellung): öffnen → Teile wählen → Vorschau → übernehmen ---------- */
    if ($('tlOpen')) $('tlOpen').onclick = () => {
      let sel = null, upId = null, inh = null;   // gewählte Quelle, hochgeladene Datei, geöffneter Inhalt
      const quellen = st.local.map(x => ({ v: 'local|' + x.file, t: 'Hier in der App: ' + fileDate(x.file), source: 'local', file: x.file }));
      const zu = () => { if (inh) api('backups/teil/schliessen', 'POST', {}).catch(() => {}); closeDialog(); };
      const schritt1 = () => {
        dialog(`<h2>Aus Sicherung übernehmen</h2>
          <p class="muted s mt0">Die Sicherung wird nur hier in Clubwerk geöffnet. Passwörter werden nicht gespeichert.</p>
          <label class="f">Sicherung<select id="tlSrc">${quellen.map(q => `<option value="${esc(q.v)}">${esc(q.t)}</option>`).join('')}<option value="upload">Datei von diesem Gerät …</option></select></label>
          <label class="f ${quellen.length ? 'hidden' : ''}" id="tlFileL">Datei (.cwbackup)<input type="file" id="tlFile" accept=".cwbackup,.vhsicherung,application/octet-stream"></label>
          <label class="f">Sicherungspasswort<input type="password" id="tlPw" autocomplete="off" aria-describedby="tlPwH"><span class="muted s" id="tlPwH">Leer lassen = das hier festgelegte.</span></label>
          <label class="f">Tresor der Sicherung<input type="password" id="tlVault" autocomplete="off" aria-describedby="tlVaultH"><span class="muted s" id="tlVaultH">Nur für vertrauliche Daten wie Kontakte von Firmen: Wiederherstellungscode oder Passwort eines damaligen Admins.</span></label>
          <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="ok">Öffnen</button></div>`);
        if (!quellen.length) $('tlSrc').value = 'upload';
        if (sel) $('tlSrc').value = sel;
        $('tlFileL').classList.toggle('hidden', $('tlSrc').value !== 'upload');
        $('tlSrc').onchange = () => { $('tlFileL').classList.toggle('hidden', $('tlSrc').value !== 'upload'); upId = null; };
        $('tlFile').onchange = () => { upId = null; };
        for (const t of st.targets) api(`backups/targets/${encodeURIComponent(t.id)}/files`).then(r => {
          if (!$('tlSrc')) return;
          for (const x of r.files) { const q = { v: `target|${t.id}|${x.file}`, t: `${t.name}: ${fileDate(x.file)}`, source: 'target', target: t.id, file: x.file }; quellen.push(q);
            $('tlSrc').insertBefore(new Option(q.t, q.v), $('tlSrc').querySelector('option[value="upload"]')); }
        }).catch(() => {});
        $('c').onclick = zu;
        $('ok').onclick = () => busy($('ok'), async () => {
          sel = $('tlSrc').value;
          let body;
          try {
            if (sel === 'upload') {
              if (!upId) {
                const f = $('tlFile').files[0]; if (!f) { toast('Bitte eine Datei wählen.', true); return; }
                $('ok').textContent = 'Lädt hoch …';
                const r = await fetch('api/admin/backups/komplett/upload', { method: 'POST', body: f, headers: { 'Content-Type': 'application/octet-stream', 'X-Clubwerk': '1' } });
                const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Fehler');
                upId = j.id;
              }
              body = { source: 'upload', file: upId };
            } else { const q = quellen.find(x => x.v === sel); body = { source: q.source, target: q.target, file: q.file }; }
            $('ok').textContent = 'Öffnet …';
            inh = await api('backups/teil/oeffnen', 'POST', { ...body, password: $('tlPw').value, tresor: $('tlVault').value });
            schritt2();
          } catch (e) { $('ok').textContent = 'Öffnen'; fail(e); if (/Sicherungspasswort/.test(e.message || '')) $('tlPw').focus(); }
        });
      };
      const teile = () => { const m = new Map(); for (const g of inh.gruppen) for (const t of g.teile) m.set(t.id, t); return m; };
      const schritt2 = (gewaehlt = []) => {
        dialog(`<h2>Was übernehmen?</h2>
          <p class="muted s mt0">Sicherung vom ${esc(new Date(inh.created).toLocaleString('de-DE'))}${inh.app ? ' (Clubwerk ' + esc(inh.app) + ')' : ''}. Gleicher Name → aktualisiert, sonst neu. Gelöscht wird nichts.</p>
          ${inh.tresorFalsch ? '<div class="banner a">Der Tresor der Sicherung ließ sich mit dem eingegebenen Code bzw. Passwort nicht öffnen – vertrauliche Teile bleiben gesperrt.</div>' : ''}
          <div class="tl-liste">${inh.gruppen.map(g => `<div class="tl-gruppe ${g.teile.length > 2 || g.id === 'kern' ? 'breit' : ''}"><h3>${esc(g.name)}</h3>${g.sperre ? `<p class="muted s">${esc(g.sperre)}</p>` : ''}
            <div class="tl-teile">${g.teile.map(t => `<label class="chk"><input type="checkbox" data-teil="${esc(t.id)}" ${g.sperre ? 'disabled' : ''} ${gewaehlt.includes(t.id) ? 'checked' : ''}> <span><b>${esc(t.label)}</b>${t.detail ? `<br><span class="muted s">${esc(t.detail)}</span>` : ''}<span class="muted s" data-auto-text></span></span></label>`).join('')}</div></div>`).join('')}</div>
          <div class="btns"><button class="btn ghost" id="back">Zurück</button><button class="btn primary" id="ok">Vorschau</button></div>`);
        const map = teile();
        const box = id => $('dialog').querySelector(`[data-teil="${CSS.escape(id)}"]`);
        const pruefen = () => {   // Abhängigkeiten: automatisch mit wählen und direkt darunter erklären
          $('dialog').querySelectorAll('[data-teil]').forEach(b => { if (b.dataset.auto) { b.disabled = false; delete b.dataset.auto; b.parentNode.querySelector('[data-auto-text]').textContent = ''; } });
          for (const t of map.values()) if (box(t.id) && box(t.id).checked) for (const n of t.braucht || []) {
            const b = box(n); if (!b || b.dataset.auto) continue;
            b.checked = true; b.disabled = true; b.dataset.auto = '1';
            const el = b.parentNode.querySelector('[data-auto-text]'); el.textContent = `Automatisch dabei – ${t.warum}.`; el.insertAdjacentHTML('afterbegin', '<br>');
          }
        };
        $('dialog').querySelectorAll('[data-teil]').forEach(b => { b.onchange = pruefen; });
        pruefen();
        $('back').onclick = schritt1;
        $('ok').onclick = () => busy($('ok'), async () => {
          const auswahl = [...$('dialog').querySelectorAll('[data-teil]:checked')].map(b => b.dataset.teil);
          if (!auswahl.length) { toast('Bitte mindestens einen Teil wählen.', true); return; }
          try { const r = await api('backups/teil/vorschau', 'POST', { id: inh.id, auswahl }); schritt3(r); }
          catch (e) { fail(e); if (e.status === 410) schritt1(); }
        });
      };
      const zeilen = z => `<div class="tl-zeilen">${z.map(x => `<div class="tl-zeile"><b>${esc(x.name)}</b><span>${esc(x.text)}</span></div>`).join('')}</div>`;
      const schritt3 = v => {
        dialog(`<h2>Vorschau</h2>
          <p class="muted s mt0">So sähe die Übernahme aus – noch ist nichts verändert. Vorher legt Clubwerk automatisch einen Schnappschuss des jetzigen Stands an.</p>
          ${v.dazu.length ? v.dazu.map(d => `<p class="muted s">„${esc(d.label)}“ ist automatisch dabei – ${esc(d.warum)}.</p>`).join('') : ''}
          ${zeilen(v.zeilen)}
          <label class="f">Dein Passwort zur Bestätigung<input type="password" id="tlMy" autocomplete="current-password"></label>
          <div class="btns"><button class="btn ghost" id="back">Zurück</button><button class="btn primary" id="ok">Übernehmen</button></div>`);
        $('back').onclick = () => schritt2(v.auswahl);
        $('ok').onclick = () => busy($('ok'), async () => {
          try {
            const r = await api('backups/teil/uebernehmen', 'POST', { id: inh.id, auswahl: v.auswahl, myPassword: $('tlMy').value });
            inh = null;
            dialog(`<h2>Übernommen</h2>${zeilen(r.zeilen)}
              <p class="muted s">Der vorherige Stand liegt als Schnappschuss unter „Datenbank-Schnappschüsse“ (vor Wiederherstellung). Der Vorgang steht im Protokoll.</p>
              <div class="btns"><button class="btn primary" id="ok">Fertig</button></div>`);
            $('ok').onclick = () => { closeDialog(); RENDER.sicherung(); };
          } catch (e) { fail(e); if (e.status === 410) schritt1(); }
        });
      };
      schritt1();
    };

    /* ---------- Sicherungsziele ---------- */
    const tgById = id => st.targets.find(t => t.id === id);
    $('main').querySelectorAll('[data-tgtest]').forEach(btn => btn.onclick = async () => {
      btn.disabled = true; btn.textContent = 'Prüft …';
      try { await api(`backups/targets/${encodeURIComponent(btn.dataset.tgtest)}/test`, 'POST', {}); toast(`„${tgById(btn.dataset.tgtest).name}“: Verbindung in Ordnung.`); } catch (e) { fail(e); }
      btn.disabled = false; btn.textContent = 'Testen';
    });
    const tgRemove = async t => {
      closeDialog();
      const pw = await askText(`Sicherungsziel „${t.name}“ entfernen?\n\nDie Dateien dort bleiben erhalten, es wird nur nicht mehr dorthin gesichert. Bitte mit deinem Passwort bestätigen.`, '', { password: true, ok: 'Entfernen' });
      if (pw === null) return;
      try { await api(`backups/targets/${encodeURIComponent(t.id)}`, 'DELETE', { myPassword: pw }); toast('Entfernt.'); RENDER.sicherung(); } catch (e) { fail(e); }
    };
    $('main').querySelectorAll('[data-tgedit]').forEach(btn => btn.onclick = () => (btn.dataset.tgedit === 'dropbox' ? dropboxDialog() : tgById(btn.dataset.tgedit).type === 'gdrive' ? gdriveDialog(tgById(btn.dataset.tgedit)) : targetDialog(tgById(btn.dataset.tgedit))));
    $('main').querySelectorAll('[data-gdre]').forEach(btn => btn.onclick = () => gdriveSetup(tgById(btn.dataset.gdre)));
    if ($('tgAdd')) $('tgAdd').onclick = () => targetDialog(null);
    if ($('dxSetup')) $('dxSetup').onclick = () => dropboxSetup();

    const HINTS = {
      webdav: 'Nextcloud/ownCloud: <code>https://cloud.example.de/remote.php/dav/files/BENUTZER</code> · Hetzner Storage Box: <code>https://uXXXXX.your-storagebox.de</code> · Synology/QNAP: WebDAV im NAS einschalten, dann <code>https://nas.local:5006</code>.',
      sftp: 'Synology: Systemsteuerung → Dateidienste → FTP → „SFTP-Dienst aktivieren“. Am besten einen eigenen Benutzer anlegen, der nur den Sicherungsordner sieht.',
      ftp: 'FRITZ!Box mit USB-Speicher: Heimnetz → USB/Speicher → „Zugriff über FTP aktiv“ und unter System → FRITZ!Box-Benutzer einen Benutzer mit NAS-Recht anlegen; Server <code>fritz.box</code>, Verbindung „FTPS (explizit)“, Port 21.',
    };
    const targetDialog = t => {
      const isNew = !t;
      let typ = t ? t.type : 'webdav';
      let fp = t ? (t.hostKey || t.certFp || '') : '';
      const v = (k, d = '') => (t && t[k] !== undefined && t[k] !== null ? t[k] : d);
      const pwPh = t && t.hasSecret ? 'placeholder="•••••• (gespeichert – leer lassen = unverändert)"' : '';
      const fieldsHtml = () => typ === 'webdav' ? `
          <div class="row"><label class="f fx1">WebDAV-Adresse<input id="tgUrl" value="${esc(v('url'))}" placeholder="https://cloud.example.de/…"></label></div>
          <div class="row"><label class="f fx1">Benutzer<input id="tgUser" value="${esc(v('user'))}" autocomplete="off"></label><label class="f fx1">Passwort / App-Passwort<input id="tgPw" type="password" ${pwPh} autocomplete="new-password"></label></div>`
        : typ === 'sftp' ? `
          <div class="row"><label class="f fx1">Server<input id="tgHost" value="${esc(v('host'))}" placeholder="nas.local oder 192.168.178.20"></label><label class="f fx1">Port<input id="tgPort" class="n" value="${esc(v('port', 22))}" inputmode="numeric"></label></div>
          <div class="row"><label class="f fx1">Benutzer<input id="tgUser" value="${esc(v('user'))}" autocomplete="off"></label><label class="f fx1">Anmeldung<select id="tgAuth"><option value="password" ${v('auth') !== 'key' ? 'selected' : ''}>Passwort</option><option value="key" ${v('auth') === 'key' ? 'selected' : ''}>Privater Schlüssel</option></select></label></div>
          <div id="tgSecretBox"></div>`
        : `
          <div class="row"><label class="f fx1">Verbindung<select id="tgMode"><option value="ftps" ${v('mode', 'ftps') === 'ftps' ? 'selected' : ''}>FTPS (explizit, empfohlen)</option><option value="ftps-implicit" ${v('mode') === 'ftps-implicit' ? 'selected' : ''}>FTPS (implizit, Port 990)</option><option value="ftp" ${v('mode') === 'ftp' ? 'selected' : ''}>FTP – unverschlüsselt</option></select></label></div>
          <div class="row"><label class="f fx1">Server<input id="tgHost" value="${esc(v('host'))}" placeholder="fritz.box"></label><label class="f fx1">Port<input id="tgPort" class="n" value="${esc(v('port', 21))}" inputmode="numeric"></label></div>
          <div class="row"><label class="f fx1">Benutzer<input id="tgUser" value="${esc(v('user'))}" autocomplete="off"></label><label class="f fx1">Passwort<input id="tgPw" type="password" ${pwPh} autocomplete="new-password"></label></div>`;
      const secretBox = () => { if (!$('tgSecretBox')) return; $('tgSecretBox').innerHTML = $('tgAuth').value === 'key'
        ? `<label class="f">Privater Schlüssel (OpenSSH, beginnt mit -----BEGIN …)<textarea id="tgKey" rows="5" style="font-family:ui-monospace,monospace;font-size:12px" ${t && t.hasSecret ? 'placeholder="(gespeichert – leer lassen = unverändert)"' : ''}></textarea></label>`
        : `<div class="row"><label class="f fx1">Passwort<input id="tgPw" type="password" ${pwPh} autocomplete="new-password"></label></div>`; };
      const fpBox = (f, changed) => {
        if (!f) { $('tgFp').innerHTML = ''; return; }
        $('tgFp').innerHTML = `<div class="banner ${changed ? 'r' : 'a'}" style="margin-top:8px;display:block">${changed ? '<b>Achtung: Der Server meldet sich anders als bisher.</b> Nur bestätigen, wenn er bewusst neu eingerichtet oder das Zertifikat erneuert wurde.<br>' : ''}
          ${typ === 'sftp' ? 'Fingerabdruck des Servers' : 'Fingerabdruck des Zertifikats'}:<div style="font-family:ui-monospace,monospace;font-size:12.5px;word-break:break-all;margin:6px 0">${esc(f)}</div>
          <label class="chk"><input type="checkbox" id="tgFpOk" ${fp === f ? 'checked' : ''}> Stimmt mit der Anzeige im Gerät überein – diesem Server vertrauen</label></div>`;
        $('tgFpOk').onchange = () => { fp = $('tgFpOk').checked ? f : ''; };
      };
      dialog(`<h2>${isNew ? 'Sicherungsziel hinzufügen' : 'Sicherungsziel bearbeiten'}</h2>
        <div class="row"><label class="f fx1">Art<select id="tgType" ${isNew ? '' : 'disabled'}><option value="dropbox">Dropbox (App key + App secret)</option><option value="gdrive">Google Drive (eigene Google-App)</option><option value="webdav">WebDAV (Nextcloud, NAS, Storage Box …)</option><option value="sftp">SFTP (SSH)</option><option value="ftp">FTPS / FTP (z. B. FRITZ!Box)</option></select></label>
          <label class="f fx1">Name<input id="tgName" value="${esc(v('name'))}" placeholder="z. B. NAS Vereinsheim"></label></div>
        <p class="muted s m-0-0-8" id="tgHint"></p>
        <div id="tgFields"></div>
        <div class="row"><label class="f fx1">Ordner auf dem Ziel<input id="tgFolder" value="${esc(v('folder', '/Clubwerk'))}"></label></div>
        <label class="chk mt8"><input type="checkbox" id="tgOwnRet" ${t && t.retention ? 'checked' : ''}> Eigene Aufbewahrung für dieses Ziel (sonst wie oben eingestellt)</label>
        <div class="row ${t && t.retention ? '' : 'hidden'} mt8" id="tgRet">
          <label class="f fx1">Tägliche<input id="tgD" class="n" value="${esc(t && t.retention ? t.retention.daily : st.daily)}" inputmode="numeric"></label>
          <label class="f fx1">Wöchentliche<input id="tgW" class="n" value="${esc(t && t.retention ? t.retention.weekly : st.weekly)}" inputmode="numeric"></label>
          <label class="f fx1">Monatliche<input id="tgM" class="n" value="${esc(t && t.retention ? t.retention.monthly : st.monthly)}" inputmode="numeric"></label></div>
        <div id="tgFp"></div><div id="tgIns"></div>
        <label class="chk mt8"><input type="checkbox" id="tgOn" ${!t || t.enabled ? 'checked' : ''}> Aktiv – jede Nacht hierhin sichern</label>
        <label class="f mt8">Dein Passwort zur Bestätigung<input type="password" id="tgMy" autocomplete="current-password"></label>
        ${isNew ? '' : '<div class="dz"><button class="btn ghost danger" id="tgDel">Entfernen …</button></div>'}
        <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn" id="tgTest">Verbindung testen</button><button class="btn primary" id="ok">Speichern</button></div>`, true);
      if ($('tgDel')) $('tgDel').onclick = () => tgRemove(t);
      const draw = () => { $('tgType').value = typ; $('tgHint').innerHTML = HINTS[typ]; $('tgFields').innerHTML = fieldsHtml();
        if ($('tgAuth')) { secretBox(); $('tgAuth').onchange = secretBox; }
        if ($('tgMode')) $('tgMode').onchange = () => { fp = ''; fpBox(''); $('tgPort').value = $('tgMode').value === 'ftps-implicit' ? 990 : 21; insBox(); };
        fpBox(fp); insBox(); };
      const insBox = () => { const ins = (typ === 'ftp' && $('tgMode') && $('tgMode').value === 'ftp') || (typ === 'webdav' && /^http:/i.test(($('tgUrl') || {}).value || ''));
        $('tgIns').innerHTML = ins ? '<div class="banner r" style="margin-top:8px;display:block">Unverschlüsselt: Das Passwort geht im Klartext durchs Netz. Die Sicherung selbst bleibt verschlüsselt. Nur im eigenen Netz verwenden.<label class="chk mt6"><input type="checkbox" id="tgInsOk"> Verstanden, trotzdem verwenden</label></div>' : ''; };
      $('tgType').onchange = () => { if ($('tgType').value === 'dropbox') { closeDialog(); dropboxSetup(); return; } if ($('tgType').value === 'gdrive') { closeDialog(); gdriveSetup(null); return; } typ = $('tgType').value; fp = ''; draw(); };
      $('tgFields').addEventListener('input', e => { if (e.target.id === 'tgUrl') insBox(); if (e.target.id === 'tgHost' || e.target.id === 'tgPort') { fp = ''; fpBox(''); } });
      $('tgOwnRet').onchange = () => $('tgRet').classList.toggle('hidden', !$('tgOwnRet').checked);
      draw();
      const collect = () => {
        const o = { type: typ, name: $('tgName').value, folder: $('tgFolder').value, enabled: $('tgOn').checked, allowInsecure: Boolean($('tgInsOk') && $('tgInsOk').checked) };
        if ($('tgUrl')) o.url = $('tgUrl').value;
        if ($('tgHost')) { o.host = $('tgHost').value; o.port = $('tgPort').value; }
        o.user = $('tgUser').value;
        if ($('tgAuth')) o.auth = $('tgAuth').value;
        if ($('tgMode')) o.mode = $('tgMode').value;
        if (typ === 'sftp') o.hostKey = fp; if (typ === 'ftp') o.certFp = fp;
        o.retention = $('tgOwnRet').checked ? { daily: $('tgD').value, weekly: $('tgW').value, monthly: $('tgM').value } : null;
        return o;
      };
      const secret = () => ($('tgKey') ? $('tgKey').value : $('tgPw') ? $('tgPw').value : '');
      $('c').onclick = closeDialog;
      $('tgTest').onclick = async () => {
        $('tgTest').disabled = true; $('tgTest').textContent = 'Prüft …';
        try {
          const r = await api('backups/targets/test', 'POST', { id: t ? t.id : undefined, target: collect(), secret: secret() || undefined });
          if (r.needConfirm) { fpBox(r.fingerprint, r.changed); toast('Bitte den Fingerabdruck prüfen und bestätigen, dann erneut testen.', true); }
          else { if (r.fingerprint && !fp) { fp = r.fingerprint; } toast('Verbindung in Ordnung – Testdatei geschrieben und gelöscht.'); }
        } catch (e) { fail(e); }
        $('tgTest').disabled = false; $('tgTest').textContent = 'Verbindung testen';
      };
      $('ok').onclick = () => busy($('ok'), async () => {
        $('ok').disabled = true;
        try {
          const body = { target: collect(), secret: secret() || undefined, myPassword: $('tgMy').value };
          await api(isNew ? 'backups/targets' : `backups/targets/${encodeURIComponent(t.id)}`, isNew ? 'POST' : 'PUT', body);
          closeDialog(); toast('Gespeichert – ab heute Nacht wird auch hierhin gesichert.'); RENDER.sicherung();
        } catch (e) { $('ok').disabled = false; fail(e); }
      });
    };
    /* Google Drive: Bearbeiten (Name, Ordner, Aktiv, Aufbewahrung) – die Zugangsdaten kommen nur über „Bei Google anmelden“ */
    const gdriveDialog = t => {
      dialog(`<h2>Google Drive</h2><p class="muted">Verbunden${t.account ? ` mit <b>${esc(t.account)}</b>` : ''}. Clubwerk sieht in Google Drive nur die Dateien, die es selbst angelegt hat.</p>
        <div class="row"><label class="f fx1">Name<input id="gdName" value="${esc(t.name)}"></label><label class="f fx1">Ordner in „Meine Ablage“<input id="gdFolder" value="${esc(t.folder)}"></label></div>
        <label class="chk mt8"><input type="checkbox" id="gdOwnRet" ${t.retention ? 'checked' : ''}> Eigene Aufbewahrung für dieses Ziel (sonst wie oben eingestellt)</label>
        <div class="row ${t.retention ? '' : 'hidden'} mt8" id="gdRet">
          <label class="f fx1">Tägliche<input id="gdD" class="n" value="${esc(t.retention ? t.retention.daily : st.daily)}" inputmode="numeric"></label>
          <label class="f fx1">Wöchentliche<input id="gdW" class="n" value="${esc(t.retention ? t.retention.weekly : st.weekly)}" inputmode="numeric"></label>
          <label class="f fx1">Monatliche<input id="gdM" class="n" value="${esc(t.retention ? t.retention.monthly : st.monthly)}" inputmode="numeric"></label></div>
        <label class="chk mt8"><input type="checkbox" id="gdOn" ${t.enabled ? 'checked' : ''}> Aktiv – jede Nacht hierhin sichern</label>
        <label class="f mt8">Dein Passwort zur Bestätigung<input type="password" id="gdMy" autocomplete="current-password"></label>
        <div class="row mt12"><button class="btn" id="gdRe">Neu verbinden …</button></div>
        <div class="dz"><button class="btn ghost danger" id="gdDel">Entfernen …</button></div>
        <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="ok">Speichern</button></div>`, true);
      $('c').onclick = closeDialog;
      $('gdDel').onclick = () => tgRemove(t);
      $('gdOwnRet').onchange = () => $('gdRet').classList.toggle('hidden', !$('gdOwnRet').checked);
      $('gdRe').onclick = () => gdriveSetup(t);
      $('ok').onclick = () => busy($('ok'), async () => {
        try {
          await api(`backups/targets/${encodeURIComponent(t.id)}`, 'PUT', { target: { name: $('gdName').value, folder: $('gdFolder').value, enabled: $('gdOn').checked,
            retention: $('gdOwnRet').checked ? { daily: $('gdD').value, weekly: $('gdW').value, monthly: $('gdM').value } : null }, myPassword: $('gdMy').value });
          closeDialog(); toast('Gespeichert – Testdatei geschrieben, gelesen und gelöscht.'); RENDER.sicherung();
        } catch (e) { fail(e); }
      });
    };
    /* Google Drive verbinden (neu oder neu verbinden): Client-ID/Secret, dann Code für google.com/device – Clubwerk fragt im Hintergrund nach */
    const gdriveSetup = async t => {
      const info = t ? await api(`backups/gdrive/${encodeURIComponent(t.id)}`).catch(() => ({})) : {};
      let flowId = null, timer = null;
      const stop = () => { clearTimeout(timer); if (flowId) { api(`backups/gdrive/flow/${flowId}/cancel`, 'POST', {}).catch(() => {}); flowId = null; } };
      dialog(`<h2>${t ? 'Google Drive neu verbinden' : 'Google Drive verbinden'}</h2>
        <ol class="steps">
          <li>In der <a href="https://console.cloud.google.com/" target="_blank" rel="noopener">Google Cloud Console</a> mit dem Google-Konto des Vereins ein Projekt anlegen und unter <b>APIs und Dienste › Bibliothek</b> die <b>Google Drive API</b> aktivieren.</li>
          <li><b>Google Auth Platform</b> einrichten: Nutzertyp <b>Extern</b>, unter <b>Datenzugriff</b> die Berechtigung <code>…/auth/drive.file</code> hinzufügen, unter <b>Branding</b> App-Name, Support-E-Mail, Startseite, Link zur Datenschutzerklärung und Entwickler-E-Mail eintragen (sonst ist „App veröffentlichen“ gesperrt), dann unter <b>Zielgruppe</b> „<b>App veröffentlichen</b>“. Clubwerk sieht nur Ordner, die es selbst angelegt hat; einen vorhandenen Ordner gleichen Namens legt es daneben neu an. Bleibt die App im Status „Testen“, läuft die Anmeldung nach 7 Tagen ab.</li>
          <li>Unter <b>Clients</b> einen Client vom Typ <b>Fernseher und Geräte mit begrenzter Eingabe</b> erstellen und Client-ID und Client-Secret hier eintragen. Die Anleitung (?) beschreibt jeden Schritt.</li>
        </ol>
        <div class="row"><label class="f fx1">Client-ID<input id="gdId" autocomplete="off" spellcheck="false" placeholder="${info.clientIdHint ? esc(info.clientIdHint) + ' (gespeichert – leer lassen = unverändert)' : '…apps.googleusercontent.com'}"></label>
          <label class="f fx1">Client-Secret<input id="gdSec" type="password" autocomplete="new-password" placeholder="${info.hasSecret ? '•••••• (gespeichert)' : 'GOCSPX-…'}"></label></div>
        ${t ? '' : `<div class="row"><label class="f fx1">Name<input id="gdName" value="Google Drive"></label><label class="f fx1">Ordner in „Meine Ablage“<input id="gdFolder" value="/Clubwerk-Sicherung"></label></div>`}
        <div class="row"><label class="f fx1">Dein Passwort zur Bestätigung<input id="gdMy" type="password" autocomplete="current-password"></label></div>
        <div id="gdFlow"></div>
        <div class="btns"><button class="btn ghost" id="c">Schließen</button><button class="btn primary" id="gdGo">Bei Google anmelden</button></div>`, true);
      $('c').onclick = () => { stop(); closeDialog(); };
      const show = f => {
        const el = $('gdFlow'); if (!el) { stop(); return; }
        if (f.state === 'wartet') el.innerHTML = `<div class="card" style="margin:12px 0 0;text-align:center">
            <p class="m-0-0-8">Am Handy oder Rechner <a href="${esc(f.url)}" target="_blank" rel="noopener"><b>${esc(f.url.replace(/^https:\/\/(www\.)?/, ''))}</b></a> öffnen, mit dem Google-Konto des Vereins anmelden und diesen Code eingeben:</p>
            <div style="font:700 28px/1.3 ui-monospace,Menlo,Consolas,monospace;letter-spacing:3px;border:2px solid var(--line);border-radius:12px;padding:12px 10px;margin:0 0 10px;word-break:break-all" id="gdCode">${esc(f.userCode)}</div>
            <div class="row" style="justify-content:center"><button class="btn small" id="gdCopy">Code kopieren</button></div>
            <p class="muted s m-10-0-0">Wartet auf die Bestätigung bei Google … Der Code gilt bis ${esc(new Date(f.expiresAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }))} Uhr.</p></div>`;
        else if (f.state === 'prueft') el.innerHTML = '<div class="banner a mt12">Bestätigt – Clubwerk schreibt, liest und löscht jetzt eine Testdatei in Google Drive …</div>';
        else if (f.state === 'fertig') { flowId = null; closeDialog(); toast(`Google Drive verbunden${f.account ? ' (' + f.account + ')' : ''} – Testdatei geschrieben, gelesen und gelöscht.`); RENDER.sicherung(); return; }
        else { flowId = null; el.innerHTML = `<div class="banner r" style="margin-top:12px;display:block">${esc(f.error || 'Abgebrochen.')}</div>`; $('gdGo').disabled = false; $('gdGo').textContent = 'Noch einmal anmelden'; return; }
        if ($('gdCopy')) $('gdCopy').onclick = () => copyText(f.userCode, 'Code kopiert.');
        timer = setTimeout(() => api(`backups/gdrive/flow/${f.id}`).then(show).catch(e => { flowId = null; fail(e); }), 2000);
      };
      $('gdGo').onclick = async () => {
        if ($('gdGo').disabled) return;
        stop(); $('gdGo').disabled = true;
        try {
          const f = await api('backups/gdrive/start', 'POST', { id: t ? t.id : undefined, clientId: $('gdId').value.trim() || undefined, clientSecret: $('gdSec').value.trim() || undefined, myPassword: $('gdMy').value,
            target: t ? undefined : { name: $('gdName').value, folder: $('gdFolder').value } });
          flowId = f.id; show(f);
        } catch (e) { $('gdGo').disabled = false; fail(e); }
      };
    };
    const dropboxDialog = () => {
      dialog(`<h2>Dropbox</h2><p class="muted">Verbunden mit <b>${esc(dx.account || 'Dropbox-App')}</b>. Alles liegt unter <code>Dropbox/Apps/&lt;App-Name&gt;/…</code>.</p>
        <div class="row"><label class="f fx1">Ordner in Dropbox<input id="dxFolder" value="${esc(dx.folder)}"></label></div>
        <label class="chk mt8"><input type="checkbox" id="dxOn" ${dx.enabled ? 'checked' : ''}> Aktiv – jede Nacht hierhin sichern</label>
        <div class="row mt12"><button class="btn" id="dxRekey">App key / Secret ändern, neu verbinden …</button></div>
        <div class="dz"><button class="btn ghost danger" id="dxOff">Verbindung trennen …</button></div>
        <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="ok">Speichern</button></div>`);
      $('c').onclick = closeDialog;
      $('dxRekey').onclick = () => { closeDialog(); dropboxSetup(); };
      $('ok').onclick = () => busy($('ok'), async () => { try { await api('dropbox', 'PUT', { folder: $('dxFolder').value, enabled: $('dxOn').checked }); closeDialog(); toast('Gespeichert.'); RENDER.sicherung(); } catch (e) { fail(e); } });
      $('dxOff').onclick = async () => { closeDialog(); if (!await ask('Dropbox-Verbindung trennen?\n\nBereits hochgeladene Dateien bleiben in Dropbox.', { ok: 'Trennen' })) return; await api('dropbox/disconnect', 'POST', {}).catch(fail); RENDER.sicherung(); };
    };
    const dropboxSetup = async () => {
      const d = await api('dropbox');
      dialog(`<h2>Dropbox verbinden</h2>
        ${d.connected ? `<div class="banner a"><span>Zurzeit verbunden mit <b>${esc(d.account || 'Dropbox-App')}</b>. Mit neuen Schlüsseln oder einem neuen Code wird die Verbindung ersetzt – bereits hochgeladene Dateien bleiben in Dropbox.</span></div>` : ''}
        <ol class="steps">
          <li>Auf <a href="https://www.dropbox.com/developers/apps" target="_blank" rel="noopener">dropbox.com/developers/apps</a> mit dem Vereins-Dropbox-Konto anmelden → <b>Create app</b> → <b>Scoped access</b> → <b>App folder</b> → Name z. B. „Vereinsname-Vereinsheim“.</li>
          <li>Reiter <b>Permissions</b>: <code>files.metadata.read</code>, <code>files.content.write</code>, <code>files.content.read</code> und <code>account_info.read</code> anhaken → <b>Submit</b>. Häkchen später geändert? Dann hier neu verbinden – erst dann gelten sie.</li>
          <li>Reiter <b>Settings</b>: <b>App key</b> und <b>App secret</b> hier eintragen und speichern.</li>
        </ol>
        <div class="row"><label class="f fx1">App key<input id="dxKey" value="${esc(d.appKey)}" autocomplete="off"></label>
          <label class="f fx1">App secret<input id="dxSecret" type="password" placeholder="${d.hasSecret ? '•••••• (gespeichert)' : ''}" autocomplete="new-password"></label></div>
        <div class="row"><label class="f fx1">Dein Passwort (zur Bestätigung)<input id="dxMy" type="password" autocomplete="current-password"></label></div>
        <div class="btns" style="justify-content:flex-start;margin-top:12px"><button class="btn primary" id="dxSaveKeys">Speichern</button></div>
        ${d.authUrl && d.hasSecret ? `<ol class="steps mt14" start="4">
          <li><a class="btn small primary" href="${esc(d.authUrl)}" target="_blank" rel="noopener">Bei Dropbox freigeben ↗</a> – im neuen Fenster <b>Zulassen</b> klicken.</li>
          <li>Den angezeigten Code kopieren und hier einfügen:</li></ol>
          <div class="row"><label class="f fx1">Code von Dropbox<input id="dxCode" autocomplete="off"></label></div>` : ''}
        <div class="btns"><button class="btn ghost" id="c">Schließen</button>${d.authUrl && d.hasSecret ? '<button class="btn primary" id="dxConnect">Verbinden</button>' : ''}</div>`, true);
      $('c').onclick = closeDialog;
      $('dxSaveKeys').onclick = async () => { try { await api('dropbox', 'PUT', { appKey: $('dxKey').value, appSecret: $('dxSecret').value || undefined, myPassword: $('dxMy').value }); toast('Gespeichert – jetzt bei Dropbox freigeben.'); dropboxSetup(); } catch (e) { fail(e); } };
      if ($('dxConnect')) $('dxConnect').onclick = async () => { try { const r = await api('dropbox/connect', 'POST', { code: $('dxCode').value, myPassword: $('dxMy').value }); closeDialog(); toast('Dropbox verbunden, Testdatei gespeichert' + (r.account ? ': ' + r.account : '') + '.'); RENDER.sicherung(); } catch (e) { fail(e); } };
    };
    $('bNow').onclick = async () => { try { const r = await api('backups', 'POST', {}); toast('Gesichert: ' + r.file); RENDER.sicherung(); } catch (e) { fail(e); } };
    if ($('bCancel')) $('bCancel').onclick = async () => { await api('backups/restore', 'DELETE').catch(fail); RENDER.sicherung(); };
    if ($('bRestart')) $('bRestart').onclick = restartApp;
    $('bUp').onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      try {
        const r = await fetch('api/admin/backups/upload', { method: 'POST', body: f, headers: { 'Content-Type': 'application/octet-stream', 'X-Clubwerk': '1' } });
        const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Fehler');
        toast('Sicherung geprüft und abgelegt.'); RENDER.sicherung();
      } catch (err) { fail(err); }
    };
    // Schnappschuss herunterladen: enthält auch Schlüssel der Datensicherung – nur mit dem eigenen Passwort
    $('main').querySelectorAll('[data-bkdl]').forEach(btn => btn.onclick = async () => {
      const pw = await askText('Der Schnappschuss enthält alle Daten und die Schlüssel der Datensicherung. Bitte mit deinem Passwort bestätigen.', '', { password: true, ok: 'Herunterladen' });
      if (pw === null) return;
      try {
        const r = await fetch('api/admin/backups/file/' + encodeURIComponent(btn.dataset.bkdl), { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Clubwerk': '1' }, body: JSON.stringify({ myPassword: pw }) });
        if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || 'Fehler'); }
        const url = URL.createObjectURL(await r.blob()), el = document.createElement('a');
        el.href = url; el.download = btn.dataset.bkdl; document.body.appendChild(el); el.click(); el.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
      } catch (e) { fail(e); }
    });
    $('main').querySelectorAll('[data-restore]').forEach(btn => btn.onclick = async () => {
      const pw = await askText(`„${btn.dataset.restore}“ wiederherstellen?\n\nNur die Datenbank wird ersetzt (Belege und Bilder bleiben). Alle Buchungen seit dieser Sicherung gehen dabei verloren. Der aktuelle Stand wird vorher automatisch gesichert. Die Wiederherstellung passiert beim Neustart.\n\nBitte mit deinem Passwort bestätigen.`, '', { password: true, ok: 'Wiederherstellen' });
      if (pw === null || pw === '') return;
      try { await api('backups/restore', 'POST', { file: btn.dataset.restore, myPassword: pw }); RENDER.sicherung(); } catch (e) { fail(e); }
    });
  };
  async function restartApp() {
    if (!await ask('Clubwerk jetzt neu starten?\n\nDas Tablet ist dafür etwa eine Minute nicht erreichbar.', { ok: 'Neu starten' })) return;
    await api('restart', 'POST', {}).catch(() => {});
    $('main').innerHTML = '<h2 class="page">Neustart …</h2><p class="lead">Die Seite lädt automatisch neu, sobald die Verwaltung wieder da ist. Klappt das nicht, das Add-on in Home Assistant unter Einstellungen → Add-ons → Clubwerk neu starten (dort sollte „Watchdog“ eingeschaltet sein).</p>';
    const t0 = Date.now();
    const poll = async () => {
      try { const r = await fetch('api/admin/status'); if (r.ok && Date.now() - t0 > 3000) { location.reload(); return; } } catch (e) { /* noch nicht da */ }
      if (Date.now() - t0 < 180000) setTimeout(poll, 2000);
    };
    setTimeout(poll, 3000);
  }

  /* =================== Protokoll =================== */
  /** Browserkennung im Protokoll lesbar: „Mozilla/5.0 (Windows NT 10.0; …) Chrome/141…“ → „Chrome · Windows“ (ganzer Text im Tooltip) */
  const shortUA = t => t.replace(/Mozilla\/5\.0[^]*$/, ua => {
    const b = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
    const o = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
    return o ? `${b} · ${o}` : b;
  });
  RENDER.protokoll = async () => {
    const rows = await api('audit');
    $('main').innerHTML = `<h2 class="page">Protokoll</h2>
      <p class="lead">Wer hat wann was geändert? Die letzten 500 Einträge – Anmeldungen, Stornos, Übertragungen, Abschlüsse, Preisänderungen, Lieferungen, Sicherungen.</p>
      <div class="row mb12"><label class="f" style="min-width:260px">Filtern<input id="aq" placeholder="Name oder Aktion"></label></div>
      <div class="scroll"><table class="tbl kompakt" id="at"></table></div>`;
    const draw = () => {
      const q = $('aq').value.trim().toLowerCase();
      $('at').innerHTML = '<tr><th>Zeit</th><th>Wer</th><th>Aktion</th><th>Details</th></tr>' + rows
        .filter(r => !q || `${r.username} ${r.action} ${r.detail}`.toLowerCase().includes(q))
        .map(r => `<tr class="${/fehlgeschlagen/.test(r.action) ? 'off' : ''}"><td class="nw">${deTime(r.at)}</td><td>${esc(r.username || '–')}</td><td class="nw">${esc(r.action)}</td><td class="muted"${r.detail ? ` title="${esc(r.detail)}"` : ''}>${esc(shortUA(r.detail || '').replace(/\b(20\d\d)-(\d\d)-(\d\d)\b(?!T)/g, '$3.$2.$1'))}</td></tr>`).join('')
        || '<tr><td colspan="4"><p class="empty">Kein Eintrag passt zum Filter.</p></td></tr>';
    };
    draw(); $('aq').oninput = draw;
  };

  /** Liest die prägenden Farben aus dem Logo (Bild auf Canvas zeichnen, Pixel zählen; bei SVG exakte Hex-Werte bevorzugen). */
  async function logoColors(url) {
    const blob = await fetch(url, { cache: 'reload' }).then(r => { if (!r.ok) throw new Error(); return r.blob(); });
    const svgHex = blob.type.includes('svg') ? [...new Set(((await blob.text()).match(/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b/gi) || [])
      .map(h => (h.length === 4 ? '#' + [...h.slice(1)].map(x => x + x).join('') : h).toLowerCase()))] : [];
    const img = new Image();
    const src = URL.createObjectURL(blob);
    await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = src; });
    const W = 160, H = Math.max(1, Math.round(W * (img.naturalHeight || 1) / (img.naturalWidth || 1))) || W;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = Math.min(H, 400);
    const cx = cv.getContext('2d'); cx.drawImage(img, 0, 0, cv.width, cv.height); URL.revokeObjectURL(src);
    const px = cx.getImageData(0, 0, cv.width, cv.height).data;
    const buckets = new Map();
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] < 200) continue;
      const [r, g, b] = [px[i], px[i + 1], px[i + 2]];
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      if (mx - mn < 40 || mx < 40 || mn > 225) continue;          // Weiß, Schwarz, Grau überspringen
      const k = (r >> 4) << 8 | (g >> 4) << 4 | (b >> 4);
      const e = buckets.get(k) || { n: 0, r: 0, g: 0, b: 0 }; e.n++; e.r += r; e.g += g; e.b += b; buckets.set(k, e);
    }
    const hex = (r, g, b) => '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
    const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
    const dist = (a, b) => a.reduce((t, v, i) => t + (v - b[i]) ** 2, 0);
    let list = [...buckets.values()].sort((a, b) => b.n - a.n).map(e => ({ n: e.n, c: [e.r / e.n, e.g / e.n, e.b / e.n] }));
    const merged = [];                                              // ähnliche Töne zusammenfassen
    for (const e of list) { const m = merged.find(x => dist(x.c, e.c) < 900); if (m) m.n += e.n; else merged.push(e); }
    const top = merged.length ? merged[0].n : 0;
    const colors = merged.filter(e => e.n >= top * 0.08).slice(0, 6).map(e => {
      const exact = svgHex.map(h => [h, dist(rgb(h), e.c)]).sort((a, b) => a[1] - b[1])[0];
      return { n: e.n, hex: exact && exact[1] < 2500 ? exact[0] : hex(...e.c) };
    });
    const isGreen = h => { const [r, g, b] = rgb(h); return g > r + 15 && g >= b; };
    const uniq = [...new Set(colors.map(c => c.hex))];
    return { colors: uniq, green: (colors.find(c => isGreen(c.hex)) || colors[0] || {}).hex || null };
  }

  /* =================== Einstellungen =================== */
  /* ---------- Modul deinstallieren: Pflicht-Sicherung + doppelte Bestätigung ---------- */
  /* „Demo“ je Modul: abgeschottete Kopie mit Beispieldaten in einem neuen Tab (src/demokopie.js) – nur eine zugleich */
  async function startDemo(b) {
    const w = window.open('', '_blank');   // sofort öffnen – nach dem Warten ließe der Browser kein neues Fenster mehr zu
    if (w) w.document.write(`<!doctype html><meta charset="utf-8"><title>Demo</title><p style="font:16px system-ui;padding:24px">${esc(T('Demo wird vorbereitet …'))}</p>`);
    const start = replace => api('demo-kopie', 'POST', { module: b.dataset.demo, replace });
    let r;
    try { r = await busy(b, () => start(false)); } catch (e) {
      if (e.status === 409 && await ask(`${e.message}\n\n${T('Trotzdem starten? Die laufende Demo endet dann sofort.')}`, { ok: T('Demo starten') })) {
        try { r = await busy(b, () => start(true)); } catch (e2) { e = e2; }
      }
      if (!r) { if (w) w.close(); return fail(e); }
    }
    if (w) { w.location.href = r.url; return; }
    dialog(`<h2>${esc(T('Demo ist bereit'))}</h2><p>${esc(T('Der Browser hat das neue Fenster blockiert.'))}</p>
      <div class="btns"><button class="btn ghost" id="dmC">${esc(T('Schließen'))}</button><a class="btn primary" href="${esc(r.url)}" target="_blank" rel="noopener" id="dmO">${esc(T('Demo öffnen'))}</a></div>`);
    $('dmC').onclick = closeDialog; $('dmO').onclick = closeDialog;
  }
  async function uninstallModule(id, name) {
    let u;
    try { u = await api(`extensions/${id}/usage`); } catch (e) { return fail(e); }
    const amount = [u.total ? `${u.total.toLocaleString('de-DE')} Datensätze` : '', u.files ? `${u.files} Dateien (Belege)` : '', u.access ? `${u.access} Freischaltungen` : '', u.settings ? `${u.settings} Einstellungen` : ''].filter(Boolean).join(', ') || 'keine Daten';
    if (!await ask(`Modul „${name}“ deinstallieren?\n\nGelöscht werden ${u.what}\nBetroffen: ${amount}.\n\nZuerst wird eine Sicherung erstellt, die du herunterladen musst. Mit ihr lässt sich beim erneuten Installieren alles wiederherstellen.`, { ok: 'Weiter: Sicherung erstellen', danger: true })) return;
    let bk;
    try { bk = await api(`extensions/${id}/backup`, 'POST', {}); } catch (e) { return fail(e); }
    dialog(`<h2>„${esc(name)}“ deinstallieren</h2>
      <p><b>Schritt 1:</b> Sicherung herunterladen und gut aufbewahren (enthält alle Daten des Moduls, auch PINs und Schlüssel).</p>
      <p><a class="btn primary" id="unDl" href="api/admin/extensions/backups/${encodeURIComponent(bk.file)}" download>Sicherung herunterladen</a> <span class="muted s">${esc(bk.file)}</span></p>
      <p><b>Schritt 2:</b> Zum Bestätigen den Modulnamen <b>${esc(name)}</b> eintippen.</p>
      <label class="f"><input id="unName" autocomplete="off" placeholder="${esc(name)}" disabled></label>
      <p class="muted s">Die Sicherung bleibt zusätzlich in der Verwaltung gespeichert und wird beim Installieren angeboten.</p>
      <div class="btns"><button class="btn ghost" id="unNo">Abbrechen</button><button class="btn danger" id="unOk" disabled>Endgültig deinstallieren</button></div>`);
    let downloaded = false;
    const check = () => { $('unOk').disabled = !(downloaded && $('unName').value.trim().toLocaleLowerCase('de') === name.toLocaleLowerCase('de')); };
    $('unDl').addEventListener('click', () => { downloaded = true; $('unName').disabled = false; setTimeout(() => $('unName')?.focus(), 50); check(); });
    $('unName').oninput = check;
    $('unNo').onclick = closeDialog;
    $('unOk').onclick = () => busy($('unOk'), async () => {
      if (!await ask(`Wirklich „${name}“ deinstallieren?\n\nAlle Daten des Moduls werden jetzt gelöscht. Rückgängig nur über die heruntergeladene Sicherung.`, { ok: 'Ja, deinstallieren', danger: true })) return;
      try {
        await api(`extensions/${id}/uninstall`, 'POST', { file: bk.file, confirm: $('unName').value });
        closeDialog(); toast(`„${name}“ deinstalliert.`); neuLaden('einstellungen');
      } catch (e) { fail(e); }
    });
  }
  async function installModule(id, name) {
    let u;
    try { u = await api(`extensions/${id}/usage`); } catch (e) { return fail(e); }
    const fmt = b => `${new Date(b.at).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })} · ${b.size < 1048576 ? Math.max(1, Math.round(b.size / 1024)) + ' KB' : (b.size / 1048576).toFixed(1).replace('.', ',') + ' MB'}`;
    dialog(`<h2>„${esc(name)}“ installieren</h2>
      <p class="muted mt0">Mit welchen Daten?</p>
      <div class="instopts">
        ${u.backups.map((b, i) => `<label class="chk"><input type="radio" name="instSrc" value="${esc(b.file)}" ${i ? '' : 'checked'}> Sicherung vom ${esc(fmt(b))}</label>`).join('')}
        <label class="chk"><input type="radio" name="instSrc" value="upload" ${u.backups.length ? '' : 'checked'}> Sicherung aus Datei …</label>
        <input type="file" id="instFile" accept=".zip,application/zip" style="margin:0 0 0 28px">
        <label class="chk"><input type="radio" name="instSrc" value=""> Ohne Daten – neu beginnen</label>
      </div>
      <div class="btns"><button class="btn ghost" id="inNo">Abbrechen</button><button class="btn primary" id="inOk">Installieren</button></div>`);
    $('instFile').onchange = () => { const r = document.querySelector('[name=instSrc][value=upload]'); if (r) r.checked = true; };
    $('inNo').onclick = closeDialog;
    $('inOk').onclick = () => busy($('inOk'), async () => {
      const v = document.querySelector('[name=instSrc]:checked').value;
      $('inOk').disabled = true;
      try {
        let d;
        if (v === 'upload') {
          const f = $('instFile').files[0];
          if (!f) { $('inOk').disabled = false; return fail(new Error('Bitte die Sicherungsdatei auswählen.')); }
          const r = await fetch(`api/admin/extensions/${id}/install`, { method: 'POST', headers: { 'X-Clubwerk': '1', 'Content-Type': 'application/zip' }, body: f });
          d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Installieren fehlgeschlagen.');
        } else d = await api(`extensions/${id}/install`, 'POST', v ? { file: v } : {});
        closeDialog();
        await ask(`„${name}“ installiert\n\n${d.summary}. Das Modul ist aktiv.`, { okOnly: true, danger: false });
        neuLaden('einstellungen');
      } catch (e) { $('inOk').disabled = false; fail(e); }
    });
  }


  /* ---------- Sprachen ---------- */
  const LANG_PROMPT = 'Übersetze die angehängte Clubwerk-Sprachdatei vollständig in [ZIELSPRACHE]. Der Schlüssel links ist der deutsche Originaltext und bleibt unverändert, übersetzt wird nur der Wert rechts. Platzhalter wie {0} oder {name} unverändert übernehmen. Kurze Oberflächentexte kurz halten. Im Abschnitt „_meta“ Sprachcode, Namen der Sprache (in der Sprache selbst), Gebietsschema und Schreibrichtung eintragen. Gib die vollständige Datei als JSON zurück.';
  async function renderLanguages() {
    const box = $('langBody'); if (!box) return;
    const d = await api('sprachen');
    const L = window.CWI18N;
    const src = l => l.code === 'de' ? (l.custom ? `Ausgangssprache, ${l.customCount} Begriffe angepasst` : 'Ausgangssprache')
      : l.builtin ? (l.custom ? `Mitgeliefert, ${l.customCount} Texte angepasst` : 'Mitgeliefert') : l.plugin ? (l.custom ? 'Aus Erweiterung, angepasst' : 'Aus Erweiterung') : 'Importiert';
    const bar = p => `<div class="lbar" title="${p} %"><i style="width:${Math.max(0, Math.min(100, p))}%"></i></div><span class="lpct">${String(p).replace('.', ',')} %</span>`;
    const opt = (sel, first) => (first ? `<option value="">${esc(first)}</option>` : '') + d.languages.map(l => `<option value="${esc(l.code)}" ${l.code === sel ? 'selected' : ''} translate="no">${esc(l.name)}</option>`).join('');
    box.innerHTML = `
      <table class="tbl ltbl kompakt mt16"><tr><th>Sprache</th><th>Code</th><th class="hide-md">Herkunft</th><th>Vollständig</th>${d.canEdit ? '<th class="r"></th>' : ''}</tr>
        ${d.languages.map(l => `<tr><td class="lname"><b translate="no">${esc(l.name)}</b>${l.code === d.club ? ' <span class="pill g">Verein</span>' : ''}</td><td translate="no" class="lcode"><code>${esc(l.code)}</code></td><td class="hide-md">${esc(src(l))}</td><td class="lcov">${bar(l.coverage)}</td>
          ${d.canEdit ? `<td class="r"><div class="lact"><a class="btn small" href="api/admin/sprachen/${encodeURIComponent(l.code)}/download">JSON</a><a class="btn small" href="api/admin/sprachen/${encodeURIComponent(l.code)}/download?format=xlsx">Excel</a>${l.custom ? `<button class="btn small danger" data-lrm="${esc(l.code)}" data-lb="${l.builtin || l.plugin ? 1 : 0}">${l.builtin || l.plugin ? 'Zurücksetzen' : 'Löschen'}</button>` : '<span></span>'}</div></td>` : ''}</tr>`).join('')}
      </table>
      ${d.canEdit ? `<h4 class="lh">Sprache hinzufügen oder Übersetzung verbessern</h4>
      <ol class="lsteps">
        <li><b>Herunterladen:</b> eine leere Vorlage für eine neue Sprache – oder oben eine vorhandene Sprache, um sie zu verbessern bzw. Begriffe anzupassen (z. B. „Spieler“ statt „Mitglieder“ im Deutschen).
          <div class="row mt8"><a class="btn small" href="api/admin/sprachen/vorlage/download">Vorlage als JSON (für KI)</a><a class="btn small" href="api/admin/sprachen/vorlage/download?format=xlsx">Vorlage als Excel (für Übersetzer)</a></div></li>
        <li><b>Übersetzen:</b> die JSON-Datei einer KI (z. B. Claude oder ChatGPT) geben – mit diesem Auftrag:
          <div class="lprompt"><span id="lgPrompt">${esc(LANG_PROMPT)}</span><button class="btn small" id="lgCopy">Kopieren</button></div>
          Die Excel-Datei füllt man in Spalte D aus. Große Dateien dürfen in Teilen übersetzt und nacheinander importiert werden – jeder Import ergänzt die Sprache.</li>
        <li><b>Importieren:</b> die übersetzte Datei (.json oder .xlsx) hier einspielen. Fehlt in der Datei der Sprachcode oder Name, diese Felder ausfüllen.
          <div class="lgimp"><label class="f">Sprachcode<input id="lgCode" placeholder="z. B. fr" maxlength="12"></label><label class="f">Name der Sprache<input id="lgName" placeholder="z. B. Français" maxlength="40"></label>
            <label class="btn primary">Datei importieren …<input type="file" id="lgFile" accept=".json,.xlsx,application/json" hidden></label></div>
          <div id="lgRep"></div></li>
      </ol>` : ''}`;
    if ($('clubLangBody')) $('clubLangBody').innerHTML = `<label class="f" style="max-width:360px">Sprache<select id="lgClub" ${d.canEdit ? '' : 'disabled'}>${opt(d.club)}</select></label>
      <p class="muted s m-8-0-0">Für Tablet, Mitglieder-App, E-Mails, Excel- und PDF-Dateien – und als Vorgabe für alle. Wirkt sofort; Tablets übernehmen sie beim nächsten Neuladen.</p>`;
    if (d.canEdit) {
      if ($('lgClub')) $('lgClub').onchange = async e => {
        try { await api('sprachen/verein', 'PUT', { code: e.target.value }); toast('Vereinssprache geändert. Tablets übernehmen sie beim nächsten Neuladen.'); if (L && !L.chosen()) setTimeout(() => location.reload(), 900); else renderLanguages(); }
        catch (err) { toast(err.message, true); renderLanguages(); }
      };
      $('lgCopy').onclick = () => copyText(T(LANG_PROMPT));
      box.querySelectorAll('[data-lrm]').forEach(b => { b.onclick = async () => {
        const c = b.dataset.lrm, keep = b.dataset.lb === '1';
        if (!await ask(keep ? `Eigene Anpassungen für „${c}“ entfernen? Die mitgelieferte Übersetzung bleibt.` : `Sprache „${c}“ löschen?`, { danger: true, ok: keep ? 'Entfernen' : 'Löschen' })) return;
        try { await api('sprachen/' + encodeURIComponent(c), 'DELETE'); toast(keep ? 'Anpassungen entfernt.' : 'Sprache gelöscht.'); renderLanguages(); } catch (err) { toast(err.message, true); }
      }; });
      $('lgFile').onchange = async e => {
        const f = e.target.files[0]; e.target.value = ''; if (!f) return;
        const q = new URLSearchParams(); if ($('lgCode').value.trim()) q.set('code', $('lgCode').value.trim()); if ($('lgName').value.trim()) q.set('name', $('lgName').value.trim());
        $('lgRep').innerHTML = '<p class="muted">Wird geprüft …</p>';
        try {
          const r = await fetch('api/admin/sprachen/import?' + q, { method: 'POST', body: f, headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(f.name), 'X-Clubwerk': '1' } });
          const j = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(j.error || 'Import fehlgeschlagen.');
          const p = j.report;
          await renderLanguages();
          $('lgRep').innerHTML = `<div class="banner g db"><b translate="no">${esc(p.name)} (${esc(p.code)})</b>: ${p.taken} Texte übernommen${p.empty ? `, ${p.empty} noch leer` : ''}${p.unknown ? `, ${p.unknown} gehören nicht zu dieser Version` : ''}${p.same ? `, ${p.same} unverändert deutsch` : ''}.
            ${p.rejected.length ? `<br>Nicht übernommen (Platzhalter verändert): <ul class="lrej">${p.rejected.slice(0, 10).map(x => `<li translate="no">${esc(x.text)}</li>`).join('')}</ul>` : ''}</div>`;
        } catch (err) { $('lgRep').innerHTML = `<div class="banner r">${esc(err.message)}</div>`; }
      };
    }
  }
  RENDER.einstellungen = async () => { await renderSettings(); sectionize(); if ($('bankBody')) renderBank().catch(e => { if ($('bankBody')) $('bankBody').innerHTML = `<div class="banner r">${esc(e.message)}</div>`; }); if ($('dsBody')) renderPrivacy().catch(e => { if ($('dsBody')) $('dsBody').innerHTML = `<div class="banner r">${esc(e.message)}</div>`; }); if ($('dqBody')) renderQuality().catch(e => { if ($('dqBody')) $('dqBody').innerHTML = `<div class="banner r">${esc(e.message)}</div>`; }); if ($('swBody')) renderSecurity().catch(e => { if ($('swBody')) $('swBody').innerHTML = `<div class="banner r">${esc(e.message)}</div>`; }); if ($('gbJournal')) renderBooks().catch(e => { if ($('gbJournal')) $('gbJournal').innerHTML = `<div class="banner r">${esc(e.message)}</div>`; }); if ($('mailArten') && window.GK.mailArtenKarte) {   // Liste aller Mailarten erst, wenn der Reiter „E-Mails“ zu sehen ist (spart beim Öffnen der Einstellungen Anfrage und Aufbau)
      const el = $('mailArten'), load = () => window.GK.mailArtenKarte(el).catch(e => { el.innerHTML = `<h3>E-Mails</h3><div class="banner r">${esc(e.message)}</div>`; });
      if (!window.IntersectionObserver) load(); else { const io = new IntersectionObserver(es => { if (es.some(x => x.isIntersecting)) { io.disconnect(); load(); } }); io.observe(el); } } renderUpdate().catch(() => {}); renderLanguages().catch(e => { if ($('langBody')) $('langBody').innerHTML = `<div class="banner r">${esc(e.message)}</div>`; }); };

  /* =================== Mein Konto (Benutzerchip): Passwort, Sprache und Aussehen in diesem Browser, E-Mail-Absender =================== */
  RENDER.konto = async () => {
    const L = window.CWI18N, cur = L ? L.chosen() : '';
    const club = L ? (L.langs.find(x => x.code === L.club) || { name: L.club }).name : '';
    $('main').innerHTML = `<h2 class="page">Mein Konto</h2><p class="lead">Passwort, Sprache und Aussehen – das gilt nur für dich.</p>
      <div class="card"><h3>Mein Passwort</h3><div class="row">
        <label class="f">Aktuelles Passwort<input type="password" id="pwCur" autocomplete="current-password"></label>
        <label class="f">Neues Passwort<input type="password" id="pwNew" autocomplete="new-password"></label></div>
        <div class="btns"><button class="btn primary" id="savePw">Passwort ändern</button></div></div>
      <div class="card"><h3>Anzeige in diesem Browser</h3><div class="row">
        ${L ? `<label class="f" style="min-width:240px">Meine Sprache<select id="lgMine">${[['', T('Wie der Verein ({0})', [club])], ...L.langs.map(x => [x.code, x.name])].map(([c, n]) => `<option value="${esc(c)}" ${c === cur ? 'selected' : ''}${c ? ' translate="no"' : ''}>${esc(n)}</option>`).join('')}</select></label>` : ''}
        <label class="f" style="min-width:200px">Darstellung<select id="themeSel">${[['auto', 'Wie das Gerät'], ['light', 'Hell'], ['dark', 'Dunkel'], ['hc', 'Hoher Kontrast']].map(([k, l]) => `<option value="${k}" ${theme() === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
      <p class="muted s m-8-0-0">Wirkt sofort und nur in diesem Browser. Tablet, E-Mails und die Vorgabe für alle legt die Vereinssprache fest (Einstellungen › Verein).</p></div>
      ${can('email') ? '<div id="mailMeBox"></div>' : ''}`;
    $('savePw').onclick = async () => { try { await api('password', 'POST', { current: $('pwCur').value, next: $('pwNew').value }); toast('Passwort geändert.'); $('pwCur').value = $('pwNew').value = ''; } catch (e) { fail(e); } };
    if ($('lgMine')) $('lgMine').onchange = e => L.setLang(e.target.value);
    $('themeSel').onchange = e => { if (window.CWTheme) CWTheme.set(e.target.value); };
    if ($('mailMeBox') && window.GK.mailMe) await window.GK.mailMe($('mailMeBox')).catch(e => { $('mailMeBox').innerHTML = `<div class="banner r">${esc(e.message)}</div>`; });
  };

  /* ---------- Update per ZIP-Upload ---------- */
  async function renderUpdate() {
    const el = $('updBody'); if (!el) return;
    const u = await api('update/status');
    const nodeOld = u.nodeOld ? '<div class="banner a db">Die Node.js-Version enthält noch nicht die Sicherheitskorrekturen vom Oktober 2026. Clubwerk lehnt komprimierte Anfragen deshalb ab. In Home Assistant beim Add-on Clubwerk „Neu bauen“ klicken, das holt die neueste Node.js-Version.</div>' : '';
    if (!u.addonDir) {
      el.innerHTML = `<p>Installiert: <b>${esc(u.current)}</b> · Node.js <b translate="no">${esc(u.node || '–')}</b></p>${nodeOld}` + (u.origin === 'repository'
        ? '<p class="muted s">Diese Installation kommt aus einem Add-on-Repository (z. B. GitHub). Neue Versionen zeigt Home Assistant unter <b>Einstellungen → Add-ons</b> mit „Aktualisieren“ an.</p>'
        : `<div class="banner a db"><b>Das Hochladen ist noch nicht freigeschaltet.</b> Home Assistant hat die neuen Rechte des Add-ons (Zugriff auf den Ordner „addons“) noch nicht übernommen – „Neu bauen“ reicht dafür nicht. So geht es einmalig:
          <ol style="margin:8px 0 0 18px;padding:0;font-weight:500"><li>Einstellungen → Add-ons → <b>Add-on-Store</b> → oben rechts <b>⋮ → Nach Updates suchen</b>.</li>
          <li>Zurück zum Add-on „Clubwerk“ → <b>Aktualisieren</b> klicken (nicht „Neu bauen“). Erscheint kein „Aktualisieren“, liegt im Ordner „addons“ noch die gleiche Version wie installiert – dann zuerst das neue Paket per Samba hineinkopieren.</li>
          <li>Danach diese Seite neu laden.</li></ol></div>${u.supervisorError ? `<p class="muted s">Hinweis von Home Assistant: ${esc(u.supervisorError)}</p>` : ''}`);
      return;
    }
    const res = u.reserves.length ? `<div class="scroll mt14"><table class="tbl" style="table-layout:fixed"><tr><th>Frühere Version (Reserve)</th><th style="width:170px">gesichert am</th><th class="r" style="width:220px"></th></tr>
      ${u.reserves.map(r => `<tr><td><b>${esc(r.version)}</b></td><td>${esc(new Date(r.at).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }))}</td>
        <td class="r">${u.viaIngress ? `<button class="btn small" data-rb="${esc(r.name)}" data-rv="${esc(r.version)}">Zurück auf ${esc(r.version)} …</button>` : ''}</td></tr>`).join('')}</table></div>` : '';
    el.innerHTML = `<div class="kpis mb12"><div class="kpi"><div class="l">Installiert</div><div class="v">${esc(u.current)}</div></div>
        <div class="kpi"><div class="l">Neues Paket</div><div class="v">${u.staged ? esc(u.staged.version) : '–'}</div></div>
        <div class="kpi"><div class="l">Letztes Update</div><div class="v">${u.lastOk ? esc(new Date(u.lastOk).toLocaleDateString('de-DE')) : '–'}</div></div>
        <div class="kpi"><div class="l">Node.js</div><div class="v" translate="no">${esc(u.node || '–')}</div></div></div>
      ${nodeOld}
      ${u.lastError ? `<div class="banner r db">Home Assistant hat das Update nicht automatisch gestartet (${esc(u.lastError)}). Die neuen Dateien liegen schon bereit: <b>Einstellungen → Add-ons → Clubwerk → Aktualisieren</b> (oder „Neu bauen“).</div>` : ''}
      ${!u.viaIngress ? '<div class="banner a db">Updates gehen aus Sicherheitsgründen nur, wenn die Verwaltung über die <b>Home-Assistant-Seitenleiste</b> geöffnet ist.</div>' : `
      <p class="muted s mt0">Das Gesamtpaket (ZIP) hier hochladen – genau die Datei, die sonst per Samba kopiert wird. Clubwerk prüft das Paket, legt vorher automatisch eine Sicherung an, ersetzt den Ordner und lässt Home Assistant die neue Version bauen. Der bisherige Stand bleibt als Reserve erhalten.</p>
      <div class="row"><label class="btn primary">ZIP-Paket hochladen …<input type="file" id="updFile" accept=".zip,application/zip" hidden></label></div>
      <div id="updStage"></div>`}
      ${res}`;
    if ($('updFile')) $('updFile').onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      $('updStage').innerHTML = '<p class="muted mt12">Wird hochgeladen und geprüft …</p>';
      try {
        const r = await fetch('api/admin/update/upload', { method: 'POST', body: f, headers: { 'Content-Type': 'application/zip', 'X-Clubwerk': '1' } });
        const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Fehler');
        await renderUpdate();   // Kennzahlen + geprüftes Paket anzeigen
      } catch (err) { $('updStage').innerHTML = ''; fail(err); }
      e.target.value = '';
    };
    if (u.staged && $('updStage')) stageView({ current: u.current, ...u.staged });
    el.querySelectorAll('[data-rb]').forEach(b => b.onclick = async () => {
      const pw = await askText(`Zurück auf Version ${b.dataset.rv}?\n\nVorher wird automatisch gesichert. Die Daten (Mitglieder, Buchungen …) bleiben, nur das Programm wird ersetzt. Bitte mit deinem Passwort bestätigen.`, '', { password: true, ok: 'Zurück' });
      if (pw === null) return;
      try { await api('update/rollback', 'POST', { name: b.dataset.rb, myPassword: pw }); waitForRestart(); } catch (e) { fail(e); }
    });
  }
  /** Änderungsliste (einfaches Markdown: ## Version, - Punkt, **fett**) sicher darstellen */
  const mdLite = t => esc(t).split('\n').map(l => l.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')).map(l => (/^## /.test(l) ? `<div style="font-weight:700;margin:8px 0 2px">Version ${l.slice(3)}</div>` : /^- /.test(l) ? `<div style="padding-left:14px;text-indent:-10px">• ${l.slice(2)}</div>` : l ? `<div>${l}</div>` : '')).join('');
  function stageView(j) {
    $('updStage').innerHTML = `<div class="banner g" style="margin-top:12px;display:block"><b>Paket geprüft:</b> Version ${esc(j.current)} → <b>${esc(j.version)}</b> · ${j.files} Dateien · ${(j.size / 1048576).toFixed(1).replace('.', ',')} MB
        ${j.depsChanged ? '<br>Diese Version bringt neue Bibliotheken mit – das Neubauen dauert etwas länger und braucht Internet.' : ''}
        ${j.shaShort ? `<br>Prüfsumme <code translate="no" style="user-select:all">${esc(j.shaShort)}</code> – zum Gegenprüfen steht dieselbe Zahl im GitHub-Repository in „PRUEFSUMMEN.md“ bei Version ${esc(j.version)}. Weicht sie ab, das Paket nicht übernehmen.` : ''}</div>
      ${j.changelog ? `<details class="mt8"><summary>Was ist neu?</summary><div class="muted s" style="margin-top:6px;line-height:1.5">${mdLite(j.changelog)}</div></details>` : ''}
      <div class="row mt12"><label class="f" style="flex:1;max-width:340px">Dein Passwort zur Bestätigung<input type="password" id="updPw" autocomplete="current-password"></label>
        <button class="btn primary" id="updGo">Update auf ${esc(j.version)} einspielen</button></div>`;
    $('updGo').onclick = async () => {
      $('updGo').disabled = true; $('updGo').textContent = 'Sichert und ersetzt …';
      try { await api('update/apply', 'POST', { myPassword: $('updPw').value }); waitForRestart(); }
      catch (e) { $('updGo').disabled = false; $('updGo').textContent = `Update auf ${j.version} einspielen`; fail(e); }
    };
  }
  /** Nach dem Auslösen: warten, bis die alte Version weg und die neue da ist, dann neu laden */
  function waitForRestart() {
    dialog(`<h2>Update läuft</h2><p>Home Assistant baut jetzt die neue Version. Das dauert meist 2 bis 10 Minuten. Diese Seite lädt sich danach von selbst neu – bitte offen lassen.</p><div class="vh-dots" id="updWait">Warte auf Home Assistant …</div>`);
    let wentDown = false; const t0 = Date.now();
    const tick = async () => {
      let up = false, st = null;
      try { const r = await fetch('api/admin/update/status', { headers: { 'X-Clubwerk': '1' }, cache: 'no-store' }); up = true; if (r.ok) st = await r.json(); } catch (e) { up = false; }
      if (!up) { wentDown = true; if ($('updWait')) $('updWait').textContent = 'Neue Version wird gebaut und gestartet …'; }
      if (up && wentDown) { location.reload(); return; }
      if (up && st && st.lastError) { closeDialog(); renderUpdate(); return; }
      if (Date.now() - t0 > 20 * 60000) { if ($('updWait')) $('updWait').textContent = 'Das dauert ungewöhnlich lange – bitte unter Einstellungen → Add-ons → Clubwerk nachsehen.'; return; }
      setTimeout(tick, 4000);
    };
    setTimeout(tick, 3000);
  }
  /** Karte „Seitenleiste“ (Einstellungen › Verein): Bereiche umbenennen und ordnen, Einträge verschieben und ordnen. Gespeichert wird für den ganzen Verein. */
  function seitenleisteKarte() {
    const items = navItems(), lab = Object.fromEntries(items.map(i => [i.k, i.label]));
    const STD = Object.fromEntries(BEREICHE.map(x => [x[0], x[1]]));
    // Arbeitskopie: alle Bereiche (auch leere) mit den Einträgen, wie die Leiste sie heute zeigt
    const startL = () => { const g = navGroups(items); return { names: { ...navL().names }, order: berList().map(x => x[0]), lists: Object.fromEntries(BEREICHE.map(x => [x[0], (g.find(y => y.b === x[0]) || { list: [] }).list.map(i => i.k)])) }; };
    let st = startL();
    let ausgang = Object.fromEntries(Object.entries(st.lists).flatMap(([b, l]) => l.map(k => [k, b])));   // Bereich jedes Eintrags vor dem Bearbeiten (fürs Protokoll)
    const nameOf = b => (st.names[b] || '').trim() || STD[b];
    const draw = () => {
      const opts = sel => st.order.map(b => `<option value="${b}" ${b === sel ? 'selected' : ''} translate="no">${esc(nameOf(b))}</option>`).join('');
      $('nvRows').innerHTML = st.order.map((b, bi) => `<div class="nvb" data-b="${b}">
        <div class="nvh"><span class="ton">${bi + 1}</span><b class="nvt">${esc(T('Bereich {0}', [bi + 1]))}</b>
          <label class="f"><input data-nm="${b}" value="${esc(st.names[b] || '')}" placeholder="${esc(T(STD[b]))}" maxlength="24" aria-label="${esc(T('Name des Bereichs'))} ${esc(T(STD[b]))}" translate="no" autocomplete="off"></label>
          <span class="toact"><button type="button" class="btn small" data-bup="${bi}" ${bi ? '' : 'disabled'} aria-label="${esc(T('Bereich nach oben'))}">↑</button><button type="button" class="btn small" data-bdn="${bi}" ${bi < st.order.length - 1 ? '' : 'disabled'} aria-label="${esc(T('Bereich nach unten'))}">↓</button></span></div>
        ${st.lists[b].length ? st.lists[b].map((k, i) => `<div class="nvr"><b>${esc(lab[k])}</b>
          <label class="f"><select data-mv="${esc(k)}" aria-label="${esc(T('Bereich von'))} ${esc(T(lab[k]))}">${opts(b)}</select></label>
          <span class="toact"><button type="button" class="btn small" data-eup="${esc(k)}" ${i ? '' : 'disabled'} aria-label="${esc(T('Eintrag nach oben'))}">↑</button><button type="button" class="btn small" data-edn="${esc(k)}" ${i < st.lists[b].length - 1 ? '' : 'disabled'} aria-label="${esc(T('Eintrag nach unten'))}">↓</button></span></div>`).join('') : `<div class="nvr leer"><span class="muted s">${esc(T('Keine Einträge – hier ist gerade nichts sichtbar.'))}</span></div>`}</div>`).join('');
      const R = $('nvRows');
      R.querySelectorAll('[data-nm]').forEach(i => { i.oninput = () => { st.names[i.dataset.nm] = i.value; R.querySelectorAll('select').forEach(sel => { [...sel.options].forEach(o => { o.textContent = nameOf(o.value); }); }); }; });
      const swap = (a, i, j) => { [a[i], a[j]] = [a[j], a[i]]; draw(); };
      R.querySelectorAll('[data-bup]').forEach(x => { x.onclick = () => swap(st.order, +x.dataset.bup, +x.dataset.bup - 1); });
      R.querySelectorAll('[data-bdn]').forEach(x => { x.onclick = () => swap(st.order, +x.dataset.bdn, +x.dataset.bdn + 1); });
      const whereIs = k => st.order.find(b => st.lists[b].includes(k));
      R.querySelectorAll('[data-eup]').forEach(x => { x.onclick = () => { const l = st.lists[whereIs(x.dataset.eup)], i = l.indexOf(x.dataset.eup); swap(l, i, i - 1); }; });
      R.querySelectorAll('[data-edn]').forEach(x => { x.onclick = () => { const l = st.lists[whereIs(x.dataset.edn)], i = l.indexOf(x.dataset.edn); swap(l, i, i + 1); }; });
      R.querySelectorAll('[data-mv]').forEach(x => { x.onchange = () => { const k = x.dataset.mv; st.lists[whereIs(k)].splice(st.lists[whereIs(k)].indexOf(k), 1); st.lists[x.value].push(k); draw(); const again = R.querySelector(`[data-mv="${k}"]`); if (again) again.focus(); }; });
    };
    draw();
    /* Speichern: Namen/Reihenfolge/Zuordnung. Einträge, die diese Person nicht sieht (fehlendes Recht), behalten ihren gespeicherten Platz. */
    $('nvSave').onclick = () => busy($('nvSave'), async () => {
      const names = {}; for (const b of BEREICHE.map(x => x[0])) { const n = (st.names[b] || '').trim().replace(/\s+/g, ' '); if (n && n !== STD[b]) names[b] = n; }
      const lists = {}, placed = new Set(Object.values(st.lists).flat());
      for (const b of st.order) {
        const l = [...st.lists[b]];
        for (const k of (navL().lists[b] || [])) if (!placed.has(k) && !items.some(i => i.k === k)) l.push(k);   // unsichtbare behalten ihren Platz
        if (l.length) lists[b] = l;
      }
      const def = startDefault();
      const gleich = JSON.stringify(st.order.filter(Boolean)) === JSON.stringify(BEREICHE.map(x => x[0])) && JSON.stringify(Object.fromEntries(Object.entries(st.lists).filter(([, l]) => l.length))) === JSON.stringify(def) && !Object.keys(navL().lists).some(b => (navL().lists[b] || []).some(k => !items.some(i => i.k === k)));
      const order = JSON.stringify(st.order) === JSON.stringify(BEREICHE.map(x => x[0])) ? [] : st.order;
      try {
        const r = await api('settings/nav-layout', 'PUT', { names, order, lists: gleich ? {} : lists, labels: lab, ausgang });
        cache.navLayout = r; st = startL(); ausgang = Object.fromEntries(Object.entries(st.lists).flatMap(([b, l]) => l.map(k => [k, b]))); draw(); navRebuild(); toast('Gespeichert – die Seitenleiste gilt jetzt für alle.');
      } catch (e) { fail(e); }
    });
    // Standard der Leiste (ohne eigene Einstellung), für den Vergleich beim Speichern
    function startDefault() { const g = navGroups(items, NAV0); return Object.fromEntries(g.map(x => [x.b, x.list.map(i => i.k)])); }
    $('nvReset').onclick = () => {
      dialog(`<h2>Seitenleiste auf Standard zurücksetzen?</h2>
        <p>Die Bereiche heißen dann wieder Gastro, Sport, Anlage, Mitglieder, Finanzen und Verein, in dieser Reihenfolge, und jeder Eintrag steht wieder an seinem ursprünglichen Platz. Das gilt für alle, die sich anmelden.</p>
        <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="ok">Zurücksetzen</button></div>`);
      $('c').onclick = closeDialog;
      $('ok').onclick = () => busy($('ok'), async () => {
        try { cache.navLayout = await api('settings/nav-layout', 'DELETE'); closeDialog(); st = startL(); ausgang = Object.fromEntries(Object.entries(st.lists).flatMap(([b, l]) => l.map(k => [k, b]))); draw(); navRebuild(); toast('Die Seitenleiste ist wieder im Standard.'); } catch (e) { fail(e); }
      });
    };
  }
  /* Einstellungen in Unterbereiche aufteilen (Karten werden nach ihrer Überschrift zugeordnet) */
  const SETTING_SECS = [['verein', 'Verein'], ['bank', 'Bankkonten'], ['buchfuehrung', 'Buchführung'], ['mail', 'Postfach'], ['emails', 'E-Mails'], ['erreichbar', 'Erreichbarkeit'], ['sicherheit', 'Sicherheit'], ['datenschutz', 'Datenschutz'], ['daten', 'Datenqualität'], ['tablet', 'Tablet'], ['module', 'Module'], ['sprache', 'Sprachen'], ['update', 'Update']];
  const SETTING_OF = h => (/^Sprachen/.test(h) ? 'sprache' : /^Update/.test(h) ? 'update' : /^(Verein$|Vereinslogo|Vereinssprache|Seitenleiste)/.test(h) ? 'verein' : /^(E-Mail|Postfach)/.test(h) ? 'mail' : /^Module/.test(h) ? 'module'
    : /^(Vereinsnetz|Weitere Adressen|Verschlüsselung)/.test(h) ? 'erreichbar' : 'tablet');
  /** Karten eines Bereichs nach Bereichen ordnen – Kern-Einstellungen: als Reiter oben; Einstellungsseiten der Module (GK.sectionize, root im Reiter):
   *  alle Karten untereinander mit Abschnittsüberschriften, keine zweite Ebene. o.root: Element mit den Karten (Standard #main) · o.secs: [[key, label]] ·
   *  o.keyOf(überschrift) → key (Karten mit data-set="key" werden direkt zugeordnet) · o.store: Schlüssel für den gemerkten Bereich */
  function sectionize(o = {}) {
    const root = o.root || $('main'), SECS = o.secs || SETTING_SECS, keyOf = o.keyOf || SETTING_OF, store = o.store || 'cw_setsec';
    const cards = [...root.children].filter(el => el.classList.contains('card') || el.dataset.set);
    if (!cards.length) return;
    const by = {};
    cards.forEach(c => { const h = (c.querySelector('h3') || {}).textContent || ''; const k = c.dataset.set || keyOf(window.CWI18N ? CWI18N.orig(h) : h.trim()); (by[k] = by[k] || []).push(c); });
    const secs = SECS.filter(([k]) => by[k]);
    if (!secs.length) return;
    let cur = sget(store); if (!secs.some(([k]) => k === cur)) cur = secs[0][0];
    const wrap = document.createElement('div'); wrap.className = 'settings';
    const badge = o.badges || {};
    const dot = k => (badge[k] ? `<span class="sdot" title="${esc(badge[k] === true ? 'Hier ist etwas zu tun' : badge[k])}"></span>` : '');
    // Innerhalb eines Reiters keine zweite Ebene: alle Karten untereinander; eine Abschnittsüberschrift nur, wo ein Bereich mehrere Karten bündelt (die Suche springt direkt zur Karte)
    if (root !== $('main')) {
      secs.forEach(([k, l]) => { if (secs.length > 1 && (by[k].length > 1 || badge[k])) wrap.insertAdjacentHTML('beforeend', `<h2 class="sec">${esc(l)}${dot(k)}</h2>`); by[k].forEach(c => wrap.appendChild(c)); });
      root.prepend(wrap);
      return;
    }
    // gleiche Reiter wie in den Arbeitsbereichen (Verkauf, Beregnung …) – ein Navigationsmuster für die ganze Verwaltung
    wrap.innerHTML = '<div class="secbody"></div>';
    const body = wrap.querySelector('.secbody');
    secs.forEach(([k]) => by[k].forEach(c => { c.dataset.secof = k; body.appendChild(c); }));
    const head = root.querySelector(':scope > h2.page');
    if (head) fixLead(head).after(wrap); else root.prepend(wrap);
    // die Karten bleiben beim Wechsel erhalten (nur ausgeblendet): nichts geht verloren, darum keine Rückfrage (leave: false)
    const bar = tabBar(secs, 'data-sec', {
      role: true, label: o.label || 'Bereiche der Einstellungen', leave: false, badge: dot,
      pick: k => { sset(store, k); body.querySelectorAll('[data-secof]').forEach(c => c.classList.toggle('hidden', c.dataset.secof !== k)); },
    });
    wrap.prepend(bar);
    bar.show(cur);
  }

  /* ---------- Sicherheitswarnungen (src/security.js): offene Warnungen mit „Erledigt“, Empfänger, Testwarnung, zusätzliche Adressen ---------- */
  let swAll = false;
  async function renderSecurity() {
    const r = await api('security/alerts' + (swAll ? '?all=1' : ''));
    const box = $('swBody'), who = $('swWho'); if (!box) return;
    const open = r.list.filter(a => !a.done_at);
    const row = a => `<div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;padding:10px 0;border-top:1px solid var(--line-soft)">
        <div style="flex:1 1 240px;min-width:0"><b><span>${esc(a.label)}</span>${a.n > 1 ? ` <span translate="no">(${a.n} ×)</span>` : ''}</b> <span class="pill ${a.level === 'i' ? '' : a.level}">${a.level === 'r' ? 'Sofort gemeldet' : a.level === 'a' ? 'Tagesmail' : 'Nur hier'}</span>
          <div class="muted s"><span translate="no">${esc(deTime(a.last_at))}</span>${a.done_at ? ` · <span>${esc(T('Erledigt von {0}', [a.done_by || '–']))}</span>` : ''}</div><div class="s">${esc(a.text)}</div></div>
        ${a.done_at ? '' : `<button type="button" class="btn small" data-swdone="${a.id}">Erledigt</button>`}</div>`;
    box.innerHTML = `<p class="muted s mt0">Was Clubwerk Auffälliges bemerkt hat – Anmeldungen, Sperren, Rechte, Sicherung, Türen, Beregnung. Rote Warnungen kommen sofort per Push und E-Mail, gelbe in der Tagesmail um 7 Uhr. „Erledigt“ gilt für alle Empfänger.</p>
      ${r.list.length ? r.list.map(row).join('') : `<p class="empty">${swAll ? 'Noch keine Warnungen.' : 'Keine offenen Warnungen.'}</p>`}
      <label class="chk mt12"><input type="checkbox" id="swAll" data-nodirty ${swAll ? 'checked' : ''}> Auch erledigte zeigen</label>
      <div class="row" style="justify-content:flex-end;margin-top:12px;gap:8px">${open.length > 1 ? '<button class="btn" id="swDoneAll">Alle erledigt</button>' : ''}<button class="btn" id="swTest">Testwarnung senden</button></div>`;
    box.querySelectorAll('[data-swdone]').forEach(b => { b.onclick = () => busy(b, async () => { try { await api(`security/alerts/${b.dataset.swdone}/done`, 'POST', {}); await renderSecurity(); } catch (e) { fail(e); } }); });
    $('swAll').onchange = () => { swAll = $('swAll').checked; renderSecurity().catch(fail); };
    if ($('swDoneAll')) $('swDoneAll').onclick = () => busy($('swDoneAll'), async () => { try { await api('security/alerts/alle/done', 'POST', {}); await renderSecurity(); toast('Alle erledigt.'); } catch (e) { fail(e); } });
    $('swTest').onclick = () => busy($('swTest'), async () => { try { await api('security/test', 'POST', {}); await renderSecurity(); toast('Testwarnung gesendet.'); } catch (e) { fail(e); } });
    if (!who) return;
    const people = r.recipients.slice().sort((a, b) => String(a.name).localeCompare(String(b.name), 'de'));
    who.innerHTML = `<p class="muted s mt0">Alle Benutzer mit dem Recht „Sicherheitswarnungen“ (bei „alle Rechte“ automatisch). Push bekommt, wessen Benutzer mit einem Mitglied verknüpft ist und auf dessen Handy Benachrichtigungen an sind; die E-Mail geht an die Adresse dieses Mitglieds.</p>
      ${!r.pushOn ? '<div class="banner a">Der Anlass „Sicherheitswarnung“ ist unter Mitglieder-App › Benachrichtigungen nicht freigegeben – es kommt kein Push.</div>' : ''}
      ${!r.mailReady ? '<div class="banner a">Das Postfach ist noch nicht eingerichtet – es geht keine E-Mail raus.</div>' : ''}
      ${people.length ? people.map(p => `<div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;padding:8px 0;border-top:1px solid var(--line-soft)"><b style="flex:1 1 160px;min-width:0">${esc(p.name)}</b>
        <span class="pill ${p.push ? 'g' : ''}">${p.push ? 'Push' : p.linked ? 'kein Push am Handy' : 'kein Mitglied verknüpft'}</span><span class="pill ${p.mail ? 'g' : ''}">${p.mail ? 'E-Mail' : 'keine E-Mail'}</span></div>`).join('') : '<p class="empty">Niemand hat das Recht „Sicherheitswarnungen“.</p>'}
      ${r.mayEdit ? `<div class="row" style="align-items:flex-end;margin-top:12px"><label class="f fx1-240">Zusätzliche Adressen (mehrere mit Komma)<input id="swExtra" type="email" multiple value="${esc(r.extra || '')}" placeholder="vorstand@verein.de"></label>
        <button class="btn primary" id="swSave">Speichern</button></div>` : ''}`;
    if ($('swSave')) $('swSave').onclick = () => busy($('swSave'), async () => { try { await api('security/settings', 'PUT', { extra: $('swExtra').value }); toast('Gespeichert.'); await renderSecurity(); } catch (e) { fail(e); } });
  }

  /* ---------- Datenqualität: Prüfungen von Kern und Modulen (src/datenqualitaet.js); jeder Knopf führt zur Stelle, an der man es behebt ---------- */
  const dqGo = f => { if (f.sec) sset(f.sec[0], f.sec[1]); if (f.tab) sset('tab_' + f.tab[0], f.tab[1]); go(f.page); };
  async function renderQuality(r) {
    r = r || await api('datenqualitaet');
    const box = $('dqBody'); if (!box) return;
    const hits = r.list.filter(c => c.count > 0).sort((a, b) => (a.level === b.level ? 0 : a.level === 'r' ? -1 : 1)), okN = r.list.length - hits.length;
    box.innerHTML = `<p class="muted s mt0">Clubwerk prüft jede Nacht, ob die Daten zueinander passen. Die Knöpfe führen zur Stelle, an der du es behebst – Geld wird nie von selbst korrigiert.</p>
      ${!r.at ? '<p class="empty">Noch nicht geprüft.</p>' : `${hits.map((c, i) => `<div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;padding:10px 0;border-top:1px solid var(--line-soft)">
          <div style="flex:1 1 240px;min-width:0"><b><span translate="no">${c.count} ×</span> <span>${esc(c.title)}</span></b> <span class="pill ${c.level}">${c.level === 'r' ? 'Fehler' : 'Hinweis'}</span>${c.module ? ` <span class="muted s">${esc(c.module)}</span>` : ''}
            <div class="muted s">${esc(c.why)}${c.detail ? ` (${esc(c.detail)})` : ''}</div>${c.names.length ? `<div class="muted s">${c.names.map(n => esc(window.CWNames ? CWNames.lastFirst(n) : n)).join(' · ')}${c.count > c.names.length ? ' …' : ''}</div>` : ''}</div>
          ${c.fix ? `<button type="button" class="btn small" data-dq="${i}">${esc(c.fix.label)}</button>` : ''}</div>`).join('')}
        <p class="muted s">${hits.length ? '' : '<b>Alles in Ordnung.</b> '}<span>${okN === 1 ? '1 weitere Prüfung ohne Befund' : `${okN} weitere Prüfungen ohne Befund`}</span> · <span>${`Zuletzt geprüft: ${esc(deTime(r.at))}`}</span></p>`}
      <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" id="dqRun">Jetzt prüfen</button></div>`;
    box.querySelectorAll('[data-dq]').forEach(b => { b.onclick = () => dqGo(hits[+b.dataset.dq].fix); });
    $('dqRun').onclick = () => busy($('dqRun'), async () => { try { await renderQuality(await api('datenqualitaet', 'POST', {})); toast('Geprüft.'); } catch (e) { fail(e); } });
  }

  /* ---------- Buchführung (GoBD, src/gobd.js): Änderungsjournal mit Prüfkette, Konten und Sphären je Erlösart, DATEV- und Prüfer-Export ---------- */
  const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
  async function fileDownload(url, name) {
    const r = await fetch(url, { headers: { 'X-Clubwerk': '1' } });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || 'Fehler'); }
    const u = URL.createObjectURL(await r.blob()), el = document.createElement('a');
    el.href = u; el.download = name; document.body.appendChild(el); el.click(); el.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000);
  }
  async function renderBooks() {
    const r = await api('gobd'), c = r.cfg, jb = $('gbJournal'), kb = $('gbKonten'), eb = $('gbErl'), xb = $('gbExport');
    if (!jb) return;
    const sphOpts = v => `<option value="" ${v ? '' : 'selected'}>– ohne –</option>${Object.entries(r.spheres).map(([k, l]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}`;
    jb.innerHTML = `<p class="muted s mt0">Clubwerk hält jede neue, geänderte oder gelöschte Zeile mit Geld oder Belegen fest: wann, wer, vorher und nachher. Jeder Eintrag ist mit seinem Vorgänger verkettet – fehlt einer oder wurde etwas verändert, fällt es beim Nachrechnen auf. Das Journal bleibt mindestens 10 Jahre, auch nach dem Anonymisieren eines Mitglieds.</p>
      <div class="kpis"><div class="kpi"><div class="l">Einträge</div><div class="v" translate="no">${r.journal.count.toLocaleString('de-DE')}</div></div>
        <div class="kpi"><div class="l">Seit</div><div class="v">${r.journal.first ? esc(deDate(r.journal.first.slice(0, 10))) : '–'}</div></div>
        <div class="kpi"><div class="l">Prüfkette</div><div class="v" id="gbChain">–</div></div></div>
      <div class="row" style="justify-content:space-between;align-items:center;margin-top:12px"><span class="muted s" id="gbChainTxt">Neue Einträge werden jede Nacht nachgerechnet (Einstellungen › Datenqualität), die ganze Kette einmal pro Woche.</span><button class="btn" id="gbCheck">Ganze Prüfkette prüfen</button></div>`;
    // beim Öffnen nur ab dem zuletzt geprüften Stand (schnell), der Knopf rechnet die ganze Kette nach (src/gobd.js)
    const check = voll => busy($('gbCheck'), async () => {
      try {
        const v = await api('gobd/pruefen', 'POST', { voll }); if (!$('gbChain')) return;   // Seite inzwischen gewechselt oder neu gezeichnet
        $('gbChain').textContent = T(v.ok ? 'intakt' : 'unterbrochen'); $('gbChain').style.color = v.ok ? '' : 'var(--red)';
        $('gbChainTxt').textContent = v.ok ? (v.full ? T('{0} Einträge nachgerechnet, alles verkettet.').replace('{0}', v.count) : T('{0} neue Einträge nachgerechnet, alles verkettet. Ganze Kette zuletzt geprüft am {1}.').replace('{0}', v.count).replace('{1}', deDate(v.fullAt.slice(0, 10))))
          + (v.beyond ? ' ' + T('Hinweis: Eine ältere Sicherung wurde zurückgespielt – was danach geändert wurde, ist nicht mehr im Journal.') : '') : `${T('Eintrag')} ${v.bad.id}: ${T(v.bad.why)}`;
      } catch (e) { fail(e); }
    });
    $('gbCheck').onclick = () => check(true); check(false);
    kb.innerHTML = `<p class="muted s mt0">Für den DATEV-Export: die Nummern vom Steuerberater, das Geschäftsjahr (Wirtschaftsjahr – gilt auch für Kündigungen und Jahresauswertungen, dasselbe Feld wie bei den Mitgliedern) und je Zahlweg ein Geldkonto. Lastschriften und Überweisungen am besten auf ein Geldtransitkonto, wenn euer Steuerberater die Bankumsätze selbst einliest – dann löst der Stapel den Sammeleinzug in Erlösarten auf, ohne doppelt zu buchen.</p>
      <div class="frm">
        <label class="f w1">Beraternummer<input id="gbB" value="${esc(c.berater)}" inputmode="numeric" maxlength="7" autocomplete="off"></label>
        <label class="f w1">Mandantennummer<input id="gbM" value="${esc(c.mandant)}" inputmode="numeric" maxlength="5" autocomplete="off"></label>
        <label class="f">Geschäftsjahr beginnt am 1.<select id="gbW">${MONTHS.map((m, i) => `<option value="${i + 1}" ${i + 1 === Number(c.wj_month) ? 'selected' : ''}>${esc(T(m))}</option>`).join('')}</select></label>
        <label class="f w1">Sachkontenlänge<select id="gbL">${[4, 5, 6, 7, 8].map(n => `<option ${n === Number(c.length) ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        <label class="f w1">Kontenrahmen<input id="gbS" value="${esc(c.skr)}" placeholder="z. B. SKR 49" maxlength="20" autocomplete="off"></label>
        <p class="wall muted s" style="margin:4px 0 -4px">${esc(T('Geldkonto je Zahlweg'))}</p>
        ${Object.entries(r.vias).map(([k, l]) => `<label class="f w1">${esc(T(l))}<input data-gbg="${k}" aria-label="${esc(T('Geldkonto'))} ${esc(T(l))}" value="${esc(c.gegen[k] || '')}" inputmode="numeric" maxlength="8" autocomplete="off"></label>`).join('')}
      </div>
      <div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn primary" data-gbsave>Speichern</button></div>`;
    eb.innerHTML = `<p class="muted s mt0">Je Erlösart ein Konto und die Sphäre: ideeller Bereich, Vermögensverwaltung, Zweckbetrieb oder wirtschaftlicher Geschäftsbetrieb. Clubwerk schlägt Sphären vor – Zuordnung und Kontenrahmen (für Vereine z. B. SKR 42 oder SKR 49) stimmt ihr mit eurem Steuerberater ab.</p>
      ${r.keys.length ? [r.keys.filter(k => k.art === 'einnahme' || !k.art), r.keys.filter(k => k.art === 'ausgabe' || k.art === 'neutral')].map((list, i) => (list.length ? `${i ? `<p class="muted s" style="margin:16px 0 4px"><b>${esc(T('Ausgaben und Kasse'))}</b></p>` : ''}<div>${list.map(k => `<div class="gbrow">
          <div><b>${esc(k.label)}</b><div class="muted s">${esc(k.module)}</div></div>
          <label class="f">Konto<input data-gbk="${esc(k.key)}" value="${esc(k.konto)}" inputmode="numeric" maxlength="8" autocomplete="off"></label>
          <label class="f">Sphäre<select data-gbs="${esc(k.key)}">${sphOpts(k.sphere)}</select></label></div>`).join('')}</div>` : '')).join('') : '<p class="empty">Keine Erlösarten – es ist kein Modul mit Geld eingeschaltet.</p>'}
      <div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn primary" data-gbsave>Speichern</button></div>`;
    const save = btn => busy(btn, async () => {
      const gegen = {}, konten = {};
      kb.querySelectorAll('[data-gbg]').forEach(i => { gegen[i.dataset.gbg] = i.value.trim(); });
      eb.querySelectorAll('[data-gbk]').forEach(i => { konten[i.dataset.gbk] = { konto: i.value.trim(), sphere: eb.querySelector(`[data-gbs="${CSS.escape(i.dataset.gbk)}"]`).value }; });
      try { await api('gobd', 'PUT', { berater: $('gbB').value, mandant: $('gbM').value, wj_month: $('gbW').value, length: $('gbL').value, skr: $('gbS').value, gegen, konten }); toast('Gespeichert.'); GK.clean && GK.clean(); renderBooks().catch(fail); } catch (e) { fail(e); }
    });
    document.querySelectorAll('[data-gbsave]').forEach(b => { b.onclick = () => save(b); });
    const now = new Date(), y = now.getFullYear(), m = now.getMonth(), iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const pFrom = iso(new Date(y, m - 1, 1)), pTo = iso(new Date(y, m, 0));
    const wm = Number(c.wj_month) || 1, gy = m + 1 >= wm ? y : y - 1;   // laufendes Geschäftsjahr (Startjahr)
    xb.innerHTML = `<p class="muted s mt0">Alle Zahlungen, die durch Clubwerk laufen (Beiträge und Forderungen, Rechnungen, Verkauf bar und mit Karte, Nenngeld, mit der Buchhaltung auch Ausgaben und Kassenbewegungen) – je Erlös- bzw. Ausgabeart, Rücklastschriften und Stornos als Gegenbuchung. Bankumsätze außerhalb von Clubwerk bucht der Steuerberater wie bisher. Den ersten Export stimmt ihr mit ihm ab.</p>
      <div class="frm"><label class="f w1">Von<input type="date" id="gbF" value="${pFrom}"></label><label class="f w1">Bis<input type="date" id="gbT" value="${pTo}"></label>
        <div class="row" style="gap:8px;justify-content:flex-end"><button class="btn" id="gbPrev">Vorschau</button><button class="btn primary" id="gbDatev">Herunterladen</button></div></div>
      <div id="gbPrevBody"></div>`;
    $('gbZipBody').innerHTML = `<p class="muted s mt0">Ein ZIP im Beschreibungsstandard der Finanzverwaltung (index.xml mit CSV-Dateien): alle Tabellen mit Geld und Belegen, das Änderungsjournal und die Zahlungseingänge eines Jahres.</p>
      <div class="frm"><label class="f w1">${esc(T(wm === 1 ? 'Jahr' : 'Geschäftsjahr'))}<select id="gbY">${Array.from({ length: 11 }, (_, i) => gy - i).map(v => `<option value="${v}" ${v === gy ? 'selected' : ''}>${esc(gjLabel(v, wm))}</option>`).join('')}</select></label>
        <div class="row w3" style="justify-content:flex-end"><button class="btn primary" id="gbZip">Herunterladen</button></div></div>`;
    $('gbList').innerHTML = r.exports.length ? `<table class="tbl kompakt"><tr><th>Erstellt</th><th>Art</th><th>Zeitraum</th><th class="r">Buchungen</th><th class="r">Summe</th></tr>
        ${r.exports.map(e => { const art = esc(T(e.kind === 'datev' ? 'DATEV' : 'Prüfer')), pill = e.changed ? `<span class="pill a" title="${esc(T('Seit diesem Export wurde im Zeitraum etwas nachgetragen, storniert oder zurückgenommen – bitte den Steuerberater informieren.'))}">${esc(T('seitdem geändert'))}</span>` : '';
          // Handy/Tablet (kompakte Liste): Schild beim Datum, Anzahl nur ab Tablet – sonst bricht die kleine Zeile am Handy um
          return `<tr><td>${esc(deTime(e.at))}${pill ? `<span class="k-handy"> ${pill}</span>` : ''}<div class="muted s">${esc(e.by || '')}</div></td><td>${art}</td><td>${esc(deDate(e.from))} – ${esc(deDate(e.to))}${pill ? `<span class="k-desk"> ${pill}</span>` : ''}</td><td class="r k-weg" translate="no">${e.count}</td><td class="r" translate="no">${euro(e.cents)}</td></tr>`; }).join('')}</table>
        <p class="muted s">„seitdem geändert“: Im Zeitraum wurde nachträglich etwas erfasst, storniert oder zurückgenommen. Dann den Zeitraum neu exportieren und den Steuerberater informieren.</p>` : '<p class="empty">Noch kein Export.</p>';
    const per = () => `from=${encodeURIComponent($('gbF').value)}&to=${encodeURIComponent($('gbT').value)}`;
    $('gbPrev').onclick = () => busy($('gbPrev'), async () => {
      try {
        const p = await api('gobd/buchungen?' + per()), lim = { zweck: 45000, wgb: 50000 };
        $('gbPrevBody').innerHTML = `<div class="kpis mt14">${Object.entries(r.spheres).map(([k, l]) => `<div class="kpi"><div class="l">${esc(l)}</div><div class="v" translate="no">${euro(p.spheres[k] || 0)}</div></div>`).join('')}</div>
          ${p.spheres[''] ? `<p class="muted s">${esc(T('Ohne Sphäre'))}: <span translate="no">${euro(p.spheres[''])}</span></p>` : ''}
          ${Object.values(p.expenses || {}).some(Boolean) ? `<p class="muted s">${esc(T('Ausgaben'))}: ${Object.entries(p.expenses).filter(([, v]) => v).map(([k, v]) => `${esc(T(r.spheres[k] || 'ohne Sphäre'))} <span translate="no">${euro(v)}</span>`).join(' · ')}</p>` : ''}
          ${Object.entries(lim).filter(([k, v]) => (p.spheres[k] || 0) > v * 100).map(([k, v]) => `<div class="banner a">${esc(T('Mehr als {0} € im Bereich „{1}“ – bitte mit dem Steuerberater klären, ob Steuern anfallen (Grenze gilt für das ganze Jahr, einschließlich Umsatzsteuer).').replace('{0}', v.toLocaleString('de-DE')).replace('{1}', T(r.spheres[k])))}</div>`).join('')}
          ${p.missing.length ? `<div class="banner a">${esc(T('Für den DATEV-Export fehlt noch'))}: ${p.missing.map(x => esc(T(x))).join(' · ')}</div>` : ''}
          ${p.keys.length ? `<table class="tbl kompakt"><tr><th>Erlös- oder Ausgabeart</th><th>Sphäre</th><th class="r">Konto</th><th class="r">Buchungen</th><th class="r">Summe</th></tr>
            ${p.keys.map(k => `<tr><td>${esc(k.label)}</td><td>${esc(T(r.spheres[k.sphere] || 'ohne'))}</td><td class="r" translate="no">${esc(k.konto || '–')}</td><td class="r" translate="no">${k.count}</td><td class="r" translate="no">${euro(k.cents)}</td></tr>`).join('')}
            <tr><th colspan="3">Summe</th><th class="r" translate="no">${p.count}</th><th class="r" translate="no">${euro(p.total)}</th></tr></table>` : '<p class="empty">Keine Zahlungseingänge in diesem Zeitraum.</p>'}`;
      } catch (e) { fail(e); }
    });
    $('gbDatev').onclick = () => busy($('gbDatev'), async () => { try { await fileDownload('api/admin/gobd/datev.csv?' + per(), `EXTF_Buchungsstapel_${$('gbF').value.replace(/-/g, '')}_${$('gbT').value.replace(/-/g, '')}.csv`); toast('Export erstellt.'); renderBooks().catch(fail); } catch (e) { fail(e); } });
    $('gbZip').onclick = () => busy($('gbZip'), async () => { try { await fileDownload('api/admin/gobd/pruefer.zip?year=' + $('gbY').value, `Datenueberlassung_${gjLabel(+$('gbY').value, wm).replace('/', '-')}.zip`); toast('Export erstellt.'); renderBooks().catch(fail); } catch (e) { fail(e); } });
  }

  /* ---------- Datenschutz: Löschfristen aller Module, Hinweis der Mitglieder-App, Verzeichnis (src/datenschutz.js) ---------- */
  async function renderPrivacy() {
    const r = await api('datenschutz');
    const box = $('dsBody'); if (!box) return;
    const unit = (x, n) => (x.unit === 'monate' ? (n === 1 ? 'Monat' : 'Monate') : (n === 1 ? 'Tag' : 'Tage'));
    const field = x => `<span style="display:inline-flex;gap:8px;align-items:center"><label class="f" style="width:96px;flex:none">${x.choices ? `<select data-ds="${esc(x.key)}" aria-label="${esc(x.label)}">${x.choices.map(n => `<option value="${n}" ${n === x.value ? 'selected' : ''}>${n}</option>`).join('')}</select>`
      : `<input data-ds="${esc(x.key)}" value="${x.value}" inputmode="numeric" aria-label="${esc(x.label)}">`}</label><span class="muted" style="min-width:58px">${unit(x, 2)}</span></span>`;
    const b = r.backups, keepM = Math.max(b.monthly, Math.ceil(b.weekly / 4), 1);
    box.innerHTML = `<p class="muted s mt0">Was älter ist, löscht Clubwerk einmal am Tag von selbst. Ins Protokoll kommt nur, wie viel gelöscht wurde – nie, was. Die Fristen sind Vorschläge; im Zweifel stimmt der Verein sie mit seinem Datenschutzbeauftragten oder dem Landesverband ab. Geld (Verkauf, Beiträge, Buchhaltung) und Arbeitszeiten löscht Clubwerk nie von selbst – dafür gelten gesetzliche Aufbewahrungsfristen.</p>
      <div>${r.rows.map(x => `<div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;padding:10px 0;border-top:1px solid var(--line-soft)">
          <div style="flex:1 1 240px;min-width:0"><b>${esc(x.label)}</b><div class="muted s">${esc(x.text)}</div></div>
          ${field(x)}<span class="muted s" style="min-width:76px;text-align:right">Fällig: <b>${x.due == null ? '–' : x.due}</b></span></div>`).join('')}</div>
      <p class="muted s">${r.rows.some(x => x.self) ? T('„Fällig“: so viele Einträge fallen beim nächsten Lauf weg; Mängel und Turniere löschen stündlich selbst.') : T('„Fällig“: so viele Einträge fallen beim nächsten Lauf weg.')} ${r.lastRun ? `Letzter Lauf: ${esc(deTime(r.lastRun))}${r.lastResult ? ` – ${esc(r.lastResult)}` : ' – nichts zu löschen'}.` : ''}</p>
      <p class="muted s">Sicherungen: Gelöschtes verschwindet dort, sobald die älteren Sicherungen wegfallen – bei euren Einstellungen nach spätestens ${keepM} ${keepM === 1 ? 'Monat' : 'Monaten'}. Wird eine Sicherung zurückgespielt, löscht Clubwerk Abgelaufenes sofort wieder und anonymisiert bereits anonymisierte Mitglieder erneut.</p>
      <div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn" id="dsRun">Jetzt löschen</button><button class="btn primary" id="dsSave">Speichern</button></div>`;
    $('dsSave').onclick = () => busy($('dsSave'), async () => {
      const keep = {}; box.querySelectorAll('[data-ds]').forEach(i => { keep[i.dataset.ds] = i.value; });
      try { await api('datenschutz', 'PUT', { keep }); toast('Gespeichert.'); GK.clean && GK.clean(); renderPrivacy().catch(fail); } catch (e) { fail(e); }
    });
    $('dsRun').onclick = async () => {
      if (!await ask('Jetzt alles löschen, was älter als die Fristen ist?\n\nDas geschieht sonst beim nächsten täglichen Lauf von selbst. Gelöschtes lässt sich nicht wiederherstellen.', { ok: 'Jetzt löschen', danger: true })) return;
      try { const x = await api('datenschutz/run', 'POST', {}); toast(x.parts.length ? 'Gelöscht: ' + x.parts.join(' · ') : 'Nichts zu löschen.'); renderPrivacy().catch(fail); } catch (e) { fail(e); }
    };
    // Datenschutzhinweis der Mitglieder-App
    const nb = $('dsNotice');
    if (nb) {
      nb.innerHTML = `<p class="muted s mt0">Mitglieder sehen den Text einmal beim nächsten Öffnen der App (und nach jeder Änderung) und jederzeit unter „Mein Konto › Datenschutz“. Leer = kein Hinweis.</p>
        <label class="f">Text<textarea id="dsText" rows="12" maxlength="8000" placeholder="Wer ist verantwortlich, welche Daten, wofür, wie lange, welche Rechte …">${esc(r.notice.text)}</textarea></label>
        <div class="row" style="justify-content:space-between;align-items:center;margin-top:12px"><span class="muted s">${r.notice.at ? `Zuletzt geändert: ${esc(deTime(r.notice.at))}` : 'Noch kein Hinweis.'}</span>
          <span class="row" style="gap:8px"><button class="btn" id="dsTpl">Vorlage einsetzen</button><button class="btn primary" id="dsNSave">Speichern</button></span></div>`;
      $('dsTpl').onclick = async () => {
        if ($('dsText').value.trim() && !await ask('Den bisherigen Text durch die Vorlage ersetzen?\n\nGespeichert wird erst mit „Speichern“.', { ok: 'Ersetzen' })) return;
        $('dsText').value = r.template; $('dsText').focus();
      };
      $('dsNSave').onclick = () => busy($('dsNSave'), async () => {
        try { await api('datenschutz/hinweis', 'PUT', { text: $('dsText').value }); toast('Gespeichert.'); GK.clean && GK.clean(); renderPrivacy().catch(fail); } catch (e) { fail(e); }
      });
    }
    if ($('dsReg')) $('dsReg').onclick = async () => { try { printHtml(registryPrint(await api('datenschutz/verzeichnis'))); } catch (e) { fail(e); } };
  }
  /** Verzeichnis von Verarbeitungstätigkeiten (Art. 30 DSGVO) als Druckvorlage */
  function registryPrint(v) {
    const cell = 'border:1px solid #999;padding:6px 8px;vertical-align:top;text-align:left';
    const blank = '<span style="display:inline-block;min-width:260px;border-bottom:1px solid #111">&nbsp;</span>';
    return `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#111;padding:20px 28px;font-size:12px">
      <h1 style="font-size:20px;margin:0 0 4px">Verzeichnis von Verarbeitungstätigkeiten</h1>
      <div style="color:#444;margin-bottom:14px">nach Art. 30 DSGVO · Vorlage aus Clubwerk vom ${esc(deDate(v.created))} – bitte prüfen und ergänzen</div>
      <table style="border-collapse:collapse;width:100%;margin-bottom:16px">
        <tr><th style="${cell};width:30%">Verantwortlich</th><td style="${cell}">${esc([v.club, v.street, v.city].filter(Boolean).join(', ')) || blank}${v.email ? `<br>${esc(v.email)}` : ''}</td></tr>
        <tr><th style="${cell}">Vertreten durch (Vorstand)</th><td style="${cell}">${blank}</td></tr>
        <tr><th style="${cell}">Datenschutzbeauftragte/r (falls benannt)</th><td style="${cell}">${blank}</td></tr>
        <tr><th style="${cell}">Genutzte Dienste (z. B. Mail-Anbieter, Tunnel)</th><td style="${cell}">${blank}</td></tr>
        <tr><th style="${cell}">Technische und organisatorische Maßnahmen</th><td style="${cell}">Daten liegen auf dem Vereinsserver (kein Cloud-Dienst). Persönliche Daten, Fotos und Dokumente verschlüsselt; Sicherungen nur verschlüsselt. Zugriff nur mit persönlichem Benutzerkonto und Rechten je Aufgabe; Passwörter und PINs nur als Hash; Änderungen werden protokolliert. Feste Löschfristen.</td></tr>
      </table>
      <table style="border-collapse:collapse;width:100%">
        <tr><th style="${cell}">Verarbeitung</th><th style="${cell}">Zweck</th><th style="${cell}">Daten</th><th style="${cell}">Betroffene</th><th style="${cell}">Zugriff</th><th style="${cell}">Löschfrist</th></tr>
        ${v.rows.map(x => `<tr style="page-break-inside:avoid"><td style="${cell}"><b>${esc(x.title)}</b></td><td style="${cell}">${esc(x.purpose)}</td><td style="${cell}">${esc(x.data)}</td><td style="${cell}">${esc(x.persons)}</td><td style="${cell}">${esc(x.access)}</td><td style="${cell}">${esc(x.frist)}</td></tr>`).join('')}
      </table></div>`;
  }

  /* ---------- Bankkonten (zentral für Buchhaltung, Mitgliederverwaltung …) ---------- */
  const fmtIbanC = v => String(v || '').replace(/\s/g, '').replace(/(.{4})/g, '$1 ').trim();
  async function renderBank() {
    const r = await api('bank-accounts');
    const box = $('bankBody'); if (!box) return;
    const dn = id => (r.departments.find(d => d.id === id) || {}).name || '?';
    box.innerHTML = `<p class="muted s mt0">Gilt für alle Module: Rechnungen der Buchhaltung, Lastschriften der Mitgliederverwaltung. Ein Konto ist das Standardkonto; Konten mit Abteilung werden für deren Rechnungen verwendet.</p>
      ${r.rows.length ? `<table class="tbl kompakt"><tr><th>Bezeichnung</th><th>IBAN</th><th>Kreditinstitut</th><th>Abteilungen</th><th></th></tr>
        ${r.rows.map(a => `<tr class="${a.active ? '' : 'off'}"><td><b>${esc(a.name)}</b>${a.is_default ? ' <span class="pill g">Standard</span>' : ''}${a.active ? '' : ' <span class="pill">inaktiv</span>'}</td>
          <td class="nw">${esc(fmtIbanC(a.iban))}</td><td class="k-weg">${esc(a.bank || '')}</td><td class="k-weg">${a.departments.length ? esc(a.departments.map(dn).join(', ')) : '<span class="muted s">alle</span>'}</td>
          <td class="r">${r.manage ? `<button class="btn small" data-bk="${a.id}">Bearbeiten</button>` : ''}</td></tr>`).join('')}</table>`
        : '<p class="empty">Noch kein Bankkonto angelegt.</p>'}
      ${r.manage ? '<div class="btns"><button class="btn primary" id="bkNew">+ Bankkonto</button></div>' : ''}`;
    if ($('bkNew')) $('bkNew').onclick = () => bankDialog(null, r);
    box.querySelectorAll('[data-bk]').forEach(b => { b.onclick = () => bankDialog(r.rows.find(a => a.id === +b.dataset.bk), r); });
  }
  function bankDialog(a, r) {
    const v = k => esc((a && a[k]) || '');
    dialog(`<h2>${a ? esc(a.name) : 'Bankkonto anlegen'}</h2>
      <div class="ugrid"><label class="f">Bezeichnung<input id="bkN" value="${v('name')}" placeholder="z. B. Vereinskonto, Padel"></label><label class="f">Kontoinhaber<textarea id="bkH" data-grow rows="1" placeholder="${esc(cache.settings.clubName || '')}">${v('holder')}</textarea></label>
        <label class="f">IBAN<input id="bkI" value="${esc(fmtIbanC(a && a.iban))}" spellcheck="false" autocomplete="off"></label><label class="f">BIC<input id="bkB" value="${v('bic')}" spellcheck="false"></label>
        <label class="f">Kreditinstitut<input id="bkK" value="${v('bank')}"></label><label class="f"><span>&nbsp;</span><label class="chk" style="min-height:40px"><input type="checkbox" id="bkD" ${!a || a.is_default ? 'checked' : ''}> Standardkonto</label></label></div>
      ${r.departments.length ? `<h3 style="margin:16px 0 4px">Abteilungen (optional)</h3><p class="muted s m-0-0-8">Rechnungen dieser Abteilungen nennen dieses Konto. Ohne Auswahl gilt das Konto für den ganzen Verein.</p>
        <div class="permgrid">${r.departments.filter(d => d.active !== 0).map(d => `<label class="chk"><input type="checkbox" data-bkd="${d.id}" ${a && a.departments.includes(d.id) ? 'checked' : ''}> ${esc(d.name)}</label>`).join('')}</div>` : ''}
      ${a ? `<label class="chk mt12"><input type="checkbox" id="bkA" ${a.active ? 'checked' : ''}> Aktiv</label>` : ''}
      ${a ? '<div class="dz"><button class="btn ghost danger" id="bkDel">Löschen</button></div>' : ''}
      <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="bkOk">Speichern</button></div>`);
    $('c').onclick = closeDialog;
    $('bkOk').onclick = () => busy($('bkOk'), async () => {
      const body = { name: $('bkN').value, holder: $('bkH').value, iban: $('bkI').value, bic: $('bkB').value, bank: $('bkK').value, is_default: $('bkD').checked,
        departments: [...document.querySelectorAll('[data-bkd]:checked')].map(x => +x.dataset.bkd), ...(a ? { active: $('bkA').checked } : {}) };
      try { if (a) await api('bank-accounts/' + a.id, 'PUT', body); else await api('bank-accounts', 'POST', body); closeDialog(); toast('Gespeichert.'); renderBank().catch(fail); } catch (e) { fail(e); }
    });
    if ($('bkDel')) $('bkDel').onclick = async () => {
      if (!await ask(`Bankkonto „${a.name}“ löschen?\n\nRechnungen, die es schon nennen, bleiben unverändert.`)) return;
      try { await api('bank-accounts/' + a.id, 'DELETE'); closeDialog(); toast('Gelöscht.'); renderBank().catch(fail); } catch (e) { fail(e); }
    };
  }
  async function renderSettings() {
    const mayCfg = can('einstellungen'), mayUn = can('deinstallieren');
    const [s, ext, ml, net] = await Promise.all([api('settings'), mayCfg || mayUn ? api('extensions') : null, mayCfg ? api('mail') : null, mayCfg ? api('app/network') : null]);
    let links = ext ? ext.links.slice() : [];
    const SRC = { eingebaut: 'im Paket', mitgeliefert: 'im Paket', hochgeladen: 'hochgeladen', nachinstalliert: 'per Samba' };
    const base = location.origin + location.pathname.replace(/(tadmin\/)?admin(\.html)?$/, '');
    const mayBank = ['einstellungen', 'buchhaltung', 'mitglieder_finanzen'].some(canFull) || (me && me.role === 'oberadmin');
    $('main').innerHTML = `<h2 class="page">Einstellungen</h2><p class="lead">Alles, was für den ganzen Verein gilt: Verein, Bankkonten, Postfach, Erreichbarkeit, Datenschutz, Tablet und Module.</p>
      ${mayBank ? '<div class="card" data-set="bank"><h3>Bankkonten</h3><div id="bankBody"><p class="muted">Wird geladen …</p></div></div>' : ''}
      <div class="card" data-set="sprache"><h3>Sprachen</h3><div id="langBody"><p class="muted">Wird geladen …</p></div></div>
      ${can('einstellungen') ? `<div class="card"><h3>Verein</h3>
        <div class="frm"><label class="f">Vereinsname<textarea id="club" data-grow rows="1" required placeholder="z. B. TC Grün-Weiß Musterstadt">${esc(s.clubNameSet === false ? '' : s.clubName)}</textarea></label>
        <label class="f w1">Vereinsfarbe<span class="row" style="gap:6px;flex-wrap:nowrap;min-width:0"><input type="color" id="clubColorPick" value="${esc(s.clubColor)}" style="width:52px;flex:none;padding:2px">
          <input id="clubColor" value="${esc(s.clubColor)}" class="fx1-0" maxlength="7"></span></label>
        <label class="f w1">Zweitfarbe (freiwillig)<span class="row" style="gap:6px;flex-wrap:nowrap;min-width:0"><input type="color" id="clubColor2Pick" value="${esc(s.clubColor2 || '#c0262d')}" style="width:52px;flex:none;padding:2px">
          <input id="clubColor2" value="${esc(s.clubColor2 || '')}" class="fx1-0" maxlength="7" placeholder="keine"></span></label>
        <div class="clubprev wall" id="clubPrev"></div>
        <label class="f">Straße und Hausnummer<input id="clubStreet" maxlength="80" value="${esc(s.clubStreet)}" placeholder="z. B. Vereinsweg 1" autocomplete="off"></label>
        <label class="f">PLZ und Ort<input id="clubCity" maxlength="80" value="${esc(s.clubCity)}" placeholder="z. B. 12345 Musterstadt" autocomplete="off"></label>
        <label class="f">E-Mail des Vereins<input id="clubEmail" type="email" maxlength="120" value="${esc(s.clubEmail)}" placeholder="verein@beispiel.de" autocomplete="off"></label>
        <label class="f">Telefon<input id="clubPhone" type="tel" maxlength="40" value="${esc(s.clubPhone)}" autocomplete="off"></label>
        <label class="f">Webseite (freiwillig)<input id="clubWeb" type="text" inputmode="url" maxlength="120" value="${esc(s.clubWeb || '')}" placeholder="z. B. www.dein-verein.de" autocomplete="off"></label></div>
        <p class="muted s">Anschrift und Kontakt (mit Webseite) stehen auf Rechnungen, Mitgliedsunterlagen und Bescheinigungen – alle Module lesen sie von hier. Die Vereinsfarbe gilt für Tablet, Verwaltung, Mitglieder-App, Beregnung und Excel-Export; ist sie für Schrift zu hell, dunkelt Clubwerk sie dort automatisch ab (im dunklen Modus hellt es sie auf). Die Zweitfarbe (z. B. aus dem Logo) gibt dem Hintergrund einen zweiten, leichten Schimmer – leer lassen für keine.</p>
        <div class="btns"><button class="btn primary" id="saveClub">Speichern</button></div></div>
      <div class="card" id="tmCard"><h3>Tablet im Vereinsheim</h3>
        <div class="ugrid"><label class="chk ucard"><input type="radio" name="tmOn" value="1" ${s.tablet ? 'checked' : ''}> <span><b>Mit Tablet im Vereinsheim</b><br><span class="muted s">Verkauf, Plätze, Dienste und mehr am Tablet – geschützt mit dem Passwort für das Tablet</span></span></label>
          <label class="chk ucard"><input type="radio" name="tmOn" value="0" ${s.tablet ? '' : 'checked'}> <span><b>Ohne Tablet</b><br><span class="muted s">Nur Verwaltung und Mitglieder-App – keine Tablet-Seiten, kein Tablet-Passwort</span></span></label></div>
        <div class="row ${!s.tablet || s.tabletPw.on ? 'hidden' : ''} mt12" id="tmPwRow">
          <label class="f fx1-200">Passwort für das Tablet (mind. 8 Zeichen)<input type="password" id="tmPw1" autocomplete="new-password"></label>
          <label class="f fx1-200">Passwort wiederholen<input type="password" id="tmPw2" autocomplete="new-password"></label></div>
        <p class="muted s">Ohne Tablet führt die Tablet-Adresse direkt zur Anmeldung der Verwaltung. Später einschalten geht jederzeit – dann wird zuerst das Passwort für das Tablet festgelegt, bevor eine Tablet-Seite erreichbar ist. Ausschalten meldet alle Tablets ab.</p>
        <div class="btns"><button class="btn primary" id="tmSave">Speichern</button></div></div>
      ${s.tablet && s.tabletPw.on ? `<div class="card" id="tpCard"><h3>Passwort für das Tablet</h3>
        ${s.tabletPw.on ? `<div class="banner g">Vergeben${s.tabletPw.since ? ' seit ' + deTime(s.tabletPw.since) + ' Uhr' : ''} – jedes Gerät braucht einmal das Passwort und bleibt dann freigeschaltet.</div>`
          : '<div class="banner r">Noch kein Passwort vergeben – das Tablet ist gesperrt, bis hier eins festgelegt ist.</div>'}
        <div class="row">
          <label class="f fx1-200">${s.tabletPw.on ? 'Neues Passwort' : 'Passwort'} (mind. 8 Zeichen)<input type="password" id="tpPw1" autocomplete="new-password"></label>
          <label class="f fx1-200">Passwort wiederholen<input type="password" id="tpPw2" autocomplete="new-password"></label>
        </div>
        <p class="muted s">Pflicht zum Schutz der Mitgliederdaten: Ohne Passwort könnte jedes Gerät im WLAN die Namen und Konten am Tablet sehen. Das Tablet im Vereinsheim wird einmal mit dem Passwort freigeschaltet (bis zu 400 Tage, danach einmal neu eingeben). Ein neues Passwort oder „Alle Geräte abmelden“ sperrt alle bisher freigeschalteten Geräte – praktisch, wenn das Passwort die Runde gemacht hat. Angemeldete Admins und die Home-Assistant-Seitenleiste kommen immer auf die Buchungsseite. Die PINs der Mitglieder gelten unabhängig davon.</p>
        <div class="btns"><button class="btn primary" id="tpSave">${s.tabletPw.on ? 'Passwort ändern' : 'Passwort festlegen'}</button></div>
        ${s.tabletPw.on ? '<div class="btns mt6"><button class="btn danger" id="tpOut">Alle Geräte abmelden …</button></div>' : ''}</div>` : ''}
      ${net ? `<div class="card" id="apNet"><h3>Vereinsnetz</h3>
        <p class="muted s m-0-0-8">Welche Adressen als Vereinsnetz gelten – für Mitglieder-App (Beregnung, Türen), Verwaltung, Tablet und Beregnungs-Webapp. Leer = jede private Adresse (192.168.…, 10.…). Empfohlen: euer Netz eintragen, dann kommen Gast-WLAN oder VPN nicht mehr an Verwaltung und Tablet. Die Home-Assistant-Seitenleiste funktioniert immer.</p>
        ${net.wlanNets ? '' : '<div class="banner a" style="margin:0 0 8px;font-weight:400">Noch kein Vereinsnetz eingetragen – jedes private Netz gilt als Vereinsheim.</div>'}
        <div class="row" style="align-items:flex-end;gap:10px"><label class="f fx1-220">Netze (mit Komma)<input id="apNets" value="${esc(net.wlanNets || '')}" placeholder="z. B. 192.168.10.0/24"></label>
          ${/^\d+\.\d+\.\d+\.\d+$/.test(net.myIp || '') && !/^(127\.|172\.30\.3[23]\.)/.test(net.myIp) ? `<button class="btn" id="apNetMine" type="button">Mein Netz übernehmen (${esc(net.myIp.replace(/\.\d+$/, '.0'))}/24)</button>` : ''}
          ${(net.hostNets || []).filter(n => n !== (/^\d+\.\d+\.\d+\.\d+$/.test(net.myIp || '') ? net.myIp.replace(/\.\d+$/, '.0') + '/24' : '')).map(n => `<button class="btn" type="button" data-hnet="${esc(n)}">Netz von Home Assistant übernehmen (${esc(n)})</button>`).join('')}</div>
        <label class="chk mt12"><input type="checkbox" id="apDirect" ${net.directPublic ? 'checked' : ''}> Direkte Verbindungen aus dem Internet zur Mitglieder-App erlauben (ohne Tunnel – nicht empfohlen; wirkt sofort)</label>
        <div class="btns"><button class="btn primary" id="apNetSave" type="button">Speichern</button></div></div>` : ''}
      ${s.allowedHosts !== undefined ? `<div class="card"><h3>Weitere Adressen</h3><div class="row">
        <label class="f" style="flex:1;min-width:260px">Namen, unter denen die Verwaltung erreichbar ist (mit Komma getrennt)<input id="hostList" value="${esc(s.allowedHosts)}" placeholder="verein.duckdns.org"></label>
</div>
        <p class="muted s">Schutz gegen Angriffe über fremde Webseiten: Clubwerk antwortet nur unter IP-Adressen, Namen wie <b>homeassistant.local</b>, den Namen aus dem HTTPS-Zertifikat und den Adressen der Apps. Wer einen anderen Namen benutzt (z. B. eine eigene DuckDNS-Adresse ohne Zertifikat), trägt ihn hier ein.</p>
        <div class="btns"><button class="btn primary" id="hostSave">Speichern</button></div></div>` : ''}
      ${mayCfg ? `<div class="card"><h3>Verschlüsselung und Zugang von außen</h3>
        <div class="row" style="align-items:center;gap:8px"><span class="pill ${SCHEME === 'https' ? 'g' : 'a'}">${SCHEME === 'https' ? 'HTTPS an' : 'ohne HTTPS'}</span>
          <span class="muted s">${SCHEME === 'https' ? 'Verwaltung, Tablet und Mitglieder-App sind verschlüsselt.' : 'Im WLAN unverschlüsselt – HTTPS in Home Assistant unter Add-on → Konfiguration → „HTTPS für alle Geräte“ einschalten.'}</span></div>
        ${SCHEME === 'https' ? '' : '<div class="banner a m-10-0-0">Ohne HTTPS kann jeder im WLAN Passwörter, PINs und Geräteschlüssel der Mitglieder-App mitlesen. Bitte einschalten – die Installationsanleitung (Abschnitt 9c) zeigt, wie.</div>'}
        <p class="muted s m-10-0-0">Die öffentliche Adresse der Mitglieder-App (Cloudflare Tunnel) richtest du bei <a href="#app" id="goApSet">Mitglieder-App › Einstellungen</a> ein.</p></div>` : ''}
      <div class="card"><h3>Vereinslogo</h3><div class="row" style="align-items:center">
        <div class="logoprev" id="logoPrev">${s.logo ? `<img src="${esc(s.logo)}" alt="Vereinslogo">` : '<span class="muted s">kein Logo</span>'}</div>
        <div style="display:flex;flex-direction:column;gap:8px">
          <label class="btn" style="cursor:pointer">Logo hochladen …<input type="file" id="logoFile" accept=".svg,image/svg+xml,image/png,image/jpeg,image/webp" class="hidden"></label>
          ${s.logoCustom ? '<button class="btn ghost" id="logoDel">Logo entfernen</button>' : ''}
        </div></div>
        <div id="logoColors" class="hidden mt12"><div class="muted s" style="margin-bottom:6px">Farben im Logo – antippen, um sie als Vereinsfarbe zu übernehmen:</div><div class="row" id="swatches" style="gap:8px"></div></div>
        <p class="muted s">SVG, PNG, JPG oder WebP, max. 2 MB. Das Logo erscheint auf dem Tablet, in der Verwaltung und auf der Anmeldeseite und ist in jeder Datensicherung enthalten. Beim Hochladen wird das Grün aus dem Logo automatisch als Vereinsfarbe übernommen.</p></div>` : ''}
      ${can('einstellungen') ? '<div class="card" data-set="emails" id="mailArten"><h3>E-Mails</h3><p class="muted">Wird geladen …</p></div>' : ''}
      ${can('einstellungen') ? '<div class="card" data-set="verein"><h3>Vereinssprache</h3><div id="clubLangBody"><p class="muted">Wird geladen …</p></div></div>' : ''}
      ${ml ? `<div class="card" id="mailCard"><h3>Postfach</h3>
        <p class="muted s mt0">Ein Postfach für alle Module: Bestellungen an den Lieferanten, Monatsnachweis der Zeiterfassung und Erweiterungen. Wohin die Mails gehen, legt jedes Modul selbst fest.</p>
        ${ml.ready ? `<div class="banner g m-0-0-12">Eingerichtet – Absender ${esc(ml.from)}</div>` : '<div class="banner a m-0-0-12">Noch nicht eingerichtet – ohne Postfach können Bestellung und Monatsnachweis nicht verschickt werden.</div>'}
        <div class="mailgrid">
          <label class="f">Server (SMTP)<input id="mlH" value="${esc(ml.host)}" placeholder="z. B. mail.gmx.net" autocomplete="off"></label>
          <label class="f">Port<input id="mlP" value="${esc(ml.port)}" inputmode="numeric"></label>
          <label class="f">Absender-Adresse<input id="mlF" value="${esc(ml.from)}" placeholder="verein@beispiel.de" autocomplete="off"></label>
          <label class="f">Benutzer<input id="mlU" value="${esc(ml.user)}" autocomplete="off"></label>
          <label class="f">Passwort${ml.hasPass ? ' (gespeichert – leer = unverändert)' : ''}<input id="mlW" type="password" autocomplete="new-password"></label>
          <label class="f">Höchstens … Mails je Verbindung<input id="mlC" value="${esc(ml.perConn)}" inputmode="numeric" autocomplete="off"></label>
          <label class="f">Höchstens … Mails je Stunde<input id="mlS" value="${esc(ml.perHour)}" inputmode="numeric" placeholder="leer = unbegrenzt" autocomplete="off"></label>
        </div>
        <p class="muted s m-8-0-0">Manche Anbieter begrenzen, wie viele Mails sie je Verbindung oder je Stunde annehmen, und lehnen den Rest ab („451 … limit exceeded“). Standard: 20 je Verbindung, keine Stundengrenze. Abgelehnte Mails gehen nicht verloren: Clubwerk versucht es von selbst noch einmal (nach 1, 5, 15 und dann alle 60 Minuten, höchstens 24 Stunden). Meldet der Anbieter ein Limit, senkt Clubwerk die Zahl für diese Rundmail selbst.</p>
        ${ml.queued && ml.queued.n ? `<div class="banner a m-12-0-0">${ml.queued.n} ${ml.queued.n === 1 ? 'Mail wartet' : 'Mails warten'} auf Zustellung (nächster Versuch ${new Date(ml.queued.next).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}).</div>` : ''}
        <div class="row" style="justify-content:space-between;align-items:flex-end;margin-top:12px">
          <div class="row" style="align-items:flex-end"><label class="f" style="width:260px">Testmail an<input id="mlT" type="email" placeholder="deine@adresse.de" autocomplete="email"></label>
            <button class="btn" id="mlTest" ${ml.ready ? '' : 'disabled'} title="${ml.ready ? '' : 'Erst das Postfach speichern'}">Testmail senden</button></div>
          <button class="btn primary" id="mlSave">Postfach speichern</button></div>
        <p class="muted s">Am besten ein eigenes Vereinspostfach. Die Daten stehen beim Anbieter unter „SMTP“ bzw. „Postausgangsserver“, Port meist 587 (manchmal 465). Beispiele: GMX mail.gmx.net, WEB.DE smtp.web.de, IONOS smtp.ionos.de, Strato smtp.strato.de; bei Gmail ein App-Passwort verwenden. Das Passwort wird nie wieder angezeigt und ist in keinem Export enthalten.</p></div>` : ''}
      ${can('sicherheit') ? `<div class="card" data-set="sicherheit"><h3>Sicherheitswarnungen</h3><div id="swBody"><p class="muted">Wird geladen …</p></div></div>
        <div class="card" data-set="sicherheit"><h3>Wer bekommt Warnungen?</h3><div id="swWho"></div></div>` : ''}
      ${can('einstellungen') ? `<div class="card" data-set="datenschutz"><h3>Löschfristen</h3><div id="dsBody"><p class="muted">Wird geladen …</p></div></div>
        <div class="card" data-set="datenschutz"><h3>Datenschutzhinweis in der Mitglieder-App</h3><div id="dsNotice"></div></div>
        <div class="card" data-set="datenschutz"><h3>Verzeichnis von Verarbeitungstätigkeiten</h3><p class="muted s mt0">Eine Vorlage aus allen eingeschalteten Modulen: Zweck, Daten, betroffene Personen, wer Zugriff hat und die Löschfristen. Der Verein ergänzt Verantwortliche, Datenschutzbeauftragte und genutzte Dienste (z. B. Mail-Anbieter) und bewahrt das Verzeichnis auf.</p>
          <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" id="dsReg">Verzeichnis drucken</button></div></div>
        <div class="card" data-set="daten"><h3>Datenqualität</h3><div id="dqBody"><p class="muted">Wird geladen …</p></div></div>
        <div class="card" data-set="buchfuehrung"><h3>Änderungsjournal</h3><div id="gbJournal"><p class="muted">Wird geladen …</p></div></div>
        <div class="card" data-set="buchfuehrung"><h3>Steuerberater und Geldkonten</h3><div id="gbKonten"></div></div>
        <div class="card" data-set="buchfuehrung"><h3>Erlösarten</h3><div id="gbErl"></div></div>
        <div class="card" data-set="buchfuehrung"><h3>DATEV-Buchungsstapel</h3><div id="gbExport"></div></div>
        <div class="card" data-set="buchfuehrung"><h3>Datenüberlassung für die Betriebsprüfung</h3><div id="gbZipBody"></div></div>
        <div class="card" data-set="buchfuehrung"><h3>Bisherige Exporte</h3><div id="gbList"></div></div>` : ''}
      ${me.role === 'oberadmin' ? '<div class="card" id="updCard"><h3>Update von Clubwerk</h3><div id="updBody"><p class="muted">Wird geladen …</p></div></div>' : ''}
      ${ext ? `<div class="card"><h3>Module & Erweiterungen</h3>
        ${ext.all.length ? `<div class="mods" id="modList">
          <div class="mrow head"><span></span><span>Modul</span><span class="ver">Version</span><span class="st">Status</span><span>Aktiv</span></div>
          ${ext.all.map(x => {
            const off = x.installed === false;
            const items = [
              !off && mayUn ? `<button type="button" class="danger" data-unin="${esc(x.id)}" data-fname="${esc(x.name)}">Deinstallieren …</button>` : '',
              off && x.source === 'hochgeladen' && me.role === 'oberadmin' ? `<button type="button" class="danger" data-extdel="${esc(x.id)}" data-fname="${esc(x.name)}">Dateien entfernen</button>` : '',
            ].join('');
            const vis = [
              x.anleitung ? `<a class="btn small" href="api/admin/anleitung/${esc(x.id)}?l=${esc(docLang())}" target="_blank" rel="noopener" title="${esc(T('Öffnet die Anleitung dieses Moduls als PDF in einem neuen Tab'))}">${esc(T('Anleitung (PDF)'))}</a>` : '',
              !off && !x.error && x.demo && mayCfg ? `<button type="button" class="btn small" data-demo="${esc(x.id)}" title="${esc(T('Probiert das Modul mit erfundenen Beispieldaten in einem neuen Tab aus – getrennt von euren Daten'))}">${esc(T('Demo'))}</button>` : '',
              !off && x.active && x.configIO ? `<a class="btn small" href="api/admin/extensions/${esc(x.id)}/export" download>Einstellungen exportieren</a><button type="button" class="btn small" data-fimp="${esc(x.id)}" data-fname="${esc(x.name)}">Einstellungen importieren …</button>` : '',
              (x.unapproved || x.pending) && me.role === 'oberadmin' && x.hash ? `<button type="button" class="btn small" data-approve="${esc(x.id)}" data-fname="${esc(x.name)}" data-hash="${esc(x.hash)}">${x.pending ? 'Neue Version prüfen & freigeben …' : 'Prüfen & freigeben …'}</button>` : '',
            ].join('');
            return `<div class="mrow ${off ? 'off' : ''}"><span class="ic">${icon(({ getraenke: 'getraenke', beregnung: 'beregnung', zugang: 'zugang', flutlicht: 'flutlicht', zeiterfassung: 'zeit' })[x.id] || (MODG['g-' + x.id] && MODG['g-' + x.id].icon) || PAGE_ICON[x.id] || 'modul', 20)}</span>
              <div style="min-width:0"><span class="nm"><b>${esc(x.name)}</b> <span class="pill srcb">${esc(SRC[x.source] || x.source)}</span></span><div class="d">${esc(x.description)}</div>${x.error ? `<div class="s" style="color:var(--red);font-weight:700">${esc(x.error)}</div>` : ''}${x.pending ? '<div class="s" style="color:var(--amber);font-weight:700">Im Netzwerkordner liegt eine geänderte Version. Es läuft weiter die freigegebene – die neue erst nach Prüfen & Freigeben.</div>' : ''}${vis ? `<div class="mact">${vis}</div>` : ''}</div>
              <span class="ver">${esc(x.version)}<span class="pill srca">${esc(SRC[x.source] || x.source)}</span></span>
              <span class="st">${off ? '<span class="pill">Nicht installiert</span>' : x.error ? '<span class="pill r">Fehler</span>' : x.active ? '<span class="pill g">Aktiv</span>' : '<span class="pill">Aus</span>'}</span>
              <span class="act">${off ? (mayUn && !x.error ? `<button class="btn small primary" data-inst="${esc(x.id)}" data-fname="${esc(x.name)}" style="width:84px;padding:0">Installieren</button>` : '<span></span>')
                : `<button class="switch ${x.active ? 'on' : ''}" role="switch" aria-checked="${x.active}" aria-label="${esc(x.name)} aktiv" data-ext="${esc(x.id)}" data-on="${x.active ? 0 : 1}" ${x.error || !mayCfg ? 'disabled' : ''}></button>`}
                <button type="button" class="dots" data-menu="${esc(x.id)}" aria-label="Weitere Aktionen für ${esc(x.name)}" style="${items ? '' : 'visibility:hidden'}">${icon('punkte', 18)}</button></span>
              ${items ? `<div class="menu hidden" data-menufor="${esc(x.id)}">${items}</div>` : ''}</div>`;
          }).join('')}</div>` : '<p class="empty">Keine Module vorhanden.</p>'}
        <p class="muted s m-12-0-0">Schalter aus = ausgeblendet, Daten bleiben. Einstellungen exportieren und importieren geht ohne PINs und Schlüssel; über <b>⋯</b> lässt sich ein Modul deinstallieren (mit Pflicht-Sicherung). Mitglieder und Konten bleiben immer erhalten.</p>
        ${me.role === 'oberadmin' ? `<div class="row" style="margin-top:10px;align-items:center"><label class="btn primary" style="cursor:pointer">Erweiterung einspielen (ZIP) …<input type="file" id="extZip" accept=".zip,application/zip" class="hidden"></label>
          <button class="btn hidden" id="extRestart">Jetzt neu starten</button></div>
        <p class="muted s">Eine Erweiterung ist eine ZIP-Datei mit <code>erweiterung.json</code>. Eine neuere Version einer hochgeladenen Erweiterung ersetzt die alte. Wirksam nach einem Neustart. Alternativ per Samba in <code>share/clubwerk/erweiterungen</code> kopieren.</p>` : ''}</div>` : ''}
      ${mayCfg ? `<div class="card fold" id="nvCard"><h3><button type="button" class="foldbtn" id="nvFold" aria-expanded="false" aria-controls="nvBody"><span>Seitenleiste</span>${icon('pfeil', 16).replace('<svg', '<svg class="chev"')}</button></h3>
        <div id="nvBody" hidden><p class="muted s mt0">So ist die Leiste der Verwaltung geordnet – für alle, die sich anmelden. Du kannst die Bereiche umbenennen, ordnen und Einträge in einen anderen Bereich legen. Neue Module erscheinen von selbst am Ende ihres Bereichs. Was jemand sehen darf, bestimmen weiter seine Rechte.</p>
        <div id="nvRows" class="nvrows"><p class="muted">Lade …</p></div>
        <div class="btns"><button class="btn ghost" id="nvReset">Standard wiederherstellen</button><button class="btn primary" id="nvSave">Speichern</button></div></div></div>` : ''}
      ${mayCfg && s.tablet ? `<div class="card"><h3>Leiste am Tablet</h3>
        <p class="muted s mt0">So stehen die Module und Links in der Leiste oben am Tablet – von links nach rechts. Der Schalter „am Tablet zeigen“ wirkt sofort, Reihenfolge und <b>Start-Reiter</b> (erscheint beim Aufruf der Adresse, z. B. <code>…:3100</code>, und nach 30 Sekunden ohne Eingabe) gelten nach „Speichern“.</p>
        <div id="toRows" class="torows"><p class="muted">Lade …</p></div>
        <div class="btns"><button class="btn primary" id="toSave">Speichern</button></div></div>` : ''}
      ${mayCfg && s.tablet ? `<div class="card"><h3>Darstellung am Tablet</h3><div class="row">
        <label class="f" style="min-width:240px">Darstellung<select id="tkTheme">${[['auto', 'Wie das Gerät'], ['light', 'Hell'], ['dark', 'Dunkel'], ['hc', 'Hoher Kontrast']].map(([k, l]) => `<option value="${k}" ${s.tabletTheme === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
        <p class="muted s">Gilt für alle Tablets des Vereins. „Hoher Kontrast“ hilft an der Theke bei Sonnenlicht: kräftige Ränder, keine Schatten, stärkere Schrift. „Wie das Gerät“ folgt der Einstellung des Tablets (hell, dunkel, mehr Kontrast).</p></div>` : ''}
      ${ext && mayCfg && s.tablet ? `      <div class="card"><h3>Links in der Kopfzeile</h3>
        <p class="muted s mt0">Erscheinen am Tablet oben neben „Verwaltung“ – z. B. Platzbuchung, Vereinsverwaltung, Beregnung. Die Seite läuft eingebettet unter der Kopfzeile, die Kopfzeile bleibt sichtbar. Manche Seiten verbieten das Einbetten – dann bleibt der Bereich leer. Höchstens 8.</p>
        <div id="lnRows"></div>
        <div class="btns"><button class="btn ghost" id="lnAdd">+ Link hinzufügen</button><button class="btn primary" id="lnSave">Links speichern</button></div></div>` : ''}
      ${s.tablet ? `<div class="card"><h3>Tablet & Home Assistant</h3>
        <p>Tablet im Vereins-WLAN: Browser öffnen, <code>${SCHEME}://&lt;${SCHEME === 'https' ? 'Name aus dem Zertifikat' : 'IP-von-Home-Assistant'}&gt;:3100</code> aufrufen und „Zum Startbildschirm hinzufügen“. Beim ersten Aufruf das Passwort für das Tablet eingeben.</p>
        <p>Kennzahlen für Home Assistant (z. B. Bestand knapp) liefert <code>${esc(base)}api/ha/summary</code> – Beispiel für einen REST-Sensor steht in der Anleitung.</p></div>` : ''}`;
    if ($('clubColorPick')) {
      // Vorschau: die berechneten Farben (hell und dunkel) kommen aus theme.css?vorschau=…, ohne zu speichern
      let prevT = 0;
      const prevDraw = () => {
        clearTimeout(prevT);
        prevT = setTimeout(async () => {
          if (!$('clubPrev') || !$('clubColor')) return;   // Seite wurde inzwischen gewechselt
          const c1 = $('clubColor').value, c2 = $('clubColor2').value.trim();
          if (!/^#[0-9a-f]{6}$/i.test(c1)) return;
          try {
            const css = await (await fetch('theme.css?vorschau=' + c1.slice(1) + (/^#[0-9a-f]{6}$/i.test(c2) ? '&vorschau2=' + c2.slice(1) : ''))).text();
            const blk = k => Object.fromEntries([...(css.split(k)[1] || '').split('}')[0].matchAll(/--([\w-]+):([^;}]+)/g)].map(m => [m[1], m[2]]));
            const sample = (lbl, v) => `<div class="cp" aria-hidden="true" style="background:${v['brand-soft']};color:${v['brand-ink']}"><b>${esc(T('Vorschau'))} · ${esc(lbl)}</b><span class="cpb" style="background:${v.brand};color:${v['on-brand']}">${esc(T('Vereinsfarbe'))}</span><span class="cph" style="background:linear-gradient(135deg,${v['hero-a']},${v['hero-c']});color:${v['on-hero']}">${esc(T('Hervorgehoben'))}</span></div>`;   // nur Farbfelder mit Beschriftung – keine Knöpfe zum Anklicken (Punkt 7)
            $('clubPrev').innerHTML = sample(T('Hell'), blk(':root{')) + sample(T('Dunkel'), blk(':root[data-theme="dark"]{'));
          } catch { /* Vorschau ist nur Beiwerk */ }
        }, 250);
      };
      $('clubColorPick').oninput = () => { $('clubColor').value = $('clubColorPick').value; prevDraw(); };
      $('clubColor').oninput = () => { if (/^#[0-9a-f]{6}$/i.test($('clubColor').value)) $('clubColorPick').value = $('clubColor').value; prevDraw(); };
      const c2look = () => { $('clubColor2Pick').style.opacity = $('clubColor2').value.trim() ? '' : '.35'; };   // ohne Zweitfarbe: Farbfeld blass
      $('clubColor2Pick').oninput = () => { $('clubColor2').value = $('clubColor2Pick').value; c2look(); prevDraw(); };
      $('clubColor2').oninput = () => { if (/^#[0-9a-f]{6}$/i.test($('clubColor2').value)) $('clubColor2Pick').value = $('clubColor2').value; c2look(); prevDraw(); };
      prevDraw();
      c2look();
    }
    if ($('tkTheme')) $('tkTheme').onchange = async () => { try { await api('settings', 'PUT', { tabletTheme: $('tkTheme').value }); toast('Gespeichert – die Tablets übernehmen es beim nächsten Laden.'); } catch (e) { fail(e); } };
    if ($('mlSave')) {
      $('mlSave').onclick = async () => {
        try { await api('mail', 'PUT', { host: $('mlH').value, port: $('mlP').value, user: $('mlU').value, pass: $('mlW').value, from: $('mlF').value, perConn: $('mlC').value, perHour: $('mlS').value }); toast('Postfach gespeichert – jetzt eine Testmail senden.'); location.hash = '#einstellungen'; RENDER.einstellungen().then(() => $('mailCard') && $('mailCard').scrollIntoView()); } catch (e) { fail(e); }
      };
      $('mlTest').onclick = async () => {
        if (!$('mlT').value.trim()) return fail(new Error('Bitte bei „Testmail an“ eine Adresse eintragen.'));
        $('mlTest').disabled = true;
        try { await api('mail/test', 'POST', { to: $('mlT').value }); toast('Testmail verschickt – bitte im Postfach nachsehen.'); } catch (e) { fail(e); }
        $('mlTest').disabled = false;
      };
    }
    if (ext) {
      $('main').querySelectorAll('[data-ext]').forEach(b => b.onclick = async () => {
        try { await api('extensions/' + b.dataset.ext, 'PUT', { active: b.dataset.on === '1' }); neuLaden('einstellungen'); } catch (e) { fail(e); }
      });
      $('main').querySelectorAll('[data-fimp]').forEach(b => b.onclick = () => funcImport(b.dataset.fimp, b.dataset.fname));
      $('main').querySelectorAll('[data-demo]').forEach(b => b.onclick = () => startDemo(b));
      $('main').querySelectorAll('[data-approve]').forEach(b => b.onclick = () => {
        dialog(`<h2>Erweiterung „${esc(b.dataset.fname)}“ freigeben?</h2>
          <div class="banner a">Eine Erweiterung ist Programmcode, der mit allen Rechten in Clubwerk läuft – sie kann z. B. Türen und Ventile über Home Assistant schalten. Gib sie nur frei, wenn du weißt, woher sie stammt und wer sie in den Ordner gelegt hat.</div>
          <p class="muted">Freigegeben wird genau dieser Stand (Prüfsumme <code>${esc(b.dataset.hash.slice(0, 16))}</code>). Er wird in einen geschützten Bereich kopiert und läuft von dort – spätere Änderungen im Netzwerkordner erscheinen hier als neue Version zum Prüfen. Wirksam nach einem Neustart.</p>
          <label class="f">Dein Passwort zur Bestätigung<input type="password" id="apPw" autocomplete="current-password"></label>
          <div class="btns"><button class="btn ghost" id="c">Abbrechen</button><button class="btn primary" id="ok">Freigeben</button></div>`);
        $('c').onclick = closeDialog;
        $('ok').onclick = () => busy($('ok'), async () => {
          try { await api(`extensions/${b.dataset.approve}/approve`, 'POST', { password: $('apPw').value, hash: b.dataset.hash }); closeDialog(); toast('Freigegeben – bitte neu starten.'); if ($('extRestart')) $('extRestart').classList.remove('hidden'); }
          catch (e) { fail(e); }
        });
      });
      $('main').querySelectorAll('[data-extdel]').forEach(b => b.onclick = async () => {
        if (!await ask(`Dateien von „${b.dataset.fname}“ entfernen?\n\nDie Erweiterung verschwindet nach einem Neustart ganz aus der Liste. Zum erneuten Installieren muss die ZIP-Datei wieder eingespielt werden. Die Modul-Sicherungen bleiben erhalten.`, { ok: 'Entfernen', danger: true })) return;
        try { await api('extensions/' + b.dataset.extdel, 'DELETE'); toast('Entfernt – bitte neu starten.'); $('extRestart').classList.remove('hidden'); b.closest('tr').style.opacity = .4; b.disabled = true; } catch (e) { fail(e); }
      });
      if ($('extRestart')) $('extRestart').onclick = restartApp;
      if ($('extZip')) $('extZip').onchange = async () => {
        const f = $('extZip').files[0]; $('extZip').value = ''; if (!f) return;
        if (f.size > 25 * 1024 * 1024) return fail(new Error('Die Datei ist zu groß (max. 25 MB).'));
        const pw = await askText(`„${f.name}“ einspielen?\n\nErweiterungen laufen als Programm in Clubwerk. Bitte nur Dateien aus sicherer Quelle einspielen und mit deinem Passwort bestätigen.`, '', { password: true, ok: 'Einspielen' });
        if (pw === null || pw === '') return;
        try {
          const r = await fetch('api/admin/extensions/upload', { method: 'POST', headers: { 'X-Clubwerk': '1', 'Content-Type': 'application/zip', 'X-Mein-Passwort': encodeURIComponent(pw) }, body: f });
          const d = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(d.error || 'Hochladen fehlgeschlagen.');
          toast(`${d.name} ${d.version} ${d.update ? 'aktualisiert' : 'eingespielt'} – wirksam nach dem Neustart.`);
          $('extRestart').classList.remove('hidden'); $('extRestart').classList.add('primary');
        } catch (e) { fail(e); }
      };
      const closeMenus = () => $('main').querySelectorAll('.menu').forEach(m => m.classList.add('hidden'));
      $('main').querySelectorAll('[data-menu]').forEach(b => b.onclick = e => {
        e.stopPropagation();
        const m = $('main').querySelector(`[data-menufor="${b.dataset.menu}"]`); const was = m && !m.classList.contains('hidden');
        closeMenus(); $('main').querySelectorAll('.dots').forEach(d => d.classList.remove('on'));
        if (m && !was) { m.classList.remove('hidden'); b.classList.add('on'); }
      });
      $('main').querySelectorAll('.menu').forEach(m => m.addEventListener('click', () => setTimeout(closeMenus, 0)));
      // Klick außerhalb schließt die Menüs – ein einziger Listener für die ganze Sitzung (die Seite wird oft neu aufgebaut)
      if (!closeMenusBound) { closeMenusBound = true; document.addEventListener('click', e => { if (!e.target.closest('.menu,[data-menu]')) { document.querySelectorAll('#main .menu').forEach(m => m.classList.add('hidden')); document.querySelectorAll('.dots.on').forEach(d => d.classList.remove('on')); } }); }
      $('main').querySelectorAll('[data-unin]').forEach(b => b.onclick = () => uninstallModule(b.dataset.unin, b.dataset.fname));
      $('main').querySelectorAll('[data-inst]').forEach(b => b.onclick = () => installModule(b.dataset.inst, b.dataset.fname));
    }
    if (ext && $('lnRows')) {
      const rowsHtml = () => {
        $('lnRows').innerHTML = links.map((l, i) => `<div class="row" style="flex-wrap:nowrap;margin-top:${i ? 10 : 0}px">
          <label class="f" style="width:220px">Beschriftung<input data-ll="${i}" value="${esc(l.label)}" maxlength="30" placeholder="z. B. Platzbuchung"></label>
          <label class="f fx1-0">Adresse<input data-lu="${i}" value="${esc(l.url)}" placeholder="https://…"></label>
          <button class="btn ghost" data-lx="${i}">Entfernen</button></div>`).join('') || '<p class="empty">Noch keine Links.</p>';
        $('lnRows').querySelectorAll('[data-ll]').forEach(x => x.oninput = () => { links[+x.dataset.ll].label = x.value; });
        $('lnRows').querySelectorAll('[data-lu]').forEach(x => x.oninput = () => { links[+x.dataset.lu].url = x.value; });
        $('lnRows').querySelectorAll('[data-lx]').forEach(x => x.onclick = () => { links.splice(+x.dataset.lx, 1); rowsHtml(); });
        $('lnAdd').disabled = links.length >= 8;
      };
      rowsHtml();
      $('lnAdd').onclick = () => { if (links.length < 8) { links.push({ label: '', url: '' }); rowsHtml(); } };
      $('lnSave').onclick = async () => {
        try { const r = await api('settings/links', 'PUT', { links }); links = r.links; rowsHtml(); toast('Links gespeichert – Tablets übernehmen sie beim nächsten Laden.'); } catch (e) { fail(e); }
      };
    }
    if ($('nvRows')) seitenleisteKarte();
    if ($('nvFold')) $('nvFold').onclick = () => { const o = $('nvFold').getAttribute('aria-expanded') !== 'true'; $('nvFold').setAttribute('aria-expanded', o); $('nvBody').hidden = !o; $('nvCard').classList.toggle('open', o); };   // selten gebraucht: eingeklappt (Punkt 7)
    if ($('toRows')) {
      let items = [], start = null, sws = [];
      const swBtn = (x, on) => `<button type="button" class="switch ${on ? 'on' : ''}" role="switch" aria-checked="${on}" aria-label="${esc(x.label)} am Tablet zeigen" data-tsw="${esc(x.id)}" data-on="${on ? 0 : 1}"></button>`;
      const draw = () => {
        const swOf = id => sws.find(y => y.id === id);
        const off = sws.filter(x => !x.on && !items.some(i => i.id === x.id));
        $('toRows').innerHTML = items.length || off.length ? items.map((x, i) => `<div class="torow"><span class="ton">${i + 1}</span><span class="tnm"><b translate="no">${esc(x.label)}</b>${swOf(x.id) ? swBtn(x, true) : ''}</span><span class="muted s">${swOf(x.id) ? '' : x.url ? 'Link' : 'Modul'}</span>
          <label class="chk tostart"><input type="radio" name="toStart" data-st="${esc(x.key)}" ${x.key === start ? 'checked' : ''}> Start</label>
          <span class="toact"><button class="btn small" data-up="${i}" ${i ? '' : 'disabled'} aria-label="nach links">↑</button><button class="btn small" data-dn="${i}" ${i < items.length - 1 ? '' : 'disabled'} aria-label="nach rechts">↓</button></span></div>`).join('')
          + off.map(x => `<div class="torow off"><span class="ton"></span><span class="tnm"><b translate="no">${esc(x.label)}</b>${swBtn(x, false)}</span><span class="muted s"></span><span class="toact"></span></div>`).join('')
          : '<p class="empty">Kein Modul mit Tablet-Seite aktiv.</p>';
        $('toRows').querySelectorAll('[data-up]').forEach(b => { b.onclick = () => { const i = +b.dataset.up; [items[i - 1], items[i]] = [items[i], items[i - 1]]; draw(); }; });
        $('toRows').querySelectorAll('[data-dn]').forEach(b => { b.onclick = () => { const i = +b.dataset.dn; [items[i + 1], items[i]] = [items[i], items[i + 1]]; draw(); }; });
        $('toRows').querySelectorAll('[data-st]').forEach(r => { r.onchange = () => { start = r.dataset.st; }; });
        $('toRows').querySelectorAll('[data-tsw]').forEach(b => { b.onclick = () => busy(b, async () => {
          try { const r = await api('settings/tablet-show', 'PUT', { id: b.dataset.tsw, on: b.dataset.on === '1' }); items = r.items; start = r.start; sws = r.switches || []; draw(); toast(b.dataset.on === '1' ? 'Wird am Tablet gezeigt – die Tablets übernehmen es beim nächsten Laden.' : 'Am Tablet ausgeblendet.'); } catch (e) { fail(e); } }); });
      };
      api('settings/tablet-order').then(d => { if (!$('toRows')) return; items = d.items || []; start = d.start; sws = d.switches || []; draw(); }).catch(() => { if ($('toRows')) $('toRows').innerHTML = '<p class="muted">Nicht abrufbar.</p>'; });   // Seite inzwischen verlassen → nichts mehr schreiben
      $('toSave').onclick = async () => { try { const r = await api('settings/tablet-order', 'PUT', { order: items.map(x => x.key), start }); items = r.items; start = r.start; sws = r.switches || []; draw(); toast('Gespeichert – die Tablets übernehmen es beim nächsten Laden.'); } catch (e) { fail(e); } };
    }
    if ($('apNet')) {
      if ($('apNetMine')) $('apNetMine').onclick = () => { $('apNets').value = net.myIp.replace(/\.\d+$/, '.0') + '/24'; };
      $('main').querySelectorAll('[data-hnet]').forEach(b => { b.onclick = () => { const v = $('apNets').value.trim(); if (!v.split(/[\s,;]+/).includes(b.dataset.hnet)) $('apNets').value = v ? v + ', ' + b.dataset.hnet : b.dataset.hnet; }; });
      $('apNetSave').onclick = () => busy($('apNetSave'), async () => { try { await api('settings/app', 'PUT', { wlanNets: $('apNets').value }); clubNetsMissing = !$('apNets').value.trim(); toast($('apNets').value.trim() ? 'Gespeichert – nur diese Netze gelten als Vereinsnetz.' : 'Gespeichert – jede private Adresse gilt als Vereinsnetz.'); } catch (e) { fail(e); } });
      $('apDirect').onchange = async () => { const on = $('apDirect').checked;
        if (on && !await ask('Direkte Verbindungen aus dem Internet erlauben?\n\nDann kommt die Mitglieder-App auch über eine Portfreigabe am Router an – ohne den Schutz des Cloudflare Tunnels und meist ohne HTTPS. Nur einschalten, wenn ihr einen eigenen Reverse Proxy mit HTTPS davor betreibt.', { danger: true, ok: 'Erlauben' })) { $('apDirect').checked = false; return; }
        try { await api('settings/app', 'PUT', { directPublic: on }); toast(on ? 'Direkte Verbindungen erlaubt.' : 'Direkte Verbindungen aus dem Internet werden abgewiesen.'); } catch (e) { $('apDirect').checked = !on; fail(e); } };
    }
    if ($('goApSet')) $('goApSet').onclick = e => { e.preventDefault(); sset('cw_appsec', 'einstellungen'); go('app'); };
    if ($('hostSave')) $('hostSave').onclick = async () => { try { const r = await api('settings/hosts', 'PUT', { hosts: $('hostList').value }); $('hostList').value = r.hosts; toast('Gespeichert.'); } catch (e) { fail(e); } };
    if ($('tmSave')) {
      const tmPick = () => (document.querySelector('[name="tmOn"]:checked') || {}).value === '1';
      // Passwortfelder, solange für das Tablet noch keins vergeben ist und „Mit Tablet“ gewählt ist
      document.querySelectorAll('[name="tmOn"]').forEach(r => { r.onchange = () => $('tmPwRow').classList.toggle('hidden', !tmPick() || s.tabletPw.on); });
      $('tmSave').onclick = () => busy($('tmSave'), async () => {
        const on = tmPick();
        if (on === s.tablet && (!on || s.tabletPw.on) && s.tabletChosen) { toast('Gespeichert.'); return; }
        if (!on && !await ask('Tablet ausschalten?\n\nAlle Tablet-Seiten verschwinden, die Tablet-Adresse führt zur Anmeldung der Verwaltung, und alle freigeschalteten Tablets werden abgemeldet. Daten bleiben erhalten.', { ok: 'Ausschalten', danger: true })) return;
        if (on && !s.tabletPw.on && $('tmPw1').value !== $('tmPw2').value) return fail(new Error('Die beiden Passwörter stimmen nicht überein.'));
        try {
          await api('settings/tablet', 'PUT', { on, password: on && !s.tabletPw.on ? $('tmPw1').value : undefined });
          tabletOnUI = on; tabletPwMissing = false; clean();
          toast(on ? 'Tablet eingeschaltet – am Tablet einmal das Passwort eingeben.' : 'Tablet ausgeschaltet.');
          RENDER.einstellungen();
        } catch (e) { fail(e); }
      });
    }
    if ($('tpSave')) $('tpSave').onclick = async () => {
      if ($('tpPw1').value !== $('tpPw2').value) return fail(new Error('Die beiden Passwörter stimmen nicht überein.'));
      try {
        await api('settings/tablet-password', 'PUT', { password: $('tpPw1').value });
        toast(s.tabletPw.on ? 'Passwort geändert – alle anderen Geräte müssen es neu eingeben.' : 'Passwort festgelegt. Am Tablet einmal eingeben – dieses Gerät ist schon freigeschaltet.'); tabletPwMissing = false;
        RENDER.einstellungen();
      } catch (e) { fail(e); }
    };
    if ($('tpOut')) $('tpOut').onclick = async () => {
      if (!await ask('Alle freigeschalteten Geräte abmelden?\n\nDanach muss auch das Tablet im Vereinsheim das Passwort neu eingeben.', { ok: 'Abmelden' })) return;
      try { await api('settings/tablet-password/logout-all', 'POST', {}); toast('Alle Geräte abgemeldet.'); } catch (e) { fail(e); }
    };
    if ($('saveClub')) $('saveClub').onclick = async () => {
      try {
        await api('settings', 'PUT', { clubName: $('club').value, clubColor: $('clubColor').value, clubColor2: $('clubColor2').value.trim(), clubStreet: $('clubStreet').value, clubCity: $('clubCity').value, clubEmail: $('clubEmail').value, clubPhone: $('clubPhone').value, clubWeb: $('clubWeb').value });
        toast('Gespeichert.'); refreshIcon();
        document.querySelector('link[href^="theme.css"]').href = 'theme.css?' + Date.now();
      } catch (e) { fail(e); }
    };
    const applyColor = async (hex, quiet) => {
      try {
        await api('settings', 'PUT', { clubColor: hex });
        refreshIcon();
        $('clubColor').value = $('clubColorPick').value = hex;
        document.querySelector('link[href^="theme.css"]').href = 'theme.css?' + Date.now();
        document.querySelectorAll('#swatches .swatch').forEach(b => b.classList.toggle('on', b.dataset.c === hex));
        if (!quiet) toast('Vereinsfarbe ' + hex + ' übernommen.');
      } catch (e) { fail(e); }
    };
    const showSwatches = (colors, chosen) => {
      if (!colors.length) return;
      $('swatches').innerHTML = colors.map(c => `<button class="swatch${c === chosen ? ' on' : ''}" data-c="${c}" title="${c}" style="background:${c}"></button>`).join('');
      $('swatches').querySelectorAll('.swatch').forEach(b => b.onclick = () => applyColor(b.dataset.c));
      $('logoColors').classList.remove('hidden');
    };
    if ($('logoFile')) {
      if (s.logo) logoColors(s.logo).then(c => showSwatches(c.colors, s.clubColor)).catch(() => {});
      $('logoFile').onchange = async () => {
        const f = $('logoFile').files[0]; if (!f) return;
        if (f.size > 2 * 1024 * 1024) return fail(new Error('Das Logo ist zu groß (max. 2 MB).'));
        try {
          const r = await fetch('api/admin/logo', { method: 'POST', headers: { 'X-Clubwerk': '1', 'Content-Type': 'application/octet-stream' }, body: f });
          const d = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(d.error || 'Hochladen fehlgeschlagen.');
          brand.logo = d.logo;
          const c = await logoColors(d.logo).catch(() => ({ colors: [], green: null }));
          if (c.green) await applyColor(c.green, true);
          await makeAppIcon().catch(() => {});
          toast(c.green ? `Logo gespeichert – Vereinsfarbe ${c.green} aus dem Logo übernommen.` : 'Logo gespeichert.');
          showShell();   // Navigation mit neuem Logo
        } catch (e) { fail(e); }
      };
    }
    if ($('logoDel')) $('logoDel').onclick = async () => {
      try { const d = await api('logo', 'DELETE'); brand.logo = d.logo; toast('Logo entfernt.'); showShell(); } catch (e) { fail(e); }
    };
  };

  start().catch(fail);
})();

'use strict';
/* Mitglieder-App: ein QR-Code, eine PIN, alle freigeschalteten Bereiche (Zugang, Beregnung …).
   Bereiche melden sich mit VA.registerSection({ id, render(el, ctx) }) aus /m/<id>/member.js an. */
(() => {
  const APP_VER = '2026.12.22';   // muss zur Version in config.yaml passen (pack.sh prüft das) – eine veraltete Home-Bildschirm-App lädt sich damit einmal neu
  const $ = id => document.getElementById(id);
  /* Inlay-Modus: die öffentliche App bettet im Vereinsheim die lokale Adresse ein und zeigt dort nur einen Bereich
     (?embed=<bereich>) – ohne Kopf, Reiter und Fußzeile; Größe und Zustand gehen per postMessage an die einbettende Seite */
  const EMBED = (() => { const m = location.search.match(/[?&]embed=([a-z0-9_-]{1,40})/); return m ? m[1] : ''; })();
  const embedPost = (type, extra = {}) => { if (EMBED && window.parent !== window) { try { window.parent.postMessage({ clubwerk: 'embed', type, ...extra }, '*'); } catch (e) { /* egal */ } } };
  if (EMBED) {
    document.documentElement.classList.add('vh-embed');
    let lastH = 0;
    const sendSize = () => {   // Inhalt plus ggf. ein offenes Blatt (PIN, Hinweis) – das liegt fest über der Seite und zählt sonst nicht mit
      const sheet = Math.max(0, ...[...document.querySelectorAll('.vh-sheet.show .vh-box')].map(b => b.offsetHeight + 80));
      const main = document.querySelector('.vh-main');
      const content = main ? main.offsetTop + main.scrollHeight : document.documentElement.scrollHeight;
      const h = Math.ceil(Math.max(content, sheet, 240));
      if (h !== lastH) { lastH = h; embedPost('size', { height: h }); }
    };
    try { new ResizeObserver(sendSize).observe(document.body); } catch (e) { /* unten die Änderungsbeobachtung */ }
    try { new MutationObserver(sendSize).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style'] }); } catch (e) { /* egal */ }   // offenes Blatt (liegt fest über der Seite) ändert die Körpergröße nicht – statt Zeitgeber alle 700 ms
    window.addEventListener('load', sendSize);
  }
  const esc = CW.esc;
  const store = { get(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* privat */ } } };
  // Die PIN bleibt nur im Speicher dieser Seite (bis sie neu geladen wird) – nicht im sessionStorage, der auf dem Home-Bildschirm
  // faktisch dauerhaft wäre und bei Gerätezugriff auslesbar ist
  let pinMem = '';
  const sess = { get() { return pinMem; }, set(v) { pinMem = String(v || ''); }, del() { pinMem = ''; } };
  const dev = () => store.get('va_geraet');
  const asApp = () => { try { return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; } catch (e) { return false; } };
  const hdrs = (x = {}) => { const h = { ...x }; if (dev()) { h['X-Geraet'] = dev(); if (asApp()) h['X-App-Modus'] = 'app'; } return h; };

  function toast(msg, err = false, ms = 3500) { const t = $('toast'); t.textContent = msg; t.className = 'vh-toast show' + (err ? ' err' : ''); clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('show'), ms); }
  function lock(text) { if (text) $('lockText').textContent = text; $('lockSheet').classList.add('show'); }

  /* Im Vereinsheim direkt über das WLAN (lokale HTTPS-Adresse, Einstellung „Adresse im Vereins-WLAN“) statt über den Tunnel:
     schneller, und Bereiche „nur im Vereins-WLAN“ (Beregnung, Türen) funktionieren – unabhängig von Privat-Relay o. Ä. */
  let BASE = '';
  const api = u => BASE + u;
  let lanProbe = null;   // Ergebnis der Prüfung der lokalen Adresse (für den Hinweis „Nur im Vereins-WLAN“)
  async function probeLan(lanUrl) {
    if (!lanUrl || location.origin === lanUrl) return false;
    // zwei Versuche: der erste HTTPS-Aufbau zu einer neuen Adresse dauert auf manchen Handys länger
    for (let i = 0; i < 2; i++) {
      try {
        const r = await fetch(lanUrl + '/api/ping', { signal: AbortSignal.timeout(4000), cache: 'no-store' });
        const d = await r.json();
        if (d && d.app === 'clubwerk' && d.wlan) { lanProbe = { ok: true }; return true; }
        lanProbe = { ok: false, why: d && d.app === 'clubwerk' ? 'antwortet, gilt dort aber nicht als Vereins-WLAN' : 'antwortet, ist aber kein Clubwerk' };
        return false;
      } catch (e) { lanProbe = { ok: false, why: e && e.name === 'TimeoutError' ? 'keine Antwort (Zeitüberschreitung)' : 'nicht erreichbar' + (e && e.message ? ' (' + e.message + ')' : '') }; }
    }
    return false;
  }
  async function call(url, method = 'GET', body) {
    const opts = { method, headers: hdrs(body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined };
    let r;
    const early = method === 'GET' && !BASE && window.__vaEarly && window.__vaEarly[url];   // Vorabfrage aus early.js (einmalig, höchstens 30 s alt)
    if (early) { const t = window.__vaEarly.t; delete window.__vaEarly[url]; if (Date.now() - t < 30000) { try { r = await early; } catch (e) { r = null; } } }
    try { if (!r) r = await fetch(api('api/' + url), opts); } catch (e) {
      // Verbindung abgerissen („Load failed“): Abfragen im Vereins-WLAN einmal über die öffentliche Adresse wiederholen;
      // Änderungen (Buchen …) nicht blind wiederholen – das Mitglied sieht nach und tippt ggf. noch einmal
      if (BASE && method === 'GET') { const keep = BASE; BASE = ''; try { r = await fetch(api('api/' + url), opts); } catch (e2) { r = null; } if (!r) BASE = keep; }
      if (!r) throw Object.assign(new Error(method === 'GET' ? 'Keine Verbindung zum Verein – bitte gleich noch einmal versuchen.' : 'Keine Antwort vom Verein – bitte kurz prüfen, ob es angekommen ist, und sonst noch einmal versuchen.'), { network: true });
    }
    const d = await r.json().catch(() => ({}));
    if (r.status === 403 && d.device) { lock(d.error); throw Object.assign(new Error(d.error), { device: true }); }
    if (r.status === 429) { sess.del(); throw Object.assign(new Error(d.error || 'Zu viele Versuche – bitte warten.'), { status: 429, data: d }); }
    if (r.status === 401 && d.pin) { sess.del(); throw Object.assign(new Error(d.error || 'Falsche PIN'), { pin: true }); }
    if (!r.ok) throw Object.assign(new Error(d.error || `Fehler ${r.status}`), { status: r.status, data: d });
    return d;
  }

  /** Datei mit Geräteschlüssel holen (Anhänge): als Blob, angezeigt im Bereich selbst – nie in einem neuen Fenster */
  async function callBlob(url) {
    let r; try { r = await fetch(api('api/' + url), { headers: hdrs() }); } catch (e) { throw new Error('Keine Verbindung zum Verein – bitte gleich noch einmal versuchen.'); }
    if (!r.ok) throw new Error(r.status === 423 ? 'Die Datei ist gerade verschlossen – bitte später noch einmal.' : 'Die Datei konnte nicht geladen werden.');
    return r.blob();
  }

  /* ---------- PIN: einmal je Sitzung, bei Fehler neu ---------- */
  let pinCb = null;
  function askPin(title) {
    return new Promise((resolve, reject) => {
      $('pinTitle').textContent = title || 'PIN eingeben';
      $('pinErr').textContent = ''; $('pinIn').value = '';
      // immer zuoberst: Bereiche hängen eigene Blätter (z. B. „Meine Daten“) später an den Body – gleiche z-Ebene, deshalb ans Ende rücken
      document.body.appendChild($('pinSheet'));
      $('pinSheet').classList.add('show');
      pinCb = { resolve, reject };
      setTimeout(() => $('pinIn')?.focus(), 80);
    });
  }
  $('pinOk').onclick = () => { const v = $('pinIn').value.trim(); if (!v) { $('pinErr').textContent = 'Bitte PIN eingeben'; return; } $('pinSheet').classList.remove('show'); const c = pinCb; pinCb = null; if (c) c.resolve(v); };
  $('pinNo').onclick = () => { $('pinSheet').classList.remove('show'); const c = pinCb; pinCb = null; if (c) c.reject(Object.assign(new Error('abgebrochen'), { cancel: true })); };
  $('pinIn').addEventListener('keydown', e => { if (e.key === 'Enter') $('pinOk').click(); });
  /** Aktion mit PIN ausführen: fn(pin) → Promise. Fragt die PIN nur, wenn noch keine in dieser Sitzung bestätigt wurde. */
  async function withPin(title, fn) {
    let pin = sess.get();
    for (let i = 0; i < 4; i++) {
      if (!pin) { try { pin = await askPin(title); } catch (e) { return null; } }
      try { const r = await fn(pin); sess.set(pin); return r; }
      catch (e) {
        if (e.pin) { pin = ''; toast(e.message, true); continue; }
        throw e;
      }
    }
    return null;
  }

  /* ---------- Bereiche ---------- */
  const SECTIONS = {};
  const FM = 'fuermich', FM_T = 'Für mich';   // Startseite „Für mich“: kein Modul, immer vorn in der Leiste
  /* Bausteine der Bereiche (member.js): Betrag, Datum, Blatt mit fester Kennung (open() legt es beim ersten Mal an, close() blendet es aus) */
  const deD = d => (d ? d.slice(0, 10).split('-').reverse().join('.') : '');
  const sheetEl = (id, cls = 'vh-sheet') => document.getElementById(id) || document.body.appendChild(Object.assign(document.createElement('div'), { id, className: cls }));
  const sheetOf = (id, cls = 'vh-sheet vh-form') => ({ open: () => sheetEl(id, cls), close: () => { const sh = document.getElementById(id); if (sh) sh.classList.remove('show'); } });
  window.VA = { registerSection(s) { SECTIONS[s.id] = s; }, esc, euro: CW.euro, deD, sheet: sheetOf };
  const fullTitle = s => s.heading || s.title;   // voller Name (Kopf, Menüs); kurz nur in der Leiste
  const menuBtn = s => `<button type="button" data-s="${esc(s.id)}" data-kopf="${esc(fullTitle(s))}"${s.wlanOnly ? ` class="wlan" title="${esc(WLAN_T)}"` : ''}>${esc(fullTitle(s))}</button>`;   // data-kopf: Prüfstand-Regel menue-ueberschrift
  let me = null, current = null, cleanup = null;
  const loadScript = src => new Promise(res => { const s = document.createElement('script'); s.async = false; s.src = src; s.onload = res; s.onerror = res; document.body.appendChild(s); });
  /** Bereich laden, erst wenn er gebraucht wird: alle Skripte des Moduls (erweiterung.json „skripte“, dann member.js) laden gleichzeitig
      und laufen in dieser Reihenfolge (async=false) – bei langsamem Netz kostet das eine Laufzeit statt eine je Datei und je Bereich. */
  let viewerP = null;
  const viewerReady = () => window.VA.view ? Promise.resolve() : (viewerP = viewerP || loadScript('viewer.js?v=' + encodeURIComponent(me.version || APP_VER)));
  const loading = {}, loaded = new Set();
  const loadSection = s => loading[s.id] || (loading[s.id] = Promise.all([...(s.scripts || []), 'member.js'].map(f => loadScript(`m/${s.id}/${f}?v=${encodeURIComponent(me.version || APP_VER)}`))).then(() => { loaded.add(s.id); }));

  const WLAN_T = 'Nur im Vereins-WLAN';
  /* Lokale Adresse als Inlay: ein Rahmen mit nur diesem Bereich (?embed=…), Kopplung per Übergabecode im Fragment.
     Meldet sich der Rahmen nicht binnen 8 s, bleibt der Hinweis stehen und es gibt den Ausweg „in Safari öffnen“. */
  let embedFrame = null, embedOrigin = '', embedWorked = false;   // hat das Inlay einmal geantwortet, öffnet es sich beim nächsten Antippen von selbst
  function embedLocal(el, id, r) {
    const url = r.url + '/?embed=' + encodeURIComponent(id) + '#h=' + r.code;
    embedOrigin = new URL(r.url).origin;
    el.innerHTML = `<div class="vh-embedwrap"><iframe class="vh-embedframe" title="${esc(me.club)}" allow="" referrerpolicy="origin"></iframe>
      <div class="vh-embedwait" id="embWait"><span>Verbinde mit der lokalen Adresse …</span></div></div>`;
    const f = el.querySelector('iframe'); embedFrame = f; f.src = url;
    const wait = $('embWait');
    const timer = setTimeout(() => { if (wait && !wait.classList.contains('ok')) wait.innerHTML = `<span>Die lokale Adresse antwortet nicht – bist du im Vereins-WLAN? Dort kurz warten oder den Bereich noch einmal antippen.</span><button type="button" class="vh-btn sec" id="embBack">Zurück</button>`;
      embedWorked = false; const b = $('embBack'); if (b) b.onclick = () => show(id); }, 8000);
    f.dataset.timer = String(timer);
    cleanup = () => { clearTimeout(timer); embedFrame = null; };
  }
  window.addEventListener('message', ev => {
    if (!embedFrame || ev.origin !== embedOrigin || !ev.data || ev.data.clubwerk !== 'embed') return;
    if (ev.data.type === 'size' && Number(ev.data.height) > 0) { embedWorked = true; embedFrame.style.height = Math.min(4000, Math.max(300, Number(ev.data.height))) + 'px'; const w = $('embWait'); if (w) { w.classList.add('ok'); w.remove(); } clearTimeout(Number(embedFrame.dataset.timer)); }
  });
  function show(id, focus = '') {
    if (cleanup) { try { cleanup(); } catch (e) { /* egal */ } cleanup = null; }
    current = id;
    markTab();
    $('who').textContent = id === FM ? FM_T : (((x => x && fullTitle(x))(me.sections.find(x => x.id === id))) || '');   // Kopf: der offene Bereich
    const el = $('sec');
    if (id === FM) { forMe(el); return; }
    const s = me.sections.find(x => x.id === id);
    if (!s) { el.innerHTML = ''; return; }
    if (!s.ok && s.wlanOnly && embedWorked && me.lanUrl && !me.wlan) { el.innerHTML = ''; call('handover', 'POST', {}).then(r => { if (current === id) embedLocal(el, id, r); }).catch(() => { embedWorked = false; show(id); }); return; }
    if (!s.ok && s.wlanOnly) { el.innerHTML = `<div class="vh-wlan"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 8.8a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19.5" r="1"/></svg><b>${esc(WLAN_T)}</b><span>${esc(fullTitle(s))} funktioniert nur, wenn dein Handy im WLAN des Vereinsheims ist. Dort einfach die App öffnen – alles andere geht auch unterwegs.</span>${me.lanUrl && !me.wlan ? `<button class="vh-btn" id="lanGo">Im Vereinsheim lokal öffnen</button><small class="vh-wlan-diag">Bist du gerade im Vereinsheim? Dann öffnet dieser Knopf die App über die lokale Adresse – mit deiner PIN. ${lanProbe ? (lanProbe.ok ? 'Das Vereins-WLAN ist gerade erreichbar.' : 'Das Vereins-WLAN ist gerade nicht erreichbar.') : 'Vereins-WLAN wird gesucht …'}</small>` : ''}</div>`;
      wlanRetry(id);
      const g = $('lanGo'); if (g) g.onclick = async () => { g.disabled = true; try { const r = await call('handover', 'POST', {}); embedLocal(el, id, r); } catch (e) { toast(e.message, true); g.disabled = false; } };
      return; }
    if (!s.ok) { el.innerHTML = `<div class="vh-empty">${esc(s.reason)}</div>`; return; }
    const sec = SECTIONS[id];
    if (!sec) {   // Bereich noch nicht geladen (wird erst beim Öffnen geholt): laden, dann – falls er noch offen ist – neu zeigen
      if (loaded.has(id)) { el.innerHTML = '<div class="vh-empty">Dieser Bereich konnte nicht geladen werden.</div>'; return; }
      el.innerHTML = '<div class="vh-empty">…</div>';
      loadSection(s).then(() => { if (current === id) show(id, focus); });
      return;
    }
    el.innerHTML = '';
    const ctx = {
      api: (p, method, body) => call(`m/${id}/${p}`, method, body), blob: p => callBlob(`m/${id}/${p}`), withPin, toast, esc, member: me.member, focus,
      /* Harmloser Schalter: apply() zeigt den neuen Stand sofort, request() läuft; bei Fehler undo() + Meldung. Nie für Geld, Buchung, Geräte, Anmeldung, PIN, Freischaltung (Regel „optimistisch-verboten“) */
      optimistic: async (apply, undo, request) => { apply(); try { return await request(); } catch (e) { undo(); toast(e.message, true); } },
      // focus: Eintrag, zu dem „Für mich“ springt (z. B. ein Spieltag)
      onLeave: fn => { cleanup = fn; },
      // Datei groß ansehen/sichern: viewer.js lädt erst beim ersten Mal
      view: (b, n, k) => viewerReady().then(() => window.VA.view(b, n, k)), save: (b, n) => viewerReady().then(() => window.VA.save(b, n)), closeView: () => window.VA.closeView && window.VA.closeView(),
    };
    try { sec.render(el, ctx); } catch (e) { el.innerHTML = `<div class="vh-empty">Fehler: ${esc(e.message)}</div>`; }
  }

  /* ---------- „Für mich“: Neuigkeiten, Termine, Aufgaben, Mein Konto – eine Abfrage für alle Bereiche ---------- */
  const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const CHEV = '<svg class="vh-fm-go" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
  /* ---------- „Für mich“: Karte „Benachrichtigungen einschalten“ (nur wenn der Verein Hinweise freigegeben hat und dieses Handy noch keine bekommt) ---------- */
  const PUSH_LATER_DAYS = 14;
  const pushLater = () => { try { return Date.now() < Number(localStorage.getItem('cw-push-spaeter')); } catch (e) { return false; } };
  const pushLaterSet = () => { try { localStorage.setItem('cw-push-spaeter', String(Date.now() + PUSH_LATER_DAYS * 864e5)); } catch (e) { /* privat: dann erscheint die Karte eben wieder */ } };
  /* Installieren (Android, Rechner): Knopf bei „beforeinstallprompt“, sonst Schritte des Browsers; „Später“ 14 Tage */
  /** Installieren (nicht iPhone/iPad): '' | wait (Ereignis braucht noch Zeit, Anleitung erst nach 2,5 s) | install | android-howto | android-have | android-embedded | desktop-howto | desktop-safari | desktop-have */
  function installPlan(e, s) {
    if (e.ios || e.standalone || s.later || s.installDone) return '';
    if (e.android && e.embedded) return 'android-embedded';
    if (s.event) return 'install';
    if (e.desktop && !s.secure) return '';
    if (s.marked) return e.android ? 'android-have' : 'desktop-have';
    const k = e.android ? 'android-howto' : e.browser === 'chrome' || e.browser === 'edge' ? 'desktop-howto' : e.browser === 'safari' && e.safariVer >= 17 ? 'desktop-safari' : '';   // Safari am Mac: „Zum Dock hinzufügen“ ab Safari 17
    return k && !s.done ? (s.waited() ? k : 'wait') : '';
  }
  window.cwInstallPlan = (e, s) => { const k = installPlan(e, s); return k === 'wait' ? '' : k; };
  const instWaited = () => { if (performance.now() >= 2500) return true; if (!instWaited.t) instWaited.t = setTimeout(() => { if (pushReload) pushReload(); }, 2600 - performance.now()); return false; };
  let installAfter = null;   // Blatt „Mehr › App installieren“, wartet auf install.js
  let installUi = null, installState = '';   // '' | laedt | fehler
  function loadInstallUi() {   // install.js (Karten für Android und Rechner) erst laden, wenn sie gebraucht werden – in der installierten App nie
    installState = 'laedt';
    const sc = document.createElement('script'); sc.src = 'install.js?v=' + APP_VER;
    sc.onload = () => { installUi = window.cwInstallUi; installUi.init({ ls: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* egal */ } }, ev: () => installEv, takeEv: () => { const v = installEv; installEv = null; return v; }, isDone: () => installDone, setDone: () => { installDone = true; }, flag, standalone, toast, copyAddress, reload: () => { if (pushReload) pushReload(); } }); if (installAfter) { const f = installAfter; installAfter = null; f(); } if (pushReload) pushReload(); };
    sc.onerror = () => { installState = 'fehler'; if (installAfter) { installAfter = null; toast('Das hat nicht geklappt.', true); } if (pushReload) pushReload(); };   // ohne die Datei: nur die Benachrichtigungs-Karten
    document.head.appendChild(sc);
  }
  let installEv = null, installDone = false;   // installDone: im Dialog angenommen – bis die App neu startet keine Anleitung mehr
  /* Browser: samsung | firefox | edge | chrome | safari | other (Opera, Vivaldi, Xiaomi, Huawei, UC … bekommen die allgemeine Anleitung statt einer falschen Spezialanleitung) */
  const browserOf = ua => /SamsungBrowser/.test(ua) ? 'samsung' : /Firefox\/|FxiOS/.test(ua) ? 'firefox' : /EdgA|Edg\/|EdgiOS/.test(ua) ? 'edge'
    : /OPR\/|OPT\/|Opera|OPiOS|Vivaldi|MiuiBrowser|HuaweiBrowser|UCBrowser|DuckDuckGo|YaBrowser|HeyTapBrowser|VivoBrowser|SogouMobile|Puffin/.test(ua) ? 'other'
    : /Chrome\/|CriOS|Chromium/.test(ua) ? 'chrome' : /Safari\//.test(ua) ? 'safari' : 'other';
  /* „Schon installiert?“ Merker cw-installiert (App-Start, appinstalled, getInstalledRelatedApps); das Ereignis löscht ihn. „Habe ich schon installiert“: cw-install-erledigt (dauerhaft). */
  const flag = (k, v) => { try { if (v === undefined) return localStorage.getItem(k) === '1'; if (v) localStorage.setItem(k, '1'); else localStorage.removeItem(k); } catch (e) { /* privat: dann eben ohne Merker */ } return false; };
  const markInstalled = () => flag('cw-installiert', true), haveDone = () => flag('cw-install-erledigt');
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEv = e; if (!standalone()) flag('cw-installiert', false); if (pushReload) pushReload(); });
  if (window.__vaInstallEv) { installEv = window.__vaInstallEv; window.__vaInstallEv = null; setTimeout(() => { if (!standalone()) flag('cw-installiert', false); if (pushReload) pushReload(); }, 0); }   // early.js
  window.addEventListener('appinstalled', () => { installEv = null; markInstalled(); if (pushReload) pushReload(); });
  setTimeout(() => {   // erst nach dem Laden des ganzen Skripts (standalone() steht weiter unten)
    if (standalone()) markInstalled();
    else if (navigator.getInstalledRelatedApps) navigator.getInstalledRelatedApps().then(l => { if (l && l.length) { markInstalled(); if (pushReload) pushReload(); } }).catch(() => {});
  }, 0);
  const BELL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>';
  const BELL_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.7 3A6 6 0 0 1 18 8c0 2.7.4 4.6.9 6"/><path d="M17 17H3s3-2 3-9c0-.7.1-1.4.3-2"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/><path d="m2 2 20 20"/></svg>';
  const SHARE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3"/><path d="m8 7 4-4 4 4"/><path d="M5 11H4a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>';
  const ADDHOME = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/></svg>';
  const OPEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/></svg>';
  /* Plattform erkennen: zuerst über Merkmale (PushManager, Notification, Standalone), der User-Agent ergänzt nur (Version, eingebettete Browser) */
  const UA_EMBED_IOS = /FBAN|FBAV|FB_IAB|Instagram|LinkedInApp|Line\/|Twitter|Snapchat|MicroMessenger|GSA\/|Gmail|OutlookMobile|WhatsApp|Telegram|MetaIAB/i;
  const UA_EMBED_AND = /; wv\)|FBAN|FBAV|FB_IAB|Instagram|LinkedInApp|Line\/|Twitter|Snapchat|MicroMessenger|GSA\/|Gmail|WhatsApp|MetaIAB/i;
  const iosOf = (ua = navigator.userAgent) => /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function platformEnv(ua = navigator.userAgent) {
    const ios = iosOf(ua), android = /Android/.test(ua);
    const v = ua.match(/OS (\d+)[_.](\d+)/), thirdParty = /CriOS|FxiOS|EdgiOS|OPiOS|Brave/.test(ua);
    return { ios, android, desktop: !ios && !android, browser: browserOf(ua), safariVer: (ua.match(/Version\/(\d+)/) || [])[1] | 0, thirdParty, standalone: standalone(), push: pushSupported(), perm: 'Notification' in window ? Notification.permission : 'default',
      iosVer: ios && v ? [+v[1], +v[2]] : null,
      embedded: ios ? (UA_EMBED_IOS.test(ua) || (/Mobile\//.test(ua) && !/Safari\//.test(ua) && !thirdParty)) : android ? UA_EMBED_AND.test(ua) : false };
  }
  /** Welche Karte zeigt „Für mich“ als Nächstes (immer nur eine)? '' | ask | denied | ios-share | ios-embedded | ios-old | android-embedded
      p = Antwort des Servers { released, mine }; später = „Später“ gedrückt. Ohne Push auf diesem Gerät nie eine falsche Anleitung. */
  function pushPlan(p, e, later) {
    if (!p || !p.released || p.mine || later) return '';
    if (e.ios) {
      if (e.iosVer && (e.iosVer[0] < 16 || (e.iosVer[0] === 16 && e.iosVer[1] < 4))) return e.thirdParty ? 'ios-embedded' : 'ios-old';   // vor iOS 16.4 gibt es kein Web-Push; Chrome/Firefox/Edge dort: zuerst Safari (nur der kann dort auf den Home-Bildschirm legen)
      if (!e.standalone) return e.embedded ? 'ios-embedded' : 'ios-share';   // Push nur in der Home-Bildschirm-App
    } else if (e.android && e.embedded) return 'android-embedded';
    if (!e.push) return '';   // z. B. Desktop-Browser ohne Push, Huawei ohne Google-Dienste, sehr alte Geräte
    return e.perm === 'denied' ? 'denied' : 'ask';
  }
  window.cwPushPlan = pushPlan; window.cwPlatformEnv = platformEnv;
  const copyText = async t => {   // true, wenn kopiert (ohne Clipboard-Schnittstelle über ein verstecktes Feld)
    try { await navigator.clipboard.writeText(t); return true; } catch (e) { /* Rückfall */ }
    const f = document.body.appendChild(Object.assign(document.createElement('textarea'), { value: t })); f.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch (x) { /* egal */ } f.remove(); return ok;
  };
  const hintOpen = () => { const h = $('installHint'); return Boolean(h) && !h.classList.contains('hidden'); };
  const copyAddress = async () => {
    const u = location.origin + location.pathname;
    await copyText(u);
    toast('Adresse kopiert.');
  };
  /* Satz der Karte: nennt die vom Verein freigegebenen Bereiche (höchstens 4, dann „und mehr“) */
  const tx = (t, v) => window.CWI18N && CWI18N.T ? CWI18N.T(t, v) : (v || []).reduce((a, x, i) => a.replace('{' + i + '}', x), t);
  function pushWhat(w) {
    const fremd = window.CWI18N && CWI18N.lang !== 'de', l = (w || []).map(x => { const t = tx(x); return fremd ? t.charAt(0).toLowerCase() + t.slice(1) : t; });   // mitten im Satz klein (die Bereichsnamen stehen sonst groß)
    const list = !l.length ? tx('alles Wichtige') : l.length > 4 ? tx('{0} und mehr', [l.slice(0, 4).join(', ')]) : l.length === 1 ? l[0] : tx('{0} und {1}', [l.slice(0, -1).join(', '), l[l.length - 1]]);
    return tx('Damit du {0} vom Verein nicht verpasst.', [list]);
  }
  let pushReload = null;
  /* Entscheidung der Karte am Dokument vermerken (data-pushkarte = Art, „keine“ oder „warten“): Tests warten darauf statt auf feste Pausen (Wackler-Jagd 11.11.2026) */
  let pushWartet = false;
  const pushMark = (k, html) => { pushWartet = true; document.documentElement.dataset.pushkarte = k; return html; };
  function pushCard(p) { pushWartet = false; const html = pushCardHtml(p); if (!pushWartet) document.documentElement.dataset.pushkarte = html ? (/data-pushcard="([^"]*)"/.exec(html) || [])[1] || 'karte' : 'keine'; return html; }
  function pushCardHtml(p, force) {   // force: Blatt „Mehr › App installieren“ – die Installationsanleitung, egal ob „Später“ oder „schon installiert“ gedrückt wurde
    const e = platformEnv();
    /* Zuerst installieren, in eingebetteten Android-Browsern „Im Browser öffnen“, erst danach Benachrichtigungen – immer nur eine Karte. */
    let ip = null;
    if (!e.ios && !e.standalone) {   // Android und Rechner
      let k = installPlan(e, { event: Boolean(installEv), marked: flag('cw-installiert'), done: force ? false : haveDone(), later: force ? false : Date.now() < Number(localStorage.getItem('cw-install-spaeter')), waited: force ? () => true : instWaited, installDone: force ? false : installDone, secure: window.isSecureContext !== false });
      if (force && !k && e.android) k = 'android-howto';   // Handy ohne erkennbare Installationsmöglichkeit: allgemeine Schritte statt nichts
      if (k === 'wait') return pushMark('warten', '');
      if (k) { if (!installUi && installState !== 'fehler') { if (installState !== 'laedt') loadInstallUi(); return pushMark('warten', ''); } if (installUi) ip = { kind: k, html: installUi.html(k, e) }; }
    }
    let kind = ip ? ip.kind : force ? (e.ios ? (e.embedded ? 'ios-embedded' : 'ios-share') : '') : pushPlan(p, e, pushLater());
    if (!ip && kind === 'android-embedded') kind = '';   // „Später“ gilt auch hier
    if (!force && kind === 'ios-share' && haveDone()) kind = '';   // „Habe ich schon installiert“ – iPhone-Safari kann es nicht selbst erkennen
    if (!force && (kind === 'ios-share' || kind === 'ios-embedded') && hintOpen()) return '';   // der Kasten „Auf den Home-Bildschirm“ oben sagt dasselbe – nie zwei Karten
    if (!kind) return '';
    if (ip) return ip.html;
    const row = (ico, title, sub, c) => `<${c ? 'details class="vh-fm vh-fm-step"><summary' : 'div class="vh-fm"'}><span class="vh-fm-ico">${ico}</span><span class="vh-tx"><strong>${title}</strong>${sub && !c ? `<small>${sub}</small>` : ''}</span>${c ? `<span class="vh-fm-wie">Wie?</span></summary><p>${sub}</p></details>` : '</div>'}`;
    const act = (...b) => `<div class="vh-pushact">${b.join('')}</div>`, later = '<button type="button" class="vh-btn sec" data-pushlater>Später</button>', laterI = '<button type="button" class="vh-btn sec" data-pushlater>In 14 Tagen erinnern</button>', copy = '<button type="button" class="vh-btn" data-pushcopy>Adresse kopieren</button>';
    const card = (h, rows, buttons) => `<div class="vh-card vh-fm-news" data-pushcard="${kind}"><h3>${h}</h3><div class="vh-rows">${rows}</div>${act(...buttons)}${/^ios-(share|embedded)$/.test(kind) && !force ? '<p class="vh-small" style="margin:10px 0 0">Jederzeit unter Mehr › App installieren.</p>' : ''}</div>`;
    const MENU = 'Je nach Einstellung oben in der Adressleiste, unten oder im Menü „…“.';
    const done = '<button type="button" class="vh-btn sec" data-installdone>Habe ich schon installiert</button>';
    if (kind === 'ask') return card('Benachrichtigungen einschalten', row(BELL, 'Nichts verpassen', pushWhat(p && p.words)), [later, '<button type="button" class="vh-btn" data-pushon>Einschalten</button>']);
    if (kind === 'denied') return card('Benachrichtigungen sind gesperrt', row(BELL_OFF, 'Im Handy erlauben', e.ios ? 'Einstellungen › Mitteilungen › diese App › „Mitteilungen erlauben“.' : 'Einstellungen › Apps › diese App bzw. dein Browser › Benachrichtigungen › erlauben.'), [later]);
    if (kind === 'ios-old') return card('Benachrichtigungen gehen hier nicht', row(BELL_OFF, 'iOS 16.4 oder neuer nötig', 'Einstellungen › Allgemein › Softwareupdate. Auf diesem iPhone sind keine Benachrichtigungen möglich.'), [later]);
    if (kind === 'ios-embedded') return card('Zuerst in Safari öffnen', row(OPEN, 'Diese Seite läuft in einer anderen App', 'Tippe auf „…“ oder das Teilen-Symbol und dann auf „In Safari öffnen“.') + row(SHARE, 'Geht das nicht?', 'Kopiere die Adresse und öffne sie in Safari. Dort „Übernahme-Code eingeben“ antippen.'), [force ? copy : laterI, ...(force ? [] : [copy])]);
    return card('Zuerst auf den Home-Bildschirm', row(SHARE, '1. Teilen-Symbol antippen', `Quadrat mit Pfeil nach oben. ${MENU}`) + row(ADDHOME, '2. „Zum Home-Bildschirm“', 'Dann „Hinzufügen“ antippen.', 1) + row(OPEN, '3. Vom Home-Bildschirm öffnen', 'PIN eingeben, dann hier „Einschalten“ antippen.', 1), force ? [] : [laterI, done]);
  }
  function wirePushCard(el) {
    const c = el.querySelector('[data-pushcard]'); if (!c) return;
    const lt = c.querySelector('[data-pushlater]'), on = c.querySelector('[data-pushon]'), cp = c.querySelector('[data-pushcopy]');
    const dn = c.querySelector('[data-installdone]');
    if (installUi && installUi.owns(c.dataset.pushcard)) { installUi.wire(c); return; }
    if (dn) dn.onclick = () => { flag('cw-install-erledigt', true); c.remove(); if (pushReload) pushReload(); };   // iPhone-Karte
    if (cp) cp.onclick = copyAddress;
    if (lt) lt.onclick = () => { pushLaterSet(); c.remove(); };
    if (on) on.onclick = async () => {
      on.disabled = true;
      try {
        const st = await call('push/state', 'POST', { endpoint: '' });
        if (await pushOn(st.vapid)) toast('Benachrichtigungen eingeschaltet.'); else toast('Ohne Erlaubnis des Handys geht es nicht.', true);
      } catch (e) { toast(e.message || 'Das hat nicht geklappt.', true); }
      if (current === FM) forMe(el);
    };
  }
  let lastForme = null;
  async function forMe(el, again) {   // again: nur neu zeigen (Karten wechseln), ohne neue Abfrage
    let d;
    pushReload = () => { if (current === FM) forMe(el, true); };   // vor der Antwort: Karte auch nachträglich
    try { d = again && lastForme ? lastForme : (lastForme = await call('forme')); } catch (e) { if (current === FM) { el.innerHTML = pushCard(null) + `<div class="vh-empty">${esc(e.message)}</div>`; wirePushCard(el); } return; }
    if (current !== FM) return;   // inzwischen anderer Bereich gewählt
    const today = ymd(new Date()), ok = id => me.sections.some(s => s.id === id && s.ok), acts = [];
    /* Zeile: Bereich vorhanden → tippbar (springt hin, eine Neuigkeit wird dabei quittiert); Knöpfe (Zusage) stehen rechts neben dem tippbaren Teil; sonst nur Anzeige */
    const line = (x, lead, news = false) => {
      const time = x.start ? (x.end ? `${x.start}–${x.end}` : `${x.start} Uhr`) : '';
      const sub = [time, x.sub].filter(Boolean).map(t => `<span>${esc(t)}</span>`).join(' · ') + (x.chip ? ` <span class="vh-chip a">${esc(x.chip)}</span>` : '');
      const tid = x.actions ? 'f' + acts.length : '';
      const inner = `${lead}<span class="vh-tx"><strong${tid && ` id=${tid}`}${x.tr ? '' : ' translate="no"'}>${esc(x.title)}</strong>${sub ? `<small>${sub}</small>` : ''}</span>${x.value ? `<b class="vh-fm-val">${esc(x.value)}</b>` : ''}`;
      const go = ok(x.section) ? ` data-go="${esc(x.section)}" data-focus="${esc(x.focus)}"${news ? ` data-seen="${esc(x.key)}"` : ''}` : '';
      if (x.actions && x.actions.length) {
        const yn = `<span class="vh-yn">${x.actions.map(a => `<button type="button" class="${a.kind}${a.on ? ' on' : ''}" data-act="${acts.push({ x, a }) - 1}" aria-label="${esc(a.aria || a.label)}"${tid && ` aria-describedby=${tid}`}>${esc(a.label)}</button>`).join('')}</span>`;
        return `<div class="vh-fm">${go ? `<button type="button" class="vh-fm-in"${go}>${inner}</button>` : `<span class="vh-fm-in">${inner}</span>`}${yn}</div>`;
      }
      return go ? `<button type="button" class="vh-fm"${go}>${inner}${CHEV}</button>` : `<div class="vh-fm">${inner}</div>`;
    };
    const dateBox = x => `<span class="vh-date${x.accent ? ' acc' : x.at === today ? ' today' : ''}"><b>${esc(x.at.slice(8, 10))}.${esc(x.at.slice(5, 7))}.</b><span>${esc(WD[new Date(x.at + 'T12:00:00').getDay()])}</span></span>`;
    const icoBox = x => `<span class="vh-fm-ico">${ti(x.section || 'konto')}</span>`;
    const card = (h, rows, lead, news) => (rows.length ? `<div class="vh-card${news ? ' vh-fm-news' : ''}">${h && `<h3>${h}</h3>`}<div class="vh-rows">${rows.map(x => line(x, lead(x), news)).join('')}</div></div>` : '');
    const first = me.sections.find(s => s.ok);
    const pc = grussCard() + pushCard(d.push);
    el.innerHTML = pc + (!d.news.length && !d.next.length && !d.todo.length && !d.money.length
      ? `<div class="vh-empty">Gerade steht nichts an.${first ? ` <button type="button" class="vh-link" data-go="${esc(first.id)}">${first.id === 'buchung' ? 'Platz buchen' : `${esc(first.title)} öffnen`}</button>` : ''}</div>`
      : card('Neu für dich', d.news, icoBox, true) + card('Als Nächstes', d.next, dateBox) + card('Zu erledigen', d.todo, icoBox) + card('Mein Konto', d.money, icoBox))
      + card('', d.links, icoBox);   // Kurzwege, ohne Überschrift
    wirePushCard(el); wireGruss(el);
    el.querySelectorAll('[data-go]').forEach(b => { b.onclick = () => {
      if (b.dataset.seen) call('forme/seen', 'POST', { key: b.dataset.seen }).catch(() => {});   // Neuigkeit gesehen: erscheint nicht wieder
      wlanTries = 0; show(b.dataset.go, b.dataset.focus || '');
    }; });
    // Zusage & Co. direkt in der Zeile: derselbe Weg wie im Bereich (/api/m/<bereich>/…), danach „Für mich“ neu laden
    el.querySelectorAll('[data-act]').forEach(b => { b.onclick = async () => {
      const { x, a } = acts[+b.dataset.act];
      b.parentElement.querySelectorAll('button').forEach(y => { y.disabled = true; });
      try { await call(`m/${x.section}/${a.post}`, 'POST', a.body); toast('Gespeichert.'); } catch (e) { toast(e.message, true); }
      if (current === FM) forMe(el);
    }; });
  }

  /* Lokale Route im Hintergrund prüfen – die Inhalte erscheinen sofort über die aktuelle Adresse; klappt die Prüfung,
     wechselt die App auf die lokale Adresse und gibt WLAN-Bereiche frei (draußen läuft die Prüfung einfach ins Leere) */
  let probing = null, lastProbeAt = 0, wlanTries = 0, wlanTimer = null;
  /* WLAN-Bereich offen, lokale Adresse noch nicht erreicht: sofort und dann noch einige Male nachprüfen – das Handy wechselt
     oft erst ein paar Sekunden nach dem Öffnen der App vom Mobilfunk ins Vereins-WLAN (vorher scheitert die Prüfung mit „Load failed“) */
  function wlanRetry(id) {
    clearTimeout(wlanTimer);
    if (!me || me.wlan || !me.lanUrl || BASE || wlanTries >= 5) return;
    const wait = wlanTries === 0 ? 0 : 6000;
    wlanTries++;
    wlanTimer = setTimeout(() => { if (current === id && document.visibilityState === 'visible') probeInBackground(true); }, wait);
  }
  function probeInBackground(force = false) {
    if (probing || !me || me.wlan || !me.lanUrl || BASE) return;
    if (!force && Date.now() - lastProbeAt < 20000) return;
    lastProbeAt = Date.now();
    probing = probeLan(me.lanUrl).then(async ok => {
      if (!ok) { if (current && me.sections.some(x => x.id === current && x.wlanOnly)) show(current); return; }   // Diagnosezeile aktualisieren
      BASE = me.lanUrl + '/';
      try { me = await call('me'); } catch (e) { BASE = ''; return; }
      renderTabs();
      if (current) show(current);
    }).catch(() => {}).finally(() => { probing = null; });
  }
  // Netzwechsel (Mobilfunk → Vereins-WLAN) oder App wieder im Vordergrund: lokale Adresse erneut prüfen, WLAN-Bereiche ggf. freigeben
  /* Vereinsfarbe übernehmen: beim Start (Antwort von /me) und wenn die App wieder in den Vordergrund kommt –
     eine Home-Bildschirm-App „startet“ meist so, ohne neu zu laden. Keine regelmäßige Abfrage. */
  let appCol = ((document.querySelector('meta[name="theme-color"]') || {}).content || '').toLowerCase();
  function applyColor(c) {
    c = String(c || '').toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(c) || c === appCol) return;
    appCol = c;
    const l = document.querySelector('link[rel="stylesheet"][href^="theme.css"]');
    if (l) { const n = l.cloneNode(); n.href = `theme.css?c=${c.slice(1)}`; n.onload = () => l.remove(); l.after(n); }   // neue Farben laden, alte erst danach entfernen – kein Flackern
    sonderMeta();
  }
  /* Sonderdesign (src/sonderdesign.js, kit.css): Bild je hell/dunkel, Gruß in „Für mich“; Bilder im Speicher „cw-sonder“ (sw.js) */
  let sonder = null;
  const sonderMeta = () => { const m = document.querySelector('meta[name="theme-color"]'), r = document.documentElement, a = r.dataset.theme === 'dark' ? 'dunkel' : 'hell';
    if (m) m.content = (!r.hasAttribute('data-contrast') && r.hasAttribute('data-sonder-' + a) && sonder['top_' + a]) || appCol; };   // Statusleiste: Farbe oben im Bild
  function applySonder(s) {
    const r = document.documentElement, spar = (window.matchMedia && matchMedia('(prefers-reduced-data: reduce)').matches) || Boolean(navigator.connection && navigator.connection.saveData), keep = [];
    sonder = s && !EMBED ? s : null;
    for (const a of ['hell', 'dunkel']) {
      const v = sonder && !spar && sonder[a] && /^#[0-9a-f]{6}$/.test(sonder['top_' + a] || ''), u = v && `sonder/${sonder.id}-${a}?v=${encodeURIComponent(sonder[a])}`;
      r.toggleAttribute('data-sonder-' + a, Boolean(v));
      if (v) { keep.push(new URL(u, location.href).href); r.style.setProperty('--sonder-top-' + a, sonder['top_' + a]); r.style.setProperty('--sonder-bild-' + a, `url("${u}")`); }
    }
    sonderMeta();
    if (window.caches) (keep.length ? caches.open('cw-sonder').then(c => c.keys().then(ks => Promise.all(ks.filter(k => !keep.includes(k.url)).map(k => c.delete(k))))) : caches.delete('cw-sonder')).catch(() => {});   // nur das geltende bleibt
  }
  window.addEventListener('cw-darstellung', sonderMeta);   // theme-init.js
  const grussKey = () => (sonder && sonder.gruss ? `${sonder.id}:${sonder.gruss.ver}` : '');
  const grussCard = () => { let weg = false; try { weg = localStorage.getItem('cw_sonder_weg') === grussKey(); } catch (e) { /* privat */ }
    return !grussKey() || weg ? '' : `<div class="vh-card vh-gruss" id="sonderGruss"><div class="vh-hhead"><h3 translate="no">${esc(sonder.gruss.titel)}</h3><button type="button" class="vh-hx" id="sonderGrussX" aria-label="Gruß ausblenden">✕</button></div>${sonder.gruss.text ? `<p translate="no">${esc(sonder.gruss.text)}</p>` : ''}</div>`; };
  const wireGruss = el => { const b = el.querySelector('#sonderGrussX'); if (b) b.onclick = () => { try { localStorage.setItem('cw_sonder_weg', grussKey()); } catch (e) { /* privat */ } b.closest('.vh-card').remove(); }; };   // ✕: bis Text geändert

  const colorCheck = () => { if (document.visibilityState === 'visible') call('ping').then(x => applyColor(x.color)).catch(() => {}); };
  const sonderCheck = () => { if (document.visibilityState === 'visible' && me && me.member && !EMBED) call('me').then(x => { const k = grussKey(); applySonder(me.sonder = x.sonder); if (current === FM && grussKey() !== k) show(FM); }).catch(() => {}); };
  const recheck = () => { if (document.visibilityState !== 'visible') return; colorCheck(); sonderCheck(); lanProbe = null; wlanTries = 0; probeInBackground(true); if (current && !embedFrame && me && (current === FM || me.sections.some(x => x.id === current && x.wlanOnly))) show(current); };   // „Für mich“ beim Zurückkommen neu laden
  document.addEventListener('visibilitychange', recheck);
  window.addEventListener('online', recheck);
  window.addEventListener('pageshow', e => { if (e.persisted) recheck(); });
  async function start() {
    me = await call('me');
    applyColor(me.color);
    sonder = me.sonder && !EMBED ? me.sonder : null; requestAnimationFrame(() => setTimeout(() => applySonder(me.sonder), 0));   // Gruß sofort, Bild erst nach dem ersten Zeichnen
    // Home-Bildschirm-Apps halten alte Skripte manchmal lange fest: stimmt die Version nicht mit dem Server überein, einmal neu laden
    if (me.version && me.version !== APP_VER) { let done = false; try { done = sessionStorage.getItem('va_reloaded') === me.version; sessionStorage.setItem('va_reloaded', me.version); } catch (e) { done = true; } if (!done) { location.reload(); return; } }
    $('club').textContent = me.club;
    document.title = `${me.appName} – ${me.club}`;
    if (me.demo && !$('demoBar')) document.querySelector('.vh-main').insertAdjacentHTML('afterbegin', `<div class="vh-bar a" id="demoBar"><span>Demo – alle Daten sind erfunden.</span></div>`);   // Demo deutlich kennzeichnen
    if (!me.member) { lock(); return; }
    initPhoto();
    if (!me.sections.length) { $('sec').innerHTML = '<div class="vh-empty">Für dich ist noch nichts freigeschaltet. Bitte beim Vorstand melden.</div>'; return; }
    renderTabs();
    if (EMBED) {   // Inlay: nur der gewünschte Bereich, keine Reiter/Fußzeile; Tab-Wahl nicht merken
      $('tabs').classList.add('hidden');
      const s0 = me.sections.find(s => s.id === EMBED);
      if (!s0) { $('sec').innerHTML = '<div class="vh-empty">Dieser Bereich ist für dich nicht freigeschaltet.</div>'; embedPost('size', { height: 200 }); return; }
      show(EMBED); embedPost('ready');
      return;
    }
    // Startseite: fester Bereich (Verwaltung → Mitglieder-App → Bereiche), sonst „Für mich“
    if (!openNachricht()) show(me.sections.some(s => s.id === me.start && s.ok) ? me.start : FM);
    probeInBackground();
  }
  /* Push: #n=<Nr.> (Nachricht) oder #<Bereich>/<Eintrag> (ctx.focus); neuer Bereich: /me neu laden */
  function openNachricht() {
    const n = location.hash.match(/[#&]n=(\d{1,9})/), b = /^#([a-z][\w-]{1,40})(?:\/([\w-]{1,40}))?$/.exec(location.hash);
    const m = n ? ['nachrichten', n[1]] : b && [b[1], b[2] || ''];
    if (!m || !me || !me.member) return false;
    history.replaceState(null, '', location.pathname + location.search);
    const go = () => { if (!me.sections.some(s => s.id === m[0] && s.ok)) return false; wlanTries = 0; show(m[0], m[1]); return true; };
    if (go()) return true;
    if (!n) return false;   // nur eine neue Nachricht braucht /me neu
    call('me').then(x => { me = x; return renderTabs(); }).then(go).catch(() => {});
    return false;
  }
  window.addEventListener('hashchange', () => { if (me && me.member) openNachricht(); });
  /* Symbole der Bereiche (Leiste und „Für mich“) */
  const TI = { nachrichten: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 7 8.5 6 8.5-6"/>', turniere: '<path d="M3 5h6v5h5M3 19h6v-5h5"/><path d="M14 10v4"/><circle cx="18" cy="12" r="3"/>', konto: '<path d="M6 3h12l-1.5 17a1 1 0 0 1-1 .9h-7a1 1 0 0 1-1-.9z"/><path d="M6.5 8h11"/>', fuermich: '<path d="M3 11 12 3l9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>', maengel: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>', buchung: '<rect x="3" y="4.5" width="18" height="16.5" rx="2.5"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/><path d="M7.5 13.5h3v3h-3z"/>', zugang: '<circle cx="8" cy="15" r="4"/><path d="m10.8 12.2 9.2-9.2M17 6l3 3M15 8l2 2"/>',
      beregnung: '<path d="M12 2.5S5.5 9.6 5.5 14a6.5 6.5 0 0 0 13 0C18.5 9.6 12 2.5 12 2.5z"/>', mitglieder: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2.5"/><path d="M5.5 16.5a3.5 3.5 0 0 1 7 0M15 10h4M15 14h3"/>', arbeitseinsatz: '<path d="M14.7 6.3a4 4 0 0 0 5 5L21 13l-8 8-3-3 1.3-1.3a4 4 0 0 0-5-5L5 13 3 11l8-8 2 2z"/><path d="m9 15-4 4"/>' };
  const ti = id => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TI[id] || '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>'}</svg>`;
  const barSecs = () => me.sections.filter(s => !s.konto), kontoSecs = () => me.sections.filter(s => s.konto);   // Bereiche mit „imKonto“ (Meine Daten) stehen unter „Mein Konto“
  async function renderTabs() {
    const tabs = $('tabs');
    /* Unten höchstens 5 Knöpfe: „Für mich“ vorn, dazu bis 4 Bereiche alle, sonst die ersten 3 der Reihenfolge und „Mehr“ (Blatt mit den übrigen Bereichen und Mein Konto) */
    const secs = barSecs(), over = secs.length > 4;
    const shown = [{ id: FM, title: FM_T }, ...(over ? secs.slice(0, 3) : secs)];
    const MORE = '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>';
    tabs.innerHTML = shown.map(s => `<button data-t="${s.id}"${s.wlanOnly ? ` class="wlan" title="${esc(WLAN_T)}"` : ` title="${esc(s.title)}"`} aria-label="${esc(s.title)}">${ti(s.id)}<span>${esc(s.title)}</span></button>`).join('')
      + (over ? `<button data-t="mehr" aria-label="Mehr" aria-haspopup="dialog"><svg viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true">${MORE}</svg><span>Mehr</span></button>` : '');
    tabs.classList.toggle('hidden', !me.sections.length);
    tabs.querySelectorAll('button').forEach(b => b.onclick = () => { if (b.dataset.t === 'mehr') { moreSheet(); return; } wlanTries = 0; show(b.dataset.t); });
    markTab(); fitTabs();
  }
  /* Beschriftungen der Leiste: nie mitten im Wort umbrechen, nie kürzen, und mindestens 8 px zwischen den Textkanten benachbarter Beschriftungen (nicht nur zwischen den
     Spalten). Gemessen auf dem Gerät selbst – Schrift und Breite sind je Handy anders. Erst wird die Schrift der ganzen Leiste kleiner (nicht unter 10 px), reicht das nicht,
     brechen Beschriftungen mit mehreren Wörtern an den Leerzeichen um („Meine / Daten“). */
  function fitTabs() {
    const t = $('tabs'), btns = [...t.querySelectorAll('button')]; t.style.removeProperty('--tabfs'); t.classList.remove('zwei');
    if (!btns.length || !t.offsetWidth) return;
    const box = b => { const r = document.createRange(); r.selectNodeContents(b.querySelector('span')); const q = [...r.getClientRects()].filter(x => x.width > 0.5); return q.length ? { l: Math.min(...q.map(x => x.left)), r: Math.max(...q.map(x => x.right)) } : null; };
    const ok = () => { let prev = null; const tr = t.getBoundingClientRect(); for (const b of btns) { const x = box(b), c = b.getBoundingClientRect(); if (c.left < tr.left - 0.5 || c.right > tr.right + 0.5) return false; if (!x) continue; if (x.l < c.left - 0.5 || x.r > c.right + 0.5 || (prev && x.l - prev.r < 8)) return false; prev = x; } return true; };
    const start = parseFloat(getComputedStyle(btns[0].querySelector('span')).fontSize);
    const fit = () => { for (let fs = start; fs >= 10; fs -= 0.5) { t.style.setProperty('--tabfs', fs + 'px'); if (ok()) return true; } return false; };
    if (!fit()) { t.classList.add('zwei'); fit(); }
  }
  window.addEventListener('resize', fitTabs);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitTabs);
  /* Aktiven Knopf in der Leiste markieren; liegt der offene Bereich unter „Mehr“, leuchtet „Mehr“ */
  function markTab() {
    const inBar = current && $('tabs').querySelector(`button[data-t="${current}"]`);
    $('tabs').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.t === current || (b.dataset.t === 'mehr' && Boolean(current) && !inBar && barSecs().some(x => x.id === current))));
    $('tabs').querySelectorAll('button').forEach(b => { if (b.classList.contains('on')) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  }

  /* ---------- Bilder mit Anmeldung (Profilbilder): <img data-auth-src="api/…"> – geladen mit dem Geräteschlüssel, angezeigt als data:-Adresse ---------- */
  const imgCache = new Map();
  const loadAuthImg = async img => {
    const u = img.getAttribute('data-auth-src'); if (!u || img.dataset.loaded === u) return; img.dataset.loaded = u;
    try {
      if (!imgCache.has(u)) imgCache.set(u, fetch(api(u), { headers: hdrs() }).then(r => (r.ok ? r.blob() : null)).then(b => (b ? new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => res(null); fr.readAsDataURL(b); }) : null)));
      const d = await imgCache.get(u); if (d) img.src = d; else img.style.visibility = 'hidden';
    } catch (e) { /* ohne Bild */ }
  };
  /* Bilder erst laden, wenn sie bis eine Bildschirmhöhe an den sichtbaren Bereich kommen (ohne IntersectionObserver sofort) */
  const imgIO = window.IntersectionObserver && new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { imgIO.unobserve(e.target); loadAuthImg(e.target); } }), { rootMargin: '100% 0px' });
  const queueImg = img => { img.decoding = 'async'; imgIO ? imgIO.observe(img) : loadAuthImg(img); };
  const scanImgs = root => (root.querySelectorAll ? root.querySelectorAll('img[data-auth-src]') : []).forEach(queueImg);
  CWDom.beobachte(ms => ms.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType === 1) { if (n.matches && n.matches('img[data-auth-src]')) queueImg(n); scanImgs(n); } })));

  /* ---------- Profilbild: selbst hochladen, selbst bestimmen, wo es erscheint ---------- */
  const initials = n => String(n || '').split(/\s+/).filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase();
  async function initPhoto() {
    const b = $('ava'); if (!b) return;
    let p; try { p = await call('photo'); } catch (e) { return; }
    const paint = () => { avaHtml = p.has ? `<img data-auth-src="api/photo/img?v=${esc(p.v || '')}" alt="">` : esc(initials(me.member)); b.innerHTML = p.has ? `<img data-auth-src="api/photo/img?v=${esc(p.v || '')}" alt="">` : esc(initials(me.member)); b.setAttribute('aria-label', p.has ? tx('Mein Konto') : `${tx('Mein Konto')} (${initials(me.member)})`); b.classList.remove('hidden'); };   // sichtbare Initialen gehören in den Namen
    paint();
    openPhoto = () => photoSheet(p, x => { p = x; paint(); });
    b.onclick = () => kontoSheet(false);   // Profil-Kästchen oben: gleich „Mein Konto“
  }
  /* „Mehr › App installieren“: dieselbe Karte wie in „Für mich“, aber immer – unabhängig von „Später“ (14 Tage) und „schon installiert“; Blatt in install.js */
  function installSheet() {
    installAfter = () => installUi.sheet({ card: () => pushCardHtml(null, true), wire: wirePushCard, el: sheetEl('instSheet', 'vh-sheet') });
    if (installUi) { installAfter(); installAfter = null; } else if (installState !== 'laedt') loadInstallUi();
  }
  /* ---------- „Mehr“-Blatt: übrige Bereiche (ab 6 Bereichen) und Mein Konto – auch hinter dem Profilbild oben ---------- */
  let openPhoto = null, openLang = null, langName = '', avaHtml = '';
  /* „Mehr“: Bereiche und „Mein Konto ›“ (eigener Inhalt im selben Blatt, Zurück führt zu „Mehr“) */
  function moreSheet() {
    const sh = sheetEl('accSheet', 'vh-sheet');
    const rest = barSecs().length > 4 ? barSecs().slice(3) : [];
    const close = () => sh.classList.remove('show');
    sh.innerHTML = `<div class="vh-box">
      ${rest.length ? `<h2>Weitere Bereiche</h2>` : ''}<div class="vh-menu">${rest.map(menuBtn).join('')}
        ${standalone() || installDone ? '' : '<button type="button" id="accInst">App installieren</button>'}
        <button type="button" class="konto" id="accKonto"><span class="vh-ava" aria-hidden="true">${avaHtml || esc(initials(me.member))}</span><span class="nm"><b>Mein Konto</b><small translate="no">${esc(me.member)}</small></span><span class="chev" aria-hidden="true">›</span></button></div>
      <div class="vh-row" style="margin-top:10px"><button class="no" id="accNo" style="flex:1">Schließen</button></div></div>`;
    sh.querySelector('#accNo').onclick = close;
    sh.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { close(); wlanTries = 0; show(b.dataset.s); });
    sh.querySelector('#accKonto').onclick = () => kontoSheet(true);
    const inst = sh.querySelector('#accInst'); if (inst) inst.onclick = () => { close(); installSheet(); };
    sh.classList.add('show');
  }
  function kontoSheet(vonMehr) {
    const sh = sheetEl('accSheet', 'vh-sheet');
    const close = () => sh.classList.remove('show'), keinMehr = barSecs().length <= 4;   // ohne Knopf „Mehr“ unten wäre „App installieren“ sonst nirgends erreichbar
    sh.innerHTML = `<div class="vh-box">
      <h2>Mein Konto</h2><p class="vh-small" style="margin:0 0 4px">${esc(me.member)}</p>
      <div class="vh-menu" id="accMenu">
        ${kontoSecs().map(menuBtn).join('')}
        ${openPhoto ? '<button type="button" id="accPhoto">Profilbild</button>' : ''}
        <button type="button" id="accPush">Benachrichtigungen</button>
        ${openLang ? `<button type="button" id="accLang">Sprache: <span translate="no">${esc(langName)}</span></button>` : ''}
        ${window.CWTheme ? `<button type="button" id="accLook">Darstellung: <span>${esc(LOOKS.find(x => x[0] === CWTheme.choice())[1])}</span></button>` : ''}
        ${keinMehr && !standalone() && !installDone ? '<button type="button" id="accInst">App installieren</button>' : ''}
        <button type="button" id="accCal">Kalender abonnieren</button>
        <button type="button" id="accPin">PIN ändern</button>
      </div>
      <button type="button" class="vh-danger" id="accOut" style="margin:14px 0 0">Abmelden</button>
      <p class="vh-small" style="margin:10px 0 0">Clubwerk ${esc(APP_VER)}${me.version && me.version !== APP_VER ? ' · Server ' + esc(me.version) : ''}</p>
      <div class="vh-row" style="margin-top:10px"><button class="no" id="accNo" style="flex:1">${vonMehr ? 'Zurück' : 'Schließen'}</button></div></div>`;
    sh.querySelector('#accNo').onclick = vonMehr ? moreSheet : close;
    sh.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { close(); wlanTries = 0; show(b.dataset.s); });
    const on = (id, fn) => { const e = sh.querySelector(id); if (e) e.onclick = () => { close(); fn(); }; };
    on('#accPhoto', () => openPhoto && openPhoto());
    on('#accPush', () => notifSheet().catch(e => toast(e.message, true)));
    on('#accLang', () => openLang && openLang());
    on('#accLook', lookSheet);
    on('#accPin', pinChangeSheet);
    on('#accInst', installSheet);
    on('#accCal', () => calSheet().catch(e => toast(e.message, true)));
    // Abmelden: Rückfrage im selben Blatt, mit der Folge
    sh.querySelector('#accOut').onclick = () => {
      sh.innerHTML = `<div class="vh-box"><h2>Abmelden?</h2>
        <p>Dieses Handy wird von der App abgemeldet. Für die App brauchst du danach eine neue Einladung vom Vorstand.</p>
        <div class="vh-err" id="outE"></div>
        <div class="vh-row"><button class="no" id="outNo">Abbrechen</button><button class="danger" id="outOk">Abmelden</button></div></div>`;
      sh.querySelector('#outNo').onclick = close;
      sh.querySelector('#outOk').onclick = async () => {
        sh.querySelector('#outOk').disabled = true;
        try { await call('unpair', 'POST', {}); } catch (e) { if (!e.device) { sh.querySelector('#outE').textContent = e.message; sh.querySelector('#outOk').disabled = false; return; } }
        close(); loggedOut();
      };
    };
    sh.classList.add('show');
  }
  /* ---------- Darstellung auf diesem Handy: wie das Handy, hell, dunkel oder Hoher Kontrast (theme-init.js) ---------- */
  const LOOKS = [['auto', 'Wie das Handy'], ['light', 'Hell'], ['dark', 'Dunkel'], ['hc', 'Hoher Kontrast']];
  function lookSheet() {
    const sh = sheetEl('lookSheet', 'vh-sheet');
    const cur = CWTheme.choice();
    sh.innerHTML = `<div class="vh-box"><h2>Darstellung</h2><p>Gilt nur auf diesem Handy. „Hoher Kontrast“ zeigt kräftige Ränder und stärkere Schrift – gut bei Sonne.</p>
      <div class="vh-langs">${LOOKS.map(([k, l]) => `<button type="button" class="vh-lang${k === cur ? ' on' : ''}" data-look="${k}">${esc(l)}</button>`).join('')}</div>
      <div class="vh-row"><button class="no" id="lookNo">Schließen</button></div></div>`;
    sh.querySelector('#lookNo').onclick = () => sh.classList.remove('show');
    sh.querySelectorAll('[data-look]').forEach(b => { b.onclick = () => { CWTheme.set(b.dataset.look); sh.classList.remove('show'); }; });
    sh.classList.add('show');
  }
  /** nach dem Abmelden: Schlüssel und PIN vergessen, Push im Browser abbestellen, Sperrhinweis zeigen */
  async function loggedOut() {
    try { localStorage.removeItem('va_geraet'); } catch (e) { /* privat */ }
    sess.del();
    $('tabs').classList.add('hidden'); $('sec').innerHTML = ''; $('ava').classList.add('hidden'); $('who').textContent = 'Mitglieder-App';
    lock('Dieses Handy ist abgemeldet. Für die App brauchst du eine neue Einladung vom Vorstand.');
    try { const reg = pushSupported() && await navigator.serviceWorker.getRegistration(); const sub = reg && await reg.pushManager.getSubscription(); if (sub) await sub.unsubscribe(); } catch (e) { /* egal */ }
  }
  /* ---------- Kalender abonnieren: persönlicher Link für den Kalender des Handys (eigene Dienste, Termine, Buchungen, Spiele) ---------- */
  async function calSheet() {
    const sh = sheetEl('calSheet', 'vh-sheet vh-form');
    const close = () => sh.classList.remove('show');
    const draw = d => {
      sh.innerHTML = `<div class="vh-box"><h2>Kalender abonnieren</h2><p>Deine Dienste, zugesagten Termine, Platzbuchungen und Spiele erscheinen im Kalender deines Handys und bleiben dort von selbst aktuell.</p>
        ${d.url ? `<div class="vh-codewrap"><div class="vh-code" translate="no" style="font-size:13px;letter-spacing:0;text-align:left;overflow-wrap:anywhere;padding-left:14px">${esc(d.url)}</div><button type="button" class="vh-copy" id="calCp" aria-label="Link kopieren" title="Link kopieren"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg></button></div>
          <a class="vh-btn wide" href="${esc(d.url.replace(/^https?:/i, 'webcal:'))}">Im Kalender abonnieren</a>
          ${d.local ? '<p class="vh-note" style="text-align:left;margin:10px 0 0">Der Verein hat keine Adresse für unterwegs eingerichtet – dein Kalender kann die Termine nur im Vereins-WLAN abrufen.</p>' : ''}<p class="vh-note" style="text-align:left;margin:10px 0 0">Der Link ist persönlich: Wer ihn kennt, sieht deine Termine. „Neuer Link“ macht den alten ungültig.</p>
          <div class="vh-row" style="margin-top:12px"><button class="no" id="calNew">Neuer Link</button><button class="no" id="calOff">Abo beenden</button></div>`
        : '<div class="vh-row" style="margin-top:12px"><button class="ok" id="calMake">Link erstellen</button></div>'}
        <div class="vh-row" style="margin-top:10px"><button class="no" id="calNo">Schließen</button></div></div>`;
      sh.querySelector('#calNo').onclick = close;
      const on = (id, fn) => { const e = sh.querySelector(id); if (e) e.onclick = () => fn().catch(x => toast(x.message, true)); };
      on('#calMake', async () => draw(await call('kalender', 'POST', {})));
      on('#calNew', async () => { draw(await call('kalender', 'POST', {})); toast('Neuer Link – bitte im Kalender neu abonnieren.'); });
      on('#calOff', async () => { await call('kalender', 'DELETE'); draw({}); toast('Abo beendet.'); });
      on('#calCp', async () => { if (await copyText(d.url)) toast('Link kopiert.'); else toast('Kopieren geht hier nicht – bitte von Hand übernehmen.', true); });
    };
    draw(await call('kalender'));
    sh.classList.add('show');
  }
  /* ---------- PIN ändern: gilt auch am Tablet; die bisherige PIN zählt in die Sperre nach Fehlversuchen ---------- */
  function pinChangeSheet() {
    const sh = sheetEl('pinChSheet', 'vh-sheet');
    const inp = (id, ph) => `<input class="vh-input pin" id="${id}" type="password" inputmode="numeric" maxlength="${id === 'pcOld' ? 8 : 6}" autocomplete="off" placeholder="${ph}">`;
    sh.innerHTML = `<div class="vh-box"><h2>PIN ändern</h2>
      <p>${me.pinTablet ? 'Die neue PIN gilt auch am Tablet.' : 'Die neue PIN gilt für die App.'}</p>
      ${inp('pcOld', 'Bisherige PIN')}${inp('pcNew', 'Neue PIN (4–6 Ziffern)')}${inp('pcNew2', 'Neue PIN wiederholen')}
      <div class="vh-err" id="pcE"></div>
      <div class="vh-row"><button class="no" id="pcNo">Abbrechen</button><button class="ok" id="pcOk">Speichern</button></div></div>`;
    const q = id => sh.querySelector('#' + id), err = t => { q('pcE').textContent = t; };
    q('pcNo').onclick = () => sh.classList.remove('show');
    q('pcOk').onclick = async () => {
      const a = q('pcOld').value.trim(), b = q('pcNew').value.trim(), c = q('pcNew2').value.trim();
      if (!/^\d{4,8}$/.test(a)) { err('Bitte deine bisherige PIN eingeben'); q('pcOld').focus(); return; }
      if (!/^\d{4,6}$/.test(b)) { err('Die neue PIN muss 4 bis 6 Ziffern haben.'); q('pcNew').focus(); return; }
      if (b !== c) { err('Die beiden Eingaben stimmen nicht überein'); q('pcNew2').value = ''; q('pcNew2').focus(); return; }
      q('pcOk').disabled = true; err('');
      let endpoint = '';   // dieses Handy bekommt keinen Hinweis – es hat die Änderung ja selbst gemacht
      try { const reg = pushSupported() && await navigator.serviceWorker.getRegistration(); const sub = reg && await reg.pushManager.getSubscription(); endpoint = sub ? sub.endpoint : ''; } catch (e) { endpoint = ''; }
      try {
        await call('pin', 'POST', { pin: a, newPin: b, endpoint });
        sess.set(b);
        sh.classList.remove('show');
        toast(me.pinTablet ? 'PIN geändert – sie gilt ab sofort auch am Tablet.' : 'PIN geändert.');
      } catch (e) {
        if (e.device) { sh.classList.remove('show'); return; }
        err(e.pin ? 'Die bisherige PIN stimmt nicht.' : e.message);
        if (e.pin || e.status === 429) { q('pcOld').value = ''; q('pcOld').focus(); }
      }
      q('pcOk').disabled = false;
    };
    sh.querySelectorAll('input').forEach((x, i, all) => x.addEventListener('keydown', e => { if (e.key === 'Enter') { if (all[i + 1]) all[i + 1].focus(); else q('pcOk').click(); } }));
    document.body.appendChild(sh);
    sh.classList.add('show');
    setTimeout(() => q('pcOld')?.focus(), 80);
  }

  /* ---------- Push-Benachrichtigungen: Abo je Handy, Anlässe je Mitglied (nur die vom Vorstand freigegebenen) ---------- */
  const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const b64ToBytes = s => { const b = atob((s + '='.repeat((4 - s.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(b, c => c.charCodeAt(0)); };
  /* Service Worker (sw.js): Push und Hinweisseite „Keine Verbindung“ – je Version eine eigene Adresse, damit er sich mit der App erneuert.
     Für alle Handys, aber erst wenn die App steht (nichts gegen den Start). Push und Offline nutzen dieselbe Anmeldung. */
  const SW_URL = 'sw.js?v=' + encodeURIComponent(APP_VER);
  const swRegister = () => navigator.serviceWorker.register(SW_URL, { updateViaCache: 'none' });
  async function swReady() { const reg = await swRegister(); await navigator.serviceWorker.ready; return reg; }
  if ('serviceWorker' in navigator && window.isSecureContext) {
    const spaeter = () => setTimeout(() => swRegister().catch(() => { /* z. B. Zertifikat im WLAN nicht vertraut: dann eben ohne */ }), 3000);
    if (document.readyState === 'complete') spaeter(); else window.addEventListener('load', spaeter, { once: true });
  }
  /** Push auf diesem Handy einschalten (Erlaubnis, Browser-Abo, Anmeldung am Server). null = Erlaubnis verweigert */
  async function pushOn(vapid) {
    const reg = await swReady();
    if (await Notification.requestPermission() !== 'granted') return null;
    const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(vapid) });
    return { sub, st: await call('push/subscribe', 'POST', { subscription: sub.toJSON() }) };
  }
  async function notifSheet() {
    const sh = sheetEl('pushSheet', 'vh-sheet');
    const sup = pushSupported();
    let reg = null, sub = null;
    if (sup) { try { reg = await swReady(); sub = await reg.pushManager.getSubscription(); } catch (e) { reg = null; } }
    let st = await call('push/state', 'POST', { endpoint: sub ? sub.endpoint : '' });
    const on = () => Boolean(sub && st.subscribed);
    const draw = () => {
      const hint = !sup ? (isIOS ? 'Auf dem iPhone gibt es Benachrichtigungen nur in der Home-Bildschirm-App: über das Teilen-Symbol → „Zum Home-Bildschirm“, dann dort einschalten.' : 'Dieser Browser unterstützt keine Push-Benachrichtigungen.')
        : Notification.permission === 'denied' ? 'Benachrichtigungen sind für diese App im Handy gesperrt – bitte in den Einstellungen des Handys erlauben.' : '';
      sh.innerHTML = `<div class="vh-box"><h2>Benachrichtigungen</h2>
        <p class="vh-small" style="text-align:left">Kurze Hinweise aufs Handy, z. B. wenn dich jemand als Mitspieler einträgt. Gilt nur für dieses Handy.</p>
        ${hint ? `<p class="vh-small" style="text-align:left;color:var(--ink)">${esc(hint)}</p>` : ''}
        ${!st.topics.length ? '<p class="vh-small" style="text-align:left">Der Verein hat noch keine Benachrichtigungen freigegeben.</p>' : ''}
        ${sup && !hint && st.topics.length ? `<label class="vh-switch"><input type="checkbox" id="pshOn" ${on() ? 'checked' : ''}><span>Benachrichtigungen auf diesem Handy</span></label>` : ''}
        ${sup && !hint && st.topics.length ? `<p class="vh-small" style="text-align:left;margin-top:-4px">Welche Hinweise kommen, legt der Verein fest.</p><p style="text-align:left;margin:0 0 10px">${st.topics.map(t => `<span class="vh-chip g">${esc(t)}</span>`).join(' ')}</p>` : ''}
        ${on() ? `<button type="button" class="vh-btn sec" id="pshTest" style="width:100%">Testnachricht schicken</button>` : ''}
        <div class="vh-err" id="pshE"></div>
        <div class="vh-row" style="margin-top:10px"><button class="no" id="pshNo" style="flex:1">Schließen</button></div></div>`;
      sh.querySelector('#pshNo').onclick = () => sh.classList.remove('show');
      const err = t => { sh.querySelector('#pshE').textContent = t; };
      const sw = sh.querySelector('#pshOn');
      if (sw) sw.onchange = async () => {
        sw.disabled = true;
        try {
          if (sw.checked) {
            const r = await pushOn(st.vapid);
            if (!r) { sw.checked = false; err('Ohne Erlaubnis des Handys geht es nicht.'); draw(); return; }
            st = r.st; sub = r.sub;
            toast('Benachrichtigungen eingeschaltet.');
          } else {
            const ep = sub ? sub.endpoint : '';
            if (sub) { try { await sub.unsubscribe(); } catch (e) { /* egal */ } sub = null; }
            st = await call('push/unsubscribe', 'POST', { endpoint: ep });
            toast('Benachrichtigungen ausgeschaltet.');
          }
        } catch (e) { err(e.message || 'Das hat nicht geklappt.'); }
        draw();
      };
      const t = sh.querySelector('#pshTest');
      if (t) t.onclick = async () => { t.disabled = true; try { const r = await call('push/test', 'POST', { endpoint: sub.endpoint }); toast(r.ok ? 'Testnachricht gesendet – sie sollte gleich erscheinen.' : 'Nicht gesendet' + (r.skipped ? ': ' + r.skipped : '.'), !r.ok); } catch (e) { err(e.message); } t.disabled = false; };
    };
    draw();
    sh.classList.add('show');
  }
  /** Bild im Handy quadratisch auf 400 × 400 verkleinern → data:image/jpeg */
  const shrink = file => new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = () => reject(new Error('Das Bild konnte nicht gelesen werden.'));
    fr.onload = () => { const img = new Image(); img.onerror = () => reject(new Error('Dieses Bildformat geht leider nicht – bitte ein JPEG oder PNG wählen.'));
      img.onload = () => { const s = Math.min(img.naturalWidth, img.naturalHeight), c = document.createElement('canvas'); c.width = c.height = 400;
        c.getContext('2d').drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, 400, 400);
        let q = 0.86, out = c.toDataURL('image/jpeg', q); while (out.length > 480000 && q > 0.4) { q -= 0.1; out = c.toDataURL('image/jpeg', q); } resolve(out); };
      img.src = fr.result; };
    fr.readAsDataURL(file);
  });
  function photoSheet(p, done) {
    const sh = sheetEl('photoSheet', 'vh-sheet');
    let data = null, use = new Set(p.use);
    const draw = () => {
      sh.innerHTML = `<div class="vh-box"><h2>Profilbild</h2><div class="vh-photo">${data ? `<img src="${data}" alt="">` : p.has ? `<img data-auth-src="api/photo/img?v=${esc(p.v || '')}" alt="">` : esc(initials(me.member))}</div>
        <label class="vh-pick">${p.has || data ? 'Anderes Foto wählen' : 'Foto aufnehmen oder wählen'}<input type="file" accept="image/*" id="phF"></label>
        ${p.uses.length ? `<p class="vh-small" style="margin:0 0 6px;text-align:left">Zeigen bei:</p><div class="vh-uses">${p.uses.map(u => `<label><input type="checkbox" data-u="${u.k}" ${use.has(u.k) ? 'checked' : ''}> ${esc(u.l)}</label>`).join('')}</div>` : ''}
        <p class="vh-small" style="text-align:left">Nur angehakte Bereiche zeigen dein Bild. Die Verwaltung sieht es bei deinen Mitgliedsdaten.</p>
        <div class="vh-err" id="phE"></div>
        <div class="vh-row">${p.has ? '<button class="no" id="phDel">Entfernen</button>' : '<button class="no" id="phNo">Abbrechen</button>'}<button class="ok" id="phOk">Speichern</button></div>
        ${p.has ? '<div class="vh-row" style="margin-top:8px"><button class="no" id="phNo" style="flex:1">Schließen</button></div>' : ''}</div>`;
      sh.querySelector('#phF').onchange = async e => { const f = e.target.files && e.target.files[0]; if (!f) return; try { data = await shrink(f); if (!use.size) p.uses.forEach(u => use.add(u.k)); draw(); } catch (x) { sh.querySelector('#phE').textContent = x.message; } };
      sh.querySelectorAll('[data-u]').forEach(c => { c.onchange = () => { if (c.checked) use.add(c.dataset.u); else use.delete(c.dataset.u); }; });
      sh.querySelector('#phNo').onclick = () => sh.classList.remove('show');
      if (sh.querySelector('#phDel')) sh.querySelector('#phDel').onclick = async () => { try { await call('photo', 'DELETE'); const x = await call('photo'); sh.classList.remove('show'); toast('Profilbild entfernt.'); done(x); } catch (e) { sh.querySelector('#phE').textContent = e.message; } };
      sh.querySelector('#phOk').onclick = async () => {
        if (!data && !p.has) { sh.querySelector('#phE').textContent = 'Bitte zuerst ein Foto wählen.'; return; }
        try { const x = await call('photo', 'PUT', { data: data || undefined, use: [...use] }); sh.classList.remove('show'); toast('Gespeichert.'); done(x); } catch (e) { sh.querySelector('#phE').textContent = e.message; }
      };
    };
    draw(); sh.classList.add('show');
  }

  /* ---------- Übernahme in die Home-Bildschirm-App (iPhone: eigener Speicher je Home-Bildschirm-App) ---------- */
  const standalone = asApp;
  const isIOS = iosOf();
  const fmtCode = c => c.slice(0, 5) + '-' + c.slice(5);
  async function prepareTransfer() {
    if (standalone() || !dev()) return;
    try {
      const r = await call('transfer', 'POST', {});
      // Startadresse der Home-Bildschirm-App mit Code (Manifest und aktuelle Adresse – je nach iOS-Version zählt das eine oder das andere)
      const m = document.querySelector('link[rel="manifest"]'); if (m) m.setAttribute('href', 'manifest.json?k=' + r.code);
      history.replaceState(null, '', location.pathname + location.search + '#k=' + r.code);
      if (isIOS && store.get('va_hint_off') !== '1' && !haveDone()) { $('installCode').textContent = fmtCode(r.code); codeCopied = false; mark(false, 'Code kopieren'); installText(); $('istep3new').classList.toggle('hidden', store.get('va_pinneu') !== '1'); $('installHint').classList.remove('hidden'); if (pushReload) pushReload(); }
    } catch (e) { /* kein Code – App lässt sich trotzdem per QR neu freischalten */ }
  }
  let codeCopied = false;
  const hideInstall = () => { $('installHint').classList.add('hidden'); store.set('va_hint_off', '1'); if (pushReload) pushReload(); };
  const mark = (on, n) => { $('istep1').classList.toggle('done', on); $('istep1').querySelector('.vh-n').textContent = on ? '✓' : '1'; $('installCopy').textContent = tx(n); };
  $('installCopy').onclick = async () => {
    const code = $('installCode').textContent.trim();
    await copyText(code);
    codeCopied = true; mark(true, '✓ Kopiert');
  };
  $('installAddr').onclick = copyAddress;
  $('installX').onclick = () => { if (codeCopied) hideInstall(); else $('installAsk').classList.remove('hidden'); };
  $('installAskNo').onclick = () => $('installAsk').classList.add('hidden');
  $('installAskYes').onclick = hideInstall;
  /* Schritt ②: nie feste Lage der Leiste nennen; Schritt 0 nur in eingebetteten Browsern */
  function installText() { $('installZero').classList.toggle('hidden', !platformEnv().embedded); }
  const trField = h => ['trCode', 'trPaste'].forEach(i => $(i).classList.toggle('hidden', h));
  let trMode = 'transfer';   // 'transfer' = Übernahme in die Home-Bildschirm-App, 'handover' = lokale Adresse im Vereinsheim
  function transferFlow(code, mode = 'transfer') {
    trMode = mode;
    $('lockSheet').classList.remove('show');
    $('trCode').value = code ? fmtCode(code) : '';
    trField(Boolean(code));
    $('trText').textContent = mode === 'handover' ? 'Du öffnest die App über die lokale Adresse im Vereinsheim. Gib einmal deine PIN ein – danach merkt sich der Browser die Freischaltung auch hier.' : code ? 'Gib deine PIN ein, um die Freischaltung in diese App zu übernehmen.' : 'Den Übernahme-Code findest du auf der Seite in Safari, auf der du freigeschaltet hast. Dazu deine PIN.';
    $('trErr').textContent = ''; $('trPin').value = '';
    $('trSheet').classList.add('show');
    setTimeout(() => (code ? $('trPin') : $('trCode'))?.focus(), 80);
  }
  /* Sprache: folgt dem Handy (falls vorhanden), sonst dem Verein – hier frei wählbar */
  (function langUi() {
    const L = window.CWI18N; if (!L || !L.langs || L.langs.length < 2) return;
    const cur = L.chosen();
    $('langList').innerHTML = [['', L.T('Automatisch')], ...L.langs.map(x => [x.code, x.name])].map(([c, n]) => `<button type="button" class="vh-lang${c === cur ? ' on' : ''}" data-lang="${esc(c)}"${c ? ' translate="no"' : ''}>${esc(n)}</button>`).join('');
    langName = (L.langs.find(x => x.code === L.lang) || { name: L.lang }).name;
    openLang = () => $('langSheet').classList.add('show');
    $('langNo').onclick = () => $('langSheet').classList.remove('show');
    $('langList').onclick = e => { const b = e.target.closest('[data-lang]'); if (!b) return; if (b.dataset.lang === cur) { $('langSheet').classList.remove('show'); return; } L.setLang(b.dataset.lang); };
  })();
  $('lockCode').onclick = () => transferFlow('');
  $('trNo').onclick = () => { $('trSheet').classList.remove('show'); lock(); };
  $('trPaste').onclick = async () => {
    try { const c = (await navigator.clipboard.readText()).toUpperCase().replace(/[^A-Z0-9]/g, ''); if (c.length === 10) { $('trCode').value = fmtCode(c); $('trPin').focus(); return; } } catch (e) { /* Zwischenablage gesperrt: von Hand eintippen */ }
    $('trCode').focus();
  };
  $('trPin').addEventListener('keydown', e => { if (e.key === 'Enter') $('trOk').click(); });
  $('trOk').onclick = async () => {
    const code = $('trCode').value.toUpperCase().replace(/[^A-Z0-9]/g, ''), pin = $('trPin').value.trim();
    if (code.length !== 10) { $('trErr').textContent = 'Der Code hat 10 Zeichen.'; return; }
    if (!/^\d{4,8}$/.test(pin)) { $('trErr').textContent = 'Bitte deine PIN eingeben.'; return; }
    $('trErr').textContent = 'Übernehme …';
    try {
      const r = await call(trMode === 'handover' ? 'handover/redeem' : 'transfer/redeem', 'POST', { code, pin });
      store.set('va_geraet', r.device);
      if (dev() !== r.device) { $('trErr').textContent = 'Diese App kann nichts speichern – bitte in den Einstellungen prüfen.'; return; }
      sess.set(pin);
      history.replaceState(null, '', location.pathname + location.search);
      $('trSheet').classList.remove('show');
      toast(trMode === 'handover' ? 'Lokal verbunden – du bist im Vereinsheim.' : 'Freigeschaltet – willkommen!', false, 4000);
      start().catch(e => toast(e.message, true));
    } catch (e) { $('trErr').textContent = e.message; if (e.data && e.data.badCode) trField(false); }
  };

  /* ---------- Einladung per QR-Code, Link aus der E-Mail oder Brief ---------- */
  let inviteToken = '', inviteInfo = {}, skipSms = false;
  /** Hinweis zur gestaffelten Freischaltung aus den tatsächlich betroffenen Bereichen (ohne Liste allgemein) */
  const wlanNote = (areas, list = (areas || []).join(', ')) => list ? `Einige Bereiche (${list}) schalten sich erst frei, sobald du die App einmal im Vereins-WLAN öffnest.` : 'Einige Bereiche schalten sich erst frei, sobald du die App einmal im Vereins-WLAN öffnest.';
  async function pair(t) {
    inviteToken = t; skipSms = false;
    history.replaceState(null, '', location.pathname + location.search);   // Einladung nicht in Lesezeichen/Verlauf behalten
    try {
      const p = await call('invite?t=' + encodeURIComponent(t));
      inviteInfo = p;
      $('pairTitle').textContent = `Hallo ${p.member}`;
      // von unterwegs mit hinterlegter Handynummer: zweiter Faktor per SMS
      $('pairSms').classList.toggle('hidden', !p.sms);
      $('pairPhone').textContent = p.phone || '';
      $('pairOtp').classList.add('hidden'); $('pairOtp').value = '';
      $('pairSkip').classList.add('hidden');
      $('pairNote').textContent = wlanNote(p.stagedAreas);
      $('pairNote').classList.toggle('hidden', !p.staged);
      // eine PIN für alles: wer im Verkauf schon eine hat, gibt sie ein – sonst neue festlegen (gilt dann auch am Tablet)
      $('pairText').textContent = p.hasPin ? `${p.sms ? 'Dann gib' : 'Gib'} deine persönliche PIN ein. Vergessen? Der Vorstand setzt sie zurück.`
        : `${p.sms ? 'Dann legst du' : 'Lege'} deine persönliche PIN fest (4–6 Ziffern). Sie gilt auch im Verkauf am Tablet.`;
      $('pair2').classList.toggle('hidden', Boolean(p.hasPin));
      $('pair1').maxLength = $('pair2').maxLength = p.hasPin ? 8 : 6; $('pair1').placeholder = p.hasPin ? 'Deine PIN' : 'PIN'; $('pair1').value = ''; $('pair2').value = '';
      $('pairErr').textContent = '';
      $('pairSheet').classList.add('show');
      setTimeout(() => (p.sms ? $('pairSmsGo') : $('pair1'))?.focus(), 80);
    } catch (e) {
      if (dev()) { if (e.data && e.data.used) toast('Dieses Handy ist schon freigeschaltet.'); else toast(e.message, true, 6000); start().catch(err => toast(err.message, true)); } else lock(e.message);
    }
  }
  $('pairSmsGo').onclick = async () => {
    $('pairErr').textContent = 'Sende SMS …'; $('pairSmsGo').disabled = true;
    try {
      const r = await call('invite/sms', 'POST', { t: inviteToken });
      $('pairErr').textContent = '';
      $('pairOtp').classList.remove('hidden'); $('pairOtp').focus();
      $('pairSmsGo').textContent = 'Neuen Code senden';
      toast(`Code an ${r.phone} geschickt – gilt ${r.minutes} Minuten.`, false, 4000);
      setTimeout(() => { if ($('pairSmsGo')) $('pairSmsGo').disabled = false; }, 60000);
    } catch (e) {
      $('pairErr').textContent = e.message; $('pairSmsGo').disabled = false;
      if (e.data && e.data.smsFailed) $('pairSkip').classList.remove('hidden');
    }
  };
  $('pairSkip').onclick = () => {
    skipSms = true;
    $('pairSms').classList.add('hidden'); $('pairSkip').classList.add('hidden');
    $('pairNote').classList.remove('hidden'); $('pairErr').textContent = '';
    $('pair1').focus();
  };
  $('pairOk').onclick = async () => {
    const a = $('pair1').value.trim(), b = $('pair2').value.trim(), otp = $('pairOtp').value.trim();
    if (inviteInfo.sms && !skipSms && !/^\d{6}$/.test(otp)) { $('pairErr').textContent = $('pairOtp').classList.contains('hidden') ? 'Bitte zuerst den Code per SMS anfordern' : 'Bitte die 6 Ziffern aus der SMS eingeben'; return; }
    if (inviteInfo.hasPin ? !/^\d{4,8}$/.test(a) : !/^\d{4,6}$/.test(a)) { $('pairErr').textContent = inviteInfo.hasPin ? 'Bitte deine PIN eingeben' : 'Bitte 4 bis 6 Ziffern'; return; }
    if (!inviteInfo.hasPin && a !== b) { $('pairErr').textContent = 'Die beiden Eingaben stimmen nicht überein'; $('pair2').value = ''; return; }
    $('pairErr').textContent = 'Schalte frei …';
    try {
      const r = await call('pair', 'POST', { t: inviteToken, pin: a, ...(inviteInfo.sms && !skipSms ? { otp } : {}), ...(skipSms ? { skipSms: true } : {}) });
      store.set('va_geraet', r.device);
      if (dev() !== r.device) { $('pairErr').textContent = 'Der Browser speichert nichts (privater Modus?) – bitte normal öffnen.'; return; }
      sess.set(a); store.set('va_pinneu', inviteInfo.hasPin ? '' : '1');   // PIN gerade vergeben → Schritt ③ sagt es
      $('pairSheet').classList.remove('show');
      toast(r.staged ? `Freigeschaltet. ${wlanNote(r.stagedAreas)}` : /Android/.test(navigator.userAgent) ? 'Freigeschaltet – wie du die App installierst, steht jetzt unter „Für mich“.' : /iPhone|iPad/.test(navigator.userAgent) ? 'Freigeschaltet – lege die Seite jetzt auf den Home-Bildschirm.' : 'Freigeschaltet.', false, 6000);
      start().then(prepareTransfer).catch(e => toast(e.message, true));
    } catch (e) {
      $('pairErr').textContent = e.message;
      if (e.data && e.data.pinWrong) { $('pair1').value = ''; $('pair1').focus(); }
      if (e.data && e.data.otp) { $('pairOtp').value = ''; $('pairOtp').classList.remove('hidden'); $('pairOtp').focus(); }
    }
  };
  $('pairOtp').addEventListener('keydown', e => { if (e.key === 'Enter') $('pair1').focus(); });
  $('pair2').addEventListener('keydown', e => { if (e.key === 'Enter') $('pairOk').click(); });
  $('pair1').addEventListener('keydown', e => { if (e.key === 'Enter') { if (inviteInfo.hasPin) $('pairOk').click(); else $('pair2').focus(); } });

  // Logo
  const lg = $('logo'); lg.onload = () => $('logoBox').classList.remove('hidden'); lg.src = 'logo';

  window.addEventListener('load', () => {
    const m = location.hash.match(/[#&]i=([A-Za-z0-9_-]{10,60})/);
    if (m) { call('me').then(x => { $('club').textContent = x.club; }).catch(() => {}); pair(m[1]); return; }
    const k = location.hash.match(/[#&]k=([A-Z2-9]{10})/);
    const h = location.hash.match(/[#&]h=([A-Z2-9]{10})/);
    (async () => {
      // lokale Adresse per Übergabecode (aus der öffentlichen App im Vereinsheim): kennt dieser Speicher das Gerät schon, einfach starten
      if (h) {
        history.replaceState(null, '', location.pathname + location.search);
        let ok = false;
        if (dev()) { try { ok = Boolean((await call('me')).member); } catch (e) { ok = false; } }
        if (!ok) { call('me').then(x => { $('club').textContent = x.club; }).catch(() => {}); transferFlow(h[1], 'handover'); return; }
      }
      // Startadresse mit Übernahme-Code: ist dieses Gerät schon freigeschaltet, einfach starten – sonst PIN abfragen und übernehmen
      if (k) {
        let ok = false;
        if (dev()) { try { ok = Boolean((await call('me')).member); } catch (e) { ok = false; } }
        if (!ok) { call('me').then(x => { $('club').textContent = x.club; }).catch(() => {}); transferFlow(k[1]); return; }
      }
      await start();
      if (me && me.member) prepareTransfer();
    })().catch(e => { if (!e.device) toast('Keine Verbindung zum Server', true); });
  });
})();

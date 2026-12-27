'use strict';
/* Bereich „Dienste“ in der Mitglieder-App (Modul Helferdienste): Dienstpläne mit Schichten, Termine, eigene Arbeitsstunden, Stunden melden; Reiter „Termine“ mit Zu- und Absage */
(() => {
  if (!document.getElementById('dsStyle')) {
    const s = document.createElement('style'); s.id = 'dsStyle';
    s.textContent = `
      .ds-sh { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 12px 0; border-top: 1px solid var(--line); }
      h3 + .ds-sh, .vh-lead + .ds-sh, .vh-seg + .ds-sh { border-top: 0; padding-top: 2px; } .ds-sh:last-child { padding-bottom: 0; } .ds-sh.me { box-shadow: inset 3px 0 0 var(--brand); padding-left: 10px; margin-left: -10px; }
      .ds-t { width: 48px; font-family: var(--num); font-size: 14px; font-weight: 600; font-variant-numeric: tabular-nums; line-height: 1.25; text-align: center; }
      .ds-sh strong { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 15px; line-height: 1.3; } .ds-sh strong > span[translate] { min-width: 0; overflow-wrap: anywhere; -webkit-hyphens: auto; hyphens: auto; }   /* lange Wörter („Frühjahrsinstandsetzung“) trennen statt in den Knopf zu laufen (3.101) */
      .ds-sh small { display: block; color: var(--muted); font-size: 12.5px; margin-top: 3px; line-height: 1.35; }
      .ds-ans { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 12px; } .ds-tm .vh-lead { margin: 8px 0 0; } .ds-tm h3 { align-items: center; }
      .ds-ical { display: inline-flex; align-items: center; min-height: 32px; margin-top: 2px; font-size: 13px; font-weight: 700; color: var(--brand-ink); text-decoration: underline; }
      .ds-br { margin-top: 10px; } .ds-br h4 { margin: 0 0 6px; font-size: 13px; font-weight: 700; color: var(--muted); }
      .ds-br .vh-tx strong, .ds-br .vh-tx small { overflow: visible; overflow-wrap: anywhere; -webkit-hyphens: auto; hyphens: auto; } .ds-br .vh-chip { flex: none; }   /* lange Posten und Mitbringtexte umbrechen statt abschneiden */
      .ds-grow { min-height: 48px; padding: 12px 14px; line-height: 1.4; resize: none; overflow: hidden; font: inherit; font-size: 16px; display: block; }   /* „Was genau?“ wächst mit, statt langen Text abzuschneiden */
      .ds-faces { display: flex; gap: 4px; margin: 5px 0 0 2px; } .ds-faces img { width: 24px; height: 24px; border-radius: 50%; object-fit: cover; border: 2px solid var(--card); }`;
    document.head.appendChild(s);
  }
  const HF = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 });
  const hh = m => `${HF.format((m || 0) / 60)} h`;
  const { euro } = VA;
  const deD = d => (d ? new Date(d + 'T12:00:00').toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');   // „de-DE“ wird je Sprache getauscht (i18n-dom.js)
  const ST = { offen: ['a', 'wird geprüft'], bestaetigt: ['g', 'bestätigt'], abgelehnt: ['', 'abgelehnt'], laeuft: ['', 'läuft'] };
  const WDS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'], WDL = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
  const wd = (d, long) => T((long ? WDL : WDS)[new Date(d + 'T12:00:00').getDay()]);   // Wochentage über die Übersetzung (Mo → Mon)
  const when = e => (e.start ? (e.end ? `${e.start}–${e.end}` : `ab ${e.start}`) : 'ganztags');
  const short = n => CWNames.shortName(n);

  window.VA.registerSection({
    id: 'arbeitseinsatz',
    render(el, ctx) {
      const { esc } = ctx;
      const { open: sheet, close } = VA.sheet('dsSheet');
      ctx.onLeave(close);
      let d_contact = '';
      const sel = {};   // gewählter Tag je Dienstplan
      let tab = /^(termin|kalender)/.test(ctx.focus || '') ? 'termine' : ctx.focus === 'aufgaben' ? 'aufgaben' : 'dienste';   // Reiter „Dienste“ | „Termine“ | „Aufgaben“ (aus „Für mich“: gleich dorthin)
      let focus = ctx.focus || '';   // aus „Für mich“ („frei“): zum ersten freien Dienst scrollen (nur beim ersten Laden)
      async function load() {
        let d; try { d = await ctx.api('me'); } catch (e) { el.innerHTML = `<div class="vh-empty">${esc(e.message)}</div>`; return; }
        window.__dsToday = d.today; d_contact = d.contact;
        const kal = d.kalender || [];
        const tasks = d.aufgaben || [];
        if (tab === 'termine' && !d.termine.length && !kal.length) tab = 'dienste';
        if (tab === 'aufgaben' && !tasks.length) tab = 'dienste';
        const pct = d.target ? Math.min(100, Math.round(d.done / d.target * 100)) : 100;
        const miss = Math.max(0, d.target - d.done);
        // Solange Stunden fehlen, steht das Offene im Vordergrund; danach kein Zielstrich („Geschafft“), nur Dank – die Dienste rücken nach oben
        const met = Boolean(d.target) && !miss;   // d.hours === false: Verein nutzt keine Arbeitsstunden – kein Kasten, kein Soll
        const hours = d.hours === false ? '' : `<div class="vh-card"><h3>Arbeitsstunden ${esc(d.year)}${d.family ? '<span class="vh-chip">Familie</span>' : ''}</h3>
            ${!d.target ? `<p class="vh-lead">Für dich ist kein Soll hinterlegt${d.mine && d.mine.why ? ` (${esc(d.mine.why)})` : ''}. Mithelfen ist trotzdem willkommen!</p>`
              : miss ? `<div class="vh-big"><b>${hh(miss)}</b><span>noch offen</span></div><div class="vh-prog"><i style="width:${pct}%"></i></div>
              <p class="vh-lead">${d.rate_cents ? T('{0} von {1} geleistet – bitte bis {2}, danach {3} je fehlender Stunde.', [hh(d.done), hh(d.target), deD(d.to), euro(d.rate_cents)]) : T('{0} von {1} geleistet – bitte bis {2}.', [hh(d.done), hh(d.target), deD(d.to)])}${d.open ? ' ' + T('{0} werden noch geprüft.', [hh(d.open)]) : ''}</p>`
              : `<div class="vh-big"><b>${hh(d.done)}</b><span>geleistet – danke!</span></div>
              ${d.open ? `<p class="vh-lead" style="margin-top:8px">${T('{0} werden noch geprüft.', [hh(d.open)])}</p>` : ''}`}
            ${d.text ? `<p class="vh-lead" style="margin-top:8px" translate="no">${esc(d.text)}</p>` : ''}
            ${d.report ? '<div class="ds-ans" style="grid-template-columns:1fr"><button class="vh-btn sm sec" id="dsRep">Stunden melden</button></div>' : ''}</div>`;
        const duties = `${mineHtml(d)}${d.plans.map(planHtml).join('')}
          ${d.events.length || !d.plans.length ? `<div class="vh-card"><h3>${d.plans.length ? 'Weitere Termine' : 'Termine'}</h3>${d.events.length ? d.events.map(e => shiftHtml(e, true)).join('') : '<p class="vh-none">Gerade keine Termine geplant.</p>'}</div>` : ''}`;
        const openT = d.termine.filter(t => !t.answer && t.can).length;
        const openA = tasks.filter(x => x.status === 'offen').length;
        const tabs = [['dienste', 'Dienste'], ...(d.termine.length || kal.length ? [['termine', `Termine${openT ? ` (${openT})` : ''}`]] : []), ...(tasks.length ? [['aufgaben', `Aufgaben${openA ? ` (${openA})` : ''}`]] : [])];
        const seg = tabs.length > 1 ? `<div class="vh-seg">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}">${l}</button>`).join('')}</div>` : '';
        el.innerHTML = tab === 'aufgaben' ? seg + tasks.map(taskHtml).join('') : tab === 'termine' ? seg + d.termine.map(termHtml).join('') + kalHtml(kal) : `${seg}${met ? duties + hours : hours + duties}
          ${d.hours === false ? '' : `<div class="vh-card"><h3>Meine Stunden</h3><div class="vh-rows">${d.entries.length ? d.entries.map(x => `<div><span><span translate="no">${esc(x.text || '')}</span><small>${deD(x.date)}${d.family ? ' · ' + esc(x.name) : ''} <span class="vh-chip ${(ST[x.status] || [''])[0]}">${esc((ST[x.status] || ['', x.status])[1])}</span>${x.reason ? ' ' + esc(x.reason) : ''}</small></span><b class="num">${x.minutes ? hh(x.minutes) : '–'}</b></div>`).join('') : '<p class="vh-none">Noch keine Stunden in diesem Jahr.</p>'}</div></div>`}`;
        el.querySelectorAll('[data-tab]').forEach(b => { b.onclick = () => { tab = b.dataset.tab; load(); }; });
        el.querySelectorAll('[data-ans]').forEach(b => { b.onclick = () => answer(d.termine.find(x => x.id === +b.dataset.t), b.dataset.ans); });
        el.querySelectorAll('[data-tk-done]').forEach(b => { b.onclick = () => taskDone(tasks.find(x => x.id === +b.dataset.tkDone), false); });
        el.querySelectorAll('[data-tk-undo]').forEach(b => { b.onclick = () => taskDone(tasks.find(x => x.id === +b.dataset.tkUndo), true); });
        el.querySelectorAll('[data-tk-ret]').forEach(b => { b.onclick = () => taskReturn(tasks.find(x => x.id === +b.dataset.tkRet)); });
        const all = [...d.events, ...d.plans.flatMap(p => p.shifts)];
        el.querySelectorAll('[data-ev]').forEach(b => { b.onclick = async () => {
          const e = all.find(x => x.id === +b.dataset.ev);
          if (b.dataset.on === '1') return leave(e, d);
          try { await ctx.api('signup', 'POST', { event_id: e.id }); ctx.toast('Eingetragen – danke! Du bekommst am Vortag eine Erinnerung.'); load(); } catch (x) { ctx.toast(x.message, true); }
        }; });
        el.querySelectorAll('[data-pd]').forEach(b => { b.onclick = () => { sel[b.dataset.pl] = b.dataset.pd; load(); }; });
        const rep = document.getElementById('dsRep'); if (rep) rep.onclick = () => report(d);
        if (focus === 'frei') { const f = el.querySelector('[data-ev][data-on="0"]:not([disabled])'); if (f) f.closest('.ds-sh').scrollIntoView({ block: 'center' }); }
        el.querySelectorAll('[data-kal]').forEach(b => { b.onclick = () => kalSheet(kal[+b.dataset.kal]); });
        if (focus === 'kalender' && tab === 'termine') { const f = document.getElementById('dsKal'); if (f) f.scrollIntoView({ block: 'start' }); }
        if (/^termin:\d+$/.test(focus) && tab === 'termine') { const f = el.querySelector(`[data-t="${focus.slice(7)}"]`); if (f) f.closest('.ds-tm').scrollIntoView({ block: 'center' }); }
        focus = '';
      }
      /* Vereinskalender (Termine der Homepage, nur lesen): Datum, Zeit, Ort – Antippen zeigt die Beschreibung */
      const kalWhen = e => (e.end_date && e.end_date !== e.date ? `${wd(e.date)} ${deD(e.date).slice(0, 6)}${e.start ? ' ' + e.start : ''} – ${wd(e.end_date)} ${deD(e.end_date).slice(0, 6)}${e.end ? ' ' + e.end : ''}` : `${wd(e.date)} ${deD(e.date).slice(0, 6)}${e.start ? ` · ${e.start}${e.end ? '–' + e.end : ''} Uhr` : ' · ganztags'}`);
      function kalHtml(kal) {
        if (!kal.length) return '';
        return `<div class="vh-card" id="dsKal"><h3>Vereinskalender</h3><div class="vh-rows">${kal.map((e, i) => `<button type="button" class="vh-fm" data-kal="${i}"><span class="vh-date"><b>${esc(e.date.slice(8, 10))}.${esc(e.date.slice(5, 7))}.</b><span>${esc(wd(e.date))}</span></span>
          <span class="vh-tx"><strong translate="no">${esc(e.title)}</strong><small>${esc(kalWhen(e))}${e.place ? ` · <span translate="no">${esc(String(e.place).split(',')[0])}</span>` : ''}</small></span></button>`).join('')}</div></div>`;
      }
      function kalSheet(e) {
        if (!e) return;
        const sh = sheet();
        sh.innerHTML = `<div class="vh-box"><h2 translate="no">${esc(e.title)}</h2><p>${esc(kalWhen(e))}</p>${e.place ? `<p translate="no">${esc(e.place)}</p>` : ''}${e.note ? `<p translate="no" style="white-space:pre-line;text-align:left">${esc(e.note)}</p>` : ''}
          <p class="vh-note" style="text-align:left;margin:10px 0 0">Aus dem Kalender der Homepage.</p><div class="vh-row" style="margin-top:12px"><button class="no" id="dsKalOk">Schließen</button>${e.ics ? `<a class="ok" id="dsKalIcs" href="${esc(e.ics)}">In den Kalender</a>` : ''}</div></div>`;
        sh.classList.add('show'); sh.querySelector('#dsKalOk').onclick = close;
        const ic = sh.querySelector('#dsKalIcs'); if (ic) ic.addEventListener('click', () => setTimeout(close, 400));
      }
      function termHtml(t) {
        const chip = t.answer === 'ja' ? `<span class="vh-chip g">${t.persons > 1 ? esc(T('du kommst ({0} Personen)', [t.persons])) : 'du kommst'}</span>` : t.answer === 'nein' ? '<span class="vh-chip">du kommst nicht</span>' : t.can ? '<span class="vh-chip a">Antwort fehlt</span>' : '';
        // „Zahl der Zusagen zeigen“ aus: persons_total fehlt – bei Höchstzahl bleibt „noch n Plätze frei“ bzw. „ausgebucht“
        const frei = t.free == null ? null : Math.max(0, t.free - (t.answer === 'ja' ? t.persons : 0));   // t.free zählt die eigenen Personen als frei (Obergrenze beim Ändern) – angezeigt wird, was andere noch haben
        const freeTxt = frei == null ? '' : frei === 0 ? 'ausgebucht' : frei === 1 ? 'noch 1 Platz frei' : T('noch {0} Plätze frei', [frei]);
        const count = [!t.persons_total ? '' : t.persons_total === 1 ? 'bisher 1 Person zugesagt' : T('bisher {0} Personen zugesagt', [t.persons_total]), freeTxt].filter(Boolean).join(' · ');
        /* Mitbringliste ohne Namen: je Posten, was schon kommt, und wie viele noch gesucht sind – Doppeltes fällt so auf */
        const items = p => { const named = p.items.filter(Boolean), rest = p.items.length - named.length; return [named.join(', '), rest ? T(rest === 1 ? '1 ohne nähere Angabe' : '{0} ohne nähere Angabe', [rest]) : ''].filter(Boolean).join(' · '); };
        const bring = t.bring && t.bring.length ? `<div class="ds-br"><h4>Mitbringliste</h4><div class="vh-rows">${t.bring.map(p => `<div><span class="vh-tx"><strong translate="no">${esc(p.label)}</strong>${p.items.length ? `<small translate="no">${esc(items(p))}</small>` : ''}</span>${p.taken >= p.need ? '<span class="vh-chip g">vollständig</span>' : `<span class="vh-chip a">${esc(`noch ${p.need - p.taken} gesucht`)}</span>`}</div>`).join('')}</div></div>` : '';
        /* Eigene Zusage sichtbar (auch nach Fristende): Personenzahl und gewählter Posten der Mitbringliste – nur, was gesetzt ist */
        const bp = t.my_bring && t.bring ? t.bring.find(p => p.id === t.my_bring) : null;
        const mineTxt = t.answer !== 'ja' ? '' : [t.persons === 1 ? T('Du kommst allein') : T('Du kommst mit {0} Personen', [t.persons]), bp ? (t.my_bring_text ? T('bringst {0} mit: {1}', [bp.label, t.my_bring_text]) : T('bringst {0} mit', [bp.label])) : ''].filter(Boolean).join(' · ');
        return `<div class="vh-card ds-tm"><h3><span translate="no">${esc(t.title)}</span>${chip}</h3>
          <div class="ds-sh" style="border-top:0;padding:2px 0 0"><span class="vh-date"><b>${t.date.slice(8, 10)}.${t.date.slice(5, 7)}.</b><span>${wd(t.date)}</span></span>
            <div style="min-width:0"><strong>${esc(`${wd(t.date, true)}, ${deD(t.date)}`)}</strong><small>${esc([when(t), t.place].filter(Boolean).join(' · '))}</small>${t.note ? `<small translate="no">${esc(t.note)}</small>` : ''}</div><span></span></div>
          ${count ? `<p class="vh-lead">${esc(count)}</p>` : ''}${bring}
          ${mineTxt ? `<p class="vh-lead ds-mine">${esc(mineTxt)}</p>` : ''}
          ${t.can ? `${t.deadline ? `<p class="vh-lead">Antwort bis ${deD(t.deadline)}</p>` : ''}<div class="ds-ans"><button class="vh-btn sm${t.answer === 'ja' ? '' : ' sec'}" data-t="${t.id}" data-ans="ja">${t.answer === 'ja' ? 'Zusage ändern' : t.answer === 'nein' ? 'Doch kommen' : 'Ich komme'}</button><button class="vh-btn sm${t.answer === 'nein' ? '' : ' sec'}" data-t="${t.id}" data-ans="nein">${t.answer === 'nein' ? 'Ich komme nicht ✓' : 'Ich komme nicht'}</button></div>`
            : `<p class="vh-lead">Die Antwortfrist ist abgelaufen${t.answer ? '' : ' – du hast nicht geantwortet'}. Änderungen bitte über ${d_contact ? esc(d_contact) : 'den Verein'}.</p>`}
          ${t.ics && t.answer !== 'nein' ? `<div class="ds-ans" style="grid-template-columns:1fr"><a class="vh-btn sm sec" href="${esc(t.ics)}">In den Kalender</a></div>` : ''}</div>`;
      }
      /* Aufgaben (vom Vorstand zugeteilt): nur die eigenen – abhaken, wieder öffnen oder zurückgeben */
      function taskHtml(t) {
        const open = t.status === 'offen';
        return `<div class="vh-card ds-tk" data-tk="${t.id}"><h3><span translate="no" id="dstk${t.id}">${esc(t.title)}</span>${open ? `<span class="vh-chip ${t.overdue ? 'a' : ''}">${esc(t.chip)}</span>` : '<span class="vh-chip g">erledigt</span>'}</h3>
          <p class="vh-lead">${esc(open ? `Frist: ${wd(t.due, true)}, ${deD(t.due)}` : `Erledigt am ${deD((t.done_at || '').slice(0, 10))}`)}</p>
          ${t.note ? `<p class="vh-lead" translate="no" style="white-space:pre-line">${esc(t.note)}</p>` : ''}${t.feedback ? `<p class="vh-lead">Rückmeldung: <span translate="no">${esc(t.feedback)}</span></p>` : ''}
          ${open ? `<div class="ds-ans"><button class="vh-btn sm" data-tk-done="${t.id}" aria-label="${esc(T('Als erledigt markieren'))}" aria-describedby="dstk${t.id}">Erledigt</button><button class="vh-btn sm sec" data-tk-ret="${t.id}">Zurückgeben</button></div>`
            : `<div class="ds-ans" style="grid-template-columns:1fr"><button class="vh-btn sm sec" data-tk-undo="${t.id}">Wieder öffnen</button></div>`}</div>`;
      }
      function taskDone(t, undo) {
        const card = el.querySelector(`.ds-tk[data-tk="${t.id}"]`);
        return ctx.optimistic(() => {
          if (!card) return;
          const ch = card.querySelector('h3 .vh-chip'); if (ch) { ch.className = undo ? 'vh-chip' : 'vh-chip g'; ch.textContent = undo ? t.chip : 'erledigt'; }
          card.querySelectorAll('button').forEach(b => { b.disabled = true; });
        }, load, () => (kette = kette.catch(() => {}).then(async () => { await ctx.api('tasks/done', 'POST', { id: t.id, undo }); ctx.toast(undo ? 'Wieder offen.' : 'Erledigt – danke!'); load(); })));
      }
      function taskReturn(t) {
        const sh = sheet();
        sh.innerHTML = `<div class="vh-box"><h2>Aufgabe zurückgeben?</h2><p><span translate="no">${esc(t.title)}</span><br>Die Aufgabe geht zurück an den Vorstand und wird neu verteilt.</p>
          <label>Rückmeldung (freiwillig)</label><input class="vh-input" id="dsRt" maxlength="140" placeholder="z. B. Ich bin im Urlaub"><div class="vh-err" id="dsE"></div>
          <div class="vh-row"><button class="no" id="dsNo">Doch behalten</button><button class="ok" id="dsOk">Zurückgeben</button></div></div>`;
        sh.classList.add('show');
        sh.querySelector('#dsNo').onclick = close;
        sh.querySelector('#dsOk').onclick = async () => {
          try { await ctx.api('tasks/return', 'POST', { id: t.id, feedback: sh.querySelector('#dsRt').value }); close(); ctx.toast('Zurückgegeben.'); load(); } catch (e) { sh.querySelector('#dsE').textContent = e.message; }
        };
      }
      function answer(t, a) {
        const absagen = () => post(t, { event_id: t.id, answer: 'nein', note: t.my_note }, 'Abgesagt – danke für die Antwort.');
        const sh = a === 'nein' && !(t.answer === 'ja' && (t.persons > 1 || t.my_bring)) ? null : sheet();
        if (!sh) return absagen();
        if (a === 'nein') {   // Personenzahl und Mitbringsel gehen mit der Absage verloren – vorher sagen
          const bp = t.my_bring && t.bring ? t.bring.find(p => p.id === t.my_bring) : null;
          sh.innerHTML = `<div class="vh-box"><h2>Doch nicht kommen?</h2><p><span translate="no">${esc(t.title)}</span> · ${wd(t.date, true)}, ${deD(t.date)}</p>
            <p>${esc([t.persons > 1 ? T('Die Absage gilt für alle {0} Personen.', [t.persons]) : '', bp ? T('„{0}“ auf der Mitbringliste wird wieder frei.', [bp.label]) : ''].filter(Boolean).join(' '))}</p>
            <div class="vh-row"><button class="no" id="dsNo">Zurück</button><button class="ok" id="dsOk">Absagen</button></div></div>`;
          sh.classList.add('show'); sh.querySelector('#dsNo').onclick = close; sh.querySelector('#dsOk').onclick = absagen;
          return;
        }
        sh.innerHTML = `<div class="vh-box"><h2>${t.answer === 'ja' ? 'Zusage ändern' : 'Ich komme'}</h2><p><span translate="no">${esc(t.title)}</span> · ${wd(t.date, true)}, ${deD(t.date)}</p>
          <label>Wie viele Personen kommen? (mit dir)</label><input class="vh-input" id="dsP" type="number" inputmode="numeric" min="1" max="10" value="${t.persons || 1}">
          ${t.bring && t.bring.length ? `<label for="dsB">Ich bringe mit (freiwillig)</label><select class="vh-select" id="dsB"><option value="">nichts</option>${t.bring.map(p => { const full = p.taken >= p.need && p.id !== t.my_bring;
            return `<option value="${p.id}" ${p.id === t.my_bring ? 'selected' : ''} ${full ? 'disabled' : 'translate="no"'}>${esc(full ? T('{0} (vollständig)', [p.label]) : p.label)}</option>`; }).join('')}</select>
          <div id="dsBW"><label for="dsBT">Was genau? (freiwillig)</label><textarea class="vh-input ds-grow" id="dsBT" rows="1" maxlength="60" placeholder="z. B. Nudelsalat">${esc(t.my_bring_text)}</textarea></div>` : ''}
          <label>Anmerkung (freiwillig)</label><input class="vh-input" id="dsN" maxlength="100" value="${esc(t.my_note)}" placeholder="z. B. Vegetarier dabei"><div class="vh-err" id="dsE"></div>
          <div class="vh-row"><button class="no" id="dsNo">Abbrechen</button><button class="ok" id="dsOk">${t.answer === 'ja' ? 'Speichern' : 'Zusagen'}</button></div></div>`;
        sh.classList.add('show');
        sh.querySelector('#dsNo').onclick = close;
        const bs = sh.querySelector('#dsB'), bw = sh.querySelector('#dsBW');
        if (bs) { const tx = sh.querySelector('#dsBT'), grow = () => { tx.value = tx.value.replace(/\s*\n\s*/g, ' '); tx.style.height = 'auto'; tx.style.height = tx.scrollHeight + 'px'; }, paint = () => { bw.style.display = bs.value ? '' : 'none'; grow(); }; paint(); tx.oninput = grow;
          bs.onchange = () => { tx.value = +bs.value === t.my_bring ? t.my_bring_text : ''; paint(); }; }   // anderer Posten: der alte Text („Nudelsalat“) gehört nicht dazu
        sh.querySelector('#dsOk').onclick = () => post(t, { event_id: t.id, answer: 'ja', persons: sh.querySelector('#dsP').value, note: sh.querySelector('#dsN').value,
          ...(bs ? { bring_id: bs.value || null, bring_text: bs.value ? sh.querySelector('#dsBT').value : '' } : {}) }, 'Zugesagt – danke!');
      }
      /* Zu-/Absage: Anzeige sofort umschalten, bei Fehler zurück (neu laden) und Meldung – ctx.optimistic */
      let kette = Promise.resolve();   // schnelles Doppeltippen: Antworten gehen nacheinander ab, die letzte gilt
      function post(t, body, msg) {
        const b = document.querySelector(`.ds-tm [data-t="${t.id}"]`), card = b && b.closest('.ds-tm'), ja = body.answer === 'ja';
        return ctx.optimistic(() => {
          close();
          if (!card) return;
          const ch = card.querySelector('h3 .vh-chip'); if (ch) { ch.className = ja ? 'vh-chip g' : 'vh-chip'; ch.textContent = ja ? 'du kommst' : 'du kommst nicht'; }
          card.querySelectorAll('[data-ans]').forEach(x => x.classList.toggle('sec', x.dataset.ans !== body.answer));
        }, load, () => (kette = kette.catch(() => {}).then(async () => { await ctx.api('answer', 'POST', body); ctx.toast(msg); load(); })));
      }
      function shiftHtml(e, withDate) {
        const over = e.open === false, full = e.slots && e.taken >= e.slots && !e.mine;
        const st = e.slots ? (e.taken >= e.slots ? ['g', 'voll'] : ['a', `${e.slots - e.taken} frei`]) : ['', `${e.taken} dabei`];
        return `<div class="ds-sh${e.mine ? ' me' : ''}">${withDate ? `<span class="vh-date"><b>${e.date.slice(8, 10)}.${e.date.slice(5, 7)}.</b><span>${wd(e.date)}</span></span>` : `<div class="ds-t">${esc(when(e)).replace('–', '–<br>')}</div>`}
          <div style="min-width:0"><strong><span translate="no">${esc(e.title)}</span><span class="vh-chip ${st[0]}">${esc(st[1])}</span>${e.mine ? '<span class="vh-chip g">du bist dabei</span>' : ''}</strong>${withDate ? `<small>${esc([when(e), e.place].filter(Boolean).join(' · '))}</small>` : ''}
            ${e.faces && e.faces.length ? `<span class="ds-faces">${e.faces.slice(0, 8).map(f => `<img data-auth-src="api/photo/of/${f.id}?u=helfer&v=${esc(f.v)}" alt="">`).join('')}</span>` : ''}${e.helpers.length || e.more ? `<small><span translate="no">${esc(e.helpers.map(short).join(', '))}</span>${e.more ? `${e.helpers.length ? ' ' : ''}<span style="white-space:nowrap">${esc(T(e.helpers.length ? '+ {0} weitere' : '{0} Helfer', [e.more]))}</span>` : ''}</small>` : ''}${e.note ? `<small translate="no">${esc(e.note)}</small>` : ''}${e.ics && !over ? `<a class="ds-ical" href="${esc(e.ics)}">In den Kalender</a>` : ''}</div>
          ${over ? '<button class="vh-btn sm sec" disabled>vorbei</button>' : `<button data-ev="${e.id}" data-on="${e.mine ? 1 : 0}" class="vh-btn sm${e.mine ? ' sec' : ''}" ${full ? 'disabled' : ''}>${e.mine ? 'Austragen' : full ? 'voll' : 'Ich helfe'}</button>`}</div>`;
      }
      function planHtml(p) {
        const days = [...new Set(p.shifts.map(e => e.date))];
        if (!sel[p.id] || !days.includes(sel[p.id])) sel[p.id] = days.find(x => x >= (window.__dsToday || '')) || days[0];
        const sh = p.shifts.filter(e => e.date === sel[p.id]);
        return `<div class="vh-card"><h3 style="margin-bottom:2px" translate="no">${esc(p.title)}</h3><p class="vh-lead">${esc([p.from_date === p.to_date ? `${wd(p.from_date, true)}, ${deD(p.from_date)}` : `${deD(p.from_date)} – ${deD(p.to_date)}`, p.place].filter(Boolean).join(' · '))}</p>
          ${p.note ? `<p class="vh-lead" style="margin:0 0 8px" translate="no">${esc(p.note)}</p>` : ''}
          ${days.length > 1 ? `<div class="vh-seg">${days.map(x => `<button data-pl="${p.id}" data-pd="${x}" class="${x === sel[p.id] ? 'on' : ''}">${wd(x)} ${+x.slice(8, 10)}.${+x.slice(5, 7)}.</button>`).join('')}</div>` : ''}
          ${sh.length ? sh.map(e => shiftHtml(e, false)).join('') : '<p class="vh-none">Noch keine Schichten.</p>'}</div>`;
      }
      function mineHtml(d) {
        const list = [...d.events.map(e => ({ ...e, plan: null })), ...d.plans.flatMap(p => p.shifts.map(e => ({ ...e, plan: p.title })))].filter(e => e.mine && e.open !== false).sort((a, b) => (a.date + (a.start || '')).localeCompare(b.date + (b.start || '')));
        if (!list.length) return '';
        return `<div class="vh-card"><h3>Meine Dienste</h3><div class="vh-rows">${list.map(e => `<div><span><span translate="no">${esc(e.title)}</span><small>${esc([e.plan, `${wd(e.date, true)}, ${deD(e.date)}`].filter(Boolean).join(' · '))}</small></span><b class="num">${esc(when(e))}</b></div>`).join('')}</div></div>`;
      }
      function leave(e, d) {
        const sh = sheet();
        sh.innerHTML = e.canLeave ? `<div class="vh-box"><h2>Austragen?</h2><p>${esc(e.title)} · ${wd(e.date, true)}, ${deD(e.date)} · ${esc(when(e))}<br>Die Verwaltung bekommt eine kurze Nachricht.</p><div class="vh-err" id="dsE"></div>
            <div class="vh-row"><button class="no" id="dsNo">Doch dabei</button><button class="ok" id="dsOk" style="background:var(--red);border-color:var(--red)">Austragen</button></div></div>`
          : `<div class="vh-box"><h2>Austragen nicht mehr möglich</h2><p>In der App geht das nur bis ${d.cancel_h} Stunden vor Beginn. Bitte melde dich${d.contact ? ` bei <b>${esc(d.contact)}</b>` : ' beim Verein'} – dort wirst du ausgetragen.</p>
            <div class="vh-row"><button class="ok" id="dsNo" style="flex:1">Verstanden</button></div></div>`;
        sh.classList.add('show');
        sh.querySelector('#dsNo').onclick = close;
        if (e.canLeave) sh.querySelector('#dsOk').onclick = async () => { try { await ctx.api('signup', 'POST', { event_id: e.id, remove: true }); close(); ctx.toast('Ausgetragen.'); load(); } catch (x) { sh.querySelector('#dsE').textContent = x.message; } };
      }
      function report(d) {
        const sh = sheet();
        const t = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
        sh.innerHTML = `<div class="vh-box"><h2>Stunden melden</h2><p>Der Vorstand bestätigt die Stunden.</p>
          <label>Datum</label><input class="vh-input" type="date" id="dsD" value="${t}" max="${t}"><label>Dauer in Stunden</label><input class="vh-input" id="dsM" inputmode="decimal" placeholder="z. B. 2,5">
          <label>Was hast du gemacht?</label><input class="vh-input" id="dsT" maxlength="140"><div class="vh-err" id="dsE"></div>
          <div class="vh-row"><button class="no" id="dsNo">Abbrechen</button><button class="ok" id="dsOk">Melden</button></div></div>`;
        sh.classList.add('show');
        sh.querySelector('#dsNo').onclick = close;
        sh.querySelector('#dsOk').onclick = async () => {
          try { await ctx.api('report', 'POST', { date: sh.querySelector('#dsD').value, minutes: Math.round(Number(sh.querySelector('#dsM').value.replace(',', '.')) * 60), text: sh.querySelector('#dsT').value }); close(); ctx.toast('Gemeldet – danke!'); load(); }
          catch (e) { sh.querySelector('#dsE').textContent = e.message; }
        };
        void d;
      }
      el.innerHTML = '<div class="vh-empty">Lade …</div>';
      load();
    },
  });
})();

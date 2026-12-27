'use strict';
/**
 * Geld: Beitragslauf → Forderungen (offene Posten) → SEPA-Einzug (pain.008.001.08) / Rechnung / bar
 *  - Beitragslauf: alle Zeiträume bis zum gewählten Datum, optional mit offenen Getränken und Positionen anderer Module
 *    (z. B. nicht geleistete Arbeitsstunden). Jede Position nur einmal („gebucht bis“, eindeutige Schlüssel).
 *  - Verkaufs-Einzug: jederzeit separat (nur Getränke).
 *  - Einzug: je Zahler eine Lastschrift über alle fälligen offenen Posten; Erst-/Folgelastschrift automatisch.
 *  - Rücklastschrift: Posten wieder offen (+ Gebühr), Einzug verwerfen solange nicht gebucht.
 */
const pdf = require('./pdf');

/** Vorgabe für den Verwendungszweck der Lastschrift (Beiträge & Zahlungen › Einstellungen › Lastschrift) */
const MAX_CENTS = 10000000;   // Obergrenze je Posten (100.000 €) – ein Tippfehler darf nicht in die SEPA-Datei
const ZWECK_VORGABE = 'Mitgliedsbeitrag {Jahr}: {Posten} · Mitgl.-Nr. {Nr}';
function register(sh) {
  const { C, store, sepa, fees, personRow, bankRow, mandateState, one, euro, deD, uname, ar } = sh;
  const { S, today, nowTs } = store;
  const { need, bad, int, rateLimit } = C;
  const admin = C.admin, db = C.db;
  const PF = need('mitglieder_finanzen');
  const isDate = fees.isDate;
  const fachlich = msg => Object.assign(new Error(msg), { fachlich: true });
  const nameKey = (n, k) => C.require('./db').nameKey(n, k);   // Sortierung: Nachname, Vorname
  const lastFirst = (n, k) => C.require('./db').lastFirst(n, k);

  /** Namen in Hinweisen des Laufs: „Nachname, Vorname“, nach Nachname sortiert, je Name einmal, höchstens max (dann „…“) */
  const nameList = (rows, max = 6) => { const n = [...new Set(rows.map(x => x.name))].sort((a, b) => nameKey(a, 'mitglied').localeCompare(nameKey(b, 'mitglied'), 'de')); return n.slice(0, max).map(x => lastFirst(x, 'mitglied')).join(' · ') + (n.length > max ? ' …' : ''); };   // „ · “ trennt, das Komma steht schon im Namen
  const payerName = id => (db.prepare('SELECT name FROM members WHERE id = ?').get(id) || {}).name || '?';
  const personOf = id => db.prepare('SELECT * FROM mv_person WHERE member_id = ?').get(id) || {};
  const club = () => ({ name: S('creditor_name') || C.getSetting('club_name', 'Verein'), ...C.clubAddress(), iban: store.account().iban, bic: store.account().bic, bank: store.account().bank, holder: store.account().holder,
    ci: S('creditor_id'), invoiceText: S('invoice_text'), logo: null });

  /* ======================================================= Beitragslauf */
  async function preview(o) {
    const until = isDate(o.until) ? o.until : today();
    const yearStart = S('year_start', '01-01');
    const positions = [], warnings = [], info = [], marks = [];   // marks: beitragsfreie Zeiträume (Eintrittsjahr frei) – nur „abgerechnet bis“ vorrücken
    const famWarned = new Set();
    // ungültiger Zahlungsweg (Kreis A → B → A und wer darüber zahlt): diese Personen überspringt der Lauf mit Hinweis – keine Abbuchung beim Falschen, keine doppelte
    const broken = new Map(), ringWarned = new Set();
    for (const r of store.payerRings()) for (const id of [...r.ids, ...r.via]) broken.set(id, r);
    const skipRing = (id, name) => {
      const r = broken.get(id); if (!r) return false;
      if (!ringWarned.has(id)) { ringWarned.add(id); warnings.push({ member_id: id, text: `${lastFirst(name, 'mitglied')}: Zahlungsweg ungültig (${r.text}) – im Lauf übersprungen. Bitte unter Mitglieder reparieren.` }); }
      return true;
    };
    // o.booked = { mf: { id: Datum }, md: { id: Datum } }: anderer Stand „abgerechnet bis“ nur für diese Rechnung (Vorschau „Abgerechnet bis“ für alle setzen)
    const bk = (kind, row) => (o.booked && o.booked[kind] && Object.prototype.hasOwnProperty.call(o.booked[kind], row.id) ? o.booked[kind][row.id] : row.booked_until);
    if (!o.onlyDrinks) {
      if (sh.ageScan) sh.ageScan(until);   // Vorschau und Liste „Altersstufen“ sagen dasselbe: erst prüfen, dann warnen
      const rows = db.prepare(`SELECT mf.*, f.name AS fee_name, f.cents AS fee_cents, f.interval, f.prorate, f.department_id, f.age_min, f.age_max, f.family,
          p.exit_date, p.entry_date AS p_entry, p.first_year, p.birth_date, p.anonymized_at, m.name AS person_name
        FROM mv_member_fee mf JOIN mv_fee f ON f.id = mf.fee_id JOIN mv_person p ON p.member_id = mf.member_id JOIN members m ON m.id = mf.member_id
        WHERE m.deleted = 0 AND p.anonymized_at IS NULL AND f.kind != 'zusatz' AND NOT EXISTS (SELECT 1 FROM mv_change x WHERE x.member_id = m.id AND x.kind = 'eintritt' AND x.status = 'offen')`).all();
      for (const r of rows) {
        if (o.dept && r.department_id !== Number(o.dept)) continue;
        if (o.fee && r.fee_id !== Number(o.fee)) continue;
        if (skipRing(r.member_id, r.person_name)) continue;
        const payer = store.payerOf(r.member_id);
        const pp = personOf(payer);
        if (o.payment && (pp.payment || 'lastschrift') !== o.payment) continue;
        const per = fees.periods({ start_date: r.start_date, end_date: r.end_date, booked_until: bk('mf', r), cents: r.cents != null ? r.cents : r.fee_cents, interval: r.interval, prorate: r.prorate }, until, { limit: r.exit_date, yearStart, entry: r.p_entry, first: r.first_year });   // erstes Jahr am Mitglied gewählt (Anfänger frei, Vereinswechsler anteilig/voll): nur im Eintrittsjahr
        for (const pr of per) {
          if (pr.free || !pr.cents) { marks.push({ mf: r.id, to: pr.to, name: r.person_name, fee: r.fee_name, mid: r.member_id, zero: !pr.free }); continue; }   // beitragsfrei bzw. 0 € (befreit): kein Posten, nur „abgerechnet bis“ vorrücken
          const age = fees.ageAt(r.birth_date, pr.from);
          if (age != null && ((r.age_max != null && age > r.age_max) || (r.age_min != null && age < r.age_min)) && !(sh.ageNoticeFor && sh.ageNoticeFor(r.id)))
            warnings.push({ member_id: r.member_id, text: `${lastFirst(r.person_name, 'mitglied')} ist am ${deD(pr.from)} ${age} Jahre – „${r.fee_name}“ gilt für ${fees.ageLimText(r, ' Jahre')}.` });
          if (r.family) {
            // Familienbeitrag deckt das Oberhaupt und die Angehörigen der Familienmitgliedschaft (family_of) ab – nicht die Zahlergruppe.
            // Ein Partner (zweiter Erwachsener) ist ausdrücklich zugeordnet; wer als Kind 19 wird, bleibt ohne Beitrag, bis ihm eine eigene Beitragsart zugewiesen ist (keine stille Umstellung).
            const max = store.childMax();
            const fam = db.prepare('SELECT m.id, m.name, p.birth_date FROM mv_person p JOIN members m ON m.id = p.member_id WHERE p.family_of = ? AND p.member_id != ? AND m.deleted = 0 AND (p.exit_date IS NULL OR p.exit_date >= ?) ORDER BY p.birth_date IS NULL, p.birth_date').all(r.member_id, r.member_id, pr.from);
            let adults = 0;
            for (const d of fam) {
              const a = fees.ageAt(d.birth_date, pr.from);
              if (a == null || a > max) adults++;
              if (a == null && !famWarned.has(`${d.name}|keinGeb`)) { famWarned.add(`${d.name}|keinGeb`); warnings.push({ member_id: r.member_id, text: `${lastFirst(d.name, 'mitglied')}: Geburtsdatum fehlt – in der Familienmitgliedschaft von ${lastFirst(r.person_name, 'mitglied')} gilt die Person als Erwachsene/r.` }); }
              if (a === max + 1 && !famWarned.has(`${d.name}|${pr.from}`)) { famWarned.add(`${d.name}|${pr.from}`); if (!(sh.ageNoticeFamily && sh.ageNoticeFamily(d.id))) warnings.push({ member_id: r.member_id, text: `${lastFirst(d.name, 'mitglied')} ist am ${deD(pr.from)} ${a} Jahre – nicht mehr im Familientarif von ${lastFirst(r.person_name, 'mitglied')}, bitte eigene Beitragsart zuweisen.` }); }   // gibt es schon einen Hinweis unter „Altersstufen“, entscheidet man dort – keine zweite Anweisung
              else if (a != null && a > max + 1 && adults > 1) warnings.push({ member_id: r.member_id, text: `${lastFirst(d.name, 'mitglied')} ist am ${deD(pr.from)} ${a} Jahre – neben ${lastFirst(r.person_name, 'mitglied')} ist schon ein weiterer Erwachsener in der Familienmitgliedschaft (erlaubt: Oberhaupt und ein Partner). Bitte eigene Beitragsart zuweisen.` });
            }
          }
          positions.push({ key: `f${r.id}-${pr.from}`, kind: r.interval === 'einmalig' ? 'aufnahme' : 'beitrag', member_id: payer, for_member_id: r.member_id, member_fee_id: r.id,
            text: `${r.fee_name} ${fees.periodText(pr.from, pr.to)}${pr.partial && pr.pro !== 'voll' ? ' (anteilig)' : ''}${payer !== r.member_id ? ` – ${r.person_name}` : ''}`,
            period_from: pr.from, period_to: pr.to, cents: pr.cents, due_date: pr.from, payer_name: payerName(payer), for_name: r.person_name, payment: pp.payment || 'lastschrift' });
        }
      }
      // Zusatzbeiträge der Abteilungen: je Person, die der Abteilung angehört, nach Alter (auch in Familien – beim Hauptzahler)
      const zfees = db.prepare("SELECT * FROM mv_fee WHERE kind = 'zusatz' AND active = 1 AND department_id IS NOT NULL ORDER BY department_id, COALESCE(age_min, 0), COALESCE(age_max, 999)").all();
      if (zfees.length) {
        const byDept = new Map();
        for (const f of zfees) { if (!byDept.has(f.department_id)) byDept.set(f.department_id, []); byDept.get(f.department_id).push(f); }
        const allZ = db.prepare("SELECT * FROM mv_fee WHERE kind = 'zusatz'").all();
        const hold = sh.ageHold();   // offene Altersstufen-Hinweise: bisherige Stufe läuft weiter
        const mds = db.prepare(`SELECT md.*, d.name AS dept_name, p.birth_date, p.exit_date AS p_exit, p.entry_date AS p_entry, p.first_year, m.name AS person_name
          FROM mv_member_department md JOIN mv_department d ON d.id = md.department_id JOIN mv_person p ON p.member_id = md.member_id JOIN members m ON m.id = md.member_id
          WHERE m.deleted = 0 AND p.anonymized_at IS NULL AND md.fee_free = 0 AND NOT EXISTS (SELECT 1 FROM mv_change x WHERE x.member_id = m.id AND x.kind = 'eintritt' AND x.status = 'offen')`).all();
        for (const md of mds) {
          const list = byDept.get(md.department_id);
          if (!list && !md.fee_id) continue;
          if (o.dept && md.department_id !== Number(o.dept)) continue;
          const pick = day => {
            if (md.fee_id) return allZ.find(f => f.id === md.fee_id) || null;
            const f = fees.pickByAge(list, md.birth_date, day).fee;
            const h = hold.get(md.id);
            return h && f && f.id === h.to_fee_id ? allZ.find(x => x.id === h.from_fee_id) || f : f;
          };
          if (!md.fee_id && !isDate(md.birth_date) && list && list.some(f => f.age_min != null || f.age_max != null))
            warnings.push({ member_id: md.member_id, text: `${lastFirst(md.person_name, 'mitglied')}: Geburtsdatum fehlt – für „${md.dept_name}“ wird der Erwachsenen-Zusatzbeitrag berechnet.` });
          const start = [md.entry_date, md.p_entry].filter(isDate).sort().reverse()[0] || store.periodStart(today(), (list && list[0] || {}).interval || 'jahr');
          const base = pick(start) || (list || [])[0];
          if (!base) continue;
          const UNIT = 1200000;
          const per = fees.periods({ start_date: start, end_date: md.exit_date, booked_until: bk('md', md), cents: UNIT, interval: base.interval, prorate: base.prorate }, until, { limit: md.p_exit, yearStart, entry: md.p_entry || md.entry_date, first: md.first_year });
          if (skipRing(md.member_id, md.person_name)) continue;
          const payer = store.payerOf(md.member_id);
          const pp = personOf(payer);
          if (o.payment && (pp.payment || 'lastschrift') !== o.payment) continue;
          for (const pr of per) {
            const f = pick(pr.from);
            if (!f && md.fee_id) { warnings.push({ member_id: md.member_id, text: `${lastFirst(md.person_name, 'mitglied')}: den fest gewählten Zusatzbeitrag der Abteilung „${md.dept_name}“ gibt es nicht mehr – bitte im Mitglied neu wählen.` }); break; }
            if (!f && !isDate(md.birth_date)) { warnings.push({ member_id: md.member_id, text: `${lastFirst(md.person_name, 'mitglied')}: Geburtsdatum fehlt – für „${md.dept_name}“ lässt sich keine Altersstufe bestimmen. Bitte Geburtsdatum eintragen oder im Mitglied einen Beitrag wählen.` }); break; }
            if (!f) {   // keine Altersstufe passt (z. B. nur „ab 19“) → in diesem Zeitraum beitragsfrei, später greift die passende Stufe
              marks.push({ md: md.id, to: pr.to, name: md.person_name, fee: `${md.dept_name} (Alter ${fees.ageAt(md.birth_date, pr.from) ?? '?'})`, age: true, mid: md.member_id }); continue;
            }
            if (o.fee && f.id !== Number(o.fee)) continue;
            if (pr.free) { marks.push({ md: md.id, to: pr.to, name: md.person_name, fee: f.name, mid: md.member_id }); continue; }
            const cents = Math.round(f.cents * pr.cents / UNIT);
            if (!cents) { marks.push({ md: md.id, to: pr.to, name: md.person_name, fee: f.name, mid: md.member_id, zero: true }); continue; }
            positions.push({ key: `z${md.id}-${pr.from}`, kind: 'beitrag', member_id: payer, for_member_id: md.member_id, member_dept_id: md.id,
              text: `${f.name} ${fees.periodText(pr.from, pr.to)}${pr.partial && pr.pro !== 'voll' ? ' (anteilig)' : ''}${payer !== md.member_id ? ` – ${md.person_name}` : ''}`,
              period_from: pr.from, period_to: pr.to, cents, due_date: pr.from, payer_name: payerName(payer), for_name: md.person_name, payment: pp.payment || 'lastschrift' });
          }
        }
      }
      const byMember = a => [...new Map(a.map(x => [x.mid, x])).values()];   // je Mitglied einmal
      const mFree = byMember(marks.filter(x => !x.age && !x.zero)), mZero = byMember(marks.filter(x => !x.age && x.zero)), mAge = byMember(marks.filter(x => x.age));
      if (mFree.length) info.push(`${mFree.length} ${mFree.length === 1 ? 'Mitglied' : 'Mitglieder'} im Eintrittsjahr beitragsfrei (${nameList(mFree)}) – der Zeitraum wird als abgerechnet vermerkt, ab dem nächsten Zeitraum gilt der normale Beitrag.`);
      const nx = [...new Set(mFree.map(x => fees.addDays(fees.freeEnd(x.to, yearStart), 1)))].filter(d => d > until).sort();   // jeder freie Zeitraum liegt im Eintrittsjahr: dessen Ende folgt aus „bis“; was bis zum Stichtag beginnt, steht schon als Position da
      if (nx.length) {
        info.push(`Beitragsfrei ist nur das Beitragsjahr des Eintritts – danach wird ganz normal berechnet (nächster Beitrag ab ${nx.slice(0, 3).map(deD).join(', ')}${nx.length > 3 ? ' …' : ''}).`); }
      if (mZero.length) info.push(`${mZero.length} ${mZero.length === 1 ? 'Mitglied' : 'Mitglieder'} mit 0 € (befreit) (${nameList(mZero)}) – der Zeitraum wird als abgerechnet vermerkt.`);
      if (mAge.length) info.push(`${mAge.length} ${mAge.length === 1 ? 'Mitglied' : 'Mitglieder'} ohne Zusatzbeitrag, weil keine Altersstufe passt (${nameList(mAge)}) – der Zeitraum wird als abgerechnet vermerkt.`);
      if (sh.ageOpen) { if (sh.ageScan) sh.ageScan(); const n = db.prepare("SELECT COUNT(*) n FROM mv_age_notice WHERE status = 'offen' AND kind != 'alone'").get().n, na = db.prepare("SELECT COUNT(*) n FROM mv_age_notice WHERE status = 'offen' AND kind = 'alone'").get().n;
        if (na) info.push(`Allein im Familienbeitrag: ${na} – bis zur Entscheidung läuft der Familienbeitrag weiter (Beiträge & Abteilungen › Altersstufen).`);
        if (n) info.push(`${n} ${n === 1 ? 'Altersstufen-Hinweis' : 'Altersstufen-Hinweise'} offen – bis zur Entscheidung läuft der bisherige Beitrag weiter (Beiträge & Abteilungen › Altersstufen).`); }
      // Familienmitgliedschaft ohne Deckung: das Oberhaupt hat (am Stichtag) keinen Familienbeitrag mehr
      for (const r of db.prepare(`SELECT m.name, p.family_of, h.name AS head_name FROM mv_person p JOIN members m ON m.id = p.member_id JOIN members h ON h.id = p.family_of
          WHERE p.family_of IS NOT NULL AND m.deleted = 0 AND p.anonymized_at IS NULL AND (p.exit_date IS NULL OR p.exit_date >= ?)`).all(until)) {
        if (!store.familyFee(r.family_of)) warnings.push({ member_id: r.family_of, text: `${lastFirst(r.name, 'mitglied')} gehört zur Familienmitgliedschaft von ${lastFirst(r.head_name, 'mitglied')} – ${lastFirst(r.head_name, 'mitglied')} hat aber keinen Familienbeitrag (mehr). Bitte Familienbeitrag zuweisen oder die Zuordnung lösen.` });
      }
      // ohne Beitrag (Hinweis) – wer über eine Familienmitgliedschaft abgedeckt ist, braucht keinen eigenen
      const noFee = db.prepare(`SELECT m.name FROM members m JOIN mv_person p ON p.member_id = m.id WHERE m.kind = 'mitglied' AND m.deleted = 0 AND p.anonymized_at IS NULL
        AND (p.exit_date IS NULL OR p.exit_date >= ?) AND p.payer_id IS NULL AND p.family_of IS NULL AND p.status != 'ehren' AND NOT EXISTS (SELECT 1 FROM mv_member_fee mf WHERE mf.member_id = m.id AND (mf.end_date IS NULL OR mf.end_date >= ?))`).all(until, until);
      if (noFee.length) info.push(`${noFee.length} ${noFee.length === 1 ? 'Mitglied' : 'Mitglieder'} ohne Beitrag: ${nameList(noFee, 8)}`);
      // Positionen anderer Module (z. B. Arbeitsstunden)
      if (o.extra !== false) {
        for (const h of await C.callHooks('beitragsPositionen', { until })) {
          for (const x of Array.isArray(h.result) ? h.result : []) {
            if (!x || !x.member_id || !Number.isInteger(x.cents) || !x.ext_key) continue;
            if (db.prepare('SELECT 1 FROM mv_charge WHERE ext_key = ?').get(String(x.ext_key))) continue;
            if (skipRing(x.member_id, payerName(x.member_id))) continue;
            const payer = store.payerOf(x.member_id); const pp = personOf(payer);
            if (o.payment && (pp.payment || 'lastschrift') !== o.payment) continue;
            positions.push({ key: 'x' + x.ext_key, kind: one(x.kind, 20) || 'sonstiges', member_id: payer, for_member_id: x.member_id, ext_key: String(x.ext_key).slice(0, 80), text: one(x.text, 140), period_from: x.period_from || null, period_to: x.period_to || null,
              cents: x.cents, due_date: isDate(x.due_date) ? x.due_date : until, payer_name: payerName(payer), for_name: payerName(x.member_id), payment: pp.payment || 'lastschrift', module: h.name });
          }
        }
      }
    }
    let drinks = null;
    if ((o.drinks || o.onlyDrinks) && C.drinks.active()) {
      const d = C.drinks.open();
      drinks = { asOf: d.asOf, upTo: d.upTo };
      const notMembers = [];
      for (const r of d.rows) {
        if (!r.total_cents) continue;
        const p = r.kind === 'mitglied' ? personOf(r.id) : {};
        // nur echte Mitglieder (mit Mitgliedsdaten) – Mannschaften, „Kein Mitglied“ und Konten ohne Daten zahlen unter Verkauf › Abrechnung
        if (!p.member_id) { notMembers.push({ id: r.id, name: lastFirst(r.name, r.kind), kind: r.kind, cents: r.total_cents }); continue; }
        if (p.anonymized_at) continue;
        if (p.drinks_to_payer !== 0 && skipRing(r.id, r.name)) continue;
        const payer = p.drinks_to_payer === 0 ? r.id : store.payerOf(r.id);
        const pp = personOf(payer);
        if (o.payment && (pp.payment || 'lastschrift') !== o.payment) continue;
        positions.push({ key: 'd' + r.id, kind: 'getraenke', member_id: payer, for_member_id: r.id, drinks_member: r.id, text: `Verkauf bis ${deD(d.asOf.slice(0, 10))}${payer !== r.id ? ` – ${r.name}` : ''}`,
          period_from: r.since ? r.since.slice(0, 10) : null, period_to: d.asOf.slice(0, 10), cents: r.total_cents, due_date: isDate(o.due) ? o.due : until, payer_name: payerName(payer), for_name: r.name, payment: pp.payment || 'lastschrift' });
      }
      if (notMembers.length) info.push(`Verkaufskonten ohne Mitgliedsdaten (Mannschaften, „Kein Mitglied“) bleiben offen – bezahlt wird unter Verkauf › Abrechnung: ${notMembers.slice(0, 6).map(x => `${x.name} (${euro(x.cents)})`).join(', ')}${notMembers.length > 6 ? ' …' : ''}`);
      drinks.notMembers = notMembers;
    }
    positions.sort((a, b) => nameKey(a.payer_name, 'mitglied').localeCompare(nameKey(b.payer_name, 'mitglied'), 'de') || a.kind.localeCompare(b.kind) || String(a.period_from).localeCompare(String(b.period_from)));
    const byPayer = new Set(positions.map(p => p.member_id));
    // Arbeitsstunden im Lauf: Gemeldete, noch nicht bestätigte Stunden zählen als nicht geleistet – die Zahl kommt vom Modul (wie das Schild „Stunden“ in der Seitenleiste)
    const stundenOffen = positions.some(p => p.kind === 'arbeitsstunden') ? C.callHooksSync('adminBadges', { perms: ['arbeitseinsatz'] }).reduce((n, h) => n + (Number((h.result || {})['aw-stunden']) || 0), 0) : 0;
    return { until, positions, warnings, info, stundenOffen, drinks, marks, totals: { count: positions.length, payers: byPayer.size, cents: positions.reduce((s, p) => s + p.cents, 0),
      byKind: positions.reduce((m, p) => ({ ...m, [p.kind]: (m[p.kind] || 0) + p.cents }), {}) } };
  }

  sh.runPreview = preview;
  const body = req => ({ ...(req.body || {}), booked: undefined });   // anderer Stand „abgerechnet bis“ nur intern (lib/abgerechnet.js), nie aus der Anfrage
  admin.post('/runs/preview', PF, ar(async (req, res) => res.json(await preview(body(req)))));
  /** Lauf aus einer Vorschau anlegen (Posten, „abgerechnet bis“, Verkaufskonten) → { run, count, cents, skipped } – auch innerhalb einer äußeren Transaktion */
  function makeRun(b, pv, pos, user) {
    let runId, drinkBatch = null, created = 0, cents = 0, skippedTotal = 0;
    db.transaction(() => {
      runId = Number(db.prepare('INSERT INTO mv_run(kind, until_date, filters, by_user) VALUES (?,?,?,?)').run(b.onlyDrinks ? 'getraenke' : 'beitrag', pv.until, '{}', user).lastInsertRowid);
      const prev = {}, prevMd = {};
      const ins = db.prepare(`INSERT INTO mv_charge(member_id, for_member_id, kind, text, period_from, period_to, cents, due_date, run_id, member_fee_id, ext_key, created_by, member_dept_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
      const bumpMf = (id, to) => { const mf = db.prepare('SELECT booked_until FROM mv_member_fee WHERE id = ?').get(id); if (!mf) return; if (!(id in prev)) prev[id] = mf.booked_until; if (!mf.booked_until || to > mf.booked_until) db.prepare('UPDATE mv_member_fee SET booked_until = ? WHERE id = ?').run(to, id); };
      const bumpMd = (id, to) => { const md = db.prepare('SELECT booked_until FROM mv_member_department WHERE id = ?').get(id); if (!md) return; if (!(id in prevMd)) prevMd[id] = md.booked_until; if (!md.booked_until || to > md.booked_until) db.prepare('UPDATE mv_member_department SET booked_until = ? WHERE id = ?').run(to, id); };
      for (const mk of pv.marks || []) { if (mk.mf) bumpMf(mk.mf, mk.to); if (mk.md) bumpMd(mk.md, mk.to); }
      // Getränke zuerst abrechnen (Kern), mit dem Stand der Vorschau – Beträge kommen aus der Abrechnung selbst
      const drinkPos = pos.filter(p => p.kind === 'getraenke');
      let perMember = {};
      if (drinkPos.length && pv.drinks) {
        const r = C.drinks.settle(drinkPos.map(p => p.drinks_member), pv.drinks.asOf, pv.drinks.upTo, user, `Mitgliederverwaltung: Lauf ${runId}`, 'mv-');
        drinkBatch = r.batch; perMember = r.perMember;
      }
      // Dublettenschutz: Die Vorschau entsteht vor der Transaktion (Hooks sind asynchron). Läuft ein zweiter Lauf parallel,
      // kann derselbe Zeitraum schon gebucht sein – deshalb hier, innerhalb der Transaktion, noch einmal frisch prüfen:
      // Zeitraum bereits bis period_from abgerechnet (booked_until) bzw. ext_key schon vorhanden → Position überspringen.
      const mfBooked = db.prepare('SELECT booked_until FROM mv_member_fee WHERE id = ?'), mdBooked = db.prepare('SELECT booked_until FROM mv_member_department WHERE id = ?');
      const extSeen = db.prepare('SELECT 1 FROM mv_charge WHERE ext_key = ?');
      const covered = (row, from) => row && row.booked_until && from && row.booked_until >= from;
      const alreadyBooked = p => (p.member_fee_id && !(p.member_fee_id in prev) && covered(mfBooked.get(p.member_fee_id), p.period_from))
        || (p.member_dept_id && !(p.member_dept_id in prevMd) && covered(mdBooked.get(p.member_dept_id), p.period_from))
        || (p.ext_key && extSeen.get(p.ext_key));
      let skipped = 0;
      for (const p of pos) {
        let c = p.cents;
        if (p.kind === 'getraenke') { c = perMember[p.drinks_member]; if (!c) continue; }
        if (alreadyBooked(p)) { skipped++; continue; }
        ins.run(p.member_id, p.for_member_id, p.kind, p.text, p.period_from, p.period_to, c, p.due_date, runId, p.member_fee_id || null, p.ext_key || null, user, p.member_dept_id || null);
        if (p.member_fee_id) bumpMf(p.member_fee_id, p.period_to);
        if (p.member_dept_id) bumpMd(p.member_dept_id, p.period_to);
        created++; cents += c;
      }
      skippedTotal = skipped;
      db.prepare('UPDATE mv_run SET count = ?, cents = ?, drinks_batch = ?, filters = ? WHERE id = ?').run(created, cents, drinkBatch, JSON.stringify({ prev, prevMd, until: pv.until, drinks: Boolean(b.drinks || b.onlyDrinks), onlyDrinks: Boolean(b.onlyDrinks) }), runId);
    })();
    return { run: runId, count: created, cents, skipped: skippedTotal };
  }
  admin.post('/runs', PF, ar(async (req, res) => {
    if (!C.uhrOk()) return bad(res, C.uhrMsg, 409);   // falsche Uhrzeit nach dem Start: kein Lauf mit falschem Datum
    const b = body(req);
    const pv = await preview(b);
    const skip = new Set(Array.isArray(b.skip) ? b.skip.map(String) : []);
    const pos = pv.positions.filter(p => !skip.has(p.key));
    if (!pos.length && !(pv.marks || []).length) return bad(res, pv.positions.length ? 'Alle Positionen abgewählt – es gibt nichts zu buchen.' : 'Keine Positionen – es ist alles schon abgerechnet.');
    const r = makeRun(b, pv, pos, uname(req));
    C.audit(req.user, b.onlyDrinks ? 'Verkaufs-Einzug vorbereitet' : 'Beitragslauf', `${r.count} Positionen, ${euro(r.cents)} (bis ${deD(pv.until)})${r.skipped ? `, ${r.skipped} schon gebucht übersprungen` : ''}`);
    res.json({ ok: true, ...r });
  }));
  /** Nach diesem Lauf wurde „abgerechnet bis“ derselben Zuordnungen gesammelt gesetzt (lib/abgerechnet.js) und nicht zurückgenommen?
   *  Dann würde das Zurücknehmen des Laufs diesen Stand überschreiben – und der nächste Lauf berechnete doppelt. → Änderung oder null */
  const setHit = db.prepare('SELECT s.id, s.created_at, s.date FROM mv_booked_set s JOIN mv_booked_row x ON x.set_id = s.id WHERE s.undone_at IS NULL AND s.last_run_id >= ? AND x.kind = ? AND x.row_id = ? ORDER BY s.id DESC LIMIT 1');
  function laterSet(r) {
    const f = JSON.parse(r.filters || '{}');
    for (const [kind, ids] of [['mf', Object.keys(f.prev || {})], ['md', Object.keys(f.prevMd || {})]]) for (const id of ids) { const s = setHit.get(r.id, kind, int(id)); if (s) return s; }
    return null;
  }
  admin.get('/runs', PF, (req, res) => res.json(db.prepare(`SELECT r.*, (SELECT COUNT(*) FROM mv_charge c WHERE c.run_id = r.id AND c.status != 'offen') AS done FROM mv_run r ORDER BY r.id DESC LIMIT 50`).all()
    .map(r => ({ ...r, filters: undefined, undo: r.done === 0 && !laterSet(r) }))));
  /** Lauf zurücknehmen: Posten löschen, „abgerechnet bis“ und Verkaufskonten auf den Stand davor – wirft bei fachlichem Hindernis (e.fachlich) */
  function undoRun(r) {
    if (db.prepare("SELECT 1 FROM mv_charge WHERE run_id = ? AND status != 'offen'").get(r.id)) throw fachlich('Aus diesem Lauf wurde schon etwas eingezogen, bezahlt oder storniert – Zurücknehmen geht nicht mehr. Einzelne Posten können storniert werden.');
    if (db.prepare('SELECT 1 FROM mv_charge WHERE run_id = ? AND dunning_level > 0').get(r.id)) throw fachlich('Aus diesem Lauf wurde schon gemahnt – Zurücknehmen geht nicht mehr. Einzelne Posten können storniert werden (die Mahngebühr gleich mit).');
    { const s = laterSet(r); if (s) throw fachlich(`Nach diesem Lauf wurde „abgerechnet bis“ am ${deD(s.created_at.slice(0, 10))} für alle auf den ${deD(s.date)} gesetzt – Zurücknehmen würde diesen Stand überschreiben. Bitte zuerst diese Änderung zurücknehmen (Beitragslauf › „Abgerechnet bis“ für alle setzen).`); }
    const f = JSON.parse(r.filters || '{}');
    // Getränkeabrechnung und Posten in einer Transaktion zurücknehmen – schlägt eines fehl, bleibt alles wie es war
    // (sonst wären die Getränke wieder offen, die Posten aber noch da → beim nächsten Lauf doppelt)
    db.transaction(() => {
      if (r.drinks_batch) { const u = C.drinks.unsettle(r.drinks_batch); if (!u.ok) throw fachlich(u.error); }
      db.prepare('DELETE FROM mv_charge WHERE run_id = ?').run(r.id);
      // Stand vor diesem Lauf – aber nie hinter das zurück, was spätere Läufe schon abgerechnet haben (sonst doppelt)
      const later = (col, id) => (db.prepare(`SELECT MAX(period_to) t FROM mv_charge WHERE ${col} = ? AND status != 'storniert'`).get(id) || {}).t || null;
      const keep = (val, t) => (t && (!val || t > val) ? t : val);
      for (const [mfId, val] of Object.entries(f.prev || {})) db.prepare('UPDATE mv_member_fee SET booked_until = ? WHERE id = ?').run(keep(val, later('member_fee_id', int(mfId))), int(mfId));
      for (const [mdId, val] of Object.entries(f.prevMd || {})) db.prepare('UPDATE mv_member_department SET booked_until = ? WHERE id = ?').run(keep(val, later('member_dept_id', int(mdId))), int(mdId));
      db.prepare('DELETE FROM mv_run WHERE id = ?').run(r.id);
    })();
  }
  admin.delete('/runs/:id', PF, (req, res) => {
    const r = db.prepare('SELECT * FROM mv_run WHERE id = ?').get(int(req.params.id));
    if (!r) return bad(res, 'Nicht gefunden.', 404);
    try { undoRun(r); } catch (e) { if (e.fachlich) return bad(res, e.message); throw e; }
    C.audit(req.user, 'Beitragslauf zurückgenommen', `Lauf ${r.id}: ${r.count} Positionen, ${euro(r.cents)}`);
    res.json({ ok: true });
  });

  /* ======================================================= offene Posten */
  admin.get('/charges', PF, (req, res) => {
    const q = req.query, where = [], args = [];
    if (q.status && q.status !== 'alle') { where.push('c.status = ?'); args.push(q.status); }
    if (q.kind) { where.push('c.kind = ?'); args.push(q.kind); }
    if (q.member) { where.push('(c.member_id = ? OR c.for_member_id = ?)'); args.push(int(q.member), int(q.member)); }
    if (q.collection) { where.push('c.collection_id = ?'); args.push(int(q.collection)); }
    if (q.run) { where.push('c.run_id = ?'); args.push(int(q.run)); }
    if (q.overdue === '1') { where.push("c.status = 'offen' AND c.cents > 0 AND c.due_date < ?"); args.push(today()); }   // Guthaben ist nie überfällig
    const rows = db.prepare(`SELECT c.*, m.name AS payer_name, f.name AS for_name, p.payment, p.member_no, p.debit_blocked FROM mv_charge c JOIN members m ON m.id = c.member_id LEFT JOIN members f ON f.id = c.for_member_id
      LEFT JOIN mv_person p ON p.member_id = c.member_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY c.due_date DESC, name_key(m.name, m.kind), c.id LIMIT 2000`).all(...args);
    const summe = f => rows.reduce((s, r) => s + (f(r.cents) ? Math.abs(r.cents) : 0), 0), claims = summe(c => c > 0), credit = summe(c => c < 0);
    res.json({ rows, sum: claims - credit, claims, credit });
  });
  /** Ein Posten mit denselben Feldern wie in der Liste (für Klicks, ohne die ganze Liste zu laden) */
  admin.get('/charges/:id', PF, (req, res) => {
    const row = db.prepare(`SELECT c.*, m.name AS payer_name, f.name AS for_name, p.payment, p.member_no, p.debit_blocked FROM mv_charge c JOIN members m ON m.id = c.member_id LEFT JOIN members f ON f.id = c.for_member_id
      LEFT JOIN mv_person p ON p.member_id = c.member_id WHERE c.id = ?`).get(int(req.params.id));
    if (!row) return bad(res, 'Nicht gefunden.', 404);
    res.json(row);
  });
  admin.post('/charges', PF, (req, res) => {
    const b = req.body || {};
    const p = personRow(int(b.member_id)); if (!p) return bad(res, 'Mitglied nicht gefunden.', 404);
    const text = one(b.text, 140), cents = Math.round(Number(b.cents));
    if (text.length < 3) return bad(res, 'Bitte einen Buchungstext eintragen.');
    if (!Number.isFinite(cents) || cents === 0 || Math.abs(cents) > MAX_CENTS) return bad(res, 'Bitte einen Betrag eintragen (Gutschrift mit Minus).');
    if (!isDate(b.due_date)) return bad(res, 'Bitte das Fälligkeitsdatum angeben.');
    const payer = b.direct ? p.id : store.payerOf(p.id);
    const id = Number(db.prepare('INSERT INTO mv_charge(member_id, for_member_id, kind, text, cents, due_date, created_by) VALUES (?,?,?,?,?,?,?)')
      .run(payer, p.id, ['sonstiges', 'aufnahme', 'getraenke', 'beitrag'].includes(b.kind) ? b.kind : 'sonstiges', text, cents, b.due_date, uname(req)).lastInsertRowid);
    C.audit(req.user, 'Forderung angelegt', `${p.name}: ${text} ${euro(cents)}`);
    res.json({ id });
  });
  const chargeOr404 = (req, res) => { const c = db.prepare('SELECT * FROM mv_charge WHERE id = ?').get(int(req.params.id)); if (!c) bad(res, 'Nicht gefunden.', 404); return c; };
  admin.put('/charges/:id', PF, (req, res) => {
    const c = chargeOr404(req, res); if (!c) return;
    if (c.status !== 'offen') return bad(res, 'Nur offene Posten lassen sich ändern.');
    const b = req.body || {};
    const text = b.text !== undefined ? one(b.text, 140) : c.text, cents = b.cents !== undefined ? Math.round(Number(b.cents)) : c.cents, due = b.due_date !== undefined ? b.due_date : c.due_date;
    if (text.length < 3 || !Number.isFinite(cents) || cents === 0 || Math.abs(cents) > MAX_CENTS || !isDate(due)) return bad(res, 'Bitte Text, Betrag und Fälligkeit prüfen.');
    db.prepare('UPDATE mv_charge SET text = ?, cents = ?, due_date = ? WHERE id = ?').run(text, cents, due, c.id);
    C.audit(req.user, 'Forderung geändert', `${payerName(c.member_id)}: ${c.text} ${euro(c.cents)} → ${text} ${euro(cents)}`);
    res.json({ ok: true });
  });
  /** Zahlung auf einen offenen Posten buchen (von Hand und aus dem Kontoauszug) – Teilzahlung: Rest bleibt als neuer Posten offen.
   *  → { rest: id des Rest-Postens | null } · wirft bei fachlichem Hindernis (e.fachlich) */
  function payCharge(c, { paid, date, via, user }) {
    if (c.status !== 'offen') throw fachlich('Dieser Posten ist nicht offen.');
    if (!Number.isFinite(paid) || paid <= 0 && c.cents > 0) throw fachlich('Ungültiger Betrag.');
    if (c.cents > 0 && paid > c.cents) throw fachlich(`Der Betrag ist höher als offen (${euro(c.cents)}) – den Mehrbetrag bitte als Gutschrift (Minus-Betrag) erfassen.`);
    let rest = null;
    db.transaction(() => {
      if (c.cents > 0 && paid < c.cents) {   // Teilzahlung: Rest bleibt als neuer Posten offen
        rest = Number(db.prepare('INSERT INTO mv_charge(member_id, for_member_id, kind, text, period_from, period_to, cents, due_date, run_id, created_by, note, member_fee_id, member_dept_id, invoice_no, dunning_level, dunned_at, dunning_block, dunning_block_until, rest_of) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
          .run(c.member_id, c.for_member_id, c.kind, `Rest: ${c.text}`.slice(0, 140), c.period_from, c.period_to, c.cents - paid, c.due_date, c.run_id, user, `Teilzahlung ${euro(paid)} am ${deD(date)}`, c.member_fee_id, c.member_dept_id, c.invoice_no, c.dunning_level, c.dunned_at, c.dunning_block, c.dunning_block_until, c.id).lastInsertRowid);
        db.prepare("UPDATE mv_charge SET cents = ?, status = 'bezahlt', paid_at = ?, paid_via = ? WHERE id = ?").run(paid, date, via, c.id);
      } else db.prepare("UPDATE mv_charge SET status = 'bezahlt', paid_at = ?, paid_via = ? WHERE id = ?").run(date, via, c.id);
    })();
    return { rest };
  }
  sh.payCharge = payCharge;
  admin.post('/charges/:id/pay', PF, (req, res) => {
    const c = chargeOr404(req, res); if (!c) return;
    const b = req.body || {};
    const via = ['bar', 'ueberweisung', 'lastschrift', 'verrechnet'].includes(b.via) ? b.via : 'ueberweisung';
    const date = isDate(b.date) ? b.date : today();
    const paid = b.cents !== undefined ? Math.round(Number(b.cents)) : c.cents;
    try { payCharge(c, { paid, date, via, user: uname(req) }); } catch (e) { if (e.fachlich) return bad(res, e.message); throw e; }
    C.audit(req.user, 'Zahlung erfasst', `${payerName(c.member_id)}: ${c.text} ${euro(paid)} (${via})`);
    res.json({ ok: true });
  });
  const KEEP = { guthaben: ' – Betrag als Guthaben', bar: ' – bar zurückgezahlt', ueberweisung: ' – Geld zurücküberwiesen' };
  admin.post('/charges/:id/cancel', PF, (req, res) => {
    const c = chargeOr404(req, res); if (!c) return;
    if (!['offen', 'bezahlt'].includes(c.status)) return bad(res, 'Posten in einem laufenden Einzug zuerst über den Einzug klären (Rücklastschrift oder verwerfen).');
    const reason = one((req.body || {}).reason, 120);
    if (reason.length < 3) return bad(res, 'Bitte kurz begründen.');
    // schon bezahlt (Kontoauszug, Lastschrift, bar, Überweisung, verrechnet): Das Geld ist beim Verein – es darf nicht still verschwinden
    // (Entscheidung 10.11.2026: immer fragen wie beim Kontoauszug)
    const rb = (req.body || {}).refund, refund = rb === 'zurueck' ? 'ueberweisung' : rb;   // „zurueck“: ältere Oberfläche
    if (c.status === 'bezahlt' && c.cents < 0) return bad(res, 'Dieses Guthaben ist schon ausgezahlt oder verrechnet. Soll der Betrag doch gezahlt werden, bitte einen neuen Posten anlegen.');
    const paidIn = c.status === 'bezahlt' && c.cents > 0;
    if (paidIn && !['guthaben', 'bar', 'ueberweisung'].includes(refund))
      return res.status(409).json({ error: `Dieser Posten ist schon bezahlt (${euro(c.cents)}). Bitte wählen: als Guthaben behalten, bar zurückgezahlt oder zurücküberwiesen.`, refund: true, cents: c.cents });
    if (paidIn && refund === 'bar') { const nein = C.callHooksSync('barRueckzahlung', [{ key: sh.chargeKey(c), cents: c.cents }]).map(h => h.result).find(Boolean); if (nein) return bad(res, nein); }   // reicht die Kasse?
    // Verkaufs-Posten aus einem Lauf: die Verkaufsbuchungen wieder öffnen, sonst blieben sie „abgerechnet“, ohne dass etwas eingezogen wird
    // … nicht beim Rest einer Teilzahlung: der andere Teil ist bezahlt und würde sonst noch einmal berechnet – der Rest ist dann erlassen
    let reopened = 0;
    const geteilt = () => db.prepare("SELECT 1 FROM mv_charge WHERE run_id = ? AND kind = 'getraenke' AND COALESCE(for_member_id, member_id) = ? AND id != ? AND status != 'storniert'").get(c.run_id, c.for_member_id || c.member_id, c.id);
    if (c.kind === 'getraenke' && c.run_id && c.status === 'offen' && C.drinks.active() && !geteilt()) {
      const run = db.prepare('SELECT drinks_batch FROM mv_run WHERE id = ?').get(c.run_id);
      if (run && run.drinks_batch) { const r = C.drinks.reopen(run.drinks_batch, c.for_member_id || c.member_id); if (!r.ok) return bad(res, r.error); reopened = r.n; }
    }
    const keep = paidIn ? refund : null;
    // Mahngebühren, die dieser Posten ausgelöst hat (angeboten im Storno-Dialog) – nur offene, nur aus Schreiben mit diesem Posten
    const feeIds = new Set(sh.dunningFeesOf ? sh.dunningFeesOf(c.id).map(f => f.id) : []);
    const fees2 = (Array.isArray((req.body || {}).fees) ? req.body.fees.map(Number) : []).filter(x => feeIds.has(x));
    db.transaction(() => {
      // Zahltag und Zahlweg des Eingangs bleiben stehen; die Rückzahlung bekommt eigenen Tag und Zahlweg (gobdTables bucht sie für sich)
      db.prepare("UPDATE mv_charge SET status = 'storniert', refund_via = ?, refund_at = ?, note = ? WHERE id = ?")
        .run(keep, keep ? today() : null, `storniert von ${uname(req)}: ${reason}${reopened ? ' – Verkaufsbuchungen wieder offen' : ''}${keep ? KEEP[keep] : ''}`, c.id);
      for (const f of fees2) db.prepare("UPDATE mv_charge SET status = 'storniert', note = ? WHERE id = ? AND status = 'offen' AND collection_id IS NULL").run(`storniert von ${uname(req)} mit „${c.text}“: ${reason}`.slice(0, 300), f);
      if (keep === 'guthaben') db.prepare("INSERT INTO mv_charge(member_id, for_member_id, kind, text, cents, due_date, created_by, note, credit_of) VALUES (?,?, 'sonstiges', ?, ?, ?, ?, ?, ?)")
        .run(c.member_id, c.for_member_id, `Guthaben: ${c.text}`.slice(0, 140), -c.cents, today(), uname(req), `aus storniertem Posten (bezahlt am ${deD(c.paid_at)})`, c.id);
    })();
    if (c.member_fee_id && c.period_from) {   // Beitrag storniert → Zeitraum kann neu abgerechnet werden, falls es der letzte war
      const mf = db.prepare('SELECT booked_until FROM mv_member_fee WHERE id = ?').get(c.member_fee_id);
      if (mf && mf.booked_until === c.period_to && (req.body || {}).rebill) db.prepare('UPDATE mv_member_fee SET booked_until = ? WHERE id = ?').run(fees.addDays(c.period_from, -1), c.member_fee_id);
    }
    if (c.member_dept_id && c.period_from && (req.body || {}).rebill) {
      const md = db.prepare('SELECT booked_until FROM mv_member_department WHERE id = ?').get(c.member_dept_id);
      if (md && md.booked_until === c.period_to) db.prepare('UPDATE mv_member_department SET booked_until = ? WHERE id = ?').run(fees.addDays(c.period_from, -1), c.member_dept_id);
    }
    C.audit(req.user, 'Forderung storniert', `${payerName(c.member_id)}: ${c.text} ${euro(c.cents)} – ${reason}${keep ? KEEP[keep].replace(/^ – (.*)$/, ' ($1)') : ''}${fees2.length ? `, dazu ${fees2.length === 1 ? 'die Mahngebühr' : fees2.length + ' Mahngebühren'}` : ''}`);
    res.json({ ok: true });
  });

  /* ======================================================= SEPA-Einzug */
  /** kind: nur Posten dieser Art (Verkaufs-Einzug: 'getraenke'); extra: noch nicht angelegte Posten (Vorschau aus den Verkaufskonten) */
  function collectionPlan(date, { kind = null, extra = [] } = {}) {
    const day = isDate(date) ? date : today();
    const k = kind ? ' AND c.kind = ?' : '', ka = kind ? [kind] : [];
    const open = [...db.prepare(`SELECT c.* FROM mv_charge c WHERE c.status = 'offen' AND c.collection_id IS NULL AND c.due_date <= ?${k} ORDER BY c.member_id, c.due_date, c.id`).all(day, ...ka), ...extra];
    // offene Posten, die erst nach dem Einzugstag fällig sind, nicht still weglassen, sondern melden
    const later = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(c.cents),0) cents, MIN(c.due_date) first FROM mv_charge c WHERE c.status = 'offen' AND c.collection_id IS NULL AND c.due_date > ?${k}`).get(day, ...ka);
    const groups = new Map();
    for (const c of open) { if (!groups.has(c.member_id)) groups.set(c.member_id, []); groups.get(c.member_id).push(c); }
    const ok = [], problems = [], other = [], zero = [];
    for (const [payer, list] of groups) {
      const p = personOf(payer);
      const sum = list.reduce((s, c) => s + c.cents, 0);
      const name = payerName(payer);
      // Forderung und Gutschrift gleichen sich genau aus (z. B. Verkauf 3 € und Storno −3 €): nichts einzuziehen – wird beim Einzug verrechnet
      if (sum === 0) { zero.push({ member_id: payer, name, count: list.length, charges: list.map(c => c.id) }); continue; }
      if ((p.payment || 'lastschrift') !== 'lastschrift') { other.push({ member_id: payer, name, payment: p.payment, cents: sum, count: list.length }); continue; }
      const b = bankRow(payer); const ms = mandateState(b);
      if (!ms.ok) { problems.push({ member_id: payer, name, reason: ms.reason, cents: sum, count: list.length }); continue; }
      if (p.debit_blocked) { problems.push({ member_id: payer, name, reason: `wegen ${p.debit_returns || 2} Rücklastschriften ausgenommen – zahlt per Überweisung (aufheben beim Mitglied)`, cents: sum, count: list.length, debitBlocked: true }); continue; }
      // Sicherheitsnetz für Altdaten: Unterschrift nach dem Fälligkeitstag würde die Bank ablehnen (DtOfSgntr > ReqdColltnDt)
      if (b.mandate_date > day) { problems.push({ member_id: payer, name, reason: `Mandat erst am ${deD(b.mandate_date)} unterschrieben – nach dem Einzugstag`, cents: sum, count: list.length }); continue; }
      if (sum < 0) { problems.push({ member_id: payer, name, reason: `Guthaben ${euro(-sum)} – nichts einzuziehen`, cents: sum, count: list.length }); continue; }
      ok.push({ member_id: payer, name, member_no: p.member_no, cents: sum, count: list.length, charges: list.map(c => c.id), texts: list.map(c => c.text), kinds: list.map(c => c.kind), seq: b.mandate_first_used ? 'RCUR' : 'FRST',
        holder: b.holder || name, iban: b.iban, bic: b.bic, mandate_ref: b.mandate_ref, mandate_date: b.mandate_date, masked: sepa.maskIban(b.iban) });
    }
    const earliest = sepa.earliestCollection(today(), parseInt(S('prenotify_days', '14'), 10) || 14);
    return { date: day, ok, problems, other, zero, later: later.n ? later : null, earliest, tooEarly: day < earliest, bankDay: sepa.isBankDay(day), total: ok.reduce((s, x) => s + x.cents, 0),
      ready: Boolean(S('creditor_id') && store.account().iban), bicMissing: Boolean(store.account().iban && !store.account().bic),
      creditor: { ci: S('creditor_id'), name: S('creditor_name') || C.getSetting('club_name', ''), iban: sepa.maskIban(store.account().iban), account: store.account().name } };
  }
  /** Verwendungszweck (max. 140 Zeichen) nach der Vorlage aus Beiträge & Zahlungen › Einstellungen › Lastschrift (Wunsch 11.11.2026):
   *  {Jahr} {Posten} {Nr} {Name} {Verein}. Die Vorlage gilt, sobald ein Beitrag dabei ist; ohne Beitrag (z. B. Verkaufs-Einzug) „{Posten} · Mitgl.-Nr. {Nr}“.
   *  {Posten}: die Posten ohne Zeitraum und Namenszusatz, doppelte nur einmal; zu lang → nur das erste Wort je Posten, dann „n Posten“. */
  function remittance(x, day) {
    const kurz = t => String(t).replace(/\s+\d{2}\/\d{4}\s*[-–]\s*\d{2}\/\d{4}/g, '').replace(/\s*\(anteilig\)/g, '').replace(/\s+–\s+.*$/, '').trim();
    const posten = [...new Set(x.texts.map(kurz).filter(Boolean))];
    // {Jahr}: aus dem Zeitraum des ersten Beitrags („01/2027-12/2027“ → 2027, „07/2026-06/2027“ → 2026/27), sonst das Jahr des Einzugs
    const zr = x.texts.map((t, i) => (x.kinds || [])[i] === 'beitrag' && /(\d{2})\/(\d{4})\s*[-–]\s*(\d{2})\/(\d{4})/.exec(t)).find(Boolean);
    const jahr = zr ? (zr[2] === zr[4] ? zr[2] : `${zr[2]}/${zr[4].slice(2)}`) : String(day || today()).slice(0, 4);
    const vorlage = (x.kinds || []).includes('beitrag') ? (S('sepa_purpose') || ZWECK_VORGABE) : '{Posten} · Mitgl.-Nr. {Nr}';
    const fuell = p => {
      let v = vorlage;
      if (!x.member_no) v = v.replace(/[\s·,;:–-]*[^\s{}]*\s*\{Nr\}/g, '');   // ohne Nummer auch die Beschriftung davor weglassen
      return v.replace(/\{Jahr\}/g, jahr).replace(/\{Posten\}/g, p).replace(/\{Nr\}/g, x.member_no || '')
        .replace(/\{Name\}/g, lastFirst(x.name, 'mitglied')).replace(/\{Verein\}/g, club().name).replace(/\s+/g, ' ').replace(/^[\s·,;:–-]+|[\s·,;:–-]+$/g, '');
    };
    let t = fuell(posten.join(', '));
    if (t.length > 140) t = fuell(posten.map(s => s.split(' ')[0]).filter((v, i, a) => a.indexOf(v) === i).join(', '));
    if (t.length > 140) t = fuell(`${posten.length} Posten`);
    return t.slice(0, 140);
  }
  admin.post('/collections/preview', PF, (req, res) => res.json(collectionPlan((req.body || {}).date)));
  /** Einzug prüfen wie beim Erstellen – Text des Hindernisses (mit Status) oder null */
  function collectionBlocked(plan, force) {
    if (!plan.ready) return [400, 'Bitte zuerst Gläubiger-ID und Vereinskonto eintragen (Mitglieder → Einstellungen → SEPA).'];
    if (!plan.bankDay) return [400, `Der ${deD(plan.date)} ist kein Bankarbeitstag – bitte einen anderen Tag wählen.`];
    if (plan.tooEarly && !force) return [409, `Frühester Termin ist der ${deD(plan.earliest)} (Vorabinformation ${S('prenotify_days', '14')} Tage + Vorlauf der Bank).`];
    return null;
  }
  admin.post('/collections', PF, (req, res) => {
    if (!C.uhrOk()) return bad(res, C.uhrMsg, 409);
    const b = req.body || {};
    const plan = collectionPlan(b.date);
    const blocked = collectionBlocked(plan, b.force);
    if (blocked) return res.status(blocked[0]).json({ error: blocked[1], earliest: plan.earliest });
    const skip = new Set(Array.isArray(b.skip) ? b.skip.map(Number) : []);
    const txs = plan.ok.filter(x => !skip.has(x.member_id));
    if (!txs.length) return bad(res, 'Keine Lastschriften fällig.');
    const id = makeCollection(plan, txs, plan.zero.flatMap(z => z.charges), uname(req));
    C.audit(req.user, 'SEPA-Einzug erstellt', `${txs.length} Lastschriften, ${euro(txs.reduce((s, x) => s + x.cents, 0))} zum ${deD(plan.date)}`);
    res.json({ ok: true, id });
  });
  /** Einzug mit SEPA-Datei anlegen → id (kind 'getraenke' = Verkaufs-Einzug) */
  function makeCollection(plan, txs, zeroCharges, user, kind = null) {
    let id;
    db.transaction(() => {
      id = Number(db.prepare("INSERT INTO mv_collection(collection_date, msg_id, by_user, kind) VALUES (?, '', ?, ?)").run(plan.date, user, kind).lastInsertRowid);
      const stamp = nowTs().replace(/\D/g, '').slice(0, 12);
      const msgId = `CW${stamp}-${id}`;
      const prevMandates = {};
      const batches = ['FRST', 'RCUR'].map(seq => ({ id: `${msgId}-${seq}`, seqTp: seq, date: plan.date, txs: txs.filter(x => x.seq === seq).map(x => ({
        e2e: `CW${id}-${x.member_id}`, cents: x.cents, mandateId: x.mandate_ref, mandateDate: x.mandate_date, name: x.holder, iban: x.iban, bic: x.bic, text: remittance(x, plan.date) })) }));
      const xmlStr = sepa.buildPain008({ msgId, created: sepa.isoLocal(), initiator: plan.creditor.name, creditor: { name: plan.creditor.name, iban: store.account().iban, bic: store.account().bic, ci: S('creditor_id') }, batches });
      for (const x of txs) {
        const bk = bankRow(x.member_id);
        prevMandates[x.member_id] = { first: bk.mandate_first_used, last: bk.mandate_last_used };
        db.prepare('UPDATE mv_bank SET mandate_first_used = COALESCE(mandate_first_used, ?), mandate_last_used = ? WHERE member_id = ?').run(plan.date, plan.date, x.member_id);
        db.prepare(`UPDATE mv_charge SET status = 'eingezogen', collection_id = ? WHERE id IN (${x.charges.map(() => '?').join(',')})`).run(id, ...x.charges);
      }
      for (const cid of zeroCharges) db.prepare("UPDATE mv_charge SET status = 'bezahlt', paid_at = ?, paid_via = 'verrechnet', collection_id = ?, note = ? WHERE id = ? AND status = 'offen'").run(plan.date, id, `verrechnet (Summe 0 €) mit Einzug ${id}`, cid);   // Verwerfen des Einzugs öffnet sie wieder
      db.prepare('UPDATE mv_collection SET msg_id = ?, count = ?, cents = ?, xml = ?, note = ? WHERE id = ?').run(msgId, txs.length, txs.reduce((s, x) => s + x.cents, 0), xmlStr, JSON.stringify({ prevMandates }), id);
    })();
    return id;
  }

  /* ======================================================= Verkaufs-Einzug in einem Ablauf
     Aus Verkauf › Abrechnung und aus „Beiträge“: offene Verkaufskonten + schon offene Verkaufs-Posten → Lauf → Einzug mit SEPA-Datei.
     Nur Verkauf (getrennt von Beiträgen). Wer nicht per Lastschrift zahlen kann, bleibt auf dem Verkaufskonto offen. */
  async function drinksPlan(date) {
    const day = isDate(date) ? date : sepa.earliestCollection(today(), parseInt(S('prenotify_days', '14'), 10) || 14);   // Vorschlag: frühester Termin
    const pv = await preview({ onlyDrinks: true, due: day });
    const plan = collectionPlan(day, { kind: 'getraenke', extra: pv.positions.map(p => ({ member_id: p.member_id, cents: p.cents, text: p.text, due_date: p.due_date, kind: 'getraenke' })) });
    const old = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(cents),0) cents FROM mv_charge WHERE kind = 'getraenke' AND status = 'offen' AND collection_id IS NULL AND due_date <= ?").get(day);
    return { ...plan, pv, existing: old.n ? old : null, notMembers: (pv.drinks && pv.drinks.notMembers) || [] };
  }
  admin.post('/drinks-collection/preview', PF, ar(async (req, res) => { const { pv, ...plan } = await drinksPlan((req.body || {}).date); res.json(plan); }));
  admin.post('/drinks-collection', PF, ar(async (req, res) => {
    if (!C.uhrOk()) return bad(res, C.uhrMsg, 409);
    const b = req.body || {};
    const plan = await drinksPlan(b.date);
    const blocked = collectionBlocked(plan, b.force);
    if (blocked) return res.status(blocked[0]).json({ error: blocked[1], earliest: plan.earliest });
    const skip = new Set(Array.isArray(b.skip) ? b.skip.map(Number) : []);
    // abgewählte Zahler und alle, die nicht per Lastschrift gehen, bleiben auf dem Verkaufskonto offen; Summe 0 € wird verrechnet
    const payers = new Set([...plan.ok.map(x => x.member_id).filter(id => !skip.has(id)), ...plan.zero.map(z => z.member_id)]);
    if (!plan.ok.some(x => payers.has(x.member_id))) return bad(res, 'Keine Lastschriften fällig.');
    const user = uname(req);
    let run = null, id, txs;
    try {
      db.transaction(() => {
        const pos = plan.pv.positions.filter(p => payers.has(p.member_id));
        if (pos.length) run = makeRun({ onlyDrinks: true }, plan.pv, pos, user);
        const now = collectionPlan(plan.date, { kind: 'getraenke' });   // mit den eben angelegten Posten
        txs = now.ok.filter(x => payers.has(x.member_id));
        if (!txs.length) throw fachlich('Keine Lastschriften fällig.');
        id = makeCollection(now, txs, now.zero.filter(z => payers.has(z.member_id)).flatMap(z => z.charges), user, 'getraenke');
      })();
    } catch (e) { if (e.fachlich) return bad(res, e.message); throw e; }
    const cents = txs.reduce((s, x) => s + x.cents, 0);
    C.audit(req.user, 'Verkaufs-Einzug erstellt', `${txs.length} Lastschriften, ${euro(cents)} zum ${deD(plan.date)}${run ? ` (Lauf ${run.run}: ${run.count} Posten aus den Verkaufskonten)` : ''}`);
    res.json({ ok: true, id, run: run && run.run, count: txs.length, cents });
  }));
  const collOr404 = (req, res) => { const c = db.prepare('SELECT * FROM mv_collection WHERE id = ?').get(int(req.params.id)); if (!c) bad(res, 'Nicht gefunden.', 404); return c; };
  admin.get('/collections', PF, (req, res) => res.json(db.prepare(`SELECT id, collection_date, msg_id, count, cents, status, prenotified_at, letters_at, file_at, booked_at, by_user, created_at, kind,
    (SELECT COUNT(DISTINCT member_id) FROM mv_charge c WHERE c.collection_id = k.id AND c.returns > 0) AS returned FROM mv_collection k ORDER BY id DESC LIMIT 60`).all()));
  admin.get('/collections/:id', PF, (req, res) => {
    const k = collOr404(req, res); if (!k) return;
    const rows = db.prepare(`SELECT c.member_id, m.name, p.email, p.member_no, SUM(c.cents) cents, COUNT(*) n, group_concat(c.text, ' · ') texts, MIN(c.status) status
      FROM mv_charge c JOIN members m ON m.id = c.member_id LEFT JOIN mv_person p ON p.member_id = c.member_id WHERE c.collection_id = ? GROUP BY c.member_id ORDER BY name_key(m.name, m.kind)`).all(k.id);
    const returned = db.prepare(`SELECT DISTINCT c.member_id FROM mv_charge c WHERE c.note LIKE ? `).all(`%Rücklastschrift Einzug ${k.id}%`).map(r => r.member_id);
    res.json({ ...k, xml: undefined, note: undefined, rows: rows.map(r => ({ ...r, returned: returned.includes(r.member_id) })), returnedOnly: returned.filter(id => !rows.some(r => r.member_id === id)).map(id => ({ member_id: id, name: payerName(id) })),
      runs: k.status === 'erstellt' ? collectionRuns(k.id) : [] });
  });
  admin.get('/collections/:id/xml', PF, (req, res) => {
    const k = collOr404(req, res); if (!k) return;
    if (k.status === 'verworfen' || !k.xml) return bad(res, 'Dieser Einzug wurde verworfen – es gibt keine Datei mehr.', 410);
    db.prepare('UPDATE mv_collection SET file_at = ? WHERE id = ?').run(nowTs(), k.id);   // Schritt 2 des Einzugs: „geholt am …“
    C.audit(req.user, 'SEPA-Datei heruntergeladen', `Einzug ${k.id} (${k.count} Lastschriften, ${euro(k.cents)})`);
    res.set({ 'Content-Type': 'application/xml; charset=utf-8', 'Content-Disposition': `attachment; filename="SEPA-Lastschrift_${k.collection_date}_${k.id}.xml"`, 'Cache-Control': 'no-store' }).send(k.xml);
  });
  const zuFrueh = d => `Die Bank zieht erst am ${deD(d)} ein. „Zahlung erfolgt“ geht ab diesem Tag.`;
  const vorEinzug = d => `Das Geld kann nicht vor dem Einzugstag (${deD(d)}) gutgeschrieben sein – bitte das Datum prüfen.`;
  admin.post('/collections/:id/booked', PF, (req, res) => {
    const k = collOr404(req, res); if (!k) return;
    if (k.status !== 'erstellt') return bad(res, 'Dieser Einzug ist schon verbucht oder verworfen.');
    if (today() < k.collection_date) return bad(res, zuFrueh(k.collection_date));
    const date = isDate((req.body || {}).date) ? req.body.date : k.collection_date;
    if (date < k.collection_date) return bad(res, vorEinzug(k.collection_date));
    db.transaction(() => {
      db.prepare("UPDATE mv_charge SET status = 'bezahlt', paid_at = ?, paid_via = 'lastschrift' WHERE collection_id = ? AND status = 'eingezogen'").run(date, k.id);
      db.prepare("UPDATE mv_collection SET status = 'gebucht', booked_at = ? WHERE id = ?").run(nowTs(), k.id);
    })();
    C.audit(req.user, 'SEPA-Einzug als bezahlt verbucht', `Einzug ${k.id}: ${euro(k.cents)}`);
    res.json({ ok: true });
  });
  /** Lastschrift gutgeschrieben: Posten „im Einzug“ als bezahlt buchen; Einzüge, in denen nichts mehr „im Einzug“ steht, gelten als verbucht → { n, cents, ids } */
  function debitPaid(ids, date) {
    let n = 0, cents = 0; const done = [];
    db.transaction(() => {
      for (const c of ids.length ? db.prepare(`SELECT * FROM mv_charge WHERE id IN (${ids.map(() => '?').join(',')}) AND status = 'eingezogen'`).all(...ids) : []) {
        db.prepare("UPDATE mv_charge SET status = 'bezahlt', paid_at = ?, paid_via = 'lastschrift' WHERE id = ?").run(date, c.id); n++; cents += c.cents; done.push(c.id);
      }
      for (const k of db.prepare("SELECT id FROM mv_collection WHERE status = 'erstellt'").all())
        if (!db.prepare("SELECT 1 FROM mv_charge WHERE collection_id = ? AND status = 'eingezogen'").get(k.id) && db.prepare("SELECT 1 FROM mv_charge WHERE collection_id = ? AND status = 'bezahlt'").get(k.id))
          db.prepare("UPDATE mv_collection SET status = 'gebucht', booked_at = ? WHERE id = ?").run(nowTs(), k.id);
    })();
    return { n, cents, ids: done };
  }
  sh.debitPaid = debitPaid;
  /* Zahlung erfolgt: Posten „im Einzug“ (Lastschrift ohne Rückläufer) gesammelt als bezahlt buchen – vom Kassierer, wenn nichts zurückkam */
  admin.post('/charges/paid', PF, (req, res) => {
    const b = req.body || {};
    const ids = (Array.isArray(b.ids) ? b.ids : []).map(Number).filter(Number.isInteger).slice(0, 5000);
    if (!ids.length) return bad(res, 'Bitte Posten auswählen.');
    const date = isDate(b.date) ? b.date : today();
    // dieselbe Sperre wie im Einzug: vor dem Einzugstag kann kein Geld da sein
    const spaet = db.prepare(`SELECT MAX(k.collection_date) d FROM mv_charge c JOIN mv_collection k ON k.id = c.collection_id WHERE c.status = 'eingezogen' AND c.id IN (SELECT value FROM json_each(?))`).get(JSON.stringify(ids)).d;
    if (spaet && today() < spaet) return bad(res, zuFrueh(spaet));
    if (spaet && date < spaet) return bad(res, vorEinzug(spaet));
    const { n, cents } = debitPaid(ids, date);
    if (!n) return bad(res, 'Keiner der Posten ist (noch) im Einzug.');
    C.audit(req.user, 'Lastschrift: Zahlung erfolgt', `${n} Posten, ${euro(cents)} (Gutschrift ${deD(date)})`);
    res.json({ ok: true, count: n, cents });
  });
  admin.post('/collections/:id/return', PF, (req, res) => {
    const k = collOr404(req, res); if (!k) return;
    const b = req.body || {}; const payer = int(b.member_id);
    const fee = b.fee_cents !== undefined ? Math.max(0, int(b.fee_cents)) : parseInt(S('return_fee_cents', '0'), 10) || 0;
    const reason = one(b.reason, 80) || 'Rücklastschrift';
    let r;
    try { r = debitReturn(k, payer, { fee, reason, revoke: Boolean(b.revokeMandate), user: uname(req) }); } catch (e) { if (e.fachlich) return bad(res, e.message); throw e; }
    C.audit(req.user, 'Rücklastschrift erfasst', `${payerName(payer)}: ${euro(r.cents)} – ${reason}${fee ? ', Gebühr ' + euro(fee) : ''}${r.blocked ? ' – zweite Rücklastschrift: ab jetzt vom Einzug ausgenommen' : ''}`);
    res.json({ ok: true, blocked: r.blocked });
  });
  /** Rücklastschrift eines Zahlers aus einem Einzug (von Hand und aus dem Kontoauszug): Posten wieder offen, Gebühr als Posten, Mandat ggf. sperren;
   *  ab der zweiten Rücklastschrift ist der Zahler vom Einzug ausgenommen (mv_person.debit_blocked)
   *  → { cents, charges: [{ id, status, collection_id, paid_at, paid_via, note }] (Stand davor), feeId, revoked: vorheriges mandate_revoked | undefined,
   *      blocked: jetzt ausgenommen, debit: { returns, blocked } (Stand davor – für das Zurücknehmen) } */
  function debitReturn(k, payer, { fee, reason, revoke, user }) {
    if (fee > MAX_CENTS) throw fachlich('Die Gebühr ist zu hoch.');
    const list = db.prepare("SELECT * FROM mv_charge WHERE collection_id = ? AND member_id = ? AND status IN ('eingezogen','bezahlt')").all(k.id, payer);
    if (!list.length) throw fachlich('Für dieses Mitglied gibt es in diesem Einzug nichts zurückzubuchen.');
    let feeId = null, revoked, blocked = false;
    const prev = db.prepare('SELECT debit_returns, debit_blocked FROM mv_person WHERE member_id = ?').get(payer) || { debit_returns: 0, debit_blocked: null };
    db.transaction(() => {
      for (const c of list) db.prepare("UPDATE mv_charge SET status = 'offen', collection_id = NULL, paid_at = NULL, paid_via = NULL, returns = returns + 1, note = ? WHERE id = ?").run(`Rücklastschrift Einzug ${k.id}: ${reason}`, c.id);
      // Regel (Entscheidung des Vereins): nach der zweiten Rücklastschrift desselben Zahlers nur noch Überweisung und Mahnung – Mandat bleibt eingetragen, aufheben von Hand
      blocked = !prev.debit_blocked && (prev.debit_returns || 0) + 1 >= 2;
      db.prepare('UPDATE mv_person SET debit_returns = debit_returns + 1, debit_blocked = COALESCE(debit_blocked, ?) WHERE member_id = ?').run(blocked ? today() : null, payer);
      if (fee) feeId = Number(db.prepare("INSERT INTO mv_charge(member_id, kind, text, cents, due_date, created_by, note) VALUES (?, 'ruecklastschrift', ?, ?, ?, ?, ?)").run(payer, `Gebühr Rücklastschrift vom ${deD(k.collection_date)}`, fee, today(), user, `Rücklastschrift Einzug ${k.id}: ${reason}`).lastInsertRowid);
      if (revoke) { revoked = (bankRow(payer) || {}).mandate_revoked || null; db.prepare('UPDATE mv_bank SET mandate_revoked = ? WHERE member_id = ?').run(today(), payer); }
      collectionRecount(k.id);
    })();
    const cents = list.reduce((s, c) => s + c.cents, 0);
    store.hist(payer, user, 'Rücklastschrift', null, `${euro(cents)} (${reason})${revoke ? ', Mandat gesperrt' : ''}${blocked ? ', ab jetzt vom Einzug ausgenommen (2 Rücklastschriften)' : ''}`);
    return { cents, charges: list.map(c => ({ id: c.id, status: c.status, collection_id: c.collection_id, paid_at: c.paid_at, paid_via: c.paid_via, note: c.note, dunning_level: c.dunning_level })), feeId, revoked, blocked,
      debit: { returns: prev.debit_returns || 0, blocked: prev.debit_blocked || null } };
  }
  const collectionRecount = id => {
    const left = db.prepare('SELECT COUNT(*) n, COALESCE(SUM(cents),0) c FROM mv_charge WHERE collection_id = ?').get(id);
    db.prepare('UPDATE mv_collection SET count = (SELECT COUNT(DISTINCT member_id) FROM mv_charge WHERE collection_id = ?), cents = ? WHERE id = ?').run(id, left.c, id);
  };
  sh.debitReturn = debitReturn; sh.collectionRecount = collectionRecount;
  /** Läufe, aus denen die Posten eines Einzugs stammen – undo: nach dem Verwerfen wäre der ganze Lauf wieder offen und zurücknehmbar */
  const collectionRuns = id => db.prepare('SELECT id, kind, created_at, count, cents FROM mv_run WHERE id IN (SELECT run_id FROM mv_charge WHERE collection_id = ?) ORDER BY id').all(id)
    .map(r => ({ ...r, undo: !db.prepare("SELECT 1 FROM mv_charge WHERE run_id = ? AND status != 'offen' AND COALESCE(collection_id, 0) != ?").get(r.id, id) }));
  admin.delete('/collections/:id', PF, (req, res) => {
    const k = collOr404(req, res); if (!k) return;
    if (k.status !== 'erstellt') return bad(res, 'Ein verbuchter Einzug kann nicht verworfen werden – einzelne Lastschriften über „Rücklastschrift“ zurückbuchen.');
    const note = JSON.parse(k.note || '{}');
    // ?runs=1: auch die Läufe zurücknehmen (Verkaufskonten wieder offen) – alles oder nichts
    const runs = req.query.runs === '1' ? collectionRuns(k.id).filter(r => r.undo) : [];
    try {
      db.transaction(() => {
        db.prepare("UPDATE mv_charge SET status = 'offen', collection_id = NULL WHERE collection_id = ?").run(k.id);
        for (const [mid, v] of Object.entries(note.prevMandates || {})) db.prepare('UPDATE mv_bank SET mandate_first_used = ?, mandate_last_used = ? WHERE member_id = ?').run(v.first, v.last, int(mid));
        db.prepare("UPDATE mv_collection SET status = 'verworfen', xml = NULL WHERE id = ?").run(k.id);
        for (const r of runs) {
          try { undoRun(db.prepare('SELECT * FROM mv_run WHERE id = ?').get(r.id)); } catch (e) { if (e.fachlich) e.message = `Lauf vom ${deD(r.created_at.slice(0, 10))} lässt sich nicht zurücknehmen: ${e.message} Der Einzug wurde nicht verworfen.`; throw e; }
        }
      })();
    } catch (e) { if (e.fachlich) return bad(res, e.message); throw e; }
    C.audit(req.user, 'SEPA-Einzug verworfen', `Einzug ${k.id} (${k.count} Lastschriften, ${euro(k.cents)})${runs.length ? `, ${runs.length === 1 ? 'Lauf' : runs.length + ' Läufe'} zurückgenommen` : ''}`);
    res.json({ ok: true, runs: runs.length });
  });

  /* Vorabinformation (Pre-Notification) */
  function prenoteText(k, r, bk) {
    const cl = club();
    return [`Guten Tag ${r.name},`, '', `wir buchen am ${deD(k.collection_date)} den Betrag von ${euro(r.cents)} per SEPA-Lastschrift von Ihrem Konto ab:`, '',
      ...r.texts.split(' · ').map(t => `- ${t}`), '', `Konto: ${sepa.maskIban(bk.iban)}`, `Mandatsreferenz: ${bk.mandate_ref}`, `Gläubiger-Identifikationsnummer: ${cl.ci}`, '',
      'Bitte sorgen Sie für ausreichende Deckung. Eine Rücklastschrift verursacht Gebühren.', '', 'Viele Grüße', cl.name].join('\n');
  }
  /** Vorabinformation als E-Mail – dieselbe für Versand, Vorschau und Muster (Mailart mitglieder.vorabinfo) */
  const prenoteMail = (k, r, bk, user) => ({ mailart: 'mitglieder.vorabinfo', to: r.email, subject: `Ankündigung SEPA-Lastschrift zum ${deD(k.collection_date)} – ${club().name}`, text: prenoteText(k, r, bk),
    log: { art: 'vorabinfo', memberId: r.member_id, by: user || null, name: r.name } });
  const prenoteRows = id => db.prepare(`SELECT c.member_id, m.name, p.email, SUM(c.cents) cents, group_concat(c.text, ' · ') texts FROM mv_charge c JOIN members m ON m.id = c.member_id LEFT JOIN mv_person p ON p.member_id = c.member_id
      WHERE c.collection_id = ? GROUP BY c.member_id`).all(id);
  /* Vorschau: q = { collection } – alle Zahler mit E-Mail, durchblätterbar */
  sh.mailArten.push({ id: 'vorabinfo', name: 'SEPA-Vorabinformation', anlass: 'Beim Einzug › „1. Vorabinformation“ – Betrag, Termin, Mandatsreferenz und Gläubiger-ID je Zahler.', empfaenger: 'Zahler', recht: ['mitglieder_finanzen'],
    muster: () => prenoteMail({ collection_date: sepa.earliestCollection(today(), parseInt(S('prenotify_days', '14'), 10) || 14) },
      { member_id: null, name: 'Max Mustermann', email: sh.MUSTER_AN, cents: 12000, texts: `Mitgliedsbeitrag ${today().slice(0, 4)} · Abteilung Tennis` }, { iban: 'DE02120300000000202051', mandate_ref: store.mandateRefFor('1001') }, null),
    vorschau: (q, req) => {
      sh.vorschauVerein(req);
      const k = db.prepare('SELECT * FROM mv_collection WHERE id = ?').get(int(q.collection)); if (!k) throw sh.fehler('Einzug nicht gefunden.', 404);
      const rows = prenoteRows(k.id).filter(r => r.email);
      return rows.map(r => prenoteMail(k, r, bankRow(r.member_id), req.user));
    } });
  /* Vorabinformation per E-Mail im Hintergrund (ctx.versand): sofortige Antwort mit Auftragsnummer, Fortschritt im Fenster, je Einzug höchstens ein Versand */
  C.versand.art('vorabinfo', {
    async item(it, job, send) {
      const k = db.prepare('SELECT * FROM mv_collection WHERE id = ?').get(job.params.collection); if (!k) return { skip: 'Einzug gelöscht' };
      const r = prenoteRows(k.id).find(x => x.member_id === it.member_id); if (!r) return { skip: 'nicht mehr im Einzug' };
      if (!r.email) return { skip: 'keine E-Mail-Adresse' };
      return send(prenoteMail(k, r, bankRow(r.member_id), job.by));
    },
    done(job, st) { C.audit(job.by, 'Vorabinformation versendet', `Einzug ${job.params.collection}: ${st.ok + st.waiting} E-Mails${st.failed.length ? `, ${st.failed.length} fehlgeschlagen` : ''}${job.params.missing ? `, ${job.params.missing} ohne E-Mail` : ''}`); },
  });
  admin.post('/collections/:id/prenotify', PF, rateLimit('mvpre', 6, 10 * 60000), (req, res) => {
    const k = collOr404(req, res); if (!k) return;
    if (!C.mail.ready()) return bad(res, 'Kein Postfach eingerichtet (Einstellungen → Postfach).');
    { const cur = C.versand.running(`vorabinfo:${k.id}`); if (cur) return res.status(409).json({ error: 'Die Vorabinformation wird gerade verschickt.', job: cur, running: true }); }
    const rows = prenoteRows(k.id), missing = rows.filter(r => !r.email).map(r => r.name);
    const j = C.versand.start({ art: 'vorabinfo', key: `vorabinfo:${k.id}`, title: 'Vorabinformation', params: { collection: k.id, missing: missing.length }, items: rows.filter(r => r.email).map(r => ({ member_id: r.member_id })), by: req.user });
    db.prepare('UPDATE mv_collection SET prenotified_at = ? WHERE id = ?').run(nowTs(), k.id);
    res.json({ ok: true, job: j.id, total: rows.length - missing.length, missing });
  });
  admin.get('/collections/:id/letters.pdf', PF, ar(async (req, res) => {
    const k = collOr404(req, res); if (!k) return;
    const rows = db.prepare(`SELECT c.member_id, m.name, p.email, SUM(c.cents) cents, group_concat(c.text, ' · ') texts FROM mv_charge c JOIN members m ON m.id = c.member_id LEFT JOIN mv_person p ON p.member_id = c.member_id
      WHERE c.collection_id = ? GROUP BY c.member_id ORDER BY name_key(m.name, m.kind)`).all(k.id).filter(r => req.query.all || !r.email);
    if (!rows.length) return bad(res, 'In diesem Einzug haben alle Zahler eine E-Mail-Adresse – es gibt keine Briefe.', 404);
    const buf = await pdf.letters(club(), rows.map(r => ({ person: personOf(r.member_id), name: r.name, title: 'Ankündigung SEPA-Lastschrift', body: prenoteText(k, r, bankRow(r.member_id)).split('\n').slice(2).join('\n') })));
    db.prepare('UPDATE mv_collection SET letters_at = ? WHERE id = ?').run(nowTs(), k.id);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="Vorabinformation_${k.collection_date}.pdf"` }).send(buf);
  }));

  /* ======================================================= Rechnungen & Mahnungen */
  function nextInvoiceNo(skip = 0) {   // skip: so viele Nummern davor sind in derselben Vorschau schon „vergeben“
    const y = today().slice(0, 4);
    const last = db.prepare("SELECT invoice_no FROM mv_charge WHERE invoice_no LIKE ? ORDER BY invoice_no DESC LIMIT 1").get(`RE-${y}-%`);
    const n = (last ? parseInt(last.invoice_no.split('-')[2], 10) + 1 : 1) + skip;
    return `RE-${y}-${String(n).padStart(4, '0')}`;
  }
  /** Rechnungsnummer für Posten ohne Nummer (eine neue für alle, wenn keiner eine hat) → Nummer für Kopf und Verwendungszweck */
  function invoiceNo(list, peek = false) {   // peek: nur ansehen (Vorschau der E-Mail) – die nächste Nummer wird nicht vergeben; Zahl = so viele neue Nummern kommen davor
    let no = (list.find(c => c.invoice_no) || {}).invoice_no || null;
    if (!no && peek !== false) return nextInvoiceNo(peek === true ? 0 : peek);
    if (!no) { no = nextInvoiceNo(); db.prepare(`UPDATE mv_charge SET invoice_no = ? WHERE id IN (${list.map(() => '?').join(',')})`).run(no, ...list.map(c => c.id)); for (const c of list) c.invoice_no = no; }
    return no;
  }
  /** braucht der Zahler beim Versand eine neue Rechnungsnummer? (offene Posten, keiner mit Nummer) – für die Nummern der Vorschau in Versandreihenfolge */
  const needsNo = list => list.length > 0 && !list.some(c => c.invoice_no);
  /** Vorschau mehrerer Rechnungen/Mahnungen: Nummer, die der Eintrag i beim Versand bekäme = nächste Nummer + Zahl der Einträge davor, die auch eine neue brauchen */
  const peekOffset = (lists, i) => lists.slice(0, i).filter(needsNo).length;
  sh.invoiceNo = invoiceNo; sh.club = club; sh.peekOffset = peekOffset;
  /** Wer zahlt per Überweisung? Zahlungsart Rechnung/bar – oder Lastschrift, aber nach 2 Rücklastschriften vom Einzug ausgenommen */
  const payWay = p => (p.debit_blocked && (p.payment || 'lastschrift') === 'lastschrift' ? 'ueberweisung' : p.payment);
  sh.payWay = payWay;
  async function invoiceFor(payer, peek = false) {
    const list = db.prepare("SELECT * FROM mv_charge WHERE member_id = ? AND status = 'offen' ORDER BY due_date, id").all(payer);
    if (!list.length) return null;
    const no = invoiceNo(list, peek);
    const buf = await pdf.invoice(club(), { person: personOf(payer), name: payerName(payer), no, date: today(), charges: list, payment: payWay(personOf(payer)), mandate: bankRow(payer) });
    return { buf, no, list, total: list.reduce((s, c) => s + c.cents, 0) };
  }
  admin.get('/invoice.pdf', PF, ar(async (req, res) => {
    const r = await invoiceFor(int(req.query.member));
    if (!r) return bad(res, 'Keine offenen Posten.', 404);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${r.no}.pdf"` }).send(r.buf);
  }));
  /** Rechnungs-E-Mail – dieselbe für Versand, Vorschau und Muster (Mailart mitglieder.rechnung) */
  const invoiceMail = (to, name, id, inv, user) => ({ mailart: 'mitglieder.rechnung', to, subject: `Rechnung ${inv.no} – ${club().name}`, text: [`Guten Tag ${name},`, '', `anbei die Rechnung ${inv.no} über ${euro(inv.total)}.`, '', 'Die Einzelheiten stehen im angehängten PDF.', '', 'Viele Grüße', club().name].join('\n'),
    attachments: [{ filename: `${inv.no}.pdf`, content: inv.buf }], log: { art: 'rechnung', memberId: id, by: user || null, name } });
  /* Vorschau: q = { member_ids } wie ausgewählt – vergibt keine Rechnungsnummer */
  sh.mailArten.push({ id: 'rechnung', name: 'Rechnung', anlass: 'Unter Rechnungen & Mahnungen › „Ausgewählte per E-Mail senden“ – offene Posten als PDF.', empfaenger: 'Zahler (Zahlungsart Rechnung/bar)', recht: ['mitglieder_finanzen'],
    muster: async () => {
      const no = `RE-${today().slice(0, 4)}-0042`, list = [{ due_date: today(), text: `Mitgliedsbeitrag ${today().slice(0, 4)}`, cents: 12000 }, { due_date: today(), text: 'Abteilung Tennis', cents: 6000 }];
      const buf = await pdf.invoice(club(), { person: { first_name: 'Max', last_name: 'Mustermann', street: 'Musterweg 1', zip: '12345', city: 'Musterstadt' }, name: 'Max Mustermann', no, date: today(), charges: list, payment: 'ueberweisung', mandate: null });
      return invoiceMail(sh.MUSTER_AN, 'Max Mustermann', null, { no, buf, total: 18000 }, null);
    },
    vorschau: (q, req) => {
      sh.vorschauVerein(req);
      const ids = (Array.isArray(q.member_ids) ? q.member_ids.map(Number).filter(Boolean).slice(0, 500) : []).filter(id => personOf(id).email && db.prepare("SELECT 1 FROM mv_charge WHERE member_id = ? AND status = 'offen'").get(id));
      const open = id => db.prepare("SELECT * FROM mv_charge WHERE member_id = ? AND status = 'offen'").all(id);
      return { total: ids.length, item: async i => invoiceMail(personOf(ids[i]).email, payerName(ids[i]), ids[i], await invoiceFor(ids[i], peekOffset(ids.map(open), i)), req.user) };
    } });
  /* Rechnungen per E-Mail (Mahnungen: lib/mahnung.js) */
  C.versand.art('rechnung', {
    async item(it, job, send) {
      const p = personOf(it.member_id); if (!p.email) return { skip: 'keine E-Mail-Adresse' };
      const inv = await invoiceFor(it.member_id); if (!inv) return { skip: 'keine offenen Posten mehr' };
      return send(invoiceMail(p.email, payerName(it.member_id), it.member_id, inv, job.by));
    },
    done(job, st) { C.audit(job.by, 'Rechnungen versendet', `${st.ok + st.waiting} E-Mails${st.failed.length ? `, ${st.failed.length} fehlgeschlagen` : ''}${job.params.missing ? `, ${job.params.missing} ohne E-Mail` : ''}`); },
  });
  C.versand.routen(admin, PF);   // Stand der Versände (Rechnungen, Vorabinformation, Mahnungen): GET versand?ids=…
  /* Rechnungen per E-Mail im Hintergrund (Mahnungen: lib/mahnung.js) – sofortige Antwort mit Auftragsnummer, höchstens ein Rechnungsversand gleichzeitig */
  admin.post('/invoices/send', PF, rateLimit('mvinv', 10, 10 * 60000), ar(async (req, res) => {
    const b = req.body || {};
    if (!C.mail.ready()) return bad(res, 'Kein Postfach eingerichtet (Einstellungen → Postfach).');
    { const cur = C.versand.running('rechnungen'); if (cur) return res.status(409).json({ error: 'Rechnungen werden gerade verschickt – unten siehst du den Fortschritt.', job: cur, running: true }); }
    const ids = [...new Set(Array.isArray(b.member_ids) ? b.member_ids.map(Number).filter(Boolean) : [])].slice(0, 500);
    const missing = ids.filter(id => !personOf(id).email), send = ids.filter(id => personOf(id).email);
    const j = send.length ? C.versand.start({ art: 'rechnung', key: 'rechnungen', title: 'Rechnungen', params: { missing: missing.length }, items: send.map(id => ({ member_id: id })), by: req.user }) : null;
    res.json({ ok: true, job: j ? j.id : null, total: send.length, missing: missing.map(payerName).sort((a, b) => nameKey(a, 'mitglied').localeCompare(nameKey(b, 'mitglied'), 'de')).map(n => lastFirst(n, 'mitglied')) });   // „Nachname, Vorname“, sortiert
  }));
  /* Übersicht Finanzen */
  admin.get('/finance', PF, (req, res) => {
    // Jahr = Geschäftsjahr des Vereins (Kern, ctx.geschaeftsjahr); „year“ ist das Startjahr, angezeigt als „2026“ bzw. „2026/27“
    const G = C.geschaeftsjahr, yn = /^\d{4}$/.test(String(req.query.year || '')) ? +req.query.year : G.yearOf(today()), r = G.range(yn);
    const sum = (where, ...a) => db.prepare(`SELECT COALESCE(SUM(cents),0) c, COUNT(*) n FROM mv_charge WHERE ${where}`).get(...a);
    // wie die Buchungen (gobdTables): Eingänge am Zahltag, auch wenn der Posten später storniert wurde; Rückzahlungen am Tag der Rückzahlung
    const bezahlt = (from, to) => { const a = sum("(status = 'bezahlt' OR (status = 'storniert' AND refund_via IS NOT NULL)) AND substr(paid_at,1,10) BETWEEN ? AND ?", from, to);
      return { c: a.c - sum("status = 'storniert' AND refund_via IN ('bar','ueberweisung') AND refund_at BETWEEN ? AND ?", from, to).c, n: a.n }; };
    res.json({ year: G.label(yn), from: r.from, to: r.to,
      // Forderungen und Guthaben getrennt: So ist „davon überfällig“ immer ein Teil von „Offen“
      open: sum("status = 'offen' AND cents > 0"), credit: (g => ({ c: -g.c, n: g.n }))(sum("status = 'offen' AND cents < 0")), overdue: sum("status = 'offen' AND cents > 0 AND due_date < ?", today()),
      inCollection: sum("status = 'eingezogen'"),
      paidYear: bezahlt(r.from, r.to), billedYear: sum("status != 'storniert' AND due_date BETWEEN ? AND ?", r.from, r.to),
      byKind: db.prepare("SELECT kind, COALESCE(SUM(cents),0) c FROM mv_charge WHERE status != 'storniert' AND due_date BETWEEN ? AND ? GROUP BY kind").all(r.from, r.to),
      ready: { creditor: Boolean(S('creditor_id')), iban: Boolean(store.account().iban), mail: C.mail.ready() }, earliest: sepa.earliestCollection(today(), parseInt(S('prenotify_days', '14'), 10) || 14),
      drinksDue: S('drinks_due', ''), drinksOpen: C.drinks.active() ? C.drinks.open().rows.filter(r => r.kind === 'mitglied').reduce((s, r) => s + r.total_cents, 0) : null });
  });

  /* ======================================================= für den Verkauf (Kern) */
  /** Verkauf › Abrechnung: Lässt sich per Lastschrift einziehen (Gläubiger-ID und Vereinskonto eingetragen)? */
  C.hooks.lastschriftBereit = () => Boolean(S('creditor_id') && store.account().iban);
  /** Verkauf › Abrechnung: offene Verkaufs-Posten, damit nichts übersehen wird */
  C.hooks.drinksOpenCharges = () => db.prepare(`SELECT c.id, c.text, c.cents, c.due_date, m.name AS payer, m.kind AS payer_kind FROM mv_charge c JOIN members m ON m.id = c.member_id
    WHERE c.kind = 'getraenke' AND c.status = 'offen' ORDER BY name_key(m.name, m.kind), c.due_date, c.id`).all();
  /** Storno einer abgerechneten Buchung: Wo ist sie abgerechnet? → { text, billed, undo: { run, count, cents } | null } oder null (nicht aus einem Lauf) */
  C.hooks.drinksSettlementInfo = ({ batch, memberId }) => {
    const run = db.prepare('SELECT * FROM mv_run WHERE drinks_batch = ?').get(String(batch || ''));
    if (!run) return null;
    const c = db.prepare("SELECT * FROM mv_charge WHERE run_id = ? AND kind = 'getraenke' AND COALESCE(for_member_id, member_id) = ? ORDER BY status = 'storniert', id DESC LIMIT 1").get(run.id, int(memberId));
    const coll = c && c.collection_id ? db.prepare('SELECT collection_date FROM mv_collection WHERE id = ?').get(c.collection_id) : null;
    const state = !c ? '' : c.status === 'offen' ? 'Posten noch offen, nichts eingezogen' : c.status === 'eingezogen' ? `in der Lastschrift zum ${deD(coll.collection_date)}` : c.status === 'bezahlt' ? `bezahlt am ${deD(c.paid_at)}` : 'Posten storniert';
    const free = !db.prepare("SELECT 1 FROM mv_charge WHERE run_id = ? AND status != 'offen'").get(run.id);
    return { text: `${run.kind === 'getraenke' ? 'Verkaufs-Einzug' : 'Beitragslauf'} der Mitglieder vom ${deD(run.created_at.slice(0, 10))}${state ? ' – ' + state : ''}`, billed: !c || c.status !== 'storniert',
      undo: free && run.kind === 'getraenke' ? { run: run.id, count: run.count, cents: run.cents } : null };
  };
  /** Verkaufs-Lauf zurücknehmen (aus dem Storno-Dialog im Verkauf) – nur solange daraus nichts eingezogen ist */
  C.hooks.drinksSettlementUndo = ({ batch, user }) => {
    const run = db.prepare("SELECT * FROM mv_run WHERE drinks_batch = ? AND kind = 'getraenke'").get(String(batch || ''));
    if (!run) throw new Error('Dieser Verkaufs-Einzug ist nicht mehr da.');
    undoRun(run);
    C.audit(user, 'Beitragslauf zurückgenommen', `Lauf ${run.id} (Verkauf): ${run.count} Positionen, ${euro(run.cents)} – aus dem Storno im Verkauf`);
    return true;
  };
}

module.exports = { register, ZWECK_VORGABE };

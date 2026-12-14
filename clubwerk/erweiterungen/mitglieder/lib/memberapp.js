'use strict';
/**
 * „Meine Daten“ in der Mitglieder-App (für jedes gekoppelte Handy, ohne eigene Freischaltung):
 *  - eigene Stammdaten, Familie, Beiträge, offene Posten und Lastschriften ansehen
 *  - Änderungen melden (Adresse, Telefon, E-Mail, Einwilligungen) → Vorstand bestätigt
 *  - neue Bankverbindung mit Unterschrift auf dem Handy (neues SEPA-Mandat als PDF)
 *  - Kündigung einreichen (mit Termin nach Satzung)
 *  - Namensänderung melden (Hochzeit, Scheidung) → Vorstand bestätigt, der bisherige Name bleibt als „früherer Name“
 * In der Verwaltung: Liste der Änderungswünsche, Übernehmen / Ablehnen (das Mitglied bekommt eine E-Mail).
 */
const pdf = require('./pdf');
const giro = require('../../../src/girocode');
const { lastFirst } = require('../../../src/db');   // Namen immer „Nachname, Vorname“

function register(sh) {
  const { LABEL, C, store, sepa, fees, one, txt, mailOk, euro, deD, uname, ar, personRow, bankRow, mandateState, savePerson, saveDocument, consentList, exitMember, zusatzFor } = sh;
  const { S, today, nowTs } = store;
  const { need, bad, int } = C;
  const db = C.db, admin = C.admin, M = C.member;
  // Tresor gesperrt (nach einem Neustart): eigene Daten erst wieder nach dem Entsperren – sonst sähe das Mitglied leere Felder
  // Ausnahme: Ausweise prüfen braucht nur den öffentlichen Schlüssel und Namen/Nummer (nicht verschlüsselt) – das geht auch gesperrt (lib/ausweis.js)
  M.use((req, res, next) => (C.require('./vault').locked() && req.path !== '/ausweis/pruefen' ? res.status(423).json({ error: 'Deine Daten sind gerade verschlossen (nach einem Neustart im Vereinsheim). Bitte später noch einmal versuchen.' }) : next()));
  const P = need('mitglieder');
  /* Arbeitsstunden in der App ausgeblendet (Dienste & Termine › Einstellungen): Posten der Art „Arbeitsstunden“ erscheinen weder in der Liste noch in „Offen“ noch im Überweisungsbetrag */
  const noHours = () => C.isModuleActive('arbeitseinsatz') && C.callHooksSync('appStundenAus').some(x => x.result === true);
  const shown = rows => (noHours() ? rows.filter(c => c.kind !== 'arbeitsstunden') : rows);
  const club = () => { const { street, city } = C.clubAddress(); return { name: S('creditor_name') || C.getSetting('club_name', 'Verein'), street, city, ci: S('creditor_id') }; };
  const { sigOk } = C.util;   // Unterschrift: PNG (App und Formular liefern 600 px Breite), Maße begrenzt (src/util.js)
  const CHANGE_FIELDS = ['street', 'zip', 'city', 'address_extra', 'phone', 'mobile', 'email'];
  const KIND = { daten: 'Datenänderung', bank: 'Neue Bankverbindung', kuendigung: 'Kündigung', eintritt: 'Eintritt (Abteilung)', austritt: 'Austritt (Abteilung)', rueckkehr: 'Rückkehr (Abteilung)', bescheinigung: 'Bescheinigung angefordert', name: 'Namensänderung' };
  const SCOPE_KINDS = ['eintritt', 'austritt', 'rueckkehr'];

  /** frühester Austritt: Ende des Geschäftsjahres (Kern-Einstellung) unter Einhaltung der Kündigungsfrist – nicht das Beitragsjahr */
  function noticeDate(day = today()) {
    return C.geschaeftsjahr.exitDate(day, Math.max(0, parseInt(S('notice_months', '3'), 10) || 0));
  }

  /* E-Mails dieser Datei – je eine Funktion für Versand, Vorschau und Muster (Mailarten mitglieder.vorstand-hinweis, datenauskunft, kuendigung-eingang, aenderung-bestaetigt, aenderung-abgelehnt) */
  const boardMsg = (to, subject, lines) => ({ mailart: 'mitglieder.vorstand-hinweis', to, subject, text: lines.join('\n') });
  const notifyBoard = async (subject, lines) => {
    const to = S('notify_to'); if (!to || !C.mail.ready()) return;
    try { await C.mail.send(boardMsg(to, subject, lines)); } catch (e) { console.error('Mitgliederverwaltung: Benachrichtigung', e.message); }
  };
  const memberMsg = (mailart, p, id, subject, lines, attachments, log) => ({ mailart, to: p.email, subject, text: [`Guten Tag ${[p.first_name, p.last_name].filter(Boolean).join(' ') || p.name},`, '', ...lines, '', `Viele Grüße`, club().name].join('\n'), attachments,
    log: log ? { ...log, memberId: id, name: p.name } : undefined });
  const mailMember = async (mailart, id, subject, lines, attachments, log) => {
    const p = personRow(id); if (!p || !p.email || !C.mail.ready()) return false;
    try { await C.mail.send(memberMsg(mailart, p, id, subject, lines, attachments, log)); return true; } catch (e) { return false; }   // mailart-ok: memberMsg setzt die übergebene Mailart
  };
  /* Texte der Mails beim Übernehmen bzw. Ablehnen einer Mitteilung aus der App (Versand und Vorschau gemeinsam) */
  const AUSK_LINES = ['anbei findest du alle Daten, die der Verein zu dir gespeichert hat (Auskunft nach Art. 15 DSGVO):', '',
    '• als PDF zum Lesen', '• als Datei (JSON) zum Weiterverwenden', '', 'Die IBAN steht hier aus Sicherheitsgründen nur gekürzt. Fragen zur Auskunft beantwortet dir der Vorstand.'];
  const kuendLines = (names, date) => [`Ihre Kündigung für ${names.join(', ')} ist am ${deD(today())} bei uns eingegangen.`, `Nach unserer Satzung endet die Mitgliedschaft voraussichtlich zum ${deD(date)}. Der Vorstand bestätigt den Austritt noch einmal.`];
  const ACCEPT_LINES = { daten: ['Ihre neuen Kontaktdaten haben wir übernommen. Danke für die Mitteilung!'], name: ['Ihren neuen Namen haben wir übernommen. Danke für die Mitteilung!'] };
  const bankLines = (iban, ref) => [`Ihre neue Bankverbindung (IBAN ${sepa.maskIban(iban)}) haben wir übernommen.`, `Mandatsreferenz: ${ref}`, `Gläubiger-ID: ${S('creditor_id') || '–'}`, '', 'Künftige Lastschriften ziehen wir von diesem Konto ein. Das unterschriebene Mandat liegt bei.'];
  const mandatePdf = (c, d, p, ref) => pdf.mandate(club(), { person: p, name: p.name, member_no: p.member_no, holder: d.holder, iban: d.iban, bic: d.bic, bank: d.bank, mandate_ref: ref, signed_at: d.signed_at, signature: c.signature, sha256: d.sha256 });
  const acceptSubject = c => `${KIND[c.kind]} bestätigt – ${club().name}`;
  const rejectLines = (c, reason) => [`Ihre Mitteilung „${KIND[c.kind]}“ vom ${deD(c.created_at.slice(0, 10))} konnten wir leider nicht übernehmen.`, reason ? `Grund: ${reason}` : 'Bitte sprechen Sie uns kurz an.'];
  const changeLog = (c, user) => ({ art: 'antrag', by: user || null, perm: c.kind === 'bank' ? 'mitglieder_bank' : undefined });   // Bankwechsel: im Verlauf nur mit dem Recht „Bankdaten“
  const AUSK_MUSTER = () => ({ erstellt: nowTs(), hinweis: 'Diese Auskunft enthält alle Daten, die der Verein zu dir gespeichert hat.', person: { name: 'Max Mustermann', mitgliedsnummer: '1001', eintritt: '01.04.2019', email: sh.MUSTER_AN } });
  const sampleP = { first_name: 'Max', last_name: 'Mustermann', name: 'Max Mustermann', email: sh.MUSTER_AN, member_no: '1001' };
  /** Mitteilung für die Vorschau: offen, eigene Abteilung, Bankwechsel nur mit „Bankdaten“ */
  const changeFor = (q, req, kinds) => {
    const c = db.prepare("SELECT * FROM mv_change WHERE id = ? AND status = 'offen'").get(int(q.change));
    if (!c || !kinds.includes(c.kind)) throw sh.fehler('Diese Mitteilung gibt es nicht (mehr).', 404);
    sh.vorschauDarf(req, c.member_id);
    if (c.kind === 'bank' && !req.user.perms.includes('mitglieder_bank')) throw sh.fehler('Bankverbindungen bearbeiten darf nur, wer das Recht „Bankdaten“ hat.', 403);
    const p = personRow(c.member_id); if (!p) throw sh.fehler('Mitglied nicht gefunden.', 404);
    return { c, p, d: JSON.parse(c.data || '{}') };
  };
  sh.mailArten.push(
    { id: 'vorstand-hinweis', name: 'Hinweis an den Vorstand', anlass: 'Wenn ein Mitglied in der App etwas meldet (Daten, Name, Bankverbindung, Kündigung, Bescheinigung) oder eine Abteilungsleitung einen Antrag befürwortet.', empfaenger: 'Adresse unter Mitglieder › Einstellungen › „Benachrichtigung an“', auto: true, recht: ['mitglieder'],
      muster: () => boardMsg('vorstand@beispiel.de', 'Mitglieder-App: Datenänderung von Max Mustermann', ['Max Mustermann hat in der Mitglieder-App neue Daten gemeldet:', '', 'Straße: Musterweg 1 → Lindenallee 12', 'Telefon: – → 01234 567890', '', 'Bitte in der Verwaltung unter Mitglieder → Änderungen übernehmen.']) },
    { id: 'datenauskunft', name: 'Datenauskunft (Art. 15 DSGVO)', anlass: 'Wenn ein Mitglied in der App „Meine Daten anfordern“ wählt – mit PDF und Datei (JSON).', empfaenger: 'Mitglied', auto: true, recht: ['mitglieder'],
      muster: async () => memberMsg('mitglieder.datenauskunft', sampleP, null, `Deine Datenauskunft – ${club().name}`, AUSK_LINES,
        [{ filename: 'Datenauskunft_1001.pdf', content: await pdf.auskunft(club(), AUSK_MUSTER()), contentType: 'application/pdf' }, { filename: 'Datenauskunft_1001.json', content: JSON.stringify(AUSK_MUSTER(), null, 2), contentType: 'application/json' }]) },
    { id: 'kuendigung-eingang', name: 'Eingangsbestätigung der Kündigung', anlass: 'Sofort, wenn ein Mitglied in der App kündigt.', empfaenger: 'Mitglied', auto: true, recht: ['mitglieder'],
      muster: () => memberMsg('mitglieder.kuendigung-eingang', sampleP, null, `Eingangsbestätigung Ihrer Kündigung – ${club().name}`, kuendLines(['Max Mustermann'], noticeDate())) },
    { id: 'aenderung-bestaetigt', name: 'Mitteilung aus der App übernommen', anlass: 'Unter Mitglieder › Anträge, wenn eine Daten-, Namens- oder Bankänderung aus der App übernommen wird.', empfaenger: 'Mitglied', recht: ['mitglieder'],
      muster: () => memberMsg('mitglieder.aenderung-bestaetigt', sampleP, null, `${KIND.daten} bestätigt – ${club().name}`, ACCEPT_LINES.daten),
      vorschau: async (q, req) => {
        const { c, p, d } = changeFor(q, req, ['daten', 'name', 'bank']);
        if (!p.email) return [];
        if (c.kind !== 'bank') return [memberMsg('mitglieder.aenderung-bestaetigt', p, c.member_id, acceptSubject(c), ACCEPT_LINES[c.kind], undefined, changeLog(c, req.user))];
        const ref = store.mandateRefFor(p.member_no || String(c.member_id));
        return [memberMsg('mitglieder.aenderung-bestaetigt', p, c.member_id, acceptSubject(c), bankLines(d.iban, ref), [{ filename: `SEPA-Mandat ${ref}.pdf`, content: await mandatePdf(c, d, p, ref) }], changeLog(c, req.user))];
      } },
    { id: 'aenderung-abgelehnt', name: 'Mitteilung aus der App abgelehnt', anlass: 'Unter Mitglieder › Anträge, wenn eine Mitteilung aus der App abgelehnt wird (mit Grund).', empfaenger: 'Mitglied', recht: ['mitglieder'],
      muster: () => memberMsg('mitglieder.aenderung-abgelehnt', sampleP, null, `Ihre Mitteilung (${KIND.daten}) – ${club().name}`, rejectLines({ kind: 'daten', created_at: today() }, 'Die neue Adresse ist unvollständig.')),
      vorschau: (q, req) => {
        const { c, p } = changeFor(q, req, ['daten', 'name', 'bank', 'kuendigung']);
        return p.email ? [memberMsg('mitglieder.aenderung-abgelehnt', p, c.member_id, `Ihre Mitteilung (${KIND[c.kind]}) – ${club().name}`, rejectLines(c, txt(q.reason, 300)), undefined, changeLog(c, req.user))] : [];
      } });

  /* ================================================================ Mitglieder-App */
  /** Wen darf ein Mitglied in der App kündigen? Sich selbst, als Oberhaupt die eigene Familienmitgliedschaft und Kinder, für die es zahlt –
      nie Erwachsene, für die es nur „zahlt für“ ist (die kündigen selbst; der Vorstand bestätigt, die Eingangsmail ginge nur an den Zahler) */
  function quitIds(id) {
    const ids = new Set([id]), dabei = m => { const p = personRow(m); return p && !store.isExited(p) ? p : null; };
    if (store.familyHead(id) === id) for (const f of store.familyMembers(id)) if (dabei(f.id)) ids.add(f.id);
    const fam = store.payerGroup(id);
    if (fam.head === id) for (const m of fam.members) { const p = dabei(m); if (p && p.birth_date && !store.isAdult(p.birth_date)) ids.add(m); }
    return [...ids];
  }
  function me(id) {
    const p = personRow(id);
    if (!p) return null;
    const day = today();
    // Zahlergruppe (wer über wen zahlt – Beiträge, Posten, Kündigung) und Familienmitgliedschaft (Familienbeitrag – nur Namen) getrennt, siehe store.js
    const fam = store.payerGroup(id);
    const family = fam.members.length > 1 ? db.prepare(`SELECT m.id, m.name, p.birth_date FROM members m LEFT JOIN mv_person p ON p.member_id = m.id WHERE m.id IN (${fam.members.map(() => '?').join(',')})`).all(...fam.members)
      .map(r => ({ id: r.id, name: lastFirst(r.name, 'mitglied'), head: r.id === fam.head, me: r.id === id })).sort((a, b) => a.name.localeCompare(b.name, 'de')) : [];
    const famHead = store.familyHead(id);
    const familyMembership = famHead ? store.familyMembers(famHead).filter(f => !store.isExited(f)).map(f => ({ name: lastFirst(f.name, 'mitglied'), role: f.role, me: f.id === id })) : [];   // Reihenfolge: Oberhaupt, Partner/in, Kinder nach Alter absteigend (store.familyMembers)
    const isHead = fam.head === id;
    const feeRows = db.prepare(`SELECT mf.start_date, mf.end_date, mf.booked_until, COALESCE(mf.cents, f.cents) AS cents, f.name, f.interval, mf.member_id, (SELECT name FROM members WHERE id = mf.member_id) AS who
      FROM mv_member_fee mf JOIN mv_fee f ON f.id = mf.fee_id WHERE mf.member_id IN (${(isHead ? fam.members : [id]).map(() => '?').join(',')}) AND (mf.end_date IS NULL OR mf.end_date >= ?) ORDER BY mf.member_id = ? DESC, f.name`)
      .all(...(isHead ? fam.members : [id]), day, id).map(r => ({ name: r.name, who: r.member_id === id ? null : r.who, cents: r.cents, interval: fees.INTERVAL_LABEL[r.interval] || r.interval, booked_until: r.booked_until, end_date: r.end_date }));
    // Zusatzbeiträge der Abteilungen (je Person nach Alter) – der Hauptzahler sieht sie für die ganze Familie
    for (const md of db.prepare(`SELECT md.*, d.name AS dept, p.birth_date, (SELECT name FROM members WHERE id = md.member_id) AS who FROM mv_member_department md JOIN mv_department d ON d.id = md.department_id
        LEFT JOIN mv_person p ON p.member_id = md.member_id WHERE md.member_id IN (${(isHead ? fam.members : [id]).map(() => '?').join(',')}) AND (md.exit_date IS NULL OR md.exit_date >= ?) ORDER BY md.member_id = ? DESC, d.sort, d.name`)
      .all(...(isHead ? fam.members : [id]), day, id)) {
      const z = zusatzFor(md, md.birth_date);
      if (z.fee) feeRows.push({ name: z.fee.name, who: md.member_id === id ? null : md.who, cents: z.fee.cents, interval: fees.INTERVAL_LABEL[z.fee.interval] || z.fee.interval, booked_until: md.booked_until, end_date: md.exit_date, dept: md.dept });
    }
    const payer = store.payerOf(id);
    const charges = isHead ? shown(db.prepare(`SELECT c.id, c.kind, c.text, c.cents, c.due_date, c.status, c.paid_at, c.paid_via, (SELECT name FROM members WHERE id = c.for_member_id) AS for_name, k.collection_date
      FROM mv_charge c LEFT JOIN mv_collection k ON k.id = c.collection_id WHERE c.member_id = ? AND c.status != 'storniert' ORDER BY c.due_date DESC, c.id DESC LIMIT 40`).all(id)) : [];
    const b = isHead ? bankRow(id) : null;
    const consents = JSON.parse(p.consents || '{}');
    const ap = store.appPerms(), V = ap.view;
    return {
      club: club().name, perms: ap,
      person: { first_name: p.first_name, last_name: p.last_name, member_no: p.member_no, birth_date: V.geburt ? p.birth_date : null,
        ...(V.anschrift ? { street: p.street, zip: p.zip, city: p.city, address_extra: p.address_extra } : {}), ...(V.kontakt ? { phone: p.phone, mobile: p.mobile, email: p.email } : {}), entry_date: p.entry_date, exit_date: p.exit_date, notice_date: p.notice_date, status: store.STATUS[p.status] || p.status, payment: store.PAYMENT[p.payment] || p.payment },
      departments: V.abteilungen ? db.prepare(`SELECT d.name, md.entry_date, md.status FROM mv_member_department md JOIN mv_department d ON d.id = md.department_id WHERE md.member_id = ? AND (md.exit_date IS NULL OR md.exit_date >= ?) ORDER BY d.sort, d.name`).all(id, day) : [],
      fees: V.beitraege ? feeRows : [], family: V.familie ? family : [], quitFor: V.familie ? (q => (q.length > 1 ? db.prepare(`SELECT id, name FROM members WHERE id IN (${q.map(() => '?').join(',')})`).all(...q)
        .map(r => ({ id: r.id, name: lastFirst(r.name, 'mitglied'), me: r.id === id })).sort((a, b) => a.name.localeCompare(b.name, 'de')) : []))(quitIds(id)) : [], familyMembership: V.familie ? familyMembership : [], familyHeadName: famHead && famHead !== id && V.familie ? lastFirst((personRow(famHead) || {}).name, 'mitglied') : null, isHead, payerName: payer !== id && V.familie ? lastFirst((personRow(payer) || {}).name, 'mitglied') : null,
      open_cents: V.posten ? charges.filter(c => c.status === 'offen').reduce((s, c) => s + c.cents, 0) : 0, charges: V.posten ? charges : [], transfer: Boolean(isHead && V.posten && transferList(id, p)),
      bank: b && V.bank ? { iban: sepa.maskIban(b.iban), holder: b.holder, mandate_ref: b.mandate_ref, mandate_date: b.mandate_date, ok: mandateState(b).ok } : null,
      consents: !V.einwilligungen ? [] : consentList().map(c => ({ key: c.key, short: c.short, text: c.text, required: Boolean(c.required), given: Boolean(consents[c.key]), date: consents[c.key] || null })),
      pending: db.prepare("SELECT id, kind, created_at FROM mv_change WHERE member_id = ? AND status = 'offen' AND kind != 'bescheinigung' ORDER BY id").all(id).map(c => ({ ...c, label: KIND[c.kind] })),   // Bescheinigungen: eigene Karte
      certificates: sh.certificatesFor(id),
      notice: { date: noticeDate(), months: parseInt(S('notice_months', '3'), 10) || 0, satzung: S('satzung_url') || null },
      creditor: { ci: S('creditor_id') || null, name: club().name },
      auskunft: { to: p.email ? maskMail(p.email) : null, ready: C.mail.ready() },   // „Meine Daten anfordern“ (Art. 15 DSGVO)
    };
  }
  /* Mitglieder-App „Für mich“: Zahlen aus me() – genau das, was „Meine Daten“ zeigt (nur wer selbst zahlt, nur wenn Posten sichtbar sind; Tresor gesperrt → nichts).
     money = offene Posten (wie „offen …“ bei Zahlungen) und die nächste Lastschrift; todo = was das Mitglied in „Meine Daten“ selbst nachtragen kann */
  C.hooks.forMe = id => {
    if (C.require('./vault').locked()) return {};
    const d = me(id), p = personRow(id); if (!d || !p) return {};
    const V = d.perms.view, E = d.perms.edit, wait = new Set(d.pending.map(x => x.kind)), money = [], todo = [];
    if (d.isHead && V.posten) {
      // gemahnt: „Zahlungserinnerung vom …“ und wohin überweisen (keine Push-Nachricht dazu – Push-Texte zeigen nichts Vertrauliches)
      const dun = d.open_cents > 0 && sh.lastDunning ? sh.lastDunning(id) : null;
      if (d.open_cents > 0) money.push({ title: 'Beiträge und Rechnungen', sub: dun ? `${dun.title} vom ${deD(dun.date)}` : 'offen', value: euro(d.open_cents), tr: true, ...(d.transfer ? { focus: 'ueberweisen' } : {}) });
      const acc = dun ? store.account() : null;
      if (acc && acc.iban) money.push({ title: 'Bitte überweisen an', sub: `${club().name} · IBAN ${String(acc.iban).replace(/(.{4})/g, '$1 ').trim()}${dun.ref ? ` · Verwendungszweck ${dun.ref}` : ''}`, tr: true });
      const due = d.charges.filter(c => c.status === 'eingezogen' && c.collection_date && c.collection_date >= today()), first = due.map(c => c.collection_date).sort()[0];
      if (first) money.push({ title: 'Lastschrift', sub: `wird am ${deD(first)} abgebucht`, value: euro(due.filter(c => c.collection_date === first).reduce((n, c) => n + c.cents, 0)), tr: true });
    }
    const miss = [E.kontakt && !p.email && 'E-Mail', E.kontakt && !p.mobile && !p.phone && 'Handynummer', E.anschrift && !p.street && 'Anschrift'].filter(Boolean);
    if (miss.length && !wait.has('daten')) todo.push({ title: 'Kontaktdaten ergänzen', sub: `Es fehlt: ${miss.join(', ')}`, focus: 'kontakt', tr: true });
    const ms = d.isHead && E.bank && p.payment === 'lastschrift' && !wait.has('bank') ? mandateState(bankRow(id)) : { ok: true };
    if (!ms.ok) todo.push({ title: 'Lastschrift-Mandat fehlt', sub: ms.reason[0].toUpperCase() + ms.reason.slice(1), focus: 'bank', tr: true });
    const link = sh.cardLink ? sh.cardLink(id) : null;   // Kurzweg „Mitgliedsausweis zeigen“ (lib/ausweis.js)
    return { money, todo, ...(link ? { links: [link] } : {}) };
  };
  const maskMail = m => String(m).replace(/^(.)[^@]*(@.*)$/, '$1…$2');
  const openOf = (id, kind) => db.prepare("SELECT id FROM mv_change WHERE member_id = ? AND kind = ? AND status = 'offen'").get(id, kind);

  /* Überweisen aus der App (QR-Code für die Banking-App): nur wer selbst überweist – Zahlungsart nicht Lastschrift oder schon gemahnt –,
     nur offene Posten außerhalb eines Einzugs und nur mit gültigem Vereinskonto. Sonst null. */
  function transferList(id, p) {
    if (sh.payWay(p) === 'lastschrift' && !(sh.lastDunning && sh.lastDunning(id))) return null;
    const list = shown(db.prepare("SELECT * FROM mv_charge WHERE member_id = ? AND status = 'offen' AND collection_id IS NULL ORDER BY due_date, id").all(id));
    const cents = list.reduce((n, c) => n + c.cents, 0), acc = store.account();
    return cents > 0 && giro.payload({ name: acc.holder || sh.club().name, iban: acc.iban, cents, text: 'x' }) ? list : null;
  }
  // POST, weil offene Posten ohne Rechnungsnummer hier eine bekommen – der Kontoauszug erkennt die Zahlung daran (Verwendungszweck)
  M.post('/ueberweisen', C.rateLimit('mvgiro', 30, 3600000), ar(async (req, res) => {
    const id = req.member.id, p = personRow(id), d = p && me(id);
    const list = d && d.transfer ? transferList(id, p) : null;
    if (!list) return bad(res, 'Für dich gibt es gerade nichts zu überweisen.');
    const loose = list.filter(c => !c.invoice_no);
    if (loose.length) sh.invoiceNo(loose);
    const acc = store.account(), cents = list.reduce((n, c) => n + c.cents, 0);
    const purpose = [...new Set(list.map(c => c.invoice_no))].join(' ').slice(0, 140);
    const name = acc.holder || sh.club().name;
    res.json({ name, iban: String(acc.iban).replace(/\s+/g, '').replace(/(.{4})/g, '$1 ').trim(), bic: acc.bic || '', cents, purpose,
      svg: await giro.svg(giro.payload({ name, iban: acc.iban, bic: acc.bic, cents, text: purpose })) });
  }));

  M.get('/me', (req, res) => {
    const d = me(req.member.id);
    if (!d) return res.json({ none: true, club: club().name });
    res.json({ ...d, ausweis: Boolean(sh.cardOn && sh.cardOn()), ausweisPruefen: Boolean(sh.cardCheck && sh.cardCheck(req)) });   // Reiter „Ausweis“ und „Prüfen“ (lib/ausweis.js)
  });
  M.post('/change', C.rateLimit('mvchange', 10, 3600000), ar(async (req, res) => {
    const id = req.member.id; const p = personRow(id); const b = req.body || {};
    if (!p || p.anonymized_at) return bad(res, 'Für dich sind keine Vereinsdaten hinterlegt.');
    const want = {}, ap = store.appPerms().edit;
    for (const k of CHANGE_FIELDS) {
      if (b[k] === undefined) continue;
      if (!(['phone', 'mobile', 'email'].includes(k) ? ap.kontakt : ap.anschrift)) continue;   // nicht freigegeben → ignorieren
      const v = k === 'email' ? one(b[k], 120).toLowerCase() : one(b[k], k === 'zip' ? 10 : 80);
      if (String(v || '') !== String(p[k] || '')) want[k] = v || null;
    }
    if (want.email && !mailOk(want.email)) return bad(res, 'Die E-Mail-Adresse sieht nicht gültig aus.');
    let consents = null;
    if (b.consents && typeof b.consents === 'object' && ap.einwilligungen) {
      const cur = JSON.parse(p.consents || '{}');
      for (const c of consentList()) {
        const on = Boolean(b.consents[c.key]);
        if (c.required && !on && cur[c.key]) return bad(res, `„${c.short}“ ist für die Mitgliedschaft nötig – ein Widerruf geht nur zusammen mit der Kündigung.`);
        if (on !== Boolean(cur[c.key])) (consents = consents || {})[c.key] = on;
      }
    }
    if (!Object.keys(want).length && !consents) return bad(res, 'Du hast nichts geändert.');
    // Neue E-Mail-Adresse (dorthin gehen künftig Bestätigungen) und Einwilligungen (gelten sofort) nur mit PIN – ein entsperrt
    // herumliegendes Handy reicht dafür nicht. Anschrift und Telefon bestätigt ohnehin der Vorstand.
    if ((want.email !== undefined || consents) && !await req.pinOk()) return;
    // Einwilligungen gelten sofort (Widerruf muss ohne Hürde möglich sein) – Datenänderungen bestätigt der Vorstand
    if (consents) {
      const cur = JSON.parse(p.consents || '{}');
      for (const [k, on] of Object.entries(consents)) { if (on) cur[k] = today(); else delete cur[k]; store.hist(id, 'Mitglieder-App', 'Einwilligung ' + (consentList().find(c => c.key === k) || {}).short, on ? 'nein' : 'ja', on ? 'ja' : 'nein'); }
      db.prepare('UPDATE mv_person SET consents = ? WHERE member_id = ?').run(JSON.stringify(cur), id);
    }
    if (Object.keys(want).length) {
      const ex = openOf(id, 'daten');
      if (ex) db.prepare('UPDATE mv_change SET data = ?, created_at = ? WHERE id = ?').run(JSON.stringify(want), nowTs(), ex.id);
      else db.prepare("INSERT INTO mv_change(member_id, kind, data) VALUES (?, 'daten', ?)").run(id, JSON.stringify(want));
      notifyBoard(`Mitglieder-App: Datenänderung von ${p.name}`, [`${p.name} hat in der Mitglieder-App neue Daten gemeldet:`, '', ...Object.entries(want).map(([k, v]) => `${LABEL[k] || k}: ${p[k] || '–'} → ${v || '–'}`), '', 'Bitte in der Verwaltung unter Mitglieder → Änderungen übernehmen.']);
    }
    C.audit(null, 'Mitglieder-App: Daten geändert', `${p.name}${consents ? ' (Einwilligungen)' : ''}${Object.keys(want).length ? ' – wartet auf Bestätigung' : ''}`);
    res.json({ ok: true, pending: Object.keys(want).length > 0 });
  }));
  /* Namensänderung (Hochzeit, Scheidung): nur der eigene Vor- und Nachname, wie bei den Kontaktdaten – der Vorstand bestätigt, ohne PIN */
  M.post('/name', C.rateLimit('mvname', 10, 3600000), ar(async (req, res) => {
    if (!store.appPerms().edit.name) return bad(res, 'Eine Namensänderung bitte direkt beim Vorstand melden – in der App ist das nicht freigeschaltet.', 403);
    const id = req.member.id; const p = personRow(id); const b = req.body || {};
    if (!p || p.anonymized_at) return bad(res, 'Für dich sind keine Vereinsdaten hinterlegt.');
    const first = one(b.first_name, 60), last = one(b.last_name, 60);
    if (!first || !last) return bad(res, 'Bitte Vor- und Nachnamen eintragen.');
    const cur = store.splitName(p), want = {};
    if (first !== (cur.first || '')) want.first_name = first;
    if (last !== (cur.last || '')) want.last_name = last;
    if (!Object.keys(want).length) return bad(res, 'Du hast nichts geändert.');
    const ex = openOf(id, 'name');
    if (ex) db.prepare('UPDATE mv_change SET data = ?, created_at = ? WHERE id = ?').run(JSON.stringify(want), nowTs(), ex.id);
    else db.prepare("INSERT INTO mv_change(member_id, kind, data) VALUES (?, 'name', ?)").run(id, JSON.stringify(want));
    const was = { first_name: cur.first, last_name: cur.last };
    notifyBoard(`Mitglieder-App: Namensänderung von ${p.name}`, [`${p.name} hat in der Mitglieder-App einen neuen Namen gemeldet:`, '', ...Object.entries(want).map(([k, v]) => `${LABEL[k]}: ${was[k] || '–'} → ${v}`), '', 'Bitte in der Verwaltung unter Mitglieder → Anträge übernehmen.']);
    C.audit(null, 'Mitglieder-App: Namensänderung gemeldet', `${p.name} – wartet auf Bestätigung`);
    res.json({ ok: true, pending: true });
  }));
  /* Datenauskunft (Art. 15 DSGVO) aus der App: mit PIN, an die beim Verein hinterlegte E-Mail-Adresse – als PDF zum Lesen und als Datei zum
     Weiterverwenden. Die IBAN steht in der Mail nur gekürzt (vollständig unter „Meine Daten“ bzw. beim Verein). Höchstens zweimal am Tag. */
  const sentAusk = new Map();   // Mitglied → Zeitpunkte der letzten Auskünfte (nur nach richtiger PIN gezählt; Fehlversuche zählen in die PIN-Sperre)
  M.post('/auskunft', ar(async (req, res) => {
    if (!await req.pinOk()) return;
    const id = req.member.id; const p = personRow(id);
    const recent = (sentAusk.get(id) || []).filter(t => Date.now() - t < 86400000);
    if (recent.length >= 2) return res.status(429).json({ error: 'Du hast deine Daten heute schon angefordert – schau in dein Postfach (auch im Spam-Ordner).' });
    if (!p || p.anonymized_at) return bad(res, 'Für dich sind keine Vereinsdaten hinterlegt.');
    if (!p.email) return bad(res, 'Beim Verein ist keine E-Mail-Adresse von dir hinterlegt. Bitte trag sie unter „Kontakt“ ein oder frag beim Vorstand nach.');
    if (!C.mail.ready()) return bad(res, 'Der Verein hat noch kein Postfach eingerichtet. Bitte frag beim Vorstand nach.');
    const out = await sh.auskunft(id, { perms: ['mitglieder_bank', 'mitglieder_finanzen', 'mitglieder_dokumente'] });
    if (out.bankverbindung && out.bankverbindung.iban) out.bankverbindung = { ...out.bankverbindung, iban: sepa.maskIban(out.bankverbindung.iban) };
    const name = `Datenauskunft_${p.member_no || id}`;
    const sent = await mailMember('mitglieder.datenauskunft', id, `Deine Datenauskunft – ${club().name}`, AUSK_LINES,
      [{ filename: `${name}.pdf`, content: await pdf.auskunft(club(), out), contentType: 'application/pdf' }, { filename: `${name}.json`, content: JSON.stringify(out, null, 2), contentType: 'application/json' }]);
    if (!sent) return bad(res, 'Die E-Mail konnte gerade nicht verschickt werden. Bitte später noch einmal versuchen.');
    sentAusk.set(id, [...recent, Date.now()]);
    store.hist(id, 'Mitglieder-App', 'Datenauskunft', null, 'per E-Mail angefordert');
    C.audit(null, 'Mitglieder-App: Datenauskunft angefordert', p.name);
    res.json({ ok: true, to: maskMail(p.email) });
  }));
  M.post('/bank', C.rateLimit('mvbank', 5, 3600000), ar(async (req, res) => {
    if (!store.appPerms().edit.bank) return bad(res, 'Eine neue Bankverbindung bitte direkt beim Verein abgeben – in der App ist das nicht freigeschaltet.', 403);
    if (!await req.pinOk()) return;
    const id = req.member.id; const p = personRow(id); const b = req.body || {};
    if (!p || p.anonymized_at) return bad(res, 'Für dich sind keine Vereinsdaten hinterlegt.');
    if (store.payerOf(id) !== id) return bad(res, 'Deine Beiträge zahlt ein anderes Mitglied – die Bankverbindung ändert der Hauptzahler.');
    const ib = sepa.checkIban(b.iban); if (!ib.ok) return bad(res, ib.error);
    const bic = sepa.checkBic(b.bic); if (!bic.ok) return bad(res, 'Der BIC hat 8 oder 11 Zeichen (bei deutschen Konten leer lassen).');
    const holder = one(b.holder, 70); if (holder.length < 3) return bad(res, 'Bitte den Kontoinhaber eintragen.');
    if (!b.agree) return bad(res, 'Bitte das SEPA-Mandat bestätigen.');
    if (!sigOk(b.signature)) return bad(res, 'Bitte unterschreiben.');
    const at = nowTs();
    const data = { holder, iban: ib.iban, bic: bic.bic || null, bank: one(b.bank, 70) || null, signed_at: at };
    const sha = store.sha256(JSON.stringify(data) + b.signature);
    const ex = openOf(id, 'bank');
    if (ex) db.prepare("UPDATE mv_change SET status = 'ersetzt' WHERE id = ?").run(ex.id);
    const cid = Number(db.prepare("INSERT INTO mv_change(member_id, kind, data, signature) VALUES (?, 'bank', ?, ?)").run(id, JSON.stringify({ ...data, sha256: sha }), b.signature).lastInsertRowid);
    notifyBoard(`Mitglieder-App: neue Bankverbindung von ${p.name}`, [`${p.name} hat in der Mitglieder-App eine neue Bankverbindung mit SEPA-Mandat unterschrieben (IBAN ${sepa.maskIban(ib.iban)}).`, '', 'Bitte in der Verwaltung unter Mitglieder → Änderungen übernehmen.']);
    C.audit(null, 'Mitglieder-App: neue Bankverbindung eingereicht', `${p.name} (${sepa.maskIban(ib.iban)})`);
    res.json({ ok: true, id: cid });
  }));
  M.post('/kuendigung', C.rateLimit('mvkuend', 5, 3600000), ar(async (req, res) => {
    if (!store.appPerms().edit.kuendigung) return bad(res, 'Eine Kündigung bitte schriftlich beim Vorstand einreichen – in der App ist das nicht freigeschaltet.', 403);
    if (!await req.pinOk()) return;
    const id = req.member.id; const p = personRow(id); const b = req.body || {};
    if (!p || p.anonymized_at) return bad(res, 'Für dich sind keine Vereinsdaten hinterlegt.');
    if (p.exit_date) return bad(res, `Dein Austritt ist schon zum ${deD(p.exit_date)} eingetragen.`);
    if (openOf(id, 'kuendigung')) return bad(res, 'Deine Kündigung liegt dem Vorstand schon vor.');
    if (!b.confirm) return bad(res, 'Bitte bestätige die Kündigung.');
    const darf = quitIds(id), who = Array.isArray(b.members) && b.members.length ? [...new Set(b.members.map(Number))] : [id];
    if (who.some(m => !darf.includes(m))) return bad(res, 'In der App kannst du nur dich selbst, deine Familienmitglieder und Kinder kündigen, für die du zahlst. Andere Erwachsene kündigen bitte selbst.', 403);
    const date = noticeDate();
    const names = who.map(m => (personRow(m) || {}).name).filter(Boolean);
    db.prepare("INSERT INTO mv_change(member_id, kind, data) VALUES (?, 'kuendigung', ?)").run(id, JSON.stringify({ members: who, names, exit_date: date, reason: txt(b.reason, 300) || null, received: today() }));
    const sent = await mailMember('mitglieder.kuendigung-eingang', id, `Eingangsbestätigung Ihrer Kündigung – ${club().name}`, kuendLines(names, date));
    notifyBoard(`Mitglieder-App: Kündigung von ${p.name}`, [`${p.name} hat in der Mitglieder-App gekündigt (${names.join(', ')}).`, `Frühester Austritt nach Satzung: ${deD(date)}.`, b.reason ? `Grund: ${txt(b.reason, 300)}` : '', '', 'Bitte in der Verwaltung unter Mitglieder → Änderungen bestätigen.']);
    C.audit(null, 'Mitglieder-App: Kündigung eingereicht', names.join(', '));
    res.json({ ok: true, exit_date: date, mailed: sent });
  }));
  M.delete('/change/:id', (req, res) => {
    const c = db.prepare("SELECT * FROM mv_change WHERE id = ? AND member_id = ? AND status = 'offen'").get(int(req.params.id), req.member.id);
    if (!c) return bad(res, 'Nicht gefunden.', 404);
    db.prepare("UPDATE mv_change SET status = 'zurückgezogen', reviewed_at = ? WHERE id = ?").run(nowTs(), c.id);
    res.json({ ok: true });
  });

  /* ================================================================ Verwaltung: Änderungswünsche */
  function changeView(c, user, scoped) {
    const d = JSON.parse(c.data || '{}');
    const p = personRow(c.member_id) || {};
    const bankPerm = user.perms.includes('mitglieder_bank');
    let rows = [];
    if (c.kind === 'daten') rows = Object.entries(d).map(([k, v]) => ({ field: k, old: p[k] || null, new: v }));
    let holder = null, names = null;   // Namensänderung: Kontoinhaber heißt bisher genau so → Frage „auch ändern?“ (nur mit dem Recht „Bankdaten“)
    if (c.kind === 'name') {
      const cur = store.splitName(p), old = { first_name: cur.first, last_name: cur.last };
      rows = Object.entries(d).map(([k, v]) => ({ field: k, old: old[k] || null, new: v }));
      const b = bankPerm ? bankRow(c.member_id) : null, now = { first: d.first_name || cur.first, last: d.last_name || cur.last };
      names = { old: { first: cur.first, last: cur.last }, new: now };
      if (b && sh.holderIs(b.holder, p)) holder = { old: b.holder, new: [now.first, now.last].filter(Boolean).join(' ') };
    }
    if (c.kind === 'bank') {
      const b = bankRow(c.member_id) || {};
      rows = [['holder', b.holder, d.holder], ['iban', bankPerm ? sepa.fmtIban(b.iban) : sepa.maskIban(b.iban), bankPerm ? sepa.fmtIban(d.iban) : sepa.maskIban(d.iban)], ['bic', b.bic, d.bic], ['bank', b.bank, d.bank]].map(([field, o, n]) => ({ field, old: o || null, new: n || null }));
    }
    if (c.kind === 'eintritt') rows = [{ field: 'Abteilung', old: null, new: (db.prepare('SELECT name FROM mv_department WHERE id = ?').get(d.department_id) || {}).name || '–' }, { field: 'Eintritt', old: null, new: deD(d.entry_date) }];
    if (c.kind === 'austritt') rows = [{ field: 'Austritt zum', old: null, new: deD(d.exit_date) }, ...(d.reason ? [{ field: 'Grund', old: null, new: d.reason }] : []), ...(d.withDependents ? [{ field: 'Angehörige', old: null, new: 'treten mit aus' }] : [])];
    if (c.kind === 'bescheinigung') rows = [{ field: 'Jahr', old: null, new: String(d.year) }, ...(d.note ? [{ field: 'Hinweis', old: null, new: d.note }] : [])];
    if (c.kind === 'rueckkehr') rows = [{ field: 'Rückkehr', old: deD(p.exit_date) ? `Austritt ${deD(p.exit_date)}` : null, new: p.exit_date && p.exit_date < today() ? 'Wiedereintritt (neue Mitgliedsnummer)' : 'Austritt zurücknehmen' }];
    return { id: c.id, kind: c.kind, label: KIND[c.kind], member_id: c.member_id, created_by: c.created_by || null, scope: SCOPE_KINDS.includes(c.kind), exit_date: d.exit_date || null, notice_date: d.notice_date || null, with: c.kind === 'austritt' && d.withDependents ? db.prepare('SELECT member_id FROM mv_person WHERE (payer_id = ? OR family_of = ?) AND member_id != ? AND (exit_date IS NULL OR exit_date > ?)').all(c.member_id, c.member_id, c.member_id, d.exit_date).map(x => x.member_id) : [], name: p.name, member_no: p.member_no, created_at: c.created_at, status: c.status, reason: c.reason, reviewed_by: c.reviewed_by, reviewed_at: c.reviewed_at,
      rows, holder, names, kuendigung: c.kind === 'kuendigung' ? d : null, cert: c.kind === 'bescheinigung' ? sh.certificateView(c, user, scoped) : null, signed_at: d.signed_at || null, hasSignature: Boolean(c.signature) };
  }
  admin.get('/changes', P, (req, res) => {
    const st = req.query.status === 'alle' ? null : 'offen';
    const rows = db.prepare(`SELECT * FROM mv_change ${st ? "WHERE status = 'offen'" : "WHERE status != 'ersetzt'"} ORDER BY status = 'offen' DESC, id DESC LIMIT 300`).all();
    res.json(rows.map(c => changeView(c, req.user, Boolean(req.mvScope))));
  });
  admin.get('/changes/:id/signature', P, (req, res) => {
    const c = db.prepare('SELECT signature FROM mv_change WHERE id = ?').get(int(req.params.id));
    const m = c && /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(c.signature || '');
    if (!m) return res.status(404).end();
    res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'" }).send(Buffer.from(m[1], 'base64'));
  });
  admin.post('/changes/:id/accept', P, ar(async (req, res) => {
    const c = db.prepare("SELECT * FROM mv_change WHERE id = ? AND status = 'offen'").get(int(req.params.id));
    if (!c) return bad(res, 'Dieser Änderungswunsch ist schon erledigt.', 404);
    if (c.kind === 'bescheinigung') return sh.signCertificate(req, res, c);   // lib/bescheinigung.js
    const d = JSON.parse(c.data || '{}'); const b = req.body || {}; const by = uname(req);
    const p = personRow(c.member_id); if (!p) return bad(res, 'Mitglied nicht gefunden.', 404);
    let mailLines, attachments, mailRes;
    if (SCOPE_KINDS.includes(c.kind)) {   // Meldung einer Abteilungsleitung bestätigen
      if (c.kind === 'eintritt') { db.prepare('UPDATE members SET active = 1 WHERE id = ?').run(c.member_id); store.hist(c.member_id, by, 'Eintritt bestätigt', null, d.entry_date ? deD(d.entry_date) : null); }
      if (c.kind === 'austritt') {
        const date = fees.isDate(b.exit_date) ? b.exit_date : d.exit_date;
        if (!fees.isDate(date)) return bad(res, 'Bitte das Austrittsdatum angeben.');
        const opt = { exit_date: date, reason: d.reason, notice_date: d.notice_date, endFees: d.endFees !== false, endDepts: d.endDepts !== false };
        exitMember(c.member_id, opt, by);
        const mit = [];
        if (d.withDependents) for (const x of db.prepare('SELECT member_id FROM mv_person WHERE (payer_id = ? OR family_of = ?) AND member_id != ? AND (exit_date IS NULL OR exit_date > ?)').all(c.member_id, c.member_id, c.member_id, date)) { mit.push(x.member_id); exitMember(x.member_id, { exit_date: date, reason: d.reason, endFees: opt.endFees, endDepts: opt.endDepts }, by); }   // Beiträge und Abteilungen wie beim Mitglied selbst
        mailRes = await sh.exitMail.afterExit(c.member_id, req.user, b.mail, { exit_date: date, notice_date: d.notice_date, names: [p, ...mit.map(personRow)].filter(Boolean).map(sh.exitMail.fullName) }, 'Austritt der Abteilungsleitung bestätigt');
      }
      if (c.kind === 'rueckkehr') sh.reenterMember(c.member_id, by);
      db.prepare("UPDATE mv_change SET status = 'übernommen', reviewed_by = ?, reviewed_at = ? WHERE id = ?").run(by, nowTs(), c.id);
      C.audit(req.user, `Mitglied: ${KIND[c.kind]} bestätigt`, `${p.name} (gemeldet von ${c.created_by || '–'})`);
      return res.json({ ok: true, ...(mailRes !== undefined ? { mail: mailRes } : {}) });
    }
    if (c.kind === 'daten') {
      const fields = {};
      const pick = Array.isArray(b.fields) ? b.fields : Object.keys(d);
      for (const k of Object.keys(d)) if (CHANGE_FIELDS.includes(k) && pick.includes(k)) fields[k] = d[k];
      if (fields.email && !mailOk(fields.email)) return bad(res, 'Die E-Mail-Adresse ist ungültig.');
      savePerson(c.member_id, fields, `${by} (aus der App)`);
      mailLines = ACCEPT_LINES.daten;
    } else if (c.kind === 'name') {
      const fields = {};
      for (const k of ['first_name', 'last_name']) if (d[k]) fields[k] = one(d[k], 60);
      const before = personRow(c.member_id);
      savePerson(c.member_id, fields, `${by} (aus der App)`);
      sh.afterNameChange(c.member_id, before, { mode: b.name_change, holder: Boolean(b.holder_follow), bankPerm: req.user.perms.includes('mitglieder_bank'), by: `${by} (aus der App)`, user: req.user });
      mailLines = ACCEPT_LINES.name;
    } else if (c.kind === 'bank') {
      if (!req.user.perms.includes('mitglieder_bank')) return bad(res, 'Bankverbindungen übernehmen darf nur, wer das Recht „Bankdaten“ hat.', 403);
      const no = p.member_no || String(c.member_id);
      const ref = store.mandateRefFor(no);
      const sigDate = (d.signed_at || nowTs()).slice(0, 10);
      db.prepare(`INSERT INTO mv_bank(member_id, holder, iban, bic, bank, mandate_ref, mandate_date, updated_at) VALUES (?,?,?,?,?,?,?,?)
        ON CONFLICT(member_id) DO UPDATE SET holder = excluded.holder, iban = excluded.iban, bic = excluded.bic, bank = excluded.bank, mandate_ref = excluded.mandate_ref, mandate_date = excluded.mandate_date,
        mandate_first_used = NULL, mandate_last_used = NULL, mandate_notified = NULL, mandate_revoked = NULL, updated_at = excluded.updated_at`).run(c.member_id, d.holder, d.iban, d.bic, d.bank, ref, sigDate, nowTs());
      if (p.payment !== 'lastschrift') savePerson(c.member_id, { payment: 'lastschrift' }, by);
      store.hist(c.member_id, `${by} (aus der App)`, 'Bankverbindung', null, `${sepa.maskIban(d.iban)}, Mandat ${ref}`);
      const buf = await mandatePdf(c, d, p, ref);
      try { saveDocument(c.member_id, buf, { kind: 'mandat', title: `SEPA-Mandat ${ref}.pdf`, filename: `SEPA-Mandat ${ref}.pdf`, user: by }); } catch (e) { console.error('Mandat speichern:', e.message); }
      mailLines = bankLines(d.iban, ref);
      attachments = [{ filename: `SEPA-Mandat ${ref}.pdf`, content: buf }];
    } else if (c.kind === 'kuendigung') {
      const date = fees.isDate(b.exit_date) ? b.exit_date : d.exit_date;
      if (!fees.isDate(date)) return bad(res, 'Bitte das Austrittsdatum angeben.');
      for (const m of (d.members || [c.member_id])) if (personRow(m)) exitMember(m, { exit_date: date, reason: one(b.reason, 80) || 'Kündigung', notice_date: d.received || c.created_at.slice(0, 10) }, by);
      // Bestätigung mit dem Text aus Einstellungen › Austrittsbestätigung (Standard / angepasst / keine E-Mail – Wahl im Fenster)
      mailRes = await sh.exitMail.afterExit(c.member_id, req.user, b.mail, { exit_date: date, notice_date: d.received || c.created_at.slice(0, 10), names: (d.members || [c.member_id]).map(personRow).filter(Boolean).map(sh.exitMail.fullName) }, 'Kündigung aus der Mitglieder-App bestätigt');
    }
    db.prepare("UPDATE mv_change SET status = 'übernommen', reviewed_by = ?, reviewed_at = ?, signature = CASE WHEN kind = 'bank' THEN NULL ELSE signature END WHERE id = ?").run(by, nowTs(), c.id);
    const mailed = c.kind === 'kuendigung' ? Boolean(mailRes && mailRes.sent) : await mailMember('mitglieder.aenderung-bestaetigt', c.member_id, acceptSubject(c), mailLines, attachments, changeLog(c, req.user));
    C.audit(req.user, `Mitglied: ${KIND[c.kind]} aus der App übernommen`, c.kind === 'name' ? (personRow(c.member_id) || p).name : p.name);   // Namensänderung: der heutige Name, nicht der frühere
    res.json({ ok: true, mailed, ...(c.kind === 'kuendigung' ? { mail: mailRes } : {}) });
  }));
  admin.post('/changes/:id/reject', P, ar(async (req, res) => {
    const c = db.prepare("SELECT * FROM mv_change WHERE id = ? AND status = 'offen'").get(int(req.params.id));
    if (!c) return bad(res, 'Dieser Änderungswunsch ist schon erledigt.', 404);
    if (c.kind === 'bank' && !req.user.perms.includes('mitglieder_bank')) return bad(res, 'Bankverbindungen bearbeiten darf nur, wer das Recht „Bankdaten“ hat.', 403);
    if (c.kind === 'bescheinigung' && req.mvScope) return bad(res, 'Bescheinigungen bearbeitet die Vereinsverwaltung.', 403);
    const reason = txt((req.body || {}).reason, 300);
    db.prepare("UPDATE mv_change SET status = 'abgelehnt', reviewed_by = ?, reviewed_at = ?, reason = ?, signature = NULL WHERE id = ?").run(uname(req), nowTs(), reason || null, c.id);
    const p = personRow(c.member_id) || {};
    if (c.kind === 'bescheinigung') return res.json({ ok: true, mailed: await sh.rejectCertificate(req, c, reason) });
    if (SCOPE_KINDS.includes(c.kind)) {   // Meldung der Abteilungsleitung abgelehnt – keine Mail ans Mitglied
      if (c.kind === 'eintritt') { db.prepare('UPDATE members SET deleted = 1, active = 0 WHERE id = ?').run(c.member_id); }
      store.hist(c.member_id, uname(req), `${KIND[c.kind]} abgelehnt`, null, reason || null);
      C.audit(req.user, `Mitglied: ${KIND[c.kind]} abgelehnt`, `${p.name || ''} (gemeldet von ${c.created_by || '–'})`);
      return res.json({ ok: true });
    }
    const mailed = (req.body || {}).notify === false ? false : await mailMember('mitglieder.aenderung-abgelehnt', c.member_id, `Ihre Mitteilung (${KIND[c.kind]}) – ${club().name}`, rejectLines(c, reason), undefined, changeLog(c, req.user));
    C.audit(req.user, `Mitglied: ${KIND[c.kind]} aus der App abgelehnt`, p.name);
    res.json({ ok: true, mailed });
  }));

  sh.noticeDate = noticeDate;
  // Verwaltung: frühester Austritt für einen Kündigungseingang (Fenster „Austritt“ – Vorschlag nach Kündigungsfrist und Geschäftsjahr)
  admin.get('/notice-date', P, (req, res) => {
    const day = fees.isDate(String(req.query.day || '')) ? String(req.query.day) : today();
    res.json({ date: noticeDate(day), months: Math.max(0, parseInt(S('notice_months', '3'), 10) || 0) });
  });
  sh.notifyBoard = notifyBoard;
  void euro;
}

module.exports = { register };

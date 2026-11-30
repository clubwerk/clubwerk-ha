'use strict';
/**
 * Beitragsberechnung (rein rechnerisch, ohne Datenbank)
 *  - Jeder zugeordnete Beitrag merkt sich „gebucht bis“. Ein Beitragslauf bis Datum X erzeugt alle Zeiträume ab dem Tag danach,
 *    die bis X beginnen – nie doppelt.
 *  - Zeiträume richten sich am Beitragsjahr aus (z. B. 01.05.–30.04.). Wer mitten im Jahr eintritt, zahlt bis zum nächsten
 *    Stichtag anteilig (volle Monate, der Eintrittsmonat zählt mit) – oder voll, wenn der Beitrag so eingestellt ist.
 *  - Ab dem Austritts- bzw. Enddatum beginnen keine neuen Zeiträume mehr.
 */
const { isDate, addDays, addMonths, deD } = require('../../../src/util');   // gemeinsame Datums-Helfer des Kerns
const MONTHS = { jahr: 12, halbjahr: 6, quartal: 3, monat: 1, einmalig: 0 };
const monthIndex = s => Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7)) - 1;

/** nächster Stichtag (Beginn eines Zeitraums) nach dem Tag `from`; yearStart = 'MM-DD', step in Monaten */
function nextAnchor(from, yearStart, step) {
  // erster Stichtag im Jahr vor `from`, dann in Schritten vorwärts
  let a = `${Number(from.slice(0, 4)) - 1}-${yearStart}`;
  while (a <= from) a = addMonths(a, step);
  return a;
}
const isAnchor = (d, yearStart, step) => { let a = `${Number(d.slice(0, 4)) - 1}-${yearStart}`; while (a < d) a = addMonths(a, step); return a === d; };

/** letzter Tag des Beitragsjahres, in das der Tag `entry` fällt (Ende des beitragsfreien Eintrittsjahres) */
const freeEnd = (entry, yearStart) => addDays(nextAnchor(entry, yearStart, 12), -1);

/** Alter an einem Tag (volle Jahre) */
function ageAt(birth, day) {
  if (!isDate(birth) || !isDate(day)) return null;
  let a = Number(day.slice(0, 4)) - Number(birth.slice(0, 4));
  if (day.slice(5) < birth.slice(5)) a--;
  return a;
}

/**
 * Zeiträume eines zugeordneten Beitrags bis `until`.
 * mf = { start_date, end_date, booked_until, cents, interval, prorate }   prorate: anteilig | voll | frei (Eintrittsjahr frei)   (cents = gültiger Betrag je Zeitraum)
 * limit = Austrittsdatum (oder null); yearStart = 'MM-DD'; entry = Eintrittsdatum (bestimmt das beitragsfreie Eintrittsjahr, sonst der Beginn)
 * first = Wahl „erstes Jahr“ am Mitglied (frei | anteilig | voll): gilt nur im Beitragsjahr des Eintritts, danach wieder mf.prorate
 * → [{ from, to, cents, partial, months, free, pro }]   pro: für diesen Zeitraum geltende Regel
 */
function periods(mf, until, { limit = null, yearStart = '01-01', entry = null, first = null } = {}) {
  const out = [];
  if (!isDate(until) || !isDate(mf.start_date)) return out;
  const fyEnd = freeEnd(isDate(entry) ? entry : mf.start_date, yearStart);
  const proAt = d => (first && d <= fyEnd ? first : mf.prorate);
  const step = MONTHS[mf.interval];
  const stop = [mf.end_date, limit].filter(isDate).sort()[0] || null;
  if (step === undefined) return out;
  if (step === 0) {   // einmalig (z. B. Aufnahmegebühr)
    if (!mf.booked_until && mf.start_date <= until && (!stop || mf.start_date <= stop)) out.push({ from: mf.start_date, to: mf.start_date, cents: mf.cents, partial: false, months: 0 });
    return out;
  }
  let cur = mf.booked_until ? addDays(mf.booked_until, 1) : mf.start_date;
  if (cur < mf.start_date) cur = mf.start_date;
  for (let guard = 0; guard < 600 && cur <= until && (!stop || cur <= stop); guard++) {
    const next = nextAnchor(cur, yearStart, step);
    const to = addDays(next, -1);
    let cents = mf.cents, partial = false, months = step;
    if (!isAnchor(cur, yearStart, step)) {
      months = Math.max(1, Math.min(step, monthIndex(next) - monthIndex(cur)));
      partial = true;
      if (proAt(cur) !== 'voll') cents = Math.round(mf.cents * months / step);
    }
    out.push({ from: cur, to, cents, partial, months, pro: proAt(cur) });
    cur = next;
  }
  // „Eintrittsjahr frei“: nur das Beitragsjahr, in das der Eintritt fällt, kostet nichts (wird aber als abgerechnet vermerkt) –
  // nie ein späteres, auch wenn der Beitrag erst später beginnt (später zugeordnet, neue Altersstufe, später in die Abteilung)
  for (const p of out) if (p.pro === 'frei' && p.from <= fyEnd) { p.cents = 0; p.free = true; }
  return out;
}

const fitsAge = (f, age) => (f.age_min == null || age >= f.age_min) && (f.age_max == null || age <= f.age_max);
/** Bei überschneidenden Altersbereichen gilt die höhere Stufe: höchstes Mindestalter, bei Gleichstand die ohne Obergrenze (nie die, aus der man gerade herauswächst) */
const higherFirst = (a, b) => (b.age_min || 0) - (a.age_min || 0) || (a.age_max == null ? 0 : 1) - (b.age_max == null ? 0 : 1);
/** Altersgrenzen überall gleich geschrieben: „ab 19“, „bis einschl. 18“, „12 bis einschl. 18“ (u = Einheit, z. B. ' Jahre') */
const ageLimText = (f, u = '') => { const lo = f.age_min || null; return lo != null && f.age_max != null ? `${lo} bis einschl. ${f.age_max}${u}` : f.age_max != null ? `bis einschl. ${f.age_max}${u}` : lo != null ? `ab ${lo}${u}` : ''; };
/** Beitragsarten gleicher Art (Beitrag/Zusatz, Abteilung, Rhythmus; nicht Familie, nicht einmalig, aktiv), deren Altersbereiche sich überschneiden → [{ a, b }] */
function ageOverlaps(list) {
  const own = list.filter(f => f.active !== 0 && !f.family && f.interval !== 'einmalig' && (f.age_min != null || f.age_max != null)), out = [];
  for (let i = 0; i < own.length; i++) for (let j = i + 1; j < own.length; j++) {
    const a = own[i], b = own[j];
    if (a.kind !== b.kind || (a.department_id || null) !== (b.department_id || null) || a.interval !== b.interval) continue;
    if ((a.age_min || 0) <= (b.age_max == null ? Infinity : b.age_max) && (b.age_min || 0) <= (a.age_max == null ? Infinity : a.age_max)) out.push({ a, b });
  }
  return out;
}
/**
 * Passende Altersstufe aus einer Liste von Beiträgen (age_min/age_max).
 * Ohne Geburtsdatum gilt die Stufe ohne Obergrenze mit dem höchsten Mindestalter (= Erwachsene) – markiert als assumed.
 * → { fee, age, assumed }
 */
function pickByAge(list, birth, day) {
  const age = ageAt(birth, day);
  if (!list || !list.length) return { fee: null, age, assumed: false };
  if (age == null) {
    const open = list.filter(f => f.age_max == null).sort((a, b) => (b.age_min || 0) - (a.age_min || 0));
    return { fee: open[0] || null, age: null, assumed: true };
  }
  return { fee: list.filter(f => fitsAge(f, age)).sort(higherFirst)[0] || null, age, assumed: false };
}

const INTERVAL_LABEL ={ jahr: 'jährlich', halbjahr: 'halbjährlich', quartal: 'vierteljährlich', monat: 'monatlich', einmalig: 'einmalig' };
/** „05/2026–04/2027“ bzw. „Mai 2026“ für Buchungstexte */
function periodText(from, to) {
  if (from === to) return deD(from);
  const a = `${from.slice(5, 7)}/${from.slice(0, 4)}`, b = `${to.slice(5, 7)}/${to.slice(0, 4)}`;
  return a === b ? a : `${a}–${b}`;
}

module.exports = { MONTHS, INTERVAL_LABEL, periods, ageAt, pickByAge, fitsAge, higherFirst, ageLimText, ageOverlaps, isDate, addDays, addMonths, nextAnchor, freeEnd, periodText, deD };

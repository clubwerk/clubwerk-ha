'use strict';
/* Anonymisieren: Stellen, an denen der Name eines Mitglieds als Text mitläuft (Empfängerlisten, Protokolle, Anträge, Änderungswünsche anderer).
   Zugeordnet wird über die Mitglieds-ID. Einträge ohne ID (Protokoll, ältere Tür- und Beregnungseinträge) nur, wenn niemand sonst so heißt.
   Belege behalten den Namen (Forderungen, Platzgebühren, Lichtgeld, Rechnungen, Übergabeprotokolle), ebenso die Ehrentafel der Turniere –
   vollständige Liste: planung/review-sicherheit-2612.md, Entscheidung 3. */
const maske = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Name als ganzes Wort („Anna Berg“ trifft nicht „Anna Bergmann“) */
const nameWort = x => new RegExp(`(?<![\\p{L}\\p{N}-])${maske(x)}(?![\\p{L}\\p{N}-])`, 'giu');

module.exports = function anonym(C) {
  const { db } = C, vault = C.require('./vault');
  /** Heißt sonst niemand so (weder ein anderes Konto noch ein Benutzer der Verwaltung)? Nur dann darf nach dem Namen gesucht werden. */
  const eindeutig = (id, name) => !db.prepare('SELECT 1 FROM members WHERE id != ? AND lower(name) = lower(?)').get(id, name)
    && !db.prepare('SELECT 1 FROM admin_users WHERE lower(name) = lower(?) AND member_id IS NOT ?').get(name, id);

  /** im Tresor verschlüsselt – nur lesbar, wenn er offen ist: Name in Kündigungen, die ein anderes Familienmitglied eingereicht hat */
  function wuensche(id, label) {
    for (const c of db.prepare("SELECT id, data FROM mv_change WHERE kind = 'kuendigung' AND member_id != ?").all(id)) {
      let d; try { d = JSON.parse(c.data || '{}'); } catch (e) { continue; }
      const i = Array.isArray(d.members) && Array.isArray(d.names) ? d.members.indexOf(id) : -1;
      if (i < 0 || d.names[i] == null || d.names[i] === label) continue;
      d.names[i] = label; db.prepare('UPDATE mv_change SET data = ? WHERE id = ?').run(JSON.stringify(d), c.id);
    }
  }
  /** Familienantrag eines anderen: die eine Person unkenntlich machen, der Antrag bleibt der Nachweis der übrigen (person_ids; ältere Anträge: nur bei eindeutigem Namen) */
  function antraege(id, label, name) {
    for (const a of db.prepare("SELECT id, data, person_ids FROM mv_application WHERE status = 'angenommen' AND COALESCE(member_id, 0) != ?").all(id)) {
      let d, ids; try { d = JSON.parse(a.data || '{}'); ids = a.person_ids ? JSON.parse(a.person_ids) : null; } catch (e) { continue; }
      const ps = (Array.isArray(d.persons) ? d.persons : []).filter((x, i) => x.last_name !== label && ( (ids ? ids[i] === id : name && `${x.first_name} ${x.last_name}`.toLowerCase() === name.toLowerCase())));
      if (!ps.length) continue;
      for (const p of ps) {
        const heisst = [`${p.first_name} ${p.last_name}`, `${p.last_name}, ${p.first_name}`].map(x => x.toLowerCase());
        for (const k of ['holder', 'signer']) if (d[k] && heisst.includes(String(d[k]).trim().toLowerCase())) d[k] = label;   // Kontoinhaber, Unterzeichner
        Object.assign(p, { first_name: '', last_name: label, birth_date: p.birth_date ? `${String(p.birth_date).slice(0, 4)}-07-01` : p.birth_date });
        for (const k of ['email', 'mobile']) if (p[k]) p[k] = '';
      }
      db.prepare('UPDATE mv_application SET data = ? WHERE id = ?').run(JSON.stringify(d), a.id);
    }
  }
  /** Verlauf anderer Mitglieder: im Tresor. Ist er zu, merkt sich eine Einstellung den Namen, bis er aufgeht – auch über einen Neustart */
  const offene = () => { try { return JSON.parse(C.setting('namen_offen') || '[]'); } catch (e) { return []; } };
  function spaeter() {
    const l = offene(); if (!l.length || vault.locked()) return;
    db.transaction(() => { for (const o of l) { texte('mv_history', ['old', 'new'], o.namen, o.label); antraege(o.id, o.label, o.name); } C.setSetting2('namen_offen', ''); })();
  }
  /** Text-Einträge ohne ID: voller Name als „Vorname Nachname“ und „Nachname, Vorname“ */
  function texte(tabelle, spalten, namen, label) {
    const wo = spalten.flatMap(s => namen.map(() => `instr(lower(COALESCE(${s}, '')), lower(?)) > 0`)).join(' OR ');
    for (const r of db.prepare(`SELECT id, ${spalten.join(', ')} FROM ${tabelle} WHERE ${wo}`).all(...spalten.flatMap(() => namen))) {
      const neu = spalten.map(s => (r[s] == null ? null : namen.reduce((t, n) => t.replace(nameWort(n), () => label), String(r[s]))));
      if (spalten.some((s, i) => neu[i] !== r[s])) db.prepare(`UPDATE ${tabelle} SET ${spalten.map(s => `${s} = ?`).join(', ')} WHERE id = ?`).run(...neu, r.id);
    }
  }

  /** alles, was sicher zur Mitglieds-ID gehört. name = null: früher anonymisiert, der Name ist nicht mehr bekannt */
  function entferne(id, label, name = null) {
    const einzig = Boolean(name) && eindeutig(id, name);
    db.prepare('UPDATE event_guests SET name = ? WHERE member_id = ?').run(label, id);   // Gästeliste einer Veranstaltung
    db.prepare('DELETE FROM mv_application WHERE member_id = ?').run(id);   // Beitrittserklärung (Name, Anschrift, Bankverbindung, Unterschrift)
    C.require('./mailer').anonymisiere(id, label, einzig ? name : null);
    C.callHooksSync('memberAnonymized', id, name, label, einzig);   // auch ausgeschaltete Module (src/plugins.js)
    if (!vault.locked()) { wuensche(id, label); antraege(id, label, einzig ? name : null); }
    if (!einzig || !name.includes(' ')) return;
    const p = db.prepare('SELECT first_name, last_name FROM members WHERE id = ?').get(id) || {};
    const namen = [...new Set([name, p.first_name && p.last_name ? `${p.last_name}, ${p.first_name}` : C.require('./db').lastFirst(name)])].filter(n => n.includes(' '));
    texte('audit_log', ['detail'], namen, label);
    if (vault.locked()) C.setSetting2('namen_offen', JSON.stringify([...offene(), { id, name, namen, label }])); else texte('mv_history', ['old', 'new'], namen, label);
  }

  /** Einmal nachholen für alle, die schon vor dieser Fassung anonymisiert wurden: nur über die Mitglieds-ID. Wartet auf den Tresor. */
  function nachholen() {
    spaeter();
    if (C.setting('namen_nachgeholt') === '1' || vault.locked()) return;
    db.transaction(() => {
      for (const m of db.prepare('SELECT m.id, m.name FROM mv_person p JOIN members m ON m.id = p.member_id WHERE p.anonymized_at IS NOT NULL').all()) { entferne(m.id, m.name); bild(m.id); }
      C.setSetting2('namen_nachgeholt', '1');
    })();
  }
  /** Profilbild samt Datei; erst nach dem Umbenennen aufrufen, das Protokoll nennt den Namen des Kontos */
  function bild(id) { if ((db.prepare('SELECT photo FROM members WHERE id = ?').get(id) || {}).photo) C.require('./photos').remove(id, null); }
  return { entferne, nachholen, bild, nochmal: () => C.setSetting2('namen_nachgeholt', '') };
};
module.exports.nameWort = nameWort;

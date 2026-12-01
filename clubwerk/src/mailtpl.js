'use strict';
/* Gestaltung der System-E-Mails: ein ruhiges HTML-Layout mit Vereinslogo und Vereinsfarbe.
   Jede Mail behält ihre Textfassung (für Mailprogramme ohne HTML); das HTML wird daraus erzeugt.
   Optional strukturiert: card = { title, rows: [[Bezeichnung, Wert], …], button: { label, url } }.
   Nur Tabellen und Inline-Stile – so sieht es auch in Outlook, Gmail und Apple Mail gleich aus. */
const { getSetting, clubColor: color, mixColor } = require('./db');

const { esc } = require('./util');
const tint = (hex, t) => mixColor(hex, 'white', t);   // Richtung Weiß mischen (0 = Farbe, 1 = weiß)
/** Logo als eingebettetes Bild (PNG/JPG – SVG zeigen viele Mailprogramme nicht) */
function logo() {
  try {
    if (getSetting('club_logo_png', '') && getSetting('club_logo_png_ver', '') === getSetting('club_logo_ver', 'std')) return { content: Buffer.from(getSetting('club_logo_png', ''), 'base64'), contentType: 'image/png', ext: 'png' };
    const t = getSetting('club_logo_type', '');
    if (getSetting('club_logo', '') && /png|jpe?g/i.test(t)) return { content: Buffer.from(getSetting('club_logo', ''), 'base64'), contentType: /png/i.test(t) ? 'image/png' : 'image/jpeg', ext: /png/i.test(t) ? 'png' : 'jpg' };
  } catch (e) { /* ohne Logo */ }
  return null;
}
/** Breite für 40 px Höhe – das Logo behält sein Seitenverhältnis (PNG: Maße aus dem Kopf der Datei), höchstens 80 px */
function logoWidth(lg) {
  const b = lg.content;
  if (lg.ext !== 'png' || b.length < 24 || b.readUInt32BE(12) !== 0x49484452) return 40;
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
  return w && h ? Math.max(20, Math.min(80, Math.round(40 * w / h))) : 40;
}

/** Klartext → Absätze/Listen; „Hallo …,“ und der Gruß am Ende werden erkannt */
function body(text) {
  const blocks = String(text || '').replace(/\r/g, '').split(/\n{2,}/).map(b => b.trim()).filter(Boolean);
  const P = 'margin:0 0 14px;font-size:15px;line-height:1.55;color:#1f2723;overflow-wrap:anywhere;word-break:break-word;';
  return blocks.map((b, i) => {
    const lines = b.split('\n');
    if (lines.every(l => /^\s*[-•·]\s+/.test(l))) return `<ul style="margin:0 0 14px;padding-left:20px;font-size:15px;line-height:1.55;color:#1f2723;">${lines.map(l => `<li style="margin:0 0 4px;">${esc(l.replace(/^\s*[-•·]\s+/, ''))}</li>`).join('')}</ul>`;
    const last = i === blocks.length - 1 && /^(viele|beste|liebe|freundliche|sportliche|herzliche)?\s*grü(ß|ss)e/i.test(lines[0]);
    if (last) return `<!--SIG--><p style="margin:18px 0 0;font-size:14px;line-height:1.5;color:#5b6660;">${lines.map(esc).join('<br>')}</p>`;
    return `<p style="${P}">${lines.map(esc).join('<br>')}</p>`;
  }).join('');
}

/**
 * render({ subject, text, card }) → { html, attachments }
 * card: { title, rows: [[k, v]], button: { label, url } | true (= Mitglieder-App) }
 * htmlBody: fertiges HTML (selbst geschriebene Rundmail) – kommt unverändert in denselben Rahmen; footer: eigener Fußtext (mit {0} für den Vereinsnamen)
 * preview: Logo als data:-Bild statt cid (für die Vorschau im Browser)
 */
function render({ subject, text = undefined, card = undefined, preheader = undefined, htmlBody = undefined, footer = undefined, preview = false, lang = undefined }) {
  const c = require('./theme').vars(color(), '', 'light').brand, soft = tint(color(), 0.9), line = tint(color(), 0.8), club = getSetting('club_name', 'Verein');   // Knöpfe und Kopf mit weißer Schrift: kontrastgesicherte Vereinsfarbe (auch bei hellem Gelb lesbar)
  const lg = logo();
  const logoSrc = lg && preview ? `data:${lg.contentType};base64,${lg.content.toString('base64')}` : 'cid:vereinslogo@clubwerk';
  const att = preview ? [] : lg ? [{ filename: `logo.${lg.ext}`, content: lg.content, contentType: lg.contentType, cid: 'vereinslogo@clubwerk', contentDisposition: 'inline' }] : [];
  const initials = club.split(/\s+/).filter(w => /^[A-ZÄÖÜ]/.test(w)).map(w => w[0]).slice(0, 2).join('') || club.slice(0, 2).toUpperCase();
  const head = `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
      <td style="vertical-align:middle;padding-right:12px;">${lg ? `<img src="${logoSrc}" width="${logoWidth(lg)}" height="40" alt="" style="display:block;width:${logoWidth(lg)}px;height:40px;border:0;">`
        : `<div style="width:40px;height:40px;border-radius:10px;background:${c};color:#ffffff;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;font-weight:700;line-height:40px;text-align:center;">${esc(initials)}</div>`}</td>
      <td style="vertical-align:middle;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:16px;font-weight:700;line-height:1.3;color:#1f2723;">${esc(club)}</td></tr></table>`;
  const heading = (card && card.heading) || String(subject || '').replace(new RegExp(`\\s+[–-]\\s+${club.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), '');
  if (card && card.title && card.title === heading) card = { ...card, title: '' };
  let cardHtml = '';
  if (card && (card.title || (card.rows && card.rows.length) || card.calendar)) {
    const rows = (card.rows || []).filter(r => r && r[1] != null && r[1] !== '');
    cardHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 18px;background:${soft};border:1px solid ${line};border-radius:12px;">
      <tr><td style="padding:16px 18px;">
        ${card.title ? `<div style="font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:17px;font-weight:700;line-height:1.35;color:#1f2723;margin:0 0 ${rows.length ? 10 : 0}px;">${esc(card.title)}</div>` : ''}
        ${rows.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows.map(([k, v]) => String(v).length > 36 || String(k).length > 18   // langer Wert oder lange Bezeichnung (z. B. „Gläubiger-Identifikationsnummer“): Bezeichnung darüber, Wert in voller Breite – sonst wird die Karte am Handy breiter als der Bildschirm
          ? `<tr><td colspan="2" style="padding:6px 0 0;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:13.5px;font-weight:400;line-height:1.45;color:#5b6660;">${esc(k)}</td></tr>
          <tr><td colspan="2" style="padding:2px 0 4px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14.5px;font-weight:600;line-height:1.45;color:#1f2723;">${esc(v)}</td></tr>`
          : `<tr>
          <td style="padding:4px 12px 4px 0;width:34%;vertical-align:top;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:13.5px;font-weight:400;line-height:1.45;color:#5b6660;">${esc(k)}</td>
          <td style="padding:4px 0;vertical-align:top;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14.5px;font-weight:600;line-height:1.45;color:#1f2723;">${esc(v)}</td></tr>`).join('')}</table>` : ''}
        ${card.calendar && /^https:\/\//i.test(String(card.calendar.url || '')) ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:14px 0 2px;"><tr>
          <td style="border-radius:10px;background:${c};"><a href="${esc(card.calendar.url)}" style="display:inline-block;padding:11px 18px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14.5px;font-weight:700;line-height:1;color:#ffffff;text-decoration:none;border-radius:10px;">${esc(card.calendar.label || 'Zu deinem Kalender hinzufügen')}</a></td></tr></table>` : ''}
      </td></tr></table>`;
  }
  /* Nummerierte Schritte: Kreis (feste Spalte, 32 px) direkt neben dem Text – E-Mail-tauglich als Tabelle, Inline-Stile */
  const F = "-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const stepsHtml = card && Array.isArray(card.steps) && card.steps.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 18px;">${card.steps.map((t, i) => `<tr>
      <td width="40" valign="top" style="width:40px;padding:0 0 12px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td width="28" height="28" align="center" valign="middle" style="width:28px;height:28px;border-radius:14px;background:${c};font-family:${F};font-size:14px;font-weight:700;line-height:28px;color:#ffffff;">${i + 1}</td></tr></table></td>
      <td valign="top" style="padding:3px 0 12px;font-family:${F};font-size:15px;line-height:1.5;color:#1f2723;">${esc(t)}</td></tr>`).join('')}</table>` : '';
  const btn = card && card.button && card.button !== true ? card.button : null;   // eigener Knopf je Mail (kein pauschales „In der App öffnen“ mehr)
  const wide = btn && btn.wide;   // über die ganze Breite, mindestens 52 px hoch (Handlungsaufforderung)
  const btnHtml = btn && wide && /^https?:\/\//i.test(String(btn.url || '')) ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 ${btn.note ? 8 : 18}px;"><tr>
      <td align="center" style="border-radius:12px;background:${c};"><a href="${esc(btn.url)}" style="display:block;padding:18px 16px;min-height:16px;font-family:${F};font-size:17px;font-weight:700;line-height:1.2;color:#ffffff;text-align:center;text-decoration:none;border-radius:12px;">${esc(btn.label || 'Öffnen')}</a></td></tr></table>${btn.note ? `<div style="margin:0 0 18px;font-family:${F};font-size:12.5px;line-height:1.45;color:#5b6660;text-align:center;">${esc(btn.note)}</div>` : ''}`
    : btn && /^https?:\/\//i.test(String(btn.url || '')) ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 6px;"><tr>
      <td style="border-radius:10px;background:${c};"><a href="${esc(btn.url)}" style="display:inline-block;padding:12px 20px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;font-weight:700;line-height:1;color:#ffffff;text-decoration:none;border-radius:10px;">${esc(btn.label || 'Öffnen')}</a></td></tr></table>` : '';
  /* Zwei (oder mehr) Knöpfe nebeneinander, z. B. „Ich komme“ / „Ich komme nicht“: card.buttons = [{ label, url, outline }] – outline = Umriss statt gefüllt */
  const btns = card && Array.isArray(card.buttons) ? card.buttons.filter(b => b && b.label && /^https?:\/\//i.test(String(b.url || ''))).slice(0, 3) : [];
  const btnsHtml = btns.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 18px;"><tr>${btns.map((b, i) => `${i ? '<td width="4%" style="width:4%;font-size:0;line-height:0;">&nbsp;</td>' : ''}
      <td align="center" width="${Math.floor((100 - 4 * (btns.length - 1)) / btns.length)}%" style="border-radius:12px;${b.outline ? `background:#ffffff;border:2px solid ${c};` : `background:${c};border:2px solid ${c};`}"><a href="${esc(b.url)}" style="display:block;padding:14px 6px;font-family:${F};font-size:15px;font-weight:700;line-height:1.2;color:${b.outline ? c : '#ffffff'};text-align:center;text-decoration:none;border-radius:12px;">${esc(b.label)}</a></td>`).join('')}</tr></table>` : '';
  const pre = preheader || (card && card.title) || '';
  const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>${esc(subject)}</title>
<style>.cw-user p{margin:0 0 14px}.cw-user h2{font-size:18px;margin:18px 0 8px}.cw-user h3{font-size:16px;margin:16px 0 6px}.cw-user ul,.cw-user ol{margin:0 0 14px;padding-left:22px}.cw-user blockquote{margin:0 0 14px;padding:2px 0 2px 14px;border-left:3px solid ${line};color:#5b6660}.cw-user hr{border:0;border-top:1px solid #edf1ef;margin:16px 0}.cw-user a{color:${c}}.cw-user img{max-width:100%;height:auto}.cw-user table{max-width:100%}.cw-user pre{white-space:pre-wrap}</style></head>
<body style="margin:0;padding:0;background:#f2f4f3;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
${pre ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(pre)}</div>` : ''}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f2f4f3;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;"><tr><td align="center" style="padding:24px 12px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e3e8e5;">
    <tr><td style="height:5px;background:${c};font-size:0;line-height:0;">&nbsp;</td></tr>
    <tr><td style="padding:22px 26px 6px;">${head}</td></tr>
    <tr><td style="padding:14px 26px 22px;"><div style="font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:20px;font-weight:700;line-height:1.3;color:#1f2723;margin:0 0 14px;">${esc(heading)}</div>
      <div style="font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">${(() => { const top = wide && card.buttonTop;   // breiter Knopf gleich nach der Anrede
        const main = htmlBody != null ? `<div class="cw-user" style="font-size:15px;line-height:1.55;color:#1f2723;overflow-wrap:anywhere;word-break:break-word;">${htmlBody}</div>`
          : card && (card.before != null || card.after != null) ? body(card.before) + (top ? btnHtml : '') + stepsHtml + cardHtml + body(card.after) : stepsHtml + cardHtml + body(text);
        return top ? main : main.includes('<!--SIG-->') ? main.replace('<!--SIG-->', btnHtml + btnsHtml) : main + btnHtml + btnsHtml; })()}</div></td></tr>
    <tr><td style="padding:18px 26px 22px;border-top:1px solid #edf1ef;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;font-weight:400;line-height:1.5;color:#8a948f;">
      ${esc(require('./i18n').tr(footer || 'Diese Nachricht wurde automatisch von {0} verschickt.', lang)).split('{0}').join(esc(club))}</td></tr>
  </table>
</td></tr></table></body></html>`;
  return { html, attachments: att };
}

module.exports = { render, esc, logo };

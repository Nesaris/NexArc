// Rapports : inventaire, conformité, correctifs. Chacun est un tableau (en-têtes
// + lignes) rendu en CSV (tableur) ou en PDF (A4 paysage), sans dépendance :
// le PDF est écrit à la main, polices standard Helvetica (aucune police
// embarquée), texte en WinAnsi.
//
// Une cellule CSV qui commence par = + - @ (ou tabulation, retour) est
// préfixée d'une apostrophe : un nom de poste ou de logiciel ne devient pas une
// formule dans le tableur de celui qui ouvre le rapport.

export const TYPES_RAPPORT = ['inventaire', 'conformite', 'correctifs'];

const json = t => { try { return t ? JSON.parse(t) : null; } catch { return null; } };
const date = s => s ? new Date(s * 1000).toISOString().slice(0, 16).replace('T', ' ') : '';
const go = n => n ? (n >= 1024 ? `${(n / 1024).toFixed(1)} To` : `${Math.round(n)} Go`) : '';

export function rapport(type, { parc, db, correctifs, visibles = null, maintenant = Date.now() }) {
  const machines = db.prepare('SELECT * FROM machines ORDER BY site COLLATE NOCASE, host COLLATE NOCASE').all().filter(m => !visibles || visibles.has(m.id));
  const genere = new Date(maintenant).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  if (type === 'inventaire') {
    return {
      titre: 'Inventaire du parc', genere, sous: `${machines.length} poste(s)`,
      colonnes: ['Poste', 'Parc', 'Système', 'Adresse IP', 'Fabricant', 'Modèle', 'N° de série', 'Processeur', 'Mémoire', 'Stockage', 'Logiciels', 'Dernière remontée'],
      largeurs: [10, 7, 11, 7, 7, 10, 8, 14, 5, 6, 5, 9],
      lignes: machines.map(m => {
        const inv = json(m.inventory) || {};
        const sw = json(m.software);
        const stockage = (inv.physical_disks?.length ? inv.physical_disks.reduce((t, d) => t + (Number(d.size_gb) || 0), 0) : (inv.disks || []).reduce((t, d) => t + (Number(d.total_gb) || 0), 0));
        return [m.host, m.site, m.os || '', m.ip || '', inv.vendor || '', inv.model || '', inv.serial || '', inv.cpu_model || '',
          inv.ram_total_gb ? `${inv.ram_total_gb} Go` : '', go(stockage), Array.isArray(sw) ? String(sw.length) : '', date(m.last_report)];
      }),
    };
  }
  if (type === 'conformite') {
    const ouvertes = new Map();
    for (const a of db.prepare("SELECT machine_id, COUNT(*) n FROM alertes WHERE etat = 'ouverte' GROUP BY machine_id").all()) ouvertes.set(a.machine_id, a.n);
    const agents = machines.filter(m => m.source === 'agent');
    const lignes = agents.map(m => {
      const ok = !['absent', 'inactif'].includes(m.av) && m.fw !== 'inactif' && m.enc !== 'non chiffré' && !(m.sec_n > 0) && m.risk < 75;
      return { ok, l: [m.host, m.site, m.os || '', m.av || 'inconnu', m.fw || 'inconnu', m.enc || 'inconnu', String(m.patch || 0), String(m.sec_n || 0), String(m.risk ?? ''), String(ouvertes.get(m.id) || 0), ok ? 'Oui' : 'Non'] };
    });
    const n = lignes.filter(x => x.ok).length;
    return {
      titre: 'Conformité du parc', genere, sous: `${n} conforme(s) sur ${lignes.length} poste(s) avec agent (${lignes.length ? Math.round(100 * n / lignes.length) : 0} %)`,
      colonnes: ['Poste', 'Parc', 'Système', 'Antivirus', 'Pare-feu', 'Chiffrement', 'Correctifs', 'dont sécurité', 'Risque', 'Alertes', 'Conforme'],
      largeurs: [12, 9, 13, 10, 8, 10, 6, 7, 5, 5, 6],
      lignes: lignes.map(x => x.l),
    };
  }
  if (type === 'correctifs') {
    const cat = correctifs.catalogue(visibles);
    const lib = { attente: 'À décider', approuvee: 'Approuvée', refusee: 'Refusée' };
    const libCat = { securite: 'Sécurité', systeme: 'Système', applications: 'Application' };
    return {
      titre: 'Correctifs', genere, sous: `${cat.length} mise(s) à jour, ${cat.reduce((t, u) => t + u.postes, 0)} installation(s) en attente, ${cat.reduce((t, u) => t + u.echecs, 0)} échec(s)`,
      colonnes: ['Mise à jour', 'Identifiant', 'Catégorie', 'Décision', 'En attente', 'Installés', 'Échecs', 'Vue le'],
      largeurs: [30, 18, 8, 8, 6, 6, 5, 9],
      lignes: cat.map(u => [u.nom, u.ident, libCat[u.categorie], lib[u.statut], String(u.postes), String(u.reussis), String(u.echecs), date(u.premier_vu)]),
    };
  }
  return null;
}

export function enCsv(r) {
  const cellule = v => {
    let t = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
    return /[";\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  // Point-virgule et BOM : ce qu'un tableur en français ouvre directement.
  return '﻿' + [r.colonnes, ...r.lignes].map(l => l.map(cellule).join(';')).join('\r\n') + '\r\n';
}

// ── PDF ─────────────────────────────────────────────────────────────────────
// Largeur approximative d'un texte Helvetica (en unités de 1/1000 em) : assez
// juste pour couper une cellule sans déborder sur la voisine.
const LARGES = /[MWmw@%]/, ETROITS = /[iljtfI.,;:'|!() ]/;
const largeur = (t, taille) => [...t].reduce((s, c) => s + (LARGES.test(c) ? 850 : ETROITS.test(c) ? 300 : /[A-Z0-9]/.test(c) ? 650 : 540), 0) * taille / 1000;
function couper(t, max, taille) {
  t = String(t ?? '').replace(/\s+/g, ' ');
  if (largeur(t, taille) <= max) return t;
  while (t.length > 1 && largeur(t + '…', taille) > max) t = t.slice(0, -1);
  return t + '…';
}
// WinAnsi : les caractères latins passent, le reste devient « ? ».
const WIN = { '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89, 'Š': 0x8a, '‹': 0x8b, 'Œ': 0x8c, 'Ž': 0x8e, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '˜': 0x98, '™': 0x99, 'š': 0x9a, '›': 0x9b, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f };
function texte(t) {
  let o = '';
  for (const c of String(t)) {
    const k = c.codePointAt(0);
    const b = WIN[c] ?? (k >= 0x20 && k < 0x7f ? k : k >= 0xa0 && k <= 0xff ? k : 0x3f);
    o += b === 0x28 || b === 0x29 || b === 0x5c ? '\\' + String.fromCharCode(b) : b < 0x80 ? String.fromCharCode(b) : '\\' + b.toString(8).padStart(3, '0');
  }
  return `(${o})`;
}

export function enPdf(r) {
  const L = 842, H = 595, M = 36, haut = 18, taille = 7.5;
  const utile = L - 2 * M;
  const total = r.largeurs.reduce((a, b) => a + b, 0);
  const cols = r.largeurs.map(w => w * utile / total);
  const parPage = Math.floor((H - 2 * M - 70) / haut);
  const pages = [];
  for (let i = 0; i < Math.max(1, r.lignes.length); i += parPage) pages.push(r.lignes.slice(i, i + parPage));
  const flux = pages.map((lignes, p) => {
    const o = [];
    let y = H - M;
    o.push(`BT /F2 15 Tf ${M} ${y - 14} Td ${texte(r.titre)} Tj ET`);
    o.push(`BT /F1 8.5 Tf 0.42 0.45 0.5 rg ${M} ${y - 30} Td ${texte(`${r.sous}  ·  généré le ${r.genere}  ·  NEXARC`)} Tj ET`);
    y -= 50;
    // En-tête du tableau.
    o.push(`0.94 0.95 0.97 rg ${M} ${y - haut} ${utile} ${haut} re f`);
    let x = M;
    for (let c = 0; c < cols.length; c++) { o.push(`BT /F2 ${taille} Tf 0.2 0.22 0.27 rg ${(x + 4).toFixed(1)} ${y - 12} Td ${texte(couper(r.colonnes[c], cols[c] - 8, taille))} Tj ET`); x += cols[c]; }
    y -= haut;
    lignes.forEach((l, i) => {
      if (i % 2) o.push(`0.975 0.98 0.985 rg ${M} ${y - haut} ${utile} ${haut} re f`);
      let xx = M;
      for (let c = 0; c < cols.length; c++) { o.push(`BT /F1 ${taille} Tf 0.1 0.11 0.13 rg ${(xx + 4).toFixed(1)} ${y - 12} Td ${texte(couper(l[c], cols[c] - 8, taille))} Tj ET`); xx += cols[c]; }
      y -= haut;
    });
    if (!r.lignes.length) o.push(`BT /F1 9 Tf 0.42 0.45 0.5 rg ${M + 4} ${y - 14} Td ${texte('Aucune ligne.')} Tj ET`);
    o.push(`0.85 0.86 0.89 RG 0.5 w ${M} ${M + 14} m ${L - M} ${M + 14} l S`);
    o.push(`BT /F1 7.5 Tf 0.42 0.45 0.5 rg ${L - M - 60} ${M} Td ${texte(`page ${p + 1} / ${pages.length}`)} Tj ET`);
    return o.join('\n');
  });
  // Objets : 1 catalogue, 2 pages, 3-4 polices, puis (page, contenu) par page.
  const objets = [];
  const kids = pages.map((_, i) => `${5 + 2 * i} 0 R`).join(' ');
  objets.push('<< /Type /Catalog /Pages 2 0 R >>');
  objets.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  objets.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  objets.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  flux.forEach((f, i) => {
    objets.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${L} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + 2 * i} 0 R >>`);
    objets.push(`<< /Length ${Buffer.byteLength(f, 'latin1')} >>\nstream\n${f}\nendstream`);
  });
  let sortie = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const positions = [];
  objets.forEach((o, i) => { positions.push(Buffer.byteLength(sortie, 'latin1')); sortie += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(sortie, 'latin1');
  sortie += `xref\n0 ${objets.length + 1}\n0000000000 65535 f \n${positions.map(p => String(p).padStart(10, '0') + ' 00000 n \n').join('')}`;
  sortie += `trailer\n<< /Size ${objets.length + 1} /Root 1 0 R /Info << /Producer (NEXARC) /Title ${texte(r.titre)} >> >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(sortie, 'latin1');
}

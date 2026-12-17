// Matériel détaillé : ce qui a changé d'un inventaire à l'autre, et l'état de
// santé que l'on peut en tirer (disques, batterie).
//
// Une catégorie n'est comparée que si les DEUX inventaires la portent : un
// agent qui passe à la version détaillée ne fait pas croire que tout vient
// d'être posé, et un champ illisible une fois (droits, outil absent) ne fait
// pas croire qu'un composant a été retiré.

const go = v => (typeof v === 'number' && v > 0 ? (v >= 1024 ? `${(v / 1024).toFixed(1)} To` : `${v} Go`) : '');
const net = (...p) => p.filter(x => x !== undefined && x !== null && String(x).trim()).join(' ').trim();
const liste = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : null);

// Pour chaque catégorie : une clé stable par composant et son libellé lisible.
const CATEGORIES = {
  memory: {
    nom: 'Barrette mémoire',
    lire: inv => liste(inv.memory),
    cle: b => net(b.slot, b.serial || '', b.size_gb),
    libelle: b => net(b.slot || '', go(b.size_gb), b.type || '', b.vendor || ''),
  },
  physical_disks: {
    nom: 'Disque',
    lire: inv => liste(inv.physical_disks),
    cle: d => net(d.serial || d.model, d.size_gb),
    libelle: d => net(d.model || 'disque', go(d.size_gb), d.serial ? `(${d.serial})` : ''),
  },
  gpus: {
    nom: 'Carte graphique',
    lire: inv => liste(inv.gpus),
    cle: g => net(g.name),
    libelle: g => net(g.name),
  },
  monitors: {
    nom: 'Écran',
    lire: inv => liste(inv.monitors),
    cle: e => net(e.vendor, e.name, e.serial),
    libelle: e => net(e.name || e.vendor || 'écran', e.serial ? `(${e.serial})` : ''),
  },
};

// Valeurs uniques : changées plutôt qu'ajoutées ou retirées.
const UNIQUES = [
  ['Processeur', inv => inv.cpu_model],
  ['Mémoire totale', inv => (inv.ram_total_gb ? `${inv.ram_total_gb} Go` : '')],
  ['Carte mère', inv => net(inv.board?.vendor, inv.board?.model, inv.board?.serial ? `(${inv.board.serial})` : '')],
  ['BIOS', inv => net(inv.bios?.version, inv.bios?.date ? `du ${inv.bios.date}` : '')],
  ['Numéro de série', inv => inv.serial],
];

export function differences(ancien, nouveau) {
  if (!ancien || !nouveau || typeof ancien !== 'object' || typeof nouveau !== 'object') return [];
  const out = [];
  for (const c of Object.values(CATEGORIES)) {
    const a = c.lire(ancien), b = c.lire(nouveau);
    if (!a || !b || (!a.length && !b.length)) continue;
    // Une catégorie vidée d'un coup est un échec de lecture plus qu'un démontage.
    if (a.length && !b.length) continue;
    const ka = new Map(a.map(x => [c.cle(x), x])), kb = new Map(b.map(x => [c.cle(x), x]));
    for (const [k, x] of kb) if (!ka.has(k)) out.push({ type: 'ajout', texte: `${c.nom} ajouté${c.nom === 'Barrette mémoire' || c.nom === 'Carte graphique' ? 'e' : ''} : ${c.libelle(x)}` });
    for (const [k, x] of ka) if (!kb.has(k)) out.push({ type: 'retrait', texte: `${c.nom} retiré${c.nom === 'Barrette mémoire' || c.nom === 'Carte graphique' ? 'e' : ''} : ${c.libelle(x)}` });
  }
  for (const [nom, lire] of UNIQUES) {
    const a = String(lire(ancien) || '').trim(), b = String(lire(nouveau) || '').trim();
    if (a && b && a !== b) out.push({ type: 'change', texte: `${nom} : ${a} → ${b}` });
  }
  return out.slice(0, 40).map(x => ({ ...x, texte: x.texte.slice(0, 300) }));
}

// Santé tirée de l'inventaire : { regle → texte | null }. Une règle n'apparaît
// que si l'inventaire porte de quoi en juger.
export function sante(inv, { usureDisquePct = 90, batteriePct = 60 } = {}) {
  const etat = {};
  if (!inv || typeof inv !== 'object') return etat;
  const disques = liste(inv.physical_disks) || [];
  const juges = disques.filter(d => d.health || typeof d.wear_pct === 'number');
  if (juges.length) {
    const malades = juges.filter(d => /fail|unhealthy|warning|critical|défaill/i.test(String(d.health || '')));
    const uses = juges.filter(d => typeof d.wear_pct === 'number' && d.wear_pct >= usureDisquePct);
    etat['sante-disque'] = malades.length
      ? `Disque en défaut : ${malades.map(d => net(d.model || 'disque', d.serial ? `(${d.serial})` : '')).join(', ')}.`
      : uses.length ? `Disque usé à ${Math.max(...uses.map(d => d.wear_pct))} % : ${uses.map(d => d.model || 'disque').join(', ')}.` : null;
  }
  const bat = inv.battery;
  if (bat && typeof bat === 'object' && typeof bat.health_pct === 'number') {
    etat.batterie = bat.health_pct < batteriePct ? `Batterie à ${bat.health_pct} % de sa capacité d'origine${bat.cycles ? ` (${bat.cycles} cycles)` : ''}.` : null;
  }
  return etat;
}

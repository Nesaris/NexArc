// Tâches à distance et automatisations.
//
// Types autorisés en liste fermée. Une commande libre (« cmd ») exige le rôle
// admin et un renfort récent (contrôlé dans l'API) ; les autres restent à la
// portée d'un membre. Chaque tâche créée et chaque résultat sont journalisés,
// sans jamais le contenu sensible (la charge d'une commande libre n'est pas
// écrite en clair). Un agent ne relève et ne répond qu'à SES tâches : l'agent
// est identifié par son jeton, jamais par un nom qu'il choisit.
import { nouvelleRef, secondes, transaction } from './base.js';
import { chargeCorrectifs } from './correctifs.js';

export const KINDS = new Set(['cmd', 'install', 'uninstall', 'inventory', 'update', 'wol', 'eteindre', 'redemarrer', 'reveil-prep', 'preparer-ecran', 'agent-maj', 'correctifs', 'script', 'gestion']);
// Gestes sur le système, créés par leurs seules routes (admin sous renfort) :
// arrêter, redémarrer, préparer le réveil par le réseau, préparer l'écran.
// Aucune charge : l'agent sait quoi faire. « agent-maj » (mise à jour de
// l'agent) porte l'empreinte du code attendu, écrite par le serveur.
export const SYSTEME = ['eteindre', 'redemarrer', 'reveil-prep', 'preparer-ecran'];
export const CIBLES = new Set(['tous', 'site', 'host', 'oskind']);
// Ce qu'un opérateur, une automatisation ou le Hub peut demander. « wol » n'en
// fait pas partie : seule la route de réveil en crée, avec l'adresse MAC et la
// diffusion qu'elle calcule elle-même.
export const DEMANDES = ['cmd', 'install', 'uninstall', 'inventory', 'update'];
// Le motif de l'agent (PAQUET dans nexarc-agent.py) : un nom de paquet ne
// commence jamais par un tiret, il ne peut pas devenir une option.
export const PAQUET = /^[A-Za-z0-9][A-Za-z0-9._+:@/-]{0,120}$/;

// Message d'erreur si la charge ne convient pas à son type, sinon null.
export function chargeRefusee(kind, payload) {
  if (kind === 'inventory') return payload ? 'L\'inventaire ne prend aucune charge.' : null;
  if (kind === 'update') return payload && !PAQUET.test(payload) ? 'Nom de paquet invalide.' : null;
  if (kind === 'install' || kind === 'uninstall') return PAQUET.test(payload) ? null : 'Nom de paquet invalide.';
  if (kind === 'cmd') return payload ? null : 'Commande manquante.';
  if (SYSTEME.includes(kind)) return payload ? 'Ce geste ne prend aucune charge.' : null;
  if (kind === 'correctifs') return chargeCorrectifs(payload);
  if (kind === 'script') return chargeScript(payload);
  if (kind === 'gestion') return chargeGestion(payload);
  if (kind === 'agent-maj') return /^[0-9a-f]{64}$/.test(payload) ? null : 'Empreinte du code de l\'agent attendue.';
  return 'Type de tâche non admis.';
}

// Script de la bibliothèque : le texte, son langage, ses paramètres (passés en
// variables d'environnement NEXARC_<NOM>, jamais recopiés dans le texte).
export const LANGAGES = ['powershell', 'cmd', 'bash', 'sh', 'python'];
export const NOM_PARAM = /^[A-Z][A-Z0-9_]{0,30}$/;
export const SCRIPT_MAX = 64 * 1024;
export function chargeScript(payload) {
  let p;
  try { p = JSON.parse(payload); } catch { return 'Charge de script illisible.'; }
  if (!p || typeof p !== 'object' || !LANGAGES.includes(p.langage)) return 'Langage de script non admis.';
  if (typeof p.contenu !== 'string' || !p.contenu.trim() || p.contenu.length > SCRIPT_MAX) return 'Script vide ou trop long.';
  const params = p.params ?? {};
  if (typeof params !== 'object' || Array.isArray(params) || Object.keys(params).length > 20) return 'Paramètres invalides.';
  for (const [k, v] of Object.entries(params)) if (!NOM_PARAM.test(k) || typeof v !== 'string' || v.length > 2000 || v.includes('\0')) return `Paramètre ${k} invalide.`;
  if (p.delai != null && !(Number.isInteger(p.delai) && p.delai >= 10 && p.delai <= 3600)) return 'Délai entre 10 s et 1 h.';
  return null;
}

// Gestionnaires à distance : fichiers, processus, services. Une liste fermée
// d'opérations, chacune avec ses seuls champs.
export const GESTION = {
  fichiers: { lister: ['chemin'], supprimer: ['chemin'], telecharger: ['chemin', 'transfert'], deposer: ['chemin', 'transfert'], dossier: ['chemin'] },
  processus: { lister: [], tuer: ['pid'] },
  services: { lister: [], demarrer: ['nom'], arreter: ['nom'], redemarrer: ['nom'] },
};
export const NOM_SERVICE = /^[A-Za-z0-9][A-Za-z0-9 ._@:-]{0,120}$/;
export function chargeGestion(payload) {
  let p;
  try { p = JSON.parse(payload); } catch { return 'Charge illisible.'; }
  const ops = GESTION[p?.objet];
  if (!ops || !ops[p.op]) return 'Opération non admise.';
  for (const k of Object.keys(p)) if (!['objet', 'op', ...ops[p.op]].includes(k)) return 'Champ inconnu.';
  for (const k of ops[p.op]) {
    const v = p[k];
    if (k === 'pid' && !(Number.isInteger(v) && v > 0 && v < 2 ** 31)) return 'PID invalide.';
    if (k === 'chemin' && (typeof v !== 'string' || !v || v.length > 1024 || v.includes('\0'))) return 'Chemin invalide.';
    if (k === 'nom' && (typeof v !== 'string' || !NOM_SERVICE.test(v))) return 'Nom de service invalide.';
    if (k === 'transfert' && (typeof v !== 'string' || !/^[A-Za-z0-9_-]{16,32}$/.test(v))) return 'Transfert invalide.';
  }
  return null;
}

export class Taches {
  constructor(db, { parc, synapse, journal, flux, commandeLibre = false }) {
    this.db = db; this.parc = parc; this.synapse = synapse; this.journal = journal; this.flux = flux; this.commandeLibre = commandeLibre;
    this.surCreation = null;   // le canal de l'agent : la tâche part sans attendre la relève
  }

  // auteur : ce qui s'affiche (identifiant, « hub »), auteurCompte : le compte
  // du socle, qui permet d'exporter et d'effacer ce qui se rattache à lui.
  creer(machineId, { kind, payload = '', auteur, auteurCompte = null, sensible = false, lot = null }) {
    const ref = nouvelleRef();
    const t = secondes();
    this.db.prepare(`INSERT INTO taches(ref, machine_id, kind, payload, sensible, status, cree, auteur, auteur_compte, lot)
      VALUES(?,?,?,?,?,'attente',?,?,?,?)`).run(ref, machineId, kind, payload, sensible ? 1 : 0, t, auteur || null, auteurCompte, lot);
    // Trace d'exécution : toujours traçable, jamais le contenu d'une commande libre.
    this.journal?.ecrire({ acteur: auteurCompte || auteur || null, action: 'tache.creee', objet: this.parc.machine(machineId)?.host || null, details: { kind, ...(sensible ? {} : { apercu: String(payload).slice(0, 80) }) } });
    try { this.surCreation?.(machineId); } catch { /* la relève ordinaire la prendra */ }
    return this.db.prepare('SELECT * FROM taches WHERE ref = ?').get(ref);
  }

  liste(machineId, limite = 25) {
    return this.db.prepare('SELECT * FROM taches WHERE machine_id = ? ORDER BY id DESC LIMIT ?').all(machineId, Math.max(1, Math.min(limite, 100)));
  }
  enAttente(machineId) {
    return this.db.prepare("SELECT COUNT(*) n FROM taches WHERE machine_id = ? AND status = 'attente'").get(machineId).n;
  }

  // Relève par l'agent : uniquement les tâches de SA machine.
  relever(machineId, delaiTache) {
    const now = secondes();
    const rows = transaction(this.db, () => {
      const dues = this.db.prepare("SELECT * FROM taches WHERE machine_id = ? AND status = 'attente' ORDER BY id LIMIT 5").all(machineId);
      for (const r of dues) this.db.prepare("UPDATE taches SET status='cours', debut=? WHERE id=?").run(now, r.id);
      return dues;
    });
    // Clé « jobs » : le contrat que l'agent (et l'UI) attendent.
    return { jobs: rows.map(r => ({ id: r.ref, kind: r.kind, payload: r.payload })), timeout: delaiTache };
  }

  resultat(ref, machineId, output, rc) {
    const r = this.db.prepare('SELECT * FROM taches WHERE ref = ? AND machine_id = ?').get(ref, machineId);
    if (!r) return false;
    const now = secondes();
    this.db.prepare("UPDATE taches SET status=?, output=?, rc=?, fin=? WHERE id=?")
      .run(rc === 0 ? 'fait' : 'echec', String(output || '').slice(0, 200000), rc, now, r.id);
    const m = this.parc.machine(machineId);
    this.journal?.ecrire({ action: 'tache.resultat', objet: m?.host || null, resultat: rc === 0 ? 'ok' : 'erreur', details: { kind: r.kind, rc } });
    // À SYNAPSE, l'origine seulement, jamais l'identifiant d'un opérateur.
    const origine = r.auteur === 'hub' ? 'le Hub' : String(r.auteur || '').startsWith('auto:') ? `l'automatisation ${r.auteur.slice(5)}` : 'un opérateur';
    if (m) this.synapse?.tacheFinie(m.host, r.kind, rc, origine);
    return true;
  }

  ciblesDe(row) {
    let q = "SELECT id FROM machines WHERE source = 'agent'";
    const args = [];
    if (row.cible === 'site') { q += ' AND site = ?'; args.push(row.cible_val); }
    else if (row.cible === 'host') { q += ' AND host = ?'; args.push(row.cible_val); }
    else if (row.cible === 'oskind') { q += ' AND oskind = ?'; args.push(row.cible_val); }
    return this.db.prepare(q).all(...args).map(r => r.id);
  }

  // Toutes les tâches d'un passage, ou aucune : un passage interrompu ne laisse
  // pas la moitié du parc servie et l'automatisation marquée comme faite.
  lancer(row, { acteur = null, now = secondes() } = {}) {
    const sensible = row.kind === 'cmd' || row.kind === 'script';
    const ids = transaction(this.db, () => {
      const cibles = this.ciblesDe(row);
      for (const mid of cibles) {
        this.db.prepare("INSERT INTO taches(ref, machine_id, kind, payload, sensible, status, cree, auteur) VALUES(?,?,?,?,?,'attente',?,?)")
          .run(nouvelleRef(), mid, row.kind, row.payload || '', sensible ? 1 : 0, now, `auto:${row.nom}`);
      }
      this.db.prepare('UPDATE automatisations SET dernier_run=?, runs=runs+1, dernier_statut=? WHERE id=?')
        .run(now, cibles.length ? `${cibles.length} poste(s)` : 'aucun poste', row.id);
      return cibles;
    });
    this.journal?.ecrire({ acteur, action: 'automatisation.lancee', objet: row.nom, details: { kind: row.kind, postes: ids.length } });
    if (ids.length) this.synapse?.automatisation(row.nom, row.kind, ids.length);
    return ids.length;
  }

  // Toutes les minutes : les automatisations dues sont lancées. Une commande
  // libre ne part que si NEXARC_ALLOW_EXEC l'autorise encore : une
  // automatisation créée avant qu'on la désactive (ou reprise de la 1.x) attend.
  tour() {
    const now = secondes();
    const heure = new Date().getHours();
    for (const row of this.db.prepare("SELECT * FROM automatisations WHERE actif = 1 AND (kind <> 'cmd' OR ?)").all(this.commandeLibre ? 1 : 0)) {
      const due = (now - (row.dernier_run || 0)) >= row.toutes_h * 3600;
      if (row.toutes_h >= 24 && heure !== (row.heure || 0)) continue;
      if (due) this.lancer(row, { now });
    }
  }
}

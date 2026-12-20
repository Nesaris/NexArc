// Supervision fine : des moniteurs définis une fois, appliqués à une cible
// (tout le parc, un parc, un poste, un système), qui ouvrent et résolvent
// leurs alertes comme les règles de posture.
//
// Les moniteurs « agent » (service, processus, journal, volume) partent avec
// la relève des tâches : l'agent les évalue à chaque remontée et rend
// { id, ok, valeur }. Les moniteurs « seuil » (processeur, mémoire, disque
// au-delà d'une valeur pendant N minutes) s'évaluent ici, sur les mesures
// remontées : rien de plus à demander au poste.
import { nouvelleRef, secondes } from './base.js';

export const TYPES_MONITEUR = {
  service: { agent: true, libelle: 'Service' },
  processus: { agent: true, libelle: 'Processus' },
  journal: { agent: true, libelle: 'Journal d\'événements' },
  volume: { agent: true, libelle: 'Volume' },
  seuil: { agent: false, libelle: 'Seuil' },
};
export const SEVS = ['info', 'warn', 'crit'];
export const MAX_MONITEURS = 100;
const NOM = /^[A-Za-z0-9][A-Za-z0-9 ._@:()+-]{0,120}$/;
const CHEMIN = /^[A-Za-z0-9/\\:._ -]{1,200}$/;
const JOURNAUX = ['System', 'Application', 'Security', 'syslog'];
const NIVEAUX = ['critique', 'erreur', 'avertissement'];

// Paramètres d'un moniteur, normalisés ; une chaîne d'erreur s'ils ne
// conviennent pas.
export function parametres(type, p) {
  p = p && typeof p === 'object' && !Array.isArray(p) ? p : {};
  const ent = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
  switch (type) {
    case 'service':
      return NOM.test(p.nom || '') ? { nom: p.nom } : 'Nom de service : lettres, chiffres, . _ @ : - (120 au plus).';
    case 'processus':
      return NOM.test(p.nom || '') ? { nom: p.nom, absent: !!p.absent } : 'Nom de processus invalide.';
    case 'journal': {
      if (!JOURNAUX.includes(p.journal)) return 'Journal : System, Application, Security ou syslog.';
      if (!NIVEAUX.includes(p.niveau)) return 'Niveau : critique, erreur ou avertissement.';
      const ids = String(p.ids || '').split(',').map(x => x.trim()).filter(Boolean);
      if (ids.length > 10 || !ids.every(x => /^\d{1,6}$/.test(x))) return 'Identifiants d\'événement : nombres séparés par des virgules (10 au plus).';
      if (p.source && !NOM.test(p.source)) return 'Source invalide.';
      if (!ent(p.seuil, 1, 10000) || !ent(p.minutes, 5, 1440)) return 'Seuil (1 à 10000) et fenêtre (5 à 1440 min) attendus.';
      return { journal: p.journal, niveau: p.niveau, ids: ids.join(','), source: p.source || '', seuil: p.seuil, minutes: p.minutes };
    }
    case 'volume':
      if (!CHEMIN.test(p.chemin || '') || !ent(p.max, 1, 100)) return 'Volume (C:\\ ou /data) et seuil en % attendus.';
      return { chemin: p.chemin, max: p.max };
    case 'seuil':
      if (!['cpu', 'ram', 'disk', 'temp'].includes(p.mesure) || !ent(p.max, 1, p.mesure === 'temp' ? 130 : 100) || !ent(p.minutes, 0, 1440)) return 'Mesure (cpu, ram, disk, temp), seuil (en %, ou en °C pour temp) et durée en minutes attendus.';
      return { mesure: p.mesure, max: p.max, minutes: p.minutes };
    default: return 'Type de moniteur inconnu.';
  }
}

const MESURES = { cpu: 'Processeur', ram: 'Mémoire', disk: 'Disque', temp: 'Température' };

export class Supervision {
  constructor(db, { taches, alertes }) { this.db = db; this.taches = taches; this.alertes = alertes; }

  moniteurs() {
    const etats = this.db.prepare('SELECT moniteur_id, SUM(ok = 0) ko, COUNT(*) n FROM moniteur_etats GROUP BY moniteur_id').all();
    const par = new Map(etats.map(e => [e.moniteur_id, e]));
    return this.db.prepare('SELECT * FROM moniteurs ORDER BY nom COLLATE NOCASE').all().map(m => ({
      id: m.ref, nom: m.nom, type: m.type, cible: m.cible, cible_val: m.cible_val, params: JSON.parse(m.params), sev: m.sev, actif: !!m.actif,
      postes: this.taches.ciblesDe(m).length, en_defaut: par.get(m.id)?.ko || 0, evalues: par.get(m.id)?.n || 0,
    }));
  }
  moniteur(ref) { return this.db.prepare('SELECT * FROM moniteurs WHERE ref = ?').get(String(ref)) || null; }

  enregistrer(b, ref = null) {
    const v = [b.nom, b.type, b.cible, b.cible_val, JSON.stringify(b.params), b.sev];
    if (ref) { this.db.prepare('UPDATE moniteurs SET nom=?, type=?, cible=?, cible_val=?, params=?, sev=? WHERE ref=?').run(...v, ref); return ref; }
    const r = nouvelleRef();
    this.db.prepare('INSERT INTO moniteurs(nom, type, cible, cible_val, params, sev, ref, actif, cree) VALUES(?,?,?,?,?,?,?,1,?)').run(...v, r, secondes());
    return r;
  }

  // Un moniteur supprimé ou suspendu ne laisse pas d'alerte ouverte derrière lui.
  fermerAlertes(m) {
    const now = secondes();
    for (const a of this.db.prepare("SELECT a.*, m.id mid FROM alertes a JOIN machines m ON m.id = a.machine_id WHERE a.regle = ? AND a.etat = 'ouverte'").all('moniteur:' + m.ref)) {
      this.alertes.resoudre(this.db.prepare('SELECT * FROM machines WHERE id = ?').get(a.mid), a, now);
    }
    this.db.prepare('DELETE FROM moniteur_etats WHERE moniteur_id = ?').run(m.id);
  }

  // Ce que l'agent de ce poste doit évaluer (avec la relève des tâches).
  pourAgent(machine) {
    const l = [];
    for (const m of this.db.prepare("SELECT * FROM moniteurs WHERE actif = 1 AND type <> 'seuil'").all()) {
      if (this.vise(m, machine)) l.push({ id: m.ref, type: m.type, params: JSON.parse(m.params) });
    }
    return l;
  }

  vise(m, machine) {
    if (machine.source !== 'agent') return false;
    if (m.cible === 'tous') return true;
    if (m.cible === 'site') return String(machine.site).toLowerCase() === String(m.cible_val).toLowerCase();
    if (m.cible === 'host') return machine.host === m.cible_val;
    if (m.cible === 'oskind') return machine.oskind === m.cible_val;
    return false;
  }

  // Après une remontée : les résultats de l'agent et les seuils locaux.
  relever(machine, resultats = [], now = secondes()) {
    const par = new Map((Array.isArray(resultats) ? resultats : []).filter(r => r && typeof r.id === 'string').map(r => [r.id, r]));
    const etat = {}, sevs = {};
    const poser = this.db.prepare(`INSERT INTO moniteur_etats(moniteur_id, machine_id, ok, valeur, depuis, at) VALUES(?,?,?,?,?,?)
      ON CONFLICT(moniteur_id, machine_id) DO UPDATE SET ok = excluded.ok, valeur = excluded.valeur,
        depuis = CASE WHEN moniteur_etats.ok = excluded.ok THEN moniteur_etats.depuis ELSE excluded.depuis END, at = excluded.at`);
    for (const m of this.db.prepare('SELECT * FROM moniteurs WHERE actif = 1').all()) {
      if (!this.vise(m, machine)) continue;
      const p = JSON.parse(m.params), regle = 'moniteur:' + m.ref;
      let ok, valeur;
      if (m.type === 'seuil') {
        // Un poste sans sonde n'est pas évalué en température.
        if (p.mesure === 'temp' && !Number.isInteger(machine.temp)) continue;
        const v = Number(machine[p.mesure]) || 0;
        ok = v < p.max; valeur = p.mesure === 'temp' ? `${v} °C` : `${v} %`;
      } else {
        const r = par.get(m.ref);
        if (!r || typeof r.ok !== 'boolean') continue;   // non évalué : rien ne change
        ok = r.ok; valeur = String(r.valeur ?? '').slice(0, 200);
      }
      poser.run(m.id, machine.id, ok ? 1 : 0, valeur, now, now);
      const depuis = this.db.prepare('SELECT depuis FROM moniteur_etats WHERE moniteur_id = ? AND machine_id = ?').get(m.id, machine.id).depuis;
      const duree = m.type === 'seuil' ? p.minutes * 60 : 0;
      sevs[regle] = m.sev;
      etat[regle] = !ok && now - depuis >= duree ? this.texte(m, p, valeur) : ok ? null : undefined;
      if (etat[regle] === undefined) delete etat[regle];
    }
    if (Object.keys(etat).length) this.alertes.appliquer(machine, etat, now, sevs);
  }

  texte(m, p, valeur) {
    switch (m.type) {
      case 'service': return `${m.nom} : service ${p.nom} arrêté (${valeur || 'état inconnu'}).`;
      case 'processus': return p.absent ? `${m.nom} : processus ${p.nom} en cours d'exécution.` : `${m.nom} : processus ${p.nom} absent.`;
      case 'journal': return `${m.nom} : ${valeur} événement(s) ${p.niveau} dans ${p.journal} en ${p.minutes} min (seuil ${p.seuil}).`;
      case 'volume': return `${m.nom} : ${p.chemin} rempli à ${valeur} (seuil ${p.max} %).`;
      default: return `${m.nom} : ${MESURES[p.mesure]} à ${valeur} (seuil ${p.max} ${p.mesure === 'temp' ? '°C' : '%'}${p.minutes ? ` pendant ${p.minutes} min` : ''}).`;
    }
  }

  // État par poste d'un moniteur (pour la fiche du moniteur).
  etats(m) {
    return this.db.prepare(`SELECT e.ok, e.valeur, e.depuis, e.at, ma.ref, ma.host FROM moniteur_etats e
      JOIN machines ma ON ma.id = e.machine_id WHERE e.moniteur_id = ? ORDER BY e.ok, ma.host`).all(m.id)
      .map(e => ({ machine: { id: e.ref, host: e.host }, ok: !!e.ok, valeur: e.valeur, depuis: e.depuis, at: e.at }));
  }
  // Moniteurs d'un poste (fiche du poste).
  duPoste(machineId) {
    return this.db.prepare(`SELECT e.ok, e.valeur, e.depuis, e.at, mo.ref, mo.nom, mo.type, mo.sev FROM moniteur_etats e
      JOIN moniteurs mo ON mo.id = e.moniteur_id WHERE e.machine_id = ? ORDER BY e.ok, mo.nom`).all(machineId)
      .map(e => ({ id: e.ref, nom: e.nom, type: e.type, sev: e.sev, ok: !!e.ok, valeur: e.valeur, depuis: e.depuis, at: e.at }));
  }
}

// Politiques de correctifs : quelles mises à jour (catégories), sur quels
// postes (cible), quand (fenêtre de maintenance), dans quel ordre (anneaux) et
// avec quelle approbation. Le serveur ne fait que décider et déposer des
// tâches « correctifs » : l'agent installe, avec les outils du poste (Windows
// Update, winget, apt/dnf, softwareupdate/brew), des noms qu'il revalide.
//
// Anneaux : une mise à jour n'atteint l'anneau N qu'après au moins une
// installation réussie et aucun échec dans les anneaux inférieurs, et après le
// délai de la politique, compté depuis cette première réussite (anneau 1 :
// depuis qu'on l'a vue). Sans politique active d'anneau inférieur, la
// condition tombe.
import { nouvelleRef, secondes, transaction } from './base.js';

export const CATEGORIES = ['securite', 'systeme', 'applications'];
export const APPROBATIONS = ['auto', 'securite', 'manuelle'];
// Ce qu'une tâche « correctifs » peut nommer : une lettre ou un chiffre d'abord
// (jamais une option), puis des caractères de noms de paquets et de libellés.
export const ELEMENT = /^[A-Za-z0-9][A-Za-z0-9 ._+:@()/,-]{0,150}$/;
const KB = /^KB\d{5,8}$/;
const PAR_TACHE = 60;
const REESSAI = 12 * 3600;
export const MAX_POLITIQUES = 40;

// Charge d'une tâche « correctifs » : message d'erreur, sinon null.
export function chargeCorrectifs(payload) {
  let p;
  try { p = JSON.parse(payload); } catch { return 'Charge de correctifs illisible.'; }
  if (!p || typeof p !== 'object' || Array.isArray(p)) return 'Charge de correctifs illisible.';
  for (const k of Object.keys(p)) if (!['systeme', 'apps', 'redemarrage'].includes(k)) return 'Champ inconnu dans la charge.';
  for (const k of ['systeme', 'apps']) {
    const l = p[k] ?? [];
    if (!Array.isArray(l) || l.length > PAR_TACHE || !l.every(x => typeof x === 'string' && ELEMENT.test(x))) return 'Nom de mise à jour invalide.';
  }
  if (!['jamais', 'si-requis'].includes(p.redemarrage ?? 'jamais')) return 'Redémarrage : jamais ou si-requis.';
  if (!(p.systeme?.length || p.apps?.length)) return 'Aucune mise à jour à installer.';
  return null;
}

// Une mise à jour remontée par un agent → sa clé, son identifiant installable.
export function decrire(u, oskind) {
  const kind = u?.kind === 'Application' ? 'Application' : 'Système';
  const nom = String(u?.name || '').slice(0, 200);
  let ident = String(u?.id || '').trim();
  if (!ident) ident = oskind === 'win' && kind === 'Système' ? '' : nom;
  if (!ident || !ELEMENT.test(ident)) return null;
  if (oskind === 'win' && kind === 'Système' && !KB.test(ident)) return null;
  const famille = oskind === 'win' ? 'win' : oskind === 'mac' ? 'mac' : 'lin';
  return { cle: `${famille}:${kind === 'Application' ? 'app' : 'sys'}:${ident}`, nom: nom || ident, kind, ident, securite: !!u?.security };
}

export const categorieDe = u => u.securite ? 'securite' : u.kind === 'Application' ? 'applications' : 'systeme';

// Dans la fenêtre ? jours : bit 0 = dimanche ; la fenêtre peut passer minuit.
export function dansFenetre(p, date = new Date()) {
  const h = date.getHours(), j = date.getDay(), veille = (j + 6) % 7;
  const fin = p.heure + p.duree_h;
  if (p.duree_h >= 24) return !!(p.jours & (1 << j));
  if (fin <= 24) return !!(p.jours & (1 << j)) && h >= p.heure && h < fin;
  return (!!(p.jours & (1 << j)) && h >= p.heure) || (!!(p.jours & (1 << veille)) && h < fin - 24);
}

export class Correctifs {
  constructor(db, { taches, parc, journal, acces = null }) {
    this.db = db; this.taches = taches; this.parc = parc; this.journal = journal; this.acces = acces;
  }

  politiques() {
    return this.db.prepare('SELECT * FROM politiques_maj ORDER BY anneau, nom COLLATE NOCASE').all().map(p => ({
      id: p.ref, nom: p.nom, cible: p.cible, cible_val: p.cible_val, anneau: p.anneau,
      categories: p.categories.split(',').filter(Boolean), approbation: p.approbation, delai_jours: p.delai_jours,
      jours: p.jours, heure: p.heure, duree_h: p.duree_h, redemarrage: p.redemarrage, actif: !!p.actif,
      dernier_passage: p.dernier_passage, dernier_statut: p.dernier_statut || '', postes: this.taches.ciblesDe(p).length,
    }));
  }
  politique(ref) { return this.db.prepare('SELECT * FROM politiques_maj WHERE ref = ?').get(String(ref)) || null; }

  enregistrer(b, ref = null) {
    const v = [b.nom, b.cible, b.cible_val, b.anneau, b.categories.join(','), b.approbation, b.delai_jours, b.jours, b.heure, b.duree_h, b.redemarrage];
    if (ref) {
      this.db.prepare(`UPDATE politiques_maj SET nom=?, cible=?, cible_val=?, anneau=?, categories=?, approbation=?, delai_jours=?,
        jours=?, heure=?, duree_h=?, redemarrage=? WHERE ref=?`).run(...v, ref);
      return ref;
    }
    const r = nouvelleRef();
    this.db.prepare(`INSERT INTO politiques_maj(nom, cible, cible_val, anneau, categories, approbation, delai_jours, jours, heure, duree_h,
      redemarrage, ref, actif, cree) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1,?)`).run(...v, r, secondes());
    return r;
  }

  // Les mises à jour que les postes rapportent, par machine (clé → description).
  rapportees(rows = this.db.prepare("SELECT id, oskind, updates FROM machines WHERE source = 'agent'").all()) {
    const par = new Map();
    for (const m of rows) {
      let l = [];
      try { l = m.updates ? JSON.parse(m.updates) : []; } catch { l = []; }
      const siennes = new Map();
      for (const u of Array.isArray(l) ? l : []) { const d = decrire(u, m.oskind); if (d) siennes.set(d.cle, d); }
      par.set(m.id, siennes);
    }
    return par;
  }

  // Chaque mise à jour vue entre au catalogue (en attente de décision).
  recenser(par = this.rapportees()) {
    const ins = this.db.prepare('INSERT OR IGNORE INTO maj_connues(cle, nom, kind, ident, securite, premier_vu) VALUES(?,?,?,?,?,?)');
    const now = secondes();
    transaction(this.db, () => { for (const s of par.values()) for (const d of s.values()) ins.run(d.cle, d.nom, d.kind, d.ident, d.securite ? 1 : 0, now); });
    return par;
  }

  // Catalogue : chaque mise à jour, sa décision, combien de postes l'attendent,
  // l'ont reçue, ont échoué. machines : les identifiants visibles (isolation).
  catalogue(visibles = null) {
    const par = this.recenser();
    const voit = id => !visibles || visibles.has(id);
    const essais = this.db.prepare(`SELECT e.cle, e.machine_id, t.status FROM maj_essais e JOIN taches t ON t.ref = e.tache_ref
      WHERE e.id IN (SELECT MAX(id) FROM maj_essais GROUP BY cle, machine_id)`).all();
    const bilan = new Map();
    for (const e of essais) {
      if (!voit(e.machine_id)) continue;
      const b = bilan.get(e.cle) || { reussis: 0, echecs: 0, en_cours: 0 };
      if (e.status === 'fait') b.reussis++; else if (e.status === 'echec') b.echecs++; else b.en_cours++;
      bilan.set(e.cle, b);
    }
    const attente = new Map();
    for (const [mid, s] of par) if (voit(mid)) for (const c of s.keys()) attente.set(c, (attente.get(c) || 0) + 1);
    return this.db.prepare('SELECT * FROM maj_connues ORDER BY premier_vu DESC').all()
      .map(u => ({ cle: u.cle, nom: u.nom, kind: u.kind, ident: u.ident, securite: !!u.securite, categorie: categorieDe({ securite: !!u.securite, kind: u.kind }),
        statut: u.statut, decide_par: u.decide_par || '', decide: u.decide || null, premier_vu: u.premier_vu,
        postes: attente.get(u.cle) || 0, ...(bilan.get(u.cle) || { reussis: 0, echecs: 0, en_cours: 0 }) }))
      .filter(u => u.postes || u.reussis || u.echecs || u.en_cours);
  }

  decider(cles, statut, compte) {
    const now = secondes();
    const upd = this.db.prepare('UPDATE maj_connues SET statut = ?, decide_par = ?, decide = ? WHERE cle = ?');
    return transaction(this.db, () => cles.reduce((n, c) => n + upd.run(statut, statut === 'attente' ? null : compte, statut === 'attente' ? null : now, c).changes, 0));
  }

  // Approuvée pour cette politique ? Une refusée ne part jamais.
  approuvee(u, p) {
    if (u.statut === 'refusee') return false;
    if (u.statut === 'approuvee') return true;
    return p.approbation === 'auto' || (p.approbation === 'securite' && !!u.securite);
  }

  // Date à partir de laquelle la mise à jour peut atteindre l'anneau de p ;
  // null : pas encore (anneau inférieur sans réussite, ou avec un échec).
  depart(u, p, anneauxActifs) {
    const inferieur = anneauxActifs.some(a => a < p.anneau);
    if (!inferieur) return u.premier_vu;
    const r = this.db.prepare(`SELECT MIN(CASE WHEN t.status = 'fait' THEN t.fin END) ok, SUM(t.status = 'echec') ko
      FROM maj_essais e JOIN taches t ON t.ref = e.tache_ref WHERE e.cle = ? AND e.anneau < ?`).get(u.cle, p.anneau);
    if (!r?.ok || r.ko > 0) return null;
    return r.ok;
  }

  // Une tâche « correctifs » pour ces mises à jour sur ce poste, tracée.
  deposer(mid, maj, { politique = null, anneau = 1, redemarrage = 'jamais', auteur, auteurCompte = null }) {
    const choix = maj.slice(0, PAR_TACHE);
    const payload = JSON.stringify({
      systeme: choix.filter(u => u.kind !== 'Application').map(u => u.ident),
      apps: choix.filter(u => u.kind === 'Application').map(u => u.ident), redemarrage,
    });
    if (chargeCorrectifs(payload)) return null;
    const t = this.taches.creer(mid, { kind: 'correctifs', payload, auteur, auteurCompte });
    const ins = this.db.prepare('INSERT INTO maj_essais(machine_id, cle, politique_id, anneau, tache_ref, at) VALUES(?,?,?,?,?,?)');
    for (const u of choix) ins.run(mid, u.cle, politique, anneau, t.ref, secondes());
    return t;
  }

  // Appliquer tout de suite des mises à jour choisies, sur les postes qui les
  // attendent (et que le compte voit).
  appliquer(cles, { auteur, auteurCompte, visibles = null }) {
    const par = this.recenser();
    let n = 0;
    for (const [mid, s] of par) {
      if (visibles && !visibles.has(mid)) continue;
      const maj = cles.map(c => s.get(c)).filter(Boolean);
      if (maj.length && this.deposer(mid, maj, { auteur, auteurCompte })) n++;
    }
    this.journal?.ecrire({ acteur: auteurCompte, action: 'correctifs.appliques', objet: `${cles.length} mise(s) à jour`, details: { postes: n } });
    return n;
  }

  // Toutes les minutes : chaque politique active, dans sa fenêtre, dépose ce
  // qui est approuvé, mûr et pas déjà tenté récemment.
  tour(date = new Date()) {
    const pols = this.db.prepare('SELECT * FROM politiques_maj WHERE actif = 1 ORDER BY anneau').all();
    if (!pols.length) return 0;
    const par = this.recenser();
    const connues = new Map(this.db.prepare('SELECT * FROM maj_connues').all().map(u => [u.cle, u]));
    const anneaux = [...new Set(pols.map(p => p.anneau))];
    const now = date.getTime() / 1000;
    const enLigne = new Set(this.db.prepare("SELECT id FROM machines WHERE source = 'agent' AND last_report > ?").all(now - this.parc.horsLigneApres).map(r => r.id));
    const occupe = new Set(this.db.prepare("SELECT machine_id FROM taches WHERE kind = 'correctifs' AND status IN ('attente', 'cours')").all().map(r => r.machine_id));
    const recents = this.db.prepare('SELECT 1 FROM maj_essais WHERE machine_id = ? AND cle = ? AND at > ?');
    const departs = new Map();
    let total = 0;
    for (const p of pols) {
      if (!dansFenetre(p, date)) continue;
      const cats = new Set(p.categories.split(','));
      let postes = 0;
      for (const mid of this.taches.ciblesDe(p)) {
        if (!enLigne.has(mid) || occupe.has(mid)) continue;
        const maj = [];
        for (const d of (par.get(mid) || new Map()).values()) {
          const u = connues.get(d.cle);
          if (!u || !cats.has(categorieDe(d)) || !this.approuvee(u, p)) continue;
          const k = `${d.cle}|${p.anneau}`;
          if (!departs.has(k)) departs.set(k, this.depart(u, p, anneaux));
          const dep = departs.get(k);
          if (dep == null || now - dep < p.delai_jours * 86400) continue;
          if (recents.get(mid, d.cle, now - REESSAI)) continue;
          maj.push(d);
        }
        if (maj.length && this.deposer(mid, maj, { politique: p.id, anneau: p.anneau, redemarrage: p.redemarrage, auteur: `politique:${p.nom}` })) {
          occupe.add(mid); postes++;
        }
      }
      this.db.prepare('UPDATE politiques_maj SET dernier_passage = ?, dernier_statut = ? WHERE id = ?')
        .run(now, postes ? `${postes} poste(s) servi(s)` : 'rien à installer', p.id);
      if (postes) this.journal?.ecrire({ action: 'correctifs.politique', objet: p.nom, details: { postes, anneau: p.anneau } });
      total += postes;
    }
    return total;
  }
}

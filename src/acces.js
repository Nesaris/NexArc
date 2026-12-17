// Isolation par client : un compte peut être limité à certains parcs. Il ne
// voit alors que leurs postes, leurs alertes, leurs tâches, leur activité, et
// n'agit que sur eux. Sans limite (aucune ligne), un compte voit tout le parc,
// comme avant. Un administrateur n'est jamais limité : c'est lui qui pose les
// limites, et les objets globaux (politiques, moniteurs, scripts) sont à lui.
//
// Toute route qui désigne un poste passe par api.machine(ref, ctx), qui répond
// « introuvable » pour un poste hors des parcs du compte : on ne lui confirme
// même pas qu'il existe.
import { transaction } from './base.js';

// Une ligne d'activité nomme-t-elle ce poste ? Le nom entier, pas un morceau :
// « PC1 » ne fait pas voir une ligne sur « PC10 ».
const echapper = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const nomme = (texte, hote) => new RegExp(`(^|[^\\p{L}\\p{N}_-])${echapper(hote)}($|[^\\p{L}\\p{N}_-])`, 'u').test(String(texte));

export class Acces {
  constructor(db) { this.db = db; this.cache = new Map(); }

  // Noms des parcs (en minuscules) d'un compte limité ; null : aucune limite.
  parcsDe(compte) {
    if (this.cache.has(compte)) return this.cache.get(compte);
    const l = this.db.prepare('SELECT p.nom FROM acces_parcs a JOIN parcs p ON p.id = a.parc_id WHERE a.compte = ?').all(String(compte));
    const v = l.length ? new Set(l.map(r => r.nom.toLowerCase())) : null;
    this.cache.set(compte, v);
    return v;
  }
  // Limite effective d'une session (null : voit tout).
  limite(s) {
    if (!s || !s.compteLigne || s.compteLigne.role === 'admin') return null;
    return this.parcsDe(s.compte);
  }
  voitSite(s, site) { const l = this.limite(s); return !l || l.has(String(site || '').toLowerCase()); }
  voitMachine(s, id) {
    const l = this.limite(s);
    if (!l) return true;
    const m = this.db.prepare('SELECT site FROM machines WHERE id = ?').get(id);
    return !!m && l.has(String(m.site).toLowerCase());
  }
  // Identifiants des postes visibles ; null : tous.
  visibles(s) {
    const l = this.limite(s);
    if (!l) return null;
    return new Set(this.db.prepare('SELECT id, site FROM machines').all().filter(m => l.has(String(m.site).toLowerCase())).map(m => m.id));
  }

  // Les limites de tous les comptes : { compte → [références de parcs] }.
  toutes() {
    const r = {};
    for (const l of this.db.prepare('SELECT a.compte, p.ref FROM acces_parcs a JOIN parcs p ON p.id = a.parc_id').all()) (r[l.compte] ||= []).push(l.ref);
    return r;
  }
  poser(compte, parcIds) {
    transaction(this.db, () => {
      this.db.prepare('DELETE FROM acces_parcs WHERE compte = ?').run(String(compte));
      const ins = this.db.prepare('INSERT INTO acces_parcs(compte, parc_id) VALUES(?,?)');
      for (const id of parcIds) ins.run(String(compte), id);
    });
    this.cache.clear();
  }
  oublier(compte) { this.db.prepare('DELETE FROM acces_parcs WHERE compte = ?').run(String(compte)); this.cache.clear(); }
  invalider() { this.cache.clear(); }

  // L'état du parc vu par cette session : postes, alertes, correctifs,
  // automatisations, parcs et activité de ses seuls parcs.
  filtrerEtat(e, s, recalculer) {
    const l = this.limite(s);
    if (!l) return e;
    const voit = site => l.has(String(site || '').toLowerCase());
    const machines = (e.machines || []).filter(m => voit(m.site));
    const refs = new Set(machines.map(m => m.id));
    const hotes = machines.map(m => m.host).filter(Boolean);
    return {
      ...e, machines,
      alertes: (e.alertes || []).filter(a => a.machine && refs.has(a.machine.id)),
      patches: recalculer ? recalculer(refs) : [],
      autos: (e.autos || []).filter(a => (a.cible === 'site' && voit(a.cible_val)) || (a.cible === 'host' && hotes.includes(a.cible_val))),
      parcs: (e.parcs || []).filter(p => voit(p.nom)),
      feed: (e.feed || []).filter(f => hotes.some(h => nomme(f.html, h))),
      limite: true,
    };
  }

  // Un événement du flux en direct : un compte limité ne reçoit que ce qui
  // touche ses postes (une ligne d'activité qui n'en nomme aucun lui est tue).
  voitEvenement(s, obj) {
    const l = this.limite(s);
    if (!l) return true;
    if (obj.t === 'alerte') {
      const m = obj.alerte?.machine?.id ? this.db.prepare('SELECT site FROM machines WHERE ref = ?').get(obj.alerte.machine.id) : null;
      return !!m && l.has(String(m.site).toLowerCase());
    }
    if (obj.t === 'flux') {
      const hotes = this.db.prepare('SELECT host, site FROM machines').all().filter(m => l.has(String(m.site).toLowerCase())).map(m => m.host);
      return hotes.some(h => nomme(obj.html || '', h));
    }
    return true;   // signaux sans contenu (« canal », « etat ») : l'interface relit l'état, filtré
  }
}

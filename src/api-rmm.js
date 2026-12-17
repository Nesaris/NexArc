// Routes de la parité RMM : politiques de correctifs, bibliothèque de scripts,
// supervision fine, gestionnaires à distance (fichiers, processus, services),
// rapports et isolation par client. Mêmes règles que api.js : chaque route
// déclare son rôle et le contrôle elle-même ; tout poste désigné passe par
// machine(ref, ctx), qui applique l'isolation.
import fs from 'node:fs';
import path from 'node:path';
import { ErreurHttp, lireCorps } from '../socle/src/index.js';
import { nouvelleRef, secondes } from './base.js';
import { CIBLES, GESTION, LANGAGES, NOM_SERVICE, chargeGestion } from './taches.js';
import { CATEGORIES, APPROBATIONS, MAX_POLITIQUES } from './correctifs.js';
import { TYPES_MONITEUR, SEVS, MAX_MONITEURS, parametres } from './supervision.js';
import { MAX_SCRIPTS, MAX_POSTES_LANCEMENT, definitions } from './scripts.js';
import { TYPES_RAPPORT, rapport, enCsv, enPdf } from './rapports.js';

export const TRANSFERT_MAX = 25 * 1024 * 1024;
const TRANSFERT_TTL = 3600;

const cible = { cible: { type: 'chaine', parmi: [...CIBLES], defaut: 'tous' }, cible_val: { type: 'chaine', max: 60, defaut: '' } };
const S = {
  politique: {
    nom: { type: 'chaine', requis: true, min: 1, max: 60 }, ...cible,
    anneau: { type: 'entier', min: 1, max: 5, defaut: 1 },
    categories: { type: 'liste', max: 3, requis: true, de: { type: 'chaine', parmi: CATEGORIES } },
    approbation: { type: 'chaine', parmi: APPROBATIONS, defaut: 'securite' }, delai_jours: { type: 'entier', min: 0, max: 60, defaut: 0 },
    jours: { type: 'entier', min: 1, max: 127, defaut: 127 }, heure: { type: 'entier', min: 0, max: 23, defaut: 2 }, duree_h: { type: 'entier', min: 1, max: 24, defaut: 4 },
    redemarrage: { type: 'chaine', parmi: ['jamais', 'si-requis'], defaut: 'jamais' },
  },
  actif: { actif: { type: 'booleen', requis: true } },
  decision: { cles: { type: 'liste', max: 200, requis: true, de: { type: 'chaine', max: 300 } }, statut: { type: 'chaine', requis: true, parmi: ['attente', 'approuvee', 'refusee'] } },
  appliquer: { cles: { type: 'liste', max: 60, requis: true, de: { type: 'chaine', max: 300 } } },
  script: {
    nom: { type: 'chaine', requis: true, min: 1, max: 80 }, description: { type: 'chaine', max: 300, defaut: '' },
    langage: { type: 'chaine', requis: true, parmi: LANGAGES }, contenu: { type: 'chaine', requis: true, min: 1, max: 64 * 1024 },
    parametres: { type: 'liste', max: 20, defaut: [], de: { type: 'json', profondeur: 2 } }, delai_s: { type: 'entier', min: 10, max: 3600, defaut: 300 },
  },
  lancer: {
    postes: { type: 'liste', max: MAX_POSTES_LANCEMENT, defaut: [], de: { type: 'chaine', max: 16 } }, ...cible,
    params: { type: 'json', profondeur: 1 },
  },
  moniteur: {
    nom: { type: 'chaine', requis: true, min: 1, max: 60 }, type: { type: 'chaine', requis: true, parmi: Object.keys(TYPES_MONITEUR) },
    ...cible, params: { type: 'json', profondeur: 1, requis: true }, sev: { type: 'chaine', parmi: SEVS, defaut: 'warn' },
  },
  gestion: {
    objet: { type: 'chaine', requis: true, parmi: Object.keys(GESTION) }, op: { type: 'chaine', requis: true, max: 20 },
    chemin: { type: 'chaine', max: 1024 }, pid: { type: 'entier', min: 1, max: 2 ** 31 - 1 }, nom: { type: 'chaine', max: 121, motif: NOM_SERVICE },
  },
  depot: { chemin: { type: 'chaine', requis: true, min: 1, max: 1024 } },
  rapport: { type: { type: 'chaine', requis: true, parmi: TYPES_RAPPORT }, format: { type: 'chaine', parmi: ['csv', 'pdf'], defaut: 'csv' } },
  acces: { compte: { type: 'chaine', requis: true, max: 40 }, parcs: { type: 'liste', max: 200, defaut: [], de: { type: 'chaine', max: 16 } } },
};

export function routesRmm(r, { cfg, db, parc, taches, journal, portail, acces, correctifs, supervision, scripts, session, machine, corps, refus, agentDe, limite }) {
  const admin = (ctx, renfort = false) => session(ctx, { role: 'admin', renfort });
  const ident = s => s.compteLigne.identifiant;
  const exigerCible = b => { if (b.cible !== 'tous' && !b.cible_val.trim()) throw new ErreurHttp(422, 'Précise la cible.'); b.cible_val = b.cible_val.trim(); };
  // Une commande libre, un script : la même garde (réglage, admin, renfort).
  const codeLibre = ctx => {
    if (!cfg.commandeLibre) refus('Scripts et commandes libres désactivés (NEXARC_ALLOW_EXEC=0).');
    return admin(ctx, true);
  };

  // ── Politiques de correctifs ──────────────────────────────────────────────
  r.get('/api/correctifs', ctx => {
    session(ctx);
    return { politiques: limite(ctx) ? [] : correctifs.politiques(), maj: correctifs.catalogue(acces.visibles(ctx.session)) };
  }, { role: 'lecture' });
  const politiqueDe = ref => correctifs.politique(ref) || (() => { throw new ErreurHttp(404, 'Politique introuvable.'); })();
  const lirePolitique = async ctx => {
    const b = await corps(ctx, S.politique);
    exigerCible(b);
    b.nom = b.nom.trim();
    if (!b.categories.length) throw new ErreurHttp(422, 'Choisis au moins une catégorie.');
    b.categories = CATEGORIES.filter(c => b.categories.includes(c));
    return b;
  };
  r.post('/api/correctifs/politiques', async ctx => {
    const s = admin(ctx);
    const b = await lirePolitique(ctx);
    if (db.prepare('SELECT COUNT(*) n FROM politiques_maj').get().n >= MAX_POLITIQUES) throw new ErreurHttp(409, `${MAX_POLITIQUES} politiques au plus.`);
    correctifs.enregistrer(b);
    journal.ecrire({ acteur: s.compte, action: 'politique.creee', objet: b.nom, ip: ctx.ip, details: { anneau: b.anneau, approbation: b.approbation } });
    return { politiques: correctifs.politiques() };
  }, { role: 'admin' });
  r.put('/api/correctifs/politiques/:ref', async ctx => {
    const s = admin(ctx);
    const p = politiqueDe(ctx.params.ref);
    const b = await lirePolitique(ctx);
    correctifs.enregistrer(b, p.ref);
    journal.ecrire({ acteur: s.compte, action: 'politique.modifiee', objet: b.nom, ip: ctx.ip });
    return { politiques: correctifs.politiques() };
  }, { role: 'admin' });
  r.post('/api/correctifs/politiques/:ref/actif', async ctx => {
    const s = admin(ctx);
    const p = politiqueDe(ctx.params.ref);
    const { actif } = await corps(ctx, S.actif);
    db.prepare('UPDATE politiques_maj SET actif = ? WHERE id = ?').run(actif ? 1 : 0, p.id);
    journal.ecrire({ acteur: s.compte, action: actif ? 'politique.activee' : 'politique.suspendue', objet: p.nom, ip: ctx.ip });
    return { politiques: correctifs.politiques() };
  }, { role: 'admin' });
  r.del('/api/correctifs/politiques/:ref', ctx => {
    const s = admin(ctx);
    const p = politiqueDe(ctx.params.ref);
    db.prepare('DELETE FROM politiques_maj WHERE id = ?').run(p.id);
    journal.ecrire({ acteur: s.compte, action: 'politique.supprimee', objet: p.nom, ip: ctx.ip });
    return { politiques: correctifs.politiques() };
  }, { role: 'admin' });
  r.post('/api/correctifs/decision', async ctx => {
    const s = admin(ctx);
    const b = await corps(ctx, S.decision);
    const n = correctifs.decider(b.cles, b.statut, ident(s));
    journal.ecrire({ acteur: s.compte, action: `correctifs.${b.statut}`, objet: `${n} mise(s) à jour`, ip: ctx.ip });
    return { maj: correctifs.catalogue(), n };
  }, { role: 'admin' });
  // Appliquer tout de suite (hors politique) : comme une mise à jour de paquet
  // demandée à la main, à la portée d'un membre ; une refusée ne part pas.
  r.post('/api/correctifs/appliquer', async ctx => {
    const s = session(ctx, { role: 'membre' });
    const b = await corps(ctx, S.appliquer);
    const refusees = new Set(db.prepare("SELECT cle FROM maj_connues WHERE statut = 'refusee'").all().map(x => x.cle));
    const cles = b.cles.filter(c => !refusees.has(c));
    if (!cles.length) throw new ErreurHttp(422, 'Rien à appliquer (mises à jour refusées ou inconnues).');
    const n = correctifs.appliquer(cles, { auteur: ident(s), auteurCompte: s.compte, visibles: acces.visibles(s) });
    return { ok: true, postes: n, maj: correctifs.catalogue(acces.visibles(s)) };
  }, { role: 'membre' });

  // ── Bibliothèque de scripts ───────────────────────────────────────────────
  const scriptDe = ref => scripts.script(ref) || (() => { throw new ErreurHttp(404, 'Script introuvable.'); })();
  const lireScript = async ctx => {
    const b = await corps(ctx, S.script);
    const defs = definitions(b.parametres);
    if (typeof defs === 'string') throw new ErreurHttp(422, defs);
    return { ...b, nom: b.nom.trim(), parametres: defs };
  };
  r.get('/api/scripts', ctx => {
    session(ctx, { role: 'membre' });
    return { scripts: scripts.liste(), exec: cfg.commandeLibre };
  }, { role: 'membre' });
  r.get('/api/scripts/:ref', ctx => { admin(ctx); return { script: scripts.public(scriptDe(ctx.params.ref), { contenu: true }) }; }, { role: 'admin' });
  r.post('/api/scripts', async ctx => {
    const s = admin(ctx, true);
    const b = await lireScript(ctx);
    if (db.prepare('SELECT COUNT(*) n FROM scripts').get().n >= MAX_SCRIPTS) throw new ErreurHttp(409, `${MAX_SCRIPTS} scripts au plus.`);
    const ref = scripts.enregistrer(b, null, ident(s));
    journal.ecrire({ acteur: s.compte, action: 'script.cree', objet: b.nom, ip: ctx.ip, details: { langage: b.langage } });
    return { scripts: scripts.liste(), id: ref };
  }, { role: 'admin' });
  r.put('/api/scripts/:ref', async ctx => {
    const s = admin(ctx, true);
    const x = scriptDe(ctx.params.ref);
    const b = await lireScript(ctx);
    scripts.enregistrer(b, x.ref);
    journal.ecrire({ acteur: s.compte, action: 'script.modifie', objet: b.nom, ip: ctx.ip, details: { langage: b.langage } });
    return { scripts: scripts.liste() };
  }, { role: 'admin' });
  r.del('/api/scripts/:ref', ctx => {
    const s = admin(ctx, true);
    const x = scriptDe(ctx.params.ref);
    db.prepare('DELETE FROM scripts WHERE id = ?').run(x.id);
    journal.ecrire({ acteur: s.compte, action: 'script.supprime', objet: x.nom, ip: ctx.ip });
    return { scripts: scripts.liste() };
  }, { role: 'admin' });
  r.post('/api/scripts/:ref/lancer', async ctx => {
    const s = codeLibre(ctx);
    const x = scriptDe(ctx.params.ref);
    const b = await corps(ctx, S.lancer);
    const recues = b.params && typeof b.params === 'object' && !Array.isArray(b.params) ? b.params : {};
    const valeurs = scripts.valeurs(x, recues);
    if (typeof valeurs === 'string') throw new ErreurHttp(422, valeurs);
    let ids;
    if (b.postes.length) ids = [...new Set(b.postes.map(ref => machine(ref, ctx)))];
    else { exigerCible(b); ids = taches.ciblesDe(b); }
    ids = ids.filter(id => parc.machine(id)?.source === 'agent');
    if (!ids.length) throw new ErreurHttp(422, 'Aucun poste avec agent dans cette cible.');
    const l = scripts.lancer(x, ids, valeurs, { auteur: ident(s), auteurCompte: s.compte });
    if (l.erreur) throw new ErreurHttp(422, l.erreur);
    return { ok: true, lancement: l.ref, postes: ids.length };
  }, { role: 'admin' });
  r.get('/api/lancements', ctx => { admin(ctx); return { lancements: scripts.lancements(30) }; }, { role: 'admin' });
  r.get('/api/lancements/:ref', ctx => {
    admin(ctx);
    return scripts.resultats(ctx.params.ref) || (() => { throw new ErreurHttp(404, 'Lancement introuvable.'); })();
  }, { role: 'admin' });

  // ── Supervision fine ──────────────────────────────────────────────────────
  const moniteurDe = ref => supervision.moniteur(ref) || (() => { throw new ErreurHttp(404, 'Moniteur introuvable.'); })();
  const lireMoniteur = async ctx => {
    const b = await corps(ctx, S.moniteur);
    exigerCible(b);
    const p = parametres(b.type, b.params);
    if (typeof p === 'string') throw new ErreurHttp(422, p);
    return { ...b, nom: b.nom.trim(), params: p };
  };
  r.get('/api/moniteurs', ctx => { session(ctx); return { moniteurs: limite(ctx) ? [] : supervision.moniteurs(), types: TYPES_MONITEUR }; }, { role: 'lecture' });
  r.get('/api/moniteurs/:ref', ctx => {
    session(ctx);
    const m = moniteurDe(ctx.params.ref);
    const vis = acces.visibles(ctx.session);
    return { etats: supervision.etats(m).filter(e => !vis || vis.has(parc.idDe(e.machine.id))) };
  }, { role: 'lecture' });
  r.post('/api/moniteurs', async ctx => {
    const s = admin(ctx);
    const b = await lireMoniteur(ctx);
    if (db.prepare('SELECT COUNT(*) n FROM moniteurs').get().n >= MAX_MONITEURS) throw new ErreurHttp(409, `${MAX_MONITEURS} moniteurs au plus.`);
    supervision.enregistrer(b);
    journal.ecrire({ acteur: s.compte, action: 'moniteur.cree', objet: b.nom, ip: ctx.ip, details: { type: b.type } });
    return { moniteurs: supervision.moniteurs() };
  }, { role: 'admin' });
  r.put('/api/moniteurs/:ref', async ctx => {
    const s = admin(ctx);
    const m = moniteurDe(ctx.params.ref);
    const b = await lireMoniteur(ctx);
    supervision.fermerAlertes(m);
    supervision.enregistrer(b, m.ref);
    journal.ecrire({ acteur: s.compte, action: 'moniteur.modifie', objet: b.nom, ip: ctx.ip });
    return { moniteurs: supervision.moniteurs() };
  }, { role: 'admin' });
  r.post('/api/moniteurs/:ref/actif', async ctx => {
    const s = admin(ctx);
    const m = moniteurDe(ctx.params.ref);
    const { actif } = await corps(ctx, S.actif);
    db.prepare('UPDATE moniteurs SET actif = ? WHERE id = ?').run(actif ? 1 : 0, m.id);
    if (!actif) supervision.fermerAlertes(m);
    journal.ecrire({ acteur: s.compte, action: actif ? 'moniteur.active' : 'moniteur.suspendu', objet: m.nom, ip: ctx.ip });
    return { moniteurs: supervision.moniteurs() };
  }, { role: 'admin' });
  r.del('/api/moniteurs/:ref', ctx => {
    const s = admin(ctx);
    const m = moniteurDe(ctx.params.ref);
    supervision.fermerAlertes(m);
    db.prepare('DELETE FROM moniteurs WHERE id = ?').run(m.id);
    journal.ecrire({ acteur: s.compte, action: 'moniteur.supprime', objet: m.nom, ip: ctx.ip });
    return { moniteurs: supervision.moniteurs() };
  }, { role: 'admin' });
  r.get('/api/machines/:ref/moniteurs', ctx => { session(ctx); return { moniteurs: supervision.duPoste(machine(ctx.params.ref, ctx)) }; }, { role: 'lecture' });

  // ── Gestionnaires à distance ──────────────────────────────────────────────
  // Lister processus et services : membre. Agir (arrêter, tuer), et tout ce
  // qui touche aux fichiers (lire un dossier, c'est déjà lire le disque) :
  // admin sous renfort. Les tâches de fichiers sont « sensibles » : leur
  // sortie ne revient qu'à un administrateur.
  const dossierTransferts = path.join(cfg.donnees, 'transferts');
  const fichierTransfert = ref => path.join(dossierTransferts, ref);
  const purgerTransferts = () => {
    for (const t of db.prepare('SELECT ref FROM transferts WHERE expire < ?').all(secondes())) fs.rmSync(fichierTransfert(t.ref), { force: true });
    db.prepare('DELETE FROM transferts WHERE expire < ?').run(secondes());
  };
  const posteAgent = (ctx) => {
    const id = machine(ctx.params.ref, ctx);
    const m = parc.machine(id);
    if (m.source !== 'agent') throw new ErreurHttp(409, 'Cette machine n\'a pas d\'agent.');
    if (!parc.enLigne(m.last_report)) throw new ErreurHttp(409, 'Poste hors ligne : son agent ne peut pas répondre.');
    if (taches.enAttente(id) >= 20) throw new ErreurHttp(429, 'Trop de tâches en attente sur cette machine.');
    return m;
  };
  r.post('/api/machines/:ref/gestion', async ctx => {
    session(ctx, { role: 'membre' });
    const m = posteAgent(ctx);
    const b = await corps(ctx, S.gestion);
    const lecture = b.op === 'lister' && b.objet !== 'fichiers';
    const s = lecture ? ctx.session : admin(ctx, true);
    const charge = { objet: b.objet, op: b.op };
    for (const k of GESTION[b.objet]?.[b.op] || []) if (k !== 'transfert') charge[k] = b[k];
    if (b.op === 'telecharger') {
      purgerTransferts();
      charge.transfert = nouvelleRef();
      db.prepare("INSERT INTO transferts(ref, machine_id, sens, nom, compte, expire) VALUES(?,?,'depuis-poste',?,?,?)")
        .run(charge.transfert, m.id, path.basename(String(b.chemin || '').replace(/\\/g, '/')).slice(0, 200) || 'fichier', s.compte, secondes() + TRANSFERT_TTL);
    }
    const payload = JSON.stringify(charge);
    const defaut = chargeGestion(payload);
    if (defaut) throw new ErreurHttp(422, defaut);
    const t = taches.creer(m.id, { kind: 'gestion', payload, auteur: ident(s), auteurCompte: s.compte, sensible: b.objet === 'fichiers' });
    if (charge.transfert) db.prepare('UPDATE transferts SET tache_ref = ? WHERE ref = ?').run(t.ref, charge.transfert);
    if (!lecture) journal.ecrire({ acteur: s.compte, action: `gestion.${b.objet}.${b.op}`, objet: m.host, ip: ctx.ip, details: { cible: String(b.chemin || b.nom || b.pid || '').slice(0, 120) } });
    return { tache: t.ref, transfert: charge.transfert || null };
  }, { role: 'membre' });
  r.get('/api/machines/:ref/gestion/:tache', ctx => {
    const s = session(ctx, { role: 'membre' });
    const id = machine(ctx.params.ref, ctx);
    const t = db.prepare("SELECT * FROM taches WHERE ref = ? AND machine_id = ? AND kind = 'gestion'").get(ctx.params.tache, id);
    if (!t) throw new ErreurHttp(404, 'Tâche introuvable.');
    if (t.sensible && s.compteLigne.role !== 'admin') throw new ErreurHttp(404, 'Tâche introuvable.');
    let donnees = null;
    if (t.status === 'fait') { try { donnees = JSON.parse(t.output || 'null'); } catch { donnees = null; } }
    return { status: t.status, rc: t.rc, donnees, erreur: t.status === 'echec' ? String(t.output || '').slice(-600) : '' };
  }, { role: 'membre' });
  // Déposer un fichier sur le poste : le corps brut, gardé le temps que
  // l'agent le prenne (une heure au plus), puis effacé.
  r.post('/api/machines/:ref/fichiers', async ctx => {
    const s = admin(ctx, true);
    const m = posteAgent(ctx);
    const { chemin } = ctx.q;
    const donnees = await lireCorps(ctx.req, { limite: TRANSFERT_MAX, json: false });
    purgerTransferts();
    fs.mkdirSync(dossierTransferts, { recursive: true, mode: 0o700 });
    const ref = nouvelleRef();
    fs.writeFileSync(fichierTransfert(ref), donnees, { mode: 0o600 });
    const payload = JSON.stringify({ objet: 'fichiers', op: 'deposer', chemin, transfert: ref });
    const defaut = chargeGestion(payload);
    if (defaut) { fs.rmSync(fichierTransfert(ref), { force: true }); throw new ErreurHttp(422, defaut); }
    db.prepare("INSERT INTO transferts(ref, machine_id, sens, nom, taille, compte, expire) VALUES(?,?,'vers-poste',?,?,?,?)")
      .run(ref, m.id, path.basename(chemin.replace(/\\/g, '/')).slice(0, 200), donnees.length, s.compte, secondes() + TRANSFERT_TTL);
    const t = taches.creer(m.id, { kind: 'gestion', payload, auteur: ident(s), auteurCompte: s.compte, sensible: true });
    db.prepare('UPDATE transferts SET tache_ref = ? WHERE ref = ?').run(t.ref, ref);
    journal.ecrire({ acteur: s.compte, action: 'gestion.fichiers.deposer', objet: m.host, ip: ctx.ip, details: { cible: chemin.slice(0, 120), taille: donnees.length } });
    return { tache: t.ref };
  }, { role: 'admin', requete: S.depot });
  // Le fichier remonté par l'agent, au seul compte qui l'a demandé, une fois.
  r.get('/api/transferts/:ref', ctx => {
    const s = admin(ctx);
    const t = db.prepare("SELECT * FROM transferts WHERE ref = ? AND sens = 'depuis-poste' AND compte = ? AND expire > ?").get(ctx.params.ref, s.compte, secondes());
    if (!t || !fs.existsSync(fichierTransfert(t.ref))) throw new ErreurHttp(404, 'Fichier introuvable ou expiré.');
    const donnees = fs.readFileSync(fichierTransfert(t.ref));
    fs.rmSync(fichierTransfert(t.ref), { force: true });
    db.prepare('DELETE FROM transferts WHERE ref = ?').run(t.ref);
    const nom = t.nom.replace(/[^\w.() -]/g, '_') || 'fichier';
    ctx.res.writeHead(200, {
      'Content-Type': 'application/octet-stream', 'Content-Length': donnees.length, 'Cache-Control': 'no-store',
      'Content-Disposition': `attachment; filename="${nom}"; filename*=UTF-8''${encodeURIComponent(t.nom)}`,
    });
    ctx.res.end(donnees);
    return undefined;
  }, { role: 'admin' });
  // Côté agent : prendre un fichier à déposer, rendre un fichier demandé. Le
  // transfert doit appartenir au poste du jeton.
  const transfertAgent = (ctx, sens) => {
    const m = agentDe(ctx);
    const t = db.prepare('SELECT * FROM transferts WHERE ref = ? AND machine_id = ? AND sens = ? AND expire > ?').get(ctx.params.ref, m.id, sens, secondes());
    if (!t) throw new ErreurHttp(404, 'Transfert introuvable.');
    return t;
  };
  r.get('/api/agent/transferts/:ref', ctx => {
    const t = transfertAgent(ctx, 'vers-poste');
    if (!fs.existsSync(fichierTransfert(t.ref))) throw new ErreurHttp(404, 'Transfert introuvable.');
    const donnees = fs.readFileSync(fichierTransfert(t.ref));
    fs.rmSync(fichierTransfert(t.ref), { force: true });
    db.prepare('DELETE FROM transferts WHERE ref = ?').run(t.ref);
    ctx.res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': donnees.length, 'Cache-Control': 'no-store' });
    ctx.res.end(donnees);
    return undefined;
  }, { public: true });
  r.post('/api/agent/transferts/:ref', async ctx => {
    const t = transfertAgent(ctx, 'depuis-poste');
    const donnees = await lireCorps(ctx.req, { limite: TRANSFERT_MAX, json: false });
    fs.mkdirSync(dossierTransferts, { recursive: true, mode: 0o700 });
    fs.writeFileSync(fichierTransfert(t.ref), donnees, { mode: 0o600 });
    db.prepare('UPDATE transferts SET taille = ? WHERE ref = ?').run(donnees.length, t.ref);
    return { ok: true };
  }, { public: true });

  // ── Rapports ──────────────────────────────────────────────────────────────
  r.get('/api/rapports', ctx => {
    session(ctx);
    const { type, format } = ctx.q;
    const rp = rapport(type, { parc, db, correctifs, visibles: acces.visibles(ctx.session) });
    const nom = `nexarc-${type}-${new Date().toISOString().slice(0, 10)}.${format}`;
    const donnees = format === 'pdf' ? enPdf(rp) : Buffer.from(enCsv(rp), 'utf8');
    ctx.res.writeHead(200, {
      'Content-Type': format === 'pdf' ? 'application/pdf' : 'text/csv; charset=utf-8', 'Content-Length': donnees.length,
      'Content-Disposition': `attachment; filename="${nom}"`, 'Cache-Control': 'no-store',
    });
    ctx.res.end(donnees);
    return undefined;
  }, { role: 'lecture', requete: S.rapport });

  // ── Isolation par client ──────────────────────────────────────────────────
  r.get('/api/acces', ctx => {
    admin(ctx);
    const comptes = portail.comptes.lister().map(c => ({ id: c.id, identifiant: c.identifiant, affichage: c.affichage, role: c.role, actif: c.actif }));
    return { comptes, limites: acces.toutes(), parcs: parc.parcs().map(p => ({ id: p.id, nom: p.nom, postes: p.postes })) };
  }, { role: 'admin' });
  r.post('/api/acces', async ctx => {
    const s = admin(ctx, true);
    const b = await corps(ctx, S.acces);
    const c = portail.comptes.lister().find(x => x.id === b.compte);
    if (!c) throw new ErreurHttp(404, 'Compte introuvable.');
    const ids = b.parcs.map(ref => parc.parcParRef(ref)?.id ?? (() => { throw new ErreurHttp(404, 'Parc introuvable.'); })());
    acces.poser(c.id, [...new Set(ids)]);
    journal.ecrire({ acteur: s.compte, action: ids.length ? 'acces.limite' : 'acces.libre', objet: c.identifiant, ip: ctx.ip, details: { parcs: ids.length } });
    return { limites: acces.toutes() };
  }, { role: 'admin' });

  return { purgerTransferts };
}

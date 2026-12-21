// Routes de NEXARC. Chaque route dit qui peut l'appeler : session du socle
// (avec son rôle), jeton de service du Hub, ou jeton d'agent — et rien d'autre.
// Toute machine désignée par une requête est résolue par sa référence publique
// et son autorisation vérifiée. Les actions sensibles (secrets d'appareil,
// commande libre, suppression) exigent le rôle admin et un renfort récent.
import crypto from 'node:crypto';
import { orienter } from './assistant.js';
import fs from 'node:fs';
import path from 'node:path';
import { ErreurHttp, Routeur, Debit, lireCorps, valider, repondreJson, egal, Frappes, FRAPPE_MAX } from '../socle/src/index.js';
import { lienFrappe } from './vncbridge.js';
import { DEMANDES, CIBLES, SYSTEME, chargeRefusee } from './taches.js';
import { codeAgent, commandeMiseAJour } from './systeme.js';
import { TYPES, typesPublics, normaliser, cibleInterdite } from './consoles.js';
import { nodeValide, urlBureau } from './mesh.js';
import { sousReseau, diffusionDirigee, emettre, reveilParMapmylan } from './wol.js';
import { observer, empreinte } from './tls.js';
import * as redfish from './redfish.js';
import * as enroll from './enroll.js';
import { MAX_AUTOMATISATIONS, REF } from './base.js';
import { routesRmm } from './api-rmm.js';

const NOM_HOTE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,62}[A-Za-z0-9])?$/;
// Nom remonté par un agent : son nom d'hôte, ou le nom donné à l'inscription
// (« MacBook Pro ») que les agents jusqu'à 2.0.4 envoient à sa place. Mêmes
// caractères que ce nom (enroll.controler) : lettres, chiffres, espace, . _ ( ) -.
// Nom d'un parc : il entre dans les scripts d'inscription (exécutés en root),
// donc les seuls caractères que ceux-ci admettent (enroll.controler), 40 au plus.
const NOM_PARC = /^[\p{L}\p{N}](?:[\p{L}\p{N} ._()-]{0,38}[\p{L}\p{N}.)])?$/u;
const NOM_POSTE = /^[\p{L}\p{N}](?:[\p{L}\p{N} ._()-]{0,78}[\p{L}\p{N}.)])?$/u;

// Un refus d'accès décidé ici plutôt que par le socle : l'aiguillage le
// journalise comme le socle journalise les siens.
class Refus extends ErreurHttp {}

const REDFISH_HTTPS = 'Redfish exige une adresse https:// : les identifiants de la carte ne circulent jamais en clair.';
const refus = message => { throw new Refus(403, message); };

const S = {
  // Remontée d'un agent : bornée par schéma (champ inconnu refusé, tailles bornées).
  ingest: {
    hostname: { type: 'chaine', requis: true, max: 80, motif: NOM_POSTE },
    ip: { type: 'chaine', max: 45 }, os: { type: 'chaine', max: 60 }, oskind: { type: 'chaine', parmi: ['win', 'lin', 'mac', 'srv'], defaut: 'win' },
    role: { type: 'chaine', max: 40 }, site: { type: 'chaine', max: 40, defaut: 'Agents' },
    cpu: { type: 'entier', min: 0, max: 100, defaut: 0 }, ram: { type: 'entier', min: 0, max: 100, defaut: 0 }, disk: { type: 'entier', min: 0, max: 100, defaut: 0 },
    av: { type: 'chaine', max: 60, defaut: '' }, fw: { type: 'chaine', max: 60, defaut: '' }, enc: { type: 'chaine', max: 60, defaut: '' },
    patch: { type: 'entier', min: 0, max: 999, defaut: 0 }, temp: { type: 'entier', min: 0, max: 150 },
    temps: { type: 'liste', max: 24, de: { type: 'json', profondeur: 2 } }, mesh_node: { type: 'chaine', max: 200, defaut: '' },
    moniteurs: { type: 'liste', max: 100, de: { type: 'json', profondeur: 2 } },
    inventory: { type: 'json', profondeur: 6 }, software: { type: 'liste', max: 3000, de: { type: 'json', profondeur: 4 } }, updates: { type: 'liste', max: 800, de: { type: 'json', profondeur: 4 } },
  },
  tache: { kind: { type: 'chaine', requis: true, parmi: DEMANDES }, payload: { type: 'chaine', max: 4000, defaut: '' } },
  resultat: { output: { type: 'chaine', max: 200000, defaut: '' }, rc: { type: 'entier', min: -2147483648, max: 2147483647, defaut: 0 } },
  consoles: { consoles: { type: 'liste', max: 8, requis: true, de: { type: 'json', profondeur: 4 } } },
  meshNode: { mesh_node: { type: 'chaine', max: 200, defaut: '' } },
  redfish: { url: { type: 'chaine', max: 500, defaut: '' }, user: { type: 'chaine', max: 64, defaut: '' }, password: { type: 'chaine', max: 200, defaut: '' } },
  power: { action: { type: 'chaine', requis: true, parmi: Object.keys(redfish.ACTIONS) } },
  systeme: { action: { type: 'chaine', requis: true, parmi: SYSTEME } },
  priseEnMain: { type: { type: 'chaine', requis: true, parmi: ['ecran', 'terminal'] } },
  hote: {
    host: { type: 'chaine', requis: true, max: 60, motif: NOM_HOTE }, ip: { type: 'chaine', max: 45, defaut: '' },
    site: { type: 'chaine', max: 40, defaut: 'Matériel', motif: NOM_PARC }, ctype: { type: 'chaine', requis: true, parmi: Object.keys(TYPES) },
    target: { type: 'chaine', requis: true, max: 500 }, label: { type: 'chaine', max: 40, defaut: '' }, embed: { type: 'booleen', defaut: true },
  },
  auto: {
    nom: { type: 'chaine', requis: true, max: 60 }, kind: { type: 'chaine', requis: true, parmi: DEMANDES }, payload: { type: 'chaine', max: 2000, defaut: '' },
    cible: { type: 'chaine', parmi: [...CIBLES], defaut: 'tous' }, cible_val: { type: 'chaine', max: 60, defaut: '' },
    toutes_h: { type: 'entier', min: 1, max: 720, defaut: 24 }, heure: { type: 'entier', min: 0, max: 23, defaut: 2 },
  },
  pin: { idx: { type: 'entier', min: 0, max: 7 }, redfish: { type: 'booleen', defaut: false }, fp: { type: 'chaine', requis: true, max: 100 } },
  acces: { idx: { type: 'entier', min: 0, max: 7, defaut: 0 } },
  frappe: { idx: { type: 'entier', min: 0, max: 7, defaut: 0 }, texte: { type: 'chaine', requis: true, min: 1, max: FRAPPE_MAX }, clavier: { type: 'chaine', requis: true, parmi: ['fr', 'us', 'traduit'] } },
  requeteFrappe: { idx: { type: 'entier', min: 0, max: 7, defaut: 0 } },
  // Site et nom sont contrôlés à part (enroll.controler) : ils entrent dans un script root.
  inscription: { site: { type: 'chaine', max: 60, defaut: 'Agents' }, name: { type: 'chaine', max: 60, defaut: '' }, relay: { type: 'booleen', defaut: false } },
  echange: { code: { type: 'chaine', requis: true, max: 40 } },
  parc: { nom: { type: 'chaine', requis: true, max: 40, motif: NOM_PARC } },
  deplacement: { parc: { type: 'chaine', requis: true, max: 16 } },
  // Paramètres de requête : un paramètre qu'une route ne déclare pas est refusé.
  requeteTendances: { jours: { type: 'entier', min: 1, max: 90, defaut: 21 } },
  requetePin: { idx: { type: 'entier', min: 0, max: 7, defaut: 0 }, redfish: { type: 'chaine', parmi: ['1'] } },
  activation: { enabled: { type: 'chaine', requis: true, parmi: ['true', 'false'] } },
  telechargement: { code: { type: 'chaine', max: 40, defaut: '' } },
  script: {
    os: { type: 'chaine', max: 20, defaut: 'linux' }, code: { type: 'chaine', max: 40, defaut: '' },
    site: { type: 'chaine', max: 60, defaut: 'Agents' }, name: { type: 'chaine', max: 60, defaut: '' }, relais: { type: 'chaine', parmi: ['1'] },
  },
};

// Une carte en échec : l'opérateur lit une cause courte et une référence ; le
// détail (adresse, message réseau, réponse brute de la carte) ne va qu'au
// journal du serveur, sous la même référence. Ce n'est pas une erreur interne
// de NEXARC : 502, rendu par l'aiguillage, hors du compte que suit la vigie.
class CarteEnEchec extends Error {}
function causeCarte(e) {
  const m = String(e?.message || '');
  if (/délai|ETIMEDOUT/i.test(m)) return 'délai dépassé';
  if (/interdite/.test(m)) return 'adresse interdite';
  if (/épingl|certificat|certificate|SSL|TLS/i.test(m)) return 'certificat refusé';
  if (/répond|système|ResetType|action/i.test(m)) return 'refusée par la carte';
  return 'injoignable';
}

// Chaque route non publique déclare dans ses options le rôle minimal qu'elle
// exige (lecture, membre, admin). La déclaration ne remplace pas le contrôle,
// fait dans le gestionnaire : l'essai « autorisation » balaie toutes les routes
// et vérifie que l'un et l'autre concordent.
export function creerApi({ socle, cfg, db, parc, agents, alertes, taches, synapse, flux, racine, consoles, log = console, canaux = null, acces, correctifs, supervision, scripts }) {
  const r = new Routeur();
  const { portail, journal, limiteur } = socle;
  const debitReveil = new Debit({ max: 30 }), debitPower = new Debit({ max: 20 }), debitIngest = new Debit({ max: cfg.ingestMinute });

  // Codes d'inscription, jetons d'agents et jeton du Hub : chaque échec compte
  // pour l'adresse, qui se bloque par paliers (limiteur persistant du socle).
  // Le compteur est à part de celui des connexions humaines : un poste révoqué
  // qui insiste ne bloque pas les opérateurs derrière la même adresse.
  const cleMachine = ctx => [`ip:machine:${ctx.ip}`];
  const controlerEchecs = ctx => limiteur.controler(cleMachine(ctx));
  const refuserPreuve = (ctx, message) => {
    limiteur.echec(cleMachine(ctx));
    journal.rare(`machine:${ctx.ip}`, { action: 'connexion.jeton', objet: ctx.url.pathname, ip: ctx.ip, resultat: 'refus' });
    throw new ErreurHttp(401, message);
  };

  // Un jeton présenté est vérifié, et un faux compte comme un échec : il ne
  // retombe jamais sur la session.
  const estHub = ctx => {
    const h = String(ctx.req.headers.authorization || '');
    if (!h.startsWith('Bearer ')) return false;
    controlerEchecs(ctx);
    if (cfg.jetonHub && egal(h.slice(7), cfg.jetonHub)) return true;
    return refuserPreuve(ctx, 'Jeton de service invalide.');
  };
  // Lecture du parc par un service voisin (VIGIE) : jeton dérivé par le Hub,
  // cer_<nom>_<hmac(jeton du Hub)>, vérifié par le même calcul sans rien
  // stocker. Il n'ouvre que l'état et le résumé, jamais une action.
  const estLecteur = ctx => {
    const h = String(ctx.req.headers.authorization || '');
    const m = /^Bearer (cer_([a-z0-9][a-z0-9-]{1,30})_([0-9a-f]{64}))$/.exec(h);
    if (!m) return estHub(ctx);
    controlerEchecs(ctx);
    if (cfg.jetonHub) {
      const attendu = crypto.createHmac('sha256', cfg.jetonHub).update('cerveau:' + m[2]).digest();
      const recu = Buffer.from(m[3], 'hex');
      if (recu.length === attendu.length && crypto.timingSafeEqual(recu, attendu)) return true;
    }
    return refuserPreuve(ctx, 'Jeton de service invalide.');
  };
  const session = (ctx, opts = {}) => portail.exiger(ctx, { role: 'lecture', ...opts });
  const carteEnEchec = (quoi, m) => e => {
    const ref = crypto.randomBytes(4).toString('hex');
    log.warn?.(`[carte] ${quoi} ${m.host} (réf. ${ref}) : ${String(e?.message || e).slice(0, 300)}`);
    throw new CarteEnEchec(`${quoi} : ${causeCarte(e)} (réf. ${ref}).`);
  };
  // Un poste hors des parcs d'un compte limité est « introuvable », comme un
  // poste qui n'existe pas (isolation par client, voir acces.js).
  const machine = (ref, ctx = null) => {
    const id = parc.idDe(ref);
    if (id == null || (ctx?.session && !acces.voitMachine(ctx.session, id))) throw new ErreurHttp(404, 'Machine introuvable.');
    return id;
  };
  const limite = ctx => acces.limite(ctx?.session);
  const exigerSite = (ctx, site) => { if (!acces.voitSite(ctx.session, site)) throw new ErreurHttp(404, 'Parc introuvable.'); };
  const meshActif = () => !!cfg.meshUrl;
  // L'état que l'interface redessine après chaque geste.
  // Le code de l'agent distribué (et son empreinte), lu une fois : il change
  // avec l'image, pas pendant qu'elle tourne.
  let agentDistribue = null;
  const codeDistribue = () => (agentDistribue ??= codeAgent(racine));
  // Chaque machine dit si son agent tient son canal, et ce qu'il sait faire.
  const etatParc = (ctx = null) => {
    const e = acces.filtrerEtat(parc.etat(), ctx?.session, refs => parc.correctifs(db.prepare('SELECT * FROM machines').all().filter(m => refs.has(m.ref))));
    const version = codeDistribue().version;
    if (canaux) for (const m of e.machines || []) if (m.source === 'agent') m.canal = { ...canaux.etatParRef(m.id), version_serveur: version };
    return { ...e, intervalle: cfg.intervalle, mesh_enabled: meshActif(), prise_en_main: !!cfg.priseEnMain };
  };

  // Corps validé (limite adaptée à l'inventaire d'un agent).
  const corps = async (ctx, schema, gros = false) => valider(await lireCorps(ctx.req, { limite: gros ? 512 * 1024 : 64 * 1024 }), schema);

  r.get('/api/health', ctx => repondreJson(ctx.res, 200, { ok: true }), { public: true });

  r.get('/api/state', ctx => { if (!estLecteur(ctx)) session(ctx); return etatParc(ctx); }, { hub: true, role: 'lecture' });
  const debitAssistant = new Debit({ max: 12 });
  r.post('/api/assistant', async ctx => {
    session(ctx, { role: 'membre' });
    if (!debitAssistant.prendre(ctx.ip)) throw new ErreurHttp(429, 'Trop de demandes.');
    const b = await lireCorps(ctx.req, { limite: 4096 });
    const q = typeof b?.question === 'string' ? b.question.trim() : '';
    if (!q || q.length > 500) throw new ErreurHttp(400, 'Question invalide.');
    return orienter(q, cfg);
  }, { role: 'membre' });
  r.get('/api/summary', ctx => { if (!estLecteur(ctx)) session(ctx); return parc.resume(acces.visibles(ctx.session)); }, { hub: true, role: 'lecture' });
  r.get('/api/tendances', ctx => { if (!estLecteur(ctx)) session(ctx); return parc.tendances(ctx.q.jours, acces.visibles(ctx.session)); }, { hub: true, role: 'lecture', requete: S.requeteTendances });
  r.post('/api/collect', ctx => { session(ctx, { role: 'membre' }); for (const l of agents.collecter()) flux.pousser({ t: 'flux', ...l }); return etatParc(ctx); }, { role: 'membre' });

  // Parcs : des groupes de postes, chacun par son nom. Créer un parc ou y
  // ranger un poste est à la portée d'un membre ; renommer ou supprimer un
  // parc touche tous ses postes : administrateur. Un parc non vide ne se
  // supprime pas.
  const parcDe = ref => parc.parcParRef(ref) || (() => { throw new ErreurHttp(404, 'Parc introuvable.'); })();
  const nomLibre = (nom, sauf = null) => { const p = parc.parcParNom(nom); if (p && p.id !== sauf) throw new ErreurHttp(409, 'Un parc porte déjà ce nom.'); };
  r.get('/api/parcs', ctx => { session(ctx); return { parcs: parc.parcs().filter(p => acces.voitSite(ctx.session, p.nom)) }; }, { role: 'lecture' });
  r.post('/api/parcs', async ctx => {
    const s = session(ctx, { role: 'membre' });
    if (limite(ctx)) refus('Un compte limité à certains parcs n\'en crée pas d\'autres.');
    const b = await corps(ctx, S.parc);
    nomLibre(b.nom);
    const p = parc.assurerParc(b.nom);
    journal.ecrire({ acteur: s.compte, action: 'parc.cree', objet: p.nom, ip: ctx.ip });
    return { ...etatParc(ctx), parc: p.ref };
  }, { role: 'membre' });
  r.patch('/api/parcs/:ref', async ctx => {
    const s = session(ctx, { role: 'admin' });
    const p = parcDe(ctx.params.ref);
    const b = await corps(ctx, S.parc);
    nomLibre(b.nom, p.id);
    const avant = parc.renommerParc(p.id, b.nom);
    journal.ecrire({ acteur: s.compte, action: 'parc.renomme', objet: b.nom, ip: ctx.ip, details: { avant } });
    return etatParc(ctx);
  }, { role: 'admin' });
  r.del('/api/parcs/:ref', ctx => {
    const s = session(ctx, { role: 'admin' });
    const p = parcDe(ctx.params.ref);
    if (parc.postesDuParc(p.nom)) throw new ErreurHttp(409, 'Ce parc contient encore des postes : range-les ailleurs d\'abord.');
    db.prepare('DELETE FROM parcs WHERE id = ?').run(p.id);
    journal.ecrire({ acteur: s.compte, action: 'parc.supprime', objet: p.nom, ip: ctx.ip });
    return etatParc(ctx);
  }, { role: 'admin' });
  r.put('/api/machines/:ref/parc', async ctx => {
    const s = session(ctx, { role: 'membre' });
    const id = machine(ctx.params.ref, ctx);
    const b = await corps(ctx, S.deplacement);
    const p = parcDe(b.parc);
    exigerSite(ctx, p.nom);
    db.prepare('UPDATE machines SET site = ? WHERE id = ?').run(p.nom, id);
    journal.ecrire({ acteur: s.compte, action: 'machine.rangee', objet: parc.machine(id).host, ip: ctx.ip, details: { parc: p.nom } });
    return etatParc(ctx);
  }, { role: 'membre' });

  // Flux d'activité en direct (SSE), à la place du sondage de la 1.x.
  r.get('/api/activite', ctx => {
    const s = session(ctx);
    if (!flux.place(s.id)) throw new ErreurHttp(429, 'Trop de flux d\'activité ouverts : ferme un onglet.');
    ctx.res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' });
    flux.brancher(ctx.res, s.id, s);
    return undefined; // la réponse reste ouverte
  }, { role: 'lecture' });

  // Acquitter : « vu, pris en charge ». L'alerte reste ouverte tant que sa
  // cause dure ; elle se résout d'elle-même quand la mesure redevient bonne.
  r.post('/api/alerts/:ref/ack', ctx => {
    const s = session(ctx, { role: 'membre' });
    const a = db.prepare('SELECT machine_id FROM alertes WHERE ref = ?').get(ctx.params.ref);
    if (a && a.machine_id != null && !acces.voitMachine(s, a.machine_id)) throw new ErreurHttp(404, 'Alerte introuvable.');
    if (!alertes.acquitter(ctx.params.ref, { identifiant: s.compteLigne.identifiant, compte: s.compte })) throw new ErreurHttp(404, 'Alerte introuvable.');
    return etatParc(ctx);
  }, { role: 'membre' });

  r.get('/api/machines/:ref/software', ctx => {
    session(ctx); const m = parc.machine(machine(ctx.params.ref, ctx));
    let sw = []; try { sw = m.software ? JSON.parse(m.software) : []; } catch { sw = []; }
    return { software: sw };
  }, { role: 'lecture' });
  r.get('/api/machines/:ref/materiel', ctx => {
    session(ctx); const id = machine(ctx.params.ref, ctx);
    return { historique: db.prepare('SELECT type, texte, at FROM materiel_hist WHERE machine_id = ? ORDER BY id DESC LIMIT 100').all(id) };
  }, { role: 'lecture' });
  r.get('/api/machines/:ref/jobs', ctx => {
    const s = session(ctx); const id = machine(ctx.params.ref, ctx);
    const admin = s.compteLigne.role === 'admin';
    return { jobs: taches.liste(id, 25).map(t => parc.tachePublique(t, { admin })) };
  }, { role: 'lecture' });
  r.post('/api/machines/:ref/jobs', async ctx => {
    const hub = estHub(ctx);
    const s = hub ? null : session(ctx, { role: 'membre' });
    const id = machine(ctx.params.ref, ctx);
    const m = parc.machine(id);
    if (m.source !== 'agent') throw new ErreurHttp(409, 'Cette machine n\'a pas d\'agent (accès matériel seul).');
    const b = await corps(ctx, S.tache);
    // Commande libre : rôle admin + renfort récent, et seulement si activée.
    if (b.kind === 'cmd') {
      if (hub) refus('Une commande libre passe par un opérateur, jamais par le Hub.');
      if (!cfg.commandeLibre) refus('Commande libre désactivée (NEXARC_ALLOW_EXEC=0).');
      portail.exiger(ctx, { role: 'admin', renfort: true });
    }
    const defaut = chargeRefusee(b.kind, b.payload.trim());
    if (defaut) throw new ErreurHttp(422, defaut);
    if (taches.enAttente(id) >= 20) throw new ErreurHttp(429, 'Trop de tâches en attente sur cette machine.');
    const t = taches.creer(id, { kind: b.kind, payload: b.payload.trim(), auteur: hub ? 'hub' : s.compteLigne.identifiant, auteurCompte: hub ? null : s.compte, sensible: b.kind === 'cmd' });
    return { ok: true, id: t.ref };
  }, { hub: true, role: 'membre' });

  r.get('/api/console-types', ctx => { session(ctx); return { types: typesPublics(meshActif()) }; }, { role: 'lecture' });

  // Ouvrir un accès : une passe pour l'origine des consoles, ou un jeton de
  // connexion Mesh. Chacun est un droit tiré pour l'occasion : POST.
  r.post('/api/machines/:ref/remote', async ctx => {
    session(ctx, { role: 'membre' });
    const { idx } = await corps(ctx, S.acces);
    const m = parc.machine(machine(ctx.params.ref, ctx));
    const entrees = parc.consolesEffectives(m);
    if (!entrees.length) throw new ErreurHttp(409, 'Aucun accès distant configuré pour cette machine.');
    if (idx >= entrees.length) throw new ErreurHttp(404, 'Accès introuvable.');
    const entree = entrees[idx];
    if (entree.type === 'vnc') return { type: 'vnc', embed: true, idx, label: entree.label }; // le client ouvre /vnc/...
    if (entree.type === 'mesh') {
      if (!meshActif()) throw new ErreurHttp(503, 'MeshCentral non configuré.');
      const url = urlBureau(entree.target, { meshUrl: cfg.meshUrl, user: cfg.meshUser, cle: cfg.meshCle, viewmode: cfg.meshViewmode, hide: cfg.meshHide });
      // Avec la clé de connexion, l'adresse porte un jeton de bureau distant.
      journal.ecrire({ acteur: ctx.session.compte, action: 'console.ouverte', objet: m.host, ip: ctx.ip, details: { type: 'mesh', idx } });
      return { url, embed: cfg.meshEmbed, label: entree.label, type: 'mesh' };
    }
    if (entree.embed && consoles) {
      // Pas de passe pour une carte que le mandataire refuserait de joindre.
      if (/^https/i.test(entree.target) && !entree.pin) throw new ErreurHttp(409, 'Certificat de la carte non épinglé : confirme son empreinte.');
      return { url: consoles.ouvrir(ctx, m, idx, entree.type), embed: true, label: entree.label, type: entree.type };
    }
    return { url: entree.target, embed: false, label: entree.label, type: entree.type };
  }, { role: 'membre' });

  // Un accès distant dit où le serveur se connecte sur le réseau interne, et
  // porte parfois un secret d'appareil (mot de passe VNC) : seul un
  // administrateur sous renfort récent le déclare, et le journal le garde.
  r.put('/api/machines/:ref/consoles', async ctx => {
    session(ctx, { role: 'admin', renfort: true });
    const b = await corps(ctx, S.consoles);
    const id = machine(ctx.params.ref, ctx);
    let entrees; try { entrees = normaliser(b.consoles, nodeValide); } catch (e) { throw new ErreurHttp(422, e.message); }
    parc.enregistrerConsoles(id, entrees);
    journal.ecrire({ acteur: ctx.session.compte, action: 'consoles.modifiees', objet: parc.machine(id).host, ip: ctx.ip, details: { n: entrees.length, types: entrees.map(c => c.type).join(',') } });
    return etatParc(ctx);
  }, { role: 'admin' });

  r.put('/api/machines/:ref/mesh-node', async ctx => {
    session(ctx, { role: 'admin', renfort: true });
    const id = machine(ctx.params.ref, ctx);
    const b = await corps(ctx, S.meshNode);
    const node = (b.mesh_node || '').trim();
    if (node && !nodeValide(node)) throw new ErreurHttp(422, 'Nœud MeshCentral invalide.');
    db.prepare('UPDATE machines SET mesh_node = ? WHERE id = ?').run(node || null, id);
    journal.ecrire({ acteur: ctx.session.compte, action: 'mesh.noeud', objet: parc.machine(id).host, ip: ctx.ip });
    return etatParc(ctx);
  }, { role: 'admin' });

  // GET montre l'empreinte et le sujet ; POST la confirme et l'épingle. Les deux
  // passent par la sonde observer() de tls.js, sans vérification d'autorité, et
  // donc sous ses trois garanties : (1) atteinte seulement ici, par un admin
  // sous renfort récent ; (2) aucune donnée applicative envoyée, socket fermée
  // dès la poignée finie ; (3) rien d'autre ne sort que l'empreinte et le sujet,
  // le certificat n'étant gardé qu'après confirmation de l'empreinte montrée.
  // Frappe d'un texte par NEXARC dans une console VNC intégrée (socle,
  // src/frappe.js) : sa propre connexion au serveur VNC, la page peut partir.
  // Clavier de la machine : AZERTY ou QWERTY pour un serveur qui change les
  // keysyms en touches comme un clavier US (KVM, iDRAC, iLO) — plus lent, ces
  // cartes perdent des touches au-delà ; « traduit » pour un serveur qui le
  // fait selon la disposition de sa machine (bureau). Le texte n'est ni
  // journalisé ni rendu, seulement sa longueur.
  const frappes = new Frappes({
    ouvrir: c => lienFrappe(c.host, c.port, { motDePasse: c.motDePasse }),
    journal: f => journal.ecrire({ acteur: f.par?.compte || null, action: 'console.frappe.fin', objet: f.machine, resultat: f.etat === 'échec' ? 'erreur' : 'ok', details: { idx: f.idx, etat: f.etat, total: f.total, tapes: f.tapes, sautes: f.sautes } }),
  });
  const consoleFrappe = (ctx, idx) => {
    const id = machine(ctx.params.ref, ctx);
    const c = parc.cibleVnc(id, idx);
    if (!c) throw new ErreurHttp(404, 'Pas de console VNC intégrée à cet index : la frappe passe par elle.');
    return { c, cle: `${id}/${idx}` };
  };
  const frappePublique = e => (e ? { ...e, par: e.par?.nom || '' } : { etat: 'aucune' });
  r.post('/api/machines/:ref/frappe', async ctx => {
    session(ctx, { role: 'membre' });
    const b = valider(await lireCorps(ctx.req, { limite: 512 * 1024 }), S.frappe);
    const { c, cle } = consoleFrappe(ctx, b.idx);
    const traduit = b.clavier === 'traduit';
    const e = frappes.demarrer(cle, { cible: c, texte: b.texte, disposition: traduit ? null : b.clavier, mode: traduit ? 'traduit' : 'us', ...(traduit ? { min: 8, max: 25 } : { min: 20, max: 40 }), par: { compte: ctx.session.compte, nom: ctx.session.compteLigne?.identifiant || '' }, contexte: { machine: c.machine, idx: b.idx } });
    journal.ecrire({ acteur: ctx.session.compte, action: 'console.frappe', objet: c.machine, ip: ctx.ip, details: { idx: b.idx, caracteres: e.total, clavier: b.clavier } });
    return frappePublique(e);
  }, { role: 'membre' });
  r.get('/api/machines/:ref/frappe', async ctx => {
    session(ctx, { role: 'membre' });
    return frappePublique(frappes.etat(consoleFrappe(ctx, ctx.q.idx).cle));
  }, { role: 'membre', requete: S.requeteFrappe });
  r.del('/api/machines/:ref/frappe', async ctx => {
    session(ctx, { role: 'membre' });
    const { c, cle } = consoleFrappe(ctx, ctx.q.idx);
    const e = frappes.arreter(cle);
    if (e?.etat === 'en cours') journal.ecrire({ acteur: ctx.session.compte, action: 'console.frappe.arret', objet: c.machine, ip: ctx.ip, details: { idx: ctx.q.idx, tapes: e.tapes, total: e.total } });
    return frappePublique(e);
  }, { role: 'membre', requete: S.requeteFrappe });

  r.get('/api/machines/:ref/pin', async ctx => {
    session(ctx, { role: 'admin', renfort: true });
    const m = parc.machine(machine(ctx.params.ref, ctx));
    const { host, port } = ciblePinTLS(m, ctx.q);
    const vu = await observer(host, port).catch(carteEnEchec('Carte', m));
    return { fp: vu.fp, sujet: vu.sujet };
  }, { role: 'admin', requete: S.requetePin });
  r.post('/api/machines/:ref/pin', async ctx => {
    session(ctx, { role: 'admin', renfort: true });
    const id = machine(ctx.params.ref, ctx);
    const m = parc.machine(id);
    const b = await corps(ctx, S.pin);
    const { host, port, idx, redfish: rf } = ciblePinTLS(m, { idx: b.idx ?? 0, redfish: b.redfish ? '1' : undefined });
    const vu = await observer(host, port).catch(carteEnEchec('Carte', m));
    if (empreinte(vu.fp) !== empreinte(String(b.fp))) throw new ErreurHttp(409, 'L\'empreinte a changé depuis l\'affichage : recommence.');
    if (rf) parc.poserPinRedfish(id, { fp: vu.fp, pem: vu.pem });
    else parc.poserPinConsole(id, idx, { fp: vu.fp, pem: vu.pem });
    journal.ecrire({ acteur: ctx.session.compte, action: 'console.epinglee', objet: m.host, ip: ctx.ip, details: { fp: vu.fp } });
    return { ok: true, fp: vu.fp };
  }, { role: 'admin' });

  r.put('/api/machines/:ref/redfish', async ctx => {
    session(ctx, { role: 'admin', renfort: true }); // identifiants d'appareil
    const id = machine(ctx.params.ref, ctx);
    const b = await corps(ctx, S.redfish);
    const url = (b.url || '').trim();
    // Redfish s'authentifie en Basic : sans TLS, l'identifiant de la carte
    // circulerait en clair sur le réseau.
    if ((b.user || b.password) && !/^https:\/\//i.test(url || parc.redfishBase(parc.machine(id)) || '')) throw new ErreurHttp(422, REDFISH_HTTPS);
    if (url && cibleInterdite(url)) throw new ErreurHttp(422, 'Adresse interdite (métadonnées, lien local ou plage réservée).');
    if ((b.user || b.password) && !b.password) throw new ErreurHttp(422, 'Mot de passe requis.');
    parc.poserRedfish(id, { url, user: b.user, password: b.password });
    journal.ecrire({ acteur: ctx.session.compte, action: 'redfish.identifiants', objet: parc.machine(id).host, ip: ctx.ip });
    return etatParc(ctx);
  }, { role: 'admin' });
  r.get('/api/machines/:ref/power', async ctx => {
    session(ctx, { role: 'membre' });
    const m = parc.machine(machine(ctx.params.ref, ctx));
    const conf = redfishPret(m);
    return await redfish.etat(conf.base, { user: conf.user, password: conf.password, pin: conf.pin }).catch(carteEnEchec('Alimentation illisible', m));
  }, { role: 'membre' });
  // Allumer reste à la portée d'un membre (comme le réveil par le réseau) :
  // rien ne s'interrompt. Couper, arrêter, redémarrer ou forcer un cycle
  // interrompt un système en marche : rôle admin et renfort récent.
  r.post('/api/machines/:ref/power', async ctx => {
    session(ctx, { role: 'membre' });
    const b = await corps(ctx, S.power);
    if (b.action !== 'on') portail.exiger(ctx, { role: 'admin', renfort: true });
    if (!debitPower.prendre(ctx.ip)) throw new ErreurHttp(429, 'Trop d\'actions, patiente un instant.');
    const m = parc.machine(machine(ctx.params.ref, ctx));
    const conf = redfishPret(m);
    const used = await redfish.agir(conf.base, { user: conf.user, password: conf.password, pin: conf.pin }, b.action).catch(carteEnEchec('Action non faite', m));
    synapse?.alimentation(m.host, b.action);
    journal.ecrire({ acteur: ctx.session.compte, action: 'alimentation', objet: m.host, ip: ctx.ip, details: { action: b.action } });
    return { ok: true, action: b.action, reset_type: used };
  }, { role: 'membre' });

  r.post('/api/hosts', async ctx => {
    session(ctx, { role: 'admin', renfort: true });
    const b = await corps(ctx, S.hote);
    let entrees; try { entrees = normaliser([{ type: b.ctype, target: b.target, label: b.label, embed: b.embed }], nodeValide); } catch (e) { throw new ErreurHttp(422, e.message); }
    if (db.prepare('SELECT 1 FROM machines WHERE host = ?').get(b.host)) throw new ErreurHttp(409, 'Une machine porte déjà ce nom.');
    const ref = crypto.randomBytes(12).toString('base64url');
    const site = parc.assurerParc(b.site || 'Matériel').nom;
    db.prepare(`INSERT INTO machines(ref, host, ip, site, os, oskind, role, source, consoles, last_report, cree)
      VALUES(?,?,?,?,?,?,?,'kvm',?,?,?)`).run(ref, b.host, b.ip || '—', site, 'Carte d\'administration', 'hw', 'matériel', JSON.stringify(entrees), Date.now() / 1000, Date.now() / 1000);
    journal.ecrire({ acteur: ctx.session.compte, action: 'machine.ajoutee', objet: b.host, ip: ctx.ip, details: { type: b.ctype } });
    return etatParc(ctx);
  }, { role: 'admin' });

  r.del('/api/machines/:ref', ctx => {
    session(ctx, { role: 'admin', renfort: true });
    const id = machine(ctx.params.ref, ctx);
    const m = parc.machine(id);
    parc.supprimer(id);
    journal.ecrire({ acteur: ctx.session.compte, action: 'machine.supprimee', objet: m.host, ip: ctx.ip });
    return etatParc(ctx);
  }, { role: 'admin' });

  r.get('/api/relays', ctx => { session(ctx); return { coverage: couverture() }; }, { role: 'lecture' });
  r.post('/api/machines/:ref/wake', async ctx => {
    const hub = estHub(ctx);
    const s = hub ? null : session(ctx, { role: 'membre' });
    if (!debitReveil.prendre(ctx.ip)) throw new ErreurHttp(429, 'Trop de réveils, patiente un instant.');
    const m = parc.machine(machine(ctx.params.ref, ctx));
    const r2 = await reveiller(m, { acteur: hub ? 'hub' : ctx.session.compte, auteur: hub ? 'hub' : s.compteLigne.identifiant, auteurCompte: hub ? null : s.compte, ip: ctx.ip });
    return { ok: true, mac: r2.mac, methods: r2.methods };
  }, { hub: true, role: 'membre' });

  // Gestes sur le système d'une machine à agent : l'arrêter, la redémarrer,
  // préparer son réveil par le réseau ou son écran. Chacun interrompt ou
  // modifie un système en marche : rôle admin et renfort récent, journalisé.
  r.post('/api/machines/:ref/systeme', async ctx => {
    session(ctx, { role: 'admin', renfort: true });
    const b = await corps(ctx, S.systeme);
    if (!debitPower.prendre(ctx.ip)) throw new ErreurHttp(429, 'Trop d\'actions, patiente un instant.');
    const id = machine(ctx.params.ref, ctx);
    const m = parc.machine(id);
    if (m.source !== 'agent') throw new ErreurHttp(409, 'Cette machine n\'a pas d\'agent : son alimentation passe par sa carte de gestion.');
    if (taches.enAttente(id) >= 20) throw new ErreurHttp(429, 'Trop de tâches en attente sur cette machine.');
    const t = taches.creer(id, { kind: b.action, auteur: ctx.session.compteLigne.identifiant, auteurCompte: ctx.session.compte });
    journal.ecrire({ acteur: ctx.session.compte, action: `systeme.${b.action}`, objet: m.host, ip: ctx.ip });
    if (b.action === 'eteindre' || b.action === 'redemarrer') synapse?.alimentation(m.host, b.action === 'eteindre' ? 'arret' : 'redemarrer');
    return { ok: true, id: t.ref, immediat: !!canaux?.connecte(id) };
  }, { role: 'admin' });

  // Avant d'ouvrir l'écran ou le terminal (WebSocket, qui ne sait pas demander
  // le renfort) : la même exigence ici, en HTTP, pour que l'interface le
  // demande ; et ce que l'agent dit ne pas pouvoir faire, en clair.
  r.post('/api/machines/:ref/prise-en-main', async ctx => {
    session(ctx, { role: 'admin', renfort: true });
    const b = await corps(ctx, S.priseEnMain);
    if (!cfg.priseEnMain) throw new ErreurHttp(409, 'Prise en main désactivée dans les réglages (NEXARC_REMOTE_CONTROL).');
    const id = machine(ctx.params.ref, ctx);
    const c = canaux?.etatPublic(id) || { connecte: false };
    if (!c.connecte) throw new ErreurHttp(409, 'L\'agent de cette machine n\'a pas de canal ouvert : hors ligne, ou agent d\'avant 2.7.0 (mets-le à jour).');
    if (b.type === 'terminal' && !c.terminal) throw new ErreurHttp(409, 'Terminal désactivé sur ce poste.');
    if (b.type === 'ecran' && c.ecran.etat === 'indisponible') throw new ErreurHttp(409, c.ecran.raison || 'Pas d\'écran sur ce poste.');
    // L'écran est essayé ici : l'agent lance son serveur d'écran (x11vnc reste
    // ensuite en marche) et, s'il ne peut pas, sa raison s'affiche en clair au
    // lieu d'une console qui se ferme sans rien dire.
    if (b.type === 'ecran') {
      try { (await canaux.ouvrir(id, 'ecran')).destroy(); } catch (e) { throw new ErreurHttp(409, String(e.message).slice(0, 300)); }
    }
    return { ok: true, ecran: c.ecran };
  }, { role: 'admin' });

  // Mettre un agent à jour avec le code que ce serveur distribue. Un agent
  // récent reçoit le geste prévu ; un agent d'avant le canal, la commande que
  // le serveur écrit lui-même (systeme.js), qui ne dépend pas de la commande libre.
  const lancerMiseAJour = (id, s) => {
    const m = parc.machine(id);
    const { sha256 } = codeDistribue();
    const recent = canaux?.etatPublic(id)?.maj;
    const t = recent
      ? taches.creer(id, { kind: 'agent-maj', payload: sha256, auteur: s.compteLigne.identifiant, auteurCompte: s.compte })
      : taches.creer(id, { kind: 'cmd', payload: commandeMiseAJour(m.oskind, sha256), auteur: s.compteLigne.identifiant, auteurCompte: s.compte, sensible: true });
    return { t, m, recent: !!recent };
  };
  r.post('/api/machines/:ref/agent-maj', ctx => {
    const s = session(ctx, { role: 'admin', renfort: true });
    const id = machine(ctx.params.ref, ctx);
    if (parc.machine(id).source !== 'agent') throw new ErreurHttp(409, 'Cette machine n\'a pas d\'agent.');
    if (taches.enAttente(id) >= 20) throw new ErreurHttp(429, 'Trop de tâches en attente sur cette machine.');
    const { t, m, recent } = lancerMiseAJour(id, s);
    journal.ecrire({ acteur: s.compte, action: 'agent.mise_a_jour', objet: m.host, ip: ctx.ip, details: { version: codeDistribue().version, voie: recent ? 'agent' : 'commande' } });
    return { ok: true, id: t.ref, version: codeDistribue().version };
  }, { role: 'admin' });
  // Tous les agents en ligne dont le code diffère de celui distribué.
  r.post('/api/agents/maj', ctx => {
    const s = session(ctx, { role: 'admin', renfort: true });
    const { version } = codeDistribue();
    const ids = db.prepare("SELECT id, last_report FROM machines WHERE source = 'agent'").all()
      .filter(a => parc.enLigne(a.last_report) && canaux?.etatPublic(a.id)?.version !== version && taches.enAttente(a.id) < 20)
      .map(a => a.id);
    for (const id of ids) lancerMiseAJour(id, s);
    journal.ecrire({ acteur: s.compte, action: 'agent.mise_a_jour', objet: 'parc', ip: ctx.ip, details: { version, n: ids.length } });
    return { ok: true, n: ids.length, version };
  }, { role: 'admin' });

  // Un compte limité ne voit et ne touche que les automatisations qui visent
  // l'un de ses parcs, ou l'un de ses postes ; il n'en crée pas d'autres.
  const autoVisible = (ctx, a) => {
    if (!limite(ctx)) return true;
    if (a.cible === 'site') return acces.voitSite(ctx.session, a.cible_val);
    if (a.cible === 'host') { const m = db.prepare('SELECT id FROM machines WHERE host = ?').get(a.cible_val); return !!m && acces.voitMachine(ctx.session, m.id); }
    return false;
  };
  const autosDe = ctx => parc.automatisations().filter(a => autoVisible(ctx, a));
  const autoDe = (ctx, ref) => {
    const a = db.prepare('SELECT * FROM automatisations WHERE ref = ?').get(ref);
    if (!a || !autoVisible(ctx, a)) throw new ErreurHttp(404, 'Automatisation introuvable.');
    return a;
  };
  r.get('/api/automations', ctx => { session(ctx); return { automations: autosDe(ctx) }; }, { role: 'lecture' });
  // Une automatisation « commande libre » est une commande libre répétée : même
  // réglage (NEXARC_ALLOW_EXEC), même rôle, même renfort, à chaque geste qui
  // la fait exister ou exécuter.
  const commandeLibre = (ctx, kind) => {
    if (kind !== 'cmd') return;
    if (!cfg.commandeLibre) refus('Commande libre désactivée (NEXARC_ALLOW_EXEC=0).');
    portail.exiger(ctx, { role: 'admin', renfort: true });
  };
  r.post('/api/automations', async ctx => {
    session(ctx, { role: 'membre' });   // auth d'abord : anon → 401, lecture → 403
    const b = await corps(ctx, S.auto);
    commandeLibre(ctx, b.kind);
    const defaut = chargeRefusee(b.kind, b.payload.trim());
    if (defaut) throw new ErreurHttp(422, defaut);
    if (b.cible !== 'tous' && !b.cible_val.trim()) throw new ErreurHttp(422, 'Précise la cible.');
    if (!autoVisible(ctx, { cible: b.cible, cible_val: b.cible_val.trim() })) refus('Ce compte ne vise que ses parcs ou ses postes.');
    if (db.prepare('SELECT COUNT(*) n FROM automatisations').get().n >= MAX_AUTOMATISATIONS) throw new ErreurHttp(409, `${MAX_AUTOMATISATIONS} automatisations au plus : supprime celles qui ne servent plus.`);
    const ref = crypto.randomBytes(12).toString('base64url');
    db.prepare(`INSERT INTO automatisations(ref, nom, kind, payload, cible, cible_val, toutes_h, heure, actif) VALUES(?,?,?,?,?,?,?,?,1)`)
      .run(ref, b.nom, b.kind, b.payload.trim(), b.cible, b.cible_val.trim(), b.toutes_h, b.heure);
    journal.ecrire({ acteur: ctx.session.compte, action: 'automatisation.creee', objet: b.nom, ip: ctx.ip, details: { kind: b.kind } });
    return { automations: autosDe(ctx) };
  }, { role: 'membre' });
  r.put('/api/automations/:ref', ctx => {
    session(ctx, { role: 'membre' });
    const a = autoDe(ctx, ctx.params.ref);
    const actif = ctx.q.enabled === 'true';
    if (actif) commandeLibre(ctx, a.kind);
    else if (a.kind === 'cmd') portail.exiger(ctx, { role: 'admin', renfort: true });
    db.prepare('UPDATE automatisations SET actif = ? WHERE id = ?').run(actif ? 1 : 0, a.id);
    journal.ecrire({ acteur: ctx.session.compte, action: actif ? 'automatisation.activee' : 'automatisation.suspendue', objet: a.nom, ip: ctx.ip, details: { kind: a.kind } });
    return { automations: autosDe(ctx) };
  }, { role: 'membre', requete: S.activation });
  r.del('/api/automations/:ref', ctx => {
    session(ctx, { role: 'admin', renfort: true });
    const a = db.prepare('SELECT * FROM automatisations WHERE ref = ?').get(ctx.params.ref);
    if (a && autoVisible(ctx, a)) {
      db.prepare('DELETE FROM automatisations WHERE id = ?').run(a.id);
      journal.ecrire({ acteur: ctx.session.compte, action: 'automatisation.supprimee', objet: a.nom, ip: ctx.ip, details: { kind: a.kind } });
    }
    return { automations: autosDe(ctx) };
  }, { role: 'admin' });
  r.post('/api/automations/:ref/run', ctx => {
    session(ctx, { role: 'membre' });
    const a = autoDe(ctx, ctx.params.ref);
    commandeLibre(ctx, a.kind);
    const n = taches.lancer(a, { acteur: ctx.session.compte });
    return { ok: true, queued: n };
  }, { role: 'membre' });

  r.get('/api/settings', ctx => {
    session(ctx);
    const vis = acces.visibles(ctx.session);
    const n = db.prepare("SELECT id FROM machines WHERE source = 'agent'").all().filter(m => !vis || vis.has(m.id)).length;
    return {
      limite: !!limite(ctx),
      collect_interval: cfg.intervalle, offline_after: cfg.horsLigneApres, real_agents: n, exec: cfg.commandeLibre,
      mesh: { enabled: meshActif(), url: cfg.meshUrl || '', embed: cfg.meshEmbed, autologin: !!(cfg.meshCle && cfg.meshUser) },
      alertes: { hors_ligne_min: cfg.alerteHorsLigneMin, correctifs_jours: cfg.alerteCorrectifsJours, disque_pct: cfg.alerteDisquePct, risque: cfg.alerteRisque, usure_disque_pct: cfg.alerteUsureDisquePct, batterie_pct: cfg.alerteBatteriePct, materiel_jours: cfg.alerteMaterielJours },
    };
  }, { role: 'lecture' });

  // Tirer un code, l'échanger, relever ses tâches : chacun change l'état, donc
  // un POST, jamais un GET qu'un lien ou un préchargement déclencherait.
  r.post('/api/enroll/info', async ctx => {
    session(ctx, { role: 'membre' });
    const b = await corps(ctx, S.inscription);
    const base = baseUrl(ctx);
    const nom = b.name.trim();
    const relais = b.relay;
    // Contrôlé avant de créer le code : ces valeurs finiront dans un script root.
    const demande = b.site.trim() || 'Agents';
    const defaut = enroll.controler(base, { site: demande, nom }) || (NOM_PARC.test(demande) ? null : 'Nom de parc : lettres, chiffres, espace, point, tiret, parenthèses (40 au plus).');
    if (defaut) throw new ErreurHttp(422, defaut);
    if (limite(ctx) && !acces.voitSite(ctx.session, demande)) refus('Ce compte n\'inscrit des postes que dans ses parcs.');
    // Le parc choisi, sous son nom exact (créé s'il n'existait pas encore).
    const site = parc.assurerParc(demande).nom;
    const { code, expire_dans } = agents.nouveauCode({ site, nom, relais });
    const sites = parc.parcs().map(p => p.nom).filter(n => acces.voitSite(ctx.session, n));
    const commands = {}, downloads = {};
    for (const os of ['windows', 'macos', 'linux']) {
      commands[os] = enroll.uneLigne(os, base, code, { site, nom, relais });
      downloads[os] = enroll.urlScript(os, base, code, { site, nom, relais }).replace('/api/enroll/script?', '/api/enroll/installateur?');
    }
    return { base_url: base, code, expire_dans, site, name: nom, sites, commands, downloads, agent_url: `${base}/api/enroll/agent.py?code=${code}` };
  }, { role: 'membre' });

  // Échange du code contre le jeton d'agent (par l'agent lui-même).
  r.post('/api/enroll/config', async ctx => {
    controlerEchecs(ctx);
    const { code } = await corps(ctx, S.echange);
    const r2 = agents.echanger(code);
    if (!r2) refuserPreuve(ctx, 'Code d\'inscription invalide, expiré ou déjà utilisé.');
    return { token: r2.jeton, site: r2.site, name: r2.nom, relay: r2.relais, url: baseUrl(ctx) };
  }, { public: true });

  r.get('/api/enroll/agent.py', ctx => {
    // Une session d'opérateur, ou un code d'inscription encore valide.
    codeOuSession(ctx, ctx.q.code);
    const src = fs.readFileSync(path.join(racine, 'agent', 'nexarc-agent.py'), 'utf8');
    ctx.res.writeHead(200, { 'Content-Type': 'text/x-python; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': 'attachment; filename="nexarc-agent.py"' });
    ctx.res.end(src);
    return undefined;
  }, { public: true, requete: S.telechargement });

  // Les versions et empreintes des dépendances de l'agent, que pip vérifie.
  r.get('/api/enroll/requirements.txt', ctx => {
    codeOuSession(ctx, ctx.q.code);
    const src = fs.readFileSync(path.join(racine, 'agent', 'requirements.txt'), 'utf8');
    ctx.res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': 'attachment; filename="requirements.txt"' });
    ctx.res.end(src);
    return undefined;
  }, { public: true, requete: S.telechargement });

  r.get('/api/enroll/script', ctx => {
    const q = ctx.q;
    const code = codeOuSession(ctx, q.code);
    if (!Object.hasOwn(enroll.BUILDERS, q.os)) throw new ErreurHttp(404, 'Système non supporté.');
    const [builder, fichier, media] = enroll.BUILDERS[q.os];
    const site = q.site.trim() || 'Agents';
    const nom = q.name.trim();
    const relais = q.relais === '1';
    // Une session d'opérateur ouvre cette route sans code valide : le code, le
    // site et le nom sont donc contrôlés ici, avant d'entrer dans le script.
    const defaut = enroll.controler(baseUrl(ctx), { code, site, nom });
    if (defaut) throw new ErreurHttp(422, defaut);
    const body = builder(baseUrl(ctx), code, { site, nom, relais });
    ctx.res.writeHead(200, { 'Content-Type': media, 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${fichier}"` });
    ctx.res.end(body);
    return undefined;
  }, { public: true, requete: S.script });

  // L'installateur à télécharger : le même script, emballé pour un double-clic.
  r.get('/api/enroll/installateur', ctx => {
    const q = ctx.q;
    const code = codeOuSession(ctx, q.code);
    if (!Object.hasOwn(enroll.INSTALLATEURS, q.os)) throw new ErreurHttp(404, 'Système non supporté.');
    const site = q.site.trim() || 'Agents';
    const nom = q.name.trim();
    const relais = q.relais === '1';
    const defaut = enroll.controler(baseUrl(ctx), { code, site, nom });
    if (defaut) throw new ErreurHttp(422, defaut);
    let corpsFichier;
    if (q.os === 'windows') {
      let executable;
      try { executable = fs.readFileSync(path.join(racine, 'agent', 'installateur-windows', 'installateur-nexarc.exe')); } catch {
        throw new ErreurHttp(404, 'Installateur Windows absent de cette image : la commande PowerShell fait la même chose.');
      }
      corpsFichier = enroll.installateurWindows(executable, enroll.urlScript('windows', baseUrl(ctx), code, { site, nom, relais }));
    } else {
      const [builder] = enroll.BUILDERS[q.os];
      const script = builder(baseUrl(ctx), code, { site, nom, relais });
      corpsFichier = q.os === 'macos' ? enroll.installateurMacos(script) : Buffer.from(script, 'utf8');
    }
    const { fichier, media } = enroll.INSTALLATEURS[q.os];
    ctx.res.writeHead(200, { 'Content-Type': media, 'Content-Length': corpsFichier.length, 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${fichier}"`, 'X-Content-Type-Options': 'nosniff' });
    ctx.res.end(corpsFichier);
    return undefined;
  }, { public: true, requete: S.script });

  r.post('/api/ingest', async ctx => {
    if (!debitIngest.prendre(ctx.ip)) throw new ErreurHttp(429, 'Trop de remontées.');
    controlerEchecs(ctx);
    const jeton = String(ctx.req.headers['x-agent-token'] || '');
    // Le jeton d'abord : un inconnu ne fait lire ni valider 512 Kio.
    if (!agents.jetonConnu(jeton)) refuserPreuve(ctx, 'Jeton d\'agent invalide.');
    const b = await corps(ctx, S.ingest, true);
    const remontee = agents.ingest(jeton, b);
    if (remontee.erreur === 401) refuserPreuve(ctx, 'Jeton d\'agent invalide.');
    if (remontee.erreur === 429) throw new ErreurHttp(429, 'Limite de machines atteinte.');
    return { ok: true };
  }, { public: true });

  r.post('/api/agent/jobs', ctx => {
    const m = agentDe(ctx);
    const { sha256, version } = codeDistribue();
    // L'agent récent compare cette empreinte à la sienne : différente, il se
    // met à jour de lui-même (sauf « maj_auto » à false dans sa configuration).
    return { ...taches.relever(m.id, cfg.delaiTache), agent: { sha256, version }, moniteurs: supervision.pourAgent(m) };
  }, { public: true });

  // Le code de l'agent, à un agent inscrit seulement (son jeton) : il vérifie
  // l'empreinte annoncée avant de remplacer quoi que ce soit.
  r.get('/api/agent/code', ctx => {
    agentDe(ctx);
    const { code, sha256 } = codeDistribue();
    ctx.res.writeHead(200, { 'Content-Type': 'text/x-python; charset=utf-8', 'Content-Length': code.length, 'Cache-Control': 'no-store', 'X-Agent-Sha256': sha256 });
    ctx.res.end(code);
    return undefined;
  }, { public: true });

  r.post('/api/agent/jobs/:ref/result', async ctx => {
    const m = agentDe(ctx);
    const b = await corps(ctx, S.resultat, true);
    if (!taches.resultat(ctx.params.ref, m.id, b.output, b.rc)) throw new ErreurHttp(404, 'Tâche introuvable.');
    return { ok: true };
  }, { public: true });

  // Réveil par le réseau d'une machine : diffusion serveur, MapMyLAN, relais du
  // segment. Partagé par la route et par le bot Telegram.
  async function reveiller(m, { acteur, auteur, auteurCompte = null, ip = '' }) {
    const mac = m.mac;
    if (!mac) throw new ErreurHttp(409, 'Adresse MAC inconnue pour cette machine (aucun inventaire).');
    const cible = sousReseau(m.ip); const bcast = diffusionDirigee(m.ip);
    const payload = bcast ? `${mac}|${bcast}` : mac;
    const methodes = [];
    if (cfg.reseauHote) {
      try { await emettre(mac); if (bcast) await emettre(mac, { diffusion: bcast }); methodes.push('diffusion serveur'); } catch { /* le bridge Docker avale le paquet : les relais prennent le relais */ }
    }
    // MapMyLAN, sur le réseau local : le chemin d'un poste éteint sans relais.
    let refusMapmylan = '';
    if (cfg.reveilUrl && cfg.reveilJeton) {
      const r = await reveilParMapmylan(cfg.reveilUrl, cfg.reveilJeton, mac);
      if (r.ok) methodes.push('MapMyLAN'); else refusMapmylan = r.raison;
    }
    const candidats = db.prepare("SELECT id, ip, host, role, last_report FROM machines WHERE source = 'agent' AND id <> ?").all(m.id)
      .filter(a => parc.enLigne(a.last_report) && sousReseau(a.ip) === cible)
      .sort((a, b) => (a.role !== 'relais') - (b.role !== 'relais'));
    for (const a of candidats.slice(0, 3)) {
      taches.creer(a.id, { kind: 'wol', payload, auteur, auteurCompte });
      methodes.push(`${a.role === 'relais' ? 'relais' : 'poste'} ${a.host}`);
    }
    if (!methodes.length) throw new ErreurHttp(409, refusMapmylan
      ? `Réveil impossible : ${refusMapmylan}, et aucun relais en ligne sur ce segment.`
      : 'Aucun relais en ligne sur ce segment : installe MapMyLAN depuis le Hub (il réveille les postes du réseau local), ou ajoute un nœud relais dans ce VLAN.');
    journal.ecrire({ acteur, action: 'reveil', objet: m.host, ip, details: { methodes: methodes.length } });
    synapse?.reveil(m.host, methodes);
    return { mac, methods: methodes };
  }
  // Allumer, arrêter, redémarrer : par la carte de gestion (Redfish) si elle est
  // configurée, sinon par l'agent (arrêt, redémarrage) ou le réseau (allumage).
  // Utilisé par le bot Telegram, qui a déjà vérifié la personne.
  async function geste(m, action, { acteur, ip = 'telegram' }) {
    if (parc.redfishConf(m)) {
      const conf = redfishPret(m);
      const rf = { on: 'on', stop: 'arret', restart: 'redemarrer' }[action];
      const used = await redfish.agir(conf.base, { user: conf.user, password: conf.password, pin: conf.pin }, rf).catch(carteEnEchec('Action non faite', m));
      synapse?.alimentation(m.host, rf);
      journal.ecrire({ acteur, action: 'alimentation', objet: m.host, ip, details: { action: rf } });
      return `carte de gestion (${used})`;
    }
    if (action === 'on') { const r = await reveiller(m, { acteur, auteur: acteur, ip }); return `réveil réseau (${r.methods.join(', ')})`; }
    if (m.source !== 'agent') throw new ErreurHttp(409, 'Ni agent ni carte de gestion configurée pour cette machine.');
    if (!parc.enLigne(m.last_report)) throw new ErreurHttp(409, 'Machine hors ligne : son agent ne peut pas agir.');
    if (taches.enAttente(m.id) >= 20) throw new ErreurHttp(429, 'Trop de tâches en attente sur cette machine.');
    const kind = action === 'stop' ? 'eteindre' : 'redemarrer';
    taches.creer(m.id, { kind, auteur: acteur, auteurCompte: null });
    journal.ecrire({ acteur, action: `systeme.${kind}`, objet: m.host, ip });
    synapse?.alimentation(m.host, action === 'stop' ? 'arret' : 'redemarrer');
    return 'agent';
  }

  // Une carte ne reçoit ses identifiants qu'en HTTPS, sur un certificat épinglé.
  function redfishPret(m) {
    const conf = parc.redfishConf(m);
    if (!conf) throw new ErreurHttp(409, 'Contrôle d\'alimentation non configuré.');
    if (!/^https:/i.test(conf.base)) throw new ErreurHttp(409, REDFISH_HTTPS);
    if (!conf.pin) throw new ErreurHttp(409, 'Certificat de la carte non épinglé : confirme son empreinte.');
    return conf;
  }
  function agentDe(ctx) {
    controlerEchecs(ctx);
    const machineAgent = agents.resoudre(String(ctx.req.headers['x-agent-token'] || ''));
    return machineAgent?.id ? machineAgent : refuserPreuve(ctx, 'Jeton d\'agent invalide.');
  }
  // Les fichiers d'inscription s'ouvrent à un opérateur (session membre) ou à
  // qui tient un code encore valide ; rend le code demandé.
  function codeOuSession(ctx, code) {
    if (sessionSilencieuse(ctx)) return code;
    controlerEchecs(ctx);
    return agents.codeValide(code) ? code : refuserPreuve(ctx, 'Code d\'inscription invalide ou expiré.');
  }
  function sessionSilencieuse(ctx) { try { portail.exiger(ctx, { role: 'membre' }); return true; } catch { return false; } }
  function baseUrl(ctx) {
    if (cfg.urlEnrolement) return cfg.urlEnrolement.replace(/\/+$/, '');
    return ctx.origine || `http://localhost:${cfg.port}`;
  }
  function ciblePinTLS(m, { idx, redfish: rf }) {
    if (rf === '1') {
      const base = parc.redfishBase(m);
      if (!base) throw new ErreurHttp(409, 'Aucune carte Redfish configurée.');
      if (!/^https:/i.test(base)) throw new ErreurHttp(422, REDFISH_HTTPS);
      const u = new URL(base); return { host: u.hostname, port: Number(u.port) || 443, redfish: true };
    }
    const entree = parc.consolesEffectives(m)[idx];
    if (!entree) throw new ErreurHttp(404, 'Console introuvable.');
    if (entree.type === 'vnc') { const h = entree.target.slice(0, entree.target.lastIndexOf(':')); throw new ErreurHttp(422, `La console VNC ${h} n'utilise pas TLS : rien à épingler.`); }
    if (!/^https/i.test(entree.target)) throw new ErreurHttp(422, 'Console non-TLS : rien à épingler.');
    const u = new URL(entree.target); return { host: u.hostname, port: Number(u.port) || 443, idx };
  }
  function couverture() {
    const rows = db.prepare("SELECT host, ip, role, last_report, site FROM machines WHERE source = 'agent'").all();
    const cover = new Map();
    for (const a of rows) {
      const sub = sousReseau(a.ip);
      if (!sub) continue;
      const e = cover.get(sub) || { subnet: sub, relays: [], agents: [], online_emitters: 0, site: a.site };
      const online = parc.enLigne(a.last_report);
      const qui = { host: a.host, online, relay: a.role === 'relais' };
      (qui.relay ? e.relays : e.agents).push(qui);
      if (online) e.online_emitters++;
      cover.set(sub, e);
    }
    return [...cover.values()].map(e => ({ ...e, covered: e.relays.some(r2 => r2.online) || e.online_emitters >= 2 })).sort((a, b) => a.subnet.localeCompare(b.subnet));
  }

  const rmm = routesRmm(r, { cfg, db, parc, taches, journal, portail, acces, correctifs, supervision, scripts, session, machine, corps, refus, agentDe, limite, S_ingest: S.ingest });

  // Aiguillage : renvoie vrai si la requête était pour l'API. Journalise les
  // refus d'accès (403) qui ne viennent pas déjà du socle.
  return {
    async traiter(ctx) {
      const p = ctx.url.pathname;
      if (!p.startsWith('/api/')) return false;
      const t = r.trouver(ctx.req.method, p);
      if (!t) throw new ErreurHttp(404, 'Route inconnue.');
      if (t.methodes) { ctx.res.setHeader('Allow', t.methodes.join(', ')); throw new ErreurHttp(405, 'Méthode non admise.'); }
      // Chaque référence désignée par le chemin a la forme des références
      // publiques ; la requête ne porte que les paramètres que la route déclare.
      if (Object.values(t.params).some(v => !REF.test(v))) throw new ErreurHttp(404, 'Introuvable.');
      ctx.params = t.params;
      // Validée à la lecture, après l'authentification du gestionnaire : une
      // requête anonyme reçoit 401, pas le détail de ce qu'elle aurait dû porter.
      const schema = t.route.options?.requete;
      if (!schema && ctx.url.search) throw new ErreurHttp(400, 'Paramètres de requête inattendus.');
      Object.defineProperty(ctx, 'q', { configurable: true, get: () => valider(Object.fromEntries(ctx.url.searchParams), schema) });
      let reponse;
      try { reponse = await t.route.gestionnaire(ctx); } catch (e) {
        if (e instanceof CarteEnEchec) { repondreJson(ctx.res, 502, { error: e.message }); return true; }
        if (e instanceof Refus) journal.rare(`refus:${ctx.session?.compte ?? ctx.ip}:${p}`, { acteur: ctx.session?.compte ?? null, action: 'acces.refuse', objet: p, ip: ctx.ip, resultat: 'refus', details: { cause: e.message } });
        throw e;
      }
      // Une route qui n'a pas lu ses paramètres (une branche qui rend tôt) les fait valider ici, avant de répondre.
      if (schema && ctx.url.search && !ctx.res.headersSent) void ctx.q;
      if (reponse !== undefined) repondreJson(ctx.res, 200, reponse);
      return true;
    },
    routeur: r,
    rmm,
    frappes,
    geste,
  };
}

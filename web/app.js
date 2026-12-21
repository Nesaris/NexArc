// Interface de NEXARC : parc, fiche d'une machine, tâches, automatisations,
// consoles, inscription, réglages. La porte du socle gère la connexion ; tout ce
// qui suit suppose une session complète, et le serveur revérifie chaque droit.
//
// Rien n'est injecté comme balisage : tout passe par h(), qui écrit du texte.
import {
  Api, porte, pageSecurite, pageComptes, h, icone, basculeTheme, appliquerTheme,
  toast, confirmer, dialogue, feuille, ajouterPictos,
} from '/socle/compte.js';
import { installerDisposition } from '/socle/disposition.js';
import { assistant, selection, description } from './assistant.js';

// Les logos de NEXARC, dans la couleur du texte (mêmes tracés que le dossier
// Logo) : la marque seule pour les tuiles et l'écran de connexion, le logo
// complet avec le nom pour la barre.
const LOGO_NS = 'http://www.w3.org/2000/svg';
function dessinLogo(vb, traces, largeur, hauteur, nom) {
  const s = document.createElementNS(LOGO_NS, 'svg');
  s.setAttribute('width', largeur); s.setAttribute('height', hauteur); s.setAttribute('viewBox', vb);
  if (nom) { s.setAttribute('role', 'img'); s.setAttribute('aria-label', nom); } else s.setAttribute('aria-hidden', 'true');
  for (const [d, regle] of traces) {
    const p = document.createElementNS(LOGO_NS, 'path');
    p.setAttribute('d', d); p.setAttribute('fill', 'currentColor');
    if (regle) p.setAttribute('fill-rule', regle);
    s.append(p);
  }
  return s;
}
const LOGO_MARQUE = ['28 28 200 200', [['M40,40H80V216H40ZM92,95.86A136,136 0 0 0 176,169.98V40H216V216A176,176 0 0 1 92,164.9Z']]];
const LOGO_TEXTE = ['28 28 831.19 200', [['M40,40H80V216H40ZM92,95.86A136,136 0 0 0 176,169.98V40H216V216A176,176 0 0 1 92,164.9ZM310.56 172H328.75V131.19C328.75 127.41 328.69 119.91 328.33 110.7C333.29 119.61 337.78 127.23 340.32 131.25L365.95 172H385.15V84H367.02V127.53C367.02 131.25 367.08 138.51 367.31 145.3C363.83 138.99 360.05 132.31 357.98 129L329.69 84H310.56ZM407.94 172H471.07V156.41H426.13V135.15H467.71V119.97H426.13V99.59H471.07V84H407.94ZM485.3 172H505.79L518.49 153.4C521.32 149.26 524.04 145.13 526.76 140.93C529.41 145.13 532.07 149.26 534.85 153.4L547.19 172H568.22L537.15 126.46L565.68 84H545.54L535.62 98.94C532.6 103.49 529.77 108.04 526.93 112.59C524.16 108.04 521.32 103.49 518.43 98.94L508.68 84H488.07L516.89 127ZM579.13 172H598.74L605.12 152.81H638.02L644.16 172H664.3L633.41 84H610.02ZM610.02 138.28 613.03 129.18C615.87 120.2 618.59 111.23 621.78 100.3C624.91 111.23 627.62 120.2 630.34 129.18L633.29 138.28ZM681.12 172H699.31V141.23H715.26C715.32 141.23 715.38 141.23 715.44 141.23L731.03 172H750.52L732.86 137.8C742.72 133.26 748.57 124.52 748.57 112.88C748.57 95.16 736.17 84 716.32 84H681.12ZM699.31 126.64V99.12H715.2C724.83 99.12 730.79 104.49 730.79 112.88C730.79 121.27 724.83 126.64 715.26 126.64ZM808.45 173.42C829.06 173.42 844.41 160.72 847.19 141.11H828.88C826.64 151.45 819.08 157.35 808.68 157.35C793.68 157.35 784.94 145.95 784.94 128.06C784.94 110.05 793.74 98.65 808.68 98.65C819.14 98.65 826.76 104.61 828.82 115.01H847.19C844.41 95.34 829.06 82.58 808.45 82.58C784.23 82.58 766.63 99.95 766.63 128.06C766.63 155.99 784.29 173.42 808.45 173.42Z']]];
function logoMarque(taille = 16) {
  const s = dessinLogo(LOGO_MARQUE[0], LOGO_MARQUE[1], taille, taille, '');
  s.setAttribute('class', 'logo-marque');
  return s;
}
function logoTexte(hauteur = 20) {
  const s = dessinLogo(LOGO_TEXTE[0], LOGO_TEXTE[1], Math.round(hauteur * 4.1560), hauteur, 'NEXARC');
  s.setAttribute('class', 'logo-texte');
  return s;
}

appliquerTheme();
const SERVICE = 'NEXARC';
const api = new Api({ surDeconnexion: () => location.reload() });
import { updateNotice } from '/socle/updates.js';
const etat = await porte({ api, service: SERVICE, marque: logoMarque(20), sousTitre: 'supervision du parc' });
const updates = etat.session.compte.role === 'admin' ? updateNotice('/api/compte/update', etat.session.compte.identifiant) : null;
const moi = etat.session.compte;
const admin = moi.role === 'admin';
const peutAgir = moi.role !== 'lecture';

ajouterPictos({
  parc: '<rect x="3.5" y="4" width="17" height="6" rx="2"/><rect x="3.5" y="14" width="17" height="6" rx="2"/><path d="M7 7h.01M7 17h.01"/>',
  alerte2: '<path d="M6.5 10a5.5 5.5 0 0 1 11 0c0 4 1.6 5.6 1.6 5.6H4.9S6.5 14 6.5 10z"/><path d="M10.2 18.6a2 2 0 0 0 3.6 0"/>',
  correctif: '<path d="M20 11.4a8.2 8.2 0 1 0-1.9 6.2"/><path d="M20.5 5v5h-5"/>',
  eclair: '<path d="M13 3 5.5 13.5H11L10 21l7.5-10.5H12z"/>',
  reglages: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="7.5" cy="17" r="2.2"/>',
  jauge: '<circle cx="12" cy="12" r="8.4"/><path d="M12 7.4V12l3 1.8"/>',
  reveil: '<path d="M12 3v9M8 6a7 7 0 1 0 8 0"/>',
  alim: '<path d="M12 3.5v7.5"/><path d="M6.7 6.9a7.4 7.4 0 1 0 10.6 0"/>',
  ecran2: '<rect x="3" y="5" width="18" height="11" rx="2"/><path d="M7 20h10M12 16v4"/>',
  puce: '<rect x="6" y="6" width="12" height="12" rx="2.4"/><rect x="9.5" y="9.5" width="5" height="5" rx="1.2"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/>',
  disque: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="2.4"/>',
  thermo: '<path d="M10 13.6V5a2 2 0 0 1 4 0v8.6a4 4 0 1 1-4 0z"/><path d="M12 9v6"/>',
  memoire: '<rect x="3.5" y="7" width="17" height="10" rx="2"/><path d="M7 7V5M12 7V5M17 7V5"/>',
  terminal: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M7 9l3 3-3 3M12.5 15h4"/>',
  reseau: '<circle cx="12" cy="5" r="2"/><circle cx="5" cy="19" r="2"/><circle cx="19" cy="19" r="2"/><path d="M12 7v4M12 11 6 17M12 11l6 6"/>',
  serveur: '<rect x="3.5" y="4" width="17" height="6" rx="1.8"/><rect x="3.5" y="14" width="17" height="6" rx="1.8"/><path d="M7 7h.01M7 17h.01"/>',
  play: '<path d="M7 5v14l11-7z"/>',
  retour: '<path d="M15 6l-6 6 6 6"/>',
  dossier: '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
  loupe: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  accueil: '<path d="M3 10.5 12 3l9 7.5M5 9v11h5v-6h4v6h5V9"/>',
  immeuble: '<path d="M5 21V4h9v17M14 9h5v12M3 21h18M8 8h3M8 12h3M8 16h3"/>',
  fenetres: '<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>',
  portable: '<rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19h20"/>',
  horsligne: '<path d="M2 8.5a15 15 0 0 1 5-3M22 8.5A15 15 0 0 0 11 4.6M5 12a10 10 0 0 1 3-2M19 12a10 10 0 0 0-4-2.4M8.5 15.5a5 5 0 0 1 7 0M12 19h.01M3 3l18 18"/>',
  monte: '<path d="M7 17 17 7M9 7h8v8"/>',
  actions: '<circle cx="5.5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18.5" cy="12" r="1.3"/>',
  code: '<path d="m8.5 7-5 5 5 5M15.5 7l5 5-5 5M13.5 4.5l-3 15"/>',
  pouls: '<path d="M3 12h4l2.5-6 4 12 2.5-6H21"/>',
  document: '<path d="M6.5 3.5h7l4 4v13h-11z"/><path d="M13.5 3.5v4h4M9 12.5h6M9 16h6"/>',
});

const stage = h('div', { class: 'stage' });
const navs = {};
const PAGES = {
  over: { titre: 'Tableau de bord', ic: 'accueil', rendre: pageOverview },
  machines: { titre: 'Postes', ic: 'ecran2', rendre: pageMachines },
  alertes: { titre: 'Alertes', ic: 'alerte2', rendre: pageAlertes },
  correctifs: { titre: 'Correctifs', ic: 'bouclier', rendre: async () => (await rmm()).pageCorrectifs() },
  scripts: { titre: 'Scripts', ic: 'code', rendre: async () => (await rmm()).pageScripts() },
  supervision: { titre: 'Supervision', ic: 'pouls', rendre: async () => (await rmm()).pageSupervision() },
  autos: { titre: 'Automatisations', ic: 'terminal', rendre: pageAutos },
  rapports: { titre: 'Rapports', ic: 'document', rendre: async () => (await rmm()).pageRapports() },
  parcs: { titre: 'Parcs', ic: 'immeuble', rendre: pageParcs },
  reglages: { titre: 'Réglages', ic: 'reglages', rendre: pageReglages },
  securite: { titre: 'Sécurité', ic: 'cadenas', rendre: () => pageSecurite(api, { service: SERVICE, confidentialite: '/confidentialite.txt' }) },
  ...(admin ? { comptes: { titre: 'Comptes', ic: 'utilisateurs', rendre: () => pageComptes(api, { service: SERVICE }) } } : {}),
  ...(admin ? { acces: { titre: 'Accès par client', ic: 'cadenas', rendre: async () => (await rmm()).pageAcces() } } : {}),
};
// Correctifs, scripts, supervision, rapports, accès et gestionnaires : chargés
// au premier passage (même version que app.js, pour le cache).
let rmmP = null;
const rmm = () => rmmP ||= import(`/rmm.js${new URL(import.meta.url).search}`)
  .then(x => x.creerRmm({ api, E, admin, peutAgir, aller, ageDe, champParc, cibleTexte }))
  .catch(e => { rmmP = null; throw e; });

const E = { machines: [], alertes: [], patches: [], autos: [], parcs: [], feed: [], interval: 30, mesh: false, courante: null, filtre: 'all', periode: 21 };

function lien(k) {
  const p = PAGES[k];
  // aria-label stable : le badge de compteur ne doit pas polluer le nom du bouton.
  return (navs[k] = h('button', { class: 'nav', type: 'button', title: p.titre, 'aria-label': p.titre, onclick: () => aller(k) }, icone(p.ic), h('span', { text: p.titre })));
}
function groupe(nom, cles) {
  const items = cles.filter(k => PAGES[k]);
  return items.length ? h('div', { class: 'grp' }, h('span', { text: nom }), items.map(lien)) : null;
}
const initiales = moi.identifiant.replace(/@.*/, '').split(/[.\s_-]+/).filter(Boolean).slice(0, 2).map(x => x[0]).join('').toUpperCase() || moi.identifiant.slice(0, 2).toUpperCase();
const ROLES = { admin: 'Administrateur', membre: 'Membre', lecture: 'Lecture seule' };
const railOnline = h('b', { class: 'mono', text: '—' });
const railBar = h('i');
const crumb = h('b', { text: 'Tableau de bord' });
const cloche = h('button', { class: 'ghost nx-cloche', type: 'button', title: 'Alertes', 'aria-label': 'Alertes', onclick: () => aller('alertes') }, icone('alerte2'), h('span', { class: 'nx-point', hidden: true }));
const app = h('div', { class: 'app nx' },
  h('nav', { class: 'rail', 'aria-label': 'Navigation' },
    h('div', { class: 'mark' }, h('span', { class: 'nx-mk' }, logoMarque(16)), h('b', { text: 'NEXARC' }), h('i', { class: 'pulse' })),
    groupe('Général', ['over', 'machines', 'alertes']),
    groupe('Outils', ['correctifs', 'scripts', 'supervision', 'autos', 'rapports']),
    groupe('Organisation', ['parcs']),
    groupe('Système', ['reglages', 'securite', 'comptes', 'acces']),
    h('div', { class: 'railcard' },
      h('div', { class: 'row' }, h('span', { class: 'tronque nx-fort', text: 'Postes en ligne' }), railOnline),
      h('div', { class: 'bar nx-jauge' }, railBar),
      peutAgir ? h('button', { class: 'btn sm plein', type: 'button', onclick: () => dialogueInscription(false) }, icone('plus', 14), 'Ajouter un poste') : null),
    h('div', { class: 'nx-moi' },
      h('span', { class: 'who', text: initiales }),
      h('span', { class: 'nx-moi-t' }, h('b', { class: 'tronque', text: moi.identifiant }), h('small', { text: ROLES[moi.role] || moi.role })),
      h('button', { class: 'ghost', type: 'button', title: 'Se déconnecter', 'aria-label': 'Se déconnecter', onclick: async () => { await api.post('/api/compte/deconnexion'); location.reload(); } }, icone('sortie', 15)))),
  h('div', { class: 'voile-rail', onclick: () => app.classList.remove('menu-ouvert') }),
  h('main', { class: 'main' },
    updates?.bar,
    h('header', { class: 'top' },
      h('button', { class: 'ghost menu', type: 'button', 'aria-label': 'Menu', onclick: () => app.classList.toggle('menu-ouvert') }, icone('menu')),
      h('div', { class: 'nx-crumb' }, h('span', { text: 'NEXARC / ' }), crumb),
      h('button', { class: 'nx-cmd', type: 'button', 'aria-label': 'Rechercher un poste', onclick: () => chercher() }, icone('loupe', 15), h('span', { text: 'Rechercher un poste ou une adresse' }), h('kbd', { text: 'Ctrl K' })),
      h('div', { class: 'topright' },
        h('button', { class: 'ghost nx-cmd-m', type: 'button', 'aria-label': 'Rechercher', onclick: () => chercher() }, icone('loupe')),
        peutAgir ? assistant({ h, api, E, navs, aller }) : null, basculeTheme(), cloche,
        h('div', { class: 'who', title: moi.identifiant, text: initiales }))),
    stage));
document.body.append(app);
// Le menu à gauche, en haut, en bas ou à droite : réglé dans le Hub, ou par chacun (bouton de la barre du haut, appui long sur le menu).
installerDisposition({ rail: app.querySelector('nav.rail') });
window.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !document.querySelector('.voile')) { e.preventDefault(); chercher(); }
});

// Recherche d'un poste (Ctrl K) : nom, adresse, système ou parc ; Entrée ouvre le premier.
function chercher() {
  const precedent = document.activeElement;
  const q = h('input', { class: 'field', type: 'search', placeholder: 'Nom, adresse, système ou parc', 'aria-label': 'Rechercher un poste', autocomplete: 'off' });
  const liste = h('div', { class: 'choix-liste', role: 'listbox', 'aria-label': 'Postes' });
  const fermer = () => { voile.remove(); window.removeEventListener('keydown', clavier, true); precedent?.focus?.(); };
  const clavier = e => {
    if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); fermer(); }
    else if (e.key === 'Enter' && document.activeElement === q) { e.preventDefault(); liste.querySelector('button')?.click(); }
    else if (e.key === 'ArrowDown' && document.activeElement === q) { e.preventDefault(); liste.querySelector('button')?.focus(); }
  };
  const peindre = () => {
    const t = q.value.trim().toLowerCase();
    const trouves = E.machines.filter(m => !t || [m.host, m.ip, m.os, m.site].some(v => String(v || '').toLowerCase().includes(t))).slice(0, 40);
    liste.replaceChildren(...(trouves.length ? trouves.map(m => h('button', { class: 'choix', type: 'button', role: 'option', onclick: () => { fermer(); aller('detail', { ref: m.id }); } },
      h('span', { class: 'itile' }, icone(osIcone(m.oskind), 15)), h('span', { class: 'choix-t' }, h('b', { text: m.host }), h('small', { text: [m.ip, m.os, m.site].filter(Boolean).join(' · ') })), tagEtat(m)))
      : [h('p', { class: 'hint', text: 'Aucun poste ne correspond.' })]));
  };
  q.addEventListener('input', peindre);
  const boite = h('div', { class: 'dialogue choix-parc', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Rechercher un poste' },
    h('div', { class: 'choix-cherche' }, icone('loupe', 15), q), liste);
  const voile = h('div', { class: 'voile', onclick: e => { if (e.target === voile) fermer(); } }, boite);
  peindre();
  document.body.append(voile);
  window.addEventListener('keydown', clavier, true);
  q.focus();
}

// Pages hors du rail : la fiche d'un poste (sous Postes), celle d'un parc (sous Parcs).
const SOUS_PAGES = { detail: { rail: 'machines', rendre: ref => pageDetail(ref) }, parc: { rail: 'parcs', rendre: ref => pageParc(ref) } };
async function aller(k, { ref, plan } = {}) {
  E.plan = plan;
  // Une sous-page ne retombe pas sur le tableau de bord.
  if (!SOUS_PAGES[k] && !PAGES[k]) k = 'over';
  const sous = SOUS_PAGES[k];
  for (const [n, b] of Object.entries(navs)) b.classList.toggle('on', n === (sous ? sous.rail : k));
  app.classList.remove('menu-ouvert');
  crumb.textContent = sous ? PAGES[sous.rail].titre : PAGES[k].titre;
  if (sous) E.courante = ref;
  history.replaceState(null, '', '#' + k + (sous && ref ? '/' + ref : ''));
  stage.replaceChildren(sous ? await sous.rendre(ref) : await PAGES[k].rendre());
  stage.scrollTop = 0;
}

async function rafraichir() {
  try { appliquerEtat(await api.get('/api/state')); } catch { /* 401 → porte */ }
}
function appliquerEtat(st) {
  if (!st) return;
  E.machines = st.machines; E.alertes = st.alertes; E.patches = st.patches; E.autos = st.autos; E.feed = st.feed; E.parcs = st.parcs || [];
  E.mesh = !!st.mesh_enabled; E.priseEnMain = st.prise_en_main !== false; if (st.intervalle) E.interval = st.intervalle;
  const online = E.machines.filter(m => m.online).length, total = E.machines.filter(m => m.source === 'agent').length || 1;
  railOnline.textContent = `${online} / ${E.machines.filter(m => m.source === 'agent').length}`;
  railBar.style.width = Math.round(online / total * 100) + '%';
  for (const k of ['parcs', 'machines', 'alertes', 'correctifs']) if (navs[k]) majCompteur(k);
  cloche.querySelector('.nx-point').hidden = !alertesOuvertes().length;
  // Re-rendu automatique seulement des vues sans saisie en cours (la liste des
  // postes garde son filtre et sa recherche ; la fiche, son onglet).
  const p = location.hash.slice(1).split('/')[0];
  if (['over', 'parcs', 'parc', 'alertes', 'autos'].includes(p)) aller(p, { ref: E.courante });
  // La fiche garde son onglet : seuls ses boutons d'action suivent (agent
  // connecté, écran prêt, machine allumée).
  if (p === 'detail') {
    const m = E.machines.find(x => x.id === E.courante), zone = stage.querySelector('.detailhead .actions');
    if (m && zone) zone.replaceChildren(...actionsDetail(m));
  }
}
const alertesOuvertes = () => E.alertes.filter(a => a.etat !== 'resolue');
function majCompteur(k) {
  const n = { parcs: E.parcs.length, machines: E.machines.length, alertes: alertesOuvertes().length, correctifs: E.patches.length }[k];
  const b = navs[k]?.querySelector('.cnt');
  if (n === undefined) return;
  const el = b || navs[k].appendChild(h('span', { class: 'cnt' }));
  el.textContent = String(n);
  el.classList.toggle('hot', k === 'alertes' && n > 0);
  el.hidden = !n && k !== 'machines';
}

function osIcone(k) { return { srv: 'serveur', lin: 'terminal', mac: 'ecran2', hw: 'serveur' }[k] || 'ecran2'; }
function classeRisque(r) { return r >= 75 ? 'held' : r >= 45 ? 'warn' : ''; }
function tagEtat(m) {
  if (m.source === 'kvm') return h('span', { class: 'tag held' }, h('i', { class: 'd' }), 'matériel');
  if (!m.online) return h('span', { class: 'tag idle' }, h('i', { class: 'd' }), 'hors ligne');
  if (m.risk >= 75) return h('span', { class: 'tag warn' }, h('i', { class: 'd' }), 'en alerte');
  return h('span', { class: 'tag' }, h('i', { class: 'd' }), 'en ligne');
}
function ligneMachine(m, avecOs) {
  // La largeur de la barre est une donnée : posée en CSSOM (jamais en attribut
  // de style, que la politique de contenu interdirait).
  const jauge = h('i');
  jauge.style.width = `${m.risk}%`;
  const tr = h('tr', {},
    h('td', { class: 'principal' }, h('div', { class: 'who-cell' }, h('span', { class: 'itile ' + (m.risk >= 75 ? 'hot' : '') }, icone(osIcone(m.oskind))), h('div', {}, h('b', { text: m.host }), h('small', { text: m.ip })))),
    h('td', { class: 'cache-m dim', text: m.site }),
    avecOs ? h('td', { class: 'cache-l dim', text: m.os }) : null,
    avecOs ? h('td', { class: 'mono cache-l', text: m.online ? m.cpu + '%' : '—' }) : null,
    avecOs ? h('td', { class: 'mono cache-l' + (m.online && m.temp >= 85 ? ' rouge' : ''), text: m.online && m.temp != null ? m.temp + ' °C' : '—' }) : null,
    h('td', { class: 'cache-s' }, h('div', { class: 'risk ' + classeRisque(m.risk) }, h('div', { class: 'rail2' }, jauge), h('b', { text: String(m.risk) }))),
    h('td', {}, tagEtat(m)));
  tr.addEventListener('click', () => aller('detail', { ref: m.id }));
  if (E.plan && (m.risk >= 75 || (m.online && m.temp >= 85))) tr.classList.add('nx-risk-row');
  return tr;
}

// Tableau de bord : ce que dit le parc maintenant (postes, systèmes, alertes,
// tâches, conformité) et ce qui demande la main. Tout vient de /api/state et
// /api/tendances : aucun chiffre n'est inventé, une série vide se dit vide.
const FAMILLES = [
  { cle: 'win', nom: 'Windows', ic: 'fenetres', de: m => m.oskind === 'win' },
  { cle: 'mac', nom: 'macOS', ic: 'portable', de: m => m.oskind === 'mac' },
  { cle: 'lin', nom: 'Linux et serveurs', ic: 'serveur', de: m => m.oskind === 'lin' || m.oskind === 'srv' },
];
const estServeur = m => m.oskind === 'srv' || /server|serveur/i.test(m.os || '');
const nombre = n => Number(n).toLocaleString('fr-FR');
const pct = (a, b) => b ? Math.round(a / b * 1000) / 10 : 0;
let tendances = null, tendancesPeriode = 0, tendancesLu = 0;
async function lireTendances() {
  const jours = Math.max(E.periode, 7);
  if (tendances && tendancesPeriode === jours && Date.now() - tendancesLu < 25000) return tendances;
  try { tendances = await api.get(`/api/tendances?jours=${jours}`); tendancesPeriode = jours; tendancesLu = Date.now(); } catch { tendances = null; }
  return tendances;
}

async function pageOverview() {
  const agents = E.machines.filter(m => m.source === 'agent');
  const online = agents.filter(m => m.online);
  const horsLigne = agents.length - online.length;
  const serveurs = agents.filter(estServeur).length;
  const materiel = E.machines.filter(m => m.source === 'kvm').length;
  const ouvertes = alertesOuvertes();
  const t = await lireTendances();
  return h('div', { class: 'page nx-over' },
    h('section', { class: 'nx-head' },
      h('div', {},
        h('div', { class: 'nx-lbl' }, h('span', { class: 'nx-live' + (online.length ? '' : ' off') }), 'Postes en ligne'),
        h('div', { class: 'nx-big' }, nombre(online.length), h('small', { text: '/' + nombre(agents.length) }),
          agents.length ? h('span', { class: 'nx-delta' + (horsLigne ? ' bad' : ''), text: `${pct(online.length, agents.length)} %` }) : null),
        h('div', { class: 'nx-sub' },
          h('span', {}, icone('ecran2', 14), 'Postes de travail ', h('i', { text: nombre(agents.length - serveurs) })),
          h('span', {}, icone('serveur', 14), 'Serveurs ', h('i', { text: nombre(serveurs) })),
          h('span', {}, icone('horsligne', 14), 'Hors ligne ', h('i', { class: horsLigne ? 'bad' : '', text: nombre(horsLigne) })),
          materiel ? h('span', {}, icone('puce', 14), 'Matériel ', h('i', { text: nombre(materiel) })) : null)),
      peutAgir ? h('div', { class: 'nx-btns' },
        h('button', { class: 'btn nx-p', type: 'button', onclick: () => dialogueInscription(false) }, icone('plus', 15), h('span', { class: 'lab', text: 'Ajouter un poste' })),
        h('button', { class: 'btn', type: 'button', title: 'Lancer une collecte', onclick: async () => { try { appliquerEtat(await api.post('/api/collect')); toast('Collecte lancée.'); } catch (e) { toast(e.message, true); } } }, icone('correctif', 15), h('span', { class: 'lab', text: 'Lancer une collecte' })),
        h('button', { class: 'btn', type: 'button', title: 'Correctifs', onclick: () => aller('correctifs') }, icone('bouclier', 15), h('span', { class: 'lab', text: 'Correctifs' }))) : null),
    h('section', { class: 'nx-r nx-r1' },
      ...FAMILLES.map(f => carteFamille(f, agents.filter(f.de))),
      peutAgir ? h('button', { class: 'nx-add', type: 'button', onclick: () => dialogueInscription(false) },
        h('span', { class: 'nx-plus' }, icone('plus', 16)), h('b', { text: 'Inscrire un poste' }), h('small', { text: 'Installer l\'agent sur Windows, macOS ou Linux' }))
        : h('button', { class: 'nx-add', type: 'button', onclick: () => aller('parcs') }, h('span', { class: 'nx-plus' }, icone('immeuble', 16)), h('b', { text: `${E.parcs.length} parc${E.parcs.length > 1 ? 's' : ''}` }), h('small', { text: 'Voir les parcs' }))),
    h('section', { class: 'nx-r nx-r2' }, carteAlertes(t, ouvertes), carteTaches(t)),
    h('section', { class: 'nx-r nx-r3' }, carteActivite(), carteFlux(agents), carteConformite(agents)),
    h('section', { class: 'nx-r' }, carteAttention(agents)));
}

function enTete(titre, ...droite) { return h('div', { class: 'nx-ch' }, h('h3', { text: titre }), ...droite); }
const lienCarte = (texte, agir) => h('button', { class: 'nx-link', type: 'button', onclick: agir }, texte, icone('fleche', 12));
function barreSplit(a, b, alerte = false) {
  const el = h('div', { class: 'nx-split' }), i1 = h('i'), i2 = h('i', { class: alerte ? 'o' : '' });
  i1.style.flex = String(a); i2.style.flex = String(b);
  el.append(...(a ? [i1] : []), ...(b ? [i2] : []));
  if (!a && !b) el.append(h('i', { class: 'vide' }));
  return el;
}
function carteFamille(f, liste) {
  const en = liste.filter(m => m.online).length, hors = liste.length - en;
  const versions = [...new Set(liste.map(m => (m.os || '').replace(/^(Microsoft |Windows Server |Windows )/, f.cle === 'win' ? (/Server/.test(m.os) ? 'Srv ' : 'Win ') : '').replace(/ LTS$/, '')).filter(Boolean))].slice(0, 2).join(' · ');
  const carte = h('button', { class: 'nx-card nx-os', type: 'button', onclick: () => { E.filtre = 'all'; aller('machines'); } },
    h('div', { class: 't' }, h('span', { class: 'bx' }, icone(f.ic, 15)), h('span', { class: 'tronque', text: f.nom }), versions ? h('span', { class: 'mono tronque', text: versions }) : null),
    h('div', { class: 'v', text: nombre(liste.length) }),
    barreSplit(en, hors, hors > 0),
    h('div', { class: 'd' }, h('span', { text: `${nombre(en)} en ligne` }), h('span', { class: hors ? 'bad' : (liste.length ? 'ok' : ''), text: liste.length ? (hors ? `${nombre(hors)} hors ligne` : 'tous en ligne') : 'aucun' })));
  return carte;
}

// Alertes ouvertes et résolues, jour par jour : courbe, curseur, jours.
function carteAlertes(t, ouvertes) {
  const n = E.periode;
  const o = t ? t.alertes.ouvertes.slice(-n) : [], r = t ? t.alertes.resolues.slice(-n) : [];
  const total = o.reduce((a, b) => a + b, 0), res = r.reduce((a, b) => a + b, 0);
  const debut = t ? t.debut + (t.jours - n) * 86400 : 0;
  const seg = h('div', { class: 'nx-seg', role: 'tablist', 'aria-label': 'Période' }, [7, 21, 90].map(j => h('button', { type: 'button', role: 'tab', 'aria-selected': String(j === n), class: j === n ? 'on' : '', text: `${j} j`, onclick: () => { E.periode = j; aller('over'); } })));
  const zone = h('div', { class: 'nx-lc' });
  const jours = h('div', { class: 'nx-days' });
  const carte = h('div', { class: 'nx-card' },
    enTete('Alertes ouvertes et résolues', seg),
    h('div', { class: 'nx-ch nx-ch2' },
      h('div', { class: 'nx-fig' }, nombre(total), h('small', {}, `alerte${total > 1 ? 's' : ''} · `, h('span', { class: 'ok', text: total ? `${Math.min(100, pct(res, total))} % résolues` : `${ouvertes.length} ouverte${ouvertes.length > 1 ? 's' : ''}` }))),
      h('div', { class: 'nx-leg' }, h('span', {}, h('i', { class: 'a' }), 'Ouvertes'), h('span', {}, h('i'), 'Résolues'))),
    zone, n <= 21 ? jours : null);
  if (!t) { zone.append(h('p', { class: 'vide', text: 'Historique indisponible.' })); return carte; }
  const dateDe = i => new Date((debut + i * 86400) * 1000);
  const libelle = i => dateDe(i).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  let sel = o.length - 1;
  const dessiner = () => {
    const W = zone.clientWidth, H = zone.clientHeight;
    if (!W || !H) return;
    const PL = 28, PB = 24, PT = 8, N = o.length;
    const max = Math.max(4, ...o, ...r), pas = Math.ceil(max / 4);
    const haut = pas * 4;
    const X = i => PL + i * (W - PL - 8) / Math.max(1, N - 1), Y = v => PT + (H - PT - PB) * (1 - v / haut);
    const el = (tag, attrs, ...enf) => { const e = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); e.append(...enf); return e; };
    const courbe = a => {
      const p = a.map((v, i) => [X(i), Y(v)]), k = p.length, d = [], m = [];
      if (k === 1) return `M${p[0][0]},${p[0][1]}`;
      for (let i = 0; i < k - 1; i++) d.push((p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0]));
      m[0] = d[0]; m[k - 1] = d[k - 2]; for (let i = 1; i < k - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
      let s2 = `M${p[0][0]},${p[0][1]}`;
      for (let i = 0; i < k - 1; i++) { const hh = (p[i + 1][0] - p[i][0]) / 3; s2 += `C${p[i][0] + hh},${p[i][1] + m[i] * hh} ${p[i + 1][0] - hh},${p[i + 1][1] - m[i + 1] * hh} ${p[i + 1][0]},${p[i + 1][1]}`; }
      return s2;
    };
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Alertes sur ${N} jours : ${total} ouvertes, ${res} résolues` });
    const grad = el('linearGradient', { id: 'nx-ga', x1: 0, y1: 0, x2: 0, y2: 1 }, el('stop', { offset: 0, class: 'nx-ga0' }), el('stop', { offset: 1, class: 'nx-ga1' }));
    svg.append(el('defs', {}, grad));
    for (let v = 0; v <= haut; v += pas) svg.append(el('line', { x1: PL, x2: W, y1: Y(v), y2: Y(v), class: v ? 'nx-grille' : 'nx-axe' }), el('text', { x: 0, y: Y(v) + 4, class: 'nx-tx mono' }, String(v)));
    const reperes = [...new Set([0, Math.round((N - 1) / 3), Math.round(2 * (N - 1) / 3), N - 1])];
    for (const i of reperes) svg.append(el('text', { x: X(i), y: H - 4, class: 'nx-tx', 'text-anchor': i === 0 ? 'start' : i === N - 1 ? 'end' : 'middle' }, libelle(i)));
    const po = courbe(o);
    svg.append(el('path', { d: `${po}L${X(N - 1)},${Y(0)}L${X(0)},${Y(0)}Z`, class: 'nx-aire' }), el('path', { d: courbe(r), class: 'nx-l2' }), el('path', { d: po, class: 'nx-l1' }));
    const cur = el('g', {});
    const tip = h('div', { class: 'nx-tip' });
    const choisir = i => {
      cur.replaceChildren(el('line', { x1: X(i), x2: X(i), y1: PT, y2: Y(0), class: 'nx-cur' }),
        el('circle', { cx: X(i), cy: Y(r[i]), r: 4, class: 'nx-p2' }), el('circle', { cx: X(i), cy: Y(o[i]), r: 8, class: 'nx-halo' }), el('circle', { cx: X(i), cy: Y(o[i]), r: 4, class: 'nx-p1' }));
      tip.replaceChildren(dateDe(i).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }),
        h('div', { class: 'r' }, h('i', { class: 'a' }), 'Ouvertes', h('b', { text: String(o[i]) })), h('div', { class: 'r' }, h('i'), 'Résolues', h('b', { text: String(r[i]) })));
      const ty = Math.min(Y(o[i]), Y(r[i])), dessous = ty < 76;
      tip.style.left = Math.max(80, Math.min(W - 80, X(i))) + 'px';
      tip.style.top = (dessous ? Math.max(Y(o[i]), Y(r[i])) : ty) + 'px';
      tip.classList.toggle('dessous', dessous);
      [...jours.children].forEach((b, k) => b.classList.toggle('on', k === i));
    };
    const proche = e => { const b = svg.getBoundingClientRect(); return Math.max(0, Math.min(N - 1, Math.round((e.clientX - b.left - PL) / ((W - PL - 8) / Math.max(1, N - 1))))); };
    const cible = el('rect', { x: PL, y: 0, width: Math.max(0, W - PL), height: H, class: 'nx-hit' });
    cible.addEventListener('pointermove', e => choisir(proche(e)));
    cible.addEventListener('pointerdown', e => { sel = proche(e); choisir(sel); });
    svg.addEventListener('pointerleave', () => choisir(sel));
    svg.append(cur, cible);
    zone.replaceChildren(svg, tip);
    choisir(sel);
  };
  for (let i = 0; i < o.length && n <= 21; i++) jours.append(h('button', { type: 'button', title: libelle(i), text: String(dateDe(i).getDate()), onclick: () => { sel = i; dessiner(); } }));
  new ResizeObserver(() => dessiner()).observe(zone);
  return carte;
}

// Tâches exécutées par les agents sur les sept derniers jours.
function carteTaches(t) {
  const f = t ? t.taches.faites.slice(-7) : [], e = t ? t.taches.echecs.slice(-7) : [];
  const parJour = f.map((v, i) => v + e[i]);
  const total = parJour.reduce((a, b) => a + b, 0), echecs = e.reduce((a, b) => a + b, 0);
  const max = Math.max(1, ...parJour);
  const debut = t ? t.debut + (t.jours - 7) * 86400 : 0;
  const barres = h('div', { class: 'nx-bars' });
  parJour.forEach((v, i) => {
    const fill = h('div', { class: 'fill' + (e[i] ? ' echec' : '') });
    fill.style.height = (v ? Math.max(4, v / max * 100) : 0) + '%';
    fill.style.setProperty('--i', i);
    const jour = new Date((debut + i * 86400) * 1000);
    const b = h('button', { class: 'nx-bar' + (i === parJour.length - 1 ? ' on' : ''), type: 'button', title: `${jour.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })} : ${v} tâche${v > 1 ? 's' : ''}${e[i] ? `, ${e[i]} en échec` : ''}`,
      onclick: () => { barres.querySelectorAll('.nx-bar').forEach(x => x.classList.toggle('on', x === b)); } },
    h('span', { class: 'val mono', text: String(v) }), h('div', { class: 'trk' }, fill), h('span', { class: 'dn', text: jour.toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', '') }));
    barres.append(b);
  });
  return h('div', { class: 'nx-card nx-pb' },
    enTete('Tâches exécutées', lienCarte('7 derniers jours', () => aller('autos'))),
    h('div', { class: 'nx-fig' }, nombre(total), h('small', { text: `tâche${total > 1 ? 's' : ''}` })),
    t ? barres : h('p', { class: 'vide', text: 'Historique indisponible.' }),
    h('div', { class: 'nx-kv' },
      h('div', {}, 'Réussite', h('b', { text: total ? `${pct(total - echecs, total)} %` : '—' })),
      h('div', {}, 'Échecs', h('b', { class: echecs ? 'bad' : '', text: nombre(echecs) })),
      h('div', {}, 'En attente', h('b', { text: t ? nombre(t.attente) : '—' }))));
}

function carteActivite() {
  return h('div', { class: 'nx-card' }, enTete('Activité récente', lienCarte('Alertes', () => aller('alertes'))), carteFeed());
}

// Le parc par système, vers son état de mise à jour (flux proportionnels).
function carteFlux(agents) {
  const etats = [
    { nom: 'À jour', de: m => m.online && !m.updates_n, cls: 'e0' },
    { nom: 'À mettre à jour', de: m => m.online && m.updates_n > 0, cls: 'e1' },
    { nom: 'Hors ligne', de: m => !m.online, cls: 'e2' },
  ];
  const src = FAMILLES.map(f => ({ ...f, liste: agents.filter(f.de) })).filter(f => f.liste.length);
  const aJour = agents.filter(etats[0].de).length;
  const carte = h('div', { class: 'nx-card' }, enTete('Parc par système et mise à jour', lienCarte('Correctifs', () => aller('correctifs'))),
    h('div', { class: 'nx-fig' }, agents.length ? `${pct(aJour, agents.length)} %` : '—', h('small', { text: 'à jour et en ligne' })));
  if (!agents.length) { carte.append(h('p', { class: 'vide', text: 'Aucun poste inscrit.' })); return carte; }
  const el = (tag, attrs, ...enf) => { const e = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); e.append(...enf); return e; };
  // Dessiné à la largeur réelle de la carte : le texte garde sa taille.
  const zone = h('div', { class: 'nx-flowz' });
  const dessiner = W => {
    const H = 208, G = 8, nw = W < 480 ? 84 : 112, x1 = nw, x2 = W - nw, minH = 30, tot = agents.length;
    const L = src.map(f => etats.map(e => f.liste.filter(e.de).length));
    const dst = etats.map((e, k) => ({ ...e, v: L.reduce((a, l) => a + l[k], 0) })).filter(d => d.v);
    const Ld = L.map(l => etats.map((e, k) => l[k]).filter((_, k) => dst.some(d => d.nom === etats[k].nom)));
    const espaceG = H - G * (src.length - 1), espaceD = H - G * (dst.length - 1);
    const hg = src.map(f => Math.max(minH, f.liste.length / tot * espaceG));
    const sg = espaceG / hg.reduce((a, b) => a + b, 0);
    let y = 0; const ln = src.map((f, i) => { const o = { n: f.nom, v: f.liste.length, y, h: hg[i] * sg, off: 0 }; y += o.h + G; return o; });
    const hd = dst.map(d => Math.max(minH, d.v / tot * espaceD));
    const sd = espaceD / hd.reduce((a, b) => a + b, 0);
    y = 0; const rn = dst.map((d, k) => { const o = { ...d, y, h: hd[k] * sd, off: 0 }; y += o.h + G; return o; });
    const svg = el('svg', { class: 'nx-flow', viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': 'Postes par système et par état de mise à jour' });
    Ld.forEach((row, i) => row.forEach((v, k) => {
      if (!v) return;
      const a = ln[i], b = rn[k], ha = v / a.v * a.h, hb = v / b.v * b.h;
      const y0 = a.y + a.off, y1 = b.y + b.off; a.off += ha; b.off += hb;
      const mx = (x1 + x2) / 2;
      svg.append(el('path', { d: `M${x1},${y0}C${mx},${y0} ${mx},${y1} ${x2},${y1}L${x2},${y1 + hb}C${mx},${y1 + hb} ${mx},${y0 + ha} ${x1},${y0 + ha}Z`, class: 'nx-lien ' + b.cls }, el('title', {}, `${a.n} → ${b.nom} : ${v}`)));
    }));
    for (const a of ln) svg.append(el('rect', { x: 0, y: a.y, width: nw, height: a.h, rx: 10, class: 'nx-noeud' }),
      el('text', { x: 12, y: a.y + Math.min(20, a.h / 2 + 4), class: 'nx-n1' }, a.n.replace(' et serveurs', '')),
      a.h > 44 ? el('text', { x: 12, y: a.y + 37, class: 'nx-n2' }, nombre(a.v)) : el('text', { x: nw - 10, y: a.y + a.h / 2 + 4, class: 'nx-n2 petit', 'text-anchor': 'end' }, nombre(a.v)));
    for (const b of rn) svg.append(el('rect', { x: x2, y: b.y, width: nw, height: b.h, rx: 10, class: 'nx-noeud ' + b.cls }),
      b.h > 44 ? el('text', { x: x2 + 12, y: b.y + 20, class: 'nx-n1 ' + b.cls }, b.nom) : el('text', { x: x2 + 10, y: b.y + b.h / 2 + 4, class: 'nx-n1 ' + b.cls }, b.nom.replace('À mettre à jour', 'En attente')),
      b.h > 44 ? el('text', { x: x2 + 12, y: b.y + 37, class: 'nx-n2 ' + b.cls }, nombre(b.v)) : el('text', { x: W - 10, y: b.y + b.h / 2 + 4, class: 'nx-n2 petit ' + b.cls, 'text-anchor': 'end' }, nombre(b.v)));
  zone.replaceChildren(svg);
  };
  let derniere = 0;
  new ResizeObserver(([e]) => { const W = Math.round(e.contentRect.width); if (W > 200 && W !== derniere) { derniere = W; dessiner(W); } }).observe(zone);
  carte.append(zone);
  return carte;
}

// Conformité par parc : pour chaque contrôle, la part des postes qui le passent.
const CONTROLES = [
  { nom: 'En ligne', court: 'Ligne', ok: m => m.online },
  { nom: 'Antivirus actif', court: 'AV', ok: m => /actif|à jour|ok/i.test(m.av || '') && !/obsol|inactif/i.test(m.av || ''), connu: m => m.av && m.av !== 'inconnu' },
  { nom: 'Pare-feu actif', court: 'FW', ok: m => /actif|ok/i.test(m.fw || '') && !/inactif/i.test(m.fw || ''), connu: m => m.fw && m.fw !== 'inconnu' },
  { nom: 'Disque chiffré', court: 'Chiff.', ok: m => /actif|chiffr/i.test(m.enc || '') && !/non/i.test(m.enc || ''), connu: m => m.enc && m.enc !== 'inconnu' },
  { nom: 'Sans mise à jour en attente', court: 'MàJ', ok: m => !m.updates_n },
  { nom: 'Disque sous 90 %', court: 'Disque', ok: m => m.disk < 90 },
  { nom: 'Risque sous 45', court: 'Risque', ok: m => m.risk < 45 },
];
function carteConformite(agents) {
  const parcs = E.parcs.filter(p => agents.some(m => memeParc(m, p)));
  let ok = 0, n = 0;
  const grille = h('div', { class: 'nx-heat' }, h('span'), CONTROLES.map(c => h('em', { title: c.nom, text: c.court })));
  grille.style.setProperty('--cols', CONTROLES.length);
  for (const p of parcs) {
    const siens = agents.filter(m => memeParc(m, p));
    grille.append(h('span', { class: 'tronque', title: p.nom, text: p.nom }));
    for (const c of CONTROLES) {
      const evalues = c.connu ? siens.filter(c.connu) : siens;
      const bons = evalues.filter(c.ok).length;
      ok += bons; n += evalues.length;
      const v = evalues.length ? Math.round(bons / evalues.length * 100) : null;
      const niveau = v === null ? 'na' : v < 85 ? 'bas' : v < 89 ? 'n1' : v < 93 ? 'n2' : v < 96 ? 'n3' : v < 99 ? 'n4' : 'n5';
      grille.append(h('i', { class: niveau, title: `${p.nom} · ${c.nom} : ${v === null ? 'non mesuré' : v + ' %'}${evalues.length ? ` (${bons}/${evalues.length})` : ''}` }));
    }
  }
  const total = n ? pct(ok, n) : null;
  return h('div', { class: 'nx-card nx-heatc' },
    enTete('Conformité par parc', h('span', { class: 'mono nx-note ' + (total !== null && total < 85 ? 'bad' : ''), text: `${CONTROLES.length} contrôles` })),
    h('div', { class: 'nx-fig' }, total === null ? '—' : `${total} %`, h('small', { text: `${parcs.length} parc${parcs.length > 1 ? 's' : ''}` })),
    parcs.length ? grille : h('p', { class: 'vide', text: 'Aucun poste inscrit.' }),
    h('div', { class: 'nx-scale' }, 'Sous 85 %', h('i', { class: 'bas' }), h('span', { class: 'esp' }), '85', ['n1', 'n2', 'n3', 'n4', 'n5'].map(c => h('i', { class: c })), '100'));
}

// Ce qui demande la main : hors ligne, disque plein, charge, alerte ouverte.
function raisonAttention(m) {
  const a = alertesOuvertes().filter(x => x.machine?.id === m.id);
  if (m.source === 'agent' && !m.online) return { cls: 'bad', txt: 'Hors ligne', poids: 3 };
  if (m.disk >= 90) return { cls: 'bad', txt: 'Disque presque plein', poids: 3 };
  if (a.some(x => x.sev === 'crit')) return { cls: 'bad', txt: a.find(x => x.sev === 'crit').txt.replace(/\.$/, ''), poids: 3 };
  if (m.cpu >= 85) return { cls: 'warn', txt: 'Processeur saturé', poids: 2 };
  if (m.updates_n > 0) return { cls: 'warn', txt: `${m.updates_n} mise${m.updates_n > 1 ? 's' : ''} à jour en attente`, poids: 1 };
  if (a.length) return { cls: 'warn', txt: a[0].txt.replace(/\.$/, ''), poids: 1 };
  if (m.risk >= 45) return { cls: 'warn', txt: `Risque ${m.risk}`, poids: 1 };
  return null;
}
function jaugeCellule(v, actif) {
  const u = h('u'); u.style.width = Math.max(0, Math.min(100, v)) + '%';
  return h('span', { class: 'nx-gauge' + (v > 85 ? ' hot' : '') }, h('i', {}, u), actif ? `${v} %` : '—');
}
function carteAttention(agents) {
  const liste = agents.map(m => ({ m, r: raisonAttention(m) })).filter(x => x.r).sort((a, b) => b.r.poids - a.r.poids || b.m.risk - a.m.risk);
  const corps = h('tbody', {}, liste.slice(0, 5).map(({ m, r }) => {
    const action = !peutAgir ? null : !m.online && (m.wol || m.redfish) ? ['Réveiller', () => reveiller(m)] : ['Ouvrir', () => aller('detail', { ref: m.id })];
    const tr = h('tr', {},
      h('td', { class: 'c-dev' }, h('div', { class: 'nx-dev' }, h('span', { class: 'bx' }, icone(osIcone(m.oskind), 15)), h('div', {}, h('b', { class: 'mono', text: m.host }), h('small', { text: m.os || m.ip })))),
      h('td', { class: 'c-site dim', text: m.site }),
      h('td', { class: 'c-cpu' }, jaugeCellule(m.cpu, m.online)),
      h('td', { class: 'c-disk' }, jaugeCellule(m.disk, true)),
      h('td', { class: 'c-seen dim mono', text: m.online ? 'maintenant' : ageDe(m.seen).replace('il y a ', '') }),
      h('td', { class: 'c-st' }, h('span', { class: 'nx-tag ' + r.cls, text: r.txt })),
      h('td', { class: 'c-act' }, action ? h('button', { class: 'nx-act', type: 'button', text: action[0], onclick: e => { e.stopPropagation(); action[1](); } }) : null));
    tr.addEventListener('click', () => aller('detail', { ref: m.id }));
    return tr;
  }));
  return h('div', { class: 'nx-card' },
    enTete('À surveiller', lienCarte(liste.length ? `Les ${liste.length} postes` : 'Tous les postes', () => aller('machines'))),
    liste.length ? h('table', { class: 'nx-tbl' },
      h('thead', {}, h('tr', {}, ['Poste', 'Parc', 'CPU', 'Disque', 'Vu', 'État', ''].map((t2, i) => h('th', { class: ['', 'c-site', '', '', 'c-seen', '', ''][i], text: t2 })))), corps)
      : h('p', { class: 'vide', text: 'Rien à signaler : tous les postes vont bien.' }));
}

const feedBox = h('div', { class: 'nx-list' });
function carteFeed() {
  peindreFeed();
  return feedBox;
}
function peindreFeed() {
  feedBox.replaceChildren(...(E.feed.length ? E.feed.slice(0, 5).map(ligneFeed) : [h('p', { class: 'vide', text: 'Rien pour l\'instant.' })]));
}
function ligneFeed(f) {
  // Texte simple, jamais d'innerHTML : le DOM se construit avec h().
  const genre = /alerte ouverte|hors ligne|échec|refus/i.test(f.html) ? ['bad', 'alerte'] : /résolue|rétabli|terminé|inscrit/i.test(f.html) ? ['ok', 'verifie'] : /tâche|commande|script/i.test(f.html) ? ['warn', 'terminal'] : ['', 'jauge'];
  const [titre, ...reste] = f.html.split(' : ');
  return h('div', { class: 'nx-it' }, h('div', { class: 'nx-ic' }, icone(genre[1], 15), h('span', { class: 'st ' + genre[0] })),
    h('div', { class: 'tx' }, h('b', { title: f.html, text: titre }), h('small', { text: reste.join(' : ') || f.ip || '' })),
    h('em', { class: 'mono', text: ageDe(f.cree).replace('il y a ', '') }));
}

// Les postes d'une liste en tableau : la même ligne partout (Postes, un parc).
function tableauPostes(list, vide = 'Aucun poste.') {
  return h('div', { class: 'tw' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', { text: 'Poste' }), h('th', { class: 'cache-m', text: 'Parc' }), h('th', { class: 'cache-l', text: 'Système' }), h('th', { class: 'cache-l', text: 'CPU' }), h('th', { class: 'cache-l', text: 'Temp.' }), h('th', { class: 'cache-s', text: 'Risque' }), h('th', { text: 'État' }))),
    h('tbody', {}, list.length ? list.slice().sort((a, b) => b.risk - a.risk).map(m => ligneMachine(m, true)) : h('tr', {}, h('td', { colspan: 6, class: 'vide', text: vide })))));
}

const memeParc = (m, p) => m.site.toLowerCase() === p.nom.toLowerCase();
async function pageParcs() {
  const q = h('input', { class: 'field fld-sm', type: 'search', placeholder: 'Chercher un parc' });
  const corps = h('tbody', {});
  const peindre = () => {
    const t = q.value.toLowerCase().trim();
    const list = E.parcs.filter(p => !t || p.nom.toLowerCase().includes(t));
    corps.replaceChildren(...(list.length ? list.map(p => {
      const tr = h('tr', {},
        h('td', { class: 'principal' }, h('div', { class: 'who-cell' }, h('span', { class: 'itile' }, icone('dossier')), h('div', {}, h('b', { text: p.nom }), h('small', { text: `${p.postes} poste${p.postes > 1 ? 's' : ''}` })))),
        h('td', { class: 'mono', text: `${p.en_ligne} / ${p.postes}` }),
        h('td', { class: 'cache-s' }, p.en_alerte ? h('span', { class: 'tag warn' }, h('i', { class: 'd' }), `${p.en_alerte} en alerte`) : h('span', { class: 'dim', text: '—' })));
      tr.addEventListener('click', () => aller('parc', { ref: p.id }));
      return tr;
    }) : [h('tr', {}, h('td', { colspan: 3, class: 'vide', text: t ? 'Aucun parc à ce nom.' : 'Aucun parc.' }))]));
  };
  q.addEventListener('input', peindre);
  peindre();
  return h('div', { class: 'page' },
    h('div', { class: 'headrow' }, h('div', {}, h('h1', { class: 'title', text: 'Parcs' }), h('p', { class: 'lede', text: 'Chaque parc regroupe des postes : un site, un client, un VLAN. Ouvre un parc pour y ajouter un poste.' })),
      h('div', { class: 'actions' }, peutAgir ? h('button', { class: 'btn solid', type: 'button', onclick: async () => { const p = await creerParc(); if (p) aller('parc', { ref: p.id }); } }, icone('plus', 15), 'Créer un parc') : null)),
    h('div', { class: 'card' }, h('div', { class: 'pad rowline' }, q),
      h('div', { class: 'tw' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', { text: 'Parc' }), h('th', { text: 'En ligne' }), h('th', { class: 'cache-s', text: 'Alertes' }))), corps))));
}

async function pageParc(ref) {
  const p = E.parcs.find(x => x.id === ref);
  if (!p) { setTimeout(() => aller('parcs'), 0); return h('div', { class: 'page' }, h('p', { class: 'vide', text: 'Parc introuvable.' })); }
  const postes = E.machines.filter(m => memeParc(m, p));
  const sur = fn => async () => { try { await fn(); } catch (e) { toast(e.message, true); } };
  const renommer = sur(async () => {
    const champ = h('input', { class: 'field', maxlength: 40, value: p.nom, 'aria-label': 'Nom du parc' });
    const err = h('p', { class: 'erreur', role: 'alert' });
    await dialogue({ titre: 'Renommer le parc', texte: 'Ses postes et les automatisations qui le visent suivent le nouveau nom.', contenu: [champ, err],
      boutons: [{ texte: 'Annuler', classe: 'flat', valeur: false }, { texte: 'Renommer', classe: 'solid', agir: async () => {
        try { appliquerEtat(await api.patch(`/api/parcs/${p.id}`, { nom: champ.value.trim() })); toast('Parc renommé.'); aller('parc', { ref: p.id }); return true; } catch (e) { err.textContent = e.message; return false; }
      } }] });
  });
  const supprimer = sur(async () => {
    if (!await confirmer(`Supprimer le parc « ${p.nom} » ?`, 'Seul un parc vide se supprime.', { danger: true, oui: 'Supprimer' })) return;
    appliquerEtat(await api.del(`/api/parcs/${p.id}`)); toast('Parc supprimé.'); aller('parcs');
  });
  return h('div', { class: 'page' },
    h('button', { class: 'btn flat mb12', type: 'button', onclick: () => aller('parcs') }, icone('retour', 15), 'Retour aux parcs'),
    h('div', { class: 'headrow' }, h('div', {}, h('h1', { class: 'title', text: p.nom }), h('p', { class: 'lede', text: `${p.postes} poste${p.postes > 1 ? 's' : ''} · ${p.en_ligne} en ligne${p.en_alerte ? ` · ${p.en_alerte} en alerte` : ''}` })),
      h('div', { class: 'actions' },
        // Écran étroit : renommer et supprimer passent dans une feuille d'actions.
        admin ? h('button', { class: 'btn cache-s', type: 'button', onclick: renommer }, 'Renommer') : null,
        admin && !p.postes ? h('button', { class: 'btn danger cache-s', type: 'button', onclick: supprimer }, 'Supprimer') : null,
        admin ? h('button', { class: 'btn seul-s', type: 'button', 'aria-label': 'Actions du parc', onclick: () => feuille(p.nom, [{ texte: 'Renommer', agir: renommer }, ...(p.postes ? [] : [{ texte: 'Supprimer', danger: true, agir: supprimer }])]) }, icone('actions', 16)) : null,
        peutAgir ? h('button', { class: 'btn solid', type: 'button', onclick: () => dialogueInscription(false, { parc: p.nom }) }, icone('plus', 15), 'Ajouter un poste') : null)),
    h('div', { class: 'card' }, tableauPostes(postes, 'Aucun poste dans ce parc : « Ajouter un poste » l’y range directement.')));
}

// Créer un parc : son nom, puis il rejoint la liste. Rend le parc créé.
async function creerParc(nomPropose = '') {
  const champ = h('input', { class: 'field', maxlength: 40, value: nomPropose, placeholder: 'Nom du parc (ex. Bureau, Client Dupuis, VLAN 20)', 'aria-label': 'Nom du parc' });
  const err = h('p', { class: 'erreur', role: 'alert' });
  let cree = null;
  await dialogue({ titre: 'Créer un parc', contenu: [champ, err],
    boutons: [{ texte: 'Annuler', classe: 'flat', valeur: false }, { texte: 'Créer', classe: 'solid', agir: async () => {
      try { const r = await api.post('/api/parcs', { nom: champ.value.trim() }); appliquerEtat(r); cree = E.parcs.find(x => x.id === r.parc) || null; toast('Parc créé.'); return true; } catch (e) { err.textContent = e.message; return false; }
    } }] });
  return cree;
}

// Choisir un parc : une fenêtre avec une recherche, la liste filtrée au fil
// de la frappe, et la création d'un parc au nom tapé s'il n'existe pas. Rend
// le nom choisi, ou null. Échap ne ferme qu'elle, pas le dialogue en dessous.
function choisirParc({ actuel = '' } = {}) {
  return new Promise(resolve => {
    const precedent = document.activeElement;
    const q = h('input', { class: 'field', type: 'search', placeholder: 'Chercher ou créer un parc', 'aria-label': 'Chercher un parc', autocomplete: 'off' });
    const liste = h('div', { class: 'choix-liste', role: 'listbox', 'aria-label': 'Parcs' });
    const fermer = v => { voile.remove(); window.removeEventListener('keydown', clavier, true); precedent?.focus?.(); resolve(v); };
    const clavier = e => {
      if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); fermer(null); }
      else if (e.key === 'Enter' && document.activeElement === q) { e.stopPropagation(); e.preventDefault(); liste.querySelector('button')?.click(); }
      else if (e.key === 'ArrowDown' && document.activeElement === q) { e.preventDefault(); liste.querySelector('button')?.focus(); }
    };
    const ligne = (ic, titre, sous, agir, on = false) => h('button', { class: 'choix' + (on ? ' on' : ''), type: 'button', role: 'option', 'aria-selected': on ? 'true' : 'false', onclick: agir },
      h('span', { class: 'itile' }, icone(ic, 15)), h('span', { class: 'choix-t' }, h('b', { text: titre }), h('small', { text: sous })), on ? icone('verifie', 15) : null);
    const peindre = () => {
      const t = q.value.trim(), tl = t.toLowerCase();
      const trouves = E.parcs.filter(p => !tl || p.nom.toLowerCase().includes(tl));
      const exact = E.parcs.some(p => p.nom.toLowerCase() === tl);
      liste.replaceChildren(...[
        ...trouves.map(p => ligne('dossier', p.nom, `${p.postes} poste${p.postes > 1 ? 's' : ''}`, () => fermer(p.nom), p.nom.toLowerCase() === actuel.toLowerCase())),
        t && !exact && peutAgir ? ligne('plus', `Créer « ${t} »`, 'nouveau parc', async () => {
          try { const r = await api.post('/api/parcs', { nom: t }); appliquerEtat(r); fermer(E.parcs.find(x => x.id === r.parc)?.nom || t); } catch (e) { toast(e.message, true); }
        }) : null,
        !trouves.length && !(t && peutAgir) ? h('p', { class: 'hint', text: 'Aucun parc.' }) : null,
      ].filter(Boolean));
    };
    q.addEventListener('input', peindre);
    const boite = h('div', { class: 'dialogue choix-parc', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Choisir un parc' },
      h('h3', { text: 'Choisir un parc' }), h('div', { class: 'choix-cherche mt10' }, icone('loupe', 15), q), liste,
      h('div', { class: 'pied' }, h('button', { class: 'btn flat', type: 'button', text: 'Annuler', onclick: () => fermer(null) })));
    const voile = h('div', { class: 'voile', onclick: e => { if (e.target === voile) fermer(null); } }, boite);
    peindre();
    document.body.append(voile);
    window.addEventListener('keydown', clavier, true);
    q.focus();
  });
}
// Le champ « Parc » d'un formulaire : le nom choisi et le bouton qui ouvre le choix.
function champParc(depart, { surChange = () => {} } = {}) {
  let valeur = depart;
  const nom = h('b', { class: 'tronque', text: valeur });
  const bouton = h('button', { class: 'field champ-parc', type: 'button', 'aria-label': 'Choisir le parc', onclick: async () => {
    const v = await choisirParc({ actuel: valeur });
    if (v && v !== valeur) { valeur = v; nom.textContent = v; surChange(v); }
  } }, icone('dossier', 15), nom, h('span', { class: 'champ-parc-c', text: 'Changer' }));
  return { el: bouton, valeur: () => valeur };
}

async function pageMachines() {
  let plan = E.plan;
  const reset = h('button', { type: 'button', class: 'btn sm nx-reset', text: plan ? description(plan) + ' ×' : '', hidden: !plan,
    onclick: () => { E.filtre = 'all'; aller('machines'); } });
  const filtres = [['all', 'Tous'], ['online', 'En ligne'], ['offline', 'Hors ligne'], ['warn', 'En alerte']];
  const chips = h('div', { class: 'views' });
  const corps = h('tbody', {});
  const compte = h('span', { class: 'grow dim' });
  const q = h('input', { class: 'field fld-sm', type: 'search', placeholder: 'Chercher un poste, une IP, un parc' });
  const peindre = () => {
    let list = selection(E.machines, plan);
    if (E.filtre === 'online') list = list.filter(m => m.online);
    else if (E.filtre === 'offline') list = list.filter(m => !m.online);
    else if (E.filtre === 'warn') list = list.filter(m => m.risk >= 75);
    const t = q.value.toLowerCase().trim();
    if (t) list = list.filter(m => m.host.toLowerCase().includes(t) || (m.ip || '').includes(t) || m.site.toLowerCase().includes(t));
    if (!plan) list.sort((a, b) => b.risk - a.risk);
    corps.replaceChildren(...(list.length ? list.map(m => ligneMachine(m, true)) : [h('tr', {}, h('td', { colspan: 6, class: 'vide', text: 'Aucun poste.' }))]));
    compte.textContent = `${list.length} poste${list.length > 1 ? 's' : ''}`;
  };
  chips.replaceChildren(...filtres.map(([k, l]) => h('button', { class: 'view' + (E.filtre === k ? ' on' : ''), type: 'button', text: l, onclick: () => { E.filtre = k; [...chips.children].forEach(c => c.classList.toggle('on', c.textContent === l)); peindre(); } })));
  if (plan) chips.addEventListener('click', e => { if (e.target.closest('button')) { plan = E.plan = null; reset.hidden = true; } }, true);
  q.addEventListener('input', peindre);
  peindre();
  return h('div', { class: 'page' },
    h('div', { class: 'headrow' }, h('div', {}, h('h1', { class: 'title', text: 'Postes' }), h('p', { class: 'lede', text: 'Chaque poste exécute l\'agent NEXARC et remonte son état.' })),
      h('div', { class: 'actions' },
        // Les agents dont le code diffère de celui que NEXARC distribue (ou d'avant le canal).
        admin && aMettreAJour().length ? h('button', { class: 'btn', type: 'button', onclick: () => majAgents() }, icone('correctif', 15), `Mettre à jour les agents (${aMettreAJour().length})`) : null,
        peutAgir ? h('button', { class: 'btn solid', type: 'button', onclick: () => dialogueInscription(false) }, icone('plus', 15), 'Ajouter un poste') : null)),
    h('div', { class: 'card' }, reset, h('div', { class: 'pad rowline' }, chips, q, compte),
      h('div', { class: 'tw' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', { text: 'Poste' }), h('th', { class: 'cache-m', text: 'Parc' }), h('th', { class: 'cache-l', text: 'Système' }), h('th', { class: 'cache-l', text: 'CPU' }), h('th', { class: 'cache-l', text: 'Temp.' }), h('th', { class: 'cache-s', text: 'Risque' }), h('th', { text: 'État' }))), corps))));
}

const LIBELLES_REGLES = {
  'hors-ligne': 'Hors ligne', antivirus: 'Antivirus', 'pare-feu': 'Pare-feu', chiffrement: 'Chiffrement',
  correctifs: 'Correctifs de sécurité', disque: 'Disque', risque: 'Score de risque',
};
function tagGravite(sev) {
  return h('span', { class: 'tag ' + (sev === 'crit' ? 'held' : sev === 'warn' ? 'warn' : '') }, h('i', { class: 'd' }), sev === 'crit' ? 'Critique' : sev === 'warn' ? 'Élevée' : 'Info');
}
function cellulePoste(a) {
  return a.machine ? h('div', { class: 'who-cell' }, h('span', { class: 'itile' }, icone(osIcone(a.machine.oskind))), h('div', {}, h('b', { text: a.machine.host }), h('small', { text: a.machine.ip }))) : h('span', { class: 'dim', text: 'parc' });
}
function dureeDe(s) {
  const m = Math.max(0, Math.round(s / 60));
  return m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} j`;
}
async function pageAlertes() {
  const ouvertes = alertesOuvertes(), resolues = E.alertes.filter(a => a.etat === 'resolue');
  const acquitter = a => async () => { try { appliquerEtat(await api.post(`/api/alerts/${a.id}/ack`)); toast('Alerte prise en charge.'); } catch (e) { toast(e.message, true); } };
  const etatAck = a => a.acquittee
    ? h('span', { class: 'tag idle' }, h('i', { class: 'd' }), `prise en charge · ${a.acquitte_par || '—'}`)
    : (peutAgir ? h('button', { class: 'btn sm flat', type: 'button', onclick: acquitter(a) }, 'Acquitter') : h('span', { class: 'dim', text: '—' }));
  return h('div', { class: 'page' },
    h('div', { class: 'headrow' }, h('div', {}, h('h1', { class: 'title', text: 'Alertes' }), h('p', { class: 'lede', text: 'Ouvertes par ce que les agents remontent ; résolues d\'elles-mêmes quand la cause disparaît. Acquitter signale qu\'un opérateur s\'en occupe.' }))),
    h('div', { class: 'card' }, h('header', {}, h('h2', { text: 'Ouvertes' }), h('span', { class: 'note', text: String(ouvertes.length) })),
      h('div', { class: 'tw' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', { text: 'Gravité' }), h('th', { text: 'Alerte' }), h('th', { class: 'cache-m', text: 'Poste' }), h('th', { class: 'cache-s', text: 'Depuis' }), h('th', { class: 'fin', text: 'Suivi' }))),
        h('tbody', {}, ouvertes.length ? ouvertes.map(a => h('tr', {},
          h('td', {}, tagGravite(a.sev)),
          h('td', {}, h('div', {}, h('b', { class: 'fw5', text: LIBELLES_REGLES[a.regle] || 'Alerte' }), h('small', { class: 'dim bloc', text: a.txt }))),
          h('td', { class: 'cache-m' }, cellulePoste(a)),
          h('td', { class: 'mono cache-s', text: ageDe(a.cree) }),
          h('td', { class: 'fin' }, etatAck(a))))
          : h('tr', {}, h('td', { colspan: 5, class: 'vide', text: 'Aucune alerte ouverte.' })))))),
    h('div', { class: 'card' }, h('header', {}, h('h2', { text: 'Résolues cette semaine' }), h('span', { class: 'note', text: String(resolues.length) })),
      h('div', { class: 'tw' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', { text: 'Alerte' }), h('th', { class: 'cache-m', text: 'Poste' }), h('th', { text: 'Résolue' }), h('th', { class: 'cache-s', text: 'Durée' }))),
        h('tbody', {}, resolues.length ? resolues.map(a => h('tr', {},
          h('td', {}, h('div', {}, h('b', { class: 'fw5', text: LIBELLES_REGLES[a.regle] || 'Alerte' }), h('small', { class: 'dim bloc', text: a.txt }))),
          h('td', { class: 'cache-m' }, cellulePoste(a)),
          h('td', { class: 'mono', text: ageDe(a.resolue) }),
          h('td', { class: 'mono cache-s', text: dureeDe(a.resolue - a.cree) })))
          : h('tr', {}, h('td', { colspan: 4, class: 'vide', text: 'Rien de résolu ces sept derniers jours.' })))))));
}

const AU_KIND = { update: 'Mises à jour', cmd: 'Commande', install: 'Installation', uninstall: 'Désinstallation', inventory: 'Inventaire' };
async function pageAutos() {
  const liste = h('div', {});
  const peindre = () => {
    liste.replaceChildren(...(E.autos.length ? E.autos.map(ligneAuto) : [h('p', { class: 'vide', text: 'Aucune automatisation.' })]));
  };
  peindre();
  const form = admin || peutAgir ? boutonNouvelleAuto(peindre) : null;
  return h('div', { class: 'page' },
    h('div', { class: 'headrow' }, h('div', {}, h('h1', { class: 'title', text: 'Automatisations' }), h('p', { class: 'lede', text: 'Tâches récurrentes exécutées par les agents : mises à jour, inventaire, commandes.' })),
      h('div', { class: 'actions' }, form)),
    h('div', { class: 'card' }, h('header', {}, h('h2', { text: 'Automatisations actives' }), h('span', { class: 'note', text: `${E.autos.filter(a => a.actif).length} / ${E.autos.length}` })), liste));
}
function ligneAuto(a) {
  // Une commande libre répétée, comme toute suppression, reste à l'administrateur.
  const pilotable = admin || a.kind !== 'cmd';
  const acts = [
    ...(pilotable ? [
      { texte: 'Lancer', agir: async () => { const r = await api.post(`/api/automations/${a.id}/run`); toast(`${r.queued} tâche(s) envoyée(s).`); } },
      { texte: a.actif ? 'Suspendre' : 'Activer', agir: async () => { E.autos = (await api.put(`/api/automations/${a.id}?enabled=${a.actif ? 'false' : 'true'}`)).automations; aller('autos'); } },
    ] : []),
    ...(admin ? [{ texte: 'Supprimer', danger: true, agir: async () => { if (await confirmer('Supprimer ?', 'Cette automatisation ne s\'exécutera plus.', { danger: true, oui: 'Supprimer' })) { E.autos = (await api.del(`/api/automations/${a.id}`)).automations; aller('autos'); } } }] : []),
  ];
  const sur = fn => async () => { try { await fn(); } catch (e) { toast(e.message, true); } };
  return h('div', { class: 'flowrow' },
    h('span', { class: 'itile ' + (a.actif ? 'key' : '') }, icone('eclair')),
    h('div', {}, h('strong', { text: a.nom }), h('small', { text: `${AU_KIND[a.kind] || a.kind}${a.payload ? ' · ' + a.payload.slice(0, 40) : ''} · ${cibleTexte(a)} · ${rythmeTexte(a)}` })),
    h('div', { class: 'fin' },
      peutAgir && acts.length ? acts.map(x => h('button', { class: 'btn sm flat cache-s' + (x.danger ? ' danger' : ''), type: 'button', onclick: sur(x.agir), text: x.texte })) : h('span', { class: 'mono dim', text: a.runs ? `${a.dernier_statut} · ${a.runs}×` : 'jamais' }),
      peutAgir && acts.length ? h('button', { class: 'btn sm flat seul-s', type: 'button', 'aria-label': 'Actions', onclick: sur(() => feuille(a.nom, acts)) }, icone('actions', 16)) : null));
}
function cibleTexte(a) { return { tous: 'tous les postes', site: 'parc ' + a.cible_val, oskind: 'systèmes ' + a.cible_val, host: 'poste ' + a.cible_val }[a.cible] || a.cible; }
function rythmeTexte(a) { const h2 = a.toutes_h; const base = h2 < 24 ? (h2 === 1 ? 'toutes les heures' : `toutes les ${h2} h`) : h2 === 24 ? 'chaque jour' : h2 === 168 ? 'chaque semaine' : `toutes les ${Math.round(h2 / 24)} j`; return base + (h2 >= 24 ? ` à ${String(a.heure).padStart(2, '0')}h` : ''); }
function boutonNouvelleAuto(peindre) {
  return h('button', { class: 'btn solid', type: 'button', onclick: async () => {
    const nom = h('input', { class: 'field', maxlength: 60, placeholder: 'Nom (ex. Mises à jour de sécurité)' });
    const kind = h('select', { class: 'field' }, Object.entries(AU_KIND).filter(([v]) => admin || v !== 'cmd').map(([v, t]) => h('option', { value: v, text: t })));
    const payload = h('input', { class: 'field', placeholder: 'Commande ou paquet (vide = toutes les mises à jour)' });
    const cible = h('select', { class: 'field' }, [['tous', 'Tous les postes'], ['site', 'Un parc'], ['oskind', 'Un système'], ['host', 'Un poste']].map(([v, t]) => h('option', { value: v, text: t })));
    const cibleVal = h('input', { class: 'field hide', placeholder: 'Valeur (lin / nom du poste)' });
    const parcVise = champParc(E.parcs[0]?.nom || 'Agents');
    parcVise.el.classList.add('hide');
    cible.addEventListener('change', () => {
      cibleVal.style.display = ['oskind', 'host'].includes(cible.value) ? 'block' : 'none';
      parcVise.el.style.display = cible.value === 'site' ? 'flex' : 'none';
    });
    const toutes = h('select', { class: 'field' }, [[1, 'Toutes les heures'], [6, 'Toutes les 6 h'], [24, 'Chaque jour'], [168, 'Chaque semaine']].map(([v, t]) => h('option', { value: v, text: t, selected: v === 24 })));
    const heure = h('select', { class: 'field' }, Array.from({ length: 24 }, (_, i) => h('option', { value: i, text: `à ${String(i).padStart(2, '0')}h`, selected: i === 2 })));
    const err = h('p', { class: 'erreur', role: 'alert' });
    const ok = await dialogue({ titre: 'Nouvelle automatisation', large: true,
      contenu: [nom, h('div', { class: 'row2 mt9' }, kind, payload), h('div', { class: 'row2 mt9' }, cible, cibleVal, parcVise.el), h('div', { class: 'row2 mt9' }, toutes, heure), err],
      boutons: [{ texte: 'Annuler', classe: 'flat', valeur: false }, { texte: 'Créer', classe: 'solid', agir: async () => {
        const corps = { nom: nom.value.trim(), kind: kind.value, payload: payload.value.trim(), cible: cible.value, cible_val: cible.value === 'site' ? parcVise.valeur() : cibleVal.value.trim(), toutes_h: Number(toutes.value), heure: Number(heure.value) };
        if (!corps.nom) { err.textContent = 'Donne un nom.'; return false; }
        try { E.autos = (await api.post('/api/automations', corps)).automations; return true; } catch (e) { err.textContent = e.message; return false; }
      } }] });
    if (ok) { peindre(); toast('Automatisation créée.'); }
  } }, icone('plus', 15), 'Nouvelle automatisation');
}

async function pageReglages() {
  let s, cov;
  try { s = await api.get('/api/settings'); } catch (e) { return h('div', { class: 'page' }, h('p', { class: 'erreur', text: e.message })); }
  try { cov = (await api.get('/api/relays')).coverage; } catch { cov = []; }
  const kv = (k, v) => h('div', { class: 'kv' }, h('span', { text: k }), h('b', { text: v }));
  const couverture = h('div', { class: 'cardbody' });
  if (!cov.length) couverture.append(h('p', { class: 'hint', text: 'Aucun agent : la couverture apparaîtra dès qu\'un poste remonte.' }));
  else {
    couverture.append(h('p', { class: 'hint mb12', text: 'Un réveil n\'atteint que les machines du même sous-réseau qu\'un émetteur en ligne. Un nœud relais dédié garantit la couverture d\'un VLAN.' }));
    for (const c of cov) {
      const relais = c.relays.filter(r => r.online).map(r => r.host);
      const dispo = relais.length ? `relais ${relais.join(', ')}` : (c.covered ? `${c.online_emitters} postes en ligne` : '—');
      couverture.append(h('div', { class: 'kv' }, h('span', { text: c.subnet + '.x' }), h('b', {}, h('span', { class: 'tag ' + (c.covered ? '' : 'held') }, h('i', { class: 'd' }), c.covered ? 'couvert' : 'non couvert'), h('span', { class: 'mldim', text: dispo }))));
    }
    if (peutAgir) couverture.append(h('div', { class: 'pad pt12' }, h('button', { class: 'btn plein', type: 'button', onclick: () => dialogueInscription(true) }, icone('reveil', 15), 'Ajouter un nœud relais')));
  }
  return h('div', { class: 'page' },
    h('div', { class: 'headrow' }, h('div', {}, h('h1', { class: 'title', text: 'Réglages' }), h('p', { class: 'lede', text: 'Configuration de cette instance. Le compte et la sécurité sont dans la page Sécurité.' }))),
    updates?.settings,
    h('div', { class: 'grille' },
      h('div', { class: 'card' }, h('header', {}, h('h2', { text: 'Supervision' })), h('div', { class: 'cardbody' }, kv('Intervalle de collecte', s.collect_interval + ' s'), kv('Hors ligne après', s.offline_after + ' s'), kv('Agents réels enrôlés', String(s.real_agents)), kv('Commande libre', s.exec ? 'activée' : 'désactivée'))),
      h('div', { class: 'card' }, h('header', {}, h('h2', { text: 'Seuils des alertes' }), h('span', { class: 'note', text: 'NEXARC_ALERT_*' })), h('div', { class: 'cardbody' },
        kv('Hors ligne au-delà de', s.alertes.hors_ligne_min + ' min'), kv('Correctifs de sécurité en attente', 'plus de ' + s.alertes.correctifs_jours + ' j'),
        kv('Disque rempli à', s.alertes.disque_pct + ' %'), kv('Score de risque', s.alertes.risque + ' / 100'))),
      h('div', { class: 'card' }, h('header', {}, h('h2', { text: 'Réveil réseau (Wake-on-LAN)' }), h('span', { class: 'note', text: 'couverture par sous-réseau' })), couverture),
      h('div', { class: 'card' }, h('header', {}, h('h2', { text: 'Prise en main à distance' })), h('div', { class: 'cardbody' }, kv('MeshCentral', s.mesh.enabled ? 'activé' : 'désactivé'), kv('Serveur', s.mesh.url || '—'), kv('Ouverture', s.mesh.enabled ? (s.mesh.embed ? 'intégrée' : 'nouvel onglet') : '—'), kv('Auto-login', s.mesh.autologin ? 'configuré' : 'non configuré'))),
      peutAgir ? h('div', { class: 'card' }, h('header', {}, h('h2', { text: 'Enrôler un poste' })), h('div', { class: 'cardbody' }, h('p', { class: 'hint mt0', text: 'Un code d\'inscription à usage unique génère la commande d\'installation.' }), h('button', { class: 'btn solid', type: 'button', onclick: () => dialogueInscription(false) }, icone('plus', 15), 'Générer une commande'))) : null));
}

// Le parc d'un poste, et de quoi l'y ranger ailleurs.
function ligneParc(m) {
  const p = E.parcs.find(x => memeParc(m, x));
  return h('div', { class: 'kv' }, h('span', { class: 'k', text: 'Parc' }), h('span', { class: 'v rowline9' },
    p ? h('button', { class: 'btn sm flat', type: 'button', text: m.site, onclick: () => aller('parc', { ref: p.id }) }) : h('span', { text: m.site }),
    peutAgir ? h('button', { class: 'btn sm', type: 'button', text: 'Changer', onclick: async () => {
      const v = await choisirParc({ actuel: m.site });
      const cible = v && E.parcs.find(x => x.nom === v);
      if (!cible || v === m.site) return;
      try { appliquerEtat(await api.put(`/api/machines/${m.id}/parc`, { parc: cible.id })); toast(`Poste rangé dans « ${v} ».`); aller('detail', { ref: m.id }); } catch (e) { toast(e.message, true); }
    } }) : null));
}

async function pageDetail(ref) {
  const m = E.machines.find(x => x.id === ref);
  if (!m) { setTimeout(() => aller('machines'), 0); return h('div', { class: 'page' }, h('p', { class: 'vide', text: 'Poste introuvable.' })); }
  const spark = id => h('svg', { class: 'spark', id, viewBox: '0 0 260 38', preserveAspectRatio: 'none' });
  const cpuS = spark('s-cpu'), ramS = spark('s-ram'), diskS = spark('s-disk'), tempS = spark('s-temp');
  const avecTemp = m.temp != null || (m.temp_hist || []).length > 0;
  const kv = (k, v) => h('div', { class: 'kv' }, h('span', { class: 'k', text: k }), h('span', { class: 'v', text: v }));
  const isAgent = m.source === 'agent';
  // Écran et terminal par l'agent : des onglets de la fiche, comme l'écran
  // d'une VM dans ProxLab (administrateur, prise en main active, canal ouvert).
  const canal = m.canal || {}, priseOk = isAgent && admin && E.priseEnMain && canal.connecte;
  const avecEcran = priseOk && canal.ecran?.etat === 'pret', avecShell = priseOk && !!canal.terminal;
  E.ongletsFiche = new Set([...(avecEcran ? ['ecran'] : []), ...(avecShell ? ['shell'] : [])]);
  const onglets = ['info', ...(m.inventory ? ['comp'] : []), ...(isAgent ? ['soft', 'term'] : []), ...(isAgent && peutAgir ? ['gestion'] : []), ...E.ongletsFiche];
  const paneInfo = h('div', { class: 'dtpane' },
    h('div', { class: 'grille' },
      h('div', { class: 'card' }, h('header', {}, h('h2', { text: 'Informations système' })), h('div', { class: 'cardbody' }, kv('Nom d\'hôte', m.host), kv('Adresse IP', m.ip || '—'), kv('Système', m.os || '—'), ligneParc(m), kv('Dernier contact', m.seen ? ageDe(m.seen) : '—'))),
      h('div', { class: 'card' }, h('header', {}, h('h2', { text: 'Posture de sécurité' })), h('div', { class: 'cardbody' }, kv('Antivirus', m.av || '—'), kv('Pare-feu', m.fw || '—'), kv('Chiffrement disque', m.enc || '—'), kv('Correctifs en attente', m.patch + ' en attente'), kv('Score de risque', m.risk + ' / 100'))),
      m.redfish && peutAgir ? carteAlimentation(m) : null,
      isAgent ? h('div', { class: 'nx-moniteurs' }) : null));
  if (isAgent) rmm().then(r => paneInfo.querySelector('.nx-moniteurs')?.replaceWith(r.carteMoniteurs(m))).catch(() => {});
  const paneComp = h('div', { class: 'dtpane hide' }, carteComposants(m));
  const paneSoft = h('div', { class: 'dtpane hide' });
  const paneTerm = h('div', { class: 'dtpane hide' });
  const paneEcran = h('div', { class: 'dtpane hide' }), paneShell = h('div', { class: 'dtpane hide' }), paneGestion = h('div', { class: 'dtpane hide' });
  const panes = { info: paneInfo, comp: paneComp, soft: paneSoft, term: paneTerm, gestion: paneGestion, ecran: paneEcran, shell: paneShell };
  const tabs = h('div', { class: 'dtabs' }, onglets.map(t => h('button', { class: 'dtab' + (t === 'info' ? ' on' : ''), type: 'button', 'data-onglet': t, text: { info: 'Vue d\'ensemble', comp: 'Composants', soft: 'Logiciels', term: 'Commandes', gestion: 'Gestion', ecran: 'Écran', shell: 'Terminal' }[t], onclick: e => {
    onglets.forEach(x => { panes[x].style.display = x === t ? 'block' : 'none'; });
    [...tabs.children].forEach(b => b.classList.toggle('on', b === e.currentTarget));
    if (t === 'soft') chargerLogiciels(m, paneSoft);
    if (t === 'term') chargerTaches(m, paneTerm);
    if (t === 'gestion') rmm().then(r => { if (!paneGestion.firstChild) paneGestion.append(r.paneGestion(m)); paneGestion.firstChild.ouvrir(); }).catch(err => toast(err.message, true));
    // Ouverts au premier passage, gardés tant qu'on reste sur la fiche.
    if (t === 'ecran' && !paneEcran.firstChild) ouvrirEcranAgent(m, paneEcran);
    if (t === 'shell' && !paneShell.firstChild) ouvrirTerminal(m, paneShell);
  } })));

  const page = h('div', { class: 'page' },
    h('button', { class: 'btn flat mb12', type: 'button', onclick: () => aller('machines') }, icone('retour', 15), 'Retour aux postes'),
    h('div', { class: 'detailhead' },
      h('div', { class: 'big ' + (m.risk >= 75 ? 'hot' : '') }, icone(osIcone(m.oskind), 22)),
      h('div', { class: 'grow1' }, h('h1', { class: 'tronque', text: m.host }), h('div', { class: 'sub dim', text: `${m.ip || '—'} · parc ${m.site}` })),
      h('div', { class: 'actions' }, actionsDetail(m))),
    h('div', { class: 'metricgrid' + (avecTemp ? ' q4' : '') },
      h('div', { class: 'mcard' }, h('div', { class: 'lbl' }, icone('puce', 15), 'Processeur'), h('div', { class: 'val' }, h('span', { text: m.online ? String(m.cpu) : '—' }), h('em', { text: '%' })), cpuS),
      h('div', { class: 'mcard' }, h('div', { class: 'lbl' }, icone('memoire', 15), 'Mémoire'), h('div', { class: 'val' }, h('span', { text: m.online ? String(m.ram) : '—' }), h('em', { text: '%' })), ramS),
      h('div', { class: 'mcard' }, h('div', { class: 'lbl' }, icone('disque', 15), 'Disque'), h('div', { class: 'val' }, h('span', { text: String(m.disk) }), h('em', { text: '%' })), diskS),
      avecTemp ? h('div', { class: 'mcard' + (m.online && m.temp >= 85 ? ' chaud' : ''), title: (m.temps || []).map(t => `${t.name} : ${t.c} °C`).join('\n') },
        h('div', { class: 'lbl' }, icone('thermo', 15), 'Température'), h('div', { class: 'val' }, h('span', { text: m.online && m.temp != null ? String(m.temp) : '—' }), h('em', { text: '°C' })), tempS) : null),
    tabs, paneInfo, paneComp, paneSoft, paneTerm, paneGestion, paneEcran, paneShell);
  requestAnimationFrame(() => { dessinerSpark(cpuS, m.hist, 'var(--accent)'); dessinerSpark(ramS, m.hist.map(v => Math.min(95, v + 20)), 'var(--warn)'); dessinerSpark(diskS, m.hist.map(() => m.disk), 'var(--muted)'); if (avecTemp) dessinerSpark(tempS, m.temp_hist || [], m.temp >= 85 ? 'var(--alarm)' : 'var(--warn)', 110); });
  return page;
}

// État d'alimentation lu sur la carte à l'ouverture de la fiche.
function carteAlimentation(m) {
  const corps = h('div', { class: 'cardbody' }, h('p', { class: 'hint', text: 'Lecture de la carte…' }));
  const kv = (k, v) => h('div', { class: 'kv' }, h('span', { class: 'k', text: k }), h('span', { class: 'v', text: v }));
  api.get(`/api/machines/${m.id}/power`).then(p => corps.replaceChildren(
    kv('État', (p.power || '').toLowerCase() === 'on' ? 'sous tension' : (p.power || '—')),
    kv('Modèle', [p.manufacturer, p.model].filter(Boolean).join(' ') || '—'),
    kv('BIOS', p.bios || '—'), kv('Santé', p.health || '—')))
    .catch(e => corps.replaceChildren(h('p', { class: 'hint', text: e.message })));
  return h('div', { class: 'card' }, h('header', {}, h('h2', { text: 'Alimentation (Redfish)' }), h('span', { class: 'note', text: m.rf_pin ? 'certificat épinglé' : '' })), corps);
}

function actionsDetail(m) {
  const out = [];
  // Allumer : membre. Arrêter, redémarrer : administrateur (le serveur l'exige,
  // avec un renfort récent) — inutile de montrer un bouton qui sera refusé.
  if (m.redfish && peutAgir) {
    const actions = [['on', 'Allumer'], ...(admin ? [['arret', 'Arrêter'], ['redemarrer', 'Redémarrer']] : [])];
    out.push(h('span', { class: 'powerbox' }, ...actions.map(([a, l]) => h('button', { class: 'btn sm', type: 'button', text: l, onclick: () => alimentation(m, a) }))));
  }
  if (m.source === 'agent' && m.wol && !m.online) out.push(h('button', { class: 'btn', type: 'button', onclick: () => reveiller(m) }, icone('reveil', 15), 'Allumer'));
  // Prise en main par l'agent (son canal) : écran et terminal, administrateur.
  const canal = m.canal || {};
  if (m.source === 'agent' && admin && E.priseEnMain && canal.connecte) {
    const ec = canal.ecran || {};
    // Déjà en onglet : pas de bouton en double ; prêt depuis l'ouverture de la fiche : le bouton y mène.
    if (ec.etat === 'pret' && !E.ongletsFiche?.has('ecran')) out.push(h('button', { class: 'btn solid', type: 'button', onclick: () => allerOnglet(m, 'ecran') }, icone('ecran2', 15), 'Écran'));
    else if (ec.etat === 'a-installer' || ec.etat === 'a-activer') out.push(h('button', { class: 'btn', type: 'button', title: ec.raison || '', onclick: () => preparerEcran(m) }, icone('ecran2', 15), 'Préparer l\'écran'));
    if (canal.terminal && !E.ongletsFiche?.has('shell')) out.push(h('button', { class: 'btn', type: 'button', onclick: () => allerOnglet(m, 'shell') }, icone('terminal', 15), 'Terminal'));
  }
  if (m.source === 'agent' && admin) out.push(h('button', { class: 'btn', type: 'button', title: 'Arrêter, redémarrer, réveil, agent', onclick: () => menuSysteme(m) }, icone('alim', 15), 'Système'));
  const items = m.consoles || [];
  if (items.length) out.push(h('button', { class: 'btn solid', type: 'button', onclick: () => ouvrirConsole(m, 0) }, icone('ecran2', 15), items[0].label));
  // Déclarer un accès distant (où le serveur se connecte) : administrateur.
  if (admin) out.push(h('button', { class: 'ghost', type: 'button', title: 'Accès distants', 'aria-label': 'Accès distants', onclick: () => gererConsoles(m) }, icone('reglages', 16)));
  return out;
}

function carteComposants(m) {
  const inv = m.inventory;
  if (!inv) return h('p', { class: 'hint', text: 'Inventaire pas encore remonté.' });
  const kv = (k, v) => (v || v === 0) && v !== '' ? h('div', { class: 'kv' }, h('span', { text: k }), h('b', { text: String(v) })) : null;
  const go = gb => !gb ? '' : gb >= 1024 ? (gb / 1024).toLocaleString('fr', { maximumFractionDigits: 1 }) + ' To' : gb + ' Go';
  const ouiNon = v => v === true ? 'activé' : v === false ? 'désactivé' : '';
  const date = t => t ? new Date(t * 1000).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }) : '';
  const carte = (titre, note, ...corps) => h('div', { class: 'card' }, h('header', {}, h('h2', { text: titre }), note ? h('span', { class: 'note', text: note }) : null), h('div', { class: 'cardbody' }, ...corps));
  const tableau = (entetes, lignes) => h('div', { class: 'tw' }, h('table', { class: 'nx-comp' },
    h('thead', {}, h('tr', {}, entetes.map(([t, c]) => h('th', { class: c || '', text: t })))),
    h('tbody', {}, lignes)));
  const sante = d => {
    const t = String(d.health || '');
    if (!t) return h('span', { class: 'dim', text: '—' });
    const mal = /fail|unhealthy|warning|critical/i.test(t);
    return h('span', { class: 'tag ' + (mal ? 'held' : 'ok') }, h('i', { class: 'd' }), mal ? 'En défaut' : 'Sain');
  };
  const sys = inv.system || {}, tpm = inv.tpm || {}, bios = inv.bios || {}, board = inv.board || {};
  const cartes = [];

  cartes.push(carte('Système', '',
    kv('Modèle', [inv.vendor, inv.model].filter(Boolean).join(' ')), kv('Numéro de série', inv.serial),
    kv('Carte mère', [board.vendor, board.model].filter(Boolean).join(' ')), kv('Série carte mère', board.serial),
    kv('BIOS / UEFI', [bios.version, bios.date && `(${bios.date})`].filter(Boolean).join(' ')),
    kv('TPM', tpm.present === true ? `présent${tpm.version ? ' · ' + tpm.version : ''}` : tpm.present === false ? 'absent' : ''),
    kv('Démarrage sécurisé', ouiNon(inv.secure_boot)),
    kv('Édition', sys.edition), kv('Build', sys.build), kv('Noyau', inv.kernel), kv('Architecture', inv.arch),
    kv('Installé le', sys.install), kv('Démarré le', date(sys.boot)),
    kv('Utilisateur', sys.user), kv(sys.joined ? 'Domaine' : 'Groupe de travail', sys.domain)));

  // Sondes de température du dernier rapport, les plus chaudes d'abord.
  const sondes = [...(m.temps || [])].sort((a, b) => b.c - a.c);
  const SORTES = { cpu: 'Processeur', gpu: 'Carte graphique', board: 'Carte mère', disk: 'Disque' };
  if (sondes.length) cartes.push(carte('Températures', m.online ? 'dernier relevé' : 'hors ligne',
    tableau([['Sonde'], ['Composant', 'cache-s'], ['Actuelle'], ['Critique', 'cache-m']],
      sondes.map(t => h('tr', {}, h('td', { class: 'mono', text: t.name }), h('td', { class: 'cache-s dim', text: SORTES[t.kind] || '—' }),
        h('td', { class: 'mono' + ((t.crit && t.c >= t.crit - 10) || t.c >= 85 ? ' rouge' : ''), text: t.c + ' °C' }),
        h('td', { class: 'cache-m mono dim', text: t.crit ? t.crit + ' °C' : t.high ? t.high + ' °C' : '—' }))))));

  const barrettes = inv.memory || [];
  const occ = inv.memory_slots ? `${barrettes.length} / ${inv.memory_slots} emplacements` : barrettes.length ? `${barrettes.length} barrette${barrettes.length > 1 ? 's' : ''}` : '';
  cartes.push(carte('Processeur et mémoire', occ,
    kv('Processeur', inv.cpu_model), kv('Cœurs / threads', inv.cpu_cores ? `${inv.cpu_cores} / ${inv.cpu_threads || '?'}` : ''),
    kv('Mémoire', inv.ram_total_gb ? inv.ram_total_gb + ' Go' : ''),
    barrettes.length ? tableau([['Emplacement'], ['Taille'], ['Type', 'cache-s'], ['Vitesse', 'cache-s'], ['Fabricant', 'cache-m'], ['Référence', 'cache-l']],
      barrettes.map(b => h('tr', {}, h('td', { text: b.slot || '—' }), h('td', { class: 'mono', text: go(b.size_gb) || '—' }), h('td', { class: 'cache-s', text: b.type || '—' }),
        h('td', { class: 'cache-s mono', text: b.speed ? b.speed + ' MT/s' : '—' }), h('td', { class: 'cache-m dim', text: b.vendor || '—' }), h('td', { class: 'cache-l dim mono', text: b.part || '—', title: b.serial ? 'Série ' + b.serial : '' })))) : null));

  const disques = inv.physical_disks || [];
  if (disques.length) cartes.push(carte('Disques physiques', `${disques.length}`,
    tableau([['Modèle'], ['Type', 'cache-s'], ['Taille'], ['Santé'], ['Usure', 'cache-m'], ['Temp.', 'cache-l'], ['Heures', 'cache-l']],
      disques.map(d => h('tr', {}, h('td', {}, h('b', { text: d.model || 'Disque' }), d.serial ? h('div', { class: 'dim mono petit', text: d.serial }) : null),
        h('td', { class: 'cache-s', text: d.media || '—' }), h('td', { class: 'mono', text: go(d.size_gb) || '—' }), h('td', {}, sante(d)),
        h('td', { class: 'cache-m mono' + (d.wear_pct >= 90 ? ' rouge' : ''), text: typeof d.wear_pct === 'number' ? d.wear_pct + ' %' : '—' }),
        h('td', { class: 'cache-l mono', text: typeof d.temp_c === 'number' ? d.temp_c + ' °C' : '—' }),
        h('td', { class: 'cache-l mono', text: typeof d.hours === 'number' ? nombre(d.hours) : '—' }))))));

  if ((inv.disks || []).length) cartes.push(carte('Volumes', '', ...(inv.disks || []).map(d => h('div', { class: 'kv' }, h('span', { text: `${d.mount}${d.fs ? ' · ' + d.fs : ''}` }), h('b', { text: `${go(d.total_gb)} · ${d.used_pct} %` })))));

  const gpus = inv.gpus || [], ecrans = inv.monitors || [];
  if (gpus.length || ecrans.length) cartes.push(carte('Affichage', '',
    ...gpus.map(g => kv('Carte graphique', [g.name, g.vram_gb ? `${g.vram_gb} Go` : ''].filter(Boolean).join(' · '))),
    ...ecrans.map(e => kv('Écran', [e.name || e.vendor || 'écran', e.resolution, e.serial && `n° ${e.serial}`, e.year].filter(Boolean).join(' · ')))));

  const bat = inv.battery;
  if (bat) cartes.push(carte('Batterie', '',
    kv('Capacité restante', typeof bat.health_pct === 'number' ? `${bat.health_pct} % de l'origine` : ''), kv('Cycles', bat.cycles),
    kv('État', bat.condition), kv('Modèle', bat.model)));

  // Réseau : les adresses (nics) et les détails du lien (net) réunis par nom.
  const details = new Map((inv.net || []).map(n => [n.name, n]));
  const reseau = (inv.nics || []).map(n => ({ ...details.get(n.name), ...n }));
  for (const [nom, n] of details) if (!reseau.some(x => x.name === nom)) reseau.push(n);
  if (reseau.length) cartes.push(carte('Réseau', '', ...reseau.map(n => h('div', { class: 'nx-nic' },
    h('div', { class: 'kv' }, h('span', { text: n.name + (n.wireless ? ' · Wi-Fi' : '') }), h('b', { text: [n.ip, n.speed_mbps ? (n.speed_mbps >= 1000 ? n.speed_mbps / 1000 + ' Gb/s' : n.speed_mbps + ' Mb/s') : ''].filter(Boolean).join(' · ') || '—' })),
    h('div', { class: 'nx-nicd dim' }, [n.mac && `MAC ${n.mac}`, n.gateway && `passerelle ${n.gateway}`, n.dns?.length && `DNS ${n.dns.join(', ')}`,
      n.dhcp === true ? 'DHCP' : n.dhcp === false ? 'adresse fixe' : '', n.ssid && `réseau ${n.ssid}`,
      typeof n.signal_pct === 'number' ? `signal ${n.signal_pct} %` : typeof n.signal_dbm === 'number' ? `signal ${n.signal_dbm} dBm` : ''].filter(Boolean).join(' · '))))));

  const histo = h('div', { class: 'cardbody' }, h('p', { class: 'hint', text: 'Chargement…' }));
  const carteHisto = h('div', { class: 'card nx-histo' }, h('header', {}, h('h2', { text: 'Changements de matériel' }), h('span', { class: 'note', text: m.inv_at ? 'inventaire ' + ageDe(m.inv_at) : '' })), histo);
  api.get(`/api/machines/${m.id}/materiel`).then(({ historique }) => {
    if (!historique.length) { histo.replaceChildren(h('p', { class: 'hint', text: 'Aucun changement constaté depuis le premier inventaire détaillé.' })); return; }
    let tout = false;
    const peindre = () => histo.replaceChildren(...(tout ? historique : historique.slice(0, 5)).map(c => h('div', { class: 'kv' },
      h('span', {}, h('i', { class: 'nx-chg ' + c.type, text: c.type === 'ajout' ? '+' : c.type === 'retrait' ? '−' : '~' }), c.texte),
      h('b', { class: 'dim', text: ageDe(c.at) }))),
      historique.length > 5 ? h('button', { class: 'btn sm flat mt8', type: 'button', text: tout ? 'Afficher moins' : `Afficher les ${historique.length}`, onclick: () => { tout = !tout; peindre(); } }) : null);
    peindre();
  }).catch(e => histo.replaceChildren(h('p', { class: 'hint', text: e.message })));
  // Deux colonnes qui s'empilent chacune : des cartes de hauteurs inégales
  // ne laissent pas de trou ; l'historique passe dessous, sur toute la largeur.
  return h('div', {}, h('div', { class: 'nx-compg' }, cartes), carteHisto);
}

async function chargerLogiciels(m, pane) {
  pane.replaceChildren(h('p', { class: 'hint', text: 'Chargement…' }));
  let sw = [];
  try { sw = (await api.get(`/api/machines/${m.id}/software`)).software; } catch { sw = []; }
  const q = h('input', { class: 'field fld-sm', type: 'search', placeholder: 'Filtrer les logiciels' });
  const corps = h('tbody', {});
  const peindre = () => {
    const t = q.value.toLowerCase();
    const list = sw.filter(a => !t || (a.name || '').toLowerCase().includes(t)).slice(0, 600);
    corps.replaceChildren(...(list.length ? list.map(a => h('tr', {},
      h('td', {}, h('b', { text: a.name })), h('td', { class: 'mono', text: a.version || '—' }), h('td', { class: 'cache-m dim', text: (a.publisher || '—').slice(0, 40) }), h('td', { class: 'cache-l dim', text: a.source || '' }),
      peutAgir ? h('td', { class: 'fin' }, h('button', { class: 'btn sm flat danger', type: 'button', text: 'Désinstaller', onclick: () => envoyerTache(m, 'uninstall', a.name, `Désinstaller ${a.name} ?`) })) : null))
      : [h('tr', {}, h('td', { colspan: 5, class: 'vide', text: 'Aucun logiciel.' }))]));
  };
  q.addEventListener('input', peindre); peindre();
  pane.replaceChildren(h('div', { class: 'card' }, h('div', { class: 'pad rowline' }, q,
    peutAgir ? h('button', { class: 'btn sm', type: 'button', onclick: async () => { const p = prompt('Paquet à installer (id winget / nom apt / formule brew) :'); if (p && p.trim()) envoyerTache(m, 'install', p.trim()); } }, icone('plus', 14), 'Installer un paquet') : null),
    h('div', { class: 'tw' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', { text: 'Nom' }), h('th', { text: 'Version' }), h('th', { class: 'cache-m', text: 'Éditeur' }), h('th', { class: 'cache-l', text: 'Source' }), peutAgir ? h('th', { class: 'fin' }) : null)), corps))));
}

let termTimer = null;
async function chargerTaches(m, pane) {
  const err = h('p', { class: 'erreur' });
  const cmd = h('input', { class: 'field', spellcheck: 'false', placeholder: 'ex. systemctl status ssh' });
  const liste = h('div', {});
  const peindre = jobs => {
    const st = { attente: ['idle', 'en attente'], cours: ['warn', 'en cours'], fait: ['', 'terminé'], echec: ['held', 'échec'] };
    liste.replaceChildren(...(jobs.length ? jobs.map(j => {
      const t = st[j.status] || ['', ''];
      const pre = j.output ? h('pre', { class: 'jobout hide', text: j.output.slice(0, 20000) }) : null;
      const tete = h('div', { class: 'jobhead' }, h('span', { class: 'tag ' + t[0] }, h('i', { class: 'd' }), t[1]), h('code', { text: j.kind === 'cmd' ? j.payload : `${j.kind} ${j.payload}` }), (j.rc !== null && j.status !== 'attente' && j.status !== 'cours') ? h('span', { class: 'mono fs11', text: 'rc=' + j.rc }) : null);
      if (pre) tete.addEventListener('click', () => { pre.style.display = pre.style.display === 'none' ? 'block' : 'none'; });
      return h('div', { class: 'joblog' }, tete, pre);
    }) : [h('p', { class: 'hint', text: 'Aucune tâche pour cette machine.' })]));
  };
  const charger = async () => { try { const jobs = (await api.get(`/api/machines/${m.id}/jobs`)).jobs; peindre(jobs); if (!jobs.some(j => j.status === 'attente' || j.status === 'cours')) clearInterval(termTimer); } catch { /* silencieux */ } };
  const lancer = async () => {
    const v = cmd.value.trim(); if (!v) { err.textContent = 'Entre une commande.'; return; }
    err.textContent = ''; cmd.value = '';
    try { await api.post(`/api/machines/${m.id}/jobs`, { kind: 'cmd', payload: v }); toast('Commande envoyée.'); await charger(); clearInterval(termTimer); termTimer = setInterval(charger, 3000); }
    catch (e) { err.textContent = e.message; }
  };
  cmd.addEventListener('keydown', e => { if (e.key === 'Enter') lancer(); });
  pane.replaceChildren(h('div', { class: 'card' }, h('header', {}, h('h2', { text: 'Exécuter une commande' })),
    h('div', { class: 'cardbody' },
      admin ? h('p', { class: 'hint mt0', text: 'La commande est exécutée par l\'agent (souvent root/SYSTEM). Chaque exécution est tracée.' }) : h('div', { class: 'note warn' }, icone('alerte'), h('div', { text: 'Une commande libre demande le rôle administrateur.' })),
      admin ? h('div', { class: 'rowline9' }, cmd, h('button', { class: 'btn solid', type: 'button', onclick: lancer, text: 'Exécuter' })) : null, err, liste)));
  charger();
}
async function envoyerTache(m, kind, payload, question) {
  if (question && !await confirmer(question, 'La tâche part à l\'agent.', { danger: true, oui: 'Confirmer' })) return;
  try { await api.post(`/api/machines/${m.id}/jobs`, { kind, payload }); toast('Tâche envoyée à l\'agent.'); } catch (e) { toast(e.message, true); }
}

async function alimentation(m, action) {
  const labels = { on: 'Allumer', arret: 'Arrêter', redemarrer: 'Redémarrer' };
  if (action !== 'on' && !await confirmer(`${labels[action]} ${m.host} ?`, 'Action d\'alimentation via Redfish.', { danger: true, oui: labels[action] })) return;
  try { const r = await api.post(`/api/machines/${m.id}/power`, { action }); toast(`${labels[action]} envoyé (${r.reset_type}).`); }
  catch (e) { toast(e.message, true); }
}
// Gestes sur le système d'une machine à agent (administrateur, renfort demandé par le serveur).
async function menuSysteme(m) {
  const canal = m.canal || {};
  const ancien = !canal.connecte || (canal.version_serveur && canal.version !== canal.version_serveur);
  const etatAgent = canal.connecte ? `Agent ${canal.version || '?'} · canal ouvert` : (m.online ? 'Agent sans canal (version antérieure à 2.7.0, ou canal coupé)' : 'Machine hors ligne');
  const choix = await dialogue({
    titre: `Système · ${m.host}`, texte: etatAgent, liste: true,
    boutons: [
      ...(m.online ? [{ texte: 'Redémarrer', valeur: 'redemarrer' }, { texte: 'Éteindre', classe: 'danger', valeur: 'eteindre' }] : []),
      ...(!m.online && m.wol ? [{ texte: 'Allumer (réveil par le réseau)', valeur: 'allumer' }] : []),
      ...(m.online ? [{ texte: 'Préparer le réveil par le réseau', valeur: 'reveil-prep' }] : []),
      ...(m.online && ancien ? [{ texte: `Mettre à jour l'agent${canal.version_serveur ? ` (${canal.version_serveur})` : ''}`, classe: 'solid', valeur: 'maj' }] : []),
      { texte: 'Fermer', valeur: null },
    ],
  });
  if (!choix) return;
  if (choix === 'allumer') return reveiller(m);
  if (choix === 'maj') {
    try { const r = await api.post(`/api/machines/${m.id}/agent-maj`); toast(`Mise à jour vers ${r.version} envoyée : l'agent redémarre dans la minute.`); } catch (e) { toast(e.message, true); }
    return;
  }
  const textes = {
    eteindre: [`Éteindre ${m.host} ?`, 'La machine s\'arrête 5 secondes après réception. Pour la rallumer : « Allumer » (réveil par le réseau, s\'il est préparé) ou sa carte de gestion.', 'Éteindre'],
    redemarrer: [`Redémarrer ${m.host} ?`, 'Les sessions ouvertes sur la machine sont fermées.', 'Redémarrer'],
    'reveil-prep': [`Préparer le réveil de ${m.host} ?`, 'L\'agent active le réveil par paquet magique sur ses cartes filaires (et coupe le démarrage rapide sous Windows). Le réglage « Wake on LAN » du BIOS reste à vérifier.', 'Préparer'],
  }[choix];
  if (!await confirmer(textes[0], textes[1], { danger: choix !== 'reveil-prep', oui: textes[2] })) return;
  try { const r = await api.post(`/api/machines/${m.id}/systeme`, { action: choix }); toast(r.immediat ? 'Envoyé : l\'agent l\'a reçu.' : 'Envoyé : l\'agent le prendra à sa prochaine relève.'); } catch (e) { toast(e.message, true); }
}
const aMettreAJour = () => E.machines.filter(m => m.source === 'agent' && m.online && m.canal && (!m.canal.connecte || m.canal.version !== m.canal.version_serveur));
async function majAgents() {
  const n = aMettreAJour().length;
  if (!await confirmer(`Mettre à jour ${n} agent${n > 1 ? 's' : ''} ?`, 'Chaque agent télécharge le code que NEXARC distribue, vérifie son empreinte, le remplace et redémarre son service.', { oui: 'Mettre à jour' })) return;
  try { const r = await api.post('/api/agents/maj'); toast(`${r.n} mise${r.n > 1 ? 's' : ''} à jour envoyée${r.n > 1 ? 's' : ''} (${r.version}).`); } catch (e) { toast(e.message, true); }
}
async function preparerEcran(m) {
  const ec = m.canal?.ecran || {};
  if (!await confirmer(`Préparer l'écran de ${m.host} ?`, ec.raison || 'L\'agent installe et règle le serveur d\'écran local (joint en boucle locale seulement).', { oui: 'Préparer' })) return;
  try { await api.post(`/api/machines/${m.id}/systeme`, { action: 'preparer-ecran' }); toast('Préparation envoyée : le bouton « Écran » apparaît une fois prête.'); } catch (e) { toast(e.message, true); }
}
async function priseEnMain(m, type) {
  try { await api.post(`/api/machines/${m.id}/prise-en-main`, { type }); return true; } catch (e) { toast(e.message, true); return false; }
}
async function allerOnglet(m, t) {
  if (!stage.querySelector(`.dtab[data-onglet="${t}"]`)) await aller('detail', { ref: m.id });
  stage.querySelector(`.dtab[data-onglet="${t}"]`)?.click();
}
async function ouvrirEcranAgent(m, hote = null) {
  if (hote) hote.replaceChildren(h('div', { class: 'card' }, h('header', {}, h('h2', { text: 'Écran' }), h('span', { class: 'note', text: 'ouverture…' }))));
  if (!await priseEnMain(m, 'ecran')) { hote?.replaceChildren(); return; }
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  await (await ecranDistant()).ouvrirVncDistant({ url: `${proto}://${location.host}/vnc/${m.id}/agent`, titre: hote ? 'Écran' : `Écran · ${m.host}`, cle: `${m.id}/agent`, hote });
}
async function ouvrirTerminal(m, hote = null) {
  if (hote) hote.replaceChildren(h('div', { class: 'card' }, h('header', {}, h('h2', { text: 'Terminal' }), h('span', { class: 'note', text: 'ouverture…' }))));
  if (!await priseEnMain(m, 'terminal')) { hote?.replaceChildren(); return; }
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  await (await ecranDistant()).ouvrirTerminalDistant({ url: `${proto}://${location.host}/terminal/${m.id}`, titre: hote ? 'Terminal' : `Terminal · ${m.host}`, hote });
}
async function reveiller(m) {
  try { const r = await api.post(`/api/machines/${m.id}/wake`); toast('Réveil envoyé — ' + r.methods.join(', ') + '.'); } catch (e) { toast(e.message, true); }
}

let TYPES = null;
async function chargerTypes() { if (!TYPES) { try { TYPES = (await api.get('/api/console-types')).types; } catch { TYPES = []; } } return TYPES; }

async function ouvrirConsole(m, idx) {
  const con = (m.consoles || [])[idx];
  if (con && con.type === 'vnc') return ouvrirVnc(m, idx, con.label);
  try {
    const r = await api.post(`/api/machines/${m.id}/remote`, { idx });
    if (r.embed) ouvrirCadre(r.url, `${r.label} · ${m.host}`);
    else window.open(r.url, '_blank', 'noopener');
  } catch (e) {
    if (e.status === 409 && /épingl/i.test(e.message || '') && admin) return epinglerConsole(m, idx);
    if (e.status === 409 && admin) gererConsoles(m);
    else if (e.status !== 401) toast(e.message || 'Impossible d\'ouvrir cet accès.', true);
  }
}

// La fenêtre d'une console : pleins écrans, barre cachée, menu des touches
// et du presse-papiers (VNC), comme l'écran de ProxLab.
// Chargée à la même version que cette page (voir index.html).
const ecranDistant = () => import(`/ecran-distant.js${new URL(import.meta.url).search}`);
async function ouvrirCadre(url, titre) { (await ecranDistant()).ouvrirCadreDistant(url, titre); }
async function ouvrirVnc(m, idx, label) {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  await (await ecranDistant()).ouvrirVncDistant({ url: `${proto}://${location.host}/vnc/${m.id}/${idx}`, titre: `${label} · ${m.host}`, frappe: { api, chemin: `/api/machines/${m.id}/frappe`, idx }, cle: `${m.id}/${idx}` });
}

async function epinglerConsole(m, idx) {
  try {
    const vu = await api.get(`/api/machines/${m.id}/pin?idx=${idx}`);
    const ok = await confirmer('Épingler le certificat de la carte ?',
      `Empreinte : ${vu.fp}\nSujet : ${vu.sujet || '—'}\nConfirme si elle correspond à la carte. Toute connexion future exigera exactement ce certificat.`, { oui: 'Épingler' });
    if (!ok) return;
    await api.post(`/api/machines/${m.id}/pin`, { idx, fp: vu.fp });
    toast('Certificat épinglé.'); ouvrirConsole(m, idx);
  } catch (e) { toast(e.message, true); }
}

async function epinglerRedfish(m) {
  try {
    const vu = await api.get(`/api/machines/${m.id}/pin?redfish=1`);
    const ok = await confirmer('Épingler le certificat de la carte Redfish ?',
      `Empreinte : ${vu.fp}\nSujet : ${vu.sujet || '—'}\nConfirme si elle correspond à la carte. L'alimentation n'acceptera plus que ce certificat.`, { oui: 'Épingler' });
    if (!ok) return false;
    await api.post(`/api/machines/${m.id}/pin`, { redfish: true, fp: vu.fp });
    await rafraichir();
    toast('Certificat épinglé.');
    return true;
  } catch (e) { toast(e.message, true); return false; }
}

// Identifiants Redfish d'une carte : secret d'appareil, donc administrateur.
// Le mot de passe part au serveur, qui le scelle ; il ne revient jamais.
function blocRedfish(m) {
  if (!admin) return h('div', { class: 'cons-add' }, h('b', { class: 'fs12', text: 'Contrôle d\'alimentation (Redfish)' }), h('p', { class: 'hint', text: 'Les identifiants d\'une carte sont réservés à un administrateur.' }));
  const user = h('input', { class: 'field', placeholder: 'Utilisateur (ex. root)', autocomplete: 'off', value: m.rf_user || '' });
  const mdp = h('input', { class: 'field', type: 'password', placeholder: m.redfish ? 'Mot de passe (en place)' : 'Mot de passe', autocomplete: 'new-password' });
  const url = h('input', { class: 'field', spellcheck: 'false', placeholder: 'URL de la carte (vide = celle de la console iDRAC/iLO)', value: m.rf_url || '' });
  const etat = h('p', { class: 'hint' });
  const actions = h('div', { class: 'rowline9 mt9' });
  const peindre = () => {
    const frais = E.machines.find(x => x.id === m.id) || m;
    etat.textContent = frais.redfish ? `Configuré${frais.rf_pin ? ' · certificat épinglé' : ''} — les boutons d'alimentation sont sur la fiche.` : 'Non configuré.';
    const https = /^https:/i.test(frais.rf_url || '') || (!frais.rf_url && (frais.consoles || []).some(c => ['idrac', 'ilo', 'ipmi'].includes(c.type) && /^https:/i.test(c.target)));
    // replaceChildren écrirait « null » en texte : les absents sont filtrés.
    actions.replaceChildren(...[
      h('button', { class: 'btn solid grow1', type: 'button', text: 'Enregistrer', onclick: () => sauver(false) }),
      h('button', { class: 'btn grow1', type: 'button', text: 'Retirer', onclick: () => sauver(true) }),
      frais.redfish && https && !frais.rf_pin ? h('button', { class: 'btn grow1', type: 'button', text: 'Épingler le certificat', onclick: async () => { if (await epinglerRedfish(frais)) peindre(); } }) : null,
    ].filter(Boolean));
  };
  const sauver = async retirer => {
    const corps = retirer ? { user: '', password: '', url: '' } : { user: user.value.trim(), password: mdp.value, url: url.value.trim() };
    if (!retirer && (!corps.user || !corps.password)) { etat.textContent = 'Utilisateur et mot de passe requis.'; return; }
    try {
      appliquerEtat(await api.put(`/api/machines/${m.id}/redfish`, corps));
      mdp.value = '';
      if (retirer) { user.value = ''; url.value = ''; }
      toast(retirer ? 'Contrôle d\'alimentation retiré.' : 'Identifiants enregistrés, scellés côté serveur.');
      peindre();
    } catch (e) { etat.textContent = e.message; }
  };
  peindre();
  return h('div', { class: 'cons-add' },
    h('b', { class: 'fs12', text: 'Contrôle d\'alimentation (Redfish)' }),
    h('p', { class: 'hint mt0', text: 'Identifiants de la carte iDRAC / iLO / BMC : allumer, arrêter et redémarrer depuis NEXARC, sans licence Enterprise.' }),
    h('div', { class: 'row2' }, user, mdp), url, actions, etat);
}

async function gererConsoles(m) {
  await chargerTypes();
  let cons = (m.consoles || []).slice();
  const err = h('p', { class: 'erreur' });
  const liste = h('div', {});
  const peindreListe = () => liste.replaceChildren(...(cons.length ? cons.map((c, i) => h('div', { class: 'flowrow' },
    h('span', { class: 'itile' }, icone('ecran2', 15)),
    h('div', {}, h('strong', { text: c.label }), h('small', { text: `${typeLabel(c.type)} · ${c.target}${c.embed ? ' · intégré' : ''}${c.a_mdp ? ' · mot de passe' : ''}` })),
    h('div', { class: 'fin' }, h('button', { class: 'ghost', type: 'button', 'aria-label': 'Retirer', onclick: async () => { cons.splice(i, 1); await sauverConsoles(); } }, icone('croix', 15))))) : [h('p', { class: 'hint', text: 'Aucun accès configuré.' })]));
  const typeSel = h('select', { class: 'field' }, optionsDeTypes(TYPES));
  const cible = h('input', { class: 'field', spellcheck: 'false', placeholder: 'https://idrac.exemple.org' });
  const label = h('input', { class: 'field', maxlength: 40, placeholder: 'Libellé (optionnel)' });
  const vncpw = h('input', { class: 'field hide', type: 'password', placeholder: 'Mot de passe VNC (défini dans la carte)' });
  const embed = h('input', { type: 'checkbox', checked: true });
  const hint = h('p', { class: 'hint' });
  const syncType = () => {
    const t = TYPES.find(x => x.id === typeSel.value);
    cible.placeholder = t?.vnc ? '198.51.100.10:5900 (hôte:port)' : (!t?.url ? 'Node MeshCentral' : 'https://carte.exemple.org');
    vncpw.style.display = t?.vnc ? 'block' : 'none';
    hint.textContent = t?.note || '';
  };
  typeSel.addEventListener('change', syncType); syncType();
  const sauverConsoles = async () => {
    err.textContent = '';
    try { appliquerEtat(await api.put(`/api/machines/${m.id}/consoles`, { consoles: cons })); const frais = E.machines.find(x => x.id === m.id); cons = (frais?.consoles || []).slice(); peindreListe(); return true; }
    catch (e) { err.textContent = e.message; return false; }
  };
  peindreListe();
  await dialogue({ titre: `Accès distants — ${m.host}`, large: true,
    contenu: [liste, h('div', { class: 'cons-add' },
      h('div', { class: 'row2' }, typeSel, label), cible, vncpw, h('label', { class: 'chk mt9' }, embed, h('span', { text: 'Afficher dans NEXARC (sinon : nouvel onglet)' })), hint,
      h('div', { class: 'pad pt10' }, h('button', { class: 'btn solid plein', type: 'button', text: 'Ajouter l\'accès', onclick: async () => {
        const t = cible.value.trim(); if (!t) { err.textContent = 'Renseigne l\'URL ou le node.'; return; }
        const acces = { type: typeSel.value, target: t, label: label.value.trim(), embed: embed.checked };
        if (typeSel.value === 'vnc' && vncpw.value) acces.vncpw = vncpw.value;
        cons.push(acces);
        if (await sauverConsoles()) { cible.value = ''; label.value = ''; vncpw.value = ''; toast('Accès ajouté.'); } else cons.pop();
      } }))), blocRedfish(m), err],
    boutons: [{ texte: 'Fermer', classe: 'solid', valeur: true }] });
}
function typeLabel(t) { return (TYPES || []).find(x => x.id === t)?.label || t; }
// Les types d'accès proposés, les recommandés marqués d'une étoile.
function optionsDeTypes(types) { return types.map(t => h('option', { value: t.id, text: t.label + (t.recommande ? ' ★' : '') })); }

async function dialogueInscription(relais, { parc = '' } = {}) {
  // Le parc : celui d'où l'on vient, sinon le premier existant ; se change par le choix avec recherche.
  const depart = parc || (relais ? (E.parcs.find(p => p.nom === 'Relais')?.nom || 'Relais') : (E.parcs.find(p => p.nom === 'Agents') || E.parcs[0])?.nom || 'Agents');
  const nom = h('input', { class: 'field', maxlength: 60, placeholder: 'Laisser vide = nom réseau de la machine' });
  const osTabs = h('div', { class: 'views' });
  const zone = h('div', {});
  let os = detecterOs();
  let info = null;
  // Changer de parc tire un nouveau code : le parc est inscrit dans le code.
  const site = champParc(depart, { surChange: () => { info = null; peindreZone(); rafraichirInfo(); } });
  const rafraichirInfo = async () => {
    try { info = await api.post('/api/enroll/info', { site: site.valeur(), name: nom.value.trim(), relay: relais }); }
    catch (e) { toast(e.message, true); return; }
    peindreZone();
  };
  const peindreOs = () => osTabs.replaceChildren(...[['windows', 'Windows'], ['macos', 'macOS'], ['linux', 'Linux']].map(([v, l]) => h('button', { class: 'view' + (os === v ? ' on' : ''), type: 'button', text: l, onclick: () => { os = v; peindreOs(); peindreZone(); } })));
  const copier = cmd => navigator.clipboard?.writeText(cmd).then(() => toast('Commande copiée.'), () => toast('Copie impossible.', true));
  // Le mode d'emploi, replié derrière « Comment installer ? ».
  const AIDE = {
    windows: { fichier: 'Télécharger l’installateur (.exe)', etapes: ['Télécharge l’installateur, puis double-clique dessus.', 'Windows demande l’accord d’un administrateur ; l’agent s’installe, Python compris s’il manque.', 'Fichier non signé : si SmartScreen s’affiche, « Informations complémentaires » puis « Exécuter quand même ».'], ligne: 'Ou « Copier la commande », puis colle-la dans PowerShell ouvert en administrateur.' },
    macos: { fichier: 'Télécharger l’installateur (.zip)', etapes: ['Télécharge l’archive, ouvre-la, puis double-clique sur « Installer NEXARC ».', 'Fichier non signé : si macOS refuse, Réglages Système → Confidentialité et sécurité → « Ouvrir quand même ».', 'Le Terminal demande le mot de passe d’un administrateur. Sans Python 3, lance d’abord « xcode-select --install ».'], ligne: 'Le plus simple : « Copier la commande », puis colle-la dans le Terminal.' },
    linux: { fichier: 'Télécharger le script (.sh)', etapes: ['Télécharge le script, puis lance « sudo bash installer-nexarc.sh ».', 'Debian, Ubuntu, Fedora et Arch : Python est installé s’il manque.'], ligne: 'Ou « Copier la commande », puis colle-la dans un terminal.' },
  };
  let aideOuverte = false;
  const peindreZone = () => {
    if (!info) { zone.replaceChildren(h('p', { class: 'hint', text: 'Génération du code…' })); return; }
    const cmd = info.commands[os];
    const telechargement = new URL(info.downloads[os]);
    const a = AIDE[os];
    let hote = '';
    try { hote = new URL(info.base_url).hostname; } catch { /* adresse déjà refusée par le serveur */ }
    const locale = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(hote);
    zone.replaceChildren(...[
      locale ? h('div', { class: 'note warn mt10' }, icone('alerte'), h('div', { text: `Les postes joindraient NEXARC à ${info.base_url}, une adresse qui ne mène qu’à ta propre machine. Renseigne « Adresse publique de NEXARC » dans ses réglages du Hub (son adresse sur le réseau, ex. http://192.0.2.10:8090), puis rouvre ce dialogue.` })) : null,
      !locale && info.base_url.startsWith('http:') ? h('p', { class: 'hint', text: 'NEXARC est joint en HTTP : le jeton de l’agent passe en clair sur le réseau. Sers-le en HTTPS dès que possible (action H1 de SECURITY.md).' }) : null,
      // Deux chemins côte à côte : le fichier à lancer, ou la commande (non
      // affichée) que le bouton copie, prête à coller.
      h('div', { class: 'installe-choix mt10' },
        h('a', { class: 'btn solid', href: telechargement.pathname + telechargement.search, download: '' }, icone('telecharge', 15), a.fichier),
        h('span', { class: 'installe-ou', text: 'ou' }),
        h('button', { class: 'btn', type: 'button', 'data-commande': cmd, onclick: () => copier(cmd) }, icone('copie', 14), 'Copier la commande')),
      h('div', { class: 'installe-liens mt10' },
        h('button', { class: 'btn flat', type: 'button', 'aria-expanded': String(aideOuverte), onclick: () => { aideOuverte = !aideOuverte; peindreZone(); } }, icone('bouee', 14), aideOuverte ? 'Masquer l’aide' : 'Comment installer ?'),
        h('button', { class: 'btn flat', type: 'button', onclick: () => { info = null; peindreZone(); rafraichirInfo(); } }, icone('correctif', 14), 'Nouveau code')),
      aideOuverte ? h('div', { class: 'installe-aide' },
        h('ol', {}, a.etapes.map(t => h('li', { text: t }))),
        h('p', { text: a.ligne }),
        h('p', { class: 'dim', text: `Un code sert à un seul poste et expire dans ${Math.round(info.expire_dans / 60)} min ; installateur et commande portent le même. Pour un autre poste : « Nouveau code ».` })) : null].filter(Boolean));
  };
  peindreOs(); rafraichirInfo();
  let t;
  const relance = () => { clearTimeout(t); t = setTimeout(rafraichirInfo, 400); };
  nom.addEventListener('input', relance);
  const modeKvm = !relais && admin ? boutonKvm() : null;
  await dialogue({ titre: relais ? 'Ajouter un nœud relais (Wake-on-LAN)' : 'Ajouter un poste', large: true,
    contenu: [
      relais ? h('div', { class: 'note info' }, icone('reveil'), h('div', { text: 'Installe-le sur une machine toujours allumée du VLAN à couvrir (un Raspberry Pi suffit).' })) : null,
      h('div', { class: 'champ' }, h('span', { class: 'lbl', text: 'Parc' }), site.el),
      h('label', { class: 'champ mt10' }, h('span', { class: 'lbl', text: 'Nom du poste (optionnel)' }), nom),
      h('p', { class: 'lbl mt14', text: 'Système' }), osTabs, zone, modeKvm],
    boutons: [{ texte: 'Fermer', classe: 'solid', valeur: true }] });
}

function boutonKvm() {
  const b = h('button', { class: 'btn flat plein mt14 btnretour', type: 'button', onclick: () => dialogueKvm() }, icone('serveur', 15), 'Carte de gestion, sans agent…');
  return b;
}
async function dialogueKvm() {
  await chargerTypes();
  const host = h('input', { class: 'field', maxlength: 60, placeholder: 'Nom (ex. serveur-a)' });
  const ip = h('input', { class: 'field', maxlength: 45, placeholder: 'IP (optionnel)' });
  const typeSel = h('select', { class: 'field' }, optionsDeTypes(TYPES.filter(t => t.url || t.vnc)));
  const site = champParc((E.parcs.find(p => p.nom === 'Matériel') || E.parcs[0])?.nom || 'Matériel');
  const cible = h('input', { class: 'field', spellcheck: 'false', placeholder: 'https://idrac.exemple.org' });
  const embed = h('input', { type: 'checkbox', checked: true });
  const err = h('p', { class: 'erreur' });
  await dialogue({ titre: 'Carte de gestion (sans agent)', large: true,
    contenu: [h('p', { class: 'hint mt0', text: 'Accès écran, clavier et BIOS/UEFI sans agent, même serveur éteint.' }),
      h('div', { class: 'row2' }, host, ip), h('div', { class: 'mt9' }, typeSel),
      h('div', { class: 'champ mt9' }, h('span', { class: 'lbl', text: 'Parc' }), site.el), cible,
      h('label', { class: 'chk mt9' }, embed, h('span', { text: 'Afficher dans NEXARC' })), err],
    boutons: [{ texte: 'Annuler', classe: 'flat', valeur: false }, { texte: 'Ajouter le matériel', classe: 'solid', agir: async () => {
      if (!host.value.trim()) { err.textContent = 'Donne un nom.'; return false; }
      if (!cible.value.trim()) { err.textContent = 'Renseigne l\'adresse de la console.'; return false; }
      try {
        appliquerEtat(await api.post('/api/hosts', { host: host.value.trim(), ip: ip.value.trim(), site: site.valeur(), ctype: typeSel.value, target: cible.value.trim(), embed: embed.checked, label: typeLabel(typeSel.value) }));
        toast('Matériel ajouté.'); return true;
      } catch (e) { err.textContent = e.message; return false; }
    } }] });
}

function detecterOs() {
  const p = (navigator.platform || '') + ' ' + (navigator.userAgent || '');
  if (/mac/i.test(p) && !/iphone|ipad/i.test(p)) return 'macos';
  if (/win/i.test(p)) return 'windows';
  return 'linux';
}

function ageDe(cree) {
  if (!cree) return 'jamais';
  const d = Math.max(0, Date.now() / 1000 - cree);
  if (d < 8) return 'à l\'instant';
  if (d < 90) return `il y a ${Math.round(d)} s`;
  if (d < 5400) return `il y a ${Math.round(d / 60)} min`;
  if (d < 172800) return `il y a ${Math.round(d / 3600)} h`;
  return `il y a ${Math.round(d / 86400)} j`;
}
const SVGNS = 'http://www.w3.org/2000/svg';
function dessinerSpark(el, valeurs, couleur, plafond = 100) {
  if (!valeurs.length) return;
  const W = 260, H = 38, max = Math.max(...valeurs, plafond);
  const pts = valeurs.map((v, i) => `${i * (W / Math.max(1, valeurs.length - 1))} ${H - (v / max) * (H - 4) - 2}`).join(' L');
  const path = (d, attrs) => { const p = document.createElementNS(SVGNS, 'path'); p.setAttribute('d', d); for (const [k, v] of Object.entries(attrs)) p.setAttribute(k, v); return p; };
  el.replaceChildren(
    path(`M${pts} L${W} ${H} L0 ${H}Z`, { fill: couleur, opacity: '0.12' }),
    path(`M${pts}`, { fill: 'none', stroke: couleur, 'stroke-width': '1.6' }));
}

let relectureAlerte = null, relectureCanal = null;
function brancherFlux() {
  const src = new EventSource('/api/activite');
  src.onmessage = ev => {
    try {
      const e = JSON.parse(ev.data);
      if (e.t === 'flux') { E.feed = [{ html: e.html, ip: e.ip, cree: e.cree }, ...E.feed].slice(0, 8); if (location.hash.startsWith('#over')) peindreFeed(); }
      // Une alerte ouverte ou résolue : l'état est relu (une rafale ne relit qu'une fois).
      if (e.t === 'alerte' && !relectureAlerte) relectureAlerte = setTimeout(() => { relectureAlerte = null; rafraichir(); }, 400);
      // Un agent qui se connecte, se coupe ou change ce qu'il sait faire (écran prêt).
      if (e.t === 'canal' && !relectureCanal) relectureCanal = setTimeout(() => { relectureCanal = null; rafraichir(); }, 800);
    } catch { /* ligne non-JSON (ping) */ }
  };
  src.onerror = () => { /* EventSource se reconnecte seul */ };
}

await rafraichir();
brancherFlux();
setInterval(rafraichir, Math.max(10, E.interval) * 1000);
const [page, ref] = location.hash.slice(1).split('/');
aller(PAGES[page] ? page : (page === 'detail' ? 'detail' : 'over'), { ref: /^[\w-]{16}$/.test(ref || '') ? ref : null });

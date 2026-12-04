// Écran distant : la fenêtre d'une console (pont VNC ou cadre du mandataire),
// avec deux pleins écrans, une barre qui se cache, et pour VNC le menu des
// touches et du presse-papiers — les gestes de l'écran de ProxLab.
//
// Plein écran « écran entier » : celui du navigateur ; le clavier entier va à
// la machine (Keyboard Lock) là où le navigateur le permet (Chrome, Edge).
// Plein écran « dans la fenêtre » : la console couvre la page ; Safari, qui
// floute une page plein écran recevant beaucoup de frappes et garde Échap pour
// lui, le prend par défaut. Dans les deux, la barre se cache : la souris gardée
// trois secondes contre le bord gauche la fait revenir.
//
// Tout ce qui s'affiche vit dans la fenêtre de la console : en plein écran du
// navigateur, rien d'autre de la page n'est visible.
import { h, icone, ajouterPictos, dialogue } from '/socle/compte.js';
import { DISPOSITIONS, appuis, evenementsCaractere } from '/socle/clavier.js';

ajouterPictos({
  agrandir: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  clavier: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M6 13.5h.01M18 13.5h.01M8.5 14.5h7"/>',
  relance: '<path d="M20 11.4a8.2 8.2 0 1 0-1.9 6.2"/><path d="M20.5 5v5h-5"/>',
  actions: '<circle cx="5.5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18.5" cy="12" r="1.3"/>',
});

const lire = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const poser = (k, v) => { try { localStorage.setItem(k, v); } catch { /* navigation privée */ } };
export const estMac = () => /mac|iphone|ipad/i.test(navigator.userAgentData?.platform || navigator.platform || '');
const safari = () => /^((?!chrome|chromium|android|crios|fxios|edg|opr).)*safari/i.test(navigator.userAgent || '');

// Keysyms X11 utilisés ici.
const K = {
  ctrl: [0xffe3, 'ControlLeft'], alt: [0xffe9, 'AltLeft'], shift: [0xffe1, 'ShiftLeft'], super: [0xffeb, 'MetaLeft'],
  tab: [0xff09, 'Tab'], echap: [0xff1b, 'Escape'], impr: [0xff61, 'PrintScreen'], suppr: [0xffff, 'Delete'], entree: [0xff0d, 'Enter'],
};
// Le keysym d'un caractère : Latin-1 tel quel, le reste en Unicode (0x01000000 + point de code).
export function keysymDe(ch) {
  if (ch === '\n' || ch === '\r') return K.entree[0];
  if (ch === '\t') return K.tab[0];
  const c = ch.codePointAt(0);
  if (c < 0x20 || c === 0x7f) return 0;
  return c < 0x100 ? c : 0x01000000 + c;
}
// Le plus long texte que NEXARC tape d'une traite (socle, src/frappe.js).
export const FRAPPE_MAX = 100000;
// Clavier de la machine : AZERTY ou QWERTY derrière un serveur VNC qui change
// les keysyms en touches comme un clavier US (KVM, iDRAC, iLO) — chaque
// caractère tapé ici part sur la touche qui le donne là-bas ; ou « traduit » :
// le serveur VNC d'un bureau le fait lui-même, selon sa disposition.
const CLAVIERS = { ...Object.fromEntries(Object.entries(DISPOSITIONS).map(([k, d]) => [k, d.nom])), traduit: 'Bureau : le serveur VNC traduit' };
const KS_MOD = { ShiftLeft: 0xffe1, ShiftRight: 0xffe2, ControlLeft: 0xffe3, ControlRight: 0xffe4, AltLeft: 0xffe9, AltRight: 0xffea };

// La coquille commune : barre, menu, message, pleins écrans, barre cachée.
// Avec hote : une carte posée dans la page (onglet de la fiche, comme l'écran
// d'une VM dans ProxLab) — titre, état, outils, puis l'écran ; sans : une
// fenêtre par-dessus la page.
function coquille({ titre, contenu, menu = () => [], surFermer = () => {}, extra = [], hote = null, outils = [], principal = null }) {
  const statut = h('span', { class: hote ? 'note remote-statut' : 'grow dim fs12' });
  const message = h('div', { class: 'remote-msg', role: 'status', 'aria-live': 'polite', hidden: true });
  let minuteurMsg = null;
  const dire = (texte, mauvais = false) => {
    message.textContent = texte; message.hidden = false; message.classList.toggle('bad', mauvais);
    clearTimeout(minuteurMsg); minuteurMsg = setTimeout(() => { message.hidden = true; }, mauvais ? 7000 : 3800);
  };

  // Le menu Actions, déroulé dans la fenêtre de la console.
  const liste = h('div', { class: 'remote-menu', role: 'menu', hidden: true });
  const fermerMenu = () => { liste.hidden = true; boutonMenu.setAttribute('aria-expanded', 'false'); };
  // Le menu entier, ou ses seuls groupes nommés (le bouton du clavier).
  const derouler = (groupes = null) => {
    liste.replaceChildren(...menu().filter(g => g.items.length && (!groupes || groupes.includes(g.titre))).flatMap((g, i) => [
      i ? h('div', { class: 'remote-menu-sep', role: 'separator' }) : null,
      g.titre ? h('div', { class: 'remote-menu-titre', text: g.titre }) : null,
      ...g.items.map(it => h('button', { class: 'remote-menu-item', type: 'button', role: 'menuitem', disabled: !!it.inactif, onclick: () => { fermerMenu(); it.agir(); } },
        h('span', { class: 'remote-menu-coche' }, it.coche ? icone('verifie', 14) : null), h('span', { text: it.texte }), it.touche ? h('kbd', { text: it.touche }) : null)),
    ]).filter(Boolean));
    liste.hidden = false; boutonMenu.setAttribute('aria-expanded', 'true');
  };
  const taille = hote ? 'btn sm' : 'btn';
  const boutonMenu = h('button', { class: taille, type: 'button', 'aria-label': 'Actions', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => (liste.hidden ? derouler() : fermerMenu()) },
    icone(hote ? 'actions' : 'menu', hote ? 14 : 15), h('span', { class: 'remote-etiq', text: 'Actions' }));

  const boutonPlein = h('button', { class: taille, type: 'button', 'aria-label': 'Plein écran', title: 'Plein écran', onclick: () => basculer() }, icone('agrandir', hote ? 14 : 15));
  const bar = hote
    ? h('header', { class: 'remote-bar' }, h('h2', { text: titre }), statut, ...extra,
      h('div', { class: 'remote-outils' }, ...outils, h('span', { class: 'remote-ancre' }, boutonMenu, liste), boutonPlein), principal)
    : h('div', { class: 'remote-bar' },
      h('span', { class: 'remote-dot' }), h('b', { text: titre }), statut, ...extra, h('span', { class: 'remote-ancre' }, boutonMenu, liste), boutonPlein,
      h('button', { class: 'btn solid', type: 'button', 'aria-label': 'Fermer', onclick: () => fermer() }, icone('croix', 15), h('span', { class: 'remote-etiq', text: 'Fermer' })));
  // Le bord gauche : une bande qui capte la souris même au-dessus d'un cadre.
  const bord = h('div', { class: 'remote-bord', 'aria-hidden': 'true' });
  const shell = h('div', { class: hote ? 'card remote-shell remote-carte' : 'remote-shell' }, bar, contenu, bord, message);
  const scrim = hote ? null : h('div', { class: 'remote-scrim on' }, shell);

  let mode = lire('nexarc-plein', safari() ? 'fenetre' : 'ecran');
  let clavierPris = false;
  const plein = () => shell.classList.contains('plein');
  const montrerBarre = on => { shell.classList.toggle('barre-visible', on); if (!on) fermerMenu(); };
  let minuteurBord = null, minuteurCache = null;
  bord.addEventListener('pointerenter', () => { if (plein()) { clearTimeout(minuteurBord); minuteurBord = setTimeout(() => montrerBarre(true), 3000); } });
  // La barre repart 1,5 s après que la souris a quitté le bord ou la barre
  // sans y revenir, sauf menu ouvert.
  const cacherBientot = () => { if (plein() && shell.classList.contains('barre-visible')) { clearTimeout(minuteurCache); minuteurCache = setTimeout(() => { if (liste.hidden) montrerBarre(false); }, 1500); } };
  bord.addEventListener('pointerleave', () => { clearTimeout(minuteurBord); cacherBientot(); });
  bar.addEventListener('pointerenter', () => clearTimeout(minuteurCache));
  bar.addEventListener('pointerleave', cacherBientot);
  const dehors = e => { if (!liste.hidden && !liste.contains(e.target) && !boutonMenu.contains(e.target)) fermerMenu(); };
  document.addEventListener('pointerdown', dehors, true);

  const entrer = m => {
    mode = m; poser('nexarc-plein', m);
    shell.classList.add('plein'); scrim?.classList.add('plein'); montrerBarre(false);
    if (lire('nexarc-astuce-bord', '') !== '1') { poser('nexarc-astuce-bord', '1'); dire('Barre cachée : garde la souris contre le bord gauche 3 secondes pour la faire revenir.'); }
    if (m === 'ecran') shell.requestFullscreen?.().catch(() => dire('Le navigateur refuse le plein écran : « Plein écran dans la fenêtre » reste possible.', true));
    surPlein(true);
  };
  const sortir = () => {
    shell.classList.remove('plein', 'barre-visible'); scrim?.classList.remove('plein');
    if (document.fullscreenElement === shell) document.exitFullscreen().catch(() => {});
    surPlein(false);
  };
  const basculer = () => (plein() ? sortir() : entrer(mode));
  // Écran entier : le clavier entier va à la machine, là où c'est permis.
  shell.addEventListener('fullscreenchange', async () => {
    if (document.fullscreenElement === shell) {
      if (navigator.keyboard?.lock) { try { await navigator.keyboard.lock(); clavierPris = true; dire('Toutes les touches vont à la machine, raccourcis du système compris. Pour sortir : garde Échap enfoncée.'); } catch { /* refusé */ } }
      else if (lire('nexarc-astuce-clavier', '') !== '1') { poser('nexarc-astuce-clavier', '1'); dire('Ce navigateur garde ⌘Espace, ⌘Tab et les raccourcis du système. Avec Chrome ou Edge, en plein écran, toutes les touches vont à la machine.'); }
    } else {
      if (clavierPris) { try { navigator.keyboard.unlock(); } catch { /* rendu */ } clavierPris = false; }
      if (plein() && mode === 'ecran') sortir();
    }
  });
  let surPlein = () => {};
  let ferme = false, garde = null;
  const fermer = () => {
    if (ferme) return;
    ferme = true; clearInterval(garde);
    sortir(); document.removeEventListener('pointerdown', dehors, true); (scrim || shell).remove(); surFermer();
  };
  if (hote) {
    hote.replaceChildren(shell);
    // La fiche quittée (autre page) : la session se ferme d'elle-même.
    garde = setInterval(() => { if (!shell.isConnected) fermer(); }, 1500);
  } else document.body.append(scrim);
  return {
    shell, statut, dire, fermer, plein, mode: () => mode, derouler,
    // Le temps d'un dialogue posé sur la page : la fenêtre par-dessus s'efface (une carte reste en place).
    masquer: on => { if (scrim) scrim.style.display = on ? 'none' : ''; },
    entrer, sortir, set surPlein(f) { surPlein = f; },
    itemsPlein: () => [
      { texte: plein() && mode === 'ecran' ? 'Quitter le plein écran' : 'Plein écran (écran entier)', coche: plein() && mode === 'ecran', agir: () => (plein() && mode === 'ecran' ? sortir() : (sortir(), entrer('ecran'))) },
      { texte: plein() && mode === 'fenetre' ? 'Quitter le plein écran dans la fenêtre' : 'Plein écran dans la fenêtre', coche: plein() && mode === 'fenetre', agir: () => (plein() && mode === 'fenetre' ? sortir() : (sortir(), entrer('fenetre'))) },
    ],
  };
}

// Console web dans un cadre (iDRAC, iLO, MeshCentral…) : ses touches passent
// par son propre menu (clavier virtuel, macros) ; ici, les pleins écrans.
export function ouvrirCadreDistant(url, titre) {
  const cadre = h('iframe', { class: 'remote-frame', src: url, allow: 'fullscreen; clipboard-read; clipboard-write; keyboard-map', referrerpolicy: 'no-referrer' });
  const c = coquille({
    titre, contenu: cadre,
    extra: [h('a', { class: 'btn remote-etiq', href: url, target: '_blank', rel: 'noopener' }, 'Nouvel onglet')],
    menu: () => [
      { titre: 'Affichage', items: c.itemsPlein() },
      { items: [{ texte: 'Ouvrir dans un nouvel onglet', agir: () => window.open(url, '_blank', 'noopener') }, { texte: 'Recharger la console', agir: () => { cadre.src = url; } }] },
      { titre: 'Touches', items: [{ texte: 'Ctrl+Alt+Suppr et autres touches : menu de la console elle-même', inactif: true, agir: () => {} }] },
    ],
  });
  c.surPlein = () => cadre.focus();
}

// Console VNC (pont de NEXARC) par noVNC, avec les gestes de ProxLab.
// frappe : { api, chemin, idx } — la frappe d'un texte par NEXARC lui-même
// (POST chemin) ; cle : ce qui retient le clavier choisi pour cette console.
let consoleVnc = null; // une seule console écran ouverte à la fois
// hote : la carte où poser l'écran (onglet de la fiche), sinon une fenêtre.
export async function ouvrirVncDistant({ url, titre, frappe = null, cle = url, hote = null }) {
  if (consoleVnc) { try { consoleVnc.fermer(); } catch { /* déjà fermée */ } consoleVnc = null; }
  const ecran = h('div', { class: 'remote-frame vncscreen' });
  const recu = h('pre', { class: 'presse-recu', text: '' });
  const aTaper = h('textarea', { class: 'field presse-envoi', rows: 3, placeholder: 'Le texte à taper dans la machine', spellcheck: 'false' });
  const avance = h('span', { class: 'dim fs12' });
  const puce = h('span', { class: 'remote-frappe', hidden: true });
  const cleClavier = `nexarc-clavier:${cle}`;
  let clavier = lire(cleClavier, /^fr/i.test(navigator.language || '') ? 'fr' : 'us');
  if (!Object.hasOwn(CLAVIERS, clavier)) clavier = 'fr';
  let rfb = null, connecte = false, dernierPresse = '', copieArmee = 0;
  let demandeCompte = false;
  // Les demandes de compte encore à l'écran (une connexion aboutie ou une console fermée les retire).
  const fermerDemandesCompte = () => { for (const v of document.querySelectorAll('.voile')) if (v.querySelector('h3')?.textContent === 'Compte de la machine') v.remove(); demandeCompte = false; };
  let resize = lire('nexarc-vnc-ajuster', '1') === '1', qualiteMax = lire('nexarc-vnc-qualite', '0') === '1';
  const panneau = h('div', { class: 'remote-panneau', hidden: true },
    h('div', { class: 'remote-panneau-col' }, h('b', { class: 'fs12', text: 'Copié dans la machine' }), recu,
      h('button', { class: 'btn sm', type: 'button', onclick: () => copierIci() }, icone('copie', 13), 'Copier ici')),
    h('div', { class: 'remote-panneau-col' }, h('b', { class: 'fs12', text: 'Taper dans la machine' }), aTaper,
      h('div', { class: 'rowline9' }, h('button', { class: 'btn sm solid', type: 'button', onclick: () => taper(aTaper.value) }, 'Taper'), avance)));

  // Comme l'écran d'une VM dans ProxLab : le clavier de la machine d'un clic,
  // puis Actions, plein écran, et Rouvrir.
  const boutonClavier = hote ? h('button', { class: 'btn sm', type: 'button', title: 'Clavier de la machine', onclick: () => c.derouler(['Clavier de la machine']) }, icone('clavier', 14), h('span', { class: 'remote-etiq' })) : null;
  const peindreClavier = () => { if (boutonClavier) boutonClavier.lastChild.textContent = clavier === 'traduit' ? 'Clavier : bureau' : CLAVIERS[clavier]; };
  const rouvrir = hote ? h('button', { class: 'btn sm solid', type: 'button', onclick: () => connecter() }, icone('relance', 14), 'Rouvrir') : null;
  if (hote) ecran.classList.add('vnc-carte');
  const c = coquille({
    hote, outils: [boutonClavier], principal: rouvrir,
    titre, contenu: [panneau, ecran], extra: [puce], surFermer: () => { clearTimeout(suivi); clearInterval(veilleTaille); fermerDemandesCompte(); consoleVnc = null; try { rfb?.disconnect(); } catch { /* fermé */ } },
    menu: () => {
      const off = !connecte;
      return [
        { titre: 'Presse-papiers', items: [
          { texte: 'Copier', touche: estMac() ? '⌘C' : 'Ctrl+C', inactif: off, agir: () => { copieArmee = Date.now(); combo(K.ctrl, [keysymDe('c'), 'KeyC']); } },
          { texte: 'Coller', touche: estMac() ? '⌘V' : 'Ctrl+V', inactif: off, agir: () => collerIci() },
          { texte: 'Tout sélectionner', touche: estMac() ? '⌘A' : 'Ctrl+A', inactif: off, agir: () => combo(K.ctrl, [keysymDe('a'), 'KeyA']) },
          { texte: panneau.hidden ? 'Taper un texte…' : 'Masquer le presse-papiers', agir: () => { panneau.hidden = !panneau.hidden; if (!panneau.hidden) aTaper.focus(); } },
        ] },
        { titre: 'Clavier de la machine', items: Object.entries(CLAVIERS).map(([k, nom]) => ({ texte: nom, coche: clavier === k, agir: () => {
          relacherMods(); modsTenus.clear();
          clavier = k; poser(cleClavier, k); peindreClavier();
          c.dire(k === 'traduit' ? 'Chaque caractère part tel quel : le serveur VNC de la machine le change en touches.' : `Clavier ${nom} : ce que tu tapes ici arrive tel quel, quelle que soit la disposition de ton clavier.`);
          rfb?.focus();
        } })) },
        { titre: 'Touches', items: [
          { texte: 'Ctrl+Alt+Suppr', inactif: off, agir: () => { rfb.sendCtrlAltDel(); rfb.focus(); } },
          { texte: 'Touche Super (Windows)', inactif: off, agir: () => combo(K.super) },
          { texte: 'Alt+Tab', inactif: off, agir: () => combo(K.alt, K.tab) },
          { texte: 'Échap', inactif: off, agir: () => combo(K.echap) },
          { texte: 'Impr. écran', inactif: off, agir: () => combo(K.impr) },
        ] },
        { titre: 'Affichage', items: [
          ...c.itemsPlein(),
          { texte: 'Ajuster la machine à la fenêtre', coche: resize, agir: () => { resize = !resize; poser('nexarc-vnc-ajuster', resize ? '1' : '0'); if (rfb) rfb.resizeSession = resize; c.dire(resize ? 'La machine prend la taille de la fenêtre, si son serveur VNC le permet.' : 'La machine garde sa résolution.'); } },
          { texte: 'Qualité maximale', coche: qualiteMax, agir: () => { qualiteMax = !qualiteMax; poser('nexarc-vnc-qualite', qualiteMax ? '1' : '0'); if (rfb) rfb.qualityLevel = qualiteMax ? 9 : 7; } },
          { texte: 'Reconnecter', agir: () => connecter() },
        ] },
      ];
    },
  });
  c.surPlein = () => rfb?.focus();
  consoleVnc = c;

  // Une touche, ou une combinaison : enfoncées dans l'ordre, relâchées à rebours.
  const combo = (...touches) => {
    if (!connecte) return;
    for (const [ks, code] of touches) rfb.sendKey(ks, code, true);
    for (const [ks, code] of [...touches].reverse()) rfb.sendKey(ks, code, false);
    rfb.focus();
  };
  // Taper un texte : NEXARC le tape lui-même, par sa propre connexion à la
  // console, au clavier de la machine. On peut fermer la console ou quitter la
  // page : la frappe continue, et se retrouve ici en revenant.
  let suivi = null, vue = 0;
  const duree = (n, ms) => { const t = Math.ceil(n * ms / 1000); return t < 60 ? `${t} s` : `${Math.round(t / 60)} min`; };
  const urlEtat = () => `${frappe.chemin}?idx=${frappe.idx}`;
  const peindre = fr => {
    const enCours = fr?.etat === 'en cours';
    puce.hidden = !enCours;
    avance.textContent = enCours ? `frappe ${fr.tapes}/${fr.total}…` : '';
    if (enCours) puce.replaceChildren(h('span', { text: `Frappe ${fr.tapes}/${fr.total} · reste ${duree(fr.total - fr.tapes, fr.msParCaractere)}` }),
      h('button', { class: 'btn sm', type: 'button', onclick: async () => { try { peindre(await frappe.api.del(urlEtat())); c.dire('Frappe arrêtée.'); } catch (e) { c.dire(e.message, true); } } }, 'Arrêter'));
  };
  async function suivre() {
    clearTimeout(suivi);
    if (!frappe) return;
    let fr;
    try { fr = await frappe.api.get(urlEtat()); } catch { return; }
    peindre(fr);
    if (fr.etat === 'en cours') { vue = fr.debut; suivi = setTimeout(suivre, 700); return; }
    if (vue && vue === fr.debut) {
      vue = 0;
      if (fr.etat === 'terminée') c.dire(fr.sautes ? `Tapé, sauf ${fr.sautes} caractère${fr.sautes > 1 ? 's' : ''} absent${fr.sautes > 1 ? 's' : ''} du clavier de la machine.` : `Frappe terminée : ${fr.tapes} caractère${fr.tapes > 1 ? 's' : ''}.`, !!fr.sautes);
      else if (fr.etat === 'échec') c.dire(`Frappe interrompue (${fr.tapes}/${fr.total}) : ${fr.message}`, true);
    }
  }
  async function taper(texte) {
    texte = String(texte || '');
    if (!texte) return;
    if (!frappe) return c.dire('La frappe passe par NEXARC : ouvre la console depuis sa machine.', true);
    const n = [...texte].length;
    if (n > FRAPPE_MAX) return c.dire(`Au plus ${FRAPPE_MAX.toLocaleString('fr-FR')} caractères par frappe (ici ${n.toLocaleString('fr-FR')}).`, true);
    let fr;
    try { fr = await frappe.api.post(frappe.chemin, { idx: frappe.idx, texte, clavier }); } catch (e) { return c.dire(e.message, true); }
    vue = fr.debut;
    peindre(fr);
    if (fr.total > 150) c.dire(`NEXARC tape ${fr.total.toLocaleString('fr-FR')} caractères dans la machine (environ ${duree(fr.total, fr.msParCaractere)}) : tu peux fermer la console, la frappe continue.`);
    rfb?.focus();
    suivi = setTimeout(suivre, 500);
  }
  // Coller : le presse-papiers d'ici, tapé dans la machine par NEXARC (marche
  // partout, écran de connexion et BIOS compris).
  function collerIci() {
    if (!navigator.clipboard?.readText) { panneau.hidden = false; aTaper.focus(); return c.dire('Colle ton texte dans le panneau, puis « Taper ».'); }
    navigator.clipboard.readText().then(t => (t ? taper(t) : c.dire('Le presse-papiers est vide.')), () => { panneau.hidden = false; aTaper.focus(); c.dire('Le navigateur n’a pas donné le presse-papiers : colle-le dans le panneau, puis « Taper ».', true); });
  }
  function copierIci() {
    if (!dernierPresse) return c.dire('Rien de copié dans la machine pour l’instant.');
    navigator.clipboard?.writeText(dernierPresse).then(() => c.dire('Copié ici.'), () => c.dire('Le navigateur refuse : sélectionne le texte du panneau et copie-le.', true));
  }

  // Clavier. Au caractère (AZERTY ou QWERTY) : ce qui est tapé ici part sur
  // la touche qui le donne dans la disposition de la machine ; Maj, Ctrl et
  // Alt ne partent qu'avec une touche sans caractère (flèches, Entrée,
  // fonctions, laissées à noVNC) ou une lettre de raccourci. « Traduit » :
  // noVNC envoie le caractère, le serveur VNC fait le reste.
  // Sur Mac, ⌘ + touche devient Ctrl + touche dans la machine (⌘C, ⌘S, ⌘F,
  // ⌘←…), ⌘ seul la touche Super, ⌘Espace la recherche (Super), ⌘Tab
  // Alt+Tab. macOS ne donne pas le relâché d'une touche lâchée sous ⌘ :
  // l'appui part complet. ⌘V / Ctrl+V : NEXARC tape le presse-papiers d'ici.
  // Écouté en capture, avant noVNC, qui ne voit pas ce qui est pris ici.
  const mac = estMac();
  let metaSeul = null, keysym = null, modUtilise = false;
  const prises = new Set(), modsTenus = new Set(), modsEnvoyes = new Set();
  const prendre = e => { e.preventDefault(); e.stopImmediatePropagation(); };
  const envoyerMods = () => { for (const code of modsTenus) if (!modsEnvoyes.has(code)) { modsEnvoyes.add(code); rfb.sendKey(KS_MOD[code], code, true); } modUtilise = true; };
  function relacherMods() { if (connecte) for (const code of modsEnvoyes) rfb.sendKey(KS_MOD[code], code, false); modsEnvoyes.clear(); }
  const caractere = ch => {
    const ev = evenementsCaractere(ch, clavier, { mode: 'us' });
    if (!ev) return c.dire(`« ${ch} » n’existe pas sur le clavier ${CLAVIERS[clavier]} de la machine.`, true);
    relacherMods();
    for (const x of ev) rfb.sendKey(x.keysym, x.code, x.bas);
    modUtilise = true;
  };
  // Une lettre de raccourci, sur sa touche dans la disposition de la machine : [keysym, code].
  const touche = l => {
    const a = appuis(l, clavier);
    if (!a || a.length !== 1 || a[0][1] || a[0][2]) return null;
    return [evenementsCaractere(l, clavier, { mode: 'us' }).find(x => x.bas).keysym, a[0][0]];
  };
  ecran.addEventListener('keydown', e => {
    if (!connecte) return;
    const lettre = e.key.length === 1 ? e.key.toLowerCase() : '';
    const coller = (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.altKey && lettre === 'v';
    if (coller) { prendre(e); prises.add(e.code); metaSeul = null; if (!e.repeat) collerIci(); return; }
    const auCaractere = clavier !== 'traduit';
    if (auCaractere) {
      if (e.code === 'CapsLock' || e.key === 'Dead') { prendre(e); return; }
      if (KS_MOD[e.code]) { prendre(e); if (!modsTenus.has(e.code)) { modsTenus.add(e.code); modUtilise = false; } return; }
      const altgr = typeof e.getModifierState === 'function' && e.getModifierState('AltGraph');
      const ch = [...e.key].length === 1 && !e.metaKey && (!e.ctrlKey || altgr) && (!e.altKey || altgr || mac) ? e.key : null;
      if (ch !== null) { prendre(e); prises.add(e.code); metaSeul = null; caractere(ch); return; }
      if (!mac && e.ctrlKey && !e.altKey && lettre && touche(lettre)) {
        prendre(e); prises.add(e.code);
        if (lettre === 'c' || lettre === 'x') { if (e.repeat) return; copieArmee = Date.now(); }
        modUtilise = true;
        combo(K.ctrl, ...(e.shiftKey ? [K.shift] : []), touche(lettre));
        return;
      }
    }
    if (mac && /^Meta/.test(e.code)) { prendre(e); metaSeul = e.code; return; }
    if (!mac || !e.metaKey || /^(Shift|Control|Alt)/.test(e.code)) {
      if (!mac && e.ctrlKey && (lettre === 'c' || lettre === 'x')) copieArmee = Date.now();
      // Une touche sans caractère : Maj, Ctrl et Alt tenus partent avec elle, noVNC envoie le reste.
      if (auCaractere) envoyerMods();
      return;
    }
    prendre(e); prises.add(e.code); metaSeul = null;
    if (e.code === 'Space') { if (!e.repeat) combo(K.super); return; }
    if (e.code === 'Tab') { if (!e.repeat) combo(K.alt, K.tab); return; }
    if (lettre === 'c' || lettre === 'x') { if (e.repeat) return; copieArmee = Date.now(); }
    const t = auCaractere && lettre ? touche(lettre) : null;
    if (t) { combo(K.ctrl, ...(e.shiftKey ? [K.shift] : []), t); return; }
    const ks = keysym?.(e) || (lettre ? keysymDe(lettre) : 0);
    if (ks) combo(K.ctrl, [ks, e.code]);
  }, true);
  ecran.addEventListener('keyup', e => {
    if (modsTenus.has(e.code)) {
      prendre(e);
      if (modsEnvoyes.delete(e.code)) { if (connecte) rfb.sendKey(KS_MOD[e.code], e.code, false); }
      // Alt seul, appuyé puis lâché (menus de Windows) : l'appui part entier.
      else if (/^Alt/.test(e.code) && !modUtilise && !mac) combo([KS_MOD[e.code], e.code]);
      modsTenus.delete(e.code);
      return;
    }
    if (/^Meta/.test(e.code) && mac) { prendre(e); if (metaSeul === e.code && connecte) combo(K.super); metaSeul = null; return; }
    if (prises.delete(e.code)) prendre(e);
  }, true);
  ecran.addEventListener('focusout', () => { relacherMods(); modsTenus.clear(); });
  ecran.addEventListener('pointerdown', () => { if (connecte && modsTenus.size && clavier !== 'traduit') envoyerMods(); }, true);

  async function connecter() {
    try { rfb?.disconnect(); } catch { /* déjà fermé */ }
    connecte = false;
    c.statut.textContent = 'connexion…';
    try {
      const [{ default: RFB }, util] = await Promise.all([import('/vendor/novnc/core/rfb.js'), import('/vendor/novnc/core/input/util.js')]);
      keysym = util.getKeysym;
      ecran.replaceChildren();
      rfb = new RFB(ecran, url, {});
      rfb.scaleViewport = true; rfb.clipViewport = false; rfb.resizeSession = resize; rfb.qualityLevel = qualiteMax ? 9 : 7;
      // Un serveur qui n'envoie pas la forme du curseur (le partage d'écran de
      // macOS) : noVNC le cacherait, et la souris semblerait absente. Une
      // flèche d'ici le remplace tant que la machine n'en donne pas.
      RFB.cursors.dot = flecheLocale();
      rfb.showDotCursor = true;
      rfb.addEventListener('connect', () => { connecte = true; fermerDemandesCompte(); c.masquer(false); c.statut.textContent = 'connecté'; tailleVue = ''; rfb.focus(); });
      rfb.addEventListener('disconnect', e => { connecte = false; c.statut.textContent = e.detail?.clean ? 'déconnecté' : 'connexion perdue'; });
      rfb.addEventListener('securityfailure', () => { c.statut.textContent = 'échec d\'authentification'; });
      // Un Mac sans mot de passe VNC : le serveur demande le compte du Mac
      // lui-même (authentification Apple), tapé ici et envoyé chiffré par noVNC.
      rfb.addEventListener('credentialsrequired', async e => {
        // Un dialogue posé sur <body> ne s'affiche pas dans un plein écran natif
        // (le navigateur ne rend que le sous-arbre plein écran) : on en sort d'abord
        // pour que la demande d'identifiants reste visible et saisissable.
        if (connecte || demandeCompte) return; // une seule demande à la fois, jamais après la connexion
        demandeCompte = true;
        if (document.fullscreenElement) { try { await document.exitFullscreen(); } catch { /* ignore */ } }
        // Ordre voulu : clé d'accès → identifiants → écran. La console reste
        // masquée tant que le compte n'est pas saisi : le dialogue est seul à l'écran.
        c.masquer(true);
        c.statut.textContent = 'identifiants…';
        const types = e.detail?.types || ['password'];
        const nom = h('input', { class: 'field', autocomplete: 'username', placeholder: 'Nom du compte' });
        const mdp = h('input', { class: 'field', type: 'password', autocomplete: 'current-password', placeholder: 'Mot de passe' });
        const ok = await dialogue({ titre: 'Compte de la machine', texte: 'Le partage d\'écran demande un compte de cette machine.',
          contenu: [types.includes('username') ? nom : null, mdp], boutons: [{ texte: 'Annuler', valeur: false }, { texte: 'Se connecter', classe: 'solid', valeur: true }] });
        demandeCompte = false;
        if (connecte) return; // connexion aboutie entre-temps : rien à renvoyer
        if (!ok) { c.fermer(); return; }
        c.masquer(false);
        c.statut.textContent = 'connexion…';
        rfb.sendCredentials({ username: nom.value, password: mdp.value });
      });
      // Ce que la machine copie : gardé ici, et dans le presse-papiers d'ici
      // juste après un Copier (si le navigateur l'accepte).
      rfb.addEventListener('clipboard', e => {
        dernierPresse = String(e.detail?.text || '');
        recu.textContent = dernierPresse;
        if (Date.now() - copieArmee < 3000) { copieArmee = 0; navigator.clipboard?.writeText(dernierPresse).then(() => c.dire('Copié ici.'), () => { panneau.hidden = false; c.dire('Copié dans la machine : le texte est dans le panneau (« Copier ici »).'); }); }
      });
    } catch { c.statut.textContent = 'noVNC indisponible'; }
  }
  // La taille de l'écran de la machine, à côté de l'état (« connecté · 3024 × 1964 »).
  let tailleVue = '';
  const veilleTaille = setInterval(() => {
    const t = ecran.querySelector('canvas');
    if (!connecte || !t || !t.width) return;
    const v = `${t.width} × ${t.height}`;
    if (v !== tailleVue) { tailleVue = v; c.statut.textContent = `connecté · ${v}`; }
  }, 1000);
  peindreClavier();
  await connecter();
  suivre();
}

// La flèche montrée quand la machine ne donne pas son curseur : noire bordée
// de blanc, pointe en haut à gauche, dessinée une fois.
let fleche = null;
function flecheLocale() {
  if (fleche) return fleche;
  const w = 13, hh = 20, toile = document.createElement('canvas');
  toile.width = w; toile.height = hh;
  const g = toile.getContext('2d');
  g.beginPath(); g.moveTo(1, 1); g.lineTo(1, 16); g.lineTo(4.5, 12.5); g.lineTo(7, 18.5); g.lineTo(9.5, 17.5); g.lineTo(7, 11.5); g.lineTo(12, 11.5); g.closePath();
  g.fillStyle = '#000'; g.fill(); g.lineWidth = 1.2; g.strokeStyle = '#fff'; g.lineJoin = 'round'; g.stroke();
  fleche = { rgbaPixels: new Uint8Array(g.getImageData(0, 0, w, hh).data.buffer), w, h: hh, hotx: 1, hoty: 1 };
  return fleche;
}

// Terminal d'une machine, par son agent (xterm.js). Les touches partent en
// binaire, la taille de la fenêtre en texte ; la sortie arrive en binaire.
let xtermPret = null;
function chargerXterm() {
  xtermPret ??= (async () => {
    if (!document.querySelector('link[data-xterm]')) {
      document.head.append(h('link', { rel: 'stylesheet', href: '/vendor/xterm/xterm.css', 'data-xterm': '1' }));
    }
    await import('/vendor/xterm/xterm.js');
    await import('/vendor/xterm/addon-fit.js');
    return { Terminal: globalThis.Terminal, FitAddon: globalThis.FitAddon.FitAddon };
  })();
  return xtermPret;
}

export async function ouvrirTerminalDistant({ url, titre, hote = null }) {
  const zone = h('div', { class: 'remote-frame terminal-zone' });
  let ws = null, term = null, ajuste = null, vivant = false, feuille = null, miroir = null, observateur = null;
  if (hote) zone.classList.add('terminal-carte');
  const c = coquille({
    hote, principal: hote ? h('button', { class: 'btn sm solid', type: 'button', onclick: () => connecter() }, icone('relance', 14), 'Rouvrir') : null,
    titre, contenu: [zone],
    surFermer: () => {
      vivant = false; try { ws?.close(); } catch { /* fermé */ } term?.dispose(); miroir?.disconnect(); observateur?.disconnect();
      if (feuille) document.adoptedStyleSheets = document.adoptedStyleSheets.filter(x => x !== feuille);
    },
    menu: () => [
      { titre: 'Session', items: [
        { texte: 'Ctrl+C', inactif: !vivant, agir: () => envoyer('\x03') },
        { texte: 'Ctrl+D', inactif: !vivant, agir: () => envoyer('\x04') },
        { texte: 'Coller', inactif: !vivant, agir: () => navigator.clipboard?.readText().then(t => t && envoyer(t), () => c.dire('Le navigateur n’a pas donné le presse-papiers.', true)) },
        { texte: 'Reconnecter', agir: () => connecter() },
      ] },
      { titre: 'Affichage', items: c.itemsPlein() },
    ],
  });
  const encodeur = new TextEncoder();
  const envoyer = t => { if (ws?.readyState === 1) ws.send(encodeur.encode(t)); term?.focus(); };
  const taille = () => { try { ajuste?.fit(); } catch { /* fenêtre cachée */ } if (ws?.readyState === 1 && term) ws.send(JSON.stringify({ t: 'taille', cols: term.cols, rows: term.rows })); };
  c.surPlein = () => setTimeout(taille, 60);
  observateur = new ResizeObserver(() => taille());

  let X;
  try { X = await chargerXterm(); } catch { c.statut.textContent = 'terminal indisponible'; return; }
  term = new X.Terminal({ cursorBlink: true, fontSize: 13, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', scrollback: 5000, theme: { background: '#0a0a0a' } });
  ajuste = new X.FitAddon();
  term.loadAddon(ajuste);
  // xterm.js écrit ses couleurs et ses mesures dans des éléments <style>, que
  // la politique de contenu (style-src 'self') refuse. Leur texte est recopié
  // dans une feuille construite (CSSOM), que la politique laisse passer : rien
  // n'est relâché, et le terminal garde ses couleurs.
  feuille = new CSSStyleSheet();
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, feuille];
  const recopier = () => feuille.replaceSync([...zone.querySelectorAll('style')].map(x => x.textContent).join('\n'));
  miroir = new MutationObserver(recopier);
  miroir.observe(zone, { subtree: true, childList: true, characterData: true });
  term.open(zone);
  recopier();
  try { ajuste.fit(); } catch { /* mesuré plus tard */ }
  term.onData(d => envoyer(d));
  term.onBinary(d => { if (ws?.readyState === 1) ws.send(Uint8Array.from(d, ch => ch.charCodeAt(0) & 0xff)); });
  observateur.observe(zone);

  function connecter() {
    try { ws?.close(); } catch { /* fermé */ }
    vivant = false;
    c.statut.textContent = 'connexion…';
    const u = new URL(url); u.searchParams.set('cols', term.cols); u.searchParams.set('rows', term.rows);
    ws = new WebSocket(u.href);
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => { c.statut.textContent = 'en attente du poste…'; };
    let premier = true;
    ws.onmessage = ev => {
      if (premier) { premier = false; vivant = true; c.statut.textContent = 'connecté'; taille(); }
      term.write(typeof ev.data === 'string' ? ev.data : new Uint8Array(ev.data));
    };
    ws.onclose = ev => {
      vivant = false;
      c.statut.textContent = ev.code === 1000 && !premier ? 'session terminée' : (ev.reason || 'connexion perdue');
      if (ev.reason && premier) c.dire(ev.reason, true);
    };
    term.focus();
  }
  connecter();
}

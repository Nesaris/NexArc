// Pages de la parité RMM : correctifs (politiques, approbation, anneaux),
// bibliothèque de scripts, supervision fine, rapports, accès par client, et
// les gestionnaires à distance (fichiers, processus, services) de la fiche.
//
// Comme app.js : rien n'est injecté comme balisage, tout passe par h() ; les
// boutons ne s'affichent que pour qui peut agir, et le serveur revérifie tout.
import { h, icone, toast, confirmer, dialogue, feuille, renforcer, ajouterPictos } from '/socle/compte.js';
ajouterPictos({
  fichier: '<path d="M6.5 3.5h7l4 4v13h-11z"/><path d="M13.5 3.5v4h4"/>',
  telecharger: '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/>',
  deposer: '<path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M5 19.5h14"/>',
  engrenage: '<circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/>',
  anneaux: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1"/>',
});

const JOURS = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];
const CATS = { securite: 'Sécurité', systeme: 'Système', applications: 'Applications' };
const APPRO = { auto: 'Automatique', securite: 'Sécurité seulement', manuelle: 'Manuelle' };
const STATUTS = { attente: ['À décider', 'warn'], approuvee: ['Approuvée', 'ok'], refusee: ['Refusée', 'held'] };
const LANGAGES = { powershell: 'PowerShell', cmd: 'Invite de commandes', bash: 'Bash', sh: 'sh', python: 'Python' };
const TYPES_MON = { service: 'Service', processus: 'Processus', journal: 'Journal d\'événements', volume: 'Volume', seuil: 'Seuil (CPU, mémoire, disque, température)' };
const SEV = { info: ['Info', 'idle'], warn: ['Attention', 'warn'], crit: ['Critique', 'held'] };
const deux = n => String(n).padStart(2, '0');
const octets = n => n == null ? '' : n < 1024 ? `${n} o` : n < 1048576 ? `${(n / 1024).toFixed(1)} Ko` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} Mo` : `${(n / 1073741824).toFixed(1)} Go`;
const dateCourte = s => s ? new Date(s * 1000).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—';
const attendre = ms => new Promise(r => setTimeout(r, ms));

export function creerRmm({ api, E, admin, peutAgir, aller, ageDe, champParc, cibleTexte }) {
  const sur = fn => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, true); } };
  const tag = (texte, classe = '') => h('span', { class: 'tag ' + classe }, h('i', { class: 'd' }), texte);
  const enTete = (titre, lede, ...actions) => h('div', { class: 'headrow' }, h('div', {}, h('h1', { class: 'title', text: titre }), h('p', { class: 'lede', text: lede })), actions.length ? h('div', { class: 'actions' }, actions) : null);
  const carte = (titre, note, ...corps) => h('div', { class: 'card' }, h('header', {}, h('h2', { text: titre }), note != null ? h('span', { class: 'note', text: String(note) }) : null), ...corps);

  // Une liste : cinq lignes, puis « Afficher plus » (par vingt).
  function listePlus(items, ligne, { vide = 'Rien à afficher.', n = 5 } = {}) {
    const boite = h('div', { class: 'nx-rl' });
    let montre = n;
    const peindre = () => {
      if (!items.length) return boite.replaceChildren(h('p', { class: 'vide', text: vide }));
      const reste = items.length - montre;
      boite.replaceChildren(...items.slice(0, montre).map(ligne),
        ...(reste > 0 ? [h('button', { class: 'nx-rl-plus', type: 'button', onclick: () => { montre += 20; peindre(); } }, `Afficher plus (${reste})`)] : []));
    };
    peindre();
    return boite;
  }
  const boutonsLigne = (titre, acts) => acts.length ? [
    ...acts.map(x => h('button', { class: 'btn sm flat cache-s' + (x.danger ? ' danger' : ''), type: 'button', onclick: sur(x.agir), text: x.texte })),
    h('button', { class: 'btn sm flat seul-s', type: 'button', 'aria-label': 'Actions', onclick: sur(() => feuille(titre, acts)) }, icone('actions', 16)),
  ] : [];

  // Choix d'une cible : tout le parc, un parc, un système, un poste.
  function champCible(v = { cible: 'tous', cible_val: '' }) {
    const cible = h('select', { class: 'field', 'aria-label': 'Cible' }, [['tous', 'Tous les postes'], ['site', 'Un parc'], ['oskind', 'Un système'], ['host', 'Un poste']].map(([k, t]) => h('option', { value: k, text: t, selected: k === v.cible })));
    const os = h('select', { class: 'field', 'aria-label': 'Système' }, [['win', 'Windows'], ['lin', 'Linux'], ['mac', 'macOS'], ['srv', 'Serveurs']].map(([k, t]) => h('option', { value: k, text: t, selected: v.cible === 'oskind' && k === v.cible_val })));
    const poste = h('select', { class: 'field', 'aria-label': 'Poste' }, E.machines.filter(m => m.source === 'agent').map(m => h('option', { value: m.host, text: m.host, selected: v.cible === 'host' && m.host === v.cible_val })));
    const parc = champParc(v.cible === 'site' ? v.cible_val : (E.parcs[0]?.nom || 'Agents'));
    const zone = h('div', {});
    const montrer = () => zone.replaceChildren(...(cible.value === 'site' ? [parc.el] : cible.value === 'oskind' ? [os] : cible.value === 'host' ? [poste] : []));
    cible.addEventListener('change', montrer);
    montrer();
    return { el: h('div', { class: 'row2 mt9' }, cible, zone), valeur: () => ({ cible: cible.value, cible_val: cible.value === 'site' ? parc.valeur() : cible.value === 'oskind' ? os.value : cible.value === 'host' ? poste.value : '' }) };
  }
  const libelle = (t, champ, aide) => h('label', { class: 'nx-lab' }, h('span', { text: t }), champ, aide ? h('small', { class: 'hint', text: aide }) : null);

  // ── Correctifs ────────────────────────────────────────────────────────────
  async function pageCorrectifs() {
    const d = await api.get('/api/correctifs');
    const page = h('div', { class: 'page' });
    let onglet = E.ongletCorrectifs || 'maj', filtre = E.filtreCorrectifs || 'attente';
    const corps = h('div', {});
    const peindre = () => {
      E.ongletCorrectifs = onglet; E.filtreCorrectifs = filtre;
      onglets.querySelectorAll('.dtab').forEach(b => b.classList.toggle('on', b.dataset.o === onglet));
      corps.replaceChildren(onglet === 'maj' ? vueMaj() : vuePolitiques());
    };
    const onglets = h('div', { class: 'dtabs' }, [['maj', 'Mises à jour'], ['pol', 'Politiques']].map(([o, t]) => h('button', { class: 'dtab', type: 'button', dataset: { o }, text: t, onclick: () => { onglet = o; peindre(); } })));
    const recharger = async (x) => { Object.assign(d, x); peindre(); };

    function vueMaj() {
      const compte = s => d.maj.filter(u => s === 'tout' || u.statut === s).length;
      const seg = h('div', { class: 'nx-seg', role: 'tablist', 'aria-label': 'Décision' }, [['attente', 'À décider'], ['approuvee', 'Approuvées'], ['refusee', 'Refusées'], ['tout', 'Toutes']]
        .map(([v, t]) => h('button', { type: 'button', role: 'tab', class: v === filtre ? 'on' : '', 'aria-selected': String(v === filtre), text: `${t} · ${compte(v)}`, onclick: () => { filtre = v; peindre(); } })));
      const items = d.maj.filter(u => filtre === 'tout' || u.statut === filtre)
        .sort((a, b) => (b.securite - a.securite) || (b.postes - a.postes) || a.nom.localeCompare(b.nom));
      const decider = (u, statut) => async () => recharger(await api.post('/api/correctifs/decision', { cles: [u.cle], statut }));
      const appliquer = u => async () => {
        if (!await confirmer(`Installer « ${u.nom} » maintenant ?`, `Hors politique : la mise à jour part tout de suite sur les ${u.postes} poste(s) qui l'attendent.`, { oui: 'Installer' })) return;
        const r = await api.post('/api/correctifs/appliquer', { cles: [u.cle] });
        d.maj = r.maj; peindre(); toast(`Envoyée sur ${r.postes} poste(s).`);
      };
      const ligne = u => {
        const [st, cl] = STATUTS[u.statut] || [u.statut, ''];
        const suivi = [u.postes ? `${u.postes} en attente` : null, u.en_cours ? `${u.en_cours} en cours` : null, u.reussis ? `${u.reussis} installée(s)` : null, u.echecs ? `${u.echecs} échec(s)` : null].filter(Boolean).join(' · ');
        const acts = [
          ...(admin && u.statut !== 'approuvee' ? [{ texte: 'Approuver', agir: decider(u, 'approuvee') }] : []),
          ...(admin && u.statut !== 'refusee' ? [{ texte: 'Refuser', danger: true, agir: decider(u, 'refusee') }] : []),
          ...(admin && u.statut !== 'attente' ? [{ texte: 'Remettre à décider', agir: decider(u, 'attente') }] : []),
          ...(peutAgir && u.statut !== 'refusee' && u.postes ? [{ texte: 'Installer', agir: appliquer(u) }] : []),
        ];
        return h('div', { class: 'flowrow' },
          h('span', { class: 'itile' + (u.securite ? ' hot' : '') }, icone(u.securite ? 'bouclier' : u.kind === 'Application' ? 'fenetres' : 'correctif')),
          h('div', {}, h('strong', { text: u.nom }), h('small', { text: `${CATS[u.categorie]} · ${u.ident}${suivi ? ' · ' + suivi : ''}${u.decide_par ? ` · ${st.toLowerCase()} par ${u.decide_par}` : ''}` })),
          h('div', { class: 'fin' }, tag(st, cl), ...boutonsLigne(u.nom, acts)));
      };
      const toutApprouver = admin && filtre === 'attente' && items.length ? h('button', { class: 'btn sm', type: 'button', onclick: sur(async () => {
        const secu = items.filter(u => u.securite);
        if (!secu.length) return toast('Aucune mise à jour de sécurité à décider.');
        if (!await confirmer(`Approuver ${secu.length} mise(s) à jour de sécurité ?`, 'Elles partiront dans la prochaine fenêtre de chaque politique.', { oui: 'Approuver' })) return;
        recharger(await api.post('/api/correctifs/decision', { cles: secu.map(u => u.cle), statut: 'approuvee' }));
      }) }, 'Approuver la sécurité') : null;
      return h('div', {},
        h('div', { class: 'nx-barre' }, seg, toutApprouver),
        carte('Mises à jour remontées', items.length, listePlus(items, ligne, { vide: filtre === 'attente' ? 'Rien à décider : chaque mise à jour remontée a sa décision.' : 'Aucune mise à jour ici.' })));
    }

    function vuePolitiques() {
      const fenetre = p => {
        const j = p.jours === 127 ? 'chaque jour' : p.jours === 62 ? 'du lundi au vendredi' : p.jours === 65 ? 'le week-end' : JOURS.filter((_, i) => p.jours & (1 << i)).join(', ');
        return p.duree_h >= 24 ? `${j}, toute la journée` : `${j}, ${deux(p.heure)}h–${deux((p.heure + p.duree_h) % 24)}h`;
      };
      const ligne = p => {
        const acts = admin ? [
          { texte: 'Modifier', agir: () => dialoguePolitique(p) },
          { texte: p.actif ? 'Suspendre' : 'Activer', agir: async () => recharger(await api.post(`/api/correctifs/politiques/${p.id}/actif`, { actif: !p.actif })) },
          { texte: 'Supprimer', danger: true, agir: async () => { if (await confirmer(`Supprimer « ${p.nom} » ?`, 'Ses postes ne recevront plus de mises à jour par elle.', { danger: true, oui: 'Supprimer' })) recharger(await api.del(`/api/correctifs/politiques/${p.id}`)); } },
        ] : [];
        return h('div', { class: 'flowrow' },
          h('span', { class: 'itile' + (p.actif ? ' key' : ''), title: `Anneau ${p.anneau}` }, h('b', { class: 'nx-anneau', text: String(p.anneau) })),
          h('div', {}, h('strong', { text: p.nom }),
            h('small', { text: `${cibleTexte(p)} (${p.postes} poste${p.postes > 1 ? 's' : ''}) · ${p.categories.map(c => CATS[c]).join(', ')} · approbation ${APPRO[p.approbation].toLowerCase()}${p.delai_jours ? ` · après ${p.delai_jours} j` : ''}` }),
            h('small', { text: `Fenêtre : ${fenetre(p)}${p.redemarrage === 'si-requis' ? ' · redémarre si besoin' : ''}${p.dernier_passage ? ` · ${ageDe(p.dernier_passage)} : ${p.dernier_statut}` : ''}` })),
          h('div', { class: 'fin' }, p.actif ? tag('Active', 'ok') : tag('Suspendue', 'idle'), ...boutonsLigne(p.nom, acts)));
      };
      return h('div', {},
        h('div', { class: 'note info mb12' }, icone('anneaux', 16), h('div', { text: 'Anneaux : une mise à jour n\'atteint l\'anneau 2 qu\'après une installation réussie et aucun échec dans l\'anneau 1 (puis le délai de la politique). Commence par quelques postes pilotes en anneau 1.' })),
        carte('Politiques', d.politiques.length, listePlus(d.politiques, ligne, { vide: admin ? 'Aucune politique : les mises à jour ne partent qu\'à la main.' : 'Aucune politique.' })));
    }

    async function dialoguePolitique(p = null) {
      const v = p || { nom: '', cible: 'tous', cible_val: '', anneau: 1, categories: ['securite'], approbation: 'securite', delai_jours: 0, jours: 127, heure: 2, duree_h: 4, redemarrage: 'jamais' };
      const nom = h('input', { class: 'field', maxlength: 60, value: v.nom, placeholder: 'Nom (ex. Pilotes, Serveurs)' });
      const cible = champCible(v);
      const anneau = h('select', { class: 'field' }, [1, 2, 3, 4, 5].map(n => h('option', { value: n, text: `Anneau ${n}`, selected: n === v.anneau })));
      const delai = h('input', { class: 'field', type: 'number', min: 0, max: 60, value: v.delai_jours });
      const cats = Object.entries(CATS).map(([k, t]) => { const c = h('input', { type: 'checkbox', checked: v.categories.includes(k) }); c.dataset.k = k; return h('label', { class: 'chk' }, c, t); });
      const appro = h('select', { class: 'field' }, Object.entries(APPRO).map(([k, t]) => h('option', { value: k, text: t, selected: k === v.approbation })));
      const jours = JOURS.map((t, i) => { const c = h('input', { type: 'checkbox', checked: !!(v.jours & (1 << i)) }); c.dataset.i = i; return h('label', { class: 'chk' }, c, t); });
      const heure = h('select', { class: 'field' }, Array.from({ length: 24 }, (_, i) => h('option', { value: i, text: `à partir de ${deux(i)}h`, selected: i === v.heure })));
      const duree = h('select', { class: 'field' }, [1, 2, 3, 4, 6, 8, 12, 24].map(n => h('option', { value: n, text: n === 24 ? 'toute la journée' : `pendant ${n} h`, selected: n === v.duree_h })));
      const redem = h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: v.redemarrage === 'si-requis' }), 'Redémarrer le poste si une mise à jour le demande');
      const err = h('p', { class: 'erreur', role: 'alert' });
      const ok = await dialogue({ titre: p ? `Modifier « ${p.nom} »` : 'Nouvelle politique de correctifs', large: true, contenu: [
        nom, cible.el,
        h('div', { class: 'row2 mt9' }, libelle('Anneau', anneau), libelle('Délai après l\'anneau précédent (jours)', delai)),
        libelle('Catégories', h('div', { class: 'nx-chks' }, cats)),
        libelle('Approbation', appro, 'Automatique : tout part. Sécurité seulement : les correctifs de sécurité partent seuls, le reste attend ton accord. Manuelle : rien sans accord.'),
        libelle('Fenêtre de maintenance (heure du serveur)', h('div', { class: 'nx-chks' }, jours)),
        h('div', { class: 'row2 mt9' }, heure, duree), h('div', { class: 'mt9' }, redem), err],
      boutons: [{ texte: 'Annuler', classe: 'flat', valeur: false }, { texte: p ? 'Enregistrer' : 'Créer', classe: 'solid', agir: async () => {
        const corps = { nom: nom.value.trim(), ...cible.valeur(), anneau: Number(anneau.value), delai_jours: Number(delai.value) || 0,
          categories: cats.map(l => l.firstChild).filter(c => c.checked).map(c => c.dataset.k), approbation: appro.value,
          jours: jours.map(l => l.firstChild).reduce((n, c) => n | (c.checked ? 1 << Number(c.dataset.i) : 0), 0),
          heure: Number(heure.value), duree_h: Number(duree.value), redemarrage: redem.firstChild.checked ? 'si-requis' : 'jamais' };
        if (!corps.nom) { err.textContent = 'Donne un nom.'; return false; }
        if (!corps.jours) { err.textContent = 'Choisis au moins un jour.'; return false; }
        try { Object.assign(d, p ? await api.put(`/api/correctifs/politiques/${p.id}`, corps) : await api.post('/api/correctifs/politiques', corps)); return true; } catch (e) { err.textContent = e.message; return false; }
      } }] });
      if (ok) { onglet = 'pol'; peindre(); toast(p ? 'Politique enregistrée.' : 'Politique créée.'); }
    }

    page.append(enTete('Correctifs', 'Mises à jour système et applicatives remontées par les agents. Les politiques décident quoi installer, où, quand et dans quel ordre.',
      admin ? h('button', { class: 'btn solid', type: 'button', onclick: sur(() => dialoguePolitique()) }, icone('plus', 15), 'Nouvelle politique') : null), onglets, corps);
    peindre();
    return page;
  }

  // ── Scripts ───────────────────────────────────────────────────────────────
  async function pageScripts() {
    const d = await api.get('/api/scripts');
    let lancements = [];
    if (admin) { try { lancements = (await api.get('/api/lancements')).lancements; } catch { lancements = []; } }
    const lib = h('div', {}), hist = h('div', {});
    const peindre = () => {
      lib.replaceChildren(carte('Bibliothèque', d.scripts.length, listePlus(d.scripts, ligneScript, { vide: 'Aucun script.' })));
      hist.replaceChildren(admin ? carte('Derniers lancements', lancements.length, listePlus(lancements, ligneLancement, { vide: 'Aucun lancement pour l\'instant.' })) : '');
    };
    const ligneScript = s => {
      const acts = admin ? [
        ...(d.exec ? [{ texte: 'Lancer', agir: () => dialogueLancer(s) }] : []),
        { texte: 'Modifier', agir: () => dialogueScript(s) },
        { texte: 'Supprimer', danger: true, agir: async () => { if (await confirmer(`Supprimer « ${s.nom} » ?`, 'Le script quitte la bibliothèque ; ses résultats passés restent.', { danger: true, oui: 'Supprimer' })) { d.scripts = (await api.del(`/api/scripts/${s.id}`)).scripts; peindre(); } } },
      ] : [];
      return h('div', { class: 'flowrow' },
        h('span', { class: 'itile' }, icone(['bash', 'sh'].includes(s.langage) ? 'terminal' : 'code')),
        h('div', {}, h('strong', { text: s.nom }), h('small', { text: [LANGAGES[s.langage], `${s.lignes} ligne${s.lignes > 1 ? 's' : ''}`, s.parametres.length ? `paramètres : ${s.parametres.map(p => p.nom).join(', ')}` : null, s.description].filter(Boolean).join(' · ') })),
        h('div', { class: 'fin' }, ...boutonsLigne(s.nom, acts)));
    };
    const ligneLancement = l => h('div', { class: 'flowrow' },
      h('span', { class: 'itile' + (l.echec ? ' hot' : l.attente ? '' : ' key') }, icone('play')),
      h('div', {}, h('strong', { text: l.nom }), h('small', { text: `${ageDe(l.cree)} · ${l.auteur} · ${l.postes} poste${l.postes > 1 ? 's' : ''}` })),
      h('div', { class: 'fin' }, l.attente ? tag(`${l.attente} en cours`, 'warn') : null, l.echec ? tag(`${l.echec} échec(s)`, 'held') : null, l.fait ? tag(`${l.fait} réussi(s)`, 'ok') : null,
        h('button', { class: 'btn sm flat', type: 'button', onclick: sur(() => voirLancement(l.id)) }, 'Résultats')));

    async function voirLancement(ref) {
      const r = await api.get(`/api/lancements/${ref}`);
      const ligne = x => h('div', { class: 'joblog' },
        h('div', { class: 'jobhead' }, h('b', { text: x.machine.host }), tag(x.status === 'fait' ? `réussi (${x.rc})` : x.status === 'echec' ? `échec (${x.rc ?? '—'})` : 'en cours', x.status === 'fait' ? 'ok' : x.status === 'echec' ? 'held' : 'warn')),
        x.output ? h('pre', { class: 'jobout', text: x.output }) : null);
      await dialogue({ titre: `${r.nom} · ${dateCourte(r.cree)}`, large: true, contenu: [listePlus(r.resultats, ligne, { vide: 'Aucun poste.' })], boutons: [{ texte: 'Fermer', classe: 'solid', valeur: true }] });
    }

    async function dialogueScript(s = null) {
      const v = s ? (await api.get(`/api/scripts/${s.id}`)).script : { nom: '', description: '', langage: 'powershell', contenu: '', parametres: [], delai_s: 300 };
      const nom = h('input', { class: 'field', maxlength: 80, value: v.nom, placeholder: 'Nom' });
      const desc = h('input', { class: 'field', maxlength: 300, value: v.description, placeholder: 'Ce que fait le script (facultatif)' });
      const langage = h('select', { class: 'field' }, Object.entries(LANGAGES).map(([k, t]) => h('option', { value: k, text: t, selected: k === v.langage })));
      const delai = h('select', { class: 'field' }, [[60, '1 min'], [300, '5 min'], [900, '15 min'], [1800, '30 min'], [3600, '1 h']].map(([n, t]) => h('option', { value: n, text: `Délai : ${t}`, selected: n === v.delai_s })));
      const contenu = h('textarea', { class: 'field mono nx-code', rows: 12, spellcheck: false, placeholder: 'Le script. Les paramètres arrivent en variables : $env:NEXARC_NOM (PowerShell), %NEXARC_NOM% (cmd), "$NEXARC_NOM" (bash, sh), os.environ["NEXARC_NOM"] (Python).' });
      contenu.value = v.contenu;
      const params = h('div', {});
      const ajouterParam = (p = { nom: '', libelle: '', defaut: '', requis: false }) => {
        const n = h('input', { class: 'field mono', maxlength: 31, value: p.nom, placeholder: 'NOM', 'aria-label': 'Nom du paramètre' });
        const l = h('input', { class: 'field', maxlength: 80, value: p.libelle, placeholder: 'Libellé', 'aria-label': 'Libellé' });
        const df = h('input', { class: 'field', maxlength: 2000, value: p.defaut, placeholder: 'Valeur par défaut', 'aria-label': 'Valeur par défaut' });
        const rq = h('input', { type: 'checkbox', checked: p.requis, 'aria-label': 'Requis' });
        const ligne = h('div', { class: 'nx-param' }, n, l, df, h('label', { class: 'chk' }, rq, 'requis'),
          h('button', { class: 'ghost', type: 'button', 'aria-label': 'Retirer', onclick: () => ligne.remove() }, icone('corbeille', 15)));
        ligne.lire = () => ({ nom: n.value.trim().toUpperCase(), libelle: l.value.trim(), defaut: df.value, requis: rq.checked });
        params.append(ligne);
      };
      v.parametres.forEach(ajouterParam);
      const err = h('p', { class: 'erreur', role: 'alert' });
      const ok = await dialogue({ titre: s ? `Modifier « ${s.nom} »` : 'Nouveau script', large: true, contenu: [
        nom, h('div', { class: 'mt9' }, desc), h('div', { class: 'row2 mt9' }, langage, delai), h('div', { class: 'mt9' }, contenu),
        libelle('Paramètres', params, 'Passés en variables d\'environnement NEXARC_<NOM>, jamais recopiés dans le texte du script.'),
        h('button', { class: 'btn sm flat mt8', type: 'button', onclick: () => ajouterParam() }, icone('plus', 14), 'Ajouter un paramètre'), err],
      boutons: [{ texte: 'Annuler', classe: 'flat', valeur: false }, { texte: s ? 'Enregistrer' : 'Créer', classe: 'solid', agir: async () => {
        const corps = { nom: nom.value.trim(), description: desc.value.trim(), langage: langage.value, contenu: contenu.value, delai_s: Number(delai.value), parametres: [...params.children].map(x => x.lire()).filter(p => p.nom) };
        if (!corps.nom || !corps.contenu.trim()) { err.textContent = 'Un nom et un script.'; return false; }
        try { d.scripts = (s ? await api.put(`/api/scripts/${s.id}`, corps) : await api.post('/api/scripts', corps)).scripts; return true; } catch (e) { err.textContent = e.message; return false; }
      } }] });
      if (ok) { peindre(); toast(s ? 'Script enregistré.' : 'Script ajouté.'); }
    }

    async function dialogueLancer(s) {
      const champs = s.parametres.map(p => { const i = h('input', { class: 'field', value: p.defaut, placeholder: p.requis ? 'requis' : 'facultatif' }); i.dataset.nom = p.nom; return libelle(p.libelle || p.nom, i); });
      const cible = champCible({ cible: E.courante && E.machines.find(m => m.id === E.courante) ? 'host' : 'tous', cible_val: E.machines.find(m => m.id === E.courante)?.host || '' });
      const err = h('p', { class: 'erreur', role: 'alert' });
      let r = null;
      const ok = await dialogue({ titre: `Lancer « ${s.nom} »`, large: true, contenu: [
        h('p', { class: 'hint mt0', text: `${LANGAGES[s.langage]}, exécuté en administrateur sur chaque poste visé (avec agent).` }), ...champs, cible.el, err],
      boutons: [{ texte: 'Annuler', classe: 'flat', valeur: false }, { texte: 'Lancer', classe: 'solid', agir: async () => {
        const params = Object.fromEntries(champs.map(l => l.querySelector('input')).map(i => [i.dataset.nom, i.value]));
        try { r = await api.post(`/api/scripts/${s.id}/lancer`, { ...cible.valeur(), params }); return true; } catch (e) { err.textContent = e.message; return false; }
      } }] });
      if (!ok || !r) return;
      toast(`Lancé sur ${r.postes} poste(s).`);
      try { lancements = (await api.get('/api/lancements')).lancements; } catch { /* la liste suivra */ }
      peindre();
      voirLancement(r.lancement);
    }

    peindre();
    return h('div', { class: 'page' },
      enTete('Scripts', 'Bibliothèque de scripts PowerShell, cmd, bash, sh et Python, avec leurs paramètres. Un lancement part sur un poste, un parc ou tout le parc ; les résultats reviennent ici.',
        admin ? h('button', { class: 'btn solid', type: 'button', onclick: sur(() => dialogueScript()) }, icone('plus', 15), 'Nouveau script') : null),
      !d.exec ? h('div', { class: 'note warn mb12' }, icone('alerte', 16), h('div', { text: 'Scripts désactivés sur cette instance (NEXARC_ALLOW_EXEC=0) : la bibliothèque se lit, rien ne se lance.' }))
        : !admin ? h('div', { class: 'note info mb12' }, icone('cadenas', 16), h('div', { text: 'Lancer un script revient à un administrateur, après confirmation de son identité.' })) : null,
      lib, hist);
  }

  // ── Supervision ───────────────────────────────────────────────────────────
  async function pageSupervision() {
    const d = await api.get('/api/moniteurs');
    const liste = h('div', {});
    const peindre = () => liste.replaceChildren(carte('Moniteurs', d.moniteurs.length, listePlus(d.moniteurs, ligne, { vide: admin ? 'Aucun moniteur. Surveille un service, un processus, un journal d\'événements, un volume ou un seuil.' : 'Aucun moniteur.' })));
    const resume = m => {
      const p = m.params;
      return { service: `service ${p.nom}`, processus: `processus ${p.nom}${p.absent ? ' (doit être absent)' : ''}`, journal: `${p.journal}, ${p.niveau}${p.ids ? ` (ID ${p.ids})` : ''}${p.source ? `, source ${p.source}` : ''} : ${p.seuil}+ en ${p.minutes} min`,
        volume: `${p.chemin} au-delà de ${p.max} %`, seuil: `${{ cpu: 'processeur', ram: 'mémoire', disk: 'disque', temp: 'température' }[p.mesure]} au-delà de ${p.max} ${p.mesure === 'temp' ? '°C' : '%'}${p.minutes ? ` pendant ${p.minutes} min` : ''}` }[m.type];
    };
    const ligne = m => {
      const acts = admin ? [
        { texte: 'Modifier', agir: () => dialogueMoniteur(m) },
        { texte: m.actif ? 'Suspendre' : 'Activer', agir: async () => { d.moniteurs = (await api.post(`/api/moniteurs/${m.id}/actif`, { actif: !m.actif })).moniteurs; peindre(); } },
        { texte: 'Supprimer', danger: true, agir: async () => { if (await confirmer(`Supprimer « ${m.nom} » ?`, 'Ses alertes ouvertes sont résolues.', { danger: true, oui: 'Supprimer' })) { d.moniteurs = (await api.del(`/api/moniteurs/${m.id}`)).moniteurs; peindre(); } } },
      ] : [];
      const [sv, sc] = SEV[m.sev];
      return h('div', { class: 'flowrow' },
        h('span', { class: 'itile' + (m.en_defaut ? ' hot' : m.actif ? ' key' : '') }, icone('pouls')),
        h('div', {}, h('button', { class: 'ligne-choix', type: 'button', onclick: sur(() => voirMoniteur(m)) }, h('strong', { text: m.nom }), h('small', { text: `${TYPES_MON[m.type]} · ${resume(m)} · ${cibleTexte(m)} · ${sv.toLowerCase()}` }))),
        h('div', { class: 'fin' }, !m.actif ? tag('Suspendu', 'idle') : m.en_defaut ? tag(`${m.en_defaut} en défaut`, sc) : m.evalues ? tag(`${m.evalues} OK`, 'ok') : tag('En attente', 'idle'), ...boutonsLigne(m.nom, acts)));
    };
    async function voirMoniteur(m) {
      const r = await api.get(`/api/moniteurs/${m.id}`);
      const ligneE = e => h('div', { class: 'flowrow' }, h('span', { class: 'itile' + (e.ok ? '' : ' hot') }, icone(e.ok ? 'bouclier' : 'alerte')),
        h('div', {}, h('strong', { text: e.machine.host }), h('small', { text: `${e.valeur || '—'} · depuis ${ageDe(e.depuis)}` })), h('div', { class: 'fin' }, tag(e.ok ? 'OK' : 'En défaut', e.ok ? 'ok' : SEV[m.sev][1])));
      await dialogue({ titre: m.nom, large: true, contenu: [h('p', { class: 'hint mt0', text: resume(m) }), listePlus(r.etats, ligneE, { vide: 'Aucun poste n\'a encore été évalué (au plus une remontée d\'attente).' })], boutons: [{ texte: 'Fermer', classe: 'solid', valeur: true }] });
    }
    async function dialogueMoniteur(m = null) {
      const v = m || { nom: '', type: 'service', cible: 'tous', cible_val: '', params: {}, sev: 'warn' };
      const nom = h('input', { class: 'field', maxlength: 60, value: v.nom, placeholder: 'Nom (ex. Serveur web arrêté)' });
      const type = h('select', { class: 'field' }, Object.entries(TYPES_MON).map(([k, t]) => h('option', { value: k, text: t, selected: k === v.type })));
      const sev = h('select', { class: 'field' }, Object.entries(SEV).map(([k, [t]]) => h('option', { value: k, text: `Gravité : ${t}`, selected: k === v.sev })));
      const cible = champCible(v);
      const zone = h('div', {});
      const p = v.params || {};
      const f = {
        nom: h('input', { class: 'field mono', maxlength: 121, value: p.nom || '', placeholder: 'nginx, Spooler, sshd…' }),
        absent: h('input', { type: 'checkbox', checked: !!p.absent }),
        journal: h('select', { class: 'field' }, ['System', 'Application', 'Security', 'syslog'].map(k => h('option', { value: k, text: k === 'syslog' ? 'syslog / journald (Linux)' : `${k} (Windows)`, selected: k === p.journal }))),
        niveau: h('select', { class: 'field' }, [['critique', 'Critique'], ['erreur', 'Erreur et plus'], ['avertissement', 'Avertissement et plus']].map(([k, t]) => h('option', { value: k, text: t, selected: k === (p.niveau || 'erreur') }))),
        ids: h('input', { class: 'field mono', value: p.ids || '', placeholder: 'ID d\'événements : 41, 6008 (facultatif)' }),
        source: h('input', { class: 'field mono', value: p.source || '', placeholder: 'Source (facultatif)' }),
        seuil: h('input', { class: 'field', type: 'number', min: 1, max: 10000, value: p.seuil || 1 }),
        minutes: h('input', { class: 'field', type: 'number', min: 0, max: 1440, value: p.minutes ?? (v.type === 'seuil' ? 10 : 60) }),
        chemin: h('input', { class: 'field mono', value: p.chemin || '', placeholder: 'C:\\ ou /var' }),
        max: h('input', { class: 'field', type: 'number', min: 1, max: 100, value: p.max || 90 }),
        mesure: h('select', { class: 'field' }, [['cpu', 'Processeur'], ['ram', 'Mémoire'], ['disk', 'Disque système'], ['temp', 'Température (°C)']].map(([k, t]) => h('option', { value: k, text: t, selected: k === p.mesure }))),
      };
      const montrer = () => zone.replaceChildren(...({
        service: [libelle('Nom du service', f.nom, 'Windows : nom court (Spooler). Linux : unité systemd (nginx). macOS : libellé launchd.')],
        processus: [libelle('Nom du processus', f.nom), h('label', { class: 'chk mt9' }, f.absent, 'Alerter s\'il tourne (au lieu de s\'il manque)')],
        journal: [h('div', { class: 'row2 mt9' }, f.journal, f.niveau), h('div', { class: 'row2 mt9' }, f.ids, f.source), h('div', { class: 'row2 mt9' }, libelle('Alerter à partir de (événements)', f.seuil), libelle('Sur les dernières (minutes)', f.minutes))],
        volume: [h('div', { class: 'row2 mt9' }, libelle('Volume', f.chemin), libelle('Alerter au-delà de (%)', f.max))],
        seuil: [h('div', { class: 'row2 mt9' }, f.mesure, libelle(f.mesure.value === 'temp' ? 'Au-delà de (°C)' : 'Au-delà de (%)', f.max)), libelle('Pendant au moins (minutes)', f.minutes)],
      }[type.value]));
      type.addEventListener('change', () => { if (type.value === 'seuil' && !m) f.minutes.value = 10; montrer(); });
      // Température : un seuil en °C (jusqu'à 130), 85 par défaut.
      f.mesure.addEventListener('change', () => {
        const temp = f.mesure.value === 'temp';
        f.max.max = temp ? 130 : 100;
        if (!m) f.max.value = temp ? 85 : 90;
        montrer();
      });
      if (p.mesure === 'temp') f.max.max = 130;
      montrer();
      const err = h('p', { class: 'erreur', role: 'alert' });
      const ok = await dialogue({ titre: m ? `Modifier « ${m.nom} »` : 'Nouveau moniteur', large: true, contenu: [nom, h('div', { class: 'row2 mt9' }, type, sev), zone, cible.el, err],
        boutons: [{ texte: 'Annuler', classe: 'flat', valeur: false }, { texte: m ? 'Enregistrer' : 'Créer', classe: 'solid', agir: async () => {
          const n = x => Number(x.value);
          const params = { service: { nom: f.nom.value.trim() }, processus: { nom: f.nom.value.trim(), absent: f.absent.checked },
            journal: { journal: f.journal.value, niveau: f.niveau.value, ids: f.ids.value.trim(), source: f.source.value.trim(), seuil: n(f.seuil), minutes: n(f.minutes) },
            volume: { chemin: f.chemin.value.trim(), max: n(f.max) }, seuil: { mesure: f.mesure.value, max: n(f.max), minutes: n(f.minutes) } }[type.value];
          const corps = { nom: nom.value.trim(), type: type.value, sev: sev.value, params, ...cible.valeur() };
          if (!corps.nom) { err.textContent = 'Donne un nom.'; return false; }
          try { d.moniteurs = (m ? await api.put(`/api/moniteurs/${m.id}`, corps) : await api.post('/api/moniteurs', corps)).moniteurs; return true; } catch (e) { err.textContent = e.message; return false; }
        } }] });
      if (ok) { peindre(); toast(m ? 'Moniteur enregistré.' : 'Moniteur créé : les agents l\'évaluent dès leur prochaine remontée.'); }
    }
    peindre();
    const enDefaut = d.moniteurs.reduce((n, m) => n + (m.actif ? m.en_defaut : 0), 0);
    return h('div', { class: 'page' },
      enTete('Supervision', 'Services, processus, journaux d\'événements, volumes et seuils, vérifiés à chaque remontée. Un défaut ouvre une alerte, qui se résout d\'elle-même.',
        admin ? h('button', { class: 'btn solid', type: 'button', onclick: sur(() => dialogueMoniteur()) }, icone('plus', 15), 'Nouveau moniteur') : null),
      h('div', { class: 'metricgrid' },
        h('div', { class: 'mcard' }, h('div', { class: 'lbl' }, icone('pouls', 15), 'Moniteurs actifs'), h('div', { class: 'val' }, h('span', { text: String(d.moniteurs.filter(m => m.actif).length) }))),
        h('div', { class: 'mcard' }, h('div', { class: 'lbl' }, icone('alerte', 15), 'Postes en défaut'), h('div', { class: 'val' }, h('span', { text: String(enDefaut) }))),
        h('div', { class: 'mcard' }, h('div', { class: 'lbl' }, icone('bouclier', 15), 'Évaluations OK'), h('div', { class: 'val' }, h('span', { text: String(d.moniteurs.reduce((n, m) => n + m.evalues - m.en_defaut, 0)) })))),
      liste);
  }
  // Les moniteurs d'un poste, sur sa fiche.
  function carteMoniteurs(m) {
    const corps = h('div', {}, h('p', { class: 'hint pad', text: 'Lecture…' }));
    api.get(`/api/machines/${m.id}/moniteurs`).then(r => corps.replaceChildren(listePlus(r.moniteurs, x => h('div', { class: 'flowrow' },
      h('span', { class: 'itile' + (x.ok ? '' : ' hot') }, icone('pouls')), h('div', {}, h('strong', { text: x.nom }), h('small', { text: `${TYPES_MON[x.type]} · ${x.valeur || '—'} · ${ageDe(x.at)}` })),
      h('div', { class: 'fin' }, tag(x.ok ? 'OK' : 'En défaut', x.ok ? 'ok' : SEV[x.sev][1]))), { vide: 'Aucun moniteur ne vise ce poste.' })))
      .catch(e => corps.replaceChildren(h('p', { class: 'hint pad', text: e.message })));
    return carte('Supervision', null, corps);
  }

  // ── Rapports ──────────────────────────────────────────────────────────────
  function pageRapports() {
    const R = [
      ['inventaire', 'Inventaire', 'Chaque poste : système, matériel (fabricant, modèle, série, processeur, mémoire), adresse, parc, dernier contact.', 'document'],
      ['conformite', 'Conformité', 'Posture de chaque poste : antivirus, pare-feu, chiffrement, correctifs de sécurité en attente, risque, alertes ouvertes.', 'bouclier'],
      ['correctifs', 'Correctifs', 'Chaque mise à jour : décision, postes en attente, installations réussies et échecs.', 'correctif'],
    ];
    const lienR = (type, format) => h('a', { class: 'btn sm' + (format === 'pdf' ? ' solid' : ''), href: `/api/rapports?type=${type}&format=${format}`, download: '' }, icone('telecharger', 14), format.toUpperCase());
    return h('div', { class: 'page' },
      enTete('Rapports', 'Pour un client, un audit ou une archive : en PDF à transmettre, en CSV pour un tableur. Ils couvrent les postes que ton compte voit.'),
      h('div', { class: 'grille' }, R.map(([t, titre, texte, ic]) => h('div', { class: 'card' },
        h('header', {}, h('h2', {}, titre)), h('div', { class: 'cardbody' },
          h('div', { class: 'nx-rapport' }, h('span', { class: 'itile key' }, icone(ic)), h('p', { class: 'hint mt0', text: texte })),
          h('div', { class: 'rowline9 mt10' }, lienR(t, 'pdf'), lienR(t, 'csv')))))));
  }

  // ── Accès par client ──────────────────────────────────────────────────────
  async function pageAcces() {
    const d = await api.get('/api/acces');
    const liste = h('div', {});
    const nomsParcs = refs => refs.map(r => d.parcs.find(p => p.id === r)?.nom).filter(Boolean);
    const peindre = () => liste.replaceChildren(carte('Comptes', d.comptes.length, listePlus(d.comptes.filter(c => c.actif !== false), c => {
      const lim = nomsParcs(d.limites[c.id] || []);
      return h('div', { class: 'flowrow' },
        h('span', { class: 'itile' + (lim.length ? ' key' : '') }, icone(c.role === 'admin' ? 'bouclier' : 'immeuble')),
        h('div', {}, h('strong', { text: c.affichage || c.identifiant }), h('small', { text: c.role === 'admin' ? 'Administrateur : voit tout le parc' : lim.length ? `Limité à : ${lim.join(', ')}` : 'Voit tout le parc' })),
        h('div', { class: 'fin' }, c.role !== 'admin' ? h('button', { class: 'btn sm', type: 'button', onclick: sur(() => limiter(c)) }, lim.length ? 'Modifier' : 'Limiter') : tag('tout', 'idle')));
    }, { vide: 'Aucun compte.' })));
    async function limiter(c) {
      const actuels = new Set(d.limites[c.id] || []);
      const cases = d.parcs.map(p => { const x = h('input', { type: 'checkbox', checked: actuels.has(p.id) }); x.dataset.id = p.id; return h('label', { class: 'chk' }, x, `${p.nom} (${p.postes})`); });
      const err = h('p', { class: 'erreur', role: 'alert' });
      const ok = await dialogue({ titre: `Parcs visibles par ${c.affichage || c.identifiant}`, contenu: [
        h('p', { class: 'hint mt0', text: 'Rien de coché : le compte voit tout le parc. Sinon, il ne voit que les postes, alertes, tâches, activité et rapports de ces parcs, et n\'agit que sur eux.' }),
        h('div', { class: 'nx-chks col' }, cases), err],
      boutons: [{ texte: 'Annuler', classe: 'flat', valeur: false }, { texte: 'Enregistrer', classe: 'solid', agir: async () => {
        try { d.limites = (await api.post('/api/acces', { compte: c.id, parcs: cases.map(l => l.firstChild).filter(x => x.checked).map(x => x.dataset.id) })).limites; return true; } catch (e) { err.textContent = e.message; return false; }
      } }] });
      if (ok) { peindre(); toast('Accès enregistré.'); }
    }
    peindre();
    return h('div', { class: 'page' },
      enTete('Accès par client', 'Limite un compte à certains parcs : un technicien d\'un client ne voit que les postes de ce client. Les administrateurs voient toujours tout.'),
      liste);
  }

  // ── Gestionnaires à distance (onglet de la fiche) ────────────────────────
  async function suivreTache(m, tache, { delai = 90000 } = {}) {
    const fin = Date.now() + delai;
    let pause = 700;
    while (Date.now() < fin) {
      const r = await api.get(`/api/machines/${m.id}/gestion/${tache}`);
      if (r.status === 'fait') return r.donnees;
      if (r.status === 'echec') throw new Error(r.erreur || 'L\'agent a échoué.');
      await attendre(pause); pause = Math.min(2000, pause + 300);
    }
    throw new Error('Pas de réponse de l\'agent (poste occupé ou hors ligne).');
  }
  async function geste(m, corps) {
    const r = await api.post(`/api/machines/${m.id}/gestion`, corps);
    return { ...r, donnees: await suivreTache(m, r.tache) };
  }

  function paneGestion(m) {
    const objets = [['processus', 'Processus'], ['services', 'Services'], ...(admin ? [['fichiers', 'Fichiers']] : [])];
    let objet = 'processus', chemin = '';
    const zone = h('div', {});
    const seg = h('div', { class: 'nx-seg', role: 'tablist', 'aria-label': 'Gestionnaire' }, objets.map(([k, t]) => h('button', { type: 'button', role: 'tab', class: k === objet ? 'on' : '', dataset: { k }, text: t, onclick: () => { objet = k; charger(); } })));
    const filtre = h('input', { class: 'field', type: 'search', placeholder: 'Filtrer', 'aria-label': 'Filtrer' });
    let donnees = null;
    const peindre = () => {
      seg.querySelectorAll('button').forEach(b => { b.classList.toggle('on', b.dataset.k === objet); b.setAttribute('aria-selected', String(b.dataset.k === objet)); });
      if (!donnees) return;
      const q = filtre.value.trim().toLowerCase();
      if (objet === 'processus') {
        const l = donnees.processus.filter(p => !q || p.nom.toLowerCase().includes(q) || String(p.pid) === q || (p.utilisateur || '').toLowerCase().includes(q));
        zone.replaceChildren(carte('Processus', donnees.total, listePlus(l, p => h('div', { class: 'flowrow' },
          h('span', { class: 'itile' }, icone('engrenage')),
          h('div', {}, h('strong', { text: p.nom || '—' }), h('small', { text: `PID ${p.pid}${p.utilisateur ? ' · ' + p.utilisateur : ''} · ${p.cpu} % CPU · ${p.mem_mo} Mo` })),
          h('div', { class: 'fin' }, admin ? h('button', { class: 'btn sm flat danger', type: 'button', onclick: sur(async () => {
            if (!await confirmer(`Arrêter ${p.nom} (${p.pid}) ?`, 'Le processus reçoit une demande d\'arrêt, puis est tué au bout de cinq secondes.', { danger: true, oui: 'Arrêter' })) return;
            const r = await geste(m, { objet: 'processus', op: 'tuer', pid: p.pid });
            toast(r.donnees?.message || 'Processus arrêté.'); charger();
          }) }, 'Arrêter') : null)), { vide: 'Aucun processus.' })));
      } else if (objet === 'services') {
        const l = donnees.services.filter(s => !q || s.nom.toLowerCase().includes(q) || (s.affichage || '').toLowerCase().includes(q));
        zone.replaceChildren(carte('Services', donnees.total, listePlus(l, s => {
          const marche = s.etat === 'running';
          const agir = op => async () => {
            const r = await geste(m, { objet: 'services', op, nom: s.nom });
            toast(`${s.nom} : ${r.donnees?.message || 'fait'}`); charger();
          };
          const acts = admin ? (marche ? [{ texte: 'Redémarrer', agir: agir('redemarrer') }, { texte: 'Arrêter', danger: true, agir: agir('arreter') }] : [{ texte: 'Démarrer', agir: agir('demarrer') }]) : [];
          return h('div', { class: 'flowrow' },
            h('span', { class: 'itile' + (marche ? ' key' : '') }, icone('engrenage')),
            h('div', {}, h('strong', { text: s.nom }), h('small', { text: [s.affichage, s.demarrage].filter(Boolean).join(' · ') || '—' })),
            h('div', { class: 'fin' }, tag(marche ? 'en marche' : s.etat || 'arrêté', marche ? 'ok' : 'idle'), ...boutonsLigne(s.nom, acts)));
        }, { vide: 'Aucun service.' })));
      } else {
        const l = donnees.entrees.filter(e => !q || e.nom.toLowerCase().includes(q));
        const sep = /^[A-Za-z]:|\\/.test(donnees.chemin) ? '\\' : '/';
        const joindre = n => donnees.chemin ? (donnees.chemin.endsWith(sep) ? donnees.chemin + n : donnees.chemin + sep + n) : n;
        const barre = h('div', { class: 'nx-barre' },
          donnees.parent != null ? h('button', { class: 'btn sm', type: 'button', onclick: () => { chemin = donnees.parent; charger(); } }, icone('retour', 14), 'Remonter') : null,
          h('code', { class: 'nx-chemin', text: donnees.chemin || 'Lecteurs' }),
          donnees.chemin ? h('button', { class: 'btn sm', type: 'button', onclick: sur(nouveauDossier) }, icone('dossier', 14), 'Nouveau dossier') : null,
          donnees.chemin ? h('button', { class: 'btn sm', type: 'button', onclick: () => choixFichier.click() }, icone('deposer', 14), 'Déposer un fichier') : null);
        const choixFichier = h('input', { type: 'file', hidden: true, onchange: sur(async () => { const f = choixFichier.files[0]; if (f) await deposer(f, joindre(f.name)); }) });
        async function nouveauDossier() {
          const champ = h('input', { class: 'field', maxlength: 200, placeholder: 'Nom du dossier' });
          const ok = await dialogue({ titre: 'Nouveau dossier', contenu: [champ], boutons: [{ texte: 'Annuler', classe: 'flat', valeur: false }, { texte: 'Créer', classe: 'solid', valeur: true }] });
          if (!ok || !champ.value.trim()) return;
          await geste(m, { objet: 'fichiers', op: 'dossier', chemin: joindre(champ.value.trim()) });
          toast('Dossier créé.'); charger();
        }
        zone.replaceChildren(barre, choixFichier, carte('Contenu', l.length + (donnees.tronque ? '+' : ''), listePlus(l, e => {
          const c = joindre(e.nom);
          const acts = e.dossier ? [] : [{ texte: 'Télécharger', agir: () => telecharger(c) }];
          acts.push({ texte: 'Supprimer', danger: true, agir: async () => {
            if (!await confirmer(`Supprimer ${e.nom} ?`, e.dossier ? 'Seul un dossier vide peut être supprimé.' : 'Le fichier est effacé du poste, sans corbeille.', { danger: true, oui: 'Supprimer' })) return;
            await geste(m, { objet: 'fichiers', op: 'supprimer', chemin: c }); toast(`${e.nom} supprimé.`); charger();
          } });
          return h('div', { class: 'flowrow' },
            h('span', { class: 'itile' }, icone(e.dossier ? 'dossier' : 'fichier')),
            h('div', {}, e.dossier ? h('button', { class: 'ligne-choix', type: 'button', onclick: () => { chemin = c; charger(); } }, h('strong', { text: e.nom })) : h('strong', { text: e.nom }),
              h('small', { text: [e.dossier ? 'dossier' : octets(e.taille), e.modif ? dateCourte(e.modif) : null, e.lien ? 'lien' : null].filter(Boolean).join(' · ') })),
            h('div', { class: 'fin' }, ...boutonsLigne(e.nom, donnees.chemin ? acts : [])));
        }, { vide: 'Dossier vide.' })));
      }
    };
    async function telecharger(c) {
      toast('Demande envoyée à l\'agent…');
      const r = await geste(m, { objet: 'fichiers', op: 'telecharger', chemin: c });
      const a = h('a', { href: `/api/transferts/${r.transfert}`, download: '', hidden: true });
      document.body.append(a); a.click(); a.remove();
    }
    async function deposer(f, c) {
      if (f.size > 25 * 1024 * 1024) return toast('25 Mo au plus.', true);
      const envoyer = () => fetch(`/api/machines/${m.id}/fichiers?chemin=${encodeURIComponent(c)}`, { method: 'POST', credentials: 'same-origin', headers: { 'X-CSRF': api.csrf || '', 'Content-Type': 'application/octet-stream' }, body: f });
      let r = await envoyer();
      let j = await r.json().catch(() => null);
      if (r.status === 403 && j?.details?.renfort && await renforcer(api, j.details.methodes)) { r = await envoyer(); j = await r.json().catch(() => null); }
      if (!r.ok) throw new Error(j?.error || `Erreur ${r.status}`);
      toast(`${f.name} envoyé, l'agent le dépose…`);
      await suivreTache(m, j.tache);
      toast(`${f.name} déposé.`); charger();
    }
    async function charger() {
      donnees = null;
      zone.replaceChildren(h('p', { class: 'hint pad', text: 'Demande envoyée, l\'agent répond… (quelques secondes, jusqu\'à sa prochaine remontée s\'il n\'a pas de canal ouvert)' }));
      seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.k === objet));
      try {
        const r = await geste(m, objet === 'fichiers' ? { objet, op: 'lister', chemin } : { objet, op: 'lister' });
        donnees = r.donnees; peindre();
      } catch (e) { zone.replaceChildren(h('div', { class: 'note bad' }, icone('alerte', 16), h('div', { text: e.message }))); }
    }
    filtre.addEventListener('input', peindre);
    const pane = h('div', {}, h('div', { class: 'nx-barre' }, seg, h('div', { class: 'grow1' }, filtre), h('button', { class: 'btn sm', type: 'button', onclick: () => charger() }, 'Actualiser')), zone);
    pane.ouvrir = () => { if (!donnees) charger(); };
    return pane;
  }

  return { pageCorrectifs, pageScripts, pageSupervision, pageRapports, pageAcces, carteMoniteurs, paneGestion };
}

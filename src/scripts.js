// Bibliothèque de scripts : PowerShell, cmd, bash, sh, Python, avec leurs
// paramètres. Un lancement dépose une tâche « script » sur chaque poste visé,
// toutes rattachées au même lot pour lire les résultats ensemble.
//
// Un script est du code arbitraire exécuté en administrateur du poste : même
// garde que la commande libre (NEXARC_ALLOW_EXEC, rôle admin, renfort récent),
// contrôlée dans l'API. Les valeurs des paramètres passent à l'agent comme
// variables d'environnement NEXARC_<NOM> : elles ne sont jamais recopiées
// dans le texte du script, si bien qu'une valeur ne peut pas devenir du code.
import { nouvelleRef, secondes, transaction } from './base.js';
import { LANGAGES, NOM_PARAM, SCRIPT_MAX, chargeScript } from './taches.js';

export const MAX_SCRIPTS = 200;
export const MAX_POSTES_LANCEMENT = 500;

// Définition des paramètres : [{ nom, libelle, defaut, requis }].
export function definitions(liste) {
  if (!Array.isArray(liste) || liste.length > 20) return 'Vingt paramètres au plus.';
  const vus = new Set(), r = [];
  for (const p of liste) {
    if (!p || typeof p !== 'object' || !NOM_PARAM.test(p.nom || '')) return 'Nom de paramètre : majuscules, chiffres et _ (DOSSIER, JOURS…).';
    if (vus.has(p.nom)) return `Paramètre ${p.nom} en double.`;
    vus.add(p.nom);
    const libelle = String(p.libelle || '').slice(0, 80), defaut = String(p.defaut ?? '').slice(0, 2000);
    r.push({ nom: p.nom, libelle, defaut, requis: !!p.requis });
  }
  return r;
}

// Quelques scripts de départ, posés une fois dans une bibliothèque vide.
const DEPART = [
  { nom: 'Nettoyer les fichiers temporaires', description: 'Supprime les fichiers temporaires plus vieux que N jours.', langage: 'powershell',
    parametres: [{ nom: 'JOURS', libelle: 'Plus vieux que (jours)', defaut: '7', requis: true }],
    contenu: '$jours = [int]$env:NEXARC_JOURS\n$limite = (Get-Date).AddDays(-$jours)\n$avant = 0\nforeach ($d in @($env:TEMP, "$env:WINDIR\\Temp")) {\n  Get-ChildItem -Path $d -Recurse -Force -ErrorAction SilentlyContinue |\n    Where-Object { -not $_.PSIsContainer -and $_.LastWriteTime -lt $limite } |\n    ForEach-Object { $avant += $_.Length; Remove-Item $_.FullName -Force -ErrorAction SilentlyContinue }\n}\n"{0:N1} Mo libérés" -f ($avant / 1MB)\n' },
  { nom: 'Redémarrer le spouleur d\'impression', description: 'Vide la file et relance le service Spooler.', langage: 'powershell', parametres: [],
    contenu: 'Stop-Service -Name Spooler -Force\nRemove-Item "$env:WINDIR\\System32\\spool\\PRINTERS\\*" -Force -ErrorAction SilentlyContinue\nStart-Service -Name Spooler\nGet-Service -Name Spooler | Format-List Name, Status\n' },
  { nom: 'Plus gros dossiers', description: 'Les dossiers les plus lourds sous un chemin.', langage: 'bash',
    parametres: [{ nom: 'CHEMIN', libelle: 'Chemin', defaut: '/var', requis: true }, { nom: 'NOMBRE', libelle: 'Combien', defaut: '10', requis: false }],
    contenu: 'set -eu\nn="${NEXARC_NOMBRE:-10}"\ncase "$n" in (*[!0-9]*|"") n=10;; esac\ndu -xh --max-depth=2 -- "$NEXARC_CHEMIN" 2>/dev/null | sort -rh | head -n "$n"\n' },
  { nom: 'Services en échec', description: 'Les unités systemd en échec et leurs dernières lignes de journal.', langage: 'bash', parametres: [],
    contenu: 'set -u\nsystemctl --failed --no-legend --plain | while read -r u _; do\n  echo "== $u"\n  journalctl -u "$u" -n 5 --no-pager 2>/dev/null\ndone\nsystemctl --failed --no-legend | grep -q . || echo "Aucune unité en échec."\n' },
  { nom: 'Vider le cache DNS', description: 'Purge le cache du résolveur local.', langage: 'cmd', parametres: [], contenu: 'ipconfig /flushdns\n' },
  { nom: 'Durée de fonctionnement', description: 'Depuis quand le poste tourne, et qui est connecté.', langage: 'python', parametres: [],
    contenu: 'import datetime, platform, subprocess, time\ntry:\n    import psutil\n    debut = psutil.boot_time()\n    print("Démarré le", datetime.datetime.fromtimestamp(debut).isoformat(" ", "minutes"))\n    print("Depuis", datetime.timedelta(seconds=int(time.time() - debut)))\n    for u in psutil.users():\n        print("Session :", u.name, u.terminal or "", datetime.datetime.fromtimestamp(u.started).isoformat(" ", "minutes"))\nexcept ImportError:\n    print(platform.uname())\n' },
];

export class Scripts {
  constructor(db, { taches, journal }) { this.db = db; this.taches = taches; this.journal = journal; }

  semer() {
    if (this.db.prepare('SELECT 1 FROM scripts LIMIT 1').get()) return 0;
    for (const s of DEPART) this.enregistrer({ ...s }, null, 'nexarc');
    return DEPART.length;
  }

  public(s, { contenu = false } = {}) {
    return {
      id: s.ref, nom: s.nom, description: s.description, langage: s.langage, parametres: JSON.parse(s.parametres), delai_s: s.delai_s,
      auteur: s.auteur || '', cree: s.cree, maj: s.maj, lignes: s.contenu.split('\n').length, ...(contenu ? { contenu: s.contenu } : {}),
    };
  }
  liste() { return this.db.prepare('SELECT * FROM scripts ORDER BY nom COLLATE NOCASE').all().map(s => this.public(s)); }
  script(ref) { return this.db.prepare('SELECT * FROM scripts WHERE ref = ?').get(String(ref)) || null; }

  enregistrer(b, ref = null, auteur = null) {
    const now = secondes();
    if (ref) {
      this.db.prepare('UPDATE scripts SET nom=?, description=?, langage=?, contenu=?, parametres=?, delai_s=?, maj=? WHERE ref=?')
        .run(b.nom, b.description || '', b.langage, b.contenu, JSON.stringify(b.parametres), b.delai_s || 300, now, ref);
      return ref;
    }
    const r = nouvelleRef();
    this.db.prepare('INSERT INTO scripts(ref, nom, description, langage, contenu, parametres, delai_s, auteur, cree, maj) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(r, b.nom, b.description || '', b.langage, b.contenu, JSON.stringify(b.parametres), b.delai_s || 300, auteur, now, now);
    return r;
  }

  // Valeurs des paramètres : celles reçues, sinon le défaut ; un requis vide refuse.
  valeurs(s, recues = {}) {
    const defs = JSON.parse(s.parametres), v = {};
    for (const d of defs) {
      const x = String(recues[d.nom] ?? d.defaut ?? '');
      if (d.requis && !x.trim()) return `Paramètre ${d.libelle || d.nom} requis.`;
      v[d.nom] = x;
    }
    return v;
  }

  lancer(s, machineIds, params, { auteur, auteurCompte }) {
    const payload = JSON.stringify({ langage: s.langage, contenu: s.contenu, params, delai: s.delai_s });
    const defaut = chargeScript(payload);
    if (defaut) return { erreur: defaut };
    const ref = nouvelleRef();
    transaction(this.db, () => {
      this.db.prepare('INSERT INTO lancements(ref, script_id, nom, auteur, postes, cree) VALUES(?,?,?,?,?,?)').run(ref, s.id, s.nom, auteur, machineIds.length, secondes());
      for (const mid of machineIds) this.taches.creer(mid, { kind: 'script', payload, auteur, auteurCompte, sensible: true, lot: ref });
    });
    this.journal?.ecrire({ acteur: auteurCompte, action: 'script.lance', objet: s.nom, details: { postes: machineIds.length } });
    return { ref };
  }

  lancements(limite = 30, visibles = null) {
    const l = this.db.prepare('SELECT * FROM lancements ORDER BY id DESC LIMIT ?').all(limite);
    return l.map(x => {
      const t = this.db.prepare('SELECT status, machine_id FROM taches WHERE lot = ?').all(x.ref).filter(r => !visibles || visibles.has(r.machine_id));
      const c = s => t.filter(r => r.status === s).length;
      return { id: x.ref, nom: x.nom, auteur: x.auteur || '', cree: x.cree, postes: t.length, fait: c('fait'), echec: c('echec'), attente: c('attente') + c('cours') };
    }).filter(x => x.postes);
  }

  resultats(ref, visibles = null) {
    const x = this.db.prepare('SELECT * FROM lancements WHERE ref = ?').get(String(ref));
    if (!x) return null;
    const t = this.db.prepare(`SELECT t.*, m.ref mref, m.host FROM taches t JOIN machines m ON m.id = t.machine_id WHERE t.lot = ? ORDER BY m.host`).all(x.ref)
      .filter(r => !visibles || visibles.has(r.machine_id));
    return {
      id: x.ref, nom: x.nom, auteur: x.auteur || '', cree: x.cree,
      resultats: t.map(r => ({ machine: { id: r.mref, host: r.host }, status: r.status, rc: r.rc, output: r.output || '', debut: r.debut, fin: r.fin })),
    };
  }
}

export { LANGAGES, SCRIPT_MAX };

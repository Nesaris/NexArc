<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="medias/logo-sombre.svg">
    <img src="medias/logo-clair.svg" alt="NEXARC" height="56">
  </picture>
</p>

<p align="center"><img src="medias/affiche.png" alt="Affiche de NEXARC" width="100%"></p>

# NEXARC

Le parc sous les yeux : des agents d'inventaire, des tâches distantes, le suivi
des correctifs, des consoles intégrées et le réveil des machines — auto-hébergé,
sur le socle commun des services.

Projet [CodexX64](https://github.com/CodexX64). Licence MIT.

## Aperçu

| <img src="medias/capture-1.png" alt="La fiche d’une machine"> |
|:--:|
| La fiche d’une machine |

| <img src="medias/capture-2.png" alt="Les postes et leur risque"> |
|:--:|
| Les postes et leur risque |

| <img src="medias/capture-3.png" alt="Les parcs"> |
|:--:|
| Les parcs |

| <img src="medias/capture-4.png" alt="Les automatisations"> |
|:--:|
| Les automatisations |

Quatre gammes d’interface au choix — SOMA, Console, Exploitation, Lavande — en clair ou en sombre, de 360 à 1920 px de large.

## Ce que fait NEXARC

- **Parc** : chaque machine remonte, par son agent, son système, ses métriques
  (CPU, RAM, disque), sa posture (antivirus, pare-feu, chiffrement, correctifs),
  son inventaire matériel, ses logiciels et ses mises à jour en attente. Un
  tableau de bord, une fiche par machine, un fil d'activité en direct.
- **Parcs** : les postes se rangent par parc (un site, un client, un VLAN). On
  crée un parc, on l'ouvre et « Ajouter un poste » y range le poste inscrit ;
  partout ailleurs, le parc se choisit dans une fenêtre avec recherche, qui
  crée aussi un parc au nom tapé. Renommer ou supprimer (vide) un parc revient
  à un administrateur.
- **Tâches distantes** : inventaire à la demande, installation, désinstallation,
  mise à jour, réveil, et — réservée aux administrateurs, sous confirmation
  récente — la commande libre. L'agent ne relève et ne rend que **ses** tâches.
- **Automatisations** : une tâche répétée sur un groupe (tout le parc, un parc,
  un système, un hôte), à intervalle ou à heure fixe. Une commande libre
  répétée suit les mêmes règles que la commande libre ; supprimer une
  automatisation revient à un administrateur.
- **Températures** : sondes du processeur, de la carte mère, de la carte
  graphique et des disques NVMe (Linux, Windows, Mac Intel, cartes NVIDIA), à
  chaque remontée ; valeur et courbe sur la fiche, détail dans Composants, alerte
  « Surchauffe » (85 °C par défaut, `NEXARC_ALERT_TEMP`) et seuils en °C en
  Supervision.
- **Alertes** dérivées de ce que les agents remontent : machine hors ligne,
  antivirus absent ou inactif, pare-feu inactif, disque non chiffré, correctifs
  de sécurité en attente, disque plein, score de risque. Une alerte par machine
  et par règle, résolue d'elle-même quand la cause disparaît ; un fil
  d'activité poussé en direct (SSE).
- **Consoles intégrées** : console VNC plein écran (le mot de passe VNC ne quitte
  jamais le serveur), interfaces d'administration hors bande (iDRAC, iLO, IPMI,
  JetKVM, hyperviseurs…) servies par un proxy inverse qui filtre en-têtes et
  cookies, sous une origine à part, bureau distant MeshCentral.
  Deux pleins écrans (écran entier, avec tout le clavier pour la machine sous
  Chrome et Edge ; ou dans la fenêtre), barre cachée que la souris gardée
  trois secondes au bord gauche fait revenir. Console VNC : menu Actions
  (Ctrl+Alt+Suppr, Super, Alt+Tab, Échap, Impr. écran, copier, coller en
  tapant le presse-papiers, taper un texte), et sur Mac ⌘ + touche envoyé en
  Ctrl + touche, ⌘ seul en Super. Clavier de la machine (AZERTY, QWERTY, ou
  « bureau : le serveur VNC traduit ») : ce qui est tapé ici arrive tel quel,
  quelle que soit la disposition de chacun. Coller et « Taper » font taper le
  texte par NEXARC lui-même, par sa propre connexion à la console : on peut
  fermer la console ou quitter la page, la frappe continue.
- **Prise en main par l'agent** : l'écran et le terminal de chaque machine
  (Windows, macOS, Linux avec ou sans écran), par une connexion que l'agent
  ouvre lui-même vers NEXARC — aucun port à ouvrir sur les postes. Réservée
  aux administrateurs, sous confirmation récente, chaque ouverture inscrite
  au journal de sécurité. Voir [Prise en main par l'agent](#prise-en-main-par-lagent).
- **Système** : éteindre, redémarrer, préparer le réveil par le réseau d'une
  machine à agent (administrateur, confirmation récente) ; l'allumer par le
  réveil réseau.
- **Alimentation Redfish** : lecture de l'état, allumage (membre), arrêt,
  extinction forcée, redémarrage et cycle (administrateur, confirmation
  récente), sur une carte de gestion au certificat épinglé.
- **Réveil réseau** (Wake-on-LAN) par un agent relais du même segment, ou en
  émission directe si le conteneur est sur le réseau de l'hôte.
- **Hôtes sans agent** : une carte de gestion supervisée seule, sans rien à
  installer sur la machine.
- **SYNAPSE**, s'il est installé, reçoit les faits du parc — machines enrôlées,
  perdues, revenues, tâches, automatisations, réveils — jamais le contenu d'une
  commande, jamais un secret.


**Bot Telegram** : `/start <machine>` allume (carte de gestion, sinon réveil réseau), `/stop` et `/restart` demandent une confirmation par bouton, `/status` et `/list` montrent le parc. Réglages `NEXARC_TELEGRAM_TOKEN` (de @BotFather) et `NEXARC_TELEGRAM_CHATS` (salons autorisés ; écris une fois au bot, il répond avec le tien). Appels sortants seulement.
## Comptes et sécurité

NEXARC repose sur le socle commun : comptes nominatifs, rôles (`admin`,
`membre`, `lecture`), et au moins deux facteurs pour se connecter.

- **Clé d'accès** (Touch ID, Face ID, Windows Hello, clé USB) — exigée pour un
  administrateur quand NEXARC est servi en HTTPS.
- **Application d'authentification** (TOTP), configurée par un QR code généré
  localement dans le navigateur : le secret ne quitte jamais NEXARC.
- **Mot de passe** (Argon2id), selon la politique choisie.
- **Dix codes de secours** à usage unique.

Chaque connexion d'un nouvel appareil et chaque changement de facteur est
signalé dans la page Sécurité et, si un relais SMTP est configuré, à l'adresse
d'alerte vérifiée du compte, avec un lien qui ferme toutes les sessions.

Sessions côté serveur, cookies `HttpOnly` et `SameSite=Strict`, en-tête CSRF,
politique de contenu stricte avec nonce (aucun script en ligne, aucune
bibliothèque tierce), limitation des tentatives, journal de sécurité. Toute
route exige une session (ou un jeton de service ou d'agent comparé en temps
constant), un rôle et l'autorisation sur l'objet visé ; `/api/health` ne rend
que `{ ok: true }`.

**Secrets d'appareils.** Les mots de passe des consoles VNC et les identifiants
Redfish sont scellés au repos (AES-256-GCM, sous-clé par usage) et ne
ressortent jamais de l'API après enregistrement — l'interface affiche seulement
« en place ». La cible d'une console (hôte VNC, URL amont) est toujours résolue
côté serveur, jamais dictée par le navigateur.

**Certificats des cartes de gestion.** Le trafic vers une carte n'est jamais
envoyé sans vérification TLS. Une carte à certificat auto-signé est épinglée :
l'empreinte SHA-256 vue à l'enregistrement est montrée à l'administrateur, qui
la confirme (confiance au premier usage), puis exigée à chaque connexion. Une
empreinte différente est refusée. La lecture initiale du certificat, seule
connexion sans autorité, est bornée par trois garanties, vérifiées par les
essais : elle n'est atteignable que par un administrateur sous confirmation
récente ; elle n'envoie aucune donnée applicative et ferme la connexion dès la
poignée TLS finie ; elle ne rend que l'empreinte et le sujet du certificat.

**Adresses joignables.** Les consoles et cartes jointes par NEXARC ne
peuvent viser ni les métadonnées d'un nuage, ni un lien local, ni une plage
réservée : contrôlé à la saisie pour une adresse littérale, et à chaque
connexion pour un nom d'hôte (la résolution DNS est vérifiée).

**Jetons d'agents.** Un jeton par agent, gardé seulement sous forme d'empreinte
et comparé en temps constant. Le jeton en clair n'apparaît qu'une fois, à
l'inscription. Il n'existe pas de jeton d'agent global. Un jeton se révoque
sans perdre la machine (voir « Agents »). Chaque code d'inscription, jeton
d'agent ou jeton de service refusé compte pour l'adresse qui l'a présenté :
dix échecs la bloquent une minute, puis par paliers jusqu'à une heure, à part
du compteur des connexions humaines. Un agent dont le jeton est refusé se tait
plus d'une heure avant de réessayer.

Les clés d'accès n'existent que sur une page HTTPS. Sans HTTPS, `SOCLE_HTTP=1`
ouvre un mode dégradé, affiché comme tel partout : réservé à un réseau de
confiance, le temps de servir NEXARC en HTTPS.

**Tourner la clé maîtresse.** Dans le Hub (réglages avancés de NEXARC) ou dans
`.env` : la clé actuelle dans `SOCLE_CLE_ANCIENNE`, une neuve
(`openssl rand -base64 32`) dans `SOCLE_CLE`, puis redémarrer. NEXARC rescelle
chaque secret TOTP et chaque secret d'appareil (mots de passe VNC, identifiants
Redfish), chacun en une transaction, et l'écrit dans ses journaux. Vider ensuite
`SOCLE_CLE_ANCIENNE` et redémarrer. Une clé que la base ne connaît pas arrête le
démarrage au lieu de perdre les secrets ; de même, un secret d'appareil encore
scellé sous l'ancienne clé (arrêt au milieu d'une rotation) arrête le démarrage
tant que `SOCLE_CLE_ANCIENNE` n'est pas reposée. Les jetons d'agents, gardés
sous forme d'empreinte, ne dépendent pas de la clé. `node outils/exercice-rotation.mjs`
rejoue toute la rotation sur une instance lancée comme en production.

## Installation par le Hub

Dans le Hub : Extensions → NEXARC → Installer. Le Hub génère la clé maîtresse
et le jeton de service, les garde dans son coffre, et branche, si elle est
installée, la mémoire SYNAPSE.

Au premier démarrage, NEXARC écrit son **jeton d'installation** dans ses
journaux (bouton Journaux du service). Il ne sert qu'une fois : à créer le
premier compte administrateur.

## Installation seule

La clé maîtresse vit dans un secret Docker, hors du volume de données, lisible
par l'utilisateur du conteneur (10001) seul : une copie du volume ne suffit pas
à ouvrir ce qu'elle scelle. Garder une copie hors ligne de `secrets/socle_cle` :
sans elle, une sauvegarde de la base ne rouvre ni les secrets TOTP ni les
secrets d'appareils.

```bash
cp .env.example .env
# renseigner NEXARC_HUB_TOKEN (openssl rand -hex 24)
mkdir -p secrets && openssl rand -base64 32 > secrets/socle_cle && : > secrets/socle_cle_ancienne
sudo chown 10001:10001 secrets/socle_cle secrets/socle_cle_ancienne && sudo chmod 400 secrets/socle_cle secrets/socle_cle_ancienne
docker compose up -d --build
docker compose logs nexarc | grep "Jeton d'installation"
```

Ouvrir ensuite `http://<hôte>:8090`, coller le jeton, créer le compte et son
second facteur. Un secret `socle_cle` vide arrête le démarrage : la clé n'est
jamais tirée dans le volume quand `SOCLE_CLE_FILE` est posée.

Sans Docker : Node 24.7 ou plus récent, puis `npm start` (aucune dépendance à
installer) ; sans `SOCLE_CLE` ni `SOCLE_CLE_FILE`, la clé est créée dans
`DATA_DIR/cles`, ce qui ne convient qu'au développement.

Vérifications : `npm test` (serveur, vrais serveurs HTTP, TLS, WebSocket et
UDP simulés), `python3 -m unittest agent/test_agent.py` (agent : vérification
TLS sur les deux chemins, lecture de la posture ; demande `psutil`, `requests`
et Node), `node outils/exercice-rotation.mjs` (rotation de la clé maîtresse de
bout en bout), `node outils/exercice-incident.mjs` (runbook d'incident joué sur
une instance lancée comme en production : détection, sessions fermées,
commande libre et Hub coupés, jetons d'agents révoqués, mot de passe forcé,
sauvegarde restaurée), `node outils/parcours-navigateur.mjs <url> <jeton> [dossier]`
(parcours dans Chromium, sept largeurs, avec Playwright), `node outils/parcours-ecran.mjs`
(écran distant contre un faux serveur VNC : touches envoyées, barre cachée, quatre largeurs).

## Première configuration et mises à jour

Au premier démarrage, ouvre l’interface : tu crées le compte administrateur avec
le jeton d’installation (affiché dans les journaux du conteneur, ou transmis par
le Hub), tu inscris tes facteurs de connexion, puis l’**assistant de
configuration** passe les réglages de NEXARC groupe par groupe. Il est
obligatoire : NEXARC reste fermé tant qu’il n’est pas terminé. Chaque valeur
proposée convient pour commencer.

<p align="center"><img src="medias/assistant.png" alt="Assistant de configuration" width="70%"></p>

Réglages demandés : adresse annoncée aux agents, hors ligne après (secondes de silence), autoriser la commande libre sur les machines, conteneur sur le réseau de l’hôte, alerte hors ligne après (minutes), alerte correctifs en attente depuis (jours), alerte disque plein à (%), alerte risque à partir de (sur 100), adresse de MeshCentral, utilisateur MeshCentral, clé de connexion MeshCentral, origine des consoles web ; plus ceux de
tous les services (adresse publique, relais de confiance, gamme de
l’interface, contact de sécurité, courriels d’alerte).

Après une mise à jour qui apporte un réglage nouveau, l’assistant revient au
passage suivant d’un administrateur et ne demande **que ce réglage-là**. Une
mise à jour sans réglage nouveau ne demande rien : une fenêtre « Quoi de neuf »
résume ce qu’elle apporte, une fois par compte, et se ferme d’un clic
(`nouveautes.json`).

Tout reste modifiable dans **Comptes → Réglages du service**. Une variable
posée dans l’environnement l’emporte toujours et n’est pas demandée. NEXARC
redémarre seul pour appliquer un changement (le processus du conteneur le
supervise). Les valeurs vivent dans `reglages.json`, dans le volume de
données ; les secrets y sont scellés par la clé maîtresse.

## Sauvegardes

Une sauvegarde est un instantané cohérent de la base, chiffré pour une clé
publique RSA (3072 bits au moins) dont la clé privée ne vit **pas** sur la
machine de NEXARC : qui prend la machine ne relit pas les sauvegardes.

```bash
# Une fois, sur le poste qui gardera la clé privée :
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out nexarc-sauvegarde.pem
openssl pkey -in nexarc-sauvegarde.pem -pubout -out nexarc-sauvegarde.pub
# Chaque jour, sur l'hôte de NEXARC (la clé publique suffit) :
docker exec -i <nexarc> node src/cli.js sauvegarde < nexarc-sauvegarde.pub > nexarc-$(date -u +%F).sauv
# Restauration, sur le poste de la clé privée, dans un fichier neuf :
node src/cli.js restaurer nexarc-sauvegarde.pem nexarc.db < nexarc-AAAA-MM-JJ.sauv
```

Copier chaque sauvegarde hors de l'hôte et la garder trente jours. La base
restaurée garde ses secrets scellés sous `SOCLE_CLE` : sans une copie hors
ligne de cette clé, elle ne rouvre ni les secrets TOTP ni les secrets
d'appareils. Chaque sauvegarde est inscrite au journal de sécurité. Remettre la
base dans le volume, NEXARC arrêté : `nexarc.db` au propriétaire 10001, en
`0600`, sans les fichiers `-wal` et `-shm` d'avant.

## Reprise de Sentinel (1.1.0 ou 2.0)

NEXARC s'appelait Sentinel. Sa base (`sentinel.db`) est renommée `nexarc.db` au premier
démarrage, puis reprise comme ci-dessous.

NEXARC 2.0 reprend une base de la 1.1.0 au premier démarrage,
puis retire les tables de l'ancienne version.

- **Le compte.** La 1.x avait un opérateur unique ; il devient l'administrateur
  du socle. L'empreinte scrypt de son mot de passe est relue telle quelle (le
  socle la reconnaît et la repasse en Argon2id à la connexion suivante). **Si
  cette empreinte est absente ou illisible — ou si la 1.x attendait un mot de
  passe d'amorçage — le compte est repris sans mot de passe. Tant qu'aucun
  administrateur ne peut se connecter, chaque démarrage écrit dans les journaux
  un lien de réinitialisation valable vingt minutes (bouton Journaux du Hub, ou
  `docker logs` ; redémarrer en donne un neuf).** Le secret TOTP, gardé en clair par la 1.x, est scellé à la
  reprise.
- **Le parc, les alertes, les automatisations et l'historique** sont importés.
  Le contenu des commandes libres passées n'est pas conservé. Une alerte de la
  1.x n'a pas de règle de 2.0 qui la résoudrait : elle se ferme à
  l'acquittement.
- **Les agents** perdaient et partageaient un seul jeton en 1.x : chacun se
  **réenrôle une fois** (nouveau code d'inscription) et se rattache à sa machine
  par son nom d'hôte.
- **Les secrets d'appareils** (mots de passe VNC, identifiants Redfish), scellés
  en 1.x sous une clé qui n'existe plus, ne sont pas repris : l'URL et
  l'utilisateur restent, l'administrateur ressaisit le secret, et réépingle le
  certificat de la carte. Une adresse Redfish en `http://` n'est plus jointe :
  la déclarer en `https://`.

Le conteneur ne tourne plus en `root`. Un volume créé par la version 1 doit
donc changer de propriétaire une fois, avant le premier démarrage de la 2 :

```bash
docker run --rm -v <volume>:/data busybox cp /data/nexarc.db /data/nexarc.db.v1
docker run --rm -v <volume>:/data busybox chown -R 10001:10001 /data
```

## Agents

Un agent s'installe par un **code d'inscription** à usage unique, lié à un parc
et à une durée courte, créé depuis la page Postes ou depuis un parc (« Ajouter un poste »). Le
script proposé installe Python dans un environnement virtuel, télécharge
l'agent et l'enrôle : l'agent échange le code contre **son** jeton, l'écrit
avec sa configuration en `0600`, et se pose en service.

Pour chaque système, la fenêtre propose un **installateur à télécharger** et
la **commande d'une ligne** ; les deux lancent le même script, avec le même code.

| Système | Installateur | Commande |
|---|---|---|
| Windows (tâche planifiée SYSTEM) | `installer-nexarc.exe` : double-clic, accord d'un administrateur | PowerShell en administrateur : `powershell -ExecutionPolicy Bypass -Command "…; irm '<adresse>' \| iex"` |
| macOS (launchd) | `installer-nexarc-macos.zip` : « Installer NEXARC.command » ; s'il est bloqué, Réglages Système → Confidentialité et sécurité → « Ouvrir quand même » | Terminal : `curl -fsSL '<adresse>' \| sudo bash` |
| Linux (systemd) | `installer-nexarc.sh` : `sudo bash installer-nexarc.sh` | `curl -fsSL '<adresse>' \| sudo bash` |

L'exécutable Windows est compilé à la construction de l'image, depuis sa source
(`agent/installateur-windows`, MinGW-w64, lié statiquement, sortie
déterministe). NEXARC lui ajoute en fin de fichier l'adresse du script ;
l'exécutable la revérifie caractère par caractère, demande l'élévation par son
manifeste, puis lance le PowerShell du système par son chemin complet. Il
n'est pas signé : SmartScreen avertit (« Informations complémentaires », puis
« Exécuter quand même »). L'archive macOS garde le droit d'exécution du fichier
`.command` ; non signé lui aussi, macOS peut refuser de l'ouvrir : depuis
macOS 15, le clic droit ne suffit plus, il faut passer par Réglages Système →
Confidentialité et sécurité → « Ouvrir quand même ». La commande d'une ligne,
lancée dans le Terminal, n'a pas cette étape.

Le script Windows cherche Python 3 (en écartant le raccourci du Microsoft
Store), l'installe par winget s'il manque, ferme `%ProgramData%\NexarcAgent`
à SYSTEM et aux administrateurs (le jeton y est rangé ; ProgramData, lui, est
lisible par tous les utilisateurs), crée `%ProgramData%\NexarcAgent\venv`, y
installe `psutil` et `requests`, puis enrôle l'agent. Sur macOS, Python 3 vient
des outils en ligne de commande (`xcode-select --install`).

Les postes joignent NEXARC à l'adresse de « Adresse publique de NEXARC »
(`NEXARC_PUBLIC_URL`) : sans elle, à celle de la page ouverte, qui ne vaut
rien pour un autre poste quand c'est `localhost` (la fenêtre le signale).
Un code sert à un seul poste et expire au bout d'une heure.

Sur chaque système, les dépendances de l'agent s'installent aux versions de
`agent/requirements.txt`, servi avec le code d'inscription : chaque paquet est
vérifié par son empreinte SHA-256 avant d'être installé (`pip install
--require-hashes`), jamais « la dernière version publiée ».

Le parc et le nom saisis sont contrôlés (lettres, chiffres, espace, point,
tiret, parenthèses) avant d'entrer dans un script exécuté en root ou SYSTEM.

L'agent (`agent/nexarc-agent.py`, Python 3, `psutil` et `requests`) :

- vérifie **toujours** le certificat de NEXARC — autorité système ou fichier
  `NEXARC_CA`, ou empreinte SHA-256 épinglée (`NEXARC_PIN`) pour un
  certificat auto-signé ; la vérification par autorité ne cède la place qu'à
  une empreinte bien formée ;
- **constate** la posture qu'il remonte : antivirus (centre de sécurité Windows
  ou Defender, XProtect sur macOS, ClamAV sur Linux), pare-feu (profils
  Windows, pare-feu applicatif macOS, firewalld, ufw, nftables ou iptables),
  chiffrement (BitLocker, FileVault, LUKS). Ce qu'il ne peut pas lire part
  « inconnu » et n'ouvre aucune alerte. Sur Linux, seul ClamAV est reconnu
  comme antivirus : un serveur sans lui est déclaré « absent » ;
- n'exécute qu'une liste fermée de types de tâches, identique à celle du serveur,
  sans shell interpolé, avec des délais et une sortie bornés ;
- ne relève et ne rend que les tâches de sa propre machine ;
- installe, désinstalle et met à jour par le gestionnaire du système, sans
  question : winget sous Windows (retrouvé dans WindowsApps, où le compte
  SYSTEM ne l'a pas dans son PATH), Homebrew sous macOS (lancé au nom du
  propriétaire de son installation, puisqu'il refuse root), apt, dnf, zypper
  ou pacman sous Linux ;
- tient un journal d'une ligne par changement d'état (démarrage, remontées
  acceptées, console injoignable, jeton refusé, tâches) : `journalctl -u
  nexarc-agent` sous Linux, `%ProgramData%\NexarcAgent\agent.log` sous Windows,
  `/usr/local/nexarc-agent/agent.log` sous macOS (1 Mo, plus une génération).

Depuis la 2.7.0, l'agent garde aussi un **canal** ouvert vers NEXARC (voir
ci-dessous) : une tâche créée lui parvient aussitôt, sans attendre la relève.
Il se **met à jour seul** : la relève annonce l'empreinte SHA-256 du code que
NEXARC distribue ; quand elle diffère de la sienne, l'agent télécharge ce code
par son jeton, vérifie l'empreinte, le remplace et redémarre son service.
`"maj_auto": false` dans `agent.json` l'en empêche. Un agent d'avant la 2.7.0
se met à jour depuis la fiche de sa machine (Système → « Mettre à jour
l'agent ») : NEXARC lui envoie une commande qu'il écrit lui-même (elle part
même quand la commande libre est désactivée), qui fait la même vérification.

Révoquer un jeton — poste perdu, jeton exposé, incident :

```bash
docker exec <nexarc> node src/cli.js agents lister
docker exec <nexarc> node src/cli.js agents revoquer <hôte>    # ou --tous
```

Le jeton cesse aussitôt ; les tâches encore dues de ce poste sont abandonnées ;
la machine garde son historique et ses accès. L'agent se réinscrit avec un
nouveau code et retrouve sa machine par son nom d'hôte. Chaque révocation est
inscrite au journal de sécurité.

## Prise en main par l'agent

L'agent ouvre lui-même une connexion WebSocket vers NEXARC
(`/api/agent/canal`), avec la même vérification TLS que ses remontées
(autorité ou empreinte épinglée) et son jeton ; elle se rouvre seule après
une coupure. Rien n'écoute sur le poste : le serveur d'écran local n'est joint
qu'en boucle locale, par l'agent.

| Système | Écran | Terminal |
|---|---|---|
| Windows 10 1809 et plus | TightVNC, installé et réglé par l'agent (winget) : boucle locale seulement, mot de passe propre au poste | PowerShell dans une pseudo-console (couleurs, invites) |
| macOS | Partage d'écran : à activer **une fois** sur place (Réglages Système → Général → Partage), macOS ne laisse plus un programme le faire. Sans mot de passe VNC posé, la console demande un compte du Mac | le shell de root dans un pseudo-terminal |
| Linux avec écran (X11) | x11vnc, installé par l'agent et lancé à la demande, joint en boucle locale | le shell de root dans un pseudo-terminal |
| Linux en session Wayland | « Préparer l'écran » passe l'écran de connexion GDM en X11 (`WaylandEnable=false`), effectif au prochain démarrage | idem |
| Linux sans écran | — (le terminal reste) | idem |

Sur la fiche d'une machine : **Écran**, **Terminal**, et **Préparer
l'écran** tant que l'agent ne l'a pas installé ou qu'il manque un geste sur
place (la raison s'affiche). Le mot de passe du serveur d'écran est tiré par
l'agent, rangé dans son `agent.json` (`0600`, ACL SYSTEM sous Windows) ; NEXARC
s'authentifie avec lui et présente au navigateur une session sans mot de passe :
il ne va jamais au navigateur.

Chaque ouverture exige le rôle administrateur et une confirmation récente, et
s'inscrit au journal de sécurité (`prise_en_main.ecran`,
`prise_en_main.terminal`). Désactiver : `NEXARC_REMOTE_CONTROL=0` pour tout le
service, ou `"prise_en_main": false` dans l'`agent.json` d'un poste (refus côté
agent, quoi que demande NEXARC) ; `"canal": false` coupe le canal (tâches à la
relève, comme avant).

**Système** (fiche de la machine) : redémarrer et éteindre partent 5 secondes
après réception ; « Préparer le réveil par le réseau » active le paquet
magique sur les cartes filaires (`ethtool` et NetworkManager sous Linux,
gardé au démarrage par `nexarc-wol.service` ; carte réseau et démarrage
rapide coupé sous Windows ; `pmset womp` sous macOS). Le réglage « Wake on
LAN » du BIOS ou de l'UEFI reste à vérifier à la main. Allumer passe par le
réveil réseau (voir plus bas) ou par la carte de gestion.

## Consoles et cartes de gestion

Jusqu'à huit accès par machine, déclarés par un administrateur sous
confirmation récente (un accès dit où NEXARC se connecte sur le réseau
interne), chaque déclaration inscrite au journal de sécurité. Types : console VNC intégrée (hôte:port, écran
plein dans NEXARC, mot de passe scellé côté serveur), iDRAC, iLO, IPMI/BMC,
JetKVM, hyperviseur (console noVNC des VM), interface web, MeshCentral. Une URL
amont est jointe par un proxy inverse qui n'accepte que http(s), refuse les
métadonnées de nuage et les plages réservées, et filtre en-têtes et cookies.

**Clavier et frappe d'une console VNC.** Un KVM, une iDRAC ou une iLO
reçoivent des keysyms et les changent en touches comme un clavier QWERTY US :
avec « AZERTY » ou « QWERTY » (menu Actions, retenu par console), chaque
caractère tapé ici part sur la touche qui le donne dans la disposition de la
machine, Maj et Alt Gr compris ; Maj, Ctrl et Alt tenus ne partent qu'avec une
touche sans caractère ou une lettre de raccourci. Le serveur VNC d'un bureau
(Linux, macOS, Windows) fait lui-même ce travail : « bureau : le serveur VNC
traduit » envoie le caractère tel quel. Coller (⌘V, Ctrl+V) et « Taper »
envoient le texte à NEXARC, qui le tape par sa propre connexion au serveur
VNC (partagée : la console ouverte le reste), jusqu'à 100 000 caractères, à un
rythme qui suit la longueur — au plus vite 20 ms par caractère pour une carte
de gestion, qui perd des touches au-delà, 8 ms pour un bureau. On peut fermer
la console ou quitter la page : la frappe continue, et la barre de la console
la montre en revenant, avec de quoi l'arrêter (`POST`, `GET`, `DELETE
/api/machines/:ref/frappe`, membre). Le texte n'est ni gardé ni journalisé :
le journal dit qui a fait taper combien de caractères, sur quelle console.

L'interface web d'une carte est du code qui n'est pas le nôtre : elle ne
s'exécute jamais sous l'origine de NEXARC, où elle lirait l'API avec la
session de l'opérateur. Pour l'afficher dans NEXARC, poser
`NEXARC_CONSOLE_URL` : un second écouteur (`NEXARC_CONSOLE_PORT`, 8091 par
défaut) sert alors les consoles sous cette adresse, où ne vivent ni page, ni
API, ni session de NEXARC. Chaque ouverture tire une passe de 256 bits, liée
à la session qui l'a demandée, à la machine et à l'accès, qui meurt avec cette
session (huit heures au plus) ; seule la page de NEXARC qui l'a tirée peut
encadrer la console. Donner à cette adresse **son propre nom d'hôte**, en HTTPS
de préférence : un autre port du même hôte sépare les scripts, pas les cookies,
que les navigateurs ne distinguent pas par port. Sans `NEXARC_CONSOLE_URL`,
l'interface d'une carte s'ouvre dans un nouvel onglet, directement sur la carte.
L'alimentation passe par Redfish sur les cartes qui le supportent (identifiants
posés par un administrateur dans « Accès distants »). Redfish s'authentifie en
Basic : la carte n'est jointe qu'à une adresse `https://`, sur son certificat
épinglé, pour que ses identifiants ne circulent jamais en clair. Allumer est ouvert au rôle membre, comme le réveil par le
réseau ; arrêter, forcer l'extinction, redémarrer ou faire un cycle
interrompent un système en marche et exigent un administrateur sous
confirmation récente.

## Alertes

Chaque remontée d'agent, et chaque tour de collecte, évalue ces règles :

| Règle | Ouverte quand | Gravité |
|---|---|---|
| Hors ligne | aucune remontée depuis `NEXARC_ALERT_OFFLINE_MINUTES` | critique |
| Antivirus | absent ou inactif | critique |
| Pare-feu | inactif | élevée |
| Chiffrement | disque système non chiffré | élevée |
| Correctifs de sécurité | en attente depuis plus de `NEXARC_ALERT_PATCH_DAYS` jours | élevée |
| Disque | rempli à `NEXARC_ALERT_DISK_PERCENT` % ou plus | élevée |
| Score de risque | à `NEXARC_ALERT_RISK` ou plus | élevée |

Une alerte par machine et par règle, jamais deux : tant que la condition dure,
l'alerte ouverte suit la mesure. Quand la condition disparaît, elle se résout
d'elle-même, datée. Acquitter dit qu'un opérateur s'en occupe, sans la fermer.
Ouverture et résolution arrivent en direct dans l'interface, au fil
d'activité, et à SYNAPSE s'il est branché. Les alertes résolues sont gardées
trente jours.

Le score de risque ne compte que des défauts constatés : antivirus absent ou
inactif (30), périmé (15), pare-feu inactif (20), disque non chiffré (15),
correctifs de sécurité en attente (5 chacun, 25 au plus), sur une base de 10.

## Réveil réseau

NEXARC réveille une machine hors ligne en confiant un paquet magique à un
agent relais **en ligne du même sous-réseau** (diffusion dirigée calculée et
validée). Si le conteneur est sur le réseau de l'hôte (`NEXARC_HOST_NET=1`),
le serveur émet lui-même. Sans relais disponible ni réseau de l'hôte, l'action
est refusée (409) plutôt que d'échouer en silence.

## Configuration

Chaque variable secrète peut aussi être lue d'un fichier : `NOM_FILE=/chemin`
(convention des secrets Docker). Une valeur invalide arrête NEXARC au
démarrage avec la liste des erreurs. Les variables `SOCLE_*` sont lues par le
socle.

| Variable | Rôle | Défaut |
|---|---|---|
| `NEXARC_HUB_TOKEN` | jeton du Hub : état, tâches, réveils — jamais les comptes ni les réglages | — |
| `SOCLE_JETON_ADMIN_HUB` | jeton d'administration des comptes par le Hub (Comptes des services) ; dans le Hub, généré (`HUB_ADMIN_TOKEN`) | — |
| `SOCLE_THEME` | gamme de l'interface : `soma` ou `console` (noir et vert, ou blanc et bleu) ; dans le Hub, choisie dans la page Thème | `soma` |
| `SOCLE_DISPOSITION` | position du menu : `gauche`, `haut`, `bas` ou `droite` ; dans le Hub, choisie dans la page Thème. Chacun peut en choisir une autre dans l'interface (bouton à côté de clair ou sombre, ou appui long sur le menu puis glisser vers un bord) | `gauche` |
| `NEXARC_REMOTE_CONTROL` | `0` désactive l'écran et le terminal par l'agent (toujours admin + confirmation récente) | `1` |
| `NEXARC_ALLOW_EXEC` | `1` autorise la commande libre, en tâche comme en automatisation (toujours admin + confirmation récente) ; à `0`, une automatisation « commande libre » existante ne s'exécute plus | `0` |
| `NEXARC_MAX_MACHINES` | plafond de machines | `5000` |
| `NEXARC_INGEST_MINUTE` | remontées d'agent par minute et par IP | `240` |
| `NEXARC_COLLECT_INTERVAL` | cadence de la boucle de collecte (s) | `30` |
| `NEXARC_OFFLINE_AFTER` | silence toléré avant « hors ligne » (s) | `120` |
| `NEXARC_JOB_TIMEOUT` | délai d'exécution d'une tâche par l'agent (s) | `120` |
| `NEXARC_ALERT_OFFLINE_MINUTES` | alerte : minutes sans remontée | `15` |
| `NEXARC_ALERT_PATCH_DAYS` | alerte : jours d'attente d'un correctif de sécurité | `7` |
| `NEXARC_ALERT_DISK_PERCENT` | alerte : disque rempli à (%) | `90` |
| `NEXARC_ALERT_RISK` | alerte : score de risque à partir de | `70` |
| `NEXARC_HOST_NET` | `1` : conteneur sur le réseau de l'hôte (réveil direct) | `0` |
| `NEXARC_PUBLIC_URL` | adresse annoncée aux agents ; vide : celle de l'enrôlement | — |
| `NEXARC_MESH_URL` | serveur MeshCentral ; vide : prise en main désactivée | — |
| `NEXARC_MESH_USER` | compte de service Mesh (sans `user//`), pour l'auto-login | — |
| `NEXARC_MESH_LOGIN_KEY` | clé hex de `meshcentral --logintokenkey` | — |
| `NEXARC_MESH_VIEWMODE` / `_HIDE` / `_EMBED` | affichage du bureau Mesh | `11` / — / `0` |
| `SYNAPSE_URL` / `SYNAPSE_JETON` | mémoire du parc ; jamais le contenu d'une commande | — |
| `NEXARC_CONSOLE_URL` | origine des consoles web intégrées (schéma, hôte, port), sur son propre nom d'hôte ; vide : une carte s'ouvre dans un nouvel onglet | — |
| `NEXARC_CONSOLE_PORT` | écoute de cette origine | `8091` |
| `DATA_DIR` | dossier de `nexarc.db` | `/app/data` |
| `PORT` / `HOTE` | écoute | `8090` / `0.0.0.0` |
| `SOCLE_CLE` | clé maîtresse, 32 octets en base64 (en conteneur : `SOCLE_CLE_FILE`, secret Docker) ; sans l'une ni l'autre : créée dans `DATA_DIR/cles` (développement) | — |
| `SOCLE_CLE_ANCIENNE` | pendant une rotation seulement : la clé remplacée | — |
| `SOCLE_HTTP` | `1` : mode dégradé sans HTTPS | `0` |
| `SOCLE_PROXYS` | relais inverses de confiance (CIDR) | — |
| `SOCLE_ORIGINES` | origines acceptées en plus de celle de la page | — |
| `SOCLE_JETON_INSTALLATION` | jeton du premier compte ; vide : tiré au démarrage | — |
| `SOCLE_URL_PUBLIQUE` | adresse publique (`https://…`), d'où partent les liens des courriels | — |
| `SOCLE_SMTP_HOTE` / `_PORT` / `_SECURITE` | relais des alertes : `tls` (465) ou `starttls` (587) | — / 465 / `tls` |
| `SOCLE_SMTP_UTILISATEUR` / `_MOTDEPASSE` / `_DE` | identifiants du relais et adresse d'expédition | — |

Le socle accepte d'autres réglages (politique des facteurs, paramètres
Argon2id, durée de session, poivre HMAC) ; leurs valeurs par défaut conviennent
à une installation courante.

## Derrière un relais inverse

Déclarer l'adresse du relais dans `SOCLE_PROXYS` ; sans cela, NEXARC ignore
`X-Forwarded-For` et `X-Forwarded-Proto`, et compte les tentatives par l'adresse
du relais. Le relais doit transmettre :

```
X-Forwarded-For, X-Forwarded-Proto, Host
```

Les consoles intégrées ouvrent des WebSockets (`/vnc/…` sur NEXARC, `/c/…`
sur l'origine des consoles) : le relais doit laisser passer la mise à niveau
`Upgrade`. L'origine des consoles est une seconde route du relais, vers le port
`NEXARC_CONSOLE_PORT`, sous son propre nom d'hôte.

## Sécurité

Les données conservées et leur finalité sont décrites dans
`web/confidentialite.txt`, servi à `/confidentialite.txt`.

En cas d'incident : fermer toutes les sessions et forcer une réinitialisation
depuis la page Comptes, couper la commande libre (`NEXARC_ALLOW_EXEC=0`) et
régénérer le jeton du Hub au redéploiement, révoquer les jetons d'agents
(`node src/cli.js agents revoquer --tous`), tourner la clé maîtresse, restaurer
depuis une sauvegarde. `node outils/exercice-incident.mjs` joue ce déroulé de
bout en bout. L'exploitant notifie une violation de données dans les 72 heures
si le droit applicable l'exige.

Une faille se signale en privé, par un avis de sécurité GitHub sur le dépôt
(`Security → Advisories → Report a vulnerability`), jamais dans une issue
publique.

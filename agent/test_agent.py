"""Essais de l'agent NEXARC (unittest, bibliothèque standard).

    python3 -m unittest agent/test_agent.py

Le point central : la vérification TLS. Sans empreinte épinglée, l'autorité
(système ou fichier NEXARC_CA) vérifie toujours ; verify=False n'apparaît
qu'avec une empreinte bien formée, et alors seul le certificat épinglé passe.
Prouvé contre un vrai serveur HTTPS local, pas sur des objets simulés.

Le certificat d'essai vient de l'aide du socle (socle/essai/smtp.js), lancée
par Node : la bibliothèque standard de Python ne sait pas en fabriquer un.
"""
import base64
import collections
import hashlib
import importlib.util
import json
import os
import re
import shutil
import ssl
import stat
import subprocess
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ICI = os.path.dirname(os.path.abspath(__file__))
RACINE = os.path.dirname(ICI)

# Le serveur d'essai est local : aucun relais sortant ne doit s'interposer.
os.environ['NO_PROXY'] = os.environ['no_proxy'] = '127.0.0.1,localhost'

spec = importlib.util.spec_from_file_location('nexarc_agent', os.path.join(ICI, 'nexarc-agent.py'))
agent = importlib.util.module_from_spec(spec)
spec.loader.exec_module(agent)

import requests  # noqa: E402 — après l'agent, qui dit quoi installer s'il manque


def node():
    return os.environ.get('NODE') or shutil.which('node24') or shutil.which('node')


def certificat_essai(dossier):
    """(chemin du certificat, chemin de la clé) signés par eux-mêmes, CN=localhost, IP 127.0.0.1."""
    script = ("import(process.argv[1]).then(m => process.stdout.write(JSON.stringify(m.certificatEssai('localhost'))))")
    sortie = subprocess.run([node(), '--input-type=module', '-e', script, os.path.join(RACINE, 'socle', 'essai', 'smtp.js')],
                            check=True, capture_output=True, text=True, timeout=60).stdout
    c = json.loads(sortie)
    cert, cle = os.path.join(dossier, 'cert.pem'), os.path.join(dossier, 'cle.pem')
    with open(cert, 'w') as f:
        f.write(c['cert'])
    with open(cle, 'w') as f:
        f.write(c['cle'])
    return cert, cle


class Repond(BaseHTTPRequestHandler):
    def do_GET(self):  # noqa: N802 — nom imposé par http.server
        self.send_response(200)
        self.send_header('Content-Length', '2')
        self.end_headers()
        self.wfile.write(b'ok')

    def log_message(self, *a):
        pass  # le journal d'accès n'a rien à dire pendant les essais


@unittest.skipUnless(node(), 'Node introuvable : le certificat d\'essai ne peut pas être fabriqué')
class VerificationTLS(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dossier = tempfile.mkdtemp(prefix='agent-tls-')
        cls.cert, cls.cle = certificat_essai(cls.dossier)
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(cls.cert, cls.cle)
        cls.serveur = ThreadingHTTPServer(('127.0.0.1', 0), Repond)
        cls.serveur.socket = ctx.wrap_socket(cls.serveur.socket, server_side=True)
        threading.Thread(target=cls.serveur.serve_forever, daemon=True).start()
        cls.url = 'https://127.0.0.1:%d/' % cls.serveur.server_address[1]
        with open(cls.cert) as f:
            cls.fp = hashlib.sha256(ssl.PEM_cert_to_DER_cert(f.read())).hexdigest()

    @classmethod
    def tearDownClass(cls):
        cls.serveur.shutdown()
        cls.serveur.server_close()
        shutil.rmtree(cls.dossier, ignore_errors=True)

    # ── sans empreinte : l'autorité vérifie, toujours ──
    def test_sans_empreinte_autorites_du_systeme_refusent_l_autosigne(self):
        s = agent.session_http(self.url)
        self.assertIs(s.verify, True)
        with self.assertRaises(requests.exceptions.SSLError):
            s.get(self.url, timeout=10)

    def test_sans_empreinte_fichier_d_autorite_accepte_ce_qu_il_signe(self):
        s = agent.session_http(self.url, ca=self.cert)
        self.assertEqual(s.verify, self.cert)
        self.assertEqual(s.get(self.url, timeout=10).text, 'ok')

    def test_sans_empreinte_un_autre_fichier_d_autorite_refuse(self):
        autre_dossier = tempfile.mkdtemp(prefix='agent-tls-autre-')
        try:
            autre, _ = certificat_essai(autre_dossier)
            with self.assertRaises(requests.exceptions.SSLError):
                agent.session_http(self.url, ca=autre).get(self.url, timeout=10)
        finally:
            shutil.rmtree(autre_dossier, ignore_errors=True)

    # ── avec empreinte : seul le certificat épinglé passe ──
    def test_empreinte_juste_acceptee(self):
        s = agent.session_http(self.url, pin='sha256:' + ':'.join(self.fp[i:i + 2] for i in range(0, 64, 2)).upper())
        self.assertIs(s.verify, False)
        self.assertIsInstance(s.get_adapter(self.url), agent.EpingleAdapter)
        self.assertEqual(s.get(self.url, timeout=10).text, 'ok')

    def test_empreinte_differente_refusee(self):
        s = agent.session_http(self.url, pin='ab' * 32)
        with self.assertRaises(requests.exceptions.SSLError):
            s.get(self.url, timeout=10)

    def test_empreinte_mal_formee_ne_desactive_rien(self):
        for mauvaise in ('sha256:1234', 'pas-une-empreinte', 'g' * 64):
            with self.assertRaises(ValueError):
                agent.session_http(self.url, pin=mauvaise)

    def test_verify_false_seulement_avec_une_empreinte(self):
        for pin, ca in ((None, None), ('', None), (None, self.cert), ('', self.cert)):
            self.assertIsNot(agent.session_http(self.url, pin=pin, ca=ca).verify, False, (pin, ca))


class Posture(unittest.TestCase):
    def test_antivirus_centre_de_securite(self):
        self.assertEqual(agent.av_securitycenter([]), 'absent')
        self.assertEqual(agent.av_securitycenter([397568]), 'à jour')      # 0x061100 : actif, à jour
        self.assertEqual(agent.av_securitycenter([397584]), 'obsolète')    # 0x061110 : actif, périmé
        self.assertEqual(agent.av_securitycenter([393472]), 'inactif')     # 0x060100 : arrêté
        self.assertEqual(agent.av_securitycenter([393472, 397568]), 'à jour')

    def test_antivirus_defender(self):
        self.assertEqual(agent.av_defender({'AntivirusEnabled': True, 'RealTimeProtectionEnabled': True, 'AntivirusSignatureAge': 1}), 'à jour')
        self.assertEqual(agent.av_defender({'AntivirusEnabled': True, 'RealTimeProtectionEnabled': True, 'AntivirusSignatureAge': 30}), 'obsolète')
        self.assertEqual(agent.av_defender({'AntivirusEnabled': True, 'RealTimeProtectionEnabled': False}), 'inactif')
        self.assertEqual(agent.av_defender({}), 'inactif')

    def test_pare_feu(self):
        self.assertEqual(agent.pare_feu_windows('True,True,True\r\n'), 'actif')
        self.assertEqual(agent.pare_feu_windows('True,False,True'), 'inactif')
        self.assertEqual(agent.pare_feu_windows('Accès refusé'), 'inconnu')
        self.assertEqual(agent.pare_feu_macos('Firewall is enabled. (State = 1)'), 'actif')
        self.assertEqual(agent.pare_feu_macos('Firewall is disabled. (State = 0)'), 'inactif')
        self.assertTrue(agent.iptables_filtre_entree('-P INPUT DROP\n-P FORWARD DROP\n'))
        self.assertTrue(agent.iptables_filtre_entree('-P INPUT ACCEPT\n-A INPUT -p tcp --dport 22 -j ACCEPT\n'))
        self.assertFalse(agent.iptables_filtre_entree('-P INPUT ACCEPT\n'))
        filtre = 'table inet filter {\n\tchain input {\n\t\ttype filter hook input priority filter; policy drop;\n\t\tct state established accept\n\t}\n}\n'
        ouvert = 'table inet filter {\n\tchain input {\n\t\ttype filter hook input priority filter; policy accept;\n\t}\n\tchain forward {\n\t\ttype filter hook forward priority filter; policy drop;\n\t}\n}\n'
        self.assertTrue(agent.nft_filtre_entree(filtre))
        self.assertFalse(agent.nft_filtre_entree(ouvert))


class Enregistre(BaseHTTPRequestHandler):
    """Serveur NEXARC minimal : note chaque requête, répond comme le vrai."""
    recues = []

    def do_POST(self):  # noqa: N802 — nom imposé par http.server
        corps = self.rfile.read(int(self.headers.get('Content-Length') or 0))
        Enregistre.recues.append((self.command, self.path, self.headers.get('Content-Type'), self.headers.get('X-Agent-Token'), json.loads(corps or b'null')))
        reponse = {'/api/enroll/config': {'token': 'sag_jeton_de_l_essai'},
                   '/api/agent/jobs': {'jobs': [{'id': 'AAAAAAAAAAAAAAAA', 'kind': 'inventory', 'payload': ''}], 'timeout': 5}}.get(self.path, {'ok': True})
        donnees = json.dumps(reponse).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(donnees)))
        self.end_headers()
        self.wfile.write(donnees)

    def log_message(self, *a):
        pass


class Echanges(unittest.TestCase):
    """Échanger un code et relever ses tâches changent l'état du serveur : des
    POST en JSON, jamais des GET qu'un relais ou un journal garderaient."""

    def setUp(self):
        Enregistre.recues = []
        self.serveur = ThreadingHTTPServer(('127.0.0.1', 0), Enregistre)
        threading.Thread(target=self.serveur.serve_forever, daemon=True).start()
        self.url = 'http://127.0.0.1:%d' % self.serveur.server_address[1]

    def tearDown(self):
        self.serveur.shutdown()
        self.serveur.server_close()

    def test_echange_du_code_en_post(self):
        self.assertEqual(agent.echanger_code(agent.session_http(self.url), self.url, 'CODE_D_INSCRIPTION_22c'), 'sag_jeton_de_l_essai')
        self.assertEqual(Enregistre.recues, [('POST', '/api/enroll/config', 'application/json', None, {'code': 'CODE_D_INSCRIPTION_22c'})])

    def test_releve_et_resultat_en_post_avec_le_jeton(self):
        entetes = {'X-Agent-Token': 'sag_jeton_de_l_essai', 'Content-Type': 'application/json'}
        self.assertTrue(agent.poll_jobs(agent.session_http(self.url), self.url, entetes, 5))
        self.assertEqual([r[:4] for r in Enregistre.recues], [
            ('POST', '/api/agent/jobs', 'application/json', 'sag_jeton_de_l_essai'),
            ('POST', '/api/agent/jobs/AAAAAAAAAAAAAAAA/result', 'application/json', 'sag_jeton_de_l_essai')])
        self.assertEqual(Enregistre.recues[1][4], {'output': 'inventaire régénéré', 'rc': 0})


class Durcissement(unittest.TestCase):
    def test_types_de_taches_identiques_au_serveur(self):
        with open(os.path.join(RACINE, 'src', 'taches.js'), encoding='utf-8') as f:
            m = re.search(r"KINDS = new Set\(\[([^\]]+)\]\)", f.read())
        self.assertEqual(agent.KINDS, set(re.findall(r"'([a-z-]+)'", m.group(1))))

    def test_motif_de_paquet_identique_au_serveur(self):
        with open(os.path.join(RACINE, 'src', 'taches.js'), encoding='utf-8') as f:
            m = re.search(r"export const PAQUET = /(.+)/;", f.read())
        self.assertEqual(agent.PAQUET.pattern, m.group(1))

    def test_aucun_shell_interprete(self):
        rc, out = agent.run(['echo', 'a; echo b $HOME'])
        self.assertEqual((rc, out.strip()), (0, 'a; echo b $HOME'))

    def test_type_inconnu_et_paquet_invalide_refuses(self):
        self.assertEqual(agent.run_job({'kind': 'reboot', 'payload': ''}, 5)[0], 1)
        self.assertIsNone(agent.pkg_cmd('install', 'paquet; rm -rf /'))
        self.assertIsNone(agent.maj_cmd('$(id)'))

    def test_dossier_windows_ferme_aux_utilisateurs_par_acl(self):
        appels, avant = [], (agent.IS_WIN, agent.run, agent.CONFIG_DIR)
        try:
            agent.IS_WIN, agent.CONFIG_DIR = True, r'C:\ProgramData\NexarcAgent'
            agent.run = lambda cmd, timeout=25, env=None: (appels.append(cmd), (0, ''))[1]
            agent.restreindre_dossier()
            self.assertEqual(appels, [['icacls', r'C:\ProgramData\NexarcAgent', '/inheritance:r', '/grant:r', '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F']])
            agent.run = lambda cmd, timeout=25, env=None: (5, 'Accès refusé')
            with self.assertRaises(OSError):
                agent.restreindre_dossier()
        finally:
            agent.IS_WIN, agent.run, agent.CONFIG_DIR = avant

    def test_configuration_ecrite_en_0600(self):
        dossier = tempfile.mkdtemp(prefix='agent-conf-')
        avant = agent.CONFIG_DIR, agent.CONFIG_FILE
        try:
            agent.CONFIG_DIR, agent.CONFIG_FILE = dossier, os.path.join(dossier, 'agent.json')
            agent.ecrire_config({'url': 'https://nexarc.exemple.org', 'token': 'sag_essai'})
            self.assertEqual(stat.S_IMODE(os.stat(agent.CONFIG_FILE).st_mode), 0o600)
            self.assertEqual(stat.S_IMODE(os.stat(dossier).st_mode), 0o700)
        finally:
            agent.CONFIG_DIR, agent.CONFIG_FILE = avant
            shutil.rmtree(dossier, ignore_errors=True)


class Paquets(unittest.TestCase):
    """Les tâches de paquets doivent marcher là où l'agent tourne vraiment :
    en SYSTEM sous Windows, en root par un LaunchDaemon sous macOS, sans
    terminal sous Linux."""

    def setUp(self):
        self.avant = (agent.IS_WIN, agent.IS_MAC, agent.IS_LINUX, agent.shutil.which, agent.run, os.environ.get('ProgramFiles'))

    def tearDown(self):
        agent.IS_WIN, agent.IS_MAC, agent.IS_LINUX, agent.shutil.which, agent.run, pf = self.avant
        if pf is None:
            os.environ.pop('ProgramFiles', None)
        else:
            os.environ['ProgramFiles'] = pf

    def test_winget_retrouve_hors_du_path_de_system(self):
        racine = tempfile.mkdtemp(prefix='pf-')
        try:
            for v in ('1.9.25200.0', '1.23.1911.0', '1.21.10120.0'):
                d = os.path.join(racine, 'WindowsApps', 'Microsoft.DesktopAppInstaller_%s_x64__8wekyb3d8bbwe' % v)
                os.makedirs(d)
                open(os.path.join(d, 'winget.exe'), 'w').close()
            os.environ['ProgramFiles'] = racine
            agent.shutil.which = lambda nom: None
            agent.IS_WIN, agent.IS_MAC, agent.IS_LINUX = True, False, False
            cmd = agent.pkg_cmd('install', 'Mozilla.Firefox')
            self.assertIn('1.23.1911.0', cmd[0], 'la version la plus récente, comparée en nombres')
            self.assertEqual(cmd[1:5], ['install', '-e', '--id', 'Mozilla.Firefox'])
            self.assertIn('--accept-source-agreements', agent.pkg_cmd('uninstall', 'Mozilla.Firefox'))
            shutil.rmtree(os.path.join(racine, 'WindowsApps'))
            self.assertEqual(agent.run_job({'kind': 'install', 'payload': 'Mozilla.Firefox'}, 5), (1, 'winget introuvable sur ce poste (App Installer absent).'))
        finally:
            shutil.rmtree(racine, ignore_errors=True)

    def test_homebrew_lance_au_nom_de_son_proprietaire(self):
        if os.geteuid() != 0:
            self.skipTest('demande root pour poser le propriétaire du faux brew')
        import pwd
        d = tempfile.mkdtemp(prefix='brew-')
        try:
            brew = os.path.join(d, 'brew')
            open(brew, 'w').close()
            nobody = pwd.getpwnam('nobody')
            os.chown(brew, nobody.pw_uid, nobody.pw_gid)
            agent.shutil.which = lambda nom: brew if nom == 'brew' else None
            agent.IS_WIN, agent.IS_MAC, agent.IS_LINUX = False, True, False
            self.assertEqual(agent.pkg_cmd('install', 'tree'), ['/usr/bin/sudo', '-u', 'nobody', '-H', '--', brew, 'install', 'tree'])
            self.assertEqual(agent.maj_cmd(''), ['softwareupdate', '-i', '-a'])
        finally:
            shutil.rmtree(d, ignore_errors=True)

    def test_linux_premier_gestionnaire_present_et_apt_sans_question(self):
        agent.IS_WIN, agent.IS_MAC, agent.IS_LINUX = False, False, True
        agent.shutil.which = lambda nom: '/usr/bin/dnf' if nom == 'dnf' else None
        self.assertEqual(agent.pkg_cmd('install', 'tree'), ['dnf', 'install', '-y', '-q', 'tree'])
        self.assertEqual(agent.maj_cmd(''), ['dnf', 'upgrade', '-y', '-q'])
        agent.shutil.which = lambda nom: '/usr/bin/apt-get' if nom == 'apt-get' else None
        appels = []
        agent.run = lambda cmd, timeout=25, env=None: (appels.append((cmd, (env or {}).get('DEBIAN_FRONTEND'))), (0, 'ok'))[1]
        self.assertEqual(agent.run_job({'kind': 'install', 'payload': 'tree'}, 5), (0, 'ok'))
        self.assertEqual(appels, [(['apt-get', 'update', '-qq'], 'noninteractive'), (['apt-get', 'install', '-y', '-q', 'tree'], 'noninteractive')])
        agent.shutil.which = lambda nom: None
        self.assertEqual(agent.run_job({'kind': 'update', 'payload': ''}, 5)[0], 1)


class ServiceEtJournal(unittest.TestCase):
    def test_tache_windows_demarree_sans_attendre_un_redemarrage(self):
        appels, avant = [], (agent.IS_WIN, agent.run, agent.CONFIG_DIR, agent.sys.argv)
        d = tempfile.mkdtemp(prefix='agent-win-')
        try:
            agent.IS_WIN, agent.CONFIG_DIR = True, d
            agent.sys.argv = [os.path.join(ICI, 'nexarc-agent.py')]
            agent.run = lambda cmd, timeout=25, env=None: (appels.append(cmd), (0, ''))[1]
            agent.self_install('https://nexarc.exemple.org')
            ps = appels[-1][-1]
            self.assertIn('Register-ScheduledTask -TaskName "NexarcAgent"', ps)
            self.assertTrue(ps.rstrip().endswith('Start-ScheduledTask -TaskName "NexarcAgent"'))
        finally:
            agent.IS_WIN, agent.run, agent.CONFIG_DIR, agent.sys.argv = avant
            shutil.rmtree(d, ignore_errors=True)

    def test_journal_dans_un_fichier_borne_hors_linux(self):
        d = tempfile.mkdtemp(prefix='agent-log-')
        avant = (agent.IS_LINUX, agent.JOURNAL_FICHIER, agent.JOURNAL_MAX)
        try:
            agent.IS_LINUX, agent.JOURNAL_FICHIER, agent.JOURNAL_MAX = False, os.path.join(d, 'agent.log'), 200
            for i in range(12):
                agent.journal('[nexarc-agent] ligne', i)
            self.assertTrue(os.path.exists(agent.JOURNAL_FICHIER + '.1'), 'une génération gardée')
            self.assertLessEqual(os.path.getsize(agent.JOURNAL_FICHIER), 200 + 60)
            self.assertFalse(os.path.exists(agent.JOURNAL_FICHIER + '.2'))
            with open(agent.JOURNAL_FICHIER, encoding='utf-8') as f:
                self.assertRegex(f.read().splitlines()[-1], r'^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d \[nexarc-agent\] ligne 11$')
        finally:
            agent.IS_LINUX, agent.JOURNAL_FICHIER, agent.JOURNAL_MAX = avant
            shutil.rmtree(d, ignore_errors=True)


class PriseEnMain(unittest.TestCase):
    def test_masque_websocket_reversible(self):
        cle = b'\x01\x02\x03\x04'
        for donnees in (b'', b'a', b'bonjour', bytes(range(256)) * 300):
            self.assertEqual(agent.masquer(agent.masquer(donnees, cle), cle), donnees)
        self.assertEqual(agent.masquer(b'\x00\x00\x00\x00\x00', cle), b'\x01\x02\x03\x04\x01')

    def test_guid_websocket_de_la_rfc(self):
        # Exemple de la RFC 6455, section 1.3.
        attendu = base64.b64encode(hashlib.sha1(('dGhlIHNhbXBsZSBub25jZQ==' + agent.GUID_WS).encode()).digest()).decode()
        self.assertEqual(attendu, 's3pPLMBiTxaQ9kYGzzhZRbK+xOo=')

    def test_gdm_passe_en_x11_sans_casser_le_fichier(self):
        d = tempfile.mkdtemp()
        try:
            for avant in ('[daemon]\n#WaylandEnable=false\n\n[security]\n', '[daemon]\nAutomaticLogin=x\n', '# vide\n'):
                f = os.path.join(d, 'custom.conf')
                with open(f, 'w') as h:
                    h.write(avant)
                self.assertTrue(agent.gdm_en_x11(f))
                texte = open(f).read()
                self.assertEqual(len(re.findall(r'^WaylandEnable=false$', texte, re.M)), 1, texte)
                self.assertIn('[daemon]', texte)
                self.assertFalse(agent.gdm_en_x11(f), 'déjà réglé : rien ne change')
        finally:
            shutil.rmtree(d, ignore_errors=True)

    def test_gestes_systeme_resultat_d_abord(self):
        lances, avant = [], agent.plus_tard
        agent.plus_tard = lambda delai, cmd: lances.append((delai, cmd))
        try:
            rc, out = agent.run_job({'kind': 'redemarrer', 'payload': ''}, 5)
            self.assertEqual(rc, 0)
            self.assertEqual(lances[0][0], 5)
            self.assertIn('redémarrage', out)
        finally:
            agent.plus_tard = avant
        self.assertEqual(agent.run_job({'kind': 'agent-maj', 'payload': 'a' * 64}, 5)[0], 1, 'hors du service : refusé')
        self.assertEqual(agent.run_job({'kind': 'preparer-ecran', 'payload': ''}, 5)[0], 1)

    def test_mise_a_jour_refuse_une_empreinte_differente(self):
        class Rep:
            status_code, content = 200, b"VERSION = '9.9.9'\n"
        class Sess:
            def get(self, *a, **k):
                return Rep()
        rc, out = agent.mettre_a_jour(Sess(), 'http://x', {}, 'b' * 64)
        self.assertEqual(rc, 1)
        self.assertIn('rien n', out)
        self.assertEqual(agent.mettre_a_jour(Sess(), 'http://x', {}, 'pas-une-empreinte')[0], 1)
        self.assertEqual(agent.mettre_a_jour(Sess(), 'http://x', {}, agent.empreinte_code()), (0, 'agent déjà à jour'))

    def test_prise_en_main_refusable_sur_le_poste(self):
        e = agent.Ecran({'prise_en_main': False})
        self.assertEqual(e.etat()[0], 'indisponible')
        envois = []
        c = agent.Canal({'url': 'https://x', 'token': 't', 'prise_en_main': False}, None, e)
        c.envoyer = envois.append
        c._ouvrir(7, {'type': 'terminal'})
        self.assertEqual(envois[0]['t'], 'refus')
        self.assertFalse(c.capacites()['terminal'])

    def test_bornes_des_tailles(self):
        self.assertEqual((agent.borne(9999, 10, 500, 100), agent.borne('x', 10, 500, 100), agent.borne(1, 5, 300, 30)), (500, 100, 5))

    @unittest.skipIf(agent.IS_WIN, 'pseudo-terminal POSIX')
    def test_terminal_posix_reel(self):
        t = agent.TerminalPosix(80, 24)
        try:
            t.ecrire(b'stty size; echo fin-$((40+2))\n')
            sortie, fin = b'', time.time() + 10
            while b'fin-42' not in sortie and time.time() < fin:
                sortie += t.lire()
            self.assertIn(b'24 80', sortie)
            self.assertIn(b'fin-42', sortie)
        finally:
            t.fermer()


class FauxVnc:
    """Un serveur d'écran local : il envoie VOLUME octets connus (l'image) et
    lit tout ce qu'on lui écrit (souris, clavier), en même temps."""

    VOLUME = 12 * 1024 * 1024

    def __init__(self):
        import socket as so
        self.ecoute = so.create_server(('127.0.0.1', 0))
        self.envoye, self.recu, self.nrecu = hashlib.sha256(), hashlib.sha256(), 0
        self.port = self.ecoute.getsockname()[1]

    def ouvrir(self):
        import socket as so
        c = so.create_connection(('127.0.0.1', self.port))
        s, _ = self.ecoute.accept()

        def emettre():
            bloc = bytes(range(256)) * 256
            reste = self.VOLUME
            while reste:
                d = bloc[:min(reste, len(bloc) - (reste % 7))]
                self.envoye.update(d)
                s.sendall(d)
                reste -= len(d)

        def lire():
            while True:
                d = s.recv(65536)
                if not d:
                    return
                self.recu.update(d)
                self.nrecu += len(d)

        threading.Thread(target=emettre, daemon=True).start()
        threading.Thread(target=lire, daemon=True).start()
        return c, None


class EcranEssai:
    def __init__(self, vnc):
        self.vnc = vnc

    def etat(self):
        return 'pret', ''

    def ouvrir(self):
        return self.vnc.ouvrir()


@unittest.skipUnless(node(), 'Node introuvable : le certificat d\'essai ne peut pas être fabriqué')
class CanalSousCharge(unittest.TestCase):
    """L'écran d'un Mac : l'image monte pendant que la souris descend, par la
    même connexion TLS. Une SSLSocket lue et écrite par deux fils à la fois se
    corrompt ou se bloque (bpo-33090) : la session tombait au premier
    mouvement. Ici, des mégaoctets dans les deux sens, en même temps, sur un
    vrai canal TLS : tout arrive, dans l'ordre, et le canal reste ouvert."""

    def test_flux_ecran_dans_les_deux_sens_en_meme_temps(self):
        import asyncio
        dossier = tempfile.mkdtemp(prefix='agent-canal-')
        try:
            cert, cle = certificat_essai(dossier)
            with open(cert) as f:
                fp = hashlib.sha256(ssl.PEM_cert_to_DER_cert(f.read())).hexdigest()
            vnc = FauxVnc()
            bilan = {'montant': hashlib.sha256(), 'nmontant': 0, 'descendu': hashlib.sha256(), 'ndescendu': 0, 'controle': []}
            pret = threading.Event()
            fini = threading.Event()
            boucle = asyncio.new_event_loop()

            def trame(op, charge):
                n = len(charge)
                tete = bytes([0x80 | op]) + (bytes([n]) if n < 126 else bytes([126]) + n.to_bytes(2, 'big') if n < 65536
                                              else bytes([127]) + n.to_bytes(8, 'big'))
                return tete + charge

            async def client(lecteur, ecrivain):
                tete = await lecteur.readuntil(b'\r\n\r\n')
                cle_ws = re.search(rb'Sec-WebSocket-Key: (\S+)', tete).group(1).decode()
                acc = base64.b64encode(hashlib.sha1((cle_ws + agent.GUID_WS).encode()).digest()).decode()
                ecrivain.write(('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
                                'Sec-WebSocket-Accept: %s\r\n\r\n' % acc).encode())

                async def descendre():
                    # Souris et clavier : beaucoup de petits messages, quelques gros, et des battements.
                    for i in range(4000):
                        d = bytes([(i * 13 + k) & 0xff for k in range(6 if i % 50 else 40000)])
                        bilan['descendu'].update(d)
                        bilan['ndescendu'] += len(d)
                        ecrivain.write(trame(0x2, (1).to_bytes(4, 'big') + d))
                        if i % 500 == 0:
                            ecrivain.write(trame(0x9, b'battement'))
                        await ecrivain.drain()

                while True:
                    b0, b1 = await lecteur.readexactly(2)
                    n = b1 & 0x7f
                    if n == 126:
                        n = int.from_bytes(await lecteur.readexactly(2), 'big')
                    elif n == 127:
                        n = int.from_bytes(await lecteur.readexactly(8), 'big')
                    masque = await lecteur.readexactly(4)
                    charge = agent.masquer(await lecteur.readexactly(n), masque)
                    op = b0 & 0x0f
                    if op == 0x1:
                        m = json.loads(charge)
                        bilan['controle'].append(m['t'])
                        if m['t'] == 'bonjour':
                            ecrivain.write(trame(0x1, json.dumps({'t': 'ouvrir', 'flux': 1, 'type': 'ecran'}).encode()))
                        elif m['t'] == 'ouvert':
                            boucle.create_task(descendre())
                    elif op == 0x2:
                        self.assertEqual(charge[:4], (1).to_bytes(4, 'big'))
                        bilan['montant'].update(charge[4:])
                        bilan['nmontant'] += len(charge) - 4
                        if bilan['nmontant'] >= FauxVnc.VOLUME:
                            fini.set()

            async def principal():
                ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
                ctx.load_cert_chain(cert, cle)
                serveur = await asyncio.start_server(client, '127.0.0.1', 0, ssl=ctx)
                bilan['port'] = serveur.sockets[0].getsockname()[1]
                pret.set()
                await serveur.serve_forever()

            threading.Thread(target=lambda: boucle.run_until_complete(principal()), daemon=True).start()
            self.assertTrue(pret.wait(10))
            c = agent.Canal({'url': 'https://127.0.0.1:%d' % bilan['port'], 'token': 't', 'pin': fp}, threading.Event(), EcranEssai(vnc))
            c.demarrer()
            self.assertTrue(fini.wait(60), 'image incomplète : %d octets sur %d' % (bilan['nmontant'], FauxVnc.VOLUME))
            limite = time.time() + 30
            while vnc.nrecu < bilan['ndescendu'] and time.time() < limite:
                time.sleep(0.05)
            self.assertEqual(bilan['nmontant'], FauxVnc.VOLUME)
            self.assertEqual(bilan['montant'].hexdigest(), vnc.envoye.hexdigest())
            self.assertEqual(vnc.nrecu, bilan['ndescendu'])
            self.assertEqual(vnc.recu.hexdigest(), bilan['descendu'].hexdigest())
            self.assertEqual(bilan['controle'][:2], ['bonjour', 'ouvert'])
            self.assertIsNotNone(c.sock, 'le canal est tombé')
        finally:
            shutil.rmtree(dossier, ignore_errors=True)

    def test_file_d_ecriture_coupe_un_flux_qui_ne_lit_plus(self):
        ferme = threading.Event()
        bloque = threading.Event()

        class Lent:
            def ecrire(self, d):
                bloque.wait(5)

            def fermer(self):
                ferme.set()

        e = agent.FileEcriture(Lent())
        try:
            for _ in range(agent.FileEcriture.MAX // 65536 + 3):
                e.ecrire(b'x' * 65536)
            self.assertTrue(ferme.wait(2))
        finally:
            bloque.set()
            e.arreter()


class Materiel(unittest.TestCase):
    """Analyseurs du matériel détaillé, sur des sorties réelles raccourcies."""

    def test_barrettes_dmidecode(self):
        sortie = ("# dmidecode 3.5\nHandle 0x0040, DMI type 17, 92 bytes\nMemory Device\n\tSize: 16 GB\n\tLocator: DIMM A1\n"
                  "\tType: DDR4\n\tSpeed: 3200 MT/s\n\tManufacturer: Kingston\n\tSerial Number: 1A2B3C4D\n\tPart Number: KF432C16BB/16\n"
                  "\tConfigured Memory Speed: 2933 MT/s\n\nHandle 0x0041, DMI type 17, 92 bytes\nMemory Device\n\tSize: No Module Installed\n"
                  "\tLocator: DIMM A2\n\nHandle 0x0042, DMI type 17, 92 bytes\nMemory Device\n\tSize: 8192 MB\n\tLocator: DIMM B1\n"
                  "\tType: DDR4\n\tManufacturer: Not Specified\n\tSerial Number: 00000000\n")
        barrettes, emplacements = agent.analyser_dmidecode_memoire(sortie)
        self.assertEqual(emplacements, 3)
        self.assertEqual(len(barrettes), 2)
        self.assertEqual(barrettes[0], {'slot': 'DIMM A1', 'size_gb': 16, 'type': 'DDR4', 'speed': 2933, 'vendor': 'Kingston',
                                        'part': 'KF432C16BB/16', 'serial': '1A2B3C4D'})
        self.assertEqual(barrettes[1]['size_gb'], 8.0)
        self.assertEqual(barrettes[1]['vendor'], '')
        self.assertEqual(barrettes[1]['serial'], '')

    def test_edid(self):
        e = bytearray(128)
        e[0:8] = b'\x00\xff\xff\xff\xff\xff\xff\x00'
        code = ((ord('D') - 64) << 10) | ((ord('E') - 64) << 5) | (ord('L') - 64)
        e[8], e[9] = code >> 8, code & 0xff
        e[17] = 32
        e[72:90] = b'\x00\x00\x00\xfc\x00' + b'DELL P2422H\n ' + b''
        e[90:108] = b'\x00\x00\x00\xff\x00' + b'CN0ABC123\n   '
        self.assertEqual(agent.analyser_edid(bytes(e)), {'vendor': 'DEL', 'name': 'DELL P2422H', 'serial': 'CN0ABC123', 'year': 2022})
        self.assertIsNone(agent.analyser_edid(b'\x00' * 128))
        self.assertIsNone(agent.analyser_edid(b''))

    def test_gpu_lspci(self):
        sortie = ('00:02.0 "VGA compatible controller" "Intel Corporation" "UHD Graphics 630" -r00 "Dell" "Device 0869"\n'
                  '01:00.0 "3D controller" "NVIDIA Corporation" "TU117M" -ra1 "Dell" "Device 0869"\n'
                  '00:1f.3 "Audio device" "Intel Corporation" "Cannon Lake PCH cAVS" -r10 "Dell" "Device 0869"\n')
        self.assertEqual(agent.analyser_lspci_gpu(sortie), [{'name': 'Intel Corporation UHD Graphics 630'}, {'name': 'NVIDIA Corporation TU117M'}])

    def test_smartctl(self):
        nvme = json.dumps({'smart_status': {'passed': True}, 'temperature': {'current': 38}, 'power_on_time': {'hours': 4210},
                           'nvme_smart_health_information_log': {'percentage_used': 7}})
        self.assertEqual(agent.analyser_smartctl(nvme), {'health': 'Healthy', 'temp_c': 38, 'hours': 4210, 'wear_pct': 7})
        ata = json.dumps({'smart_status': {'passed': False}, 'ata_smart_attributes': {'table': [{'id': 9, 'value': 90}, {'id': 177, 'value': 82}]}})
        self.assertEqual(agent.analyser_smartctl(ata), {'health': 'Failing', 'wear_pct': 18})
        self.assertEqual(agent.analyser_smartctl('pas du json'), {})

    def test_reseau(self):
        self.assertEqual(agent.analyser_wifi_netsh('    Name : Wi-Fi\n    SSID                   : Bureau\n    BSSID                  : aa:bb\n    Signal                 : 86%\n'),
                         {'ssid': 'Bureau', 'signal_pct': 86})
        self.assertEqual(agent.analyser_wifi_netsh('Il n\'y a aucune interface'), {})
        self.assertEqual(agent.analyser_resolv('# c\nnameserver 192.0.2.53\nnameserver 192.0.2.54\nsearch example.org\n'), ['192.0.2.53', '192.0.2.54'])
        route = 'Iface\tDestination\tGateway\tFlags\neth0\t00000000\t010200C0\t0003\neth0\t000200C0\t00000000\t0001\n'
        self.assertEqual(agent.passerelle_linux(route), {'eth0': '192.0.2.1'})

    def test_windows(self):
        sortie = json.dumps({'bios': {'vendor': 'Dell Inc.', 'version': '1.21.0', 'date': '2024-03-11'},
                             'board': {'vendor': 'Dell Inc.', 'model': '0X8DXD', 'serial': 'Default string'},
                             'memory': {'slot': 'DIMM1', 'size_gb': 16, 'speed': 3200, 'smbios_type': 26, 'vendor': 'Samsung', 'part': 'M471A2K43EB1', 'serial': '0'},
                             'memory_slots': 2,
                             'physical_disks': [{'model': 'PC SN730', 'size_gb': 512, 'media': 'SSD', 'bus': 'NVMe', 'health': 'Healthy', 'wear_pct': 3}],
                             'battery': {'design_mwh': 54000, 'full_mwh': 45900, 'cycles': 211},
                             'net': [{'name': 'Ethernet', 'speed_mbps': 1000, 'gateway': '', 'dns': '192.0.2.53', 'dhcp': True}]})
        j = agent.analyser_materiel_windows(sortie)
        self.assertEqual(j['memory'][0]['type'], 'DDR4')
        self.assertEqual(j['memory'][0]['serial'], '')
        self.assertEqual(j['board']['serial'], '')
        self.assertEqual(j['physical_disks'][0]['media'], 'NVMe')
        self.assertEqual(j['battery']['health_pct'], 85)
        self.assertEqual(j['net'][0]['dns'], ['192.0.2.53'])
        self.assertNotIn('gateway', j['net'][0])
        self.assertEqual(agent.analyser_materiel_windows(''), {})

    def test_macos(self):
        j = {'SPHardwareDataType': [{'machine_name': 'MacBook Pro', 'machine_model': 'Mac15,6', 'serial_number': 'C02EXAMPLE', 'boot_rom_version': '10151.81.1'}],
             'SPMemoryDataType': [{'SPMemoryDataType': '18 GB', 'dimm_type': 'LPDDR5', 'dimm_manufacturer': 'Micron'}],
             'SPNVMeDataType': [{'_items': [{'_name': 'APPLE SSD AP0512Z', 'device_serial': 'S0001', 'size_in_bytes': 500277790720, 'smart_status': 'Verified'}]}],
             'SPDisplaysDataType': [{'sppci_model': 'Apple M3 Pro', 'spdisplays_ndrvs': [{'_name': 'Color LCD', '_spdisplays_resolution': '3024 x 1964'}]}],
             'SPPowerDataType': [{'sppower_battery_health_info': {'sppower_battery_cycle_count': 88, 'sppower_battery_health_maximum_capacity': '97%', 'sppower_battery_health': 'Good'}}]}
        inv = agent.analyser_system_profiler(j)
        self.assertEqual(inv['memory'], [{'slot': '', 'size_gb': 18, 'type': 'LPDDR5', 'speed': None, 'vendor': 'Micron', 'part': '', 'serial': ''}])
        self.assertEqual(inv['physical_disks'][0]['size_gb'], 500)
        self.assertEqual(inv['physical_disks'][0]['health'], 'Healthy')
        self.assertEqual(inv['gpus'][0]['name'], 'Apple M3 Pro')
        self.assertEqual(inv['monitors'][0]['resolution'], '3024 x 1964')
        self.assertEqual(inv['battery'], {'cycles': 88, 'health_pct': 97, 'condition': 'Good'})
        self.assertEqual(inv['model'], 'MacBook Pro Mac15,6')

    def test_bornes(self):
        b = agent.borne_materiel({'memory': [{'slot': 'x' * 500}] * 50, 'vide': '', 'liste': [], 'gpus': [{'name': ' A\x00 '}], 'ok': True})
        self.assertEqual(len(b['memory']), 32)
        self.assertEqual(len(b['memory'][0]['slot']), 120)
        self.assertNotIn('vide', b)
        self.assertNotIn('liste', b)
        self.assertEqual(b['gpus'], [{'name': 'A'}])

    def test_collecte_sur_cette_machine(self):
        # La collecte réelle ne lève jamais et reste dans les bornes du serveur.
        inv = agent.collect_inventory()
        self.assertLess(len(json.dumps(inv)), 60000)
        self.assertIn('boot', inv.get('system', {}))


class Rmm(unittest.TestCase):
    def test_correctifs_noms_revalides(self):
        self.assertEqual(agent.correctifs('{"systeme":["openssl; id"]}', 5), (1, 'nom de mise à jour refusé'))
        self.assertEqual(agent.correctifs('{"apps":["-o","x"]}', 5)[0], 1)
        self.assertEqual(agent.correctifs('pas du json', 5)[0], 1)
        cmds, _ = agent.commandes_correctifs(['openssl', 'curl'], [])
        self.assertEqual(cmds[0][1][-2:], ['openssl', 'curl'])
        self.assertEqual(agent.kb_de_titre('2026-12 Cumulative Update (KB5049981)'), 'KB5049981')

    def test_script_parametres_en_variables_jamais_dans_le_texte(self):
        charge = json.dumps({'langage': 'sh', 'contenu': 'printf "%s|" "$NEXARC_NOM"; echo fini', 'params': {'NOM': '$(id); `id`'}, 'delai': 10})
        rc, out = agent.executer_script(charge)
        self.assertEqual((rc, out.strip()), (0, '$(id); `id`|fini'))
        self.assertEqual(agent.executer_script(json.dumps({'langage': 'sh', 'contenu': 'id', 'params': {'nom': 'x'}}))[0], 1)
        self.assertEqual(agent.executer_script(json.dumps({'langage': 'perl', 'contenu': 'print 1'}))[0], 1)
        rc, out = agent.executer_script(json.dumps({'langage': 'python', 'contenu': 'import os; print(os.environ["NEXARC_X"])', 'params': {'X': 'ok'}}))
        self.assertEqual((rc, out.strip()), (0, 'ok'))

    def test_gestion_fichiers(self):
        d = tempfile.mkdtemp()
        try:
            with open(os.path.join(d, 'b.txt'), 'w') as f:
                f.write('abc')
            os.mkdir(os.path.join(d, 'a'))
            rc, out = agent.gestion(json.dumps({'objet': 'fichiers', 'op': 'lister', 'chemin': d}))
            r = json.loads(out)
            self.assertEqual(rc, 0)
            self.assertEqual([(e['nom'], e['dossier'], e['taille']) for e in r['entrees']], [('a', True, None), ('b.txt', False, 3)])
            self.assertEqual(agent.gestion(json.dumps({'objet': 'fichiers', 'op': 'lister', 'chemin': 'relatif'})), (1, 'chemin absolu attendu'))
            self.assertEqual(agent.gestion(json.dumps({'objet': 'fichiers', 'op': 'supprimer', 'chemin': d}))[0], 1, 'jamais un dossier plein')
            self.assertEqual(agent.gestion(json.dumps({'objet': 'fichiers', 'op': 'supprimer', 'chemin': os.path.join(d, 'b.txt')}))[0], 0)
            self.assertEqual(agent.gestion(json.dumps({'objet': 'fichiers', 'op': 'telecharger', 'chemin': '/etc/hostname', 'transfert': 'x'}))[0], 1)
        finally:
            shutil.rmtree(d)

    def test_gestion_processus_et_services(self):
        rc, out = agent.gestion(json.dumps({'objet': 'processus', 'op': 'lister'}))
        self.assertEqual(rc, 0)
        self.assertTrue(any(p['pid'] == os.getpid() for p in json.loads(out)['processus']))
        self.assertEqual(agent.gestion(json.dumps({'objet': 'processus', 'op': 'tuer', 'pid': os.getpid()})), (1, 'processus refusé'))
        self.assertEqual(agent.gestion(json.dumps({'objet': 'services', 'op': 'arreter', 'nom': 'ssh;id'})), (1, 'nom de service refusé'))
        self.assertEqual(agent.gestion(json.dumps({'objet': 'disque', 'op': 'formater'})), (1, 'objet inconnu'))
        l = agent.analyser_systemctl('ssh.service loaded active running OpenBSD Secure Shell server\ncron.service loaded inactive dead Regular background program\n')
        self.assertEqual(l[0], {'nom': 'ssh', 'affichage': 'OpenBSD Secure Shell server', 'etat': 'running', 'demarrage': 'active'})
        self.assertEqual(l[1]['etat'], 'dead')
        self.assertEqual(agent.analyser_launchctl('PID\tStatus\tLabel\n123\t0\tcom.example.a\n-\t0\tcom.example.b\n'),
                         [{'nom': 'com.example.a', 'affichage': '', 'etat': 'running', 'demarrage': ''},
                          {'nom': 'com.example.b', 'affichage': '', 'etat': 'stopped', 'demarrage': ''}])

    def test_moniteurs(self):
        nom = agent.psutil.Process().name()
        r = agent.evaluer_moniteurs([
            {'id': 'a', 'type': 'processus', 'params': {'nom': nom}},
            {'id': 'b', 'type': 'processus', 'params': {'nom': nom, 'absent': True}},
            {'id': 'c', 'type': 'volume', 'params': {'chemin': '/', 'max': 100}},
            {'id': 'd', 'type': 'service', 'params': {'nom': 'x; id'}},
            {'id': 'e', 'type': 'inconnu', 'params': {}},
        ])
        self.assertEqual([(x['id'], x['ok']) for x in r], [('a', True), ('b', False), ('c', True)])


class Temperatures(unittest.TestCase):
    """Sondes de température : sorties réelles de psutil, Windows, nvidia-smi, macOS."""

    def test_psutil(self):
        T = collections.namedtuple('T', 'label current high critical')
        s = agent.analyser_psutil_temps({
            'coretemp': [T('Package id 0', 61.0, 80.0, 100.0), T('Core 0', 58.0, 80.0, 100.0)],
            'acpitz': [T('', 27.8, None, None), T('', 29.8, None, None)],
            'nvme': [T('Composite', 41.85, 81.85, 84.85)],
            'k10temp': [T('Tctl', 0.0, None, None)],
        })
        self.assertEqual([(x['name'], x['kind'], x['c']) for x in s], [
            ('Package id 0', 'cpu', 61.0), ('Core 0', 'cpu', 58.0), ('acpitz 1', 'board', 27.8), ('acpitz 2', 'board', 29.8), ('Composite', 'disk', 41.9)])
        self.assertEqual(s[0]['crit'], 100.0)
        self.assertEqual(agent.temp_principale(s), 61)
        self.assertEqual(agent.temp_principale([x for x in s if x['kind'] != 'cpu']), 30)
        self.assertIsNone(agent.temp_principale([x for x in s if x['kind'] == 'disk']))
        self.assertEqual(agent.analyser_psutil_temps({}), [])

    def test_zones_et_windows(self):
        z = agent.analyser_thermal_zones([('x86_pkg_temp', '52000\n'), ('acpitz', '-273000'), ('iwlwifi_1', 'x')])
        self.assertEqual(z, [{'name': 'x86_pkg_temp', 'kind': 'cpu', 'c': 52.0}])
        w = agent.analyser_temp_windows('{"name":"TZ00_0","c":49.9,"crit":119.9}')
        self.assertEqual(w, [{'name': 'TZ00_0', 'kind': 'board', 'c': 49.9, 'crit': 119.9}])
        self.assertEqual(len(agent.analyser_temp_windows('[{"name":"CPUZ_0","c":55},{"name":"TZ01","c":-273.2}]')), 1)
        self.assertEqual(agent.analyser_temp_windows('Accès refusé'), [])

    def test_gpu_et_mac(self):
        self.assertEqual(agent.analyser_nvidia_smi('NVIDIA GeForce RTX 3060, 47\nbad\n'), [{'name': 'NVIDIA GeForce RTX 3060', 'kind': 'gpu', 'c': 47.0}])
        m = agent.analyser_powermetrics('**** SMC sensors ****\n\nCPU die temperature: 52.31 C\nGPU die temperature: 44.00 C\n')
        self.assertEqual([(x['name'], x['c']) for x in m], [('CPU die', 52.3), ('GPU die', 44.0)])
        self.assertEqual(agent.temp_principale(m), 52)


if __name__ == '__main__':
    unittest.main()

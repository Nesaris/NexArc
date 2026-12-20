#!/usr/bin/env python3
"""Agent de supervision NEXARC.

Posé sur un poste, il remonte son état (CPU/RAM/disque, posture, inventaire,
logiciels, mises à jour) et relève ses tâches. Durci par rapport à la 1.x :

  - TLS TOUJOURS vérifié : autorité (système, ou fichier NEXARC_CA), ou
    empreinte SHA-256 épinglée (NEXARC_PIN). La vérification par autorité ne
    cède la place qu'à une empreinte bien formée, jamais à rien.
  - La posture remontée est constatée, jamais supposée : antivirus, pare-feu et
    chiffrement sont lus sur le poste ; ce qui ne peut pas l'être part
    « inconnu », et le serveur n'en tire aucune alerte.
  - Le jeton est PROPRE à cet agent : obtenu à l'inscription contre un code à
    usage unique, rangé avec l'URL dans un fichier 0600. Il ne traîne ni dans
    la table des processus, ni dans un fichier d'unité.
  - Aucun shell=True : chaque commande est un binaire fixe avec ses arguments en
    liste ; les types de tâches sont une liste fermée, identique au serveur ;
    les noms de paquets sont validés ; délais et tailles de sortie bornés.

Installation : le script d'inscription lance « --enroller » (échange du code,
écriture du jeton en 0600, pose du service). Ensuite le service lance l'agent
sans argument : il lit sa configuration et remonte.
"""
import argparse
import base64
import collections
import glob
import hashlib
import json
import os
import platform
import re
import secrets
import select
import shutil
import socket
import ssl
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse

IS_WIN = sys.platform.startswith('win')
IS_MAC = sys.platform == 'darwin'
IS_LINUX = not IS_WIN and not IS_MAC

try:
    import psutil
except ImportError:
    sys.exit('psutil requis :  pip install psutil requests')
try:
    import requests
    from requests.adapters import HTTPAdapter
except ImportError:
    sys.exit('requests requis :  pip install psutil requests')

VERSION = '2.11.0'
KINDS = {'cmd', 'install', 'uninstall', 'inventory', 'update', 'wol', 'eteindre', 'redemarrer', 'reveil-prep', 'preparer-ecran', 'agent-maj',
         'correctifs', 'script', 'gestion'}
PAQUET = re.compile(r'^[A-Za-z0-9][A-Za-z0-9._+:@/-]{0,120}$')
SORTIE_MAX = 100_000
# Un jeton refusé (révoqué, machine supprimée) ne redevient pas bon en
# insistant : l'agent se tait plus d'une heure, le temps que le serveur oublie
# ses échecs, et ne bloque pas l'adresse qu'il partage avec d'autres postes.
ATTENTE_JETON_REFUSE = 65 * 60
FP_SHA256 = re.compile(r'^[0-9a-f]{64}$')
# Sorties des outils de posture en anglais : elles sont analysées, pas affichées.
ENV_C = dict(os.environ, LC_ALL='C', LANG='C')
CONFIG_DIR = (os.path.join(os.environ.get('ProgramData', r'C:\ProgramData'), 'NexarcAgent') if IS_WIN
              else '/usr/local/nexarc-agent' if IS_MAC else '/opt/nexarc-agent')
CONFIG_FILE = os.path.join(CONFIG_DIR, 'agent.json')
JOURNAL_FICHIER = os.path.join(CONFIG_DIR, 'agent.log')
JOURNAL_MAX = 1_000_000


def journal(*parts):
    """Une ligne du service. Sous Linux, systemd la range (journalctl -u
    nexarc-agent) ; sous Windows et macOS, où aucun service ne garde la sortie,
    elle va aussi dans agent.log, à côté de la configuration et fermé comme
    elle : 1 Mo, plus une génération."""
    ligne = ' '.join(str(x) for x in parts)
    print(ligne, flush=True)
    if IS_LINUX:
        return
    try:
        if os.path.exists(JOURNAL_FICHIER) and os.path.getsize(JOURNAL_FICHIER) > JOURNAL_MAX:
            os.replace(JOURNAL_FICHIER, JOURNAL_FICHIER + '.1')
        with open(JOURNAL_FICHIER, 'a', encoding='utf-8') as f:
            f.write(time.strftime('%Y-%m-%d %H:%M:%S ') + ligne + '\n')
    except OSError:
        pass  # un journal plein ou illisible n'arrête jamais l'agent


def normaliser_empreinte(texte):
    """'sha256:AA:BB…' → 'aabb…' (64 hexa), ou ValueError : une empreinte mal
    formée ne doit jamais aboutir à une session sans vérification."""
    brut = re.sub(r'^\s*sha-?256\s*[:=]?\s*', '', str(texte or ''), flags=re.I)
    fp = re.sub(r'[^0-9a-fA-F]', '', brut).lower()
    if not FP_SHA256.match(fp):
        raise ValueError('empreinte SHA-256 invalide (64 caractères hexadécimaux attendus)')
    return fp


class EpingleAdapter(HTTPAdapter):
    """Exige que le certificat présenté ait exactement l'empreinte SHA-256
    épinglée (serveur au certificat auto-signé, confiance au premier usage).
    Sans correspondance, la connexion échoue avant le moindre octet envoyé."""

    def __init__(self, empreinte, **kw):
        self._fp = normaliser_empreinte(empreinte)
        super().__init__(**kw)

    def init_poolmanager(self, *a, **kw):
        kw['assert_fingerprint'] = self._fp
        super().init_poolmanager(*a, **kw)


class SessionAgent(requests.Session):
    """requests laisse REQUESTS_CA_BUNDLE / CURL_CA_BUNDLE, s'ils existent dans
    l'environnement, remplacer session.verify à chaque requête : une empreinte
    épinglée ou un NEXARC_CA seraient alors ignorés sans bruit. Ici le choix
    configuré l'emporte ; seul le chemin « autorités du système » accepte le
    lot désigné par l'environnement (c'est encore une vérification par autorité)."""

    def merge_environment_settings(self, url, proxies, stream, verify, cert):
        reglages = super().merge_environment_settings(url, proxies, stream, verify, cert)
        if verify is None and self.verify is not True:
            reglages['verify'] = self.verify
        return reglages


def session_http(url, pin=None, ca=None):
    """Deux chemins, et seulement deux :
      - empreinte épinglée : la vérification par autorité est remplacée par la
        comparaison de l'empreinte (urllib3 n'accepte assert_fingerprint
        qu'avec verify=False) — ce n'est pas une vérification en moins, c'est
        une vérification plus stricte : un seul certificat passe ;
      - sinon : vérification par autorité, toujours — le fichier NEXARC_CA
        s'il est donné, les autorités du système autrement."""
    s = SessionAgent()
    if pin:
        s.mount('https://', EpingleAdapter(pin))
        s.verify = False
    else:
        s.verify = ca if ca else True
    return s


def oskind():
    s = platform.system().lower()
    if s == 'windows':
        return 'win'
    if s == 'darwin':
        return 'mac'
    if s == 'linux':
        try:
            racine = os.geteuid() == 0
        except AttributeError:
            racine = False
        return 'srv' if not os.environ.get('DISPLAY') and racine else 'lin'
    return 'lin'


def os_label():
    s = platform.system()
    if s == 'Windows':
        return 'Windows ' + platform.release()
    if s == 'Darwin':
        return 'macOS ' + platform.mac_ver()[0]
    return '%s %s' % (s, platform.release())


def local_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(('192.0.2.1', 1))  # adresse de documentation : ne route pas, révèle l'IP locale
        ip = s.getsockname()[0]
        s.close()
        return ip
    except OSError:
        return socket.gethostbyname(socket.gethostname())


def disk_percent():
    try:
        return int(psutil.disk_usage('C:\\' if IS_WIN else '/').percent)
    except OSError:
        return 0


def run(cmd, timeout=25, env=None):
    """Exécute une commande — binaire fixe, arguments en LISTE, jamais shell=True.
    Renvoie (rc, sortie) et ne lève jamais."""
    try:
        r = subprocess.run(cmd, shell=False, capture_output=True, text=True, timeout=timeout, errors='replace', env=env)
        return r.returncode, ((r.stdout or '') + (r.stderr or ''))[:SORTIE_MAX]
    except subprocess.TimeoutExpired:
        return 124, '[délai dépassé]'
    except (OSError, ValueError) as e:
        return 1, str(e)


# Chaque lecteur rend un état du vocabulaire que le serveur connaît, ou
# « inconnu » quand l'outil manque ou répond de travers. Les analyseurs sont
# des fonctions pures, essayées sur des sorties réelles dans test_agent.py.
POWERSHELL = ['powershell', '-NoProfile', '-NonInteractive', '-Command']


def av_securitycenter(etats):
    """productState des antivirus que Windows déclare (SecurityCenter2) : bit
    0x1000 = moteur actif, bit 0x10 = signatures périmées."""
    if not etats:
        return 'absent'
    actifs = [e for e in etats if (e >> 12) & 0x1]
    if not actifs:
        return 'inactif'
    return 'à jour' if any(not (e & 0x10) for e in actifs) else 'obsolète'


def av_defender(etat):
    """Get-MpComputerStatus (Windows Server, sans centre de sécurité)."""
    if not etat.get('AntivirusEnabled') or not etat.get('RealTimeProtectionEnabled'):
        return 'inactif'
    age = etat.get('AntivirusSignatureAge')
    return 'obsolète' if isinstance(age, int) and age > 7 else 'à jour'


def antivirus_state():
    try:
        if IS_WIN:
            rc, out = run(POWERSHELL + ['(Get-CimInstance -Namespace root/SecurityCenter2 -ClassName AntiVirusProduct '
                                        '-ErrorAction Stop | ForEach-Object { $_.productState }) -join ","'], 30)
            if rc == 0:
                return av_securitycenter([int(x) for x in out.strip().split(',') if x.strip().isdigit()])
            rc, out = run(POWERSHELL + ['Get-MpComputerStatus -ErrorAction Stop | Select-Object AntivirusEnabled,'
                                        'RealTimeProtectionEnabled,AntivirusSignatureAge | ConvertTo-Json'], 30)
            return av_defender(json.loads(out)) if rc == 0 else 'inconnu'
        if IS_MAC:
            # XProtect fait partie du système et ne se désactive pas.
            for chemin in ('/Library/Apple/System/Library/CoreServices/XProtect.bundle',
                           '/System/Library/CoreServices/XProtect.bundle'):
                if os.path.isdir(chemin):
                    return 'actif'
            return 'inconnu'
        # Linux : ClamAV est le seul moteur reconnu ; son absence est dite telle.
        rc, out = run(['systemctl', 'is-active', 'clamav-daemon', 'clamd@scan'], 8, env=ENV_C)
        if 'active' in out.split():
            return 'actif'
        return 'inactif' if (shutil.which('clamscan') or shutil.which('clamdscan')) else 'absent'
    except (OSError, ValueError):
        return 'inconnu'


def pare_feu_windows(sortie):
    """(Get-NetFirewallProfile).Enabled joint par des virgules : 'True,True,True'."""
    vals = [v.strip().lower() for v in sortie.strip().split(',') if v.strip()]
    if not vals or any(v not in ('true', 'false') for v in vals):
        return 'inconnu'
    return 'actif' if all(v == 'true' for v in vals) else 'inactif'


def pare_feu_macos(sortie):
    s = sortie.lower()
    if re.search(r'state = [12]\b', s) or 'is enabled' in s:
        return 'actif'
    if 'state = 0' in s or 'is disabled' in s:
        return 'inactif'
    return 'inconnu'


def nft_filtre_entree(sortie):
    """Vrai si une chaîne accrochée à l'entrée filtre quelque chose : politique
    drop, ou au moins une règle."""
    for bloc in re.findall(r'chain [^{]+\{(.*?)\n\s*\}', sortie, re.S):
        if 'hook input' not in bloc:
            continue
        if 'policy drop' in bloc:
            return True
        regles = [l.strip() for l in bloc.splitlines() if l.strip() and not l.strip().startswith('type ')]
        if regles:
            return True
    return False


def iptables_filtre_entree(sortie):
    return bool(re.search(r'^-P INPUT (DROP|REJECT)', sortie, re.M) or re.search(r'^-A INPUT ', sortie, re.M))


def firewall_state():
    try:
        if IS_WIN:
            rc, out = run(POWERSHELL + ['(Get-NetFirewallProfile -ErrorAction Stop).Enabled -join ","'], 30)
            return pare_feu_windows(out) if rc == 0 else 'inconnu'
        if IS_MAC:
            rc, out = run(['/usr/libexec/ApplicationFirewall/socketfilterfw', '--getglobalstate'], 8, env=ENV_C)
            return pare_feu_macos(out) if rc == 0 else 'inconnu'
        lu = False
        if shutil.which('firewall-cmd'):
            lu = True
            if run(['firewall-cmd', '--state'], 8, env=ENV_C)[1].strip() == 'running':
                return 'actif'
        if shutil.which('ufw'):
            rc, out = run(['ufw', 'status'], 8, env=ENV_C)
            if rc == 0:
                lu = True
                if re.search(r'^Status:\s*active', out, re.M):
                    return 'actif'
        if shutil.which('nft'):
            rc, out = run(['nft', 'list', 'ruleset'], 8, env=ENV_C)
            if rc == 0:
                lu = True
                if nft_filtre_entree(out):
                    return 'actif'
        if shutil.which('iptables'):
            rc, out = run(['iptables', '-S', 'INPUT'], 8, env=ENV_C)
            if rc == 0:
                lu = True
                if iptables_filtre_entree(out):
                    return 'actif'
        return 'inactif' if lu else 'inconnu'
    except (OSError, ValueError):
        return 'inconnu'


def encryption_state():
    try:
        if IS_WIN:
            # ProtectionStatus est une énumération (On/Off), pas un texte traduit.
            rc, out = run(POWERSHELL + ['(Get-BitLockerVolume -MountPoint $env:SystemDrive -ErrorAction Stop).ProtectionStatus'], 30)
            if rc != 0:
                return 'inconnu'
            return 'BitLocker actif' if out.strip() == 'On' else 'non chiffré'
        if IS_MAC:
            rc, out = run(['fdesetup', 'status'], 8, env=ENV_C)
            if rc != 0:
                return 'inconnu'
            return 'FileVault actif' if 'filevault is on' in out.lower() else 'non chiffré'
        rc, out = run(['lsblk', '-n', '-o', 'TYPE'], 8, env=ENV_C)
        if rc != 0:
            return 'inconnu'
        return 'LUKS actif' if 'crypt' in out.split() else 'non chiffré'
    except (OSError, ValueError):
        return 'inconnu'


# Nombre de mises à jour en attente au dernier constat : la liste complète
# n'est relevée qu'un rapport sur douze, le compte part à chaque rapport.
_MAJ_EN_ATTENTE = [0]


# Températures, en °C. « temps » : le détail des sondes (24 au plus) ;
# « temp » : la valeur que la console affiche et surveille, la plus chaude
# des sondes du processeur, sinon de la carte mère, sinon du GPU. Les
# disques ont la leur dans l'inventaire (SMART). Sans sonde lisible (une VM,
# un Mac Apple Silicon), rien ne part : la console affiche « — ».
PUCES_CPU = ('coretemp', 'k10temp', 'zenpower', 'cpu_thermal', 'cpu-thermal', 'soc_thermal', 'x86_pkg_temp', 'cpu', 'tctl')
PUCES_GPU = ('amdgpu', 'radeon', 'nouveau', 'nvidia', 'i915', 'gpu')
PUCES_DISQUE = ('nvme', 'drivetemp')
TEMP_WINDOWS = r'''
$r = @()
try { Get-CimInstance -Namespace root/wmi -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction Stop | ForEach-Object {
  $r += [pscustomobject]@{ name = ($_.InstanceName -replace '^.*\\', ''); c = [math]::Round($_.CurrentTemperature / 10 - 273.15, 1); crit = [math]::Round($_.CriticalTripPoint / 10 - 273.15, 1) } } } catch {}
if (-not $r) { try { Get-CimInstance -ClassName Win32_PerfFormattedData_Counters_ThermalZoneInformation -ErrorAction Stop | ForEach-Object {
  $r += [pscustomobject]@{ name = ($_.Name -replace '^.*\\', ''); c = [math]::Round($_.HighPrecisionTemperature / 10 - 273.15, 1) } } } catch {} }
ConvertTo-Json -Compress -InputObject @($r)
'''


def plausible(c):
    return isinstance(c, (int, float)) and not isinstance(c, bool) and 0 < c < 130


def sorte_de_puce(puce):
    p = (puce or '').lower()
    if p.startswith(PUCES_CPU) or 'cpu' in p or 'package' in p:
        return 'cpu'
    if p.startswith(PUCES_GPU) or 'gpu' in p:
        return 'gpu'
    if p.startswith(PUCES_DISQUE):
        return 'disk'
    return 'board'


def sonde(nom, sorte, c, haut=None, crit=None):
    s = {'name': str(nom)[:40], 'kind': sorte, 'c': round(float(c), 1)}
    if plausible(haut):
        s['high'] = round(float(haut), 1)
    if isinstance(crit, (int, float)) and not isinstance(crit, bool) and 0 < crit < 200:
        s['crit'] = round(float(crit), 1)
    return s


def analyser_psutil_temps(capteurs):
    """psutil.sensors_temperatures() → sondes. Une puce à plusieurs sondes
    sans libellé les numérote (acpitz 1, acpitz 2)."""
    out = []
    for puce, items in (capteurs or {}).items():
        sorte = sorte_de_puce(puce)
        for i, t in enumerate(items or []):
            c = getattr(t, 'current', None)
            if not plausible(c):
                continue
            libelle = (getattr(t, 'label', '') or '').strip()
            if not libelle:
                libelle = puce if len(items) == 1 else '%s %d' % (puce, i + 1)
            elif sorte == 'cpu' and not libelle.lower().startswith(('package', 'core', 'tctl', 'tdie', 'tccd', 'cpu')):
                libelle = '%s %s' % (puce, libelle)
            out.append(sonde(libelle, sorte, c, getattr(t, 'high', None), getattr(t, 'critical', None)))
    return out


def analyser_thermal_zones(zones):
    """[(type, millidegrés)] lus dans /sys/class/thermal, quand psutil n'a rien."""
    out = []
    for typ, brut in zones:
        try:
            c = int(str(brut).strip()) / 1000
        except ValueError:
            continue
        if plausible(c):
            out.append(sonde(typ or 'zone', sorte_de_puce(typ), c))
    return out


def analyser_temp_windows(texte):
    try:
        j = json.loads(texte)
    except (ValueError, TypeError):
        return []
    if isinstance(j, dict):
        j = [j]
    out = []
    for z in j if isinstance(j, list) else []:
        if isinstance(z, dict) and plausible(z.get('c')):
            sorte = sorte_de_puce(z.get('name'))
            out.append(sonde(z.get('name') or 'zone', 'board' if sorte == 'disk' else sorte, z['c'], None, z.get('crit')))
    return out


def analyser_nvidia_smi(texte):
    """nvidia-smi --query-gpu=name,temperature.gpu --format=csv,noheader,nounits"""
    out = []
    for ligne in (texte or '').splitlines():
        nom, _, c = ligne.rpartition(',')
        try:
            c = float(c.strip())
        except ValueError:
            continue
        if nom.strip() and plausible(c):
            out.append(sonde(nom.strip(), 'gpu', c))
    return out


def analyser_powermetrics(texte):
    """powermetrics --samplers smc (Mac Intel) : « CPU die temperature: 52.31 C »."""
    out = []
    for nom, sorte in (('CPU die', 'cpu'), ('GPU die', 'gpu')):
        m = re.search(r'%s temperature:\s*([\d.]+)\s*C' % nom, texte or '')
        if m and plausible(float(m.group(1))):
            out.append(sonde(nom, sorte, float(m.group(1))))
    return out


def temp_principale(sondes):
    for sorte in ('cpu', 'board', 'gpu'):
        v = [s['c'] for s in sondes if s.get('kind') == sorte]
        if v:
            return int(round(max(v)))
    return None


def lire_temperatures():
    sondes = []
    if IS_WIN:
        rc, out = run(POWERSHELL + [TEMP_WINDOWS], 30)
        if rc == 0:
            sondes = analyser_temp_windows(out)
    elif IS_MAC:
        rc, out = run(['powermetrics', '--samplers', 'smc', '-i', '1000', '-n', '1'], 15, ENV_C)
        if rc == 0:
            sondes = analyser_powermetrics(out)
    else:
        try:
            sondes = analyser_psutil_temps(psutil.sensors_temperatures())
        except (AttributeError, OSError):
            sondes = []
        if not sondes:
            zones = []
            for z in sorted(glob.glob('/sys/class/thermal/thermal_zone*')):
                zones.append((lire(z + '/type').strip(), lire(z + '/temp')))
            sondes = analyser_thermal_zones(zones)
    nv = shutil.which('nvidia-smi')
    if nv and not any(s['kind'] == 'gpu' and s['name'] != 'GPU die' for s in sondes):
        rc, out = run([nv, '--query-gpu=name,temperature.gpu', '--format=csv,noheader,nounits'], 10, ENV_C)
        if rc == 0:
            sondes += analyser_nvidia_smi(out)
    return sondes[:24]


# Une lecture par minute au plus : sous Windows et macOS, elle lance un
# processus ; entre deux, la dernière repart telle quelle.
_TEMPS = {'at': 0, 'sondes': []}


def temperatures():
    if time.time() - _TEMPS['at'] >= 55:
        try:
            _TEMPS['sondes'] = lire_temperatures()
        except Exception as e:  # noqa: BLE001 — une sonde qui casse ne bloque pas la remontée
            journal('[nexarc-agent] températures :', e)
            _TEMPS['sondes'] = []
        _TEMPS['at'] = time.time()
    return _TEMPS['sondes']


def collect(site, name='', relais=False):
    p = {
        # Le nom d'hôte réel : le nom donné à l'inscription est déjà connu de la console.
        'hostname': socket.gethostname()[:80],
        'ip': local_ip(), 'os': os_label(), 'oskind': oskind(),
        'role': 'relais' if relais else 'poste', 'site': site,
        'cpu': int(psutil.cpu_percent(interval=1)), 'ram': int(psutil.virtual_memory().percent),
        'disk': disk_percent(), 'av': antivirus_state(), 'fw': firewall_state(), 'enc': encryption_state(),
        'patch': min(_MAJ_EN_ATTENTE[0], 999),
    }
    sondes = temperatures()
    if sondes:
        p['temps'] = sondes
        t = temp_principale(sondes)
        if t is not None:
            p['temp'] = t
    return p


def collect_inventory():
    inv = {
        'hostname': socket.gethostname(), 'os': os_label(), 'arch': platform.machine(),
        'kernel': platform.release(), 'cpu_cores': psutil.cpu_count(logical=False) or psutil.cpu_count() or 0,
        'cpu_threads': psutil.cpu_count() or 0, 'ram_total_gb': round(psutil.virtual_memory().total / 1024 ** 3, 1),
        'cpu_model': platform.processor() or '',
    }
    try:
        if IS_LINUX:
            with open('/proc/cpuinfo') as f:
                for line in f:
                    if line.lower().startswith('model name'):
                        inv['cpu_model'] = line.split(':', 1)[1].strip()
                        break
            for cle, chemin in (('vendor', 'sys_vendor'), ('model', 'product_name'), ('serial', 'product_serial')):
                try:
                    with open('/sys/class/dmi/id/' + chemin) as f:
                        inv[cle] = f.read().strip()
                except OSError:
                    pass  # champ DMI illisible sans droits ou absent en VM : laissé vide
        elif IS_MAC:
            rc, out = run(['sysctl', '-n', 'machdep.cpu.brand_string'])
            if rc == 0:
                inv['cpu_model'] = out.strip()
            rc, out = run(['sysctl', '-n', 'hw.model'])
            if rc == 0:
                inv['model'] = out.strip()
            inv['vendor'] = 'Apple'
        elif IS_WIN:
            rc, out = run(['powershell', '-NoProfile', '-Command',
                           '$c=Get-CimInstance Win32_ComputerSystem;$b=Get-CimInstance Win32_BIOS;'
                           '"$($c.Manufacturer)|$($c.Model)|$($b.SerialNumber)"'])
            if rc == 0 and '|' in out:
                v, m, s = (out.strip().split('|') + ['', '', ''])[:3]
                inv['vendor'], inv['model'], inv['serial'] = v, m, s
    except Exception:  # noqa: BLE001 — inventaire au mieux
        pass

    disks = []
    for part in psutil.disk_partitions(all=False):
        try:
            u = psutil.disk_usage(part.mountpoint)
            disks.append({'device': part.device, 'mount': part.mountpoint, 'fs': part.fstype,
                          'total_gb': round(u.total / 1024 ** 3, 1), 'used_pct': int(u.percent)})
        except OSError:
            continue
    inv['disks'] = disks[:12]
    nics = []
    try:
        for nom, items in psutil.net_if_addrs().items():
            ip4 = next((a.address for a in items if a.family == socket.AF_INET), '')
            mac = next((a.address for a in items if getattr(a, 'family', None) == getattr(psutil, 'AF_LINK', -1)), '')
            if ip4 and not ip4.startswith('127.'):
                nics.append({'name': nom, 'ip': ip4, 'mac': mac})
    except (OSError, AttributeError):
        pass  # interfaces illisibles (droits, plateforme) : l'inventaire part sans elles
    inv['nics'] = nics[:8]
    materiel = collect_materiel()
    for cle in ('serial', 'model'):
        if materiel.get(cle) and not inv.get(cle):
            inv[cle] = materiel.pop(cle)
        else:
            materiel.pop(cle, None)
    inv.update(materiel)
    return inv


# ── Matériel détaillé ───────────────────────────────────────────────────────
# BIOS, carte mère, barrettes, disques physiques (santé), cartes graphiques,
# écrans, TPM, démarrage sécurisé, batterie, réseau et système. Tout est lu
# au mieux : ce qui manque (droits, VM, outil absent) part vide, jamais
# inventé. Les analyseurs sont des fonctions pures, essayées dans test_agent.py.
LIMITES_MATERIEL = {'memory': 32, 'physical_disks': 16, 'gpus': 6, 'monitors': 8, 'net': 8}


def borne_materiel(v, prof=0):
    """Chaînes coupées à 120, listes bornées, vides retirés : l'inventaire reste petit."""
    if isinstance(v, dict):
        out = {}
        for k, x in v.items():
            x = borne_materiel(x, prof + 1)
            if x not in (None, '', [], {}):
                if isinstance(x, list) and k in LIMITES_MATERIEL:
                    x = x[:LIMITES_MATERIEL[k]]
                out[str(k)[:40]] = x
        return out
    if isinstance(v, list):
        return [y for y in (borne_materiel(x, prof + 1) for x in v[:32]) if y not in (None, '', [], {})]
    if isinstance(v, str):
        v = v.strip().strip('\x00').strip()
        return v[:120]
    if isinstance(v, bool) or v is None:
        return v
    if isinstance(v, (int, float)):
        return round(v, 2) if isinstance(v, float) else v
    return str(v)[:120]


def entier(v):
    try:
        return int(float(str(v).strip().split()[0]))
    except (ValueError, IndexError, TypeError):
        return None


# Valeurs bidon que les fabricants laissent dans le DMI.
DMI_BIDON = re.compile(r'^(to be filled by o\.?e\.?m\.?|default string|not specified|none|system serial number|0+|unknown|n/a|\s*)$', re.I)


def dmi_propre(v):
    v = (v or '').strip()
    return '' if DMI_BIDON.match(v) else v


def analyser_dmidecode_memoire(sortie):
    """dmidecode -t 17 → (barrettes posées, nombre d'emplacements)."""
    barrettes, emplacements = [], 0
    for bloc in re.split(r'\n(?=Handle )', sortie or ''):
        if 'Memory Device' not in bloc:
            continue
        emplacements += 1
        champs = {}
        for ligne in bloc.splitlines():
            if ':' in ligne and ligne.startswith(('\t', ' ')):
                k, v = ligne.strip().split(':', 1)
                champs[k.strip()] = v.strip()
        taille = champs.get('Size', '')
        if not taille or taille.lower().startswith(('no module', 'not installed', 'unknown')):
            continue
        n = entier(taille) or 0
        go = n / 1024 if 'MB' in taille else n * 1024 if 'TB' in taille else n
        barrettes.append({
            'slot': champs.get('Locator', ''), 'size_gb': round(go, 1),
            'type': dmi_propre(champs.get('Type', '')), 'speed': entier(champs.get('Configured Memory Speed') or champs.get('Speed') or ''),
            'vendor': dmi_propre(champs.get('Manufacturer', '')), 'part': dmi_propre(champs.get('Part Number', '')),
            'serial': dmi_propre(champs.get('Serial Number', '')),
        })
    return barrettes, emplacements


def analyser_edid(octets):
    """Nom, numéro de série et fabricant d'un écran depuis son EDID (128 octets ou plus)."""
    if not octets or len(octets) < 128 or octets[:8] != b'\x00\xff\xff\xff\xff\xff\xff\x00':
        return None
    code = (octets[8] << 8) | octets[9]
    fab = ''.join(chr(((code >> s) & 0x1f) + 64) for s in (10, 5, 0))
    ecran = {'vendor': fab if fab.isalpha() else ''}
    for i in range(54, 126, 18):
        d = octets[i:i + 18]
        if d[0:2] == b'\x00\x00' and d[3] in (0xfc, 0xff):
            texte = d[5:18].split(b'\x0a')[0].decode('ascii', 'replace').strip()
            ecran['name' if d[3] == 0xfc else 'serial'] = texte
    if not ecran.get('serial'):
        num = int.from_bytes(octets[12:16], 'little')
        if num:
            ecran['serial'] = str(num)
    annee = 1990 + octets[17] if octets[17] else None
    if annee:
        ecran['year'] = annee
    return ecran


def analyser_lspci_gpu(sortie):
    """lspci -mm → cartes graphiques (classes VGA, 3D, Display)."""
    out = []
    for ligne in (sortie or '').splitlines():
        champs = re.findall(r'"([^"]*)"', ligne)
        if len(champs) >= 3 and re.search(r'VGA|3D|Display', champs[0]):
            out.append({'name': ('%s %s' % (champs[1], champs[2])).strip()})
    return out


def analyser_smartctl(texte):
    """smartctl -j (une sortie) → santé, usure, température, heures."""
    try:
        j = json.loads(texte)
    except (ValueError, TypeError):
        return {}
    out = {}
    st = j.get('smart_status')
    if isinstance(st, dict) and 'passed' in st:
        out['health'] = 'Healthy' if st['passed'] else 'Failing'
    t = (j.get('temperature') or {}).get('current')
    if isinstance(t, (int, float)):
        out['temp_c'] = t
    h = (j.get('power_on_time') or {}).get('hours')
    if isinstance(h, (int, float)):
        out['hours'] = h
    nv = j.get('nvme_smart_health_information_log') or {}
    if isinstance(nv.get('percentage_used'), (int, float)):
        out['wear_pct'] = nv['percentage_used']
    else:
        for attr in (j.get('ata_smart_attributes') or {}).get('table', []):
            if attr.get('id') in (177, 231, 233) and isinstance(attr.get('value'), int):
                # Ces attributs donnent la vie restante en % : l'usure en est le complément.
                out['wear_pct'] = max(0, 100 - attr['value']) if attr['id'] != 233 else max(0, 100 - attr['value'])
                break
    return out


def analyser_wifi_netsh(sortie):
    """netsh wlan show interfaces → réseau et signal de l'interface connectée."""
    ssid = signal = None
    for ligne in (sortie or '').splitlines():
        k, _, v = ligne.partition(':')
        k = k.strip().lower()
        if k == 'ssid':
            ssid = v.strip()
        elif k == 'signal':
            signal = entier(v.replace('%', ''))
    return {'ssid': ssid, 'signal_pct': signal} if ssid else {}


def analyser_resolv(texte):
    return [l.split()[1] for l in (texte or '').splitlines() if l.startswith('nameserver') and len(l.split()) > 1][:4]


def passerelle_linux(texte):
    """/proc/net/route → {interface: passerelle IPv4 par défaut}."""
    out = {}
    for ligne in (texte or '').splitlines()[1:]:
        c = ligne.split()
        if len(c) > 2 and c[1] == '00000000' and c[2] != '00000000':
            out[c[0]] = socket.inet_ntoa(struct.pack('<I', int(c[2], 16)))
    return out


def analyser_system_profiler(j):
    """system_profiler -json (macOS) → morceaux d'inventaire."""
    inv = {}
    hw = ((j.get('SPHardwareDataType') or [{}])[0]) or {}
    inv['bios'] = {'vendor': 'Apple', 'version': hw.get('boot_rom_version', '')}
    if hw.get('serial_number'):
        inv['serial'] = hw['serial_number']
    if hw.get('machine_name'):
        inv['model'] = ('%s %s' % (hw.get('machine_name', ''), hw.get('machine_model', ''))).strip()
    barrettes = []
    for groupe in j.get('SPMemoryDataType') or []:
        for b in (groupe.get('_items') or [groupe]):
            taille = b.get('dimm_size') or b.get('SPMemoryDataType') or ''
            if not taille or 'empty' in str(taille).lower():
                continue
            barrettes.append({'slot': b.get('_name', ''), 'size_gb': entier(taille), 'type': b.get('dimm_type', ''),
                              'speed': entier(b.get('dimm_speed', '')), 'vendor': b.get('dimm_manufacturer', ''),
                              'part': b.get('dimm_part_number', ''), 'serial': b.get('dimm_serial_number', '')})
    inv['memory'] = barrettes
    disques = []
    for cle, media in (('SPNVMeDataType', 'NVMe'), ('SPSerialATADataType', '')):
        for ctrl in j.get(cle) or []:
            for d in ctrl.get('_items') or []:
                sm = str(d.get('smart_status', ''))
                disques.append({'model': d.get('device_model') or d.get('_name', ''), 'serial': d.get('device_serial', ''),
                                'size_gb': round(entier(d.get('size_in_bytes')) / 1e9) if entier(d.get('size_in_bytes')) else None,
                                'media': media or ('SSD' if 'yes' in str(d.get('spsata_medium_type', '') or d.get('spsata_solid_state', '')).lower() else ''),
                                'health': 'Healthy' if sm.lower() == 'verified' else ('Failing' if sm else '')})
    inv['physical_disks'] = disques
    gpus, ecrans = [], []
    for g in j.get('SPDisplaysDataType') or []:
        gpus.append({'name': g.get('sppci_model') or g.get('_name', ''), 'vram_gb': entier(g.get('spdisplays_vram') or g.get('spdisplays_vram_shared') or '')})
        for e in g.get('spdisplays_ndrvs') or []:
            ecrans.append({'name': e.get('_name', ''), 'serial': e.get('_spdisplays_display-serial-number', '') or e.get('spdisplays_display-serial-number', ''),
                           'resolution': e.get('_spdisplays_resolution', '') or e.get('spdisplays_resolution', '')})
    inv['gpus'], inv['monitors'] = gpus, ecrans
    for p in j.get('SPPowerDataType') or []:
        bat = p.get('sppower_battery_health_info')
        if isinstance(bat, dict):
            inv['battery'] = {'cycles': entier(bat.get('sppower_battery_cycle_count')),
                              'health_pct': entier(str(bat.get('sppower_battery_health_maximum_capacity', '')).replace('%', '')),
                              'condition': bat.get('sppower_battery_health', '')}
    return inv


MATERIEL_WINDOWS = r'''
$ErrorActionPreference='SilentlyContinue'
$o=@{}
$b=Get-CimInstance Win32_BIOS
$o.bios=@{vendor=$b.Manufacturer;version=$b.SMBIOSBIOSVersion;date=$(if($b.ReleaseDate){$b.ReleaseDate.ToString('yyyy-MM-dd')})}
$m=Get-CimInstance Win32_BaseBoard
$o.board=@{vendor=$m.Manufacturer;model=$m.Product;serial=$m.SerialNumber}
$o.memory=@(Get-CimInstance Win32_PhysicalMemory|%{@{slot=$_.DeviceLocator;size_gb=[math]::Round($_.Capacity/1GB,1);speed=$_.ConfiguredClockSpeed;smbios_type=$_.SMBIOSMemoryType;vendor=$_.Manufacturer;part=$_.PartNumber;serial=$_.SerialNumber}})
$o.memory_slots=(Get-CimInstance Win32_PhysicalMemoryArray|Measure-Object -Property MemoryDevices -Sum).Sum
$o.physical_disks=@(Get-PhysicalDisk|%{$r=$_|Get-StorageReliabilityCounter;@{model=$_.FriendlyName;serial=$_.SerialNumber;size_gb=[math]::Round($_.Size/1GB);media="$($_.MediaType)";bus="$($_.BusType)";health="$($_.HealthStatus)";wear_pct=$r.Wear;temp_c=$r.Temperature;hours=$r.PowerOnHours}})
$o.gpus=@(Get-CimInstance Win32_VideoController|%{@{name=$_.Name;driver=$_.DriverVersion;vram_gb=$(if($_.AdapterRAM -gt 0){[math]::Round($_.AdapterRAM/1GB,1)})}})
$o.monitors=@(Get-CimInstance -Namespace root\wmi WmiMonitorID|%{@{name=(-join[char[]]($_.UserFriendlyName|?{$_}));vendor=(-join[char[]]($_.ManufacturerName|?{$_}));serial=(-join[char[]]($_.SerialNumberID|?{$_}));year=$_.YearOfManufacture}})
$t=Get-CimInstance -Namespace root\cimv2\security\microsofttpm Win32_Tpm
$o.tpm=@{present=[bool]$t;version=$(if($t){($t.SpecVersion -split ',')[0].Trim()});enabled=$t.IsEnabled_InitialValue}
try{$o.secure_boot=[bool](Confirm-SecureBootUEFI)}catch{}
$bs=Get-CimInstance -Namespace root\wmi BatteryStaticData|Select-Object -First 1
if($bs){$bf=Get-CimInstance -Namespace root\wmi BatteryFullChargedCapacity|Select-Object -First 1;$bc=Get-CimInstance -Namespace root\wmi BatteryCycleCount|Select-Object -First 1
$o.battery=@{design_mwh=$bs.DesignedCapacity;full_mwh=$bf.FullChargedCapacity;cycles=$bc.CycleCount}}
$os=Get-CimInstance Win32_OperatingSystem;$cs=Get-CimInstance Win32_ComputerSystem
$o.system=@{build=$os.BuildNumber;edition=$os.Caption;install=$(if($os.InstallDate){$os.InstallDate.ToString('yyyy-MM-dd')});user=$cs.UserName;domain=$cs.Domain;joined=[bool]$cs.PartOfDomain}
$o.net=@(Get-NetAdapter -Physical|?{$_.Status -eq 'Up'}|%{$c=Get-NetIPConfiguration -InterfaceIndex $_.ifIndex;$i=Get-NetIPInterface -InterfaceIndex $_.ifIndex -AddressFamily IPv4;@{name=$_.Name;description=$_.InterfaceDescription;speed_mbps=[int64]($_.Speed/1000000);gateway="$($c.IPv4DefaultGateway.NextHop)";dns=@($c.DNSServer|?{$_.AddressFamily -eq 2}|%{$_.ServerAddresses});dhcp=($i.Dhcp -eq 'Enabled');wireless=($_.PhysicalMediaType -match '802.11')}})
$o|ConvertTo-Json -Depth 5 -Compress
'''

# SMBIOSMemoryType → nom courant.
TYPES_MEMOIRE = {20: 'DDR', 21: 'DDR2', 24: 'DDR3', 26: 'DDR4', 27: 'LPDDR', 28: 'LPDDR2', 29: 'LPDDR3', 30: 'LPDDR4', 34: 'DDR5', 35: 'LPDDR5'}


def analyser_materiel_windows(texte):
    try:
        j = json.loads(texte)
    except (ValueError, TypeError):
        return {}
    if not isinstance(j, dict):
        return {}
    for cle in ('memory', 'physical_disks', 'gpus', 'monitors', 'net'):
        v = j.get(cle)
        j[cle] = v if isinstance(v, list) else ([v] if isinstance(v, dict) else [])
    for b in j['memory']:
        b['type'] = TYPES_MEMOIRE.get(b.pop('smbios_type', None), '')
        for k in ('vendor', 'part', 'serial'):
            b[k] = dmi_propre(str(b.get(k) or ''))
    for d in j['physical_disks']:
        if d.get('media') in ('Unspecified', '0'):
            d['media'] = ''
        if d.get('bus') == 'NVMe':
            d['media'] = 'NVMe'
    bat = j.get('battery')
    if isinstance(bat, dict) and bat.get('design_mwh') and bat.get('full_mwh'):
        bat['health_pct'] = min(100, round(bat['full_mwh'] * 100 / bat['design_mwh']))
    for n in j['net']:
        if isinstance(n.get('dns'), str):
            n['dns'] = [n['dns']]
        if not n.get('gateway'):
            n.pop('gateway', None)
    if isinstance(j.get('board'), dict):
        j['board'] = {k: dmi_propre(str(v or '')) for k, v in j['board'].items()}
    return j


def lire(chemin, binaire=False):
    try:
        with open(chemin, 'rb' if binaire else 'r') as f:
            return f.read()
    except (OSError, UnicodeDecodeError):
        return b'' if binaire else ''


def materiel_linux():
    dmi = lambda n: dmi_propre(lire('/sys/class/dmi/id/' + n))  # noqa: E731
    inv = {
        'bios': {'vendor': dmi('bios_vendor'), 'version': dmi('bios_version'), 'date': dmi('bios_date')},
        'board': {'vendor': dmi('board_vendor'), 'model': dmi('board_name'), 'serial': dmi('board_serial')},
    }
    if shutil.which('dmidecode'):
        rc, out = run(['dmidecode', '-t', '17'], 20, ENV_C)
        if rc == 0:
            inv['memory'], inv['memory_slots'] = analyser_dmidecode_memoire(out)
    disques = []
    rc, out = run(['lsblk', '-J', '-d', '-b', '-o', 'NAME,MODEL,SERIAL,SIZE,ROTA,TRAN,TYPE'], 15, ENV_C)
    try:
        liste = json.loads(out).get('blockdevices', []) if rc == 0 else []
    except ValueError:
        liste = []
    smart = shutil.which('smartctl')
    for d in liste:
        if d.get('type') != 'disk' or str(d.get('name', '')).startswith(('loop', 'zram', 'ram')):
            continue
        tran = (d.get('tran') or '').lower()
        disque = {'model': d.get('model') or '', 'serial': d.get('serial') or '', 'size_gb': round(int(d.get('size') or 0) / 1e9),
                  'media': 'NVMe' if tran == 'nvme' else ('HDD' if d.get('rota') in (True, '1', 1) else 'SSD'), 'bus': tran.upper()}
        if smart:
            _, s = run([smart, '-j', '-H', '-A', '/dev/' + d['name']], 20, ENV_C)
            disque.update(analyser_smartctl(s))
        disques.append(disque)
    inv['physical_disks'] = disques
    if shutil.which('lspci'):
        rc, out = run(['lspci', '-mm'], 15, ENV_C)
        if rc == 0:
            inv['gpus'] = analyser_lspci_gpu(out)
    ecrans = []
    for chemin in sorted(glob.glob('/sys/class/drm/card*-*/edid')):
        if lire(os.path.join(os.path.dirname(chemin), 'status')).strip() == 'connected':
            e = analyser_edid(lire(chemin, True))
            if e:
                ecrans.append(e)
    inv['monitors'] = ecrans
    if os.path.isdir('/sys/class/tpm/tpm0'):
        inv['tpm'] = {'present': True, 'version': '2.0' if lire('/sys/class/tpm/tpm0/tpm_version_major').strip() == '2' else '1.2'}
    else:
        inv['tpm'] = {'present': False}
    sb = glob.glob('/sys/firmware/efi/efivars/SecureBoot-*')
    if sb:
        o = lire(sb[0], True)
        inv['secure_boot'] = bool(o and o[-1] == 1)
    elif os.path.isdir('/sys/firmware/efi'):
        inv['secure_boot'] = None
    for bat in sorted(glob.glob('/sys/class/power_supply/BAT*')):
        f = lambda n: entier(lire(os.path.join(bat, n)))  # noqa: E731
        conception, plein = f('energy_full_design') or f('charge_full_design'), f('energy_full') or f('charge_full')
        inv['battery'] = {'cycles': f('cycle_count'), 'health_pct': min(100, round(plein * 100 / conception)) if conception and plein else None,
                          'model': lire(os.path.join(bat, 'model_name')).strip()}
        break
    routes = passerelle_linux(lire('/proc/net/route'))
    dns = analyser_resolv(lire('/etc/resolv.conf'))
    reseau = []
    for nom in sorted(os.listdir('/sys/class/net')) if os.path.isdir('/sys/class/net') else []:
        base = '/sys/class/net/' + nom
        if nom == 'lo' or not os.path.exists(base + '/device') or lire(base + '/operstate').strip() != 'up':
            continue
        sans_fil = os.path.isdir(base + '/wireless')
        n = {'name': nom, 'speed_mbps': entier(lire(base + '/speed')) if not sans_fil else None, 'gateway': routes.get(nom, ''), 'dns': dns, 'wireless': sans_fil}
        if sans_fil and shutil.which('iw'):
            rc, out = run(['iw', 'dev', nom, 'link'], 10, ENV_C)
            m1, m2 = re.search(r'SSID: (.+)', out), re.search(r'signal: (-?\d+)', out)
            if m1:
                n['ssid'] = m1.group(1).strip()
            if m2:
                n['signal_dbm'] = int(m2.group(1))
        reseau.append(n)
    inv['net'] = reseau
    install = lire('/var/log/installer/media-info') and os.path.getmtime('/var/log/installer')
    inv['system'] = {'install': time.strftime('%Y-%m-%d', time.gmtime(install)) if install else ''}
    return inv


def materiel_mac():
    rc, out = run(['system_profiler', '-json', 'SPHardwareDataType', 'SPMemoryDataType', 'SPNVMeDataType',
                   'SPSerialATADataType', 'SPDisplaysDataType', 'SPPowerDataType'], 90, ENV_C)
    try:
        inv = analyser_system_profiler(json.loads(out)) if rc == 0 else {}
    except ValueError:
        inv = {}
    rc, out = run(['networksetup', '-getairportnetwork', 'en0'], 10, ENV_C)
    m = re.search(r'Network: (.+)', out or '')
    inv['net'] = [{'name': 'en0', 'ssid': m.group(1).strip(), 'wireless': True}] if m else []
    return inv


def collect_materiel():
    try:
        if IS_WIN:
            rc, out = run(POWERSHELL + [MATERIEL_WINDOWS], 120)
            inv = analyser_materiel_windows(out) if rc == 0 else {}
            if not any(n.get('ssid') for n in inv.get('net', [])):
                rc, out = run(['netsh', 'wlan', 'show', 'interfaces'], 10)
                w = analyser_wifi_netsh(out) if rc == 0 else {}
                for n in inv.get('net', []):
                    if n.get('wireless') and w:
                        n.update(w)
        elif IS_MAC:
            inv = materiel_mac()
        else:
            inv = materiel_linux()
    except Exception as e:  # noqa: BLE001 — inventaire au mieux : le reste part quand même
        journal('[nexarc-agent] matériel :', e)
        inv = {}
    systeme = inv.setdefault('system', {})
    try:
        systeme['boot'] = int(psutil.boot_time())
        if not systeme.get('user'):
            u = psutil.users()
            systeme['user'] = u[0].name if u else ''
    except (OSError, AttributeError):
        pass
    return borne_materiel(inv)

def collect_software():
    apps = []
    try:
        if IS_WIN:
            import winreg
            racines = [(winreg.HKEY_LOCAL_MACHINE, r'SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall'),
                       (winreg.HKEY_LOCAL_MACHINE, r'SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall'),
                       (winreg.HKEY_CURRENT_USER, r'SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall')]
            vus = set()
            for hive, chemin in racines:
                try:
                    key = winreg.OpenKey(hive, chemin)
                except OSError:
                    continue
                for i in range(winreg.QueryInfoKey(key)[0]):
                    try:
                        sub = winreg.OpenKey(key, winreg.EnumKey(key, i))
                        nom = winreg.QueryValueEx(sub, 'DisplayName')[0]
                        if not nom or nom in vus:
                            continue
                        vus.add(nom)

                        def val(k):
                            try:
                                return str(winreg.QueryValueEx(sub, k)[0])
                            except OSError:
                                return ''
                        apps.append({'name': nom, 'version': val('DisplayVersion'), 'publisher': val('Publisher'), 'source': 'windows'})
                    except OSError:
                        continue
        elif IS_MAC:
            try:
                for nom in os.listdir('/Applications'):
                    if nom.endswith('.app'):
                        apps.append({'name': nom[:-4], 'version': '', 'publisher': '', 'source': 'app'})
            except OSError:
                pass  # /Applications illisible : la liste reste celle de Homebrew
            rc, out = run(['brew', 'list', '--versions'], 25)
            if rc == 0:
                for line in out.splitlines():
                    p = line.split()
                    if p:
                        apps.append({'name': p[0], 'version': p[1] if len(p) > 1 else '', 'publisher': '', 'source': 'brew'})
        else:
            rc, out = run(['dpkg-query', '-W', '-f=${Package}\t${Version}\t${Maintainer}\n'], 25)
            if rc == 0 and out.strip():
                for line in out.splitlines():
                    p = line.split('\t')
                    if p and p[0]:
                        apps.append({'name': p[0], 'version': p[1] if len(p) > 1 else '', 'publisher': (p[2] if len(p) > 2 else '')[:60], 'source': 'dpkg'})
            else:
                rc, out = run(['rpm', '-qa', '--qf', '%{NAME}\t%{VERSION}\n'], 25)
                if rc == 0:
                    for line in out.splitlines():
                        p = line.split('\t')
                        if p and p[0]:
                            apps.append({'name': p[0], 'version': p[1] if len(p) > 1 else '', 'publisher': '', 'source': 'rpm'})
    except Exception as e:  # noqa: BLE001 — un registre ou un gestionnaire en panne ne doit pas taire le reste
        journal('[nexarc-agent] inventaire logiciel partiel :', e)
    apps.sort(key=lambda a: a['name'].lower())
    return apps[:3000]


def collect_updates():
    ups = []
    try:
        if IS_WIN:
            try:
                rc, out = run([winget(), 'upgrade', '--include-unknown', '--accept-source-agreements'], 90)
            except Indisponible:
                rc, out = 1, ''
            if rc == 0:
                for line in out.splitlines():
                    parts = [c for c in line.split('  ') if c.strip()]
                    if len(parts) >= 4 and not line.lower().startswith(('name', '---')):
                        ups.append({'name': parts[0].strip(), 'id': parts[1].strip(), 'current': parts[2].strip(), 'available': parts[3].strip(), 'security': False, 'kind': 'Application'})
            ps = ('$s=New-Object -ComObject Microsoft.Update.Session;$r=$s.CreateUpdateSearcher().Search("IsInstalled=0");'
                  '$r.Updates | ForEach-Object { $_.Title + "|" + (($_.Categories | ForEach-Object {$_.Name}) -join ",") }')
            rc, out = run(['powershell', '-NoProfile', '-Command', ps], 120)
            if rc == 0:
                for line in out.splitlines():
                    if '|' in line:
                        titre, cats = line.split('|', 1)
                        ups.append({'name': titre.strip(), 'id': kb_de_titre(titre), 'current': '', 'available': '', 'security': 'security' in cats.lower(), 'kind': 'Système'})
        elif IS_MAC:
            rc, out = run(['softwareupdate', '-l'], 120)
            for line in out.splitlines():
                line = line.strip()
                if line.startswith('* Label:'):
                    ups.append({'name': line.split(':', 1)[1].strip(), 'current': '', 'available': '', 'security': True, 'kind': 'Système'})
        elif shutil.which('dnf'):
            rc, out = run(['dnf', '-q', 'check-update'], 120)
            if rc == 100:  # 100 : des mises à jour attendent
                for line in out.splitlines():
                    p = line.split()
                    if len(p) == 3 and '.' in p[0]:
                        ups.append({'name': p[0].rsplit('.', 1)[0], 'current': '', 'available': p[1], 'security': False, 'kind': 'Système'})
        elif shutil.which('apt-get'):
            run(['apt-get', 'update', '-qq'], 120, env=ENV_PAQUETS)
            rc, out = run(['apt-get', '-s', 'upgrade'], 60)
            if rc == 0:
                for line in out.splitlines():
                    if line.startswith('Inst '):
                        p = line.split()
                        nom = p[1] if len(p) > 1 else ''
                        secu = 'security' in line.lower()
                        ups.append({'name': nom, 'current': '', 'available': (p[2].strip('()') if len(p) > 2 else ''), 'security': secu, 'kind': 'Système'})
    except Exception as e:  # noqa: BLE001 — une source en panne ne doit pas taire les autres
        journal('[nexarc-agent] mises à jour partielles :', e)
    _MAJ_EN_ATTENTE[0] = len(ups)
    return ups[:600]


class Indisponible(Exception):
    """Le gestionnaire de paquets du poste est introuvable : la tâche échoue avec ce message."""


def winget():
    """winget est une application installée par utilisateur : le compte SYSTEM,
    sous lequel tourne l'agent, ne l'a pas dans son PATH. Son exécutable vit
    dans WindowsApps, un dossier par version : la plus récente."""
    trouve = shutil.which('winget')
    if trouve:
        return trouve
    racine = os.path.join(os.environ.get('ProgramFiles', r'C:\Program Files'), 'WindowsApps')
    candidats = glob.glob(os.path.join(racine, 'Microsoft.DesktopAppInstaller_*_x64__8wekyb3d8bbwe', 'winget.exe'))

    def version(chemin):
        m = re.search(r'DesktopAppInstaller_([0-9.]+)_', chemin)
        return tuple(int(x) for x in m.group(1).split('.')) if m else ()
    if not candidats:
        raise Indisponible('winget introuvable sur ce poste (App Installer absent).')
    return max(candidats, key=version)


def brew():
    """Homebrew refuse de tourner en root, et le PATH d'un LaunchDaemon ne
    l'inclut pas : son chemin complet, lancé au nom du propriétaire de son
    installation."""
    import pwd
    for chemin in (shutil.which('brew'), '/opt/homebrew/bin/brew', '/usr/local/bin/brew'):
        if chemin and os.path.exists(chemin):
            proprietaire = pwd.getpwuid(os.stat(chemin).st_uid).pw_name
            if os.geteuid() == 0 and proprietaire != 'root':
                return ['/usr/bin/sudo', '-u', proprietaire, '-H', '--', chemin]
            return [chemin]
    raise Indisponible('Homebrew introuvable sur ce Mac.')


# Linux : le premier gestionnaire présent ; les commandes sont non interactives.
GESTIONNAIRES = {
    'apt-get': {'install': ['apt-get', 'install', '-y', '-q'], 'uninstall': ['apt-get', 'remove', '-y', '-q'],
                'update': ['apt-get', 'install', '-y', '-q', '--only-upgrade'], 'tout': ['apt-get', 'upgrade', '-y', '-q'],
                'avant': ['apt-get', 'update', '-qq']},
    'dnf': {'install': ['dnf', 'install', '-y', '-q'], 'uninstall': ['dnf', 'remove', '-y', '-q'],
            'update': ['dnf', 'upgrade', '-y', '-q'], 'tout': ['dnf', 'upgrade', '-y', '-q']},
    'zypper': {'install': ['zypper', '--non-interactive', 'install'], 'uninstall': ['zypper', '--non-interactive', 'remove'],
               'update': ['zypper', '--non-interactive', 'update'], 'tout': ['zypper', '--non-interactive', 'update']},
    'pacman': {'install': ['pacman', '-S', '--noconfirm', '--needed'], 'uninstall': ['pacman', '-R', '--noconfirm'],
               'update': ['pacman', '-S', '--noconfirm'], 'tout': ['pacman', '-Syu', '--noconfirm']},
}
# apt sans question (fichiers de configuration, services à redémarrer).
ENV_PAQUETS = dict(os.environ, DEBIAN_FRONTEND='noninteractive', NEEDRESTART_MODE='a')


def gestionnaire_linux():
    for nom, cmds in GESTIONNAIRES.items():
        if shutil.which(nom):
            return cmds
    raise Indisponible('aucun gestionnaire de paquets reconnu (apt, dnf, zypper, pacman).')


def pkg_cmd(kind, paquet):
    """Commande gestionnaire de paquets — arguments en liste, paquet validé.
    None : nom de paquet refusé ; Indisponible : pas de gestionnaire."""
    if not PAQUET.match(paquet):
        return None
    if IS_WIN:
        if kind == 'install':
            return [winget(), 'install', '-e', '--id', paquet, '--silent', '--accept-source-agreements', '--accept-package-agreements']
        return [winget(), 'uninstall', '-e', '--id', paquet, '--silent', '--accept-source-agreements']
    if IS_MAC:
        return brew() + ['install' if kind == 'install' else 'uninstall', paquet]
    return gestionnaire_linux()[kind] + [paquet]


def maj_cmd(paquet):
    if paquet and not PAQUET.match(paquet):
        return None
    if IS_WIN:
        return [winget(), 'upgrade', '-e', '--id', paquet, '--silent', '--accept-source-agreements', '--accept-package-agreements'] if paquet \
            else [winget(), 'upgrade', '--all', '--silent', '--accept-source-agreements', '--accept-package-agreements']
    if IS_MAC:
        return brew() + ['upgrade', paquet] if paquet else ['softwareupdate', '-i', '-a']
    g = gestionnaire_linux()
    return g['update'] + [paquet] if paquet else g['tout']


def paquets(cmd, timeout):
    """Une commande de paquets : sous apt, les listes rafraîchies d'abord."""
    if IS_LINUX:
        avant = gestionnaire_linux().get('avant')
        if avant:
            run(avant, timeout, env=ENV_PAQUETS)
        return run(cmd, timeout, env=ENV_PAQUETS)
    return run(cmd, timeout)


def shell_fixe(commande):
    """Commande libre : un shell FIXE avec la commande en unique argument (jamais
    shell=True, jamais de chaîne construite). Réservée côté serveur au rôle admin
    sous renfort."""
    return ['cmd.exe', '/c', commande] if IS_WIN else ['/bin/sh', '-c', commande]


def run_job(job, timeout, ctx=None):
    """ctx : ce que certaines tâches demandent de l'agent en marche (session
    vers la console, écran, canal) ; absent, elles répondent qu'il manque."""
    kind, payload = job.get('kind'), (job.get('payload') or '')
    if kind not in KINDS:
        return 1, 'type de tâche inconnu : %s' % kind
    if kind == 'inventory':
        return 0, 'inventaire régénéré'
    if kind == 'wol':
        return wol_send(payload)
    if kind in ('eteindre', 'redemarrer'):
        plus_tard(5, cmd_alimentation(kind))
        return 0, ('arrêt' if kind == 'eteindre' else 'redémarrage') + ' dans 5 secondes'
    if kind == 'reveil-prep':
        return preparer_reveil()
    if kind == 'preparer-ecran':
        if not ctx or not ctx.get('ecran'):
            return 1, 'écran indisponible pour cet agent'
        rc, out = ctx['ecran'].preparer()
        if ctx.get('canal'):
            ctx['canal'].bonjour_si_change()
        return rc, out
    if kind == 'agent-maj':
        if not ctx:
            return 1, 'mise à jour impossible hors du service'
        return mettre_a_jour(ctx['sess'], ctx['base'], ctx['headers'], payload.strip())
    try:
        if kind == 'update':
            cmd = maj_cmd(payload.strip())
            return (1, 'nom de paquet refusé') if cmd is None else paquets(cmd, timeout)
        if kind in ('install', 'uninstall'):
            cmd = pkg_cmd(kind, payload.strip())
            return (1, 'nom de paquet refusé') if cmd is None else paquets(cmd, timeout)
    except Indisponible as e:
        return 1, str(e)
    if kind == 'cmd':
        return run(shell_fixe(payload), timeout)
    if kind == 'correctifs':
        return correctifs(payload, timeout)
    if kind == 'script':
        return executer_script(payload)
    if kind == 'gestion':
        return gestion(payload, ctx)
    return 1, 'type de tâche inconnu'

# ---------------------------------------------------------------------------
# Correctifs : ce que la politique a approuvé, installé avec les outils du
# poste. Chaque nom est revalidé ici (jamais une option, jamais du shell).
# ---------------------------------------------------------------------------
ELEMENT = re.compile(r'^[A-Za-z0-9][A-Za-z0-9 ._+:@()/,-]{0,150}$')
KB = re.compile(r'^KB\d{5,8}$')
PS_WU = ('$kb = $env:NEXARC_KB -split ","; $s = New-Object -ComObject Microsoft.Update.Session;'
         '$r = $s.CreateUpdateSearcher().Search("IsInstalled=0"); $c = New-Object -ComObject Microsoft.Update.UpdateColl;'
         'foreach ($u in $r.Updates) { foreach ($k in $u.KBArticleIDs) { if ($kb -contains ("KB" + $k)) { $u.AcceptEula(); [void]$c.Add($u) } } };'
         'if ($c.Count -eq 0) { "Aucune des mises à jour demandées n est encore attendue."; exit 0 };'
         '$d = $s.CreateUpdateDownloader(); $d.Updates = $c; [void]$d.Download();'
         '$i = $s.CreateUpdateInstaller(); $i.Updates = $c; $res = $i.Install();'
         'for ($n = 0; $n -lt $c.Count; $n++) { $c.Item($n).Title + " : " + $res.GetUpdateResult($n).ResultCode };'
         'if ($res.RebootRequired) { "NEXARC_REDEMARRAGE" }; if ($res.ResultCode -ne 2) { exit 1 }')


def kb_de_titre(titre):
    m = re.search(r'\b(KB\d{5,8})\b', titre or '')
    return m.group(1) if m else ''


def charge_json(payload):
    try:
        p = json.loads(payload or '')
    except ValueError:
        return None
    return p if isinstance(p, dict) else None


def commandes_correctifs(systeme, apps):
    """Les commandes à lancer, en listes ; (None, raison) si un nom est refusé."""
    if not all(isinstance(x, str) and ELEMENT.match(x) for x in systeme + apps):
        return None, 'nom de mise à jour refusé'
    cmds = []
    if IS_WIN:
        if systeme:
            if not all(KB.match(x) for x in systeme):
                return None, 'mise à jour Windows sans numéro KB'
            cmds.append(('wu', POWERSHELL + [PS_WU], {'NEXARC_KB': ','.join(systeme)}))
        for a in apps:
            cmds.append(('app', [winget(), 'upgrade', '-e', '--id', a, '--silent', '--accept-source-agreements', '--accept-package-agreements'], None))
    elif IS_MAC:
        for x in systeme:
            cmds.append(('sys', ['softwareupdate', '-i', x], None))
        for a in apps:
            cmds.append(('app', brew() + ['upgrade', a], None))
    else:
        tous = [x for x in systeme + apps if PAQUET.match(x)]
        if len(tous) != len(systeme + apps):
            return None, 'nom de paquet refusé'
        if tous:
            cmds.append(('paquets', gestionnaire_linux()['update'] + tous, None))
    return cmds, ''


def redemarrage_requis(sortie):
    if 'NEXARC_REDEMARRAGE' in sortie:
        return True
    if IS_LINUX:
        return os.path.exists('/var/run/reboot-required')
    return IS_MAC and 'restart' in sortie.lower()


def correctifs(payload, timeout):
    p = charge_json(payload)
    if p is None:
        return 1, 'charge de correctifs illisible'
    systeme, apps = p.get('systeme') or [], p.get('apps') or []
    if not isinstance(systeme, list) or not isinstance(apps, list) or len(systeme) + len(apps) > 120:
        return 1, 'charge de correctifs illisible'
    try:
        cmds, raison = commandes_correctifs(systeme, apps)
    except Indisponible as e:
        return 1, str(e)
    if cmds is None:
        return 1, raison
    rc_final, sorties = 0, []
    delai = max(timeout, 1800)
    for _, cmd, env in cmds:
        if IS_LINUX:
            rc, out = paquets(cmd, delai)
        else:
            rc, out = run(cmd, delai, env=dict(os.environ, **env) if env else None)
        sorties.append(out.strip())
        rc_final = rc_final or rc
    sortie = '\n'.join(sorties)
    if p.get('redemarrage') == 'si-requis' and rc_final == 0 and redemarrage_requis(sortie):
        plus_tard(60, cmd_alimentation('redemarrer'))
        sortie += '\nRedémarrage dans une minute (requis par les mises à jour).'
    return rc_final, sortie[-SORTIE_MAX:]


# ---------------------------------------------------------------------------
# Scripts de la bibliothèque : le texte dans un fichier privé, l'interpréteur
# fixe de son langage, les paramètres en variables NEXARC_<NOM>.
# ---------------------------------------------------------------------------
NOM_PARAM = re.compile(r'^[A-Z][A-Z0-9_]{0,30}$')
EXTENSIONS = {'powershell': '.ps1', 'cmd': '.cmd', 'bash': '.sh', 'sh': '.sh', 'python': '.py'}


def interpreteur(langage, fichier):
    if langage == 'powershell':
        ps = 'powershell' if IS_WIN else shutil.which('pwsh')
        return [ps, '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', fichier] if ps else None
    if langage == 'cmd':
        return ['cmd.exe', '/c', fichier] if IS_WIN else None
    if langage == 'bash':
        b = shutil.which('bash')
        return [b, fichier] if b else None
    if langage == 'sh':
        return None if IS_WIN else ['/bin/sh', fichier]
    if langage == 'python':
        return [sys.executable, '-I', fichier]
    return None


def executer_script(payload):
    p = charge_json(payload)
    if p is None or p.get('langage') not in EXTENSIONS or not isinstance(p.get('contenu'), str):
        return 1, 'charge de script illisible'
    params = p.get('params') or {}
    if not isinstance(params, dict) or not all(NOM_PARAM.match(k) and isinstance(v, str) and '\0' not in v for k, v in params.items()):
        return 1, 'paramètres refusés'
    delai = borne(p.get('delai'), 10, 3600, 300)
    dossier = tempfile.mkdtemp(prefix='nexarc-')
    try:
        os.chmod(dossier, 0o700)
        fichier = os.path.join(dossier, 'script' + EXTENSIONS[p['langage']])
        contenu = p['contenu'].replace('\r\n', '\n')
        if p['langage'] in ('cmd', 'powershell') and IS_WIN:
            contenu = contenu.replace('\n', '\r\n')
        with open(fichier, 'w', encoding='utf-8-sig' if p['langage'] == 'powershell' else 'utf-8') as f:
            f.write(contenu)
        cmd = interpreteur(p['langage'], fichier)
        if not cmd:
            return 1, 'langage %s indisponible sur ce poste' % p['langage']
        env = dict(os.environ)
        env.update({'NEXARC_' + k: v for k, v in params.items()})
        return run(cmd, delai, env=env)
    finally:
        shutil.rmtree(dossier, ignore_errors=True)


# ---------------------------------------------------------------------------
# Gestionnaires à distance : fichiers, processus, services. Une liste fermée
# d'opérations ; la réponse est du JSON lu par la console.
# ---------------------------------------------------------------------------
NOM_SERVICE = re.compile(r'^[A-Za-z0-9][A-Za-z0-9 ._@:-]{0,120}$')
TRANSFERT = re.compile(r'^[A-Za-z0-9_-]{16}$')
TRANSFERT_MAX = 25 * 1024 * 1024
ENTREES_MAX = 2000


class Refus(Exception):
    pass


def chemin_absolu(c):
    if not isinstance(c, str) or not c or '\0' in c or len(c) > 1024:
        raise Refus('chemin invalide')
    c = os.path.normpath(c)
    if not os.path.isabs(c):
        raise Refus('chemin absolu attendu')
    return c


def lister_dossier(chemin):
    if not chemin:
        if IS_WIN:
            return {'chemin': '', 'parent': None, 'entrees': [{'nom': d.mountpoint, 'dossier': True, 'taille': None, 'modif': None}
                                                               for d in psutil.disk_partitions(all=False)]}
        chemin = '/'
    chemin = chemin_absolu(chemin)
    entrees = []
    with os.scandir(chemin) as it:
        for e in it:
            if len(entrees) >= ENTREES_MAX:
                break
            try:
                st = e.stat(follow_symlinks=False)
                dossier = e.is_dir(follow_symlinks=False)
                entrees.append({'nom': e.name, 'dossier': dossier, 'lien': e.is_symlink(), 'taille': None if dossier else st.st_size, 'modif': int(st.st_mtime)})
            except OSError:
                entrees.append({'nom': e.name, 'dossier': False, 'taille': None, 'modif': None})
    entrees.sort(key=lambda x: (not x['dossier'], x['nom'].lower()))
    parent = os.path.dirname(chemin)
    return {'chemin': chemin, 'parent': (parent if parent != chemin else ('' if IS_WIN else None)), 'entrees': entrees}


def lister_processus():
    procs = list(psutil.process_iter(['pid', 'name', 'username', 'memory_info']))
    for pr in procs:
        try:
            pr.cpu_percent(None)
        except (psutil.Error, OSError):
            pass
    time.sleep(0.5)
    l = []
    for pr in procs:
        try:
            i = pr.info
            l.append({'pid': i['pid'], 'nom': i['name'] or '', 'utilisateur': i.get('username') or '',
                      'cpu': round(pr.cpu_percent(None), 1), 'mem_mo': round((i['memory_info'].rss if i.get('memory_info') else 0) / 1048576, 1)})
        except (psutil.Error, OSError):
            continue
    l.sort(key=lambda x: (-x['cpu'], -x['mem_mo']))
    return {'processus': l[:400], 'total': len(l)}


def tuer(pid):
    if not isinstance(pid, int) or pid <= 1 or pid == os.getpid():
        raise Refus('processus refusé')
    pr = psutil.Process(pid)
    nom = pr.name()
    pr.terminate()
    try:
        pr.wait(5)
    except psutil.TimeoutExpired:
        pr.kill()
    return {'ok': True, 'message': 'processus %s (%d) arrêté' % (nom, pid)}


def analyser_systemctl(sortie):
    l = []
    for ligne in sortie.splitlines():
        p = ligne.split(None, 4)
        if len(p) >= 4 and p[0].endswith('.service'):
            l.append({'nom': p[0][:-8], 'affichage': p[4] if len(p) > 4 else '', 'etat': 'running' if p[3] == 'running' else p[3], 'demarrage': p[2]})
    return l


def analyser_launchctl(sortie):
    l = []
    for ligne in sortie.splitlines()[1:]:
        p = ligne.split('\t')
        if len(p) == 3:
            l.append({'nom': p[2], 'affichage': '', 'etat': 'running' if p[0] != '-' else 'stopped', 'demarrage': ''})
    return l


def lister_services():
    if IS_WIN:
        l = []
        for sv in psutil.win_service_iter():
            try:
                d = sv.as_dict()
                l.append({'nom': d['name'], 'affichage': d.get('display_name') or '', 'etat': d.get('status') or '', 'demarrage': d.get('start_type') or ''})
            except (psutil.Error, OSError):
                continue
    elif IS_MAC:
        l = analyser_launchctl(run(['launchctl', 'list'], 20)[1])
    else:
        l = analyser_systemctl(run(['systemctl', 'list-units', '--type=service', '--all', '--no-legend', '--plain', '--no-pager'], 20, env=ENV_C)[1])
    l.sort(key=lambda x: (x['etat'] != 'running', x['nom'].lower()))
    return {'services': l[:1000], 'total': len(l)}


def cmd_service(op, nom):
    if not isinstance(nom, str) or not NOM_SERVICE.match(nom):
        raise Refus('nom de service refusé')
    if IS_WIN:
        verbe = {'demarrer': 'Start-Service', 'arreter': 'Stop-Service -Force', 'redemarrer': 'Restart-Service -Force'}[op]
        script = '%s -Name $env:NEXARC_SERVICE -ErrorAction Stop; (Get-Service -Name $env:NEXARC_SERVICE).Status' % verbe
        return POWERSHELL + [script], dict(os.environ, NEXARC_SERVICE=nom)
    if IS_MAC:
        if op == 'redemarrer':
            return ['launchctl', 'kickstart', '-k', 'system/' + nom], None
        return ['launchctl', 'start' if op == 'demarrer' else 'stop', nom], None
    return ['systemctl', {'demarrer': 'start', 'arreter': 'stop', 'redemarrer': 'restart'}[op], '--', nom], None


def envoyer_fichier(ctx, chemin, transfert):
    chemin = chemin_absolu(chemin)
    if not os.path.isfile(chemin):
        raise Refus('pas un fichier')
    if os.path.getsize(chemin) > TRANSFERT_MAX:
        raise Refus('fichier de plus de 25 Mo')
    with open(chemin, 'rb') as f:
        donnees = f.read(TRANSFERT_MAX + 1)
    h = dict(ctx['headers'], **{'Content-Type': 'application/octet-stream'})
    r = ctx['sess'].post('%s/api/agent/transferts/%s' % (ctx['base'], transfert), data=donnees, headers=h, timeout=120)
    if r.status_code != 200:
        raise Refus('la console a refusé le fichier (%s)' % r.status_code)
    return {'ok': True, 'message': '%s envoyé (%d octets)' % (os.path.basename(chemin), len(donnees))}


def recevoir_fichier(ctx, chemin, transfert):
    chemin = chemin_absolu(chemin)
    if os.path.isdir(chemin):
        raise Refus('un dossier porte ce nom')
    r = ctx['sess'].get('%s/api/agent/transferts/%s' % (ctx['base'], transfert), headers=ctx['headers'], timeout=120, stream=True)
    if r.status_code != 200:
        raise Refus('fichier introuvable à la console (%s)' % r.status_code)
    tmp = chemin + '.nexarc-part'
    n = 0
    with open(tmp, 'wb') as f:
        for morceau in r.iter_content(65536):
            n += len(morceau)
            if n > TRANSFERT_MAX:
                f.close()
                os.remove(tmp)
                raise Refus('fichier trop gros')
            f.write(morceau)
    os.replace(tmp, chemin)
    return {'ok': True, 'message': '%s déposé (%d octets)' % (chemin, n)}


def gestion(payload, ctx=None):
    p = charge_json(payload)
    if p is None:
        return 1, 'charge illisible'
    objet, op = p.get('objet'), p.get('op')
    try:
        if objet == 'fichiers':
            if op == 'lister':
                r = lister_dossier(p.get('chemin') or '')
            elif op == 'dossier':
                os.makedirs(chemin_absolu(p.get('chemin')))
                r = {'ok': True, 'message': 'dossier créé'}
            elif op == 'supprimer':
                c = chemin_absolu(p.get('chemin'))
                if os.path.isdir(c) and not os.path.islink(c):
                    os.rmdir(c)   # un dossier vide seulement : jamais d'effacement récursif à distance
                else:
                    os.remove(c)
                r = {'ok': True, 'message': '%s supprimé' % c}
            elif op in ('telecharger', 'deposer'):
                if not ctx or 'sess' not in ctx:
                    return 1, 'transfert impossible hors du service'
                t = p.get('transfert')
                if not isinstance(t, str) or not TRANSFERT.match(t):
                    raise Refus('transfert invalide')
                r = envoyer_fichier(ctx, p.get('chemin'), t) if op == 'telecharger' else recevoir_fichier(ctx, p.get('chemin'), t)
            else:
                raise Refus('opération inconnue')
        elif objet == 'processus':
            if op == 'lister':
                r = lister_processus()
            elif op == 'tuer':
                r = tuer(p.get('pid'))
            else:
                raise Refus('opération inconnue')
        elif objet == 'services':
            if op == 'lister':
                r = lister_services()
            elif op in ('demarrer', 'arreter', 'redemarrer'):
                cmd, env = cmd_service(op, p.get('nom'))
                rc, out = run(cmd, 60, env=env)
                if rc != 0:
                    return rc, out
                r = {'ok': True, 'message': out.strip()[-500:] or 'fait'}
            else:
                raise Refus('opération inconnue')
        else:
            raise Refus('objet inconnu')
    except Refus as e:
        return 1, str(e)
    except psutil.NoSuchProcess:
        return 1, 'processus introuvable'
    except (psutil.Error, OSError) as e:
        return 1, str(e)
    except requests.RequestException as e:
        return 1, 'console injoignable : %s' % e
    sortie = json.dumps(r, ensure_ascii=False)
    while len(sortie) > SORTIE_MAX and isinstance(r, dict):
        cle = next((k for k in ('entrees', 'processus', 'services') if k in r and r[k]), None)
        if not cle:
            break
        r[cle] = r[cle][:len(r[cle]) * 2 // 3]
        r['tronque'] = True
        sortie = json.dumps(r, ensure_ascii=False)
    return 0, sortie


# ---------------------------------------------------------------------------
# Moniteurs : envoyés par la console avec la relève, évalués à chaque remontée.
# Le journal d'événements est lu au plus toutes les cinq minutes.
# ---------------------------------------------------------------------------
_JOURNAL_CACHE = {}
NIVEAUX_WIN = {'critique': '1', 'erreur': '1,2', 'avertissement': '1,2,3'}
NIVEAUX_LIN = {'critique': 'crit', 'erreur': 'err', 'avertissement': 'warning'}
PS_JOURNAL = ('$f = @{ LogName = $env:NX_LOG; Level = [int[]]($env:NX_LEVEL -split ","); StartTime = (Get-Date).AddMinutes(-[int]$env:NX_MIN) };'
              'if ($env:NX_IDS) { $f.Id = [int[]]($env:NX_IDS -split ",") }; if ($env:NX_SRC) { $f.ProviderName = $env:NX_SRC };'
              '@(Get-WinEvent -FilterHashtable $f -ErrorAction SilentlyContinue).Count')


def etat_service(nom):
    if IS_WIN:
        try:
            st = psutil.win_service_get(nom).status()
        except (psutil.Error, OSError):
            return False, 'introuvable'
        return st == 'running', st
    if IS_MAC:
        for sv in analyser_launchctl(run(['launchctl', 'list'], 20)[1]):
            if sv['nom'] == nom:
                return sv['etat'] == 'running', sv['etat']
        return False, 'introuvable'
    rc, out = run(['systemctl', 'is-active', '--', nom], 10, env=ENV_C)
    st = out.strip() or 'inconnu'
    return st == 'active', st


def processus_present(nom):
    cible = nom.lower()
    for pr in psutil.process_iter(['name']):
        n = (pr.info.get('name') or '').lower()
        if n == cible or (n.endswith('.exe') and n[:-4] == cible):
            return True
    return False


def compter_journal(prm):
    minutes = borne(prm.get('minutes'), 5, 1440, 60)
    if IS_WIN:
        if prm.get('journal') == 'syslog':
            return None
        env = dict(os.environ, NX_LOG=prm['journal'], NX_LEVEL=NIVEAUX_WIN.get(prm.get('niveau'), '1,2'), NX_MIN=str(minutes),
                   NX_IDS=prm.get('ids') or '', NX_SRC=prm.get('source') or '')
        rc, out = run(POWERSHELL + [PS_JOURNAL], 60, env=env)
        return int(out.strip()) if rc == 0 and out.strip().isdigit() else None
    if IS_LINUX and shutil.which('journalctl'):
        cmd = ['journalctl', '-q', '--no-pager', '-o', 'cat', '--since', '-%dmin' % minutes, '-p', NIVEAUX_LIN.get(prm.get('niveau'), 'err')]
        if prm.get('source') and NOM_SERVICE.match(prm['source']):
            cmd += ['-t', prm['source']]
        rc, out = run(cmd, 60, env=ENV_C)
        return len([x for x in out.splitlines() if x.strip()]) if rc == 0 else None
    return None


def evaluer_moniteur(m, maintenant=None):
    prm = m.get('params') or {}
    t = m.get('type')
    if t == 'service' and NOM_SERVICE.match(prm.get('nom') or ''):
        ok, v = etat_service(prm['nom'])
        return ok, v
    if t == 'processus' and NOM_SERVICE.match(prm.get('nom') or ''):
        present = processus_present(prm['nom'])
        return present != bool(prm.get('absent')), 'présent' if present else 'absent'
    if t == 'volume':
        try:
            pct = int(psutil.disk_usage(prm.get('chemin') or '/').percent)
        except (OSError, TypeError, ValueError):
            return None
        return pct < borne(prm.get('max'), 1, 100, 90), '%d %%' % pct
    if t == 'journal':
        maintenant = maintenant or time.time()
        cle = json.dumps(prm, sort_keys=True)
        vu = _JOURNAL_CACHE.get(cle)
        if not vu or maintenant - vu[0] > 300:
            vu = (maintenant, compter_journal(prm))
            _JOURNAL_CACHE[cle] = vu
        if vu[1] is None:
            return None
        return vu[1] < borne(prm.get('seuil'), 1, 10000, 1), str(vu[1])
    return None


def evaluer_moniteurs(liste):
    resultats = []
    for m in liste[:100]:
        try:
            r = evaluer_moniteur(m)
        except Exception as e:  # noqa: BLE001 — un moniteur en panne ne tait pas les autres
            journal('[nexarc-agent] moniteur %s : %s' % (m.get('id'), e))
            r = None
        if r is not None and isinstance(m.get('id'), str):
            resultats.append({'id': m['id'], 'ok': bool(r[0]), 'valeur': str(r[1])[:200]})
    return resultats


def wol_send(payload):
    mac = payload.split('|', 1)[0]
    bcast = payload.split('|', 1)[1] if '|' in payload else ''
    clean = mac.replace(':', '').replace('-', '').strip()
    if len(clean) != 12 or not re.match(r'^[0-9a-fA-F]{12}$', clean):
        return 1, 'adresse MAC invalide'
    if bcast and not re.match(r'^\d{1,3}(\.\d{1,3}){3}$', bcast):
        bcast = ''
    cibles = ['255.255.255.255'] + ([bcast] if bcast else [])
    try:
        pkt = b'\xff' * 6 + bytes.fromhex(clean) * 16
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
            for dst in cibles:
                for port in (9, 7):
                    try:
                        s.sendto(pkt, (dst, port))
                    except OSError:
                        continue
        return 0, 'paquet magique émis vers %s (%s)' % (mac, ', '.join(cibles))
    except OSError as e:
        return 1, 'échec WoL : %s' % e


# ---------------------------------------------------------------------------
# Gestes sur le système : arrêter, redémarrer, préparer le réveil par le
# réseau. Le résultat part d'abord : l'arrêt suit, quelques secondes après.
# ---------------------------------------------------------------------------

def plus_tard(delai, cmd):
    t = threading.Timer(delai, lambda: run(cmd, 60))
    t.daemon = False
    t.start()


def cmd_alimentation(kind):
    if IS_WIN:
        return ['shutdown', '/s' if kind == 'eteindre' else '/r', '/f', '/t', '0']
    if IS_MAC:
        return ['shutdown', '-h' if kind == 'eteindre' else '-r', 'now']
    if shutil.which('systemctl'):
        return ['systemctl', 'poweroff' if kind == 'eteindre' else 'reboot']
    return ['shutdown', '-h' if kind == 'eteindre' else '-r', 'now']


def interfaces_filaires():
    """Les cartes Ethernet physiques (ni Wi-Fi, ni pont, ni interface virtuelle)."""
    noms = []
    for chemin in sorted(glob.glob('/sys/class/net/*')):
        nom = os.path.basename(chemin)
        if nom == 'lo' or not os.path.exists(os.path.join(chemin, 'device')) or os.path.exists(os.path.join(chemin, 'wireless')):
            continue
        noms.append(nom)
    return noms


def preparer_reveil():
    """Le réveil par le réseau (paquet magique) activé sur ce que le système
    règle ; le BIOS/UEFI, lui, reste à vérifier à la main."""
    lignes = []
    if IS_MAC:
        rc, out = run(['pmset', '-a', 'womp', '1'], 30)
        lignes.append('réveil par le réseau (womp) activé' if rc == 0 else 'pmset : %s' % out.strip()[:200])
        return rc, '\n'.join(lignes)
    if IS_WIN:
        ps = ("$r=@(); Get-NetAdapter -Physical | Where-Object { $_.MediaType -eq '802.3' } | ForEach-Object { "
              "try { Set-NetAdapterPowerManagement -Name $_.Name -WakeOnMagicPacket Enabled -ErrorAction Stop; $r+=($_.Name+' : paquet magique active') } "
              "catch { $r+=($_.Name+' : '+$_.Exception.Message) }; "
              "Set-NetAdapterAdvancedProperty -Name $_.Name -RegistryKeyword '*WakeOnMagicPacket' -RegistryValue 1 -ErrorAction SilentlyContinue }; "
              "Set-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power' -Name HiberbootEnabled -Value 0 -Type DWord; "
              "$r+='demarrage rapide desactive (une machine eteinte reste joignable)'; $r -join [Environment]::NewLine")
        rc, out = run(POWERSHELL + [ps], 90)
        return rc, out.strip() + '\nVérifie aussi le BIOS/UEFI : « Wake on LAN » doit y être activé.'
    if not shutil.which('ethtool'):
        try:
            cmd = pkg_cmd('install', 'ethtool')
            if cmd:
                paquets(cmd, 300)
        except Indisponible:
            pass
    ethtool = shutil.which('ethtool')
    if not ethtool:
        return 1, 'ethtool introuvable et non installable : réveil par le réseau non réglé.'
    reglees = []
    for nom in interfaces_filaires():
        rc, out = run([ethtool, nom], 15)
        m = re.search(r'Supports Wake-on:\s*(\S+)', out)
        if not m or 'g' not in m.group(1):
            lignes.append('%s : la carte ne sait pas se réveiller par paquet magique' % nom)
            continue
        rc, out = run([ethtool, '-s', nom, 'wol', 'g'], 15)
        if rc != 0:
            lignes.append('%s : %s' % (nom, out.strip()[:200]))
            continue
        reglees.append(nom)
        lignes.append('%s : paquet magique activé' % nom)
        if shutil.which('nmcli'):
            rc, con = run(['nmcli', '-g', 'GENERAL.CONNECTION', 'device', 'show', nom], 15)
            con = con.strip()
            if rc == 0 and con:
                run(['nmcli', 'connection', 'modify', con, '802-3-ethernet.wake-on-lan', 'magic'], 15)
    if reglees and shutil.which('systemctl'):
        # Gardé au démarrage, que le réseau soit géré par NetworkManager ou non.
        unite = '/etc/systemd/system/nexarc-wol.service'
        with open(unite, 'w') as f:
            f.write('[Unit]\nDescription=NEXARC : réveil par le réseau\nAfter=network.target\n\n[Service]\nType=oneshot\n'
                    + ''.join('ExecStart=%s -s %s wol g\n' % (ethtool, n) for n in reglees)
                    + '\n[Install]\nWantedBy=multi-user.target\n')
        run(['systemctl', 'daemon-reload'], 30)
        run(['systemctl', 'enable', 'nexarc-wol.service'], 30)
        lignes.append('réglage gardé au démarrage (nexarc-wol.service)')
    if not lignes:
        return 1, 'aucune carte Ethernet filaire trouvée'
    lignes.append('Vérifie aussi le BIOS/UEFI : « Wake on LAN » doit y être activé.')
    return (0 if reglees else 1), '\n'.join(lignes)


# ---------------------------------------------------------------------------
# Mise à jour de l'agent : le code distribué par la console, vérifié sur son
# empreinte avant de remplacer quoi que ce soit, puis le service relancé.
# ---------------------------------------------------------------------------

def code_actuel():
    with open(os.path.abspath(__file__), 'rb') as f:
        return f.read()


def empreinte_code():
    return hashlib.sha256(code_actuel()).hexdigest()


def redemarrer_plus_tard(delai=5):
    """Relance le service de l'agent depuis un processus détaché du sien : la
    relance survit à l'arrêt de l'agent qui la demande."""
    if IS_WIN:
        relance = ('powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep %d; '
                   'Stop-ScheduledTask -TaskName NexarcAgent; Start-ScheduledTask -TaskName NexarcAgent"' % delai)
        return run(POWERSHELL + ["Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine='%s'} | Out-Null" % relance.replace("'", "''")], 60)
    if IS_MAC:
        subprocess.Popen(['/bin/sh', '-c', 'sleep %d; launchctl kickstart -k system/fr.nexarc.agent' % delai],
                         start_new_session=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return 0, ''
    if shutil.which('systemd-run'):
        return run(['systemd-run', '--on-active=%d' % delai, '--unit=nexarc-agent-relance-%d' % int(time.time()),
                    'systemctl', 'restart', 'nexarc-agent'], 30)
    subprocess.Popen(['/bin/sh', '-c', 'sleep %d; systemctl restart nexarc-agent' % delai],
                     start_new_session=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return 0, ''


def mettre_a_jour(sess, base, headers, attendu):
    if not FP_SHA256.match(attendu or ''):
        return 1, 'empreinte attendue invalide'
    if attendu == empreinte_code():
        return 0, 'agent déjà à jour'
    try:
        r = sess.get(base + '/api/agent/code', headers=headers, timeout=60)
    except requests.RequestException as e:
        return 1, 'code non téléchargé : %s' % e
    if r.status_code != 200:
        return 1, 'la console a répondu %s' % r.status_code
    if hashlib.sha256(r.content).hexdigest() != attendu:
        return 1, 'empreinte du code reçu différente de celle annoncée : rien n\'est remplacé'
    try:
        compile(r.content, 'nexarc-agent.py', 'exec')
    except SyntaxError as e:
        return 1, 'code reçu illisible : %s' % e
    chemin = os.path.abspath(__file__)
    provisoire = chemin + '.nouveau'
    with open(provisoire, 'wb') as f:
        f.write(r.content)
    os.replace(provisoire, chemin)
    rc, out = redemarrer_plus_tard()
    if rc != 0:
        return 1, 'agent remplacé, relance du service refusée : %s' % out.strip()[:200]
    nouvelle = re.search(rb"^VERSION = '([0-9.]+)'$", r.content, re.M)
    return 0, 'agent remplacé (%s) ; le service redémarre dans quelques secondes' % (nouvelle.group(1).decode() if nouvelle else '?')


# ---------------------------------------------------------------------------
# L'écran : le serveur VNC local, réglé par l'agent et joint par lui seul
# (boucle locale). Le pont de la console s'authentifie avec le mot de passe
# que l'agent a choisi ; il ne quitte jamais le canal chiffré.
# ---------------------------------------------------------------------------

KICKSTART = '/System/Library/CoreServices/RemoteManagement/ARDAgent.app/Contents/Resources/kickstart'
ALPHANUM = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'


def port_libre():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(('127.0.0.1', 0))
        return s.getsockname()[1]


def joignable(port, delai=1.0):
    try:
        with socket.create_connection(('127.0.0.1', port), timeout=delai):
            return True
    except OSError:
        return False


def types_securite(port):
    """Les types de sécurité qu'offre le serveur VNC local (RFB 3.8)."""
    with socket.create_connection(('127.0.0.1', port), timeout=4) as s:
        f = s.makefile('rb')
        if not f.read(12).startswith(b'RFB '):
            return []
        s.sendall(b'RFB 003.008\n')
        n = f.read(1)
        return list(f.read(n[0])) if n else []


def session_graphique_linux():
    """(type, affichage) de la session active du poste : x11, wayland, tty ou ''."""
    typ, aff = '', ''
    if shutil.which('loginctl'):
        rc, out = run(['loginctl', 'show-seat', 'seat0', '-p', 'ActiveSession'], 5)
        sid = out.strip().partition('=')[2] if rc == 0 else ''
        if sid:
            rc, out = run(['loginctl', 'show-session', sid, '-p', 'Type', '-p', 'Display'], 5)
            for ligne in out.splitlines():
                cle, _, val = ligne.partition('=')
                if cle == 'Type':
                    typ = val.strip()
                elif cle == 'Display':
                    aff = val.strip()
    if not aff:
        nums = sorted(int(m.group(1)) for m in (re.match(r'X(\d+)$', os.path.basename(p)) for p in glob.glob('/tmp/.X11-unix/X*')) if m)
        if nums:
            aff = ':%d' % nums[0]
    return typ, aff


def auth_x(aff):
    """Le fichier d'autorisation que le serveur X de cet affichage a reçu
    (« -auth » de sa ligne de commande : GDM, LightDM, startx), ou None."""
    for p in psutil.process_iter(['name', 'cmdline']):
        try:
            nom, args = p.info['name'] or '', p.info['cmdline'] or []
        except (psutil.Error, KeyError):
            continue
        if not re.match(r'^(Xorg|X|Xvfb|Xwayland|Xvnc|Xtigervnc)$', os.path.basename(nom)):
            continue
        sien = aff in args or (aff == ':0' and not any(re.match(r'^:\d+$', a) for a in args))
        if sien and '-auth' in args and args.index('-auth') + 1 < len(args):
            return args[args.index('-auth') + 1]
    return None


def conf_gdm():
    for p in ('/etc/gdm3/custom.conf', '/etc/gdm/custom.conf', '/etc/gdm3/daemon.conf'):
        if os.path.exists(p):
            return p
    return None


def gdm_en_x11(chemin):
    """WaylandEnable=false dans [daemon] : l'écran de connexion et les sessions
    passent en X11, que x11vnc sait montrer. Pris en compte au prochain démarrage."""
    with open(chemin, encoding='utf-8', errors='replace') as f:
        texte = f.read()
    if re.search(r'^\s*WaylandEnable\s*=\s*false', texte, re.M):
        return False
    if re.search(r'^\s*#?\s*WaylandEnable\s*=.*$', texte, re.M):
        texte = re.sub(r'^\s*#?\s*WaylandEnable\s*=.*$', 'WaylandEnable=false', texte, count=1, flags=re.M)
    elif re.search(r'^\[daemon\]\s*$', texte, re.M):
        texte = re.sub(r'^\[daemon\]\s*$', '[daemon]\nWaylandEnable=false', texte, count=1, flags=re.M)
    else:
        texte += '\n[daemon]\nWaylandEnable=false\n'
    with open(chemin + '.nexarc', 'w', encoding='utf-8') as f:
        f.write(texte)
    os.replace(chemin + '.nexarc', chemin)
    return True


class Ecran:
    def __init__(self, cfg):
        self.cfg = cfg
        self.verrou = threading.Lock()
        self.x11vnc = None        # (processus, affichage, port)
        self.installation = None  # fil de préparation en cours

    def mot_de_passe(self):
        if not self.cfg.get('vnc_mdp'):
            self.cfg['vnc_mdp'] = ''.join(secrets.choice(ALPHANUM) for _ in range(8))
            ecrire_config(self.cfg)
        return self.cfg['vnc_mdp']

    def etat(self):
        """('pret' | 'a-installer' | 'a-activer' | 'indisponible', raison)."""
        if not self.cfg.get('prise_en_main', True):
            return 'indisponible', 'prise en main désactivée sur ce poste (agent.json)'
        if self.installation and self.installation.is_alive():
            return 'a-installer', 'préparation de l\'écran en cours'
        if IS_WIN:
            rc, _ = run(['sc', 'query', 'tvnserver'], 10)
            if rc != 0:
                return 'a-installer', 'TightVNC sera installé et réglé par l\'agent (boucle locale seulement)'
            if not self.cfg.get('vnc_tightvnc'):
                return 'a-installer', 'TightVNC présent : l\'agent le règle (mot de passe, boucle locale)'
            return 'pret', ''
        if IS_MAC:
            if joignable(5900):
                return 'pret', ''
            return 'a-activer', ('Active une fois « Partage d\'écran » : Réglages Système → Général → Partage. '
                                 'macOS ne laisse plus un programme l\'activer à ta place.')
        typ, aff = session_graphique_linux()
        if typ == 'wayland':
            return 'a-activer', ('Session Wayland : « Préparer l\'écran » passe l\'écran de connexion en X11 '
                                 '(pris en compte au prochain démarrage).')
        if not aff:
            return 'indisponible', 'aucun affichage graphique sur ce poste : le terminal reste disponible'
        if not shutil.which('x11vnc'):
            return 'a-installer', 'x11vnc sera installé par l\'agent'
        return 'pret', ''

    def preparer(self):
        """Installe ou règle le serveur VNC local. Renvoie (rc, compte rendu)."""
        if IS_WIN:
            return self._preparer_windows()
        if IS_MAC:
            return self._preparer_mac()
        return self._preparer_linux()

    def preparer_en_fond(self, fin=None):
        with self.verrou:
            if self.installation and self.installation.is_alive():
                return

            def tache():
                rc, out = self.preparer()
                journal('[nexarc-agent] écran préparé (%s) : %s' % (rc, out.strip()[:300]))
                if fin:
                    fin()
            self.installation = threading.Thread(target=tache, daemon=True, name='ecran')
            self.installation.start()

    def _preparer_windows(self):
        mdp = self.mot_de_passe()
        rc, _ = run(['sc', 'query', 'tvnserver'], 10)
        options = ('/quiet /norestart ADDLOCAL=Server SERVER_REGISTER_AS_SERVICE=1 SERVER_ADD_FIREWALL_EXCEPTION=0 '
                   'SET_USEVNCAUTHENTICATION=1 VALUE_OF_USEVNCAUTHENTICATION=1 SET_PASSWORD=1 VALUE_OF_PASSWORD=%s '
                   'SET_LOOPBACKONLY=1 VALUE_OF_LOOPBACKONLY=1 SET_ALLOWLOOPBACK=1 VALUE_OF_ALLOWLOOPBACK=1 '
                   'SET_ACCEPTHTTPCONNECTIONS=1 VALUE_OF_ACCEPTHTTPCONNECTIONS=0' % mdp)
        try:
            cmd = [winget(), 'install', '-e', '--id', 'GlavSoft.TightVNC', '--silent', '--accept-source-agreements',
                   '--accept-package-agreements', '--override', options] + (['--force'] if rc == 0 else [])
        except Indisponible as e:
            return 1, str(e)
        rc, out = run(cmd, 900)
        if rc != 0 and 'already installed' not in out.lower():
            return rc, 'installation de TightVNC : %s' % out.strip()[-400:]
        # Au cas où l'installateur garderait d'anciens réglages : boucle locale
        # seulement, pas de serveur web, puis le service relancé.
        cle = r'HKLM\SOFTWARE\TightVNC\Server'
        for nom, val in (('LoopbackOnly', '1'), ('AllowLoopback', '1'), ('AcceptHttpConnections', '0'), ('UseVncAuthentication', '1')):
            run(['reg', 'add', cle, '/v', nom, '/t', 'REG_DWORD', '/d', val, '/f'], 15)
        run(POWERSHELL + ['Restart-Service -Name tvnserver -Force'], 60)
        self.cfg['vnc_tightvnc'] = True
        ecrire_config(self.cfg)
        return 0, 'TightVNC installé et réglé (boucle locale seulement, mot de passe propre à ce poste)'

    def _preparer_mac(self):
        mdp = self.mot_de_passe()
        if not os.path.exists(KICKSTART):
            return 1, 'kickstart introuvable'
        rc, out = run([KICKSTART, '-activate', '-configure', '-access', '-on', '-privs', '-all', '-allowAccessFor', '-allUsers',
                       '-clientopts', '-setvnclegacy', '-vnclegacy', 'yes', '-setvncpw', '-vncpw', mdp, '-restart', '-agent'], 120)
        self.cfg['vnc_mac'] = rc == 0
        ecrire_config(self.cfg)
        if joignable(5900):
            return 0, 'Partage d\'écran actif.'
        return 1, ('Partage d\'écran pas encore actif : Réglages Système → Général → Partage → Partage d\'écran '
                   '(macOS exige ce geste une fois, sur place).')

    def _preparer_linux(self):
        lignes, rc_final = [], 0
        if not shutil.which('x11vnc'):
            try:
                cmd = pkg_cmd('install', 'x11vnc')
                rc, out = paquets(cmd, 600) if cmd else (1, 'paquet refusé')
            except Indisponible as e:
                rc, out = 1, str(e)
            lignes.append('x11vnc installé' if rc == 0 else 'x11vnc non installé : %s' % out.strip()[-300:])
            rc_final = rc
        typ, _ = session_graphique_linux()
        gdm = conf_gdm()
        if typ == 'wayland' or (gdm and not typ):
            if gdm:
                try:
                    if gdm_en_x11(gdm):
                        lignes.append('écran de connexion passé en X11 (%s) : effectif au prochain démarrage' % gdm)
                except OSError as e:
                    lignes.append('réglage de GDM impossible : %s' % e)
                    rc_final = 1
            else:
                lignes.append('session Wayland hors GDM : choisis une session « Xorg » à la connexion')
        self.mot_de_passe()
        return rc_final, '\n'.join(lignes) or 'écran prêt'

    def _x11vnc(self, aff):
        """Un x11vnc par affichage, lancé à la demande et gardé ensuite."""
        with self.verrou:
            if self.x11vnc and self.x11vnc[0].poll() is None and self.x11vnc[1] == aff:
                return self.x11vnc[2]
            if self.x11vnc and self.x11vnc[0].poll() is None:
                self.x11vnc[0].terminate()
            fichier = os.path.join(CONFIG_DIR, 'vnc.pass')
            rc, out = run(['x11vnc', '-storepasswd', self.mot_de_passe(), fichier], 15)
            if rc != 0:
                raise Indisponible('mot de passe VNC non posé : %s' % out.strip()[:200])
            os.chmod(fichier, 0o600)
            trace = os.path.join(CONFIG_DIR, 'x11vnc.log')
            # L'autorisation du serveur X : celle de sa ligne de commande, sinon
            # aucune (serveur sans contrôle d'accès), sinon la devinette de x11vnc.
            fichier_x = auth_x(aff)
            essais = ([['-auth', fichier_x]] if fichier_x else [[]]) + [['-auth', 'guess']]
            fin = ''
            for auth in essais:
                port = port_libre()
                with open(trace, 'w') as sortie:
                    p = subprocess.Popen(['x11vnc', '-display', aff] + auth + ['-localhost', '-rfbport', str(port),
                                          '-rfbauth', fichier, '-forever', '-shared', '-noxdamage'],
                                         stdin=subprocess.DEVNULL, stdout=sortie, stderr=subprocess.STDOUT)
                for _ in range(60):
                    if p.poll() is not None:
                        break
                    if joignable(port, 0.3):
                        self.x11vnc = (p, aff, port)
                        return port
                    time.sleep(0.25)
                try:
                    p.kill()
                except OSError:
                    pass
                with open(trace, errors='replace') as f:
                    lignes = [l for l in f.read().splitlines() if l.strip() and 'netstat' not in l]
                fin = ' / '.join(lignes[-3:])[-400:]
            raise Indisponible('x11vnc n\'a pas démarré sur %s : %s' % (aff, fin or 'sans message'))

    def ouvrir(self):
        """(socket vers le serveur VNC local, mot de passe à présenter ou None)."""
        etat, raison = self.etat()
        if etat != 'pret':
            if etat == 'a-installer':
                raise Indisponible('Écran en préparation : %s. Réessaie dans une minute.' % raison)
            raise Indisponible(raison)
        if IS_WIN:
            port, mdp = 5900, self.mot_de_passe()
        elif IS_MAC:
            port = 5900
            # Mot de passe VNC seulement s'il a été posé ET que le serveur
            # l'offre ; sinon le navigateur demande le compte du Mac (ARD).
            mdp = self.cfg.get('vnc_mdp') if self.cfg.get('vnc_mac') and 2 in types_securite(5900) else None
        else:
            port, mdp = self._x11vnc(session_graphique_linux()[1]), self.mot_de_passe()
        return socket.create_connection(('127.0.0.1', port), timeout=10), mdp

    def arreter(self):
        if self.x11vnc and self.x11vnc[0].poll() is None:
            self.x11vnc[0].terminate()


# ---------------------------------------------------------------------------
# Le terminal : un pseudo-terminal (Linux, macOS) ou une pseudo-console
# (Windows 10 1809 et plus), au compte de l'agent (root, SYSTEM).
# ---------------------------------------------------------------------------

class TerminalPosix:
    def __init__(self, cols, rows):
        import pty
        try:
            import pwd
            compte = pwd.getpwuid(os.geteuid())
            coquille, maison, nom = compte.pw_shell, compte.pw_dir, compte.pw_name
        except (ImportError, KeyError):
            coquille, maison, nom = '', '/', 'root'
        if not coquille or not os.path.exists(coquille) or coquille.endswith(('nologin', 'false')):
            coquille = next((c for c in ('/bin/zsh' if IS_MAC else '/bin/bash', '/bin/bash', '/bin/sh') if os.path.exists(c)), '/bin/sh')
        env = {'TERM': 'xterm-256color', 'COLORTERM': 'truecolor', 'HOME': maison or '/', 'USER': nom, 'LOGNAME': nom, 'SHELL': coquille,
               'LANG': os.environ.get('LANG') or ('en_US.UTF-8' if IS_MAC else 'C.UTF-8'),
               'PATH': '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin' + (':/opt/homebrew/bin' if IS_MAC else '')}
        pid, fd = pty.fork()
        if pid == 0:
            try:
                os.chdir(maison or '/')
            except OSError:
                pass
            try:
                os.execve(coquille, ['-' + os.path.basename(coquille)], env)
            finally:
                os._exit(127)
        self.pid, self.fd = pid, fd
        self.taille(cols, rows)

    def lire(self):
        try:
            return os.read(self.fd, 65536)
        except OSError:
            return b''

    def ecrire(self, data):
        try:
            while data:
                n = os.write(self.fd, data)
                data = data[n:]
        except OSError:
            pass

    def taille(self, cols, rows):
        import fcntl
        import termios
        try:
            fcntl.ioctl(self.fd, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))
        except OSError:
            pass

    def _recolte(self, delai):
        fin = time.time() + delai
        while time.time() < fin:
            try:
                if os.waitpid(self.pid, os.WNOHANG)[0]:
                    return True
            except ChildProcessError:
                return True
            time.sleep(0.05)
        return False

    def fermer(self):
        import signal
        if not self._recolte(0):
            for sig in (signal.SIGHUP, signal.SIGTERM, signal.SIGKILL):
                try:
                    os.kill(self.pid, sig)
                except OSError:
                    break
                if self._recolte(1.0):
                    break
        try:
            os.close(self.fd)
        except OSError:
            pass


class TerminalWindows:
    """ConPTY par ctypes : la console de PowerShell, ses couleurs et ses
    invites, comme dans un vrai terminal."""

    def __init__(self, cols, rows):
        import ctypes
        from ctypes import wintypes
        self.ct, k = ctypes, ctypes.WinDLL('kernel32', use_last_error=True)
        if not hasattr(k, 'CreatePseudoConsole'):
            raise Indisponible('terminal : Windows 10 1809 ou plus récent requis')
        self.k = k

        class COORD(ctypes.Structure):
            _fields_ = [('X', wintypes.SHORT), ('Y', wintypes.SHORT)]

        class STARTUPINFOW(ctypes.Structure):
            _fields_ = [('cb', wintypes.DWORD), ('lpReserved', wintypes.LPWSTR), ('lpDesktop', wintypes.LPWSTR), ('lpTitle', wintypes.LPWSTR),
                        ('dwX', wintypes.DWORD), ('dwY', wintypes.DWORD), ('dwXSize', wintypes.DWORD), ('dwYSize', wintypes.DWORD),
                        ('dwXCountChars', wintypes.DWORD), ('dwYCountChars', wintypes.DWORD), ('dwFillAttribute', wintypes.DWORD),
                        ('dwFlags', wintypes.DWORD), ('wShowWindow', wintypes.WORD), ('cbReserved2', wintypes.WORD),
                        ('lpReserved2', ctypes.c_void_p), ('hStdInput', wintypes.HANDLE), ('hStdOutput', wintypes.HANDLE), ('hStdError', wintypes.HANDLE)]

        class STARTUPINFOEXW(ctypes.Structure):
            _fields_ = [('StartupInfo', STARTUPINFOW), ('lpAttributeList', ctypes.c_void_p)]

        class PROCESS_INFORMATION(ctypes.Structure):
            _fields_ = [('hProcess', wintypes.HANDLE), ('hThread', wintypes.HANDLE), ('dwProcessId', wintypes.DWORD), ('dwThreadId', wintypes.DWORD)]

        self.COORD = COORD
        H = wintypes.HANDLE
        k.CreatePipe.argtypes = [ctypes.POINTER(H), ctypes.POINTER(H), ctypes.c_void_p, wintypes.DWORD]
        k.CreatePseudoConsole.argtypes = [COORD, H, H, wintypes.DWORD, ctypes.POINTER(H)]
        k.CreatePseudoConsole.restype = ctypes.c_long
        k.ResizePseudoConsole.argtypes = [H, COORD]
        k.ResizePseudoConsole.restype = ctypes.c_long
        k.ClosePseudoConsole.argtypes = [H]
        k.InitializeProcThreadAttributeList.argtypes = [ctypes.c_void_p, wintypes.DWORD, wintypes.DWORD, ctypes.POINTER(ctypes.c_size_t)]
        k.UpdateProcThreadAttribute.argtypes = [ctypes.c_void_p, wintypes.DWORD, ctypes.c_size_t, ctypes.c_void_p, ctypes.c_size_t, ctypes.c_void_p, ctypes.c_void_p]
        k.CreateProcessW.argtypes = [wintypes.LPCWSTR, wintypes.LPWSTR, ctypes.c_void_p, ctypes.c_void_p, wintypes.BOOL, wintypes.DWORD,
                                     ctypes.c_void_p, wintypes.LPCWSTR, ctypes.POINTER(STARTUPINFOEXW), ctypes.POINTER(PROCESS_INFORMATION)]
        k.ReadFile.argtypes = [H, ctypes.c_char_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD), ctypes.c_void_p]
        k.WriteFile.argtypes = [H, ctypes.c_char_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD), ctypes.c_void_p]
        k.CloseHandle.argtypes = [H]
        k.TerminateProcess.argtypes = [H, wintypes.UINT]

        entree_l, self.entree, self.sortie, sortie_e = H(), H(), H(), H()
        if not k.CreatePipe(ctypes.byref(entree_l), ctypes.byref(self.entree), None, 0) or \
           not k.CreatePipe(ctypes.byref(self.sortie), ctypes.byref(sortie_e), None, 0):
            raise OSError('CreatePipe : %d' % ctypes.get_last_error())
        self.hpc = H()
        hr = k.CreatePseudoConsole(COORD(cols, rows), entree_l, sortie_e, 0, ctypes.byref(self.hpc))
        k.CloseHandle(entree_l)
        k.CloseHandle(sortie_e)
        if hr != 0:
            raise OSError('CreatePseudoConsole : 0x%08x' % (hr & 0xffffffff))
        taille = ctypes.c_size_t()
        k.InitializeProcThreadAttributeList(None, 1, 0, ctypes.byref(taille))
        self.attributs = (ctypes.c_byte * taille.value)()
        liste = ctypes.cast(self.attributs, ctypes.c_void_p)
        if not k.InitializeProcThreadAttributeList(liste, 1, 0, ctypes.byref(taille)):
            raise OSError('InitializeProcThreadAttributeList : %d' % ctypes.get_last_error())
        # PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE : la valeur est la poignée elle-même.
        if not k.UpdateProcThreadAttribute(liste, 0, 0x00020016, self.hpc, ctypes.sizeof(H), None, None):
            raise OSError('UpdateProcThreadAttribute : %d' % ctypes.get_last_error())
        si = STARTUPINFOEXW()
        si.StartupInfo.cb = ctypes.sizeof(STARTUPINFOEXW)
        # Sans cela, un processus aux sorties redirigées (un service) les ferait
        # hériter au lieu de la pseudo-console.
        si.StartupInfo.dwFlags = 0x00000100  # STARTF_USESTDHANDLES, poignées nulles
        si.lpAttributeList = liste.value
        pi = PROCESS_INFORMATION()
        racine = os.environ.get('SystemRoot', r'C:\Windows')
        ligne = ctypes.create_unicode_buffer('"%s" -NoLogo' % os.path.join(racine, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'))
        if not k.CreateProcessW(None, ligne, None, None, False, 0x00080000 | 0x00000400, None, racine, ctypes.byref(si), ctypes.byref(pi)):
            raise OSError('CreateProcessW : %d' % ctypes.get_last_error())
        k.CloseHandle(pi.hThread)
        self.processus = pi.hProcess
        self.ferme = False

    def lire(self):
        from ctypes import wintypes
        tampon = self.ct.create_string_buffer(65536)
        lu = wintypes.DWORD()
        if not self.k.ReadFile(self.sortie, tampon, 65536, self.ct.byref(lu), None) or not lu.value:
            return b''
        return tampon.raw[:lu.value]

    def ecrire(self, data):
        from ctypes import wintypes
        ecrit = wintypes.DWORD()
        while data and not self.ferme:
            if not self.k.WriteFile(self.entree, data, len(data), self.ct.byref(ecrit), None):
                return
            data = data[ecrit.value:]

    def taille(self, cols, rows):
        if not self.ferme:
            self.k.ResizePseudoConsole(self.hpc, self.COORD(cols, rows))

    def fermer(self):
        if self.ferme:
            return
        self.ferme = True
        self.k.TerminateProcess(self.processus, 0)
        # ClosePseudoConsole peut attendre que la sortie soit lue : à part.
        threading.Thread(target=lambda: (self.k.ClosePseudoConsole(self.hpc), self.k.CloseHandle(self.sortie)), daemon=True).start()
        self.k.CloseHandle(self.entree)
        self.k.CloseHandle(self.processus)


class FluxSocket:
    """Le serveur VNC local, vu comme un flux du canal."""

    def __init__(self, sock):
        self.sock = sock
        sock.settimeout(None)

    def lire(self):
        try:
            return self.sock.recv(65536)
        except OSError:
            return b''

    def ecrire(self, data):
        try:
            self.sock.sendall(data)
        except OSError:
            pass

    def taille(self, cols, rows):
        pass

    def fermer(self):
        try:
            self.sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        self.sock.close()


# ---------------------------------------------------------------------------
# Le canal permanent : une connexion WebSocket que l'agent ouvre lui-même vers
# la console (aucun port à ouvrir sur le poste), TLS vérifié comme les
# remontées (autorité ou empreinte épinglée), authentifiée par le jeton.
# ---------------------------------------------------------------------------

GUID_WS = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'  # RFC 6455, §1.3
TRAME_MAX = 16 * 1024 * 1024


class CanalRefuse(Exception):
    pass


def masquer(data, cle):
    n = len(data)
    if not n:
        return b''
    motif = (cle * (n // 4 + 1))[:n]
    return (int.from_bytes(data, 'big') ^ int.from_bytes(motif, 'big')).to_bytes(n, 'big')


def contexte_tls(cfg):
    """Mêmes chemins que session_http : empreinte épinglée, sinon autorité
    (fichier NEXARC_CA, ou les autorités que requests utilise)."""
    if cfg.get('pin'):
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE   # remplacé par la comparaison de l'empreinte, avant tout envoi
        return ctx, normaliser_empreinte(cfg['pin'])
    import requests.certs
    lot = cfg.get('ca') or os.environ.get('REQUESTS_CA_BUNDLE') or os.environ.get('CURL_CA_BUNDLE') or requests.certs.where()
    return ssl.create_default_context(cafile=lot), None


class FileEcriture:
    """Ce que la console envoie à un flux, écrit par un fil à lui : une
    écriture lente (serveur VNC occupé à envoyer l'image) ne bloque jamais la
    lecture du canal, donc ni les autres flux ni les battements."""

    MAX = 8 * 1024 * 1024   # le poste ne lit plus rien : le flux est coupé, pas la mémoire

    def __init__(self, flux):
        self.flux = flux
        self.file = collections.deque()
        self.taille = 0
        self.cond = threading.Condition()
        self.fini = False
        threading.Thread(target=self._boucle, daemon=True, name='ecriture-flux').start()

    def ecrire(self, data):
        with self.cond:
            if self.fini:
                return
            if self.taille + len(data) <= self.MAX:
                self.file.append(data)
                self.taille += len(data)
                self.cond.notify()
                return
            self.fini = True
            self.cond.notify()
        self.flux.fermer()

    def arreter(self):
        with self.cond:
            self.fini = True
            self.file.clear()
            self.cond.notify()

    def _boucle(self):
        while True:
            with self.cond:
                while not self.file and not self.fini:
                    self.cond.wait()
                if self.fini:
                    return
                d = self.file.popleft()
                self.taille -= len(d)
            self.flux.ecrire(d)


# Ce qui attend de partir vers la console : au-delà, les flux attendent (le
# serveur VNC du poste ralentit au rythme du réseau au lieu d'emplir la mémoire).
ENVOI_MAX = 4 * 1024 * 1024
SILENCE_MAX = 90   # la console envoie un ping toutes les 25 s


class Canal:
    """Une seule connexion TLS, lue ET écrite par un seul fil : une SSLSocket
    ne se partage pas entre fils (OpenSSL, CPython bpo-33090). Les autres fils
    (flux, bonjour, tâches) déposent leurs trames dans une file que ce fil
    vide, réveillé par une paire de sockets locale."""

    def __init__(self, cfg, reveil, ecran):
        self.cfg, self.reveil, self.ecran = cfg, reveil, ecran
        self.base = cfg['url'].rstrip('/')
        self.sock = None
        self.tampon = bytearray()
        self.envoi = threading.Condition()
        self.sortie = collections.deque()
        self.en_attente = 0
        self.eveil = None
        self.flux = {}
        self.ecritures = {}
        self.dernier_bonjour = 0
        self.dernier_etat = None

    def demarrer(self):
        threading.Thread(target=self._boucle, daemon=True, name='canal').start()

    def _boucle(self):
        attente, etat = 5, None
        while True:
            debut = time.time()
            try:
                self._connecter()
                if etat != 'ok':
                    journal('[nexarc-agent] canal ouvert : prise en main et tâches immédiates disponibles')
                etat, attente = 'ok', 5
                self._servir()
            except CanalRefuse as e:
                if etat != str(e):
                    journal('[nexarc-agent] canal refusé :', e)
                etat = str(e)
                attente = ATTENTE_JETON_REFUSE if '401' in str(e) else 15 * 60
            except (OSError, ValueError, ssl.SSLError) as e:
                if etat != 'reseau':
                    journal('[nexarc-agent] canal coupé :', e)
                etat = 'reseau'
            finally:
                self._nettoyer()
            if time.time() - debut > 120:
                attente = 5
            time.sleep(attente + secrets.randbelow(5))
            attente = min(attente * 2, 300) if attente < ATTENTE_JETON_REFUSE else attente

    def _connecter(self):
        u = urllib.parse.urlsplit(self.base)
        tls = u.scheme == 'https'
        port = u.port or (443 if tls else 80)
        brut = socket.create_connection((u.hostname, port), timeout=20)
        try:
            if tls:
                ctx, fp = contexte_tls(self.cfg)
                s = ctx.wrap_socket(brut, server_hostname=u.hostname)
                if fp and hashlib.sha256(s.getpeercert(binary_form=True)).hexdigest() != fp:
                    s.close()
                    raise ssl.SSLError('certificat de la console différent de l\'empreinte épinglée')
            else:
                s = brut
            cle = base64.b64encode(os.urandom(16)).decode()
            hote = u.hostname if ':' not in u.hostname else '[%s]' % u.hostname
            if u.port:
                hote += ':%d' % u.port
            s.sendall(('GET %s/api/agent/canal HTTP/1.1\r\nHost: %s\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
                       'Sec-WebSocket-Key: %s\r\nSec-WebSocket-Version: 13\r\nX-Agent-Token: %s\r\nUser-Agent: nexarc-agent/%s\r\n\r\n'
                       % (u.path.rstrip('/'), hote, cle, self.cfg['token'], VERSION)).encode())
            s.settimeout(20)
            reponse = b''
            while b'\r\n\r\n' not in reponse:
                bout = s.recv(4096)
                if not bout or len(reponse) > 16384:
                    raise OSError('réponse de mise à niveau incomplète')
                reponse += bout
            tete, _, reste = reponse.partition(b'\r\n\r\n')
            lignes = tete.decode('latin1').split('\r\n')
            code = lignes[0].split(' ')[1] if len(lignes[0].split(' ')) > 1 else ''
            if code in ('401', '403'):
                raise CanalRefuse('jeton refusé (%s)' % code)
            if code == '404':
                raise CanalRefuse('console sans canal (version antérieure à 2.7.0)')
            if code != '101':
                raise OSError('mise à niveau refusée (%s)' % (code or '?'))
            entetes = {l.split(':', 1)[0].strip().lower(): l.split(':', 1)[1].strip() for l in lignes[1:] if ':' in l}
            attendu = base64.b64encode(hashlib.sha1((cle + GUID_WS).encode()).digest()).decode()
            if entetes.get('sec-websocket-accept') != attendu:
                raise OSError('poignée de main WebSocket invalide')
        except BaseException:
            brut.close()
            raise
        if self.eveil is None:
            self.eveil = socket.socketpair()
            for bout in self.eveil:
                bout.setblocking(False)
        s.setblocking(False)
        with self.envoi:
            self.sock, self.tampon = s, bytearray(reste)
            self.sortie.clear()
            self.en_attente = 0
        self._op, self._morceaux = None, []
        self.bonjour()

    def capacites(self):
        prise = self.cfg.get('prise_en_main', True)
        etat, raison = self.ecran.etat()
        return {'terminal': bool(prise), 'ecran': {'etat': etat, 'raison': raison}, 'alimentation': True, 'maj': True}

    def bonjour(self):
        cap = self.capacites()
        self.dernier_bonjour, self.dernier_etat = time.time(), json.dumps(cap, sort_keys=True)
        self.envoyer({'t': 'bonjour', 'version': VERSION, 'capacites': cap})

    def bonjour_si_change(self):
        if self.sock is None:
            return
        cap = json.dumps(self.capacites(), sort_keys=True)
        if cap != self.dernier_etat:
            self.bonjour()

    def _fermer_flux(self, ident):
        f = self.flux.pop(ident, None)
        e = self.ecritures.pop(ident, None)
        if e:
            e.arreter()
        return f

    def _nettoyer(self):
        for ident in list(self.flux):
            f = self._fermer_flux(ident)
            if f:
                f.fermer()
        with self.envoi:
            s, self.sock = self.sock, None
            self.sortie.clear()
            self.en_attente = 0
            self.envoi.notify_all()
        if s:
            try:
                s.close()
            except OSError:
                pass

    def _servir(self):
        """Le seul fil qui touche la socket du canal : il lit ce qui arrive,
        envoie ce qui attend, et tient le compte du silence."""
        s, eveil = self.sock, self.eveil[0]
        courant = memoryview(b'')
        dernier = time.monotonic()
        while True:
            if not courant:
                with self.envoi:
                    if self.sortie:
                        courant = memoryview(self.sortie.popleft())
            lisibles = [s] if isinstance(s, ssl.SSLSocket) and s.pending() else select.select([s, eveil], [s] if courant else [], [], 5)[0]
            if eveil in lisibles:
                try:
                    while eveil.recv(4096):
                        pass
                except (BlockingIOError, InterruptedError):
                    pass
            if s in lisibles:
                lu = 0
                while lu < 1 << 20:
                    try:
                        bout = s.recv(65536)
                    except (ssl.SSLWantReadError, ssl.SSLWantWriteError, BlockingIOError, InterruptedError):
                        break
                    if not bout:
                        raise OSError('connexion fermée par la console')
                    lu += len(bout)
                    self.tampon += bout
                    self._analyser()
                if lu:
                    dernier = time.monotonic()
            while courant:
                try:
                    n = s.send(courant)
                except (ssl.SSLWantReadError, ssl.SSLWantWriteError, BlockingIOError, InterruptedError):
                    break
                courant = courant[n:]
                with self.envoi:
                    self.en_attente -= n
                    self.envoi.notify_all()
                    if not courant and self.sortie:
                        courant = memoryview(self.sortie.popleft())
            if time.monotonic() - dernier > SILENCE_MAX:
                raise OSError('console muette depuis %d s' % SILENCE_MAX)
            if time.time() - self.dernier_bonjour > 300:
                threading.Thread(target=self.bonjour_si_change, daemon=True).start()
                self.dernier_bonjour = time.time()

    def _analyser(self):
        b = self.tampon
        while len(b) >= 2:
            b0, b1 = b[0], b[1]
            if b1 & 0x80:
                raise OSError('trame de la console masquée')
            n, i = b1 & 0x7f, 2
            if n == 126:
                if len(b) < 4:
                    return
                n, i = struct.unpack('>H', b[2:4])[0], 4
            elif n == 127:
                if len(b) < 10:
                    return
                n, i = struct.unpack('>Q', b[2:10])[0], 10
            if n > TRAME_MAX:
                raise OSError('trame démesurée')
            if len(b) < i + n:
                return
            charge = bytes(b[i:i + n])
            del b[:i + n]
            self._trame(b0 & 0x80, b0 & 0x0f, charge)

    def _trame(self, fin, op, charge):
        if op == 0x9:
            self._envoyer(0xA, charge, attendre=False)
            return
        if op == 0xA:
            return
        if op == 0x8:
            raise OSError('canal fermé par la console')
        if op in (0x1, 0x2):
            self._op, self._morceaux = op, [charge]
        elif op == 0x0 and self._op:
            self._morceaux.append(charge)
        else:
            raise OSError('trame inattendue')
        if fin:
            message, op_message = b''.join(self._morceaux), self._op
            self._op, self._morceaux = None, []
            if op_message == 0x1:
                self._controle(message)
            else:
                self._donnees(message)

    def _envoyer(self, op, charge, attendre=True):
        """Dépose une trame pour le fil du canal. Un flux attend (60 s au plus)
        tant que trop d'octets sont en route ; le reste ne fait jamais attendre."""
        cle = os.urandom(4)
        n = len(charge)
        tete = bytes([0x80 | op]) + (bytes([0x80 | n]) if n < 126 else bytes([0x80 | 126]) + struct.pack('>H', n) if n < 65536
                                      else bytes([0x80 | 127]) + struct.pack('>Q', n))
        trame = tete + cle + masquer(charge, cle)
        with self.envoi:
            if attendre:
                limite = time.monotonic() + 60
                while self.sock is not None and self.en_attente > ENVOI_MAX:
                    reste = limite - time.monotonic()
                    if reste <= 0:
                        return False
                    self.envoi.wait(min(reste, 1))
            if self.sock is None:
                return False
            self.sortie.append(trame)
            self.en_attente += len(trame)
        try:
            self.eveil[1].send(b'\0')
        except (OSError, TypeError):
            pass   # déjà réveillé (tampon plein), ou canal en cours de fermeture
        return True

    def envoyer(self, obj):
        self._envoyer(0x1, json.dumps(obj).encode(), attendre=False)

    def _donnees(self, message):
        if len(message) < 4:
            return
        e = self.ecritures.get(struct.unpack('>I', message[:4])[0])
        if e:
            e.ecrire(message[4:])

    def _controle(self, message):
        try:
            m = json.loads(message.decode('utf-8'))
        except ValueError:
            return
        if not isinstance(m, dict):
            return
        t, ident = m.get('t'), m.get('flux')
        if t == 'taches':
            self.reveil.set()
        elif t == 'ouvrir' and isinstance(ident, int):
            threading.Thread(target=self._ouvrir, args=(ident, m), daemon=True, name='flux-%d' % ident).start()
        elif t == 'fermer':
            f = self._fermer_flux(ident)
            if f:
                f.fermer()
        elif t == 'taille':
            f = self.flux.get(ident)
            if f:
                f.taille(borne(m.get('cols'), 10, 500, 100), borne(m.get('rows'), 5, 300, 30))

    def _ouvrir(self, ident, m):
        if not self.cfg.get('prise_en_main', True):
            return self.envoyer({'t': 'refus', 'flux': ident, 'raison': 'prise en main désactivée sur ce poste'})
        mdp = None
        try:
            if m.get('type') == 'terminal':
                cols, rows = borne(m.get('cols'), 10, 500, 100), borne(m.get('rows'), 5, 300, 30)
                f = TerminalWindows(cols, rows) if IS_WIN else TerminalPosix(cols, rows)
            elif m.get('type') == 'ecran':
                if self.ecran.etat()[0] == 'a-installer':
                    self.ecran.preparer_en_fond(fin=self.bonjour_si_change)
                    self.bonjour_si_change()
                sock, mdp = self.ecran.ouvrir()
                f = FluxSocket(sock)
            else:
                return self.envoyer({'t': 'refus', 'flux': ident, 'raison': 'type de flux inconnu'})
        except (Indisponible, OSError) as e:
            return self.envoyer({'t': 'refus', 'flux': ident, 'raison': str(e)[:280]})
        self.ecritures[ident] = FileEcriture(f)
        self.flux[ident] = f
        journal('[nexarc-agent] prise en main : %s ouvert' % m.get('type'))
        self.envoyer({'t': 'ouvert', 'flux': ident, **({'motDePasse': mdp} if mdp else {})})
        tete = struct.pack('>I', ident)
        while True:
            d = f.lire()
            if not d or not self._envoyer(0x2, tete + d):
                break
        if self.flux.get(ident) is f:
            self._fermer_flux(ident)
            f.fermer()
            self.envoyer({'t': 'ferme', 'flux': ident})
        journal('[nexarc-agent] prise en main : %s fermé' % m.get('type'))


def borne(v, mini, maxi, defaut):
    try:
        return max(mini, min(maxi, int(v)))
    except (TypeError, ValueError):
        return defaut


# La mise à jour d'elle-même est retentée au plus une fois l'heure pour une
# même empreinte : un échec (disque plein, droits) ne boucle pas.
_MAJ_TENTEE = {}


def poll_jobs(sess, base, headers, timeout, ctx=None):
    inventaire_a_refaire = False
    try:
        r = sess.post(base + '/api/agent/jobs', json={}, headers=headers, timeout=10)
        if r.status_code != 200:
            return False
        lot = r.json()
        job_timeout = int(lot.get('timeout', timeout))
    except (requests.RequestException, ValueError):
        return False
    if ctx is None:
        ctx = {}
    ctx.update(sess=sess, base=base, headers=headers)
    if isinstance(lot.get('moniteurs'), list):
        ctx['moniteurs'] = [m for m in lot['moniteurs'][:100] if isinstance(m, dict)]
    for job in lot.get('jobs', []):
        journal('[nexarc-agent] tâche %s %s' % (job.get('id'), job.get('kind')))
        rc, out = run_job(job, job_timeout, ctx)
        if job.get('kind') in ('install', 'uninstall', 'inventory', 'update', 'correctifs'):
            inventaire_a_refaire = True
        try:
            sess.post('%s/api/agent/jobs/%s/result' % (base, job['id']), json={'output': out[-SORTIE_MAX:], 'rc': rc}, headers=headers, timeout=15)
        except requests.RequestException as e:
            journal('[nexarc-agent] résultat non transmis :', e)
    # Le code distribué par la console a changé : l'agent se met à jour seul
    # (sauf « maj_auto »: false dans agent.json).
    distribue = (lot.get('agent') or {}).get('sha256') if isinstance(lot.get('agent'), dict) else None
    if distribue and FP_SHA256.match(distribue) and ctx.get('maj_auto', True) and distribue != empreinte_code() \
            and time.time() - _MAJ_TENTEE.get(distribue, 0) > 3600:
        _MAJ_TENTEE[distribue] = time.time()
        rc, out = mettre_a_jour(sess, base, headers, distribue)
        journal('[nexarc-agent] mise à jour automatique : %s' % out)
    return inventaire_a_refaire


def lire_config():
    for source in (CONFIG_FILE, os.environ.get('NEXARC_CONFIG', '')):
        if source and os.path.exists(source):
            try:
                with open(source) as f:
                    c = json.load(f)
                if c.get('url') and c.get('token'):
                    return c
            except (OSError, ValueError):
                pass  # fichier illisible ou mal formé : la source suivante, sinon aucune
    return None


# SYSTEM et Administrateurs par leur SID : les noms de groupe changent avec la
# langue de Windows, pas les SID.
ACL_WINDOWS = ['*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F']


def restreindre_dossier():
    """Le jeton va dans ce dossier : lisible par l'agent (root, SYSTEM) seul.
    Sous Windows, un dossier de ProgramData hérite de la lecture pour tous les
    utilisateurs ; chmod n'y peut rien, les ACL si."""
    if IS_WIN:
        rc, out = run(['icacls', CONFIG_DIR, '/inheritance:r', '/grant:r'] + ACL_WINDOWS, 30)
        if rc != 0:
            raise OSError('droits du dossier de l\'agent non posés : %s' % out.strip()[:200])
    else:
        os.chmod(CONFIG_DIR, 0o700)


def ecrire_config(cfg):
    os.makedirs(CONFIG_DIR, exist_ok=True)
    restreindre_dossier()
    provisoire = CONFIG_FILE + '.tmp'
    fd = os.open(provisoire, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w') as f:
        json.dump(cfg, f)
    os.replace(provisoire, CONFIG_FILE)
    # Un fichier provisoire resté d'une écriture interrompue garde ses droits
    # d'avant à l'ouverture : ils sont resserrés, et un échec n'est pas tu.
    os.chmod(CONFIG_FILE, 0o600)


def echanger_code(sess, url, code):
    r = sess.post(url.rstrip('/') + '/api/enroll/config', json={'code': code}, timeout=20)
    if r.status_code != 200:
        raise RuntimeError('code d\'inscription refusé (%s)' % r.status_code)
    return r.json()['token']


def self_install(url):
    exe_py = os.path.abspath(sys.argv[0])
    dest = os.path.join(CONFIG_DIR, 'nexarc-agent.py')
    if os.path.abspath(dest) != exe_py:
        import shutil
        shutil.copy2(exe_py, dest)
    py = sys.executable
    if IS_WIN:
        ps = ('$a=New-ScheduledTaskAction -Execute "%s" -Argument "%s";'
              '$t=New-ScheduledTaskTrigger -AtStartup;'
              '$p=New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest;'
              '$s=New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries '
              '-RestartInterval (New-TimeSpan -Minutes 1) -RestartCount 999;'
              'Register-ScheduledTask -TaskName "NexarcAgent" -Action $a -Trigger $t -Principal $p -Settings $s -Force | Out-Null;'
              'Start-ScheduledTask -TaskName "NexarcAgent"' % (py, dest))
        return run(['powershell', '-NoProfile', '-Command', ps], 60)
    if IS_MAC:
        plist = '/Library/LaunchDaemons/fr.nexarc.agent.plist'
        with open(plist, 'w') as f:
            f.write('<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" '
                    '"http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>'
                    '<key>Label</key><string>fr.nexarc.agent</string>'
                    '<key>ProgramArguments</key><array><string>%s</string><string>%s</string></array>'
                    '<key>RunAtLoad</key><true/><key>KeepAlive</key><true/></dict></plist>\n' % (py, dest))
        os.chmod(plist, 0o644)
        run(['launchctl', 'unload', plist])
        return run(['launchctl', 'load', '-w', plist])
    unit = '/etc/systemd/system/nexarc-agent.service'
    with open(unit, 'w') as f:
        f.write('[Unit]\nDescription=NEXARC monitoring agent\nAfter=network-online.target\nWants=network-online.target\n\n'
                '[Service]\nType=simple\nExecStart=%s %s\nRestart=always\nRestartSec=15\n\n'
                '[Install]\nWantedBy=multi-user.target\n' % (py, dest))
    run(['systemctl', 'daemon-reload'])
    return run(['systemctl', 'enable', '--now', 'nexarc-agent'])


def bootstrap(a):
    url = os.environ.get('NEXARC_URL', a.url or '')
    code = os.environ.get('NEXARC_ENROLL_CODE', '')
    site = os.environ.get('NEXARC_SITE', a.site or 'Agents')
    nom = os.environ.get('NEXARC_NAME', a.name or '')
    relais = os.environ.get('NEXARC_RELAY', '') in ('1', 'true', 'yes')
    if not url or not code:
        sys.exit('NEXARC_URL et NEXARC_ENROLL_CODE requis pour l\'inscription.')
    try:
        sess = session_http(url, pin=os.environ.get('NEXARC_PIN'), ca=os.environ.get('NEXARC_CA'))
    except ValueError as e:
        sys.exit('NEXARC_PIN : %s' % e)
    print('→ Inscription auprès de %s' % url)
    try:
        token = echanger_code(sess, url, code)
    except (requests.RequestException, RuntimeError, ValueError) as e:
        sys.exit('inscription impossible : %s' % e)
    cfg = {'url': url.rstrip('/'), 'token': token, 'site': site, 'name': nom, 'relais': relais}
    if os.environ.get('NEXARC_PIN'):
        cfg['pin'] = os.environ['NEXARC_PIN']
    if os.environ.get('NEXARC_CA'):
        cfg['ca'] = os.environ['NEXARC_CA']
    try:
        ecrire_config(cfg)
    except OSError as e:
        sys.exit('jeton non rangé : %s' % e)
    print('→ Vérification de la remontée')
    headers = {'X-Agent-Token': token}
    payload = collect(site, nom, relais)
    payload['inventory'] = collect_inventory()
    if not relais:
        payload['software'] = collect_software()
        payload['updates'] = collect_updates()
    try:
        r = sess.post(cfg['url'] + '/api/ingest', json=payload, headers=headers, timeout=60)
        if r.status_code != 200:
            sys.exit('la console a répondu %s : %s' % (r.status_code, r.text[:200]))
    except requests.RequestException as e:
        sys.exit('console injoignable : %s' % e)
    print('→ Installation du service')
    try:
        rc, out = self_install(cfg['url'])
    except PermissionError:
        sys.exit('droits administrateur requis (sudo, ou clic droit → administrateur).')
    if rc != 0:
        sys.exit('service non installé : %s' % out[:200])
    print('→ Service installé et démarré.')


def boucle(cfg, a):
    base = cfg['url'].rstrip('/')
    sess = session_http(base, pin=cfg.get('pin'), ca=cfg.get('ca'))
    headers = {'X-Agent-Token': cfg['token'], 'Content-Type': 'application/json'}
    site, nom = cfg.get('site', 'Agents'), cfg.get('name', '')
    relais = cfg.get('relais', False)
    inv_tous = 12
    cycle = inv_tous
    etat = None  # dernier état journalisé : une ligne par changement, pas une par remontée
    journal('[nexarc-agent] %s démarré, console %s' % (VERSION, base))
    # Le canal : la console y signale une tâche (relevée tout de suite) et y
    # ouvre l'écran ou le terminal. Sans lui, l'agent marche comme avant.
    reveil = threading.Event()
    ecran = Ecran(cfg)
    canal = Canal(cfg, reveil, ecran)
    canal_lance = not cfg.get('canal', True)
    ctx = {'ecran': ecran, 'canal': canal, 'maj_auto': cfg.get('maj_auto', True)}
    prochaine = 0
    while True:
        if time.time() < prochaine:
            # Réveillé par le canal : seulement les tâches, la remontée suit son rythme.
            try:
                if poll_jobs(sess, base, headers, a.job_timeout, ctx):
                    cycle = inv_tous
            except requests.RequestException as e:
                journal('[nexarc-agent] tâches :', e)
            reveil.wait(max(0.5, prochaine - time.time()))
            reveil.clear()
            continue
        prochaine = time.time() + max(5, a.interval)
        try:
            payload = collect(site, nom, relais)
            if cycle >= inv_tous:
                if relais:
                    inv = collect_inventory()
                    payload['inventory'] = {'hostname': inv.get('hostname'), 'nics': inv.get('nics', [])}
                else:
                    payload['inventory'] = collect_inventory()
                    payload['software'] = collect_software()
                    payload['updates'] = collect_updates()
                cycle = 0
            cycle += 1
            if ctx.get('moniteurs'):
                payload['moniteurs'] = evaluer_moniteurs(ctx['moniteurs'])
            r = sess.post(base + '/api/ingest', json=payload, headers=headers, timeout=30)
            if r.status_code == 200:
                if etat != 200:
                    journal('[nexarc-agent] remontées acceptées')
                # Le canal après une première remontée acceptée : à l'inscription,
                # c'est elle qui crée la machine que le jeton désigne.
                if not canal_lance:
                    canal_lance = True
                    canal.demarrer()
            elif r.status_code == 401:
                journal('[nexarc-agent] jeton refusé (révoqué ou machine supprimée) : réinscription nécessaire ; nouvel essai dans %d min.' % (ATTENTE_JETON_REFUSE // 60))
                etat = 401
                time.sleep(ATTENTE_JETON_REFUSE)
                continue
            elif etat != r.status_code:
                journal('[nexarc-agent] la console a répondu %s' % r.status_code)
            etat = r.status_code
        except requests.RequestException as e:
            if etat != 'reseau':
                journal('[nexarc-agent] console injoignable :', e)
            etat = 'reseau'
        try:
            if poll_jobs(sess, base, headers, a.job_timeout, ctx):
                cycle = inv_tous
        except requests.RequestException as e:
            journal('[nexarc-agent] tâches :', e)
        reveil.wait(max(0.5, prochaine - time.time()))
        reveil.clear()


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--url', default=os.environ.get('NEXARC_URL'))
    p.add_argument('--site', default=os.environ.get('NEXARC_SITE', 'Agents'))
    p.add_argument('--name', default=os.environ.get('NEXARC_NAME', ''))
    p.add_argument('--interval', type=int, default=int(os.environ.get('NEXARC_INTERVAL', '30')))
    p.add_argument('--job-timeout', dest='job_timeout', type=int, default=int(os.environ.get('NEXARC_JOB_TIMEOUT', '120')))
    p.add_argument('--enroller', action='store_true', help='échanger le code, ranger le jeton, poser le service')
    p.add_argument('--once', action='store_true', help='une remontée puis quitter (auto-test)')
    a = p.parse_args()

    if a.enroller:
        bootstrap(a)
        return
    cfg = lire_config()
    if not cfg:
        sys.exit('Aucune configuration : lance d\'abord --enroller (NEXARC_URL + NEXARC_ENROLL_CODE).')
    if a.once:
        sess = session_http(cfg['url'], pin=cfg.get('pin'), ca=cfg.get('ca'))
        payload = collect(cfg.get('site', 'Agents'), cfg.get('name', ''), cfg.get('relais', False))
        r = sess.post(cfg['url'].rstrip('/') + '/api/ingest', json=payload, headers={'X-Agent-Token': cfg['token']}, timeout=45)
        sys.exit(0 if r.status_code == 200 else 'échec : le serveur a répondu %s' % r.status_code)
    boucle(cfg, a)


if __name__ == '__main__':
    main()

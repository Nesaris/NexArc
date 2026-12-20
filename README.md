<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="medias/logo-sombre.svg">
    <img src="medias/logo-clair.svg" alt="NEXARC" height="56">
  </picture>
</p>

<p align="center"><img src="medias/affiche.png" alt="Banner — NEXARC" width="100%"></p>

# NexArc

**Self-hosted IT fleet management: inventory agents, security posture, remote tasks, built-in consoles and Wake-on-LAN — your whole fleet at a glance.**

<p align="center">

[![Stars](https://img.shields.io/github/stars/Nesaris/NexArc?style=flat&logo=github&label=stars)](https://github.com/Nesaris/NexArc/stargazers)
[![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![Node.js 24](https://img.shields.io/badge/Node.js-24-339933?logo=node.js&logoColor=white)
![Zero npm dependencies](https://img.shields.io/badge/npm%20dependencies-0-brightgreen)
![Docker](https://img.shields.io/badge/Docker-ready-2496ED?logo=docker&logoColor=white)
![Self-hosted](https://img.shields.io/badge/self--hosted-yes-orange)

</p>

<p align="center"><a href="README.fr.md">Full documentation</a> · <a href="https://nesaris.github.io">Nesaris Network</a></p>

## Why NexArc?

Commercial RMM tools are expensive and send your fleet data to someone else's cloud. NexArc gives you the core of an RMM on your own server.

## Features

- **Fleet inventory** — each machine reports OS, CPU/RAM/disk metrics, hardware, software and pending updates through a lightweight agent.
- **Security posture** — antivirus, firewall, disk encryption and patch status, with a risk score per machine.
- **Sites / groups** — organize machines by site, customer or VLAN.
- **Remote tasks & automations** — inventory, install, uninstall, update, wake; scheduled tasks on any group.
- **Detailed hardware** — manufacturer, model and serial, motherboard and BIOS, CPU, memory modules per slot, physical disks with health, GPUs, monitors, battery; a hardware change raises an alert.
- **Temperatures** — CPU, motherboard, GPU and NVMe sensors (Linux, Windows, Intel Macs, NVIDIA cards) with every report: current value and trend on the machine page, every sensor in Components, an overheating alert (85 °C by default, `NEXARC_ALERT_TEMP`) and °C thresholds in Monitoring.
- **Patch management** — policies per target (site, OS, machine) with deployment rings, approval (automatic, security only, manual), maintenance windows, categories (security, system, third-party apps through winget, Homebrew or the package manager) and reboot when required. Approve, decline or push any reported update.
- **Script library** — PowerShell, cmd, bash, sh and Python scripts with parameters (passed as `NEXARC_<NAME>` environment variables), run on a machine, a site or the whole fleet, with per-machine results.
- **Monitoring** — services, processes, event logs (Windows and journald), volumes and thresholds (CPU, memory, disk for N minutes); a failing monitor opens an alert that clears itself.
- **Remote managers** — processes (list, kill), services (start, stop, restart) and files (browse, download, upload up to 25 MB, new folder, delete) from the machine page.
- **Reports** — inventory, compliance and patch reports as PDF or CSV.
- **Per-customer access** — limit an account to some sites: it only sees and acts on their machines, alerts, tasks and reports.
- **Alerts** — machine offline, antivirus missing, firewall off, disk not encrypted, security patches pending, disk full; live activity feed (SSE).
- **Built-in consoles** — full-screen VNC (password never leaves the server), out-of-band interfaces (iDRAC, iLO, IPMI, JetKVM…) through a filtering reverse proxy, MeshCentral remote desktop.
- **Remote control through the agent** — screen and terminal of every machine (Windows, macOS, Linux with or without a display) over a connection the agent opens itself: no inbound port on the machines. The agent installs and configures the local screen server. Admin only, with recent re-authentication, every session logged.
- **Power** — shut down, restart, prepare Wake-on-LAN from the machine page; tasks reach the agent instantly; agents update themselves.
- **Redfish power control** (iDRAC, iLO, BMC) and **Wake-on-LAN** through a relay agent on the same segment.
- **Telegram bot** — `/start <machine>` powers a machine on (management card, else Wake-on-LAN), `/stop` and `/restart` ask for a button confirmation, `/status` and `/list` show the fleet. Set `NEXARC_TELEGRAM_TOKEN` (from @BotFather) and `NEXARC_TELEGRAM_CHATS` (authorised chat ids; message the bot once and it answers with yours). Outbound polling only, nothing to open.

## Screenshots

<table>
<tr><td align="center" width="50%"><img src="medias/capture-1.png" alt="Machine details"><br><sub>Machine details</sub></td><td align="center" width="50%"><img src="medias/capture-2.png" alt="Machines and risk"><br><sub>Machines and risk</sub></td></tr>
<tr><td align="center" width="50%"><img src="medias/capture-3.png" alt="Sites"><br><sub>Sites</sub></td><td align="center" width="50%"><img src="medias/capture-4.png" alt="Automations"><br><sub>Automations</sub></td></tr>
</table>

## Quick start

```bash
git clone https://github.com/Nesaris/NexArc && cd NexArc
cp .env.example .env    # set NEXARC_HUB_TOKEN (openssl rand -hex 24)
mkdir -p secrets && openssl rand -base64 32 > secrets/socle_cle && : > secrets/socle_cle_ancienne
sudo chown 10001:10001 secrets/socle_cle secrets/socle_cle_ancienne && sudo chmod 400 secrets/socle_cle secrets/socle_cle_ancienne
docker compose up -d --build
docker compose logs nexarc | grep "Jeton d'installation"   # one-time setup token
```

Open `http://<host>:8090`, paste the setup token and create your account. Or install it from the [Nesaris Hub](https://github.com/Nesaris/Hub) catalog.

Full documentation (configuration, backups, key rotation, reverse proxy, upgrades) is in **[README.fr.md](README.fr.md)**.

## Part of Nesaris Network

NexArc is one of the self-hosted tools of **[Nesaris Network](https://nesaris.github.io)**. Every service shares the same hardened core (accounts, passkeys, TOTP, audit log, encrypted secrets), runs on Node.js 24 with **zero npm dependencies**, and can be installed in one click from the **[Nesaris Hub](https://github.com/Nesaris/Hub)**.

Other projects: [Hub](https://github.com/Nesaris/Hub) · [MapMyLAN](https://github.com/Nesaris/MapMyLAN) · [ProxLab](https://github.com/Nesaris/ProxLab) · [Vigie](https://github.com/Nesaris/Vigie) · [Relay](https://github.com/Nesaris/Relay) · [Nesmail](https://github.com/Nesaris/Nesmail) · [Synapse](https://github.com/Nesaris/Synapse) · [Dialekt](https://github.com/Nesaris/Dialekt)

## Contributing

Issues and pull requests are welcome. If NexArc is useful to you, a ⭐ helps a lot — it's how other people find the project.

## License

[MIT](LICENSE) — made by [CodeX64](https://codexx64.github.io).

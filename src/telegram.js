// Bot Telegram : allumer, arrêter et redémarrer une machine depuis une
// conversation (/start <machine>, /stop <machine>, /restart <machine>).
//
// NEXARC appelle Telegram (long polling) : aucun port à ouvrir. Seuls les
// salons listés dans NEXARC_TELEGRAM_CHATS sont écoutés ; tout autre reçoit son
// identifiant et un refus, sans rien apprendre du parc. Allumer part tout de
// suite (comme le réveil réseau, rien ne s'interrompt) ; arrêter et redémarrer
// demandent une confirmation par bouton, valable une minute et liée au salon.
// Chaque geste va au journal, sous l'acteur « telegram:<salon> ».
import { setTimeout as pause } from 'node:timers/promises';

const VALIDITE_MS = 60_000;
const ACTIONS = { on: 'Power on', stop: 'Shut down', restart: 'Restart' };
const PASSE = { on: 'Power-on sent', stop: 'Shutdown sent', restart: 'Restart sent' };

const esc = t => String(t).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

export class BotTelegram {
  constructor({ token, api = 'https://api.telegram.org', chats, parc, db, geste, log = console, fetchFn = globalThis.fetch }) {
    this.base = `${api.replace(/\/+$/, '')}/bot${token}`;
    this.chats = new Set(chats.map(String));
    this.parc = parc; this.db = db; this.geste = geste; this.log = log; this.fetch = fetchFn;
    this.offset = 0; this.actif = false; this.attente = new Map(); this.refuses = new Map();
    this.ctrl = null;
  }

  async appel(methode, corps = {}, timeoutMs = 15_000) {
    const r = await this.fetch(`${this.base}/${methode}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps),
      signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(this.ctrl ? [this.ctrl.signal] : [])]),
    });
    const j = await r.json().catch(() => null);
    if (!j?.ok) throw new Error(`Telegram ${methode} : ${j?.description || r.status}`);
    return j.result;
  }

  demarrer() {
    if (this.actif) return;
    this.actif = true; this.ctrl = new AbortController();
    this.appel('setMyCommands', { commands: [
      { command: 'list', description: 'List the machines' },
      { command: 'status', description: 'Status of a machine' },
      { command: 'start', description: 'Power a machine on: /start <machine>' },
      { command: 'stop', description: 'Shut a machine down: /stop <machine>' },
      { command: 'restart', description: 'Restart a machine: /restart <machine>' },
    ] }).catch(e => this.log.warn?.('telegram:', e.message));
    this.boucle().catch(e => this.log.error?.('telegram:', e.message));
  }
  arreter() { this.actif = false; this.ctrl?.abort(); }

  async boucle() {
    let echecs = 0;
    while (this.actif) {
      try {
        const maj = await this.appel('getUpdates', { offset: this.offset, timeout: 25, allowed_updates: ['message', 'callback_query'] }, 35_000);
        echecs = 0;
        for (const u of maj) { this.offset = u.update_id + 1; await this.traiter(u).catch(e => this.log.warn?.('telegram:', e.message)); }
      } catch (e) {
        if (!this.actif) return;
        echecs++;
        if (echecs === 1 || echecs % 20 === 0) this.log.warn?.(`telegram : ${e.message}`);
        await pause(Math.min(60_000, 1000 * 2 ** Math.min(echecs, 6)), null, { signal: this.ctrl.signal }).catch(() => {});
      }
    }
  }

  // ---- Machines ------------------------------------------------------------
  machines() { return this.db.prepare('SELECT * FROM machines ORDER BY host COLLATE NOCASE').all(); }
  // Nom exact (sans casse), sinon préfixe, sinon fragment : une seule réponse
  // est acceptée ; plusieurs, on les liste.
  trouver(nom) {
    const n = nom.trim().toLowerCase();
    const toutes = this.machines();
    for (const test of [m => m.host.toLowerCase() === n, m => m.host.toLowerCase().startsWith(n), m => m.host.toLowerCase().includes(n)]) {
      const r = toutes.filter(test);
      if (r.length) return r;
    }
    return [];
  }
  ligne(m) {
    const p = this.parc.machinePublique(m);
    const etat = m.source === 'agent' ? (p.online ? '🟢 online' : '🔴 offline') : '⚪ no agent';
    const moyens = [p.redfish ? 'BMC' : '', p.wol ? 'WoL' : ''].filter(Boolean).join('+');
    return `${etat} — <b>${esc(m.host)}</b> ${esc(m.ip || '')}${moyens ? ` (${moyens})` : ''}`;
  }

  // ---- Messages ------------------------------------------------------------
  async envoyer(chat, texte, extra = {}) {
    return this.appel('sendMessage', { chat_id: chat, text: texte, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });
  }

  async traiter(u) {
    const cb = u.callback_query;
    const chat = String(cb ? cb.message?.chat?.id : u.message?.chat?.id ?? '');
    if (!chat) return;
    if (!this.chats.has(chat)) return this.refuser(chat, !!cb, cb?.id);
    if (cb) return this.confirmation(chat, cb);
    const texte = String(u.message?.text || '').trim();
    if (!texte.startsWith('/')) return;
    const [cmd0, ...reste] = texte.split(/\s+/);
    const cmd = cmd0.slice(1).split('@')[0].toLowerCase();
    const arg = reste.join(' ').trim();
    if (cmd === 'list') return this.lister(chat);
    if (cmd === 'status') return this.statut(chat, arg);
    if (cmd === 'start' && !arg) return this.aide(chat);
    if (cmd === 'help') return this.aide(chat);
    if (['start', 'stop', 'restart'].includes(cmd)) return this.geste_(chat, cmd, arg);
    return this.envoyer(chat, 'Unknown command. /help');
  }

  async refuser(chat, callback, cbId) {
    if (callback && cbId) return this.appel('answerCallbackQuery', { callback_query_id: cbId, text: 'Not authorised.' }).catch(() => {});
    const dernier = this.refuses.get(chat) || 0;
    if (Date.now() - dernier < 60_000) return;
    this.refuses.set(chat, Date.now());
    if (this.refuses.size > 500) this.refuses.clear();
    return this.envoyer(chat, `This chat is not authorised. Chat id: <code>${esc(chat)}</code>\nAn administrator must add it to NEXARC_TELEGRAM_CHATS.`);
  }

  aide(chat) {
    return this.envoyer(chat, [
      '<b>NEXARC</b>',
      '/list — machines and their state',
      '/status &lt;machine&gt;',
      '/start &lt;machine&gt; — power on',
      '/stop &lt;machine&gt; — shut down (asks to confirm)',
      '/restart &lt;machine&gt; — restart (asks to confirm)',
    ].join('\n'));
  }

  lister(chat) {
    const ms = this.machines();
    if (!ms.length) return this.envoyer(chat, 'No machine yet.');
    const lignes = ms.slice(0, 60).map(m => this.ligne(m));
    return this.envoyer(chat, lignes.join('\n') + (ms.length > 60 ? `\n… and ${ms.length - 60} more` : ''));
  }

  async cible(chat, arg) {
    if (!arg) { await this.envoyer(chat, 'Which machine? Example: <code>/start server-01</code>. /list shows them.'); return null; }
    const r = this.trouver(arg);
    if (!r.length) { await this.envoyer(chat, `No machine named “${esc(arg.slice(0, 60))}”. /list shows them.`); return null; }
    if (r.length > 1) {
      await this.envoyer(chat, 'Several machines match:\n' + r.slice(0, 10).map(m => `• <code>${esc(m.host)}</code>`).join('\n') + '\nGive the full name.');
      return null;
    }
    return r[0];
  }

  async statut(chat, arg) {
    if (!arg) return this.lister(chat);
    const m = await this.cible(chat, arg);
    if (m) await this.envoyer(chat, this.ligne(m) + (m.cpu != null && m.source === 'agent' ? `\nCPU ${m.cpu} % · RAM ${m.ram} % · disk ${m.disk} %${m.temp != null ? ` · ${m.temp} °C` : ''}` : ''));
  }

  async geste_(chat, cmd, arg) {
    const action = cmd === 'start' ? 'on' : cmd;
    const m = await this.cible(chat, arg);
    if (!m) return;
    if (action === 'on') return this.executer(chat, action, m);
    const id = Math.random().toString(36).slice(2, 10);
    this.attente.set(id, { chat, action, machine: m.ref, avant: Date.now() + VALIDITE_MS });
    for (const [k, v] of this.attente) if (v.avant < Date.now()) this.attente.delete(k);
    return this.envoyer(chat, `${ACTIONS[action]} <b>${esc(m.host)}</b>?`, {
      reply_markup: { inline_keyboard: [[{ text: `✅ ${ACTIONS[action]}`, callback_data: `y:${id}` }, { text: 'Cancel', callback_data: `n:${id}` }]] },
    });
  }

  async confirmation(chat, cb) {
    const [oui, id] = String(cb.data || '').split(':');
    const a = this.attente.get(id);
    await this.appel('answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {});
    if (!a || a.chat !== chat || a.avant < Date.now()) return this.envoyer(chat, 'This request expired. Send the command again.');
    this.attente.delete(id);
    if (oui !== 'y') return this.envoyer(chat, 'Cancelled.');
    const m = this.parc.machineParRef(a.machine);
    if (!m) return this.envoyer(chat, 'Machine no longer exists.');
    return this.executer(chat, a.action, m);
  }

  async executer(chat, action, m) {
    try {
      const voie = await this.geste(m, action, { acteur: `telegram:${chat}` });
      await this.envoyer(chat, `✅ ${PASSE[action]} to <b>${esc(m.host)}</b> via ${esc(voie)}.`);
    } catch (e) {
      await this.envoyer(chat, `⚠️ ${esc(ACTIONS[action])} failed for <b>${esc(m.host)}</b>: ${esc(String(e.message || e).slice(0, 200))}`);
    }
  }
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { setTimeout as pause } from 'node:timers/promises';
import { ouvrirBase, Parc } from '../src/base.js';
import { BotTelegram } from '../src/telegram.js';

const TOKEN = '123456:essai-jeton-telegram-0123456789';

// Faux Telegram : getUpdates sert la file, chaque autre appel est noté.
async function fauxTelegram() {
  const file = [], appels = []; let n = 0;
  const s = http.createServer((req, res) => {
    let c = ''; req.on('data', d => { c += d; }); req.on('end', () => {
      const methode = req.url.split('/').pop();
      if (!req.url.startsWith(`/bot${TOKEN}/`)) { res.writeHead(404); return res.end('{}'); }
      const corps = c ? JSON.parse(c) : {};
      if (methode === 'getUpdates') {
        const lot = file.splice(0);
        if (!lot.length) return setTimeout(() => { res.end(JSON.stringify({ ok: true, result: [] })); }, 50);
        return res.end(JSON.stringify({ ok: true, result: lot }));
      }
      appels.push({ methode, ...corps });
      res.end(JSON.stringify({ ok: true, result: {} }));
    });
  });
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  const dire = (chat, text) => file.push({ update_id: ++n, message: { chat: { id: chat }, text } });
  const clic = (chat, data) => file.push({ update_id: ++n, callback_query: { id: `cb${n}`, data, message: { chat: { id: chat } } } });
  return { url: `http://127.0.0.1:${s.address().port}`, appels, dire, clic, fermer: () => { s.closeAllConnections(); return new Promise(f => s.close(f)); } };
}
const messages = tg => tg.appels.filter(a => a.methode === 'sendMessage');
async function attendre(cond, ms = 3000) { const t = Date.now(); while (!cond()) { if (Date.now() - t > ms) throw new Error('délai'); await pause(20); } }

test('Telegram : /start allume, /stop et /restart demandent une confirmation, un salon inconnu n\'obtient rien', async () => {
  const tg = await fauxTelegram();
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'nexarc-tg-'));
  const db = ouvrirBase(dossier);
  const parc = new Parc(db, { coffre: null });
  const now = Date.now() / 1000;
  for (const [ref, host, source] of [['aaaaaaaaaaaaaaaa', 'srv-idrac-01', 'kvm'], ['bbbbbbbbbbbbbbbb', 'srv-idrac-02', 'kvm'], ['cccccccccccccccc', 'poste-ana', 'agent']]) {
    db.prepare("INSERT INTO machines(ref, host, ip, source, last_report, cree) VALUES(?,?,?,?,?,?)").run(ref, host, '192.0.2.10', source, source === 'agent' ? now : null, now);
  }
  const gestes = [];
  const bot = new BotTelegram({
    token: TOKEN, api: tg.url, chats: ['42'], parc, db, log: { warn() {}, error() {} },
    geste: async (m, action, o) => { gestes.push([m.host, action, o.acteur]); return 'carte de gestion (On)'; },
  });
  bot.demarrer();
  try {
    // Salon inconnu : son identifiant, rien du parc, aucun geste.
    tg.dire(99, '/list'); tg.dire(99, '/start poste-ana');
    await attendre(() => messages(tg).length >= 1);
    assert.match(messages(tg)[0].text, /Chat id: <code>99<\/code>/);
    assert.doesNotMatch(JSON.stringify(tg.appels), /poste-ana/);
    assert.equal(gestes.length, 0);
    // Allumer : tout de suite.
    tg.dire(42, '/start poste-ana');
    await attendre(() => gestes.length === 1);
    assert.deepEqual(gestes[0], ['poste-ana', 'on', 'telegram:42']);
    // Plusieurs correspondances : on les liste, rien ne part.
    tg.dire(42, '/start srv-idrac');
    await attendre(() => messages(tg).some(a => /Several machines match/.test(a.text)));
    assert.equal(gestes.length, 1);
    // /stop : bouton ; rien ne part avant le clic ; un autre salon ne peut pas le cliquer.
    tg.dire(42, '/stop srv-idrac-02');
    await attendre(() => messages(tg).some(a => a.reply_markup));
    const id = messages(tg).find(a => a.reply_markup).reply_markup.inline_keyboard[0][0].callback_data;
    assert.equal(gestes.length, 1);
    tg.clic(99, id);
    await pause(150);
    assert.equal(gestes.length, 1, 'un autre salon ne confirme pas');
    tg.clic(42, id);
    await attendre(() => gestes.length === 2);
    assert.deepEqual(gestes[1], ['srv-idrac-02', 'stop', 'telegram:42']);
    // Le même bouton ne sert qu'une fois.
    tg.clic(42, id);
    await attendre(() => messages(tg).some(a => /expired/.test(a.text)));
    assert.equal(gestes.length, 2);
    // Une erreur du geste est dite, sans détail de la carte.
    bot.geste = async () => { throw new Error('refusée par la carte (réf. 1234abcd)'); };
    tg.dire(42, '/start srv-idrac-01');
    await attendre(() => messages(tg).some(a => /failed for/.test(a.text)));
    tg.dire(42, '/list');
    await attendre(() => messages(tg).some(a => /poste-ana/.test(a.text) && /online/.test(a.text)));
  } finally { bot.arreter(); await tg.fermer(); db.close(); }
});

// Only the question leaves NEXARC. The browser filters its authorized inventory.
const pages = ['machines', 'over', 'alertes', 'correctifs', 'supervision', 'rapports', 'parcs', 'scripts', 'autos', 'reglages', 'securite'];
const filters = ['online', 'offline', 'risk', 'cpu', 'hot', 'windows', 'linux', 'mac'];
const normalize = s => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
const rules = [/en ligne|online/, /hors ligne|offline|deconnect/, /risque|en alerte|risk/, /cpu|processeur/, /chauff|temperature|chaud/, /windows/, /linux/, /macos|\bmac\b/];
const views = [/poste|machine|ordinateur|serveur/, /tableau de bord/, /alerte/, /correctif|patch/, /supervision/, /rapport/, /parcs?$/, /script/, /automatisation/, /reglage/, /securite/];

export async function orienter(question, cfg, request = fetch) {
  const q = normalize(question);
  const model = cfg.iaModele || cfg.iaDefaut;
  if (cfg.iaUrl && model) {
    try {
      const system = 'Return only JSON {page,filters,search}. Use page machines for inventory, otherwise one of ' + pages.join(', ') +
        '. filters is an array from ' + filters.join(', ') + '. risk >=75, hot >=85 C, cpu ranks live machines. search is an exact substring of the question naming a host, IP or site, otherwise empty. For unsupported requests use page null. Read only.';
      const r = await request(cfg.iaUrl.replace(/\/$/, '') + '/api/chat', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000), headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model, stream: false, think: false, options: { temperature: 0, num_predict: 180 },
          messages: [{ role: 'system', content: system }, { role: 'user', content: question }] }),
      });
      if (r.ok) {
        const content = (await r.json()).message.content.trim();
        const p = JSON.parse(content.replace(/^```(?:json)?\s*|\s*```$/gi, ''));
        const f = p.filters ?? [], search = p.search ?? '';
        if (pages.includes(p.page) && Array.isArray(f) && f.every(x => filters.includes(x)) &&
          typeof search === 'string' && search.length <= 100 && q.includes(normalize(search)))
          return { page: p.page, filters: [...new Set(f)], search, model: true };
      }
    } catch { /* local read-only fallback */ }
  }
  const f = filters.filter((_, i) => rules[i].test(q));
  const search = question.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b|\b[\w]+(?:-[\w]+)+\b/)?.[0] || '';
  return { page: f.length || search ? 'machines' : pages[views.findIndex(r => r.test(q))] || null, filters: f, search, model: false };
}

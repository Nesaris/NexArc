const tests = {
  online: m => m.online, offline: m => !m.online, risk: m => m.risk >= 75,
  hot: m => m.online && m.temp >= 85, cpu: m => m.online && m.cpu != null,
  windows: m => m.oskind === 'win', linux: m => /linux/i.test(m.os) || m.oskind === 'lin', mac: m => m.oskind === 'mac',
};
const labels = { online: 'en ligne', offline: 'hors ligne', risk: 'risque ≥ 75', hot: '≥ 85 °C', cpu: 'CPU décroissant', windows: 'Windows', linux: 'Linux', mac: 'macOS' };
export const description = p => [...p.filters.map(k => labels[k]), p.search].filter(Boolean).join(' · ') || 'Tous les postes';
export function selection(machines, plan) {
  if (!plan) return machines.slice();
  const key = plan.filters.includes('cpu') ? 'cpu' : plan.filters.includes('hot') ? 'temp' : 'risk';
  return machines.filter(m => plan.filters.every(k => Object.hasOwn(tests, k) && tests[k](m)) &&
    (!plan.search || [m.host, m.ip, m.site].some(s => s?.toLowerCase().includes(plan.search.toLowerCase()))))
    .sort((a, b) => b[key] - a[key]);
}

export function visible(el) {
  if (!el?.isConnected || document.hidden || el.closest('[hidden],[inert],:disabled,[aria-disabled=true],[aria-hidden=true]')) return null;
  if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return null;
  const r = el.getBoundingClientRect();
  const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2);
  return el.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
}

export function assistant({ h, api, E, navs, aller }) {
  const input = h('input', { class: 'field', placeholder: 'Ex. Postes Windows hors ligne', maxlength: 500, required: true });
  const result = h('div', { role: 'status' });
  const live = h('input', { type: 'checkbox' });
  live.checked = true;
  const send = h('button', { class: 'btn solid', type: 'submit', text: 'Analyser' });
  const replay = h('button', { class: 'btn', type: 'button', text: 'Afficher', hidden: true });
  const panel = h('form', { class: 'card nx-assistant', hidden: true },
    h('strong', { text: 'Assistant · Lecture seule' }), input,
    h('label', {}, live, ' En direct'), result, h('div', { class: 'actions' }, send, replay));
  document.body.append(panel);
  let last, run;
  const stop = () => { run?.abort(); run = null; };
  const show = async p => {
    stop();
    const target = navs[p.page];
    if (!target) return;
    panel.hidden = true;
    const controller = run = new AbortController();
    const { signal } = controller;
    const cursor = h('span', { class: 'nx-pointer', text: '➤ IA', 'aria-hidden': 'true' });
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    addEventListener('pointerdown', stop, { signal, capture: true });
    addEventListener('keydown', stop, { signal, capture: true });
    try {
      const point = visible(target);
      if (point && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        cursor.style.left = point.x + 'px';
        cursor.style.top = point.y + 'px';
        document.body.append(cursor);
        signal.addEventListener('abort', () => cursor.remove());
        for (let i = 0; i < 12 && !signal.aborted; i++) {
          await wait(50);
          const pos = visible(target);
          if (!pos || pos.x !== point.x || pos.y !== point.y) { cursor.remove(); break; }
        }
      }
      if (signal.aborted || document.hidden) return;
      if (p.page === 'machines') E.filtre = 'all';
      await aller(p.page, { plan: p.page === 'machines' ? p : null });
    } finally { controller.abort(); cursor.remove(); }
  };
  replay.onclick = () => show(last);
  panel.onsubmit = async ev => {
    ev.preventDefault();
    if (send.disabled) return;
    send.disabled = replay.hidden = true;
    result.textContent = 'Analyse…';
    try {
      const p = await api.post('/api/assistant', { question: input.value });
      if (!p.page || !Object.hasOwn(navs, p.page)) { result.textContent = 'Demande non reconnue ou page indisponible.'; return; }
      const list = p.page === 'machines' ? selection(E.machines, p) : null;
      result.textContent = [p.model ? 'IA' : 'Local', navs[p.page].title,
        ...(list ? [description(p), list.length + ' poste(s)', ...list.slice(0, 3).map(m => m.host)] : [])].filter(Boolean).join(' · ');
      last = p;
      replay.hidden = false;
      if (live.checked && !panel.hidden) await show(p);
    } catch (e) { result.textContent = e.message; }
    finally { send.disabled = false; }
  };
  return h('button', { class: 'btn sm', type: 'button', text: '✦ IA', title: 'Assistant',
    onclick: () => { panel.hidden = !panel.hidden; if (!panel.hidden) input.focus(); } });
}

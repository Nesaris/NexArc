import assert from 'node:assert/strict';
import test from 'node:test';
import { orienter } from '../src/assistant.js';
import { selection } from '../web/assistant.js';

const machines = [
  { host: 'pc-1', oskind: 'win', online: false, risk: 90, cpu: 100 },
  { host: 'pc-2', oskind: 'win', online: true, risk: 20, cpu: 10 },
  { host: 'pc-3', oskind: 'lin', online: true, risk: 80, cpu: 80, temp: 86 },
];
test('combine filters and rank current CPU readings only', async () => {
  const hosts = async q => selection(machines, await orienter(q, {})).map(m => m.host);
  assert.deepEqual(await hosts('Windows hors ligne'), ['pc-1']);
  assert.deepEqual(await hosts('CPU'), ['pc-3', 'pc-2']);
  assert.deepEqual(await hosts('qui chauffe ?'), ['pc-3']);
  assert.deepEqual(await hosts('montre pc-3'), ['pc-3']);
});
test('accept a structured model answer and ignore unlisted actions', async () => {
  const ask = content => orienter('CPU', { iaUrl: 'https://example.org', iaModele: 'test' },
    async () => Response.json({ message: { content } }));
  assert.equal((await ask('{"page":"machines","filters":["cpu"]}')).model, true);
  for (const bad of ['{"page":"execute"}', 'not json', '{"page":"machines","filters":["delete"]}'])
    assert.deepEqual(await ask(bad), await orienter('CPU', {}));
});

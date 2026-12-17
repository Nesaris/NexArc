import { test } from 'node:test';
import assert from 'node:assert/strict';
import { differences, sante } from '../src/materiel.js';

const base = () => ({
  cpu_model: 'Intel Core i5-12500', ram_total_gb: 16,
  bios: { version: '1.20.0', date: '2025-03-10' }, board: { vendor: 'Dell Inc.', model: '0X8DXD' },
  memory: [{ slot: 'DIMM A1', size_gb: 16, type: 'DDR4', serial: 'AAAA' }],
  physical_disks: [{ model: 'PC SN740', serial: 'S1', size_gb: 512, health: 'Healthy', wear_pct: 4 }],
  gpus: [{ name: 'Intel UHD Graphics 770' }], monitors: [{ vendor: 'DEL', name: 'DELL P2422H', serial: 'CN1' }],
});

test('matériel : barrette ajoutée, disque remplacé, BIOS mis à jour', () => {
  const a = base(), b = base();
  b.memory.push({ slot: 'DIMM A2', size_gb: 16, type: 'DDR4', serial: 'BBBB' });
  b.ram_total_gb = 32;
  b.physical_disks = [{ model: 'Samsung SSD 990 PRO', serial: 'S2', size_gb: 1024 }];
  b.bios = { version: '1.21.0', date: '2026-11-02' };
  const t = differences(a, b).map(x => `${x.type}|${x.texte}`);
  assert.ok(t.includes('ajout|Barrette mémoire ajoutée : DIMM A2 16 Go DDR4'), t.join('\n'));
  assert.ok(t.includes('ajout|Disque ajouté : Samsung SSD 990 PRO 1.0 To (S2)'));
  assert.ok(t.includes('retrait|Disque retiré : PC SN740 512 Go (S1)'));
  assert.ok(t.includes('change|Mémoire totale : 16 Go → 32 Go'));
  assert.ok(t.includes('change|BIOS : 1.20.0 du 2025-03-10 → 1.21.0 du 2026-11-02'));
  assert.equal(t.length, 5);
});

test('matériel : rien de neuf, premier inventaire détaillé, lecture ratée → aucun changement', () => {
  assert.deepEqual(differences(base(), base()), []);
  assert.deepEqual(differences(null, base()), [], 'premier inventaire');
  const ancien = { cpu_model: 'Intel Core i5-12500', ram_total_gb: 16 };
  assert.deepEqual(differences(ancien, base()), [], 'agent passé à la version détaillée : rien n\'a été « posé »');
  const rate = base(); rate.memory = []; delete rate.monitors;
  assert.deepEqual(differences(base(), rate), [], 'catégorie vide ou absente : échec de lecture, pas un démontage');
  // L'usure qui bouge n'est pas un changement de pièce.
  const use = base(); use.physical_disks[0].wear_pct = 60;
  assert.deepEqual(differences(base(), use), []);
});

test('matériel : santé des disques et de la batterie, seulement si l\'inventaire permet d\'en juger', () => {
  assert.deepEqual(sante(base()), { 'sante-disque': null });
  const mal = base(); mal.physical_disks[0].health = 'Warning';
  assert.match(sante(mal)['sante-disque'], /^Disque en défaut : PC SN740 \(S1\)\.$/);
  const use = base(); use.physical_disks[0].wear_pct = 93;
  assert.equal(sante(use)['sante-disque'], 'Disque usé à 93 % : PC SN740.');
  assert.equal(sante(use, { usureDisquePct: 95 })['sante-disque'], null);
  const portable = { battery: { health_pct: 52, cycles: 610 } };
  assert.equal(sante(portable).batterie, 'Batterie à 52 % de sa capacité d\'origine (610 cycles).');
  assert.equal(sante(portable, { batteriePct: 50 }).batterie, null);
  assert.deepEqual(sante({ physical_disks: [{ model: 'x' }] }), {}, 'disque sans santé lue : pas de règle');
  assert.deepEqual(sante(null), {});
});

import test from 'node:test';
import assert from 'node:assert/strict';

function memoryStorage(seed = {}) {
  const data = { ...seed };
  return {
    getItem: key => (key in data ? data[key] : null),
    setItem: (key, value) => { data[key] = String(value); },
    removeItem: key => { delete data[key]; },
    data
  };
}

async function loadSync(seed) {
  globalThis.localStorage = memoryStorage(seed);
  globalThis.window = globalThis;
  globalThis.EPAY = { apiBase: 'https://helpeo.test' };
  globalThis.EpayErrors = { userFacingError: error => error?.message || 'erreur' };
  globalThis.document = { addEventListener() {} };
  await import(`../web/assets/sync.js?test=${Date.now()}-${Math.random()}`);
  return globalThis.EpaySync;
}

const migrated = { updatedAt: '2026-12-10T08:00:00.000Z', company: { name: 'HELPEO' }, pricing: { fundingMode: 'card', fundingCardPercent: 2 } };
const remoteNewer = { id: 'main', updatedAt: '2026-12-18T18:00:00.000Z', company: { name: 'HELPEO Bureau' }, pricing: { fundingMode: 'sepa' } };
const unsyncedEdit = { updatedAt: '2026-12-17T09:00:00.000Z', company: { name: 'HELPEO Local' }, pricing: { fundingMode: 'card' } };

function mockPull(remote, onPush) {
  globalThis.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    onPush?.(body);
    const pushed = body.changes?.[0];
    const stale = pushed && pushed.mtime <= remote.updatedAt;
    return {
      ok: true, status: 200,
      json: async () => ({
        results: pushed ? [{ coll: 'settings', id: 'main', ok: !stale, rev: stale ? 9 : 10, record: stale ? { coll: 'settings', id: 'main', rev: 9, mtime: remote.updatedAt, data: remote } : undefined }] : [],
        rev: 9,
        more: false,
        changes: stale || !pushed ? [{ coll: 'settings', id: 'main', rev: 9, mtime: remote.updatedAt, deleted: false, data: remote }] : [],
        seqs: {}
      })
    };
  };
}

test('migration locale : le scan date les réglages avec leur updatedAt, pas avec maintenant', async () => {
  const Sync = await loadSync({
    epaySessionV1: JSON.stringify({ token: 't'.repeat(24), device: 'Android' }),
    epaySettingsV1: JSON.stringify(migrated),
    epaySyncV1: JSON.stringify({ lastRev: 4, shadow: { settings: { main: { rev: 4, h: 'old', deleted: false } } }, dirty: {}, lastSync: '2026-12-10T08:00:00.000Z' })
  });
  Sync.changed('settings');
  const pending = JSON.parse(localStorage.getItem('epaySyncV1'));
  assert.equal(pending.dirty['settings/main'].at, migrated.updatedAt);
});

test('conflit multi-appareils : une migration locale plus ancienne ne remplace pas les réglages distants', async () => {
  const Sync = await loadSync({
    epaySessionV1: JSON.stringify({ token: 't'.repeat(24), device: 'Android' }),
    epaySettingsV1: JSON.stringify(migrated),
    epaySyncV1: JSON.stringify({ lastRev: 4, shadow: { settings: { main: { rev: 4, h: 'old', deleted: false } } }, dirty: {}, lastSync: '2026-12-10T08:00:00.000Z' })
  });
  let pushed = null;
  mockPull(remoteNewer, body => { pushed = body; });
  assert.equal(await Sync.syncNow(), true);
  assert.equal(pushed.changes[0].mtime, migrated.updatedAt);
  const stored = JSON.parse(localStorage.getItem('epaySettingsV1'));
  assert.equal(stored.company.name, 'HELPEO Bureau');
  assert.equal(stored.pricing.fundingMode, 'sepa');
});

test('scan de reprise : une modification locale non dirty n’est pas masquée par la migration', async () => {
  const Sync = await loadSync({
    epaySessionV1: JSON.stringify({ token: 't'.repeat(24), device: 'Android' }),
    epaySettingsV1: JSON.stringify(unsyncedEdit),
    epaySyncV1: JSON.stringify({ lastRev: 4, shadow: { settings: { main: { rev: 4, h: 'old', deleted: false } } }, dirty: {}, lastSync: '2026-12-10T08:00:00.000Z' })
  });
  Sync.changed('settings');
  const pending = JSON.parse(localStorage.getItem('epaySyncV1'));
  assert.ok(pending.dirty['settings/main']);
  assert.equal(pending.dirty['settings/main'].at, unsyncedEdit.updatedAt);
});

test('réglages sans updatedAt : le scan date à 0, pas à maintenant', async () => {
  const imported = { company: { name: 'HELPEO Import' }, pricing: { fundingMode: 'card', fundingCardPercent: 2 } };
  const Sync = await loadSync({
    epaySessionV1: JSON.stringify({ token: 't'.repeat(24), device: 'Android' }),
    epaySettingsV1: JSON.stringify(imported),
    epaySyncV1: JSON.stringify({ lastRev: 4, shadow: { settings: { main: { rev: 4, h: 'old', deleted: false } } }, dirty: {}, lastSync: '2026-12-10T08:00:00.000Z' })
  });
  const before = Date.now();
  Sync.changed('settings');
  const pending = JSON.parse(localStorage.getItem('epaySyncV1'));
  assert.equal(pending.dirty['settings/main'].at, 0);
  assert.notEqual(pending.dirty['settings/main'].at, new Date(before).toISOString());
});

test('conflit : des réglages importés sans horodatage ne remplacent pas une copie distante plus récente', async () => {
  const imported = { company: { name: 'HELPEO Import' }, pricing: { fundingMode: 'card' } };
  const Sync = await loadSync({
    epaySessionV1: JSON.stringify({ token: 't'.repeat(24), device: 'Android' }),
    epaySettingsV1: JSON.stringify(imported),
    epaySyncV1: JSON.stringify({ lastRev: 4, shadow: { settings: { main: { rev: 4, h: 'old', deleted: false } } }, dirty: {}, lastSync: '2026-12-10T08:00:00.000Z' })
  });
  let pushed = null;
  mockPull(remoteNewer, body => { pushed = body; });
  assert.equal(await Sync.syncNow(), true);
  assert.ok(pushed.changes[0].mtime === 0 || pushed.changes[0].mtime === '1970-01-01T00:00:00.000Z');
  const stored = JSON.parse(localStorage.getItem('epaySettingsV1'));
  assert.equal(stored.company.name, 'HELPEO Bureau');
  assert.equal(stored.pricing.fundingMode, 'sepa');
});

test('réglages déjà dirty : la migration conserve l’horodatage de la modification en attente', async () => {
  const Sync = await loadSync({
    epaySessionV1: JSON.stringify({ token: 't'.repeat(24), device: 'Android' }),
    epaySettingsV1: JSON.stringify(unsyncedEdit),
    epaySyncV1: JSON.stringify({
      lastRev: 4,
      shadow: { settings: { main: { rev: 4, h: 'old', deleted: false } } },
      dirty: { 'settings/main': { h: 'edited', at: unsyncedEdit.updatedAt } },
      lastSync: '2026-12-10T08:00:00.000Z'
    })
  });
  localStorage.setItem('epaySettingsV1', JSON.stringify({ ...unsyncedEdit, pricing: { fundingMode: 'card', fundingCardPercent: 2 } }));
  Sync.changed('settings');
  const pending = JSON.parse(localStorage.getItem('epaySyncV1'));
  assert.equal(pending.dirty['settings/main'].at, unsyncedEdit.updatedAt);
});

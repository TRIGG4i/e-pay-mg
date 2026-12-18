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

const legacy = { updatedAt: '2026-12-10T08:00:00.000Z', company: { name: 'HELPEO' }, pricing: { bankCurrencyFeePercent: 4.45 } };
const migrated = { updatedAt: '2026-12-10T08:00:00.000Z', company: { name: 'HELPEO' }, pricing: { fundingMode: 'card', fundingCardPercent: 2 } };
const remoteNewer = { id: 'main', updatedAt: '2026-12-18T18:00:00.000Z', company: { name: 'HELPEO Bureau' }, pricing: { fundingMode: 'sepa' } };

test('migration locale : settle n’envoie pas les réglages migrés comme une modification récente', async () => {
  const Sync = await loadSync({
    epaySessionV1: JSON.stringify({ token: 't'.repeat(24), device: 'Android' }),
    epaySettingsV1: JSON.stringify(legacy),
    epaySyncV1: JSON.stringify({ lastRev: 4, shadow: { settings: { main: { rev: 4, h: 'old', deleted: false } } }, dirty: {}, lastSync: '2026-12-10T08:00:00.000Z' })
  });
  localStorage.setItem('epaySettingsV1', JSON.stringify(migrated));
  Sync.settle('settings');
  // Relu après settle : le scan de syncNow ne doit plus voir d'écart.
  assert.equal(Sync.dirty('settings'), false);
  const pending = JSON.parse(localStorage.getItem('epaySyncV1'));
  assert.equal(Object.keys(pending.dirty).length, 0);
});

test('conflit multi-appareils : des réglages distants plus récents remplacent la migration locale non dirty', async () => {
  const Sync = await loadSync({
    epaySessionV1: JSON.stringify({ token: 't'.repeat(24), device: 'Android' }),
    epaySettingsV1: JSON.stringify(migrated),
    epaySyncV1: JSON.stringify({ lastRev: 4, shadow: { settings: { main: { rev: 4, h: 'old', deleted: false } } }, dirty: {}, lastSync: '2026-12-10T08:00:00.000Z' })
  });
  Sync.settle('settings');
  let pushed = null;
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    pushed = body;
    return {
      ok: true, status: 200,
      json: async () => ({
        results: [],
        rev: 9,
        more: false,
        changes: [{ coll: 'settings', id: 'main', rev: 9, mtime: remoteNewer.updatedAt, deleted: false, data: remoteNewer }],
        seqs: {}
      })
    };
  };
  const ok = await Sync.syncNow();
  assert.equal(ok, true);
  assert.equal(pushed.changes.length, 0);
  const stored = JSON.parse(localStorage.getItem('epaySettingsV1'));
  assert.equal(stored.company.name, 'HELPEO Bureau');
  assert.equal(stored.pricing.fundingMode, 'sepa');
  assert.equal(stored.updatedAt, remoteNewer.updatedAt);
});

test('sans settle : une migration locale serait marquée dirty avant le pull', async () => {
  const Sync = await loadSync({
    epaySessionV1: JSON.stringify({ token: 't'.repeat(24), device: 'Android' }),
    epaySettingsV1: JSON.stringify(legacy),
    epaySyncV1: JSON.stringify({ lastRev: 4, shadow: { settings: { main: { rev: 4, h: 'old', deleted: false } } }, dirty: {}, lastSync: '2026-12-10T08:00:00.000Z' })
  });
  localStorage.setItem('epaySettingsV1', JSON.stringify({ ...migrated, updatedAt: '2026-12-18T21:00:00.000Z' }));
  Sync.changed('settings');
  assert.equal(Sync.dirty('settings'), true);
});

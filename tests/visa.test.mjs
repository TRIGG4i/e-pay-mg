import test from 'node:test';
import assert from 'node:assert/strict';
import { browserJson, extractVisaBaseRate, extractVisaRate, extractVisaReceiveRate, makeBaseRates, sourceChangeLine } from '../server/lib/visa.mjs';

// Extrait d'une vraie réponse /cmsapi/fx/rates (fee=0), 23/10/2026.
const sample = { originalValues: { fxRateVisa: '4583.63', asOfDate: 1792713600, toAmountWithAdditionalFee: '4583.63' }, conversionAmountValue: '1', fxRateWithAdditionalFee: '4583.63' };

test('le taux Visa de base vient de fxRateVisa', () => {
  const { value, asOf } = extractVisaBaseRate(sample);
  assert.equal(value, 4583.63);
  assert.equal(asOf, 1792713600);
});

test('frais bancaires : même formule que Visa (taux × (1 + frais/100))', () => {
  const base = extractVisaBaseRate(sample).value;
  assert.equal(Math.round(base * 1.04 * 100) / 100, 4766.98); // client, 4 %
  assert.equal(Math.round(base * 1.035 * 100) / 100, 4744.06); // coût réel, 3,5 %
});

test('repli générique si fxRateVisa est absent', () => {
  assert.equal(extractVisaBaseRate({ fxRateWithAdditionalFee: '4766.98' }).value, 4766.98);
  assert.throws(() => extractVisaRate({ foo: 'bar' }));
});

test('réception : Visa donne la devise pour 1 MGA, on garde des MGA pour 1 EUR', () => {
  // Vraie réponse du 25/10/2026, fromCurr=EUR&toCurr=MGA : 1 MGA = 0,0001950345 EUR.
  const { value, asOf } = extractVisaReceiveRate({ originalValues: { fxRateVisa: '0.0001950345', asOfDate: 1792886400 } });
  assert.equal(Math.round(value * 100) / 100, 5127.3);
  assert.equal(asOf, 1792886400);
  assert.equal(Math.round(value / 1.04 * 100) / 100, 4930.09); // calculateur VISA avec 4 % de frais
  assert.throws(() => extractVisaReceiveRate({ originalValues: { fxRateVisa: '5150.21' } }));
});

// Faux onglet : chaque domaine répond selon `plan` (json, 404, défi Cloudflare puis json, ou erreur réseau).
const response = (url, status, type, body, headers = {}) => ({
  url: () => url, ok: () => status >= 200 && status < 300,
  headers: () => ({ 'content-type': type, ...headers }), json: async () => body
});
const fakePage = (plan) => {
  const visited = [];
  return {
    visited,
    async goto(url) {
      visited.push(new URL(url).origin);
      const step = plan[new URL(url).origin];
      if (step === 'json') return response(url, 200, 'application/json', { from: new URL(url).origin });
      if (step === 'defi') return response(url, 403, 'text/html', null, { 'cf-mitigated': 'challenge' });
      if (step === 'reseau') throw new Error('net::ERR_TIMED_OUT');
      return response(url, 404, 'text/html', null);
    },
    async waitForResponse(predicate) {
      const origin = visited.at(-1), url = `${origin}/cmsapi/fx/rates?x=1`;
      const r = response(url, 200, 'application/json', { from: origin, apresDefi: true });
      if (!predicate(r)) throw new Error('attente sans réponse');
      return r;
    }
  };
};
const D = ['https://a.test', 'https://b.test', 'https://c.test'];

test('navigateur : l\'URL de l\'API est ouverte directement, premier domaine qui répond en JSON', async () => {
  const page = fakePage({ 'https://a.test': 'json' });
  assert.deepEqual(await browserJson(page, 'q=1', D), { from: 'https://a.test' });
  assert.deepEqual(page.visited, ['https://a.test']);
});

test('navigateur : 404 ou erreur réseau, domaine suivant', async () => {
  const page = fakePage({ 'https://a.test': '404', 'https://b.test': 'reseau', 'https://c.test': 'json' });
  assert.deepEqual(await browserJson(page, 'q=1', D), { from: 'https://c.test' });
  assert.deepEqual(page.visited, D);
});

test('navigateur : défi Cloudflare, on attend le JSON rechargé par le navigateur', async () => {
  const page = fakePage({ 'https://a.test': 'defi' });
  assert.deepEqual(await browserJson(page, 'q=1', D), { from: 'https://a.test', apresDefi: true });
});

test('navigateur : aucun domaine ne répond, null', async () => {
  assert.equal(await browserJson(fakePage({}), 'q=1', D), null);
});

// Journal des changements de source : une ligne datée quand la source change, rien sinon.
const visa = { source: 'visa', rates: { USD: { value: 4621.04 }, EUR: { value: 5035.5423 } }, receive: { USD: { value: 4621.04 }, EUR: { value: 4996.2711 } } };
const market = { source: 'market', rates: { USD: { value: 4605.84 }, EUR: { value: 5011.4949 } }, receive: { USD: { value: 4605.84 }, EUR: { value: 5011.4949 } } };
const AT = new Date('2026-12-10T18:00:00.000Z');

test('journal : ligne explicite et datée à chaque changement de source, avec la base EUR', () => {
  assert.equal(sourceChangeLine('visa', market, AT),
    '[2026-12-10T18:00:00.000Z] Taux : source visa → market, base EUR achat 5011.49 MGA, réception 5011.49 MGA');
  assert.equal(sourceChangeLine('market', visa, AT),
    '[2026-12-10T18:00:00.000Z] Taux : source market → visa, base EUR achat 5035.54 MGA, réception 4996.27 MGA');
  assert.equal(sourceChangeLine(null, visa, AT),
    '[2026-12-10T18:00:00.000Z] Taux : source visa (premier chargement depuis le démarrage), base EUR achat 5035.54 MGA, réception 4996.27 MGA');
  assert.match(sourceChangeLine('visa', { source: 'market', rates: { USD: { value: 4605.84 } } }, AT), /achat indisponible, réception indisponible$/);
});

test('journal : aucune ligne quand la source ne change pas ou sans taux obtenu', () => {
  assert.equal(sourceChangeLine('visa', visa, AT), null);
  assert.equal(sourceChangeLine('market', market, AT), null);
  assert.equal(sourceChangeLine('visa', null, AT), null);
});

test('journal : rechargements successifs, une ligne par changement de source seulement', async () => {
  const sequence = [visa, visa, market, market, null, market, visa, visa];
  const lines = [];
  let clock = AT.getTime(), loads = 0;
  const getBaseRates = makeBaseRates(async () => sequence[loads++], line => lines.push(line), () => clock);
  for (let i = 0; i < sequence.length; i++) { clock += 60 * 1000; await getBaseRates({ force: true }); }
  assert.equal(loads, sequence.length);
  assert.deepEqual(lines.map(l => l.replace(/^\[[^\]]+\] /, '').replace(/,.*/, '')), [
    'Taux : source visa (premier chargement depuis le démarrage)',
    'Taux : source visa → market',
    'Taux : source market → visa'
  ]);
  assert.match(lines[1], /^\[2026-12-10T18:03:00\.000Z\] /);
  // Taux en cache encore valide : pas de rechargement, donc pas de ligne.
  clock += 60 * 1000;
  assert.equal((await getBaseRates()).source, 'visa');
  assert.equal(loads, sequence.length);
  assert.equal(lines.length, 3);
});

test('journal : un échec complet (aucun taux) garde le cache et n\'écrit rien', async () => {
  const lines = [];
  let n = 0;
  const getBaseRates = makeBaseRates(async () => [market, null][n++], line => lines.push(line), () => AT.getTime());
  await getBaseRates({ force: true });
  assert.equal((await getBaseRates({ force: true })).source, 'market');
  assert.equal(lines.length, 1);
});

test('chargement : une exception conserve le cache et journalise l’échec', async () => {
  const lines = [];
  let n = 0;
  const getBaseRates = makeBaseRates(async () => {
    if (n++) throw new Error('Visa timeout');
    return visa;
  }, line => lines.push(line), () => AT.getTime());
  assert.equal((await getBaseRates({ force: true })).source, 'visa');
  assert.equal((await getBaseRates({ force: true })).source, 'visa');
  assert.equal(lines.length, 2);
  assert.match(lines[1], /échec du chargement/);
  assert.match(lines[1], /Visa timeout/);
});

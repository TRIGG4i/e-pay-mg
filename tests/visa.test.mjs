import test from 'node:test';
import assert from 'node:assert/strict';
import { browserJson, extractVisaBaseRate, extractVisaRate, extractVisaReceiveRate } from '../server/lib/visa.mjs';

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

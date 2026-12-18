import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';

await import('../web/assets/pricing.js');

const web = new URL('../web/', import.meta.url);
const read = (path) => readFileSync(new URL(path, web), 'utf8');
const html = read('index.html');
const scripts = readdirSync(new URL('assets/', web)).filter(f => f.endsWith('.js')).map(f => `assets/${f}`);

test('le même numéro de build pour la page et le service worker', () => {
  const build = /const BUILD = '([^']+)'/.exec(read('config.js'))?.[1];
  assert.ok(build);
  assert.match(read('sw.js'), new RegExp(build));
});

test('toutes les ressources locales référencées existent, et chaque script est chargé', () => {
  const refs = new Set();
  for (const m of html.matchAll(/(?:href|src)="((?:assets\/|manifest)[^"?#]+)/g)) refs.add(m[1]);
  const loaded = [...read('assets/app.js').matchAll(/'(assets\/[^']+)'/g)].map(m => m[1]);
  for (const f of loaded) refs.add(f);
  for (const icon of JSON.parse(read('manifest.webmanifest')).icons || []) refs.add(icon.src);
  for (const ref of refs) assert.ok(existsSync(new URL(ref, web)), `manquant : ${ref}`);
  for (const f of scripts.filter(f => f !== 'assets/app.js')) assert.ok(loaded.includes(f), `${f} n’est pas chargé par app.js`);
});

test('chaque identifiant utilisé par les scripts existe dans la page', () => {
  const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map(m => m[1]));
  // Créés par script (fiche opération, infobulle du graphique).
  for (const f of scripts) for (const m of read(f).matchAll(/id="([A-Za-z][\w-]*)"/g)) ids.add(m[1]);
  ids.add('themeToggle');
  for (const f of scripts) {
    for (const m of read(f).matchAll(/(?:\bel|\$|getElementById|openSheet|closeSheet)\(['"]([A-Za-z][\w-]*)['"]\)/g)) assert.ok(ids.has(m[1]), `#${m[1]} (${f}) absent de index.html`);
  }
});

test('chaque vue appelée par setView ou data-view existe', () => {
  const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map(m => m[1]));
  const views = new Set([...html.matchAll(/data-view="([a-z]+)"/g)].map(m => m[1]));
  for (const f of scripts) for (const m of read(f).matchAll(/setView\(['"]([a-z]+)['"]\)/g)) views.add(m[1]);
  for (const v of views) assert.ok(ids.has(`${v}View`), `vue #${v}View absente`);
});

test('le navigateur n’appelle jamais VISA directement (bloqué par CORS) : taux via le serveur HELPEO', () => {
  for (const f of ['index.html', 'config.js', ...scripts]) assert.ok(!/visa\.com|visa\.fr|corsproxy|allorigins/.test(read(f)), f);
  assert.match(read('assets/app-core.js'), /\/api\/rates/);
});

test('aucune mention de paiement ni de transfert dans ce que voit le client', () => {
  const visible = [html, read('manifest.webmanifest'), read('assets/export-image.js')].join('\n').replace(/<script[\s\S]*?<\/script>/g, '');
  for (const word of [/paiement/i, /transfert/i, /\bpayer\b/i, /envois? d/i]) assert.ok(!word.test(visible), `${word} encore présent`);
  const core = read('assets/app-core.js');
  for (const k of ['slogan', 'legal', 'quoteNote']) {
    const v = new RegExp(`${k}: '([^']+)'`).exec(core)?.[1] || '';
    assert.ok(v && !/paiement|transfert|payer/i.test(v), `${k} : ${v}`);
  }
});

// Réception : pas de frais divers, une seule ligne « Commission HELPEO » (arrondi du montant remis compris).
const feeRowsFrom = core => new Function('isInReceipt', 'fmtMGA', 'fmtNumber', `${/function feeRows\([\s\S]*?\n}\n/.exec(core)[0]}; return feeRows;`)(
  q => q.doc === 'receipt' && q.flow === 'in', v => `${Math.round(v)} MGA`, v => String(v));
test('reçu de réception : une seule ligne de frais, la commission HELPEO, arrondi compris', () => {
  const feeRows = feeRowsFrom(read('assets/app-core.js'));
  const recu = feeRows({ doc: 'receipt', flow: 'in', commissionMGA: 110342, otherFeesMGA: 11, commissionPercent: 2.99 });
  assert.deepEqual(recu, [{ label: 'Commission HELPEO', detail: '2.99 %', value: '110353 MGA' }]);
  // Ancien reçu de réception sans le détail : toute la marge, sous le même nom.
  assert.deepEqual(feeRows({ doc: 'receipt', flow: 'in', serviceFeesMGA: 110353 }).map(r => [r.label, r.value]), [['Commission HELPEO', '110353 MGA']]);
  // Envoi : frais divers et commission, inchangé.
  assert.deepEqual(feeRows({ commissionMGA: 156585, otherFeesMGA: 414453, commissionPercent: 2.99 }, 'Banque').map(r => r.label), ['Frais divers', 'Commission HELPEO']);
});
test('carte réception : taux appliqué et commission HELPEO, sans frais divers', () => {
  const start = html.indexOf('id="inCard"'), card = html.slice(start, html.indexOf('</section>', start));
  assert.doesNotMatch(card, /Frais divers/);
  assert.match(card, /Commission HELPEO/);
});

test('devis et opérations : le mode TransferGo est enregistré et réutilisé au recalcul', () => {
  const core = read('assets/app-core.js'), ops = read('assets/operations.js');
  assert.match(core, /q\.fundingMode === 'sepa' \|\| q\.fundingMode === 'card'/);
  assert.doesNotMatch(core, /fundingMode: fundingOf\(q\)/);
  assert.match(core, /fundingMode: funding/);
  assert.match(core, /quoteFigures\(q\.amount, q\.currency, q\.transferType, fundingOf\(q\)\)/);
  assert.match(core, /EpayQuoteFunding\.beginQuoteEdit/);
  assert.doesNotMatch(core, /editQuoteCalc[\s\S]{0,400}localStorage\.setItem\('epayFundingMode'/);
  assert.match(ops, /fundingMode: q\.fundingMode === 'sepa' \? 'sepa' : 'card'/);
  assert.match(ops, /calcClient\(Number\(o\.amount\) \|\| 0, o\.currency, o\.transferType, mode\)/);
  assert.equal(EpayPricing.normalizeFundingMode('sepa'), 'sepa');
  assert.equal(EpayPricing.normalizeFundingMode(undefined), 'card');
  assert.equal(EpayPricing.normalizeFundingMode('wise'), 'card');
});

test('calculateur : choix TransferGo carte ou virement SEPA, sans ancien 4,45 %', () => {
  assert.match(html, /data-funding-mode="card"/);
  assert.match(html, /data-funding-mode="sepa"/);
  assert.match(html, /Carte/);
  assert.match(html, /Virement SEPA/);
  assert.doesNotMatch(html, /4,45|4\.45|Wise/);
  const settings = read('assets/settings.js') + read('assets/settings-core.js');
  assert.match(settings, /Carte \/ Apple Pay \/ Google Pay/);
  assert.match(settings, /Virement SEPA/);
  assert.doesNotMatch(read('assets/pricing.js'), /bankCurrencyFeePercent:\s*4\.45/);
});

test('erreurs visibles : plus de message brut du navigateur ni de code HTTP', () => {
  const core = read('assets/app-core.js'), sync = read('assets/sync.js'), settings = read('assets/settings.js');
  assert.match(core, /EpayErrors\.userFacingError/);
  assert.doesNotMatch(core, /e\.message \|\| 'réseau'/);
  assert.doesNotMatch(core, /serveur \$\{res\.status\}/);
  assert.match(sync, /EpayErrors\.userFacingError/);
  assert.doesNotMatch(sync, /erreur \$\{res\.status\}/);
  assert.match(settings, /EpayErrors\.userFacingError/);
  assert.match(html, /Un problème est survenu/);
  assert.doesNotMatch(html, /Erreur de l’app : \$\{m\}/);
});

test('Copier (devis et carte réception) : une image dans le presse-papiers, le texte en secours', () => {
  const core = read('assets/app-core.js'), exp = read('assets/export-image.js');
  assert.match(exp, /new ClipboardItem\(\{\s*'image\/png'/);
  assert.match(exp, /copyDoc/);
  const handler = core.slice(core.indexOf("$('copyReceive')"), core.indexOf("$('copyReceive')") + 400);
  assert.match(handler, /copyImageOrText\(/);
  assert.match(core, /async function copyCurrentQuote\(\)[\s\S]*?copyImageOrText\(/);
});

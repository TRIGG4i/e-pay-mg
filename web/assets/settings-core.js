// Réglages : valeurs d'origine, fusion du stockage et migration des anciennes valeurs.
// Sans DOM : partagé par settings.js et les tests.
(function (root) {
  'use strict';
  const clone = o => JSON.parse(JSON.stringify(o));
  const LEGACY = {
    receive: { receiveVisaFeePercent: [4] },
    pricing: { bankCurrencyFeePercent: [4.45] },
    company: { name: ['E-Pay MG'], slogan: ['Paiements en devise', 'On vous aide à régler ça'] },
    docs: { quotePrefix: ['EP'], quoteNote: ['Le total correspond au montant converti augmenté des frais de service et de traitement applicables.'] }
  };

  function makeDefaults(D, office, docs) {
    return {
      company: { name: office.name, slogan: office.slogan, phone: '', email: '', address: '', nif: '', stat: '', legal: office.legal },
      payment: { mvola: '', orange: '', airtel: '', bankHolder: '', bankName: '', rib: '' },
      docs: { quotePrefix: docs.prefixes.quote, operationPrefix: docs.prefixes.operation, receiptPrefix: docs.prefixes.receipt, quoteValidityDays: docs.quoteValidityDays, quoteNote: docs.quoteNote, receiptNote: docs.receiptNote },
      pricing: {
        t1max: D.tiers[0].below, t1: D.tiers[0].percent, t2max: D.tiers[1].below, t2: D.tiers[1].percent, t3: D.tiers[2].percent,
        clientVisaFeePercent: D.clientVisaFeePercent, fundingCardPercent: D.fundingCardPercent,
        fundingCardFixedEUR: D.fundingCardFixedEUR, cardFeePercent: D.cardFeePercent,
        fixedVisaFeeMGA: D.fixedVisaFeeMGA, cashWithdrawalMaxMGA: D.cashWithdrawalMaxMGA, cashFreeFromMGA: D.cashFreeFromMGA, roundTo: D.roundTo
      },
      receive: { receiveVisaFeePercent: D.receiveVisaFeePercent, receiveRoundTo: D.receiveRoundTo },
      costs: { ownerVisaFeePercent: D.ownerVisaFeePercent, rechargeFeePercent: D.rechargeFeePercent, ownerFixedFeeMGA: D.ownerFixedFeeMGA, ownerCardLimitMGA: D.ownerCardLimitMGA, debitMode: 'foreign' },
      rates: { eur: 0, usd: 0, eurIn: 0, usdIn: 0 },
      messages: {
        quote: 'Bonjour {client}, voici votre devis {entreprise} :',
        status: 'Bonjour {client}, votre opération {operation} ({montant}) : {statut}.{reference}\n{entreprise}',
        reminder: 'Bonjour {client}, petit rappel : il reste {reste} à régler pour l’opération {operation} ({montant}). Merci !\n{entreprise}',
        receipt: 'Bonjour {client}, voici le reçu de votre opération {operation} :'
      }
    };
  }

  // Ancien format helpeo12 : le 2 % était la valeur d'origine, avec un mode de recharge.
  function helpeo12Pricing(stored) {
    const p = stored?.pricing;
    return Boolean(p && (p.fundingMode !== undefined || p.fundingSepaFixedEUR !== undefined));
  }

  function merged(stored, defaults) {
    const out = clone(defaults);
    const legacyCard = helpeo12Pricing(stored);
    for (const [sec, fields] of Object.entries(out)) for (const k of Object.keys(fields)) {
      const v = stored?.[sec]?.[k];
      if (v === undefined || v === null || LEGACY[sec]?.[k]?.includes(v) || LEGACY[sec]?.[k]?.includes(Number(v))) continue;
      if (legacyCard && sec === 'pricing' && k === 'fundingCardPercent' && Number(v) === 2) continue;
      out[sec][k] = typeof fields[k] === 'number' ? (Number.isFinite(Number(v)) ? Number(v) : fields[k]) : String(v);
    }
    return out;
  }

  function knownSnapshot(value, defaults) {
    const out = {};
    for (const [sec, fields] of Object.entries(defaults)) {
      out[sec] = {};
      for (const k of Object.keys(fields)) out[sec][k] = value?.[sec]?.[k];
    }
    return out;
  }

  // Réécrit le stockage si une ancienne valeur d'origine (4 %, 4,45 %, E-Pay MG) a été remplacée.
  // Les réglages helpeo12 (fundingMode, 2 %) sont seulement normalisés en mémoire : les réécrire
  // ferait osciller un appareil encore en helpeo12, qui remet fundingMode dès qu'il manque.
  // Réécriture locale d'une migration : on garde l'horodatage déjà synchronisé, pour ne pas
  // faire passer d'anciens réglages pour une modification plus récente qu'un autre appareil.
  function migratedRecord(stored, next) {
    const stamp = stored && typeof stored.updatedAt === 'string' ? stored.updatedAt : '';
    return stamp ? { ...next, updatedAt: stamp } : { ...next };
  }

  function needsRewrite(stored, next, defaults) {
    if (!stored || typeof stored !== 'object') return false;
    // helpeo12 : lecture seule en mémoire, pas de réécriture ni d'envoi tant que l'utilisateur n'enregistre pas.
    if (helpeo12Pricing(stored)) return false;
    if (stored.pricing && stored.pricing.bankCurrencyFeePercent !== undefined) return true;
    if (LEGACY.receive.receiveVisaFeePercent.includes(stored.receive?.receiveVisaFeePercent)) return true;
    if (LEGACY.company.name.includes(stored.company?.name) || LEGACY.company.slogan.includes(stored.company?.slogan)) return true;
    try { return JSON.stringify(knownSnapshot(stored, defaults)) !== JSON.stringify(knownSnapshot(next, defaults)); } catch { return true; }
  }

  const api = { LEGACY, makeDefaults, merged, needsRewrite, migratedRecord, helpeo12Pricing };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.EpaySettingsCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

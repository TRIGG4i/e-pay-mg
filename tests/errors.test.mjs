import test from 'node:test';
import assert from 'node:assert/strict';

await import('../web/assets/errors.js');
const E = globalThis.EpayErrors;

test('erreurs réseau et délai : messages français, sans texte technique', () => {
  assert.equal(E.userFacingError({ name: 'AbortError', message: 'The operation was aborted' }), 'Le serveur met trop de temps à répondre. Réessaie.');
  assert.equal(E.userFacingError(new TypeError('Failed to fetch')), 'Pas de connexion. Vérifie le réseau, puis réessaie.');
  assert.equal(E.userFacingError({ message: 'NetworkError when attempting to fetch resource.' }), 'Pas de connexion. Vérifie le réseau, puis réessaie.');
  assert.equal(E.userFacingError({ message: 'Load failed' }), 'Pas de connexion. Vérifie le réseau, puis réessaie.');
});

test('codes HTTP et messages bruts : jamais affichés tels quels', () => {
  for (const raw of ['erreur 500', 'serveur 503', 'HTTP 404', 'JSON invalide', 'TypeError: Cannot read properties of undefined', '    at refreshVisa (app-core.js:104)']) {
    const shown = E.userFacingError({ message: raw }, 'Une erreur est survenue. Réessaie.');
    assert.equal(shown, 'Une erreur est survenue. Réessaie.', raw);
    assert.doesNotMatch(shown, /500|503|404|JSON|TypeError|app-core/);
  }
});

test('messages déjà destinés à l’utilisateur : conservés', () => {
  assert.equal(E.userFacingError({ message: 'Indique le mot de passe.' }), 'Indique le mot de passe.');
  assert.equal(E.userFacingError({ message: 'Session expirée : reconnecte-toi dans Réglages.' }), 'Session expirée : reconnecte-toi dans Réglages.');
  assert.equal(E.userFacingError({ message: 'Taux VISA indisponibles pour le moment.' }), 'Taux VISA indisponibles pour le moment.');
  assert.equal(E.userFacingError({ message: 'Appareil introuvable.' }), 'Appareil introuvable.');
  assert.equal(E.userFacingError({ message: 'Collection inconnue.' }), 'Collection inconnue.');
  assert.equal(E.userFacingError({ message: 'Mot de passe incorrect.' }), 'Mot de passe incorrect.');
});

test('repli : message vide ou anglais générique', () => {
  assert.equal(E.userFacingError(null, 'Réessaie dans un instant.'), 'Réessaie dans un instant.');
  assert.equal(E.userFacingError({ message: 'Internal Server Error' }, 'Le serveur HELPEO est indisponible. Réessaie.'), 'Le serveur HELPEO est indisponible. Réessaie.');
});

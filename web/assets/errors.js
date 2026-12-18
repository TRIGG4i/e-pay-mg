// Messages d'erreur destinés à l'utilisateur : français simple, sans code HTTP ni texte du navigateur.
// Le détail technique reste dans la console.
(function (root) {
  'use strict';
  const TECHNICAL = /failed to fetch|networkerror|load failed|network request failed|err_network|econnrefused|etimedout|aborterror|internal server error|json invalide|erreur \d{3}|serveur \d{3}|http \d{3}|typeerror|referenceerror|syntaxerror|cannot read|undefined is not|at\s+\S+\s+\(/i;
  const ENGLISH = /\b(failed|failure|error|exception|undefined|cannot|network|timeout|invalid json)\b/i;
  const USER_TEXT = /^[\p{L}0-9][\p{L}0-9\s'’.,:;!?()«»\-–—%€+/]*$/u;

  function rawMessage(error) {
    if (error == null) return '';
    if (typeof error === 'string') return error;
    return String(error.message || error.reason || '');
  }

  function userFacingError(error, fallback = 'Une erreur est survenue. Réessaie.') {
    const name = error && typeof error === 'object' ? String(error.name || '') : '';
    const raw = rawMessage(error).trim();
    if (name === 'AbortError' || /délai dépassé|trop lent|aborted/i.test(raw)) return 'Le serveur met trop de temps à répondre. Réessaie.';
    if (TECHNICAL.test(raw) || TECHNICAL.test(name)) {
      if (/failed to fetch|networkerror|load failed|network request failed|err_network|econnrefused|pas de connexion/i.test(raw)) {
        return 'Pas de connexion. Vérifie le réseau, puis réessaie.';
      }
      return fallback;
    }
    if (raw && raw.length < 180 && USER_TEXT.test(raw) && !ENGLISH.test(raw) && !/[{}<>]|https?:\/\//.test(raw)) return raw;
    return fallback;
  }

  const api = { userFacingError };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.EpayErrors = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

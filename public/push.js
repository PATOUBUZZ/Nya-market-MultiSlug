/* ============================================================================
   push.js — NOTIFICATIONS PUSH (comme les applications Android) pour l'espace vendeur et l'administration
   ----------------------------------------------------------------------------
   • NB.push.etat()            → 'impossible' | 'non_configure' | 'refuse' | 'actif' | 'inactif'
   • NB.push.activer(cle)      → demande l'autorisation, abonne CE téléphone, l'enregistre dans Supabase (rpc enregistrer_push)
   • NB.push.desactiver()      → désabonne ce téléphone
   Le téléphone reçoit ensuite les notifications même navigateur fermé (service worker sw.js, événement « push »).
   iPhone : seulement si le site est ajouté à l'écran d'accueil (iOS 16.4 ou plus récent).
   ============================================================================ */
(function () {
  'use strict';
  var NB = window.NB; if (!NB) return;
  function supporte() { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext; }
  function octets(b64) {
    var p = '='.repeat((4 - b64.length % 4) % 4), s = atob((b64 + p).replace(/-/g, '+').replace(/_/g, '/')), o = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) o[i] = s.charCodeAt(i);
    return o;
  }
  function b64(buf) { var s = String.fromCharCode.apply(null, new Uint8Array(buf)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function enregistrement() {
    return navigator.serviceWorker.getRegistration().then(function (r) { return r || navigator.serviceWorker.register('sw.js', { scope: './' }); })
      .then(function () { return navigator.serviceWorker.ready; });
  }
  function appareil() {
    var u = navigator.userAgent;
    return (/Android/i.test(u) ? 'Android' : /iPhone|iPad/i.test(u) ? 'iPhone' : /Windows/i.test(u) ? 'Windows' : /Mac/i.test(u) ? 'Mac' : /Linux/i.test(u) ? 'Linux' : 'Appareil') +
           (/Chrome/i.test(u) ? ' · Chrome' : /Firefox/i.test(u) ? ' · Firefox' : /Safari/i.test(u) ? ' · Safari' : '');
  }
  function etat(cle) {
    if (!supporte()) return Promise.resolve('impossible');
    if (!cle) return Promise.resolve('non_configure');
    if (Notification.permission === 'denied') return Promise.resolve('refuse');
    return enregistrement().then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (s) { return s ? 'actif' : 'inactif'; }, function () { return 'inactif'; });
  }
  function activer(cle) {
    if (!supporte()) return Promise.reject(new Error('Ce navigateur ne reçoit pas les notifications. Sur iPhone : ajoutez d’abord le site à l’écran d’accueil.'));
    if (!cle) return Promise.reject(new Error('Notifications pas encore configurées par l’administrateur.'));
    return Notification.requestPermission().then(function (p) {
      if (p !== 'granted') throw new Error('Notifications refusées : autorisez-les pour ce site dans les réglages du navigateur.');
      return enregistrement();
    }).then(function (reg) {
      return reg.pushManager.getSubscription().then(function (s) {
        // clé changée par l'administrateur → on refait l'abonnement
        if (s && s.options && s.options.applicationServerKey && b64(s.options.applicationServerKey) !== cle) return s.unsubscribe().then(function () { return null; });
        return s;
      }).then(function (s) { return s || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: octets(cle) }); });
    }).then(function (s) {
      var j = s.toJSON();
      return NB.sb.rpc('enregistrer_push', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_appareil: appareil() });
    }).then(function (r) { if (r && r.error) throw r.error; return 'actif'; });
  }
  function desactiver() {
    return enregistrement().then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (s) {
      if (!s) return;
      var ep = s.endpoint;
      return s.unsubscribe().then(function () { return NB.sb.from('push_abonnements').delete().eq('endpoint', ep); });
    }).then(function () { return 'inactif'; });
  }
  NB.push = { supporte: supporte, etat: etat, activer: activer, desactiver: desactiver };
})();

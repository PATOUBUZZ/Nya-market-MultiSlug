/* ============================================================================
   vendeur-compte.js — Espace vendeur : tout ce qui concerne LE COMPTE du vendeur (plateforme multi-vendeurs)
   ----------------------------------------------------------------------------
   1. Inscription : nom de la boutique, WhatsApp, ville, type (produits ou véhicules) → lien unique « ?vendeur=… ».
   2. Vérification d'identité : photo de la pièce (CNI, CIP…) + selfie pris EN DIRECT avec la caméra du navigateur
      (cadre ovale ; si la caméra ne s'ouvre pas : appareil photo du téléphone). Les photos vont dans un stockage PRIVÉ.
   3. Tableau de bord : alertes (suspension, vérification, produits masqués…), barre de l'essai gratuit / de l'abonnement,
      cloche 🔔 des notifications, messages avec l'administrateur, page « Passer à l'abonnement » (Mobile Money en 3 étapes),
      lien personnalisé, logo / couleur / type, réglages concessionnaire.
   OPTIMISATION : une seule requête (rpc mon_compte) donne tout l'état du compte. Elle est refaite toutes les 2 minutes
   SEULEMENT si l'onglet est affiché (aucune requête quand le téléphone est en veille ou l'onglet en arrière-plan).
   Sécurité : tous les textes affichés passent par textContent (NB.el) ; la base revérifie tout (RLS + fonctions SQL).
   ============================================================================ */
(function () {
  'use strict';
  var NB = window.NB; if (!NB) return;
  var cfg = NB.cfg, $ = NB.$, el = NB.el;
  var DELAI_SUIVI = 120000;                          // 2 min entre deux vérifications (onglet affiché uniquement)
  var C = { compte: null, timer: null, dernier: 0, flux: null, piece: null, selfie: null, formule: null, logo: undefined, nbNotifs: null,
            clicsJours: 30, clics: null, clicsTout: false };

  function sb() { return NB.sb; }
  function O() { return NB.outils; }
  function S() { return NB.etatVendeur; }
  function err(id, m) { O().erreur(id, m || ''); }
  function nombre(n) { return Number(n || 0).toLocaleString('fr-FR'); }
  function pl(n, mot) { return nombre(n) + ' ' + mot + (Math.abs(n) > 1 ? 's' : ''); }
  function date(d, avecHeure) {
    var t = new Date(d); if (!isFinite(t)) return '';
    return avecHeure ? t.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : t.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }
  function slugApprox(t) {
    return String(t || '').normalize ? String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 34) : '';
  }
  function prefixeLien() { return location.origin + location.pathname.replace(/[^\/]*$/, '') + '?vendeur='; }

  /* ───────────────────────────── Images : réduction dans le navigateur ───────────────────────────── */
  /** Réduit une image (côté le plus long ≤ max px), WebP (JPEG si le navigateur ne sait pas), sous « cible » octets si possible.
      carre = true : recadrage carré centré (logo). miroir = true : image retournée (aperçu selfie seulement, jamais envoyé). */
  function reduire(source, max, cible, carre) {
    return O().decoder(source).then(function (bmp) {
      var w0 = bmp.width || bmp.naturalWidth || bmp.videoWidth, h0 = bmp.height || bmp.naturalHeight || bmp.videoHeight;
      if (!w0 || !h0) throw new Error('Image illisible.');
      var sx = 0, sy = 0, sw = w0, sh = h0;
      if (carre) { var c = Math.min(w0, h0); sx = (w0 - c) / 2; sy = (h0 - c) / 2; sw = sh = c; }
      var k = Math.min(1, max / Math.max(sw, sh)), w = Math.round(sw * k), h = Math.round(sh * k);
      var cv = document.createElement('canvas'), ctx = cv.getContext('2d'); cv.width = w; cv.height = h;
      ctx.imageSmoothingQuality = 'high'; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
      ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, w, h);
      if (bmp.close) bmp.close();
      return encoder(cv, cible);
    });
  }
  function encoder(cv, cible) {
    var mime = 'image/webp', qs = [0.88, 0.8, 0.72, 0.62, 0.5];
    function essai(i) {
      return O().versBlob(cv, mime, qs[i]).then(function (b) {
        if (b && b.type !== mime && mime === 'image/webp') { mime = 'image/jpeg'; return essai(i); }   // ancien Safari : pas d'encodeur WebP
        if (!b) throw new Error('Image impossible à préparer.');
        return (b.size <= cible || i >= qs.length - 1) ? b : essai(i + 1);
      });
    }
    return essai(0).then(function (b) { return { blob: b, type: b.type, ext: b.type === 'image/webp' ? 'webp' : 'jpg', apercu: URL.createObjectURL(b) }; });
  }
  function montrer(zoneId, image) {
    var z = $(zoneId); z.textContent = ''; z.classList.add('ok');
    z.appendChild(el('img', { src: image.apercu, alt: '' }));
  }

  /* ═════════════════════════════ 1) INSCRIPTION ═════════════════════════════ */
  function preparerInscription(c) {
    $('insc-email').textContent = c.email || '';
    var p = c.plateforme || {};
    $('insc-essai').textContent = p.essai_bonus_jours != null
      ? 'Essai gratuit de ' + (p.essai_jours || 14) + ' jours dès maintenant, sans pièce d’identité. Au ' + (p.kyc_annonce_jours || 10) + 'e jour, une vérification rapide (pièce + selfie) vous offre ' + p.essai_bonus_jours + ' jours de plus. Sans engagement.'
      : 'Essai gratuit de ' + (p.essai_jours || 14) + ' jours : il démarre à votre premier produit. Sans engagement.';
    majLienInscription();
    setTimeout(function () { $('insc-nom').focus(); }, 50);
  }
  function majLienInscription() { $('insc-lien').textContent = prefixeLien() + (slugApprox($('insc-nom').value) || 'nom-de-votre-boutique'); }
  function inscrire(ev) {
    ev.preventDefault(); err('insc-error');
    var nom = $('insc-nom').value.trim(), wa = NB.chiffres($('insc-wa').value), ville = $('insc-ville').value.trim();
    var type = (document.querySelector('input[name="insc-type"]:checked') || {}).value || 'boutique';
    if (nom.length < 2 || nom.length > 60) return err('insc-error', 'Indiquez le nom de votre boutique (2 à 60 caractères).');
    if (wa.length < 8 || wa.length > 15) return err('insc-error', 'Numéro WhatsApp invalide : 8 à 15 chiffres avec l’indicatif (ex. 22961000000).');
    var btn = $('btn-inscription'); O().occupeBtn(btn, true, 'Création de votre boutique…');
    sb().rpc('creer_ma_boutique', { p_nom: nom, p_whatsapp: wa, p_ville: ville, p_type: type, p_categorie: $('insc-categorie').value }).then(function (r) {
      if (r.error) throw r.error;
      O().toast('Boutique créée ✓ Votre lien : ?vendeur=' + r.data.vendeur.slug);
      return NB.routerCompte(r.data);
    }).catch(function (e) { err('insc-error', O().messageErreur(e)); }).then(function () { O().occupeBtn(btn, false); });
  }

  /* ═════════════════════════════ 2) VÉRIFICATION D'IDENTITÉ ═════════════════════════════ */
  function preparerVerification(c, obligatoire) {
    var v = c.vendeur, refus = $('verif-refus'), e = c.etat || {}, ctx = $('verif-contexte');
    ctx.textContent = ''; ctx.className = 'hidden mt-3 rounded-2xl p-4 text-sm';
    $('btn-verif-plus-tard').classList.toggle('hidden', !!obligatoire);
    var bonus = e.bonus_jours > 0 ? ' et profiter de ' + e.bonus_jours + ' jours d’essai gratuit en plus' : '';
    if (e.verif_bloquee && v.verification === 'a_fournir') {
      ctx.className = 'mt-3 rounded-2xl p-4 text-sm alerte alerte-rouge';
      ctx.appendChild(el('strong', { text: 'Boutique bloquée temporairement' }));
      ctx.appendChild(el('span', { text: 'Le délai de vérification est passé : vos clients ne voient plus votre boutique. Vos produits sont conservés. Envoyez vos documents pour la remettre en ligne tout de suite' + bonus + '.' }));
    } else if (v.verification === 'a_fournir' && e.verif_limite) {
      ctx.className = 'mt-3 rounded-2xl p-4 text-sm alerte ' + (e.verif_requise ? 'alerte-orange' : 'alerte-bleu');
      ctx.appendChild(el('div', { 'class': 'verif-compte' }, [el('b', { text: String(e.verif_jours) }),
        el('span', { text: 'jour' + (e.verif_jours > 1 ? 's' : '') + ' pour vérifier votre boutique (avant le ' + date(e.verif_limite) + ')' + bonus + '.' })]));
    }
    refus.classList.toggle('hidden', v.verification !== 'refusee');
    refus.textContent = '';
    if (v.verification === 'refusee') {
      refus.appendChild(el('strong', { text: 'Vos documents n’ont pas été acceptés.' }));
      refus.appendChild(el('p', { 'class': 'mt-1', text: 'Motif : ' + (v.motif_refus || '—') + '. Envoyez de nouvelles photos ci-dessous.' }));
    }
    C.piece = null; C.selfie = null; $('verif-accord').checked = false; err('verif-error');
  }
  function choisirPiece(f) {
    if (!f) return;
    if (!/^image\//.test(f.type)) return err('verif-error', 'Choisissez une photo (image).');
    O().occupe('Préparation de la photo…');
    reduire(f, 1600, 450 * 1024).then(function (im) { C.piece = im; montrer('verif-piece-zone', im); $('btn-verif-piece').lastElementChild.textContent = 'Reprendre la photo'; err('verif-error'); })
      .catch(function (e) { err('verif-error', e.message); }).then(function () { O().occupe(false); });
  }
  function messageCamera(e) {
    var n = e && e.name;
    if (!window.isSecureContext) return 'La caméra ne fonctionne que sur une adresse sécurisée (https).';
    if (n === 'NotAllowedError' || n === 'SecurityError') return 'Accès à la caméra refusé : autorisez la caméra pour ce site dans votre navigateur, ou utilisez « Prendre le selfie avec l’appareil photo ».';
    if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'Aucune caméra trouvée : utilisez « Prendre le selfie avec l’appareil photo ».';
    if (n === 'NotReadableError') return 'La caméra est utilisée par une autre application : fermez-la puis réessayez.';
    return 'Caméra indisponible : utilisez « Prendre le selfie avec l’appareil photo ».';
  }
  function ouvrirCamera() {
    if (C.flux) { arreterCamera(); return; }
    err('verif-error');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return err('verif-error', messageCamera(null));
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false }).then(function (flux) {
      C.flux = flux;
      var v = $('verif-video'), z = $('verif-selfie-zone');
      Array.prototype.forEach.call(z.querySelectorAll('img'), function (i) { i.remove(); });
      z.classList.remove('ok');
      v.srcObject = flux; v.hidden = false; $('verif-ovale').hidden = false;
      $('verif-selfie-ico').hidden = true; $('verif-selfie-txt').hidden = true;
      return v.play();
    }).then(function () {
      $('btn-declencher').disabled = false; $('btn-camera-txt').textContent = 'Fermer la caméra';
    }).catch(function (e) { arreterCamera(); err('verif-error', messageCamera(e)); });
  }
  function arreterCamera() {
    if (C.flux) { C.flux.getTracks().forEach(function (t) { t.stop(); }); C.flux = null; }
    var v = $('verif-video'); if (v) { v.srcObject = null; v.hidden = true; }
    if ($('verif-ovale')) $('verif-ovale').hidden = true;
    if ($('btn-declencher')) $('btn-declencher').disabled = true;
    if ($('btn-camera-txt')) $('btn-camera-txt').textContent = C.selfie ? 'Reprendre le selfie' : 'Ouvrir la caméra';
    if (!C.selfie && $('verif-selfie-ico')) { $('verif-selfie-ico').hidden = false; $('verif-selfie-txt').hidden = false; }
  }
  /** Photo du selfie : l'image ENREGISTRÉE est à l'endroit (l'aperçu à l'écran est en miroir, plus naturel) */
  function declencher() {
    var v = $('verif-video'); if (!C.flux || !v.videoWidth) return;
    var k = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight)), w = Math.round(v.videoWidth * k), h = Math.round(v.videoHeight * k);
    var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    cv.getContext('2d').drawImage(v, 0, 0, w, h);
    encoder(cv, 350 * 1024).then(function (im) { C.selfie = im; arreterCamera(); selfiePret(im); }).catch(function (e) { err('verif-error', e.message); });
  }
  function selfiePret(im) {
    $('verif-selfie-ico').hidden = true; $('verif-selfie-txt').hidden = true;
    var z = $('verif-selfie-zone'); Array.prototype.forEach.call(z.querySelectorAll('img'), function (i) { i.remove(); });
    z.classList.add('ok'); z.appendChild(el('img', { src: im.apercu, alt: 'Votre selfie' }));
    $('btn-camera-txt').textContent = 'Reprendre le selfie'; err('verif-error');
  }
  function selfieFichier(f) {
    if (!f) return;
    O().occupe('Préparation de la photo…');
    reduire(f, 1280, 350 * 1024).then(function (im) { C.selfie = im; selfiePret(im); }).catch(function (e) { err('verif-error', e.message); }).then(function () { O().occupe(false); });
  }
  function envoyerDocuments() {
    err('verif-error');
    if (!C.piece) return err('verif-error', 'Ajoutez la photo de votre pièce (étape 1).');
    if (!C.selfie) return err('verif-error', 'Prenez votre selfie (étape 2).');
    var numero = $('verif-numero').value.trim(), norm = numero.replace(/[^A-Za-z0-9]/g, '');
    if (norm.length < 5 || norm.length > 30) return err('verif-error', 'Recopiez le numéro de votre pièce (5 à 30 lettres ou chiffres).');
    if (!$('verif-accord').checked) return err('verif-error', 'Cochez la case d’accord pour envoyer vos documents.');
    var uid = S().session && S().session.user && S().session.user.id;
    if (!uid) return err('verif-error', 'Session expirée : reconnectez-vous.');
    var btn = $('btn-verif-envoyer'), envoyes = [], bucket = sb().storage.from('identites');
    function up(im) {
      var chemin = uid + '/' + O().uuid() + '.' + im.ext;
      return bucket.upload(chemin, im.blob, { contentType: im.type, upsert: false }).then(function (r) { if (r.error) throw r.error; envoyes.push(chemin); return chemin; });
    }
    O().occupeBtn(btn, true, 'Envoi sécurisé…');
    var piece;
    up(C.piece).then(function (c) { piece = c; return up(C.selfie); }).then(function (selfie) {
      return sb().rpc('envoyer_identite', { p_type: $('verif-type').value, p_numero: numero, p_piece: piece, p_selfie: selfie, p_consentement: true });
    }).then(function (r) {
      if (r.error) throw r.error;
      var anciens = (r.data && r.data.anciens) || [];
      if (anciens.length) bucket.remove(anciens).then(function () { }, function () { });   // anciennes photos (renvoi après refus)
      var d = r.data || {};
      O().toast(d.doublon ? 'Documents envoyés. Cette pièce est déjà liée à une autre boutique : pas de jours d’essai supplémentaires.'
                          : d.bonus > 0 ? 'Documents envoyés ✓ ' + d.bonus + ' jours d’essai en plus !' : 'Documents envoyés ✓');
      return sb().rpc('mon_compte').then(function (r2) { if (r2.error) throw r2.error; return NB.routerCompte(r2.data); });
    }).catch(function (e) {
      if (envoyes.length) bucket.remove(envoyes).then(function () { }, function () { });
      err('verif-error', O().messageErreur(e));
    }).then(function () { O().occupeBtn(btn, false); });
  }

  /* ═════════════════════════════ 3) TABLEAU DE BORD ═════════════════════════════ */
  function afficherTableau(c) {
    C.compte = c; S().compte = c;
    dessinerStatut(); dessinerAcces(); majPastilles(c); remplirAuto(); majClics(true);
    demarrerSuivi(); suivreAncre(); if (!suivrePaiement()) proposerVerification();
  }
  /** Écran de vérification ouvert volontairement depuis le tableau de bord (bouton « Retour » disponible) */
  function ouvrirVerification() {
    if (!C.compte || C.compte.vendeur.verification === 'validee' || C.compte.vendeur.verification === 'en_attente') return;
    O().fermerModal('modal-verif');
    NB.vueVendeur('verification'); preparerVerification(C.compte, false); window.scrollTo(0, 0);
  }
  function retourTableau() { arreterCamera(); NB.vueVendeur('dashboard'); window.scrollTo(0, 0); }
  /** Fenêtre « Vérifiez votre boutique » : à partir du 10e jour, une fois par jour au plus */
  function proposerVerification() {
    var c = C.compte, e = c.etat || {};
    if (!e.verif_requise || e.verif_bloquee || c.vendeur.verification !== 'a_fournir') return;
    var cle = 'nb_verif_vue_' + c.vendeur.id, jour = new Date().toDateString();
    try { if (localStorage.getItem(cle) === jour) return; localStorage.setItem(cle, jour); } catch (x) { /* navigation privée */ }
    $('mverif-texte').textContent = 'Envoyez une photo de votre pièce d’identité (CIP, CNI…) et un selfie' +
      (e.bonus_jours > 0 ? ' pour bénéficier de ' + e.bonus_jours + ' jours d’essai gratuit supplémentaires.' : '.') +
      ' Sans vérification, votre boutique sera bloquée temporairement.';
    $('mverif-delai').textContent = '⏳ ' + pl(e.verif_jours, 'jour') + ' restant' + (e.verif_jours > 1 ? 's' : '') + ' · avant le ' + date(e.verif_limite);
    O().ouvrirModal('modal-verif');
  }
  /** Lien d'une notification push : vendeur.html#messages / #abonnement / #notifications → ouvre directement le bon écran */
  function suivreAncre() {
    if (!C.compte || !C.compte.vendeur) return;
    var a = location.hash.replace('#', '');
    if (!a) return;
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* sans gravité */ }
    if (a === 'messages') ouvrirMessages(); else if (a === 'abonnement') ouvrirAbonnement(); else if (a === 'notifications') ouvrirNotifications();
    else if (a === 'verification') ouvrirVerification();
  }

  function alerte(classe, titre, texte, action) {
    var a = el('div', { 'class': 'alerte ' + classe, role: classe === 'alerte-rouge' ? 'alert' : null }, [el('strong', { text: titre }), texte ? el('span', { text: texte }) : null]);
    if (action) { var b = el('button', { type: 'button', text: action[0] }); b.onclick = action[1]; a.appendChild(el('div', {}, [b])); }
    return a;
  }
  function dessinerStatut() {
    var c = C.compte, v = c.vendeur, e = c.etat || {}, z = $('statut-zone'); z.textContent = '';
    var pub = (c.plateforme && c.plateforme.publication) || 'validation';
    if (v.suspendu) z.appendChild(alerte('alerte-rouge', 'Boutique suspendue', 'Motif : ' + (v.motif_suspension || '—') + '. Vos clients ne la voient plus.', ['Écrire à l’administrateur', ouvrirMessages]));
    if (v.verification === 'en_attente') z.appendChild(pub === 'validation'
      ? alerte('alerte-orange', 'Identité en cours de vérification', 'Votre boutique sera visible dès la validation. Préparez vos produits en attendant : rien n’est perdu.')
      : alerte('alerte-bleu', 'Identité en cours de vérification', 'Votre boutique est déjà visible. L’administrateur vérifie vos documents.'));
    if (v.verification === 'a_fournir' && e.verif_limite && !e.verif_bloquee) {
      var bonus = e.bonus_jours > 0 ? ' et bénéficier de ' + e.bonus_jours + ' jours d’essai supplémentaires' : '';
      z.appendChild(e.verif_requise
        ? alerte('alerte-orange', '⏳ Vérifiez votre boutique pour continuer', 'Il vous reste ' + pl(e.verif_jours, 'jour') + ' (avant le ' + date(e.verif_limite) + ') pour envoyer votre pièce d’identité et un selfie' + bonus + '. Sans vérification, votre boutique sera bloquée temporairement.', ['Vérifier maintenant', ouvrirVerification])
        : alerte('alerte-bleu', 'Vérification à faire avant le ' + date(e.verif_limite), 'Vous pouvez la faire dès maintenant (2 minutes)' + bonus + '.', ['Vérifier ma boutique', ouvrirVerification]));
    }
    if (e.acces === 'expire') z.appendChild(alerte('alerte-rouge', 'Votre boutique est masquée aux visiteurs',
      pl(c.nb_produits, 'produit') + ' conservé' + (c.nb_produits > 1 ? 's' : '') + ', prêt' + (c.nb_produits > 1 ? 's' : '') + ' à revenir en ligne' +
      (v.clics_commander ? ' · ' + pl(v.clics_commander, 'clic') + ' sur « Commander » reçus jusqu’ici.' : '.'), ['Choisir une formule', ouvrirAbonnement]));
    if (c.paiement_en_attente) z.appendChild(alerte('alerte-bleu', 'Paiement en cours de vérification', 'Formule ' + c.paiement_en_attente.formule_nom + ' : vous recevrez une notification dès la confirmation.'));
    if (c.nb_masques_admin) z.appendChild(alerte('alerte-orange', pl(c.nb_masques_admin, 'produit') + ' masqué' + (c.nb_masques_admin > 1 ? 's' : '') + ' par l’administrateur', 'Le motif est indiqué sous chaque produit concerné, dans « Mes produits ».'));
    if (e.acces === 'non_demarre' && !c.nb_produits) z.appendChild(alerte('alerte-vert', 'Ajoutez votre premier produit', v.essai_jours > 0 ? 'Votre essai gratuit de ' + v.essai_jours + ' jours démarrera à ce moment-là.' : 'Choisissez une formule dans « Abonnement » pour que votre boutique soit visible.'));
    if (!c.push_actif && clePush() && NB.push && NB.push.supporte() && Notification.permission !== 'denied')
      z.appendChild(alerte('alerte-bleu', '🔔 Activez les notifications', 'Recevez mes messages, la validation de votre boutique et les rappels d’abonnement directement sur ce téléphone.', ['Activer', function () { $('btn-push').dataset.etat = 'inactif'; basculerPush(); }]));
    if (!estInstalle() && invitationInstall)
      z.appendChild(alerte('alerte-vert', '📲 Installez l’application', 'Une icône sur votre écran d’accueil pour ouvrir votre espace vendeur en un geste.', ['Installer', installer]));
    else if (!estInstalle() && /iPhone|iPad/i.test(navigator.userAgent) && clePush() && !c.push_actif)
      z.appendChild(alerte('alerte-vert', '📲 Sur iPhone', 'Pour recevoir les notifications : touchez Partager puis « Sur l’écran d’accueil », et ouvrez votre espace depuis la nouvelle icône.'));
  }

  function dessinerAcces() {
    var c = C.compte, v = c.vendeur, e = c.etat || {}, j = e.jours_restants, carte = $('carte-acces');
    carte.classList.remove('hidden');
    var lib = 'Essai gratuit', titre = '', detail = '', pct = 0, couleur = 'acces-vert', bouton = 'Voir les formules';
    if (e.acces === 'non_demarre') { titre = v.essai_jours + ' jours offerts'; detail = 'L’essai démarre à votre premier produit.'; }
    else if (e.acces === 'essai') {
      titre = pl(j, 'jour') + ' restant' + (j > 1 ? 's' : '');
      var t0 = Date.parse(e.debut), t1 = Date.parse(e.fin);
      pct = (t0 && t1 > t0) ? Math.min(100, Math.max(0, (Date.now() - t0) / (t1 - t0) * 100))
          : v.essai_jours ? Math.min(100, Math.max(0, (v.essai_jours - j) / v.essai_jours * 100)) : 100;
      couleur = j <= 1 ? 'acces-rouge' : j <= 3 ? 'acces-orange' : 'acces-vert';
      detail = 'Fin de l’essai le ' + date(e.fin) + '.' + (v.verification === 'a_fournir' && e.bonus_jours > 0 ? ' +' + e.bonus_jours + ' jours après la vérification.' : ''); bouton = 'S’abonner';
    } else if (e.acces === 'abonne') {
      lib = 'Abonnement' + (v.formule_nom ? ' ' + v.formule_nom : ''); titre = 'Actif jusqu’au ' + date(e.fin);
      pct = 100; couleur = j <= 2 ? 'acces-rouge' : j <= 7 ? 'acces-orange' : 'acces-vert';
      detail = pl(j, 'jour') + ' restant' + (j > 1 ? 's' : '') + '.'; bouton = 'Prolonger';
    } else {
      lib = v.abonne_jusqua ? 'Abonnement terminé' : 'Essai terminé'; titre = 'Boutique masquée aux visiteurs';
      pct = 100; couleur = 'acces-rouge'; detail = 'Terminé le ' + date(e.fin) + '. Vos produits sont conservés.'; bouton = 'S’abonner';
    }
    $('acces-libelle').textContent = lib; $('acces-titre').textContent = titre; $('acces-detail').textContent = detail;
    var b = $('acces-barre'); b.className = 'h-full rounded-full transition-all duration-500 ' + couleur; b.style.width = pct + '%';
    $('acces-track').setAttribute('aria-valuenow', String(Math.round(pct)));
    $('btn-abonnement-txt').textContent = bouton;
    $('acces-stats').textContent = '📦 ' + pl(c.nb_produits, 'produit') + ' / ' + v.max_produits + '  ·  🛒 ' + pl(v.clics_commander || 0, 'clic') + ' sur « Commander »';
  }

  /* ── Bilan des clics par produit (si l'administrateur l'a activé) : 1 requête à l'ouverture et au changement de période ── */
  function majClics(recharger) {
    var c = C.compte, carte = $('carte-clics');
    if (!c || !c.vendeur.analytics_actif) { carte.classList.add('hidden'); return; }
    carte.classList.remove('hidden');
    Array.prototype.forEach.call(carte.querySelectorAll('[data-jours]'), function (b) { b.classList.toggle('actif', Number(b.dataset.jours) === C.clicsJours); b.setAttribute('aria-pressed', String(Number(b.dataset.jours) === C.clicsJours)); });
    if (!recharger && C.clics) return dessinerClics();
    $('clics-resume').textContent = 'Chargement…';
    sb().rpc('mes_clics', { p_jours: C.clicsJours }).then(function (r) {
      if (r.error) throw r.error;
      C.clics = r.data; dessinerClics();
    }).catch(function (e) { $('clics-resume').textContent = O().messageErreur(e); $('clics-liste').textContent = ''; });
  }
  function barre(f) { var b = el('span'); b.style.width = Math.round(f * 100) + '%'; return b; }
  function dessinerClics() {
    var d = C.clics || { produits: [] }, liste = $('clics-liste'), prods = d.produits || [];
    var periode = C.clicsJours ? 'sur les ' + C.clicsJours + ' derniers jours' : 'depuis le début';
    $('clics-resume').textContent = prods.length ? pl(d.total_clics, 'clic') + ' et ' + pl(d.total_commandes, 'commande') + ' ' + periode + '.' : 'Ajoutez des produits : leurs clics apparaîtront ici.';
    liste.textContent = '';
    var max = Math.max.apply(null, prods.map(function (p) { return p.clics; }).concat([1]));
    var montres = C.clicsTout ? prods : prods.slice(0, 10);
    montres.forEach(function (p, k) {
      liste.appendChild(el('li', { 'class': 'clics-ligne' }, [
        el('span', { 'class': 'clics-rang', text: String(k + 1) }),
        p.image ? el('img', { src: p.image, alt: '', loading: 'lazy', decoding: 'async' }) : el('span', { 'class': 'clics-vide' }),
        el('div', { 'class': 'min-w-0' }, [
          el('p', { 'class': 'clics-nom' }, [p.nom, p.visible ? null : el('span', { 'class': 'clics-masque', text: '(masqué)' })]),
          el('div', { 'class': 'clics-barre', 'aria-hidden': 'true' }, [barre(p.clics / max)])
        ]),
        el('div', { 'class': 'clics-chiffres' }, [el('b', { text: nombre(p.clics) }), el('small', { text: p.clics > 1 ? 'clics' : 'clic' }),
          p.commandes ? el('small', { 'class': 'block', text: '🛒 ' + pl(p.commandes, 'commande') }) : null])
      ]));
    });
    var plus = $('btn-clics-plus');
    plus.classList.toggle('hidden', prods.length <= 10);
    plus.textContent = C.clicsTout ? 'Voir seulement les 10 premiers' : 'Voir les ' + prods.length + ' produits';
  }

  function majPastilles(c) {
    var n = c.notifications_non_lues || 0, m = c.messages_non_lus || 0;
    $('cloche-nb').textContent = n > 99 ? '99+' : String(n); $('cloche-nb').classList.toggle('hidden', !n);
    $('messages-nb').textContent = String(m); $('messages-nb').classList.toggle('hidden', !m);
    $('btn-cloche').setAttribute('aria-label', 'Notifications' + (n ? ' (' + n + ' non lues)' : ''));
    $('btn-messages').setAttribute('aria-label', 'Messages' + (m ? ' (' + m + ' non lus)' : ''));
    document.title = (n ? '(' + n + ') ' : '') + 'Espace vendeur';
  }

  /* ── Suivi discret : toutes les 2 min, onglet affiché seulement ── */
  function demarrerSuivi() {
    clearInterval(C.timer); C.dernier = Date.now();
    C.timer = setInterval(function () { if (document.visibilityState === 'visible') rafraichir(); }, DELAI_SUIVI);
  }
  function arreter() { clearInterval(C.timer); C.timer = null; C.compte = null; C.nbNotifs = null; arreterCamera(); }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && C.timer && Date.now() - C.dernier > 60000) rafraichir();
  });
  function signature(c) { return JSON.stringify([c.vendeur, c.etat && c.etat.raison, c.etat && c.etat.acces, c.nb_produits, c.nb_masques_admin, c.paiement_en_attente]); }
  /** Relit l'état du compte (1 requête). Redessine seulement ce qui a changé ; alerte le vendeur s'il y a du nouveau. */
  function rafraichir() {
    if (!sb() || !C.compte) return Promise.resolve();
    C.dernier = Date.now();
    var avant = C.compte;
    return sb().rpc('mon_compte').then(function (r) {
      if (r.error || !r.data || !r.data.vendeur) return;
      var c = r.data, v = c.vendeur;
      if ((v.verification === 'refusee' && avant.vendeur.verification !== 'refusee') || (c.etat && c.etat.verif_bloquee && !(avant.etat && avant.etat.verif_bloquee))) { arreter(); NB.routerCompte(c); return; }
      var change = signature(c) !== signature(avant);
      C.compte = c; S().compte = c;
      if (change) {
        Object.assign(S().boutique, { max_produits: v.max_produits, verification: v.verification, suspendu: v.suspendu, slug: v.slug });
        dessinerStatut(); dessinerAcces(); O().dessinerTout();
        if (!!v.analytics_actif !== !!avant.vendeur.analytics_actif) majClics(true);
        if (c.nb_masques_admin !== avant.nb_masques_admin) O().chargerTout().catch(function () { });
      } else dessinerAcces();
      majPastilles(c);
      var nouveau = (c.notifications_non_lues || 0) > (avant.notifications_non_lues || 0);
      if (nouveau) annoncerNouveau();
    }).catch(function () { /* réseau coupé : on réessaiera */ });
  }
  /** Nouvelle notification : petit message à l'écran + alerte du téléphone si le vendeur l'a autorisée et regarde ailleurs */
  function annoncerNouveau() {
    sb().from('notifications').select('titre,texte').eq('vendeur_id', NB.vendeurId).order('cree_le', { ascending: false }).limit(1).then(function (r) {
      var n = r.data && r.data[0]; if (!n) return;
      O().toast('🔔 ' + n.titre);
      if (!('Notification' in window) || Notification.permission !== 'granted' || document.visibilityState === 'visible' && document.hasFocus()) return;
      var opts = { body: n.texte || '', icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: 'nb-vendeur' };
      var sw = navigator.serviceWorker && navigator.serviceWorker.getRegistration ? navigator.serviceWorker.getRegistration() : Promise.resolve(null);
      sw.then(function (reg) { if (reg && reg.showNotification) return reg.showNotification(n.titre, opts); try { new Notification(n.titre, opts); } catch (e) { /* Android sans service worker */ } })
        .catch(function () { });
    });
  }

  /* ── Cloche : liste des notifications (50 dernières) ── */
  var ICONES = { bienvenue: 'fa-hand-sparkles', message: 'fa-comment-dots', annonce: 'fa-bullhorn', validation: 'fa-check-circle', refus: 'fa-times-circle',
                 suspension: 'fa-ban', reactivation: 'fa-check-circle', produit_masque: 'fa-eye-slash', produit_retabli: 'fa-eye', essai: 'fa-hourglass-half',
                 abonnement: 'fa-crown', limite: 'fa-box-open', paiement: 'fa-receipt' };
  function ouvrirNotifications() {
    O().ouvrirModal('modal-notifs');
    var l = $('notifs-liste'); l.textContent = ''; l.appendChild(el('p', { 'class': 'text-sm text-slate-500', text: 'Chargement…' }));
    majPush();
    sb().from('notifications').select('*').eq('vendeur_id', NB.vendeurId).order('cree_le', { ascending: false }).limit(50).then(function (r) {
      if (r.error) throw r.error;
      l.textContent = '';
      if (!r.data.length) { l.appendChild(el('p', { 'class': 'text-sm text-slate-500', text: 'Aucune notification pour le moment.' })); return; }
      r.data.forEach(function (n) {
        var i = document.createElement('i'); i.className = 'fas ' + (ICONES[n.type] || 'fa-bell');
        var div = el('div', { 'class': 'min-w-0' }, [el('strong', { text: n.titre }), n.texte ? el('p', { text: n.texte }) : null, el('time', { text: date(n.cree_le, true) })]);
        var item = el('div', { 'class': 'notif' + (n.lue ? '' : ' non-lue') }, [i, div]);
        if (n.type === 'message') { item.style.cursor = 'pointer'; item.onclick = function () { O().fermerModal('modal-notifs'); ouvrirMessages(); }; }
        l.appendChild(item);
      });
      if (r.data.some(function (n) { return !n.lue; })) return sb().rpc('marquer_notifications_lues').then(function () { C.compte.notifications_non_lues = 0; majPastilles(C.compte); });
    }).catch(function (e) { l.textContent = ''; l.appendChild(el('p', { 'class': 'form-error', text: O().messageErreur(e) })); });
  }
  /* ── Notifications PUSH (sur le téléphone, même navigateur fermé) — push.js ── */
  function clePush() { return (C.compte && C.compte.plateforme && C.compte.plateforme.push_configure && C.compte.plateforme.vapid_public) || ''; }
  var TEXTES_PUSH = {
    actif: ['✅ Ce téléphone reçoit les notifications, même navigateur fermé.', 'Ne plus recevoir sur ce téléphone'],
    inactif: ['Recevez vos messages, validations et rappels d’abonnement comme une application.', 'Recevoir les notifications sur ce téléphone'],
    refuse: ['Notifications bloquées : autorisez-les pour ce site dans les réglages du navigateur, puis rechargez.', ''],
    impossible: ['Ce navigateur ne reçoit pas les notifications. Sur iPhone : ajoutez d’abord le site à l’écran d’accueil (Partager → Sur l’écran d’accueil).', '']
  };
  function majPush() {
    var z = $('push-zone');
    if (!NB.push || !clePush()) { z.classList.add('hidden'); return Promise.resolve('non_configure'); }
    return NB.push.etat(clePush()).then(function (e) {
      var t = TEXTES_PUSH[e] || TEXTES_PUSH.inactif;
      z.classList.remove('hidden'); $('push-etat').textContent = t[0];
      $('btn-push').classList.toggle('hidden', !t[1]); $('btn-push-txt').textContent = t[1];
      $('btn-push').dataset.etat = e;
      return e;
    });
  }
  function basculerPush() {
    var b = $('btn-push'), actif = b.dataset.etat === 'actif';
    b.disabled = true;
    (actif ? NB.push.desactiver() : NB.push.activer(clePush())).then(function (e) {
      O().toast(e === 'actif' ? 'Notifications activées sur ce téléphone ✓' : 'Notifications désactivées sur ce téléphone.');
      if (C.compte) C.compte.push_actif = e === 'actif';
      dessinerStatut();
    }).catch(function (e) { O().toast(O().messageErreur(e)); }).then(function () { b.disabled = false; majPush(); });
  }

  /* ── Installer l'espace vendeur comme une application (icône sur l'écran d'accueil) ── */
  var invitationInstall = null;
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); invitationInstall = e; if (C.compte) dessinerStatut(); });
  window.addEventListener('appinstalled', function () { invitationInstall = null; O().toast('Application installée ✓'); if (C.compte) dessinerStatut(); });
  function estInstalle() { return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true; }
  function installer() {
    if (!invitationInstall) return;
    invitationInstall.prompt();
    invitationInstall.userChoice.then(function () { invitationInstall = null; dessinerStatut(); });
  }

  /* ── Messages avec l'administrateur ── */
  function ouvrirMessages() {
    O().ouvrirModal('modal-messages'); err('message-error');
    chargerMessages();
  }
  function chargerMessages() {
    var l = $('messages-liste');
    return sb().from('messages').select('*').eq('vendeur_id', NB.vendeurId).order('cree_le', { ascending: false }).limit(100).then(function (r) {
      if (r.error) throw r.error;
      l.textContent = '';
      var liste = r.data.slice().reverse();
      if (!liste.length) l.appendChild(el('p', { 'class': 'text-sm text-slate-500 text-center', text: 'Aucun message. Posez votre question : l’administrateur vous répond ici.' }));
      liste.forEach(function (m) { l.appendChild(el('div', { 'class': 'bulle ' + (m.de_admin ? 'bulle-admin' : 'bulle-moi') }, [m.texte, el('time', { text: (m.de_admin ? 'Administrateur · ' : 'Vous · ') + date(m.cree_le, true) })])); });
      l.scrollTop = l.scrollHeight;
      if (liste.some(function (m) { return m.de_admin && !m.lu; })) return sb().rpc('marquer_messages_lus').then(function () { if (C.compte) { C.compte.messages_non_lus = 0; majPastilles(C.compte); } });
    }).catch(function (e) { err('message-error', O().messageErreur(e)); });
  }
  function envoyerMessage(ev) {
    ev.preventDefault(); err('message-error');
    var t = $('message-texte').value.trim();
    if (!t) return err('message-error', 'Écrivez votre message.');
    var btn = $('btn-message-envoyer'); O().occupeBtn(btn, true, 'Envoi…');
    sb().rpc('envoyer_message', { p_texte: t }).then(function (r) { if (r.error) throw r.error; $('message-texte').value = ''; return chargerMessages(); })
      .catch(function (e) { err('message-error', O().messageErreur(e)); }).then(function () { O().occupeBtn(btn, false); });
  }

  /* ── Abonnement : formule → paiement Mobile Money → référence ── */
  function ouvrirAbonnement() {
    var c = C.compte, p = c.plateforme || {}, e = c.etat || {};
    O().ouvrirModal('modal-abo'); err('abo-error'); C.formule = null;
    $('abo-accroche').textContent = e.acces === 'expire'
      ? 'Votre boutique est masquée : vos ' + pl(c.nb_produits, 'produit') + ' attendent de revenir en ligne. Choisissez une formule.'
      : 'Gardez votre boutique en ligne sans interruption et publiez plus de produits.';
    var att = $('abo-attente'), enAttente = !!c.paiement_en_attente;
    att.classList.toggle('hidden', !enAttente); $('abo-etapes').classList.toggle('hidden', enAttente);
    // Paiement automatique (FedaPay) proposé en premier ; le paiement manuel reste en secours si l'administrateur le garde
    var auto = !!p.paiement_auto, manuel = p.paiement_manuel !== false;
    $('abo-auto').classList.toggle('hidden', !auto); err('abo-auto-error');
    $('abo-manuel').classList.toggle('hidden', auto);
    $('btn-abo-manuel').classList.toggle('hidden', !(auto && manuel));
    majBoutonPayer();
    if (enAttente) att.textContent = 'Votre demande (formule ' + c.paiement_en_attente.formule_nom + ', ' + NB.prix(c.paiement_en_attente.montant) + ') est en cours de vérification. Vous recevrez une notification dès sa confirmation.';
    $('abo-tel').value = $('abo-tel').value || (S().boutique.whatsapp || '');
    var zf = $('abo-formules'); zf.textContent = ''; zf.appendChild(el('p', { 'class': 'text-sm text-slate-500', text: 'Chargement…' }));
    dessinerPaiement(p);
    Promise.all([
      sb().from('formules').select('*').eq('actif', true).order('ordre', { ascending: true }),
      sb().from('paiements').select('*').eq('vendeur_id', NB.vendeurId).order('cree_le', { ascending: false }).limit(5)
    ]).then(function (r) {
      if (r[0].error) throw r[0].error;
      zf.textContent = '';
      if (!r[0].data.length) zf.appendChild(el('p', { 'class': 'text-sm text-slate-500', text: 'Aucune formule disponible pour le moment : écrivez à l’administrateur.' }));
      r[0].data.forEach(function (f) {
        var b = el('button', { type: 'button', 'class': 'formule' }, [
          el('span', {}, [el('strong', { text: f.nom }), el('small', { text: pl(f.duree_jours, 'jour') + ' · jusqu’à ' + pl(f.max_produits, 'produit') + (f.description ? ' · ' + f.description : '') })]),
          el('span', { 'class': 'prix', text: NB.prix(f.prix) })]);
        b.onclick = function () { C.formule = f; Array.prototype.forEach.call(zf.children, function (x) { x.classList.toggle('choisie', x === b); }); dessinerPaiement(p); majBoutonPayer(); };
        zf.appendChild(b);
      });
      var h = $('abo-historique'); h.textContent = '';
      if (r[1].data && r[1].data.length) {
        h.appendChild(el('p', { 'class': 'field-label', text: 'Mes demandes' }));
        r[1].data.forEach(function (x) {
          var st = { en_attente: '⏳ En vérification', confirme: '✅ Confirmé', refuse: '❌ Refusé', en_cours: '⏳ Paiement en cours', abandonne: '⚪ Non terminé' }[x.statut] || x.statut;
          h.appendChild(el('p', { 'class': 'text-xs text-slate-600 py-1 border-b border-slate-100', text: date(x.cree_le) + ' · ' + x.formule_nom + ' · ' + NB.prix(x.montant) + ' · ' + st + (x.methode === 'fedapay' ? ' · automatique' : '') + (x.motif && x.statut !== 'abandonne' ? ' (' + x.motif + ')' : '') }));
        });
      }
    }).catch(function (e) { zf.textContent = ''; err('abo-error', O().messageErreur(e)); });
  }
  function dessinerPaiement(p) {
    var z = $('abo-paiement'); z.textContent = '';
    var num = NB.chiffres(p.paiement_numero);
    if (!num) { z.appendChild(el('p', { text: 'Le numéro de paiement n’est pas encore indiqué : écrivez à l’administrateur depuis « Messages ».' })); return; }
    z.appendChild(el('p', {}, ['Envoyez ', el('strong', { text: C.formule ? NB.prix(C.formule.prix) : 'le montant de la formule' }), ' au numéro ', el('strong', { text: '+' + num }), p.paiement_nom ? ' (' + p.paiement_nom + ')' : '', '.']));
    if (p.paiement_instructions) z.appendChild(el('p', { 'class': 'mt-2 text-slate-600 whitespace-pre-line', text: p.paiement_instructions }));
    var copier = el('button', { type: 'button', 'class': 'prod-act prod-hide mt-2' }, ['Copier le numéro']);
    copier.onclick = function () { O().copierTexte(num).then(function () { O().toast('Numéro copié ✓'); }, function () { }); };
    z.appendChild(copier);
  }
  /* ── Paiement automatique (FedaPay) ── */
  function fraisDe(prix) { var pct = Number((C.compte.plateforme || {}).paiement_frais_pct) || 0; return Math.ceil(prix * pct / 100); }
  function majBoutonPayer() {
    var b = $('btn-abo-payer'), f = C.formule;
    b.disabled = !f;
    if (!f) { $('btn-abo-payer-txt').textContent = 'Choisissez d’abord une formule'; return; }
    var fr = fraisDe(f.prix);
    $('btn-abo-payer-txt').textContent = 'Payer ' + NB.prix(f.prix + fr) + ' maintenant';
    $('abo-auto-detail').textContent = (fr ? 'Formule ' + NB.prix(f.prix) + ' + ' + NB.prix(fr) + ' de frais de paiement. ' : '') +
      'MTN MoMo, Moov Money, Celtiis Cash… Vous confirmez sur votre téléphone ; votre abonnement s’active tout seul, en quelques secondes.';
  }
  function jeton() { return sb().auth.getSession().then(function (r) { return r.data && r.data.session ? r.data.session.access_token : ''; }); }
  function appelPaiement(methode, requete, corps) {
    return jeton().then(function (j) {
      return fetch('/api/paiement' + requete, { method: methode, headers: { Authorization: 'Bearer ' + j, 'Content-Type': 'application/json' }, body: corps ? JSON.stringify(corps) : undefined });
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) { var e = new Error(d.error || (r.status === 404 ? 'Paiement automatique indisponible sur ce site.' : 'Paiement impossible pour le moment.')); e.status = r.status; throw e; }
        return d;
      });
    });
  }
  function payerMaintenant() {
    if (!C.formule) return err('abo-auto-error', 'Choisissez une formule (étape 1).');
    err('abo-auto-error');
    var b = $('btn-abo-payer'); O().occupeBtn(b, true, 'Ouverture du paiement…');
    appelPaiement('POST', '', { formule: C.formule.id }).then(function (d) {
      window.location.assign(d.url);                        // page de paiement FedaPay (retour automatique ensuite)
    }).catch(function (e) {
      O().occupeBtn(b, false); majBoutonPayer();
      err('abo-auto-error', e.message + ((C.compte.plateforme || {}).paiement_manuel !== false ? ' Vous pouvez aussi « Payer autrement » ci-dessous.' : ''));
    });
  }
  /** Retour de la page de paiement : vendeur.html?paiement=<id> → vérification auprès de FedaPay (plusieurs essais) */
  function suivrePaiement() {
    var m = /[?&]paiement=([0-9a-f-]{36})/.exec(window.location.search);
    if (!m) return false;
    try { history.replaceState(null, '', window.location.pathname + window.location.hash); } catch (x) { /* ancien navigateur */ }
    var id = m[1], essais = 0;
    function etat(icone, couleur, titre, texte) {
      $('paie-icone').className = 'mx-auto w-14 h-14 rounded-full grid place-items-center text-2xl ' + couleur;
      $('paie-icone').innerHTML = '<i class="fas ' + icone + '"></i>';
      $('paie-titre').textContent = titre; $('paie-texte').textContent = texte;
    }
    etat('fa-spinner fa-spin', 'bg-blue-50 text-brand', 'Vérification du paiement…', 'Nous vérifions votre paiement auprès de l’opérateur. Cela prend quelques secondes.');
    O().ouvrirModal('modal-paie');
    (function verifier() {
      essais++;
      appelPaiement('GET', '?verifier=' + id).then(function (d) {
        if (d.statut === 'confirme') {
          etat('fa-check', 'bg-green-50 text-green-600', 'Abonnement activé ✅', 'Merci ! Votre paiement est confirmé et votre boutique est en ligne.');
          return rafraichir();
        }
        if (d.statut === 'abandonne' || d.statut === 'refuse') {
          return etat('fa-times', 'bg-red-50 text-red-600', d.statut === 'refuse' ? 'Paiement à vérifier' : 'Paiement non abouti',
            d.statut === 'refuse' ? 'Le montant reçu ne correspond pas : l’administrateur va vérifier.' : 'Le paiement a été annulé ou refusé. Aucun montant n’a été validé : vous pouvez réessayer depuis « Abonnement ».');
        }
        if (essais < 10) { setTimeout(verifier, 4000); return; }
        etat('fa-hourglass-half', 'bg-amber-50 text-amber-600', 'Paiement en attente', 'Si vous avez validé sur votre téléphone, votre abonnement s’activera tout seul dans quelques minutes : vous recevrez une notification.');
      }).catch(function (e) {
        if (essais < 3) { setTimeout(verifier, 4000); return; }
        etat('fa-hourglass-half', 'bg-amber-50 text-amber-600', 'Vérification impossible pour le moment', e.message + ' Si vous avez payé, l’activation se fera automatiquement : vous recevrez une notification.');
      });
    })();
    return true;
  }

  function demanderAbonnement(ev) {
    ev.preventDefault(); err('abo-error');
    if (!C.formule) return err('abo-error', 'Choisissez une formule (étape 1).');
    var ref = $('abo-ref').value.trim(), tel = NB.chiffres($('abo-tel').value);
    if (ref.length < 3) return err('abo-error', 'Indiquez la référence de la transaction (dans le SMS de confirmation).');
    if (tel.length < 8 || tel.length > 15) return err('abo-error', 'Indiquez le numéro qui a payé (8 à 15 chiffres).');
    var btn = $('btn-abo-envoyer'); O().occupeBtn(btn, true, 'Envoi…');
    sb().rpc('demander_abonnement', { p_formule: C.formule.id, p_operateur: $('abo-operateur').value, p_reference: ref, p_telephone: tel })
      .then(function (r) { if (r.error) throw r.error; $('abo-ref').value = ''; O().fermerModal('modal-abo'); O().toast('Demande envoyée ✓ Vous serez notifié dès la confirmation.'); return rafraichir(); })
      .catch(function (e) { err('abo-error', O().messageErreur(e)); }).then(function () { O().occupeBtn(btn, false); });
  }

  /* ── Lien personnalisé ── */
  function ouvrirLien() {
    $('lien-prefixe').textContent = prefixeLien(); $('lien-slug').value = S().boutique.slug || ''; err('lien-error');
    O().ouvrirModal('modal-lien');
  }
  function enregistrerLien(ev) {
    ev.preventDefault(); err('lien-error');
    var s = $('lien-slug').value.trim().toLowerCase();
    if (!NB.slugValide(s)) return err('lien-error', 'Lien invalide : 3 à 40 caractères, lettres minuscules, chiffres et tirets (ex. chez-awa).');
    if (s === S().boutique.slug) { O().fermerModal('modal-lien'); return; }
    var btn = $('btn-lien-save'); O().occupeBtn(btn, true, 'Enregistrement…');
    NB.invaliderCacheVendeur();
    sb().rpc('changer_mon_lien', { p_slug: s }).then(function (r) {
      if (r.error) throw r.error;
      S().boutique.slug = r.data; if (C.compte) C.compte.vendeur.slug = r.data;
      O().dessinerTout(); O().fermerModal('modal-lien'); O().toast('Nouveau lien enregistré ✓ Partagez-le à vos clients.');
    }).catch(function (e) { err('lien-error', O().messageErreur(e)); }).then(function () { O().occupeBtn(btn, false); });
  }

  /* ── Logo, couleur, type ── */
  function ouvrirApparence() {
    var b = S().boutique; C.logo = undefined; err('apparence-error');
    dessinerLogo(NB.logoUrl(b));
    $('app-couleur').value = /^#[0-9a-f]{6}$/i.test(b.couleur) ? b.couleur : '#2563eb'; $('app-couleur-txt').textContent = $('app-couleur').value;
    var r = document.querySelector('input[name="app-type"][value="' + (b.type_boutique === 'auto' ? 'auto' : 'boutique') + '"]'); if (r) r.checked = true;
    $('app-categorie').value = b.categorie || 'Autre'; $('app-annuaire').checked = b.annuaire_visible !== false;
    O().ouvrirModal('modal-apparence');
  }
  function dessinerLogo(src) {
    var z = $('app-logo'); z.textContent = '';
    if (src) z.appendChild(el('img', { src: src, alt: 'Logo', 'class': 'w-full h-full object-cover' }));
    else { var i = document.createElement('i'); i.className = 'fas fa-image'; z.appendChild(i); }
    $('btn-logo-retirer').classList.toggle('hidden', !src);
  }
  function choisirLogo(f) {
    if (!f) return;
    reduire(f, 256, 60 * 1024, true).then(function (im) { C.logo = im; dessinerLogo(im.apercu); }).catch(function (e) { err('apparence-error', e.message); });
  }
  function enregistrerApparence() {
    err('apparence-error');
    var b = S().boutique, couleur = $('app-couleur').value, type = (document.querySelector('input[name="app-type"]:checked') || {}).value || 'boutique';
    var btn = $('btn-apparence-save'), nouveau = null, ancien = b.logo_url;
    O().occupeBtn(btn, true, 'Enregistrement…');
    var etape = Promise.resolve(C.logo === undefined ? ancien : null);
    if (C.logo) etape = NB.photos.envoyer('logo', C.logo).then(function (r) { nouveau = r.url; return r.url; });   // R2 ou Supabase
    etape.then(function (logo) {
      return sb().from('vendeurs').update({ logo_url: logo || null, couleur: couleur, type_boutique: type, categorie: $('app-categorie').value, annuaire_visible: $('app-annuaire').checked }).eq('id', NB.vendeurId).select().single();
    }).then(function (r) {
      if (r.error) throw r.error;
      if (C.logo !== undefined && ancien) NB.photos.supprimer([ancien]);
      NB.invaliderCacheVendeur();
      var typeChange = type !== b.type_boutique;
      Object.assign(b, r.data); O().fermerModal('modal-apparence');
      if (typeChange) { O().toast('Type de boutique changé ✓ Rechargement…'); setTimeout(function () { location.reload(); }, 900); return; }
      O().dessinerTout(); O().toast('Enregistré ✓');
    }).catch(function (e) {
      if (nouveau) NB.photos.supprimer([nouveau]);
      err('apparence-error', O().messageErreur(e));
    }).then(function () { O().occupeBtn(btn, false); });
  }

  /* ── Réglages concessionnaire (horaires, commerciaux, reprise, crédit) → vendeurs.options_auto ── */
  function remplirAuto() {
    var b = S().boutique, bloc = $('carte-auto-bloc'), auto = b.type_boutique === 'auto';
    bloc.classList.toggle('hidden', !auto); if (!auto) return;
    var d = (window.NB_CONFIG && window.NB_CONFIG.auto) || {}, o = Object.assign({}, d, b.options_auto || {}), cr = Object.assign({}, d.credit || {}, o.credit || {});
    $('ao-horaires').value = o.horaires || '';
    var z = $('ao-commerciaux'); z.textContent = '';
    for (var i = 0; i < 3; i++) {
      var c = (o.commerciaux || [])[i] || {};
      z.appendChild(el('div', { 'class': 'grid grid-cols-2 gap-2' }, [
        el('input', { 'class': 'field', type: 'text', maxlength: 40, placeholder: 'Prénom', 'data-com': 'nom', value: c.nom || '', 'aria-label': 'Prénom du commercial ' + (i + 1) }),
        el('input', { 'class': 'field', type: 'tel', inputmode: 'tel', maxlength: 20, placeholder: 'WhatsApp 229…', 'data-com': 'whatsapp', value: c.whatsapp || '', 'aria-label': 'WhatsApp du commercial ' + (i + 1) })]));
    }
    $('ao-reprise').checked = o.reprise !== false;
    $('ao-credit').checked = cr.actif !== false;
    $('ao-taux').value = isFinite(cr.tauxAnnuel) ? cr.tauxAnnuel : 0;
    $('ao-apport').value = isFinite(cr.apportMinPourcent) ? cr.apportMinPourcent : 30;
    $('ao-durees').value = (cr.durees || [6, 12, 24, 36]).join(', ');
    $('ao-vendu').value = isFinite(o.venduVisibleJours) ? o.venduVisibleJours : 7;
  }
  function enregistrerAuto() {
    err('ao-error');
    var com = [], lignes = $('ao-commerciaux').children;
    for (var i = 0; i < lignes.length; i++) {
      var nom = lignes[i].querySelector('[data-com="nom"]').value.trim(), wa = NB.chiffres(lignes[i].querySelector('[data-com="whatsapp"]').value);
      if (!nom && !wa) continue;
      if (wa.length < 8 || wa.length > 15) return err('ao-error', 'Commercial ' + (i + 1) + ' : numéro WhatsApp invalide (8 à 15 chiffres avec l’indicatif).');
      com.push({ nom: nom.slice(0, 40), whatsapp: wa });
    }
    var durees = $('ao-durees').value.split(/[^0-9]+/).map(Number).filter(function (n) { return n >= 1 && n <= 120; }).slice(0, 8);
    var taux = parseFloat($('ao-taux').value), apport = parseInt($('ao-apport').value, 10), vendu = parseInt($('ao-vendu').value, 10);
    if (!durees.length) return err('ao-error', 'Indiquez au moins une durée (en mois), ex. 6, 12, 24.');
    if (!(taux >= 0 && taux <= 60)) return err('ao-error', 'Taux annuel : entre 0 et 60 %.');
    if (!(apport >= 0 && apport <= 90)) return err('ao-error', 'Apport minimum : entre 0 et 90 %.');
    if (!(vendu >= 0 && vendu <= 60)) return err('ao-error', 'Véhicule vendu visible : entre 0 et 60 jours.');
    var options = { horaires: $('ao-horaires').value.trim().slice(0, 80), commerciaux: com, repartition: 'choix', reprise: $('ao-reprise').checked,
                    credit: { actif: $('ao-credit').checked, tauxAnnuel: taux, durees: durees, apportMinPourcent: apport }, venduVisibleJours: vendu };
    var btn = $('btn-ao-save'); O().occupeBtn(btn, true, 'Enregistrement…');
    sb().from('vendeurs').update({ options_auto: options }).eq('id', NB.vendeurId).select().single().then(function (r) {
      if (r.error) throw r.error;
      S().boutique.options_auto = options; NB.invaliderCacheVendeur();
      O().toast('Réglages enregistrés ✓ Visibles sur votre site d’ici ' + cfg.cacheMinutes + ' min environ.');
    }).catch(function (e) { err('ao-error', O().messageErreur(e)); }).then(function () { O().occupeBtn(btn, false); });
  }

  /* ═════════════════════════════ Démarrage ═════════════════════════════ */
  function init() {
    if (!$('view-inscription')) return;
    $('insc-nom').addEventListener('input', majLienInscription);
    $('form-inscription').addEventListener('submit', inscrire);

    $('btn-verif-piece').onclick = function () { $('verif-piece').click(); };
    $('verif-piece').addEventListener('change', function (e) { choisirPiece(e.target.files && e.target.files[0]); e.target.value = ''; });
    $('btn-camera').onclick = ouvrirCamera;
    $('btn-declencher').onclick = declencher;
    $('btn-selfie-fichier').onclick = function () { arreterCamera(); $('verif-selfie-fichier').click(); };
    $('verif-selfie-fichier').addEventListener('change', function (e) { selfieFichier(e.target.files && e.target.files[0]); e.target.value = ''; });
    $('btn-verif-envoyer').onclick = envoyerDocuments;
    $('btn-verif-plus-tard').onclick = retourTableau;
    $('btn-abo-payer').onclick = payerMaintenant;
    $('btn-abo-manuel').onclick = function () { $('abo-manuel').classList.remove('hidden'); $('btn-abo-manuel').classList.add('hidden'); $('abo-paiement').scrollIntoView({ behavior: 'smooth', block: 'start' }); };
    $('btn-mverif-ok').onclick = ouvrirVerification;
    Array.prototype.forEach.call(document.querySelectorAll('#carte-clics [data-jours]'), function (b) {
      b.onclick = function () { C.clicsJours = Number(b.dataset.jours); C.clicsTout = false; majClics(true); };
    });
    $('btn-clics-plus').onclick = function () { C.clicsTout = !C.clicsTout; dessinerClics(); };

    $('btn-cloche').onclick = ouvrirNotifications;
    $('btn-push').onclick = basculerPush;
    window.addEventListener('hashchange', suivreAncre);
    $('btn-messages').onclick = ouvrirMessages;
    $('btn-bas-messages').onclick = ouvrirMessages;
    $('form-message').addEventListener('submit', envoyerMessage);
    $('btn-abonnement').onclick = ouvrirAbonnement;
    $('form-abo').addEventListener('submit', demanderAbonnement);
    $('btn-changer-lien').onclick = ouvrirLien;
    $('form-lien').addEventListener('submit', enregistrerLien);
    $('btn-apparence').onclick = ouvrirApparence;
    $('btn-logo-choisir').onclick = function () { $('app-logo-fichier').click(); };
    $('app-logo-fichier').addEventListener('change', function (e) { choisirLogo(e.target.files && e.target.files[0]); e.target.value = ''; });
    $('btn-logo-retirer').onclick = function () { C.logo = null; dessinerLogo(''); };
    $('app-couleur').addEventListener('input', function () { $('app-couleur-txt').textContent = this.value; });
    $('btn-apparence-save').onclick = enregistrerApparence;
    $('btn-ao-save').onclick = enregistrerAuto;

    var modales = ['modal-paie', 'modal-verif', 'modal-notifs', 'modal-messages', 'modal-abo', 'modal-lien', 'modal-apparence'];
    Array.prototype.forEach.call(document.querySelectorAll('[data-fermer]'), function (b) { b.onclick = function () { O().fermerModal(b.getAttribute('data-fermer')); }; });
    modales.forEach(function (id) { $(id).addEventListener('click', function (e) { if (e.target === this) O().fermerModal(id); }); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') modales.forEach(function (id) { if (!$(id).classList.contains('hidden')) O().fermerModal(id); }); });
    window.addEventListener('pagehide', arreterCamera);
  }

  NB.compte = { preparerInscription: preparerInscription, preparerVerification: preparerVerification, afficherTableau: afficherTableau,
                rafraichir: rafraichir, arreter: arreter, arreterCamera: arreterCamera, ouvrirMessages: ouvrirMessages, ouvrirVerification: ouvrirVerification };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();

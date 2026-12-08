/* ============================================================================
   shared.js — petits outils communs au site visiteur (app.js), à l'espace vendeur (vendeur.js)
   et à l'espace administrateur (admin.js). Aucune logique métier ici.
   PLATEFORME MULTI-VENDEURS : la boutique affichée est choisie par l'adresse
     • « /?vendeur=chez-awa »  → boutique « chez-awa » ;
     • « /v/<code> »           → lien de partage d'un produit (la fonction Cloudflare indique la boutique dans la page) ;
     • « / »                   → page d'accueil de la plateforme (aucune donnée chargée).
   ============================================================================ */
(function () {
  'use strict';

  var DEFAUTS = {
    backend: 'supabase', apiUrl: '/api', supabaseUrl: '', supabaseKey: '', cacheMinutes: 5, cacheAffichageMaxHeures: 24, couleur: '#2563eb', devise: 'FCFA',
    lotAffichage: 12, vitesseBande: 45, whatsappSupport: '', cleCache: 'nb_cache_v1', cleePanier: 'nb_panier_v1',
    boutonsGrille: true, logo: '', protection: {}, enteteImage: {}, theme: {},  // réglages avancés (config.js) : lus par appliquerTheme()
    typeBoutique: 'boutique', auto: {}, liensApercu: null,                      // MODE DOUBLE : désormais choisi PAR VENDEUR (inscription)
    plateforme: {},                                                              // nom et textes de la page d'accueil de la plateforme
    photos: {}                                                                   // photos sur Cloudflare R2 (photos.r2Url)
  };
  var cfg = {};
  var src = window.NB_CONFIG || {};
  Object.keys(DEFAUTS).forEach(function (k) { cfg[k] = (src[k] !== undefined && src[k] !== null) ? src[k] : DEFAUTS[k]; });
  cfg.cleePanier = src.cleePanier || DEFAUTS.cleePanier;
  cfg.plateforme = Object.assign({ nom: 'Nya Market', slogan: 'Créez votre boutique en ligne et vendez sur WhatsApp.' }, cfg.plateforme || {});

  /* ══════════════════════════════════════════════════════════════════════════════════════════════
     MULTI-VENDEURS — quelle boutique afficher ?
     ══════════════════════════════════════════════════════════════════════════════════════════════ */
  function slugValide(t) { t = String(t || '').toLowerCase().trim(); return /^[a-z0-9]+(-[a-z0-9]+)*$/.test(t) && t.length >= 3 && t.length <= 40 ? t : ''; }
  var SLUG = '';
  try { SLUG = slugValide(new URLSearchParams(location.search).get('vendeur')); } catch (e) { /* très vieux navigateur */ }
  if (!SLUG) { var mv = document.querySelector('meta[name="nb-vendeur"]'); if (mv) SLUG = slugValide(mv.getAttribute('content')); }   // posée par la fonction Cloudflare
  var CODE_V = (/\/v\/([0-9a-f]{8,32})\/?$/i.exec(location.pathname) || [])[1] || '';
  CODE_V = CODE_V.toLowerCase();
  // Une mémoire (cache) PAR BOUTIQUE : les données de deux vendeurs ne se mélangent jamais
  cfg.cleCacheBase = cfg.cleCache;
  cfg.cleCache = cfg.cleCache + '_' + (SLUG || (CODE_V ? 'p' + CODE_V : 'accueil'));
  cfg.cleePanierBase = cfg.cleePanier;


  /* ══════════════════════════════════════════════════════════════════════════════════════════════
     MODE DOUBLE — boutique classique OU concessionnaire automobile (config.js > typeBoutique)
     Tout le mode « auto » vit dans des fichiers SÉPARÉS (auto.js / auto.css pour le site, vendeur-auto.js pour
     l'espace vendeur), chargés UNIQUEMENT si typeBoutique = 'auto'. Une boutique classique ne télécharge rien de plus.
     Ici : seulement les définitions communes aux deux fichiers (une seule liste de champs à maintenir).
     ══════════════════════════════════════════════════════════════════════════════════════════════ */
  var AUTO = false;                    // MULTI-VENDEURS : le type vient de la boutique affichée (activerAuto, plus bas)
  cfg.auto = cfg.auto || {};
  // Liens de partage avec aperçu (photo + prix du produit dans WhatsApp/Facebook) : actifs par défaut (fonction Cloudflare)
  if (cfg.liensApercu === null || cfg.liensApercu === undefined) cfg.liensApercu = true;

  /** Champs de la fiche technique d'un véhicule (stockés dans produits.attributs, en JSON).
      type : texte | nombre | choix | ouinon | lien.  carte : affiché sous le prix dans la grille.  filtre : proposé dans les filtres.
      Pour MASQUER un champ chez un client : config.js > auto.champsMasques: ['places', 'moteur'].
      Pour AJOUTER un champ : ajoutez une ligne ici (rien à changer dans la base de données). */
  var CHAMPS_AUTO = [
    { k: 'marque', label: 'Marque', type: 'texte', max: 40, filtre: true, suggestions: ['Toyota', 'Mercedes-Benz', 'Honda', 'Hyundai', 'Kia', 'Lexus', 'Nissan', 'Peugeot', 'Renault', 'Ford', 'Volkswagen', 'BMW', 'Mitsubishi', 'Suzuki', 'Chevrolet', 'Audi', 'Land Rover', 'Mazda', 'Isuzu'] },
    { k: 'modele', label: 'Modèle', type: 'texte', max: 60, exemple: 'Corolla, RAV4, Classe C…' },
    { k: 'annee', label: 'Année', type: 'nombre', min: 1950, max: 2035, carte: true, filtre: true },
    { k: 'km', label: 'Kilométrage', type: 'nombre', min: 0, max: 3000000, unite: 'km', carte: true },
    { k: 'carburant', label: 'Carburant', type: 'choix', options: ['Essence', 'Diesel', 'Hybride', 'Électrique', 'GPL'], carte: true, filtre: true },
    { k: 'boite', label: 'Boîte', type: 'choix', options: ['Manuelle', 'Automatique'], carte: true, filtre: true },
    { k: 'etat', label: 'État', type: 'choix', options: ['Neuf', 'Venu (importé)', 'Occasion locale'], filtre: true },
    { k: 'provenance', label: 'Provenance', type: 'texte', max: 40, suggestions: ['France', 'Belgique', 'Allemagne', 'USA', 'Canada', 'Dubaï', 'Corée', 'Chine', 'Japon'] },
    { k: 'dedouane', label: 'Dédouané', type: 'ouinon' },
    { k: 'papiers', label: 'Papiers', type: 'choix', options: ['Complets', 'En cours', 'À faire'] },
    { k: 'couleur', label: 'Couleur', type: 'texte', max: 30 },
    { k: 'moteur', label: 'Moteur', type: 'texte', max: 40, exemple: '2.0 L, 4 cylindres' },
    { k: 'places', label: 'Places', type: 'nombre', min: 1, max: 60 },
    { k: 'video', label: 'Vidéo (lien TikTok, YouTube, Facebook)', type: 'lien', horsTableau: true },
    { k: 'prixMention', label: 'Affichage du prix', type: 'choix', options: ['À partir de', 'Prix négociable'], horsTableau: true }
  ].filter(function (c) { return (cfg.auto.champsMasques || []).indexOf(c.k) < 0; });
  var STATUTS = { disponible: 'Disponible', reserve: 'Réservé', vendu: 'Vendu' };

  /** Attributs d'un produit, nettoyés (objet simple, valeurs courtes) — jamais d'erreur même si la colonne n'existe pas. */
  function attributs(p) {
    var a = p && p.attributs; if (!a || typeof a !== 'object' || Array.isArray(a)) return {};
    return a;
  }
  function statut(p) { var s = p && p.statut; return STATUTS[s] ? s : 'disponible'; }

  /* Chargement d'un module séparé (auto.js, vendeur-auto.js…) avec le même numéro de version ?v= que shared.js */
  var VERSION = (function () { var sc = document.currentScript, m = /[?&]v=([^&#]+)/.exec((sc && sc.src) || ''); return m ? m[1] : ''; })();
  var modules = {};
  function module(nom) {
    if (modules[nom]) return modules[nom];
    modules[nom] = new Promise(function (ok, ko) {
      var sc = document.createElement('script');
      sc.src = nom + '.js' + (VERSION ? '?v=' + VERSION : '');
      sc.onload = ok; sc.onerror = function () { ko(new Error('Module « ' + nom + ' » introuvable.')); };
      document.head.appendChild(sc);
    });
    return modules[nom];
  }
  function feuille(nom) {
    var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = nom + '.css' + (VERSION ? '?v=' + VERSION : '');
    document.head.appendChild(l);
  }

  /** MULTI-VENDEURS : la boutique affichée est un concessionnaire → mode auto, avec SES réglages (horaires, commerciaux, crédit…).
      À appeler AVANT de charger auto.js / vendeur-auto.js (ils lisent NB.estAuto et NB.cfg.auto au chargement). */
  function activerAuto(options) {
    if (window.NB.estAuto) return;
    var o = options && typeof options === 'object' && !Array.isArray(options) ? options : {};
    cfg.auto = Object.assign({}, cfg.auto, o);
    window.NB.estAuto = true;
    if (document.getElementById('grid')) feuille('auto');           // style du site visiteur seulement
  }

  // ── Choix du back-end : 'supabase' (comme avant) ou 'neon' (API Cloudflare Pages Functions + base Neon)
  var NEON = String(cfg.backend).toLowerCase() === 'neon';
  var API = String(cfg.apiUrl || '/api').replace(/\/+$/, '');

  /** true si config.js est rempli pour le back-end choisi */
  function configOk() {
    if (NEON) return true;   // Neon : aucune clé dans le navigateur (tout est côté serveur)
    return !!cfg.supabaseUrl && !/VOTRE/i.test(cfg.supabaseUrl) && !/VOTRE/i.test(cfg.supabaseKey);
  }
  /** Lecture publique (site visiteur) : même syntaxe de requête dans les deux modes */
  function lirePublic(chemin, avecSession) {
    var url, h = { Accept: 'application/json' };
    if (NEON) { url = API + '/rest/' + chemin; }
    else {
      url = cfg.supabaseUrl.replace(/\/+$/, '') + '/rest/v1/' + chemin;
      h.apikey = cfg.supabaseKey;
      if (/^eyJ/.test(cfg.supabaseKey)) h.Authorization = 'Bearer ' + cfg.supabaseKey;   // ancienne clé « anon » (JWT)
      var jt = avecSession ? jetonVendeur() : '';
      if (jt) h.Authorization = 'Bearer ' + jt;      // le vendeur connecté sur ce navigateur voit l'aperçu de SA boutique masquée
    }
    return fetch(url, { headers: h }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }
  /** Jeton de session du vendeur connecté sur CE navigateur (enregistré par l'espace vendeur), s'il est encore valable. */
  function jetonVendeur() {
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!/^sb-.+-auth-token$/.test(k)) continue;
        var s = JSON.parse(localStorage.getItem(k)) || {}; s = s.currentSession || s;
        if (s.access_token && (!s.expires_at || s.expires_at * 1000 > Date.now() + 30000)) return s.access_token;
      }
    } catch (e) { /* stockage bloqué */ }
    return '';
  }

  /** Boutique à afficher : immédiate avec « ?vendeur= » (ou la balise posée par la fonction Cloudflare) ;
      pour un lien « /v/<code> » sans fonction Cloudflare, on demande à qui appartient le produit (1 petite requête). */
  var promesseVendeur = null;
  function resoudreVendeur() {
    if (promesseVendeur) return promesseVendeur;
    if (SLUG || !CODE_V || NEON || !configOk()) promesseVendeur = Promise.resolve(SLUG);
    else promesseVendeur = lirePublic('rpc/apercu_produit?p_code=' + CODE_V).then(function (d) { SLUG = slugValide(d && d.slug); return SLUG; }, function () { return ''; });
    return promesseVendeur.then(function (s) {
      if (s) cfg.cleePanier = cfg.cleePanierBase + '_' + s;           // un panier PAR BOUTIQUE (la commande part au bon vendeur)
      return s;
    });
  }

  /* ── OPTIMISATION : boutique complète en UNE requête (fonction SQL boutique_publique(slug), script SQL/mises-a-jour/8-multi-vendeurs.sql)
     • Une seule requête pour app.js ET promo.js : la promesse est partagée, aucun 2e appel.
     • Requête GET : elle peut être servie par les caches intermédiaires du réseau.
     • Réponse : { etat: 'ok', boutique, produits, annonces, slides } — ou { etat: 'suspendue' | 'expiree' | 'introuvable'… }. */
  var promesseCatalogue = null;
  function catalogueComplet() {
    if (promesseCatalogue) return promesseCatalogue;
    promesseCatalogue = resoudreVendeur().then(function (slug) {
      if (!slug) throw new Error('aucune boutique');
      return lirePublic('rpc/boutique_publique?p_slug=' + encodeURIComponent(slug), true);
    }).then(function (d) {
      if (!d || typeof d !== 'object' || !d.etat) throw new Error('réponse inattendue');
      return d;
    });
    promesseCatalogue.catch(function () { /* évite l'avertissement « promesse rejetée non gérée » */ });
    return promesseCatalogue;
  }
  /** Permet de relancer un téléchargement (bouton « Réessayer », rafraîchissement en arrière-plan) */
  function oublierCatalogue() { promesseCatalogue = null; }

  /** Petite écriture publique (statistiques) : n'attend rien, ne bloque jamais le visiteur */
  function ecrirePublic(rpc, corps) {
    var h = { apikey: cfg.supabaseKey, 'Content-Type': 'application/json' };
    if (/^eyJ/.test(cfg.supabaseKey)) h.Authorization = 'Bearer ' + cfg.supabaseKey;
    return fetch(cfg.supabaseUrl.replace(/\/+$/, '') + '/rest/v1/rpc/' + rpc, { method: 'POST', keepalive: true, body: JSON.stringify(corps), headers: h });
  }
  /** Statistique « Commander » : +1 pour la boutique et, si on les connaît, +1 pour chaque produit commandé */
  function compterCommande(ids) {
    if (!SLUG || NEON || !configOk()) return;
    ids = (ids || []).filter(function (x) { return /^[0-9a-f-]{36}$/i.test(x); }).slice(0, 50);
    function ancien() { return ecrirePublic('compter_commande', { p_slug: SLUG }); }
    try {
      (ids.length ? ecrirePublic('compter_commande_produits', { p_produits: ids }).then(function (r) { if (r.status === 404) return ancien(); }) : ancien())
        .catch(function () { });
    } catch (e) { /* sans gravité */ }
  }
  /** Bilan des clics : ouverture d'une fiche produit, comptée UNE fois par produit et par visiteur toutes les 6 h
      (un visiteur qui rafraîchit la page 10 fois ne compte qu'une fois). */
  var GARDE_CLIC = 6 * 3600000;
  function compterClic(id) {
    if (!id || NEON || !configOk() || !/^[0-9a-f-]{36}$/i.test(id)) return;
    if (/bot|crawl|spider|facebookexternalhit|whatsapp|preview/i.test(navigator.userAgent || '')) return;
    var cle = 'nb_clics_vus', vus = lire(cle) || {}, maintenant = Date.now();
    if (vus[id] && maintenant - vus[id] < GARDE_CLIC) return;
    vus[id] = maintenant;
    var ids = Object.keys(vus);
    if (ids.length > 300) ids.sort(function (a, b) { return vus[a] - vus[b]; }).slice(0, ids.length - 300).forEach(function (k) { delete vus[k]; });
    ecrire(cle, vus);
    try { ecrirePublic('compter_clic', { p_produit: id }).catch(function () { }); } catch (e) { /* sans gravité */ }
  }

  /* ── Page d'accueil de la plateforme : textes PAR DÉFAUT (remplacés par ceux saisis dans admin.html > Page d'accueil).
        Repères remplacés automatiquement : {nom} = nom de la plateforme, {essai} = jours d'essai, {bonus} = jours offerts
        après vérification, {annonce} = jour de la vérification. ── */
  var ACCUEIL_DEFAUT = {
    vision_titre: 'Pourquoi {nom} ?',
    vision_texte: 'Nous voulons que chaque commerçant du Bénin, de la vendeuse de pagnes au vendeur de voitures, ait sa propre boutique en ligne en quelques minutes, et que chaque client puisse acheter en confiance, directement sur WhatsApp.',
    points: [
      { titre: 'Des vendeurs vérifiés', texte: 'Chaque vendeur montre sa pièce d’identité et un selfie à notre équipe. Une personne, un numéro WhatsApp : une seule boutique.' },
      { titre: 'Vous parlez au vendeur, sans intermédiaire', texte: 'Votre commande arrive directement sur le WhatsApp du vendeur. Vous convenez ensemble de la livraison et du paiement, souvent à la livraison.' },
      { titre: 'Rapide, même avec peu de réseau', texte: 'Des pages légères qui s’ouvrent vite sur tous les téléphones, et un lien facile à partager sur WhatsApp, Facebook ou TikTok.' }
    ],
    faq: [
      { public: 'acheteurs', q: 'Comment passer une commande ?', r: 'Ouvrez un produit et touchez « Commander », ou ajoutez plusieurs articles au panier. Indiquez votre nom et votre quartier : votre commande s’ouvre dans WhatsApp, prête à être envoyée au vendeur.' },
      { public: 'acheteurs', q: 'Faut-il créer un compte pour acheter ?', r: 'Non. Aucun compte, aucun mot de passe : il suffit d’avoir WhatsApp.' },
      { public: 'acheteurs', q: 'Dois-je payer en ligne ?', r: 'Non. {nom} ne prend aucun paiement et ne garde aucune donnée bancaire. Vous réglez directement avec le vendeur ; le paiement à la livraison est le plus sûr quand c’est possible.' },
      { public: 'acheteurs', q: 'Comment savoir si un vendeur est sérieux ?', r: 'Le badge « ✔ Vendeur vérifié » signifie que notre équipe a contrôlé son identité. Regardez aussi ses photos, et posez-lui vos questions sur WhatsApp avant de commander : un vendeur sérieux répond volontiers.' },
      { public: 'acheteurs', q: 'Et si j’ai un problème avec un vendeur ?', r: 'Parlez-en d’abord avec lui sur WhatsApp. Si rien ne s’arrange, signalez-le-nous : une boutique qui ne respecte pas ses clients peut être suspendue.' },
      { public: 'vendeurs', q: 'Combien ça coûte ?', r: 'Vous commencez gratuitement : {essai} jours d’essai, puis {bonus} jours de plus dès que vous vérifiez votre boutique. Ensuite, un abonnement au mois, au trimestre ou à l’année, payé par Mobile Money. Sans engagement : vous arrêtez quand vous voulez.' },
      { public: 'vendeurs', q: 'Il me faut un ordinateur ou un site ?', r: 'Non. Tout se fait depuis votre téléphone : photos, prix, description, partage. Votre boutique est prête dès l’inscription, avec votre propre lien.' },
      { public: 'vendeurs', q: 'Pourquoi vérifier mon identité ?', r: 'Pour que les clients vous fassent confiance. Au {annonce}e jour, vous envoyez une photo de votre pièce (CIP, CNI…) et un selfie : 2 minutes, et seule notre équipe les voit. En échange, {bonus} jours d’essai en plus et le badge « Vendeur vérifié ».' },
      { public: 'vendeurs', q: 'Comment les clients vont-ils me trouver ?', r: 'Partagez le lien de votre boutique dans vos statuts et groupes WhatsApp, sur Facebook ou TikTok : chaque produit a même son propre lien avec photo. Votre boutique apparaît aussi dans l’annuaire de {nom}.' },
      { public: 'vendeurs', q: 'Je vends des véhicules, c’est possible ?', r: 'Oui. Choisissez « Véhicules » à l’inscription : vous aurez une fiche adaptée (fiche technique, jusqu’à 12 photos, demande d’essai ou de visite).' },
      { public: 'vendeurs', q: 'Que se passe-t-il à la fin de l’essai ?', r: 'Votre boutique est simplement masquée : vos produits sont conservés. Dès que vous vous abonnez, elle revient en ligne telle quelle.' }
    ],
    bienvenue: { actif: true, titre: 'Bienvenue sur {nom} 👋', texte: 'Découvrez les boutiques de nos vendeurs vérifiés et commandez directement sur WhatsApp. Vous êtes commerçant ? Créez votre boutique gratuitement en quelques minutes.' }
  };
  /** Textes de l'accueil : ceux de l'administrateur s'ils existent, sinon ceux par défaut (listes vides = par défaut) */
  function textesAccueil(serveur) {
    var a = (serveur && serveur.accueil) || {}, d = ACCUEIL_DEFAUT, r = {};
    Object.keys(d).forEach(function (k) {
      var v = a[k];
      r[k] = (Array.isArray(d[k]) ? (Array.isArray(v) && v.length ? v : d[k]) : (k === 'bienvenue' ? Object.assign({}, d.bienvenue, v || {}) : (typeof v === 'string' && v.trim() ? v : d[k])));
    });
    var vals = { nom: (serveur && serveur.nom) || (cfg.plateforme && cfg.plateforme.nom) || 'notre plateforme', essai: (serveur && serveur.essai_jours) || 14,
                 bonus: serveur && serveur.essai_bonus_jours != null ? serveur.essai_bonus_jours : 14, annonce: (serveur && serveur.kyc_annonce_jours) || 10 };
    r.remplir = function (t) { return String(t || '').replace(/\{(nom|essai|bonus|annonce)\}/g, function (_, k) { return vals[k]; }); };
    return r;
  }

  /** OPTIMISATION : miniature n°k d'un produit (≈ 400 px) si elle existe, sinon la grande photo. */
  function miniature(p, k) {
    k = k || 0;
    var m = p && p.miniatures, im = p && p.images;
    var u = (Array.isArray(m) && Array.isArray(im) && m.length === im.length) ? urlImage(m[k]) : '';
    return u || urlImage(im && im[k]);
  }

  /** Chemin de stockage (« produits/uuid.webp ») retrouvé depuis l'adresse publique d'une image */
  function cheminImage(u, bucket) {
    u = String(u || '');
    var marque = '/object/public/' + bucket + '/', i = u.indexOf(marque);
    if (i >= 0) return decodeURIComponent(u.slice(i + marque.length).split('?')[0]);
    var m = /\/([a-z0-9_-]{1,40}\/[0-9a-f-]{36}\.(?:webp|jpe?g|png))(?:\?.*)?$/i.exec(u);   // Neon / Cloudflare R2
    return NEON && m ? m[1] : null;
  }

  // ── Icônes (SVG fixes, écrites ici : jamais construites à partir de données saisies par un utilisateur)
  var ICONES = {
    verifie: '<path d="M12 3l7 3v5c0 4.5-3 8.4-7 10-4-1.6-7-5.5-7-10V6z"/><path d="M9 12l2 2 4-4"/>',
    cart: '<circle cx="9" cy="20" r="1.6"/><circle cx="18" cy="20" r="1.6"/><path d="M2 3h3l2.4 12.2a1 1 0 0 0 1 .8h9.2a1 1 0 0 0 1-.8L20.5 8H6"/>',
    share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 10.5l6.8-4M8.6 13.5l6.8 4"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    whatsapp: '<path d="M3 21l1.6-5A9 9 0 1 1 8 19.4L3 21z"/><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1.3-1.5-2-1-1 .8a3.5 3.5 0 0 1-1.6-1.6l.8-1-1-2z"/>',
    pin: '<path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/>',
    close: '<path d="M5 5l14 14M19 5L5 19"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
    left: '<path d="M15 5l-7 7 7 7"/>',
    right: '<path d="M9 5l7 7-7 7"/>',
    store: '<path d="M4 9l1.5-5h13L20 9M4 9v11h16V9M4 9a3 3 0 0 0 5.3 1.9A3 3 0 0 0 12 12a3 3 0 0 0 2.7-1.1A3 3 0 0 0 20 9M9.5 20v-5h5v5"/>',
    eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    eyeoff: '<path d="M3 3l18 18M10.6 5.1A9.8 9.8 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.5 6.6A17 17 0 0 0 2 12s3.6 7 10 7a9.6 9.6 0 0 0 4-.9M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4"/>',
    up: '<path d="M5 15l7-7 7 7"/>',
    down: '<path d="M5 9l7 7 7-7"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="M21 16l-5-5-8 8"/>',
    logout: '<path d="M10 4H5v16h5M15 8l4 4-4 4M19 12H9"/>',
    external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>'
  };

  function icon(nom, taille) {
    var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('width', String(taille || 20));
    s.setAttribute('height', String(taille || 20));
    s.setAttribute('fill', 'none');
    s.setAttribute('stroke', 'currentColor');
    s.setAttribute('stroke-width', '2');
    s.setAttribute('stroke-linecap', 'round');
    s.setAttribute('stroke-linejoin', 'round');
    s.setAttribute('aria-hidden', 'true');
    s.setAttribute('focusable', 'false');
    s.innerHTML = ICONES[nom] || '';          // contenu 100 % interne (table ICONES ci-dessus)
    return s;
  }

  /** Crée un élément : el('div', {class:'a', 'data-x':1}, [enfants texte ou nœuds]) */
  function el(tag, attrs, enfants) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (attrs[k] === false || attrs[k] === null || attrs[k] === undefined) return;
      if (k === 'text') n.textContent = attrs[k]; else n.setAttribute(k, attrs[k] === true ? '' : String(attrs[k]));
    });
    (enfants || []).forEach(function (c) {
      if (c === null || c === undefined || c === false) return;
      n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return n;
  }

  function prix(n) {
    var v = Math.round(Number(n) || 0);
    return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' ' + cfg.devise;
  }

  /** Adresse d'image acceptée : https uniquement */
  function urlImage(u) { u = String(u || '').trim(); return /^https:\/\//i.test(u) ? u : ''; }

  /* ══════════════════════════════════════════════════════════════════════════════════════════════
     PHOTOS : Cloudflare R2 si « photos.r2Url » est rempli dans config.js (stockage 10 Go et téléchargements gratuits),
     sinon stockage Supabase (comportement d'origine). Utilisé par l'espace vendeur et l'administration (NB.sb requis).
     • envoyerPhoto('produits', { blob, type, ext }) → { url, chemin }
     • supprimerPhotos([url, url…]) : chaque photo est effacée là où elle se trouve (R2 ou Supabase). Jamais bloquant.
     ══════════════════════════════════════════════════════════════════════════════════════════════ */
  var R2 = String((cfg.photos && cfg.photos.r2Url) || '').trim().replace(/\/+$/, '');
  if (!/^https:\/\/[^\s]+$/i.test(R2) || /VOTRE/i.test(R2)) R2 = '';
  var BUCKET_PHOTOS = 'boutique-images';
  function uuidPhoto() { return (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) { var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }); }
  function jetonSession() {
    return window.NB.sb.auth.getSession().then(function (r) { var s = r && r.data && r.data.session; if (!s) throw new Error('Session expirée : reconnectez-vous.'); return s.access_token; });
  }
  function appelPhotos(methode, requete, corps, type) {
    return jetonSession().then(function (t) {
      var h = { Authorization: 'Bearer ' + t }; if (type) h['Content-Type'] = type;
      return fetch(location.origin + '/api/photos' + (requete || ''), { method: methode, headers: h, body: corps });
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) { var e = new Error(d.error || ('Envoi de la photo impossible (erreur ' + r.status + ').')); e.status = r.status; throw e; }
        return d;
      });
    });
  }
  function envoyerSupabase(dossier, photo) {
    var sb = window.NB.sb, chemin = window.NB.vendeurId + '/' + dossier + '/' + uuidPhoto() + '.' + photo.ext;
    return sb.storage.from(BUCKET_PHOTOS).upload(chemin, photo.blob, { contentType: photo.type, cacheControl: '31536000', upsert: false }).then(function (r) {
      if (r.error) throw r.error;
      return { chemin: chemin, url: sb.storage.from(BUCKET_PHOTOS).getPublicUrl(chemin).data.publicUrl };
    });
  }
  function envoyerPhoto(dossier, photo) {
    if (!R2) return envoyerSupabase(dossier, photo);
    return appelPhotos('POST', '?dossier=' + encodeURIComponent(dossier), photo.blob, photo.type)
      .then(function (d) { return { chemin: d.cle, url: d.url }; }, function (e) {
        if (e.status === 503 || e.status === 404) {                     // R2 pas encore relié au projet Cloudflare : on reste sur Supabase
          if (window.console) console.warn('[photos] R2 indisponible, envoi vers Supabase :', e.message);
          return envoyerSupabase(dossier, photo);
        }
        throw e;
      });
  }
  /** Clé R2 d'une adresse de photo (null si la photo n'est pas sur R2) */
  function cleR2(u) { u = String(u || ''); return R2 && u.indexOf(R2 + '/') === 0 ? decodeURIComponent(u.slice(R2.length + 1).split('?')[0]) : null; }
  function supprimerPhotos(urls) {
    var cles = [], chemins = [];
    (urls || []).forEach(function (u) { var k = cleR2(u); if (k) cles.push(k); else { var c = cheminImage(u, BUCKET_PHOTOS); if (c) chemins.push(c); } });
    var t = [];
    if (cles.length) t.push(appelPhotos('DELETE', '', JSON.stringify({ cles: cles }), 'application/json'));
    if (chemins.length) t.push(window.NB.sb.storage.from(BUCKET_PHOTOS).remove(chemins));
    return Promise.all(t.map(function (p) { return p.then(function () { }, function () { }); })).then(function () { });   // nettoyage : jamais bloquant
  }

  /** Logo d'une boutique : celui envoyé par le vendeur depuis son espace (vendeurs.logo_url). */
  function logoUrl(b) { return urlImage(b && b.logo_url); }
  /** Logo de la PLATEFORME (page d'accueil, espace administrateur) : fichier indiqué dans config.js (logo: 'logo/logo.webp'). */
  function logoPlateforme() {
    var l = String(cfg.logo || '').trim();
    if (/^(\.\/)?[A-Za-z0-9_\-][A-Za-z0-9_\-.\/ ]*\.(png|jpe?g|webp|svg|gif|avif)(\?[A-Za-z0-9=._&-]{1,40})?$/i.test(l) && l.indexOf('..') < 0) return l.replace(/ /g, '%20');
    if (/^https:\/\//i.test(l)) return l;
    return '';
  }

  /** Lien de la bande défilante accepté : https://, /chemin, ?requête ou #ancre (jamais javascript:, data:…) */
  function urlLien(u) { u = String(u || '').trim(); return /^(https:\/\/|\/|\?|#)/i.test(u) ? u : ''; }

  function chiffres(t) { return String(t || '').replace(/\D+/g, ''); }

  function nbMots(t) { t = String(t || '').trim(); return t ? t.split(/\s+/).length : 0; }

  /** Couleur principale : applique --brand (couleur de la boutique affichée si elle est fournie, sinon config.js) */
  function appliquerCouleur(couleurBoutique) {
    var c = /^#[0-9a-f]{6}$/i.test(String(couleurBoutique)) ? couleurBoutique : (/^#[0-9a-f]{6}$/i.test(String(cfg.couleur)) ? cfg.couleur : '#2563eb');
    document.documentElement.style.setProperty('--brand', c);
    // Texte posé sur la couleur de la boutique : blanc, ou foncé si la couleur est trop claire (jaune, rose pâle…)
    var r = parseInt(c.substr(1, 2), 16), g = parseInt(c.substr(3, 2), 16), b = parseInt(c.substr(5, 2), 16);
    document.documentElement.style.setProperty('--brand-ink', (0.299 * r + 0.587 * g + 0.114 * b) > 168 ? '#111827' : '#fff');
    appliquerTheme();
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute('content', c);
  }


  /** Personnalisation avancée (config.js) → variables CSS. Toute valeur vide ou invalide est ignorée : le style d'origine reste. */
  function appliquerTheme() {
    var racine = document.documentElement.style;
    var poser = function (nom, v) { if (v !== null && v !== undefined && v !== '') racine.setProperty(nom, v); };
    var couleur = function (v) { v = String(v || '').trim(); return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v) ? v : ''; };
    var nombre = function (v, def, min, max) { v = parseFloat(v); return (v >= min && v <= max) ? v : def; };
    var entier = function (v, def, min, max) { v = parseInt(v, 10); return (v >= min && v <= max) ? v : def; };
    var t = cfg.theme || {}, e = cfg.enteteImage || {};

    // Cadre de l'image d'en-tête
    poser('--hdr-w', entier(e.largeurMax, 1000, 320, 2400) + 'px');
    poser('--hdr-h', entier(e.hauteur, 250, 60, 800) + 'px');
    poser('--hdr-h-m', entier(e.hauteurMobile, 150, 60, 800) + 'px');
    if (/^(center|top|bottom|left|right|[0-9]{1,3}%)( (center|top|bottom|left|right|[0-9]{1,3}%))?$/.test(String(e.positionImage || '').trim()))
      poser('--hdr-pos', String(e.positionImage).trim());
    poser('--hdr-veil', nombre(e.voile, 1, 0, 1));

    // Couleurs de l'en-tête
    poser('--hdr-name-color', couleur(t.couleurNom));
    poser('--hdr-desc-color', couleur(t.couleurDescription));
    poser('--hdr-icons', couleur(t.couleurIcones));
    poser('--hdr-bg', couleur(t.couleurFondEntete));
    if (t.ombreTexteEntete === false) poser('--hdr-shadow', 'none');
    if (t.tailleNom) poser('--hdr-name-size', nombre(t.tailleNom, 1, 0.8, 2.4) + 'rem');
    if (t.tailleDescription) poser('--hdr-desc-size', nombre(t.tailleDescription, 0.8, 0.6, 1.4) + 'rem');

    // Reste du site
    poser('--ticker-bg', couleur(t.couleurBande));
    poser('--ticker-text', couleur(t.couleurTexteBande));
    poser('--deal', couleur(t.couleurPromo));
    poser('--bg', couleur(t.couleurFond));
    poser('--card', couleur(t.couleurCartes));
    poser('--ink', couleur(t.couleurTitres));
    poser('--wa', couleur(t.couleurWhatsApp));
    var rayons = { carre: ['2px', '4px', '6px'], doux: ['10px', '16px', '22px'], rond: ['16px', '26px', '34px'] }[String(t.arrondis || '').toLowerCase()];
    if (rayons) { racine.setProperty('--r-sm', rayons[0]); racine.setProperty('--r-md', rayons[1]); racine.setProperty('--r-lg', rayons[2]); }
    if (/^[\w\s,'"-]{2,160}$/.test(String(t.police || ''))) poser('--font', String(t.police));
  }

  function lire(cle) { try { return JSON.parse(localStorage.getItem(cle)); } catch (e) { return null; } }
  function ecrire(cle, v) { try { localStorage.setItem(cle, JSON.stringify(v)); } catch (e) { /* stockage bloqué : sans gravité */ } }
  function effacer(cle) { try { localStorage.removeItem(cle); } catch (e) { /* idem */ } }

  window.NB = {
    cfg: cfg, neon: NEON, api: API, configOk: configOk, lirePublic: lirePublic, cheminImage: cheminImage, icon: icon, el: el, prix: prix, urlImage: urlImage, logoUrl: logoUrl, urlLien: urlLien,
    logoPlateforme: logoPlateforme, slugValide: slugValide, resoudreVendeur: resoudreVendeur, slug: function () { return SLUG; }, codeLien: CODE_V,
    compterCommande: compterCommande, compterClic: compterClic, ACCUEIL_DEFAUT: ACCUEIL_DEFAUT, textesAccueil: textesAccueil, activerAuto: activerAuto, feuille: feuille,
    photos: { envoyer: envoyerPhoto, supprimer: supprimerPhotos, r2: R2, cleR2: cleR2, appel: appelPhotos },
    chiffres: chiffres, nbMots: nbMots, appliquerCouleur: appliquerCouleur, appliquerTheme: appliquerTheme,
    lire: lire, ecrire: ecrire, effacer: effacer,
    catalogueComplet: catalogueComplet, oublierCatalogue: oublierCatalogue, miniature: miniature,
    estAuto: AUTO, CHAMPS_AUTO: CHAMPS_AUTO, STATUTS: STATUTS, attributs: attributs, statut: statut, module: module,
    $: function (id) { return document.getElementById(id); }
  };
})();

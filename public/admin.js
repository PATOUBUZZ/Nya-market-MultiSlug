/* ============================================================================
   admin.js — Espace ADMINISTRATEUR de la plateforme (admin.html)
   ----------------------------------------------------------------------------
   • Accès : Gmail inscrit dans « proprietaires » (SQL/outils/administrateurs.sql) + connexion Google. La base le revérifie à CHAQUE action
     (fonctions admin_… du script SQL/mises-a-jour/8) : cette page ne donne aucun droit par elle-même.
   • Tableau de bord : compteurs (1 requête), identités à vérifier, paiements à confirmer.
   • Vendeurs : recherche, filtres, fiche complète : documents (liens temporaires vers le stockage privé), valider / refuser,
     limite de produits, prolonger l'essai, activer l'abonnement, suspendre, masquer un produit, écrire, supprimer.
   • Actions pour tous : limite de produits, message ou annonce.
   • Paiements Mobile Money à confirmer, messagerie, réglages de la plateforme, formules, journal.
   • Documents d'identité effacés automatiquement N jours après la validation (réglage), à l'ouverture de cette page.
   OPTIMISATION : la liste des vendeurs est chargée une fois puis filtrée dans le navigateur (aucune requête par frappe) ;
   les compteurs sont actualisés toutes les 2 minutes seulement si l'onglet est affiché.
   Sécurité : tous les textes saisis par les vendeurs sont affichés avec textContent (NB.el) : aucune injection possible.
   ============================================================================ */
(function () {
  'use strict';
  var NB = window.NB, cfg = NB.cfg, $ = NB.$, el = NB.el;
  var sb = null;
  var A = { tableau: null, vendeurs: null, formules: [], ongletActif: 'tableau', timer: null, conv: null, fiche: null };

  /* ───────────────────────────── Outils ───────────────────────────── */
  var timerToast = null;
  function toast(m) { var t = $('toast'); t.textContent = m; t.classList.add('show'); clearTimeout(timerToast); timerToast = setTimeout(function () { t.classList.remove('show'); }, 3200); }
  function occupe(m) { var b = $('busy'); if (m) { $('busy-msg').textContent = m; b.classList.remove('hidden'); } else b.classList.add('hidden'); }
  function erreur(id, m) { var e = $(id); e.textContent = m || ''; e.classList.toggle('hidden', !m); }
  function ouvrir(id) { $(id).classList.remove('hidden'); document.body.style.overflow = 'hidden'; }
  function fermer(id) { $(id).classList.add('hidden'); if (!document.querySelector('.modal-overlay:not(.hidden)')) document.body.style.overflow = ''; }
  function msg(e) {
    var m = String((e && (e.message || e.error_description)) || e || 'Erreur inconnue');
    if (/Failed to fetch|NetworkError/i.test(m)) return 'Connexion impossible. Vérifiez votre réseau.';
    if (/JWT expired|Connexion requise/i.test(m)) return 'Session expirée : reconnectez-vous.';
    return m;
  }
  function rpc(nom, params) { return sb.rpc(nom, params || {}).then(function (r) { if (r.error) throw r.error; return r.data; }); }
  function date(d, heure) { var t = new Date(d); if (!d || !isFinite(t)) return '—'; return heure ? t.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : t.toLocaleDateString('fr-FR'); }
  function nb(n) { return Number(n || 0).toLocaleString('fr-FR'); }
  function icone(classe) { var i = document.createElement('i'); i.className = /\bfab\b/.test(classe) ? classe : 'fas ' + classe; return i; }
  function bouton(texte, classe, action, ico) { var b = el('button', { type: 'button', 'class': 'prod-act ' + (classe || 'prod-edit') }, [ico ? icone(ico) : null, ' ' + texte]); b.onclick = action; return b; }
  function lienBoutique(slug) { return location.origin + location.pathname.replace(/[^\/]*$/, '') + '?vendeur=' + encodeURIComponent(slug); }
  function badge(texte, classe) { return el('span', { 'class': 'badge ' + classe, text: texte }); }
  function executer(promesse, ok, apres) {
    occupe('Enregistrement…');
    return promesse.then(function (r) { if (ok) toast(ok); return apres ? apres(r) : r; })
      .catch(function (e) { toast(msg(e)); throw e; }).then(function (r) { occupe(false); return r; }, function () { occupe(false); });
  }

  /** Demande un texte (motif, nombre…) dans une petite fenêtre : renvoie une promesse (null si annulé).
      obligatoire : true = motif d'au moins 3 caractères ; un nombre = longueur minimale (1 pour une valeur chiffrée). */
  function demander(titre, aide, valeur, obligatoire) {
    var min = obligatoire === true ? 3 : (Number(obligatoire) || 0);
    return new Promise(function (ok) {
      $('motif-titre').textContent = titre; $('motif-aide').textContent = aide || '';
      var t = $('motif-texte'); t.value = valeur || '';
      ouvrir('modal-motif'); setTimeout(function () { t.focus(); }, 50);
      function fin(v) { $('form-motif').onsubmit = null; $('motif-annuler').onclick = null; fermer('modal-motif'); ok(v); }
      $('motif-annuler').onclick = function () { fin(null); };
      $('form-motif').onsubmit = function (e) { e.preventDefault(); var v = t.value.trim(); if (v.length < min) { t.focus(); return; } fin(v); };
    });
  }

  /* ───────────────────────────── État d'un vendeur (pastilles) ───────────────────────────── */
  var LIB_VERIF = { a_fournir: ['Sans documents', 'badge-off'], en_attente: ['Identité à vérifier', 'badge-review'], validee: ['Identité validée', 'badge-publie'], refusee: ['Documents refusés', 'badge-refuse'] };
  var LIB_ACCES = { non_demarre: ['Essai pas démarré', 'badge-off'], essai: ['Essai', 'badge-pending'], abonne: ['Abonné', 'badge-publie'], expire: ['Expiré', 'badge-refuse'] };
  function pastilles(v) {
    var e = v.etat || {}, p = [];
    p.push(e.publique ? badge('En ligne', 'badge-publie') : badge('Masquée', 'badge-off'));
    var lv = LIB_VERIF[v.verification]; if (lv) p.push(badge(lv[0], lv[1]));
    var la = LIB_ACCES[e.acces]; if (la) p.push(badge(la[0] + (e.acces === 'essai' || e.acces === 'abonne' ? ' · ' + e.jours_restants + ' j' : ''), la[1]));
    if (v.suspendu) p.push(badge('Suspendue', 'badge-refuse'));
    if ((v.doublons && v.doublons.length) || v.piece_supprimee) p.push(badge('⚠️ Pièce en double', 'badge-refuse'));
    if (v.push) p.push(badge('🔔 Notifications', 'badge-off'));
    if (v.paiement_en_attente) p.push(badge('Paiement à confirmer', 'badge-review'));
    if (v.messages_non_lus) p.push(badge(v.messages_non_lus + ' message(s)', 'badge-review'));
    if (v.type_boutique === 'auto') p.push(badge('Véhicules', 'badge-off'));
    if (v.analytics_actif) p.push(badge('📊 Bilan', 'badge-off'));
    if (v.verification === 'a_fournir' && e.verif_bloquee) p.push(badge('Vérification en retard', 'badge-refuse'));
    else if (v.verification === 'a_fournir' && e.verif_requise) p.push(badge('Vérif. : ' + e.verif_jours + ' j', 'badge-review'));
    return el('div', { 'class': 'pastilles' }, p);
  }
  function filtreCorrespond(v, f) {
    var e = v.etat || {};
    switch (f) {
      case 'a_verifier': return v.verification === 'en_attente';
      case 'sans_documents': return v.verification === 'a_fournir';
      case 'verif_retard': return !!e.verif_bloquee && v.verification === 'a_fournir';
      case 'refuses': return v.verification === 'refusee';
      case 'en_ligne': return e.publique;
      case 'essai': return e.acces === 'essai';
      case 'non_demarre': return e.acces === 'non_demarre';
      case 'abonnes': return e.acces === 'abonne';
      case 'expires': return e.acces === 'expire';
      case 'suspendus': return v.suspendu;
      case 'doublons': return !!((v.doublons && v.doublons.length) || v.piece_supprimee);
      default: return true;
    }
  }

  /* ───────────────────────────── Connexion ───────────────────────────── */
  function vue(nom) {
    ['vue-connexion', 'vue-refus'].forEach(function (id) { $(id).classList.toggle('hidden', id !== nom); });
    var connecte = nom === 'admin';
    $('onglets').classList.toggle('hidden', !connecte);
    $('btn-logout').classList.toggle('hidden', nom === 'vue-connexion'); $('btn-logout').classList.toggle('inline-flex', nom !== 'vue-connexion');
    ['tableau', 'vendeurs', 'paiements', 'messages', 'reglages', 'journal'].forEach(function (o) { $('onglet-' + o).classList.toggle('hidden', !connecte || o !== A.ongletActif); });
  }
  function cacherLoader() { var l = $('app-loader'); if (l) l.remove(); }
  function verifier(session) {
    occupe('Vérification de votre accès…');
    rpc('est_admin').then(function (ok) {
      if (!ok) { $('refus-email').textContent = (session.user && session.user.email) || ''; vue('vue-refus'); return; }
      vue('admin');
      return chargerTableau().then(function () { effacerDocuments(); demarrerSuivi(); suivreAncre(); });
    }).catch(function (e) { vue('vue-connexion'); erreur('login-error', msg(e)); }).then(function () { occupe(false); cacherLoader(); });
  }
  function connexion() {
    erreur('login-error', '');
    sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname, queryParams: { prompt: 'select_account' } } })
      .then(function (r) { if (r.error) erreur('login-error', msg(r.error)); });
  }
  function deconnexion() { clearInterval(A.timer); sb.auth.signOut().then(function () { A.vendeurs = null; vue('vue-connexion'); }); }

  /* ───────────────────────────── Onglets ───────────────────────────── */
  function changerOnglet(o) {
    A.ongletActif = o;
    Array.prototype.forEach.call(document.querySelectorAll('.onglet'), function (b) { b.classList.toggle('actif', b.getAttribute('data-onglet') === o); });
    vue('admin'); window.scrollTo(0, 0);
    if (o === 'vendeurs') { chargerVendeurs(false); chargerVendeurs(true).catch(function (e) { toast(msg(e)); }); }   // affichage immédiat, puis liste à jour
    if (o === 'paiements') chargerPaiements();
    if (o === 'messages') chargerConversations();
    if (o === 'reglages') chargerReglages();
    if (o === 'journal') chargerJournal();
  }

  /* ═════════════════════════════ TABLEAU DE BORD ═════════════════════════════ */
  function chargerTableau() {
    return rpc('admin_tableau').then(function (t) {
      A.tableau = t;
      var p = t.plateforme || {}; $('plateforme-nom').textContent = p.nom || cfg.plateforme.nom;
      var cases = [
        ['a_verifier', 'Identités à vérifier', 'a_verifier', true], ['paiements_en_attente', 'Paiements à confirmer', 'paiements', true],
        ['messages_non_lus', 'Messages non lus', 'messages', true], ['en_ligne', 'Boutiques en ligne', 'en_ligne'], ['total', 'Vendeurs inscrits', ''],
        ['essai', 'En essai', 'essai'], ['abonnes', 'Abonnés', 'abonnes'], ['expires', 'Expirés', 'expires'], ['suspendus', 'Suspendus', 'suspendus'],
        ['produits', 'Produits publiés', null], ['clics_commander', 'Clics « Commander »', null], ['nouveaux_7j', 'Nouveaux (7 jours)', null],
        ['doublons', 'Pièces en double', 'doublons', true]
      ];
      var z = $('kpis'); z.textContent = '';
      cases.forEach(function (c) {
        var n = t[c[0]] || 0, k = el('button', { type: 'button', 'class': 'kpi' + (c[3] && n ? ' alerte-k' : '') }, [el('strong', { text: nb(n) }), el('span', { text: c[1] })]);
        k.onclick = function () {
          if (c[2] === 'paiements' || c[2] === 'messages') return changerOnglet(c[2]);
          if (c[2] === null) return;
          $('v-filtre').value = c[2]; changerOnglet('vendeurs');
        };
        z.appendChild(k);
      });
      compteur('nb-a-verifier', t.a_verifier); compteur('nb-paiements', t.paiements_en_attente); compteur('nb-messages', t.messages_non_lus);
      document.title = (t.a_verifier + t.paiements_en_attente + t.messages_non_lus ? '(' + (t.a_verifier + t.paiements_en_attente + t.messages_non_lus) + ') ' : '') + 'Administration';
      invitationPush(t);
      rpc('admin_usage').then(dessinerUsage).catch(function () { $('usage').textContent = 'Usage indisponible (exécutez SQL/mises-a-jour/9).'; });
      return Promise.all([chargerVendeurs(true), listePaiements('en_attente', 10)]).then(function (r) {
        var zv = $('tb-verifier'); zv.textContent = '';
        var av = (A.vendeurs || []).filter(function (v) { return v.verification === 'en_attente'; }).slice(0, 8);
        if (!av.length) zv.appendChild(el('p', { 'class': 'text-sm text-slate-500', text: 'Rien à vérifier pour le moment.' }));
        av.forEach(function (v) { zv.appendChild(ligneVendeur(v)); });
        dessinerPaiementsDans($('tb-paiements'), r[1], true);
      });
    });
  }
  function compteur(id, n) { var c = $(id); c.textContent = String(n || 0); c.classList.toggle('hidden', !n); }
  function demarrerSuivi() {
    clearInterval(A.timer);
    A.timer = setInterval(function () { if (document.visibilityState === 'visible' && document.querySelector('.modal-overlay:not(.hidden)') === null) chargerTableau().catch(function () { }); }, 120000);
  }

  /** Documents d'identité à effacer (N jours après la validation) : fichiers supprimés du stockage privé, puis marqués effacés */
  function effacerDocuments() {
    var l = (A.tableau && A.tableau.docs_a_effacer) || []; if (!l.length) return;
    var chemins = [], ids = [];
    l.forEach(function (d) { ids.push(d.vendeur_id); (d.chemins || []).forEach(function (c) { chemins.push(c); }); });
    (chemins.length ? sb.storage.from('identites').remove(chemins) : Promise.resolve({})).then(function (r) {
      if (r && r.error) throw r.error;
      return rpc('admin_docs_effaces', { p_vendeurs: ids });
    }).then(function () { toast(ids.length + ' dossier(s) d’identité effacé(s) automatiquement (conservation terminée).'); }).catch(function () { /* on réessaiera à la prochaine ouverture */ });
  }

  /* ═════════════════════════════ VENDEURS ═════════════════════════════ */
  function chargerVendeurs(force) {
    if (A.vendeurs && !force) { dessinerVendeurs(); return Promise.resolve(A.vendeurs); }
    return rpc('admin_vendeurs').then(function (l) { A.vendeurs = l || []; dessinerVendeurs(); return A.vendeurs; });
  }
  function ligneVendeur(v) {
    var logo = el('span', { 'class': 'logo' }); var u = NB.urlImage(v.logo_url);
    if (u) logo.appendChild(el('img', { src: u, alt: '', loading: 'lazy' })); else logo.textContent = (v.nom || '?').charAt(0).toUpperCase();
    var b = el('button', { type: 'button', 'class': 'ligne-v' }, [logo, el('span', { 'class': 'min-w-0 flex-1' }, [
      el('strong', { 'class': 'block truncate text-brand-navy', text: v.nom }),
      el('span', { 'class': 'block text-xs text-slate-500 truncate', text: '?vendeur=' + v.slug + ' · ' + v.email + (v.ville ? ' · ' + v.ville : '') + ' · ' + v.nb_produits + '/' + v.max_produits + ' produits' }),
      pastilles(v)])]);
    b.onclick = function () { ouvrirFiche(v.id); };
    return b;
  }
  var timerRecherche = null;
  function dessinerVendeurs() {
    var z = $('v-liste'); if (!z || !A.vendeurs) return;
    var q = $('v-recherche').value.trim().toLowerCase(), f = $('v-filtre').value;
    var l = A.vendeurs.filter(function (v) {
      if (!filtreCorrespond(v, f)) return false;
      if (!q) return true;
      return [v.nom, v.slug, v.email, v.ville, v.whatsapp, v.proprietaire].join(' ').toLowerCase().indexOf(q) >= 0;
    });
    $('nb-vendeurs').textContent = '(' + l.length + (l.length !== A.vendeurs.length ? ' / ' + A.vendeurs.length : '') + ')';
    z.textContent = '';
    if (!l.length) { z.appendChild(el('p', { 'class': 'text-sm text-slate-500 text-center py-6', text: A.vendeurs.length ? 'Aucun vendeur ne correspond.' : 'Aucun vendeur inscrit pour le moment.' })); return; }
    var frag = document.createDocumentFragment();
    l.slice(0, 300).forEach(function (v) { frag.appendChild(ligneVendeur(v)); });
    z.appendChild(frag);
    if (l.length > 300) z.appendChild(el('p', { 'class': 'text-xs text-slate-500 text-center', text: '300 premiers affichés : affinez la recherche.' }));
  }
  function vendeurParId(id) { return (A.vendeurs || []).filter(function (v) { return v.id === id; })[0]; }
  /** Après une action : relit la liste et le tableau, puis rouvre la fiche à jour */
  function actualiserApres(id) {
    return Promise.all([chargerVendeurs(true), chargerTableau()]).then(function () { if (id && !$('modal-vendeur').classList.contains('hidden')) dessinerFiche(id); });
  }

  /* ── Fiche vendeur ── */
  function ouvrirFiche(id) { ouvrir('modal-vendeur'); dessinerFiche(id); }
  function dessinerFiche(id) {
    var v = vendeurParId(id); if (!v) { fermer('modal-vendeur'); return; }
    A.fiche = id;
    var e = v.etat || {}, z = $('mv-contenu'); z.textContent = '';
    var wa = NB.chiffres(v.whatsapp);
    z.appendChild(el('h2', { id: 'mv-titre', 'class': 'text-xl font-extrabold text-brand-navy pr-10', text: v.nom }));
    z.appendChild(el('p', { 'class': 'text-sm text-slate-600 break-all' }, [el('a', { href: lienBoutique(v.slug), target: '_blank', rel: 'noopener', 'class': 'text-brand font-bold underline', text: '?vendeur=' + v.slug }), ' · ' + v.email + (v.reclame ? '' : ' (compte pas encore relié)')]));
    z.appendChild(el('p', { 'class': 'text-sm text-slate-600 mt-1', text: [v.proprietaire, v.ville, v.localisation].filter(Boolean).join(' · ') + (v.proprietaire || v.ville ? ' · ' : '') + 'Inscrit le ' + date(v.cree_le) }));
    z.appendChild(pastilles(v));
    var actions = el('div', { 'class': 'flex flex-wrap gap-2 mt-3' });
    if (wa) actions.appendChild(el('a', { 'class': 'prod-act prod-hide', href: 'https://wa.me/' + wa, target: '_blank', rel: 'noopener' }, [icone('fab fa-whatsapp'), ' WhatsApp']));
    actions.appendChild(bouton('Écrire', 'prod-edit', function () { ouvrirConversation(v.id); }, 'fa-comment-dots'));
    z.appendChild(actions);

    // — Identité —
    var si = el('div', { 'class': 'section-v' }, [el('h3', { text: 'Identité' })]);
    var id_ = v.identite;
    if (!id_) si.appendChild(el('p', { 'class': 'text-sm text-slate-500', text: 'Aucun document envoyé.' + (e.verif_limite
      ? (e.verif_bloquee ? ' Délai dépassé depuis le ' + date(e.verif_limite) + ' : boutique bloquée jusqu’à l’envoi.'
                         : ' À envoyer avant le ' + date(e.verif_limite) + (e.verif_requise ? ' (demande faite au vendeur).' : ' (demande le ' + date(e.verif_annonce) + ').')) : '') }));
    else {
      si.appendChild(el('p', { 'class': 'text-sm text-slate-600', text: id_.piece_type + (id_.piece_fin ? ' n° …' + id_.piece_fin : '') + ' · envoyé le ' + date(id_.envoye_le, true) + (id_.supprime_le ? ' · documents effacés le ' + date(id_.supprime_le) : '') }));
      if (v.piece_supprimee) si.appendChild(el('div', { 'class': 'alerte alerte-rouge mt-2' }, [el('strong', { text: '⚠️ Pièce déjà utilisée par une boutique supprimée. ' }),
        el('span', { text: 'L’essai gratuit n’a pas été accordé une seconde fois.' })]));
      if (v.doublons && v.doublons.length) {
        var al = el('div', { 'class': 'alerte alerte-rouge mt-2' }, [el('strong', { text: '⚠️ Même pièce d’identité que : ' }), el('span', { text: v.doublons.map(function (o) { return o.nom + ' (?vendeur=' + o.slug + ')'; }).join(', ') + '. Comparez les selfies ; l’essai gratuit n’a pas été accordé à la boutique la plus récente.' })]);
        v.doublons.forEach(function (o) { var b = el('button', { type: 'button', text: 'Voir ' + o.nom }); b.onclick = function () { dessinerFiche(o.id); }; al.appendChild(el('div', {}, [b])); });
        si.appendChild(al);
      }
      if (v.verification === 'refusee' && v.motif_refus) si.appendChild(el('p', { 'class': 'text-sm text-red-700', text: 'Refusé : ' + v.motif_refus }));
      if (id_.piece_chemin || id_.selfie_chemin) {
        var docs = el('div', { 'class': 'docs mt-2' });
        [[id_.piece_chemin, 'Pièce'], [id_.selfie_chemin, 'Selfie']].forEach(function (d) {
          if (!d[0]) return;
          var b = el('button', { type: 'button', 'aria-label': 'Agrandir : ' + d[1] }, [el('small', { text: d[1] })]);
          docs.appendChild(b);
          sb.storage.from('identites').createSignedUrl(d[0], 600).then(function (r) {     // lien temporaire (10 min) vers le stockage privé
            if (r.error || !r.data) { b.appendChild(el('span', { 'class': 'text-xs text-red-600 p-2 block', text: 'Document indisponible' })); return; }
            var u = r.data.signedUrl; b.insertBefore(el('img', { src: u, alt: d[1] }), b.firstChild);
            b.onclick = function () { $('photo-grande').src = u; ouvrir('modal-photo'); };
          });
        });
        si.appendChild(docs);
      }
    }
    var bv = el('div', { 'class': 'flex flex-wrap gap-2 mt-3' });
    if (v.verification !== 'validee' && id_) bv.appendChild(bouton('Valider l’identité', 'prod-edit', function () { executer(rpc('admin_verifier', { p_vendeur: v.id, p_decision: 'validee' }), 'Identité validée ✓', function () { return actualiserApres(v.id); }); }, 'fa-check'));
    if (id_ && v.verification !== 'refusee') bv.appendChild(bouton(v.verification === 'validee' ? 'Revérifier : refuser' : 'Refuser', 'prod-del', function () {
      demander('Refuser les documents', 'Le vendeur verra ce motif et pourra renvoyer ses photos. Sa boutique est masquée tant que ce n’est pas fait.', '', true).then(function (m) {
        if (m) executer(rpc('admin_verifier', { p_vendeur: v.id, p_decision: 'refusee', p_motif: m }), 'Documents refusés', function () { return actualiserApres(v.id); });
      });
    }, 'fa-times'));
    si.appendChild(bv); z.appendChild(si);

    // — Accès : essai / abonnement / limite —
    var sa = el('div', { 'class': 'section-v' }, [el('h3', { text: 'Essai, abonnement et limite' })]);
    var texteAcces = { non_demarre: 'Essai de ' + v.essai_jours + ' jours, pas encore démarré (aucun produit ajouté).', essai: 'Essai : ' + e.jours_restants + ' jour(s) restant(s), fin le ' + date(e.fin) + '.',
                       abonne: 'Abonné (' + (v.formule_nom || 'abonnement') + ') jusqu’au ' + date(e.fin) + '.', expire: 'Expiré depuis le ' + date(e.fin) + ' : boutique masquée aux visiteurs.' }[e.acces] || '';
    sa.appendChild(el('p', { 'class': 'text-sm text-slate-700', text: texteAcces }));
    sa.appendChild(el('p', { 'class': 'text-sm text-slate-600', text: 'Produits : ' + v.nb_produits + ' / ' + v.max_produits + (v.nb_masques_admin ? ' (' + v.nb_masques_admin + ' masqué(s) par vous)' : '') + ' · Clics « Commander » : ' + nb(v.clics_commander) +
      (v.clics_30j != null ? ' · Fiches produits ouvertes (30 j) : ' + nb(v.clics_30j) : '') }));
    var ba = el('div', { 'class': 'flex flex-wrap gap-2 mt-3' });
    ba.appendChild(bouton('Essai +7 j', 'prod-hide', function () { executer(rpc('admin_prolonger_essai', { p_vendeur: v.id, p_jours: 7 }), 'Essai prolongé de 7 jours ✓', function () { return actualiserApres(v.id); }); }, 'fa-gift'));
    ba.appendChild(bouton('Essai : autre durée', 'prod-hide', function () {
      demander('Prolonger (ou raccourcir) l’essai', 'Nombre de jours à ajouter (ex. 14) ou à retirer (ex. -3).', '14', 1).then(function (m) {
        var j = parseInt(m, 10); if (!m) return; if (!j) return toast('Nombre de jours invalide.');
        executer(rpc('admin_prolonger_essai', { p_vendeur: v.id, p_jours: j }), 'Essai modifié ✓', function () { return actualiserApres(v.id); });
      });
    }, 'fa-hourglass-half'));
    ba.appendChild(bouton('Activer l’abonnement', 'prod-edit', function () { activerAbonnement(v); }, 'fa-crown'));
    if (v.analytics_actif !== undefined) ba.appendChild(bouton(v.analytics_actif ? 'Désactiver le bilan des clics' : 'Activer le bilan des clics', v.analytics_actif ? 'prod-hide' : 'prod-edit', function () {
      executer(rpc('admin_analytics', { p_vendeur: v.id, p_actif: !v.analytics_actif }), v.analytics_actif ? 'Bilan des clics désactivé' : 'Bilan des clics activé ✓ Le vendeur est prévenu.', function () { return actualiserApres(v.id); });
    }, 'fa-chart-bar'));
    if (e.acces === 'abonne') ba.appendChild(bouton('Arrêter l’abonnement', 'prod-del', function () {
      if (!window.confirm('Arrêter l’abonnement de « ' + v.nom + ' » maintenant ? Sa boutique sera masquée aux visiteurs.')) return;
      executer(rpc('admin_activer', { p_vendeur: v.id, p_jours: 0 }), 'Abonnement arrêté', function () { return actualiserApres(v.id); });
    }, 'fa-stop'));
    ba.appendChild(bouton('Limite de produits', 'prod-hide', function () {
      demander('Limite de produits', 'Nombre maximum de produits pour « ' + v.nom + ' » (0 à 5000). Elle a ' + v.nb_produits + ' produit(s).', String(v.max_produits), 1).then(function (m) {
        if (m === null) return; var n = parseInt(m, 10); if (!(n >= 0 && n <= 5000)) return toast('Limite invalide (0 à 5000).');
        executer(rpc('admin_limite', { p_vendeur: v.id, p_max: n }), 'Limite : ' + n + ' produits ✓', function () { return actualiserApres(v.id); });
      });
    }, 'fa-box-open'));
    sa.appendChild(ba); z.appendChild(sa);

    // — Modération —
    var sm = el('div', { 'class': 'section-v' }, [el('h3', { text: 'Modération' })]);
    if (v.suspendu) sm.appendChild(el('p', { 'class': 'text-sm text-red-700', text: 'Suspendue : ' + v.motif_suspension }));
    sm.appendChild(el('div', { 'class': 'flex flex-wrap gap-2' }, [v.suspendu
      ? bouton('Réactiver la boutique', 'prod-edit', function () { executer(rpc('admin_suspendre', { p_vendeur: v.id, p_suspendre: false }), 'Boutique réactivée ✓', function () { return actualiserApres(v.id); }); }, 'fa-check')
      : bouton('Suspendre la boutique', 'prod-del', function () {
          demander('Suspendre la boutique', 'Motif visible par le vendeur (ex. document non conforme, produit interdit). La boutique est masquée immédiatement.', '', true).then(function (m) {
            if (m) executer(rpc('admin_suspendre', { p_vendeur: v.id, p_suspendre: true, p_motif: m }), 'Boutique suspendue', function () { return actualiserApres(v.id); });
          });
        }, 'fa-ban')]));
    var zp = el('div', { 'class': 'space-y-2 mt-3' }, [el('p', { 'class': 'text-sm text-slate-500', text: 'Chargement des produits…' })]);
    sm.appendChild(zp); z.appendChild(sm);
    chargerProduitsVendeur(v, zp);

    // — Zone sensible —
    var sd = el('div', { 'class': 'section-v' }, [el('h3', { 'class': 'text-red-700', text: 'Supprimer ce vendeur' }),
      el('p', { 'class': 'text-xs text-slate-500', text: 'Supprime définitivement la boutique, ses produits, ses photos, ses documents et ses messages. Irréversible.' })]);
    sd.appendChild(el('div', { 'class': 'mt-2' }, [bouton('Supprimer définitivement', 'prod-del', function () { supprimerVendeur(v); }, 'fa-trash')]));
    z.appendChild(sd);
  }

  function chargerProduitsVendeur(v, zp) {
    sb.from('produits').select('id,nom,prix,images,miniatures,visible,masque_admin,motif_masque').eq('vendeur_id', v.id).order('cree_le', { ascending: false }).limit(200).then(function (r) {
      if (A.fiche !== v.id) return;
      zp.textContent = '';
      if (r.error) { zp.appendChild(el('p', { 'class': 'form-error', text: msg(r.error) })); return; }
      if (!r.data.length) { zp.appendChild(el('p', { 'class': 'text-sm text-slate-500', text: 'Aucun produit.' })); return; }
      r.data.forEach(function (p) {
        var img = NB.miniature(p, 0);
        var info = el('div', { 'class': 'min-w-0 flex-1' }, [el('strong', { 'class': 'block truncate text-sm', text: p.nom }),
          el('span', { 'class': 'text-xs text-slate-500', text: NB.prix(p.prix) + (p.visible ? '' : ' · masqué par le vendeur') }),
          p.masque_admin ? el('span', { 'class': 'block text-xs text-red-700', text: 'Masqué par vous : ' + p.motif_masque }) : null]);
        var act = p.masque_admin
          ? bouton('Rétablir', 'prod-edit', function () { executer(rpc('admin_masquer_produit', { p_produit: p.id, p_masquer: false }), 'Produit rétabli ✓', function () { return actualiserApres(v.id); }); }, 'fa-eye')
          : bouton('Masquer', 'prod-del', function () {
              demander('Masquer « ' + p.nom + ' »', 'Motif visible par le vendeur (ex. produit interdit, contrefaçon, photo inappropriée). Le vendeur ne pourra pas le rétablir lui-même.', '', true).then(function (m) {
                if (m) executer(rpc('admin_masquer_produit', { p_produit: p.id, p_masquer: true, p_motif: m }), 'Produit masqué', function () { return actualiserApres(v.id); });
              });
            }, 'fa-eye-slash');
        zp.appendChild(el('div', { 'class': 'mini-prod' + (p.masque_admin ? ' masque' : '') }, [img ? el('img', { src: img, alt: '', loading: 'lazy' }) : el('span', { 'class': 'w-12 h-12' }), info, act]));
      });
    });
  }

  function activerAbonnement(v) {
    chargerFormules().then(function () {
      var noms = A.formules.map(function (f) { return f.nom + ' (' + f.duree_jours + ' j, ' + f.max_produits + ' produits)'; }).join(' · ');
      demander('Activer l’abonnement', 'Indiquez le NOM d’une formule (' + (noms || 'aucune') + ') ou un nombre de jours (ex. 30). Les jours s’ajoutent à l’abonnement en cours.', A.formules[0] ? A.formules[0].nom : '30', 1).then(function (m) {
        if (!m) return;
        var f = A.formules.filter(function (x) { return x.nom.toLowerCase() === m.toLowerCase(); })[0], j = parseInt(m, 10);
        var params = f ? { p_vendeur: v.id, p_jours: f.duree_jours, p_formule: f.nom, p_max: f.max_produits } : (j > 0 ? { p_vendeur: v.id, p_jours: j, p_formule: 'Abonnement', p_max: null } : null);
        if (!params) return toast('Formule inconnue ou nombre de jours invalide.');
        executer(rpc('admin_activer', params), 'Abonnement activé ✓', function () { return actualiserApres(v.id); });
      });
    });
  }

  function supprimerVendeur(v) {
    demander('Supprimer « ' + v.nom + ' »', 'Pour confirmer, écrivez le lien de la boutique : ' + v.slug, '', 1).then(function (m) {
      if (m === null) return;
      if (m.trim().toLowerCase() !== v.slug) return toast('Le lien ne correspond pas : rien n’a été supprimé.');
      occupe('Suppression des fichiers…');
      rpc('admin_fichiers_vendeur', { p_vendeur: v.id }).then(function (f) {
        var p1 = f.images && f.images.length ? sb.storage.from('boutique-images').remove(f.images) : Promise.resolve();
        var p2 = f.identites && f.identites.length ? sb.storage.from('identites').remove(f.identites) : Promise.resolve();
        var p3 = NB.photos.r2 ? NB.photos.appel('DELETE', '', JSON.stringify({ prefixe: v.id + '/' }), 'application/json').catch(function () { }) : Promise.resolve();
        return Promise.all([p1, p2, p3]);
      }).then(function () { return rpc('admin_supprimer_vendeur', { p_vendeur: v.id }); })
        .then(function () { fermer('modal-vendeur'); toast('Vendeur supprimé.'); return actualiserApres(null); })
        .catch(function (e) { toast(msg(e)); }).then(function () { occupe(false); });
    });
  }

  /* ═════════════════════════════ PAIEMENTS ═════════════════════════════ */
  function listePaiements(statut, n) {
    var q = sb.from('paiements').select('*').order('cree_le', { ascending: false }).limit(n || 50);
    if (statut) q = q.eq('statut', statut);
    return q.then(function (r) { if (r.error) throw r.error; return r.data || []; });
  }
  function nomVendeur(id) { var v = vendeurParId(id); return v ? v.nom + ' (?vendeur=' + v.slug + ')' : 'Vendeur supprimé'; }
  function dessinerPaiementsDans(z, liste, compact) {
    z.textContent = '';
    if (!liste.length) { z.appendChild(el('p', { 'class': 'text-sm text-slate-500', text: 'Aucun paiement en attente.' })); return; }
    liste.forEach(function (p) {
      var carte = el('div', { 'class': 'carte-a' }, [
        el('div', { 'class': 'flex justify-between gap-2' }, [el('strong', { 'class': 'text-brand-navy', text: nomVendeur(p.vendeur_id) }), el('strong', { 'class': 'text-deal whitespace-nowrap', text: NB.prix(p.montant) })]),
        el('p', { 'class': 'text-sm text-slate-600', text: 'Formule ' + p.formule_nom + ' (' + p.duree_jours + ' j, ' + p.max_produits + ' produits) · ' + date(p.cree_le, true) }),
        el('p', { 'class': 'text-sm' }, [el('strong', { text: p.operateur }), ' · Réf. ', el('strong', { 'class': 'font-mono', text: p.reference }), ' · Payé par +' + p.telephone])]);
      var b = el('div', { 'class': 'flex flex-wrap gap-2 mt-2' }, [
        bouton('Confirmer', 'prod-edit', function () {
          if (!window.confirm('Avez-vous bien reçu ' + NB.prix(p.montant) + ' (réf. ' + p.reference + ') ? L’abonnement sera activé.')) return;
          executer(rpc('admin_traiter_paiement', { p_paiement: p.id, p_accepter: true }), 'Paiement confirmé, abonnement activé ✓', apresPaiement);
        }, 'fa-check'),
        bouton('Refuser', 'prod-del', function () {
          demander('Refuser le paiement', 'Motif visible par le vendeur (ex. référence introuvable, montant incomplet).', '', true).then(function (m) {
            if (m) executer(rpc('admin_traiter_paiement', { p_paiement: p.id, p_accepter: false, p_motif: m }), 'Paiement refusé', apresPaiement);
          });
        }, 'fa-times')]);
      if (!compact) b.appendChild(bouton('Fiche du vendeur', 'prod-hide', function () { ouvrirFiche(p.vendeur_id); }, 'fa-store'));
      carte.appendChild(b); z.appendChild(carte);
    });
  }
  function apresPaiement() { return chargerTableau().then(function () { if (A.ongletActif === 'paiements') chargerPaiements(); }); }
  function chargerPaiements() {
    return Promise.all([listePaiements('en_attente', 100), listePaiements(null, 60), chargerVendeurs(false)]).then(function (r) {
      dessinerPaiementsDans($('p-attente'), r[0], false);
      var h = $('p-historique'); h.textContent = '';
      r[1].filter(function (p) { return p.statut !== 'en_attente'; }).forEach(function (p) {
        var st = { confirme: '✅ confirmé', refuse: '❌ refusé', en_cours: '⏳ paiement en cours', abandonne: '⚪ non terminé' }[p.statut] || p.statut;
        h.appendChild(el('p', { 'class': 'py-1 border-b border-slate-100 text-slate-600', text: date(p.cree_le) + ' · ' + nomVendeur(p.vendeur_id) + ' · ' + p.formule_nom + ' · ' + NB.prix(p.montant) + ' · ' + st +
          (p.methode === 'fedapay' ? ' · ⚡ FedaPay' + (p.mode === 'test' ? ' (test)' : '') + (p.fournisseur_id ? ' n°' + p.fournisseur_id : '') + (p.statut === 'confirme' && p.operateur ? ' · ' + p.operateur : '') : '') +
          (p.motif && p.statut === 'refuse' ? ' (' + p.motif + ')' : '') }));
      });
      if (!h.childNodes.length) h.appendChild(el('p', { 'class': 'text-slate-500', text: 'Aucun paiement traité pour le moment.' }));
    }).catch(function (e) { toast(msg(e)); });
  }

  /* ═════════════════════════════ MESSAGES ═════════════════════════════ */
  function chargerConversations() {
    return Promise.all([rpc('admin_conversations'), chargerVendeurs(false)]).then(function (r) {
      var z = $('m-conversations'); z.textContent = '';
      if (!r[0].length) { z.appendChild(el('p', { 'class': 'text-sm text-slate-500 text-center py-6', text: 'Aucune conversation. Touchez « Nouveau » pour écrire à un vendeur ou à tous.' })); return; }
      r[0].forEach(function (c) {
        var b = el('button', { type: 'button', 'class': 'ligne-v' }, [el('span', { 'class': 'min-w-0 flex-1' }, [
          el('span', { 'class': 'flex justify-between gap-2' }, [el('strong', { 'class': 'truncate text-brand-navy', text: c.nom }), el('span', { 'class': 'text-xs text-slate-400 whitespace-nowrap', text: date(c.date, true) })]),
          el('span', { 'class': 'block text-sm text-slate-600 truncate', text: (c.de_admin ? 'Vous : ' : '') + c.dernier }),
          c.non_lus ? el('span', { 'class': 'pastilles' }, [badge(c.non_lus + ' non lu(s)', 'badge-review')]) : null])]);
        b.onclick = function () { ouvrirConversation(c.vendeur_id); };
        z.appendChild(b);
      });
    }).catch(function (e) { toast(msg(e)); });
  }
  /** id = vendeur précis (conversation) ; id = null = nouveau message (choix du destinataire, « tous » possible) */
  function ouvrirConversation(id) {
    A.conv = id; erreur('conv-error', ''); $('conv-texte').value = '';
    var fil = $('conv-fil'); fil.textContent = ''; fil.classList.toggle('hidden', !id);
    $('conv-choix').classList.toggle('hidden', !!id);
    if (!id) {
      $('conv-titre').textContent = 'Nouveau message';
      var s = $('conv-dest'); s.textContent = '';
      s.appendChild(el('option', { value: '', text: '📣 Tous les vendeurs (' + (A.vendeurs || []).length + ')' }));
      (A.vendeurs || []).forEach(function (v) { s.appendChild(el('option', { value: v.id, text: v.nom + ' — ' + v.slug })); });
    } else {
      var v = vendeurParId(id); $('conv-titre').textContent = v ? v.nom : 'Conversation';
      fil.appendChild(el('p', { 'class': 'text-sm text-slate-500', text: 'Chargement…' }));
      sb.from('messages').select('*').eq('vendeur_id', id).order('cree_le', { ascending: false }).limit(100).then(function (r) {
        fil.textContent = '';
        (r.data || []).slice().reverse().forEach(function (m) { fil.appendChild(el('div', { 'class': 'bulle ' + (m.de_admin ? 'bulle-moi' : 'bulle-admin') }, [m.texte, el('time', { text: (m.de_admin ? 'Vous · ' : 'Vendeur · ') + date(m.cree_le, true) })])); });
        if (!fil.childNodes.length) fil.appendChild(el('p', { 'class': 'text-sm text-slate-500', text: 'Aucun message pour le moment.' }));
        fil.scrollTop = fil.scrollHeight;
        if ((r.data || []).some(function (m) { return !m.de_admin && !m.lu; })) rpc('admin_marquer_lus', { p_vendeur: id }).then(function () { chargerTableau(); if (A.ongletActif === 'messages') chargerConversations(); }).catch(function () { });
      });
    }
    ouvrir('modal-conv');
  }
  function envoyerConversation(ev) {
    ev.preventDefault(); erreur('conv-error', '');
    var texte = $('conv-texte').value.trim(); if (!texte) return erreur('conv-error', 'Écrivez votre message.');
    var dest = A.conv || $('conv-dest').value || null;
    var type = A.conv ? 'message' : (document.querySelector('input[name="conv-type"]:checked') || {}).value || 'message';
    if (!dest && !window.confirm('Envoyer à TOUS les vendeurs (' + (A.vendeurs || []).length + ') ?')) return;
    var btn = $('btn-conv-envoyer'); btn.disabled = true;
    rpc('admin_envoyer', { p_vendeur: dest, p_texte: texte, p_type: type, p_titre: $('conv-annonce-titre').value.trim() }).then(function (n) {
      toast((type === 'annonce' ? 'Annonce envoyée' : 'Message envoyé') + ' à ' + n + ' vendeur' + (n > 1 ? 's' : '') + ' ✓');
      if (A.conv) ouvrirConversation(A.conv); else fermer('modal-conv');
      if (A.ongletActif === 'messages') chargerConversations();
    }).catch(function (e) { erreur('conv-error', msg(e)); }).then(function () { btn.disabled = false; });
  }

  /* ═════════════════════════════ RÉGLAGES + FORMULES ═════════════════════════════ */
  function chargerReglages() {
    var p = (A.tableau && A.tableau.plateforme) || {};
    $('r-nom').value = p.nom || ''; $('r-inscriptions').checked = p.inscriptions_ouvertes !== false; $('r-annuaire').checked = p.annuaire_actif !== false;
    dessinerPush(); dessinerR2();
    Array.prototype.forEach.call(document.querySelectorAll('input[name="r-publication"]'), function (r) { r.checked = r.value === p.publication; });
    $('r-essai').value = p.essai_jours; $('r-max').value = p.max_produits_defaut; $('r-docs').value = p.docs_conservation_jours;
    var progressif = p.kyc_annonce_jours != null;           // base avec le script 11
    $('r-bonus').value = progressif ? p.essai_bonus_jours : ''; $('r-kyc-annonce').value = progressif ? p.kyc_annonce_jours : ''; $('r-kyc-delai').value = progressif ? p.kyc_delai_jours : '';
    ['r-bonus', 'r-kyc-annonce', 'r-kyc-delai', 'r-analytics', 'btn-bilan-tous', 'btn-bilan-aucun'].forEach(function (id) { $(id).disabled = !progressif; });
    $('r-analytics').checked = !!p.analytics_nouveaux;
    majCalendrier();
    chargerAccueil(p);
    chargerPaiementAuto();
    $('r-pnum').value = p.paiement_numero || ''; $('r-pnom').value = p.paiement_nom || ''; $('r-pinst').value = p.paiement_instructions || ''; $('r-support').value = p.whatsapp_support || '';
    $('tous-limite').value = p.max_produits_defaut || '';
    chargerFormules().then(dessinerFormules);
  }
  function enregistrerReglages(ev) {
    ev.preventDefault(); erreur('reglages-error', '');
    var entier = function (id, min, max) { var n = parseInt($(id).value, 10); return n >= min && n <= max ? n : NaN; };
    var d = { nom: $('r-nom').value.trim(), publication: (document.querySelector('input[name="r-publication"]:checked') || {}).value, inscriptions_ouvertes: $('r-inscriptions').checked, annuaire_actif: $('r-annuaire').checked,
              essai_jours: entier('r-essai', 0, 365), max_produits_defaut: entier('r-max', 1, 5000), docs_conservation_jours: entier('r-docs', 0, 3650),
              paiement_numero: NB.chiffres($('r-pnum').value), paiement_nom: $('r-pnom').value.trim(), paiement_instructions: $('r-pinst').value.trim(), whatsapp_support: NB.chiffres($('r-support').value) };
    if (!$('r-bonus').disabled) {
      d.essai_bonus_jours = entier('r-bonus', 0, 365); d.kyc_annonce_jours = entier('r-kyc-annonce', 1, 365); d.kyc_delai_jours = entier('r-kyc-delai', 1, 60);
      d.analytics_nouveaux = $('r-analytics').checked;
      if (isNaN(d.essai_bonus_jours) || isNaN(d.kyc_annonce_jours) || isNaN(d.kyc_delai_jours)) return erreur('reglages-error', 'Vérifiez le calendrier : jours offerts 0 à 365, vérification demandée du 1er au 365e jour, délai 1 à 60 jours.');
    }
    if (d.nom.length < 2) return erreur('reglages-error', 'Indiquez le nom de la plateforme.');
    if (!d.publication) return erreur('reglages-error', 'Choisissez le mode de publication.');
    if (isNaN(d.essai_jours) || isNaN(d.max_produits_defaut) || isNaN(d.docs_conservation_jours)) return erreur('reglages-error', 'Vérifiez les nombres (essai 0 à 365 jours, limite 1 à 5000, documents 0 à 3650 jours).');
    if (d.paiement_numero && (d.paiement_numero.length < 8 || d.paiement_numero.length > 15)) return erreur('reglages-error', 'Numéro Mobile Money : 8 à 15 chiffres avec l’indicatif.');
    if (d.whatsapp_support && (d.whatsapp_support.length < 8 || d.whatsapp_support.length > 15)) return erreur('reglages-error', 'WhatsApp du support : 8 à 15 chiffres avec l’indicatif.');
    executer(rpc('admin_reglages', { p: d }), 'Réglages enregistrés ✓', function (pl) { if (A.tableau) A.tableau.plateforme = pl; $('plateforme-nom').textContent = pl.nom; return chargerTableau(); })
      .catch(function (e) { erreur('reglages-error', msg(e)); });
  }
  /** Résumé du calendrier, recalculé à chaque saisie */
  function majCalendrier() {
    var n = function (id) { return parseInt($(id).value, 10); };
    var e = n('r-essai'), b = n('r-bonus'), a = n('r-kyc-annonce'), dl = n('r-kyc-delai'), z = $('r-calendrier');
    if ([e, b, a, dl].some(isNaN)) { z.textContent = ''; return; }
    z.textContent = 'Jour 0 : boutique en ligne, ' + e + ' jours d’essai. Jour ' + a + ' : vérification demandée. Jour ' + (a + dl) + ' : boutique bloquée si rien n’est envoyé. Après l’envoi : essai de ' + (e + b) + ' jours au total.';
  }
  function bilanPourTous(actif) {
    if (!window.confirm(actif ? 'Activer le bilan des clics pour TOUTES les boutiques ? Chaque vendeur concerné sera prévenu.' : 'Désactiver le bilan des clics pour toutes les boutiques ?')) return;
    executer(rpc('admin_analytics', { p_vendeur: null, p_actif: actif }), actif ? 'Bilan activé pour toutes les boutiques ✓' : 'Bilan désactivé pour toutes les boutiques', function () { return actualiserApres(null); });
  }

  /* ── Paiement automatique (FedaPay) ── */
  function jetonAdmin() { return sb.auth.getSession().then(function (r) { return r.data && r.data.session ? r.data.session.access_token : ''; }); }
  function chargerPaiementAuto() {
    var carte = $('carte-paiement');
    $('pay-webhook').textContent = window.location.origin + '/api/fedapay-webhook';
    rpc('admin_paiement_config').then(function (c) {
      A.paie = c; carte.classList.remove('hidden');
      $('pay-auto').checked = !!c.auto; $('pay-mode').value = c.mode; $('pay-frais').value = c.frais_pct; $('pay-manuel').checked = c.manuel !== false;
      $('pay-secret').textContent = c.secret;
      $('pay-statut').textContent = (c.auto ? '✅ Activé' : '⏸️ Désactivé') + ' · mode ' + (c.mode === 'reel' ? 'RÉEL' : 'test') +
        ' · 30 derniers jours : ' + c.recus_30j + ' paiement(s) automatique(s), ' + NB.prix(c.montant_30j) + '.';
    }).catch(function () { carte.classList.add('hidden'); });            // base sans le script 12
  }
  function enregistrerPaiementAuto() {
    erreur('pay-error', '');
    var fr = parseFloat(String($('pay-frais').value).replace(',', '.'));
    if (isNaN(fr) || fr < 0 || fr > 10) return erreur('pay-error', 'Frais : entre 0 et 10 %.');
    if ($('pay-auto').checked && $('pay-mode').value === 'reel' && !window.confirm('Activer les paiements RÉELS ? Faites d’abord un essai complet en mode test (GUIDE-PAIEMENT.md).')) return;
    if (!$('pay-auto').checked && !$('pay-manuel').checked) return erreur('pay-error', 'Gardez au moins un moyen de paiement : automatique ou manuel.');
    executer(rpc('admin_reglages', { p: { paiement_auto: $('pay-auto').checked, paiement_mode: $('pay-mode').value, paiement_frais_pct: Math.round(fr * 100) / 100, paiement_manuel: $('pay-manuel').checked } }),
      'Paiement automatique enregistré ✓', function () { return chargerPaiementAuto(); });
  }
  function testerPaiementAuto() {
    var z = $('pay-test-res'); z.textContent = ''; z.appendChild(el('li', { text: 'Test en cours…' }));
    var ligne = function (ok, t) { z.appendChild(el('li', { text: (ok ? '✅ ' : '❌ ') + t })); };
    jetonAdmin().then(function (j) { return fetch('/api/paiement?test=1', { headers: { Authorization: 'Bearer ' + j } }); }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        z.textContent = '';
        if (r.status === 404) return ligne(false, 'Fonction /api/paiement introuvable : redéployez le site (dossier functions/).');
        if (!r.ok) return ligne(false, d.error || ('Erreur ' + r.status));
        ligne(d.cle !== 'absente', 'Clé FedaPay (FEDAPAY_SECRET_KEY) : ' + (d.cle === 'absente' ? 'absente ou mal copiée' : 'clé de ' + (d.cle === 'reel' ? 'paiements RÉELS' : 'test')));
        ligne(d.cle === 'absente' || d.cle === $('pay-mode').value, 'Mode choisi ici (' + $('pay-mode').value + ') ' + (d.cle === $('pay-mode').value ? 'identique à la clé' : 'différent de la clé : corrigez l’un ou l’autre'));
        ligne(d.fedapay, 'Connexion à FedaPay' + (d.fedapay ? '' : ' : ' + (d.fedapay_erreur || 'impossible')));
        ligne(d.secret, 'Secret partagé (PAIEMENT_SECRET) ' + (d.secret ? 'identique à celui de la base' : 'absent ou différent : recopiez-le depuis cette carte'));
        ligne(d.webhook, 'Clé du webhook (FEDAPAY_WEBHOOK_SECRET) ' + (d.webhook ? 'présente' : 'absente'));
      });
    }).catch(function (e) { z.textContent = ''; ligne(false, msg(e)); });
  }
  function copierCode(id) {
    var t = $(id).textContent;
    (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () { toast('Copié ✓'); }, function () { window.prompt('Copiez :', t); });
  }

  /* ── Page d'accueil : bienvenue, vision, FAQ (vide = textes par défaut du site) ── */
  function champA(tag, attrs) { return el(tag, Object.assign({ 'class': 'field' }, attrs)); }
  function lignePoint(p) {
    return el('div', { 'class': 'acc-point grid gap-2' }, [champA('input', { type: 'text', maxlength: 80, value: p.titre || '', 'aria-label': 'Titre du point', placeholder: 'Titre' }),
      champA('textarea', { rows: 2, maxlength: 300, 'aria-label': 'Texte du point', placeholder: 'Texte' })]);
  }
  function ligneFaq(f) {
    var sel = champA('select', { 'aria-label': 'Pour qui' }, []);
    [['acheteurs', 'J’achète'], ['vendeurs', 'Je vends']].forEach(function (o) { sel.appendChild(el('option', { value: o[0], text: o[1] })); });
    sel.value = f.public === 'vendeurs' ? 'vendeurs' : 'acheteurs';
    var q = champA('input', { type: 'text', maxlength: 160, value: f.q || '', 'aria-label': 'Question', placeholder: 'Question' });
    var r = champA('textarea', { rows: 3, maxlength: 700, 'aria-label': 'Réponse', placeholder: 'Réponse' }); r.value = f.r || '';
    var sup = el('button', { type: 'button', 'class': 'prod-act prod-del', 'aria-label': 'Supprimer cette question' }, [icone('fas fa-trash'), ' Retirer']);
    var ligne = el('div', { 'class': 'acc-faq-ligne rounded-xl border border-slate-200 p-3 grid gap-2' }, [el('div', { 'class': 'flex gap-2' }, [sel, sup]), q, r]);
    sup.onclick = function () { ligne.remove(); };
    return ligne;
  }
  function chargerAccueil(p) {
    var T = NB.textesAccueil({ accueil: p.accueil || {} });
    $('acc-bv-actif').checked = T.bienvenue.actif !== false; $('acc-bv-titre').value = T.bienvenue.titre; $('acc-bv-texte').value = T.bienvenue.texte;
    $('acc-vision-titre').value = T.vision_titre; $('acc-vision-texte').value = T.vision_texte;
    var zp = $('acc-points'); zp.textContent = '';
    for (var i = 0; i < 3; i++) { var pt = T.points[i] || {}, l = lignePoint(pt); l.lastElementChild.value = pt.texte || ''; zp.appendChild(l); }
    var zf = $('acc-faq'); zf.textContent = '';
    T.faq.forEach(function (f) { zf.appendChild(ligneFaq(f)); });
    $('form-accueil').hidden = p.kyc_annonce_jours == null;   // base sans le script 11
  }
  function enregistrerAccueil(ev, defaut) {
    if (ev) ev.preventDefault();
    erreur('accueil-error', '');
    var a = {};
    if (!defaut) {
      a = { bienvenue: { actif: $('acc-bv-actif').checked, titre: $('acc-bv-titre').value.trim(), texte: $('acc-bv-texte').value.trim() },
            vision_titre: $('acc-vision-titre').value.trim(), vision_texte: $('acc-vision-texte').value.trim(),
            points: Array.prototype.map.call(document.querySelectorAll('#acc-points .acc-point'), function (l) { return { titre: l.firstElementChild.value.trim(), texte: l.lastElementChild.value.trim() }; })
                      .filter(function (x) { return x.titre; }),
            faq: Array.prototype.map.call(document.querySelectorAll('#acc-faq .acc-faq-ligne'), function (l) {
              var c = l.querySelectorAll('select, input, textarea'); return { public: c[0].value, q: c[1].value.trim(), r: c[2].value.trim() };
            }).filter(function (x) { return x.q && x.r; }).slice(0, 30) };
      if (a.bienvenue.actif && (!a.bienvenue.titre || !a.bienvenue.texte)) return erreur('accueil-error', 'Fenêtre de bienvenue : indiquez un titre et un texte (ou décochez-la).');
    } else if (!window.confirm('Remettre les textes par défaut (bienvenue, vision, FAQ) ? Vos textes seront remplacés.')) return;
    executer(rpc('admin_reglages', { p: { accueil: a } }), defaut ? 'Textes par défaut rétablis ✓' : 'Page d’accueil enregistrée ✓', function (pl) {
      if (A.tableau) A.tableau.plateforme = Object.assign(A.tableau.plateforme || {}, pl); chargerAccueil(pl);
    }).catch(function (e) { erreur('accueil-error', msg(e)); });
  }

  function chargerFormules() {
    return sb.from('formules').select('*').order('ordre', { ascending: true }).order('cree_le', { ascending: true }).then(function (r) { if (r.error) throw r.error; A.formules = r.data || []; return A.formules; });
  }
  function dessinerFormules() {
    var z = $('formules-liste'); z.textContent = '';
    if (!A.formules.length) z.appendChild(el('p', { 'class': 'text-sm text-slate-500', text: 'Aucune formule : les vendeurs ne pourront pas s’abonner.' }));
    A.formules.forEach(function (f) { z.appendChild(editeurFormule(f)); });
  }
  function champ(label, attrs) { var i = el('input', Object.assign({ 'class': 'field' }, attrs)); return { bloc: el('label', { 'class': 'block' }, [el('span', { 'class': 'field-label', text: label }), i]), input: i }; }
  function editeurFormule(f) {
    var nom = champ('Nom', { type: 'text', maxlength: 40, value: f.nom || '' }), prix = champ('Prix (' + cfg.devise + ')', { type: 'number', min: 0, inputmode: 'numeric', value: f.prix === undefined ? '' : f.prix });
    var duree = champ('Durée (jours)', { type: 'number', min: 1, max: 3650, inputmode: 'numeric', value: f.duree_jours || 30 }), max = champ('Produits max', { type: 'number', min: 1, max: 5000, inputmode: 'numeric', value: f.max_produits || 100 });
    var desc = champ('Description courte', { type: 'text', maxlength: 200, value: f.description || '' }); desc.bloc.classList.add('large');
    var actif = el('input', { type: 'checkbox', 'class': 'w-5 h-5' }); actif.checked = f.actif !== false;
    var bas = el('div', { 'class': 'large flex flex-wrap items-center gap-2' }, [el('label', { 'class': 'flex items-center gap-2 text-sm font-semibold mr-auto' }, [actif, ' Proposée aux vendeurs'])]);
    bas.appendChild(bouton('Enregistrer', 'prod-edit', function () {
      var ligne = { nom: nom.input.value.trim(), prix: parseInt(prix.input.value, 10), duree_jours: parseInt(duree.input.value, 10), max_produits: parseInt(max.input.value, 10), description: desc.input.value.trim(), actif: actif.checked };
      if (ligne.nom.length < 2 || !(ligne.prix >= 0) || !(ligne.duree_jours >= 1) || !(ligne.max_produits >= 1)) return toast('Formule incomplète : nom, prix, durée et limite.');
      if (!f.id) ligne.ordre = A.formules.length + 1;
      var q = f.id ? sb.from('formules').update(ligne).eq('id', f.id).select().single() : sb.from('formules').insert(ligne).select().single();
      executer(q.then(function (r) { if (r.error) throw r.error; }), 'Formule enregistrée ✓', function () { return chargerFormules().then(dessinerFormules); });
    }, 'fa-check'));
    if (f.id) bas.appendChild(bouton('Supprimer', 'prod-del', function () {
      if (!window.confirm('Supprimer la formule « ' + f.nom + ' » ? (Pour la cacher sans la supprimer, décochez « Proposée aux vendeurs ».)')) return;
      executer(sb.from('formules').delete().eq('id', f.id).then(function (r) { if (r.error) throw r.error; }), 'Formule supprimée', function () { return chargerFormules().then(dessinerFormules); });
    }, 'fa-trash'));
    return el('div', { 'class': 'formule-ed' }, [nom.bloc, prix.bloc, duree.bloc, max.bloc, desc.bloc, bas]);
  }

  /* ═════════════════════════════ USAGE (limites gratuites) ═════════════════════════════ */
  function octets(n) { n = Number(n) || 0; return n >= 1073741824 ? (n / 1073741824).toFixed(2).replace('.', ',') + ' Go' : n >= 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' Mo' : Math.round(n / 1024) + ' Ko'; }
  function barreUsage(titre, valeur, limite, note) {
    var pct = Math.min(100, Math.round(valeur / limite * 100)), coul = pct >= 90 ? 'acces-rouge' : pct >= 70 ? 'acces-orange' : 'acces-vert';
    return el('div', {}, [
      el('div', { 'class': 'flex justify-between gap-2' }, [el('strong', { text: titre }), el('span', { 'class': 'text-slate-600', text: octets(valeur) + ' / ' + octets(limite) + ' (' + pct + ' %)' })]),
      el('div', { 'class': 'h-2.5 rounded-full bg-slate-100 overflow-hidden mt-1', role: 'progressbar', 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-label': titre },
        [el('div', { 'class': 'h-full rounded-full ' + coul, style: 'width:' + pct + '%' })]),
      note ? el('p', { 'class': 'text-xs text-slate-500 mt-0.5', text: note }) : null]);
  }
  function dessinerUsage(u) {
    var z = $('usage'); z.textContent = '';
    var r2 = (u.photos_r2 || 0) * 110 * 1024 + (u.miniatures_r2 || 0) * 25 * 1024;
    z.appendChild(barreUsage('Base de données Supabase', u.base_octets, 500 * 1048576, 'Limite du plan gratuit : 500 Mo.'));
    z.appendChild(barreUsage('Fichiers chez Supabase', (u.supabase_photos_octets || 0) + (u.identites_octets || 0), 1073741824,
      'Photos encore chez Supabase : ' + nb(u.photos_supabase) + ' · documents d’identité : ' + octets(u.identites_octets) + '. Limite : 1 Go.'));
    z.appendChild(barreUsage('Photos sur Cloudflare R2 (estimation)', r2, 10 * 1073741824, nb(u.photos_r2) + ' photos + ' + nb(u.miniatures_r2) + ' miniatures. Limite gratuite : 10 Go ; téléchargements illimités.'));
    z.appendChild(el('p', { 'class': 'text-xs text-slate-500', text: nb(u.vendeurs) + ' vendeurs · ' + nb(u.produits) + ' produits · ' + nb(u.push) + ' téléphone(s) abonné(s) aux notifications. Trafic Supabase : voir Supabase > Usage (5 Go par mois, photos R2 non comptées).' }));
  }

  /* ═════════════════════════════ NOTIFICATIONS PUSH ═════════════════════════════ */
  function clePushPlateforme() { var p = (A.tableau && A.tableau.plateforme) || {}; return p.push_configure && p.vapid_public ? p.vapid_public : ''; }
  function invitationPush(t) {
    var z = $('push-invite'), cle = clePushPlateforme();
    if (!cle || t.push_admin || !NB.push || !NB.push.supporte() || Notification.permission === 'denied') { z.classList.add('hidden'); return; }
    z.textContent = ''; z.classList.remove('hidden');
    z.appendChild(el('strong', { text: '🔔 Recevez les alertes sur ce téléphone' }));
    z.appendChild(el('span', { text: 'Nouveaux messages, documents à vérifier, paiements à confirmer : même navigateur fermé.' }));
    var b = el('button', { type: 'button', text: 'Activer' }); b.onclick = function () { basculerPushAdmin(); };
    z.appendChild(el('div', {}, [b]));
  }
  function dessinerPush() {
    var p = (A.tableau && A.tableau.plateforme) || {};
    $('push-url').value = $('push-url').value || (cfg.supabaseUrl.replace(/\/+$/, '') + '/functions/v1/notifier-push');
    $('push-statut').textContent = p.push_configure
      ? '✅ Configurées. Les vendeurs peuvent les activer depuis leur cloche 🔔.'
      : 'Pas encore configurées : les vendeurs ne voient que la cloche dans leur espace.';
    if (NB.push && clePushPlateforme()) NB.push.etat(clePushPlateforme()).then(function (e) { $('btn-push-admin-txt').textContent = e === 'actif' ? 'Désactiver sur ce téléphone' : 'Activer sur ce téléphone'; $('btn-push-admin').dataset.etat = e; });
  }
  function b64url(buf) { var s = String.fromCharCode.apply(null, new Uint8Array(buf)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  /** Génère la paire de clés VAPID DANS CE NAVIGATEUR : la clé privée n'est envoyée nulle part, vous la copiez dans les secrets Supabase */
  function genererPush() {
    var url = $('push-url').value.trim();
    if (!/^https:\/\/\S+\/functions\/v1\/[a-z0-9_-]+$/i.test(url)) return toast('Adresse invalide : https://VOTRE-PROJET.supabase.co/functions/v1/notifier-push');
    if (A.tableau.plateforme.push_configure && !window.confirm('Des clés existent déjà. En générer de nouvelles obligera chaque téléphone à réactiver les notifications. Continuer ?')) return;
    var secret = b64url(crypto.getRandomValues(new Uint8Array(32))), jwk, pub;
    crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']).then(function (k) {
      return Promise.all([crypto.subtle.exportKey('jwk', k.privateKey), crypto.subtle.exportKey('raw', k.publicKey)]);
    }).then(function (r) {
      jwk = JSON.stringify({ kty: 'EC', crv: 'P-256', x: r[0].x, y: r[0].y, d: r[0].d }); pub = b64url(r[1]);
      return executer(rpc('admin_configurer_push', { p_url: url, p_secret: secret, p_vapid_public: pub }), 'Configuration enregistrée ✓', function () { return chargerTableau(); });
    }).then(function () {
      var z = $('push-secrets'); z.textContent = ''; z.classList.remove('hidden');
      z.appendChild(el('p', { 'class': 'font-bold', text: '⚠️ Copiez ces 2 secrets MAINTENANT dans Supabase > Edge Functions > Secrets (ils ne seront plus affichés) :' }));
      [['PUSH_SECRET', secret], ['VAPID_JWK', jwk]].forEach(function (s) {
        var c = el('button', { type: 'button', 'class': 'prod-act prod-hide', text: 'Copier' });
        c.onclick = function () { (navigator.clipboard ? navigator.clipboard.writeText(s[1]) : Promise.reject()).then(function () { toast(s[0] + ' copié ✓'); }, function () { toast('Copie impossible : sélectionnez le texte.'); }); };
        z.appendChild(el('div', {}, [el('strong', { text: s[0] }), el('code', { 'class': 'block break-all bg-white rounded-lg p-2 my-1 text-xs', text: s[1] }), c]));
      });
      dessinerPush();
    }).catch(function (e) { toast(msg(e)); });
  }
  function basculerPushAdmin() {
    var cle = clePushPlateforme(); if (!cle) return toast('Configurez d’abord les notifications (Réglages).');
    var actif = $('btn-push-admin').dataset.etat === 'actif';
    (actif ? NB.push.desactiver() : NB.push.activer(cle)).then(function (e) {
      toast(e === 'actif' ? 'Notifications activées sur ce téléphone ✓' : 'Notifications désactivées sur ce téléphone.');
      return chargerTableau();
    }).catch(function (e) { toast(msg(e)); }).then(dessinerPush);
  }
  function testerPush() {
    rpc('admin_test_push').then(function (n) { toast(n ? 'Test envoyé à ' + n + ' téléphone(s) : la notification arrive dans quelques secondes.' : 'Aucun téléphone abonné : touchez d’abord « Activer sur ce téléphone ».'); })
      .catch(function (e) { toast(msg(e)); });
  }

  /* ═════════════════════════════ PHOTOS R2 : transfert + changement d'adresse ═════════════════════════════ */
  function dessinerR2() {
    $('r2-statut').textContent = NB.photos.r2
      ? '✅ Les nouvelles photos sont envoyées sur R2 : ' + NB.photos.r2
      : 'R2 pas encore configuré : les photos vont chez Supabase. Renseignez « photos.r2Url » dans config.js (voir le guide).';
    $('btn-r2-transferer').disabled = !NB.photos.r2;
    if (NB.photos.r2) $('r2-ancien').placeholder = 'Ancienne : ' + NB.photos.r2;
  }
  function estSupabase(u) { return /\/storage\/v1\/object\/public\//.test(String(u || '')); }
  function transfererPhotos() {
    if (!NB.photos.r2) return;
    if (!window.confirm('Copier toutes les photos encore chez Supabase vers R2, puis les effacer de Supabase ? (Cela peut prendre quelques minutes ; gardez cette page ouverte.)')) return;
    var p = $('r2-progression'), anciens = [], faits = 0, echecs = 0, total = 0;
    function copier(u, vendeur, dossier) {
      if (!estSupabase(u)) return Promise.resolve(u);
      return NB.photos.appel('POST', '?copier=1', JSON.stringify({ source: u, vendeur_id: vendeur, dossier: dossier }), 'application/json')
        .then(function (d) { anciens.push(u); faits++; p.textContent = 'Transfert : ' + faits + ' / ' + total + ' photos…'; return d.url; }, function () { echecs++; return u; });
    }
    function suite(liste, f) { return liste.reduce(function (pr, x) { return pr.then(function () { return f(x); }); }, Promise.resolve()); }
    p.textContent = 'Recherche des photos…';
    rpc('admin_photos_supabase').then(function (d) {
      d.produits.forEach(function (x) { total += x.images.filter(estSupabase).length + x.miniatures.filter(estSupabase).length; });
      d.vendeurs.forEach(function (x) { total += [x.logo_url, x.header_image_url].filter(estSupabase).length; });
      total += d.slides.length;
      if (!total) { p.textContent = '✅ Aucune photo à transférer : tout est déjà sur R2.'; return; }
      return suite(d.produits, function (x) {
        return Promise.all(x.images.map(function (u) { return copier(u, x.vendeur_id, 'produits'); })).then(function (im) {
          return Promise.all(x.miniatures.map(function (u) { return copier(u, x.vendeur_id, 'miniatures'); })).then(function (mi) { return rpc('admin_photos_produit', { p_id: x.id, p_images: im, p_miniatures: mi }); });
        });
      }).then(function () {
        return suite(d.vendeurs, function (x) {
          return Promise.all([x.logo_url ? copier(x.logo_url, x.id, 'logo') : null, x.header_image_url ? copier(x.header_image_url, x.id, 'header') : null])
            .then(function (r) { return rpc('admin_photos_vendeur', { p_id: x.id, p_logo: r[0], p_header: r[1] }); });
        });
      }).then(function () {
        return suite(d.slides, function (x) { return copier(x.image_url, x.vendeur_id, 'promo').then(function (u) { return rpc('admin_photos_slide', { p_vendeur: x.vendeur_id, p_rang: x.rang, p_url: u }); }); });
      }).then(function () {
        var chemins = anciens.map(function (u) { return NB.cheminImage(u, 'boutique-images'); }).filter(Boolean), lots = [];
        for (var i = 0; i < chemins.length; i += 100) lots.push(chemins.slice(i, i + 100));
        return suite(lots, function (l) { return sb.storage.from('boutique-images').remove(l); });
      }).then(function () {
        p.textContent = '✅ ' + faits + ' photo(s) transférée(s) vers R2' + (echecs ? ', ' + echecs + ' en échec (relancez le transfert)' : '') + '. L’espace Supabase est libéré.';
        return chargerTableau();
      });
    }).catch(function (e) { p.textContent = 'Transfert interrompu : ' + msg(e) + ' (relancez : les photos déjà transférées sont gardées).'; });
  }
  function changerDomaine() {
    var a = $('r2-ancien').value.trim(), n = $('r2-nouveau').value.trim();
    if (!/^https:\/\//i.test(a) || !/^https:\/\//i.test(n)) return toast('Indiquez les deux adresses (https://…).');
    if (!window.confirm('Remplacer « ' + a + ' » par « ' + n + ' » dans toutes les photos de la base ?')) return;
    executer(rpc('admin_changer_domaine_photos', { p_ancien: a, p_nouveau: n }), null, function (k) { toast(k + ' ligne(s) mise(s) à jour ✓'); });
  }

  /* ── Nettoyage des fichiers inutiles (Supabase + R2) ── */
  var ORPH = null;
  function taille(o) { return o >= 1048576 ? (o / 1048576).toFixed(1).replace('.', ',') + ' Mo' : Math.max(1, Math.round(o / 1024)) + ' Ko'; }
  function chercherOrphelins() {
    var p = $('orph-resultat'), b = $('btn-orph-chercher'), res = { supabase: [], r2: [], octets: 0 };
    ORPH = null; $('btn-orph-supprimer').classList.add('hidden'); b.disabled = true; p.textContent = 'Recherche en cours…';
    var limite = Date.now() - 86400000;
    function pageR2(curseur, trouves) {               // R2 : liste page par page, puis la base dit lesquelles ne servent plus
      return NB.photos.appel('GET', curseur ? '?curseur=' + encodeURIComponent(curseur) : '').then(function (d) {
        var vieux = d.cles.filter(function (o) { return o.le && Date.parse(o.le) < limite; });
        var tailles = {}; vieux.forEach(function (o) { tailles[o.cle] = o.taille; });
        return (vieux.length ? rpc('admin_r2_orphelins', { p_cles: vieux.map(function (o) { return o.cle; }) }) : Promise.resolve([])).then(function (inutiles) {
          inutiles.forEach(function (k) { trouves.push(k); res.octets += tailles[k] || 0; });
          p.textContent = 'Recherche dans R2… ' + trouves.length + ' fichier(s) inutile(s) pour l’instant';
          return d.suite ? pageR2(d.suite, trouves) : trouves;
        });
      });
    }
    rpc('admin_fichiers_orphelins').then(function (d) {
      res.supabase = d.fichiers; res.octets += d.octets || 0;
      return NB.photos.r2 ? pageR2(null, []).catch(function (e) { if (e.status === 503) return []; throw e; }) : [];
    }).then(function (r2) {
      res.r2 = r2; ORPH = res;
      var n = res.supabase.length + res.r2.length;
      p.textContent = n ? n + ' fichier(s) inutile(s) : ' + res.supabase.length + ' chez Supabase, ' + res.r2.length + ' sur R2 (' + taille(res.octets) + ').'
                        : '✅ Aucun fichier inutile.';
      $('btn-orph-supprimer-txt').textContent = 'Supprimer ces ' + n + ' fichier(s)';
      $('btn-orph-supprimer').classList.toggle('hidden', !n);
    }).catch(function (e) { p.textContent = 'Recherche impossible : ' + msg(e); }).then(function () { b.disabled = false; });
  }
  function supprimerOrphelins() {
    if (!ORPH) return;
    var n = ORPH.supabase.length + ORPH.r2.length;
    if (!window.confirm('Supprimer définitivement ' + n + ' fichier(s) qui ne servent plus ? Cette action est irréversible.')) return;
    var p = $('orph-resultat'), faits = 0, lots = [];
    function suite(liste, f) { return liste.reduce(function (pr, x) { return pr.then(function () { return f(x); }); }, Promise.resolve()); }
    ['boutique-images', 'identites'].forEach(function (bk) {
      var noms = ORPH.supabase.filter(function (o) { return o.bucket === bk; }).map(function (o) { return o.nom; });
      for (var i = 0; i < noms.length; i += 100) lots.push({ bucket: bk, noms: noms.slice(i, i + 100) });
    });
    for (var i = 0; i < ORPH.r2.length; i += 100) lots.push({ r2: ORPH.r2.slice(i, i + 100) });
    $('btn-orph-supprimer').classList.add('hidden');
    suite(lots, function (l) {
      var pr = l.r2 ? NB.photos.appel('DELETE', '', JSON.stringify({ cles: l.r2 }), 'application/json')
                    : sb.storage.from(l.bucket).remove(l.noms).then(function (r) { if (r.error) throw r.error; });
      return pr.then(function () { faits += (l.r2 || l.noms).length; p.textContent = 'Suppression : ' + faits + ' / ' + n + '…'; });
    }).then(function () {
      p.textContent = '✅ ' + n + ' fichier(s) supprimé(s), ' + taille(ORPH.octets) + ' libéré(s).'; ORPH = null;
      return chargerTableau();
    }).catch(function (e) { p.textContent = 'Suppression interrompue (' + faits + ' / ' + n + ') : ' + msg(e) + '. Relancez la recherche.'; });
  }

  /** Lien d'une notification push : admin.html#messages / #paiements / #vendeurs */
  function suivreAncre() {
    var a = location.hash.replace('#', '');
    if (['vendeurs', 'paiements', 'messages', 'reglages', 'journal'].indexOf(a) < 0 || $('onglets').classList.contains('hidden')) return;
    try { history.replaceState(null, '', location.pathname); } catch (e) { /* sans gravité */ }
    changerOnglet(a);
  }

  /* ═════════════════════════════ JOURNAL ═════════════════════════════ */
  var LIB_ACTIONS = { verification_validee: 'Identité validée', verification_refusee: 'Documents refusés', suspension: 'Boutique suspendue', reactivation: 'Boutique réactivée',
    limite: 'Limite de produits', limite_tous: 'Limite de tous les vendeurs', essai: 'Essai modifié', abonnement: 'Abonnement', paiement_refuse: 'Paiement refusé',
    produit_masque: 'Produit masqué', produit_retabli: 'Produit rétabli', message: 'Message', message_tous: 'Message à tous', annonce: 'Annonce', annonce_tous: 'Annonce à tous',
    reglages: 'Réglages', suppression: 'Vendeur supprimé' };
  function chargerJournal() {
    sb.from('journal_admin').select('*').order('cree_le', { ascending: false }).limit(150).then(function (r) {
      var z = $('journal-liste'); z.textContent = '';
      if (r.error) { z.appendChild(el('p', { 'class': 'form-error', text: msg(r.error) })); return; }
      if (!r.data.length) { z.appendChild(el('p', { 'class': 'text-slate-500', text: 'Aucune action pour le moment.' })); return; }
      r.data.forEach(function (j) {
        var d = j.details || {}, detail = [d.motif, d.max !== undefined ? d.max + ' produits' : '', d.jours !== undefined ? d.jours + ' jour(s)' : '', d.texte, d.produit, d.vendeurs !== undefined ? d.vendeurs + ' vendeur(s)' : ''].filter(function (x) { return x !== undefined && x !== null && x !== ''; }).join(' · ');
        z.appendChild(el('div', { 'class': 'journal-l' }, [el('strong', { text: LIB_ACTIONS[j.action] || j.action }), j.vendeur ? ' — ' + j.vendeur : '', detail ? el('span', { 'class': 'block text-slate-600', text: detail }) : null, el('time', { text: date(j.cree_le, true) + ' · ' + j.admin })]));
      });
    });
  }

  /* ═════════════════════════════ Démarrage ═════════════════════════════ */
  function init() {
    if (!window.supabase || !NB.configOk()) { vue('vue-connexion'); cacherLoader(); erreur('login-error', 'Configuration manquante : renseignez supabaseUrl et supabaseKey dans config.js.'); $('btn-google').disabled = true; return; }
    sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
    NB.sb = sb;                       // partagé avec shared.js (photos R2) et push.js (notifications)
    window.addEventListener('hashchange', suivreAncre);
    $('btn-push-generer').onclick = genererPush; $('btn-push-admin').onclick = basculerPushAdmin; $('btn-push-test').onclick = testerPush;
    $('btn-r2-transferer').onclick = transfererPhotos; $('btn-r2-domaine').onclick = changerDomaine;
    $('btn-orph-chercher').onclick = chercherOrphelins; $('btn-orph-supprimer').onclick = supprimerOrphelins;
    $('plateforme-nom').textContent = cfg.plateforme.nom;
    $('btn-google').onclick = connexion; $('btn-logout').onclick = deconnexion; $('btn-refus-sortir').onclick = deconnexion;
    Array.prototype.forEach.call(document.querySelectorAll('.onglet'), function (b) { b.onclick = function () { changerOnglet(b.getAttribute('data-onglet')); }; });
    $('btn-actualiser').onclick = function () { occupe('Actualisation…'); chargerTableau().catch(function (e) { toast(msg(e)); }).then(function () { occupe(false); }); };
    $('v-recherche').addEventListener('input', function () { clearTimeout(timerRecherche); timerRecherche = setTimeout(dessinerVendeurs, 200); });
    $('v-filtre').addEventListener('change', dessinerVendeurs);
    $('btn-tous-limite').onclick = function () {
      var n = parseInt($('tous-limite').value, 10); if (!(n >= 1 && n <= 5000)) return toast('Limite invalide (1 à 5000).');
      if (!window.confirm('Mettre la limite de TOUS les vendeurs à ' + n + ' produits ?')) return;
      executer(rpc('admin_limite', { p_vendeur: null, p_max: n }), null, function (k) { toast('Limite de ' + n + ' produits appliquée à ' + k + ' vendeur(s) ✓'); return actualiserApres(null); });
    };
    $('btn-tous-message').onclick = function () { ouvrirConversation(null); };
    $('btn-nouveau-message').onclick = function () { chargerVendeurs(false).then(function () { ouvrirConversation(null); }); };
    $('form-conv').addEventListener('submit', envoyerConversation);
    Array.prototype.forEach.call(document.querySelectorAll('input[name="conv-type"]'), function (r) { r.addEventListener('change', function () { $('conv-titre-bloc').classList.toggle('hidden', r.value !== 'annonce' || !r.checked); }); });
    $('form-reglages').addEventListener('submit', enregistrerReglages);
    ['r-essai', 'r-bonus', 'r-kyc-annonce', 'r-kyc-delai'].forEach(function (id) { $(id).addEventListener('input', majCalendrier); });
    $('btn-bilan-tous').onclick = function () { bilanPourTous(true); }; $('btn-bilan-aucun').onclick = function () { bilanPourTous(false); };
    $('form-accueil').addEventListener('submit', enregistrerAccueil);
    $('btn-pay-save').onclick = enregistrerPaiementAuto; $('btn-pay-test').onclick = testerPaiementAuto;
    $('btn-pay-copier-secret').onclick = function () { copierCode('pay-secret'); }; $('btn-pay-copier-webhook').onclick = function () { copierCode('pay-webhook'); };
    $('btn-pay-nouveau-secret').onclick = function () {
      if (!window.confirm('Générer un nouveau secret ? Les paiements automatiques s’arrêteront jusqu’à ce que vous le recopiiez dans Cloudflare (PAIEMENT_SECRET) et redéployiez.')) return;
      executer(rpc('admin_paiement_nouveau_secret'), 'Nouveau secret généré : copiez-le dans Cloudflare.', function () { return chargerPaiementAuto(); });
    };
    $('btn-accueil-defaut').onclick = function () { enregistrerAccueil(null, true); };
    $('btn-acc-faq-ajouter').onclick = function () { var l = ligneFaq({}); $('acc-faq').appendChild(l); l.querySelector('input').focus(); };
    $('btn-formule-ajouter').onclick = function () { $('formules-liste').appendChild(editeurFormule({ actif: true })); };
    Array.prototype.forEach.call(document.querySelectorAll('[data-fermer]'), function (b) { b.onclick = function () { fermer(b.getAttribute('data-fermer')); }; });
    ['modal-vendeur', 'modal-conv', 'modal-photo'].forEach(function (id) { $(id).addEventListener('click', function (e) { if (e.target === this) fermer(id); }); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') ['modal-photo', 'modal-conv', 'modal-vendeur'].some(function (id) { if (!$(id).classList.contains('hidden')) { fermer(id); return true; } }); });

    sb.auth.onAuthStateChange(function (evt) { if (evt === 'SIGNED_OUT') setTimeout(function () { vue('vue-connexion'); }, 0); });
    sb.auth.getSession().then(function (r) { if (r.data && r.data.session) verifier(r.data.session); else { vue('vue-connexion'); cacherLoader(); } })
      .catch(function () { vue('vue-connexion'); cacherLoader(); });
    setTimeout(cacherLoader, 8000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();

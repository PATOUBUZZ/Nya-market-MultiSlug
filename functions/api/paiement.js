/* ============================================================================
   PAIEMENT AUTOMATIQUE (FedaPay) : /api/paiement
   ----------------------------------------------------------------------------
   POST /api/paiement            {formule}         → VENDEUR connecté : crée la transaction FedaPay, renvoie {url} de la page de paiement
   GET  /api/paiement?verifier=<id paiement>       → VENDEUR : au retour de la page de paiement, relit la transaction chez FedaPay
   GET  /api/paiement?test=1                       → ADMIN : vérifie la configuration (clés, secret, accès à FedaPay)
   SÉCURITÉ
   • Le montant est calculé PAR LA BASE (formule + frais) : le navigateur n'envoie que l'identifiant de la formule.
   • La clé secrète FedaPay et le secret partagé restent dans les variables Cloudflare (jamais dans le site).
   • Avant toute activation, la transaction est RELUE chez FedaPay (statut « approved » + montant identique).
   ============================================================================ */
import { reglages } from '../../server/reglages.js';
import { fedapay, deballer, lireTransaction, modeCle } from '../../server/fedapay.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}
/** Appel d'une fonction de la base : avec la session du vendeur, ou avec la clé publique (+ secret dans les paramètres) */
export async function rpc(r, fn, params, jeton) {
  const h = { apikey: r.cle, 'Content-Type': 'application/json', Accept: 'application/json' };
  h.Authorization = 'Bearer ' + (jeton || (/^eyJ/.test(r.cle) ? r.cle : ''));
  if (h.Authorization === 'Bearer ') delete h.Authorization;
  const rep = await fetch(`${r.url}/rest/v1/rpc/${fn}`, { method: 'POST', headers: h, body: JSON.stringify(params || {}) });
  let d = null; try { d = await rep.json(); } catch (e) { /* vide */ }
  if (!rep.ok) { const e = new Error((d && (d.message || d.error)) || ('Supabase ' + rep.status)); e.status = rep.status; throw e; }
  return d;
}
function jetonDe(req) { const j = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim(); return j && j.length < 4000 ? j : ''; }
function config(env) {
  const manque = ['FEDAPAY_SECRET_KEY', 'PAIEMENT_SECRET'].filter((k) => !env[k]);
  return manque.length ? 'Paiement automatique non configuré (variables Cloudflare manquantes : ' + manque.join(', ') + ').' : '';
}

/** Relit la transaction chez FedaPay et transmet le résultat à la base (utilisé aussi par le webhook) */
export async function confirmer(ctx, r, fournisseurId) {
  const t = await lireTransaction(ctx.env, fournisseurId);
  return rpc(r, 'paiement_auto_confirmer', { p_secret: ctx.env.PAIEMENT_SECRET, p_fournisseur_id: t.id, p_statut: t.statut,
                                             p_montant: Number.isFinite(t.montant) ? Math.round(t.montant) : null, p_reference: t.reference, p_moyen: t.moyen });
}

export async function onRequestPost(ctx) {
  const env = ctx.env || {}, manque = config(env);
  if (manque) return json({ error: manque }, 503);
  const r = await reglages(ctx); if (!r) return json({ error: 'Supabase non configuré.' }, 503);
  const jeton = jetonDe(ctx.request); if (!jeton) return json({ error: 'Session expirée : reconnectez-vous.' }, 401);
  let b; try { b = await ctx.request.json(); } catch (e) { return json({ error: 'Requête invalide.' }, 400); }
  if (!UUID.test(String(b.formule || ''))) return json({ error: 'Formule invalide.' }, 400);
  try {
    // 1) La base calcule le montant et crée la ligne « en_cours » (refuse si pas de boutique, formule inconnue, trop de tentatives…)
    const p = await rpc(r, 'paiement_auto_demarrer', { p_formule: b.formule }, jeton);
    if (p.mode !== modeCle(env)) {
      return json({ error: p.mode === 'reel' ? 'Mode réel choisi, mais la clé FedaPay est une clé de test : vérifiez FEDAPAY_SECRET_KEY.'
                                             : 'Mode test choisi, mais la clé FedaPay est une clé réelle : changez le mode dans admin.html ou la clé.' }, 503);
    }
    // 2) Transaction FedaPay (montant en francs CFA), retour vers l'espace vendeur
    const origine = new URL(ctx.request.url).origin;
    const t = deballer(await fedapay(env, 'POST', '/transactions', {
      description: p.description, amount: p.montant, currency: { iso: 'XOF' },
      callback_url: `${origine}/vendeur.html?paiement=${p.id}`,
      custom_metadata: { paiement_id: p.id, reference: p.reference },
      customer: { email: p.email, lastname: String(p.boutique || 'Vendeur').slice(0, 60) }
    }));
    if (!t.id) throw new Error('FedaPay : transaction non créée.');
    await rpc(r, 'paiement_auto_lier', { p_secret: env.PAIEMENT_SECRET, p_paiement: p.id, p_fournisseur_id: String(t.id) });
    // 3) Lien de la page de paiement
    const k = await fedapay(env, 'POST', `/transactions/${t.id}/token`);
    const url = (k && (k.url || (k.token && deballer(k).url))) || '';
    if (!/^https:\/\//.test(url)) throw new Error('FedaPay : lien de paiement absent.');
    return json({ url, paiement: p.id, montant: p.montant, frais: p.frais });
  } catch (e) {
    return json({ error: e.message || 'Paiement impossible pour le moment.' }, e.status === 401 || e.status === 403 ? e.status : 502);
  }
}

export async function onRequestGet(ctx) {
  const env = ctx.env || {}, url = new URL(ctx.request.url);
  const r = await reglages(ctx); if (!r) return json({ error: 'Supabase non configuré.' }, 503);
  const jeton = jetonDe(ctx.request); if (!jeton) return json({ error: 'Session expirée : reconnectez-vous.' }, 401);

  // ── ADMIN : diagnostic de la configuration ──
  if (url.searchParams.get('test')) {
    if ((await rpc(r, 'est_admin', {}, jeton).catch(() => false)) !== true) return json({ error: 'Réservé à l’administrateur.' }, 403);
    const res = { cle: modeCle(env) || 'absente', webhook: !!env.FEDAPAY_WEBHOOK_SECRET, secret: false, fedapay: false, webhook_url: url.origin + '/api/fedapay-webhook' };
    if (env.PAIEMENT_SECRET) res.secret = (await rpc(r, 'paiement_auto_ping', { p_secret: env.PAIEMENT_SECRET }).catch(() => false)) === true;
    if (env.FEDAPAY_SECRET_KEY) {
      try { await fedapay(env, 'GET', '/transactions?per_page=1'); res.fedapay = true; } catch (e) { res.fedapay_erreur = e.message; }
    }
    return json(res);
  }

  // ── VENDEUR : retour de la page de paiement ──
  const id = url.searchParams.get('verifier') || '';
  if (!UUID.test(id)) return json({ error: 'Paiement invalide.' }, 400);
  const manque = config(env); if (manque) return json({ error: manque }, 503);
  try {
    const p = await rpc(r, 'mon_paiement_auto', { p_paiement: id }, jeton);
    if (!p) return json({ error: 'Paiement introuvable.' }, 404);
    if (p.statut !== 'en_cours' || !p.fournisseur_id) return json({ statut: p.statut });
    const s = await confirmer(ctx, r, p.fournisseur_id);
    return json({ statut: s === 'deja' ? 'confirme' : s });
  } catch (e) {
    return json({ error: e.message || 'Vérification impossible.' }, 502);
  }
}

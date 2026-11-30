/* ============================================================================
   Aperçu de partage d'un PRODUIT : GET /v/<code>  (version SUPABASE multi-vendeurs — voir server/apercu.js)
   Les robots de WhatsApp / Facebook / Telegram reçoivent la photo, le nom, le prix et le nom de la boutique.
   Le visiteur, lui, voit la boutique du vendeur ouverte directement sur ce produit.
   Réglages : AUCUNE variable obligatoire — l'adresse Supabase et la clé publique sont lues dans config.js.
   (Facultatif : variables Cloudflare SUPABASE_URL, SUPABASE_KEY et DEVISE, prioritaires sur config.js.)
   ============================================================================ */
import { repondreApercu } from '../../server/apercu.js';
import { reglages } from '../../server/reglages.js';

/** Produit visible dont l'identifiant commence par <code> + boutique (fonction SQL apercu_produit, une seule requête) */
async function produitParCode(env, code, ctx) {
  const r = await reglages(ctx);
  if (!r || !/^[0-9a-f]{8,32}$/.test(code)) return null;
  const rep = await fetch(`${r.url}/rest/v1/rpc/apercu_produit?p_code=${code}`, { headers: r.entetes });
  if (!rep.ok) return null;
  const d = await rep.json();
  return d && d.produit ? { produit: d.produit, boutique: d.boutique || '', slug: d.slug || '' } : null;
}

export const onRequestGet = (ctx) => repondreApercu(ctx, (env, code) => produitParCode(env, code, ctx));

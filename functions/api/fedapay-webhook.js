/* ============================================================================
   WEBHOOK FEDAPAY : /api/fedapay-webhook  (adresse à déclarer dans FedaPay > Workbench > Webhooks)
   FedaPay prévient ici quand une transaction change (approuvée, annulée, refusée…).
   1. Signature X-FEDAPAY-SIGNATURE vérifiée avec FEDAPAY_WEBHOOK_SECRET (sinon : refus 400).
   2. Le contenu du message N'EST PAS cru : la transaction est RELUE chez FedaPay avec la clé secrète.
   3. La base active l'abonnement une seule fois (même si FedaPay renvoie le message plusieurs fois).
   ============================================================================ */
import { reglages } from '../../server/reglages.js';
import { verifierSignature } from '../../server/fedapay.js';
import { confirmer } from './paiement.js';

function rep(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}

export async function onRequestPost(ctx) {
  const env = ctx.env || {};
  if (!env.FEDAPAY_WEBHOOK_SECRET || !env.FEDAPAY_SECRET_KEY || !env.PAIEMENT_SECRET) return rep({ error: 'Webhook non configuré.' }, 503);
  const corps = await ctx.request.text();
  if (corps.length > 200000) return rep({ error: 'Trop volumineux.' }, 413);
  const ok = await verifierSignature(env.FEDAPAY_WEBHOOK_SECRET, ctx.request.headers.get('X-FEDAPAY-SIGNATURE'), corps);
  if (!ok) return rep({ error: 'Signature invalide.' }, 400);
  let ev; try { ev = JSON.parse(corps); } catch (e) { return rep({ error: 'JSON invalide.' }, 400); }
  const nom = String(ev.name || ev.type || '');
  if (!/^transaction\./.test(nom)) return rep({ ignore: nom });                       // autres événements : rien à faire
  const ent = ev.entity || (ev.data && ev.data.object) || ev.object || {};
  const id = String((ent && ent.id) || ev.object_id || '');
  if (!/^[0-9A-Za-z_-]{1,40}$/.test(id)) return rep({ ignore: 'sans transaction' });
  const r = await reglages(ctx); if (!r) return rep({ error: 'Supabase non configuré.' }, 503);
  try {
    const statut = await confirmer(ctx, r, id);
    return rep({ ok: true, statut });                    // « inconnu » = transaction qui n'a pas été créée par la plateforme
  } catch (e) {
    return rep({ error: e.message }, 500);               // FedaPay réessaiera plus tard
  }
}

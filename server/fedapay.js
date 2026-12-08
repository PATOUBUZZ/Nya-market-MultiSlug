/* ============================================================================
   server/fedapay.js — échanges avec FedaPay (fonctions Cloudflare uniquement, jamais dans le navigateur)
   Variables Cloudflare (Settings > Variables and Secrets, type « Secret ») — voir GUIDE-PAIEMENT.md :
     FEDAPAY_SECRET_KEY      clé secrète FedaPay : sk_sandbox_… (test) ou sk_live_… (réel)
     FEDAPAY_WEBHOOK_SECRET  clé secrète du webhook : wh_sandbox_… ou wh_live_…
     PAIEMENT_SECRET         secret partagé avec la base (admin.html > Réglages > Paiement automatique)
   ============================================================================ */

/** Test ou réel ? Déduit de la clé secrète (sk_sandbox_ = test). */
export function modeCle(env) {
  const k = String((env && env.FEDAPAY_SECRET_KEY) || '');
  if (/^sk_sandbox_/.test(k)) return 'test';
  if (/^sk_live_/.test(k)) return 'reel';
  return '';
}
function base(env) { return modeCle(env) === 'reel' ? 'https://api.fedapay.com/v1' : 'https://sandbox-api.fedapay.com/v1'; }

/** Appel à l'API FedaPay (clé secrète en « Bearer ») ; renvoie le JSON ou lève une erreur lisible */
export async function fedapay(env, methode, chemin, corps, envoi = fetch) {
  const rep = await envoi(base(env) + chemin, {
    method: methode,
    headers: { Authorization: 'Bearer ' + env.FEDAPAY_SECRET_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: corps ? JSON.stringify(corps) : undefined
  });
  let d = null; try { d = await rep.json(); } catch (e) { /* réponse vide */ }
  if (!rep.ok) {
    const m = d && (d.message || (d.errors && JSON.stringify(d.errors))) || ('HTTP ' + rep.status);
    const err = new Error('FedaPay : ' + m); err.status = rep.status; throw err;
  }
  return d;
}
/** FedaPay renvoie selon les versions {"v1/transaction": {...}}, {"transaction": {...}} ou l'objet seul */
export function deballer(d) { return (d && (d['v1/transaction'] || d.transaction || d['v1/event'] || d)) || {}; }

/** Transaction relue chez FedaPay : SEULE source de vérité pour activer un abonnement */
export async function lireTransaction(env, id, envoi = fetch) {
  const t = deballer(await fedapay(env, 'GET', '/transactions/' + encodeURIComponent(id), null, envoi));
  return { id: String(t.id), statut: String(t.status || ''), montant: Number(t.amount), reference: String(t.reference || ''), moyen: String(t.mode || '') };
}

/* ── Signature des webhooks (même méthode que la bibliothèque officielle FedaPay) ──
   En-tête X-FEDAPAY-SIGNATURE : « t=<horodatage>,s=<signature> » ; signature = HMAC-SHA256 hexadécimal de « <t>.<corps brut> »
   avec la clé secrète du webhook ; refusé si l'horodatage a plus de 5 minutes (rejeu). */
const enc = new TextEncoder();
function egal(a, b) {                                   // comparaison à temps constant
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
export async function hmacHex(secret, texte) {
  const cle = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const s = new Uint8Array(await crypto.subtle.sign('HMAC', cle, enc.encode(texte)));
  return Array.from(s, (o) => o.toString(16).padStart(2, '0')).join('');
}
export async function verifierSignature(secret, entete, corps, maintenant = Date.now(), tolerance = 300) {
  if (!secret || !entete) return false;
  let t = -1; const sigs = [];
  String(entete).split(',').forEach((morceau) => {
    const i = morceau.indexOf('='); if (i < 0) return;
    const k = morceau.slice(0, i).trim(), v = morceau.slice(i + 1).trim();
    if (k === 't') t = parseInt(v, 10); else if (k === 's') sigs.push(v);
  });
  if (!(t > 0) || !sigs.length) return false;
  if (tolerance > 0 && Math.abs(maintenant / 1000 - t) > tolerance) return false;
  const attendu = await hmacHex(secret, `${t}.${corps}`);
  return sigs.some((s) => egal(s, attendu));
}

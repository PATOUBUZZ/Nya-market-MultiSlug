/* ============================================================================
   PHOTOS SUR CLOUDFLARE R2 : /api/photos
   ----------------------------------------------------------------------------
   POST   /api/photos?dossier=produits   (corps = l'image)        → enregistre la photo dans le dossier DU VENDEUR connecté
   POST   /api/photos?copier=1           (JSON {source, vendeur_id, dossier}) → ADMIN : copie une ancienne photo Supabase vers R2
   DELETE /api/photos                    (JSON {cles: [...]} ou {prefixe: "<vendeur>/"} pour l'admin) → supprime
   GET    /api/photos?curseur=…          → ADMIN : liste des photos de R2, 1000 par page (nettoyage des fichiers inutiles)
   SÉCURITÉ
   • Aucune clé secrète : la fonction écrit dans R2 grâce à la LIAISON « PHOTOS » (Cloudflare Pages > Réglages > Liaisons > R2).
   • Le visiteur doit envoyer sa session Supabase (« Authorization: Bearer … ») : la fonction demande À SUPABASE qui il est
     (fonctions mon_vendeur_id et est_admin). Un vendeur n'écrit et ne supprime QUE dans « <son identifiant>/… ».
   • Images seulement (WebP, JPEG, PNG), 800 Ko au maximum, dossiers autorisés seulement, noms tirés au hasard (UUID).
   COÛT : seuls les envois et suppressions passent par cette fonction ; l'affichage des photos ne la déclenche JAMAIS
   (les photos sont lues directement sur l'adresse publique R2).
   ============================================================================ */
import { reglages } from '../../server/reglages.js';

const DOSSIERS = ['produits', 'miniatures', 'promo', 'header', 'logo'];
const TYPES = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png' };
const MAX = 800 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}

/** Qui appelle ? → { vendeur: '<uuid>' | null, admin: bool } (vérifié par Supabase avec la session envoyée) */
async function qui(ctx, r) {
  const jeton = (ctx.request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!jeton || jeton.length > 4000) return null;
  const h = { apikey: r.cle, Authorization: 'Bearer ' + jeton, 'Content-Type': 'application/json', Accept: 'application/json' };
  const appel = (fn) => fetch(`${r.url}/rest/v1/rpc/${fn}`, { method: 'POST', headers: h, body: '{}' }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
  const [vendeur, admin] = await Promise.all([appel('mon_vendeur_id'), appel('est_admin')]);
  if (!vendeur && admin !== true) return null;
  return { vendeur: typeof vendeur === 'string' && UUID.test(vendeur) ? vendeur : null, admin: admin === true };
}

async function preparer(ctx) {
  if (!ctx.env.PHOTOS) return { erreur: json({ error: 'R2 non configuré : ajoutez la liaison R2 « PHOTOS » au projet Cloudflare Pages.' }, 503) };
  const r = await reglages(ctx);
  if (!r || !r.photos) return { erreur: json({ error: 'Adresse publique des photos absente : renseignez photos.r2Url dans config.js.' }, 503) };
  const q = await qui(ctx, r);
  if (!q) return { erreur: json({ error: 'Session expirée : reconnectez-vous.' }, 401) };
  return { r, q };
}

function enregistrer(ctx, r, vendeur, dossier, type, donnees) {
  const cle = `${vendeur}/${dossier}/${crypto.randomUUID()}.${TYPES[type]}`;
  return ctx.env.PHOTOS.put(cle, donnees, { httpMetadata: { contentType: type, cacheControl: 'public, max-age=31536000, immutable' } })
    .then(() => json({ url: `${r.photos}/${cle}`, cle }));
}

export async function onRequestPost(ctx) {
  const p = await preparer(ctx); if (p.erreur) return p.erreur;
  const { r, q } = p, url = new URL(ctx.request.url);

  // ── ADMIN : copie d'une ancienne photo Supabase vers R2 (transfert) ──
  if (url.searchParams.get('copier')) {
    if (!q.admin) return json({ error: 'Réservé à l’administrateur.' }, 403);
    let b; try { b = await ctx.request.json(); } catch (e) { return json({ error: 'Requête invalide.' }, 400); }
    const src = String(b.source || ''), base = `${r.url}/storage/v1/object/public/`;
    if (!src.startsWith(base) || !UUID.test(String(b.vendeur_id || '')) || !DOSSIERS.includes(b.dossier)) return json({ error: 'Source invalide.' }, 400);
    const rep = await fetch(src);
    if (!rep.ok) return json({ error: 'Photo introuvable chez Supabase (' + rep.status + ').' }, 404);
    const type = (rep.headers.get('Content-Type') || '').split(';')[0].trim();
    if (!TYPES[type]) return json({ error: 'Format non pris en charge : ' + type }, 415);
    const d = await rep.arrayBuffer();
    if (d.byteLength > MAX * 2) return json({ error: 'Photo trop lourde.' }, 413);
    return enregistrer(ctx, r, b.vendeur_id, b.dossier, type, d);
  }

  // ── VENDEUR : envoi d'une photo (déjà réduite par le navigateur) ──
  if (!q.vendeur) return json({ error: 'Aucune boutique liée à ce compte.' }, 403);
  const dossier = url.searchParams.get('dossier');
  const type = (ctx.request.headers.get('Content-Type') || '').split(';')[0].trim();
  if (!DOSSIERS.includes(dossier)) return json({ error: 'Dossier non autorisé.' }, 400);
  if (!TYPES[type]) return json({ error: 'Seules les images WebP, JPEG ou PNG sont acceptées.' }, 415);
  const taille = Number(ctx.request.headers.get('Content-Length') || 0);
  if (taille > MAX) return json({ error: 'Photo trop lourde (800 Ko maximum).' }, 413);
  const d = await ctx.request.arrayBuffer();
  if (!d.byteLength || d.byteLength > MAX) return json({ error: 'Photo vide ou trop lourde (800 Ko maximum).' }, 413);
  return enregistrer(ctx, r, q.vendeur, dossier, type, d);
}

export async function onRequestDelete(ctx) {
  const p = await preparer(ctx); if (p.erreur) return p.erreur;
  const { q } = p;
  let b; try { b = await ctx.request.json(); } catch (e) { return json({ error: 'Requête invalide.' }, 400); }

  // ── ADMIN : tout le dossier d'un vendeur (suppression d'une boutique) ──
  if (b.prefixe) {
    if (!q.admin || !/^[0-9a-f-]{36}\/$/.test(b.prefixe)) return json({ error: 'Réservé à l’administrateur.' }, 403);
    let n = 0, curseur;
    do {
      const l = await ctx.env.PHOTOS.list({ prefix: b.prefixe, cursor: curseur, limit: 1000 });
      const cles = l.objects.map((o) => o.key);
      if (cles.length) { await ctx.env.PHOTOS.delete(cles); n += cles.length; }
      curseur = l.truncated ? l.cursor : undefined;
    } while (curseur);
    return json({ supprimees: n });
  }

  const cles = Array.isArray(b.cles) ? b.cles.slice(0, 100).map(String) : [];
  const valide = (k) => /^[0-9a-f-]{36}\/[a-z]+\/[0-9a-f-]{36}\.(webp|jpg|png)$/.test(k) && (q.admin || k.startsWith(q.vendeur + '/'));
  if (!cles.length || !cles.every(valide)) return json({ error: 'Fichiers non autorisés.' }, 403);
  await ctx.env.PHOTOS.delete(cles);
  return json({ supprimees: cles.length });
}

// ── ADMIN : liste des photos présentes dans R2 (page par page) pour retrouver les fichiers qui ne servent plus ──
export async function onRequestGet(ctx) {
  const p = await preparer(ctx); if (p.erreur) return p.erreur;
  if (!p.q.admin) return json({ error: 'Réservé à l’administrateur.' }, 403);
  const curseur = new URL(ctx.request.url).searchParams.get('curseur') || undefined;
  const l = await ctx.env.PHOTOS.list({ limit: 1000, cursor: curseur });
  return json({
    cles: l.objects.map((o) => ({ cle: o.key, taille: o.size || 0, le: o.uploaded ? new Date(o.uploaded).toISOString() : null })),
    suite: l.truncated ? l.cursor : null
  });
}

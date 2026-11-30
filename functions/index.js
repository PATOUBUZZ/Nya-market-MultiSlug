/* ============================================================================
   Aperçu de partage d'une BOUTIQUE : GET /?vendeur=<lien>
   Quand un vendeur colle le lien de sa boutique dans WhatsApp, l'aperçu affiche le nom de SA boutique, sa description
   et sa bannière (ou son logo, ou sa première photo) — au lieu de l'aperçu général de la plateforme.
   Sans « ?vendeur= », la page d'accueil est servie telle quelle (aucune requête en plus).
   OPTIMISATION : seuls les ROBOTS de partage déclenchent une lecture de la base (les clients chargent déjà la boutique
   eux-mêmes) ; leur réponse est gardée 5 min dans le cache de Cloudflare.
   ============================================================================ */
import { reecrirePage, textesBoutique, estRobot } from '../server/apercu.js';
import { reglages } from '../server/reglages.js';

export async function onRequestGet(ctx) {
  const url = new URL(ctx.request.url);
  const slug = String(url.searchParams.get('vendeur') || '').toLowerCase().trim();
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || slug.length < 3 || slug.length > 40 || !estRobot(ctx.request)) return ctx.next();
  const cache = typeof caches !== 'undefined' ? caches.default : null, cle = new Request(url.origin + '/?vendeur=' + slug + '&apercu=1');
  if (cache) { try { const deja = await cache.match(cle); if (deja) return deja; } catch (e) { /* sans cache */ } }
  const page = await ctx.next();
  if (!page.ok || !/text\/html/i.test(page.headers.get('Content-Type') || '')) return page;
  let t = null;
  try {
    const r = await reglages(ctx);
    if (r) {
      const rep = await fetch(`${r.url}/rest/v1/rpc/apercu_boutique?p_slug=${encodeURIComponent(slug)}`, { headers: r.entetes });
      const b = rep.ok ? await rep.json() : null;
      if (b && b.nom) t = textesBoutique(b, r.plateforme);
    }
  } catch (e) { t = null; }
  if (!t) return page;
  const html = reecrirePage(await page.text(), t, slug);
  const rep = new Response(html, { status: 200, headers: {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'public, max-age=300',
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'SAMEORIGIN'
  } });
  if (cache) { try { ctx.waitUntil(cache.put(cle, rep.clone())); } catch (e) { /* sans cache */ } }
  return rep;
}

/* ============================================================================
   server/reglages.js — adresse Supabase + clé PUBLIQUE pour les fonctions Cloudflare
   Lues dans les variables Cloudflare (SUPABASE_URL, SUPABASE_KEY) si elles existent, sinon dans public/config.js :
   un seul endroit à remplir. La clé est la même clé publique que celle du site (jamais la clé service_role).
   ============================================================================ */
let memo = null;
export async function reglages(ctx) {
  const env = ctx.env || {};
  let url = String(env.SUPABASE_URL || ''), cle = String(env.SUPABASE_KEY || ''), devise = String(env.DEVISE || ''), nom = '';
  if (!url || !cle || !devise || !nom) {
    if (!memo) {
      try {
        const r = await env.ASSETS.fetch(new Request(new URL('/config.js', ctx.request.url).toString()));
        const t = r.ok ? await r.text() : '';
        const lire = (k) => ((new RegExp(k + "\\s*:\\s*['\"]([^'\"]+)['\"]").exec(t) || [])[1] || '');
        memo = { url: lire('supabaseUrl'), cle: lire('supabaseKey'), devise: lire('devise'), nom: (/plateforme\s*:\s*\{[^}]*?nom\s*:\s*['"]([^'"]+)['"]/.exec(t) || [])[1] || '' };
      } catch (e) { memo = {}; }
    }
    url = url || memo.url || ''; cle = cle || memo.cle || ''; devise = devise || memo.devise || ''; nom = memo.nom || '';
  }
  url = url.replace(/\/+$/, '');
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url) || !cle || /VOTRE/i.test(cle)) return null;
  const entetes = { apikey: cle, Accept: 'application/json' };
  if (/^eyJ/.test(cle)) entetes.Authorization = 'Bearer ' + cle;           // ancienne clé « anon » (JWT)
  return { url, entetes, devise: devise || 'FCFA', plateforme: nom || 'Nya Market' };
}

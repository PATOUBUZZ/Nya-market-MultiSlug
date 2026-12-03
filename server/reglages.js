/* ============================================================================
   server/reglages.js — adresse Supabase + clé PUBLIQUE (+ adresse publique des photos R2) pour les fonctions Cloudflare
   Lues dans les variables Cloudflare (SUPABASE_URL, SUPABASE_KEY, PHOTOS_URL) si elles existent, sinon dans public/config.js :
   un seul endroit à remplir. La clé est la même clé publique que celle du site (jamais la clé service_role).
   (Toute adresse https est acceptée : Supabase hébergé ou installé sur votre propre serveur.)
   ============================================================================ */
let memo = null;
export async function reglages(ctx) {
  const env = ctx.env || {};
  if (!memo) {
    try {
      const r = await env.ASSETS.fetch(new Request(new URL('/config.js', ctx.request.url).toString()));
      const t = r.ok ? await r.text() : '';
      const lire = (k) => ((new RegExp('(?:^|[\\s,{])' + k + "\\s*:\\s*['\"]([^'\"]*)['\"]").exec(t) || [])[1] || '');
      memo = { url: lire('supabaseUrl'), cle: lire('supabaseKey'), devise: lire('devise'), r2: lire('r2Url'),
               nom: (/plateforme\s*:\s*\{[^}]*?nom\s*:\s*['"]([^'"]+)['"]/.exec(t) || [])[1] || '' };
    } catch (e) { memo = {}; }
  }
  const url = String(env.SUPABASE_URL || memo.url || '').replace(/\/+$/, '');
  const cle = String(env.SUPABASE_KEY || memo.cle || '');
  if (!/^https:\/\/[^\s/]+$/i.test(url) || /VOTRE/i.test(url) || !cle || /VOTRE/i.test(cle)) return null;
  const entetes = { apikey: cle, Accept: 'application/json' };
  if (/^eyJ/.test(cle)) entetes.Authorization = 'Bearer ' + cle;           // ancienne clé « anon » (JWT)
  return { url, cle, entetes, devise: String(env.DEVISE || memo.devise || 'FCFA'), plateforme: memo.nom || 'Nya Market',
           photos: String(env.PHOTOS_URL || memo.r2 || '').replace(/\/+$/, '') };
}

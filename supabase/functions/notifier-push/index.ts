// @ts-nocheck
/* ============================================================================
   Fonction Supabase « notifier-push » — envoie les NOTIFICATIONS PUSH (Android, ordinateur, iPhone installé)
   ----------------------------------------------------------------------------
   Appelée par la base (WEBHOOK pg_net, fonction SQL public.pousser du script SQL/9) avec :
     en-tête  x-push-secret: <secret>         (le même que dans admin.html > Réglages > Notifications push)
     corps    { titre, texte, lien, abonnements: [{ endpoint, p256dh, auth }, …] }
   Elle chiffre chaque message (norme Web Push, RFC 8291 « aes128gcm ») et le signe (VAPID, RFC 8292) avec WebCrypto :
   aucune bibliothèque externe, aucune donnée lue dans la base.
   SECRETS à créer (Supabase > Edge Functions > Secrets) — valeurs affichées par admin.html au moment de la configuration :
     PUSH_SECRET   le secret partagé
     VAPID_JWK     la clé privée (texte JSON commençant par {"kty":"EC" …)
     VAPID_SUJET   facultatif, ex. mailto:vous@gmail.com
   ⚠️ Dans les réglages de la fonction, DÉSACTIVEZ « Enforce JWT verification » (la base l'appelle avec le secret, pas avec un jeton).
   Bonus : si les secrets automatiques SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY existent, les téléphones désinstallés
   (réponse 404/410 du service de notification) sont retirés de la table push_abonnements.
   ============================================================================ */
const enc = new TextEncoder();

function versOctets(s) {
  s = String(s).replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const b = atob(s), o = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) o[i] = b.charCodeAt(i);
  return o;
}
function versB64(buf) {
  const u = new Uint8Array(buf); let s = '';
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function joindre(...parts) {
  const n = parts.reduce((t, p) => t + p.length, 0), o = new Uint8Array(n); let i = 0;
  for (const p of parts) { o.set(p, i); i += p.length; }
  return o;
}
async function hkdf(sel, cle, info, longueur) {
  const k = await crypto.subtle.importKey('raw', cle, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: sel, info }, k, longueur * 8));
}

/** Chiffrement Web Push (RFC 8291, aes128gcm, un seul bloc) */
export async function chiffrer(message, p256dh, auth, essai = null) {   // (essai : clé et sel imposés, uniquement pour le test officiel de la RFC)
  const uaPublique = versOctets(p256dh), secretAuth = versOctets(auth);
  const ephemere = essai ? essai.cle : await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublique = new Uint8Array(await crypto.subtle.exportKey('raw', ephemere.publicKey));
  const cleUa = await crypto.subtle.importKey('raw', uaPublique, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const secretEcdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: cleUa }, ephemere.privateKey, 256));
  const ikm = await hkdf(secretAuth, secretEcdh, joindre(enc.encode('WebPush: info\0'), uaPublique, asPublique), 32);
  const sel = essai ? essai.sel : crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(sel, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(sel, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const k = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const chiffre = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, k, joindre(message, new Uint8Array([2]))));
  return joindre(sel, new Uint8Array([0, 0, 16, 0]), new Uint8Array([65]), asPublique, chiffre);
}

/** Jeton VAPID (RFC 8292) signé ES256 avec la clé privée JWK */
export async function jetonVapid(jwk, audience, sujet) {
  const cle = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const tete = versB64(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const corps = versB64(enc.encode(JSON.stringify({ aud: audience, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: sujet })));
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, cle, enc.encode(tete + '.' + corps));
  return tete + '.' + corps + '.' + versB64(signature);
}
export function clePublique(jwk) { return versB64(joindre(new Uint8Array([4]), versOctets(jwk.x), versOctets(jwk.y))); }

/** Envoie une notification à un téléphone ; renvoie le code HTTP du service de notification (201 = reçu) */
export async function envoyerPush(abo, donnees, jwk, sujet, envoi = fetch) {
  const cible = new URL(abo.endpoint);
  const corps = await chiffrer(enc.encode(JSON.stringify(donnees)), abo.p256dh, abo.auth);
  const jeton = await jetonVapid(jwk, cible.origin, sujet);
  const r = await envoi(abo.endpoint, { method: 'POST', body: corps, headers: {
    'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high',
    Authorization: `vapid t=${jeton}, k=${clePublique(jwk)}` } });
  return r.status;
}

function egal(a, b) {                                   // comparaison à temps constant du secret
  a = String(a || ''); b = String(b || '');
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0 && a.length > 0;
}
const reponse = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json' } });

export async function traiter(req, env) {
  if (req.method !== 'POST') return reponse({ error: 'POST uniquement' }, 405);
  if (!egal(req.headers.get('x-push-secret'), env.PUSH_SECRET)) return reponse({ error: 'Secret invalide' }, 401);
  let jwk;
  try { jwk = JSON.parse(env.VAPID_JWK || ''); } catch (e) { return reponse({ error: 'Secret VAPID_JWK manquant ou invalide' }, 500); }
  let b;
  try { b = await req.json(); } catch (e) { return reponse({ error: 'Corps invalide' }, 400); }
  const abos = (Array.isArray(b.abonnements) ? b.abonnements : []).filter((a) => a && /^https:\/\//.test(a.endpoint)).slice(0, 500);
  const donnees = { titre: String(b.titre || '').slice(0, 80), texte: String(b.texte || '').slice(0, 200), lien: /^\/[^/]/.test(b.lien || '') ? b.lien : '/' };
  const sujet = env.VAPID_SUJET || 'mailto:admin@example.com';
  const codes = await Promise.all(abos.map((a) => envoyerPush(a, donnees, jwk, sujet).catch(() => 0)));
  const morts = abos.filter((a, i) => codes[i] === 404 || codes[i] === 410).map((a) => a.endpoint);
  if (morts.length && env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
    await Promise.all(morts.map((ep) => fetch(`${env.SUPABASE_URL}/rest/v1/push_abonnements?endpoint=eq.${encodeURIComponent(ep)}`, {
      method: 'DELETE', headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` } }).catch(() => null)));
  }
  return reponse({ envoyes: codes.filter((c) => c >= 200 && c < 300).length, echecs: codes.filter((c) => !(c >= 200 && c < 300)).length, retires: morts.length });
}

if (typeof Deno !== 'undefined') {
  Deno.serve((req) => traiter(req, Deno.env.toObject()));
}

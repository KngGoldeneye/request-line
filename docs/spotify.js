// Login (PKCE, so no client secret is needed) and Spotify Web API calls.

const SCOPES = 'streaming user-read-email user-read-private user-read-playback-state user-modify-playback-state user-read-currently-playing user-library-read playlist-read-private playlist-read-collaborative';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';
// On your computer Spotify returns to /callback. On a hosted page (such as GitHub
// Pages) it returns to the page itself, because there is no server to handle /callback.
const base = new URL('.', location.href);
export const redirectUri = () => (base.hostname === '127.0.0.1' ? `${base.origin}/callback` : base.href);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const read = () => JSON.parse(localStorage.getItem('request-line.tokens') || 'null');
export const getClientId = () => localStorage.getItem('request-line.clientId') || '';
export const setClientId = (id) => localStorage.setItem('request-line.clientId', id);
export const isLoggedIn = () => Boolean(getClientId() && read());
export const logout = () => localStorage.removeItem('request-line.tokens');

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = () => b64url(crypto.getRandomValues(new Uint8Array(48)));

export async function login() {
  const verifier = random();
  const state = random();
  sessionStorage.setItem('request-line.login', JSON.stringify({ verifier, state }));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  location.assign('https://accounts.spotify.com/authorize?' + new URLSearchParams({
    client_id: getClientId(), response_type: 'code', redirect_uri: redirectUri(), scope: SCOPES,
    code_challenge_method: 'S256', code_challenge: challenge, state,
  }));
}

async function tokenRequest(params) {
  const res = await fetch(TOKEN_URL, { method: 'POST', body: new URLSearchParams({ client_id: getClientId(), ...params }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error_description || 'Spotify login failed.'), { code: body.error });
  const old = read();
  localStorage.setItem('request-line.tokens', JSON.stringify({
    access: body.access_token,
    refresh: body.refresh_token || old?.refresh,
    expires: Date.now() + body.expires_in * 1000,
  }));
  return body.access_token;
}

// Finishes a login if Spotify has just sent us back here.
export async function finishLogin() {
  const q = new URLSearchParams(location.search);
  if (!q.has('code') && !q.has('error')) return;
  const saved = JSON.parse(sessionStorage.getItem('request-line.login') || 'null');
  sessionStorage.removeItem('request-line.login');
  history.replaceState(null, '', base.pathname);
  if (q.get('error')) throw new Error(q.get('error') === 'access_denied' ? 'Spotify access was not allowed. Connect again to continue.' : `Spotify said: ${q.get('error')}`);
  if (!saved || saved.state !== q.get('state')) throw new Error('That login link has expired. Connect again.');
  await tokenRequest({ grant_type: 'authorization_code', code: q.get('code'), redirect_uri: redirectUri(), code_verifier: saved.verifier });
}

let refreshing = null;
export async function getToken(force = false) {
  const t = read();
  if (!t) throw Object.assign(new Error('Connect Spotify first.'), { loggedOut: true });
  if (!force && t.expires > Date.now() + 60_000) return t.access;
  refreshing ??= tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh })
    .catch((e) => {
      if (e.code === 'invalid_grant') { logout(); e.loggedOut = true; e.message = 'Your Spotify login has expired. Connect again.'; }
      throw e;
    })
    .finally(() => { refreshing = null; });
  return refreshing;
}

export async function api(method, path, body, attempt = 0) {
  const res = await fetch(`https://api.spotify.com/v1${path}`, {
    method,
    headers: { Authorization: `Bearer ${await getToken()}`, ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  if (res.status === 401 && attempt === 0) { await getToken(true); return api(method, path, body, 1); }
  if (res.status === 429 && attempt < 2) {
    const secs = Number(res.headers.get('Retry-After')) || 1;
    if (secs <= 5) { await wait(secs * 1000); return api(method, path, body, attempt + 1); }
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* some player calls reply with plain text */ }
  if (res.ok) return data;

  const reason = data?.error?.reason;
  const detail = data?.error?.message || text;
  let message = `Spotify error ${res.status}${detail ? `: ${detail}` : ''}`;
  if (reason === 'PREMIUM_REQUIRED') message = 'Spotify only lets Premium accounts control playback. Choose Spotify Free in Settings to use this without Premium.';
  else if (res.status === 403 && /premium/i.test(detail)) message = 'The Spotify account that made your developer app needs active Premium. If you just subscribed, it can take a few hours. Or choose Spotify Free in Settings.';
  else if (res.status === 429) message = 'Spotify is limiting requests. Wait a minute, then try again.';
  else if (res.status === 403 && path === '/me') message = 'Spotify refused this account. The app owner needs Premium, and other people must be added under User Management in the Spotify dashboard.';
  throw Object.assign(new Error(message), { status: res.status, reason });
}

export const search = (q, types) => api('GET', '/search?' + new URLSearchParams({ q, type: types.join(','), limit: 10 }));

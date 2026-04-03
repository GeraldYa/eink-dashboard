/**
 * Claude Code Usage Monitor via OAuth API
 * One-time browser auth, then auto-refresh token
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const CLIENT_ID = '9d1c250a-e61b-44d9-88ed-5944d1962f5e';
const AUTHORIZE_URL = 'https://claude.ai/oauth/authorize';
const TOKEN_URL = 'https://platform.claude.com/v1/oauth/token';
const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';
const REDIRECT_URI = 'http://localhost:18924/callback';
const SCOPES = 'user:inference user:profile';
const USER_AGENT = 'claude-code/2.0.32';

const CREDS_FILE = path.join(__dirname, 'claude_creds.json');
let cachedUsage = null;
let cachedUsageTime = 0;

// PKCE
function generatePKCE() {
  const verifier = crypto.randomBytes(64).toString('base64url').slice(0, 128);
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

// Store pending auth state
let pendingAuth = null;

function getAuthUrl() {
  const { verifier, challenge } = generatePKCE();
  const state = crypto.randomBytes(32).toString('base64url');
  pendingAuth = { verifier, state };

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    scope: SCOPES,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  return `${AUTHORIZE_URL}?${params}`;
}

function loadCreds() {
  try { return JSON.parse(fs.readFileSync(CREDS_FILE, 'utf-8')); } catch { return null; }
}

function saveCreds(creds) {
  fs.writeFileSync(CREDS_FILE, JSON.stringify(creds, null, 2));
  fs.chmodSync(CREDS_FILE, 0o600);
}

function isExpired(creds) {
  return Date.now() >= (creds.expiresAt - 600000);
}

async function exchangeCode(code) {
  const resp = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'authorization_code',
      code,
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      code_verifier: pendingAuth.verifier,
      state: pendingAuth.state,
    }),
  });
  if (!resp.ok) throw new Error(`Token exchange failed: ${resp.status}`);
  const data = await resp.json();
  const creds = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + (data.expires_in || 28800) * 1000,
  };
  saveCreds(creds);
  pendingAuth = null;
  return creds;
}

async function refreshToken(creds) {
  const resp = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'refresh_token',
      refresh_token: creds.refreshToken,
      client_id: CLIENT_ID,
    }),
  });
  if (!resp.ok) return null;
  const data = await resp.json();
  creds.accessToken = data.access_token;
  creds.expiresAt = Date.now() + (data.expires_in || 28800) * 1000;
  if (data.refresh_token) creds.refreshToken = data.refresh_token;
  saveCreds(creds);
  return creds;
}

async function fetchUsage() {
  // Cache for 5 min
  if (cachedUsage && Date.now() - cachedUsageTime < 300000) return cachedUsage;

  let creds = loadCreds();
  if (!creds) return null;

  if (isExpired(creds)) {
    creds = await refreshToken(creds);
    if (!creds) return null;
  }

  const resp = await fetch(USAGE_URL, {
    headers: {
      'Authorization': `Bearer ${creds.accessToken}`,
      'anthropic-beta': 'oauth-2025-04-20',
      'User-Agent': USER_AGENT,
      'Accept': 'application/json',
    },
  });

  if (resp.status === 401) {
    creds = await refreshToken(creds);
    if (!creds) return null;
    const retry = await fetch(USAGE_URL, {
      headers: {
        'Authorization': `Bearer ${creds.accessToken}`,
        'anthropic-beta': 'oauth-2025-04-20',
        'User-Agent': USER_AGENT,
        'Accept': 'application/json',
      },
    });
    if (!retry.ok) return null;
    const data = await retry.json();
    cachedUsage = data;
    cachedUsageTime = Date.now();
    return data;
  }

  if (!resp.ok) return null;
  const data = await resp.json();
  cachedUsage = data;
  cachedUsageTime = Date.now();
  return data;
}

function isAuthed() {
  return loadCreds() !== null;
}

module.exports = { getAuthUrl, exchangeCode, fetchUsage, isAuthed, pendingAuth: () => pendingAuth };

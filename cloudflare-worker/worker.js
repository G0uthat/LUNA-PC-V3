/**
 * Cloudflare Worker para Luma Desktop (OAuth 2.0 Google + Google Drive).
 *
 * Guarda de forma segura GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET en secrets
 * de Cloudflare Workers para no exponer el client_secret en el instalador .exe
 * ni en el repositorio público/tiendas.
 *
 * Endpoints:
 *   POST /token   -> { code, code_verifier, redirect_uri }
 *   POST /refresh -> { refresh_token }
 */

const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const MAX_FIELD_LENGTH = 4096;

const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

function isAllowedOrigin(origin, env) {
  if (!origin) return false;
  const configured =
    typeof env?.ALLOWED_ORIGINS === 'string'
      ? env.ALLOWED_ORIGINS.split(',')
          .map((item) => item.trim())
          .filter(Boolean)
      : [];
  const allowList = configured.length > 0 ? configured : DEFAULT_ALLOWED_ORIGINS;
  if (allowList.includes(origin)) return true;

  try {
    const parsed = new URL(origin);
    if (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    if (parsed.protocol === 'app:' || parsed.protocol === 'capacitor:') {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function buildSecurityAndCorsHeaders(request, env) {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    Pragma: 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  });

  const origin = request.headers.get('Origin');
  if (origin && isAllowedOrigin(origin, env)) {
    headers.set('Access-Control-Allow-Origin', origin);
  }
  return headers;
}

function jsonResponse(data, status, headers) {
  return new Response(JSON.stringify(data), {
    status,
    headers,
  });
}

function readRequiredString(body, key) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return '';
  const value = body[key];
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_FIELD_LENGTH) return '';
  return trimmed;
}

function isValidLoopbackRedirectUri(uri) {
  try {
    const parsed = new URL(uri);
    if (parsed.protocol === 'http:') {
      return parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
    }
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

async function parseJsonRequest(request) {
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > 32 * 1024) {
    return { error: 'La solicitud excede el tamaño máximo permitido.' };
  }
  try {
    const raw = await request.text();
    if (!raw || raw.length > 32 * 1024) {
      return { error: 'El cuerpo JSON está vacío o es demasiado grande.' };
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { error: 'El cuerpo debe ser un objeto JSON válido.' };
    }
    return { data: parsed };
  } catch {
    return { error: 'Cuerpo JSON inválido.' };
  }
}

async function forwardToGoogleToken(params, headers) {
  let googleRes;
  try {
    googleRes = await fetch(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    });
  } catch {
    console.error('[Luma Worker] Error de red al conectar con oauth2.googleapis.com.');
    return jsonResponse(
      {
        error: 'upstream_network_error',
        error_description: 'No se pudo conectar con los servidores de autenticación de Google.',
      },
      502,
      headers
    );
  }

  const rawText = await googleRes.text();
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    console.error('[Luma Worker] Respuesta no JSON de Google OAuth, status:', googleRes.status);
    return jsonResponse(
      {
        error: 'upstream_invalid_response',
        error_description: 'Google devolvió una respuesta inesperada al procesar el token.',
      },
      502,
      headers
    );
  }

  if (!googleRes.ok) {
    // Solo registrar estado HTTP y código de error genérico; nunca tokens, códigos ni secretos.
    console.warn('[Luma Worker] Google OAuth devolvió error:', {
      status: googleRes.status,
      error: typeof parsed?.error === 'string' ? parsed.error : 'unknown',
    });
  }

  return jsonResponse(parsed, googleRes.status, headers);
}

export default {
  async fetch(request, env) {
    const headers = buildSecurityAndCorsHeaders(request, env);
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'OPTIONS') {
      const preflightHeaders = new Headers(headers);
      preflightHeaders.delete('Content-Type');
      return new Response(null, { status: 204, headers: preflightHeaders });
    }

    if (request.method !== 'POST') {
      return jsonResponse(
        {
          error: 'method_not_allowed',
          error_description: 'Solo se permiten solicitudes POST en /token y /refresh.',
        },
        405,
        headers
      );
    }

    if (pathname !== '/token' && pathname !== '/refresh') {
      return jsonResponse(
        {
          error: 'not_found',
          error_description: 'Endpoint no encontrado. Usa POST /token o POST /refresh.',
        },
        404,
        headers
      );
    }

const DEFAULT_GOOGLE_CLIENT_ID =
  '742509214443-hg1q9eic69efochr25upbum4b5r49h2q.apps.googleusercontent.com';

    const clientId =
      (typeof env?.GOOGLE_CLIENT_ID === 'string' ? env.GOOGLE_CLIENT_ID.trim() : '') ||
      DEFAULT_GOOGLE_CLIENT_ID;
    const clientSecret =
      typeof env?.GOOGLE_CLIENT_SECRET === 'string' ? env.GOOGLE_CLIENT_SECRET.trim() : '';

    if (!clientSecret) {
      console.error('[Luma Worker] Secreto GOOGLE_CLIENT_SECRET no configurado.');
      return jsonResponse(
        {
          error: 'server_misconfigured',
          error_description:
            'El Worker no tiene configurado el secreto GOOGLE_CLIENT_SECRET.',
        },
        500,
        headers
      );
    }

    const parsedBody = await parseJsonRequest(request);
    if (parsedBody.error || !parsedBody.data) {
      return jsonResponse(
        {
          error: 'invalid_request',
          error_description: parsedBody.error || 'Solicitud JSON inválida.',
        },
        400,
        headers
      );
    }

    if (pathname === '/token') {
      const code = readRequiredString(parsedBody.data, 'code');
      const codeVerifier = readRequiredString(parsedBody.data, 'code_verifier');
      const redirectUri = readRequiredString(parsedBody.data, 'redirect_uri');

      if (!code || !codeVerifier || !redirectUri) {
        return jsonResponse(
          {
            error: 'invalid_request',
            error_description:
              'Los campos code, code_verifier y redirect_uri son obligatorios.',
          },
          400,
          headers
        );
      }

      if (!isValidLoopbackRedirectUri(redirectUri)) {
        return jsonResponse(
          {
            error: 'invalid_request',
            error_description: 'El redirect_uri proporcionado no tiene un formato válido.',
          },
          400,
          headers
        );
      }

      const params = new URLSearchParams({
        code,
        code_verifier: codeVerifier,
        redirect_uri: redirectUri,
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'authorization_code',
      });

      return forwardToGoogleToken(params, headers);
    }

    // POST /refresh
    const refreshToken = readRequiredString(parsedBody.data, 'refresh_token');
    if (!refreshToken) {
      return jsonResponse(
        {
          error: 'invalid_request',
          error_description: 'El campo refresh_token es obligatorio.',
        },
        400,
        headers
      );
    }

    const params = new URLSearchParams({
      refresh_token: refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'refresh_token',
    });

    return forwardToGoogleToken(params, headers);
  },
};

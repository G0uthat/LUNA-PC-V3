import {
  DriveAuthState,
  DriveFileCategory,
  DriveFileItem,
} from './driveTypes';
import {
  deleteCachedDriveFile,
  getCachedDriveFile,
  listCachedDriveFileSummaries,
  putCachedDriveFile,
} from './driveCache';
import { LUMA_CORE_CONFIG } from '../core/config';
import { loadGoogleGsiScript } from './googleGsiLoader';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
export const FOLDER_MIME = 'application/vnd.google-apps.folder';

export function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function extractGoogleAppIdFromClientId(clientId: string): string | null {
  const match = clientId.trim().match(/^(\d{6,})-/);
  return match ? match[1] : null;
}

export const GOOGLE_OAUTH_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.appdata',
].join(' ');

export const UNAVAILABLE_LOGIN_MESSAGE =
  'El inicio de sesión no está disponible en este momento';
export const SESSION_EXPIRED_NOTICE = 'Tu sesión expiró, vuelve a conectar Google';

// Strict in-memory token store (NEVER written to localStorage/sessionStorage!)
let inMemoryAccessToken: string | null = null;
let inMemoryTokenExpiresAt = 0;
let inMemoryUser: { email?: string; name?: string; picture?: string } = {};
let sessionActive = false;
let tokenNeedsRenewal = false;
let offlineSession = false;
let restoringSession =
  typeof window !== 'undefined' && Boolean(window.lumaDesktop?.silentRefreshGoogle);
let refreshTimerId: number | null = null;
let silentRefreshPromise: Promise<string | null> | null = null;
let redirectHydrationError: string | null = null;
let pendingAuthNotice: string | null = null;

const OAUTH_REDIRECT_STATE_KEY = 'luma_oauth_redirect_state_v1';

type AuthListener = (state: DriveAuthState) => void;
const authListeners = new Set<AuthListener>();

function emitAuthState() {
  const snapshot = getDriveAuthState();
  authListeners.forEach((cb) => cb(snapshot));
}

export function subscribeDriveAuth(listener: AuthListener): () => void {
  authListeners.add(listener);
  listener(getDriveAuthState());
  return () => {
    authListeners.delete(listener);
  };
}

export function getAndClearDriveAuthNotice(): string | null {
  const msg = pendingAuthNotice;
  pendingAuthNotice = null;
  return msg;
}

export function getDriveAuthState(): DriveAuthState {
  const validToken = Boolean(
    inMemoryAccessToken && Date.now() < inMemoryTokenExpiresAt - 15_000
  );
  const connected = sessionActive || validToken;
  const isOfflineNow = typeof navigator !== 'undefined' && !navigator.onLine;
  return {
    connected,
    restoring: restoringSession,
    offlineSession: connected && (offlineSession || isOfflineNow),
    email: connected ? inMemoryUser.email : undefined,
    name: connected ? inMemoryUser.name : undefined,
    picture: connected ? inMemoryUser.picture : undefined,
    expiresAt: validToken ? inMemoryTokenExpiresAt : undefined,
    tokenNeedsRenewal: sessionActive && !validToken ? true : tokenNeedsRenewal,
    scopeMode: 'drive.file',
  };
}

export function getInMemoryAccessToken(): string | null {
  if (!inMemoryAccessToken) return null;
  if (Date.now() >= inMemoryTokenExpiresAt - 10_000) return null;
  return inMemoryAccessToken;
}

export function getAndClearRedirectAuthError(): string | null {
  const msg = redirectHydrationError;
  redirectHydrationError = null;
  return msg;
}

/* --------------------------------------------------------------------------
 * Folder URL Parser — Supports ALL Google Drive link formats
 * ------------------------------------------------------------------------*/
export function extractDriveFolderId(rawInput: string): string | null {
  const input = rawInput.trim();
  if (!input) return null;

  // 1. /folders/{ID} (supports /drive/folders/ID, /drive/u/0/folders/ID, ?usp=sharing, etc.)
  const folderMatch = input.match(/\/folders\/([a-zA-Z0-9_-]{10,})/);
  if (folderMatch) return folderMatch[1];

  // 2. ?id={ID} or &id={ID}
  const queryIdMatch = input.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (queryIdMatch) return queryIdMatch[1];

  // 3. Raw Google Drive folder ID (20-64 alphanumeric + _ -)
  if (/^[a-zA-Z0-9_-]{15,80}$/.test(input)) {
    return input;
  }

  return null;
}

/* --------------------------------------------------------------------------
 * Friendly Spanish Error Translator
 * ------------------------------------------------------------------------*/
export function translateDriveError(err: unknown): string {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return 'Sin conexión a internet. Revisa tu red e inténtalo de nuevo.';
  }
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const lower = msg.toLowerCase();

  if (
    lower.includes('popup_failed_to_open') ||
    lower.includes('popup blocked') ||
    lower.includes('emergente')
  ) {
    return 'El navegador bloqueó la ventana emergente de Google. Permite las ventanas emergentes para este sitio e inténtalo de nuevo.';
  }
  if (
    lower.includes('popup_closed') ||
    lower.includes('cerraste la ventana') ||
    lower.includes('cancel')
  ) {
    return 'Cancelaste el inicio de sesión con Google antes de completarlo. Inténtalo de nuevo cuando quieras.';
  }
  if (lower.includes('login_timeout') || lower.includes('tiempo de espera agotado')) {
    return 'Tiempo de espera agotado al iniciar sesión con Google en el navegador.';
  }
  if (
    lower.includes('token_revoked') ||
    lower.includes('invalid_grant') ||
    lower.includes('session_expired')
  ) {
    return SESSION_EXPIRED_NOTICE;
  }
  if (
    lower.includes('org_internal') ||
    lower.includes('unverified') ||
    lower.includes('modo de pruebas') ||
    lower.includes('no está autorizado')
  ) {
    return 'Tu correo no está autorizado para usar esta app en modo de pruebas. Pide al administrador que añada tu cuenta como usuario de prueba en Google Cloud.';
  }
  if (lower.includes('access_denied')) {
    return 'No se pudo completar el acceso con Google. Si la app está en modo de pruebas, verifica que tu correo esté autorizado; si no, acepta los permisos solicitados.';
  }
  if (lower.includes('401') || lower.includes('invalid credentials') || lower.includes('unauthenticated')) {
    return 'Tu sesión de Google Drive expiró. Pulsa «Iniciar sesión con Google» para renovarla.';
  }
  if (lower.includes('403') || lower.includes('insufficient') || lower.includes('forbidden')) {
    if (lower.includes('storagequotaexceeded') || lower.includes('quota')) {
      return 'Tu Google Drive no tiene espacio disponible o alcanzó el límite de cuota.';
    }
    return 'Sin permisos suficientes para acceder a esa carpeta. Comprueba que tu cuenta tenga acceso.';
  }
  if (lower.includes('404') || lower.includes('not found')) {
    return 'La carpeta o archivo ya no existe en Google Drive o fue eliminado.';
  }
  if (lower.includes('429') || lower.includes('rate limit')) {
    return 'Google Drive pidió esperar unos segundos por demasiadas solicitudes. Intenta de nuevo en un momento.';
  }
  if (
    lower.includes('network_error') ||
    lower.includes('offline') ||
    lower.includes('failed to fetch') ||
    lower.includes('network')
  ) {
    return 'Sin conexión a internet o no se pudo contactar con Google. Revisa tu red e inténtalo de nuevo.';
  }
  return msg || 'Ocurrió un error al comunicarse con Google Drive.';
}

/* --------------------------------------------------------------------------
 * Google Identity Services (OAuth 2.0 Token Client & Desktop PKCE)
 * ------------------------------------------------------------------------*/
function mapGisCallbackError(codeOrType: string, description?: string): Error {
  const code = (codeOrType || '').toLowerCase();
  const desc = (description || '').toLowerCase();
  const combined = `${code} ${desc}`;

  if (
    (typeof navigator !== 'undefined' && !navigator.onLine) ||
    code === 'network_error' ||
    code === 'offline' ||
    combined.includes('sin conexión')
  ) {
    return new Error('Sin conexión a internet. Revisa tu red e inténtalo de nuevo.');
  }

  if (code === 'login_timeout' || combined.includes('tiempo de espera agotado')) {
    return new Error('Tiempo de espera agotado al iniciar sesión con Google en el navegador.');
  }

  if (
    code === 'token_revoked' ||
    code === 'invalid_grant' ||
    code === 'session_expired' ||
    combined.includes('revocad')
  ) {
    return new Error(SESSION_EXPIRED_NOTICE);
  }

  if (
    code === 'popup_failed_to_open' ||
    combined.includes('popup_failed_to_open') ||
    combined.includes('failed to open') ||
    combined.includes('popup blocked')
  ) {
    return new Error(
      'El navegador bloqueó la ventana emergente de Google. Permite las ventanas emergentes para este sitio e inténtalo de nuevo.'
    );
  }

  if (
    code === 'popup_closed' ||
    code === 'popup_closed_by_user' ||
    combined.includes('popup_closed') ||
    combined.includes('closed the popup')
  ) {
    return new Error(
      'Cerraste la ventana de Google antes de completar el inicio de sesión. Inténtalo de nuevo cuando quieras.'
    );
  }

  if (code === 'access_denied' && combined.includes('cancel')) {
    return new Error(
      'Cancelaste el inicio de sesión en el navegador. Inténtalo de nuevo cuando quieras.'
    );
  }

  if (
    code === 'org_internal' ||
    code === 'unverified_app' ||
    code === 'restricted_client' ||
    combined.includes('test') ||
    combined.includes('developer') ||
    combined.includes('not allowed') ||
    combined.includes('403')
  ) {
    return new Error(
      'Tu correo no está autorizado para usar esta app en modo de pruebas. Pide al administrador que añada tu cuenta como usuario de prueba en Google Cloud.'
    );
  }

  if (code === 'access_denied' || combined.includes('access_denied')) {
    return new Error(
      'Acceso denegado por Google. Si la app está en modo de pruebas, verifica que tu correo esté autorizado; si no, acepta los permisos solicitados.'
    );
  }

  if (code === 'oauth_worker_not_configured' || combined.includes('worker_url')) {
    return new Error(
      description ||
        'Falta configurar la URL del Cloudflare Worker en Ajustes → Fuentes (Drive) para iniciar sesión con Google.'
    );
  }

  if (code === 'oauth_worker_error') {
    return new Error(
      description ||
        'El servidor OAuth (Cloudflare Worker) no pudo completar el intercambio de credenciales con Google.'
    );
  }

  if (code === 'invalid_request' && (desc.includes('client_secret') || desc.includes('worker'))) {
    return new Error(
      description ||
        'Falta GOOGLE_CLIENT_SECRET en el Cloudflare Worker para completar el inicio de sesión.'
    );
  }

  if (
    code === 'invalid_client' ||
    code === 'unauthorized_client' ||
    code === 'origin_mismatch' ||
    code === 'redirect_uri_mismatch' ||
    code === 'invalid_request' ||
    combined.includes('invalid_client') ||
    combined.includes('origin')
  ) {
    console.error('[Luma Auth] Error de configuración OAuth en Google Cloud:', {
      code: codeOrType,
      description,
      origin: typeof window !== 'undefined' ? window.location.origin : '',
    });
    return new Error(UNAVAILABLE_LOGIN_MESSAGE);
  }

  console.error('[Luma Auth] Error inesperado de Google OAuth:', {
    code: codeOrType,
    description,
  });
  return new Error(
    description || 'No se pudo completar el inicio de sesión con Google. Inténtalo de nuevo.'
  );
}

function scheduleSilentRefresh(expiresInSec: number) {
  if (refreshTimerId) {
    window.clearTimeout(refreshTimerId);
    refreshTimerId = null;
  }
  const fiftyMinutesMs = 50 * 60 * 1000;
  const beforeExpiryMs = Math.max(60_000, (expiresInSec - 600) * 1000);
  const delayMs = Math.min(fiftyMinutesMs, beforeExpiryMs);
  console.info(
    `[Luma Auth] Próxima renovación automática de access token en ~${Math.round(delayMs / 60_000)} min.`
  );
  refreshTimerId = window.setTimeout(() => {
    if (!sessionActive) return;
    if (!navigator.onLine) {
      offlineSession = true;
      tokenNeedsRenewal = true;
      emitAuthState();
      return;
    }
    void trySilentRefreshToken();
  }, delayMs);
}

async function fetchGoogleUserInfo(token: string): Promise<void> {
  try {
    const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return;
    const data = (await res.json()) as { email?: string; name?: string; picture?: string };
    inMemoryUser = {
      email: data.email || inMemoryUser.email,
      name: data.name || inMemoryUser.name,
      picture: data.picture || inMemoryUser.picture,
    };
    console.info('[Luma Auth] Perfil de Google verificado:', { email: inMemoryUser.email });
  } catch {
    // non-fatal
  }
}

async function resolveEffectiveGoogleClientId(): Promise<string> {
  if (typeof window !== 'undefined' && window.lumaDesktop?.oauthGoogle) {
    const desktopId = LUMA_CORE_CONFIG.publicGoogleDesktopClientId.trim();
    if (desktopId) return desktopId;
    if (window.lumaDesktop.getOAuthClientId) {
      return (await window.lumaDesktop.getOAuthClientId()).trim();
    }
    return '';
  }
  return LUMA_CORE_CONFIG.publicGoogleClientId.trim();
}

function isMobileBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent);
}

function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as unknown as { standalone?: boolean };
  return Boolean(
    nav.standalone ||
      window.matchMedia?.('(display-mode: standalone)')?.matches ||
      window.matchMedia?.('(display-mode: fullscreen)')?.matches
  );
}

function generateOAuthNonce(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '');
  }
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

function getWebRedirectUri(): string {
  if (typeof window === 'undefined') return '';
  return `${window.location.origin}${window.location.pathname}`;
}

function launchGoogleOAuthRedirect(clientId: string, loginHint?: string): void {
  if (typeof window === 'undefined') return;
  const nonce = generateOAuthNonce();
  try {
    sessionStorage.setItem(OAUTH_REDIRECT_STATE_KEY, nonce);
  } catch {
    // ignore restricted storage
  }
  const redirectUri = getWebRedirectUri();
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'token',
    scope: GOOGLE_OAUTH_SCOPES,
    include_granted_scopes: 'true',
    state: nonce,
    prompt: loginHint ? 'none' : 'select_account consent',
  });
  if (loginHint) {
    params.set('login_hint', loginHint);
  }
  console.info('[Luma Auth] Iniciando flujo OAuth por redirect (móvil/PWA):', {
    redirectUri,
    scopes: GOOGLE_OAUTH_SCOPES,
  });
  window.location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
}

export function consumeGoogleOAuthRedirectCallback(): boolean {
  if (typeof window === 'undefined') return false;
  const hash = window.location.hash || '';
  if (!hash || (!hash.includes('access_token=') && !hash.includes('error='))) {
    return false;
  }

  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const accessToken = params.get('access_token');
  const expiresIn = Number(params.get('expires_in') || 3500) || 3500;
  const returnedState = params.get('state') || '';
  const oauthError = params.get('error');
  const oauthErrorDesc = params.get('error_description') || undefined;

  // Strip sensitive fragment from browser URL immediately
  try {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  } catch {
    // ignore
  }

  let expectedState: string | null = null;
  try {
    expectedState = sessionStorage.getItem(OAUTH_REDIRECT_STATE_KEY);
    sessionStorage.removeItem(OAUTH_REDIRECT_STATE_KEY);
  } catch {
    // ignore
  }

  if (expectedState && returnedState && expectedState !== returnedState) {
    console.error('[Luma Auth] State inválido al regresar de Google OAuth redirect.');
    redirectHydrationError = 'La verificación de seguridad de Google expiró. Intenta iniciar sesión de nuevo.';
    return false;
  }

  if (oauthError || !accessToken) {
    const mapped = mapGisCallbackError(oauthError || 'access_denied', oauthErrorDesc);
    console.error('[Luma Auth] Error devuelto por Google OAuth redirect:', mapped.message);
    redirectHydrationError = mapped.message;
    return false;
  }

  inMemoryAccessToken = accessToken;
  inMemoryTokenExpiresAt = Date.now() + expiresIn * 1000;
  sessionActive = true;
  tokenNeedsRenewal = false;
  console.info('[Luma Auth] Token OAuth restaurado desde redirect móvil.', { expiresIn });
  emitAuthState();

  void fetchGoogleUserInfo(accessToken).then(() => {
    scheduleSilentRefresh(expiresIn);
    emitAuthState();
  });

  return true;
}

// Consume OAuth redirect hash immediately if returning from mobile Google sign-in
if (typeof window !== 'undefined') {
  consumeGoogleOAuthRedirectCallback();
}

export async function restoreElectronDriveSession(): Promise<{
  restored: boolean;
  preservedOffline?: boolean;
  errorCode?: string;
  errorMessage?: string;
}> {
  if (typeof window === 'undefined' || !window.lumaDesktop?.silentRefreshGoogle) {
    restoringSession = false;
    emitAuthState();
    return { restored: false };
  }

  restoringSession = true;
  emitAuthState();

  try {
    console.info('[Luma Auth] Restaurando sesión guardada desde safeStorage...');
    const res = await window.lumaDesktop.silentRefreshGoogle();

    if (res?.ok && res.accessToken) {
      const expiresIn = res.expiresIn ?? 3500;
      inMemoryAccessToken = res.accessToken;
      inMemoryTokenExpiresAt = Date.now() + expiresIn * 1000;
      if (res.profile) {
        inMemoryUser = {
          email: res.profile.email || inMemoryUser.email,
          name: res.profile.name || inMemoryUser.name,
          picture: res.profile.picture || inMemoryUser.picture,
        };
      }
      sessionActive = true;
      offlineSession = false;
      tokenNeedsRenewal = false;
      restoringSession = false;
      await fetchGoogleUserInfo(res.accessToken);
      scheduleSilentRefresh(expiresIn);
      emitAuthState();
      console.info('[Luma Auth] Sesión restaurada y access token renovado automáticamente.', {
        email: inMemoryUser.email,
      });
      return { restored: true };
    }

    if (res?.errorCode === 'token_revoked' || res?.errorCode === 'session_expired') {
      console.warn(`[Luma Auth] Sesión expirada o revocada al abrir (${res.errorCode}).`);
      restoringSession = false;
      signOutGoogleDrive({ notice: SESSION_EXPIRED_NOTICE });
      return {
        restored: false,
        errorCode: res.errorCode,
        errorMessage: SESSION_EXPIRED_NOTICE,
      };
    }

    if (
      (res?.errorCode === 'network_error' || res?.errorCode === 'refresh_failed') &&
      res?.hasSavedSession
    ) {
      console.info('[Luma Auth] Sin internet al abrir; conservando sesión guardada en modo offline.', {
        email: res.profile?.email,
      });
      if (res.profile) {
        inMemoryUser = {
          email: res.profile.email || inMemoryUser.email,
          name: res.profile.name || inMemoryUser.name,
          picture: res.profile.picture || inMemoryUser.picture,
        };
      }
      sessionActive = true;
      offlineSession = true;
      tokenNeedsRenewal = true;
      restoringSession = false;
      emitAuthState();
      return {
        restored: false,
        preservedOffline: true,
        errorCode: res.errorCode,
        errorMessage:
          res.message || 'Sin conexión a internet. Tu sesión se conserva hasta recuperar red.',
      };
    }

    console.info('[Luma Auth] No se encontró sesión guardada en este dispositivo.');
    restoringSession = false;
    emitAuthState();
    return { restored: false, errorCode: res?.errorCode };
  } catch (err) {
    restoringSession = false;
    emitAuthState();
    return {
      restored: false,
      errorMessage: err instanceof Error ? err.message : undefined,
    };
  }
}

export async function trySilentRefreshToken(): Promise<string | null> {
  if (!sessionActive) return null;
  const current = getInMemoryAccessToken();
  if (current) return current;

  if (silentRefreshPromise) {
    return silentRefreshPromise;
  }

  silentRefreshPromise = (async () => {
    try {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        offlineSession = true;
        tokenNeedsRenewal = true;
        emitAuthState();
        return null;
      }
      console.info('[Luma Auth] Renovando access token silenciosamente...');
      const next = await signInWithGoogleDrive({ silent: true });
      if (next.connected && getInMemoryAccessToken()) {
        offlineSession = false;
        tokenNeedsRenewal = false;
        console.info('[Luma Auth] Token renovado silenciosamente con éxito.');
        return getInMemoryAccessToken();
      }
      return null;
    } catch (err) {
      const msg = err instanceof Error ? err.message.toLowerCase() : '';
      if (
        msg.includes('token_revoked') ||
        msg.includes('session_expired') ||
        msg.includes('revocad') ||
        msg.includes('invalid_grant') ||
        msg.includes('vuelve a conectar google')
      ) {
        console.warn('[Luma Auth] Refresh token revocado o expirado durante renovación.');
        signOutGoogleDrive({ notice: SESSION_EXPIRED_NOTICE });
        return null;
      }
      console.warn('[Luma Auth] Renovación silenciosa pendiente (sesión conservada):', err);
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        offlineSession = true;
      }
      tokenNeedsRenewal = true;
      emitAuthState();
      return null;
    } finally {
      silentRefreshPromise = null;
    }
  })();

  return silentRefreshPromise;
}

export async function signInWithGoogleDrive(
  options?: { silent?: boolean }
): Promise<DriveAuthState> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('Sin conexión a internet. Revisa tu red e inténtalo de nuevo.');
  }

  const isElectron = typeof window !== 'undefined' && Boolean(window.lumaDesktop?.oauthGoogle);
  const clientId = await resolveEffectiveGoogleClientId();
  if (!clientId && !(options?.silent && isElectron)) {
    console.error(
      isElectron
        ? '[Luma Auth] Falta configurar el Client ID público de Google (tipo Aplicación de escritorio).'
        : '[Luma Auth] Falta configurar VITE_GOOGLE_CLIENT_ID para habilitar el inicio de sesión con Google.'
    );
    throw new Error(UNAVAILABLE_LOGIN_MESSAGE);
  }

  if (!options?.silent) {
    console.info('[Luma Auth] Iniciando sesión con Google...', {
      electron: isElectron,
      mobile: isMobileBrowser(),
      standalonePwa: isStandalonePwa(),
      scopes: GOOGLE_OAUTH_SCOPES,
    });
  }

  // 1. Electron desktop (.exe): system browser + PKCE S256 + 127.0.0.1 random port + safeStorage refresh_token
  if (isElectron && window.lumaDesktop?.oauthGoogle) {
    if (options?.silent) {
      if (window.lumaDesktop.silentRefreshGoogle) {
        const refreshed = await window.lumaDesktop.silentRefreshGoogle();
        if (refreshed?.ok && refreshed.accessToken) {
          const expiresIn = refreshed.expiresIn ?? 3500;
          inMemoryAccessToken = refreshed.accessToken;
          inMemoryTokenExpiresAt = Date.now() + expiresIn * 1000;
          if (refreshed.profile) {
            inMemoryUser = {
              email: refreshed.profile.email || inMemoryUser.email,
              name: refreshed.profile.name || inMemoryUser.name,
              picture: refreshed.profile.picture || inMemoryUser.picture,
            };
          }
          sessionActive = true;
          offlineSession = false;
          tokenNeedsRenewal = false;
          restoringSession = false;
          await fetchGoogleUserInfo(refreshed.accessToken);
          scheduleSilentRefresh(expiresIn);
          emitAuthState();
          return getDriveAuthState();
        }
        if (refreshed?.errorCode === 'token_revoked' || refreshed?.errorCode === 'session_expired') {
          signOutGoogleDrive({ notice: SESSION_EXPIRED_NOTICE });
          throw new Error(`${refreshed.errorCode}: ${SESSION_EXPIRED_NOTICE}`);
        }
        if (refreshed?.errorCode === 'network_error') {
          offlineSession = true;
          tokenNeedsRenewal = true;
          emitAuthState();
          throw new Error(
            refreshed.message || 'Sin conexión a internet. Revisa tu red para renovar la sesión.'
          );
        }
      }
      tokenNeedsRenewal = true;
      emitAuthState();
      throw new Error('401 unauthenticated');
    }

    try {
      const result = await window.lumaDesktop.oauthGoogle({
        clientId,
        scope: GOOGLE_OAUTH_SCOPES,
      });
      const expiresIn = result.expiresIn ?? 3500;
      inMemoryAccessToken = result.accessToken;
      inMemoryTokenExpiresAt = Date.now() + expiresIn * 1000;
      if (result.profile) {
        inMemoryUser = {
          email: result.profile.email || inMemoryUser.email,
          name: result.profile.name || inMemoryUser.name,
          picture: result.profile.picture || inMemoryUser.picture,
        };
      }
      sessionActive = true;
      offlineSession = false;
      tokenNeedsRenewal = false;
      restoringSession = false;
      pendingAuthNotice = null;
      await fetchGoogleUserInfo(result.accessToken);
      scheduleSilentRefresh(expiresIn);
      emitAuthState();
      return getDriveAuthState();
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err ?? '');
      const cleanMsg = rawMsg
        .replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '')
        .trim();
      console.error('[Luma Auth] Error en OAuth escritorio:', cleanMsg);
      const colonIdx = cleanMsg.indexOf(':');
      if (colonIdx > 0 && /^[a-z_]+$/i.test(cleanMsg.slice(0, colonIdx).trim())) {
        throw mapGisCallbackError(
          cleanMsg.slice(0, colonIdx).trim(),
          cleanMsg.slice(colonIdx + 1).trim()
        );
      }
      if (/^[a-z_]+$/i.test(cleanMsg)) {
        throw mapGisCallbackError(cleanMsg);
      }
      throw new Error(cleanMsg || 'No se pudo completar el acceso con Google.');
    }
  }

  // 2. Installed mobile PWA: standalone windows block popups reliably -> go straight to OAuth redirect
  if (!options?.silent && isStandalonePwa()) {
    launchGoogleOAuthRedirect(clientId, inMemoryUser.email);
    return new Promise<DriveAuthState>(() => undefined);
  }

  try {
    await loadGoogleGsiScript();
  } catch (scriptErr) {
    if (!options?.silent && isMobileBrowser()) {
      console.warn('[Luma Auth] gsi/client bloqueado en móvil; usando fallback OAuth redirect.');
      launchGoogleOAuthRedirect(clientId, inMemoryUser.email);
      return new Promise<DriveAuthState>(() => undefined);
    }
    throw scriptErr;
  }

  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    if (!options?.silent && isMobileBrowser()) {
      launchGoogleOAuthRedirect(clientId, inMemoryUser.email);
      return new Promise<DriveAuthState>(() => undefined);
    }
    console.error('[Luma Auth] window.google.accounts.oauth2 no está disponible después de cargar gsi/client.');
    throw new Error(
      'No se pudo inicializar el servicio de Google. Verifica tu conexión o bloqueadores de scripts.'
    );
  }

  return new Promise<DriveAuthState>((resolve, reject) => {
    try {
      const client = oauth2.initTokenClient({
        client_id: clientId,
        scope: GOOGLE_OAUTH_SCOPES,
        callback: async (resp) => {
          if (resp.error || !resp.access_token) {
            const code = (resp.error || '').toLowerCase();
            if (
              !options?.silent &&
              (code === 'popup_failed_to_open' || (isMobileBrowser() && code.includes('popup')))
            ) {
              launchGoogleOAuthRedirect(clientId, inMemoryUser.email);
              return;
            }
            reject(mapGisCallbackError(resp.error || 'access_denied', resp.error_description));
            return;
          }
          const expiresIn = resp.expires_in ?? 3500;
          inMemoryAccessToken = resp.access_token;
          inMemoryTokenExpiresAt = Date.now() + expiresIn * 1000;
          sessionActive = true;
          tokenNeedsRenewal = false;
          await fetchGoogleUserInfo(resp.access_token);
          scheduleSilentRefresh(expiresIn);
          emitAuthState();
          resolve(getDriveAuthState());
        },
        error_callback: (err) => {
          const type = (err.type || '').toLowerCase();
          const msg = (err.message || '').toLowerCase();
          if (
            !options?.silent &&
            (type === 'popup_failed_to_open' ||
              msg.includes('popup_failed_to_open') ||
              msg.includes('popup blocked') ||
              msg.includes('failed to open') ||
              (isMobileBrowser() && type !== 'popup_closed' && type !== 'popup_closed_by_user'))
          ) {
            console.warn('[Luma Auth] Popup falló en navegador/móvil; cambiando automáticamente a OAuth redirect.');
            launchGoogleOAuthRedirect(clientId, inMemoryUser.email);
            return;
          }
          reject(mapGisCallbackError(err.type || 'popup_closed', err.message));
        },
      });

      client.requestAccessToken({
        prompt: options?.silent ? '' : 'select_account consent',
        ...(options?.silent && inMemoryUser.email ? { hint: inMemoryUser.email } : {}),
      });
    } catch (err) {
      console.error('[Luma Auth] Excepción al iniciar TokenClient:', err);
      if (!options?.silent && isMobileBrowser()) {
        launchGoogleOAuthRedirect(clientId, inMemoryUser.email);
        return;
      }
      reject(
        err instanceof Error
          ? err
          : new Error('No se pudo abrir el inicio de sesión de Google.')
      );
    }
  });
}

export function signOutGoogleDrive(options?: { notice?: string }): void {
  if (refreshTimerId) {
    window.clearTimeout(refreshTimerId);
    refreshTimerId = null;
  }
  const token = inMemoryAccessToken;
  inMemoryAccessToken = null;
  inMemoryTokenExpiresAt = 0;
  inMemoryUser = {};
  sessionActive = false;
  offlineSession = false;
  tokenNeedsRenewal = false;
  restoringSession = false;
  if (options?.notice) {
    pendingAuthNotice = options.notice;
  }
  if (typeof window !== 'undefined' && window.lumaDesktop?.signOutGoogle) {
    void window.lumaDesktop.signOutGoogle();
  }
  if (token && window.google?.accounts?.oauth2?.revoke) {
    try {
      window.google.accounts.oauth2.revoke(token);
    } catch {
      // ignore
    }
  }
  console.info('[Luma Auth] Sesión de Google cerrada; los datos locales se conservan intactos.');
  emitAuthState();
}

/* --------------------------------------------------------------------------
 * Google Picker (folders & book files under drive.file)
 * ------------------------------------------------------------------------*/
export async function pickDriveFolderWithGooglePicker(
  apiKey?: string
): Promise<{ id: string; name: string } | null> {
  const token = getInMemoryAccessToken();
  if (!token) {
    throw new Error('Inicia sesión con Google antes de abrir el selector de carpetas.');
  }

  const effectiveClientId = await resolveEffectiveGoogleClientId();
  const appId = extractGoogleAppIdFromClientId(effectiveClientId);
  if (typeof window !== 'undefined' && window.lumaDesktop?.openDrivePicker) {
    const docs = await window.lumaDesktop.openDrivePicker({
      accessToken: token,
      mode: 'folder',
      appId: appId ?? undefined,
      apiKey: apiKey?.trim() || undefined,
    });
    return docs[0] ? { id: docs[0].id, name: docs[0].name } : null;
  }

  if (!window.gapi) {
    throw new Error('Google Picker aún no está listo. Intenta de nuevo en unos segundos.');
  }

  await new Promise<void>((resolve) => {
    window.gapi!.load('picker', () => resolve());
  });

  const pickerNs = window.google?.picker;
  if (!pickerNs) {
    throw new Error('No se pudo inicializar Google Picker.');
  }

  return new Promise<{ id: string; name: string } | null>((resolve) => {
    const view = new pickerNs.DocsView(pickerNs.ViewId.FOLDERS);
    view.setIncludeFolders(true);
    view.setSelectFolderEnabled(true);
    view.setMimeTypes(FOLDER_MIME);

    const builder = new pickerNs.PickerBuilder();
    builder.addView(view);
    builder.setOAuthToken(token);
    if (appId) builder.setAppId(appId);
    if (apiKey?.trim()) {
      builder.setDeveloperKey(apiKey.trim());
    }
    builder.setTitle('Selecciona una carpeta de Google Drive para Luma');
    builder.setCallback((data) => {
      if (data.action === pickerNs.Action.PICKED && data.docs && data.docs[0]) {
        resolve({ id: data.docs[0].id, name: data.docs[0].name });
      } else if (data.action === pickerNs.Action.CANCEL) {
        resolve(null);
      }
    });
    builder.build().setVisible(true);
  });
}

export async function pickDriveBookFilesWithGooglePicker(
  apiKey?: string
): Promise<Array<{ id: string; name: string; mimeType?: string }>> {
  const token = getInMemoryAccessToken();
  if (!token) {
    throw new Error('Inicia sesión con Google antes de importar archivos desde Drive.');
  }

  const effectiveClientId = await resolveEffectiveGoogleClientId();
  const appId = extractGoogleAppIdFromClientId(effectiveClientId);
  if (typeof window !== 'undefined' && window.lumaDesktop?.openDrivePicker) {
    return window.lumaDesktop.openDrivePicker({
      accessToken: token,
      mode: 'books',
      appId: appId ?? undefined,
      apiKey: apiKey?.trim() || undefined,
    });
  }

  if (!window.gapi) {
    throw new Error('Google Picker aún no está disponible. Verifica tu conexión o bloqueadores.');
  }

  await new Promise<void>((resolve) => {
    window.gapi!.load('picker', () => resolve());
  });

  const pickerNs = window.google?.picker;
  if (!pickerNs) {
    throw new Error('No se pudo inicializar Google Picker.');
  }

  return new Promise<Array<{ id: string; name: string; mimeType?: string }>>((resolve) => {
    const view = new pickerNs.DocsView(pickerNs.ViewId.DOCS);
    view.setIncludeFolders(true);
    view.setSelectFolderEnabled(false);
    view.setMimeTypes(
      [
        'application/pdf',
        'application/epub+zip',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'text/plain',
        'text/markdown',
        'application/x-fictionbook+xml',
        'application/octet-stream',
        'image/png',
        'image/jpeg',
        'image/webp',
      ].join(',')
    );

    const builder = new pickerNs.PickerBuilder();
    builder.addView(view);
    if (pickerNs.Feature?.MULTISELECT_ENABLED) {
      builder.enableFeature(pickerNs.Feature.MULTISELECT_ENABLED);
    }
    builder.setOAuthToken(token);
    if (appId) builder.setAppId(appId);
    if (apiKey?.trim()) {
      builder.setDeveloperKey(apiKey.trim());
    }
    builder.setTitle('Selecciona libros o documentos de Google Drive para Luma');
    builder.setCallback((data) => {
      if (data.action === pickerNs.Action.PICKED && data.docs && data.docs.length > 0) {
        resolve(
          data.docs.map((d) => ({
            id: d.id,
            name: d.name,
            mimeType: d.mimeType,
          }))
        );
      } else if (data.action === pickerNs.Action.CANCEL) {
        resolve([]);
      }
    });
    builder.build().setVisible(true);
  });
}

/* --------------------------------------------------------------------------
 * Authenticated Fetch Helper
 * ------------------------------------------------------------------------*/
async function getValidAccessTokenOrRefresh(): Promise<string> {
  let token = getInMemoryAccessToken();
  if (!token && sessionActive) {
    token = await trySilentRefreshToken();
  }
  if (!token) {
    throw new Error('401 unauthenticated');
  }
  return token;
}

async function driveFetch(url: string, init?: RequestInit, allowRetry = true): Promise<Response> {
  if (!navigator.onLine) {
    throw new Error('offline');
  }
  const token = await getValidAccessTokenOrRefresh();
  const headers = new Headers(init?.headers ?? {});
  headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(url, { ...init, headers });
  if (res.status === 401 && allowRetry && sessionActive) {
    inMemoryAccessToken = null;
    inMemoryTokenExpiresAt = 0;
    const renewed = await trySilentRefreshToken();
    if (renewed) {
      return driveFetch(url, init, false);
    }
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`${res.status} ${text || res.statusText}`);
  }
  return res;
}

/* --------------------------------------------------------------------------
 * File Categorizer
 * ------------------------------------------------------------------------*/
export function categorizeDriveFile(name: string, mimeType: string): DriveFileCategory {
  if (mimeType === FOLDER_MIME) return 'folder';
  const lower = name.toLowerCase();
  if (lower.endsWith('.luma.json') || lower.endsWith('.luma')) return 'notebook';
  if (mimeType === 'application/pdf' || lower.endsWith('.pdf')) return 'pdf';
  if (
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    lower.endsWith('.docx')
  ) {
    return 'docx';
  }
  if (
    mimeType.startsWith('image/') ||
    /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(lower)
  ) {
    return 'image';
  }
  if (/\.(epub|pptx|txt|md|fb2)$/i.test(lower)) return 'book';
  return 'other';
}

/* --------------------------------------------------------------------------
 * Validate Folder & List Folder Contents (with pagination + optional subfolders)
 * ------------------------------------------------------------------------*/
export async function validateDriveFolder(
  folderId: string
): Promise<{ id: string; name: string; canEdit: boolean }> {
  const fields = encodeURIComponent('id,name,mimeType,trashed,capabilities(canAddChildren)');
  const res = await driveFetch(
    `${DRIVE_API}/files/${encodeURIComponent(folderId)}?fields=${fields}&supportsAllDrives=true`
  );
  const data = (await res.json()) as {
    id: string;
    name: string;
    mimeType: string;
    trashed?: boolean;
    capabilities?: { canAddChildren?: boolean };
  };
  if (data.trashed) {
    throw new Error('404 carpeta en papelera');
  }
  if (data.mimeType !== FOLDER_MIME) {
    throw new Error('El enlace ingresado no corresponde a una carpeta de Google Drive.');
  }
  return {
    id: data.id,
    name: data.name,
    canEdit: data.capabilities?.canAddChildren !== false,
  };
}

interface RawDriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  thumbnailLink?: string;
  webViewLink?: string;
}

export async function listDriveFolderPage(
  sourceId: string,
  folderId: string,
  pageToken?: string,
  pageSize = 60
): Promise<{ files: DriveFileItem[]; nextPageToken?: string }> {
  const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
  const fields = encodeURIComponent(
    'nextPageToken,files(id,name,mimeType,size,modifiedTime,thumbnailLink,webViewLink)'
  );
  const tokenParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
  const url = `${DRIVE_API}/files?q=${q}&fields=${fields}&pageSize=${pageSize}&orderBy=folder,modifiedTime desc&supportsAllDrives=true&includeItemsFromAllDrives=true${tokenParam}`;

  const res = await driveFetch(url);
  const data = (await res.json()) as { files?: RawDriveFile[]; nextPageToken?: string };
  const cachedSummaries = await listCachedDriveFileSummaries();
  const cacheMap = new Map(cachedSummaries.map((s) => [s.fileId, s]));

  const items: DriveFileItem[] = (data.files ?? []).map((f) => {
    const isFolder = f.mimeType === FOLDER_MIME;
    const category = categorizeDriveFile(f.name, f.mimeType);
    const cacheEntry = cacheMap.get(f.id);
    const sizeNum = Number(f.size ?? 0) || 0;
    const partialPct =
      cacheEntry && !cacheEntry.completed && sizeNum > 0
        ? Math.min(99, Math.round((cacheEntry.downloadedBytes / sizeNum) * 100))
        : undefined;

    return {
      id: f.id,
      name: f.name,
      mimeType: f.mimeType,
      size: sizeNum,
      modifiedTime: f.modifiedTime ?? new Date().toISOString(),
      sourceId,
      parentFolderId: folderId,
      thumbnailLink: f.thumbnailLink,
      webViewLink: f.webViewLink,
      isFolder,
      category,
      downloaded: Boolean(cacheEntry?.completed),
      partialPercent: partialPct,
      syncState: 'synced',
    };
  });

  return { files: items, nextPageToken: data.nextPageToken };
}

/** Recursively indexes a folder + its subfolders (capped cleanly for mobile memory) */
export async function listDriveFolderRecursive(
  sourceId: string,
  rootFolderId: string,
  maxDepth = 3
): Promise<DriveFileItem[]> {
  const allFiles: DriveFileItem[] = [];
  const queue: Array<{ folderId: string; path: string; depth: number }> = [
    { folderId: rootFolderId, path: '', depth: 0 },
  ];

  while (queue.length > 0 && allFiles.length < 300) {
    const current = queue.shift()!;
    let pageToken: string | undefined;
    do {
      const page = await listDriveFolderPage(sourceId, current.folderId, pageToken, 60);
      for (const item of page.files) {
        if (item.isFolder) {
          if (current.depth < maxDepth) {
            queue.push({
              folderId: item.id,
              path: current.path ? `${current.path} / ${item.name}` : item.name,
              depth: current.depth + 1,
            });
          }
        } else {
          allFiles.push({
            ...item,
            folderPath: current.path || undefined,
          });
        }
      }
      pageToken = page.nextPageToken;
    } while (pageToken && allFiles.length < 300);
  }

  return allFiles;
}

/* --------------------------------------------------------------------------
 * Resumable Download with HTTP Range, Speed, Pause, Resume, Cancel
 * ------------------------------------------------------------------------*/
export interface ResumableDownloadController {
  pause: () => void;
  cancel: () => void;
}

export async function downloadDriveFileResumable(
  file: DriveFileItem,
  callbacks: {
    onProgress: (info: {
      loadedBytes: number;
      totalBytes: number;
      percent: number;
      speedBytesPerSec: number;
    }) => void;
    onControllerReady?: (ctrl: ResumableDownloadController) => void;
  }
): Promise<{ blob: Blob; status: 'completed' | 'paused' | 'cancelled' }> {
  const token = await getValidAccessTokenOrRefresh();

  const existing = await getCachedDriveFile(file.id);
  if (existing?.completed && existing.blob) {
    callbacks.onProgress({
      loadedBytes: existing.totalSize || existing.blob.size,
      totalBytes: existing.totalSize || existing.blob.size,
      percent: 100,
      speedBytesPerSec: 0,
    });
    return { blob: existing.blob, status: 'completed' };
  }

  let paused = false;
  let cancelled = false;
  let abortCtrl = new AbortController();

  callbacks.onControllerReady?.({
    pause: () => {
      paused = true;
      abortCtrl.abort();
    },
    cancel: () => {
      cancelled = true;
      abortCtrl.abort();
    },
  });

  const chunks: BlobPart[] = [];
  let loadedBytes = 0;
  if (existing && !existing.completed && existing.blob && existing.downloadedBytes > 0) {
    chunks.push(existing.blob);
    loadedBytes = existing.downloadedBytes;
  }

  const totalExpected = file.size > 0 ? file.size : 0;
  const CHUNK_SIZE = 512 * 1024; // 512KB ranges so pause/resume works reliably on mobile!
  const url = `${DRIVE_API}/files/${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`;
  let activeToken = token;
  let retried401 = false;

  try {
    // If file size is known and > 0, download in resumable HTTP Range chunks
    if (totalExpected > 0) {
      while (loadedBytes < totalExpected) {
        if (paused || cancelled) break;
        const rangeEnd = Math.min(totalExpected - 1, loadedBytes + CHUNK_SIZE - 1);
        abortCtrl = new AbortController();
        const t0 = performance.now();

        const res = await fetch(url, {
          headers: {
            Authorization: `Bearer ${activeToken}`,
            Range: `bytes=${loadedBytes}-${rangeEnd}`,
          },
          signal: abortCtrl.signal,
        });

        if (res.status === 401 && !retried401 && sessionActive) {
          retried401 = true;
          inMemoryAccessToken = null;
          inMemoryTokenExpiresAt = 0;
          const renewed = await trySilentRefreshToken();
          if (renewed) {
            activeToken = renewed;
            continue;
          }
        }

        if (!res.ok && res.status !== 206) {
          throw new Error(`${res.status} ${res.statusText}`);
        }

        const buf = await res.arrayBuffer();
        chunks.push(buf);
        loadedBytes += buf.byteLength;
        const elapsedSec = Math.max(0.05, (performance.now() - t0) / 1000);
        const speed = Math.round(buf.byteLength / elapsedSec);
        const percent = Math.min(100, Math.round((loadedBytes / totalExpected) * 100));

        callbacks.onProgress({
          loadedBytes,
          totalBytes: totalExpected,
          percent,
          speedBytesPerSec: speed,
        });

        // Checkpoint partial blob so resume works even after closing the modal/tab
        const partialBlob = new Blob(chunks, { type: file.mimeType || 'application/octet-stream' });
        await putCachedDriveFile({
          fileId: file.id,
          name: file.name,
          mimeType: file.mimeType,
          totalSize: totalExpected,
          modifiedTime: file.modifiedTime,
          completed: loadedBytes >= totalExpected,
          blob: partialBlob,
          downloadedBytes: loadedBytes,
          updatedAt: Date.now(),
        });

        if (buf.byteLength === 0) break;
      }
    } else {
      // Unknown file size: stream directly
      abortCtrl = new AbortController();
      let res = await fetch(url, {
        headers: { Authorization: `Bearer ${activeToken}` },
        signal: abortCtrl.signal,
      });
      if (res.status === 401 && !retried401 && sessionActive) {
        retried401 = true;
        inMemoryAccessToken = null;
        inMemoryTokenExpiresAt = 0;
        const renewed = await trySilentRefreshToken();
        if (renewed) {
          activeToken = renewed;
          abortCtrl = new AbortController();
          res = await fetch(url, {
            headers: { Authorization: `Bearer ${activeToken}` },
            signal: abortCtrl.signal,
          });
        }
      }
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      const t0 = performance.now();
      const reader = res.body?.getReader();
      if (reader) {
        while (true) {
          if (paused || cancelled) break;
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            loadedBytes += value.byteLength;
            const elapsedSec = Math.max(0.1, (performance.now() - t0) / 1000);
            callbacks.onProgress({
              loadedBytes,
              totalBytes: loadedBytes,
              percent: 50,
              speedBytesPerSec: Math.round(loadedBytes / elapsedSec),
            });
          }
        }
      } else {
        const buf = await res.arrayBuffer();
        chunks.push(buf);
        loadedBytes = buf.byteLength;
      }
    }
  } catch (err) {
    if (cancelled) {
      await deleteCachedDriveFile(file.id);
      return { blob: new Blob(), status: 'cancelled' };
    }
    if (paused) {
      const partialBlob = new Blob(chunks, { type: file.mimeType || 'application/octet-stream' });
      await putCachedDriveFile({
        fileId: file.id,
        name: file.name,
        mimeType: file.mimeType,
        totalSize: totalExpected || loadedBytes,
        modifiedTime: file.modifiedTime,
        completed: false,
        blob: partialBlob,
        downloadedBytes: loadedBytes,
        updatedAt: Date.now(),
      });
      return { blob: partialBlob, status: 'paused' };
    }
    throw err;
  }

  if (cancelled) {
    await deleteCachedDriveFile(file.id);
    return { blob: new Blob(), status: 'cancelled' };
  }

  const finalBlob = new Blob(chunks, { type: file.mimeType || 'application/octet-stream' });
  if (paused) {
    await putCachedDriveFile({
      fileId: file.id,
      name: file.name,
      mimeType: file.mimeType,
      totalSize: totalExpected || loadedBytes,
      modifiedTime: file.modifiedTime,
      completed: false,
      blob: finalBlob,
      downloadedBytes: loadedBytes,
      updatedAt: Date.now(),
    });
    return { blob: finalBlob, status: 'paused' };
  }

  await putCachedDriveFile({
    fileId: file.id,
    name: file.name,
    mimeType: file.mimeType,
    totalSize: finalBlob.size,
    modifiedTime: file.modifiedTime,
    completed: true,
    blob: finalBlob,
    downloadedBytes: finalBlob.size,
    updatedAt: Date.now(),
  });

  callbacks.onProgress({
    loadedBytes: finalBlob.size,
    totalBytes: finalBlob.size,
    percent: 100,
    speedBytesPerSec: 0,
  });

  return { blob: finalBlob, status: 'completed' };
}

/* --------------------------------------------------------------------------
 * Drive v3 Resumable Upload Protocol (Notebooks .luma.json & Imported Files)
 * ------------------------------------------------------------------------*/
export async function uploadFileResumable(params: {
  parentFolderId: string;
  fileName: string;
  mimeType: string;
  content: Blob | string;
  existingFileId?: string;
  appProperties?: Record<string, string>;
  onProgress?: (percent: number) => void;
}): Promise<{ id: string; modifiedTime: string; size: number; webViewLink?: string }> {
  const token = await getValidAccessTokenOrRefresh();

  const blob =
    typeof params.content === 'string'
      ? new Blob([params.content], { type: params.mimeType })
      : params.content;

  const isUpdate = Boolean(params.existingFileId);
  const initUrl = isUpdate
    ? `${DRIVE_UPLOAD_API}/files/${encodeURIComponent(params.existingFileId!)}?uploadType=resumable&fields=id,modifiedTime,size,webViewLink&supportsAllDrives=true`
    : `${DRIVE_UPLOAD_API}/files?uploadType=resumable&fields=id,modifiedTime,size,webViewLink&supportsAllDrives=true`;

  const metadata: Record<string, unknown> = {
    name: params.fileName,
    mimeType: params.mimeType,
  };
  if (!isUpdate) {
    metadata.parents = [params.parentFolderId];
  }
  if (params.appProperties) {
    metadata.appProperties = params.appProperties;
  }

  // Step 1: Initiate resumable upload session (retry once on 401)
  const sendInit = (bearer: string) =>
    fetch(initUrl, {
      method: isUpdate ? 'PATCH' : 'POST',
      headers: {
        Authorization: `Bearer ${bearer}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': params.mimeType,
        'X-Upload-Content-Length': String(blob.size),
      },
      body: JSON.stringify(metadata),
    });

  let initRes = await sendInit(token);
  if (initRes.status === 401 && sessionActive) {
    inMemoryAccessToken = null;
    inMemoryTokenExpiresAt = 0;
    const renewed = await trySilentRefreshToken();
    if (renewed) {
      initRes = await sendInit(renewed);
    }
  }

  if (!initRes.ok) {
    const errText = await initRes.text().catch(() => '');
    throw new Error(`${initRes.status} ${errText || initRes.statusText}`);
  }

  const uploadUrl = initRes.headers.get('Location');
  if (!uploadUrl) {
    throw new Error('Google Drive no devolvió la URL de subida reanudable.');
  }

  // Step 2: Upload bytes in 512KB chunks (multiple of 256KB as required by Google Drive resumable API)
  const CHUNK_SIZE = 512 * 1024;
  let offset = 0;
  type UploadedMeta = { id: string; modifiedTime?: string; size?: string; webViewLink?: string };
  let finalMeta: UploadedMeta | null = null;

  if (blob.size === 0) {
    const emptyRes = await fetch(uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': params.mimeType },
      body: blob,
    });
    if (!emptyRes.ok) throw new Error(`${emptyRes.status} ${emptyRes.statusText}`);
    finalMeta = (await emptyRes.json()) as UploadedMeta;
    params.onProgress?.(100);
  } else {
    while (offset < blob.size) {
      const end = Math.min(blob.size, offset + CHUNK_SIZE);
      const chunk = blob.slice(offset, end);
      const putRes = await fetch(uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': params.mimeType,
          'Content-Range': `bytes ${offset}-${end - 1}/${blob.size}`,
        },
        body: chunk,
      });

      if (putRes.status === 308) {
        offset = end;
        params.onProgress?.(Math.round((offset / blob.size) * 100));
        continue;
      }
      if (!putRes.ok) {
        const errText = await putRes.text().catch(() => '');
        throw new Error(`${putRes.status} ${errText || putRes.statusText}`);
      }
      finalMeta = (await putRes.json()) as UploadedMeta;
      offset = blob.size;
      params.onProgress?.(100);
    }
  }

  return {
    id: finalMeta?.id ?? params.existingFileId ?? '',
    modifiedTime: finalMeta?.modifiedTime ?? new Date().toISOString(),
    size: Number(finalMeta?.size ?? blob.size) || blob.size,
    webViewLink: finalMeta?.webViewLink,
  };
}

/* --------------------------------------------------------------------------
 * Lookup, Folder Creation, JSON Read, Metadata, Rename, Move, Delete
 * ------------------------------------------------------------------------*/
export async function findDriveItem(params: {
  parentId?: string;
  name: string;
  alternateNames?: string[];
  mimeType?: string;
  appPropertyRole?: string;
  space?: 'drive' | 'appDataFolder';
}): Promise<{ id: string; name: string; webViewLink?: string; modifiedTime?: string } | null> {
  const fields = encodeURIComponent('files(id,name,mimeType,webViewLink,modifiedTime)');
  const space = params.space ?? 'drive';
  const spacesParam =
    space === 'appDataFolder'
      ? '&spaces=appDataFolder'
      : '&supportsAllDrives=true&includeItemsFromAllDrives=true';
  const parentClause =
    params.parentId && space !== 'appDataFolder'
      ? `'${escapeDriveQueryValue(params.parentId)}' in parents and `
      : '';
  const mimeClause = params.mimeType
    ? ` and mimeType = '${escapeDriveQueryValue(params.mimeType)}'`
    : '';

  // 1. Search by appProperties first (stable across renames or locales)
  if (params.appPropertyRole) {
    const qProp = encodeURIComponent(
      `${parentClause}trashed = false${mimeClause} and appProperties has { key='lumaApp' and value='1' } and appProperties has { key='lumaRole' and value='${escapeDriveQueryValue(params.appPropertyRole)}' }`
    );
    const resProp = await driveFetch(
      `${DRIVE_API}/files?q=${qProp}&fields=${fields}&pageSize=5&orderBy=modifiedTime desc${spacesParam}`
    );
    const dataProp = (await resProp.json()) as {
      files?: Array<{ id: string; name: string; webViewLink?: string; modifiedTime?: string }>;
    };
    if (dataProp.files && dataProp.files.length > 0) {
      return dataProp.files[0];
    }
  }

  // 2. Fallback search by exact name (and optional alternate names like LUMA vs Luma)
  const namesToTry = [params.name, ...(params.alternateNames ?? [])];
  for (const candidateName of namesToTry) {
    const qName = encodeURIComponent(
      `${parentClause}trashed = false${mimeClause} and name = '${escapeDriveQueryValue(candidateName)}'`
    );
    const resName = await driveFetch(
      `${DRIVE_API}/files?q=${qName}&fields=${fields}&pageSize=5&orderBy=modifiedTime desc${spacesParam}`
    );
    const dataName = (await resName.json()) as {
      files?: Array<{ id: string; name: string; webViewLink?: string; modifiedTime?: string }>;
    };
    if (dataName.files && dataName.files.length > 0) {
      return dataName.files[0];
    }
  }

  return null;
}

export async function createDriveFolder(params: {
  name: string;
  parentId?: string;
  appProperties?: Record<string, string>;
}): Promise<{ id: string; name: string; webViewLink?: string }> {
  const fields = encodeURIComponent('id,name,webViewLink');
  const body: Record<string, unknown> = {
    name: params.name,
    mimeType: FOLDER_MIME,
  };
  if (params.parentId) {
    body.parents = [params.parentId];
  }
  if (params.appProperties) {
    body.appProperties = params.appProperties;
  }

  const res = await driveFetch(`${DRIVE_API}/files?fields=${fields}&supportsAllDrives=true`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as { id: string; name: string; webViewLink?: string };
  return data;
}

export async function downloadDriveFileJson<T>(fileId: string): Promise<T | null> {
  try {
    const res = await driveFetch(
      `${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`
    );
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export async function getDriveFileMetadata(fileId: string): Promise<{
  id: string;
  name: string;
  mimeType?: string;
  modifiedTime: string;
  size: number;
  webViewLink?: string;
  parents?: string[];
} | null> {
  try {
    const res = await driveFetch(
      `${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,modifiedTime,size,trashed,webViewLink,parents&supportsAllDrives=true`
    );
    const data = (await res.json()) as {
      id: string;
      name: string;
      mimeType?: string;
      modifiedTime?: string;
      size?: string;
      trashed?: boolean;
      webViewLink?: string;
      parents?: string[];
    };
    if (data.trashed) return null;
    return {
      id: data.id,
      name: data.name,
      mimeType: data.mimeType,
      modifiedTime: data.modifiedTime ?? '',
      size: Number(data.size ?? 0) || 0,
      webViewLink: data.webViewLink,
      parents: data.parents,
    };
  } catch {
    return null;
  }
}

export async function renameDriveFile(fileId: string, newName: string): Promise<void> {
  await driveFetch(
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName.trim() }),
    }
  );
}

export async function moveDriveFile(
  fileId: string,
  oldParentFolderId: string,
  newParentFolderId: string
): Promise<void> {
  const qs = `addParents=${encodeURIComponent(newParentFolderId)}&removeParents=${encodeURIComponent(oldParentFolderId)}&supportsAllDrives=true`;
  await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?${qs}`, {
    method: 'PATCH',
  });
}

export async function deleteDriveFile(fileId: string): Promise<void> {
  await driveFetch(
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`,
    { method: 'DELETE' }
  );
}

/** Check if network is Wi-Fi / non-cellular when policy === 'wifi_only' */
export function canAutoSyncNow(policy: 'manual' | 'wifi_only' | 'always'): boolean {
  if (!navigator.onLine) return false;
  if (policy === 'manual') return false;
  if (policy === 'always') return true;
  const conn = (navigator as unknown as { connection?: { type?: string; saveData?: boolean } })
    .connection;
  if (!conn) return true;
  if (conn.saveData) return false;
  if (conn.type && conn.type === 'cellular') return false;
  return true;
}

const { app, BrowserWindow, ipcMain, dialog, shell, screen, safeStorage, net } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');

// Modo portable: si existe portable.flag junto al ejecutable, guardar datos en <carpeta del exe>/data
const exeDir = path.dirname(process.execPath);
const portableFlagPath = path.join(exeDir, 'portable.flag');
if (fs.existsSync(portableFlagPath)) {
  const portableDataDir = path.join(exeDir, 'data');
  try {
    fs.mkdirSync(portableDataDir, { recursive: true });
  } catch {
    // Si ya existe o Electron la creará después, continuar
  }
  app.setPath('userData', portableDataDir);
}

const isDev = !app.isPackaged;
const WORKSPACE_FILE = () => path.join(app.getPath('userData'), 'luma-workspace-v1.json');
const BOUNDS_FILE = () => path.join(app.getPath('userData'), 'luma-window-bounds.json');
const OAUTH_SESSION_FILE = () => path.join(app.getPath('userData'), 'luma-oauth-session.enc');
const OAUTH_CONFIG_FILE = () => path.join(app.getPath('userData'), 'luma-oauth-config.json');

// Días máximos de inactividad antes de exigir nuevo inicio de sesión (sesión deslizante).
const SESSION_MAX_DAYS = 30;
const SESSION_MAX_MS = SESSION_MAX_DAYS * 24 * 60 * 60 * 1000;
const SESSION_EXPIRED_MESSAGE = 'Tu sesión expiró, vuelve a conectar Google';

// Client ID público de tipo "Aplicación de escritorio" en Google Cloud Console (NO usar client_secret).
// Se lee de variables de entorno de compilación o usa el Client ID público configurado por defecto.
const DEFAULT_GOOGLE_DESKTOP_CLIENT_ID =
  '742509214443-hg1q9eic69efochr25upbum4b5r49h2q.apps.googleusercontent.com';
const GOOGLE_DESKTOP_CLIENT_ID = (
  process.env.GOOGLE_DESKTOP_CLIENT_ID ||
  process.env.VITE_GOOGLE_DESKTOP_CLIENT_ID ||
  process.env.VITE_GOOGLE_CLIENT_ID ||
  DEFAULT_GOOGLE_DESKTOP_CLIENT_ID
).trim();

// URL base del Cloudflare Worker que guarda GOOGLE_CLIENT_SECRET de forma segura.
// Puedes configurarla aquí o guardarla en runtime desde Ajustes -> Fuentes (Drive).
const WORKER_URL = 'https://luma-oauth-worker.TU-SUBDOMINIO.workers.dev';

let mainWindow = null;
let inMemoryGoogleSession = null;
let lastSessionTouchWriteAt = 0;

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

function loadWindowBounds() {
  try {
    const raw = fs.readFileSync(BOUNDS_FILE(), 'utf8');
    const parsed = JSON.parse(raw);
    if (typeof parsed.width === 'number' && typeof parsed.height === 'number') {
      return parsed;
    }
  } catch {
    // Use intelligent default based on primary display resolution
  }
  const { workAreaSize } = screen.getPrimaryDisplay();
  const width = Math.min(1440, Math.max(960, Math.round(workAreaSize.width * 0.86)));
  const height = Math.min(920, Math.max(660, Math.round(workAreaSize.height * 0.88)));
  return { width, height, maximized: false };
}

function saveWindowBounds(win) {
  if (!win || win.isDestroyed()) return;
  try {
    const isMax = win.isMaximized();
    const bounds = win.getNormalBounds();
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(
      BOUNDS_FILE(),
      JSON.stringify({
        width: bounds.width,
        height: bounds.height,
        x: bounds.x,
        y: bounds.y,
        maximized: isMax,
      }),
      'utf8'
    );
  } catch {
    // Ignore persistence failure on shutdown
  }
}

function clearTaskbarAttention(win) {
  if (!win || win.isDestroyed()) return;
  try {
    win.flashFrame(false);
  } catch {
    // ignore
  }
  if (process.platform === 'win32' && typeof win.setOverlayIcon === 'function') {
    try {
      win.setOverlayIcon(null, '');
    } catch {
      // ignore
    }
  }
  try {
    if (typeof app.setBadgeCount === 'function') {
      app.setBadgeCount(0);
    }
  } catch {
    // ignore
  }
}

function createWindow() {
  const saved = loadWindowBounds();
  const appIconPath = path.join(__dirname, '..', 'build-resources', 'icon.png');

  mainWindow = new BrowserWindow({
    width: saved.width,
    height: saved.height,
    x: saved.x,
    y: saved.y,
    minWidth: 520,
    minHeight: 540,
    title: 'Luma',
    icon: fs.existsSync(appIconPath) ? appIconPath : undefined,
    backgroundColor: '#FBF6EC',
    frame: false,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    trafficLightPosition: process.platform === 'darwin' ? { x: 14, y: 13 } : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  clearTaskbarAttention(mainWindow);

  if (saved.maximized) {
    mainWindow.maximize();
  }

  mainWindow.once('ready-to-show', () => clearTaskbarAttention(mainWindow));
  mainWindow.on('show', () => clearTaskbarAttention(mainWindow));
  mainWindow.on('focus', () => clearTaskbarAttention(mainWindow));
  mainWindow.on('blur', () => clearTaskbarAttention(mainWindow));
  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('luma:window-state', { maximized: true });
  });
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('luma:window-state', { maximized: false });
  });
  mainWindow.on('close', () => saveWindowBounds(mainWindow));

  if (isDev && process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else if (isDev) {
    mainWindow.loadURL('http://localhost:3000');
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

app.on('second-instance', () => {
  focusMainWindow();
});

app.whenReady().then(() => {
  if (!gotSingleInstanceLock) return;
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// Window chrome IPC
ipcMain.handle('luma:window-minimize', () => {
  mainWindow?.minimize();
});
ipcMain.handle('luma:window-toggle-maximize', () => {
  if (!mainWindow) return false;
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
    return false;
  }
  mainWindow.maximize();
  return true;
});
ipcMain.handle('luma:window-close', () => {
  mainWindow?.close();
});
ipcMain.handle('luma:window-is-maximized', () => {
  return mainWindow ? mainWindow.isMaximized() : false;
});
ipcMain.handle('luma:get-platform', () => process.platform);

// Local workspace persistence
ipcMain.handle('luma:load-workspace', () => {
  try {
    const file = WORKSPACE_FILE();
    if (!fs.existsSync(file)) return null;
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
});

ipcMain.handle('luma:save-workspace', (_event, jsonString) => {
  if (typeof jsonString !== 'string') return false;
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(WORKSPACE_FILE(), jsonString, 'utf8');
    return true;
  } catch {
    return false;
  }
});

// Native file import dialog (EPUB, PDF, DOCX, PPTX, TXT, FB2, MD, Images)
ipcMain.handle('luma:pick-files', async (_event, mode) => {
  if (!mainWindow) return [];
  const filters =
    mode === 'image'
      ? [{ name: 'Imágenes', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
      : [
          {
            name: 'Documentos Luma',
            extensions: ['epub', 'pdf', 'docx', 'pptx', 'txt', 'md', 'fb2'],
          },
          { name: 'Todos los archivos', extensions: ['*'] },
        ];

  const result = await dialog.showOpenDialog(mainWindow, {
    title: mode === 'image' ? 'Insertar imagen en Luma' : 'Importar documentos a Luma',
    properties: ['openFile', 'multiSelections'],
    filters,
  });

  if (result.canceled || !result.filePaths.length) return [];

  return result.filePaths.map((filePath) => {
    const buffer = fs.readFileSync(filePath);
    return {
      name: path.basename(filePath),
      path: filePath,
      size: buffer.length,
      base64: buffer.toString('base64'),
    };
  });
});

// Native file export dialog (PNG / HTML / JSON)
ipcMain.handle('luma:save-export', async (_event, payload) => {
  if (!mainWindow || !payload || typeof payload.defaultName !== 'string') {
    return { saved: false };
  }
  const ext = path.extname(payload.defaultName).replace('.', '') || 'png';
  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Exportar desde Luma',
    defaultPath: payload.defaultName,
    filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
  });

  if (result.canceled || !result.filePath) return { saved: false };

  if (payload.encoding === 'base64') {
    const cleanBase64 = String(payload.data).replace(/^data:[^;]+;base64,/, '');
    fs.writeFileSync(result.filePath, Buffer.from(cleanBase64, 'base64'));
  } else {
    fs.writeFileSync(result.filePath, String(payload.data), 'utf8');
  }
  return { saved: true, filePath: result.filePath };
});

// Safe external lookup (Wikipedia / RAE / WordReference)
ipcMain.handle('luma:open-external', async (_event, url) => {
  if (typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      await shell.openExternal(parsed.toString());
      return true;
    }
  } catch {
    return false;
  }
  return false;
});

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

async function listenPickerLoopbackServer(handler, ports = [53682, 53683, 53684]) {
  for (const port of ports) {
    const server = http.createServer(handler);
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => {
          server.removeListener('error', reject);
          resolve();
        });
      });
      return { server, port };
    } catch {
      try {
        server.close();
      } catch {
        // ignore
      }
    }
  }
  throw new Error('No se pudo abrir un puerto local en 127.0.0.1 para Google Picker.');
}

function focusMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!mainWindow.isVisible()) mainWindow.show();
    clearTaskbarAttention(mainWindow);
    if (process.platform === 'win32') {
      mainWindow.showInactive();
      mainWindow.moveTop?.();
    }
    mainWindow.focus();
    clearTaskbarAttention(mainWindow);
    setTimeout(() => clearTaskbarAttention(mainWindow), 60);
  }
}

function isNetworkFailureError(err) {
  const code = String(err?.code || err?.cause?.code || '').toUpperCase();
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === 'ENOTFOUND' ||
    code === 'EAI_AGAIN' ||
    code === 'ECONNREFUSED' ||
    code === 'ECONNRESET' ||
    code === 'ETIMEDOUT' ||
    code === 'ENETUNREACH' ||
    code === 'EHOSTUNREACH' ||
    msg.includes('fetch failed') ||
    msg.includes('network')
  );
}

function normalizeSavedProfile(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const email = typeof raw.email === 'string' ? raw.email.trim() : '';
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const picture = typeof raw.picture === 'string' ? raw.picture.trim() : '';
  if (!email && !name && !picture) return null;
  return {
    ...(email ? { email } : {}),
    ...(name ? { name } : {}),
    ...(picture ? { picture } : {}),
  };
}

function saveEncryptedRefreshSession({ refreshToken, clientId, profile, lastUsedAt }) {
  const cleanToken = typeof refreshToken === 'string' ? refreshToken.trim() : '';
  const cleanClientId = typeof clientId === 'string' ? clientId.trim() : '';
  if (!cleanToken || !cleanClientId) return;

  const sameToken = inMemoryGoogleSession?.refreshToken === cleanToken;
  const mergedProfile =
    normalizeSavedProfile(profile) ||
    (sameToken ? inMemoryGoogleSession?.profile : undefined);
  const effectiveLastUsedAt =
    typeof lastUsedAt === 'number' && Number.isFinite(lastUsedAt) && lastUsedAt > 0
      ? lastUsedAt
      : Date.now();

  inMemoryGoogleSession = {
    refreshToken: cleanToken,
    clientId: cleanClientId,
    profile: mergedProfile,
    lastUsedAt: effectiveLastUsedAt,
  };

  if (!safeStorage.isEncryptionAvailable()) {
    console.warn(
      '[Luma Auth] safeStorage no está disponible en este sistema; la sesión solo se conservará en memoria.'
    );
    return;
  }

  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    const encryptedBuffer = safeStorage.encryptString(JSON.stringify(inMemoryGoogleSession));
    fs.writeFileSync(OAUTH_SESSION_FILE(), encryptedBuffer, { mode: 0o600 });
    lastSessionTouchWriteAt = Date.now();
  } catch (err) {
    console.error('[Luma Auth] No se pudo cifrar y guardar la sesión con safeStorage:', err);
  }
}

function loadEncryptedRefreshSession({ touchSliding = false } = {}) {
  let session = inMemoryGoogleSession;

  if (!session) {
    const sessionPath = OAUTH_SESSION_FILE();
    if (!fs.existsSync(sessionPath)) {
      return { status: 'missing', session: null };
    }
    if (!safeStorage.isEncryptionAvailable()) {
      console.warn('[Luma Auth] safeStorage no disponible para descifrar la sesión guardada.');
      return { status: 'missing', session: null };
    }
    try {
      const encryptedBuffer = fs.readFileSync(sessionPath);
      const decrypted = safeStorage.decryptString(encryptedBuffer);
      const parsed = JSON.parse(decrypted);
      const refreshToken = typeof parsed?.refreshToken === 'string' ? parsed.refreshToken.trim() : '';
      const clientId =
        typeof parsed?.clientId === 'string' ? parsed.clientId.trim() : GOOGLE_DESKTOP_CLIENT_ID;
      if (!refreshToken || !clientId) {
        console.warn('[Luma Auth] Archivo de sesión inválido o incompleto; limpiando.');
        clearEncryptedRefreshSession();
        return { status: 'missing', session: null };
      }
      session = {
        refreshToken,
        clientId,
        profile: normalizeSavedProfile(parsed?.profile) || undefined,
        lastUsedAt:
          typeof parsed?.lastUsedAt === 'number' && Number.isFinite(parsed.lastUsedAt)
            ? parsed.lastUsedAt
            : Date.now(),
      };
      inMemoryGoogleSession = session;
      console.info('[Luma Auth] Token encontrado en safeStorage.', {
        email: session.profile?.email || '(sin email cacheado)',
        lastUsedAt: new Date(session.lastUsedAt).toISOString(),
      });
    } catch (err) {
      console.warn('[Luma Auth] Error al descifrar la sesión con safeStorage:', err?.message || err);
      clearEncryptedRefreshSession();
      return { status: 'missing', session: null };
    }
  }

  // Verificar expiración deslizante (SESSION_MAX_DAYS)
  if (SESSION_MAX_DAYS > 0 && session.lastUsedAt > 0) {
    const idleMs = Date.now() - session.lastUsedAt;
    if (idleMs > SESSION_MAX_MS) {
      console.warn(
        `[Luma Auth] Sesión expirada por inactividad (${Math.floor(idleMs / 86_400_000)} días > límite de ${SESSION_MAX_DAYS} días).`
      );
      clearEncryptedRefreshSession();
      return { status: 'expired', session: null };
    }
  }

  if (touchSliding) {
    const now = Date.now();
    session.lastUsedAt = now;
    if (now - lastSessionTouchWriteAt > 5 * 60 * 1000) {
      saveEncryptedRefreshSession(session);
    }
  }

  return { status: 'ok', session };
}

function clearEncryptedRefreshSession() {
  inMemoryGoogleSession = null;
  lastSessionTouchWriteAt = 0;
  try {
    const sessionPath = OAUTH_SESSION_FILE();
    if (fs.existsSync(sessionPath)) {
      fs.unlinkSync(sessionPath);
    }
  } catch {
    // ignore
  }
}

async function fetchGoogleUserProfileWithToken(accessToken) {
  if (!accessToken) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    return normalizeSavedProfile(data);
  } catch {
    return null;
  }
}

function createPkcePair() {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

const DEFAULT_DRIVE_OAUTH_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.appdata',
].join(' ');

function readSavedWorkerUrl() {
  try {
    const file = OAUTH_CONFIG_FILE();
    if (!fs.existsSync(file)) return '';
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return typeof parsed?.workerUrl === 'string' ? parsed.workerUrl.trim().replace(/\/+$/, '') : '';
  } catch {
    return '';
  }
}

function writeSavedWorkerUrl(rawUrl) {
  const clean = typeof rawUrl === 'string' ? rawUrl.trim().replace(/\/+$/, '') : '';
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  if (!clean) {
    if (fs.existsSync(OAUTH_CONFIG_FILE())) {
      fs.unlinkSync(OAUTH_CONFIG_FILE());
    }
    return '';
  }
  if (clean.includes('TU-SUBDOMINIO') || clean.includes('<')) {
    throw new Error('Ingresa la URL real publicada de tu Cloudflare Worker.');
  }
  let parsed;
  try {
    parsed = new URL(clean);
  } catch {
    throw new Error('La URL del Cloudflare Worker no es válida.');
  }
  const isLocalHttp =
    parsed.protocol === 'http:' &&
    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
  if (parsed.protocol !== 'https:' && !isLocalHttp) {
    throw new Error('La URL del Cloudflare Worker debe usar HTTPS.');
  }
  const normalized = parsed.origin + parsed.pathname.replace(/\/+$/, '');
  fs.writeFileSync(OAUTH_CONFIG_FILE(), JSON.stringify({ workerUrl: normalized }), 'utf8');
  return normalized;
}

function isPlaceholderWorkerUrl(url) {
  return !url || url.includes('TU-SUBDOMINIO') || url.includes('<');
}

function getEffectiveWorkerUrlOptional() {
  const candidates = [
    (process.env.LUMA_OAUTH_WORKER_URL || '').trim().replace(/\/+$/, ''),
    readSavedWorkerUrl(),
    (WORKER_URL || '').trim().replace(/\/+$/, ''),
  ];
  for (const cand of candidates) {
    if (!isPlaceholderWorkerUrl(cand)) return cand;
  }
  return '';
}

function getConfiguredWorkerUrl() {
  const raw = getEffectiveWorkerUrlOptional();
  if (!raw) {
    throw new Error(
      'oauth_worker_not_configured: Configura tu Cloudflare Worker (Ajustes → Fuentes → Servidor OAuth) o actualiza WORKER_URL para completar el inicio de sesión sin exponer client_secret.'
    );
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(
      'oauth_worker_not_configured: La URL del Cloudflare Worker no es válida.'
    );
  }
  const isLocalHttp =
    parsed.protocol === 'http:' &&
    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
  if (parsed.protocol !== 'https:' && !isLocalHttp) {
    throw new Error(
      'oauth_worker_not_configured: La URL del Cloudflare Worker debe usar HTTPS (por ejemplo, https://luma-oauth-worker.tu-usuario.workers.dev).'
    );
  }
  return raw;
}

function mapOAuthTokenEndpointError(codeStr, descStr) {
  const code = String(codeStr || '').toLowerCase().trim();
  const desc = String(descStr || '').toLowerCase();
  if (code === 'server_misconfigured') {
    return 'El Cloudflare Worker no tiene configurados los secretos GOOGLE_CLIENT_ID o GOOGLE_CLIENT_SECRET.';
  }
  if (code === 'redirect_uri_mismatch') {
    return 'El redirect_uri no coincide con Google OAuth. Intenta iniciar sesión de nuevo.';
  }
  if (code === 'invalid_client') {
    return 'El GOOGLE_CLIENT_ID o GOOGLE_CLIENT_SECRET guardado en el Cloudflare Worker no es válido.';
  }
  if (code === 'invalid_grant') {
    return 'La autorización de Google expiró o fue revocada. Vuelve a iniciar sesión.';
  }
  if (code === 'invalid_request') {
    if (desc.includes('client_secret')) {
      return 'Falta GOOGLE_CLIENT_SECRET en el Cloudflare Worker. Configúralo con npx wrangler secret put GOOGLE_CLIENT_SECRET.';
    }
    return descStr || 'Solicitud OAuth inválida al validar el inicio de sesión con Google.';
  }
  if (code === 'upstream_network_error' || code === 'network_error') {
    return 'No se pudo conectar con Google desde el servidor de autenticación. Revisa tu red e inténtalo de nuevo.';
  }
  return descStr || 'No se pudo completar el intercambio de credenciales con Google.';
}

async function exchangeGoogleAuthorizationCode({
  code,
  clientId,
  redirectUri,
  codeVerifier,
}) {
  const workerBaseUrl = getConfiguredWorkerUrl();

  let tokenRes;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    tokenRes = await fetch(`${workerBaseUrl}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code,
        code_verifier: codeVerifier,
        redirect_uri: redirectUri,
      }),
      signal: controller.signal,
    });
  } catch (err) {
    if (isNetworkFailureError(err) || err?.name === 'AbortError') {
      throw new Error(
        'network_error: Sin conexión con el servicio de inicio de sesión. Revisa tu red e inténtalo de nuevo.'
      );
    }
    throw new Error(
      'oauth_worker_error: No se pudo conectar con el Cloudflare Worker para completar el inicio de sesión.'
    );
  } finally {
    clearTimeout(timer);
  }

  const data = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !data.access_token) {
    const codeStr = typeof data.error === 'string' ? data.error : `http_${tokenRes.status}`;
    const friendlyMessage = mapOAuthTokenEndpointError(codeStr, data.error_description);
    console.warn('[Luma Auth] Fallo al intercambiar código en Worker:', {
      status: tokenRes.status,
      error: codeStr,
    });
    throw new Error(`oauth_worker_error: ${friendlyMessage}`);
  }

  const accessToken = String(data.access_token);
  const profile = await fetchGoogleUserProfileWithToken(accessToken);

  if (data.refresh_token) {
    saveEncryptedRefreshSession({
      refreshToken: String(data.refresh_token),
      clientId,
      profile,
      lastUsedAt: Date.now(),
    });
    console.info('[Luma Auth] Nuevo refresh token y perfil guardados con safeStorage.', {
      email: profile?.email,
    });
  }

  return {
    accessToken,
    expiresIn: Number(data.expires_in) || 3500,
    profile: profile || undefined,
  };
}

function renderOAuthCallbackPage({ title, message, success }) {
  const badgeColor = success ? '#1F7A4C' : '#B42318';
  const badgeBg = success ? '#ECFDF3' : '#FEF3F2';
  const badgeLabel = success ? 'Conectado' : 'Aviso';
  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>Luma — Google Drive</title>
</head>
<body style="font-family:system-ui,-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#FBF6EC;color:#1F2430;padding:24px;">
  <div style="background:#FFFFFF;border:1px solid #E6DEC8;border-radius:20px;padding:28px;max-width:440px;width:100%;text-align:center;box-shadow:0 14px 40px rgba(15,30,58,0.08);">
    <div style="display:inline-block;padding:4px 12px;border-radius:999px;font-size:12px;font-weight:600;color:${badgeColor};background:${badgeBg};margin-bottom:12px;">${badgeLabel}</div>
    <h2 style="font-size:19px;margin:0 0 8px;">${escapeHtml(title)}</h2>
    <p style="font-size:14px;color:#5C6475;line-height:1.5;margin:0;">${escapeHtml(message)}</p>
  </div>
</body>
</html>`;
}

ipcMain.handle('luma:get-oauth-client-id', () => {
  const loaded = loadEncryptedRefreshSession();
  return GOOGLE_DESKTOP_CLIENT_ID || loaded.session?.clientId || '';
});

ipcMain.handle('luma:get-oauth-worker-url', () => {
  return getEffectiveWorkerUrlOptional();
});

ipcMain.handle('luma:set-oauth-worker-url', (_event, rawUrl) => {
  const saved = writeSavedWorkerUrl(rawUrl);
  return { ok: true, workerUrl: saved };
});

ipcMain.handle('luma:oauth-touch-session', () => {
  const loaded = loadEncryptedRefreshSession({ touchSliding: true });
  return loaded.status === 'ok';
});

ipcMain.handle('luma:oauth-google-silent', async () => {
  const loaded = loadEncryptedRefreshSession();
  if (loaded.status === 'expired') {
    return {
      ok: false,
      errorCode: 'session_expired',
      message: SESSION_EXPIRED_MESSAGE,
    };
  }
  const savedSession = loaded.session;
  const refreshToken = savedSession?.refreshToken || '';
  const clientId = savedSession?.clientId || GOOGLE_DESKTOP_CLIENT_ID;

  if (!refreshToken) {
    console.info('[Luma Auth] No hay refresh token guardado en safeStorage.');
    return {
      ok: false,
      errorCode: 'no_session',
      message: 'No hay una sesión de Google guardada en este dispositivo.',
    };
  }
  if (!clientId) {
    return {
      ok: false,
      errorCode: 'missing_client_id',
      message: 'Falta configurar el Client ID de Aplicación de escritorio.',
    };
  }

  // Renovar fecha deslizante al usar la app aunque esté sin conexión
  saveEncryptedRefreshSession({
    refreshToken,
    clientId,
    profile: savedSession.profile,
    lastUsedAt: Date.now(),
  });

  if (typeof net?.isOnline === 'function' && !net.isOnline()) {
    console.info('[Luma Auth] Sin conexión al iniciar; se conserva la sesión guardada en modo offline.');
    return {
      ok: false,
      errorCode: 'network_error',
      hasSavedSession: true,
      profile: savedSession.profile,
      message: 'Sin conexión a internet. Tu sesión se conserva y se renovará al volver la red.',
    };
  }

  let workerBaseUrl;
  try {
    workerBaseUrl = getConfiguredWorkerUrl();
  } catch (cfgErr) {
    const msg = cfgErr instanceof Error ? cfgErr.message : String(cfgErr || '');
    return {
      ok: false,
      errorCode: 'refresh_failed',
      hasSavedSession: true,
      profile: savedSession.profile,
      message: msg.replace(/^[a-z_]+:\s*/i, ''),
    };
  }

  let res;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    res = await fetch(`${workerBaseUrl}/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        refresh_token: refreshToken,
      }),
      signal: controller.signal,
    });
  } catch (err) {
    if (isNetworkFailureError(err) || err?.name === 'AbortError') {
      console.info('[Luma Auth] Error de red al renovar token; sesión conservada en modo offline.');
      return {
        ok: false,
        errorCode: 'network_error',
        hasSavedSession: true,
        profile: savedSession.profile,
        message: 'Sin conexión a internet. Tu sesión se conserva y se renovará al volver la red.',
      };
    }
    return {
      ok: false,
      errorCode: 'refresh_failed',
      hasSavedSession: true,
      profile: savedSession.profile,
      message: 'No se pudo conectar con el servicio de renovación de sesión.',
    };
  } finally {
    clearTimeout(timer);
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    const errCode = String(data.error || '').toLowerCase();
    const errDesc = String(data.error_description || '').toLowerCase();
    if (
      errCode === 'invalid_grant' ||
      errDesc.includes('revoked') ||
      errDesc.includes('expired')
    ) {
      console.warn('[Luma Auth] Refresh token revocado o caducado (invalid_grant). Borrando solo el token.');
      clearEncryptedRefreshSession();
      return {
        ok: false,
        errorCode: 'token_revoked',
        message: SESSION_EXPIRED_MESSAGE,
      };
    }
    console.warn('[Luma Auth] Fallo transitorio al renovar access token via Worker:', {
      status: res.status,
      error: data.error,
    });
    return {
      ok: false,
      errorCode: 'refresh_failed',
      hasSavedSession: true,
      profile: savedSession.profile,
      message: mapOAuthTokenEndpointError(data.error, data.error_description),
    };
  }

  const accessToken = String(data.access_token);
  const freshProfile =
    (await fetchGoogleUserProfileWithToken(accessToken)) || savedSession.profile;

  saveEncryptedRefreshSession({
    refreshToken: data.refresh_token ? String(data.refresh_token) : refreshToken,
    clientId,
    profile: freshProfile,
    lastUsedAt: Date.now(),
  });

  console.info('[Luma Auth] Access token renovado silenciosamente con éxito.', {
    email: freshProfile?.email,
    expiresIn: Number(data.expires_in) || 3500,
  });

  return {
    ok: true,
    accessToken,
    expiresIn: Number(data.expires_in) || 3500,
    profile: freshProfile,
  };
});

ipcMain.handle('luma:oauth-google-signout', async () => {
  const loaded = loadEncryptedRefreshSession();
  const tokenToRevoke = loaded.session?.refreshToken || '';
  clearEncryptedRefreshSession();
  console.info('[Luma Auth] Sesión cerrada manualmente: token cifrado eliminado.');

  if (tokenToRevoke) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      await fetch('https://oauth2.googleapis.com/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: tokenToRevoke }).toString(),
        signal: controller.signal,
      });
      clearTimeout(timer);
      console.info('[Luma Auth] Refresh token revocado en Google correctamente.');
    } catch {
      // Offline or already revoked; local encrypted session is already cleared
    }
  }
});

// OAuth 2.0 oficial para aplicaciones de escritorio: navegador del sistema + PKCE S256 + 127.0.0.1 puerto aleatorio + Worker backend
ipcMain.handle('luma:oauth-google', async (_event, payload) => {
  const clientId =
    (typeof payload?.clientId === 'string' ? payload.clientId.trim() : '') ||
    GOOGLE_DESKTOP_CLIENT_ID;
  const scope =
    (typeof payload?.scope === 'string' ? payload.scope.trim() : '') ||
    DEFAULT_DRIVE_OAUTH_SCOPES;
  if (!clientId || !scope) {
    throw new Error(
      'Falta configurar el Client ID público de Google (tipo Aplicación de escritorio).'
    );
  }

  // Verificar antes de abrir el navegador que WORKER_URL ya fue configurada
  getConfiguredWorkerUrl();

  const state = crypto.randomBytes(16).toString('hex');
  const pkce = createPkcePair();
  let settled = false;
  let serverRef = null;
  let timeoutId = null;
  let activeRedirectUri = '';

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
      if (serverRef) {
        try {
          serverRef.closeAllConnections?.();
          serverRef.close();
        } catch {
          // ignore
        }
        serverRef = null;
      }
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      focusMainWindow();
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    const succeed = (result) => {
      if (settled) return;
      settled = true;
      cleanup();
      focusMainWindow();
      resolve(result);
    };

    const server = http.createServer(async (req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      if (reqUrl.pathname === '/favicon.ico') {
        res.writeHead(204, { Connection: 'close' });
        res.end();
        return;
      }
      if (req.method !== 'GET' || (reqUrl.pathname !== '/' && reqUrl.pathname !== '/callback')) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' });
        res.end('Not found');
        return;
      }

      const reqState = reqUrl.searchParams.get('state') || '';
      const reqErr = reqUrl.searchParams.get('error') || '';
      const reqErrDesc = reqUrl.searchParams.get('error_description') || '';
      const reqCode = reqUrl.searchParams.get('code') || '';

      if (!reqState || reqState !== state) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
        res.end(
          renderOAuthCallbackPage({
            title: 'Verificación de seguridad inválida',
            message: 'El parámetro state no coincide. Cierra esta pestaña e inténtalo desde Luma.',
            success: false,
          })
        );
        fail(new Error('No se pudo validar el estado de seguridad de OAuth.'));
        return;
      }

      if (reqErr === 'access_denied') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
        res.end(
          renderOAuthCallbackPage({
            title: 'Inicio de sesión cancelado',
            message: 'Cancelaste el acceso en Google. Ya puedes cerrar esta pestaña y volver a Luma.',
            success: false,
          })
        );
        fail(new Error('access_denied: Inicio de sesión cancelado en el navegador.'));
        return;
      }

      if (reqErr || !reqCode) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
        res.end(
          renderOAuthCallbackPage({
            title: 'No se completó el acceso',
            message: 'Vuelve a Luma para ver el detalle e intentarlo de nuevo.',
            success: false,
          })
        );
        fail(new Error(`${reqErr || 'access_denied'}${reqErrDesc ? `: ${reqErrDesc}` : ''}`));
        return;
      }

      try {
        const addr = server.address();
        const boundPort = typeof addr === 'object' && addr ? addr.port : 0;
        const tokenRedirectUri = activeRedirectUri || `http://127.0.0.1:${boundPort}`;
        const tokens = await exchangeGoogleAuthorizationCode({
          code: reqCode,
          clientId,
          redirectUri: tokenRedirectUri,
          codeVerifier: pkce.verifier,
        });
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
        res.end(
          renderOAuthCallbackPage({
            title: '¡Sesión iniciada en Luma!',
            message: 'Ya puedes cerrar esta pestaña y volver a la aplicación.',
            success: true,
          })
        );
        succeed(tokens);
      } catch (err) {
        const detail = err instanceof Error ? err.message.replace(/^[a-z_]+:\s*/i, '') : '';
        res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
        res.end(
          renderOAuthCallbackPage({
            title: 'No se pudo completar el acceso con Google',
            message: detail || 'Vuelve a Luma para ver el detalle e intentarlo de nuevo.',
            success: false,
          })
        );
        fail(err);
      }
    });

    serverRef = server;

    new Promise((resListen, rejListen) => {
      server.once('error', rejListen);
      server.listen(0, '127.0.0.1', () => {
        server.removeListener('error', rejListen);
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 0;
        if (!port) {
          rejListen(new Error('No se pudo asignar un puerto loopback en 127.0.0.1.'));
          return;
        }
        resListen(port);
      });
    })
      .then((port) => {
        timeoutId = setTimeout(() => {
          fail(
            new Error(
              'login_timeout: Tiempo de espera agotado al iniciar sesión con Google en el navegador.'
            )
          );
        }, 3 * 60 * 1000);

        activeRedirectUri = `http://127.0.0.1:${port}`;
        const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
        authUrl.searchParams.set('client_id', clientId);
        authUrl.searchParams.set('redirect_uri', activeRedirectUri);
        authUrl.searchParams.set('response_type', 'code');
        authUrl.searchParams.set('scope', scope);
        authUrl.searchParams.set('state', state);
        authUrl.searchParams.set('code_challenge', pkce.challenge);
        authUrl.searchParams.set('code_challenge_method', 'S256');
        authUrl.searchParams.set('access_type', 'offline');
        authUrl.searchParams.set('prompt', 'select_account consent');
        authUrl.searchParams.set('include_granted_scopes', 'true');

        return shell.openExternal(authUrl.toString());
      })
      .catch(fail);
  });
});

// Native Google Picker via system browser + localhost loopback (works cleanly with drive.file in .exe)
ipcMain.handle('luma:open-drive-picker', async (_event, payload) => {
  const accessToken = typeof payload?.accessToken === 'string' ? payload.accessToken : '';
  const mode = payload?.mode === 'folder' ? 'folder' : 'books';
  const appId = typeof payload?.appId === 'string' ? payload.appId : '';
  const apiKey = typeof payload?.apiKey === 'string' ? payload.apiKey : '';

  if (!accessToken) {
    throw new Error('Inicia sesión con Google antes de abrir el selector.');
  }

  const nonce = crypto.randomBytes(16).toString('hex');
  let settled = false;
  let serverRef = null;
  let timeoutId = null;

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
      if (serverRef) {
        try {
          serverRef.close();
        } catch {
          // ignore
        }
        serverRef = null;
      }
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      focusMainWindow();
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    const succeed = (docs) => {
      if (settled) return;
      settled = true;
      cleanup();
      focusMainWindow();
      resolve(docs);
    };

    listenPickerLoopbackServer(async (req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://localhost');

      if (req.method === 'GET' && reqUrl.pathname === '/picker') {
        const titleText =
          mode === 'folder'
            ? 'Selecciona tu carpeta LUMA existente en Google Drive'
            : 'Selecciona libros o documentos de Google Drive para Luma';
        const html = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(titleText)}</title>
  <script src="https://apis.google.com/js/api.js"></script>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #FBF6EC; color: #1F2430; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; }
    .card { max-width: 460px; width: 100%; background: #FFFFFF; border: 1px solid #E6DEC8; border-radius: 20px; padding: 28px; text-align: center; box-shadow: 0 14px 40px rgba(15,30,58,0.08); }
    h1 { font-size: 18px; margin: 0 0 8px; }
    p { font-size: 14px; color: #5C6475; line-height: 1.5; margin: 0; }
  </style>
</head>
<body>
  <div class="card">
    <h1 id="title">Abriendo selector de Google Drive...</h1>
    <p id="msg">Cuando termines, podrás cerrar esta pestaña y volver a Luma.</p>
  </div>
  <script>
    (async () => {
      try {
        const initRes = await fetch('/picker/init', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nonce: ${JSON.stringify(nonce)} })
        });
        const cfg = await initRes.json();
        if (!initRes.ok || !cfg.accessToken) {
          throw new Error(cfg.error || 'No se pudo inicializar el selector.');
        }

        await new Promise((resLoad) => gapi.load('picker', resLoad));
        const pickerNs = window.google && window.google.picker;
        if (!pickerNs) throw new Error('Google Picker no disponible.');

        const builder = new pickerNs.PickerBuilder();
        if (cfg.mode === 'folder') {
          const view = new pickerNs.DocsView(pickerNs.ViewId.FOLDERS);
          view.setIncludeFolders(true);
          view.setSelectFolderEnabled(true);
          builder.addView(view);
          builder.setTitle('Selecciona tu carpeta LUMA en Google Drive');
        } else {
          const view = new pickerNs.DocsView(pickerNs.ViewId.DOCS);
          view.setIncludeFolders(true);
          view.setSelectFolderEnabled(false);
          view.setMimeTypes([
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
            'image/webp'
          ].join(','));
          builder.addView(view);
          if (pickerNs.Feature && pickerNs.Feature.MULTISELECT_ENABLED) {
            builder.enableFeature(pickerNs.Feature.MULTISELECT_ENABLED);
          }
          builder.setTitle('Selecciona libros o documentos para Luma');
        }

        builder.setOAuthToken(cfg.accessToken);
        if (cfg.appId) builder.setAppId(cfg.appId);
        if (cfg.apiKey) builder.setDeveloperKey(cfg.apiKey);

        builder.setCallback(async (data) => {
          if (data.action === pickerNs.Action.PICKED) {
            const docs = (data.docs || []).map((d) => ({ id: d.id, name: d.name, mimeType: d.mimeType }));
            await fetch('/picker/result', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ nonce: ${JSON.stringify(nonce)}, docs })
            });
            document.getElementById('title').textContent = '¡Selección enviada a Luma!';
            document.getElementById('msg').textContent = 'Ya puedes cerrar esta pestaña y volver a la app.';
          } else if (data.action === pickerNs.Action.CANCEL) {
            await fetch('/picker/result', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ nonce: ${JSON.stringify(nonce)}, docs: [] })
            });
            document.getElementById('title').textContent = 'Selección cancelada';
            document.getElementById('msg').textContent = 'Puedes cerrar esta pestaña y volver a Luma.';
          }
        });
        builder.build().setVisible(true);
      } catch (err) {
        document.getElementById('title').textContent = 'Error en Google Picker';
        document.getElementById('msg').textContent = err && err.message ? err.message : 'Verifica tu conexión.';
      }
    })();
  </script>
</body>
</html>`;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/picker/init') {
        try {
          const body = await readJsonBody(req);
          if (body.nonce !== nonce) {
            res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: 'Nonce inválido' }));
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ accessToken, appId, apiKey, mode }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Invalid request' }));
          fail(err);
        }
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/picker/result') {
        try {
          const body = await readJsonBody(req);
          if (body.nonce !== nonce) {
            res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false }));
            return;
          }
          const docs = Array.isArray(body.docs) ? body.docs : [];
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true }));
          succeed(docs);
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false }));
          fail(err);
        }
        return;
      }

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    })
      .then(({ server, port }) => {
        serverRef = server;
        timeoutId = setTimeout(() => {
          fail(new Error('Tiempo de espera agotado en el selector de Google Drive.'));
        }, 3 * 60 * 1000);
        return shell.openExternal(`http://localhost:${port}/picker`);
      })
      .catch(fail);
  });
});

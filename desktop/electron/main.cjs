const { app, BrowserWindow, ipcMain, dialog, shell, screen } = require('electron');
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

function getRuntimeEnvValue(key) {
  const fromProcess = (process.env[key] || '').trim();
  if (fromProcess) return fromProcess;

  const candidateFiles = [
    path.join(exeDir, '.env'),
    path.join(exeDir, '.env.txt'),
    path.join(app.getPath('userData'), '.env'),
    path.join(app.getPath('userData'), '.env.txt'),
    ...(isDev ? [path.join(__dirname, '..', '.env'), path.join(__dirname, '..', '..', '.env')] : []),
  ];
  for (const filePath of candidateFiles) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const content = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
      const lines = content.split(/\r?\n/);
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const eqIdx = line.indexOf('=');
        if (eqIdx <= 0) continue;
        const k = line.slice(0, eqIdx).trim();
        if (k !== key) continue;
        const rawVal = line.slice(eqIdx + 1).trim();
        const unquoted = rawVal.replace(/^(['"])(.*)\1$/, '$2').trim();
        if (unquoted) return unquoted;
      }
    } catch {
      // ignore unreadable .env file
    }
  }
  return '';
}

let mainWindow = null;
let pendingProtocolAuth = null;

// Registrar el protocolo personalizado luma:// (luma://auth)
if (process.defaultApp) {
  if (process.argv.length >= 2) {
    app.setAsDefaultProtocolClient('luma', process.execPath, [path.resolve(process.argv[1])]);
  }
} else {
  app.setAsDefaultProtocolClient('luma');
}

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

function createWindow() {
  const saved = loadWindowBounds();

  mainWindow = new BrowserWindow({
    width: saved.width,
    height: saved.height,
    x: saved.x,
    y: saved.y,
    minWidth: 520,
    minHeight: 540,
    title: 'Luma',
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

  if (saved.maximized) {
    mainWindow.maximize();
  }

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('luma:window-state', { maximized: true });
  });
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('luma:window-state', { maximized: false });
  });
  mainWindow.on('close', () => saveWindowBounds(mainWindow));

  mainWindow.webContents.on('will-navigate', (event, navigationUrl) => {
    if (typeof navigationUrl === 'string' && navigationUrl.startsWith('luma://')) {
      event.preventDefault();
      void handleLumaProtocolUrl(navigationUrl);
    }
  });

  mainWindow.webContents.on('will-redirect', (event, redirectUrl) => {
    if (typeof redirectUrl === 'string' && redirectUrl.startsWith('luma://')) {
      event.preventDefault();
      void handleLumaProtocolUrl(redirectUrl);
    }
  });

  if (isDev && process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else if (isDev) {
    mainWindow.loadURL('http://localhost:3000');
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

app.on('second-instance', (_event, commandLine) => {
  focusMainWindow();
  const deepLink = Array.isArray(commandLine)
    ? commandLine.find((arg) => typeof arg === 'string' && arg.startsWith('luma://'))
    : null;
  if (deepLink) {
    void handleLumaProtocolUrl(deepLink);
  }
});

app.on('open-url', (event, url) => {
  event.preventDefault();
  focusMainWindow();
  if (typeof url === 'string' && url.startsWith('luma://')) {
    void handleLumaProtocolUrl(url);
  }
});

app.whenReady().then(() => {
  if (!gotSingleInstanceLock) return;
  createWindow();

  const initialDeepLink = process.argv.find(
    (arg) => typeof arg === 'string' && arg.startsWith('luma://')
  );
  if (initialDeepLink) {
    void handleLumaProtocolUrl(initialDeepLink);
  }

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

async function listenLoopbackServer(handler, ports = [53682, 53683, 53684]) {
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
  throw new Error('No se pudo abrir el puerto local 53682 para iniciar sesión con Google.');
}

function focusMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
}

function createPkcePair() {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

async function exchangeGoogleAuthorizationCode({
  code,
  clientId,
  clientSecret,
  redirectUri,
  codeVerifier,
}) {
  const params = new URLSearchParams({
    code,
    client_id: clientId,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
    code_verifier: codeVerifier,
  });
  if (clientSecret) {
    params.set('client_secret', clientSecret);
  }

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });
  const data = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !data.access_token) {
    const codeStr = data.error || `http_${tokenRes.status}`;
    const descStr = data.error_description || 'No se pudo intercambiar el código de autorización con Google.';
    throw new Error(`${codeStr}: ${descStr}`);
  }
  return {
    accessToken: String(data.access_token),
    expiresIn: Number(data.expires_in) || 3500,
  };
}

async function handleLumaProtocolUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return;
  }
  const routeTarget = (parsed.hostname || parsed.pathname.replace(/^\/+/, '')).toLowerCase();
  if (
    parsed.protocol !== 'luma:' ||
    (routeTarget !== 'auth' && routeTarget !== 'callback' && routeTarget !== 'oauth')
  ) {
    return;
  }

  const active = pendingProtocolAuth;
  if (!active) return;

  const hashParams = new URLSearchParams(parsed.hash.replace(/^#/, ''));
  const getParam = (k) => parsed.searchParams.get(k) || hashParams.get(k) || '';

  const state = getParam('state');
  if (!state || state !== active.state) {
    active.fail(new Error('No se pudo validar el parámetro state del callback luma://auth.'));
    return;
  }

  const errCode = getParam('error');
  const errDesc = getParam('error_description');
  if (errCode) {
    active.fail(new Error(`${errCode}${errDesc ? `: ${errDesc}` : ''}`));
    return;
  }

  const accessToken = getParam('access_token');
  if (accessToken) {
    const expiresIn = Number(getParam('expires_in') || 3500) || 3500;
    active.succeed({ accessToken, expiresIn });
    return;
  }

  const code = getParam('code');
  if (code) {
    try {
      const tokens = await exchangeGoogleAuthorizationCode({
        code,
        clientId: active.clientId,
        clientSecret: active.clientSecret,
        redirectUri: active.redirectUri,
        codeVerifier: active.codeVerifier,
      });
      active.succeed(tokens);
    } catch (err) {
      active.fail(err);
    }
    return;
  }

  active.fail(new Error('El callback luma://auth no incluyó token ni código de autorización.'));
}

ipcMain.handle('luma:get-oauth-client-id', () => {
  return (
    getRuntimeEnvValue('VITE_GOOGLE_CLIENT_ID') ||
    getRuntimeEnvValue('GOOGLE_DESKTOP_CLIENT_ID') ||
    ''
  );
});

// Native Google OAuth via system browser + luma://auth handler & official Desktop loopback (127.0.0.1 + PKCE)
ipcMain.handle('luma:oauth-google', async (_event, payload) => {
  const clientId =
    (typeof payload?.clientId === 'string' ? payload.clientId.trim() : '') ||
    getRuntimeEnvValue('VITE_GOOGLE_CLIENT_ID') ||
    getRuntimeEnvValue('GOOGLE_DESKTOP_CLIENT_ID');
  const clientSecret = getRuntimeEnvValue('GOOGLE_DESKTOP_CLIENT_SECRET');
  const scope = typeof payload?.scope === 'string' ? payload.scope.trim() : '';
  if (!clientId || !scope) {
    throw new Error('Falta VITE_GOOGLE_CLIENT_ID al compilar el ejecutable.');
  }

  const state = crypto.randomBytes(16).toString('hex');
  const pkce = createPkcePair();
  const useDesktopPkce = Boolean(clientSecret);
  let settled = false;
  let serverRef = null;
  let timeoutId = null;

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      if (pendingProtocolAuth && pendingProtocolAuth.state === state) {
        pendingProtocolAuth = null;
      }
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

    const succeed = (result) => {
      if (settled) return;
      settled = true;
      cleanup();
      focusMainWindow();
      resolve(result);
    };

    const listenPorts = useDesktopPkce ? [0] : [53682, 53683, 53684];
    const startServer = async () => {
      if (useDesktopPkce) {
        const server = http.createServer(async (req, res) => {
          const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
          if (reqUrl.pathname === '/favicon.ico') {
            res.writeHead(204);
            res.end();
            return;
          }
          const reqState = reqUrl.searchParams.get('state') || '';
          const reqErr = reqUrl.searchParams.get('error') || '';
          const reqErrDesc = reqUrl.searchParams.get('error_description') || '';
          const reqCode = reqUrl.searchParams.get('code') || '';

          if (reqState !== state) {
            res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end('<h1>Estado OAuth inválido.</h1>');
            fail(new Error('No se pudo validar el estado de seguridad de OAuth.'));
            return;
          }
          if (reqErr || !reqCode) {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(
              '<!doctype html><html lang="es"><body style="font-family:system-ui;padding:32px;background:#FBF6EC;"><h2>No se completó el acceso</h2><p>Vuelve a Luma para ver el detalle.</p></body></html>'
            );
            fail(new Error(`${reqErr || 'access_denied'}${reqErrDesc ? `: ${reqErrDesc}` : ''}`));
            return;
          }

          try {
            const addr = server.address();
            const boundPort = typeof addr === 'object' && addr ? addr.port : 0;
            const tokens = await exchangeGoogleAuthorizationCode({
              code: reqCode,
              clientId,
              clientSecret,
              redirectUri: `http://127.0.0.1:${boundPort}`,
              codeVerifier: pkce.verifier,
            });
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(
              '<!doctype html><html lang="es"><body style="font-family:system-ui;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#FBF6EC;color:#1F2430;"><div style="background:#fff;border:1px solid #E6DEC8;border-radius:20px;padding:28px;max-width:420px;text-align:center;"><h2>¡Sesión iniciada en Luma!</h2><p>Ya puedes cerrar esta pestaña y volver a la aplicación.</p></div></body></html>'
            );
            succeed(tokens);
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(
              '<!doctype html><html lang="es"><body style="font-family:system-ui;padding:32px;background:#FBF6EC;"><h2>Error al validar acceso con Google</h2><p>Vuelve a Luma para ver el detalle.</p></body></html>'
            );
            fail(err);
          }
        });
        await new Promise((resListen, rejListen) => {
          server.once('error', rejListen);
          server.listen(0, '127.0.0.1', () => {
            server.removeListener('error', rejListen);
            resListen();
          });
        });
        const addr = server.address();
        return { server, port: typeof addr === 'object' && addr ? addr.port : 0 };
      }

      return listenLoopbackServer(async (req, res) => {
        const reqUrl = new URL(req.url || '/', 'http://localhost');

        if (req.method === 'GET' && reqUrl.pathname === '/oauth/callback') {
          const html = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>Luma — Inicio de sesión con Google</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #FBF6EC; color: #1F2430; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; }
    .card { max-width: 440px; width: 100%; background: #FFFFFF; border: 1px solid #E6DEC8; border-radius: 20px; padding: 28px; text-align: center; box-shadow: 0 14px 40px rgba(15,30,58,0.08); }
    h1 { font-size: 18px; margin: 0 0 8px; }
    p { font-size: 14px; color: #5C6475; line-height: 1.5; margin: 0; }
  </style>
</head>
<body>
  <div class="card">
    <h1 id="title">Completando acceso con Google...</h1>
    <p id="msg">Espera un momento mientras conectamos Luma.</p>
  </div>
  <script>
    (async () => {
      const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
      const queryParams = new URLSearchParams(window.location.search);
      if (window.location.hash) {
        try { history.replaceState(null, '', '/oauth/callback'); } catch {}
      }
      const payload = {
        access_token: hashParams.get('access_token') || '',
        expires_in: Number(hashParams.get('expires_in') || 3500) || 3500,
        state: hashParams.get('state') || queryParams.get('state') || '',
        error: hashParams.get('error') || queryParams.get('error') || '',
        error_description: hashParams.get('error_description') || queryParams.get('error_description') || ''
      };
      try {
        const resp = await fetch('/oauth/finish', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await resp.json();
        document.getElementById('title').textContent = data.ok
          ? '¡Sesión iniciada en Luma!'
          : 'No se pudo completar el inicio de sesión';
        document.getElementById('msg').textContent = data.message || 'Ya puedes cerrar esta pestaña y volver a Luma.';
      } catch {
        document.getElementById('title').textContent = 'Error al conectar con Luma';
        document.getElementById('msg').textContent = 'Vuelve a Luma e inténtalo de nuevo.';
      }
    })();
  </script>
</body>
</html>`;
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(html);
          return;
        }

        if (req.method === 'POST' && reqUrl.pathname === '/oauth/finish') {
          try {
            const body = await readJsonBody(req);
            if (body.state !== state) {
              res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ ok: false, message: 'Estado de seguridad inválido.' }));
              fail(new Error('No se pudo validar el estado de seguridad de OAuth.'));
              return;
            }
            if (body.error || !body.access_token) {
              const errCode = String(body.error || 'access_denied');
              const errDesc = String(body.error_description || '');
              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(
                JSON.stringify({
                  ok: false,
                  message: 'Vuelve a Luma para ver el detalle del aviso.',
                })
              );
              fail(new Error(`${errCode}${errDesc ? `: ${errDesc}` : ''}`));
              return;
            }

            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(
              JSON.stringify({
                ok: true,
                message: 'Ya puedes cerrar esta pestaña y volver a la aplicación Luma.',
              })
            );
            succeed({
              accessToken: String(body.access_token),
              expiresIn: Number(body.expires_in) || 3500,
            });
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, message: 'Respuesta inválida.' }));
            fail(err);
          }
          return;
        }

        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
      }, listenPorts);
    };

    startServer()
      .then(({ server, port }) => {
        serverRef = server;
        timeoutId = setTimeout(() => {
          fail(new Error('Tiempo de espera agotado al iniciar sesión con Google en el navegador.'));
        }, 3 * 60 * 1000);

        const redirectUri = useDesktopPkce
          ? `http://127.0.0.1:${port}`
          : `http://localhost:${port}/oauth/callback`;

        // Allow luma://auth deep-link completion with the exact active state as well
        pendingProtocolAuth = {
          state,
          clientId,
          clientSecret,
          redirectUri,
          codeVerifier: pkce.verifier,
          succeed,
          fail,
        };

        const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
        authUrl.searchParams.set('client_id', clientId);
        authUrl.searchParams.set('redirect_uri', redirectUri);
        authUrl.searchParams.set('scope', scope);
        authUrl.searchParams.set('state', state);
        authUrl.searchParams.set('prompt', 'select_account consent');
        authUrl.searchParams.set('include_granted_scopes', 'true');

        if (useDesktopPkce) {
          authUrl.searchParams.set('response_type', 'code');
          authUrl.searchParams.set('code_challenge', pkce.challenge);
          authUrl.searchParams.set('code_challenge_method', 'S256');
          authUrl.searchParams.set('access_type', 'offline');
        } else {
          authUrl.searchParams.set('response_type', 'token');
        }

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

    listenLoopbackServer(async (req, res) => {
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

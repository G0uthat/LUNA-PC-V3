/**
 * Caché local en IndexedDB para fotos de perfil (usuario propio y amigos).
 * - Solo consulta internet cuando el dispositivo está en línea (`isOnline === true`).
 * - Sirve la imagen guardada en caché cuando no hay conexión.
 * - Al actualizar una foto, elimina explícitamente la versión anterior de IndexedDB y revoca su ObjectURL.
 */

const AVATAR_DB_NAME = 'luma_avatar_cache_v1';
const AVATAR_DB_VERSION = 1;
const AVATAR_STORE = 'avatars';
const MAX_AVATAR_BYTES = 5 * 1024 * 1024; // 5 MB máximo por foto remota

export interface CachedAvatarRecord {
  cacheKey: string;
  sourceUrl: string;
  version: number;
  blob: Blob;
  mimeType: string;
  byteSize: number;
  cachedAt: number;
}

export type AvatarResolveStatus =
  | 'no_remote_url'
  | 'cached_fresh'
  | 'fetched_updated'
  | 'offline_cached'
  | 'offline_missing'
  | 'fetch_error_cached'
  | 'fetch_error';

export interface AvatarResolveResult {
  src: string | null;
  fromCache: boolean;
  status: AvatarResolveStatus;
  cachedAt?: number;
}

interface MemoryDataUrlEntry {
  sourceUrl: string;
  version: number;
  dataUrl: string;
}

const memoryDataUrls = new Map<string, MemoryDataUrlEntry>();

function revokeMemoryEntry(cacheKey: string): void {
  memoryDataUrls.delete(cacheKey);
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error || new Error('No se pudo leer el avatar en memoria'));
    reader.readAsDataURL(blob);
  });
}

async function getOrCreateAvatarDataUrl(record: CachedAvatarRecord): Promise<string | null> {
  const existing = memoryDataUrls.get(record.cacheKey);
  if (
    existing &&
    existing.sourceUrl === record.sourceUrl &&
    existing.version === record.version
  ) {
    return existing.dataUrl;
  }
  try {
    const dataUrl = await blobToDataUrl(record.blob);
    if (!dataUrl) return null;
    memoryDataUrls.set(record.cacheKey, {
      sourceUrl: record.sourceUrl,
      version: record.version,
      dataUrl,
    });
    return dataUrl;
  } catch {
    return null;
  }
}

function openAvatarDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB no disponible'));
      return;
    }
    const req = indexedDB.open(AVATAR_DB_NAME, AVATAR_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(AVATAR_STORE)) {
        db.createObjectStore(AVATAR_STORE, { keyPath: 'cacheKey' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function isSafeRemoteAvatarUrl(url?: string | null): url is string {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function isSafeAvatarSrc(src?: string | null): src is string {
  if (!src) return false;
  const trimmed = src.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('blob:')) return true;
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=]+$/i.test(trimmed)) {
    return true;
  }
  return isSafeRemoteAvatarUrl(trimmed);
}

export async function getCachedAvatarRecord(
  cacheKey: string
): Promise<CachedAvatarRecord | null> {
  try {
    const db = await openAvatarDb();
    const record = await new Promise<CachedAvatarRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(AVATAR_STORE, 'readonly');
      const req = tx.objectStore(AVATAR_STORE).get(cacheKey);
      req.onsuccess = () => resolve(req.result as CachedAvatarRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return record ?? null;
  } catch {
    return null;
  }
}

export async function putCachedAvatarBlob(params: {
  cacheKey: string;
  sourceUrl: string;
  version: number;
  blob: Blob;
}): Promise<string> {
  const { cacheKey, sourceUrl, version, blob } = params;
  revokeMemoryEntry(cacheKey);

  const record: CachedAvatarRecord = {
    cacheKey,
    sourceUrl,
    version,
    blob,
    mimeType: blob.type || 'image/png',
    byteSize: blob.size,
    cachedAt: Date.now(),
  };

  try {
    const db = await openAvatarDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(AVATAR_STORE, 'readwrite');
      const store = tx.objectStore(AVATAR_STORE);
      // Borra explícitamente la entrada anterior antes de guardar la nueva
      store.delete(cacheKey);
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Incluso si IndexedDB falla en modo privado estricto, devolvemos DataURL en memoria
  }

  return (await getOrCreateAvatarDataUrl(record)) ?? '';
}

export async function deleteCachedAvatar(cacheKey: string): Promise<void> {
  revokeMemoryEntry(cacheKey);
  try {
    const db = await openAvatarDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(AVATAR_STORE, 'readwrite');
      tx.objectStore(AVATAR_STORE).delete(cacheKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore
  }
}

export async function clearAllCachedAvatars(): Promise<void> {
  memoryDataUrls.clear();
  try {
    const db = await openAvatarDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(AVATAR_STORE, 'readwrite');
      tx.objectStore(AVATAR_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore
  }
}

function dataUrlToBlob(dataUrl: string): Blob | null {
  try {
    const [header, base64] = dataUrl.split(',');
    if (!header || !base64) return null;
    const mimeMatch = header.match(/data:(image\/[a-zA-Z0-9.+-]+);base64/i);
    if (!mimeMatch) return null;
    const mime = mimeMatch[1];
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

export async function cacheCustomAvatarDataUrl(
  cacheKey: string,
  dataUrl: string,
  version = Date.now()
): Promise<void> {
  if (!isSafeAvatarSrc(dataUrl) || !dataUrl.startsWith('data:image/')) return;
  const blob = dataUrlToBlob(dataUrl);
  if (!blob) return;
  await putCachedAvatarBlob({
    cacheKey,
    sourceUrl: 'local:custom',
    version,
    blob,
  });
}

/**
 * Resuelve la foto de perfil de un amigo o del usuario conectado:
 * - Si NO hay internet (`isOnline === false`), devuelve la versión en caché sin realizar peticiones.
 * - Si HAY internet (`isOnline === true`), descarga la imagen remota cuando cambia la URL/versión
 *   o se solicita refrescar, borra la imagen anterior en caché y guarda la nueva.
 */
export async function resolveAvatarWithCache(params: {
  cacheKey: string;
  remoteUrl?: string;
  version?: number;
  isOnline: boolean;
  forceRefresh?: boolean;
}): Promise<AvatarResolveResult> {
  const { cacheKey, remoteUrl, version = 0, isOnline, forceRefresh = false } = params;
  const cached = await getCachedAvatarRecord(cacheKey);
  const cachedSrc = cached ? await getOrCreateAvatarDataUrl(cached) : null;

  if (!isSafeRemoteAvatarUrl(remoteUrl)) {
    return {
      src: cachedSrc,
      fromCache: Boolean(cachedSrc),
      status: 'no_remote_url',
      cachedAt: cached?.cachedAt,
    };
  }

  if (!isOnline) {
    return {
      src: cachedSrc,
      fromCache: Boolean(cachedSrc),
      status: cachedSrc ? 'offline_cached' : 'offline_missing',
      cachedAt: cached?.cachedAt,
    };
  }

  const isSameUrl = cached?.sourceUrl === remoteUrl.trim();
  const isSameVersion = version === 0 || cached?.version === version;
  if (cached && cachedSrc && !forceRefresh && isSameUrl && isSameVersion) {
    return {
      src: cachedSrc,
      fromCache: true,
      status: 'cached_fresh',
      cachedAt: cached.cachedAt,
    };
  }

  try {
    const res = await fetch(remoteUrl.trim(), {
      mode: 'cors',
      cache: 'no-store',
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const blob = await res.blob();
    if (!blob.type.startsWith('image/') || blob.size === 0 || blob.size > MAX_AVATAR_BYTES) {
      throw new Error('La respuesta no contiene una imagen válida');
    }

    const nextVersion = version || Date.now();
    const freshSrc = await putCachedAvatarBlob({
      cacheKey,
      sourceUrl: remoteUrl.trim(),
      version: nextVersion,
      blob,
    });

    return {
      src: freshSrc,
      fromCache: false,
      status: 'fetched_updated',
      cachedAt: Date.now(),
    };
  } catch {
    if (cachedSrc && cached) {
      return {
        src: cachedSrc,
        fromCache: true,
        status: 'fetch_error_cached',
        cachedAt: cached.cachedAt,
      };
    }
    return {
      src: null,
      fromCache: false,
      status: 'fetch_error',
    };
  }
}

/**
 * Redimensiona y comprime un archivo de imagen elegido por el usuario a máximo 256×256 px
 * para que la foto de perfil se cargue rápido y ocupe poco almacenamiento local.
 */
export async function resizeImageFileToDataUrl(
  file: File,
  maxDim = 256,
  quality = 0.86
): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Selecciona un archivo de imagen válido (PNG, JPG o WebP).');
  }

  const fileUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('No se pudo leer la imagen seleccionada.'));
      el.src = fileUrl;
    });

    const w = img.naturalWidth || maxDim;
    const h = img.naturalHeight || maxDim;
    const scale = Math.min(1, maxDim / Math.max(w, h));
    const targetW = Math.max(1, Math.round(w * scale));
    const targetH = Math.max(1, Math.round(h * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('No se pudo procesar la imagen.');
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const webp = canvas.toDataURL('image/webp', quality);
    if (webp.startsWith('data:image/webp')) {
      return webp;
    }
    return canvas.toDataURL('image/jpeg', quality);
  } finally {
    URL.revokeObjectURL(fileUrl);
  }
}

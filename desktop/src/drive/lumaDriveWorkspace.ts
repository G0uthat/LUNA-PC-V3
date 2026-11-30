import { LumaDocument, SagaPlaylist, WorkspacePreferences } from '../types';
import {
  DriveSource,
  LumaDriveWorkspaceIds,
} from './driveTypes';
import {
  loadLumaDriveWorkspaceIds,
  saveLumaDriveWorkspaceIds,
} from './driveCache';
import {
  createDriveFolder,
  downloadDriveFileJson,
  findDriveItem,
  FOLDER_MIME,
  getDriveFileMetadata,
  listDriveFolderPage,
  moveDriveFile,
  uploadFileResumable,
} from './googleDriveClient';

export const LUMA_LIBROS_SOURCE_ID = 'luma_managed_libros';
export const LUMA_CUADERNOS_SOURCE_ID = 'luma_managed_cuadernos';

const PREFS_UPDATED_LS_KEY = 'luma_prefs_updated_at_v1';

export interface LumaSeriesJsonItem {
  documentId: string;
  driveFileId?: string;
  title: string;
  order: number;
  progressPercent: number;
  currentUnit: number;
  lastOpenedAt: number;
}

export interface LumaSeriesJsonEntry {
  id: string;
  name: string;
  description: string;
  accentColor: string;
  createdAt: number;
  updatedAt: number;
  items: LumaSeriesJsonItem[];
}

export interface LumaSeriesJsonDocument {
  schemaVersion: 1;
  updatedAt: string;
  series: LumaSeriesJsonEntry[];
  bookProgress: Array<{
    documentId: string;
    driveFileId?: string;
    title: string;
    progressPercent: number;
    currentUnit: number;
    lastOpenedAt: number;
  }>;
}

export interface LumaConfigJsonDocument {
  schemaVersion: 1;
  updatedAt: string;
  prefsUpdatedAt: number;
  prefs: Partial<WorkspacePreferences>;
  displayName?: string;
}

export function getLocalPrefsUpdatedAt(): number {
  try {
    const raw = localStorage.getItem(PREFS_UPDATED_LS_KEY);
    return raw ? Number(raw) || 0 : 0;
  } catch {
    return 0;
  }
}

export function markLocalPrefsUpdated(ts = Date.now()): void {
  try {
    localStorage.setItem(PREFS_UPDATED_LS_KEY, String(ts));
  } catch {
    // ignore
  }
}

function folderWebUrl(folderId: string, webViewLink?: string): string {
  if (webViewLink && /^https:\/\//i.test(webViewLink)) {
    return webViewLink;
  }
  return `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}`;
}

function fileWebUrl(fileId: string, webViewLink?: string): string {
  if (webViewLink && /^https:\/\//i.test(webViewLink)) {
    return webViewLink;
  }
  return `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`;
}

export function buildInitialSeriesPayload(
  playlists: SagaPlaylist[],
  documents: LumaDocument[]
): LumaSeriesJsonDocument {
  const docById = new Map(documents.map((d) => [d.id, d]));
  const nowIso = new Date().toISOString();

  return {
    schemaVersion: 1,
    updatedAt: nowIso,
    series: playlists.map((pl) => ({
      id: pl.id,
      name: pl.name,
      description: pl.description,
      accentColor: pl.accentColor,
      createdAt: pl.createdAt,
      updatedAt: Date.now(),
      items: pl.documentIds.map((docId, idx) => {
        const doc = docById.get(docId);
        return {
          documentId: docId,
          driveFileId: doc?.driveFileId,
          title: doc?.title ?? docId,
          order: idx,
          progressPercent: doc?.progressPercent ?? 0,
          currentUnit: doc?.currentUnit ?? 0,
          lastOpenedAt: doc?.lastOpenedAt ?? 0,
        };
      }),
    })),
    bookProgress: documents.map((d) => ({
      documentId: d.id,
      driveFileId: d.driveFileId,
      title: d.title,
      progressPercent: d.progressPercent,
      currentUnit: d.currentUnit,
      lastOpenedAt: d.lastOpenedAt,
    })),
  };
}

export function buildInitialConfigPayload(
  prefs: WorkspacePreferences,
  displayName?: string
): LumaConfigJsonDocument {
  const now = getLocalPrefsUpdatedAt() || Date.now();
  return {
    schemaVersion: 1,
    updatedAt: new Date(now).toISOString(),
    prefsUpdatedAt: now,
    prefs,
    displayName,
  };
}

/**
 * Crea o reutiliza automáticamente en Google Drive la estructura:
 * LUMA/
 *   ├── Libros/
 *   ├── Cuadernos/
 *   ├── series.json
 *   └── config.json
 *
 * Nunca duplica ni borra datos existentes. Guarda todos los IDs en localStorage
 * y vuelve a localizarlos por appProperties o nombre si se pierden en otro dispositivo.
 */
export async function ensureLumaDriveWorkspace(params: {
  accountEmail: string;
  playlists: SagaPlaylist[];
  documents: LumaDocument[];
  prefs: WorkspacePreferences;
  displayName?: string;
  explicitRootFolderId?: string;
}): Promise<LumaDriveWorkspaceIds> {
  const normalizedEmail = params.accountEmail.trim().toLowerCase();
  const cached = loadLumaDriveWorkspaceIds();
  const sameAccount =
    cached && cached.accountEmail.trim().toLowerCase() === normalizedEmail;

  // 1. Verify explicit or cached root folder or search/create LUMA/
  let rootFolderId: string | undefined;
  let rootWebViewLink: string | undefined;

  if (params.explicitRootFolderId) {
    const meta = await getDriveFileMetadata(params.explicitRootFolderId);
    if (meta && meta.mimeType === FOLDER_MIME) {
      rootFolderId = meta.id;
      rootWebViewLink = meta.webViewLink;
    }
  }

  if (!rootFolderId && sameAccount && cached.rootFolderId) {
    const meta = await getDriveFileMetadata(cached.rootFolderId);
    if (meta && meta.mimeType === FOLDER_MIME) {
      rootFolderId = meta.id;
      rootWebViewLink = meta.webViewLink ?? cached.rootWebViewLink;
    }
  }

  if (!rootFolderId) {
    const foundRoot =
      (await findDriveItem({
        parentId: 'root',
        name: 'LUMA',
        alternateNames: ['Luma', 'luma'],
        mimeType: FOLDER_MIME,
        appPropertyRole: 'root',
      })) ??
      (await findDriveItem({
        name: 'LUMA',
        mimeType: FOLDER_MIME,
        appPropertyRole: 'root',
      }));
    if (foundRoot) {
      rootFolderId = foundRoot.id;
      rootWebViewLink = foundRoot.webViewLink;
    } else {
      const createdRoot = await createDriveFolder({
        name: 'LUMA',
        parentId: 'root',
        appProperties: { lumaApp: '1', lumaRole: 'root' },
      });
      rootFolderId = createdRoot.id;
      rootWebViewLink = createdRoot.webViewLink;
    }
  }

  // 2. Verify/find/create LUMA/Libros/ (reuse if already exists, never replace)
  let librosFolderId: string | undefined;
  let librosWebViewLink: string | undefined;
  if (!params.explicitRootFolderId && sameAccount && cached.librosFolderId) {
    const meta = await getDriveFileMetadata(cached.librosFolderId);
    if (meta && meta.mimeType === FOLDER_MIME && (!meta.parents || meta.parents.includes(rootFolderId))) {
      librosFolderId = meta.id;
      librosWebViewLink = meta.webViewLink ?? cached.librosWebViewLink;
    }
  }
  if (!librosFolderId) {
    const foundBooks = await findDriveItem({
      parentId: rootFolderId,
      name: 'Libros',
      alternateNames: ['libros', 'LIBROS'],
      mimeType: FOLDER_MIME,
      appPropertyRole: 'books',
    });
    if (foundBooks) {
      librosFolderId = foundBooks.id;
      librosWebViewLink = foundBooks.webViewLink;
    } else {
      const createdBooks = await createDriveFolder({
        name: 'Libros',
        parentId: rootFolderId,
        appProperties: { lumaApp: '1', lumaRole: 'books' },
      });
      librosFolderId = createdBooks.id;
      librosWebViewLink = createdBooks.webViewLink;
    }
  }

  // 3. Verify/find/create LUMA/Cuadernos/ (reuse if already exists, never replace)
  let cuadernosFolderId: string | undefined;
  let cuadernosWebViewLink: string | undefined;
  if (!params.explicitRootFolderId && sameAccount && cached.cuadernosFolderId) {
    const meta = await getDriveFileMetadata(cached.cuadernosFolderId);
    if (meta && meta.mimeType === FOLDER_MIME && (!meta.parents || meta.parents.includes(rootFolderId))) {
      cuadernosFolderId = meta.id;
      cuadernosWebViewLink = meta.webViewLink ?? cached.cuadernosWebViewLink;
    }
  }
  if (!cuadernosFolderId) {
    const foundNotebooks = await findDriveItem({
      parentId: rootFolderId,
      name: 'Cuadernos',
      alternateNames: ['cuadernos', 'CUADERNOS'],
      mimeType: FOLDER_MIME,
      appPropertyRole: 'notebooks',
    });
    if (foundNotebooks) {
      cuadernosFolderId = foundNotebooks.id;
      cuadernosWebViewLink = foundNotebooks.webViewLink;
    } else {
      const createdNotebooks = await createDriveFolder({
        name: 'Cuadernos',
        parentId: rootFolderId,
        appProperties: { lumaApp: '1', lumaRole: 'notebooks' },
      });
      cuadernosFolderId = createdNotebooks.id;
      cuadernosWebViewLink = createdNotebooks.webViewLink;
    }
  }

  // 4. Verify/find/create LUMA/series.json (reuse if already exists, never replace)
  let seriesFileId: string | undefined;
  let seriesWebViewLink: string | undefined;
  if (!params.explicitRootFolderId && sameAccount && cached.seriesFileId) {
    const meta = await getDriveFileMetadata(cached.seriesFileId);
    if (meta && (!meta.parents || meta.parents.includes(rootFolderId))) {
      seriesFileId = meta.id;
      seriesWebViewLink = meta.webViewLink ?? cached.seriesWebViewLink;
    }
  }
  if (!seriesFileId) {
    const foundSeries = await findDriveItem({
      parentId: rootFolderId,
      name: 'series.json',
      appPropertyRole: 'series',
    });
    if (foundSeries) {
      seriesFileId = foundSeries.id;
      seriesWebViewLink = foundSeries.webViewLink;
    } else {
      const initialSeries = JSON.stringify(
        buildInitialSeriesPayload(params.playlists, params.documents),
        null,
        2
      );
      const uploaded = await uploadFileResumable({
        parentFolderId: rootFolderId,
        fileName: 'series.json',
        mimeType: 'application/json',
        content: initialSeries,
        appProperties: { lumaApp: '1', lumaRole: 'series' },
      });
      seriesFileId = uploaded.id;
      seriesWebViewLink = uploaded.webViewLink;
    }
  }

  // 5. Verify/find/create LUMA/config.json (reuse if already exists, never replace)
  let configFileId: string | undefined;
  let configWebViewLink: string | undefined;
  if (!params.explicitRootFolderId && sameAccount && cached.configFileId) {
    const meta = await getDriveFileMetadata(cached.configFileId);
    if (meta && (!meta.parents || meta.parents.includes(rootFolderId))) {
      configFileId = meta.id;
      configWebViewLink = meta.webViewLink ?? cached.configWebViewLink;
    }
  }
  if (!configFileId) {
    const foundConfig = await findDriveItem({
      parentId: rootFolderId,
      name: 'config.json',
      appPropertyRole: 'config',
    });
    if (foundConfig) {
      configFileId = foundConfig.id;
      configWebViewLink = foundConfig.webViewLink;
    } else {
      const initialConfig = JSON.stringify(
        buildInitialConfigPayload(params.prefs, params.displayName),
        null,
        2
      );
      const uploaded = await uploadFileResumable({
        parentFolderId: rootFolderId,
        fileName: 'config.json',
        mimeType: 'application/json',
        content: initialConfig,
        appProperties: { lumaApp: '1', lumaRole: 'config' },
      });
      configFileId = uploaded.id;
      configWebViewLink = uploaded.webViewLink;
    }
  }

  // 6. Locate existing LUMA/luma-profile.json if already present (do NOT create or overwrite before download+merge!)
  let profileFileId: string | undefined;
  let profileWebViewLink: string | undefined;
  if (!params.explicitRootFolderId && sameAccount && cached?.profileFileId) {
    const meta = await getDriveFileMetadata(cached.profileFileId);
    if (meta) {
      profileFileId = meta.id;
      profileWebViewLink = meta.webViewLink ?? cached.profileWebViewLink;
    }
  }
  if (!profileFileId) {
    const foundProfile =
      (await findDriveItem({
        parentId: rootFolderId,
        name: 'luma-profile.json',
        appPropertyRole: 'profile',
      })) ??
      (await findDriveItem({
        name: 'luma-profile.json',
        appPropertyRole: 'profile',
        space: 'appDataFolder',
      }));
    if (foundProfile) {
      profileFileId = foundProfile.id;
      profileWebViewLink = foundProfile.webViewLink;
    }
  }

  const resolved: LumaDriveWorkspaceIds = {
    accountEmail: params.accountEmail,
    rootFolderId,
    rootWebViewLink: folderWebUrl(rootFolderId, rootWebViewLink),
    librosFolderId,
    librosWebViewLink: folderWebUrl(librosFolderId, librosWebViewLink),
    cuadernosFolderId,
    cuadernosWebViewLink: folderWebUrl(cuadernosFolderId, cuadernosWebViewLink),
    seriesFileId,
    seriesWebViewLink: fileWebUrl(seriesFileId, seriesWebViewLink),
    configFileId,
    configWebViewLink: fileWebUrl(configFileId, configWebViewLink),
    ...(profileFileId
      ? {
          profileFileId,
          profileWebViewLink: fileWebUrl(profileFileId, profileWebViewLink),
        }
      : {}),
    lastSyncedAt: Date.now(),
  };

  saveLumaDriveWorkspaceIds(resolved);
  return resolved;
}

/**
 * Sincroniza `series.json` con Drive combinando series/sagas y progreso de lectura sin perder datos.
 */
export async function syncSeriesJsonWithDrive(params: {
  ids: LumaDriveWorkspaceIds;
  localPlaylists: SagaPlaylist[];
  localDocuments: LumaDocument[];
}): Promise<{
  mergedPlaylists: SagaPlaylist[];
  progressPatches: Map<string, { progressPercent: number; currentUnit: number; lastOpenedAt: number }>;
}> {
  const remote = await downloadDriveFileJson<LumaSeriesJsonDocument>(params.ids.seriesFileId);
  const progressPatches = new Map<
    string,
    { progressPercent: number; currentUnit: number; lastOpenedAt: number }
  >();

  if (!remote || !Array.isArray(remote.series)) {
    // Solo inicializar si el archivo en Drive está literalmente vacío (0 bytes); nunca reemplazar si ya tiene contenido o hubo fallo de lectura.
    const meta = await getDriveFileMetadata(params.ids.seriesFileId);
    if (meta && meta.size === 0) {
      const payload = buildInitialSeriesPayload(params.localPlaylists, params.localDocuments);
      await uploadFileResumable({
        parentFolderId: params.ids.rootFolderId,
        fileName: 'series.json',
        mimeType: 'application/json',
        content: JSON.stringify(payload, null, 2),
        existingFileId: params.ids.seriesFileId,
      });
    }
    return { mergedPlaylists: params.localPlaylists, progressPatches };
  }

  const remoteProgressList = Array.isArray(remote.bookProgress) ? remote.bookProgress : [];
  let shouldUpload = false;

  // 1. Merge bookProgress non-destructively (keep ALL remote entries + newer local progress)
  type BookProgressEntry = LumaSeriesJsonDocument['bookProgress'][number];
  const mergedProgressMap = new Map<string, BookProgressEntry>();
  const findProgressKey = (entry: { documentId: string; driveFileId?: string; title: string }) =>
    entry.driveFileId
      ? `drive:${entry.driveFileId}`
      : `doc:${entry.documentId || entry.title.trim().toLowerCase()}`;

  for (const rp of remoteProgressList) {
    mergedProgressMap.set(findProgressKey(rp), rp);
  }

  for (const doc of params.localDocuments) {
    const remoteMatch = remoteProgressList.find(
      (rp) =>
        (doc.driveFileId && rp.driveFileId === doc.driveFileId) ||
        rp.documentId === doc.id ||
        rp.title.trim().toLowerCase() === doc.title.trim().toLowerCase()
    );
    if (!remoteMatch) {
      mergedProgressMap.set(
        findProgressKey({ documentId: doc.id, driveFileId: doc.driveFileId, title: doc.title }),
        {
          documentId: doc.id,
          driveFileId: doc.driveFileId,
          title: doc.title,
          progressPercent: doc.progressPercent,
          currentUnit: doc.currentUnit,
          lastOpenedAt: doc.lastOpenedAt,
        }
      );
      shouldUpload = true;
    } else if (remoteMatch.lastOpenedAt > doc.lastOpenedAt + 1500) {
      progressPatches.set(doc.id, {
        progressPercent: remoteMatch.progressPercent,
        currentUnit: remoteMatch.currentUnit,
        lastOpenedAt: remoteMatch.lastOpenedAt,
      });
    } else if (doc.lastOpenedAt > remoteMatch.lastOpenedAt + 1500) {
      mergedProgressMap.set(findProgressKey(remoteMatch), {
        documentId: remoteMatch.documentId || doc.id,
        driveFileId: doc.driveFileId ?? remoteMatch.driveFileId,
        title: doc.title || remoteMatch.title,
        progressPercent: doc.progressPercent,
        currentUnit: doc.currentUnit,
        lastOpenedAt: doc.lastOpenedAt,
      });
      shouldUpload = true;
    }
  }

  // 2. Merge series non-destructively (keep ALL remote series items even for books not downloaded locally)
  const playlistMap = new Map<string, SagaPlaylist>();
  const remoteSeriesById = new Map<string, LumaSeriesJsonEntry>();
  for (const localPl of params.localPlaylists) {
    playlistMap.set(localPl.id, localPl);
  }

  for (const remotePl of remote.series) {
    remoteSeriesById.set(remotePl.id, remotePl);
    const sortedItems = [...(remotePl.items ?? [])].sort((a, b) => a.order - b.order);
    const resolvedDocIds: string[] = [];
    for (const item of sortedItems) {
      const localDoc = params.localDocuments.find(
        (d) =>
          (item.driveFileId && d.driveFileId === item.driveFileId) ||
          d.id === item.documentId ||
          d.title.trim().toLowerCase() === item.title.trim().toLowerCase()
      );
      resolvedDocIds.push(localDoc ? localDoc.id : item.documentId);
    }

    const existing = playlistMap.get(remotePl.id);
    if (!existing) {
      playlistMap.set(remotePl.id, {
        id: remotePl.id,
        name: remotePl.name,
        description: remotePl.description,
        accentColor: remotePl.accentColor,
        documentIds: Array.from(new Set(resolvedDocIds)),
        createdAt: remotePl.createdAt || Date.now(),
      });
    } else {
      const unionDocIds = Array.from(new Set([...existing.documentIds, ...resolvedDocIds]));
      if (
        unionDocIds.length !== resolvedDocIds.length ||
        existing.documentIds.some((id) => !resolvedDocIds.includes(id))
      ) {
        shouldUpload = true;
      }
      playlistMap.set(remotePl.id, {
        ...existing,
        documentIds: unionDocIds,
      });
    }
  }

  // Detect purely local playlists not yet on Drive
  for (const localPl of params.localPlaylists) {
    if (!remoteSeriesById.has(localPl.id)) {
      shouldUpload = true;
    }
  }

  const mergedPlaylists = Array.from(playlistMap.values());
  if (!shouldUpload) {
    return { mergedPlaylists, progressPatches };
  }

  const nextDocs = params.localDocuments.map((d) => {
    const patch = progressPatches.get(d.id);
    return patch ? { ...d, ...patch } : d;
  });
  const docById = new Map(nextDocs.map((d) => [d.id, d]));

  const nextSeries: LumaSeriesJsonEntry[] = mergedPlaylists.map((pl) => {
    const remoteEntry = remoteSeriesById.get(pl.id);
    const remoteItemByDocId = new Map(
      (remoteEntry?.items ?? []).map((it) => [it.documentId, it])
    );
    return {
      id: pl.id,
      name: pl.name,
      description: pl.description,
      accentColor: pl.accentColor,
      createdAt: pl.createdAt,
      updatedAt: Date.now(),
      items: pl.documentIds.map((docId, idx) => {
        const doc = docById.get(docId);
        const prevItem = remoteItemByDocId.get(docId);
        return {
          documentId: docId,
          driveFileId: doc?.driveFileId ?? prevItem?.driveFileId,
          title: doc?.title ?? prevItem?.title ?? docId,
          order: idx,
          progressPercent: doc?.progressPercent ?? prevItem?.progressPercent ?? 0,
          currentUnit: doc?.currentUnit ?? prevItem?.currentUnit ?? 0,
          lastOpenedAt: doc?.lastOpenedAt ?? prevItem?.lastOpenedAt ?? 0,
        };
      }),
    };
  });

  const nextPayload: LumaSeriesJsonDocument = {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    series: nextSeries,
    bookProgress: Array.from(mergedProgressMap.values()),
  };

  await uploadFileResumable({
    parentFolderId: params.ids.rootFolderId,
    fileName: 'series.json',
    mimeType: 'application/json',
    content: JSON.stringify(nextPayload, null, 2),
    existingFileId: params.ids.seriesFileId,
  });

  return { mergedPlaylists, progressPatches };
}

/**
 * Sincroniza `config.json` con Drive sin sobrescribir archivos ya existentes salvo cambios locales explícitos más recientes.
 */
export async function syncConfigJsonWithDrive(params: {
  ids: LumaDriveWorkspaceIds;
  localPrefs: WorkspacePreferences;
  displayName?: string;
}): Promise<{ remotePrefsPatch: Partial<WorkspacePreferences> | null }> {
  const remote = await downloadDriveFileJson<LumaConfigJsonDocument>(params.ids.configFileId);
  const localTs = getLocalPrefsUpdatedAt();

  if (!remote || typeof remote.prefs !== 'object') {
    const meta = await getDriveFileMetadata(params.ids.configFileId);
    if (meta && meta.size === 0) {
      const payload = buildInitialConfigPayload(params.localPrefs, params.displayName);
      await uploadFileResumable({
        parentFolderId: params.ids.rootFolderId,
        fileName: 'config.json',
        mimeType: 'application/json',
        content: JSON.stringify(payload, null, 2),
        existingFileId: params.ids.configFileId,
      });
    }
    return { remotePrefsPatch: null };
  }

  const remoteTs = Number(remote.prefsUpdatedAt ?? 0) || Date.parse(remote.updatedAt || '') || 0;
  if (localTs === 0 || remoteTs > localTs + 2000) {
    markLocalPrefsUpdated(remoteTs || Date.now());
    return { remotePrefsPatch: remote.prefs };
  }

  if (localTs > remoteTs + 2000) {
    const payload = buildInitialConfigPayload(params.localPrefs, params.displayName);
    await uploadFileResumable({
      parentFolderId: params.ids.rootFolderId,
      fileName: 'config.json',
      mimeType: 'application/json',
      content: JSON.stringify(payload, null, 2),
      existingFileId: params.ids.configFileId,
    });
  }

  return { remotePrefsPatch: null };
}

/**
 * Combina las carpetas gestionadas automáticamente (`LUMA/Libros` y `LUMA/Cuadernos`)
 * con cualquier fuente heredada del usuario anterior sin perder ninguna.
 */
export function mergeManagedAndLegacyDriveSources(
  existingSources: DriveSource[],
  ids: LumaDriveWorkspaceIds
): DriveSource[] {
  const prevLibros = existingSources.find((s) => s.id === LUMA_LIBROS_SOURCE_ID);
  const prevCuadernos = existingSources.find((s) => s.id === LUMA_CUADERNOS_SOURCE_ID);

  const managedLibros: DriveSource = {
    id: LUMA_LIBROS_SOURCE_ID,
    name: 'LUMA / Libros',
    folderId: ids.librosFolderId,
    folderUrl: folderWebUrl(ids.librosFolderId, ids.librosWebViewLink),
    color: '#2B64F5',
    active: prevLibros?.active ?? true,
    isDefault: false,
    includeSubfolders: true,
    managedRole: 'libros',
    lastSyncedAt: prevLibros?.lastSyncedAt,
    fileCount: prevLibros?.fileCount,
  };

  const managedCuadernos: DriveSource = {
    id: LUMA_CUADERNOS_SOURCE_ID,
    name: 'LUMA / Cuadernos',
    folderId: ids.cuadernosFolderId,
    folderUrl: folderWebUrl(ids.cuadernosFolderId, ids.cuadernosWebViewLink),
    color: '#257A5E',
    active: prevCuadernos?.active ?? true,
    isDefault: true,
    includeSubfolders: true,
    managedRole: 'cuadernos',
    lastSyncedAt: prevCuadernos?.lastSyncedAt,
    fileCount: prevCuadernos?.fileCount,
  };

  const legacy = existingSources.filter(
    (s) =>
      s.id !== LUMA_LIBROS_SOURCE_ID &&
      s.id !== LUMA_CUADERNOS_SOURCE_ID &&
      !s.managedRole &&
      s.folderId !== ids.rootFolderId &&
      s.folderId !== ids.librosFolderId &&
      s.folderId !== ids.cuadernosFolderId
  );

  return [managedLibros, managedCuadernos, ...legacy];
}

/**
 * Migra los archivos de primer nivel de una fuente heredada hacia `LUMA/Libros` o `LUMA/Cuadernos`.
 */
export async function migrateLegacySourceToLuma(
  source: DriveSource,
  ids: LumaDriveWorkspaceIds
): Promise<{ movedCount: number; failedCount: number }> {
  let movedCount = 0;
  let failedCount = 0;
  let pageToken: string | undefined;

  do {
    const page = await listDriveFolderPage(source.id, source.folderId, pageToken, 60);
    for (const item of page.files) {
      if (item.isFolder) continue;
      const targetFolderId =
        item.category === 'notebook' || item.name.toLowerCase().endsWith('.luma.json')
          ? ids.cuadernosFolderId
          : ids.librosFolderId;
      try {
        await moveDriveFile(item.id, item.parentFolderId || source.folderId, targetFolderId);
        movedCount += 1;
      } catch {
        failedCount += 1;
      }
    }
    pageToken = page.nextPageToken;
  } while (pageToken);

  return { movedCount, failedCount };
}

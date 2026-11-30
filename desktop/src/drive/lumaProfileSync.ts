import {
  BookmarkItem,
  HighlightNote,
  InkStroke,
  LumaDocument,
  LumaNotebook,
  LumaWorkspaceState,
  ParsedChapter,
  ReaderStickyNote,
  SagaPlaylist,
  WorkspacePreferences,
} from '../types';
import {
  applyRemoteProfileToAuth,
  buildLumaProfileJson,
  getAuthSession,
  getRemovedDevices,
  touchCurrentDeviceActivity,
} from '../core/authStore';
import {
  LumaProfileJson,
  LumaProfileTombstones,
  SyncedDocumentRecord,
  SyncedNotebookMetaRecord,
} from '../core/types';
import { LumaDriveWorkspaceIds } from './driveTypes';
import { saveLumaDriveWorkspaceIds } from './driveCache';
import {
  downloadDriveFileJson,
  findDriveItem,
  getDriveFileMetadata,
  uploadFileResumable,
} from './googleDriveClient';
import {
  getLocalPrefsUpdatedAt,
  LUMA_CUADERNOS_SOURCE_ID,
  LUMA_LIBROS_SOURCE_ID,
  markLocalPrefsUpdated,
} from './lumaDriveWorkspace';
import { saveNotebookRecord } from '../utils/notebookStorage';

const SYNC_TOMBSTONES_LS_KEY = 'luma_sync_tombstones_v1';
const LAST_SYNCED_AT_LS_KEY = 'luma_last_synced_at_v1';
const MAX_INLINE_CHAPTERS_CHARS = 85_000;
const SEED_BASELINE_MAX_TS = Date.UTC(2026, 0, 2, 0, 0, 0);

const SEED_IDS = new Set([
  'doc_atlas_epub',
  'doc_zen_manhwa',
  'doc_presentacion_pptx',
  'doc_estudio_pdf',
  'doc_breve_txt',
  'doc_principito_fb2',
  'nb_cornell_atlas',
  'nb_mapa_sagas',
  'nb_notas_pdf',
  'nb_diario_lectura',
]);

export type TombstoneCategory = keyof LumaProfileTombstones;

// Mutex + initial-pull gate per account so an unopened/empty device NEVER writes before pulling
let activeSyncPromise: Promise<LumaProfileSyncResult> | null = null;
let initialPullCompletedEmail: string | null = null;

export function hasCompletedInitialPull(accountEmail?: string | null): boolean {
  if (!accountEmail) return false;
  return initialPullCompletedEmail === accountEmail.trim().toLowerCase();
}

export function resetInitialPullGate(): void {
  initialPullCompletedEmail = null;
}

export function loadLastSyncedAt(): number | null {
  try {
    const raw = localStorage.getItem(LAST_SYNCED_AT_LS_KEY);
    const num = raw ? Number(raw) : 0;
    return Number.isFinite(num) && num > 0 ? num : null;
  } catch {
    return null;
  }
}

export function saveLastSyncedAt(ts: number): void {
  try {
    localStorage.setItem(LAST_SYNCED_AT_LS_KEY, String(ts));
  } catch {
    // ignore
  }
}

export function loadSyncTombstones(): LumaProfileTombstones {
  try {
    const raw = localStorage.getItem(SYNC_TOMBSTONES_LS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as LumaProfileTombstones;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveSyncTombstones(tombstones: LumaProfileTombstones): void {
  try {
    localStorage.setItem(SYNC_TOMBSTONES_LS_KEY, JSON.stringify(tombstones));
  } catch {
    // ignore
  }
}

export function recordSyncTombstone(
  category: TombstoneCategory,
  id: string,
  ts = Date.now()
): void {
  if (!id) return;
  const current = loadSyncTombstones();
  const prevBucket = current[category] ?? {};
  const nextBucket: Record<string, number> = {
    ...prevBucket,
    [id]: Math.max(prevBucket[id] ?? 0, ts),
  };
  // Keep latest 300 tombstones per category
  const entries = Object.entries(nextBucket)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 300);
  saveSyncTombstones({
    ...current,
    [category]: Object.fromEntries(entries),
  });
}

export function clearSyncTombstones(): void {
  try {
    localStorage.removeItem(SYNC_TOMBSTONES_LS_KEY);
    localStorage.removeItem(LAST_SYNCED_AT_LS_KEY);
  } catch {
    // ignore
  }
}

function mergeTombstones(
  localT: LumaProfileTombstones,
  remoteT?: LumaProfileTombstones
): LumaProfileTombstones {
  const categories: TombstoneCategory[] = [
    'documents',
    'notebooks',
    'playlists',
    'highlights',
    'bookmarks',
  ];
  const merged: LumaProfileTombstones = {};
  for (const cat of categories) {
    const map = new Map<string, number>();
    for (const [k, v] of Object.entries(remoteT?.[cat] ?? {})) {
      if (typeof v === 'number') map.set(k, Math.max(map.get(k) ?? 0, v));
    }
    for (const [k, v] of Object.entries(localT[cat] ?? {})) {
      if (typeof v === 'number') map.set(k, Math.max(map.get(k) ?? 0, v));
    }
    const trimmed = Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 300);
    if (trimmed.length > 0) {
      merged[cat] = Object.fromEntries(trimmed);
    }
  }
  return merged;
}

function sanitizeDriveFileName(title: string, ext: string): string {
  const cleaned = title
    .trim()
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ');
  const base = cleaned || 'Archivo Luma';
  return base.toLowerCase().endsWith(ext) ? base : `${base}${ext}`;
}

function dataUrlToBlob(dataUrl: string): Blob | null {
  try {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx < 0) return null;
    const header = dataUrl.slice(0, commaIdx);
    const mimeMatch = header.match(/data:([^;]+)/i);
    const mimeType = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
    const b64 = dataUrl.slice(commaIdx + 1);
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mimeType });
  } catch {
    return null;
  }
}

function getDocUpdatedAt(doc: Pick<LumaDocument, 'updatedAt' | 'lastOpenedAt' | 'addedAt'>): number {
  return doc.updatedAt ?? Math.max(doc.lastOpenedAt || 0, doc.addedAt || 0);
}

function mergeAnnotationsRecord(
  localMap?: Record<number, InkStroke[]>,
  remoteMap?: Record<number, InkStroke[]>
): Record<number, InkStroke[]> | undefined {
  if (!localMap && !remoteMap) return undefined;
  const result: Record<number, InkStroke[]> = {};
  const keys = new Set<string>([
    ...Object.keys(localMap ?? {}),
    ...Object.keys(remoteMap ?? {}),
  ]);
  for (const key of keys) {
    const unit = Number(key);
    const byId = new Map<string, InkStroke>();
    for (const s of remoteMap?.[unit] ?? []) {
      if (s?.id) byId.set(s.id, s);
    }
    for (const s of localMap?.[unit] ?? []) {
      if (s?.id) byId.set(s.id, s);
    }
    const list = Array.from(byId.values());
    if (list.length > 0) result[unit] = list;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function mergeStickyNotesRecord(
  localMap?: Record<number, ReaderStickyNote[]>,
  remoteMap?: Record<number, ReaderStickyNote[]>
): Record<number, ReaderStickyNote[]> | undefined {
  if (!localMap && !remoteMap) return undefined;
  const result: Record<number, ReaderStickyNote[]> = {};
  const keys = new Set<string>([
    ...Object.keys(localMap ?? {}),
    ...Object.keys(remoteMap ?? {}),
  ]);
  for (const key of keys) {
    const unit = Number(key);
    const byId = new Map<string, ReaderStickyNote>();
    for (const n of remoteMap?.[unit] ?? []) {
      if (n?.id) byId.set(n.id, n);
    }
    for (const n of localMap?.[unit] ?? []) {
      if (n?.id) byId.set(n.id, n);
    }
    const list = Array.from(byId.values());
    if (list.length > 0) result[unit] = list;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function hasLocalDocumentContent(doc: LumaDocument): boolean {
  return (
    Boolean(doc.pdfDataUrl) ||
    doc.chapters.length > 0 ||
    (doc.slides?.length ?? 0) > 0 ||
    (doc.manhwaPanels?.length ?? 0) > 0
  );
}

function mergeDocuments(params: {
  localDocs: LumaDocument[];
  remoteDocs: SyncedDocumentRecord[];
  tombstones: Record<string, number>;
}): LumaDocument[] {
  const docMap = new Map<string, LumaDocument>();
  const driveIdToDocId = new Map<string, string>();

  for (const local of params.localDocs) {
    const deletedAt =
      Math.max(
        params.tombstones[local.id] ?? 0,
        local.driveFileId ? params.tombstones[local.driveFileId] ?? 0 : 0
      ) || 0;
    const localTs = getDocUpdatedAt(local);
    if (deletedAt > localTs) continue;
    docMap.set(local.id, local);
    if (local.driveFileId) driveIdToDocId.set(local.driveFileId, local.id);
  }

  for (const remote of params.remoteDocs) {
    if (!remote?.id) continue;
    const deletedAt =
      Math.max(
        params.tombstones[remote.id] ?? 0,
        remote.driveFileId ? params.tombstones[remote.driveFileId] ?? 0 : 0
      ) || 0;
    if (deletedAt > (remote.updatedAt || 0)) continue;

    const matchedId =
      (docMap.has(remote.id) ? remote.id : undefined) ??
      (remote.driveFileId ? driveIdToDocId.get(remote.driveFileId) : undefined);

    if (!matchedId) {
      const inlineChapters = Array.isArray(remote.inlineChapters)
        ? (remote.inlineChapters as ParsedChapter[])
        : [];
      const hasInlineContent = inlineChapters.length > 0;
      const materialized: LumaDocument = {
        id: remote.id,
        title: remote.title,
        author: remote.author,
        format: remote.format,
        badgeTag: remote.badgeTag,
        coverColor: remote.coverColor,
        coverAccent: remote.coverAccent,
        genre: remote.genre,
        year: remote.year,
        synopsis: remote.synopsis,
        totalWords: remote.totalWords,
        currentUnit: remote.currentUnit ?? 0,
        progressPercent: remote.progressPercent ?? 0,
        pinned: Boolean(remote.pinned),
        pinnedUpdatedAt: remote.pinnedUpdatedAt ?? remote.updatedAt,
        lastOpenedAt: remote.lastOpenedAt ?? remote.updatedAt,
        addedAt: remote.addedAt ?? remote.updatedAt,
        updatedAt: remote.updatedAt,
        chapters: inlineChapters,
        pdfPageCount: remote.pdfPageCount,
        annotationsByUnit: (remote.annotationsByUnit as Record<number, InkStroke[]>) ?? {},
        stickyNotesByUnit: (remote.stickyNotesByUnit as Record<number, ReaderStickyNote[]>) ?? {},
        driveFileId: remote.driveFileId,
        driveSourceId: remote.driveSourceId ?? (remote.driveFileId ? LUMA_LIBROS_SOURCE_ID : undefined),
        driveModifiedTime: remote.driveModifiedTime,
        driveMimeType: remote.driveMimeType,
        fileSizeBytes: remote.fileSizeBytes,
        needsRemoteDownload: Boolean(remote.driveFileId) && !hasInlineContent,
        syncState: remote.driveFileId ? 'synced' : undefined,
      };
      docMap.set(materialized.id, materialized);
      if (materialized.driveFileId) {
        driveIdToDocId.set(materialized.driveFileId, materialized.id);
      }
      continue;
    }

    const local = docMap.get(matchedId)!;
    const localUpdatedAt = getDocUpdatedAt(local);
    const remoteUpdatedAt = remote.updatedAt ?? remote.lastOpenedAt ?? 0;
    const remoteMetaWins = remoteUpdatedAt > localUpdatedAt;

    const localPinTs = local.pinnedUpdatedAt ?? localUpdatedAt;
    const remotePinTs = remote.pinnedUpdatedAt ?? remoteUpdatedAt;
    const resolvedPinned = remotePinTs > localPinTs ? Boolean(remote.pinned) : Boolean(local.pinned);

    // Keep highest / most recent reading progress so advancement is never lost
    const pickRemoteProgress =
      remote.progressPercent > local.progressPercent + 0.001 ||
      (Math.abs(remote.progressPercent - local.progressPercent) <= 0.001 &&
        (remote.currentUnit > local.currentUnit ||
          remote.lastOpenedAt > local.lastOpenedAt));

    const mergedChapters =
      local.chapters.length > 0
        ? local.chapters
        : Array.isArray(remote.inlineChapters)
          ? (remote.inlineChapters as ParsedChapter[])
          : [];

    const mergedDoc: LumaDocument = {
      ...local,
      title: remoteMetaWins ? remote.title : local.title,
      author: remoteMetaWins ? remote.author : local.author,
      format: remoteMetaWins ? remote.format : local.format,
      badgeTag: remoteMetaWins ? remote.badgeTag : local.badgeTag,
      coverColor: remoteMetaWins ? remote.coverColor : local.coverColor,
      coverAccent: remoteMetaWins ? remote.coverAccent : local.coverAccent,
      genre: remoteMetaWins ? remote.genre : local.genre,
      year: remoteMetaWins ? remote.year : local.year,
      synopsis: remoteMetaWins ? remote.synopsis : local.synopsis,
      totalWords: Math.max(local.totalWords || 0, remote.totalWords || 0),
      pdfPageCount: local.pdfPageCount ?? remote.pdfPageCount,
      currentUnit: pickRemoteProgress ? remote.currentUnit : local.currentUnit,
      progressPercent: pickRemoteProgress ? remote.progressPercent : local.progressPercent,
      lastOpenedAt: Math.max(local.lastOpenedAt || 0, remote.lastOpenedAt || 0),
      addedAt: Math.min(local.addedAt || Date.now(), remote.addedAt || Date.now()),
      updatedAt: Math.max(localUpdatedAt, remoteUpdatedAt),
      pinned: resolvedPinned,
      pinnedUpdatedAt: Math.max(localPinTs, remotePinTs),
      chapters: mergedChapters,
      annotationsByUnit:
        mergeAnnotationsRecord(
          local.annotationsByUnit,
          remote.annotationsByUnit as Record<number, InkStroke[]> | undefined
        ) ?? {},
      stickyNotesByUnit:
        mergeStickyNotesRecord(
          local.stickyNotesByUnit,
          remote.stickyNotesByUnit as Record<number, ReaderStickyNote[]> | undefined
        ) ?? {},
      driveFileId: local.driveFileId ?? remote.driveFileId,
      driveSourceId: local.driveSourceId ?? remote.driveSourceId,
      driveModifiedTime: remote.driveModifiedTime ?? local.driveModifiedTime,
      driveMimeType: local.driveMimeType ?? remote.driveMimeType,
      fileSizeBytes: local.fileSizeBytes ?? remote.fileSizeBytes,
      needsRemoteDownload:
        Boolean(local.driveFileId ?? remote.driveFileId) &&
        !hasLocalDocumentContent({ ...local, chapters: mergedChapters }),
      syncState: local.driveFileId || remote.driveFileId ? 'synced' : local.syncState,
    };

    docMap.set(matchedId, mergedDoc);
    if (mergedDoc.driveFileId) {
      driveIdToDocId.set(mergedDoc.driveFileId, matchedId);
    }
  }

  return Array.from(docMap.values()).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
}

function mergePlaylists(params: {
  localPlaylists: SagaPlaylist[];
  remotePlaylists: NonNullable<LumaProfileJson['playlists']>;
  tombstones: Record<string, number>;
}): SagaPlaylist[] {
  const map = new Map<string, SagaPlaylist>();

  for (const pl of params.localPlaylists) {
    const ts = pl.updatedAt ?? pl.createdAt ?? 0;
    if ((params.tombstones[pl.id] ?? 0) > ts) continue;
    map.set(pl.id, pl);
  }

  for (const r of params.remotePlaylists) {
    if (!r?.id) continue;
    const rTs = r.updatedAt ?? r.createdAt ?? 0;
    if ((params.tombstones[r.id] ?? 0) > rTs) continue;
    const existing = map.get(r.id);
    if (!existing) {
      map.set(r.id, {
        id: r.id,
        name: r.name,
        description: r.description,
        accentColor: r.accentColor,
        documentIds: Array.isArray(r.documentIds) ? r.documentIds : [],
        createdAt: r.createdAt || Date.now(),
        updatedAt: rTs,
      });
      continue;
    }
    const lTs = existing.updatedAt ?? existing.createdAt ?? 0;
    const remoteWins = rTs > lTs;
    const mergedDocIds = Array.from(
      new Set(
        remoteWins
          ? [...(r.documentIds ?? []), ...existing.documentIds]
          : [...existing.documentIds, ...(r.documentIds ?? [])]
      )
    );
    map.set(r.id, {
      id: existing.id,
      name: remoteWins ? r.name : existing.name,
      description: remoteWins ? r.description : existing.description,
      accentColor: remoteWins ? r.accentColor : existing.accentColor,
      documentIds: mergedDocIds,
      createdAt: Math.min(existing.createdAt, r.createdAt || existing.createdAt),
      updatedAt: Math.max(lTs, rTs),
    });
  }

  return Array.from(map.values());
}

function mergeHighlights(params: {
  localHighlights: HighlightNote[];
  remoteHighlights: NonNullable<LumaProfileJson['highlights']>;
  tombstones: Record<string, number>;
}): HighlightNote[] {
  const map = new Map<string, HighlightNote>();
  for (const h of [...params.remoteHighlights, ...params.localHighlights]) {
    if (!h?.id) continue;
    const ts = h.updatedAt ?? h.createdAt ?? 0;
    if ((params.tombstones[h.id] ?? 0) > ts) continue;
    const prev = map.get(h.id);
    const prevTs = prev ? prev.updatedAt ?? prev.createdAt ?? 0 : -1;
    if (!prev || ts >= prevTs) {
      map.set(h.id, h);
    }
  }
  return Array.from(map.values()).sort((a, b) => b.createdAt - a.createdAt);
}

function mergeBookmarks(params: {
  localBookmarks: BookmarkItem[];
  remoteBookmarks: NonNullable<LumaProfileJson['bookmarks']>;
  tombstones: Record<string, number>;
}): BookmarkItem[] {
  const map = new Map<string, BookmarkItem>();
  for (const b of [...params.remoteBookmarks, ...params.localBookmarks]) {
    if (!b?.id) continue;
    const ts = b.updatedAt ?? b.createdAt ?? 0;
    if ((params.tombstones[b.id] ?? 0) > ts) continue;
    const prev = map.get(b.id);
    const prevTs = prev ? prev.updatedAt ?? prev.createdAt ?? 0 : -1;
    if (!prev || ts >= prevTs) {
      map.set(b.id, b);
    }
  }
  return Array.from(map.values()).sort((a, b) => b.createdAt - a.createdAt);
}

function parseLumaNotebookBundle(raw: unknown): LumaNotebook | null {
  if (!raw || typeof raw !== 'object') return null;
  if ('notebook' in raw && raw.notebook && typeof raw.notebook === 'object') {
    const nb = raw.notebook as LumaNotebook;
    if (Array.isArray(nb.pages)) return nb;
  }
  if ('pages' in raw && Array.isArray((raw as LumaNotebook).pages)) {
    return raw as LumaNotebook;
  }
  return null;
}

function serializeDocumentForProfile(doc: LumaDocument): SyncedDocumentRecord {
  const isHeavyOrBinary = Boolean(doc.pdfDataUrl || doc.driveFileId);
  let inlineChapters: unknown[] | undefined;
  if (!isHeavyOrBinary && doc.chapters.length > 0) {
    try {
      const encoded = JSON.stringify(doc.chapters);
      if (encoded.length <= MAX_INLINE_CHAPTERS_CHARS) {
        inlineChapters = doc.chapters;
      }
    } catch {
      // skip inline if serialization fails
    }
  }

  return {
    id: doc.id,
    title: doc.title,
    author: doc.author,
    format: doc.format,
    badgeTag: doc.badgeTag,
    coverColor: doc.coverColor,
    coverAccent: doc.coverAccent,
    genre: doc.genre,
    year: doc.year,
    synopsis: doc.synopsis,
    totalWords: doc.totalWords,
    currentUnit: doc.currentUnit,
    progressPercent: doc.progressPercent,
    pinned: Boolean(doc.pinned),
    pinnedUpdatedAt: doc.pinnedUpdatedAt ?? getDocUpdatedAt(doc),
    lastOpenedAt: doc.lastOpenedAt,
    addedAt: doc.addedAt,
    updatedAt: getDocUpdatedAt(doc),
    pdfPageCount: doc.pdfPageCount,
    driveFileId: doc.driveFileId,
    driveSourceId: doc.driveSourceId,
    driveModifiedTime: doc.driveModifiedTime,
    driveMimeType: doc.driveMimeType,
    fileSizeBytes: doc.fileSizeBytes,
    annotationsByUnit: doc.annotationsByUnit,
    stickyNotesByUnit: doc.stickyNotesByUnit,
    ...(inlineChapters ? { inlineChapters } : {}),
  };
}

function serializeNotebookMetaForProfile(nb: LumaNotebook): SyncedNotebookMetaRecord {
  return {
    id: nb.id,
    title: nb.title,
    subtitle: nb.subtitle,
    coverColor: nb.coverColor,
    pageSize: nb.pageSize,
    pinned: Boolean(nb.pinned),
    pinnedUpdatedAt: nb.pinnedUpdatedAt ?? nb.updatedAt,
    updatedAt: nb.updatedAt,
    activePageIndex: nb.activePageIndex,
    pageCount: nb.pages.length,
    driveFileId: nb.driveFileId,
    driveSourceId: nb.driveSourceId,
    driveModifiedTime: nb.driveModifiedTime,
  };
}

function serializePreferencesForProfile(prefs: WorkspacePreferences): Record<string, unknown> {
  // Exclude pure local layout dimensions (`sidebarWidth`, `sidebarCollapsed`) from overwriting across phone & PC
  const { sidebarCollapsed: _sc, sidebarWidth: _sw, ...rest } = prefs;
  return rest;
}

export interface LumaProfileSyncResult {
  workspaceIds: LumaDriveWorkspaceIds;
  mergedWorkspacePatch: Partial<LumaWorkspaceState>;
  syncedAt: number;
  profileFileId: string;
}

async function runFullProfileSyncInternal(params: {
  ids: LumaDriveWorkspaceIds;
  workspace: LumaWorkspaceState;
  rawImportedFiles?: Map<string, File>;
}): Promise<LumaProfileSyncResult> {
  const { ids, workspace } = params;
  const authSession = getAuthSession();
  const accountEmail = authSession.user?.email || ids.accountEmail;

  console.info('[Luma Sync] 1. Actualizando actividad del dispositivo actual...');
  touchCurrentDeviceActivity();

  // Locate luma-profile.json in LUMA/ (fallback read in appDataFolder if older setup used it)
  let profileFileId = ids.profileFileId;
  let profileWebViewLink = ids.profileWebViewLink;
  if (!profileFileId) {
    const found =
      (await findDriveItem({
        parentId: ids.rootFolderId,
        name: 'luma-profile.json',
        appPropertyRole: 'profile',
      })) ??
      (await findDriveItem({
        name: 'luma-profile.json',
        appPropertyRole: 'profile',
        space: 'appDataFolder',
      }));
    if (found) {
      profileFileId = found.id;
      profileWebViewLink = found.webViewLink;
    }
  }

  // CRITICAL: Download remote luma-profile.json FIRST before writing anything!
  let remoteProfile: LumaProfileJson | null = null;
  if (profileFileId) {
    console.info('[Luma Sync] 2. Descargando luma-profile.json desde Google Drive antes de escribir...', {
      profileFileId,
    });
    const meta = await getDriveFileMetadata(profileFileId);
    if (meta && meta.size > 0) {
      remoteProfile = await downloadDriveFileJson<LumaProfileJson>(profileFileId);
      if (!remoteProfile) {
        throw new Error(
          'No se pudo leer luma-profile.json desde Drive. Se canceló la escritura para evitar sobrescribir tus datos.'
        );
      }
      console.info('[Luma Sync] Perfil remoto descargado:', {
        devices: remoteProfile.devices?.length ?? 0,
        docs: remoteProfile.documents?.length ?? 0,
        notebooks: remoteProfile.notebooks?.length ?? 0,
      });
    }
  } else {
    console.info('[Luma Sync] 2. No existe luma-profile.json previo; se creará tras fusionar datos locales.');
  }

  // Merge identity & devices into AuthCore
  if (remoteProfile) {
    applyRemoteProfileToAuth(remoteProfile);
  }

  const tombstones = mergeTombstones(loadSyncTombstones(), remoteProfile?.tombstones);
  saveSyncTombstones(tombstones);

  // Merge preferences (themes & app configuration)
  let mergedPrefs = workspace.prefs;
  const localPrefsTs = getLocalPrefsUpdatedAt();
  const remotePrefsTs =
    remoteProfile?.preferencesUpdatedAt ||
    Date.parse(remoteProfile?.preferencesSnapshot?.updatedAt || '') ||
    0;

  if (remoteProfile?.preferences && (localPrefsTs === 0 || remotePrefsTs > localPrefsTs + 1000)) {
    const safeRemote = { ...remoteProfile.preferences } as Partial<WorkspacePreferences>;
    delete safeRemote.sidebarCollapsed;
    delete safeRemote.sidebarWidth;
    mergedPrefs = {
      ...workspace.prefs,
      ...safeRemote,
      dictionarySources:
        Array.isArray(safeRemote.dictionarySources) && safeRemote.dictionarySources.length > 0
          ? safeRemote.dictionarySources
          : workspace.prefs.dictionarySources,
    };
    markLocalPrefsUpdated(remotePrefsTs || Date.now());
  }

  // Merge Documents, Playlists, Highlights, Bookmarks
  console.info('[Luma Sync] 3. Fusionando libros, progreso, marcadores, notas y sagas por updatedAt...');
  let mergedDocuments = mergeDocuments({
    localDocs: workspace.documents,
    remoteDocs: Array.isArray(remoteProfile?.documents) ? remoteProfile!.documents : [],
    tombstones: tombstones.documents ?? {},
  });

  const mergedPlaylists = mergePlaylists({
    localPlaylists: workspace.playlists,
    remotePlaylists: Array.isArray(remoteProfile?.playlists) ? remoteProfile!.playlists : [],
    tombstones: tombstones.playlists ?? {},
  });

  const mergedHighlights = mergeHighlights({
    localHighlights: workspace.highlights,
    remoteHighlights: Array.isArray(remoteProfile?.highlights) ? remoteProfile!.highlights : [],
    tombstones: tombstones.highlights ?? {},
  });

  const mergedBookmarks = mergeBookmarks({
    localBookmarks: workspace.bookmarks,
    remoteBookmarks: Array.isArray(remoteProfile?.bookmarks) ? remoteProfile!.bookmarks : [],
    tombstones: tombstones.bookmarks ?? {},
  });

  // Upload heavy / binary / newly imported books individually to LUMA/Libros/
  console.info('[Luma Sync] 4. Verificando archivos grandes y cuadernos individuales en Drive...');
  const finalDocs: LumaDocument[] = [];
  for (const doc of mergedDocuments) {
    const rawFile = params.rawImportedFiles?.get(doc.id);
    const hasBinaryPdf = Boolean(doc.pdfDataUrl?.startsWith('data:'));
    const isUntouchedSeed = SEED_IDS.has(doc.id) && getDocUpdatedAt(doc) <= SEED_BASELINE_MAX_TS;

    let shouldUploadBookFile = false;
    let uploadBlob: Blob | null = null;
    let uploadName = sanitizeDriveFileName(doc.title, '.luma-doc.json');
    let uploadMime = 'application/json';

    if (!doc.driveFileId && !isUntouchedSeed) {
      if (rawFile) {
        shouldUploadBookFile = true;
        uploadBlob = rawFile;
        uploadName = rawFile.name;
        uploadMime = rawFile.type || 'application/octet-stream';
      } else if (hasBinaryPdf && doc.pdfDataUrl) {
        const blob = dataUrlToBlob(doc.pdfDataUrl);
        if (blob) {
          shouldUploadBookFile = true;
          uploadBlob = blob;
          uploadName = sanitizeDriveFileName(doc.title, '.pdf');
          uploadMime = 'application/pdf';
        }
      } else {
        const bundleJson = JSON.stringify({ format: 'luma-document-v1', document: doc });
        if (bundleJson.length > MAX_INLINE_CHAPTERS_CHARS || doc.format !== 'TXT') {
          shouldUploadBookFile = true;
          uploadBlob = new Blob([bundleJson], { type: 'application/json' });
          uploadName = sanitizeDriveFileName(doc.title, '.luma-doc.json');
          uploadMime = 'application/json';
        }
      }
    }

    if (shouldUploadBookFile && uploadBlob) {
      try {
        const existingInLibros = await findDriveItem({
          parentId: ids.librosFolderId,
          name: uploadName,
        });
        if (existingInLibros) {
          finalDocs.push({
            ...doc,
            driveFileId: existingInLibros.id,
            driveSourceId: LUMA_LIBROS_SOURCE_ID,
            driveModifiedTime: existingInLibros.modifiedTime ?? doc.driveModifiedTime,
            driveMimeType: uploadMime,
            syncState: 'synced',
          });
          continue;
        }

        const uploaded = await uploadFileResumable({
          parentFolderId: ids.librosFolderId,
          fileName: uploadName,
          mimeType: uploadMime,
          content: uploadBlob,
          appProperties: { lumaApp: '1', lumaDocId: doc.id },
        });
        console.info('[Luma Sync] Libro pesado subido a LUMA/Libros:', {
          title: doc.title,
          fileId: uploaded.id,
          size: uploaded.size,
        });
        finalDocs.push({
          ...doc,
          driveFileId: uploaded.id,
          driveSourceId: LUMA_LIBROS_SOURCE_ID,
          driveModifiedTime: uploaded.modifiedTime,
          driveMimeType: uploadMime,
          fileSizeBytes: uploaded.size,
          syncState: 'synced',
        });
        continue;
      } catch (err) {
        console.warn('[Luma Sync] No se pudo subir archivo de libro aún (se reintentará):', doc.title, err);
        finalDocs.push({ ...doc, syncState: 'pending' });
        continue;
      }
    }

    finalDocs.push(doc);
  }
  mergedDocuments = finalDocs;

  // Merge & sync Notebooks (.luma.json inside LUMA/Cuadernos/)
  const nbTombstones = tombstones.notebooks ?? {};
  const nbMap = new Map<string, LumaNotebook>();
  const driveIdToNbId = new Map<string, string>();
  for (const nb of workspace.notebooks) {
    if ((nbTombstones[nb.id] ?? 0) > nb.updatedAt) continue;
    nbMap.set(nb.id, nb);
    if (nb.driveFileId) driveIdToNbId.set(nb.driveFileId, nb.id);
  }

  const remoteNbMetaList = Array.isArray(remoteProfile?.notebooks) ? remoteProfile!.notebooks : [];
  for (const rMeta of remoteNbMetaList) {
    if (!rMeta?.id) continue;
    if ((nbTombstones[rMeta.id] ?? 0) > rMeta.updatedAt) continue;

    const existingId =
      (nbMap.has(rMeta.id) ? rMeta.id : undefined) ??
      (rMeta.driveFileId ? driveIdToNbId.get(rMeta.driveFileId) : undefined);
    const localNb = existingId ? nbMap.get(existingId) : undefined;

    if (rMeta.driveFileId && (!localNb || rMeta.updatedAt > localNb.updatedAt + 1500)) {
      try {
        const downloaded = await downloadDriveFileJson<unknown>(rMeta.driveFileId);
        const parsedNb = parseLumaNotebookBundle(downloaded);
        if (parsedNb) {
          const syncedNb: LumaNotebook = {
            ...parsedNb,
            id: localNb?.id ?? parsedNb.id ?? rMeta.id,
            pinned:
              (rMeta.pinnedUpdatedAt ?? rMeta.updatedAt) >=
              (localNb?.pinnedUpdatedAt ?? localNb?.updatedAt ?? 0)
                ? Boolean(rMeta.pinned ?? parsedNb.pinned)
                : Boolean(localNb?.pinned),
            pinnedUpdatedAt: Math.max(
              rMeta.pinnedUpdatedAt ?? rMeta.updatedAt,
              localNb?.pinnedUpdatedAt ?? 0
            ),
            updatedAt: Math.max(rMeta.updatedAt, parsedNb.updatedAt || 0),
            driveFileId: rMeta.driveFileId,
            driveSourceId: LUMA_CUADERNOS_SOURCE_ID,
            driveModifiedTime: rMeta.driveModifiedTime,
            syncState: 'synced',
          };
          nbMap.set(syncedNb.id, syncedNb);
          driveIdToNbId.set(rMeta.driveFileId, syncedNb.id);
          void saveNotebookRecord(syncedNb);
          continue;
        }
      } catch (err) {
        console.warn('[Luma Sync] No se pudo descargar cuaderno remoto:', rMeta.title, err);
      }
    }

    if (localNb) {
      const localPinTs = localNb.pinnedUpdatedAt ?? localNb.updatedAt;
      const remotePinTs = rMeta.pinnedUpdatedAt ?? rMeta.updatedAt;
      nbMap.set(localNb.id, {
        ...localNb,
        driveFileId: localNb.driveFileId ?? rMeta.driveFileId,
        driveSourceId: localNb.driveSourceId ?? rMeta.driveSourceId,
        driveModifiedTime: rMeta.driveModifiedTime ?? localNb.driveModifiedTime,
        pinned: remotePinTs > localPinTs ? Boolean(rMeta.pinned) : Boolean(localNb.pinned),
        pinnedUpdatedAt: Math.max(localPinTs, remotePinTs),
      });
    }
  }

  // Upload dirty or newly created non-seed notebooks to LUMA/Cuadernos/
  const remoteNbById = new Map(remoteNbMetaList.map((n) => [n.id, n]));
  const finalNotebooks: LumaNotebook[] = [];
  for (const nb of nbMap.values()) {
    const isUntouchedSeed = SEED_IDS.has(nb.id) && nb.updatedAt <= SEED_BASELINE_MAX_TS;
    const remoteMeta = remoteNbById.get(nb.id);
    const localNewerThanRemote =
      !remoteMeta || nb.updatedAt > remoteMeta.updatedAt + 1500;
    const needsUpload =
      (!nb.driveFileId && !isUntouchedSeed) ||
      (Boolean(nb.driveFileId) && nb.syncState === 'pending' && localNewerThanRemote);

    if (needsUpload) {
      try {
        const fileName = sanitizeDriveFileName(nb.title, '.luma.json');
        let targetFileId = nb.driveFileId;
        if (!targetFileId) {
          const found = await findDriveItem({
            parentId: ids.cuadernosFolderId,
            name: fileName,
          });
          if (found) targetFileId = found.id;
        }
        const bundle = JSON.stringify(
          {
            format: 'luma-notebook-v1',
            version: 1,
            exportedAt: Date.now(),
            notebook: nb,
          },
          null,
          2
        );
        const uploaded = await uploadFileResumable({
          parentFolderId: ids.cuadernosFolderId,
          fileName,
          mimeType: 'application/json',
          content: bundle,
          existingFileId: targetFileId,
          appProperties: { lumaApp: '1', lumaNotebookId: nb.id },
        });
        const syncedNb: LumaNotebook = {
          ...nb,
          driveFileId: uploaded.id,
          driveSourceId: LUMA_CUADERNOS_SOURCE_ID,
          driveModifiedTime: uploaded.modifiedTime,
          syncState: 'synced',
        };
        void saveNotebookRecord(syncedNb);
        finalNotebooks.push(syncedNb);
        continue;
      } catch (err) {
        console.warn('[Luma Sync] No se pudo subir cuaderno aún:', nb.title, err);
        finalNotebooks.push({ ...nb, syncState: 'pending' });
        continue;
      }
    }
    finalNotebooks.push(nb);
  }
  finalNotebooks.sort((a, b) => b.updatedAt - a.updatedAt);

  // Build unified luma-profile.json and upload to LUMA/luma-profile.json
  const baseProfile = buildLumaProfileJson({
    id: ids.rootFolderId,
    name: 'LUMA',
  });
  const effectivePrefsTs = Math.max(localPrefsTs, remotePrefsTs, Date.now());
  const nextProfile: LumaProfileJson = {
    ...baseProfile,
    removedDevices: getRemovedDevices(),
    preferences: serializePreferencesForProfile(mergedPrefs),
    preferencesUpdatedAt: effectivePrefsTs,
    preferencesSnapshot: {
      theme: mergedPrefs.theme,
      readerFont: mergedPrefs.readerFont,
      fontSizePx: mergedPrefs.fontSizePx,
      updatedAt: new Date(effectivePrefsTs).toISOString(),
    },
    documents: mergedDocuments.map(serializeDocumentForProfile),
    notebooks: finalNotebooks.map(serializeNotebookMetaForProfile),
    playlists: mergedPlaylists.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      accentColor: p.accentColor,
      documentIds: p.documentIds,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt ?? p.createdAt,
    })),
    highlights: mergedHighlights.map((h) => ({
      id: h.id,
      documentId: h.documentId,
      chapterIndex: h.chapterIndex,
      quotedText: h.quotedText,
      noteText: h.noteText,
      color: h.color,
      createdAt: h.createdAt,
      updatedAt: h.updatedAt ?? h.createdAt,
    })),
    bookmarks: mergedBookmarks.map((b) => ({
      id: b.id,
      documentId: b.documentId,
      unitIndex: b.unitIndex,
      label: b.label,
      createdAt: b.createdAt,
      updatedAt: b.updatedAt ?? b.createdAt,
    })),
    tombstones,
  };

  console.info('[Luma Sync] 5. Guardando luma-profile.json unificado en Drive...', {
    devices: nextProfile.devices.length,
    documents: nextProfile.documents?.length ?? 0,
    notebooks: nextProfile.notebooks?.length ?? 0,
  });

  // Always write canonical profile inside LUMA/ folder (if legacy was in appDataFolder without a copy in LUMA/, create in LUMA/)
  const existingInRoot =
    profileFileId &&
    (await findDriveItem({
      parentId: ids.rootFolderId,
      name: 'luma-profile.json',
      appPropertyRole: 'profile',
    }));
  const uploadedProfile = await uploadFileResumable({
    parentFolderId: ids.rootFolderId,
    fileName: 'luma-profile.json',
    mimeType: 'application/json',
    content: JSON.stringify(nextProfile, null, 2),
    existingFileId: existingInRoot ? existingInRoot.id : undefined,
    appProperties: { lumaApp: '1', lumaRole: 'profile' },
  });

  const syncedAt = Date.now();
  saveLastSyncedAt(syncedAt);
  initialPullCompletedEmail = accountEmail.trim().toLowerCase();

  const updatedIds: LumaDriveWorkspaceIds = {
    ...ids,
    profileFileId: uploadedProfile.id,
    profileWebViewLink:
      uploadedProfile.webViewLink ||
      profileWebViewLink ||
      `https://drive.google.com/file/d/${encodeURIComponent(uploadedProfile.id)}/view`,
    lastSyncedAt: syncedAt,
  };
  saveLumaDriveWorkspaceIds(updatedIds);

  console.info('[Luma Sync] Sincronización completa exitosa.', {
    profileFileId: uploadedProfile.id,
    devices: nextProfile.devices.map((d) => d.name),
  });

  return {
    workspaceIds: updatedIds,
    mergedWorkspacePatch: {
      documents: mergedDocuments,
      notebooks: finalNotebooks,
      playlists: mergedPlaylists,
      highlights: mergedHighlights,
      bookmarks: mergedBookmarks,
      prefs: mergedPrefs,
    },
    syncedAt,
    profileFileId: uploadedProfile.id,
  };
}

export async function syncLumaProfileSession(params: {
  ids: LumaDriveWorkspaceIds;
  workspace: LumaWorkspaceState;
  rawImportedFiles?: Map<string, File>;
}): Promise<LumaProfileSyncResult> {
  if (activeSyncPromise) {
    return activeSyncPromise;
  }
  activeSyncPromise = runFullProfileSyncInternal(params).finally(() => {
    activeSyncPromise = null;
  });
  return activeSyncPromise;
}

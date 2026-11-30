/**
 * Tipos y esquemas JSON compartidos por el núcleo multiplataforma de Luma (PC y Móvil).
 * Todos los archivos en la nube viven únicamente en el Google Drive del propio usuario.
 */

export type StorageProvider = 'google' | 'microsoft' | 'terabox';

export type SyncButtonStatus =
  | 'disabled'
  | 'synced'
  | 'syncing'
  | 'pending'
  | 'offline'
  | 'error';

export type EntitlementPlan = 'beta_full' | 'free' | 'premium';

export interface CloudUser {
  id: string;
  email: string;
  name: string;
  displayName: string;
  avatarUrl?: string;
  googleAvatarUrl?: string;
  hasCustomAvatar?: boolean;
  avatarUpdatedAt?: string;
  provider: StorageProvider;
}

export interface DeviceRecord {
  id: string;
  name: string;
  platform: 'windows' | 'macos' | 'linux' | 'android' | 'ios' | 'web';
  appVersion: string;
  lastActiveAt: string; // ISO-8601
  lastActive?: string; // ISO-8601 alias
  isCurrent?: boolean;
}

export interface EntitlementInfo {
  plan: EntitlementPlan;
  isPremiumUnlocked: boolean;
  badgeLabel: string;
  expiresAt?: string | null;
  minVersion?: string;
  source: 'beta_stub' | 'remote_endpoint';
}

export interface EntitlementService {
  /**
   * Resuelve los permisos de interfaz del usuario actual.
   * NOTA: En cliente esto es únicamente informativo/UX; la verificación real
   * de pagos futuros se delegará a un endpoint seguro `{ plan, expira, min_version }`.
   */
  resolveEntitlement(user: CloudUser | null): Promise<EntitlementInfo>;
  getCachedEntitlement(user: CloudUser | null): EntitlementInfo;
}

export interface SyncedDocumentRecord {
  id: string;
  title: string;
  author: string;
  format: 'EPUB' | 'PDF' | 'DOCX' | 'PPTX' | 'TXT' | 'FB2';
  badgeTag: string;
  coverColor: string;
  coverAccent: string;
  genre: string;
  year: string;
  synopsis: string;
  totalWords: number;
  currentUnit: number;
  progressPercent: number;
  pinned?: boolean;
  pinnedUpdatedAt?: number;
  lastOpenedAt: number;
  addedAt: number;
  updatedAt: number;
  pdfPageCount?: number;
  driveFileId?: string;
  driveSourceId?: string;
  driveModifiedTime?: string;
  driveMimeType?: string;
  fileSizeBytes?: number;
  annotationsByUnit?: Record<number, unknown[]>;
  stickyNotesByUnit?: Record<number, unknown[]>;
  /** Only populated for lightweight non-binary text docs without a separate Drive file */
  inlineChapters?: unknown[];
}

export interface SyncedNotebookMetaRecord {
  id: string;
  title: string;
  subtitle: string;
  coverColor: string;
  pageSize: string;
  pinned?: boolean;
  pinnedUpdatedAt?: number;
  updatedAt: number;
  activePageIndex: number;
  pageCount: number;
  driveFileId?: string;
  driveSourceId?: string;
  driveModifiedTime?: string;
}

export interface LumaProfileTombstones {
  documents?: Record<string, number>;
  notebooks?: Record<string, number>;
  playlists?: Record<string, number>;
  highlights?: Record<string, number>;
  bookmarks?: Record<string, number>;
}

/**
 * Esquema de `/LUMA/luma-profile.json` almacenado en el Drive del usuario.
 * Se fusiona entre dispositivos por elemento usando `updatedAt` sin pisar datos.
 */
export interface LumaProfileJson {
  schemaVersion: 1;
  updatedAt: string; // ISO-8601
  displayName: string;
  displayNameUpdatedAt: string; // ISO-8601
  customAvatarDataUrl?: string;
  avatarUpdatedAt?: string;
  provider: StorageProvider;
  activeRootFolderId?: string;
  activeRootFolderName?: string;
  devices: DeviceRecord[];
  removedDevices?: Array<{ id: string; removedAt: string }>;
  preferences?: Record<string, unknown>;
  preferencesUpdatedAt?: number;
  preferencesSnapshot?: {
    theme?: string;
    readerFont?: string;
    fontSizePx?: number;
    updatedAt?: string;
  };
  documents?: SyncedDocumentRecord[];
  notebooks?: SyncedNotebookMetaRecord[];
  playlists?: Array<{
    id: string;
    name: string;
    description: string;
    accentColor: string;
    documentIds: string[];
    createdAt: number;
    updatedAt?: number;
  }>;
  highlights?: Array<{
    id: string;
    documentId: string;
    chapterIndex: number;
    quotedText: string;
    noteText: string;
    color: 'amber' | 'cobalt' | 'mint' | 'coral';
    createdAt: number;
    updatedAt?: number;
  }>;
  bookmarks?: Array<{
    id: string;
    documentId: string;
    unitIndex: number;
    label: string;
    createdAt: number;
    updatedAt?: number;
  }>;
  tombstones?: LumaProfileTombstones;
}

/**
 * Esquema de `/Luma/luma-index.json` almacenado en el Drive del usuario.
 * Permite listar la biblioteca completa al instante sin descargar cada archivo.
 */
export interface LumaIndexEntry {
  id: string;
  driveFileId: string;
  kind: 'book' | 'notebook' | 'document';
  title: string;
  author?: string;
  format: string;
  sizeBytes: number;
  updatedAt: string; // ISO-8601
  modifiedTime: string; // ISO-8601 de Drive
  seriesId?: string;
  progressPercent?: number;
  currentUnit?: number;
  coverThumbUrl?: string;
}

export interface LumaIndexJson {
  schemaVersion: 1;
  updatedAt: string;
  rootFolderId: string;
  items: LumaIndexEntry[];
}

/**
 * Esquema de `/Luma/series/{seriesId}.series.json` para agrupar sagas, manhwa o colecciones.
 */
export interface LumaSeriesManifest {
  schemaVersion: 1;
  id: string;
  title: string;
  description: string;
  accentColor: string;
  coverDriveFileId?: string;
  updatedAt: string;
  itemOrder: Array<{
    itemId: string;
    driveFileId?: string;
    order: number;
    label?: string;
  }>;
}

export interface AuthSessionState {
  /** true cuando el usuario ya completó o decidió omitir la pantalla de bienvenida */
  welcomeCompleted: boolean;
  /** true cuando el usuario eligió explícitamente "Omitir este paso (usar sin conexión)" */
  skippedOffline: boolean;
  /** true mientras Electron restaura silenciosamente la sesión guardada al abrir */
  restoring?: boolean;
  /** true cuando hay sesión activa en la nube */
  connected: boolean;
  /** Proveedor activo cuando connected === true */
  provider: StorageProvider | null;
  /** Datos del usuario autenticado */
  user: CloudUser | null;
  /** Identificador estable de este dispositivo */
  currentDeviceId: string;
  /** Dispositivos conocidos (máximo 5 en cuenta activa) */
  devices: DeviceRecord[];
  /** Estado del plan / entitlement actual */
  entitlement: EntitlementInfo;
  /** Fecha del último perfil sincronizado */
  profileUpdatedAt: string;
}

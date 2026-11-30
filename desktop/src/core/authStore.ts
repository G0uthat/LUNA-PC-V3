/**
 * Almacén reactivo compartido de Bienvenida, Cuenta, Dispositivos y Estado sin conexión.
 *
 * Principios clave:
 * - La app funciona 100% sin conexión y sin cuenta.
 * - Iniciar o cerrar sesión actualiza la interfaz en vivo SIN reiniciar la app.
 * - Ningún token OAuth se guarda en localStorage; los tokens viven únicamente en memoria.
 * - Los archivos locales del usuario jamás se eliminan al cerrar sesión (solo si el usuario
 *   confirma explícitamente "Desconectar y borrar datos locales").
 */

import { useEffect, useState } from 'react';
import { LUMA_CORE_CONFIG } from './config';
import { getEntitlementService } from './entitlementService';
import {
  AuthSessionState,
  CloudUser,
  DeviceRecord,
  LumaProfileJson,
  StorageProvider,
} from './types';

const ONBOARDING_KEY = 'luma_core_onboarding_v1';
const DEVICE_ID_KEY = 'luma_core_device_id_v1';
const PROFILE_META_KEY = 'luma_core_profile_meta_v1';

interface PersistedOnboarding {
  welcomeCompleted: boolean;
  skippedOffline: boolean;
}

interface RemovedDeviceRecord {
  id: string;
  removedAt: string;
}

interface PersistedProfileMeta {
  displayName?: string;
  hasCustomDisplayName?: boolean;
  displayNameUpdatedAt?: string;
  customAvatarDataUrl?: string;
  avatarUpdatedAt?: string;
  devices?: DeviceRecord[];
  removedDevices?: RemovedDeviceRecord[];
  lastKnownUser?: CloudUser | null;
}

function detectPlatform(): DeviceRecord['platform'] {
  if (typeof navigator === 'undefined') return 'web';
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes('android')) return 'android';
  if (ua.includes('iphone') || ua.includes('ipad') || ua.includes('ipod')) return 'ios';
  if (ua.includes('win')) return 'windows';
  if (ua.includes('mac')) return 'macos';
  if (ua.includes('linux')) return 'linux';
  return 'web';
}

function defaultDeviceLabel(platform: DeviceRecord['platform']): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent.toLowerCase() : '';
  switch (platform) {
    case 'windows':
      return 'PC Windows';
    case 'macos':
      return 'Mac';
    case 'linux':
      return 'PC Linux';
    case 'android':
      return ua.includes('tablet') || (!ua.includes('mobile') && ua.includes('android'))
        ? 'Tablet Android'
        : 'Celular Android';
    case 'ios':
      return ua.includes('ipad') ? 'iPad' : 'iPhone';
    default:
      return 'Navegador Web';
  }
}

function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing && existing.length >= 8) return existing;
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `dev_${crypto.randomUUID().slice(0, 12)}`
        : `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem(DEVICE_ID_KEY, generated);
    return generated;
  } catch {
    return `dev_session_${Date.now().toString(36)}`;
  }
}

function readOnboarding(): PersistedOnboarding {
  try {
    const raw = localStorage.getItem(ONBOARDING_KEY);
    if (!raw) return { welcomeCompleted: false, skippedOffline: false };
    const parsed = JSON.parse(raw) as Partial<PersistedOnboarding>;
    return {
      welcomeCompleted: Boolean(parsed.welcomeCompleted),
      skippedOffline: Boolean(parsed.skippedOffline),
    };
  } catch {
    return { welcomeCompleted: false, skippedOffline: false };
  }
}

function writeOnboarding(data: PersistedOnboarding): void {
  try {
    localStorage.setItem(ONBOARDING_KEY, JSON.stringify(data));
  } catch {
    // Ignorar en entornos de almacenamiento restringido
  }
}

function readProfileMeta(): PersistedProfileMeta {
  try {
    const raw = localStorage.getItem(PROFILE_META_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as PersistedProfileMeta;
  } catch {
    return {};
  }
}

function writeProfileMeta(meta: PersistedProfileMeta): void {
  try {
    localStorage.setItem(PROFILE_META_KEY, JSON.stringify(meta));
  } catch {
    // Ignorar en entornos restringido
  }
}

function normalizeDeviceRecord(d: DeviceRecord, currentDeviceId: string): DeviceRecord {
  const iso = d.lastActiveAt || d.lastActive || new Date().toISOString();
  return {
    id: d.id,
    name: d.name,
    platform: d.platform,
    appVersion: d.appVersion || LUMA_CORE_CONFIG.appVersion,
    lastActiveAt: iso,
    lastActive: iso,
    isCurrent: d.id === currentDeviceId,
  };
}

function createCurrentDeviceRecord(deviceId: string, existingName?: string): DeviceRecord {
  const platform = detectPlatform();
  const nowIso = new Date().toISOString();
  return {
    id: deviceId,
    name: existingName?.trim() || defaultDeviceLabel(platform),
    platform,
    appVersion: LUMA_CORE_CONFIG.appVersion,
    lastActiveAt: nowIso,
    lastActive: nowIso,
    isCurrent: true,
  };
}

function sanitizeDisplayName(input: string): string {
  return input.replace(/[<>]/g, '').trim().slice(0, 64);
}

function mergeDeviceLists(params: {
  localDevices: DeviceRecord[];
  remoteDevices: DeviceRecord[];
  removedDevices: RemovedDeviceRecord[];
  currentDeviceId: string;
}): DeviceRecord[] {
  const removedMap = new Map<string, number>();
  for (const r of params.removedDevices) {
    const ts = Date.parse(r.removedAt || '');
    if (!Number.isNaN(ts)) {
      const prev = removedMap.get(r.id) ?? 0;
      if (ts > prev) removedMap.set(r.id, ts);
    }
  }

  const deviceMap = new Map<string, DeviceRecord>();
  for (const raw of [...params.remoteDevices, ...params.localDevices]) {
    if (!raw || !raw.id) continue;
    const dev = normalizeDeviceRecord(raw, params.currentDeviceId);
    const activeTs = Date.parse(dev.lastActiveAt) || 0;
    const removedTs = removedMap.get(dev.id) ?? 0;
    // If device was explicitly removed after its last activity (and is not the current device), keep it removed
    if (dev.id !== params.currentDeviceId && removedTs > activeTs) {
      continue;
    }
    const prev = deviceMap.get(dev.id);
    const prevTs = prev ? Date.parse(prev.lastActiveAt) || 0 : -1;
    if (!prev || activeTs >= prevTs) {
      deviceMap.set(dev.id, dev);
    }
  }

  const current =
    deviceMap.get(params.currentDeviceId) ?? createCurrentDeviceRecord(params.currentDeviceId);
  const others = Array.from(deviceMap.values())
    .filter((d) => d.id !== params.currentDeviceId)
    .sort((a, b) => (Date.parse(b.lastActiveAt) || 0) - (Date.parse(a.lastActiveAt) || 0))
    .slice(0, Math.max(0, LUMA_CORE_CONFIG.maxConnectedDevices - 1));

  return [
    { ...current, isCurrent: true },
    ...others.map((d) => ({ ...d, isCurrent: false })),
  ];
}

function buildInitialState(): AuthSessionState {
  const deviceId = getOrCreateDeviceId();
  const onboarding = readOnboarding();
  const meta = readProfileMeta();

  const existingDevices = Array.isArray(meta.devices) ? meta.devices : [];
  const currentExisting = existingDevices.find((d) => d.id === deviceId);
  const currentDevice = createCurrentDeviceRecord(deviceId, currentExisting?.name);
  const devices: DeviceRecord[] = [
    currentDevice,
    ...existingDevices
      .filter((d) => d.id !== deviceId)
      .map((d) => normalizeDeviceRecord(d, deviceId)),
  ].slice(0, LUMA_CORE_CONFIG.maxConnectedDevices);

  const isDesktopSilentCapable =
    typeof window !== 'undefined' && Boolean(window.lumaDesktop?.silentRefreshGoogle);

  return {
    welcomeCompleted: onboarding.welcomeCompleted,
    skippedOffline: onboarding.skippedOffline,
    restoring: isDesktopSilentCapable,
    connected: false,
    provider: null,
    user: null,
    currentDeviceId: deviceId,
    devices,
    entitlement: getEntitlementService().getCachedEntitlement(null),
    profileUpdatedAt: meta.displayNameUpdatedAt ?? new Date(0).toISOString(),
  };
}

let state: AuthSessionState = buildInitialState();
const listeners = new Set<(next: AuthSessionState) => void>();

function emit(next: AuthSessionState): void {
  state = next;
  listeners.forEach((fn) => fn(next));
}

export function getAuthSession(): AuthSessionState {
  return state;
}

export function getRemovedDevices(): RemovedDeviceRecord[] {
  const meta = readProfileMeta();
  return Array.isArray(meta.removedDevices) ? meta.removedDevices : [];
}

export function setAuthRestoring(restoring: boolean): void {
  if (Boolean(state.restoring) === restoring) return;
  emit({ ...state, restoring });
}

export function subscribeAuthSession(listener: (next: AuthSessionState) => void): () => void {
  listeners.add(listener);
  listener(state);
  return () => {
    listeners.delete(listener);
  };
}

/** Hook React para suscribirse al estado global de cuenta y bienvenida */
export function useAuthCore(): AuthSessionState {
  const [snap, setSnap] = useState<AuthSessionState>(() => getAuthSession());
  useEffect(() => subscribeAuthSession(setSnap), []);
  return snap;
}

/** El usuario elige "Omitir este paso (usar sin conexión)" en el primer arranque */
export function completeWelcomeWithSkip(): void {
  writeOnboarding({ welcomeCompleted: true, skippedOffline: true });
  emit({
    ...state,
    welcomeCompleted: true,
    skippedOffline: true,
  });
}

/**
 * Sincroniza el núcleo con una sesión autenticada (por ejemplo tras OAuth de Google).
 * Actualiza el estado inmediatamente sin reiniciar la app y preserva archivos locales.
 */
export function connectAccountSession(params: {
  provider: StorageProvider;
  email: string;
  name: string;
  avatarUrl?: string;
}): void {
  const meta = readProfileMeta();
  const cleanName = sanitizeDisplayName(params.name) || params.email.split('@')[0] || 'Usuario Luma';
  const sameAccount =
    Boolean(meta.lastKnownUser?.email) &&
    meta.lastKnownUser?.email.toLowerCase() === params.email.toLowerCase();
  const keepCustomName =
    sameAccount &&
    Boolean(meta.hasCustomDisplayName) &&
    Boolean(sanitizeDisplayName(meta.displayName || ''));
  const resolvedDisplayName = keepCustomName
    ? sanitizeDisplayName(meta.displayName || '')
    : cleanName;

  const customAvatar =
    sameAccount && meta.customAvatarDataUrl?.startsWith('data:image/')
      ? meta.customAvatarDataUrl
      : undefined;
  const resolvedAvatarUrl = customAvatar || params.avatarUrl;
  const nowIso = new Date().toISOString();
  const initialNameTs = keepCustomName && meta.displayNameUpdatedAt
    ? meta.displayNameUpdatedAt
    : new Date(0).toISOString();

  const user: CloudUser = {
    id: `${params.provider}:${params.email.toLowerCase()}`,
    email: params.email,
    name: cleanName,
    displayName: resolvedDisplayName,
    avatarUrl: resolvedAvatarUrl,
    googleAvatarUrl: params.avatarUrl,
    hasCustomAvatar: Boolean(customAvatar),
    avatarUpdatedAt: meta.avatarUpdatedAt ?? new Date(0).toISOString(),
    provider: params.provider,
  };

  const currentExisting = state.devices.find((d) => d.id === state.currentDeviceId);
  const currentDevice = createCurrentDeviceRecord(state.currentDeviceId, currentExisting?.name);
  const nextDevices: DeviceRecord[] = [
    currentDevice,
    ...state.devices
      .filter((d) => d.id !== state.currentDeviceId)
      .map((d) => normalizeDeviceRecord(d, state.currentDeviceId)),
  ].slice(0, LUMA_CORE_CONFIG.maxConnectedDevices);

  // If this device was previously removed on another device, re-registering it now clears old tombstone
  const remainingRemoved = (meta.removedDevices ?? []).filter(
    (r) => r.id !== state.currentDeviceId
  );

  writeOnboarding({ welcomeCompleted: true, skippedOffline: false });
  writeProfileMeta({
    displayName: resolvedDisplayName,
    hasCustomDisplayName: keepCustomName,
    displayNameUpdatedAt: initialNameTs,
    customAvatarDataUrl: customAvatar,
    avatarUpdatedAt: meta.avatarUpdatedAt ?? new Date(0).toISOString(),
    devices: nextDevices,
    removedDevices: remainingRemoved,
    lastKnownUser: user,
  });

  console.info('[Luma Auth] Dispositivo actual registrado:', {
    id: currentDevice.id,
    name: currentDevice.name,
    platform: currentDevice.platform,
    lastActiveAt: currentDevice.lastActiveAt,
  });

  const entitlement = getEntitlementService().getCachedEntitlement(user);

  emit({
    ...state,
    welcomeCompleted: true,
    skippedOffline: false,
    restoring: false,
    connected: true,
    provider: params.provider,
    user,
    devices: nextDevices,
    entitlement,
    profileUpdatedAt: initialNameTs,
  });
}

/**
 * Actualiza lastActive del dispositivo actual (al abrir la app, volver al foco o cada pocos minutos).
 */
export function touchCurrentDeviceActivity(): DeviceRecord {
  const nowIso = new Date().toISOString();
  const nextDevices = state.devices.map((d) =>
    d.id === state.currentDeviceId
      ? {
          ...d,
          appVersion: LUMA_CORE_CONFIG.appVersion,
          lastActiveAt: nowIso,
          lastActive: nowIso,
          isCurrent: true,
        }
      : d
  );
  const hasCurrent = nextDevices.some((d) => d.id === state.currentDeviceId);
  const resolvedDevices = hasCurrent
    ? nextDevices
    : [createCurrentDeviceRecord(state.currentDeviceId), ...nextDevices].slice(
        0,
        LUMA_CORE_CONFIG.maxConnectedDevices
      );
  const meta = readProfileMeta();
  writeProfileMeta({ ...meta, devices: resolvedDevices });
  if (state.connected && typeof window !== 'undefined' && window.lumaDesktop?.touchOAuthSession) {
    void window.lumaDesktop.touchOAuthSession();
  }
  emit({ ...state, devices: resolvedDevices });
  return resolvedDevices.find((d) => d.id === state.currentDeviceId)!;
}

/**
 * Cierra la sesión en la nube y vuelve al modo sin conexión conservando
 * todos los libros, cuadernos y sagas locales del dispositivo.
 */
export function disconnectAccountSession(): void {
  writeOnboarding({ welcomeCompleted: true, skippedOffline: true });
  emit({
    ...state,
    welcomeCompleted: true,
    skippedOffline: true,
    restoring: false,
    connected: false,
    provider: null,
    user: null,
    entitlement: getEntitlementService().getCachedEntitlement(null),
  });
}

/**
 * Actualiza el nombre visible del perfil y registra timestamp para fusión multi-dispositivo.
 */
export function updateAccountDisplayName(newName: string): void {
  const clean = sanitizeDisplayName(newName);
  if (!clean) return;
  const nowIso = new Date().toISOString();
  const meta = readProfileMeta();
  const nextUser = state.user ? { ...state.user, displayName: clean } : null;
  writeProfileMeta({
    ...meta,
    displayName: clean,
    hasCustomDisplayName: true,
    displayNameUpdatedAt: nowIso,
    lastKnownUser: nextUser ?? meta.lastKnownUser,
  });
  emit({
    ...state,
    user: nextUser,
    profileUpdatedAt: nowIso,
  });
}

/**
 * Actualiza la foto de perfil personalizada de la cuenta (o restaura la de Google si es undefined).
 */
export function updateAccountAvatar(avatarDataUrl?: string): void {
  const clean =
    avatarDataUrl && avatarDataUrl.startsWith('data:image/') ? avatarDataUrl : undefined;
  const nowIso = new Date().toISOString();
  const meta = readProfileMeta();
  const nextAvatarUrl = clean ?? state.user?.googleAvatarUrl;
  const nextUser = state.user
    ? {
        ...state.user,
        avatarUrl: nextAvatarUrl,
        hasCustomAvatar: Boolean(clean),
        avatarUpdatedAt: nowIso,
      }
    : null;

  writeProfileMeta({
    ...meta,
    customAvatarDataUrl: clean,
    avatarUpdatedAt: nowIso,
    lastKnownUser: nextUser ?? meta.lastKnownUser,
  });

  emit({
    ...state,
    user: nextUser,
    profileUpdatedAt: nowIso,
  });
}

export function resetAccountAvatarToGoogle(): void {
  updateAccountAvatar(undefined);
}

/** Renombra un dispositivo conectado (por ejemplo "Laptop de estudio") */
export function renameConnectedDevice(deviceId: string, newName: string): void {
  const clean = sanitizeDisplayName(newName);
  if (!clean) return;
  const nowIso = new Date().toISOString();
  const nextDevices = state.devices.map((d) =>
    d.id === deviceId ? { ...d, name: clean, lastActiveAt: nowIso, lastActive: nowIso } : d
  );
  const meta = readProfileMeta();
  writeProfileMeta({ ...meta, devices: nextDevices });
  emit({ ...state, devices: nextDevices });
}

/** Elimina otro dispositivo de la lista de dispositivos conectados */
export function removeConnectedDevice(deviceId: string): void {
  if (deviceId === state.currentDeviceId) return;
  const nowIso = new Date().toISOString();
  const nextDevices = state.devices.filter((d) => d.id !== deviceId);
  const meta = readProfileMeta();
  const prevRemoved = Array.isArray(meta.removedDevices) ? meta.removedDevices : [];
  const nextRemoved = [
    ...prevRemoved.filter((r) => r.id !== deviceId),
    { id: deviceId, removedAt: nowIso },
  ].slice(-30);
  writeProfileMeta({ ...meta, devices: nextDevices, removedDevices: nextRemoved });
  emit({ ...state, devices: nextDevices });
}

/**
 * Fusiona los datos de identidad y dispositivos recibidos desde `luma-profile.json` en Drive
 * dentro del estado local SIN sobrescribir el dispositivo actual.
 */
export function applyRemoteProfileToAuth(remote: LumaProfileJson): {
  mergedDevices: DeviceRecord[];
  mergedRemovedDevices: RemovedDeviceRecord[];
} {
  const meta = readProfileMeta();
  const localRemoved = Array.isArray(meta.removedDevices) ? meta.removedDevices : [];
  const remoteRemoved = Array.isArray(remote.removedDevices) ? remote.removedDevices : [];

  const removedMap = new Map<string, string>();
  for (const r of [...remoteRemoved, ...localRemoved]) {
    if (!r?.id || !r.removedAt) continue;
    const prev = removedMap.get(r.id);
    if (!prev || Date.parse(r.removedAt) > Date.parse(prev)) {
      removedMap.set(r.id, r.removedAt);
    }
  }
  // Never keep current device in removedDevices once it is actively syncing
  removedMap.delete(state.currentDeviceId);

  const mergedRemovedDevices: RemovedDeviceRecord[] = Array.from(removedMap.entries()).map(
    ([id, removedAt]) => ({ id, removedAt })
  );

  const mergedDevices = mergeDeviceLists({
    localDevices: state.devices,
    remoteDevices: Array.isArray(remote.devices) ? remote.devices : [],
    removedDevices: mergedRemovedDevices,
    currentDeviceId: state.currentDeviceId,
  });

  const localNameTs = Date.parse(state.profileUpdatedAt || '0') || 0;
  const remoteNameTs = Date.parse(remote.displayNameUpdatedAt || remote.updatedAt || '0') || 0;
  const useRemoteName = Boolean(remote.displayName?.trim()) && remoteNameTs > localNameTs;
  const nextDisplayName = useRemoteName
    ? sanitizeDisplayName(remote.displayName)
    : state.user?.displayName || state.user?.name || 'Usuario Luma';
  const nextDisplayNameTs = useRemoteName
    ? remote.displayNameUpdatedAt || remote.updatedAt
    : state.profileUpdatedAt;

  const localAvatarTs = Date.parse(meta.avatarUpdatedAt || '0') || 0;
  const remoteAvatarTs = Date.parse(remote.avatarUpdatedAt || '0') || 0;
  const useRemoteAvatar = remoteAvatarTs > localAvatarTs;
  const nextCustomAvatar = useRemoteAvatar
    ? remote.customAvatarDataUrl?.startsWith('data:image/')
      ? remote.customAvatarDataUrl
      : undefined
    : meta.customAvatarDataUrl;
  const nextAvatarTs = useRemoteAvatar ? remote.avatarUpdatedAt : meta.avatarUpdatedAt;

  const nextUser: CloudUser | null = state.user
    ? {
        ...state.user,
        displayName: nextDisplayName,
        avatarUrl: nextCustomAvatar ?? state.user.googleAvatarUrl,
        hasCustomAvatar: Boolean(nextCustomAvatar),
        avatarUpdatedAt: nextAvatarTs ?? state.user.avatarUpdatedAt,
      }
    : null;

  writeProfileMeta({
    ...meta,
    displayName: nextDisplayName,
    hasCustomDisplayName: useRemoteName ? true : meta.hasCustomDisplayName,
    displayNameUpdatedAt: nextDisplayNameTs,
    customAvatarDataUrl: nextCustomAvatar,
    avatarUpdatedAt: nextAvatarTs,
    devices: mergedDevices,
    removedDevices: mergedRemovedDevices,
    lastKnownUser: nextUser ?? meta.lastKnownUser,
  });

  emit({
    ...state,
    user: nextUser,
    devices: mergedDevices,
    profileUpdatedAt: nextDisplayNameTs,
  });

  console.info('[Luma Auth] Dispositivos sincronizados con luma-profile.json:', {
    total: mergedDevices.length,
    devices: mergedDevices.map((d) => `${d.name} (${d.platform}${d.isCurrent ? ' · actual' : ''})`),
  });

  return { mergedDevices, mergedRemovedDevices };
}

/** Construye el archivo `luma-profile.json` base listo para combinar o subir a Drive */
export function buildLumaProfileJson(rootFolder?: { id: string; name: string }): LumaProfileJson {
  const nowIso = new Date().toISOString();
  const meta = readProfileMeta();
  return {
    schemaVersion: 1,
    updatedAt: nowIso,
    displayName: state.user?.displayName || state.user?.name || 'Usuario Luma',
    displayNameUpdatedAt: state.profileUpdatedAt || nowIso,
    customAvatarDataUrl: meta.customAvatarDataUrl,
    avatarUpdatedAt: meta.avatarUpdatedAt,
    provider: state.provider ?? 'google',
    activeRootFolderId: rootFolder?.id,
    activeRootFolderName: rootFolder?.name,
    devices: state.devices.slice(0, LUMA_CORE_CONFIG.maxConnectedDevices).map((d) => ({
      id: d.id,
      name: d.name,
      platform: d.platform,
      appVersion: d.appVersion,
      lastActiveAt: d.lastActiveAt,
      lastActive: d.lastActiveAt,
    })),
    removedDevices: getRemovedDevices(),
  };
}

/**
 * Fusiona dos `luma-profile.json` (local y remoto) por timestamp más reciente,
 * uniendo la lista de dispositivos sin perder entradas ni superar el límite de 5.
 */
export function mergeLumaProfiles(
  local: LumaProfileJson,
  remote: LumaProfileJson
): LumaProfileJson {
  const useRemoteName =
    Date.parse(remote.displayNameUpdatedAt || remote.updatedAt) >
    Date.parse(local.displayNameUpdatedAt || local.updatedAt);

  const removedDevices = [...(remote.removedDevices ?? []), ...(local.removedDevices ?? [])];
  const mergedDevices = mergeDeviceLists({
    localDevices: local.devices ?? [],
    remoteDevices: remote.devices ?? [],
    removedDevices,
    currentDeviceId: state.currentDeviceId,
  });

  return {
    ...remote,
    ...local,
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    displayName: useRemoteName ? remote.displayName : local.displayName,
    displayNameUpdatedAt: useRemoteName
      ? remote.displayNameUpdatedAt
      : local.displayNameUpdatedAt,
    provider: local.provider || remote.provider,
    activeRootFolderId: local.activeRootFolderId ?? remote.activeRootFolderId,
    activeRootFolderName: local.activeRootFolderName ?? remote.activeRootFolderName,
    devices: mergedDevices,
    removedDevices,
    preferencesSnapshot:
      Date.parse(remote.preferencesSnapshot?.updatedAt || '0') >
      Date.parse(local.preferencesSnapshot?.updatedAt || '0')
        ? remote.preferencesSnapshot
        : local.preferencesSnapshot,
  };
}

/** Limpia los metadatos del núcleo (usado por "Desconectar y borrar datos locales") */
export function resetCoreLocalMetadata(): void {
  try {
    localStorage.removeItem(PROFILE_META_KEY);
    writeOnboarding({ welcomeCompleted: true, skippedOffline: true });
  } catch {
    // Ignorar
  }
  const freshDevice = createCurrentDeviceRecord(state.currentDeviceId);
  emit({
    ...state,
    welcomeCompleted: true,
    skippedOffline: true,
    connected: false,
    provider: null,
    user: null,
    devices: [freshDevice],
    entitlement: getEntitlementService().getCachedEntitlement(null),
    profileUpdatedAt: new Date(0).toISOString(),
  });
}

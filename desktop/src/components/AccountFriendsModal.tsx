import React, { useCallback, useRef, useState } from 'react';
import {
  BookOpen,
  Camera,
  Check,
  Copy,
  RefreshCw,
  Send,
  Shield,
  Trash2,
  User,
  UserPlus,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { FriendPeer, UserProfile } from '../types';
import { FriendAvatar } from './FriendAvatar';
import {
  AvatarResolveResult,
  isSafeRemoteAvatarUrl,
  resizeImageFileToDataUrl,
} from '../utils/avatarCache';

export type AccountTabId = 'profile' | 'friends';

interface AccountFriendsModalProps {
  open: boolean;
  initialTab?: AccountTabId;
  profile: UserProfile;
  friends: FriendPeer[];
  currentBookTitle?: string;
  isCloudConnected?: boolean;
  isOnline?: boolean;
  onClose: () => void;
  onUpdateProfile: (patch: Partial<UserProfile>) => void;
  onAddFriend: (code: string, name: string, avatarUrl?: string) => void;
  onUpdateFriend: (peerCode: string, patch: Partial<FriendPeer>) => void;
  onSendMessage: (friendCode: string, text: string) => void;
  cloudAccountSection?: React.ReactNode;
}

export const AccountFriendsModal: React.FC<AccountFriendsModalProps> = ({
  open,
  initialTab = 'profile',
  profile,
  friends,
  currentBookTitle,
  isCloudConnected = false,
  isOnline = true,
  onClose,
  onUpdateProfile,
  onAddFriend,
  onUpdateFriend,
  onSendMessage,
  cloudAccountSection,
}) => {
  const [tab, setTab] = useState<AccountTabId>(initialTab);
  const [copiedCode, setCopiedCode] = useState(false);
  const [selectedFriendCode, setSelectedFriendCode] = useState<string>(
    friends[0]?.peerCode ?? ''
  );
  const [newFriendCode, setNewFriendCode] = useState('');
  const [newFriendName, setNewFriendName] = useState('');
  const [newFriendAvatarUrl, setNewFriendAvatarUrl] = useState('');
  const [friendUrlError, setFriendUrlError] = useState<string | null>(null);
  const [chatDraft, setChatDraft] = useState('');

  const [editingFriendAvatar, setEditingFriendAvatar] = useState(false);
  const [friendAvatarDraft, setFriendAvatarDraft] = useState('');
  const [friendRefreshNonce, setFriendRefreshNonce] = useState<Record<string, number>>({});
  const [friendAvatarStatuses, setFriendAvatarStatuses] = useState<
    Record<string, AvatarResolveResult>
  >({});
  const [localAvatarError, setLocalAvatarError] = useState<string | null>(null);

  const avatarInputRef = useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (open) {
      setTab(initialTab);
      setEditingFriendAvatar(false);
      setFriendUrlError(null);
      setLocalAvatarError(null);
    }
  }, [open, initialTab]);

  React.useEffect(() => {
    if (open && friends.length > 0 && !friends.some((f) => f.peerCode === selectedFriendCode)) {
      setSelectedFriendCode(friends[0].peerCode);
    }
  }, [open, friends, selectedFriendCode]);

  const handleAvatarStatus = useCallback((peerCode: string, res: AvatarResolveResult) => {
    setFriendAvatarStatuses((prev) => {
      const existing = prev[peerCode];
      if (
        existing &&
        existing.status === res.status &&
        existing.src === res.src
      ) {
        return prev;
      }
      return { ...prev, [peerCode]: res };
    });
  }, []);

  if (!open) return null;

  const selectedFriend = friends.find((f) => f.peerCode === selectedFriendCode) ?? friends[0];
  const selectedStatus = selectedFriend
    ? friendAvatarStatuses[selectedFriend.peerCode]
    : undefined;

  const handleCopyCode = () => {
    navigator.clipboard?.writeText(profile.peerCode).catch(() => undefined);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1800);
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLocalAvatarError(null);
    try {
      const dataUrl = await resizeImageFileToDataUrl(file, 256, 0.86);
      onUpdateProfile({ avatarDataUrl: dataUrl });
    } catch (err) {
      setLocalAvatarError(
        err instanceof Error ? err.message : 'No se pudo cargar la imagen seleccionada.'
      );
    }
  };

  const handleAddFriendSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const code = newFriendCode.trim().toUpperCase();
    const name = newFriendName.trim();
    const rawAvatar = newFriendAvatarUrl.trim();
    if (!code || !name) return;

    if (rawAvatar && !isSafeRemoteAvatarUrl(rawAvatar)) {
      setFriendUrlError('Ingresa una URL válida que empiece con https:// o http://');
      return;
    }

    setFriendUrlError(null);
    onAddFriend(code, name, rawAvatar || undefined);
    setSelectedFriendCode(code);
    setNewFriendCode('');
    setNewFriendName('');
    setNewFriendAvatarUrl('');
  };

  const handleSaveSelectedFriendAvatar = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFriend) return;
    const raw = friendAvatarDraft.trim();
    if (raw && !isSafeRemoteAvatarUrl(raw)) {
      setFriendUrlError('La URL de la foto debe comenzar con https:// o http://');
      return;
    }
    setFriendUrlError(null);
    onUpdateFriend(selectedFriend.peerCode, {
      avatarUrl: raw || undefined,
      avatarUpdatedAt: raw ? Date.now() : undefined,
    });
    if (raw) {
      setFriendRefreshNonce((prev) => ({
        ...prev,
        [selectedFriend.peerCode]: (prev[selectedFriend.peerCode] ?? 0) + 1,
      }));
    }
    setEditingFriendAvatar(false);
  };

  const handleRefreshSelectedFriendAvatar = () => {
    if (!selectedFriend || !isOnline || !selectedFriend.avatarUrl) return;
    onUpdateFriend(selectedFriend.peerCode, { avatarUpdatedAt: Date.now() });
    setFriendRefreshNonce((prev) => ({
      ...prev,
      [selectedFriend.peerCode]: (prev[selectedFriend.peerCode] ?? 0) + 1,
    }));
  };

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFriend || !chatDraft.trim()) return;
    onSendMessage(selectedFriend.peerCode, chatDraft.trim());
    setChatDraft('');
  };

  const initial = (profile.username.trim()[0] || 'L').toUpperCase();

  const renderFriendPhotoHint = () => {
    if (!selectedFriend?.avatarUrl) {
      return isOnline
        ? 'Sin foto remota vinculada'
        : 'Sin conexión · Sin foto en caché';
    }
    switch (selectedStatus?.status) {
      case 'offline_cached':
        return 'Sin conexión · Foto cargada desde caché';
      case 'offline_missing':
        return 'Sin conexión · Conéctate a internet para ver su foto';
      case 'fetched_updated':
      case 'cached_fresh':
        return 'Foto sincronizada y guardada en caché';
      case 'fetch_error_cached':
        return 'Sin acceso remoto ahora · Mostrando copia en caché';
      case 'fetch_error':
        return 'No se pudo cargar la foto remota';
      default:
        return isOnline ? 'Verificando foto...' : 'Modo sin conexión';
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4 luma-modal-backdrop"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[780px] max-h-[85vh] flex flex-col rounded-2xl border border-[var(--luma-border)] bg-[var(--luma-surface)] text-[var(--luma-ink)] shadow-2xl overflow-hidden luma-modal-pop"
      >
        <input
          ref={avatarInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          onChange={handleAvatarUpload}
          className="hidden"
        />

        {/* Header */}
        <div className="px-6 py-4 border-b border-[var(--luma-border)] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3">
            <div className="flex items-center p-1 rounded-lg bg-[var(--luma-surface-alt)]">
              <button
                type="button"
                onClick={() => setTab('profile')}
                className={`h-7 px-3 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  tab === 'profile'
                    ? 'bg-[var(--luma-surface)] text-[var(--luma-ink)] shadow-xs'
                    : 'text-[var(--luma-ink-muted)] hover:text-[var(--luma-ink)]'
                }`}
              >
                <User className="w-3.5 h-3.5" />
                Mi Cuenta
              </button>
              <button
                type="button"
                onClick={() => setTab('friends')}
                className={`h-7 px-3 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  tab === 'friends'
                    ? 'bg-[var(--luma-surface)] text-[var(--luma-ink)] shadow-xs'
                    : 'text-[var(--luma-ink-muted)] hover:text-[var(--luma-ink)]'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                Amigos ({friends.length})
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="h-8 w-8 rounded-lg flex items-center justify-center text-[var(--luma-ink-muted)] hover:text-[var(--luma-ink)] hover:bg-[var(--luma-surface-alt)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        {tab === 'profile' ? (
          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            {cloudAccountSection}

            {/* Unified friend code bar when signed in with Google (no duplicate avatar/name!), or full local profile editor when offline/guest */}
            {isCloudConnected ? (
              <div className="p-3.5 rounded-xl border border-[var(--luma-border)] bg-[var(--luma-bg)] flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2.5">
                  <span className="text-[var(--luma-ink-muted)]">Código de amigo:</span>
                  <span className="font-mono font-semibold text-[var(--luma-ink)]">
                    {profile.peerCode}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleCopyCode}
                  className="h-7 px-2.5 rounded-md border border-[var(--luma-border)] bg-[var(--luma-surface)] hover:bg-[var(--luma-surface-alt)] inline-flex items-center gap-1.5 text-xs font-medium"
                >
                  {copiedCode ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      Copiado
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copiar código
                    </>
                  )}
                </button>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-5 pb-5 border-b border-[var(--luma-border)]">
                <div className="flex flex-col items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => avatarInputRef.current?.click()}
                    title="Cambiar foto de perfil"
                    className="relative w-20 h-20 rounded-full overflow-hidden border-2 border-[var(--luma-accent)] bg-[var(--luma-accent-soft)] flex items-center justify-center group"
                  >
                    {profile.avatarDataUrl ? (
                      <img
                        src={profile.avatarDataUrl}
                        alt={profile.username}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="text-2xl font-bold text-[var(--luma-accent)]">{initial}</span>
                    )}
                    <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                      <Camera className="w-5 h-5" />
                    </div>
                  </button>
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => avatarInputRef.current?.click()}
                      className="font-semibold text-[var(--luma-accent)] hover:underline"
                    >
                      Cambiar foto
                    </button>
                    {profile.avatarDataUrl && (
                      <button
                        type="button"
                        onClick={() => onUpdateProfile({ avatarDataUrl: undefined })}
                        className="text-[var(--luma-ink-muted)] hover:text-red-500"
                        title="Quitar foto"
                      >
                        Quitar
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex-1 min-w-0 space-y-3 w-full">
                  <div>
                    <label className="block text-[11px] font-semibold text-[var(--luma-ink-muted)] mb-1">
                      Nombre de perfil local
                    </label>
                    <input
                      value={profile.username}
                      onChange={(e) => onUpdateProfile({ username: e.target.value })}
                      placeholder="Tu nombre en Luma"
                      className="w-full max-w-sm h-9 px-3 rounded-lg border border-[var(--luma-border)] bg-[var(--luma-bg)] text-sm font-medium outline-none focus:border-[var(--luma-accent)]"
                    />
                  </div>

                  {localAvatarError && (
                    <p className="text-[11px] text-red-600 dark:text-red-400">{localAvatarError}</p>
                  )}

                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <span className="text-[var(--luma-ink-muted)]">Código de amigo:</span>
                    <span className="font-mono font-semibold text-[var(--luma-ink)]">
                      {profile.peerCode}
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyCode}
                      className="h-7 px-2.5 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] inline-flex items-center gap-1.5 text-xs font-medium"
                    >
                      {copiedCode ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          Copiado
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copiar código
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {currentBookTitle && (
              <div className="p-3.5 rounded-xl border border-[var(--luma-border)] bg-[var(--luma-bg)] flex items-center gap-3 text-xs">
                <BookOpen className="w-4 h-4 text-[var(--luma-accent)] shrink-0" />
                <span>
                  Lectura reciente compartible: <strong>{currentBookTitle}</strong>
                </span>
              </div>
            )}

            {/* Privacy Controls */}
            <section className="space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-[var(--luma-ink-muted)]">
                <Shield className="w-3.5 h-3.5" />
                <span>
                  {isCloudConnected
                    ? 'Privacidad de lectura y amigos'
                    : 'Privacidad local (sin cuentas en la nube)'}
                </span>
              </div>

              <div className="rounded-xl border border-[var(--luma-border)] bg-[var(--luma-bg)] divide-y divide-[var(--luma-border)]">
                {(
                  [
                    {
                      key: 'showOnlineStatus',
                      title: 'Mostrar estado de conexión',
                      desc: 'Permite que tus amigos sepan cuando estás leyendo en Luma.',
                    },
                    {
                      key: 'shareReadingBook',
                      title: 'Compartir libro actual',
                      desc: 'Muestra el título y avance de tu lectura activa a tus amigos.',
                    },
                    {
                      key: 'allowFriendChat',
                      title: 'Permitir mensajes y recomendaciones',
                      desc: 'Recibe recomendaciones de libros y notas rápidas de amigos.',
                    },
                  ] as const
                ).map((item) => (
                  <label
                    key={item.key}
                    className="px-4 py-3 flex items-center justify-between gap-4 cursor-pointer"
                  >
                    <div>
                      <div className="text-xs font-semibold">{item.title}</div>
                      <div className="text-[11px] text-[var(--luma-ink-muted)] mt-0.5">
                        {item.desc}
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={profile.privacy[item.key]}
                      onChange={(e) =>
                        onUpdateProfile({
                          privacy: { ...profile.privacy, [item.key]: e.target.checked },
                        })
                      }
                      className="w-4 h-4 accent-[var(--luma-accent)]"
                    />
                  </label>
                ))}
              </div>
            </section>
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col sm:flex-row overflow-hidden">
            {/* Left Friends List + Add Friend */}
            <div className="sm:w-[275px] shrink-0 border-b sm:border-b-0 sm:border-r border-[var(--luma-border)] bg-[var(--luma-sidebar)] flex flex-col">
              <div className="px-3 py-2 border-b border-[var(--luma-border)] flex items-center justify-between text-[11px] text-[var(--luma-ink-muted)]">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  {isOnline ? (
                    <>
                      <Wifi className="w-3.5 h-3.5 text-emerald-500" />
                      En línea · Fotos sincronizables
                    </>
                  ) : (
                    <>
                      <WifiOff className="w-3.5 h-3.5 text-amber-500" />
                      Sin conexión · Usando caché
                    </>
                  )}
                </span>
              </div>

              <div className="flex-1 overflow-y-auto p-2.5 space-y-1">
                {friends.map((fr) => {
                  const active = selectedFriend?.peerCode === fr.peerCode;
                  return (
                    <button
                      key={fr.peerCode}
                      type="button"
                      onClick={() => {
                        setSelectedFriendCode(fr.peerCode);
                        setEditingFriendAvatar(false);
                        setFriendUrlError(null);
                      }}
                      className={`w-full p-2.5 rounded-xl text-left flex items-center gap-2.5 transition-colors ${
                        active
                          ? 'bg-[var(--luma-surface)] border border-[var(--luma-border)]'
                          : 'hover:bg-[var(--luma-surface-alt)] border border-transparent'
                      }`}
                    >
                      <FriendAvatar
                        peerCode={fr.peerCode}
                        displayName={fr.displayName}
                        accentColor={fr.accentColor}
                        remoteAvatarUrl={fr.avatarUrl}
                        avatarUpdatedAt={fr.avatarUpdatedAt}
                        isOnline={isOnline}
                        refreshNonce={friendRefreshNonce[fr.peerCode] ?? 0}
                        size="sm"
                        onStatusChange={(res) => handleAvatarStatus(fr.peerCode, res)}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold truncate">{fr.displayName}</div>
                        <div className="text-[11px] text-[var(--luma-ink-muted)] truncate">
                          {fr.readingBookTitle || fr.peerCode}
                        </div>
                        <div className="text-[10px] text-[var(--luma-ink-muted)] tabular-nums mt-0.5">
                          {fr.isOnline ? 'En línea' : 'Desconectado'} · {fr.readingProgressPct}%
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              <form
                onSubmit={handleAddFriendSubmit}
                className="p-3 border-t border-[var(--luma-border)] space-y-2 bg-[var(--luma-surface)]"
              >
                <div className="text-[11px] font-semibold text-[var(--luma-ink-muted)] flex items-center gap-1.5">
                  <UserPlus className="w-3.5 h-3.5 text-[var(--luma-accent)]" />
                  Añadir amigo por código
                </div>
                <input
                  value={newFriendName}
                  onChange={(e) => setNewFriendName(e.target.value)}
                  placeholder="Nombre del amigo"
                  className="w-full h-8 px-2.5 rounded-lg border border-[var(--luma-border)] bg-[var(--luma-bg)] text-xs outline-none"
                  required
                />
                <input
                  value={newFriendAvatarUrl}
                  onChange={(e) => setNewFriendAvatarUrl(e.target.value)}
                  placeholder="URL de foto (opcional, https://...)"
                  className="w-full h-8 px-2.5 rounded-lg border border-[var(--luma-border)] bg-[var(--luma-bg)] text-[11px] outline-none"
                />
                <div className="flex gap-1.5">
                  <input
                    value={newFriendCode}
                    onChange={(e) => setNewFriendCode(e.target.value)}
                    placeholder="LUMA-1234"
                    className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-[var(--luma-border)] bg-[var(--luma-bg)] text-xs font-mono outline-none"
                    required
                  />
                  <button
                    type="submit"
                    className="h-8 px-3 rounded-lg bg-[var(--luma-accent)] text-[var(--luma-on-accent)] text-xs font-semibold shrink-0"
                  >
                    Añadir
                  </button>
                </div>
              </form>
            </div>

            {/* Right Friend Activity & Messages */}
            <div className="flex-1 min-w-0 flex flex-col bg-[var(--luma-bg)]">
              {selectedFriend ? (
                <>
                  <div className="px-4 py-3 border-b border-[var(--luma-border)] bg-[var(--luma-surface)] space-y-2">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <FriendAvatar
                          peerCode={selectedFriend.peerCode}
                          displayName={selectedFriend.displayName}
                          accentColor={selectedFriend.accentColor}
                          remoteAvatarUrl={selectedFriend.avatarUrl}
                          avatarUpdatedAt={selectedFriend.avatarUpdatedAt}
                          isOnline={isOnline}
                          refreshNonce={friendRefreshNonce[selectedFriend.peerCode] ?? 0}
                          size="md"
                          onStatusChange={(res) =>
                            handleAvatarStatus(selectedFriend.peerCode, res)
                          }
                        />
                        <div className="min-w-0">
                          <div className="text-sm font-semibold truncate">
                            {selectedFriend.displayName}
                          </div>
                          <div className="text-[11px] text-[var(--luma-ink-muted)] truncate tabular-nums">
                            {selectedFriend.peerCode} · Leyendo {selectedFriend.readingBookTitle} (
                            {selectedFriend.readingProgressPct}%)
                          </div>
                          <div className="text-[10px] text-[var(--luma-ink-muted)] truncate">
                            {renderFriendPhotoHint()}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {selectedFriend.avatarUrl && (
                          <button
                            type="button"
                            disabled={!isOnline}
                            onClick={handleRefreshSelectedFriendAvatar}
                            title={
                              isOnline
                                ? 'Actualizar foto desde internet (reemplaza la anterior)'
                                : 'Necesitas conexión a internet para actualizar la foto'
                            }
                            className="h-7 px-2 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] text-[11px] font-medium inline-flex items-center gap-1 disabled:opacity-50"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>Actualizar</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setFriendAvatarDraft(selectedFriend.avatarUrl ?? '');
                            setFriendUrlError(null);
                            setEditingFriendAvatar((v) => !v);
                          }}
                          title="Configurar URL de foto del amigo"
                          className="h-7 px-2 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] text-[11px] font-medium inline-flex items-center gap-1"
                        >
                          <Camera className="w-3 h-3" />
                          <span>Foto</span>
                        </button>
                      </div>
                    </div>

                    {editingFriendAvatar && (
                      <form
                        onSubmit={handleSaveSelectedFriendAvatar}
                        className="pt-2 border-t border-[var(--luma-border)] flex flex-wrap items-center gap-1.5"
                      >
                        <input
                          type="url"
                          value={friendAvatarDraft}
                          onChange={(e) => setFriendAvatarDraft(e.target.value)}
                          placeholder="https://... (URL de foto de perfil)"
                          className="flex-1 min-w-[180px] h-7 px-2.5 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] text-xs outline-none"
                        />
                        <button
                          type="submit"
                          className="h-7 px-2.5 rounded-md bg-[var(--luma-accent)] text-[var(--luma-on-accent)] text-[11px] font-semibold"
                        >
                          Guardar
                        </button>
                        {selectedFriend.avatarUrl && (
                          <button
                            type="button"
                            onClick={() => {
                              onUpdateFriend(selectedFriend.peerCode, {
                                avatarUrl: undefined,
                                avatarUpdatedAt: undefined,
                              });
                              setFriendAvatarDraft('');
                              setEditingFriendAvatar(false);
                            }}
                            title="Quitar foto y borrar caché"
                            className="h-7 px-2 rounded-md border border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-500/10 text-[11px] inline-flex items-center gap-1"
                          >
                            <Trash2 className="w-3 h-3" />
                            Quitar
                          </button>
                        )}
                      </form>
                    )}

                    {friendUrlError && (
                      <p className="text-[11px] text-red-600 dark:text-red-400">
                        {friendUrlError}
                      </p>
                    )}
                  </div>

                  <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
                    {selectedFriend.messages.length === 0 ? (
                      <p className="text-xs text-[var(--luma-ink-muted)] text-center py-8">
                        Envía una recomendación de libro o un saludo a {selectedFriend.displayName}.
                      </p>
                    ) : (
                      selectedFriend.messages.map((m) => (
                        <div
                          key={m.id}
                          className={`flex ${m.isFromMe ? 'justify-end' : 'justify-start'}`}
                        >
                          <div
                            className={`max-w-[78%] px-3.5 py-2 rounded-xl text-xs leading-relaxed ${
                              m.isFromMe
                                ? 'bg-[var(--luma-accent)] text-[var(--luma-on-accent)]'
                                : 'bg-[var(--luma-surface)] border border-[var(--luma-border)] text-[var(--luma-ink)]'
                            }`}
                          >
                            {m.text}
                          </div>
                        </div>
                      ))
                    )}
                  </div>

                  <form
                    onSubmit={handleSendChat}
                    className="p-3 border-t border-[var(--luma-border)] bg-[var(--luma-surface)] flex items-center gap-2"
                  >
                    <input
                      value={chatDraft}
                      onChange={(e) => setChatDraft(e.target.value)}
                      placeholder={`Escribe un mensaje a ${selectedFriend.displayName}...`}
                      className="flex-1 h-9 px-3 rounded-lg border border-[var(--luma-border)] bg-[var(--luma-bg)] text-xs outline-none"
                    />
                    <button
                      type="submit"
                      className="h-9 px-3.5 rounded-lg bg-[var(--luma-accent)] text-[var(--luma-on-accent)] text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Enviar
                    </button>
                  </form>
                </>
              ) : (
                <div className="flex-1 flex items-center justify-center text-xs text-[var(--luma-ink-muted)]">
                  Selecciona o añade un amigo para conversar y compartir lecturas.
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

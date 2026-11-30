import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Clock,
  Cloud,
  CloudOff,
  RefreshCw,
} from 'lucide-react';
import { LUMA_CORE_CONFIG } from '../config';
import { SyncButtonStatus } from '../types';

export function formatRelativeSyncTime(ts?: number | null): string {
  if (!ts || ts <= 0) return 'Sincronizado';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return 'Sincronizado ahora';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `Sincronizado hace ${mins} min`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `Sincronizado hace ${hrs} h`;
  const days = Math.floor(hrs / 24);
  return `Sincronizado hace ${days} d`;
}

interface SyncStatusButtonProps {
  /** true cuando el usuario tiene sesión iniciada en la nube */
  connected: boolean;
  /** Estado actual de sincronización cuando connected === true */
  status: SyncButtonStatus;
  /** Cantidad de cambios pendientes por subir */
  pendingCount?: number;
  /** Timestamp de la última sincronización completada */
  lastSyncedAt?: number | null;
  /** Detalle legible cuando status === 'error' */
  errorMessage?: string | null;
  /** true cuando el token expiró y se renovará al sincronizar/tocar */
  tokenNeedsRenewal?: boolean;
  /** true mientras se restaura la sesión guardada al iniciar la app */
  restoring?: boolean;
  /** Variante compacta para barras de lectura o edición de cuadernos */
  compact?: boolean;
  /** Acción al pulsar el botón cuando SÍ hay sesión */
  onSyncNow: () => void;
  /** Acción directa al enlace "Mi cuenta" dentro del aviso cuando NO hay sesión */
  onOpenAccount: () => void;
}

/**
 * Botón unificado de Sincronización compartido entre la barra principal,
 * el lector de documentos y el estudio de cuadernos.
 */
export const SyncStatusButton: React.FC<SyncStatusButtonProps> = ({
  connected,
  status,
  pendingCount = 0,
  lastSyncedAt = null,
  errorMessage = null,
  tokenNeedsRenewal = false,
  restoring = false,
  compact = false,
  onSyncNow,
  onOpenAccount,
}) => {
  const [tipOpen, setTipOpen] = useState(false);
  const [, setTick] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!connected || !lastSyncedAt) return;
    const id = window.setInterval(() => setTick((n) => n + 1), 30_000);
    return () => window.clearInterval(id);
  }, [connected, lastSyncedAt]);

  useEffect(() => {
    if (!tipOpen) return;
    const onOutside = (e: MouseEvent | TouchEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setTipOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('touchstart', onOutside);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('touchstart', onOutside);
    };
  }, [tipOpen]);

  // RESTAURANDO SESIÓN AL INICIAR
  if (restoring && !connected) {
    return (
      <div
        title="Restaurando sesión guardada de Google..."
        className={`${
          compact ? 'h-7 px-2 text-[11px]' : 'h-10 md:h-9 px-3 text-xs'
        } rounded-lg border border-[var(--luma-border)] bg-[var(--luma-surface)] text-[var(--luma-ink-muted)] inline-flex items-center gap-1.5 font-semibold whitespace-nowrap select-none`}
      >
        <RefreshCw className="w-3.5 h-3.5 animate-spin text-[var(--luma-accent)] shrink-0" />
        <span className={compact ? 'hidden sm:inline' : ''}>
          {compact ? 'Restaurando...' : 'Restaurando sesión...'}
        </span>
      </div>
    );
  }

  // SIN SESIÓN: tenue/desactivado (sin X), tooltip al hover/tap con enlace a Mi cuenta
  if (!connected) {
    return (
      <div
        ref={wrapRef}
        className="relative inline-flex items-center"
        onMouseEnter={() => setTipOpen(true)}
        onMouseLeave={() => setTipOpen(false)}
      >
        <button
          type="button"
          aria-disabled="true"
          onClick={() => setTipOpen((v) => !v)}
          title={LUMA_CORE_CONFIG.copy.syncDisabledTooltip}
          className={`${
            compact ? 'h-7 px-2 text-[11px]' : 'h-10 md:h-9 px-3 text-xs'
          } rounded-lg border border-[var(--luma-border)] bg-[var(--luma-surface-alt)] text-[var(--luma-ink-muted)] opacity-55 cursor-not-allowed inline-flex items-center gap-1.5 font-semibold whitespace-nowrap transition-opacity select-none`}
        >
          <Cloud className="w-3.5 h-3.5 shrink-0" />
          <span className={compact ? 'hidden sm:inline' : ''}>Sincronizar ahora</span>
        </button>

        {tipOpen && (
          <div
            role="tooltip"
            className="absolute right-0 top-full mt-1.5 z-50 w-56 p-2.5 rounded-xl border border-[var(--luma-border)] bg-[var(--luma-surface)] text-[var(--luma-ink)] shadow-xl text-[11px] space-y-1.5 luma-dropdown-reveal"
          >
            <div className="font-medium text-[var(--luma-ink)]">
              {LUMA_CORE_CONFIG.copy.syncDisabledTooltip}
            </div>
            <button
              type="button"
              onClick={() => {
                setTipOpen(false);
                onOpenAccount();
              }}
              className="text-[11px] font-semibold text-[var(--luma-accent)] hover:underline inline-flex items-center gap-1"
            >
              <span>Ir a Mi cuenta →</span>
            </button>
          </div>
        )}
      </div>
    );
  }

  // CON SESIÓN: botón activo con icono y color de estado real
  const isSpinning = status === 'syncing';
  const isError = status === 'error';
  const isOffline = status === 'offline';
  const isPending = status === 'pending' || pendingCount > 0;

  let label = compact ? 'Sincronizado' : formatRelativeSyncTime(lastSyncedAt);
  let tooltip = `${formatRelativeSyncTime(lastSyncedAt)} · Clic para sincronizar ahora`;
  let icon = <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />;
  let toneClass =
    'border-[var(--luma-border)] bg-[var(--luma-surface)] text-[var(--luma-ink)] hover:bg-[var(--luma-surface-alt)]';

  if (isSpinning) {
    label = 'Sincronizando...';
    tooltip = 'Sincronizando perfil, libros, progreso y cuadernos con Google Drive...';
    icon = <RefreshCw className="w-3.5 h-3.5 animate-spin text-[var(--luma-accent)] shrink-0" />;
    toneClass =
      'border-[var(--luma-accent)]/40 bg-[var(--luma-accent-soft)] text-[var(--luma-accent)]';
  } else if (isError) {
    label = 'Error al sincronizar';
    tooltip = errorMessage
      ? `Error al sincronizar: ${errorMessage}`
      : 'Error al sincronizar con Google Drive. Clic para reintentar.';
    icon = <AlertCircle className="w-3.5 h-3.5 text-red-500 shrink-0" />;
    toneClass =
      'border-red-500/35 bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-500/15';
  } else if (isOffline) {
    label = 'Sin red (en cola)';
    tooltip = 'Sin conexión a internet. Los cambios se subirán automáticamente al volver la red.';
    icon = <CloudOff className="w-3.5 h-3.5 text-amber-500 shrink-0" />;
    toneClass =
      'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300';
  } else if (tokenNeedsRenewal) {
    label = 'Sincronizar ahora';
    tooltip = 'Tu token de Google Drive necesita renovarse. Clic para sincronizar y renovar.';
    icon = <RefreshCw className="w-3.5 h-3.5 text-amber-500 shrink-0" />;
    toneClass =
      'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/15';
  } else if (isPending) {
    label = pendingCount > 0 ? `Sincronizar (${pendingCount})` : 'Cambios pendientes';
    tooltip = 'Hay cambios locales pendientes. Clic para sincronizar ahora.';
    icon = <Clock className="w-3.5 h-3.5 text-amber-500 shrink-0" />;
    toneClass =
      'border-[var(--luma-accent)]/35 bg-[var(--luma-surface)] text-[var(--luma-ink)] hover:bg-[var(--luma-surface-alt)]';
  }

  return (
    <button
      type="button"
      onClick={onSyncNow}
      disabled={isSpinning}
      title={tooltip}
      className={`${
        compact ? 'h-7 px-2 text-[11px]' : 'h-10 md:h-9 px-3 text-xs'
      } rounded-lg border font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap luma-press disabled:opacity-75 ${toneClass}`}
    >
      {icon}
      <span className={compact ? 'hidden sm:inline' : ''}>{label}</span>
      {isPending && pendingCount > 0 && compact && (
        <span className="min-w-[16px] h-[16px] px-1 rounded-full bg-amber-500 text-white text-[10px] font-bold inline-flex items-center justify-center tabular-nums">
          {pendingCount}
        </span>
      )}
    </button>
  );
};

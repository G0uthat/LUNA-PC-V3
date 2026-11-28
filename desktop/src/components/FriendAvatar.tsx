import React, { useEffect, useState } from 'react';
import {
  AvatarResolveResult,
  isSafeAvatarSrc,
  resolveAvatarWithCache,
} from '../utils/avatarCache';

interface FriendAvatarProps {
  peerCode: string;
  displayName: string;
  accentColor: string;
  remoteAvatarUrl?: string;
  avatarUpdatedAt?: number;
  isOnline: boolean;
  refreshNonce?: number;
  size?: 'sm' | 'md' | 'lg';
  onStatusChange?: (result: AvatarResolveResult) => void;
}

const SIZE_CLASSES: Record<NonNullable<FriendAvatarProps['size']>, string> = {
  sm: 'w-9 h-9 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-14 h-14 text-base',
};

export const FriendAvatar: React.FC<FriendAvatarProps> = ({
  peerCode,
  displayName,
  accentColor,
  remoteAvatarUrl,
  avatarUpdatedAt,
  isOnline,
  refreshNonce = 0,
  size = 'sm',
  onStatusChange,
}) => {
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setImgFailed(false);

    void resolveAvatarWithCache({
      cacheKey: `friend:${peerCode.toUpperCase()}`,
      remoteUrl: remoteAvatarUrl,
      version: avatarUpdatedAt ?? 0,
      isOnline,
      forceRefresh: refreshNonce > 0,
    }).then((result) => {
      if (cancelled) return;
      setResolvedSrc(result.src);
      onStatusChange?.(result);
    });

    return () => {
      cancelled = true;
    };
  }, [peerCode, remoteAvatarUrl, avatarUpdatedAt, isOnline, refreshNonce, onStatusChange]);

  const initial = (displayName.trim()[0] || 'A').toUpperCase();
  const safeSrc = !imgFailed && isSafeAvatarSrc(resolvedSrc) ? resolvedSrc : null;

  return (
    <div
      className={`${SIZE_CLASSES[size]} rounded-full overflow-hidden text-white font-bold flex items-center justify-center shrink-0 border border-black/10`}
      style={{ backgroundColor: safeSrc ? 'transparent' : accentColor }}
    >
      {safeSrc ? (
        <img
          src={safeSrc}
          alt={displayName}
          className="w-full h-full object-cover"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
        />
      ) : (
        initial
      )}
    </div>
  );
};

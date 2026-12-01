import React, { useState } from 'react';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignStartVertical,
  ArrowDownToLine,
  ArrowUpToLine,
  Copy,
  FlipHorizontal,
  FlipVertical,
  ImagePlus,
  Lock,
  RotateCcw,
  SquareDashedMousePointer,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import { CanvasTool, ImageCanvasObject, LineStyleType } from '../types';

interface ImageFramePanelProps {
  selectedImage: ImageCanvasObject | null;
  selectedCount: number;
  pageWidth: number;
  pageHeight: number;
  margins: { top: number; bottom: number; left: number; right: number };
  tool: CanvasTool;
  onSelectMarqueeTool: () => void;
  onInsertImage: () => void;
  onReplaceImage: (id: string) => void;
  onUpdateImage: (id: string, patch: Partial<ImageCanvasObject>, recordUndo?: boolean) => void;
  onAlign: (alignment: 'left' | 'centerH' | 'right' | 'top' | 'middleV' | 'bottom') => void;
  onBringToFront: () => void;
  onSendToBack: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

export const ImageFramePanel: React.FC<ImageFramePanelProps> = ({
  selectedImage,
  selectedCount,
  pageWidth,
  pageHeight,
  margins,
  tool,
  onSelectMarqueeTool,
  onInsertImage,
  onReplaceImage,
  onUpdateImage,
  onAlign,
  onBringToFront,
  onSendToBack,
  onDuplicate,
  onDelete,
}) => {
  const [lockAspect, setLockAspect] = useState(true);

  if (!selectedImage) {
    return (
      <div className="space-y-4 text-xs">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--luma-border)]">
          <div className="flex items-center gap-2 font-bold text-[var(--luma-ink)] min-w-0">
            <SquareDashedMousePointer className="w-4 h-4 text-[var(--luma-accent)] shrink-0" />
            <span className="truncate">Marco · Selección y formato</span>
          </div>
        </div>

        <div className="p-3 rounded-lg border border-[var(--luma-border)] bg-[var(--luma-bg)] space-y-2">
          <p className="text-[11px] text-[var(--luma-ink-muted)] leading-relaxed">
            Arrastra un recuadro sobre la hoja para seleccionar únicamente los elementos que queden completamente dentro del área dibujada.
          </p>
          {selectedCount > 0 && (
            <div className="text-[11px] font-semibold text-[var(--luma-accent)] tabular-nums">
              {selectedCount} {selectedCount === 1 ? 'elemento seleccionado' : 'elementos seleccionados'}
            </div>
          )}
          <p className="text-[11px] text-[var(--luma-ink-muted)] leading-relaxed">
            Haz clic sobre cualquier imagen para ajustar aquí su tamaño, posición, rotación, recorte, opacidad y bordes.
          </p>
        </div>

        <div className="space-y-2">
          {tool !== 'marquee' && (
            <button
              type="button"
              onClick={onSelectMarqueeTool}
              className="w-full h-8 px-3 rounded-lg border border-[var(--luma-accent)] bg-[var(--luma-accent-soft)] text-[var(--luma-accent)] font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <SquareDashedMousePointer className="w-3.5 h-3.5" />
              <span>Activar herramienta Marco</span>
            </button>
          )}
          <button
            type="button"
            onClick={onInsertImage}
            className="w-full h-8 px-3 rounded-lg border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] font-medium flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <ImagePlus className="w-3.5 h-3.5 text-[var(--luma-accent)]" />
            <span>Insertar imagen</span>
          </button>
        </div>
      </div>
    );
  }

  const aspectRatio =
    selectedImage.naturalWidth && selectedImage.naturalHeight
      ? selectedImage.naturalWidth / Math.max(1, selectedImage.naturalHeight)
      : selectedImage.w / Math.max(1, selectedImage.h);

  const handleWidthChange = (nextW: number) => {
    const w = Math.max(20, Math.min(pageWidth * 2, Math.round(nextW || 20)));
    if (lockAspect) {
      const h = Math.max(20, Math.round(w / Math.max(0.05, aspectRatio)));
      onUpdateImage(selectedImage.id, { w, h }, true);
    } else {
      onUpdateImage(selectedImage.id, { w }, true);
    }
  };

  const handleHeightChange = (nextH: number) => {
    const h = Math.max(20, Math.min(pageHeight * 2, Math.round(nextH || 20)));
    if (lockAspect) {
      const w = Math.max(20, Math.round(h * Math.max(0.05, aspectRatio)));
      onUpdateImage(selectedImage.id, { w, h }, true);
    } else {
      onUpdateImage(selectedImage.id, { h }, true);
    }
  };

  const fitToMargins = () => {
    const maxW = Math.max(60, pageWidth - margins.left - margins.right);
    const maxH = Math.max(60, pageHeight - margins.top - margins.bottom);
    let w = maxW;
    let h = Math.round(w / Math.max(0.05, aspectRatio));
    if (h > maxH) {
      h = maxH;
      w = Math.round(h * aspectRatio);
    }
    onUpdateImage(
      selectedImage.id,
      {
        x: Math.round(margins.left + (maxW - w) / 2),
        y: Math.round(margins.top),
        w,
        h,
      },
      true
    );
  };

  const crop = selectedImage.crop ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const borderWidth = selectedImage.borderWidth ?? 0;
  const borderStyle = selectedImage.borderStyle ?? 'solid';
  const borderColor = selectedImage.borderColor ?? '#1A2233';

  return (
    <div className="space-y-3.5 text-xs">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--luma-border)]">
        <div className="flex items-center gap-2 font-bold text-[var(--luma-ink)] min-w-0">
          <SquareDashedMousePointer className="w-4 h-4 text-[var(--luma-accent)] shrink-0" />
          <span className="truncate">Imagen · {selectedImage.name || 'Marco'}</span>
        </div>
      </div>

      {/* Tamaño */}
      <div className="space-y-2 pb-2.5 border-b border-[var(--luma-border)]">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-[var(--luma-ink-muted)]">Tamaño (px)</span>
          <button
            type="button"
            onClick={() => setLockAspect((v) => !v)}
            title={lockAspect ? 'Proporción bloqueada' : 'Proporción libre'}
            className={`h-6 px-2 rounded border text-[10px] inline-flex items-center gap-1 whitespace-nowrap ${
              lockAspect
                ? 'border-[var(--luma-accent)] bg-[var(--luma-accent-soft)] text-[var(--luma-accent)] font-semibold'
                : 'border-[var(--luma-border)] bg-[var(--luma-bg)] text-[var(--luma-ink-muted)]'
            }`}
          >
            {lockAspect ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
            <span>{lockAspect ? 'Proporción' : 'Libre'}</span>
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <label className="space-y-1">
            <span className="text-[10px] text-[var(--luma-ink-muted)]">Ancho (W)</span>
            <input
              type="number"
              min={20}
              max={pageWidth * 2}
              value={Math.round(selectedImage.w)}
              onChange={(e) => handleWidthChange(Number(e.target.value))}
              className="w-full h-7 px-2 rounded border border-[var(--luma-border)] bg-[var(--luma-bg)] font-mono text-[11px] tabular-nums"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[10px] text-[var(--luma-ink-muted)]">Alto (H)</span>
            <input
              type="number"
              min={20}
              max={pageHeight * 2}
              value={Math.round(selectedImage.h)}
              onChange={(e) => handleHeightChange(Number(e.target.value))}
              className="w-full h-7 px-2 rounded border border-[var(--luma-border)] bg-[var(--luma-bg)] font-mono text-[11px] tabular-nums"
            />
          </label>
        </div>

        <button
          type="button"
          onClick={fitToMargins}
          className="w-full h-7 px-2 rounded border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] text-[11px] font-medium whitespace-nowrap"
        >
          Ajustar a márgenes
        </button>
      </div>

      {/* Posición */}
      <div className="space-y-2 pb-2.5 border-b border-[var(--luma-border)]">
        <div className="text-[11px] font-semibold text-[var(--luma-ink-muted)]">Posición (px)</div>
        <div className="grid grid-cols-2 gap-1.5">
          <label className="space-y-1">
            <span className="text-[10px] text-[var(--luma-ink-muted)]">X</span>
            <input
              type="number"
              value={Math.round(selectedImage.x)}
              onChange={(e) =>
                onUpdateImage(selectedImage.id, { x: Math.round(Number(e.target.value) || 0) }, true)
              }
              className="w-full h-7 px-2 rounded border border-[var(--luma-border)] bg-[var(--luma-bg)] font-mono text-[11px] tabular-nums"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[10px] text-[var(--luma-ink-muted)]">Y</span>
            <input
              type="number"
              value={Math.round(selectedImage.y)}
              onChange={(e) =>
                onUpdateImage(selectedImage.id, { y: Math.round(Number(e.target.value) || 0) }, true)
              }
              className="w-full h-7 px-2 rounded border border-[var(--luma-border)] bg-[var(--luma-bg)] font-mono text-[11px] tabular-nums"
            />
          </label>
        </div>

        <div className="grid grid-cols-6 gap-1">
          <button type="button" onClick={() => onAlign('left')} title="Alinear a la izquierda" className="h-7 rounded border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] flex items-center justify-center"><AlignStartVertical className="w-3.5 h-3.5" /></button>
          <button type="button" onClick={() => onAlign('centerH')} title="Centrar horizontalmente" className="h-7 rounded border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] flex items-center justify-center"><AlignCenterVertical className="w-3.5 h-3.5" /></button>
          <button type="button" onClick={() => onAlign('right')} title="Alinear a la derecha" className="h-7 rounded border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] flex items-center justify-center"><AlignEndVertical className="w-3.5 h-3.5" /></button>
          <button type="button" onClick={() => onAlign('top')} title="Alinear arriba" className="h-7 rounded border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] flex items-center justify-center"><AlignStartHorizontal className="w-3.5 h-3.5" /></button>
          <button type="button" onClick={() => onAlign('middleV')} title="Centrar verticalmente" className="h-7 rounded border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] flex items-center justify-center"><AlignCenterHorizontal className="w-3.5 h-3.5" /></button>
          <button type="button" onClick={() => onAlign('bottom')} title="Alinear abajo" className="h-7 rounded border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] flex items-center justify-center"><AlignEndHorizontal className="w-3.5 h-3.5" /></button>
        </div>
      </div>

      {/* Rotación y volteo */}
      <div className="space-y-2 pb-2.5 border-b border-[var(--luma-border)]">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-[var(--luma-ink-muted)]">Rotación y volteo</span>
          <div className="flex items-center gap-1">
            <input
              type="number"
              min={0}
              max={360}
              value={Math.round(selectedImage.rotation ?? 0)}
              onChange={(e) =>
                onUpdateImage(
                  selectedImage.id,
                  { rotation: ((Number(e.target.value) || 0) % 360 + 360) % 360 },
                  true
                )
              }
              aria-label="Ángulo de rotación"
              className="w-12 h-6 px-1 rounded border border-[var(--luma-border)] bg-[var(--luma-bg)] text-right font-mono text-[11px] tabular-nums"
            />
            <span className="text-[10px] text-[var(--luma-ink-muted)]">°</span>
          </div>
        </div>
        <input
          type="range"
          min={0}
          max={360}
          value={Math.round(selectedImage.rotation ?? 0)}
          onChange={(e) => onUpdateImage(selectedImage.id, { rotation: Number(e.target.value) })}
          aria-label="Deslizador de rotación"
          className="w-full accent-[var(--luma-accent)]"
        />
        <div className="grid grid-cols-5 gap-1">
          <button
            type="button"
            onClick={() =>
              onUpdateImage(
                selectedImage.id,
                { rotation: ((selectedImage.rotation ?? 0) + 270) % 360 },
                true
              )
            }
            className="h-7 rounded border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] font-mono text-[10px] tabular-nums"
          >
            -90°
          </button>
          <button
            type="button"
            onClick={() =>
              onUpdateImage(
                selectedImage.id,
                { rotation: ((selectedImage.rotation ?? 0) + 90) % 360 },
                true
              )
            }
            className="h-7 rounded border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] font-mono text-[10px] tabular-nums"
          >
            +90°
          </button>
          <button
            type="button"
            onClick={() => onUpdateImage(selectedImage.id, { rotation: 0 }, true)}
            title="Restablecer rotación a 0°"
            className="h-7 rounded border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] font-mono text-[10px] tabular-nums"
          >
            0°
          </button>
          <button
            type="button"
            onClick={() => onUpdateImage(selectedImage.id, { flipX: !selectedImage.flipX }, true)}
            title="Voltear horizontalmente"
            aria-label="Voltear horizontalmente"
            className={`h-7 rounded border flex items-center justify-center ${
              selectedImage.flipX
                ? 'border-[var(--luma-accent)] bg-[var(--luma-accent-soft)] text-[var(--luma-accent)]'
                : 'border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)]'
            }`}
          >
            <FlipHorizontal className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onUpdateImage(selectedImage.id, { flipY: !selectedImage.flipY }, true)}
            title="Voltear verticalmente"
            aria-label="Voltear verticalmente"
            className={`h-7 rounded border flex items-center justify-center ${
              selectedImage.flipY
                ? 'border-[var(--luma-accent)] bg-[var(--luma-accent-soft)] text-[var(--luma-accent)]'
                : 'border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)]'
            }`}
          >
            <FlipVertical className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Opacidad */}
      <div className="space-y-1.5 pb-2.5 border-b border-[var(--luma-border)]">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-[var(--luma-ink-muted)]">Opacidad</span>
          <span className="font-mono text-[11px] tabular-nums text-[var(--luma-ink-muted)]">
            {Math.round((selectedImage.opacity ?? 1) * 100)}%
          </span>
        </div>
        <input
          type="range"
          min={10}
          max={100}
          value={Math.round((selectedImage.opacity ?? 1) * 100)}
          onChange={(e) =>
            onUpdateImage(selectedImage.id, { opacity: Number(e.target.value) / 100 })
          }
          aria-label="Opacidad de imagen"
          className="w-full accent-[var(--luma-accent)]"
        />
      </div>

      {/* Recorte */}
      <div className="space-y-2 pb-2.5 border-b border-[var(--luma-border)]">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-[var(--luma-ink-muted)]">Recorte (%)</span>
          <button
            type="button"
            onClick={() =>
              onUpdateImage(
                selectedImage.id,
                { crop: { top: 0, right: 0, bottom: 0, left: 0 } },
                true
              )
            }
            className="text-[10px] text-[var(--luma-accent)] hover:underline inline-flex items-center gap-1 whitespace-nowrap"
          >
            <RotateCcw className="w-2.5 h-2.5" />
            <span>Restablecer</span>
          </button>
        </div>
        {(
          [
            { key: 'top', label: 'Arriba' },
            { key: 'bottom', label: 'Abajo' },
            { key: 'left', label: 'Izquierda' },
            { key: 'right', label: 'Derecha' },
          ] as const
        ).map((side) => (
          <div key={side.key} className="space-y-0.5">
            <div className="flex items-center justify-between text-[10px]">
              <span>{side.label}</span>
              <span className="font-mono tabular-nums text-[var(--luma-ink-muted)]">
                {crop[side.key]}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={45}
              value={crop[side.key]}
              onChange={(e) =>
                onUpdateImage(selectedImage.id, {
                  crop: { ...crop, [side.key]: Number(e.target.value) },
                })
              }
              className="w-full accent-[var(--luma-accent)]"
            />
          </div>
        ))}
      </div>

      {/* Bordes y esquinas */}
      <div className="space-y-2 pb-2.5 border-b border-[var(--luma-border)]">
        <div className="text-[11px] font-semibold text-[var(--luma-ink-muted)]">Bordes y esquinas</div>
        <div className="space-y-0.5">
          <div className="flex items-center justify-between text-[10px]">
            <span>Redondeo</span>
            <span className="font-mono tabular-nums text-[var(--luma-ink-muted)]">
              {selectedImage.borderRadius ?? 0}px
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={64}
            value={selectedImage.borderRadius ?? 0}
            onChange={(e) =>
              onUpdateImage(selectedImage.id, { borderRadius: Number(e.target.value) })
            }
            className="w-full accent-[var(--luma-accent)]"
          />
        </div>

        <div className="space-y-0.5">
          <div className="flex items-center justify-between text-[10px]">
            <span>Grosor de borde</span>
            <span className="font-mono tabular-nums text-[var(--luma-ink-muted)]">
              {borderWidth}px
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={24}
            value={borderWidth}
            onChange={(e) =>
              onUpdateImage(selectedImage.id, { borderWidth: Number(e.target.value) })
            }
            className="w-full accent-[var(--luma-accent)]"
          />
        </div>

        <div className="flex items-center justify-between gap-2">
          <select
            value={borderStyle}
            onChange={(e) =>
              onUpdateImage(
                selectedImage.id,
                { borderStyle: e.target.value as LineStyleType },
                true
              )
            }
            aria-label="Estilo de borde"
            className="flex-1 h-7 px-2 rounded border border-[var(--luma-border)] bg-[var(--luma-bg)] text-[11px]"
          >
            <option value="solid">Continua</option>
            <option value="dashed">Discontinua</option>
            <option value="dotted">Punteada</option>
          </select>
          <label className="flex items-center gap-1.5 h-7 px-2 rounded border border-[var(--luma-border)] bg-[var(--luma-bg)] cursor-pointer shrink-0">
            <input
              type="color"
              value={borderColor}
              onChange={(e) =>
                onUpdateImage(selectedImage.id, { borderColor: e.target.value }, true)
              }
              aria-label="Color del borde"
              className="w-4 h-4 rounded cursor-pointer border-0 bg-transparent p-0"
            />
            <span className="font-mono text-[10px] uppercase">{borderColor}</span>
          </label>
        </div>
      </div>

      {/* Orden y acciones */}
      <div className="space-y-1.5">
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={onBringToFront}
            className="h-7 px-2 rounded border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] flex items-center justify-center gap-1 text-[11px] whitespace-nowrap"
          >
            <ArrowUpToLine className="w-3 h-3" />
            <span>Al frente</span>
          </button>
          <button
            type="button"
            onClick={onSendToBack}
            className="h-7 px-2 rounded border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] flex items-center justify-center gap-1 text-[11px] whitespace-nowrap"
          >
            <ArrowDownToLine className="w-3 h-3" />
            <span>Atrás</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => onReplaceImage(selectedImage.id)}
          className="w-full h-8 px-2.5 rounded-lg border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] flex items-center justify-center gap-1.5 font-medium whitespace-nowrap"
        >
          <Upload className="w-3.5 h-3.5 text-[var(--luma-accent)]" />
          <span>Reemplazar imagen</span>
        </button>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={onDuplicate}
            className="h-7 px-2 rounded border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] flex items-center justify-center gap-1 text-[11px] whitespace-nowrap"
          >
            <Copy className="w-3 h-3" />
            <span>Duplicar</span>
          </button>
          <button
            type="button"
            onClick={onDelete}
            className="h-7 px-2 rounded border border-red-500/30 bg-[var(--luma-bg)] hover:bg-red-500/15 text-red-500 flex items-center justify-center gap-1 text-[11px] whitespace-nowrap"
          >
            <Trash2 className="w-3 h-3" />
            <span>Eliminar</span>
          </button>
        </div>
      </div>
    </div>
  );
};

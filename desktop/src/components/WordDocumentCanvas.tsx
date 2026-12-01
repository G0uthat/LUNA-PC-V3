import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ArrowUp,
  Bold,
  ClipboardPaste,
  Copy,
  Italic,
  Plus,
  Scissors,
  Table2,
  Trash2,
} from 'lucide-react';
import {
  LumaDocument,
  ParsedBlock,
  ParsedChapter,
  SlidePage,
  TextRun,
} from '../types';
import {
  getEffectivePageSetup,
  getPageDimensionsPx,
} from '../utils/documentEditorUtils';

interface WordDocumentCanvasProps {
  doc: LumaDocument;
  chapter: ParsedChapter | undefined;
  chapterIndex: number;
  totalChapters: number;
  activeSlide: SlidePage | undefined;
  slideIndex: number;
  isSlideMode: boolean;
  zoomPct: number;
  fontCss: string;
  baseFontSizePx: number;
  selectedBlockId: string | null;
  onSelectBlock: (blockId: string | null) => void;
  onSelectionRangeChange: (range: { start: number; end: number } | null) => void;
  onUpdateBlockText: (blockId: string, text: string) => void;
  onUpdateTableCell: (blockId: string, rowIdx: number, colIdx: number, text: string) => void;
  onUpdateImageAlt: (blockId: string, alt: string) => void;
  onMoveBlock: (blockId: string, dir: 'up' | 'down') => void;
  onDeleteBlock: (blockId: string) => void;
  onInsertBlockAfter: (afterBlockId: string, type?: ParsedBlock['type']) => void;
  onApplyRunStyle?: (blockId: string, patch: Partial<TextRun>) => void;
  onUpdateSlide: (patch: Partial<SlidePage>) => void;
  onSelectSlideIndex: (index: number) => void;
  onAddSlide: () => void;
}

export function renderRichRunsPreview(runs?: TextRun[], fallbackText?: string) {
  if (!runs || runs.length === 0) return fallbackText ?? '';
  return runs.map((r, i) => {
    let content: React.ReactNode = r.text;
    if (r.code) {
      content = (
        <code className="px-1 py-0.5 rounded bg-[var(--luma-surface-alt)] font-mono text-[0.9em]">
          {content}
        </code>
      );
    }
    if (r.bold) content = <strong>{content}</strong>;
    if (r.italic) content = <em>{content}</em>;
    if (r.underline) content = <span className="underline underline-offset-2">{content}</span>;
    if (r.strikethrough) content = <span className="line-through">{content}</span>;
    if (r.superscript) content = <sup>{content}</sup>;
    if (r.subscript) content = <sub>{content}</sub>;

    const style: React.CSSProperties = {};
    if (r.color) style.color = r.color;
    if (r.highlightColor) {
      style.backgroundColor = r.highlightColor;
      style.borderRadius = '2px';
      style.padding = '0 2px';
    }
    if (r.fontSizePt) style.fontSize = `${r.fontSizePt}pt`;
    if (r.fontFamily === 'literata') style.fontFamily = 'var(--font-serif)';
    else if (r.fontFamily === 'lexend') style.fontFamily = 'var(--font-dyslexic)';
    else if (r.fontFamily === 'jetbrains_mono') style.fontFamily = 'var(--font-mono)';
    else if (r.fontFamily === 'plus_jakarta') style.fontFamily = 'var(--font-sans)';

    return (
      <span key={i} style={Object.keys(style).length > 0 ? style : undefined}>
        {content}
      </span>
    );
  });
}

export const WordDocumentCanvas: React.FC<WordDocumentCanvasProps> = ({
  doc,
  chapter,
  chapterIndex,
  totalChapters,
  activeSlide,
  slideIndex,
  isSlideMode,
  zoomPct,
  fontCss,
  baseFontSizePx,
  selectedBlockId,
  onSelectBlock,
  onSelectionRangeChange,
  onUpdateBlockText,
  onUpdateTableCell,
  onUpdateImageAlt,
  onMoveBlock,
  onDeleteBlock,
  onInsertBlockAfter,
  onApplyRunStyle,
  onUpdateSlide,
  onSelectSlideIndex,
  onAddSlide,
}) => {
  const setup = getEffectivePageSetup(doc);
  const dims = getPageDimensionsPx(setup);

  const [ctxMenu, setCtxMenu] = useState<{
    clientX: number;
    clientY: number;
    blockId?: string;
    isSlide?: boolean;
  } | null>(null);
  const ctxMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ctxMenu) return;
    const close = (e: MouseEvent) => {
      if (ctxMenuRef.current?.contains(e.target as Node)) return;
      setCtxMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCtxMenu(null);
    };
    const onScrollOrResize = () => setCtxMenu(null);
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [ctxMenu]);

  const captureTextareaSelection = (el: HTMLTextAreaElement) => {
    onSelectionRangeChange({
      start: el.selectionStart ?? 0,
      end: el.selectionEnd ?? 0,
    });
  };

  const renderContextMenuPortal = () => {
    if (!ctxMenu || typeof document === 'undefined') return null;
    const menuW = 240;
    const menuH = 320;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.max(8, Math.min(ctxMenu.clientX, vw - menuW - 8));
    const top = Math.max(8, Math.min(ctxMenu.clientY, vh - menuH - 8));

    const targetBlock = ctxMenu.blockId
      ? chapter?.blocks.find((b) => b.id === ctxMenu.blockId) ?? null
      : null;
    const blockIdx = targetBlock
      ? (chapter?.blocks.findIndex((b) => b.id === targetBlock.id) ?? -1)
      : -1;
    const firstRun = targetBlock?.runs?.[0];
    const isTextBlock =
      targetBlock &&
      targetBlock.type !== 'image' &&
      targetBlock.type !== 'table' &&
      targetBlock.type !== 'hr' &&
      targetBlock.type !== 'page_break';

    const handleBlockClipboard = async (mode: 'copy' | 'cut' | 'paste') => {
      setCtxMenu(null);
      if (!targetBlock) return;
      const sel = window.getSelection()?.toString();
      if (mode === 'copy') {
        const text = sel || targetBlock.text || '';
        if (text && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text).catch(() => undefined);
        }
      } else if (mode === 'cut') {
        const text = sel || targetBlock.text || '';
        if (text && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text).catch(() => undefined);
        }
        onUpdateBlockText(targetBlock.id, '');
      } else if (mode === 'paste') {
        if (navigator.clipboard?.readText) {
          try {
            const clip = await navigator.clipboard.readText();
            if (clip) {
              const prev = targetBlock.text || '';
              onUpdateBlockText(targetBlock.id, prev ? `${prev}\n${clip}` : clip);
            }
          } catch {
            // clipboard permission denied
          }
        }
      }
    };

    return createPortal(
      <div
        ref={ctxMenuRef}
        role="menu"
        style={{ position: 'fixed', top, left, width: menuW, zIndex: 10000 }}
        onContextMenu={(e) => e.preventDefault()}
        className="luma-dropdown-reveal rounded-xl border border-[var(--luma-border)] bg-[var(--luma-surface)] text-[var(--luma-ink)] shadow-2xl p-1.5 text-xs space-y-1"
      >
        {ctxMenu.isSlide && activeSlide ? (
          <>
            <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--luma-ink-muted)]">
              Diapositiva {slideIndex + 1}
            </div>
            <button
              type="button"
              onClick={() => {
                onUpdateSlide({ bullets: [...activeSlide.bullets, 'Nuevo punto'] });
                setCtxMenu(null);
              }}
              className="w-full h-8 px-2.5 rounded-lg hover:bg-[var(--luma-surface-alt)] flex items-center gap-2"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Añadir viñeta</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onAddSlide();
                setCtxMenu(null);
              }}
              className="w-full h-8 px-2.5 rounded-lg hover:bg-[var(--luma-surface-alt)] flex items-center gap-2"
            >
              <Plus className="w-3.5 h-3.5 text-[var(--luma-accent)]" />
              <span>Nueva diapositiva</span>
            </button>
          </>
        ) : targetBlock ? (
          <>
            {isTextBlock && onApplyRunStyle && (
              <>
                <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--luma-ink-muted)]">
                  Formato de texto
                </div>
                <div className="px-1.5 pb-1 flex items-center gap-1">
                  <select
                    value={firstRun?.fontFamily ?? 'plus_jakarta'}
                    onChange={(e) =>
                      onApplyRunStyle(targetBlock.id, {
                        fontFamily: e.target.value as TextRun['fontFamily'],
                      })
                    }
                    aria-label="Tipografía"
                    className="flex-1 h-7 px-1.5 rounded border border-[var(--luma-border)] bg-[var(--luma-bg)] text-[11px] outline-none"
                  >
                    <option value="plus_jakarta">Plus Jakarta Sans</option>
                    <option value="literata">Literata (Serif)</option>
                    <option value="lexend">Lexend</option>
                    <option value="jetbrains_mono">JetBrains Mono</option>
                  </select>
                  <select
                    value={firstRun?.fontSizePt ?? 12}
                    onChange={(e) =>
                      onApplyRunStyle(targetBlock.id, { fontSizePt: Number(e.target.value) })
                    }
                    aria-label="Tamaño"
                    className="w-14 h-7 px-1 rounded border border-[var(--luma-border)] bg-[var(--luma-bg)] font-mono text-[11px] tabular-nums outline-none"
                  >
                    {[10, 11, 12, 14, 16, 18, 22, 26].map((pt) => (
                      <option key={pt} value={pt}>
                        {pt} pt
                      </option>
                    ))}
                  </select>
                </div>
                <div className="px-1.5 pb-1 flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      onApplyRunStyle(targetBlock.id, { bold: !firstRun?.bold })
                    }
                    className={`flex-1 h-7 rounded border flex items-center justify-center gap-1 ${
                      firstRun?.bold
                        ? 'border-[var(--luma-accent)] bg-[var(--luma-accent-soft)] text-[var(--luma-accent)] font-bold'
                        : 'border-[var(--luma-border)] bg-[var(--luma-bg)]'
                    }`}
                  >
                    <Bold className="w-3.5 h-3.5" />
                    <span>Negrita</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onApplyRunStyle(targetBlock.id, { italic: !firstRun?.italic })
                    }
                    className={`flex-1 h-7 rounded border flex items-center justify-center gap-1 ${
                      firstRun?.italic
                        ? 'border-[var(--luma-accent)] bg-[var(--luma-accent-soft)] text-[var(--luma-accent)] font-semibold'
                        : 'border-[var(--luma-border)] bg-[var(--luma-bg)]'
                    }`}
                  >
                    <Italic className="w-3.5 h-3.5" />
                    <span>Cursiva</span>
                  </button>
                </div>
                <div className="border-t border-[var(--luma-border)] my-1" />
              </>
            )}

            {isTextBlock && (
              <>
                <button
                  type="button"
                  onClick={() => void handleBlockClipboard('copy')}
                  className="w-full h-8 px-2.5 rounded-lg hover:bg-[var(--luma-surface-alt)] flex items-center gap-2"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copiar</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleBlockClipboard('cut')}
                  className="w-full h-8 px-2.5 rounded-lg hover:bg-[var(--luma-surface-alt)] flex items-center gap-2"
                >
                  <Scissors className="w-3.5 h-3.5" />
                  <span>Cortar</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleBlockClipboard('paste')}
                  className="w-full h-8 px-2.5 rounded-lg hover:bg-[var(--luma-surface-alt)] flex items-center gap-2"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  <span>Pegar</span>
                </button>
                <div className="border-t border-[var(--luma-border)] my-1" />
              </>
            )}

            <button
              type="button"
              onClick={() => {
                onInsertBlockAfter(targetBlock.id, 'p');
                setCtxMenu(null);
              }}
              className="w-full h-8 px-2.5 rounded-lg hover:bg-[var(--luma-surface-alt)] flex items-center gap-2"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Insertar párrafo debajo</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onInsertBlockAfter(targetBlock.id, 'table');
                setCtxMenu(null);
              }}
              className="w-full h-8 px-2.5 rounded-lg hover:bg-[var(--luma-surface-alt)] flex items-center gap-2"
            >
              <Table2 className="w-3.5 h-3.5" />
              <span>Insertar tabla debajo</span>
            </button>
            <button
              type="button"
              disabled={blockIdx <= 0}
              onClick={() => {
                onMoveBlock(targetBlock.id, 'up');
                setCtxMenu(null);
              }}
              className="w-full h-8 px-2.5 rounded-lg hover:bg-[var(--luma-surface-alt)] disabled:opacity-40 flex items-center gap-2"
            >
              <ArrowUp className="w-3.5 h-3.5" />
              <span>Subir bloque</span>
            </button>
            <button
              type="button"
              disabled={!chapter || blockIdx >= chapter.blocks.length - 1}
              onClick={() => {
                onMoveBlock(targetBlock.id, 'down');
                setCtxMenu(null);
              }}
              className="w-full h-8 px-2.5 rounded-lg hover:bg-[var(--luma-surface-alt)] disabled:opacity-40 flex items-center gap-2"
            >
              <ArrowDown className="w-3.5 h-3.5" />
              <span>Bajar bloque</span>
            </button>
            <div className="border-t border-[var(--luma-border)] my-1" />
            <button
              type="button"
              onClick={() => {
                onDeleteBlock(targetBlock.id);
                setCtxMenu(null);
              }}
              className="w-full h-8 px-2.5 rounded-lg hover:bg-red-500/15 text-red-500 flex items-center gap-2"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Eliminar bloque</span>
            </button>
          </>
        ) : null}
      </div>,
      document.body
    );
  };

  // SLIDE (PPTX) EDITABLE CANVAS
  if (isSlideMode && doc.slides && activeSlide) {
    return (
      <div className="mx-auto space-y-4" style={{ maxWidth: `${Math.round((980 * zoomPct) / 100)}px` }}>
        {/* Horizontal Slide Switcher Strip */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {doc.slides.map((s, idx) => (
            <button
              key={s.id}
              type="button"
              onClick={() => onSelectSlideIndex(idx)}
              className={`shrink-0 w-32 rounded-lg border p-2 text-left transition-colors ${
                idx === slideIndex
                  ? 'border-[var(--luma-accent)] ring-1 ring-[var(--luma-accent)]'
                  : 'border-[var(--luma-border)] opacity-85 hover:opacity-100'
              }`}
              style={{ backgroundColor: s.bgColor, color: s.textColor }}
            >
              <div className="text-[10px] font-semibold opacity-70 tabular-nums">Lámina {idx + 1}</div>
              <div className="text-[11px] font-bold truncate">{s.title || 'Sin título'}</div>
            </button>
          ))}
          <button
            type="button"
            onClick={onAddSlide}
            className="shrink-0 h-12 px-3 rounded-lg border border-dashed border-[var(--luma-border)] bg-[var(--luma-surface)] hover:border-[var(--luma-accent)] text-xs font-medium inline-flex items-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" /> Lámina
          </button>
        </div>

        {/* Main Editable 16:9 Slide */}
        <div
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setCtxMenu({ clientX: e.clientX, clientY: e.clientY, isSlide: true });
          }}
          className="min-h-[440px] rounded-xl p-7 md:p-9 border border-[var(--luma-border)] luma-sheet-shadow flex flex-col justify-between gap-4"
          style={{ backgroundColor: activeSlide.bgColor, color: activeSlide.textColor }}
        >
          <div className="space-y-3">
            <div
              className="w-12 h-1.5 rounded-full"
              style={{ backgroundColor: activeSlide.accentColor }}
            />
            <input
              value={activeSlide.title}
              onChange={(e) => onUpdateSlide({ title: e.target.value })}
              placeholder="Título de la diapositiva..."
              className="w-full bg-transparent text-2xl md:text-3xl font-bold tracking-tight outline-none border-b border-transparent focus:border-current/30 pb-1"
            />
            <input
              value={activeSlide.subtitle ?? ''}
              onChange={(e) => onUpdateSlide({ subtitle: e.target.value })}
              placeholder="Subtítulo opcional..."
              className="w-full bg-transparent text-sm md:text-base opacity-85 outline-none border-b border-transparent focus:border-current/25 pb-1"
            />
          </div>

          {/* Editable Bullets */}
          <div className="space-y-2">
            {activeSlide.bullets.map((bullet, bIdx) => (
              <div key={bIdx} className="flex items-start gap-2 group">
                <span
                  className="w-2 h-2 rounded-full mt-2.5 shrink-0"
                  style={{ backgroundColor: activeSlide.accentColor }}
                />
                <input
                  value={bullet}
                  onChange={(e) => {
                    const next = activeSlide.bullets.map((b, i) => (i === bIdx ? e.target.value : b));
                    onUpdateSlide({ bullets: next });
                  }}
                  placeholder="Punto de contenido..."
                  className="flex-1 bg-transparent text-sm md:text-base outline-none border-b border-current/15 focus:border-current/45 py-1"
                />
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSlide({
                      bullets: activeSlide.bullets.filter((_, i) => i !== bIdx),
                    })
                  }
                  title="Quitar viñeta"
                  className="opacity-40 group-hover:opacity-100 p-1 rounded hover:bg-black/15"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() => onUpdateSlide({ bullets: [...activeSlide.bullets, ''] })}
              className="text-xs font-medium opacity-75 hover:opacity-100 inline-flex items-center gap-1 pt-1"
            >
              <Plus className="w-3.5 h-3.5" /> Añadir viñeta
            </button>
          </div>

          {/* Editable Slide Tables */}
          {activeSlide.tables?.map((tbl, tIdx) => (
            <div key={tIdx} className="overflow-x-auto rounded-lg border border-current/25">
              <table className="w-full text-xs border-collapse">
                <tbody>
                  {tbl.map((row, rIdx) => (
                    <tr key={rIdx} className="border-b last:border-b-0 border-current/20">
                      {row.map((cell, cIdx) => (
                        <td
                          key={cIdx}
                          className={`border-r last:border-r-0 border-current/20 p-1 ${
                            rIdx === 0 ? 'font-bold bg-current/10' : ''
                          }`}
                        >
                          <input
                            value={cell}
                            onChange={(e) => {
                              const nextTables = (activeSlide.tables ?? []).map((t, ti) =>
                                ti === tIdx
                                  ? t.map((rw, ri) =>
                                      ri === rIdx
                                        ? rw.map((cl, ci) => (ci === cIdx ? e.target.value : cl))
                                        : rw
                                    )
                                  : t
                              );
                              onUpdateSlide({ tables: nextTables });
                            }}
                            className="w-full bg-transparent px-2 py-1 outline-none"
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}

          {/* Slide Images */}
          {activeSlide.images && activeSlide.images.length > 0 && (
            <div className="flex flex-wrap gap-3">
              {activeSlide.images.map((src, iIdx) => (
                <div key={iIdx} className="relative group">
                  <img
                    src={src}
                    alt={`Imagen lámina ${slideIndex + 1}`}
                    className="max-h-44 rounded-lg object-contain bg-white/95 p-1 border border-current/15"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSlide({
                        images: activeSlide.images?.filter((_, idx) => idx !== iIdx),
                      })
                    }
                    className="absolute top-1.5 right-1.5 h-6 w-6 rounded-md bg-black/70 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center justify-between text-xs opacity-65 pt-2 border-t border-current/15 tabular-nums">
            <span>{doc.title}</span>
            <span>
              Lámina {slideIndex + 1} de {doc.slides.length}
            </span>
          </div>
        </div>

        {/* Editable Speaker Notes */}
        <div className="p-3.5 rounded-xl border border-[var(--luma-border)] bg-[var(--luma-surface)] space-y-1.5">
          <div className="text-[11px] font-semibold text-[var(--luma-ink-muted)]">
            Notas del presentador
          </div>
          <textarea
            value={activeSlide.notes}
            onChange={(e) => onUpdateSlide({ notes: e.target.value })}
            rows={2}
            placeholder="Añade notas o guion para esta diapositiva..."
            className="w-full bg-transparent text-xs outline-none resize-y"
          />
        </div>
        {renderContextMenuPortal()}
      </div>
    );
  }

  // WORD-LIKE DOCUMENT CANVAS (DOCX, EPUB, FB2, TXT, PDF-Word mode)
  const scaledWidth = Math.round((dims.widthPx * zoomPct) / 100);

  return (
    <div
      style={{
        maxWidth: `${scaledWidth}px`,
        fontFamily: fontCss,
        fontSize: `${Math.round((baseFontSizePx * zoomPct) / 100)}px`,
        paddingLeft: `${dims.paddingX}px`,
        paddingRight: `${dims.paddingX}px`,
        paddingTop: `${Math.max(36, dims.paddingY - 12)}px`,
        paddingBottom: `${Math.max(40, dims.paddingY - 12)}px`,
        minHeight: `${dims.minHeightPx}px`,
      }}
      className="mx-auto bg-[var(--luma-surface)] border border-[var(--luma-border)] rounded-xl luma-sheet-shadow flex flex-col justify-between transition-all"
    >
      {/* Header region */}
      <div>
        {(setup.headerText?.trim() || chapter?.title) && (
          <div className="pb-3 mb-5 border-b border-[var(--luma-border)]/60 flex items-center justify-between text-[11px] text-[var(--luma-ink-muted)]">
            <span className="truncate">{chapter?.title || doc.title}</span>
            {setup.headerText?.trim() && (
              <span className="truncate font-medium">{setup.headerText}</span>
            )}
          </div>
        )}

        {/* Editable Blocks */}
        <div className="space-y-3">
          {chapter?.blocks.map((block, bIdx) => {
            const isSelected = selectedBlockId === block.id;
            const blockAlign = block.align ?? 'left';
            const lineSpacing = block.lineSpacing ?? 1.55;
            const indentLeft =
              (block.indentPx ?? 0) +
              (block.type === 'list' || block.type === 'ordered_list'
                ? 22 + (block.listLevel ?? 0) * 18
                : 0);

            if (block.type === 'page_break') {
              return (
                <div
                  key={block.id}
                  onClick={() => onSelectBlock(block.id)}
                  className={`py-2 px-3 rounded-lg border border-dashed flex items-center justify-between text-[11px] cursor-pointer ${
                    isSelected
                      ? 'border-[var(--luma-accent)] bg-[var(--luma-accent-soft)]/40 text-[var(--luma-accent)]'
                      : 'border-[var(--luma-border)] text-[var(--luma-ink-muted)]'
                  }`}
                >
                  <span>——— Salto de página ———</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteBlock(block.id);
                    }}
                    className="p-1 hover:text-red-500"
                    title="Eliminar salto de página"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            }

            if (block.type === 'hr') {
              return (
                <div
                  key={block.id}
                  onClick={() => onSelectBlock(block.id)}
                  className={`py-2 flex items-center gap-2 cursor-pointer rounded ${
                    isSelected ? 'ring-1 ring-[var(--luma-accent)] px-2' : ''
                  }`}
                >
                  <hr className="flex-1 border-[var(--luma-border)]" />
                  {isSelected && (
                    <button
                      type="button"
                      onClick={() => onDeleteBlock(block.id)}
                      className="p-1 text-red-500"
                      title="Eliminar línea"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            }

            if (block.type === 'image' && block.imageDataUrl) {
              return (
                <div
                  key={block.id}
                  onClick={() => onSelectBlock(block.id)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onSelectBlock(block.id);
                    setCtxMenu({ clientX: e.clientX, clientY: e.clientY, blockId: block.id });
                  }}
                  className={`p-3 rounded-xl border transition-colors ${
                    isSelected
                      ? 'border-[var(--luma-accent)] bg-[var(--luma-accent-soft)]/15'
                      : 'border-[var(--luma-border)]/70'
                  }`}
                >
                  <img
                    src={block.imageDataUrl}
                    alt={block.imageAlt || block.text}
                    className="max-w-full max-h-[420px] mx-auto rounded-lg object-contain bg-white"
                  />
                  <div className="mt-2 flex items-center gap-2">
                    <input
                      value={block.imageAlt ?? ''}
                      onChange={(e) => onUpdateImageAlt(block.id, e.target.value)}
                      placeholder="Pie de imagen / texto alternativo..."
                      className="flex-1 h-7 px-2 rounded border border-[var(--luma-border)] bg-[var(--luma-bg)] text-xs outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => onMoveBlock(block.id, 'up')}
                      disabled={bIdx === 0}
                      className="h-7 w-7 rounded border border-[var(--luma-border)] flex items-center justify-center disabled:opacity-35"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onMoveBlock(block.id, 'down')}
                      disabled={bIdx === chapter.blocks.length - 1}
                      className="h-7 w-7 rounded border border-[var(--luma-border)] flex items-center justify-center disabled:opacity-35"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteBlock(block.id)}
                      className="h-7 w-7 rounded border border-red-500/30 text-red-500 flex items-center justify-center"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            }

            if (block.type === 'table' && block.tableRows) {
              return (
                <div
                  key={block.id}
                  onClick={() => onSelectBlock(block.id)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onSelectBlock(block.id);
                    setCtxMenu({ clientX: e.clientX, clientY: e.clientY, blockId: block.id });
                  }}
                  className={`rounded-xl border p-2 transition-colors ${
                    isSelected
                      ? 'border-[var(--luma-accent)] ring-1 ring-[var(--luma-accent)]/40'
                      : 'border-[var(--luma-border)]'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px] text-[var(--luma-ink-muted)] mb-1.5 px-1">
                    <span className="font-semibold">
                      Tabla ({block.tableRows.length}×{block.tableRows[0]?.cells.length ?? 0})
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onMoveBlock(block.id, 'up')}
                        disabled={bIdx === 0}
                        className="p-1 rounded hover:bg-[var(--luma-surface-alt)] disabled:opacity-35"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onMoveBlock(block.id, 'down')}
                        disabled={bIdx === chapter.blocks.length - 1}
                        className="p-1 rounded hover:bg-[var(--luma-surface-alt)] disabled:opacity-35"
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteBlock(block.id)}
                        className="p-1 rounded text-red-500 hover:bg-red-500/10"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                  <div className="overflow-x-auto rounded-lg border border-[var(--luma-border)]">
                    <table className="w-full border-collapse text-[0.84em]">
                      <tbody>
                        {block.tableRows.map((row, rIdx) => (
                          <tr
                            key={rIdx}
                            className="border-b last:border-b-0 border-[var(--luma-border)]"
                          >
                            {row.cells.map((cell, cIdx) => (
                              <td
                                key={cIdx}
                                className={`border-r last:border-r-0 border-[var(--luma-border)] p-1 ${
                                  cell.isHeader ? 'bg-[var(--luma-surface-alt)] font-semibold' : ''
                                }`}
                              >
                                <input
                                  value={cell.text}
                                  onFocus={() => onSelectBlock(block.id)}
                                  onChange={(e) =>
                                    onUpdateTableCell(block.id, rIdx, cIdx, e.target.value)
                                  }
                                  className="w-full bg-transparent px-2 py-1 outline-none"
                                />
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            }

            // Text / Heading / List / Quote block
            const textClass =
              block.type === 'h1'
                ? 'text-[1.55em] font-bold tracking-tight leading-snug'
                : block.type === 'h2'
                  ? 'text-[1.24em] font-semibold tracking-tight'
                  : block.type === 'h3'
                    ? 'text-[1.08em] font-semibold'
                    : block.type === 'quote'
                      ? 'italic text-[var(--luma-ink-muted)]'
                      : '';

            const rowsEst = Math.max(
              1,
              Math.min(12, Math.ceil((block.text.length + 1) / 72) + (block.text.split('\n').length - 1))
            );

            return (
              <div
                key={block.id}
                onClick={() => onSelectBlock(block.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onSelectBlock(block.id);
                  setCtxMenu({ clientX: e.clientX, clientY: e.clientY, blockId: block.id });
                }}
                style={{ paddingLeft: `${indentLeft}px` }}
                className={`group relative rounded-lg px-2 py-1.5 transition-colors ${
                  block.type === 'quote'
                    ? 'border-l-2 border-[var(--luma-accent)] bg-[var(--luma-bg)]/70 pl-3.5'
                    : ''
                } ${
                  isSelected
                    ? 'ring-1 ring-[var(--luma-accent)] bg-[var(--luma-accent-soft)]/12'
                    : 'hover:bg-[var(--luma-surface-alt)]/45'
                }`}
              >
                {block.type === 'list' && (
                  <span
                    style={{ left: `${Math.max(4, indentLeft - 16)}px` }}
                    className="absolute top-2 text-[var(--luma-accent)] font-bold select-none"
                  >
                    •
                  </span>
                )}
                {block.type === 'ordered_list' && (
                  <span
                    style={{ left: `${Math.max(2, indentLeft - 22)}px` }}
                    className="absolute top-2 text-[var(--luma-accent)] font-semibold tabular-nums text-[0.9em] select-none"
                  >
                    {block.listIndex ?? 1}.
                  </span>
                )}

                {isSelected ? (
                  <textarea
                    autoFocus
                    value={block.text}
                    rows={rowsEst}
                    onSelect={(e) => captureTextareaSelection(e.currentTarget)}
                    onKeyUp={(e) => captureTextareaSelection(e.currentTarget)}
                    onMouseUp={(e) => captureTextareaSelection(e.currentTarget)}
                    onChange={(e) => onUpdateBlockText(block.id, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && block.type !== 'quote') {
                        e.preventDefault();
                        onInsertBlockAfter(
                          block.id,
                          block.type === 'list' || block.type === 'ordered_list' ? block.type : 'p'
                        );
                      }
                    }}
                    placeholder="Escribe aquí..."
                    style={{
                      textAlign: blockAlign,
                      lineHeight: lineSpacing,
                    }}
                    className={`w-full bg-transparent outline-none resize-y ${textClass}`}
                  />
                ) : (
                  <div
                    style={{ textAlign: blockAlign, lineHeight: lineSpacing }}
                    className={`min-h-[1.5em] whitespace-pre-wrap ${textClass}`}
                  >
                    {block.text || (block.runs && block.runs.length > 0) ? (
                      renderRichRunsPreview(block.runs, block.text)
                    ) : (
                      <span className="text-[var(--luma-ink-muted)]/60">
                        Haz clic para escribir...
                      </span>
                    )}
                  </div>
                )}

                {/* Quick block hover/selected actions */}
                {isSelected && (
                  <div className="mt-1 flex items-center justify-end gap-1 text-[10px]">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onInsertBlockAfter(block.id, 'p');
                      }}
                      title="Insertar párrafo debajo"
                      className="h-6 px-1.5 rounded border border-[var(--luma-border)] bg-[var(--luma-surface)] hover:bg-[var(--luma-surface-alt)] inline-flex items-center gap-0.5"
                    >
                      <Plus className="w-3 h-3" /> Bloque
                    </button>
                    <button
                      type="button"
                      disabled={bIdx === 0}
                      onClick={(e) => {
                        e.stopPropagation();
                        onMoveBlock(block.id, 'up');
                      }}
                      title="Mover arriba"
                      className="h-6 w-6 rounded border border-[var(--luma-border)] bg-[var(--luma-surface)] flex items-center justify-center disabled:opacity-35"
                    >
                      <ArrowUp className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      disabled={bIdx === chapter.blocks.length - 1}
                      onClick={(e) => {
                        e.stopPropagation();
                        onMoveBlock(block.id, 'down');
                      }}
                      title="Mover abajo"
                      className="h-6 w-6 rounded border border-[var(--luma-border)] bg-[var(--luma-surface)] flex items-center justify-center disabled:opacity-35"
                    >
                      <ArrowDown className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteBlock(block.id);
                      }}
                      title="Eliminar bloque"
                      className="h-6 w-6 rounded border border-red-500/30 bg-[var(--luma-surface)] text-red-500 flex items-center justify-center"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}

          <button
            type="button"
            onClick={() => {
              const lastId = chapter?.blocks[chapter.blocks.length - 1]?.id ?? '';
              onInsertBlockAfter(lastId, 'p');
            }}
            className="w-full py-2 rounded-lg border border-dashed border-[var(--luma-border)] text-xs text-[var(--luma-ink-muted)] hover:border-[var(--luma-accent)] hover:text-[var(--luma-accent)] inline-flex items-center justify-center gap-1.5 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" /> Añadir nuevo párrafo al final
          </button>
        </div>
      </div>

      {/* Footer region */}
      {(setup.footerText?.trim() || setup.showPageNumbers !== false) && (
        <div className="pt-4 mt-8 border-t border-[var(--luma-border)]/60 flex items-center justify-between text-[11px] text-[var(--luma-ink-muted)] tabular-nums">
          <span className="truncate">{setup.footerText?.trim() || doc.author}</span>
          {setup.showPageNumbers !== false && (
            <span>
              Sección {chapterIndex + 1} de {totalChapters}
            </span>
          )}
        </div>
      )}
      {renderContextMenuPortal()}
    </div>
  );
};

import React, { useState } from 'react';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Code,
  Columns2,
  Copy,
  Download,
  Eraser,
  FilePlus2,
  FileText,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  ImagePlus,
  Indent,
  Italic,
  LayoutPanelLeft,
  LayoutPanelTop,
  List,
  ListOrdered,
  Minus,
  Outdent,
  Plus,
  Quote,
  Redo2,
  Replace,
  Rows2,
  SeparatorHorizontal,
  Strikethrough,
  Subscript,
  Superscript,
  Table,
  Trash2,
  Type,
  Underline,
  Undo2,
} from 'lucide-react';
import {
  BlockType,
  DocumentPageSetup,
  EditorToolbarLayout,
  LumaDocument,
  ParsedBlock,
  SlidePage,
} from '../types';
import {
  countDocumentCharacters,
  countDocumentWords,
  getDominantBlockRunStyle,
  getEffectivePageSetup,
  RunStylePatch,
} from '../utils/documentEditorUtils';

export type WordToolbarTab = 'format' | 'insert' | 'page' | 'export';

interface WordEditorToolbarProps {
  layout: EditorToolbarLayout;
  doc: LumaDocument;
  activeBlock: ParsedBlock | null;
  activeSlide: SlidePage | null;
  isSlideMode: boolean;
  selectionRange: { start: number; end: number } | null;
  canUndo: boolean;
  canRedo: boolean;
  exportingTarget: string | null;
  onUndo: () => void;
  onRedo: () => void;
  onToggleLayout: () => void;
  onApplyRunStyle: (patch: RunStylePatch) => void;
  onClearFormatting: () => void;
  onConvertBlockType: (type: BlockType) => void;
  onUpdateBlockProps: (patch: Partial<ParsedBlock>) => void;
  onInsertBlock: (kind: BlockType) => void;
  onInsertImage: () => void;
  onAddSection: () => void;
  onTableAction: (action: 'addRow' | 'removeRow' | 'addCol' | 'removeCol' | 'toggleHeader') => void;
  onUpdatePageSetup: (patch: Partial<DocumentPageSetup>) => void;
  onUpdateSlide: (patch: Partial<SlidePage>) => void;
  onSlideAction: (action: 'add' | 'duplicate' | 'delete' | 'moveUp' | 'moveDown' | 'addTable' | 'addImage') => void;
  onFindAndReplace: (query: string, replacement: string, caseSensitive: boolean) => number;
  onExportAs: (target: 'docx' | 'pptx' | 'pdf' | 'html' | 'md') => void;
}

const FONT_FAMILIES = [
  { id: 'plus_jakarta', label: 'Plus Jakarta (Sans)' },
  { id: 'literata', label: 'Literata (Serif)' },
  { id: 'lexend', label: 'Lexend (Lectura)' },
  { id: 'jetbrains_mono', label: 'JetBrains Mono' },
];

const TEXT_COLORS = ['#1A2233', '#334155', '#2B64F5', '#C2642B', '#16A34A', '#DC2626', '#7C3AED'];
const HIGHLIGHT_COLORS = ['', '#FEF08A', '#BFDBFE', '#BBF7D0', '#FBCFE8'];

const SLIDE_PALETTES = [
  { label: 'Marino', bg: '#16243D', text: '#FFFFFF', accent: '#D97706' },
  { label: 'Papel', bg: '#FFFCF6', text: '#1A2233', accent: '#2B64F5' },
  { label: 'Bosque', bg: '#10241D', text: '#ECFDF5', accent: '#34D399' },
  { label: 'Grafito', bg: '#18181B', text: '#F4F4F5', accent: '#60A5FA' },
];

export const WordEditorToolbar: React.FC<WordEditorToolbarProps> = ({
  layout,
  doc,
  activeBlock,
  activeSlide,
  isSlideMode,
  selectionRange,
  canUndo,
  canRedo,
  exportingTarget,
  onUndo,
  onRedo,
  onToggleLayout,
  onApplyRunStyle,
  onClearFormatting,
  onConvertBlockType,
  onUpdateBlockProps,
  onInsertBlock,
  onInsertImage,
  onAddSection,
  onTableAction,
  onUpdatePageSetup,
  onUpdateSlide,
  onSlideAction,
  onFindAndReplace,
  onExportAs,
}) => {
  const [activeTab, setActiveTab] = useState<WordToolbarTab>('format');
  const [findQuery, setFindQuery] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [replaceFeedback, setReplaceFeedback] = useState<string | null>(null);

  const pageSetup = getEffectivePageSetup(doc);
  const dominantStyle = activeBlock ? getDominantBlockRunStyle(activeBlock, selectionRange ?? undefined) : {};
  const isTableActive = activeBlock?.type === 'table';

  const totalWords = countDocumentWords(doc.chapters, doc.slides);
  const totalChars = countDocumentCharacters(doc.chapters, doc.slides);
  const estPages = Math.max(1, doc.slides?.length ?? Math.ceil(totalWords / 300));

  const runFindReplace = (e: React.FormEvent) => {
    e.preventDefault();
    if (!findQuery) return;
    const count = onFindAndReplace(findQuery, replaceText, caseSensitive);
    setReplaceFeedback(
      count === 0
        ? 'Sin coincidencias encontradas.'
        : `${count} ${count === 1 ? 'reemplazo aplicado' : 'reemplazos aplicados'}.`
    );
    window.setTimeout(() => setReplaceFeedback(null), 2600);
  };

  const tabItems: Array<{ id: WordToolbarTab; label: string }> = [
    { id: 'format', label: 'Formato' },
    { id: 'insert', label: 'Insertar y Tablas' },
    { id: 'page', label: isSlideMode ? 'Lámina' : 'Página' },
    { id: 'export', label: 'Exportar' },
  ];

  const renderFormatControls = (compactRow: boolean) => (
    <div className={compactRow ? 'flex flex-wrap items-center gap-2' : 'space-y-3'}>
      {/* Block Type / Styles */}
      <div className={compactRow ? 'flex items-center gap-1 pr-2 border-r border-[var(--luma-border)]' : 'space-y-1.5'}>
        {!compactRow && (
          <div className="text-[11px] font-semibold text-[var(--luma-ink-muted)]">
            Estilo de bloque
          </div>
        )}
        <div className="flex flex-wrap gap-1">
          {(
            [
              { type: 'p', label: 'P', title: 'Párrafo normal', icon: <Type className="w-3.5 h-3.5" /> },
              { type: 'h1', label: 'T1', title: 'Título 1', icon: <Heading1 className="w-3.5 h-3.5" /> },
              { type: 'h2', label: 'T2', title: 'Título 2', icon: <Heading2 className="w-3.5 h-3.5" /> },
              { type: 'h3', label: 'T3', title: 'Título 3', icon: <Heading3 className="w-3.5 h-3.5" /> },
              { type: 'quote', label: 'Cita', title: 'Cita destacada', icon: <Quote className="w-3.5 h-3.5" /> },
              { type: 'list', label: 'Lista', title: 'Lista con viñetas', icon: <List className="w-3.5 h-3.5" /> },
              { type: 'ordered_list', label: '1.', title: 'Lista numerada', icon: <ListOrdered className="w-3.5 h-3.5" /> },
            ] as Array<{ type: BlockType; label: string; title: string; icon: React.ReactNode }>
          ).map((item) => {
            const active = activeBlock?.type === item.type;
            return (
              <button
                key={item.type}
                type="button"
                disabled={!activeBlock || isSlideMode}
                onClick={() => onConvertBlockType(item.type)}
                title={item.title}
                className={`h-7 px-2 rounded-md border text-[11px] font-medium inline-flex items-center gap-1 transition-colors disabled:opacity-40 ${
                  active
                    ? 'border-[var(--luma-accent)] bg-[var(--luma-accent-soft)] text-[var(--luma-accent)] font-semibold'
                    : 'border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)]'
                }`}
              >
                {item.icon}
              </button>
            );
          })}
        </div>
      </div>

      {/* Font Family & Size */}
      <div className={compactRow ? 'flex items-center gap-1.5 pr-2 border-r border-[var(--luma-border)]' : 'grid grid-cols-3 gap-1.5'}>
        <select
          disabled={!activeBlock || isSlideMode}
          value={dominantStyle.fontFamily ?? 'plus_jakarta'}
          onChange={(e) => onApplyRunStyle({ fontFamily: e.target.value })}
          title="Tipografía"
          className={`${compactRow ? 'w-36' : 'col-span-2'} h-7 px-2 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] text-[11px] outline-none disabled:opacity-40`}
        >
          {FONT_FAMILIES.map((f) => (
            <option key={f.id} value={f.id}>
              {f.label}
            </option>
          ))}
        </select>
        <select
          disabled={!activeBlock || isSlideMode}
          value={dominantStyle.fontSizePt ?? 12}
          onChange={(e) => onApplyRunStyle({ fontSizePt: parseInt(e.target.value, 10) })}
          title="Tamaño (pt)"
          className="h-7 px-1.5 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] text-[11px] tabular-nums outline-none disabled:opacity-40"
        >
          {[9, 10, 11, 12, 14, 16, 18, 22, 26, 32].map((pt) => (
            <option key={pt} value={pt}>
              {pt} pt
            </option>
          ))}
        </select>
      </div>

      {/* Inline Style Toggles */}
      <div className={compactRow ? 'flex items-center gap-1 pr-2 border-r border-[var(--luma-border)]' : 'space-y-1.5'}>
        {!compactRow && (
          <div className="flex items-center justify-between text-[11px] text-[var(--luma-ink-muted)] font-semibold">
            <span>Formato de texto</span>
            {selectionRange && selectionRange.end > selectionRange.start && (
              <span className="text-[var(--luma-accent)] tabular-nums">
                Selección ({selectionRange.end - selectionRange.start})
              </span>
            )}
          </div>
        )}
        <div className="flex flex-wrap gap-1">
          {[
            { key: 'bold', active: Boolean(dominantStyle.bold), title: 'Negrita', icon: <Bold className="w-3.5 h-3.5" />, patch: { bold: !dominantStyle.bold } },
            { key: 'italic', active: Boolean(dominantStyle.italic), title: 'Cursiva', icon: <Italic className="w-3.5 h-3.5" />, patch: { italic: !dominantStyle.italic } },
            { key: 'underline', active: Boolean(dominantStyle.underline), title: 'Subrayado', icon: <Underline className="w-3.5 h-3.5" />, patch: { underline: !dominantStyle.underline } },
            { key: 'strike', active: Boolean(dominantStyle.strikethrough), title: 'Tachado', icon: <Strikethrough className="w-3.5 h-3.5" />, patch: { strikethrough: !dominantStyle.strikethrough } },
            { key: 'code', active: Boolean(dominantStyle.code), title: 'Código monoespaciado', icon: <Code className="w-3.5 h-3.5" />, patch: { code: !dominantStyle.code } },
            { key: 'sup', active: Boolean(dominantStyle.superscript), title: 'Superíndice', icon: <Superscript className="w-3.5 h-3.5" />, patch: { superscript: !dominantStyle.superscript } },
            { key: 'sub', active: Boolean(dominantStyle.subscript), title: 'Subíndice', icon: <Subscript className="w-3.5 h-3.5" />, patch: { subscript: !dominantStyle.subscript } },
          ].map((btn) => (
            <button
              key={btn.key}
              type="button"
              disabled={!activeBlock || isSlideMode}
              onClick={() => onApplyRunStyle(btn.patch)}
              title={btn.title}
              className={`h-7 w-7 rounded-md border flex items-center justify-center transition-colors disabled:opacity-40 ${
                btn.active
                  ? 'border-[var(--luma-accent)] bg-[var(--luma-accent-soft)] text-[var(--luma-accent)]'
                  : 'border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)]'
              }`}
            >
              {btn.icon}
            </button>
          ))}
          <button
            type="button"
            disabled={!activeBlock || isSlideMode}
            onClick={onClearFormatting}
            title="Limpiar formato de texto"
            className="h-7 w-7 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] flex items-center justify-center disabled:opacity-40"
          >
            <Eraser className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Text Color & Highlight */}
      <div className={compactRow ? 'flex items-center gap-1.5 pr-2 border-r border-[var(--luma-border)]' : 'grid grid-cols-2 gap-2'}>
        <div className="space-y-1">
          {!compactRow && <div className="text-[11px] font-semibold text-[var(--luma-ink-muted)]">Color texto</div>}
          <div className="flex items-center gap-1">
            {TEXT_COLORS.slice(0, compactRow ? 5 : 7).map((c) => (
              <button
                key={c}
                type="button"
                disabled={!activeBlock || isSlideMode}
                onClick={() => onApplyRunStyle({ color: c })}
                title={`Color ${c}`}
                className={`w-5 h-5 rounded border border-black/15 disabled:opacity-40 ${
                  dominantStyle.color === c ? 'ring-2 ring-[var(--luma-accent)]' : ''
                }`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
        </div>

        <div className="space-y-1">
          {!compactRow && <div className="text-[11px] font-semibold text-[var(--luma-ink-muted)]">Resaltado</div>}
          <div className="flex items-center gap-1">
            {HIGHLIGHT_COLORS.map((hc, idx) => (
              <button
                key={hc || 'none'}
                type="button"
                disabled={!activeBlock || isSlideMode}
                onClick={() => onApplyRunStyle({ highlightColor: hc || undefined })}
                title={hc ? `Resaltar` : 'Sin resaltado'}
                className={`w-5 h-5 rounded border border-[var(--luma-border)] flex items-center justify-center disabled:opacity-40 ${
                  (dominantStyle.highlightColor ?? '') === hc ? 'ring-2 ring-[var(--luma-accent)]' : ''
                }`}
                style={{ backgroundColor: hc || 'transparent' }}
              >
                {idx === 0 && <Highlighter className="w-3 h-3 text-[var(--luma-ink-muted)]" />}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Alignment, Line Spacing, Indent */}
      <div className={compactRow ? 'flex items-center gap-1' : 'space-y-2'}>
        {!compactRow && (
          <div className="text-[11px] font-semibold text-[var(--luma-ink-muted)]">Alineación y sangría</div>
        )}
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { id: 'left', icon: <AlignLeft className="w-3.5 h-3.5" />, title: 'Alinear izquierda' },
              { id: 'center', icon: <AlignCenter className="w-3.5 h-3.5" />, title: 'Centrar' },
              { id: 'right', icon: <AlignRight className="w-3.5 h-3.5" />, title: 'Alinear derecha' },
              { id: 'justify', icon: <AlignJustify className="w-3.5 h-3.5" />, title: 'Justificar' },
            ] as const
          ).map((a) => (
            <button
              key={a.id}
              type="button"
              disabled={!activeBlock || isSlideMode}
              onClick={() => onUpdateBlockProps({ align: a.id })}
              title={a.title}
              className={`h-7 w-7 rounded-md border flex items-center justify-center disabled:opacity-40 ${
                (activeBlock?.align ?? 'left') === a.id
                  ? 'border-[var(--luma-accent)] bg-[var(--luma-accent-soft)] text-[var(--luma-accent)]'
                  : 'border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)]'
              }`}
            >
              {a.icon}
            </button>
          ))}

          <button
            type="button"
            disabled={!activeBlock || isSlideMode}
            onClick={() =>
              onUpdateBlockProps({ indentPx: Math.max(0, (activeBlock?.indentPx ?? 0) - 24) })
            }
            title="Disminuir sangría"
            className="h-7 w-7 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] flex items-center justify-center disabled:opacity-40"
          >
            <Outdent className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!activeBlock || isSlideMode}
            onClick={() =>
              onUpdateBlockProps({ indentPx: Math.min(120, (activeBlock?.indentPx ?? 0) + 24) })
            }
            title="Aumentar sangría"
            className="h-7 w-7 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] flex items-center justify-center disabled:opacity-40"
          >
            <Indent className="w-3.5 h-3.5" />
          </button>

          <select
            disabled={!activeBlock || isSlideMode}
            value={activeBlock?.lineSpacing ?? 1.55}
            onChange={(e) => onUpdateBlockProps({ lineSpacing: parseFloat(e.target.value) })}
            title="Interlineado del párrafo"
            className="h-7 px-1.5 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] text-[11px] tabular-nums outline-none disabled:opacity-40"
          >
            <option value={1.15}>1.15x</option>
            <option value={1.55}>1.55x</option>
            <option value={1.85}>1.85x</option>
            <option value={2.0}>2.0x</option>
          </select>
        </div>
      </div>
    </div>
  );

  const renderInsertControls = (compactRow: boolean) => (
    <div className={compactRow ? 'flex flex-wrap items-center gap-2' : 'space-y-3'}>
      <div className={compactRow ? 'flex items-center gap-1 pr-2 border-r border-[var(--luma-border)]' : 'space-y-1.5'}>
        {!compactRow && (
          <div className="text-[11px] font-semibold text-[var(--luma-ink-muted)]">
            Insertar elemento
          </div>
        )}
        <div className="flex flex-wrap gap-1.5">
          {!isSlideMode ? (
            <>
              <button
                type="button"
                onClick={() => onInsertBlock('p')}
                className="h-7 px-2.5 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] text-[11px] font-medium inline-flex items-center gap-1"
              >
                <Plus className="w-3 h-3" /> Párrafo
              </button>
              <button
                type="button"
                onClick={() => onInsertBlock('h2')}
                className="h-7 px-2.5 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] text-[11px] font-medium inline-flex items-center gap-1"
              >
                <Heading2 className="w-3 h-3" /> Subtítulo
              </button>
              <button
                type="button"
                onClick={() => onInsertBlock('table')}
                className="h-7 px-2.5 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] text-[11px] font-medium inline-flex items-center gap-1"
              >
                <Table className="w-3 h-3 text-[var(--luma-accent)]" /> Tabla 3×3
              </button>
              <button
                type="button"
                onClick={onInsertImage}
                className="h-7 px-2.5 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] text-[11px] font-medium inline-flex items-center gap-1"
              >
                <ImagePlus className="w-3 h-3 text-[var(--luma-accent)]" /> Imagen
              </button>
              <button
                type="button"
                onClick={() => onInsertBlock('page_break')}
                className="h-7 px-2.5 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] text-[11px] font-medium inline-flex items-center gap-1"
              >
                <SeparatorHorizontal className="w-3 h-3" /> Salto página
              </button>
              <button
                type="button"
                onClick={() => onInsertBlock('hr')}
                className="h-7 px-2.5 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] text-[11px] font-medium inline-flex items-center gap-1"
              >
                <Minus className="w-3 h-3" /> Línea
              </button>
              <button
                type="button"
                onClick={onAddSection}
                className="h-7 px-2.5 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] text-[11px] font-medium inline-flex items-center gap-1"
              >
                <FilePlus2 className="w-3 h-3 text-[var(--luma-accent)]" /> Nueva sección
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onSlideAction('addTable')}
                className="h-7 px-2.5 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] text-[11px] font-medium inline-flex items-center gap-1"
              >
                <Table className="w-3 h-3 text-[var(--luma-accent)]" /> Tabla en lámina
              </button>
              <button
                type="button"
                onClick={() => onSlideAction('addImage')}
                className="h-7 px-2.5 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] text-[11px] font-medium inline-flex items-center gap-1"
              >
                <ImagePlus className="w-3 h-3 text-[var(--luma-accent)]" /> Imagen en lámina
              </button>
            </>
          )}
        </div>
      </div>

      {/* Contextual Table Controls */}
      {isTableActive && !isSlideMode && (
        <div className={compactRow ? 'flex items-center gap-1 pr-2 border-r border-[var(--luma-border)]' : 'p-2.5 rounded-lg border border-[var(--luma-border)] bg-[var(--luma-bg)] space-y-2'}>
          {!compactRow && (
            <div className="text-[11px] font-semibold text-[var(--luma-accent)]">
              Herramientas de tabla activa
            </div>
          )}
          <div className="flex flex-wrap gap-1">
            <button
              type="button"
              onClick={() => onTableAction('addRow')}
              className="h-7 px-2 rounded-md border border-[var(--luma-border)] bg-[var(--luma-surface)] hover:bg-[var(--luma-surface-alt)] text-[11px] inline-flex items-center gap-1"
            >
              <Rows2 className="w-3 h-3" /> + Fila
            </button>
            <button
              type="button"
              onClick={() => onTableAction('removeRow')}
              className="h-7 px-2 rounded-md border border-[var(--luma-border)] bg-[var(--luma-surface)] hover:bg-[var(--luma-surface-alt)] text-[11px]"
            >
              - Fila
            </button>
            <button
              type="button"
              onClick={() => onTableAction('addCol')}
              className="h-7 px-2 rounded-md border border-[var(--luma-border)] bg-[var(--luma-surface)] hover:bg-[var(--luma-surface-alt)] text-[11px] inline-flex items-center gap-1"
            >
              <Columns2 className="w-3 h-3" /> + Columna
            </button>
            <button
              type="button"
              onClick={() => onTableAction('removeCol')}
              className="h-7 px-2 rounded-md border border-[var(--luma-border)] bg-[var(--luma-surface)] hover:bg-[var(--luma-surface-alt)] text-[11px]"
            >
              - Columna
            </button>
            <button
              type="button"
              onClick={() => onTableAction('toggleHeader')}
              className="h-7 px-2 rounded-md border border-[var(--luma-border)] bg-[var(--luma-surface)] hover:bg-[var(--luma-surface-alt)] text-[11px]"
            >
              Encabezado
            </button>
          </div>
        </div>
      )}

      {/* Find & Replace */}
      <form
        onSubmit={runFindReplace}
        className={
          compactRow
            ? 'flex flex-wrap items-center gap-1.5'
            : 'p-2.5 rounded-lg border border-[var(--luma-border)] bg-[var(--luma-bg)] space-y-2'
        }
      >
        {!compactRow && (
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--luma-ink-muted)]">
            <Replace className="w-3.5 h-3.5" />
            <span>Buscar y reemplazar en documento</span>
          </div>
        )}
        <input
          value={findQuery}
          onChange={(e) => setFindQuery(e.target.value)}
          placeholder="Buscar..."
          className={`${compactRow ? 'w-28' : 'w-full'} h-7 px-2 rounded-md border border-[var(--luma-border)] bg-[var(--luma-surface)] text-[11px] outline-none`}
        />
        <input
          value={replaceText}
          onChange={(e) => setReplaceText(e.target.value)}
          placeholder="Reemplazar por..."
          className={`${compactRow ? 'w-28' : 'w-full'} h-7 px-2 rounded-md border border-[var(--luma-border)] bg-[var(--luma-surface)] text-[11px] outline-none`}
        />
        <div className="flex items-center justify-between gap-2">
          <label className="inline-flex items-center gap-1 text-[11px] text-[var(--luma-ink-muted)] cursor-pointer">
            <input
              type="checkbox"
              checked={caseSensitive}
              onChange={(e) => setCaseSensitive(e.target.checked)}
              className="accent-[var(--luma-accent)]"
            />
            <span>Mayús/min</span>
          </label>
          <button
            type="submit"
            disabled={!findQuery}
            className="h-7 px-2.5 rounded-md bg-[var(--luma-accent)] text-[var(--luma-on-accent)] text-[11px] font-semibold disabled:opacity-45"
          >
            Reemplazar todo
          </button>
        </div>
        {replaceFeedback && (
          <div className="text-[11px] font-medium text-[var(--luma-accent)]">{replaceFeedback}</div>
        )}
      </form>
    </div>
  );

  const renderPageOrSlideControls = (compactRow: boolean) => {
    if (isSlideMode && activeSlide) {
      return (
        <div className={compactRow ? 'flex flex-wrap items-center gap-2' : 'space-y-3'}>
          <div className={compactRow ? 'flex items-center gap-1 pr-2 border-r border-[var(--luma-border)]' : 'space-y-1.5'}>
            {!compactRow && (
              <div className="text-[11px] font-semibold text-[var(--luma-ink-muted)]">
                Gestión de diapositivas
              </div>
            )}
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => onSlideAction('add')}
                className="h-7 px-2.5 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] text-[11px] font-medium inline-flex items-center gap-1"
              >
                <Plus className="w-3 h-3" /> Nueva lámina
              </button>
              <button
                type="button"
                onClick={() => onSlideAction('duplicate')}
                className="h-7 px-2.5 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] text-[11px] font-medium inline-flex items-center gap-1"
              >
                <Copy className="w-3 h-3" /> Duplicar
              </button>
              <button
                type="button"
                onClick={() => onSlideAction('moveUp')}
                className="h-7 px-2 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] text-[11px]"
              >
                Subir
              </button>
              <button
                type="button"
                onClick={() => onSlideAction('moveDown')}
                className="h-7 px-2 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:bg-[var(--luma-surface-alt)] text-[11px]"
              >
                Bajar
              </button>
              <button
                type="button"
                onClick={() => onSlideAction('delete')}
                className="h-7 px-2 rounded-md border border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-500/10 text-[11px] inline-flex items-center gap-1"
              >
                <Trash2 className="w-3 h-3" /> Eliminar
              </button>
            </div>
          </div>

          <div className={compactRow ? 'flex items-center gap-1.5' : 'space-y-1.5'}>
            {!compactRow && (
              <div className="text-[11px] font-semibold text-[var(--luma-ink-muted)]">
                Paleta de la lámina
              </div>
            )}
            <div className="flex flex-wrap gap-1.5">
              {SLIDE_PALETTES.map((pal) => (
                <button
                  key={pal.label}
                  type="button"
                  onClick={() =>
                    onUpdateSlide({
                      bgColor: pal.bg,
                      textColor: pal.text,
                      accentColor: pal.accent,
                    })
                  }
                  className="h-7 px-2 rounded-md border border-[var(--luma-border)] text-[11px] font-medium inline-flex items-center gap-1.5"
                  style={{ backgroundColor: pal.bg, color: pal.text }}
                >
                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: pal.accent }} />
                  {pal.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className={compactRow ? 'flex flex-wrap items-center gap-2' : 'space-y-3'}>
        <div className={compactRow ? 'flex items-center gap-1.5' : 'grid grid-cols-2 gap-2'}>
          <label className="space-y-1 text-[11px]">
            {!compactRow && <span className="font-semibold text-[var(--luma-ink-muted)]">Tamaño papel</span>}
            <select
              value={pageSetup.pageSize}
              onChange={(e) =>
                onUpdatePageSetup({ pageSize: e.target.value as DocumentPageSetup['pageSize'] })
              }
              className="w-full h-7 px-2 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] text-[11px] outline-none"
            >
              <option value="A4">A4</option>
              <option value="LETTER">Carta</option>
              <option value="LEGAL">Oficio</option>
            </select>
          </label>

          <label className="space-y-1 text-[11px]">
            {!compactRow && <span className="font-semibold text-[var(--luma-ink-muted)]">Orientación</span>}
            <select
              value={pageSetup.orientation}
              onChange={(e) =>
                onUpdatePageSetup({ orientation: e.target.value as DocumentPageSetup['orientation'] })
              }
              className="w-full h-7 px-2 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] text-[11px] outline-none"
            >
              <option value="portrait">Vertical</option>
              <option value="landscape">Horizontal</option>
            </select>
          </label>
        </div>

        <label className={compactRow ? 'flex items-center gap-1 text-[11px]' : 'block space-y-1 text-[11px]'}>
          {!compactRow && <span className="font-semibold text-[var(--luma-ink-muted)]">Márgenes</span>}
          <select
            value={pageSetup.marginPreset}
            onChange={(e) =>
              onUpdatePageSetup({ marginPreset: e.target.value as DocumentPageSetup['marginPreset'] })
            }
            className="w-full h-7 px-2 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] text-[11px] outline-none"
          >
            <option value="normal">Normal (2.5 cm)</option>
            <option value="narrow">Estrecho (1.2 cm)</option>
            <option value="moderate">Moderado (1.9 cm)</option>
            <option value="wide">Amplio (3.2 cm)</option>
          </select>
        </label>

        <div className={compactRow ? 'flex items-center gap-1.5' : 'space-y-2'}>
          <input
            value={pageSetup.headerText ?? ''}
            onChange={(e) => onUpdatePageSetup({ headerText: e.target.value })}
            placeholder="Encabezado de página..."
            className={`${compactRow ? 'w-36' : 'w-full'} h-7 px-2 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] text-[11px] outline-none`}
          />
          <input
            value={pageSetup.footerText ?? ''}
            onChange={(e) => onUpdatePageSetup({ footerText: e.target.value })}
            placeholder="Pie de página..."
            className={`${compactRow ? 'w-36' : 'w-full'} h-7 px-2 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] text-[11px] outline-none`}
          />
          <label className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer">
            <input
              type="checkbox"
              checked={pageSetup.showPageNumbers !== false}
              onChange={(e) => onUpdatePageSetup({ showPageNumbers: e.target.checked })}
              className="accent-[var(--luma-accent)]"
            />
            <span>Numerar páginas</span>
          </label>
        </div>
      </div>
    );
  };

  const renderExportControls = (compactRow: boolean) => (
    <div className={compactRow ? 'flex flex-wrap items-center gap-1.5' : 'space-y-3'}>
      {!compactRow && (
        <div className="text-[11px] text-[var(--luma-ink-muted)] leading-relaxed">
          Exporta el documento editado manteniendo títulos, estilos, tablas, imágenes y configuración de página.
        </div>
      )}
      <div className={compactRow ? 'flex flex-wrap items-center gap-1.5' : 'grid grid-cols-1 gap-1.5'}>
        {(
          [
            { id: 'docx', label: 'Word (.docx)', desc: 'Documento editable OOXML' },
            { id: 'pptx', label: 'PowerPoint (.pptx)', desc: 'Presentación 16:9 editable' },
            { id: 'pdf', label: 'PDF (.pdf)', desc: 'Documento paginado listo para imprimir' },
            { id: 'html', label: 'Página Web (.html)', desc: 'Documento HTML estilizado' },
            { id: 'md', label: 'Markdown (.md)', desc: 'Texto plano estructurado' },
          ] as const
        ).map((exp) => (
          <button
            key={exp.id}
            type="button"
            disabled={exportingTarget === exp.id}
            onClick={() => onExportAs(exp.id)}
            className={
              compactRow
                ? 'h-7 px-2.5 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:border-[var(--luma-accent)] text-[11px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50'
                : 'w-full px-3 py-2 rounded-lg border border-[var(--luma-border)] bg-[var(--luma-bg)] hover:border-[var(--luma-accent)] text-left flex items-center justify-between gap-2 disabled:opacity-50'
            }
          >
            <div>
              <div className="text-xs font-semibold flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-[var(--luma-accent)] shrink-0" />
                <span>{exportingTarget === exp.id ? 'Exportando...' : exp.label}</span>
              </div>
              {!compactRow && (
                <div className="text-[10px] text-[var(--luma-ink-muted)] mt-0.5">{exp.desc}</div>
              )}
            </div>
            {!compactRow && <Download className="w-3.5 h-3.5 text-[var(--luma-ink-muted)] shrink-0" />}
          </button>
        ))}
      </div>
    </div>
  );

  if (layout === 'topbar') {
    return (
      <div className="border-b border-[var(--luma-border)] bg-[var(--luma-surface)] px-3 md:px-4 py-2 space-y-2 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            {tabItems.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`h-7 px-2.5 rounded-md text-xs font-medium transition-colors ${
                  activeTab === t.id
                    ? 'bg-[var(--luma-accent-soft)] text-[var(--luma-accent)] font-semibold'
                    : 'text-[var(--luma-ink-muted)] hover:text-[var(--luma-ink)] hover:bg-[var(--luma-surface-alt)]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 text-[11px] text-[var(--luma-ink-muted)] tabular-nums">
            <span className="hidden sm:inline">
              {totalWords} palabras · {totalChars} caract. · ~{estPages} {isSlideMode ? 'lám.' : 'págs.'}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={!canUndo}
                onClick={onUndo}
                title="Deshacer cambio"
                className="h-7 w-7 rounded-md border border-[var(--luma-border)] flex items-center justify-center hover:bg-[var(--luma-surface-alt)] disabled:opacity-40"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={!canRedo}
                onClick={onRedo}
                title="Rehacer cambio"
                className="h-7 w-7 rounded-md border border-[var(--luma-border)] flex items-center justify-center hover:bg-[var(--luma-surface-alt)] disabled:opacity-40"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={onToggleLayout}
                title="Cambiar a panel lateral derecho"
                className="h-7 px-2 rounded-md border border-[var(--luma-border)] hover:bg-[var(--luma-surface-alt)] text-[11px] font-medium inline-flex items-center gap-1 text-[var(--luma-ink)]"
              >
                <LayoutPanelLeft className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Panel lateral</span>
              </button>
            </div>
          </div>
        </div>

        <div className="pt-1 border-t border-[var(--luma-border)]/70">
          {activeTab === 'format' && renderFormatControls(true)}
          {activeTab === 'insert' && renderInsertControls(true)}
          {activeTab === 'page' && renderPageOrSlideControls(true)}
          {activeTab === 'export' && renderExportControls(true)}
        </div>
      </div>
    );
  }

  // Default: Right-side properties panel
  return (
    <aside className="w-[300px] shrink-0 h-full border-l border-[var(--luma-border)] bg-[var(--luma-surface)] flex flex-col">
      <div className="px-3 py-2 border-b border-[var(--luma-border)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-xs font-bold tracking-tight truncate">Editor Luma</span>
          <span className="text-[10px] text-[var(--luma-ink-muted)] tabular-nums">
            · {totalWords} pal.
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            title="Deshacer"
            className="h-6 w-6 rounded border border-[var(--luma-border)] flex items-center justify-center hover:bg-[var(--luma-surface-alt)] disabled:opacity-35"
          >
            <Undo2 className="w-3 h-3" />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={onRedo}
            title="Rehacer"
            className="h-6 w-6 rounded border border-[var(--luma-border)] flex items-center justify-center hover:bg-[var(--luma-surface-alt)] disabled:opacity-35"
          >
            <Redo2 className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={onToggleLayout}
            title="Cambiar a barra superior estilo Word"
            className="h-6 px-1.5 rounded border border-[var(--luma-border)] hover:bg-[var(--luma-surface-alt)] text-[10px] font-medium inline-flex items-center gap-1"
          >
            <LayoutPanelTop className="w-3 h-3" />
            <span>Barra</span>
          </button>
        </div>
      </div>

      <div className="p-1.5 border-b border-[var(--luma-border)] grid grid-cols-4 gap-1 text-[11px] font-medium">
        {tabItems.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={`py-1.5 px-1 rounded-md text-center truncate transition-colors ${
              activeTab === t.id
                ? 'bg-[var(--luma-accent-soft)] text-[var(--luma-accent)] font-semibold'
                : 'text-[var(--luma-ink-muted)] hover:bg-[var(--luma-surface-alt)]'
            }`}
          >
            {t.id === 'insert' ? 'Insertar' : t.label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-3 text-xs space-y-4">
        {activeTab === 'format' && renderFormatControls(false)}
        {activeTab === 'insert' && renderInsertControls(false)}
        {activeTab === 'page' && renderPageOrSlideControls(false)}
        {activeTab === 'export' && renderExportControls(false)}
      </div>

      <div className="px-3 py-2 border-t border-[var(--luma-border)] bg-[var(--luma-bg)] flex items-center justify-between text-[11px] text-[var(--luma-ink-muted)] tabular-nums">
        <span>{totalWords} palabras · {totalChars} caract.</span>
        <span>~{estPages} {isSlideMode ? 'lám.' : 'págs.'}</span>
      </div>
    </aside>
  );
};

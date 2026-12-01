import type {
  BlockType,
  DocumentPageSetup,
  LumaDocument,
  ParsedBlock,
  ParsedChapter,
  ParsedTableRow,
  SlidePage,
  TextRun,
} from '../types.ts';

export function editorUid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export const DEFAULT_DOCUMENT_PAGE_SETUP: DocumentPageSetup = {
  pageSize: 'A4',
  orientation: 'portrait',
  marginPreset: 'normal',
  headerText: '',
  footerText: '',
  showPageNumbers: true,
};

export function getEffectivePageSetup(doc: LumaDocument): DocumentPageSetup {
  return {
    ...DEFAULT_DOCUMENT_PAGE_SETUP,
    ...(doc.pageSetup ?? {}),
  };
}

export function getPageDimensionsPx(setup: DocumentPageSetup): {
  widthPx: number;
  minHeightPx: number;
  paddingX: number;
  paddingY: number;
} {
  // Base 96dpi logical page ratio
  let w = 794; // A4 portrait
  let h = 1123;
  if (setup.pageSize === 'LETTER') {
    w = 816;
    h = 1056;
  } else if (setup.pageSize === 'LEGAL') {
    w = 816;
    h = 1344;
  }
  if (setup.orientation === 'landscape') {
    const tmp = w;
    w = h;
    h = tmp;
  }

  let paddingX = 72;
  let paddingY = 64;
  if (setup.marginPreset === 'narrow') {
    paddingX = 36;
    paddingY = 36;
  } else if (setup.marginPreset === 'moderate') {
    paddingX = 54;
    paddingY = 56;
  } else if (setup.marginPreset === 'wide') {
    paddingX = 96;
    paddingY = 76;
  }

  return { widthPx: w, minHeightPx: h, paddingX, paddingY };
}

export function countDocumentWords(chapters: ParsedChapter[], slides?: SlidePage[]): number {
  let total = 0;
  for (const ch of chapters) {
    for (const b of ch.blocks) {
      if (b.text) {
        total += b.text.trim().split(/\s+/).filter(Boolean).length;
      }
      if (b.tableRows) {
        for (const r of b.tableRows) {
          for (const c of r.cells) {
            total += c.text.trim().split(/\s+/).filter(Boolean).length;
          }
        }
      }
    }
  }
  if (slides) {
    for (const s of slides) {
      total += [s.title, s.subtitle ?? '', ...s.bullets, s.notes]
        .join(' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean).length;
      s.tables?.forEach((tbl) => {
        tbl.forEach((row) => {
          row.forEach((cell) => {
            total += cell.trim().split(/\s+/).filter(Boolean).length;
          });
        });
      });
    }
  }
  return Math.max(1, total);
}

export function countDocumentCharacters(chapters: ParsedChapter[], slides?: SlidePage[]): number {
  let total = 0;
  for (const ch of chapters) {
    for (const b of ch.blocks) {
      if (b.text) total += b.text.length;
      if (b.tableRows) {
        for (const r of b.tableRows) {
          for (const c of r.cells) total += c.text.length;
        }
      }
    }
  }
  if (slides) {
    for (const s of slides) {
      total += s.title.length + (s.subtitle?.length ?? 0) + s.bullets.join('').length;
    }
  }
  return total;
}

export function recomputeDocumentMetrics(doc: LumaDocument): LumaDocument {
  const totalWords = countDocumentWords(doc.chapters, doc.slides);
  const badgeTag = doc.slides
    ? `PPTX · ${doc.slides.length} ${doc.slides.length === 1 ? 'lámina' : 'láminas'}`
    : doc.badgeTag;
  return {
    ...doc,
    totalWords,
    badgeTag,
    updatedAt: Date.now(),
    syncState: doc.driveFileId ? 'pending' : doc.syncState,
  };
}

export function syncSlidesToChapters(slides: SlidePage[]): ParsedChapter[] {
  return slides.map((s) => {
    const blocks: ParsedBlock[] = [{ id: editorUid('b'), type: 'h1', text: s.title }];
    if (s.subtitle?.trim()) {
      blocks.push({ id: editorUid('b'), type: 'h2', text: s.subtitle.trim() });
    }
    s.bullets.forEach((line) => {
      if (line.trim()) {
        blocks.push({ id: editorUid('b'), type: 'list', text: line });
      }
    });
    s.tables?.forEach((tbl) => {
      if (tbl.length > 0) {
        blocks.push({
          id: editorUid('tbl'),
          type: 'table',
          text: tbl.map((r) => r.join(' | ')).join('\n'),
          tableRows: tbl.map((row, rIdx) => ({
            cells: row.map((text) => ({ text, isHeader: rIdx === 0 })),
          })),
        });
      }
    });
    s.images?.forEach((src) => {
      blocks.push({
        id: editorUid('img'),
        type: 'image',
        text: s.title,
        imageDataUrl: src,
      });
    });
    return {
      id: editorUid('ch'),
      title: s.title || 'Diapositiva',
      blocks,
    };
  });
}

export function getBlockRuns(block: ParsedBlock): TextRun[] {
  if (block.runs && block.runs.length > 0) {
    return block.runs.map((r) => ({ ...r }));
  }
  return [{ text: block.text ?? '' }];
}

function sameRunStyle(a: TextRun, b: TextRun): boolean {
  return (
    Boolean(a.bold) === Boolean(b.bold) &&
    Boolean(a.italic) === Boolean(b.italic) &&
    Boolean(a.underline) === Boolean(b.underline) &&
    Boolean(a.strikethrough) === Boolean(b.strikethrough) &&
    Boolean(a.code) === Boolean(b.code) &&
    Boolean(a.superscript) === Boolean(b.superscript) &&
    Boolean(a.subscript) === Boolean(b.subscript) &&
    (a.color ?? '') === (b.color ?? '') &&
    (a.highlightColor ?? '') === (b.highlightColor ?? '') &&
    (a.fontSizePt ?? 0) === (b.fontSizePt ?? 0) &&
    (a.fontFamily ?? '') === (b.fontFamily ?? '')
  );
}

export function normalizeTextRuns(runs: TextRun[]): TextRun[] {
  const cleaned: TextRun[] = [];
  for (const raw of runs) {
    if (!raw.text) continue;
    const item: TextRun = { text: raw.text };
    if (raw.bold) item.bold = true;
    if (raw.italic) item.italic = true;
    if (raw.underline) item.underline = true;
    if (raw.strikethrough) item.strikethrough = true;
    if (raw.code) item.code = true;
    if (raw.superscript) item.superscript = true;
    if (raw.subscript) item.subscript = true;
    if (raw.color) item.color = raw.color;
    if (raw.highlightColor) item.highlightColor = raw.highlightColor;
    if (raw.fontSizePt) item.fontSizePt = raw.fontSizePt;
    if (raw.fontFamily) item.fontFamily = raw.fontFamily;

    const prev = cleaned[cleaned.length - 1];
    if (prev && sameRunStyle(prev, item)) {
      prev.text += item.text;
    } else {
      cleaned.push(item);
    }
  }
  return cleaned;
}

export type RunStylePatch = Partial<Omit<TextRun, 'text'>>;

export function applyStyleToBlockRuns(
  block: ParsedBlock,
  patch: RunStylePatch,
  range?: { start: number; end: number }
): ParsedBlock {
  const baseRuns = getBlockRuns(block);
  const fullText = baseRuns.map((r) => r.text).join('');
  if (!fullText) {
    return block;
  }

  const start = range ? Math.max(0, Math.min(fullText.length, range.start)) : 0;
  const end = range ? Math.max(start, Math.min(fullText.length, range.end)) : fullText.length;
  const applyWholeBlock = !range || start === end;

  if (applyWholeBlock) {
    const nextRuns = normalizeTextRuns(
      baseRuns.map((r) => {
        const merged: TextRun = { ...r, ...patch };
        if (patch.superscript) merged.subscript = false;
        if (patch.subscript) merged.superscript = false;
        return merged;
      })
    );
    return {
      ...block,
      text: fullText,
      runs: nextRuns.length > 0 ? nextRuns : undefined,
    };
  }

  // Split runs along [start, end)
  const out: TextRun[] = [];
  let cursor = 0;
  for (const run of baseRuns) {
    const rStart = cursor;
    const rEnd = cursor + run.text.length;
    cursor = rEnd;

    if (rEnd <= start || rStart >= end) {
      out.push({ ...run });
      continue;
    }

    const sliceStart = Math.max(start, rStart) - rStart;
    const sliceEnd = Math.min(end, rEnd) - rStart;

    if (sliceStart > 0) {
      out.push({ ...run, text: run.text.slice(0, sliceStart) });
    }
    const mid: TextRun = { ...run, ...patch, text: run.text.slice(sliceStart, sliceEnd) };
    if (patch.superscript) mid.subscript = false;
    if (patch.subscript) mid.superscript = false;
    out.push(mid);

    if (sliceEnd < run.text.length) {
      out.push({ ...run, text: run.text.slice(sliceEnd) });
    }
  }

  const normalized = normalizeTextRuns(out);
  return {
    ...block,
    text: fullText,
    runs: normalized.length > 0 ? normalized : undefined,
  };
}

/**
 * Updates block plain text while preserving existing inline runs if editing inline
 * or smoothly adjusting single-style runs.
 */
export function updateBlockTextPreservingStyle(block: ParsedBlock, nextText: string): ParsedBlock {
  const existingRuns = block.runs;
  if (!existingRuns || existingRuns.length === 0) {
    return { ...block, text: nextText };
  }
  if (existingRuns.length === 1) {
    return {
      ...block,
      text: nextText,
      runs: [{ ...existingRuns[0], text: nextText }],
    };
  }
  // If multi-run block had its plain text edited, rebuild runs proportionally by common prefix/suffix
  const oldText = existingRuns.map((r) => r.text).join('');
  if (oldText === nextText) return block;

  let prefix = 0;
  const minLen = Math.min(oldText.length, nextText.length);
  while (prefix < minLen && oldText[prefix] === nextText[prefix]) prefix++;

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    oldText[oldText.length - 1 - suffix] === nextText[nextText.length - 1 - suffix]
  ) {
    suffix++;
  }

  const inserted = nextText.slice(prefix, nextText.length - suffix);
  const oldRemovedEnd = oldText.length - suffix;

  const updated: TextRun[] = [];
  let cursor = 0;
  let insertedDone = false;

  for (const run of existingRuns) {
    const rStart = cursor;
    const rEnd = cursor + run.text.length;
    cursor = rEnd;

    if (rEnd <= prefix) {
      updated.push({ ...run });
    } else if (rStart >= oldRemovedEnd) {
      if (!insertedDone && inserted) {
        updated.push({ ...run, text: inserted });
        insertedDone = true;
      }
      updated.push({ ...run });
    } else {
      const before = prefix > rStart ? run.text.slice(0, prefix - rStart) : '';
      const after = oldRemovedEnd < rEnd ? run.text.slice(oldRemovedEnd - rStart) : '';
      let chunk = before;
      if (!insertedDone) {
        chunk += inserted;
        insertedDone = true;
      }
      chunk += after;
      if (chunk) updated.push({ ...run, text: chunk });
    }
  }

  if (!insertedDone && inserted) {
    const lastStyle = existingRuns[existingRuns.length - 1];
    updated.push({ ...lastStyle, text: inserted });
  }

  const normalized = normalizeTextRuns(updated);
  return {
    ...block,
    text: nextText,
    runs: normalized.length > 0 ? normalized : undefined,
  };
}

export function clearRunsFormatting(block: ParsedBlock): ParsedBlock {
  return {
    ...block,
    runs: undefined,
  };
}

export function getDominantBlockRunStyle(
  block: ParsedBlock,
  range?: { start: number; end: number }
): Omit<TextRun, 'text'> {
  const runs = getBlockRuns(block);
  if (runs.length === 0) return {};
  if (range && range.end > range.start) {
    let cursor = 0;
    for (const run of runs) {
      const rEnd = cursor + run.text.length;
      if (rEnd > range.start) {
        const { text: _t, ...rest } = run;
        return rest;
      }
      cursor = rEnd;
    }
  }
  const { text: _t, ...first } = runs[0];
  return first;
}

export function createDefaultTableRows(rows = 3, cols = 3): ParsedTableRow[] {
  return Array.from({ length: rows }, (_, rIdx) => ({
    cells: Array.from({ length: cols }, (_, cIdx) => ({
      text: rIdx === 0 ? `Columna ${cIdx + 1}` : '',
      isHeader: rIdx === 0,
    })),
  }));
}

export function summarizeTableRows(tableRows: ParsedTableRow[]): string {
  return tableRows.map((r) => r.cells.map((c) => c.text).join(' | ')).join('\n');
}

export function updateTableCell(
  block: ParsedBlock,
  rowIndex: number,
  colIndex: number,
  text: string
): ParsedBlock {
  const tableRows = (block.tableRows ?? []).map((row, rIdx) =>
    rIdx === rowIndex
      ? {
          cells: row.cells.map((cell, cIdx) => (cIdx === colIndex ? { ...cell, text } : cell)),
        }
      : row
  );
  return {
    ...block,
    tableRows,
    text: summarizeTableRows(tableRows),
  };
}

export function addTableRow(block: ParsedBlock): ParsedBlock {
  const current = block.tableRows ?? createDefaultTableRows(2, 2);
  const cols = Math.max(1, current[0]?.cells.length ?? 2);
  const tableRows: ParsedTableRow[] = [
    ...current,
    { cells: Array.from({ length: cols }, () => ({ text: '', isHeader: false })) },
  ];
  return { ...block, tableRows, text: summarizeTableRows(tableRows) };
}

export function removeTableRow(block: ParsedBlock, rowIndex?: number): ParsedBlock {
  const current = block.tableRows ?? [];
  if (current.length <= 1) return block;
  const target = typeof rowIndex === 'number' ? rowIndex : current.length - 1;
  const tableRows = current.filter((_, idx) => idx !== target);
  return { ...block, tableRows, text: summarizeTableRows(tableRows) };
}

export function addTableColumn(block: ParsedBlock): ParsedBlock {
  const current = block.tableRows ?? createDefaultTableRows(2, 2);
  const colNum = (current[0]?.cells.length ?? 0) + 1;
  const tableRows = current.map((row, rIdx) => ({
    cells: [
      ...row.cells,
      {
        text: rIdx === 0 && row.cells.some((c) => c.isHeader) ? `Columna ${colNum}` : '',
        isHeader: rIdx === 0 && row.cells.some((c) => c.isHeader),
      },
    ],
  }));
  return { ...block, tableRows, text: summarizeTableRows(tableRows) };
}

export function removeTableColumn(block: ParsedBlock): ParsedBlock {
  const current = block.tableRows ?? [];
  const colCount = current[0]?.cells.length ?? 0;
  if (colCount <= 1) return block;
  const tableRows = current.map((row) => ({
    cells: row.cells.slice(0, -1),
  }));
  return { ...block, tableRows, text: summarizeTableRows(tableRows) };
}

export function toggleTableHeaderRow(block: ParsedBlock): ParsedBlock {
  const current = block.tableRows ?? [];
  if (current.length === 0) return block;
  const hasHeader = current[0].cells.some((c) => c.isHeader);
  const tableRows = current.map((row, rIdx) =>
    rIdx === 0
      ? { cells: row.cells.map((c) => ({ ...c, isHeader: !hasHeader })) }
      : row
  );
  return { ...block, tableRows, text: summarizeTableRows(tableRows) };
}

export function updateChapterBlocks(
  doc: LumaDocument,
  chapterIndex: number,
  updater: (blocks: ParsedBlock[]) => ParsedBlock[]
): LumaDocument {
  const safeIndex = Math.max(0, Math.min(doc.chapters.length - 1, chapterIndex));
  const chapters = doc.chapters.map((ch, idx) =>
    idx === safeIndex ? { ...ch, blocks: updater(ch.blocks) } : ch
  );
  return recomputeDocumentMetrics({ ...doc, chapters });
}

export function updateBlockInChapter(
  doc: LumaDocument,
  chapterIndex: number,
  blockId: string,
  updater: (block: ParsedBlock) => ParsedBlock
): LumaDocument {
  return updateChapterBlocks(doc, chapterIndex, (blocks) =>
    blocks.map((b) => (b.id === blockId ? updater(b) : b))
  );
}

export function insertBlockAfter(
  doc: LumaDocument,
  chapterIndex: number,
  afterBlockId: string | null,
  newBlock: ParsedBlock
): LumaDocument {
  return updateChapterBlocks(doc, chapterIndex, (blocks) => {
    if (!afterBlockId) return [...blocks, newBlock];
    const idx = blocks.findIndex((b) => b.id === afterBlockId);
    if (idx === -1) return [...blocks, newBlock];
    return [...blocks.slice(0, idx + 1), newBlock, ...blocks.slice(idx + 1)];
  });
}

export function deleteBlockInChapter(
  doc: LumaDocument,
  chapterIndex: number,
  blockId: string
): LumaDocument {
  return updateChapterBlocks(doc, chapterIndex, (blocks) => {
    const filtered = blocks.filter((b) => b.id !== blockId);
    return filtered.length > 0
      ? filtered
      : [{ id: editorUid('p'), type: 'p', text: '' }];
  });
}

export function moveBlockInChapter(
  doc: LumaDocument,
  chapterIndex: number,
  blockId: string,
  direction: 'up' | 'down'
): LumaDocument {
  return updateChapterBlocks(doc, chapterIndex, (blocks) => {
    const idx = blocks.findIndex((b) => b.id === blockId);
    if (idx === -1) return blocks;
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= blocks.length) return blocks;
    const copy = [...blocks];
    const tmp = copy[idx];
    copy[idx] = copy[swapIdx];
    copy[swapIdx] = tmp;
    return copy;
  });
}

export function convertBlockType(block: ParsedBlock, nextType: BlockType): ParsedBlock {
  if (nextType === 'table' && !block.tableRows) {
    const tableRows = createDefaultTableRows(3, 3);
    return {
      ...block,
      type: 'table',
      tableRows,
      text: summarizeTableRows(tableRows),
      runs: undefined,
    };
  }
  return {
    ...block,
    type: nextType,
    listIndex: nextType === 'ordered_list' ? block.listIndex ?? 1 : undefined,
    listLevel: nextType === 'list' || nextType === 'ordered_list' ? block.listLevel ?? 0 : undefined,
  };
}

export function createNewSectionChapter(
  doc: LumaDocument,
  title = `Sección ${doc.chapters.length + 1}`
): { doc: LumaDocument; newIndex: number } {
  const newChapter: ParsedChapter = {
    id: editorUid('ch'),
    title,
    blocks: [
      { id: editorUid('h'), type: 'h1', text: title },
      { id: editorUid('p'), type: 'p', text: '' },
    ],
  };
  const nextChapters = [...doc.chapters, newChapter];
  return {
    doc: recomputeDocumentMetrics({ ...doc, chapters: nextChapters }),
    newIndex: nextChapters.length - 1,
  };
}

export function createBlankSlide(index: number): SlidePage {
  return {
    id: editorUid('slide'),
    title: `Diapositiva ${index + 1}`,
    subtitle: '',
    bgColor: '#FFFCF6',
    textColor: '#1A2233',
    accentColor: '#2B64F5',
    bullets: ['Punto clave'],
    notes: '',
  };
}

export function updateSlidesWithSync(
  doc: LumaDocument,
  updater: (slides: SlidePage[]) => SlidePage[]
): LumaDocument {
  const current = doc.slides && doc.slides.length > 0 ? doc.slides : [createBlankSlide(0)];
  const nextSlides = updater(current);
  const safeSlides = nextSlides.length > 0 ? nextSlides : [createBlankSlide(0)];
  const nextChapters = syncSlidesToChapters(safeSlides);
  return recomputeDocumentMetrics({
    ...doc,
    slides: safeSlides,
    chapters: nextChapters,
  });
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function findAndReplaceInDocument(
  doc: LumaDocument,
  query: string,
  replacement: string,
  options: { caseSensitive?: boolean } = {}
): { doc: LumaDocument; replacements: number } {
  const trimmed = query;
  if (!trimmed) return { doc, replacements: 0 };

  const flags = options.caseSensitive ? 'g' : 'gi';
  const regex = new RegExp(escapeRegExp(trimmed), flags);
  let count = 0;

  const replaceString = (input: string): string => {
    if (!input) return input;
    return input.replace(regex, () => {
      count += 1;
      return replacement;
    });
  };

  const nextChapters = doc.chapters.map((ch) => ({
    ...ch,
    title: replaceString(ch.title),
    blocks: ch.blocks.map((blk) => {
      let nextBlk = { ...blk };
      if (blk.runs && blk.runs.length > 0) {
        const nextRuns = normalizeTextRuns(
          blk.runs.map((r) => ({
            ...r,
            text: replaceString(r.text),
          }))
        );
        nextBlk.runs = nextRuns;
        nextBlk.text = nextRuns.map((r) => r.text).join('');
      } else {
        nextBlk.text = replaceString(blk.text);
      }
      if (blk.tableRows) {
        const tableRows = blk.tableRows.map((row) => ({
          cells: row.cells.map((cell) => ({
            ...cell,
            text: replaceString(cell.text),
          })),
        }));
        nextBlk.tableRows = tableRows;
        nextBlk.text = summarizeTableRows(tableRows);
      }
      return nextBlk;
    }),
  }));

  const nextSlides = doc.slides?.map((s) => ({
    ...s,
    title: replaceString(s.title),
    subtitle: s.subtitle ? replaceString(s.subtitle) : s.subtitle,
    bullets: s.bullets.map((b) => replaceString(b)),
    notes: replaceString(s.notes),
    tables: s.tables?.map((tbl) => tbl.map((row) => row.map((cell) => replaceString(cell)))),
  }));

  const updated = recomputeDocumentMetrics({
    ...doc,
    chapters: nextChapters,
    ...(nextSlides ? { slides: nextSlides } : {}),
  });

  return { doc: updated, replacements: count };
}

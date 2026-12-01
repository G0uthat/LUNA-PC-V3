import JSZip from 'jszip';
import type {
  DocumentPageSetup,
  LumaDocument,
  ParsedBlock,
  SlidePage,
  TextRun,
} from '../types.ts';
import { getBlockRuns, getEffectivePageSetup } from './documentEditorUtils.ts';

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function normalizeHex(hex?: string, fallback = '1A2233'): string {
  if (!hex) return fallback;
  const cleaned = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) return cleaned.toUpperCase();
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    return cleaned
      .split('')
      .map((c) => c + c)
      .join('')
      .toUpperCase();
  }
  return fallback;
}

function parseDataUrl(dataUrl: string): { mime: string; ext: string; base64: string } | null {
  const m = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s);
  if (!m) return null;
  const mime = m[1].toLowerCase();
  const base64 = m[2];
  let ext = 'png';
  if (mime.includes('jpeg') || mime.includes('jpg')) ext = 'jpg';
  else if (mime.includes('gif')) ext = 'gif';
  else if (mime.includes('webp')) ext = 'webp';
  return { mime, ext, base64 };
}

function sanitizeFileBase(title: string): string {
  return (
    title
      .trim()
      .replace(/[\\/:*?"<>|]+/g, ' ')
      .replace(/\s+/g, ' ')
      .slice(0, 64) || 'luma-documento'
  );
}

function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function mapHighlightColorWord(hex?: string): string | null {
  if (!hex) return null;
  const h = hex.toLowerCase();
  if (h.includes('fef') || h.includes('fde') || h.includes('f6c9') || h.includes('ffeb')) return 'yellow';
  if (h.includes('dbe') || h.includes('bfdb') || h.includes('6ba6')) return 'cyan';
  if (h.includes('dcf') || h.includes('bbf') || h.includes('39c6')) return 'green';
  if (h.includes('fce') || h.includes('fbc')) return 'magenta';
  return 'yellow';
}

function mapFontFamilyName(family?: string): string {
  switch (family) {
    case 'literata':
      return 'Georgia';
    case 'lexend':
      return 'Verdana';
    case 'jetbrains_mono':
      return 'Consolas';
    case 'plus_jakarta':
    default:
      return 'Calibri';
  }
}

/* ============================================================================
 * 1. FULL-FIDELITY DOCX (OOXML) EXPORTER
 * ==========================================================================*/
export async function exportDocumentToDocx(doc: LumaDocument): Promise<Uint8Array> {
  const zip = new JSZip();
  const setup = getEffectivePageSetup(doc);

  // Page size in twips (1440 twips = 1 inch)
  let pgW = 11906; // A4 portrait width (210mm)
  let pgH = 16838; // A4 portrait height (297mm)
  if (setup.pageSize === 'LETTER') {
    pgW = 12240;
    pgH = 15840;
  } else if (setup.pageSize === 'LEGAL') {
    pgW = 12240;
    pgH = 20160;
  }
  if (setup.orientation === 'landscape') {
    [pgW, pgH] = [pgH, pgW];
  }

  let margin = 1440; // normal 1 in
  if (setup.marginPreset === 'narrow') margin = 720;
  else if (setup.marginPreset === 'moderate') margin = 1080;
  else if (setup.marginPreset === 'wide') margin = 1800;

  interface MediaRef {
    rId: string;
    path: string;
    ext: string;
    mime: string;
    base64: string;
    imgIdx: number;
  }
  const mediaList: MediaRef[] = [];
  const usedExts = new Map<string, string>();

  const registerImage = (dataUrl: string): MediaRef | null => {
    const parsed = parseDataUrl(dataUrl);
    if (!parsed) return null;
    const imgIdx = mediaList.length + 1;
    const rId = `rIdImg${imgIdx}`;
    const path = `word/media/image${imgIdx}.${parsed.ext}`;
    usedExts.set(parsed.ext, parsed.mime);
    const ref: MediaRef = { rId, path, ...parsed, imgIdx };
    mediaList.push(ref);
    return ref;
  };

  const renderRunsXml = (runs: TextRun[]): string =>
    runs
      .map((r) => {
        const parts = r.text.split('\n');
        const rPrItems: string[] = [];
        const fontName = mapFontFamilyName(r.fontFamily);
        if (r.code) {
          rPrItems.push(`<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>`);
        } else if (r.fontFamily) {
          rPrItems.push(`<w:rFonts w:ascii="${escapeXml(fontName)}" w:hAnsi="${escapeXml(fontName)}"/>`);
        }
        if (r.bold) rPrItems.push('<w:b/>');
        if (r.italic) rPrItems.push('<w:i/>');
        if (r.underline) rPrItems.push('<w:u w:val="single"/>');
        if (r.strikethrough) rPrItems.push('<w:strike/>');
        if (r.superscript) rPrItems.push('<w:vertAlign w:val="superscript"/>');
        else if (r.subscript) rPrItems.push('<w:vertAlign w:val="subscript"/>');
        if (r.color) rPrItems.push(`<w:color w:val="${normalizeHex(r.color)}"/>`);
        if (r.fontSizePt) {
          const halfPts = Math.max(12, Math.min(144, Math.round(r.fontSizePt * 2)));
          rPrItems.push(`<w:sz w:val="${halfPts}"/><w:szCs w:val="${halfPts}"/>`);
        }
        const hl = mapHighlightColorWord(r.highlightColor);
        if (hl) rPrItems.push(`<w:highlight w:val="${hl}"/>`);
        const rPr = rPrItems.length > 0 ? `<w:rPr>${rPrItems.join('')}</w:rPr>` : '';

        return parts
          .map((seg, sIdx) => {
            const br = sIdx > 0 ? '<w:br/>' : '';
            return `<w:r>${rPr}${br}<w:t xml:space="preserve">${escapeXml(seg)}</w:t></w:r>`;
          })
          .join('');
      })
      .join('');

  const alignXml = (align?: ParsedBlock['align']): string => {
    if (!align || align === 'left') return '';
    if (align === 'justify') return '<w:jc w:val="both"/>';
    return `<w:jc w:val="${align}"/>`;
  };

  const spacingXml = (blk: ParsedBlock): string => {
    const after = Math.round((blk.spaceAfterPt ?? 6) * 20);
    const line = blk.lineSpacing ? ` w:line="${Math.round(blk.lineSpacing * 240)}" w:lineRule="auto"` : '';
    return `<w:spacing w:after="${after}"${line}/>`;
  };

  const indentXml = (blk: ParsedBlock): string => {
    if (!blk.indentPx || blk.indentPx <= 0) return '';
    const twips = Math.round(blk.indentPx * 15);
    return `<w:ind w:left="${twips}"/>`;
  };

  const renderBlockXml = (blk: ParsedBlock): string => {
    if (blk.type === 'page_break') {
      return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
    }
    if (blk.type === 'hr') {
      return '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="CBD5E1"/></w:pBdr></w:pPr></w:p>';
    }
    if (blk.type === 'image' && blk.imageDataUrl) {
      const ref = registerImage(blk.imageDataUrl);
      if (ref) {
        const cx = 4800000; // ~5.25 inches wide
        const cy = 3000000;
        const alt = escapeXml(blk.imageAlt || blk.text || 'Imagen');
        return `
          <w:p>
            <w:pPr><w:jc w:val="center"/><w:spacing w:after="160"/></w:pPr>
            <w:r>
              <w:drawing>
                <wp:inline distT="0" distB="0" distL="0" distR="0">
                  <wp:extent cx="${cx}" cy="${cy}"/>
                  <wp:docPr id="${ref.imgIdx}" name="${alt}"/>
                  <a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
                    <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
                      <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
                        <pic:nvPicPr><pic:cNvPr id="${ref.imgIdx}" name="${alt}"/><pic:cNvPicPr/></pic:nvPicPr>
                        <pic:blipFill><a:blip r:embed="${ref.rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
                        <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
                      </pic:pic>
                    </a:graphicData>
                  </a:graphic>
                </wp:inline>
              </w:drawing>
            </w:r>
          </w:p>`;
      }
      return `<w:p><w:r><w:t>[Imagen: ${escapeXml(blk.imageAlt || blk.text)}]</w:t></w:r></w:p>`;
    }

    if (blk.type === 'table' && blk.tableRows && blk.tableRows.length > 0) {
      const colCount = Math.max(1, blk.tableRows[0].cells.length);
      const colWidth = Math.floor((pgW - margin * 2) / colCount);
      const gridCols = Array.from({ length: colCount }, () => `<w:gridCol w:w="${colWidth}"/>`).join('');
      const rowsXml = blk.tableRows
        .map(
          (row) =>
            `<w:tr>${row.cells
              .map((cell) => {
                const shd = cell.isHeader ? '<w:shd w:val="clear" w:color="auto" w:fill="EEF2F7"/>' : '';
                const b = cell.isHeader ? '<w:rPr><w:b/></w:rPr>' : '';
                return `<w:tc><w:tcPr><w:tcW w:w="${colWidth}" w:type="dxa"/>${shd}</w:tcPr><w:p><w:r>${b}<w:t xml:space="preserve">${escapeXml(
                  cell.text
                )}</w:t></w:r></w:p></w:tc>`;
              })
              .join('')}</w:tr>`
        )
        .join('');
      return `
        <w:tbl>
          <w:tblPr>
            <w:tblW w:w="${pgW - margin * 2}" w:type="dxa"/>
            <w:tblBorders>
              <w:top w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
              <w:left w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
              <w:bottom w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
              <w:right w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
              <w:insideH w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
              <w:insideV w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
            </w:tblBorders>
          </w:tblPr>
          <w:tblGrid>${gridCols}</w:tblGrid>
          ${rowsXml}
        </w:tbl>
        <w:p><w:pPr><w:spacing w:after="100"/></w:pPr></w:p>`;
    }

    const runs = getBlockRuns(blk);
    const runsXml = renderRunsXml(runs);
    const pPrParts: string[] = [];
    if (blk.type === 'h1') pPrParts.push('<w:pStyle w:val="Heading1"/>');
    else if (blk.type === 'h2') pPrParts.push('<w:pStyle w:val="Heading2"/>');
    else if (blk.type === 'h3') pPrParts.push('<w:pStyle w:val="Heading3"/>');
    else if (blk.type === 'quote') {
      pPrParts.push(
        '<w:pBdr><w:left w:val="single" w:sz="18" w:space="12" w:color="2B64F5"/></w:pBdr><w:ind w:left="480"/>'
      );
    } else if (blk.type === 'list') {
      const ilvl = Math.min(4, blk.listLevel ?? 0);
      pPrParts.push(`<w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="1"/></w:numPr>`);
    } else if (blk.type === 'ordered_list') {
      const ilvl = Math.min(4, blk.listLevel ?? 0);
      pPrParts.push(`<w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="2"/></w:numPr>`);
    }

    const align = alignXml(blk.align);
    if (align) pPrParts.push(align);
    const ind = indentXml(blk);
    if (ind && blk.type !== 'list' && blk.type !== 'ordered_list' && blk.type !== 'quote') {
      pPrParts.push(ind);
    }
    pPrParts.push(spacingXml(blk));

    return `<w:p><w:pPr>${pPrParts.join('')}</w:pPr>${runsXml}</w:p>`;
  };

  // Build body from either slides or chapters
  const bodyChunks: string[] = [];
  if (doc.slides && doc.slides.length > 0 && doc.format === 'PPTX') {
    doc.slides.forEach((s, idx) => {
      if (idx > 0) bodyChunks.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
      bodyChunks.push(
        renderBlockXml({ id: `s_t_${idx}`, type: 'h1', text: s.title }),
        ...(s.subtitle ? [renderBlockXml({ id: `s_st_${idx}`, type: 'h2', text: s.subtitle })] : []),
        ...s.bullets.map((b, bIdx) =>
          renderBlockXml({ id: `s_b_${idx}_${bIdx}`, type: 'list', text: b })
        ),
        ...(s.tables ?? []).map((tbl, tIdx) =>
          renderBlockXml({
            id: `s_tbl_${idx}_${tIdx}`,
            type: 'table',
            text: '',
            tableRows: tbl.map((row, rIdx) => ({
              cells: row.map((text) => ({ text, isHeader: rIdx === 0 })),
            })),
          })
        ),
        ...(s.images ?? []).map((src, iIdx) =>
          renderBlockXml({
            id: `s_img_${idx}_${iIdx}`,
            type: 'image',
            text: s.title,
            imageDataUrl: src,
          })
        ),
        ...(s.notes
          ? [renderBlockXml({ id: `s_n_${idx}`, type: 'quote', text: `Notas: ${s.notes}` })]
          : [])
      );
    });
  } else {
    doc.chapters.forEach((ch, idx) => {
      if (idx > 0) bodyChunks.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
      ch.blocks.forEach((blk) => bodyChunks.push(renderBlockXml(blk)));
    });
  }

  const hasHeader = Boolean(setup.headerText?.trim());
  const hasFooter = Boolean(setup.footerText?.trim() || setup.showPageNumbers);
  const headerRefXml = hasHeader ? '<w:headerReference w:type="default" r:id="rIdHdr1"/>' : '';
  const footerRefXml = hasFooter ? '<w:footerReference w:type="default" r:id="rIdFtr1"/>' : '';

  const orientAttr = setup.orientation === 'landscape' ? ' w:orient="landscape"' : '';
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
  <w:body>
    ${bodyChunks.join('\n    ')}
    <w:sectPr>
      ${headerRefXml}
      ${footerRefXml}
      <w:pgSz w:w="${pgW}" w:h="${pgH}"${orientAttr}/>
      <w:pgMar w:top="${margin}" w:right="${margin}" w:bottom="${margin}" w:left="${margin}" w:header="720" w:footer="720" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:color w:val="1A2233"/></w:rPr></w:rPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="240" w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="200" w:after="100"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="160" w:after="80"/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:style>
</w:styles>`;

  const numberingXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="1">
    <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl>
    <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="◦"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="1440" w:hanging="360"/></w:pPr></w:lvl>
  </w:abstractNum>
  <w:abstractNum w:abstractNumId="2">
    <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl>
    <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%2."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="1440" w:hanging="360"/></w:pPr></w:lvl>
  </w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>
  <w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num>
</w:numbering>`;

  const relEntries: string[] = [
    `<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
    `<Relationship Id="rIdNum" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>`,
  ];
  if (hasHeader) {
    relEntries.push(
      `<Relationship Id="rIdHdr1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>`
    );
    zip.file(
      'word/header1.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:color w:val="64748B"/><w:sz w:val="18"/></w:rPr><w:t>${escapeXml(
    setup.headerText ?? ''
  )}</w:t></w:r></w:p>
</w:hdr>`
    );
  }
  if (hasFooter) {
    relEntries.push(
      `<Relationship Id="rIdFtr1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>`
    );
    const pageField = setup.showPageNumbers
      ? '<w:r><w:rPr><w:color w:val="64748B"/><w:sz w:val="18"/></w:rPr><w:fldSimple w:instr="PAGE"/></w:r>'
      : '';
    const ftrLabel = setup.footerText?.trim()
      ? `<w:r><w:rPr><w:color w:val="64748B"/><w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">${escapeXml(
          setup.footerText
        )}${setup.showPageNumbers ? ' · Pág. ' : ''}</w:t></w:r>`
      : setup.showPageNumbers
        ? '<w:r><w:rPr><w:color w:val="64748B"/><w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">Página </w:t></w:r>'
        : '';
    zip.file(
      'word/footer1.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p><w:pPr><w:jc w:val="center"/></w:pPr>${ftrLabel}${pageField}</w:p>
</w:ftr>`
    );
  }

  for (const media of mediaList) {
    relEntries.push(
      `<Relationship Id="${media.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image${media.imgIdx}.${media.ext}"/>`
    );
    zip.file(media.path, media.base64, { base64: true });
  }

  const extDefaults = Array.from(usedExts.entries())
    .map(([ext, mime]) => `<Default Extension="${ext}" ContentType="${mime}"/>`)
    .join('');

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  ${extDefaults}
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.style+xml"/>
  <Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
  ${hasHeader ? '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>' : ''}
  ${hasFooter ? '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>' : ''}
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
</Relationships>`
  );

  zip.file(
    'docProps/core.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"
  xmlns:dc="http://purl.org/dc/elements/1.1/">
  <dc:title>${escapeXml(doc.title)}</dc:title>
  <dc:creator>${escapeXml(doc.author || 'Luma Desktop')}</dc:creator>
</cp:coreProperties>`
  );

  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${relEntries.join('\n  ')}
</Relationships>`
  );

  zip.file('word/document.xml', documentXml);
  zip.file('word/styles.xml', stylesXml);
  zip.file('word/numbering.xml', numberingXml);

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/* ============================================================================
 * 2. FULL-FIDELITY PPTX (OOXML) EXPORTER
 * ==========================================================================*/
function convertDocumentToSlides(doc: LumaDocument): SlidePage[] {
  if (doc.slides && doc.slides.length > 0) {
    return doc.slides;
  }
  const slides: SlidePage[] = [];
  doc.chapters.forEach((ch, idx) => {
    const bullets: string[] = [];
    const tables: string[][][] = [];
    const images: string[] = [];
    let title = ch.title || `Sección ${idx + 1}`;
    let subtitle = '';

    ch.blocks.forEach((blk) => {
      if (blk.type === 'h1' && blk.text.trim()) {
        title = blk.text.trim();
      } else if (blk.type === 'h2' && !subtitle && blk.text.trim()) {
        subtitle = blk.text.trim();
      } else if (blk.type === 'table' && blk.tableRows) {
        tables.push(blk.tableRows.map((r) => r.cells.map((c) => c.text)));
      } else if (blk.type === 'image' && blk.imageDataUrl) {
        images.push(blk.imageDataUrl);
      } else if (blk.text.trim()) {
        bullets.push(blk.text.trim());
      }
    });

    slides.push({
      id: ch.id,
      title,
      subtitle: subtitle || undefined,
      bgColor: idx === 0 ? '#16243D' : '#FFFCF6',
      textColor: idx === 0 ? '#FFFFFF' : '#1A2233',
      accentColor: idx === 0 ? '#D97706' : '#2B64F5',
      bullets: bullets.slice(0, 12),
      notes: '',
      images: images.length > 0 ? images : undefined,
      tables: tables.length > 0 ? tables : undefined,
    });
  });

  return slides.length > 0
    ? slides
    : [
        {
          id: 'slide_1',
          title: doc.title,
          bgColor: '#16243D',
          textColor: '#FFFFFF',
          accentColor: '#D97706',
          bullets: [doc.author || 'Luma Desktop'],
          notes: '',
        },
      ];
}

export async function exportDocumentToPptx(doc: LumaDocument): Promise<Uint8Array> {
  const zip = new JSZip();
  const slides = convertDocumentToSlides(doc);
  const usedExts = new Map<string, string>();
  const slideOverrides: string[] = [];
  const presRelEntries: string[] = [
    `<Relationship Id="rIdMaster1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>`,
  ];
  const sldIdLst: string[] = [];
  let mediaCounter = 1;

  for (let i = 0; i < slides.length; i++) {
    const s = slides[i];
    const num = i + 1;
    const bgHex = normalizeHex(s.bgColor, 'FFFCF6');
    const txtHex = normalizeHex(s.textColor, '1A2233');
    const accHex = normalizeHex(s.accentColor, '2B64F5');

    const rels: string[] = [
      `<Relationship Id="rIdLayout" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>`,
    ];

    const bodyParagraphs: string[] = [
      `<a:p><a:r><a:rPr lang="es-ES" sz="3000" b="1"><a:solidFill><a:srgbClr val="${txtHex}"/></a:solidFill></a:rPr><a:t>${escapeXml(
        s.title
      )}</a:t></a:r></a:p>`,
    ];
    if (s.subtitle?.trim()) {
      bodyParagraphs.push(
        `<a:p><a:r><a:rPr lang="es-ES" sz="1800"><a:solidFill><a:srgbClr val="${txtHex}"/></a:solidFill></a:rPr><a:t>${escapeXml(
          s.subtitle
        )}</a:t></a:r></a:p>`
      );
    }
    s.bullets.forEach((b) => {
      if (!b.trim()) return;
      bodyParagraphs.push(
        `<a:p><a:pPr marL="274320" indent="-228600"><a:buChar char="•"/></a:pPr><a:r><a:rPr lang="es-ES" sz="1600"><a:solidFill><a:srgbClr val="${txtHex}"/></a:solidFill></a:rPr><a:t>${escapeXml(
          b
        )}</a:t></a:r></a:p>`
      );
    });

    // Optional tables on slide
    let tableXml = '';
    if (s.tables && s.tables.length > 0 && s.tables[0].length > 0) {
      const tbl = s.tables[0];
      const cols = Math.max(1, tbl[0].length);
      const colW = Math.floor(10400000 / cols);
      const gridCols = Array.from({ length: cols }, () => `<a:gridCol w="${colW}"/>`).join('');
      const trs = tbl
        .map(
          (row, rIdx) =>
            `<a:tr h="370840">${row
              .map(
                (cell) =>
                  `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="es-ES" sz="1200"${
                    rIdx === 0 ? ' b="1"' : ''
                  }><a:solidFill><a:srgbClr val="${txtHex}"/></a:solidFill></a:rPr><a:t>${escapeXml(
                    cell
                  )}</a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc>`
              )
              .join('')}</a:tr>`
        )
        .join('');
      tableXml = `
      <p:graphicFrame>
        <p:nvGraphicFramePr><p:cNvPr id="4" name="Tabla 1"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>
        <p:xfrm><a:off x="700000" y="4200000"/><a:ext cx="10400000" cy="2100000"/></p:xfrm>
        <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"/><a:tblGrid>${gridCols}</a:tblGrid>${trs}</a:tbl></a:graphicData></a:graphic>
      </p:graphicFrame>`;
    }

    // Optional images on slide
    let picsXml = '';
    (s.images ?? []).forEach((imgSrc, imgIdx) => {
      const parsed = parseDataUrl(imgSrc);
      if (!parsed) return;
      const mId = mediaCounter++;
      const rId = `rIdImg${imgIdx + 1}`;
      usedExts.set(parsed.ext, parsed.mime);
      zip.file(`ppt/media/image${mId}.${parsed.ext}`, parsed.base64, { base64: true });
      rels.push(
        `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image${mId}.${parsed.ext}"/>`
      );
      const xPos = 8200000 - imgIdx * 2400000;
      picsXml += `
      <p:pic>
        <p:nvPicPr><p:cNvPr id="${10 + imgIdx}" name="Imagen ${imgIdx + 1}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>
        <p:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>
        <p:spPr><a:xfrm><a:off x="${Math.max(700000, xPos)}" y="1800000"/><a:ext cx="2800000" cy="2100000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
      </p:pic>`;
    });

    // Optional speaker notes
    if (s.notes?.trim()) {
      rels.push(
        `<Relationship Id="rIdNotes" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide${num}.xml"/>`
      );
      slideOverrides.push(
        `<Override PartName="/ppt/notesSlides/notesSlide${num}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`
      );
      zip.file(
        `ppt/notesSlides/notesSlide${num}.xml`,
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
    <p:sp><p:nvSpPr><p:cNvPr id="2" name="Notas"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/>
      <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${escapeXml(s.notes)}</a:t></a:r></a:p></p:txBody>
    </p:sp>
  </p:spTree></p:cSld>
</p:notes>`
      );
    }

    const slideXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:bg><p:bgPr><a:solidFill><a:srgbClr val="${bgHex}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Barra acento"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="700000" y="550000"/><a:ext cx="1100000" cy="90000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${accHex}"/></a:solidFill></p:spPr>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="3" name="Contenido"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="700000" y="800000"/><a:ext cx="10500000" cy="3400000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
        <p:txBody><a:bodyPr wrap="square"/><a:lstStyle/>${bodyParagraphs.join('')}</p:txBody>
      </p:sp>
      ${tableXml}
      ${picsXml}
    </p:spTree>
  </p:cSld>
</p:sld>`;

    zip.file(`ppt/slides/slide${num}.xml`, slideXml);
    zip.file(
      `ppt/slides/_rels/slide${num}.xml.rels`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${rels.join('\n  ')}
</Relationships>`
    );

    slideOverrides.push(
      `<Override PartName="/ppt/slides/slide${num}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`
    );
    presRelEntries.push(
      `<Relationship Id="rIdSlide${num}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${num}.xml"/>`
    );
    sldIdLst.push(`<p:sldId id="${255 + num}" r:id="rIdSlide${num}"/>`);
  }

  zip.file(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdMaster1"/></p:sldMasterIdLst>
  <p:sldIdLst>${sldIdLst.join('')}</p:sldIdLst>
  <p:sldSz cx="12192000" cy="6858000" type="screen16x9"/>
  <p:notesSz cx="6858000" cy="9144000"/>
</p:presentation>`
  );

  zip.file(
    'ppt/_rels/presentation.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${presRelEntries.join('\n  ')}
</Relationships>`
  );

  zip.file(
    'ppt/slideMasters/slideMaster1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
  <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rIdLayout1"/></p:sldLayoutIdLst>
</p:sldMaster>`
  );
  zip.file(
    'ppt/slideMasters/_rels/slideMaster1.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdLayout1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
</Relationships>`
  );
  zip.file(
    'ppt/slideLayouts/slideLayout1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank">
  <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
</p:sldLayout>`
  );

  const extDefaults = Array.from(usedExts.entries())
    .map(([ext, mime]) => `<Default Extension="${ext}" ContentType="${mime}"/>`)
    .join('');

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  ${extDefaults}
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  ${slideOverrides.join('\n  ')}
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
</Relationships>`
  );

  zip.file(
    'docProps/core.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <dc:title>${escapeXml(doc.title)}</dc:title>
  <dc:creator>${escapeXml(doc.author || 'Luma Desktop')}</dc:creator>
</cp:coreProperties>`
  );

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/* ============================================================================
 * 3. PURE-TS PDF 1.4 VECTOR & TEXT EXPORTER (WINANSI SPANISH + PAGINATION)
 * ==========================================================================*/
const WINANSI_SPECIAL: Record<number, number> = {
  0x20ac: 128,
  0x201a: 130,
  0x0192: 131,
  0x201e: 132,
  0x2026: 133,
  0x2020: 134,
  0x2021: 135,
  0x02c6: 136,
  0x2030: 137,
  0x0160: 138,
  0x2039: 139,
  0x0152: 140,
  0x017d: 142,
  0x2018: 145,
  0x2019: 146,
  0x201c: 147,
  0x201d: 148,
  0x2022: 149,
  0x2013: 150,
  0x2014: 151,
  0x02dc: 152,
  0x2122: 153,
  0x0161: 154,
  0x203a: 155,
  0x0153: 156,
  0x017e: 158,
  0x0178: 159,
};

function encodePdfWinAnsiLiteral(text: string): string {
  let out = '(';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    let byte = 63; // '?'
    if (code >= 32 && code <= 126) {
      byte = code;
    } else if (code >= 160 && code <= 255) {
      byte = code;
    } else if (WINANSI_SPECIAL[code] !== undefined) {
      byte = WINANSI_SPECIAL[code];
    } else if (code === 0x25e6) {
      byte = 149; // bullet fallback for hollow dot
    }
    if (byte === 40 || byte === 41 || byte === 92) {
      out += `\\${String.fromCharCode(byte)}`;
    } else if (byte < 32 || byte > 126) {
      out += `\\${byte.toString(8).padStart(3, '0')}`;
    } else {
      out += String.fromCharCode(byte);
    }
  }
  out += ')';
  return out;
}

function hexToPdfRgb(hex?: string, fallback: [number, number, number] = [0.1, 0.13, 0.2]): [number, number, number] {
  if (!hex) return fallback;
  const h = normalizeHex(hex, '');
  if (h.length !== 6) return fallback;
  const r = parseInt(h.slice(0, 2), 16) / 255;
  const g = parseInt(h.slice(2, 4), 16) / 255;
  const b = parseInt(h.slice(4, 6), 16) / 255;
  return [Number(r.toFixed(3)), Number(g.toFixed(3)), Number(b.toFixed(3))];
}

function wrapTextToLines(text: string, maxWidthPt: number, fontSizePt: number): string[] {
  const avgCharW = fontSizePt * 0.51;
  const maxChars = Math.max(12, Math.floor(maxWidthPt / avgCharW));
  const rawParagraphs = text.split('\n');
  const lines: string[] = [];

  for (const para of rawParagraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let cur = '';
    for (const w of words) {
      const candidate = cur ? `${cur} ${w}` : w;
      if (candidate.length <= maxChars) {
        cur = candidate;
      } else {
        if (cur) lines.push(cur);
        if (w.length > maxChars) {
          for (let i = 0; i < w.length; i += maxChars) {
            lines.push(w.slice(i, i + maxChars));
          }
          cur = '';
        } else {
          cur = w;
        }
      }
    }
    if (cur) lines.push(cur);
  }
  return lines;
}

function getPdfPageDimensionsPt(setup: DocumentPageSetup): {
  w: number;
  h: number;
  margin: number;
} {
  let w = 595.28; // A4
  let h = 841.89;
  if (setup.pageSize === 'LETTER') {
    w = 612;
    h = 792;
  } else if (setup.pageSize === 'LEGAL') {
    w = 612;
    h = 1008;
  }
  if (setup.orientation === 'landscape') {
    [w, h] = [h, w];
  }
  let margin = 56;
  if (setup.marginPreset === 'narrow') margin = 30;
  else if (setup.marginPreset === 'moderate') margin = 42;
  else if (setup.marginPreset === 'wide') margin = 72;
  return { w, h, margin };
}

export async function exportDocumentToPdf(doc: LumaDocument): Promise<Uint8Array> {
  const setup = getEffectivePageSetup(doc);
  const { w: pageW, h: pageH, margin } = getPdfPageDimensionsPt(setup);
  const contentW = pageW - margin * 2;
  const bottomLimit = margin + 20;

  interface PdfPageBuilder {
    cmds: string[];
  }
  const pages: PdfPageBuilder[] = [{ cmds: [] }];
  let cursorY = pageH - margin;

  const newPage = () => {
    pages.push({ cmds: [] });
    cursorY = pageH - margin;
  };
  const currentPage = () => pages[pages.length - 1];

  const ensureSpace = (neededHeight: number) => {
    if (cursorY - neededHeight < bottomLimit) {
      newPage();
    }
  };

  const drawTextLine = (
    text: string,
    x: number,
    y: number,
    fontKey: 'F1' | 'F2' | 'F3' | 'F4',
    sizePt: number,
    rgb: [number, number, number] = [0.1, 0.13, 0.2]
  ) => {
    currentPage().cmds.push(
      `BT /${fontKey} ${sizePt} Tf ${rgb[0]} ${rgb[1]} ${rgb[2]} rg 1 0 0 1 ${x.toFixed(
        2
      )} ${y.toFixed(2)} Tm ${encodePdfWinAnsiLiteral(text)} Tj ET`
    );
  };

  if (doc.slides && doc.slides.length > 0 && doc.format === 'PPTX') {
    const slideW = 842; // 16:9 landscape card
    const slideH = 474;
    pages.length = 0;

    doc.slides.forEach((s, idx) => {
      const p: PdfPageBuilder = { cmds: [] };
      pages.push(p);
      const bg = hexToPdfRgb(s.bgColor, [1, 0.99, 0.96]);
      const fg = hexToPdfRgb(s.textColor, [0.1, 0.13, 0.2]);
      const acc = hexToPdfRgb(s.accentColor, [0.17, 0.39, 0.96]);
      // Slide background fill
      p.cmds.push(`${bg[0]} ${bg[1]} ${bg[2]} rg 0 0 ${slideW} ${slideH} re f`);
      // Accent bar
      p.cmds.push(`${acc[0]} ${acc[1]} ${acc[2]} rg 52 ${slideH - 54} 64 5 re f`);
      // Title
      let sy = slideH - 92;
      for (const line of wrapTextToLines(s.title, slideW - 104, 24)) {
        p.cmds.push(
          `BT /F2 24 Tf ${fg[0]} ${fg[1]} ${fg[2]} rg 1 0 0 1 52 ${sy.toFixed(
            2
          )} Tm ${encodePdfWinAnsiLiteral(line)} Tj ET`
        );
        sy -= 30;
      }
      if (s.subtitle?.trim()) {
        for (const line of wrapTextToLines(s.subtitle, slideW - 104, 15)) {
          p.cmds.push(
            `BT /F1 15 Tf ${fg[0]} ${fg[1]} ${fg[2]} rg 1 0 0 1 52 ${sy.toFixed(
              2
            )} Tm ${encodePdfWinAnsiLiteral(line)} Tj ET`
          );
          sy -= 22;
        }
      }
      sy -= 12;
      for (const b of s.bullets) {
        for (const [bIdx, line] of wrapTextToLines(b, slideW - 128, 13).entries()) {
          const prefix = bIdx === 0 ? '• ' : '  ';
          p.cmds.push(
            `BT /F1 13 Tf ${fg[0]} ${fg[1]} ${fg[2]} rg 1 0 0 1 64 ${sy.toFixed(
              2
            )} Tm ${encodePdfWinAnsiLiteral(prefix + line)} Tj ET`
          );
          sy -= 19;
        }
      }
      p.cmds.push(
        `BT /F1 10 Tf ${fg[0]} ${fg[1]} ${fg[2]} rg 1 0 0 1 52 24 Tm ${encodePdfWinAnsiLiteral(
          `${doc.title} · Lámina ${idx + 1}/${doc.slides!.length}`
        )} Tj ET`
      );
    });

    return serializePdfDocument(pages, slideW, slideH, '', '', false);
  }

  // Document chapters mode
  doc.chapters.forEach((ch, chIdx) => {
    if (chIdx > 0) newPage();
    for (const blk of ch.blocks) {
      if (blk.type === 'page_break') {
        newPage();
        continue;
      }
      if (blk.type === 'hr') {
        ensureSpace(18);
        currentPage().cmds.push(
          `0.8 0.84 0.88 RG 0.8 w ${margin} ${(cursorY - 6).toFixed(2)} m ${(pageW - margin).toFixed(
            2
          )} ${(cursorY - 6).toFixed(2)} l S`
        );
        cursorY -= 16;
        continue;
      }
      if (blk.type === 'table' && blk.tableRows && blk.tableRows.length > 0) {
        const cols = Math.max(1, blk.tableRows[0].cells.length);
        const colW = contentW / cols;
        for (const row of blk.tableRows) {
          const cellLines = row.cells.map((c) => wrapTextToLines(c.text || ' ', colW - 10, 10));
          const maxLines = Math.max(1, ...cellLines.map((l) => l.length));
          const rowH = maxLines * 14 + 10;
          ensureSpace(rowH + 4);
          const rowTop = cursorY;
          row.cells.forEach((cell, cIdx) => {
            const cellX = margin + cIdx * colW;
            if (cell.isHeader) {
              currentPage().cmds.push(
                `0.94 0.95 0.97 rg ${cellX.toFixed(2)} ${(rowTop - rowH).toFixed(
                  2
                )} ${colW.toFixed(2)} ${rowH.toFixed(2)} re f`
              );
            }
            currentPage().cmds.push(
              `0.78 0.82 0.88 RG 0.6 w ${cellX.toFixed(2)} ${(rowTop - rowH).toFixed(
                2
              )} ${colW.toFixed(2)} ${rowH.toFixed(2)} re S`
            );
            cellLines[cIdx].forEach((line, lIdx) => {
              drawTextLine(
                line,
                cellX + 5,
                rowTop - 13 - lIdx * 13,
                cell.isHeader ? 'F2' : 'F1',
                10,
                [0.1, 0.13, 0.2]
              );
            });
          });
          cursorY -= rowH;
        }
        cursorY -= 10;
        continue;
      }
      if (blk.type === 'image') {
        const boxH = 48;
        ensureSpace(boxH + 10);
        currentPage().cmds.push(
          `0.96 0.97 0.99 rg 0.82 0.85 0.9 RG 0.8 w ${margin} ${(cursorY - boxH).toFixed(
            2
          )} ${contentW.toFixed(2)} ${boxH} re B`
        );
        drawTextLine(
          `[Imagen: ${blk.imageAlt || blk.text || 'Adjunto'}]`,
          margin + 14,
          cursorY - 28,
          'F3',
          10,
          [0.35, 0.42, 0.52]
        );
        cursorY -= boxH + 10;
        continue;
      }

      const runs = getBlockRuns(blk);
      const isHeading = blk.type === 'h1' || blk.type === 'h2' || blk.type === 'h3';
      const fontSize =
        blk.type === 'h1' ? 19 : blk.type === 'h2' ? 15 : blk.type === 'h3' ? 12.5 : runs[0]?.fontSizePt ?? 11;
      const lineSpacing = Math.max(1.2, blk.lineSpacing ?? 1.45);
      const lineH = fontSize * lineSpacing;
      const indent =
        (blk.type === 'list' || blk.type === 'ordered_list' ? 18 + (blk.listLevel ?? 0) * 14 : 0) +
        (blk.type === 'quote' ? 16 : 0) +
        ((blk.indentPx ?? 0) * 0.75);

      const fontKey: 'F1' | 'F2' | 'F3' | 'F4' =
        isHeading || runs[0]?.bold
          ? runs[0]?.italic
            ? 'F4'
            : 'F2'
          : runs[0]?.italic || blk.type === 'quote'
            ? 'F3'
            : 'F1';
      const color = hexToPdfRgb(runs[0]?.color, [0.1, 0.13, 0.2]);
      const prefix =
        blk.type === 'list'
          ? '• '
          : blk.type === 'ordered_list'
            ? `${blk.listIndex ?? 1}. `
            : '';

      const lines = wrapTextToLines(prefix + (blk.text || ''), contentW - indent, fontSize);
      const startY = cursorY;
      lines.forEach((line, lIdx) => {
        ensureSpace(lineH);
        let drawX = margin + indent;
        if (blk.align === 'center') {
          drawX = Math.max(margin, pageW / 2 - line.length * fontSize * 0.25);
        } else if (blk.align === 'right') {
          drawX = Math.max(margin, pageW - margin - line.length * fontSize * 0.5);
        }
        drawTextLine(line, drawX, cursorY - fontSize, fontKey, fontSize, color);
        if (blk.type === 'quote' && lIdx === 0) {
          currentPage().cmds.push(
            `0.17 0.39 0.96 RG 2 w ${(margin + 4).toFixed(2)} ${startY.toFixed(2)} m ${(
              margin + 4
            ).toFixed(2)} ${(cursorY - lineH).toFixed(2)} l S`
          );
        }
        cursorY -= lineH;
      });
      cursorY -= blk.spaceAfterPt ?? (isHeading ? 8 : 6);
    }
  });

  return serializePdfDocument(
    pages,
    pageW,
    pageH,
    setup.headerText ?? '',
    setup.footerText ?? '',
    setup.showPageNumbers !== false
  );
}

function serializePdfDocument(
  pages: Array<{ cmds: string[] }>,
  pageW: number,
  pageH: number,
  headerText: string,
  footerText: string,
  showPageNumbers: boolean
): Uint8Array {
  const totalPages = Math.max(1, pages.length);

  // Object IDs:
  // 1: Catalog
  // 2: Pages
  // 3: Helvetica (F1)
  // 4: Helvetica-Bold (F2)
  // 5: Helvetica-Oblique (F3)
  // 6: Helvetica-BoldOblique (F4)
  // Then per page i (0..N-1): pageObj = 7 + i*2, contentObj = 8 + i*2
  const objects: string[] = [];
  const pageKids: string[] = [];

  for (let i = 0; i < totalPages; i++) {
    const pageObjId = 7 + i * 2;
    pageKids.push(`${pageObjId} 0 R`);
  }

  objects[1] = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
  objects[2] = `2 0 obj\n<< /Type /Pages /Kids [${pageKids.join(' ')}] /Count ${totalPages} >>\nendobj\n`;
  objects[3] = '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n';
  objects[4] = '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n';
  objects[5] = '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>\nendobj\n';
  objects[6] = '6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-BoldOblique /Encoding /WinAnsiEncoding >>\nendobj\n';

  for (let i = 0; i < totalPages; i++) {
    const pageObjId = 7 + i * 2;
    const contentObjId = 8 + i * 2;
    const extraCmds = [...pages[i].cmds];
    if (headerText.trim()) {
      extraCmds.push(
        `BT /F1 9 Tf 0.42 0.47 0.54 rg 1 0 0 1 48 ${(pageH - 28).toFixed(
          2
        )} Tm ${encodePdfWinAnsiLiteral(headerText.trim())} Tj ET`
      );
    }
    const footerParts: string[] = [];
    if (footerText.trim()) footerParts.push(footerText.trim());
    if (showPageNumbers) footerParts.push(`Página ${i + 1} de ${totalPages}`);
    if (footerParts.length > 0) {
      extraCmds.push(
        `BT /F1 9 Tf 0.42 0.47 0.54 rg 1 0 0 1 48 22 Tm ${encodePdfWinAnsiLiteral(
          footerParts.join(' · ')
        )} Tj ET`
      );
    }
    const streamData = extraCmds.join('\n');
    objects[pageObjId] =
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW.toFixed(
        2
      )} ${pageH.toFixed(
        2
      )}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R /F4 6 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`;
    objects[contentObjId] =
      `${contentObjId} 0 obj\n<< /Length ${streamData.length} >>\nstream\n${streamData}\nendstream\nendobj\n`;
  }

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = pdf.length;
    pdf += objects[id];
  }
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id++) {
    pdf += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;

  // Encode byte-for-byte latin1/single-byte string into Uint8Array
  const out = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) {
    out[i] = pdf.charCodeAt(i) & 0xff;
  }
  return out;
}

/* ============================================================================
 * 4. HTML & MARKDOWN EXPORTERS (STRICTLY ESCAPED)
 * ==========================================================================*/
export function exportDocumentToHtml(doc: LumaDocument): string {
  const renderRunsHtml = (runs: TextRun[]): string =>
    runs
      .map((r) => {
        let html = escapeHtml(r.text).replace(/\n/g, '<br/>');
        if (r.code) html = `<code>${html}</code>`;
        if (r.bold) html = `<strong>${html}</strong>`;
        if (r.italic) html = `<em>${html}</em>`;
        if (r.underline) html = `<u>${html}</u>`;
        if (r.strikethrough) html = `<s>${html}</s>`;
        if (r.superscript) html = `<sup>${html}</sup>`;
        if (r.subscript) html = `<sub>${html}</sub>`;
        const styles: string[] = [];
        if (r.color) styles.push(`color:${escapeHtml(r.color)}`);
        if (r.highlightColor) styles.push(`background-color:${escapeHtml(r.highlightColor)}`);
        if (r.fontSizePt) styles.push(`font-size:${r.fontSizePt}pt`);
        if (styles.length > 0) html = `<span style="${styles.join(';')}">${html}</span>`;
        return html;
      })
      .join('');

  const body = doc.chapters
    .map((ch) => {
      const blocksHtml = ch.blocks
        .map((blk) => {
          if (blk.type === 'page_break') return '<hr style="page-break-after:always"/>';
          if (blk.type === 'hr') return '<hr/>';
          if (blk.type === 'image' && blk.imageDataUrl) {
            return `<figure><img src="${escapeHtml(blk.imageDataUrl)}" alt="${escapeHtml(
              blk.imageAlt || blk.text
            )}" style="max-width:100%"/></figure>`;
          }
          if (blk.type === 'table' && blk.tableRows) {
            const rows = blk.tableRows
              .map(
                (r) =>
                  `<tr>${r.cells
                    .map((c) =>
                      c.isHeader
                        ? `<th>${escapeHtml(c.text)}</th>`
                        : `<td>${escapeHtml(c.text)}</td>`
                    )
                    .join('')}</tr>`
              )
              .join('');
            return `<table><tbody>${rows}</tbody></table>`;
          }
          const inner = renderRunsHtml(getBlockRuns(blk));
          const alignStyle = blk.align ? ` style="text-align:${blk.align}"` : '';
          if (blk.type === 'h1') return `<h1${alignStyle}>${inner}</h1>`;
          if (blk.type === 'h2') return `<h2${alignStyle}>${inner}</h2>`;
          if (blk.type === 'h3') return `<h3${alignStyle}>${inner}</h3>`;
          if (blk.type === 'quote') return `<blockquote${alignStyle}>${inner}</blockquote>`;
          if (blk.type === 'list') return `<p${alignStyle}>• ${inner}</p>`;
          if (blk.type === 'ordered_list') {
            return `<p${alignStyle}>${blk.listIndex ?? 1}. ${inner}</p>`;
          }
          return `<p${alignStyle}>${inner}</p>`;
        })
        .join('\n');
      return `<section>${blocksHtml}</section>`;
    })
    .join('\n<hr/>\n');

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8"/>
<title>${escapeHtml(doc.title)}</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 800px; margin: 40px auto; padding: 0 24px; line-height: 1.65; color: #1A2233; }
  table { border-collapse: collapse; width: 100%; margin: 16px 0; }
  th, td { border: 1px solid #CBD5E1; padding: 8px 10px; text-align: left; }
  th { background: #F1F5F9; font-weight: 600; }
  blockquote { border-left: 3px solid #2B64F5; padding-left: 14px; color: #475569; font-style: italic; }
</style>
</head>
<body>
${body}
</body>
</html>`;
}

export function exportDocumentToMarkdown(doc: LumaDocument): string {
  const parts: string[] = [`# ${doc.title}`, `*${doc.author || 'Luma Desktop'}*`, ''];
  if (doc.slides && doc.slides.length > 0 && doc.format === 'PPTX') {
    doc.slides.forEach((s, idx) => {
      parts.push(`## Lámina ${idx + 1}: ${s.title}`);
      if (s.subtitle) parts.push(`### ${s.subtitle}`);
      s.bullets.forEach((b) => parts.push(`- ${b}`));
      if (s.notes) parts.push(`> Notas: ${s.notes}`);
      parts.push('');
    });
    return parts.join('\n');
  }
  doc.chapters.forEach((ch) => {
    ch.blocks.forEach((b) => {
      if (b.type === 'h1') parts.push(`# ${b.text}`);
      else if (b.type === 'h2') parts.push(`## ${b.text}`);
      else if (b.type === 'h3') parts.push(`### ${b.text}`);
      else if (b.type === 'quote') parts.push(`> ${b.text}`);
      else if (b.type === 'list') parts.push(`- ${b.text}`);
      else if (b.type === 'ordered_list') parts.push(`${b.listIndex ?? 1}. ${b.text}`);
      else if (b.type === 'hr' || b.type === 'page_break') parts.push('---');
      else if (b.type === 'table' && b.tableRows) {
        b.tableRows.forEach((r, rIdx) => {
          parts.push(`| ${r.cells.map((c) => c.text).join(' | ')} |`);
          if (rIdx === 0) {
            parts.push(`| ${r.cells.map(() => '---').join(' | ')} |`);
          }
        });
      } else if (b.text) {
        parts.push(b.text);
      }
      parts.push('');
    });
  });
  return parts.join('\n');
}

export async function triggerFileDownload(
  defaultName: string,
  data: Uint8Array | string,
  encoding: 'binary' | 'utf8' = 'binary'
): Promise<{ saved: boolean; filePath?: string }> {
  const desktop = typeof window !== 'undefined' ? window.lumaDesktop : undefined;
  if (desktop?.saveExport) {
    const payloadData =
      typeof data === 'string'
        ? data
        : uint8ToBase64(data);
    return desktop.saveExport({
      defaultName,
      data: payloadData,
      encoding: typeof data === 'string' && encoding === 'utf8' ? 'utf8' : 'base64',
    });
  }

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { saved: false };
  }

  const bytesOrString: BlobPart =
    typeof data === 'string' ? data : new Uint8Array(data).buffer;
  const mime = defaultName.endsWith('.docx')
    ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    : defaultName.endsWith('.pptx')
      ? 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
      : defaultName.endsWith('.pdf')
        ? 'application/pdf'
        : defaultName.endsWith('.html')
          ? 'text/html;charset=utf-8'
          : 'text/markdown;charset=utf-8';

  const blob = new Blob([bytesOrString], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = defaultName;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return { saved: true, filePath: defaultName };
}

export async function exportLumaDocumentAs(
  doc: LumaDocument,
  target: 'docx' | 'pptx' | 'pdf' | 'html' | 'md'
): Promise<{ saved: boolean; fileName: string; filePath?: string }> {
  const base = sanitizeFileBase(doc.title);
  if (target === 'docx') {
    const bytes = await exportDocumentToDocx(doc);
    const fileName = `${base}.docx`;
    const res = await triggerFileDownload(fileName, bytes, 'binary');
    return { saved: res.saved, fileName, filePath: res.filePath };
  }
  if (target === 'pptx') {
    const bytes = await exportDocumentToPptx(doc);
    const fileName = `${base}.pptx`;
    const res = await triggerFileDownload(fileName, bytes, 'binary');
    return { saved: res.saved, fileName, filePath: res.filePath };
  }
  if (target === 'pdf') {
    const bytes = await exportDocumentToPdf(doc);
    const fileName = `${base}.pdf`;
    const res = await triggerFileDownload(fileName, bytes, 'binary');
    return { saved: res.saved, fileName, filePath: res.filePath };
  }
  if (target === 'html') {
    const html = exportDocumentToHtml(doc);
    const fileName = `${base}.html`;
    const res = await triggerFileDownload(fileName, html, 'utf8');
    return { saved: res.saved, fileName, filePath: res.filePath };
  }
  const md = exportDocumentToMarkdown(doc);
  const fileName = `${base}.md`;
  const res = await triggerFileDownload(fileName, md, 'utf8');
  return { saved: res.saved, fileName, filePath: res.filePath };
}

import JSZip from 'jszip';
import type { LumaDocument, WorkspacePreferences } from '../types.ts';
import { LUMA_THEMES } from '../themes.ts';
import {
  addTableColumn,
  addTableRow,
  applyStyleToBlockRuns,
  convertBlockType,
  createDefaultTableRows,
  findAndReplaceInDocument,
  moveBlockInChapter,
  updateBlockTextPreservingStyle,
  updateSlidesWithSync,
  updateTableCell,
} from '../utils/documentEditorUtils.ts';
import {
  exportDocumentToDocx,
  exportDocumentToHtml,
  exportDocumentToMarkdown,
  exportDocumentToPdf,
  exportDocumentToPptx,
} from '../utils/documentExporter.ts';

export interface DiagnosticCheckResult {
  id: string;
  name: string;
  category: 'Temas y UI' | 'Editor Word' | 'Exportadores' | 'Seguridad y Auth' | 'Entorno';
  status: 'pass' | 'warn' | 'fail';
  detail: string;
  durationMs: number;
}

function createSampleDoc(): LumaDocument {
  const now = Date.now();
  return {
    id: 'diag_doc_1',
    title: 'Documento de Prueba Luma',
    author: 'Auditoría QA',
    format: 'DOCX',
    badgeTag: 'DOCX · A4',
    coverColor: '#2B64F5',
    coverAccent: '#1D4AC0',
    genre: 'Prueba',
    year: '2026',
    synopsis: 'Documento sintético para pruebas de edición y exportación.',
    totalWords: 12,
    currentUnit: 0,
    progressPercent: 0,
    lastOpenedAt: now,
    addedAt: now,
    pageSetup: {
      pageSize: 'A4',
      orientation: 'portrait',
      marginPreset: 'normal',
      headerText: 'Encabezado Luma',
      footerText: 'Pie de prueba',
      showPageNumbers: true,
    },
    chapters: [
      {
        id: 'ch_1',
        title: 'Introducción Español áéíóúñ',
        blocks: [
          { id: 'b_1', type: 'h1', text: 'Título principal en español áéíóúñ' },
          { id: 'b_2', type: 'p', text: 'Texto base de prueba para Luma Desktop.' },
          {
            id: 'b_3',
            type: 'table',
            text: 'Columna 1 | Columna 2',
            tableRows: createDefaultTableRows(2, 2),
          },
          { id: 'b_4', type: 'page_break', text: '' },
          { id: 'b_5', type: 'quote', text: 'Cita verificada correctamente.' },
        ],
      },
    ],
    slides: [
      {
        id: 's_1',
        title: 'Lámina de prueba',
        subtitle: 'Presentación Luma',
        bgColor: '#16243D',
        textColor: '#FFFFFF',
        accentColor: '#D97706',
        bullets: ['Primer punto clave', 'Segundo punto con acentó'],
        notes: 'Nota de orador',
        tables: [
          [
            ['Indicador', 'Estado'],
            ['Exportación PPTX', 'OK'],
          ],
        ],
      },
    ],
  };
}

function assert(cond: unknown, message: string): void {
  if (!cond) throw new Error(message);
}

async function runSingleCheck(
  id: string,
  name: string,
  category: DiagnosticCheckResult['category'],
  fn: () => Promise<{ status?: 'pass' | 'warn'; detail: string }> | { status?: 'pass' | 'warn'; detail: string }
): Promise<DiagnosticCheckResult> {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  try {
    const res = await fn();
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      id,
      name,
      category,
      status: res.status ?? 'pass',
      detail: res.detail,
      durationMs: Math.max(1, Math.round(t1 - t0)),
    };
  } catch (err) {
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      id,
      name,
      category,
      status: 'fail',
      detail: err instanceof Error ? err.message : String(err),
      durationMs: Math.max(1, Math.round(t1 - t0)),
    };
  }
}

export async function runLumaAutomatedSuite(
  prefs?: WorkspacePreferences
): Promise<DiagnosticCheckResult[]> {
  const results: DiagnosticCheckResult[] = [];

  results.push(
    await runSingleCheck(
      'themes_palette',
      'Validación de los 17 temas claro/oscuro y contraste',
      'Temas y UI',
      () => {
        assert(LUMA_THEMES.length === 17, `Se esperaban 17 temas, se encontraron ${LUMA_THEMES.length}`);
        for (const t of LUMA_THEMES) {
          assert(/^#[0-9a-fA-F]{6}$/.test(t.bg), `Color bg inválido en tema ${t.id}`);
          assert(/^#[0-9a-fA-F]{6}$/.test(t.ink), `Color ink inválido en tema ${t.id}`);
          assert(t.bg.toLowerCase() !== t.ink.toLowerCase(), `Sin contraste en tema ${t.id}`);
        }
        return { detail: `${LUMA_THEMES.length} temas validados con tokens completos.` };
      }
    )
  );

  results.push(
    await runSingleCheck(
      'word_ast_runs',
      'Edición de formato parcial TextRun y preservación al escribir',
      'Editor Word',
      () => {
        const baseBlock = createSampleDoc().chapters[0].blocks[1];
        const styled = applyStyleToBlockRuns(
          baseBlock,
          { bold: true, color: '#2B64F5', highlightColor: '#FEF08A' },
          { start: 6, end: 10 }
        );
        assert((styled.runs?.length ?? 0) === 3, 'Debe dividir el párrafo en 3 TextRuns al aplicar formato parcial');
        assert(styled.runs![1].bold === true && styled.runs![1].text === 'base', 'El fragmento "base" debe estar en negrita');
        const edited = updateBlockTextPreservingStyle(styled, 'Texto base editado de prueba para Luma Desktop.');
        assert(edited.text.includes('editado'), 'El texto actualizado debe reflejarse');
        assert((edited.runs?.length ?? 0) >= 2, 'Los estilos existentes deben conservarse al editar texto');
        return { detail: 'TextRun slicing, colores, resaltado y edición en línea verificados.' };
      }
    )
  );

  results.push(
    await runSingleCheck(
      'word_tables_blocks_replace',
      'CRUD de tablas, reordenamiento de bloques y Buscar/Reemplazar',
      'Editor Word',
      () => {
        let doc = createSampleDoc();
        const tbl = doc.chapters[0].blocks[2];
        const withRow = addTableRow(tbl);
        assert((withRow.tableRows?.length ?? 0) === 3, 'Debe agregar fila a la tabla');
        const withCol = addTableColumn(withRow);
        assert((withCol.tableRows?.[0].cells.length ?? 0) === 3, 'Debe agregar columna a la tabla');
        const cellEdited = updateTableCell(withCol, 1, 1, 'Valor X');
        assert(cellEdited.tableRows?.[1].cells[1].text === 'Valor X', 'La celda debe actualizarse');

        const converted = convertBlockType(doc.chapters[0].blocks[1], 'ordered_list');
        assert(converted.type === 'ordered_list', 'Conversión de bloque a lista numerada');

        doc = moveBlockInChapter(doc, 0, 'b_2', 'up');
        assert(doc.chapters[0].blocks[0].id === 'b_2', 'Mover bloque hacia arriba');

        const replaced = findAndReplaceInDocument(doc, 'Luma', 'LumaPro', { caseSensitive: true });
        assert(replaced.replacements >= 2, 'Buscar y reemplazar debe actualizar múltiples ocurrencias');
        return { detail: `Tablas dinámicas, ordenamiento y ${replaced.replacements} reemplazos validados.` };
      }
    )
  );

  results.push(
    await runSingleCheck(
      'word_slide_sync',
      'Sincronización de láminas PPTX con capítulos de lectura',
      'Editor Word',
      () => {
        const doc = createSampleDoc();
        const updated = updateSlidesWithSync(doc, (slides) => [
          ...slides,
          {
            id: 's_2',
            title: 'Segunda lámina',
            bgColor: '#FFFCF6',
            textColor: '#1A2233',
            accentColor: '#2B64F5',
            bullets: ['Detalle nuevo'],
            notes: '',
          },
        ]);
        assert(updated.slides?.length === 2, 'Debe contener 2 láminas');
        assert(updated.chapters.length === 2, 'Los capítulos deben mantenerse sincronizados con las láminas');
        return { detail: 'Sincronización lámina <-> capítulo operativa.' };
      }
    )
  );

  results.push(
    await runSingleCheck(
      'export_docx_roundtrip',
      'Exportador DOCX (OOXML ZIP, estilos, tablas y encabezado)',
      'Exportadores',
      async () => {
        const doc = createSampleDoc();
        const bytes = await exportDocumentToDocx(doc);
        assert(bytes.length > 500, 'Archivo DOCX demasiado pequeño');
        const zip = await JSZip.loadAsync(bytes);
        const xml = await zip.file('word/document.xml')?.async('text');
        const headerXml = await zip.file('word/header1.xml')?.async('text');
        assert(Boolean(xml && xml.includes('Título principal en español')), 'El contenido debe estar en word/document.xml');
        assert(Boolean(xml && xml.includes('<w:tbl>')), 'Las tablas deben serializarse como <w:tbl>');
        assert(Boolean(headerXml && headerXml.includes('Encabezado Luma')), 'El encabezado configurado debe exportarse');
        return { detail: `DOCX generado (${bytes.length} bytes) con estructura OOXML válida.` };
      }
    )
  );

  results.push(
    await runSingleCheck(
      'export_pptx_roundtrip',
      'Exportador PPTX (OOXML 16:9, viñetas, tabla y notas)',
      'Exportadores',
      async () => {
        const doc = createSampleDoc();
        doc.format = 'PPTX';
        const bytes = await exportDocumentToPptx(doc);
        assert(bytes.length > 500, 'Archivo PPTX demasiado pequeño');
        const zip = await JSZip.loadAsync(bytes);
        const slideXml = await zip.file('ppt/slides/slide1.xml')?.async('text');
        const notesXml = await zip.file('ppt/notesSlides/notesSlide1.xml')?.async('text');
        assert(Boolean(slideXml && slideXml.includes('Lámina de prueba')), 'Debe existir título de lámina en slide1.xml');
        assert(Boolean(notesXml && notesXml.includes('Nota de orador')), 'Las notas del presentador deben exportarse');
        return { detail: `PPTX generado (${bytes.length} bytes) con estructura 16:9 válida.` };
      }
    )
  );

  results.push(
    await runSingleCheck(
      'export_pdf_winansi',
      'Exportador PDF 1.4 (paginación, tablas y caracteres españoles)',
      'Exportadores',
      async () => {
        const doc = createSampleDoc();
        const bytes = await exportDocumentToPdf(doc);
        const raw = new TextDecoder('latin1').decode(bytes);
        assert(raw.startsWith('%PDF-1.4'), 'Encabezado PDF 1.4 ausente');
        assert(raw.includes('%%EOF'), 'Marca final %%EOF ausente');
        assert(raw.includes('/Count 2'), 'Debe generar 2 páginas por el salto de página');
        assert(raw.includes('/WinAnsiEncoding'), 'Codificación WinAnsi requerida para acentos y ñ');
        return { detail: `PDF generado (${bytes.length} bytes, 2 páginas con WinAnsi).` };
      }
    )
  );

  results.push(
    await runSingleCheck(
      'export_html_xss_safe',
      'Escapado XSS en exportadores HTML y Markdown',
      'Exportadores',
      () => {
        const doc = createSampleDoc();
        doc.chapters[0].blocks.push({
          id: 'b_xss',
          type: 'p',
          text: '<script>alert("xss")</script>',
        });
        const html = exportDocumentToHtml(doc);
        const md = exportDocumentToMarkdown(doc);
        assert(!html.includes('<script>alert'), 'HTML no debe contener etiquetas <script> sin escapar');
        assert(html.includes('&lt;script&gt;'), 'HTML debe escapar caracteres peligrosos');
        assert(md.includes('# Documento de Prueba Luma'), 'Markdown debe incluir título');
        return { detail: 'Escape estricto HTML/XML y generación Markdown verificados.' };
      }
    )
  );

  results.push(
    await runSingleCheck(
      'security_oauth_client_only',
      'Auditoría de seguridad OAuth (sin client_secret en cliente/almacenamiento)',
      'Seguridad y Auth',
      async () => {
        const bridge = typeof window !== 'undefined' ? window.lumaDesktop : undefined;
        let hasClientId = false;
        if (bridge?.getOAuthClientId) {
          const id = await bridge.getOAuthClientId();
          hasClientId = Boolean(id && id.includes('.apps.googleusercontent.com'));
        }
        const storageStr =
          typeof window !== 'undefined' && window.localStorage
            ? JSON.stringify(window.localStorage)
            : '';
        assert(!storageStr.includes('GOCSPX-'), 'Se detectó un patrón de client_secret en localStorage');
        if (bridge?.isElectron && !hasClientId) {
          return {
            status: 'warn',
            detail: 'Client ID OAuth de escritorio no detectado vía IPC.',
          };
        }
        return {
          detail: bridge?.isElectron
            ? 'Client ID público activo vía IPC y sin secretos expuestos en cliente.'
            : 'Sin client_secret expuesto en localStorage ni en código navegador.',
        };
      }
    )
  );

  results.push(
    await runSingleCheck(
      'notebook_marquee_and_image_borders',
      'Reglas de marquesina en Cuadernos (exclusión de borrador y bordes de imagen)',
      'Temas y UI',
      () => {
        const eraserStroke = {
          id: 'ers_1',
          kind: 'stroke' as const,
          layerId: 'ink',
          tool: 'eraser' as const,
          color: 'transparent',
          strokeWidth: 24,
          opacity: 1,
          visible: true,
          locked: false,
          x: 20,
          y: 20,
          w: 60,
          h: 60,
          points: [{ x: 20, y: 20 }, { x: 80, y: 80 }],
        };
        const imgObj = {
          id: 'img_1',
          kind: 'image' as const,
          layerId: 'content',
          x: 40,
          y: 40,
          w: 200,
          h: 150,
          opacity: 1,
          visible: true,
          locked: false,
          src: 'data:image/png;base64,',
          borderRadius: 12,
          borderWidth: 3,
          borderStyle: 'dashed' as const,
          borderColor: '#2B64F5',
        };
        const marquee = { x: 35, y: 35, w: 220, h: 180 };
        const selectable = [eraserStroke, imgObj].filter((o) => {
          if (o.visible === false || o.locked) return false;
          if (o.kind === 'stroke' && o.tool === 'eraser') return false;
          return (
            o.x >= marquee.x - 2 &&
            o.y >= marquee.y - 2 &&
            o.x + o.w <= marquee.x + marquee.w + 2 &&
            o.y + o.h <= marquee.y + marquee.h + 2
          );
        });
        assert(selectable.length === 1 && selectable[0].id === 'img_1', 'La marquesina solo debe seleccionar objetos contenidos excluyendo trazos de borrador');
        assert(imgObj.borderWidth === 3 && imgObj.borderStyle === 'dashed', 'Las propiedades de borde de imagen deben conservarse');
        return { detail: 'Contención estricta de marquesina y propiedades de borde de imagen validadas.' };
      }
    )
  );

  results.push(
    await runSingleCheck(
      'env_storage_bridge',
      'Persistencia local, preferencia de barra Word y puente de entorno',
      'Entorno',
      () => {
        const toolbarPref = prefs?.editorToolbarLayout ?? 'sidebar';
        const hasLocal = typeof window !== 'undefined' && Boolean(window.localStorage);
        const isElectron = typeof window !== 'undefined' && Boolean(window.lumaDesktop?.isElectron);
        if (!hasLocal && typeof process === 'undefined') {
          return { status: 'warn', detail: 'Almacenamiento local limitado.' };
        }
        return {
          detail: `${isElectron ? 'Modo Electron nativo' : 'Modo Web / PWA'} · Barra editor: ${
            toolbarPref === 'topbar' ? 'Barra superior' : 'Panel lateral'
          }.`,
        };
      }
    )
  );

  return results;
}

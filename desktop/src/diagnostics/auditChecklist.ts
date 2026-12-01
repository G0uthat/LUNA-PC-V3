export type AuditStatus = 'pending' | 'pass' | 'fail' | 'na';

export interface AuditChecklistItem {
  id: string;
  area:
    | 'Shell y Navegación'
    | 'Biblioteca y Sagas'
    | 'Editor Estilo Word'
    | 'Exportadores DOCX/PPTX/PDF'
    | 'Cuadernos Visuales'
    | 'Google Drive y Auth'
    | 'Diccionario, Temas y Ajustes';
  title: string;
  description: string;
  status: AuditStatus;
  notes: string;
  updatedAt?: number;
}

const AUDIT_STORAGE_KEY = 'luma_audit_checklist_v1';

export const DEFAULT_AUDIT_ITEMS: Array<Omit<AuditChecklistItem, 'status' | 'notes'>> = [
  {
    id: 'shell_tabs_sidebar',
    area: 'Shell y Navegación',
    title: 'Pestañas, barra lateral y Command Palette (Ctrl+K)',
    description: 'Abrir/cerrar pestañas, colapsar sidebar con Ctrl+\\, vista dividida y comandos rápidos.',
  },
  {
    id: 'shell_fullscreen_zen',
    area: 'Shell y Navegación',
    title: 'Modo inmersivo / Pantalla completa (F11 / ESC)',
    description: 'Auto-ocultado de barras en lectura, botón de pantalla completa y salida con ESC.',
  },
  {
    id: 'lib_import_formats',
    area: 'Biblioteca y Sagas',
    title: 'Importación de archivos (EPUB, PDF, DOCX, PPTX, FB2, TXT)',
    description: 'Importar mediante diálogo nativo o arrastrar/soltar y verificar metadatos y conteo.',
  },
  {
    id: 'lib_sagas_search',
    area: 'Biblioteca y Sagas',
    title: 'Sagas, fijado de libros y búsqueda global',
    description: 'Crear sagas, ordenar volúmenes, fijar documentos recientes y filtrar biblioteca.',
  },
  {
    id: 'word_edit_inline',
    area: 'Editor Estilo Word',
    title: 'Edición directa en lienzo estilo Word (títulos, listas, citas, sangría)',
    description: 'Activar "Editar documento", modificar bloques, aplicar estilos T1-T3, alineación e interlineado.',
  },
  {
    id: 'word_rich_runs',
    area: 'Editor Estilo Word',
    title: 'Formato inline por selección (negrita, cursiva, color, resaltado, sup/sub)',
    description: 'Seleccionar fragmentos de texto dentro de un párrafo y conservar estilo tras recargar.',
  },
  {
    id: 'word_tables_images',
    area: 'Editor Estilo Word',
    title: 'Tablas editables, imágenes y saltos de página',
    description: 'Insertar tablas, agregar/quitar filas y columnas, editar celdas, insertar imágenes y saltos.',
  },
  {
    id: 'word_toolbar_config',
    area: 'Editor Estilo Word',
    title: 'Barra de herramientas configurable (Panel lateral vs Barra superior)',
    description: 'Alternar entre panel lateral derecho y barra superior tipo Word desde Configuración o editor.',
  },
  {
    id: 'word_pptx_pdf_modes',
    area: 'Editor Estilo Word',
    title: 'Edición de láminas PPTX y cambio PDF (Anotar PDF vs Editar Word)',
    description: 'Crear/duplicar/mover/eliminar láminas en PPTX y alternar submodos en archivos PDF.',
  },
  {
    id: 'word_find_undo',
    area: 'Editor Estilo Word',
    title: 'Deshacer/Rehacer y Buscar y reemplazar',
    description: 'Revertir cambios de edición y ejecutar reemplazos globales sensibles o no a mayúsculas.',
  },
  {
    id: 'exp_docx_pptx_pdf',
    area: 'Exportadores DOCX/PPTX/PDF',
    title: 'Exportación local a DOCX, PPTX, PDF, HTML y Markdown',
    description: 'Exportar documento editado a cada formato y verificar apertura sin errores en visor externo o Luma.',
  },
  {
    id: 'nb_canvas_tools',
    area: 'Cuadernos Visuales',
    title: 'Herramientas de cuaderno (pluma, formas, tablas, texto, capas)',
    description: 'Dibujar, mover objetos, deshacer/rehacer y guardar automáticamente en IndexedDB/disco.',
  },
  {
    id: 'drive_oauth_pkce',
    area: 'Google Drive y Auth',
    title: 'Inicio de sesión Google PKCE sin client_secret en cliente',
    description: 'Login loopback en navegador externo, worker /token y /refresh, y persistencia cifrada con safeStorage.',
  },
  {
    id: 'drive_sync_offline',
    area: 'Google Drive y Auth',
    title: 'Sincronización luma-profile.json y modo sin conexión',
    description: 'Subir/descargar cambios en carpeta /LUMA y conservar acceso local cuando no hay internet.',
  },
  {
    id: 'dict_themes_settings',
    area: 'Diccionario, Temas y Ajustes',
    title: 'Diccionario contextual, 17 temas y diagnóstico en vivo',
    description: 'Consultar significados/traducción al seleccionar texto, cambiar tema claro/oscuro y correr pruebas.',
  },
];

export function loadAuditChecklist(): AuditChecklistItem[] {
  const base = DEFAULT_AUDIT_ITEMS.map((item) => ({
    ...item,
    status: 'pending' as AuditStatus,
    notes: '',
  }));

  if (typeof window === 'undefined' || !window.localStorage) return base;

  try {
    const raw = window.localStorage.getItem(AUDIT_STORAGE_KEY);
    if (!raw) return base;
    const saved = JSON.parse(raw) as Record<
      string,
      { status?: AuditStatus; notes?: string; updatedAt?: number }
    >;
    return base.map((item) => {
      const patch = saved[item.id];
      if (!patch) return item;
      return {
        ...item,
        status: patch.status ?? 'pending',
        notes: patch.notes ?? '',
        updatedAt: patch.updatedAt,
      };
    });
  } catch {
    return base;
  }
}

export function saveAuditChecklist(items: AuditChecklistItem[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const map: Record<string, { status: AuditStatus; notes: string; updatedAt?: number }> = {};
    for (const item of items) {
      map[item.id] = {
        status: item.status,
        notes: item.notes,
        updatedAt: item.updatedAt,
      };
    }
    window.localStorage.setItem(AUDIT_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export function resetAuditChecklist(): AuditChecklistItem[] {
  const fresh = DEFAULT_AUDIT_ITEMS.map((item) => ({
    ...item,
    status: 'pending' as AuditStatus,
    notes: '',
  }));
  saveAuditChecklist(fresh);
  return fresh;
}

export function buildAuditMarkdownReport(
  items: AuditChecklistItem[],
  testResults: Array<{
    name: string;
    category: string;
    status: 'pass' | 'warn' | 'fail';
    detail: string;
    durationMs: number;
  }>
): string {
  const now = new Date().toISOString();
  const lines: string[] = [
    '# Reporte de Auditoría y Pruebas — Luma Desktop',
    `Fecha: ${now}`,
    '',
    '## 1. Resultados de Pruebas Automatizadas',
  ];

  for (const r of testResults) {
    const label = r.status === 'pass' ? 'APROBADO' : r.status === 'warn' ? 'ADVERTENCIA' : 'FALLIDO';
    lines.push(`- [${label}] (${r.category}) ${r.name} (${r.durationMs}ms) — ${r.detail}`);
  }

  lines.push('', '## 2. Matriz Interactiva de Revisión Funcional');
  const areas = Array.from(new Set(items.map((i) => i.area)));
  for (const area of areas) {
    lines.push('', `### ${area}`);
    items
      .filter((i) => i.area === area)
      .forEach((i) => {
        const badge =
          i.status === 'pass'
            ? 'APROBADO'
            : i.status === 'fail'
              ? 'CON ERROR'
              : i.status === 'na'
                ? 'NO APLICA'
                : 'PENDIENTE';
        lines.push(`- [${badge}] **${i.title}** — ${i.description}`);
        if (i.notes.trim()) {
          lines.push(`  - Nota QA: ${i.notes.trim()}`);
        }
      });
  }
  return lines.join('\n');
}

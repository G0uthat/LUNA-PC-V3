import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { runLumaAutomatedSuite } from '../src/diagnostics/lumaTestSuite.ts';
import {
  buildAuditMarkdownReport,
  DEFAULT_AUDIT_ITEMS,
} from '../src/diagnostics/auditChecklist.ts';
import { createSeedWorkspace } from '../src/data/seedWorkspace.ts';

async function main() {
  const rootDir = path.resolve(import.meta.dirname, '..');
  const seed = createSeedWorkspace();

  console.log('=== Luma Desktop — Suite de Pruebas y Auditoría ===');

  // 1. Run shared browser+Node automated suite
  const suiteResults = await runLumaAutomatedSuite(seed.prefs);
  let failures = 0;

  for (const r of suiteResults) {
    const icon = r.status === 'pass' ? 'PASS' : r.status === 'warn' ? 'WARN' : 'FAIL';
    console.log(`[${icon}] (${r.category}) ${r.name} [${r.durationMs}ms] -> ${r.detail}`);
    if (r.status === 'fail') failures += 1;
  }

  // 2. Node-only filesystem, security & packaging audit checks
  const pkgPath = path.join(rootDir, 'package.json');
  const pkgRaw = fs.readFileSync(pkgPath, 'utf8');
  const pkg = JSON.parse(pkgRaw);
  assert.equal(pkg.build?.nsis?.include, undefined, 'package.json build.nsis.include debe haberse eliminado (archivo inexistente)');
  assert.ok(
    Array.isArray(pkg.build?.files) && pkg.build.files.includes('!.env'),
    'package.json build.files debe excluir !.env'
  );
  console.log('[PASS] (Empaquetado) electron-builder package.json válido y sin referencias rotas');

  const mainCjsPath = path.join(rootDir, 'electron', 'main.cjs');
  const mainCjs = fs.readFileSync(mainCjsPath, 'utf8');
  assert.ok(
    !mainCjs.includes('GOCSPX-'),
    'electron/main.cjs no debe contener secretos OAuth reales'
  );
  assert.ok(
    !mainCjs.includes('dotenv'),
    'electron/main.cjs no debe importar dotenv'
  );
  assert.ok(
    mainCjs.includes('SESSION_MAX_DAYS'),
    'electron/main.cjs debe definir SESSION_MAX_DAYS'
  );
  assert.ok(
    mainCjs.includes('safeStorage'),
    'electron/main.cjs debe cifrar sesiones con safeStorage'
  );
  console.log('[PASS] (Seguridad Electron) main.cjs verificado: sin dotenv, sin secretos, safeStorage activo');

  const preloadPath = path.join(rootDir, 'electron', 'preload.cjs');
  const preloadRaw = fs.readFileSync(preloadPath, 'utf8');
  assert.ok(preloadRaw.includes('saveExport'), 'preload.cjs debe exponer saveExport');
  assert.ok(preloadRaw.includes('oauthGoogle'), 'preload.cjs debe exponer oauthGoogle');
  assert.ok(preloadRaw.includes('silentRefreshGoogle'), 'preload.cjs debe exponer silentRefreshGoogle');
  console.log('[PASS] (IPC Preload) preload.cjs expone correctamente la API lumaDesktop');

  const reportPreview = buildAuditMarkdownReport(
    DEFAULT_AUDIT_ITEMS.map((item) => ({
      ...item,
      status: 'pass',
      notes: '',
    })),
    suiteResults
  );
  assert.ok(
    reportPreview.includes('# Reporte de Auditoría y Pruebas'),
    'buildAuditMarkdownReport debe generar un informe Markdown válido'
  );
  console.log('[PASS] (Auditoría) Checklist de 7 áreas y generador de informe verificados');

  if (failures > 0) {
    console.error(`\nFALLARON ${failures} prueba(s).`);
    process.exit(1);
  }
  console.log(`\nTodas las pruebas finalizaron correctamente (${suiteResults.length + 4} verificaciones OK).`);
}

main().catch((err) => {
  console.error('[FAIL] Error inesperado en la suite:', err);
  process.exit(1);
});

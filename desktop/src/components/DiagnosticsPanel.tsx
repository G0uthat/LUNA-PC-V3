import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Play,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import { WorkspacePreferences } from '../types';
import {
  AuditChecklistItem,
  AuditStatus,
  buildAuditMarkdownReport,
  loadAuditChecklist,
  resetAuditChecklist,
  saveAuditChecklist,
} from '../diagnostics/auditChecklist';
import { DiagnosticCheckResult, runLumaAutomatedSuite } from '../diagnostics/lumaTestSuite';
import { triggerFileDownload } from '../utils/documentExporter';

interface DiagnosticsPanelProps {
  prefs: WorkspacePreferences;
}

const STATUS_META: Record<
  AuditStatus,
  { label: string; colorClass: string }
> = {
  pending: { label: 'Pendiente', colorClass: 'text-[#D97706]' },
  pass: { label: 'Aprobado', colorClass: 'text-[#16A34A]' },
  fail: { label: 'Con error', colorClass: 'text-[#DC2626]' },
  na: { label: 'No aplica', colorClass: 'text-[var(--luma-ink-muted)]' },
};

export const DiagnosticsPanel: React.FC<DiagnosticsPanelProps> = ({ prefs }) => {
  const [testResults, setTestResults] = useState<DiagnosticCheckResult[]>([]);
  const [runningTests, setRunningTests] = useState(false);
  const [lastRunAt, setLastRunAt] = useState<number | null>(null);
  const [checklist, setChecklist] = useState<AuditChecklistItem[]>(() => loadAuditChecklist());
  const [areaFilter, setAreaFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<AuditStatus | 'ALL'>('ALL');
  const [exportMessage, setExportMessage] = useState<string | null>(null);

  const handleRunTests = async () => {
    setRunningTests(true);
    try {
      const res = await runLumaAutomatedSuite(prefs);
      setTestResults(res);
      setLastRunAt(Date.now());
    } finally {
      setRunningTests(false);
    }
  };

  const updateItem = (id: string, patch: Partial<AuditChecklistItem>) => {
    setChecklist((prev) => {
      const next = prev.map((it) =>
        it.id === id ? { ...it, ...patch, updatedAt: Date.now() } : it
      );
      saveAuditChecklist(next);
      return next;
    });
  };

  const handleResetChecklist = () => {
    setChecklist(resetAuditChecklist());
  };

  const handleExportReport = async (format: 'md' | 'json') => {
    const stamp = new Date().toISOString().slice(0, 10);
    if (format === 'json') {
      const payload = JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          automatedTests: testResults,
          checklist,
        },
        null,
        2
      );
      await triggerFileDownload(`luma-diagnostico-${stamp}.json`, payload, 'utf8');
      setExportMessage(`Reporte JSON guardado (${stamp}).`);
    } else {
      const md = buildAuditMarkdownReport(checklist, testResults);
      await triggerFileDownload(`luma-diagnostico-${stamp}.md`, md, 'utf8');
      setExportMessage(`Reporte Markdown guardado (${stamp}).`);
    }
    window.setTimeout(() => setExportMessage(null), 2600);
  };

  const areas = useMemo(
    () => Array.from(new Set(checklist.map((i) => i.area))),
    [checklist]
  );

  const filteredChecklist = useMemo(
    () =>
      checklist.filter(
        (it) =>
          (areaFilter === 'ALL' || it.area === areaFilter) &&
          (statusFilter === 'ALL' || it.status === statusFilter)
      ),
    [checklist, areaFilter, statusFilter]
  );

  const testSummary = useMemo(() => {
    let pass = 0;
    let warn = 0;
    let fail = 0;
    for (const r of testResults) {
      if (r.status === 'pass') pass++;
      else if (r.status === 'warn') warn++;
      else fail++;
    }
    return { pass, warn, fail };
  }, [testResults]);

  const checklistPassCount = useMemo(
    () => checklist.filter((i) => i.status === 'pass').length,
    [checklist]
  );

  return (
    <div className="space-y-5">
      {/* Header Control Bar */}
      <section className="p-4 rounded-xl border border-[var(--luma-border)] bg-[var(--luma-bg)] space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-sm font-bold flex items-center gap-2">
              <ClipboardCheck className="w-4 h-4 text-[var(--luma-accent)]" />
              <span>Diagnóstico y Pruebas de Luma</span>
            </div>
            <p className="text-xs text-[var(--luma-ink-muted)] mt-0.5 tabular-nums">
              {testResults.length > 0
                ? `${testSummary.pass} aprobadas · ${testSummary.warn} advertencias · ${testSummary.fail} fallidas`
                : 'Ejecuta las pruebas en vivo para verificar editor, exportadores, temas y seguridad.'}
              {' · '}
              {checklistPassCount}/{checklist.length} funciones auditadas
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={runningTests}
              onClick={() => void handleRunTests()}
              className="h-8 px-3 rounded-lg bg-[var(--luma-accent)] text-[var(--luma-on-accent)] text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-95 disabled:opacity-55"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{runningTests ? 'Ejecutando...' : 'Ejecutar pruebas'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleExportReport('md')}
              className="h-8 px-2.5 rounded-lg border border-[var(--luma-border)] bg-[var(--luma-surface)] hover:bg-[var(--luma-surface-alt)] text-xs font-medium inline-flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" />
              <span>.md</span>
            </button>
            <button
              type="button"
              onClick={() => void handleExportReport('json')}
              className="h-8 px-2.5 rounded-lg border border-[var(--luma-border)] bg-[var(--luma-surface)] hover:bg-[var(--luma-surface-alt)] text-xs font-medium inline-flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" />
              <span>.json</span>
            </button>
          </div>
        </div>

        {lastRunAt && (
          <div className="text-[11px] text-[var(--luma-ink-muted)] tabular-nums">
            Última ejecución: {new Date(lastRunAt).toLocaleTimeString()}
          </div>
        )}
        {exportMessage && (
          <div className="text-xs font-medium text-[#16A34A]">{exportMessage}</div>
        )}
      </section>

      {/* Automated Test Suite Results */}
      <section className="rounded-xl border border-[var(--luma-border)] bg-[var(--luma-bg)] overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[var(--luma-border)] bg-[var(--luma-surface)] flex items-center justify-between text-xs font-semibold">
          <span>Batería de pruebas automatizadas ({testResults.length})</span>
          {testResults.length > 0 && (
            <span className="text-[11px] text-[var(--luma-ink-muted)] tabular-nums">
              {testSummary.pass}/{testResults.length} OK
            </span>
          )}
        </div>

        {testResults.length === 0 ? (
          <div className="p-4 text-xs text-[var(--luma-ink-muted)]">
            Pulsa <strong>Ejecutar pruebas</strong> para validar las mutaciones estilo Word, exportación DOCX/PPTX/PDF, temas y auditoría OAuth sin salir de la aplicación.
          </div>
        ) : (
          <div className="divide-y divide-[var(--luma-border)]">
            {testResults.map((res) => (
              <div key={res.id} className="px-4 py-2.5 flex items-start justify-between gap-3 text-xs">
                <div className="min-w-0 space-y-0.5">
                  <div className="font-semibold flex items-center gap-2">
                    {res.status === 'pass' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
                    ) : res.status === 'warn' ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 text-[#DC2626] shrink-0" />
                    )}
                    <span className="truncate">{res.name}</span>
                  </div>
                  <div className="text-[11px] text-[var(--luma-ink-muted)] pl-5">
                    {res.category} · {res.detail}
                  </div>
                </div>
                <span className="text-[11px] font-mono text-[var(--luma-ink-muted)] tabular-nums shrink-0">
                  {res.durationMs}ms
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Interactive Feature Audit Checklist */}
      <section className="rounded-xl border border-[var(--luma-border)] bg-[var(--luma-bg)] overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--luma-border)] bg-[var(--luma-surface)] flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold">
            Lista de revisión manual por módulo ({filteredChecklist.length})
          </span>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <select
              value={areaFilter}
              onChange={(e) => setAreaFilter(e.target.value)}
              className="h-7 px-2 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] outline-none"
            >
              <option value="ALL">Todas las áreas</option>
              {areas.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as AuditStatus | 'ALL')}
              className="h-7 px-2 rounded-md border border-[var(--luma-border)] bg-[var(--luma-bg)] outline-none"
            >
              <option value="ALL">Todos los estados</option>
              <option value="pending">Pendiente</option>
              <option value="pass">Aprobado</option>
              <option value="fail">Con error</option>
              <option value="na">No aplica</option>
            </select>
            <button
              type="button"
              onClick={handleResetChecklist}
              title="Reiniciar checklist"
              className="h-7 px-2 rounded-md border border-[var(--luma-border)] hover:bg-[var(--luma-surface-alt)] inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reiniciar</span>
            </button>
          </div>
        </div>

        <div className="divide-y divide-[var(--luma-border)] max-h-[360px] overflow-y-auto">
          {filteredChecklist.map((item) => {
            const meta = STATUS_META[item.status];
            return (
              <div key={item.id} className="p-3.5 space-y-2 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-semibold text-[var(--luma-ink-muted)]">
                      {item.area}
                    </div>
                    <div className="font-semibold text-[var(--luma-ink)]">{item.title}</div>
                    <div className="text-[11px] text-[var(--luma-ink-muted)] mt-0.5">
                      {item.description}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className={`text-[11px] font-semibold ${meta.colorClass}`}>
                      {meta.label}
                    </span>
                    <select
                      value={item.status}
                      onChange={(e) =>
                        updateItem(item.id, { status: e.target.value as AuditStatus })
                      }
                      className="h-7 px-2 rounded-md border border-[var(--luma-border)] bg-[var(--luma-surface)] text-[11px] outline-none"
                    >
                      <option value="pending">Pendiente</option>
                      <option value="pass">Aprobado</option>
                      <option value="fail">Con error</option>
                      <option value="na">No aplica</option>
                    </select>
                  </div>
                </div>

                <input
                  value={item.notes}
                  onChange={(e) => updateItem(item.id, { notes: e.target.value })}
                  placeholder="Anotar hallazgo, error detectado o verificación..."
                  className="w-full h-7 px-2.5 rounded-md border border-[var(--luma-border)] bg-[var(--luma-surface)] text-[11px] outline-none focus:border-[var(--luma-accent)]"
                />
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};

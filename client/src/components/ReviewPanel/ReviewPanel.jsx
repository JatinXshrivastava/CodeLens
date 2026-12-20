import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Bug, Lightbulb, TrendingUp, FileText, Download,
  ChevronDown, ChevronUp, AlertTriangle, CheckCircle2, Info, ShieldCheck, Layers
} from 'lucide-react';
import ScoreGauge from './ScoreGauge';
import { useTheme } from '../../context/ThemeContext';
import { exportReviewPdf } from '../../utils/exportReviewPdf';
import {
  extractFindingProvenance,
  formatDuration,
  getAnalyzerRows,
  getAnalyzerStatusMeta,
  getModeMeta,
  getReviewCompletionState,
} from '../../utils/analysisMeta';
import toast from 'react-hot-toast';

const severityConfig = {
  high:   { label: 'High',   cls: 'badge-high',   icon: AlertTriangle },
  medium: { label: 'Medium', cls: 'badge-medium',  icon: Info },
  low:    { label: 'Low',    cls: 'badge-low',     icon: Info },
};

function Section({ icon: Icon, title, color, items, renderItem, emptyMsg, defaultOpen = true }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      className="glass-card overflow-hidden"
    >
      <button
        className="w-full flex items-center justify-between p-4 text-left"
        onClick={() => setOpen((p) => !p)}
      >
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg flex items-center justify-center" style={{ background: `${color}20` }}>
            <Icon className="w-4 h-4" style={{ color }} />
          </div>
          <span className="font-semibold text-slate-800 dark:text-white/90 text-sm">{title}</span>
          <span className="text-xs font-medium px-2 py-0.5 rounded-full" style={{ background: `${color}20`, color }}>
            {items.length}
          </span>
        </div>
        {open ? <ChevronUp className="w-4 h-4 text-slate-400 dark:text-white/30" /> : <ChevronDown className="w-4 h-4 text-slate-400 dark:text-white/30" />}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ height: 0 }}
            animate={{ height: 'auto' }}
            exit={{ height: 0 }}
            className="overflow-hidden"
          >
            <div className="px-4 pb-4 space-y-2.5 border-t border-slate-200 dark:border-white/[0.05] pt-3">
              {items.length === 0 ? (
                <div className="flex items-center gap-2 text-sm text-emerald-600 dark:text-emerald-400/70 py-2">
                  <CheckCircle2 className="w-4 h-4" />
                  {emptyMsg}
                </div>
              ) : items.map((item, i) => renderItem(item, i))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

function FindingProvenanceMeta({ finding, showLineBadge = false }) {
  const [expanded, setExpanded] = useState(false);
  const prov = extractFindingProvenance(finding);

  if (!prov.hasAnyMetadata && !(showLineBadge && prov.lineRange)) {
    return null;
  }

  return (
    <div className="mt-2 space-y-1.5 min-w-0">
      <div className="flex items-center gap-1.5 flex-wrap">
        {showLineBadge && prov.lineRange && (
          <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-white/[0.08] text-slate-700 dark:text-white/70">
            {prov.lineRange}
          </span>
        )}
        {prov.originMeta && (
          <span
            title={prov.originMeta.title}
            className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full border ${prov.originMeta.cls}`}
          >
            {prov.originMeta.label}
          </span>
        )}
        {prov.tools.map((tool) => (
          <span
            key={tool}
            className="text-[10px] font-medium px-1.5 py-0.5 rounded border bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-white/60 border-slate-200 dark:border-white/[0.1]"
          >
            {tool}
          </span>
        ))}
        {prov.ruleId && (
          <span className="text-[10px] font-mono text-slate-500 dark:text-white/45 break-all">
            {prov.ruleId}
          </span>
        )}
        {prov.hasDetails && (
          <button
            type="button"
            onClick={() => setExpanded((p) => !p)}
            aria-expanded={expanded}
            className="text-[10px] font-medium text-brand-600 dark:text-brand-400 hover:underline inline-flex items-center gap-0.5 ml-auto"
          >
            {expanded ? 'Hide details' : 'Details'}
            {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>
        )}
      </div>

      {expanded && prov.hasDetails && (
        <div className="p-2.5 rounded-lg bg-slate-100/80 dark:bg-black/25 border border-slate-200 dark:border-white/[0.08] text-[11px] space-y-1.5 text-slate-700 dark:text-white/70 min-w-0">
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {prov.lineRange && (
              <span>
                <span className="text-slate-500 dark:text-white/40">Location:</span>{' '}
                <span className="font-mono">{prov.lineRange}</span>
              </span>
            )}
            {prov.category && (
              <span>
                <span className="text-slate-500 dark:text-white/40">Category:</span>{' '}
                <span className="capitalize">{prov.category}</span>
              </span>
            )}
            {prov.confidence && (
              <span>
                <span className="text-slate-500 dark:text-white/40">Confidence:</span>{' '}
                <span className="capitalize">{prov.confidence}</span>
              </span>
            )}
            {prov.verified !== null && (
              <span
                title={
                  prov.verified
                    ? 'Location and snippet matched the submitted code. This does not prove the reported defect is confirmed.'
                    : 'No source-grounded location/snippet match was recorded for this finding.'
                }
              >
                <span className="text-slate-500 dark:text-white/40">Evidence:</span>{' '}
                <span className={prov.verified ? 'text-emerald-700 dark:text-emerald-300 font-medium' : 'text-slate-500 dark:text-white/50'}>
                  {prov.verified ? 'Source-grounded' : 'Unverified evidence'}
                </span>
              </span>
            )}
          </div>
          {prov.ruleId && (
            <div className="break-all">
              <span className="text-slate-500 dark:text-white/40">Rule ID:</span>{' '}
              <span className="font-mono">{prov.ruleId}</span>
            </div>
          )}
          {prov.codeSnippet && (
            <pre className="mt-1 text-[11px] font-mono bg-white/80 dark:bg-black/35 border border-slate-200 dark:border-white/[0.08] p-2 rounded overflow-x-auto max-w-full whitespace-pre-wrap break-words text-slate-800 dark:text-white/80">
              {prov.codeSnippet}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

function AnalyzerStatusCard({ analysisMeta }) {
  const [open, setOpen] = useState(false);
  const rows = getAnalyzerRows(analysisMeta);
  const totalMs = formatDuration(analysisMeta?.timings?.totalMs);
  if (rows.length === 0) return null;

  return (
    <div className="glass-card overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-2 px-4 py-3 text-left"
      >
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <Layers className="w-4 h-4 text-brand-600 dark:text-brand-400 shrink-0" />
          <span className="font-semibold text-slate-800 dark:text-white/90 text-xs sm:text-sm">
            Analyzer Status
          </span>
          <div className="flex items-center gap-1.5 flex-wrap">
            {rows.map((row) => {
              const st = getAnalyzerStatusMeta(row.status);
              return (
                <span
                  key={row.key}
                  className={`text-[10px] font-medium px-1.5 py-0.5 rounded-full border ${st.cls}`}
                >
                  {row.name}: {st.label}
                </span>
              );
            })}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {totalMs && (
            <span className="text-[11px] font-mono text-slate-400 dark:text-white/35 hidden sm:inline">
              {totalMs}
            </span>
          )}
          {open ? (
            <ChevronUp className="w-4 h-4 text-slate-400 dark:text-white/30" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400 dark:text-white/30" />
          )}
        </div>
      </button>

      {open && (
        <div className="px-4 pb-3 pt-2 border-t border-slate-200 dark:border-white/[0.05] space-y-2">
          {rows.map((row) => {
            const st = getAnalyzerStatusMeta(row.status);
            const dur = formatDuration(row.durationMs);
            return (
              <div
                key={row.key}
                className="flex flex-wrap items-center justify-between gap-2 text-xs p-2 rounded-lg bg-slate-50 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.06]"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-slate-800 dark:text-white/85">{row.name}</span>
                    {row.version && (
                      <span className="font-mono text-[11px] text-slate-500 dark:text-white/45 break-all">
                        {row.version}
                      </span>
                    )}
                  </div>
                  {row.extra && (
                    <div className="text-[10px] font-mono text-slate-400 dark:text-white/35 mt-0.5 break-all">
                      {row.extra}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  {typeof row.findingCount === 'number' && row.status === 'completed' && (
                    <span className="text-[11px] text-slate-500 dark:text-white/45">
                      {row.findingCount} finding{row.findingCount !== 1 ? 's' : ''}
                    </span>
                  )}
                  {dur && (
                    <span className="text-[11px] font-mono text-slate-400 dark:text-white/35">
                      {dur}
                    </span>
                  )}
                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${st.cls}`}>
                    {st.label}
                  </span>
                </div>
              </div>
            );
          })}
          <p className="text-[10px] text-slate-400 dark:text-white/35 flex items-center gap-1 pt-0.5">
            <ShieldCheck className="w-3 h-3 shrink-0" />
            &ldquo;Source-grounded&rdquo; indicates evidence matched the submitted code, not proof that a defect is confirmed.
          </p>
        </div>
      )}
    </div>
  );
}

function getFileStatusCls(status) {
  if (status === 'completed') return 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25';
  if (status === 'partial') return 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25';
  if (status === 'failed') return 'bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/25';
  if (status === 'unavailable') return 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25';
  return 'bg-slate-500/10 text-slate-600 dark:text-white/50 border-slate-300 dark:border-white/15';
}

function getFileBasename(filePath) {
  if (typeof filePath !== 'string' || !filePath) return 'file';
  const idx = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  return idx !== -1 ? filePath.slice(idx + 1) : filePath;
}

export default function ReviewPanel({
  result,
  filename,
  language,
  analysisMeta,
  analysisScope = 'single',
  files = [],
}) {
  const { darkMode } = useTheme();
  const [exporting, setExporting] = useState(false);
  const [activeFile, setActiveFile] = useState('__all__');

  if (!result) {
    return (
      <div className="glass-card flex-1 flex items-center justify-center p-8">
        <div className="text-center">
          <div className="w-16 h-16 rounded-2xl flex items-center justify-center mx-auto mb-4"
            style={{ background: 'rgba(124,58,237,0.1)', border: '1px solid rgba(124,58,237,0.2)' }}>
            <FileText className="w-8 h-8 text-brand-500/60 dark:text-brand-400/50" />
          </div>
          <p className="text-slate-500 dark:text-white/30 text-sm">Run an analysis to see results here</p>
        </div>
      </div>
    );
  }

  const { bugs = [], suggestions = [], improvements = [], score, summary = '' } = result;
  const hasScore = typeof score === 'number' && Number.isFinite(score);
  const modeMeta = getModeMeta(analysisMeta?.mode);
  const completion = getReviewCompletionState(analysisMeta);
  const safeFiles = Array.isArray(files) ? files.filter((f) => f && f.path) : [];
  const isMultiFile = analysisScope === 'multi' || safeFiles.length > 0;
  const hasIncompleteFile = isMultiFile && safeFiles.some((f) => f.status !== 'completed');
  const isPartialOverall = completion.isPartial || hasIncompleteFile;

  const effectiveActiveFile =
    activeFile === '__all__' || safeFiles.some((f) => f.path === activeFile)
      ? activeFile
      : '__all__';

  const matchesFile = (item) => {
    if (!isMultiFile || effectiveActiveFile === '__all__') return true;
    return item?.filePath === effectiveActiveFile;
  };
  const filteredBugs = bugs.filter(matchesFile);
  const filteredSuggestions = suggestions.filter(matchesFile);
  const filteredImprovements = improvements.filter(matchesFile);
  const countFindingsForFile = (fp) =>
    bugs.filter((i) => i?.filePath === fp).length +
    suggestions.filter((i) => i?.filePath === fp).length +
    improvements.filter((i) => i?.filePath === fp).length;
  const contextStats = analysisMeta?.contextStats;

  const exportPDF = () => {
    setExporting(true);
    try {
      exportReviewPdf({ result, filename, language, darkMode });
      toast.success('PDF exported! 📄');
    } catch {
      toast.error('Export failed. Please try again.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex flex-col gap-3 sm:gap-4 lg:h-full lg:overflow-y-auto panel-scroll lg:pr-1 min-w-0">
      {/* Header */}
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="glass-card p-4 sm:p-5 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4 min-w-0">
            <div className="self-center sm:self-auto shrink-0">
              <ScoreGauge score={score} size={112} />
            </div>
            <div className="min-w-0 text-center sm:text-left">
              <div className="flex items-center justify-center sm:justify-start gap-2 mb-1 flex-wrap">
                <h2 className="text-slate-900 dark:text-white font-bold text-lg">
                  {isPartialOverall ? 'Partial Review' : 'Review Complete'}
                </h2>
                {isMultiFile && (
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/30">
                    Multi-file ({safeFiles.length})
                  </span>
                )}
                {modeMeta && (
                  <span
                    className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                      isPartialOverall
                        ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30'
                        : 'bg-brand-500/10 text-brand-700 dark:text-brand-300 border-brand-500/30'
                    }`}
                  >
                    {completion.badgeLabel || modeMeta.label}
                  </span>
                )}
              </div>
              {filename && (
                <div className="flex items-center justify-center sm:justify-start gap-2 mb-2 flex-wrap min-w-0">
                  <span className="text-slate-400 dark:text-white/40 text-xs">📄</span>
                  <span className="text-slate-600 dark:text-white/60 text-xs font-mono break-all">{filename}</span>
                  {language && (
                    <span className="badge badge-success text-xs shrink-0">{language}</span>
                  )}
                </div>
              )}
              <div className="flex items-center justify-center sm:justify-start gap-x-3 gap-y-1.5 flex-wrap">
                <div className="flex items-center gap-1.5">
                  <Bug className="w-3.5 h-3.5 text-red-500 dark:text-red-400 shrink-0" />
                  <span className="text-slate-600 dark:text-white/50 text-xs">{bugs.length} bug{bugs.length !== 1 ? 's' : ''}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Lightbulb className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400 shrink-0" />
                  <span className="text-slate-600 dark:text-white/50 text-xs">{suggestions.length} suggestion{suggestions.length !== 1 ? 's' : ''}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <TrendingUp className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400 shrink-0" />
                  <span className="text-slate-600 dark:text-white/50 text-xs">{improvements.length} improvement{improvements.length !== 1 ? 's' : ''}</span>
                </div>
              </div>
              {!hasScore && (
                <p className="mt-2 text-xs text-slate-500 dark:text-white/50">
                  No AI quality score was calculated for this review.
                </p>
              )}
              {completion.note && (
                <p
                  className={`mt-1.5 text-xs ${
                    completion.isPartial
                      ? 'text-amber-700 dark:text-amber-300'
                      : 'text-slate-500 dark:text-white/45'
                  }`}
                >
                  {completion.note}
                </p>
              )}
            </div>
          </div>
          <button
            id="export-pdf-btn"
            onClick={exportPDF}
            disabled={exporting}
            className="btn-secondary text-xs h-9 px-4 w-full sm:w-auto shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            {exporting ? 'Exporting...' : 'Export PDF'}
          </button>
        </div>
      </motion.div>

      {/* Analyzer Status */}
      {analysisMeta && <AnalyzerStatusCard analysisMeta={analysisMeta} />}

      {/* Multi-file status & filter tabs */}
      {isMultiFile && safeFiles.length > 0 && (
        <div className="glass-card p-3 space-y-2.5 min-w-0">
          <div
            role="tablist"
            aria-label="Filter findings by file"
            className="flex items-center gap-1.5 flex-wrap"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeFile === '__all__'}
              onClick={() => setActiveFile('__all__')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                activeFile === '__all__'
                  ? 'bg-brand-500/15 border-brand-500/40 text-brand-700 dark:text-brand-300'
                  : 'bg-slate-100 dark:bg-white/[0.04] border-slate-200 dark:border-white/10 text-slate-600 dark:text-white/60 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              All files ({bugs.length + suggestions.length + improvements.length})
            </button>
            {safeFiles.map((f) => {
              const isSelected = activeFile === f.path;
              const fCount = countFindingsForFile(f.path);
              return (
                <button
                  key={f.path}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  title={`${f.path} — ${f.status}${f.errorCode ? ` (${f.errorCode})` : ''}`}
                  onClick={() => setActiveFile(f.path)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] border transition-colors max-w-full ${
                    isSelected
                      ? 'bg-brand-500/15 border-brand-500/40 text-slate-900 dark:text-white'
                      : 'bg-slate-100 dark:bg-white/[0.04] border-slate-200 dark:border-white/10 text-slate-700 dark:text-white/70 hover:bg-slate-200/70 dark:hover:bg-white/[0.08]'
                  }`}
                >
                  <span className="font-mono truncate max-w-[160px]">{getFileBasename(f.path)}</span>
                  <span className={`text-[9px] font-semibold px-1.5 py-0.2 rounded-full border capitalize ${getFileStatusCls(f.status)}`}>
                    {f.status}
                  </span>
                  {f.status === 'completed' || f.status === 'partial' ? (
                    <span className="text-slate-500 dark:text-white/40">({fCount})</span>
                  ) : null}
                </button>
              );
            })}
          </div>
          {contextStats && (
            <p className="text-[11px] text-slate-500 dark:text-white/45 leading-snug">
              Related cross-file context (read-only reference only, not reported as verified finding evidence):{' '}
              {contextStats.resolvedEdges || 0} import edge{contextStats.resolvedEdges === 1 ? '' : 's'} resolved
              {contextStats.truncatedFiles > 0
                ? `, ${contextStats.truncatedFiles} file${contextStats.truncatedFiles === 1 ? '' : 's'} context-truncated`
                : ''}
              .
            </p>
          )}
        </div>
      )}

      {/* Summary */}
      {summary && (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="glass-card p-4"
          style={{ borderLeft: '3px solid rgba(124,58,237,0.6)' }}
        >
          <p className="section-title mb-2">{hasScore ? 'AI Summary' : 'Analysis Summary'}</p>
          <p className="text-slate-700 dark:text-white/70 text-sm leading-relaxed">{summary}</p>
        </motion.div>
      )}

      {/* Bugs */}
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }}>
        <Section
          icon={Bug}
          title="Bugs Detected"
          color="#ef4444"
          items={filteredBugs}
          emptyMsg="No bugs detected — great job! 🎉"
          renderItem={(bug, i) => {
            const cfg = severityConfig[bug.severity] || severityConfig.medium;
            const SevIcon = cfg.icon;
            return (
              <motion.div key={`${bug.filePath || 'single'}-bug-${i}`} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }}
                transition={{ delay: i * 0.05 }}
                className="flex items-start gap-2.5 sm:gap-3 p-3 rounded-xl flex-wrap sm:flex-nowrap min-w-0"
                style={{ background: 'rgba(239,68,68,0.06)', border: '1px solid rgba(239,68,68,0.12)' }}
              >
                <SevIcon className="w-4 h-4 text-red-500 dark:text-red-400 mt-0.5 shrink-0" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap mb-1">
                    {isMultiFile && bug.filePath && (
                      <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-white/[0.08] text-slate-700 dark:text-white/75 break-all">
                        {bug.filePath}
                      </span>
                    )}
                    {bug.line && (
                      <span className="text-xs font-mono text-red-600 dark:text-red-400/70">
                        {bug.endLine && bug.endLine > bug.line ? `Lines ${bug.line}–${bug.endLine}` : `Line ${bug.line}`}
                      </span>
                    )}
                  </div>
                  <p className="text-slate-800 dark:text-white/80 text-sm leading-relaxed break-words">{bug.description}</p>
                  <FindingProvenanceMeta finding={bug} />
                </div>
                <span className={`${cfg.cls} shrink-0`}>{cfg.label}</span>
              </motion.div>
            );
          }}
        />
      </motion.div>

      {/* Suggestions */}
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 }}>
        <Section
          icon={Lightbulb}
          title="Suggestions"
          color="#f59e0b"
          items={filteredSuggestions}
          emptyMsg="No suggestions — code looks solid!"
          renderItem={(s, i) => (
            <motion.div key={`${s.filePath || 'single'}-sug-${i}`} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }}
              transition={{ delay: i * 0.05 }}
              className="p-3 rounded-xl"
              style={{ background: 'rgba(245,158,11,0.06)', border: '1px solid rgba(245,158,11,0.12)' }}
            >
              {isMultiFile && s.filePath && (
                <span className="inline-block mb-1 text-[11px] font-mono px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-white/[0.08] text-slate-700 dark:text-white/75 break-all">
                  {s.filePath}
                </span>
              )}
              <p className="text-slate-800 dark:text-white/80 text-sm leading-relaxed break-words">{s.description}</p>
              {s.example && s.example.trim() && (
                <pre className="mt-2 text-xs font-mono text-amber-900 dark:text-amber-300/70 bg-amber-500/10 dark:bg-black/20 p-2.5 rounded-lg overflow-x-auto max-w-full whitespace-pre-wrap break-words">{s.example}</pre>
              )}
              <FindingProvenanceMeta finding={s} showLineBadge />
            </motion.div>
          )}
        />
      </motion.div>

      {/* Improvements */}
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.4 }}>
        <Section
          icon={TrendingUp}
          title="Improvements"
          color="#8b5cf6"
          items={filteredImprovements}
          emptyMsg="No improvements needed — excellent code!"
          renderItem={(imp, i) => (
            <motion.div key={`${imp.filePath || 'single'}-imp-${i}`} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }}
              transition={{ delay: i * 0.05 }}
              className="flex items-start gap-3 p-3 rounded-xl"
              style={{ background: 'rgba(139,92,246,0.06)', border: '1px solid rgba(139,92,246,0.12)' }}
            >
              <div className="w-1.5 h-1.5 rounded-full bg-brand-500 dark:bg-brand-400 mt-2 shrink-0" />
              <div className="min-w-0 flex-1">
                {isMultiFile && imp.filePath && (
                  <span className="inline-block mb-1 text-[11px] font-mono px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-white/[0.08] text-slate-700 dark:text-white/75 break-all">
                    {imp.filePath}
                  </span>
                )}
                <p className="text-slate-800 dark:text-white/80 text-sm leading-relaxed break-words">{imp.description}</p>
                <FindingProvenanceMeta finding={imp} showLineBadge />
              </div>
            </motion.div>
          )}
        />
      </motion.div>
    </div>
  );
}

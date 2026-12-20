/**
 * Shared frontend helpers for analysis modes, analyzer execution statuses,
 * and finding provenance metadata (Task 3.7).
 *
 * Important semantic note:
 * `verified: true` strictly means a finding's location/snippet was grounded
 * against the submitted source code. It NEVER proves that a defect is real.
 */

export const ANALYSIS_MODES = Object.freeze([
  {
    id: 'ai',
    label: 'AI Review',
    shortLabel: 'AI',
    description: 'Gemini AI contextual review with a 0–100 quality score.',
  },
  {
    id: 'static',
    label: 'Static Analysis',
    shortLabel: 'Static',
    description: 'Deterministic rules only (ESLint / optional Semgrep). No AI score or API key required.',
  },
  {
    id: 'hybrid',
    label: 'Hybrid Review',
    shortLabel: 'Hybrid',
    description: 'Runs static analyzers and Gemini AI together with deterministic corroboration.',
  },
]);

const VALID_MODE_SET = new Set(ANALYSIS_MODES.map((m) => m.id));

export function isValidAnalysisMode(mode) {
  return typeof mode === 'string' && VALID_MODE_SET.has(mode.trim().toLowerCase());
}

export function normalizeAnalysisMode(mode) {
  if (typeof mode !== 'string') return null;
  const clean = mode.trim().toLowerCase();
  return VALID_MODE_SET.has(clean) ? clean : null;
}

export function getModeMeta(mode) {
  const clean = normalizeAnalysisMode(mode);
  return ANALYSIS_MODES.find((m) => m.id === clean) || null;
}

export function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} s`;
}

export function formatLineRange(finding) {
  if (!finding || typeof finding.line !== 'number' || !Number.isInteger(finding.line) || finding.line < 1) {
    return null;
  }
  const hasEnd =
    typeof finding.endLine === 'number' &&
    Number.isInteger(finding.endLine) &&
    finding.endLine > finding.line;
  let text = hasEnd ? `Lines ${finding.line}–${finding.endLine}` : `Line ${finding.line}`;
  if (typeof finding.column === 'number' && Number.isInteger(finding.column) && finding.column >= 1) {
    text += `, col ${finding.column}`;
  }
  return text;
}

export function formatToolName(tool) {
  const clean = typeof tool === 'string' ? tool.trim().toLowerCase() : '';
  if (!clean) return '';
  if (clean === 'eslint') return 'ESLint';
  if (clean === 'semgrep') return 'Semgrep';
  if (clean === 'gemini') return 'Gemini';
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

export function parseSourceTools(sourceTool) {
  if (typeof sourceTool !== 'string' || !sourceTool.trim()) return [];
  return [...new Set(sourceTool.split(',').map((s) => formatToolName(s)).filter(Boolean))];
}

export function getOriginMeta(origin) {
  const clean = typeof origin === 'string' ? origin.trim().toLowerCase() : '';
  if (clean === 'both') {
    return {
      id: 'both',
      label: 'AI + Static',
      title: 'Corroborated by both Gemini AI and a static analyzer',
      cls: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    };
  }
  if (clean === 'static') {
    return {
      id: 'static',
      label: 'Static',
      title: 'Reported by a deterministic static analyzer',
      cls: 'bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/30',
    };
  }
  if (clean === 'ai') {
    return {
      id: 'ai',
      label: 'AI',
      title: 'Reported by Gemini AI',
      cls: 'bg-brand-500/10 text-brand-700 dark:text-brand-300 border-brand-500/30',
    };
  }
  return null;
}

export function getAnalyzerStatusMeta(status) {
  const clean = typeof status === 'string' ? status.trim().toLowerCase() : '';
  if (clean === 'completed') {
    return {
      id: 'completed',
      label: 'Completed',
      cls: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
    };
  }
  if (clean === 'unavailable') {
    return {
      id: 'unavailable',
      label: 'Unavailable',
      cls: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25',
    };
  }
  if (clean === 'failed') {
    return {
      id: 'failed',
      label: 'Failed',
      cls: 'bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/25',
    };
  }
  if (clean === 'skipped') {
    return {
      id: 'skipped',
      label: 'Skipped',
      cls: 'bg-slate-500/10 text-slate-600 dark:text-white/50 border-slate-300 dark:border-white/15',
    };
  }
  return {
    id: 'unknown',
    label: 'Unknown',
    cls: 'bg-slate-500/10 text-slate-600 dark:text-white/50 border-slate-300 dark:border-white/15',
  };
}

/**
 * Safely extract optional provenance fields from a finding (including legacy findings).
 */
export function extractFindingProvenance(finding) {
  if (!finding || typeof finding !== 'object') {
    return { hasAnyMetadata: false, hasDetails: false };
  }

  const origin = typeof finding.origin === 'string' ? finding.origin.trim().toLowerCase() : '';
  const originMeta = getOriginMeta(origin);
  const tools = parseSourceTools(finding.sourceTool);
  const ruleId = typeof finding.ruleId === 'string' ? finding.ruleId.trim() : '';
  const category = typeof finding.category === 'string' ? finding.category.trim() : '';
  const confidence = typeof finding.confidence === 'string' ? finding.confidence.trim().toLowerCase() : '';
  const validConfidence = ['low', 'medium', 'high'].includes(confidence) ? confidence : '';
  const verified = typeof finding.verified === 'boolean' ? finding.verified : null;
  const codeSnippet = typeof finding.codeSnippet === 'string' ? finding.codeSnippet.trim() : '';
  const lineRange = formatLineRange(finding);

  const hasAnyMetadata = Boolean(
    originMeta || tools.length > 0 || ruleId || category || validConfidence || verified !== null || codeSnippet
  );
  const hasDetails = Boolean(ruleId || category || validConfidence || verified !== null || codeSnippet || lineRange);

  return {
    hasAnyMetadata,
    hasDetails,
    originMeta,
    tools,
    ruleId,
    category,
    confidence: validConfidence,
    verified,
    codeSnippet,
    lineRange,
  };
}

/**
 * Build a truthful list of analyzer execution rows from `analysisMeta`.
 * Never marks an unavailable, skipped, or failed analyzer as completed.
 */
export function getAnalyzerRows(analysisMeta) {
  if (!analysisMeta || typeof analysisMeta !== 'object') return [];

  const mode = normalizeAnalysisMode(analysisMeta.mode);
  const rows = [];

  if (mode === 'ai' || mode === 'hybrid') {
    const modelUsed = typeof analysisMeta.modelUsed === 'string' ? analysisMeta.modelUsed.trim() : '';
    const promptVersion = typeof analysisMeta.promptVersion === 'string' ? analysisMeta.promptVersion.trim() : '';
    const geminiMs = analysisMeta.timings?.geminiMs;

    if (modelUsed) {
      rows.push({
        key: 'gemini',
        name: 'Gemini AI',
        version: modelUsed,
        extra: promptVersion ? `prompt v${promptVersion}` : '',
        status: 'completed',
        durationMs: typeof geminiMs === 'number' ? geminiMs : null,
        findingCount: null,
      });
    } else if (mode === 'hybrid') {
      rows.push({
        key: 'gemini',
        name: 'Gemini AI',
        version: '',
        extra: '',
        status: 'unavailable',
        durationMs: null,
        findingCount: null,
      });
    }
  }

  const staticAnalyzers = Array.isArray(analysisMeta.analyzers) ? analysisMeta.analyzers : [];
  for (const a of staticAnalyzers) {
    if (!a || typeof a !== 'object' || !a.name) continue;
    const rawVersion = typeof a.version === 'string' ? a.version.trim() : '';
    const displayVersion = rawVersion && rawVersion.toLowerCase() !== 'unavailable' ? rawVersion : '';
    const rulePack = typeof a.rulePackId === 'string' && a.rulePackId.trim()
      ? (a.rulePackHash ? `${a.rulePackId} (${a.rulePackHash})` : a.rulePackId)
      : '';
    rows.push({
      key: String(a.name),
      name: formatToolName(a.name),
      version: displayVersion,
      extra: rulePack,
      status: a.status,
      durationMs: typeof a.durationMs === 'number' ? a.durationMs : null,
      findingCount: typeof a.findingCount === 'number' ? a.findingCount : null,
      errorCode: typeof a.errorCode === 'string' ? a.errorCode : '',
    });
  }

  return rows;
}

/**
 * Determine truthfully whether an analysis result is complete or partial.
 * Legacy reviews without analysisMeta return { isPartial: false, badgeLabel: null, note: null }.
 */
export function getReviewCompletionState(analysisMeta) {
  if (!analysisMeta || typeof analysisMeta !== 'object') {
    return { isPartial: false, badgeLabel: null, note: null };
  }

  const mode = normalizeAnalysisMode(analysisMeta.mode);
  if (!mode) {
    return { isPartial: false, badgeLabel: null, note: null };
  }

  const staticAnalyzers = Array.isArray(analysisMeta.analyzers) ? analysisMeta.analyzers : [];
  const completedStatic = staticAnalyzers.filter((a) => a?.status === 'completed');
  const failedOrUnavailable = staticAnalyzers.filter(
    (a) => a?.status === 'failed' || a?.status === 'unavailable'
  );
  const skippedStatic = staticAnalyzers.filter((a) => a?.status === 'skipped');
  const aiRan = typeof analysisMeta.modelUsed === 'string' && analysisMeta.modelUsed.trim().length > 0;

  if (mode === 'hybrid') {
    const reasons = [];
    if (!aiRan) reasons.push('Gemini AI was unavailable');
    if (failedOrUnavailable.length > 0) {
      const names = failedOrUnavailable.map((a) => `${formatToolName(a.name)} (${a.status})`).join(', ');
      reasons.push(names);
    }
    if (reasons.length > 0) {
      return {
        isPartial: true,
        badgeLabel: 'Partial Hybrid',
        note: `Partial hybrid review: ${reasons.join('; ')}. Available findings are shown below.`,
      };
    }
    if (skippedStatic.length > 0) {
      return {
        isPartial: false,
        badgeLabel: 'Hybrid Review',
        note: `Some static analyzers were skipped for this language: ${skippedStatic.map((a) => formatToolName(a.name)).join(', ')}.`,
      };
    }
    return { isPartial: false, badgeLabel: 'Hybrid Review', note: null };
  }

  if (mode === 'static') {
    if (staticAnalyzers.length === 0) {
      return {
        isPartial: true,
        badgeLabel: 'Partial Static',
        note: 'No static analyzer was available to run for this request.',
      };
    }
    if (completedStatic.length === 0) {
      const allSkipped = skippedStatic.length === staticAnalyzers.length;
      return {
        isPartial: true,
        badgeLabel: allSkipped ? 'Not Supported' : 'Incomplete Static',
        note: allSkipped
          ? 'No registered static analyzer supports this language.'
          : 'Static analyzers could not complete for this file.',
      };
    }
    if (failedOrUnavailable.length > 0) {
      const names = failedOrUnavailable.map((a) => `${formatToolName(a.name)} (${a.status})`).join(', ');
      return {
        isPartial: true,
        badgeLabel: 'Partial Static',
        note: `Partial static analysis: ${names}. Results from completed analyzers are shown below.`,
      };
    }
    return { isPartial: false, badgeLabel: 'Static Analysis', note: null };
  }

  return { isPartial: false, badgeLabel: 'AI Review', note: null };
}

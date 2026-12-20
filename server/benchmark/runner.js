const fs = require('fs');
const os = require('os');
const path = require('path');
const { ESLint } = require('eslint');
const { defaultRegistry } = require('../services/analyzers');
const { runAnalysis, runMultiFileAnalysis, ANALYSIS_MODES } = require('../services/analysisPipeline');
const { PROMPT_VERSION } = require('../services/geminiService');
const {
  RULE_PACK_ID: SEMGREP_RULE_PACK_ID,
  RULE_PACK_HASH: SEMGREP_RULE_PACK_HASH,
  probeSemgrepVersion,
} = require('../services/analyzers/semgrepAnalyzer');
const { buildComparisonReport } = require('./metrics');

const DEFAULT_RESULTS_ROOT = path.join(__dirname, 'results');
const SAFE_RUN_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/;

function createRunId(prefix = 'run') {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  return `${prefix}-${stamp}`;
}

function validateRunId(runId) {
  if (typeof runId !== 'string' || !SAFE_RUN_ID_RE.test(runId)) {
    throw new Error('Invalid runId. Use 1-80 alphanumeric, dot, underscore, or hyphen characters.');
  }
  return runId;
}

function buildManifest({ runId, dataset, modes, executionType, concurrency, modelName, semgrepVersion }) {
  const semgrepDesc = defaultRegistry.get('semgrep');
  return {
    manifestVersion: '1.0.0',
    runId,
    timestamp: new Date().toISOString(),
    executionType, // 'dry-run' | 'mock' | 'live' | 'live-static-only'
    dataset: {
      datasetId: dataset.datasetId,
      version: dataset.version,
      hash: dataset.datasetHash,
      source: dataset.source,
      license: dataset.license,
      sampleCount: dataset.samples.length,
      sampleIds: dataset.samples.map((s) => s.id),
    },
    modes: [...modes],
    concurrency,
    versions: {
      modelName: modelName || process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash',
      promptVersion: PROMPT_VERSION,
      eslintVersion: ESLint.version,
      semgrepVersion: semgrepVersion || semgrepDesc?.version || 'unavailable',
      semgrepRulePackId: SEMGREP_RULE_PACK_ID,
      semgrepRulePackHash: SEMGREP_RULE_PACK_HASH,
    },
    runtime: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      osRelease: os.release(),
    },
  };
}

function loadExistingRecords(jsonlPath) {
  if (!fs.existsSync(jsonlPath)) return [];
  const raw = fs.readFileSync(jsonlPath, 'utf8');
  const records = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      records.push(JSON.parse(trimmed));
    } catch {
      // ignore corrupted trailing partial line during crash recovery
    }
  }
  return records;
}

function appendJsonLine(filePath, obj) {
  fs.appendFileSync(filePath, `${JSON.stringify(obj)}\n`, 'utf8');
}

function normalizeModes(modes) {
  const requested = Array.isArray(modes) && modes.length > 0 ? modes : [...ANALYSIS_MODES];
  const unique = [...new Set(requested.map((m) => String(m).trim().toLowerCase()))];
  for (const m of unique) {
    if (!ANALYSIS_MODES.includes(m)) {
      throw new Error(`Unsupported benchmark mode "${m}". Expected one of: ${ANALYSIS_MODES.join(', ')}.`);
    }
  }
  return unique;
}

/**
 * Run an isolated benchmark directly against analysisPipeline.runAnalysis().
 * Never touches MongoDB Review history or frontend state.
 */
async function runBenchmark({
  dataset,
  modes = [...ANALYSIS_MODES],
  runId,
  resultsRoot = DEFAULT_RESULTS_ROOT,
  dryRun = true,
  liveGemini = false,
  resume = false,
  concurrency = 1,
  deadlineMs = 55000,
  multiFileIsolated = false, // When true on multi-file samples, runs each file WITHOUT cross-file context for controlled comparison
  signal,
  pricing = null,
  maxLineTolerance = 5,
  registry = defaultRegistry,
  aiRunner, // Optional mock runner for automated testing
  onProgress,
} = {}) {
  if (!dataset || !Array.isArray(dataset.samples)) {
    throw new Error('A validated dataset object is required.');
  }

  const normalizedModes = normalizeModes(modes);
  const needsGemini = normalizedModes.includes('ai') || normalizedModes.includes('hybrid');

  // Determine truthful execution classification and guard against accidental live API calls
  let executionType = 'dry-run';
  if (!dryRun) {
    if (typeof aiRunner === 'function') {
      executionType = 'mock';
    } else if (!needsGemini) {
      executionType = 'live-static-only';
    } else if (liveGemini) {
      executionType = 'live';
    } else {
      throw new Error(
        'Refusing to make live Gemini API calls without explicit opt-in (--live-gemini). Use dry-run mode or pass a mock aiRunner.'
      );
    }
  }

  const boundedConcurrency = Math.min(4, Math.max(1, Math.floor(Number(concurrency) || 1)));
  const resolvedRunId = validateRunId(runId || createRunId(executionType));
  const runDir = path.join(path.resolve(resultsRoot), resolvedRunId);
  const manifestPath = path.join(runDir, 'manifest.json');
  const rawPath = path.join(runDir, 'raw-results.jsonl');
  const reportPath = path.join(runDir, 'report.json');

  if (fs.existsSync(runDir) && !resume) {
    throw new Error(
      `Benchmark run directory "${runDir}" already exists. Choose a new --run-id or pass --resume to continue.`
    );
  }

  fs.mkdirSync(runDir, { recursive: true });

  let manifest;
  if (resume && fs.existsSync(manifestPath)) {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (manifest.dataset?.hash !== dataset.datasetHash) {
      throw new Error(
        `Cannot resume run "${resolvedRunId}": dataset hash mismatch (${manifest.dataset?.hash} !== ${dataset.datasetHash}).`
      );
    }
  } else {
    let resolvedSemgrepVersion = defaultRegistry.get('semgrep')?.version || 'unavailable';
    const usesStatic = normalizedModes.includes('static') || normalizedModes.includes('hybrid');
    const semgrepExplicitlyEnabled =
      process.env.SEMGREP_USE_WSL === 'true' || Boolean(process.env.SEMGREP_BIN?.trim());
    // Probe real version only when actively executing with Semgrep explicitly configured
    // (preserves zero WSL cold-boot overhead for default/dry-run executions).
    if (!dryRun && usesStatic && semgrepExplicitlyEnabled) {
      resolvedSemgrepVersion = await probeSemgrepVersion({ signal });
    }
    manifest = buildManifest({
      runId: resolvedRunId,
      dataset,
      modes: normalizedModes,
      executionType,
      concurrency: boundedConcurrency,
      semgrepVersion: resolvedSemgrepVersion,
    });
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  }

  const existingRecords = resume ? loadExistingRecords(rawPath) : [];
  const completedKeys = new Set(
    existingRecords
      .filter((r) => r.status === 'ok' || r.status === 'dry-run')
      .map((r) => `${r.sampleId}::${r.mode}`)
  );

  // Build ordered task queue skipping already-completed (sampleId, mode) pairs
  const tasks = [];
  for (const sample of dataset.samples) {
    for (const mode of normalizedModes) {
      const key = `${sample.id}::${mode}`;
      if (completedKeys.has(key)) continue;
      tasks.push({ sample, mode, key });
    }
  }

  // Dry-run mode validates and writes manifest without invoking any analyzer or API
  if (dryRun) {
    const planReport = {
      executionType: 'dry-run',
      runId: resolvedRunId,
      datasetId: dataset.datasetId,
      datasetHash: dataset.datasetHash,
      plannedTasks: tasks.length,
      skippedExisting: completedKeys.size,
      modes: normalizedModes,
      note: 'Dry-run only. No static analyzers or Gemini API calls were executed.',
    };
    fs.writeFileSync(reportPath, JSON.stringify(planReport, null, 2), 'utf8');
    return { runId: resolvedRunId, runDir, manifest, report: planReport, recordsWritten: 0 };
  }

  let nextIdx = 0;
  let recordsWritten = 0;
  const newRecords = [];

  async function runOneTask({ sample, mode, key }) {
    if (signal?.aborted) {
      const rec = {
        runId: resolvedRunId,
        executionType,
        sampleId: sample.id,
        language: sample.language,
        mode,
        timestamp: new Date().toISOString(),
        status: 'cancelled',
        errorCategory: 'REQUEST_CANCELLED',
        durationMs: 0,
        geminiRequestCount: 0,
        tokenUsage: null,
        result: null,
        analysisMeta: null,
      };
      appendJsonLine(rawPath, rec);
      newRecords.push(rec);
      recordsWritten++;
      return;
    }

    const start = Date.now();
    const capturedUsages = [];
    let geminiCalls = 0;

    const aggregateCapturedUsages = (usages, expectedCalls) => {
      let promptSum = 0;
      let completionSum = 0;
      let totalSum = 0;
      let anyPrompt = false;
      let anyCompletion = false;
      let anyTotal = false;
      let complete = usages.length >= expectedCalls && expectedCalls > 0;
      for (const u of usages) {
        const hasP = typeof u?.promptTokens === 'number' && Number.isFinite(u.promptTokens);
        const hasC = typeof u?.completionTokens === 'number' && Number.isFinite(u.completionTokens);
        const hasT = typeof u?.totalTokens === 'number' && Number.isFinite(u.totalTokens);
        if (hasP) { anyPrompt = true; promptSum += u.promptTokens; } else complete = false;
        if (hasC) { anyCompletion = true; completionSum += u.completionTokens; } else complete = false;
        if (hasT) { anyTotal = true; totalSum += u.totalTokens; } else complete = false;
      }
      if (!anyPrompt && !anyCompletion && !anyTotal) return null;
      return {
        promptTokens: anyPrompt ? promptSum : null,
        completionTokens: anyCompletion ? completionSum : null,
        totalTokens: anyTotal ? totalSum : null,
        ...(expectedCalls > 1 ? { complete } : {}),
      };
    };

    // Wrap aiRunner solely to count invocations and accumulate measured tokenUsage across all calls
    const wrappedAiRunner = async (...args) => {
      geminiCalls++;
      const runnerFn = typeof aiRunner === 'function'
        ? aiRunner
        : require('../services/geminiService').analyzeCodeWithMeta;
      const out = await runnerFn(...args);
      const u = out?.tokenUsage;
      if (
        u &&
        typeof u === 'object' &&
        ((typeof u.promptTokens === 'number' && Number.isFinite(u.promptTokens)) ||
          (typeof u.completionTokens === 'number' && Number.isFinite(u.completionTokens)) ||
          (typeof u.totalTokens === 'number' && Number.isFinite(u.totalTokens)))
      ) {
        capturedUsages.push({
          promptTokens: typeof u.promptTokens === 'number' && Number.isFinite(u.promptTokens) ? u.promptTokens : null,
          completionTokens: typeof u.completionTokens === 'number' && Number.isFinite(u.completionTokens) ? u.completionTokens : null,
          totalTokens: typeof u.totalTokens === 'number' && Number.isFinite(u.totalTokens) ? u.totalTokens : null,
        });
      }
      return out;
    };

    try {
      const isMultiSample = Array.isArray(sample.files) && sample.files.length > 0;
      let out;
      let fileSummaries = null;

      if (isMultiSample && !multiFileIsolated) {
        out = await runMultiFileAnalysis({
          files: sample.files,
          mode,
          requestId: `bench-${resolvedRunId}-${sample.id}-${mode}`,
          source: 'benchmark',
          signal,
          deadlineMs: Math.max(deadlineMs, 110000),
          registry,
          aiRunner: wrappedAiRunner,
        });
        fileSummaries = out.files;
      } else if (isMultiSample && multiFileIsolated) {
        // Controlled single-file baseline on multi-file ground truth (no cross-file context)
        const bugs = [];
        const suggestions = [];
        const improvements = [];
        const numericScores = [];
        const analyzerAgg = new Map();
        let modelUsed = '';
        let promptVersion = '';
        let staticMsSum = 0;
        let geminiMsSum = 0;
        let reconcileMsSum = 0;
        let anyStaticMs = false;
        let anyGeminiMs = false;
        let anyReconcileMs = false;
        let usableCount = 0;
        let firstErr = null;
        fileSummaries = [];

        for (const f of sample.files) {
          if (signal?.aborted) {
            const abortErr = new Error('Analysis request was cancelled.');
            abortErr.category = 'REQUEST_CANCELLED';
            abortErr.statusCode = 499;
            throw abortErr;
          }
          try {
            const singleOut = await runAnalysis({
              code: f.code,
              filename: f.path,
              language: f.language,
              mode,
              requestId: `bench-${resolvedRunId}-${sample.id}-${mode}-${f.path}`,
              source: 'benchmark',
              signal,
              deadlineMs,
              relatedContext: '',
              registry,
              aiRunner: wrappedAiRunner,
            });
            const tag = (items) => (Array.isArray(items) ? items : []).map((it) => ({ ...it, filePath: f.path }));
            bugs.push(...tag(singleOut.result.bugs));
            suggestions.push(...tag(singleOut.result.suggestions));
            improvements.push(...tag(singleOut.result.improvements));
            if (typeof singleOut.result.score === 'number' && Number.isFinite(singleOut.result.score)) {
              numericScores.push(singleOut.result.score);
            }
            const meta = singleOut.analysisMeta;
            const analyzers = Array.isArray(meta?.analyzers) ? meta.analyzers : [];
            const hasIncomplete = analyzers.some((a) => a.status === 'failed' || a.status === 'unavailable');
            const hasDone = analyzers.some((a) => a.status === 'completed');
            const allSkipped = analyzers.length > 0 && analyzers.every((a) => a.status === 'skipped');
            const fStatus = mode === 'static'
              ? (allSkipped ? 'skipped' : (hasDone && hasIncomplete ? 'partial' : (hasDone ? 'completed' : 'unavailable')))
              : (mode === 'hybrid' ? (!meta?.modelUsed || hasIncomplete ? 'partial' : 'completed') : (meta?.modelUsed ? 'completed' : 'failed'));
            usableCount++;
            fileSummaries.push({
              path: f.path,
              language: f.language,
              charCount: f.code.length,
              status: fStatus,
              errorCode: fStatus === 'skipped' ? 'UNSUPPORTED_LANGUAGE' : '',
              score: typeof singleOut.result.score === 'number' ? singleOut.result.score : null,
            });
            if (meta) {
              if (!modelUsed && meta.modelUsed) modelUsed = meta.modelUsed;
              if (!promptVersion && meta.promptVersion) promptVersion = meta.promptVersion;
              if (typeof meta.timings?.staticMs === 'number') { anyStaticMs = true; staticMsSum += meta.timings.staticMs; }
              if (typeof meta.timings?.geminiMs === 'number') { anyGeminiMs = true; geminiMsSum += meta.timings.geminiMs; }
              if (typeof meta.timings?.reconcileMs === 'number') { anyReconcileMs = true; reconcileMsSum += meta.timings.reconcileMs; }
              for (const a of analyzers) {
                if (!analyzerAgg.has(a.name)) {
                  analyzerAgg.set(a.name, { ...a });
                } else {
                  const agg = analyzerAgg.get(a.name);
                  agg.durationMs = (agg.durationMs || 0) + (a.durationMs || 0);
                  agg.findingCount = (agg.findingCount || 0) + (a.findingCount || 0);
                  if (a.status === 'completed') agg.status = 'completed';
                  else if (agg.status !== 'completed' && a.status === 'failed') agg.status = 'failed';
                }
              }
            }
          } catch (fileErr) {
            if (fileErr?.category === 'REQUEST_CANCELLED' || signal?.aborted) throw fileErr;
            if (!firstErr) firstErr = fileErr;
            fileSummaries.push({
              path: f.path,
              language: f.language,
              charCount: f.code.length,
              status: 'failed',
              errorCode: fileErr?.category || 'ANALYSIS_ERROR',
              score: null,
            });
          }
        }

        if (usableCount === 0 && firstErr) throw firstErr;

        out = {
          result: {
            bugs,
            suggestions,
            improvements,
            score: numericScores.length > 0 ? Math.round(numericScores.reduce((a, b) => a + b, 0) / numericScores.length) : null,
            summary: `Isolated single-file baseline across ${sample.files.length} files (no cross-file context).`,
          },
          analysisMeta: {
            mode,
            modelUsed,
            promptVersion,
            analyzers: [...analyzerAgg.values()],
            timings: {
              staticMs: anyStaticMs ? staticMsSum : null,
              geminiMs: anyGeminiMs ? geminiMsSum : null,
              reconcileMs: anyReconcileMs ? reconcileMsSum : null,
              totalMs: Date.now() - start,
            },
          },
        };
      } else {
        out = await runAnalysis({
          code: sample.code,
          filename: sample.filename,
          language: sample.language,
          mode,
          requestId: `bench-${resolvedRunId}-${sample.id}-${mode}`,
          source: 'benchmark',
          signal,
          deadlineMs,
          registry,
          aiRunner: wrappedAiRunner,
        });
      }

      const tokenUsage = out?.tokenUsage !== undefined
        ? out.tokenUsage
        : aggregateCapturedUsages(capturedUsages, geminiCalls);

      const rec = {
        runId: resolvedRunId,
        executionType,
        sampleId: sample.id,
        ...(isMultiSample ? { sampleScope: multiFileIsolated ? 'single-isolated' : 'multi', files: fileSummaries } : {}),
        language: sample.language,
        mode,
        timestamp: new Date().toISOString(),
        status: 'ok',
        errorCategory: null,
        durationMs: Date.now() - start,
        geminiRequestCount: geminiCalls,
        tokenUsage,
        result: out.result,
        analysisMeta: out.analysisMeta,
      };
      appendJsonLine(rawPath, rec);
      completedKeys.add(key);
      newRecords.push(rec);
      recordsWritten++;
      onProgress?.({ sampleId: sample.id, mode, status: 'ok', durationMs: rec.durationMs });
    } catch (err) {
      const isCancelled = err?.category === 'REQUEST_CANCELLED' || signal?.aborted;
      const rec = {
        runId: resolvedRunId,
        executionType,
        sampleId: sample.id,
        language: sample.language,
        mode,
        timestamp: new Date().toISOString(),
        status: isCancelled ? 'cancelled' : 'error',
        errorCategory: err?.category || (isCancelled ? 'REQUEST_CANCELLED' : 'BENCHMARK_ERROR'),
        durationMs: Date.now() - start,
        geminiRequestCount: geminiCalls,
        tokenUsage: aggregateCapturedUsages(capturedUsages, geminiCalls),
        result: null,
        analysisMeta: null,
      };
      appendJsonLine(rawPath, rec);
      newRecords.push(rec);
      recordsWritten++;
      onProgress?.({ sampleId: sample.id, mode, status: rec.status, errorCategory: rec.errorCategory });
    }
  }

  async function worker() {
    while (nextIdx < tasks.length) {
      const current = tasks[nextIdx++];
      await runOneTask(current);
      if (signal?.aborted) break;
    }
  }

  const workerCount = Math.min(boundedConcurrency, Math.max(1, tasks.length));
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  // Deduplicate on (sampleId, mode) preferring latest record when computing aggregate report
  const allRecords = [...existingRecords, ...newRecords];
  const latestMap = new Map();
  for (const r of allRecords) {
    latestMap.set(`${r.sampleId}::${r.mode}`, r);
  }
  const effectiveRecords = [...latestMap.values()];

  const comparison = buildComparisonReport(dataset, effectiveRecords, {
    maxLineTolerance,
    pricing,
  });

  const report = {
    runId: resolvedRunId,
    executionType,
    generatedAt: new Date().toISOString(),
    ...comparison,
  };

  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');

  return {
    runId: resolvedRunId,
    runDir,
    manifest,
    report,
    recordsWritten,
    skippedExisting: existingRecords.filter((r) => r.status === 'ok').length,
  };
}

module.exports = {
  DEFAULT_RESULTS_ROOT,
  createRunId,
  validateRunId,
  buildManifest,
  loadExistingRecords,
  runBenchmark,
};

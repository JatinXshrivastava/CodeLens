/**
 * Independently testable benchmark metrics calculator (Task 3.8).
 *
 * Zero-denominator policy:
 * Every ratio/rate metric returns `null` (NOT 0) when its denominator is 0,
 * so undefined metrics are never misrepresented as zero performance.
 */

const CATEGORY_GROUPS = Object.freeze({
  security: 'security',
  injection: 'security',
  xss: 'security',
  deserialization: 'security',
  crypto: 'security',
  'command-injection': 'security',
  'buffer-overflow': 'security',
  bug: 'bug',
  syntax: 'bug',
  'error-handling': 'bug',
  logic: 'bug',
  maintainability: 'maintainability',
  'code-quality': 'maintainability',
  readability: 'maintainability',
  refactor: 'maintainability',
  naming: 'maintainability',
  style: 'maintainability',
  performance: 'performance',
  architecture: 'architecture',
});

function safeDivide(numerator, denominator) {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) {
    return null;
  }
  return numerator / denominator;
}

function roundMetric(value, decimals = 4) {
  if (value === null || !Number.isFinite(value)) return null;
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

function getCategoryGroup(category) {
  const clean = typeof category === 'string' ? category.trim().toLowerCase() : '';
  return CATEGORY_GROUPS[clean] || clean;
}

function computeLineDistance(predLine, gtLine, gtEndLine) {
  if (!Number.isInteger(predLine) || !Number.isInteger(gtLine)) return null;
  const end = Number.isInteger(gtEndLine) && gtEndLine >= gtLine ? gtEndLine : gtLine;
  if (predLine >= gtLine && predLine <= end) return 0;
  if (predLine < gtLine) return gtLine - predLine;
  return predLine - end;
}

function extractPredictedFindings(result, buckets = ['bugs', 'suggestions', 'improvements']) {
  const list = [];
  for (const bucket of buckets) {
    const items = Array.isArray(result?.[bucket]) ? result[bucket] : [];
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      list.push({ ...item, _bucket: bucket });
    }
  }
  return list;
}

function extractCweFromFinding(finding) {
  if (typeof finding?.cwe === 'string' && /^CWE-\d+$/i.test(finding.cwe.trim())) {
    return finding.cwe.trim().toUpperCase();
  }
  const haystack = `${finding?.ruleId || ''} ${finding?.description || ''} ${finding?.category || ''}`;
  const match = haystack.match(/\bCWE-(\d+)\b/i);
  return match ? `CWE-${match[1]}` : null;
}

function categoriesCompatibleForMatch(pred, expected) {
  const pg = getCategoryGroup(pred.category || (pred._bucket === 'bugs' ? 'bug' : 'maintainability'));
  const eg = getCategoryGroup(expected.category);
  if (!pg || !eg) return false;
  if (pg === eg) return true;
  // Uncategorized AI/static bugs may match security defects when line tolerance agrees
  if (!pred.category && pred._bucket === 'bugs' && eg === 'security') return true;
  return false;
}

function normalizeMetricFilePath(filePath) {
  if (typeof filePath !== 'string') return '';
  let clean = filePath.trim().replace(/\\/g, '/').replace(/\/+/g, '/');
  while (clean.startsWith('./')) clean = clean.slice(2);
  return clean;
}

function areFilePathsMatching(pred, expected) {
  const pf = normalizeMetricFilePath(pred?.filePath);
  const ef = normalizeMetricFilePath(expected?.filePath);
  if (!pf && !ef) return true;
  if (!pf || !ef) return false;
  return pf === ef;
}

/**
 * Deterministically match predicted findings to ground-truth expected findings (1-to-1).
 * When filePath is present on either side, requires exact normalized filePath match BEFORE
 * checking category or line distance (same-line findings in another file never receive credit).
 * Default matching tolerance is `maxLineTolerance = 5` lines when both have line numbers.
 */
function matchSampleFindings(expectedFindings, predictedFindings, { maxLineTolerance = 5 } = {}) {
  const pairs = [];

  for (let ei = 0; ei < expectedFindings.length; ei++) {
    const exp = expectedFindings[ei];
    for (let pi = 0; pi < predictedFindings.length; pi++) {
      const pred = predictedFindings[pi];
      if (!areFilePathsMatching(pred, exp)) continue;
      if (!categoriesCompatibleForMatch(pred, exp)) continue;

      const dist = computeLineDistance(pred.line, exp.line, exp.endLine);
      if (dist !== null && dist > maxLineTolerance) continue;

      // Higher score = better match (exact line > close line > CWE/category match)
      const exactBonus = dist === 0 ? 1.0 : dist !== null ? Math.max(0.2, 1 - dist * 0.12) : 0.1;
      const predCwe = extractCweFromFinding(pred);
      const cweBonus = exp.cwe && predCwe === exp.cwe ? 0.5 : 0;
      const exactCatBonus =
        pred.category && pred.category.trim().toLowerCase() === exp.category.trim().toLowerCase() ? 0.2 : 0;

      pairs.push({
        ei,
        pi,
        dist,
        score: exactBonus + cweBonus + exactCatBonus,
      });
    }
  }

  pairs.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const da = a.dist ?? Number.MAX_SAFE_INTEGER;
    const db = b.dist ?? Number.MAX_SAFE_INTEGER;
    if (da !== db) return da - db;
    if (a.ei !== b.ei) return a.ei - b.ei;
    return a.pi - b.pi;
  });

  const matchedExp = new Set();
  const matchedPred = new Set();
  const matches = [];

  for (const pair of pairs) {
    if (matchedExp.has(pair.ei) || matchedPred.has(pair.pi)) continue;
    matchedExp.add(pair.ei);
    matchedPred.add(pair.pi);
    matches.push({
      expected: expectedFindings[pair.ei],
      predicted: predictedFindings[pair.pi],
      lineDistance: pair.dist,
    });
  }

  return {
    matches,
    unmatchedExpected: expectedFindings.filter((_, i) => !matchedExp.has(i)),
    unmatchedPredicted: predictedFindings.filter((_, i) => !matchedPred.has(i)),
  };
}

/**
 * Ungated, file-agnostic, 1-to-1 diagnostic matcher for evaluating whether predicted
 * findings were assigned to the correct file independently of strict TP/FP/FN matching.
 *
 * Eligibility rules:
 * - Both sides must have non-empty normalized `filePath` (otherwise counted in `skippedMissingFilePath`).
 * - Category groups must be compatible (`categoriesCompatibleForMatch`).
 * - When both have integer line numbers: `lineDistance <= maxLineTolerance` (default 5).
 * - When either lacks an integer line number: exact CWE match is required.
 *
 * Scoring & ambiguity policy:
 * - Candidates are scored strictly on file-agnostic attributes (CWE, line proximity, severity, exact category).
 * - `filePath` equality is NEVER used in scoring or tie-breaking.
 * - At each `(score, lineDistance)` tier, if any unmatched expected or predicted finding has tied
 *   candidates with conflicting `fileMatch` outcomes (`true` and `false`), those conflicting findings
 *   are excluded (`ambiguousExcluded`) rather than guessed by array order.
 */
function matchFileLocalizationDiagnostic(expectedFindings, predictedFindings, { maxLineTolerance = 5 } = {}) {
  const candidates = [];
  let skippedMissingFilePath = 0;

  for (let ei = 0; ei < expectedFindings.length; ei++) {
    const exp = expectedFindings[ei];
    for (let pi = 0; pi < predictedFindings.length; pi++) {
      const pred = predictedFindings[pi];
      if (!categoriesCompatibleForMatch(pred, exp)) continue;

      const dist = computeLineDistance(pred.line, exp.line, exp.endLine);
      const predCwe = extractCweFromFinding(pred);
      const hasExactCwe = Boolean(exp.cwe && predCwe && exp.cwe === predCwe);

      let matchBasis = null;
      if (dist !== null) {
        if (dist > maxLineTolerance) continue;
        matchBasis = 'line-proximity';
      } else if (hasExactCwe) {
        matchBasis = 'cwe-no-line';
      } else {
        continue;
      }

      const ef = normalizeMetricFilePath(exp?.filePath);
      const pf = normalizeMetricFilePath(pred?.filePath);
      if (!ef || !pf) {
        skippedMissingFilePath++;
        continue;
      }

      const cweScore = hasExactCwe ? 1.0 : 0;
      const lineScore = dist === 0 ? 1.0 : dist !== null ? Math.max(0.2, 1.0 - dist * 0.12) : 0;
      const sevMatch = Boolean(exp.severity && String(pred.severity || '').toLowerCase() === exp.severity);
      const sevScore = sevMatch ? 0.4 : 0;
      const exactCatMatch = Boolean(
        pred.category && exp.category && pred.category.trim().toLowerCase() === exp.category.trim().toLowerCase()
      );
      const exactCatScore = exactCatMatch ? 0.2 : 0;

      const score = roundMetric(cweScore + lineScore + sevScore + exactCatScore, 6);
      candidates.push({
        ei,
        pi,
        dist,
        score,
        fileMatches: ef === pf,
        matchBasis,
      });
    }
  }

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const da = a.dist ?? Number.MAX_SAFE_INTEGER;
    const db = b.dist ?? Number.MAX_SAFE_INTEGER;
    if (da !== db) return da - db;
    if (a.ei !== b.ei) return a.ei - b.ei;
    return a.pi - b.pi;
  });

  const usedExp = new Set();
  const usedPred = new Set();
  const pairs = [];
  let correctFileAssignments = 0;
  let incorrectFileAssignments = 0;
  let ambiguousExcluded = 0;

  let idx = 0;
  while (idx < candidates.length) {
    const tierScore = candidates[idx].score;
    const tierDist = candidates[idx].dist;
    const tier = [];
    while (
      idx < candidates.length &&
      candidates[idx].score === tierScore &&
      candidates[idx].dist === tierDist
    ) {
      const c = candidates[idx++];
      if (!usedExp.has(c.ei) && !usedPred.has(c.pi)) {
        tier.push(c);
      }
    }
    if (tier.length === 0) continue;

    // Detect ties with conflicting file-match outcomes (true vs false)
    const expOutcomes = new Map();
    const predOutcomes = new Map();
    for (const c of tier) {
      if (!expOutcomes.has(c.ei)) expOutcomes.set(c.ei, new Set());
      expOutcomes.get(c.ei).add(c.fileMatches);
      if (!predOutcomes.has(c.pi)) predOutcomes.set(c.pi, new Set());
      predOutcomes.get(c.pi).add(c.fileMatches);
    }

    const conflictedExp = new Set();
    const conflictedPred = new Set();
    for (const [ei, outcomes] of expOutcomes.entries()) {
      if (outcomes.size > 1) conflictedExp.add(ei);
    }
    for (const [pi, outcomes] of predOutcomes.entries()) {
      if (outcomes.size > 1) conflictedPred.add(pi);
    }

    if (conflictedExp.size > 0 || conflictedPred.size > 0) {
      const blockedExp = new Set();
      const blockedPred = new Set();
      for (const c of tier) {
        if (conflictedExp.has(c.ei) || conflictedPred.has(c.pi)) {
          blockedExp.add(c.ei);
          blockedPred.add(c.pi);
        }
      }
      for (const ei of blockedExp) usedExp.add(ei);
      for (const pi of blockedPred) usedPred.add(pi);
      ambiguousExcluded += blockedExp.size;
    }

    // Remaining tier pairs are unambiguous with respect to file assignment; match 1-to-1
    for (const c of tier) {
      if (usedExp.has(c.ei) || usedPred.has(c.pi)) continue;
      usedExp.add(c.ei);
      usedPred.add(c.pi);
      if (c.fileMatches) correctFileAssignments++;
      else incorrectFileAssignments++;
      pairs.push({
        expected: expectedFindings[c.ei],
        predicted: predictedFindings[c.pi],
        lineDistance: c.dist,
        score: c.score,
        fileMatches: c.fileMatches,
        matchBasis: c.matchBasis,
      });
    }
  }

  return {
    pairs,
    eligiblePairs: pairs.length,
    correctFileAssignments,
    incorrectFileAssignments,
    ambiguousExcluded,
    skippedMissingFilePath,
    fileAssignmentAccuracy: roundMetric(safeDivide(correctFileAssignments, pairs.length)),
  };
}

/**
 * Nearest-rank percentile calculation on non-negative numbers.
 * Returns null for empty arrays.
 */
function percentile(values, p) {
  const nums = values.filter((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  if (nums.length === 0) return null;
  const rank = Math.ceil((p / 100) * nums.length);
  const idx = Math.min(nums.length - 1, Math.max(0, rank - 1));
  return nums[idx];
}

function median(values) {
  const nums = values.filter((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  if (nums.length === 0) return null;
  const mid = Math.floor(nums.length / 2);
  if (nums.length % 2 === 1) return nums[mid];
  return (nums[mid - 1] + nums[mid]) / 2;
}

/**
 * Compute aggregate detection, localization, classification, and performance metrics
 * for one analysis mode across evaluated sample records.
 */
function computeModeMetrics(sampleMap, records, options = {}) {
  const {
    maxLineTolerance = 5,
    findingBuckets = ['bugs', 'suggestions', 'improvements'],
    pricing = null, // Optional { inputPerMillion, outputPerMillion }
  } = options;

  let tp = 0;
  let fp = 0;
  let fn = 0;
  let cleanSamples = 0;
  let cleanTN = 0;
  let cleanFP = 0;
  let evaluatedCount = 0;
  let failedCount = 0;
  let cancelledCount = 0;

  let locEligible = 0;
  let exactLoc = 0;
  let within2Loc = 0;
  let within5Loc = 0;
  let fileLocEligible = 0;
  let exactFileLoc = 0;
  let fileAndLineEligible = 0;
  let exactFileAndLineLoc = 0;

  let diagEligiblePairs = 0;
  let diagCorrectFiles = 0;
  let diagIncorrectFiles = 0;
  let diagAmbiguousExcluded = 0;
  let diagSkippedMissingFile = 0;

  let intraTp = 0;
  let intraFn = 0;
  let crossTp = 0;
  let crossFn = 0;

  let anyMultiFile = false;
  let filesCompleted = 0;
  let filesPartial = 0;
  let filesFailed = 0;
  let filesSkipped = 0;
  let resolvedEdgesSum = 0;
  let truncatedFilesSum = 0;
  let contextCharsSum = 0;

  let sevEligible = 0;
  let sevMatch = 0;
  let catEligible = 0;
  let catMatch = 0;
  let cweEligible = 0;
  let cweMatch = 0;

  const durations = [];
  let geminiRequestCount = 0;
  let promptTokensSum = 0;
  let completionTokensSum = 0;
  let totalTokensSum = 0;
  let anyPromptTokens = false;
  let anyCompletionTokens = false;
  let anyTotalTokens = false;
  let allPromptComplete = true;
  let allCompletionComplete = true;
  let allTotalComplete = true;

  for (const rec of records) {
    if (rec.status === 'cancelled') {
      cancelledCount++;
      continue;
    }
    if (rec.status !== 'ok') {
      failedCount++;
      continue;
    }
    const sample = sampleMap.get(rec.sampleId);
    if (!sample) continue;

    evaluatedCount++;
    if (typeof rec.durationMs === 'number' && Number.isFinite(rec.durationMs)) {
      durations.push(rec.durationMs);
    }
    if (typeof rec.geminiRequestCount === 'number' && Number.isFinite(rec.geminiRequestCount)) {
      geminiRequestCount += rec.geminiRequestCount;
    }
    const u = rec.tokenUsage;
    const hasPrompt = typeof u?.promptTokens === 'number' && Number.isFinite(u.promptTokens);
    const hasCompletion = typeof u?.completionTokens === 'number' && Number.isFinite(u.completionTokens);
    const hasTotal = typeof u?.totalTokens === 'number' && Number.isFinite(u.totalTokens);

    if (hasPrompt) {
      anyPromptTokens = true;
      promptTokensSum += u.promptTokens;
    } else if (rec.geminiRequestCount > 0) {
      allPromptComplete = false;
    }
    if (hasCompletion) {
      anyCompletionTokens = true;
      completionTokensSum += u.completionTokens;
    } else if (rec.geminiRequestCount > 0) {
      allCompletionComplete = false;
    }
    if (hasTotal) {
      anyTotalTokens = true;
      totalTokensSum += u.totalTokens;
    } else if (rec.geminiRequestCount > 0) {
      allTotalComplete = false;
    }

    const predicted = extractPredictedFindings(rec.result, findingBuckets);

    // Aggregate optional multi-file completion & context statistics
    if (Array.isArray(rec.files) && rec.files.length > 0) {
      anyMultiFile = true;
      for (const f of rec.files) {
        if (f?.status === 'completed') filesCompleted++;
        else if (f?.status === 'partial') filesPartial++;
        else if (f?.status === 'failed') filesFailed++;
        else if (f?.status === 'skipped' || f?.status === 'unavailable') filesSkipped++;
      }
    }
    const ctxStats = rec.analysisMeta?.contextStats;
    if (ctxStats && typeof ctxStats === 'object') {
      anyMultiFile = true;
      if (typeof ctxStats.resolvedEdges === 'number') resolvedEdgesSum += ctxStats.resolvedEdges;
      if (typeof ctxStats.truncatedFiles === 'number') truncatedFilesSum += ctxStats.truncatedFiles;
      if (typeof ctxStats.contextCharsTotal === 'number') contextCharsSum += ctxStats.contextCharsTotal;
    }

    if (sample.label === 'clean') {
      cleanSamples++;
      if (predicted.length === 0) {
        cleanTN++;
      } else {
        cleanFP++;
        fp += predicted.length;
      }
      continue;
    }

    const matched = matchSampleFindings(sample.expectedFindings, predicted, { maxLineTolerance });
    tp += matched.matches.length;
    fn += matched.unmatchedExpected.length;
    fp += matched.unmatchedPredicted.length;

    const diag = matchFileLocalizationDiagnostic(sample.expectedFindings, predicted, { maxLineTolerance });
    diagEligiblePairs += diag.eligiblePairs;
    diagCorrectFiles += diag.correctFileAssignments;
    diagIncorrectFiles += diag.incorrectFileAssignments;
    diagAmbiguousExcluded += diag.ambiguousExcluded;
    diagSkippedMissingFile += diag.skippedMissingFilePath;

    for (const unmatched of matched.unmatchedExpected) {
      if (unmatched.findingScope === 'intra-file') intraFn++;
      else if (unmatched.findingScope === 'cross-file') crossFn++;
    }

    for (const m of matched.matches) {
      if (m.expected.findingScope === 'intra-file') intraTp++;
      else if (m.expected.findingScope === 'cross-file') crossTp++;

      const hasGtFile = Boolean(normalizeMetricFilePath(m.expected.filePath));
      if (hasGtFile) {
        fileLocEligible++;
        const fileMatches = areFilePathsMatching(m.predicted, m.expected);
        if (fileMatches) exactFileLoc++;
        if (m.lineDistance !== null) {
          fileAndLineEligible++;
          if (fileMatches && m.lineDistance === 0) exactFileAndLineLoc++;
        }
      }

      if (m.lineDistance !== null) {
        locEligible++;
        if (m.lineDistance === 0) exactLoc++;
        if (m.lineDistance <= 2) within2Loc++;
        if (m.lineDistance <= 5) within5Loc++;
      }

      if (m.expected.severity) {
        sevEligible++;
        if (String(m.predicted.severity || '').toLowerCase() === m.expected.severity) {
          sevMatch++;
        }
      }

      if (m.expected.category) {
        catEligible++;
        if (getCategoryGroup(m.predicted.category) === getCategoryGroup(m.expected.category)) {
          catMatch++;
        }
      }

      if (m.expected.cwe) {
        cweEligible++;
        if (extractCweFromFinding(m.predicted) === m.expected.cwe) {
          cweMatch++;
        }
      }
    }
  }

  const precision = safeDivide(tp, tp + fp);
  const recall = safeDivide(tp, tp + fn);
  const f1 =
    precision !== null && recall !== null && precision + recall > 0
      ? (2 * precision * recall) / (precision + recall)
      : null;
  const falsePositiveRate = safeDivide(cleanFP, cleanFP + cleanTN);

  const anyTokenUsage = anyPromptTokens || anyCompletionTokens || anyTotalTokens;
  const allTokenUsagePresent = allPromptComplete && allCompletionComplete && allTotalComplete;

  const tokenUsage = anyTokenUsage
    ? {
        promptTokens: anyPromptTokens ? promptTokensSum : null,
        completionTokens: anyCompletionTokens ? completionTokensSum : null,
        totalTokens: anyTotalTokens ? totalTokensSum : null,
        complete: allTokenUsagePresent,
      }
    : null;

  let estimatedCostUsd = null;
  if (
    tokenUsage &&
    tokenUsage.complete &&
    tokenUsage.promptTokens !== null &&
    tokenUsage.completionTokens !== null &&
    pricing &&
    typeof pricing.inputPerMillion === 'number' &&
    typeof pricing.outputPerMillion === 'number'
  ) {
    estimatedCostUsd = roundMetric(
      (tokenUsage.promptTokens / 1_000_000) * pricing.inputPerMillion +
        (tokenUsage.completionTokens / 1_000_000) * pricing.outputPerMillion,
      6
    );
  }

  return {
    samples: {
      evaluated: evaluatedCount,
      failed: failedCount,
      cancelled: cancelledCount,
      cleanSamples,
      cleanTN,
      cleanFP,
    },
    detection: {
      tp,
      fp,
      fn,
      precision: roundMetric(precision),
      recall: roundMetric(recall),
      f1: roundMetric(f1),
      falsePositiveRate: roundMetric(falsePositiveRate),
    },
    localization: {
      eligibleMatches: locEligible,
      exactLineMatch: roundMetric(safeDivide(exactLoc, locEligible)),
      within2Lines: roundMetric(safeDivide(within2Loc, locEligible)),
      within5Lines: roundMetric(safeDivide(within5Loc, locEligible)),
      // Deprecated: always 1.0 when > 0 matched TPs because matchSampleFindings() gates on filePath equality.
      // Retained unchanged for backward compatibility; use fileLocalizationDiagnostic for ungated file assignment accuracy.
      exactFileMatch: roundMetric(safeDivide(exactFileLoc, fileLocEligible)),
      exactFileMatchStatus: 'deprecated-gated-always-1-when-matched',
      exactFileAndLineMatch: roundMetric(safeDivide(exactFileAndLineLoc, fileAndLineEligible)),
    },
    fileLocalizationDiagnostic: {
      description: 'Ungated 1-to-1 file-assignment diagnostic using file-agnostic attribute matching (independent of strict file-aware TP/FP/FN detection and exactFileAndLineMatch).',
      eligiblePairs: diagEligiblePairs,
      correctFileAssignments: diagCorrectFiles,
      incorrectFileAssignments: diagIncorrectFiles,
      ambiguousExcluded: diagAmbiguousExcluded,
      skippedMissingFilePath: diagSkippedMissingFile,
      fileAssignmentAccuracy: roundMetric(safeDivide(diagCorrectFiles, diagEligiblePairs)),
    },
    scopeBreakdown: {
      intraFile: {
        tp: intraTp,
        fn: intraFn,
        recall: roundMetric(safeDivide(intraTp, intraTp + intraFn)),
      },
      crossFile: {
        tp: crossTp,
        fn: crossFn,
        recall: roundMetric(safeDivide(crossTp, crossTp + crossFn)),
      },
    },
    multiFileStats: anyMultiFile
      ? {
          filesCompleted,
          filesPartial,
          filesFailed,
          filesSkipped,
          resolvedEdges: resolvedEdgesSum,
          truncatedFiles: truncatedFilesSum,
          contextCharsTotal: contextCharsSum,
        }
      : null,
    classification: {
      severityAgreement: roundMetric(safeDivide(sevMatch, sevEligible)),
      categoryAgreement: roundMetric(safeDivide(catMatch, catEligible)),
      cweAgreement: roundMetric(safeDivide(cweMatch, cweEligible)),
      denominators: {
        severity: sevEligible,
        category: catEligible,
        cwe: cweEligible,
      },
    },
    performance: {
      medianMs: roundMetric(median(durations), 2),
      p95Ms: roundMetric(percentile(durations, 95), 2),
      geminiRequestCount,
      tokenUsage,
      estimatedCostUsd,
    },
  };
}

function computeDelta(a, b) {
  if (typeof a !== 'number' || !Number.isFinite(a) || typeof b !== 'number' || !Number.isFinite(b)) {
    return null;
  }
  return roundMetric(a - b);
}

/**
 * Compute comparable metrics across all requested modes without assuming any winner.
 */
function buildComparisonReport(dataset, rawRecords, options = {}) {
  const sampleMap = new Map(dataset.samples.map((s) => [s.id, s]));
  const modes = [...new Set(rawRecords.map((r) => r.mode))].sort();
  const byMode = {};

  for (const mode of modes) {
    const modeRecords = rawRecords.filter((r) => r.mode === mode);
    byMode[mode] = computeModeMetrics(sampleMap, modeRecords, options);
  }

  const deltas = {};
  if (byMode.hybrid && byMode.static) {
    deltas.hybridVsStatic = {
      f1: computeDelta(byMode.hybrid.detection.f1, byMode.static.detection.f1),
      precision: computeDelta(byMode.hybrid.detection.precision, byMode.static.detection.precision),
      recall: computeDelta(byMode.hybrid.detection.recall, byMode.static.detection.recall),
      falsePositiveRate: computeDelta(
        byMode.hybrid.detection.falsePositiveRate,
        byMode.static.detection.falsePositiveRate
      ),
      exactLineMatch: computeDelta(
        byMode.hybrid.localization.exactLineMatch,
        byMode.static.localization.exactLineMatch
      ),
    };
  }
  if (byMode.hybrid && byMode.ai) {
    deltas.hybridVsAi = {
      f1: computeDelta(byMode.hybrid.detection.f1, byMode.ai.detection.f1),
      precision: computeDelta(byMode.hybrid.detection.precision, byMode.ai.detection.precision),
      recall: computeDelta(byMode.hybrid.detection.recall, byMode.ai.detection.recall),
      falsePositiveRate: computeDelta(
        byMode.hybrid.detection.falsePositiveRate,
        byMode.ai.detection.falsePositiveRate
      ),
      exactLineMatch: computeDelta(
        byMode.hybrid.localization.exactLineMatch,
        byMode.ai.localization.exactLineMatch
      ),
    };
  }

  return {
    datasetId: dataset.datasetId,
    datasetVersion: dataset.version,
    datasetHash: dataset.datasetHash,
    modes: byMode,
    deltas,
  };
}

module.exports = {
  safeDivide,
  roundMetric,
  normalizeMetricFilePath,
  areFilePathsMatching,
  computeLineDistance,
  extractPredictedFindings,
  extractCweFromFinding,
  matchSampleFindings,
  matchFileLocalizationDiagnostic,
  median,
  percentile,
  computeModeMetrics,
  buildComparisonReport,
};

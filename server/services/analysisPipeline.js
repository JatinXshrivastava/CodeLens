const { defaultRegistry } = require('./analyzers');
// Register static analyzers once via the shared stateless registry (guarded inside each adapter)
require('./analyzers/eslintAnalyzer');
const {
  RULE_PACK_ID: SEMGREP_RULE_PACK_ID,
  RULE_PACK_HASH: SEMGREP_RULE_PACK_HASH,
  getDetectedVersion: getSemgrepDetectedVersion,
} = require('./analyzers/semgrepAnalyzer');
const {
  analyzeCodeWithMeta,
  MAX_CODE_LENGTH,
  OVERALL_DEADLINE_MS,
  ATTEMPT_TIMEOUT_MS,
} = require('./geminiService');
const { buildRepositoryContext } = require('./repoContextBuilder');

const ANALYSIS_MODES = Object.freeze(['ai', 'static', 'hybrid']);
const MULTI_FILE_DEADLINE_MS = 110000;
const MULTI_FILE_CONCURRENCY = 2;
const SEVERITY_RANK = Object.freeze({ low: 1, medium: 2, high: 3 });

const BUG_CATEGORIES = new Set(['security', 'bug', 'syntax']);
const SUGGESTION_CATEGORIES = new Set(['performance', 'error-handling', 'architecture']);

// Compatibility groups for deterministic corroboration (prevent e.g. security <-> naming merges)
const CATEGORY_GROUPS = Object.freeze({
  security: 'security',
  bug: 'bug',
  syntax: 'bug',
  'error-handling': 'bug',
  performance: 'performance',
  maintainability: 'maintainability',
  'code-quality': 'maintainability',
  readability: 'maintainability',
  refactor: 'maintainability',
  naming: 'maintainability',
  style: 'maintainability',
  architecture: 'architecture',
});

// Canonical semantic keywords tied to known static rules for defensible matching
const RULE_CONCEPT_KEYWORDS = Object.freeze({
  'no-eval': ['eval(', 'eval ', 'use of eval', 'unsafe eval', 'dynamic code', 'code injection', 'arbitrary code'],
  'no-implied-eval': ['implied eval', 'settimeout', 'setinterval', 'string argument', 'code injection', 'dynamic code'],
  'no-new-func': ['new function', 'function constructor', 'dynamic code', 'code injection', 'eval'],
  'no-async-promise-executor': ['async promise', 'promise executor', 'async executor'],
  'no-unreachable': ['unreachable', 'dead code', 'after return', 'after throw', 'never be executed', 'never executed'],
  'no-constant-condition': ['constant condition', 'always true', 'always false', 'tautolog'],
  eqeqeq: ['strict equality', 'loose equality', '===', '!==', '==', '!=', 'type coercion', 'equality comparison'],
  'no-duplicate-imports': ['duplicate import', 'imported multiple', 'same module', 'combine import', 'merge import'],
  'no-debugger': ['debugger'],
  'no-unused-vars': ['unused', 'never used', 'not used', 'declared but'],
  '@typescript-eslint/no-unused-vars': ['unused', 'never used', 'not used', 'declared but'],
  '@typescript-eslint/no-redeclare': ['redeclar', 'already declared', 'duplicate declaration'],
  'parse-error': ['syntax error', 'parse error', 'unexpected token', 'unterminated'],
});

const TOKEN_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'will',
  'should', 'could', 'would', 'have', 'has', 'are', 'was', 'were', 'not', 'but',
  'use', 'using', 'used', 'avoid', 'consider', 'line', 'code', 'file', 'value',
  'error', 'issue', 'bug', 'warning', 'problem', 'variable', 'function',
]);

function createPipelineError(message, statusCode = 400, extra = {}) {
  const err = new Error(message);
  err.statusCode = statusCode;
  Object.assign(err, extra);
  return err;
}

function logPipeline(level, fields) {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    component: 'analysisPipeline',
    ...fields,
  });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

/**
 * Validate requested analysis mode.
 * Missing/empty defaults to 'ai' for backward compatibility.
 * Invalid explicit values throw HTTP 400.
 */
function validateAnalysisMode(mode) {
  if (mode === undefined || mode === null || mode === '') {
    return 'ai';
  }
  if (typeof mode !== 'string') {
    throw createPipelineError(
      `Invalid analysis mode. Expected one of: ${ANALYSIS_MODES.join(', ')}.`,
      400,
      { category: 'INVALID_INPUT' }
    );
  }
  const normalized = mode.trim().toLowerCase();
  if (!normalized) return 'ai';
  if (!ANALYSIS_MODES.includes(normalized)) {
    throw createPipelineError(
      `Invalid analysis mode "${mode}". Expected one of: ${ANALYSIS_MODES.join(', ')}.`,
      400,
      { category: 'INVALID_INPUT' }
    );
  }
  return normalized;
}

/**
 * Map a canonical static finding into one of the existing Review result buckets.
 * Bridges static `message` -> persisted `description` without dropping metadata.
 */
function getStaticBucket(finding) {
  const cat = typeof finding?.category === 'string' ? finding.category.toLowerCase() : '';
  const sev = typeof finding?.severity === 'string' ? finding.severity.toLowerCase() : 'medium';

  if (BUG_CATEGORIES.has(cat) || sev === 'high') {
    return 'bugs';
  }
  if (SUGGESTION_CATEGORIES.has(cat) || sev === 'medium') {
    return 'suggestions';
  }
  return 'improvements';
}

function normalizeFilePath(filePath) {
  if (typeof filePath !== 'string') return '';
  let normalized = filePath.trim().replace(/\\/g, '/').replace(/\/+/g, '/');
  while (normalized.startsWith('./')) {
    normalized = normalized.slice(2);
  }
  return normalized;
}

/**
 * Determine whether two findings belong to the same file scope.
 * - Both empty/absent -> compatible (preserves existing single-file behavior).
 * - One scoped and one unscoped -> incompatible.
 * - Both scoped -> must match normalized filePath exactly.
 */
function areFilePathsCompatible(a, b) {
  const pathA = normalizeFilePath(a?.filePath);
  const pathB = normalizeFilePath(b?.filePath);
  if (!pathA && !pathB) return true;
  if (!pathA || !pathB) return false;
  return pathA === pathB;
}

function toPersistedStaticFinding(staticFinding, bucket) {
  const filePath = normalizeFilePath(staticFinding.filePath);
  const base = {
    description: staticFinding.message,
    origin: staticFinding.origin || 'static',
    sourceTool: staticFinding.sourceTool || '',
    ruleId: staticFinding.ruleId || '',
    category: staticFinding.category || '',
    confidence: staticFinding.confidence || 'medium',
    verified: Boolean(staticFinding.verified),
    ...(filePath ? { filePath } : {}),
    line: staticFinding.line ?? null,
    endLine: staticFinding.endLine ?? null,
    column: staticFinding.column ?? null,
    endColumn: staticFinding.endColumn ?? null,
    codeSnippet: staticFinding.codeSnippet || '',
  };

  if (bucket === 'bugs') {
    return { ...base, severity: staticFinding.severity || 'medium' };
  }
  if (bucket === 'suggestions') {
    return { ...base, example: '' };
  }
  return base;
}

function normalizeText(text) {
  return String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function tokenizeMeaningful(text) {
  const tokens = normalizeText(text).match(/[a-z0-9_@$]{3,}/g) || [];
  return new Set(tokens.filter((t) => !TOKEN_STOPWORDS.has(t)));
}

function extractQuotedIdentifier(message) {
  const match = String(message || '').match(/['"]([A-Za-z_$][A-Za-z0-9_$]*)['"]/);
  return match ? match[1] : null;
}

function locationsOverlap(a, b) {
  if (!areFilePathsCompatible(a, b)) return false;
  if (!Number.isInteger(a?.line) || !Number.isInteger(b?.line)) return false;
  const aStart = a.line;
  const aEnd = Number.isInteger(a.endLine) && a.endLine >= aStart ? a.endLine : aStart;
  const bStart = b.line;
  const bEnd = Number.isInteger(b.endLine) && b.endLine >= bStart ? b.endLine : bStart;
  return aStart <= bEnd && bStart <= aEnd;
}

function getCategoryGroup(finding, bucket) {
  const cat = typeof finding?.category === 'string' ? finding.category.trim().toLowerCase() : '';
  if (cat && CATEGORY_GROUPS[cat]) return CATEGORY_GROUPS[cat];
  if (bucket === 'bugs') return 'bug';
  if (bucket === 'improvements' || bucket === 'suggestions') return 'maintainability';
  return '';
}

function areCategoriesCompatible(aiFinding, aiBucket, staticFinding, staticBucket) {
  const aiGroup = getCategoryGroup(aiFinding, aiBucket);
  const stGroup = getCategoryGroup(staticFinding, staticBucket);
  if (!aiGroup || !stGroup) return false;
  if (aiGroup === stGroup) return true;
  // Allow an uncategorized AI bug finding to match a static security/bug finding
  if (aiBucket === 'bugs' && !aiFinding.category && (stGroup === 'security' || stGroup === 'bug')) {
    return true;
  }
  return false;
}

function snippetsCompatible(aiSnippet, staticSnippet) {
  const normAi = normalizeText(aiSnippet);
  const normSt = normalizeText(staticSnippet);
  if (!normAi || !normSt) return true; // absence of one snippet does not contradict
  return normAi.includes(normSt) || normSt.includes(normAi);
}

/**
 * Compute deterministic corroboration match score between an AI finding and a static finding.
 * Returns null if the findings do NOT satisfy corroboration requirements.
 */
function computeCorroborationScore(aiFinding, aiBucket, staticFinding, staticBucket) {
  // 1. Both must have valid, overlapping source locations
  if (!locationsOverlap(aiFinding, staticFinding)) return null;

  // 2. Categories / semantics must be compatible (e.g. security never merges with naming)
  if (!areCategoriesCompatible(aiFinding, aiBucket, staticFinding, staticBucket)) return null;

  // 3. Supplied code snippets must not contradict each other
  if (!snippetsCompatible(aiFinding.codeSnippet, staticFinding.codeSnippet)) return null;

  const aiDescNorm = normalizeText(aiFinding.description);
  const stMsgNorm = normalizeText(staticFinding.message);
  const ruleId = typeof staticFinding.ruleId === 'string' ? staticFinding.ruleId.trim().toLowerCase() : '';

  let semanticScore = 0;

  // 4a. Canonical rule-concept match (handles both single ruleId and merged cross-tool ruleIds)
  let keywords = RULE_CONCEPT_KEYWORDS[ruleId];
  if (!keywords && ruleId) {
    const combinedKeywords = [];
    for (const [knownRule, kws] of Object.entries(RULE_CONCEPT_KEYWORDS)) {
      if (ruleId.includes(knownRule)) {
        combinedKeywords.push(...kws);
      }
    }
    if (combinedKeywords.length > 0) keywords = combinedKeywords;
  }
  if (keywords && keywords.some((kw) => aiDescNorm.includes(kw))) {
    // For identifier-specific rules (e.g. no-unused-vars), verify AI doesn't reference an unrelated identifier
    const quotedId = extractQuotedIdentifier(staticFinding.message);
    if (quotedId) {
      const idLower = quotedId.toLowerCase();
      const aiTextAll = normalizeText(`${aiFinding.description} ${aiFinding.codeSnippet || ''}`);
      if (aiTextAll.includes(idLower)) {
        semanticScore = 1.0;
      } else {
        // Still allow if AI snippet isn't pointing at a completely different variable
        return null;
      }
    } else {
      semanticScore = 0.9;
    }
  }

  // 4b. High-specificity token similarity fallback (requires >=2 shared meaningful tokens & Jaccard >= 0.35)
  const aiTokens = tokenizeMeaningful(aiDescNorm);
  const stTokens = tokenizeMeaningful(stMsgNorm);
  let sharedCount = 0;
  for (const t of stTokens) {
    if (aiTokens.has(t)) sharedCount++;
  }
  const unionSize = aiTokens.size + stTokens.size - sharedCount;
  const jaccard = unionSize > 0 ? sharedCount / unionSize : 0;

  if (semanticScore === 0) {
    if (sharedCount >= 2 && jaccard >= 0.35) {
      semanticScore = 0.5 + jaccard * 0.4;
    } else {
      return null;
    }
  }

  // Prefer tighter line overlap as deterministic tie-breaker
  const lineDiff = Math.abs(aiFinding.line - staticFinding.line);
  return semanticScore + (lineDiff === 0 ? 0.05 : 0);
}

function mergeSeverity(aiSeverity, staticSeverity) {
  const a = SEVERITY_RANK[aiSeverity] || 0;
  const s = SEVERITY_RANK[staticSeverity] || 0;
  if (a === 0 && s === 0) return 'medium';
  return a >= s ? aiSeverity : staticSeverity;
}

function mergeConfidence(aiConfidence, staticConfidence) {
  const a = aiConfidence || 'medium';
  const s = staticConfidence || 'medium';
  if (a === 'high' || s === 'high') return 'high';
  if (a === 'medium' && s === 'medium') return 'medium';
  return 'medium';
}

function buildCorroboratedFinding(aiFinding, staticFinding, targetBucket) {
  const aiDesc = String(aiFinding.description || '').trim();
  const stMsg = String(staticFinding.message || '').trim();
  const ruleLabel = staticFinding.ruleId ? ` ${staticFinding.ruleId}` : '';

  // Preserve static rule message if not already substantially contained in AI description
  const description =
    stMsg && !normalizeText(aiDesc).includes(normalizeText(stMsg))
      ? `${aiDesc} (Static${ruleLabel}: ${stMsg})`
      : aiDesc;

  const filePath = normalizeFilePath(staticFinding.filePath) || normalizeFilePath(aiFinding.filePath);
  const base = {
    description,
    origin: 'both',
    sourceTool: staticFinding.sourceTool || aiFinding.sourceTool || '',
    ruleId: staticFinding.ruleId || '',
    category: staticFinding.category || aiFinding.category || '',
    confidence: mergeConfidence(aiFinding.confidence, staticFinding.confidence),
    // `verified` strictly represents source-grounding only, never proof of semantic defect correctness.
    verified: Boolean(aiFinding.verified || staticFinding.verified),
    ...(filePath ? { filePath } : {}),
    line: staticFinding.line ?? aiFinding.line ?? null,
    endLine: staticFinding.endLine ?? aiFinding.endLine ?? null,
    column: staticFinding.column ?? aiFinding.column ?? null,
    endColumn: staticFinding.endColumn ?? aiFinding.endColumn ?? null,
    codeSnippet: staticFinding.codeSnippet || aiFinding.codeSnippet || '',
  };

  if (targetBucket === 'bugs') {
    return { ...base, severity: mergeSeverity(aiFinding.severity, staticFinding.severity) };
  }
  if (targetBucket === 'suggestions') {
    return { ...base, example: aiFinding.example || '' };
  }
  return base;
}

/**
 * Conservatively deduplicate corroborated static findings produced by DIFFERENT tools
 * (e.g., ESLint + Semgrep). Never merges same-tool findings, never merges solely by line,
 * preserves both tools' provenance (sourceTool & ruleId), and keeps verified: false.
 */
function deduplicateStaticFindings(staticFindings = []) {
  const sorted = [...staticFindings].sort((a, b) => {
    const fa = normalizeFilePath(a.filePath);
    const fb = normalizeFilePath(b.filePath);
    if (fa !== fb) return fa.localeCompare(fb);
    const la = a.line ?? Number.MAX_SAFE_INTEGER;
    const lb = b.line ?? Number.MAX_SAFE_INTEGER;
    if (la !== lb) return la - lb;
    const ca = a.column ?? Number.MAX_SAFE_INTEGER;
    const cb = b.column ?? Number.MAX_SAFE_INTEGER;
    if (ca !== cb) return ca - cb;
    const ta = String(a.sourceTool || '');
    const tb = String(b.sourceTool || '');
    if (ta !== tb) return ta.localeCompare(tb);
    const ra = String(a.ruleId || '');
    const rb = String(b.ruleId || '');
    if (ra !== rb) return ra.localeCompare(rb);
    return String(a.message || '').localeCompare(String(b.message || ''));
  });

  const merged = [];

  for (const candidate of sorted) {
    let matchedIdx = -1;

    for (let i = 0; i < merged.length; i++) {
      const existing = merged[i];
      const existingTools = new Set(String(existing.sourceTool || '').split(',').filter(Boolean));
      const candidateTool = String(candidate.sourceTool || '');
      // Never merge findings from the same tool
      if (!candidateTool || existingTools.has(candidateTool)) continue;

      // Require overlapping valid locations, compatible categories, non-contradictory snippets
      if (!locationsOverlap(existing, candidate)) continue;
      if (!areCategoriesCompatible(existing, getStaticBucket(existing), candidate, getStaticBucket(candidate))) continue;
      if (!snippetsCompatible(existing.codeSnippet, candidate.codeSnippet)) continue;

      // Require strong semantic agreement (not just same line!)
      const existingTokens = tokenizeMeaningful(existing.message);
      const candidateTokens = tokenizeMeaningful(candidate.message);
      let sharedCount = 0;
      for (const t of candidateTokens) {
        if (existingTokens.has(t)) sharedCount++;
      }
      const unionSize = existingTokens.size + candidateTokens.size - sharedCount;
      const jaccard = unionSize > 0 ? sharedCount / unionSize : 0;

      const existingRule = String(existing.ruleId || '').toLowerCase();
      const candidateRule = String(candidate.ruleId || '').toLowerCase();
      const bothMentionEval =
        (existingRule.includes('eval') || normalizeText(existing.message).includes('eval')) &&
        (candidateRule.includes('eval') || normalizeText(candidate.message).includes('eval'));

      if (bothMentionEval || (sharedCount >= 2 && jaccard >= 0.35)) {
        matchedIdx = i;
        break;
      }
    }

    if (matchedIdx === -1) {
      const normalizedPath = normalizeFilePath(candidate.filePath);
      merged.push(normalizedPath ? { ...candidate, filePath: normalizedPath } : { ...candidate });
      continue;
    }

    const existing = merged[matchedIdx];
    const toolList = [
      ...new Set([
        ...String(existing.sourceTool || '').split(',').filter(Boolean),
        ...String(candidate.sourceTool || '').split(',').filter(Boolean),
      ]),
    ].sort();

    const formatRule = (f) => (f.ruleId ? (f.sourceTool && !f.ruleId.includes(':') ? `${f.sourceTool}:${f.ruleId}` : f.ruleId) : '');
    const combinedRuleId = [
      ...new Set([formatRule(existing), formatRule(candidate)].filter(Boolean)),
    ].sort().join(' | ');

    const combinedMessage = normalizeText(existing.message).includes(normalizeText(candidate.message))
      ? existing.message
      : `${existing.message} (${candidate.sourceTool || 'static'}: ${candidate.message})`;

    const mergedFilePath = normalizeFilePath(existing.filePath) || normalizeFilePath(candidate.filePath);
    merged[matchedIdx] = {
      ...existing,
      ...(mergedFilePath ? { filePath: mergedFilePath } : {}),
      sourceTool: toolList.join(','),
      ruleId: combinedRuleId,
      message: combinedMessage,
      severity: mergeSeverity(existing.severity, candidate.severity),
      confidence: mergeConfidence(existing.confidence, candidate.confidence),
      codeSnippet: existing.codeSnippet || candidate.codeSnippet || '',
      verified: Boolean(existing.verified || candidate.verified),
    };
  }

  return merged;
}

/**
 * Deterministic reconciliation of AI findings and static analyzer findings.
 * - Identical inputs always produce identical output.
 * - One source never silently dismisses a finding from the other source.
 * - Corroborated findings are merged 1-to-1 with `origin: 'both'`, preserving static ruleId/location.
 */
function reconcileFindings(aiResult, staticFindings = []) {
  const buckets = {
    bugs: [],
    suggestions: [],
    improvements: [],
  };

  const aiEntries = [];
  for (const bucket of ['bugs', 'suggestions', 'improvements']) {
    const list = Array.isArray(aiResult?.[bucket]) ? aiResult[bucket] : [];
    for (let i = 0; i < list.length; i++) {
      aiEntries.push({ bucket, index: i, finding: list[i], matched: false });
    }
  }

  // Conservatively deduplicate corroborated cross-tool static findings first
  const dedupedStatic = deduplicateStaticFindings(staticFindings);

  // Sort static findings deterministically before matching
  const sortedStatic = [...dedupedStatic]
    .sort((a, b) => {
      const fa = normalizeFilePath(a.filePath);
      const fb = normalizeFilePath(b.filePath);
      if (fa !== fb) return fa.localeCompare(fb);
      const la = a.line ?? Number.MAX_SAFE_INTEGER;
      const lb = b.line ?? Number.MAX_SAFE_INTEGER;
      if (la !== lb) return la - lb;
      const ca = a.column ?? Number.MAX_SAFE_INTEGER;
      const cb = b.column ?? Number.MAX_SAFE_INTEGER;
      if (ca !== cb) return ca - cb;
      const ra = String(a.ruleId || '');
      const rb = String(b.ruleId || '');
      if (ra !== rb) return ra.localeCompare(rb);
      return String(a.message || '').localeCompare(String(b.message || ''));
    })
    .map((finding, index) => ({
      bucket: getStaticBucket(finding),
      index,
      finding,
      matched: false,
    }));

  // Score all candidate pairs deterministically and perform 1-to-1 greedy best matching
  const candidates = [];
  for (const st of sortedStatic) {
    for (const ai of aiEntries) {
      const score = computeCorroborationScore(ai.finding, ai.bucket, st.finding, st.bucket);
      if (score !== null) {
        candidates.push({ score, st, ai });
      }
    }
  }

  candidates.sort((p, q) => {
    if (q.score !== p.score) return q.score - p.score;
    if (p.st.index !== q.st.index) return p.st.index - q.st.index;
    return p.ai.index - q.ai.index;
  });

  const matchedOutput = [];
  for (const pair of candidates) {
    if (pair.st.matched || pair.ai.matched) continue;
    pair.st.matched = true;
    pair.ai.matched = true;
    const targetBucket = pair.st.bucket;
    matchedOutput.push({
      bucket: targetBucket,
      orderKey: pair.st.index,
      finding: buildCorroboratedFinding(pair.ai.finding, pair.st.finding, targetBucket),
    });
  }

  // Add corroborated findings first (in deterministic static order)
  matchedOutput.sort((a, b) => a.orderKey - b.orderKey);
  for (const item of matchedOutput) {
    buckets[item.bucket].push(item.finding);
  }

  // Preserve unmatched static findings untouched
  for (const st of sortedStatic) {
    if (st.matched) continue;
    buckets[st.bucket].push(toPersistedStaticFinding(st.finding, st.bucket));
  }

  // Preserve unmatched AI findings untouched (normalizing filePath only when present)
  for (const ai of aiEntries) {
    if (ai.matched) continue;
    const normalizedPath = normalizeFilePath(ai.finding?.filePath);
    buckets[ai.bucket].push(
      normalizedPath ? { ...ai.finding, filePath: normalizedPath } : { ...ai.finding }
    );
  }

  return {
    bugs: buckets.bugs,
    suggestions: buckets.suggestions,
    improvements: buckets.improvements,
    score: aiResult?.score ?? null,
    summary: aiResult?.summary || '',
  };
}

function buildStaticOnlyResult(staticFindings, staticStatus, language, analyzerRuns) {
  const buckets = { bugs: [], suggestions: [], improvements: [] };
  const sorted = deduplicateStaticFindings(staticFindings);

  for (const finding of sorted) {
    const bucket = getStaticBucket(finding);
    buckets[bucket].push(toPersistedStaticFinding(finding, bucket));
  }

  let summary;
  if (staticStatus === 'unsupported') {
    summary = `No registered static analyzer supports language "${language}". Quality score is not computed in static-only mode.`;
  } else if (staticStatus === 'unavailable') {
    summary = 'Static analysis is currently unavailable. No analyzers could run.';
  } else if (staticStatus === 'failed') {
    const names = analyzerRuns.filter((a) => a.status === 'failed').map((a) => a.name).join(', ');
    summary = `Static analysis failed (${names || 'unknown error'}).`;
  } else if (staticStatus === 'partial') {
    const incomplete = analyzerRuns
      .filter((a) => a.status !== 'completed')
      .map((a) => `${a.name} (${a.status})`)
      .join(', ');
    summary = `Static analysis completed partially with ${sorted.length} finding${sorted.length === 1 ? '' : 's'}. Unavailable/failed: ${incomplete}. Quality score is not computed in static-only mode.`;
  } else if (sorted.length === 0) {
    summary = 'Static analysis completed with no rule findings. Quality score is not computed in static-only mode.';
  } else {
    summary = `Static analysis completed with ${sorted.length} finding${sorted.length === 1 ? '' : 's'}. Quality score is not computed in static-only mode.`;
  }

  return {
    bugs: buckets.bugs,
    suggestions: buckets.suggestions,
    improvements: buckets.improvements,
    // Do not fabricate an arbitrary quality score for static-only reviews
    score: null,
    summary,
  };
}

function buildAnalyzerRunMeta(analyzer, { status, durationMs, findingCount, errorCode = '' }) {
  const entry = {
    name: analyzer.name,
    version: analyzer.version,
    status,
    durationMs,
    findingCount,
  };
  if (analyzer.name === 'semgrep') {
    const detected = getSemgrepDetectedVersion();
    if (detected && detected !== 'unavailable') {
      entry.version = detected;
    }
    entry.rulePackId = SEMGREP_RULE_PACK_ID;
    entry.rulePackHash = SEMGREP_RULE_PACK_HASH;
  }
  if (errorCode) {
    entry.errorCode = errorCode;
  }
  return entry;
}

/**
 * Execute all registered static analyzers supporting `language`.
 * Distinguishes: completed (0 or N findings), unsupported (skipped), unavailable, failed, cancelled.
 */
async function runStaticAnalyzers({ code, filename, language, signal, deadlineAt, registry = defaultRegistry }) {
  const start = Date.now();
  const normalizedLang = typeof language === 'string' ? language.trim().toLowerCase() : 'plaintext';
  const allRegistered = registry.listMetadata();

  if (allRegistered.length === 0) {
    return {
      findings: [],
      analyzerRuns: [],
      staticStatus: 'unavailable',
      durationMs: Date.now() - start,
    };
  }

  const matching = registry.getForLanguage(normalizedLang);
  if (matching.length === 0) {
    // Truthfully record registered analyzers that were skipped due to unsupported language
    const skippedRuns = allRegistered.map((meta) =>
      buildAnalyzerRunMeta(meta, {
        status: 'skipped',
        durationMs: 0,
        findingCount: 0,
        errorCode: 'UNSUPPORTED_LANGUAGE',
      })
    );
    return {
      findings: [],
      analyzerRuns: skippedRuns,
      staticStatus: 'unsupported',
      durationMs: Date.now() - start,
    };
  }

  const settled = await Promise.allSettled(
    matching.map(async (analyzer) => {
      const aStart = Date.now();
      try {
        const findings = await analyzer.analyze(
          { code, filename, language: normalizedLang },
          { signal, deadlineAt }
        );
        return {
          analyzer,
          status: 'completed',
          durationMs: Date.now() - aStart,
          findings: Array.isArray(findings) ? findings : [],
        };
      } catch (err) {
        return {
          analyzer,
          error: err,
          durationMs: Date.now() - aStart,
          findings: [],
        };
      }
    })
  );

  const analyzerRuns = [];
  const findings = [];
  let completedCount = 0;
  let failedCount = 0;
  let unavailableCount = 0;
  let skippedCount = 0;
  let cancelledErr = null;
  let firstError = null;

  for (const entry of settled) {
    const outcome = entry.status === 'fulfilled' ? entry.value : { analyzer: null, error: entry.reason, durationMs: 0, findings: [] };

    if (!outcome.error && outcome.status === 'completed') {
      completedCount++;
      findings.push(...outcome.findings);
      analyzerRuns.push(
        buildAnalyzerRunMeta(outcome.analyzer, {
          status: 'completed',
          durationMs: outcome.durationMs,
          findingCount: outcome.findings.length,
        })
      );
      continue;
    }

    const err = outcome.error;
    if (err?.category === 'REQUEST_CANCELLED' || signal?.aborted) {
      cancelledErr = createPipelineError('Analysis request was cancelled.', 499, {
        category: 'REQUEST_CANCELLED',
      });
      break;
    }

    let status = 'failed';
    let errorCode = err?.category || 'ANALYZER_ERROR';
    if (err?.category === 'UNSUPPORTED_LANGUAGE') {
      status = 'skipped';
      skippedCount++;
    } else if (err?.category === 'ANALYZER_UNAVAILABLE' || err?.code === 'ENOENT') {
      status = 'unavailable';
      errorCode = 'ANALYZER_UNAVAILABLE';
      unavailableCount++;
    } else {
      status = 'failed';
      failedCount++;
    }

    if (!firstError) firstError = err;

    if (outcome.analyzer) {
      analyzerRuns.push(
        buildAnalyzerRunMeta(outcome.analyzer, {
          status,
          durationMs: outcome.durationMs,
          findingCount: 0,
          errorCode,
        })
      );
    }
  }

  if (cancelledErr) {
    throw cancelledErr;
  }

  let staticStatus = 'completed';
  if (completedCount === 0) {
    if (failedCount > 0) staticStatus = 'failed';
    else if (unavailableCount > 0) staticStatus = 'unavailable';
    else if (skippedCount > 0) staticStatus = 'unsupported';
  } else if (failedCount > 0 || unavailableCount > 0) {
    staticStatus = 'partial';
  }

  return {
    findings,
    analyzerRuns,
    staticStatus,
    firstError,
    durationMs: Date.now() - start,
  };
}

/**
 * Orchestrate code analysis across 'ai', 'static', and 'hybrid' modes.
 */
async function runAnalysis({
  code,
  filename = 'unknown',
  language = 'plaintext',
  mode,
  requestId = 'standalone',
  source = 'unknown',
  signal,
  deadlineMs = OVERALL_DEADLINE_MS,
  attemptTimeoutMs = ATTEMPT_TIMEOUT_MS,
  relatedContext = '',
  // Injectable dependencies for deterministic testing only
  registry = defaultRegistry,
  aiRunner = analyzeCodeWithMeta,
} = {}) {
  const resolvedMode = validateAnalysisMode(mode);
  const pipelineStart = Date.now();
  const deadlineAt = pipelineStart + deadlineMs;

  if (typeof code !== 'string' || code.trim().length === 0) {
    throw createPipelineError('Code content is required.', 400, { category: 'INVALID_INPUT' });
  }
  if (code.length > MAX_CODE_LENGTH) {
    throw createPipelineError('Code is too long. Maximum 60,000 characters.', 400, { category: 'INVALID_INPUT' });
  }
  if (signal?.aborted) {
    throw createPipelineError('Analysis request was cancelled.', 499, { category: 'REQUEST_CANCELLED' });
  }

  // ── Mode: AI only (default) ────────────────────────────────────────────────
  if (resolvedMode === 'ai') {
    const { result, analysisMeta } = await aiRunner(code, language, filename, {
      requestId,
      source,
      signal,
      deadlineMs,
      attemptTimeoutMs,
      ...(relatedContext ? { relatedContext } : {}),
    });
    return {
      result,
      analysisMeta: {
        mode: 'ai',
        modelUsed: analysisMeta?.modelUsed || '',
        promptVersion: analysisMeta?.promptVersion || '',
        analyzers: [],
        timings: {
          staticMs: null,
          geminiMs: analysisMeta?.timings?.geminiMs ?? null,
          reconcileMs: null,
          totalMs: Date.now() - pipelineStart,
        },
      },
    };
  }

  // ── Mode: Static only (never calls Gemini, no API key required) ────────────
  if (resolvedMode === 'static') {
    const staticOut = await runStaticAnalyzers({
      code,
      filename,
      language,
      signal,
      deadlineAt,
      registry,
    });

    logPipeline(staticOut.staticStatus === 'failed' ? 'error' : 'info', {
      requestId,
      source,
      mode: 'static',
      phase: 'static_analysis',
      language,
      staticStatus: staticOut.staticStatus,
      findingCount: staticOut.findings.length,
      durationMs: staticOut.durationMs,
      outcome: staticOut.staticStatus === 'failed' ? 'error' : 'ok',
    });

    const result = buildStaticOnlyResult(
      staticOut.findings,
      staticOut.staticStatus,
      language,
      staticOut.analyzerRuns
    );

    return {
      result,
      analysisMeta: {
        mode: 'static',
        modelUsed: '',
        promptVersion: '',
        analyzers: staticOut.analyzerRuns,
        timings: {
          staticMs: staticOut.durationMs,
          geminiMs: null,
          reconcileMs: null,
          totalMs: Date.now() - pipelineStart,
        },
      },
    };
  }

  // ── Mode: Hybrid (Gemini + Static + Deterministic Reconciliation) ──────────
  const [aiSettled, staticSettled] = await Promise.allSettled([
    aiRunner(code, language, filename, {
      requestId,
      source,
      signal,
      deadlineMs,
      attemptTimeoutMs,
      ...(relatedContext ? { relatedContext } : {}),
    }),
    runStaticAnalyzers({
      code,
      filename,
      language,
      signal,
      deadlineAt,
      registry,
    }),
  ]);

  // Genuine cancellation always wins and prevents partial persistence
  if (
    signal?.aborted ||
    (aiSettled.status === 'rejected' && aiSettled.reason?.category === 'REQUEST_CANCELLED') ||
    (staticSettled.status === 'rejected' && staticSettled.reason?.category === 'REQUEST_CANCELLED')
  ) {
    throw createPipelineError('Analysis request was cancelled.', 499, { category: 'REQUEST_CANCELLED' });
  }

  const aiOk = aiSettled.status === 'fulfilled';
  const staticOk =
    staticSettled.status === 'fulfilled' &&
    (staticSettled.value.staticStatus === 'completed' || staticSettled.value.staticStatus === 'partial');

  const staticOut =
    staticSettled.status === 'fulfilled'
      ? staticSettled.value
      : {
          findings: [],
          analyzerRuns: [],
          staticStatus: 'failed',
          firstError: staticSettled.reason,
          durationMs: null,
        };

  // Both failed (or AI failed and static had no usable analyzer completion)
  if (!aiOk && !staticOk) {
    const aiErr = aiSettled.status === 'rejected' ? aiSettled.reason : null;
    logPipeline('error', {
      requestId,
      source,
      mode: 'hybrid',
      phase: 'hybrid_analysis',
      staticStatus: staticOut.staticStatus,
      aiCategory: aiErr?.category || 'ERROR',
      durationMs: Date.now() - pipelineStart,
      outcome: 'error',
    });
    if (aiErr && aiErr.statusCode) {
      throw aiErr;
    }
    throw createPipelineError(
      'Both AI and static analysis failed. Please try again later.',
      502,
      { category: 'HYBRID_FAILURE' }
    );
  }

  // Case 1: Gemini succeeded, static failed / unsupported / unavailable
  if (aiOk && !staticOk) {
    const { result: aiResult, analysisMeta: aiMeta } = aiSettled.value;
    const statusNote =
      staticOut.staticStatus === 'unsupported'
        ? `Static analysis skipped (unsupported language: ${language}).`
        : staticOut.staticStatus === 'unavailable'
          ? 'Static analysis was unavailable.'
          : 'Static analysis failed; showing AI review findings only.';

    logPipeline('warn', {
      requestId,
      source,
      mode: 'hybrid',
      phase: 'hybrid_degraded',
      staticStatus: staticOut.staticStatus,
      aiOutcome: 'ok',
      durationMs: Date.now() - pipelineStart,
      outcome: 'partial_static_unavailable',
    });

    return {
      result: {
        ...aiResult,
        summary: aiResult.summary ? `${aiResult.summary} (${statusNote})` : statusNote,
      },
      analysisMeta: {
        mode: 'hybrid',
        modelUsed: aiMeta?.modelUsed || '',
        promptVersion: aiMeta?.promptVersion || '',
        analyzers: staticOut.analyzerRuns,
        timings: {
          staticMs: staticOut.durationMs,
          geminiMs: aiMeta?.timings?.geminiMs ?? null,
          reconcileMs: 0,
          totalMs: Date.now() - pipelineStart,
        },
      },
    };
  }

  // Case 2: Gemini failed, static succeeded -> preserve static findings with null score
  if (!aiOk && staticOk) {
    const aiErr = aiSettled.reason;
    const staticOnly = buildStaticOnlyResult(
      staticOut.findings,
      staticOut.staticStatus,
      language,
      staticOut.analyzerRuns
    );
    const aiNote = 'AI analysis was unavailable; showing static analyzer findings only.';

    logPipeline('warn', {
      requestId,
      source,
      mode: 'hybrid',
      phase: 'hybrid_degraded',
      staticStatus: staticOut.staticStatus,
      aiCategory: aiErr?.category || 'ERROR',
      durationMs: Date.now() - pipelineStart,
      outcome: 'partial_ai_unavailable',
    });

    return {
      result: {
        ...staticOnly,
        summary: `${staticOnly.summary} ${aiNote}`,
      },
      analysisMeta: {
        mode: 'hybrid',
        modelUsed: '',
        promptVersion: '',
        analyzers: staticOut.analyzerRuns,
        timings: {
          staticMs: staticOut.durationMs,
          geminiMs: null,
          reconcileMs: 0,
          totalMs: Date.now() - pipelineStart,
        },
      },
    };
  }

  // Case 3: Both succeeded -> deterministic reconciliation
  const reconcileStart = Date.now();
  const { result: aiResult, analysisMeta: aiMeta } = aiSettled.value;
  const reconciled = reconcileFindings(aiResult, staticOut.findings);
  const reconcileMs = Date.now() - reconcileStart;

  if (staticOut.staticStatus === 'partial') {
    const note = 'One or more static analyzers failed or were unavailable during hybrid analysis.';
    reconciled.summary = reconciled.summary ? `${reconciled.summary} (${note})` : note;
  }

  logPipeline('info', {
    requestId,
    source,
    mode: 'hybrid',
    phase: 'reconciliation',
    staticStatus: staticOut.staticStatus,
    reconcileMs,
    durationMs: Date.now() - pipelineStart,
    outcome: 'ok',
  });

  return {
    result: reconciled,
    analysisMeta: {
      mode: 'hybrid',
      modelUsed: aiMeta?.modelUsed || '',
      promptVersion: aiMeta?.promptVersion || '',
      analyzers: staticOut.analyzerRuns,
      timings: {
        staticMs: staticOut.durationMs,
        geminiMs: aiMeta?.timings?.geminiMs ?? null,
        reconcileMs,
        totalMs: Date.now() - pipelineStart,
      },
    },
  };
}

function attachFilePathToResult(result, filePath) {
  const safePath = normalizeFilePath(filePath);
  if (!safePath || !result) return result;
  const tag = (items) =>
    (Array.isArray(items) ? items : []).map((item) => ({ ...item, filePath: safePath }));
  return {
    ...result,
    bugs: tag(result.bugs),
    suggestions: tag(result.suggestions),
    improvements: tag(result.improvements),
  };
}

function aggregateUsageObjects(usages, geminiCalls) {
  let promptSum = 0;
  let completionSum = 0;
  let totalSum = 0;
  let anyPrompt = false;
  let anyCompletion = false;
  let anyTotal = false;
  let complete = true;

  for (const u of usages) {
    const hasP = typeof u?.promptTokens === 'number' && Number.isFinite(u.promptTokens);
    const hasC = typeof u?.completionTokens === 'number' && Number.isFinite(u.completionTokens);
    const hasT = typeof u?.totalTokens === 'number' && Number.isFinite(u.totalTokens);
    if (hasP) { anyPrompt = true; promptSum += u.promptTokens; }
    else complete = false;
    if (hasC) { anyCompletion = true; completionSum += u.completionTokens; }
    else complete = false;
    if (hasT) { anyTotal = true; totalSum += u.totalTokens; }
    else complete = false;
  }

  if (usages.length < geminiCalls) {
    complete = false;
  }
  if (!anyPrompt && !anyCompletion && !anyTotal) {
    return null;
  }
  return {
    promptTokens: anyPrompt ? promptSum : null,
    completionTokens: anyCompletion ? completionSum : null,
    totalTokens: anyTotal ? totalSum : null,
    complete,
  };
}

function classifySingleFileStatus(mode, analysisMeta) {
  const analyzers = Array.isArray(analysisMeta?.analyzers) ? analysisMeta.analyzers : [];
  const hasFailedOrUnavailable = analyzers.some((a) => a.status === 'failed' || a.status === 'unavailable');
  const hasCompleted = analyzers.some((a) => a.status === 'completed');
  const allSkipped = analyzers.length > 0 && analyzers.every((a) => a.status === 'skipped');
  const aiRan = Boolean(analysisMeta?.modelUsed);

  if (mode === 'static') {
    if (allSkipped) return 'skipped';
    if (hasCompleted && hasFailedOrUnavailable) return 'partial';
    if (!hasCompleted) return analyzers.some((a) => a.status === 'unavailable') ? 'unavailable' : 'failed';
    return 'completed';
  }
  if (mode === 'hybrid') {
    if (!aiRan || hasFailedOrUnavailable) return 'partial';
    return 'completed';
  }
  return aiRan ? 'completed' : 'failed';
}

/**
 * Orchestrate opt-in multi-file analysis with bounded cross-file context.
 * - Executes ESLint/Semgrep and Gemini per target file (never concatenates files ambiguously).
 * - Preserves filePath on every finding and validates AI evidence against its own target file.
 * - Enforces concurrency cap of 2 and 110s overall deadline; throws REQUEST_CANCELLED on abort.
 */
async function runMultiFileAnalysis({
  files = [],
  mode,
  requestId = 'standalone-batch',
  source = 'github',
  signal,
  deadlineMs = MULTI_FILE_DEADLINE_MS,
  concurrency = MULTI_FILE_CONCURRENCY,
  registry = defaultRegistry,
  aiRunner = analyzeCodeWithMeta,
} = {}) {
  const resolvedMode = validateAnalysisMode(mode);
  if (!Array.isArray(files) || files.length === 0) {
    throw createPipelineError('At least one file is required for multi-file analysis.', 400, {
      category: 'INVALID_INPUT',
    });
  }
  if (signal?.aborted) {
    throw createPipelineError('Analysis request was cancelled.', 499, { category: 'REQUEST_CANCELLED' });
  }

  const batchStart = Date.now();
  const effectiveDeadlineMs = Math.min(
    MULTI_FILE_DEADLINE_MS,
    typeof deadlineMs === 'number' && deadlineMs > 0 ? deadlineMs : MULTI_FILE_DEADLINE_MS
  );
  const overallDeadline = batchStart + effectiveDeadlineMs;
  const boundedConcurrency = Math.min(
    MULTI_FILE_CONCURRENCY,
    Math.max(1, Math.floor(Number(concurrency) || MULTI_FILE_CONCURRENCY))
  );

  // Build deterministic bounded cross-file context (pure static scanning, zero code execution)
  const validFiles = files
    .filter((f) => f && typeof f.path === 'string' && typeof f.code === 'string' && f.code.trim().length > 0)
    .map((f) => ({
      path: normalizeFilePath(f.path),
      language: typeof f.language === 'string' && f.language.trim() ? f.language.trim().toLowerCase() : 'plaintext',
      code: f.code,
    }))
    .sort((a, b) => a.path.localeCompare(b.path));

  if (validFiles.length === 0) {
    throw createPipelineError('No non-empty source files available for analysis.', 400, {
      category: 'INVALID_INPUT',
    });
  }

  const repoContext = buildRepositoryContext(validFiles);
  const outcomes = new Array(validFiles.length);
  const collectedUsages = [];
  let totalGeminiCalls = 0;
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < validFiles.length) {
      if (signal?.aborted) break;
      const idx = nextIdx++;
      const file = validFiles[idx];
      const remainingMs = overallDeadline - Date.now();

      if (remainingMs <= 0) {
        outcomes[idx] = {
          file,
          status: 'failed',
          errorCode: 'TIMEOUT',
          error: createPipelineError('Multi-file analysis deadline exceeded.', 504, { category: 'TIMEOUT' }),
          result: null,
          analysisMeta: null,
        };
        continue;
      }

      const fileContextText = repoContext.contextsByFile[file.path]?.text || '';
      const wrappedAiRunner = async (code, lang, fname, ctx) => {
        totalGeminiCalls++;
        const out = await aiRunner(code, lang, fname, ctx);
        if (out?.tokenUsage && typeof out.tokenUsage === 'object') {
          collectedUsages.push(out.tokenUsage);
        }
        return out;
      };

      try {
        const out = await runAnalysis({
          code: file.code,
          filename: file.path,
          language: file.language,
          mode: resolvedMode,
          requestId: `${requestId}-${idx + 1}`,
          source,
          signal,
          deadlineMs: Math.min(OVERALL_DEADLINE_MS, remainingMs),
          relatedContext: fileContextText,
          registry,
          aiRunner: wrappedAiRunner,
        });

        const taggedResult = attachFilePathToResult(out.result, file.path);
        const fileStatus = classifySingleFileStatus(resolvedMode, out.analysisMeta);
        outcomes[idx] = {
          file,
          status: fileStatus,
          errorCode: fileStatus === 'skipped' ? 'UNSUPPORTED_LANGUAGE' : '',
          error: null,
          result: taggedResult,
          analysisMeta: out.analysisMeta,
        };
      } catch (err) {
        if (err?.category === 'REQUEST_CANCELLED' || signal?.aborted) {
          throw createPipelineError('Analysis request was cancelled.', 499, { category: 'REQUEST_CANCELLED' });
        }
        outcomes[idx] = {
          file,
          status: 'failed',
          errorCode: err?.category || 'ANALYSIS_ERROR',
          error: err,
          result: null,
          analysisMeta: null,
        };
      }
    }
  }

  const workerCount = Math.min(boundedConcurrency, validFiles.length);
  const workerResults = await Promise.allSettled(Array.from({ length: workerCount }, () => worker()));

  const cancelledWorker = workerResults.find(
    (r) => r.status === 'rejected' && r.reason?.category === 'REQUEST_CANCELLED'
  );
  if (signal?.aborted || cancelledWorker) {
    throw createPipelineError('Analysis request was cancelled.', 499, { category: 'REQUEST_CANCELLED' });
  }

  // Merge findings deterministically, aggregate analyzer metadata & scores
  const bugs = [];
  const suggestions = [];
  const improvements = [];
  const numericScores = [];
  const fileSummaries = [];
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
  let firstError = null;

  for (const outcome of outcomes) {
    if (!outcome) continue;
    const { file, status, errorCode, error, result, analysisMeta } = outcome;
    if (error && !firstError) firstError = error;

    fileSummaries.push({
      path: file.path,
      language: file.language,
      charCount: file.code.length,
      status,
      errorCode: errorCode || '',
      score: typeof result?.score === 'number' && Number.isFinite(result.score) ? result.score : null,
    });

    if (!result) continue;
    if (status === 'completed' || status === 'partial' || status === 'skipped') {
      usableCount++;
    }

    bugs.push(...(result.bugs || []));
    suggestions.push(...(result.suggestions || []));
    improvements.push(...(result.improvements || []));

    if (typeof result.score === 'number' && Number.isFinite(result.score)) {
      numericScores.push(result.score);
    }

    if (analysisMeta) {
      if (!modelUsed && analysisMeta.modelUsed) modelUsed = analysisMeta.modelUsed;
      if (!promptVersion && analysisMeta.promptVersion) promptVersion = analysisMeta.promptVersion;
      if (typeof analysisMeta.timings?.staticMs === 'number') {
        anyStaticMs = true;
        staticMsSum += analysisMeta.timings.staticMs;
      }
      if (typeof analysisMeta.timings?.geminiMs === 'number') {
        anyGeminiMs = true;
        geminiMsSum += analysisMeta.timings.geminiMs;
      }
      if (typeof analysisMeta.timings?.reconcileMs === 'number') {
        anyReconcileMs = true;
        reconcileMsSum += analysisMeta.timings.reconcileMs;
      }
      for (const a of analysisMeta.analyzers || []) {
        const key = a.name;
        if (!analyzerAgg.has(key)) {
          analyzerAgg.set(key, {
            name: a.name,
            version: a.version || '',
            status: a.status,
            durationMs: a.durationMs ?? 0,
            findingCount: a.findingCount ?? 0,
            ...(a.rulePackId ? { rulePackId: a.rulePackId } : {}),
            ...(a.rulePackHash ? { rulePackHash: a.rulePackHash } : {}),
            errorCode: a.errorCode || '',
          });
        } else {
          const agg = analyzerAgg.get(key);
          agg.durationMs = (agg.durationMs || 0) + (a.durationMs || 0);
          agg.findingCount = (agg.findingCount || 0) + (a.findingCount || 0);
          if (a.status === 'completed') agg.status = 'completed';
          else if (agg.status !== 'completed' && a.status === 'failed') agg.status = 'failed';
          else if (agg.status === 'skipped' && a.status === 'unavailable') agg.status = 'unavailable';
          if (agg.version === 'unavailable' && a.version && a.version !== 'unavailable') {
            agg.version = a.version;
          }
          if (!agg.errorCode && a.errorCode) agg.errorCode = a.errorCode;
        }
      }
    }
  }

  if (usableCount === 0) {
    if (firstError && firstError.statusCode) throw firstError;
    throw createPipelineError('Multi-file analysis failed for all selected files.', 502, {
      category: 'MULTI_FILE_FAILURE',
    });
  }

  const sortByLoc = (arr) =>
    arr.sort((a, b) => {
      const fa = normalizeFilePath(a.filePath);
      const fb = normalizeFilePath(b.filePath);
      if (fa !== fb) return fa.localeCompare(fb);
      const la = a.line ?? Number.MAX_SAFE_INTEGER;
      const lb = b.line ?? Number.MAX_SAFE_INTEGER;
      if (la !== lb) return la - lb;
      return String(a.description || '').localeCompare(String(b.description || ''));
    });

  const avgScore =
    numericScores.length > 0
      ? Math.round(numericScores.reduce((acc, s) => acc + s, 0) / numericScores.length)
      : null;

  const completedFiles = fileSummaries.filter((f) => f.status === 'completed').length;
  const partialFiles = fileSummaries.filter((f) => f.status === 'partial').length;
  const failedFiles = fileSummaries.filter((f) => f.status === 'failed').length;
  const skippedFiles = fileSummaries.filter((f) => f.status === 'skipped' || f.status === 'unavailable').length;

  const summaryParts = [
    `Analyzed ${validFiles.length} file${validFiles.length === 1 ? '' : 's'} (${completedFiles} completed`,
  ];
  if (partialFiles > 0) summaryParts.push(`, ${partialFiles} partial`);
  if (skippedFiles > 0) summaryParts.push(`, ${skippedFiles} skipped/unavailable`);
  if (failedFiles > 0) summaryParts.push(`, ${failedFiles} failed`);
  summaryParts.push(').');
  if (avgScore === null) {
    summaryParts.push(' No AI quality score was calculated.');
  }

  return {
    result: {
      bugs: sortByLoc(bugs),
      suggestions: sortByLoc(suggestions),
      improvements: sortByLoc(improvements),
      score: avgScore,
      summary: summaryParts.join(''),
    },
    files: fileSummaries,
    analysisMeta: {
      mode: resolvedMode,
      modelUsed,
      promptVersion,
      analyzers: [...analyzerAgg.values()],
      timings: {
        staticMs: anyStaticMs ? staticMsSum : null,
        geminiMs: anyGeminiMs ? geminiMsSum : null,
        reconcileMs: anyReconcileMs ? reconcileMsSum : null,
        totalMs: Date.now() - batchStart,
      },
      contextStats: {
        resolvedEdges: repoContext.stats.resolvedEdges,
        truncatedFiles: repoContext.stats.truncatedFiles,
        contextCharsTotal: repoContext.stats.contextCharsTotal,
      },
    },
    tokenUsage: aggregateUsageObjects(collectedUsages, totalGeminiCalls),
  };
}

module.exports = {
  ANALYSIS_MODES,
  MULTI_FILE_DEADLINE_MS,
  MULTI_FILE_CONCURRENCY,
  validateAnalysisMode,
  normalizeFilePath,
  areFilePathsCompatible,
  getStaticBucket,
  toPersistedStaticFinding,
  deduplicateStaticFindings,
  reconcileFindings,
  buildStaticOnlyResult,
  runStaticAnalyzers,
  runAnalysis,
  runMultiFileAnalysis,
};

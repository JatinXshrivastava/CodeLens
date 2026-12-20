/**
 * Analyzer Interface & Registry Foundation (Phase 3, Task 3.2)
 *
 * Defines:
 *  - Shared analyzer contract: { name, version, supportedLanguages, analyze(input, options) }
 *  - Canonical static finding helper
 *  - Stateless analyzer registry (no dynamic imports, no plugin loading, no code execution)
 *
 * No concrete analyzers (ESLint, Semgrep, etc.) are registered here yet.
 */

const FINDING_ORIGINS = Object.freeze(['ai', 'static', 'both']);
const FINDING_SEVERITIES = Object.freeze(['low', 'medium', 'high']);
const FINDING_CONFIDENCES = Object.freeze(['low', 'medium', 'high']);
const ANALYZER_STATUSES = Object.freeze(['completed', 'unavailable', 'skipped', 'failed']);

const ANALYZER_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

function normalizePositiveInt(value) {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 1) {
    return value;
  }
  return null;
}

/**
 * Validate an analyzer definition against the shared contract.
 * Returns a normalized descriptor with frozen supportedLanguages.
 */
function validateAnalyzer(analyzer) {
  if (!analyzer || typeof analyzer !== 'object') {
    throw new TypeError('Analyzer definition must be a non-null object.');
  }

  const name = typeof analyzer.name === 'string' ? analyzer.name.trim() : '';
  if (!name || !ANALYZER_NAME_RE.test(name)) {
    throw new TypeError('Analyzer "name" must be a non-empty alphanumeric identifier (max 64 chars).');
  }

  const version = typeof analyzer.version === 'string' ? analyzer.version.trim() : '';
  if (!version) {
    throw new TypeError(`Analyzer "${name}" must define a non-empty "version" string.`);
  }

  if (!Array.isArray(analyzer.supportedLanguages) || analyzer.supportedLanguages.length === 0) {
    throw new TypeError(`Analyzer "${name}" must define a non-empty "supportedLanguages" array.`);
  }

  const normalizedLanguages = [
    ...new Set(
      analyzer.supportedLanguages.map((lang) => {
        if (typeof lang !== 'string' || !lang.trim()) {
          throw new TypeError(`Analyzer "${name}" contains an invalid language entry.`);
        }
        return lang.trim().toLowerCase();
      })
    ),
  ];

  if (typeof analyzer.analyze !== 'function') {
    throw new TypeError(`Analyzer "${name}" must implement an analyze(input, options) function.`);
  }

  return Object.freeze({
    name,
    version,
    supportedLanguages: Object.freeze(normalizedLanguages),
    analyze: analyzer.analyze,
  });
}

/**
 * Build a canonical static finding object with safe defaults.
 * Keeps `verified` distinct from `origin` and `confidence`.
 */
function createStaticFinding(raw = {}, sourceTool = '') {
  if (!raw || typeof raw !== 'object') {
    throw new TypeError('Static finding must be a non-null object.');
  }

  const message = typeof raw.message === 'string' ? raw.message.trim() : '';
  if (!message) {
    throw new TypeError('Static finding requires a non-empty "message" string.');
  }

  const line = normalizePositiveInt(raw.line);
  const rawEndLine = normalizePositiveInt(raw.endLine);
  const endLine = rawEndLine !== null && (line === null || rawEndLine >= line) ? rawEndLine : null;

  const column = normalizePositiveInt(raw.column);
  const endColumn = normalizePositiveInt(raw.endColumn);

  // Severity policy: accept only the application's canonical vocabulary ('low'|'medium'|'high').
  // Omitted/null/empty defaults to 'medium' (matching Review.js schema default).
  // Explicitly provided unsupported values throw TypeError instead of silently downgrading.
  let severity = 'medium';
  if (raw.severity !== undefined && raw.severity !== null && raw.severity !== '') {
    if (typeof raw.severity !== 'string') {
      throw new TypeError(`Unsupported severity value "${String(raw.severity)}". Expected one of: ${FINDING_SEVERITIES.join(', ')}.`);
    }
    const normalizedSeverity = raw.severity.trim().toLowerCase();
    if (!FINDING_SEVERITIES.includes(normalizedSeverity)) {
      throw new TypeError(`Unsupported severity value "${raw.severity}". Expected one of: ${FINDING_SEVERITIES.join(', ')}.`);
    }
    severity = normalizedSeverity;
  }

  const origin =
    typeof raw.origin === 'string' && FINDING_ORIGINS.includes(raw.origin.trim().toLowerCase())
      ? raw.origin.trim().toLowerCase()
      : 'static';

  const confidence =
    typeof raw.confidence === 'string' && FINDING_CONFIDENCES.includes(raw.confidence.trim().toLowerCase())
      ? raw.confidence.trim().toLowerCase()
      : 'medium';

  return {
    line,
    endLine,
    column,
    endColumn,
    ruleId: typeof raw.ruleId === 'string' ? raw.ruleId.trim() : '',
    message,
    severity,
    category: typeof raw.category === 'string' ? raw.category.trim().toLowerCase() : '',
    codeSnippet: typeof raw.codeSnippet === 'string' ? raw.codeSnippet : '',
    origin,
    confidence,
    verified: Boolean(raw.verified),
    sourceTool: typeof raw.sourceTool === 'string' && raw.sourceTool.trim()
      ? raw.sourceTool.trim()
      : (typeof sourceTool === 'string' ? sourceTool.trim() : ''),
  };
}

/**
 * Create a stateless analyzer registry.
 * Request-specific state (such as AbortSignals or timeouts) must be passed per
 * call via analyze(input, options) and is never stored in the registry.
 */
function createAnalyzerRegistry() {
  const analyzers = new Map();

  function register(analyzer) {
    const descriptor = validateAnalyzer(analyzer);
    const key = descriptor.name.toLowerCase();

    if (analyzers.has(key)) {
      throw new Error(`Analyzer "${descriptor.name}" is already registered.`);
    }

    analyzers.set(key, descriptor);
    return {
      name: descriptor.name,
      version: descriptor.version,
      supportedLanguages: [...descriptor.supportedLanguages],
    };
  }

  function get(name) {
    if (typeof name !== 'string' || !name.trim()) return null;
    return analyzers.get(name.trim().toLowerCase()) || null;
  }

  function getForLanguage(language) {
    if (typeof language !== 'string' || !language.trim()) return [];
    const target = language.trim().toLowerCase();
    const matches = [];
    for (const descriptor of analyzers.values()) {
      if (descriptor.supportedLanguages.includes('*') || descriptor.supportedLanguages.includes(target)) {
        matches.push(descriptor);
      }
    }
    return matches;
  }

  function listMetadata() {
    const list = [];
    for (const descriptor of analyzers.values()) {
      list.push({
        name: descriptor.name,
        version: descriptor.version,
        supportedLanguages: [...descriptor.supportedLanguages],
      });
    }
    return list;
  }

  return Object.freeze({
    register,
    get,
    getForLanguage,
    listMetadata,
  });
}

// Default empty shared registry instance for future Task 3.3+ analyzer registrations
const defaultRegistry = createAnalyzerRegistry();

module.exports = {
  FINDING_ORIGINS,
  FINDING_SEVERITIES,
  FINDING_CONFIDENCES,
  ANALYZER_STATUSES,
  validateAnalyzer,
  createStaticFinding,
  createAnalyzerRegistry,
  defaultRegistry,
};

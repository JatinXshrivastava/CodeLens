const path = require('path');
const { ESLint } = require('eslint');
const tsParser = require('@typescript-eslint/parser');
const tsPlugin = require('@typescript-eslint/eslint-plugin');
const { createStaticFinding, defaultRegistry } = require('./index');

const ANALYZER_NAME = 'eslint';
const SUPPORTED_LANGUAGES = Object.freeze(['javascript', 'typescript']);

// Fixed server-controlled working directory — never points to uploaded/GitHub directories
const SAFE_CWD = path.resolve(__dirname);

const SAFE_JS_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.jsx']);
const SAFE_TS_EXTENSIONS = new Set(['.ts', '.tsx']);
const MAX_SNIPPET_CHARS = 300;
const MAX_SNIPPET_LINES = 3;

// Explicit rule -> category mapping
const RULE_CATEGORY_MAP = Object.freeze({
  'no-eval': 'security',
  'no-implied-eval': 'security',
  'no-new-func': 'security',
  'no-async-promise-executor': 'bug',
  'no-unreachable': 'bug',
  'no-constant-condition': 'bug',
  eqeqeq: 'bug',
  'no-duplicate-imports': 'maintainability',
  'no-debugger': 'maintainability',
  'no-unused-vars': 'maintainability',
  '@typescript-eslint/no-unused-vars': 'maintainability',
  '@typescript-eslint/no-redeclare': 'bug',
});

// Rules mapped to 'high' severity when reported at ESLint error level (2)
const HIGH_SEVERITY_RULES = new Set([
  'no-eval',
  'no-implied-eval',
  'no-new-func',
  'no-async-promise-executor',
]);

// Shared baseline rules across JavaScript and TypeScript
const SHARED_RULES = Object.freeze({
  'no-eval': 'error',
  'no-implied-eval': 'error',
  'no-new-func': 'error',
  'no-async-promise-executor': 'error',
  'no-unreachable': 'error',
  'no-constant-condition': ['warn', { checkLoops: false }],
  eqeqeq: ['warn', 'always', { null: 'ignore' }],
  'no-duplicate-imports': 'warn',
  'no-debugger': 'warn',
});

// Stateless, server-owned flat ESLint configs (no tsconfig.json / no type-aware rules)
const JS_OVERRIDE_CONFIG = [
  {
    files: ['**/*.{js,mjs,cjs,jsx}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
    },
    rules: {
      ...SHARED_RULES,
      'no-unused-vars': 'warn',
    },
  },
];

const TS_OVERRIDE_CONFIG = [
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parser: tsParser,
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
    },
    plugins: {
      '@typescript-eslint': tsPlugin,
    },
    rules: {
      ...SHARED_RULES,
      // Disable core rules with known TypeScript false positives
      'no-unused-vars': 'off',
      'no-redeclare': 'off',
      'no-undef': 'off',
      '@typescript-eslint/no-unused-vars': 'warn',
      '@typescript-eslint/no-redeclare': 'warn',
    },
  },
];

// Reusable stateless ESLint instances — locked down with overrideConfigFile: true
// so repo/fixture eslint.config.js or .eslintrc.* files are NEVER discovered or executed.
const jsEslint = new ESLint({
  cwd: SAFE_CWD,
  overrideConfigFile: true,
  overrideConfig: JS_OVERRIDE_CONFIG,
  allowInlineConfig: false,
  fix: false,
  globInputPaths: false,
});

const tsEslint = new ESLint({
  cwd: SAFE_CWD,
  overrideConfigFile: true,
  overrideConfig: TS_OVERRIDE_CONFIG,
  allowInlineConfig: false,
  fix: false,
  globInputPaths: false,
});

function createAnalyzerError(message, code, statusCode = 400) {
  const err = new Error(message);
  err.category = code;
  err.statusCode = statusCode;
  return err;
}

function throwIfCancelledOrExpired(options) {
  if (options?.signal?.aborted) {
    throw createAnalyzerError('ESLint analysis was cancelled.', 'REQUEST_CANCELLED', 499);
  }
  if (typeof options?.deadlineAt === 'number' && Date.now() >= options.deadlineAt) {
    throw createAnalyzerError('ESLint analysis deadline exceeded.', 'TIMEOUT', 504);
  }
}

/**
 * Derive a safe virtual filePath confined strictly to SAFE_CWD.
 * User directory segments are discarded so filenames can never escape SAFE_CWD
 * or influence configuration discovery.
 */
function getSafeVirtualFilePath(filename, language) {
  const baseName = typeof filename === 'string' ? path.basename(filename.trim()) : '';
  const ext = path.extname(baseName).toLowerCase();

  if (language === 'typescript') {
    const safeExt = SAFE_TS_EXTENSIONS.has(ext) ? ext : '.ts';
    const virtualPath = path.join(SAFE_CWD, `input${safeExt}`);
    if (path.dirname(virtualPath) !== SAFE_CWD) {
      throw createAnalyzerError('Invalid virtual filename for ESLint.', 'INVALID_INPUT', 400);
    }
    return virtualPath;
  }

  const safeExt = SAFE_JS_EXTENSIONS.has(ext) ? ext : '.js';
  const virtualPath = path.join(SAFE_CWD, `input${safeExt}`);
  if (path.dirname(virtualPath) !== SAFE_CWD) {
    throw createAnalyzerError('Invalid virtual filename for ESLint.', 'INVALID_INPUT', 400);
  }
  return virtualPath;
}

/**
 * Map ESLint severity & rule metadata to CodeLens's canonical vocabulary ('low'|'medium'|'high').
 *
 * Policy:
 *  - Fatal syntax/parse errors -> 'high'
 *  - Explicit high-risk rules (no-eval, no-implied-eval, no-new-func, no-async-promise-executor) -> 'high'
 *  - Other ESLint errors (severity === 2, e.g. no-unreachable) -> 'medium'
 *  - ESLint warnings (severity === 1, e.g. no-unused-vars, no-debugger, eqeqeq) -> 'low'
 */
function mapSeverity(msg) {
  if (msg.fatal) return 'high';
  if (msg.severity === 2) {
    return msg.ruleId && HIGH_SEVERITY_RULES.has(msg.ruleId) ? 'high' : 'medium';
  }
  return 'low';
}

function mapCategory(msg) {
  if (msg.fatal) return 'syntax';
  if (msg.ruleId && RULE_CATEGORY_MAP[msg.ruleId]) {
    return RULE_CATEGORY_MAP[msg.ruleId];
  }
  return 'code-quality';
}

/**
 * Extract a grounded source snippet from the original code for the given line range.
 * Returns '' if line information is missing or out of bounds. Never fabricates code.
 */
function extractCodeSnippet(sourceLines, line, endLine) {
  if (!Number.isInteger(line) || line < 1 || line > sourceLines.length) {
    return '';
  }
  const safeEnd =
    Number.isInteger(endLine) && endLine >= line && endLine <= sourceLines.length
      ? Math.min(endLine, line + MAX_SNIPPET_LINES - 1)
      : line;

  const snippet = sourceLines.slice(line - 1, safeEnd).join('\n').trim();
  return snippet.length > MAX_SNIPPET_CHARS ? snippet.slice(0, MAX_SNIPPET_CHARS) : snippet;
}

/**
 * Convert a raw ESLint LintMessage into the canonical static finding format.
 */
function toCanonicalFinding(msg, sourceLines) {
  const line = Number.isInteger(msg.line) && msg.line >= 1 && msg.line <= sourceLines.length ? msg.line : null;
  const endLine =
    line !== null && Number.isInteger(msg.endLine) && msg.endLine >= line && msg.endLine <= sourceLines.length
      ? msg.endLine
      : null;
  const column = Number.isInteger(msg.column) && msg.column >= 1 ? msg.column : null;
  const endColumn = Number.isInteger(msg.endColumn) && msg.endColumn >= 1 ? msg.endColumn : null;
  const ruleId = msg.fatal ? 'parse-error' : (typeof msg.ruleId === 'string' ? msg.ruleId : '');
  const message = typeof msg.message === 'string' && msg.message.trim()
    ? msg.message.trim()
    : (msg.fatal ? 'Syntax error while parsing source code.' : 'ESLint reported an issue.');

  return createStaticFinding(
    {
      line,
      endLine,
      column,
      endColumn,
      ruleId,
      message,
      severity: mapSeverity(msg),
      category: mapCategory(msg),
      codeSnippet: extractCodeSnippet(sourceLines, line, endLine),
      origin: 'static',
      confidence: msg.fatal ? 'high' : 'medium',
      verified: false,
      sourceTool: ANALYZER_NAME,
    },
    ANALYZER_NAME
  );
}

/**
 * Analyze JavaScript or TypeScript source text using isolated in-process ESLint.
 *
 * Cancellation note:
 * ESLint's programmatic `lintText()` API does not accept an AbortSignal and cannot
 * be interrupted mid-execution once running. Cancellation and deadline checks are
 * performed immediately before and after `lintText()`.
 *
 * @param {{ code: string, filename?: string, language: string }} input
 * @param {{ signal?: AbortSignal, deadlineAt?: number, timeoutMs?: number }} [options]
 * @returns {Promise<Array<object>>}
 */
async function analyze(input, options = {}) {
  if (!input || typeof input !== 'object') {
    throw createAnalyzerError('Analyzer input must be an object containing code and language.', 'INVALID_INPUT', 400);
  }

  const { code, filename = '', language } = input;
  if (typeof code !== 'string') {
    throw createAnalyzerError('Source "code" must be a string.', 'INVALID_INPUT', 400);
  }
  if (typeof language !== 'string' || !language.trim()) {
    throw createAnalyzerError('Source "language" must be a non-empty string.', 'INVALID_INPUT', 400);
  }

  const normalizedLanguage = language.trim().toLowerCase();
  if (!SUPPORTED_LANGUAGES.includes(normalizedLanguage)) {
    throw createAnalyzerError(
      `ESLint analyzer does not support language "${language}". Supported: ${SUPPORTED_LANGUAGES.join(', ')}.`,
      'UNSUPPORTED_LANGUAGE',
      400
    );
  }

  const effectiveOptions = options && typeof options === 'object' ? { ...options } : {};
  if (typeof effectiveOptions.timeoutMs === 'number' && effectiveOptions.timeoutMs > 0 && effectiveOptions.deadlineAt === undefined) {
    effectiveOptions.deadlineAt = Date.now() + effectiveOptions.timeoutMs;
  }

  throwIfCancelledOrExpired(effectiveOptions);

  if (code.trim().length === 0) {
    return [];
  }

  const linter = normalizedLanguage === 'typescript' ? tsEslint : jsEslint;
  const virtualFilePath = getSafeVirtualFilePath(filename, normalizedLanguage);
  const sourceLines = code.split(/\r\n|\r|\n/);

  let results;
  try {
    results = await linter.lintText(code, { filePath: virtualFilePath });
  } catch (err) {
    throw createAnalyzerError(
      `ESLint internal error: ${err?.message || 'Unexpected failure.'}`,
      'ANALYZER_ERROR',
      500
    );
  }

  throwIfCancelledOrExpired(effectiveOptions);

  const findings = [];
  for (const fileResult of results || []) {
    for (const msg of fileResult.messages || []) {
      findings.push(toCanonicalFinding(msg, sourceLines));
    }
  }

  return findings;
}

const eslintAnalyzer = Object.freeze({
  name: ANALYZER_NAME,
  version: ESLint.version,
  supportedLanguages: SUPPORTED_LANGUAGES,
  analyze,
});

// Register once with the shared stateless registry (no circular imports)
if (!defaultRegistry.get(ANALYZER_NAME)) {
  defaultRegistry.register(eslintAnalyzer);
}

module.exports = {
  eslintAnalyzer,
  SUPPORTED_LANGUAGES,
  RULE_CATEGORY_MAP,
  HIGH_SEVERITY_RULES,
  mapSeverity,
  getSafeVirtualFilePath,
  extractCodeSnippet,
};

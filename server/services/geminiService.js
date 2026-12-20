const { GoogleGenerativeAI } = require('@google/generative-ai');

const MAX_CODE_LENGTH = 60000;
const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
const FALLBACK_GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-flash-lite-latest'];
const ATTEMPT_TIMEOUT_MS = 25000;  // Max per individual attempt
const OVERALL_DEADLINE_MS = 55000; // Hard total budget across attempts + backoff
const MAX_RETRIES = 1;             // At most 1 additional attempt for transient errors
const BACKOFF_BASE_MS = 400;
const BACKOFF_JITTER_MS = 300;
const MIN_RETRY_REMAINING_MS = 2000;

const VALID_SEVERITIES = new Set(['low', 'medium', 'high']);
const PLACEHOLDER_KEYS = new Set([
  'your_gemini_api_key_here',
  'your_google_gemini_api_key_here',
]);
const SAFETY_FINISH_REASONS = new Set([
  'SAFETY',
  'RECITATION',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'SPII',
]);

const SYSTEM_PROMPT = `You are an expert senior software engineer and code reviewer with 15+ years of experience. Your job is to provide thorough, actionable, and constructive code reviews.

Analyze the provided code for:
1. BUGS — Actual bugs, logical errors, security vulnerabilities (SQL injection, XSS, etc.), concurrency issues.
2. SUGGESTIONS — Actionable improvements for performance, architecture, naming, error handling.
3. IMPROVEMENTS — Readability enhancements, code simplification, refactoring opportunities.
4. SCORE — Rate 0–100 (90-100: Production-ready, 0-29: Poor quality).
5. SUMMARY — Brief 2-3 sentence overall assessment.

IMPORTANT: Return ONLY valid JSON. Strictly follow this schema:
{
  "bugs": [
    {"line": number, "description": "string", "severity": "low|medium|high"}
  ],
  "suggestions": [
    {"description": "string", "example": "string"}
  ],
  "improvements": [
    {"description": "string"}
  ],
  "score": number,
  "summary": "string"
}

If no bugs exist, return an empty bugs array. Same for suggestions and improvements.`;

// Reusable SDK client & model cache (stateless; no abort signals stored here)
let cachedApiKey = null;
let cachedClient = null;
const cachedModels = new Map();

function createServiceError(message, statusCode = 500, extra = {}) {
  const err = new Error(message);
  err.statusCode = statusCode;
  Object.assign(err, extra);
  return err;
}

/**
 * Emit a single structured, secret-free diagnostic log line.
 */
function logDiagnostic(level, fields) {
  const payload = {
    ts: new Date().toISOString(),
    component: 'geminiService',
    ...fields,
  };
  const line = JSON.stringify(payload);
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

/**
 * Lazily construct and reuse GoogleGenerativeAI client and model instances.
 * Safe across concurrent requests because no request state or signal is stored on them.
 */
function getGeminiModel({ modelName, jsonMode = true } = {}) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || PLACEHOLDER_KEYS.has(apiKey)) {
    throw createServiceError(
      'Gemini API key is not configured. Please add your GEMINI_API_KEY to server/.env and restart the server.',
      503,
      { category: 'CONFIG_ERROR' }
    );
  }

  if (apiKey !== cachedApiKey || !cachedClient) {
    cachedApiKey = apiKey;
    cachedClient = new GoogleGenerativeAI(apiKey);
    cachedModels.clear();
  }

  const resolvedModel = (modelName || process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL).trim();
  const cacheKey = `${resolvedModel}:${jsonMode ? 'json' : 'text'}`;

  if (!cachedModels.has(cacheKey)) {
    const config = { model: resolvedModel };
    if (jsonMode) {
      config.generationConfig = { responseMimeType: 'application/json' };
    }
    cachedModels.set(cacheKey, cachedClient.getGenerativeModel(config));
  }

  return { model: cachedModels.get(cacheKey), modelName: resolvedModel };
}

/**
 * Build ordered, deduplicated model candidate list starting with configured model.
 */
function getModelCandidates() {
  const primary = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  return [...new Set([primary, ...FALLBACK_GEMINI_MODELS])];
}

/**
 * Extract numeric Retry-After seconds from a provider error response if present.
 */
function extractRetryAfterSeconds(error) {
  const headerVal =
    error?.response?.headers?.['retry-after'] ??
    error?.response?.headers?.get?.('retry-after');
  if (headerVal === undefined || headerVal === null) return undefined;
  const parsed = Number(headerVal);
  if (Number.isFinite(parsed) && parsed > 0) return Math.ceil(parsed);
  const dateMs = Date.parse(String(headerVal));
  if (Number.isFinite(dateMs)) {
    const delta = Math.ceil((dateMs - Date.now()) / 1000);
    return delta > 0 ? delta : undefined;
  }
  return undefined;
}

/**
 * Execute a single Gemini generateContent call with genuine AbortController cancellation.
 * Uses @google/generative-ai's RequestOptions.signal so fetch() is aborted immediately on timeout
 * or caller cancellation, with no dangling internal SDK timeout timers.
 */
async function callGeminiWithAbort(model, prompt, { timeoutMs, callerSignal } = {}) {
  if (callerSignal?.aborted) {
    throw createServiceError('Analysis request was cancelled.', 499, { category: 'REQUEST_CANCELLED' });
  }

  const attemptController = new AbortController();
  let timedOut = false;

  const onCallerAbort = () => {
    attemptController.abort();
  };

  if (callerSignal) {
    callerSignal.addEventListener('abort', onCallerAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    attemptController.abort();
  }, Math.max(1, timeoutMs));

  try {
    return await model.generateContent(prompt, { signal: attemptController.signal });
  } catch (err) {
    if (callerSignal?.aborted) {
      throw createServiceError('Analysis request was cancelled.', 499, { category: 'REQUEST_CANCELLED' });
    }
    if (timedOut || (attemptController.signal.aborted && !callerSignal?.aborted)) {
      throw createServiceError('Gemini analysis timed out. Please try again.', 504, {
        category: 'TIMEOUT',
        code: 'GEMINI_TIMEOUT',
      });
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (callerSignal) {
      callerSignal.removeEventListener('abort', onCallerAbort);
    }
  }
}

/**
 * Abort-aware jittered exponential backoff delay.
 */
function sleepWithAbort(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      return reject(createServiceError('Analysis request was cancelled.', 499, { category: 'REQUEST_CANCELLED' }));
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(createServiceError('Analysis request was cancelled.', 499, { category: 'REQUEST_CANCELLED' }));
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

function computeBackoffMs(retryIndex) {
  const jitter = Math.floor(Math.random() * BACKOFF_JITTER_MS);
  return BACKOFF_BASE_MS * Math.pow(2, retryIndex) + jitter;
}

/**
 * Check whether an error indicates the model does not support JSON responseMimeType.
 */
function isJsonModeUnsupportedError(error) {
  const msg = String(error?.message || '').toLowerCase();
  return (
    msg.includes('response_mime_type') ||
    msg.includes('responsemimetype') ||
    (msg.includes('json') && msg.includes('not supported'))
  );
}

/**
 * Classify whether an error is a temporary provider failure safe to retry once.
 */
function isRetryableTransientError(error) {
  if (!error) return false;
  if (
    error.category === 'REQUEST_CANCELLED' ||
    error.category === 'INVALID_INPUT' ||
    error.category === 'CONFIG_ERROR' ||
    error.category === 'AUTH_ERROR' ||
    error.category === 'PERMISSION_ERROR' ||
    error.category === 'RATE_LIMIT' ||
    error.category === 'SAFETY_BLOCK' ||
    error.category === 'TRUNCATED_RESPONSE' ||
    error.category === 'MODEL_NOT_FOUND' ||
    error.category === 'PARSE_ERROR'
  ) {
    return false;
  }

  const status = error?.providerStatus ?? error?.status ?? error?.response?.status;
  const msg = String(error?.message || '').toLowerCase();

  if (status === 400 || status === 401 || status === 403 || status === 404 || status === 429) {
    return false;
  }

  return (
    error.category === 'TIMEOUT' ||
    error.category === 'PROVIDER_UNAVAILABLE' ||
    error.code === 'GEMINI_TIMEOUT' ||
    error.code === 'ETIMEDOUT' ||
    error.code === 'ECONNABORTED' ||
    error.code === 'ECONNRESET' ||
    status === 500 ||
    status === 503 ||
    status === 504 ||
    msg.includes('high demand') ||
    msg.includes('overloaded') ||
    msg.includes('temporarily unavailable')
  );
}

/**
 * Inspect Gemini response metadata BEFORE extracting text.
 * Explicitly distinguishes safety blocks, MAX_TOKENS truncation, and empty responses.
 */
function inspectGeminiResponse(response) {
  const blockReason = response?.promptFeedback?.blockReason || null;
  if (blockReason) {
    throw createServiceError(
      'The code could not be reviewed because it was blocked by AI safety filters.',
      422,
      { category: 'SAFETY_BLOCK', blockReason, finishReason: null }
    );
  }

  const candidates = Array.isArray(response?.candidates) ? response.candidates : [];
  if (candidates.length === 0) {
    throw createServiceError(
      'AI returned an empty response. Please try again.',
      502,
      { category: 'EMPTY_RESPONSE', blockReason: null, finishReason: null }
    );
  }

  const finishReason = candidates[0]?.finishReason || null;

  if (finishReason && SAFETY_FINISH_REASONS.has(finishReason)) {
    throw createServiceError(
      'The review response was blocked by AI safety filters.',
      422,
      { category: 'SAFETY_BLOCK', blockReason: null, finishReason }
    );
  }

  if (finishReason === 'MAX_TOKENS') {
    throw createServiceError(
      'AI review output was truncated before completion. Try analyzing a smaller code snippet.',
      502,
      { category: 'TRUNCATED_RESPONSE', blockReason: null, finishReason }
    );
  }

  let content = '';
  try {
    content = typeof response?.text === 'function' ? response.text() : '';
  } catch {
    throw createServiceError(
      'AI response could not be extracted. Please try again.',
      502,
      { category: 'EMPTY_RESPONSE', blockReason: null, finishReason }
    );
  }

  if (typeof content !== 'string' || !content.trim()) {
    throw createServiceError(
      'AI returned an empty response. Please try again.',
      502,
      { category: 'EMPTY_RESPONSE', blockReason: null, finishReason }
    );
  }

  return { content, finishReason, blockReason: null };
}

/**
 * Safely parse a JSON object out of a Gemini response string.
 */
function parseGeminiJson(rawContent) {
  if (typeof rawContent !== 'string' || !rawContent.trim()) {
    throw createServiceError('AI returned an empty response. Please try again.', 502, {
      category: 'EMPTY_RESPONSE',
    });
  }

  const trimmed = rawContent.trim();
  const candidates = [trimmed];

  // Candidate 2: strip markdown code fences
  if (trimmed.includes('```')) {
    const unfenced = trimmed
      .replace(/```json\s*/gi, '')
      .replace(/```/g, '')
      .trim();
    if (unfenced) candidates.push(unfenced);
  }

  // Candidate 3: extract outermost JSON object substring
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      // Try next extraction candidate
    }
  }

  throw createServiceError('AI returned an invalid review format. Please try again.', 502, {
    category: 'PARSE_ERROR',
  });
}

/**
 * Normalize and validate a parsed Gemini review against Review.js schema constraints.
 */
function normalizeReviewResult(parsedResult, totalLines) {
  const bugs = Array.isArray(parsedResult.bugs)
    ? parsedResult.bugs
        .slice(0, 20)
        .map((bug) => {
          if (!bug || typeof bug !== 'object') return null;
          const description = typeof bug.description === 'string' ? bug.description.trim() : '';
          if (!description) return null;

          let line = null;
          if (typeof bug.line === 'number' && Number.isInteger(bug.line) && bug.line >= 1 && bug.line <= totalLines) {
            line = bug.line;
          } else if (typeof bug.line === 'string' && /^\d+$/.test(bug.line.trim())) {
            const parsedLine = parseInt(bug.line.trim(), 10);
            if (parsedLine >= 1 && parsedLine <= totalLines) {
              line = parsedLine;
            }
          }

          const rawSeverity = typeof bug.severity === 'string' ? bug.severity.trim().toLowerCase() : '';
          const severity = VALID_SEVERITIES.has(rawSeverity) ? rawSeverity : 'medium';

          return { line, description, severity };
        })
        .filter(Boolean)
    : [];

  const suggestions = Array.isArray(parsedResult.suggestions)
    ? parsedResult.suggestions
        .slice(0, 15)
        .map((item) => {
          if (typeof item === 'string') {
            const description = item.trim();
            return description ? { description, example: '' } : null;
          }
          if (!item || typeof item !== 'object') return null;
          const description = typeof item.description === 'string' ? item.description.trim() : '';
          if (!description) return null;
          const example = typeof item.example === 'string' ? item.example.trim() : '';
          return { description, example };
        })
        .filter(Boolean)
    : [];

  const improvements = Array.isArray(parsedResult.improvements)
    ? parsedResult.improvements
        .slice(0, 15)
        .map((item) => {
          if (typeof item === 'string') {
            const description = item.trim();
            return description ? { description } : null;
          }
          if (!item || typeof item !== 'object') return null;
          const description = typeof item.description === 'string' ? item.description.trim() : '';
          if (!description) return null;
          return { description };
        })
        .filter(Boolean)
    : [];

  let score = 50;
  if (typeof parsedResult.score === 'number' && Number.isFinite(parsedResult.score)) {
    score = Math.min(100, Math.max(0, Math.round(parsedResult.score)));
  } else if (typeof parsedResult.score === 'string' && parsedResult.score.trim() !== '') {
    const parsedScore = Number(parsedResult.score.trim());
    if (Number.isFinite(parsedScore)) {
      score = Math.min(100, Math.max(0, Math.round(parsedScore)));
    }
  }

  const summary =
    typeof parsedResult.summary === 'string' && parsedResult.summary.trim()
      ? parsedResult.summary.trim()
      : 'Code analysis complete.';

  return { bugs, suggestions, improvements, score, summary };
}

/**
 * Translate Gemini SDK/network errors into classified, secret-free HTTP-aware errors.
 */
function mapGeminiError(error) {
  if (error?.statusCode && error?.category) return error;

  const status = error?.status || error?.response?.status;
  const msg = String(error?.message || '').toLowerCase();

  if (status === 401 || msg.includes('api_key_invalid') || msg.includes('invalid api key') || msg.includes('api key not valid')) {
    return createServiceError(
      'Gemini API key is invalid. Please verify GEMINI_API_KEY in server/.env.',
      503,
      { category: 'AUTH_ERROR', providerStatus: status || null }
    );
  }
  if (status === 403 || msg.includes('permission') || msg.includes('forbidden')) {
    return createServiceError(
      'Gemini API access was denied. Check API key permissions, billing, and regional availability.',
      503,
      { category: 'PERMISSION_ERROR', providerStatus: status || null }
    );
  }
  if (status === 429 || msg.includes('quota') || msg.includes('rate limit') || msg.includes('resource exhausted')) {
    const retryAfter = extractRetryAfterSeconds(error);
    return createServiceError(
      retryAfter
        ? `Gemini API rate limit or quota exceeded. Please try again in ${retryAfter} seconds.`
        : 'Gemini API rate limit or quota exceeded. Please try again later.',
      429,
      { category: 'RATE_LIMIT', providerStatus: status || 429, retryAfter }
    );
  }
  if (status === 404 || msg.includes('not found')) {
    return createServiceError(
      'Configured GEMINI_MODEL was not found or is unsupported. Please update GEMINI_MODEL in server/.env.',
      502,
      { category: 'MODEL_NOT_FOUND', providerStatus: status || 404 }
    );
  }
  if (status === 503 || status === 500 || msg.includes('high demand') || msg.includes('overloaded') || msg.includes('temporarily unavailable')) {
    return createServiceError(
      'Gemini AI is temporarily overloaded or unavailable. Please try again in a moment.',
      503,
      { category: 'PROVIDER_UNAVAILABLE', providerStatus: status || null }
    );
  }
  if (
    status === 504 ||
    error?.code === 'GEMINI_TIMEOUT' ||
    error?.code === 'ECONNABORTED' ||
    error?.code === 'ETIMEDOUT'
  ) {
    return createServiceError(
      'Gemini analysis timed out. Please try again.',
      504,
      { category: 'TIMEOUT', providerStatus: status || null }
    );
  }
  if (
    error?.code === 'ENOTFOUND' ||
    error?.code === 'ECONNREFUSED' ||
    error?.code === 'ECONNRESET' ||
    msg.includes('fetch failed') ||
    msg.includes('network')
  ) {
    return createServiceError(
      'Unable to reach Gemini service. Please try again.',
      503,
      { category: 'PROVIDER_UNAVAILABLE', providerStatus: status || null }
    );
  }

  return createServiceError(
    'Failed to analyze code with Gemini. Please try again.',
    502,
    { category: 'UNKNOWN_PROVIDER_ERROR', providerStatus: status || null }
  );
}

/**
 * Analyze code using Gemini and return structured, schema-safe review results.
 * @param {string} code - The source code to analyze
 * @param {string} language - Programming language
 * @param {string} filename - File name for context
 * @param {object} [context] - Optional request lifecycle & diagnostic metadata
 * @param {string} [context.requestId] - Unique request ID for structured logs
 * @param {string} [context.source] - Analysis source ('paste'|'upload'|'github')
 * @param {AbortSignal} [context.signal] - Optional caller abort signal
 * @param {number} [context.deadlineMs] - Optional override for overall analysis deadline
 * @param {number} [context.attemptTimeoutMs] - Optional override for per-attempt timeout
 */
async function analyzeCode(code, language = 'unknown', filename = 'unknown', context = {}) {
  const {
    requestId = 'standalone',
    source = 'unknown',
    signal: callerSignal,
    deadlineMs = OVERALL_DEADLINE_MS,
    attemptTimeoutMs = ATTEMPT_TIMEOUT_MS,
  } = context || {};

  if (typeof code !== 'string' || code.trim().length === 0) {
    throw createServiceError('Code content is required.', 400, { category: 'INVALID_INPUT' });
  }
  if (code.length > MAX_CODE_LENGTH) {
    throw createServiceError('Code is too long. Maximum 60,000 characters.', 400, { category: 'INVALID_INPUT' });
  }

  const totalLines = code.split(/\r\n|\r|\n/).length;
  const prompt = `${SYSTEM_PROMPT}\n\nPlease review the following ${language} code from file "${filename}" (${totalLines} lines):\n\n\`\`\`${language}\n${code}\n\`\`\``;
  const candidates = getModelCandidates();
  const maxAttempts = 1 + MAX_RETRIES;
  const overallDeadline = Date.now() + deadlineMs;

  let lastError = null;
  let attempt = 0;

  for (let i = 0; i < candidates.length && attempt < maxAttempts; i++) {
    const requestedModel = candidates[i];
    const remainingMs = overallDeadline - Date.now();
    if (remainingMs <= 0) {
      lastError = createServiceError('Gemini analysis timed out. Please try again.', 504, {
        category: 'TIMEOUT',
        code: 'OVERALL_DEADLINE',
      });
      break;
    }

    attempt += 1;
    const genStart = Date.now();
    let currentModel = requestedModel;
    let finishReason = null;
    let blockReason = null;

    try {
      const perAttemptTimeout = Math.min(attemptTimeoutMs, remainingMs);
      let sdkResult;
      try {
        const entry = getGeminiModel({ modelName: requestedModel, jsonMode: true });
        currentModel = entry.modelName;
        sdkResult = await callGeminiWithAbort(entry.model, prompt, {
          timeoutMs: perAttemptTimeout,
          callerSignal,
        });
      } catch (innerErr) {
        const remainingAfterJsonErr = overallDeadline - Date.now();
        if (isJsonModeUnsupportedError(innerErr) && remainingAfterJsonErr > MIN_RETRY_REMAINING_MS && !callerSignal?.aborted) {
          logDiagnostic('warn', {
            requestId,
            source,
            phase: 'gemini_generation',
            model: currentModel,
            attempt,
            durationMs: Date.now() - genStart,
            category: 'JSON_MODE_UNSUPPORTED',
            outcome: 'retry_text_mode',
          });
          const fallbackEntry = getGeminiModel({ modelName: requestedModel, jsonMode: false });
          currentModel = fallbackEntry.modelName;
          sdkResult = await callGeminiWithAbort(fallbackEntry.model, prompt, {
            timeoutMs: Math.min(attemptTimeoutMs, remainingAfterJsonErr),
            callerSignal,
          });
        } else {
          throw innerErr;
        }
      }

      const response = await sdkResult.response;
      const genDurationMs = Date.now() - genStart;
      const inspected = inspectGeminiResponse(response);
      finishReason = inspected.finishReason;
      blockReason = inspected.blockReason;

      logDiagnostic('info', {
        requestId,
        source,
        phase: 'gemini_generation',
        model: currentModel,
        attempt,
        durationMs: genDurationMs,
        providerStatus: 200,
        finishReason,
        blockReason,
        outcome: 'ok',
      });

      const parseStart = Date.now();
      const parsed = parseGeminiJson(inspected.content);
      const normalized = normalizeReviewResult(parsed, totalLines);
      logDiagnostic('info', {
        requestId,
        source,
        phase: 'response_parsing',
        model: currentModel,
        attempt,
        durationMs: Date.now() - parseStart,
        finishReason,
        outcome: 'ok',
      });

      return normalized;
    } catch (err) {
      const mapped = mapGeminiError(err);
      lastError = mapped;
      const phaseName =
        mapped.category === 'PARSE_ERROR' ? 'response_parsing' : 'gemini_generation';

      logDiagnostic(mapped.category === 'REQUEST_CANCELLED' ? 'warn' : 'error', {
        requestId,
        source,
        phase: phaseName,
        model: currentModel,
        attempt,
        durationMs: Date.now() - genStart,
        providerStatus: mapped.providerStatus ?? err?.status ?? err?.response?.status ?? null,
        finishReason: mapped.finishReason ?? finishReason,
        blockReason: mapped.blockReason ?? blockReason,
        category: mapped.category,
        outcome: 'error',
      });

      const canRetry =
        attempt < maxAttempts &&
        i + 1 < candidates.length &&
        !callerSignal?.aborted &&
        isRetryableTransientError(mapped);

      if (!canRetry) {
        throw mapped;
      }

      const backoffMs = computeBackoffMs(attempt - 1);
      const remainingForRetry = overallDeadline - Date.now() - backoffMs;
      if (remainingForRetry <= MIN_RETRY_REMAINING_MS) {
        throw createServiceError('Gemini analysis timed out. Please try again.', 504, {
          category: 'TIMEOUT',
          code: 'OVERALL_DEADLINE',
        });
      }

      logDiagnostic('warn', {
        requestId,
        source,
        phase: 'gemini_retry',
        model: currentModel,
        nextModel: candidates[i + 1],
        attempt,
        durationMs: backoffMs,
        category: mapped.category,
        outcome: 'backoff_wait',
      });

      await sleepWithAbort(backoffMs, callerSignal);
    }
  }

  throw lastError || createServiceError('Failed to analyze code with Gemini. Please try again.', 502, {
    category: 'UNKNOWN_PROVIDER_ERROR',
  });
}

module.exports = {
  analyzeCode,
  inspectGeminiResponse,
  parseGeminiJson,
  normalizeReviewResult,
  mapGeminiError,
  isRetryableTransientError,
  MAX_CODE_LENGTH,
  ATTEMPT_TIMEOUT_MS,
  OVERALL_DEADLINE_MS,
  MAX_RETRIES,
};

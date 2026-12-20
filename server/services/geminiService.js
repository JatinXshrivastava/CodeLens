const { GoogleGenerativeAI } = require('@google/generative-ai');

const MAX_CODE_LENGTH = 60000;
const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
const FALLBACK_GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-flash-lite-latest'];
const ATTEMPT_TIMEOUT_MS = 30000;
const VALID_SEVERITIES = new Set(['low', 'medium', 'high']);
const PLACEHOLDER_KEYS = new Set([
  'your_gemini_api_key_here',
  'your_google_gemini_api_key_here',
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

function createServiceError(message, statusCode = 500) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

/**
 * Lazily construct a Gemini model instance using current environment configuration.
 */
function getGeminiModel({ modelName, jsonMode = true } = {}) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || PLACEHOLDER_KEYS.has(apiKey)) {
    throw createServiceError(
      'Gemini API key is not configured. Please add your GEMINI_API_KEY to server/.env and restart the server.',
      503
    );
  }

  const resolvedModel = (modelName || process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL).trim();
  const genAI = new GoogleGenerativeAI(apiKey);
  const config = { model: resolvedModel };

  if (jsonMode) {
    config.generationConfig = { responseMimeType: 'application/json' };
  }

  return genAI.getGenerativeModel(config);
}

/**
 * Build ordered, deduplicated model candidate list starting with configured model.
 */
function getModelCandidates() {
  const primary = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  return [...new Set([primary, ...FALLBACK_GEMINI_MODELS])];
}

/**
 * Identify transient overload/availability/timeout errors eligible for fallback retry.
 */
function isTransientGeminiError(error) {
  const status = error?.status || error?.response?.status;
  const msg = String(error?.message || '').toLowerCase();
  return (
    status === 503 ||
    status === 504 ||
    status === 500 ||
    error?.code === 'GEMINI_TIMEOUT' ||
    error?.code === 'ETIMEDOUT' ||
    error?.code === 'ECONNABORTED' ||
    msg.includes('high demand') ||
    msg.includes('overloaded') ||
    msg.includes('temporarily unavailable')
  );
}

async function generateWithTimeout(model, prompt, timeoutMs = ATTEMPT_TIMEOUT_MS) {
  let timer;
  try {
    return await Promise.race([
      model.generateContent(prompt),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const timeoutErr = new Error('Gemini request timed out.');
          timeoutErr.code = 'GEMINI_TIMEOUT';
          reject(timeoutErr);
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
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
 * Safely parse a JSON object out of a Gemini response string.
 */
function parseGeminiJson(rawContent) {
  if (typeof rawContent !== 'string' || !rawContent.trim()) {
    throw createServiceError('AI returned an empty response. Please try again.', 502);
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

  throw createServiceError('AI returned an invalid review format. Please try again.', 502);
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
 * Translate Gemini SDK/network errors into clear HTTP-aware errors.
 */
function mapGeminiError(error) {
  if (error?.statusCode) return error;

  const status = error?.status || error?.response?.status;
  const msg = String(error?.message || '').toLowerCase();

  if (status === 401 || status === 403 || msg.includes('api key') || msg.includes('permission')) {
    return createServiceError(
      'Gemini API authentication failed. Please verify GEMINI_API_KEY in server/.env.',
      503
    );
  }
  if (status === 429 || msg.includes('quota') || msg.includes('rate limit') || msg.includes('resource exhausted')) {
    return createServiceError(
      'Gemini API rate limit or quota exceeded. Please try again later.',
      429
    );
  }
  if (status === 404 || msg.includes('not found')) {
    return createServiceError(
      'Configured GEMINI_MODEL was not found or is unsupported. Please update GEMINI_MODEL in server/.env.',
      502
    );
  }
  if (status === 503 || msg.includes('high demand') || msg.includes('overloaded') || msg.includes('unavailable')) {
    return createServiceError(
      'Gemini AI is temporarily overloaded or unavailable. Please try again in a moment.',
      503
    );
  }
  if (
    status === 504 ||
    error?.code === 'GEMINI_TIMEOUT' ||
    error?.code === 'ECONNABORTED' ||
    error?.code === 'ETIMEDOUT' ||
    error?.code === 'ENOTFOUND' ||
    msg.includes('fetch failed') ||
    msg.includes('network')
  ) {
    return createServiceError(
      'Gemini service is temporarily unavailable or timed out. Please try again.',
      503
    );
  }

  return createServiceError('Failed to analyze code with Gemini. Please try again.', 502);
}

/**
 * Analyze code using Gemini and return structured, schema-safe review results.
 * @param {string} code - The source code to analyze
 * @param {string} language - Programming language
 * @param {string} filename - File name for context
 * @returns {Promise<{bugs, suggestions, improvements, score, summary}>}
 */
async function analyzeCode(code, language = 'unknown', filename = 'unknown') {
  if (typeof code !== 'string' || code.trim().length === 0) {
    throw createServiceError('Code content is required.', 400);
  }
  if (code.length > MAX_CODE_LENGTH) {
    throw createServiceError('Code is too long. Maximum 60,000 characters.', 400);
  }

  const totalLines = code.split(/\r\n|\r|\n/).length;
  const prompt = `${SYSTEM_PROMPT}\n\nPlease review the following ${language} code from file "${filename}" (${totalLines} lines):\n\n\`\`\`${language}\n${code}\n\`\`\``;
  const candidates = getModelCandidates();
  let lastError;

  try {
    for (let i = 0; i < candidates.length; i++) {
      const modelName = candidates[i];
      try {
        let result;
        try {
          const model = getGeminiModel({ modelName, jsonMode: true });
          result = await generateWithTimeout(model, prompt);
        } catch (innerErr) {
          if (isJsonModeUnsupportedError(innerErr)) {
            const fallbackModel = getGeminiModel({ modelName, jsonMode: false });
            result = await generateWithTimeout(fallbackModel, prompt);
          } else {
            throw innerErr;
          }
        }

        const response = await result.response;
        const content = typeof response?.text === 'function' ? response.text() : '';
        const parsed = parseGeminiJson(content);
        return normalizeReviewResult(parsed, totalLines);
      } catch (err) {
        lastError = err;
        const hasFallback = i < candidates.length - 1;
        // Stop immediately on config/auth/validation/parse errors — only retry transient overload/timeouts
        if (hasFallback && isTransientGeminiError(err)) {
          console.warn(`Gemini model "${modelName}" returned transient error (${err?.status || err?.code || 'Error'}); falling back to "${candidates[i + 1]}".`);
          continue;
        }
        throw err;
      }
    }

    throw lastError || new Error('Gemini analysis failed.');
  } catch (error) {
    console.error('Gemini Analysis Error:', error?.status || error?.code || error?.name || 'Error');
    throw mapGeminiError(error);
  }
}

module.exports = {
  analyzeCode,
  parseGeminiJson,
  normalizeReviewResult,
  MAX_CODE_LENGTH,
};

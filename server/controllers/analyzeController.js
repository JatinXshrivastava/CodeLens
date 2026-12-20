const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { MAX_CODE_LENGTH } = require('../services/geminiService');
const { runAnalysis, runMultiFileAnalysis, validateAnalysisMode } = require('../services/analysisPipeline');
const {
  fetchRepoContents,
  fetchRepoFile,
  fetchRepoFilesBatch,
  parseGitHubUrl,
  parseRawGitHubUrl,
} = require('../services/githubService');
const { detectLanguage, getDefaultFilename } = require('../utils/languages');
const Review = require('../models/Review');

function logPhase(level, fields) {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    component: 'analyzeController',
    ...fields,
  });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

/**
 * Create a per-request AbortController tied solely to client disconnect on this response.
 * Uses res.on('close') with !res.writableEnded so request-body completion does not falsely abort.
 */
function createRequestAbortContext(res) {
  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  };
  res.on('close', onClose);
  return {
    signal: controller.signal,
    cleanup: () => res.off('close', onClose),
  };
}

function sendErrorResponse(res, err, fallbackMessage, requestMeta) {
  if (res.writableEnded || res.headersSent) return;

  if (err?.category === 'REQUEST_CANCELLED') {
    logPhase('warn', { ...requestMeta, phase: 'total_request', category: 'REQUEST_CANCELLED', outcome: 'cancelled' });
    return res.status(499).json({ message: 'Analysis request was cancelled.' });
  }

  const status = err?.statusCode || 500;
  if (status === 429 && err?.retryAfter) {
    res.set('Retry-After', String(err.retryAfter));
  }

  logPhase('error', {
    ...requestMeta,
    phase: 'total_request',
    providerStatus: err?.providerStatus ?? null,
    finishReason: err?.finishReason ?? null,
    blockReason: err?.blockReason ?? null,
    category: err?.category || (status >= 500 ? 'INTERNAL_ERROR' : 'CLIENT_ERROR'),
    outcome: 'error',
  });

  return res.status(status).json({ message: err?.message || fallbackMessage });
}

function isBinaryBuffer(buffer) {
  if (buffer.includes(0)) return true;
  const sampleLength = Math.min(buffer.length, 8192);
  let suspiciousCount = 0;
  for (let i = 0; i < sampleLength; i++) {
    const byte = buffer[i];
    // Flag ASCII control characters other than tab (9), LF (10), CR (13)
    if (byte < 32 && byte !== 9 && byte !== 10 && byte !== 13) {
      suspiciousCount++;
    }
  }
  return sampleLength > 0 && suspiciousCount / sampleLength > 0.1;
}

function cleanupTempFile(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch (_) {}
}

// ─── POST /api/analyze ────────────────────────────────────────────────────────
const analyzeFromText = async (req, res) => {
  const requestId = crypto.randomUUID();
  const source = 'paste';
  const reqStart = Date.now();
  const abortCtx = createRequestAbortContext(res);

  try {
    const valStart = Date.now();
    const { code, language, filename, mode } = req.body;
    const analysisMode = validateAnalysisMode(mode);

    if (typeof code !== 'string' || code.trim().length === 0) {
      return res.status(400).json({ message: 'Code content is required.' });
    }
    if (code.length > MAX_CODE_LENGTH) {
      return res.status(400).json({ message: 'Code is too long. Maximum 60,000 characters.' });
    }

    const rawFilename = typeof filename === 'string' ? path.basename(filename.trim()).trim() : '';
    const rawLanguage = typeof language === 'string' ? language.trim().toLowerCase() : '';
    const lang = rawLanguage || (rawFilename ? detectLanguage(rawFilename) : 'javascript');
    const safeFilename = rawFilename || getDefaultFilename(lang);

    logPhase('info', { requestId, source, mode: analysisMode, phase: 'input_validation', durationMs: Date.now() - valStart, outcome: 'ok' });

    const { result, analysisMeta } = await runAnalysis({
      code,
      language: lang,
      filename: safeFilename,
      mode: analysisMode,
      requestId,
      source,
      signal: abortCtx.signal,
    });

    if (abortCtx.signal.aborted) {
      return sendErrorResponse(
        res,
        { category: 'REQUEST_CANCELLED', statusCode: 499 },
        'Analysis request was cancelled.',
        { requestId, source, durationMs: Date.now() - reqStart }
      );
    }

    const persistedMeta = {
      ...analysisMeta,
      timings: {
        ...analysisMeta.timings,
        totalMs: Date.now() - reqStart,
      },
    };

    const dbStart = Date.now();
    let review;
    try {
      review = await Review.create({
        userId: req.user._id,
        filename: safeFilename,
        language: lang,
        originalCode: code,
        result,
        analysisMeta: persistedMeta,
        source,
      });
    } catch (dbErr) {
      logPhase('error', {
        requestId,
        source,
        phase: 'database_persistence',
        durationMs: Date.now() - dbStart,
        category: 'DATABASE_ERROR',
        outcome: 'error',
      });
      const wrapped = new Error('Failed to save review. Please try again.');
      wrapped.statusCode = 500;
      wrapped.category = 'DATABASE_ERROR';
      throw wrapped;
    }

    logPhase('info', { requestId, source, mode: analysisMode, phase: 'database_persistence', durationMs: Date.now() - dbStart, outcome: 'ok' });
    logPhase('info', { requestId, source, mode: analysisMode, phase: 'total_request', durationMs: Date.now() - reqStart, outcome: 'ok' });

    res.json({
      reviewId: review._id,
      filename: review.filename,
      language: lang,
      result,
      analysisMeta: persistedMeta,
      createdAt: review.createdAt,
    });
  } catch (err) {
    sendErrorResponse(res, err, 'Code analysis failed.', {
      requestId,
      source,
      durationMs: Date.now() - reqStart,
    });
  } finally {
    abortCtx.cleanup();
  }
};

// ─── POST /api/analyze/upload ─────────────────────────────────────────────────
const analyzeFromUpload = async (req, res) => {
  const requestId = crypto.randomUUID();
  const source = 'upload';
  const reqStart = Date.now();
  const tempPath = req.file?.path;
  const abortCtx = createRequestAbortContext(res);

  try {
    const valStart = Date.now();
    const analysisMode = validateAnalysisMode(req.body?.mode);
    if (!req.file) {
      return res.status(400).json({ message: 'No file was uploaded.' });
    }

    let buffer;
    try {
      buffer = fs.readFileSync(tempPath);
    } catch {
      return res.status(422).json({ message: 'Could not read the uploaded file. Ensure it is a plain-text source file.' });
    } finally {
      cleanupTempFile(tempPath);
    }

    if (buffer.length === 0) {
      return res.status(400).json({ message: 'Uploaded file is empty.' });
    }
    if (isBinaryBuffer(buffer)) {
      return res.status(400).json({ message: 'Binary files are not supported. Please upload a plain-text source code file.' });
    }

    const code = buffer.toString('utf-8');
    if (code.trim().length === 0) {
      return res.status(400).json({ message: 'Uploaded file contains no code to analyze.' });
    }
    if (code.length > MAX_CODE_LENGTH) {
      return res.status(400).json({ message: 'File is too large. Maximum 60,000 characters.' });
    }

    const filename = path.basename(req.file.originalname || 'uploaded-file');
    const language = detectLanguage(filename);

    logPhase('info', { requestId, source, mode: analysisMode, phase: 'input_validation', durationMs: Date.now() - valStart, outcome: 'ok' });

    const { result, analysisMeta } = await runAnalysis({
      code,
      language,
      filename,
      mode: analysisMode,
      requestId,
      source,
      signal: abortCtx.signal,
    });

    if (abortCtx.signal.aborted) {
      return sendErrorResponse(
        res,
        { category: 'REQUEST_CANCELLED', statusCode: 499 },
        'Analysis request was cancelled.',
        { requestId, source, durationMs: Date.now() - reqStart }
      );
    }

    const persistedMeta = {
      ...analysisMeta,
      timings: {
        ...analysisMeta.timings,
        totalMs: Date.now() - reqStart,
      },
    };

    const dbStart = Date.now();
    let review;
    try {
      review = await Review.create({
        userId: req.user._id,
        filename,
        language,
        originalCode: code,
        result,
        analysisMeta: persistedMeta,
        source,
      });
    } catch (dbErr) {
      logPhase('error', {
        requestId,
        source,
        phase: 'database_persistence',
        durationMs: Date.now() - dbStart,
        category: 'DATABASE_ERROR',
        outcome: 'error',
      });
      const wrapped = new Error('Failed to save review. Please try again.');
      wrapped.statusCode = 500;
      wrapped.category = 'DATABASE_ERROR';
      throw wrapped;
    }

    logPhase('info', { requestId, source, mode: analysisMode, phase: 'database_persistence', durationMs: Date.now() - dbStart, outcome: 'ok' });
    logPhase('info', { requestId, source, mode: analysisMode, phase: 'total_request', durationMs: Date.now() - reqStart, outcome: 'ok' });

    res.json({
      reviewId: review._id,
      filename,
      language,
      result,
      analysisMeta: persistedMeta,
      createdAt: review.createdAt,
    });
  } catch (err) {
    cleanupTempFile(tempPath);
    sendErrorResponse(res, err, 'File analysis failed.', {
      requestId,
      source,
      durationMs: Date.now() - reqStart,
    });
  } finally {
    abortCtx.cleanup();
  }
};

// ─── POST /api/analyze/github ─────────────────────────────────────────────────
const fetchGitHubFiles = async (req, res) => {
  try {
    const { url, path: filePath, branch } = req.body;
    if (typeof url !== 'string' || !url.trim()) {
      return res.status(400).json({ message: 'GitHub URL is required.' });
    }
    if (filePath !== undefined && typeof filePath !== 'string') {
      return res.status(400).json({ message: 'Invalid repository path.' });
    }

    const data = await fetchRepoContents(url, filePath, branch);
    res.json(data);
  } catch (err) {
    console.error('fetchGitHubFiles error:', err?.statusCode || err?.name || 'Error');
    const status = err.statusCode || 400;
    res.status(status).json({ message: err.message || 'Failed to access GitHub repository.' });
  }
};

// ─── POST /api/analyze/github/file ───────────────────────────────────────────
const analyzeGitHubFile = async (req, res) => {
  const requestId = crypto.randomUUID();
  const source = 'github';
  const reqStart = Date.now();
  const abortCtx = createRequestAbortContext(res);

  try {
    const valStart = Date.now();
    const { owner, repo, branch, path: filePath, filename, githubUrl, downloadUrl, mode } = req.body;
    const analysisMode = validateAnalysisMode(mode);

    let target;
    if (owner && repo && filePath) {
      target = { owner, repo, branch, path: filePath };
    } else if (githubUrl && filePath) {
      const parsedRepo = parseGitHubUrl(githubUrl);
      target = { owner: parsedRepo.owner, repo: parsedRepo.repo, branch, path: filePath };
    } else if (downloadUrl) {
      // Backward compatibility without ever fetching user-supplied URLs directly
      target = parseRawGitHubUrl(downloadUrl);
    } else {
      return res.status(400).json({ message: 'Repository owner, repo, and file path are required.' });
    }

    logPhase('info', { requestId, source, mode: analysisMode, phase: 'input_validation', durationMs: Date.now() - valStart, outcome: 'ok' });

    const ghStart = Date.now();
    const code = await fetchRepoFile(target);
    logPhase('info', { requestId, source, mode: analysisMode, phase: 'github_retrieval', durationMs: Date.now() - ghStart, outcome: 'ok' });

    if (abortCtx.signal.aborted) {
      return sendErrorResponse(
        res,
        { category: 'REQUEST_CANCELLED', statusCode: 499 },
        'Analysis request was cancelled.',
        { requestId, source, durationMs: Date.now() - reqStart }
      );
    }

    if (typeof code !== 'string' || code.trim().length === 0) {
      return res.status(400).json({ message: 'Could not read file content. File may be empty or binary.' });
    }
    if (code.length > MAX_CODE_LENGTH) {
      return res.status(400).json({ message: 'File too large for analysis. Max 60,000 characters.' });
    }

    const safeFilename = path.basename(filename || target.path);
    const language = detectLanguage(safeFilename);
    const { result, analysisMeta } = await runAnalysis({
      code,
      language,
      filename: safeFilename,
      mode: analysisMode,
      requestId,
      source,
      signal: abortCtx.signal,
    });

    if (abortCtx.signal.aborted) {
      return sendErrorResponse(
        res,
        { category: 'REQUEST_CANCELLED', statusCode: 499 },
        'Analysis request was cancelled.',
        { requestId, source, durationMs: Date.now() - reqStart }
      );
    }

    const persistedMeta = {
      ...analysisMeta,
      timings: {
        ...analysisMeta.timings,
        totalMs: Date.now() - reqStart,
      },
    };

    const safeGithubUrl = `https://github.com/${target.owner}/${target.repo}`;
    const dbStart = Date.now();
    let review;
    try {
      review = await Review.create({
        userId: req.user._id,
        filename: safeFilename,
        language,
        originalCode: code,
        result,
        analysisMeta: persistedMeta,
        source,
        githubUrl: safeGithubUrl,
      });
    } catch (dbErr) {
      logPhase('error', {
        requestId,
        source,
        phase: 'database_persistence',
        durationMs: Date.now() - dbStart,
        category: 'DATABASE_ERROR',
        outcome: 'error',
      });
      const wrapped = new Error('Failed to save review. Please try again.');
      wrapped.statusCode = 500;
      wrapped.category = 'DATABASE_ERROR';
      throw wrapped;
    }

    logPhase('info', { requestId, source, mode: analysisMode, phase: 'database_persistence', durationMs: Date.now() - dbStart, outcome: 'ok' });
    logPhase('info', { requestId, source, mode: analysisMode, phase: 'total_request', durationMs: Date.now() - reqStart, outcome: 'ok' });

    res.json({
      reviewId: review._id,
      filename: safeFilename,
      language,
      path: target.path,
      branch: target.branch || null,
      result,
      analysisMeta: persistedMeta,
      code,
      createdAt: review.createdAt,
    });
  } catch (err) {
    sendErrorResponse(res, err, 'GitHub file analysis failed.', {
      requestId,
      source,
      durationMs: Date.now() - reqStart,
    });
  } finally {
    abortCtx.cleanup();
  }
};

// ─── POST /api/analyze/github/batch ──────────────────────────────────────────
const analyzeGitHubBatch = async (req, res) => {
  const requestId = crypto.randomUUID();
  const source = 'github';
  const reqStart = Date.now();
  const abortCtx = createRequestAbortContext(res);

  try {
    const valStart = Date.now();
    const { owner, repo, branch, paths, mode } = req.body || {};
    const analysisMode = validateAnalysisMode(mode);

    if (!owner || !repo || !Array.isArray(paths) || paths.length === 0) {
      return res.status(400).json({ message: 'Repository owner, repo, and non-empty paths array are required.' });
    }

    logPhase('info', { requestId, source, mode: analysisMode, phase: 'input_validation', durationMs: Date.now() - valStart, outcome: 'ok' });

    const ghStart = Date.now();
    const batch = await fetchRepoFilesBatch(
      { owner, repo, branch, paths },
      { signal: abortCtx.signal }
    );
    logPhase('info', { requestId, source, mode: analysisMode, phase: 'github_batch_retrieval', durationMs: Date.now() - ghStart, outcome: 'ok' });

    if (abortCtx.signal.aborted) {
      return sendErrorResponse(
        res,
        { category: 'REQUEST_CANCELLED', statusCode: 499 },
        'Analysis request was cancelled.',
        { requestId, source, durationMs: Date.now() - reqStart }
      );
    }

    const okFiles = batch.files.filter((f) => f.status === 'ok' && typeof f.code === 'string' && f.code.trim().length > 0);
    const nonOkSummaries = batch.files
      .filter((f) => !(f.status === 'ok' && typeof f.code === 'string' && f.code.trim().length > 0))
      .map((f) => ({
        path: f.path,
        language: f.language || 'plaintext',
        charCount: f.charCount || 0,
        status: f.status === 'skipped' ? 'skipped' : 'failed',
        errorCode: f.errorCode || 'FETCH_ERROR',
        score: null,
      }));

    if (okFiles.length === 0) {
      return res.status(400).json({ message: 'No readable source files could be retrieved for batch analysis.' });
    }

    const multiOut = await runMultiFileAnalysis({
      files: okFiles,
      mode: analysisMode,
      requestId,
      source,
      signal: abortCtx.signal,
    });

    if (abortCtx.signal.aborted) {
      return sendErrorResponse(
        res,
        { category: 'REQUEST_CANCELLED', statusCode: 499 },
        'Analysis request was cancelled.',
        { requestId, source, durationMs: Date.now() - reqStart }
      );
    }

    const allFileSummaries = [...multiOut.files, ...nonOkSummaries].sort((a, b) => a.path.localeCompare(b.path));
    const persistedMeta = {
      ...multiOut.analysisMeta,
      timings: {
        ...multiOut.analysisMeta.timings,
        totalMs: Date.now() - reqStart,
      },
    };
    const safeGithubUrl = `https://github.com/${batch.owner}/${batch.repo}`;
    const summaryLabel = `${batch.owner}/${batch.repo} (${allFileSummaries.length} files)`;
    const manifestCode = allFileSummaries.map((f) => `// ${f.path} [${f.status}]`).join('\n');

    const dbStart = Date.now();
    let review;
    try {
      review = await Review.create({
        userId: req.user._id,
        filename: summaryLabel,
        language: okFiles[0].language || 'javascript',
        originalCode: manifestCode,
        result: multiOut.result,
        analysisMeta: persistedMeta,
        analysisScope: 'multi',
        files: allFileSummaries,
        source,
        githubUrl: safeGithubUrl,
      });
    } catch {
      logPhase('error', {
        requestId,
        source,
        mode: analysisMode,
        phase: 'database_persistence',
        durationMs: Date.now() - dbStart,
        category: 'DATABASE_ERROR',
        outcome: 'error',
      });
      const wrapped = new Error('Failed to save review. Please try again.');
      wrapped.statusCode = 500;
      wrapped.category = 'DATABASE_ERROR';
      throw wrapped;
    }

    logPhase('info', { requestId, source, mode: analysisMode, phase: 'database_persistence', durationMs: Date.now() - dbStart, outcome: 'ok' });
    logPhase('info', { requestId, source, mode: analysisMode, phase: 'total_request', durationMs: Date.now() - reqStart, outcome: 'ok' });

    res.json({
      reviewId: review._id,
      owner: batch.owner,
      repo: batch.repo,
      branch: batch.branch || null,
      filename: review.filename,
      analysisScope: 'multi',
      files: allFileSummaries,
      result: multiOut.result,
      analysisMeta: persistedMeta,
      createdAt: review.createdAt,
    });
  } catch (err) {
    sendErrorResponse(res, err, 'GitHub batch analysis failed.', {
      requestId,
      source,
      durationMs: Date.now() - reqStart,
    });
  } finally {
    abortCtx.cleanup();
  }
};

module.exports = {
  analyzeFromText,
  analyzeFromUpload,
  fetchGitHubFiles,
  analyzeGitHubFile,
  analyzeGitHubBatch,
};

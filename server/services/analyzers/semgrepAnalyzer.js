const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { createStaticFinding, defaultRegistry } = require('./index');

const ANALYZER_NAME = 'semgrep';
const RULE_PACK_ID = 'codelens-curated-v1';
const RULE_PACK_PATH = path.join(__dirname, 'rules', 'semgrep-codelens.yml');

const DEFAULT_TIMEOUT_MS = 15000;
const VERSION_TIMEOUT_MS = 12000; // Allow WSL2 cold-start during explicit version probe
const MAX_STDOUT_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_STDERR_BYTES = 256 * 1024;      // 256 KB
const MAX_TARGET_BYTES = 1024 * 1024;     // 1 MB
const MAX_SNIPPET_CHARS = 300;
const MAX_SNIPPET_LINES = 3;

// Canonical languages genuinely covered by rules in rules/semgrep-codelens.yml
const LANGUAGE_EXTENSION_ALLOWLIST = Object.freeze({
  python: new Set(['.py']),
  java: new Set(['.java']),
  c: new Set(['.c', '.h']),
  cpp: new Set(['.cpp', '.cc', '.hpp', '.h']),
  go: new Set(['.go']),
  php: new Set(['.php']),
  ruby: new Set(['.rb']),
  csharp: new Set(['.cs']),
  javascript: new Set(['.js', '.mjs', '.cjs', '.jsx']),
  typescript: new Set(['.ts', '.tsx']),
});

const DEFAULT_EXTENSION_BY_LANGUAGE = Object.freeze({
  python: '.py',
  java: '.java',
  c: '.c',
  cpp: '.cpp',
  go: '.go',
  php: '.php',
  ruby: '.rb',
  csharp: '.cs',
  javascript: '.js',
  typescript: '.ts',
});

const SUPPORTED_LANGUAGES = Object.freeze(Object.keys(LANGUAGE_EXTENSION_ALLOWLIST));

// Load the server-owned rule pack once and compute its deterministic SHA-256 hash
let cachedRulePackContent = '';
let cachedRulePackHash = '';
try {
  const bytes = fs.readFileSync(RULE_PACK_PATH);
  cachedRulePackContent = bytes.toString('utf8');
  cachedRulePackHash = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 16);
} catch {
  cachedRulePackContent = '';
  cachedRulePackHash = '';
}

function createSemgrepError(message, category, statusCode = 500, extra = {}) {
  const err = new Error(message);
  err.category = category;
  err.statusCode = statusCode;
  Object.assign(err, extra);
  return err;
}

/**
 * Derive a safe, server-controlled filename confined strictly to tempDir.
 * User directory segments, null bytes, and arbitrary extensions are discarded.
 */
function getSafeTargetFilename(filename, language) {
  const allowedExts = LANGUAGE_EXTENSION_ALLOWLIST[language];
  const defaultExt = DEFAULT_EXTENSION_BY_LANGUAGE[language] || '.txt';
  if (!allowedExts || typeof filename !== 'string') {
    return `target${defaultExt}`;
  }
  const base = path.basename(filename.replace(/\0/g, '').trim());
  const ext = path.extname(base).toLowerCase();
  return `target${allowedExts.has(ext) ? ext : defaultExt}`;
}

/**
 * Build a minimal child-process environment stripped of backend secrets.
 */
function buildSafeEnv() {
  const env = {
    SEMGREP_SEND_METRICS: 'off',
    SEMGREP_ENABLE_VERSION_CHECK: '0',
    NO_COLOR: '1',
  };
  for (const key of ['PATH', 'Path', 'HOME', 'USERPROFILE', 'TEMP', 'TMP', 'TMPDIR', 'SystemRoot', 'LANG', 'LC_ALL']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return env;
}

/**
 * Verify a candidate file path resolves strictly inside expectedRoot without symlink escape.
 */
function assertContainedRealPath(candidatePath, expectedRootReal) {
  const resolved = fs.realpathSync(candidatePath);
  const rel = path.relative(expectedRootReal, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw createSemgrepError('Temporary path escaped isolation directory.', 'SECURITY_ERROR', 500);
  }
  const stat = fs.lstatSync(candidatePath);
  if (stat.isSymbolicLink()) {
    throw createSemgrepError('Symlinks are not permitted in Semgrep isolation directory.', 'SECURITY_ERROR', 500);
  }
}

/**
 * Convert a verified Windows drive path (e.g. C:\foo\bar) to a WSL2 DrvFS path (/mnt/c/foo/bar).
 * Safe for paths containing spaces because spawn() uses shell: false with argument arrays.
 */
function toWslDrvFsPath(winPath) {
  const match = String(winPath).match(/^([A-Za-z]):[\\/](.*)$/);
  if (!match) return null;
  return `/mnt/${match[1].toLowerCase()}/${match[2].replace(/\\/g, '/')}`;
}

/**
 * Resolve execution command & prefix arguments without using a shell.
 * Priority:
 *   1. Explicit SEMGREP_BIN override (e.g. pinned binary or test fixture)
 *   2. Native `semgrep` binary on PATH
 *   3. Optional WSL2 (`wsl -d <distro> -- semgrep`) ONLY when SEMGREP_USE_WSL=true
 */
function resolveExecutable(options = {}) {
  if (options.executable && typeof options.executable === 'string') {
    const prefixArgs = Array.isArray(options.executableArgs) ? options.executableArgs.map(String) : [];
    return { command: options.executable, prefixArgs, mode: 'custom' };
  }

  const envBin = process.env.SEMGREP_BIN?.trim();
  if (envBin) {
    return { command: envBin, prefixArgs: [], mode: 'env' };
  }

  if (process.env.SEMGREP_USE_WSL === 'true' && process.platform === 'win32') {
    const distro = (process.env.SEMGREP_WSL_DISTRO || 'Ubuntu').trim();
    const wslBin = (process.env.SEMGREP_WSL_BIN || 'semgrep').trim();
    const safeDistro = /^[A-Za-z0-9._-]+$/.test(distro);
    const safeWslBin = /^[A-Za-z0-9._/-]+$/.test(wslBin) && !wslBin.includes('..');
    if (safeDistro && safeWslBin) {
      return { command: 'wsl.exe', prefixArgs: ['-d', distro, '--', wslBin], mode: 'wsl' };
    }
  }

  return { command: 'semgrep', prefixArgs: [], mode: 'native' };
}

/**
 * Terminate a child process cleanly on timeout, abort, or output overflow.
 */
function killChildProcess(child) {
  if (!child || child.killed) return;
  try {
    child.kill('SIGKILL');
  } catch {
    // ignore if already exited
  }
}

/**
 * Wait briefly for a killed child process to actually release OS handles (especially cwd on Windows).
 */
function killAndWait(child, maxWaitMs = 500) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null || child.signalCode !== null) {
      return resolve();
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, maxWaitMs);
    child.once('close', finish);
    killChildProcess(child);
  });
}

function cleanupTempDir(dirPath) {
  if (!dirPath) return;
  try {
    fs.rmSync(dirPath, {
      recursive: true,
      force: true,
      maxRetries: 15,
      retryDelay: 100,
    });
  } catch {
    // Fallback for transient DrvFS/Windows file-handle delays
    try {
      for (const entry of fs.readdirSync(dirPath)) {
        try {
          fs.unlinkSync(path.join(dirPath, entry));
        } catch {
          // ignore
        }
      }
      fs.rmdirSync(dirPath);
    } catch {
      // best-effort cleanup
    }
  }
}

/**
 * Execute a command using spawn() with argument arrays (NEVER shell: true).
 * Enforces strict timeout, AbortSignal termination, and stdout/stderr byte caps.
 */
function spawnBounded(command, args, { cwd, timeoutMs, signal, maxStdoutBytes = MAX_STDOUT_BYTES, maxStderrBytes = MAX_STDERR_BYTES, env = buildSafeEnv() }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      return reject(createSemgrepError('Semgrep analysis was cancelled.', 'REQUEST_CANCELLED', 499));
    }

    let settled = false;
    let stdoutBytes = 0;
    let stderrBytes = 0;
    const stdoutChunks = [];
    const stderrChunks = [];

    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      if (err) reject(err);
      else resolve(value);
    };

    const failWithKill = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      killAndWait(child).finally(() => reject(err));
    };

    let child;
    try {
      child = spawn(command, args, {
        cwd,
        env,
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      if (err?.code === 'ENOENT' || err?.code === 'EACCES') {
        return finish(createSemgrepError('Semgrep executable is unavailable in this environment.', 'ANALYZER_UNAVAILABLE', 503));
      }
      return finish(createSemgrepError('Failed to start Semgrep process.', 'ANALYZER_ERROR', 500));
    }

    const onAbort = () => {
      failWithKill(createSemgrepError('Semgrep analysis was cancelled.', 'REQUEST_CANCELLED', 499));
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const timer = setTimeout(() => {
      failWithKill(createSemgrepError('Semgrep analysis timed out.', 'TIMEOUT', 504));
    }, Math.max(1, timeoutMs));

    child.stdout.on('data', (chunk) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > maxStdoutBytes) {
        failWithKill(createSemgrepError('Semgrep output exceeded allowed size limit.', 'ANALYZER_ERROR', 502));
        return;
      }
      stdoutChunks.push(chunk);
    });

    child.stderr.on('data', (chunk) => {
      stderrBytes += chunk.length;
      if (stderrBytes > maxStderrBytes) {
        failWithKill(createSemgrepError('Semgrep diagnostic output exceeded allowed size limit.', 'ANALYZER_ERROR', 502));
        return;
      }
      stderrChunks.push(chunk);
    });

    child.on('error', (err) => {
      if (err?.code === 'ENOENT' || err?.code === 'EACCES') {
        failWithKill(createSemgrepError('Semgrep executable is unavailable in this environment.', 'ANALYZER_UNAVAILABLE', 503));
      } else {
        failWithKill(createSemgrepError('Semgrep process execution failed.', 'ANALYZER_ERROR', 500));
      }
    });

    child.on('close', (exitCode) => {
      finish(null, {
        exitCode,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderrLength: stderrBytes,
      });
    });
  });
}

function mapSemgrepSeverity(rawSeverity) {
  const s = typeof rawSeverity === 'string' ? rawSeverity.trim().toUpperCase() : '';
  if (s === 'ERROR' || s === 'HIGH' || s === 'CRITICAL') return 'high';
  if (s === 'INFO' || s === 'LOW') return 'low';
  return 'medium';
}

function mapSemgrepConfidence(rawConfidence) {
  const c = typeof rawConfidence === 'string' ? rawConfidence.trim().toUpperCase() : '';
  if (c === 'HIGH') return 'high';
  if (c === 'LOW') return 'low';
  return 'medium';
}

function mapSemgrepCategory(result) {
  const metaCat = typeof result?.extra?.metadata?.category === 'string'
    ? result.extra.metadata.category.trim().toLowerCase()
    : '';
  if (metaCat) return metaCat;
  const checkId = typeof result?.check_id === 'string' ? result.check_id.toLowerCase() : '';
  if (checkId.includes('.security.')) return 'security';
  if (checkId.includes('.bug.')) return 'bug';
  return 'code-quality';
}

function extractGroundedSnippet(sourceLines, line, endLine) {
  if (!Number.isInteger(line) || line < 1 || line > sourceLines.length) return '';
  const safeEnd =
    Number.isInteger(endLine) && endLine >= line && endLine <= sourceLines.length
      ? Math.min(endLine, line + MAX_SNIPPET_LINES - 1)
      : line;
  const text = sourceLines.slice(line - 1, safeEnd).join('\n').trim();
  return text.length > MAX_SNIPPET_CHARS ? text.slice(0, MAX_SNIPPET_CHARS) : text;
}

/**
 * Convert raw Semgrep JSON results into canonical static findings.
 * Always marks origin: 'static', sourceTool: 'semgrep', verified: false.
 */
function parseSemgrepOutput(stdout, originalCode) {
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw createSemgrepError('Semgrep returned invalid JSON output.', 'ANALYZER_ERROR', 502);
  }

  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.results)) {
    throw createSemgrepError('Semgrep returned an unexpected report structure.', 'ANALYZER_ERROR', 502);
  }

  const sourceLines = String(originalCode).split(/\r\n|\r|\n/);
  const findings = [];

  for (const item of parsed.results) {
    if (!item || typeof item !== 'object') continue;
    const rawLine = item?.start?.line;
    const line = Number.isInteger(rawLine) && rawLine >= 1 && rawLine <= sourceLines.length ? rawLine : null;
    const rawEndLine = item?.end?.line;
    const endLine =
      line !== null && Number.isInteger(rawEndLine) && rawEndLine >= line && rawEndLine <= sourceLines.length
        ? rawEndLine
        : null;
    const column = Number.isInteger(item?.start?.col) && item.start.col >= 1 ? item.start.col : null;
    const endColumn = Number.isInteger(item?.end?.col) && item.end.col >= 1 ? item.end.col : null;

    const rawRuleId = typeof item.check_id === 'string' ? item.check_id.trim() : '';
    // Semgrep prefixes check_id with the config parent directory when given an absolute path;
    // strip the random UUID temp directory prefix so rule IDs remain deterministic.
    const ruleId = rawRuleId.replace(/^codelens-semgrep-[A-Za-z0-9_-]+\./, '');
    const message =
      typeof item?.extra?.message === 'string' && item.extra.message.trim()
        ? item.extra.message.trim()
        : (ruleId ? `Semgrep rule match: ${ruleId}` : 'Semgrep reported a pattern match.');

    findings.push(
      createStaticFinding(
        {
          line,
          endLine,
          column,
          endColumn,
          ruleId,
          message,
          severity: mapSemgrepSeverity(item?.extra?.severity),
          category: mapSemgrepCategory(item),
          codeSnippet: extractGroundedSnippet(sourceLines, line, endLine),
          origin: 'static',
          confidence: mapSemgrepConfidence(item?.extra?.metadata?.confidence),
          verified: false,
          sourceTool: ANALYZER_NAME,
        },
        ANALYZER_NAME
      )
    );
  }

  return findings;
}

let cachedVersionKey = null;
let cachedDetectedVersion = null;

/**
 * Return the last truthfully probed Semgrep version for the currently resolved
 * executable, or 'unavailable' if never probed or unavailable.
 */
function getDetectedVersion(options = {}) {
  const { command, prefixArgs } = resolveExecutable(options);
  const key = `${command}::${prefixArgs.join(' ')}`;
  return cachedVersionKey === key && cachedDetectedVersion ? cachedDetectedVersion : 'unavailable';
}

/**
 * Probe Semgrep version safely without shell execution. Returns 'unavailable' when missing.
 */
async function probeSemgrepVersion(options = {}) {
  const { command, prefixArgs } = resolveExecutable(options);
  const key = `${command}::${prefixArgs.join(' ')}`;
  try {
    const res = await spawnBounded(command, [...prefixArgs, '--version'], {
      cwd: os.tmpdir(),
      timeoutMs: options.timeoutMs || VERSION_TIMEOUT_MS,
      signal: options.signal,
      maxStdoutBytes: 8192,
      maxStderrBytes: 8192,
    });
    if (res.exitCode !== 0) {
      cachedVersionKey = key;
      cachedDetectedVersion = 'unavailable';
      return 'unavailable';
    }
    const ver = res.stdout.trim().split(/\r?\n/)[0]?.trim() || '';
    const resolved = ver && ver.length <= 64 ? ver : 'unavailable';
    cachedVersionKey = key;
    cachedDetectedVersion = resolved;
    return resolved;
  } catch {
    cachedVersionKey = key;
    cachedDetectedVersion = 'unavailable';
    return 'unavailable';
  }
}

/**
 * Analyze untrusted source code using Semgrep in an isolated UUID temp directory.
 * Always cleans up temp files/directories in finally, even on timeout/error/abort.
 */
async function analyze(input, options = {}) {
  if (!input || typeof input !== 'object') {
    throw createSemgrepError('Analyzer input must be an object containing code and language.', 'INVALID_INPUT', 400);
  }

  const { code, filename = '', language } = input;
  if (typeof code !== 'string') {
    throw createSemgrepError('Source "code" must be a string.', 'INVALID_INPUT', 400);
  }
  if (typeof language !== 'string' || !language.trim()) {
    throw createSemgrepError('Source "language" must be a non-empty string.', 'INVALID_INPUT', 400);
  }

  const normalizedLang = language.trim().toLowerCase();
  if (!LANGUAGE_EXTENSION_ALLOWLIST[normalizedLang]) {
    throw createSemgrepError(
      `Semgrep analyzer does not support language "${language}". Supported: ${SUPPORTED_LANGUAGES.join(', ')}.`,
      'UNSUPPORTED_LANGUAGE',
      400
    );
  }

  if (options?.signal?.aborted) {
    throw createSemgrepError('Semgrep analysis was cancelled.', 'REQUEST_CANCELLED', 499);
  }

  if (!cachedRulePackContent || !cachedRulePackHash) {
    throw createSemgrepError('Server-owned Semgrep rule pack is missing or unreadable.', 'ANALYZER_UNAVAILABLE', 503);
  }

  if (code.trim().length === 0) {
    return [];
  }

  const byteLen = Buffer.byteLength(code, 'utf8');
  if (byteLen > MAX_TARGET_BYTES) {
    throw createSemgrepError('Source file exceeds Semgrep target size limit.', 'INVALID_INPUT', 400);
  }

  let timeoutMs = typeof options.timeoutMs === 'number' && options.timeoutMs > 0
    ? Math.min(options.timeoutMs, DEFAULT_TIMEOUT_MS)
    : DEFAULT_TIMEOUT_MS;
  if (typeof options.deadlineAt === 'number') {
    const remaining = options.deadlineAt - Date.now();
    if (remaining <= 0) {
      throw createSemgrepError('Semgrep analysis deadline exceeded.', 'TIMEOUT', 504);
    }
    timeoutMs = Math.min(timeoutMs, remaining);
  }

  const { command, prefixArgs, mode } = resolveExecutable(options);

  let tempDir = null;
  try {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codelens-semgrep-'));
    const tempDirReal = fs.realpathSync(tempDir);

    const safeSourceName = getSafeTargetFilename(filename, normalizedLang);
    const sourcePath = path.join(tempDirReal, safeSourceName);
    const configPath = path.join(tempDirReal, 'rules.yml');

    // Exclusive create flags prevent following pre-existing symlinks
    fs.writeFileSync(sourcePath, code, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    fs.writeFileSync(configPath, cachedRulePackContent, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    assertContainedRealPath(sourcePath, tempDirReal);
    assertContainedRealPath(configPath, tempDirReal);

    // When running inside WSL2, translate verified temp paths to /mnt/<drive>/... and
    // run with cwd=os.tmpdir() so WSL never holds a cwd lock on tempDirReal during cleanup.
    const isWslCommand = mode === 'wsl' || /^wsl(\.exe)?$/i.test(path.basename(command));
    const wslConfigPath = isWslCommand ? toWslDrvFsPath(configPath) : null;
    const wslTargetPath = isWslCommand ? toWslDrvFsPath(sourcePath) : null;
    if (isWslCommand && (!wslConfigPath || !wslTargetPath)) {
      throw createSemgrepError('Failed to translate temporary path for WSL2 Semgrep execution.', 'ANALYZER_ERROR', 500);
    }
    const argConfig = isWslCommand ? wslConfigPath : configPath;
    const argTarget = isWslCommand ? wslTargetPath : sourcePath;
    const spawnCwd = isWslCommand ? os.tmpdir() : tempDirReal;
    const perRuleTimeoutSec = Math.max(1, Math.floor(timeoutMs / 1000));

    const args = [
      ...prefixArgs,
      'scan',
      '--config', argConfig,
      '--json',
      '--no-git-ignore',
      '--metrics=off',
      '--disable-version-check',
      '--timeout', String(perRuleTimeoutSec),
      '--max-target-bytes', String(MAX_TARGET_BYTES),
      argTarget,
    ];

    const execResult = await spawnBounded(command, args, {
      cwd: spawnCwd,
      timeoutMs,
      signal: options.signal,
      maxStdoutBytes: options.maxStdoutBytes || MAX_STDOUT_BYTES,
      maxStderrBytes: options.maxStderrBytes || MAX_STDERR_BYTES,
    });

    if (options?.signal?.aborted) {
      throw createSemgrepError('Semgrep analysis was cancelled.', 'REQUEST_CANCELLED', 499);
    }

    // Semgrep exits 0 on clean/findings JSON scan (or 1 when --error is set).
    // Reject other non-zero exit codes cleanly without leaking raw stderr.
    if (execResult.exitCode !== 0 && execResult.exitCode !== 1) {
      throw createSemgrepError('Semgrep scan failed with a non-zero exit status.', 'ANALYZER_ERROR', 502);
    }

    if (!execResult.stdout.trim()) {
      throw createSemgrepError('Semgrep returned empty output.', 'ANALYZER_ERROR', 502);
    }

    return parseSemgrepOutput(execResult.stdout, code);
  } finally {
    cleanupTempDir(tempDir);
  }
}

const semgrepAnalyzer = Object.freeze({
  name: ANALYZER_NAME,
  version: 'unavailable',
  supportedLanguages: SUPPORTED_LANGUAGES,
  analyze,
});

// Register once with the shared stateless registry (no circular imports)
if (!defaultRegistry.get(ANALYZER_NAME)) {
  defaultRegistry.register(semgrepAnalyzer);
}

module.exports = {
  semgrepAnalyzer,
  RULE_PACK_ID,
  RULE_PACK_PATH,
  RULE_PACK_HASH: cachedRulePackHash,
  SUPPORTED_LANGUAGES,
  DEFAULT_TIMEOUT_MS,
  MAX_STDOUT_BYTES,
  MAX_STDERR_BYTES,
  getSafeTargetFilename,
  buildSafeEnv,
  parseSemgrepOutput,
  probeSemgrepVersion,
  getDetectedVersion,
  resolveExecutable,
};

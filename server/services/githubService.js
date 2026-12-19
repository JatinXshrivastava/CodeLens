const axios = require('axios');

const GITHUB_API = 'https://api.github.com';
const GITHUB_API_HOST = 'api.github.com';
const MAX_GITHUB_FILE_BYTES = 2 * 1024 * 1024; // 2 MB
const GITHUB_TIMEOUT_MS = 15000;

// Supported code file extensions for analysis
const CODE_EXTENSIONS = new Set([
  '.js', '.jsx', '.ts', '.tsx', '.py', '.java', '.cpp', '.c', '.h',
  '.cs', '.go', '.rb', '.php', '.swift', '.kt', '.rs', '.scala',
  '.vue', '.svelte', '.html', '.css', '.scss', '.sass', '.less',
  '.json', '.yaml', '.yml', '.sh', '.bash', '.sql', '.r', '.m',
  '.lua', '.dart', '.ex', '.exs', '.clj', '.hs', '.ml', '.fs',
]);

const LANGUAGE_MAP = {
  '.js': 'javascript', '.jsx': 'javascript', '.ts': 'typescript', '.tsx': 'typescript',
  '.py': 'python', '.java': 'java', '.cpp': 'cpp', '.c': 'c', '.h': 'c',
  '.cs': 'csharp', '.go': 'go', '.rb': 'ruby', '.php': 'php',
  '.swift': 'swift', '.kt': 'kotlin', '.rs': 'rust', '.scala': 'scala',
  '.vue': 'vue', '.html': 'html', '.css': 'css', '.scss': 'scss',
  '.json': 'json', '.yaml': 'yaml', '.yml': 'yaml', '.sh': 'bash',
  '.sql': 'sql', '.r': 'r', '.lua': 'lua', '.dart': 'dart',
};

const REPO_SEGMENT_RE = /^[a-zA-Z0-9._-]+$/;
const INVALID_BRANCH_RE = /[\s\x00-\x1f\x7f~^:?*[\\]/;

function createHttpError(message, statusCode = 400) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

/**
 * Validate a GitHub owner or repository name segment.
 */
function validateRepoSegment(value, label) {
  if (typeof value !== 'string') {
    throw createHttpError(`Invalid GitHub ${label}.`);
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 100 || trimmed === '.' || trimmed === '..' || !REPO_SEGMENT_RE.test(trimmed)) {
    throw createHttpError(`Invalid GitHub ${label}.`);
  }
  return trimmed;
}

/**
 * Validate and normalize a repository-relative file or directory path.
 */
function validateGitHubPath(filePath = '', { required = false } = {}) {
  if (typeof filePath !== 'string') {
    throw createHttpError('Invalid repository path.');
  }
  const trimmed = filePath.trim();
  if (!trimmed) {
    if (required) throw createHttpError('Repository file path is required.');
    return '';
  }
  if (trimmed.length > 500 || trimmed.includes('\0') || trimmed.includes('\\') || trimmed.startsWith('/')) {
    throw createHttpError('Invalid repository path.');
  }
  const segments = trimmed.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      throw createHttpError('Invalid repository path.');
    }
  }
  return segments.join('/');
}

/**
 * Validate an optional GitHub branch/ref name.
 */
function validateBranch(branch) {
  if (branch === undefined || branch === null || branch === '') return undefined;
  if (typeof branch !== 'string') {
    throw createHttpError('Invalid GitHub branch name.');
  }
  const trimmed = branch.trim();
  if (
    !trimmed ||
    trimmed.length > 255 ||
    trimmed.startsWith('/') ||
    trimmed.endsWith('/') ||
    trimmed.includes('..') ||
    trimmed.includes('//') ||
    trimmed.endsWith('.lock') ||
    INVALID_BRANCH_RE.test(trimmed)
  ) {
    throw createHttpError('Invalid GitHub branch name.');
  }
  return trimmed;
}

/**
 * Build trusted GitHub API request headers (only ever used with api.github.com).
 */
function getGitHubApiHeaders() {
  const headers = {
    Accept: 'application/vnd.github.v3+json',
    'User-Agent': 'AI-Code-Review-App/1.0',
  };
  if (process.env.GITHUB_TOKEN && process.env.GITHUB_TOKEN.trim()) {
    headers.Authorization = `token ${process.env.GITHUB_TOKEN.trim()}`;
  }
  return headers;
}

/**
 * Build and verify a trusted GitHub Contents API URL.
 */
function buildContentsApiUrl(owner, repo, filePath = '', branch) {
  const safeOwner = validateRepoSegment(owner, 'owner');
  const safeRepo = validateRepoSegment(repo, 'repository name');
  const safePath = validateGitHubPath(filePath);
  const safeBranch = validateBranch(branch);

  const encodedPath = safePath
    ? '/' + safePath.split('/').map((seg) => encodeURIComponent(seg)).join('/')
    : '';

  const apiUrl = new URL(
    `${GITHUB_API}/repos/${encodeURIComponent(safeOwner)}/${encodeURIComponent(safeRepo)}/contents${encodedPath}`
  );

  if (apiUrl.protocol !== 'https:' || apiUrl.hostname !== GITHUB_API_HOST) {
    throw createHttpError('Disallowed GitHub API target.', 400);
  }

  if (safeBranch) {
    apiUrl.searchParams.set('ref', safeBranch);
  }

  return { apiUrl: apiUrl.toString(), owner: safeOwner, repo: safeRepo, path: safePath, branch: safeBranch };
}

/**
 * Map GitHub API errors into safe, user-facing errors.
 */
function handleGitHubError(err, fallbackMessage) {
  if (err.statusCode) return err;
  const status = err.response?.status;
  if (status === 404) return createHttpError('GitHub repository or file not found.', 404);
  if (status === 401) return createHttpError('GitHub authentication failed. Check GITHUB_TOKEN in server/.env.', 401);
  if (status === 403) {
    const remaining = err.response?.headers?.['x-ratelimit-remaining'];
    if (remaining === '0') {
      return createHttpError('GitHub API rate limit exceeded. Add a GITHUB_TOKEN to server/.env or try again later.', 429);
    }
    return createHttpError('Access to this GitHub resource was forbidden.', 403);
  }
  if (err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT') {
    return createHttpError('GitHub API request timed out. Please try again.', 504);
  }
  return createHttpError(fallbackMessage, 502);
}

/**
 * Extract optional ref/branch from a trusted GitHub API item.url string.
 */
function extractBranchFromApiUrl(itemUrl) {
  if (typeof itemUrl !== 'string') return undefined;
  try {
    const parsed = new URL(itemUrl);
    if (parsed.protocol !== 'https:' || parsed.hostname !== GITHUB_API_HOST) return undefined;
    const ref = parsed.searchParams.get('ref');
    return ref ? validateBranch(ref) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Parse and validate a GitHub repository URL into { owner, repo }.
 * Strictly allows only HTTPS github.com URLs (no external hosts, no credentials).
 */
function parseGitHubUrl(url) {
  if (typeof url !== 'string' || !url.trim()) {
    throw createHttpError('GitHub URL is required.');
  }

  let parsed;
  try {
    parsed = new URL(url.trim());
  } catch {
    throw createHttpError('Invalid GitHub URL. Expected format: https://github.com/owner/repo');
  }

  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw createHttpError('Invalid GitHub URL. Only HTTPS github.com URLs are supported.');
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== 'github.com' && host !== 'www.github.com') {
    throw createHttpError('Invalid GitHub URL. Host must be github.com.');
  }

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length < 2) {
    throw createHttpError('Invalid GitHub URL. Expected format: https://github.com/owner/repo');
  }

  const owner = validateRepoSegment(segments[0], 'owner');
  const rawRepo = segments[1].replace(/\.git$/i, '');
  const repo = validateRepoSegment(rawRepo, 'repository name');

  return { owner, repo };
}

/**
 * Strictly parse a legacy raw.githubusercontent.com URL into validated repo coordinates.
 * Never fetches the URL directly — callers must request the file via api.github.com.
 */
function parseRawGitHubUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw createHttpError('Invalid GitHub file URL.');
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw createHttpError('Invalid GitHub file URL.');
  }

  if (
    parsed.protocol !== 'https:' ||
    parsed.hostname.toLowerCase() !== 'raw.githubusercontent.com' ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  ) {
    throw createHttpError('Unsupported file host or URL scheme. Only GitHub repository files are allowed.', 400);
  }

  const parts = parsed.pathname.split('/').filter(Boolean);
  if (parts.length < 4) {
    throw createHttpError('Invalid GitHub file URL format.', 400);
  }

  const safeDecode = (s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      throw createHttpError('Invalid URL encoding in GitHub file path.', 400);
    }
  };

  const owner = validateRepoSegment(safeDecode(parts[0]), 'owner');
  const repo = validateRepoSegment(safeDecode(parts[1]), 'repository name');
  const branch = validateBranch(safeDecode(parts[2]));
  const filePath = validateGitHubPath(parts.slice(3).map(safeDecode).join('/'), { required: true });

  return { owner, repo, branch, path: filePath };
}

/**
 * Fetch repository file listing via trusted api.github.com endpoint.
 */
async function fetchRepoContents(url, filePath = '', branch) {
  const { owner, repo } = parseGitHubUrl(url);
  const target = buildContentsApiUrl(owner, repo, filePath, branch);

  try {
    const response = await axios.get(target.apiUrl, {
      headers: getGitHubApiHeaders(),
      timeout: GITHUB_TIMEOUT_MS,
      maxRedirects: 0,
      maxContentLength: MAX_GITHUB_FILE_BYTES * 2,
    });

    const contents = Array.isArray(response.data) ? response.data : [response.data];

    const files = contents
      .filter((item) => {
        if (!item || typeof item !== 'object' || !item.name || !item.path) return false;
        if (item.type === 'dir') return true;
        if (item.type !== 'file') return false;
        const ext = item.name.includes('.') ? item.name.substring(item.name.lastIndexOf('.')).toLowerCase() : '';
        return CODE_EXTENSIONS.has(ext);
      })
      .map((item) => ({
        name: item.name,
        path: item.path,
        type: item.type,
        size: item.size || 0,
        owner: target.owner,
        repo: target.repo,
        branch: extractBranchFromApiUrl(item.url) || target.branch || null,
        language: detectLanguage(item.name),
      }));

    return { owner: target.owner, repo: target.repo, path: target.path, branch: target.branch || null, files };
  } catch (err) {
    throw handleGitHubError(err, 'Failed to access GitHub repository.');
  }
}

/**
 * Fetch a single file's UTF-8 content strictly via trusted api.github.com/repos/.../contents/...
 * Never follows redirects and never sends GITHUB_TOKEN to external hosts.
 */
async function fetchRepoFile({ owner, repo, path: filePath, branch }) {
  const safePath = validateGitHubPath(filePath, { required: true });
  const target = buildContentsApiUrl(owner, repo, safePath, branch);

  let response;
  try {
    response = await axios.get(target.apiUrl, {
      headers: getGitHubApiHeaders(),
      timeout: GITHUB_TIMEOUT_MS,
      maxRedirects: 0,
      maxContentLength: MAX_GITHUB_FILE_BYTES * 2,
    });
  } catch (err) {
    throw handleGitHubError(err, 'Failed to fetch file from GitHub.');
  }

  const data = response.data;
  if (!data || Array.isArray(data) || data.type !== 'file') {
    throw createHttpError('Selected GitHub path is not a regular file.', 400);
  }

  if (typeof data.size === 'number' && data.size > MAX_GITHUB_FILE_BYTES) {
    throw createHttpError('File is too large for analysis. Maximum size is 2 MB.', 400);
  }

  if (data.encoding !== 'base64' || typeof data.content !== 'string') {
    throw createHttpError('File content is unavailable or exceeds GitHub inline size limit.', 400);
  }

  const buffer = Buffer.from(data.content, 'base64');
  if (buffer.includes(0)) {
    throw createHttpError('Could not read file content. File appears to be binary.', 400);
  }

  return buffer.toString('utf-8');
}

/**
 * Detect programming language from file extension
 */
function detectLanguage(filename) {
  if (!filename || !filename.includes('.')) return 'plaintext';
  const ext = filename.substring(filename.lastIndexOf('.')).toLowerCase();
  return LANGUAGE_MAP[ext] || 'plaintext';
}

module.exports = {
  CODE_EXTENSIONS,
  fetchRepoContents,
  fetchRepoFile,
  detectLanguage,
  parseGitHubUrl,
  parseRawGitHubUrl,
  validateRepoSegment,
  validateGitHubPath,
  validateBranch,
};

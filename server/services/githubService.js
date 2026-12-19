const axios = require('axios');

const GITHUB_API = 'https://api.github.com';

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

/**
 * Build GitHub API request headers
 */
function getHeaders() {
  const headers = {
    Accept: 'application/vnd.github.v3+json',
    'User-Agent': 'AI-Code-Review-App/1.0',
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `token ${process.env.GITHUB_TOKEN}`;
  }
  return headers;
}

/**
 * Parse GitHub URL into owner and repo
 */
function parseGitHubUrl(url) {
  const cleanUrl = url.trim().replace(/\.git$/, '').replace(/\/$/, '');
  const match = cleanUrl.match(/github\.com[:/]([^/]+)\/([^/]+)/);
  if (!match) {
    throw new Error('Invalid GitHub URL. Expected format: https://github.com/owner/repo');
  }
  return { owner: match[1], repo: match[2] };
}

/**
 * Fetch repository file listing
 */
async function fetchRepoContents(url, filePath = '') {
  const { owner, repo } = parseGitHubUrl(url);
  const apiUrl = filePath
    ? `${GITHUB_API}/repos/${owner}/${repo}/contents/${filePath}`
    : `${GITHUB_API}/repos/${owner}/${repo}/contents`;

  const response = await axios.get(apiUrl, { headers: getHeaders() });
  const contents = Array.isArray(response.data) ? response.data : [response.data];

  const files = contents
    .filter((item) => {
      if (item.type === 'dir') return true;
      const ext = item.name.includes('.') ? item.name.substring(item.name.lastIndexOf('.')).toLowerCase() : '';
      return CODE_EXTENSIONS.has(ext);
    })
    .map((item) => ({
      name: item.name,
      path: item.path,
      type: item.type,
      size: item.size || 0,
      downloadUrl: item.download_url || null,
      language: detectLanguage(item.name),
    }));

  return { owner, repo, path: filePath, files };
}

/**
 * Fetch raw file content from GitHub
 */
async function fetchFileContent(downloadUrl) {
  const response = await axios.get(downloadUrl, { headers: getHeaders(), responseType: 'text' });
  return response.data;
}

/**
 * Detect programming language from file extension
 */
function detectLanguage(filename) {
  if (!filename || !filename.includes('.')) return 'plaintext';
  const ext = filename.substring(filename.lastIndexOf('.')).toLowerCase();
  return LANGUAGE_MAP[ext] || 'plaintext';
}

module.exports = { fetchRepoContents, fetchFileContent, detectLanguage, parseGitHubUrl };

const path = require('path');

const MAX_CODE_LENGTH = 60000;
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB

// Supported code extensions for GitHub repo browsing
const CODE_EXTENSIONS = new Set([
  '.js', '.jsx', '.ts', '.tsx', '.py', '.java', '.cpp', '.c', '.h',
  '.cs', '.go', '.rb', '.php', '.swift', '.kt', '.rs', '.scala',
  '.vue', '.svelte', '.html', '.css', '.scss', '.sass', '.less',
  '.json', '.yaml', '.yml', '.sh', '.bash', '.sql', '.r', '.m',
  '.lua', '.dart', '.ex', '.exs', '.clj', '.hs', '.ml', '.fs',
]);

// Supported extensions for direct file uploads (superset of CODE_EXTENSIONS)
const UPLOAD_EXTENSIONS = new Set([
  ...CODE_EXTENSIONS,
  '.mjs', '.cjs', '.hpp', '.cc', '.xml', '.toml', '.txt',
]);

// Single source of truth: file extension -> canonical language id
const EXTENSION_TO_LANGUAGE = {
  '.js': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.jsx': 'javascript',
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.py': 'python',
  '.java': 'java',
  '.c': 'c',
  '.h': 'c',
  '.cpp': 'cpp',
  '.cc': 'cpp',
  '.hpp': 'cpp',
  '.cs': 'csharp',
  '.go': 'go',
  '.rb': 'ruby',
  '.php': 'php',
  '.swift': 'swift',
  '.kt': 'kotlin',
  '.rs': 'rust',
  '.scala': 'scala',
  '.vue': 'vue',
  '.svelte': 'svelte',
  '.html': 'html',
  '.css': 'css',
  '.scss': 'scss',
  '.sass': 'sass',
  '.less': 'less',
  '.json': 'json',
  '.yaml': 'yaml',
  '.yml': 'yaml',
  '.xml': 'xml',
  '.toml': 'toml',
  '.sh': 'bash',
  '.bash': 'bash',
  '.sql': 'sql',
  '.r': 'r',
  '.m': 'objective-c',
  '.lua': 'lua',
  '.dart': 'dart',
  '.ex': 'elixir',
  '.exs': 'elixir',
  '.clj': 'clojure',
  '.hs': 'haskell',
  '.ml': 'ocaml',
  '.fs': 'fsharp',
  '.txt': 'plaintext',
};

// Canonical language id -> default file extension
const LANGUAGE_TO_EXTENSION = {
  javascript: '.js',
  typescript: '.ts',
  python: '.py',
  java: '.java',
  c: '.c',
  cpp: '.cpp',
  csharp: '.cs',
  go: '.go',
  ruby: '.rb',
  php: '.php',
  swift: '.swift',
  kotlin: '.kt',
  rust: '.rs',
  scala: '.scala',
  vue: '.vue',
  svelte: '.svelte',
  html: '.html',
  css: '.css',
  scss: '.scss',
  sass: '.sass',
  less: '.less',
  json: '.json',
  yaml: '.yaml',
  xml: '.xml',
  toml: '.toml',
  bash: '.sh',
  sql: '.sql',
  r: '.r',
  'objective-c': '.m',
  lua: '.lua',
  dart: '.dart',
  elixir: '.ex',
  clojure: '.clj',
  haskell: '.hs',
  ocaml: '.ml',
  fsharp: '.fs',
  plaintext: '.txt',
};

function detectLanguage(filename) {
  if (!filename || typeof filename !== 'string') return 'plaintext';
  const ext = path.extname(path.basename(filename)).toLowerCase();
  return EXTENSION_TO_LANGUAGE[ext] || 'plaintext';
}

function getDefaultExtension(language) {
  const key = typeof language === 'string' ? language.trim().toLowerCase() : '';
  return LANGUAGE_TO_EXTENSION[key] || '.txt';
}

function getDefaultFilename(language) {
  return `untitled${getDefaultExtension(language)}`;
}

module.exports = {
  MAX_CODE_LENGTH,
  MAX_UPLOAD_BYTES,
  CODE_EXTENSIONS,
  UPLOAD_EXTENSIONS,
  EXTENSION_TO_LANGUAGE,
  LANGUAGE_TO_EXTENSION,
  detectLanguage,
  getDefaultExtension,
  getDefaultFilename,
};

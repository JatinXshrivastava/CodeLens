export const MAX_CODE_LENGTH = 60000;
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB

// Canonical language id -> default file extension (kept in sync with server/utils/languages.js)
export const LANGUAGE_TO_EXTENSION = {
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

export const LANGUAGE_LABELS = {
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  python: 'Python',
  java: 'Java',
  c: 'C',
  cpp: 'C++',
  csharp: 'C#',
  go: 'Go',
  ruby: 'Ruby',
  php: 'PHP',
  swift: 'Swift',
  kotlin: 'Kotlin',
  rust: 'Rust',
  scala: 'Scala',
  vue: 'Vue',
  svelte: 'Svelte',
  html: 'HTML',
  css: 'CSS',
  scss: 'SCSS',
  sass: 'Sass',
  less: 'Less',
  json: 'JSON',
  yaml: 'YAML',
  xml: 'XML',
  toml: 'TOML',
  bash: 'Bash / Shell',
  sql: 'SQL',
  r: 'R',
  'objective-c': 'Objective-C',
  lua: 'Lua',
  dart: 'Dart',
  elixir: 'Elixir',
  clojure: 'Clojure',
  haskell: 'Haskell',
  ocaml: 'OCaml',
  fsharp: 'F#',
  plaintext: 'Plain Text',
};

// Languages exposed in the Paste editor dropdown
export const SUPPORTED_LANGUAGES = [
  'javascript',
  'typescript',
  'python',
  'java',
  'c',
  'cpp',
  'csharp',
  'go',
  'rust',
  'ruby',
  'php',
  'swift',
  'kotlin',
  'scala',
  'html',
  'css',
  'scss',
  'sql',
  'bash',
  'json',
  'yaml',
  'xml',
  'toml',
  'vue',
  'svelte',
  'r',
  'lua',
  'dart',
  'plaintext',
];

// File extension allowlist matching server/utils/languages.js UPLOAD_EXTENSIONS
export const ALLOWED_UPLOAD_EXTENSIONS = new Set([
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.py', '.java', '.cpp', '.cc', '.hpp',
  '.c', '.h', '.cs', '.go', '.rb', '.php', '.swift', '.kt', '.rs', '.scala',
  '.vue', '.svelte', '.html', '.css', '.scss', '.sass', '.less',
  '.json', '.yaml', '.yml', '.sh', '.bash', '.sql', '.r', '.m',
  '.lua', '.dart', '.ex', '.exs', '.clj', '.hs', '.ml', '.fs',
  '.xml', '.toml', '.txt',
]);

// Map canonical language ids to Monaco Editor language identifiers
const MONACO_LANGUAGE_MAP = {
  bash: 'shell',
  vue: 'html',
  svelte: 'html',
  sass: 'scss',
  toml: 'ini',
  elixir: 'plaintext',
  haskell: 'plaintext',
  ocaml: 'plaintext',
};

export function getDefaultExtension(language) {
  const key = typeof language === 'string' ? language.trim().toLowerCase() : '';
  return LANGUAGE_TO_EXTENSION[key] || '.txt';
}

export function getDefaultFilename(language) {
  return `untitled${getDefaultExtension(language)}`;
}

export function getLanguageLabel(language) {
  if (!language || typeof language !== 'string') return 'Plain Text';
  return LANGUAGE_LABELS[language.trim().toLowerCase()] || language;
}

export function getMonacoLanguage(language) {
  const key = typeof language === 'string' ? language.trim().toLowerCase() : '';
  if (!key) return 'plaintext';
  return MONACO_LANGUAGE_MAP[key] || (LANGUAGE_TO_EXTENSION[key] ? key : 'plaintext');
}

/**
 * Lightweight, deterministic repository context builder (Task 3.12B).
 *
 * Extracts import/export relationships for JavaScript, TypeScript, Python, and Java
 * purely via static text scanning (never executes repository code or configs).
 * Resolves references strictly against files present inside the selected batch and
 * produces bounded context snippets (max 4,000 chars per target file) with exact
 * source file paths and 1-based line ranges.
 */

const { builtinModules } = require('module');
const path = require('path');

const NODE_BUILTINS = new Set(
  builtinModules.flatMap((m) => (m.startsWith('node:') ? [m, m.slice(5)] : [m, `node:${m}`]))
);

// Conservative allowlist of unmistakable Python standard-library top-level modules.
// Anything outside this set that does not resolve within the batch is treated as
// potentially local / ambiguous rather than silently assumed external.
const PYTHON_KNOWN_STDLIB = new Set([
  'abc', 'argparse', 'array', 'ast', 'asyncio', 'base64', 'bisect', 'collections',
  'configparser', 'contextlib', 'copy', 'csv', 'dataclasses', 'datetime', 'decimal',
  'email', 'enum', 'errno', 'fnmatch', 'fractions', 'functools', 'glob', 'gzip',
  'hashlib', 'heapq', 'hmac', 'html', 'http', 'inspect', 'io', 'itertools', 'json',
  'logging', 'math', 'multiprocessing', 'os', 'pathlib', 'pickle', 'platform',
  'queue', 'random', 're', 'secrets', 'shutil', 'signal', 'socket', 'sqlite3',
  'ssl', 'stat', 'statistics', 'string', 'struct', 'subprocess', 'sys', 'tarfile',
  'tempfile', 'threading', 'time', 'traceback', 'typing', 'unittest', 'urllib',
  'uuid', 'warnings', 'weakref', 'xml', 'zipfile', 'zlib',
]);

const MAX_CONTEXT_CHARS_PER_FILE = 4000;
const MAX_SNIPPET_LINES = 8;
const MAX_SNIPPETS_PER_NEIGHBOR = 6;

const JS_TS_EXTS = ['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx'];

function normalizePosixPath(rawPath) {
  if (typeof rawPath !== 'string') return '';
  let clean = rawPath.trim().replace(/\\/g, '/').replace(/\/+/g, '/');
  while (clean.startsWith('./')) clean = clean.slice(2);
  return clean;
}

function resolveRelativePosix(fromFile, relativeSpec) {
  if (typeof relativeSpec !== 'string' || !relativeSpec.startsWith('.')) return null;
  const dir = path.posix.dirname(normalizePosixPath(fromFile));
  const joined = path.posix.normalize(path.posix.join(dir === '.' ? '' : dir, relativeSpec));
  if (!joined || joined.startsWith('..') || path.posix.isAbsolute(joined)) return null;
  return joined;
}

function splitLines(code) {
  if (typeof code !== 'string' || code.length === 0) return [];
  return code.replace(/\r\n|\r/g, '\n').split('\n');
}

function extractJsTsMetadata(lines) {
  const imports = [];
  const exports = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('*')) continue;

    // ES module import / re-export specifiers
    const esFromMatch = trimmed.match(/^(?:import|export)\b[^'"]*?\bfrom\s+['"]([^'"]+)['"]/);
    if (esFromMatch) {
      imports.push({ specifier: esFromMatch[1], line: lineNum });
    } else {
      const sideEffectImport = trimmed.match(/^import\s+['"]([^'"]+)['"]/);
      if (sideEffectImport) {
        imports.push({ specifier: sideEffectImport[1], line: lineNum });
      }
    }

    // CommonJS require()
    const reqRe = /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g;
    let reqMatch;
    while ((reqMatch = reqRe.exec(line)) !== null) {
      imports.push({ specifier: reqMatch[1], line: lineNum });
    }

    // Export declarations / signatures
    if (
      /^export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|var|interface|type|enum)\b/.test(trimmed) ||
      /^export\s*\{/.test(trimmed) ||
      /^module\.exports\b/.test(trimmed) ||
      /^exports\.[A-Za-z_$][A-Za-z0-9_$]*\s*=/.test(trimmed)
    ) {
      exports.push({
        line: lineNum,
        endLine: lineNum,
        text: trimmed.slice(0, 220),
      });
    }
  }

  return { imports, exports };
}

function extractPythonMetadata(lines) {
  const imports = [];
  const exports = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const fromMatch = trimmed.match(/^from\s+(\.*[A-Za-z0-9_.]*)\s+import\s+/);
    if (fromMatch && fromMatch[1]) {
      imports.push({ specifier: fromMatch[1], line: lineNum });
    } else {
      const impMatch = trimmed.match(/^import\s+([A-Za-z0-9_.]+)/);
      if (impMatch) {
        imports.push({ specifier: impMatch[1], line: lineNum });
      }
    }

    // Top-level public defs/classes
    if (!/^\s/.test(line)) {
      const defMatch = trimmed.match(/^(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
      const clsMatch = trimmed.match(/^class\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
      if ((defMatch && !defMatch[1].startsWith('_')) || (clsMatch && !clsMatch[1].startsWith('_'))) {
        exports.push({
          line: lineNum,
          endLine: lineNum,
          text: trimmed.slice(0, 220),
        });
      }
    }
  }

  return { imports, exports };
}

function extractJavaMetadata(lines) {
  const imports = [];
  const exports = [];
  let pkg = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('*')) continue;

    if (!pkg) {
      const pkgMatch = trimmed.match(/^package\s+([A-Za-z0-9_.]+)\s*;/);
      if (pkgMatch) pkg = pkgMatch[1];
    }

    const impMatch = trimmed.match(/^import\s+(?:static\s+)?([A-Za-z0-9_.*]+)\s*;/);
    if (impMatch) {
      imports.push({ specifier: impMatch[1], line: lineNum });
    }

    if (
      /^(?:public|protected)\s+(?:static\s+|final\s+|abstract\s+)*(?:class|interface|enum|record)\b/.test(trimmed) ||
      /^(?:public|protected)\s+(?:static\s+|final\s+|synchronized\s+)*[A-Za-z0-9_<>,[\]\s]+\s+[A-Za-z_][A-Za-z0-9_]*\s*\(/.test(trimmed)
    ) {
      exports.push({
        line: lineNum,
        endLine: lineNum,
        text: trimmed.slice(0, 220),
      });
    }
  }

  return { imports, exports, packageName: pkg };
}

function extractFileMetadata(file) {
  const lines = splitLines(file.code);
  const lang = typeof file.language === 'string' ? file.language.trim().toLowerCase() : '';
  try {
    if (lang === 'javascript' || lang === 'typescript') {
      return { ...extractJsTsMetadata(lines), lines };
    }
    if (lang === 'python') {
      return { ...extractPythonMetadata(lines), lines };
    }
    if (lang === 'java') {
      return { ...extractJavaMetadata(lines), lines };
    }
  } catch {
    // Malformed source must never crash context extraction
  }
  return { imports: [], exports: [], lines };
}

function resolveImportToBatchPath(sourceFile, specifier, batchPathsSet) {
  const lang = typeof sourceFile.language === 'string' ? sourceFile.language.trim().toLowerCase() : '';
  if (!specifier || typeof specifier !== 'string') return null;

  if (lang === 'javascript' || lang === 'typescript') {
    if (!specifier.startsWith('.')) return null; // skip external packages
    const base = resolveRelativePosix(sourceFile.path, specifier);
    if (!base) return null;
    if (batchPathsSet.has(base)) return base;
    for (const ext of JS_TS_EXTS) {
      if (batchPathsSet.has(`${base}${ext}`)) return `${base}${ext}`;
    }
    for (const ext of JS_TS_EXTS) {
      if (batchPathsSet.has(`${base}/index${ext}`)) return `${base}/index${ext}`;
    }
    return null;
  }

  if (lang === 'python') {
    // Relative Python import (e.g. .utils, ..helpers)
    if (specifier.startsWith('.')) {
      const dotMatch = specifier.match(/^(\.+)(.*)$/);
      if (!dotMatch) return null;
      const dots = dotMatch[1].length;
      const remainder = dotMatch[2].replace(/\./g, '/');
      let dir = path.posix.dirname(normalizePosixPath(sourceFile.path));
      for (let up = 1; up < dots; up++) {
        dir = path.posix.dirname(dir);
      }
      const base = path.posix.normalize(path.posix.join(dir === '.' ? '' : dir, remainder));
      if (!base || base.startsWith('..') || path.posix.isAbsolute(base)) return null;
      if (batchPathsSet.has(`${base}.py`)) return `${base}.py`;
      if (batchPathsSet.has(`${base}/__init__.py`)) return `${base}/__init__.py`;
      return null;
    }

    // Dotted in-batch module import (e.g. app.utils -> app/utils.py or utils.py)
    const modPath = specifier.replace(/\./g, '/');
    const candidates = [`${modPath}.py`, `${modPath}/__init__.py`];
    for (const c of candidates) {
      if (batchPathsSet.has(c)) return c;
    }
    // Match suffix against batch paths deterministically
    const sorted = [...batchPathsSet].sort();
    for (const p of sorted) {
      if (p.endsWith(`/${modPath}.py`) || p.endsWith(`/${modPath}/__init__.py`)) return p;
    }
    return null;
  }

  if (lang === 'java') {
    const clean = specifier.replace(/\.\*$/, '');
    const parts = clean.split('.');
    // Try full class path (com/example/Foo.java) and static-member parent (com/example/Foo.java)
    const candidateSuffixes = [`${parts.join('/')}.java`];
    if (parts.length > 1) {
      candidateSuffixes.push(`${parts.slice(0, -1).join('/')}.java`);
    }
    const sorted = [...batchPathsSet].sort();
    for (const suffix of candidateSuffixes) {
      for (const p of sorted) {
        if (p === suffix || p.endsWith(`/${suffix}`)) return p;
      }
    }
    return null;
  }

  return null;
}

/**
 * Build deterministic cross-file context for every valid file in a selected batch.
 * Never executes repository code or resolves references outside the batch.
 */
function buildRepositoryContext(files = [], options = {}) {
  const maxContextChars =
    typeof options.maxContextChars === 'number' && options.maxContextChars > 0
      ? Math.min(options.maxContextChars, MAX_CONTEXT_CHARS_PER_FILE)
      : MAX_CONTEXT_CHARS_PER_FILE;

  const validFiles = (Array.isArray(files) ? files : [])
    .filter((f) => f && typeof f.path === 'string' && typeof f.code === 'string')
    .map((f) => ({
      path: normalizePosixPath(f.path),
      language: typeof f.language === 'string' ? f.language.trim().toLowerCase() : 'plaintext',
      code: f.code,
    }))
    .filter((f) => f.path && !f.path.startsWith('..') && !path.posix.isAbsolute(f.path))
    .sort((a, b) => a.path.localeCompare(b.path));

  const batchPathsSet = new Set(validFiles.map((f) => f.path));
  const metaByPath = new Map();
  const importsByPath = new Map();
  const importersByPath = new Map();
  const unresolvedByPath = new Map();

  for (const file of validFiles) {
    metaByPath.set(file.path, extractFileMetadata(file));
    importsByPath.set(file.path, new Set());
    importersByPath.set(file.path, new Set());
    unresolvedByPath.set(file.path, []);
  }

  let resolvedEdges = 0;

  for (const file of validFiles) {
    const meta = metaByPath.get(file.path);
    const seenUnresolved = new Set();

    for (const imp of meta.imports) {
      const target = resolveImportToBatchPath(file, imp.specifier, batchPathsSet);
      if (!target) {
        if (!seenUnresolved.has(imp.specifier)) {
          seenUnresolved.add(imp.specifier);
          unresolvedByPath.get(file.path).push(imp.specifier);
        }
        continue;
      }
      if (target === file.path) continue; // ignore self-import
      if (!importsByPath.get(file.path).has(target)) {
        importsByPath.get(file.path).add(target);
        importersByPath.get(target).add(file.path);
        resolvedEdges++;
      }
    }
  }

  const contextsByFile = {};
  let truncatedFiles = 0;
  let totalContextChars = 0;

  for (const file of validFiles) {
    const directImports = [...importsByPath.get(file.path)].sort();
    const directImporters = [...importersByPath.get(file.path)].sort();
    const unresolvedImports = [...unresolvedByPath.get(file.path)].sort();

    // Direct 1-hop neighbors only (naturally cycle-safe even when A <-> B)
    const neighborEntries = [
      ...directImports.map((p) => ({ path: p, relationship: 'imports' })),
      ...directImporters
        .filter((p) => !importsByPath.get(file.path).has(p))
        .map((p) => ({ path: p, relationship: 'imported-by' })),
    ];

    const snippets = [];
    const textChunks = [];
    let usedChars = 0;
    let truncated = false;

    for (const neighbor of neighborEntries) {
      const nMeta = metaByPath.get(neighbor.path);
      if (!nMeta) continue;

      let candidateSnippets = nMeta.exports.slice(0, MAX_SNIPPETS_PER_NEIGHBOR);
      // Fallback: first non-empty lines if neighbor exports no matched declarations
      if (candidateSnippets.length === 0 && nMeta.lines.length > 0) {
        const previewEnd = Math.min(nMeta.lines.length, MAX_SNIPPET_LINES);
        candidateSnippets = [
          {
            line: 1,
            endLine: previewEnd,
            text: nMeta.lines.slice(0, previewEnd).join('\n').trim(),
          },
        ];
      }

      for (const sn of candidateSnippets) {
        if (!sn.text) continue;
        const header = `[${neighbor.relationship}] ${neighbor.path} (lines ${sn.line}-${sn.endLine}):`;
        const block = `${header}\n${sn.text}`;
        const separatorLen = textChunks.length > 0 ? 2 : 0;

        if (usedChars + separatorLen + block.length > maxContextChars) {
          const remaining = maxContextChars - usedChars - separatorLen;
          if (remaining > header.length + 24) {
            const clipped = `${block.slice(0, remaining - 14)} [truncated]`;
            textChunks.push(clipped);
            usedChars += separatorLen + clipped.length;
            snippets.push({
              filePath: neighbor.path,
              relationship: neighbor.relationship,
              line: sn.line,
              endLine: sn.endLine,
              text: sn.text.slice(0, Math.max(0, remaining - header.length - 16)),
              truncated: true,
            });
          }
          truncated = true;
          break;
        }

        textChunks.push(block);
        usedChars += separatorLen + block.length;
        snippets.push({
          filePath: neighbor.path,
          relationship: neighbor.relationship,
          line: sn.line,
          endLine: sn.endLine,
          text: sn.text,
          truncated: false,
        });
      }

      if (truncated) break;
    }

    const formattedText = textChunks.join('\n\n');
    if (truncated) truncatedFiles++;
    totalContextChars += formattedText.length;

    contextsByFile[file.path] = {
      filePath: file.path,
      charCount: formattedText.length,
      truncated,
      resolvedImports: directImports,
      importers: directImporters,
      unresolvedImports,
      snippets,
      text: formattedText,
    };
  }

  return {
    contextsByFile,
    graph: {
      files: validFiles.map((f) => f.path),
      edges: validFiles.flatMap((f) =>
        [...importsByPath.get(f.path)].sort().map((to) => ({ from: f.path, to }))
      ),
    },
    stats: {
      fileCount: validFiles.length,
      resolvedEdges,
      truncatedFiles,
      contextCharsTotal: totalContextChars,
      maxContextCharsPerFile: maxContextChars,
    },
  };
}

function hasBalancedStructure(code, lang) {
  let brace = 0;
  let paren = 0;
  let bracket = 0;
  let inBlockComment = false;
  let inLineComment = false;
  let quote = '';

  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    const next = code[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) quote = '';
      continue;
    }

    if (lang === 'python' && ch === '#') {
      inLineComment = true;
      continue;
    }
    if (lang !== 'python' && ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (lang !== 'python' && ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === '\'' || ch === '"' || (ch === '`' && (lang === 'javascript' || lang === 'typescript'))) {
      quote = ch;
      continue;
    }

    if (ch === '{') brace++;
    else if (ch === '}') brace--;
    else if (ch === '(') paren++;
    else if (ch === ')') paren--;
    else if (ch === '[') bracket++;
    else if (ch === ']') bracket--;

    if (brace < 0 || paren < 0 || bracket < 0) return false;
  }

  return !inBlockComment && !quote && brace === 0 && paren === 0 && bracket === 0;
}

function getJsPackageRoot(specifier) {
  if (typeof specifier !== 'string' || !specifier) return '';
  if (specifier.startsWith('@')) {
    const parts = specifier.split('/');
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : specifier;
  }
  return specifier.split('/')[0];
}

function extractSampleModuleMetadata(files) {
  const externalPackages = new Set();
  const localDeclaredPackages = new Set();
  let hasJsPathAliasConfig = false;
  const jsFileStems = new Set();

  for (const f of files || []) {
    const p = normalizePosixPath(f?.path || '');
    const base = path.posix.basename(p);
    const lang = typeof f?.language === 'string' ? f.language.trim().toLowerCase() : '';

    if (lang === 'javascript' || lang === 'typescript') {
      for (const ext of JS_TS_EXTS) {
        if (base.endsWith(ext)) {
          jsFileStems.add(base.slice(0, -ext.length));
          break;
        }
      }
    }

    if (base === 'package.json' && typeof f?.code === 'string') {
      try {
        const pkg = JSON.parse(f.code);
        for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
          const deps = pkg?.[field];
          if (!deps || typeof deps !== 'object' || Array.isArray(deps)) continue;
          for (const [name, versionSpec] of Object.entries(deps)) {
            if (typeof versionSpec === 'string' && /^(?:file|link|portal|workspace):/i.test(versionSpec.trim())) {
              localDeclaredPackages.add(name);
            } else {
              externalPackages.add(name);
            }
          }
        }
      } catch {
        // Malformed package.json cannot prove external status
      }
    }

    if ((base === 'tsconfig.json' || base === 'jsconfig.json') && typeof f?.code === 'string') {
      // Conservative text check (handles JSONC comments in tsconfig/jsconfig safely without executing anything)
      if (/"(?:paths|baseUrl)"\s*:/.test(f.code)) {
        hasJsPathAliasConfig = true;
      }
    }
  }

  return { externalPackages, localDeclaredPackages, hasJsPathAliasConfig, jsFileStems };
}

/**
 * Conservatively assess whether static regex-based dependency extraction can be
 * treated as complete for comparing path-renamed multi-file samples.
 * Never executes repository code and never pretends to perform full AST/module resolution.
 */
function analyzeFileDependencies(file, batchPathsSet, sampleContext = {}) {
  const code = typeof file?.code === 'string' ? file.code : '';
  const lang = typeof file?.language === 'string' ? file.language.trim().toLowerCase() : '';
  const meta = extractFileMetadata({ path: file?.path, language: lang, code });
  const incompleteReasons = new Set();
  const externalPackages = sampleContext.externalPackages instanceof Set ? sampleContext.externalPackages : new Set();
  const localDeclaredPackages = sampleContext.localDeclaredPackages instanceof Set ? sampleContext.localDeclaredPackages : new Set();
  const hasJsPathAliasConfig = Boolean(sampleContext.hasJsPathAliasConfig);
  const jsFileStems = sampleContext.jsFileStems instanceof Set ? sampleContext.jsFileStems : new Set();

  if (lang !== 'javascript' && lang !== 'typescript' && lang !== 'python' && lang !== 'java') {
    incompleteReasons.add('unsupported-graph-language');
    return { imports: meta.imports, resolved: [], complete: false, incompleteReasons: [...incompleteReasons] };
  }

  // Java classes can implicitly reference sibling classes in the same package with zero import statements
  if (lang === 'java') {
    incompleteReasons.add('java-implicit-package-coupling');
    if (meta.packageName) {
      const normPath = normalizePosixPath(file?.path || '');
      const dir = path.posix.dirname(normPath);
      const pkgDir = meta.packageName.replace(/\./g, '/');
      if (!dir || dir === '.' || (dir !== pkgDir && !dir.endsWith(`/${pkgDir}`))) {
        incompleteReasons.add('java-package-path-mismatch');
      }
    }
  }

  if (!hasBalancedStructure(code, lang)) {
    incompleteReasons.add('malformed-syntax');
  }

  const lines = meta.lines || splitLines(code);
  const resolved = [];

  // Track language-specific constructs that defeat lightweight line-by-line static extraction
  if (lang === 'javascript' || lang === 'typescript') {
    let braceDepth = 0;
    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('*')) continue;

      // Dynamic import(...) or computed/non-literal require(...)
      if (/\bimport\s*\(/.test(trimmed) || /\bcreateRequire\b/.test(trimmed)) {
        incompleteReasons.add('dynamic-import');
      }
      const reqCalls = trimmed.match(/\brequire\s*\([^)]*\)/g) || [];
      for (const call of reqCalls) {
        if (!/^\brequire\s*\(\s*['"][^'"]+['"]\s*\)$/.test(call)) {
          incompleteReasons.add('dynamic-import');
        } else if (braceDepth > 0 || /\b(?:if|else|try|catch|switch|case|\?|&&|\|\|)\b/.test(trimmed)) {
          incompleteReasons.add('conditional-import');
        }
      }
      // Bare/multi-line ES import/export ("} from './x'" or "import {")
      if (/\}\s*from\s*['"][^'"]+['"]/.test(trimmed) && !/^(?:import|export)\b/.test(trimmed)) {
        incompleteReasons.add('multiline-import');
      } else if (/^(?:import|export)\s*\{[^}]*$/.test(trimmed)) {
        incompleteReasons.add('multiline-import');
      }

      // Rough block depth tracking for conditional require() detection
      for (const ch of trimmed) {
        if (ch === '{') braceDepth++;
        else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
      }
    }

    for (const imp of meta.imports) {
      const spec = imp.specifier;
      const target = resolveImportToBatchPath(file, spec, batchPathsSet);
      if (target) {
        resolved.push({ specifier: spec, target });
        continue;
      }
      if (spec.startsWith('.')) {
        incompleteReasons.add('unresolved-relative-import');
        continue;
      }
      if (NODE_BUILTINS.has(spec)) {
        continue; // Confidently a Node.js built-in module
      }
      if (/^(?:@\/|~\/|#)/.test(spec)) {
        incompleteReasons.add('aliased-import');
        continue;
      }
      const pkgRoot = getJsPackageRoot(spec);
      if (localDeclaredPackages.has(pkgRoot)) {
        incompleteReasons.add('aliased-import');
        continue;
      }
      if (externalPackages.has(pkgRoot)) {
        continue; // Explicitly declared non-local dependency in sample package.json
      }
      if (spec.startsWith('@')) {
        // Without explicit package.json metadata, @scope/pkg and tsconfig alias @app/utils are indistinguishable
        incompleteReasons.add('ambiguous-scoped-import');
        continue;
      }
      if (hasJsPathAliasConfig || spec.includes('/') || jsFileStems.has(pkgRoot)) {
        incompleteReasons.add('aliased-import');
      }
      // Otherwise: single-segment bare unscoped package name (e.g., "express", "lodash") with no alias config
      // or matching sibling file stem — treated as ordinary external package.
    }
  } else if (lang === 'python') {
    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      if (/\b(?:importlib\.import_module|__import__)\s*\(/.test(trimmed)) {
        incompleteReasons.add('dynamic-import');
      }
      if (/^from\s+\S+\s+import\s+\*/.test(trimmed)) {
        incompleteReasons.add('wildcard-import');
      }
      if (/^from\s+\S+\s+import\s*\([^)]*$/.test(trimmed)) {
        incompleteReasons.add('multiline-import');
      }
      if (/^\s*(?:if|else|elif|try|except|def|class)\b/.test(lines[i])) {
        // Check inline conditional imports only when import appears on a following indented line
      } else if (/^\s+(?:from|import)\b/.test(lines[i])) {
        incompleteReasons.add('conditional-import');
      }
    }

    for (const imp of meta.imports) {
      const spec = imp.specifier;
      const target = resolveImportToBatchPath(file, spec, batchPathsSet);
      if (target) {
        resolved.push({ specifier: spec, target });
        continue;
      }
      if (spec.startsWith('.')) {
        incompleteReasons.add('unresolved-relative-import');
        continue;
      }
      const topMod = spec.split('.')[0];
      if (!PYTHON_KNOWN_STDLIB.has(topMod)) {
        incompleteReasons.add('ambiguous-python-import');
      }
    }
  } else if (lang === 'java') {
    for (const imp of meta.imports) {
      const spec = imp.specifier;
      if (spec.endsWith('.*')) {
        incompleteReasons.add('wildcard-import');
      }
      const target = resolveImportToBatchPath(file, spec, batchPathsSet);
      if (target) {
        resolved.push({ specifier: spec, target });
      }
    }
  }

  return {
    imports: meta.imports,
    resolved,
    complete: incompleteReasons.size === 0,
    incompleteReasons: [...incompleteReasons].sort(),
  };
}

module.exports = {
  MAX_CONTEXT_CHARS_PER_FILE,
  extractFileMetadata,
  resolveImportToBatchPath,
  extractSampleModuleMetadata,
  analyzeFileDependencies,
  buildRepositoryContext,
};

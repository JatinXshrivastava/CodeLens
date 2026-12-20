#!/usr/bin/env node
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { DATASET_SCHEMA_VERSION, validateDataset } = require('./datasetSchema');

const { extractSampleModuleMetadata, analyzeFileDependencies } = require('../services/repoContextBuilder');

const SEED_DATASET_PATH = path.resolve(__dirname, 'datasets', 'sample-curated-v1.json');
const NEAR_DUPLICATE_THRESHOLD = 0.8;
const GRAPH_SUPPORTED_LANGUAGES = new Set(['javascript', 'typescript', 'python', 'java']);

function createImportError(message) {
  const err = new Error(message);
  err.code = 'DATASET_IMPORT_ERROR';
  return err;
}

function normalizeCodeForHash(code) {
  return String(code || '').replace(/\r\n|\r/g, '\n').replace(/\s+/g, ' ').trim();
}

function codeHash(code) {
  return crypto.createHash('sha256').update(normalizeCodeForHash(code), 'utf8').digest('hex').slice(0, 16);
}

function buildTokenShingles(code, size = 3) {
  const tokens = normalizeCodeForHash(code).toLowerCase().match(/[a-z0-9_]+|[^\s\w]/g) || [];
  if (tokens.length === 0) return new Set();
  if (tokens.length < size) return new Set([tokens.join(' ')]);
  const shingles = new Set();
  for (let i = 0; i <= tokens.length - size; i++) {
    shingles.add(tokens.slice(i, i + size).join(' '));
  }
  return shingles;
}

function jaccardSimilarity(setA, setB) {
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

function isMultiFileSample(sample) {
  return Array.isArray(sample?.files) && sample.files.length > 0;
}

function getMultiFileDedupProfile(sample) {
  const files = sample.files.map((f) => ({
    path: String(f.path || ''),
    language: String(f.language || '').trim().toLowerCase(),
    code: String(f.code || ''),
    hash: codeHash(f.code),
  }));

  // 1. Path-exact signature (invariant to files[] array order)
  const exactPathEntries = files
    .map((f) => `${f.path}::${f.language}::${f.hash}`)
    .sort((a, b) => a.localeCompare(b));
  const exactPathHash = codeHash(exactPathEntries.join('\n---FILE---\n'));

  // 2. Content-multiset signature (invariant to paths and ordering; sensitive to add/remove/modify/language)
  const contentEntries = files
    .map((f) => `${f.language}::${f.hash}`)
    .sort((a, b) => a.localeCompare(b));
  const contentSig = codeHash(contentEntries.join('\n---FILE---\n'));

  // 3. Conservative dependency-completeness & content-to-content graph signature
  const allGraphSupported = files.every((f) => GRAPH_SUPPORTED_LANGUAGES.has(f.language));
  const byPath = new Map(files.map((f) => [f.path, f]));
  const batchPaths = new Set(files.map((f) => f.path));
  const edgeEntries = [];
  const incompleteReasons = new Set();

  // Duplicate (language, codeHash) inside the same sample creates an ambiguous graph mapping
  const uniqueContentKeys = new Set(contentEntries);
  if (uniqueContentKeys.size !== contentEntries.length) {
    incompleteReasons.add('duplicate-file-content');
  }

  const sampleContext = extractSampleModuleMetadata(files);

  if (allGraphSupported) {
    for (const f of files) {
      const analysis = analyzeFileDependencies(f, batchPaths, sampleContext);
      if (!analysis.complete) {
        for (const r of analysis.incompleteReasons) incompleteReasons.add(r);
      }
      const fromNode = `${f.language}:${f.hash}`;
      for (const r of analysis.resolved) {
        if (byPath.has(r.target)) {
          const target = byPath.get(r.target);
          edgeEntries.push(`${fromNode}->${target.language}:${target.hash}`);
        }
      }
    }
  } else {
    incompleteReasons.add('unsupported-graph-language');
  }

  edgeEntries.sort((a, b) => a.localeCompare(b));
  const graphComplete = allGraphSupported && incompleteReasons.size === 0;
  const graphSig = graphComplete
    ? codeHash(`${contentEntries.join('|')}||${edgeEntries.join('|')}`)
    : null;

  // Content text used strictly for token 3-gram Jaccard near-duplicate screening
  const textForShingles = files
    .map((f) => normalizeCodeForHash(f.code))
    .sort((a, b) => a.localeCompare(b))
    .join('\n---FILE---\n');

  return {
    exactPathHash,
    contentSig,
    graphSig,
    allGraphSupported,
    graphComplete,
    incompleteReasons: [...incompleteReasons].sort(),
    textForShingles,
  };
}

/**
 * Detect exact duplicate code (rejected) and near-duplicate code (flagged for review).
 *
 * Single-file samples: exact match on `(language, normalized codeHash)`; near-dup via token 3-gram Jaccard.
 * Multi-file samples (conservative rules):
 * - Exact duplicate (rejected) ONLY when:
 *   (a) normalized `(path, language, codeHash)` multisets match identically (exact copy / reordered files[]), OR
 *   (b) `(language, codeHash)` content multisets match, BOTH samples have `graphComplete === true`
 *       (no duplicate content within a sample, no unresolved relative/aliased/dynamic/conditional/multiline/
 *       wildcard imports, no malformed syntax, no Java implicit package coupling, no unsupported language),
 *       AND their resolved content-to-content dependency graphs match identically.
 * - Otherwise, identical content multisets are NEVER silently rejected; they are flagged in `nearDuplicates`
 *   with `similarity: 1` and an explicit `reason` (`same-content-different-module-graph`,
 *   `same-content-incomplete-module-graph`, or `same-content-unverified-path-semantics`).
 */
function detectDuplicates(samples, nearThreshold = NEAR_DUPLICATE_THRESHOLD) {
  const seenSingleHashes = new Map();
  const multiProfiles = samples.map((s) => (isMultiFileSample(s) ? getMultiFileDedupProfile(s) : null));
  const exactDuplicates = [];
  const nearDuplicates = [];
  const shingleCache = samples.map((s, i) =>
    buildTokenShingles(multiProfiles[i] ? multiProfiles[i].textForShingles : s.code)
  );

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const mpI = multiProfiles[i];

    if (!mpI) {
      // Single-file deduplication preserved unchanged
      const hash = codeHash(s.code);
      const key = `${s.language}::${hash}`;
      if (seenSingleHashes.has(key)) {
        exactDuplicates.push({ sampleA: seenSingleHashes.get(key), sampleB: s.id, hash });
      } else {
        seenSingleHashes.set(key, s.id);
      }

      for (let j = 0; j < i; j++) {
        if (multiProfiles[j] || samples[j].language !== s.language) continue;
        const prevKey = `${samples[j].language}::${codeHash(samples[j].code)}`;
        if (prevKey === key) continue;
        const sim = jaccardSimilarity(shingleCache[j], shingleCache[i]);
        if (sim >= nearThreshold) {
          nearDuplicates.push({
            sampleA: samples[j].id,
            sampleB: s.id,
            similarity: Math.round(sim * 1000) / 1000,
          });
        }
      }
      continue;
    }

    // Multi-file deduplication: compare against earlier multi-file samples
    for (let j = 0; j < i; j++) {
      const mpJ = multiProfiles[j];
      if (!mpJ) continue;

      const sameExactPaths = mpI.exactPathHash === mpJ.exactPathHash;
      const sameContentAndGraph =
        mpI.contentSig === mpJ.contentSig &&
        mpI.graphComplete &&
        mpJ.graphComplete &&
        mpI.graphSig === mpJ.graphSig;

      if (sameExactPaths || sameContentAndGraph) {
        exactDuplicates.push({
          sampleA: samples[j].id,
          sampleB: s.id,
          hash: sameExactPaths ? mpI.exactPathHash : mpI.graphSig,
          reason: sameExactPaths ? 'identical-paths-and-content' : 'identical-content-and-module-graph',
        });
        continue;
      }

      if (mpI.contentSig === mpJ.contentSig) {
        if (!mpI.allGraphSupported || !mpJ.allGraphSupported) {
          nearDuplicates.push({
            sampleA: samples[j].id,
            sampleB: s.id,
            similarity: 1,
            reason: 'same-content-unverified-path-semantics',
          });
        } else if (!mpI.graphComplete || !mpJ.graphComplete) {
          const combinedReasons = [...new Set([...mpI.incompleteReasons, ...mpJ.incompleteReasons])].sort();
          nearDuplicates.push({
            sampleA: samples[j].id,
            sampleB: s.id,
            similarity: 1,
            reason: 'same-content-incomplete-module-graph',
            details: combinedReasons,
          });
        } else {
          nearDuplicates.push({
            sampleA: samples[j].id,
            sampleB: s.id,
            similarity: 1,
            reason: 'same-content-different-module-graph',
          });
        }
        continue;
      }

      const sim = jaccardSimilarity(shingleCache[j], shingleCache[i]);
      if (sim >= nearThreshold) {
        nearDuplicates.push({
          sampleA: samples[j].id,
          sampleB: s.id,
          similarity: Math.round(sim * 1000) / 1000,
        });
      }
    }
  }

  return { exactDuplicates, nearDuplicates };
}

function sanitizeId(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

/**
 * Normalize an externally sourced dataset JSON object into the CodeLens schema.
 * - Requires dataset name/id, version, source URL, and license (never invents provenance).
 * - Preserves original sample IDs, source URLs, and ground-truth references.
 * - Rejects missing/uncertain ground truth instead of silently labeling as clean.
 * - Defaults unreviewed samples to reviewStatus: 'draft'.
 */
function normalizeExternalDataset(raw, { nearDuplicateThreshold = NEAR_DUPLICATE_THRESHOLD } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw createImportError('External dataset input must be a JSON object.');
  }

  const datasetName = typeof raw.datasetName === 'string' ? raw.datasetName.trim() : '';
  const datasetId = sanitizeId(raw.datasetId || datasetName);
  const version = typeof raw.version === 'string' ? raw.version.trim() : '';
  const source = typeof raw.source === 'string' && raw.source.trim() ? raw.source.trim() : datasetName;
  const sourceUrl = typeof raw.sourceUrl === 'string' ? raw.sourceUrl.trim() : '';
  const license = typeof raw.license === 'string' ? raw.license.trim() : '';

  if (!datasetId) throw createImportError('External dataset requires "datasetId" or "datasetName".');
  if (!version) throw createImportError('External dataset requires an explicit "version".');
  if (!source) throw createImportError('External dataset requires an explicit "source".');
  if (!sourceUrl || !/^https?:\/\//i.test(sourceUrl)) {
    throw createImportError('External dataset requires a valid http(s) "sourceUrl".');
  }
  if (!license) throw createImportError('External dataset requires an explicit "license".');
  if (!Array.isArray(raw.samples) || raw.samples.length === 0) {
    throw createImportError('External dataset must include a non-empty "samples" array.');
  }

  const normalizedSamples = raw.samples.map((s, idx) => {
    if (!s || typeof s !== 'object' || Array.isArray(s)) {
      throw createImportError(`External samples[${idx}] must be an object.`);
    }

    const originalId = typeof s.originalId === 'string' && s.originalId.trim()
      ? s.originalId.trim()
      : (typeof s.id === 'string' && s.id.trim() ? s.id.trim() : '');
    if (!originalId) {
      throw createImportError(`External samples[${idx}] requires an original "id" or "originalId".`);
    }

    const sampleId = typeof s.id === 'string' && s.id.trim() && s.originalId
      ? sanitizeId(s.id)
      : sanitizeId(`${datasetId}-${originalId}`);

    const sampleLabel = typeof s.label === 'string' ? s.label.trim().toLowerCase() : '';
    if (sampleLabel !== 'vulnerable' && sampleLabel !== 'clean') {
      throw createImportError(
        `Sample "${originalId}" has missing or uncertain label "${s.label}". Rejecting instead of guessing.`
      );
    }

    const groundTruthRef = typeof s.groundTruthRef === 'string' ? s.groundTruthRef.trim() : '';
    if (!groundTruthRef) {
      throw createImportError(
        `Sample "${originalId}" requires a "groundTruthRef" reference for traceability.`
      );
    }

    return {
      id: sampleId,
      originalId,
      ...(Array.isArray(s.files) ? { files: s.files } : { code: s.code, filename: s.filename }),
      language: s.language,
      label: sampleLabel,
      expectedFindings: s.expectedFindings,
      source: typeof s.source === 'string' && s.source.trim() ? s.source.trim() : source,
      sourceUrl: typeof s.sourceUrl === 'string' && s.sourceUrl.trim() ? s.sourceUrl.trim() : sourceUrl,
      groundTruthRef,
      license: typeof s.license === 'string' && s.license.trim() ? s.license.trim() : license,
      reviewStatus:
        s.reviewStatus === undefined || s.reviewStatus === null || s.reviewStatus === ''
          ? 'draft'
          : s.reviewStatus,
      notes: typeof s.notes === 'string' ? s.notes.trim() : '',
    };
  });

  const candidateDataset = {
    schemaVersion: DATASET_SCHEMA_VERSION,
    datasetId,
    version,
    description:
      typeof raw.description === 'string' && raw.description.trim()
        ? raw.description.trim()
        : `Curated subset imported from ${datasetName || source} (${version}).`,
    source,
    sourceUrl,
    license,
    notes: typeof raw.notes === 'string' ? raw.notes.trim() : '',
    samples: normalizedSamples,
  };

  // Validate against strict CodeLens dataset schema
  const validated = validateDataset(candidateDataset);

  // Check exact and near-duplicate code
  const { exactDuplicates, nearDuplicates } = detectDuplicates(validated.samples, nearDuplicateThreshold);
  if (exactDuplicates.length > 0) {
    const first = exactDuplicates[0];
    throw createImportError(
      `Exact duplicate sample code detected between "${first.sampleA}" and "${first.sampleB}" (hash ${first.hash}).`
    );
  }

  return {
    dataset: validated,
    report: {
      datasetId: validated.datasetId,
      datasetHash: validated.datasetHash,
      sampleCount: validated.samples.length,
      draftCount: validated.samples.filter((s) => s.reviewStatus === 'draft').length,
      exactDuplicates,
      nearDuplicates,
    },
  };
}

/**
 * Import an external local JSON file into a new CodeLens dataset file.
 * Never downloads remote data and never overwrites the built-in seed dataset.
 */
function importDatasetFile({ inputPath, outputPath, force = false, nearDuplicateThreshold = NEAR_DUPLICATE_THRESHOLD }) {
  if (!inputPath || !outputPath) {
    throw createImportError('Both inputPath and outputPath are required.');
  }
  const absIn = path.resolve(inputPath);
  const absOut = path.resolve(outputPath);

  if (absOut.toLowerCase() === SEED_DATASET_PATH.toLowerCase()) {
    throw createImportError('Refusing to overwrite the built-in seed dataset (sample-curated-v1.json).');
  }
  if (fs.existsSync(absOut) && !force) {
    throw createImportError(`Output file "${absOut}" already exists. Pass --force to overwrite.`);
  }

  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(absIn, 'utf8'));
  } catch (err) {
    throw createImportError(`Failed to read/parse input JSON "${absIn}": ${err.message}`);
  }

  const { dataset, report } = normalizeExternalDataset(raw, { nearDuplicateThreshold });
  // Persist normalized dataset (without embedding runtime-computed datasetHash twice if undesired, or keep clean JSON)
  const { datasetHash, ...persisted } = dataset;
  fs.mkdirSync(path.dirname(absOut), { recursive: true });
  fs.writeFileSync(absOut, `${JSON.stringify(persisted, null, 2)}\n`, 'utf8');

  return { dataset, report: { ...report, outputPath: absOut } };
}

function parseCliArgs(argv) {
  const opts = { force: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--input' && argv[i + 1]) opts.inputPath = argv[++i];
    else if (a === '--output' && argv[i + 1]) opts.outputPath = argv[++i];
    else if (a === '--force') opts.force = true;
    else if (a === '--help' || a === '-h') opts.help = true;
  }
  return opts;
}

if (require.main === module) {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help || !opts.inputPath || !opts.outputPath) {
    console.log(`CodeLens External Dataset Importer (Task 3.9B)

Usage:
  npm run benchmark:import -- --input <source.json> --output <curated.json> [--force]

Notes:
  - Reads local JSON only (never downloads large external datasets).
  - Never overwrites server/benchmark/datasets/sample-curated-v1.json.
  - Rejects missing provenance, uncertain labels, and exact duplicate samples.
  - Flags near-duplicates for human review and leaves unreviewed samples as "draft".
`);
    process.exit(opts.help ? 0 : 1);
  }
  try {
    const { report } = importDatasetFile(opts);
    console.log(JSON.stringify({ component: 'benchmark-import', outcome: 'ok', ...report }, null, 2));
  } catch (err) {
    console.error(`Import error: ${err.message}`);
    process.exit(1);
  }
}

module.exports = {
  SEED_DATASET_PATH,
  NEAR_DUPLICATE_THRESHOLD,
  getMultiFileDedupProfile,
  detectDuplicates,
  normalizeExternalDataset,
  importDatasetFile,
};

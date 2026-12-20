const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DATASET_SCHEMA_VERSION = '1.0.0';
const VALID_LABELS = Object.freeze(['vulnerable', 'clean']);
const VALID_SEVERITIES = Object.freeze(['low', 'medium', 'high']);
const VALID_REVIEW_STATUSES = Object.freeze(['draft', 'reviewed', 'adjudicated']);
const VALID_FINDING_SCOPES = Object.freeze(['intra-file', 'cross-file']);
const CWE_RE = /^CWE-\d+$/;

function normalizeDatasetFilePath(rawPath) {
  if (typeof rawPath !== 'string') return '';
  let clean = rawPath.trim().replace(/\\/g, '/').replace(/\/+/g, '/');
  while (clean.startsWith('./')) clean = clean.slice(2);
  if (!clean || clean.startsWith('/') || clean.includes('\0')) return '';
  const segments = clean.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') return '';
  }
  return segments.join('/');
}

function createDatasetError(message) {
  const err = new Error(message);
  err.code = 'INVALID_DATASET';
  return err;
}

function stableStringify(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

function computeDatasetHash(dataset) {
  return crypto
    .createHash('sha256')
    .update(stableStringify(dataset), 'utf8')
    .digest('hex')
    .slice(0, 16);
}

function validateExpectedFinding(finding, sampleId, idx, lineCountsOrTotal, isMultiFile = false) {
  if (!finding || typeof finding !== 'object' || Array.isArray(finding)) {
    throw createDatasetError(`Sample "${sampleId}" expectedFindings[${idx}] must be an object.`);
  }

  let filePath = null;
  let totalLines = 0;
  if (isMultiFile) {
    const normFp = normalizeDatasetFilePath(finding.filePath);
    if (!normFp) {
      throw createDatasetError(
        `Multi-file sample "${sampleId}" expectedFindings[${idx}] requires a valid normalized "filePath".`
      );
    }
    if (!lineCountsOrTotal.has(normFp)) {
      throw createDatasetError(
        `Multi-file sample "${sampleId}" expectedFindings[${idx}] references unknown filePath "${normFp}".`
      );
    }
    filePath = normFp;
    totalLines = lineCountsOrTotal.get(normFp);
  } else {
    if (finding.filePath !== undefined && finding.filePath !== null && finding.filePath !== '') {
      filePath = normalizeDatasetFilePath(finding.filePath) || null;
    }
    totalLines = lineCountsOrTotal;
  }

  let findingScope = null;
  if (finding.findingScope !== undefined && finding.findingScope !== null && finding.findingScope !== '') {
    const fsVal = typeof finding.findingScope === 'string' ? finding.findingScope.trim().toLowerCase() : '';
    if (!VALID_FINDING_SCOPES.includes(fsVal)) {
      throw createDatasetError(
        `Sample "${sampleId}" expectedFindings[${idx}] has invalid findingScope "${finding.findingScope}". Expected one of: ${VALID_FINDING_SCOPES.join(', ')}.`
      );
    }
    findingScope = fsVal;
  }

  const category = typeof finding.category === 'string' ? finding.category.trim().toLowerCase() : '';
  if (!category) {
    throw createDatasetError(`Sample "${sampleId}" expectedFindings[${idx}] requires a non-empty "category".`);
  }

  const severity = typeof finding.severity === 'string' ? finding.severity.trim().toLowerCase() : '';
  if (!VALID_SEVERITIES.includes(severity)) {
    throw createDatasetError(
      `Sample "${sampleId}" expectedFindings[${idx}] has invalid severity "${finding.severity}". Expected one of: ${VALID_SEVERITIES.join(', ')}.`
    );
  }

  let cwe = null;
  if (finding.cwe !== undefined && finding.cwe !== null && finding.cwe !== '') {
    if (typeof finding.cwe !== 'string' || !CWE_RE.test(finding.cwe.trim().toUpperCase())) {
      throw createDatasetError(
        `Sample "${sampleId}" expectedFindings[${idx}] has invalid CWE "${finding.cwe}". Expected format CWE-<number>.`
      );
    }
    cwe = finding.cwe.trim().toUpperCase();
  }

  let line = null;
  if (finding.line !== undefined && finding.line !== null) {
    if (!Number.isInteger(finding.line) || finding.line < 1 || finding.line > totalLines) {
      throw createDatasetError(
        `Sample "${sampleId}" expectedFindings[${idx}] has out-of-range line ${finding.line} (file has ${totalLines} lines).`
      );
    }
    line = finding.line;
  }

  let endLine = null;
  if (finding.endLine !== undefined && finding.endLine !== null) {
    if (line === null) {
      throw createDatasetError(
        `Sample "${sampleId}" expectedFindings[${idx}] cannot specify "endLine" without "line".`
      );
    }
    if (!Number.isInteger(finding.endLine) || finding.endLine < line || finding.endLine > totalLines) {
      throw createDatasetError(
        `Sample "${sampleId}" expectedFindings[${idx}] has invalid endLine ${finding.endLine}.`
      );
    }
    endLine = finding.endLine;
  }

  const description = typeof finding.description === 'string' ? finding.description.trim() : '';
  if (!description) {
    throw createDatasetError(
      `Sample "${sampleId}" expectedFindings[${idx}] requires a non-empty "description".`
    );
  }

  return {
    id: typeof finding.id === 'string' && finding.id.trim() ? finding.id.trim() : `${sampleId}-f${idx + 1}`,
    ...(filePath ? { filePath } : {}),
    ...(findingScope ? { findingScope } : {}),
    category,
    severity,
    cwe,
    line,
    endLine,
    description,
  };
}

/**
 * Validate a parsed dataset object strictly.
 * Rejects duplicate sample IDs, unknown labels, missing provenance, and malformed findings.
 * Never silently treats unknown labels as clean samples.
 */
function validateDataset(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw createDatasetError('Dataset must be a JSON object.');
  }

  if (typeof raw.schemaVersion !== 'string' || !raw.schemaVersion.trim()) {
    throw createDatasetError('Dataset requires a non-empty "schemaVersion".');
  }
  if (typeof raw.datasetId !== 'string' || !raw.datasetId.trim()) {
    throw createDatasetError('Dataset requires a non-empty "datasetId".');
  }
  if (typeof raw.version !== 'string' || !raw.version.trim()) {
    throw createDatasetError('Dataset requires a non-empty "version".');
  }
  if (typeof raw.license !== 'string' || !raw.license.trim()) {
    throw createDatasetError('Dataset requires a non-empty "license".');
  }
  if (typeof raw.source !== 'string' || !raw.source.trim()) {
    throw createDatasetError('Dataset requires a non-empty "source".');
  }
  if (!Array.isArray(raw.samples) || raw.samples.length === 0) {
    throw createDatasetError('Dataset must contain a non-empty "samples" array.');
  }

  const seenIds = new Set();
  const normalizedSamples = raw.samples.map((sample, sIdx) => {
    if (!sample || typeof sample !== 'object' || Array.isArray(sample)) {
      throw createDatasetError(`samples[${sIdx}] must be an object.`);
    }

    const id = typeof sample.id === 'string' ? sample.id.trim() : '';
    if (!id) {
      throw createDatasetError(`samples[${sIdx}] requires a non-empty "id".`);
    }
    if (seenIds.has(id)) {
      throw createDatasetError(`Duplicate sample ID "${id}" detected.`);
    }
    seenIds.add(id);

    const isMultiFile = Array.isArray(sample.files);
    let language;
    let filename;
    let code;
    let files;
    let lineBounds;

    if (isMultiFile) {
      if (sample.files.length === 0) {
        throw createDatasetError(`Multi-file sample "${id}" must contain a non-empty "files" array.`);
      }
      const seenPaths = new Set();
      lineBounds = new Map();
      files = sample.files.map((f, fIdx) => {
        if (!f || typeof f !== 'object' || Array.isArray(f)) {
          throw createDatasetError(`Sample "${id}" files[${fIdx}] must be an object.`);
        }
        const normPath = normalizeDatasetFilePath(f.path);
        if (!normPath) {
          throw createDatasetError(`Sample "${id}" files[${fIdx}] has invalid or unsafe "path".`);
        }
        if (seenPaths.has(normPath)) {
          throw createDatasetError(`Sample "${id}" contains duplicate file path "${normPath}".`);
        }
        seenPaths.add(normPath);
        const fLang = typeof f.language === 'string' ? f.language.trim().toLowerCase() : '';
        if (!fLang) {
          throw createDatasetError(`Sample "${id}" files[${fIdx}] requires a non-empty "language".`);
        }
        if (typeof f.code !== 'string' || f.code.trim().length === 0) {
          throw createDatasetError(`Sample "${id}" files[${fIdx}] requires non-empty source "code".`);
        }
        lineBounds.set(normPath, f.code.replace(/\r\n|\r/g, '\n').split('\n').length);
        return { path: normPath, language: fLang, code: f.code };
      }).sort((a, b) => a.path.localeCompare(b.path));

      language = typeof sample.language === 'string' && sample.language.trim()
        ? sample.language.trim().toLowerCase()
        : files[0].language;
      filename = typeof sample.filename === 'string' && sample.filename.trim()
        ? sample.filename.trim()
        : `${id} (${files.length} files)`;
      code = files.map((f) => `// === ${f.path} ===\n${f.code}`).join('\n');
    } else {
      language = typeof sample.language === 'string' ? sample.language.trim().toLowerCase() : '';
      if (!language) {
        throw createDatasetError(`Sample "${id}" requires a non-empty "language".`);
      }

      filename = typeof sample.filename === 'string' ? sample.filename.trim() : '';
      if (!filename) {
        throw createDatasetError(`Sample "${id}" requires a non-empty "filename".`);
      }

      if (typeof sample.code !== 'string' || sample.code.trim().length === 0) {
        throw createDatasetError(`Sample "${id}" requires non-empty source "code".`);
      }
      code = sample.code;
      lineBounds = code.replace(/\r\n|\r/g, '\n').split('\n').length;
    }

    const label = typeof sample.label === 'string' ? sample.label.trim().toLowerCase() : '';
    if (!VALID_LABELS.includes(label)) {
      throw createDatasetError(
        `Sample "${id}" has invalid or unknown label "${sample.label}". Expected exactly one of: ${VALID_LABELS.join(', ')}.`
      );
    }

    const source = typeof sample.source === 'string' ? sample.source.trim() : '';
    if (!source) {
      throw createDatasetError(`Sample "${id}" requires a non-empty "source".`);
    }

    const license = typeof sample.license === 'string' ? sample.license.trim() : '';
    if (!license) {
      throw createDatasetError(`Sample "${id}" requires a non-empty "license".`);
    }

    let reviewStatus = 'draft';
    if (sample.reviewStatus !== undefined && sample.reviewStatus !== null && sample.reviewStatus !== '') {
      const rs = typeof sample.reviewStatus === 'string' ? sample.reviewStatus.trim().toLowerCase() : '';
      if (!VALID_REVIEW_STATUSES.includes(rs)) {
        throw createDatasetError(
          `Sample "${id}" has invalid reviewStatus "${sample.reviewStatus}". Expected one of: ${VALID_REVIEW_STATUSES.join(', ')}.`
        );
      }
      reviewStatus = rs;
    }

    if (!Array.isArray(sample.expectedFindings)) {
      throw createDatasetError(`Sample "${id}" requires an "expectedFindings" array.`);
    }

    const expectedFindings = sample.expectedFindings.map((f, fIdx) =>
      validateExpectedFinding(f, id, fIdx, lineBounds, isMultiFile)
    );

    if (label === 'clean' && expectedFindings.length > 0) {
      throw createDatasetError(`Clean sample "${id}" must have an empty "expectedFindings" array.`);
    }
    if (label === 'vulnerable' && expectedFindings.length === 0) {
      throw createDatasetError(`Vulnerable sample "${id}" must declare at least one expected finding.`);
    }

    const sourceUrl = typeof sample.sourceUrl === 'string' ? sample.sourceUrl.trim() : '';
    if (sourceUrl && !/^https?:\/\//i.test(sourceUrl)) {
      throw createDatasetError(`Sample "${id}" has invalid sourceUrl "${sourceUrl}". Expected http(s) URL.`);
    }

    const originalId = typeof sample.originalId === 'string' ? sample.originalId.trim() : '';
    const groundTruthRef = typeof sample.groundTruthRef === 'string' ? sample.groundTruthRef.trim() : '';

    return {
      id,
      ...(originalId ? { originalId } : {}),
      ...(isMultiFile ? { sampleScope: 'multi', files } : {}),
      language,
      filename,
      code,
      label,
      expectedFindings,
      source,
      ...(sourceUrl ? { sourceUrl } : {}),
      ...(groundTruthRef ? { groundTruthRef } : {}),
      license,
      reviewStatus,
      notes: typeof sample.notes === 'string' ? sample.notes.trim() : '',
    };
  });

  const datasetSourceUrl = typeof raw.sourceUrl === 'string' ? raw.sourceUrl.trim() : '';
  if (datasetSourceUrl && !/^https?:\/\//i.test(datasetSourceUrl)) {
    throw createDatasetError(`Dataset has invalid sourceUrl "${datasetSourceUrl}". Expected http(s) URL.`);
  }

  const normalized = {
    schemaVersion: raw.schemaVersion.trim(),
    datasetId: raw.datasetId.trim(),
    version: raw.version.trim(),
    description: typeof raw.description === 'string' ? raw.description.trim() : '',
    source: raw.source.trim(),
    ...(datasetSourceUrl ? { sourceUrl: datasetSourceUrl } : {}),
    license: raw.license.trim(),
    notes: typeof raw.notes === 'string' ? raw.notes.trim() : '',
    samples: normalizedSamples,
  };

  return {
    ...normalized,
    datasetHash: computeDatasetHash(normalized),
  };
}

/**
 * Load and validate a benchmark dataset JSON file from disk.
 */
function loadDataset(filePath) {
  const absPath = path.resolve(filePath);
  const content = fs.readFileSync(absPath, 'utf8');
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch (err) {
    throw createDatasetError(`Failed to parse dataset JSON at "${absPath}": ${err.message}`);
  }
  return validateDataset(parsed);
}

module.exports = {
  DATASET_SCHEMA_VERSION,
  VALID_LABELS,
  VALID_SEVERITIES,
  VALID_REVIEW_STATUSES,
  VALID_FINDING_SCOPES,
  normalizeDatasetFilePath,
  computeDatasetHash,
  validateDataset,
  loadDataset,
};

# CodeLens Research Benchmarking & Evaluation Framework

This module provides a reproducible, isolated evaluation harness for comparing:

- **A. Static-only** (`static`)
- **B. Gemini-only** (`ai`)
- **C. Hybrid** (`hybrid` — static analysis + Gemini + deterministic reconciliation)

For the full controlled experiment design (including multi-file conditions **D/E**, dataset licensing/readiness audit, leakage prevention, repeated trials, and statistical reporting), see [EXPERIMENT_PROTOCOL.md](./EXPERIMENT_PROTOCOL.md).
For ground-truth labeling, anonymization, two-reviewer adjudication, and curation acceptance criteria, see [ANNOTATION_GUIDE.md](./ANNOTATION_GUIDE.md).

It invokes `server/services/analysisPipeline.js#runAnalysis()` directly without
touching the frontend or creating normal user `Review` history records in MongoDB.

## Usage

Default execution is **dry-run** (validates the dataset and writes a run manifest without invoking analyzers or Gemini):

```bash
cd server
npm run benchmark
```

Run static-only on the seed dataset (no Gemini API key required):

```bash
cd server
npm run benchmark -- --modes static --execute --run-id pilot-static-01
```

### Optional WSL2 Semgrep Configuration (Windows)

Default execution keeps WSL2 Semgrep **disabled** so CodeLens never cold-boots WSL2 unintentionally.
To run benchmarks against the pinned isolated WSL2 Semgrep **`1.190.0`** installation:

- Virtual environment: `~/.local/share/codelens-semgrep-venv` (inside WSL2 `Ubuntu`)
- Binary path: `/home/jatin_shrivastava/.local/share/codelens-semgrep-venv/bin/semgrep`
- Required environment variables:
  - `SEMGREP_USE_WSL=true`
  - `SEMGREP_WSL_DISTRO=Ubuntu`
  - `SEMGREP_WSL_BIN=/home/jatin_shrivastava/.local/share/codelens-semgrep-venv/bin/semgrep`

PowerShell example (static-only, no Gemini API calls):

```powershell
$env:SEMGREP_USE_WSL="true"
$env:SEMGREP_WSL_DISTRO="Ubuntu"
$env:SEMGREP_WSL_BIN="/home/jatin_shrivastava/.local/share/codelens-semgrep-venv/bin/semgrep"
cd server
npm run benchmark -- --modes static --execute --run-id pilot-static-wsl-01
```

When enabled, the runner probes and records the actual Semgrep CLI version (e.g., `1.190.0`) and `semgrepRulePackHash` in `manifest.json` and `analysisMeta.analyzers[]`. If Semgrep cannot run, it is recorded truthfully as `unavailable` and never substituted with mock findings.

Explicitly opt in to live Gemini calls (paid/quota-consuming; never default):

```bash
npm run benchmark -- --modes ai,static,hybrid --live-gemini --run-id exp-01 --concurrency 1
```

Resume an interrupted run without duplicating completed `(sampleId, mode)` pairs:

```bash
npm run benchmark -- --run-id exp-01 --resume --live-gemini
```

## Outputs (Isolated per Run)

Each run writes to `server/benchmark/results/<runId>/` (git-ignored):

1. `manifest.json` — dataset ID/version/hash, sample IDs, modes, model name, prompt version, ESLint/Semgrep versions, rule-pack ID/hash, runtime metadata, `executionType` (`dry-run | mock | live | live-static-only`).
2. `raw-results.jsonl` — append-only per-`(sampleId, mode)` raw normalized findings, `analysisMeta`, duration, status, Gemini request count, and token usage (when available).
3. `report.json` — aggregate metrics and mode comparisons computed strictly from `raw-results.jsonl`.

Previous runs are never overwritten unless `--resume` is explicitly supplied.

## Importing & Curating External Datasets

To normalize a manually prepared, locally downloaded external sample subset (e.g., Juliet v1.3 or CVEfixes single-file slices) into the CodeLens schema **without** overwriting the built-in seed dataset:

```bash
cd server
npm run benchmark:import -- --input path/to/external-slice.json --output benchmark/datasets/juliet-slice-v1.json
```

Required external JSON fields:
- Top-level: `datasetName` (or `datasetId`), `version`, `source`, `sourceUrl` (`http(s)`), `license`, `samples[]`
- Per-sample: `originalId` (or `id`), `language`, `filename`, `code`, `label` (`vulnerable` or `clean`), `groundTruthRef`, `expectedFindings[]` (supports multiple findings, `cwe`, `severity`, `line`, `endLine`)

Safeguards:
- Never downloads remote datasets or invents provenance.
- Refuses to overwrite `benchmark/datasets/sample-curated-v1.json` (and refuses to overwrite any existing output unless `--force` is passed).
- Rejects missing/uncertain labels and exact duplicate source code.
- Flags near-duplicate samples (token 3-gram Jaccard `>= 0.80`) for human review.
- Leaves unreviewed samples marked `reviewStatus: "draft"`.

## Candidate Dataset Audit

Large external datasets are **not** downloaded automatically.

| Dataset | Languages | License (verified) | Size / Format | Single-file suitability | Ground-truth quality | Status |
|---|---|---|---|---|---|---|
| **CodeLens Seed v1** (`datasets/sample-curated-v1.json`) | JS, TS, Python, Java, C | Project-internal (MIT-compatible original samples) | 8 samples, JSON | Yes | Manually reviewed; pilot only | **Approved (seed/fixture)** |
| **OWASP Benchmark** (`OWASP-Benchmark`) | Java (`BenchmarkJava`), Python (`BenchmarkPython`) | GPL-2.0 (`BenchmarkJava`), GPL-3.0 (`BenchmarkPython`, `BenchmarkUtils`) | Thousands of web-app test cases | Moderate (servlet/framework boilerplate) | High synthetic CWE labels | **Pending (GPL review)** |
| **NIST Juliet Test Suite v1.3 (SARD)** | C/C++, Java, C# | U.S. Public Domain (17 U.S.C. § 105) / CC0 1.0 internationally (verify downloaded archive notices before bundling) | ~64k C/C++, ~29k Java, ~29k C# | High for single-file slices | Synthetic, clean CWE ground truth (can overstate recall) | **Approved candidate (external download required)** |
| **CVEfixes** (`secureIT-project/CVEfixes`) | Multi-language (C, C++, Python, Java, JS, Go, Ruby) | CC BY 4.0 (Zenodo archive `10.5281/zenodo.4476563`); GitHub `LICENSE.txt` & upstream repo licenses require verification | Large SQL dump | Moderate (real fixes often span multiple files) | Real CVE commits; commit-diff noise possible | **Approved candidate (external curation; verify upstream licenses)** |
| **Big-Vul** (`ZeoVan/MSR_20_Code_vulnerability_CSV_Dataset`) | C, C++ | MIT (repository); upstream scraped C/C++ source licenses remain uncertain | Large CSV function-level snippets | Partial (function excerpts lack full file context) | Real CVEs; known label-noise critiques | **Pending (upstream license & noise review)** |
| **BugSwarm** | Java, Python | BSD 3-Clause (tooling/client); underlying project artifacts retain upstream licenses | Reproducible CI failure/fix containers | Low (build/test-level defects) | High for build failures; poor fit for single-file static rules | **Pending (low single-file fit)** |
| **Defects4J** (`rjust/defects4j`) | Java | MIT (framework); bundled projects carry upstream licenses | Hundreds of real Java bugs | Low–moderate (project-level test failures) | High for reproducible Java bugs | **Pending (multi-file context)** |
| **Defects4JS** | JavaScript (claimed) | Unverified (no standalone official license/repo confirmed) | Unknown | Unknown | Unknown | **Pending / Unverified** |

## Metrics & Zero-Denominator Policy

- **Detection:** finding-level `TP`, `FP`, `FN`, `precision`, `recall`, `f1`; sample-level `cleanTN`, `cleanFP`, and `falsePositiveRate` on clean controls.
- **Localization:** over matched TPs with valid predicted & ground-truth line numbers — exact line match (or inside `[gtLine, gtEndLine]`), within ±2 lines, and within ±5 lines.
- **Classification:** severity agreement, category-group agreement, and CWE agreement (strictly where ground truth provides a CWE ID).
- **Performance:** nearest-rank `medianMs` and `p95Ms`, `geminiRequestCount`, `tokenUsage` (reported as `null` when unavailable), and `estimatedCostUsd` (`null` unless both token usage and explicit pricing rates are supplied).
- **Undefined denominators return `null`**, never misleading `0`.

## Multi-File Benchmark Format & Comparative Evaluation (Task 3.12E)

Datasets may include multi-file samples alongside legacy single-file samples (existing single-file datasets remain fully compatible):

```json
{
  "id": "repo-xss-001",
  "label": "vulnerable",
  "source": "Original curated example",
  "license": "Project-internal",
  "reviewStatus": "draft",
  "files": [
    { "path": "src/routes.js", "language": "javascript", "code": "import { render } from './view';\nexport function route(req) { return render(req.query.q); }\n" },
    { "path": "src/view.js", "language": "javascript", "code": "export function render(html) { el.innerHTML = html; }\n" }
  ],
  "expectedFindings": [
    {
      "filePath": "src/view.js",
      "findingScope": "cross-file",
      "category": "security",
      "severity": "medium",
      "cwe": "CWE-79",
      "line": 1,
      "description": "Untrusted query input reaches innerHTML sink via route handler."
    }
  ]
}
```

Additional multi-file metrics reported in `report.json`:
- `localization.exactFileMatch` *(**deprecated**, retained unchanged for backward compatibility; see `localization.exactFileMatchStatus: "deprecated-gated-always-1-when-matched"`)*: because `matchSampleFindings()` requires normalized `filePath` equality *before* admitting a true positive, this field is vacuously `1.0` whenever `> 0` ground-truth-file TPs exist (and `null` otherwise). Wrong-file predictions are penalized in `FP` and `FN` under `detection`.
- `localization.exactFileAndLineMatch`: fraction of matched TPs (strict file-aware matching, with both GT `filePath` and valid integer line numbers) where normalized `filePath` matches and `lineDistance === 0` (`null` when denominator is `0`).
- `fileLocalizationDiagnostic` *(ungated diagnostic; strictly separate from `detection` precision/recall/F1 and `localization.exactFileAndLineMatch`)*:
  - **Eligibility:** both findings must carry non-empty normalized `filePath` (otherwise counted in `skippedMissingFilePath`); category groups must match (`categoriesCompatibleForMatch`); and either both have integer lines with `lineDistance <= maxLineTolerance` (default `5`), **or** when either lacks an integer line number, an exact CWE match is required.
  - **Matching & ambiguity handling:** deterministic 1-to-1 matching scored strictly on **file-agnostic** attributes (`cwe`: `+1.0`, `lineDistance`: `+1.0` at `0` down to `+0.2`, `severity`: `+0.4`, exact `category`: `+0.2`). `filePath` equality is **never** used in scoring or tie-breaking. At each `(score, lineDistance)` tier, any tied candidate group with conflicting `fileMatch` outcomes (`true` and `false`) is excluded from the accuracy denominator (`ambiguousExcluded`) rather than guessed by array order.
  - **Fields & formula:**
    - `eligiblePairs` = `correctFileAssignments + incorrectFileAssignments` (denominator)
    - `correctFileAssignments` = matched diagnostic pairs where normalized `pred.filePath === exp.filePath` (numerator)
    - `incorrectFileAssignments` = matched diagnostic pairs where normalized `pred.filePath !== exp.filePath`
    - `ambiguousExcluded` = unique expected findings excluded due to conflicting file-match ties at their best available tier
    - `skippedMissingFilePath` = attribute-eligible candidate pairs skipped because either side lacked a normalized `filePath`
    - `fileAssignmentAccuracy` = `correctFileAssignments / eligiblePairs` (`null` when `eligiblePairs === 0`)
  - **Limitations:** measures file-attribution accuracy *only* on defect candidates that can be paired by category + line/CWE; it does not count unmatched FPs/FNs, cannot disambiguate identical defects across files without file-path information, and returns `null` for single-file/legacy datasets lacking `filePath`.
- `scopeBreakdown.intraFile` and `scopeBreakdown.crossFile` (`tp`, `fn`, `recall`, with `null` when denominator is `0`).
- `multiFileStats` (`filesCompleted`, `filesPartial`, `filesFailed`, `filesSkipped`, `resolvedEdges`, `truncatedFiles`, `contextCharsTotal`).
- Controlled baseline comparisons: `runBenchmark({ ..., multiFileIsolated: true })` runs each file independently with `relatedContext: ''` against the identical ground-truth dataset so single-file vs multi-file results can be compared fairly without assuming either wins.

## Research Validity Limitations

- **Single-file scope:** Multi-file data-flow, inter-procedural, and architecture defects cannot be reliably evaluated.
- **Static rule coverage:** ESLint covers JS/TS; optional Semgrep covers 10 languages via a small curated local pack (`codelens-curated-v1`).
- **Synthetic vs real-world bias:** Juliet/OWASP test cases differ from real-world repositories; seed fixtures verify the framework only.
- **LLM variability:** Gemini outputs are stochastic and sensitive to model version and prompt version; record `modelName` and `promptVersion` in every run manifest.
- **Ground-truth uncertainty:** Tool detections (ESLint, Semgrep, Gemini) are **never** treated as ground truth. Findings require independent human review/adjudication (`reviewStatus: draft | reviewed | adjudicated`).
- **No premature conclusions:** This framework performs measurement only and does not assume hybrid analysis outperforms either baseline.

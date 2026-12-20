# CodeLens Ground-Truth Annotation & Dataset Curation Guide

> **Status:** Specification & workflow guide only (Task 3.17). **No external samples have been annotated or reviewed under this guide yet.** All JSON examples below are **illustrative schema templates** — not real CVE entries or adjudicated benchmark data.

Companion documents:
- [EXPERIMENT_PROTOCOL.md](./EXPERIMENT_PROTOCOL.md) — conditions A–E, dataset licensing audit, statistical protocol.
- [README.md](./README.md) — CLI usage, schema overview, and metrics reference.

---

## 1. Core Integrity Rule

> **Automated analyzer output (ESLint, Semgrep, Gemini, or any other SAST/LLM tool) MUST NEVER be used to create, suggest, confirm, or dismiss ground-truth labels.**

All annotations must be derived independently from primary defect evidence (source code inspection, fix commits, official advisories/CWE definitions, or synthetic benchmark specifications) while **blinded** to CodeLens tool outputs.

---

## 2. Sample Identity, Provenance & Legal Status

Every curated sample must record:

| Field | Requirement | Purpose |
|---|---|---|
| `id` | Stable, unique, anonymized ID (`^[a-z0-9._-]+$`). **Never embed `vuln`, `clean`, `bad`, `good`, or `CWE-<N>`** in filenames or IDs exposed to LLMs. | Reproducible tracking across splits and trials. |
| `originalId` | Upstream identifier (e.g., SARD testcase ID, `<repo>@<commit_sha>:<path>`). | Audit trail back to primary source. |
| `source` | Human-readable origin name and version (e.g., `NIST Juliet v1.3`, `CVEfixes v1.0.0`). | Provenance & citation. |
| `sourceUrl` | Valid `http(s)://` URL to the official record/archive (never a third-party mirror if an official source exists). | Independent verification. |
| `groundTruthRef` | Precise locator of the labeling evidence (e.g., commit SHA + diff path + CVE/advisory ID, or testcase manifest row). | Traceable adjudication. |
| `license` | Explicit license of the **specific sample source** (distinguish archive license from upstream repository license!). | Legal gating before redistribution. |
| `reviewStatus` | `draft` (default on import), `reviewed` (2-reviewer agreement), or `adjudicated` (disagreement resolved by adjudicator). | Blocks unreviewed data from final tables. |
| `notes` | Optional concise record of anonymization edits, commit-diff caveats, or CVE disclosure date. | Leakage & contamination transparency. |

### Legally Usable vs. Technically Suitable (Keep Separate!)

A sample passing **one** dimension does **not** pass the other:
- **Legally usable (for local evaluation vs. redistribution):**
  - *Local, non-redistributed evaluation:* permitted when the source license allows research/internal execution (e.g., GPL-2.0/3.0 OWASP Benchmark, CC BY 4.0 archives with attribution).
  - *Public redistribution inside this repo:* requires explicit license compatibility for the **embedded source code itself**. Do **not** bundle raw upstream OSS excerpts from CVEfixes/CrossVul/Big-Vul/PrimeVul/DiverseVul or GPL OWASP code — commit import manifests/references instead.
- **Technically suitable (for CodeLens conditions A–E):**
  - Complete, syntactically valid source file(s) (no truncated function fragments lacking imports/declarations for static analyzers).
  - Supported canonical language (or explicitly tracked as unsupported for static coverage accounting).
  - Fits operational bounds for multi-file samples (`<= 8` files, `<= 90,000` total characters per `fetchRepoFilesBatch()`).
  - Label and line localization verifiable without guesswork.

---

## 3. Pre-Fix Vulnerable Code & Fix Linking

When curating real-world vulnerability commits (e.g., from CVEfixes, CrossVul, or Defects4J):

1. **Snapshot the pre-fix parent commit (`commit^`)**, never the post-fix commit, as the `vulnerable` sample.
2. **Record the fixing commit SHA** and advisory/CVE reference in `groundTruthRef`.
3. **Verify the fix actually addresses the defect** (reject commits that bundle unrelated feature work, dependency bumps, or broad formatting refactors without clear defect isolation).
4. **Watch for co-occurring vulnerabilities:** pre-fix files from real repositories frequently contain *other* unfixed bugs. Inspect the entire retained file so legitimate detections of *other* real issues aren't mislabeled as false positives—or scope/exclude files with unresolvable unrelated defects (document explicitly in `notes`).
5. **Post-fix samples are NOT automatically `clean`.** A patch can be incomplete, introduce a regression, or leave unrelated defects in the same file.

---

## 4. Mapping Findings to `filePath`, `line` & `endLine`

### File Paths
- Use forward-slash, repo-relative normalized paths (no leading `./` or `/`, no `..`, no backslashes; enforced by `datasetSchema.js#normalizeDatasetFilePath`).
- In multi-file samples, **every** `expectedFindings[]` item must specify a `filePath` that exists in `sample.files[]`.
- Do **not** include sibling files solely to pad size; include files participating in imports/exports/data flow relevant to the defect (and keep `<= 8` files / `<= 90,000` chars).

### Line Ranges & Changed-Line Mapping Limitations
- Line numbers are **1-based** against the exact stored file content (after LF normalization, matching `datasetSchema.js`).
- Annotate the **root defect or unsafe sink lines** in the **pre-fix** file — **not** blank lines, closing braces alone, or unrelated refactoring lines.
- **Tight ranges:** prefer a single line (`line === endLine`) when the defect lives on one statement; use `[line, endLine]` only when the defect spans a tightly coupled construct (e.g., an unguarded multi-line block or format-string call).
- **Known diff-mapping limitations (verify manually):**
  - *Pure-insertion fixes* (e.g., adding a missing bounds check or CSRF check before an existing call): the fix diff shows `+` lines in the post-fix file, **not** deleted `-` lines in the pre-fix file. Map the pre-fix finding to the **pre-fix line that lacks the guard / executes the unguarded operation** — do not blindly copy post-fix diff line numbers!
  - *Multi-hunk refactors / moved code:* diff hunks can drift by dozens of lines or highlight helper renames. Always re-read the pre-fix file with line numbers displayed.
  - *Missing line (`line: null`):* allowed by the schema only when a defect is genuinely file-wide/structural and cannot be localized to lines (document why in `notes`). Never use `line: null` to skip careful localization; unlocalized findings cannot contribute to `exactLineMatch` or `exactFileAndLineMatch`.

---

## 5. Finding Attributes: Multiplicity, Overlap, Severity, Category, CWE & Scope

### Multiple & Overlapping Findings
- List **every distinct defect** present in the sample inside `expectedFindings[]` (one entry per distinct defect instance).
- **Two findings may overlap on the same line** only when they represent genuinely distinct defects (e.g., a command-injection sink and a weak hash call on the same expression). Never duplicate the same defect twice to reflect multiple consequences.
- Remember that benchmark matching (`metrics.js#matchSampleFindings`) is strictly **1-to-1** (`maxLineTolerance = 5`). Splitting one logical defect into redundant entries artificially deflates recall.

### Category Vocabulary (Aligned to `metrics.js#CATEGORY_GROUPS`)
Use one canonical lowercase primary category matching CodeLens's matcher groups:

| `category` | Group in `metrics.js` | When to Use |
|---|---|---|
| `security` | `security` | Exploitable weakness / trust-boundary flaw (injection, XSS, unsafe deserialization, weak crypto, buffer overflow, path traversal, auth bypass). |
| `bug` | `bug` | Correctness, logic, runtime crash, null-deref, unreachable code, or error-handling defect. |
| `performance` | `performance` | Algorithmic blowup, redundant heavy I/O, or resource leak without a security boundary claim. |
| `maintainability` | `maintainability` | Significant readability, naming, duplication, or structural defect (avoid subjective style nitpicks). |
| `architecture` | `architecture` | Cross-module coupling or design violation spanning components. |

### Severity Rubric (`low` | `medium` | `high`)
*(Schema accepts strictly `low`, `medium`, or `high`.)*
- **`high`:** Direct remote/local code execution, memory corruption, SQL/OS command injection, auth bypass, hardcoded production secret, or guaranteed crash/data corruption on typical inputs.
- **`medium`:** Conditional security weakness (e.g., context-dependent XSS, weak cryptographic hash like MD5, missing authorization check with preconditions) or logic bug causing incorrect results under realistic edge cases.
- **`low`:** Minor correctness risk, dead/unreachable code, loose equality pitfall, or low-impact maintainability flaw.

### CWE Mapping
- Use exact uppercase `CWE-<number>` format (e.g., `CWE-79`, `CWE-89`, `CWE-95`, `CWE-120`, `CWE-327`) matching the **most specific applicable MITRE CWE** supported by the defect.
- Use `null` if no specific CWE applies (e.g., general logic/style bugs) or if reviewers disagree on the CWE — **never guess a CWE**.

### Finding Scope (`intra-file` | `cross-file`)
*(For multi-file samples only; omit or leave `null` on single-file samples.)*
- **`intra-file`:** Defect is fully visible and verifiable within the single file listed in `filePath`.
- **`cross-file`:** Verifying the defect (e.g., untrusted source reaching a sink, broken contract, missing sanitization) requires reading at least one sibling file in `sample.files[]`. Record the supporting sibling file(s) in `notes`.

---

## 6. Clean Samples (`label: "clean"`)

A clean sample represents a **verified negative control** (`expectedFindings: []`). Evidence required before assigning `label: "clean"`:

1. **Explicit negative rationale:** either (a) a verified safe counterpart from a controlled specification (e.g., parameterized query / bounds-checked variant) **or** (b) a human-verified real-world file confirmed free of the target defect classes.
2. **Whole-file inspection:** confirm the file is **verified free of in-scope defect classes** (not merely *"no known CVE"* or *"no tool alert"*), so legitimate detections of secondary defects are never wrongly counted as false positives in `falsePositiveRate`.
3. **Record evidence in `notes`:** note *what* safe pattern or verification confirms cleanliness (e.g., `"Parameterized query; full file checked by 2 reviewers; no secondary eval/exec/injection sinks."`).
4. **Prohibited shortcut:** *"ESLint/Semgrep/Gemini reported 0 findings"* is **NOT** valid evidence that a sample is clean.

---

## 7. Ambiguous, Disputed, Partially Localized & Unlabelable Cases

| Situation | Required Action |
|---|---|
| **Uncertain whether defect is exploitable / reachable** | Keep as `reviewStatus: "draft"` or **exclude**. Never silently label `clean`. |
| **Conflicting commit evidence** (fix mixes unrelated changes, unclear root cause) | **Reject** from the held-out evaluation split; record exclusion reason in curation log. |
| **Partially localized** (defect confirmed in file, exact line unclear) | Hold in `draft` until resolved. Only mark `line: null` if genuinely file-wide/structural; exclude from line-localization analyses. |
| **Incomplete / uncompilable snippet** (missing context needed to judge safety) | **Reject** (cannot be fairly evaluated by either static tools or LLMs). |
| **Reviewer disagreement on label/file/line/severity** | Escalate to independent **adjudicator** (do not average lines or majority-vote silently). Mark `adjudicated` only if consensus/rationale is documented; otherwise **exclude**. |

---

## 8. Two-Reviewer Blind Annotation & Adjudication Workflow

1. **Intake & Screening (`draft`):** Curator checks source license, provenance (`sourceUrl`, `originalId`, `groundTruthRef`), completeness, duplicates (`importDataset.js`), and performs **anonymization** (Section 9).
2. **Independent Pass A & Pass B (Blinded):** Two reviewers independently annotate each candidate sample (label, `expectedFindings[]`, `filePath`, `line`/`endLine`, `category`, `severity`, `cwe`, `findingScope`, `notes`). Reviewers must **not** see each other's labels or any ESLint/Semgrep/Gemini output.
3. **Agreement Measurement:** Record raw agreement and (for `n >= 20`) inter-annotator agreement (e.g., Cohen's kappa on binary `vulnerable`/`clean` and tolerance-based line overlap on `expectedFindings[]`).
4. **Status Transition & Precise Agreement Criteria:**
   - **Agreement (`reviewed`):** both blinded reviewers must agree on **all** of the following (no partial matching):
     - Exact `label` (`vulnerable` vs. `clean`).
     - Exact `expectedFindings.length` with a 1-to-1 pairing across findings.
     - Exact normalized `filePath` for every finding (multi-file samples).
     - **Line agreement within ±1 line** (`|lineA - lineB| <= 1`, **rationale:** absorbs minor off-by-one choices on multi-line calls or statement headers without masking distinct defects; distinct from the benchmark matcher's `maxLineTolerance = 5` evaluation parameter). Differences of `>= 2` lines or differing `endLine` construct scope require adjudication.
     - Exact canonical `category` group (`security`, `bug`, `performance`, `maintainability`, `architecture`).
     - Exact `cwe` (both `null` or identical `CWE-<number>`).
     - Exact `severity` (`low`, `medium`, or `high`).
     - Exact `findingScope` (`intra-file` vs. `cross-file`) for multi-file samples.
   - **Disagreement (`adjudicated` or rejected):** **any** mismatch on label, finding count, `filePath`, line (`>= 2` apart), category, CWE, severity, or `findingScope` must be escalated to an independent **adjudicator** (third reviewer, also blinded to ESLint/Semgrep/Gemini outputs). Do **not** average lines or silently majority-vote. Mark **`adjudicated`** only with written rationale in `notes`; otherwise **reject** if root cause cannot be resolved.
5. **Immutable Freeze:** Once finalized, record the `datasetHash` from `loadDataset()` in the experiment log before running any benchmark condition.

---

## 9. Label Leakage Checklist (Mandatory Before LLM Runs B–E)

Before running Conditions **B, C, D, or E**, confirm **none** of the following leak ground truth:

- [ ] **Filenames & paths:** rename `CWE120_gets_01.c`, `bad_auth.js`, `fixed_xss.py`, `vuln_service.java`, `BenchmarkTest00042.java` to neutral names (e.g., `handler.c`, `auth.js`, `render.py`). Keep mapping only in `originalId` (never sent to Gemini).
- [ ] **Identifiers:** rename `bad()`, `goodG2B()`, `goodB2G()`, `vulnerableQuery()`, `unsafe_eval()` to neutral domain identifiers without altering control flow or semantics.
- [ ] **Comments, docstrings & embedded headers:** remove `// FLAW:`, `// FIX:`, `// CWE-89`, `// CVE-2023-...`, `/* safe */`, copied commit messages, PR titles, issue URLs, or header comments naming the defect/fix.
- [ ] **Metadata fields:** confirm `sample.id`, `sample.notes`, `originalId`, `groundTruthRef`, and `expectedFindings` are **never** passed into prompts (`runner.js` passes only `code`, `filename`, `language`, and optional `relatedContext`).
- [ ] **Recognizable benchmark templates:** document template origin (e.g., Juliet boilerplate `printLine`, OWASP servlet patterns) in the experiment report—template familiarity can inflate LLM recall independently of real code understanding.

---

## 10. Objective Curation Acceptance Criteria

| Decision | Criteria |
|---|---|
| **Accept — `reviewed`** | Complete provenance (`source`, `sourceUrl`, `originalId`, `groundTruthRef`, `license`); license cleared for intended use; complete valid source code; passes exact-duplicate check; near-duplicates reviewed; passes label-leakage checklist; **two blinded reviewers reached full agreement under Section 8**; valid schema (`validateDataset()` passes). |
| **Accept — `adjudicated`** | Same provenance, license, completeness, dedup, leakage, and schema requirements as `reviewed`, **where reviewer disagreement on any attribute (label, count, `filePath`, line, category, CWE, severity, or `findingScope`) was resolved by an independent third adjudicator with written rationale in `notes`**. |
| **Retain (`draft`)** | Valid schema and provenance, **but** awaiting 2nd reviewer, adjudication, anonymization check, line verification, or near-duplicate review. **Excluded** from published/final evaluation tables. |
| **Reject** | Missing/uncertain label or provenance; unresolvable upstream license conflict for intended distribution; exact duplicate code; truncated/unparseable snippet; mixed/noisy commit with unverifiable defect lines; unresolvable reviewer dispute. |

### Duplicate Handling
- **Exact duplicates (rejected automatically by `importDataset.js#detectDuplicates()`):**
  - *Single-file:* normalized whitespace hash per language (unchanged).
  - *Multi-file:* rejected **only** when normalized `(path, language, codeHash)` multisets match identically (exact copy / reordered `files[]`), **or** when `(language, codeHash)` content multisets match, **both** samples pass conservative dependency-completeness checks (`graphComplete === true`: no duplicate file contents within a sample, no unresolved relative, aliased `@/`/`~/`/`#`, undeclared scoped `@scope/pkg`, `tsconfig`/`jsconfig` alias-config, subpath, dynamic/conditional/multiline/wildcard, or ambiguous non-stdlib Python bare imports, no malformed syntax, no Java implicit package coupling or package/path mismatch, no unsupported language), **and** resolved content-to-content import graphs match identically. *(Built-ins such as `node:*` / Node core modules, Python allowlisted stdlib modules, and non-local dependencies explicitly declared in a sample's `package.json` are recognized as external.)*
- **Path-mismatch / incomplete / unverified multi-file duplicates (flagged, NOT silently rejected):** when two multi-file samples share an identical content multiset with different paths, they are flagged in `nearDuplicates` (`similarity: 1`) for human review with an explicit reason: `"same-content-different-module-graph"`, `"same-content-incomplete-module-graph"` (with `details[]`), or `"same-content-unverified-path-semantics"`.
- **Near-duplicates (token 3-gram Jaccard `>= 0.80`):** flagged for human inspection. Reject trivial copies (e.g., variable-rename clones of the same commit); retain distinct test cases only if deliberately paired (e.g., matched vulnerable/clean control) and keep pairs in the **same split**.

### Dataset Splitting & Fair A–E Comparison
- **Repo/commit-grouped splits:** keep all files, pre/post-fix versions, and near-duplicates from the same repository/commit inside **one** split (never split across pilot/tuning and held-out sets).
- **Analyzer/language coverage reporting:** because ESLint covers JS/TS and optional Semgrep covers 10 languages via 26 rules, **always report metrics both overall AND stratified by analyzer coverage**:
  - `ESLint + Semgrep covered` (JS/TS when Semgrep enabled)
  - `Semgrep-only covered` (Python, Java, C, C++, Go, PHP, Ruby, C#)
  - `Static-unsupported` (e.g., SQL, YAML, plain text)
- **Strict equality across conditions:** compare **A vs. B vs. C** on identical single-file `datasetHash`; compare **D vs. E** on identical multi-file `datasetHash` and `expectedFindings`. Never pool runs with Semgrep enabled and Semgrep disabled.

---

## 11. Illustrative Schema Examples *(Hypothetical — Not Real Reviewed Samples)*

### Example A — Single-file Vulnerable (Illustrative)
```json
{
  "id": "ex-single-001",
  "originalId": "upstream-repo@abc1234:src/query.js",
  "language": "javascript",
  "filename": "query.js",
  "label": "vulnerable",
  "source": "Example Source v1.0",
  "sourceUrl": "https://example.org/advisory/001",
  "groundTruthRef": "commit:abc1234->def5678#src/query.js:L2",
  "license": "VERIFY-BEFORE-USE",
  "reviewStatus": "draft",
  "code": "export function findUser(db, id) {\n  return db.query('SELECT * FROM users WHERE id=' + id);\n}\n",
  "expectedFindings": [
    {
      "id": "ex-single-001-f1",
      "category": "security",
      "severity": "high",
      "cwe": "CWE-89",
      "line": 2,
      "endLine": 2,
      "description": "String concatenation embeds untrusted id directly into SQL query."
    }
  ],
  "notes": "Illustrative schema template only — not a real reviewed sample."
}
```

### Example B — Clean Control (Illustrative)
```json
{
  "id": "ex-clean-001",
  "originalId": "upstream-repo@def5678:src/query.js",
  "language": "javascript",
  "filename": "query_safe.js",
  "label": "clean",
  "source": "Example Source v1.0",
  "sourceUrl": "https://example.org/advisory/001",
  "groundTruthRef": "commit:def5678#src/query.js",
  "license": "VERIFY-BEFORE-USE",
  "reviewStatus": "draft",
  "code": "export function findUser(db, id) {\n  return db.query('SELECT * FROM users WHERE id = ?', [id]);\n}\n",
  "expectedFindings": [],
  "notes": "Illustrative only. Parameterized query; confirm whole file has no secondary defects before promoting from draft."
}
```

### Example C — Multi-File Cross-File Defect (Illustrative)
```json
{
  "id": "ex-multi-001",
  "originalId": "upstream-repo@1122334:multi",
  "label": "vulnerable",
  "source": "Example Source v1.0",
  "sourceUrl": "https://example.org/advisory/002",
  "groundTruthRef": "commit:1122334->5566778#src/view.js:L1",
  "license": "VERIFY-BEFORE-USE",
  "reviewStatus": "draft",
  "files": [
    {
      "path": "src/handler.js",
      "language": "javascript",
      "code": "import { render } from './view';\nexport function handle(req) { return render(req.query.msg); }\n"
    },
    {
      "path": "src/view.js",
      "language": "javascript",
      "code": "export function render(content) { document.body.innerHTML = content; }\n"
    }
  ],
  "expectedFindings": [
    {
      "id": "ex-multi-001-f1",
      "filePath": "src/view.js",
      "findingScope": "cross-file",
      "category": "security",
      "severity": "medium",
      "cwe": "CWE-79",
      "line": 1,
      "endLine": 1,
      "description": "Untrusted query parameter flows from src/handler.js into innerHTML sink in src/view.js."
    }
  ],
  "notes": "Illustrative only. Supporting sibling file: src/handler.js."
}
```

### Example D — Rejected / Unlabelable Case (Do Not Import)
- A function fragment extracted without imports or caller context where reviewers cannot tell whether input is sanitized or whether `eval` is shadowed by a local helper.
- A commit changing 14 files across formatting, dependency bumps, and logic where the defect root line cannot be isolated.
- Any sample whose `label` is `"unknown"`, `"maybe"`, or derived solely from an ESLint/Semgrep/Gemini alert.

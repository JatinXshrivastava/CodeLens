# CodeLens Research Experiment Protocol & Primary-Source Dataset Audit

> **Status:** Protocol & primary-source verification document only (Task 3.16). **No live Gemini experiments and no external dataset downloads have been executed.** Nothing in this document claims improved detection accuracy or establishes a winning analysis mode.

---

## 1. Research Integrity: Verified Capabilities vs. Unexecuted Experiments

| Category | Status | Scope / Notes |
|---|---|---|
| **Benchmark harness & schema** | **Verified (software)** | `datasetSchema.js`, `importDataset.js`, `metrics.js`, `runner.js`, `cli.js` validated via isolated unit/regression tests and dry-runs. |
| **Static analyzers** | **Verified (software)** | ESLint 10 (isolated server-owned config, JS/TS); optional WSL2 Semgrep `1.190.0` (26 curated rules across 10 languages, validated via `semgrep --validate` and controlled fixtures). |
| **Multi-file pipeline & isolation** | **Verified (software, mocked AI)** | File-scoped `reconcileFindings()`, `fetchRepoFilesBatch()` (max 8 files, 90,000-char cap), `repoContextBuilder.js` (regex 1-hop JS/TS/Python/Java, 4,000-char cap), `runMultiFileAnalysis()`, `multiFileIsolated` token/metadata aggregation. |
| **File localization diagnostic** | **Verified (software)** | `fileLocalizationDiagnostic` (ungated, file-agnostic, 1-to-1, order-invariant ambiguity exclusion); deprecated `localization.exactFileMatch` preserved unchanged. |
| **Synthetic seed fixture** | **Fixture only** | `datasets/sample-curated-v1.json` (8 authored samples: 6 vulnerable, 2 clean; JS, TS, Python, Java, C). Framework verification and pilot calibration **only**—never mix with external-dataset results. |
| **Live Gemini performance (B, C, D, E)** | **Not yet executed** | Requires explicit `--live-gemini` runs with recorded model ID, prompt version, repeated trials, and actual `usageMetadata`. |
| **External dataset evaluation** | **Not yet executed** | Requires downloading, curating, license-checking, and independently adjudicating external dataset slices (no automatic downloads). |

---

## 2. Primary-Source Dataset Verification Table

Dataset/archive licenses are **strictly separated** from licensing of embedded third-party source code. Licenses are **never** inferred from a paper's license, repository description, or hosting platform. Claims that could not be directly verified from a primary source are marked **`Unverified`**.

| Dataset | Official Source URL | Version & Publication | Languages & Granularity | Ground-Truth Methodology | File / Line Localization | Dataset / Archive License | Embedded Source-Code License & Redistribution | Research / Commercial Use & Redistribution Status |
|---|---|---|---|---|---|---|---|---|
| **Juliet Test Suite v1.3** | [NIST SARD Test Suites](https://samate.nist.gov/SARD/testsuites.php) | **v1.3** (NSA CAS / NIST SAMATE SARD) | **C/C++** (~64k test cases, ~118 CWEs), **Java** (~28.8k, ~112 CWEs), **C#** (~28.9k, ~105 CWEs). Test-case / file-level (with helper support files). | Synthetic `good`/`bad` variants explicitly mapped to CWE IDs. | File-level confirmed; exact vulnerable sink line requires extraction/verification per testcase. | **U.S. Public Domain** (17 U.S.C. § 105) domestically; **CC0 1.0 Universal** for foreign copyright claims per NIST SARD notices. | Authored by U.S. federal personnel (no third-party OSS repo scraping noted); however, **archive-level support files/third-party notices must be checked before bundling** and NIST disclaims warranties ("AS IS"). | Research & commercial use permitted under CC0 1.0 / Public Domain; **do not** assert unrestricted warranty-free redistribution for every component without checking the downloaded archive's exact notice files. |
| **CVEfixes** | Code: [secureIT-project/CVEfixes](https://github.com/secureIT-project/CVEfixes); Data: [Zenodo 10.5281/zenodo.4476563](https://doi.org/10.5281/zenodo.4476563) | Initial release v1.0.0; Bhandari, Naseer & Moonen, *PROMISE '21*, DOI [10.1145/3475960.3475985](https://doi.org/10.1145/3475960.3475985). Newer Zenodo versions exist. | Multi-language (C, C++, Python, Java, JS, Go, Ruby, PHP, etc.). Repo, commit, file, and method levels. | Automated mining of NVD CVE records linked to GitHub/Git vulnerability-fixing commits; language classification via tooling (e.g., `guesslang`). | File-level available; line-level only via diff hunks (**noisy** on refactored/multi-hunk commits; manual verification required). | **CC BY 4.0** (Zenodo dataset archive). Exact text of GitHub `LICENSE.txt` covering collector scripts: **`Unverified`** (must inspect file directly). | **Uncertain / third-party:** mined source code originates from individual upstream OSS repositories, each retaining its own license. | Archive research/commercial use allowed with CC BY 4.0 attribution; **redistribution of embedded raw source snippets is `Uncertain`** without per-file upstream license clearance. |
| **CrossVul** | [Zenodo 10.5281/zenodo.4734050](https://doi.org/10.5281/zenodo.4734050) | **Version 2.0**; Nikitopoulos, Dritsa, Louridas & Mitropoulos, *ESEC/FSE 2021*. | **40+ languages** (including JS/TS, Python, Java, C/C++, PHP, Go, Ruby). **File-level** pre-fix/post-fix pairs + commit messages. | Automated NVD/GitHub vulnerability-fixing commit extraction. | File-level available; exact line-level labels require diff extraction and human adjudication (**not** pre-labeled exact lines). | **CC BY 4.0** (official Zenodo release). *(Note: third-party Hugging Face loaders carry their own separate licenses—do not confuse them.)* | **Uncertain / third-party:** mined files originate from upstream OSS projects with heterogeneous licenses. | Dataset archive use allowed with CC BY 4.0 attribution; **raw source redistribution is `Uncertain`** without per-file upstream license clearance. |
| **OWASP Benchmark (Java)** | [OWASP-Benchmark/BenchmarkJava](https://github.com/OWASP-Benchmark/BenchmarkJava) | Active OWASP project repo (pin exact Git commit/tag when running). | **Java** web-app servlet test cases (file/class level). | Synthetic test suite with explicit expected-results CSV labeling TP/FP cases. | File-level confirmed; exact vulnerable sink line requires extraction/curation. | **GPL-2.0** (official GitHub repo license). | Authored as part of the OWASP BenchmarkJava repo under GPL-2.0; check bundled dependencies if extracting beyond testcase files. | Research & internal commercial evaluation permitted under GPL-2.0; **redistributing slices inside a non-GPL repo is restricted** (strong copyleft). |
| **OWASP Benchmark (Python)** | [OWASP-Benchmark/BenchmarkPython](https://github.com/OWASP-Benchmark/BenchmarkPython) *(Utils: [BenchmarkUtils](https://github.com/OWASP-Benchmark/BenchmarkUtils))* | Active OWASP project repo (pin exact Git commit/tag when running). | **Python** web-app test cases (file level). | Synthetic test suite with explicit expected-results labeling TP/FP cases. | File-level confirmed; exact sink line requires extraction/curation. | **GPL-3.0** (`BenchmarkPython` and `BenchmarkUtils`). | Authored within the GPL-3.0 repo; check bundled framework/dependency notices if redistributing. | Research & internal commercial evaluation permitted under GPL-3.0; **redistributing slices inside a non-GPL repo is restricted** (strong copyleft). |
| **Big-Vul** | [ZeoVan/MSR_20_Code_vulnerability_CSV_Dataset](https://github.com/ZeoVan/MSR_20_Code_vulnerability_CSV_Dataset) | Fan, Li, Wang & Nguyen, *MSR 2020*. | **C / C++**; **function-level** excerpts (CSV format). | Automated mining of CVE-fixing commits from OSS projects. | No full-file or multi-file context; line-level defect localization inside full files is **not** available. | **MIT License** (GitHub repository). | **Uncertain / third-party:** scraped C/C++ functions derive from upstream OSS projects with separate licenses. | Repo tooling/structure MIT; **raw source-snippet redistribution is `Uncertain`** without per-project license checks. |
| **PrimeVul** | [DLVulDet/PrimeVul](https://github.com/DLVulDet/PrimeVul) | Ding et al., *arXiv:2403.18624* (2024) / *ICSE 2025*. | **C / C++** (~7k vulnerable, ~229k benign; 140+ CWEs); **function-level**. | Stricter deduplication, chronological splits, and CVE/NVD-linked labeling than Big-Vul. | Function-level (primarily); full-file / multi-file cross-file context **not** provided. | **MIT License** (GitHub repository). | **Uncertain / third-party:** derived from upstream OSS C/C++ repositories retaining their own licenses. | Repo MIT; **raw source-snippet redistribution is `Uncertain`** without per-project license checks. |
| **DiverseVul** | [wagner-group/diversevul](https://github.com/wagner-group/diversevul) | Chen et al., *RAID 2023* (verify exact repo commit). | **C / C++** (150+ CWEs); **function-level**. | Crawled security-issue commits and extracted vulnerable/non-vulnerable functions. | Function-level only; no full-file / multi-file context. | **No standalone top-level OSS license file confirmed** in repo (**`Unverified`** for unrestricted reuse). Do **not** infer dataset rights from the paper's license. | **Uncertain / third-party:** collected from upstream OSS C/C++ projects retaining original licenses. | **`Uncertain`** — verify explicit repository terms and per-project upstream licenses before use or redistribution. |
| **BugSwarm** | [BugSwarm/bugswarm](https://github.com/BugSwarm/bugswarm), [BugSwarm/client](https://github.com/BugSwarm/client) | Tomassi et al., *ICSE 2019*. | **Java, Python**; **CI build/Docker container** pairs (fail/pass). | Reproducible Travis-CI failing/passing build artifacts. | Commit/test-level (not concise file/line security labels). | **BSD 3-Clause** (BugSwarm tooling/client repos). | **Uncertain / third-party:** packaged project artifacts and Docker images retain upstream licenses. | Tooling BSD 3-Clause; **artifact redistribution governed by upstream project/container licenses (`Uncertain`)**. |
| **Defects4J** | [rjust/defects4j](https://github.com/rjust/defects4j) | Just, Jalali & Ernst, *ISSTA 2014* (pin exact release tag). | **Java**; **project-level** reproducible bugs + JUnit tests. | Real bugs from Java projects validated by failing/passing regression tests. | Patch/commit-level (often multi-file); semantic defect lines require manual review. | **MIT License** (Defects4J framework). | **Uncertain / third-party:** bundled/fetched Java subject projects retain their own upstream licenses. | Framework MIT; **subject-project source redistribution governed by upstream licenses (`Uncertain`)**. |

---

## 3. Audit Summary: Confirmed, Uncertain & Unsupported Claims

### Confirmed (Primary-Source Backed)
- **Juliet v1.3** official host is NIST SARD (`samate.nist.gov/SARD/testsuites.php`) with U.S. Public Domain (17 U.S.C. § 105) + CC0 1.0 foreign rights dedication across C/C++, Java, and C#.
- **CrossVul v2.0** official Zenodo archive DOI is `10.5281/zenodo.4734050` under **CC BY 4.0** (ESEC/FSE 2021, Nikitopoulos et al.).
- **CVEfixes** Zenodo dataset record `10.5281/zenodo.4476563` is **CC BY 4.0** (PROMISE '21, Bhandari et al., DOI `10.1145/3475960.3475985`).
- **OWASP Benchmark** official licenses are **GPL-2.0** (`BenchmarkJava`), **GPL-3.0** (`BenchmarkPython` and `BenchmarkUtils`).
- **Big-Vul** (`ZeoVan/MSR_20_Code_vulnerability_CSV_Dataset`, MSR 2020) and **PrimeVul** (`DLVulDet/PrimeVul`, arXiv:2403.18624 / ICSE 2025) repositories carry **MIT** licenses; **BugSwarm** tooling carries **BSD 3-Clause**; **Defects4J** framework carries **MIT**.

### Uncertain (Requires Direct Inspection Before Redistribution or Publication)
- **Exact text of `LICENSE.txt`** in `secureIT-project/CVEfixes` (confirm whether Python collector scripts share CC BY 4.0 or carry a separate code license).
- **Embedded third-party source-code licenses** for **CVEfixes, CrossVul, Big-Vul, PrimeVul, DiverseVul, BugSwarm, and Defects4J** — none of these datasets automatically relicense the upstream open-source repositories they mined.
- **Exact redistribution scope** of any third-party support files inside the downloaded **Juliet v1.3** archive (inspect archive headers before republishing).
- **DiverseVul licensing** — no standard top-level OSS license file was confirmed in `wagner-group/diversevul`; rights remain **`Unverified`**.

### Unsupported / Corrected Prior Claims
- **Corrected (from Task 3.15):** Removed the claim that `wagner-group/diversevul` is covered by "paper publication context CC BY 4.0" — a paper's license does not license the repository or embedded code.
- **Corrected (from Task 3.15 / earlier README):** Replaced the earlier claim that CVEfixes GitHub code is explicitly "MIT" (unverified) and that Big-Vul had "no single standalone license file" (the GitHub repository `ZeoVan/MSR_20_Code_vulnerability_CSV_Dataset` **does** carry MIT; only upstream scraped code licenses remain uncertain).
- **Qualified:** Do **not** describe Juliet v1.3 as unrestricted for every possible redistribution purpose without inspecting downloaded archive contents and respecting NIST's "AS IS" disclaimer.

---

## 4. Dataset Suitability by Experiment Condition (A–E)

| Condition | Description | Suitable Candidates | Unsuitable / Fair-Comparison Caveats |
|---|---|---|---|
| **A** | Static-only (ESLint 10 JS/TS + optional WSL2 Semgrep `1.190.0` 10 langs) | **Juliet v1.3** (C/C++, Java), **CVEfixes / CrossVul** (curated JS, TS, Python, Java, C slices), **OWASP Benchmark** (local-only, non-redistributed Java/Python). | Function-only datasets (**Big-Vul, PrimeVul, DiverseVul**) lack full file headers/imports, causing unfair static-analysis failures. **BugSwarm** requires Docker CI runs. |
| **B** | Gemini AI-only (single-file) | Same single-file slice as **A** (anonymized!). | **Juliet** and **OWASP** leak labels via names/structure unless anonymized. Public CVEs may appear in LLM pretraining data (contamination risk). |
| **C** | Single-file Hybrid (Static + Gemini + reconciliation) | Exact same single-file slice & `datasetHash` as **A** and **B**. | Must compare **A vs. B vs. C** strictly on identical anonymized files and ground truth; never mix Semgrep-enabled and Semgrep-disabled runs. |
| **D** | Multi-file Hybrid (per-file static + Gemini w/ 1-hop cross-file context) | Curated, human-adjudicated multi-file commits (`<= 8` files, `<= 90,000` chars) from **CVEfixes / CrossVul** (multi-file CVE fixes) or **Defects4J** (Java, manual annotation) + original synthetic cross-file controls. | **Juliet**, **OWASP**, **Big-Vul**, **PrimeVul**, and **DiverseVul** cannot fairly evaluate cross-file reasoning (single-function or boilerplate helper structure). |
| **E** | Isolated per-file Hybrid baseline (`multiFileIsolated: true`, no sibling context) | **Exact same** multi-file `datasetHash` and `expectedFindings` as **D**. | Comparing **D** on one dataset against **E** on another is invalid. Disclose any difference in `multiFileStats.filesCompleted` / `truncatedFiles`. |

### Final Recommended Dataset Combination
1. **Primary single-file slice (Conditions A, B, C):**
   - **NIST Juliet v1.3** (small stratified C/C++ and Java CWE subset, **anonymized** prior to **B/C**).
   - **Curated CVEfixes / CrossVul subset** covering **JavaScript, TypeScript, Python, Java, and C** (human-adjudicated full files, repo-grouped splits, provenance recorded via `importDataset.js`).
2. **Primary multi-file slice (Conditions D vs. E):**
   - Small, human-adjudicated multi-file CVE-fix commits (`<= 8` files, `<= 90,000` chars) from **CVEfixes / CrossVul** (plus optional **Defects4J** Java slices), labeled with explicit `filePath` and `findingScope` (`intra-file` | `cross-file`).
3. **Distribution rule (mandatory):** Commit **import manifests/references** (`sourceUrl`, `originalId`, commit SHA, `groundTruthRef`, `license`) — **do not** redistribute raw third-party OSS source snippets or GPL OWASP Benchmark code inside this repository without explicit license clearance.
4. **Strict separation rule:** Keep `datasets/sample-curated-v1.json` (`n = 8` synthetic seed fixture) **completely separate** from external-dataset tables and claims.

---

## 5. Final Experimental Protocol Review

### Checklist Against Research Validity Criteria
- **Equivalent samples & ground truth:** A vs. B vs. C share an identical single-file `datasetHash`; D vs. E share an identical multi-file `datasetHash` and `expectedFindings`.
- **Repository-level splitting:** Group pilot/tuning vs. held-out splits by **repository/project and commit** (never split pre-fix/post-fix or near-duplicates across sets). See [ANNOTATION_GUIDE.md](./ANNOTATION_GUIDE.md) for full anonymization, two-reviewer blind adjudication, and acceptance rules (`importDataset.js#detectDuplicates()` uses exact `(path, language, codeHash)` multisets plus resolved content-to-content import graphs for JS/TS/Python/Java, flagging same-content path/graph mismatches for human review instead of silently collapsing them).
- **Label-leak prevention for LLMs:** Strip/anonymize filenames, comments, identifiers, and commit metadata containing `bad`, `good`, `vuln`, `patch`, `CWE-<N>`, or test-case IDs before running **B, C, D, or E**.
- **Version & run recording:** `manifest.json` pins `datasetHash`, `modelName`, `promptVersion` (`2.1.0`), `eslintVersion`, probed `semgrepVersion` (or `unavailable`), `semgrepRulePackId`, `semgrepRulePackHash`, `executionType`, and Node/OS runtime.
- **Metrics & denominators:** All metrics in [metrics.js](./metrics.js) return `null` (never `0`) on zero denominators; exact `TP`, `FP`, `FN`, `cleanTN`, `cleanFP`, `evaluated`, `failed`, and `cancelled` counts must be reported alongside ratios.
- **Diagnostic separation:** `fileLocalizationDiagnostic` (ungated 1-to-1 file assignment diagnostic, reporting `eligiblePairs`, `correctFileAssignments`, `incorrectFileAssignments`, `ambiguousExcluded`, `skippedMissingFilePath`, and `fileAssignmentAccuracy`) is strictly separated from `detection` precision/recall/F1 and `localization.exactFileAndLineMatch`. `localization.exactFileMatch` is **deprecated** (`exactFileMatchStatus: "deprecated-gated-always-1-when-matched"`) and must not be cited as file-attribution accuracy.
- **Synthetic vs. external separation:** Seed fixture results (`n = 8`) verify software wiring only and are **never** pooled with external-dataset metrics.

### Review of `K = 3–5` Repeated Trials (Statistical Power Caveat)
- **`K = 3–5` repeated trials per `(sample, mode)` is adequate only for an *exploratory* study** to inspect rough run-to-run LLM stochasticity (e.g., whether findings flip between trials, min–max range, median/mean spread).
- **`K = 3–5` does *not* guarantee statistical power.** Statistical power to detect small-to-moderate F1/recall differences (e.g., 1–5 percentage points) depends primarily on the **number of independent held-out samples/commits (`n`)**, not merely repeating Gemini calls on the same small sample set (trials on the same sample are strongly correlated).
- For formal hypothesis testing, size the held-out dataset (`n`) via a pilot variance estimate, treat **samples/commits as the unit of independence** (cluster bootstrap CIs / paired McNemar's exact test), and report exact counts and descriptive intervals when `n < 30`.

---

## 6. Reproducible Commands

Supported **CLI flags** in `server/benchmark/cli.js`: `--dataset`, `--modes`, `--run-id`, `--results-dir`, `--concurrency`, `--dry-run` (default), `--execute`, `--live-gemini`, `--resume`, `-h/--help`.

```powershell
# 1. Dry-run (default — validates dataset & writes manifest only; zero API calls)
cd f:\CodeLens\server
npm run benchmark -- --dataset benchmark/datasets/sample-curated-v1.json --dry-run --run-id pilot-dry-01

# 2. Import locally curated external JSON slice (refuses to overwrite seed dataset)
npm run benchmark:import -- --input path\to\external-slice.json --output benchmark\datasets\curated-slice-v1.json

# 3. Condition A — Static-only with WSL2 Semgrep 1.190.0 enabled (Windows PowerShell)
$env:SEMGREP_USE_WSL="true"
$env:SEMGREP_WSL_DISTRO="Ubuntu"
$env:SEMGREP_WSL_BIN="/home/jatin_shrivastava/.local/share/codelens-semgrep-venv/bin/semgrep"
npm run benchmark -- --dataset benchmark/datasets/curated-slice-v1.json --modes static --execute --run-id exp-static-01

# 4. Conditions A/B/C — Live Gemini (PAID/QUOTA — explicit opt-in; repeat per trial t1..t5)
npm run benchmark -- --dataset benchmark/datasets/curated-slice-v1.json --modes ai,static,hybrid --live-gemini --concurrency 1 --run-id exp-single-t1

# 5. Resume interrupted run without duplicating completed (sampleId, mode) pairs
npm run benchmark -- --dataset benchmark/datasets/curated-slice-v1.json --modes ai,static,hybrid --live-gemini --resume --run-id exp-single-t1
```

**Programmatic-only options** (`server/benchmark/runner.js#runBenchmark` — not yet CLI flags):
- `multiFileIsolated: true` (**Condition E**)
- `pricing: { inputPerMillion, outputPerMillion }` (required for non-`null` `estimatedCostUsd`)
- `maxLineTolerance` (default `5`)
- `deadlineMs` (default `55000`; raised to `Math.max(deadlineMs, 110000)` for multi-file samples)

---

## 7. Official References

1. **NIST SAMATE / SARD Test Suites (Juliet v1.3):** https://samate.nist.gov/SARD/testsuites.php
2. **CVEfixes Paper:** Bhandari, G., Naseer, A., & Moonen, L. (2021). *CVEfixes: Automated Collection of Vulnerabilities and Their Fixes from Open-Source Software.* PROMISE '21. DOI: https://doi.org/10.1145/3475960.3475985
3. **CVEfixes Repository & Zenodo Record:** https://github.com/secureIT-project/CVEfixes | https://doi.org/10.5281/zenodo.4476563
4. **CrossVul v2.0 Zenodo Record:** Nikitopoulos, G., Dritsa, K., Louridas, P., & Mitropoulos, D. (2021). *Cross-Language Vulnerability Dataset with File Changes and Commit Messages (Version 2.0).* ESEC/FSE 2021. DOI: https://doi.org/10.5281/zenodo.4734050
5. **OWASP Benchmark Repositories:** https://github.com/OWASP-Benchmark/BenchmarkJava | https://github.com/OWASP-Benchmark/BenchmarkPython | https://github.com/OWASP-Benchmark/BenchmarkUtils
6. **Big-Vul Repository (MSR 2020):** Fan, J., Li, Y., Wang, S., & Nguyen, T. N. (2020). https://github.com/ZeoVan/MSR_20_Code_vulnerability_CSV_Dataset
7. **PrimeVul Repository & Preprint (ICSE 2025):** Ding, Y., et al. (2024/2025). *Vulnerability Detection with Code Language Models: How Far Are We?* https://github.com/DLVulDet/PrimeVul | https://arxiv.org/abs/2403.18624
8. **DiverseVul Repository (RAID 2023):** Chen, Y., et al. (2023). https://github.com/wagner-group/diversevul
9. **BugSwarm Repositories (ICSE 2019):** Tomassi, D. A., et al. (2019). https://github.com/BugSwarm/bugswarm | https://github.com/BugSwarm/client
10. **Defects4J Repository (ISSTA 2014):** Just, R., Jalali, D., & Ernst, M. D. (2014). https://github.com/rjust/defects4j

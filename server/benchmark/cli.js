#!/usr/bin/env node
const path = require('path');
const dotenv = require('dotenv');
const { loadDataset } = require('./datasetSchema');
const { runBenchmark } = require('./runner');

dotenv.config({ path: path.join(__dirname, '..', '.env') });

function parseArgs(argv) {
  const opts = {
    dataset: path.join(__dirname, 'datasets', 'sample-curated-v1.json'),
    modes: ['ai', 'static', 'hybrid'],
    runId: undefined,
    resultsRoot: undefined,
    dryRun: true,
    liveGemini: false,
    staticOnlyRun: false,
    resume: false,
    concurrency: 1,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dataset' && argv[i + 1]) opts.dataset = path.resolve(argv[++i]);
    else if (arg === '--modes' && argv[i + 1]) opts.modes = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (arg === '--run-id' && argv[i + 1]) opts.runId = argv[++i];
    else if (arg === '--results-dir' && argv[i + 1]) opts.resultsRoot = path.resolve(argv[++i]);
    else if (arg === '--concurrency' && argv[i + 1]) opts.concurrency = Number(argv[++i]);
    else if (arg === '--resume') opts.resume = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--execute') opts.dryRun = false;
    else if (arg === '--live-gemini') {
      opts.dryRun = false;
      opts.liveGemini = true;
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
    }
  }
  return opts;
}

function printHelp() {
  console.log(`CodeLens Benchmark Runner (Task 3.8)

Usage:
  npm run benchmark -- [options]

Options:
  --dataset <path>      Dataset JSON path (default: benchmark/datasets/sample-curated-v1.json)
  --modes <list>        Comma-separated modes: ai,static,hybrid (default: ai,static,hybrid)
  --run-id <id>         Explicit run identifier (refuses overwrite unless --resume)
  --results-dir <path>  Output directory root (default: benchmark/results)
  --concurrency <1-4>   Bounded worker concurrency (default: 1)
  --dry-run             Validate dataset & write manifest/plan only (DEFAULT)
  --execute             Execute non-AI modes (e.g. --modes static --execute)
  --live-gemini         Explicit opt-in required for real Gemini API calls
  --resume              Resume an existing run ID without duplicating completed pairs
  -h, --help            Show this help message
`);
}

(async () => {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const dataset = loadDataset(opts.dataset);
  const out = await runBenchmark({
    dataset,
    modes: opts.modes,
    runId: opts.runId,
    resultsRoot: opts.resultsRoot,
    dryRun: opts.dryRun,
    liveGemini: opts.liveGemini,
    resume: opts.resume,
    concurrency: opts.concurrency,
    onProgress: (p) => {
      console.log(JSON.stringify({ component: 'benchmark', sampleId: p.sampleId, mode: p.mode, status: p.status, durationMs: p.durationMs ?? null }));
    },
  });

  console.log(JSON.stringify({
    component: 'benchmark',
    outcome: 'completed',
    executionType: out.manifest.executionType,
    runId: out.runId,
    datasetId: dataset.datasetId,
    datasetHash: dataset.datasetHash,
    recordsWritten: out.recordsWritten,
    runDir: out.runDir,
  }, null, 2));
})().catch((err) => {
  console.error(`Benchmark error: ${err.message}`);
  process.exit(1);
});

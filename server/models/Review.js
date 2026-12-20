const mongoose = require('mongoose');

const FINDING_ORIGINS = ['ai', 'static', 'both'];
const FINDING_CONFIDENCES = ['low', 'medium', 'high'];
const ANALYSIS_MODES = ['ai', 'static', 'hybrid'];
const ANALYSIS_SCOPES = ['single', 'multi'];
const ANALYZER_STATUSES = ['completed', 'unavailable', 'skipped', 'failed'];
const REVIEW_FILE_STATUSES = ['completed', 'partial', 'skipped', 'unavailable', 'failed'];

// Shared nullable source-location fields matching canonical analyzer finding contract.
const findingLocationFields = {
  filePath: { type: String, default: '' },
  line: { type: Number, default: null },
  endLine: { type: Number, default: null },
  column: { type: Number, default: null },
  endColumn: { type: Number, default: null },
};

// Optional backward-compatible provenance fields shared across finding subdocuments.
// Note: `verified` stays distinct from `origin` and `confidence` so static findings
// are not automatically assumed to be confirmed defects.
const findingMetadataFields = {
  origin: { type: String, enum: FINDING_ORIGINS, default: 'ai' },
  sourceTool: { type: String, default: '' },
  ruleId: { type: String, default: '' },
  category: { type: String, default: '' },
  confidence: { type: String, enum: FINDING_CONFIDENCES, default: 'medium' },
  verified: { type: Boolean, default: false },
  ...findingLocationFields,
  codeSnippet: { type: String, default: '' },
};

const bugSchema = new mongoose.Schema(
  {
    description: { type: String, required: true },
    severity: { type: String, enum: ['low', 'medium', 'high'], default: 'medium' },
    ...findingMetadataFields,
  },
  { _id: false }
);

const suggestionSchema = new mongoose.Schema(
  {
    description: { type: String, required: true },
    example: { type: String, default: '' },
    ...findingMetadataFields,
  },
  { _id: false }
);

const improvementSchema = new mongoose.Schema(
  {
    description: { type: String, required: true },
    ...findingMetadataFields,
  },
  { _id: false }
);

const reviewResultSchema = new mongoose.Schema(
  {
    bugs: [bugSchema],
    suggestions: [suggestionSchema],
    improvements: [improvementSchema],
    score: { type: Number, min: 0, max: 100, default: 50 },
    summary: { type: String, default: '' },
  },
  { _id: false }
);

const analyzerRunSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    version: { type: String, default: '' },
    status: { type: String, enum: ANALYZER_STATUSES, required: true },
    durationMs: { type: Number, min: 0, default: null },
    findingCount: { type: Number, min: 0, default: 0 },
    rulePackId: { type: String, default: '' },
    rulePackHash: { type: String, default: '' },
    errorCode: { type: String, default: '' },
  },
  { _id: false }
);

const analysisTimingsSchema = new mongoose.Schema(
  {
    staticMs: { type: Number, min: 0, default: null },
    geminiMs: { type: Number, min: 0, default: null },
    reconcileMs: { type: Number, min: 0, default: null },
    totalMs: { type: Number, min: 0, default: null },
  },
  { _id: false }
);

const contextStatsSchema = new mongoose.Schema(
  {
    resolvedEdges: { type: Number, min: 0, default: 0 },
    truncatedFiles: { type: Number, min: 0, default: 0 },
    contextCharsTotal: { type: Number, min: 0, default: 0 },
  },
  { _id: false }
);

const analysisMetaSchema = new mongoose.Schema(
  {
    mode: { type: String, enum: ANALYSIS_MODES, default: 'ai' },
    modelUsed: { type: String, default: '' },
    promptVersion: { type: String, default: '' },
    analyzers: { type: [analyzerRunSchema], default: [] },
    timings: { type: analysisTimingsSchema, default: () => ({}) },
    contextStats: { type: contextStatsSchema, default: undefined },
  },
  { _id: false }
);

const reviewFileSummarySchema = new mongoose.Schema(
  {
    path: { type: String, required: true },
    language: { type: String, default: 'plaintext' },
    charCount: { type: Number, min: 0, default: 0 },
    status: { type: String, enum: REVIEW_FILE_STATUSES, default: 'completed' },
    errorCode: { type: String, default: '' },
    score: { type: Number, min: 0, max: 100, default: null },
  },
  { _id: false }
);

const reviewSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    filename: { type: String, default: 'untitled' },
    language: { type: String, default: 'javascript' },
    originalCode: { type: String, required: true },
    result: reviewResultSchema,
    analysisMeta: { type: analysisMetaSchema, default: undefined },
    analysisScope: { type: String, enum: ANALYSIS_SCOPES, default: 'single' },
    files: { type: [reviewFileSummarySchema], default: [] },
    source: {
      type: String,
      enum: ['paste', 'upload', 'github'],
      default: 'paste',
    },
    githubUrl: { type: String, default: '' },
  },
  { timestamps: true }
);

// Index for fast user history queries
reviewSchema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.model('Review', reviewSchema);

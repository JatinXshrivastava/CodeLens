const mongoose = require('mongoose');

const bugSchema = new mongoose.Schema(
  {
    line: { type: Number, default: null },
    description: { type: String, required: true },
    severity: { type: String, enum: ['low', 'medium', 'high'], default: 'medium' },
  },
  { _id: false }
);

const suggestionSchema = new mongoose.Schema(
  {
    description: { type: String, required: true },
    example: { type: String, default: '' },
  },
  { _id: false }
);

const improvementSchema = new mongoose.Schema(
  {
    description: { type: String, required: true },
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

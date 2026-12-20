const mongoose = require('mongoose');
const Review = require('../models/Review');

function isValidObjectId(id) {
  return mongoose.Types.ObjectId.isValid(id) && String(new mongoose.Types.ObjectId(id)) === id;
}

// ─── GET /api/history ─────────────────────────────────────────────────────────
const getHistory = async (req, res) => {
  try {
    const requestedPage = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 10));

    const total = await Review.countDocuments({ userId: req.user._id });
    const pages = total > 0 ? Math.ceil(total / limit) : 0;
    const page = pages > 0 ? Math.min(requestedPage, pages) : 1;
    const skip = (page - 1) * limit;

    const reviews = total > 0
      ? await Review.find({ userId: req.user._id })
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .select('filename language source result.score createdAt githubUrl')
      : [];

    res.json({
      reviews,
      pagination: { total, page, pages, limit },
    });
  } catch (err) {
    console.error('getHistory error:', err?.name || 'Error');
    res.status(500).json({ message: 'Failed to fetch review history.' });
  }
};

// ─── GET /api/history/stats ───────────────────────────────────────────────────
const getStats = async (req, res) => {
  try {
    const [aggregated] = await Review.aggregate([
      { $match: { userId: req.user._id } },
      {
        $project: {
          language: { $ifNull: ['$language', 'unknown'] },
          source: { $ifNull: ['$source', 'paste'] },
          // Exclude null/non-numeric scores (e.g., static-only reviews) from averages & distributions
          score: { $cond: [{ $isNumber: '$result.score' }, '$result.score', null] },
        },
      },
      {
        $facet: {
          summary: [
            {
              $group: {
                _id: null,
                totalReviews: { $sum: 1 },
                avgScore: { $avg: '$score' },
                excellent: {
                  $sum: {
                    $cond: [{ $and: [{ $isNumber: '$score' }, { $gte: ['$score', 80] }] }, 1, 0],
                  },
                },
                good: {
                  $sum: {
                    $cond: [
                      { $and: [{ $isNumber: '$score' }, { $gte: ['$score', 60] }, { $lt: ['$score', 80] }] },
                      1,
                      0,
                    ],
                  },
                },
                average: {
                  $sum: {
                    $cond: [
                      { $and: [{ $isNumber: '$score' }, { $gte: ['$score', 40] }, { $lt: ['$score', 60] }] },
                      1,
                      0,
                    ],
                  },
                },
                poor: {
                  $sum: {
                    $cond: [{ $and: [{ $isNumber: '$score' }, { $lt: ['$score', 40] }] }, 1, 0],
                  },
                },
              },
            },
          ],
          languages: [
            { $group: { _id: '$language', count: { $sum: 1 } } },
            { $sort: { count: -1, _id: 1 } },
          ],
          sources: [
            { $group: { _id: '$source', count: { $sum: 1 } } },
          ],
        },
      },
    ]);

    const summary = aggregated?.summary?.[0];
    const totalReviews = summary?.totalReviews || 0;
    const avgScore = totalReviews > 0 ? Math.round(summary.avgScore || 0) : 0;

    const languageDistribution = {};
    for (const entry of aggregated?.languages || []) {
      if (entry._id) languageDistribution[entry._id] = entry.count;
    }

    const topLanguage = aggregated?.languages?.[0]?._id || 'N/A';

    const sourceDistribution = {};
    for (const entry of aggregated?.sources || []) {
      if (entry._id) sourceDistribution[entry._id] = entry.count;
    }

    const scoreDistribution = {
      excellent: summary?.excellent || 0,
      good: summary?.good || 0,
      average: summary?.average || 0,
      poor: summary?.poor || 0,
    };

    res.json({
      totalReviews,
      avgScore,
      topLanguage,
      languageDistribution,
      sourceDistribution,
      scoreDistribution,
    });
  } catch (err) {
    console.error('getStats error:', err?.name || 'Error');
    res.status(500).json({ message: 'Failed to fetch statistics.' });
  }
};

// ─── GET /api/history/:id ─────────────────────────────────────────────────────
const getReviewById = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid review ID.' });
    }

    const review = await Review.findOne({ _id: req.params.id, userId: req.user._id });
    if (!review) return res.status(404).json({ message: 'Review not found.' });
    res.json(review);
  } catch (err) {
    console.error('getReviewById error:', err?.name || 'Error');
    res.status(500).json({ message: 'Failed to fetch review.' });
  }
};

// ─── DELETE /api/history/:id ──────────────────────────────────────────────────
const deleteReview = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid review ID.' });
    }

    const review = await Review.findOneAndDelete({ _id: req.params.id, userId: req.user._id });
    if (!review) return res.status(404).json({ message: 'Review not found.' });
    res.json({ message: 'Review deleted successfully.' });
  } catch (err) {
    console.error('deleteReview error:', err?.name || 'Error');
    res.status(500).json({ message: 'Failed to delete review.' });
  }
};

module.exports = { getHistory, getStats, getReviewById, deleteReview };

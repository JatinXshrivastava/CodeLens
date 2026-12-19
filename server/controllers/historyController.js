const Review = require('../models/Review');

// ─── GET /api/history ─────────────────────────────────────────────────────────
const getHistory = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit) || 10));
    const skip = (page - 1) * limit;

    const [total, reviews] = await Promise.all([
      Review.countDocuments({ userId: req.user._id }),
      Review.find({ userId: req.user._id })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .select('filename language source result.score createdAt githubUrl'),
    ]);

    res.json({
      reviews,
      pagination: { total, page, pages: Math.ceil(total / limit), limit },
    });
  } catch (err) {
    console.error('getHistory error:', err);
    res.status(500).json({ message: 'Failed to fetch review history.' });
  }
};

// ─── GET /api/history/stats ───────────────────────────────────────────────────
const getStats = async (req, res) => {
  try {
    const reviews = await Review.find({ userId: req.user._id })
      .select('result.score language source createdAt');

    const totalReviews = reviews.length;
    const avgScore = totalReviews > 0
      ? Math.round(reviews.reduce((sum, r) => sum + (r.result?.score || 0), 0) / totalReviews)
      : 0;

    const languageCount = reviews.reduce((acc, r) => {
      acc[r.language] = (acc[r.language] || 0) + 1;
      return acc;
    }, {});

    const topLanguage = Object.entries(languageCount).sort((a, b) => b[1] - a[1])[0]?.[0] || 'N/A';

    const sourceCount = reviews.reduce((acc, r) => {
      acc[r.source] = (acc[r.source] || 0) + 1;
      return acc;
    }, {});

    // Score distribution
    const scoreDistribution = { excellent: 0, good: 0, average: 0, poor: 0 };
    reviews.forEach((r) => {
      const score = r.result?.score || 0;
      if (score >= 80) scoreDistribution.excellent++;
      else if (score >= 60) scoreDistribution.good++;
      else if (score >= 40) scoreDistribution.average++;
      else scoreDistribution.poor++;
    });

    res.json({ totalReviews, avgScore, topLanguage, languageDistribution: languageCount, sourceDistribution: sourceCount, scoreDistribution });
  } catch (err) {
    console.error('getStats error:', err);
    res.status(500).json({ message: 'Failed to fetch statistics.' });
  }
};

// ─── GET /api/history/:id ─────────────────────────────────────────────────────
const getReviewById = async (req, res) => {
  try {
    const review = await Review.findOne({ _id: req.params.id, userId: req.user._id });
    if (!review) return res.status(404).json({ message: 'Review not found.' });
    res.json(review);
  } catch (err) {
    console.error('getReviewById error:', err);
    res.status(500).json({ message: 'Failed to fetch review.' });
  }
};

// ─── DELETE /api/history/:id ──────────────────────────────────────────────────
const deleteReview = async (req, res) => {
  try {
    const review = await Review.findOneAndDelete({ _id: req.params.id, userId: req.user._id });
    if (!review) return res.status(404).json({ message: 'Review not found.' });
    res.json({ message: 'Review deleted successfully.' });
  } catch (err) {
    console.error('deleteReview error:', err);
    res.status(500).json({ message: 'Failed to delete review.' });
  }
};

module.exports = { getHistory, getStats, getReviewById, deleteReview };

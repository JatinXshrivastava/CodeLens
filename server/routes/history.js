const express = require('express');
const router = express.Router();
const authMiddleware = require('../middleware/authMiddleware');
const { getHistory, getStats, getReviewById, deleteReview } = require('../controllers/historyController');

router.get('/', authMiddleware, getHistory);
router.get('/stats', authMiddleware, getStats);
router.get('/:id', authMiddleware, getReviewById);
router.delete('/:id', authMiddleware, deleteReview);

module.exports = router;

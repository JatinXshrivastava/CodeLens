const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const router = express.Router();
const authMiddleware = require('../middleware/authMiddleware');
const {
  analyzeFromText,
  analyzeFromUpload,
  fetchGitHubFiles,
  analyzeGitHubFile,
} = require('../controllers/analyzeController');

// Ensure uploads directory exists
const uploadsDir = path.join(__dirname, '../uploads');
fs.mkdirSync(uploadsDir, { recursive: true });

// Multer configuration
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsDir),
  filename: (req, file, cb) => cb(null, `${Date.now()}-${file.originalname}`),
});

const upload = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024 }, // 2 MB
});

router.post('/', authMiddleware, analyzeFromText);
router.post('/upload', authMiddleware, upload.single('file'), analyzeFromUpload);
router.post('/github', authMiddleware, fetchGitHubFiles);
router.post('/github/file', authMiddleware, analyzeGitHubFile);

module.exports = router;

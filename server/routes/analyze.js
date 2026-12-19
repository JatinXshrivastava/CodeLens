const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const router = express.Router();
const authMiddleware = require('../middleware/authMiddleware');
const { CODE_EXTENSIONS } = require('../services/githubService');
const {
  analyzeFromText,
  analyzeFromUpload,
  fetchGitHubFiles,
  analyzeGitHubFile,
} = require('../controllers/analyzeController');

const MAX_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB
const SAFE_EXT_RE = /^\.[a-z0-9]{1,10}$/;

const UPLOAD_EXTENSIONS = new Set([
  ...CODE_EXTENSIONS,
  '.mjs', '.cjs', '.hpp', '.cc', '.xml', '.toml', '.txt',
]);

// Ensure uploads directory exists
const uploadsDir = path.join(__dirname, '../uploads');
fs.mkdirSync(uploadsDir, { recursive: true });

// Multer configuration using random safe temporary filenames
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsDir),
  filename: (req, file, cb) => {
    const rawExt = path.extname(path.basename(file.originalname || '')).toLowerCase();
    const safeExt = SAFE_EXT_RE.test(rawExt) && UPLOAD_EXTENSIONS.has(rawExt) ? rawExt : '.tmp';
    cb(null, `${crypto.randomUUID()}${safeExt}`);
  },
});

const fileFilter = (req, file, cb) => {
  const safeName = path.basename(file.originalname || '');
  const ext = path.extname(safeName).toLowerCase();

  if (!ext || !UPLOAD_EXTENSIONS.has(ext)) {
    const err = new Error(
      `Unsupported file type "${ext || 'unknown'}". Please upload a supported source code file.`
    );
    err.statusCode = 400;
    return cb(err, false);
  }

  return cb(null, true);
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
  },
});

const handleSingleUpload = (req, res, next) => {
  upload.single('file')(req, res, (err) => {
    if (!err) return next();

    // Ensure no stray temp file lingers if Multer errors mid-request
    if (req.file?.path) {
      try {
        if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      } catch (_) {}
    }

    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ message: 'File is too large. Maximum allowed size is 2 MB.' });
      }
      if (err.code === 'LIMIT_FILE_COUNT') {
        return res.status(400).json({ message: 'Only one file can be uploaded at a time.' });
      }
      if (err.code === 'LIMIT_UNEXPECTED_FILE') {
        return res.status(400).json({ message: 'Unexpected upload field. Use field name "file".' });
      }
      return res.status(400).json({ message: err.message || 'File upload failed.' });
    }

    return res.status(err.statusCode || 400).json({ message: err.message || 'File upload failed.' });
  });
};

router.post('/', authMiddleware, analyzeFromText);
router.post('/upload', authMiddleware, handleSingleUpload, analyzeFromUpload);
router.post('/github', authMiddleware, fetchGitHubFiles);
router.post('/github/file', authMiddleware, analyzeGitHubFile);

module.exports = router;

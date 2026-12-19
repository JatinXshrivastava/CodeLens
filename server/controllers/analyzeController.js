const fs = require('fs');
const { analyzeCode } = require('../services/geminiService');
const { fetchRepoContents, fetchFileContent, detectLanguage } = require('../services/githubService');
const Review = require('../models/Review');

function detectLangFromFilename(filename) {
  if (!filename || !filename.includes('.')) return 'plaintext';
  const ext = filename.substring(filename.lastIndexOf('.')).toLowerCase();
  const map = {
    '.js': 'javascript', '.jsx': 'javascript', '.ts': 'typescript', '.tsx': 'typescript',
    '.py': 'python', '.java': 'java', '.cpp': 'cpp', '.c': 'c', '.cs': 'csharp',
    '.go': 'go', '.rb': 'ruby', '.php': 'php', '.swift': 'swift', '.kt': 'kotlin',
    '.rs': 'rust', '.scala': 'scala', '.html': 'html', '.css': 'css', '.scss': 'scss',
    '.sql': 'sql', '.sh': 'bash', '.r': 'r', '.lua': 'lua', '.dart': 'dart',
    '.json': 'json', '.yaml': 'yaml', '.yml': 'yaml', '.vue': 'vue',
  };
  return map[ext] || 'plaintext';
}

// ─── POST /api/analyze ────────────────────────────────────────────────────────
const analyzeFromText = async (req, res) => {
  try {
    const { code, language, filename } = req.body;

    if (!code || code.trim().length === 0) {
      return res.status(400).json({ message: 'Code content is required.' });
    }
    if (code.length > 60000) {
      return res.status(400).json({ message: 'Code is too long. Maximum 60,000 characters.' });
    }

    const lang = language || detectLangFromFilename(filename) || 'javascript';
    const result = await analyzeCode(code, lang, filename || 'untitled');

    const review = await Review.create({
      userId: req.user._id,
      filename: filename || 'untitled',
      language: lang,
      originalCode: code,
      result,
      source: 'paste',
    });

    res.json({ reviewId: review._id, filename: review.filename, language: lang, result, createdAt: review.createdAt });
  } catch (err) {
    console.error('analyzeFromText error:', err);
    res.status(500).json({ message: err.message || 'Code analysis failed.' });
  }
};

// ─── POST /api/analyze/upload ─────────────────────────────────────────────────
const analyzeFromUpload = async (req, res) => {
  // Safe temp-file cleanup helper
  const cleanup = (filePath) => {
    try { if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch (_) {}
  };

  try {
    if (!req.file) {
      return res.status(400).json({ message: 'No file was uploaded.' });
    }

    let code;
    try {
      code = fs.readFileSync(req.file.path, 'utf-8');
      cleanup(req.file.path); // remove temp file immediately after a successful read
    } catch (readErr) {
      cleanup(req.file.path); // ensure cleanup even on read failure
      return res.status(422).json({ message: 'Could not read the uploaded file. Ensure it is a plain-text source file.' });
    }

    if (code.length > 60000) {
      return res.status(400).json({ message: 'File is too large. Maximum 60,000 characters.' });
    }

    const filename = req.file.originalname;
    const language = detectLangFromFilename(filename);
    const result = await analyzeCode(code, language, filename);

    const review = await Review.create({
      userId: req.user._id,
      filename,
      language,
      originalCode: code,
      result,
      source: 'upload',
    });

    res.json({ reviewId: review._id, filename, language, result, createdAt: review.createdAt });
  } catch (err) {
    console.error('analyzeFromUpload error:', err);
    res.status(500).json({ message: err.message || 'File analysis failed.' });
  }
};

// ─── POST /api/analyze/github ─────────────────────────────────────────────────
const fetchGitHubFiles = async (req, res) => {
  try {
    const { url, path: filePath } = req.body;
    if (!url) return res.status(400).json({ message: 'GitHub URL is required.' });

    const data = await fetchRepoContents(url, filePath || '');
    res.json(data);
  } catch (err) {
    console.error('fetchGitHubFiles error:', err);
    res.status(400).json({ message: err.message || 'Failed to access GitHub repository.' });
  }
};

// ─── POST /api/analyze/github/file ───────────────────────────────────────────
const analyzeGitHubFile = async (req, res) => {
  try {
    const { downloadUrl, filename, githubUrl } = req.body;
    if (!downloadUrl || !filename) {
      return res.status(400).json({ message: 'downloadUrl and filename are required.' });
    }

    const code = await fetchFileContent(downloadUrl);
    if (typeof code !== 'string' || code.length === 0) {
      return res.status(400).json({ message: 'Could not read file content. File may be binary.' });
    }
    if (code.length > 60000) {
      return res.status(400).json({ message: 'File too large for analysis. Max 60,000 characters.' });
    }

    const language = detectLanguage(filename);
    const result = await analyzeCode(code, language, filename);

    const review = await Review.create({
      userId: req.user._id,
      filename,
      language,
      originalCode: code,
      result,
      source: 'github',
      githubUrl: githubUrl || '',
    });

    res.json({ reviewId: review._id, filename, language, result, code, createdAt: review.createdAt });
  } catch (err) {
    console.error('analyzeGitHubFile error:', err);
    res.status(500).json({ message: err.message || 'GitHub file analysis failed.' });
  }
};

module.exports = { analyzeFromText, analyzeFromUpload, fetchGitHubFiles, analyzeGitHubFile };

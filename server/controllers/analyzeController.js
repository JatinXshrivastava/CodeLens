const fs = require('fs');
const path = require('path');
const { analyzeCode, MAX_CODE_LENGTH } = require('../services/geminiService');
const {
  fetchRepoContents,
  fetchRepoFile,
  detectLanguage,
  parseGitHubUrl,
  parseRawGitHubUrl,
} = require('../services/githubService');
const Review = require('../models/Review');

function detectLangFromFilename(filename) {
  if (!filename || !filename.includes('.')) return 'plaintext';
  const ext = path.extname(filename).toLowerCase();
  const map = {
    '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript', '.jsx': 'javascript',
    '.ts': 'typescript', '.tsx': 'typescript',
    '.py': 'python', '.java': 'java', '.cpp': 'cpp', '.cc': 'cpp', '.hpp': 'cpp',
    '.c': 'c', '.h': 'c', '.cs': 'csharp',
    '.go': 'go', '.rb': 'ruby', '.php': 'php', '.swift': 'swift', '.kt': 'kotlin',
    '.rs': 'rust', '.scala': 'scala', '.html': 'html', '.css': 'css', '.scss': 'scss',
    '.sql': 'sql', '.sh': 'bash', '.bash': 'bash', '.r': 'r', '.lua': 'lua', '.dart': 'dart',
    '.json': 'json', '.yaml': 'yaml', '.yml': 'yaml', '.vue': 'vue', '.svelte': 'svelte',
    '.xml': 'xml', '.toml': 'toml', '.txt': 'plaintext',
  };
  return map[ext] || 'plaintext';
}

function isBinaryBuffer(buffer) {
  if (buffer.includes(0)) return true;
  const sampleLength = Math.min(buffer.length, 8192);
  let suspiciousCount = 0;
  for (let i = 0; i < sampleLength; i++) {
    const byte = buffer[i];
    // Flag ASCII control characters other than tab (9), LF (10), CR (13)
    if (byte < 32 && byte !== 9 && byte !== 10 && byte !== 13) {
      suspiciousCount++;
    }
  }
  return sampleLength > 0 && suspiciousCount / sampleLength > 0.1;
}

function cleanupTempFile(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch (_) {}
}

// ─── POST /api/analyze ────────────────────────────────────────────────────────
const analyzeFromText = async (req, res) => {
  try {
    const { code, language, filename } = req.body;

    if (typeof code !== 'string' || code.trim().length === 0) {
      return res.status(400).json({ message: 'Code content is required.' });
    }
    if (code.length > MAX_CODE_LENGTH) {
      return res.status(400).json({ message: 'Code is too long. Maximum 60,000 characters.' });
    }

    const safeFilename = filename ? path.basename(String(filename)).trim() || 'untitled' : 'untitled';
    const lang = language || detectLangFromFilename(safeFilename) || 'javascript';
    const result = await analyzeCode(code, lang, safeFilename);

    const review = await Review.create({
      userId: req.user._id,
      filename: safeFilename,
      language: lang,
      originalCode: code,
      result,
      source: 'paste',
    });

    res.json({ reviewId: review._id, filename: review.filename, language: lang, result, createdAt: review.createdAt });
  } catch (err) {
    console.error('analyzeFromText error:', err?.statusCode || err?.name || 'Error');
    const status = err.statusCode || 500;
    res.status(status).json({ message: err.message || 'Code analysis failed.' });
  }
};

// ─── POST /api/analyze/upload ─────────────────────────────────────────────────
const analyzeFromUpload = async (req, res) => {
  const tempPath = req.file?.path;
  try {
    if (!req.file) {
      return res.status(400).json({ message: 'No file was uploaded.' });
    }

    let buffer;
    try {
      buffer = fs.readFileSync(tempPath);
    } catch {
      return res.status(422).json({ message: 'Could not read the uploaded file. Ensure it is a plain-text source file.' });
    } finally {
      cleanupTempFile(tempPath);
    }

    if (buffer.length === 0) {
      return res.status(400).json({ message: 'Uploaded file is empty.' });
    }
    if (isBinaryBuffer(buffer)) {
      return res.status(400).json({ message: 'Binary files are not supported. Please upload a plain-text source code file.' });
    }

    const code = buffer.toString('utf-8');
    if (code.trim().length === 0) {
      return res.status(400).json({ message: 'Uploaded file contains no code to analyze.' });
    }
    if (code.length > MAX_CODE_LENGTH) {
      return res.status(400).json({ message: 'File is too large. Maximum 60,000 characters.' });
    }

    const filename = path.basename(req.file.originalname || 'uploaded-file');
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
    cleanupTempFile(tempPath);
    console.error('analyzeFromUpload error:', err?.statusCode || err?.name || 'Error');
    const status = err.statusCode || 500;
    res.status(status).json({ message: err.message || 'File analysis failed.' });
  }
};

// ─── POST /api/analyze/github ─────────────────────────────────────────────────
const fetchGitHubFiles = async (req, res) => {
  try {
    const { url, path: filePath, branch } = req.body;
    if (typeof url !== 'string' || !url.trim()) {
      return res.status(400).json({ message: 'GitHub URL is required.' });
    }

    const data = await fetchRepoContents(url, filePath || '', branch);
    res.json(data);
  } catch (err) {
    console.error('fetchGitHubFiles error:', err?.statusCode || err?.name || 'Error');
    const status = err.statusCode || 400;
    res.status(status).json({ message: err.message || 'Failed to access GitHub repository.' });
  }
};

// ─── POST /api/analyze/github/file ───────────────────────────────────────────
const analyzeGitHubFile = async (req, res) => {
  try {
    const { owner, repo, branch, path: filePath, filename, githubUrl, downloadUrl } = req.body;

    let target;
    if (owner && repo && filePath) {
      target = { owner, repo, branch, path: filePath };
    } else if (githubUrl && filePath) {
      const parsedRepo = parseGitHubUrl(githubUrl);
      target = { owner: parsedRepo.owner, repo: parsedRepo.repo, branch, path: filePath };
    } else if (downloadUrl) {
      // Backward compatibility without ever fetching user-supplied URLs directly
      target = parseRawGitHubUrl(downloadUrl);
    } else {
      return res.status(400).json({ message: 'Repository owner, repo, and file path are required.' });
    }

    const code = await fetchRepoFile(target);
    if (typeof code !== 'string' || code.trim().length === 0) {
      return res.status(400).json({ message: 'Could not read file content. File may be empty or binary.' });
    }
    if (code.length > MAX_CODE_LENGTH) {
      return res.status(400).json({ message: 'File too large for analysis. Max 60,000 characters.' });
    }

    const safeFilename = path.basename(filename || target.path);
    const language = detectLanguage(safeFilename);
    const result = await analyzeCode(code, language, safeFilename);
    const safeGithubUrl = `https://github.com/${target.owner}/${target.repo}`;

    const review = await Review.create({
      userId: req.user._id,
      filename: safeFilename,
      language,
      originalCode: code,
      result,
      source: 'github',
      githubUrl: safeGithubUrl,
    });

    res.json({ reviewId: review._id, filename: safeFilename, language, result, code, createdAt: review.createdAt });
  } catch (err) {
    console.error('analyzeGitHubFile error:', err?.statusCode || err?.name || 'Error');
    const status = err.statusCode || 500;
    res.status(status).json({ message: err.message || 'GitHub file analysis failed.' });
  }
};

module.exports = { analyzeFromText, analyzeFromUpload, fetchGitHubFiles, analyzeGitHubFile };

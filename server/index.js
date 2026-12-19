const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const mongoose = require('mongoose');
const path = require('path');

dotenv.config();

// ─── Startup Configuration Validation ────────────────────────────────────────
if (!process.env.JWT_SECRET || !process.env.JWT_SECRET.trim()) {
  console.error('❌ Missing required environment variable: JWT_SECRET. Add it to server/.env and restart.');
  process.exit(1);
}

const geminiKey = process.env.GEMINI_API_KEY?.trim();
if (!geminiKey || geminiKey === 'your_google_gemini_api_key_here' || geminiKey === 'your_gemini_api_key_here') {
  console.warn('⚠️  GEMINI_API_KEY is not configured. Code analysis endpoints will return an error until it is set.');
}

const authRoutes = require('./routes/auth');
const analyzeRoutes = require('./routes/analyze');
const historyRoutes = require('./routes/history');

const app = express();
const PORT = process.env.PORT || 5000;

// ─── Middleware ───────────────────────────────────────────────────────────────
app.use(cors({
  origin: ['http://localhost:5173', 'http://localhost:3000'],
  credentials: true,
}));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// ─── Routes ──────────────────────────────────────────────────────────────────
app.use('/api/auth', authRoutes);
app.use('/api/analyze', analyzeRoutes);
app.use('/api/history', historyRoutes);

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'OK', timestamp: new Date().toISOString(), version: '1.0.0' });
});

// ─── Global Error Handler ─────────────────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error('❌ Unhandled error:', err.stack);
  res.status(500).json({
    message: 'Internal server error',
    error: process.env.NODE_ENV === 'development' ? err.message : 'Something went wrong',
  });
});

// ─── Database + Start ─────────────────────────────────────────────────────────
const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/codereview';

mongoose
  .connect(MONGO_URI)
  .then(() => {
    console.log('✅ Connected to MongoDB');
    app.listen(PORT, () => {
      console.log(`🚀 Server running → http://localhost:${PORT}`);
      console.log(`📖 Health check  → http://localhost:${PORT}/api/health`);
    });
  })
  .catch(() => {
    console.error('❌ MongoDB connection failed. Verify MONGO_URI and ensure MongoDB is running.');
    process.exit(1);
  });

module.exports = app;

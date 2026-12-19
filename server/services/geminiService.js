const { GoogleGenerativeAI } = require('@google/generative-ai');

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
const model = genAI.getGenerativeModel({ 
  model: process.env.GEMINI_MODEL || "gemini-flash-latest",
});

const SYSTEM_PROMPT = `You are an expert senior software engineer and code reviewer with 15+ years of experience. Your job is to provide thorough, actionable, and constructive code reviews.

Analyze the provided code for:
1. BUGS — Actual bugs, logical errors, security vulnerabilities (SQL injection, XSS, etc.), concurrency issues.
2. SUGGESTIONS — Actionable improvements for performance, architecture, naming, error handling.
3. IMPROVEMENTS — Readability enhancements, code simplification, refactoring opportunities.
4. SCORE — Rate 0–100 (90-100: Production-ready, 0-29: Poor quality).
5. SUMMARY — Brief 2-3 sentence overall assessment.

IMPORTANT: Return ONLY valid JSON. Strictly follow this schema:
{
  "bugs": [
    {"line": number, "description": "string", "severity": "low|medium|high"}
  ],
  "suggestions": [
    {"description": "string", "example": "string"}
  ],
  "improvements": [
    {"description": "string"}
  ],
  "score": number,
  "summary": "string"
}

If no bugs exist, return an empty bugs array. Same for suggestions and improvements.`;

/**
 * Analyze code using Gemini and return structured review results.
 * @param {string} code - The source code to analyze
 * @param {string} language - Programming language
 * @param {string} filename - File name for context
 * @returns {Promise<{bugs, suggestions, improvements, score, summary}>}
 */
async function analyzeCode(code, language = 'unknown', filename = 'unknown') {
  if (!process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY === 'your_gemini_api_key_here') {
    throw new Error('Gemini API key is not configured. Please add your GEMINI_API_KEY to server/.env and restart the server.');
  }

  const prompt = `${SYSTEM_PROMPT}\n\nPlease review the following ${language} code from file "${filename}":\n\n\`\`\`${language}\n${code}\n\`\`\``;

  try {
    const result = await model.generateContent(prompt);
    const response = await result.response;
    let content = response.text();

    // Robust JSON extraction (removes markdown code fences if present)
    if (content.includes('```')) {
      content = content.replace(/```json/g, '').replace(/```/g, '').trim();
    }

    const parsedResult = JSON.parse(content);

    // Normalize and validate result
    return {
      bugs: Array.isArray(parsedResult.bugs) ? parsedResult.bugs.slice(0, 20) : [],
      suggestions: Array.isArray(parsedResult.suggestions) ? parsedResult.suggestions.slice(0, 15) : [],
      improvements: Array.isArray(parsedResult.improvements) ? parsedResult.improvements.slice(0, 15) : [],
      score: typeof parsedResult.score === 'number' ? Math.min(100, Math.max(0, Math.round(parsedResult.score))) : 50,
      summary: typeof parsedResult.summary === 'string' ? parsedResult.summary : 'Code analysis complete.',
    };
  } catch (error) {
    console.error('Gemini Analysis Error:', error);
    throw new Error('Failed to analyze code with Gemini. ' + error.message);
  }
}

module.exports = { analyzeCode };

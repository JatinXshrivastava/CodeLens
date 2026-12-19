# CodeLens AI 🔍

**CodeLens AI** is a full-stack, AI-powered code review assistant that analyzes source code using **Google Gemini** and returns structured, actionable feedback — including bug detection, security issues, improvement suggestions, code quality scoring, and an executive summary.

You can analyze code by **pasting it into the built-in Monaco Editor**, **uploading a file**, or **browsing any GitHub repository** directly from the dashboard. All reviews are saved to MongoDB per user account so you can revisit history, track stats, and export reports as PDF.

---

## ✨ Features

- **AI-Powered Code Review (Google Gemini)**
  - Detects bugs, logical errors, security vulnerabilities, and concurrency issues with **line numbers** and **severity levels** (`low`, `medium`, `high`).
  - Provides actionable **suggestions** with code examples.
  - Lists readability, simplification, and refactoring **improvements**.
  - Generates an overall **quality score (0–100)** visualized with an animated score gauge.
  - Writes a concise 2–3 sentence **overall summary**.
- **3 Ways to Submit Code**
  - **Paste Code:** Full Monaco Editor with syntax highlighting, language selector (17+ languages), and optional filename.
  - **Upload File:** Drag-and-drop or browse local source files (max **2 MB** / **60,000 characters**). Temporary files are automatically deleted from the server right after reading.
  - **GitHub Repository Browser:** Paste a GitHub repo URL, navigate folders, and analyze supported source files (40+ extensions supported).
- **Authentication & User Accounts**
  - Register, log in, and view profile with **JWT authentication** (7-day expiration).
  - Passwords hashed with **bcryptjs** (12 salt rounds).
  - Protected dashboard routes with automatic redirect on `401 Unauthorized`.
- **Review History & Statistics**
  - Paginated history of past reviews stored in MongoDB.
  - Summary stats: total reviews, average score, top language, and score/language/source distributions.
  - Re-open any previous review in the analyzer or delete it.
- **PDF Report Export**
  - One-click export of the review panel to a styled PDF (`codelens-review-<filename>.pdf`) using `html2canvas` + `jsPDF`.
- **Modern UI**
  - Responsive split-panel workspace with dark/light mode toggle, collapsible sidebar, smooth Framer Motion animations, and toast notifications.

---

## 🧰 Tech Stack

| Layer | Technologies |
| --- | --- |
| **Frontend (`client/`)** | React 18, Vite 5, Tailwind CSS, PostCSS, React Router v6, Monaco Editor (`@monaco-editor/react`), Axios, Framer Motion, Lucide React, React Dropzone, React Hot Toast, jsPDF, html2canvas, Marked |
| **Backend (`server/`)** | Node.js, Express 4, MongoDB, Mongoose 8, Google Generative AI (`@google/generative-ai`), JSON Web Tokens (`jsonwebtoken`), `bcryptjs`, Multer, CORS, dotenv, Axios, Nodemon |

---

## 📁 Project Structure

```text
CodeLens/
├── .gitignore
├── Readme.md
├── client/                        # React + Vite frontend
│   ├── index.html
│   ├── package.json
│   ├── postcss.config.js
│   ├── tailwind.config.js
│   ├── vite.config.js             # Proxies /api -> http://127.0.0.1:5000
│   └── src/
│       ├── App.jsx                # Routing & toast notifications
│       ├── main.jsx
│       ├── index.css
│       ├── context/
│       │   └── AuthContext.jsx    # Auth state & JWT handling
│       ├── pages/
│       │   ├── LoginPage.jsx
│       │   ├── RegisterPage.jsx
│       │   └── DashboardPage.jsx
│       ├── components/
│       │   ├── CodeInput/
│       │   │   └── CodeInputPanel.jsx   # Paste, Upload & GitHub tabs
│       │   ├── ReviewPanel/
│       │   │   ├── ReviewPanel.jsx      # Results & PDF export
│       │   │   └── ScoreGauge.jsx       # Animated 0–100 score gauge
│       │   ├── History/
│       │   │   └── HistoryPanel.jsx     # Paginated history & stats
│       │   ├── Layout/
│       │   │   └── Sidebar.jsx
│       │   └── common/
│       │       ├── LoadingOverlay.jsx
│       │       └── ProtectedRoute.jsx
│       └── utils/
│           └── api.js             # Axios instance & API helpers
└── server/                        # Node.js + Express backend
    ├── index.js                   # Express app, middleware & MongoDB startup
    ├── .env.example               # Example environment variables (see note below)
    ├── package.json
    ├── controllers/
    │   ├── analyzeController.js
    │   ├── authController.js
    │   └── historyController.js
    ├── middleware/
    │   └── authMiddleware.js      # Bearer JWT verification
    ├── models/
    │   ├── Review.js
    │   └── User.js
    ├── routes/
    │   ├── analyze.js
    │   ├── auth.js
    │   └── history.js
    ├── services/
    │   ├── geminiService.js       # Google Gemini integration
    │   └── githubService.js       # GitHub REST API integration
    └── uploads/                   # Temporary upload folder (auto-created & gitignored)
```

---

## 📋 Prerequisites

Before setting up CodeLens AI on a new machine, install / obtain the following:

1. **Node.js (v18 LTS or newer)** and **npm** — [Download Node.js](https://nodejs.org/)
   - Verify installation:
     ```bash
     node -v
     npm -v
     ```
2. **Git** — [Download Git](https://git-scm.com/)
3. **MongoDB** (choose one):
   - **Local MongoDB Community Server** running on `mongodb://127.0.0.1:27017` — [Install MongoDB](https://www.mongodb.com/docs/manual/installation/)
   - **MongoDB Atlas** (free cloud cluster) — [Create a cluster](https://www.mongodb.com/cloud/atlas)
4. **Google Gemini API Key** — free tier available at [Google AI Studio](https://aistudio.google.com/apikey)
5. **GitHub Personal Access Token *(Optional)*** — only needed for analyzing private repositories or avoiding GitHub's unauthenticated rate limit (60 requests/hour). Generate one under **GitHub → Settings → Developer settings → Personal access tokens**.

---

## 🚀 First-Time Setup Guide (For New Users)

### 1. Clone the repository

```bash
git clone <your-repository-url>
cd CodeLens
```

### 2. Install Backend Dependencies

```bash
cd server
npm install
```

### 3. Configure Environment Variables (`server/.env`)

Create a `.env` file inside the `server/` directory (`server/.env`):

```env
PORT=5000
MONGO_URI=mongodb://127.0.0.1:27017/codereview
JWT_SECRET=replace_this_with_a_long_random_secret_at_least_32_characters
GEMINI_API_KEY=your_google_gemini_api_key_here
GEMINI_MODEL=gemini-flash-latest
GITHUB_TOKEN=your_github_token_here_optional
NODE_ENV=development
```

> **Important Note on `server/.env.example`:** The existing `server/.env.example` file contains older `OPENAI_API_KEY` and `OPENAI_MODEL` placeholders, but the backend (`server/services/geminiService.js`) actually uses **`GEMINI_API_KEY`** and **`GEMINI_MODEL`** via Google's `@google/generative-ai` SDK. Make sure to put `GEMINI_API_KEY` in your `server/.env`.

| Variable | Required | Default | Description |
| --- | :---: | --- | --- |
| `PORT` | No | `5000` | Port the Express backend listens on |
| `MONGO_URI` | No | `mongodb://127.0.0.1:27017/codereview` | MongoDB local or Atlas connection string |
| `JWT_SECRET` | **Yes** | — | Secret used to sign & verify JWT tokens (use 32+ random characters) |
| `GEMINI_API_KEY` | **Yes** | — | Your Google Gemini API key from Google AI Studio |
| `GEMINI_MODEL` | No | `gemini-flash-latest` | Gemini model name to use for reviews |
| `GITHUB_TOKEN` | No | — | Optional GitHub token for private repos / higher API rate limits |
| `NODE_ENV` | No | — | Set to `development` to include detailed error messages in 500 responses |

**Tip — Generate a strong `JWT_SECRET` using Node.js:**

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

*(Never commit `server/.env` to Git — it is already listed in `.gitignore`.)*

### 4. Install Frontend Dependencies

Open a new terminal (or navigate back to the project root):

```bash
cd client
npm install
```

No `.env` file is required for the frontend in local development because `client/vite.config.js` automatically proxies all `/api` requests to `http://127.0.0.1:5000`.

### 5. Make Sure MongoDB Is Running

- **Local MongoDB:** Start the MongoDB service (`mongod`, or start the **MongoDB Server** service from Windows Services / `net start MongoDB` / `brew services start mongodb-community`).
- **MongoDB Atlas:** Copy your connection string (`mongodb+srv://...`) into `MONGO_URI` in `server/.env`, and ensure your IP address is allowed in Atlas **Network Access**.

---

## ▶️ Running the Application

You need **two terminals** running at the same time — one for the backend and one for the frontend.

### Terminal 1 — Start the Backend (`server/`)

```bash
cd server
npm run dev
```

*(Uses `nodemon` for automatic restarts when files change. Use `npm start` to run without nodemon.)*

Expected output when everything is connected:

```text
✅ Connected to MongoDB: mongodb://127.0.0.1:27017/codereview
🚀 Server running → http://localhost:5000
📖 Health check  → http://localhost:5000/api/health
```

Quick check — open [http://localhost:5000/api/health](http://localhost:5000/api/health) in your browser. You should see:

```json
{ "status": "OK", "timestamp": "...", "version": "1.0.0" }
```

### Terminal 2 — Start the Frontend (`client/`)

```bash
cd client
npm run dev
```

Open the URL printed in your terminal (by default [http://localhost:5173](http://localhost:5173)).

---

## 🧭 Quick Usage Walkthrough

1. Open [http://localhost:5173](http://localhost:5173) — you will be directed to the **Login** page.
2. Click **Register** to create a new account (name, email, password of at least 6 characters).
3. Inside the **Dashboard**, pick an input method in the **Code Analyzer**:
   - **Paste Code:** Select a language, optionally enter a filename, paste code into the Monaco Editor, and click analyze.
   - **Upload File:** Drag and drop (or click to choose) a source file (up to 2 MB / 60,000 characters).
   - **GitHub Repo:** Paste a URL like `https://github.com/owner/repo`, click fetch, browse folders, and click any supported code file to review it.
4. Inspect the **Review Panel** (score gauge, summary, bugs, suggestions, improvements) and click **Export PDF** to save the report.
5. Switch to the **History** tab in the sidebar to view stats, reopen previous reviews, or delete entries.

---

## 📦 Available Scripts

### Backend (`server/package.json`)

| Command | Description |
| --- | --- |
| `npm run dev` | Start Express server with `nodemon` (auto-reload) |
| `npm start` | Start Express server with `node index.js` |

### Frontend (`client/package.json`)

| Command | Description |
| --- | --- |
| `npm run dev` | Start Vite dev server on port `5173` (`--host 0.0.0.0`) |
| `npm start` | Alias for `npm run dev` |
| `npm run build` | Build production assets into `client/dist/` |
| `npm run preview` | Preview the production build locally |

---

## 🔌 API Reference

All endpoints except `/api/health`, `/api/auth/register`, and `/api/auth/login` require an `Authorization: Bearer <token>` header.

### Health

| Method | Endpoint | Auth | Description |
| --- | --- | :---: | --- |
| `GET` | `/api/health` | No | Server health check & version |

### Authentication (`/api/auth`)

| Method | Endpoint | Auth | Description |
| --- | --- | :---: | --- |
| `POST` | `/api/auth/register` | No | Register user (`{ name, email, password }`), returns JWT + user |
| `POST` | `/api/auth/login` | No | Log in (`{ email, password }`), returns JWT + user |
| `GET` | `/api/auth/profile` | Yes | Get authenticated user's profile |

### Code Analysis (`/api/analyze`)

| Method | Endpoint | Auth | Description |
| --- | --- | :---: | --- |
| `POST` | `/api/analyze` | Yes | Analyze pasted code (`{ code, language, filename }`) |
| `POST` | `/api/analyze/upload` | Yes | Analyze uploaded file (`multipart/form-data`, field `file`, max 2 MB) |
| `POST` | `/api/analyze/github` | Yes | List repo files/folders (`{ url, path }`) |
| `POST` | `/api/analyze/github/file` | Yes | Fetch & analyze a GitHub file (`{ downloadUrl, filename, githubUrl }`) |

### History & Stats (`/api/history`)

| Method | Endpoint | Auth | Description |
| --- | --- | :---: | --- |
| `GET` | `/api/history?page=1&limit=10` | Yes | Paginated review history for the current user (max `limit=50`) |
| `GET` | `/api/history/stats` | Yes | Total reviews, average score, top language & distributions |
| `GET` | `/api/history/:id` | Yes | Fetch a single saved review (including original code & full result) |
| `DELETE` | `/api/history/:id` | Yes | Delete a review owned by the current user |

---

## 🏗️ Production Build

To build the frontend for production:

```bash
cd client
npm run build
```

The optimized static bundle is generated in `client/dist/`. You can preview it locally with:

```bash
npm run preview
```

> Note: When deploying separately (not using the Vite dev proxy), make sure to:
> 1. Update the CORS `origin` allowlist in `server/index.js` (currently `http://localhost:5173` and `http://localhost:3000`).
> 2. Configure your hosting platform/reverse proxy to route `/api` to your backend URL (or update `baseURL` in `client/src/utils/api.js`).
> 3. Set all required environment variables (`MONGO_URI`, `JWT_SECRET`, `GEMINI_API_KEY`, etc.) in your hosting environment.

---

## 🛠️ Troubleshooting

- **`MongoDB connection failed`**
  - Verify MongoDB is running locally, or double-check your Atlas `MONGO_URI` and IP allowlist.
- **`Gemini API key is not configured`**
  - Ensure `server/.env` defines **`GEMINI_API_KEY`** (not `OPENAI_API_KEY`) and restart the backend server.
- **API calls fail with connection refused / proxy errors**
  - Make sure the backend is running on port `5000`. If you change `PORT` in `server/.env`, update the `/api` proxy target in `client/vite.config.js` to match.
- **GitHub API errors / 403 rate limit**
  - Add a `GITHUB_TOKEN` to `server/.env` and restart the server. Private repositories also require a token with repo read access.
- **Uploaded file rejected**
  - Maximum upload size is **2 MB** and maximum analyzed code length is **60,000 characters** (plain-text source files only).
- **CORS errors**
  - Confirm the frontend is served from `http://localhost:5173` or `http://localhost:3000`, or add your origin to the `cors()` configuration in `server/index.js`.
- **Unexpected redirect back to `/login`**
  - JWT tokens expire after 7 days; log in again. Also ensure `JWT_SECRET` wasn't changed or left unset in `server/.env`.

---

## 🔒 Security Notes

- Never commit `server/.env`, API keys, JWT secrets, or GitHub tokens to version control.
- Use a strong, unique `JWT_SECRET` in production.
- If secrets are ever accidentally committed or pushed, rotate them immediately.

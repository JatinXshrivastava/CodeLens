import axios from 'axios';

const DEFAULT_TIMEOUT_MS = 15000;   // 15s for auth, history, and stats
const GITHUB_LIST_TIMEOUT_MS = 20000; // 20s for GitHub listing (backend timeout 15s)
const ANALYZE_TIMEOUT_MS = 85000;       // 85s for AI analysis (backend deadline 55s + up to 15s GitHub fetch)
const BATCH_ANALYZE_TIMEOUT_MS = 125000; // 125s for multi-file batch (backend deadline 110s + fetch buffer)

const api = axios.create({
  baseURL: '/api',
  timeout: DEFAULT_TIMEOUT_MS,
});

let unauthorizedHandler = null;

export const setUnauthorizedHandler = (handler) => {
  unauthorizedHandler = typeof handler === 'function' ? handler : null;
};

// Attach JWT token to all requests
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// Handle 401 globally without redirecting during login/registration attempts
api.interceptors.response.use(
  (res) => res,
  (err) => {
    const status = err.response?.status;
    const requestUrl = err.config?.url || '';
    const isAuthAttempt =
      requestUrl.includes('/auth/login') || requestUrl.includes('/auth/register');

    if (status === 401 && !isAuthAttempt) {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      unauthorizedHandler?.();
    }
    return Promise.reject(err);
  }
);

export const authAPI = {
  register: (data) => api.post('/auth/register', data),
  login:    (data) => api.post('/auth/login', data),
  profile:  ()     => api.get('/auth/profile'),
};

export const analyzeAPI = {
  analyzeText:      (data, config = {})     => api.post('/analyze', data, { timeout: ANALYZE_TIMEOUT_MS, ...config }),
  analyzeFile:      (formData, config = {}) => api.post('/analyze/upload', formData, { timeout: ANALYZE_TIMEOUT_MS, ...config, headers: { 'Content-Type': 'multipart/form-data', ...(config.headers || {}) } }),
  fetchGitHubFiles: (data, config = {})     => api.post('/analyze/github', data, { timeout: GITHUB_LIST_TIMEOUT_MS, ...config }),
  analyzeGitHubFile:(data, config = {})     => api.post('/analyze/github/file', data, { timeout: ANALYZE_TIMEOUT_MS, ...config }),
  analyzeGitHubBatch:(data, config = {})    => api.post('/analyze/github/batch', data, { timeout: BATCH_ANALYZE_TIMEOUT_MS, ...config }),
};

export const historyAPI = {
  getHistory:   (params) => api.get('/history', { params }),
  getStats:     ()       => api.get('/history/stats'),
  getReview:    (id)     => api.get(`/history/${id}`),
  deleteReview: (id)     => api.delete(`/history/${id}`),
};

export default api;

import axios from 'axios';

const api = axios.create({
  baseURL: '/api',
  timeout: 90000, // 90s for AI processing
});

// Attach JWT token to all requests
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// Handle 401 globally — redirect to login
api.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err.response?.status === 401) {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      window.location.href = '/login';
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
  analyzeText:      (data)     => api.post('/analyze', data),
  analyzeFile:      (formData) => api.post('/analyze/upload', formData, { headers: { 'Content-Type': 'multipart/form-data' } }),
  fetchGitHubFiles: (data)     => api.post('/analyze/github', data),
  analyzeGitHubFile:(data)     => api.post('/analyze/github/file', data),
};

export const historyAPI = {
  getHistory:   (params) => api.get('/history', { params }),
  getStats:     ()       => api.get('/history/stats'),
  getReview:    (id)     => api.get(`/history/${id}`),
  deleteReview: (id)     => api.delete(`/history/${id}`),
};

export default api;

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { authAPI, setUnauthorizedHandler } from '../utils/api';

const AuthContext = createContext(null);

function clearStoredSession() {
  localStorage.removeItem('token');
  localStorage.removeItem('user');
}

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(null);
  const [loading, setLoading] = useState(true);

  const clearSession = useCallback(() => {
    clearStoredSession();
    setToken(null);
    setUser(null);
  }, []);

  // Register global 401 handler so React Router redirects cleanly without a page reload
  useEffect(() => {
    setUnauthorizedHandler(clearSession);
    return () => setUnauthorizedHandler(null);
  }, [clearSession]);

  // Validate stored token against /api/auth/profile on app startup
  useEffect(() => {
    let active = true;

    const verifySession = async () => {
      const savedToken = localStorage.getItem('token');
      if (!savedToken) {
        clearStoredSession();
        if (active) {
          setToken(null);
          setUser(null);
          setLoading(false);
        }
        return;
      }

      try {
        const { data } = await authAPI.profile();
        if (!active) return;

        if (data?.user) {
          localStorage.setItem('user', JSON.stringify(data.user));
          setToken(savedToken);
          setUser(data.user);
        } else {
          clearSession();
        }
      } catch (err) {
        if (!active) return;
        const status = err.response?.status;
        if (status === 401 || status === 403) {
          clearSession();
        } else {
          // Do not expose protected pages with an unverified session
          setToken(null);
          setUser(null);
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    verifySession();
    return () => {
      active = false;
    };
  }, [clearSession]);

  const login = useCallback(async (email, password) => {
    const { data } = await authAPI.login({
      email: email.trim().toLowerCase(),
      password,
    });
    localStorage.setItem('token', data.token);
    localStorage.setItem('user', JSON.stringify(data.user));
    setToken(data.token);
    setUser(data.user);
    return data;
  }, []);

  const register = useCallback(async (name, email, password) => {
    const { data } = await authAPI.register({
      name: name.trim(),
      email: email.trim().toLowerCase(),
      password,
    });
    localStorage.setItem('token', data.token);
    localStorage.setItem('user', JSON.stringify(data.user));
    setToken(data.token);
    setUser(data.user);
    return data;
  }, []);

  const logout = useCallback(() => {
    clearSession();
  }, [clearSession]);

  const value = {
    user,
    token,
    loading,
    isAuthenticated: Boolean(token && user),
    login,
    register,
    logout,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
};

export default AuthContext;

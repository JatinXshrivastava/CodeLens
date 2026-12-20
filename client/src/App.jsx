import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider, useTheme } from './context/ThemeContext';
import ProtectedRoute from './components/common/ProtectedRoute';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import DashboardPage from './pages/DashboardPage';

function AppContent() {
  const { darkMode } = useTheme();

  return (
    <>
      <BrowserRouter>
        <Routes>
          <Route path="/login"    element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route
            path="/"
            element={
              <ProtectedRoute>
                <DashboardPage />
              </ProtectedRoute>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>

      <Toaster
        position="top-right"
        toastOptions={{
          style: darkMode
            ? {
                background: 'rgba(13, 13, 26, 0.95)',
                color: '#fff',
                border: '1px solid rgba(124, 58, 237, 0.3)',
                borderRadius: '12px',
                backdropFilter: 'blur(12px)',
                fontFamily: 'Inter, sans-serif',
                fontSize: '14px',
              }
            : {
                background: 'rgba(255, 255, 255, 0.96)',
                color: '#0f172a',
                border: '1px solid rgba(124, 58, 237, 0.22)',
                borderRadius: '12px',
                backdropFilter: 'blur(12px)',
                boxShadow: '0 8px 24px rgba(15, 23, 42, 0.08)',
                fontFamily: 'Inter, sans-serif',
                fontSize: '14px',
              },
          success: { iconTheme: { primary: '#10b981', secondary: '#fff' } },
          error:   { iconTheme: { primary: '#ef4444', secondary: '#fff' } },
        }}
      />
    </>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <AppContent />
      </AuthProvider>
    </ThemeProvider>
  );
}

import { useState, useEffect } from 'react';
import { AnimatePresence } from 'framer-motion';
import Sidebar from '../components/Layout/Sidebar';
import CodeInputPanel from '../components/CodeInput/CodeInputPanel';
import ReviewPanel from '../components/ReviewPanel/ReviewPanel';
import HistoryPanel from '../components/History/HistoryPanel';
import LoadingOverlay from '../components/common/LoadingOverlay';

export default function DashboardPage() {
  const [activeTab,  setActiveTab]  = useState('analyze');
  const [result,     setResult]     = useState(null);
  const [resultMeta, setResultMeta] = useState({});
  const [loading,    setLoading]    = useState(false);
  const [collapsed,  setCollapsed]  = useState(false);
  const [darkMode,   setDarkMode]   = useState(true);

  // Sync dark mode with HTML class
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  const handleResult = (data) => {
    setResult(data.result);
    setResultMeta({ filename: data.filename, language: data.language });
    setActiveTab('analyze');
  };

  const handleLoadFromHistory = (review) => {
    setResult(review.result);
    setResultMeta({ filename: review.filename, language: review.language });
    setActiveTab('analyze');
  };

  return (
    <div className="flex h-screen overflow-hidden">
      {/* Sidebar */}
      <Sidebar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        collapsed={collapsed}
        onToggle={() => setCollapsed((p) => !p)}
        darkMode={darkMode}
        onThemeToggle={() => setDarkMode((p) => !p)}
      />

      {/* Main content */}
      <main className="flex-1 overflow-hidden flex flex-col">
        {/* Page header */}
        <div className="shrink-0 px-6 py-4 border-b border-white/[0.05]"
          style={{ background: 'rgba(7,7,15,0.6)', backdropFilter: 'blur(8px)' }}>
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-white font-bold text-xl">
                {activeTab === 'analyze' ? '🔍 Code Analyzer' : '📋 Review History'}
              </h1>
              <p className="text-white/40 text-xs mt-0.5">
                {activeTab === 'analyze'
                  ? 'Paste code, upload a file, or link a GitHub repo'
                  : 'Browse and revisit your past AI reviews'}
              </p>
            </div>
          </div>
        </div>

        {/* Content area */}
        <div className="flex-1 overflow-hidden p-4">
          {activeTab === 'analyze' ? (
            /* Split panel layout */
            <div className="flex gap-4 h-full">
              {/* Left: Code Input */}
              <div className="flex-1 min-w-0 flex flex-col" style={{ maxWidth: result ? '50%' : '100%', transition: 'max-width 0.3s ease' }}>
                <CodeInputPanel
                  onResult={handleResult}
                  onLoading={setLoading}
                  loading={loading}
                />
              </div>

              {/* Right: Review Result */}
              <AnimatePresence>
                {result && (
                  <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
                    <ReviewPanel
                      result={result}
                      filename={resultMeta.filename}
                      language={resultMeta.language}
                    />
                  </div>
                )}
              </AnimatePresence>
            </div>
          ) : (
            /* History panel */
            <div className="h-full max-w-3xl mx-auto">
              <HistoryPanel onLoadReview={handleLoadFromHistory} />
            </div>
          )}
        </div>
      </main>

      {/* AI Loading overlay */}
      <AnimatePresence>
        {loading && <LoadingOverlay />}
      </AnimatePresence>
    </div>
  );
}

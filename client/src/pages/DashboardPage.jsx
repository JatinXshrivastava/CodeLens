import { useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import Sidebar from '../components/Layout/Sidebar';
import CodeInputPanel from '../components/CodeInput/CodeInputPanel';
import ReviewPanel from '../components/ReviewPanel/ReviewPanel';
import HistoryPanel from '../components/History/HistoryPanel';
import LoadingOverlay from '../components/common/LoadingOverlay';
import { useTheme } from '../context/ThemeContext';

export default function DashboardPage() {
  const { darkMode, toggleTheme } = useTheme();
  const [activeTab,      setActiveTab]      = useState('analyze');
  const [result,         setResult]         = useState(null);
  const [resultMeta,     setResultMeta]     = useState({});
  const [activeReviewId, setActiveReviewId] = useState(null);
  const [restoredReview, setRestoredReview] = useState(null);
  const [loading,        setLoading]        = useState(false);
  const [collapsed,      setCollapsed]      = useState(false);

  const handleResult = (data) => {
    setResult(data.result);
    setResultMeta({ filename: data.filename, language: data.language });
    setActiveReviewId(data.reviewId || null);
    setActiveTab('analyze');
  };

  const handleLoadFromHistory = (review) => {
    setResult(review.result);
    setResultMeta({ filename: review.filename, language: review.language });
    setActiveReviewId(review._id || null);
    setRestoredReview({
      key: `${review._id || 'review'}-${Date.now()}`,
      code: typeof review.originalCode === 'string' ? review.originalCode : '',
      language: review.language || 'javascript',
      filename: review.filename || '',
    });
    setActiveTab('analyze');
  };

  const handleReviewDeleted = (deletedId) => {
    if (activeReviewId === deletedId) {
      setResult(null);
      setResultMeta({});
      setActiveReviewId(null);
    }
  };

  return (
    <div className="flex h-screen overflow-hidden">
      {/* Sidebar */}
      <Sidebar
        activeTab={activeTab}
        onTabChange={(tab) => {
          if (tab !== 'analyze') setRestoredReview(null);
          setActiveTab(tab);
        }}
        collapsed={collapsed}
        onToggle={() => setCollapsed((p) => !p)}
        darkMode={darkMode}
        onThemeToggle={toggleTheme}
      />

      {/* Main content */}
      <main className="flex-1 overflow-hidden flex flex-col">
        {/* Page header */}
        <div
          className="shrink-0 px-6 py-4 border-b border-slate-200 dark:border-white/[0.05] bg-white/80 dark:bg-[rgba(7,7,15,0.6)] transition-colors duration-200"
          style={{ backdropFilter: 'blur(8px)' }}
        >
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-slate-900 dark:text-white font-bold text-xl">
                {activeTab === 'analyze' ? '🔍 Code Analyzer' : '📋 Review History'}
              </h1>
              <p className="text-slate-500 dark:text-white/40 text-xs mt-0.5">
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
                  restoredReview={restoredReview}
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
              <HistoryPanel
                onLoadReview={handleLoadFromHistory}
                onReviewDeleted={handleReviewDeleted}
              />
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

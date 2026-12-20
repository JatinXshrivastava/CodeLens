import { useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { Menu } from 'lucide-react';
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
  const [selectedMode,   setSelectedMode]   = useState('ai');
  const [activeReviewId, setActiveReviewId] = useState(null);
  const [restoredReview, setRestoredReview] = useState(null);
  const [loading,        setLoading]        = useState(false);
  const [collapsed,      setCollapsed]      = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleResult = (data) => {
    setResult(data.result);
    setResultMeta({
      filename: data.filename,
      language: data.language,
      analysisMeta: data.analysisMeta || null,
      analysisScope: data.analysisScope || 'single',
      files: Array.isArray(data.files) ? data.files : [],
    });
    setActiveReviewId(data.reviewId || null);
    setActiveTab('analyze');
  };

  const handleLoadFromHistory = (review) => {
    const scope = review.analysisScope === 'multi' ? 'multi' : 'single';
    setResult(review.result);
    setResultMeta({
      filename: review.filename,
      language: review.language,
      analysisMeta: review.analysisMeta || null,
      analysisScope: scope,
      files: Array.isArray(review.files) ? review.files : [],
    });
    setActiveReviewId(review._id || null);
    if (scope === 'multi') {
      // Do not overwrite Paste editor with a multi-file manifest stub
      setRestoredReview(null);
    } else {
      setRestoredReview({
        key: `${review._id || 'review'}-${Date.now()}`,
        code: typeof review.originalCode === 'string' ? review.originalCode : '',
        language: review.language || 'javascript',
        filename: review.filename || '',
        mode: review.analysisMeta?.mode || null,
      });
    }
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
    <div className="flex h-screen h-[100dvh] w-full overflow-hidden">
      {/* Sidebar (desktop collapsible / mobile drawer) */}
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
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      {/* Main content */}
      <main className="flex-1 min-w-0 overflow-hidden flex flex-col">
        {/* Page header */}
        <header
          className="shrink-0 px-3 sm:px-6 py-3 sm:py-4 border-b border-slate-200 dark:border-white/[0.05] bg-white/80 dark:bg-[rgba(7,7,15,0.6)] transition-colors duration-200"
          style={{ backdropFilter: 'blur(8px)' }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <button
              id="mobile-menu-btn"
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="md:hidden shrink-0 w-9 h-9 rounded-xl flex items-center justify-center bg-slate-100 dark:bg-white/[0.06] text-slate-700 dark:text-white/80 hover:bg-slate-200 dark:hover:bg-white/[0.1] border border-slate-200 dark:border-white/10 transition-colors"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-slate-900 dark:text-white font-bold text-lg sm:text-xl leading-tight truncate">
                {activeTab === 'analyze' ? '🔍 Code Analyzer' : '📋 Review History'}
              </h1>
              <p className="text-slate-500 dark:text-white/40 text-xs mt-0.5 truncate">
                {activeTab === 'analyze'
                  ? 'Paste code, upload a file, or link a GitHub repo'
                  : 'Browse and revisit your past AI reviews'}
              </p>
            </div>
          </div>
        </header>

        {/* Content area */}
        <div className="flex-1 min-w-0 overflow-hidden p-3 sm:p-4">
          {activeTab === 'analyze' ? (
            /* Responsive split panel: stacked on mobile/tablet (< lg), side-by-side on desktop (lg+) */
            <div className="flex flex-col lg:flex-row gap-3 sm:gap-4 h-full overflow-y-auto lg:overflow-hidden">
              {/* Code Input */}
              <div
                className={`min-w-0 flex flex-col shrink-0 lg:shrink transition-all duration-300 ${
                  result
                    ? 'w-full lg:w-1/2 min-h-[420px] sm:min-h-[480px] lg:min-h-0 lg:h-full'
                    : 'w-full min-h-[460px] flex-1 lg:h-full'
                }`}
              >
                <CodeInputPanel
                  onResult={handleResult}
                  onLoading={setLoading}
                  loading={loading}
                  restoredReview={restoredReview}
                  mode={selectedMode}
                  onModeChange={setSelectedMode}
                />
              </div>

              {/* Review Result */}
              <AnimatePresence>
                {result && (
                  <div className="w-full lg:w-1/2 min-w-0 flex flex-col shrink-0 lg:shrink lg:h-full lg:overflow-hidden">
                    <ReviewPanel
                      result={result}
                      filename={resultMeta.filename}
                      language={resultMeta.language}
                      analysisMeta={resultMeta.analysisMeta}
                      analysisScope={resultMeta.analysisScope}
                      files={resultMeta.files}
                    />
                  </div>
                )}
              </AnimatePresence>
            </div>
          ) : (
            /* History panel */
            <div className="h-full w-full max-w-3xl mx-auto">
              <HistoryPanel
                onLoadReview={handleLoadFromHistory}
                onReviewDeleted={handleReviewDeleted}
              />
            </div>
          )}
        </div>
      </main>

      {/* Analysis Loading overlay */}
      <AnimatePresence>
        {loading && (
          <LoadingOverlay
            message={
              selectedMode === 'static'
                ? 'Running static analyzers...'
                : selectedMode === 'hybrid'
                  ? 'Running hybrid review...'
                  : 'AI is reviewing your code...'
            }
            subMessage={
              selectedMode === 'static'
                ? 'Deterministic rule scan (no AI call)'
                : 'This usually takes 10–30 seconds'
            }
          />
        )}
      </AnimatePresence>
    </div>
  );
}

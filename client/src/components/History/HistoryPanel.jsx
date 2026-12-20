import { useState, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { History, Trash2, Clock, ChevronRight, BarChart3, RefreshCw, ExternalLink, RotateCcw, Loader2, X } from 'lucide-react';
import { historyAPI } from '../../utils/api';
import ScoreGauge from '../ReviewPanel/ScoreGauge';
import {
  getAnalyzerRows,
  getAnalyzerStatusMeta,
  getModeMeta,
  getReviewCompletionState,
} from '../../utils/analysisMeta';
import toast from 'react-hot-toast';

const PAGE_SIZE = 8;
const langEmoji = { javascript: '🟨', typescript: '🔷', python: '🐍', java: '☕', cpp: '⚙️', go: '🐹', ruby: '💎', php: '🐘', rust: '🦀', html: '🌐', css: '🎨' };
const sourceIcon = { paste: '📝', upload: '📤', github: '🐙' };

function StatCard({ label, value, color = '#8b5cf6', sublabel }) {
  return (
    <div className="glass-card p-2.5 sm:p-3 text-center min-w-0">
      <div className="text-lg sm:text-2xl font-black mb-0.5 truncate" style={{ color }}>{value}</div>
      <div className="text-slate-500 dark:text-white/40 text-[11px] sm:text-xs truncate">{label}</div>
      {sublabel && <div className="text-slate-400 dark:text-white/30 text-[10px] sm:text-[11px] mt-0.5 truncate">{sublabel}</div>}
    </div>
  );
}

export default function HistoryPanel({ onLoadReview, onReviewDeleted }) {
  const [reviews,        setReviews]        = useState([]);
  const [stats,          setStats]          = useState(null);
  const [loading,        setLoading]        = useState(true);
  const [detailLoading,  setDetailLoading]  = useState(false);
  const [selected,       setSelected]       = useState(null);
  const [page,           setPage]           = useState(1);
  const [pagination,     setPagination]     = useState({ total: 0, page: 1, pages: 0, limit: PAGE_SIZE });
  const [deleting,       setDeleting]       = useState(null);
  const requestIdRef = useRef(0);

  const load = useCallback(async (p = 1) => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    try {
      const [histRes, statsRes] = await Promise.all([
        historyAPI.getHistory({ page: p, limit: PAGE_SIZE }),
        historyAPI.getStats(),
      ]);
      if (requestId !== requestIdRef.current) return;

      const nextPagination = histRes.data.pagination || { total: 0, page: 1, pages: 0, limit: PAGE_SIZE };
      setReviews(histRes.data.reviews || []);
      setPagination(nextPagination);
      setStats(statsRes.data);
      setPage(nextPagination.page || 1);
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      toast.error(err.response?.data?.message || 'Failed to load history.');
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(1);
    return () => {
      requestIdRef.current += 1;
    };
  }, [load]);

  const handleSelect = async (review) => {
    if (deleting === review._id) return;
    setDetailLoading(true);
    try {
      const { data } = await historyAPI.getReview(review._id);
      setSelected(data);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to load review details.');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleReopen = () => {
    if (!selected) return;
    onLoadReview?.(selected);
  };

  const handleDelete = async (e, id) => {
    e.stopPropagation();
    if (deleting) return;
    setDeleting(id);
    try {
      await historyAPI.deleteReview(id);
      const isLastOnPage = reviews.length === 1 && page > 1;
      const targetPage = isLastOnPage ? page - 1 : page;

      if (selected?._id === id) setSelected(null);
      onReviewDeleted?.(id);
      toast.success('Review deleted.');
      await load(targetPage);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Delete failed.');
    } finally {
      setDeleting(null);
    }
  };

  const formatDate = (d) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

  const scoreColor = (s) => s >= 80 ? '#10b981' : s >= 60 ? '#f59e0b' : s >= 40 ? '#f97316' : '#ef4444';
  const hasNumericScore = (s) => typeof s === 'number' && Number.isFinite(s);

  const scoredReviewsCount = stats?.scoreDistribution
    ? (stats.scoreDistribution.excellent || 0)
      + (stats.scoreDistribution.good || 0)
      + (stats.scoreDistribution.average || 0)
      + (stats.scoreDistribution.poor || 0)
    : 0;
  const hasAvgScore = stats && (stats.totalReviews === 0 || scoredReviewsCount > 0);

  const topLangLabel = stats?.topLanguage && stats.topLanguage !== 'N/A'
    ? stats.topLanguage
    : null;

  return (
    <div className="flex flex-col gap-4 h-full overflow-y-auto panel-scroll pr-1">
      {/* Stats */}
      {stats && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-3">
          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            <StatCard label="Total Reviews" value={stats.totalReviews} color="#8b5cf6" />
            <StatCard
              label="Avg. Score"
              value={hasAvgScore ? `${stats.avgScore}/100` : 'N/A'}
              color={hasAvgScore ? scoreColor(stats.avgScore) : '#94a3b8'}
            />
            <StatCard
              label="Top Language"
              value={topLangLabel ? (langEmoji[topLangLabel] || '💻') : '—'}
              sublabel={topLangLabel || 'N/A'}
              color="#6366f1"
            />
          </div>

          {stats.totalReviews > 0 && scoredReviewsCount > 0 && stats.scoreDistribution && (
            <div className="glass-card px-4 py-2.5 flex items-center justify-between gap-3 flex-wrap text-xs">
              <span className="text-slate-500 dark:text-white/40 font-medium">Score distribution:</span>
              <div className="flex items-center gap-3 flex-wrap">
                <span className="text-emerald-600 dark:text-emerald-400">Excellent: {stats.scoreDistribution.excellent || 0}</span>
                <span className="text-amber-600 dark:text-amber-400">Good: {stats.scoreDistribution.good || 0}</span>
                <span className="text-orange-600 dark:text-orange-400">Average: {stats.scoreDistribution.average || 0}</span>
                <span className="text-red-600 dark:text-red-400">Poor: {stats.scoreDistribution.poor || 0}</span>
              </div>
            </div>
          )}
        </motion.div>
      )}

      {/* Selected Review Details (explicit reopen avoids unexpectedly overwriting editor) */}
      <AnimatePresence>
        {(detailLoading || selected) && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="glass-card p-4 space-y-3"
          >
            {detailLoading ? (
              <div className="flex items-center justify-center gap-2 py-6 text-slate-500 dark:text-white/40 text-sm">
                <Loader2 className="w-4 h-4 animate-spin text-brand-600 dark:text-brand-400" />
                Loading review details...
              </div>
            ) : selected && (
              <>
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 sm:gap-4">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-3 min-w-0">
                    <div className="self-center sm:self-auto shrink-0">
                      <ScoreGauge score={selected.result?.score} size={88} shouldAnimate={false} />
                    </div>
                    <div className="min-w-0 text-center sm:text-left">
                      <div className="text-slate-900 dark:text-white font-semibold text-sm break-all">{selected.filename}</div>
                      <div className="flex items-center justify-center sm:justify-start gap-2 mt-1 flex-wrap text-xs text-slate-500 dark:text-white/40">
                        <span className="badge badge-success">{selected.language}</span>
                        {selected.analysisScope === 'multi' && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/30">
                            Multi-file ({Array.isArray(selected.files) ? selected.files.length : 0})
                          </span>
                        )}
                        {(() => {
                          const modeMeta = getModeMeta(selected.analysisMeta?.mode);
                          const completion = getReviewCompletionState(selected.analysisMeta);
                          if (!modeMeta) return null;
                          return (
                            <span
                              className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                                completion.isPartial
                                  ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30'
                                  : 'bg-brand-500/10 text-brand-700 dark:text-brand-300 border-brand-500/30'
                              }`}
                            >
                              {completion.badgeLabel || modeMeta.label}
                            </span>
                          );
                        })()}
                        <span>{sourceIcon[selected.source] || '📝'} {selected.source}</span>
                        <span>{formatDate(selected.createdAt)}</span>
                      </div>
                      {selected.analysisMeta && (() => {
                        const rows = getAnalyzerRows(selected.analysisMeta);
                        if (rows.length === 0) return null;
                        return (
                          <div className="flex items-center justify-center sm:justify-start gap-1.5 mt-1.5 flex-wrap">
                            {rows.map((row) => {
                              const st = getAnalyzerStatusMeta(row.status);
                              return (
                                <span
                                  key={row.key}
                                  className={`text-[10px] font-medium px-1.5 py-0.5 rounded-full border ${st.cls}`}
                                >
                                  {row.name}: {st.label}
                                </span>
                              );
                            })}
                          </div>
                        );
                      })()}
                      {selected.githubUrl && (
                        <a
                          href={selected.githubUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-brand-600 dark:text-brand-400 hover:text-brand-700 dark:hover:text-brand-300 mt-1 break-all"
                        >
                          <ExternalLink className="w-3 h-3 shrink-0" />
                          <span className="break-all">{selected.githubUrl}</span>
                        </a>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelected(null)}
                    aria-label="Close review details"
                    className="self-end sm:self-auto order-first sm:order-last p-1.5 rounded-lg text-slate-400 dark:text-white/30 hover:text-slate-700 dark:hover:text-white/70 hover:bg-slate-100 dark:hover:bg-white/[0.05] transition-colors shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {selected.result?.summary && (
                  <p className="text-slate-700 dark:text-white/70 text-xs leading-relaxed border-l-2 border-brand-500/60 pl-3 break-words">
                    {selected.result.summary}
                  </p>
                )}

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                  <div className="flex items-center gap-3 flex-wrap text-xs text-slate-500 dark:text-white/50">
                    <span>{selected.result?.bugs?.length || 0} bugs</span>
                    <span>{selected.result?.suggestions?.length || 0} suggestions</span>
                    <span>{selected.result?.improvements?.length || 0} improvements</span>
                  </div>
                  <button
                    id="reopen-review-btn"
                    type="button"
                    onClick={handleReopen}
                    className="btn-primary h-8 px-4 text-xs w-full sm:w-auto"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    {selected.analysisScope === 'multi' ? 'Open Multi-File Review' : 'Reopen in Analyzer'}
                  </button>
                </div>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Review List */}
      <div className="glass-card overflow-hidden">
        <div className="flex items-center justify-between p-4 border-b border-slate-200 dark:border-white/[0.05]">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-brand-600 dark:text-brand-400" />
            <span className="font-semibold text-slate-800 dark:text-white/90 text-sm">Review History</span>
            {pagination.total > 0 && (
              <span className="text-xs text-slate-400 dark:text-white/30">({pagination.total} total)</span>
            )}
          </div>
          <button
            type="button"
            onClick={() => load(page)}
            disabled={loading}
            aria-label="Refresh history"
            title="Refresh history"
            className="text-slate-400 dark:text-white/30 hover:text-slate-700 dark:hover:text-white/60 transition-colors p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-white/[0.05] disabled:opacity-40"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3].map((i) => <div key={i} className="h-14 rounded-xl shimmer" />)}
          </div>
        ) : reviews.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center gap-3">
            <BarChart3 className="w-10 h-10 text-slate-300 dark:text-white/10" />
            <p className="text-slate-400 dark:text-white/30 text-sm">No reviews yet. Analyze some code to get started!</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200/70 dark:divide-white/[0.04]">
            <AnimatePresence>
              {reviews.map((review, i) => (
                <motion.div
                  key={review._id}
                  role="button"
                  tabIndex={0}
                  initial={{ opacity: 0, x: -12 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -12 }}
                  transition={{ delay: i * 0.04 }}
                  onClick={() => handleSelect(review)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSelect(review);
                    }
                  }}
                  className={`w-full flex items-center gap-2.5 sm:gap-3 px-3 sm:px-4 py-3 sm:py-3.5 text-left transition-all hover:bg-slate-100/80 dark:hover:bg-white/[0.04] cursor-pointer group ${
                    selected?._id === review._id ? 'bg-brand-500/10 dark:bg-brand-700/10 border-l-2 border-brand-500' : ''
                  }`}
                >
                  {/* File icon */}
                  <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 text-lg bg-slate-100 dark:bg-white/[0.05]">
                    {langEmoji[review.language] || '📄'}
                  </div>

                  {/* Info */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-slate-800 dark:text-white/80 text-sm font-medium truncate">{review.filename}</span>
                      <span className="text-xs text-slate-400 dark:text-white/25">{sourceIcon[review.source] || '📝'}</span>
                    </div>
                    <div className="flex items-center gap-2 mt-0.5">
                      <Clock className="w-3 h-3 text-slate-400 dark:text-white/20" />
                      <span className="text-slate-500 dark:text-white/30 text-xs">{formatDate(review.createdAt)}</span>
                    </div>
                  </div>

                  {/* Score */}
                  {hasNumericScore(review.result?.score) ? (
                    <div className="text-right shrink-0">
                      <div className="text-sm font-bold" style={{ color: scoreColor(review.result.score) }}>
                        {review.result.score}
                      </div>
                      <div className="text-slate-400 dark:text-white/20 text-xs">score</div>
                    </div>
                  ) : (
                    <div className="text-right shrink-0">
                      <div className="text-sm font-bold text-slate-500 dark:text-white/40">N/A</div>
                      <div className="text-slate-400 dark:text-white/25 text-xs">no score</div>
                    </div>
                  )}

                  {/* Delete */}
                  <button
                    type="button"
                    aria-label={`Delete review ${review.filename}`}
                    title="Delete review"
                    onClick={(e) => handleDelete(e, review._id)}
                    disabled={deleting === review._id}
                    className="opacity-60 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 p-1.5 rounded-lg text-red-500/80 dark:text-red-400/70 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10 transition-all ml-1 disabled:opacity-40"
                  >
                    {deleting === review._id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                  </button>

                  <ChevronRight className="w-4 h-4 text-slate-400 dark:text-white/20 shrink-0" />
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        )}

        {/* Pagination */}
        {pagination.pages > 1 && (
          <div className="flex items-center justify-center gap-2 p-3 border-t border-slate-200 dark:border-white/[0.05]">
            <button
              type="button"
              onClick={() => load(page - 1)}
              disabled={page <= 1 || loading}
              className="btn-secondary h-7 px-3 text-xs disabled:opacity-30"
            >
              Prev
            </button>
            <span className="text-slate-500 dark:text-white/30 text-xs">{page} / {pagination.pages}</span>
            <button
              type="button"
              onClick={() => load(page + 1)}
              disabled={page >= pagination.pages || loading}
              className="btn-secondary h-7 px-3 text-xs disabled:opacity-30"
            >
              Next
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

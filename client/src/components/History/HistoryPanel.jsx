import { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { History, Trash2, FileCode2, Clock, ChevronRight, BarChart3, RefreshCw } from 'lucide-react';
import { historyAPI } from '../../utils/api';
import ScoreGauge from '../ReviewPanel/ScoreGauge';
import toast from 'react-hot-toast';

const langEmoji = { javascript: '🟨', typescript: '🔷', python: '🐍', java: '☕', cpp: '⚙️', go: '🐹', ruby: '💎', php: '🐘', rust: '🦀', html: '🌐', css: '🎨' };
const sourceIcon = { paste: '📝', upload: '📤', github: '🐙' };

function StatCard({ label, value, color = '#8b5cf6' }) {
  return (
    <div className="glass-card p-3 text-center">
      <div className="text-2xl font-black mb-0.5" style={{ color }}>{value}</div>
      <div className="text-white/40 text-xs">{label}</div>
    </div>
  );
}

export default function HistoryPanel({ onLoadReview }) {
  const [reviews,    setReviews]    = useState([]);
  const [stats,      setStats]      = useState(null);
  const [loading,    setLoading]    = useState(true);
  const [selected,   setSelected]   = useState(null);
  const [page,       setPage]       = useState(1);
  const [pagination, setPagination] = useState({});
  const [deleting,   setDeleting]   = useState(null);

  const load = useCallback(async (p = 1) => {
    setLoading(true);
    try {
      const [histRes, statsRes] = await Promise.all([
        historyAPI.getHistory({ page: p, limit: 8 }),
        historyAPI.getStats(),
      ]);
      setReviews(histRes.data.reviews || []);
      setPagination(histRes.data.pagination || {});
      setStats(statsRes.data);
      setPage(p);
    } catch {
      toast.error('Failed to load history.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleSelect = async (review) => {
    try {
      const { data } = await historyAPI.getReview(review._id);
      setSelected(data);
      onLoadReview?.(data);
    } catch { toast.error('Failed to load review.'); }
  };

  const handleDelete = async (e, id) => {
    e.stopPropagation();
    setDeleting(id);
    try {
      await historyAPI.deleteReview(id);
      setReviews((p) => p.filter((r) => r._id !== id));
      if (selected?._id === id) setSelected(null);
      toast.success('Review deleted.');
    } catch { toast.error('Delete failed.'); }
    finally { setDeleting(null); }
  };

  const formatDate = (d) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

  const scoreColor = (s) => s >= 80 ? '#10b981' : s >= 60 ? '#f59e0b' : s >= 40 ? '#f97316' : '#ef4444';

  return (
    <div className="flex flex-col gap-4 h-full overflow-y-auto panel-scroll pr-1">
      {/* Stats */}
      {stats && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="grid grid-cols-3 gap-3">
          <StatCard label="Total Reviews" value={stats.totalReviews} color="#8b5cf6" />
          <StatCard label="Avg. Score"    value={`${stats.avgScore}/100`} color={scoreColor(stats.avgScore)} />
          <StatCard label="Top Language"  value={langEmoji[stats.topLanguage] || '💻'} color="#6366f1" />
        </motion.div>
      )}

      {/* Review List */}
      <div className="glass-card overflow-hidden">
        <div className="flex items-center justify-between p-4 border-b border-white/[0.05]">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-brand-400" />
            <span className="font-semibold text-white/90 text-sm">Review History</span>
            {pagination.total > 0 && (
              <span className="text-xs text-white/30">({pagination.total} total)</span>
            )}
          </div>
          <button onClick={() => load(page)} className="text-white/30 hover:text-white/60 transition-colors p-1 rounded-lg hover:bg-white/[0.05]">
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {[1,2,3].map((i) => <div key={i} className="h-14 rounded-xl shimmer" />)}
          </div>
        ) : reviews.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center gap-3">
            <BarChart3 className="w-10 h-10 text-white/10" />
            <p className="text-white/30 text-sm">No reviews yet. Analyze some code to get started!</p>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.04]">
            <AnimatePresence>
              {reviews.map((review, i) => (
                <motion.button
                  key={review._id}
                  initial={{ opacity: 0, x: -12 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -12 }}
                  transition={{ delay: i * 0.04 }}
                  onClick={() => handleSelect(review)}
                  className={`w-full flex items-center gap-3 px-4 py-3.5 text-left transition-all hover:bg-white/[0.04] group ${
                    selected?._id === review._id ? 'bg-brand-700/10 border-l-2 border-brand-500' : ''
                  }`}
                >
                  {/* File icon */}
                  <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 text-lg"
                    style={{ background: 'rgba(255,255,255,0.05)' }}>
                    {langEmoji[review.language] || '📄'}
                  </div>

                  {/* Info */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-white/80 text-sm font-medium truncate">{review.filename}</span>
                      <span className="text-xs text-white/25">{sourceIcon[review.source] || '📝'}</span>
                    </div>
                    <div className="flex items-center gap-2 mt-0.5">
                      <Clock className="w-3 h-3 text-white/20" />
                      <span className="text-white/30 text-xs">{formatDate(review.createdAt)}</span>
                    </div>
                  </div>

                  {/* Score */}
                  {review.result?.score !== undefined && (
                    <div className="text-right shrink-0">
                      <div className="text-sm font-bold" style={{ color: scoreColor(review.result.score) }}>
                        {review.result.score}
                      </div>
                      <div className="text-white/20 text-xs">score</div>
                    </div>
                  )}

                  {/* Delete */}
                  <button
                    onClick={(e) => handleDelete(e, review._id)}
                    disabled={deleting === review._id}
                    className="opacity-0 group-hover:opacity-100 p-1.5 rounded-lg text-red-400/50 hover:text-red-400 hover:bg-red-500/10 transition-all ml-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>

                  <ChevronRight className="w-4 h-4 text-white/20 shrink-0" />
                </motion.button>
              ))}
            </AnimatePresence>
          </div>
        )}

        {/* Pagination */}
        {pagination.pages > 1 && (
          <div className="flex items-center justify-center gap-2 p-3 border-t border-white/[0.05]">
            <button onClick={() => load(page - 1)} disabled={page === 1} className="btn-secondary h-7 px-3 text-xs disabled:opacity-30">
              Prev
            </button>
            <span className="text-white/30 text-xs">{page} / {pagination.pages}</span>
            <button onClick={() => load(page + 1)} disabled={page === pagination.pages} className="btn-secondary h-7 px-3 text-xs disabled:opacity-30">
              Next
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

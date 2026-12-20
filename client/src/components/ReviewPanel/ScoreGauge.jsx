import { useMemo } from 'react';
import { motion } from 'framer-motion';
import { useTheme } from '../../context/ThemeContext';

const isValidScore = (score) => typeof score === 'number' && Number.isFinite(score);

const getScoreConfig = (score) => {
  if (score >= 80) return { color: '#10b981', glow: 'rgba(16,185,129,0.4)', label: 'Excellent', bg: 'rgba(16,185,129,0.12)' };
  if (score >= 60) return { color: '#f59e0b', glow: 'rgba(245,158,11,0.4)',  label: 'Good',      bg: 'rgba(245,158,11,0.12)' };
  if (score >= 40) return { color: '#f97316', glow: 'rgba(249,115,22,0.4)',  label: 'Average',   bg: 'rgba(249,115,22,0.12)' };
  return                   { color: '#ef4444', glow: 'rgba(239,68,68,0.4)',   label: 'Poor',      bg: 'rgba(239,68,68,0.12)' };
};

export default function ScoreGauge({ score, size = 160, shouldAnimate = true }) {
  const { darkMode } = useTheme();
  const hasScore = isValidScore(score);
  const clampedScore = hasScore ? Math.min(100, Math.max(0, score)) : null;
  const cfg = useMemo(
    () => (hasScore ? getScoreConfig(clampedScore) : null),
    [hasScore, clampedScore]
  );

  const radius       = (size / 2) - 14;
  const circumference = 2 * Math.PI * radius;
  const arcLength    = circumference * 0.75;            // 270° arc
  const dashOffset   = hasScore ? arcLength - (arcLength * clampedScore / 100) : arcLength;
  const rotation     = -225;                            // start from bottom-left

  if (!hasScore) {
    return (
      <div className="flex flex-col items-center gap-2.5" aria-label="No AI quality score available">
        <div className="relative" style={{ width: size, height: size }}>
          <svg width={size} height={size} className="rotate-0" aria-hidden="true">
            {/* Neutral track only — no zero-valued colored arc */}
            <circle
              cx={size / 2} cy={size / 2} r={radius}
              fill="none"
              stroke={darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.12)'}
              strokeWidth={10}
              strokeLinecap="round"
              strokeDasharray={`${arcLength} ${circumference}`}
              strokeDashoffset={0}
              transform={`rotate(${rotation} ${size / 2} ${size / 2})`}
            />
          </svg>

          <div className="absolute inset-0 flex flex-col items-center justify-center px-2 text-center">
            <span
              className={`${size <= 96 ? 'text-xl' : size <= 128 ? 'text-2xl' : 'text-3xl'} font-bold leading-none text-slate-500 dark:text-white/50`}
            >
              N/A
            </span>
          </div>
        </div>

        <div
          className="px-3 py-1 rounded-full text-xs font-medium text-center leading-tight max-w-[160px] text-slate-600 dark:text-white/60 bg-slate-100 dark:bg-white/[0.06] border border-slate-200 dark:border-white/[0.12]"
          title="No AI quality score available"
        >
          No AI score
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-3">
      <div className="relative" style={{ width: size, height: size }}>
        <svg width={size} height={size} className="rotate-0">
          {/* Background arc */}
          <circle
            cx={size / 2} cy={size / 2} r={radius}
            fill="none"
            stroke={darkMode ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.1)'}
            strokeWidth={10}
            strokeLinecap="round"
            strokeDasharray={`${arcLength} ${circumference}`}
            strokeDashoffset={0}
            transform={`rotate(${rotation} ${size / 2} ${size / 2})`}
          />
          {/* Score arc */}
          <motion.circle
            cx={size / 2} cy={size / 2} r={radius}
            fill="none"
            stroke={cfg.color}
            strokeWidth={10}
            strokeLinecap="round"
            strokeDasharray={`${arcLength} ${circumference}`}
            initial={{ strokeDashoffset: arcLength }}
            animate={{ strokeDashoffset: dashOffset }}
            transition={shouldAnimate ? { duration: 1.5, ease: 'easeOut', delay: 0.3 } : { duration: 0 }}
            transform={`rotate(${rotation} ${size / 2} ${size / 2})`}
            style={{ filter: `drop-shadow(0 0 6px ${cfg.glow})` }}
          />
        </svg>

        {/* Center content */}
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <motion.span
            initial={{ opacity: 0, scale: 0.5 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ delay: 0.5, type: 'spring', stiffness: 200 }}
            className={`${size <= 96 ? 'text-2xl' : size <= 128 ? 'text-3xl' : 'text-4xl'} font-black leading-none`}
            style={{ color: cfg.color, textShadow: `0 0 20px ${cfg.glow}` }}
          >
            {clampedScore}
          </motion.span>
          <span className="text-slate-500 dark:text-white/40 text-xs font-medium mt-0.5">/ 100</span>
        </div>
      </div>

      {/* Label badge */}
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.8 }}
        className="px-4 py-1.5 rounded-full text-sm font-semibold"
        style={{ color: cfg.color, background: cfg.bg, border: `1px solid ${cfg.color}30` }}
      >
        {cfg.label}
      </motion.div>
    </div>
  );
}

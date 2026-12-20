import { motion } from 'framer-motion';
import { Brain, Sparkles } from 'lucide-react';

const LoadingOverlay = ({ message = 'AI is reviewing your code...', subMessage = 'This usually takes 10–30 seconds' }) => (
  <motion.div
    initial={{ opacity: 0 }}
    animate={{ opacity: 1 }}
    exit={{ opacity: 0 }}
    className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 dark:bg-[rgba(7,7,15,0.85)]"
    style={{ backdropFilter: 'blur(8px)' }}
  >
    <motion.div
      initial={{ scale: 0.9, y: 20 }}
      animate={{ scale: 1, y: 0 }}
      className="glass-card p-6 sm:p-10 flex flex-col items-center gap-5 sm:gap-6 max-w-sm w-full mx-4"
    >
      {/* Animated Brain Icon */}
      <div className="relative">
        <motion.div
          animate={{ scale: [1, 1.1, 1], rotate: [0, 5, -5, 0] }}
          transition={{ duration: 2, repeat: Infinity, ease: 'easeInOut' }}
          className="w-16 h-16 rounded-2xl flex items-center justify-center"
          style={{ background: 'linear-gradient(135deg, #7c3aed, #4f46e5)', boxShadow: '0 0 30px rgba(124,58,237,0.5)' }}
        >
          <Brain className="w-8 h-8 text-white" />
        </motion.div>
        {/* Orbiting dot */}
        <motion.div
          animate={{ rotate: 360 }}
          transition={{ duration: 1.5, repeat: Infinity, ease: 'linear' }}
          className="absolute -top-1 -right-1 w-4 h-4"
        >
          <div className="w-3 h-3 bg-brand-400 rounded-full" style={{ boxShadow: '0 0 8px rgba(167,139,250,0.8)' }} />
        </motion.div>
      </div>

      {/* Dots animation */}
      <div className="flex gap-1.5">
        {[0, 1, 2, 3].map((i) => (
          <motion.div
            key={i}
            animate={{ y: [-4, 4, -4], opacity: [0.3, 1, 0.3] }}
            transition={{ duration: 1, delay: i * 0.15, repeat: Infinity }}
            className="w-2 h-2 bg-brand-500 dark:bg-brand-400 rounded-full"
          />
        ))}
      </div>

      <div className="text-center">
        <p className="text-slate-900 dark:text-white font-semibold text-lg">{message}</p>
        <p className="text-slate-500 dark:text-white/40 text-sm mt-1 flex items-center justify-center gap-1">
          <Sparkles className="w-3 h-3" />
          {subMessage}
        </p>
      </div>

      {/* Progress bar */}
      <div className="w-full h-1 bg-slate-200 dark:bg-white/10 rounded-full overflow-hidden">
        <motion.div
          animate={{ x: ['-100%', '100%'] }}
          transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut' }}
          className="h-full w-1/3 rounded-full"
          style={{ background: 'linear-gradient(90deg, transparent, #7c3aed, transparent)' }}
        />
      </div>
    </motion.div>
  </motion.div>
);

export default LoadingOverlay;

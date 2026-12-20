import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Eye, EyeOff, UserPlus, Code2, Check } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import toast from 'react-hot-toast';

const feature = (text) => (
  <li className="flex items-center gap-2 text-slate-500 dark:text-white/40 text-sm">
    <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
    {text}
  </li>
);

export default function RegisterPage() {
  const { register } = useAuth();
  const navigate     = useNavigate();
  const [form, setForm]       = useState({ name: '', email: '', password: '', confirm: '' });
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);

  const handle = (e) => setForm((p) => ({ ...p, [e.target.name]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    const trimmedName = form.name.trim();
    const trimmedEmail = form.email.trim();
    if (!trimmedName || !trimmedEmail || !form.password || !form.confirm) {
      return toast.error('All fields are required.');
    }
    if (trimmedName.length < 2 || trimmedName.length > 50) {
      return toast.error('Name must be between 2 and 50 characters.');
    }
    if (!/^\S+@\S+\.\S+$/.test(trimmedEmail)) {
      return toast.error('Please enter a valid email address.');
    }
    if (form.password.length < 6) return toast.error('Password must be at least 6 characters.');
    if (form.password !== form.confirm) return toast.error('Passwords do not match.');

    setLoading(true);
    try {
      await register(trimmedName, trimmedEmail, form.password);
      toast.success('Account created! Welcome aboard 🚀');
      navigate('/');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Registration failed. Try again.');
    } finally {
      setLoading(false);
    }
  };

  const strength = form.password.length >= 8 && /[A-Z]/.test(form.password) && /[0-9]/.test(form.password)
    ? 'strong' : form.password.length >= 6 ? 'medium' : form.password.length > 0 ? 'weak' : '';

  return (
    <div className="min-h-screen min-h-[100dvh] flex items-center justify-center p-4 sm:p-6 relative overflow-hidden">
      <div className="absolute top-1/3 right-1/4 w-96 h-96 bg-brand-700/15 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute bottom-1/4 left-1/4 w-80 h-80 bg-indigo-700/12 rounded-full blur-3xl pointer-events-none" />

      <motion.div
        initial={{ opacity: 0, y: 30 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
        className="w-full max-w-md"
      >
        {/* Logo */}
        <div className="text-center mb-8">
          <motion.div
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ type: 'spring', stiffness: 200, delay: 0.1 }}
            className="inline-flex items-center justify-center w-16 h-16 rounded-2xl mb-4"
            style={{ background: 'linear-gradient(135deg, #7c3aed, #4f46e5)', boxShadow: '0 0 30px rgba(124,58,237,0.4)' }}
          >
            <Code2 className="w-8 h-8 text-white" />
          </motion.div>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white mb-1 break-words">
            Join <span className="gradient-text">CodeLens AI</span>
          </h1>
          <p className="text-slate-500 dark:text-white/40 text-sm">Your AI-powered senior developer</p>
        </div>

        <div className="glass-card p-5 sm:p-8">
          <form onSubmit={submit} noValidate className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-white/70 mb-2">Full Name</label>
              <input id="register-name" name="name" type="text" autoComplete="name"
                value={form.name} onChange={handle} placeholder="John Doe" className="form-input" />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-white/70 mb-2">Email Address</label>
              <input id="register-email" name="email" type="email" autoComplete="email"
                value={form.email} onChange={handle} placeholder="you@example.com" className="form-input" />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-white/70 mb-2">Password</label>
              <div className="relative">
                <input id="register-password" name="password" type={showPass ? 'text' : 'password'}
                  value={form.password} onChange={handle} placeholder="Min. 6 characters" className="form-input pr-11" />
                <button type="button" onClick={() => setShowPass((p) => !p)}
                  aria-label={showPass ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-white/30 hover:text-slate-600 dark:hover:text-white/60 transition-colors">
                  {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {strength && (
                <div className="mt-2 flex gap-1">
                  {['weak', 'medium', 'strong'].map((s, i) => (
                    <div key={s} className={`h-1 flex-1 rounded-full transition-all duration-300 ${
                      strength === 'weak'   && i === 0 ? 'bg-red-500'     :
                      strength === 'medium' && i <= 1  ? 'bg-amber-500'   :
                      strength === 'strong'             ? 'bg-emerald-500' : 'bg-slate-200 dark:bg-white/10'
                    }`} />
                  ))}
                </div>
              )}
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-white/70 mb-2">Confirm Password</label>
              <input id="register-confirm" name="confirm" type="password"
                value={form.confirm} onChange={handle} placeholder="••••••••" className="form-input" />
            </div>

            <motion.button id="register-submit" type="submit" disabled={loading}
              className="btn-primary w-full h-12 text-base mt-2"
              whileHover={{ scale: 1.01 }} whileTap={{ scale: 0.99 }}>
              {loading
                ? <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                : <><UserPlus className="w-4 h-4" /> Create Free Account</>
              }
            </motion.button>
          </form>

          <ul className="mt-6 space-y-1.5">
            {feature('AI-powered code reviews')}
            {feature('Bug detection & quality scoring')}
            {feature('Full review history stored securely')}
          </ul>

          <div className="mt-6 pt-6 border-t border-slate-200 dark:border-white/[0.06] text-center">
            <p className="text-slate-500 dark:text-white/40 text-sm">
              Already have an account?{' '}
              <Link to="/login" className="text-brand-600 dark:text-brand-400 hover:text-brand-700 dark:hover:text-brand-300 font-medium transition-colors">Sign In</Link>
            </p>
          </div>
        </div>
      </motion.div>
    </div>
  );
}

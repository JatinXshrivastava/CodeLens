import { useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Code2, LayoutDashboard, History, LogOut, ChevronLeft, ChevronRight, Sun, Moon, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

const navItems = [
  { id: 'analyze', icon: LayoutDashboard, label: 'Analyze' },
  { id: 'history', icon: History,         label: 'History'  },
];

function SidebarInner({ activeTab, onTabChange, collapsed, darkMode, onThemeToggle, onCloseMobile, isMobile = false }) {
  const { user, logout } = useAuth();
  const initials = user?.name ? user.name.split(' ').map((n) => n[0]).join('').toUpperCase().slice(0, 2) : '?';
  const isCompact = !isMobile && collapsed;

  const handleNav = (id) => {
    onTabChange(id);
    if (isMobile) onCloseMobile?.();
  };

  return (
    <div className="flex flex-col flex-1 overflow-hidden h-full">
      {/* Logo */}
      <div className={`flex items-center gap-3 p-4 sm:p-5 pb-4 ${isCompact ? 'justify-center' : 'justify-between'}`}>
        <div className={`flex items-center gap-3 min-w-0 ${isCompact ? 'justify-center' : ''}`}>
          <div
            className="w-9 h-9 shrink-0 rounded-xl flex items-center justify-center"
            style={{ background: 'linear-gradient(135deg, #7c3aed, #4f46e5)', boxShadow: '0 0 16px rgba(124,58,237,0.4)' }}
          >
            <Code2 className="w-5 h-5 text-white" />
          </div>
          {!isCompact && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.08 }} className="min-w-0">
              <div className="text-slate-900 dark:text-white font-bold text-base leading-tight">CodeLens</div>
              <div className="text-brand-600 dark:text-brand-400 text-xs font-medium">AI</div>
            </motion.div>
          )}
        </div>
        {isMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="p-1.5 rounded-lg text-slate-500 dark:text-white/50 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Nav */}
      <nav className="flex-1 px-3 py-2 space-y-1 overflow-y-auto">
        {navItems.map(({ id, icon: Icon, label }) => (
          <button
            key={id}
            id={isMobile ? `mobile-nav-${id}` : `nav-${id}`}
            type="button"
            onClick={() => handleNav(id)}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all duration-200 group ${
              activeTab === id
                ? 'text-brand-700 dark:text-white border border-brand-500/30 dark:border-brand-500/25'
                : 'text-slate-500 dark:text-white/40 hover:text-slate-800 dark:hover:text-white/70 hover:bg-slate-100 dark:hover:bg-white/[0.04]'
            } ${isCompact ? 'justify-center' : ''}`}
            style={activeTab === id ? {
              background: darkMode
                ? 'linear-gradient(135deg, rgba(124,58,237,0.2), rgba(79,70,229,0.15))'
                : 'linear-gradient(135deg, rgba(124,58,237,0.12), rgba(79,70,229,0.08))',
            } : {}}
            title={isCompact ? label : ''}
          >
            <Icon className={`w-4 h-4 shrink-0 ${activeTab === id ? 'text-brand-600 dark:text-brand-400' : ''}`} />
            {!isCompact && (
              <motion.span
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="text-sm font-medium truncate"
              >
                {label}
              </motion.span>
            )}
          </button>
        ))}
      </nav>

      {/* Bottom section */}
      <div className="p-3 border-t border-slate-200 dark:border-white/[0.05] space-y-1 shrink-0">
        {/* Theme toggle */}
        <button
          id={isMobile ? 'mobile-theme-toggle' : 'theme-toggle'}
          type="button"
          onClick={onThemeToggle}
          className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-slate-600 dark:text-white/40 hover:text-slate-900 dark:hover:text-white/70 hover:bg-slate-100 dark:hover:bg-white/[0.04] transition-all ${isCompact ? 'justify-center' : ''}`}
          title={isCompact ? (darkMode ? 'Light Mode' : 'Dark Mode') : ''}
        >
          {darkMode ? <Sun className="w-4 h-4 shrink-0" /> : <Moon className="w-4 h-4 shrink-0" />}
          {!isCompact && <span className="text-sm font-medium truncate">{darkMode ? 'Light Mode' : 'Dark Mode'}</span>}
        </button>

        {/* User */}
        <div className={`flex items-center gap-3 px-3 py-2.5 rounded-xl ${isCompact ? 'justify-center' : ''}`}>
          <div
            className="w-7 h-7 shrink-0 rounded-lg flex items-center justify-center text-xs font-bold text-white"
            style={{ background: 'linear-gradient(135deg, #7c3aed, #4f46e5)' }}
          >
            {initials}
          </div>
          {!isCompact && (
            <div className="flex-1 min-w-0">
              <div className="text-slate-800 dark:text-white/80 text-xs font-medium truncate">{user?.name}</div>
              <div className="text-slate-400 dark:text-white/30 text-xs truncate">{user?.email}</div>
            </div>
          )}
        </div>

        {/* Logout */}
        <button
          id={isMobile ? 'mobile-logout-btn' : 'logout-btn'}
          type="button"
          onClick={() => {
            if (isMobile) onCloseMobile?.();
            logout();
          }}
          className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl text-red-600 dark:text-red-400/70 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/[0.08] transition-all ${isCompact ? 'justify-center' : ''}`}
          title={isCompact ? 'Logout' : ''}
        >
          <LogOut className="w-4 h-4 shrink-0" />
          {!isCompact && <span className="text-sm font-medium truncate">Sign Out</span>}
        </button>
      </div>
    </div>
  );
}

export default function Sidebar({
  activeTab,
  onTabChange,
  collapsed,
  onToggle,
  darkMode,
  onThemeToggle,
  mobileOpen = false,
  onCloseMobile,
}) {
  // Close mobile drawer on Escape
  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onCloseMobile?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen, onCloseMobile]);

  return (
    <>
      {/* Desktop / Tablet sidebar (md+) */}
      <motion.aside
        animate={{ width: collapsed ? 72 : 240 }}
        transition={{ duration: 0.25, ease: 'easeInOut' }}
        className="hidden md:flex relative z-30 flex-col shrink-0 h-screen bg-white/95 dark:bg-[rgba(13,13,26,0.95)] border-r border-slate-200 dark:border-white/[0.06] transition-colors duration-200"
      >
        {/* Collapse toggle (placed outside inner overflow-hidden so it is never clipped) */}
        <button
          id="sidebar-toggle"
          type="button"
          onClick={onToggle}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="absolute top-6 -right-3.5 z-40 w-7 h-7 rounded-full flex items-center justify-center bg-white dark:bg-[#16162b] text-slate-600 dark:text-white/80 hover:text-white hover:bg-brand-600 dark:hover:bg-brand-600 border border-slate-300 dark:border-white/20 hover:border-brand-500 dark:hover:border-brand-400 shadow-md shadow-slate-900/10 dark:shadow-black/50 transition-all duration-200 cursor-pointer focus:outline-none focus:ring-2 focus:ring-brand-500/60"
        >
          {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
        </button>

        <SidebarInner
          activeTab={activeTab}
          onTabChange={onTabChange}
          collapsed={collapsed}
          darkMode={darkMode}
          onThemeToggle={onThemeToggle}
        />
      </motion.aside>

      {/* Mobile slide-over drawer (< md) */}
      <AnimatePresence>
        {mobileOpen && (
          <div className="fixed inset-0 z-50 md:hidden flex">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              onClick={onCloseMobile}
              className="fixed inset-0 bg-slate-900/50 dark:bg-black/70 backdrop-blur-sm"
            />
            <motion.aside
              initial={{ x: -260 }}
              animate={{ x: 0 }}
              exit={{ x: -260 }}
              transition={{ duration: 0.22, ease: 'easeOut' }}
              className="relative z-10 w-[260px] max-w-[82vw] h-[100dvh] flex flex-col bg-white dark:bg-[#0d0d1a] border-r border-slate-200 dark:border-white/[0.08] shadow-2xl"
            >
              <SidebarInner
                activeTab={activeTab}
                onTabChange={onTabChange}
                collapsed={false}
                darkMode={darkMode}
                onThemeToggle={onThemeToggle}
                onCloseMobile={onCloseMobile}
                isMobile
              />
            </motion.aside>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}

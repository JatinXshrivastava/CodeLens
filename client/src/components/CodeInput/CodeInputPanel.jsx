import { useState, useCallback, useRef, useEffect } from 'react';
import { motion } from 'framer-motion';
import { Code2, FileUp, Github, Send, Loader2, ArrowLeft, GitBranch, X } from 'lucide-react';
import Editor from '@monaco-editor/react';
import { useDropzone } from 'react-dropzone';
import { analyzeAPI } from '../../utils/api';
import { useTheme } from '../../context/ThemeContext';
import {
  MAX_CODE_LENGTH,
  MAX_UPLOAD_BYTES,
  SUPPORTED_LANGUAGES,
  ALLOWED_UPLOAD_EXTENSIONS,
  getDefaultExtension,
  getDefaultFilename,
  getLanguageLabel,
  getMonacoLanguage,
} from '../../utils/languages';
import { ANALYSIS_MODES, normalizeAnalysisMode } from '../../utils/analysisMeta';
import toast from 'react-hot-toast';

const TABS = [
  { id: 'paste',  icon: Code2,   label: 'Paste Code'   },
  { id: 'upload', icon: FileUp,  label: 'Upload File'   },
  { id: 'github', icon: Github,  label: 'GitHub Repo'   },
];

const DEFAULT_EDITOR_PLACEHOLDER = '// Paste your code here...\n';
const MAX_BATCH_FILES = 8;

function validateUploadFile(file) {
  const name = file?.name || '';
  const dot = name.lastIndexOf('.');
  const ext = dot !== -1 ? name.slice(dot).toLowerCase() : '';
  if (!ext || !ALLOWED_UPLOAD_EXTENSIONS.has(ext)) {
    return {
      code: 'file-invalid-type',
      message: `Unsupported file type "${ext || 'unknown'}". Please upload a supported source code file.`,
    };
  }
  if (typeof file?.size === 'number' && file.size === 0) {
    return {
      code: 'file-empty',
      message: 'Uploaded file is empty. Please select a file containing source code.',
    };
  }
  return null;
}

export default function CodeInputPanel({
  onResult,
  onLoading,
  loading,
  restoredReview,
  mode: controlledMode,
  onModeChange,
}) {
  const { darkMode } = useTheme();
  const [tab,      setTab]      = useState('paste');
  const [internalMode, setInternalMode] = useState('ai');
  const mode = normalizeAnalysisMode(controlledMode) || internalMode;
  const setMode = useCallback((nextMode) => {
    const valid = normalizeAnalysisMode(nextMode);
    if (!valid) return;
    setInternalMode(valid);
    onModeChange?.(valid);
  }, [onModeChange]);
  const [code,     setCode]     = useState(DEFAULT_EDITOR_PLACEHOLDER);
  const [language, setLanguage] = useState('javascript');
  const [filename, setFilename] = useState('');
  const [ghUrl,    setGhUrl]    = useState('');
  const [ghRepo,   setGhRepo]   = useState(null);
  const [ghFiles,  setGhFiles]  = useState([]);
  const [ghPath,   setGhPath]   = useState('');
  const [ghError,  setGhError]  = useState('');
  const [ghSelectedFile, setGhSelectedFile] = useState(null);
  const [multiSelect, setMultiSelect] = useState(false);
  const [ghSelectedFiles, setGhSelectedFiles] = useState([]);
  const [ghLoading,setGhLoading]= useState(false);
  const [uploadFile,setUploadFile]=useState(null);
  const ghRequestIdRef = useRef(0);
  const lastRestoreKeyRef = useRef(null);
  const submitLockRef = useRef(false);
  const analyzeAbortRef = useRef(null);

  // Abort any in-flight analysis request if component unmounts
  useEffect(() => {
    return () => {
      analyzeAbortRef.current?.abort();
      submitLockRef.current = false;
    };
  }, []);

  // Restore original code, exact language, and filename only on explicit reopen from History
  useEffect(() => {
    if (!restoredReview?.key || restoredReview.key === lastRestoreKeyRef.current) return;
    lastRestoreKeyRef.current = restoredReview.key;
    setTab('paste');
    setUploadFile(null);
    setGhSelectedFile(null);
    setGhSelectedFiles([]);
    setMultiSelect(false);
    setCode(typeof restoredReview.code === 'string' ? restoredReview.code : '');
    const restoredLang = typeof restoredReview.language === 'string'
      ? restoredReview.language.trim().toLowerCase()
      : '';
    setLanguage(restoredLang || 'plaintext');
    setFilename(restoredReview.filename || '');
    const restoredMode = normalizeAnalysisMode(restoredReview.mode);
    if (restoredMode) {
      setMode(restoredMode);
    }
  }, [restoredReview, setMode]);

  // Clear inactive transient file selections when switching input methods
  const handleTabChange = (nextTab) => {
    if (nextTab === tab) return;
    if (tab === 'upload') setUploadFile(null);
    if (tab === 'github') {
      setGhSelectedFile(null);
      setGhSelectedFiles([]);
    }
    setTab(nextTab);
  };

  // Reset GitHub navigation state whenever the URL changes
  const handleGhUrlChange = (e) => {
    ghRequestIdRef.current += 1; // ignore any in-flight request for the previous URL
    setGhUrl(e.target.value);
    setGhRepo(null);
    setGhPath('');
    setGhFiles([]);
    setGhError('');
    setGhSelectedFile(null);
    setGhSelectedFiles([]);
    setGhLoading(false);
  };

  /* ── File Drop ── */
  const onDrop = useCallback((accepted) => {
    if (accepted.length > 0) {
      setUploadFile(accepted[0]);
    }
  }, []);
  const onDropRejected = useCallback((rejections) => {
    setUploadFile(null);
    const firstErr = rejections?.[0]?.errors?.[0];
    if (!firstErr) {
      toast.error('File could not be accepted.');
      return;
    }
    if (firstErr.code === 'file-too-large') {
      toast.error('File is too large. Maximum allowed size is 2 MB.');
    } else if (firstErr.code === 'too-many-files') {
      toast.error('Please upload only one file at a time.');
    } else {
      toast.error(firstErr.message || 'Unsupported file type.');
    }
  }, []);
  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    onDropRejected,
    validator: validateUploadFile,
    maxFiles: 1,
    maxSize: MAX_UPLOAD_BYTES,
  });

  /* ── Analyze paste/editor ── */
  const analyzePaste = async () => {
    if (submitLockRef.current || loading) return;
    if (!code.trim() || code === DEFAULT_EDITOR_PLACEHOLDER) {
      return toast.error('Please enter some code first.');
    }
    if (code.length > MAX_CODE_LENGTH) {
      return toast.error(`Code is too long (${code.length.toLocaleString()} / ${MAX_CODE_LENGTH.toLocaleString()} characters).`);
    }
    const targetFilename = filename.trim() || getDefaultFilename(language);
    const controller = new AbortController();
    analyzeAbortRef.current = controller;
    submitLockRef.current = true;
    onLoading(true);
    try {
      const { data } = await analyzeAPI.analyzeText(
        { code, language, filename: targetFilename, mode },
        { signal: controller.signal }
      );
      onResult(data);
      toast.success('Analysis complete! 🎉');
    } catch (err) {
      if (err.code === 'ERR_CANCELED') return;
      toast.error(err.response?.data?.message || 'Analysis failed.');
    } finally {
      if (analyzeAbortRef.current === controller) analyzeAbortRef.current = null;
      submitLockRef.current = false;
      onLoading(false);
    }
  };

  /* ── Analyze uploaded file ── */
  const analyzeUpload = async () => {
    if (submitLockRef.current || loading) return;
    if (!uploadFile) return toast.error('Please drop or select a file first.');
    if (uploadFile.size === 0) {
      setUploadFile(null);
      return toast.error('Uploaded file is empty. Please select a file containing source code.');
    }
    const controller = new AbortController();
    analyzeAbortRef.current = controller;
    submitLockRef.current = true;
    onLoading(true);
    try {
      const fd = new FormData();
      fd.append('file', uploadFile);
      fd.append('mode', mode);
      const { data } = await analyzeAPI.analyzeFile(fd, { signal: controller.signal });
      onResult(data);
      toast.success('File analyzed! 🎉');
    } catch (err) {
      if (err.code === 'ERR_CANCELED') return;
      toast.error(err.response?.data?.message || 'File analysis failed.');
    } finally {
      if (analyzeAbortRef.current === controller) analyzeAbortRef.current = null;
      submitLockRef.current = false;
      onLoading(false);
    }
  };

  /* ── Load GitHub directory/root/parent while preserving branch ── */
  const loadGhDirectory = async ({ url = ghUrl, path: nextPath, branch, resetOnError = false } = {}) => {
    const trimmedUrl = url.trim();
    if (!trimmedUrl) {
      toast.error('Please enter a GitHub repository URL.');
      return;
    }

    const requestId = ++ghRequestIdRef.current;
    setGhLoading(true);
    setGhError('');
    setGhSelectedFile(null);

    try {
      const payload = { url: trimmedUrl };
      if (typeof nextPath === 'string') payload.path = nextPath;
      if (branch) payload.branch = branch;

      const { data } = await analyzeAPI.fetchGitHubFiles(payload);
      if (requestId !== ghRequestIdRef.current) return;

      const resolvedBranch = data.branch || branch || null;
      setGhRepo({ owner: data.owner, repo: data.repo, branch: resolvedBranch });
      setGhPath(data.path || '');
      setGhFiles(Array.isArray(data.files) ? data.files : []);
      setGhSelectedFile(data.selectedFile || null);
    } catch (err) {
      if (requestId !== ghRequestIdRef.current) return;
      const message = err.response?.data?.message || 'Failed to fetch repository contents.';
      setGhError(message);
      if (resetOnError) {
        setGhRepo(null);
        setGhPath('');
        setGhFiles([]);
      }
      toast.error(message);
    } finally {
      if (requestId === ghRequestIdRef.current) {
        setGhLoading(false);
      }
    }
  };

  /* ── Initial Fetch / Reload URL ── */
  const fetchGhFiles = () => {
    if (ghLoading || loading) return;
    loadGhDirectory({ url: ghUrl, resetOnError: true });
  };

  /* ── Navigate to parent directory or root ── */
  const navigateGhPath = (targetPath) => {
    if (ghLoading || loading || !ghRepo) return;
    loadGhDirectory({
      url: `https://github.com/${ghRepo.owner}/${ghRepo.repo}`,
      path: targetPath,
      branch: ghRepo.branch || undefined,
    });
  };

  const navigateGhParent = () => {
    if (!ghPath) return;
    const lastSlash = ghPath.lastIndexOf('/');
    const parentPath = lastSlash !== -1 ? ghPath.slice(0, lastSlash) : '';
    navigateGhPath(parentPath);
  };

  /* ── Handle clicking a folder or file row ── */
  const handleGhItemClick = (file) => {
    if (ghLoading || loading) return;
    if (file.type === 'dir') {
      loadGhDirectory({
        url: ghRepo ? `https://github.com/${ghRepo.owner}/${ghRepo.repo}` : ghUrl,
        path: file.path,
        branch: file.branch || ghRepo?.branch || undefined,
      });
      return;
    }
    if (multiSelect) {
      setGhSelectedFiles((prev) => {
        const exists = prev.some((item) => item.path === file.path);
        if (exists) {
          return prev.filter((item) => item.path !== file.path);
        }
        if (prev.length >= MAX_BATCH_FILES) {
          toast.error(`Maximum ${MAX_BATCH_FILES} files per batch.`);
          return prev;
        }
        return [...prev, file];
      });
      return;
    }
    setGhSelectedFile(file);
  };

  /* ── Analyze currently selected GitHub batch (opt-in multi-file) ── */
  const analyzeSelectedGhBatch = async () => {
    if (submitLockRef.current || loading || ghLoading || ghSelectedFiles.length === 0) return;
    const owner = ghRepo?.owner || ghSelectedFiles[0]?.owner;
    const repo = ghRepo?.repo || ghSelectedFiles[0]?.repo;
    const branch = ghRepo?.branch || ghSelectedFiles[0]?.branch || undefined;
    if (!owner || !repo) {
      return toast.error('Cannot analyze selected files without repository context.');
    }

    const paths = ghSelectedFiles.map((f) => f.path);
    const controller = new AbortController();
    analyzeAbortRef.current = controller;
    submitLockRef.current = true;
    onLoading(true);
    try {
      const { data } = await analyzeAPI.analyzeGitHubBatch(
        { owner, repo, branch, paths, mode },
        { signal: controller.signal }
      );
      onResult(data);
      toast.success(`Analyzed ${paths.length} file${paths.length === 1 ? '' : 's'}!`);
    } catch (err) {
      if (err.code === 'ERR_CANCELED') return;
      toast.error(err.response?.data?.message || 'Batch analysis failed.');
    } finally {
      if (analyzeAbortRef.current === controller) analyzeAbortRef.current = null;
      submitLockRef.current = false;
      onLoading(false);
    }
  };

  const toggleMultiSelect = () => {
    setMultiSelect((prev) => {
      const next = !prev;
      if (next) {
        setGhSelectedFile(null);
      } else {
        setGhSelectedFiles([]);
      }
      return next;
    });
  };

  /* ── Analyze currently selected GitHub file ── */
  const analyzeSelectedGhFile = async () => {
    if (submitLockRef.current || !ghSelectedFile || loading || ghLoading) return;
    const owner = ghSelectedFile.owner || ghRepo?.owner;
    const repo = ghSelectedFile.repo || ghRepo?.repo;
    const branch = ghSelectedFile.branch || ghRepo?.branch || undefined;
    if (!owner || !repo || !ghSelectedFile.path) {
      return toast.error('Cannot analyze this file.');
    }

    const controller = new AbortController();
    analyzeAbortRef.current = controller;
    submitLockRef.current = true;
    onLoading(true);
    try {
      const { data } = await analyzeAPI.analyzeGitHubFile(
        {
          owner,
          repo,
          branch,
          path: ghSelectedFile.path,
          filename: ghSelectedFile.name,
          githubUrl: `https://github.com/${owner}/${repo}`,
          mode,
        },
        { signal: controller.signal }
      );
      onResult(data);
      toast.success(`${ghSelectedFile.name} analyzed! 🎉`);
    } catch (err) {
      if (err.code === 'ERR_CANCELED') return;
      toast.error(err.response?.data?.message || 'Analysis failed.');
    } finally {
      if (analyzeAbortRef.current === controller) analyzeAbortRef.current = null;
      submitLockRef.current = false;
      onLoading(false);
    }
  };

  const isCustomLanguage = language && !SUPPORTED_LANGUAGES.includes(language);
  const isOverCodeLimit = code.length > MAX_CODE_LENGTH;
  const activeModeMeta = ANALYSIS_MODES.find((m) => m.id === mode) || ANALYSIS_MODES[0];

  return (
    <div className="glass-card flex flex-col h-full overflow-hidden">
      {/* Tab bar */}
      <div className="flex flex-wrap items-center gap-1.5 p-2.5 sm:p-3 border-b border-slate-200 dark:border-white/[0.06] shrink-0">
        <div className="flex items-center gap-1 flex-wrap min-w-0">
          {TABS.map(({ id, icon: Icon, label }) => (
            <button
              key={id}
              id={`tab-${id}`}
              onClick={() => handleTabChange(id)}
              className={`tab-btn px-2.5 sm:px-4 py-2 sm:py-2.5 text-xs sm:text-sm ${tab === id ? 'active' : ''}`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              {label}
            </button>
          ))}
        </div>
        {tab === 'paste' && (
          <div className="w-full sm:w-auto sm:ml-auto shrink-0">
            <select
              id="language-select"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="w-full sm:w-auto text-xs bg-slate-100 dark:bg-white/[0.06] border border-slate-200 dark:border-white/10 text-slate-700 dark:text-white/70 rounded-lg px-2.5 py-1.5 outline-none focus:border-brand-500/50 cursor-pointer"
            >
              {isCustomLanguage && (
                <option value={language} className="bg-white text-slate-900 dark:bg-surface-800 dark:text-white">
                  {getLanguageLabel(language)} (saved)
                </option>
              )}
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l} value={l} className="bg-white text-slate-900 dark:bg-surface-800 dark:text-white">
                  {getLanguageLabel(l)}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Analysis mode selector */}
      <div className="px-2.5 sm:px-3 py-2 border-b border-slate-200 dark:border-white/[0.06] bg-slate-50/70 dark:bg-white/[0.015] shrink-0 flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-white/40">
            Mode
          </span>
          <div
            role="radiogroup"
            aria-label="Analysis mode"
            className="inline-flex items-center p-0.5 rounded-lg bg-slate-200/70 dark:bg-white/[0.06] border border-slate-200 dark:border-white/[0.08] flex-wrap sm:flex-nowrap"
          >
            {ANALYSIS_MODES.map((m) => {
              const selected = mode === m.id;
              return (
                <button
                  key={m.id}
                  id={`mode-${m.id}-btn`}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  title={m.description}
                  onClick={() => setMode(m.id)}
                  className={`px-2.5 py-1 rounded-md text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap ${
                    selected
                      ? 'bg-white dark:bg-brand-600/80 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-white/55 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>
        </div>
        <p className="text-[11px] text-slate-500 dark:text-white/40 leading-snug">
          {activeModeMeta.description}
        </p>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-hidden flex flex-col">

        {/* ── PASTE TAB ── */}
        {tab === 'paste' && (
          <>
            <div className="flex-1 overflow-hidden">
              <Editor
                height="100%"
                language={getMonacoLanguage(language)}
                value={code}
                onChange={(v) => setCode(v ?? '')}
                theme={darkMode ? 'vs-dark' : 'light'}
                options={{
                  fontSize: 13,
                  fontFamily: "'JetBrains Mono', monospace",
                  minimap: { enabled: false },
                  scrollBeyondLastLine: false,
                  lineNumbers: 'on',
                  padding: { top: 16, bottom: 16 },
                  wordWrap: 'on',
                  smoothScrolling: true,
                  cursorSmoothCaretAnimation: 'on',
                }}
              />
            </div>
            <div className="p-2.5 sm:p-3 border-t border-slate-200 dark:border-white/[0.06] shrink-0 flex flex-wrap sm:flex-nowrap items-center gap-2 sm:gap-3">
              <input
                value={filename}
                onChange={(e) => setFilename(e.target.value)}
                placeholder={`filename${getDefaultExtension(language)} (optional)`}
                className="form-input flex-1 min-w-[140px] h-9 py-1.5 text-xs"
              />
              <span
                className={`text-[11px] font-mono shrink-0 ${
                  isOverCodeLimit ? 'text-red-500 dark:text-red-400' : 'text-slate-400 dark:text-white/30'
                }`}
              >
                {code.length.toLocaleString()} / {MAX_CODE_LENGTH.toLocaleString()}
              </span>
              <motion.button
                id="analyze-paste-btn"
                onClick={analyzePaste}
                disabled={loading}
                className="btn-primary h-9 px-5 w-full sm:w-auto shrink-0"
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
              >
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <><Send className="w-3.5 h-3.5" /> Analyze</>}
              </motion.button>
            </div>
          </>
        )}

        {/* ── UPLOAD TAB ── */}
        {tab === 'upload' && (
          <div className="flex-1 flex flex-col items-center justify-center p-4 sm:p-6 gap-4 min-w-0">
            <div
              {...getRootProps()}
              id="dropzone"
              className={`w-full max-w-lg border-2 border-dashed rounded-2xl p-6 sm:p-10 text-center cursor-pointer transition-all duration-200 min-w-0 ${
                isDragActive
                  ? 'border-brand-500 bg-brand-500/10'
                  : 'border-slate-300 dark:border-white/15 hover:border-brand-500/50 hover:bg-slate-100/80 dark:hover:bg-white/[0.03]'
              }`}
            >
              <input {...getInputProps()} />
              <FileUp className="w-9 h-9 sm:w-10 sm:h-10 text-slate-400 dark:text-white/30 mx-auto mb-3" />
              {uploadFile ? (
                <div className="min-w-0">
                  <div className="inline-flex items-center justify-center gap-2 max-w-full flex-wrap">
                    <p className="text-emerald-600 dark:text-emerald-400 font-semibold break-all text-sm sm:text-base">{uploadFile.name}</p>
                    <button
                      type="button"
                      aria-label="Remove selected file"
                      title="Remove selected file"
                      onClick={(e) => {
                        e.stopPropagation();
                        setUploadFile(null);
                      }}
                      className="p-0.5 rounded-md text-slate-400 dark:text-white/40 hover:text-slate-800 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/10 transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-slate-500 dark:text-white/30 text-sm mt-1">{(uploadFile.size / 1024).toFixed(1)} KB • Ready to analyze</p>
                </div>
              ) : (
                <div>
                  <p className="text-slate-700 dark:text-white/60 font-medium mb-1">Drop your code file here</p>
                  <p className="text-slate-500 dark:text-white/30 text-sm">or click to browse • Max 2MB</p>
                  <p className="text-slate-400 dark:text-white/20 text-xs mt-2">Supports .js .ts .py .java .cpp .go .rb .php and more</p>
                </div>
              )}
            </div>
            {uploadFile && (
              <motion.button
                id="analyze-upload-btn"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                onClick={analyzeUpload}
                disabled={loading}
                className="btn-primary h-11 px-8"
              >
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <><Send className="w-4 h-4" /> Analyze File</>}
              </motion.button>
            )}
          </div>
        )}

        {/* ── GITHUB TAB ── */}
        {tab === 'github' && (
          <div className="flex-1 flex flex-col p-3 sm:p-4 gap-3 overflow-hidden min-w-0">
            <div className="flex gap-2 shrink-0 min-w-0">
              <input
                id="github-url-input"
                value={ghUrl}
                onChange={handleGhUrlChange}
                onKeyDown={(e) => e.key === 'Enter' && fetchGhFiles()}
                placeholder="https://github.com/owner/repo"
                className="form-input flex-1 min-w-0 h-10 py-2 text-xs sm:text-sm"
              />
              <button
                id="fetch-github-btn"
                onClick={fetchGhFiles}
                disabled={ghLoading || loading}
                aria-label="Fetch GitHub repository"
                title="Fetch GitHub repository"
                className="btn-primary h-10 px-4 shrink-0"
              >
                {ghLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Github className="w-4 h-4" />}
              </button>
            </div>

            {ghError && (
              <div className="px-3 py-2 rounded-lg text-xs text-red-700 dark:text-red-300 bg-red-500/10 border border-red-500/25 dark:border-red-500/20 shrink-0">
                {ghError}
              </div>
            )}

            {ghRepo && (
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-white/40 flex-wrap shrink-0">
                <div className="flex items-center gap-2 flex-wrap min-w-0">
                {ghPath && (
                  <button
                    type="button"
                    id="github-back-btn"
                    onClick={navigateGhParent}
                    disabled={ghLoading || loading}
                    aria-label="Go to parent folder"
                    title="Go to parent folder"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-100 dark:bg-white/[0.05] hover:bg-slate-200 dark:hover:bg-white/[0.1] text-slate-700 dark:text-white/70 hover:text-slate-900 dark:hover:text-white transition-colors disabled:opacity-40"
                  >
                    <ArrowLeft className="w-3 h-3" />
                    Back
                  </button>
                )}
                {ghRepo.branch && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-brand-500/10 dark:bg-brand-500/15 border border-brand-500/25 text-brand-700 dark:text-brand-300 font-mono">
                    <GitBranch className="w-3 h-3" />
                    {ghRepo.branch}
                  </span>
                )}
                <button
                  type="button"
                  id="github-root-btn"
                  onClick={() => navigateGhPath('')}
                  disabled={ghLoading || loading}
                  className="hover:text-brand-600 dark:hover:text-brand-400 transition-colors disabled:opacity-40"
                >
                  {ghRepo.repo}
                </button>
                {ghPath && ghPath.split('/').map((segment, idx, parts) => {
                  const targetPath = parts.slice(0, idx + 1).join('/');
                  const isLast = idx === parts.length - 1;
                  return (
                    <span key={targetPath} className="inline-flex items-center gap-2">
                      <span>/</span>
                      {isLast ? (
                        <span className="text-slate-800 dark:text-white/70 font-medium">{segment}</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => navigateGhPath(targetPath)}
                          disabled={ghLoading || loading}
                          className="hover:text-brand-600 dark:hover:text-brand-400 transition-colors disabled:opacity-40"
                        >
                          {segment}
                        </button>
                      )}
                    </span>
                  );
                })}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    id="github-multiselect-toggle"
                    type="button"
                    aria-pressed={multiSelect}
                    onClick={toggleMultiSelect}
                    disabled={loading || ghLoading}
                    className={`px-2 py-1 rounded-md border text-[11px] font-medium transition-colors ${
                      multiSelect
                        ? 'bg-brand-500/15 border-brand-500/40 text-brand-700 dark:text-brand-300'
                        : 'bg-slate-100 dark:bg-white/[0.05] border-slate-200 dark:border-white/10 text-slate-600 dark:text-white/60 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Multi-file
                  </button>
                  {multiSelect && (
                    <span className="text-[11px] font-mono text-slate-500 dark:text-white/45" aria-live="polite">
                      {ghSelectedFiles.length}/{MAX_BATCH_FILES}
                    </span>
                  )}
                  {multiSelect && ghSelectedFiles.length > 0 && (
                    <button
                      id="github-clear-selection-btn"
                      type="button"
                      onClick={() => setGhSelectedFiles([])}
                      disabled={loading || ghLoading}
                      className="text-[11px] text-slate-500 dark:text-white/45 hover:text-red-600 dark:hover:text-red-400 transition-colors"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
            )}

            {ghLoading ? (
              <div className="flex-1 flex items-center justify-center">
                <div className="flex items-center gap-2 text-slate-500 dark:text-white/40 text-sm">
                  <Loader2 className="w-4 h-4 animate-spin text-brand-600 dark:text-brand-400" />
                  Loading repository contents...
                </div>
              </div>
            ) : ghFiles.length > 0 ? (
              <div className="flex-1 overflow-y-auto panel-scroll space-y-1">
                {ghFiles.map((file) => {
                  const isMultiChecked = multiSelect && file.type === 'file' && ghSelectedFiles.some((f) => f.path === file.path);
                  const isSelected = multiSelect
                    ? isMultiChecked
                    : (ghSelectedFile?.path === file.path && file.type === 'file');
                  return (
                    <button
                      key={file.path}
                      type="button"
                      role={multiSelect && file.type === 'file' ? 'checkbox' : undefined}
                      aria-checked={multiSelect && file.type === 'file' ? isMultiChecked : undefined}
                      onClick={() => handleGhItemClick(file)}
                      disabled={loading || ghLoading}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm text-left transition-all border disabled:opacity-50 ${
                        isSelected
                          ? 'bg-brand-500/15 dark:bg-brand-600/20 border-brand-500/40 text-slate-900 dark:text-white'
                          : 'hover:bg-slate-100 dark:hover:bg-white/[0.05] border-transparent hover:border-slate-200 dark:hover:border-white/[0.08]'
                      }`}
                    >
                      {multiSelect && file.type === 'file' && (
                        <span
                          aria-hidden="true"
                          className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 text-[10px] font-bold ${
                            isMultiChecked
                              ? 'bg-brand-600 border-brand-600 text-white'
                              : 'border-slate-300 dark:border-white/25'
                          }`}
                        >
                          {isMultiChecked ? '✓' : ''}
                        </span>
                      )}
                      <span className="text-lg">{file.type === 'dir' ? '📁' : '📄'}</span>
                      <div className="flex-1 min-w-0">
                        <div className="text-slate-800 dark:text-white/80 font-medium truncate">{file.name}</div>
                        {file.language && file.language !== 'plaintext' && (
                          <div className="text-slate-400 dark:text-white/30 text-xs">{file.language}</div>
                        )}
                      </div>
                      {file.type === 'file' && file.size > 0 && (
                        <span className="text-slate-400 dark:text-white/20 text-xs shrink-0">{(file.size / 1024).toFixed(1)}KB</span>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : ghRepo ? (
              <div className="flex-1 flex items-center justify-center">
                <p className="text-slate-400 dark:text-white/30 text-sm">No supported code files in this folder.</p>
              </div>
            ) : (
              <div className="flex-1 flex items-center justify-center">
                <div className="text-center text-slate-400 dark:text-white/25">
                  <Github className="w-10 h-10 mx-auto mb-3 opacity-40" />
                  <p className="text-sm">Enter a GitHub repo URL above</p>
                  <p className="text-xs mt-1">Public repos work without a token</p>
                </div>
              </div>
            )}

            {!multiSelect && ghSelectedFile && (
              <div className="pt-3 border-t border-slate-200 dark:border-white/[0.06] shrink-0 flex flex-wrap sm:flex-nowrap items-center gap-2 sm:gap-3">
                <div className="flex-1 min-w-0">
                  <div className="text-slate-800 dark:text-white/80 text-xs font-mono break-all sm:truncate">{ghSelectedFile.path}</div>
                  {(ghSelectedFile.branch || ghRepo?.branch) && (
                    <div className="text-slate-500 dark:text-white/30 text-[11px] font-mono truncate">
                      branch: {ghSelectedFile.branch || ghRepo.branch}
                    </div>
                  )}
                </div>
                <button
                  id="analyze-github-file-btn"
                  type="button"
                  onClick={analyzeSelectedGhFile}
                  disabled={loading || ghLoading}
                  className="btn-primary h-9 px-5 w-full sm:w-auto shrink-0"
                >
                  {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <><Send className="w-3.5 h-3.5" /> Analyze</>}
                </button>
              </div>
            )}

            {multiSelect && ghSelectedFiles.length > 0 && (
              <div className="pt-3 border-t border-slate-200 dark:border-white/[0.06] shrink-0 flex flex-wrap sm:flex-nowrap items-center gap-2 sm:gap-3">
                <div className="flex-1 min-w-0">
                  <div className="text-slate-800 dark:text-white/80 text-xs font-medium">
                    {ghSelectedFiles.length} file{ghSelectedFiles.length === 1 ? '' : 's'} selected (max {MAX_BATCH_FILES})
                  </div>
                  <div className="text-slate-500 dark:text-white/35 text-[11px] font-mono truncate">
                    {ghSelectedFiles.map((f) => f.name).join(', ')}
                  </div>
                </div>
                <button
                  id="analyze-github-batch-btn"
                  type="button"
                  onClick={analyzeSelectedGhBatch}
                  disabled={loading || ghLoading}
                  className="btn-primary h-9 px-5 w-full sm:w-auto shrink-0"
                >
                  {loading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <>
                      <Send className="w-3.5 h-3.5" />
                      Analyze {ghSelectedFiles.length} File{ghSelectedFiles.length === 1 ? '' : 's'}
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

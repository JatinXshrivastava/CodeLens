import { useState, useCallback } from 'react';
import { motion } from 'framer-motion';
import { Code2, FileUp, Github, Send, Loader2, AlertCircle } from 'lucide-react';
import Editor from '@monaco-editor/react';
import { useDropzone } from 'react-dropzone';
import { analyzeAPI } from '../../utils/api';
import toast from 'react-hot-toast';

const TABS = [
  { id: 'paste',  icon: Code2,   label: 'Paste Code'   },
  { id: 'upload', icon: FileUp,  label: 'Upload File'   },
  { id: 'github', icon: Github,  label: 'GitHub Repo'   },
];

const LANGUAGES = ['javascript','typescript','python','java','cpp','c','csharp','go','ruby','php','swift','kotlin','rust','html','css','sql','bash'];

const ALLOWED_UPLOAD_EXTENSIONS = new Set([
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.py', '.java', '.cpp', '.cc', '.hpp',
  '.c', '.h', '.cs', '.go', '.rb', '.php', '.swift', '.kt', '.rs', '.scala',
  '.vue', '.svelte', '.html', '.css', '.scss', '.sass', '.less',
  '.json', '.yaml', '.yml', '.sh', '.bash', '.sql', '.r', '.m',
  '.lua', '.dart', '.ex', '.exs', '.clj', '.hs', '.ml', '.fs',
  '.xml', '.toml', '.txt',
]);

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
  return null;
}

export default function CodeInputPanel({ onResult, onLoading, loading }) {
  const [tab,      setTab]      = useState('paste');
  const [code,     setCode]     = useState('// Paste your code here...\n');
  const [language, setLanguage] = useState('javascript');
  const [filename, setFilename] = useState('');
  const [ghUrl,    setGhUrl]    = useState('');
  const [ghRepo,   setGhRepo]   = useState(null);
  const [ghFiles,  setGhFiles]  = useState([]);
  const [ghPath,   setGhPath]   = useState('');
  const [ghLoading,setGhLoading]= useState(false);
  const [uploadFile,setUploadFile]=useState(null);

  // Reset GitHub navigation state whenever the URL changes
  const handleGhUrlChange = (e) => {
    setGhUrl(e.target.value);
    setGhRepo(null);
    setGhPath('');
    setGhFiles([]);
  };

  /* ── File Drop ── */
  const onDrop = useCallback((accepted) => {
    if (accepted.length > 0) {
      setUploadFile(accepted[0]);
    }
  }, []);
  const onDropRejected = useCallback((rejections) => {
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
    maxSize: 2 * 1024 * 1024,
  });

  /* ── Analyze paste/editor ── */
  const analyzePaste = async () => {
    if (!code.trim() || code === '// Paste your code here...\n') return toast.error('Please enter some code first.');
    onLoading(true);
    try {
      const { data } = await analyzeAPI.analyzeText({ code, language, filename: filename || `untitled.${language.slice(0,2)}` });
      onResult(data);
      toast.success('Analysis complete! 🎉');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Analysis failed.');
    } finally {
      onLoading(false);
    }
  };

  /* ── Analyze uploaded file ── */
  const analyzeUpload = async () => {
    if (!uploadFile) return toast.error('Please drop or select a file first.');
    onLoading(true);
    try {
      const fd = new FormData();
      fd.append('file', uploadFile);
      const { data } = await analyzeAPI.analyzeFile(fd);
      onResult(data);
      toast.success('File analyzed! 🎉');
    } catch (err) {
      toast.error(err.response?.data?.message || 'File analysis failed.');
    } finally {
      onLoading(false);
    }
  };

  /* ── Fetch GitHub file tree ── */
  const fetchGhFiles = async () => {
    if (!ghUrl.trim()) return toast.error('Please enter a GitHub repository URL.');
    setGhLoading(true);
    try {
      const { data } = await analyzeAPI.fetchGitHubFiles({ url: ghUrl, path: ghPath });
      setGhRepo({ owner: data.owner, repo: data.repo, branch: data.branch || null });
      setGhFiles(data.files || []);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to fetch repository.');
    } finally {
      setGhLoading(false);
    }
  };

  /* ── Analyze selected GitHub file ── */
  const analyzeGhFile = async (file) => {
    if (file.type === 'dir') {
      setGhPath(file.path);
      setGhFiles([]);
      setGhLoading(true);
      try {
        const { data } = await analyzeAPI.fetchGitHubFiles({ url: ghUrl, path: file.path });
        setGhRepo({ owner: data.owner, repo: data.repo, branch: data.branch || null });
        setGhFiles(data.files || []);
      } catch (err) {
        toast.error(err.response?.data?.message || 'Failed to open folder.');
      } finally {
        setGhLoading(false);
      }
      return;
    }
    const owner = file.owner || ghRepo?.owner;
    const repo = file.repo || ghRepo?.repo;
    if (!owner || !repo || !file.path) return toast.error('Cannot analyze this file.');
    onLoading(true);
    try {
      const { data } = await analyzeAPI.analyzeGitHubFile({
        owner,
        repo,
        branch: file.branch || ghRepo?.branch || undefined,
        path: file.path,
        filename: file.name,
        githubUrl: ghUrl,
      });
      onResult(data);
      toast.success(`${file.name} analyzed! 🎉`);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Analysis failed.');
    } finally {
      onLoading(false);
    }
  };

  return (
    <div className="glass-card flex flex-col h-full overflow-hidden">
      {/* Tab bar */}
      <div className="flex items-center gap-1 p-3 border-b border-white/[0.06] shrink-0 overflow-x-auto">
        {TABS.map(({ id, icon: Icon, label }) => (
          <button key={id} id={`tab-${id}`} onClick={() => setTab(id)} className={`tab-btn ${tab === id ? 'active' : ''}`}>
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
        {tab === 'paste' && (
          <div className="ml-auto shrink-0">
            <select
              id="language-select"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="text-xs bg-white/[0.06] border border-white/10 text-white/70 rounded-lg px-2 py-1.5 outline-none focus:border-brand-500/50 capitalize cursor-pointer"
            >
              {LANGUAGES.map((l) => <option key={l} value={l} className="bg-surface-800">{l}</option>)}
            </select>
          </div>
        )}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-hidden flex flex-col">

        {/* ── PASTE TAB ── */}
        {tab === 'paste' && (
          <>
            <div className="flex-1 overflow-hidden">
              <Editor
                height="100%"
                language={language}
                value={code}
                onChange={(v) => setCode(v || '')}
                theme="vs-dark"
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
            <div className="p-3 border-t border-white/[0.06] shrink-0 flex items-center gap-3">
              <input
                value={filename}
                onChange={(e) => setFilename(e.target.value)}
                placeholder="filename.js (optional)"
                className="form-input flex-1 h-9 text-xs"
              />
              <motion.button
                id="analyze-paste-btn"
                onClick={analyzePaste}
                disabled={loading}
                className="btn-primary h-9 px-5 shrink-0"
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
          <div className="flex-1 flex flex-col items-center justify-center p-6 gap-4">
            <div
              {...getRootProps()}
              id="dropzone"
              className={`w-full max-w-lg border-2 border-dashed rounded-2xl p-10 text-center cursor-pointer transition-all duration-200 ${
                isDragActive ? 'border-brand-500 bg-brand-500/10' : 'border-white/15 hover:border-brand-500/50 hover:bg-white/[0.03]'
              }`}
            >
              <input {...getInputProps()} />
              <FileUp className="w-10 h-10 text-white/30 mx-auto mb-3" />
              {uploadFile ? (
                <div>
                  <p className="text-emerald-400 font-semibold">{uploadFile.name}</p>
                  <p className="text-white/30 text-sm mt-1">{(uploadFile.size / 1024).toFixed(1)} KB • Ready to analyze</p>
                </div>
              ) : (
                <div>
                  <p className="text-white/60 font-medium mb-1">Drop your code file here</p>
                  <p className="text-white/30 text-sm">or click to browse • Max 2MB</p>
                  <p className="text-white/20 text-xs mt-2">Supports .js .ts .py .java .cpp .go .rb .php and more</p>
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
          <div className="flex-1 flex flex-col p-4 gap-4 overflow-hidden">
            <div className="flex gap-2 shrink-0">
              <input
                id="github-url-input"
                value={ghUrl}
                onChange={handleGhUrlChange}
                onKeyDown={(e) => e.key === 'Enter' && fetchGhFiles()}
                placeholder="https://github.com/owner/repo"
                className="form-input flex-1 h-10 text-sm"
              />
              <button
                id="fetch-github-btn"
                onClick={fetchGhFiles}
                disabled={ghLoading}
                className="btn-primary h-10 px-4 shrink-0"
              >
                {ghLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Github className="w-4 h-4" />}
              </button>
            </div>

            {ghPath && (
              <div className="flex items-center gap-2 text-xs text-white/40">
                <button onClick={() => { setGhPath(''); setGhFiles([]); }} className="hover:text-brand-400 transition-colors">root</button>
                <span>/</span>
                <span className="text-white/60">{ghPath}</span>
              </div>
            )}

            {ghFiles.length > 0 ? (
              <div className="flex-1 overflow-y-auto panel-scroll space-y-1">
                {ghFiles.map((file) => (
                  <button
                    key={file.path}
                    onClick={() => analyzeGhFile(file)}
                    disabled={loading && file.type !== 'dir'}
                    className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm text-left transition-all hover:bg-white/[0.05] border border-transparent hover:border-white/[0.08]"
                  >
                    <span className="text-lg">{file.type === 'dir' ? '📁' : '📄'}</span>
                    <div className="flex-1 min-w-0">
                      <div className="text-white/80 font-medium truncate">{file.name}</div>
                      {file.language && file.language !== 'plaintext' && (
                        <div className="text-white/30 text-xs">{file.language}</div>
                      )}
                    </div>
                    {file.size > 0 && <span className="text-white/20 text-xs shrink-0">{(file.size / 1024).toFixed(1)}KB</span>}
                  </button>
                ))}
              </div>
            ) : !ghLoading && (
              <div className="flex-1 flex items-center justify-center">
                <div className="text-center text-white/25">
                  <Github className="w-10 h-10 mx-auto mb-3 opacity-40" />
                  <p className="text-sm">Enter a GitHub repo URL above</p>
                  <p className="text-xs mt-1">Public repos work without a token</p>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

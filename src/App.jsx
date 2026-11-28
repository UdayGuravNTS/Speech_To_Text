/**
 * App.jsx — VoxAI Speech Intelligence Studio Shell
 */
import { useState, useEffect, useCallback, useRef } from 'react';
import {
  fetchTranscriptions,
  fetchStats,
  fetchSttConfig,
  updateTranscription,
  deleteTranscription,
} from './services/api';
import Sidebar from './components/Sidebar';
import DashboardHome from './components/DashboardHome';
import SpeechRecorder from './components/SpeechRecorder';
import HistoryView from './components/HistoryView';
import TranscriptDetails from './components/TranscriptDetails';
import SettingsView from './components/SettingsView';
import {
  SearchIcon,
  BellIcon,
  MenuIcon,
  CheckIcon,
  SunIcon,
  MoonIcon,
  PlusIcon,
} from './components/Icons';
import { formatShortDuration } from './utils/formatters';
import './App.css';

const STORAGE_KEY = 'voxai_user_settings_v2';

const DEFAULT_SETTINGS = {
  name: 'Uday Gurav',
  email: 'udayagurav@gmail.com',
  role: 'Developer',
  defaultLanguage: 'kn-IN',
  sttEngine: 'live-gemini',
  geminiApiKey: '',
  autoSave: false,
  theme: 'light',
  accent: 'azure',
  audioDevice: 'default',
};

const VIEW_LABELS = {
  dashboard: 'Overview',
  live: 'Live Studio',
  history: 'Transcripts',
  details: 'Transcript Details',
  settings: 'Settings',
};

function loadSavedSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    if (parsed.defaultLanguage === 'en-IN') {
      parsed.defaultLanguage = 'kn-IN';
    }
    return parsed;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export default function App() {
  const [activeView, setActiveView] = useState('dashboard'); // dashboard | live | history | details | settings
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [records, setRecords] = useState([]);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRecord, setSelectedRecord] = useState(null);
  const [detailsEditMode, setDetailsEditMode] = useState(false);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const [settings, setSettings] = useState(loadSavedSettings);
  const [sttConfig, setSttConfig] = useState(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const [toast, setToast] = useState(null);

  const toastTimerRef = useRef(null);
  const searchInputRef = useRef(null);

  const showToast = useCallback((message, isError = false) => {
    setToast({ message, isError });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 3500);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Global keyboard shortcut: Ctrl/Cmd+K focuses search
  useEffect(() => {
    function handleKeyDown(e) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'Escape') {
        setNotifOpen(false);
        setPendingDelete(null);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const loadWorkspaceData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [listRes, statsRes] = await Promise.allSettled([
        fetchTranscriptions(),
        fetchStats(),
      ]);

      if (listRes.status === 'fulfilled') {
        setRecords(listRes.value.data || []);
      } else {
        setError(listRes.reason?.message || 'Failed to load transcriptions');
      }

      if (statsRes.status === 'fulfilled') {
        setStats(statsRes.value.data || null);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.allSettled([fetchTranscriptions(), fetchStats(), fetchSttConfig()])
      .then(([listRes, statsRes, sttRes]) => {
        if (!active) return;
        if (listRes.status === 'fulfilled') {
          setRecords(listRes.value.data || []);
          setError(null);
        } else {
          setError(listRes.reason?.message || 'Failed to load transcriptions');
        }
        if (statsRes.status === 'fulfilled') {
          setStats(statsRes.value.data || null);
        }
        if (sttRes.status === 'fulfilled') {
          setSttConfig(sttRes.value.data || null);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  function handleNavigate(viewId) {
    setActiveView(viewId);
    setSidebarOpen(false);
    setNotifOpen(false);
  }

  function handleOpenDetails(record, editMode = false) {
    setSelectedRecord(record);
    setDetailsEditMode(editMode);
    setActiveView('details');
    setSidebarOpen(false);
    setNotifOpen(false);
  }

  async function handleSavedRecording() {
    await loadWorkspaceData();
    setActiveView('dashboard');
    showToast('Transcription saved to workspace.');
  }

  async function handleUpdateRecord(id, payload) {
    const res = await updateTranscription(id, payload);
    const updated = res.data;
    setRecords((prev) => prev.map((r) => (r.id === id ? updated : r)));
    if (selectedRecord?.id === id) {
      setSelectedRecord(updated);
    }
    showToast('Transcript updated.');
  }

  function handleRequestDelete(recordOrId) {
    const item =
      typeof recordOrId === 'object' && recordOrId !== null
        ? recordOrId
        : records.find((r) => r.id === recordOrId) || { id: recordOrId };
    setPendingDelete(item);
  }

  async function handleConfirmDelete() {
    if (!pendingDelete || deleting) return;
    const id = pendingDelete.id;
    setDeleting(true);
    try {
      await deleteTranscription(id);
      setRecords((prev) => prev.filter((r) => r.id !== id));
      if (selectedRecord?.id === id) {
        setSelectedRecord(null);
        setActiveView('history');
      }
      setPendingDelete(null);
      loadWorkspaceData();
      showToast('Transcription deleted.');
    } catch (err) {
      showToast('Delete failed: ' + err.message, true);
    } finally {
      setDeleting(false);
    }
  }

  function handleSaveSettings(nextSettings) {
    setSettings(nextSettings);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(nextSettings));
    } catch {
      // ignore storage errors
    }
    showToast('Settings saved.');
  }

  function handleToggleTheme() {
    const nextTheme = settings.theme === 'dark' ? 'light' : 'dark';
    const nextSettings = { ...settings, theme: nextTheme };
    setSettings(nextSettings);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(nextSettings));
    } catch {
      // ignore storage errors
    }
  }

  function handleTopSearchSubmit(e) {
    e.preventDefault();
    handleNavigate('history');
  }

  const avatarInitial = (settings.name || 'U').trim().charAt(0).toUpperCase();
  const firstName = (settings.name || 'User').trim().split(/\s+/)[0];
  const activeSidebarTab = activeView === 'details' ? 'history' : activeView;
  const activeAccent = settings.accent || 'azure';

  return (
    <div
      className="vox-layout"
      data-theme={settings.theme}
      data-accent={activeAccent}
    >
      <Sidebar
        activeTab={activeSidebarTab}
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onNavigate={handleNavigate}
        recordsCount={records.length}
        userName={settings.name}
        userRole={settings.role}
        avatarInitial={avatarInitial}
      />

      {/* ── Main Content Shell ──────────────────────────────────────────────── */}
      <div className="vox-main">
        <header className="vox-topbar">
          <div className="vox-topbar-left">
            <button
              type="button"
              className="mobile-menu-btn"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation"
            >
              <MenuIcon size={20} />
            </button>

            <div className="vox-breadcrumb" aria-label="Breadcrumb">
              <span>Studio</span>
              <span>/</span>
              <strong>{VIEW_LABELS[activeView] || 'Workspace'}</strong>
            </div>

            <form className="vox-search-form" onSubmit={handleTopSearchSubmit}>
              <SearchIcon size={14} className="vox-search-icon" />
              <input
                ref={searchInputRef}
                type="text"
                className="vox-search-input"
                placeholder="Search transcripts…"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  if (activeView !== 'history' && e.target.value.trim()) {
                    setActiveView('history');
                  }
                }}
              />
              <kbd className="vox-kbd">⌘K</kbd>
            </form>
          </div>

          <div className="vox-topbar-right">
            {activeView !== 'live' && (
              <button
                type="button"
                className="vox-quick-rec-btn"
                onClick={() => handleNavigate('live')}
              >
                <PlusIcon size={14} />
                <span>New Recording</span>
              </button>
            )}

            <button
              type="button"
              className="vox-icon-btn"
              onClick={handleToggleTheme}
              title={settings.theme === 'dark' ? 'Switch to Snow Light mode' : 'Switch to Onyx Dark mode'}
              aria-label="Toggle color theme"
            >
              {settings.theme === 'dark' ? <SunIcon size={16} /> : <MoonIcon size={15} />}
            </button>

            <button
              type="button"
              className="vox-icon-btn"
              onClick={() => setNotifOpen((v) => !v)}
              aria-label="Notifications"
            >
              <BellIcon size={16} />
              {records.length > 0 && (
                <span className="vox-bell-badge">{Math.min(records.length, 9)}</span>
              )}
            </button>

            {notifOpen && (
              <div className="vox-notif-popover">
                <div className="notif-title">Recent Activity</div>
                {records.length === 0 ? (
                  <div className="notif-empty">No saved sessions yet.</div>
                ) : (
                  records.slice(0, 4).map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      className="notif-item-btn"
                      onClick={() => handleOpenDetails(r, false)}
                    >
                      <span className="notif-item-title">{r.title || 'Untitled Session'}</span>
                      <span className="notif-item-sub">
                        {formatShortDuration(r.duration)} • Click to open
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}

            <button
              type="button"
              className="vox-avatar-btn"
              onClick={() => handleNavigate('settings')}
              title="Account Settings"
            >
              <div className="vox-avatar vox-avatar--sm">{avatarInitial}</div>
              <span className="vox-avatar-name">{firstName}</span>
            </button>
          </div>
        </header>

        <main className="vox-content">
          {toast && (
            <div className={`vox-toast ${toast.isError ? 'vox-toast--error' : ''}`} role="status">
              <CheckIcon size={15} />
              <span>{toast.message}</span>
            </div>
          )}

          {activeView === 'dashboard' && (
            <DashboardHome
              userName={settings.name}
              records={records}
              stats={stats}
              sttConfig={sttConfig}
              loading={loading}
              error={error}
              onStartRecording={() => handleNavigate('live')}
              onViewAllHistory={() => handleNavigate('history')}
              onOpenDetails={(item) => handleOpenDetails(item, false)}
            />
          )}

          {activeView === 'live' && (
            <SpeechRecorder
              key={`${settings.defaultLanguage}-${settings.sttEngine}-${settings.autoSave}-${settings.audioDevice}`}
              onSaved={handleSavedRecording}
              defaultLanguage={settings.defaultLanguage}
              defaultAutoSave={settings.autoSave}
              defaultEngine={settings.sttEngine}
              geminiApiKey={settings.geminiApiKey}
              audioDeviceId={settings.audioDevice}
              sttConfig={sttConfig}
            />
          )}

          {activeView === 'history' && (
            <HistoryView
              records={records}
              stats={stats}
              loading={loading}
              error={error}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              onViewRecord={(item) => handleOpenDetails(item, false)}
              onEditRecord={(item) => handleOpenDetails(item, true)}
              onDeleteRecord={handleRequestDelete}
            />
          )}

          {activeView === 'details' && (
            <TranscriptDetails
              key={`${selectedRecord?.id || 'none'}-${detailsEditMode}`}
              record={selectedRecord}
              initialEditMode={detailsEditMode}
              onBack={() => handleNavigate('history')}
              onUpdate={handleUpdateRecord}
              onDelete={handleRequestDelete}
            />
          )}

          {activeView === 'settings' && (
            <SettingsView
              key={`${settings.name}-${settings.defaultLanguage}-${settings.sttEngine}-${settings.autoSave}-${settings.theme}-${activeAccent}`}
              settings={settings}
              sttConfig={sttConfig}
              onSaveSettings={handleSaveSettings}
            />
          )}
        </main>
      </div>

      {/* Custom Delete Confirmation Modal */}
      {pendingDelete && (
        <div
          className="vox-modal-backdrop"
          onClick={() => !deleting && setPendingDelete(null)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-modal-title"
        >
          <div className="vox-modal" onClick={(e) => e.stopPropagation()}>
            <h3 id="delete-modal-title" className="vox-modal-title">
              Delete transcription?
            </h3>
            <p className="vox-modal-desc">
              <strong>{pendingDelete.title || 'Untitled Session'}</strong> will be permanently removed from your workspace. This cannot be undone.
            </p>
            <div className="vox-modal-actions">
              <button
                type="button"
                className="vox-modal-cancel"
                onClick={() => setPendingDelete(null)}
                disabled={deleting}
              >
                Cancel
              </button>
              <button
                type="button"
                className="vox-modal-danger"
                onClick={handleConfirmDelete}
                disabled={deleting}
              >
                {deleting ? 'Deleting…' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Sidebar.jsx — Dedicated navigation sidebar, live engine telemetry & profile panel.
 */
import {
  WaveformIcon,
  HomeIcon,
  MicIcon,
  HistoryIcon,
  SettingsIcon,
  CloseIcon,
} from './Icons';
import './Sidebar.css';

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Overview', icon: HomeIcon },
  { id: 'live', label: 'Live Studio', icon: MicIcon },
  { id: 'history', label: 'Transcripts', icon: HistoryIcon },
  { id: 'settings', label: 'Settings', icon: SettingsIcon },
];

export default function Sidebar({
  activeTab,
  isOpen,
  onClose,
  onNavigate,
  recordsCount = 0,
  userName = 'User',
  userRole = 'Developer',
  avatarInitial = 'U',
}) {
  return (
    <>
      {isOpen && (
        <div
          className="sidebar-backdrop"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      <aside className={`vox-sidebar ${isOpen ? 'vox-sidebar--open' : ''}`}>
        <div className="vox-brand-row">
          <div className="vox-brand">
            <div className="vox-logo">
              <WaveformIcon size={20} />
            </div>
            <div className="vox-brand-copy">
              <div className="vox-brand-title-row">
                <span className="vox-brand-title">Speech</span>
                <span className="vox-brand-badge">Studio</span>
              </div>
              <span className="vox-brand-sub">Transcription Intelligence</span>
            </div>
          </div>
          <button
            type="button"
            className="sidebar-close-btn"
            onClick={onClose}
            aria-label="Close navigation"
          >
            <CloseIcon size={18} />
          </button>
        </div>

        <span className="vox-nav-section-label">Workspace</span>
        <nav className="vox-nav" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`vox-nav-btn ${isActive ? 'vox-nav-btn--active' : ''}`}
                onClick={() => onNavigate(item.id)}
              >
                <Icon size={17} />
                <span>{item.label}</span>
                {item.id === 'history' && recordsCount > 0 && (
                  <span className="vox-nav-pill">{recordsCount}</span>
                )}
              </button>
            );
          })}
        </nav>

        <div
          className="vox-sidebar-profile"
          onClick={() => onNavigate('settings')}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') onNavigate('settings');
          }}
        >
          <div className="vox-avatar">{avatarInitial}</div>
          <div className="vox-profile-meta">
            <span className="vox-profile-name">{userName}</span>
            <span className="vox-profile-role">{userRole}</span>
          </div>
        </div>
      </aside>
    </>
  );
}

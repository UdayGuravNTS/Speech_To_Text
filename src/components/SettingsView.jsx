/**
 * SettingsView.jsx — VoxAI Screen 5: Studio Settings & Engine Preferences
 */
import { useState, useEffect } from 'react';
import {
  CheckIcon,
  GlobeIcon,
  SaveIcon,
  MoonIcon,
  SunIcon,
  MicIcon,
  WaveformIcon,
  SlidersIcon,
  EyeIcon,
  EyeOffIcon,
} from './Icons';
import './SettingsView.css';

const ACCENT_OPTIONS = [
  { id: 'azure', label: 'Electric Azure' },
  { id: 'aurora', label: 'Sunset Aurora' },
  { id: 'rose', label: 'Crimson Coral' },
  { id: 'gold', label: 'Champagne Gold' },
];

export default function SettingsView({ settings, sttConfig, onSaveSettings }) {
  const [name, setName] = useState(settings.name);
  const [email, setEmail] = useState(settings.email);
  const [role, setRole] = useState(settings.role);
  const [defaultLanguage, setDefaultLanguage] = useState(settings.defaultLanguage);
  const [sttEngine, setSttEngine] = useState(settings.sttEngine || 'live-gemini');
  const [geminiApiKey, setGeminiApiKey] = useState(settings.geminiApiKey || '');
  const [showKey, setShowKey] = useState(false);
  const [autoSave, setAutoSave] = useState(settings.autoSave);
  const [theme, setTheme] = useState(settings.theme);
  const [accent, setAccent] = useState(settings.accent || 'azure');
  const [audioDevice, setAudioDevice] = useState(settings.audioDevice || 'default');
  const [micDevices, setMicDevices] = useState([]);
  const [editingProfile, setEditingProfile] = useState(false);

  useEffect(() => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    navigator.mediaDevices
      .enumerateDevices()
      .then((devices) => {
        const mics = devices.filter((d) => d.kind === 'audioinput' && d.label);
        setMicDevices(mics);
      })
      .catch(() => {
        // Permission not granted yet — fallback to Default Microphone
      });
  }, []);

  const initial = (name || 'U').trim().charAt(0).toUpperCase();

  function commitAll() {
    onSaveSettings({
      name: name.trim() || 'Uday Gurav',
      email: email.trim() || 'udayagurav@gmail.com',
      role: role.trim() || 'Developer',
      defaultLanguage,
      sttEngine,
      geminiApiKey: geminiApiKey.trim(),
      autoSave,
      theme,
      accent,
      audioDevice,
    });
    setEditingProfile(false);
  }

  return (
    <div className="settings-view">
      {/* Header + Save Changes */}
      <div className="view-header">
        <div>
          <div className="view-eyebrow">Workspace Configuration</div>
          <h1 className="view-title">Settings</h1>
          <p className="view-subtitle">
            Manage your profile, AI speech engines, audio hardware, and studio appearance.
          </p>
        </div>

        <button
          type="button"
          className="vox-primary-btn"
          onClick={commitAll}
        >
          <CheckIcon size={15} />
          <span>Save Changes</span>
        </button>
      </div>

      {/* Ergonomic 2x2 Bento Grid */}
      <div className="settings-grid">
        {/* 1. Profile Information */}
        <div className="settings-card">
          <div className="settings-card-head">
            <div>
              <h2 className="settings-card-title">Profile Information</h2>
              <p className="settings-card-sub">Workspace member identity</p>
            </div>
          </div>

          <div className="profile-block">
            <div className="profile-avatar-lg">{initial}</div>

            {editingProfile ? (
              <div className="profile-edit-fields">
                <input
                  type="text"
                  className="settings-input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Full Name"
                />
                <input
                  type="email"
                  className="settings-input"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Email Address"
                />
                <input
                  type="text"
                  className="settings-input"
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  placeholder="Role"
                />
              </div>
            ) : (
              <div className="profile-readonly">
                <div className="profile-name">{name}</div>
                <div className="profile-email">{email}</div>
                <span className="profile-role-badge">{role}</span>
              </div>
            )}
          </div>

          <div className="settings-card-footer">
            {editingProfile ? (
              <button
                type="button"
                className="settings-btn-outline"
                onClick={commitAll}
              >
                Save Profile
              </button>
            ) : (
              <button
                type="button"
                className="settings-btn-outline"
                onClick={() => setEditingProfile(true)}
              >
                Edit Profile
              </button>
            )}
          </div>
        </div>

        {/* 2. AI Engine & Workspace Preferences */}
        <div className="settings-card">
          <div className="settings-card-head">
            <div>
              <h2 className="settings-card-title">Engine &amp; Preferences</h2>
              <p className="settings-card-sub">Default language, AI model &amp; studio theme</p>
            </div>
          </div>

          <div className="pref-list">
            <div className="pref-row">
              <div className="pref-label">
                <GlobeIcon size={15} />
                <span>Default Language</span>
              </div>
              <select
                className="pref-select"
                value={defaultLanguage}
                onChange={(e) => setDefaultLanguage(e.target.value)}
              >
                <option value="kn-IN">Kannada</option>
                <option value="hi-IN">Hindi</option>
                <option value="en-US">English</option>
              </select>
            </div>

            <div className="pref-row">
              <div className="pref-label">
                <SlidersIcon size={15} />
                <span>STT Engine</span>
              </div>
              <select
                className="pref-select"
                value={sttEngine}
                onChange={(e) => setSttEngine(e.target.value)}
              >
                <option value="live-gemini">Instant Live + Gemini AI</option>
                <option value="whisper">Whisper Live (Open-Source)</option>
                <option value="gemini">Gemini Audio (On Stop)</option>
                <option value="webspeech">Browser Live</option>
              </select>
            </div>

            {(sttEngine === 'gemini' || sttEngine === 'live-gemini') && (
              <div className="pref-key-block">
                <div className="pref-key-head">
                  <span>Gemini API Key Override</span>
                  {sttConfig?.gemini_configured && (
                    <span className="pref-env-pill">Server Key Active</span>
                  )}
                </div>
                <div className="key-input-wrap">
                  <input
                    type={showKey ? 'text' : 'password'}
                    className="settings-input"
                    value={geminiApiKey}
                    onChange={(e) => setGeminiApiKey(e.target.value)}
                    placeholder={
                      sttConfig?.gemini_configured
                        ? 'Using server .env key (override optional)'
                        : 'Paste Gemini API key'
                    }
                  />
                  <button
                    type="button"
                    className="key-eye-btn"
                    onClick={() => setShowKey((v) => !v)}
                    aria-label={showKey ? 'Hide API key' : 'Show API key'}
                  >
                    {showKey ? <EyeOffIcon size={15} /> : <EyeIcon size={15} />}
                  </button>
                </div>
              </div>
            )}

            <div className="pref-row">
              <div className="pref-label">
                <SaveIcon size={15} />
                <span>Auto-Save Sessions</span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={autoSave}
                className={`vox-switch ${autoSave ? 'vox-switch--on' : ''}`}
                onClick={() => setAutoSave((v) => !v)}
              >
                <span className="vox-switch-thumb" />
              </button>
            </div>

            <div className="theme-cards-row" role="group" aria-label="Studio appearance theme">
              <button
                type="button"
                className={`theme-choice-btn ${theme === 'light' ? 'theme-choice-btn--active' : ''}`}
                onClick={() => setTheme('light')}
              >
                <SunIcon size={15} />
                <span>Snow Light</span>
              </button>
              <button
                type="button"
                className={`theme-choice-btn ${theme === 'dark' ? 'theme-choice-btn--active' : ''}`}
                onClick={() => setTheme('dark')}
              >
                <MoonIcon size={15} />
                <span>Onyx Dark</span>
              </button>
            </div>

            <div className="accent-grid" role="group" aria-label="Color accent palette">
              {ACCENT_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`accent-choice-btn ${accent === opt.id ? 'accent-choice-btn--active' : ''}`}
                  onClick={() => setAccent(opt.id)}
                >
                  <span className={`accent-dot swatch--${opt.id}`} />
                  <span>{opt.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* 3. Audio Input Hardware */}
        <div className="settings-card">
          <div className="settings-card-head">
            <div>
              <h2 className="settings-card-title">Audio Input Hardware</h2>
              <p className="settings-card-sub">Microphone routing &amp; 16 kHz PCM capture</p>
            </div>
          </div>

          <div className="audio-device-row">
            <div className="pref-label">
              <MicIcon size={15} />
              <span>Input Microphone</span>
            </div>
            <select
              className="pref-select"
              value={audioDevice}
              onChange={(e) => setAudioDevice(e.target.value)}
            >
              <option value="default">System Default Microphone</option>
              {micDevices.map((mic) => (
                <option key={mic.deviceId} value={mic.deviceId}>
                  {mic.label}
                </option>
              ))}
            </select>
          </div>

          <div className="audio-wave-preview" aria-hidden="true">
            <span /><span /><span /><span /><span /><span /><span /><span />
            <span /><span /><span /><span /><span /><span /><span /><span />
            <span /><span /><span /><span />
          </div>
        </div>

        {/* 4. About & Engine Diagnostics */}
        <div className="settings-card">
          <div className="settings-card-head">
            <div>
              <h2 className="settings-card-title">About Speech Studio</h2>
              <p className="settings-card-sub">Active server pipeline &amp; models</p>
            </div>
          </div>

          <div className="about-brand-box">
            <div className="about-logo">
              <WaveformIcon size={22} />
            </div>
            <div>
              <div className="about-version">Speech Studio v2.0</div>
              <p className="about-desc">
                Multilingual Speech Intelligence platform combining browser streaming, Faster-Whisper local accuracy, and Gemini homophone refinement.
              </p>
            </div>
          </div>

          <div className="about-tech-pills">
            <span>{sttConfig?.gemini_model || 'gemini-3.5-transcribe'}</span>
            <span>whisper:{sttConfig?.whisper_model || 'small'}</span>
            <span>80Hz HPF + 16kHz PCM</span>
            {sttConfig?.tts_available && <span>Edge-TTS Ready</span>}
          </div>
        </div>
      </div>
    </div>
  );
}

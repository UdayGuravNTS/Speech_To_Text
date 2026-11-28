/**
 * TranscriptDetails.jsx — VoxAI Screen 4: Transcript Reader & Inspector
 */
import { useState, useRef, useEffect } from 'react';
import { prefetchSpeech, synthesizeSpeech } from '../services/api';
import {
  ArrowLeftIcon,
  FileTextIcon,
  EditIcon,
  GlobeIcon,
  ClockIcon,
  CalendarIcon,
  CopyIcon,
  CheckIcon,
  DownloadIcon,
  TrashIcon,
  CloseIcon,
  VolumeIcon,
} from './Icons';
import {
  getLanguageLabel,
  formatShortDuration,
  formatLongDuration,
  formatDateShort,
  estimateFileSize,
} from '../utils/formatters';
import './TranscriptDetails.css';

export default function TranscriptDetails({
  record,
  initialEditMode = false,
  onBack,
  onUpdate,
  onDelete,
}) {
  const [editing, setEditing] = useState(initialEditMode);
  const [editTitle, setEditTitle] = useState(record?.title || '');
  const [editText, setEditText] = useState(record?.text || '');
  const [editLanguage, setEditLanguage] = useState(
    record?.language === 'en-IN' ? 'en-US' : record?.language || 'kn-IN'
  );
  const [fontSize, setFontSize] = useState('md');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [ttsLoading, setTtsLoading] = useState(false);
  const audioRef = useRef(null);
  const audioUrlRef = useRef(null);

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
      if (audioUrlRef.current?.startsWith('blob:')) URL.revokeObjectURL(audioUrlRef.current);
      window.speechSynthesis?.cancel();
    };
  }, []);

  // Pre-warm TTS audio when opening a saved transcript so clicking Listen starts instantaneously
  useEffect(() => {
    const clean = (record?.text || '').trim();
    if (!clean) return;
    const timer = setTimeout(() => {
      prefetchSpeech({ text: clean, language: record.language });
    }, 100);
    return () => clearTimeout(timer);
  }, [record?.id, record?.text, record?.language]);

  if (!record) return null;

  const trimmedText = (record.text || '').trim();
  const wordCount = trimmedText ? trimmedText.split(/\s+/).length : 0;
  const charCount = trimmedText.length;

  async function handleSave() {
    if (!editText.trim()) {
      setError('Transcript text cannot be empty.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onUpdate(record.id, {
        title: editTitle.trim(),
        text: editText.trim(),
        language: editLanguage,
      });
      setEditing(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(record.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  function handleDownload() {
    const safeName = (record.title || 'transcript')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const blob = new Blob(
      [
        `${record.title || 'Untitled Session'}\n` +
          `Language: ${getLanguageLabel(record.language)} (${record.language})\n` +
          `Duration: ${formatLongDuration(record.duration)}\n` +
          `Created: ${formatDateShort(record.created_at)}\n\n` +
          `${record.text}\n`,
      ],
      { type: 'text/plain;charset=utf-8' }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeName || 'transcript'}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async function handleListen() {
    if (speaking) {
      audioRef.current?.pause();
      window.speechSynthesis?.cancel();
      setSpeaking(false);
      return;
    }

    setTtsLoading(true);
    try {
      const url = await synthesizeSpeech({
        text: record.text,
        language: record.language,
      });
      if (audioUrlRef.current?.startsWith('blob:')) URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = url;

      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onplaying = () => setTtsLoading(false);
      audio.onended = () => setSpeaking(false);
      audio.onerror = () => {
        setSpeaking(false);
        setTtsLoading(false);
      };
      setSpeaking(true);
      await audio.play();
    } catch {
      if (window.speechSynthesis) {
        const utter = new SpeechSynthesisUtterance(record.text);
        utter.lang = record.language;
        utter.onend = () => setSpeaking(false);
        utter.onerror = () => setSpeaking(false);
        setSpeaking(true);
        window.speechSynthesis.speak(utter);
      }
    } finally {
      setTtsLoading(false);
    }
  }

  return (
    <div className="details-view">
      <div className="details-topbar">
        <button type="button" className="back-link" onClick={onBack}>
          <ArrowLeftIcon size={15} />
          <span>Back to Library</span>
        </button>
      </div>

      <div>
        <div className="view-eyebrow">Session Inspector</div>
        <h1 className="view-title">Transcript Details</h1>
      </div>

      <div className="details-grid">
        {/* Left Document Reader Card */}
        <div className="details-main-card">
          <div className="details-title-bar">
            <div className="details-title-left">
              <div className="details-doc-badge">
                <FileTextIcon size={18} />
              </div>
              {editing ? (
                <input
                  type="text"
                  className="details-title-input"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  placeholder="Session title…"
                />
              ) : (
                <h2 className="details-record-title">
                  {record.title || 'Untitled Session'}
                </h2>
              )}
            </div>

            {!editing && (
              <div className="details-header-tools">
                <div className="font-size-group" role="group" aria-label="Reader text size">
                  {['sm', 'md', 'lg'].map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      className={`font-size-btn ${fontSize === sz ? 'font-size-btn--active' : ''}`}
                      onClick={() => setFontSize(sz)}
                    >
                      {sz.toUpperCase()}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="details-edit-btn"
                  onClick={() => setEditing(true)}
                >
                  <EditIcon size={14} />
                  <span>Edit</span>
                </button>
              </div>
            )}
          </div>

          {/* Metadata Pills */}
          <div className="details-meta-pills">
            {editing ? (
              <select
                className="vox-select"
                value={editLanguage}
                onChange={(e) => setEditLanguage(e.target.value)}
                aria-label="Transcript language"
              >
                <option value="kn-IN">Kannada</option>
                <option value="hi-IN">Hindi</option>
                <option value="en-US">English</option>
              </select>
            ) : (
              <span className="meta-pill">
                <GlobeIcon size={13} />
                <span>{getLanguageLabel(record.language)}</span>
              </span>
            )}
            <span className="meta-pill">
              <ClockIcon size={13} />
              <span>{formatShortDuration(record.duration)}</span>
            </span>
            <span className="meta-pill">
              <CalendarIcon size={13} />
              <span>{formatDateShort(record.created_at)}</span>
            </span>
          </div>

          {/* Transcription Text Body */}
          <div className="details-text-box">
            <span className="details-section-label">Transcription Content</span>

            {editing ? (
              <textarea
                className="details-textarea"
                value={editText}
                onChange={(e) => setEditText(e.target.value)}
                rows={8}
              />
            ) : (
              <p className={`details-body-copy details-body-copy--${fontSize}`}>
                {record.text}
              </p>
            )}

            {error && <p className="details-error">{error}</p>}
          </div>

          {/* Bottom Actions */}
          <div className="details-actions">
            {editing ? (
              <>
                <button
                  type="button"
                  className="vox-primary-btn"
                  onClick={handleSave}
                  disabled={saving}
                >
                  <CheckIcon size={15} />
                  <span>{saving ? 'Saving…' : 'Save Changes'}</span>
                </button>
                <button
                  type="button"
                  className="details-outline-btn"
                  onClick={() => {
                    setEditing(false);
                    setEditTitle(record.title || '');
                    setEditText(record.text || '');
                    setEditLanguage(
                      record.language === 'en-IN' ? 'en-US' : record.language || 'kn-IN'
                    );
                    setError(null);
                  }}
                >
                  <CloseIcon size={15} />
                  <span>Cancel</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className={`details-outline-btn ${speaking ? 'details-outline-btn--active' : ''}`}
                  onClick={handleListen}
                  disabled={ttsLoading}
                >
                  <VolumeIcon size={15} />
                  <span>{ttsLoading ? 'Synthesizing…' : speaking ? 'Stop Audio' : 'Listen'}</span>
                </button>
                <button
                  type="button"
                  className="details-outline-btn"
                  onClick={handleCopy}
                >
                  {copied ? <CheckIcon size={15} /> : <CopyIcon size={15} />}
                  <span>{copied ? 'Copied!' : 'Copy Text'}</span>
                </button>
                <button
                  type="button"
                  className="details-outline-btn"
                  onClick={handleDownload}
                >
                  <DownloadIcon size={15} />
                  <span>Export .txt</span>
                </button>
                <button
                  type="button"
                  className="details-delete-btn"
                  onClick={() => onDelete(record)}
                >
                  <TrashIcon size={15} />
                  <span>Delete</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Right Inspector Card */}
        <div className="details-info-card">
          <h3 className="info-card-heading">Audio &amp; Text Inspector</h3>

          <div className="info-waveform-box">
            <div className={`info-waveform ${speaking ? 'info-waveform--playing' : ''}`} aria-hidden="true">
              <span /><span /><span /><span /><span /><span /><span />
              <span /><span /><span /><span /><span /><span /><span />
              <span /><span /><span /><span />
            </div>
            <div className="info-wave-caption">
              <span>{speaking ? 'PLAYING TTS' : 'READY FOR PLAYBACK'}</span>
              <span>{formatShortDuration(record.duration)}</span>
            </div>
          </div>

          <div className="info-metrics">
            <div className="info-metric">
              <span className="info-metric-label">Duration</span>
              <span className="info-metric-value">{formatLongDuration(record.duration)}</span>
            </div>
            <div className="info-metric">
              <span className="info-metric-label">Word Count</span>
              <span className="info-metric-value">{wordCount} words</span>
            </div>
            <div className="info-metric">
              <span className="info-metric-label">Character Count</span>
              <span className="info-metric-value">{charCount} chars</span>
            </div>
            <div className="info-metric">
              <span className="info-metric-label">Estimated Size</span>
              <span className="info-metric-value">{estimateFileSize(record.text)}</span>
            </div>
            <div className="info-metric">
              <span className="info-metric-label">Language</span>
              <span className="info-metric-value">{getLanguageLabel(record.language)}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * SpeechRecorder.jsx — VoxAI Screen 2: Live Transcription Studio
 */
import { useState, useEffect, useRef, useCallback } from 'react';
import useSpeechRecognition from '../hooks/useSpeechRecognition';
import { createTranscription, prefetchSpeech, synthesizeSpeech } from '../services/api';
import {
  MicIcon,
  StopIcon,
  PlayIcon,
  SaveIcon,
  TrashIcon,
  CopyIcon,
  CheckIcon,
  VolumeIcon,
  UploadIcon,
  HeadphonesIcon,
  DownloadIcon,
} from './Icons';
import { formatClockTimer } from '../utils/formatters';
import { validateUploadMediaFile } from '../utils/pcmWavEncoder';
import './SpeechRecorder.css';

const LANG_OPTIONS = [
  { value: 'kn-IN', label: 'Kannada' },
  { value: 'hi-IN', label: 'Hindi' },
  { value: 'en-US', label: 'English' },
];

const SPECTRUM_WEIGHTS_LEFT = [0.28, 0.48, 0.72, 0.56, 0.88, 0.64, 0.96, 0.7, 0.82, 0.52];
const SPECTRUM_WEIGHTS_RIGHT = [0.52, 0.82, 0.7, 0.96, 0.64, 0.88, 0.56, 0.72, 0.48, 0.28];

export default function SpeechRecorder({
  onSaved,
  defaultLanguage = 'kn-IN',
  defaultAutoSave = false,
  defaultEngine = 'live-gemini',
  geminiApiKey = '',
  audioDeviceId = 'default',
  sttConfig = null,
}) {
  const {
    isSupported,
    isListening,
    isTranscribing,
    transcript,
    setTranscript,
    interimText,
    language,
    setLanguage,
    captureMode,
    setCaptureMode,
    error,
    duration,
    audioLevel,
    startListening,
    stopListening,
    transcribeAudioFile,
    resetTranscript,
  } = useSpeechRecognition({
    initialLanguage: defaultLanguage,
    initialEngine: defaultEngine,
    geminiApiKey,
    audioDeviceId,
  });

  const [title, setTitle] = useState('');
  const [autoSave, setAutoSave] = useState(defaultAutoSave);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [copied, setCopied] = useState(false);
  const [isSpeakingTts, setIsSpeakingTts] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);

  const audioPlayerRef = useRef(null);
  const audioUrlRef = useRef(null);
  const fileInputRef = useRef(null);
  const transcriptBoxRef = useRef(null);
  const wasActiveRef = useRef(false);
  const lastDurationRef = useRef(0);

  useEffect(() => {
    if (isListening) {
      lastDurationRef.current = duration;
    }
  }, [isListening, duration]);

  useEffect(() => {
    const el = transcriptBoxRef.current;
    if (el && (isListening || interimText)) {
      el.scrollTop = el.scrollHeight;
    }
  }, [isListening, transcript, interimText]);

  useEffect(() => {
    return () => {
      if (audioPlayerRef.current) {
        audioPlayerRef.current.pause();
      }
      if (audioUrlRef.current?.startsWith('blob:')) {
        URL.revokeObjectURL(audioUrlRef.current);
      }
      window.speechSynthesis?.cancel();
    };
  }, []);

  const fullText = transcript + (interimText ? (transcript ? ' ' : '') + interimText : '');
  const trimmedFull = fullText.trim();

  // Quietly pre-warm TTS cache once transcription settles so clicking Listen plays instantaneously
  useEffect(() => {
    if (isListening || isTranscribing || isSpeakingTts || !trimmedFull) return;
    const timer = setTimeout(() => {
      prefetchSpeech({ text: trimmedFull, language });
    }, 450);
    return () => clearTimeout(timer);
  }, [trimmedFull, language, isListening, isTranscribing, isSpeakingTts]);

  const performSave = useCallback(
    async (textToSave, durationToSave) => {
      const cleaned = textToSave.trim();
      if (!cleaned) return;

      setSaving(true);
      setSaveError(null);

      try {
        const result = await createTranscription({
          text: cleaned,
          title: title.trim() || `Session ${new Date().toLocaleString('en-IN')}`,
          language,
          duration: durationToSave || lastDurationRef.current || 0,
        });
        resetTranscript();
        setTitle('');
        onSaved?.(result.data);
      } catch (err) {
        setSaveError(err.message);
      } finally {
        setSaving(false);
      }
    },
    [title, language, resetTranscript, onSaved]
  );

  useEffect(() => {
    const busy = isListening || isTranscribing;
    if (wasActiveRef.current && !busy && autoSave && transcript.trim() && !saving) {
      performSave(transcript, duration || lastDurationRef.current);
    }
    wasActiveRef.current = busy;
  }, [isListening, isTranscribing, autoSave, transcript, duration, saving, performSave]);

  const wordCount = trimmedFull ? trimmedFull.split(/\s+/).length : 0;
  const charCount = trimmedFull.length;

  async function handleCopy() {
    if (!trimmedFull) return;
    try {
      await navigator.clipboard.writeText(trimmedFull);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  function handleDownloadQuick() {
    if (!trimmedFull) return;
    const safeName = (title.trim() || 'live-transcript')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const blob = new Blob([trimmedFull + '\n'], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeName || 'transcript'}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async function handleListenTts() {
    if (!trimmedFull) return;

    if (isSpeakingTts) {
      audioPlayerRef.current?.pause();
      window.speechSynthesis?.cancel();
      setIsSpeakingTts(false);
      return;
    }

    setIsSpeakingTts(true);
    try {
      const url = await synthesizeSpeech({ text: trimmedFull, language });
      if (audioUrlRef.current?.startsWith('blob:')) URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = url;

      const audio = new Audio(url);
      audioPlayerRef.current = audio;
      audio.onended = () => setIsSpeakingTts(false);
      audio.onerror = () => setIsSpeakingTts(false);
      await audio.play();
    } catch {
      if (window.speechSynthesis) {
        const utter = new SpeechSynthesisUtterance(trimmedFull);
        utter.lang = language;
        utter.onend = () => setIsSpeakingTts(false);
        utter.onerror = () => setIsSpeakingTts(false);
        window.speechSynthesis.speak(utter);
      } else {
        setIsSpeakingTts(false);
      }
    }
  }

  async function handleIncomingFile(file) {
    if (!file || isListening || isTranscribing) return;
    const mediaCheck = validateUploadMediaFile(file);
    if (mediaCheck.valid && !title.trim()) {
      setTitle(file.name.replace(/\.[^/.]+$/, ''));
    }
    await transcribeAudioFile(file);
  }

  if (!isSupported) {
    return (
      <div className="live-unsupported">
        <span className="unsupported-pill">Browser Compatibility Notice</span>
        <h2>Microphone Engine Unavailable</h2>
        <p>
          Try switching the engine to <strong>Whisper Live (Open-Source)</strong> or opening this app in <strong>Google Chrome</strong> / <strong>Microsoft Edge</strong>.
        </p>
      </div>
    );
  }

  const levelPct = isListening ? Math.min(100, Math.max(4, Math.round(audioLevel))) : 0;

  return (
    <div className="live-page">
      {/* Page Header */}
      <div className="live-page-head">
        <div className="live-head-left">
          <div className="live-head-icon">
            <MicIcon size={22} />
          </div>
          <div>
            <div className="view-eyebrow">Acoustic Capture Console</div>
            <h1 className="view-title">Live Transcription</h1>
            <p className="view-subtitle">
              Real-time speech streaming, speaker playback capture, and audio file transcription.
            </p>
          </div>
        </div>
      </div>

      {/* 2-Column Studio Grid */}
      <div className="live-grid">
        {/* Left Acoustic Capture Console */}
        <div
          className={`live-stage-card ${isDragOver ? 'live-stage-card--drag' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            if (!isListening && !isTranscribing) setIsDragOver(true);
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={async (e) => {
            e.preventDefault();
            setIsDragOver(false);
            const file = e.dataTransfer.files?.[0];
            await handleIncomingFile(file);
          }}
        >
          {isDragOver && (
            <div className="drag-drop-overlay">
              <UploadIcon size={26} />
              <span>Drop audio file to transcribe</span>
            </div>
          )}

          {/* Top Hardware Telemetry Strip */}
          <div className="live-stage-top">
            <div
              className={`rec-status ${
                isListening
                  ? 'rec-status--active'
                  : isTranscribing
                  ? 'rec-status--busy'
                  : ''
              }`}
            >
              <span className="rec-dot" />
              <span>
                {isListening
                  ? 'Live Capture'
                  : isTranscribing
                  ? 'AI Processing'
                  : 'Standby'}
              </span>
            </div>

            <div className="stage-telemetry-right">
              <div className="signal-meter" title="Input signal level">
                <div className="signal-meter-track">
                  <div className="signal-meter-fill" style={{ width: `${levelPct}%` }} />
                </div>
                <span className="signal-meter-val">{levelPct}%</span>
              </div>
              <span className="live-clock">{formatClockTimer(duration)}</span>
            </div>
          </div>

          {/* Dark Acoustic Chamber */}
          <div className="acoustic-chamber">
            <div className="live-orb-stage">
              <div
                className={`stage-waves ${isListening ? 'stage-waves--active' : ''}`}
                aria-hidden="true"
              >
                {SPECTRUM_WEIGHTS_LEFT.map((w, idx) => {
                  const barHeight = isListening
                    ? Math.max(8, Math.round(10 + w * (Math.max(18, audioLevel) / 100) * 48))
                    : Math.round(10 + w * 24);
                  return (
                    <span
                      key={idx}
                      className="stage-wave-bar"
                      style={{ height: `${barHeight}px` }}
                    />
                  );
                })}
              </div>

              <div className={`orb-halo ${isListening ? 'orb-halo--active' : ''}`}>
                <button
                  type="button"
                  className={`orb-btn ${isListening ? 'orb-btn--active' : ''}`}
                  onClick={isListening ? stopListening : startListening}
                  disabled={isTranscribing}
                  aria-label={isListening ? 'Stop recording' : 'Start recording'}
                >
                  {isListening ? <StopIcon size={28} /> : <MicIcon size={34} />}
                </button>
              </div>

              <div
                className={`stage-waves ${isListening ? 'stage-waves--active' : ''}`}
                aria-hidden="true"
              >
                {SPECTRUM_WEIGHTS_RIGHT.map((w, idx) => {
                  const barHeight = isListening
                    ? Math.max(8, Math.round(10 + w * (Math.max(18, audioLevel) / 100) * 48))
                    : Math.round(10 + w * 24);
                  return (
                    <span
                      key={idx}
                      className="stage-wave-bar"
                      style={{ height: `${barHeight}px` }}
                    />
                  );
                })}
              </div>
            </div>

            <p className="chamber-caption">
              {isListening
                ? captureMode === 'speaker'
                  ? 'Listening for speaker playback with echo cancellation disabled…'
                  : 'Listening cleanly — speak naturally into your microphone'
                : isTranscribing
                ? 'Running high-accuracy transcription & Gemini polish…'
                : 'Click orb to start, or drag & drop an audio file anywhere here'}
            </p>

            <span className="chamber-filter-note">
              80 Hz HPF Active • {sttConfig?.whisper_model ? `Whisper ${sttConfig.whisper_model}` : '16 kHz PCM'}
            </span>
          </div>

          {/* Segmented Mic Voice vs Speaker Playback */}
          <div className="capture-segmented" role="group" aria-label="Audio input mode">
            <button
              type="button"
              className={`capture-seg-btn ${captureMode === 'voice' ? 'capture-seg-btn--active' : ''}`}
              onClick={() => setCaptureMode('voice')}
              disabled={isListening || isTranscribing}
              title="Optimized for speaking live into the microphone"
            >
              <MicIcon size={14} />
              <span>Mic Voice</span>
            </button>
            <button
              type="button"
              className={`capture-seg-btn ${captureMode === 'speaker' ? 'capture-seg-btn--active' : ''}`}
              onClick={() => setCaptureMode('speaker')}
              disabled={isListening || isTranscribing}
              title="Disables echo cancellation so recorded audio played on speakers transcribes cleanly"
            >
              <HeadphonesIcon size={14} />
              <span>Speaker Playback</span>
            </button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,video/*,.mp3,.wav,.m4a,.aac,.ogg,.flac,.opus,.webm,.mp4"
            className="hidden-file-input"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              await handleIncomingFile(file);
            }}
          />

          {/* Transport Buttons */}
          <div className="stage-btn-row">
            <button
              type="button"
              className={`stage-main-btn ${isListening ? 'stage-main-btn--stop' : ''}`}
              onClick={isListening ? stopListening : startListening}
              disabled={isTranscribing}
            >
              {isListening ? <StopIcon size={13} /> : <PlayIcon size={12} />}
              <span>
                {isListening
                  ? 'Stop Recording'
                  : isTranscribing
                  ? 'Processing…'
                  : 'Start Recording'}
              </span>
            </button>

            <button
              type="button"
              className="stage-sec-btn"
              onClick={() => fileInputRef.current?.click()}
              disabled={isListening || isTranscribing}
              title="Upload a recorded audio file (.mp3, .wav, .m4a, .webm)"
            >
              <UploadIcon size={14} />
              <span>Upload Audio</span>
            </button>

            <button
              type="button"
              className="stage-sec-btn"
              onClick={() => {
                resetTranscript();
                setTitle('');
              }}
              disabled={isListening || isTranscribing || (!transcript && !interimText && !title)}
              title="Clear session transcript"
            >
              <TrashIcon size={14} />
              <span>Reset</span>
            </button>
          </div>
        </div>

        {/* Right Live Transcript Workspace */}
        <div className="live-transcript-card">
          <div className="live-transcript-head">
            <div className="live-transcript-title-row">
              <h2 className="card-heading">Live Transcript</h2>
              <span className="doc-stats-pill">
                {wordCount} words · {charCount} chars
              </span>
            </div>

            <div className="lang-segmented" role="group" aria-label="Select transcription language">
              {LANG_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`lang-seg-btn ${language === opt.value ? 'lang-seg-btn--active' : ''}`}
                  onClick={() => setLanguage(opt.value)}
                  disabled={isListening || isTranscribing}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="doc-toolbar">
            <input
              type="text"
              className="live-title-input"
              placeholder="Session title (optional)…"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />

            {trimmedFull && (
              <div className="doc-action-group">
                <button
                  type="button"
                  className="mini-tool-btn"
                  onClick={handleCopy}
                >
                  {copied ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
                <button
                  type="button"
                  className={`mini-tool-btn ${isSpeakingTts ? 'mini-tool-btn--speaking' : ''}`}
                  onClick={handleListenTts}
                  title="Play audio via Text-to-Speech"
                >
                  <VolumeIcon size={13} />
                  <span>{isSpeakingTts ? 'Stop' : 'Listen'}</span>
                </button>
                <button
                  type="button"
                  className="mini-tool-btn"
                  onClick={handleDownloadQuick}
                  title="Download .txt file"
                >
                  <DownloadIcon size={13} />
                </button>
              </div>
            )}
          </div>

          <div className="live-transcript-box" ref={transcriptBoxRef}>
            {isListening || interimText ? (
              <p className="live-transcript-text">
                <span>{transcript}</span>
                {interimText && (
                  <span className="live-interim">
                    {transcript ? ' ' : ''}
                    {interimText}
                  </span>
                )}
                {isListening && <span className="live-cursor" aria-hidden="true" />}
              </p>
            ) : (
              <textarea
                className="live-editable-placeholder"
                placeholder="Press Start Recording and speak, upload an audio file, or paste/edit notes here…"
                value={transcript}
                onChange={(e) => setTranscript(e.target.value)}
              />
            )}
          </div>

          {error && (
            <div className="live-error">
              Speech engine error: <strong>{error}</strong>
            </div>
          )}

          {saveError && <div className="live-error">{saveError}</div>}

          <div className="live-footer-deck">
            <div className="autosave-bar">
              <span>Auto-save transcript once recording settles</span>
              <button
                type="button"
                role="switch"
                aria-checked={autoSave}
                aria-label="Auto-save after recording"
                className={`vox-switch ${autoSave ? 'vox-switch--on' : ''}`}
                onClick={() => setAutoSave((v) => !v)}
              >
                <span className="vox-switch-thumb" />
              </button>
            </div>

            <button
              type="button"
              className="live-save-btn"
              onClick={() => performSave(transcript, duration)}
              disabled={saving || isListening || isTranscribing || !transcript.trim()}
            >
              <SaveIcon size={15} />
              <span>{saving ? 'Saving to Workspace…' : 'Save Transcript'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

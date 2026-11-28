/**
 * DashboardHome.jsx — VoxAI Screen 1: Flagship Analytics & Carbon Studio Overview
 */
import { useState, useMemo } from 'react';
import {
  MicIcon,
  ClockIcon,
  CalendarIcon,
  GlobeIcon,
  PlayIcon,
  EyeIcon,
  ArrowRightIcon,
  SparklesIcon,
} from './Icons';
import { getLanguageLabel, formatShortDuration, formatDateShort } from '../utils/formatters';
import './DashboardHome.css';

const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

function buildSmoothSparkline(values, width = 180, height = 34) {
  const maxVal = Math.max(1, ...values);
  const stepX = width / Math.max(1, values.length - 1);
  const pts = values.map((v, i) => ({
    x: Number((i * stepX).toFixed(1)),
    y: Number((height - 4 - (v / maxVal) * (height - 10)).toFixed(1)),
  }));

  if (pts.length === 0) return { line: '', area: '', last: { x: width, y: height - 6 } };

  let line = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length; i += 1) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const midX = ((prev.x + curr.x) / 2).toFixed(1);
    line += ` C ${midX} ${prev.y}, ${midX} ${curr.y}, ${curr.x} ${curr.y}`;
  }
  const area = `${line} L ${pts[pts.length - 1].x} ${height} L ${pts[0].x} ${height} Z`;
  return { line, area, last: pts[pts.length - 1] };
}

export default function DashboardHome({
  userName,
  records,
  stats,
  sttConfig,
  loading,
  error,
  onStartRecording,
  onViewAllHistory,
  onOpenDetails,
}) {
  const [nowTs] = useState(() => Date.now());
  const firstName = (userName || 'User').trim().split(/\s+/)[0];

  const todayCount = records.filter((item) => {
    if (!item.created_at) return false;
    const d = new Date(item.created_at);
    const now = new Date(nowTs);
    return (
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate()
    );
  }).length;

  const totalCount = stats ? stats.total_count : records.length;
  const totalSeconds = stats
    ? stats.total_duration_seconds
    : records.reduce((sum, r) => sum + Number(r.duration || 0), 0);
  const totalMinutes = Math.round(totalSeconds / 60);
  const totalWords = records.reduce(
    (sum, r) => sum + (r.text ? r.text.trim().split(/\s+/).filter(Boolean).length : 0),
    0
  );
  const avgSec = totalCount > 0 ? Math.round(totalSeconds / totalCount) : 0;
  const avgWords = totalCount > 0 ? Math.round(totalWords / totalCount) : 0;
  const activeLangCount = new Set(records.map((r) => r.language).filter(Boolean)).size || 3;
  const recentRecords = records.slice(0, 4);

  // Build 7-day rolling bucket telemetry from records
  const weekBuckets = useMemo(() => {
    const dayMs = 24 * 60 * 60 * 1000;
    const baseDate = new Date(nowTs);
    baseDate.setHours(0, 0, 0, 0);
    const todayStart = baseDate.getTime();

    const buckets = Array.from({ length: 7 }, (_, idx) => {
      const dayTs = todayStart - (6 - idx) * dayMs;
      const d = new Date(dayTs);
      return {
        label: DAY_LETTERS[d.getDay()],
        count: 0,
        isToday: idx === 6,
      };
    });

    records.forEach((r) => {
      if (!r.created_at) return;
      const d = new Date(r.created_at);
      d.setHours(0, 0, 0, 0);
      const offset = Math.round((d.getTime() - todayStart) / dayMs);
      const idx = 6 + offset;
      if (idx >= 0 && idx < 7) {
        buckets[idx].count += 1;
      }
    });

    return buckets;
  }, [records, nowTs]);

  const weekSessionSum = weekBuckets.reduce((sum, b) => sum + b.count, 0);

  const sparkValues = records.length
    ? weekBuckets.map((b) => b.count)
    : [1, 2, 1, 3, 2, 4, 3];
  const sparkGeom = buildSmoothSparkline(sparkValues);

  // Radial gauge % (vs 30-min milestone, or minimum 12% visual fill)
  const audioGoalPct = totalSeconds > 0
    ? Math.min(100, Math.max(12, Math.round((totalSeconds / 1800) * 100)))
    : 28;
  const ringCircumference = 2 * Math.PI * 17;
  const ringOffset = ringCircumference - (audioGoalPct / 100) * ringCircumference;

  // 8-bar audio duration histogram
  const durationBars = useMemo(() => {
    const sample = records.slice(0, 8).map((r) => Math.max(4, Number(r.duration || 0)));
    if (sample.length === 0) return [28, 46, 35, 62, 44, 78, 52, 68];
    while (sample.length < 8) sample.push(0);
    const maxD = Math.max(1, ...sample);
    return sample.reverse().map((v) => (v > 0 ? Math.max(22, Math.round((v / maxD) * 100)) : 18));
  }, [records]);
  const maxHisto = Math.max(...durationBars);

  // Language distribution percentages across saved sessions
  const langCounts = records.reduce(
    (acc, r) => {
      const key = r.language === 'kn-IN' || r.language === 'hi-IN' ? r.language : 'en-US';
      acc[key] += 1;
      return acc;
    },
    { 'kn-IN': 0, 'hi-IN': 0, 'en-US': 0 }
  );
  const langTotal = Math.max(1, records.length);
  const langMix = [
    { key: 'kn-IN', label: 'Kannada', short: 'KN', pct: records.length ? Math.round((langCounts['kn-IN'] / langTotal) * 100) : 40 },
    { key: 'hi-IN', label: 'Hindi', short: 'HI', pct: records.length ? Math.round((langCounts['hi-IN'] / langTotal) * 100) : 30 },
    { key: 'en-US', label: 'English', short: 'EN', pct: records.length ? Math.round((langCounts['en-US'] / langTotal) * 100) : 30 },
  ];

  const pad2 = (n) => String(n).padStart(2, '0');

  return (
    <div className="dash-home">
      {/* Executive Header */}
      <div className="view-header">
        <div>
          <div className="view-eyebrow">
            <SparklesIcon size={12} />
            <span>Speech Intelligence Workspace</span>
          </div>
          <h1 className="view-title">Welcome back, {firstName}</h1>
          <p className="view-subtitle">
            Monitor transcription volume, launch live multilingual capture, or inspect saved sessions.
          </p>
        </div>

        <div className="dash-header-actions">
          <button
            type="button"
            className="dash-secondary-btn"
            onClick={onViewAllHistory}
          >
            <span>Browse Library</span>
          </button>
          <button
            type="button"
            className="vox-primary-btn"
            onClick={onStartRecording}
          >
            <MicIcon size={15} />
            <span>Open Live Studio</span>
          </button>
        </div>
      </div>

      {/* 4 Vibrant Multi-Accent KPI Analytics Cards */}
      <div className="vox-kpi-grid">
        {/* Card 1: Theme Accent — Total Transcriptions + Sparkline */}
        <div className="vox-kpi vox-kpi--brand">
          <div className="vox-kpi-header">
            <div className="vox-kpi-id">
              <div className="vox-kpi-icon vox-kpi-icon--brand">
                <MicIcon size={16} />
              </div>
              <span className="vox-kpi-label">Total Transcriptions</span>
            </div>
            <span className="vox-kpi-pill vox-kpi-pill--brand">7D Trend</span>
          </div>

          <div className="vox-kpi-hero">
            <span className="vox-kpi-val">{totalCount}</span>
            <span className="vox-kpi-unit">sessions</span>
          </div>

          <div className="vox-kpi-viz" style={{ color: 'var(--brand)' }} aria-hidden="true">
            <svg className="kpi-sparkline-svg" viewBox="0 0 180 34" preserveAspectRatio="none">
              <defs>
                <linearGradient id="kpiSparkGrad" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="currentColor" stopOpacity="0.32" />
                  <stop offset="100%" stopColor="currentColor" stopOpacity="0.0" />
                </linearGradient>
              </defs>
              <path d={sparkGeom.area} fill="url(#kpiSparkGrad)" />
              <path
                d={sparkGeom.line}
                fill="none"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
              />
              <circle cx={sparkGeom.last.x} cy={sparkGeom.last.y} r="3.2" fill="currentColor" stroke="#ffffff" strokeWidth="1.5" />
            </svg>
          </div>

          <div className="vox-kpi-foot">
            <span className="vox-kpi-foot-label">{totalWords.toLocaleString()} words</span>
            <span className="vox-kpi-mono">~{avgWords} w/clip</span>
          </div>
        </div>

        {/* Card 2: Emerald — Audio Processed + Radial Ring Gauge & Histogram */}
        <div className="vox-kpi vox-kpi--mint">
          <div className="vox-kpi-header">
            <div className="vox-kpi-id">
              <div className="vox-kpi-icon vox-kpi-icon--mint">
                <ClockIcon size={16} />
              </div>
              <span className="vox-kpi-label">Audio Processed</span>
            </div>
            <span className="vox-kpi-pill vox-kpi-pill--mint">16 kHz PCM</span>
          </div>

          <div className="vox-kpi-hero-row">
            <div className="vox-kpi-hero">
              <span className="vox-kpi-val">{totalMinutes}</span>
              <span className="vox-kpi-unit">min</span>
            </div>
            <div className="kpi-ring-wrap" title={`${Math.round(totalSeconds)}s processed`}>
              <svg className="kpi-ring-svg" width="44" height="44" viewBox="0 0 44 44">
                <circle className="kpi-ring-track" cx="22" cy="22" r="17" fill="none" strokeWidth="4" />
                <circle
                  className="kpi-ring-fill"
                  cx="22"
                  cy="22"
                  r="17"
                  fill="none"
                  strokeWidth="4"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringOffset}
                />
              </svg>
              <span className="kpi-ring-pct">{audioGoalPct}%</span>
            </div>
          </div>

          <div className="vox-kpi-viz" aria-hidden="true">
            <div className="kpi-histogram">
              {durationBars.map((pct, i) => (
                <div
                  key={i}
                  className={`kpi-histo-bar ${pct >= maxHisto - 4 ? 'kpi-histo-bar--peak' : ''}`}
                  style={{ height: `${pct}%` }}
                />
              ))}
            </div>
          </div>

          <div className="vox-kpi-foot">
            <span className="vox-kpi-foot-label">{Math.round(totalSeconds)}s audio</span>
            <span className="vox-kpi-mono">{avgSec}s / clip</span>
          </div>
        </div>

        {/* Card 3: Coral Sunset — Daily Velocity Matrix */}
        <div className="vox-kpi vox-kpi--coral">
          <div className="vox-kpi-header">
            <div className="vox-kpi-id">
              <div className="vox-kpi-icon vox-kpi-icon--coral">
                <CalendarIcon size={16} />
              </div>
              <span className="vox-kpi-label">Daily Velocity</span>
            </div>
            <span className="vox-kpi-pill vox-kpi-pill--coral">
              {weekSessionSum} this week
            </span>
          </div>

          <div className="vox-kpi-hero">
            <span className="vox-kpi-val">{pad2(todayCount)}</span>
            <span className="vox-kpi-unit">captured today</span>
          </div>

          <div className="vox-kpi-viz" aria-hidden="true">
            <div className="kpi-day-matrix">
              {weekBuckets.map((day, idx) => (
                <div key={idx} className="kpi-day-col">
                  <div
                    className={`kpi-day-pill ${day.count > 0 ? 'kpi-day-pill--active' : ''} ${
                      day.isToday ? 'kpi-day-pill--today' : ''
                    }`}
                  />
                  <span className="kpi-day-lbl">{day.label}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="vox-kpi-foot">
            <span className="vox-kpi-foot-label">Rolling 7-day log</span>
            <span className="vox-kpi-mono">Live &amp; Upload</span>
          </div>
        </div>

        {/* Card 4: Electric Violet-Sky — Language Scripts */}
        <div className="vox-kpi vox-kpi--violet">
          <div className="vox-kpi-header">
            <div className="vox-kpi-id">
              <div className="vox-kpi-icon vox-kpi-icon--violet">
                <GlobeIcon size={16} />
              </div>
              <span className="vox-kpi-label">Language Scripts</span>
            </div>
            <span className="vox-kpi-pill vox-kpi-pill--violet">Multi-ASR</span>
          </div>

          <div className="vox-kpi-hero">
            <span className="vox-kpi-val">{pad2(activeLangCount)}</span>
            <span className="vox-kpi-unit">active locales</span>
          </div>

          <div className="vox-kpi-viz" aria-hidden="true">
            <div className="kpi-script-stack">
              <div className="kpi-script-bar">
                {langMix.map((seg) =>
                  seg.pct > 0 ? (
                    <div
                      key={seg.key}
                      className={`lang-seg--${seg.key}`}
                      style={{ width: `${seg.pct}%` }}
                    />
                  ) : null
                )}
              </div>
              <div className="kpi-script-chips">
                {langMix.map((seg) => (
                  <span key={seg.key} className="kpi-script-tag">
                    {seg.short} {seg.pct}%
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div className="vox-kpi-foot">
            <span className="vox-kpi-foot-label">KN · HI · EN</span>
            <span className="vox-kpi-mono">80Hz HPF</span>
          </div>
        </div>
      </div>

      {error && (
        <div className="vox-toast vox-toast--error">
          Backend error: {error}. Verify Django server is running on port 8000.
        </div>
      )}

      {/* 2-Column Studio Bento */}
      <div className="dash-home-grid">
        {/* Left: Carbon Studio Launchpad Card */}
        <div className="start-hero-card">
          <div>
            <div className="hero-top-bar">
              <span className="hero-eyebrow">
                <SparklesIcon size={11} />
                <span>Studio Launchpad</span>
              </span>
              <span className="hero-engine-badge">
                {sttConfig?.gemini_model || 'gemini-3.5-transcribe'} + whisper:{sttConfig?.whisper_model || 'small'}
              </span>
            </div>
            <h2 className="hero-title">Real-Time Voice &amp; Playback Capture</h2>
            <p className="hero-desc">
              Stream live microphone voice, capture speaker-played audio without echo suppression, or transcribe uploaded files with 80 Hz noise filtering.
            </p>
          </div>

          <div className="start-hero-stage">
            <div className="hero-waves hero-waves--left" aria-hidden="true">
              <span /><span /><span /><span /><span /><span />
            </div>

            <div className="hero-mic-ring">
              <button
                type="button"
                className="hero-mic-orb"
                onClick={onStartRecording}
                aria-label="Go to Live Studio"
              >
                <MicIcon size={32} />
              </button>
            </div>

            <div className="hero-waves hero-waves--right" aria-hidden="true">
              <span /><span /><span /><span /><span /><span />
            </div>
          </div>

          <div className="hero-bottom-bar">
            <div className="hero-capability-pills">
              <span className="hero-cap-chip">Mic Voice</span>
              <span className="hero-cap-chip">Speaker Playback</span>
              <span className="hero-cap-chip">Audio Files</span>
            </div>

            <button
              type="button"
              className="hero-launch-btn"
              onClick={onStartRecording}
            >
              <span>Start Recording</span>
              <PlayIcon size={11} />
            </button>
          </div>
        </div>

        {/* Right: Language Analytics & Recent Transcriptions */}
        <div className="recent-card">
          <div className="recent-card-head">
            <div>
              <h2 className="card-heading">Recent Transcriptions</h2>
              <p className="card-sub">Latest recorded &amp; uploaded sessions</p>
            </div>
            <button
              type="button"
              className="view-all-link"
              onClick={onViewAllHistory}
            >
              <span>View All</span>
              <ArrowRightIcon size={13} />
            </button>
          </div>

          {/* Dynamic Language Mix Bar */}
          <div className="lang-mix-panel">
            <div className="lang-mix-head">
              <span>Language Distribution</span>
              <span>{records.length} sessions</span>
            </div>
            <div className="lang-mix-track" aria-hidden="true">
              {langMix.map((seg) =>
                seg.pct > 0 ? (
                  <div
                    key={seg.key}
                    className={`lang-seg--${seg.key}`}
                    style={{ width: `${seg.pct}%` }}
                  />
                ) : null
              )}
            </div>
            <div className="lang-mix-legend">
              {langMix.map((seg) => (
                <span key={seg.key} className="lang-legend-item">
                  <span className={`lang-dot lang-seg--${seg.key}`} />
                  <span>{seg.label} {seg.pct}%</span>
                </span>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="recent-empty">Loading recent transcriptions…</div>
          ) : recentRecords.length === 0 ? (
            <div className="recent-empty">
              No recordings yet. Click <strong>Start Recording</strong> to capture your first transcription.
            </div>
          ) : (
            <div className="recent-list">
              {recentRecords.map((item, idx) => {
                const langCls =
                  item.language === 'kn-IN' || item.language === 'hi-IN'
                    ? item.language
                    : 'en-US';
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`recent-row recent-row--${langCls}`}
                    onClick={() => onOpenDetails(item)}
                  >
                    <div className="recent-badge-icon">{pad2(idx + 1)}</div>
                    <div className="recent-info">
                      <div className="recent-title">
                        {item.title || 'Untitled Session'}
                      </div>
                      <div className="recent-meta">
                        <span className="recent-lang-tag">{getLanguageLabel(item.language)}</span>
                        <span>{formatShortDuration(item.duration)}</span>
                      </div>
                    </div>
                    <div className="recent-date">{formatDateShort(item.created_at)}</div>
                    <span className="recent-eye-btn" aria-hidden="true">
                      <EyeIcon size={14} />
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

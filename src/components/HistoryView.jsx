/**
 * HistoryView.jsx — VoxAI Screen 3: Transcription Library, Analytics & Filters
 */
import { useState, useMemo } from 'react';
import {
  FileTextIcon,
  CalendarIcon,
  ClockIcon,
  SearchIcon,
  CloseIcon,
  EyeIcon,
  EditIcon,
  TrashIcon,
  CopyIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
} from './Icons';
import { getLanguageLabel, formatShortDuration, formatDateShort } from '../utils/formatters';
import './HistoryView.css';

const PAGE_SIZE = 6;
const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

function buildHistorySparkline(values, width = 190, height = 34) {
  const maxVal = Math.max(1, ...values);
  const stepX = width / Math.max(1, values.length - 1);
  const pts = values.map((v, i) => ({
    x: Number((i * stepX).toFixed(1)),
    y: Number((height - 4 - (v / maxVal) * (height - 10)).toFixed(1)),
  }));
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

export default function HistoryView({
  records,
  stats,
  loading,
  error,
  searchQuery,
  onSearchChange,
  onViewRecord,
  onEditRecord,
  onDeleteRecord,
}) {
  const [dateFilter, setDateFilter] = useState('all');
  const [langFilter, setLangFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [copiedId, setCopiedId] = useState(null);
  const [nowTimestamp] = useState(() => Date.now());

  const weekBuckets = useMemo(() => {
    const dayMs = 24 * 60 * 60 * 1000;
    const baseDate = new Date(nowTimestamp);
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
  }, [records, nowTimestamp]);

  const thisWeekCount = weekBuckets.reduce((sum, b) => sum + b.count, 0);
  const todayCount = weekBuckets[6]?.count || 0;

  const totalCount = stats ? stats.total_count : records.length;
  const totalSeconds = stats
    ? stats.total_duration_seconds
    : records.reduce((sum, r) => sum + Number(r.duration || 0), 0);
  const totalMinutes = Math.round(totalSeconds / 60);
  const avgSec = totalCount > 0 ? Math.round(totalSeconds / totalCount) : 0;
  const totalWords = records.reduce(
    (sum, r) => sum + (r.text ? r.text.trim().split(/\s+/).filter(Boolean).length : 0),
    0
  );

  const sparkValues = records.length
    ? weekBuckets.map((b) => b.count)
    : [1, 2, 1, 3, 2, 4, 3];
  const sparkGeom = buildHistorySparkline(sparkValues);

  const durationBars = useMemo(() => {
    const sample = records.slice(0, 8).map((r) => Math.max(4, Number(r.duration || 0)));
    if (sample.length === 0) return [32, 48, 38, 66, 44, 78, 54, 70];
    while (sample.length < 8) sample.push(0);
    const maxD = Math.max(1, ...sample);
    return sample.reverse().map((v) => (v > 0 ? Math.max(22, Math.round((v / maxD) * 100)) : 18));
  }, [records]);
  const maxHisto = Math.max(...durationBars);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const nowDate = new Date(nowTimestamp);

    return records.filter((item) => {
      const normalizedLang = item.language === 'en-IN' ? 'en-US' : item.language;
      if (langFilter !== 'all' && normalizedLang !== langFilter) return false;

      if (dateFilter !== 'all' && item.created_at) {
        const d = new Date(item.created_at);
        const diffDays = (nowTimestamp - d.getTime()) / (1000 * 60 * 60 * 24);
        if (dateFilter === 'today') {
          const sameDay =
            d.getFullYear() === nowDate.getFullYear() &&
            d.getMonth() === nowDate.getMonth() &&
            d.getDate() === nowDate.getDate();
          if (!sameDay) return false;
        } else if (dateFilter === 'week' && diffDays > 7) {
          return false;
        } else if (dateFilter === 'month' && diffDays > 30) {
          return false;
        }
      }

      if (q) {
        const titleMatch = (item.title || '').toLowerCase().includes(q);
        const textMatch = (item.text || '').toLowerCase().includes(q);
        if (!titleMatch && !textMatch) return false;
      }

      return true;
    });
  }, [records, langFilter, dateFilter, searchQuery, nowTimestamp]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * PAGE_SIZE;
  const pageItems = filtered.slice(startIdx, startIdx + PAGE_SIZE);

  async function handleCopyRow(item) {
    if (!item?.text) return;
    try {
      await navigator.clipboard.writeText(item.text);
      setCopiedId(item.id);
      setTimeout(() => setCopiedId((prev) => (prev === item.id ? null : prev)), 1600);
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <div className="history-view">
      {/* Header + Right Dropdown Filters */}
      <div className="view-header">
        <div>
          <div className="view-eyebrow">Archive &amp; Search</div>
          <h1 className="view-title">Transcript Library</h1>
          <p className="view-subtitle">
            Browse, search, copy, and manage all your saved transcriptions.
          </p>
        </div>

        <div className="history-header-filters">
          <select
            className="vox-select"
            value={dateFilter}
            onChange={(e) => {
              setDateFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by date"
          >
            <option value="all">All Dates</option>
            <option value="today">Today</option>
            <option value="week">Last 7 Days</option>
            <option value="month">Last 30 Days</option>
          </select>

          <select
            className="vox-select"
            value={langFilter}
            onChange={(e) => {
              setLangFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by language"
          >
            <option value="all">All Languages</option>
            <option value="kn-IN">Kannada</option>
            <option value="hi-IN">Hindi</option>
            <option value="en-US">English</option>
          </select>
        </div>
      </div>

      {/* 3 Analytics-Grade Summary Cards */}
      <div className="history-kpi-grid">
        <div className="vox-kpi vox-kpi--brand">
          <div className="vox-kpi-header">
            <div className="vox-kpi-id">
              <div className="vox-kpi-icon vox-kpi-icon--brand">
                <FileTextIcon size={16} />
              </div>
              <span className="vox-kpi-label">Total Archive</span>
            </div>
            <span className="vox-kpi-pill vox-kpi-pill--brand">PostgreSQL</span>
          </div>

          <div className="vox-kpi-hero">
            <span className="vox-kpi-val">{totalCount}</span>
            <span className="vox-kpi-unit">transcripts</span>
          </div>

          <div className="vox-kpi-viz" style={{ color: 'var(--brand)' }} aria-hidden="true">
            <svg className="kpi-sparkline-svg" viewBox="0 0 190 34" preserveAspectRatio="none">
              <defs>
                <linearGradient id="histSparkGrad" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="currentColor" stopOpacity="0.32" />
                  <stop offset="100%" stopColor="currentColor" stopOpacity="0.0" />
                </linearGradient>
              </defs>
              <path d={sparkGeom.area} fill="url(#histSparkGrad)" />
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
            <span className="vox-kpi-foot-label">Cumulative volume</span>
            <span className="vox-kpi-mono">{totalWords.toLocaleString()} words</span>
          </div>
        </div>

        <div className="vox-kpi vox-kpi--coral">
          <div className="vox-kpi-header">
            <div className="vox-kpi-id">
              <div className="vox-kpi-icon vox-kpi-icon--coral">
                <CalendarIcon size={16} />
              </div>
              <span className="vox-kpi-label">7-Day Velocity</span>
            </div>
            <span className="vox-kpi-pill vox-kpi-pill--coral">{todayCount} today</span>
          </div>

          <div className="vox-kpi-hero">
            <span className="vox-kpi-val">{thisWeekCount}</span>
            <span className="vox-kpi-unit">sessions this week</span>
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
            <span className="vox-kpi-foot-label">Daily activity cadence</span>
            <span className="vox-kpi-mono">Rolling 7d</span>
          </div>
        </div>

        <div className="vox-kpi vox-kpi--mint">
          <div className="vox-kpi-header">
            <div className="vox-kpi-id">
              <div className="vox-kpi-icon vox-kpi-icon--mint">
                <ClockIcon size={16} />
              </div>
              <span className="vox-kpi-label">Cumulative Audio</span>
            </div>
            <span className="vox-kpi-pill vox-kpi-pill--mint">{Math.round(totalSeconds)}s total</span>
          </div>

          <div className="vox-kpi-hero">
            <span className="vox-kpi-val">{totalMinutes}</span>
            <span className="vox-kpi-unit">minutes processed</span>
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
            <span className="vox-kpi-foot-label">Average session</span>
            <span className="vox-kpi-mono">{avgSec}s / clip</span>
          </div>
        </div>
      </div>

      {/* Search + Studio Table Card */}
      <div className="history-table-card">
        <div className="history-toolbar">
          <div className="history-search-box">
            <SearchIcon size={15} className="history-search-icon" />
            <input
              type="text"
              className="history-search-input"
              placeholder="Search titles or transcript text…"
              value={searchQuery}
              onChange={(e) => {
                onSearchChange(e.target.value);
                setPage(1);
              }}
            />
            {searchQuery && (
              <button
                type="button"
                className="history-clear-btn"
                onClick={() => onSearchChange('')}
                aria-label="Clear search"
              >
                <CloseIcon size={14} />
              </button>
            )}
          </div>
          <span className="history-count-badge">
            {filtered.length} {filtered.length === 1 ? 'session' : 'sessions'}
          </span>
        </div>

        {loading ? (
          <div className="history-state">Loading transcriptions…</div>
        ) : error ? (
          <div className="history-error">
            Backend Error: {error}. Verify Django is running on port 8000.
          </div>
        ) : filtered.length === 0 ? (
          <div className="history-state">
            No transcriptions matched your current search or filters.
          </div>
        ) : (
          <>
            <div className="vox-table-scroll">
              <table className="vox-table">
                <thead>
                  <tr>
                    <th className="col-idx">#</th>
                    <th>Session &amp; Preview</th>
                    <th>Language</th>
                    <th>Duration</th>
                    <th>Created</th>
                    <th className="col-actions">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pageItems.map((item, idx) => {
                    const langKey =
                      item.language === 'kn-IN' || item.language === 'hi-IN'
                        ? item.language
                        : 'en-US';
                    return (
                      <tr key={item.id}>
                        <td className="col-idx">{String(startIdx + idx + 1).padStart(2, '0')}</td>
                        <td className="col-title">
                          <button
                            type="button"
                            className="table-title-btn"
                            onClick={() => onViewRecord(item)}
                          >
                            {item.title || 'Untitled Session'}
                          </button>
                          <div className="table-snippet">
                            {item.text || 'Empty transcript'}
                          </div>
                        </td>
                        <td>
                          <span className={`lang-pill-badge lang-pill--${langKey}`}>
                            {getLanguageLabel(item.language)}
                          </span>
                        </td>
                        <td className="mono-cell">{formatShortDuration(item.duration)}</td>
                        <td className="mono-cell">{formatDateShort(item.created_at)}</td>
                        <td className="col-actions">
                          <div className="tbl-action-row">
                            <button
                              type="button"
                              className="act-pill act-pill--view"
                              onClick={() => onViewRecord(item)}
                              title="View transcript details"
                              aria-label="View transcript details"
                            >
                              <EyeIcon size={14} />
                            </button>
                            <button
                              type="button"
                              className="act-pill act-pill--edit"
                              onClick={() => onEditRecord(item)}
                              title="Edit transcript"
                              aria-label="Edit transcript"
                            >
                              <EditIcon size={14} />
                            </button>
                            <button
                              type="button"
                              className="act-pill act-pill--copy"
                              onClick={() => handleCopyRow(item)}
                              title="Copy transcript text"
                              aria-label="Copy transcript text"
                            >
                              {copiedId === item.id ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
                            </button>
                            <button
                              type="button"
                              className="act-pill act-pill--delete"
                              onClick={() => onDeleteRecord(item)}
                              title="Delete transcript"
                              aria-label="Delete transcript"
                            >
                              <TrashIcon size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination Bar */}
            <div className="vox-pagination">
              <span className="pagination-info">
                Showing {startIdx + 1}–{Math.min(startIdx + PAGE_SIZE, filtered.length)} of{' '}
                {filtered.length} records
              </span>
              <div className="pagination-controls">
                <button
                  type="button"
                  className="page-btn"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  aria-label="Previous page"
                >
                  <ChevronLeftIcon size={14} />
                </button>
                {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
                  <button
                    key={p}
                    type="button"
                    className={`page-btn ${p === safePage ? 'page-btn--active' : ''}`}
                    onClick={() => setPage(p)}
                  >
                    {p}
                  </button>
                ))}
                <button
                  type="button"
                  className="page-btn"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  aria-label="Next page"
                >
                  <ChevronRightIcon size={14} />
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

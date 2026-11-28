/**
 * formatters.js — Shared formatting helpers for language labels, durations & dates.
 */

const LANGUAGE_LABELS = {
  'kn-IN': 'Kannada',
  'hi-IN': 'Hindi',
  'en-US': 'English',
};

export function getLanguageLabel(code) {
  if (code === 'en-IN') return 'English';
  return LANGUAGE_LABELS[code] || code || 'English';
}

export function formatShortDuration(secs) {
  const total = Math.max(0, Math.round(Number(secs) || 0));
  if (total < 60) return `${total} sec`;
  const mins = Math.round(total / 60);
  return `${mins} min`;
}

export function formatLongDuration(secs) {
  const total = Math.max(0, Math.round(Number(secs) || 0));
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  if (!mins) return `${rem} sec`;
  return `${mins} min ${rem} sec`;
}

export function formatClockTimer(secs) {
  const total = Math.max(0, Math.floor(Number(secs) || 0));
  const h = String(Math.floor(total / 3600)).padStart(2, '0');
  const m = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
  const s = String(total % 60).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

export function formatDateShort(isoString) {
  if (!isoString) return '—';
  return new Date(isoString).toLocaleDateString('en-US', {
    month: 'short',
    day: '2-digit',
    year: 'numeric',
  });
}

export function estimateFileSize(text = '') {
  const bytes = new Blob([text]).size;
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

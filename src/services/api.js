/**
 * api.js — Centralised service layer for Django backend REST APIs.
 */

const BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  (import.meta.env.DEV ? 'http://localhost:8000/api' : '/api')
).replace(/\/+$/, '');

async function request(endpoint, options = {}) {
  const url = `${BASE_URL}${endpoint}`;
  const config = {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  };

  const response = await fetch(url, config);
  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || `HTTP error ${response.status}`);
  }

  return data;
}

// ── Transcription CRUD ────────────────────────────────────────────────────────

export async function fetchTranscriptions(query = '') {
  const qs = query ? `?q=${encodeURIComponent(query)}` : '';
  return request(`/transcriptions/${qs}`);
}

export async function createTranscription({ text, title, language, duration }) {
  return request('/transcriptions/', {
    method: 'POST',
    body: JSON.stringify({ text, title, language, duration }),
  });
}

export async function updateTranscription(id, { text, title, language }) {
  return request(`/transcriptions/${id}/`, {
    method: 'PUT',
    body: JSON.stringify({ text, title, language }),
  });
}

export async function deleteTranscription(id) {
  return request(`/transcriptions/${id}/`, { method: 'DELETE' });
}

export async function fetchStats() {
  return request('/transcriptions/stats/');
}

// ── Open-Source STT & Gemini Audio API ────────────────────────────────────────

export async function fetchSttConfig() {
  return request('/stt/config/');
}

export async function transcribeAudioChunk({
  blob,
  language = 'kn-IN',
  provider = 'whisper',
  quality = 'final',
  context = '',
  geminiApiKey = '',
  signal,
}) {
  const formData = new FormData();
  const fallbackExt = blob.type?.includes('wav') ? 'wav' : 'webm';
  const filename = blob.name || `recording.${fallbackExt}`;
  formData.append('audio', blob, filename);
  formData.append('language', language);
  formData.append('provider', provider);
  formData.append('quality', quality);
  if (context) {
    formData.append('context', context);
  }

  const headers = {};
  if (geminiApiKey) {
    headers['X-Gemini-Api-Key'] = geminiApiKey;
  }

  const response = await fetch(`${BASE_URL}/stt/transcribe/`, {
    method: 'POST',
    headers,
    body: formData,
    signal,
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || `HTTP error ${response.status}`);
  }
  return data;
}

export async function refineTranscriptText({
  text,
  language = 'kn-IN',
  alternatives = [],
  geminiApiKey = '',
}) {
  const headers = { 'Content-Type': 'application/json' };
  if (geminiApiKey) {
    headers['X-Gemini-Api-Key'] = geminiApiKey;
  }

  const response = await fetch(`${BASE_URL}/stt/refine/`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ text, language, alternatives }),
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || `HTTP error ${response.status}`);
  }
  return data;
}

// ── Open-Source Text-to-Speech (TTS) ──────────────────────────────────────────

const TTS_BLOB_CACHE_MAX = 25;
const ttsBlobCache = new Map();
const ttsInflightCache = new Map();

function _ttsCacheKey(text, language) {
  return `${language}::${text}`;
}

function _rememberTtsBlob(key, blob) {
  ttsBlobCache.set(key, blob);
  if (ttsBlobCache.size > TTS_BLOB_CACHE_MAX) {
    const oldestKey = ttsBlobCache.keys().next().value;
    ttsBlobCache.delete(oldestKey);
  }
}

async function _fetchTtsBlob({ text, language }) {
  const key = _ttsCacheKey(text, language);
  if (ttsBlobCache.has(key)) {
    const existing = ttsBlobCache.get(key);
    ttsBlobCache.delete(key);
    ttsBlobCache.set(key, existing);
    return existing;
  }

  if (ttsInflightCache.has(key)) {
    return ttsInflightCache.get(key);
  }

  const promise = (async () => {
    const response = await fetch(`${BASE_URL}/tts/synthesize/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, language }),
    });

    if (!response.ok) {
      let errMsg = `TTS error ${response.status}`;
      try {
        const json = await response.json();
        if (json.error) errMsg = json.error;
      } catch {
        // ignore non-json
      }
      throw new Error(errMsg);
    }

    const blob = await response.blob();
    _rememberTtsBlob(key, blob);
    return blob;
  })().finally(() => {
    ttsInflightCache.delete(key);
  });

  ttsInflightCache.set(key, promise);
  return promise;
}

export function prefetchSpeech({ text, language = 'kn-IN' }) {
  const clean = (text || '').trim();
  if (!clean || clean.length > 4000) return;
  const key = _ttsCacheKey(clean, language);
  if (ttsBlobCache.has(key) || ttsInflightCache.has(key)) return;
  _fetchTtsBlob({ text: clean, language }).catch(() => { });
}

export async function synthesizeSpeech({ text, language = 'kn-IN' }) {
  const clean = (text || '').trim();
  const key = _ttsCacheKey(clean, language);

  if (ttsBlobCache.has(key)) {
    const cachedBlob = ttsBlobCache.get(key);
    ttsBlobCache.delete(key);
    ttsBlobCache.set(key, cachedBlob);
    return URL.createObjectURL(cachedBlob);
  }

  if (ttsInflightCache.has(key)) {
    const blob = await ttsInflightCache.get(key);
    return URL.createObjectURL(blob);
  }

  // Stream directly via <audio src> for near-instant first-syllable playback without waiting
  // for the entire MP3 to buffer, while keeping POST fallback for extra-long transcripts.
  const qs = `text=${encodeURIComponent(clean)}&language=${encodeURIComponent(language)}`;
  if (qs.length <= 1500) {
    return `${BASE_URL}/tts/synthesize/?${qs}`;
  }

  const audioBlob = await _fetchTtsBlob({ text: clean, language });
  return URL.createObjectURL(audioBlob);
}

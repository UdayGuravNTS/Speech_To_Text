/**
 * pcmWavEncoder.js
 *
 * Fast Web Audio helpers for low-latency 16kHz mono PCM capture & file normalization:
 *  • Anti-aliased downsampling to 16kHz Int16 + persistent 80Hz high-pass filter
 *  • Speech-activity detection + safe leading/trailing silence trimming
 *  • RMS-aware Automatic Gain Control (AGC) + soft peak limiting
 *  • Browser-native AudioBuffer decode + normalize for uploaded audio/video files
 */

/**
 * Downsample Float32 audio to 16kHz Int16 and apply an 80Hz high-pass filter
 * (alpha = 0.968 @ 16kHz) to strip low-frequency room rumble while sharpening consonants.
 */
export function downsampleTo16kInt16(float32Input, inputSampleRate, filterState = null) {
  const targetRate = 16000;
  if (!float32Input || float32Input.length === 0) return new Int16Array(0);

  let raw16k;
  if (inputSampleRate === targetRate) {
    raw16k = float32Input;
  } else {
    const ratio = inputSampleRate / targetRate;
    const outLength = Math.max(1, Math.round(float32Input.length / ratio));
    raw16k = new Float32Array(outLength);

    let offsetResult = 0;
    let offsetBuffer = 0;
    while (offsetResult < outLength) {
      const nextOffsetBuffer = Math.min(
        float32Input.length,
        Math.round((offsetResult + 1) * ratio)
      );
      let accum = 0;
      const count = nextOffsetBuffer - offsetBuffer;
      for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
        accum += float32Input[i];
      }
      raw16k[offsetResult] = count > 0 ? accum / count : 0;
      offsetResult++;
      offsetBuffer = nextOffsetBuffer;
    }
  }

  const out = new Int16Array(raw16k.length);
  const alpha = 0.968;
  let prevIn = filterState ? filterState.prevIn : 0;
  let prevOut = filterState ? filterState.prevOut : 0;

  for (let i = 0; i < raw16k.length; i++) {
    const x = raw16k[i];
    const y = alpha * (prevOut + x - prevIn);
    prevIn = x;
    prevOut = y;
    const clamped = y > 1 ? 1 : y < -1 ? -1 : y;
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }

  if (filterState) {
    filterState.prevIn = prevIn;
    filterState.prevOut = prevOut;
  }

  return out;
}

export function computeInt16Rms(int16Samples) {
  if (!int16Samples || int16Samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < int16Samples.length; i++) {
    const norm = int16Samples[i] / 32768;
    sumSq += norm * norm;
  }
  return Math.sqrt(sumSq / int16Samples.length);
}

/**
 * Inspect Int16 PCM chunks to detect whether active speech energy is present
 * before incurring WAV encoding and network upload overhead.
 */
export function analyzeInt16Chunks(chunks) {
  let totalSamples = 0;
  let sumSq = 0;
  let peak = 0;

  for (let c = 0; c < chunks.length; c++) {
    const chunk = chunks[c];
    const len = chunk.length;
    totalSamples += len;
    for (let i = 0; i < len; i++) {
      const val = chunk[i];
      const abs = val < 0 ? -val : val;
      if (abs > peak) peak = abs;
      const norm = val / 32768;
      sumSq += norm * norm;
    }
  }

  const rms = totalSamples > 0 ? Math.sqrt(sumSq / totalSamples) : 0;
  const hasSpeech = totalSamples >= 1600 && (rms > 0.0015 || peak > 220);
  return { totalSamples, rms, peak, hasSpeech };
}

/**
 * Encode Int16 PCM chunks into a 16kHz mono WAV Blob with:
 *  • Leading/trailing silence trimming (preserving ~250ms speech onset/tail padding)
 *  • DC-offset removal
 *  • RMS-based Automatic Gain Control (AGC) + soft peak limiter
 */
export function encodeInt16ChunksToWavBlob(
  chunks,
  sampleRate = 16000,
  { trimSilence = true, maxGain = 14.0, minActiveRms = 0.0012 } = {}
) {
  if (!chunks || chunks.length === 0) {
    return new Blob([new ArrayBuffer(44)], { type: 'audio/wav' });
  }

  let startChunk = 0;
  let endChunk = chunks.length - 1;

  // Trim dead silence at outer edges while keeping ~250ms onset/tail margin (6 chunks)
  if (trimSilence && chunks.length > 10) {
    const activeThresh = 130;
    let firstActive = -1;
    let lastActive = -1;
    for (let c = 0; c < chunks.length; c++) {
      const ch = chunks[c];
      let chunkPeak = 0;
      for (let i = 0; i < ch.length; i += 4) {
        const v = ch[i] < 0 ? -ch[i] : ch[i];
        if (v > chunkPeak) chunkPeak = v;
      }
      if (chunkPeak >= activeThresh) {
        if (firstActive === -1) firstActive = c;
        lastActive = c;
      }
    }
    if (firstActive !== -1) {
      startChunk = Math.max(0, firstActive - 6);
      endChunk = Math.min(chunks.length - 1, lastActive + 6);
    }
  }

  let totalSamples = 0;
  let sum = 0;
  let sumSq = 0;
  let peak = 0;

  for (let c = startChunk; c <= endChunk; c++) {
    const chunk = chunks[c];
    const len = chunk.length;
    totalSamples += len;
    for (let i = 0; i < len; i++) {
      const val = chunk[i];
      sum += val;
      const abs = val < 0 ? -val : val;
      if (abs > peak) peak = abs;
      const norm = val / 32768;
      sumSq += norm * norm;
    }
  }

  const dcOffset = totalSamples > 0 ? sum / totalSamples : 0;
  const rms = totalSamples > 0 ? Math.sqrt(sumSq / totalSamples) : 0;

  let gain = 1.0;
  if (rms > minActiveRms && rms < 0.14) {
    const targetRmsGain = 0.15 / rms;
    const peakCeilingGain = peak > 120 ? (32000 * 1.4) / peak : maxGain;
    gain = Math.min(maxGain, Math.max(1.0, Math.min(targetRmsGain, peakCeilingGain)));
  } else if (peak > 240 && peak < 24576 && rms > minActiveRms) {
    gain = Math.min(4.0, 24576 / peak);
  }

  const buffer = new ArrayBuffer(44 + totalSamples * 2);
  const view = new DataView(buffer);

  view.setUint32(0, 0x46464952, true); // "RIFF"
  view.setUint32(4, 36 + totalSamples * 2, true);
  view.setUint32(8, 0x45564157, true); // "WAVE"
  view.setUint32(12, 0x20746d66, true); // "fmt "
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  view.setUint32(36, 0x61746164, true); // "data"
  view.setUint32(40, totalSamples * 2, true);

  const pcmOut = new Int16Array(buffer, 44, totalSamples);
  let writePos = 0;

  if (gain === 1.0 && Math.abs(dcOffset) < 8) {
    for (let c = startChunk; c <= endChunk; c++) {
      pcmOut.set(chunks[c], writePos);
      writePos += chunks[c].length;
    }
  } else {
    const knee = 27000;
    const headroom = 32767 - knee;
    for (let c = startChunk; c <= endChunk; c++) {
      const chunk = chunks[c];
      for (let i = 0; i < chunk.length; i++) {
        let s = (chunk[i] - dcOffset) * gain;
        if (s > knee) {
          const excess = (s - knee) / headroom;
          s = knee + (headroom * excess) / (1 + excess);
        } else if (s < -knee) {
          const excess = (-s - knee) / headroom;
          s = -knee - (headroom * excess) / (1 + excess);
        }
        pcmOut[writePos++] = Math.round(s > 32767 ? 32767 : s < -32768 ? -32768 : s);
      }
    }
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

const DIRECT_AUDIO_EXT_RE = /\.(mp3|wav|wave|m4a|aac|ogg|oga|opus|webm|flac|wma|amr|3gp)$/i;
const VIDEO_EXT_RE = /\.(mp4|mov|mkv|avi|m4v|wmv)$/i;

/**
 * Validate whether a File is a supported audio or video recording.
 * Returns { valid, isDirectAudio, isVideo, error }.
 */
export function validateUploadMediaFile(file) {
  if (!file) {
    return {
      valid: false,
      isDirectAudio: false,
      isVideo: false,
      error: 'No file selected.',
    };
  }

  const mime = (file.type || '').toLowerCase();
  const name = file.name || '';
  const hasAudioMime = mime.startsWith('audio/');
  const hasVideoMime = mime.startsWith('video/');
  const hasAudioExt = DIRECT_AUDIO_EXT_RE.test(name);
  const hasVideoExt = VIDEO_EXT_RE.test(name);

  if (!hasAudioMime && !hasVideoMime && !hasAudioExt && !hasVideoExt) {
    const ext = name.includes('.') ? `.${name.split('.').pop().toLowerCase()}` : '';
    const detail = ext ? ` (${ext})` : '';
    return {
      valid: false,
      isDirectAudio: false,
      isVideo: false,
      error: `Unsupported file type${detail}. Please upload an audio or video file (MP3, WAV, M4A, OGG, WebM, or MP4).`,
    };
  }

  return {
    valid: true,
    isDirectAudio: hasAudioMime || hasAudioExt,
    isVideo: !hasAudioMime && !hasAudioExt && (hasVideoMime || hasVideoExt),
  };
}

/**
 * Decode an uploaded audio/video File using Web Audio API and normalize it into
 * a clean, loud 16kHz mono WAV Blob (lifting quiet recordings and fixing container mismatches).
 * Returns { blob, durationSeconds } or null if decoding fails / output would exceed size limits.
 */
export async function normalizeAudioFileTo16kWav(file) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx || !file || file.size > 45 * 1024 * 1024) {
    return null;
  }

  let audioCtx;
  try {
    const arrayBuffer = await file.arrayBuffer();
    audioCtx = new AudioCtx();
    const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
    const numChannels = audioBuffer.numberOfChannels || 1;
    const len = audioBuffer.length;
    if (!len || len < 400) return null;

    // Mix down all channels evenly so stereo L/R panning never loses speech
    const mono = new Float32Array(len);
    for (let ch = 0; ch < numChannels; ch++) {
      const channelData = audioBuffer.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        mono[i] += channelData[i] / numChannels;
      }
    }

    const int16 = downsampleTo16kInt16(mono, audioBuffer.sampleRate);
    // Keep Gemini inline upload comfortably below 15MB (approx. 7.5 min @ 16kHz mono WAV)
    if (int16.length * 2 + 44 > 15 * 1024 * 1024) {
      return null;
    }

    const blob = encodeInt16ChunksToWavBlob([int16], 16000, {
      trimSilence: false,
      maxGain: 14.0,
      minActiveRms: 0.0008,
    });
    const baseName = (file.name || 'recording').replace(/\.[^/.]+$/, '');
    blob.name = `${baseName}.wav`;

    return {
      blob,
      durationSeconds: Number.isFinite(audioBuffer.duration)
        ? Math.round(audioBuffer.duration)
        : 0,
    };
  } catch {
    return null;
  } finally {
    if (audioCtx && audioCtx.state !== 'closed') {
      audioCtx.close().catch(() => {});
    }
  }
}

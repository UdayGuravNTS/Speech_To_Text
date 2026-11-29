/**
 * useSpeechRecognition.js
 *
 * Ultra-low-latency Real-Time Speech-to-Text hook:
 *  • 'live-gemini' — Instant (<100ms) Web Speech live stream + non-blocking incremental
 *                    Gemini polish while speaking + instant finalize on Stop
 *  • 'whisper'     — Fast 450ms 16kHz PCM WAV sliding-window streaming with silence skipping,
 *                    smart AGC, overlap windowing, and fast tail + Gemini finalize
 *  • 'gemini'      — 16kHz PCM WAV capture + Gemini multimodal Audio API on Stop
 *  • 'webspeech'   — Pure instant browser Web Speech API
 *
 * Also supports:
 *  • captureMode ('voice' vs 'speaker') — disables Echo Cancellation for speaker playback
 *  • transcribeAudioFile(file) — transcribes uploaded .mp3/.wav/.m4a/.ogg/.webm files
 */
import { useState, useRef, useCallback, useEffect } from 'react';
import { transcribeAudioChunk, refineTranscriptText } from '../services/api';
import {
  downsampleTo16kInt16,
  computeInt16Rms,
  analyzeInt16Chunks,
  encodeInt16ChunksToWavBlob,
  normalizeAudioFileTo16kWav,
  validateUploadMediaFile,
} from '../utils/pcmWavEncoder';

const BrowserSpeechRecognition =
  window.SpeechRecognition || window.webkitSpeechRecognition;

const MAX_WINDOW_SAMPLES = 96000; // 6 seconds at 16kHz
const MIN_PREVIEW_SAMPLES = 4800; // 0.3 seconds at 16kHz

function countSamples(chunks) {
  let total = 0;
  for (let i = 0; i < chunks.length; i++) {
    total += chunks[i].length;
  }
  return total;
}

function getAudioFileDuration(file) {
  return new Promise((resolve) => {
    let settled = false;
    let url = '';
    let timer = null;
    const finish = (secs) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
      resolve(secs);
    };
    try {
      url = URL.createObjectURL(file);
      const audio = new Audio(url);
      timer = setTimeout(() => finish(0), 1500);
      audio.onloadedmetadata = () => {
        const secs = Number.isFinite(audio.duration) ? Math.round(audio.duration) : 0;
        finish(secs);
      };
      audio.onerror = () => finish(0);
    } catch {
      finish(0);
    }
  });
}

export default function useSpeechRecognition({
  initialLanguage = 'kn-IN',
  initialEngine = 'live-gemini',
  geminiApiKey = '',
  audioDeviceId = 'default',
} = {}) {
  const [engine, setEngine] = useState(initialEngine);
  const [captureMode, setCaptureMode] = useState('voice'); // 'voice' | 'speaker'
  const [isListening, setIsListening] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [interimText, setInterimText] = useState('');
  const [language, setLanguage] = useState(initialLanguage);
  const [error, setError] = useState(null);
  const [duration, setDuration] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);

  // Web Speech API & incremental polish refs
  const recognitionRef = useRef(null);
  const liveTranscriptRef = useRef('');
  const liveInterimRef = useRef('');
  const baseTranscriptRef = useRef('');
  const alternativesRef = useRef([]);
  const livePolishTimerRef = useRef(null);
  const bgRecorderTimerRef = useRef(null);
  const polishInFlightRef = useRef(false);
  const lastPolishedLenRef = useRef(0);
  const manualStopRef = useRef(false);
  const handlingManualStopRef = useRef(false);
  const fatalWsErrorRef = useRef(false);
  const fallbackActiveRef = useRef(false);

  // 16kHz PCM AudioContext streaming refs
  const audioCtxRef = useRef(null);
  const sourceNodeRef = useRef(null);
  const processorNodeRef = useRef(null);
  const gainNodeRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const pcmChunksRef = useRef([]);
  const hpFilterStateRef = useRef({ prevIn: 0, prevOut: 0 });
  const committedChunkIdxRef = useRef(0);
  const previewEndChunkRef = useRef(0);
  const lastSpeechAtRef = useRef(0);
  const streamIntervalRef = useRef(null);
  const inFlightRef = useRef(false);
  const previewAbortRef = useRef(null);
  const activeProviderRef = useRef('whisper');
  const lastLevelAtRef = useRef(0);
  const lastPreviewAtRef = useRef(0);

  const startTimeRef = useRef(null);
  const timerRef = useRef(null);

  const isWebSpeechSupported = Boolean(BrowserSpeechRecognition);
  const isAudioContextSupported = Boolean(
    navigator.mediaDevices?.getUserMedia && (window.AudioContext || window.webkitAudioContext)
  );
  const usesWebSpeech =
    captureMode === 'voice' && (engine === 'live-gemini' || engine === 'webspeech');
  const isSupported = usesWebSpeech
    ? isWebSpeechSupported || isAudioContextSupported
    : isAudioContextSupported;

  const stopTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const stopStreamPoll = useCallback(() => {
    if (streamIntervalRef.current) {
      clearInterval(streamIntervalRef.current);
      streamIntervalRef.current = null;
    }
  }, []);

  const stopLivePolishTimer = useCallback(() => {
    if (livePolishTimerRef.current) {
      clearTimeout(livePolishTimerRef.current);
      livePolishTimerRef.current = null;
    }
  }, []);

  const stopBgRecorderTimer = useCallback(() => {
    if (bgRecorderTimerRef.current) {
      clearTimeout(bgRecorderTimerRef.current);
      bgRecorderTimerRef.current = null;
    }
  }, []);

  const releasePcmPipeline = useCallback(() => {
    stopBgRecorderTimer();
    stopStreamPoll();
    if (previewAbortRef.current) {
      previewAbortRef.current.abort();
      previewAbortRef.current = null;
    }
    inFlightRef.current = false;
    setAudioLevel(0);
    try {
      processorNodeRef.current?.disconnect();
      sourceNodeRef.current?.disconnect();
      gainNodeRef.current?.disconnect();
    } catch {
      // ignore disconnect errors
    }
    processorNodeRef.current = null;
    sourceNodeRef.current = null;
    gainNodeRef.current = null;

    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      audioCtxRef.current.close().catch(() => {});
    }
    audioCtxRef.current = null;

    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
  }, [stopBgRecorderTimer, stopStreamPoll]);

  useEffect(() => {
    return () => {
      stopTimer();
      stopLivePolishTimer();
      manualStopRef.current = true;
      recognitionRef.current?.abort?.();
      releasePcmPipeline();
    };
  }, [stopTimer, stopLivePolishTimer, releasePcmPipeline]);

  useEffect(() => {
    liveTranscriptRef.current = transcript;
  }, [transcript]);

  useEffect(() => {
    liveInterimRef.current = interimText;
  }, [interimText]);

  const commitInterimPhrase = useCallback((phrase) => {
    const clean = (phrase || '').trim();
    if (!clean) return;
    setTranscript((prev) => {
      const next = prev ? `${prev.trim()} ${clean}` : clean;
      liveTranscriptRef.current = next;
      return next;
    });
    setInterimText('');
    liveInterimRef.current = '';
  }, []);

  // ── Non-Blocking Incremental Live Gemini Polish (Mic Voice) ──────────────────
  const scheduleLivePolish = useCallback(() => {
    if (engine !== 'live-gemini') return;
    stopLivePolishTimer();

    livePolishTimerRef.current = setTimeout(async () => {
      if (polishInFlightRef.current) return;
      const rawSnapshot = liveTranscriptRef.current.trim();
      if (!rawSnapshot || rawSnapshot.length <= lastPolishedLenRef.current + 12) return;

      polishInFlightRef.current = true;
      const altsSnapshot = alternativesRef.current.slice(-12);
      try {
        const res = await refineTranscriptText({
          text: rawSnapshot,
          language,
          alternatives: altsSnapshot,
          geminiApiKey,
        });
        const polished = (res?.data?.text || '').trim();
        if (polished) {
          const currentTrimmed = liveTranscriptRef.current.trim();
          if (currentTrimmed.startsWith(rawSnapshot)) {
            const trailing = currentTrimmed.slice(rawSnapshot.length);
            const merged = trailing ? `${polished}${trailing}` : polished;
            setTranscript(merged);
            liveTranscriptRef.current = merged;
            lastPolishedLenRef.current = polished.length;
          }
        }
      } catch {
        // Silently keep unpolished live stream uninterrupted
      } finally {
        polishInFlightRef.current = false;
      }
    }, 1500);
  }, [engine, language, geminiApiKey, stopLivePolishTimer]);

  // ── Fast 16kHz WAV Sliding-Window Preview Tick ─────────────────────────────
  const runPreviewTick = useCallback(async () => {
    if (inFlightRef.current) return;

    const totalChunks = pcmChunksRef.current.length;
    const windowChunks = pcmChunksRef.current.slice(committedChunkIdxRef.current);
    const sampleCount = countSamples(windowChunks);
    if (sampleCount < MIN_PREVIEW_SAMPLES) return;

    const msSinceSpeech = Date.now() - lastSpeechAtRef.current;
    const currentInterim = liveInterimRef.current.trim();

    // Commit phrase on natural pause or sliding window limit using exact last-previewed chunk boundary
    // so syllables spoken while a preview request was in flight are never skipped.
    const hitWindowCap = sampleCount >= MAX_WINDOW_SAMPLES;
    if ((msSinceSpeech > 650 || hitWindowCap) && currentInterim) {
      commitInterimPhrase(currentInterim);
      const safeBoundary =
        previewEndChunkRef.current > committedChunkIdxRef.current
          ? Math.min(totalChunks, previewEndChunkRef.current)
          : totalChunks;
      committedChunkIdxRef.current = hitWindowCap
        ? Math.max(committedChunkIdxRef.current, safeBoundary - 3)
        : safeBoundary;
      previewEndChunkRef.current = committedChunkIdxRef.current;
      return;
    }

    // Skip encoding and HTTP overhead when audio contains only room silence
    if (msSinceSpeech > 1200) return;
    const stats = analyzeInt16Chunks(windowChunks);
    if (!stats.hasSpeech) return;

    const isKannada = language === 'kn-IN';
    const previewProvider =
      isKannada || activeProviderRef.current === 'gemini' || !import.meta.env.DEV
        ? 'gemini'
        : 'whisper';
    const nowMs = Date.now();
    if (previewProvider === 'gemini' && nowMs - lastPreviewAtRef.current < 1500) {
      return;
    }

    const wavBlob = encodeInt16ChunksToWavBlob(windowChunks, 16000, { trimSilence: true });
    if (wavBlob.size < 3600) return;

    const snapshotEndChunk = totalChunks;
    const controller = new AbortController();
    previewAbortRef.current = controller;
    inFlightRef.current = true;
    lastPreviewAtRef.current = nowMs;
    try {
      const res = await transcribeAudioChunk({
        blob: wavBlob,
        language,
        provider: previewProvider,
        quality: 'preview',
        context: liveTranscriptRef.current.slice(-120),
        geminiApiKey,
        signal: controller.signal,
      });
      const previewText = (res?.data?.text || '').trim();
      if (previewText) {
        previewEndChunkRef.current = Math.max(previewEndChunkRef.current, snapshotEndChunk);
        setInterimText(previewText);
        liveInterimRef.current = previewText;
      }
      setError(null);
    } catch {
      // Keep live session uninterrupted on aborted/transient preview errors
    } finally {
      if (previewAbortRef.current === controller) {
        previewAbortRef.current = null;
      }
      inFlightRef.current = false;
    }
  }, [language, geminiApiKey, commitInterimPhrase]);

  // ── Final High-Accuracy Pass on Stop ────────────────────────────────────────
  const runFinalPcmPass = useCallback(
    async (providerMode, { liveHint = '', fallbackToTextPolish = false } = {}) => {
      const allChunks = pcmChunksRef.current;
      const wsFallbackText = liveTranscriptRef.current.trim();
      const basePrefix = baseTranscriptRef.current.trim();

      const tryTextRefineFallback = async () => {
        const turnRaw = basePrefix && wsFallbackText.startsWith(basePrefix)
          ? wsFallbackText.slice(basePrefix.length).trim()
          : wsFallbackText;
        if (!fallbackToTextPolish || !turnRaw) return;
        const refined = await refineTranscriptText({
          text: wsFallbackText,
          language,
          alternatives: alternativesRef.current,
          geminiApiKey,
        }).catch(() => null);
        const polished = (refined?.data?.text || '').trim();
        if (polished) {
          setTranscript(polished);
          liveTranscriptRef.current = polished;
          lastPolishedLenRef.current = polished.length;
        }
      };

      if (!allChunks.length) {
        if (fallbackToTextPolish) {
          setIsTranscribing(true);
          try {
            await tryTextRefineFallback();
          } finally {
            setIsTranscribing(false);
          }
        }
        return;
      }

      const totalSamples = countSamples(allChunks);
      // Run full high-accuracy audio transcription on the entire session up to 3 minutes (2.88M samples);
      // only chunk ultra-long sessions to stay comfortably below upload payload ceilings.
      const tailOnlyWhisper =
        !fallbackToTextPolish &&
        providerMode === 'whisper' &&
        language !== 'kn-IN' &&
        committedChunkIdxRef.current > 0 &&
        totalSamples > 2880000;

      const targetChunks = tailOnlyWhisper
        ? allChunks.slice(committedChunkIdxRef.current)
        : allChunks;

      const stats = analyzeInt16Chunks(targetChunks);
      if (!targetChunks.length || !stats.hasSpeech) {
        if (liveInterimRef.current.trim()) {
          commitInterimPhrase(liveInterimRef.current);
        } else if (fallbackToTextPolish) {
          setIsTranscribing(true);
          try {
            await tryTextRefineFallback();
          } finally {
            setIsTranscribing(false);
          }
        }
        return;
      }

      const wavBlob = encodeInt16ChunksToWavBlob(targetChunks, 16000, { trimSilence: true });
      if (wavBlob.size < 2400) {
        if (liveInterimRef.current.trim()) {
          commitInterimPhrase(liveInterimRef.current);
        } else if (fallbackToTextPolish) {
          await tryTextRefineFallback();
        }
        return;
      }

      setIsTranscribing(true);
      try {
        const effectiveProvider =
          language === 'kn-IN' || providerMode === 'gemini' || !import.meta.env.DEV
            ? 'gemini'
            : providerMode;
        const res = await transcribeAudioChunk({
          blob: wavBlob,
          language,
          provider: effectiveProvider,
          quality: 'final',
          context: (liveHint || basePrefix).slice(-220),
          geminiApiKey,
        });
        const finalText = (res?.data?.text || '').trim();
        if (finalText) {
          if (!tailOnlyWhisper) {
            const combined = basePrefix ? `${basePrefix} ${finalText}` : finalText;
            setTranscript(combined);
            liveTranscriptRef.current = combined;
            lastPolishedLenRef.current = combined.length;
            setInterimText('');
            liveInterimRef.current = '';
          } else {
            const joined = liveTranscriptRef.current.trim()
              ? `${liveTranscriptRef.current.trim()} ${finalText}`
              : finalText;
            const refined = await refineTranscriptText({
              text: joined,
              language,
              geminiApiKey,
            }).catch(() => null);
            const finalMerged = (refined?.data?.text || '').trim() || joined;
            setTranscript(finalMerged);
            liveTranscriptRef.current = finalMerged;
            lastPolishedLenRef.current = finalMerged.length;
            setInterimText('');
            liveInterimRef.current = '';
          }
        } else if (fallbackToTextPolish && wsFallbackText) {
          await tryTextRefineFallback();
        } else if (liveInterimRef.current.trim()) {
          commitInterimPhrase(liveInterimRef.current);
        }
        setError(null);
      } catch (err) {
        if (fallbackToTextPolish && wsFallbackText) {
          await tryTextRefineFallback();
        } else if (liveInterimRef.current.trim()) {
          commitInterimPhrase(liveInterimRef.current);
        } else if (!liveTranscriptRef.current.trim()) {
          setError(err.message);
        }
      } finally {
        setIsTranscribing(false);
      }
    },
    [language, geminiApiKey, commitInterimPhrase]
  );

  // ── Shared 16kHz PCM AudioContext Recorder (Full Stream OR Passive Hybrid Backup) ──
  const openMicPcmPipeline = useCallback(
    async ({ enablePreviewPoll = true, quietOnError = false } = {}) => {
      if (!isAudioContextSupported) {
        if (!quietOnError) {
          setError('Microphone recording is not supported in this browser.');
        }
        return false;
      }

      try {
        let stream;
        const isSpeakerMode = captureMode === 'speaker';
        const audioOpts = {
          echoCancellation: !isSpeakerMode,
          noiseSuppression: !isSpeakerMode,
          autoGainControl: !isSpeakerMode,
          channelCount: 1,
        };

        try {
          const constraints = {
            audio:
              audioDeviceId && audioDeviceId !== 'default'
                ? { ...audioOpts, deviceId: { exact: audioDeviceId } }
                : audioOpts,
          };
          stream = await navigator.mediaDevices.getUserMedia(constraints);
        } catch (constraintErr) {
          if (
            audioDeviceId &&
            audioDeviceId !== 'default' &&
            constraintErr.name !== 'NotAllowedError'
          ) {
            stream = await navigator.mediaDevices.getUserMedia({ audio: audioOpts });
          } else {
            throw constraintErr;
          }
        }

        if (quietOnError && manualStopRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return false;
        }

        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        const audioCtx = new AudioCtx();
        if (audioCtx.state === 'suspended') {
          await audioCtx.resume();
        }

        const source = audioCtx.createMediaStreamSource(stream);
        const processor = audioCtx.createScriptProcessor(2048, 1, 1);
        const mutedGain = audioCtx.createGain();
        mutedGain.gain.value = 0;

        pcmChunksRef.current = [];
        committedChunkIdxRef.current = 0;
        previewEndChunkRef.current = 0;
        hpFilterStateRef.current = { prevIn: 0, prevOut: 0 };
        lastSpeechAtRef.current = Date.now();
        lastPreviewAtRef.current = 0;

        processor.onaudioprocess = (event) => {
          const input = event.inputBuffer.getChannelData(0);
          const int16 = downsampleTo16kInt16(
            input,
            audioCtx.sampleRate,
            hpFilterStateRef.current
          );
          if (int16.length > 0) {
            pcmChunksRef.current.push(int16);
            const rms = computeInt16Rms(int16);
            if (rms > 0.0018) {
              lastSpeechAtRef.current = Date.now();
            }
            const now = Date.now();
            if (now - lastLevelAtRef.current > 80) {
              lastLevelAtRef.current = now;
              setAudioLevel(Math.min(100, Math.round(rms * 540)));
            }
          }
        };

        source.connect(processor);
        processor.connect(mutedGain);
        mutedGain.connect(audioCtx.destination);

        mediaStreamRef.current = stream;
        audioCtxRef.current = audioCtx;
        sourceNodeRef.current = source;
        processorNodeRef.current = processor;
        gainNodeRef.current = mutedGain;

        if (enablePreviewPoll) {
          setIsListening(true);
          setError(null);
          startTimeRef.current = Date.now();
          stopTimer();
          timerRef.current = setInterval(() => {
            setDuration(Math.floor((Date.now() - startTimeRef.current) / 1000));
          }, 1000);

          stopStreamPoll();
          // Fast 450ms polling keeps live & speaker captions responsive while skipping silence
          streamIntervalRef.current = setInterval(() => {
            runPreviewTick();
          }, 450);
        }

        return true;
      } catch (err) {
        if (!quietOnError) {
          releasePcmPipeline();
          if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
            setError('Microphone permission denied. Please allow mic access in your browser.');
          } else {
            const detail = [err.name, err.message].filter(Boolean).join(': ');
            setError(detail || 'Could not access microphone.');
          }
          setIsListening(false);
        }
        return false;
      }
    },
    [
      captureMode,
      audioDeviceId,
      isAudioContextSupported,
      stopTimer,
      stopStreamPoll,
      releasePcmPipeline,
      runPreviewTick,
    ]
  );

  // ── Start 16kHz PCM AudioContext Streaming ─────────────────────────────────
  const startPcmAudioStream = useCallback(
    async (providerMode) => {
      activeProviderRef.current = providerMode;
      return openMicPcmPipeline({ enablePreviewPoll: true, quietOnError: false });
    },
    [openMicPcmPipeline]
  );

  // ── Instant Web Speech Live Streaming (with automatic PCM fallback) ────────
  const startWebSpeechStream = useCallback(() => {
    if (!BrowserSpeechRecognition) {
      return false;
    }

    manualStopRef.current = false;
    fatalWsErrorRef.current = false;
    fallbackActiveRef.current = false;
    const rec = new BrowserSpeechRecognition();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = language;
    rec.maxAlternatives = 3;

    rec.onstart = () => {
      setIsListening(true);
      setError(null);
      if (!startTimeRef.current) {
        startTimeRef.current = Date.now();
      }
      stopTimer();
      timerRef.current = setInterval(() => {
        setDuration(Math.floor((Date.now() - startTimeRef.current) / 1000));
      }, 1000);

      // Attach non-blocking 16kHz PCM recorder in parallel for live-gemini so Stop runs
      // true multimodal audio transcription on real voice instead of text-only Web Speech guesses.
      if (engine === 'live-gemini' && !audioCtxRef.current) {
        activeProviderRef.current = 'gemini';
        stopBgRecorderTimer();
        bgRecorderTimerRef.current = setTimeout(() => {
          bgRecorderTimerRef.current = null;
          if (!manualStopRef.current && !fallbackActiveRef.current) {
            openMicPcmPipeline({ enablePreviewPoll: false, quietOnError: true });
          }
        }, 120);
      }
    };

    rec.onresult = (event) => {
      let interim = '';
      let final = '';

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) {
          final += result[0].transcript;
          const alts = [];
          for (let a = 0; a < Math.min(3, result.length); a++) {
            const altText = (result[a]?.transcript || '').trim();
            if (altText && !alts.includes(altText)) alts.push(altText);
          }
          if (alts.length > 1) {
            alternativesRef.current.push(alts);
          }
        } else {
          interim += result[0].transcript;
        }
      }

      if (final) {
        setTranscript((prev) => {
          const next = prev + (prev ? ' ' : '') + final.trim();
          liveTranscriptRef.current = next;
          return next;
        });
        scheduleLivePolish();
      }
      setInterimText(interim);
      liveInterimRef.current = interim;
      if (!audioCtxRef.current) {
        setAudioLevel(interim || final ? 78 : 22);
      }
    };

    rec.onerror = (event) => {
      if (event.error === 'no-speech' && !manualStopRef.current) {
        return;
      }

      fatalWsErrorRef.current = true;
      stopTimer();
      stopLivePolishTimer();
      stopBgRecorderTimer();
      setIsListening(false);

      if (event.error === 'not-allowed' || event.error === 'permission-denied') {
        releasePcmPipeline();
        setError('Microphone permission denied. Please allow mic access in your browser.');
        return;
      }

      if (
        event.error !== 'aborted' &&
        isAudioContextSupported &&
        (event.error === 'network' ||
          event.error === 'service-not-allowed' ||
          event.error === 'audio-capture')
      ) {
        fallbackActiveRef.current = true;
        releasePcmPipeline();
        startPcmAudioStream(language === 'kn-IN' || engine === 'live-gemini' ? 'gemini' : 'whisper');
        return;
      }

      if (event.error !== 'aborted') {
        releasePcmPipeline();
        setError(`Speech recognition error: ${event.error}`);
      }
    };

    rec.onend = async () => {
      if (fallbackActiveRef.current || (audioCtxRef.current && !manualStopRef.current)) {
        if (!manualStopRef.current && !fatalWsErrorRef.current) {
          try {
            rec.start();
            return;
          } catch {
            return;
          }
        }
        return;
      }

      if (!manualStopRef.current && !fatalWsErrorRef.current) {
        try {
          rec.start();
          return;
        } catch {
          // fall through cleanly
        }
      }

      stopLivePolishTimer();
      recognitionRef.current = null;
      const pendingInterim = liveInterimRef.current.trim();
      if (pendingInterim) {
        commitInterimPhrase(pendingInterim);
      } else {
        setInterimText('');
        liveInterimRef.current = '';
      }
      setAudioLevel(0);
      setIsListening(false);
      stopTimer();

      const captured = liveTranscriptRef.current.trim();
      if (
        !handlingManualStopRef.current &&
        engine === 'live-gemini' &&
        captured &&
        manualStopRef.current &&
        captured.length > lastPolishedLenRef.current
      ) {
        setIsTranscribing(true);
        try {
          const res = await refineTranscriptText({
            text: captured,
            language,
            alternatives: alternativesRef.current,
            geminiApiKey,
          });
          const polished = (res?.data?.text || '').trim();
          if (polished) {
            setTranscript(polished);
            liveTranscriptRef.current = polished;
            lastPolishedLenRef.current = polished.length;
          }
        } catch {
          // Keep raw live transcript cleanly if Gemini polish fails
        } finally {
          setIsTranscribing(false);
        }
      }
    };

    try {
      startTimeRef.current = Date.now();
      recognitionRef.current = rec;
      rec.start();
      return true;
    } catch {
      return false;
    }
  }, [
    language,
    engine,
    geminiApiKey,
    isAudioContextSupported,
    stopTimer,
    stopLivePolishTimer,
    stopBgRecorderTimer,
    releasePcmPipeline,
    scheduleLivePolish,
    openMicPcmPipeline,
    startPcmAudioStream,
    commitInterimPhrase,
  ]);

  // ── Start Listening ─────────────────────────────────────────────────────────
  const startListening = useCallback(async () => {
    setError(null);
    setDuration(0);
    startTimeRef.current = null;
    manualStopRef.current = false;
    handlingManualStopRef.current = false;
    pcmChunksRef.current = [];
    committedChunkIdxRef.current = 0;
    previewEndChunkRef.current = 0;
    baseTranscriptRef.current = liveTranscriptRef.current;
    lastPolishedLenRef.current = liveTranscriptRef.current.trim().length;
    alternativesRef.current = [];
    stopLivePolishTimer();
    stopBgRecorderTimer();

    if (captureMode === 'speaker') {
      const provider =
        language === 'kn-IN' || engine === 'gemini' || engine === 'live-gemini'
          ? 'gemini'
          : 'whisper';
      await startPcmAudioStream(provider);
      return;
    }

    if (engine === 'live-gemini' || engine === 'webspeech') {
      if (BrowserSpeechRecognition && startWebSpeechStream()) {
        return;
      }
      await startPcmAudioStream(language === 'kn-IN' || engine === 'live-gemini' ? 'gemini' : 'whisper');
      return;
    }

    await startPcmAudioStream(language === 'kn-IN' || engine === 'gemini' ? 'gemini' : 'whisper');
  }, [captureMode, engine, language, stopLivePolishTimer, stopBgRecorderTimer, startWebSpeechStream, startPcmAudioStream]);

  // ── Stop Listening ──────────────────────────────────────────────────────────
  const stopListening = useCallback(async () => {
    manualStopRef.current = true;
    handlingManualStopRef.current = true;
    stopLivePolishTimer();
    stopBgRecorderTimer();

    const hadWebSpeech = Boolean(recognitionRef.current);
    const hadPcmAudio = Boolean(audioCtxRef.current || pcmChunksRef.current.length > 0);
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore if already stopped
    }

    try {
      if (hadPcmAudio) {
        stopTimer();
        setIsListening(false);
        releasePcmPipeline();

        // Flush any remaining interim before computing live hint
        const trailingInterim = liveInterimRef.current.trim();
        if (trailingInterim) {
          commitInterimPhrase(trailingInterim);
        }

        const basePrefix = baseTranscriptRef.current.trim();
        const fullLive = liveTranscriptRef.current.trim();
        const turnHint =
          basePrefix && fullLive.startsWith(basePrefix)
            ? fullLive.slice(basePrefix.length).trim()
            : fullLive;

        await runFinalPcmPass(activeProviderRef.current, {
          liveHint: turnHint,
          fallbackToTextPolish: hadWebSpeech && engine === 'live-gemini',
        });
      } else if (
        !BrowserSpeechRecognition ||
        engine === 'whisper' ||
        engine === 'gemini' ||
        captureMode === 'speaker'
      ) {
        setIsListening(false);
        stopTimer();
      } else if (hadWebSpeech && engine === 'live-gemini') {
        const trailing = liveInterimRef.current.trim();
        if (trailing) {
          commitInterimPhrase(trailing);
        }
        setIsListening(false);
        stopTimer();
        const captured = liveTranscriptRef.current.trim();
        if (captured && captured.length > lastPolishedLenRef.current) {
          setIsTranscribing(true);
          try {
            const res = await refineTranscriptText({
              text: captured,
              language,
              alternatives: alternativesRef.current,
              geminiApiKey,
            });
            const polished = (res?.data?.text || '').trim();
            if (polished) {
              setTranscript(polished);
              liveTranscriptRef.current = polished;
              lastPolishedLenRef.current = polished.length;
            }
          } catch {
            // Keep raw live transcript cleanly if polish fails
          } finally {
            setIsTranscribing(false);
          }
        }
      }
    } catch {
      // handled inside helpers
    }
  }, [
    engine,
    captureMode,
    language,
    geminiApiKey,
    stopTimer,
    stopLivePolishTimer,
    stopBgRecorderTimer,
    releasePcmPipeline,
    commitInterimPhrase,
    runFinalPcmPass,
  ]);

  // ── Transcribe Uploaded Recorded Audio File ────────────────────────────────
  const transcribeAudioFile = useCallback(
    async (file) => {
      if (!file) return;

      const mediaCheck = validateUploadMediaFile(file);
      if (!mediaCheck.valid) {
        setError(mediaCheck.error);
        return;
      }

      setError(null);
      setIsTranscribing(true);

      try {
        // Upload standard audio files (<= 14 MB) immediately without slow client WAV decoding;
        // only normalize video containers or huge raw files to strip video/shrink payload.
        const shouldNormalizeClient =
          mediaCheck.isVideo || file.size > 14 * 1024 * 1024;
        const normalized = shouldNormalizeClient
          ? await normalizeAudioFileTo16kWav(file)
          : null;
        const uploadBlob = normalized?.blob || file;

        // Probe file metadata in parallel so upload starts immediately with 0 ms delay.
        const durationPromise =
          normalized?.durationSeconds > 0
            ? Promise.resolve(normalized.durationSeconds)
            : getAudioFileDuration(file);

        const [res, audioSecs] = await Promise.all([
          transcribeAudioChunk({
            blob: uploadBlob,
            language,
            provider:
              language === 'kn-IN' || engine === 'gemini' || engine === 'live-gemini'
                ? 'gemini'
                : 'whisper',
            quality: 'final',
            geminiApiKey,
          }),
          durationPromise,
        ]);

        const text = (res?.data?.text || '').trim();
        if (!text) {
          setError('No intelligible speech detected in the uploaded audio file.');
          return;
        }

        const next = liveTranscriptRef.current.trim()
          ? `${liveTranscriptRef.current.trim()} ${text}`
          : text;
        setTranscript(next);
        liveTranscriptRef.current = next;
        lastPolishedLenRef.current = next.length;
        setInterimText('');
        liveInterimRef.current = '';
        if (audioSecs > 0) {
          setDuration((prev) => prev + audioSecs);
        }
      } catch (err) {
        setError(err.message || 'Failed to transcribe uploaded audio.');
      } finally {
        setIsTranscribing(false);
      }
    },
    [language, engine, geminiApiKey]
  );

  const resetTranscript = useCallback(() => {
    stopLivePolishTimer();
    setTranscript('');
    liveTranscriptRef.current = '';
    baseTranscriptRef.current = '';
    lastPolishedLenRef.current = 0;
    alternativesRef.current = [];
    setInterimText('');
    liveInterimRef.current = '';
    setDuration(0);
    setError(null);
    pcmChunksRef.current = [];
    committedChunkIdxRef.current = 0;
    previewEndChunkRef.current = 0;
    handlingManualStopRef.current = false;
  }, [stopLivePolishTimer]);

  return {
    isSupported,
    isListening,
    isTranscribing,
    transcript,
    setTranscript,
    interimText,
    language,
    setLanguage,
    engine,
    setEngine,
    captureMode,
    setCaptureMode,
    error,
    duration,
    audioLevel,
    startListening,
    stopListening,
    transcribeAudioFile,
    resetTranscript,
  };
}

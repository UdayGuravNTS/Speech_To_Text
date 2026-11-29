"""
Speech-to-Text (STT) and Text-to-Speech (TTS) service integrations.

Supports:
  1. Self-hosted open-source Whisper via `faster-whisper` (multilingual Hindi/English/Hinglish)
  2. Google Gemini API fallback (configurable via GEMINI_API_KEY & GEMINI_MODEL)
  3. Open-source neural Text-to-Speech via `edge-tts` with `gTTS` fallback
"""
import asyncio
import base64
from collections import OrderedDict
import io
import json
import mimetypes
import os
import queue
import tempfile
import threading
import urllib.error
import urllib.request
import wave

import numpy as np
from decouple import config

# Lazy singletons for self-hosted Whisper models (preview='tiny', final='base')
_whisper_lock = threading.Lock()
_whisper_models = {}

DEFAULT_STT_PROVIDER = config('STT_PROVIDER', default='whisper')
DISABLE_LOCAL_WHISPER = config('DISABLE_LOCAL_WHISPER', default=False, cast=bool)
WHISPER_MODEL_SIZE = config('WHISPER_MODEL_SIZE', default='small')
WHISPER_PREVIEW_MODEL_SIZE = config('WHISPER_PREVIEW_MODEL_SIZE', default='tiny')
WHISPER_COMPUTE_TYPE = config('WHISPER_COMPUTE_TYPE', default='int8')
GEMINI_MODEL = config('GEMINI_MODEL', default='gemini-3.5-transcribe')
GEMINI_FALLBACK_MODELS = [
    'gemini-3.5-flash-lite',
    'gemini-flash-latest',
    'gemini-3.7-flash',
    'gemini-3.8-flash',
    'gemini-3.6-flash',
]
SERVER_GEMINI_API_KEY = config('GEMINI_API_KEY', default='')

TTS_VOICES = {
    'kn-IN': 'kn-IN-SapnaNeural',
    'hi-IN': 'hi-IN-SwaraNeural',
    'en-US': 'en-US-AriaNeural',
    'en-IN': 'en-IN-NeerjaNeural',
}

GTTS_LANGS = {
    'kn-IN': 'kn',
    'hi-IN': 'hi',
    'en-US': 'en',
    'en-IN': 'en',
}


def get_stt_capabilities():
    """Return non-sensitive capability metadata for the frontend."""
    whisper_available = False
    try:
        import faster_whisper  # noqa: F401
        whisper_available = True
    except ImportError:
        pass

    tts_available = False
    try:
        import edge_tts  # noqa: F401
        tts_available = True
    except ImportError:
        try:
            import gtts  # noqa: F401
            tts_available = True
        except ImportError:
            pass

    return {
        'default_provider': DEFAULT_STT_PROVIDER,
        'whisper_available': False if DISABLE_LOCAL_WHISPER else whisper_available,
        'whisper_disabled': DISABLE_LOCAL_WHISPER,
        'whisper_model': WHISPER_MODEL_SIZE,
        'gemini_configured': bool(SERVER_GEMINI_API_KEY),
        'gemini_model': GEMINI_MODEL,
        'tts_available': tts_available,
    }


def _get_whisper_model(model_size=WHISPER_MODEL_SIZE):
    """Thread-safe lazy loader for self-hosted Faster-Whisper models."""
    from faster_whisper import WhisperModel

    threads = min(8, os.cpu_count() or 4)
    with _whisper_lock:
        if model_size not in _whisper_models:
            _whisper_models[model_size] = WhisperModel(
                model_size,
                device='cpu',
                compute_type=WHISPER_COMPUTE_TYPE,
                cpu_threads=threads,
            )
        return _whisper_models[model_size]


def prewarm_whisper_models():
    """Load preview and final Whisper models into RAM in background on boot."""
    for sz in {WHISPER_PREVIEW_MODEL_SIZE, WHISPER_MODEL_SIZE}:
        try:
            _get_whisper_model(sz)
        except Exception:
            pass


def _decode_16k_wav_in_memory(audio_bytes):
    """
    Fast path: decode 16kHz mono 16-bit PCM WAV directly to float32 numpy array
    with zero disk I/O or container decoding overhead. Returns None otherwise.
    """
    if not audio_bytes.startswith(b'RIFF'):
        return None
    try:
        with wave.open(io.BytesIO(audio_bytes), 'rb') as wf:
            if (
                wf.getnchannels() == 1
                and wf.getsampwidth() == 2
                and wf.getframerate() == 16000
            ):
                raw_pcm = wf.readframes(wf.getnframes())
                if not raw_pcm:
                    return np.zeros(0, dtype=np.float32)
                return np.frombuffer(raw_pcm, dtype=np.int16).astype(np.float32) / 32768.0
    except Exception:
        return None
    return None


def _map_whisper_language(lang_code):
    """Map UI language codes to Whisper language hints."""
    if lang_code == 'kn-IN':
        return 'kn'
    if lang_code == 'hi-IN':
        return 'hi'
    if lang_code in ('en-US', 'en-IN'):
        return 'en'
    return None


def transcribe_with_faster_whisper(
    audio_bytes,
    filename='audio.webm',
    language='kn-IN',
    quality='final',
    context='',
):
    """Transcribe uploaded audio bytes using the self-hosted Faster-Whisper model."""
    is_preview = quality == 'preview'
    model_size = WHISPER_PREVIEW_MODEL_SIZE if is_preview else WHISPER_MODEL_SIZE
    model = _get_whisper_model(model_size)
    lang_hint = _map_whisper_language(language)

    prompt_map = {
        'kn-IN': 'ನಮಸ್ಕಾರ, ಇದು ಸ್ಪಷ್ಟವಾದ ಕನ್ನಡ ಸಂಭಾಷಣೆಯಾಗಿದೆ.',
        'hi-IN': 'नमस्ते, यह हिंदी भाषा में स्पष्ट बातचीत है।',
        'en-US': 'Clear English speech with accurate punctuation, technical terms, and capitalization.',
    }
    base_prompt = prompt_map.get(language, '')
    clean_ctx = (context or '').strip()[-120:]
    combined_prompt = f'{base_prompt} {clean_ctx}'.strip() if (base_prompt or clean_ctx) else None

    audio_input = _decode_16k_wav_in_memory(audio_bytes)
    temp_path = None

    try:
        if audio_input is not None:
            rms = float(np.sqrt(np.mean(audio_input ** 2))) if audio_input.size else 0.0
            min_rms = 0.0012 if is_preview else 0.0005
            if audio_input.size < 800 or rms < min_rms:
                return {
                    'text': '',
                    'detected_language': lang_hint or language,
                    'provider': 'whisper',
                }
            if rms < 0.08:
                boost = min(12.0 if is_preview else 14.0, 0.13 / max(rms, 0.0005))
                audio_input = np.clip(audio_input * boost, -0.98, 0.98)
            source = audio_input
        else:
            suffix = os.path.splitext(filename)[1] or '.webm'
            with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
                tmp.write(audio_bytes)
                temp_path = tmp.name
            source = temp_path

        segments, info = model.transcribe(
            source,
            language=lang_hint,
            initial_prompt=combined_prompt,
            vad_filter=True,
            vad_parameters={
                'threshold': 0.25 if is_preview else 0.16,
                'min_silence_duration_ms': 220 if is_preview else 350,
                'speech_pad_ms': 180 if is_preview else 320,
            },
            beam_size=1 if is_preview else 4,
            best_of=1 if is_preview else 2,
            temperature=0.0,
            condition_on_previous_text=False,
            compression_ratio_threshold=2.4,
            log_prob_threshold=-1.2,
            no_speech_threshold=0.8,
            repetition_penalty=1.05,
        )
        text = ' '.join(seg.text.strip() for seg in segments if seg.text.strip()).strip()

        # Fallback retry for final audio: retry without VAD keeping chosen language first (en/hi),
        # or auto-detect if language was kn or retry still returned empty.
        if not text and not is_preview:
            retry_langs = [lang_hint, None] if lang_hint in ('en', 'hi') else [None]
            for retry_lang in retry_langs:
                segments, info = model.transcribe(
                    source,
                    language=retry_lang,
                    initial_prompt=combined_prompt if retry_lang else None,
                    vad_filter=False,
                    beam_size=4,
                    best_of=2,
                    temperature=0.0,
                    condition_on_previous_text=False,
                    compression_ratio_threshold=2.4,
                    log_prob_threshold=-1.3,
                    no_speech_threshold=0.88,
                    repetition_penalty=1.05,
                )
                text = ' '.join(seg.text.strip() for seg in segments if seg.text.strip()).strip()
                if text:
                    break

        return {
            'text': text,
            'detected_language': getattr(info, 'language', lang_hint or language),
            'provider': 'whisper',
        }
    except Exception as exc:
        err_name = type(exc).__name__.lower()
        err_mod = (getattr(type(exc), '__module__', '') or '').lower()
        err_msg = str(exc).lower()
        if (
            err_mod.startswith('av')
            or 'invaliddata' in err_name
            or 'invalid data' in err_msg
            or 'errno' in err_msg
            or 'decode' in err_msg
            or 'moov atom' in err_msg
            or 'could not find codec' in err_msg
            or 'end of file' in err_msg
        ):
            raise ValueError(
                'Could not read audio stream from this file. Please upload a valid audio or video recording (MP3, WAV, M4A, OGG, WebM, or MP4).'
            ) from exc
        raise
    finally:
        if temp_path and os.path.exists(temp_path):
            try:
                os.remove(temp_path)
            except OSError:
                pass


_NON_MEDIA_EXTENSIONS = {
    '.pdf', '.txt', '.md', '.csv', '.json', '.xml', '.html', '.htm',
    '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.rtf',
    '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg', '.ico',
    '.zip', '.rar', '.7z', '.tar', '.gz', '.exe', '.dll', '.py', '.js', '.jsx', '.css',
}


def validate_audio_bytes(audio_bytes, filename='', declared_mime=''):
    """Reject non-audio/document uploads upfront before sending to Gemini or Whisper."""
    if not audio_bytes or len(audio_bytes) < 16:
        raise ValueError('Uploaded audio file is empty or too short.')

    head = audio_bytes[:32]
    stripped = head.lstrip()
    ext = os.path.splitext(filename or '')[1].lower()
    mime = (declared_mime or '').split(';')[0].strip().lower()

    # Detect non-media binary signatures immediately regardless of filename extension
    if head.startswith(b'%PDF-') or mime == 'application/pdf':
        raise ValueError(
            'Unsupported file format (.pdf). Please upload an audio or video recording (MP3, WAV, M4A, OGG, WebM, or MP4).'
        )

    is_known_audio_header = (
        (head.startswith(b'RIFF') and head[8:12] == b'WAVE')
        or head.startswith(b'ID3')
        or (len(head) >= 2 and head[0] == 0xFF and (head[1] & 0xE0) == 0xE0)
        or head.startswith(b'OggS')
        or head.startswith(b'fLaC')
        or (len(head) >= 8 and head[4:8] == b'ftyp')
        or head.startswith(b'\x1a\x45\xdf\xa3')
    )
    if is_known_audio_header:
        return

    is_disallowed_magic = (
        head.startswith(b'\x89PNG\r\n\x1a\n')
        or head.startswith(b'\xff\xd8\xff')
        or head.startswith((b'GIF87a', b'GIF89a'))
        or head.startswith(b'PK\x03\x04')
        or head.startswith(b'Rar!')
        or head.startswith(b'MZ')
        or head.startswith(b'\x7fELF')
        or stripped.startswith((b'<!DOCTYPE', b'<!doctype', b'<html', b'<HTML', b'<svg', b'<?xml'))
    )
    if is_disallowed_magic or ext in _NON_MEDIA_EXTENSIONS or mime.startswith(('image/', 'text/')):
        label = f' ({ext})' if ext else ''
        raise ValueError(
            f'Unsupported file format{label}. Please upload an audio or video recording (MP3, WAV, M4A, OGG, WebM, or MP4).'
        )


def _sniff_audio_mime(audio_bytes, filename='', declared_mime=''):
    """Determine accurate audio MIME type from magic header bytes, filename, and HTTP content type."""
    head = audio_bytes[:16] if audio_bytes else b''
    if head.startswith(b'RIFF') and head[8:12] == b'WAVE':
        return 'audio/wav'
    if head.startswith(b'ID3') or (
        len(head) >= 2 and head[0] == 0xFF and (head[1] & 0xE0) == 0xE0
    ):
        return 'audio/mpeg'
    if head.startswith(b'OggS'):
        return 'audio/ogg'
    if head.startswith(b'fLaC'):
        return 'audio/flac'
    if len(head) >= 8 and head[4:8] == b'ftyp':
        return 'audio/mp4'
    if head.startswith(b'\x1a\x45\xdf\xa3'):
        return 'audio/webm'

    raw_mime = (declared_mime or '').split(';')[0].strip().lower()
    if not raw_mime or raw_mime == 'application/octet-stream':
        guessed, _ = mimetypes.guess_type(filename or '')
        raw_mime = (guessed or '').lower()

    mime_aliases = {
        'audio/mp3': 'audio/mpeg',
        'audio/x-wav': 'audio/wav',
        'audio/wave': 'audio/wav',
        'audio/x-m4a': 'audio/mp4',
        'audio/m4a': 'audio/mp4',
        'video/mp4': 'audio/mp4',
        'video/webm': 'audio/webm',
        'audio/aac': 'audio/aac',
    }
    return mime_aliases.get(raw_mime, raw_mime) or 'audio/webm'


def transcribe_with_gemini(
    audio_bytes,
    mime_type='audio/webm',
    language='kn-IN',
    quality='final',
    filename='',
    context='',
    api_key_override='',
):
    """Transcribe uploaded audio bytes using the Gemini REST API."""
    api_key = (api_key_override or SERVER_GEMINI_API_KEY or '').strip()
    if not api_key:
        raise ValueError(
            'GEMINI_API_KEY is not configured. Add it to backend/.env or Settings.'
        )

    lang_instruction = {
        'kn-IN': (
            'Kannada (standard Kannada Unicode script ಕನ್ನಡ ಲಿಪಿ), or verbatim in English if the speaker speaks English '
            '— transcribe every spoken word and mixed technical term accurately with proper punctuation'
        ),
        'hi-IN': (
            'Hindi (Devanagari script, preserving any spoken English technical words naturally) '
            'with accurate punctuation'
        ),
        'en-US': (
            'English (accurately recognizing Indian English accents, natural conversational phrasing, and technical terms) '
            'with proper punctuation and capitalization'
        ),
    }.get(language, 'the spoken language')

    clean_ctx = (context or '').strip()[-220:]
    ctx_note = f' Live context hint from speaker: "{clean_ctx}".' if clean_ctx else ''

    prompt = (
        f'Listen carefully to the entire audio and transcribe all spoken speech verbatim in {lang_instruction}. '
        'Transcribe everything spoken accurately from start to finish without skipping short words. '
        'Preserve English technical terms, names, or phrases accurately as spoken. '
        'Do not translate, summarize, or add commentary.'
        f'{ctx_note} '
        'Only return an empty string if there is literally no human voice anywhere in the audio.'
    )

    clean_mime = _sniff_audio_mime(audio_bytes, filename=filename, declared_mime=mime_type)
    if len(audio_bytes) > 18 * 1024 * 1024:
        raise ValueError('Audio exceeds Gemini inline upload size; falling back to local Whisper.')

    payload = {
        'contents': [
            {
                'parts': [
                    {'text': prompt},
                    {
                        'inline_data': {
                            'mime_type': clean_mime,
                            'data': base64.b64encode(audio_bytes).decode('ascii'),
                        }
                    },
                ]
            }
        ],
        'generationConfig': {
            'temperature': 0.0,
        },
    }

    candidate_models = []
    ordered = (
        ['gemini-3.5-flash-lite', 'gemini-flash-latest', 'gemini-3.7-flash', GEMINI_MODEL]
        if quality == 'preview'
        else [GEMINI_MODEL, *GEMINI_FALLBACK_MODELS]
    )
    for mdl in ordered:
        if mdl and mdl not in candidate_models:
            candidate_models.append(mdl)

    text = ''
    last_error = None
    for mdl in candidate_models:
        url = (
            f'https://generativelanguage.googleapis.com/v1beta/models/'
            f'{mdl}:generateContent?key={api_key}'
        )
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode('utf-8'),
            headers={'Content-Type': 'application/json'},
            method='POST',
        )
        try:
            req_timeout = 9 if quality == 'preview' else 25
            with urllib.request.urlopen(req, timeout=req_timeout) as resp:
                raw = json.loads(resp.read().decode('utf-8'))
            candidates = raw.get('candidates') or []
            parts = candidates[0].get('content', {}).get('parts', []) if candidates else []
            candidate_text = ' '.join(p.get('text', '').strip() for p in parts if p.get('text')).strip()
            if candidate_text:
                text = candidate_text
                break
        except urllib.error.HTTPError as exc:
            err_body = exc.read().decode('utf-8', errors='replace')
            last_error = RuntimeError(f'Gemini API error ({exc.code}): {err_body}')
            # Retry next model on 404 (deprecated), 429 (per-model quota), or 503 (temporary load)
            if exc.code in (404, 429, 503):
                continue
            raise last_error from exc
        except (urllib.error.URLError, TimeoutError) as exc:
            last_error = RuntimeError(f'Gemini connection error: {exc}')
            continue
    else:
        if not text and last_error is not None:
            raise last_error

    return {
        'text': text,
        'detected_language': language,
        'provider': 'gemini',
    }


def refine_text_with_gemini(
    raw_text,
    language='kn-IN',
    alternatives=None,
    api_key_override='',
):
    """
    Polish live speech-to-text output using Gemini with top acoustic alternatives
    to resolve Kannada/Hindi/English homophones, spelling, and punctuation.
    """
    api_key = (api_key_override or SERVER_GEMINI_API_KEY or '').strip()
    if not api_key:
        return {'text': raw_text, 'provider': 'webspeech'}

    lang_hint = {
        'kn-IN': 'Kannada (Kannada script)',
        'hi-IN': 'Hindi (Devanagari)',
        'en-US': 'English',
    }.get(language, 'the original language')

    alt_block = ''
    if alternatives:
        formatted = []
        for idx, alts in enumerate(alternatives[-12:], 1):
            if isinstance(alts, list) and len(alts) > 1:
                formatted.append(f'Segment {idx}: ' + ' | '.join(str(a) for a in alts[:3]))
        if formatted:
            alt_block = '\n\nAcoustic hypotheses per segment:\n' + '\n'.join(formatted)

    extra_rule = (
        'Ensure natural Kannada Unicode script (ಕನ್ನಡ ಲಿಪಿ), fix split compound words, '
        'missing ottakshara conjuncts or vowel signs, and convert any Romanized Kannada words into Kannada script. '
        if language == 'kn-IN'
        else ''
    )

    prompt = (
        f'You are correcting live speech recognition output in {lang_hint}. '
        'Fix punctuation, capitalization, and obvious phonetic/homophone speech recognition errors '
        '(selecting the most sensible phrase if alternative acoustic hypotheses are given). '
        f'{extra_rule}'
        'Keep every original spoken word intact without translating or adding commentary. '
        'Return only the final corrected transcript text.\n\n'
        f'Primary Transcript:\n{raw_text}{alt_block}'
    )

    payload = {
        'contents': [{'parts': [{'text': prompt}]}],
        'generationConfig': {'temperature': 0.0},
    }
    candidate_models = ['gemini-3.5-flash-lite', 'gemini-flash-latest', 'gemini-3.8-flash']

    for mdl in candidate_models:
        url = (
            f'https://generativelanguage.googleapis.com/v1beta/models/'
            f'{mdl}:generateContent?key={api_key}'
        )
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode('utf-8'),
            headers={'Content-Type': 'application/json'},
            method='POST',
        )
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                raw = json.loads(resp.read().decode('utf-8'))
            candidates = raw.get('candidates') or []
            parts = candidates[0].get('content', {}).get('parts', []) if candidates else []
            cleaned = ' '.join(p.get('text', '').strip() for p in parts if p.get('text')).strip()
            if cleaned:
                return {'text': cleaned, 'provider': 'gemini-polish'}
        except Exception:
            continue

    return {'text': raw_text, 'provider': 'webspeech'}


# Thread-safe LRU cache for synthesized TTS MP3 audio (0ms instant replay & prefetch hits)
_TTS_CACHE_MAX = 40
_TTS_CACHE = OrderedDict()
_tts_cache_lock = threading.Lock()


def get_cached_speech(text, language='kn-IN'):
    """Return cached MP3 bytes for (language, text) if present, updating LRU order."""
    key = (language, text)
    with _tts_cache_lock:
        data = _TTS_CACHE.get(key)
        if data is not None:
            _TTS_CACHE.move_to_end(key)
        return data


def _store_cached_speech(text, language, audio_bytes):
    if not audio_bytes or len(audio_bytes) > 2 * 1024 * 1024:
        return
    key = (language, text)
    with _tts_cache_lock:
        _TTS_CACHE[key] = audio_bytes
        _TTS_CACHE.move_to_end(key)
        while len(_TTS_CACHE) > _TTS_CACHE_MAX:
            _TTS_CACHE.popitem(last=False)


async def _edge_tts_stream_to_queue(text, voice, chunk_queue):
    import edge_tts

    communicate = edge_tts.Communicate(
        text,
        voice,
        connect_timeout=4,
        receive_timeout=15,
    )
    async for chunk in communicate.stream():
        if chunk.get('type') == 'audio' and chunk.get('data'):
            chunk_queue.put(('data', chunk['data']))


def _gtts_bytes(text, language):
    from gtts import gTTS

    gtts_lang = GTTS_LANGS.get(language, 'en')
    buf = io.BytesIO()
    tts = gTTS(text=text, lang=gtts_lang)
    tts.write_to_fp(buf)
    return buf.getvalue()


def stream_speech_chunks(text, language='kn-IN'):
    """
    Generator yielding MP3 audio chunks immediately as edge-tts produces them,
    serving from RAM cache on repeat/prefetched requests and falling back to gTTS if needed.
    """
    cached = get_cached_speech(text, language)
    if cached:
        yield cached
        return

    voice = TTS_VOICES.get(language, 'kn-IN-SapnaNeural')
    chunk_queue = queue.Queue()

    def _runner():
        try:
            asyncio.run(_edge_tts_stream_to_queue(text, voice, chunk_queue))
            chunk_queue.put(('done', None))
        except Exception as exc:
            chunk_queue.put(('error', exc))

    threading.Thread(target=_runner, name='edge-tts-stream', daemon=True).start()

    collected = []
    yielded_any = False

    while True:
        kind, payload = chunk_queue.get()
        if kind == 'data':
            yielded_any = True
            collected.append(payload)
            yield payload
        elif kind == 'done':
            break
        elif kind == 'error':
            break

    if yielded_any:
        _store_cached_speech(text, language, b''.join(collected))
        return

    # Fallback to gTTS if edge-tts yielded no audio
    fallback_bytes = _gtts_bytes(text, language)
    if fallback_bytes:
        _store_cached_speech(text, language, fallback_bytes)
        yield fallback_bytes

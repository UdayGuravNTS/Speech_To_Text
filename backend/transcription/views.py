"""
Function-based API views for Transcription CRUD, Speech-to-Text, and Text-to-Speech.

No DRF serializers — request parsing, validation, and JSON responses are handled manually.
Decorators used:
  @require_http_methods  — restricts allowed HTTP verbs
  @csrf_exempt           — allows cross-origin requests from the React dev server
"""
import json

from django.http import HttpResponse, JsonResponse, StreamingHttpResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods
from django.db.models import Q, Sum, Avg

from .models import Transcription
from .services import (
    DEFAULT_STT_PROVIDER,
    get_cached_speech,
    get_stt_capabilities,
    refine_text_with_gemini,
    stream_speech_chunks,
    transcribe_with_faster_whisper,
    transcribe_with_gemini,
    validate_audio_bytes,
)


# ── Helpers ───────────────────────────────────────────────────────────────────

def _parse_body(request):
    """Safely parse JSON request body; return dict or raise ValueError."""
    try:
        return json.loads(request.body)
    except (json.JSONDecodeError, ValueError) as exc:
        raise ValueError(f"Invalid JSON: {exc}") from exc


def _error(message, status=400):
    return JsonResponse({'success': False, 'error': message}, status=status)


def _success(data=None, message='', status=200):
    payload = {'success': True}
    if message:
        payload['message'] = message
    if data is not None:
        payload['data'] = data
    return JsonResponse(payload, status=status)


# ── List & Create  →  /api/transcriptions/ ───────────────────────────────────

@csrf_exempt
@require_http_methods(['GET', 'POST'])
def transcription_list_create(request):
    """
    GET  — return all transcriptions (optionally filtered by ?q=<query>).
    POST — create a new transcription.
    """
    if request.method == 'GET':
        query = request.GET.get('q', '').strip()

        if query:
            qs = Transcription.objects.filter(
                Q(text__icontains=query) | Q(title__icontains=query)
            )
        else:
            qs = Transcription.objects.all()

        return _success(data=[t.to_dict() for t in qs])

    try:
        body = _parse_body(request)
    except ValueError as exc:
        return _error(str(exc))

    text = body.get('text', '').strip()
    if not text:
        return _error("'text' field is required and cannot be empty.")

    title = body.get('title', '').strip()
    language = body.get('language', 'en-US').strip()
    duration = body.get('duration', 0.0)

    try:
        duration = float(duration)
        if duration < 0:
            duration = 0.0
    except (TypeError, ValueError):
        duration = 0.0

    transcription = Transcription.objects.create(
        title=title,
        text=text,
        language=language,
        duration=duration,
    )

    return _success(data=transcription.to_dict(), message='Transcription saved.', status=201)


# ── Retrieve, Update, Delete  →  /api/transcriptions/<id>/ ───────────────────

@csrf_exempt
@require_http_methods(['GET', 'PUT', 'DELETE'])
def transcription_detail(request, pk):
    """
    GET    — retrieve a single transcription.
    PUT    — update text / title / language of a transcription.
    DELETE — delete a transcription.
    """
    try:
        transcription = Transcription.objects.get(pk=pk)
    except Transcription.DoesNotExist:
        return _error(f"Transcription with id={pk} not found.", status=404)

    if request.method == 'GET':
        return _success(data=transcription.to_dict())

    if request.method == 'PUT':
        try:
            body = _parse_body(request)
        except ValueError as exc:
            return _error(str(exc))

        text = body.get('text', '').strip()
        if not text:
            return _error("'text' field cannot be empty.")

        transcription.text = text
        transcription.title = body.get('title', transcription.title).strip()
        transcription.language = body.get('language', transcription.language).strip()
        transcription.save()

        return _success(data=transcription.to_dict(), message='Transcription updated.')

    if request.method == 'DELETE':
        transcription.delete()
        return _success(message=f'Transcription {pk} deleted.')


# ── Stats  →  /api/transcriptions/stats/ ─────────────────────────────────────

@csrf_exempt
@require_http_methods(['GET'])
def transcription_stats(request):
    """Return aggregate statistics about all saved transcriptions."""
    total = Transcription.objects.count()
    agg = Transcription.objects.aggregate(
        total_duration=Sum('duration'),
        avg_duration=Avg('duration'),
    )

    return _success(data={
        'total_count': total,
        'total_duration_seconds': round(agg['total_duration'] or 0, 2),
        'avg_duration_seconds': round(agg['avg_duration'] or 0, 2),
    })


# ── Speech-to-Text Config & Transcription  →  /api/stt/* ─────────────────────

@csrf_exempt
@require_http_methods(['GET'])
def stt_config(request):
    """Return active STT/TTS engine capabilities."""
    return _success(data=get_stt_capabilities())


@csrf_exempt
@require_http_methods(['POST'])
def stt_transcribe_audio(request):
    """
    POST — transcribe uploaded microphone audio using self-hosted Faster-Whisper
           or Gemini API (based on `provider` form field or STT_PROVIDER env var).
    """
    audio_file = request.FILES.get('audio')
    if not audio_file:
        return _error("Missing 'audio' file upload.")

    language = request.POST.get('language', 'kn-IN').strip()
    provider = request.POST.get('provider', DEFAULT_STT_PROVIDER).strip().lower()
    quality = request.POST.get('quality', 'final').strip().lower()
    context = request.POST.get('context', '').strip()
    api_key_override = request.headers.get('X-Gemini-Api-Key', '').strip()

    audio_bytes = audio_file.read()
    if not audio_bytes:
        return _error('Uploaded audio file is empty.')

    try:
        validate_audio_bytes(
            audio_bytes=audio_bytes,
            filename=audio_file.name or '',
            declared_mime=audio_file.content_type or '',
        )
        caps = get_stt_capabilities()
        gemini_ready = bool(api_key_override or caps.get('gemini_configured'))
        whisper_disabled = bool(caps.get('whisper_disabled'))
        use_gemini = (
            provider == 'gemini'
            or (language == 'kn-IN' and gemini_ready)
            or (whisper_disabled and gemini_ready)
        )

        if use_gemini:
            result = None
            try:
                result = transcribe_with_gemini(
                    audio_bytes=audio_bytes,
                    mime_type=audio_file.content_type or 'audio/webm',
                    language=language,
                    quality=quality,
                    filename=audio_file.name or '',
                    context=context,
                    api_key_override=api_key_override,
                )
            except Exception:
                result = None

            # Fall back to self-hosted Whisper only when local Whisper is enabled
            if not result or (quality == 'final' and not (result.get('text') or '').strip()):
                if whisper_disabled:
                    result = result or {'text': '', 'language': language, 'provider': 'gemini'}
                else:
                    fallback_lang = 'auto' if (quality == 'final' and language == 'kn-IN') else language
                    result = transcribe_with_faster_whisper(
                        audio_bytes=audio_bytes,
                        filename=audio_file.name or 'recording.webm',
                        language=fallback_lang,
                        quality=quality,
                        context=context,
                    )
                    result['provider'] = 'whisper-fallback'
        elif whisper_disabled:
            return _error('Local Whisper is disabled on this server and Gemini API key is not configured.', status=503)
        else:
            result = transcribe_with_faster_whisper(
                audio_bytes=audio_bytes,
                filename=audio_file.name or 'recording.webm',
                language=language,
                quality=quality,
                context=context,
            )
            # If final Whisper pass succeeded and Gemini key is available, polish homophones & punctuation
            if (
                quality == 'final'
                and result.get('text')
                and (api_key_override or get_stt_capabilities().get('gemini_configured'))
            ):
                polished = refine_text_with_gemini(
                    raw_text=result['text'],
                    language=language,
                    api_key_override=api_key_override,
                )
                if polished.get('text'):
                    result['text'] = polished['text']
    except ValueError as exc:
        return _error(str(exc), status=400)
    except Exception as exc:
        return _error(f'Transcription failed: {exc}', status=500)

    return _success(data=result)


@csrf_exempt
@require_http_methods(['POST'])
def stt_refine_text(request):
    """POST — polish live transcript punctuation/spelling using Gemini API."""
    try:
        body = _parse_body(request)
    except ValueError as exc:
        return _error(str(exc))

    raw_text = body.get('text', '').strip()
    if not raw_text:
        return _error("'text' field is required.")

    language = body.get('language', 'kn-IN').strip()
    alternatives = body.get('alternatives') if isinstance(body.get('alternatives'), list) else []
    api_key_override = request.headers.get('X-Gemini-Api-Key', '').strip()

    result = refine_text_with_gemini(
        raw_text=raw_text,
        language=language,
        alternatives=alternatives,
        api_key_override=api_key_override,
    )
    return _success(data=result)


# ── Text-to-Speech  →  /api/tts/synthesize/ ──────────────────────────────────

@csrf_exempt
@require_http_methods(['GET', 'POST'])
def tts_synthesize_audio(request):
    """GET/POST — stream text-to-speech MP3 audio cleanly with in-memory LRU cache."""
    if request.method == 'GET':
        text = (request.GET.get('text') or '').strip()
        language = (request.GET.get('language') or 'kn-IN').strip()
    else:
        try:
            body = _parse_body(request)
        except ValueError as exc:
            return _error(str(exc))
        text = body.get('text', '').strip()
        language = body.get('language', 'kn-IN').strip()

    if not text:
        return _error("'text' field is required and cannot be empty.")

    cached = get_cached_speech(text, language)
    if cached:
        response = HttpResponse(cached, content_type='audio/mpeg')
        response['Content-Length'] = str(len(cached))
        response['X-TTS-Provider'] = 'cache'
        response['Cache-Control'] = 'public, max-age=3600'
        return response

    try:
        gen = stream_speech_chunks(text, language)
        first_chunk = next(gen, b'')
        if not first_chunk:
            return _error('Text-to-speech synthesis failed: empty audio stream.', status=500)

        def _chunk_stream():
            yield first_chunk
            yield from gen

        response = StreamingHttpResponse(_chunk_stream(), content_type='audio/mpeg')
        response['X-Accel-Buffering'] = 'no'
        response['Cache-Control'] = 'public, max-age=3600'
        return response
    except Exception as exc:
        return _error(f'Text-to-speech synthesis failed: {exc}', status=500)

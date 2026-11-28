"""URL patterns for the transcription app."""
from django.urls import path
from . import views

urlpatterns = [
    # List all / Create — GET, POST
    path('transcriptions/', views.transcription_list_create, name='transcription-list-create'),

    # Stats MUST come before <int:pk> so Django doesn't try to cast "stats" as an int
    path('transcriptions/stats/', views.transcription_stats, name='transcription-stats'),

    # Retrieve / Update / Delete a single transcription
    path('transcriptions/<int:pk>/', views.transcription_detail, name='transcription-detail'),

    # Self-hosted Open-Source STT (Faster-Whisper) & Gemini Audio API
    path('stt/config/', views.stt_config, name='stt-config'),
    path('stt/transcribe/', views.stt_transcribe_audio, name='stt-transcribe'),
    path('stt/refine/', views.stt_refine_text, name='stt-refine'),

    # Open-Source Text-to-Speech (edge-tts / gTTS)
    path('tts/synthesize/', views.tts_synthesize_audio, name='tts-synthesize'),
]

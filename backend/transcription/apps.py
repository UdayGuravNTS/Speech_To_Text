"""App configuration for transcription — prewarms local STT models on server boot."""
import os
import sys
import threading

from django.apps import AppConfig


class TranscriptionConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'transcription'

    def ready(self):
        # Avoid loading twice in Django's StatReloader parent process or during management commands
        prewarm_enabled = os.environ.get('PREWARM_WHISPER', 'true').strip().lower() in ('1', 'true', 'yes')
        if not prewarm_enabled:
            return

        is_reloader_child = os.environ.get('RUN_MAIN') == 'true'
        is_runserver = 'runserver' in sys.argv
        is_wsgi = not is_runserver and 'manage.py' not in (sys.argv[0] if sys.argv else '')

        if is_reloader_child or is_wsgi:
            from .services import prewarm_whisper_models

            threading.Thread(
                target=prewarm_whisper_models,
                name='whisper-prewarm',
                daemon=True,
            ).start()

"""
Transcription model — stores every saved speech-to-text record.
"""
from django.db import models


class Transcription(models.Model):
    """Stores a single transcription session."""

    title = models.CharField(max_length=255, blank=True, default='')
    text = models.TextField()
    language = models.CharField(max_length=20, default='en-US')
    duration = models.FloatField(default=0.0, help_text='Recording duration in seconds')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'transcriptions'
        ordering = ['-created_at']

    def __str__(self):
        snippet = self.text[:50] if self.text else ''
        return f"[{self.id}] {snippet}"

    def to_dict(self):
        """Return a plain-Python dict (no serializer needed)."""
        return {
            'id': self.id,
            'title': self.title,
            'text': self.text,
            'language': self.language,
            'duration': self.duration,
            'created_at': self.created_at.isoformat(),
            'updated_at': self.updated_at.isoformat(),
        }


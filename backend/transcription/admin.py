"""Django admin registration for Transcription model."""
from django.contrib import admin
from .models import Transcription


@admin.register(Transcription)
class TranscriptionAdmin(admin.ModelAdmin):
    list_display = ('id', 'title', 'language', 'duration', 'created_at')
    list_filter = ('language', 'created_at')
    search_fields = ('title', 'text')
    readonly_fields = ('created_at', 'updated_at')
    ordering = ('-created_at',)


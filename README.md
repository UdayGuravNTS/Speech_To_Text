# VoxAI — Real-Time Speech-to-Text & Text-to-Speech Workspace

## Project Structure

```
Speech_to_Text/
├── backend/                   ← Django backend (FBVs, no DRF serializers)
│   ├── manage.py
│   ├── requirements.txt
│   ├── .env.example           ← copy to .env and configure DB / STT settings
│   ├── setup_db.sql           ← MySQL database setup script
│   ├── stt_project/
│   │   ├── settings.py
│   │   └── urls.py
│   └── transcription/
│       ├── models.py          ← Transcription model with manual to_dict()
│       ├── services.py        ← Faster-Whisper (self-hosted), Gemini API & edge-tts/gTTS
│       ├── views.py           ← Function-Based Views using decorators
│       ├── urls.py
│       └── admin.py
└── src/                       ← React + Vite frontend (VoxAI 5-screen UI)
    ├── App.jsx / App.css
    ├── components/
    │   ├── DashboardHome.jsx  ← Overview KPIs + Start Hero + Recent list
    │   ├── SpeechRecorder.jsx ← Live Transcription (Whisper / Gemini / Browser Live + TTS)
    │   ├── HistoryView.jsx    ← Searchable, filterable, paginated archive table
    │   ├── TranscriptDetails.jsx ← View, inline Edit, Copy, Download, Listen (TTS), Delete
    │   ├── SettingsView.jsx   ← Profile, default language/engine, auto-save & theme
    │   └── Icons.jsx
    ├── hooks/
    │   └── useSpeechRecognition.js
    ├── services/
    │   └── api.js
    └── utils/
        └── formatters.js
```

## 1 — Speech-to-Text & Text-to-Speech Architecture

- **Self-Hosted Open-Source STT (`faster-whisper`):** Streams microphone audio chunks via `MediaRecorder` to `POST /api/stt/transcribe/` for multilingual Hindi, English, and Hinglish transcription.
- **Gemini API STT Mode (Optional):** Set `GEMINI_API_KEY` in `backend/.env` (or in **Settings**) and select **Gemini API** as the STT engine.
- **Browser Live Mode:** Zero-latency streaming using the browser Web Speech API (`Chrome` / `Edge`).
- **Open-Source Text-to-Speech (`edge-tts` / `gTTS`):** Click **Listen** in **Live Transcription** or **Transcript Details** to synthesize spoken audio via `POST /api/tts/synthesize/` (with browser `speechSynthesis` fallback).

## 2 — Backend Setup

```bash
cd backend
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
copy .env.example .env
python manage.py makemigrations
python manage.py migrate
python manage.py runserver 0.0.0.0:8000
```

## 3 — Frontend Setup

```bash
npm install
npm run dev
```

Open **http://localhost:5173** in **Google Chrome** or **Microsoft Edge**.

## 4 — API Endpoints

| Method | URL | Action |
|--------|-----|--------|
| `GET` | `/api/transcriptions/` | List all (or `?q=search`) |
| `POST` | `/api/transcriptions/` | Create new transcription |
| `GET` | `/api/transcriptions/<id>/` | Retrieve single record |
| `PUT` | `/api/transcriptions/<id>/` | Update text / title / language |
| `DELETE` | `/api/transcriptions/<id>/` | Delete record |
| `GET` | `/api/transcriptions/stats/` | Aggregate count & duration stats |
| `GET` | `/api/stt/config/` | Active STT/TTS capabilities |
| `POST` | `/api/stt/transcribe/` | Transcribe audio via Faster-Whisper or Gemini |
| `POST` | `/api/tts/synthesize/` | Synthesize audio via open-source TTS |

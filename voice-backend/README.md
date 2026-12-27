# SASIKUMAR AI Voice Backend

Separate Vapi + Sarvam voice service.

## Routes
- GET /health
- POST /vapi/custom-voice
- WS /vapi/custom-transcriber

## Required environment variables
- PORT
- VOICE_BACKEND_SECRET
- SARVAM_API_KEY
- SARVAM_TTS_SPEAKER (optional; defaults to vijay)

Vapi custom credential / legacy secret must match VOICE_BACKEND_SECRET.

Do not expose SARVAM_API_KEY or VOICE_BACKEND_SECRET in frontend code.

## Audio
Vapi custom transcriber sends linear16 raw audio.
The bridge selects customer channel 0 from stereo and forwards mono PCM
to Sarvam Saaras v4 Realtime at 8 kHz or 16 kHz.

TTS uses Sarvam Bulbul v3 streaming linear16 output.

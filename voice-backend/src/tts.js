export async function synthesize(req, res) {
  const message = req.body?.message;

  if (
    message?.type !== "voice-request" ||
    typeof message.text !== "string" ||
    !message.text.trim()
  ) {
    return res.status(400).json({ error: "Invalid voice request" });
  }

  const text = message.text.trim();
  if (text.length > 2500) {
    return res.status(400).json({ error: "Text exceeds 2500 characters" });
  }

  const sampleRate = Number(message.sampleRate);
  if (![8000, 16000, 22050, 24000].includes(sampleRate)) {
    return res.status(400).json({ error: "Unsupported sample rate" });
  }

  const key = process.env.SARVAM_API_KEY;
  if (!key) {
    return res.status(503).json({ error: "TTS is not configured" });
  }

  const isTamil = /[\u0B80-\u0BFF]/.test(text);
  const language = isTamil ? "ta-IN" : "en-IN";
  const speaker = process.env.SARVAM_TTS_SPEAKER || "vijay";

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);

  try {
    const response = await fetch(
      "https://api.sarvam.ai/text-to-speech/stream",
      {
        method: "POST",
        headers: {
          "api-subscription-key": key,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          text,
          model: "bulbul:v3",
          language_code: language,
          speaker,
          speech_sample_rate: sampleRate,
          output_audio_codec: "linear16"
        }),
        signal: controller.signal
      }
    );

    if (!response.ok || !response.body) {
      console.error("Sarvam TTS HTTP status:", response.status);
      return res.status(502).json({ error: "Sarvam TTS request failed" });
    }

    res.status(200);
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Cache-Control", "no-store");

    for await (const chunk of response.body) {
      if (res.destroyed) break;
      if (!res.write(chunk)) {
        await new Promise(resolve => res.once("drain", resolve));
      }
    }

    res.end();
  } catch (error) {
    console.error(
      "TTS request failed:",
      error.name === "AbortError" ? "timeout" : "service error"
    );

    if (!res.headersSent) {
      res.status(502).json({ error: "TTS service unavailable" });
    } else {
      res.destroy();
    }
  } finally {
    clearTimeout(timeout);
  }
}

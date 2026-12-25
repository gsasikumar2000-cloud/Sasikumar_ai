import WebSocket, { WebSocketServer } from "ws";
import { customerPcm } from "./audio.js";
import { verifySecret } from "./security.js";

export function attachTranscriber(server) {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 2 * 1024 * 1024
  });

  server.on("upgrade", (req, socket, head) => {
    const pathname = new URL(
      req.url,
      "http://localhost"
    ).pathname;

    if (pathname !== "/vapi/custom-transcriber") {
      socket.destroy();
      return;
    }

    if (!verifySecret(req)) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (client) => {
      wss.emit("connection", client, req);
    });
  });

  wss.on("connection", (client) => {
    let sarvam;
    let started = false;
    let sarvamReady = false;
    let channels = 2;
    let sampleRate = 16000;
    let pending = [];
    let pendingBytes = 0;
    let readyTimer;

    function clearPending() {
      pending = [];
      pendingBytes = 0;
    }

    function clearReadyTimer() {
      if (readyTimer) {
        clearTimeout(readyTimer);
        readyTimer = undefined;
      }
    }

    function closeSarvam() {
      clearReadyTimer();
      clearPending();

      if (
        sarvam &&
        sarvam.readyState < WebSocket.CLOSING
      ) {
        sarvam.close();
      }
    }

    function failClient(reason) {
      closeSarvam();

      if (client.readyState === WebSocket.OPEN) {
        client.close(1011, reason);
      }
    }

    function sendAudio(pcm) {
      if (
        !pcm.length ||
        !sarvamReady ||
        !sarvam ||
        sarvam.readyState !== WebSocket.OPEN
      ) {
        return;
      }

      const maxBytes = 3200;

      for (let i = 0; i < pcm.length; i += maxBytes) {
        const part = pcm.subarray(i, i + maxBytes);

        sarvam.send(JSON.stringify({
          event: "audio_input",
          audio: part.toString("base64")
        }));
      }
    }

    function flushPending() {
      if (!sarvamReady) return;

      const queued = pending;
      clearPending();

      for (const pcm of queued) {
        if (client.readyState !== WebSocket.OPEN) break;
        sendAudio(pcm);
      }
    }

    client.on("message", (data, isBinary) => {
      if (!isBinary) {
        let message;

        try {
          message = JSON.parse(data.toString());
        } catch {
          return;
        }

        if (message.type !== "start" || started) {
          return;
        }

        channels = Number(message.channels || 2);
        sampleRate = Number(message.sampleRate || 16000);

        if (
          message.encoding !== "linear16" ||
          message.container !== "raw" ||
          ![1, 2].includes(channels) ||
          ![8000, 16000].includes(sampleRate)
        ) {
          client.close(1003, "Unsupported Vapi audio format");
          return;
        }

        const key = process.env.SARVAM_API_KEY;

        if (!key) {
          client.close(1011, "STT service not configured");
          return;
        }

        started = true;

        const query = new URLSearchParams({
          model: "saaras:v4",
          language_code: "auto",
          stream_type: "fast",
          encoding: "linear16",
          sample_rate: String(sampleRate),
          endpointing: "vad"
        });

        sarvam = new WebSocket(
          `wss://api.sarvam.ai/speech-to-text-realtime/ws?${query}`,
          {
            headers: {
              "api-subscription-key": key
            }
          }
        );

        sarvam.on("open", () => {
          // Wait for Sarvam session.begin before sending audio.
          readyTimer = setTimeout(() => {
            if (!sarvamReady) {
              console.error("Sarvam STT session readiness timeout");
              failClient("STT session initialization timeout");
            }
          }, 12000);
        });

        sarvam.on("message", (raw) => {
          let event;

          try {
            event = JSON.parse(raw.toString());
          } catch {
            return;
          }

          if (event.event === "session.begin") {
            sarvamReady = true;
            clearReadyTimer();
            flushPending();
            return;
          }

          if (
            event.event === "transcript.partial" ||
            event.event === "transcript.final"
          ) {
            if (!event.text) return;

            if (client.readyState === WebSocket.OPEN) {
              client.send(JSON.stringify({
                type: "transcriber-response",
                transcription: event.text,
                channel: "customer",
                transcriptType:
                  event.event === "transcript.partial"
                    ? "partial"
                    : "final"
              }));
            }

            return;
          }

          if (event.event === "error") {
            console.error(
              "Sarvam STT error:",
              event.code || "unknown"
            );

            if (event.is_fatal) {
              failClient("Sarvam STT failed");
            }
          }
        });

        sarvam.on("error", () => {
          console.error("Sarvam STT WebSocket error");
          failClient("STT connection failed");
        });

        sarvam.on("close", () => {
          sarvamReady = false;
          clearReadyTimer();
          clearPending();

          if (client.readyState === WebSocket.OPEN) {
            client.close(1011, "STT connection closed");
          }
        });

        return;
      }

      if (!started) return;

      let pcm;

      try {
        pcm = customerPcm(data, channels);
      } catch {
        client.close(1003, "Invalid audio");
        closeSarvam();
        return;
      }

      if (sarvamReady && sarvam?.readyState === WebSocket.OPEN) {
        sendAudio(pcm);
        return;
      }

      pendingBytes += pcm.length;

      if (pendingBytes > 1024 * 1024) {
        client.close(1009, "Audio buffer limit exceeded");
        closeSarvam();
        return;
      }

      pending.push(pcm);
    });

    client.on("close", closeSarvam);
    client.on("error", closeSarvam);
  });

  return wss;
}

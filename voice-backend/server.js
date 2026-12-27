import dotenv from "dotenv";
import express from "express";
import http from "node:http";
import { verifySecret } from "./src/security.js";
import { attachTranscriber } from "./src/transcriber.js";
import { synthesize } from "./src/tts.js";

dotenv.config({ path: process.env.ENV_FILE || "../.env" });

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "100kb" }));

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    service: "SASIKUMAR AI Voice Backend",
    sttConfigured: Boolean(process.env.SARVAM_API_KEY),
    authConfigured: Boolean(process.env.VOICE_BACKEND_SECRET)
  });
});

app.post("/vapi/custom-voice", (req, res, next) => {
  if (!verifySecret(req)) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  return synthesize(req, res).catch(next);
});

app.use((error, _req, res, _next) => {
  console.error("Voice backend request error:", error.message);
  if (!res.headersSent) {
    res.status(500).json({ error: "Internal server error" });
  }
});

const server = http.createServer(app);
attachTranscriber(server);

const port = Number(process.env.PORT || 3001);

server.listen(port, "0.0.0.0", () => {
  console.log(`SASIKUMAR AI Voice Backend listening on ${port}`);
});

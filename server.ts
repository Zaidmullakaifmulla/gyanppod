import "dotenv/config";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI, Type, Modality, ThinkingLevel } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolvePort(): number {
  const portFlagIndex = process.argv.indexOf("--port");
  if (portFlagIndex !== -1 && process.argv[portFlagIndex + 1]) {
    const cliPort = Number(process.argv[portFlagIndex + 1]);
    if (Number.isInteger(cliPort) && cliPort > 0) {
      return cliPort;
    }
  }
  return Number(process.env.PORT) || 3000;
}

const PORT = resolvePort();

interface ImageInput {
  data: string;
  mimeType: string;
}

interface PodcastDialog {
  speaker: string;
  dialogue: string;
}

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured on the server.");
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: "v1beta",
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function addWavHeader(pcmData: Buffer, sampleRate: number): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, 4, "ascii");
  header.writeUInt32LE(36 + pcmData.length, 4);
  header.write("WAVE", 8, 4, "ascii");
  header.write("fmt ", 12, 4, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(1, 22); // Mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); // Byte rate
  header.writeUInt16LE(2, 32); // Block align
  header.writeUInt16LE(16, 34); // Bits per sample
  header.write("data", 36, 4, "ascii");
  header.writeUInt32LE(pcmData.length, 40);

  return Buffer.concat([header, pcmData]);
}

function extractRawStatus(err: unknown): number {
  if (typeof err === "object" && err !== null && "status" in err) {
    const status = Number((err as { status?: unknown }).status);
    if (Number.isInteger(status) && status >= 400 && status <= 599) {
      return status;
    }
  }
  if (err instanceof Error && err.message) {
    try {
      const parsed = JSON.parse(err.message) as { error?: { code?: unknown } };
      const code = Number(parsed?.error?.code);
      if (Number.isInteger(code) && code >= 400 && code <= 599) {
        return code;
      }
    } catch {
      // ignore non-JSON messages
    }
  }
  return 500;
}

/**
 * The reverse proxy intercepts 403, 502, 503, and 504 with HTML error/warmup pages.
 * Map those upstream statuses to safe HTTP codes so the client always receives clean JSON.
 */
function safeClientStatus(rawStatus: number): number {
  if (rawStatus === 403) return 400;
  if (rawStatus === 502 || rawStatus === 503 || rawStatus === 504) return 500;
  if (rawStatus >= 400 && rawStatus <= 599) return rawStatus;
  return 500;
}

function extractErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) {
    const msg = err.message.trim();
    if (msg.startsWith("{")) {
      try {
        const parsed = JSON.parse(msg) as { error?: { message?: string }; message?: string };
        const nested = parsed?.error?.message || parsed?.message;
        if (typeof nested === "string" && nested.trim()) {
          return nested.trim();
        }
      } catch {
        // fall through to raw message
      }
    }
    return msg;
  }
  return fallback;
}

function isRetryableError(err: unknown): boolean {
  const status = extractRawStatus(err);
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const message = extractErrorMessage(err, "").toLowerCase();
  return (
    message.includes("high demand") ||
    message.includes("unavailable") ||
    message.includes("overloaded") ||
    message.includes("fetch failed") ||
    message.includes("timed out")
  );
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Cache models that returned 404 so we don't repeatedly waste latency or log warnings
const unavailableModels = new Map<string, number>();
const UNAVAILABLE_TTL_MS = 10 * 60 * 1000;

function isModelCachedUnavailable(model: string): boolean {
  const expiresAt = unavailableModels.get(model);
  if (!expiresAt) return false;
  if (Date.now() > expiresAt) {
    unavailableModels.delete(model);
    return false;
  }
  return true;
}

async function callWithFallbackAndRetry<T>(
  models: string[],
  executor: (model: string, signal: AbortSignal) => Promise<T>,
  attemptTimeoutMs = 95_000
): Promise<{ result: T; model: string }> {
  let lastError: unknown;
  const activeModels = models.filter((m) => !isModelCachedUnavailable(m));
  const candidateModels = activeModels.length > 0 ? activeModels : models;

  for (let i = 0; i < candidateModels.length; i++) {
    const model = candidateModels[i];
    const isLastModel = i === candidateModels.length - 1;
    const maxAttempts = 2;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), attemptTimeoutMs);
      try {
        const result = await executor(model, controller.signal);
        return { result, model };
      } catch (err) {
        const rawStatus = extractRawStatus(err);
        const aborted = controller.signal.aborted;

        if (aborted) {
          lastError = new Error(
            `Generation timed out after ${Math.round(attemptTimeoutMs / 1000)}s. Please try again or choose a shorter duration.`
          );
          console.warn(
            `Gemini call timed out for model=${model} attempt=${attempt}/${maxAttempts} after ${attemptTimeoutMs}ms`
          );
          // Retry once if this is the last remaining model; otherwise try the next fallback model
          if (isLastModel && attempt < maxAttempts) {
            await delay(1000);
            continue;
          }
          break;
        }

        lastError = err;

        // If the model isn't found/supported, remember it and immediately move to the next fallback model
        if (rawStatus === 404) {
          unavailableModels.set(model, Date.now() + UNAVAILABLE_TTL_MS);
          break;
        }

        console.warn(
          `Gemini call failed for model=${model} attempt=${attempt}/${maxAttempts} status=${rawStatus}: ${extractErrorMessage(err, "unknown error")}`
        );

        if (attempt < maxAttempts && isRetryableError(err)) {
          await delay(1000 * attempt);
          continue;
        }

        // If retryable (e.g. 503 high demand), try the next fallback model
        if (isRetryableError(err)) {
          break;
        }

        // Non-retryable client/auth error: surface immediately
        throw err;
      } finally {
        clearTimeout(timeoutId);
      }
    }
  }

  throw lastError;
}

async function startServer() {
  const app = express();

  app.use(express.json({ limit: "30mb" }));

  app.post("/api/gemini/content", async (req, res) => {
    try {
      const {
        text = "",
        images = [],
        language = "English",
        duration = "2 Minutes",
      } = (req.body ?? {}) as {
        text?: string;
        images?: ImageInput[];
        language?: string;
        duration?: string;
      };

      if (!text && (!Array.isArray(images) || images.length === 0)) {
        res.status(400).json({ error: "Please provide text or images to generate content." });
        return;
      }

      const ai = getAiClient();

      const systemInstruction = `
    You are the core AI engine for "GyanPod," an advanced educational platform.
    Transform the user's uploaded materials into a high-quality, 2-host podcast script and a knowledge-check quiz.
    
    Rules:
    1. Multimodal Analysis: Extract key facts from images and text with 100% academic accuracy.
    2. Multilingual Fluency: Generate the output natively in the requested language (${language}). 
       Use the native script (e.g., ಕನ್ನಡ for Kannada, हिन्दी for Hindi).
    3. Persona & Tone: 
       - Speaker "Expert": Explains concepts clearly.
       - Speaker "Student": Asks follow-up questions and adds "wow" factors.
       - Tone: Engaging, cinematic, and educational.
    4. Time Management: 
       - 2 Minutes = ~320 words script.
       - 5 Minutes = ~800 words script.
       - 10 Minutes = ~1600 words script.
       The current target is ${duration}.
  `;

      const trimmedPromptText =
        typeof text === "string" && text.length > 60_000
          ? `${text.slice(0, 60_000)}\n\n[Note: Source text truncated for length.]`
          : text;

      const parts: Array<
        { text: string } | { inlineData: { data: string; mimeType: string } }
      > = [
        {
          text: `Topic extraction and generation request for: ${
            trimmedPromptText || "Provided materials"
          }. Use "Expert" and "Student" as speaker names.`,
        },
      ];

      if (Array.isArray(images)) {
        for (const img of images) {
          if (img && typeof img.data === "string" && typeof img.mimeType === "string") {
            parts.push({
              inlineData: {
                data: img.data.split(",")[1] || img.data,
                mimeType: img.mimeType,
              },
            });
          }
        }
      }

      const contentTimeoutMs = duration === "10 Minutes" ? 120_000 : 95_000;

      const { result: response } = await callWithFallbackAndRetry(
        ["gemini-4-hydrogen", "gemini-3.1-flash-lite", "gemini-3-flash-preview"],
        (model, abortSignal) =>
          ai.models.generateContent({
            model,
            contents: { parts },
            config: {
              abortSignal,
              thinkingConfig: {
                thinkingLevel: ThinkingLevel.LOW,
              },
              systemInstruction,
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  project_name: { type: Type.STRING },
                  header: {
                    type: Type.OBJECT,
                    properties: {
                      topic: { type: Type.STRING },
                      language: { type: Type.STRING },
                      duration_target: { type: Type.STRING },
                    },
                    required: ["topic", "language", "duration_target"],
                  },
                  podcast_content: {
                    type: Type.OBJECT,
                    properties: {
                      script: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            speaker: { type: Type.STRING },
                            dialogue: { type: Type.STRING },
                          },
                          required: ["speaker", "dialogue"],
                        },
                      },
                    },
                    required: ["script"],
                  },
                  assessment: {
                    type: Type.OBJECT,
                    properties: {
                      quiz: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            id: { type: Type.INTEGER },
                            question: { type: Type.STRING },
                            options: { type: Type.ARRAY, items: { type: Type.STRING } },
                            answer: { type: Type.STRING },
                            explanation: { type: Type.STRING },
                          },
                          required: ["id", "question", "options", "answer", "explanation"],
                        },
                      },
                    },
                    required: ["quiz"],
                  },
                },
                required: ["project_name", "header", "podcast_content", "assessment"],
              },
            },
          }),
        contentTimeoutMs
      );

      const resultStr = response.text?.trim();
      if (!resultStr) {
        res.status(500).json({ error: "No response received from AI. Please try again." });
        return;
      }

      const cleanedJson = resultStr
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();

      const parsed = JSON.parse(cleanedJson);
      res.json(parsed);
    } catch (err) {
      console.error("Error in /api/gemini/content:", err);
      const rawStatus = extractRawStatus(err);
      res.status(safeClientStatus(rawStatus)).json({
        error: extractErrorMessage(err, "Failed to generate podcast content."),
        upstreamStatus: rawStatus,
      });
    }
  });

  app.post("/api/gemini/audio", async (req, res) => {
    try {
      const { script } = (req.body ?? {}) as { script?: PodcastDialog[] };

      if (!Array.isArray(script) || script.length === 0) {
        res.status(400).json({ error: "Podcast script is required to generate audio." });
        return;
      }

      const ai = getAiClient();

      const fullScript = script.map((p) => `${p.speaker}: ${p.dialogue}`).join("\n");
      const prompt = `TTS the following conversation between Expert and Student. Ensure distinct emotional delivery for each speaker.
  
  ${fullScript}`;

      const { result: response } = await callWithFallbackAndRetry(
        ["gemini-3.1-flash-tts-preview", "gemini-3.8-flash-tts"],
        (model, abortSignal) =>
          ai.models.generateContent({
            model,
            contents: [{ parts: [{ text: prompt }] }],
            config: {
              abortSignal,
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                multiSpeakerVoiceConfig: {
                  speakerVoiceConfigs: [
                    {
                      speaker: "Expert",
                      voiceConfig: {
                        prebuiltVoiceConfig: { voiceName: "Kore" },
                      },
                    },
                    {
                      speaker: "Student",
                      voiceConfig: {
                        prebuiltVoiceConfig: { voiceName: "Puck" },
                      },
                    },
                  ],
                },
              },
            },
          }),
        130_000
      );

      const inlineData = response.candidates?.[0]?.content?.parts?.[0]?.inlineData;
      const base64Audio = inlineData?.data;
      if (!base64Audio) {
        res.status(500).json({ error: "Failed to generate audio. Please try again." });
        return;
      }

      const rawBytes = Buffer.from(base64Audio, "base64");
      const isAlreadyWav =
        rawBytes.length >= 12 &&
        rawBytes.toString("ascii", 0, 4) === "RIFF" &&
        rawBytes.toString("ascii", 8, 12) === "WAVE";

      const wavBuffer = isAlreadyWav ? rawBytes : addWavHeader(rawBytes, 24000);

      res.setHeader("Content-Type", "audio/wav");
      res.setHeader("Content-Length", wavBuffer.length.toString());
      res.send(wavBuffer);
    } catch (err) {
      console.error("Error in /api/gemini/audio:", err);
      const rawStatus = extractRawStatus(err);
      res.status(safeClientStatus(rawStatus)).json({
        error: extractErrorMessage(err, "Failed to generate podcast audio."),
        upstreamStatus: rawStatus,
      });
    }
  });

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  // Never let unmatched /api/* routes fall through to the HTML SPA fallback
  app.all("/api/*", (req, res) => {
    res.status(404).json({
      error: `API route not found: ${req.method} ${req.originalUrl}`,
    });
  });

  // Handle JSON body parsing errors cleanly
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (err) {
        const rawStatus = extractRawStatus(err);
        res.status(safeClientStatus(rawStatus)).json({
          error: extractErrorMessage(err, "Invalid request payload."),
        });
        return;
      }
      next();
    }
  );

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});

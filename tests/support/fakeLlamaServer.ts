import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * A STAND-IN for llama.cpp's llama-server POST /v1/chat/completions (non-streaming), for tests only. It is NOT llama-server and not a language
 * model: it answers from the request text with a fixed, valid structure so the adapter and the whole analysis flow can be exercised over real
 * HTTP. The request and response shapes follow llama-server's documented OpenAI-compatible contract as the adapter uses it; they have NOT been
 * verified against a real llama-server (none could be run in the build environment). See docs/AI_LLAMA_SERVER.md and scripts/llama-smoke.ts.
 */
export interface FakeLlamaServer {
  readonly url: string;
  readonly requests: Array<{ path: string; body: Record<string, unknown> }>;
  /** Replaces the behaviour for the next requests: delay (ms), an HTTP status, or a raw body. */
  mode: {
    delayMs?: number; status?: number; raw?: string;
    /** Stage 22: what GET /props reports as the per-slot context (null: omit it; "malformed": not JSON). */
    ctx?: number | null | "malformed";
    slots?: number;
    /** HTTP status of GET /health (default 200). */
    healthStatus?: number;
    /** Stage 22: when true, POST /tokenize is not available (404). */
    noTokenize?: boolean;
    /** Stage 22: answer chat requests like llama-server answers an oversized prompt (HTTP 400, exceed_context_size_error). */
    exceedContext?: boolean;
  };
  stop(): Promise<void>;
}

export async function startFakeLlamaServer(): Promise<FakeLlamaServer> {
  const requests: FakeLlamaServer["requests"] = [];
  const fake: FakeLlamaServer = { url: "", requests, mode: {}, stop: async () => undefined };
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      let body: Record<string, unknown> = {};
      try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>; } catch { /* leave empty */ }
      requests.push({ path: req.url ?? "", body });
      const reply = () => {
        const json = (status: number, value: unknown) => res.writeHead(status, { "Content-Type": "application/json" }).end(typeof value === "string" ? value : JSON.stringify(value));
        if (req.url === "/health") { json(fake.mode.healthStatus ?? 200, { status: (fake.mode.healthStatus ?? 200) === 200 ? "ok" : "loading" }); return; }
        if (req.url === "/props") {
          if (fake.mode.ctx === "malformed") { json(200, "<<not json"); return; }
          const slots = fake.mode.slots ?? 1;
          json(200, { default_generation_settings: fake.mode.ctx === null ? {} : { n_ctx: fake.mode.ctx ?? 8192 }, total_slots: slots, model_path: "/secret/models/private-model.gguf" });
          return;
        }
        if (req.url === "/slots") { json(200, Array.from({ length: fake.mode.slots ?? 1 }, (_, id) => ({ id, n_ctx: typeof fake.mode.ctx === "number" ? fake.mode.ctx : 8192 }))); return; }
        if (req.url === "/tokenize") {
          if (fake.mode.noTokenize) { res.writeHead(404).end(); return; }
          // One token per 4 characters: a deterministic stand-in count.
          json(200, { tokens: Array.from({ length: Math.ceil(String(body.content ?? "").length / 4) }, (_, i) => i) });
          return;
        }
        if (req.url !== "/v1/chat/completions") { res.writeHead(404).end(); return; }
        if (fake.mode.exceedContext) { json(400, { error: { code: 400, type: "exceed_context_size_error", message: "request (9999 tokens) exceeds the available context size (4096 tokens)", n_prompt_tokens: 9999, n_ctx: 4096 } }); return; }
        if (fake.mode.status && fake.mode.status !== 200) { res.writeHead(fake.mode.status).end("{}"); return; }
        const text = fake.mode.raw ?? JSON.stringify({ model: body.model, choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(answerFor(body)) }, finish_reason: "stop" }] });
        res.writeHead(200, { "Content-Type": "application/json" }).end(text);
      };
      if (fake.mode.delayMs) setTimeout(reply, fake.mode.delayMs); else reply();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  fake.stop = () => new Promise<void>((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); });
  return Object.assign(fake, { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
}

function answerFor(body: Record<string, unknown>) {
  const messages = (body.messages ?? []) as Array<{ role: string; content: string }>;
  const user = messages.find((m) => m.role === "user")?.content ?? "";
  const first = /<untrusted_source ref="([^"]+)">\n([\s\S]*?)\n<\/untrusted_source>/.exec(user);
  const question = /<reviewer_question>\n([\s\S]*?)\n<\/reviewer_question>/.exec(user)?.[1];
  const ref = first?.[1] ?? "TENDER.description";
  const quote = (first?.[2] ?? "").slice(0, 20) || null;
  return {
    summary: question ? `Stand-in answer to: ${question.slice(0, 80)}` : "Stand-in summary of the sources.",
    observations: [{ category: "Stand-in", statement: "The source was read.", severity: "Info", sources: [{ ref, quote }] }],
    recommendation: question ? null : "Reviewers should read the cited sources.",
    riskLevel: question ? null : "Low",
    confidence: 0.5,
  };
}

/**
 * A minimal client for OpenAI-compatible chat completion APIs (OpenAI, Ollama, LM Studio, vLLM,
 * OpenRouter, …), ADR 0106. `fetch` is injected, so it is tested without network.
 *
 * Internal models require instance approval (ADR 0110).
 */

import type { AiMessage } from "@cats-bookmarking/core";
import { DestinationError, guardedFetch, type Resolve, resolveHost } from "../lib/outbound.ts";

export const AI_TIMEOUT_MS = 120_000;

export class AiError extends Error {}

export interface AiEndpoint {
  baseUrl: string;
  apiKey: string | null;
  model: string;
}

/** `https://host/v1/` → `https://host/v1/chat/completions`. */
export const completionsUrl = (baseUrl: string) =>
  `${baseUrl.replace(/\/+$/, "")}/chat/completions`;

// Reject at the boundary so even a stream without Content-Length needs no extra read for EOF.
async function readResponse(res: Response, limit: number): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size >= limit) throw new AiError("the response is too large");
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

/** A short, readable reason from an error response ("401 – Incorrect API key provided"). */
async function describeFailure(res: Response): Promise<string> {
  let detail = "";
  try {
    const text = await readResponse(res, 4 * 1024);
    try {
      const body = JSON.parse(text) as {
        error?: { message?: unknown } | string;
        message?: unknown;
      };
      const message =
        typeof body.error === "string"
          ? body.error
          : typeof body.error?.message === "string"
            ? body.error.message
            : typeof body.message === "string"
              ? body.message
              : "";
      detail = message || text;
    } catch {
      detail = text;
    }
  } catch {
    // Missing or oversized body: the status says enough.
  }
  detail = detail.replace(/\s+/g, " ").trim().slice(0, 200);
  return detail ? `${res.status} – ${detail}` : `${res.status} ${res.statusText}`.trim();
}

/**
 * Sends the messages and returns the model's answer text. Asks for a JSON object
 * (`response_format`); checking the content is up to the caller.
 */
export async function chatCompletion({
  endpoint,
  messages,
  fetch,
  resolve = resolveHost,
  entries = [],
  timeoutMs = AI_TIMEOUT_MS,
}: {
  endpoint: AiEndpoint;
  messages: readonly AiMessage[];
  resolve?: Resolve;
  entries?: string[];
  fetch: typeof globalThis.fetch;
  timeoutMs?: number;
}): Promise<string> {
  const signal = AbortSignal.timeout(timeoutMs);
  let res: Response;
  try {
    if (/[?#]/.test(endpoint.baseUrl)) throw new Error("invalid base URL");
    res = await guardedFetch(fetch, resolve, entries, new URL(completionsUrl(endpoint.baseUrl)), {
      method: "POST",
      redirect: "error",
      signal,
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        ...(endpoint.apiKey && { authorization: `Bearer ${endpoint.apiKey}` }),
      },
      body: JSON.stringify({
        model: endpoint.model,
        messages,
        response_format: { type: "json_object" },
      }),
    });
  } catch (error) {
    if (error instanceof DestinationError) {
      throw new AiError(
        error.reason === "blocked_address"
          ? "Address blocked. Ask the instance owner to allow this destination under System → Internal destinations."
          : "Cannot resolve the model hostname. Check the base URL and the server's DNS settings.",
      );
    }
    if (signal.aborted) throw new AiError(`no answer within ${Math.round(timeoutMs / 1000)} s`);
    throw new AiError(
      `not reachable (${error instanceof Error ? error.message : String(error)})`.slice(0, 250),
    );
  }
  if (!res.ok) throw new AiError(await describeFailure(res));
  let body: unknown;
  try {
    body = JSON.parse(await readResponse(res, 1024 * 1024));
  } catch (error) {
    if (error instanceof AiError) throw error;
    if (signal.aborted) throw new AiError(`no answer within ${Math.round(timeoutMs / 1000)} s`);
    throw new AiError("the response is not JSON (is the address the API's base URL?)");
  }
  const content = (body as { choices?: { message?: { content?: unknown } }[] })?.choices?.[0]
    ?.message?.content;
  if (typeof content !== "string") {
    throw new AiError("the response has no message (is it an OpenAI-compatible API?)");
  }
  return content;
}

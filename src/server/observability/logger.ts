/**
 * Structured JSON logger with redaction.
 *
 * Never logs: secrets (keys/tokens/passwords/cookies) or private learner content
 * (prompts, responses, document text, answers). Such fields are replaced by a length marker.
 */

type Level = "debug" | "info" | "warn" | "error";
const ORDER: Record<Level | "silent", number> = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

const SECRET_KEY = /(api[_-]?key|token|secret|password|authorization|cookie|credential|service[_-]?role)/i;
const CONTENT_KEY =
  /^(prompt|response|answer|text|content|body|input|output|document|chunk|rawText|system)$/i;
const MAX_STRING = 500;
const MAX_DEPTH = 5;

export type LogContext = Record<string, unknown>;

export function redact(value: unknown, key = "", depth = 0): unknown {
  if (key && SECRET_KEY.test(key)) return "[redacted]";
  if (key && CONTENT_KEY.test(key)) {
    if (typeof value === "string") return `[redacted:${value.length} chars]`;
    if (value !== null && value !== undefined) return "[redacted]";
  }
  if (value instanceof Error) {
    return { name: value.name, message: truncate(value.message), code: (value as { code?: unknown }).code };
  }
  if (typeof value === "string") return truncate(value);
  if (depth >= MAX_DEPTH) return "[depth-limit]";
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, "", depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = redact(v, k, depth + 1);
    return out;
  }
  return value;
}

function truncate(s: string): string {
  return s.length > MAX_STRING ? `${s.slice(0, MAX_STRING)}…[+${s.length - MAX_STRING}]` : s;
}

export interface Logger {
  debug(msg: string, ctx?: LogContext): void;
  info(msg: string, ctx?: LogContext): void;
  warn(msg: string, ctx?: LogContext): void;
  error(msg: string, ctx?: LogContext): void;
  child(bindings: LogContext): Logger;
}

type Sink = (line: string, level: Level) => void;

const defaultSink: Sink = (line, level) => {
  if (level === "error" || level === "warn") process.stderr.write(line + "\n");
  else process.stdout.write(line + "\n");
};

export function createLogger(
  bindings: LogContext = {},
  opts: { level?: Level | "silent"; sink?: Sink } = {},
): Logger {
  const sink = opts.sink ?? defaultSink;
  const emit = (level: Level, msg: string, ctx?: LogContext) => {
    // Resolved per call: env files may be loaded after this module is imported (ESM hoisting).
    const minLevel = opts.level ?? ((process.env.LOG_LEVEL as Level | "silent" | undefined) || "info");
    if (ORDER[level] < (ORDER[minLevel] ?? ORDER.info)) return;
    const record = {
      ts: new Date().toISOString(),
      level,
      msg,
      ...(redact(bindings) as LogContext),
      ...(ctx ? (redact(ctx) as LogContext) : {}),
    };
    sink(JSON.stringify(record), level);
  };
  return {
    debug: (m, c) => emit("debug", m, c),
    info: (m, c) => emit("info", m, c),
    warn: (m, c) => emit("warn", m, c),
    error: (m, c) => emit("error", m, c),
    child: (b) => createLogger({ ...bindings, ...b }, opts),
  };
}

export const logger = createLogger({ service: "paw" });

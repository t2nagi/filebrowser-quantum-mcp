// Logger that writes to stderr only. stdout is reserved for JSON-RPC (design §5.5).

import { format } from "node:util";

export type LogLevel = "error" | "warn" | "info" | "debug";

const ORDER: Record<LogLevel, number> = { error: 0, warn: 1, info: 2, debug: 3 };

export interface Logger {
  error(message: string): void;
  warn(message: string): void;
  info(message: string): void;
  debug(message: string): void;
}

export function createLogger(
  level: LogLevel,
  write: (line: string) => void = defaultWrite,
): Logger {
  const threshold = ORDER[level];
  const emit = (lvl: LogLevel, message: string) => {
    if (ORDER[lvl] <= threshold) {
      write(`[filebrowser-quantum-mcp] ${lvl.toUpperCase()} ${message}\n`);
    }
  };
  return {
    error: (m) => emit("error", m),
    warn: (m) => emit("warn", m),
    info: (m) => emit("info", m),
    debug: (m) => emit("debug", m),
  };
}

function defaultWrite(line: string): void {
  process.stderr.write(line);
}

/**
 * Send console.log / info / debug to stderr so that dependencies cannot
 * corrupt the stdio JSON-RPC stream.
 */
export function redirectConsoleToStderr(): void {
  const toStderr = (...args: unknown[]) => {
    process.stderr.write(`${format(...args)}\n`);
  };
  console.log = toStderr;
  console.info = toStderr;
  console.debug = toStderr;
}

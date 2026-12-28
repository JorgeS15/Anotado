/**
 * Plain, one-line logs for `docker logs`: time, level, message and key=value details.
 * LOG_LEVEL: error, warn, info (default) or debug ("silent" turns them off, for tests).
 */

export type Level = 'error' | 'warn' | 'info' | 'debug';
const ORDER: Record<Level | 'silent', number> = { silent: -1, error: 0, warn: 1, info: 2, debug: 3 };

export interface Logger {
  error(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  info(message: string, fields?: Record<string, unknown>): void;
  debug(message: string, fields?: Record<string, unknown>): void;
  enabled(level: Level): boolean;
}

function format(value: unknown): string {
  if (value instanceof Error) return JSON.stringify(value.message);
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return /^[\w.:/@+-]*$/.test(text) ? text : JSON.stringify(text);
}

export function createLogger(level: string = process.env.LOG_LEVEL ?? 'info'): Logger {
  const threshold = ORDER[(level.toLowerCase() as Level) in ORDER ? (level.toLowerCase() as Level) : 'info'];
  const write = (lvl: Level) => (message: string, fields: Record<string, unknown> = {}) => {
    if (ORDER[lvl] > threshold) return;
    const details = Object.entries(fields)
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .map(([k, v]) => `${k}=${format(v)}`)
      .join(' ');
    const line = `${new Date().toISOString()} ${lvl.toUpperCase().padEnd(5)} ${message}${details ? ' ' + details : ''}`;
    (lvl === 'error' ? console.error : lvl === 'warn' ? console.warn : console.log)(line);
    const stack = fields.error instanceof Error ? fields.error.stack : undefined;
    if (stack && lvl === 'error') console.error(stack);
  };
  return {
    error: write('error'),
    warn: write('warn'),
    info: write('info'),
    debug: write('debug'),
    enabled: (lvl) => ORDER[lvl] <= threshold,
  };
}

/** A short description of a browser for the logs: "Chrome/Android", "Firefox/Windows". */
export function shortAgent(userAgent = ''): string {
  const browser = /Edg\//.test(userAgent)
    ? 'Edge'
    : /Firefox\//.test(userAgent)
      ? 'Firefox'
      : /Chrome\//.test(userAgent)
        ? 'Chrome'
        : /Safari\//.test(userAgent)
          ? 'Safari'
          : userAgent.split(/[\s/]/)[0] || '?';
  const os = /Android/.test(userAgent)
    ? 'Android'
    : /iPhone|iPad/.test(userAgent)
      ? 'iOS'
      : /Windows/.test(userAgent)
        ? 'Windows'
        : /Mac OS X/.test(userAgent)
          ? 'macOS'
          : /Linux/.test(userAgent)
            ? 'Linux'
            : '';
  return os ? `${browser}/${os}` : browser;
}

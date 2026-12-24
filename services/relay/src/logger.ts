import { Writable } from 'node:stream';
import type { FastifyServerOptions } from 'fastify';

export const REDACT_PATHS: readonly string[] = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
  '*.password',
  '*.secret',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.idToken',
  '*.otp',
  '*.code',
  '*.clientSecret',
  '*.privateKey',
  '*.masterKey',
  '*.wrappedDek',
  '*.encryptedSecret',
  '*.apiKey',
  '*.access_token',
  '*.refresh_token',
  '*.jwt',
  '*.localpart',
  '*.policySecret',
];

/**
 * Value-level scrubbing stream that sits underneath Pino so even an accidental string
 * interpolation of a configured secret (e.g. inside an Error message) can never reach any sink.
 */
export function createRedactingStream(
  secrets: readonly string[],
  destination: NodeJS.WritableStream = process.stdout,
): Writable {
  const needles = secrets.filter((s) => s.length >= 6);
  return new Writable({
    write(chunk, _encoding, callback) {
      let line = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
      for (const needle of needles) {
        if (line.includes(needle)) {
          line = line.replaceAll(needle, '[REDACTED]');
        }
      }
      destination.write(line, 'utf8', callback);
    },
  });
}

export interface LoggerBuildOptions {
  readonly level: string;
  readonly secrets: readonly string[];
  readonly destination?: NodeJS.WritableStream;
}

export type RelayLoggerOptions = NonNullable<Exclude<FastifyServerOptions['logger'], boolean>>;

export function createLoggerOptions(options: LoggerBuildOptions): RelayLoggerOptions {
  return {
    level: options.level,
    redact: {
      paths: [...REDACT_PATHS],
      censor: '[REDACTED]',
    },
    stream: createRedactingStream(options.secrets, options.destination ?? process.stdout),
    serializers: {
      req(req) {
        return {
          method: req.method,
          url: req.url,
          remoteAddress: req.ip,
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  };
}

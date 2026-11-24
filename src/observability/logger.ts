import pino from 'pino';
import { env } from '../config/env';

const isProduction = env.NODE_ENV === 'production';

export const logger = pino({
  level: env.LOG_LEVEL,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'body.password',
      'body.otp',
      'body.refreshToken',
      'body.token',
      'otp',
      'refreshToken',
      'accessToken',
      'smtpPassword',
      '*.password',
      '*.otp',
      '*.token'
    ],
    remove: true
  },
  transport:
    !isProduction && env.NODE_ENV !== 'test'
      ? {
          target: 'pino-pretty',
          options: {
            colorize: true,
            translateTime: 'SYS:yyyy-mm-dd HH:MM:ss.l',
            ignore: 'pid,hostname'
          }
        }
      : undefined
});


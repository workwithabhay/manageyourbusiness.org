import dotenv from 'dotenv';
import path from 'path';
import { z } from 'zod';

// Load environment variables based on NODE_ENV
const nodeEnv = process.env.NODE_ENV || 'development';
if (nodeEnv === 'test') {
  dotenv.config({ path: path.resolve(process.cwd(), '.env.test') });
} else {
  dotenv.config({ path: path.resolve(process.cwd(), '.env') });
}

const booleanEnv = (defaultValue: boolean) =>
  z.preprocess((val) => {
    if (typeof val === 'boolean') return val;
    if (typeof val === 'string') {
      const normalized = val.trim().toLowerCase();
      if (normalized === 'true' || normalized === '1' || normalized === 'yes') return true;
      if (normalized === 'false' || normalized === '0' || normalized === 'no' || normalized === '') return false;
    }
    return val;
  }, z.boolean().default(defaultValue));

const baseEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(5000),
  API_BASE_URL: z.string().default('http://localhost:5000/api/v1'),
  FRONTEND_URL: z.string().default('http://localhost:3000'),

  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),

  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
  JWT_ISSUER: z.string().default('mbackend-platform'),
  JWT_AUDIENCE: z.string().default('mbackend-client'),
  ACCESS_TOKEN_TTL: z.string().default('15m'),
  SESSION_MAX_LIFETIME_HOURS: z.coerce.number().default(24),

  OTP_EXPIRY_MINUTES: z.coerce.number().default(5),
  OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().default(60),
  OTP_MAX_ATTEMPTS: z.coerce.number().default(5),
  OTP_MAX_HOURLY_SENDS: z.coerce.number().default(5),

  SUPER_ADMIN_EMAIL: z.string().email('SUPER_ADMIN_EMAIL must be a valid email'),
  SUPER_ADMIN_EMAILS: z.string().optional(),

  EMAIL_PROVIDER: z.enum(['gmail', 'zepto', 'mock']).default('gmail'),
  SMTP_HOST: z.string().default('smtp.gmail.com'),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_SECURE: booleanEnv(false),
  SMTP_USER: z.string().default('user@gmail.com'),
  SMTP_PASSWORD: z.string().default('password'),
  SMTP_FROM_EMAIL: z.string().email().default('no-reply@mbackend.com'),
  SMTP_FROM_NAME: z.string().default('MBackend SaaS'),

  ZEPTO_API_URL: z.string().optional(),
  ZEPTO_BOUNCE_ADDRESS: z.string().optional(),
  ZEPTO_SEND_MAIL_TOKEN: z.string().optional(),

  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  COOKIE_SECRET: z.string().min(16).default('development-cookie-secret-min-16-chars'),
  COOKIE_DOMAIN: z.string().default('localhost'),
  COOKIE_SECURE: booleanEnv(false),

  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),

  PRIVATE_STORAGE_DIR: z.string().default(
    process.env.VERCEL === '1'
      ? path.resolve('/tmp', 'storage/private')
      : path.resolve(process.cwd(), 'storage/private')
  ),
  PAYMENT_PROOF_MAX_BYTES: z.coerce.number().int().positive().default(5 * 1024 * 1024),
  PAYMENT_LINK_EXPIRY_HOURS: z.coerce.number().int().positive().default(168),
  MEDIA_SIGNED_URL_TTL_SECONDS: z.coerce.number().int().positive().default(300),

  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info')
});

const placeholderPatterns = [
  'your-super-secure',
  'development',
  'placeholder',
  'test-',
  'password',
  'change-me'
];

export const envSchema = baseEnvSchema.superRefine((data, ctx) => {
  if (data.NODE_ENV === 'production') {
    // 1. JWT Secrets: No development placeholders allowed
    if (placeholderPatterns.some((pattern) => data.JWT_ACCESS_SECRET.toLowerCase().includes(pattern))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_ACCESS_SECRET'],
        message: 'Production JWT_ACCESS_SECRET cannot use placeholder or development strings.'
      });
    }

    if (placeholderPatterns.some((pattern) => data.JWT_REFRESH_SECRET.toLowerCase().includes(pattern))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_REFRESH_SECRET'],
        message: 'Production JWT_REFRESH_SECRET cannot use placeholder or development strings.'
      });
    }

    if (data.JWT_ACCESS_SECRET === data.JWT_REFRESH_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_REFRESH_SECRET'],
        message: 'JWT_REFRESH_SECRET must be distinct from JWT_ACCESS_SECRET.'
      });
    }

    // 2. Cookie Security: Must be explicitly secure and configured for production domain
    if (!data.COOKIE_SECURE) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['COOKIE_SECURE'],
        message: 'COOKIE_SECURE must be explicitly set to true in production.'
      });
    }

    if (data.COOKIE_DOMAIN === 'localhost' || data.COOKIE_DOMAIN.includes('127.0.0.1')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['COOKIE_DOMAIN'],
        message: 'COOKIE_DOMAIN cannot be localhost in production.'
      });
    }

    if (data.COOKIE_SECRET.length < 32 || placeholderPatterns.some((p) => data.COOKIE_SECRET.toLowerCase().includes(p))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['COOKIE_SECRET'],
        message: 'Production COOKIE_SECRET must be at least 32 characters and cannot use default placeholders.'
      });
    }

    // 3. CORS Origins: No localhost or 127.0.0.1 allowed in production
    const origins = data.CORS_ORIGINS.split(',').map((o) => o.trim());
    for (const origin of origins) {
      if (origin.includes('localhost') || origin.includes('127.0.0.1')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['CORS_ORIGINS'],
          message: `Production CORS_ORIGINS cannot contain localhost or loopback addresses (${origin}).`
        });
      }
    }

    // 4. Email Provider Credentials in Production
    if (data.EMAIL_PROVIDER === 'gmail') {
      if (data.SMTP_USER === 'user@gmail.com' || data.SMTP_USER.includes('example.com')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['SMTP_USER'],
          message: 'Production SMTP_USER must be a real configured mailbox.'
        });
      }
      if (data.SMTP_PASSWORD === 'password' || data.SMTP_PASSWORD.includes('placeholder')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['SMTP_PASSWORD'],
          message: 'Production SMTP_PASSWORD must be a valid Google App Password.'
        });
      }
    } else if (data.EMAIL_PROVIDER === 'zepto') {
      if (!data.ZEPTO_SEND_MAIL_TOKEN || data.ZEPTO_SEND_MAIL_TOKEN.trim().length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['ZEPTO_SEND_MAIL_TOKEN'],
          message: 'ZEPTO_SEND_MAIL_TOKEN is required when using ZeptoMail in production.'
        });
      }
    }

    // 5. Database URI: Disallow local database in production
    if (data.MONGODB_URI.includes('localhost') || data.MONGODB_URI.includes('127.0.0.1')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['MONGODB_URI'],
        message: 'Production MONGODB_URI cannot point to localhost.'
      });
    }
  }
});

const parseResult = envSchema.safeParse(process.env);

if (!parseResult.success) {
  console.error('❌ Environment validation failed:');
  console.error(JSON.stringify(parseResult.error.format(), null, 2));
  if (process.env.NODE_ENV !== 'test' && process.env.VERCEL !== '1') {
    process.exit(1);
  }
  throw new Error('Environment validation failed');
}

export const env = parseResult.data;
export type Env = z.infer<typeof envSchema>;

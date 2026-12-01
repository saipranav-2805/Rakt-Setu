import crypto from 'crypto';

export type OtpProviderName = 'twilio_whatsapp' | 'meta_cloud' | 'console' | 'demo';

export type NotifyProviderName =
  | 'mock'
  | 'twilio_whatsapp'
  | 'twilio'
  | 'whatsapp_cloud'
  | 'meta_cloud'
  | 'sms';

export type CookieSameSite = 'none' | 'lax' | 'strict';

const VALID_COOKIE_SAME_SITE: readonly CookieSameSite[] = ['none', 'lax', 'strict'];

const VALID_OTP_PROVIDERS: readonly OtpProviderName[] = [
  'twilio_whatsapp',
  'meta_cloud',
  'console',
  'demo'
];

const VALID_NOTIFY_PROVIDERS: readonly NotifyProviderName[] = [
  'mock',
  'twilio_whatsapp',
  'twilio',
  'whatsapp_cloud',
  'meta_cloud',
  'sms'
];

const DEFAULT_TWILIO_WHATSAPP_FROM = 'whatsapp:+14155238886';
const DEFAULT_OTP_TTL_SECONDS = 300;

/**
 * Ephemeral per-process random secrets generated via CSPRNG for development/test
 * when env secrets are omitted. Never used in NODE_ENV=production.
 */
const ephemeralSecrets = {
  otpHmacSecret: crypto.randomBytes(32).toString('hex'),
  jwtAccessSecret: crypto.randomBytes(32).toString('hex'),
  jwtRefreshSecret: crypto.randomBytes(32).toString('hex')
};

function getNodeEnv(): string {
  return (process.env.NODE_ENV || 'development').trim();
}

function isProdEnv(nodeEnv = getNodeEnv()): boolean {
  return nodeEnv === 'production';
}

function resolveSecret(
  envKey: 'OTP_HMAC_SECRET' | 'JWT_ACCESS_SECRET' | 'JWT_REFRESH_SECRET',
  ephemeralFallback: string
): string {
  const raw = process.env[envKey]?.trim() || '';
  if (isProdEnv()) {
    if (raw.length < 32) {
      throw new Error(
        `Invalid configuration: ${envKey} must be set and at least 32 characters in production`
      );
    }
    return raw;
  }
  return raw.length > 0 ? raw : ephemeralFallback;
}

export function resolveOtpProvider(nodeEnv = getNodeEnv()): OtpProviderName {
  const raw = process.env.OTP_PROVIDER?.trim().toLowerCase();
  if (!raw) {
    return isProdEnv(nodeEnv) ? 'twilio_whatsapp' : 'console';
  }
  if (!VALID_OTP_PROVIDERS.includes(raw as OtpProviderName)) {
    throw new Error(
      `Invalid configuration: OTP_PROVIDER="${raw}" must be one of ${VALID_OTP_PROVIDERS.join(', ')}`
    );
  }
  return raw as OtpProviderName;
}

export function resolveNotifyProvider(): NotifyProviderName {
  const raw = (
    process.env.NOTIFY_PROVIDER?.trim() ||
    process.env.NOTIFICATION_PROVIDER?.trim() ||
    ''
  ).toLowerCase();
  if (!raw) {
    return 'mock';
  }
  if (!VALID_NOTIFY_PROVIDERS.includes(raw as NotifyProviderName)) {
    throw new Error(
      `Invalid configuration: NOTIFY_PROVIDER="${raw}" must be one of ${VALID_NOTIFY_PROVIDERS.join(', ')}`
    );
  }
  return raw as NotifyProviderName;
}

export function resolveOtpTtlSeconds(): number {
  const raw = process.env.OTP_TTL_SECONDS?.trim();
  if (!raw) {
    return DEFAULT_OTP_TTL_SECONDS;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`Invalid configuration: OTP_TTL_SECONDS="${raw}" must be a positive integer`);
  }
  return parsed;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw?.trim()) return fallback;
  const parsed = parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseCommaList(raw: string | undefined): string[] {
  if (!raw?.trim()) return [];
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

export function resolveCookieSameSite(nodeEnv = getNodeEnv()): CookieSameSite {
  const raw = process.env.COOKIE_SAME_SITE?.trim().toLowerCase();
  if (!raw) {
    return isProdEnv(nodeEnv) ? 'none' : 'lax';
  }
  if (!VALID_COOKIE_SAME_SITE.includes(raw as CookieSameSite)) {
    throw new Error(
      `Invalid configuration: COOKIE_SAME_SITE="${raw}" must be one of ${VALID_COOKIE_SAME_SITE.join(', ')}`
    );
  }
  return raw as CookieSameSite;
}

export function resolveCorsPreviewRegex(): RegExp | null {
  const raw = process.env.CORS_ORIGIN_PREVIEW_REGEX?.trim();
  if (!raw) return null;
  try {
    return new RegExp(raw);
  } catch {
    throw new Error(`Invalid configuration: CORS_ORIGIN_PREVIEW_REGEX="${raw}" is not a valid RegExp`);
  }
}

export interface ValidatedEnv {
  readonly nodeEnv: string;
  readonly isProduction: boolean;
  readonly port: number;
  readonly mongodbUri: string;
  readonly corsOrigin: string;
  readonly corsOrigins: string[];
  readonly clientOrigin: string;
  readonly clientOrigins: string[];
  readonly corsPreviewRegex: RegExp | null;
  readonly runWorkerInApi: boolean;
  readonly cookieSameSite: CookieSameSite;
  readonly appBaseUrl: string;
  readonly otpHmacSecret: string;
  readonly jwtAccessSecret: string;
  readonly jwtRefreshSecret: string;
  readonly jwtAccessExpiresIn: string;
  readonly jwtRefreshExpiresIn: string;
  readonly otpTtlSeconds: number;
  readonly otpProvider: OtpProviderName;
  readonly notifyProvider: NotifyProviderName;
  readonly allowRealSendToSeeded: boolean;
  readonly publicApiUrl: string;
  readonly twilioAccountSid: string;
  readonly twilioAuthToken: string;
  readonly twilioWhatsappFrom: string;
  readonly twilioSandboxJoinCode: string;
  readonly twilioOtpContentSid: string;
  readonly twilioSmsNumber: string;
  readonly whatsappCloudApiUrl: string;
  readonly whatsappPhoneNumberId: string;
  readonly whatsappAccessToken: string;
  readonly whatsappOtpTemplateName: string;
  readonly whatsappWebhookVerifyToken: string;
  readonly whatsappAppSecret: string;
  readonly demoEnabled: boolean;
  readonly demoMode: boolean;
  readonly demoWaveSeconds: number;
  readonly demoMaxConcurrentScenarios: number;
  readonly fastForwardWaveSeconds: number;
  readonly adminPhones: string[];
}

/**
 * Live validated environment accessor. Uses getters so tests mutating process.env
 * see updated values immediately while production enforces strict secret checks.
 */
export const env: ValidatedEnv = {
  get nodeEnv(): string {
    return getNodeEnv();
  },
  get isProduction(): boolean {
    return isProdEnv();
  },
  get port(): number {
    return parsePositiveInt(process.env.PORT, 5000);
  },
  get mongodbUri(): string {
    return (
      process.env.MONGODB_URI?.trim() ||
      process.env.MONGO_URI?.trim() ||
      'mongodb://localhost:27017/raktsetu'
    );
  },
  get corsOrigin(): string {
    return process.env.CORS_ORIGIN?.trim() || process.env.CLIENT_ORIGIN?.trim() || '';
  },
  get corsOrigins(): string[] {
    const raw = process.env.CORS_ORIGIN?.trim() || process.env.CLIENT_ORIGIN?.trim();
    const origins = parseCommaList(raw);
    if (origins.length > 0) return origins;
    return isProdEnv() ? [] : ['http://localhost:3000', 'http://localhost:5173'];
  },
  get clientOrigin(): string {
    return process.env.CORS_ORIGIN?.trim() || process.env.CLIENT_ORIGIN?.trim() || '';
  },
  get clientOrigins(): string[] {
    const raw = process.env.CORS_ORIGIN?.trim() || process.env.CLIENT_ORIGIN?.trim();
    const origins = parseCommaList(raw);
    if (origins.length > 0) return origins;
    return isProdEnv() ? [] : ['http://localhost:3000', 'http://localhost:5173'];
  },
  get corsPreviewRegex(): RegExp | null {
    return resolveCorsPreviewRegex();
  },
  get runWorkerInApi(): boolean {
    return process.env.RUN_WORKER_IN_API?.trim().toLowerCase() !== 'false';
  },
  get cookieSameSite(): CookieSameSite {
    return resolveCookieSameSite();
  },
  get appBaseUrl(): string {
    return (
      process.env.APP_BASE_URL?.trim() ||
      parseCommaList(process.env.CORS_ORIGIN)[0] ||
      parseCommaList(process.env.CLIENT_ORIGIN)[0] ||
      process.env.CLIENT_URL?.trim() ||
      'http://localhost:5173'
    );
  },
  get otpHmacSecret(): string {
    return resolveSecret('OTP_HMAC_SECRET', ephemeralSecrets.otpHmacSecret);
  },
  get jwtAccessSecret(): string {
    return resolveSecret('JWT_ACCESS_SECRET', ephemeralSecrets.jwtAccessSecret);
  },
  get jwtRefreshSecret(): string {
    return resolveSecret('JWT_REFRESH_SECRET', ephemeralSecrets.jwtRefreshSecret);
  },
  get jwtAccessExpiresIn(): string {
    return process.env.JWT_ACCESS_EXPIRES_IN?.trim() || '15m';
  },
  get jwtRefreshExpiresIn(): string {
    return process.env.JWT_REFRESH_EXPIRES_IN?.trim() || '7d';
  },
  get otpTtlSeconds(): number {
    return resolveOtpTtlSeconds();
  },
  get otpProvider(): OtpProviderName {
    return resolveOtpProvider();
  },
  get notifyProvider(): NotifyProviderName {
    return resolveNotifyProvider();
  },
  get allowRealSendToSeeded(): boolean {
    return process.env.ALLOW_REAL_SEND_TO_SEEDED?.trim().toLowerCase() === 'true';
  },
  get publicApiUrl(): string {
    return process.env.PUBLIC_API_URL?.trim() || '';
  },
  get twilioAccountSid(): string {
    return process.env.TWILIO_ACCOUNT_SID?.trim() || '';
  },
  get twilioAuthToken(): string {
    return process.env.TWILIO_AUTH_TOKEN?.trim() || '';
  },
  get twilioWhatsappFrom(): string {
    return (
      process.env.TWILIO_WHATSAPP_FROM?.trim() ||
      process.env.TWILIO_WHATSAPP_NUMBER?.trim() ||
      DEFAULT_TWILIO_WHATSAPP_FROM
    );
  },
  get twilioSandboxJoinCode(): string {
    return process.env.TWILIO_SANDBOX_JOIN_CODE?.trim() || '';
  },
  get twilioOtpContentSid(): string {
    return process.env.TWILIO_OTP_CONTENT_SID?.trim() || '';
  },
  get twilioSmsNumber(): string {
    return process.env.TWILIO_SMS_NUMBER?.trim() || '';
  },
  get whatsappCloudApiUrl(): string {
    return process.env.WHATSAPP_CLOUD_API_URL?.trim() || 'https://graph.facebook.com/v20.0';
  },
  get whatsappPhoneNumberId(): string {
    return process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() || '';
  },
  get whatsappAccessToken(): string {
    return process.env.WHATSAPP_ACCESS_TOKEN?.trim() || '';
  },
  get whatsappOtpTemplateName(): string {
    return process.env.WHATSAPP_OTP_TEMPLATE_NAME?.trim() || 'otp_verification';
  },
  get whatsappWebhookVerifyToken(): string {
    return process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim() || '';
  },
  get whatsappAppSecret(): string {
    return process.env.WHATSAPP_APP_SECRET?.trim() || '';
  },
  get demoEnabled(): boolean {
    return (
      process.env.DEMO_ENABLED?.trim().toLowerCase() === 'true' ||
      process.env.DEMO_MODE?.trim().toLowerCase() === 'true'
    );
  },
  get demoMode(): boolean {
    return env.demoEnabled;
  },
  get demoWaveSeconds(): number {
    const raw =
      process.env.DEMO_WAVE_SECONDS?.trim() || process.env.FAST_FORWARD_WAVE_SECONDS?.trim();
    return parsePositiveInt(raw, 6);
  },
  get demoMaxConcurrentScenarios(): number {
    return parsePositiveInt(process.env.DEMO_MAX_CONCURRENT_SCENARIOS, 10);
  },
  get fastForwardWaveSeconds(): number {
    return env.demoWaveSeconds;
  },
  get adminPhones(): string[] {
    return parseCommaList(process.env.ADMIN_PHONES);
  }
};

export function getEnv(): ValidatedEnv {
  return env;
}

/**
 * Validates required configuration at server boot.
 * Fails fast in NODE_ENV=production if OTP_PROVIDER=console, if any secret is
 * missing or shorter than 32 characters, or if CORS_ORIGIN / CLIENT_ORIGIN is missing.
 */
export function validateEnv(): ValidatedEnv {
  const nodeEnv = getNodeEnv();
  const provider = resolveOtpProvider(nodeEnv);
  resolveOtpTtlSeconds();
  resolveNotifyProvider();
  resolveCookieSameSite(nodeEnv);
  resolveCorsPreviewRegex();

  if (isProdEnv(nodeEnv)) {
    const errors: string[] = [];

    if (provider === 'console') {
      errors.push('OTP_PROVIDER="console" is forbidden when NODE_ENV=production');
    }

    for (const key of ['OTP_HMAC_SECRET', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'] as const) {
      const value = process.env[key]?.trim() || '';
      if (value.length < 32) {
        errors.push(`${key} is required and must be at least 32 characters in production`);
      }
    }

    if (!process.env.CORS_ORIGIN?.trim() && !process.env.CLIENT_ORIGIN?.trim()) {
      errors.push('CORS_ORIGIN (or CLIENT_ORIGIN) is required in production');
    }

    if (errors.length > 0) {
      throw new Error(`Environment validation failed:\n- ${errors.join('\n- ')}`);
    }
  }

  return env;
}

export const OTP_TTL_SECONDS = resolveOtpTtlSeconds();
export const OTP_PROVIDER = resolveOtpProvider();
export const TWILIO_WHATSAPP_FROM =
  process.env.TWILIO_WHATSAPP_FROM?.trim() ||
  process.env.TWILIO_WHATSAPP_NUMBER?.trim() ||
  DEFAULT_TWILIO_WHATSAPP_FROM;
export const TWILIO_SANDBOX_JOIN_CODE = process.env.TWILIO_SANDBOX_JOIN_CODE?.trim() || '';
export const DEMO_ENABLED = env.demoEnabled;
export const DEMO_MODE = env.demoEnabled;

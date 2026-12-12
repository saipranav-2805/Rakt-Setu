import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Lock,
  Mail,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import {
  ApiError,
  AuthUser,
  PublicOtpConfig,
  authAPI,
  configAPI,
  setAuthSession,
} from '../services/api';

export interface OtpVerifiedResult {
  accessToken: string;
  user: AuthUser;
  phone: string;
  code: string;
}

export interface OtpVerificationProps {
  phone: string;
  onPhoneChange: (phone: string) => void;
  purpose: 'login' | 'register';
  name?: string;
  role?: 'requester' | 'donor';
  onVerified: (result: OtpVerifiedResult) => void;
  publicConfig?: PublicOtpConfig | null;
  verified?: boolean;
  onResetVerification?: () => void;
  verifyButtonLabel?: string;
  phoneLabel?: string;
  disabled?: boolean;
  /** 'split' puts phone and email side by side on wider screens, for forms that must fit one screen. */
  layout?: 'stack' | 'split';
}

type ErrorKind =
  | 'member'
  | 'cooldown'
  | 'rate_limit'
  | 'locked'
  | 'expired'
  | 'invalid'
  | 'generic';

interface OtpAlertState {
  kind: ErrorKind;
  message: string;
  attemptsLeft?: number;
}

/** Indian mobile numbers: the +91 prefix is fixed in the UI, the user types only 10 digits. */
export function localDigits(phone: string): string {
  const trimmed = phone.trim();
  // Stored values carry the +91 prefix; strip exactly that, never a leading 9 or 1 the user typed.
  if (trimmed.startsWith('+91')) return trimmed.slice(3).replace(/\D/g, '').slice(0, 10);
  const digits = trimmed.replace(/\D/g, '');
  return (digits.length > 10 && digits.startsWith('91') ? digits.slice(2) : digits).slice(0, 10);
}

/** What the user typed in the local field (formatted with a space), reduced to at most 10 digits. */
function typedDigits(value: string): string {
  return value.replace(/\D/g, '').slice(0, 10);
}

function formatLocal(digits: string): string {
  return digits.length > 5 ? `${digits.slice(0, 5)} ${digits.slice(5)}` : digits;
}

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  if (mins <= 0) return `${rem}s`;
  return `${mins}m ${rem.toString().padStart(2, '0')}s`;
}

export default function OtpVerification({
  phone,
  onPhoneChange,
  purpose,
  name,
  role,
  onVerified,
  publicConfig,
  verified = false,
  onResetVerification,
  verifyButtonLabel = 'Verify code',
  phoneLabel = 'Mobile number',
  disabled = false,
  layout = 'stack',
}: OtpVerificationProps) {
  const [internalConfig, setInternalConfig] = useState<PublicOtpConfig | null>(null);
  const config = publicConfig !== undefined ? publicConfig : internalConfig;

  const [digits, setDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [otpSent, setOtpSent] = useState(false);
  const [maskedPhone, setMaskedPhone] = useState<string>('');
  const [email, setEmail] = useState('');
  const emailInputId = useId();
  // Codes are emailed unless the server says otherwise, so the form is right even while the server is still waking up.
  const usesEmail = !config || config.otpChannel === 'email';
  const [demoOtpHint, setDemoOtpHint] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [lockSeconds, setLockSeconds] = useState(0);
  const [alert, setAlert] = useState<OtpAlertState | null>(null);

  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const phoneInputId = useId();
  const alertId = useId();

  // Fetch public config only if caller didn't supply publicConfig prop
  useEffect(() => {
    if (publicConfig !== undefined) return;
    let active = true;
    configAPI
      .getPublic()
      .then((res) => {
        if (active) setInternalConfig(res.data);
      })
      .catch(() => {
        // Non-fatal: component still functions with default channel UI
      });
    return () => {
      active = false;
    };
  }, [publicConfig]);

  // 1-second resend cooldown timer
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  // 1-second lockout / rate-limit countdown timer
  useEffect(() => {
    if (lockSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setLockSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lockSeconds]);

  const code = digits.join('');

  const handlePhoneInput = (nextPhone: string) => {
    onPhoneChange(nextPhone);
    if (otpSent) {
      setOtpSent(false);
      setMaskedPhone('');
      setDemoOtpHint(null);
      setDigits(['', '', '', '', '', '']);
    }
    setAlert(null);
    if (verified) {
      onResetVerification?.();
    }
  };

  const applyApiError = (err: ApiError) => {
    const codeStr = err.code;
    if (codeStr === 'ALREADY_REGISTERED' || codeStr === 'EMAIL_IN_USE') {
      setAlert({
        kind: 'member',
        message: err.message || 'You’re already a member. Sign in instead.',
      });
      return;
    }
    if (codeStr === 'OTP_LOCKED') {
      if (typeof err.retryAfterSeconds === 'number' && err.retryAfterSeconds > 0) {
        setLockSeconds(err.retryAfterSeconds);
      }
      setAlert({
        kind: 'locked',
        message:
          err.message ||
          'Too many failed attempts. Verification is locked for 15 minutes.',
      });
      return;
    }

    if (codeStr === 'OTP_RATE_LIMITED') {
      if (typeof err.retryAfterSeconds === 'number' && err.retryAfterSeconds > 0) {
        setLockSeconds(err.retryAfterSeconds);
      }
      setAlert({
        kind: 'rate_limit',
        message:
          err.message || 'Too many OTP requests. Please wait before trying again.',
      });
      return;
    }

    if (codeStr === 'OTP_COOLDOWN') {
      if (typeof err.retryAfterSeconds === 'number' && err.retryAfterSeconds > 0) {
        setCooldown(err.retryAfterSeconds);
      }
      setAlert({
        kind: 'cooldown',
        message: err.message || 'Please wait before requesting another code.',
      });
      return;
    }

    if (codeStr === 'OTP_EXPIRED') {
      setAlert({
        kind: 'expired',
        message:
          err.message || 'Your verification code has expired. Please request a new code.',
      });
      return;
    }

    if (codeStr === 'OTP_INVALID') {
      setAlert({
        kind: 'invalid',
        attemptsLeft: err.attemptsLeft,
        message: err.message || 'Invalid verification code.',
      });
      return;
    }

    setAlert({
      kind: 'generic',
      message: err.message || 'Something went wrong. Please try again.',
    });
  };

  const handleSendOtp = async () => {
    const local = localDigits(phone);
    if (!/^[6-9]\d{9}$/.test(local)) {
      setAlert({ kind: 'generic', message: 'Enter your 10-digit mobile number.' });
      return;
    }
    const trimmed = `+91${local}`;
    if (usesEmail && email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setAlert({ kind: 'generic', message: 'That email address doesn’t look right. Check it and try again.' });
      return;
    }

    setSending(true);
    setAlert(null);

    try {
      const res = await authAPI.sendOtp(trimmed, purpose, usesEmail ? email.trim() || undefined : undefined);
      if (res.data.success) {
        setOtpSent(true);
        setMaskedPhone(res.data.maskedEmail || res.data.maskedPhone || trimmed);
        setDemoOtpHint(res.data.demoOtp || null);
        setCooldown(res.data.cooldownSeconds ?? 30);
        setDigits(['', '', '', '', '', '']);
        window.setTimeout(() => {
          inputRefs.current[0]?.focus();
        }, 50);
      } else {
        setAlert({ kind: 'generic', message: 'Failed to send verification code.' });
      }
    } catch (err) {
      applyApiError(err as ApiError);
    } finally {
      setSending(false);
    }
  };

  const handleVerify = async () => {
    if (code.length !== 6) {
      setAlert({
        kind: 'generic',
        message: 'Please enter all 6 digits of your verification code.',
      });
      return;
    }

    setVerifying(true);
    setAlert(null);

    try {
      const trimmedName = name?.trim();
      const res = await authAPI.verifyOtp({
        phone: `+91${localDigits(phone)}`,
        code,
        purpose,
        ...(trimmedName && trimmedName.length >= 2 ? { name: trimmedName } : {}),
        ...(role ? { role } : {}),
      });
      const data = res.data;
      if (!data.accessToken || !data.user) {
        throw new Error('Verification succeeded without session token.');
      }

      setAuthSession(data.accessToken, data.user);
      onVerified({
        accessToken: data.accessToken,
        user: data.user,
        phone: `+91${localDigits(phone)}`,
        code,
      });
    } catch (err) {
      applyApiError(err as ApiError);
    } finally {
      setVerifying(false);
    }
  };

  const handleDigitChange = (index: number, rawValue: string) => {
    const cleaned = rawValue.replace(/\D/g, '');
    if (!cleaned) {
      const next = [...digits];
      next[index] = '';
      setDigits(next);
      return;
    }

    // Handles iOS/Android autofill or pasting multiple digits into one box
    if (cleaned.length > 1) {
      const next = [...digits];
      const start = cleaned.length >= 6 ? 0 : index;
      for (let offset = 0; offset < cleaned.length && start + offset < 6; offset++) {
        next[start + offset] = cleaned[offset];
      }
      setDigits(next);
      const focusIdx = Math.min(5, start + cleaned.length - 1);
      inputRefs.current[focusIdx]?.focus();
      return;
    }

    const next = [...digits];
    next[index] = cleaned;
    setDigits(next);
    if (index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleDigitKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (digits[index]) {
        const next = [...digits];
        next[index] = '';
        setDigits(next);
      } else if (index > 0) {
        const next = [...digits];
        next[index - 1] = '';
        setDigits(next);
        inputRefs.current[index - 1]?.focus();
      }
      e.preventDefault();
      return;
    }

    if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      inputRefs.current[index - 1]?.focus();
      return;
    }

    if (e.key === 'ArrowRight' && index < 5) {
      e.preventDefault();
      inputRefs.current[index + 1]?.focus();
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      if (code.length === 6 && !verifying) {
        handleVerify();
      }
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    e.preventDefault();
    const next = ['', '', '', '', '', ''];
    for (let i = 0; i < pasted.length; i++) {
      next[i] = pasted[i];
    }
    setDigits(next);
    const focusIdx = Math.min(5, pasted.length - 1);
    inputRefs.current[focusIdx]?.focus();
  };

  if (verified) {
    return (
      <div className="notice notice-ok items-center justify-between flex-wrap step-enter">
        <div className="flex items-center gap-3 min-w-0">
          <CheckCircle2 className="w-5 h-5 flex-shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <div className="font-semibold">{usesEmail ? 'Email verified' : 'Number verified'}</div>
            <div className="text-[13px] break-all">{maskedPhone || `+91 ${formatLocal(localDigits(phone))}`}</div>
          </div>
        </div>
        {onResetVerification && (
          <button
            type="button"
            onClick={() => {
              setOtpSent(false);
              setDigits(['', '', '', '', '', '']);
              setAlert(null);
              onResetVerification();
            }}
            className="text-[13px] font-semibold underline underline-offset-2"
          >
            Use a different number
          </button>
        )}
      </div>
    );
  }

  const sendLabel = sending
    ? 'Sending…'
    : cooldown > 0
    ? `Resend in ${cooldown}s`
    : otpSent
    ? 'Send a new code'
    : usesEmail
    ? 'Email me a code'
    : 'Send me a code';

  const local = localDigits(phone);

  return (
    <div className="space-y-5">
      {(config?.otpChannel === 'console' || config?.otpChannel === 'demo') && (
        <div className="notice notice-info">
          <Smartphone className="w-4 h-4 flex-shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            {config?.otpChannel === 'demo'
              ? 'Demo mode: your code appears on screen after you request it.'
              : 'Development mode: codes are printed in the server log.'}
          </span>
        </div>
      )}

      <div className={layout === 'split' ? 'grid grid-cols-1 sm:grid-cols-2 gap-4' : 'space-y-5'}>
      <div>
        <label htmlFor={phoneInputId} className="field-label">
          {phoneLabel}
        </label>
        <div className="flex items-stretch">
          <span
            aria-hidden="true"
            className="inline-flex items-center px-3.5 rounded-l-xl border-[1.5px] border-r-0 border-[#E7D6D1] bg-[#F3E7E3] text-[15px] font-semibold text-[#4A1E28]"
          >
            +91
          </span>
          <input
            id={phoneInputId}
            type="tel"
            inputMode="numeric"
            autoComplete="tel-national"
            value={formatLocal(local)}
            onChange={(e) => handlePhoneInput(`+91${typedDigits(e.target.value)}`)}
            placeholder="98765 43210"
            maxLength={11}
            disabled={disabled || sending || verifying}
            aria-label={`${phoneLabel}, India +91`}
            aria-invalid={alert ? 'true' : undefined}
            aria-describedby={`${phoneInputId}-hint${alert ? ` ${alertId}` : ''}`}
            className="field rounded-l-none tracking-wide"
          />
        </div>
        <p id={`${phoneInputId}-hint`} className={`field-hint mt-1.5 ${layout === 'split' && usesEmail ? 'sr-only' : ''}`}>
          {usesEmail
            ? 'Shared with a requester only after you accept their request.'
            : 'Used to identify your account. No text message is sent.'}
        </p>
      </div>

      {usesEmail && (
        <div>
          <label htmlFor={emailInputId} className="field-label">
            {layout === 'split' ? 'Email' : 'Email for your sign-in code'}
          </label>
          <div className="relative">
            <Mail className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#A68A8F]" aria-hidden="true" />
            <input
              id={emailInputId}
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setAlert(null);
              }}
              placeholder="you@example.com"
              disabled={disabled || sending || verifying}
              aria-describedby={`${emailInputId}-hint`}
              className="field pl-10"
            />
          </div>
          <p id={`${emailInputId}-hint`} className={`field-hint mt-1.5 ${layout === 'split' ? 'sr-only' : ''}`}>
            We email you a 6-digit code. Signed up before? It goes to the email already on your account.
          </p>
        </div>
      )}
      </div>
      {layout === 'split' && usesEmail && (
        <p className="field-hint -mt-2">
          We email you a 6-digit code. Your number is shared with a requester only after you accept their request.
        </p>
      )}

      {!otpSent && (
        <button
          type="button"
          onClick={handleSendOtp}
          disabled={disabled || sending || cooldown > 0 || lockSeconds > 0}
          className="btn btn-dark w-full"
        >
          {sending ? (
            <span className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" aria-hidden="true" />
          ) : cooldown > 0 ? (
            <Clock className="w-4 h-4" aria-hidden="true" />
          ) : (
            <Mail className="w-4 h-4" aria-hidden="true" />
          )}
          <span>{sendLabel}</span>
        </button>
      )}

      {otpSent && (
        <div className="rounded-2xl bg-[#F3E7E3] p-4 sm:p-5 space-y-4 step-enter">
          <div>
            <div className="font-semibold text-[15px] text-[#2A0A12]">Enter the 6-digit code</div>
            <p className="field-hint mt-0.5">
              Sent to <strong className="text-[#2A0A12]">{maskedPhone || `+91 ${formatLocal(local)}`}</strong>. It expires in 5 minutes.
              {usesEmail ? ' Check your spam folder if it isn’t there.' : ''}
            </p>
          </div>

          {demoOtpHint && (
            <div role="status" aria-live="polite" className="notice notice-info items-center justify-between flex-wrap bg-white">
              <span>
                Demo code: <code className="font-mono font-bold tracking-widest">{demoOtpHint}</code>
              </span>
              <button
                type="button"
                onClick={() => {
                  const chars = demoOtpHint.replace(/\D/g, '').slice(0, 6).split('');
                  if (chars.length === 6) {
                    setDigits(chars);
                    inputRefs.current[5]?.focus();
                  }
                }}
                className="btn btn-ghost min-h-[40px] px-3 text-[13px]"
              >
                Fill code
              </button>
            </div>
          )}

          <div className="flex items-center gap-2">
            {digits.map((digit, index) => (
              <input
                key={index}
                ref={(el) => {
                  inputRefs.current[index] = el;
                }}
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete={index === 0 ? 'one-time-code' : 'off'}
                aria-label={`Digit ${index + 1} of 6`}
                aria-invalid={alert?.kind === 'invalid' || alert?.kind === 'expired' ? 'true' : undefined}
                aria-describedby={alert ? alertId : undefined}
                value={digit}
                disabled={disabled || verifying || lockSeconds > 0}
                onChange={(e) => handleDigitChange(index, e.target.value)}
                onKeyDown={(e) => handleDigitKeyDown(index, e)}
                onPaste={handlePaste}
                className={`otp-box field flex-1 min-w-0 max-w-[52px] h-[52px] px-0 py-3 text-center text-xl font-bold ${digit ? 'border-[#FF3B4E]' : ''}`}
              />
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleVerify}
              disabled={disabled || verifying || code.length !== 6 || lockSeconds > 0}
              className="btn btn-primary flex-1 sm:flex-none"
            >
              {verifying ? (
                <span className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" aria-hidden="true" />
              ) : (
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
              )}
              <span>{verifying ? 'Checking…' : verifyButtonLabel}</span>
            </button>
            <button
              type="button"
              onClick={handleSendOtp}
              disabled={disabled || sending || cooldown > 0 || lockSeconds > 0}
              className="text-[13px] font-semibold text-[#4A1E28] underline underline-offset-2 disabled:opacity-50"
            >
              {cooldown > 0 ? `Resend in ${cooldown}s` : 'Send a new code'}
            </button>
          </div>
        </div>
      )}

      {alert && (
        <div
          id={alertId}
          role="alert"
          className={`notice step-enter ${alert.kind === 'cooldown' || alert.kind === 'rate_limit' || alert.kind === 'expired' ? 'notice-info' : 'notice-error'}`}
        >
          {alert.kind === 'locked' ? (
            <Lock className="w-4 h-4 flex-shrink-0 mt-0.5" aria-hidden="true" />
          ) : alert.kind === 'cooldown' || alert.kind === 'rate_limit' ? (
            <Clock className="w-4 h-4 flex-shrink-0 mt-0.5" aria-hidden="true" />
          ) : (
            <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" aria-hidden="true" />
          )}
          <div className="space-y-1 flex-1">
            <div>{alert.message}</div>
            {alert.kind === 'invalid' && typeof alert.attemptsLeft === 'number' && (
              <div className="font-semibold">
                {alert.attemptsLeft > 0
                  ? `${alert.attemptsLeft} ${alert.attemptsLeft === 1 ? 'try' : 'tries'} left before a 15-minute pause.`
                  : 'No tries left. Verification is paused for 15 minutes.'}
              </div>
            )}
            {alert.kind === 'locked' && lockSeconds > 0 && (
              <div className="font-semibold">Try again in {formatDuration(lockSeconds)}.</div>
            )}
            {alert.kind === 'rate_limit' && lockSeconds > 0 && (
              <div className="font-semibold">Try again in {formatDuration(lockSeconds)}.</div>
            )}
            {alert.kind === 'cooldown' && cooldown > 0 && (
              <div className="font-semibold">You can ask for a new code in {cooldown}s.</div>
            )}
            {alert.kind === 'member' && (
              <Link to="/login" className="inline-flex items-center gap-1 font-semibold underline underline-offset-2">
                Sign in instead
              </Link>
            )}
            {alert.kind === 'expired' && (
              <button
                type="button"
                onClick={handleSendOtp}
                disabled={sending || cooldown > 0 || lockSeconds > 0}
                className="font-semibold underline underline-offset-2 disabled:opacity-50"
              >
                {cooldown > 0 ? `New code available in ${cooldown}s` : 'Send a new code'}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

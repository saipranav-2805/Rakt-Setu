import { useEffect, useId, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Lock,
  MessageCircle,
  RefreshCw,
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
  role?: 'requester' | 'donor' | 'admin';
  onVerified: (result: OtpVerifiedResult) => void;
  publicConfig?: PublicOtpConfig | null;
  verified?: boolean;
  onResetVerification?: () => void;
  verifyButtonLabel?: string;
  phoneLabel?: string;
  disabled?: boolean;
}

type ErrorKind =
  | 'sandbox'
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
  verifyButtonLabel = 'Verify Code',
  phoneLabel = 'WhatsApp Mobile Number',
  disabled = false,
}: OtpVerificationProps) {
  const [internalConfig, setInternalConfig] = useState<PublicOtpConfig | null>(null);
  const config = publicConfig !== undefined ? publicConfig : internalConfig;

  const [digits, setDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [otpSent, setOtpSent] = useState(false);
  const [maskedPhone, setMaskedPhone] = useState<string>('');
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [lockSeconds, setLockSeconds] = useState(0);
  const [alert, setAlert] = useState<OtpAlertState | null>(null);
  const [copiedJoin, setCopiedJoin] = useState(false);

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
  const isTwilioSandbox = config?.otpChannel === 'twilio_whatsapp';
  const sandboxHint = config?.sandboxJoinHint;
  const joinCode = sandboxHint?.joinCode || '';
  const sandboxNumber = sandboxHint?.number || '+1 415 523 8886';
  const whatsappUrl =
    sandboxHint?.whatsappUrl ||
    (joinCode
      ? `https://wa.me/${sandboxNumber.replace(/\D/g, '')}?text=${encodeURIComponent(
          `join ${joinCode}`
        )}`
      : `https://wa.me/${sandboxNumber.replace(/\D/g, '')}`);

  const handlePhoneInput = (nextPhone: string) => {
    onPhoneChange(nextPhone);
    if (otpSent) {
      setOtpSent(false);
      setMaskedPhone('');
      setDigits(['', '', '', '', '', '']);
    }
    setAlert(null);
    if (verified) {
      onResetVerification?.();
    }
  };

  const handleCopyJoinCommand = async () => {
    if (!joinCode) return;
    try {
      await navigator.clipboard.writeText(`join ${joinCode}`);
      setCopiedJoin(true);
      window.setTimeout(() => setCopiedJoin(false), 2000);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  const applyApiError = (err: ApiError) => {
    const codeStr = err.code;
    if (codeStr === 'SANDBOX_NOT_JOINED' || codeStr === 'SESSION_EXPIRED') {
      setAlert({
        kind: 'sandbox',
        message:
          err.message ||
          'WhatsApp sandbox session is not active. Send the join message on WhatsApp first, then try again.',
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
    const trimmed = phone.trim();
    if (!trimmed) {
      setAlert({
        kind: 'generic',
        message: 'Please enter your mobile number first (e.g. +919876543210).',
      });
      return;
    }

    setSending(true);
    setAlert(null);

    try {
      const res = await authAPI.sendOtp(trimmed, purpose);
      if (res.data.success) {
        setOtpSent(true);
        setMaskedPhone(res.data.maskedPhone || trimmed);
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
        phone: phone.trim(),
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
        phone: phone.trim(),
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
      <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center space-x-3 min-w-0">
          <div className="w-10 h-10 bg-emerald-500 rounded-xl flex items-center justify-center flex-shrink-0">
            <CheckCircle2 className="w-5 h-5 text-white" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-black text-emerald-900">WhatsApp Number Verified</div>
            <div className="text-xs text-emerald-800 font-medium break-all">
              {maskedPhone || phone}
            </div>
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
            className="text-xs font-bold text-emerald-900 hover:text-emerald-950 bg-white border border-emerald-300 px-3 py-1.5 rounded-lg"
          >
            Change number
          </button>
        )}
      </div>
    );
  }

  const sandboxHighlighted = alert?.kind === 'sandbox';
  const sendLabel = sending
    ? 'Sending...'
    : cooldown > 0
    ? `Resend in ${cooldown}s`
    : otpSent
    ? 'Resend code'
    : isTwilioSandbox
    ? "I've joined, send code"
    : 'Send verification code';

  return (
    <div className="space-y-4">
      {/* Twilio WhatsApp Sandbox onboarding card */}
      {isTwilioSandbox && (
        <div
          className={`rounded-2xl border p-3.5 sm:p-4 transition-all ${
            sandboxHighlighted
              ? 'bg-amber-50 border-amber-400 ring-2 ring-amber-300 shadow-sm'
              : 'bg-emerald-50/70 border-emerald-200'
          }`}
        >
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 bg-[#25D366] rounded-xl flex items-center justify-center flex-shrink-0 text-white shadow-sm">
              <MessageCircle className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="flex-1 min-w-0 space-y-2.5">
              <div>
                <div className="text-xs font-black uppercase tracking-wide text-emerald-900">
                  WhatsApp Sandbox Activation
                </div>
                <p className="text-xs text-slate-700 leading-relaxed mt-1 break-words">
                  To receive your code on WhatsApp, first message{' '}
                  <code className="bg-white border border-emerald-300 text-emerald-900 font-bold px-1.5 py-0.5 rounded">
                    join {joinCode || '<code>'}
                  </code>{' '}
                  to <strong className="text-slate-900">{sandboxNumber}</strong> (sandbox). This is
                  a free development channel.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`inline-flex items-center space-x-1.5 font-bold text-xs px-3.5 py-2 rounded-xl shadow-sm transition-colors ${
                    sandboxHighlighted
                      ? 'bg-[#1db954] hover:bg-[#17a34a] text-white ring-2 ring-amber-400'
                      : 'bg-[#25D366] hover:bg-[#1db954] text-white'
                  }`}
                >
                  <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Open WhatsApp Sandbox</span>
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>

                {joinCode && (
                  <button
                    type="button"
                    onClick={handleCopyJoinCommand}
                    className="inline-flex items-center space-x-1.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 font-semibold text-xs px-3 py-2 rounded-xl"
                  >
                    {copiedJoin ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                        <span>Copied!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Copy "join {joinCode}"</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Channel helper note for console/demo */}
      {config?.otpChannel === 'console' && (
        <div className="bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-600 flex items-center space-x-2">
          <Smartphone className="w-4 h-4 text-slate-600 flex-shrink-0" aria-hidden="true" />
          <span>Development channel: verification codes are logged to the server console.</span>
        </div>
      )}

      {/* Phone input + Send CTA */}
      <div>
        <label
          htmlFor={phoneInputId}
          className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1.5"
        >
          {phoneLabel}
        </label>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            id={phoneInputId}
            type="tel"
            value={phone}
            onChange={(e) => handlePhoneInput(e.target.value)}
            placeholder="+91 98765 43210"
            disabled={disabled || sending || verifying}
            aria-invalid={alert ? 'true' : undefined}
            aria-describedby={alert ? alertId : undefined}
            className="flex-1 min-w-0 border border-slate-300 rounded-xl px-4 py-3 text-sm font-medium text-slate-800 focus:ring-2 focus:ring-blood-600 bg-white disabled:bg-slate-100"
          />
          <button
            type="button"
            onClick={handleSendOtp}
            disabled={disabled || sending || cooldown > 0 || lockSeconds > 0}
            className="bg-slate-800 hover:bg-slate-900 disabled:bg-[#E5DEDC] disabled:text-[#4B5563] disabled:border disabled:border-[#CFC4C1] disabled:cursor-not-allowed text-white font-bold px-4 sm:px-5 py-3 rounded-xl text-sm whitespace-nowrap flex items-center justify-center space-x-2 transition-colors"
          >
            {sending ? (
              <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
            ) : cooldown > 0 ? (
              <Clock className="w-4 h-4" aria-hidden="true" />
            ) : otpSent ? (
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
            ) : null}
            <span>{sendLabel}</span>
          </button>
        </div>
      </div>

      {/* 6-box OTP entry */}
      {otpSent && (
        <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 sm:p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                Enter 6-Digit Verification Code
              </div>
              <p className="text-xs text-slate-600 mt-0.5">
                Sent to <strong className="text-slate-800">{maskedPhone || phone}</strong> · Expires in 5 minutes
              </p>
            </div>
            {cooldown > 0 && (
              <span className="text-[11px] font-semibold text-slate-600 bg-white border border-slate-200 px-2.5 py-1 rounded-full">
                Resend available in {cooldown}s
              </span>
            )}
          </div>

          <div className="flex items-center justify-center sm:justify-start gap-1.5 sm:gap-2">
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
                aria-label={`OTP digit ${index + 1} of 6`}
                aria-invalid={alert?.kind === 'invalid' || alert?.kind === 'expired' ? 'true' : undefined}
                aria-describedby={alert ? alertId : undefined}
                value={digit}
                disabled={disabled || verifying || lockSeconds > 0}
                onChange={(e) => handleDigitChange(index, e.target.value)}
                onKeyDown={(e) => handleDigitKeyDown(index, e)}
                onPaste={handlePaste}
                className="w-10 h-12 sm:w-11 sm:h-12 flex-shrink-0 border-2 border-slate-300 focus:border-blood-600 focus:ring-2 focus:ring-blood-200 rounded-xl text-center text-lg sm:text-xl font-mono font-black text-slate-800 bg-white transition-all disabled:bg-slate-100"
              />
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={handleVerify}
              disabled={disabled || verifying || code.length !== 6 || lockSeconds > 0}
              className="flex-1 sm:flex-none bg-[#A32640] hover:bg-[#8A1F3D] disabled:bg-[#E5DEDC] disabled:text-[#4B5563] disabled:border disabled:border-[#CFC4C1] disabled:cursor-not-allowed text-white font-black px-5 sm:px-6 py-3 rounded-xl text-sm flex items-center justify-center space-x-2 shadow-sm transition-colors"
            >
              {verifying ? (
                <>
                  <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  <span>Verifying...</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                  <span>{verifyButtonLabel}</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleSendOtp}
              disabled={disabled || sending || cooldown > 0 || lockSeconds > 0}
              className="text-xs font-bold text-slate-700 hover:text-blood-700 disabled:text-slate-500 disabled:cursor-not-allowed underline underline-offset-2"
            >
              {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend code'}
            </button>
          </div>
        </div>
      )}

      {/* Distinct error alerts */}
      {alert && (
        <div
          id={alertId}
          role="alert"
          className={`rounded-xl border px-4 py-3 text-xs font-medium flex items-start space-x-2.5 ${
            alert.kind === 'locked' || alert.kind === 'invalid' || alert.kind === 'generic'
              ? 'bg-red-50 border-red-200 text-red-800'
              : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          {alert.kind === 'locked' ? (
            <Lock className="w-4 h-4 flex-shrink-0 mt-0.5 text-red-600" />
          ) : alert.kind === 'cooldown' || alert.kind === 'rate_limit' ? (
            <Clock className="w-4 h-4 flex-shrink-0 mt-0.5 text-amber-600" />
          ) : (
            <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
          )}

          <div className="space-y-1 flex-1">
            <div>{alert.message}</div>

            {alert.kind === 'invalid' && typeof alert.attemptsLeft === 'number' && (
              <div className="font-bold">
                {alert.attemptsLeft > 0
                  ? `${alert.attemptsLeft} ${alert.attemptsLeft === 1 ? 'attempt' : 'attempts'} remaining before 15-minute lockout.`
                  : 'Maximum attempts reached. Your verification is temporarily locked for 15 minutes.'}
              </div>
            )}

            {alert.kind === 'locked' && (
              <div className="font-semibold">
                Please wait 15 minutes before trying again
                {lockSeconds > 0 ? ` (${formatDuration(lockSeconds)} remaining)` : ''}.
              </div>
            )}

            {alert.kind === 'rate_limit' && lockSeconds > 0 && (
              <div className="font-semibold">
                Retry available in {formatDuration(lockSeconds)}.
              </div>
            )}

            {alert.kind === 'cooldown' && cooldown > 0 && (
              <div className="font-semibold">
                You can request a new code in {cooldown}s.
              </div>
            )}

            {alert.kind === 'expired' && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={handleSendOtp}
                  disabled={sending || cooldown > 0 || lockSeconds > 0}
                  className="font-bold underline underline-offset-2 hover:text-amber-950 disabled:opacity-50"
                >
                  {cooldown > 0 ? `Resend available in ${cooldown}s` : 'Send a new verification code'}
                </button>
              </div>
            )}

            {alert.kind === 'sandbox' && (
              <div className="pt-1">
                <a
                  href={whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center space-x-1 font-bold text-emerald-800 underline underline-offset-2 hover:text-emerald-950"
                >
                  <span>Join WhatsApp Sandbox now</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

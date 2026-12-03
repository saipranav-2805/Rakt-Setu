import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Heart, CheckCircle2, ChevronRight, ChevronLeft,
  User, Droplets, MapPin, ShieldCheck, AlertTriangle
} from 'lucide-react';
import OtpVerification from '../components/OtpVerification';
import {
  ApiError,
  PublicOtpConfig,
  clearAuthSession,
  donorsAPI,
  getStoredToken,
  getStoredUser
} from '../services/api';

const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const;

function StepIndicator({ step }: { step: number }) {
  const steps = ['Identity', 'Profile', 'Consent & Submit'];
  return (
    <div className="flex items-center justify-center gap-1 sm:gap-2 mb-8">
      {steps.map((label, i) => {
        const isActive = i + 1 === step;
        const isDone = i + 1 < step;
        return (
          <div key={label} className="flex items-center" aria-current={isActive ? 'step' : undefined}>
            <div className="flex flex-col items-center">
              <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-black border-2 ${
                isDone ? 'bg-emerald-500 border-emerald-500 text-white'
                : isActive ? 'bg-blood-700 border-blood-700 text-white'
                : 'bg-white border-slate-300 text-slate-600'
              }`}>
                {isDone ? <CheckCircle2 className="w-4 h-4" aria-hidden="true" /> : i + 1}
              </div>
              <span className={`text-[10px] font-semibold mt-1 text-center ${isActive ? 'text-blood-700' : 'text-slate-600'}`}>{label}</span>
            </div>
            {i < steps.length - 1 && (
              <div className={`w-6 sm:w-16 h-0.5 mx-1.5 sm:mx-2 mb-4 ${isDone ? 'bg-emerald-400' : 'bg-slate-200'}`} />
            )}
          </div>
        );
      })}
    </div>
  );
}

interface DonorOnboardingPageProps {
  publicConfig?: PublicOtpConfig | null;
}

export default function DonorOnboardingPage({ publicConfig }: DonorOnboardingPageProps) {
  const navigate = useNavigate();
  const [step, setStep] = useState(1);

  const storedUser = getStoredToken() ? getStoredUser() : null;

  // Form state
  const [phone, setPhone] = useState(storedUser?.phone || '');
  const [otpVerified, setOtpVerified] = useState(Boolean(storedUser));
  const [name, setName] = useState(
    storedUser?.name && storedUser.name !== 'Anonymous User' ? storedUser.name : ''
  );
  const [bloodGroup, setBloodGroup] = useState('O+');
  const [gender, setGender] = useState<'male' | 'female' | 'other'>('male');
  const [dob, setDob] = useState('2000-01-15');
  const [weightKg, setWeightKg] = useState<number>(68);
  const [city, setCity] = useState('Hyderabad');
  const [pincode, setPincode] = useState('500033');
  const [maxTravelKm, setMaxTravelKm] = useState(15);
  const [lastDonationAt, setLastDonationAt] = useState('');
  const [contactConsent, setContactConsent] = useState(true);
  const [whatsappConsent, setWhatsappConsent] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState('');

  const handleContinueToProfile = () => {
    if (name.trim().length < 2) {
      setError('Please enter your full name (at least 2 characters).');
      return;
    }
    if (!otpVerified) {
      setError('Please verify your WhatsApp number before continuing.');
      return;
    }
    setError('');
    setStep(2);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otpVerified || !getStoredToken()) {
      setOtpVerified(false);
      setError('Please verify your WhatsApp number in Step 1 before submitting.');
      return;
    }

    setIsSubmitting(true);
    setError('');

    try {
      const donorRes = await donorsAPI.register({
        bloodGroup,
        gender,
        dob,
        weightKg,
        location: { type: 'Point', coordinates: [78.4867, 17.385] },
        city,
        pincode,
        maxTravelKm,
        lastDonationAt: lastDonationAt ? new Date(lastDonationAt).toISOString() : undefined,
        consent: { contact: contactConsent, whatsapp: whatsappConsent, version: '1.0' },
      });

      if (donorRes.data.success) {
        setSuccess(true);
      } else {
        throw new Error(donorRes.data.error || 'Failed to register donor');
      }
    } catch (err) {
      const apiErr = err as ApiError;
      if (apiErr.status === 401) {
        clearAuthSession();
        setOtpVerified(false);
        setError('Your verification session expired. Please go back to Step 1 and verify your number again.');
      } else {
        setError(apiErr.message || 'Error communicating with server');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  if (success) {
    return (
      <div className="max-w-lg mx-auto text-center space-y-6">
        <div className="bg-white rounded-3xl shadow-sm border border-emerald-200 p-10">
          <div className="w-20 h-20 bg-emerald-100 rounded-full flex items-center justify-center mx-auto mb-5">
            <CheckCircle2 className="w-10 h-10 text-emerald-500" />
          </div>
          <h2 className="text-2xl font-black text-slate-800 mb-2">You're a RaktSetu Donor! 🩸</h2>
          <p className="text-slate-600 text-sm leading-relaxed mb-6">
            Thank you for joining as a voluntary donor. When an emergency matching request is raised
            near your location, you'll receive an instant WhatsApp notification.
          </p>
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 text-xs text-emerald-800 text-left space-y-1 mb-6">
            <div className="font-bold text-emerald-700 mb-2">What happens next?</div>
            <div>✓ Your profile is indexed in our geospatial database</div>
            <div>✓ Emergency requests within {maxTravelKm} km will trigger your notification</div>
            <div>✓ You can respond directly from the WhatsApp message</div>
          </div>
          <button
            onClick={() => navigate('/')}
            className="w-full bg-blood-700 hover:bg-blood-800 text-white font-black py-3.5 rounded-xl shadow-lg"
          >
            Return to Home
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto">
      {/* Page Header */}
      <div className="text-center mb-6">
        <div className="inline-flex items-center space-x-2 bg-blood-100 text-blood-800 px-3 py-1.5 rounded-full text-xs font-bold uppercase tracking-wider mb-3">
          <Heart className="w-3.5 h-3.5 fill-blood-600" />
          <span>Become a Voluntary Donor</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-black text-slate-800 tracking-tight">Join the RaktSetu Network</h1>
        <p className="text-slate-500 text-sm mt-1">Your details are protected under DPDP Act 2023. Zero spam.</p>
      </div>

      <div
        data-tour="donor-onboarding-card"
        className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4 sm:p-8"
      >
        <StepIndicator step={step} />

        <form onSubmit={handleSubmit}>

          {/* ── STEP 1: Identity & OTP ── */}
          {step === 1 && (
            <div className="space-y-5">
              <h2 className="font-black text-slate-800 text-base flex items-center space-x-2">
                <User className="w-4 h-4 text-blood-600" aria-hidden="true" />
                <span>Your Identity</span>
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="donor-full-name" className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">
                    Full Name
                  </label>
                  <input
                    id="donor-full-name"
                    type="text" required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    aria-describedby={error ? 'donor-step1-error' : undefined}
                    className="w-full border border-slate-300 rounded-xl px-4 py-3 text-sm font-medium text-slate-800 focus:ring-2 focus:ring-blood-600 bg-white"
                    placeholder="Your full name"
                  />
                </div>
                <div>
                  <label htmlFor="donor-blood-group-select" className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">
                    Blood Group
                  </label>
                  <select
                    id="donor-blood-group-select"
                    value={bloodGroup}
                    onChange={(e) => setBloodGroup(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-4 py-3 text-sm font-bold text-slate-800 focus:ring-2 focus:ring-blood-600 bg-white"
                  >
                    {BLOOD_GROUPS.map((bg) => <option key={bg} value={bg}>{bg}</option>)}
                  </select>
                </div>
              </div>

              {/* Blood Group visual selector */}
              <div>
                <span
                  id="donor-blood-group-visual-label"
                  className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-2"
                >
                  Your Blood Group
                </span>
                <div
                  role="group"
                  aria-labelledby="donor-blood-group-visual-label"
                  className="grid grid-cols-4 sm:grid-cols-8 gap-2"
                >
                  {BLOOD_GROUPS.map((bg) => (
                    <button
                      key={bg}
                      type="button"
                      aria-pressed={bloodGroup === bg}
                      aria-label={`Blood group ${bg}`}
                      onClick={() => setBloodGroup(bg)}
                      className={`py-3 rounded-xl font-black text-sm border-2 transition-all ${
                        bloodGroup === bg
                          ? 'bg-blood-700 text-white border-blood-700 shadow-md'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-blood-300 hover:bg-blood-50'
                      }`}
                    >
                      {bg}
                    </button>
                  ))}
                </div>
              </div>

              {/* Phone & Real OTP Verification */}
              <OtpVerification
                phone={phone}
                onPhoneChange={setPhone}
                purpose="register"
                name={name}
                role="donor"
                publicConfig={publicConfig}
                verified={otpVerified}
                onVerified={(result) => {
                  setPhone(result.phone);
                  setOtpVerified(true);
                  setError('');
                }}
                onResetVerification={() => {
                  clearAuthSession();
                  setOtpVerified(false);
                }}
                phoneLabel="WhatsApp Number"
                verifyButtonLabel="Verify WhatsApp Number"
              />

              {error && (
                <div
                  id="donor-step1-error"
                  role="alert"
                  className="bg-red-50 border border-red-200 text-red-800 text-xs font-medium px-4 py-3 rounded-xl flex items-center space-x-2"
                >
                  <AlertTriangle className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="button"
                onClick={handleContinueToProfile}
                disabled={!otpVerified || name.trim().length < 2}
                className="w-full bg-[#A32640] hover:bg-[#8A1F3D] disabled:bg-[#E5DEDC] disabled:text-[#4B5563] disabled:border disabled:border-[#CFC4C1] disabled:cursor-not-allowed text-white font-black py-4 rounded-xl flex items-center justify-center space-x-2 shadow-lg transition-colors text-sm"
              >
                <span>Continue to Profile Details</span>
                <ChevronRight className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
          )}

          {/* ── STEP 2: Donor Profile ── */}
          {step === 2 && (
            <div className="space-y-5">
              <h2 className="font-black text-slate-800 text-base flex items-center space-x-2">
                <Droplets className="w-4 h-4 text-blood-600" aria-hidden="true" />
                <span>Donor Profile</span>
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="donor-gender" className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">
                    Gender
                  </label>
                  <select
                    id="donor-gender"
                    value={gender}
                    onChange={(e) => setGender(e.target.value as 'male' | 'female' | 'other')}
                    className="w-full border border-slate-300 rounded-xl px-4 py-3 text-sm text-slate-800 focus:ring-2 focus:ring-blood-600 bg-white"
                  >
                    <option value="male">Male (90-day cooldown)</option>
                    <option value="female">Female (120-day cooldown)</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="donor-dob" className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">
                    Date of Birth
                  </label>
                  <input
                    id="donor-dob"
                    type="date" required
                    value={dob}
                    onChange={(e) => setDob(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-4 py-3 text-sm text-slate-800 focus:ring-2 focus:ring-blood-600 bg-white"
                  />
                </div>
                <div>
                  <label htmlFor="donor-weight" className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">
                    Weight (kg)
                  </label>
                  <input
                    id="donor-weight"
                    type="number" min="45" max="200"
                    value={weightKg}
                    onChange={(e) => setWeightKg(parseInt(e.target.value, 10) || 45)}
                    className="w-full border border-slate-300 rounded-xl px-4 py-3 text-sm text-slate-800 focus:ring-2 focus:ring-blood-600 bg-white"
                  />
                </div>
              </div>

              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-900 font-medium flex items-center space-x-2">
                <AlertTriangle className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                <span>Minimum weight to donate blood is 45 kg (NBTC guidelines).</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="donor-city" className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">
                    City
                  </label>
                  <div className="relative">
                    <MapPin className="w-4 h-4 absolute left-3 top-3.5 text-slate-500" aria-hidden="true" />
                    <input
                      id="donor-city"
                      type="text" required
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full border border-slate-300 rounded-xl pl-9 pr-4 py-3 text-sm text-slate-800 focus:ring-2 focus:ring-blood-600 bg-white"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="donor-pincode" className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">
                    Pincode
                  </label>
                  <input
                    id="donor-pincode"
                    type="text" required maxLength={6}
                    value={pincode}
                    onChange={(e) => setPincode(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-4 py-3 text-sm text-slate-800 focus:ring-2 focus:ring-blood-600 bg-white"
                  />
                </div>
                <div>
                  <label htmlFor="donor-max-travel" className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">
                    Max Travel (km)
                  </label>
                  <input
                    id="donor-max-travel"
                    type="number" min="1" max="50"
                    value={maxTravelKm}
                    onChange={(e) => setMaxTravelKm(parseInt(e.target.value, 10) || 15)}
                    className="w-full border border-slate-300 rounded-xl px-4 py-3 text-sm text-slate-800 focus:ring-2 focus:ring-blood-600 bg-white"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="donor-last-donation" className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">
                  Last Donation Date (optional)
                </label>
                <input
                  id="donor-last-donation"
                  type="date"
                  value={lastDonationAt}
                  onChange={(e) => setLastDonationAt(e.target.value)}
                  aria-describedby="donor-last-donation-help"
                  className="w-full border border-slate-300 rounded-xl px-4 py-3 text-sm text-slate-800 focus:ring-2 focus:ring-blood-600 bg-white"
                />
                <p id="donor-last-donation-help" className="text-xs text-slate-600 mt-1">
                  Used to enforce NBTC cooldown eligibility rules automatically.
                </p>
              </div>

              <div className="flex flex-col-reverse sm:flex-row gap-3">
                <button type="button" onClick={() => setStep(1)} className="flex items-center justify-center space-x-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold px-5 py-3.5 rounded-xl border border-slate-200 text-sm">
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" /><span>Back</span>
                </button>
                <button type="button" onClick={() => setStep(3)} className="flex-1 bg-blood-700 hover:bg-blood-800 text-white font-black py-3.5 rounded-xl flex items-center justify-center space-x-2 shadow-lg text-sm">
                  <span>Review & Submit</span><ChevronRight className="w-5 h-5" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {/* ── STEP 3: Consent & Submit ── */}
          {step === 3 && (
            <div className="space-y-5">
              <h2 className="font-black text-slate-800 text-base flex items-center space-x-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600" aria-hidden="true" />
                <span>DPDP Act 2023 Consent</span>
              </h2>

              {/* Summary */}
              <div className="bg-slate-50 rounded-xl border border-slate-200 p-4 space-y-2">
                <h3 className="text-xs font-bold text-slate-600 uppercase tracking-wide mb-3">Your Profile Summary</h3>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
                  <div className="min-w-0 break-words"><span className="text-slate-600">Name:</span> <strong className="text-slate-800">{name}</strong></div>
                  <div><span className="text-slate-600">Blood:</span> <strong className="text-blood-700">{bloodGroup}</strong></div>
                  <div><span className="text-slate-600">Gender:</span> <strong className="text-slate-800 capitalize">{gender}</strong></div>
                  <div><span className="text-slate-600">Weight:</span> <strong className="text-slate-800">{weightKg} kg</strong></div>
                  <div className="min-w-0 break-words"><span className="text-slate-600">City:</span> <strong className="text-slate-800">{city}</strong></div>
                  <div><span className="text-slate-600">Max travel:</span> <strong className="text-slate-800">{maxTravelKm} km</strong></div>
                </div>
              </div>

              {/* Consent checkboxes */}
              <div className="bg-blue-50 rounded-xl border border-blue-200 p-4 space-y-3">
                <h3 className="text-xs font-bold text-blue-900 uppercase tracking-wide">Required Consents</h3>
                <label htmlFor="donor-contact-consent" className="flex items-start space-x-3 cursor-pointer">
                  <input
                    id="donor-contact-consent"
                    type="checkbox" required
                    checked={contactConsent}
                    onChange={(e) => setContactConsent(e.target.checked)}
                    className="mt-0.5 rounded text-blood-600 focus:ring-blood-600"
                  />
                  <span className="text-xs text-slate-700 leading-relaxed">
                    I consent to being contacted by RaktSetu exclusively for verified emergency blood donation requests near my location.
                  </span>
                </label>
                <label htmlFor="donor-whatsapp-consent" className="flex items-start space-x-3 cursor-pointer">
                  <input
                    id="donor-whatsapp-consent"
                    type="checkbox" required
                    checked={whatsappConsent}
                    onChange={(e) => setWhatsappConsent(e.target.checked)}
                    className="mt-0.5 rounded text-blood-600 focus:ring-blood-600"
                  />
                  <span className="text-xs text-slate-700 leading-relaxed">
                    I consent to receiving WhatsApp notifications for matching urgent blood requests. I understand I can withdraw consent at any time.
                  </span>
                </label>
              </div>

              {error && (
                <div
                  id="donor-step3-error"
                  role="alert"
                  className="bg-red-50 border border-red-200 text-red-800 text-xs font-medium px-4 py-3 rounded-xl flex items-center space-x-2"
                >
                  <AlertTriangle className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              <div className="flex flex-col-reverse sm:flex-row gap-3">
                <button type="button" onClick={() => setStep(2)} className="flex items-center justify-center space-x-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold px-5 py-3.5 rounded-xl border border-slate-200 text-sm">
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" /><span>Back</span>
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting || !otpVerified}
                  aria-describedby={error ? 'donor-step3-error' : undefined}
                  className="flex-1 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-400 disabled:cursor-not-allowed text-white font-black py-3.5 px-4 rounded-xl flex items-center justify-center space-x-2 shadow-lg text-sm"
                >
                  {isSubmitting ? (
                    <>
                      <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      <span>Registering...</span>
                    </>
                  ) : (
                    <>
                      <Heart className="w-4 h-4 fill-white" aria-hidden="true" />
                      <span>Complete Donor Registration</span>
                    </>
                  )}
                </button>
              </div>

              {!otpVerified && (
                <p role="alert" className="text-xs text-amber-800 text-center bg-amber-50 border border-amber-200 px-3 py-2 rounded-lg">
                  ⚠️ Please verify your WhatsApp number in Step 1 before submitting.
                </p>
              )}
            </div>
          )}
        </form>
      </div>
    </div>
  );
}

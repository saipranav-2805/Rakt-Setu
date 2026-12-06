import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, ChevronLeft, ChevronRight, Droplets, Heart, LocateFixed, MapPin, ShieldCheck, User } from 'lucide-react';
import OtpVerification from '../components/OtpVerification';
import { PageHeader, SectionTitle, Stepper } from '../components/ui';
import {
  ApiError,
  PublicOtpConfig,
  clearAuthSession,
  donorsAPI,
  getStoredToken,
  getStoredUser
} from '../services/api';

const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const;
const STEPS = ['You', 'Your details', 'Confirm'];

/** City centres used when someone prefers not to share their location. [lng, lat] */
const CITIES: Array<{ name: string; coords: [number, number] }> = [
  { name: 'Hyderabad', coords: [78.4867, 17.385] },
  { name: 'Vijayawada', coords: [80.648, 16.5062] },
  { name: 'Amaravati', coords: [80.516, 16.515] },
  { name: 'Guntur', coords: [80.4365, 16.3067] },
  { name: 'Visakhapatnam', coords: [83.2185, 17.6868] },
  { name: 'Bengaluru', coords: [77.5946, 12.9716] },
  { name: 'Chennai', coords: [80.2707, 13.0827] },
  { name: 'Pune', coords: [73.8567, 18.5204] },
  { name: 'Mumbai', coords: [72.8777, 19.076] },
  { name: 'Delhi', coords: [77.209, 28.6139] },
  { name: 'Kolkata', coords: [88.3639, 22.5726] }
];

type LocationState =
  | { status: 'none' }
  | { status: 'asking' }
  | { status: 'gps'; coords: [number, number]; near?: string }
  | { status: 'city'; coords: [number, number]; city: string }
  | { status: 'denied' };

/** About 1 km precision: enough to match by distance, too coarse to point at a home. */
const roundCoord = (n: number) => Math.round(n * 100) / 100;

function nearestCity(lng: number, lat: number): string | undefined {
  let best: { name: string; d: number } | undefined;
  for (const c of CITIES) {
    const d = Math.hypot(c.coords[0] - lng, c.coords[1] - lat);
    if (!best || d < best.d) best = { name: c.name, d };
  }
  // ~0.4 degrees is roughly 40 km; beyond that the name would mislead.
  return best && best.d < 0.4 ? best.name : undefined;
}

interface DonorOnboardingPageProps {
  publicConfig?: PublicOtpConfig | null;
}

export default function DonorOnboardingPage({ publicConfig }: DonorOnboardingPageProps) {
  const navigate = useNavigate();
  const [step, setStep] = useState(1);
  const storedUser = getStoredToken() ? getStoredUser() : null;

  const [phone, setPhone] = useState(storedUser?.phone || '');
  const [otpVerified, setOtpVerified] = useState(Boolean(storedUser));
  const [name, setName] = useState(storedUser?.name && storedUser.name !== 'Anonymous User' ? storedUser.name : '');
  const [bloodGroup, setBloodGroup] = useState<string>('');
  const [gender, setGender] = useState<'male' | 'female' | 'other'>('male');
  const [dob, setDob] = useState('');
  const [weightKg, setWeightKg] = useState<number>(60);
  const [city, setCity] = useState('');
  const [pincode, setPincode] = useState('');
  const [maxTravelKm, setMaxTravelKm] = useState(15);
  const [lastDonationAt, setLastDonationAt] = useState('');
  const [location, setLocation] = useState<LocationState>({ status: 'none' });
  const [consent, setConsent] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState('');

  const locationCoords = location.status === 'gps' || location.status === 'city' ? location.coords : null;

  const askForLocation = () => {
    if (!('geolocation' in navigator)) {
      setLocation({ status: 'denied' });
      return;
    }
    setLocation({ status: 'asking' });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lng = roundCoord(pos.coords.longitude);
        const lat = roundCoord(pos.coords.latitude);
        const near = nearestCity(lng, lat);
        setLocation({ status: 'gps', coords: [lng, lat], near });
        if (near && !city) setCity(near);
        setError('');
      },
      () => setLocation({ status: 'denied' }),
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 10 * 60 * 1000 }
    );
  };

  const goToDetails = () => {
    if (name.trim().length < 2) return setError('Enter your full name.');
    if (!bloodGroup) return setError('Choose your blood group.');
    if (!otpVerified) return setError('Verify your number with the code we send you.');
    setError('');
    setStep(2);
  };

  const goToConfirm = () => {
    if (!dob) return setError('Enter your date of birth.');
    if (!locationCoords) return setError('Share your location or choose your city so we can find requests near you.');
    if (!city.trim()) return setError('Enter your city.');
    if (!/^\d{6}$/.test(pincode)) return setError('Enter your 6-digit pincode.');
    setError('');
    setStep(3);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otpVerified || !getStoredToken()) {
      setOtpVerified(false);
      setError('Your verification expired. Go back to the first step and verify again.');
      return;
    }
    if (!consent || !locationCoords) return;
    setIsSubmitting(true);
    setError('');
    try {
      const donorRes = await donorsAPI.register({
        bloodGroup,
        gender,
        dob,
        weightKg,
        location: { type: 'Point', coordinates: locationCoords },
        city: city.trim(),
        pincode,
        maxTravelKm,
        lastDonationAt: lastDonationAt ? new Date(lastDonationAt).toISOString() : undefined,
        consent: { contact: true, whatsapp: true, version: '1.1' }
      });
      if (donorRes.data.success) setSuccess(true);
      else throw new Error(donorRes.data.error || 'Registration failed');
    } catch (err) {
      const apiErr = err as ApiError;
      if (apiErr.status === 401) {
        clearAuthSession();
        setOtpVerified(false);
        setError('Your verification expired. Go back to the first step and verify again.');
      } else {
        setError(apiErr.message || 'We couldn’t reach the server. Try again in a moment.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  if (success) {
    return (
      <div className="max-w-lg mx-auto">
        <div className="paper p-8 sm:p-10 text-center step-enter">
          <div className="w-16 h-16 mx-auto rounded-full bg-[#FF3B4E] flex items-center justify-center chip-pop-once">
            <Heart className="w-8 h-8 text-[#2A0A12]" aria-hidden="true" />
          </div>
          <h1 className="mt-5 font-display font-semibold text-3xl">You’re on the donor list</h1>
          <p className="mt-3 text-[#4A1E28] leading-relaxed">
            When a hospital within {maxTravelKm} km needs {bloodGroup} or a compatible group, we’ll email you a link to accept
            or decline. Your number is shared only if you accept.
          </p>
          <button type="button" onClick={() => navigate('/')} className="btn btn-primary w-full mt-7">
            Back to home
          </button>
        </div>
      </div>
    );
  }

  const errorBox = error && (
    <div role="alert" className="notice notice-error step-enter">
      <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" aria-hidden="true" />
      <span>{error}</span>
    </div>
  );

  return (
    <div className="max-w-2xl mx-auto">
      <PageHeader
        title="Become a blood donor"
        subtitle="Takes about two minutes. You’re alerted only when someone nearby needs your blood group, and you choose whether to go."
      />

      <div data-tour="donor-onboarding-card" className="paper p-5 sm:p-9">
        <Stepper steps={STEPS} current={step} />

        <form onSubmit={handleSubmit} noValidate>
          {step === 1 && (
            <div key="s1" className="space-y-6 step-enter">
              <SectionTitle icon={<User className="w-5 h-5" aria-hidden="true" />}>About you</SectionTitle>

              <div>
                <label htmlFor="donor-full-name" className="field-label">Full name</label>
                <input
                  id="donor-full-name"
                  type="text"
                  autoComplete="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="field"
                  placeholder="As you’d like a requester to see it"
                />
              </div>

              <fieldset>
                <legend className="field-label">Blood group</legend>
                <div className="grid grid-cols-4 gap-2">
                  {BLOOD_GROUPS.map((bg) => (
                    <button
                      key={bg}
                      type="button"
                      aria-pressed={bloodGroup === bg}
                      onClick={() => setBloodGroup(bg)}
                      className="chip h-12 text-base"
                    >
                      {bg}
                    </button>
                  ))}
                </div>
              </fieldset>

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
                verifyButtonLabel="Verify"
              />

              {errorBox}

              <button type="button" onClick={goToDetails} className="btn btn-primary w-full">
                <span>Continue</span>
                <ChevronRight className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
          )}

          {step === 2 && (
            <div key="s2" className="space-y-6 step-enter">
              <SectionTitle icon={<Droplets className="w-5 h-5" aria-hidden="true" />}>Your details</SectionTitle>

              <fieldset>
                <legend className="field-label">Sex</legend>
                <div className="grid grid-cols-3 gap-2" role="radiogroup">
                  {(['male', 'female', 'other'] as const).map((g) => (
                    <button
                      key={g}
                      type="button"
                      role="radio"
                      aria-checked={gender === g}
                      onClick={() => setGender(g)}
                      className="chip h-12 capitalize"
                    >
                      {g}
                    </button>
                  ))}
                </div>
                <p className="field-hint mt-1.5">Used for the gap between donations: 90 days for men, 120 for women.</p>
              </fieldset>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="donor-dob" className="field-label">Date of birth</label>
                  <input id="donor-dob" type="date" value={dob} onChange={(e) => setDob(e.target.value)} className="field" />
                  <p className="field-hint mt-1.5">Donors must be 18 to 65.</p>
                </div>
                <div>
                  <label htmlFor="donor-weight" className="field-label">Weight</label>
                  <div className="relative">
                    <input
                      id="donor-weight"
                      type="number"
                      inputMode="numeric"
                      min={45}
                      max={200}
                      value={weightKg}
                      onChange={(e) => setWeightKg(parseInt(e.target.value, 10) || 0)}
                      className="field pr-12"
                    />
                    <span className="absolute right-4 top-1/2 -translate-y-1/2 text-[#7A5A60]">kg</span>
                  </div>
                  <p className="field-hint mt-1.5">At least 45 kg to donate.</p>
                </div>
              </div>

              {/* Location */}
              <div className="rounded-2xl bg-[#F3E7E3] p-4 sm:p-5">
                <div className="flex items-start gap-3">
                  <MapPin className="w-5 h-5 text-[#E8283C] flex-shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="flex-1 min-w-0">
                    <h3 className="font-semibold text-[#2A0A12]">Where are you usually?</h3>
                    <p className="field-hint mt-1">
                      Requests are matched by distance, so we need a rough idea of where you are. We save a point accurate to about
                      1 km, never your address, and nobody else sees it.
                    </p>

                    {location.status === 'gps' ? (
                      <div className="notice notice-ok mt-4 step-enter">
                        <LocateFixed className="w-4 h-4 flex-shrink-0 mt-0.5" aria-hidden="true" />
                        <span>
                          Location saved{location.near ? `, near ${location.near}` : ''}.{' '}
                          <button type="button" onClick={() => setLocation({ status: 'none' })} className="underline underline-offset-2 font-semibold">
                            Change
                          </button>
                        </span>
                      </div>
                    ) : (
                      <div className="mt-4 space-y-3">
                        <button
                          type="button"
                          onClick={askForLocation}
                          disabled={location.status === 'asking'}
                          className="btn btn-dark w-full sm:w-auto"
                        >
                          {location.status === 'asking' ? (
                            <span className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" aria-hidden="true" />
                          ) : (
                            <LocateFixed className="w-4 h-4" aria-hidden="true" />
                          )}
                          <span>{location.status === 'asking' ? 'Waiting for your browser…' : 'Use my current location'}</span>
                        </button>
                        {location.status === 'asking' && (
                          <p className="field-hint step-enter">Your browser will ask for permission. Choose “Allow” to continue.</p>
                        )}
                        {location.status === 'denied' && (
                          <p className="field-hint step-enter">Location is off for this site. Choose your city below instead.</p>
                        )}
                        <div>
                          <label htmlFor="donor-city-pick" className="field-hint">Or choose your city</label>
                          <select
                            id="donor-city-pick"
                            value={location.status === 'city' ? location.city : ''}
                            onChange={(e) => {
                              const picked = CITIES.find((c) => c.name === e.target.value);
                              if (picked) {
                                setLocation({ status: 'city', coords: picked.coords, city: picked.name });
                                setCity(picked.name);
                                setError('');
                              } else setLocation({ status: 'none' });
                            }}
                            className="field mt-1"
                          >
                            <option value="">Select a city</option>
                            {CITIES.map((c) => (
                              <option key={c.name} value={c.name}>{c.name}</option>
                            ))}
                          </select>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="donor-city" className="field-label">City</label>
                  <input id="donor-city" type="text" autoComplete="address-level2" value={city} onChange={(e) => setCity(e.target.value)} className="field" />
                </div>
                <div>
                  <label htmlFor="donor-pincode" className="field-label">Pincode</label>
                  <input
                    id="donor-pincode"
                    type="text"
                    inputMode="numeric"
                    autoComplete="postal-code"
                    maxLength={6}
                    value={pincode}
                    onChange={(e) => setPincode(e.target.value.replace(/\D/g, ''))}
                    className="field"
                    placeholder="500033"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-baseline justify-between">
                  <label htmlFor="donor-max-travel" className="field-label">How far would you travel?</label>
                  <span className="font-display font-semibold text-xl text-[#2A0A12] tabular-nums">{maxTravelKm} km</span>
                </div>
                <input
                  id="donor-max-travel"
                  type="range"
                  min={1}
                  max={50}
                  value={maxTravelKm}
                  onChange={(e) => setMaxTravelKm(parseInt(e.target.value, 10))}
                  className="w-full accent-[#FF3B4E]"
                />
              </div>

              <div>
                <label htmlFor="donor-last-donation" className="field-label">Last time you gave blood <span className="font-normal text-[#7A5A60]">(optional)</span></label>
                <input id="donor-last-donation" type="date" value={lastDonationAt} onChange={(e) => setLastDonationAt(e.target.value)} className="field" />
                <p className="field-hint mt-1.5">We won’t alert you until enough time has passed since then.</p>
              </div>

              {errorBox}

              <div className="flex flex-col-reverse sm:flex-row gap-3">
                <button type="button" onClick={() => { setError(''); setStep(1); }} className="btn btn-ghost">
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  <span>Back</span>
                </button>
                <button type="button" onClick={goToConfirm} className="btn btn-primary flex-1">
                  <span>Review</span>
                  <ChevronRight className="w-5 h-5" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div key="s3" className="space-y-6 step-enter">
              <SectionTitle icon={<ShieldCheck className="w-5 h-5" aria-hidden="true" />}>Check and confirm</SectionTitle>

              <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-2xl bg-[#F3E7E3] p-5 text-[15px]">
                {[
                  ['Name', name],
                  ['Blood group', bloodGroup],
                  ['Sex', gender],
                  ['Weight', `${weightKg} kg`],
                  ['City', city],
                  ['Travel up to', `${maxTravelKm} km`]
                ].map(([k, v]) => (
                  <div key={k} className="min-w-0">
                    <dt className="text-[13px] text-[#7A5A60]">{k}</dt>
                    <dd className="font-semibold capitalize break-words">{v}</dd>
                  </div>
                ))}
              </dl>

              <label htmlFor="donor-consent" className="flex items-start gap-3 cursor-pointer rounded-2xl border-[1.5px] border-[#E7D6D1] p-4 hover:border-[#D6B8B1] transition-colors">
                <input
                  id="donor-consent"
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                  className="mt-1 w-5 h-5 accent-[#FF3B4E] flex-shrink-0"
                />
                <span className="text-[14.5px] text-[#4A1E28] leading-relaxed">
                  Email me when someone nearby needs my blood group. My number is shared only with a requester whose request
                  I accept. I can stop alerts or delete my data at any time.
                </span>
              </label>

              {errorBox}

              <div className="flex flex-col-reverse sm:flex-row gap-3">
                <button type="button" onClick={() => { setError(''); setStep(2); }} className="btn btn-ghost">
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  <span>Back</span>
                </button>
                <button type="submit" disabled={isSubmitting || !otpVerified || !consent} className="btn btn-primary flex-1">
                  {isSubmitting ? (
                    <span className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" aria-hidden="true" />
                  ) : (
                    <Heart className="w-4 h-4" aria-hidden="true" />
                  )}
                  <span>{isSubmitting ? 'Registering…' : 'Join as a donor'}</span>
                </button>
              </div>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Ambulance, Building, ChevronLeft, ChevronRight, LocateFixed, MapPin, PhoneCall, User } from 'lucide-react';
import OtpVerification from '../components/OtpVerification';
import { findNearbyFacilities, preloadFacilityIndex } from '../services/facilities';
import { ExactMatchToggle, FormIntro, SectionTitle } from '../components/ui';
import {
  ApiError,
  NearbyFacility,
  PublicOtpConfig,
  clearAuthSession,
  getStoredToken,
  getStoredUser,
  requestsAPI
} from '../services/api';

import {
  ALL_BLOOD_GROUPS as BLOOD_GROUPS,
  getCompatibleBloodGroups,
  isBloodGroup
} from '../utils/bloodCompatibility';
import { createIdempotencyKeeper } from '../utils/idempotency';

interface CreateRequestPageProps {
  publicConfig?: PublicOtpConfig | null;
}

/** [lng, lat] used for a hand-typed hospital when the person has not shared a location. */
const CENTRAL_HYDERABAD: [number, number] = [78.4867, 17.385];

const STEPS = [
  { label: 'Patient', hint: 'Blood group, units and how soon' },
  { label: 'Hospital', hint: 'Where donors should go' },
  { label: 'Send', hint: 'Confirm by email, then donors are alerted' }
];

class LocationError extends Error {}

export default function CreateRequestPage({ publicConfig }: CreateRequestPageProps) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [step, setStep] = useState(1);

  const storedUser = getStoredToken() ? getStoredUser() : null;

  // Form state
  // None chosen to begin with: a preset group could be sent by mistake by someone in a hurry.
  const [bloodGroup, setBloodGroup] = useState<string>(() => {
    const fromLink = searchParams.get('bloodGroup') ?? '';
    return isBloodGroup(fromLink) ? fromLink : '';
  });
  const [unitsNeeded, setUnitsNeeded] = useState<number>(2);
  // Empty to begin with, like the blood group, so nobody sends made-up patient details by mistake.
  const [age, setAge] = useState<number | ''>('');
  const [gender, setGender] = useState<'male' | 'female' | 'other' | ''>('');
  const [urgency, setUrgency] = useState<'critical' | 'urgent' | 'planned'>('critical');
  const [exactMatchOnly, setExactMatchOnly] = useState<boolean>(searchParams.get('exact') === '1');
  const [hospitalName, setHospitalName] = useState<string>('');
  const [hospitalAddress, setHospitalAddress] = useState<string>('');
  // [lng, lat] of the hospital picked from the nearby list.
  const [hospitalCoords, setHospitalCoords] = useState<[number, number]>(CENTRAL_HYDERABAD);
  const [coordsFromPick, setCoordsFromPick] = useState(false);
  const [nearby, setNearby] = useState<NearbyFacility[]>([]);
  const [nearbyLoading, setNearbyLoading] = useState(false);
  const [nearbyError, setNearbyError] = useState('');
  // [lng, lat] of the person, once they share it; hand-typed hospitals are matched around it.
  const [deviceCoords, setDeviceCoords] = useState<[number, number] | null>(null);
  const addressInputRef = useRef<HTMLInputElement | null>(null);

  // Verification state
  const [phone, setPhone] = useState<string>(storedUser?.phone || '');
  const [otpVerified, setOtpVerified] = useState<boolean>(Boolean(storedUser));
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [idempotencyKeyFor] = useState(createIdempotencyKeeper);
  const [error, setError] = useState<string>('');

  const compatibleGroups = getCompatibleBloodGroups(bloodGroup, exactMatchOnly);

  const messagePreview = `${unitsNeeded} unit${unitsNeeded > 1 ? 's' : ''} of ${bloodGroup} blood needed for a ${age}-year-old patient at ${hospitalName || 'the hospital'}${hospitalAddress ? `, ${hospitalAddress}` : ''}. Can you donate? Tap to accept or decline.`;

  // Fetch the small tile list as soon as the hospital step opens, so the search itself is instant.
  useEffect(() => {
    if (step === 2) preloadFacilityIndex().catch(() => undefined);
  }, [step]);

  // Each step starts from the top, so its card is in full view.
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [step]);

  const searchNearby = async () => {
    setNearbyLoading(true);
    setNearbyError('');
    setNearby([]);
    try {
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        if (!navigator.geolocation) {
          reject(new LocationError('This browser cannot share a location. Enter the hospital by hand.'));
          return;
        }
        navigator.geolocation.getCurrentPosition(
          resolve,
          () => reject(new LocationError('Location permission was not given. Allow it in your browser, or enter the hospital by hand.')),
          // A rough, recent fix is plenty to find hospitals and comes back much faster than GPS.
          { enableHighAccuracy: false, timeout: 10000, maximumAge: 5 * 60 * 1000 }
        );
      });
      const lat = position.coords.latitude;
      const lng = position.coords.longitude;
      setDeviceCoords([lng, lat]);
      const found = await findNearbyFacilities(lat, lng);
      setNearby(found);
      if (found.length === 0) setNearbyError('No hospitals found within 25 km. Enter the hospital by hand.');
    } catch (err) {
      setNearbyError(
        err instanceof LocationError
          ? err.message
          : 'Could not load the hospital list. Check your connection, or enter the hospital by hand.'
      );
    } finally {
      setNearbyLoading(false);
    }
  };

  const pickFacility = (facility: NearbyFacility) => {
    setHospitalName(facility.name);
    setHospitalAddress(facility.address);
    setHospitalCoords([facility.lng, facility.lat]);
    setCoordsFromPick(true);
    // Some places on the map have no address; ask for the area right away.
    if (!facility.address) addressInputRef.current?.focus();
  };

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otpVerified || !getStoredToken()) {
      setOtpVerified(false);
      setError('Please verify your mobile number via OTP before dispatching.');
      return;
    }

    setIsSubmitting(true);
    setError('');

    try {
      const payload = {
        patient: { age, gender, bloodGroup },
        unitsNeeded,
        hospital: {
          name: hospitalName,
          address: hospitalAddress,
          location: { type: 'Point', coordinates: coordsFromPick ? hospitalCoords : deviceCoords ?? CENTRAL_HYDERABAD },
        },
        urgency,
        exactMatchOnly,
      };
      const reqRes = await requestsAPI.create(payload, idempotencyKeyFor(payload));

      if (reqRes.data.success) {
        navigate(`/r/${reqRes.data.request.code}`);
      } else {
        throw new Error(reqRes.data.error || 'Failed to create request');
      }
    } catch (err) {
      const apiErr = err as ApiError;
      if (apiErr.status === 401) {
        clearAuthSession();
        setOtpVerified(false);
        setError('Your session expired. Please verify your mobile number again.');
      } else {
        setError(apiErr.message || 'Something went wrong. Please try again.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const URGENCY: Array<{ key: 'critical' | 'urgent' | 'planned'; label: string; hint: string }> = [
    { key: 'critical', label: 'Critical', hint: 'Needed within 6 hours' },
    { key: 'urgent', label: 'Urgent', hint: 'Needed within 24 hours' },
    { key: 'planned', label: 'Planned', hint: 'A scheduled transfusion' }
  ];

  const goToHospital = () => {
    if (!bloodGroup) return setError('Pick the patient’s blood group.');
    if (age === '' || age < 0 || age > 120) return setError('Enter the patient’s age.');
    if (!gender) return setError('Pick the patient’s sex.');
    setError('');
    setStep(2);
  };
  const goToVerify = () => {
    if (hospitalName.trim().length < 2) {
      return setError('Enter the hospital’s name, or pick one from the list.');
    }
    if (hospitalAddress.trim().length < 5) {
      return setError('Enter the hospital’s area (at least 5 characters) so donors know where to go.');
    }
    setError('');
    setStep(3);
  };

  const errorBox = error && (
    <div id="create-request-error" role="alert" className="notice notice-error step-enter">
      <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" aria-hidden="true" />
      <span>{error}</span>
    </div>
  );

  return (
    // The title sits beside the card on wide screens and shrinks to one line on phones, so the
    // whole card is visible as soon as the page opens.
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-2 sm:gap-6 lg:gap-10 items-start">
      <div className="hidden lg:block lg:col-span-4 lg:pt-2">
        <FormIntro title="Request blood" subtitle="Donors closest to the hospital are asked first." steps={STEPS} current={step} />
      </div>
      <div className="lg:hidden flex items-baseline justify-between gap-4">
        <h1 className="font-display font-semibold text-2xl sm:text-3xl leading-tight">Request blood</h1>
        <p className="text-sm text-blush-muted">Step {step} of 3: {STEPS[step - 1].label}</p>
      </div>

      <div data-tour="request-form" className="lg:col-span-8 paper p-4 sm:p-6">
        <form onSubmit={handleSubmitRequest} noValidate>
          {step === 1 && (
            <div key="r1" className="space-y-2.5 sm:space-y-5 step-enter">
              <div className="hidden sm:block">
                <SectionTitle icon={<User className="w-5 h-5" aria-hidden="true" />}>The patient</SectionTitle>
              </div>

              <fieldset>
                <legend className="field-label">Blood group needed</legend>
                <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
                  {BLOOD_GROUPS.map((bg) => (
                    <button key={bg} type="button" aria-pressed={bloodGroup === bg} onClick={() => { setError(''); setBloodGroup(bg); }} className="chip h-11 text-base">
                      {bg}
                    </button>
                  ))}
                </div>
                <p className="field-hint mt-2" aria-live="polite">
                  {bloodGroup ? (
                    <>
                      {exactMatchOnly ? 'Only donors with ' : 'Donors with '}
                      <strong className="text-[#2A0A12]">{compatibleGroups.join(', ')}</strong> will be asked.
                    </>
                  ) : (
                    'Tap one. We work out who can give to them.'
                  )}
                </p>
                {bloodGroup && (
                  <div className="mt-1.5">
                    <ExactMatchToggle compact group={bloodGroup} checked={exactMatchOnly} onChange={setExactMatchOnly} />
                  </div>
                )}
              </fieldset>

              <div className="grid grid-cols-2 sm:grid-cols-[1.1fr_0.8fr_1.6fr] gap-x-4 gap-y-2.5">
                <div>
                  <span id="req-units-label" className="field-label">Units needed</span>
                  <div className="flex items-center gap-2" role="group" aria-labelledby="req-units-label">
                    <button type="button" aria-label="One unit fewer" onClick={() => setUnitsNeeded((u) => Math.max(1, u - 1))} className="chip w-11 h-11 text-xl">−</button>
                    <output aria-live="polite" className="flex-1 text-center font-display font-semibold text-3xl tabular-nums">{unitsNeeded}</output>
                    <button type="button" aria-label="One unit more" onClick={() => setUnitsNeeded((u) => Math.min(10, u + 1))} className="chip w-11 h-11 text-xl">+</button>
                  </div>
                </div>
                <div>
                  <label htmlFor="req-patient-age" className="field-label">Patient’s age</label>
                  <input id="req-patient-age" type="number" inputMode="numeric" min={0} max={120} placeholder="Years" value={age} onChange={(e) => { setError(''); setAge(e.target.value === '' ? '' : parseInt(e.target.value, 10)); }} className="field h-11 text-lg" />
                </div>
                <fieldset className="col-span-2 sm:col-span-1">
                  <legend className="field-label">Patient’s sex</legend>
                  <div className="grid grid-cols-3 gap-2" role="radiogroup">
                    {(['male', 'female', 'other'] as const).map((g) => (
                      <button key={g} type="button" role="radio" aria-checked={gender === g} onClick={() => { setError(''); setGender(g); }} className="chip h-11 capitalize">
                        {g}
                      </button>
                    ))}
                  </div>
                </fieldset>
              </div>

              <fieldset>
                <legend className="field-label">How soon?</legend>
                <div className="grid grid-cols-3 gap-2" role="radiogroup">
                  {URGENCY.map((u) => (
                    <button key={u.key} type="button" role="radio" aria-checked={urgency === u.key} onClick={() => setUrgency(u.key)} className="chip min-h-[44px] text-center sm:text-left px-2 sm:px-4 sm:py-2">
                      <span className="block font-bold">{u.label}</span>
                      <span className="hidden sm:block text-[13px] font-normal opacity-80">{u.hint}</span>
                    </button>
                  ))}
                </div>
              </fieldset>

              {errorBox}

              <button type="button" onClick={goToHospital} className="btn btn-primary w-full">
                <span>Continue</span>
                <ChevronRight className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
          )}

          {step === 2 && (
            <div key="r2" className="space-y-4 step-enter">
              <SectionTitle icon={<Building className="w-5 h-5" aria-hidden="true" />}>The hospital</SectionTitle>

              <div className="rounded-2xl bg-[#F3E7E3] p-4 space-y-2.5">
                <p className="text-[14.5px] text-[#4A1E28]">
                  Find hospitals and blood banks near you. Your location is used once for this search and isn’t saved.
                </p>
                <button type="button" onClick={() => void searchNearby()} disabled={nearbyLoading} aria-busy={nearbyLoading} className="btn btn-dark min-h-[44px]">
                  {nearbyLoading ? (
                    <span className="w-4 h-4 border-2 border-plasma border-t-transparent rounded-full animate-spin" aria-hidden="true" />
                  ) : (
                    <LocateFixed className="w-4 h-4" aria-hidden="true" />
                  )}
                  <span>{nearbyLoading ? 'Finding hospitals…' : 'Hospitals near me'}</span>
                </button>
                {nearbyError && (
                  <p role="alert" className="field-hint text-[#8E0F22] step-enter">
                    {nearbyError}
                  </p>
                )}
                {nearby.length > 0 && (
                  <ul className="max-h-60 overflow-y-auto rounded-xl bg-white divide-y divide-[#F0E4E0] step-enter">
                    {nearby.map((f) => {
                      const picked = coordsFromPick && hospitalName === f.name;
                      return (
                        <li key={f.id}>
                          <button
                            type="button"
                            onClick={() => pickFacility(f)}
                            aria-pressed={picked}
                            className={`w-full text-left px-4 py-3 transition-colors ${picked ? 'bg-[#FFE8EA]' : 'hover:bg-[#FBF5F2]'}`}
                          >
                            <span className="block font-semibold text-[#2A0A12]">{f.name}</span>
                            <span className="block text-[13px] text-[#7A5A60]">
                              {f.distanceKm} km away · {f.type === 'blood_bank' ? 'Blood bank' : 'Hospital'}
                              {f.address ? ` · ${f.address}` : ''}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="req-hospital-name" className="field-label">Hospital name</label>
                  <div className="relative">
                    <Building className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#A68A8F]" aria-hidden="true" />
                    <input id="req-hospital-name" type="text" value={hospitalName} onChange={(e) => { setHospitalName(e.target.value); setCoordsFromPick(false); }} placeholder="Apollo Hospital" className="field pl-10" />
                  </div>
                </div>
                <div>
                  <label htmlFor="req-hospital-address" className="field-label">Area</label>
                  <div className="relative">
                    <MapPin className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#A68A8F]" aria-hidden="true" />
                    <input ref={addressInputRef} id="req-hospital-address" type="text" value={hospitalAddress} onChange={(e) => setHospitalAddress(e.target.value)} placeholder="Jubilee Hills, Hyderabad" className="field pl-10" />
                  </div>
                  {!coordsFromPick && (
                    <p className="field-hint mt-1.5">
                      {deviceCoords
                        ? 'Typed by hand? Donors are matched around your current location. Pick from the list for exact matching.'
                        : 'Typed by hand? Donors are matched around central Hyderabad. Use “Hospitals near me” or pick from the list for exact matching.'}
                    </p>
                  )}
                </div>
              </div>

              <div>
                <span className="field-label">What donors will see</span>
                <div className="rounded-2xl bg-white border-[1.5px] border-[#E7D6D1] px-4 py-3 text-[14.5px] leading-relaxed text-[#2A0A12]">
                  {messagePreview}
                </div>
              </div>

              {errorBox}

              <div className="flex flex-col-reverse sm:flex-row gap-3">
                <button type="button" onClick={() => { setError(''); setStep(1); }} className="btn btn-ghost">
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  <span>Back</span>
                </button>
                <button type="button" onClick={goToVerify} className="btn btn-primary flex-1">
                  <span>Continue</span>
                  <ChevronRight className="w-5 h-5" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div key="r3" className="space-y-4 step-enter">
              <SectionTitle icon={<PhoneCall className="w-5 h-5" aria-hidden="true" />}>Verify and send</SectionTitle>

              <dl className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-2xl bg-[#F3E7E3] p-4 text-[15px]">
                <div><dt className="text-[13px] text-[#7A5A60]">Blood group</dt><dd className="font-semibold">{bloodGroup}</dd></div>
                <div><dt className="text-[13px] text-[#7A5A60]">Units</dt><dd className="font-semibold">{unitsNeeded}</dd></div>
                <div className="col-span-2 min-w-0"><dt className="text-[13px] text-[#7A5A60]">Hospital</dt><dd className="font-semibold break-words">{hospitalName}, {hospitalAddress}</dd></div>
              </dl>

              <OtpVerification
                phone={phone}
                onPhoneChange={setPhone}
                purpose="login"
                role="requester"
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
                phoneLabel="Your mobile number"
                verifyButtonLabel="Verify"
              />

              {errorBox}

              <div className="flex flex-col-reverse sm:flex-row gap-3">
                <button type="button" onClick={() => { setError(''); setStep(2); }} className="btn btn-ghost">
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  <span>Back</span>
                </button>
                <button type="submit" disabled={isSubmitting || !otpVerified} aria-describedby={error ? 'create-request-error' : undefined} className="btn btn-primary flex-1">
                  {isSubmitting ? (
                    <span className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" aria-hidden="true" />
                  ) : (
                    <Ambulance className="w-4 h-4" aria-hidden="true" />
                  )}
                  <span>{isSubmitting ? 'Sending alerts…' : 'Send request to donors'}</span>
                </button>
              </div>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}

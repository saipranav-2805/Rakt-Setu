import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Ambulance, Building, ChevronLeft, ChevronRight, LocateFixed, MapPin, PhoneCall, User } from 'lucide-react';
import OtpVerification from '../components/OtpVerification';
import { PageHeader, SectionTitle, Stepper } from '../components/ui';
import {
  ApiError,
  NearbyFacility,
  PublicOtpConfig,
  clearAuthSession,
  facilitiesAPI,
  getStoredToken,
  getStoredUser,
  requestsAPI
} from '../services/api';

import {
  ALL_BLOOD_GROUPS as BLOOD_GROUPS,
  getCompatibleBloodGroups
} from '../utils/bloodCompatibility';

interface CreateRequestPageProps {
  publicConfig?: PublicOtpConfig | null;
}

export default function CreateRequestPage({ publicConfig }: CreateRequestPageProps) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [step, setStep] = useState(1);

  const storedUser = getStoredToken() ? getStoredUser() : null;

  // Form state
  const [bloodGroup, setBloodGroup] = useState<string>(searchParams.get('bloodGroup') || 'O+');
  const [unitsNeeded, setUnitsNeeded] = useState<number>(2);
  const [age, setAge] = useState<number>(35);
  const [gender, setGender] = useState<'male' | 'female' | 'other'>('male');
  const [urgency, setUrgency] = useState<'critical' | 'urgent' | 'planned'>('critical');
  const [exactMatchOnly, setExactMatchOnly] = useState<boolean>(false);
  const [hospitalName, setHospitalName] = useState<string>('');
  const [hospitalAddress, setHospitalAddress] = useState<string>('');
  // [lng, lat]. Defaults to central Hyderabad until a hospital is picked from the nearby list.
  const [hospitalCoords, setHospitalCoords] = useState<[number, number]>([78.4867, 17.385]);
  const [coordsFromPick, setCoordsFromPick] = useState(false);
  const [nearby, setNearby] = useState<NearbyFacility[]>([]);
  const [nearbyLoading, setNearbyLoading] = useState(false);
  const [nearbyError, setNearbyError] = useState('');

  // Verification state
  const [phone, setPhone] = useState<string>(storedUser?.phone || '');
  const [otpVerified, setOtpVerified] = useState<boolean>(Boolean(storedUser));
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string>('');

  const compatibleGroups = getCompatibleBloodGroups(bloodGroup, exactMatchOnly);

  const messagePreview = `${unitsNeeded} unit${unitsNeeded > 1 ? 's' : ''} of ${bloodGroup} blood needed for a ${age}-year-old patient at ${hospitalName || 'the hospital'}${hospitalAddress ? `, ${hospitalAddress}` : ''}. Can you donate? Tap to accept or decline.`;

  const searchNearby = async (useDeviceLocation: boolean) => {
    setNearbyLoading(true);
    setNearbyError('');
    try {
      let lat = 17.385;
      let lng = 78.4867;
      if (useDeviceLocation) {
        const position = await new Promise<GeolocationPosition>((resolve, reject) => {
          if (!navigator.geolocation) {
            reject(new Error('This browser cannot share a location.'));
            return;
          }
          navigator.geolocation.getCurrentPosition(resolve, () => reject(new Error('Location permission was not given.')), {
            timeout: 8000
          });
        });
        lat = position.coords.latitude;
        lng = position.coords.longitude;
      }
      const res = await facilitiesAPI.nearby(lat, lng, 10);
      setNearby(res.data.facilities);
      if (res.data.facilities.length === 0) setNearbyError('No hospitals found within 10 km. Enter one by hand.');
    } catch (err) {
      setNearbyError(
        err instanceof Error && !(err as ApiError).status
          ? err.message
          : 'Hospital lookup is unavailable right now. Enter the hospital by hand.'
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
      const reqRes = await requestsAPI.create({
        patient: { age, gender, bloodGroup },
        unitsNeeded,
        hospital: {
          name: hospitalName,
          address: hospitalAddress,
          location: { type: 'Point', coordinates: hospitalCoords },
        },
        urgency,
        exactMatchOnly,
      });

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
    if (age < 0 || age > 120) return setError('Enter the patient’s age.');
    setError('');
    setStep(2);
  };
  const goToVerify = () => {
    if (hospitalName.trim().length < 2 || hospitalAddress.trim().length < 2) {
      return setError('Enter the hospital’s name and area, or pick one from the list.');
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
    <div className="max-w-2xl mx-auto">
      <PageHeader
        title="Request blood"
        subtitle="Tell us who needs blood and where. Donors close to the hospital are alerted first."
      />

      <div data-tour="request-form" className="paper p-5 sm:p-9">
        <Stepper steps={['Patient', 'Hospital', 'Send']} current={step} />

        <form onSubmit={handleSubmitRequest} noValidate>
          {step === 1 && (
            <div key="r1" className="space-y-6 step-enter">
              <SectionTitle icon={<User className="w-5 h-5" aria-hidden="true" />}>The patient</SectionTitle>

              <fieldset>
                <legend className="field-label">Blood group needed</legend>
                <div className="grid grid-cols-4 gap-2">
                  {BLOOD_GROUPS.map((bg) => (
                    <button key={bg} type="button" aria-pressed={bloodGroup === bg} onClick={() => setBloodGroup(bg)} className="chip h-12 text-base">
                      {bg}
                    </button>
                  ))}
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                  <p className="field-hint" aria-live="polite">
                    Donors with <strong className="text-[#2A0A12]">{compatibleGroups.join(', ')}</strong> will be asked.
                  </p>
                  <label htmlFor="req-exact-match" className="flex items-center gap-2 text-[14px] text-[#4A1E28] cursor-pointer">
                    <input id="req-exact-match" type="checkbox" checked={exactMatchOnly} onChange={(e) => setExactMatchOnly(e.target.checked)} className="w-4 h-4 accent-[#FF3B4E]" />
                    Only {bloodGroup}
                  </label>
                </div>
              </fieldset>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <span id="req-units-label" className="field-label">Units needed</span>
                  <div className="flex items-center gap-2" role="group" aria-labelledby="req-units-label">
                    <button type="button" aria-label="One unit fewer" onClick={() => setUnitsNeeded((u) => Math.max(1, u - 1))} className="chip w-12 h-12 text-xl">−</button>
                    <output aria-live="polite" className="flex-1 text-center font-display font-semibold text-3xl tabular-nums">{unitsNeeded}</output>
                    <button type="button" aria-label="One unit more" onClick={() => setUnitsNeeded((u) => Math.min(10, u + 1))} className="chip w-12 h-12 text-xl">+</button>
                  </div>
                </div>
                <div>
                  <label htmlFor="req-patient-age" className="field-label">Patient’s age</label>
                  <input id="req-patient-age" type="number" inputMode="numeric" min={0} max={120} value={age} onChange={(e) => setAge(parseInt(e.target.value, 10) || 0)} className="field text-lg" />
                </div>
              </div>

              <fieldset>
                <legend className="field-label">Patient’s sex</legend>
                <div className="grid grid-cols-3 gap-2" role="radiogroup">
                  {(['male', 'female', 'other'] as const).map((g) => (
                    <button key={g} type="button" role="radio" aria-checked={gender === g} onClick={() => setGender(g)} className="chip h-12 capitalize">
                      {g}
                    </button>
                  ))}
                </div>
              </fieldset>

              <fieldset>
                <legend className="field-label">How soon?</legend>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2" role="radiogroup">
                  {URGENCY.map((u) => (
                    <button key={u.key} type="button" role="radio" aria-checked={urgency === u.key} onClick={() => setUrgency(u.key)} className="chip text-left px-4 py-3">
                      <span className="block font-bold">{u.label}</span>
                      <span className="block text-[13px] font-normal opacity-80">{u.hint}</span>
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
            <div key="r2" className="space-y-6 step-enter">
              <SectionTitle icon={<Building className="w-5 h-5" aria-hidden="true" />}>The hospital</SectionTitle>

              <div className="rounded-2xl bg-[#F3E7E3] p-4 sm:p-5 space-y-3">
                <p className="text-[14.5px] text-[#4A1E28]">
                  Find hospitals and blood banks near you. Your location is used once for this search and isn’t saved.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => void searchNearby(true)} disabled={nearbyLoading} className="btn btn-dark min-h-[44px]">
                    <LocateFixed className="w-4 h-4" aria-hidden="true" />
                    <span>Hospitals near me</span>
                  </button>
                  <button type="button" onClick={() => void searchNearby(false)} disabled={nearbyLoading} className="btn btn-ghost min-h-[44px] bg-white">
                    <span>Search central Hyderabad</span>
                  </button>
                </div>
                {nearbyLoading && <p className="field-hint step-enter">Looking up hospitals…</p>}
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
                  <input id="req-hospital-address" type="text" value={hospitalAddress} onChange={(e) => setHospitalAddress(e.target.value)} placeholder="Jubilee Hills, Hyderabad" className="field pl-10" />
                </div>
                {!coordsFromPick && (
                  <p className="field-hint mt-1.5">Typed by hand? Donors are matched around central Hyderabad. Pick from the list for exact matching.</p>
                )}
              </div>

              <div>
                <span className="field-label">What donors will see</span>
                <div className="rounded-2xl bg-white border-[1.5px] border-[#E7D6D1] p-4 text-[14.5px] leading-relaxed text-[#2A0A12]">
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
            <div key="r3" className="space-y-6 step-enter">
              <SectionTitle icon={<PhoneCall className="w-5 h-5" aria-hidden="true" />}>Verify and send</SectionTitle>

              <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-2xl bg-[#F3E7E3] p-5 text-[15px]">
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

import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Heart, MapPin, Building, AlertTriangle, CheckCircle2,
  PhoneCall, ChevronRight, ChevronLeft, Ambulance, Droplets, User
} from 'lucide-react';
import OtpVerification from '../components/OtpVerification';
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

function StepIndicator({ step }: { step: number }) {
  const steps = ['Patient Info', 'Hospital', 'Verify & Dispatch'];
  return (
    <div className="flex items-center justify-center gap-1 sm:gap-2 mb-8">
      {steps.map((label, i) => {
        const isActive = i + 1 === step;
        const isDone = i + 1 < step;
        return (
          <div key={label} className="flex items-center" aria-current={isActive ? 'step' : undefined}>
            <div className="flex flex-col items-center">
              <div
                className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-black border-2 ${
                  isDone
                    ? 'bg-emerald-500 border-emerald-500 text-white'
                    : isActive
                    ? 'bg-blood-700 border-blood-700 text-white'
                    : 'bg-white border-slate-300 text-slate-600'
                }`}
              >
                {isDone ? <CheckCircle2 className="w-4 h-4" aria-hidden="true" /> : i + 1}
              </div>
              <span className={`text-[10px] font-semibold mt-1 text-center ${isActive ? 'text-blood-700' : 'text-slate-600'}`}>
                {label}
              </span>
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
  const [hospitalName, setHospitalName] = useState<string>('Apollo Hospital');
  const [hospitalAddress, setHospitalAddress] = useState<string>('Jubilee Hills, Hyderabad');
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

  const messagePreview = `URGENT: ${unitsNeeded} unit(s) of ${bloodGroup} blood required immediately for a ${age}-year-old ${gender} patient at ${hospitalName || '[Hospital]'}, ${hospitalAddress || '[Address]'}. If you can donate, please click to confirm.`;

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

  const urgencyConfig = {
    critical: { label: 'Critical', sublabel: '6-hour window · Immediate dispatch', color: 'border-red-400 bg-red-50 text-red-800' },
    urgent:   { label: 'Urgent',   sublabel: '24-hour window',                     color: 'border-orange-400 bg-orange-50 text-orange-800' },
    planned:  { label: 'Planned',  sublabel: 'Scheduled donation',                 color: 'border-blue-400 bg-blue-50 text-blue-800' },
  };

  return (
    <div className="max-w-2xl mx-auto">
      {/* Page Header */}
      <div className="text-center mb-6">
        <div className="inline-flex items-center space-x-2 bg-blood-100 text-blood-800 px-3 py-1.5 rounded-full text-xs font-bold uppercase tracking-wider mb-3">
          <Ambulance className="w-3.5 h-3.5" />
          <span>Emergency Blood Request</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-black text-slate-800 tracking-tight">Raise an Emergency Request</h1>
        <p className="text-slate-500 text-sm mt-1">Donors are alerted in waves by distance (simulated in this demo)</p>
      </div>

      <div
        data-tour="request-form"
        className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4 sm:p-8"
      >
        <StepIndicator step={step} />

        <form onSubmit={handleSubmitRequest}>

          {/* ── STEP 1: Patient Info ── */}
          {step === 1 && (
            <div className="space-y-5">
              <h2 className="font-black text-slate-800 text-base flex items-center space-x-2">
                <User className="w-4 h-4 text-blood-600" aria-hidden="true" />
                <span>Patient Information</span>
              </h2>

              {/* Blood Group */}
              <div>
                <span
                  id="req-blood-group-label"
                  className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-2"
                >
                  Blood Group Required
                </span>
                <div
                  role="group"
                  aria-labelledby="req-blood-group-label"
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

              {/* Compatible Groups */}
              <div className="bg-slate-50 rounded-xl p-4 border border-slate-200">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <span className="text-xs font-bold text-slate-700 uppercase tracking-wide">Compatible Donor Groups</span>
                  <label htmlFor="req-exact-match" className="flex items-center space-x-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      id="req-exact-match"
                      type="checkbox"
                      checked={exactMatchOnly}
                      onChange={(e) => setExactMatchOnly(e.target.checked)}
                      className="rounded text-blood-600 focus:ring-blood-600"
                    />
                    <span>Exact match only</span>
                  </label>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {compatibleGroups.map((g) => (
                    <span key={g} className="px-2.5 py-1 bg-blood-100 text-blood-800 font-bold rounded-lg text-xs border border-blood-200">
                      {g}
                    </span>
                  ))}
                </div>
              </div>

              {/* Units, Age, Gender, Urgency */}
              <div className="grid grid-cols-2 gap-3 sm:gap-4">
                <div>
                  <label htmlFor="req-units-needed" className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">
                    Units Needed
                  </label>
                  <input
                    id="req-units-needed"
                    type="number" min="1" max="10"
                    value={unitsNeeded}
                    onChange={(e) => setUnitsNeeded(parseInt(e.target.value, 10) || 1)}
                    className="w-full border border-slate-300 rounded-xl px-4 py-3 font-bold text-xl text-slate-800 focus:ring-2 focus:ring-blood-600 bg-white"
                  />
                </div>
                <div>
                  <label htmlFor="req-patient-age" className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">
                    Patient Age
                  </label>
                  <input
                    id="req-patient-age"
                    type="number" min="0" max="120"
                    value={age}
                    onChange={(e) => setAge(parseInt(e.target.value, 10) || 0)}
                    className="w-full border border-slate-300 rounded-xl px-4 py-3 font-bold text-xl text-slate-800 focus:ring-2 focus:ring-blood-600 bg-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:gap-4">
                <div>
                  <label htmlFor="req-patient-gender" className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">
                    Patient Gender
                  </label>
                  <select
                    id="req-patient-gender"
                    value={gender}
                    onChange={(e) => setGender(e.target.value as 'male' | 'female' | 'other')}
                    className="w-full border border-slate-300 rounded-xl px-3 sm:px-4 py-3 text-sm text-slate-800 focus:ring-2 focus:ring-blood-600 bg-white"
                  >
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="req-urgency" className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">
                    Urgency
                  </label>
                  <select
                    id="req-urgency"
                    value={urgency}
                    onChange={(e) => setUrgency(e.target.value as 'critical' | 'urgent' | 'planned')}
                    className="w-full border border-slate-300 rounded-xl px-3 sm:px-4 py-3 text-sm text-slate-800 focus:ring-2 focus:ring-blood-600 bg-white"
                  >
                    <option value="critical">🚨 Critical</option>
                    <option value="urgent">⚠️ Urgent</option>
                    <option value="planned">📅 Planned</option>
                  </select>
                </div>
              </div>

              {/* Urgency badge */}
              <div className={`flex items-center space-x-2 p-3 rounded-xl border text-xs font-semibold ${urgencyConfig[urgency].color}`}>
                <AlertTriangle className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                <div>
                  <strong>{urgencyConfig[urgency].label}</strong> — {urgencyConfig[urgency].sublabel}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setStep(2)}
                className="w-full bg-blood-700 hover:bg-blood-800 text-white font-black py-4 rounded-xl flex items-center justify-center space-x-2 shadow-lg text-sm"
              >
                <span>Continue to Hospital Details</span>
                <ChevronRight className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
          )}

          {/* ── STEP 2: Hospital ── */}
          {step === 2 && (
            <div className="space-y-5">
              <h2 className="font-black text-slate-800 text-base flex items-center space-x-2">
                <Building className="w-4 h-4 text-blood-600" aria-hidden="true" />
                <span>Hospital & Location</span>
              </h2>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold text-slate-700 uppercase tracking-wide mr-auto">
                    Find a hospital (OpenStreetMap)
                  </span>
                  <button
                    type="button"
                    onClick={() => void searchNearby(true)}
                    disabled={nearbyLoading}
                    className="min-h-[40px] px-3 rounded-lg bg-slate-800 text-white text-xs font-bold disabled:opacity-60"
                  >
                    Near my location
                  </button>
                  <button
                    type="button"
                    onClick={() => void searchNearby(false)}
                    disabled={nearbyLoading}
                    className="min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-bold disabled:opacity-60"
                  >
                    Near central Hyderabad
                  </button>
                </div>
                {nearbyLoading && <p className="text-xs text-slate-600">Looking up hospitals…</p>}
                {nearbyError && (
                  <p role="alert" className="text-xs font-semibold text-amber-800">
                    {nearbyError}
                  </p>
                )}
                {nearby.length > 0 && (
                  <ul className="max-h-52 overflow-y-auto divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
                    {nearby.map((f) => (
                      <li key={f.id}>
                        <button
                          type="button"
                          onClick={() => pickFacility(f)}
                          className="w-full text-left px-3 py-2.5 hover:bg-rose-50 focus-visible:bg-rose-50"
                        >
                          <span className="block text-sm font-bold text-slate-800">{f.name}</span>
                          <span className="block text-xs text-slate-600">
                            {f.distanceKm} km · {f.type === 'blood_bank' ? 'Blood bank' : 'Hospital'} · {f.address}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="text-xs text-slate-600">
                  {coordsFromPick
                    ? 'Donors will be matched around the hospital you picked.'
                    : 'Until you pick a hospital here, donors are matched around central Hyderabad.'}
                </p>
              </div>

              <div>
                <label htmlFor="req-hospital-name" className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">
                  Hospital Name
                </label>
                <div className="relative">
                  <Building className="w-5 h-5 absolute left-3 top-3.5 text-slate-500" aria-hidden="true" />
                  <input
                    id="req-hospital-name"
                    type="text" required
                    value={hospitalName}
                    onChange={(e) => setHospitalName(e.target.value)}
                    placeholder="e.g. Apollo Hospital"
                    className="w-full border border-slate-300 rounded-xl pl-10 pr-4 py-3 text-sm font-medium text-slate-800 focus:ring-2 focus:ring-blood-600 bg-white"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="req-hospital-address" className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">
                  Hospital Address / Area
                </label>
                <div className="relative">
                  <MapPin className="w-5 h-5 absolute left-3 top-3.5 text-slate-500" aria-hidden="true" />
                  <input
                    id="req-hospital-address"
                    type="text" required
                    value={hospitalAddress}
                    onChange={(e) => setHospitalAddress(e.target.value)}
                    placeholder="e.g. Jubilee Hills, Hyderabad"
                    className="w-full border border-slate-300 rounded-xl pl-10 pr-4 py-3 text-sm font-medium text-slate-800 focus:ring-2 focus:ring-blood-600 bg-white"
                  />
                </div>
              </div>

              {/* Auto-generated WhatsApp message preview */}
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
                <div className="flex items-center space-x-2 mb-2">
                  <AlertTriangle className="w-4 h-4 text-amber-700" aria-hidden="true" />
                  <span className="text-xs font-bold text-amber-900 uppercase tracking-wide">Alert Message Preview</span>
                </div>
                <p className="text-xs text-amber-950 font-mono bg-white/80 p-3 rounded-lg border border-amber-100 leading-relaxed break-words">
                  "{messagePreview}"
                </p>
              </div>

              <div className="flex flex-col-reverse sm:flex-row gap-3">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="flex items-center justify-center space-x-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold px-5 py-3.5 rounded-xl border border-slate-200 text-sm"
                >
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  <span>Back</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStep(3)}
                  className="flex-1 bg-blood-700 hover:bg-blood-800 text-white font-black py-3.5 rounded-xl flex items-center justify-center space-x-2 shadow-lg text-sm"
                >
                  <span>Continue to Verification</span>
                  <ChevronRight className="w-5 h-5" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {/* ── STEP 3: OTP & Submit ── */}
          {step === 3 && (
            <div className="space-y-5">
              <h2 className="font-black text-slate-800 text-base flex items-center space-x-2">
                <PhoneCall className="w-4 h-4 text-blood-600" aria-hidden="true" />
                <span>Requester Verification</span>
              </h2>

              {/* Summary card */}
              <div className="bg-slate-50 rounded-xl border border-slate-200 p-4 space-y-2">
                <h3 className="text-xs font-bold text-slate-600 uppercase tracking-wide mb-3">Request Summary</h3>
                <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                  <div className="flex items-center space-x-2">
                    <Droplets className="w-4 h-4 text-blood-500 flex-shrink-0" aria-hidden="true" />
                    <span className="text-slate-600">Blood Group:</span>
                    <strong className="text-blood-700">{bloodGroup}</strong>
                  </div>
                  <div className="flex items-center space-x-2">
                    <Heart className="w-4 h-4 text-rose-500 flex-shrink-0" aria-hidden="true" />
                    <span className="text-slate-600">Units:</span>
                    <strong className="text-slate-800">{unitsNeeded}</strong>
                  </div>
                  <div className="flex items-start space-x-2 col-span-2 min-w-0">
                    <Building className="w-4 h-4 text-slate-500 flex-shrink-0 mt-0.5" aria-hidden="true" />
                    <span className="text-slate-700 text-xs break-words">{hospitalName}, {hospitalAddress}</span>
                  </div>
                </div>
              </div>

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
                phoneLabel="Your Mobile Number"
                verifyButtonLabel="Verify Number"
              />

              {error && (
                <div
                  id="create-request-error"
                  role="alert"
                  className="bg-red-50 border border-red-200 text-red-800 text-xs font-medium px-4 py-3 rounded-xl flex items-center space-x-2"
                >
                  <AlertTriangle className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              <div className="flex flex-col-reverse sm:flex-row gap-3">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="flex items-center justify-center space-x-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold px-5 py-3.5 rounded-xl border border-slate-200 text-sm"
                >
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  <span>Back</span>
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting || !otpVerified}
                  aria-describedby={error ? 'create-request-error' : undefined}
                  className="flex-1 bg-blood-700 hover:bg-blood-800 disabled:bg-slate-400 disabled:cursor-not-allowed text-white font-black py-3.5 px-4 rounded-xl flex items-center justify-center space-x-2 shadow-lg text-sm"
                >
                  {isSubmitting ? (
                    <>
                      <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      <span>Dispatching Waves...</span>
                    </>
                  ) : (
                    <>
                      <Ambulance className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                      <span>Confirm & Start Escalation Waves</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}

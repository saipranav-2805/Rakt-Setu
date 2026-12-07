import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Database,
  FileWarning,
  HeartHandshake,
  Lock,
  Scale,
  Stethoscope,
  Trash2,
} from 'lucide-react';

export default function DisclaimerPage() {
  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Header */}
      <div className="bg-night-2 rounded-3xl p-5 sm:p-8 text-white shadow-xl border border-night-line">
        <div className="inline-flex items-center space-x-2 bg-amber-400/15 border border-plasma/50/30 text-amber-200 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider mb-4">
          <Scale className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Medical &amp; Legal Disclaimer</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
          Important Clinical, Legal &amp; Privacy Notice
        </h1>
        <p className="text-sm text-slate-200 leading-relaxed mt-2 max-w-2xl">
          RaktSetu is an emergency blood donor coordination platform. Please read these terms regarding
          voluntary donation laws, medical screening boundaries, DPDP Act 2023 data rights, and synthetic demo data.
        </p>
      </div>

      {/* Primary Warning Banner */}
      <div
        role="note"
        className="bg-plasma/10 border border-plasma/50 rounded-2xl p-4 sm:p-5 flex items-start gap-3 shadow-[0_24px_48px_-28px_rgba(0,0,0,0.85)]"
      >
        <AlertTriangle className="w-5 h-5 text-plasma flex-shrink-0 mt-0.5" aria-hidden="true" />
        <div className="min-w-0">
          <h2 className="text-sm font-black text-plasma">Not a Medical Service or Blood Bank</h2>
          <p className="text-xs sm:text-sm text-plasma leading-relaxed mt-1">
            RaktSetu does not collect, test, store, or supply blood, nor does it provide medical advice or diagnosis.
            Final donor eligibility, cross-matching, and transfusion safety are decided solely by a licensed blood bank
            or qualified medical doctor.
          </p>
        </div>
      </div>

      {/* Four Key Sections */}
      <div
        data-tour="disclaimer-overview"
        className="grid grid-cols-1 md:grid-cols-2 gap-4"
      >
        {/* 1. No Payment for Blood */}
        <section
          aria-labelledby="disclaimer-voluntary"
          className="bg-night-2 rounded-2xl border border-night-line p-5 sm:p-6 shadow-[0_24px_48px_-28px_rgba(0,0,0,0.85)] space-y-3"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-haem/15 text-haem flex items-center justify-center flex-shrink-0">
              <HeartHandshake className="w-5 h-5" aria-hidden="true" />
            </div>
            <h2 id="disclaimer-voluntary" className="text-base font-black text-blush">
              1. Voluntary &amp; Unpaid Donation Only
            </h2>
          </div>
          <p className="text-xs sm:text-sm text-blush-muted leading-relaxed">
            Offering, demanding, or accepting money or material payment for blood donation is strictly prohibited.
            Under the <strong>Drugs &amp; Cosmetics Act, 1940</strong> (and Drugs Rules) and{' '}
            <strong>National Blood Transfusion Council (NBTC)</strong> guidelines, blood donation in India must be
            100% voluntary and non-remunerated.
          </p>
          <p className="text-xs text-blush-muted leading-relaxed">
            Any request or user suspected of solicitation, commercial brokerage, or coercion can be flagged for
            integrity review and banned.
          </p>
        </section>

        {/* 2. Self-Declared Screening Only */}
        <section
          aria-labelledby="disclaimer-screening"
          className="bg-night-2 rounded-2xl border border-night-line p-5 sm:p-6 shadow-[0_24px_48px_-28px_rgba(0,0,0,0.85)] space-y-3"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center flex-shrink-0">
              <Stethoscope className="w-5 h-5" aria-hidden="true" />
            </div>
            <h2 id="disclaimer-screening" className="text-base font-black text-blush">
              2. Self-Declared Screening Only
            </h2>
          </div>
          <p className="text-xs sm:text-sm text-blush-muted leading-relaxed">
            Eligibility checks during onboarding—including age, weight, blood group, and inter-donation cooldowns
            (90 days for male donors, 120 days for female donors)—are based solely on{' '}
            <strong>unverified self-declarations</strong>.
          </p>
          <p className="text-xs text-blush-muted leading-relaxed">
            Matching or dispatching a donor notification does not certify clinical fitness. Licensed hospital or blood
            bank staff must perform mandatory pre-donation medical examination and laboratory screening before
            collection.
          </p>
        </section>

        {/* 3. DPDP Act 2023 Consent & Deletion */}
        <section
          aria-labelledby="disclaimer-dpdp"
          className="bg-night-2 rounded-2xl border border-night-line p-5 sm:p-6 shadow-[0_24px_48px_-28px_rgba(0,0,0,0.85)] space-y-3"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-400/15 text-emerald-300 flex items-center justify-center flex-shrink-0">
              <Lock className="w-5 h-5" aria-hidden="true" />
            </div>
            <h2 id="disclaimer-dpdp" className="text-base font-black text-blush">
              3. DPDP Act 2023 Consent &amp; Erasure
            </h2>
          </div>
          <p className="text-xs sm:text-sm text-blush-muted leading-relaxed">
            In alignment with the <strong>Digital Personal Data Protection (DPDP) Act, 2023</strong>, donors provide
            explicit, purpose-limited consent for emergency matching and alert dispatch. Donor phone numbers remain
            masked until the donor explicitly accepts a request.
          </p>
          <div className="bg-night border border-night-line rounded-xl p-3 flex items-start gap-2.5">
            <Trash2 className="w-4 h-4 text-blush-muted flex-shrink-0 mt-0.5" aria-hidden="true" />
            <p className="text-xs text-blush-muted leading-relaxed min-w-0">
              Registered donors can withdraw consent and erase their donor profile and personal data at any time via the
              authenticated self-deletion endpoint{' '}
              <code className="px-1.5 py-0.5 rounded bg-night-line text-blush font-mono text-[11px] break-all">
                DELETE /api/v1/donors/me
              </code>
              .
            </p>
          </div>
        </section>

        {/* 4. Synthetic Demo Data & Attribution */}
        <section
          aria-labelledby="disclaimer-demo"
          className="bg-night-2 rounded-2xl border border-night-line p-5 sm:p-6 shadow-[0_24px_48px_-28px_rgba(0,0,0,0.85)] space-y-3"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center flex-shrink-0">
              <Database className="w-5 h-5" aria-hidden="true" />
            </div>
            <h2 id="disclaimer-demo" className="text-base font-black text-blush">
              4. Synthetic Demo Data &amp; Attribution
            </h2>
          </div>
          <p className="text-xs sm:text-sm text-blush-muted leading-relaxed">
            RaktSetu is an independent implementation inspired by the <strong>Rakt Khoj</strong> pitch. All seeded
            donors and interactive guided demo tours use <strong>synthetic data</strong> and simulated notifications
            kept apart from real accounts. Simulated donors are never contacted. Real donors are alerted by email only.
          </p>
          <p className="text-xs text-blush-muted leading-relaxed">
            Public homepage metrics separately report seeded demo donors versus registered real donors and only show
            measured wave-1 dispatch latency when timed runs exist in the audit log.
          </p>
        </section>
      </div>

      {/* Footer Actions */}
      <div className="bg-night-2 rounded-2xl border border-night-line p-4 sm:p-5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 shadow-[0_24px_48px_-28px_rgba(0,0,0,0.85)]">
        <div className="flex items-center gap-2.5 text-xs text-blush-muted">
          <FileWarning className="w-4 h-4 text-haem flex-shrink-0" aria-hidden="true" />
          <span>In a life-threatening emergency, always contact local hospital emergency services immediately.</span>
        </div>
        <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
          <Link
            to="/"
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-night hover:bg-night-line text-blush text-xs font-bold border border-night-line"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Back to Home</span>
          </Link>
          <Link
            to="/register-donor"
            className="inline-flex items-center justify-center px-4 py-2.5 rounded-xl bg-haem hover:bg-[#FF5464] text-night text-xs font-bold shadow-[0_24px_48px_-28px_rgba(0,0,0,0.85)]"
          >
            Become a Donor
          </Link>
        </div>
      </div>
    </div>
  );
}

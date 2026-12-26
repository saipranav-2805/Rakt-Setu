/** Plain words for the codes the server stores, so visitors never read raw constants. */
const LABELS: Record<string, string> = {
  // Donors
  ACCEPTED: 'Confirmed',
  WAITLISTED: 'On standby',
  DECLINED: 'Said no',
  NOTIFIED: 'Alerted',
  CANDIDATE: 'Not alerted',
  // Log entries
  REQUEST_CREATED: 'Request created',
  WAVE_DISPATCHED: 'Donors alerted',
  DONOR_ACCEPTED: 'Donor confirmed',
  DONOR_WAITLISTED: 'Donor on standby',
  DONOR_DECLINED: 'Donor said no',
  // Collections
  auditevents: 'Log entries'
};

export function plainLabel(code: string): string {
  const known = LABELS[code];
  if (known) return known;
  const words = code.replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

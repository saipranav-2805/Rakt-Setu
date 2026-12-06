import { EmailMessage } from './EmailSender.js';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function layout(heading: string, bodyHtml: string): string {
  return `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#1e293b">
<h2 style="margin:0 0 16px;color:#8a1f3d">${escapeHtml(heading)}</h2>
${bodyHtml}
<p style="margin-top:28px;font-size:12px;color:#64748b">RaktSetu is a portfolio project. This message was sent by a demo deployment.</p>
</div>`;
}

export function otpEmail(to: string, code: string, ttlMinutes: number): EmailMessage {
  const text = `Your RaktSetu verification code is ${code}. It expires in ${ttlMinutes} minutes. If you did not ask for it, ignore this email.`;
  const html = layout(
    'Your verification code',
    `<p style="font-size:32px;letter-spacing:6px;font-weight:700;margin:12px 0">${escapeHtml(code)}</p>
<p>It expires in ${ttlMinutes} minutes. If you did not ask for it, you can ignore this email.</p>`
  );
  return { to, subject: `${code} is your RaktSetu code`, text, html };
}

export interface DonorAlertEmailInput {
  to: string;
  donorName?: string;
  bloodGroup: string;
  hospitalName: string;
  distanceKm: number;
  requestCode: string;
  requestLink: string;
  urgency: string;
}

export function donorAlertEmail(input: DonorAlertEmailInput): EmailMessage {
  const greeting = input.donorName ? `Hi ${input.donorName.split(' ')[0]},` : 'Hello,';
  const text = `${greeting}
${input.bloodGroup} blood is needed at ${input.hospitalName}, about ${input.distanceKm} km from you (${input.urgency}).
Respond here: ${input.requestLink}
Request ${input.requestCode}`;
  const html = layout(
    `${input.bloodGroup} blood needed nearby`,
    `<p>${escapeHtml(greeting)}</p>
<p><strong>${escapeHtml(input.hospitalName)}</strong>, about ${input.distanceKm} km from you. Urgency: ${escapeHtml(input.urgency)}.</p>
<p><a href="${escapeHtml(input.requestLink)}" style="display:inline-block;background:#8a1f3d;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600">Respond to this request</a></p>
<p style="font-size:13px;color:#64748b">Request ${escapeHtml(input.requestCode)}</p>`
  );
  return {
    to: input.to,
    subject: `${input.urgency === 'critical' ? 'Urgent: ' : ''}${input.bloodGroup} blood needed near you`,
    text,
    html
  };
}

export interface RequesterUpdateEmailInput {
  to: string;
  requestCode: string;
  trackLink: string;
  headline: string;
  detail: string;
}

export function requesterUpdateEmail(input: RequesterUpdateEmailInput): EmailMessage {
  const text = `${input.headline}\n${input.detail}\nTrack it live: ${input.trackLink}`;
  const html = layout(
    input.headline,
    `<p>${escapeHtml(input.detail)}</p>
<p><a href="${escapeHtml(input.trackLink)}" style="color:#8a1f3d;font-weight:600">Open the live dashboard for ${escapeHtml(input.requestCode)}</a></p>`
  );
  return { to: input.to, subject: input.headline, text, html };
}

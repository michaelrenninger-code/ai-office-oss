import type { MailSubmissionView } from '@nocobase/app-plugin-mail/client';

// SMTP may accept the envelope for only some recipients. Only report
// addresses that came from the approved message, never provider text.
export function deliveryResult(
  mail: { to: readonly string[]; cc: readonly string[] },
  submission: MailSubmissionView,
) {
  const { status, error } = submission;
  if (status !== 'accepted')
    return {
      delivery: [
        'pending',
        'submitting',
        'queued',
        'failed',
        'cancelled',
      ].includes(status)
        ? status
        : 'unknown',
    };
  if (!error) return { delivery: 'accepted' };
  if (error.code !== 'SMTP_RECIPIENTS_REJECTED' || !error.recipients)
    return { delivery: 'unknown' };
  const approved = [...mail.to, ...mail.cc];
  const accepted = new Set(
    error.recipients.accepted.map((address) => address.trim().toLowerCase()),
  );
  const rejected = new Set(
    error.recipients.rejected.map((address) => address.trim().toLowerCase()),
  );
  if (
    !accepted.size ||
    !rejected.size ||
    accepted.size + rejected.size !== approved.length ||
    approved.some(
      (address) =>
        accepted.has(address.toLowerCase()) ===
        rejected.has(address.toLowerCase()),
    )
  )
    return { delivery: 'unknown' };
  return {
    delivery: 'partial',
    rejected: approved.filter((address) => rejected.has(address.toLowerCase())),
  };
}

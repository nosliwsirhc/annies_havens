// Sending the site's own emails through Resend: job applications, delivery
// alerts and FileDrop alerts (the contact form's email is sent in contact.ts).
import { env } from 'cloudflare:workers';

// Every email the site sends carries a `source` tag, which tells
// api/resend-events.ts what a failed email was about, and who hears of it:
// - an inquiry (contact.ts) or a job application (apply.ts): ALERT_TO gets an
//   alert, with it in it;
// - an alert: CONTACT_TO gets a notice that alerts are failing;
// - that notice: nobody can be emailed, so only the Worker log says so.
// No kind of email is alerted on by its own kind, so a broken address can't
// start a loop.
export const SOURCE = {
  inquiry: 'contact-form',
  application: 'job-application',
  alert: 'delivery-alert',
  notice: 'delivery-alert-notice',
} as const;

export const DEFAULT_CONTACT_TO = 'recruitment@annieshavens.ca';
export const DEFAULT_FROM = "Annie's Havens <noreply@annieshavens.ca>";

// The Resend API key. Accept either name; `RESEND_TOKEN` is what's set on the Worker.
export const resendApiKey = () => env.RESEND_TOKEN ?? env.RESEND_API_KEY;

// Where alerts go: ALERT_TO, one address or several separated by commas.
export const alertRecipients = () => (env.ALERT_TO ?? '').split(',').map((s) => s.trim()).filter(Boolean);

// Send through Resend; true once it is accepted. Resend refuses a reused
// idempotency key with a different body (409 invalid_idempotent_request): an
// email with that key already went out, so that counts as sent too. `log` is
// the prefix for the Worker log, such as "[resend-events]"; `timeoutMs` is
// longer for an email carrying a résumé.
export async function sendEmail(
  apiKey: string,
  idempotencyKey: string,
  email: Record<string, unknown>,
  log: string,
  timeoutMs = 10_000,
): Promise<boolean> {
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json', 'idempotency-key': idempotencyKey },
      body: JSON.stringify(email),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.ok) {
      await res.body?.cancel().catch(() => {});
      return true;
    }
    const name = await res
      .json()
      .then((body) => {
        const n = (body as Record<string, unknown> | null)?.name;
        return typeof n === 'string' ? n.trim() : '';
      })
      .catch(() => '');
    if (res.status === 409 && name === 'invalid_idempotent_request') return true;
    // Status and error name only: the body can echo the email, which is personal data.
    console.error(`${log} Resend refused the email: HTTP ${res.status}${name ? ` (${name})` : ''}`);
    return false;
  } catch (err) {
    console.error(`${log} Could not reach Resend:`, err instanceof Error ? err.message : err);
    return false;
  }
}

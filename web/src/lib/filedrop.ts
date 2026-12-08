// Sends each contact-form inquiry to FileDrop, the agency's records system,
// which keeps it and files it under Annie's Havens. The email to the
// recruitment mailbox (api/contact.ts) stays the safety net: this runs after
// alongside it, whether or not it is sent, in the background, and never
// changes the visitor's answer.
//
// It is off until FILEDROP_ENQUIRY_KEY is set on the Worker; then
// FILEDROP_URL is needed too. FileDrop's contract (its
// docs/plans/website-enquiries.md, section 7): a POST to
// /api/website/enquiries signed with Standard Webhooks headers, the same
// webhook-id on every retry (FileDrop files each id once), a fresh timestamp
// and signature on every attempt.
import { env } from 'cloudflare:workers';
import { DEFAULT_FROM, SOURCE, alertRecipients, resendApiKey, sendEmail } from './resend';
import { importWebhookKey, signWebhook } from './webhook-signature';

const PATH = '/api/website/enquiries';
// FileDrop's edge refuses a request without a User-Agent.
const USER_AGENT = "AnniesHavensWebsite/1.0 (+https://www.annieshavens.ca)";
// FileDrop refuses bodies over 32 KB. The form's limits keep a real inquiry
// well under that.
const MAX_BODY_BYTES = 32 * 1024;
// The choice in the form's "I am a..." list that is a foster-parent enquiry.
const FOSTER_PARENT_ROLE = 'Prospective Foster Parent';

// Cloudflare keeps background work alive for about 30 seconds after the
// reply. The attempts stop starting after ATTEMPTS_BUDGET_MS, which leaves
// time for the alert email (up to 10 seconds) if they all fail.
const ATTEMPTS_BUDGET_MS = 17_000;
const ATTEMPT_TIMEOUT_MS = 6_000;
// Waits before the second, third and fourth attempts.
const BACKOFF_MS = [1_000, 2_000, 4_000];

const LOG = '[contact/filedrop]';

export type Inquiry = { first: string; last: string; email: string; phone: string; role: string; message: string };

// A way to keep work running after the reply, such as the Worker's
// ctx.waitUntil.
type KeepAlive = (work: Promise<unknown>) => void;

// Why an inquiry didn't reach FileDrop: for the log and the alert, never
// holding anything the visitor typed.
type Failure = { reason: string; todo: string };

// The JSON FileDrop expects. Empty fields are left out. FileDrop refuses text
// holding a null character, which nobody types, so it is dropped.
function enquiryBody(inquiry: Inquiry): string {
  const data: Record<string, string> = {};
  for (const key of ['first', 'last', 'email', 'phone', 'role', 'message'] as const) {
    const value = inquiry[key].replaceAll('\0', '');
    if (value) data[key] = value;
  }
  const type = inquiry.role === FOSTER_PARENT_ROLE ? 'enquiry.foster_parent' : 'enquiry.contact';
  return JSON.stringify({ type, data });
}

const isJson = (res: Response) => (res.headers.get('content-type') ?? '').toLowerCase().includes('json');

// Let go of an answer's body without reading it, so it doesn't hold a
// connection. A body that already broke off doesn't matter here.
const discard = (res: Response) => res.body?.cancel().catch(() => {});

// FileDrop's error answers are application/problem+json with a `code`. Only a
// plain short code is kept, so nothing the visitor typed reaches the log.
async function problemCode(res: Response): Promise<string> {
  if (!isJson(res)) {
    await discard(res);
    return '';
  }
  try {
    const code = ((await res.json()) as { code?: unknown } | null)?.code;
    return typeof code === 'string' && /^[\w.:-]{1,64}$/.test(code) ? code : '';
  } catch {
    return '';
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Post the inquiry, retrying FileDrop's 5xx answers and network failures with
// the same id. Returns null once FileDrop has it, or why it doesn't.
async function post(url: string, secret: string, inquiry: Inquiry): Promise<Failure | null> {
  let key: CryptoKey;
  try {
    key = await importWebhookKey(secret, 'sign');
  } catch {
    return {
      reason: 'FILEDROP_ENQUIRY_KEY on the website is not a valid whsec_ signing key.',
      todo: 'Set FILEDROP_ENQUIRY_KEY on the annies-havens-web Worker to the key FileDrop gave for this website.',
    };
  }
  const body = enquiryBody(inquiry);
  if (new TextEncoder().encode(body).length > MAX_BODY_BYTES) {
    return { reason: 'The inquiry is larger than FileDrop accepts (32 KB).', todo: 'Enter it in FileDrop by hand.' };
  }

  const id = crypto.randomUUID();
  const started = Date.now();
  let last: Failure = { reason: 'FileDrop could not be reached.', todo: '' };
  for (let attempt = 0; ; attempt++) {
    // Every attempt ends within the budget, so the alert still has time.
    const left = ATTEMPTS_BUDGET_MS - (Date.now() - started);
    try {
      const timestamp = Math.floor(Date.now() / 1000);
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'user-agent': USER_AGENT,
          'webhook-id': id,
          'webhook-timestamp': String(timestamp),
          'webhook-signature': await signWebhook(key, id, timestamp, body),
        },
        body,
        // A redirect would turn the POST into a GET; FileDrop doesn't redirect.
        redirect: 'manual',
        signal: AbortSignal.timeout(Math.min(ATTEMPT_TIMEOUT_MS, left)),
      });
      // 201 new, 200 already received, both JSON. Any other success is not
      // FileDrop (FILEDROP_URL points somewhere else), so it isn't trusted.
      if (res.ok) {
        const filed = (res.status === 200 || res.status === 201) && isJson(res);
        await discard(res);
        if (filed) return null;
        console.error(`${LOG} HTTP ${res.status} from FILEDROP_URL is not an answer from FileDrop.`);
        return {
          reason: `The address in FILEDROP_URL answered HTTP ${res.status}, which is not an answer from FileDrop.`,
          todo: `Check FILEDROP_URL on the annies-havens-web Worker: it should be FileDrop's address, such as https://<FileDrop host>, with no path. Enter the inquiry in FileDrop by hand.`,
        };
      }
      const code = await problemCode(res);
      console.error(`${LOG} FileDrop answered HTTP ${res.status}${code ? ` (${code})` : ''} on attempt ${attempt + 1}.`);
      if (res.status < 500) return refused(res.status, code);
      last = {
        reason: `FileDrop answered HTTP ${res.status}${code ? ` (${code})` : ''}, ${attempt + 1} ${attempt ? 'times' : 'time'}.`,
        todo: '',
      };
    } catch (err) {
      const why = err instanceof Error && err.name === 'TimeoutError' ? 'timed out' : 'failed';
      console.error(`${LOG} Attempt ${attempt + 1} to reach FileDrop ${why}:`, err instanceof Error ? err.message : err);
      last = { reason: `FileDrop could not be reached (${attempt + 1} ${attempt ? 'tries' : 'try'}, the last one ${why}).`, todo: '' };
    }
    const wait = BACKOFF_MS[attempt];
    // Another attempt only if it would still have at least two seconds.
    if (wait === undefined || ATTEMPTS_BUDGET_MS - (Date.now() - started) < wait + 2_000) break;
    await sleep(wait);
  }
  return { ...last, todo: 'FileDrop may be down. Enter the inquiry in FileDrop by hand, and check FileDrop is working.' };
}

// A 4xx or 3xx answer: retrying the same request would get the same answer.
function refused(status: number, code: string): Failure {
  const reason = `FileDrop refused it: HTTP ${status}${code ? ` (${code})` : ''}.`;
  const hand = 'Enter the inquiry in FileDrop by hand.';
  if (status === 401) {
    return { reason, todo: `FileDrop did not accept the website's signature: FILEDROP_ENQUIRY_KEY on the annies-havens-web Worker does not match the key FileDrop has for this website, or the Worker's clock is off. ${hand}` };
  }
  if (status === 403 || status === 429) {
    return { reason, todo: `FileDrop's firewall turned it away (${status === 429 ? 'too many requests' : 'blocked'}). ${hand}` };
  }
  if (status === 404 || (status >= 300 && status < 400)) {
    return { reason, todo: `Check FILEDROP_URL on the annies-havens-web Worker: it should be FileDrop's address, such as https://<FileDrop host>, with no path. ${hand}` };
  }
  return { reason, todo: `FileDrop found something in the inquiry it would not take. ${hand}` };
}

// Email ALERT_TO that an inquiry didn't reach FileDrop, with the inquiry, so
// it can be entered by hand. Tagged as a delivery alert, so if this email is
// lost too, api/resend-events.ts tells CONTACT_TO instead.
async function alert(failure: Failure, inquiryText: string, emailSent: Promise<boolean>): Promise<void> {
  const apiKey = resendApiKey();
  const alertTo = alertRecipients();
  if (!apiKey || !alertTo.length) {
    console.error(`${LOG} Could not send the alert: RESEND_TOKEN or ALERT_TO is not set on the Worker.`);
    return;
  }
  // The email usually finished long ago; don't let a hung one hold the alert.
  const sent = await Promise.race([emailSent, sleep(3_000).then(() => null)]);
  const emailLine =
    sent === true
      ? 'accepted for delivery, so it should have this inquiry too (a separate delivery alert follows if it is not delivered).'
      : sent === false
        ? 'NOT sent either. This alert is the only copy of the inquiry.'
        : 'still sending when this alert was written. Check the recruitment mailbox for it.';
  const text =
    `An inquiry from the website's contact form did not reach FileDrop.\n\n` +
    `What happened: ${failure.reason}\n` +
    `The email to the recruitment mailbox: ${emailLine}\n\n` +
    `What to do: ${failure.todo}\n\n` +
    `The inquiry:\n\n${inquiryText}`;
  const accepted = await sendEmail(
    apiKey,
    `filedrop-alert/${crypto.randomUUID()}`,
    {
      from: env.CONTACT_FROM ?? DEFAULT_FROM,
      to: alertTo,
      subject: 'Website inquiry not saved in FileDrop',
      text,
      tags: [{ name: 'source', value: SOURCE.alert }],
    },
    LOG,
  );
  if (!accepted) console.error(`${LOG} The alert was not sent.`);
}

async function forward(inquiry: Inquiry, inquiryText: string, emailSent: Promise<boolean>): Promise<void> {
  const secret = env.FILEDROP_ENQUIRY_KEY?.trim();
  if (!secret) return;
  let failure: Failure | null;
  let url: URL | null = null;
  try {
    url = new URL(PATH, env.FILEDROP_URL);
  } catch {
    url = null;
  }
  if (!url || (url.protocol !== 'https:' && !(import.meta.env.DEV && url.protocol === 'http:'))) {
    failure = {
      reason: 'FILEDROP_URL on the website is missing or is not an https:// address.',
      todo: "Set FILEDROP_URL on the annies-havens-web Worker to FileDrop's address, such as https://<FileDrop host>.",
    };
  } else {
    failure = await post(url.href, secret, inquiry);
  }
  if (!failure) return;
  console.error(`${LOG} The inquiry did not reach FileDrop. ${failure.reason}`);
  await alert(failure, inquiryText, emailSent);
}

// Send the inquiry to FileDrop in the background, if it is set up.
// `inquiryText` is the inquiry as the recruitment email shows it, and
// `emailSent` whether that email went out, both for the alert. Never throws.
export function forwardToFileDrop(
  keepAlive: KeepAlive | undefined,
  inquiry: Inquiry,
  inquiryText: string,
  emailSent: Promise<boolean>,
) {
  if (!env.FILEDROP_ENQUIRY_KEY?.trim()) return;
  const work = forward(inquiry, inquiryText, emailSent).catch((err) => {
    console.error(`${LOG} Unexpected error:`, err instanceof Error ? err.message : err);
  });
  if (keepAlive) keepAlive(work);
  else console.warn(`${LOG} No waitUntil available; FileDrop may not get the inquiry before the Worker stops.`);
}

// A job application from the Careers page (components/JobApplicationForm.astro),
// sent as multipart/form-data with the résumé.
//
// 1) Turnstile must pass; 2) first and last name, email, phone and a résumé are
// required, and the résumé must be a PDF or Word (.docx) file up to 10 MB
// (checked as FileDrop checks it); 3) the recruitment mailbox gets an email
// with the answers and the résumé attached (the safety net; the applicant's
// answer depends only on it); 4) FileDrop gets the application, and then the
// résumé, in the background (lib/filedrop.ts; off until FileDrop takes job
// applications). No answer to a question turns anyone away.
//
// Ported from the Safe Harbours site's api/apply.ts (owner, 2026-12-08: the
// same questions; emailed to recruitment@annieshavens.ca; live now, email only).
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { site } from '../../data/site';
import { forwardApplicationToFileDrop, keepAliveFrom } from '../../lib/filedrop';
import { FIELD_MAX_LENGTH, MESSAGE_MAX_LENGTH, isValidEmail, isValidPhone } from '../../lib/form';
import { MAX_RESUME_BYTES, RESUME_REFUSED, applicationRows, checkResume, readApplication, sha256Hex, toBase64, type Applicant } from '../../lib/job-application';
import { readBodyBytes } from '../../lib/read-body';
import { DEFAULT_CONTACT_TO, DEFAULT_FROM, SOURCE, resendApiKey, sendEmail } from '../../lib/resend';
import { checkTurnstile } from '../../lib/turnstile';

export const prerender = false;

// The résumé and a few kilobytes of answers. A larger request is refused before
// it is read past this, so it can't fill the Worker's memory.
const MAX_REQUEST_BYTES = MAX_RESUME_BYTES + 64 * 1024;

const LOG = '[apply]';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const fail = (error: string, status: number) => json({ ok: false, error }, status);
const orEmail = `email your résumé to ${site.newHomesEmail}`;
// Names go into the email's subject, which must stay on one line.
const oneLine = (s: string) => s.replace(/[\r\n\t]+/g, ' ');

export const POST: APIRoute = async ({ request, clientAddress, locals }) => {
  const type = request.headers.get('content-type') ?? '';
  if (!type.toLowerCase().startsWith('multipart/form-data')) return fail('Invalid request.', 400);
  // A stated length over the limit is refused before reading anything.
  if (Number(request.headers.get('content-length') ?? 0) > MAX_REQUEST_BYTES) return fail(RESUME_REFUSED, 413);

  let form: FormData;
  try {
    const body = await readBodyBytes(request, MAX_REQUEST_BYTES);
    if (!body) return fail(RESUME_REFUSED, 413);
    form = await new Response(body, { headers: { 'content-type': type } }).formData();
  } catch {
    return fail('Invalid request.', 400);
  }
  const get = (name: string): string => {
    const value = form.get(name);
    return typeof value === 'string' ? value.trim() : '';
  };
  const getAll = (name: string): string[] => form.getAll(name).filter((v): v is string => typeof v === 'string');

  // 1) The spam check.
  const check = await checkTurnstile(get('token'), clientAddress);
  if (check === 'not-configured') {
    console.error(`${LOG} TURNSTILE_SECRET_KEY is not set on the Worker.`);
    return fail(`Applications can't be sent right now. Please ${orEmail}.`, 500);
  }
  if (check !== 'passed') return fail('Verification failed. Please try the check again.', 400);

  // 2) What is required. Over-long input is refused with a clear message, never cut short.
  const first = oneLine(get('first'));
  const last = oneLine(get('last'));
  const email = get('email');
  const phone = get('phone');
  // A browser sends a note's line breaks as two characters but counts them as one against the box's limit.
  const message = get('msg').replace(/\r\n?/g, '\n');
  if (message.length > MESSAGE_MAX_LENGTH) {
    return fail(`Your note is too long (${MESSAGE_MAX_LENGTH.toLocaleString('en-CA')} characters at most). Please shorten it and send again.`, 422);
  }
  const long = (
    [
      ['first name', first],
      ['last name', last],
      ['email address', email],
      ['phone number', phone],
      ['other experience', get('settingsOther')],
    ] as const
  ).find(([, v]) => v.length > FIELD_MAX_LENGTH);
  if (long) return fail(`Your ${long[0]} is too long. Please shorten it and try again.`, 422);
  const file = form.get('resume');
  const missing: string[] = [];
  if (!first || !last) missing.push('your first and last name');
  if (!isValidEmail(email)) missing.push('a valid email address');
  if (!isValidPhone(phone)) missing.push('a 10-digit phone number');
  if (!(file instanceof File) || file.size === 0) missing.push('your résumé');
  if (missing.length) return fail(`Please include ${missing.join(', ')}.`, 422);
  if (!(file instanceof File) || file.size > MAX_RESUME_BYTES) return fail(RESUME_REFUSED, 422);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const resume = checkResume(file.name, bytes);
  if (!resume) return fail(RESUME_REFUSED, 422);

  const application = readApplication(get, getAll);
  const applicant: Applicant = { first, last, email, phone, message, application };
  const fullName = `${first} ${last}`;

  // 3) Email the recruitment mailbox, with the résumé.
  const text =
    `New job application\n\n` +
    `Name: ${fullName}\n` +
    `Email: ${email}\n` +
    `Phone: ${phone}\n` +
    `Résumé: ${resume.fileName} (attached)\n\n` +
    `${applicationRows(application).map((r) => `${r.question} ${r.value}`).join('\n')}\n` +
    (message ? `\n${message}\n` : '');
  const apiKey = resendApiKey();
  const emailSent: Promise<boolean> = apiKey
    ? sendEmail(
        apiKey,
        `apply/${crypto.randomUUID()}`,
        {
          from: env.CONTACT_FROM ?? DEFAULT_FROM,
          to: [env.CONTACT_TO ?? DEFAULT_CONTACT_TO],
          reply_to: email,
          subject: `Job application from ${fullName}`,
          text,
          attachments: [{ filename: resume.fileName, content: toBase64(bytes) }],
          // Tells api/resend-events.ts that a failure is a lost application.
          tags: [{ name: 'source', value: SOURCE.application }],
        },
        LOG,
      )
    : Promise.resolve(false);

  // 4) FileDrop, whether or not the email went (in the background; off until it takes applications).
  const declaration = { ...resume, contentLength: bytes.length, sha256: await sha256Hex(bytes) };
  forwardApplicationToFileDrop(keepAliveFrom(locals), applicant, { declaration, bytes }, text, emailSent);

  if (!apiKey) {
    if (import.meta.env.DEV) {
      console.warn(`${LOG} No RESEND_TOKEN set, skipping the email (dev only).`);
      return json({ ok: true, dev: true });
    }
    console.error(`${LOG} RESEND_TOKEN is not set on the Worker.`);
    return fail(`Applications can't be sent right now. Please ${orEmail}.`, 500);
  }
  if (!(await emailSent)) {
    return fail(`We could not send your application. Please try again, or ${orEmail}.`, 502);
  }
  // 200 must mean "accepted for delivery": the form counts a 200 whose body
  // never arrives as sent. Any failure must use a 4xx or 5xx status.
  return json({ ok: true });
};

// Form utilities shared across the site's forms.

/**
 * Longest contact-form message we accept, checked in the form and again by
 * /api/contact. Longer messages are refused with a clear error, never cut short.
 */
export const MESSAGE_MAX_LENGTH = 5000;
/**
 * The contact form's "I am a…" choice for someone thinking about fostering.
 * For it the form asks what the Safe Harbours recruitment form asks (last
 * name, email, phone and closest city or region, all required), and FileDrop
 * files it as a foster-parent enquiry.
 */
export const FOSTER_PARENT_ROLE = 'Prospective Foster Parent';

/** Longest name, email, phone, role or region value /api/contact accepts (254 fits any valid email address). */
export const FIELD_MAX_LENGTH = 254;

/** Error text for a message over the limit (the form adds no count, so screen readers don't re-announce it). */
export const MESSAGE_TOO_LONG = `Please keep your message to ${MESSAGE_MAX_LENGTH.toLocaleString('en-CA')} characters or fewer`;
/** Error text for a name or email over the limit. */
export const FIELD_TOO_LONG = `Please keep this to ${FIELD_MAX_LENGTH} characters or fewer`;

/** Text kept to one line: for names and subjects that go into an email's subject line. */
export const oneLine = (s: string): string => s.replace(/[\r\n\t]+/g, ' ');

/** Text without null characters, which FileDrop refuses and nobody types. */
export const withoutNulls = (s: string): string => s.replaceAll('\0', '');

/** NANP local phone pattern once formatted: XXX-XXX-XXXX */
export const PHONE_LOCAL_PATTERN = /^\d{3}-\d{3}-\d{4}$/;

/**
 * Format a phone number as the user types. Ported from KinFlow's
 * phone-input `autoFormat`: strip everything but digits, drop a leading
 * country-code "1" (NANP area codes never start with 1), cap at 10 digits,
 * then group progressively into XXX-XXX-XXXX.
 */
export function formatPhone(raw: string): string {
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('1')) digits = digits.substring(1);
  digits = digits.substring(0, 10);
  if (digits.length === 0) return '';
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return digits.substring(0, 3) + '-' + digits.substring(3);
  return digits.substring(0, 3) + '-' + digits.substring(3, 6) + '-' + digits.substring(6);
}

/** True once a complete 10-digit NANP number has been entered (XXX-XXX-XXXX). */
export function isValidPhone(value: string): boolean {
  return PHONE_LOCAL_PATTERN.test(value.trim());
}

/**
 * Like {@link formatPhone}, but also maps a caret offset through the reformat
 * so the cursor stays where the user is editing instead of jumping to the end.
 * Returns the formatted value and the adjusted caret position.
 */
export function formatPhoneWithCaret(raw: string, caret: number): { value: string; caret: number } {
  const value = formatPhone(raw);
  // Count digits before the caret in the raw input...
  let digitsBefore = raw.slice(0, caret).replace(/\D/g, '').length;
  // ...and account for the leading "1" that formatPhone strips.
  if (raw.replace(/\D/g, '').startsWith('1') && digitsBefore > 0) digitsBefore -= 1;
  if (digitsBefore <= 0) return { value, caret: 0 };
  let seen = 0;
  for (let i = 0; i < value.length; i++) {
    if (value[i] >= '0' && value[i] <= '9') seen += 1;
    if (seen === digitsBefore) return { value, caret: i + 1 };
  }
  return { value, caret: value.length };
}

/**
 * Email validation pattern. This is the WHATWG / HTML5 `<input type="email">`
 * spec pattern - strict enough to catch real typos (missing @, bad domain,
 * spaces) without rejecting valid-but-unusual addresses.
 */
export const EMAIL_PATTERN =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

export function isValidEmail(value: string): boolean {
  return EMAIL_PATTERN.test(value.trim());
}

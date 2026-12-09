// Cloudflare Turnstile, the forms' spam check (api/contact.ts, api/apply.ts):
// the server confirms the token the widget gave the browser.
import { env } from 'cloudflare:workers';

const VERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
// Cloudflare's documented always-pass test secret. Only used in local dev;
// production must have TURNSTILE_SECRET_KEY set or the forms refuse to send.
const TEST_SECRET = '1x0000000000000000000000000000000AA';

/** 'not-configured': the Worker has no TURNSTILE_SECRET_KEY (outside dev), so the form must refuse. */
export type TurnstileResult = 'passed' | 'failed' | 'not-configured';

export async function checkTurnstile(token: string, ip: string | undefined): Promise<TurnstileResult> {
  // An empty value (a .dev.vars copied from the example) counts as not set.
  const secret = env.TURNSTILE_SECRET_KEY?.trim() || (import.meta.env.DEV ? TEST_SECRET : undefined);
  if (!secret) return 'not-configured';
  try {
    const body = new URLSearchParams({ secret, response: token });
    if (ip) body.set('remoteip', ip);
    const res = await fetch(VERIFY, { method: 'POST', body });
    return ((await res.json()) as { success?: boolean }).success === true ? 'passed' : 'failed';
  } catch {
    return 'failed';
  }
}

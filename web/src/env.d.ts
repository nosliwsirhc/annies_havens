// Browser globals the site's scripts use. Both are loaded from outside
// scripts and may be missing: gtag only exists after the visitor accepts
// analytics (ConsentBanner.astro), turnstile once Cloudflare's widget loads.
interface Window {
  gtag?: (...args: unknown[]) => void;
  turnstile?: { reset: (widget?: string | HTMLElement) => void };
}

// The Worker's secrets (set with `wrangler secret put`, see README), added to
// the Env type that `wrangler types` generates in worker-configuration.d.ts.
// All are optional: each route says what happens when one is missing.
declare namespace Cloudflare {
  interface Env {
    TURNSTILE_SECRET_KEY?: string;
    RESEND_TOKEN?: string;
    RESEND_API_KEY?: string;
    CONTACT_TO?: string;
    CONTACT_FROM?: string;
    // Delivery alerts (src/pages/api/resend-events.ts).
    RESEND_WEBHOOK_SECRET?: string;
    ALERT_TO?: string;
    // Inquiries sent to FileDrop (src/lib/filedrop.ts). Off while the code is unset.
    FILEDROP_CONNECTION_CODE?: string;
    FILEDROP_URL?: string;
    // Job applications to FileDrop: "on" once FileDrop takes them (they come
    // after its inquiries). The Careers form emails the recruitment mailbox either way.
    FILEDROP_JOB_APPLICATIONS?: string;
  }
}

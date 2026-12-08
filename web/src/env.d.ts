// Browser globals the site's scripts use. Both are loaded from outside
// scripts and may be missing: gtag only exists after the visitor accepts
// analytics (ConsentBanner.astro), turnstile once Cloudflare's widget loads.
interface Window {
  gtag?: (...args: unknown[]) => void;
  turnstile?: { reset: (widget?: string | HTMLElement) => void };
}

// Browser-side behaviour the site's forms share (components/ContactForm.astro,
// components/JobApplicationForm.astro): per-field errors, the form-level
// alert, and the card that morphs into the success message.

/**
 * Field errors for inputs `${inputPrefix}${name}` whose error text sits in
 * `${errorPrefix}${name}` inside the same `.field`.
 */
export function fieldErrors(inputPrefix: string, errorPrefix: string) {
  // Add or remove one id in the input's aria-describedby, keeping any others
  // (such as a hint that is always linked).
  const describedBy = (input: HTMLElement | null, id: string, on: boolean) => {
    if (!input) return;
    const ids = (input.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((x) => x && x !== id);
    if (on) ids.push(id);
    if (ids.length) input.setAttribute('aria-describedby', ids.join(' '));
    else input.removeAttribute('aria-describedby');
  };
  const setErr = (n: string, msg: string) => {
    const input = document.getElementById(inputPrefix + n);
    const field = input?.closest('.field');
    const errEl = document.getElementById(errorPrefix + n);
    if (msg) {
      field?.classList.add('err');
      input?.setAttribute('aria-invalid', 'true');
      // Point the field at its error only while it shows one: text that
      // aria-describedby names is read even when hidden, so a permanent link
      // made screen readers announce "Required" with no error (#21).
      describedBy(input, errorPrefix + n, true);
      if (errEl) errEl.textContent = msg;
    } else {
      field?.classList.remove('err');
      input?.removeAttribute('aria-invalid');
      describedBy(input, errorPrefix + n, false);
    }
  };
  // True when field `n` already shows exactly `msg`. Rewriting an error's text
  // makes screen readers announce it again (the errors are role=alert), so the
  // same message isn't written twice.
  const isShowing = (n: string, msg: string) =>
    !!document.getElementById(inputPrefix + n)?.closest('.field')?.classList.contains('err') &&
    document.getElementById(errorPrefix + n)?.textContent === msg;
  return { setErr, isShowing };
}

/** The form's own alert (`role=alert`): show, clear, or announce again. */
export function formAlert(el: HTMLElement | null) {
  // A pending re-announcement is cancelled by any newer message, or by
  // clearing, so it can't overwrite them.
  let frame = 0;
  const show = (m: string) => { cancelAnimationFrame(frame); if (el) el.textContent = m; };
  const clear = () => { cancelAnimationFrame(frame); if (el) el.textContent = ''; };
  // Say a message even if it's the same text as last time: clear it now and
  // set it on the next frame, so it's announced again.
  const announce = (m: string) => {
    clear();
    frame = requestAnimationFrame(() => { if (el) el.textContent = m; });
  };
  return { show, clear, announce };
}

/** Swap the card's content (form ↔ success message), animating its height. */
export function morph(card: HTMLElement | null, swap: () => void) {
  if (!card) { swap(); return; }
  const startH = card.offsetHeight;
  swap();
  const endH = card.offsetHeight;
  card.style.height = startH + 'px';
  void card.offsetHeight;
  card.style.height = endH + 'px';
  const done = (e: TransitionEvent) => {
    if (e.propertyName !== 'height') return;
    card.style.height = 'auto';
    card.removeEventListener('transitionend', done);
  };
  card.addEventListener('transitionend', done);
}

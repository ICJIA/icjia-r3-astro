// astro/src/lib/contactForm.ts
//
// Validation and abuse-control rules for the contact form island
// (components/ContactForm.vue), kept out of the component so they can be
// unit-tested.
//
// Everything here runs in the visitor's browser, so it is a first filter and
// nothing more: it turns away form-filling bots and malformed input, and it
// cannot stop someone who posts to the endpoints directly. Rate limiting and
// the same length/format limits have to be enforced by the receiving
// services. (Red/blue audit 2026-12-11, open item O3.)

export type ContactField = 'firstname' | 'lastname' | 'email' | 'phone' | 'message';

/** Maximum lengths, applied as `maxlength` on the inputs and again in
 * validation (a script can set `.value` past `maxlength`). */
export const MAX_LENGTH: Record<ContactField, number> = {
  firstname: 100,
  lastname: 100,
  // RFC 5321 caps a forward-path at 254 characters.
  email: 254,
  phone: 30,
  message: 5000,
};

/** A submission sooner than this after the form appeared was not typed by a
 * person: there are five required fields. */
export const MIN_FILL_MS = 3000;

/** After a successful send, the same browser must wait this long to send
 * another. */
export const COOLDOWN_MS = 60_000;

export const COOLDOWN_STORAGE_KEY = 'r3-contact-last-sent';

// Email pattern carried over verbatim from the Nuxt-era pages/contact.vue.
const EMAIL_RE =
  /^(([^<>()[\]\\.,;:\s@']+(\.[^<>()\\[\]\\.,;:\s@']+)*)|('.+'))@((\[[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\])|(([a-zA-Z\-0-9]+\.)+[a-zA-Z]{2,}))$/;

// Digits and the punctuation people actually type in phone numbers, plus
// "x"/"ext" for extensions. Anything else — letters, URLs, markup — is not a
// phone number.
const PHONE_CHARS_RE = /^(?:[0-9+()\-. ]|ext\.?|x)+$/i;
const MIN_PHONE_DIGITS = 7;

// CR, LF and the other C0 controls have no business in a single-line field.
// In a mail relay that builds headers from form values, a line break is what
// header injection is made of.
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f\u2028\u2029]/;

const NAME_LABEL: Record<ContactField, string> = {
  firstname: 'Name',
  lastname: 'Name',
  email: 'E-mail',
  phone: 'Phone number',
  message: 'Message',
};

/** Validate one field. Returns an error message, or '' when valid. */
export function validateField(field: ContactField, raw: string): string {
  const v = raw.trim();
  const tooLong = `${NAME_LABEL[field]} must be ${MAX_LENGTH[field].toLocaleString('en-US')} characters or fewer`;

  if (field !== 'message' && CONTROL_CHARS_RE.test(raw)) {
    return `${NAME_LABEL[field]} cannot contain line breaks`;
  }

  switch (field) {
    case 'firstname':
    case 'lastname':
      if (!v) return 'Name is required';
      return v.length > MAX_LENGTH[field] ? tooLong : '';
    case 'email':
      if (!v) return 'E-mail is required';
      if (v.length > MAX_LENGTH.email) return tooLong;
      return EMAIL_RE.test(v) ? '' : 'E-mail must be valid';
    case 'phone': {
      if (!v) return 'Contact phone number is required';
      if (v.length > MAX_LENGTH.phone) return tooLong;
      const digits = v.replace(/\D/g, '').length;
      return PHONE_CHARS_RE.test(v) && digits >= MIN_PHONE_DIGITS
        ? ''
        : 'Enter a valid phone number, for example 312-555-0100';
    }
    case 'message':
      if (!v) return 'A message is required';
      return v.length > MAX_LENGTH.message ? tooLong : '';
  }
}

/** Strip control characters from a single-line value before it is sent. */
export function singleLine(value: string): string {
  return value.replace(new RegExp(CONTROL_CHARS_RE.source, 'g'), ' ').trim();
}

export type Verdict =
  /** Send it. */
  | { action: 'send' }
  /** A bot filled the hidden field. Pretend it worked; send nothing. */
  | { action: 'discard' }
  /** Probably a person, but not yet: tell them what to do. */
  | { action: 'hold'; message: string };

/**
 * Decide what to do with a submission that has already passed field
 * validation.
 *
 * Only the honeypot is treated as proof of a bot and discarded silently. The
 * timing and cooldown checks can be tripped by a real person (a password
 * manager, a double submit), so they explain themselves and let the person
 * try again rather than swallowing a genuine message.
 */
export function screenSubmission(input: {
  honeypot: string;
  /** Milliseconds since the form was shown. */
  elapsedMs: number;
  /** Milliseconds since this browser last sent successfully, if it has. */
  sinceLastSendMs: number | null;
}): Verdict {
  if (input.honeypot.trim() !== '') return { action: 'discard' };

  if (input.sinceLastSendMs !== null && input.sinceLastSendMs >= 0 && input.sinceLastSendMs < COOLDOWN_MS) {
    const wait = Math.ceil((COOLDOWN_MS - input.sinceLastSendMs) / 1000);
    return {
      action: 'hold',
      message: `Your last message was sent. Please wait ${wait} second${wait === 1 ? '' : 's'} before sending another.`,
    };
  }

  if (input.elapsedMs < MIN_FILL_MS) {
    return {
      action: 'hold',
      message: 'Please take a moment to review your message, then select Submit again.',
    };
  }

  return { action: 'send' };
}

import { describe, expect, it } from 'vitest';
import {
  COOLDOWN_MS,
  MAX_LENGTH,
  MIN_FILL_MS,
  screenSubmission,
  singleLine,
  validateField,
} from '../../src/lib/contactForm';

describe('validateField', () => {
  it('requires every field', () => {
    for (const f of ['firstname', 'lastname', 'email', 'phone', 'message'] as const) {
      expect(validateField(f, '   ')).toMatch(/required/i);
    }
  });

  it('accepts ordinary values', () => {
    expect(validateField('firstname', 'Ana María')).toBe('');
    expect(validateField('lastname', "O'Neil-Smith")).toBe('');
    expect(validateField('email', 'someone@example.org')).toBe('');
    expect(validateField('message', 'Line one\nLine two\n\tindented')).toBe('');
  });

  it('enforces the length cap on every field', () => {
    for (const f of ['firstname', 'lastname', 'message'] as const) {
      expect(validateField(f, 'a'.repeat(MAX_LENGTH[f]))).toBe('');
      expect(validateField(f, 'a'.repeat(MAX_LENGTH[f] + 1))).toMatch(/characters or fewer/);
    }
    expect(validateField('email', `${'a'.repeat(250)}@example.org`)).toMatch(/characters or fewer/);
    expect(validateField('phone', '1'.repeat(MAX_LENGTH.phone + 1))).toMatch(/characters or fewer/);
  });

  it('rejects malformed email addresses', () => {
    for (const v of ['nope', 'a@b', 'a b@example.org', '<x>@example.org']) {
      expect(validateField('email', v), v).toBe('E-mail must be valid');
    }
  });

  it('accepts the ways people write phone numbers', () => {
    for (const v of ['312-555-0100', '(312) 555-0100', '+1 312.555.0100', '3125550100', '312-555-0100 x12', '312-555-0100 ext. 12']) {
      expect(validateField('phone', v), v).toBe('');
    }
  });

  it('rejects things that are not phone numbers', () => {
    for (const v of ['call me', '555', 'https://spam.example/', '312-555-0100 <b>', '312-555-0100; DROP']) {
      expect(validateField('phone', v), v).toMatch(/valid phone number/);
    }
  });

  it('rejects line breaks and control characters in single-line fields', () => {
    for (const f of ['firstname', 'lastname', 'email', 'phone'] as const) {
      expect(validateField(f, 'x\r\nBcc: victim@example.org'), f).toMatch(/line breaks/);
      expect(validateField(f, 'x\u0000y'), f).toMatch(/line breaks/);
    }
  });
});

describe('singleLine', () => {
  it('flattens anything that could start a new header line', () => {
    expect(singleLine(' Ana\r\nBcc: x@example.org\t')).toBe('Ana  Bcc: x@example.org');
    expect(singleLine('a\u2028b')).toBe('a b');
  });
});

describe('screenSubmission', () => {
  const ok = { honeypot: '', elapsedMs: MIN_FILL_MS + 1, sinceLastSendMs: null };

  it('sends an ordinary submission', () => {
    expect(screenSubmission(ok)).toEqual({ action: 'send' });
  });

  it('silently discards when the honeypot is filled, whatever else is true', () => {
    expect(screenSubmission({ ...ok, honeypot: 'http://spam.example' })).toEqual({ action: 'discard' });
    expect(screenSubmission({ honeypot: 'x', elapsedMs: 0, sinceLastSendMs: 1 })).toEqual({ action: 'discard' });
  });

  it('ignores whitespace in the honeypot', () => {
    expect(screenSubmission({ ...ok, honeypot: '   ' })).toEqual({ action: 'send' });
  });

  it('holds a submission that arrives faster than a person can type', () => {
    const v = screenSubmission({ ...ok, elapsedMs: MIN_FILL_MS - 1 });
    expect(v.action).toBe('hold');
    expect(v).toHaveProperty('message', expect.stringMatching(/Submit again/));
  });

  it('holds a second send inside the cooldown and says how long to wait', () => {
    const v = screenSubmission({ ...ok, sinceLastSendMs: COOLDOWN_MS - 12_400 });
    expect(v).toEqual({
      action: 'hold',
      message: 'Your last message was sent. Please wait 13 seconds before sending another.',
    });
  });

  it('allows a send once the cooldown has passed', () => {
    expect(screenSubmission({ ...ok, sinceLastSendMs: COOLDOWN_MS })).toEqual({ action: 'send' });
  });

  it('does not let a clock that went backwards lock the form', () => {
    expect(screenSubmission({ ...ok, sinceLastSendMs: -5000 })).toEqual({ action: 'send' });
  });
});

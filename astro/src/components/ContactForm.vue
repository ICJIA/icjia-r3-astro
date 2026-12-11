<!-- astro/src/components/ContactForm.vue -->
<!--
  Contact form island — port of the Nuxt-era pages/contact.vue, with Vuetify
  removed (plain HTML inputs + Vue 3 reactivity, matching the Search/Dialog
  island pattern).

  On submit it POSTs to the same two endpoints the live site uses:
    1. https://r3.icjia-api.cloud/api/forms        (R3 database)
    2. https://mail.icjia.cloud/internet/r3-nofo   (email relay)
  Both are allow-listed in netlify.toml `connect-src`. The form reports
  success when at least one of them accepted the message, and an error (with
  the R3 email address as a fallback) when neither did. Inputs are
  DOMPurify-sanitised before sending.

  Abuse controls (rules in lib/contactForm.ts; red/blue audit 2026-12-11):
    - a honeypot field no person can see or reach — if it is filled, the
      submission is discarded and the normal success message is shown
    - a minimum time between the form appearing and a submission
    - a cooldown after a successful send, per browser session
    - length caps and format checks on every field
  These filter out form-filling bots and malformed input. They do not stop a
  direct POST to the endpoints; rate limiting belongs on the servers.

  Mounted `client:load` from contact.astro.
-->
<template>
  <div class="contact-form-wrap">
    <!-- Screen-reader status announcements -->
    <div aria-live="polite" aria-atomic="true" class="sr-only">{{ statusMessage }}</div>

    <form v-if="!submitted" class="contact-form" novalidate @submit.prevent="onSubmit">
      <div class="contact-form__row">
        <div class="contact-form__field">
          <label for="contact-firstname" class="contact-form__label">
            First Name <span class="contact-form__req" aria-hidden="true">*</span>
            <span class="sr-only">(Required)</span>
          </label>
          <input
            id="contact-firstname"
            v-model="firstname"
            type="text"
            :maxlength="MAX_LENGTH.firstname"
            name="firstname"
            placeholder="Enter your first name"
            autocomplete="given-name"
            :disabled="submitting"
            :aria-invalid="errors.firstname ? 'true' : 'false'"
            :aria-describedby="errors.firstname ? 'contact-firstname-error' : undefined"
            @blur="validate('firstname')"
          />
          <p v-if="errors.firstname" id="contact-firstname-error" class="contact-form__error" role="alert">
            {{ errors.firstname }}
          </p>
        </div>

        <div class="contact-form__field">
          <label for="contact-lastname" class="contact-form__label">
            Last Name <span class="contact-form__req" aria-hidden="true">*</span>
            <span class="sr-only">(Required)</span>
          </label>
          <input
            id="contact-lastname"
            v-model="lastname"
            type="text"
            :maxlength="MAX_LENGTH.lastname"
            name="lastname"
            placeholder="Enter your last name"
            autocomplete="family-name"
            :disabled="submitting"
            :aria-invalid="errors.lastname ? 'true' : 'false'"
            :aria-describedby="errors.lastname ? 'contact-lastname-error' : undefined"
            @blur="validate('lastname')"
          />
          <p v-if="errors.lastname" id="contact-lastname-error" class="contact-form__error" role="alert">
            {{ errors.lastname }}
          </p>
        </div>
      </div>

      <div class="contact-form__row">
        <div class="contact-form__field">
          <label for="contact-email" class="contact-form__label">
            Email <span class="contact-form__req" aria-hidden="true">*</span>
            <span class="sr-only">(Required)</span>
          </label>
          <input
            id="contact-email"
            v-model="email"
            type="email"
            :maxlength="MAX_LENGTH.email"
            name="email"
            placeholder="Enter your email address"
            autocomplete="email"
            :disabled="submitting"
            :aria-invalid="errors.email ? 'true' : 'false'"
            :aria-describedby="errors.email ? 'contact-email-error' : undefined"
            @blur="validate('email')"
          />
          <p v-if="errors.email" id="contact-email-error" class="contact-form__error" role="alert">
            {{ errors.email }}
          </p>
        </div>

        <div class="contact-form__field">
          <label for="contact-phone" class="contact-form__label">
            Phone Number <span class="contact-form__req" aria-hidden="true">*</span>
            <span class="sr-only">(Required)</span>
          </label>
          <input
            id="contact-phone"
            v-model="phone"
            type="tel"
            :maxlength="MAX_LENGTH.phone"
            name="phone"
            placeholder="Enter your phone number"
            autocomplete="tel"
            :disabled="submitting"
            :aria-invalid="errors.phone ? 'true' : 'false'"
            :aria-describedby="errors.phone ? 'contact-phone-error' : undefined"
            @blur="validate('phone')"
          />
          <p v-if="errors.phone" id="contact-phone-error" class="contact-form__error" role="alert">
            {{ errors.phone }}
          </p>
        </div>
      </div>

      <div class="contact-form__field">
        <label for="contact-message" class="contact-form__label">
          Message <span class="contact-form__req" aria-hidden="true">*</span>
          <span class="sr-only">(Required)</span>
        </label>
        <textarea
          id="contact-message"
          v-model="message"
          name="message"
          :maxlength="MAX_LENGTH.message"
          rows="5"
          placeholder="Enter your message"
          :disabled="submitting"
          :aria-invalid="errors.message ? 'true' : 'false'"
          :aria-describedby="errors.message ? 'contact-message-error' : undefined"
          @blur="validate('message')"
        ></textarea>
        <p v-if="errors.message" id="contact-message-error" class="contact-form__error" role="alert">
          {{ errors.message }}
        </p>
      </div>

      <!-- Honeypot. Hidden from sight, from the tab order and from assistive
           technology, so only a script that fills every input will touch it.
           Positioned off-screen rather than display:none, which bots skip.
           The name is deliberately not one a browser would autofill. -->
      <div class="contact-form__hp" aria-hidden="true">
        <label for="contact-fax-only">Leave this field empty</label>
        <input
          id="contact-fax-only"
          v-model="honeypot"
          type="text"
          name="contact_me_by_fax_only"
          tabindex="-1"
          autocomplete="off"
        />
      </div>

      <p v-if="formError" class="contact-form__error contact-form__form-error" role="alert">
        {{ formError }}
      </p>

      <div class="contact-form__actions">
        <button type="submit" class="contact-form__submit" :disabled="submitting" :aria-busy="submitting">
          {{ submitting ? 'Submitting…' : 'Submit' }}
        </button>
        <button type="button" class="contact-form__clear" :disabled="submitting" @click="clearForm">
          Clear
        </button>
      </div>
    </form>

    <div v-else class="contact-form__success" role="status">
      <p class="contact-form__success-msg">Your form was successfully submitted!</p>
      <p class="contact-form__success-home">
        <a href="/" class="contact-form__home-link">&laquo;&nbsp;Back to home</a>
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, nextTick, onMounted } from 'vue';
import DOMPurify from 'dompurify';

import {
  COOLDOWN_STORAGE_KEY,
  MAX_LENGTH,
  screenSubmission,
  singleLine,
  validateField,
  type ContactField as Field,
} from '~/lib/contactForm';

const firstname = ref('');
const lastname = ref('');
const email = ref('');
const phone = ref('');
const message = ref('');
// Never shown to a person; see the honeypot note in the template.
const honeypot = ref('');
// Form-level problem (as opposed to a per-field one): a hold from the abuse
// checks, or both endpoints failing.
const formError = ref('');
// When the form became usable, for the minimum-fill-time check.
let shownAt = Date.now();
onMounted(() => {
  shownAt = Date.now();
});

const values: Record<Field, () => string> = {
  firstname: () => firstname.value,
  lastname: () => lastname.value,
  email: () => email.value,
  phone: () => phone.value,
  message: () => message.value,
};

const errors = reactive<Record<Field, string>>({
  firstname: '',
  lastname: '',
  email: '',
  phone: '',
  message: '',
});

const submitting = ref(false);
const submitted = ref(false);

function validate(field: Field): void {
  errors[field] = validateField(field, values[field]());
}

function validateAll(): boolean {
  (Object.keys(values) as Field[]).forEach(validate);
  return !Object.values(errors).some(Boolean);
}

const statusMessage = computed(() => {
  if (submitting.value) return 'Form is being submitted, please wait.';
  if (submitted.value) return 'Form submitted successfully!';
  // formError is announced by its own role="alert" element, not from here.
  const n = Object.values(errors).filter(Boolean).length;
  return n > 0 ? `Form has ${n} error${n > 1 ? 's' : ''} that need to be corrected.` : '';
});

const clean = (s: string): string =>
  DOMPurify.sanitize(s).replace(/(<([^>]+)>)/gi, '').trim();

/** Milliseconds since this browser last sent successfully, or null. */
function sinceLastSend(): number | null {
  try {
    const at = Number(window.sessionStorage.getItem(COOLDOWN_STORAGE_KEY));
    return Number.isFinite(at) && at > 0 ? Date.now() - at : null;
  } catch {
    // Storage blocked (private mode, policy): no cooldown, never an error.
    return null;
  }
}

async function post(url: string, body: unknown): Promise<boolean> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function onSubmit(): Promise<void> {
  if (submitting.value) return;
  submitting.value = true;
  formError.value = '';

  if (!validateAll()) {
    submitting.value = false;
    await nextTick();
    document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    return;
  }

  const verdict = screenSubmission({
    honeypot: honeypot.value,
    elapsedMs: Date.now() - shownAt,
    sinceLastSendMs: sinceLastSend(),
  });
  if (verdict.action === 'discard') {
    // A bot. Show it exactly what a successful send looks like.
    submitted.value = true;
    submitting.value = false;
    return;
  }
  if (verdict.action === 'hold') {
    formError.value = verdict.message;
    submitting.value = false;
    return;
  }

  const form = {
    type: 'R3 Contact Form',
    subject: 'R3 Question',
    firstname: singleLine(clean(firstname.value)),
    lastname: singleLine(clean(lastname.value)),
    email: singleLine(clean(email.value)),
    phone: singleLine(clean(phone.value)),
    message: clean(message.value),
  };

  // Same two endpoints and payload shapes as the live Nuxt-era form:
  // 1. insert into the R3 database, 2. send the notification email.
  const [stored, mailed] = await Promise.all([
    post('https://r3.icjia-api.cloud/api/forms', {
      data: { type: form.type, email: form.email, subject: form.subject, form },
    }),
    post('https://mail.icjia.cloud/internet/r3-nofo', form),
  ]);

  submitting.value = false;

  if (!stored && !mailed) {
    // Neither service took it. Say so, keep what was typed, and offer the
    // address that does not depend on this form.
    formError.value =
      'Sorry, your message could not be sent. Please try again, or email CJA.R3Questions@illinois.gov.';
    return;
  }

  try {
    window.sessionStorage.setItem(COOLDOWN_STORAGE_KEY, String(Date.now()));
  } catch {
    /* storage blocked — the cooldown is best-effort */
  }
  submitted.value = true;
}

function clearForm(): void {
  firstname.value = '';
  lastname.value = '';
  email.value = '';
  phone.value = '';
  message.value = '';
  honeypot.value = '';
  formError.value = '';
  (Object.keys(errors) as Field[]).forEach((k) => {
    errors[k] = '';
  });
  submitting.value = false;
}
</script>

<style scoped>
/* Honeypot: off-screen, not display:none (see the note in the template). */
.contact-form__hp {
  position: absolute;
  left: -10000px;
  top: auto;
  width: 1px;
  height: 1px;
  overflow: hidden;
}
.contact-form__form-error {
  margin: 0 0 1rem;
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.contact-form {
  max-width: 880px;
  margin: 0 auto;
}

.contact-form__row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 1rem 1.5rem;
}
@media (max-width: 768px) {
  .contact-form__row {
    grid-template-columns: 1fr;
  }
}

.contact-form__field {
  margin-bottom: 1rem;
}

.contact-form__label {
  display: block;
  margin-bottom: 4px;
  font-family: Roboto, sans-serif;
  font-size: 14px;
  font-weight: 700;
  color: #111111;
  line-height: 1.4;
}

.contact-form__req {
  color: #9b0000;
  font-weight: 700;
  margin-left: 2px;
}

.contact-form input,
.contact-form textarea {
  width: 100%;
  box-sizing: border-box;
  min-height: 44px;
  padding: 10px 12px;
  font-family: Roboto, sans-serif;
  font-size: 16px;
  color: #111111;
  background: #ffffff;
  border: 1px solid #555555;
  border-radius: 4px;
}
.contact-form textarea {
  resize: vertical;
  line-height: 1.5;
}

.contact-form input::placeholder,
.contact-form textarea::placeholder {
  color: #333333;
  opacity: 1;
}

.contact-form input:focus-visible,
.contact-form textarea:focus-visible {
  outline: 3px solid #0d4474;
  outline-offset: 1px;
  border-color: #0d4474;
}

.contact-form input[aria-invalid='true'],
.contact-form textarea[aria-invalid='true'] {
  border-color: #9b0000;
}

.contact-form__error {
  margin: 4px 0 0;
  color: #9b0000;
  font-size: 14px;
  font-weight: 600;
}

.contact-form__actions {
  margin-top: 1.5rem;
  display: flex;
  justify-content: center;
  gap: 1rem;
}

.contact-form__submit,
.contact-form__clear {
  min-height: 44px;
  min-width: 44px;
  padding: 12px 24px;
  font-family: Roboto, sans-serif;
  font-weight: 700;
  font-size: 15px;
  border-radius: 4px;
  cursor: pointer;
}

.contact-form__submit {
  background: #0d4474;
  color: #ffffff;
  border: 1px solid #0d4474;
}
.contact-form__submit:hover:not(:disabled) {
  background: #062a47;
}
.contact-form__clear {
  background: #ffffff;
  color: #0d4474;
  border: 1px solid #0d4474;
}
.contact-form__clear:hover:not(:disabled) {
  background: rgba(13, 68, 116, 0.08);
}
.contact-form__submit:disabled,
.contact-form__clear:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.contact-form__submit:focus-visible,
.contact-form__clear:focus-visible {
  outline: 3px solid #0d4474;
  outline-offset: 2px;
}

.contact-form__success {
  text-align: center;
  margin: 2rem 0;
}
.contact-form__success-msg {
  color: #1a7a1a;
  font-weight: 900;
  font-size: 1.1rem;
}
.contact-form__success-home {
  margin-top: 0.5rem;
}
.contact-form__home-link {
  color: #0d4474;
  font-weight: 700;
}
</style>

'use strict';

(function () {
  function onReady(fn) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', fn, { once: true });
    } else {
      fn();
    }
  }

  const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
  const EXTENDED_ARABIC_INDIC_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

  // Accept Arabic-Indic (٠-٩) and Persian-Indic (۰-۹) digits from Arabic keyboards.
  function normalizeDigits(value) {
    return String(value == null ? '' : value).replace(/[٠-٩۰-۹]/g, (digit) => {
      const arabic = ARABIC_INDIC_DIGITS.indexOf(digit);
      if (arabic >= 0) return String(arabic);
      return String(EXTENDED_ARABIC_INDIC_DIGITS.indexOf(digit));
    });
  }

  function formatMoney(cents) {
    const value = Number(cents || 0) / 100;
    return value.toLocaleString('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: value % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    });
  }

  const CLIENT_FALLBACKS = {
    'client.file.tooLarge': 'That file is {size} MB. The limit is {limit} MB.',
    'client.file.type': 'Choose a PDF, JPG, or PNG file.',
    'client.file.attached': '{name} · {kb} KB attached. It will be encrypted before storage.',
    'client.file.readError': 'That file could not be read. Try another file.',
    'client.chars': '{count} / {max} characters',
    'client.card.enterNumber': 'Enter a demo card number.',
    'client.card.invalid': 'That demo card number is not valid. Use 4242 4242 4242 4242.',
    'client.card.amex15': 'American Express test numbers must have 15 digits.',
    'client.card.16': 'That card number must have 16 digits.',
    'client.card.expiryFormat': 'Enter the expiry as MM/YY.',
    'client.card.expiryMonth': 'Enter a valid expiry month.',
    'client.card.expired': 'That demo card is expired.',
    'client.card.cvc': 'Enter a 3- or 4-digit CVC.',
    'client.card.tokenized': 'Payment method tokenized in your browser. Card details were not sent to ClearPath.',
    'client.card.holding': 'Holding your pledge…',
    'client.card.digits': '{brand} · {count} digits',
    'client.confirmForm': 'This action cannot be undone. Continue?',
    'client.pledge.enterAmount': 'Enter a pledge amount.',
    'client.pledge.min': 'The minimum pledge is {amount}.',
    'client.pledge.remaining': 'Only {amount} remains on this case.',
    'client.pledge.max': 'A single pledge cannot exceed $10,000.',
  };

  let clientMessages = null;

  function message(key, vars) {
    if (!clientMessages) {
      clientMessages = {};
      const serialized = document.body ? document.body.getAttribute('data-client-i18n') : null;
      if (serialized) {
        try {
          clientMessages = JSON.parse(serialized) || {};
        } catch (error) {
          clientMessages = {};
        }
      }
    }
    let text = typeof clientMessages[key] === 'string' ? clientMessages[key] : CLIENT_FALLBACKS[key];
    if (!text) return key;
    if (vars) {
      Object.keys(vars).forEach((name) => {
        text = text.split(`{${name}}`).join(String(vars[name]));
      });
    }
    return text;
  }

  function setupNav() {
    const toggle = document.querySelector('[data-nav-toggle]');
    const nav = document.getElementById('site-nav');
    if (!toggle || !nav) return;

    const setOpen = (open) => {
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      nav.classList.toggle('is-open', open);
    };

    toggle.addEventListener('click', () => {
      setOpen(toggle.getAttribute('aria-expanded') !== 'true');
    });

    nav.addEventListener('click', (event) => {
      if (event.target.closest('a')) setOpen(false);
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') setOpen(false);
    });

    window.addEventListener('resize', () => {
      if (window.innerWidth > 780) setOpen(false);
    });
  }

  function setupFileInputs() {
    const inputs = document.querySelectorAll('[data-file-input]');
    inputs.forEach((input) => {
      const targetId = input.getAttribute('data-target');
      const target = targetId ? document.getElementById(targetId) : null;
      const status = targetId
        ? document.querySelector(`[data-file-status="${targetId}"]`)
        : null;
      const maxBytes = Number(input.getAttribute('data-max-bytes') || 3 * 1024 * 1024);
      const accepted = String(input.getAttribute('accept') || '')
        .split(',')
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean);

      const setStatus = (message, tone) => {
        if (!status) return;
        status.textContent = message;
        status.classList.toggle('is-ready', tone === 'ready');
        status.classList.toggle('is-error', tone === 'error');
      };

      const clear = () => {
        if (target) target.value = '';
        setStatus('', '');
      };

      input.addEventListener('change', () => {
        const file = input.files && input.files[0];
        if (!file) return clear();

        if (file.size > maxBytes) {
          input.value = '';
          clear();
          setStatus(message('client.file.tooLarge', { size: (file.size / 1024 / 1024).toFixed(1), limit: (maxBytes / 1024 / 1024).toFixed(0) }), 'error');
          return;
        }

        if (accepted.length && file.type && !accepted.includes(file.type.toLowerCase())) {
          input.value = '';
          clear();
          setStatus(message('client.file.type'), 'error');
          return;
        }

        const reader = new FileReader();
        reader.addEventListener('load', () => {
          if (target) target.value = String(reader.result || '');
          const kb = Math.max(1, Math.round(file.size / 1024));
          setStatus(message('client.file.attached', { name: file.name, kb: kb.toLocaleString() }), 'ready');
        });
        reader.addEventListener('error', () => {
          clear();
          setStatus(message('client.file.readError'), 'error');
        });
        reader.readAsDataURL(file);
      });
    });
  }

  function setupCharacterCount() {
    const fields = document.querySelectorAll('[data-count-for]');
    fields.forEach((output) => {
      const name = output.getAttribute('data-count-for');
      const field = name ? document.getElementById(name) : null;
      if (!field) return;
      const max = Number(field.getAttribute('maxlength') || 1200);
      const min = Number(field.getAttribute('minlength') || 0);

      const update = () => {
        const length = field.value.length;
        output.textContent = message('client.chars', { count: length.toLocaleString(), max: max.toLocaleString() });
        output.style.color = length && length < min ? 'var(--red)' : '';
      };

      field.addEventListener('input', update);
      update();
    });
  }

  function luhnValid(digits) {
    let sum = 0;
    let double = false;
    for (let index = digits.length - 1; index >= 0; index -= 1) {
      let value = Number(digits[index]);
      if (double) {
        value *= 2;
        if (value > 9) value -= 9;
      }
      sum += value;
      double = !double;
    }
    return digits.length >= 12 && sum % 10 === 0;
  }

  function detectBrand(digits) {
    if (/^4/.test(digits)) return 'visa';
    if (/^(5[1-5]|2(2[2-9]|[3-6][0-9]|7[01]|720))/.test(digits)) return 'mastercard';
    if (/^3[47]/.test(digits)) return 'amex';
    if (/^(6011|65|64[4-9])/.test(digits)) return 'discover';
    return 'demo';
  }

  function setupPaymentForm() {
    const form = document.querySelector('[data-payment-form]');
    if (!form) return;

    const amountInput = form.querySelector('[data-payment-amount]');
    const feesInput = form.querySelector('[data-payment-fees]');
    const brandInput = form.querySelector('[data-payment-brand]');
    const last4Input = form.querySelector('[data-payment-last4]');
    const tokenInput = form.querySelector('[data-payment-token]');
    const cardInput = form.querySelector('[data-demo-card]');
    const expInput = form.querySelector('[data-demo-exp]');
    const cvcInput = form.querySelector('[data-demo-cvc]');
    const cardStatus = form.querySelector('[data-card-status]');
    const amountOut = form.querySelector('[data-fee-amount]');
    const feeOut = form.querySelector('[data-fee-fee]');
    const totalOut = form.querySelector('[data-fee-total]');
    const payButton = form.querySelector('[data-pay-button]');
    const remaining = Math.max(0, Number(form.getAttribute('data-remaining') || 0));

    const setCardStatus = (message, tone) => {
      if (!cardStatus) return;
      cardStatus.textContent = message;
      cardStatus.classList.toggle('is-ready', tone === 'ready');
      cardStatus.classList.toggle('is-error', tone === 'error');
    };

    const amountCents = () => {
      if (!amountInput) return 0;
      const cleaned = normalizeDigits(amountInput.value).replace(/[$,\s]/g, '');
      if (!/^\d{1,7}(\.\d{1,2})?$/.test(cleaned)) return 0;
      return Math.round(Number(cleaned) * 100);
    };

    const feeCents = () => {
      if (!feesInput || !feesInput.checked) return 0;
      const amount = amountCents();
      return amount > 0 ? Math.round(amount * 0.029) + 30 : 0;
    };

    const updateFees = () => {
      const amount = amountCents();
      const fee = feeCents();
      if (amountOut) amountOut.textContent = amount > 0 ? formatMoney(amount) : '—';
      if (feeOut) feeOut.textContent = amount > 0 ? (fee > 0 ? formatMoney(fee) : '$0') : '—';
      if (totalOut) totalOut.textContent = amount > 0 ? formatMoney(amount + fee) : '—';
    };

    if (amountInput) {
      amountInput.addEventListener('input', () => {
        amountInput.setCustomValidity('');
        updateFees();
      });
    }
    if (feesInput) feesInput.addEventListener('change', updateFees);
    updateFees();

    if (cardInput) {
      cardInput.addEventListener('input', () => {
        const digits = normalizeDigits(cardInput.value).replace(/\D/g, '').slice(0, 19);
        cardInput.value = digits.replace(/(\d{4})(?=\d)/g, '$1 ');
        const brand = detectBrand(digits);
        setCardStatus(digits ? message('client.card.digits', { brand: brand.charAt(0).toUpperCase() + brand.slice(1), count: digits.length }) : '', '');
      });
    }

    if (expInput) {
      expInput.addEventListener('input', () => {
        const digits = normalizeDigits(expInput.value).replace(/\D/g, '').slice(0, 4);
        expInput.value = digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits;
      });
    }

    if (cvcInput) {
      cvcInput.addEventListener('input', () => {
        cvcInput.value = normalizeDigits(cvcInput.value).replace(/\D/g, '').slice(0, 4);
      });
    }

    const tokenize = () => {
      const digits = normalizeDigits(cardInput ? cardInput.value : '').replace(/\D/g, '');
      const expiry = normalizeDigits(expInput ? expInput.value : '').trim();
      const cvc = normalizeDigits(cvcInput ? cvcInput.value : '').trim();
      const brand = detectBrand(digits);

      if (!digits) return { error: message('client.card.enterNumber') };
      if (!/^\d{15,16}$/.test(digits) || !luhnValid(digits)) {
        return { error: message('client.card.invalid') };
      }
      if (brand === 'amex' && digits.length !== 15) return { error: message('client.card.amex15') };
      if (brand !== 'amex' && digits.length !== 16) return { error: message('client.card.16') };
      const expMatch = /^(\d{2})\/(\d{2})$/.exec(expiry);
      if (!expMatch) return { error: message('client.card.expiryFormat') };
      const month = Number(expMatch[1]);
      const year = 2000 + Number(expMatch[2]);
      if (month < 1 || month > 12) return { error: message('client.card.expiryMonth') };
      const endOfMonth = new Date(year, month, 1);
      if (endOfMonth <= new Date()) return { error: message('client.card.expired') };
      if (!/^\d{3,4}$/.test(cvc)) return { error: message('client.card.cvc') };

      const random = (window.crypto && typeof window.crypto.randomUUID === 'function')
        ? window.crypto.randomUUID().replace(/-/g, '')
        : `${Date.now()}${Math.random()}`.replace(/\D/g, '');
      return {
        brand,
        last4: digits.slice(-4),
        token: `demo_tok_${random}`.slice(0, 100),
      };
    };

    form.addEventListener('submit', (event) => {
      const amount = amountCents();
      const minimum = remaining > 0 && remaining < 1000 ? remaining : 1000;
      let amountError = '';
      if (!amount) amountError = message('client.pledge.enterAmount');
      else if (amount < minimum) amountError = message('client.pledge.min', { amount: formatMoney(minimum) });
      else if (amount > remaining) amountError = message('client.pledge.remaining', { amount: formatMoney(remaining) });
      else if (amount > 1000000) amountError = message('client.pledge.max');

      if (amountError) {
        event.preventDefault();
        if (amountInput) {
          amountInput.setCustomValidity(amountError);
          amountInput.reportValidity();
          amountInput.focus();
        }
        return;
      }

      if (tokenInput && tokenInput.value) return;

      const result = tokenize();
      if (result.error) {
        event.preventDefault();
        setCardStatus(result.error, 'error');
        if (cardInput) cardInput.focus();
        return;
      }

      if (brandInput) brandInput.value = result.brand;
      if (last4Input) last4Input.value = result.last4;
      if (tokenInput) tokenInput.value = result.token;
      setCardStatus(message('client.card.tokenized'), 'ready');
      if (payButton) {
        payButton.disabled = true;
        payButton.textContent = message('client.card.holding');
      }
    });
  }

  function setupPrintButtons() {
    document.querySelectorAll('[data-print]').forEach((button) => {
      button.addEventListener('click', () => window.print());
    });
  }

  function setupConfirmations() {
    document.querySelectorAll('[data-confirm]').forEach((element) => {
      element.addEventListener('click', (event) => {
        const message = element.getAttribute('data-confirm');
        if (message && !window.confirm(message)) {
          event.preventDefault();
        }
      });
    });

    document.querySelectorAll('[data-confirm-form]').forEach((form) => {
      form.addEventListener('submit', (event) => {
        if (!window.confirm(message('client.confirmForm'))) {
          event.preventDefault();
        }
      });
    });
  }

  onReady(() => {
    setupNav();
    setupFileInputs();
    setupCharacterCount();
    setupPaymentForm();
    setupPrintButtons();
    setupConfirmations();
  });
})();

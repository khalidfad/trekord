/*
 * TreKord assistant message parser.
 *
 * Turns a chat message such as "sold 3 ankara gown 15k each, she pay transfer"
 * into a draft transaction. It never saves anything itself: the assistant shows
 * the draft to the user and only saves it after they confirm.
 *
 * Pure functions with no DOM access, so they can be tested with Node:
 *   node tests/assistant-parser.test.js
 */
(function (root) {
  'use strict';

  const MULTIPLIERS = { k: 1e3, thousand: 1e3, m: 1e6, mil: 1e6, million: 1e6, b: 1e9, billion: 1e9 };

  // Payment methods, matched to the options in the Add transaction form.
  const CHANNELS = [
    { re: /\b(?:bank\s+)?transfer\b|\btrf\b|\btrans\b/, value: 'Bank transfer' },
    { re: /\bcash\b/, value: 'Cash' },
    { re: /\bpos\b/, value: 'POS' },
    { re: /\bpaystack\b/, value: 'Paystack' },
    { re: /\bflutterwave\b/, value: 'Flutterwave' }
  ];

  // Expense categories, matched to the options in the Add transaction form.
  const EXPENSE_CATEGORIES = [
    { re: /\b(transport|fuel|petrol|diesel|keke|okada|bolt|uber|taxi|bus|delivery|dispatch|logistics)\b/, value: 'Transport' },
    { re: /\b(rent|nepa|phcn|electricity|light bill|prepaid meter|water|internet|data|airtime|generator)\b/, value: 'Rent & utilities' },
    { re: /\b(salary|salaries|wage|wages|staff|apprentice|payroll)\b/, value: 'Payroll' },
    { re: /\b(stock|goods|supplies|fabric|material|materials|ingredients|restock|inventory|wholesale)\b/, value: 'Stock & supplies' }
  ];

  // Words that mean money came in. Checked before expense words, because
  // "customer paid me" contains "paid".
  const INCOME_RE = /\b(sold|sell|sells|selling|sale|sales|received|receive|recieved|collected|collect|earned|earn|income|revenue|got paid|paid me|pay me|paid us|pay us|payment from|(?:customer|client|buyer)s? (?:paid|pay|don pay|send|sent|transfer(?:red)?))\b/;
  const EXPENSE_RE = /\b(spent|spend|spending|bought|buy|purchase|purchased|expense|expenses|paid|pay|cost|costs|transport|fuel|rent|delivery|salary|salaries|wages|restock|bill|bills)\b/;

  // "she pay transfer", "paid by cash", "via POS": these describe the payment
  // method, not the direction, so they are removed before direction is checked.
  const PAYMENT_METHOD_PHRASE_RE = /\b(?:she|he|they|customer|buyer|client|i)?\s*(?:pay|paid|paying|payment)\s*(?:by|with|via|through|in|using|na)?\s*(?:bank\s+)?(?:transfer|trf|trans|cash|pos|card|paystack|flutterwave)\b/g;

  const QUESTION_RE = /^\s*(how|what|what's|whats|which|who|when|where|why|show|list|did|do|does|is|are|can|tell me|give me|summari[sz]e)\b|\?\s*$/;
  const UNPAID_RE = /\b(unpaid|not paid|never pay|never paid|on credit|credit|pay later|will pay|go pay|owe|owes|owing|balance|remaining|outstanding|pending)\b/;

  function normalise(text) {
    return String(text || '')
      .replace(/[’‘]/g, "'")
      .replace(/\u00a0/g, ' ')
      .toLowerCase();
  }

  // Remove things that look like numbers but are never the amount.
  function stripNonAmounts(q) {
    return q
      // 2026-12-25, 25/12/2026, 12/12, 25-12, 25.12.26
      .replace(/\b\d{4}-\d{1,2}-\d{1,2}\b/g, ' ')
      .replace(/\b\d{1,2}[\/-]\d{1,2}(?:[\/-]\d{2,4})?\b/g, ' ')
      .replace(/\b\d{1,2}\.\d{1,2}\.\d{2,4}\b/g, ' ')
      // 12th, 1st, 22nd, 3rd (dates)
      .replace(/\b\d{1,2}(?:st|nd|rd|th)\b/g, ' ')
      // 12 dec, dec 12, 12 december 2026
      .replace(/\b\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?(?:\s+\d{4})?\b/g, ' ')
      .replace(/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?\b/g, ' ')
      // times like 3pm, 10:30
      .replace(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/g, ' ')
      .replace(/\b\d{1,2}:\d{2}\b/g, ' ')
      // invoice and receipt numbers: INV-001, invoice #12, TR-12345678
      .replace(/\b(?:inv|invoice|receipt|tr|ref)\s*[-#:]?\s*\d+\b/g, ' ')
      // phone numbers: 0803 123 4567, 08031234567, +234...
      .replace(/(?:\+?234|\b0)[789][01]\d[\s-]?\d{3}[\s-]?\d{4}\b/g, ' ');
  }

  /**
   * Find every number in the message that could be an amount.
   * Each result: { value, raw, index, end, marked } where `marked` means it has a
   * currency sign, a k/m suffix or thousands commas, so it is almost certainly money.
   */
  function findAmounts(text) {
    const q = stripNonAmounts(normalise(text));
    const re = /(₦|\bngn\s*|\bn(?=\d))?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?\s*(k|thousand|million|mil|m|billion|b|naira)?(?![a-z\d])/g;
    const found = [];
    let match;
    while ((match = re.exec(q))) {
      const [raw, currency, whole, decimals, suffix] = match;
      let value = Number(whole.replace(/,/g, '') + (decimals ? '.' + decimals : ''));
      const multiplier = suffix && MULTIPLIERS[suffix] ? MULTIPLIERS[suffix] : 1;
      value = Math.round(value * multiplier * 100) / 100;
      if (!Number.isFinite(value) || value <= 0) continue;
      const leading = raw.length - raw.trimStart().length;
      found.push({
        value,
        raw: raw.trim(),
        index: match.index + leading,
        end: match.index + raw.length,
        marked: Boolean(currency || (suffix && suffix !== 'naira') || suffix === 'naira' || /,/.test(whole))
      });
    }
    return { q, amounts: found };
  }

  function detectDirection(q) {
    const withoutMethod = q.replace(PAYMENT_METHOD_PHRASE_RE, ' ');
    const income = INCOME_RE.test(withoutMethod);
    const expense = EXPENSE_RE.test(withoutMethod.replace(INCOME_RE, ' '));
    if (income && !expense) return 'income';
    if (expense && !income) return 'expense';
    if (income && expense) {
      // "sold ... paid for delivery" is genuinely mixed; let the user choose.
      return 'ambiguous';
    }
    return null;
  }

  function detectChannel(q) {
    for (const c of CHANNELS) if (c.re.test(q)) return c.value;
    return '';
  }

  function detectCategory(q, type) {
    if (type === 'income') return /\b(service|services|repair|repairs|fixing|installation|consultation|tailoring|sewing|styling|braiding|lesson|lessons|class)\b/.test(q) ? 'Services' : 'Sales';
    for (const c of EXPENSE_CATEGORIES) if (c.re.test(q)) return c.value;
    return 'Other';
  }

  /**
   * Pick the amount from the candidates and work out totals like "3 gowns 15k each".
   * Returns { amount, quantity, unitPrice, owed, note } or null.
   */
  function chooseAmount(q, amounts) {
    if (!amounts.length) return null;
    const marked = amounts.filter(a => a.marked);
    const each = /\b(each|per|apiece|a piece|per piece|one one)\b/;

    // A unit price is a marked amount (or the largest) followed by "each"/"per".
    const priceCandidates = marked.length ? marked : [...amounts].sort((a, b) => b.value - a.value);
    const unit = priceCandidates.find(a => each.test(q.slice(a.end, a.end + 14)) || /\b(at|for)\s*$/.test(q.slice(Math.max(0, a.index - 5), a.index)) && each.test(q.slice(a.end, a.end + 14)));
    if (unit) {
      const qty = amounts.find(a => a !== unit && !a.marked && Number.isInteger(a.value) && a.value > 0 && a.value < 10000 && a.index < unit.index);
      if (qty) {
        return { amount: qty.value * unit.value, quantity: qty.value, unitPrice: unit.value, owed: 0, note: '' };
      }
    }

    // Two money amounts with "owe/balance": first is the total, second is what is still owed.
    if (marked.length >= 2 && /\b(owe|owes|owing|balance|remaining|outstanding|still)\b/.test(q)) {
      const [total, owed] = marked;
      if (owed.value < total.value) return { amount: total.value, quantity: null, unitPrice: null, owed: owed.value, note: '' };
    }

    let chosen;
    if (marked.length === 1) chosen = marked[0];
    else if (marked.length > 1) chosen = marked[0];
    else {
      // No currency sign, suffix or commas: small whole numbers next to a word are
      // usually quantities ("2 wigs"), so prefer the largest number.
      chosen = [...amounts].sort((a, b) => b.value - a.value)[0];
    }
    const others = (marked.length > 1 ? marked : amounts).filter(a => a !== chosen && a.value !== chosen.value);
    const qty = amounts.find(a => a !== chosen && !a.marked && Number.isInteger(a.value) && a.value < chosen.value && a.value < 10000);
    return {
      amount: chosen.value,
      quantity: qty ? qty.value : null,
      unitPrice: null,
      owed: 0,
      note: marked.length > 1 && others.length ? 'I saw more than one amount and used the first one.' : ''
    };
  }

  function buildDescription(originalText, q, amounts, counterparty) {
    let d = q;
    // Remove amounts from right to left so indexes stay valid.
    [...amounts].sort((a, b) => b.index - a.index).forEach(a => {
      d = d.slice(0, a.index) + ' ' + d.slice(a.end);
    });
    if (counterparty) d = d.split(counterparty.toLowerCase()).join(' ');
    d = d
      .replace(PAYMENT_METHOD_PHRASE_RE, ' ')
      .replace(/\b(?:on\s+)?credit\b|\b(?:still|balance|remaining|outstanding|invoice|inv)\b/g, ' ')
      .replace(/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)(?:[a-z]*)\b/g, ' ')
      .replace(/\b(?:bank\s+)?transfer\b|\btrf\b|\bcash\b|\bpos\b|\bpaystack\b|\bflutterwave\b/g, ' ')
      .replace(/\b(?:still\s+)?(?:owe|owes|owing)\s+(?:her|him|them|me)?\b.*$/g, ' ')
      .replace(/\b(please|pls|abeg|today|yesterday|now|just|record|log|add|enter|save|an?|the|my|i|we|me|us|income|expense|expenses|sale|sales|sold|sell|spent|spend|paid|pay|bought|buy|purchased?|received|receive|collected|collect|earned|cost|each|per|apiece|naira|ngn|for|on|of|at|to|worth|amount|she|he|they|customer|from|with|by|via|and|was|is|it)\b/g, ' ')
      .replace(/[₦,.;:!?"()]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!d) return '';
    // Keep the user's own spelling and capitalise the first letter.
    return (d.charAt(0).toUpperCase() + d.slice(1)).slice(0, 80);
  }

  function extractCounterparty(originalText) {
    const m = String(originalText).match(/\b(?:from|to)\s+((?:mr|mrs|ms|mama|papa|baba|alhaji|alhaja|chief|dr|aunty|auntie|uncle|oga|madam)\.?\s+[A-Za-z][\w'-]*(?:\s+[A-Z][\w'-]*)?|[A-Z][\w'-]+(?:\s+[A-Z][\w'-]+)?)/);
    return m ? m[1].trim() : '';
  }

  /**
   * Main entry point. Returns one of:
   *   { kind: 'none' }                                   not a logging message
   *   { kind: 'incomplete', missing: [...], draft }      looks like logging, needs more info
   *   { kind: 'draft', draft }                           ready to show for confirmation
   * draft = { type, amount, paidAmount, paymentStatus, description, category, channel,
   *           quantity, unitPrice, counterparty, note }
   */
  function parseTransactionMessage(text) {
    const { q, amounts } = findAmounts(text);
    if (!q.trim()) return { kind: 'none' };
    const isQuestion = QUESTION_RE.test(q);
    const direction = detectDirection(q);
    const hasLogVerb = /\b(record|log|add|enter|save)\b/.test(q);

    // Questions like "how much did I spend on fuel?" are never logged.
    if (isQuestion) return { kind: 'none' };
    if (!direction && !(hasLogVerb && amounts.length)) return { kind: 'none' };
    if (!direction && !amounts.length) return { kind: 'none' };

    const pick = chooseAmount(q, amounts);
    const type = direction === 'income' || direction === 'expense' ? direction : null;
    const counterpartyEarly = extractCounterparty(text);
    let description = buildDescription(text, q, amounts, counterpartyEarly);
    // "customer paid me 20000" has no item, but it is clearly a payment received.
    if (!description && direction === 'income' && /\b(received|receive|collected|collect|paid me|pay me|paid us|payment from|customer|client|buyer)\b/.test(q)) {
      description = counterpartyEarly ? `Payment from ${counterpartyEarly}` : 'Payment from customer';
    }
    if (description && pick && pick.quantity && !/^\d/.test(description)) {
      description = `${pick.quantity} ${description.charAt(0).toLowerCase()}${description.slice(1)}`;
    }
    const channel = detectChannel(q);
    const counterparty = counterpartyEarly;
    const owedOnly = UNPAID_RE.test(q);

    const draft = {
      type,
      amount: pick ? pick.amount : null,
      paidAmount: null,
      paymentStatus: 'paid',
      description,
      category: type ? detectCategory(q, type) : '',
      channel,
      quantity: pick ? pick.quantity : null,
      unitPrice: pick ? pick.unitPrice : null,
      counterparty,
      note: pick ? pick.note : ''
    };

    if (pick && pick.owed > 0) {
      draft.paidAmount = pick.amount - pick.owed;
      draft.paymentStatus = 'partial';
    } else if (owedOnly) {
      draft.paidAmount = 0;
      draft.paymentStatus = 'unpaid';
    } else if (pick) {
      draft.paidAmount = pick.amount;
    }

    const missing = [];
    if (!draft.amount) missing.push('amount');
    if (!draft.type) missing.push(direction === 'ambiguous' ? 'direction-ambiguous' : 'direction');
    if (!draft.description) missing.push('description');
    if (draft.amount && (draft.amount > 1e12 || draft.amount < 1)) missing.push('amount');

    return missing.length ? { kind: 'incomplete', missing, draft } : { kind: 'draft', draft };
  }

  /**
   * Read a reply to a pending draft: "yes", "no", or a correction such as
   * "no, it was 12k", "make am 12k", "it was income", "cash".
   */
  function parseDraftReply(text) {
    const q = normalise(text).trim();
    if (/^(y|yes|yeah|yep|yup|ok|okay|okk|sure|confirm|confirmed|correct|save|save it|go ahead|do it|na so|e correct|✅|👍)[.! ]*$/.test(q)) return { kind: 'confirm' };
    if (/^(n|no|nope|cancel|stop|discard|forget it|leave it|don't save|dont save|❌)[.! ]*$/.test(q)) return { kind: 'cancel' };

    const changes = {};
    const { amounts } = findAmounts(text);
    const marked = amounts.filter(a => a.marked);
    // "it was 12k not 15k": ignore amounts that come straight after "not".
    const lowered = findAmounts(text).q;
    const usable = amounts.filter(a => !/\bnot\s*$/.test(lowered.slice(Math.max(0, a.index - 6), a.index)));
    const usableMarked = usable.filter(a => a.marked);
    const candidate = usableMarked.length ? usableMarked[0] : usable.length === 1 ? usable[0] : null;
    const correctionCue = /\b(no|not|it was|it's|its|make (?:it|am)|change|should be|correct|actually|instead|wrong)\b/.test(q) || amounts.length === q.split(/\s+/).length || /^\s*[₦n]?\s*[\d,.]+\s*[km]?\s*$/.test(q);
    if (candidate && correctionCue) changes.amount = candidate.value;

    if (/\b(it was|it's|its|make (?:it|am)|change|should be|actually|no)\b.*\bincome\b|^income$/.test(q)) changes.type = 'income';
    if (/\b(it was|it's|its|make (?:it|am)|change|should be|actually|no)\b.*\bexpense\b|^expense$/.test(q)) changes.type = 'expense';
    const channel = detectChannel(q);
    if (channel && q.split(/\s+/).length <= 6) changes.channel = channel;
    if (/\b(not paid|unpaid|on credit|never pay|pay later)\b/.test(q)) changes.paymentStatus = 'unpaid';
    else if (/\b(paid|fully paid|she don pay|he don pay)\b/.test(q) && !/\bnot paid\b/.test(q) && q.split(/\s+/).length <= 4) changes.paymentStatus = 'paid';

    return Object.keys(changes).length ? { kind: 'correct', changes } : { kind: 'other' };
  }

  function isUndoRequest(text) {
    return /^\s*(undo|undo (?:that|it|the last one)|delete (?:that|it|the last one|last one|the last entry|last entry)|remove (?:that|it|the last one|last one|the last entry)|cancel (?:that|the last one)|wrong entry|that was wrong)[.! ]*$/.test(normalise(text));
  }

  const api = { parseTransactionMessage, parseDraftReply, isUndoRequest, findAmounts };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.TreKordParser = api;
})(typeof window !== 'undefined' ? window : globalThis);
// Listing contact details are free text, so people typed things like "David123" in the email box.
// Returns an error message, or null when the value is fine (empty is fine: contact is optional).
function validateContact(method, value) {
  const v = String(value || '').trim();
  if (!v) return null;
  if (method === 'Phone') {
    const digits = v.replace(/\D/g, '');
    const ok = digits.length === 10 || (digits.length === 11 && digits[0] === '1');
    return ok ? null : 'Enter a full 10-digit phone number, like (555) 555-0100.';
  }
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? null : 'Enter a full email address, like you@email.com.';
}

module.exports = { validateContact };

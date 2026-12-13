// The same mailbox can be written many ways: name+1@gmail.com, na.me@gmail.com and name@gmail.com
// all reach one inbox. Used so a banned person can't just come back with a trivially altered address.
function canonicalEmail(raw) {
  const email = String(raw || '').trim().toLowerCase();
  const at = email.lastIndexOf('@');
  if (at < 1) return email;
  let local = email.slice(0, at).split('+')[0];
  let domain = email.slice(at + 1);
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    domain = 'gmail.com';
    local = local.replace(/\./g, '');
  }
  return local + '@' + domain;
}

module.exports = { canonicalEmail };

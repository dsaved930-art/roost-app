const crypto = require('crypto');
const pool = require('../db');
const { sendMail } = require('./email');

const TOKEN_TTL_HOURS = 48;

function publicUrl() {
  return process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 3000}`;
}

async function sendVerificationEmail(user, opts = {}) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + TOKEN_TTL_HOURS * 60 * 60 * 1000);

  await pool.query(
    'INSERT INTO email_verification_tokens (user_id, token, expires_at) VALUES ($1, $2, $3)',
    [user.id, token, expiresAt]
  );

  const link = `${publicUrl()}/api/auth/verify-email?token=${token}`;
  // Reminder emails to existing members explain why they're being asked; signup emails don't need to.
  const intro = opts.reminder
    ? 'To keep Roost safe from scammers, everyone who posts a listing now confirms their email address first. It takes one tap:'
    : 'Confirm your email address to finish setting up your Roost account:';
  const esc = v => String(v || '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  return sendMail({
    to: user.email,
    subject: opts.reminder ? 'Please confirm your email to keep posting on Roost' : 'Confirm your email for Roost',
    text: `Hi ${user.name},\n\n${intro}\n${link}\n\nThis link expires in ${TOKEN_TTL_HOURS} hours.`,
    html: `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;color:#1C2B33;line-height:1.5;">
  <p>Hi ${esc(user.name)},</p>
  <p>${intro}</p>
  <p style="margin:24px 0;"><a href="${link}" style="display:inline-block;background:#1B74E4;color:#ffffff;text-decoration:none;font-weight:bold;padding:13px 26px;border-radius:8px;">Confirm my email</a></p>
  <p style="font-size:13px;color:#65676B;">This link expires in ${TOKEN_TTL_HOURS} hours. If the button doesn't work, copy this into your browser:<br><span style="word-break:break-all;">${link}</span></p>
  <p style="font-size:12px;color:#888;">— Roost</p>
</div>`
  });
}

module.exports = { sendVerificationEmail };

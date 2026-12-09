const express = require('express');
const router = express.Router();
const pool = require('../db');
const { sendMail } = require('../utils/email');
const { makeGuard } = require('../utils/rateLimit');

const CATEGORIES = {
  boost: 'Boost or payment',
  account: 'My account',
  problem: 'Report a scam or problem',
  other: 'Something else'
};
const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

// 3 messages per hour, per signed-in user (or per IP when signed out) — enough for a real person
// who needs a follow-up, not enough for a bot to fill the inbox.
const supportGuard = makeGuard({
  windowMs: 60 * 60 * 1000,
  maxFailures: 3,
  keyOf: req => (req.user ? 'support-u' + req.user.id : 'support-ip' + req.ip),
  message: wait => `You've sent a few messages already. Please try again in about ${wait}.`
});

router.post('/', supportGuard.middleware, async (req, res) => {
  try {
    const body = req.body || {};
    // Hidden field real people never see. If it's filled in, it's a bot — pretend it worked.
    if (body.website) return res.json({ ok: true });

    const message = String(body.message || '').trim();
    if (message.length < 10) return res.status(400).json({ error: 'Please tell us a bit more (at least a sentence).' });
    if (message.length > 3000) return res.status(400).json({ error: 'That message is too long — please keep it under 3,000 characters.' });
    const category = CATEGORIES[body.category] ? body.category : 'other';
    const email = String(body.email || '').trim();
    if (!EMAIL_RE.test(email) || email.length > 200) return res.status(400).json({ error: 'Please enter an email address we can reply to.' });
    const listingId = Number.isInteger(Number(body.listingId)) && Number(body.listingId) > 0 ? Number(body.listingId) : null;

    let name = null, accountEmail = null, userId = null, listingTitle = null;
    if (req.user) {
      const u = await pool.query('SELECT id, name, email FROM users WHERE id = $1', [req.user.id]);
      if (u.rows[0]) { userId = u.rows[0].id; name = u.rows[0].name; accountEmail = u.rows[0].email; }
    }
    if (listingId) {
      const l = await pool.query('SELECT title FROM listings WHERE id = $1', [listingId]);
      listingTitle = l.rows[0] ? l.rows[0].title : null;
    }

    supportGuard.record(req);
    // Saved first so nothing is lost if the email can't be sent.
    await pool.query(
      'INSERT INTO support_requests (user_id, name, email, category, listing_id, message) VALUES ($1, $2, $3, $4, $5, $6)',
      [userId, name, email, category, listingId, message]
    );

    // Best effort: a mail hiccup shouldn't tell the person their message failed — it's saved.
    try {
      const to = process.env.SUPPORT_EMAIL || process.env.FROM_EMAIL || process.env.SMTP_USER;
      if (to) {
        const clean = s => String(s || '').replace(/[\r\n]+/g, ' ').slice(0, 120);
        await sendMail({
          to,
          replyTo: email,
          subject: `[Roost support] ${CATEGORIES[category]} — ${clean(name || email)}`,
          text: [
            message,
            '',
            '---',
            `Reply to: ${email}`,
            userId ? `Account: #${userId} · ${clean(name)} · ${accountEmail}` : 'Not signed in',
            listingId ? `Listing: #${listingId}${listingTitle ? ' · ' + clean(listingTitle) : ''}` : null,
            `Category: ${CATEGORIES[category]}`,
            `Browser: ${clean(req.get('user-agent'))}`
          ].filter(Boolean).join('\n')
        });
      }
    } catch (mailErr) {
      console.error('Could not email a support request (it was saved):', mailErr);
    }

    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Could not send your message. Please try again in a moment.' });
  }
});

module.exports = router;

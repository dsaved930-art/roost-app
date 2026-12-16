// Keeps listings honest. After 14 days with no sign of life the seller is emailed "is this still
// available?". If nothing has happened by day 30 the admin is emailed and decides what to do.
// Nothing is ever hidden or removed automatically.
const crypto = require('crypto');
const pool = require('../db');
const { sendMail, emailConfigured } = require('../utils/email');
const { publicUrl, escHtml } = require('./listingStatus');

const REMIND_AFTER_DAYS = 14;
const ADMIN_AFTER_DAYS = 30;
const SELLER_GRACE_DAYS = ADMIN_AFTER_DAYS - REMIND_AFTER_DAYS; // the seller always gets this long to answer
const MAX_SELLERS_PER_DAY = 10;  // paced, so a backlog of old listings doesn't go out in one burst
const LOCK_ID = 873421;          // any fixed number; stops two server copies running the check at once

async function remindSellers(db) {
  const sent = await db.query(
    `SELECT COUNT(DISTINCT posted_by)::int AS count FROM listings WHERE stale_reminder_sent_at > now() - interval '24 hours'`
  );
  let remaining = MAX_SELLERS_PER_DAY - sent.rows[0].count;
  if (remaining <= 0) return;

  const due = await db.query(
    `SELECT l.id, l.title, l.posted_by AS "sellerId", u.email, u.name
     FROM listings l JOIN users u ON u.id = l.posted_by
     WHERE l.status IN ('active', 'pending') AND l.stale_reminder_sent_at IS NULL AND u.banned_at IS NULL
       AND COALESCE(l.confirmed_available_at, l.created_at) < now() - make_interval(days => $1)
     ORDER BY COALESCE(l.confirmed_available_at, l.created_at) ASC`,
    [REMIND_AFTER_DAYS]
  );

  // One email per seller, listing everything of theirs that's due.
  const sellers = new Map();
  due.rows.forEach(row => {
    if (!sellers.has(row.sellerId)) sellers.set(row.sellerId, []);
    sellers.get(row.sellerId).push(row);
  });

  for (const listings of sellers.values()) {
    if (remaining <= 0) break;
    const { email, name } = listings[0];
    try {
      for (const l of listings) {
        l.token = crypto.randomBytes(24).toString('hex');
        await db.query('UPDATE listings SET stale_token = $1 WHERE id = $2', [l.token, l.id]);
        l.link = `${publicUrl()}/listing-check/${l.token}`;
      }
      await sendMail({
        to: email,
        subject: listings.length === 1
          ? `Is "${listings[0].title}" still available?`
          : `Are your ${listings.length} Roost listings still available?`,
        text: `Hi ${name},\n\nBuyers trust listings that are current. Please tell us if ${listings.length === 1 ? 'this is' : 'these are'} still available:\n\n${listings.map(l => `${l.title}\n${l.link}`).join('\n\n')}\n\nIt takes one tap. If it sold, you can mark it sold from the same page.\n\n— Roost`,
        html: `
          <p>Hi ${escHtml(name)},</p>
          <p>Buyers trust listings that are current. Please tell us if ${listings.length === 1 ? 'this is' : 'these are'} still available.</p>
          ${listings.map(l => `
            <p style="margin:18px 0;"><strong>${escHtml(l.title)}</strong><br>
            <a href="${l.link}" style="display:inline-block;margin-top:6px;background:#1B74E4;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;">Still available or sold?</a></p>`).join('')}
          <p style="color:#888;font-size:12px;">— Roost</p>
        `
      });
      await db.query('UPDATE listings SET stale_reminder_sent_at = now() WHERE id = ANY($1::int[])', [listings.map(l => l.id)]);
      remaining--;
    } catch (e) {
      console.error(`Stale-listing reminder to seller #${listings[0].sellerId} failed (will retry):`, e.message);
    }
  }
}

async function adminAddresses(db) {
  if (process.env.SUPPORT_EMAIL) return process.env.SUPPORT_EMAIL;
  const admins = await db.query(`SELECT email FROM users WHERE role = 'admin'`);
  return admins.rows.map(r => r.email).join(', ');
}

async function notifyAdmin(db) {
  const result = await db.query(
    `SELECT l.id, l.title, l.contact_method AS "contactMethod", l.contact_value AS "contactValue",
            u.name AS "sellerName", u.email AS "sellerEmail",
            FLOOR(EXTRACT(EPOCH FROM now() - COALESCE(l.confirmed_available_at, l.created_at)) / 86400)::int AS "days"
     FROM listings l LEFT JOIN users u ON u.id = l.posted_by
     WHERE l.status IN ('active', 'pending') AND l.stale_admin_notified_at IS NULL
       AND COALESCE(l.confirmed_available_at, l.created_at) < now() - make_interval(days => $1)
       AND (l.posted_by IS NULL OR l.stale_reminder_sent_at < now() - make_interval(days => $2))
     ORDER BY COALESCE(l.confirmed_available_at, l.created_at) ASC
     LIMIT 50`,
    [ADMIN_AFTER_DAYS, SELLER_GRACE_DAYS]
  );
  const rows = result.rows;
  if (rows.length === 0) return;
  const to = await adminAddresses(db);
  if (!to) return;

  const link = l => `${publicUrl()}/listing/${l.id}`;
  const who = l => [l.sellerName, l.sellerEmail, l.contactValue && `${l.contactMethod}: ${l.contactValue}`].filter(Boolean).join(' · ');
  await sendMail({
    to,
    subject: `[Roost] ${rows.length} listing${rows.length === 1 ? '' : 's'} with no answer from the seller — your call`,
    text: `The seller hasn't confirmed ${rows.length === 1 ? 'this listing is' : 'these listings are'} still available. Nothing has been removed. Open a listing while signed in as admin to remove it, or ignore this to keep it.\n\n${rows.map(l => `${l.title} (${l.days} days)\n${who(l)}\n${link(l)}`).join('\n\n')}`,
    html: `
      <p>The seller hasn't confirmed ${rows.length === 1 ? 'this listing is' : 'these listings are'} still available. <strong>Nothing has been removed.</strong> Open a listing while signed in as admin to remove it, or ignore this email to keep it.</p>
      ${rows.map(l => `<p><a href="${link(l)}"><strong>${escHtml(l.title)}</strong></a> — ${l.days} days<br><span style="color:#666;">${escHtml(who(l))}</span></p>`).join('')}
    `
  });
  await db.query('UPDATE listings SET stale_admin_notified_at = now() WHERE id = ANY($1::int[])', [rows.map(l => l.id)]);
}

async function runStaleCheck() {
  // PUBLIC_URL is required: without it the links in these emails would point at localhost.
  if (!emailConfigured || !process.env.PUBLIC_URL || process.env.STALE_CHECK === 'off') return;
  const db = await pool.connect();
  try {
    const lock = await db.query('SELECT pg_try_advisory_lock($1) AS locked', [LOCK_ID]);
    if (!lock.rows[0].locked) return;
    try {
      await remindSellers(db);
      await notifyAdmin(db);
    } finally {
      await db.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]);
    }
  } finally {
    db.release();
  }
}

// First run a minute after boot, then hourly.
function startStaleListingChecks() {
  const run = () => runStaleCheck().catch(e => console.error('Stale-listing check failed:', e.message));
  setTimeout(run, 60 * 1000).unref();
  setInterval(run, 60 * 60 * 1000).unref();
}

module.exports = { startStaleListingChecks, runStaleCheck, REMIND_AFTER_DAYS };

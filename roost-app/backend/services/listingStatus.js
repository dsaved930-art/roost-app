const pool = require('../db');
const { sendMail } = require('../utils/email');
const { wantsMessageEmails } = require('../utils/notificationPrefs');

function publicUrl() {
  return (process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, '');
}
function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

// The seller has just shown the listing is current (confirmed it, edited it, or changed its status):
// start the 14-day clock again and cancel any pending reminder or admin flag.
async function markStillAvailable(listingId) {
  await pool.query(
    `UPDATE listings SET confirmed_available_at = now(), stale_reminder_sent_at = NULL,
            stale_admin_notified_at = NULL, stale_token = NULL
     WHERE id = $1`,
    [listingId]
  );
}

// Tells the buyer the seller picked that they can now leave a review. Sent once per listing and buyer,
// even if the seller flips the status back and forth.
async function inviteBuyerToReview(listingId) {
  const result = await pool.query(
    `SELECT l.title, l.sold_to_user_id AS "buyerId", l.review_invite_sent_to AS "alreadySentTo",
            u.email, u.name, c.id AS "conversationId",
            EXISTS (SELECT 1 FROM reviews r WHERE r.listing_id = l.id AND r.reviewer_id = l.sold_to_user_id) AS "reviewed"
     FROM listings l
     JOIN users u ON u.id = l.sold_to_user_id
     JOIN conversations c ON c.listing_id = l.id AND c.buyer_id = l.sold_to_user_id
     WHERE l.id = $1 AND u.banned_at IS NULL`,
    [listingId]
  );
  const row = result.rows[0];
  if (!row || row.reviewed || row.alreadySentTo === row.buyerId) return;
  if (!(await wantsMessageEmails(row.buyerId))) return;

  const link = `${publicUrl()}/?conversation=${row.conversationId}`;
  await sendMail({
    to: row.email,
    subject: `How did it go with "${row.title}"? Leave the seller a review`,
    text: `Hi ${row.name},\n\nThe seller marked "${row.title}" as sold to you. If that's right, would you leave them a quick review? It helps other bird buyers on Roost.\n\nLeave a review: ${link}\n\nDidn't buy it? You can ignore this email.\n\n— Roost`,
    html: `
      <p>Hi ${escHtml(row.name)},</p>
      <p>The seller marked <strong>"${escHtml(row.title)}"</strong> as sold to you. If that's right, would you leave them a quick review? It helps other bird buyers on Roost.</p>
      <p><a href="${link}" style="display:inline-block;background:#1B74E4;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;">Leave a review</a></p>
      <p style="color:#888;font-size:12px;">Didn't buy it? You can ignore this email.<br>— Roost</p>
    `
  });
  await pool.query('UPDATE listings SET review_invite_sent_to = $1 WHERE id = $2', [row.buyerId, listingId]);
}

module.exports = { markStillAvailable, inviteBuyerToReview, publicUrl, escHtml };

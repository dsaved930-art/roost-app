// The page behind the "is this still available?" email. No sign-in: the long random token in the link
// is the permission. Opening the page changes nothing (mail scanners open links); only the buttons do.
const express = require('express');
const router = express.Router();
const pool = require('../db');
const { markStillAvailable, inviteBuyerToReview, escHtml } = require('../services/listingStatus');

const TOKEN_RE = /^[a-f0-9]{48}$/;

function page(res, heading, body) {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' });
  res.send(`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escHtml(heading)} — Roost</title>
<style>
  body{margin:0;background:#F0F2F5;color:#1C1E21;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;padding:24px 16px;}
  main{max-width:440px;margin:0 auto;background:#fff;border-radius:16px;padding:24px;box-shadow:0 6px 20px rgba(0,0,0,.08);}
  h1{font-size:21px;margin:0 0 6px;} p{line-height:1.5;color:#555;}
  form{margin-top:18px;}
  button{width:100%;padding:14px;border-radius:999px;border:1.5px solid #1B74E4;background:#1B74E4;color:#fff;font-size:16px;font-weight:600;cursor:pointer;}
  button.alt{background:#fff;color:#1B74E4;}
  fieldset{border:1px solid #DADDE1;border-radius:12px;margin:0 0 12px;padding:10px 14px;}
  legend{font-size:14px;font-weight:600;padding:0 4px;}
  label{display:block;padding:7px 0;font-size:15px;}
  a{color:#1B74E4;}
</style></head><body><main>${body}</main></body></html>`);
}

const usedLink = res => page(res, 'Link already used',
  `<h1>This link has already been used</h1><p>Nothing else to do. You can manage your listings any time on <a href="/">Roost</a>.</p>`);

async function findListing(token) {
  if (!TOKEN_RE.test(token)) return null;
  const result = await pool.query('SELECT id, title, status, posted_by AS "sellerId" FROM listings WHERE stale_token = $1', [token]);
  return result.rows[0] || null;
}

router.get('/:token', async (req, res) => {
  try {
    const l = await findListing(req.params.token);
    if (!l || l.status === 'sold') return usedLink(res);
    const buyers = await pool.query(
      `SELECT u.id, u.name FROM conversations c JOIN users u ON u.id = c.buyer_id
       WHERE c.listing_id = $1 AND c.seller_id = $2 ORDER BY c.created_at ASC`,
      [l.id, l.sellerId]
    );
    const action = `/listing-check/${req.params.token}`;
    page(res, 'Still available?', `
      <h1>Is this still available?</h1>
      <p><strong>${escHtml(l.title)}</strong></p>
      <form method="post" action="${action}">
        <input type="hidden" name="answer" value="available">
        <button>Yes, still available</button>
      </form>
      <form method="post" action="${action}">
        <input type="hidden" name="answer" value="sold">
        ${buyers.rows.length > 0 ? `<fieldset><legend>Who did you sell it to?</legend>
          ${buyers.rows.map(b => `<label><input type="radio" name="buyer" value="${b.id}"> ${escHtml(b.name)}</label>`).join('')}
          <label><input type="radio" name="buyer" value="" checked> Someone else</label>
        </fieldset>` : ''}
        <button class="alt">It sold — mark as sold</button>
      </form>`);
  } catch (e) {
    console.error(e);
    res.status(500);
    page(res, 'Something went wrong', '<h1>Something went wrong</h1><p>Please try the link again in a moment.</p>');
  }
});

router.post('/:token', express.urlencoded({ extended: false }), async (req, res) => {
  try {
    const l = await findListing(req.params.token);
    if (!l || l.status === 'sold') return usedLink(res);
    const answer = req.body && req.body.answer;

    if (answer === 'available') {
      await markStillAvailable(l.id);
      return page(res, 'Thanks', `<h1>Thanks, it's marked as available</h1><p><strong>${escHtml(l.title)}</strong> stays up. We'll check in again in two weeks.</p><p><a href="/listing/${l.id}">View your listing</a></p>`);
    }

    if (answer === 'sold') {
      let buyerId = null;
      const picked = Number(req.body.buyer);
      if (Number.isInteger(picked) && picked > 0) {
        const check = await pool.query(
          'SELECT 1 FROM conversations WHERE listing_id = $1 AND seller_id = $2 AND buyer_id = $3',
          [l.id, l.sellerId, picked]
        );
        if (check.rows.length > 0) buyerId = picked;
      }
      await pool.query(
        `UPDATE listings SET status = 'sold', sold = TRUE, sold_at = now(), sold_to_user_id = $1, stale_token = NULL WHERE id = $2`,
        [buyerId, l.id]
      );
      if (buyerId) inviteBuyerToReview(l.id).catch(err => console.error('Review invite failed:', err.message));
      return page(res, 'Marked as sold', `<h1>Congratulations on the sale!</h1><p><strong>${escHtml(l.title)}</strong> is marked as sold.${buyerId ? " We've asked the buyer to leave you a review." : ''}</p><p><a href="/">Go to Roost</a></p>`);
    }

    res.redirect(`/listing-check/${req.params.token}`);
  } catch (e) {
    console.error(e);
    res.status(500);
    page(res, 'Something went wrong', '<h1>Something went wrong</h1><p>Please try the link again in a moment.</p>');
  }
});

module.exports = router;

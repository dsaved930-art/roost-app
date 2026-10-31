const pool = require('../db');

// Bans keep the users row on purpose: deleting it would free the email for a fresh signup and
// destroy the message history that shows what happened. Listings are deleted so nothing from the
// account stays live, matching what the admin "Remove listing" button already does.
async function banUser(userId, reason) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query('SELECT id, role, banned_at FROM users WHERE id = $1 FOR UPDATE', [userId]);
    const user = result.rows[0];
    if (!user) { await client.query('ROLLBACK'); return { error: 'User not found.', status: 404 }; }
    if (user.role === 'admin') { await client.query('ROLLBACK'); return { error: "Admin accounts can't be banned.", status: 403 }; }
    await client.query('UPDATE users SET banned_at = now(), ban_reason = $2 WHERE id = $1', [userId, reason || null]);
    const removed = await client.query('DELETE FROM listings WHERE posted_by = $1', [userId]);
    await client.query('COMMIT');
    return { ok: true, listingsRemoved: removed.rowCount };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

async function unbanUser(userId) {
  const result = await pool.query('UPDATE users SET banned_at = NULL, ban_reason = NULL WHERE id = $1 RETURNING id', [userId]);
  return result.rowCount ? { ok: true } : { error: 'User not found.', status: 404 };
}

module.exports = { banUser, unbanUser };

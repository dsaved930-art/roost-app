const jwt = require('jsonwebtoken');
const pool = require('../db');

const COOKIE_NAME = 'roost_token';
const TOKEN_EXPIRY = '30d';
const COOKIE_MAX_AGE = 30 * 24 * 60 * 60 * 1000;

function setAuthCookie(res, user) {
  const token = jwt.sign(
    { id: user.id, email: user.email, role: user.role, name: user.name },
    process.env.JWT_SECRET,
    { expiresIn: TOKEN_EXPIRY }
  );
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,                                   // JS in the browser can never read this cookie
    secure: process.env.NODE_ENV === 'production',     // HTTPS-only in production
    sameSite: 'lax',
    maxAge: COOKIE_MAX_AGE
  });
}

function clearAuthCookie(res) {
  res.clearCookie(COOKIE_NAME);
}

// Attaches req.user if a valid token cookie is present. Never blocks the request —
// routes that require login check req.user themselves; routes that require admin
// use requireAdmin below.
async function authOptional(req, res, next) {
  const token = req.cookies && req.cookies[COOKIE_NAME];
  req.user = null;
  if (token) {
    try {
      req.user = jwt.verify(token, process.env.JWT_SECRET);
    } catch (e) {
      req.user = null; // expired or tampered token — treat as logged out
    }
  }
  // Tokens last 30 days, so a ban has to be checked against the database on every request,
  // not just at login, or a banned user stays signed in until their cookie expires.
  if (req.user && req.path.startsWith('/api')) {
    try {
      const result = await pool.query('SELECT banned_at FROM users WHERE id = $1', [req.user.id]);
      if (result.rows.length === 0 || result.rows[0].banned_at) {
        req.user = null;
        clearAuthCookie(res);
      }
    } catch (e) {
      console.error('Ban check failed:', e);
    }
  }
  next();
}

// This is the actual security boundary that the old client-side ADMIN_EMAILS
// array never provided: the SERVER checks the role on every request, using a
// signed token it issued itself. A visitor can't fake this from the browser
// console the way they could with a hardcoded JS array.
function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required.' });
  }
  next();
}

// For routes that need any signed-in user (e.g. messaging) — not just admins.
function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Please sign in first.' });
  }
  next();
}

const VERIFY_EMAIL_MESSAGE = 'Please confirm your email address before posting a listing. We sent you a link, and you can ask for another one.';

// To post a listing, the signed-in person must have clicked the link in their
// confirmation email. Slows down people who sign up with made-up addresses. Admins are exempt.
async function requireVerifiedEmail(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in first.' });
  if (req.user.role === 'admin') return next();
  try {
    const result = await pool.query('SELECT email_verified FROM users WHERE id = $1', [req.user.id]);
    if (result.rows[0] && result.rows[0].email_verified) return next();
    return res.status(403).json({ error: VERIFY_EMAIL_MESSAGE, code: 'EMAIL_NOT_VERIFIED' });
  } catch (e) {
    console.error('Email verification check failed:', e);
    return res.status(500).json({ error: 'Something went wrong. Please try again.' });
  }
}

module.exports = { setAuthCookie, clearAuthCookie, authOptional, requireAdmin, requireAuth, requireVerifiedEmail, VERIFY_EMAIL_MESSAGE, COOKIE_NAME };

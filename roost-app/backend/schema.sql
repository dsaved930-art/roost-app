-- Roost database schema.
-- Run this once against your Postgres database before starting the server
-- (npm run migrate does this for you).

CREATE TABLE IF NOT EXISTS users (
  id                          SERIAL PRIMARY KEY,
  name                        TEXT NOT NULL,
  email                       TEXT UNIQUE NOT NULL,
  password_hash               TEXT,                     -- NULL for accounts auto-created via posting, until claimed
  google_id                   TEXT UNIQUE,
  role                        TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  auto_created                BOOLEAN NOT NULL DEFAULT FALSE,
  email_verified              BOOLEAN NOT NULL DEFAULT FALSE,
  phone                        TEXT,
  verification_status         TEXT NOT NULL DEFAULT 'none' CHECK (verification_status IN ('none', 'pending', 'verified', 'rejected')),
  verification_business_name  TEXT,
  verification_phone          TEXT,
  verification_document       TEXT,                     -- base64 image of a license/health cert/etc, optional
  verification_note           TEXT,                      -- admin's note, mainly used for rejection reasons
  verification_requested_at   TIMESTAMPTZ,
  verification_reviewed_at    TIMESTAMPTZ,
  notify_new_messages         BOOLEAN NOT NULL DEFAULT TRUE,   -- email me when I get a new message
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS email_verification_tokens (
  id           SERIAL PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token        TEXT UNIQUE NOT NULL,
  expires_at   TIMESTAMPTZ NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id           SERIAL PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token        TEXT UNIQUE NOT NULL,
  expires_at   TIMESTAMPTZ NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS listings (
  id             SERIAL PRIMARY KEY,
  title          TEXT NOT NULL,
  category       TEXT NOT NULL,
  breed          TEXT,
  age            TEXT,
  sex            TEXT,
  free           BOOLEAN NOT NULL DEFAULT FALSE,
  price          NUMERIC NOT NULL DEFAULT 0,
  price_type     TEXT NOT NULL DEFAULT 'each', -- 'each' or 'total' — clarifies what the price actually covers when multiple birds are listed together
  open_to_trade  BOOLEAN NOT NULL DEFAULT FALSE,
  city           TEXT NOT NULL,
  state          TEXT NOT NULL,
  description    TEXT NOT NULL,
  photo_thumb    TEXT,                          -- small base64 image for grid cards
  photo_thumb_backup TEXT,                      -- previous thumbnail, preserved during bulk regeneration for a real undo path
  photo_full     TEXT,                          -- larger base64 image for detail view
  permit_number  TEXT,                          -- only set for Birds of Prey / Raptors listings
  poster_name    TEXT NOT NULL,
  contact_method TEXT NOT NULL,
  contact_value  TEXT NOT NULL,
  posted_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  view_count     INTEGER NOT NULL DEFAULT 0,
  sold           BOOLEAN NOT NULL DEFAULT FALSE,
  sold_at        TIMESTAMPTZ,
  sold_to_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, -- seller-picked buyer; gates who can leave a review (see routes/listings.js reviews route)
  lat            NUMERIC,          -- geocoded from city/state; NULL if geocoding failed or hasn't run
  lon            NUMERIC,
  dna_sexed      TEXT NOT NULL DEFAULT 'unknown' CHECK (dna_sexed IN ('yes','no','unknown')),
  hand_tame      TEXT NOT NULL DEFAULT 'unknown' CHECK (hand_tame IN ('yes','no','unknown')),
  shipping_available BOOLEAN NOT NULL DEFAULT FALSE,
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','pending','sold')),
  condition      TEXT,             -- only meaningful for category = 'SUP' (Supplies & equipment); NULL for live bird listings
  boosted_until  TIMESTAMPTZ,      -- NULL or in the past = not boosted; pins the listing to the top of Browse while in the future
  boost_started_at TIMESTAMPTZ,    -- when the most recent boost began; kept after it expires so results still show
  boost_view_count_at_start INTEGER,         -- view_count snapshot at boost purchase, so "gained since boosting" is a real delta
  boost_save_count_at_start INTEGER,
  boost_conversation_count_at_start INTEGER,
  boost_stripe_session_id TEXT,    -- last processed Checkout session id, so a page refresh can't double-activate a boost
  boost_checkout_locked_until TIMESTAMPTZ, -- short-lived claim while a checkout is in flight, closes the double-click-two-tabs race
  boost_result_acknowledged BOOLEAN NOT NULL DEFAULT TRUE, -- flips to FALSE on activation; the "boost complete" popup flips it back once shown
  boost_price_paid_cents INTEGER,  -- what the most recent boost actually cost (0 during the free trial) — admin stats only, not shown to sellers
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Up to 5 photos per listing. listings.photo_thumb/photo_full (above) stay
-- as a cached copy of photo #1 (position 0) specifically so every existing
-- browse/card/grid query that already selects those two columns keeps
-- working unchanged — only the full listing detail page needs to know about
-- the rest of the gallery.
CREATE TABLE IF NOT EXISTS listing_photos (
  id             SERIAL PRIMARY KEY,
  listing_id     INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  photo_thumb    TEXT NOT NULL,
  photo_thumb_backup TEXT,                      -- same undo mechanism as the cover photo
  photo_full     TEXT NOT NULL,
  position       SMALLINT NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_listing_photos_listing ON listing_photos (listing_id, position);

CREATE TABLE IF NOT EXISTS reports (
  id             SERIAL PRIMARY KEY,
  listing_id     INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS site_stats (
  key            TEXT PRIMARY KEY,
  value          BIGINT NOT NULL DEFAULT 0
);
INSERT INTO site_stats (key, value) VALUES ('pageviews', 0), ('listingviews', 0)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS conversations (
  id             SERIAL PRIMARY KEY,
  listing_id     INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  buyer_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seller_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (listing_id, buyer_id)
);

CREATE TABLE IF NOT EXISTS messages (
  id               SERIAL PRIMARY KEY,
  conversation_id  INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body             TEXT NOT NULL,
  read_at          TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One emoji reaction per person per message. seen_at stays NULL until the *other* person opens the
-- thread, which is what drives the quiet unread badge for reactions (no emails are sent for these).
CREATE TABLE IF NOT EXISTS message_reactions (
  message_id  INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji       TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  seen_at     TIMESTAMPTZ,
  PRIMARY KEY (message_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_listings_created_at ON listings (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_listing_id ON reports (listing_id);
CREATE TABLE IF NOT EXISTS reviews (
  id             SERIAL PRIMARY KEY,
  listing_id     INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  seller_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reviewer_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating         SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment        TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (listing_id, reviewer_id)
);

CREATE INDEX IF NOT EXISTS idx_conversations_buyer ON conversations (buyer_id);
CREATE INDEX IF NOT EXISTS idx_conversations_seller ON conversations (seller_id);
CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages (conversation_id, created_at);
CREATE TABLE IF NOT EXISTS saved_searches (
  id             SERIAL PRIMARY KEY,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  category       TEXT,                          -- NULL = any category
  query          TEXT,                          -- keyword text, NULL = no keyword filter
  price_min      NUMERIC,
  price_max      NUMERIC,
  location_text  TEXT,                          -- NULL = any location
  trade_only     BOOLEAN NOT NULL DEFAULT FALSE, -- TRUE = only match listings open to trade
  email_alerts   BOOLEAN NOT NULL DEFAULT TRUE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS saved_search_matches (
  id               SERIAL PRIMARY KEY,
  saved_search_id  INTEGER NOT NULL REFERENCES saved_searches(id) ON DELETE CASCADE,
  listing_id       INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  notified_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at          TIMESTAMPTZ,
  UNIQUE (saved_search_id, listing_id)
);

CREATE INDEX IF NOT EXISTS idx_reviews_seller ON reviews (seller_id);
CREATE INDEX IF NOT EXISTS idx_saved_searches_user ON saved_searches (user_id);
CREATE INDEX IF NOT EXISTS idx_saved_search_matches_search ON saved_search_matches (saved_search_id);

-- These ALTER statements exist so that re-running this file against a
-- database that already had an older version of `users` (from before
-- verification was added) still picks up the new columns. On a brand-new
-- database these are no-ops since CREATE TABLE above already includes them.
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone TEXT;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS photo_thumb_backup TEXT;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS price_type TEXT NOT NULL DEFAULT 'each';
ALTER TABLE listing_photos ADD COLUMN IF NOT EXISTS photo_thumb_backup TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'none';
ALTER TABLE users ADD COLUMN IF NOT EXISTS verification_business_name TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS verification_phone TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS verification_document TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS verification_note TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS verification_requested_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS verification_reviewed_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS notify_new_messages BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE listings ADD COLUMN IF NOT EXISTS open_to_trade BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS idx_listings_open_to_trade ON listings (open_to_trade) WHERE open_to_trade = TRUE;
ALTER TABLE saved_searches ADD COLUMN IF NOT EXISTS trade_only BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS view_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS sold BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS sold_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_listings_sold ON listings (sold, sold_at DESC);
ALTER TABLE listings ADD COLUMN IF NOT EXISTS lat NUMERIC;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS lon NUMERIC;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS dna_sexed TEXT NOT NULL DEFAULT 'unknown';
ALTER TABLE listings ADD COLUMN IF NOT EXISTS hand_tame TEXT NOT NULL DEFAULT 'unknown';
-- Constraints added separately (can't be part of ADD COLUMN IF NOT EXISTS) —
-- these no-op safely on repeat runs since the constraint names are stable.
DO $$ BEGIN
  ALTER TABLE listings ADD CONSTRAINT listings_dna_sexed_check CHECK (dna_sexed IN ('yes','no','unknown'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE listings ADD CONSTRAINT listings_hand_tame_check CHECK (hand_tame IN ('yes','no','unknown'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE listings ADD COLUMN IF NOT EXISTS shipping_available BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';
DO $$ BEGIN
  ALTER TABLE listings ADD CONSTRAINT listings_status_check CHECK (status IN ('active','pending','sold'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
UPDATE listings SET status = 'sold' WHERE sold = TRUE AND status != 'sold';

ALTER TABLE listings ADD COLUMN IF NOT EXISTS condition TEXT;
DO $$ BEGIN
  ALTER TABLE listings ADD CONSTRAINT listings_condition_check CHECK (condition IS NULL OR condition IN ('new','used_like_new','used_good','needs_repair'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE listings ADD COLUMN IF NOT EXISTS sold_to_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE listings ADD COLUMN IF NOT EXISTS boosted_until TIMESTAMPTZ;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS boost_started_at TIMESTAMPTZ;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS boost_view_count_at_start INTEGER;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS boost_save_count_at_start INTEGER;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS boost_conversation_count_at_start INTEGER;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS boost_stripe_session_id TEXT;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS boost_checkout_locked_until TIMESTAMPTZ;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS boost_result_acknowledged BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS boost_price_paid_cents INTEGER;
CREATE INDEX IF NOT EXISTS idx_listings_boosted_until ON listings (boosted_until) WHERE boosted_until IS NOT NULL;

-- Lets a signed-in user bookmark a listing for later without it being a
-- public "like" — purely personal, same idea as My Listings but for browsing.
CREATE TABLE IF NOT EXISTS saved_listings (
  id             SERIAL PRIMARY KEY,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  listing_id     INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, listing_id)
);
CREATE INDEX IF NOT EXISTS idx_saved_listings_user ON saved_listings (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_users_verification_status ON users (verification_status);
CREATE INDEX IF NOT EXISTS idx_email_verification_tokens_token ON email_verification_tokens (token);
CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_token ON password_reset_tokens (token);

ALTER TABLE users ADD COLUMN IF NOT EXISTS banned_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS ban_reason TEXT;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS boost_checkout_session_id TEXT;

-- Messages from the "Contact support" form. Saved before any email is attempted, so a request is
-- never lost if the mail server is down.
CREATE TABLE IF NOT EXISTS support_requests (
  id          SERIAL PRIMARY KEY,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  name        TEXT,
  email       TEXT NOT NULL,
  category    TEXT NOT NULL,
  listing_id  INTEGER,
  message     TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_support_requests_created ON support_requests (created_at DESC);

-- "Is this still available?" checks (services/staleListings.js) and the review invitation.
ALTER TABLE listings ADD COLUMN IF NOT EXISTS confirmed_available_at TIMESTAMPTZ;  -- last time the seller showed it's current; NULL = use created_at
ALTER TABLE listings ADD COLUMN IF NOT EXISTS stale_reminder_sent_at TIMESTAMPTZ;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS stale_admin_notified_at TIMESTAMPTZ;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS stale_token TEXT;                    -- secret in the emailed link
ALTER TABLE listings ADD COLUMN IF NOT EXISTS review_invite_sent_to INTEGER;       -- buyer already emailed for this listing
CREATE INDEX IF NOT EXISTS idx_listings_stale_token ON listings (stale_token) WHERE stale_token IS NOT NULL;

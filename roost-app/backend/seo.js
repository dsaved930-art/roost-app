const fs = require('fs');
const path = require('path');
const pool = require('./db');

const frontendDir = path.join(__dirname, 'public');
const indexPath = path.join(frontendDir, 'index.html');

function esc(s) {
  return String(s || '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
function escAttr(s) { return esc(s); }

const CLOCK_ICON_PATH = 'M12 8v4l3 3 M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z';
function relativePostTime(createdAt) {
  const diffMs = Date.now() - new Date(createdAt).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'now';
  if (mins < 60) return mins + 'm';
  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours + 'h';
  const days = Math.floor(hours / 24);
  if (days < 7) return days + 'd';
  const weeks = Math.floor(days / 7);
  if (weeks < 5) return weeks + 'w';
  const months = Math.floor(days / 30);
  if (months < 12) return months + 'mo';
  return Math.floor(days / 365) + 'y';
}
function postTimeBadgeHtml(createdAt) {
  return `<div class="post-time-badge"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${CLOCK_ICON_PATH}"></path></svg>${relativePostTime(createdAt)}</div>`;
}

function publicUrl() {
  return (process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, '');
}

const CATEGORY_LABELS = {
  FIN: 'Finches & canaries', PAR: 'Parrots', POU: 'Poultry & gamebirds',
  DOV: 'Pigeons & doves', WTF: 'Waterfowl', RAP: 'Birds of prey / raptors', SFT: 'Softbills', OTH: 'Other',
  SUP: 'Supplies & equipment'
};
const CONDITION_LABELS = { new: 'New', used_like_new: 'Used – like new', used_good: 'Used – good', needs_repair: 'Used – needs repair' };
function conditionLabel(code) { return CONDITION_LABELS[code] || 'Condition not specified'; }

// Builds the same visual markup the client renders (see buildListingPageHtml
// in app.js) so there's no flash-of-different-content once JS takes over —
// this version just has no interactive buttons, since a crawler doesn't need them.
function ssrTraitRow(iconEmoji, label, tristateValue) {
  const displayText = tristateValue === 'yes' ? 'Yes' : tristateValue === 'no' ? 'No' : 'Not specified';
  return `<div class="trait-row"><span class="trait-label">${iconEmoji} ${label}:</span> <span class="trait-value">${displayText}</span></div>`;
}
function ssrPlainTraitRow(iconEmoji, label, value) {
  return `<div class="trait-row"><span class="trait-label">${iconEmoji} ${label}:</span> <span class="trait-value">${esc(value) || '?'}</span></div>`;
}

function staticListingHtml(l) {
  const categoryLabel = CATEGORY_LABELS[l.category] || l.category;
  const photo = l.photo_full || l.photo_thumb;
  const priceText = l.free ? 'Free to a good home' : `$${l.price}`;
  return `
    <div class="lp-band">${esc(categoryLabel)}</div>
    <h1>${esc(l.title)}</h1>
    <div class="lp-meta">${l.category === 'SUP' ? esc(conditionLabel(l.condition)) : `${esc(l.breed)} ${l.sex ? '· ' + esc(l.sex) : ''}`} · ${esc(l.city)}, ${esc(l.state)}</div>
    <div class="lp-photo">
      ${postTimeBadgeHtml(l.created_at)}
      ${photo ? `<img src="${escAttr(photo)}" alt="${escAttr(l.title)}">` : ''}
    </div>
    <div class="lp-price">${l.status === 'sold' ? '<span class="sold-badge">SOLD</span> ' : l.status === 'pending' ? '<span class="pending-badge">PENDING</span> ' : ''}${priceText}${l.open_to_trade ? ' · Open to trade' : ''}</div>
    <div class="lp-details">
      <div class="lp-details-title">Details</div>
      ${l.category === 'SUP' ? `
        ${ssrPlainTraitRow('🏷️', 'Condition', conditionLabel(l.condition))}
        ${ssrTraitRow('🚚', 'Shipping available', l.shipping_available ? 'yes' : 'no')}
      ` : `
        ${ssrPlainTraitRow('🐦', 'Gender', l.sex)}
        ${ssrPlainTraitRow('🎂', 'Age', l.age)}
        ${ssrTraitRow('🧬', 'DNA sexed', l.dna_sexed)}
        ${ssrTraitRow('🤝', 'Hand-tame', l.hand_tame)}
        ${ssrTraitRow('🚚', 'Shipping available', l.shipping_available ? 'yes' : 'no')}
      `}
    </div>
    <div class="lp-desc">${esc(l.description)}</div>
  `;
}

async function renderListingPage(req, res) {
  const id = req.params.id;
  // Listing ids are numbers. Anything else (a stray file request, a bot probing) is simply not found.
  if (!/^\d{1,9}$/.test(id)) return res.status(404).type('txt').send('Not found');
  try {
    const result = await pool.query('SELECT * FROM listings WHERE id = $1', [id]);
    if (result.rows.length === 0) {
      res.status(404);
      return res.sendFile(indexPath);
    }
    const l = result.rows[0];
    const template = fs.readFileSync(indexPath, 'utf8');

    const photosResult = await pool.query(
      'SELECT photo_full AS "full" FROM listing_photos WHERE listing_id = $1 ORDER BY position ASC',
      [l.id]
    );
    const allImages = photosResult.rows.length > 0
      ? photosResult.rows.map(r => r.full)
      : (l.photo_full || l.photo_thumb ? [l.photo_full || l.photo_thumb] : []);

    const title = `${esc(l.title)} — Roost`;
    const description = esc((l.description || '').slice(0, 155)) + (l.description && l.description.length > 155 ? '…' : '');
    const image = l.photo_full || l.photo_thumb || ''; // cover photo — correct choice for link-preview OG image
    const url = `${publicUrl()}/listing/${l.id}`;
    const priceForMeta = l.free ? '0' : String(l.price);

    const jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: l.title,
      description: l.description,
      category: CATEGORY_LABELS[l.category] || l.category,
      offers: {
        '@type': 'Offer',
        price: priceForMeta,
        priceCurrency: 'USD',
        availability: 'https://schema.org/InStock',
        url
      }
    };
    if (allImages.length > 0) jsonLd.image = allImages;

    const headInjection = `
    <meta name="description" content="${description}">
    <link rel="canonical" href="${url}">
    <meta property="og:type" content="product">
    <meta property="og:title" content="${title}">
    <meta property="og:description" content="${description}">
    <meta property="og:url" content="${url}">
    ${image ? `<meta property="og:image" content="${image}">` : ''}
    <meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}">
    <meta name="twitter:title" content="${title}">
    <meta name="twitter:description" content="${description}">
    <script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>
  </head>`;

    let html = template
      .replace('<title>Roost — a place for birds to land</title>', `<title>${title}</title>`)
      .replace('</head>', headInjection)
      .replace('<!--LISTING_SSR_CONTENT-->', staticListingHtml(l))
      // Make the listing view visible immediately in the raw HTML (not just after JS runs),
      // so crawlers and link-preview bots that don't fully execute JS still see real content.
      .replace('id="view-browse">', 'id="view-browse" style="display:none;">')
      .replace('id="view-listing" style="display:none;"', 'id="view-listing"');

    res.send(html);
  } catch (e) {
    console.error('SSR listing page error:', e);
    res.sendFile(indexPath);
  }
}

async function renderSitemap(req, res) {
  try {
    const result = await pool.query('SELECT id, created_at FROM listings ORDER BY created_at DESC LIMIT 50000');
    const base = publicUrl();
    const urls = result.rows.map(l =>
      `<url><loc>${base}/listing/${l.id}</loc><lastmod>${new Date(l.created_at).toISOString()}</lastmod></url>`
    ).join('');
    res.set('Content-Type', 'application/xml');
    res.send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${base}/</loc></url>${urls}</urlset>`);
  } catch (e) {
    console.error('Sitemap error:', e);
    res.status(500).send('');
  }
}

function renderRobots(req, res) {
  res.set('Content-Type', 'text/plain');
  res.send(`User-agent: *\nAllow: /\nSitemap: ${publicUrl()}/sitemap.xml\n`);
}

module.exports = { renderListingPage, renderSitemap, renderRobots };

/**
 * GET /api/admin/config - Get full config (admin)
 * PUT /api/admin/config - Update full config (admin)
 * No authentication required
 */

/**
 * Stable id for a page stored as a plain URL string (legacy configs).
 * Mirrors AdminPanel.legacyPageId() / BarMenuApp.legacyPageId() so the browser
 * and the Worker derive the SAME id for the same page.
 */
function legacyPageId(src, sectionId = '', index = 0) {
  const base = String(src || '').split('/').pop() || '';
  const slug = base.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase();
  return slug ? `page-${slug}` : `page-${sectionId || 'section'}-${index}`;
}

/**
 * Normalize ONE page entry without ever losing data:
 *  - legacy `"url"` string  -> { id, src, alt: '', prices: [], priceZones: [], hidden: false }
 *  - object                 -> unchanged, with a stable `id`, array `prices` /
 *                              `priceZones` and a boolean `hidden` (default false)
 * The `hidden` flag is the guest visibility switch of THAT page; `priceZones`
 * (and the legacy `prices`) are copied verbatim, so hiding a page never
 * detaches or re-binds its price tags.
 */
function normalizePage(page, sectionId, index) {
  if (typeof page === 'string') {
    const src = page.trim();
    return {
      id: legacyPageId(src, sectionId, index),
      src,
      alt: '',
      prices: [],
      priceZones: [],
      hidden: false
    };
  }
  if (!page || typeof page !== 'object' || Array.isArray(page)) {
    return {
      id: legacyPageId('', sectionId, index),
      src: '',
      alt: '',
      prices: [],
      priceZones: [],
      hidden: false
    };
  }

  const out = { ...page };
  if (!out.id) out.id = legacyPageId(out.src || '', sectionId, index);
  if (!Array.isArray(out.prices)) out.prices = [];
  if (!Array.isArray(out.priceZones)) out.priceZones = [];
  if (typeof out.hidden !== 'boolean') {
    out.hidden = out.hidden === true || out.hidden === 'true' || out.visible === false || out.enabled === false;
  }
  // Zones are copied verbatim (only non-object entries are dropped): `textStyle`
  // is optional and both the client (app.js) and the admin (admin.js) treat a
  // missing value as 'flat', so the Worker never injects defaults into stored
  // data - old zones stay byte-identical across GET -> PUT round-trips.
  if (Array.isArray(out.priceZones)) {
    out.priceZones = out.priceZones.filter(z => z && typeof z === 'object');
  }
  return out;
}

/**
 * Normalize every section / page of the incoming config. Sections and their
 * order are preserved as-is (an empty or fully hidden section is NEVER dropped
 * here - that decision belongs to the client renderer, so switching a page
 * back on later is always possible).
 */
function normalizeConfig(config) {
  if (!config || !Array.isArray(config.sections)) return config;
  config.sections = config.sections.map(section => {
    if (!section || typeof section !== 'object') return section;
    const images = Array.isArray(section.images) ? section.images : [];
    return {
      ...section,
      images: images.map((page, index) => normalizePage(page, section.id, index))
    };
  });
  return config;
}

export async function onRequestGet({ request, env }) {
  const config = await env.CONFIG.get("menu-config", { type: "json" });
  if (!config) {
    return new Response(JSON.stringify({ error: "Config not found" }), { 
      status: 404,
      headers: { "Content-Type": "application/json" }
    });
  }
  return Response.json(normalizeConfig(config), {
    headers: { "Cache-Control": "no-cache, no-store, must-revalidate" }
  });
}

export async function onRequestPut({ request, env }) {
  try {
    const config = await request.json();
    
    if (!config || !config.navigation || !config.sections) {
      return new Response(JSON.stringify({ error: "Invalid config structure" }), { 
        status: 400,
        headers: { "Content-Type": "application/json" }
      });
    }

    // Persist every page as an object with its stable id, its price zones and
    // its `hidden` visibility flag. Nothing is filtered out here: hidden pages
    // and their prices stay in KV untouched so they can be switched back on.
    normalizeConfig(config);

    config.version = (config.version || 0) + 1;
    config.updatedAt = new Date().toISOString();

    await env.CONFIG.put("menu-config", JSON.stringify(config));

    return Response.json({ success: true, version: config.version });
  } catch (error) {
    console.error("Error updating config:", error);
    return new Response(JSON.stringify({ error: "Failed to update config" }), { 
      status: 500,
      headers: { "Content-Type": "application/json" }
    });
  }
}
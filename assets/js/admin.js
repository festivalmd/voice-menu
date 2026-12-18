/**
 * admin.js - Admin Panel Logic
 * Handles navigation editing, image management (upload/delete/reorder), config saving, price editor
 */

/**
 * Live price-tag effects via the Web Animations API (el.animate(...)).
 * This is the ONLY animation mechanism for `zone.textStyle`; the `.price-style-*`
 * CSS rules hold just the static look (gold gradient / neon base color) and no
 * inline poller / setInterval exists anywhere.
 *
 * Animated properties never fight the CSS:
 *  - gold-pulse / gold-shimmer: the text is a gradient (CSS `color: transparent
 *    !important; text-shadow: none !important` + `-webkit-background-clip: text`),
 *    so only `opacity` (+ `transform: scale()` for pulse) is animated - GPU
 *    friendly and visible on top of any background-clip.
 *  - club-neon: plain colored text, CSS uses NO `!important` on color/text-shadow,
 *    so the WAAPI animation of `color` + `text-shadow` wins cleanly.
 * A previous animation on the element is always cancelled first (also when the
 * style became non-animated -> static CSS only).
 * Called whenever a `.zone-content` element is created or re-rendered. The copy
 * in app.js (for `.price-tag`) MUST stay identical to this one.
 */
function applyPriceAnimation(el, textStyle) {
  if (!el || typeof el.animate !== 'function') return;
  // Always clear a previous live animation on this element before (re)starting.
  if (el._priceAnim) {
    el._priceAnim.cancel();
    el._priceAnim = null;
  }

  let keyframes;
  let options;
  if (textStyle === 'gold-pulse') {
    keyframes = [
      { offset: 0, opacity: 0.78, transform: 'scale(1)' },
      { offset: 0.55, opacity: 0.78, transform: 'scale(1)' },
      { offset: 0.72, opacity: 1, transform: 'scale(1.06)' },
      { offset: 0.88, opacity: 0.78, transform: 'scale(1)' },
      { offset: 1, opacity: 0.78, transform: 'scale(1)' }
    ];
    options = { duration: 3800, iterations: Infinity, easing: 'ease-in-out' };
  } else if (textStyle === 'gold-shimmer') {
    keyframes = [
      { offset: 0, opacity: 0.82 },
      { offset: 0.42, opacity: 0.82 },
      { offset: 0.50, opacity: 1 },
      { offset: 0.58, opacity: 0.82 },
      { offset: 1, opacity: 0.82 }
    ];
    options = { duration: 6000, iterations: Infinity, easing: 'ease-in-out' };
  } else if (textStyle === 'club-neon') {
    keyframes = [
      { offset: 0, color: '#ff99cc', textShadow: '0 0 4px rgba(236, 72, 153, 0.55), 0 2px 3px #000000' },
      { offset: 0.5, color: '#ffd9ec', textShadow: '0 0 9px rgba(244, 114, 182, 0.85), 0 2px 3px #000000' },
      { offset: 1, color: '#ff99cc', textShadow: '0 0 4px rgba(236, 72, 153, 0.55), 0 2px 3px #000000' }
    ];
    options = { duration: 2400, iterations: Infinity, easing: 'ease-in-out' };
  } else {
    // Non-animated styles (flat / liquid-gold) -> static CSS only.
    return;
  }

  el._priceAnim = el.animate(keyframes, options);
}

/**
 * localStorage key for the "Скопировать разметку / Вставить разметку" clipboard.
 * It stores a snapshot of the price zones of a page (all zone fields: position,
 * size, fontSize, color, bold, textStyle, ...). Used only inside the admin panel;
 * inserting from it never writes to the config in KV (that is done by Save).
 */
const PRICE_CLIPBOARD_KEY = 'vc-admin-price-clipboard';

class AdminPanel {
  constructor() {
    this.config = null;
    this.currentSection = null;
    this.draggedItem = null;
    this.uploadQueue = [];
    this.confirmCallback = null;
    this.dirty = false;
    this.locales = { ro: {}, ru: {}, en: {} };
    this.isSaving = false; // Guard against recursive saves
    
    this.init();
  }

  async init() {
    await Promise.all([this.loadConfig(), this.loadLocales()]);
    this.bindEvents();
    this.render();
  }

  async loadLocales() {
    try {
      const [ro, ru, en] = await Promise.all([
        fetch('/locales/ro.json').then(r => r.json()),
        fetch('/locales/ru.json').then(r => r.json()),
        fetch('/locales/en.json').then(r => r.json())
      ]);
      this.locales = { ro, ru, en };
    } catch (error) {
      console.error('Error loading locales:', error);
      this.locales = { ro: {}, ru: {}, en: {} };
    }
  }

  async loadConfig() {
    try {
      const response = await fetch('/api/admin/config');
      if (!response.ok) throw new Error('Failed to load config');
      this.config = await response.json();
    } catch (error) {
      console.error('Error loading config:', error);
      this.showToast('Failed to load configuration', 'error');
    }
  }

  // Ensure the dedicated "Start Background" section always exists (migration for
  // configs saved before it was introduced). It holds the hero/landing background.
  ensureHeroSection() {
    if (!this.config) return;
    if (!Array.isArray(this.config.sections)) this.config.sections = [];
    if (!this.config.sections.some(s => s.id === 'hero-section')) {
      this.config.sections.unshift({ id: 'hero-section', titleKey: 'Start Background', images: [] });
    }
  }

  // Ensure the KARAOKE button exists in both navigations (migration for configs
  // saved before it was introduced). It always sits right after BIRTHDAY OFFER.
  // Its optional `link` opens another project in a brand new window.
  ensureKaraokeNav() {
    if (!this.config || !this.config.navigation) return;
    const ensure = (arr, icon) => {
      if (!Array.isArray(arr)) return;
      if (arr.some(b => b.id === 'karaoke')) return;
      const btn = { id: 'karaoke', labelKey: 'nav.karaoke', target: 'karaoke', link: '' };
      if (icon) btn.icon = icon;
      const idx = arr.findIndex(b => b.id === 'birthday');
      arr.splice(idx === -1 ? arr.length : idx + 1, 0, btn);
    };
    ensure(this.config.navigation.horizontal);
    ensure(this.config.navigation.vertical, 'mic');
  }

  // Ensure the PROMO SET button exists in both navigations (migration for configs
  // saved before it was (re)introduced). It always sits right after DRINKS, before
  // BIRTHDAY OFFER, and keeps the special gradient highlight handled by the client
  // (`.nav-btn-promo` / `.promo-text` in styles.css + app.js renderNavigation()).
  ensurePromoNav() {
    if (!this.config || !this.config.navigation) return;
    const ensure = (arr, icon) => {
      if (!Array.isArray(arr)) return;
      if (arr.some(b => b.id === 'promo')) return;
      const btn = { id: 'promo', labelKey: 'nav.promo', target: 'promo-modal' };
      if (icon) btn.icon = icon;
      const idx = arr.findIndex(b => b.id === 'drinks');
      arr.splice(idx === -1 ? arr.length : idx + 1, 0, btn);
    };
    ensure(this.config.navigation.horizontal);
    ensure(this.config.navigation.vertical, 'flame');
  }

  // Ensure the empty PROMO SET modal section always exists (migration for configs
  // saved before it was (re)introduced). It is a MODAL section: its content lives
  // inside #promo-modal and is filled manually with images + price tags from the
  // Images tab, exactly like birthday-modal.
  ensurePromoSection() {
    if (!this.config) return;
    if (!Array.isArray(this.config.sections)) this.config.sections = [];
    if (!this.config.sections.some(s => s.id === 'promo-modal')) {
      const idx = this.config.sections.findIndex(s => s.id === 'birthday-modal');
      const section = { id: 'promo-modal', titleKey: 'promo.title', images: [] };
      if (idx === -1) this.config.sections.push(section);
      else this.config.sections.splice(idx, 0, section);
    }
  }

  // "MENU" hero title switch. Defaults to ON for configs saved before it existed,
  // so the title keeps showing until the admin explicitly turns it off.
  // Also migrates the visual style option (gold | neon | editorial | glass).
  ensureMenuTitle() {
    if (!this.config) return;
    if (!this.config.navigation) this.config.navigation = {};
    const VALID_STYLES = ['gold', 'neon', 'editorial', 'glass'];
    const mt = this.config.navigation.menuTitle;
    if (!mt || typeof mt !== 'object') {
      this.config.navigation.menuTitle = { enabled: true, style: 'gold' };
    } else {
      if (typeof mt.enabled !== 'boolean') mt.enabled = true;
      if (!VALID_STYLES.includes(mt.style)) mt.style = 'gold';
    }
  }

  // ============ PAGE (IMAGE) NORMALIZATION ============
  // Every page of a section is guaranteed to be an OBJECT with:
  //   - a stable `id`  -> the price zones (`priceZones` / `prices`) are bound to
  //     the page through this id, never through a filtered array index, so
  //     hiding a page can never shift another page's prices;
  //   - a boolean `hidden` flag (default false) -> the guest visibility switch.
  // Legacy configs may store a page as a plain URL string: it is converted here
  // (src = the string, id derived from the URL) so the rest of the panel only
  // ever deals with objects. Existing `priceZones` / `prices` / `alt` / extra
  // fields are kept untouched.

  /** Stable id for a page that has none yet (legacy string entry). */
  static legacyPageId(src, sectionId = '', index = 0) {
    const base = String(src || '').split('/').pop() || '';
    const slug = base.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase();
    return slug ? `page-${slug}` : `page-${sectionId || 'section'}-${index}`;
  }

  /** Normalize a single page entry to the object format (in place, returns it). */
  normalizePage(page, sectionId, index) {
    if (typeof page === 'string') {
      const src = page.trim();
      return {
        id: AdminPanel.legacyPageId(src, sectionId, index),
        src,
        alt: '',
        prices: [],
        priceZones: [],
        hidden: false
      };
    }
    if (!page || typeof page !== 'object') {
      return { id: AdminPanel.legacyPageId('', sectionId, index), src: '', alt: '', prices: [], priceZones: [], hidden: false };
    }
    if (!page.id) page.id = AdminPanel.legacyPageId(page.src || '', sectionId, index);
    if (!Array.isArray(page.prices)) page.prices = [];
    if (!Array.isArray(page.priceZones)) page.priceZones = [];
    if (typeof page.hidden !== 'boolean') {
      page.hidden = page.hidden === true || page.hidden === 'true' || page.visible === false || page.enabled === false;
    }
    return page;
  }

  /** Normalize every page of every section (called once after loading config). */
  normalizeConfigPages() {
    if (!this.config || !Array.isArray(this.config.sections)) return;
    this.config.sections.forEach(section => {
      if (!Array.isArray(section.images)) section.images = [];
      section.images = section.images.map((page, index) => this.normalizePage(page, section.id, index));
    });
  }

  /** Resolve a page by its id across ALL sections (visibility does not matter). */
  findPage(imageId) {
    for (const section of this.config?.sections || []) {
      const page = (section.images || []).find(p => p && p.id === imageId);
      if (page) return { section, page };
    }
    return null;
  }

  /** Human readable preview URL for a page (supports legacy string entries). */
  static pageSrc(page) {
    if (typeof page === 'string') return page;
    return page?.src || '';
  }

  /** True when the page is switched OFF for guests. */
  static isPageHidden(page) {
    if (!page || typeof page !== 'object') return false;
    return page.hidden === true;
  }

  async loadConfig() {
    try {
      const response = await fetch('/api/admin/config');
      if (!response.ok) throw new Error('Failed to load config');
      this.config = await response.json();
      this.ensureHeroSection();
      this.ensurePromoNav();
      this.ensurePromoSection();
      this.ensureKaraokeNav();
      this.ensureMenuTitle();
      this.normalizeConfigPages();
    } catch (error) {
      console.error('Error loading config:', error);
      this.showToast('Failed to load configuration', 'error');
    }
  }

  async saveConfig() {
    // Prevent recursive saves
    if (this.isSaving) {
      console.warn('Save already in progress, skipping');
      return false;
    }
    this.isSaving = true;
    
    try {
      // Safe stringify with circular reference protection using a regular Set
      const seen = new Set();
      const safeStringify = (obj) => JSON.stringify(obj, (key, value) => {
        if (typeof value === 'object' && value !== null) {
          if (seen.has(value)) return '[Circular]';
          seen.add(value);
        }
        return value;
      });
      
      const response = await fetch('/api/admin/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: safeStringify(this.config)
      });
      if (!response.ok) throw new Error('Failed to save config');
      const result = await response.json();
      this.showToast(`Configuration saved (v${result.version})`, 'success');
      this.dirty = false;
      document.getElementById('btn-save-all').disabled = true;
      document.getElementById('save-indicator')?.classList.add('hidden');
      return true;
    } catch (error) {
      console.error('Error saving config:', error);
      this.showToast('Failed to save configuration', 'error');
      return false;
    } finally {
      this.isSaving = false;
    }
  }

  async saveAll() {
    const btn = document.getElementById('btn-save-all');
    const indicator = document.getElementById('save-indicator');
    btn.disabled = true;
    indicator.classList.remove('hidden', 'saved', 'error');
    indicator.classList.add('saving');
    indicator.textContent = 'Saving...';
    const success = await this.saveConfig();
    btn.disabled = !this.dirty;
    indicator.classList.remove('saving');
    if (success) {
      indicator.classList.add('saved');
      indicator.textContent = 'Saved';
      setTimeout(() => indicator.classList.add('hidden'), 2000);
    } else {
      indicator.classList.add('error');
      indicator.textContent = 'Failed';
    }
  }

  bindEvents() {
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', (e) => this.switchTab(e.target.dataset.tab));
    });

    document.getElementById('save-nav')?.addEventListener('click', () => this.saveConfig());

    // Hero "MENU" title on/off (Navigation tab)
    document.getElementById('toggle-menu-title')?.addEventListener('change', (e) => {
      if (!this.config) return;
      if (!this.config.navigation) this.config.navigation = {};
      if (!this.config.navigation.menuTitle) this.config.navigation.menuTitle = {};
      this.config.navigation.menuTitle.enabled = e.target.checked;
      this.markDirty();
    });

    // Hero "MENU" title visual style (Navigation tab)
    document.getElementById('menu-title-style')?.addEventListener('change', (e) => {
      if (!this.config) return;
      if (!this.config.navigation) this.config.navigation = {};
      if (!this.config.navigation.menuTitle) this.config.navigation.menuTitle = {};
      this.config.navigation.menuTitle.style = e.target.value;
      this.markDirty();
    });

    document.getElementById('btn-upload')?.addEventListener('click', () => {
      document.getElementById('image-upload').click();
    });
    document.getElementById('image-upload')?.addEventListener('change', (e) => {
      if (e.target.files.length) this.handleUpload(e.target.files);
      e.target.value = '';
    });

    const dropZone = document.getElementById('drop-zone');
    dropZone?.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('active'); });
    dropZone?.addEventListener('dragleave', () => dropZone.classList.remove('active'));
    dropZone?.addEventListener('drop', (e) => {
      e.preventDefault(); dropZone.classList.remove('active');
      if (e.dataTransfer.files.length) this.handleUpload(e.dataTransfer.files);
    });

    document.getElementById('close-upload-modal')?.addEventListener('click', () => this.closeUploadModal());
    document.getElementById('cancel-upload-modal')?.addEventListener('click', () => this.closeUploadModal());
    document.getElementById('confirm-upload-modal')?.addEventListener('click', () => this.confirmUpload());
    document.getElementById('upload-modal')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) this.closeUploadModal();
    });

    document.getElementById('confirm-cancel')?.addEventListener('click', () => this.hideConfirm());
    document.getElementById('confirm-ok')?.addEventListener('click', () => {
      if (this.confirmCallback) this.confirmCallback();
      this.hideConfirm();
    });
    // Second (optional) action of the confirm modal: e.g. "Добавить" vs "Заменить"
    // when pasting page markup over a page that already has price zones.
    document.getElementById('confirm-alt')?.addEventListener('click', () => {
      if (this.confirmAltCallback) this.confirmAltCallback();
      this.hideConfirm();
    });

    document.getElementById('confirm-modal')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) this.hideConfirm();
    });
    document.getElementById('price-editor-modal')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) this.closePriceEditor();
    });
    document.getElementById('price-editor-close')?.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      this.closePriceEditor();
    });
    // Close button handled in bindEvents to ensure proper 'this' binding
    document.getElementById('price-editor-save')?.addEventListener('click', () => this.savePrices());
    document.getElementById('mode-place')?.addEventListener('click', () => this.setPriceEditorMode('place'));
    document.getElementById('mode-price')?.addEventListener('click', () => this.setPriceEditorMode('price'));
    // Page markup copy/paste (zones only; no KV save on paste).
    document.getElementById('price-copy-markup')?.addEventListener('click', () => this.copyCurrentPageMarkup());
    document.getElementById('price-paste-markup')?.addEventListener('click', () => this.pastePageMarkup());
    // Multi-selection controls in the header (visible in PLACE and PRICE modes).
    document.getElementById('price-select-all')?.addEventListener('click', () => this.selectAllZones());
    document.getElementById('price-clear-selection')?.addEventListener('click', () => this.clearZoneSelection());
    // Style controls (font size / color / shadow) all live in the right sidebar
    // Price Style panel. They are bound by class (querySelectorAll) on purpose so
    // a missing element can never throw a null error if a control is removed.
    this.bindPriceStyleControls();
    this.bindPriceBulkControls();

    document.addEventListener('click', (e) => {
      const pricesBtn = e.target.closest('.btn-prices');
      if (pricesBtn) { e.stopPropagation(); this.openPriceEditor(pricesBtn.dataset.sectionId, pricesBtn.dataset.imageId); }
      const deletePriceBtn = e.target.closest('.btn-delete-price');
      if (deletePriceBtn) { e.stopPropagation(); this.deletePriceTag(deletePriceBtn.dataset.priceId); }
    });

    document.getElementById('btn-save-all')?.addEventListener('click', () => this.saveAll());
  }

  // Bind font size / color / shadow controls. Bound by class (querySelectorAll) so
  // the absence of any control (e.g. a removed top toolbar) can never throw a null
  // error - only the existing sidebar controls get a listener.
  bindPriceStyleControls() {
    document.querySelectorAll('.js-price-font-size').forEach(el => {
      el.addEventListener('change', (e) => this.updateSelectedZoneStyle('fontSize', e.target.value));
    });
    document.querySelectorAll('.js-price-color').forEach(el => {
      el.addEventListener('input', (e) => this.updateSelectedZoneStyle('color', e.target.value));
    });
    document.querySelectorAll('.js-price-shadow').forEach(el => {
      el.addEventListener('change', (e) => this.updateSelectedZoneStyle('textShadow', e.target.checked));
    });
    document.querySelectorAll('.js-price-bold').forEach(el => {
      el.addEventListener('change', (e) => this.updateSelectedZoneStyle('bold', e.target.checked));
    });
    // Per-zone text style / effect (zone.textStyle). Bound by class so it keeps
    // working if there are several dropdowns; currently it lives only in the
    // right sidebar (#price-style).
    document.querySelectorAll('.js-price-style').forEach(el => {
      el.addEventListener('change', (e) => this.updateSelectedZoneStyle('textStyle', e.target.value));
    });
  }

  // Bind the "apply to all price zones of this page" controls. The color picker is
  // enabled only when its "Цвет текста (всем)" checkbox is ticked, so an uncheck
  // means "do not change the color" rather than "paint everything black".
  bindPriceBulkControls() {
    document.getElementById('price-bulk-apply')?.addEventListener('click', () => this.applyBulkStyleToAllZones());
    document.querySelectorAll('.js-price-bulk-color-enabled').forEach(cb => {
      const colorInputs = () => document.querySelectorAll('.js-price-bulk-color');
      const sync = () => colorInputs().forEach(inp => { inp.disabled = !cb.checked; });
      cb.addEventListener('change', sync);
      sync();
    });
  }


  switchTab(tab) {
    document.querySelectorAll('.tab-btn').forEach(btn => {
      const isActive = btn.dataset.tab === tab;
      btn.classList.toggle('bg-white/10', isActive);
      btn.classList.toggle('text-white/80', isActive);
      btn.classList.toggle('bg-white/5', !isActive);
      btn.classList.toggle('text-white/60', !isActive);
    });
    document.querySelectorAll('.tab-content').forEach(content => {
      content.classList.toggle('active', content.id === `tab-content-${tab}`);
    });
    if (tab === 'images') this.renderImagesTab();
  }

  render() {
    this.renderNavigationTab();
    this.renderImagesTab();
  }

  // ============ NAVIGATION TAB ============
  renderNavigationTab() {
    if (!this.config) return;

    const langFields = (btn) => {
      const labels = btn.labels || {};
      const labelKey = btn.labelKey || `nav.${btn.id}`;
      const roVal = labels.ro || this.locales.ro?.nav?.[btn.id] || '';
      const ruVal = labels.ru || this.locales.ru?.nav?.[btn.id] || '';
      const enVal = labels.en || this.locales.en?.nav?.[btn.id] || '';
      return `
        <div class="space-y-2">
          <label class="text-xs text-white/50 flex items-center gap-1"><span class="w-6 text-xs bg-accent/20 text-accent px-1 py-0.5 rounded">RO</span> Romanian</label>
          <input type="text" class="w-full lang-field bg-white/5 border border-white/10 rounded px-3 py-2 text-white text-sm focus:outline-none focus:border-accent" value="${roVal}" data-field="labels.ro" placeholder="MÂNCARE">
          <label class="text-xs text-white/50 flex items-center gap-1 mt-2"><span class="w-6 text-xs bg-accent/20 text-accent px-1 py-0.5 rounded">RU</span> Russian</label>
          <input type="text" class="w-full lang-field bg-white/5 border border-white/10 rounded px-3 py-2 text-white text-sm focus:outline-none focus:border-accent" value="${ruVal}" data-field="labels.ru" placeholder="ЕДА">
          <label class="text-xs text-white/50 flex items-center gap-1 mt-2"><span class="w-6 text-xs bg-accent/20 text-accent px-1 py-0.5 rounded">EN</span> English</label>
          <input type="text" class="w-full lang-field bg-white/5 border border-white/10 rounded px-3 py-2 text-white text-sm focus:outline-none focus:border-accent" value="${enVal}" data-field="labels.en" placeholder="FOOD">
          <div class="text-xs text-white/40 pt-1 border-t border-white/10">i18n Key: <code class="text-accent">${labelKey}</code> (fallback if labels empty)</div>
        </div>
      `;
    };

    const hContainer = document.getElementById('horizontal-nav-list');
    if (hContainer && this.config.navigation?.horizontal) {
      hContainer.innerHTML = this.config.navigation.horizontal.map((btn, index) => `
        <div class="nav-btn-item bg-white/5 rounded-lg p-4 flex items-start gap-3" data-nav-id="${btn.id}" data-nav-type="horizontal" data-index="${index}">
          <svg class="w-5 h-5 text-white/40 cursor-grab mt-1 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 12h16M4 18h16"/></svg>
          <div class="flex-1 space-y-3">
            <div class="grid grid-cols-1 md:grid-cols-3 gap-4">${langFields(btn)}</div>
            <div><label class="text-xs text-white/50">Target Section ID</label><input type="text" class="w-full bg-white/5 border border-white/10 rounded px-3 py-2 text-white text-sm focus:outline-none focus:border-accent" value="${btn.target}" data-field="target"></div>
            <div><label class="text-xs text-white/50">External Link (opens in a new window)</label><input type="url" class="w-full bg-white/5 border border-white/10 rounded px-3 py-2 text-white text-sm focus:outline-none focus:border-accent" value="${btn.link || ''}" data-field="link" placeholder="https://..."></div>
          </div>
          <span class="text-xs text-white/40 px-2 py-1 bg-white/5 rounded flex-shrink-0">${btn.id.toUpperCase()}</span>
        </div>
      `).join('');
    }

    const vContainer = document.getElementById('vertical-nav-list');
    if (vContainer && this.config.navigation?.vertical) {
      vContainer.innerHTML = this.config.navigation.vertical.map((btn, index) => `
        <div class="nav-btn-item bg-white/5 rounded-lg p-4 flex items-start gap-3" data-nav-id="${btn.id}" data-nav-type="vertical" data-index="${index}">
          <svg class="w-5 h-5 text-white/40 cursor-grab mt-1 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 12h16M4 18h16"/></svg>
          <div class="flex-1 space-y-3">
            <div class="grid grid-cols-1 md:grid-cols-3 gap-4">${langFields(btn)}</div>
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div><label class="text-xs text-white/50">Target Section ID</label><input type="text" class="w-full bg-white/5 border border-white/10 rounded px-3 py-2 text-white text-sm focus:outline-none focus:border-accent" value="${btn.target}" data-field="target"></div>
              <div><label class="text-xs text-white/50">Icon</label><select class="w-full bg-white/5 border border-white/10 rounded px-3 py-2 text-white text-sm focus:outline-none focus:border-accent" data-field="icon"><option value="utensils" ${btn.icon === 'utensils' ? 'selected' : ''}>Utensils (Food)</option><option value="martini" ${btn.icon === 'martini' ? 'selected' : ''}>Martini (Drinks)</option><option value="flame" ${btn.icon === 'flame' ? 'selected' : ''}>Flame (Promo)</option><option value="cake" ${btn.icon === 'cake' ? 'selected' : ''}>Cake (Birthday)</option><option value="mic" ${btn.icon === 'mic' ? 'selected' : ''}>Microphone (Karaoke)</option></select></div>
            </div>
            <div><label class="text-xs text-white/50">External Link (opens in a new window)</label><input type="url" class="w-full bg-white/5 border border-white/10 rounded px-3 py-2 text-white text-sm focus:outline-none focus:border-accent" value="${btn.link || ''}" data-field="link" placeholder="https://..."></div>
          </div>
          <span class="text-xs text-white/40 px-2 py-1 bg-white/5 rounded flex-shrink-0">${btn.id.toUpperCase()}</span>
        </div>
      `).join('');
    }

    document.querySelectorAll('.nav-btn-item input, .nav-btn-item select').forEach(input => {
      input.addEventListener('change', (e) => this.updateNavButton(e));
    });

    // Reflect the saved "MENU" title state in the toggle (defaults to ON).
    const menuTitleToggle = document.getElementById('toggle-menu-title');
    if (menuTitleToggle) {
      menuTitleToggle.checked = this.config.navigation?.menuTitle?.enabled !== false;
    }

    // Reflect the saved "MENU" title style in the select (defaults to "gold").
    const menuTitleStyle = document.getElementById('menu-title-style');
    if (menuTitleStyle) {
      menuTitleStyle.value = this.config.navigation?.menuTitle?.style || 'gold';
    }

    this.initSortableJS(document.getElementById('horizontal-nav-list'), 'horizontal');
    this.initSortableJS(document.getElementById('vertical-nav-list'), 'vertical');
  }

  updateNavButton(e) {
    const item = e.target.closest('.nav-btn-item');
    const navId = item.dataset.navId;
    const navType = item.dataset.navType;
    const field = e.target.dataset.field;
    const value = e.target.type === 'select-one' ? e.target.value : e.target.value;
    const navArray = this.config.navigation[navType];
    const btn = navArray.find(b => b.id === navId);
    if (btn) {
      if (field.startsWith('labels.')) { const lang = field.split('.')[1]; btn.labels = btn.labels || {}; btn.labels[lang] = value; }
      else { btn[field] = value; }
      this.markDirty();
    }
  }

  initSortableJS(container, navType) {
    if (!container || typeof Sortable === 'undefined') return;
    new Sortable(container, {
      animation: 150, handle: '.cursor-grab', ghostClass: 'sortable-ghost', chosenClass: 'sortable-chosen',
      onEnd: (evt) => {
        const navArray = this.config.navigation[navType];
        const [moved] = navArray.splice(evt.oldIndex, 1);
        navArray.splice(evt.newIndex, 0, moved);
        this.markDirty();
        this.renderNavigationTab();
      }
    });
  }

  markDirty() {
    this.dirty = true;
    document.getElementById('btn-save-all').disabled = false;
  }

  // ============ IMAGES TAB ============
  renderImagesTab() {
    if (!this.config) return;
    const container = document.getElementById('images-sections');
    if (!container) return;

    container.innerHTML = this.config.sections.map(section => {
      const isHero = section.id === 'hero-section';
      const isModal = section.id === 'promo-modal' || section.id === 'birthday-modal';
      const badge = isHero
        ? '<span class="text-xs px-2 py-0.5 bg-accent/20 text-accent rounded ml-2">Background</span>'
        : (isModal ? '<span class="text-xs px-2 py-0.5 bg-accent/20 text-accent rounded ml-2">Modal</span>' : '');
      const pages = Array.isArray(section.images) ? section.images : [];
      const hiddenCount = pages.filter(p => AdminPanel.isPageHidden(p)).length;
      // Section-level hint: how many pages are switched off for guests (and
      // whether that means the whole section is invisible to them).
      const hiddenBadge = hiddenCount === 0
        ? ''
        : `<span class="text-xs px-2 py-1 rounded ${hiddenCount === pages.length ? 'bg-amber-500/20 text-amber-300' : 'bg-white/5 text-white/50'}" title="${hiddenCount === pages.length ? 'All pages are hidden: guests do not see this section or its nav button' : 'Pages hidden from guests'}">${hiddenCount === pages.length ? 'all hidden' : `${hiddenCount} hidden`}</span>`;
      return `
        <section class="bg-white/5 rounded-xl p-4">
          <div class="flex items-center justify-between mb-4">
            <h3 class="font-semibold text-lg">${section.titleKey || section.id} ${badge}</h3>
            <div class="flex items-center gap-2">
              <span class="text-xs text-white/40 px-2 py-1 bg-white/5 rounded">${pages.length} images</span>
              ${hiddenBadge}
              ${isHero ? '' : `<button class="btn-clear-section-images p-2 text-white/40 hover:text-red-400 hover:bg-red-500/20 rounded transition-colors bg-white/5 border border-white/10" data-section-id="${section.id}" title="Delete all images in this section (keeps the section)"><svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v12m-6 0h12"/></svg></button>`}
            </div>
          </div>
          <div class="sortable-images grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3" data-section-id="${section.id}">
            ${pages.map((img, index) => {
              const src = AdminPanel.pageSrc(img);
              const alt = img.alt || '';
              const hidden = AdminPanel.isPageHidden(img);
              const zoneCount = (img.priceZones?.length || 0) || (img.prices?.length || 0);
              // A hidden page is only DIMMED (opacity .55) + badged - it stays
              // fully usable: it can be selected, reordered, opened in the price
              // editor and switched back on at any time. `hidden` lives on the
              // page object itself, so its zones are never touched.
              return `
              <div class="image-item bg-white/5 rounded-lg overflow-hidden relative group${hidden ? ' is-hidden' : ''}" data-image-id="${img.id}" data-section-id="${section.id}" data-index="${index}" data-hidden="${hidden ? 'true' : 'false'}">
                <div class="image-item-media aspect-[4/3] overflow-hidden relative"><img src="${src}" alt="${alt}" loading="lazy" class="w-full h-full object-cover transition-transform duration-200 group-hover:scale-105"><div class="drag-handle absolute inset-0 bg-black/30 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity" style="cursor: grab;"><svg class="w-8 h-8 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 12h16M4 18h16"/></svg></div>
                  ${hidden ? `<span class="page-hidden-badge">Скрыто от гостей</span>` : ''}
                </div>
                <div class="p-3"><div class="flex items-center justify-between mb-2"><span class="text-sm font-medium truncate">${alt}</span><span class="text-xs text-white/40 px-2 py-0.5 bg-white/5 rounded">${zoneCount ? `${zoneCount} prices` : img.id}</span></div><div class="flex items-center gap-2"><input type="text" class="flex-1 min-w-0 bg-white/5 border border-white/10 rounded px-2 py-1 text-white text-xs focus:outline-none focus:border-accent" value="${alt}" data-field="alt" data-image-id="${img.id}"><button class="btn-prices p-2 text-white/50 hover:text-accent hover:bg-white/10 rounded transition-colors" data-image-id="${img.id}" data-section-id="${section.id}" title="Manage Prices"><svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0l1-1m-1 1l-1-1"/></svg></button><button class="btn-delete-image p-2 text-white/50 hover:text-red-400 hover:bg-red-500/20 rounded transition-colors" data-image-id="${img.id}" data-section-id="${section.id}" title="Delete"><svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v12m-6 0h12"/></svg></button></div>
                  <!-- Guest visibility switch (deliberately separate from Delete) -->
                  <label class="page-visibility-toggle${hidden ? ' is-off' : ''}" title="Показать / Скрыть для гостей" data-image-id="${img.id}">
                    <input type="checkbox" class="js-page-visibility" data-image-id="${img.id}" data-section-id="${section.id}" ${hidden ? '' : 'checked'} aria-label="Show this page to guests">
                    <span class="page-visibility-track" aria-hidden="true"><span class="page-visibility-knob"></span></span>
                    <span class="page-visibility-label">${hidden ? 'Скрыто для гостей' : 'Показана гостям'}</span>
                  </label>
                </div></div>
            `;
            }).join('')}
          </div>
        </section>
      `;
    }).join('');

    document.querySelectorAll('.btn-delete-image').forEach(btn => {
      btn.addEventListener('click', (e) => { e.stopPropagation(); this.confirmDelete(btn.dataset.sectionId, btn.dataset.imageId); });
    });
    document.querySelectorAll('.btn-clear-section-images').forEach(btn => {
      btn.addEventListener('click', (e) => { e.stopPropagation(); this.confirmClearSectionImages(btn.dataset.sectionId); });
    });
    // Guest visibility toggles. Bound by class so a re-render never leaves a
    // stale listener behind; `change` (not `click`) keeps keyboard/AT working.
    // The label click is stopped so the sortable drag handler never engages.
    document.querySelectorAll('.js-page-visibility').forEach(input => {
      input.addEventListener('change', () => this.setPageVisibility(input.dataset.imageId, input.checked));
      input.closest('.page-visibility-toggle')?.addEventListener('click', (e) => e.stopPropagation());
      input.closest('.page-visibility-toggle')?.addEventListener('pointerdown', (e) => e.stopPropagation());
    });

    document.querySelectorAll('.sortable-images').forEach(container => {
      if (typeof Sortable !== 'undefined') {
        new Sortable(container, {
          animation: 150, group: 'menu-images', ghostClass: 'sortable-ghost',
          // Reordering moves the WHOLE page object (id + priceZones + hidden),
          // so the zones always travel with their own page.
          onEnd: (evt) => {
            const sectionId = evt.target.dataset.sectionId;
            const section = this.config.sections.find(s => s.id === sectionId);
            if (section && evt.from === evt.to) {
              const imageId = evt.item.dataset.imageId;
              const fromIndex = section.images.findIndex(img => img && img.id === imageId);
              if (fromIndex === -1) return;
              const [moved] = section.images.splice(fromIndex, 1);
              // Insert by the new DOM position among the section's cards.
              const targetIndex = Math.max(0, Math.min(evt.newIndex, section.images.length));
              section.images.splice(targetIndex, 0, moved);
              this.markDirty();
            }
          },
          onAdd: (evt) => {
            const fromSectionId = evt.from.dataset.sectionId;
            const toSectionId = evt.to.dataset.sectionId;
            if (fromSectionId === toSectionId) return;
            const fromSection = this.config.sections.find(s => s.id === fromSectionId);
            const toSection = this.config.sections.find(s => s.id === toSectionId);
            if (fromSection && toSection) {
              const movedItem = evt.item.dataset.imageId;
              const itemIndex = fromSection.images.findIndex(img => img && img.id === movedItem);
              if (itemIndex !== -1) {
                const [item] = fromSection.images.splice(itemIndex, 1);
                const targetIndex = Math.max(0, Math.min(evt.newIndex, toSection.images.length));
                toSection.images.splice(targetIndex, 0, item);
                this.markDirty();
              }
            }
          }
        });
      }
    });

    document.querySelectorAll('.image-item input[data-field="alt"]').forEach(input => {
      input.addEventListener('change', (e) => this.updateImageAlt(e.target.dataset.imageId, e.target.value));
    });
  }

  updateImageAlt(imageId, alt) {
    for (const section of this.config.sections) {
      const img = section.images?.find(i => i.id === imageId);
      if (img) { img.alt = alt; this.markDirty(); return; }
    }
  }

  /**
   * Turn the guest visibility of ONE page on/off.
   * `visible === false` -> `hidden: true` (page + its price zones are not
   * rendered for guests), `true` -> `hidden: false`.
   *
   * The flag is written on the page object found by its STABLE id, so:
   *   - the page keeps its place, id, `priceZones` and legacy `prices` - the
   *     price tags stay bound to this exact page and never shift to a neighbour;
   *   - the config array itself is never filtered/re-indexed (filtering happens
   *     only at render time on the client);
   *   - the change is persisted immediately (KV), like the delete action, so a
   *     forgotten "Save" cannot resurrect a page that must stay hidden.
   */
  async setPageVisibility(imageId, visible) {
    const found = this.findPage(imageId);
    if (!found) return;
    const { section, page } = found;
    const nextHidden = visible === false;
    if (page.hidden === nextHidden) return;

    page.hidden = nextHidden;
    // Keep the zone data untouched - only the visibility flag changes.
    if (!Array.isArray(page.prices)) page.prices = [];
    if (!Array.isArray(page.priceZones)) page.priceZones = [];

    // Optimistic UI: dim / undim the card right away (no full re-render, so the
    // scroll position and the sortable state are preserved).
    const card = document.querySelector(`.image-item[data-image-id="${imageId}"]`);
    if (card) {
      card.classList.toggle('is-hidden', nextHidden);
      card.dataset.hidden = nextHidden ? 'true' : 'false';
      const toggle = card.querySelector('.page-visibility-toggle');
      if (toggle) {
        toggle.classList.toggle('is-off', nextHidden);
        const label = toggle.querySelector('.page-visibility-label');
        if (label) label.textContent = nextHidden ? 'Скрыто для гостей' : 'Показана гостям';
      }
      let badge = card.querySelector('.page-hidden-badge');
      if (nextHidden && !badge) {
        badge = document.createElement('span');
        badge.className = 'page-hidden-badge';
        badge.textContent = 'Скрыто от гостей';
        (card.querySelector('.image-item-media') || card).prepend(badge);
      } else if (!nextHidden && badge) {
        badge.remove();
      }
    }

    this.markDirty();
    await this.saveConfig();
    // Re-render so the section header ("N hidden" / "all hidden") stays accurate.
    this.renderImagesTab();
    this.showToast(
      nextHidden
        ? `Page hidden from guests (${section.titleKey || section.id})`
        : `Page shown to guests (${section.titleKey || section.id})`,
      'success'
    );
  }

  // ============ IMAGE UPLOAD ============
  closeUploadModal() {
    document.getElementById('upload-modal').classList.add('hidden');
    document.getElementById('upload-modal').classList.remove('flex');
    const fileInput = document.getElementById('image-upload');
    if (fileInput) { fileInput.value = ''; fileInput.type = 'text'; fileInput.type = 'file'; }
    const confirmBtn = document.getElementById('confirm-upload-modal');
    const cancelBtn = document.getElementById('cancel-upload-modal');
    const selectEl = document.getElementById('upload-section-select');
    if (confirmBtn) { confirmBtn.disabled = false; confirmBtn.textContent = 'Upload'; }
    if (cancelBtn) cancelBtn.disabled = false;
    if (selectEl) selectEl.disabled = false;
    this.pendingUploadFiles = null;
  }

  handleUpload(files) {
    const fileArray = Array.from(files);
    if (!fileArray.length) return;
    this.pendingUploadFiles = fileArray;

    const sectionOptions = this.config.sections.map(s => `<option value="${s.id}">${s.titleKey || s.id}${s.id.includes('modal') ? ' (Modal)' : ''}</option>`).join('');
    document.getElementById('upload-section-select').innerHTML = sectionOptions;

    const previewsContainer = document.getElementById('upload-file-previews');
    previewsContainer.innerHTML = fileArray.map((file, index) => {
      const previewUrl = URL.createObjectURL(file);
      return `<div class="flex items-center gap-3 p-3 bg-white/5 rounded-lg" data-file-index="${index}"><div class="w-12 h-12 bg-white/5 rounded flex-shrink-0 overflow-hidden"><img src="${previewUrl}" alt="${file.name}" class="w-full h-full object-cover"></div><div class="flex-1 min-w-0"><p class="text-sm font-medium truncate">${file.name}</p><p class="text-xs text-white/40">${(file.size / 1024).toFixed(1)} KB</p></div></div>`;
    }).join('');

    document.getElementById('upload-modal').classList.remove('hidden');
    document.getElementById('upload-modal').classList.add('flex');
  }

  async confirmUpload() {
    if (!this.pendingUploadFiles?.length) return;
    const sectionId = document.getElementById('upload-section-select').value;
    const confirmBtn = document.getElementById('confirm-upload-modal');
    const cancelBtn = document.getElementById('cancel-upload-modal');
    const selectEl = document.getElementById('upload-section-select');
    confirmBtn.disabled = true; cancelBtn.disabled = true; selectEl.disabled = true;
    confirmBtn.textContent = 'Uploading...';

    const fileArray = this.pendingUploadFiles;
    let successCount = 0;

    for (const file of fileArray) {
      try {
        const formData = new FormData();
        formData.append('file', file);
        formData.append('sectionId', sectionId);
        const response = await fetch('/api/admin/upload', { method: 'POST', body: formData });
        const result = await response.json();
        if (result.success) {
          successCount++;
          const section = this.config.sections.find(s => s.id === sectionId);
          if (section) {
            // New pages start HIDDEN from guests (hidden: true) so an uploaded
            // image is never exposed until it is switched on in the page card
            // ("Показать / Скрыть для гостей"). It still gets a stable id, so
            // the page stays fully editable (price zones, styles) in /pad.
            const page = this.normalizePage({
              id: `${sectionId}-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
              src: result.url,
              alt: file.name.replace(/\.[^/.]+$/, ''),
              prices: [],
              priceZones: [],
              hidden: true
            }, sectionId, section.images.length);
            section.images.push(page);
            this.markDirty();
          }
        } else throw new Error(result.error || 'Upload failed');
      } catch (error) { console.error('Upload error:', error); }
    }

    this.closeUploadModal();
    this.renderImagesTab();
    this.showToast(`${successCount}/${fileArray.length} image(s) uploaded to ${this.config.sections.find(s => s.id === sectionId)?.titleKey || sectionId} (hidden from guests until switched on)`, successCount > 0 ? 'success' : 'error');
  }

  // ============ IMAGE DELETE ============
  confirmDelete(sectionId, imageId) {
    const section = this.config.sections.find(s => s.id === sectionId);
    const image = section?.images?.find(i => i && i.id === imageId);
    this.showConfirm('Delete Image', `Are you sure you want to delete "${image?.alt || imageId}"?`, async () => {
      const target = this.config.sections.find(s => s.id === sectionId);
      // Only the IMAGE is removed (or the single entry filtered out): the section
      // itself is NEVER dropped from config.sections - when its last image goes,
      // it stays in the list with `images: []` so it can be refilled at any time.
      if (target) {
        target.images = (Array.isArray(target.images) ? target.images : []).filter(i => (i && i.id) !== imageId);
        await this.saveConfig();
        this.renderImagesTab();
        this.showToast('Image deleted', 'success');
      }
    });
  }

  // Clear ALL images of a section but keep the section itself (and its structure,
  // navigation entries and any other section) untouched. Upload stays available
  // right away because the section is only emptied, never removed.
  confirmClearSectionImages(sectionId) {
    const section = this.config.sections.find(s => s.id === sectionId);
    if (!section) return;
    const imageCount = section.images?.length || 0;
    if (imageCount === 0) { this.showToast('Section has no images', 'info'); return; }
    this.showConfirm('Delete All Images', `Delete all ${imageCount} images in "${section?.titleKey || sectionId}"? The section itself will be kept.`, async () => {
      const target = this.config.sections.find(s => s.id === sectionId);
      if (target) {
        // Empty the array but KEEP the section in config.sections (never spliced
        // out), so it keeps its place, navigation entry and upload target.
        target.images = [];
        await this.saveConfig();
        this.renderImagesTab();
        this.showToast(`All ${imageCount} image(s) deleted from ${target.titleKey || sectionId}`, 'success');
      }
    });
  }

  // ============ PRICE EDITOR ============
  openPriceEditor(sectionId, imageId) {
    const section = this.config.sections.find(s => s.id === sectionId);
    const image = section?.images?.find(i => i && i.id === imageId);
    if (!section || !image) return;

    this.currentPriceImage = { sectionId, imageId };
    // Load zones from priceZones (new format) or convert from prices (legacy format)
    if (image.priceZones && image.priceZones.length > 0) {
      this.priceEditorZones = [...image.priceZones];
    } else if (image.prices && image.prices.length > 0) {
      // Convert legacy prices format to priceZones format
      this.priceEditorZones = image.prices.map(p => ({
        id: p.id,
        x_percent: p.x_percent,
        y_percent: p.y_percent,
        w_percent: 8, // default width for point prices
        h_percent: 8, // default height for point prices
        text: p.price
      }));
    } else {
      this.priceEditorZones = [];
    }
    this.priceEditorMode = 'place';
    this.selectedZoneId = null;
    this.selectedZoneIds = new Set();
    this._zoneDragEndedAt = 0;

    const modal = document.getElementById('price-editor-modal');
    const title = document.getElementById('price-editor-title');
    const container = document.getElementById('price-editor-container');

    title.textContent = `Price Editor: ${image.alt}`;
    // A page switched off for guests can still be edited freely - just make it
    // obvious that its prices will not be visible to visitors right now.
    if (AdminPanel.isPageHidden(image)) title.textContent = `Price Editor: ${image.alt} (скрыто от гостей)`;
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    this.setPriceEditorModeUI('place');
    // Start each editing session with neutral "bulk apply" controls (nothing ticked).
    this.resetPriceBulkControls();
    this.updateSelectionCount();

    // The wrapper is sized (in px) to exactly match the image display area, so the
    // overlay (inset:0) covers the image precisely - no letterbox math anywhere.
    container.innerHTML = `
      <div id="price-editor-wrapper">
        <img id="price-editor-image" src="${image.src}" alt="${image.alt}">
        <div id="price-editor-overlay" class="bg-transparent touch-none"></div>
      </div>
    `;

    const img = document.getElementById('price-editor-image');
    const initEditor = () => {
      this.sizePriceEditorWrapper();
      this.renderPriceZoneList();
      this.bindPriceEditorEvents();
      this.renderZoneOverlay();
    };
    // Use addEventListener with { once: true } to prevent double-firing on cached images
    if (img.complete && img.naturalWidth > 0) {
        initEditor();
    } else {
        img.addEventListener('load', initEditor, { once: true });
    }

    // Keep the wrapper matched to the available space on resize/orientation change
    this._editorResizeHandler = () => {
      this.sizePriceEditorWrapper();
      this.renderZoneOverlay();
    };
    window.addEventListener('resize', this._editorResizeHandler);

    // Close on backdrop click only (not on close button or other children)
    modal.onclick = (e) => {
      if (e.target === modal) this.closePriceEditor();
    };

    // Close on Escape key
    this.escapeHandler = (e) => {
      if (e.key === 'Escape') this.closePriceEditor();
    };
    document.addEventListener('keydown', this.escapeHandler);

    this.priceEditorCleanup = () => {
      document.removeEventListener('keydown', this.escapeHandler);
      const modal = document.getElementById('price-editor-modal');
      if (modal) modal.onclick = null;
    };
  }

setPriceEditorMode(mode) {
    this.priceEditorMode = mode;
    this.setPriceEditorModeUI(mode);
    this.bindPriceEditorEvents();
    this.renderPriceZoneList();
    this.renderZoneOverlay();
    
    // Fallback: Ensure escape handler is registered
    if (!this.escapeHandler) {
      this.escapeHandler = (e) => {
        if (e.key === 'Escape') this.closePriceEditor();
      };
      document.addEventListener('keydown', this.escapeHandler);
    }
  }

  setPriceEditorModeUI(mode) {
    const placeBtn = document.getElementById('mode-place');
    const priceBtn = document.getElementById('mode-price');
    const saveBtn = document.getElementById('price-editor-save');
    const hint = document.getElementById('price-hint');
    const sidebar = document.getElementById('price-sidebar');
    
    if (mode === 'place') {
      placeBtn.className = 'mode-btn px-3 py-1.5 text-sm font-medium rounded-md bg-accent text-white';
      priceBtn.className = 'mode-btn px-3 py-1.5 text-sm font-medium rounded-md bg-white/10 text-white/70 hover:bg-white/20';
      saveBtn.textContent = 'Save Zones';
      hint.textContent = 'PRICE PLACE: Drag on image to create zones. Click a zone, then nudge it with the arrow keys.';
      // PLACE mode = only draw/move rectangles: hide ALL style settings
      // (font size / text color / text shadow). Inline display is used because the
      // sidebar has a `lg:block` utility that would otherwise override `hidden`.
      if (sidebar) { sidebar.classList.add('hidden'); sidebar.style.display = 'none'; }
    } else {
      placeBtn.className = 'mode-btn px-3 py-1.5 text-sm font-medium rounded-md bg-white/10 text-white/70 hover:bg-white/20';
      priceBtn.className = 'mode-btn px-3 py-1.5 text-sm font-medium rounded-md bg-accent text-white';
      saveBtn.textContent = 'Save Prices';
      hint.textContent = 'PRICE: Click zone to edit text. Selected zone can be nudged with arrow keys (Shift 1%, Alt resize).';
      // PRICE mode = reveal style settings. Clear the inline override so the
      // sidebar falls back to its classes (`hidden lg:block`).
      if (sidebar) { sidebar.classList.remove('hidden'); sidebar.style.display = ''; }
    }
  }

  /**
   * Bind a document-level keydown listener that nudges the selected price zone
   * with the arrow keys:
   *   - Arrow            -> move by 0.1% (fine, ~1px)
   *   - Shift + Arrow    -> move by 1%   (fast)
   *   - Alt + Arrow      -> resize width/height by 0.1%
   * The handler is a no-op while the user is typing in a form field (input /
   * textarea / select / contenteditable) so it never interferes with editing a
   * price, and it calls preventDefault() only when it actually moves a zone, so
   * the page does not scroll while nudging.
   */
  bindPriceZoneKeyboard() {
    // Avoid stacking duplicate listeners across re-binds.
    if (this._zoneKeyHandler) {
      document.removeEventListener('keydown', this._zoneKeyHandler);
      this._zoneKeyHandler = null;
    }

    this._zoneKeyHandler = (e) => {
      // Only while the price editor is open.
      const modal = document.getElementById('price-editor-modal');
      if (!modal || modal.classList.contains('hidden')) return;
      // Never hijack keys while the caret is in a form field.
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      // Nothing selected -> nothing to nudge.
      if (!this.selectedZoneId) return;

      const ARROWS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
      if (!ARROWS.includes(e.key)) return;

      const step = e.shiftKey ? 1 : 0.1; // Shift = fast (1%), plain = fine (0.1%)
      let dx = 0, dy = 0, dw = 0, dh = 0;

      if (e.altKey) {
        // Alt + Arrow resizes the zone (right/down grow, left/up shrink).
        if (e.key === 'ArrowRight') dw = step;
        else if (e.key === 'ArrowLeft') dw = -step;
        else if (e.key === 'ArrowDown') dh = step;
        else if (e.key === 'ArrowUp') dh = -step;
      } else {
        if (e.key === 'ArrowRight') dx = step;
        else if (e.key === 'ArrowLeft') dx = -step;
        else if (e.key === 'ArrowDown') dy = step;
        else if (e.key === 'ArrowUp') dy = -step;
      }

      // Stop the page from scrolling once we know we will consume the key.
      e.preventDefault();
      if (this.nudgeSelectedZone(dx, dy, dw, dh)) {
        // Keep the multi-selection intact - only refresh the highlight classes.
        this.refreshSelectionUI();
      }
    };

    document.addEventListener('keydown', this._zoneKeyHandler);
  }

  bindPriceEditorEvents() {
    this.unbindPriceEditorEvents();
    // Guard against double initialization - set after unbind
    if (this._priceEditorEventsBound) return;
    this._priceEditorEventsBound = true;
    
    // Register Escape key handler
    this.escapeHandler = (e) => {
      if (e.key === 'Escape') this.closePriceEditor();
    };
    document.addEventListener('keydown', this.escapeHandler);

    // Arrow-key nudging of the selected zone (works in BOTH modes).
    this.bindPriceZoneKeyboard();

    const overlay = document.getElementById('price-editor-overlay');
    if (!overlay) return;

    if (this.priceEditorMode === 'place') {
      // PRICE PLACE MODE: Draw rectangles on overlay
      let isDrawing = false, startX = 0, startY = 0, selectionRect = null;

      const getDrawRect = () => {
        // Overlay (inset:0) == image area, so its viewport rect lets us convert
        // clientX/Y into coordinates relative to the image via subtraction.
        const r = overlay.getBoundingClientRect();
        return {
          left: r.left,
          top: r.top,
          width: r.width,
          height: r.height,
          imageOffsetX: 0,
          imageOffsetY: 0
        };
      };

      const onMouseDown = (e) => {
        const drawRect = getDrawRect();
        if (!drawRect) return;
        const viewportX = e.clientX;
        const viewportY = e.clientY;
        startX = viewportX - drawRect.left;
        startY = viewportY - drawRect.top;
        isDrawing = true;
        
        selectionRect = document.createElement('div');
        selectionRect.className = 'absolute border-2 border-accent bg-accent/10 pointer-events-none';
        selectionRect.style.left = `${drawRect.imageOffsetX}px`;
        selectionRect.style.top = `${drawRect.imageOffsetY}px`;
        selectionRect.style.width = '0px';
        selectionRect.style.height = '0px';
        overlay.appendChild(selectionRect);
        e.preventDefault();
      };

      const onMouseMove = (e) => {
        if (!isDrawing || !selectionRect) return;
        const drawRect = getDrawRect();
        if (!drawRect) return;
        const currentX = e.clientX - drawRect.left;
        const currentY = e.clientY - drawRect.top;
        
        const left = Math.min(startX, currentX);
        const top = Math.min(startY, currentY);
        const width = Math.abs(currentX - startX);
        const height = Math.abs(currentY - startY);
        
        selectionRect.style.left = `${drawRect.imageOffsetX + left}px`;
        selectionRect.style.top = `${drawRect.imageOffsetY + top}px`;
        selectionRect.style.width = `${width}px`;
        selectionRect.style.height = `${height}px`;
      };

      const onMouseUp = (e) => {
        if (!isDrawing || !selectionRect) return;
        // Prevent double execution on same event
        if (this._zoneDrawingCompleted || isDrawing === false) return;
        // Per-event lock (cleared on next tick)
        if (this._zoneDrawLock) return;
        this._zoneDrawLock = true;
        
        isDrawing = false;
        this._zoneDrawingCompleted = true;
        
        const drawRect = getDrawRect();
        if (!drawRect) {
          selectionRect.remove();
          selectionRect = null;
          setTimeout(() => { this._zoneDrawingCompleted = false; this._zoneDrawLock = false; }, 0);
          return;
        }
        const endX = e.clientX - drawRect.left;
        const endY = e.clientY - drawRect.top;
        
        const left = Math.min(startX, endX);
        const top = Math.min(startY, endY);
        const width = Math.abs(endX - startX);
        const height = Math.abs(endY - startY);
        
        if (width > 10 && height > 10) {
          const x_percent = Math.round((left / drawRect.width) * 1000) / 10;
          const y_percent = Math.round((top / drawRect.height) * 1000) / 10;
          const w_percent = Math.round((width / drawRect.width) * 1000) / 10;
          const h_percent = Math.round((height / drawRect.height) * 1000) / 10;

          // Drawing a new zone: addPriceZone() selects it and the previous
          // selection is replaced - it is never cleared in this branch.
          this.addPriceZone(x_percent, y_percent, w_percent, h_percent);
        } else if (!e.shiftKey && !e.ctrlKey && !e.metaKey) {
          // Clean click on the empty sheet (no rectangle drawn, no Shift/Ctrl/Cmd)
          // clears the selection. A drag that drew a zone keeps its selection.
          this.clearZoneSelection();
        }
        
        selectionRect.remove();
        selectionRect = null;
        // DO NOT remove mouseup listener - keep for subsequent zones
        // Clear lock on next tick
        setTimeout(() => { 
          this._zoneDrawingCompleted = false; 
          this._zoneDrawLock = false;
        }, 0);
      };

      overlay.addEventListener('mousedown', onMouseDown);
      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
      
      this.priceEditorCleanup = () => {
        overlay.removeEventListener('mousedown', onMouseDown);
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
        if (selectionRect) selectionRect.remove();
      };
      
    } else {
      // PRICE MODE: Click zone to edit text
      this.makeZonesTextEditableOnly();
      
      // Style controls are bound once in bindPriceStyleControls() (by class), so
      // they are NOT re-bound here - re-binding would stack duplicate listeners.
      
      this.priceEditorCleanup = () => {};
    }
  }

  unbindPriceEditorEvents() {
    if (this.priceEditorCleanup) {
      this.priceEditorCleanup();
      this.priceEditorCleanup = null;
    }
    // Remove the arrow-key nudge listener (if bound).
    if (this._zoneKeyHandler) {
      document.removeEventListener('keydown', this._zoneKeyHandler);
      this._zoneKeyHandler = null;
    }
    // Also clean up any price editor specific event listeners
    const overlay = document.getElementById('price-editor-overlay');
    if (overlay) {
      overlay.replaceWith(overlay.cloneNode(true));
    }
    // Reset the bound flag
    this._priceEditorEventsBound = false;
  }

  addPriceZone(x_percent, y_percent, w_percent, h_percent) {
    const newZone = {
      id: `zone-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      x_percent, y_percent, w_percent, h_percent,
      text: '',
      fontSize: 24,
      color: '#000000',
      textShadow: false,
      bold: true,
      // Per-zone text style / effect. 'flat' = plain solid color that keeps the
      // standard color + shadow (default for old pages). Other values map to
      // the `.price-style-<name>` CSS classes (gold gradients / neon / pulse).
      textStyle: 'flat',
      // No colored fill inside the zone - the admin shows only a thin contour for
      // positioning; the client price tag has no background either.
      backgroundColor: 'transparent'
    };
    this.priceEditorZones.push(newZone);
    // A freshly drawn zone becomes the only selected (and active) zone.
    this.setZoneSelection([newZone.id], newZone.id);
    this.renderPriceZoneList();
    this.renderZoneOverlay();
  }

  // ============ ZONE MULTI-SELECTION ============
  // `selectedZoneIds` (Set) = all highlighted zones (click / Shift+click / "Выбрать
  // все"); `selectedZoneId` = the ACTIVE zone whose style is shown in the sidebar
  // controls and which is moved by the arrow keys. The active zone is always part
  // of `selectedZoneIds` (or null when nothing is selected).

  isZoneSelected(zoneId) {
    return this.selectedZoneIds instanceof Set && this.selectedZoneIds.has(zoneId);
  }

  /** Selected zone ids that still exist in the editor, in list order. */
  getSelectedZoneIds() {
    if (!(this.selectedZoneIds instanceof Set)) this.selectedZoneIds = new Set();
    return this.priceEditorZones
      .filter(z => this.selectedZoneIds.has(z.id))
      .map(z => z.id);
  }

  /** Replace the whole selection. Active zone falls back to the first selected. */
  setZoneSelection(zoneIds, activeZoneId = null) {
    const valid = new Set((this.priceEditorZones || []).map(z => z.id));
    const next = new Set();
    (zoneIds || []).forEach(id => { if (valid.has(id)) next.add(id); });
    this.selectedZoneIds = next;
    let active = activeZoneId && next.has(activeZoneId) ? activeZoneId : null;
    if (!active && next.size > 0) active = next.values().next().value;
    this.selectedZoneId = active;
    this.refreshSelectionUI();
    this.refreshSidebarControls();
    return next;
  }

  /** Shift/Ctrl/Cmd-click toggle: add or remove one zone from the selection. */
  toggleZoneSelection(zoneId) {
    if (!this.priceEditorZones.some(z => z.id === zoneId)) return;
    if (!(this.selectedZoneIds instanceof Set)) this.selectedZoneIds = new Set();
    if (this.selectedZoneIds.has(zoneId)) {
      this.selectedZoneIds.delete(zoneId);
      if (this.selectedZoneId === zoneId) {
        const remaining = this.getSelectedZoneIds();
        this.selectedZoneId = remaining.length ? remaining[remaining.length - 1] : null;
      }
    } else {
      this.selectedZoneIds.add(zoneId);
      this.selectedZoneId = zoneId;
    }
    this.refreshSelectionUI();
    if (this.selectedZoneId) this.refreshSidebarControls();
  }


  selectAllZones() {
    const ids = this.priceEditorZones.map(z => z.id);
    if (ids.length === 0) { this.clearZoneSelection(); return; }
    const active = this.selectedZoneId && ids.includes(this.selectedZoneId) ? this.selectedZoneId : ids[0];
    this.setZoneSelection(ids, active);
  }

  clearZoneSelection() {
    this.selectedZoneIds = new Set();
    this.selectedZoneId = null;
    this.refreshSelectionUI();
  }

  /** Drop ids that no longer exist (after delete / paste / duplicate). */
  pruneZoneSelection() {
    const valid = new Set((this.priceEditorZones || []).map(z => z.id));
    if (!(this.selectedZoneIds instanceof Set)) this.selectedZoneIds = new Set();
    [...this.selectedZoneIds].forEach(id => { if (!valid.has(id)) this.selectedZoneIds.delete(id); });
    if (this.selectedZoneId && !valid.has(this.selectedZoneId)) this.selectedZoneId = null;
    if (!this.selectedZoneId) {
      // E.g. the active zone was just deleted: fall back to another selected one.
      const remaining = this.getSelectedZoneIds();
      this.selectedZoneId = remaining.length ? remaining[remaining.length - 1] : null;
    }
    this.refreshSelectionUI();
  }

  /** Paint highlight classes on sheet zones + list items and refresh the counter. */
  refreshSelectionUI() {
    const selected = this.selectedZoneIds instanceof Set ? this.selectedZoneIds : new Set();
    const paint = (el) => {
      const id = el.dataset.zoneId;
      const isSel = selected.has(id);
      el.classList.toggle('ring-2', isSel);
      el.classList.toggle('ring-accent', isSel);
      el.classList.toggle('zone-selected', isSel);
      el.classList.toggle('zone-active', isSel && id === this.selectedZoneId);
    };
    document.querySelectorAll('.price-zone').forEach(paint);
    document.querySelectorAll('.price-zone-item').forEach(paint);
    this.updateSelectionCount();
  }

  /** «Выбрано: N / M» badge in the price editor header. */
  updateSelectionCount() {
    const el = document.getElementById('price-selection-count');
    if (!el) return;
    const zones = Array.isArray(this.priceEditorZones) ? this.priceEditorZones : [];
    const selectedCount = this.getSelectedZoneIds().length;
    el.textContent = `Выбрано: ${selectedCount} / ${zones.length}`;
  }

  /** Reflect the ACTIVE zone's style in the sidebar controls. */
  refreshSidebarControls() {
    const zone = this.priceEditorZones.find(z => z.id === this.selectedZoneId);
    if (!zone) return;
    const sizeValue = String(zone.fontSize || 24);
    document.querySelectorAll('.js-price-font-size').forEach(el => {
      if ([...el.options].some(o => o.value === sizeValue)) el.value = sizeValue;
    });
    document.querySelectorAll('.js-price-color').forEach(el => { el.value = zone.color || '#000000'; });
    document.querySelectorAll('.js-price-shadow').forEach(el => { el.checked = !!zone.textShadow; });
    document.querySelectorAll('.js-price-bold').forEach(el => { el.checked = zone.bold !== false; });
    // Reflect the per-zone text style / effect in the sidebar dropdown.
    const styleValue = zone.textStyle || 'flat';
    document.querySelectorAll('.js-price-style').forEach(el => {
      if ([...el.options].some(o => o.value === styleValue)) el.value = styleValue;
    });
  }


  /**
   * Select a zone. Without `additive` the selection collapses to this single zone
   * (plain click); with `additive` (Shift/Ctrl/Cmd-click) the zone is toggled in
   * the multi-selection.
   */
  selectZone(zoneId, { additive = false } = {}) {
    if (!zoneId) return;
    if (additive) { this.toggleZoneSelection(zoneId); return; }
    if (!this.priceEditorZones.some(z => z.id === zoneId)) return;
    this.selectedZoneIds = new Set([zoneId]);
    this.selectedZoneId = zoneId;
    this.refreshSelectionUI();
    this.refreshSidebarControls();
  }

  updateSelectedZoneStyle(property, value) {
    if (!this.selectedZoneId) return;
    const zone = this.priceEditorZones.find(z => z.id === this.selectedZoneId);
    if (zone) {
      zone[property] = value;
      this.renderZoneOverlay();
      this.renderPriceZoneList();
    }
  }

  /**
   * Nudge / resize the currently selected price zone with the keyboard.
   * dx / dy move the zone (in percent), dw / dh resize it (in percent).
   * Coordinates are clamped so the zone always stays fully inside the image
   * (x: 0..100-w, y: 0..100-h) and rounded to 2 decimals to avoid float noise
   * like 12.30000000001. The overlay + list are re-rendered and the config is
   * marked dirty so the new position can be persisted with Save.
   *
   * @returns {boolean} true if a zone was actually changed.
   */
  nudgeSelectedZone(dx = 0, dy = 0, dw = 0, dh = 0) {
    if (!this.selectedZoneId) return false;
    const zone = this.priceEditorZones.find(z => z.id === this.selectedZoneId);
    if (!zone) return false;

    const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
    const clamp = (v, min, max) => Math.min(Math.max(v, min), max);

    // Resize first so the movement clamp below accounts for the new size.
    if (dw || dh) {
      zone.w_percent = round2(clamp((Number(zone.w_percent) || 0) + dw, 0.1, 100));
      zone.h_percent = round2(clamp((Number(zone.h_percent) || 0) + dh, 0.1, 100));
    }

    const w = Number(zone.w_percent) || 0;
    const h = Number(zone.h_percent) || 0;

    // Multi-selection: a pure MOVE (no Alt-resize) shifts EVERY selected zone
    // by the same clamped delta, so relative offsets are preserved and no zone
    // leaves the sheet. Resize stays single-zone (active zone only).
    const selectedIds = this.getSelectedZoneIds();
    const isGroupMove = !dw && !dh && (dx || dy) && selectedIds.length > 1 && selectedIds.includes(zone.id);
    if (isGroupMove) {
      const groupZones = selectedIds
        .map(id => this.priceEditorZones.find(z => z.id === id))
        .filter(Boolean);
      if (groupZones.length > 1) {
        let minX = Infinity, maxRight = -Infinity, minY = Infinity, maxBottom = -Infinity;
        groupZones.forEach(z => {
          const zx = Number(z.x_percent) || 0;
          const zy = Number(z.y_percent) || 0;
          const zw = Number(z.w_percent) || 0;
          const zh = Number(z.h_percent) || 0;
          minX = Math.min(minX, zx);
          maxRight = Math.max(maxRight, zx + zw);
          minY = Math.min(minY, zy);
          maxBottom = Math.max(maxBottom, zy + zh);
        });

        // One shared delta clamped so the whole group stays inside 0..100.
        const groupDx = clamp(dx, -minX, Math.max(-minX, 100 - maxRight));
        const groupDy = clamp(dy, -minY, Math.max(-minY, 100 - maxBottom));
        if (!groupDx && !groupDy) return false;

        let changed = false;
        groupZones.forEach(z => {
          const zw = Number(z.w_percent) || 0;
          const zh = Number(z.h_percent) || 0;
          const oldX = z.x_percent;
          const oldY = z.y_percent;
          const nx = round2(clamp((Number(oldX) || 0) + groupDx, 0, Math.max(0, 100 - zw)));
          const ny = round2(clamp((Number(oldY) || 0) + groupDy, 0, Math.max(0, 100 - zh)));
          if (nx !== oldX || ny !== oldY) changed = true;
          z.x_percent = nx;
          z.y_percent = ny;
        });
        if (!changed) return false;

        // Selection (selectedZoneIds + active selectedZoneId) is untouched.
        this.syncCurrentImageZones();
        this.markDirty();
        this.renderZoneOverlay();
        this.renderPriceZoneList();
        return true;
      }
    }

    const x = round2(clamp((Number(zone.x_percent) || 0) + dx, 0, Math.max(0, 100 - w)));
    const y = round2(clamp((Number(zone.y_percent) || 0) + dy, 0, Math.max(0, 100 - h)));

    if (x === zone.x_percent && y === zone.y_percent && !dw && !dh) return false;

    zone.x_percent = x;
    zone.y_percent = y;

    this.syncCurrentImageZones();
    this.markDirty();
    this.renderZoneOverlay();
    this.renderPriceZoneList();
    return true;
  }

  renderPriceZoneList() {
    const list = document.getElementById('price-list');
    if (!list) return;

    list.innerHTML = this.priceEditorZones.map((zone, index) => `
      <div class="price-zone-item bg-white/5 rounded-lg p-3 ${this.isZoneSelected(zone.id) ? 'ring-2 ring-accent zone-selected' : ''}${this.isZoneSelected(zone.id) && this.selectedZoneId === zone.id ? ' zone-active' : ''}" data-zone-id="${zone.id}">
        <div class="flex items-center gap-2 mb-2">
          <span class="text-xs text-white/50">#${index + 1}</span>
          <span class="flex-1 bg-white/5 border border-white/10 rounded px-2 py-1 text-white text-xs font-bold">${zone.text || '—'}</span>
          <button class="btn-duplicate-zone p-1.5 text-white/50 hover:text-accent hover:bg-white/10 rounded transition-colors" data-zone-id="${zone.id}" title="Duplicate">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V5a2 2 0 012-2h9a2 2 0 012 2v9a2 2 0 01-2 2h-2M5 8h9a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2v-9a2 2 0 012-2z"/></svg>
          </button>
          <button class="btn-delete-zone p-1.5 text-white/50 hover:text-red-400 hover:bg-red-500/20 rounded transition-colors" data-zone-id="${zone.id}" title="Delete">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg>
          </button>
        </div>
        <div class="text-xs text-white/40 flex gap-4">
          <span>X: ${zone.x_percent}% Y: ${zone.y_percent}%</span>
          <span>W: ${zone.w_percent}% H: ${zone.h_percent}%</span>
          ${zone.textStyle && zone.textStyle !== 'flat'
            ? `<span class="text-gold" style="color:#ffd700">${zone.textStyle}</span>`
            : '<span>flat</span>'}
        </div>
      </div>
    `).join('');

    document.querySelectorAll('.btn-delete-zone').forEach(btn => {
      btn.addEventListener('click', (e) => { e.stopPropagation(); this.deletePriceZone(btn.dataset.zoneId); });
    });

    document.querySelectorAll('.btn-duplicate-zone').forEach(btn => {
      btn.addEventListener('click', (e) => { e.stopPropagation(); this.duplicatePriceZone(btn.dataset.zoneId); });
    });

    document.querySelectorAll('.price-zone-item').forEach(item => {
      item.addEventListener('click', (e) => {
        if (!e.target.closest('button')) {
          this.selectZone(item.dataset.zoneId, { additive: e.shiftKey || e.ctrlKey || e.metaKey });
        }
      });
    });
    this.refreshSelectionUI();
  }

  renderZoneOverlay() {
    const overlay = document.getElementById('price-editor-overlay');
    if (!overlay) return;

    // Zones are positioned with plain CSS percentages relative to the overlay,
    // which exactly matches the image area (inset:0). No px conversion needed.
    overlay.innerHTML = this.priceEditorZones.map(zone => {
      const fontSize = zone.fontSize || 24;
      // Same fluid formula as the client: px -> cqw relative to the container
      // (== image width), so admin preview matches the visitor 1:1.
      const cqw = AdminPanel.fontSizeToCqw(fontSize);
      const fontFamily = zone.fontFamily || 'inherit';
      const color = zone.color || '#000000';
      const textShadow = zone.textShadow ? '0 0 4px rgba(0,0,0,0.8)' : 'none';
      // BOLD = 900 (heavier than the old 800) to match the client .price-tag rule.
      const fontWeight = zone.bold === false ? 400 : 900;
      // Per-zone text style / effect: the `price-style-<name>` CSS class fully
      // owns color + text-shadow (and any animation) for non-'flat' styles. For
      // those we must OMIT the inline color/text-shadow, or the inline props
      // would override the class (inline wins over any CSS rule).
      // `champagne-3d` was removed from the project - any leftover value in old
      // data is treated as 'flat' so it safely renders as a plain solid color.
      const rawTextStyle = (zone.textStyle && zone.textStyle !== 'flat') ? zone.textStyle : null;
      const textStyle = (rawTextStyle === 'champagne-3d') ? null : rawTextStyle;
      const styleClass = textStyle ? ` price-style-${textStyle}` : '';
      const inlineColor = textStyle ? '' : ` color: ${color};`;
      const inlineShadow = textStyle ? '' : ` text-shadow: ${textShadow};`;
      const isSelected = this.isZoneSelected(zone.id);
      const isActive = isSelected && this.selectedZoneId === zone.id;
      
      return `
        <div class="price-zone absolute ${isSelected ? 'ring-2 ring-accent zone-selected' : ''}${isActive ? ' zone-active' : ''}" 
             style="left: ${zone.x_percent}%; top: ${zone.y_percent}%; width: ${zone.w_percent}%; height: ${zone.h_percent}%;"
             data-zone-id="${zone.id}">
          <!-- Zone contour only: transparent fill, thin dashed border for positioning -->
          <div class="absolute inset-0 border border-dashed border-accent/70 pointer-events-none" style="background: transparent !important;"></div>
          <!-- Text content - editable on click in PRICE mode -->
          <div class="zone-content absolute inset-0 flex items-center justify-center${styleClass}" 
               data-text-style="${textStyle || ''}"
               style="font-size: clamp(8px, ${cqw}cqw, 96px); font-family: ${fontFamily}; font-weight: ${fontWeight};${inlineColor}${inlineShadow} pointer-events:none;">
            ${zone.text || '—'}
          </div>
          ${this.priceEditorMode === 'place' ? `
          <!-- Duplicate button OUTSIDE mask - top-left corner -->
          <button class="btn-duplicate-zone-on-overlay absolute -top-3 -left-3 w-6 h-6 bg-accent/90 hover:bg-accent text-white rounded-full flex items-center justify-center shadow-lg transition-opacity opacity-70 hover:opacity-100 focus:opacity-100" 
                  data-zone-id="${zone.id}" title="Duplicate zone" style="z-index: 30;">
            <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V5a2 2 0 012-2h9a2 2 0 012 2v9a2 2 0 01-2 2h-2M5 8h9a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2v-9a2 2 0 012-2z"/></svg>
          </button>
          <!-- Delete button (X) OUTSIDE mask - top-right corner -->
          <button class="btn-delete-zone-on-overlay absolute -top-3 -right-3 w-6 h-6 bg-red-600/90 hover:bg-red-500 text-white rounded-full flex items-center justify-center text-xs font-bold shadow-lg transition-opacity opacity-70 hover:opacity-100 focus:opacity-100" 
                  data-zone-id="${zone.id}" title="Delete zone" style="z-index: 20;">
            ×
          </button>
          <!-- Resize handle -->
          <div class="zone-resize-handle absolute bottom-0 right-0 w-4 h-4 bg-accent cursor-se-resize"></div>
          ` : ''}
        </div>
      `;
    }).join('');

    // Live shimmer / pulse / neon effects run via the Web Animations API so the
    // admin preview matches the visitor (CSS @keyframes break on container-type
    // elements in Chrome).
    overlay.querySelectorAll('.zone-content').forEach(el => {
      applyPriceAnimation(el, el.dataset.textStyle || '');
    });

    if (this.priceEditorMode === 'place') {
      // Bind the zone delete (x) button BEFORE drag/resize so pressing it always
      // removes the zone. pointerdown (fires before mousedown) + click, both with
      // stopPropagation/preventDefault so the zone's drag logic never starts and the
      // click is not swallowed when the overlay is re-rendered during mouseup.
      overlay.querySelectorAll('.btn-delete-zone-on-overlay').forEach(btn => {
        const onDelete = (e) => {
          e.preventDefault();
          e.stopPropagation();
          const zoneId = btn.dataset.zoneId;
          if (!zoneId) return;
          btn.dataset.zoneId = ''; // guard against double fire (pointerdown + click)
          this.deletePriceZone(zoneId);
        };
        btn.addEventListener('pointerdown', onDelete);
        btn.addEventListener('click', onDelete);
      });

      // Bind the zone duplicate button with the same guard pattern as delete:
      // pointerdown + click with stopPropagation/preventDefault so the zone's drag
      // logic never starts and the click survives an overlay re-render.
      overlay.querySelectorAll('.btn-duplicate-zone-on-overlay').forEach(btn => {
        const onDuplicate = (e) => {
          e.preventDefault();
          e.stopPropagation();
          const zoneId = btn.dataset.zoneId;
          if (!zoneId) return;
          btn.dataset.zoneId = ''; // guard against double fire (pointerdown + click)
          this.duplicatePriceZone(zoneId);
        };
        btn.addEventListener('pointerdown', onDuplicate);
        btn.addEventListener('click', onDuplicate);
      });
      this.makeZonesDraggableAndResizable();
    } else {
      // PRICE mode: only enable text editing via click, no dragging/resizing
      this.makeZonesTextEditableOnly();
    }

    // Selection highlight + counters always reflect the freshly rendered DOM.
    this.refreshSelectionUI();
    // Keep the bulk panel's "Ценников: N" counter in sync with the zone list.
    this.updatePriceBulkCount();
  }

  makeZonesDraggableAndResizable() {
    const overlay = document.getElementById('price-editor-overlay');
    if (!overlay) return;
    // Overlay (inset:0) exactly matches the image area, so its rect IS the image rect.
    // Zones are positioned in % of the overlay, so px <-> % uses this single rect.
    // The rect is (re)read on mousedown/mousemove - never cached at bind time.
    const round1 = (v) => Math.round(v * 10) / 10;

    overlay.querySelectorAll('.price-zone').forEach(zone => {
      let isDragging = false, isResizing = false, isGroupDrag = false;
      let startX = 0, startY = 0, startLeft = 0, startTop = 0, startWidth = 0, startHeight = 0;
      let startXPercent = 0, startYPercent = 0;
      let rect = null;
      let groupEntries = [];

      // Shared delta (px) for a GROUP drag, clamped ONCE so every zone of the
      // group stays fully inside the sheet and the relative offsets inside the
      // group never change (single shared delta for all members).
      const clampGroupDelta = (dx, dy, list = groupEntries) => {
        let minDX = -Infinity, maxDX = Infinity, minDY = -Infinity, maxDY = Infinity;
        list.forEach(en => {
          minDX = Math.max(minDX, -en.startLeft);
          maxDX = Math.min(maxDX, rect.width - en.startRight);
          minDY = Math.max(minDY, -en.startTop);
          maxDY = Math.min(maxDY, rect.height - en.startBottom);
        });
        return {
          dx: Math.max(minDX, Math.min(maxDX, dx)),
          dy: Math.max(minDY, Math.min(maxDY, dy))
        };
      };

      const onMouseMove = (e) => {
        if (!isDragging && !isResizing) return;
        if (!rect || !rect.width || !rect.height) return;
        // Delta is ALWAYS measured from the mousedown origin (never incremental)
        // so nothing accumulates / drifts during a long drag.
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;

        if (isDragging) {
          if (isGroupDrag && groupEntries.length > 1) {
            const d = clampGroupDelta(dx, dy);
            groupEntries.forEach(en => {
              en.el.style.left = `${en.startLeft + d.dx}px`;
              en.el.style.top = `${en.startTop + d.dy}px`;
            });
          } else {
            const newLeft = Math.max(0, Math.min(rect.width - startWidth, startLeft + dx));
            const newTop = Math.max(0, Math.min(rect.height - startHeight, startTop + dy));
            zone.style.left = `${newLeft}px`; zone.style.top = `${newTop}px`;
          }
        } else if (isResizing) {
          const newWidth = Math.max(30, Math.min(rect.width - startLeft, startWidth + dx));
          const newHeight = Math.max(30, Math.min(rect.height - startTop, startHeight + dy));
          zone.style.width = `${newWidth}px`; zone.style.height = `${newHeight}px`;
        }
      };

      const onMouseUp = (e) => {
        if (!isDragging && !isResizing) return;
        const wasDragging = isDragging, wasResizing = isResizing, wasGroup = isGroupDrag;
        const finalDx = e.clientX - startX;
        const finalDy = e.clientY - startY;
        const entries = groupEntries;
        isDragging = false; isResizing = false; isGroupDrag = false;
        zone.classList.remove('dragging');
        entries.forEach(en => en.el.classList.remove('dragging'));
        groupEntries = [];
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
        if (!rect) rect = overlay.getBoundingClientRect();

        // A press without movement is a plain click: do NOT re-render, so the
        // `click` listener selects / Shift-toggles the zone normally.
        if (wasDragging && Math.abs(finalDx) < 1 && Math.abs(finalDy) < 1) return;

        if (wasDragging && rect.width && rect.height) {
          // The trailing synthetic `click` after a real drag must not collapse a
          // group selection back to the one zone under the cursor.
          this._zoneDragEndedAt = (typeof performance !== 'undefined' ? performance.now() : Date.now());

          const isGroup = wasGroup && entries.length > 1;
          const d = isGroup
            ? clampGroupDelta(finalDx, finalDy, entries)
            : {
                dx: Math.max(-startLeft, Math.min(rect.width - startWidth - startLeft, finalDx)),
                dy: Math.max(-startTop, Math.min(rect.height - startHeight - startTop, finalDy))
              };
          const dxPercent = d.dx / rect.width * 100;
          const dyPercent = d.dy / rect.height * 100;

          // Each zone starts from its OWN frozen mousedown percentages and gets
          // the SAME shared delta, rounded exactly once here -> group offsets
          // stay identical and no rounding drift accumulates.
          const targets = isGroup
            ? entries.map(en => ({
                id: en.id,
                x: round1(en.startXPercent + dxPercent),
                y: round1(en.startYPercent + dyPercent)
              }))
            : [{
                id: zone.dataset.zoneId,
                x: round1(startXPercent + dxPercent),
                y: round1(startYPercent + dyPercent)
              }];
          targets.forEach(t => {
            const zd = this.priceEditorZones.find(z => z.id === t.id);
            if (zd) { zd.x_percent = t.x; zd.y_percent = t.y; }
          });

          this.markDirty();
          this.syncCurrentImageZones();
          this.renderPriceZoneList();
          // Re-render so zones snap back to their percentage positions. The
          // selection (selectedZoneIds) is untouched -> the group stays selected.
          this.renderZoneOverlay();
          return;
        }

        // Single-zone RESIZE (unchanged): final px rect -> %.
        const zr = zone.getBoundingClientRect();
        const zoneData = this.priceEditorZones.find(z => z.id === zone.dataset.zoneId);
        if (zoneData && rect.width && rect.height) {
          zoneData.x_percent = Math.round((zr.left - rect.left) / rect.width * 1000) / 10;
          zoneData.y_percent = Math.round((zr.top - rect.top) / rect.height * 1000) / 10;
          zoneData.w_percent = Math.round(zr.width / rect.width * 1000) / 10;
          zoneData.h_percent = Math.round(zr.height / rect.height * 1000) / 10;
          if (wasResizing) {
            this.markDirty();
            this.syncCurrentImageZones();
          }
          this.renderPriceZoneList();
          this.renderZoneOverlay();
        }
      };

      const onMouseDown = (e) => {
        // Never start drag/resize when the press is on the delete (x) or duplicate
        // button: those buttons have their own pointerdown handlers.
        if (e.target.closest('.btn-delete-zone-on-overlay, .btn-duplicate-zone-on-overlay')) {
          e.stopPropagation();
          return;
        }
        // Shift / Ctrl / Cmd = multi-selection toggle only (done by `click`):
        // no drag/resize starts from a modified press.
        if (e.shiftKey || e.ctrlKey || e.metaKey) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        rect = overlay.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const handle = zone.querySelector('.zone-resize-handle');
        isResizing = e.target === handle;
        isDragging = !isResizing;
        startX = e.clientX; startY = e.clientY;
        const zr = zone.getBoundingClientRect();
        startLeft = zr.left - rect.left;
        startTop = zr.top - rect.top;
        startWidth = zr.width; startHeight = zr.height;

        const zoneId = zone.dataset.zoneId;
        const zoneData = this.priceEditorZones.find(z => z.id === zoneId);
        startXPercent = Number(zoneData && zoneData.x_percent) || 0;
        startYPercent = Number(zoneData && zoneData.y_percent) || 0;

        isGroupDrag = false;
        groupEntries = [];
        if (isDragging) {
          if (this.isZoneSelected(zoneId)) {
            const selectedIds = this.getSelectedZoneIds();
            if (selectedIds.length > 1) {
              // Pressed zone is part of a multi-selection -> drag the whole group.
              const elById = new Map();
              overlay.querySelectorAll('.price-zone').forEach(el => elById.set(el.dataset.zoneId, el));
              selectedIds.forEach(id => {
                const el = elById.get(id);
                const zd = this.priceEditorZones.find(z => z.id === id);
                if (!el || !zd) return;
                const er = el.getBoundingClientRect();
                el.classList.add('dragging');
                groupEntries.push({
                  id,
                  el,
                  startLeft: er.left - rect.left,
                  startTop: er.top - rect.top,
                  startRight: er.right - rect.left,
                  startBottom: er.bottom - rect.top,
                  startXPercent: Number(zd.x_percent) || 0,
                  startYPercent: Number(zd.y_percent) || 0
                });
              });
              isGroupDrag = groupEntries.length > 1;
            }
          } else {
            // Plain press on an unselected zone collapses the selection to it;
            // the normal single-zone drag then continues. Resize keeps selection.
            this.selectZone(zoneId);
          }
        }
        zone.classList.add('dragging');
        // Attach global listeners ONLY when dragging starts
        document.addEventListener('mousemove', onMouseMove);
        document.addEventListener('mouseup', onMouseUp);
        e.preventDefault(); e.stopPropagation();
      };

      zone.addEventListener('mousedown', onMouseDown);
      zone.addEventListener('click', (e) => {
        e.stopPropagation();
        // Ignore the synthetic click that follows the end of a real drag.
        const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
        if (this._zoneDragEndedAt && (now - this._zoneDragEndedAt) < 200) return;
        if (!isDragging && !isResizing) {
          this.selectZone(zone.dataset.zoneId, { additive: e.shiftKey || e.ctrlKey || e.metaKey });
        }
      });
      // Double-click to edit text in PRICE mode
      zone.addEventListener('dblclick', (e) => {
        if (this.priceEditorMode === 'price' && !isDragging && !isResizing) {
          this.editZoneText(zone.dataset.zoneId, zone);
        }
        e.stopPropagation();
      });
    });
  }

  // Size the wrapper so it matches the image display area exactly (no letterboxing).
  // The image then fills the wrapper 100% and the overlay (inset:0) covers it precisely.
  sizePriceEditorWrapper() {
    const wrapper = document.getElementById('price-editor-wrapper');
    const img = document.getElementById('price-editor-image');
    const container = document.getElementById('price-editor-container');
    if (!wrapper || !img || !container) return;
    if (!img.naturalWidth || !img.naturalHeight) return;

    // Available space: container width, and at most 70% of viewport height
    const maxW = container.clientWidth || window.innerWidth;
    const maxH = Math.max(200, Math.min(container.clientHeight || (window.innerHeight * 0.7), window.innerHeight * 0.7));
    const aspect = img.naturalWidth / img.naturalHeight;

    let w, h;
    if (maxW / maxH > aspect) {
      // Available box is wider than the image -> fit to height
      h = maxH;
      w = maxH * aspect;
    } else {
      // Available box is taller than the image -> fit to width
      w = maxW;
      h = maxW / aspect;
    }

    wrapper.style.width = `${Math.round(w)}px`;
    wrapper.style.height = `${Math.round(h)}px`;
  }

  // The overlay (inset:0) now matches the image display area exactly, so its
  // bounding rect IS the image rect. Kept for backward compatibility.
  getImageDisplayRect(overlay) {
    const rect = overlay.getBoundingClientRect();
    return {
      left: 0,
      top: 0,
      width: rect.width,
      height: rect.height
    };
  }

  makeZonesTextEditableOnly() {
    const overlay = document.getElementById('price-editor-overlay');
    if (!overlay) return;

    overlay.querySelectorAll('.price-zone').forEach(zone => {
      // Click to select zone
      zone.addEventListener('click', (e) => {
        if (this.priceEditorMode === 'price') {
          e.stopPropagation();
          this.selectZone(zone.dataset.zoneId, { additive: e.shiftKey || e.ctrlKey || e.metaKey });
        }
      });
      // Double-click to edit text in PRICE mode
      zone.addEventListener('dblclick', (e) => {
        if (this.priceEditorMode === 'price') {
          e.stopPropagation();
          this.editZoneText(zone.dataset.zoneId, zone);
        }
      });
    });
  }

  editZoneText(zoneId, zoneEl) {
    const zone = this.priceEditorZones.find(z => z.id === zoneId);
    if (!zone) return;

    const contentEl = zoneEl.querySelector('.zone-content');
    if (!contentEl) return;

    const currentText = zone.text || '';
    
    // Replace content with input field
    contentEl.innerHTML = `
      <input type="text" class="zone-text-edit w-full px-2 py-1 bg-white/10 border border-accent/50 rounded text-black text-center text-sm focus:outline-none focus:border-accent" value="${currentText}" style="font-size: 20px; font-weight: ${zone.bold === false ? 400 : 900}; color: #000000;">
    `;

    const input = contentEl.querySelector('.zone-text-edit');
    input.focus();
    input.select();

    const finishEdit = () => {
      const newText = input.value.trim();
      if (newText !== currentText) {
        zone.text = newText;
        this.renderZoneOverlay();
        this.renderPriceZoneList();
      } else {
        this.renderZoneOverlay();
      }
    };

    input.addEventListener('blur', finishEdit);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        finishEdit();
      } else if (e.key === 'Escape') {
        this.renderZoneOverlay();
      }
    });
  }

  deletePriceZone(zoneId) {
    this.priceEditorZones = this.priceEditorZones.filter(z => z.id !== zoneId);
    if (this.selectedZoneIds instanceof Set) this.selectedZoneIds.delete(zoneId);
    if (this.selectedZoneId === zoneId) this.selectedZoneId = null;
    // Drops stale ids and falls back to another selected zone as the active one;
    // refreshSelectionUI() inside also updates the "Выбрано: N / M" counter.
    this.pruneZoneSelection();
    this.renderPriceZoneList();
    this.renderZoneOverlay();
  }

  /**
   * Duplicate a price zone: an exact copy (same size / x / font / color / styles)
   * with a brand new unique id, nudged slightly downward so it doesn't sit exactly
   * on top of the original. If the original already touches the bottom edge, the
   * copy is nudged a bit upward / sideways instead so it never fully covers it.
   * The new zone becomes the selected zone and the config is marked dirty so it
   * can be persisted with the Save button.
   */
  duplicatePriceZone(zoneId) {
    const src = this.priceEditorZones.find(z => z.id === zoneId);
    if (!src) return;

    const clamp = (v, min, max) => Math.min(Math.max(Number(v) || 0, min), max);
    const w = clamp(src.w_percent, 0, 100);
    const h = clamp(src.h_percent, 0, 100);
    const x = clamp(src.x_percent, 0, 100 - w);
    const y = clamp(src.y_percent, 0, 100 - h);

    // Shift down by the zone height plus a small gap, clamped inside the image.
    const GAP = 1.5;
    let newY = y + h + GAP;
    let newX = x;
    const maxY = 100 - h;
    if (newY > maxY) {
      // Original is at/near the bottom: try to sit above it instead.
      newY = y - h - GAP;
      if (newY < 0) {
        // No room above either -> keep it clamped low and offset slightly sideways
        // so the two rectangles are not 100% overlapping.
        newY = maxY;
        newX = clamp(x + (w / 2), 0, 100 - w);
      }
    }
    const round1 = (v) => Math.round(v * 10) / 10;

    const copy = {
      ...src, // copies text / fontSize / fontFamily / color / textShadow / bold / backgroundColor / textStyle
      id: `zone-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      x_percent: round1(newX),
      y_percent: round1(clamp(newY, 0, maxY)),
      w_percent: round1(w),
      h_percent: round1(h)
    };

    // Insert right after the original for a predictable position in the list.
    const srcIndex = this.priceEditorZones.indexOf(src);
    this.priceEditorZones.splice(srcIndex + 1, 0, copy);

    this.selectedZoneId = copy.id;
    this.selectedZoneIds = new Set([copy.id]);
    this.markDirty();
    this.renderPriceZoneList();
    this.renderZoneOverlay();

    // Keep the sidebar style controls in sync with the new zone.
    this.selectZone(copy.id);
  }

  // ============ PAGE MARKUP COPY / PASTE (zones only, no KV save) ============

  /**
   * Return the stored markup clipboard ({ zones: [...] }) or null. The in-memory
   * copy is preferred; localStorage is the fallback so the layout can be pasted
   * after a reload or from another tab. Corrupt/legacy data is ignored safely.
   */
  getPriceClipboard() {
    if (this.priceClipboard && Array.isArray(this.priceClipboard.zones)) return this.priceClipboard;
    try {
      const raw = localStorage.getItem(PRICE_CLIPBOARD_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.zones)) {
          this.priceClipboard = parsed;
          return parsed;
        }
      }
    } catch (e) { /* ignore unreadable / corrupt clipboard */ }
    return null;
  }

  /**
   * "Скопировать разметку": snapshot ALL zones of the page currently open in the
   * price editor (position, size, fontSize, fontFamily, color, backgroundColor,
   * textShadow, bold, textStyle and any extra fields) into the clipboard.
   * Nothing is written to the config / KV.
   */
  copyCurrentPageMarkup() {
    if (!this.priceEditorZones || this.priceEditorZones.length === 0) {
      this.showToast('На этой странице нет ценников для копирования', 'info');
      return;
    }
    const zones = JSON.parse(JSON.stringify(this.priceEditorZones));
    const payload = {
      version: 1,
      copiedAt: Date.now(),
      source: this.currentPriceImage ? { ...this.currentPriceImage } : null,
      zones
    };
    this.priceClipboard = payload;
    try { localStorage.setItem(PRICE_CLIPBOARD_KEY, JSON.stringify(payload)); } catch (e) { /* storage unavailable - memory copy still works */ }
    this.showToast(`Разметка скопирована: ${zones.length} ценник(ов)`, 'success');
  }

  /**
   * "Вставить разметку": clone the copied zones with brand new unique ids and
   * apply them to the page currently open in the price editor. If the target page
   * already has zones, the user chooses "Заменить" or "Добавить" via the confirm
   * modal. The editor + in-memory page data (priceZones / prices) are updated
   * immediately, but KV is NOT written here - only the regular Save button
   * (savePrices -> saveConfig) persists the result.
   */
  pastePageMarkup() {
    const payload = this.getPriceClipboard();
    if (!payload || !Array.isArray(payload.zones) || payload.zones.length === 0) {
      this.showToast('Буфер разметки пуст — сначала скопируйте разметку страницы', 'info');
      return;
    }
    const clones = payload.zones
      .filter(z => z && typeof z === 'object')
      .map(z => {
        const copy = JSON.parse(JSON.stringify(z));
        copy.id = `zone-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
        return copy;
      });
    if (clones.length === 0) {
      this.showToast('В буфере нет корректных зон', 'info');
      return;
    }

    if (this.priceEditorZones.length > 0) {
      this.showConfirmChoice(
        'Вставить разметку',
        `На странице уже есть ценники (${this.priceEditorZones.length}). Заменить их скопированными (${clones.length}) или добавить к существующим?`,
        {
          confirmLabel: `Заменить (${clones.length})`,
          altLabel: `Добавить (${clones.length})`,
          onConfirm: () => this.applyPastedZones(clones, 'replace'),
          onAlt: () => this.applyPastedZones(clones, 'append')
        }
      );
      return;
    }
    this.applyPastedZones(clones, 'replace');
  }

  /**
   * Apply cloned zones to the editor state. mode: 'replace' | 'append'.
   * Updates the in-memory config page (priceZones + legacy prices[]) via
   * syncCurrentImageZones(), redraws the list/overlay and marks the config dirty.
   * Never calls saveConfig() - persistence is explicit (Save button).
   */
  applyPastedZones(clones, mode) {
    if (!Array.isArray(clones) || clones.length === 0) return;
    this.priceEditorZones = mode === 'append'
      ? [...this.priceEditorZones, ...clones]
      : [...clones];
    // A pasted layout starts with no selection (counter -> 0 / N).
    this.selectedZoneIds = new Set();
    this.selectedZoneId = null;
    this.markDirty();
    this.syncCurrentImageZones();
    this.renderPriceZoneList();
    this.renderZoneOverlay();
    this.showToast(
      `Вставлено ценников: ${clones.length} (${mode === 'append' ? 'добавлено' : 'замена'}). Нажмите Save, чтобы сохранить в KV.`,
      'success'
    );
  }

  // ============ BULK STYLE FOR ALL ZONES OF THE PAGE ============

  updatePriceBulkCount() {
    const el = document.getElementById('price-bulk-count');
    if (!el) return;
    const n = Array.isArray(this.priceEditorZones) ? this.priceEditorZones.length : 0;
    el.textContent = `Ценников: ${n}`;
  }

  // Reset bulk controls to "не менять" / unchecked when the editor opens.
  resetPriceBulkControls() {
    const styleEl = document.querySelector('.js-price-bulk-style');
    if (styleEl) styleEl.value = '';
    const sizeEl = document.querySelector('.js-price-bulk-font-size');
    if (sizeEl) sizeEl.value = '';
    const boldEl = document.querySelector('.js-price-bulk-bold');
    if (boldEl) boldEl.value = '';
    document.querySelectorAll('.js-price-bulk-color-enabled').forEach(cb => { cb.checked = false; });
    document.querySelectorAll('.js-price-bulk-color').forEach(inp => { inp.disabled = true; });
  }

  /**
   * Apply the selected bulk parameters (textStyle / fontSize / color / bold) to
   * EVERY zone of the current page. Any parameter left at "— не менять —" is
   * skipped, so e.g. only the style or only the size can be changed. Uses the
   * same zone fields as single-zone editing, so Save / client rendering / admin
   * preview behave identically.
   */
  applyBulkStyleToAllZones() {
    if (!this.priceEditorZones || this.priceEditorZones.length === 0) {
      this.showToast('На странице нет ценников', 'info');
      return;
    }
    const styleEl = document.querySelector('.js-price-bulk-style');
    const sizeEl = document.querySelector('.js-price-bulk-font-size');
    const colorEnabledEl = document.querySelector('.js-price-bulk-color-enabled');
    const colorEl = document.querySelector('.js-price-bulk-color');
    const boldEl = document.querySelector('.js-price-bulk-bold');

    const styleVal = styleEl ? styleEl.value : '';
    const sizeVal = sizeEl ? sizeEl.value : '';
    const colorOn = !!(colorEnabledEl && colorEnabledEl.checked);
    const colorVal = colorEl ? colorEl.value : '';
    const boldVal = boldEl ? boldEl.value : '';

    if (!styleVal && !sizeVal && !colorOn && !boldVal) {
      this.showToast('Выберите хотя бы один параметр (стиль, размер, цвет или жирность)', 'info');
      return;
    }

    this.priceEditorZones.forEach(zone => {
      if (styleVal) zone.textStyle = styleVal;
      if (sizeVal) zone.fontSize = Number(sizeVal);
      if (colorOn && colorVal) zone.color = colorVal;
      if (boldVal === 'bold') zone.bold = true;
      else if (boldVal === 'regular') zone.bold = false;
    });

    this.markDirty();
    this.renderPriceZoneList();
    this.renderZoneOverlay();
    // Refresh the sidebar controls for the ACTIVE zone WITHOUT collapsing the
    // multi-selection (selectZone() would reset it to a single zone).
    this.refreshSelectionUI();
    if (this.selectedZoneId) this.refreshSidebarControls();
    this.showToast(`Параметры применены ко всем ценникам: ${this.priceEditorZones.length}`, 'success');
  }

  closePriceEditor() {
    this.unbindPriceEditorEvents();
    if (this._editorResizeHandler) {
      window.removeEventListener('resize', this._editorResizeHandler);
      this._editorResizeHandler = null;
    }
    if (this.escapeHandler) {
      document.removeEventListener('keydown', this.escapeHandler);
      this.escapeHandler = null;
    }
    if (this._zoneKeyHandler) {
      document.removeEventListener('keydown', this._zoneKeyHandler);
      this._zoneKeyHandler = null;
    }
    const modal = document.getElementById('price-editor-modal');
    if (modal) {
      modal.onclick = null;
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }
    this.currentPriceImage = null;
    this.priceEditorZones = [];
    this.priceEditorMode = 'place';
    this.selectedZoneId = null;
    this.selectedZoneIds = new Set();
    this._zoneDragEndedAt = 0;
    this.priceEditorCleanup = null;
    this.updateSelectionCount();
  }

  /**
   * Build the clean zone array to persist: plain objects (no circular refs) with
   * clamped coordinates so every zone stays fully inside the image area
   * (x: 0..100-w, y: 0..100-h, w/h: 0..100). In PRICE mode zones without text are
   * dropped; in PLACE mode every zone is kept - exactly as before.
   */
  buildZonesForSave() {
    const clamp = (v, min, max) => Math.min(Math.max(Number(v) || 0, min), max);
    const clampZone = (z) => {
      const w = clamp(z.w_percent, 0, 100);
      const h = clamp(z.h_percent, 0, 100);
      return {
        id: z.id,
        x_percent: clamp(z.x_percent, 0, 100 - w),
        y_percent: clamp(z.y_percent, 0, 100 - h),
        w_percent: w,
        h_percent: h,
        text: z.text,
        fontSize: z.fontSize,
        fontFamily: z.fontFamily,
        color: z.color,
        backgroundColor: z.backgroundColor,
        textShadow: z.textShadow,
        bold: z.bold,
        textStyle: z.textStyle
      };
    };
    const zones = (this.priceEditorZones || []).map(clampZone);
    return this.priceEditorMode === 'place'
      ? zones
      : zones.filter(z => z.text && z.text.trim());
  }

  /**
   * Mirror the current editor zones into the in-memory page object of the page
   * being edited: `image.priceZones` + legacy `image.prices[]` (same conversion
   * as savePrices). Used by "Вставить разметку" so the working config reflects
   * the pasted layout immediately. Does NOT call saveConfig() (no KV write).
   */
  syncCurrentImageZones() {
    if (!this.currentPriceImage || !this.config) return;
    const section = this.config.sections.find(s => s.id === this.currentPriceImage.sectionId);
    const image = section?.images?.find(i => i && i.id === this.currentPriceImage.imageId);
    if (!image) return;
    const zonesToSave = this.buildZonesForSave();
    image.priceZones = zonesToSave;
    // Sync to legacy `prices` format for menu page compatibility
    image.prices = zonesToSave
      .filter(z => z.text && z.text.trim())
      .map(z => ({
        id: z.id,
        price: z.text,
        x_percent: z.x_percent,
        y_percent: z.y_percent
      }));
  }

  async savePrices() {
    if (!this.currentPriceImage) return;
    try {
      const section = this.config.sections.find(s => s.id === this.currentPriceImage.sectionId);
      const image = section?.images?.find(i => i && i.id === this.currentPriceImage.imageId);
      if (section && image) {
        // Save zones into THIS page object only (found by its stable id), so a
        // hidden page keeps its prices and the other pages are never touched.
        // `hidden`, `alt`, `src` and any extra fields stay exactly as they are.
        const zonesToSave = this.buildZonesForSave();
        image.priceZones = zonesToSave;

        // Sync to legacy `prices` format for menu page compatibility
        image.prices = zonesToSave
          .filter(z => z.text && z.text.trim())
          .map(z => ({
            id: z.id,
            price: z.text,
            x_percent: z.x_percent,
            y_percent: z.y_percent
          }));

        // Visibility is a property of the page, NOT of its prices: editing the
        // price tags of a page must never bring a hidden page back for guests.
        if (typeof image.hidden !== 'boolean') image.hidden = false;

        await this.saveConfig();
        this.closePriceEditor();
        this.renderImagesTab();
        this.showToast(`${this.priceEditorMode === 'place' ? 'Zones' : 'Prices'} saved`, 'success');
      }
    } catch (error) {
      console.error('Error saving prices:', error);
      this.showToast('Failed to save: ' + error.message, 'error');
    }
  }

  // ============ UI HELPERS ============
  showConfirm(title, message, callback) {
    this.showConfirmChoice(title, message, { onConfirm: callback });
  }
  /**
   * Confirm modal with an optional second action button (#confirm-alt).
   * Primary (OK) → onConfirm, Alt → onAlt, Cancel/backdrop/Esc → nothing.
   * Without altLabel it behaves exactly like the classic single-button confirm.
   */
  showConfirmChoice(title, message, { confirmLabel = 'Confirm', altLabel = '', onConfirm = null, onAlt = null } = {}) {
    this.confirmCallback = typeof onConfirm === 'function' ? onConfirm : null;
    this.confirmAltCallback = (altLabel && typeof onAlt === 'function') ? onAlt : null;
    const okBtn = document.getElementById('confirm-ok');
    const altBtn = document.getElementById('confirm-alt');
    const cancelBtn = document.getElementById('confirm-cancel');
    document.getElementById('confirm-title').textContent = title;
    document.getElementById('confirm-message').textContent = message;
    if (cancelBtn) cancelBtn.textContent = 'Cancel';
    if (okBtn) okBtn.textContent = confirmLabel || 'Confirm';
    if (altBtn) {
      if (this.confirmAltCallback) {
        altBtn.textContent = altLabel;
        altBtn.classList.remove('hidden');
      } else {
        altBtn.classList.add('hidden');
      }
    }
    document.getElementById('confirm-modal').classList.remove('hidden');
    document.getElementById('confirm-modal').classList.add('flex');
  }
  hideConfirm() {
    this.confirmCallback = null;
    this.confirmAltCallback = null;
    const altBtn = document.getElementById('confirm-alt');
    if (altBtn) altBtn.classList.add('hidden');
    document.getElementById('confirm-modal').classList.add('hidden');
    document.getElementById('confirm-modal').classList.remove('flex');
  }
  showToast(message, type = 'info') { const container = document.getElementById('toast-container'); const toast = document.createElement('div'); const colors = { success: 'bg-green-600', error: 'bg-red-600', info: 'bg-blue-600' }; toast.className = `px-4 py-3 rounded-lg shadow-lg ${colors[type] || colors.info} text-white animate-slide-in`; toast.textContent = message; container.appendChild(toast); setTimeout(() => { toast.classList.add('animate-fade-out'); setTimeout(() => toast.remove(), 300); }, 3000); }
  /**
   * Convert a stored pixel font size into container-query width units (cqw) so the
   * zone text scales proportionally with the image. Baseline: 14px == 2.5cqw at a
   * 560px wide image. Mirrors BarMenuApp.fontSizeToCqw() on the client so the admin
   * preview matches what visitors see 1:1.
   */
  static fontSizeToCqw(fontSize) {
    const px = Number(fontSize);
    const safe = (isFinite(px) && px > 0) ? px : 14;
    return Math.round((safe / 5.6) * 1000) / 1000;
  }

}

// Initialize admin panel
window.AdminPanel = AdminPanel;
window.initializeAdmin = function() { const initPanel = () => { const panel = new AdminPanel(); window.adminPanel = panel; }; if (typeof Sortable === 'undefined') { const script = document.createElement('script'); script.src = 'https://cdn.jsdelivr.net/npm/sortablejs@1.15.0/Sortable.min.js'; script.onload = initPanel; script.onerror = () => { console.warn('SortableJS CDN failed, trying local fallback'); const localScript = document.createElement('script'); localScript.src = '/assets/js/Sortable.min.js'; localScript.onload = initPanel; localScript.onerror = () => { console.error('SortableJS not available, drag & drop disabled'); initPanel(); }; document.head.appendChild(localScript); }; document.head.appendChild(script); } else { initPanel(); } };
/**
 * verify-page-visibility.mjs
 *
 * Offline harness (no browser, no server, no KV writes) for the per-page guest
 * visibility feature ("Показать / Скрыть для гостей" toggle in the admin panel).
 *
 * It loads the REAL sources into a minimal stubbed DOM / Worker env and asserts:
 *
 *   1. app.js  - legacy string pages still work; hidden pages are filtered for
 *                guests; sections whose pages are all hidden disappear together
 *                with their nav buttons; modal sliders count only visible slides;
 *                price tags stay bound to their own page id.
 *   2. admin.js - the visibility switch flips `hidden` on the page object, keeps
 *                every `priceZones` / `prices` entry, and a hidden page is still
 *                readable in the price editor data.
 *   3. functions/api/admin/config.js - PUT keeps `hidden` and the zones, GET
 *                normalizes legacy string pages without losing anything.
 *
 * Run:  node verify-page-visibility.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';

/* app.js / admin.js use the bare global `document`, so expose the stub globally
   (same approach as the existing verify-slider-*.mjs harnesses). */
class ClassList {
  constructor() { this.set = new Set(); }
  add(...c) { c.forEach(x => x && this.set.add(x)); }
  remove(...c) { c.forEach(x => this.set.delete(x)); }
  contains(c) { return this.set.has(c); }
  toggle(c, force) {
    const on = force === undefined ? !this.set.has(c) : !!force;
    if (on) this.set.add(c); else this.set.delete(c);
    return on;
  }
}

class El {
  constructor(tag, attrs = {}) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.classList = new ClassList();
    this.style = {};
    this.dataset = {};
    this.attributes = {};
    this._listeners = {};
    this.innerHTML = '';
    this.textContent = '';
    this.id = attrs.id || '';
    this.checked = !!attrs.checked;
    this.disabled = false;
    this.clientWidth = 400;
    this.clientHeight = 400;
    this.offsetHeight = 60;
    this.complete = true;
    this.naturalWidth = 800;
    this.naturalHeight = 600;
    Object.entries(attrs).forEach(([k, v]) => {
      if (k === 'class') String(v).split(/\s+/).forEach(c => c && this.classList.add(c));
      else if (k.startsWith('data-')) {
        this.attributes[k] = v;
        this.dataset[k.slice(5).replace(/-([a-z])/g, (m, c) => c.toUpperCase())] = v;
      } else this.attributes[k] = v;
    });
  }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  prepend(c) { c.parentNode = this; this.children.unshift(c); return c; }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(c => c !== this); }
  querySelectorAll(sel) { return queryAll(this, sel); }
  querySelector(sel) { return queryAll(this, sel)[0] || null; }
  addEventListener(type, fn) { (this._listeners[type] ||= []).push(fn); }
  removeEventListener(type, fn) {
    const l = this._listeners[type]; if (!l) return;
    const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1);
  }
  dispatch(type, ev = {}) {
    (this._listeners[type] || []).forEach(fn => fn({ type, preventDefault() {}, stopPropagation() {}, ...ev }));
  }
  getAttribute(n) { return n === 'id' ? this.id : (this.attributes[n] ?? null); }
  setAttribute(n, v) { this.attributes[n] = v; }
  removeAttribute(n) { delete this.attributes[n]; }
  getBoundingClientRect() { return { width: 400, height: 400, top: 0, left: 0, bottom: 400 }; }
  scrollTo(o) { this.scrollLeft = o.left ?? this.scrollLeft; }
  focus() {}
  contains(node) { return node === this || this.children.some(c => c.contains && c.contains(node)); }
  closest() { return null; }
}


/* --- tiny CSS selector engine (tag / .class / #id / [attr="val"]) --- */
function parseSimpleSelector(sel) {
  const parts = [];
  const re = /(^[a-zA-Z][\w-]*)|(\.([\w-]+))|(#([\w-]+))|(\[([\w-]+)(?:="([^"]*)")?\])/g;
  let m;
  while ((m = re.exec(sel))) {
    if (m[1]) parts.push({ t: 'tag', v: m[1].toLowerCase() });
    else if (m[3]) parts.push({ t: 'class', v: m[3] });
    else if (m[5]) parts.push({ t: 'id', v: m[5] });
    else if (m[7]) parts.push({ t: 'attr', v: m[7], val: m[8] });
  }
  return parts;
}
function walk(root, out = []) {
  root.children.forEach(c => { out.push(c); walk(c, out); });
  return out;
}
function matches(el, parts) {
  return parts.every(p => {
    if (p.t === 'tag') return el.tagName === p.v.toUpperCase();
    if (p.t === 'class') return el.classList.contains(p.v);
    if (p.t === 'id') return el.id === p.v;
    if (p.t === 'attr') {
      const raw = el.attributes[p.v];
      if (raw === undefined) return false;
      if (p.val === undefined) return true;
      return String(raw) === p.val;
    }
    return false;
  });
}
function queryAll(root, selector) {
  const all = walk(root);
  return selector.split(',').map(s => s.trim()).flatMap(sel => {
    const parts = parseSimpleSelector(sel);
    if (!parts.length) return [];
    return all.filter(el => matches(el, parts));
  });
}

const root = new El('div', { id: 'root' });
const documentStub = {
  _tree: root,
  getElementById(id) {
    const all = walk(root);
    return all.find(el => el.id === id && el.classList.contains('modal-fullscreen')) || all.find(el => el.id === id) || null;
  },
  querySelector(sel) { return queryAll(root, sel)[0] || null; },
  querySelectorAll(sel) { return queryAll(root, sel); },
  addEventListener() {},
  body: new El('body'),
  documentElement: new El('html'),
};

function makeSandbox(extra = {}) {
  // `document` must be BOTH a sandbox property and a real Node global: the
  // stubbed functions are re-created inside the vm context, but the global
  // lookup in app.js/admin.js resolves through this realm.
  globalThis.document = documentStub;
  const sandbox = {
    document: documentStub,
    console,
    window: {
      MENU_API_BASE: '', addEventListener() {}, scrollTo() {}, open() {},
      location: { pathname: '/', port: '8080', hash: '' }, pageYOffset: 0, innerHeight: 800,
    },
    fetch: async () => ({ ok: true, json: async () => ({ navigation: { horizontal: [], vertical: [] }, sections: [] }) }),
    setTimeout: () => 1,
    clearTimeout: () => {},
    requestAnimationFrame: (fn) => { fn(); return 1; },
    getComputedStyle: () => ({ animationName: '' }),
    history: { replaceState() {} },
    localStorage: { getItem: () => null, setItem() {} },
    location: { pathname: '/', hash: '', port: '8080' },
    Math, Date, JSON, Set, Map, Promise, Array, Object, String, Number, Boolean, Error, RegExp, isFinite,
    ...extra,
  };
  sandbox.globalThis = sandbox;
  sandbox.window.document = documentStub;
  return sandbox;
}


/* ------------------------------------------------------------------ *
 * Fixture config: legacy string page + object pages, one hidden page
 * ------------------------------------------------------------------ */
const ZONE_A = { id: 'zone-a', x_percent: 10, y_percent: 10, w_percent: 20, h_percent: 5, text: '100', fontSize: 20 };
const ZONE_B = { id: 'zone-b', x_percent: 30, y_percent: 40, w_percent: 20, h_percent: 5, text: '200', fontSize: 20 };
const ZONE_H = { id: 'zone-h', x_percent: 50, y_percent: 50, w_percent: 20, h_percent: 5, text: '300', fontSize: 20 };

function fixture() {
  return {
    version: 1,
    navigation: {
      horizontal: [
        { id: 'food', labelKey: 'nav.food', target: 'food-section' },
        { id: 'drinks', labelKey: 'nav.drinks', target: 'drinks-section' },
        { id: 'promo', labelKey: 'nav.promo', target: 'promo-modal' },
        { id: 'karaoke', labelKey: 'nav.karaoke', target: 'karaoke', link: 'https://example.com' },
      ],
      vertical: [
        { id: 'food', labelKey: 'nav.food', target: 'food-section', icon: 'utensils' },
        { id: 'drinks', labelKey: 'nav.drinks', target: 'drinks-section', icon: 'martini' },
        { id: 'promo', labelKey: 'nav.promo', target: 'promo-modal', icon: 'flame' },
      ],
    },
    sections: [
      {
        id: 'food-section', titleKey: 'sections.food',
        images: [
          { id: 'food-1', src: '/img/food1.jpg', alt: 'Food 1', prices: [], priceZones: [ZONE_A] },
          { id: 'food-2', src: '/img/food2.jpg', alt: 'Food 2', prices: [], priceZones: [ZONE_B], hidden: true },
          '/img/legacy-food.jpg'
        ]
      },
      {
        id: 'drinks-section', titleKey: 'sections.drinks',
        images: [{ id: 'drink-1', src: '/img/drink1.jpg', alt: 'Drink 1', prices: [], priceZones: [], hidden: true }]
      },
      {
        id: 'promo-modal', titleKey: 'promo.title',
        images: [
          { id: 'promo-1', src: '/img/promo1.jpg', alt: 'Promo 1', prices: [], priceZones: [] },
          { id: 'promo-2', src: '/img/promo2.jpg', alt: 'Promo 2', prices: [], priceZones: [ZONE_H], hidden: true },
          { id: 'promo-3', src: '/img/promo3.jpg', alt: 'Promo 3', prices: [], priceZones: [] }
        ]
      },
      {
        id: 'birthday-modal', titleKey: 'birthday.title',
        images: [{ id: 'bd-1', src: '/img/bd1.jpg', alt: 'BD 1', prices: [], priceZones: [], hidden: true }]
      }
    ]
  };
}

/* DOM shells the client renderers write into */
root.appendChild(new El('div', { id: 'horizontal-nav' }));
root.appendChild(new El('div', { id: 'vertical-nav' }));
root.appendChild(new El('div', { id: 'main-menu-container' }));
root.appendChild(new El('div', { id: 'hero-bg' }));
root.appendChild(new El('div', { id: 'hero-title-container' }));
const promoModal = new El('div', { id: 'promo-modal', class: 'modal-fullscreen hidden' });
const promoContent = new El('div', { id: 'promo-content', class: 'modal-slider' });
const promoDots = new El('div', { class: 'modal-dots', 'data-slider-dots-list': 'promo' });
promoModal.appendChild(promoContent); promoModal.appendChild(promoDots); root.appendChild(promoModal);
const bdModal = new El('div', { id: 'birthday-modal', class: 'modal-fullscreen hidden' });
const bdContent = new El('div', { id: 'birthday-content', class: 'modal-slider' });
const bdDots = new El('div', { class: 'modal-dots', 'data-slider-dots-list': 'birthday' });
bdModal.appendChild(bdContent); bdModal.appendChild(bdDots); root.appendChild(bdModal);

/* ------------------------------------------------------------------ *
 * Load app.js
 * ------------------------------------------------------------------ */
const sandbox = makeSandbox();
const appSrc = fs.readFileSync(path.join(process.cwd(), 'assets/js/app.js'), 'utf8');
vm.createContext(sandbox);
vm.runInContext(appSrc + '\n;globalThis.BarMenuApp = BarMenuApp;', sandbox, { filename: 'app.js' });
const BarMenuApp = sandbox.BarMenuApp;

let failures = 0;
const check = (label, fn) => {
  try { fn(); console.log(`  PASS  ${label}`); }
  catch (e) { failures++; console.log(`  FAIL  ${label}\n        ${e.message}`); }
};


console.log('\n=== 1) Guest rendering (app.js) ===\n');

check('legacy string page is still accepted and gets a stable id', () => {
  const pages = BarMenuApp.visiblePages(['/img/legacy-food.jpg'], 'food-section');
  assert.equal(pages.length, 1);
  assert.equal(pages[0].src, '/img/legacy-food.jpg');
  assert.equal(pages[0].hidden, false);
  assert.ok(pages[0].id.startsWith('page-'), `unexpected id ${pages[0].id}`);
});

check('isPageHidden() treats a bare URL string as visible', () => {
  assert.equal(BarMenuApp.isPageHidden('/img/x.jpg'), false);
  assert.equal(BarMenuApp.isPageHidden({ hidden: true }), true);
  assert.equal(BarMenuApp.isPageHidden({ hidden: false }), false);
  assert.equal(BarMenuApp.isPageHidden({ visible: false }), true);
});

const app = Object.create(BarMenuApp.prototype);
app.config = fixture();
app.apiBase = '';
app._arrowHint = {};

check('sections render only visible pages, in original order', () => {
  app.renderSections();
  const container = document.getElementById('main-menu-container');
  const html = container.innerHTML;
  assert.ok(html.includes('id="food-section"'), 'food section missing');
  assert.ok(!html.includes('id="drinks-section"'), 'fully hidden drinks section must not render');
  assert.ok(html.includes('food-1'), 'visible page 1 missing');
  assert.ok(!html.includes('food-2'), 'hidden page 2 must not render');
  assert.ok(html.includes('/img/legacy-food.jpg'), 'legacy page must still render');
  assert.ok(html.indexOf('food-1') < html.indexOf('legacy-food.jpg'), 'page order changed');
});

check('nav buttons of fully hidden sections are dropped, external links kept', () => {
  app.renderNavigation();
  const horizontal = document.getElementById('horizontal-nav').innerHTML;
  const vertical = document.getElementById('vertical-nav').innerHTML;
  assert.ok(horizontal.includes('data-nav="food"'), 'FOOD button missing');
  assert.ok(!horizontal.includes('data-nav="drinks"'), 'DRINKS button must be dropped (all pages hidden)');
  assert.ok(horizontal.includes('data-nav="karaoke"'), 'external KARAOKE button must stay');
  assert.ok(vertical.includes('data-nav="food"'), 'vertical FOOD missing');
  assert.ok(!vertical.includes('data-nav="drinks"'), 'vertical DRINKS must be dropped');
});

check('modal slider renders only visible slides (promo 2, birthday 0)', () => {
  app.renderModals();
  // The stub DOM does not parse innerHTML, so the generated markup is inspected:
  // exactly one .modal-slide per VISIBLE page, dots generated from the same list.
  const promoSlides = (promoContent.innerHTML.match(/class="modal-slide"/g) || []).length;
  assert.equal(promoSlides, 2, `promo must render 2 visible slides (got ${promoSlides})`);
  assert.equal(promoContent.innerHTML.includes('promo-2'), false, 'hidden promo slide must not render');
  assert.ok(promoContent.innerHTML.includes('promo-1') && promoContent.innerHTML.includes('promo-3'), 'visible slides missing');
  const bdSlides = (bdContent.innerHTML.match(/class="modal-slide"/g) || []).length;
  assert.equal(bdSlides, 0, 'birthday has no visible slide');
  const promoDotCount = promoDots.innerHTML.split('modal-dot').length - 1;
  assert.equal(promoDotCount, 2, `promo dots must match visible slides (got ${promoDotCount})`);
});

check('price tags stay bound to their own page (no shift after filtering)', () => {
  const food = app.config.sections.find(s => s.id === 'food-section');
  const visible = BarMenuApp.visiblePages(food.images, food.id);
  assert.deepEqual(visible.map(p => p.id), ['food-1', 'page-legacy-food-jpg']);
  // The hidden page keeps its zones in the config, untouched.
  const hiddenPage = food.images.find(p => p.id === 'food-2');
  assert.deepEqual(hiddenPage.priceZones, [ZONE_B], 'hidden page lost its zones');
  assert.deepEqual(food.images.find(p => p.id === 'food-1').priceZones, [ZONE_A], 'visible page zones changed');
  // The price lookup is keyed by page id, so each overlay gets its own zones.
  app.renderAllPriceTags();
  const stripPrice = (zones) => zones.map(({ price, ...rest }) => rest);
  assert.deepEqual(stripPrice(app.priceDataByImageId.get('food-1')), [ZONE_A]);
  assert.deepEqual(stripPrice(app.priceDataByImageId.get('food-2')), [ZONE_B]);
});

check('openModal() refuses an empty (all-hidden) modal', () => {
  const opened = [];
  app.resetSlider = (n) => opened.push(n);
  app.activeModal = null;
  app.openModal('birthday');
  assert.deepEqual(opened, [], 'birthday modal must not open without visible pages');
});

check('hero background never uses a hidden page', () => {
  app.config.sections.unshift({ id: 'hero-section', titleKey: 'x', images: [{ id: 'hero-1', src: '/img/hero.jpg', hidden: true }] });
  const heroBg = document.getElementById('hero-bg');
  heroBg.style.backgroundImage = '';
  app.renderHeroBackground();
  assert.ok(!String(heroBg.style.backgroundImage).includes('hero.jpg'), 'hidden hero background used');
  assert.ok(String(heroBg.style.backgroundImage).includes('food1.jpg'), 'fallback to first visible page expected');
});

console.log('\n=== 2) Admin (admin.js) ===\n');

const adminSrc = fs.readFileSync(path.join(process.cwd(), 'assets/js/admin.js'), 'utf8');
const adminSandbox = makeSandbox();
vm.createContext(adminSandbox);
vm.runInContext(adminSrc + '\n;globalThis.AdminPanel = AdminPanel;', adminSandbox, { filename: 'admin.js' });
const AdminPanel = adminSandbox.AdminPanel;

const admin = Object.create(AdminPanel.prototype);
admin.config = fixture();
admin.locales = { ro: {}, ru: {}, en: {} };
admin.dirty = false;
let savedPayloads = [];
admin.saveConfig = async function () { savedPayloads.push(JSON.parse(JSON.stringify(this.config))); this.dirty = false; return true; };
admin.showToast = () => {};
admin.markDirty = () => { admin.dirty = true; };

async function checkAsync(label, fn) {
  try { await fn(); console.log(`  PASS  ${label}`); }
  catch (e) { failures++; console.log(`  FAIL  ${label}\n        ${e.message}`); }
}

check('normalizeConfigPages() adds hidden:false and keeps zones / legacy pages', () => {
  admin.normalizeConfigPages();
  const food = admin.config.sections.find(s => s.id === 'food-section');
  assert.equal(food.images.length, 3, 'page count changed by normalization');
  assert.equal(food.images[0].hidden, false);
  assert.equal(food.images[1].hidden, true);
  assert.equal(typeof food.images[2], 'object', 'legacy string page not converted');
  assert.deepEqual(food.images[1].priceZones, [ZONE_B]);
});

await checkAsync('setPageVisibility(false) hides exactly one page and saves', async () => {
  savedPayloads = [];
  await admin.setPageVisibility('food-1', false);
  const food = admin.config.sections.find(s => s.id === 'food-section');
  assert.equal(food.images.find(p => p.id === 'food-1').hidden, true);
  assert.deepEqual(food.images.find(p => p.id === 'food-1').priceZones, [ZONE_A], 'zones must survive hiding');
  assert.equal(food.images.find(p => p.id === 'food-2').hidden, true, 'other page flag changed');
  assert.equal(food.images.find(p => p.id === 'food-2').priceZones.length, 1);
  assert.equal(savedPayloads.length, 1, 'visibility change must be persisted');
  assert.equal(savedPayloads[0].sections.find(s => s.id === 'food-section').images.find(p => p.id === 'food-1').hidden, true);
});

await checkAsync('setPageVisibility(true) restores the page, zones intact', async () => {
  await admin.setPageVisibility('food-1', true);
  const page = admin.config.sections.find(s => s.id === 'food-section').images.find(p => p.id === 'food-1');
  assert.equal(page.hidden, false);
  assert.deepEqual(page.priceZones, [ZONE_A]);
});

check('findPage() locates hidden pages too (editor stays usable)', () => {
  const found = admin.findPage('food-2');
  assert.ok(found, 'hidden page not found');
  assert.equal(found.page.priceZones[0].text, '200');
  assert.equal(AdminPanel.isPageHidden(found.page), true);
});

check('renderImagesTab() renders a toggle + badge for hidden pages', () => {
  const container = new El('div', { id: 'images-sections' });
  root.appendChild(container);
  admin.renderImagesTab();
  const html = container.innerHTML;

  // One visibility switch per page (3 in food + 1 drinks + 3 promo + 1 birthday).
  const toggles = html.match(/class="js-page-visibility"/g) || [];
  assert.equal(toggles.length, 8, `expected one toggle per page, got ${toggles.length}`);

  // Hidden cards: dimmed class + badge; visible ones: no badge.
  const hiddenCards = html.match(/<div class="image-item[^"]*\bis-hidden\b[^"]*"[^>]*data-hidden="true"/g) || [];
  // Hidden in the fixture: food-2, drink-1, promo-2, bd-1.
  assert.equal(hiddenCards.length, 4, `expected 4 dimmed cards, got ${hiddenCards.length}`);
  const badges = html.match(/page-hidden-badge/g) || [];
  assert.equal(badges.length, 4, `expected 4 "Скрыто от гостей" badges, got ${badges.length}`);
  assert.ok(html.includes('Скрыто от гостей'), 'badge text missing');

  // The toggle of a hidden page is OFF, of a visible page is checked.
  const toggleTag = (imageId) => (html.match(new RegExp(`<input[^>]*class="js-page-visibility"[^>]*data-image-id="${imageId}"[^>]*>`)) || [''])[0];
  assert.ok(toggleTag('food-2') && !/\schecked/.test(toggleTag('food-2')), 'hidden page toggle must be unchecked');
  assert.ok(/\schecked/.test(toggleTag('food-1')), 'visible page toggle must be checked');

  // Section header reports hidden pages.
  assert.ok(html.includes('all hidden'), 'fully hidden section must be flagged');
  assert.ok(html.includes('1 hidden'), 'partially hidden section must be flagged');
});

await checkAsync('the rendered toggle input persists the change on `change`', async () => {
  const container = document.getElementById('images-sections');
  const input = new El('input', { class: 'js-page-visibility', 'data-image-id': 'promo-3', 'data-section-id': 'promo-modal' });
  const label = new El('label', { class: 'page-visibility-toggle' });
  label.appendChild(input);
  container.appendChild(label);
  // Re-bind exactly like renderImagesTab() does.
  input.addEventListener('change', () => admin.setPageVisibility(input.dataset.imageId, input.checked));
  savedPayloads = [];
  input.checked = false;
  input.dispatch('change');
  await new Promise(r => setTimeout(r, 0));
  const page = admin.config.sections.find(s => s.id === 'promo-modal').images.find(p => p.id === 'promo-3');
  assert.equal(page.hidden, true, 'toggle off must set hidden:true');
  assert.equal(savedPayloads.length, 1, 'toggle must persist immediately');
});

const uploadSelect = new El('select', { id: 'upload-section-select' });
uploadSelect.value = 'food-section';
root.appendChild(uploadSelect);
root.appendChild(new El('button', { id: 'confirm-upload-modal' }));
root.appendChild(new El('button', { id: 'cancel-upload-modal' }));

await checkAsync('confirmUpload() creates new pages hidden from guests, still editable in /pad', async () => {
  adminSandbox.FormData = class { append() {} };
  adminSandbox.fetch = async () => ({ json: async () => ({ success: true, url: '/img/uploaded-new.jpg' }) });
  admin.closeUploadModal = () => {};
  admin.renderImagesTab = () => {};
  admin.pendingUploadFiles = [{ name: 'new-page.jpg' }];

  await admin.confirmUpload();

  const food = admin.config.sections.find(s => s.id === 'food-section');
  const added = food.images[food.images.length - 1];
  assert.equal(added.src, '/img/uploaded-new.jpg');
  assert.equal(added.alt, 'new-page');
  assert.equal(added.hidden, true, 'new page must start hidden from guests');
  assert.ok(Array.isArray(added.priceZones), 'new page must carry priceZones');
  assert.equal(AdminPanel.isPageHidden(added), true, 'admin must treat the new page as hidden');

  // The page stays fully editable: findPage() locates it regardless of `hidden`.
  const found = admin.findPage(added.id);
  assert.equal(found?.page, added, 'hidden new page must stay editable in /pad');

  // Guests do not see it until it is explicitly switched on.
  assert.ok(
    !BarMenuApp.visiblePages(food.images, food.id).some(p => p.id === added.id),
    'guest renderer must not expose the freshly uploaded page'
  );

  await admin.setPageVisibility(added.id, true);
  assert.equal(added.hidden, false);
  assert.ok(
    BarMenuApp.visiblePages(food.images, food.id).some(p => p.id === added.id),
    'page switched on in /pad must become visible to guests'
  );
});

console.log('\n=== 3) Worker (functions/api/admin/config.js) ===\n');

const workerSrc = fs.readFileSync(path.join(process.cwd(), 'functions/api/admin/config.js'), 'utf8');
const workerUrl = 'data:text/javascript;base64,' + Buffer.from(workerSrc, 'utf8').toString('base64');
const worker = await import(workerUrl);

const kv = { value: null };
const env = {
  CONFIG: {
    get: async () => (kv.value ? JSON.parse(JSON.stringify(kv.value)) : null),
    put: async (k, v) => { kv.value = JSON.parse(v); }
  }
};

await checkAsync('PUT persists hidden flags and price zones', async () => {
  const payload = fixture();
  payload.sections[0].images[0].hidden = true; // hide a page that has zones
  const res = await worker.onRequestPut({
    request: { json: async () => JSON.parse(JSON.stringify(payload)) },
    env
  });
  assert.equal(res.status, 200);
  const stored = kv.value.sections.find(s => s.id === 'food-section').images;
  assert.equal(stored[0].hidden, true);
  assert.deepEqual(stored[0].priceZones, [ZONE_A], 'zones lost on save');
  assert.equal(stored.length, 3, 'page dropped on save');
});

check('PUT converts legacy string pages without losing them', () => {
  const stored = kv.value.sections.find(s => s.id === 'food-section').images;
  const legacy = stored[2];
  assert.equal(typeof legacy, 'object');
  assert.equal(legacy.src, '/img/legacy-food.jpg');
  assert.equal(legacy.hidden, false);
  assert.ok(Array.isArray(legacy.priceZones));
});

await checkAsync('GET returns boolean hidden flags and keeps zones', async () => {
  const res = await worker.onRequestGet({ request: {}, env });
  assert.equal(res.status, 200);
  const body = await res.json();
  body.sections.forEach(section => section.images.forEach(page => {
    assert.equal(typeof page.hidden, 'boolean', `page ${page.id} has no boolean hidden`);
    assert.ok(Array.isArray(page.priceZones), `page ${page.id} lost priceZones`);
  }));
});

await checkAsync('PUT rejects an invalid config', async () => {
  const res = await worker.onRequestPut({ request: { json: async () => ({}) }, env });
  assert.equal(res.status, 400);
});

console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`}\n`);
process.exit(failures === 0 ? 0 : 1);

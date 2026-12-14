/*
 * Pure Auto-Liker — centralized selectors.
 * If a Pure release breaks button/filter detection, edit ONLY this file and
 * re-test with Check without clicks first (it highlights hearts without clicking).
 *
 * styled-components class hashes (sc-*) change with every Pure release — never
 * rely on them as the primary anchor. SVG paths are stable across releases;
 * classes below are fallbacks only.
 */
(function () {
  globalThis.__PURE = globalThis.__PURE || {};

  globalThis.__PURE.SEL = {
    feedListSelector: '#recommendations-list',
    // Live Pure DOM uses the recommendation list itself as the scroll owner.
    scrollContainerSelector: '#recommendations-list',

    // Every card contains a div with id="announcement-animation-<24hex>-" —
    // used as the stable deduplication key.
    announcementIdPrefix: 'announcement-animation-',
    descriptionSelector: '[data-testid="profile-description"], .sc-jvIDnw',
    chatSelector: '#chatInput, [data-testid="chat-view"], [data-testid="chat-panel"], [role="dialog"][aria-label*="chat" i]',
    chatCloseSelector: 'button[aria-label="Close chat"], button[aria-label="Закрыть чат"], button[aria-label="Back"], button[aria-label="Назад"]',

    // Like state is encoded in the heart's SVG path `d` prefix, not color/class.
    // Unliked outline heart = the button to click:
    likeHeartPathPrefixes: ['M16.0004 30.7899'],
    // Liked heart uses a different "comet tail" path — skip these:
    likedHeartPathPrefixes: ['M31.089 3.51995'],
    // Other buttons in the same group, explicitly excluded:
    nonLikePathPrefixes: ['M31.6004 16.102', 'M27.3996 4.2519'],

    // Primary filter-chip anchor: every chip's background is the branded SVG
    // blob with this path prefix.
    chipBlobPathPrefix: 'M87.6191',
    // Toast bubble background path — language-independent "already liked"
    // signal (the only toast Pure shows right after a like click).
    toastBlobPathPrefix: 'M20.2441',
    // Class fallbacks (observed July 2026, will go stale):
    filterBarSelector: '.sc-cXJujA',
    filterChipSelector: '.sc-goswLM',
    // Option rows of the location panel. The panel is NOT mounted in a portal
    // root — it is found structurally from its search input (see popupRoot).
    popupOptionSelector: '.sc-bsPwLR',

    text: {
      // Location chip labels used only to FIND the chip (fallback after the
      // flag-img check), so both site languages are merged into one list.
      locationLabels: [
        'Рядом', 'Соседи', 'Неподалёку', 'На горизонте', 'Далеко, но близко', 'Вся вселенная',
        'Nearby', 'Neighbors', 'Not far', 'On the horizon', 'Far, but close', 'Anywhere',
        'Москва', 'Санкт-Петербург', 'Лондон', 'Нью-Йорк', 'Париж', 'Лос-Анджелес',
        'Сидней', 'Берлин', 'Чикаго', 'Сингапур', 'Торонто', 'Дубай', 'Стамбул', 'Тбилиси',
        'Moscow', 'Saint Petersburg', 'London', 'New York', 'Paris', 'Los Angeles',
        'Berlin', 'Dubai', 'Istanbul', 'Singapore', 'Tbilisi'
      ],

      // Toast shown on a repeated like click — the only DOM signal of "already
      // liked". Checked in all site languages; the English variants are
      // unverified guesses (a miss only costs one redundant click, which is safe).
      alreadyLikedPhrases: ['Лайк уже был!', 'Лайк уже был', 'Already liked', 'Like already sent'],
      matchPhrases: ['ЭТО МЭТЧ!', 'Чувства взаимны', 'ЛАВИНА МЭТЧЕЙ', 'IT’S A MATCH!', "IT'S A MATCH!", 'Like is mutual.', 'IT’S A MULTIMATCH']
    },

    // Containers the site renders popups/portals into.
    portalRoots: ['#popup-root', '#portal-root'],

    unblockPathPrefix: 'M25.1941 14.1793',
    menuPathPrefix: 'M30.5312 10H1.46875',
    blocklistClosePathPrefix: 'M22.1861 8.8656',
    likeApiFragment: '/reactions/sent/likes'
  };
  globalThis.__PURE.cardInfo = function (btn, sel) {
    const list = document.querySelector(sel.feedListSelector);
    if (!list || !list.contains(btn)) return null;
    for (let el = btn; el && el !== list; el = el.parentElement) {
      const markers = el.querySelectorAll('[id^="' + sel.announcementIdPrefix + '"]');
      if (markers.length > 1) return null;
      if (markers.length === 1) return { root: el, id: markers[0].id.slice(sel.announcementIdPrefix.length).replace(/-+$/, '') };
    }
    return null;
  };

  globalThis.__PURE.profileSummary = function (root) {
    const intents = [
      { labels: ['без обязательств', 'no strings attached'], icon: '🍭' },
      { labels: ['всё серьёзно', 'все серьезно', 'something serious'], icon: '🫶' },
      { labels: ['вирт', 'virtual'], icon: '🤖' },
      { labels: ['всё, везде и сразу', 'все, везде и сразу', 'everything, everywhere all at once'], icon: '🥨' }
    ];
    const ownText = element => Array.from(element.childNodes || []).filter(node => node.nodeType === 3)
      .map(node => node.textContent).join(' ').replace(/\s+/g, ' ').trim();
    const meaningful = element => {
      const text = ownText(element);
      return /[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(text) && !element.querySelector('br,button') ? text : '';
    };
    let icon = '';
    for (const span of root.querySelectorAll('span')) {
      const text = (span.textContent || '').trim().toLowerCase();
      const intent = intents.find(item => item.labels.includes(text));
      if (!intent) continue;
      icon = intent.icon;
      for (let element = span.parentElement; element && element !== root; element = element.parentElement) {
        if (element.tagName !== 'DIV') continue;
        const description = meaningful(element);
        if (description) return { description, icon };
      }
    }
    // Pure's text description is direct text; distance and account badges are child spans.
    const metadata = /^(?:[0-9.,]+\s*(?:км|м|km|mi|m)(?:\s|,|$).*|онлайн|online|пьюр гуру.*|pure guru.*|[0-9]+)$/iu;
    const valid = text => /[\p{L}\p{Extended_Pictographic}]/u.test(text) &&
      !metadata.test(text) && !intents.some(item => item.labels.includes(text.toLowerCase()));
    for (const element of root.querySelectorAll(globalThis.__PURE.SEL.descriptionSelector)) {
      const text = ownText(element);
      if (valid(text)) return { description: text, icon };
      for (const child of element.querySelectorAll('p,span')) {
        const nested = ownText(child);
        if (valid(nested)) return { description: nested, icon };
      }
    }
    // Intent-free cards can use a different styled-components class.
    let description = '';
    for (const element of root.querySelectorAll('p,div')) {
      if (element.closest?.('button,a,[role="button"],[aria-hidden="true"]')) continue;
      const text = meaningful(element);
      if (valid(text) && text.length > description.length) description = text;
    }
    return { description, icon };
  };

  globalThis.__PURE.chatBackdrop = function () {
    const input = document.querySelector('#chatInput');
    if (!input) return null;
    for (let root = input.parentElement; root && root !== document.body; root = root.parentElement) {
      const style = getComputedStyle(root);
      if (!['absolute', 'fixed'].includes(style.position)) continue;
      for (const candidate of root.children) {
        if (candidate.tagName !== 'DIV' || candidate.contains(input) || candidate.querySelector('button,a,input,textarea,[role="button"]')) continue;
        const color = getComputedStyle(candidate).backgroundColor.match(/^rgba\(0,\s*0,\s*0,\s*([\d.]+)\)$/);
        const rect = candidate.getBoundingClientRect();
        if (color && Number(color[1]) >= .2 && rect.height >= innerHeight / 2 && rect.width > 0) return candidate;
      }
    }
    return null;
  };

  // Self-contained: the worker also evaluates this guard in the page's world.
  globalThis.__PURE.clickPoint = function (expected, sel) {
    let element;
    if (expected.cardId || expected.unblockCardId) {
      const list = document.querySelector(sel.feedListSelector);
      if (!list) return { ok: false, reason: 'feed-hidden' };
      const marker = Array.from(list.querySelectorAll('[id^="' + sel.announcementIdPrefix + '"]'))
        .find(el => el.id.slice(sel.announcementIdPrefix.length).replace(/-+$/, '') === (expected.cardId || expected.unblockCardId));
      if (!marker) return { ok: false, reason: 'card-gone' };
      for (let root = marker.parentElement; root && root !== list; root = root.parentElement) {
        if (root.querySelectorAll('[id^="' + sel.announcementIdPrefix + '"]').length !== 1) break;
        if (expected.unblockCardId && !Array.from(document.querySelectorAll('span')).some(span => /^(Блоклист|Blocklist|Block list)$/i.test((span.textContent || '').trim()) && span.parentElement?.parentElement?.querySelector('button svg path[d^="' + sel.blocklistClosePathPrefix + '"]'))) return { ok: false, reason: 'blocklist-closed' };
        element = Array.from(root.querySelectorAll('button')).find(button => {
          const paths = Array.from(button.querySelectorAll('svg path')).map(p => (p.getAttribute('d') || '').trim());
          if (expected.unblockCardId) return paths.some(d => d.startsWith(sel.unblockPathPrefix));
          return paths.some(d => sel.likeHeartPathPrefixes.some(prefix => d.startsWith(prefix))) &&
            !paths.some(d => sel.likedHeartPathPrefixes.concat(sel.nonLikePathPrefixes).some(prefix => d.startsWith(prefix)));
        });
        if (element) break;
      }
    } else if (expected.elementKey && /^[a-z0-9-]+$/i.test(expected.elementKey)) {
      element = document.querySelector('[data-pure-input="' + expected.elementKey + '"]');
    }
    if (!element || !element.isConnected) return { ok: false, reason: 'element-gone' };
    if (element.disabled || element.getAttribute('aria-disabled') === 'true') return { ok: false, reason: 'disabled' };
    const r = element.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (!r.width || !r.height || x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return { ok: false, reason: 'offscreen' };
    const hit = document.elementFromPoint(x, y);
    if (!hit || !(hit === element || element.contains(hit))) return { ok: false, reason: 'covered' };
    return { ok: true, x, y };
  };
})();

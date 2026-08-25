/* Pure Auto-Liker landing — i18n, reveals, FAQ, version pull. Vanilla, no deps. */
(function () {
  "use strict";

  var REPO = "kosttiik/pure-autoliker";
  var FALLBACK_VERSION = "v3.0.1";

  var DICT = {
    en: {
      nav_how: "How it works", nav_features: "Features", nav_faq: "FAQ", nav_safety: "Safety",
      hero_eyebrow: "Open-source · Chrome · Brave · Edge · Opera · Yandex · MV3",
      hero_title_a: "Auto-likes for Pure,", hero_title_grad: "on autopilot.",
      hero_sub: "A browser extension that auto-likes new profiles in the pure.app feed — with a human-like pace, rate limits and a city filter. Open source, nothing extra.",
      hero_cta_install: "Install from GitHub", hero_cta_how: "How it works",
      hero_meta_license: "Open license", hero_meta_version: "From GitHub releases", hero_meta_browsers: "Any Chromium browser",
      popup_subtitle: "smart auto-likes", popup_running: "Running", popup_paused: "Paused", popup_continue: "Continue",
      popup_demo_wait: "0.8s", popup_demo_waiting: "waiting", popup_demo_active: "active", popup_demo_paused: "paused", popup_resume_hint: "Continue when the feed is clear",
      popup_demo_status_scroll: "Scrolling the feed…", popup_demo_detail_search: "Scanning the feed", popup_demo_event_confirmed: "Like confirmed",
      route_search: "search", route_scroll: "scroll", route_like: "like", route_confirm: "confirm",
      lang_switch_title: "Switch language",
      popup_live_session: "live session", popup_last_event: "last event", aria_live_session_landing: "Live session", aria_location_landing: "Feed location",
      popup_session: "session", popup_today: "today", popup_total: "total", popup_city: "Berlin", popup_hour: "hr",
      popup_start: "Start", popup_stop: "Stop", popup_location: "Location", popup_speed: "Pace",
      popup_city_full: "Berlin", popup_calm: "Calm", popup_normal: "Normal", popup_turbo: "Turbo",
      popup_calm_s: "1.5–3 s", popup_normal_s: "0.8–1.2 s", popup_turbo_s: "0.35–0.7 s",
      instant_landing: "No pause <small>continue after each safety check</small>", dryrun_row_landing: "Check without clicks <small>highlight only, no likes</small>",
      advanced_landing: "Fine tuning", f_min_landing: "Min delay, ms", f_max_landing: "Max delay, ms", f_longpause_landing: "Long pause every", f_cap_landing: "Daily cap <small>0 = off</small>", f_smin_landing: "Scroll pause min, ms", f_smax_landing: "Scroll pause max, ms",
      popup_hint_title: "Tip:", popup_hint: "run the first pass with Check without clicks — hearts get highlighted without any likes.",
      popup_dryrun: "Check without clicks", popup_autofilter: "Auto-filter",
      event_confirmed_landing: "Like confirmed", location_field_landing: "Feed location",
      autofilter_landing: "Auto-apply filter",
      dryrun_landing: "Check without clicks", copy_diag_landing: "Copy diagnostics",
      event_paused_landing: "Feed is covered — paused",
      how_eyebrow: "In 4 steps", how_title: "From install to first like in a couple of minutes",
      how_sub: "No sign-up and no servers. Everything runs locally, in your browser and under your own session.",
      step_1_title: "Install the extension", step_1_text: "Download the repo, turn on Developer mode and hit “Load unpacked”.",
      step_2_title: "Open the pure.app feed", step_2_text: "Log in to pure.app and open the profile feed.",
      step_3_title: "Hit Start", step_3_text: "Pick a filter and speed. For the first run, enable Check without clicks.",
      step_4_title: "Likes run on their own", step_4_text: "Close the popup — it keeps going in the background, counter shows on the icon.",
      feat_eyebrow: "Features", feat_title: "Everything you need for tidy automation",
      feat_sub: "It likes smartly, remembers history and keeps a human rhythm — so everything looks natural.",
      feat_1_title: "Only new profiles", feat_1_text: "Skips already-liked ones, likes only new profiles and remembers them across runs (24 hours).",
      feat_2_title: "Human-like pace", feat_2_text: "Configurable delays between likes, a periodic long pause and a daily cap.",
      feat_3_title: "City & radius filter", feat_3_text: "From “Nearby” to “Whole universe” or a specific city — the extension sets the filter for you.",
      feat_4_title: "Speed presets", feat_4_text: "Calm, Normal, Turbo — or fine-tune delays and scrolling by hand.",
      feat_5_title: "Runs in background", feat_5_text: "Close the popup and switch tabs — liking continues, counter on the icon.",
      feat_6_title: "Check without clicks", feat_6_text: "Highlights hearts without sending likes — a safe way to check the first run.",
      show_eyebrow: "The interface", show_title: "A tidy popup with everything at hand",
      show_sub: "Counters, status, location and speed on one screen. Fine-tuning and hints live just below.",
      show_1_title: "Live counters", show_1_text: "Likes this session, today and total — updated on the fly.",
      show_2_title: "Trusted clicks (CDP)", show_2_text: "Real input via the Chrome DevTools Protocol so Pure registers the likes.",
      show_3_title: "Presets and fine-tuning", show_3_text: "Quick modes plus manual delays, pauses and a daily cap.",
      safe_eyebrow: "Transparency", safe_title: "Open source, no servers",
      safe_sub: "An educational project: exploring MV3, the Chrome DevTools Protocol and common anti-bot patterns on your own account.",
      safe_1_title: "Fully open source (GPL-3.0)", safe_1_text: "You can read every line and build it yourself — no hidden behavior.",
      safe_2_title: "Sends nothing outside", safe_2_text: "Runs only in your browser, under your session. No data leaves your machine.",
      safe_3_title: "Doesn’t break Pure", safe_3_text: "It doesn’t bypass payments, touch anyone else’s data or exploit vulnerabilities.",
      safe_4_title: "The same clicks you’d make", safe_4_text: "It clicks the same buttons you would by hand — just automatically.",
      safe_note: "Automating actions may go against Pure’s terms of service. Use it at your own risk — any account limitations are on you.",
      faq_title: "Frequently asked", faq_sub: "The short answers to what people ask most about Pure Auto-Liker.",
      faq_1_q: "What is Pure Auto-Liker?", faq_1_a: "It’s an open-source extension for Chrome, Brave, Edge, Opera, Vivaldi and Yandex Browser that automatically likes new profiles in the pure.app feed, skipping already-liked ones.",
      faq_2_q: "Is it safe for my account?", faq_2_a: "The extension just clicks the same buttons you would, in your own browser. That said, automation may violate Pure’s rules, so use it at your own risk and keep a human-like pace.",
      faq_3_q: "Why does a “debugging this browser” banner appear?", faq_3_a: "Pure ignores synthetic clicks, so the extension dispatches real input through the Chrome DevTools Protocol. That makes the browser show a yellow debugging banner — don’t dismiss it and don’t open DevTools on that tab.",
      faq_4_q: "Does it work in Chrome, Brave and Yandex Browser?", faq_4_a: "Yes. It’s a Manifest V3 extension for any Chromium browser — Chrome, Brave, Microsoft Edge, Opera, Vivaldi, Arc and Yandex Browser. Install it via “Load unpacked”.",
      faq_5_q: "Are there rate limits and pauses?", faq_5_a: "Yes. You can set delays between likes, a long pause every N likes and a daily cap — so the behavior looks natural.",
      faq_6_q: "Is it free and what license?", faq_6_a: "Completely free and open source under the GNU GPL-3.0 license. The code is on GitHub — you can inspect, modify and build it yourself.",
      tags_eyebrow: "Keywords", tags_title: "This is what people search for",
      tags_sub: "Popular queries around auto-liking on Pure — the ones this project is found by.",
      cta_title: "Ready to like on autopilot?", cta_sub: "Install it free from GitHub in a couple of minutes and run the first pass without clicks.",
      cta_install: "Open on GitHub", cta_docs: "Read the README",
      footer_tagline: "Auto-likes for Pure · open-source", footer_license: "GPL-3.0 License", footer_releases: "Releases",
      footer_disclaimer: "This project is not affiliated with Pure and is made for educational purposes. Pure is a trademark of its respective owner. Automation may violate the service’s terms of use; use at your own risk. Licensed under the GNU GPL-3.0.",
      doc_title: "Pure Auto-Liker — auto-likes for the Pure app · autopilot for pure.app"
    },
    ru: {
      nav_how: "Как работает", nav_features: "Возможности", nav_faq: "FAQ", nav_safety: "Безопасность",
      hero_eyebrow: "Open-source · Chrome · Brave · Edge · Opera · Яндекс · MV3",
      hero_title_a: "Автолайки для Pure", hero_title_grad: "на автопилоте.",
      hero_sub: "Расширение для браузера, которое само лайкает новые профили в ленте pure.app — с человечным темпом, лимитами и фильтром по городу. Открытый код, ничего лишнего.",
      hero_cta_install: "Установить с GitHub", hero_cta_how: "Как это работает",
      hero_meta_license: "Открытая лицензия", hero_meta_version: "Из релизов GitHub", hero_meta_browsers: "Любой Chromium-браузер",
      popup_subtitle: "умные авто-лайки", popup_running: "Работает", popup_paused: "Пауза", popup_continue: "Продолжить",
      popup_demo_wait: "0,8с", popup_demo_waiting: "ожидание", popup_demo_active: "активно", popup_demo_paused: "пауза", popup_resume_hint: "Продолжите, когда лента освободится",
      popup_demo_status_scroll: "Мотаю ленту…", popup_demo_detail_search: "Ищу новые анкеты", popup_demo_event_confirmed: "Лайк подтверждён",
      route_search: "поиск", route_scroll: "скролл", route_like: "лайк", route_confirm: "ответ",
      lang_switch_title: "Сменить язык",
      popup_live_session: "текущая сессия", popup_last_event: "последнее событие", aria_live_session_landing: "Текущая сессия", aria_location_landing: "Локация ленты",
      popup_session: "сессия", popup_today: "сегодня", popup_total: "всего", popup_city: "Москва", popup_hour: "час",
      popup_start: "Старт", popup_stop: "Стоп", popup_location: "Локация", popup_speed: "Темп",
      popup_city_full: "Москва", popup_calm: "Спокойно", popup_normal: "Обычно", popup_turbo: "Турбо",
      popup_calm_s: "1,5–3 с", popup_normal_s: "0,8–1,2 с", popup_turbo_s: "0,35–0,7 с",
      instant_landing: "Без паузы <small>продолжать после каждой проверки</small>", dryrun_row_landing: "Проверка без кликов <small>только подсветка, без лайков</small>",
      advanced_landing: "Точная настройка", f_min_landing: "Мин. задержка, мс", f_max_landing: "Макс. задержка, мс", f_longpause_landing: "Длинная пауза каждые", f_cap_landing: "Дневной лимит <small>0 = выкл.</small>", f_smin_landing: "Мин. пауза скролла, мс", f_smax_landing: "Макс. пауза скролла, мс",
      popup_hint_title: "Совет:", popup_hint: "первый запуск включите проверку без кликов — сердечки просто подсветятся.",
      popup_dryrun: "Проверка без кликов", popup_autofilter: "Авто-фильтр",
      event_confirmed_landing: "Лайк подтверждён", location_field_landing: "Локация ленты",
      autofilter_landing: "Авто-выставлять фильтр",
      dryrun_landing: "Проверка без кликов", copy_diag_landing: "Скопировать диагностику",
      event_paused_landing: "Лента перекрыта — пауза",
      how_eyebrow: "За 4 шага", how_title: "От установки до первого лайка — пара минут",
      how_sub: "Никакой регистрации и серверов. Всё работает локально, в вашем браузере и под вашей сессией.",
      step_1_title: "Установите расширение", step_1_text: "Скачайте репозиторий, включите режим разработчика и нажмите «Загрузить распакованное».",
      step_2_title: "Откройте ленту pure.app", step_2_text: "Залогиньтесь на pure.app и перейдите в ленту профилей.",
      step_3_title: "Нажмите Start", step_3_text: "Выберите фильтр и скорость. На первый раз включите проверку без кликов.",
      step_4_title: "Лайки идут сами", step_4_text: "Закройте попап — процесс продолжится в фоне, счётчик виден на иконке.",
      feat_eyebrow: "Возможности", feat_title: "Всё, что нужно для аккуратной автоматизации",
      feat_sub: "Лайкает разумно, помнит историю и держит человеческий ритм — чтобы всё выглядело естественно.",
      feat_1_title: "Только новые профили", feat_1_text: "Пропускает уже лайкнутые, ставит лайк только новым и помнит их между запусками (24 часа).",
      feat_2_title: "Человечный темп", feat_2_text: "Настраиваемые задержки между лайками, периодическая длинная пауза и дневной лимит.",
      feat_3_title: "Фильтр города и радиуса", feat_3_text: "От «Рядом» до «Вся вселенная» или конкретный город — расширение выставит фильтр за вас.",
      feat_4_title: "Пресеты скорости", feat_4_text: "Спокойно, Обычно, Турбо — или тонкая ручная настройка задержек и прокрутки.",
      feat_5_title: "Работа в фоне", feat_5_text: "Закройте попап и переключайте вкладки — лайки продолжаются, счётчик на иконке.",
      feat_6_title: "Проверка без кликов", feat_6_text: "Подсвечивает сердечки без лайков — безопасный способ проверить первый запуск.",
      show_eyebrow: "Интерфейс", show_title: "Аккуратный попап, всё под рукой",
      show_sub: "Счётчики, статус, локация и скорость — на одном экране. Ниже — тонкая настройка и подсказки.",
      show_1_title: "Живые счётчики", show_1_text: "Лайки за сессию, за сегодня и всего — обновляются на лету.",
      show_2_title: "Настоящие клики (CDP)", show_2_text: "Клики через Chrome DevTools Protocol, чтобы Pure их засчитывал.",
      show_3_title: "Пресеты и точная настройка", show_3_text: "Быстрые режимы плюс ручные задержки, паузы и дневной лимит.",
      safe_eyebrow: "Прозрачность", safe_title: "Открытый код, никаких серверов",
      safe_sub: "Проект образовательный: исследование MV3, Chrome DevTools Protocol и типичных анти-бот паттернов на своём аккаунте.",
      safe_1_title: "Полностью открытый код (GPL-3.0)", safe_1_text: "Можно прочитать каждую строку и собрать самому — никаких скрытых действий.",
      safe_2_title: "Ничего не отправляет наружу", safe_2_text: "Работает только в вашем браузере и под вашей сессией. Данные никуда не уходят.",
      safe_3_title: "Не ломает Pure", safe_3_text: "Не обходит оплату, не трогает чужие данные и не эксплуатирует уязвимости.",
      safe_4_title: "Те же клики, что и у вас", safe_4_text: "Кликает те же кнопки, что вы нажали бы вручную — просто автоматически.",
      safe_note: "Автоматизация действий может нарушать условия использования Pure. Используйте на свой страх и риск — ответственность за аккаунт на вас.",
      faq_title: "Частые вопросы", faq_sub: "Коротко о том, что чаще всего спрашивают о Pure Auto-Liker.",
      faq_1_q: "Что такое Pure Auto-Liker?", faq_1_a: "Это open-source расширение для Chrome, Brave, Edge, Opera, Vivaldi и Яндекс.Браузера, которое автоматически ставит лайки новым профилям в ленте pure.app, пропуская уже лайкнутые.",
      faq_2_q: "Это безопасно для аккаунта?", faq_2_a: "Расширение просто кликает те же кнопки, что и вы, в вашем браузере. Тем не менее автоматизация может нарушать правила Pure, поэтому используйте на свой риск и включайте человечный темп.",
      faq_3_q: "Почему появляется баннер «отладка браузера»?", faq_3_a: "Pure игнорирует синтетические клики, поэтому расширение отправляет настоящие события через Chrome DevTools Protocol. Из-за этого браузер показывает жёлтый баннер отладки — не закрывайте его и не открывайте DevTools на этой вкладке.",
      faq_4_q: "Работает ли в Chrome, Brave и Яндекс.Браузере?", faq_4_a: "Да. Это Manifest V3 расширение для любого Chromium-браузера — Chrome, Brave, Microsoft Edge, Opera, Vivaldi, Arc и Яндекс.Браузер. Устанавливается через «Загрузить распакованное».",
      faq_5_q: "Есть ли лимиты и паузы?", faq_5_a: "Да. Можно задать задержки между лайками, длинные паузы через N лайков и дневной лимит — чтобы поведение выглядело естественно.",
      faq_6_q: "Это бесплатно и какая лицензия?", faq_6_a: "Полностью бесплатно и с открытым кодом под лицензией GNU GPL-3.0. Код доступен на GitHub — можно проверить, изменить и собрать самому.",
      tags_eyebrow: "Ключевые слова", tags_title: "Ищут именно это",
      tags_sub: "Популярные запросы вокруг автолайков в Pure — по ним этот проект и находят.",
      cta_title: "Готовы лайкать на автопилоте?", cta_sub: "Установите бесплатно с GitHub за пару минут и запустите первый проход без кликов.",
      cta_install: "Открыть на GitHub", cta_docs: "Читать README",
      footer_tagline: "Автолайки для Pure · open-source", footer_license: "Лицензия GPL-3.0", footer_releases: "Релизы",
      footer_disclaimer: "Проект не связан с Pure и создан в образовательных целях. Pure — товарный знак соответствующего владельца. Автоматизация может нарушать условия использования сервиса; используйте на свой страх и риск. Лицензия GNU GPL-3.0.",
      doc_title: "Pure Auto-Liker — автолайки для Pure на автопилоте · pure.app бот"
    }
  };

  function detectLang() {
    try {
      var q = new URLSearchParams(location.search).get("lang");
      if (q === "ru" || q === "en") return q;
      var saved = localStorage.getItem("pl_lang");
      if (saved === "ru" || saved === "en") return saved;
    } catch (e) {}
    return ((navigator.language || "en").toLowerCase().indexOf("ru") === 0) ? "ru" : "en";
  }

  function applyLang(lang) {
    var D = DICT[lang] || DICT.en;
    document.documentElement.lang = lang;
    document.title = D.doc_title;
    var nodes = document.querySelectorAll("[data-i18n]");
    for (var i = 0; i < nodes.length; i++) {
      var key = nodes[i].getAttribute("data-i18n");
      if (D[key] != null) nodes[i].textContent = D[key];
    }
    var htmlNodes = document.querySelectorAll("[data-i18n-html]");
    for (var h = 0; h < htmlNodes.length; h++) {
      var htmlKey = htmlNodes[h].getAttribute("data-i18n-html");
      if (D[htmlKey] != null) htmlNodes[h].innerHTML = D[htmlKey];
    }
    var ariaNodes = document.querySelectorAll("[data-i18n-aria]");
    for (var a = 0; a < ariaNodes.length; a++) {
      var ariaKey = ariaNodes[a].getAttribute("data-i18n-aria");
      if (D[ariaKey] != null) ariaNodes[a].setAttribute("aria-label", D[ariaKey]);
    }
    document.querySelectorAll(".demo-session").forEach(function (node) { node.setAttribute("aria-label", D.aria_live_session_landing); });
    document.querySelectorAll(".demo-native-select").forEach(function (node) { node.setAttribute("aria-label", D.aria_location_landing); });
    var btn = document.getElementById("langBtn");
    if (btn) {
      btn.textContent = lang === "ru" ? "EN" : "RU";
      btn.title = D.lang_switch_title;
      btn.setAttribute("aria-label", D.lang_switch_title);
    }
  }

  function setLang(lang) {
    try { localStorage.setItem("pl_lang", lang); } catch (e) {}
    applyLang(lang);
    if (typeof window.__pureLandingDemoPaint === "function") window.__pureLandingDemoPaint();
  }

  function setupReveal() {
    var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var els = document.querySelectorAll(".reveal");
    if (reduce || typeof IntersectionObserver === "undefined") {
      for (var i = 0; i < els.length; i++) els[i].classList.add("in");
      return;
    }
    var io = new IntersectionObserver(function (ents) {
      ents.forEach(function (en) {
        if (en.isIntersecting) {
          var el = en.target;
          var d = el.getAttribute("data-reveal-delay") || 0;
          el.style.transitionDelay = d + "ms";
          el.classList.add("in");
          io.unobserve(el);
        }
      });
    }, { threshold: 0.1, rootMargin: "0px 0px -6% 0px" });
    for (var j = 0; j < els.length; j++) io.observe(els[j]);
  }

  function setupFaq() {
    var items = document.querySelectorAll("#faqList .faq-item");
    items.forEach(function (item) {
      var q = item.querySelector(".faq-q");
      q.addEventListener("click", function () {
        var isOpen = item.classList.contains("open");
        items.forEach(function (o) { o.classList.remove("open"); });
        if (!isOpen) item.classList.add("open");
      });
    });
  }

  function setupHeaderShadow() {
    var header = document.querySelector(".hdr");
    if (!header) return;
    var update = function () { header.classList.toggle("is-scrolled", window.scrollY > 2); };
    update();
    window.addEventListener("scroll", update, { passive: true });
  }

  function fetchVersion() {
    var el = document.getElementById("versionStat");
    if (!el) return;
    var norm = function (v) { v = String(v); return v.charAt(0).toLowerCase() === "v" ? v : "v" + v; };
    var versionNumber = function (v) {
      var m = norm(v).match(/^(?:v)?(\d+)\.(\d+)\.(\d+)/i);
      return m ? (Number(m[1]) * 1000000 + Number(m[2]) * 1000 + Number(m[3])) : 0;
    };
    var setVersion = function (v) {
      v = norm(v);
      // Keep the landing aligned with the shipped extension before the first
      // 3.0.1 release is published; newer GitHub releases remain dynamic.
      if (versionNumber(v) < versionNumber(FALLBACK_VERSION)) v = FALLBACK_VERSION;
      el.textContent = v;
      document.querySelectorAll("[data-version]").forEach(function (node) { node.textContent = v; });
    };
    fetch("https://api.github.com/repos/" + REPO + "/releases/latest")
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (d && d.tag_name) { setVersion(d.tag_name); return null; }
        return fetch("https://api.github.com/repos/" + REPO + "/tags")
          .then(function (r) { return r.ok ? r.json() : []; })
          .then(function (tags) {
            if (Array.isArray(tags) && tags[0] && tags[0].name) setVersion(tags[0].name);
          });
      })
      .catch(function () {});
  }

  function setupPopupDemo() {
    var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var demo = document.querySelector(".cockpit-demo:not(.landing-popup-mini)");
    if (!demo || reduce) return;
    var copy = {
      en: [
        ["searching", "Looking for profiles…", "Scanning the feed", "Like confirmed", 22],
        ["scrolling", "Scrolling the feed…", "Waiting for the next cards", "Like confirmed", 46],
        ["request_pending", "Waiting for confirmation…", "The trusted click is in flight", "Like request sent", 72],
        ["confirmed", "Like confirmed", "The next profile is ready", "Like confirmed", 100]
      ],
      ru: [
        ["searching", "Ищу анкеты…", "Сканирую ленту", "Лайк подтверждён", 22],
        ["scrolling", "Мотаю ленту…", "Жду следующую пачку", "Лайк подтверждён", 46],
        ["request_pending", "Жду подтверждение…", "Trusted-клик отправлен", "Запрос лайка отправлен", 72],
        ["confirmed", "Лайк подтверждён", "Следующая анкета готова", "Лайк подтверждён", 100]
      ]
    };
    var index = 0;
    var previousStatus = null;
    var paint = function () {
      var item = (copy[document.documentElement.lang] || copy.ru)[index % 4];
      demo.setAttribute("data-demo-state", item[0]);
      var status = demo.querySelector("[data-demo-status]");
      var detail = demo.querySelector("[data-demo-detail]");
      var event = demo.querySelector("[data-demo-event]");
      if (status) {
        if (previousStatus !== item[1]) {
          status.textContent = item[1];
          var statusWindow = status.parentElement;
          statusWindow.classList.remove("demo-status-in");
          void statusWindow.offsetWidth;
          statusWindow.classList.add("demo-status-in");
        }
        previousStatus = item[1];
      }
      if (detail) detail.textContent = item[2];
      if (event) event.textContent = item[3];
      var nodes = demo.querySelectorAll(".demo-route-step");
      var active = Math.min(3, index % 4);
      for (var n = 0; n < nodes.length; n++) {
        nodes[n].classList.toggle("active", n === active);
        nodes[n].classList.toggle("done", n < active);
      }
      var progressRow = demo.querySelector(".demo-progress-row");
      if (progressRow) progressRow.classList.toggle("is-activity", item[0] === "searching" || item[0] === "scrolling");
      var bar = demo.querySelector(".demo-progress-track i");
      if (bar) bar.style.transform = "scaleX(" + (item[4] / 100) + ")";
      var progress = demo.querySelector("[data-demo-progress]");
      if (progress) {
        var progressKey = item[0] === "request_pending" ? "popup_demo_waiting" : "popup_demo_active";
        progress.textContent = (DICT[document.documentElement.lang] || DICT.ru)[progressKey];
      }
      var counters = demo.querySelectorAll(".demo-counters strong");
      for (var c = 0; c < counters.length; c++) {
        counters[c].classList.toggle("demo-count-bump", item[0] === "confirmed");
      }
      index = (index + 1) % 4;
    };
    window.__pureLandingDemoPaint = paint;
    paint();
    window.setInterval(paint, 3200);
  }

  function init() {
    applyLang(detectLang());
    setupReveal();
    setupFaq();
    setupHeaderShadow();
    setupPopupDemo();
    fetchVersion();
    var btn = document.getElementById("langBtn");
    if (btn) btn.addEventListener("click", function () {
      setLang(document.documentElement.lang === "ru" ? "en" : "ru");
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

(function () {
  const en = {
    topics: 'Topics',
    tag_pace: 'Like interval',
    tag_queue: 'Pure like queue',
    tag_compact: 'Compact mode',
    tag_install: 'Install in Chrome',
    tag_browsers: 'Supported browsers',
    tag_limits: 'Pure limits',

    nav_features: 'Features', nav_install: 'Install',
    hero_title: 'Auto-likes<br>for Pure',
    hero_copy: 'A browser extension that likes profiles in the pure.app feed at your chosen interval. The queue shows which likes Pure has confirmed.',
    hero_note: 'Open source.<br>Your browser.<br>Your settings.',
    download: 'Download extension', install_link: 'How to install',
    full_alt: 'Pure Auto-Liker: intervals, location, counters and the like queue, all visible without scrolling',
    compact_alt: 'Compact Pure Auto-Liker window with session counters and the like queue',
    screen_caption: 'Interactive demo. Change the settings and start a sample queue.',
    features_title: 'How auto-likes<br>work',
    pace_title: 'The interval is yours to choose',
    pace_text: 'A slider, an exact number and quick values. No random long pauses. Button checks count towards the interval.',
    queue_title: 'See what happened to each like',
    queue_text: 'Sending, awaiting a response and confirmed — for each profile. Counters increase only after a successful response from Pure.',
    control_title: 'Checking the button before pressing',
    control_text: 'Before pressing, the extension locates the right heart again. It never clicks match notifications. If a chat opens, it returns to the feed.',
    compact_title: 'Keep the feed<br>in sight.',
    compact_copy: 'Adjust your settings in the full window. Switch to compact view to see profiles behind it. The queue and controls stay within reach.',
    storage_copy: 'Confirmed history is kept for up to 24 hours. Expired and invalid records are removed automatically.',
    install_title: 'Install the<br>extension',
    step1_title: 'Download and unpack', step1_text: 'Download the extension ZIP. Unpack the archive into a permanent folder on your computer.',
    step2_title: 'Add it to your browser', step2_text: 'Open your browser’s extensions page. Enable Developer mode, select “Load unpacked” and choose the folder containing manifest.json.',
    step3_title: 'Open Pure and start', step3_text: 'Open the pure.app feed. Choose your intervals and press Start. You can first check the buttons without sending likes.',
    faq_title: 'Before you start', faq_debug_q: 'Why the debugging banner?',
    faq_debug_a: 'Pure accepts trusted input. The extension sends it through the browser debugging interface, which causes the system banner. Keep it open and leave DevTools closed during a session.',
    faq_time_q: 'Why can the actual interval be longer?',
    faq_time_a: 'The setting measures time between the starts of actions. Page loading, covered buttons and browser scheduling can increase it. The extension never catches up missed intervals with a burst of clicks.',
    faq_browser_q: 'Which browsers are supported?', faq_browser_a: 'Chrome, Brave, Edge, Opera, Vivaldi and Yandex Browser — Chromium browsers with Manifest V3 support.',
    faq_limits_q: 'Are there limitations?', faq_limits_a: 'Automation may conflict with Pure’s rules. The extension pauses on CAPTCHA or HTTP 401, 403 or 429. It does not bypass site protections.',
    final_title: 'Install the<br>extension'
  };
  const ru = {};
  document.querySelectorAll('[data-i18n],[data-i18n-html],[data-i18n-alt]').forEach(element => {
    const key = element.dataset.i18n || element.dataset.i18nHtml || element.dataset.i18nAlt;
    ru[key] = element.dataset.i18nAlt ? element.alt : element.innerHTML;
  });
  ru.full_alt = 'Pure Auto-Liker: интервалы, местоположение, счётчики и очередь лайков без прокрутки';
  ru.compact_alt = 'Компактное окно Pure Auto-Liker со счётчиками и очередью лайков';
  const demos = [...document.querySelectorAll('.extension-demo')];
  const resizeDemo = wrapper => {
    const frame = wrapper.querySelector('iframe');
    const mobileHero = wrapper.closest('.hero-screen') && matchMedia('(max-width: 600px)').matches;
    const baseWidth = mobileHero ? 380 : Number(wrapper.dataset.width);
    const baseHeight = mobileHero ? 504 : Number(wrapper.dataset.height);
    const scale = Math.min(1, wrapper.clientWidth / baseWidth, wrapper.clientHeight / baseHeight,
      wrapper.clientWidth / frame.width, wrapper.clientHeight / frame.height);
    const x = (wrapper.clientWidth - frame.width * scale) / 2;
    const y = (wrapper.clientHeight - frame.height * scale) / 2;
    frame.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  };
  const observer = new ResizeObserver(entries => entries.forEach(entry => resizeDemo(entry.target)));
  demos.forEach(wrapper => { resizeDemo(wrapper); observer.observe(wrapper); });
  window.addEventListener('message', event => {
    if (event.origin !== location.origin || event.data?.type !== 'pure-demo-size') return;
    const wrapper = demos.find(item => item.querySelector('iframe').contentWindow === event.source);
    if (!wrapper || ![380, 800].includes(event.data.width) || ![504, 600].includes(event.data.height)) return;
    const frame = wrapper.querySelector('iframe');
    const animate = frame.dataset.ready && event.data.animate === true && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    const before = animate ? frame.getBoundingClientRect() : null;
    frame.motion?.cancel();
    frame.width = event.data.width; frame.height = event.data.height;
    frame.dataset.ready = 'true';
    resizeDemo(wrapper);
    wrapper.dataset.view = event.data.width === 380 ? 'compact' : 'full';
    if (!before || !before.width) return;
    const after = frame.getBoundingClientRect();
    if (!after.width) return;
    const dx = before.left + before.width / 2 - after.left - after.width / 2;
    const dy = before.top + before.height / 2 - after.top - after.height / 2;
    const scale = Math.max(.82, Math.min(1.16, before.height / after.height));
    const offset = (1 - scale) / 2;
    const start = `translate(${dx + after.width * offset}px, ${dy + after.height * offset}px) ${frame.style.transform} scale(${scale})`;
    frame.motion = frame.animate([
      { transform: start, opacity: .78 }, { transform: frame.style.transform, opacity: 1 }
    ], { duration: 310, easing: 'cubic-bezier(.2,.8,.2,1)' });
  });
  let motion;
  function animate() {
    if (!window.gsap || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    gsap.registerPlugin(ScrollTrigger);
    motion = gsap.context(() => {
      gsap.from('.hero-copy > *', { y: 22, opacity: 0, stagger: .065, duration: .65, ease: 'power3.out' });
      gsap.from('.feature', { y: 30, opacity: 0, stagger: .09, duration: .6, ease: 'power3.out',
        scrollTrigger: { trigger: '.bento', start: 'top 88%', once: true } });
      gsap.fromTo('.hero-screen', { scale: .97 }, { scale: 1, duration: .6, ease: 'power2.out' });
      document.querySelectorAll('.reveal-text').forEach(paragraph => {
        const words = paragraph.textContent.split(' ');
        paragraph.replaceChildren(...words.flatMap((word, index) => {
          const span = document.createElement('span'); span.textContent = word;
          return index ? [document.createTextNode(' '), span] : [span];
        }));
        gsap.fromTo(paragraph.querySelectorAll('span'), { opacity: .35 }, { opacity: 1, stagger: .1,
          scrollTrigger: { trigger: paragraph, start: 'top 85%', end: 'bottom 45%', scrub: true } });
      });
      gsap.from('.screen-compact', { y: 100, scrollTrigger: { trigger: '.screens-stack', start: 'top 80%', end: 'bottom 60%', scrub: true } });
      if (matchMedia('(min-width: 801px)').matches) ScrollTrigger.create({
        trigger: '.showcase', start: 'top 80px', end: () => '+=' + Math.max(0, document.querySelector('.screens-stack').offsetHeight - document.querySelector('.showcase-copy').offsetHeight),
        pin: '.showcase-copy', pinSpacing: false, invalidateOnRefresh: true
      });
    });
  }
  let lang = new URLSearchParams(location.search).get('lang') || ((navigator.language || '').startsWith('ru') ? 'ru' : 'en');
  function applyLanguage(next) {
    if (motion) motion.revert();
    lang = next === 'en' ? 'en' : 'ru';
    const messages = lang === 'en' ? en : ru;
    document.documentElement.lang = lang;
    document.querySelectorAll('[data-i18n],[data-i18n-html],[data-i18n-alt]').forEach(element => {
      const key = element.dataset.i18n || element.dataset.i18nHtml || element.dataset.i18nAlt;
      if (element.dataset.i18nAlt) element.alt = messages[key] || '';
      else if (element.dataset.i18nHtml || key === 'hero_note') element.innerHTML = messages[key] || '';
      else element.textContent = messages[key] || '';
    });
    document.title = lang === 'ru' ? 'Pure Auto-Liker — автолайки для Pure в Chrome и других браузерах' : 'Pure Auto-Liker — auto-likes for Pure at your pace';
    document.querySelector('#langBtn').textContent = lang === 'ru' ? 'EN' : 'RU';
    const url = new URL(location.href); url.searchParams.set('lang', lang); history.replaceState(null, '', url);
    demos.forEach(wrapper => {
      const frame = wrapper.querySelector('iframe');
      frame.dataset.src ||= frame.getAttribute('src');
      const url = new URL(frame.dataset.src, location.href); url.searchParams.set('lang', lang);
      if (wrapper.closest('.hero-screen') && matchMedia('(max-width: 600px)').matches) url.searchParams.set('compact', '1');
      if (frame.src !== url.href) frame.src = url.href;
      frame.title = lang === 'en' ? 'Pure Auto-Liker — interactive demo' : 'Pure Auto-Liker — интерактивная демонстрация';
    });
    animate();
  }
  document.querySelector('#langBtn').addEventListener('click', () => applyLanguage(lang === 'ru' ? 'en' : 'ru'));
  document.querySelectorAll('.topics a').forEach(link => link.addEventListener('click', () => {
    const target = document.querySelector(link.hash);
    if (target?.tagName === 'DETAILS') target.open = true;
  }));
  applyLanguage(lang);
})();

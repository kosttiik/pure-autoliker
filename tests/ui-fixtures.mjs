const labels = ['🍭 Люблю прогулки по городу и разговоры за кофе', '🫶 Хочется найти близкого человека', '🥨 Напиши, а там посмотрим'];
export function fixture(kind = 'demo', lang = 'ru') {
  const cfg = { pacingSchemaVersion: 4, intervalMs: 60, scrollIntervalMs: 60, distance: 'custom', customCity: lang === 'ru' ? 'Тбилиси' : 'Tbilisi', autoFilters: true, dryRun: false, dailyCap: 0 };
  const snapshot = { onFeed: true, phase: 'stopped', running: false, paused: false, session: 0, today: 0, total: 0, seq: 1, queue: labels.map((label, index) => ({ id: 'example-' + index, label, phase: ['pending', 'confirmed', 'queued'][index], terminal: index === 1 })) };
  if (kind === 'worst') Object.assign(snapshot, {
    phase: 'paused', paused: true, session: 1284, today: 1234567, total: 12345678901,
    currentMode: 'Петропавловск-Камчатский', lastError: lang === 'ru' ? 'Не удалось подключиться к вкладке. Закройте инструменты разработчика, обновите страницу Pure и нажмите «Продолжить».' : 'Could not connect to this tab. Close Developer Tools, refresh the Pure page and press Continue.',
    queue: [
      { id: 'long', label: '🫶 Люблю путешествовать по Камчатке, изучаю архитектуру и фотографирую старые дома в небольших городах', phase: 'error' },
      { id: 'cjk', label: '🥨 Đặng Thị Ngọc Hân 王秀英 👩🏽‍💻', phase: 'pending' },
      { id: 'url', label: '🍭 https://example.com/a-very-long-profile-description-without-spaces', phase: 'confirmed', terminal: true },
      { id: 'missing', label: null, phase: 'queued' }
    ]
  });
  if (kind === 'empty') snapshot.queue = [];
  if (kind === 'one') { snapshot.queue = [snapshot.queue[1]]; snapshot.session = snapshot.today = snapshot.total = 1; }
  if (kind === 'large') snapshot.queue = Array.from({ length: 36 }, (_, index) => ({ id: 'example-' + index, label: labels[index % labels.length], phase: index < 32 ? 'pending' : 'confirmed', terminal: index >= 32 }));
  return { cfg, snapshot };
}

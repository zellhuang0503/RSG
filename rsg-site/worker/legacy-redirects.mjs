// 舊 WordPress 網址的 301 轉址（Search Console 2026-12 回報約 1,100 個 404，幾乎都是這幾類）。
// 只有 wrangler.jsonc 的 run_worker_first 路徑（/events/*、/archives/*）會先進 Worker，
// 其他舊網址（/page/N、/homepage.php…）寫在 scripts/_redirects.base。

// 舊 The Events Calendar 外掛的列表、月曆、分類、標籤與分頁網址，新站只有 /events 一頁行事曆。
const EVENT_VIEWS = new Set(['list', 'month', 'day', 'week', 'today', 'photo', 'map', 'upcoming', 'past', 'page', 'tag', 'category']);

/**
 * 回傳舊網址應轉到的新路徑；不是舊網址就回傳 null。
 * 分類／標籤分頁另外回傳 fallback：新站分頁較少時，該頁不存在就改轉分類首頁。
 * @param {string} rawPath URL 的 pathname（可含百分比編碼）
 * @returns {{to: string, fallback?: string} | null}
 */
export function legacyRedirect(rawPath) {
  let path;
  try { path = decodeURIComponent(rawPath); } catch { return null; }
  const seg = path.split('/').filter(Boolean);
  if (!seg.length) return null;

  // 文章或活動的 RSS：/archives/2941/feed、/events/課程體驗會-6/feed → 去掉 /feed
  if (seg.length >= 2 && seg.at(-1) === 'feed' && (seg[0] === 'archives' || seg[0] === 'events')) {
    return { to: '/' + seg.slice(0, -1).join('/') };
  }

  if (seg[0] === 'events' && seg.length >= 2) {
    // 單日行事曆：/events/2022-12-15
    if (/^\d{4}-\d{2}(-\d{2})?$/.test(seg[1])) return { to: '/events' };
    if (EVENT_VIEWS.has(seg[1])) return { to: '/events' };
    return null;
  }

  // 文章分類／標籤的 WordPress 分頁：/archives/category/X/page/3 → /archives/category/X/3
  if (seg[0] === 'archives' && (seg[1] === 'category' || seg[1] === 'tag') && seg.length >= 4 && seg[3] === 'page') {
    const root = `/archives/${seg[1]}/${seg[2]}`;
    const n = Number(seg[4]);
    if (Number.isInteger(n) && n >= 2) return { to: `${root}/${n}`, fallback: root };
    return { to: root };
  }
  return null;
}

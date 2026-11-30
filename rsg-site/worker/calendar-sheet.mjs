// 課務在 Google 試算表填課程日期，Worker 定期讀取（CSV 匯出網址）寫入 D1。
// 試算表任何一列有錯，整批都不套用，保留上一次成功的資料，避免一個打錯就把報名中的期別取消。
import registrationCourses from '../src/data/registration-courses.json' with { type: 'json' };
import { calendarEvent, todayInTaipei } from '../src/lib/calendar.mjs';

export const SHEET_COLUMNS = ['課程名稱', '開始日期', '結束日期', '地點', '開放報名', '期別', '程度', '上課時間', '費用', '費用備註', '狀態', '內部備註'];
const STATUS = { '': 'open', '顯示': 'open', '開放': 'open', '額滿': 'full', '取消': 'cancelled', '隱藏': 'draft', '籌備中': 'draft' };
const YES = ['是', 'y', 'yes', 'v', '✓', '✔', 'true'];
const NO = ['', '否', 'n', 'no', 'false'];

export function parseCsv(text) {
  const rows = []; let row = [], cell = '', quoted = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const pad = n => String(n).padStart(2, '0');
// 接受 2026-12-12、2026/12/12、2026.12.12、12/12/2026（試算表依地區顯示的格式不同）。
export function parseDay(value) {
  const v = String(value ?? '').trim().replace(/[（(].*?[)）]/g, '').trim();
  let m = v.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/), y, mo, d;
  if (m) [, y, mo, d] = m.map(Number);
  else if ((m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) [, mo, d, y] = m.map(Number);
  else return null;
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  return `${y}-${pad(mo)}-${pad(d)}`;
}
function daysBetween(start, end) {
  const days = [];
  for (let t = Date.parse(start + 'T00:00:00Z'); t <= Date.parse(end + 'T00:00:00Z'); t += 86400000) days.push(new Date(t).toISOString().slice(0, 10));
  return days;
}
const squash = s => String(s).replace(/[\s　・·｜|—\-_,，、:：()（）［］\[\]「」]/g, '').toLowerCase();
export function findCourse(name, courses = registrationCourses) {
  const key = squash(name);
  if (!key) return null;
  const exact = courses.filter(c => squash(c.title) === key);
  if (exact.length === 1) return exact[0];
  const partial = courses.filter(c => squash(c.title).includes(key) || key.includes(squash(c.title)));
  return partial.length === 1 ? partial[0] : null;
}

export function parseSheet(csv, { courses = registrationCourses, now = new Date() } = {}) {
  const rows = parseCsv(csv);
  const header = (rows[0] || []).map(h => h.trim().replace(/[（(].*$/, '').trim());
  const index = Object.fromEntries(SHEET_COLUMNS.map(name => [name, header.indexOf(name)]));
  const missing = ['課程名稱', '開始日期', '結束日期', '開放報名'].filter(name => index[name] < 0);
  if (missing.length) return { fatal: `試算表第一列缺少欄位：${missing.join('、')}（可能是試算表沒有開放連結檢視）`, notices: [], sessions: [], errors: [] };
  const today = todayInTaipei(now);
  const notices = [], sessions = [], errors = [], seen = new Set();
  rows.slice(1).forEach((cells, i) => {
    const rowNumber = i + 2;
    const get = name => (index[name] >= 0 ? String(cells[index[name]] ?? '') : '').trim();
    const title = get('課程名稱');
    if (!cells.some(c => String(c).trim()) || !title) return;
    const fail = message => errors.push({ row: rowNumber, title, message });
    const start = parseDay(get('開始日期'));
    const end = get('結束日期') ? parseDay(get('結束日期')) : start;
    if (!start) return fail('開始日期看不懂，請填 2026/12/12 這種格式');
    if (!end) return fail('結束日期看不懂，請填 2026/12/14 這種格式，一天的課可留空');
    if (end < start) return fail('結束日期早於開始日期');
    if (daysBetween(start, end).length > 31) return fail('課程超過 31 天，請確認日期');
    const statusText = get('狀態');
    if (!(statusText in STATUS)) return fail('狀態請填：顯示、額滿、取消或隱藏');
    const status = STATUS[statusText];
    const register = get('開放報名').toLowerCase();
    if (![...YES, ...NO].includes(register)) return fail('開放報名請填「是」或「否」');
    const venue = get('地點');
    if (YES.includes(register)) {
      const course = findCourse(title, courses);
      if (!course) return fail('開放報名的課程名稱要和官網課程頁同名，找不到對應的課程頁');
      const priceText = get('費用').replace(/[,，\s]|NT\$?|元/gi, '');
      if (priceText && !/^\d+$/.test(priceText)) return fail('費用請只填數字，例如 18800');
      const label = get('期別') || `${start.slice(0, 4)} 年 ${Number(start.slice(5, 7))} 月場次`;
      const id = `rsg-${course.id}-${start.replaceAll('-', '')}`;
      if (seen.has(id)) return fail('同一門課同一天開始的期別重複了');
      seen.add(id);
      const session = {
        id, courseId: course.id, courseTitle: course.title, coursePath: course.path, label,
        level: get('程度'), dates: daysBetween(start, end), timeLabel: get('上課時間') || '上課時間由課務通知',
        venue: venue || '地點由課務通知', price: priceText ? Number(priceText) : null, currency: 'TWD', status,
        sourceUrl: `https://rsg.com.tw${course.path}`, source: 'sheet',
      };
      if (get('費用備註')) session.priceNote = get('費用備註');
      sessions.push(session);
    } else if (status === 'open' && end >= today) {
      notices.push({ id: `sheet-${rowNumber}`, title, start, end, venue });
    }
  });
  return { notices, sessions, errors };
}

async function saveStatus(db, status) {
  await db.prepare(`INSERT INTO calendar_sync_status (id,last_attempt_at,last_success_at,ok,message,errors_json,notice_count,session_count)
    VALUES (1,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET last_attempt_at=excluded.last_attempt_at,
    last_success_at=COALESCE(excluded.last_success_at,calendar_sync_status.last_success_at), ok=excluded.ok, message=excluded.message,
    errors_json=excluded.errors_json, notice_count=COALESCE(excluded.notice_count,calendar_sync_status.notice_count),
    session_count=COALESCE(excluded.session_count,calendar_sync_status.session_count)`)
    .bind(status.at, status.ok ? status.at : null, status.ok ? 1 : 0, status.message, JSON.stringify(status.errors || []), status.notices ?? null, status.sessions ?? null).run();
}

export async function syncCalendarSheet(env, fetcher = fetch, now = new Date()) {
  const db = env.REGISTRATIONS_DB, url = env.CALENDAR_SHEET_CSV_URL;
  if (!db || !url) return { skipped: true };
  const at = now.getTime();
  let csv;
  try {
    const response = await fetcher(url, { redirect: 'follow', headers: { 'User-Agent': 'rsg-calendar-sync/1.0', Accept: 'text/csv' }, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`http_${response.status}`);
    csv = await response.text();
  } catch (error) {
    await saveStatus(db, { at, ok: false, message: `讀不到試算表（${String(error.message || error).slice(0, 60)}）` });
    return { ok: false };
  }
  const result = parseSheet(csv, { now });
  if (result.fatal || result.errors.length) {
    await saveStatus(db, { at, ok: false, message: result.fatal || `有 ${result.errors.length} 列需要修正，這次沒有更新官網`, errors: result.errors });
    return { ok: false, ...result };
  }
  const { results: previous } = await db.prepare("SELECT id, data_json FROM course_sessions WHERE json_extract(data_json,'$.source')='sheet'").all();
  const keep = new Set(result.sessions.map(s => s.id));
  const statements = [
    ...result.sessions.map(s => db.prepare(`INSERT INTO course_sessions (id,course_id,data_json) VALUES (?,?,?)
      ON CONFLICT(id) DO UPDATE SET course_id=excluded.course_id, data_json=excluded.data_json, updated_at=CURRENT_TIMESTAMP
      WHERE course_sessions.data_json<>excluded.data_json`).bind(s.id, s.courseId, JSON.stringify(s))),
    // 從試算表刪掉的期別改成取消（保留資料，已收到的報名仍對得到期別）。
    ...previous.filter(row => !keep.has(row.id) && JSON.parse(row.data_json).status !== 'cancelled').map(row =>
      db.prepare("UPDATE course_sessions SET data_json=json_set(data_json,'$.status','cancelled'), updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(row.id)),
    db.prepare('DELETE FROM calendar_notices'),
    ...result.notices.map(n => db.prepare('INSERT INTO calendar_notices (id,data_json) VALUES (?,?)').bind(n.id, JSON.stringify(n))),
  ];
  await db.batch(statements);
  await saveStatus(db, { at, ok: true, message: '已同步', notices: result.notices.length, sessions: result.sessions.length });
  return { ok: true, ...result };
}

// 試算表成功同步過，才以試算表的公告取代舊站匯入的活動，否則維持原狀。
export async function getSheetNotices(env) {
  if (!env.REGISTRATIONS_DB || !env.CALENDAR_SHEET_CSV_URL) return null;
  try {
    const status = await env.REGISTRATIONS_DB.prepare('SELECT last_success_at FROM calendar_sync_status WHERE id=1').first();
    if (!status?.last_success_at) return null;
    const { results } = await env.REGISTRATIONS_DB.prepare('SELECT data_json FROM calendar_notices').all();
    return results.map(row => JSON.parse(row.data_json)).map(n => calendarEvent({ title: n.title, href: '', start: n.start, end: n.end, allDay: true, venue: n.venue })).filter(Boolean).map(e => ({ ...e, noticeOnly: true }));
  } catch { return null; } // 資料表尚未建立（migration 未套用）時沿用舊資料。
}

export async function getSyncStatus(env) {
  if (!env.REGISTRATIONS_DB) return null;
  try {
    const row = await env.REGISTRATIONS_DB.prepare('SELECT * FROM calendar_sync_status WHERE id=1').first();
    if (!row) return { ok: false, message: '尚未同步過' };
    const time = t => t ? new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', dateStyle: 'short', timeStyle: 'short', hour12: false }).format(new Date(t)) : null;
    return { ok: !!row.ok, message: row.message, lastAttempt: time(row.last_attempt_at), lastSuccess: time(row.last_success_at), errors: JSON.parse(row.errors_json || '[]'), notices: row.notice_count, sessions: row.session_count };
  } catch { return { ok: false, message: '同步功能尚未啟用' }; }
}

# 課程行事曆

- 資料沿用 `content/events/*.md` 的 `start_date`、`end_date`、`all_day`、`venue` 和原網址。無開始日期不推測、不使用文章發佈日補日期。
- `EventCalendar.astro` 是共用元件；`calendar.css` 統一樣式，`scripts/calendar.ts` 負責切換及互動；`lib/calendar.mjs` 集中日期、篩選與跨月規則。
- 以台灣時間判斷今天。預設當月、週一至週日，前往月份不能早於本月。跨日課程逐日顯示，但月份場次只計算一次。
- 只顯示進行中及即將開始的活動。建置時先排除已結束資料，瀏覽器開啟時再篩選；開著的頁面每分鐘及回到分頁時檢查日期／到期變化，有變化才更新。
- 全天活動包含結束日整天；有結束時間的活動過時即排除；缺少結束時間時保留至開始日結束。過去日期格子不列活動。
- 手機保持可橫向滑動的月曆，可切換日期清單。日期清單依本月篩選，不恢復舊資訊卡片或歷史年份區塊。
- 無 JavaScript 時提供建置當下尚未結束的純文字日期清單；自動到期篩選需要 JavaScript。歷史活動內容頁仍保留原網址。
- 驗證：`node --test tests/calendar.test.mjs`（在 rsg-site 執行），再 `npm run build`。

## 新增課程（新站沒有 WordPress 後台）

- 2026-10-09 切換新站後，舊 WordPress「活動」後台新增的資料不會再出現在官網；內容只匯出到 2026-08-13 為止。新課程一律在這裡新增。
- 可在本站報名的課程：加入 `src/data/registration-sessions.json`，並新增一支 `migrations/` 寫入 D1。
- 不在本站報名的日期公告（企業外訓、標題含「(大馬)」的馬來西亞場次）：新增一個 `content/events/*.md`（可複製 `生命專車工作坊-54-大馬.md`），月曆只顯示日期、不連結。（試算表同步啟用後改填試算表，見下方）

## Google 試算表自動同步（2026-11-30 起）

- 試算表：[關係花園｜官網課程行事曆](https://docs.google.com/spreadsheets/d/1zO1wE0sP1HTM5wUskQIZ1YVxeP_6y9DeUk_yyJsVwT8/edit)。須設定「知道連結的任何人可檢視」，Worker 才讀得到；內部備註欄也會被看到，不要寫個資。
- Worker 每 10 分鐘讀 `CALENDAR_SHEET_CSV_URL`（gviz CSV，`gid=1512966004` 是「課程日期」分頁的編號，不是 0；gid 錯會回 400）（`worker/calendar-sheet.mjs`）。同步狀態：`https://rsg.com.tw/api/calendar/sync-status`，會列出哪一列要修。
- 「開放報名＝否」：只在行事曆顯示日期（企業外訓、大馬場次）。成功同步一次後，行事曆的公告改以試算表為準，不再讀 `content/events`。
- 「開放報名＝是」：課程名稱需與官網課程頁同名（`registration-courses.json`），會建立／更新 D1 期別（id `rsg-<課程代碼>-<開始日>`），課程頁期別表、報名表、行事曆同步更新。從試算表刪掉的列改為取消，不會刪資料；用 migration 建的期別不受影響。
- 任何一列有錯整批不套用，保留上次成功的資料。
- 啟用前須先套用 `migrations/0010_calendar_sheet_sync.sql`：`npx wrangler d1 migrations apply rsg-registration --remote`。

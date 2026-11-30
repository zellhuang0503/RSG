import {test,before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {parseCsv,parseDay,parseSheet,findCourse,syncCalendarSheet,getSheetNotices,getSyncStatus} from '../worker/calendar-sheet.mjs';
import worker from '../worker/index.mjs';
import {mergeRegistrationEvents} from '../src/lib/registration.mjs';

const HEADER='課程名稱,開始日期,結束日期,地點,開放報名（是／否）,期別,程度,上課時間,費用,費用備註,狀態（顯示／額滿／取消／隱藏）,內部備註';
const NOW=new Date('2026-11-30T12:00:00+08:00');
const sheet=(...rows)=>[HEADER,...rows].join('\r\n');
const fetchText=text=>async()=>new Response(text);
let mf,db,env;
before(async()=>{
  mf=new Miniflare(convertV4MiniflareOptions({workers:[{name:'sheet-tests',modules:true,script:'export default {fetch(){return new Response("x");}}',compatibilityDate:'2026-09-01',d1Databases:['DB']}]}));
  db=await mf.getD1Database('DB');
  for (const file of ['0001_registration.sql','0010_calendar_sheet_sync.sql'])
    for (const sql of (await readFile(new URL(`../migrations/${file}`,import.meta.url),'utf8')).replace(/^--.*$/gm,'').split(';').filter(s=>s.trim())) await db.prepare(sql).run();
});
after(async()=>{await mf?.dispose();});
beforeEach(async()=>{
  await db.batch(['notification_jobs','registrations','course_sessions','calendar_notices','calendar_sync_status'].map(t=>db.prepare(`DELETE FROM ${t}`)));
  env={REGISTRATIONS_DB:db,CALENDAR_SHEET_CSV_URL:'https://example.test/sheet.csv'};
});

test('parses quoted CSV and the date formats Google Sheets exports',()=>{
  assert.deepEqual(parseCsv('a,"b,c","d ""e"""\r\n1,2,3'),[['a','b,c','d "e"'],['1','2','3']]);
  for (const v of ['2026-12-12','2026/12/12','2026/12/12 (六)','12/12/2026','2026年12月12日']) assert.equal(parseDay(v),'2026-12-12');
  assert.equal(parseDay('2026/2/30'),null);assert.equal(parseDay('12月12日'),null);
});

test('matches registration courses by name, and refuses ambiguous names',()=>{
  assert.equal(findCourse('生命專車工作坊').id,'2061');
  assert.equal(findCourse('舊的不去，新的不來 一日工作坊').id,'7630');
  assert.equal(findCourse('工作坊'),null);
});

test('builds notices and registration sessions from rows',()=>{
  const r=parseSheet(sheet(
    '生命專車工作坊 #54 (大馬),2026/12/12,2026/12/14,,否,,,,,,顯示,Roger 11/30',
    '生命專車工作坊,2027/3/24,2027/3/25,中部民宿,是,第 55 期,二日工作坊,09:30–16:30,"18,800",不含食宿,,',
    '企業外訓,2026/11/02,2026/11/04,,否,,,,,,,',
    ',,,,,,,,,,,',
  ),{now:NOW});
  assert.deepEqual(r.errors,[]);
  assert.deepEqual(r.notices.map(n=>[n.title,n.start,n.end]),[['生命專車工作坊 #54 (大馬)','2026-12-12','2026-12-14']]);
  const [s]=r.sessions;
  assert.equal(s.id,'rsg-2061-20270324');assert.deepEqual(s.dates,['2027-03-24','2027-03-25']);
  assert.equal(s.price,18800);assert.equal(s.priceNote,'不含食宿');assert.equal(s.status,'open');assert.equal(s.coursePath,'/archives/2061');
});

test('reports row errors with row numbers; non-shared sheet is fatal',()=>{
  const r=parseSheet(sheet('某課,明天,,,否,,,,,,,','不存在的課,2027/1/1,,,是,,,,,,,','生命專車工作坊,2027/1/1,,,是,,,,一萬,,,'),{now:NOW});
  assert.deepEqual(r.errors.map(e=>e.row),[2,3,4]);
  assert.ok(parseSheet('<!DOCTYPE html><html>',{now:NOW}).fatal);
});

test('sync writes D1; calendar uses sheet notices and sheet sessions',async()=>{
  const csv=sheet('觀照清理工作坊 #2 (大馬),2026/12/15,2026/12/16,,否,,,,,,,','生命專車工作坊,2027/3/24,2027/3/25,中部民宿,是,第 55 期,,,18800,,,');
  assert.equal((await syncCalendarSheet(env,fetchText(csv),NOW)).ok,true);
  const notices=await getSheetNotices(env);
  assert.deepEqual(notices.map(n=>[n.title,n.start,n.end,n.href]),[['觀照清理工作坊 #2 (大馬)','2026-12-15','2026-12-16','']]);
  const {results}=await db.prepare('SELECT data_json FROM course_sessions').all();
  const sessions=results.map(r=>JSON.parse(r.data_json));
  const events=mergeRegistrationEvents(notices,sessions,NOW);
  assert.ok(events.some(e=>e.href==='/archives/2061#course-registration' && e.start==='2027-03-24'));
  assert.equal((await getSyncStatus(env)).ok,true);
});

test('a bad row changes nothing; a removed row cancels only its sheet session',async()=>{
  await db.prepare('INSERT INTO course_sessions(id,course_id,data_json) VALUES(?,?,?)').bind('manual','7586',JSON.stringify({id:'manual',courseId:'7586',dates:['2099-01-01'],status:'open'})).run();
  await syncCalendarSheet(env,fetchText(sheet('企業外訓,2026/12/7,2026/12/9,,否,,,,,,,','生命專車工作坊,2027/3/24,2027/3/25,,是,第 55 期,,,,,,')),NOW);
  const broken=await syncCalendarSheet(env,fetchText(sheet('企業外訓,2026/12/7,錯,,否,,,,,,,')),NOW);
  assert.equal(broken.ok,false);
  assert.equal((await getSheetNotices(env)).length,1);
  const status=await getSyncStatus(env);assert.equal(status.ok,false);assert.equal(status.errors[0].row,2);assert.ok(status.lastSuccess);
  await syncCalendarSheet(env,fetchText(sheet('企業外訓,2026/12/7,2026/12/9,,否,,,,,,,')),NOW);
  const get=async id=>JSON.parse((await db.prepare('SELECT data_json FROM course_sessions WHERE id=?').bind(id).first()).data_json);
  assert.equal((await get('rsg-2061-20270324')).status,'cancelled');
  assert.equal((await get('manual')).status,'open');
});

test('unreachable sheet keeps the last good data; no sync means legacy calendar stays',async()=>{
  assert.equal(await getSheetNotices(env),null);
  await syncCalendarSheet(env,async()=>new Response('no',{status:404}),NOW);
  assert.equal(await getSheetNotices(env),null);
  assert.match((await getSyncStatus(env)).message,/讀不到試算表/);
});

test('status endpoint answers without a database row',async()=>{
  const response=await worker.fetch(new Request('https://rsg.com.tw/api/calendar/sync-status'),env,{waitUntil(){}});
  assert.equal(response.status,200);assert.equal((await response.json()).message,'尚未同步過');
});

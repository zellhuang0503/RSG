import test from 'node:test';
import assert from 'node:assert/strict';
import { legacyRedirect } from '../worker/legacy-redirects.mjs';

const enc = p => encodeURI(p);

test('舊行事曆的單日、列表、分類、標籤、分頁都轉到 /events', () => {
  for (const p of ['/events/2022-12-15', '/events/2025-05-18/', '/events/list', '/events/list/', '/events/list/page/11/',
    '/events/tag/關係工作坊/page/2/', '/events/category/講座', '/events/category/課程工作坊/list/', '/events/page/2/', '/events/month/']) {
    assert.deepEqual(legacyRedirect(enc(p)), { to: '/events' }, p);
  }
});

test('真正的活動頁與行事曆首頁不轉址', () => {
  for (const p of ['/events', '/events/', '/events/生命專車工作坊', '/events/內在小孩療癒的12堂課-7', '/events/2025除舊工作坊']) {
    assert.equal(legacyRedirect(enc(p)), null, p);
  }
});

test('文章與活動的 /feed 轉回本頁', () => {
  assert.deepEqual(legacyRedirect('/archives/2941/feed'), { to: '/archives/2941' });
  assert.deepEqual(legacyRedirect(enc('/events/課程體驗會-6/feed')), { to: '/events/課程體驗會-6' });
});

test('分類分頁從 /page/N 改成 /N，不存在時退回分類首頁', () => {
  assert.deepEqual(legacyRedirect(enc('/archives/category/學員心得分享-活出角色/page/5')),
    { to: '/archives/category/學員心得分享-活出角色/5', fallback: '/archives/category/學員心得分享-活出角色' });
  assert.deepEqual(legacyRedirect(enc('/archives/category/學員心得分享-活出角色/page/1')), { to: '/archives/category/學員心得分享-活出角色' });
  assert.equal(legacyRedirect(enc('/archives/category/學員心得分享-活出角色')), null);
  assert.equal(legacyRedirect(enc('/archives/category/學員心得分享-活出角色/2')), null);
});

test('壞掉的百分比編碼不會讓 Worker 出錯', () => {
  assert.equal(legacyRedirect('/events/%E0%A4%A'), null);
});

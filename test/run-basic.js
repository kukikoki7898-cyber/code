// 기본판(배포용, …/code/app/) 검사
//   저장소 맨 위를 띄운 뒤: (python3 -m http.server 8765 &) ; node test/run-basic.js http://127.0.0.1:8765/ <스크린샷 폴더>
//   실제 주소: node test/run-basic.js https://kukikoki7898-cyber.github.io/code/ <스크린샷 폴더>
var { chromium } = require('playwright');
var results = [];
function check(name, ok, detail) { results.push((ok ? '통과 ' : '실패 ') + name + (detail !== undefined && detail !== '' ? '  (' + detail + ')' : '')); }
async function toast(p, re) { await p.waitForFunction(function (s) { var t = document.querySelector('.toast'); return t && new RegExp(s).test(t.textContent); }, re.source, { timeout: 15000 }); }

(async function () {
  var site = process.argv[2].replace(/\/?$/, '/'), shots = process.argv[3];
  var b = await chromium.launch();
  var ctx = await b.newContext({ viewport: { width: 1920, height: 1080 }, acceptDownloads: true });
  await ctx.addInitScript(function () { window.__csp = []; document.addEventListener('securitypolicyviolation', function (e) { window.__csp.push(e.violatedDirective + ' ' + e.blockedURI); }); });
  var p = await ctx.newPage(), errs = [], google = [];
  p.on('pageerror', function (e) { errs.push(String(e)); });
  ctx.on('request', function (r) { var u = r.url(); if (/accounts\.google\.com|googleapis\.com\/(drive|v4|oauth2)|sheets\.googleapis|oauth2\.googleapis/.test(u)) google.push(u.slice(0, 60)); });

  // 1. 짧은 주소 → 기본판
  await p.goto(site + '?t=' + Date.now()); await p.waitForSelector('#nc-name');
  check('1. 짧은 주소(…/code/)로 열면 기본판이 열린다', /\/app\/(\?|$)/.test(p.url()), p.url().replace(site, '…/'));
  var build = await p.evaluate(function () { return window.ONE_ROLE_BUILD; });
  check('1-1. 화면 아래 버전에 "기본판" 표시', /기본판/.test(build), build);
  var modal = await p.textContent('.modal');
  check('1-2. 학급 만들기 창에 구글 관련 선택지가 없다', !/구글/.test(modal) && await p.locator('input[name=nc-where], [data-act=gload]').count() === 0, /구글/.test(modal) ? '구글 글자 있음' : '');
  await p.click('[data-act=close]');
  var pick = await p.textContent('#app');
  check('1-3. 학급 고르기 화면에도 구글·저장 방식 버튼이 없다', !/구글|저장 방식/.test(pick) && await p.locator('[data-act=mode], [data-act=gload]').count() === 0);

  // 2. 학급 만들기부터 기록 보관까지
  await p.click('[data-act=newclass]'); await p.waitForSelector('#nc-name');
  await p.fill('#nc-name', '기본반'); await p.fill('#nc-pw', '1234'); await p.click('[data-act=createclass]');
  await p.waitForSelector('#bulk'); await p.fill('#bulk', '김하늘 칠판 지우기\n이바다 우유 나르기 2\n박구름 화분 물 주기');
  await p.click('[data-act=bulkset]'); await p.click('[data-act=saveroster]'); await toast(p, /저장했어요/);
  var tabs = await p.textContent('.tabs');
  check('2. 설정 탭 이름이 "기록 보관 · 비밀번호"', /기록 보관/.test(tabs), tabs.replace(/\s+/g, ' '));
  await p.click('[data-act=tab][data-tab=look]');
  check('2-1. 꾸미기 탭에 구글 관련 내용이 없다', !/구글/.test(await p.textContent('.sheet')));
  await p.click('[data-act=tab][data-tab=class]');
  var cls = await p.textContent('.sheet');
  check('2-2. 기록 보관 탭에 저장 방식 바꾸기·구글 계정이 없다', !/저장 방식 바꾸기|구글 계정|로그아웃/.test(cls) && await p.locator('[data-act=mode], [data-act=logout]').count() === 0);
  check('2-3. 기록 보관 탭에 "어디로도 보내지 않아요"와 개인정보 안내 링크', /어디로도 보내지 않아요/.test(cls) && (await p.getAttribute('.sheet a[href="privacy.html"]', 'href')) === 'privacy.html');
  var dl = await Promise.all([p.waitForEvent('download'), p.click('[data-act=dl][data-sheet="기록"]')]);
  check('2-4. 기록 내려받기가 된다', /김하늘/.test(require('fs').readFileSync(await dl[0].path(), 'utf8')));
  await p.click('[data-act=board]'); await p.waitForSelector('.card');
  await p.click('#card-0'); await p.click('#card-1'); await p.waitForTimeout(800);
  check('2-5. 도장이 찍히고 저장된다', (await p.evaluate(function () { return document.querySelectorAll('#card-0 .slot.on').length + document.querySelectorAll('#card-1 .slot.on').length; })) === 2);
  await p.screenshot({ path: shots + '/basic-board.png' });
  await p.reload(); await p.waitForSelector('.card');
  check('2-6. 새로 고쳐도 기록이 그대로', (await p.evaluate(function () { return document.querySelectorAll('#card-0 .slot.on').length; })) === 1);

  // 3. 구글 쪽 요청이 하나도 없다, 외부 통신은 막힌다
  check('3. 쓰는 동안 구글 로그인·API 요청이 하나도 없다', google.length === 0, google.slice(0, 2).join(' | '));
  var meta = await p.evaluate(function () { var m = document.querySelector('meta[http-equiv="Content-Security-Policy"]'); return m ? m.content : ''; });
  check('3-1. 보안 규칙: 외부 통신 금지 (connect-src \'self\')', /connect-src 'self';/.test(meta) && !/accounts\.google/.test(meta));
  await p.evaluate(function () { return Promise.all([fetch('https://www.googleapis.com/drive/v3/files').catch(function () {}), fetch('https://example.com/x?n=' + encodeURIComponent('김하늘')).catch(function () {})]); });
  await p.waitForTimeout(400);
  var v = await p.evaluate(function () { return window.__csp.slice(); });
  check('3-2. 구글 API로도, 다른 주소로도 보내려 하면 브라우저가 막는다', v.some(function (x) { return /connect-src https:\/\/www\.googleapis\.com/.test(x); }) && v.some(function (x) { return /connect-src https:\/\/example\.com/.test(x); }), v.join(' | '));
  check('3-3. 앱 기능은 보안 규칙에 막히지 않았다 (위 두 시험 외 위반 없음)', v.length === 2, v.length + '건');
  var pr = await ctx.newPage(); await pr.goto(site + 'app/privacy.html');
  var prt = await pr.textContent('main');
  check('3-4. 기본판 개인정보 안내: 로그인 없음, 설정 잠금 번호 설명, 구글 로그인 이야기 없음', /로그인이 없고/.test(prt) && /설정 화면 잠금 번호/.test(prt) && !/구글 로그인|구글 드라이브/.test(prt));
  await pr.close();

  // 4. 같은 기기에서 선생님이 구글판을 쓰는 경우
  var c2 = await b.newContext({ viewport: { width: 1600, height: 900 } }), q = await c2.newPage();
  await q.goto(site + 'app/'); await q.evaluate(function () { localStorage.setItem('or_mode', 'google'); localStorage.setItem('or_email', 'teacher@example.com'); });
  await q.reload(); await q.waitForSelector('#nc-name');
  check('4. 같은 기기에 구글판 설정이 있어도 기본판은 로그인 없이 열린다', await q.locator('#or-login').count() === 0);
  await q.fill('#nc-name', '같은기기반'); await q.fill('#nc-pw', '1234'); await q.click('[data-act=createclass]'); await q.waitForSelector('#bulk');
  var keep = await q.evaluate(function () { return [localStorage.getItem('or_mode'), localStorage.getItem('or_email')]; });
  check('4-1. 기본판을 써도 선생님의 구글판 설정을 덮어쓰지 않는다', keep[0] === 'google' && keep[1] === 'teacher@example.com', keep.join(','));
  await q.goto(site + '?g');
  var gUrl = q.url();
  check('4-2. …/code/?g 는 그대로 구글판으로 간다', /\/docs\/\?g/.test(gUrl), gUrl.replace(site, '…/'));
  await c2.close();

  // 5. 인터넷 없이 열기
  var ready = await p.evaluate(function () { return navigator.serviceWorker ? navigator.serviceWorker.ready.then(function () { return new Promise(function (r) { setTimeout(function () { r(!!navigator.serviceWorker.controller); }, 1500); }); }) : false; });
  await p.goto(site + 'app/'); await p.waitForSelector('.card');
  await ctx.setOffline(true);
  var off1 = await p.reload({ timeout: 10000 }).then(function () { return p.waitForSelector('.card', { timeout: 8000 }); }).then(function () { return 'ok'; }, function (e) { return String(e).split('\n')[0]; });
  check('5. 인터넷이 끊긴 채 새로 고쳐도 기본판이 열린다', off1 === 'ok', off1 + (ready ? '' : ' / 서비스 워커 연결 전'));
  var off2 = await p.goto(site, { timeout: 10000 }).then(function () { return p.waitForSelector('.card', { timeout: 8000 }); }).then(function () { return 'ok'; }, function (e) { return String(e).split('\n')[0]; });
  check('5-1. 인터넷이 끊긴 채 짧은 주소로 열어도 열린다', off2 === 'ok', off2);
  await ctx.setOffline(false);

  check('오류 없음', errs.length === 0, errs.join(' | '));
  console.log(results.join('\n'));
  await b.close();
  process.exit(results.some(function (x) { return x.indexOf('실패') === 0; }) ? 1 : 0);
})().catch(function (e) { console.log(results.join('\n')); console.error(String(e).split('\n')[0]); process.exit(2); });

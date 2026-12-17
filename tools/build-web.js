// 웹 버전을 만든다: node tools/build-web.js
//   docs/index.html : 구글 로그인을 고를 수 있는 판 (만든 선생님용, …/code/docs/?g)
//   app/index.html  : 기본판. 구글 기능이 없고, 이 기기에만 저장한다 (게시판에 배포하는 판, …/code/app/)
//   검사용: node tools/build-web.js --mock <출력 파일>   (가짜 구글 서버를 끼워 넣은 구글판)
var fs = require('fs'), path = require('path');
var root = path.join(__dirname, '..');
var read = function (f) { return fs.readFileSync(path.join(root, f), 'utf8'); };
var mi = process.argv.indexOf('--mock'), mock = mi > 0;

var source = read('apps-script/Index.html');
var boot = '<script>var BOOT = <?!= boot ?>;</script>';
if (source.indexOf(boot) < 0) throw new Error('Index.html 에서 BOOT 줄을 찾지 못했습니다.');
var code = read('apps-script/Code.gs');
if (/<\/script/i.test(code)) throw new Error('Code.gs 안에 </script 가 있으면 안 됩니다.');
var stamp = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 16).replace('T', ' ');

// 인터넷이 끊겨도 앱이 열리도록 서비스 워커를 등록한다. 저장소 맨 위(…/code/)를 함께 맡도록 위 폴더 것을 먼저 쓰고, 없으면 이 폴더 것을 쓴다.
var SW = '<script>if (window.navigator && navigator.serviceWorker && (location.protocol === "https:" || /^(localhost|127\\.0\\.0\\.1)$/.test(location.hostname))) {' +
  ' navigator.serviceWorker.register("../sw.js", { scope: "../" }).catch(function () { return navigator.serviceWorker.register("sw.js"); }).catch(function () {}); }</script>';

// 브라우저 보안 규칙
var CSP_GOOGLE = [   // 구글판: 정보를 보낼 수 있는 곳을 구글 주소로만 제한
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://accounts.google.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com",
  "font-src https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "connect-src https://www.googleapis.com https://sheets.googleapis.com https://oauth2.googleapis.com https://accounts.google.com",
  "frame-src https://accounts.google.com",
  "object-src 'none'", "base-uri 'none'", "form-action 'none'"
].join('; ');
var CSP_BASIC = [    // 기본판: 어떤 외부 주소와도 통신할 수 없다 (글꼴을 받아 오는 것만 허용)
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "frame-src 'none'",
  "object-src 'none'", "base-uri 'none'", "form-action 'none'"
].join('; ');

function build(kind) {   // kind: 'mock' | 'google' | 'basic'
  var parts = [];
  if (kind === 'mock') parts.push('<script>window.ONE_ROLE_CONFIG = { clientId: "mock" };</script>\n<script>' + read('test/mock-google.js') + '</script>');
  if (kind === 'google') parts.push('<script src="config.js"></script>\n<script src="https://accounts.google.com/gsi/client" async defer></script>');
  if (kind === 'basic') parts.push('<script>window.ONE_ROLE_CONFIG = { basic: true };</script>');
  parts.push('<script>window.ONE_ROLE_BUILD = "' + stamp + (kind === 'basic' ? ' 기본판' : '') + '";</script>');
  parts.push('<script>\n' + code + '\n</script>');
  parts.push('<script>\n' + read('web/adapter.js') + '\n</script>');
  parts.push('<script>var BOOT = { c: (location.search.match(/[?&]c=([a-z0-9]+)/) || [])[1] || "", url: location.origin + location.pathname, web: true' +
    (kind === 'basic' ? ', basic: true' : '') + ' };</script>');
  if (kind !== 'mock') parts.push(SW);
  var html = source.replace(boot, function () { return parts.join('\n'); });
  html = html.replace('<meta charset="utf-8">', '<meta charset="utf-8">\n' +
    (kind === 'mock' ? '' : '<meta http-equiv="Content-Security-Policy" content="' + (kind === 'basic' ? CSP_BASIC : CSP_GOOGLE) + '">\n') +
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>우리 반 1인 1역</title>' +
    (kind === 'mock' ? '' : '\n<link rel="manifest" href="manifest.json">\n<link rel="icon" href="icon.svg">\n<meta name="theme-color" content="#f6ecd2">'));
  // 기본판 안전 확인: 구글 로그인 스크립트와 설정 파일을 불러오지 않고, 외부 통신을 막는 보안 규칙과 기본판 표시가 들어 있어야 한다.
  // (웹 연결부 코드 안에 구글 주소 글자가 남아 있지만, 기본판은 늘 이 기기에 저장하고 보안 규칙이 외부 통신을 막는다)
  if (kind === 'basic' && (/<script src=/.test(html) || html.indexOf("connect-src 'self'") < 0 || html.indexOf('basic: true') < 0))
    throw new Error('기본판 안전 확인 실패');
  return html;
}

if (mock) {
  fs.writeFileSync(process.argv[mi + 1], build('mock'));
} else {
  fs.writeFileSync(path.join(root, 'docs/index.html'), build('google'));
  if (!fs.existsSync(path.join(root, 'docs/config.js'))) fs.copyFileSync(path.join(root, 'web/config.js'), path.join(root, 'docs/config.js'));
  if (!fs.existsSync(path.join(root, 'app'))) fs.mkdirSync(path.join(root, 'app'));
  fs.writeFileSync(path.join(root, 'app/index.html'), build('basic'));
  ['manifest.json', 'icon.svg'].forEach(function (f) { fs.copyFileSync(path.join(root, 'docs', f), path.join(root, 'app', f)); });
  console.log('만들었습니다: docs/index.html (구글판), app/index.html (기본판)');
}

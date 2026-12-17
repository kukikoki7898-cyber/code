// "왜 만들었을까요" 소개 영상을 만든다: node tools/video/render.js <출력.mp4> [미리보기 사진 폴더]
// why.html 의 render(t) 로 한 장면씩 그려 찍고, ffmpeg 로 MP4(H.264)로 묶는다. 1920x1080, 30fps, 소리 없음.
var { chromium } = require('playwright');
var path = require('path'), fs = require('fs'), os = require('os'), cp = require('child_process');
(async function () {
  var out = path.resolve(process.argv[2]), peek = process.argv[3];
  var FPS = 30, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'why-'));
  var b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 });
  await p.goto('file://' + path.join(__dirname, 'why.html'));
  await p.evaluate(function () { return document.fonts.ready; });
  await p.waitForTimeout(800);
  var D = await p.evaluate(function () { return window.DURATION; }), n = Math.round(D * FPS);
  for (var i = 0; i < n; i++) {
    await p.evaluate(function (t) { window.render(t); }, i / FPS);
    await p.screenshot({ path: path.join(dir, ('0000' + i).slice(-5) + '.jpg'), type: 'jpeg', quality: 92 });
    if (peek && i % (FPS * 3) === FPS) fs.copyFileSync(path.join(dir, ('0000' + i).slice(-5) + '.jpg'), path.join(peek, 'peek-' + (i / FPS).toFixed(0) + 's.jpg'));
  }
  await b.close();
  cp.execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', path.join(dir, '%05d.jpg'),
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out]);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('만들었습니다: ' + out + ' (' + Math.round(fs.statSync(out).size / 1024) + 'KB, ' + D + '초)');
})().catch(function (e) { console.error(e); process.exit(1); });

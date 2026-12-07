const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

const OUT_PNG = path.resolve('build/icon.png');

const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="bgGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#191d27" />
      <stop offset="100%" stop-color="#12151d" />
    </linearGradient>
    <clipPath id="cardClip">
      <rect x="236" y="276" width="552" height="472" rx="68" />
    </clipPath>
    <clipPath id="leftHalf">
      <rect x="236" y="276" width="276" height="472" />
    </clipPath>
    <clipPath id="rightHalf">
      <rect x="512" y="276" width="276" height="472" />
    </clipPath>
  </defs>

  <!-- Outer flat squircle -->
  <rect x="96" y="96" width="832" height="832" rx="186" fill="url(#bgGrad)" stroke="#ffffff" stroke-opacity="0.08" stroke-width="4" />

  <!-- Split-curtain image card -->
  <g clip-path="url(#cardClip)">
    <!-- Left half: cool slate-blue flat sky + sun + geometric mountain -->
    <g clip-path="url(#leftHalf)">
      <rect x="236" y="276" width="276" height="472" fill="#172542" />
      <circle cx="348" cy="382" r="38" fill="#7dd3fc" />
      <polygon points="220,748 446,436 620,748" fill="#38bdf8" />
      <polygon points="446,436 512,554 512,748 340,748" fill="#0284c7" />
      <polygon points="220,748 330,540 436,748" fill="#0ea5e9" opacity="0.88" />
    </g>

    <!-- Right half: flat emerald-slate + seamless mountain continuation -->
    <g clip-path="url(#rightHalf)">
      <rect x="512" y="276" width="276" height="472" fill="#112e2b" />
      <polygon points="220,748 446,436 620,748" fill="#34d399" />
      <polygon points="446,436 740,748 512,748" fill="#059669" />
      <polygon points="540,748 672,518 810,748" fill="#10b981" />
    </g>
  </g>

  <!-- Clean flat card border -->
  <rect x="236" y="276" width="552" height="472" rx="68" fill="none" stroke="#334155" stroke-width="12" />

  <!-- Flat vertical split-curtain line -->
  <line x1="512" y1="228" x2="512" y2="796" stroke="#f8fafc" stroke-width="20" stroke-linecap="round" />

  <!-- Minimalist flat circular slider knob -->
  <circle cx="512" cy="512" r="54" fill="#141820" />
  <circle cx="512" cy="512" r="42" fill="#f8fafc" />
  <polyline points="501,497 487,512 501,527" fill="none" stroke="#141820" stroke-width="9" stroke-linecap="round" stroke-linejoin="round" />
  <polyline points="523,497 537,512 523,527" fill="none" stroke="#141820" stroke-width="9" stroke-linecap="round" stroke-linejoin="round" />
</svg>`;

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1024,
    height: 1024,
    show: false,
    webPreferences: {
      offscreen: true
    }
  });

  const html = `<!doctype html>
<html>
  <body style="margin:0;background:transparent;">
    <canvas id="c" width="1024" height="1024"></canvas>
    <script>
      window.renderSvgToPng = (svgText) => new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.getElementById('c');
          const ctx = canvas.getContext('2d');
          ctx.clearRect(0, 0, 1024, 1024);
          ctx.drawImage(img, 0, 0, 1024, 1024);
          resolve(canvas.toDataURL('image/png'));
        };
        img.onerror = (e) => reject(new Error('SVG load failed'));
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgText);
      });
    </script>
  </body>
</html>`;

  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  const dataUrl = await win.webContents.executeJavaScript(
    `window.renderSvgToPng(${JSON.stringify(ICON_SVG)})`
  );
  const base64 = dataUrl.replace(/^data:image\/png;base64,/, '');
  const buf = Buffer.from(base64, 'base64');

  fs.mkdirSync(path.dirname(OUT_PNG), { recursive: true });
  fs.writeFileSync(OUT_PNG, buf);
  console.log(`Generated flat icon: ${OUT_PNG} (${buf.length} bytes)`);
  app.exit(0);
});

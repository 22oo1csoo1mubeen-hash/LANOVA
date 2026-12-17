import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const frontendRoot = path.resolve(__dirname, '..');

function fail(message) {
  console.error(`[verify-frontend] ERROR: ${message}`);
  process.exit(1);
}

// 1. Verify index.html structure (prevents mobile desktop-mode regressions)
const indexHtmlPath = path.join(frontendRoot, 'index.html');
if (!fs.existsSync(indexHtmlPath)) {
  fail('Missing frontend/index.html');
}
const indexHtml = fs.readFileSync(indexHtmlPath, 'utf8');
const requiredHtmlSnippets = [
  '<head>',
  '</head>',
  'name="viewport"',
  'width=device-width',
  '<title>',
  '/logo.png',
  '/manifest.webmanifest',
];
for (const snippet of requiredHtmlSnippets) {
  if (!indexHtml.includes(snippet)) {
    fail(`frontend/index.html is missing required snippet: ${snippet}`);
  }
}

// 2. Verify required public assets and manifest JSON
for (const relPath of ['public/logo.png', 'public/manifest.webmanifest', 'public/sw.js']) {
  const fullPath = path.join(frontendRoot, relPath);
  if (!fs.existsSync(fullPath)) {
    fail(`Missing required asset: ${relPath}`);
  }
}

const manifest = JSON.parse(
  fs.readFileSync(path.join(frontendRoot, 'public/manifest.webmanifest'), 'utf8')
);
if (!Array.isArray(manifest.icons) || !manifest.icons.some((icon) => icon.src === '/logo.png')) {
  fail('public/manifest.webmanifest must reference /logo.png');
}

// 3. Verify SocketContext does not reintroduce focus/blur WebSocket flapping
const socketContext = fs.readFileSync(
  path.join(frontendRoot, 'src/context/SocketContext.jsx'),
  'utf8'
);
if (socketContext.includes("addEventListener('blur'") || socketContext.includes('document.hasFocus')) {
  fail('SocketContext.jsx must not use window blur or document.hasFocus() (causes mobile/desktop online/offline flapping)');
}

console.log('[verify-frontend] All HTML, PWA asset, and SocketContext guards passed.');

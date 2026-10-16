// Development-only data boundary for the actual popup. Never included in extension releases.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixture } from './ui-fixtures.mjs';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (url.pathname === '/preview') {
      const lang = url.searchParams.get('lang') === 'en' ? 'en' : 'ru';
      const data = fixture(url.searchParams.get('data') || 'demo', lang);
      let html = await readFile(resolve(root, 'src/popup.html'), 'utf8');
      const stub = `<base href="/src/"><script>
Object.defineProperty(navigator, 'language', {value:${JSON.stringify(lang)}});
const data=${JSON.stringify(data)}, noop=()=>{};
window.chrome={storage:{local:{get:(keys,cb)=>queueMicrotask(()=>cb({cfg:data.cfg,popupCompact:false})),set:noop}},tabs:{query:(filter,cb)=>cb([{id:1}])},runtime:{lastError:null,sendMessage:(msg,cb)=>queueMicrotask(()=>cb?.(msg.cmd==='config.save'?{ok:true}:data.snapshot)),connect:()=>({onMessage:{addListener:noop},onDisconnect:{addListener:noop}})}};
</script>`;
      html = html.replace('<head>', '<head>' + stub);
      const controls = `<aside style="position:fixed;top:610px;left:16px;display:flex;gap:8px;font:12px system-ui;z-index:20">${['demo','worst','empty','one','large'].map(kind => `<a style="padding:6px;background:#ddd;color:#222" href="/preview?lang=${lang}&data=${kind}">${kind==='demo'?'Demo data':kind==='worst'?'Worst case':kind}</a>`).join('')}</aside>`;
      html = html.replace('</body>', controls + '</body>');
      response.writeHead(200, { 'Content-Type': 'text/html' }); response.end(html); return;
    }
    const relative = url.pathname.startsWith('/site/demo/') ? '/dist/demo/' + url.pathname.slice('/site/demo/'.length) : url.pathname;
    const path = resolve(root, '.' + decodeURIComponent(relative));
    if (!path.startsWith(root + '/')) { response.writeHead(403).end(); return; }
    const content = await readFile(path);
    response.writeHead(200, { 'Content-Type': mime[extname(path)] || 'application/octet-stream' }); response.end(content);
  } catch { response.writeHead(404).end(); }
});
server.listen(8976, '127.0.0.1', () => console.log('Preview: http://127.0.0.1:8976/preview'));

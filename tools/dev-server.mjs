/**
 * 本地开发服务器（单进程，不需要 wrangler）
 *
 * 用法：node tools/dev-server.mjs [端口，默认 8765]
 *
 * 同时承担两件事：
 *   1. 前端：用 **Vite 中间件模式**编译并托管（TSX / HMR 都能用）
 *   2. /api/*：直接调用 worker/index.ts 的 handleRequest（进程内）
 *
 * 与 `npm run dev` 的区别：那条路把 /api 代理到 localhost:8787，需要另起
 * `wrangler dev`；这里把 Worker 直接跑在 Node 进程里，一条命令即可。
 * 取数层环境无关（全局 fetch + getSetCookie），故无需 wrangler。
 */

import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

import { createServer as createViteServer } from 'vite';

import { handleRequest } from '../worker/index.ts';

const PORT = Number(process.argv[2]) || 8765;
const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** 把 Node 的请求转成 Web Request，交给 Worker */
async function handleApi(req, res) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const url = `http://localhost:${PORT}${req.url}`;
  const request = new Request(url, { method: req.method, headers: req.headers, body });
  const response = await handleRequest(request, { ACCESS_TOKEN: process.env.ACCESS_TOKEN }, {});
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}

// Vite 的中间件模式：由它负责编译 TSX、处理模块解析与 HMR
const vite = await createViteServer({
  root: ROOT,
  server: { middlewareMode: true },
  appType: 'spa',
});

const server = createServer((req, res) => {
  if (req.url.startsWith('/api/')) {
    handleApi(req, res).catch((e) => {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }).end(`500 ${e}`);
    });
    return;
  }
  vite.middlewares(req, res, () => {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('404 Not Found');
  });
});

server.listen(PORT, () => {
  console.log(`rail-transfer 开发服务器： http://localhost:${PORT}`);
  console.log(`  前端：Vite 中间件（TSX 编译 + HMR）`);
  console.log(`  接口：/api/* → worker/index.ts（进程内调用，无需 wrangler）`);
});

// Ctrl-C 时关掉 Vite，避免 HMR 文件监听残留
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    vite.close().finally(() => process.exit(0));
  });
}

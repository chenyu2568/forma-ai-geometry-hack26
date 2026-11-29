#!/usr/bin/env node
'use strict';

/*
 * End-to-end smoke test: starts server.js with the mock codex app-server,
 * then drives the HTTP API + SSE stream and asserts the happy paths.
 */

const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const TEST_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'forma-smoke-'));
const PROJECTS = path.join(TEST_ROOT, 'projects');
const OUTSIDE = path.join(TEST_ROOT, 'outside');
const TEST_CODEX_HOME = path.join(TEST_ROOT, 'codex-home');
const PORT = 14321;
const BASE = `http://127.0.0.1:${PORT}`;

let passed = 0;
let failed = 0;

function check(name, ok, extra = '') {
  if (ok) {
    passed++;
    console.log(`  PASS  ${name}`);
  } else {
    failed++;
    console.log(`  FAIL  ${name}${extra ? ` — ${extra}` : ''}`);
  }
}

function httpJson(method, pathname, body) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request(
      {
        host: '127.0.0.1',
        port: PORT,
        path: pathname,
        method,
        headers: data
          ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }
          : {},
      },
      (res) => {
        let buf = '';
        res.on('data', (c) => (buf += c));
        res.on('end', () => {
          try {
            resolve(JSON.parse(buf));
          } catch {
            reject(new Error(`bad json from ${pathname}: ${buf.slice(0, 200)}`));
          }
        });
      }
    );
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

function httpJsonRaw(method, pathname, contentType, rawBody) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: PORT,
        path: pathname,
        method,
        headers: {
          'Content-Type': contentType,
          'Content-Length': Buffer.byteLength(rawBody),
        },
      },
      (res) => {
        let buf = '';
        res.on('data', (c) => (buf += c));
        res.on('end', () => {
          try {
            resolve(JSON.parse(buf));
          } catch {
            reject(new Error(`bad json from ${pathname}: ${buf.slice(0, 200)}`));
          }
        });
      }
    );
    req.on('error', reject);
    req.write(rawBody);
    req.end();
  });
}

function httpGetRaw(pathname) {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port: PORT, path: pathname }, (res) => {
        let buf = '';
        res.on('data', (c) => (buf += c));
        res.on('end', () => resolve({ status: res.statusCode, body: buf, headers: res.headers }));
      })
      .on('error', reject);
  });
}

function multipart(fields) {
  const boundary = '----codexWebTest' + Date.now();
  const chunks = [];
  for (const [name, value] of Object.entries(fields)) {
    if (value && value.file) {
      chunks.push(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="${value.name}"\r\nContent-Type: ${value.type}\r\n\r\n`
      );
      chunks.push(Buffer.from(value.content));
      chunks.push('\r\n');
    } else {
      chunks.push(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`);
    }
  }
  chunks.push(`--${boundary}--\r\n`);
  const body = Buffer.concat(chunks.map((c) => (Buffer.isBuffer(c) ? c : Buffer.from(c))));
  return { boundary, body };
}

class SSECollector {
  constructor(url, timeoutMs) {
    this.events = [];
    this.closed = false;
    this.done = new Promise((resolve) => {
      this._resolve = resolve;
    });
    this.req = http.get(url, (res) => {
      res.setEncoding('utf8');
      let buffer = '';
      res.on('data', (chunk) => {
        buffer += chunk;
        let idx;
        while ((idx = buffer.indexOf('\n\n')) !== -1) {
          const block = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          const lines = block.split('\n');
          let event = 'message';
          const dataLines = [];
          for (const line of lines) {
            if (line.startsWith('event: ')) event = line.slice(7).trim();
            else if (line.startsWith('data: ')) dataLines.push(line.slice(6));
            else if (line.startsWith(':')) continue;
          }
          if (dataLines.length) {
            try {
              this.events.push({ event, data: JSON.parse(dataLines.join('\n')) });
            } catch {
              this.events.push({ event, raw: dataLines.join('\n') });
            }
          }
        }
      });
    });
    this.timer = setTimeout(() => this.close(), timeoutMs);
    this.req.on('error', () => this.close());
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    this.req.destroy();
    this._resolve();
  }

  async waitForEvent(name, predicate = () => true) {
    const start = Date.now();
    while (Date.now() - start < 20000) {
      const found = this.events.find((e) => e.event === name && predicate(e.data));
      if (found) return found;
      await sleep(100);
    }
    return null;
  }

  count(name) {
    return this.events.filter((e) => e.event === name).length;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitHealth(timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const h = await httpJson('GET', '/api/health');
      if (h.status === 'ready') return h;
    } catch {
      // server not up yet
    }
    await sleep(300);
  }
  throw new Error('server did not become ready');
}

async function main() {
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    cwd: ROOT,
    env: {
      ...process.env,
      CODEX_BIN: process.execPath,
      CODEX_EXTRA_ARGS: path.join('test', 'mock-codex.js'),
      CODEX_WEB_PORT: String(PORT),
      CODEX_WEB_HOST: '127.0.0.1',
      CODEX_DEFAULT_CWD: PROJECTS,
      AGENT_ALLOW_RAW_SHELL: '1',
      CODEX_PROJECTS_ROOT: PROJECTS,
      CODEX_HOME: TEST_CODEX_HOME,
      CODEX_RPC_TIMEOUT_MS: '10000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  child.stdout.on('data', (d) => (serverLog += d));
  child.stderr.on('data', (d) => (serverLog += d));
  let collector = null;
  let fakeModelsServer = null;

  try {
    console.log('等待后端就绪…');
    const health = await waitHealth();
    check('health ready', health.status === 'ready', JSON.stringify(health));

    collector = new SSECollector(`${BASE}/events`, 30000);
    // Wait a moment for the snapshot to flush so later events are not dropped.
    await sleep(300);

    const account = await httpJson('GET', '/api/account');
    check('account read returns null account', account.account === null);

    const models = await httpJson('GET', '/api/models');
    check('models listed', Array.isArray(models.data) && models.data.length > 0);

    const created = await httpJson('POST', '/api/threads', {
      cwd: PROJECTS,
      model: 'gpt-test',
    });
    const threadId = created.thread?.id;
    check('thread/start returns thread id', typeof threadId === 'string' && threadId.startsWith('thr_'));

    const turn = await httpJson('POST', `/api/threads/${threadId}/turns`, { input: 'say hello' });
    check('turn/start returns turn id', typeof turn.turn?.id === 'string');

    const completed = await collector.waitForEvent(
      'notification',
      (d) => d.method === 'turn/completed' && d.params?.threadId === threadId
    );
    check('turn completed event received', !!completed);

    const msgCompleted = await collector.waitForEvent(
      'notification',
      (d) => d.method === 'item/completed' && d.params?.item?.type === 'agentMessage'
    );
    check(
      'agent message final text',
      !!msgCompleted && msgCompleted.data.params.item.text.includes('mock codex'),
      msgCompleted ? msgCompleted.data.params.item.text : 'missing'
    );

    const threads = await httpJson('GET', '/api/threads');
    check('thread/list contains created thread', (threads.data || []).some((t) => t.id === threadId));

    // --- file upload ---
    const up1 = multipart({
      cwd: PROJECTS,
      files: { file: true, name: 'hello.txt', type: 'text/plain', content: '42' },
    });
    const upRes1 = await httpJsonRaw('POST', '/api/upload', `multipart/form-data; boundary=${up1.boundary}`, up1.body);
    check(
      '上传成功并返回路径',
      Array.isArray(upRes1.files) && upRes1.files.length === 1 && /hello\.txt$/.test(upRes1.files[0].name),
      JSON.stringify(upRes1).slice(0, 200)
    );
    check(
      '默认保存到项目临时目录',
      (upRes1.files?.[0]?.path || '').startsWith(path.join(PROJECTS, '.codex-uploads') + path.sep),
      upRes1.files?.[0]?.path
    );

    const up2 = multipart({
      cwd: PROJECTS,
      files: { file: true, name: '../evil.txt', type: 'text/plain', content: 'x' },
    });
    const upRes2 = await httpJsonRaw('POST', '/api/upload', `multipart/form-data; boundary=${up2.boundary}`, up2.body);
    check(
      '路径穿越文件名被清洗',
      upRes2.files?.[0]?.name === '.._evil.txt' && !upRes2.files[0].path.includes('/../'),
      JSON.stringify(upRes2).slice(0, 200)
    );

    // --- projects / workspaces ---
    const projList1 = await httpJson('GET', '/api/projects');
    check('项目列表接口正常', Array.isArray(projList1.data));
    const projName = `测试项目-${Date.now()}`;
    const proj1 = await httpJson('POST', '/api/projects', { name: projName });
    check(
      '创建项目返回路径且 existed=false',
      !!proj1.path && proj1.existed === false,
      JSON.stringify(proj1)
    );
    const proj2 = await httpJson('POST', '/api/projects', { name: projName });
    check('重复创建返回 existed=true', proj2.existed === true);
    const projList2 = await httpJson('GET', '/api/projects');
    check('项目出现在项目列表', (projList2.data || []).some((p) => p.name === projName));
    const badProj = await httpJson('POST', '/api/projects', { name: '../x' });
    check(
      '危险项目名被清洗且无路径穿越',
      badProj.name === '.._x' && !badProj.path.includes('/../'),
      JSON.stringify(badProj).slice(0, 160)
    );

    // --- file explorer ---
    const fsList1 = await httpJson('GET', `/api/fs/list?path=${encodeURIComponent(proj1.path)}`);
    check('资源管理器列出空项目', Array.isArray(fsList1.entries));
    const testFile = path.join(proj1.path, 'notes.txt');
    fs.writeFileSync(testFile, 'hello fs');
    const fsList2 = await httpJson('GET', `/api/fs/list?path=${encodeURIComponent(proj1.path)}`);
    check(
      '资源管理器包含新文件',
      (fsList2.entries || []).some((e) => e.name === 'notes.txt' && e.type === 'file')
    );
    const dl = await httpGetRaw(`/api/fs/read?path=${encodeURIComponent(testFile)}`);
    check('文件下载内容正确', dl.status === 200 && dl.body === 'hello fs', `${dl.status}: ${dl.body.slice(0, 80)}`);
    fs.mkdirSync(OUTSIDE);
    fs.copyFileSync(path.join(ROOT, 'demo', 'box.glb'), path.join(OUTSIDE, 'box.glb'));
    const fsBad = await httpJson('GET', '/api/fs/list?path=' + encodeURIComponent(OUTSIDE));
    check('越界路径被拒绝', !!fsBad.error, JSON.stringify(fsBad).slice(0, 120));

    let geometryOutside = path.relative(proj1.path, path.join(OUTSIDE, 'box.glb'));
    const outsideLink = path.join(proj1.path, 'outside-link');
    try {
      fs.symlinkSync(OUTSIDE, outsideLink, process.platform === 'win32' ? 'junction' : 'dir');
      const linkBad = await httpJson('GET', '/api/fs/read?path=' + encodeURIComponent(path.join(outsideLink, 'box.glb')));
      check('拒绝工作区外符号链接', !!linkBad.error);
      geometryOutside = 'outside-link/box.glb';
    } catch (err) {
      if (!['EPERM', 'EACCES'].includes(err.code)) throw err;
      console.log('  SKIP  当前系统禁止创建测试符号链接');
    }
    const badCwd = await httpJson('POST', '/api/threads', { cwd: OUTSIDE });
    check('拒绝越界会话目录', !!badCwd.error);
    const badUp = multipart({cwd:OUTSIDE, files:{file:true,name:'outside.txt',type:'text/plain',content:'x'}});
    const badUpRes = await httpJsonRaw('POST','/api/upload',`multipart/form-data; boundary=${badUp.boundary}`,badUp.body);
    check('拒绝越界上传', !!badUpRes.error);
    const foreign = await fetch(BASE+'/api/health',{headers:{Origin:'https://foreign.invalid'}});
    check('拒绝外站跨域请求', foreign.status === 403);

    const geometryThread = (await httpJson('POST', '/api/threads', { cwd: proj1.path })).thread.id;
    await httpJson('POST', `/api/threads/${geometryThread}/turns`, { input: `geometry-tool: ${geometryOutside}` });
    const geometryResult = await collector.waitForEvent('notification', (event) =>
      event.method === 'item/completed' && event.params?.threadId === geometryThread && event.params?.item?.type === 'dynamicToolCall');
    const geometryItem = geometryResult?.data?.params?.item;
    check('已注册几何工具通过 JSON-RPC 返回工作区越界错误', geometryItem?.success === false && /超出项目根目录/.test(geometryItem.contentItems?.[0]?.text));
    const pendingTools = await httpJson('GET', '/api/approvals');
    check('几何工具不进入审批队列', !pendingTools.data.some((request) => request.method === 'item/tool/call'));
    // --- 快速预览（inline + Content-Type） ---
    fs.writeFileSync(path.join(proj1.path, 'readme.md'), '# Hi\n\n- a\n- b\n');
    fs.writeFileSync(path.join(proj1.path, 'code.cs'), 'class A { }');
    fs.writeFileSync(path.join(proj1.path, 'doc.pdf'), '%PDF-1.4 fake');
    const dlMd = await httpGetRaw(`/api/fs/read?path=${encodeURIComponent(path.join(proj1.path, 'readme.md'))}&inline=1`);
    check('md 预览 content-type 为 text/markdown', (dlMd.headers['content-type'] || '').startsWith('text/markdown'));
    const dlCs = await httpGetRaw(`/api/fs/read?path=${encodeURIComponent(path.join(proj1.path, 'code.cs'))}&inline=1`);
    check('cs 预览 content-type 为 text/plain', (dlCs.headers['content-type'] || '').startsWith('text/plain'));
    const dlPdf = await httpGetRaw(`/api/fs/read?path=${encodeURIComponent(path.join(proj1.path, 'doc.pdf'))}&inline=1`);
    check('pdf 预览 content-type 为 application/pdf', (dlPdf.headers['content-type'] || '').startsWith('application/pdf'));
    const dlAtt = await httpGetRaw(`/api/fs/read?path=${encodeURIComponent(path.join(proj1.path, 'readme.md'))}`);
    check('默认（无 inline）仍是附件下载', (dlAtt.headers['content-disposition'] || '').includes('attachment'));

    fs.writeFileSync(path.join(proj1.path,'test.glb'), Buffer.from('glTF'));
    const dlGlb = await httpGetRaw(`/api/fs/read?path=${encodeURIComponent(path.join(proj1.path,'test.glb'))}&inline=1`);
    check('GLB MIME 类型正确', dlGlb.headers['content-type'] === 'model/gltf-binary');
    fs.writeFileSync(path.join(proj1.path,'active.html'),'<script>alert(1)</script>');
    const dlHtml = await httpGetRaw(`/api/fs/read?path=${encodeURIComponent(path.join(proj1.path,'active.html'))}&inline=1`);
    check('生成的 HTML 不按活跃网页执行', dlHtml.headers['content-type'].startsWith('text/plain'));
    // --- provider 配置（env/页面双通道） ---
    const prov0 = await httpJson('GET', '/api/provider');
    check('provider 读取接口正常', 'provider' in prov0 && 'model' in prov0);
    // 预置一个带 projects 段的旧配置，验证合并时顶层键不会被“吞”进 [table]
    const cfgPath = path.join(TEST_CODEX_HOME, 'config.toml');
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
    fs.writeFileSync(
      cfgPath,
      '[projects."/workspace"]\ntrust_level = "trusted"\n\n'
    );
    const provSet = await httpJson('POST', '/api/provider', {
      provider: 'custom',
      baseUrl: 'http://127.0.0.1:9999/v1',
      apiKey: 'sk-test-1234567890',
      model: 'test-model',
    });
    check(
      'provider 应用成功并返回新模型',
      provSet.ok === true && provSet.provider?.model === 'test-model',
      JSON.stringify(provSet).slice(0, 160)
    );
    check('provider apiKey 已脱敏', (provSet.provider?.apiKey || '').includes('****'));
    const cfgText = fs.readFileSync(cfgPath, 'utf8');
    check(
      'config.toml 写入 model_providers.custom',
      cfgText.includes('[model_providers.custom]') && cfgText.includes('model = "test-model"')
    );
    const firstTableIdx = cfgText.search(/^\[/m);
    const modelKeyIdx = cfgText.indexOf('model = "test-model"');
    const catalogKeyIdx = cfgText.indexOf('model_catalog_json');
    check(
      'config.toml 顶层键位于所有 [table] 之前',
      firstTableIdx === -1 ||
        (modelKeyIdx !== -1 && modelKeyIdx < firstTableIdx && catalogKeyIdx < firstTableIdx),
      `table=${firstTableIdx} model=${modelKeyIdx} catalog=${catalogKeyIdx}`
    );
    const provGet = await httpJson('GET', '/api/provider');
    check('provider 读取回显新配置', provGet.provider === 'custom' && provGet.model === 'test-model');
    const provKeep = await httpJson('POST', '/api/provider', {
      provider: 'custom',
      baseUrl: 'http://127.0.0.1:9999/v1',
      apiKey: '****',
      model: 'test-model',
    });
    check('掩码 Key 提交时保留原 Key', provKeep.ok === true);
    const cfgText2 = fs.readFileSync(cfgPath, 'utf8');
    check('config 仍包含原 Key', cfgText2.includes('sk-test-1234567890'));

    // --- query-models：Base URL + API Key 查询模型列表 ---
    fakeModelsServer = http.createServer((req, res) => {
      const auth = req.headers.authorization || '';
      if (req.url === '/v1/models') {
        if (!auth.includes('sk-test-1234567890')) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'invalid api key' } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            data: [
              { id: 'fake-model-a', owned_by: 'test' },
              { id: 'fake-model-b' },
            ],
          })
        );
        return;
      }
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end('{}');
    });
    await new Promise((r) => fakeModelsServer.listen(0, '127.0.0.1', r));
    const fakePort = fakeModelsServer.address().port;
    const qmBase = `http://127.0.0.1:${fakePort}/v1`;
    const qm = await httpJson('POST', '/api/provider/query-models', {
      baseUrl: qmBase,
      apiKey: 'sk-test-1234567890',
    });
    check(
      'query-models 返回模型列表',
      qm.ok === true && qm.models.length === 2 && qm.models[0].id === 'fake-model-a',
      JSON.stringify(qm).slice(0, 160)
    );
    const qmBadKey = await httpJson('POST', '/api/provider/query-models', {
      baseUrl: qmBase,
      apiKey: 'sk-wrong-key',
    });
    check(
      'query-models 错误 Key 返回可读错误',
      !qmBadKey.ok && /invalid api key/i.test(qmBadKey.error?.message || '')
    );
    const qmMasked = await httpJson('POST', '/api/provider/query-models', {
      baseUrl: qmBase,
      apiKey: '****',
    });
    check('更换模型 API 地址拒绝复用掩码 Key', !!qmMasked.error);
    await httpJson('POST', '/api/provider', {provider:'custom',baseUrl:qmBase,apiKey:'sk-test-1234567890',model:'test-model'});
    const sameEndpoint = await httpJson('POST','/api/provider/query-models',{baseUrl:qmBase,apiKey:'****'});
    check('相同 API 地址可复用掩码 Key', sameEndpoint.ok === true && sameEndpoint.models.length === 2);

    // --- approval flow ---
    const deepseek = await httpJson('POST','/api/provider', { provider: 'deepseek', model: 'deepseek-flash', apiKey: 'sk-test-1234567890' });
    const catalog = JSON.parse(fs.readFileSync(path.join(TEST_CODEX_HOME, 'models.json'), 'utf8'));
    const flash = catalog.models.find((model) => model.slug === 'deepseek-flash');
    check('DeepSeek Flash 使用完整的模型目录项', deepseek.ok && flash?.base_instructions && flash?.model_messages?.instructions_template);

    const created2 = await httpJson('POST', '/api/threads', { cwd: PROJECTS });
    const threadId2 = created2.thread?.id;
    await httpJson('POST', `/api/threads/${threadId2}/turns`, { input: 'approve this command' });

    const approval = await collector.waitForEvent(
      'approval/request',
      (d) => d.method === 'item/commandExecution/requestApproval' && d.params?.threadId === threadId2
    );
    check('approval request received', !!approval, approval ? '' : 'no approval event');

    if (approval) {
      const requestId = approval.data.id;
      const pending = await httpJson('GET', '/api/approvals');
      check(
        'pending approvals listed',
        (pending.data || []).some((r) => r.id === requestId)
      );
      await httpJson('POST', `/api/approvals/${requestId}`, { decision: 'accept' });

      const resolved = await collector.waitForEvent(
        'notification',
        (d) => d.method === 'serverRequest/resolved' && d.params?.requestId === requestId
      );
      check('serverRequest/resolved after accept', !!resolved);

      const completed2 = await collector.waitForEvent(
        'notification',
        (d) => d.method === 'turn/completed' && d.params?.threadId === threadId2
      );
      check('approval turn completed', !!completed2);
    }

    // --- login flow ---
    const login = await httpJson('POST', '/api/login', { type: 'apiKey', apiKey: 'sk-test' });
    check('api key login', login.type === 'apiKey');
    const account2 = await httpJson('GET', '/api/account');
    check('account reflects login', account2.account?.type === 'apiKey');

    const device = await httpJson('POST', '/api/login', { type: 'chatgptDeviceCode' });
    check(
      'device code flow returns url+code',
      !!device.verificationUrl && !!device.userCode
    );
  } catch (err) {
    failed++;
    console.log('  FAIL  smoke test crashed');
    console.log(`  ${err.stack || err.message}`);
  } finally {
    if (collector) collector.close();
    if (fakeModelsServer) fakeModelsServer.close();
    child.kill('SIGTERM');
    await sleep(500);
  }

  console.log(`\n结果: ${passed} 通过, ${failed} 失败`);
  if (failed > 0) {
    console.log('--- server log (tail) ---');
    console.log(serverLog.slice(-3000));
    process.exit(1);
  }
  process.exit(0);
}

main();

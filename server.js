#!/usr/bin/env node
'use strict';

/*
 * codex-web — a small zero-dependency web chat UI for `codex app-server`.
 *
 * It spawns `codex app-server` over stdio (JSON-RPC 2.0, newline-delimited),
 * bridges it to the browser over HTTP + SSE, and forwards approval requests
 * (command execution / file changes) back to the server with user decisions.
 *
 * Environment variables:
 *   CODEX_BIN                 path to the codex binary (default: codex)
 *   CODEX_EXTRA_ARGS          extra CLI args before the `app-server` subcommand
 *   CODEX_WEB_HOST            listen host (default: 127.0.0.1)
 *   CODEX_WEB_PORT            listen port (default: 10020)
 *   CODEX_DEFAULT_CWD         default working directory for new threads
 *   CODEX_DEFAULT_MODEL       default model id (default: first non-hidden model)
 *   CODEX_APPROVAL_POLICY     default approval policy (default: unlessTrusted)
 *   CODEX_SANDBOX             default sandbox mode (default: workspaceWrite)
 *   CODEX_RPC_TIMEOUT_MS      JSON-RPC timeout (default: 60000)
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const { randomUUID } = require('crypto');
const readline = require('readline');
const { EventEmitter } = require('events');
const { GEOMETRY_TOOL, TOOL_INSTRUCTIONS, inspectGeometry, toolResult } = require('./lib/task-tools');
const {
  applyProvider,
  getEffectiveProvider,
  maskKey,
  PRESETS,
  PROVIDER_IDS,
  queryModels,
} = require('./lib/provider');

const HOST = process.env.CODEX_WEB_HOST || '127.0.0.1';
const PORT = parseInt(process.env.CODEX_WEB_PORT || '10020', 10);
const CODEX_BIN = process.env.CODEX_BIN || 'codex';
const CODEX_EXTRA_ARGS = (process.env.CODEX_EXTRA_ARGS || '')
  .split(/\s+/)
  .filter(Boolean);
const DEFAULT_CWD =
  process.env.CODEX_DEFAULT_CWD || process.env.CODEX_PROJECTS_ROOT || '/workspace';
const DEFAULT_MODEL = process.env.CODEX_DEFAULT_MODEL || null;
const DEFAULT_APPROVAL_POLICY = process.env.CODEX_APPROVAL_POLICY || 'on-request';
const DEFAULT_SANDBOX = process.env.CODEX_SANDBOX || 'workspace-write';
const RPC_TIMEOUT_MS = parseInt(process.env.CODEX_RPC_TIMEOUT_MS || '60000', 10);
const MAX_UPLOAD_BYTES = parseInt(process.env.CODEX_MAX_UPLOAD_MB || '50', 10) * 1024 * 1024;
const UPLOAD_DIR_NAME = process.env.CODEX_UPLOAD_DIR || '.codex-uploads';
const PROJECTS_ROOT = process.env.CODEX_PROJECTS_ROOT || '/workspace';

const INLINE_TYPES = {
  glb: 'model/gltf-binary',
  gltf: 'model/gltf+json',

  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
  md: 'text/markdown; charset=utf-8',
  markdown: 'text/markdown; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  log: 'text/plain; charset=utf-8',
  ini: 'text/plain; charset=utf-8',
  cfg: 'text/plain; charset=utf-8',
  conf: 'text/plain; charset=utf-8',
  toml: 'text/plain; charset=utf-8',
  cs: 'text/plain; charset=utf-8',
  xaml: 'text/plain; charset=utf-8',
  py: 'text/plain; charset=utf-8',
  js: 'text/plain; charset=utf-8',
  mjs: 'text/plain; charset=utf-8',
  ts: 'text/plain; charset=utf-8',
  tsx: 'text/plain; charset=utf-8',
  jsx: 'text/plain; charset=utf-8',
  json: 'application/json; charset=utf-8',
  yaml: 'text/plain; charset=utf-8',
  yml: 'text/plain; charset=utf-8',
  xml: 'text/plain; charset=utf-8',
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/plain; charset=utf-8',
  scss: 'text/plain; charset=utf-8',
  less: 'text/plain; charset=utf-8',
  sh: 'text/plain; charset=utf-8',
  bash: 'text/plain; charset=utf-8',
  ps1: 'text/plain; charset=utf-8',
  sql: 'text/plain; charset=utf-8',
};

const PUBLIC_DIR = path.join(__dirname, 'public');
const STATIC_FILES = new Set(['/index.html', '/app.js', '/style.css', '/model-viewer.min.js', '/geometry-preview.js', '/artifacts.js']);

class CodexServerError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

class CodexClient extends EventEmitter {
  constructor() {
    super();
    this.proc = null;
    this.pending = new Map();
    this.serverRequests = new Map();
    this.nextId = 1;
    this.ready = null; // promise resolving once initialize completes
    this.status = 'starting';
    this.stderrTail = '';
    this.restartTimer = null;
    this.stopping = false;
  }

  start() {
    if (this.proc) return;
    this.stopping = false;
    this.status = 'starting';
    this.serverRequests.clear();
    this.emit('status', this.status);

    const args = [...CODEX_EXTRA_ARGS, 'app-server'];
    const child = spawn(CODEX_BIN, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: process.env,
    });
    this.proc = child;

    const rl = readline.createInterface({ input: child.stdout });
    rl.on('line', (line) => this._handleLine(line));

    child.stderr.on('data', (chunk) => {
      const text = chunk.toString();
      this.stderrTail = (this.stderrTail + text).slice(-4000);
      process.stderr.write(`[codex app-server] ${text}`);
    });

    child.on('error', (err) => {
      this.status = 'error';
      this.emit('status', this.status, `无法启动 ${CODEX_BIN}: ${err.message}`);
      this._rejectAll(new CodexServerError(-32603, `codex 启动失败: ${err.message}`));
    });

    child.on('exit', (code, signal) => {
      const wasRunning = this.status !== 'starting' || this.ready;
      this._rejectAll(new CodexServerError(-32603, 'codex app-server 已退出'));
      this.proc = null;
      this.serverRequests.clear();
      if (!this.stopping) {
        this.status = 'error';
        this.emit(
          'status',
          this.status,
          `codex app-server 退出 (code=${code}, signal=${signal})` +
            (this.stderrTail ? `\n${this.stderrTail}` : '')
        );
        if (wasRunning) this._scheduleRestart();
      }
    });

    // Initialize handshake: the first request on the transport must be
    // `initialize`, followed by the `initialized` notification.
    this.ready = this.request('initialize', {
      clientInfo: {
        name: 'codex_web',
        title: 'Codex Web',
        version: '0.1.0',
      },
      capabilities: {
        experimentalApi: true,
      },
    })
      .then(() => {
        this.sendNotification('initialized', {});
        this.status = 'ready';
        this.emit('status', this.status);
      })
      .catch((err) => {
        this.status = 'error';
        this.emit('status', this.status, `initialize 失败: ${err.message}`);
        throw err;
      });
  }

  _scheduleRestart() {
    if (this.restartTimer || this.stopping) return;
    const delay = 3000;
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (this.stopping) return;
      this.emit('restart');
      this.start();
    }, delay);
  }

  stop() {
    this.stopping = true;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    const proc = this.proc;
    this.proc = null;
    if (proc) proc.kill('SIGTERM');
    this._rejectAll(new CodexServerError(-32603, 'codex 已停止'));
    this.serverRequests.clear();
  }

  _write(msg) {
    if (!this.proc || !this.proc.stdin.writable) {
      throw new CodexServerError(-32603, 'codex app-server 未连接');
    }
    this.proc.stdin.write(JSON.stringify(msg) + '\n');
  }

  sendNotification(method, params) {
    const msg = { method, params: params || {} };
    this._write(msg);
  }

  request(method, params, opts = {}) {
    const id = this.nextId++;
    const timeoutMs = opts.timeoutMs || RPC_TIMEOUT_MS;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new CodexServerError(-32001, `RPC 超时: ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        method,
        resolve,
        reject,
        timer,
      });
      try {
        this._write({ method, params: params || {}, id });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  respondToServerRequest(id, result) {
    if (!this.serverRequests.has(id)) {
      throw new CodexServerError(-32602, `未知的 server request id: ${id}`);
    }
    this.serverRequests.delete(id);
    this._write({ id, result: result === undefined ? {} : result });
  }

  _rejectAll(err) {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }

  _handleLine(line) {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      process.stderr.write(`[codex] 无法解析的行: ${line}\n`);
      return;
    }

    const hasId = msg && (typeof msg.id === 'number' || typeof msg.id === 'string');
    const isResponse = hasId && (msg.result !== undefined || msg.error !== undefined);

    if (isResponse) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      clearTimeout(p.timer);
      this.pending.delete(msg.id);
      if (msg.error) {
        const err = new CodexServerError(msg.error.code || -32603, msg.error.message || 'RPC 错误');
        err.data = msg.error;
        p.reject(err);
      } else {
        p.resolve(msg.result);
      }
      return;
    }

    if (hasId && msg.method) {
      // Server-initiated request (e.g. approval prompts).
      this.serverRequests.set(msg.id, {
        id: msg.id,
        method: msg.method,
        params: msg.params || {},
        receivedAt: Date.now(),
      });
      this.emit('server-request', this.serverRequests.get(msg.id));
      return;
    }

    if (msg && msg.method) {
      this.emit('notification', msg);
    }
  }
}

const codex = new CodexClient();

// ---------------------------------------------------------------------------
// Server-side cache of frequently used state
// ---------------------------------------------------------------------------

let accountCache = null;
let modelsCache = [];
let lastError = null;

async function refreshAccount() {
  try {
    accountCache = await codex.request('account/read', { refreshToken: false });
  } catch (err) {
    accountCache = null;
    lastError = err.message;
  }
}

async function refreshModels() {
  try {
    const res = await codex.request('model/list', { limit: 100, includeHidden: false });
    modelsCache = Array.isArray(res?.data) ? res.data : [];
  } catch {
    modelsCache = [];
  }
}

async function restartCodex() {
  codex.stop();
  await new Promise((r) => setTimeout(r, 800));
  codex.start();
  await codex.ready;
  await Promise.all([refreshAccount(), refreshModels()]);
}

async function listThreads(archived = false) {
  const res = await codex.request('thread/list', {
    limit: 100,
    sourceKinds: ['appServer', 'cli', 'vscode', 'exec'],
    archived,
  });
  return Array.isArray(res?.data) ? res.data : [];
}

// ---------------------------------------------------------------------------
// SSE fan-out
// ---------------------------------------------------------------------------

const sseClients = new Set();

function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

// ---------------------------------------------------------------------------
// Codex event wiring
// ---------------------------------------------------------------------------

codex.on('status', (status, detail) => {
  if (status === 'ready') lastError = null;
  broadcast('status', { status, detail: detail || null });
});

codex.on('notification', (msg) => {
  if (msg.method === 'account/updated') {
    accountCache = { account: { type: msg.params.authMode }, planType: msg.params.planType || null };
  }
  broadcast('notification', msg);
});

function pendingApprovals() {
  return [...codex.serverRequests.values()].filter((req) => req.method !== 'item/tool/call');
}

codex.on('server-request', async (req) => {
  if (req.method !== 'item/tool/call') {
    broadcast('approval/request', req);
    return;
  }
  let result;
  try {
    const { threadId, tool, namespace, arguments: args } = req.params;
    if (namespace || tool !== GEOMETRY_TOOL.name) throw new Error('未知的 Forma 工具');
    const { thread } = await codex.request('thread/read', { threadId, includeTurns: false });
    if (!thread?.cwd) throw new Error('无法获取会话工作区');
    const workspace = resolveFsPath(thread.cwd, PROJECTS_ROOT);
    result = toolResult(true, await inspectGeometry(args?.file, workspace, resolveFsPath));
  } catch (err) {
    result = toolResult(false, err.message);
  }
  if (codex.serverRequests.get(req.id) === req) {
    try { codex.respondToServerRequest(req.id, result); }
    catch (err) { process.stderr.write(`[Forma tool] 发送工具结果失败：${err.message}\n`); }
  }
});

codex.on('restart', () => {
  broadcast('status', { status: 'restarting', detail: '正在重启 codex app-server' });
});

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1_000_000) {
        reject(new Error('请求体过大'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch {
        reject(new Error('请求体不是合法 JSON'));
      }
    });
    req.on('error', reject);
  });
}

// ---------------------------------------------------------------------------
// File upload（零依赖 multipart 解析）
// ---------------------------------------------------------------------------

function readRawBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error(`上传内容超过限制（${Math.floor(limit / 1024 / 1024)}MB）`));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function parseMultipart(buf, boundary) {
  const marker = Buffer.from(`--${boundary}`);
  const parts = [];
  let pos = 0;
  for (;;) {
    const start = buf.indexOf(marker, pos);
    if (start === -1) break;
    const dataStart = start + marker.length;
    if (buf[dataStart] === 0x2d && buf[dataStart + 1] === 0x2d) break; // 结束边界 --
    let p = dataStart;
    if (buf[p] === 0x0d && buf[p + 1] === 0x0a) p += 2;
    else if (buf[p] === 0x0a) p += 1;
    const headerEnd = buf.indexOf('\r\n\r\n', p);
    if (headerEnd === -1) break;
    const headers = buf.slice(p, headerEnd).toString('utf8');
    const bodyStart = headerEnd + 4;
    const next = buf.indexOf(marker, bodyStart);
    if (next === -1) break;
    let bodyEnd = next;
    if (bodyEnd >= 2 && buf[bodyEnd - 2] === 0x0d && buf[bodyEnd - 1] === 0x0a) bodyEnd -= 2;
    parts.push({ headers, body: buf.slice(bodyStart, bodyEnd) });
    pos = next;
  }
  return parts;
}

function multipartHeader(headers, name) {
  const m = headers.match(new RegExp(`(?:^|\\r\\n)${name}:\\s*([^\\r\\n]+)`, 'i'));
  return m ? m[1].trim() : '';
}

function multipartDispParam(disposition, name) {
  const m = disposition.match(new RegExp(`${name}=\"([^\"]*)\"`, 'i'));
  return m ? m[1] : '';
}

function sanitizeFilename(name) {
  let n = String(name || '')
    .replace(/[\\/]/g, '_')
    .replace(/[\x00-\x1f]/g, '_')
    .trim();
  if (!n || n === '.' || n === '..') n = 'file';
  return n.slice(0, 160);
}

function sanitizeProjectName(name) {
  let n = String(name || '')
    .trim()
    .replace(/[\\/]/g, '_')
    .replace(/[\x00-\x1f]/g, '_');
  if (!n || n === '.' || n === '..') throw new Error('请输入有效的项目名称');
  return n.slice(0, 120);
}

function resolveFsPath(p, root, allowMissing = false) {
  const resolvedRoot = path.resolve(root);
  const target = path.resolve(String(p || resolvedRoot));
  const inside = (base, value) => value === base || value.startsWith(base + path.sep);
  if (!inside(resolvedRoot, target)) throw new Error('路径超出项目根目录');
  const realRoot = fs.realpathSync(resolvedRoot);
  let current = target;
  while (!fs.existsSync(current) && allowMissing && current !== resolvedRoot) {
    // Reject dangling symlinks as well as symlinks escaping the workspace.
    try { if (fs.lstatSync(current).isSymbolicLink()) throw new Error('禁止访问符号链接'); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    current = path.dirname(current);
  }
  if (!inside(realRoot, fs.realpathSync(current))) throw new Error('符号链接超出项目根目录');
  return target;
}

function serveStatic(res, pathname) {
  const name = pathname === '/' ? '/index.html' : pathname;
  if (!STATIC_FILES.has(name)) {
    sendJson(res, 404, { error: 'not found' });
    return;
  }
  const file = path.join(PUBLIC_DIR, path.basename(name));
  fs.readFile(file, (err, data) => {
    if (err) {
      sendJson(res, err.code === 'ENOENT' ? 404 : 500, { error: err.message });
      return;
    }
    const mime =
      name.endsWith('.html') ? 'text/html; charset=utf-8' :
      name.endsWith('.js') ? 'application/javascript; charset=utf-8' :
      'text/css; charset=utf-8';
    res.writeHead(200, {
      'Content-Type': mime,
      'Cache-Control': 'no-store',
    });
    res.end(data);
  });
}

async function handleApi(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // e.g. ['api','threads','thr_1','turns']
  const method = req.method;

  const needReady = async () => {
    if (!codex.ready) throw new CodexServerError(-32603, 'codex 尚未就绪');
    await codex.ready;
  };

  try {
    if (parts[0] !== 'api') {
      serveStatic(res, url.pathname);
      return;
    }

    // GET /api/health
    if (method === 'GET' && parts[1] === 'health') {
      sendJson(res, 200, {
        ok: codex.status === 'ready',
        status: codex.status,
        detail: lastError,
        host: HOST,
        port: PORT,
        defaultCwd: DEFAULT_CWD,
        projectsRoot: PROJECTS_ROOT,
        providerConfigured: !!(getEffectiveProvider().baseUrl && getEffectiveProvider().model),
      });
      return;
    }

    if (parts[1] !== 'provider') await needReady();

    // GET /api/account
    if (method === 'GET' && parts[1] === 'account') {
      await refreshAccount();
      sendJson(res, 200, accountCache || {});
      return;
    }

    // POST /api/login  { type: 'apiKey', apiKey } | { type: 'chatgptDeviceCode' }
    if (method === 'POST' && parts[1] === 'login') {
      const body = await readJsonBody(req);
      const params = { type: body.type };
      if (body.type === 'apiKey') params.apiKey = body.apiKey;
      const result = await codex.request('account/login/start', params, { timeoutMs: 20000 });
      sendJson(res, 200, result);
      return;
    }

    // POST /api/logout
    if (method === 'POST' && parts[1] === 'logout') {
      await codex.request('account/logout', {});
      sendJson(res, 200, {});
      return;
    }

    // GET /api/provider — 当前提供商配置（API Key 已脱敏）
    if (method === 'GET' && parts[1] === 'provider') {
      const p = getEffectiveProvider();
      sendJson(res, 200, {
        provider: p.providerId,
        baseUrl: p.baseUrl,
        model: p.model,
        apiKey: maskKey(p.apiKey),
        presets: PRESETS,
      });
      return;
    }

    // POST /api/provider/query-models — 用 Base URL + API Key 查询该提供商的模型列表
    if (method === 'POST' && parts[1] === 'provider' && parts[2] === 'query-models') {
      const body = await readJsonBody(req);
      const current = getEffectiveProvider();
      const baseUrl =
        (typeof body.baseUrl === 'string' ? body.baseUrl.trim() : '') ||
        current.baseUrl ||
        '';
      let apiKey =
        (typeof body.apiKey === 'string' ? body.apiKey.trim() : '') || '';
      if (!apiKey || apiKey.includes('*')) {
        if (baseUrl.replace(/\/+$/, '') !== (current.baseUrl || '').replace(/\/+$/, '')) throw new Error('更换 Base URL 时请重新输入 API Key');
        apiKey = current.apiKey || '';
      }
      if (!baseUrl) throw new Error('请先填写 Base URL');
      if (!apiKey) throw new Error('请先填写 API Key（或先保存配置后再查询）');
      const models = await queryModels(baseUrl, apiKey);
      sendJson(res, 200, { ok: true, baseUrl, models });
      return;
    }

    // POST /api/provider — 应用提供商配置并重启 Codex
    if (method === 'POST' && parts[1] === 'provider') {
      const body = await readJsonBody(req);
      const current = getEffectiveProvider();
      const providerId = PROVIDER_IDS.includes(body.provider)
        ? body.provider
        : current.providerId || 'custom';
      let apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
      const baseUrl =
        (typeof body.baseUrl === 'string' ? body.baseUrl.trim() : '') ||
        current.baseUrl ||
        '';
      if (!apiKey || apiKey.includes('*')) {
        if (baseUrl.replace(/\/+$/, '') !== (current.baseUrl || '').replace(/\/+$/, '') || providerId !== current.providerId) throw new Error('更换提供商或 Base URL 时请重新输入 API Key');
        apiKey = current.apiKey || '';
      }
      const model =
        (typeof body.model === 'string' ? body.model.trim() : '') ||
        current.model ||
        '';
      if (!baseUrl) throw new Error('请填写 Base URL');
      if (!model) throw new Error('请填写模型名称');
      if (!apiKey) throw new Error('请填写 API Key');
      applyProvider({ providerId, baseUrl, apiKey, model });
      await restartCodex();
      const p = getEffectiveProvider();
      sendJson(res, 200, {
        ok: true,
        provider: {
          provider: p.providerId,
          baseUrl: p.baseUrl,
          model: p.model,
          apiKey: maskKey(p.apiKey),
        },
      });
      return;
    }

    // POST /api/upload  (multipart/form-data: cwd + files)
    if (method === 'POST' && parts[1] === 'upload') {
      const ctype = req.headers['content-type'] || '';
      const bm = ctype.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
      if (!bm) throw new Error('请求必须是 multipart/form-data');
      const boundary = bm[1] || bm[2];
      const buf = await readRawBody(req, MAX_UPLOAD_BYTES);
      const multiparts = parseMultipart(buf, boundary);
      let cwd = DEFAULT_CWD;
      const files = [];
      for (const part of multiparts) {
        const disp = multipartHeader(part.headers, 'content-disposition');
        const field = multipartDispParam(disp, 'name');
        if (field === 'cwd') {
          const v = part.body.toString('utf8').trim();
          if (v) cwd = v;
          continue;
        }
        if (field === 'files' || field === 'file') {
          const rawName = multipartDispParam(disp, 'filename');
          if (!rawName) continue;
          files.push({ name: sanitizeFilename(rawName), body: part.body });
        }
      }
      if (files.length === 0) throw new Error('未收到文件');
      cwd = resolveFsPath(cwd, PROJECTS_ROOT);
      const uploadDir = resolveFsPath(path.join(cwd, UPLOAD_DIR_NAME, randomUUID()), PROJECTS_ROOT, true);
      fs.mkdirSync(uploadDir, { recursive: true });
      const resolvedRoot = path.resolve(uploadDir) + path.sep;
      const saved = [];
      const seen = new Set();
      for (const f of files) {
        let name = f.name;
        let i = 1;
        while (seen.has(name)) name = `${i++}-${f.name}`;
        seen.add(name);
        const filePath = path.join(uploadDir, name);
        if (!path.resolve(filePath).startsWith(resolvedRoot)) throw new Error('非法文件名');
        fs.writeFileSync(filePath, f.body, { flag: 'wx' });
        saved.push({ name, size: f.body.length, path: filePath });
      }
      sendJson(res, 200, { cwd, dir: uploadDir, files: saved });
      return;
    }

    // GET /api/projects — 列出工作区根目录下的项目文件夹
    if (method === 'GET' && parts[1] === 'projects' && parts.length === 2) {
      let data = [];
      try {
        data = fs
          .readdirSync(PROJECTS_ROOT, { withFileTypes: true })
          .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
          .map((e) => ({ name: e.name, path: path.join(PROJECTS_ROOT, e.name) }))
          .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
      } catch {}
      sendJson(res, 200, { data });
      return;
    }

    // POST /api/projects  { name } — 检查/创建项目文件夹
    if (method === 'POST' && parts[1] === 'projects' && parts.length === 2) {
      const body = await readJsonBody(req);
      const name = sanitizeProjectName(body.name);
      const projectPath = resolveFsPath(path.join(PROJECTS_ROOT, name), PROJECTS_ROOT, true);
      const existed = fs.existsSync(projectPath);
      if (existed && !fs.statSync(projectPath).isDirectory()) {
        throw new Error('同名文件已存在，无法创建项目');
      }
      fs.mkdirSync(projectPath, { recursive: true });
      sendJson(res, 200, { name, path: projectPath, existed });
      return;
    }

    // GET /api/fs/list?path=/abs — 列出项目目录内容
    if (method === 'GET' && parts[1] === 'fs' && parts[2] === 'list') {
      const target = resolveFsPath(url.searchParams.get('path'), PROJECTS_ROOT);
      const st = fs.statSync(target);
      if (!st.isDirectory()) throw new Error('目标不是文件夹');
      const entries = fs
        .readdirSync(target, { withFileTypes: true })
        .filter((e) => !e.isSymbolicLink())
        .map((e) => {
          const full = path.join(target, e.name);
          let size = 0;
          let mtime = 0;
          let type = e.isDirectory() ? 'dir' : 'file';
          try {
            const s = fs.statSync(full);
            size = s.size;
            mtime = Math.floor(s.mtimeMs / 1000);
            type = s.isDirectory() ? 'dir' : 'file';
          } catch {}
          return { name: e.name, path: full, type, size, mtime };
        })
        .sort((a, b) =>
          a.type === b.type
            ? a.name.localeCompare(b.name, 'zh-CN')
            : a.type === 'dir'
              ? -1
              : 1
        );
      sendJson(res, 200, { path: target, root: PROJECTS_ROOT, entries });
      return;
    }

    // GET /api/fs/read?path=/abs — 下载项目内文件
    if (method === 'GET' && parts[1] === 'fs' && parts[2] === 'read') {
      const target = resolveFsPath(url.searchParams.get('path'), PROJECTS_ROOT);
      const st = fs.statSync(target);
      if (!st.isFile()) throw new Error('目标不是文件');
      const ext = path.extname(target).slice(1).toLowerCase();
      const active = ['html', 'htm', 'svg', 'xml'].includes(ext);
      const inline = url.searchParams.get('inline') === '1';
      const contentType = active ? 'text/plain; charset=utf-8' : INLINE_TYPES[ext] || 'application/octet-stream';
      const name = path.basename(target);
      res.writeHead(200, {
        'Content-Type': contentType,
        'Content-Length': st.size,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "sandbox; default-src 'none'",
        'Content-Disposition': inline
          ? 'inline'
          : `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(target).pipe(res);
      return;
    }

    // GET /api/models
    if (method === 'GET' && parts[1] === 'models') {
      if (modelsCache.length === 0) await refreshModels();
      sendJson(res, 200, { data: modelsCache });
      return;
    }

    // GET /api/approvals — pending server-initiated approval requests
    if (method === 'GET' && parts[1] === 'approvals' && parts.length === 2) {
      sendJson(res, 200, { data: pendingApprovals() });
      return;
    }

    // GET /api/threads
    if (method === 'GET' && parts[1] === 'threads' && parts.length === 2) {
      const archived = url.searchParams.get('archived') === '1';
      const threads = await listThreads(archived);
      sendJson(res, 200, { data: threads });
      return;
    }

    // POST /api/threads  { model?, cwd?, approvalPolicy?, sandbox? }
    if (method === 'POST' && parts[1] === 'threads' && parts.length === 2) {
      const body = await readJsonBody(req);
      const params = {
        model: body.model || DEFAULT_MODEL || modelsCache.find((m) => m.isDefault)?.id || modelsCache[0]?.id || undefined,
        cwd: resolveFsPath(body.cwd || DEFAULT_CWD, PROJECTS_ROOT),
        approvalPolicy: body.approvalPolicy || DEFAULT_APPROVAL_POLICY,
        sandbox: body.sandbox || DEFAULT_SANDBOX,
        developerInstructions: TOOL_INSTRUCTIONS,
        dynamicTools: [GEOMETRY_TOOL],
        serviceName: 'codex_web',
      };
      if (!params.model) delete params.model;
      const result = await codex.request('thread/start', params, { timeoutMs: 120000 });
      sendJson(res, 200, result);
      return;
    }

    const threadId = parts[2];

    // GET /api/threads/:id/history
    if (method === 'GET' && parts[3] === 'history') {
      try {
        const result = await codex.request('thread/read', {
          threadId,
          includeTurns: true,
        });
        sendJson(res, 200, result);
      } catch (err) {
        // Brand-new threads (no user message yet) are not materialized:
        // treat them as empty history instead of failing the UI.
        if (/not materialized|includeTurns is unavailable/i.test(err.message || '')) {
          sendJson(res, 200, { thread: { id: threadId, turns: [] } });
        } else {
          throw err;
        }
      }
      return;
    }

    // POST /api/threads/:id/resume
    if (method === 'POST' && parts[3] === 'resume') {
      const result = await codex.request('thread/resume', { threadId, developerInstructions: TOOL_INSTRUCTIONS });
      sendJson(res, 200, result);
      return;
    }

    // POST /api/threads/:id/archive
    if (method === 'POST' && parts[3] === 'archive') {
      await codex.request('thread/archive', { threadId });
      sendJson(res, 200, {});
      return;
    }

    // POST /api/threads/:id/unarchive
    if (method === 'POST' && parts[3] === 'unarchive') {
      await codex.request('thread/unarchive', { threadId });
      sendJson(res, 200, {});
      return;
    }

    // POST /api/threads/:id/delete
    if (method === 'POST' && parts[3] === 'delete') {
      await codex.request('thread/delete', { threadId });
      sendJson(res, 200, {});
      return;
    }

    // POST /api/threads/:id/name  { name }
    if (method === 'POST' && parts[3] === 'name') {
      const body = await readJsonBody(req);
      const result = await codex.request('thread/name/set', {
        threadId,
        name: body.name,
      });
      sendJson(res, 200, result);
      return;
    }

    // POST /api/threads/:id/turns  { input, model?, cwd?, approvalPolicy?, sandbox? }
    if (method === 'POST' && parts[3] === 'turns') {
      const body = await readJsonBody(req);
      const input =
        typeof body.input === 'string'
          ? [{ type: 'text', text: body.input }]
          : body.input;
      const params = { threadId, input };
      if (body.model) params.model = body.model;
      if (body.effort) params.effort = body.effort;
      if (body.cwd) params.cwd = resolveFsPath(body.cwd, PROJECTS_ROOT);
      if (body.approvalPolicy) params.approvalPolicy = body.approvalPolicy;
      if (body.sandboxPolicy) params.sandboxPolicy = body.sandboxPolicy;
      const result = await codex.request('turn/start', params, { timeoutMs: 20000 });
      sendJson(res, 200, result);
      return;
    }

    // POST /api/threads/:id/steer  { input }
    if (method === 'POST' && parts[3] === 'steer') {
      const body = await readJsonBody(req);
      const input =
        typeof body.input === 'string'
          ? [{ type: 'text', text: body.input }]
          : body.input;
      const result = await codex.request('turn/steer', {
        threadId,
        input,
        expectedTurnId: body.expectedTurnId,
      });
      sendJson(res, 200, result);
      return;
    }

    // POST /api/threads/:id/interrupt
    if (method === 'POST' && parts[3] === 'interrupt') {
      const body = await readJsonBody(req);
      const result = await codex.request('turn/interrupt', {
        threadId,
        turnId: body.turnId,
      });
      sendJson(res, 200, result);
      return;
    }

    // POST /api/threads/:id/shellCommand  { command }  (full-access, use with care)
    if (method === 'POST' && parts[3] === 'shellCommand') {
      if (process.env.AGENT_ALLOW_RAW_SHELL !== '1') throw new Error('直接 Shell 已禁用；请通过 Agent 执行任务');
      const body = await readJsonBody(req);
      const result = await codex.request('thread/shellCommand', {
        threadId,
        command: body.command,
      });
      sendJson(res, 200, result);
      return;
    }

    // POST /api/approvals/:requestId  { decision } | { result }
    if (method === 'POST' && parts[1] === 'approvals' && parts.length === 3) {
      const requestId = Number(parts[2]);
      const body = await readJsonBody(req);
      const pendingReq = codex.serverRequests.get(requestId);
      if (pendingReq?.method === 'item/tool/call') throw new Error('Forma 工具由服务器执行');
      let result;
      if (body.result !== undefined) {
        result = body.result;
      } else if (pendingReq?.method === 'item/permissions/requestApproval') {
        // Deny by default: grant no permissions for this turn.
        result = { permissions: [], scope: 'turn' };
      } else {
        result = { decision: body.decision };
      }
      codex.respondToServerRequest(requestId, result);
      sendJson(res, 200, { resolved: true });
      return;
    }

    sendJson(res, 404, { error: 'not found' });
  } catch (err) {
    const code = err.code || -32603;
    const message = err.message || '服务器内部错误';
    if (err instanceof CodexServerError || err.code) {
      sendJson(res, 200, { error: { code, message } });
    } else {
      sendJson(res, 400, { error: { code: -32602, message } });
    }
  }
}

const server = http.createServer((req, res) => {
  // Local single-user service: reject cross-origin browser requests and DNS rebinding.
  const host = req.headers.host || '';
  const allowedHosts = (process.env.AGENT_ALLOWED_HOSTS || 'localhost,127.0.0.1,[::1]').split(',').map(x => x.trim());
  let hostname;
  try { hostname = new URL(`http://${host}`).hostname; } catch {}
  const origin = req.headers.origin;
  if (!allowedHosts.includes(hostname) || (origin && origin !== `http://${host}` && origin !== `https://${host}`) || req.headers['sec-fetch-site'] === 'cross-site') {
    sendJson(res, 403, { error: { message: '仅允许本地同源访问' } }); return;
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  const url = new URL(req.url, `http://${host}`);

  // GET /events — SSE stream
  if (req.method === 'GET' && url.pathname === '/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(': connected\n\n');
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));

    const ping = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(ping);
      }
    }, 25000);
    req.on('close', () => clearInterval(ping));

    // Push an initial snapshot.
    (async () => {
      try {
        const [threads] = await Promise.all([listThreads(), refreshAccount()]);
        broadcast('snapshot', {
          status: codex.status,
          account: accountCache || null,
          models: modelsCache,
          threads,
          pendingApprovals: pendingApprovals(),
        });
      } catch {
        broadcast('snapshot', {
          status: codex.status,
          account: accountCache || null,
          models: modelsCache,
          threads: [],
          pendingApprovals: [],
        });
      }
    })();
    return;
  }

  handleApi(req, res, url);
});

server.on('error', (err) => {
  process.stderr.write(`HTTP server error: ${err.message}\n`);
  process.exit(1);
});

fs.mkdirSync(PROJECTS_ROOT, { recursive: true });
resolveFsPath(DEFAULT_CWD, PROJECTS_ROOT);
codex.start();
codex.ready
  .then(() => Promise.all([refreshAccount(), refreshModels()]))
  .then(() => {
    server.listen(PORT, HOST, () => {
      process.stdout.write(`codex-web listening on http://${HOST}:${PORT}\n`);
    });
  })
  .catch((err) => {
    // Still start the HTTP server so the UI can show the failure state.
    process.stderr.write(`codex ready check failed: ${err.message}\n`);
    server.listen(PORT, HOST, () => {
      process.stdout.write(`codex-web listening on http://${HOST}:${PORT} (codex not ready)\n`);
    });
  });

process.on('SIGINT', () => {
  codex.stop();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1000).unref();
});
process.on('SIGTERM', () => {
  codex.stop();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1000).unref();
});

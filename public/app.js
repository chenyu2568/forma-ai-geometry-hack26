'use strict';

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

const state = {
  status: 'connecting',
  detail: null,
  defaultCwd: '',
  projectsRoot: '',
  search: '',
  showArchived: false,
  selectionMode: false,
  selected: new Set(),
  account: null,
  models: [],
  threads: [],
  archivedThreads: [],
  projects: [],
  activeThreadId: null,
  activeTurn: {},        // threadId -> turnId
  views: new Map(),      // threadId -> { items: Map(itemId -> view) }
  approvals: new Map(),  // threadId -> Map(requestId -> element)
  attachments: [],       // {name, size, path, type, status}
  fs: { path: null, entries: [] },
  deviceLogin: null,
};

const $ = (id) => document.getElementById(id);

const els = {
  statusDot: $('statusDot'),
  statusText: $('statusText'),
  accountInfo: $('accountInfo'),
  loginForms: $('loginForms'),
  apiKeyInput: $('apiKeyInput'),
  apiKeyLoginBtn: $('apiKeyLoginBtn'),
  deviceCodeBtn: $('deviceCodeBtn'),
  deviceCodeBox: $('deviceCodeBox'),
  deviceCodeUrl: $('deviceCodeUrl'),
  deviceCode: $('deviceCode'),
  logoutBtn: $('logoutBtn'),
  modelSelect: $('modelSelect'),
  composerModelSelect: $('composerModelSelect'),
  effortSelect: $('effortSelect'),
  permSelect: $('permSelect'),
  projectNameInput: $('projectNameInput'),
  projectRootHint: $('projectRootHint'),
  projectStatus: $('projectStatus'),
  approvalPolicySelect: $('approvalPolicySelect'),
  sandboxSelect: $('sandboxSelect'),
  newThreadBtn: $('newThreadBtn'),
  newThreadModal: $('newThreadModal'),
  createThreadBtn: $('createThreadBtn'),
  cancelThreadBtn: $('cancelThreadBtn'),
  settingsModal: $('settingsModal'),
  settingsBtn: $('settingsBtn'),
  closeSettingsBtn: $('closeSettingsBtn'),
  themeBtn: $('themeBtn'),
  providerSelect: $('providerSelect'),
  providerBaseUrl: $('providerBaseUrl'),
  providerApiKey: $('providerApiKey'),
  providerModel: $('providerModel'),
  modelDatalist: $('modelDatalist'),
  queryModelsBtn: $('queryModelsBtn'),
  providerSaveBtn: $('providerSaveBtn'),
  providerStatus: $('providerStatus'),
  searchInput: $('searchInput'),
  allTab: $('allTab'),
  archivedTab: $('archivedTab'),
  manageBtn: $('manageBtn'),
  selectionBar: $('selectionBar'),
  selCount: $('selCount'),
  selectAllBtn: $('selectAllBtn'),
  deleteSelectedBtn: $('deleteSelectedBtn'),
  cancelSelectBtn: $('cancelSelectBtn'),
  projectList: $('projectList'),
  workingIndicator: $('workingIndicator'),
  filePanelBtn: $('filePanelBtn'),
  filePanel: $('filePanel'),
  filePanelClose: $('filePanelClose'),
  fpPath: $('fpPath'),
  fpUp: $('fpUp'),
  fpRefresh: $('fpRefresh'),
  fpList: $('fpList'),
  previewModal: $('previewModal'),
  previewTitle: $('previewTitle'),
  previewBody: $('previewBody'),
  previewDownload: $('previewDownload'),
  previewClose: $('previewClose'),
  previewCloseBtn: $('previewCloseBtn'),
  attachBtn: $('attachBtn'),
  fileInput: $('fileInput'),
  attachBar: $('attachBar'),
  renameModal: $('renameModal'),
  renameInput: $('renameInput'),
  renameSaveBtn: $('renameSaveBtn'),
  renameCancelBtn: $('renameCancelBtn'),
  chatTitle: $('chatTitle'),
  chatMeta: $('chatMeta'),
  shellCommandInput: $('shellCommandInput'),
  shellCommandBtn: $('shellCommandBtn'),
  stopBtn: $('stopBtn'),
  errorBanner: $('errorBanner'),
  messages: $('messages'),
  input: $('input'),
  sendBtn: $('sendBtn'),
};

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderMarkdown(text) {
  const src = String(text ?? '').replace(/\r\n?/g, '\n');
  const parts = [];
  const fenceRe = /```([^\n`]*)\n?([\s\S]*?)```/g;
  let last = 0;
  let m;
  while ((m = fenceRe.exec(src)) !== null) {
    parts.push(renderBlocks(src.slice(last, m.index)));
    const code = m[2].replace(/\n$/, '');
    const lang = (m[1] || '').trim();
    parts.push(
      '<div class="code-block">' +
        `<div class="code-head"><span>${escapeHtml(lang || 'code')}</span><button class="copy-code" type="button">复制</button></div>` +
        `<pre>${escapeHtml(code)}</pre>` +
      '</div>'
    );
    last = m.index + m[0].length;
  }
  parts.push(renderBlocks(src.slice(last)));
  return parts.join('');
}

function renderBlocks(text) {
  const blocks = String(text ?? '').split(/\n{2,}/);
  return blocks.map((block) => renderBlock(block.trim())).join('');
}

function renderBlock(block) {
  if (!block) return '';
  const heading = block.match(/^(#{1,6})\s+(.+)$/);
  if (heading) {
    const level = Math.min(heading[1].length, 6);
    return `<h${level}>${renderInline(heading[2])}</h${level}>`;
  }
  if (/^-{3,}\s*$/.test(block)) return '<hr>';
  const lines = block.split('\n');
  if (lines.length >= 2 && /^\|.*\|$/.test(lines[0]) && /^\|(?:\s*:?-{3,}:?\s*\|)+$/.test(lines[1])) {
    const row = (line, cell) => `<tr>${line.slice(1, -1).split('|').map((value) => `<${cell}>${renderInline(value.trim())}</${cell}>`).join('')}</tr>`;
    if (lines.slice(2).every((line) => /^\|.*\|$/.test(line))) {
      return `<div class="markdown-table"><table><thead>${row(lines[0], 'th')}</thead><tbody>${lines.slice(2).map((line) => row(line, 'td')).join('')}</tbody></table></div>`;
    }
  }
  if (lines.every((l) => /^>\s?/.test(l))) {
    return `<blockquote>${lines.map((l) => renderInline(l.replace(/^>\s?/, ''))).join('<br>')}</blockquote>`;
  }
  if (lines.every((l) => /^[-*+]\s+/.test(l))) {
    return `<ul>${lines.map((l) => `<li>${renderInline(l.replace(/^[-*+]\s+/, ''))}</li>`).join('')}</ul>`;
  }
  if (lines.every((l) => /^\d+\.\s+/.test(l))) {
    return `<ol>${lines.map((l) => `<li>${renderInline(l.replace(/^\d+\.\s+/, ''))}</li>`).join('')}</ol>`;
  }
  return `<p>${renderInline(block)}</p>`;
}

function renderInline(text) {
  let s = escapeHtml(text);
  // links: [label](url)
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => {
    const safe = /^https?:\/\//i.test(url) ? url : '#';
    return `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener">${escapeHtml(label)}</a>`;
  });
  // inline code
  s = s.replace(/`([^`]+)`/g, '<code class="code">$1</code>');
  // bold
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  // italic
  s = s.replace(/(^|[^*])\*([^*\s][^*]*?)\*(?!\*)/g, '$1<em>$2</em>');
  // strikethrough
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  // single-line breaks -> keep whitespace pre-wrap
  return s;
}

// 代码块复制按钮（事件委托）
document.addEventListener('click', (e) => {
  const btn = e.target.closest('.copy-code');
  if (!btn) return;
  const pre = btn.closest('.code-block')?.querySelector('pre');
  if (!pre) return;
  const done = () => {
    const old = btn.textContent;
    btn.textContent = '已复制';
    setTimeout(() => (btn.textContent = old), 1500);
  };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(pre.textContent).then(done).catch(() => {});
  } else {
    const ta = document.createElement('textarea');
    ta.value = pre.textContent;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); done(); } catch {}
    ta.remove();
  }
});

function fmtTime(ts) {
  if (!ts) return '';
  const d = new Date(ts * 1000);
  return d.toLocaleString('zh-CN', { hour12: false });
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let data;
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  if (data && data.error) {
    throw new Error(data.error.message || `请求失败 (${path})`);
  }
  return data;
}

function setStatus(status, detail) {
  state.status = status;
  state.detail = detail || null;
  els.statusDot.className = 'dot' + (status === 'ready' ? ' ok' : status === 'error' ? ' err' : '');
  els.statusText.textContent =
    status === 'ready' ? '已连接' :
    status === 'starting' || status === 'restarting' ? '启动中…' :
    status === 'error' ? '异常' : status;
  if (status === 'error' && detail) {
    showError(detail);
  } else if (status === 'ready') {
    els.errorBanner.classList.add('hidden');
  }
}

function showError(text) {
  els.errorBanner.textContent = text;
  els.errorBanner.classList.remove('hidden');
}

function authMode(account) {
  return account?.account?.type || account?.authMode || null;
}

// ---------------------------------------------------------------------------
// Login / account
// ---------------------------------------------------------------------------

async function refreshAccount() {
  try {
    state.account = await api('/api/account');
  } catch {
    state.account = null;
  }
  renderLogin();
}

function renderLogin() {
  const mode = authMode(state.account);
  if (mode) {
    els.loginForms.classList.add('hidden');
    els.deviceCodeBox.classList.add('hidden');
    els.logoutBtn.classList.remove('hidden');
    els.accountInfo.textContent = `已登录：${mode}` + (state.account?.planType ? ` (${state.account.planType})` : '');
  } else {
    els.loginForms.classList.remove('hidden');
    els.logoutBtn.classList.add('hidden');
    els.accountInfo.textContent = state.account?.requiresOpenaiAuth === false
      ? '无需 OpenAI 凭据（当前由配置文件提供模型 Token）'
      : '未登录，请先登录以使用 Codex。';
  }
}

els.apiKeyLoginBtn.addEventListener('click', async () => {
  const apiKey = els.apiKeyInput.value.trim();
  if (!apiKey) return;
  els.apiKeyLoginBtn.disabled = true;
  try {
    await api('/api/login', { method: 'POST', body: { type: 'apiKey', apiKey } });
    els.apiKeyInput.value = '';
    await refreshAccount();
  } catch (err) {
    showError(`登录失败：${err.message}`);
  } finally {
    els.apiKeyLoginBtn.disabled = false;
  }
});

els.deviceCodeBtn.addEventListener('click', async () => {
  els.deviceCodeBtn.disabled = true;
  try {
    const res = await api('/api/login', { method: 'POST', body: { type: 'chatgptDeviceCode' } });
    els.deviceCodeUrl.textContent = res.verificationUrl;
    els.deviceCodeUrl.href = res.verificationUrl;
    els.deviceCode.textContent = res.userCode;
    els.deviceCodeBox.classList.remove('hidden');
  } catch (err) {
    showError(`设备码登录失败：${err.message}`);
  } finally {
    els.deviceCodeBtn.disabled = false;
  }
});

els.logoutBtn.addEventListener('click', async () => {
  try {
    await api('/api/logout', { method: 'POST' });
    await refreshAccount();
  } catch (err) {
    showError(`退出失败：${err.message}`);
  }
});

els.settingsBtn.addEventListener('click', () => {
  renderLogin();
  loadProviderConfig();
  els.settingsModal.classList.remove('hidden');
});
els.closeSettingsBtn.addEventListener('click', () => {
  els.settingsModal.classList.add('hidden');
});
els.settingsModal.addEventListener('click', (e) => {
  if (e.target === els.settingsModal) els.settingsModal.classList.add('hidden');
});

// --- 模型提供商配置（环境变量启动，或页面内配置/切换） ---
const PROVIDER_PRESETS = {
  openai: { baseUrl: 'https://api.openai.com/v1', modelPlaceholder: 'gpt-5.6-sol' },
  deepseek: { baseUrl: 'https://api.deepseek.com/', modelPlaceholder: 'deepseek-flash' },
  qwen: { baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', modelPlaceholder: 'qwen-max' },
  moonshot: { baseUrl: 'https://api.moonshot.cn/v1', modelPlaceholder: 'kimi-k2' },
  zhipu: { baseUrl: 'https://open.bigmodel.cn/api/paas/v4', modelPlaceholder: 'glm-4.5' },
  doubao: { baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', modelPlaceholder: 'doubao-1-5-pro-32k' },
  baidu: { baseUrl: 'https://qianfan.baidubce.com/v2', modelPlaceholder: 'ernie-4.5-turbo-8k' },
  minimax: { baseUrl: 'https://api.minimax.chat/v1', modelPlaceholder: 'MiniMax-M1' },
  siliconflow: { baseUrl: 'https://api.siliconflow.cn/v1', modelPlaceholder: 'deepseek-ai/DeepSeek-V3' },
  openrouter: { baseUrl: 'https://openrouter.ai/api/v1', modelPlaceholder: 'openai/gpt-5' },
  ollama: { baseUrl: 'http://127.0.0.1:11434/v1', modelPlaceholder: 'llama3.1' },
  gemini: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', modelPlaceholder: 'gemini-2.5-pro' },
  xai: { baseUrl: 'https://api.x.ai/v1', modelPlaceholder: 'grok-4' },
  custom: { baseUrl: '', modelPlaceholder: '模型名称' },
};

async function loadProviderConfig() {
  try {
    const res = await api('/api/provider');
    els.providerSelect.value = res.provider || 'custom';
    els.providerBaseUrl.value = res.baseUrl || '';
    els.providerModel.value = res.model || '';
    els.providerApiKey.value = res.apiKey || '';
    if (res.apiKey) els.providerApiKey.placeholder = res.apiKey;
    els.providerModel.placeholder =
      (PROVIDER_PRESETS[els.providerSelect.value] || PROVIDER_PRESETS.custom).modelPlaceholder;
  } catch (err) {
    showError(`读取提供商配置失败：${err.message}`);
  }
}

els.providerSelect.addEventListener('change', () => {
  els.providerApiKey.value = '';
  els.providerApiKey.placeholder = '请输入该提供商的 API Key';
  els.providerModel.value = '';
  els.modelDatalist.replaceChildren();
  const preset = PROVIDER_PRESETS[els.providerSelect.value] || PROVIDER_PRESETS.custom;
  els.providerBaseUrl.value = preset.baseUrl || '';
  els.providerModel.placeholder = preset.modelPlaceholder;
});

els.providerBaseUrl.addEventListener('input', () => { if (els.providerApiKey.value.includes('*')) els.providerApiKey.value = ''; });

els.queryModelsBtn.addEventListener('click', async () => {
  els.queryModelsBtn.disabled = true;
  els.providerStatus.textContent = '正在查询模型列表…';
  try {
    const res = await api('/api/provider/query-models', {
      method: 'POST',
      body: {
        baseUrl: els.providerBaseUrl.value.trim(),
        apiKey: els.providerApiKey.value.trim(),
      },
    });
    const models = res.models || [];
    els.modelDatalist.innerHTML = '';
    for (const m of models) {
      const opt = document.createElement('option');
      opt.value = m.id;
      els.modelDatalist.appendChild(opt);
    }
    if (!els.providerModel.value && models.length) els.providerModel.value = models[0].id;
    els.providerStatus.textContent = `查询到 ${models.length} 个模型：可在“模型名称”下拉中选择，或直接输入。`;
  } catch (err) {
    els.providerStatus.textContent = `查询失败：${err.message}`;
  } finally {
    els.queryModelsBtn.disabled = false;
  }
});

els.providerSaveBtn.addEventListener('click', async () => {
  els.providerSaveBtn.disabled = true;
  els.providerStatus.textContent = '正在应用并重启 Codex…';
  try {
    const res = await api('/api/provider', {
      method: 'POST',
      body: {
        provider: els.providerSelect.value,
        baseUrl: els.providerBaseUrl.value.trim(),
        apiKey: els.providerApiKey.value.trim(),
        model: els.providerModel.value.trim(),
      },
    });
    els.providerApiKey.value = res.provider.apiKey || '';
    els.providerApiKey.placeholder = res.provider.apiKey;
    els.providerStatus.textContent = `已应用 ${res.provider.provider} / ${res.provider.model}，Codex 已重启（进行中的任务已中断）。`;
    await loadModels();
    await refreshAccount();
  } catch (err) {
    els.providerStatus.textContent = `应用失败：${err.message}`;
  } finally {
    els.providerSaveBtn.disabled = false;
  }
});

// --- 亮暗主题切换 ---
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  els.themeBtn.textContent = theme === 'dark' ? '☀️' : '🌙';
  els.themeBtn.title = theme === 'dark' ? '切换到亮色' : '切换到暗色';
  try {
    localStorage.setItem('codexWebTheme', theme);
  } catch {}
}

els.themeBtn.addEventListener('click', () => {
  const cur = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
  applyTheme(cur === 'dark' ? 'light' : 'dark');
});

els.searchInput.addEventListener('input', () => {
  state.search = els.searchInput.value;
  renderProjectList();
});

// ---------------------------------------------------------------------------
// Models / threads
// ---------------------------------------------------------------------------

async function loadModels() {
  try {
    const res = await api('/api/models');
    state.models = res.data || [];
    fillModelSelects();
  } catch (err) {
    showError(`加载模型列表失败：${err.message}`);
  }
}

function fillModelSelects() {
  for (const sel of [els.modelSelect, els.composerModelSelect]) {
    const current = sel.value;
    sel.innerHTML = '';
    for (const m of state.models) {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.displayName || m.id;
      sel.appendChild(opt);
    }
    if (current && [...sel.options].some((o) => o.value === current)) {
      sel.value = current;
    } else if (!current) {
      const def = state.models.find((m) => m.isDefault) || state.models[0];
      if (def) sel.value = def.id;
    }
  }
}

async function loadThreads(archived = false) {
  try {
    const res = await api('/api/threads' + (archived ? '?archived=1' : ''));
    if (archived) state.archivedThreads = res.data || [];
    else state.threads = res.data || [];
  } catch {
    if (archived) state.archivedThreads = [];
    else state.threads = [];
  }
  renderProjectList();
}

async function refreshHistory() {
  await Promise.all([loadThreads(false), loadThreads(true)]);
}

async function loadProjects() {
  try {
    const res = await api('/api/projects');
    state.projects = res.data || [];
  } catch {
    state.projects = [];
  }
  renderProjectList();
}

function fmtRelative(ts) {
  if (!ts) return '';
  const diff = Date.now() / 1000 - ts;
  if (diff < 60) return '刚刚';
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)} 天前`;
  return fmtTime(ts);
}

function latestOf(list) {
  return list.reduce((m, t) => Math.max(m, t.updatedAt || t.createdAt || 0), 0);
}

const collapsedKey = 'codexWebCollapsedProjects';
let collapsedProjects = new Set();
try {
  collapsedProjects = new Set(JSON.parse(localStorage.getItem(collapsedKey) || '[]'));
} catch {}

function persistCollapsed() {
  try {
    localStorage.setItem(collapsedKey, JSON.stringify([...collapsedProjects]));
  } catch {}
}

// 当前会话权限预设（对照桌面端快速切换）
const PERM_MODES = {
  full: {
    label: '完全访问',
    approvalPolicy: 'never',
    sandboxPolicy: { type: 'dangerFullAccess' },
    threadSandbox: 'danger-full-access',
  },
  workspace: {
    label: '工作区写入',
    approvalPolicy: 'on-request',
    sandboxPolicy: { type: 'workspaceWrite' },
    threadSandbox: 'workspace-write',
  },
  readonly: {
    label: '只读',
    approvalPolicy: 'on-request',
    sandboxPolicy: { type: 'readOnly' },
    threadSandbox: 'read-only',
  },
};

const permKey = 'codexWebThreadPerms';
let threadPerms = {};
try {
  threadPerms = JSON.parse(localStorage.getItem(permKey) || '{}');
} catch {}

function saveThreadPerms() {
  try {
    localStorage.setItem(permKey, JSON.stringify(threadPerms));
  } catch {}
}

function currentPerm(threadId) {
  return PERM_MODES[threadPerms[threadId] || 'workspace'] || PERM_MODES.workspace;
}

// 会话历史按工作区间（cwd 文件夹）分组
function renderProjectList() {
  els.projectList.innerHTML = '';
  const source = state.showArchived ? state.archivedThreads : state.threads;
  let threads = [...source].sort(
    (a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)
  );
  const q = state.search.trim().toLowerCase();
  if (q) {
    threads = threads.filter((t) =>
      (t.name || '').toLowerCase().includes(q) ||
      (t.preview || '').toLowerCase().includes(q) ||
      (t.id || '').toLowerCase().includes(q) ||
      (t.cwd || '').toLowerCase().includes(q)
    );
  }

  const groups = new Map();
  for (const t of threads) {
    const key = t.cwd || '(未分组)';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  const groupEntries = [...groups.entries()].sort((a, b) => latestOf(b[1]) - latestOf(a[1]));

  // 把已有但还没有会话的项目文件夹也显示出来（空项目）
  const knownPaths = new Set(groupEntries.map(([p]) => p));
  for (const p of state.projects) {
    if (!knownPaths.has(p.path)) groupEntries.push([p.path, []]);
  }

  if (groupEntries.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'muted small';
    empty.style.padding = '10px 4px';
    empty.textContent = state.showArchived
      ? (q ? '没有匹配的归档会话。' : '暂无归档会话。')
      : (q ? '没有匹配的会话。' : '暂无会话，点击上方「新建会话」或直接输入开始。');
    els.projectList.appendChild(empty);
    return;
  }

  for (const [cwd, list] of groupEntries) {
    const group = document.createElement('div');
    group.className = 'project-group';

    const header = document.createElement('div');
    header.className = 'project-header';
    const arrow = document.createElement('span');
    arrow.className = 'project-arrow';
    const name = document.createElement('span');
    name.className = 'project-name';
    name.textContent = cwd;
    name.title = cwd;
    const count = document.createElement('span');
    count.className = 'project-count';
    count.textContent = list.length;
    header.append(arrow, name, count);

    const ul = document.createElement('ul');
    ul.className = 'thread-list';
    const collapsed = collapsedProjects.has(cwd);
    if (collapsed || list.length === 0) {
      ul.classList.add('hidden');
      arrow.textContent = '▸';
    } else {
      arrow.textContent = '▾';
    }

    for (const t of list) {
      const li = document.createElement('li');
      li.classList.add('thread-item');
      if (t.id === state.activeThreadId) li.classList.add('active');
      if (state.selectionMode && state.selected.has(t.id)) li.classList.add('selected');

      const main = document.createElement('div');
      main.className = 't-main';
      const content = document.createElement('div');
      content.className = 't-content';
      if (state.selectionMode) {
        const box = document.createElement('span');
        box.className = 'sel-box' + (state.selected.has(t.id) ? ' checked' : '');
        main.appendChild(box);
      }
      const title = document.createElement('div');
      title.className = 't-title';
      title.textContent = t.name || t.preview || t.id;
      const meta = document.createElement('div');
      meta.className = 't-meta';
      const status = t.status?.type || '';
      meta.textContent = `${fmtRelative(t.updatedAt || t.createdAt)}${status ? ' · ' + status : ''}`;
      content.append(title, meta);
      main.appendChild(content);
      main.addEventListener('click', () => {
        if (state.selectionMode) toggleSelect(t.id);
        else openThread(t.id);
      });

      const menuWrap = document.createElement('div');
      menuWrap.className = 't-menu-wrap';
      if (state.selectionMode) menuWrap.classList.add('hidden');
      const more = document.createElement('button');
      more.className = 't-more';
      more.textContent = '⋯';
      more.title = '管理会话';
      const menu = document.createElement('div');
      menu.className = 't-menu hidden';
      const actions = state.showArchived
        ? [['unarchive', '取消归档'], ['delete', '删除']]
        : [['rename', '重命名'], ['archive', '归档'], ['delete', '删除']];
      for (const [act, label] of actions) {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.act = act;
        b.textContent = label;
        if (act === 'delete') b.classList.add('danger');
        menu.appendChild(b);
      }
      more.addEventListener('click', (e) => {
        e.stopPropagation();
        closeAllMenus();
        menu.classList.toggle('hidden');
        if (!menu.classList.contains('hidden')) {
          const rect = menu.getBoundingClientRect();
          if (rect.bottom > window.innerHeight - 8) menu.classList.add('up');
          else menu.classList.remove('up');
        }
      });
      menu.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-act]');
        if (!b) return;
        e.stopPropagation();
        closeAllMenus();
        handleThreadAction(b.dataset.act, t);
      });
      menuWrap.append(more, menu);
      li.append(main, menuWrap);
      ul.appendChild(li);
    }

    const proj = state.projects.find((x) => x.path === cwd);
    header.addEventListener('click', () => {
      if (list.length === 0) {
        openNewThreadModal(proj?.name || '');
        return;
      }
      const nowCollapsed = !ul.classList.contains('hidden');
      ul.classList.toggle('hidden', nowCollapsed);
      arrow.textContent = nowCollapsed ? '▸' : '▾';
      if (nowCollapsed) collapsedProjects.add(cwd);
      else collapsedProjects.delete(cwd);
      persistCollapsed();
    });

    group.append(header, ul);
    els.projectList.appendChild(group);
  }
}

// --- 多选管理 ---
function visibleThreads() {
  const source = state.showArchived ? state.archivedThreads : state.threads;
  const q = state.search.trim().toLowerCase();
  let list = [...source];
  if (q) {
    list = list.filter((t) =>
      (t.name || '').toLowerCase().includes(q) ||
      (t.preview || '').toLowerCase().includes(q) ||
      (t.id || '').toLowerCase().includes(q) ||
      (t.cwd || '').toLowerCase().includes(q)
    );
  }
  return list;
}

function updateSelBar() {
  if (!state.selectionMode) return;
  els.selCount.textContent = `已选 ${state.selected.size} 项`;
  els.deleteSelectedBtn.disabled = state.selected.size === 0;
}

function toggleSelect(id) {
  if (state.selected.has(id)) state.selected.delete(id);
  else state.selected.add(id);
  renderProjectList();
  updateSelBar();
}

function setSelectionMode(on) {
  state.selectionMode = on;
  if (!on) state.selected.clear();
  els.selectionBar.classList.toggle('hidden', !on);
  els.manageBtn.classList.toggle('active', on);
  els.manageBtn.textContent = on ? '完成' : '多选';
  renderProjectList();
  updateSelBar();
}

els.manageBtn.addEventListener('click', () => setSelectionMode(!state.selectionMode));
els.cancelSelectBtn.addEventListener('click', () => setSelectionMode(false));
els.selectAllBtn.addEventListener('click', () => {
  const visible = visibleThreads();
  if (!visible.length) return;
  const allSelected = visible.every((t) => state.selected.has(t.id));
  for (const t of visible) {
    if (allSelected) state.selected.delete(t.id);
    else state.selected.add(t.id);
  }
  renderProjectList();
  updateSelBar();
});
els.deleteSelectedBtn.addEventListener('click', async () => {
  const ids = [...state.selected];
  if (!ids.length) return;
  if (!window.confirm(`确定删除选中的 ${ids.length} 个会话？删除后不可恢复。`)) return;
  els.deleteSelectedBtn.disabled = true;
  let failed = 0;
  for (const id of ids) {
    try {
      await api(`/api/threads/${encodeURIComponent(id)}/delete`, { method: 'POST' });
      if (state.activeThreadId === id) resetActive();
    } catch {
      failed++;
    }
  }
  await refreshHistory();
  setSelectionMode(false);
  if (failed) showError(`${failed} 个会话删除失败`);
});

function closeAllMenus() {
  for (const m of document.querySelectorAll('.t-menu')) m.classList.add('hidden');
}

function resetActive() {
  state.activeThreadId = null;
  els.messages.innerHTML = '';
  state.views.clear();
  els.chatTitle.textContent = '专业计算工作台';
  els.chatMeta.textContent = '';
  els.stopBtn.disabled = true;
  els.workingIndicator.classList.add('hidden');
}

async function handleThreadAction(act, t) {
  const label = t.name || t.preview || t.id;
  try {
    switch (act) {
      case 'rename': {
        state.renameTarget = t;
        els.renameInput.value = t.name || t.preview || '';
        els.renameModal.classList.remove('hidden');
        els.renameInput.focus();
        break;
      }
      case 'archive': {
        await api(`/api/threads/${encodeURIComponent(t.id)}/archive`, { method: 'POST' });
        if (state.activeThreadId === t.id) resetActive();
        await refreshHistory();
        break;
      }
      case 'unarchive': {
        await api(`/api/threads/${encodeURIComponent(t.id)}/unarchive`, { method: 'POST' });
        await refreshHistory();
        break;
      }
      case 'delete': {
        if (!window.confirm(`确定删除会话「${label}」？删除后不可恢复。`)) return;
        await api(`/api/threads/${encodeURIComponent(t.id)}/delete`, { method: 'POST' });
        if (state.activeThreadId === t.id) resetActive();
        await refreshHistory();
        break;
      }
    }
  } catch (err) {
    showError(`操作失败：${err.message}`);
  }
}

els.renameCancelBtn.addEventListener('click', () => {
  els.renameModal.classList.add('hidden');
  state.renameTarget = null;
});
els.renameSaveBtn.addEventListener('click', async () => {
  const t = state.renameTarget;
  const name = els.renameInput.value.trim();
  if (!t || !name) return;
  els.renameSaveBtn.disabled = true;
  try {
    await api(`/api/threads/${encodeURIComponent(t.id)}/name`, {
      method: 'POST',
      body: { name },
    });
    els.renameModal.classList.add('hidden');
    state.renameTarget = null;
    if (state.activeThreadId === t.id) els.chatTitle.textContent = name;
    await refreshHistory();
  } catch (err) {
    showError(`重命名失败：${err.message}`);
  } finally {
    els.renameSaveBtn.disabled = false;
  }
});

function switchHistoryTab(archived) {
  setSelectionMode(false);
  state.showArchived = archived;
  els.allTab.classList.toggle('active', !archived);
  els.archivedTab.classList.toggle('active', archived);
  renderProjectList();
  if (archived && state.archivedThreads.length === 0) loadThreads(true);
}
els.allTab.addEventListener('click', () => switchHistoryTab(false));
els.archivedTab.addEventListener('click', () => switchHistoryTab(true));

// 点击其它位置时收起会话菜单
document.addEventListener('click', (e) => {
  if (!e.target.closest('.t-menu-wrap')) closeAllMenus();
});

// --- 新建会话弹窗 ---
function openNewThreadModal(prefillName) {
  els.projectNameInput.value = prefillName || '';
  els.projectStatus.classList.add('hidden');
  els.projectStatus.textContent = '';
  els.newThreadModal.classList.remove('hidden');
  els.projectNameInput.focus();
}
function closeNewThreadModal() {
  els.newThreadModal.classList.add('hidden');
}

els.newThreadBtn.addEventListener('click', () => openNewThreadModal());
els.cancelThreadBtn.addEventListener('click', closeNewThreadModal);
els.newThreadModal.addEventListener('click', (e) => {
  if (e.target === els.newThreadModal) closeNewThreadModal();
});

els.createThreadBtn.addEventListener('click', async () => {
  els.createThreadBtn.disabled = true;
  try {
    const name = els.projectNameInput.value.trim();
    if (!name) throw new Error('请输入项目名称');
    const proj = await api('/api/projects', { method: 'POST', body: { name } });
    els.projectStatus.textContent = proj.existed
      ? `「${proj.name}」已存在，将直接使用`
      : `已创建文件夹 ${proj.path}`;
    els.projectStatus.classList.remove('hidden');
    await loadProjects();

    const sandbox = els.sandboxSelect.value;
    const approval = els.approvalPolicySelect.value;
    let mode = 'full';
    if (sandbox === 'workspace-write') mode = 'workspace';
    else if (sandbox === 'read-only') mode = 'readonly';
    const res = await api('/api/threads', {
      method: 'POST',
      body: {
        model: els.modelSelect.value || undefined,
        cwd: proj.path,
        approvalPolicy: approval,
        sandbox,
      },
    });
    threadPerms[res.thread.id] = mode;
    saveThreadPerms();
    closeNewThreadModal();
    await loadThreads();
    // A brand-new thread has no history yet; skip the history fetch entirely.
    await openThread(res.thread.id, { skipResume: true, skipHistory: true });
    els.input.focus();
  } catch (err) {
    showError(`新建会话失败：${err.message}`);
  } finally {
    els.createThreadBtn.disabled = false;
  }
});

// ---------------------------------------------------------------------------
// Thread view
// ---------------------------------------------------------------------------

function ensureView(threadId) {
  if (!state.views.has(threadId)) {
    state.views.set(threadId, { items: new Map() });
  }
  return state.views.get(threadId);
}

function clearMessages() {
  els.messages.innerHTML = '';
  state.views.set(state.activeThreadId, { items: new Map() });
}

async function openThread(threadId, opts = {}) {
  state.activeThreadId = threadId;
  artifactHub.close();
  renderProjectList();
  els.chatTitle.textContent = threadId;
  const threadMeta = [...state.threads, ...state.archivedThreads].find((t) => t.id === threadId);
  const workspace = threadMeta?.cwd || state.defaultCwd;
  artifactHub.setWorkspace(workspace);
  artifactHub.refresh();
  els.permSelect.value = threadPerms[threadId] || 'workspace';
  const perm = currentPerm(threadId);
  els.chatMeta.textContent = [threadMeta?.cwd, perm.label].filter(Boolean).join(' · ');
  if (!els.filePanel.classList.contains('hidden')) loadFs(fsRoot());
  els.sendBtn.disabled = false;
  els.stopBtn.disabled = true;
  clearMessages();

  if (!opts.skipResume) {
    try {
      await api(`/api/threads/${encodeURIComponent(threadId)}/resume`, { method: 'POST' });
    } catch (err) {
      showError(`恢复会话失败：${err.message}`);
    }
  }

  if (opts.skipHistory) {
    els.messages.scrollTop = els.messages.scrollHeight;
  } else try {
    const res = await api(`/api/threads/${encodeURIComponent(threadId)}/history`);
    if (state.activeThreadId !== threadId) return;
    const thread = res.thread || {};
    els.chatTitle.textContent = thread.name || threadMeta?.name || '任务对话';
    if (thread.cwd && thread.cwd !== workspace) {
      artifactHub.setWorkspace(thread.cwd);
      artifactHub.refresh();
    }
    const turns = thread.turns || [];
    for (const turn of turns) {
      for (const item of turn.items || []) {
        renderItem(threadId, item, { fromHistory: true, turnId: turn.id });
      }
    }
    // Re-attach any pending approvals for this thread (e.g. after a reload).
    const approvals = await api('/api/approvals');
    for (const req of approvals.data || []) {
      if (req.params?.threadId === threadId) handleApproval(req);
    }
    els.messages.scrollTop = els.messages.scrollHeight;
  } catch (err) {
    showError(`加载历史失败：${err.message}`);
  }
}

function executionGroup(threadId, turnId) {
  const view = ensureView(threadId);
  view.logs ??= new Map();
  const key = turnId || state.activeTurn[threadId] || 'execution';
  if (!view.logs.has(key)) {
    const section = document.createElement('details');
    section.className = 'execution-log';
    const summary = document.createElement('summary');
    summary.textContent = '执行记录';
    const body = document.createElement('div');
    body.className = 'execution-log-body';
    section.append(summary, body);
    els.messages.append(section);
    view.logs.set(key, { summary, body, count: 0, diff: null });
  }
  return view.logs.get(key);
}

const EXECUTION_ITEM_TYPES = new Set(['reasoning', 'commandExecution', 'fileChange', 'dynamicToolCall', 'mcpToolCall', 'webSearch', 'contextCompaction']);

function makeItemView(threadId, item, turnId) {
  const view = ensureView(threadId);
  const el = document.createElement('div');
  el.className = 'msg';
  el.dataset.itemId = item.id || '';

  const meta = document.createElement('div');
  meta.className = 'meta';
  const typeLabel = document.createElement('span');
  typeLabel.textContent = itemTypeLabel(item.type);
  meta.appendChild(typeLabel);
  const statusEl = document.createElement('span');
  statusEl.className = 'status-chip';
  meta.appendChild(statusEl);
  el.appendChild(meta);

  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  el.appendChild(bubble);

  const v = {
    el,
    bubble,
    type: item.type,
    id: item.id,
    statusEl,
    text: '',
    output: '',
    textEl: null,
    outEl: null,
    reasoningEl: null,
  };
  if (item.id) view.items.set(item.id, v);
  if (EXECUTION_ITEM_TYPES.has(item.type)) {
    const log = executionGroup(threadId, turnId);
    log.body.appendChild(el);
    log.summary.textContent = `执行记录 · ${++log.count} 项`;
  } else {
    els.messages.appendChild(el);
    els.messages.scrollTop = els.messages.scrollHeight;
  }
  return v;
}

function itemTypeLabel(type) {
  return {
    userMessage: '你',
    agentMessage: 'Codex',
    plan: '计划',
    reasoning: '推理',
    commandExecution: '命令',
    fileChange: '文件修改',
    webSearch: '搜索',
    enteredReviewMode: '评审',
    exitedReviewMode: '评审',
    contextCompaction: '上下文压缩',
    mcpToolCall: '工具',
    dynamicToolCall: '工具',
  }[type] || (type || '消息');
}

// 工具卡片：可折叠头部 + 内容体（命令输出 / diff 等）
function makeCollapsible(bubble, titleEl, bodyEl, startOpen) {
  const wrapper = document.createElement('div');
  wrapper.className = 'tool-card';
  const head = document.createElement('div');
  head.className = 'tool-head';
  const chevron = document.createElement('span');
  chevron.className = 'tool-chevron';
  chevron.textContent = startOpen ? '▾' : '▸';
  head.append(chevron, titleEl);
  const bodyWrap = document.createElement('div');
  bodyWrap.className = 'tool-body';
  if (!startOpen) bodyWrap.classList.add('hidden');
  head.addEventListener('click', () => {
    const open = bodyWrap.classList.toggle('hidden');
    chevron.textContent = open ? '▸' : '▾';
  });
  bodyWrap.appendChild(bodyEl);
  wrapper.append(head, bodyWrap);
  bubble.appendChild(wrapper);
}

function dynamicToolDetails(item) {
  const args = item.arguments == null ? '' : JSON.stringify(item.arguments, null, 2);
  const output = (item.contentItems || []).filter((entry) => entry.type === 'inputText').map((entry) => entry.text).join('\n');
  return [args, output].filter(Boolean).join('\n\n');
}

function renderItem(threadId, item, opts = {}) {
  const view = makeItemView(threadId, item, opts.turnId);
  const { bubble, statusEl } = view;

  switch (item.type) {
    case 'userMessage': {
      bubble.classList.add('msg-user-content');
      const text = (item.content || [])
        .filter((c) => c.type === 'text' || c.text !== undefined)
        .map((c) => c.text || '')
        .join('\n');
      bubble.textContent = text;
      break;
    }
    case 'agentMessage': {
      const p = document.createElement('div');
      view.textEl = p;
      bubble.appendChild(p);
      if (item.text) {
        view.text = item.text;
        p.innerHTML = renderMarkdown(item.text);
      }
      break;
    }
    case 'plan': {
      const p = document.createElement('div');
      view.textEl = p;
      bubble.appendChild(p);
      if (item.text) {
        view.text = item.text;
        p.innerHTML = renderMarkdown(item.text);
      }
      break;
    }
    case 'reasoning': {
      const details = document.createElement('details');
      details.className = 'reasoning';
      const sum = document.createElement('summary');
      sum.textContent = '推理过程';
      const body = document.createElement('div');
      body.className = 'body';
      view.textEl = body;
      details.appendChild(sum);
      details.appendChild(body);
      bubble.appendChild(details);
      if (item.summary) view.text = item.summary.join('\n');
      if (item.content) view.text += (view.text ? '\n' : '') + item.content.join('\n');
      if (view.text) body.textContent = view.text;
      break;
    }
    case 'commandExecution': {
      const title = document.createElement('span');
      title.className = 'tool-title';
      const cmdName = document.createElement('span');
      cmdName.className = 'cmd';
      cmdName.textContent = item.command || '';
      title.appendChild(cmdName);
      if (item.cwd) {
        const cwd = document.createElement('span');
        cwd.className = 'muted small';
        cwd.textContent = item.cwd;
        title.appendChild(cwd);
      }
      const out = document.createElement('pre');
      out.className = 'out';
      view.outEl = out;
      makeCollapsible(bubble, title, out, false);
      if (item.aggregatedOutput) {
        view.output = item.aggregatedOutput;
        out.textContent = item.aggregatedOutput;
      }
      break;
    }
    case 'dynamicToolCall': {
      const title = document.createElement('span');
      title.className = 'tool-title';
      title.textContent = item.tool || 'Forma 工具';
      const out = document.createElement('pre');
      out.className = 'out';
      out.textContent = dynamicToolDetails(item);
      view.outEl = out;
      makeCollapsible(bubble, title, out, item.success === false);
      break;
    }
    case 'fileChange': {
      const body = document.createElement('div');
      const changes = item.changes || [];
      for (const ch of changes) {
        const head = document.createElement('div');
        head.className = 'cmd-head';
        const p = document.createElement('span');
        p.className = 'cmd';
        p.textContent = `${ch.kind || 'change'} ${ch.path || ''}`;
        head.appendChild(p);
        body.appendChild(head);
        if (ch.diff) {
          const pre = document.createElement('pre');
          pre.textContent = ch.diff;
          body.appendChild(pre);
        }
      }
      const title = document.createElement('span');
      title.className = 'tool-title';
      title.textContent = `文件修改 · ${changes.length} 处`;
      makeCollapsible(bubble, title, body, false);
      break;
    }
    case 'webSearch': {
      const note = document.createElement('div');
      note.className = 'note';
      note.textContent = `搜索：${item.query || ''}`;
      bubble.appendChild(note);
      break;
    }
    case 'enteredReviewMode':
    case 'exitedReviewMode': {
      const note = document.createElement('div');
      note.className = 'note';
      note.textContent = item.review || itemTypeLabel(item.type);
      bubble.appendChild(note);
      break;
    }
    case 'contextCompaction': {
      const note = document.createElement('div');
      note.className = 'note';
      note.textContent = '上下文已压缩';
      bubble.appendChild(note);
      break;
    }
    default: {
      const note = document.createElement('div');
      note.className = 'note';
      note.textContent = `${item.type || 'item'} ${item.id || ''}`;
      bubble.appendChild(note);
    }
  }

  if (item.status) updateItemStatus(view, item.success === false ? 'failed' : item.status);
  if (item.exitCode != null) {
    statusEl.textContent = `退出码 ${item.exitCode}`;
    statusEl.classList.add(item.exitCode === 0 ? 'done' : 'err');
  }
  return view;
}

function updateItemStatus(view, status) {
  const map = {
    inProgress: '进行中',
    completed: '完成',
    failed: '失败',
    declined: '已拒绝',
    cancelled: '已取消',
    interrupted: '已中断',
  };
  view.statusEl.textContent = map[status] || status;
  view.statusEl.classList.remove('done', 'err');
  if (status === 'completed') view.statusEl.classList.add('done');
  if (status === 'failed' || status === 'declined' || status === 'cancelled' || status === 'interrupted') {
    view.statusEl.classList.add('err');
  }
}

// ---------------------------------------------------------------------------
// Live notifications
// ---------------------------------------------------------------------------

function handleNotification(msg) {
  const p = msg.params || {};

  switch (msg.method) {
    case 'thread/started':
      loadThreads();
      break;
    case 'thread/archived':
    case 'thread/unarchived':
    case 'thread/deleted':
      refreshHistory();
      break;
    case 'turn/started': {
      const tid = p.threadId || p.turn?.threadId;
      if (tid) {
        state.activeTurn[tid] = p.turn?.id;
        if (tid === state.activeThreadId) {
          els.stopBtn.disabled = false;
          els.workingIndicator.classList.remove('hidden');
        }
      }
      break;
    }
    case 'turn/completed': {
      const tid = p.threadId;
      if (tid) {
        delete state.activeTurn[tid];
        if (tid === state.activeThreadId) {
          els.stopBtn.disabled = true;
          els.workingIndicator.classList.add('hidden');
          artifactHub.refresh({ completed: p.turn?.status === 'completed' });
        }
        const status = p.turn?.status;
        if (status === 'failed' && p.turn?.error?.message) {
          showError(`任务失败：${p.turn.error.message}`);
        }
      }
      break;
    }
    case 'turn/diff/updated': {
      const tid = p.threadId;
      if (tid === state.activeThreadId && p.diff) {
        const log = executionGroup(tid, p.turnId);
        if (!log.diff) {
          const details = document.createElement('details');
          const title = document.createElement('summary');
          const output = document.createElement('pre');
          title.textContent = '本轮代码差异';
          details.append(title, output);
          log.body.append(details);
          log.diff = { details, output, text: '' };
          details.addEventListener('toggle', () => {
            output.textContent = details.open ? log.diff.text : '';
          });
        }
        log.diff.text = p.diff.length > 240000 ? `${p.diff.slice(0, 240000)}\n…其余改动可在成果文件中查看。` : p.diff;
        if (log.diff.details.open) log.diff.output.textContent = log.diff.text;
      }
      break;
    }
    case 'item/started': {
      if (p.threadId === state.activeThreadId && p.item) {
        if (!ensureView(p.threadId).items.has(p.item.id)) renderItem(p.threadId, p.item, { turnId: p.turnId });
      }
      break;
    }
    case 'item/completed': {
      if (p.threadId === state.activeThreadId && p.item) {
        const view = ensureView(p.threadId).items.get(p.item.id);
        if (view) {
          if (view.type === 'agentMessage' || view.type === 'plan') {
            view.text = p.item.text ?? view.text;
            if (view.textEl) view.textEl.innerHTML = renderMarkdown(view.text);
          }
          if (view.type === 'reasoning') {
            const s = [...(p.item.summary || []), ...(p.item.content || [])].join('\n');
            if (s && view.textEl) view.textEl.textContent = s;
          }
          if (view.type === 'commandExecution' && p.item.aggregatedOutput && view.outEl) {
            view.outEl.textContent = p.item.aggregatedOutput;
          }
          if (view.type === 'dynamicToolCall' && view.outEl) {
            view.outEl.textContent = dynamicToolDetails(p.item);
          }
          if (p.item.status) updateItemStatus(view, p.item.success === false ? 'failed' : p.item.status);
          if (p.item.exitCode != null) {
            view.statusEl.textContent = `退出码 ${p.item.exitCode}`;
            view.statusEl.classList.add(p.item.exitCode === 0 ? 'done' : 'err');
          }
          if (p.item.error) showError(`工具错误：${p.item.error}`);
        } else renderItem(p.threadId, p.item, { turnId: p.turnId });
      }
      break;
    }
    case 'item/agentMessage/delta':
    case 'item/plan/delta': {
      if (p.threadId === state.activeThreadId && p.itemId) {
        const view = ensureView(p.threadId).items.get(p.itemId);
        if (view && view.textEl) {
          view.text = (view.text || '') + (p.delta || '');
          view.textEl.innerHTML = renderMarkdown(view.text);
          els.messages.scrollTop = els.messages.scrollHeight;
        }
      }
      break;
    }
    case 'item/reasoning/summaryTextDelta': {
      if (p.threadId === state.activeThreadId && p.itemId) {
        const view = ensureView(p.threadId).items.get(p.itemId);
        if (view && view.textEl) {
          view.text = (view.text || '') + (p.delta || '');
          view.textEl.textContent = view.text;
        }
      }
      break;
    }
    case 'item/reasoning/textDelta': {
      if (p.threadId === state.activeThreadId && p.itemId) {
        const view = ensureView(p.threadId).items.get(p.itemId);
        if (view && view.textEl) {
          view.text = (view.text || '') + (p.delta || '');
          view.textEl.textContent = view.text;
        }
      }
      break;
    }
    case 'item/commandExecution/outputDelta': {
      if (p.threadId === state.activeThreadId && p.itemId) {
        const view = ensureView(p.threadId).items.get(p.itemId);
        if (view && view.outEl) {
          view.output = (view.output || '') + (p.delta || '');
          view.outEl.textContent = view.output;
          els.messages.scrollTop = els.messages.scrollHeight;
        }
      }
      break;
    }
    case 'thread/status/changed': {
      if (p.threadId === state.activeThreadId) {
        els.chatMeta.textContent = p.status?.activeFlags?.length
          ? `等待：${p.status.activeFlags.join(', ')}`
          : p.status?.type || '';
      }
      break;
    }
    case 'serverRequest/resolved': {
      removeApproval(p.threadId, p.requestId);
      break;
    }
    case 'error': {
      if (p.threadId === state.activeThreadId && p.error?.message) {
        showError(`Codex 错误：${p.error.message}`);
      }
      break;
    }
    case 'warning': {
      if (p.threadId === state.activeThreadId && p.message) {
        showError(`警告：${p.message}`);
      }
      break;
    }
    case 'account/updated':
      refreshAccount();
      break;
    case 'account/rateLimits/updated':
      break;
    default:
      break;
  }
}

// ---------------------------------------------------------------------------
// Approvals
// ---------------------------------------------------------------------------

function handleApproval(req) {
  const p = req.params || {};
  const tid = p.threadId;
  if (!tid || tid !== state.activeThreadId) return;

  const card = document.createElement('div');
  card.className = 'approval';
  card.dataset.requestId = req.id;

  const h = document.createElement('h4');
  h.textContent = approvalTitle(req.method);
  card.appendChild(h);

  if (p.command) {
    const pre = document.createElement('pre');
    pre.textContent = `$ ${p.command}` + (p.cwd ? `\n# ${p.cwd}` : '');
    card.appendChild(pre);
  }
  if (p.reason) {
    const note = document.createElement('div');
    note.className = 'muted small';
    note.textContent = `原因：${p.reason}`;
    card.appendChild(note);
  }
  if (req.method === 'item/fileChange/requestApproval' && p.itemId) {
    const view = ensureView(tid).items.get(p.itemId);
    if (view) card.appendChild(view.el.cloneNode(true));
  }

  const actions = document.createElement('div');
  actions.className = 'actions';
  const addBtn = (label, decision, kind) => {
    const b = document.createElement('button');
    b.className = 'btn small' + (kind === 'primary' ? ' primary' : kind === 'danger' ? ' danger' : '');
    b.textContent = label;
    b.addEventListener('click', async () => {
      b.disabled = true;
      try {
        await resolveApproval(req.id, decision, req.method);
      } catch (err) {
        showError(`审批响应失败：${err.message}`);
        b.disabled = false;
      }
    });
    actions.appendChild(b);
  };

  if (req.method === 'item/commandExecution/requestApproval') {
    addBtn('接受', 'accept', 'primary');
    addBtn('本次会话接受', 'acceptForSession');
    addBtn('拒绝', 'decline', 'danger');
    addBtn('取消', 'cancel');
  } else if (req.method === 'item/fileChange/requestApproval') {
    addBtn('接受', 'accept', 'primary');
    addBtn('本次会话接受', 'acceptForSession');
    addBtn('拒绝', 'decline', 'danger');
    addBtn('取消', 'cancel');
  } else if (req.method === 'item/permissions/requestApproval') {
    addBtn('不授权（继续）', 'decline', 'primary');
    addBtn('取消任务', 'cancel', 'danger');
  } else {
    addBtn('返回空响应', 'empty', 'primary');
    addBtn('取消任务', 'cancel', 'danger');
  }
  card.appendChild(actions);
  els.messages.appendChild(card);
  els.messages.scrollTop = els.messages.scrollHeight;

  if (!state.approvals.has(tid)) state.approvals.set(tid, new Map());
  state.approvals.get(tid).set(req.id, card);
}

function approvalTitle(method) {
  return {
    'item/commandExecution/requestApproval': '命令执行需要审批',
    'item/fileChange/requestApproval': '文件修改需要审批',
    'item/permissions/requestApproval': '权限请求',
    'tool/requestUserInput': '需要用户输入',
    'mcpServer/elicitation/request': 'MCP 请求确认',
  }[method] || `审批请求（${method}）`;
}

async function resolveApproval(requestId, decision, method) {
  let body;
  if (method === 'item/permissions/requestApproval') {
    body = { result: { permissions: [], scope: 'turn' } };
  } else if (method === 'item/commandExecution/requestApproval' || method === 'item/fileChange/requestApproval') {
    body = { decision };
  } else {
    body = { result: {} };
  }
  await api(`/api/approvals/${encodeURIComponent(requestId)}`, { method: 'POST', body });
}

function removeApproval(threadId, requestId) {
  const map = state.approvals.get(threadId);
  const card = map?.get(requestId);
  if (card) {
    card.remove();
    map.delete(requestId);
  }
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// 资源管理器（右侧抽屉，默认折叠）
// ---------------------------------------------------------------------------

function fsRoot() {
  const root = state.projectsRoot || state.defaultCwd;
  if (state.activeThreadId) {
    const t = [...state.threads, ...state.archivedThreads].find((x) => x.id === state.activeThreadId);
    const cwd = t?.cwd;
    if (cwd && (!root || cwd.startsWith(root))) return cwd;
  }
  return root;
}

function openFilePanel() {
  els.filePanel.classList.remove('hidden');
  loadFs(fsRoot());
}

function closeFilePanel() {
  els.filePanel.classList.add('hidden');
}

async function loadFs(path) {
  try {
    const res = await api(`/api/fs/list?path=${encodeURIComponent(path)}`);
    state.fs = { path: res.path, entries: res.entries || [] };
    renderFs();
  } catch (err) {
    showError(`加载文件失败：${err.message}`);
  }
}

function renderFs() {
  els.fpPath.textContent = state.fs.path || '';
  els.fpUp.disabled = !state.fs.path || state.fs.path === (state.projectsRoot || state.defaultCwd);
  els.fpList.innerHTML = '';
  for (const e of state.fs.entries) {
    const li = document.createElement('li');
    const icon = document.createElement('span');
    icon.className = 'fp-icon';
    icon.textContent = e.type === 'dir' ? '📁' : '📄';
    const name = document.createElement('span');
    name.className = 'fp-name';
    name.textContent = e.name;
    name.title = e.path;
    const meta = document.createElement('span');
    meta.className = 'fp-meta';
    meta.textContent = e.type === 'dir' ? '' : fmtSize(e.size);
    li.append(icon, name, meta);
    li.addEventListener('click', () => {
      if (e.type === 'dir') loadFs(e.path);
      else openPreview(e);
    });
    els.fpList.appendChild(li);
  }
  if (!state.fs.entries.length) {
    const empty = document.createElement('li');
    empty.className = 'muted small';
    empty.style.pointerEvents = 'none';
    empty.textContent = '（空文件夹）';
    els.fpList.appendChild(empty);
  }
}

els.filePanelBtn.addEventListener('click', () => {
  if (els.filePanel.classList.contains('hidden')) openFilePanel();
  else closeFilePanel();
});
els.filePanelClose.addEventListener('click', closeFilePanel);
els.fpUp.addEventListener('click', () => {
  if (!state.fs.path) return;
  const parent = state.fs.path.replace(/[\\/]+$/, '').replace(/[\\/][^\\/]+$/, '');
  if (parent && (!state.projectsRoot || parent.startsWith(state.projectsRoot))) loadFs(parent);
});
els.fpRefresh.addEventListener('click', () => {
  if (state.fs.path) loadFs(state.fs.path);
});

// --- 文件快速预览 ---
const PREVIEW_TEXT_EXTS = new Set([
  'md', 'markdown', 'txt', 'log', 'ini', 'cfg', 'conf', 'toml',
  'cs', 'xaml', 'py', 'js', 'mjs', 'ts', 'tsx', 'jsx',
  'json', 'yaml', 'yml', 'xml', 'html', 'htm', 'css', 'scss', 'less',
  'sh', 'bash', 'ps1', 'sql',
]);
const PREVIEW_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico', 'svg']);
const MAX_PREVIEW_TEXT = 2 * 1024 * 1024;

function fsReadUrl(p, inline) {
  return `/api/fs/read?path=${encodeURIComponent(p)}${inline ? '&inline=1' : ''}`;
}

const artifactHub = window.createArtifactHub({
  list: (path) => api(`/api/fs/list?path=${encodeURIComponent(path)}`),
  urlFor: fsReadUrl,
  markdown: renderMarkdown,
  openPreview,
});

function openPreview(e) {
  const ext = (e.name.split('.').pop() || '').toLowerCase();
  const isText = PREVIEW_TEXT_EXTS.has(ext);
  const isImage = PREVIEW_IMAGE_EXTS.has(ext);
  const isPdf = ext === 'pdf';
  if (ext === 'glb') { showPreview(e.name, e.path, 'glb'); return; }
  if (!isText && !isImage && !isPdf) {
    window.location.href = fsReadUrl(e.path);
    return;
  }
  if (isText && e.size > MAX_PREVIEW_TEXT) {
    window.location.href = fsReadUrl(e.path);
    return;
  }
  showPreview(e.name, e.path, isText ? 'text' : isImage ? 'image' : 'pdf');
}

function showPreview(name, path, kind) {
  els.previewTitle.textContent = name;
  els.previewBody.innerHTML = '<div class="muted small" style="padding:14px">加载中…</div>';
  els.previewModal.classList.remove('hidden');
  els.previewDownload.onclick = () => {
    window.location.href = fsReadUrl(path);
  };

  if (kind === 'glb') {
    els.previewBody.replaceChildren();
    const host = document.createElement('div');
    host.className = 'geometry-host';
    els.previewBody.append(host);
    window.openGeometryPreview(host, fsReadUrl(path, true), name);
    return;
  }
  if (kind === 'pdf') {
    els.previewBody.innerHTML = `<iframe class="preview-pdf" src="${fsReadUrl(path, true)}"></iframe>`;
    return;
  }
  fetch(fsReadUrl(path, true))
    .then((r) => {
      if (!r.ok) throw new Error(`加载失败 (${r.status})`);
      return kind === 'image' ? r.blob() : r.text();
    })
    .then((data) => {
      if (kind === 'image') {
        const url = URL.createObjectURL(data);
        els.previewBody.innerHTML = '';
        const img = document.createElement('img');
        img.className = 'preview-img';
        img.src = url;
        img.alt = name;
        els.previewBody.appendChild(img);
      } else {
        renderPreviewText(name, data);
      }
    })
    .catch((err) => {
      els.previewBody.innerHTML = `<div class="error-banner" style="margin:0">预览失败：${escapeHtml(err.message)}</div>`;
    });
}

function renderPreviewText(name, text) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  let html;
  if (ext === 'md' || ext === 'markdown') {
    html = `<div class="preview-md">${renderMarkdown(text)}</div>`;
  } else if (ext === 'json') {
    try {
      html = `<pre class="preview-text">${escapeHtml(JSON.stringify(JSON.parse(text), null, 2))}</pre>`;
    } catch {
      html = `<pre class="preview-text">${escapeHtml(text)}</pre>`;
    }
  } else {
    html = `<pre class="preview-text">${escapeHtml(text)}</pre>`;
  }
  els.previewBody.innerHTML = html;
}

function closePreview() {
  els.previewModal.classList.add('hidden');
  els.previewBody.innerHTML = '';
}
els.previewClose.addEventListener('click', closePreview);
els.previewCloseBtn.addEventListener('click', closePreview);
els.previewModal.addEventListener('click', (e) => {
  if (e.target === els.previewModal) closePreview();
});

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

function uploadCwd() {
  if (state.activeThreadId) {
    const t = [...state.threads, ...state.archivedThreads].find((x) => x.id === state.activeThreadId);
    if (t?.cwd) return t.cwd;
  }
  return state.defaultCwd || '';
}

function fmtSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function renderAttachBar() {
  els.attachBar.innerHTML = '';
  if (!state.attachments.length) {
    els.attachBar.classList.add('hidden');
    return;
  }
  els.attachBar.classList.remove('hidden');
  state.attachments.forEach((a, i) => {
    const chip = document.createElement('span');
    chip.className = 'attach-chip';
    const info = document.createElement('span');
    info.className = 'attach-info';
    const status = a.status === 'ok' ? '✓' : a.status === 'error' ? '✗' : '…';
    info.textContent = `${status} ${a.name} (${fmtSize(a.size)})`;
    if (a.status === 'error' && a.error) info.title = a.error;
    const rm = document.createElement('button');
    rm.className = 'attach-rm';
    rm.textContent = '×';
    rm.title = '移除';
    rm.addEventListener('click', () => {
      state.attachments.splice(i, 1);
      renderAttachBar();
    });
    chip.append(info, rm);
    els.attachBar.appendChild(chip);
  });
}

async function uploadFiles(fileList) {
  const files = [...fileList];
  if (!files.length) return;
  const cwd = uploadCwd() || state.defaultCwd || '/vol1/1000/projects';
  for (const f of files) {
    state.attachments.push({ name: f.name, size: f.size, type: f.type, path: null, status: 'uploading' });
  }
  renderAttachBar();

  const fd = new FormData();
  fd.append('cwd', cwd);
  for (const f of files) fd.append('files', f, f.name);
  try {
    const res = await fetch('/api/upload', { method: 'POST', body: fd });
    const data = await res.json();
    if (!res.ok || data.error) throw new Error(data.error?.message || `上传失败 (${res.status})`);
    const saved = data.files || [];
    for (let i = 0; i < files.length; i++) {
      const idx = state.attachments.length - files.length + i;
      const target = state.attachments[idx];
      const s = saved[i];
      if (target && s) {
        target.path = s.path;
        target.status = 'ok';
      }
    }
  } catch (err) {
    for (let i = state.attachments.length - files.length; i < state.attachments.length; i++) {
      const a = state.attachments[i];
      if (a.status !== 'ok') {
        a.status = 'error';
        a.error = err.message;
      }
    }
  }
  renderAttachBar();
}

els.attachBtn.addEventListener('click', () => els.fileInput.click());
els.fileInput.addEventListener('change', () => {
  uploadFiles(els.fileInput.files);
  els.fileInput.value = '';
});

async function sendMessage() {
  const text = els.input.value.trim();
  if (!text && !state.attachments.length) return;
  if (state.attachments.some((a) => a.status !== 'ok')) {
    showError('有文件还在上传或上传失败，请先处理后再发送');
    return;
  }
  els.input.value = '';
  autosize();
  try {
    const tid = await ensureThread();
    const perm = currentPerm(tid);
    const textFiles = state.attachments.filter((a) => !(a.type || '').startsWith('image/'));
    let full = text;
    if (textFiles.length) {
      full += (full ? '\n\n' : '') + textFiles.map((a) => `（上传附件：${a.path}）`).join('\n');
    }
    const items = [{ type: 'text', text: full }];
    for (const a of state.attachments) {
      if ((a.type || '').startsWith('image/')) items.push({ type: 'localImage', path: a.path });
    }
    await api(`/api/threads/${encodeURIComponent(tid)}/turns`, {
      method: 'POST',
      body: {
        input: items,
        model: els.composerModelSelect.value || undefined,
        effort: els.effortSelect.value || undefined,
        approvalPolicy: perm.approvalPolicy,
        sandboxPolicy: perm.sandboxPolicy,
      },
    });
    state.attachments = [];
    renderAttachBar();
  } catch (err) {
    showError(`发送失败：${err.message}`);
    els.input.value = text;
  }
}

// 未选择会话时，直接输入会自动按默认工作区间新建会话（类似桌面端 New chat）
async function ensureThread() {
  if (state.activeThreadId) return state.activeThreadId;
  const perm = PERM_MODES.workspace;
  const res = await api('/api/threads', {
    method: 'POST',
    body: {
      model: els.composerModelSelect.value || undefined,
      cwd: state.defaultCwd || undefined,
      approvalPolicy: perm.approvalPolicy,
      sandbox: perm.threadSandbox,
    },
  });
  threadPerms[res.thread.id] = 'workspace';
  saveThreadPerms();
  await loadThreads();
  await openThread(res.thread.id, { skipResume: true, skipHistory: true });
  return res.thread.id;
}

async function stopTurn() {
  const tid = state.activeThreadId;
  const turnId = state.activeTurn[tid];
  if (!tid || !turnId) return;
  try {
    await api(`/api/threads/${encodeURIComponent(tid)}/interrupt`, {
      method: 'POST',
      body: { turnId },
    });
  } catch (err) {
    showError(`停止失败：${err.message}`);
  }
}

async function runShellCommand() {
  const cmd = els.shellCommandInput.value.trim();
  if (!cmd || !state.activeThreadId) return;
  els.shellCommandInput.value = '';
  try {
    await api(`/api/threads/${encodeURIComponent(state.activeThreadId)}/shellCommand`, {
      method: 'POST',
      body: { command: cmd },
    });
  } catch (err) {
    showError(`运行命令失败：${err.message}`);
  }
}

els.sendBtn.addEventListener('click', sendMessage);
els.stopBtn.addEventListener('click', stopTurn);
els.shellCommandBtn.addEventListener('click', runShellCommand);
els.permSelect.addEventListener('change', () => {
  const tid = state.activeThreadId;
  if (!tid) return;
  threadPerms[tid] = els.permSelect.value;
  saveThreadPerms();
  const threadMeta = state.threads.find((t) => t.id === tid);
  els.chatMeta.textContent = [threadMeta?.cwd, currentPerm(tid).label].filter(Boolean).join(' · ');
});
els.shellCommandInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); runShellCommand(); }
});

function autosize() {
  els.input.style.height = 'auto';
  els.input.style.height = Math.min(els.input.scrollHeight, 200) + 'px';
}
els.input.addEventListener('input', autosize);
els.input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    sendMessage();
  }
});

// ---------------------------------------------------------------------------
// SSE
// ---------------------------------------------------------------------------

function connectSSE() {
  const es = new EventSource('/events');

  es.addEventListener('snapshot', (e) => {
    const snap = JSON.parse(e.data);
    if (snap.status) setStatus(snap.status, snap.detail);
    if (snap.account) state.account = snap.account;
    renderLogin();
    if (Array.isArray(snap.models) && snap.models.length) {
      state.models = snap.models;
      fillModelSelects();
    }
    if (Array.isArray(snap.threads)) {
      state.threads = snap.threads;
      renderProjectList();
    }
    for (const req of snap.pendingApprovals || []) {
      handleApproval(req);
    }
  });

  es.addEventListener('status', (e) => {
    const s = JSON.parse(e.data);
    setStatus(s.status, s.detail);
  });

  es.addEventListener('notification', (e) => {
    handleNotification(JSON.parse(e.data));
  });

  es.addEventListener('approval/request', (e) => {
    handleApproval(JSON.parse(e.data));
  });

  es.onerror = () => {
    setStatus('connecting', null);
  };
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

document.getElementById('welcomeSettings').onclick = () => els.settingsBtn.click();
document.querySelectorAll('[data-task]').forEach(b => b.onclick = () => { els.input.value = b.dataset.task; els.input.dispatchEvent(new Event('input')); els.input.focus(); });
const welcome = document.getElementById('welcome');
const syncWelcome = () => { welcome.hidden = !!state.activeThreadId || els.messages.children.length > 0; };
new MutationObserver(syncWelcome).observe(els.messages, { childList: true });
new MutationObserver(syncWelcome).observe(els.chatTitle, { childList: true, characterData: true, subtree: true });
(async function init() {
  applyTheme(document.documentElement.dataset.theme || 'dark');
  connectSSE();
  try {
    const health = await api('/api/health');
    setStatus(health.status, health.detail);
    state.defaultCwd = health.defaultCwd || '';
    state.projectsRoot = health.projectsRoot || health.defaultCwd || '';
    if (!state.activeThreadId) {
      artifactHub.setWorkspace(state.defaultCwd);
      artifactHub.refresh();
    }
    if (health.status === 'ready' && !health.providerConfigured) els.settingsBtn.click();
    els.projectRootHint.textContent = `将在 ${state.defaultCwd || '/vol1/1000/projects'}/<名称> 创建`;
    if (health.status === 'ready') els.sendBtn.disabled = false;
  } catch {
    setStatus('error', '无法连接后端服务');
  }
  await Promise.all([refreshAccount(), loadModels(), loadThreads(), loadProjects()]);
})();

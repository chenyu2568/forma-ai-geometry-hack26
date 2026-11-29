'use strict';

/*
 * Provider configuration for Codex.
 *
 * Codex reads its model provider settings from ~/.codex/config.toml plus a
 * model catalog (models.json). This module turns a simple
 * { baseUrl, apiKey, model, provider } triple into those files, while
 * preserving any other config the user already has (MCP servers, skills,
 * project trust, ...).
 *
 * Two configuration channels are supported:
 *   1. Environment variables at container start (see docker-entrypoint.sh /
 *      docker-compose.yml):  CODEX_PROVIDER, CODEX_BASE_URL, CODEX_API_KEY,
 *      CODEX_MODEL
 *   2. In-page settings after the app is running (POST /api/provider)
 *
 * CLI usage:
 *   node lib/provider.js --apply-env   # apply settings from the environment
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { MODEL_TEMPLATES } = require('./model-templates');

const CODEX_HOME =
  process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const CONFIG_PATH = path.join(CODEX_HOME, 'config.toml');
const MODELS_PATH =
  process.env.CODEX_MODELS_JSON || path.join(CODEX_HOME, 'models.json');
const STATE_PATH =
  process.env.CODEX_PROVIDER_STATE || path.join(CODEX_HOME, 'provider.json');

const PROVIDER_IDS = [
  'openai',
  'deepseek',
  'qwen',
  'moonshot',
  'zhipu',
  'doubao',
  'baidu',
  'minimax',
  'siliconflow',
  'openrouter',
  'ollama',
  'gemini',
  'xai',
  'custom',
];
const DEEPSEEK_CATALOG_PATH = path.join(__dirname, '..', 'vendor', 'codex', 'deepseek-models.json');
const DEEPSEEK_MODELS = [
  'deepseek-flash',
  'deepseek-v4-flash',
  'deepseek-v4-pro',
  'deepseek-v4-flash-vision-exp',
];

const PRESETS = {
  openai: { baseUrl: 'https://api.openai.com/v1', wireApi: 'responses' },
  deepseek: { baseUrl: 'https://api.deepseek.com/', wireApi: 'responses' },
  qwen: { baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', wireApi: 'responses' },
  moonshot: { baseUrl: 'https://api.moonshot.cn/v1', wireApi: 'responses' },
  zhipu: { baseUrl: 'https://open.bigmodel.cn/api/paas/v4', wireApi: 'responses' },
  doubao: { baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', wireApi: 'responses' },
  baidu: { baseUrl: 'https://qianfan.baidubce.com/v2', wireApi: 'responses' },
  minimax: { baseUrl: 'https://api.minimax.chat/v1', wireApi: 'responses' },
  siliconflow: { baseUrl: 'https://api.siliconflow.cn/v1', wireApi: 'responses' },
  openrouter: { baseUrl: 'https://openrouter.ai/api/v1', wireApi: 'responses' },
  ollama: { baseUrl: 'http://127.0.0.1:11434/v1', wireApi: 'responses' },
  gemini: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', wireApi: 'responses' },
  xai: { baseUrl: 'https://api.x.ai/v1', wireApi: 'responses' },
  custom: { baseUrl: '', wireApi: 'responses' },
};

// Base URL -> 提供商自动识别（环境变量 / 自定义 URL 场景）
const URL_HINTS = [
  { id: 'deepseek', re: /deepseek/i },
  { id: 'openai', re: /openai/i },
  { id: 'qwen', re: /dashscope|aliyun|aliyuncs/i },
  { id: 'moonshot', re: /moonshot/i },
  { id: 'zhipu', re: /bigmodel|zhipu/i },
  { id: 'doubao', re: /volces|ark|doubao/i },
  { id: 'baidu', re: /qianfan|baidubce/i },
  { id: 'minimax', re: /minimax/i },
  { id: 'siliconflow', re: /siliconflow/i },
  { id: 'openrouter', re: /openrouter/i },
  { id: 'ollama', re: /11434|ollama/i },
  { id: 'gemini', re: /generativelanguage|googleapis/i },
  { id: 'xai', re: /x\.ai|xai/i },
];

const MANAGED_TOP_KEYS = [
  'model',
  'model_provider',
  'preferred_auth_method',
  'forced_login_method',
  'model_catalog_json',
];

function maskKey(key) {
  if (!key) return '';
  if (key.length <= 8) return '********';
  return `${key.slice(0, 4)}****${key.slice(-4)}`;
}

function tomlEscape(s) {
  return JSON.stringify(String(s)).slice(1, -1);
}

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
  } catch {
    return null;
  }
}

function saveState(provider) {
  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
  fs.writeFileSync(
    STATE_PATH,
    JSON.stringify(
      {
        provider: provider.providerId,
        baseUrl: provider.baseUrl,
        apiKey: provider.apiKey,
        model: provider.model,
        updatedAt: new Date().toISOString(),
      },
      null,
      2
    )
  );
}

function effectiveFromEnv() {
  const baseUrl = (process.env.CODEX_BASE_URL || '').trim();
  const apiKey = (process.env.CODEX_API_KEY || '').trim();
  const model = (process.env.CODEX_MODEL || '').trim();
  let providerId = (process.env.CODEX_PROVIDER || '').trim() || 'custom';
  if (!PROVIDER_IDS.includes(providerId)) providerId = 'custom';
  if (providerId === 'custom' && baseUrl) {
    const hit = URL_HINTS.find((h) => h.re.test(baseUrl));
    if (hit) providerId = hit.id;
  }
  return { providerId, baseUrl, apiKey, model };
}

function parseConfigProvider() {
  try {
    const text = fs.readFileSync(CONFIG_PATH, 'utf8');
    const model = (text.match(/^model\s*=\s*"([^"]+)"/m) || [])[1];
    const providerId = (text.match(/^model_provider\s*=\s*"([^"]+)"/m) || [])[1];
    if (!model || !providerId) return null;
    const sectionRe = new RegExp(
      `\\[model_providers\\.${providerId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]\\s*\\n([\\s\\S]*?)(?=\\n\\[|$)`
    );
    const section = text.match(sectionRe);
    const body = section ? section[1] : '';
    const baseUrl = (body.match(/^base_url\s*=\s*"([^"]+)"/m) || [])[1];
    const apiKey = (body.match(/^experimental_bearer_token\s*=\s*"([^"]+)"/m) || [])[1];
    if (!baseUrl) return null;
    return { providerId: providerId === 'byok_openai' ? 'openai' : providerId, baseUrl, apiKey: apiKey || '', model, fromConfig: true };
  } catch {
    return null;
  }
}

function getEffectiveProvider() {
  const state = loadState();
  if (state && state.baseUrl && state.model) {
    return {
      providerId: PROVIDER_IDS.includes(state.provider) ? state.provider : 'custom',
      baseUrl: state.baseUrl,
      apiKey: state.apiKey || '',
      model: state.model,
    };
  }
  const fromConfig = parseConfigProvider();
  if (fromConfig && fromConfig.baseUrl && fromConfig.model) {
    return fromConfig;
  }
  return effectiveFromEnv();
}

function stripManagedConfig(text) {
  const lines = String(text || '').split('\n');
  const kept = [];
  let inManagedSection = false;
  for (const line of lines) {
    const trimmed = line.trim();
    const sectionMatch = trimmed.match(/^\[([^\]]+)\]/);
    if (sectionMatch) {
      const section = sectionMatch[1].trim();
      const isModelProviderSection =
        section.startsWith('model_providers.') &&
        (PROVIDER_IDS.includes(section.slice('model_providers.'.length)) || section === 'model_providers.byok_openai');
      inManagedSection = isModelProviderSection;
      if (inManagedSection) continue;
    }
    if (inManagedSection) continue;
    const keyMatch = trimmed.match(/^([A-Za-z0-9_]+)\s*=/);
    if (keyMatch && MANAGED_TOP_KEYS.includes(keyMatch[1])) continue;
    kept.push(line);
  }
  return kept.join('\n').trim();
}

function buildTopLevelConfig(provider) {
  const wireApi = PRESETS[provider.providerId]?.wireApi || 'responses';
  return [
    `model = "${tomlEscape(provider.model)}"`,
    `model_provider = "${tomlEscape(provider.providerId === 'openai' ? 'byok_openai' : provider.providerId)}"`,
    'preferred_auth_method = "apikey"',
    'forced_login_method = "api"',
    `model_catalog_json = "${tomlEscape(MODELS_PATH)}"`,
  ].join('\n') + '\n';
}

function buildProviderSection(provider) {
  const wireApi = PRESETS[provider.providerId]?.wireApi || 'responses';
  const lines = [
    `[model_providers.${tomlEscape(provider.providerId === 'openai' ? 'byok_openai' : provider.providerId)}]`,
    `name = "${tomlEscape(provider.providerId)}"`,
    `base_url = "${tomlEscape(provider.baseUrl)}"`,
    `wire_api = "${wireApi}"`,
  ];
  if (provider.apiKey) {
    lines.push(`experimental_bearer_token = "${tomlEscape(provider.apiKey)}"`);
  }
  return lines.join('\n') + '\n';
}

function buildModelsJson(model, baseUrl, providerId) {
  const tpl = MODEL_TEMPLATES[model] || {};
  const entry = {
    slug: model,
    base_instructions: 'You are a coding and geometry assistant working in the user’s task workspace. Use available tools to inspect inputs, execute work and verify results. Report actual tool failures and do not invent measurements.',
    prefer_websockets: false,
    support_verbosity: true,
    default_verbosity: 'low',
    apply_patch_tool_type: 'freeform',
    web_search_tool_type: 'text',
    input_modalities: tpl.inputModalities || ['text'],
    supports_image_detail_original: false,
    truncation_policy: { mode: 'tokens', limit: 10000 },
    supports_parallel_tool_calls: true,
    experimental_supported_tools: [],
    tool_mode: null,
    multi_agent_version: 'v2',
    use_responses_lite: false,
    include_skills_usage_instructions: false,
    auto_review_model_override: null,
    context_window: tpl.contextWindow || 131072,
    max_context_window: tpl.contextWindow || 131072,
    effective_context_window_percent: 95,
    auto_compact_token_limit: null,
    reasoning_summary_format: 'experimental',
    default_reasoning_summary: 'none',
    display_name: tpl.displayName || model,
    description:
      tpl.description ||
      `Custom model via ${baseUrl}${providerId ? ` (${providerId})` : ''}`,
    default_reasoning_level: 'high',
    supported_reasoning_levels: [
      { effort: 'low', description: 'Fast responses with lighter reasoning' },
      { effort: 'high', description: 'Extra high reasoning depth' },
      { effort: 'max', description: 'Maximum reasoning depth' },
    ],
    shell_type: 'shell_command',
    visibility: 'list',
    supported_in_api: true,
    priority: 1,
  };
  return JSON.stringify({ models: [entry] }, null, 2) + '\n';
}

function applyProvider(provider) {
  if (!provider || !provider.baseUrl || !provider.model) {
    throw new Error('Base URL 和模型名称不能为空');
  }
  if (!provider.providerId || !PROVIDER_IDS.includes(provider.providerId)) {
    provider.providerId = 'custom';
  }
  const endpoint = new URL(String(provider.baseUrl).trim());
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) throw new Error('Base URL 必须是 HTTP(S) API 根地址，不得包含凭据、查询或片段');
  for (const value of [provider.model, provider.apiKey]) if (/[\x00-\x1f\x7f]/.test(String(value))) throw new Error('模型名称或密钥含非法控制字符');
  provider.baseUrl = endpoint.href.replace(/\/+$/, '') + '/';

  fs.mkdirSync(CODEX_HOME, { recursive: true, mode: 0o700 });
  if (fs.existsSync(CONFIG_PATH)) {
    fs.copyFileSync(CONFIG_PATH, `${CONFIG_PATH}.bak-provider`);
    fs.chmodSync(`${CONFIG_PATH}.bak-provider`, 0o600);
  }
  const existing = fs.existsSync(CONFIG_PATH)
    ? fs.readFileSync(CONFIG_PATH, 'utf8')
    : '';
  const kept = stripManagedConfig(existing);
  // 顶层 managed 键必须写在所有 [table] 段之前，否则会被 TOML 解析器
  // 归入前一个段（例如 [projects."/workspace"]），导致 model /
  // model_catalog_json 等配置失效。保留的用户段放在中间，provider 表放最后。
  const merged =
    buildTopLevelConfig(provider) +
    (kept ? kept + '\n\n' : '') +
    buildProviderSection(provider);
  fs.writeFileSync(CONFIG_PATH, merged, { mode: 0o600 });
  fs.chmodSync(CONFIG_PATH, 0o600);
  fs.mkdirSync(path.dirname(MODELS_PATH), { recursive: true });
  let catalog = '';
  if (provider.providerId === 'deepseek' && DEEPSEEK_MODELS.includes(provider.model)) {
    try {
      const bundled = JSON.parse(fs.readFileSync(DEEPSEEK_CATALOG_PATH, 'utf8'));
      const legacy = bundled.models.find((entry) => entry.slug === 'deepseek-v4-flash');
      if (legacy && !bundled.models.some((entry) => entry.slug === 'deepseek-flash')) {
        bundled.models.unshift({ ...legacy, slug: 'deepseek-flash', display_name: 'DeepSeek Flash' });
      }
      catalog = JSON.stringify(bundled, null, 2) + '\n';
    } catch {}
  }
  fs.writeFileSync(
    MODELS_PATH,
    catalog || buildModelsJson(provider.model, provider.baseUrl, provider.providerId)
  );
  saveState(provider);
  fs.chmodSync(STATE_PATH, 0o600);
}

// 用 Base URL + API Key 查询提供商 /models 列表（OpenAI 兼容）
function queryModels(baseUrl, apiKey, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    let url = String(baseUrl || '').trim();
    if (!url) return reject(new Error('请先填写 Base URL'));
    if (!apiKey) return reject(new Error('请先填写 API Key'));
    url = url.replace(/\/+$/, '');
    if (!/\/models$/i.test(url)) url += '/models';
    const mod = /^https:/i.test(url) ? require('https') : require('http');
    const req = mod.get(
      url,
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
        },
        timeout: timeoutMs,
      },
      (res) => {
        let buf = '';
        res.on('data', (c) => (buf += c));
        res.on('end', () => {
          try {
            if (res.statusCode < 200 || res.statusCode >= 300) {
              let msg = `HTTP ${res.statusCode}`;
              try {
                const j = JSON.parse(buf);
                msg = j.error?.message || j.message || msg;
              } catch {}
              return reject(new Error(String(msg)));
            }
            const j = JSON.parse(buf);
            const data = Array.isArray(j.data)
              ? j.data
              : Array.isArray(j.models)
                ? j.models
                : [];
            const models = data
              .map((m) => ({
                id: m.id || m.model || m.name || '',
                ownedBy: m.owned_by || '',
              }))
              .filter((m) => m.id);
            if (!models.length) return reject(new Error('接口返回的模型列表为空'));
            resolve(models);
          } catch (e) {
            reject(new Error(`解析模型列表失败：${e.message}`));
          }
        });
      }
    );
    req.on('error', (e) => reject(new Error(`请求失败：${e.message}`)));
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('请求超时'));
    });
  });
}

function applyFromEnv() {
  const env = effectiveFromEnv();
  if (!env.baseUrl && !env.apiKey && !env.model) {
    process.stdout.write(
      'provider.js: 未提供 CODEX_BASE_URL / CODEX_API_KEY / CODEX_MODEL，跳过配置（可稍后在页面里配置）\n'
    );
    return;
  }
  if (!env.baseUrl || !env.model) {
    throw new Error('CODEX_BASE_URL 与 CODEX_MODEL 必须同时提供');
  }
  if (!env.apiKey) {
    throw new Error('CODEX_API_KEY 不能为空');
  }
  applyProvider(env);
  process.stdout.write(
    `provider.js: 已应用 provider=${env.providerId} baseUrl=${env.baseUrl} model=${env.model} apiKey=${maskKey(env.apiKey)}\n`
  );
}

if (require.main === module) {
  if (process.argv[2] === '--apply-env') {
    applyFromEnv();
  } else if (process.argv[2] === '--show') {
    const p = getEffectiveProvider();
    process.stdout.write(
      JSON.stringify(
        { provider: p.providerId, baseUrl: p.baseUrl, model: p.model, apiKey: maskKey(p.apiKey) },
        null,
        2
      ) + '\n'
    );
  } else {
    process.stderr.write('usage: node lib/provider.js --apply-env | --show\n');
    process.exit(1);
  }
}

module.exports = {
  CODEX_HOME,
  CONFIG_PATH,
  MODELS_PATH,
  PROVIDER_IDS,
  PRESETS,
  applyProvider,
  applyFromEnv,
  buildModelsJson,
  getEffectiveProvider,
  maskKey,
  parseConfigProvider,
  queryModels,
};

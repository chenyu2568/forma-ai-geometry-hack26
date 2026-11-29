'use strict';

/*
 * 模型预设模板库（models.json 模板）。
 *
 * 保存提供商配置时，如果模型命中这里的模板，会用模板里的元数据（上下文窗口、
 * 模态、显示名等）生成 models.json；未命中时回退到 lib/provider.js 里的通用默认值。
 * 条目按需增补即可，字段含义：
 *   provider        归属提供商（用于调试/展示）
 *   displayName     列表里显示的名字
 *   description     一句话说明
 *   contextWindow   上下文窗口（token）
 *   inputModalities 支持模态（text / image）
 */

const MODEL_TEMPLATES = {
  // ---- DeepSeek ----
  'deepseek-v4-flash': {
    provider: 'deepseek',
    displayName: 'DeepSeek-V4-Flash',
    description: 'Latest frontier agentic coding model.',
    contextWindow: 1048576,
    inputModalities: ['text'],
  },
  'deepseek-v4-pro': {
    provider: 'deepseek',
    displayName: 'DeepSeek-V4-Pro',
    description: 'Latest frontier agentic coding model (pro).',
    contextWindow: 1048576,
    inputModalities: ['text'],
  },
  'deepseek-v4-flash-vision-exp': {
    provider: 'deepseek',
    displayName: 'DeepSeek-V4-Flash-Vision-Exp',
    description: 'DeepSeek V4 Flash with vision (experimental).',
    contextWindow: 1048576,
    inputModalities: ['text', 'image'],
  },
  'deepseek-chat': {
    provider: 'deepseek',
    displayName: 'DeepSeek Chat',
    description: 'DeepSeek general chat model.',
    contextWindow: 131072,
    inputModalities: ['text'],
  },
  'deepseek-reasoner': {
    provider: 'deepseek',
    displayName: 'DeepSeek Reasoner',
    description: 'DeepSeek reasoning model.',
    contextWindow: 131072,
    inputModalities: ['text'],
  },

  // ---- OpenAI ----
  'gpt-5.6-sol': {
    provider: 'openai',
    displayName: 'GPT-5.6 Sol',
    description: 'OpenAI frontier model.',
    contextWindow: 400000,
    inputModalities: ['text'],
  },
  'gpt-5.6-mini': {
    provider: 'openai',
    displayName: 'GPT-5.6 Mini',
    description: 'OpenAI fast and capable model.',
    contextWindow: 400000,
    inputModalities: ['text'],
  },
  'gpt-5.6-terra': {
    provider: 'openai',
    displayName: 'GPT-5.6 Terra',
    description: 'OpenAI agentic coding model.',
    contextWindow: 400000,
    inputModalities: ['text'],
  },
  'o3': {
    provider: 'openai',
    displayName: 'o3',
    description: 'OpenAI reasoning model.',
    contextWindow: 200000,
    inputModalities: ['text'],
  },
  'o4-mini': {
    provider: 'openai',
    displayName: 'o4-mini',
    description: 'OpenAI compact reasoning model.',
    contextWindow: 200000,
    inputModalities: ['text'],
  },
  'gpt-4.1': {
    provider: 'openai',
    displayName: 'GPT-4.1',
    description: 'OpenAI long-context model.',
    contextWindow: 1048576,
    inputModalities: ['text'],
  },
  'gpt-4o': {
    provider: 'openai',
    displayName: 'GPT-4o',
    description: 'OpenAI multimodal model.',
    contextWindow: 131072,
    inputModalities: ['text', 'image'],
  },

  // ---- 阿里云百炼（DashScope OpenAI 兼容） ----
  'qwen-max': {
    provider: 'qwen',
    displayName: 'Qwen Max',
    description: '阿里云百炼 Qwen-Max',
    contextWindow: 131072,
    inputModalities: ['text'],
  },
  'qwen-plus': {
    provider: 'qwen',
    displayName: 'Qwen Plus',
    description: '阿里云百炼 Qwen-Plus',
    contextWindow: 131072,
    inputModalities: ['text'],
  },
  'qwen-turbo': {
    provider: 'qwen',
    displayName: 'Qwen Turbo',
    description: '阿里云百炼 Qwen-Turbo',
    contextWindow: 1048576,
    inputModalities: ['text'],
  },
  'qwen3-max': {
    provider: 'qwen',
    displayName: 'Qwen3 Max',
    description: '阿里云百炼 Qwen3-Max',
    contextWindow: 262144,
    inputModalities: ['text'],
  },
  'qwen3-235b-a22b-instruct': {
    provider: 'qwen',
    displayName: 'Qwen3 235B A22B Instruct',
    description: '阿里云百炼 Qwen3 开源版',
    contextWindow: 131072,
    inputModalities: ['text'],
  },
  'qwen-vl-max': {
    provider: 'qwen',
    displayName: 'Qwen VL Max',
    description: '阿里云百炼通义千问视觉模型',
    contextWindow: 32768,
    inputModalities: ['text', 'image'],
  },

  // ---- Moonshot Kimi ----
  'moonshot-v1-8k': {
    provider: 'moonshot',
    displayName: 'Moonshot V1 8K',
    description: 'Kimi moonshot-v1 8K',
    contextWindow: 8192,
    inputModalities: ['text'],
  },
  'moonshot-v1-32k': {
    provider: 'moonshot',
    displayName: 'Moonshot V1 32K',
    description: 'Kimi moonshot-v1 32K',
    contextWindow: 32768,
    inputModalities: ['text'],
  },
  'moonshot-v1-128k': {
    provider: 'moonshot',
    displayName: 'Moonshot V1 128K',
    description: 'Kimi moonshot-v1 128K',
    contextWindow: 131072,
    inputModalities: ['text'],
  },
  'kimi-k2': {
    provider: 'moonshot',
    displayName: 'Kimi K2',
    description: 'Kimi K2 agentic model',
    contextWindow: 131072,
    inputModalities: ['text'],
  },
  'kimi-k2-thinking': {
    provider: 'moonshot',
    displayName: 'Kimi K2 Thinking',
    description: 'Kimi K2 thinking model',
    contextWindow: 131072,
    inputModalities: ['text'],
  },

  // ---- 智谱 GLM ----
  'glm-4-plus': {
    provider: 'zhipu',
    displayName: 'GLM-4-Plus',
    description: '智谱 GLM-4-Plus',
    contextWindow: 131072,
    inputModalities: ['text'],
  },
  'glm-4-flash': {
    provider: 'zhipu',
    displayName: 'GLM-4-Flash',
    description: '智谱 GLM-4-Flash（免费模型）',
    contextWindow: 131072,
    inputModalities: ['text'],
  },
  'glm-4-air': {
    provider: 'zhipu',
    displayName: 'GLM-4-Air',
    description: '智谱 GLM-4-Air',
    contextWindow: 131072,
    inputModalities: ['text'],
  },
  'glm-4.5': {
    provider: 'zhipu',
    displayName: 'GLM-4.5',
    description: '智谱 GLM-4.5',
    contextWindow: 200000,
    inputModalities: ['text'],
  },
  'glm-4.5-flash': {
    provider: 'zhipu',
    displayName: 'GLM-4.5-Flash',
    description: '智谱 GLM-4.5-Flash（免费模型）',
    contextWindow: 200000,
    inputModalities: ['text'],
  },
  'glm-4v-plus': {
    provider: 'zhipu',
    displayName: 'GLM-4V-Plus',
    description: '智谱 GLM-4V-Plus 视觉模型',
    contextWindow: 32768,
    inputModalities: ['text', 'image'],
  },

  // ---- 火山方舟 Doubao ----
  'doubao-1-5-pro-32k': {
    provider: 'doubao',
    displayName: 'Doubao 1.5 Pro 32K',
    description: '火山方舟 Doubao-1.5-pro-32k',
    contextWindow: 32768,
    inputModalities: ['text'],
  },
  'doubao-1-5-pro-256k': {
    provider: 'doubao',
    displayName: 'Doubao 1.5 Pro 256K',
    description: '火山方舟 Doubao-1.5-pro-256k',
    contextWindow: 262144,
    inputModalities: ['text'],
  },
  'doubao-1-5-lite-32k': {
    provider: 'doubao',
    displayName: 'Doubao 1.5 Lite 32K',
    description: '火山方舟 Doubao-1.5-lite-32k',
    contextWindow: 32768,
    inputModalities: ['text'],
  },
  'doubao-seed-1-6': {
    provider: 'doubao',
    displayName: 'Doubao Seed 1.6',
    description: '火山方舟豆包 Seed 模型',
    contextWindow: 131072,
    inputModalities: ['text'],
  },
  'doubao-vision-pro-32k': {
    provider: 'doubao',
    displayName: 'Doubao Vision Pro 32K',
    description: '火山方舟视觉模型',
    contextWindow: 32768,
    inputModalities: ['text', 'image'],
  },

  // ---- 百度千帆 ERNIE ----
  'ernie-4.5-turbo-8k': {
    provider: 'baidu',
    displayName: 'ERNIE 4.5 Turbo 8K',
    description: '百度千帆 ERNIE-4.5-Turbo-8K',
    contextWindow: 8192,
    inputModalities: ['text'],
  },
  'ernie-speed-8k': {
    provider: 'baidu',
    displayName: 'ERNIE Speed 8K',
    description: '百度千帆 ERNIE-Speed-8K',
    contextWindow: 8192,
    inputModalities: ['text'],
  },
  'ernie-lite-8k': {
    provider: 'baidu',
    displayName: 'ERNIE Lite 8K',
    description: '百度千帆 ERNIE-Lite-8K',
    contextWindow: 8192,
    inputModalities: ['text'],
  },

  // ---- MiniMax ----
  'MiniMax-M1': {
    provider: 'minimax',
    displayName: 'MiniMax M1',
    description: 'MiniMax M1 模型',
    contextWindow: 131072,
    inputModalities: ['text'],
  },
  'MiniMax-Text-01': {
    provider: 'minimax',
    displayName: 'MiniMax Text-01',
    description: 'MiniMax Text-01（1M 上下文）',
    contextWindow: 1048576,
    inputModalities: ['text'],
  },
  'abab6.5s-chat': {
    provider: 'minimax',
    displayName: 'abab6.5s-chat',
    description: 'MiniMax abab6.5s-chat',
    contextWindow: 245760,
    inputModalities: ['text'],
  },

  // ---- 硅基流动 SiliconFlow ----
  'deepseek-ai/DeepSeek-V3': {
    provider: 'siliconflow',
    displayName: 'DeepSeek-V3（硅基流动）',
    description: 'SiliconFlow 托管的 DeepSeek-V3',
    contextWindow: 65536,
    inputModalities: ['text'],
  },
  'deepseek-ai/DeepSeek-R1': {
    provider: 'siliconflow',
    displayName: 'DeepSeek-R1（硅基流动）',
    description: 'SiliconFlow 托管的 DeepSeek-R1',
    contextWindow: 65536,
    inputModalities: ['text'],
  },
  'Qwen/Qwen2.5-72B-Instruct': {
    provider: 'siliconflow',
    displayName: 'Qwen2.5-72B-Instruct（硅基流动）',
    description: 'SiliconFlow 托管的 Qwen2.5-72B',
    contextWindow: 131072,
    inputModalities: ['text'],
  },
  'THUDM/glm-4-9b-chat': {
    provider: 'siliconflow',
    displayName: 'GLM-4-9B-Chat（硅基流动）',
    description: 'SiliconFlow 托管的 GLM-4-9B',
    contextWindow: 131072,
    inputModalities: ['text'],
  },

  // ---- OpenRouter ----
  'openai/gpt-5': {
    provider: 'openrouter',
    displayName: 'GPT-5（OpenRouter）',
    description: 'OpenRouter 托管的 GPT-5',
    contextWindow: 400000,
    inputModalities: ['text'],
  },
  'anthropic/claude-sonnet-4': {
    provider: 'openrouter',
    displayName: 'Claude Sonnet 4（OpenRouter）',
    description: 'OpenRouter 托管的 Claude Sonnet 4',
    contextWindow: 200000,
    inputModalities: ['text'],
  },
  'google/gemini-2.5-pro': {
    provider: 'openrouter',
    displayName: 'Gemini 2.5 Pro（OpenRouter）',
    description: 'OpenRouter 托管的 Gemini 2.5 Pro',
    contextWindow: 1048576,
    inputModalities: ['text', 'image'],
  },
  'deepseek/deepseek-chat': {
    provider: 'openrouter',
    displayName: 'DeepSeek Chat（OpenRouter）',
    description: 'OpenRouter 托管的 DeepSeek',
    contextWindow: 131072,
    inputModalities: ['text'],
  },

  // ---- xAI Grok ----
  'grok-4': {
    provider: 'xai',
    displayName: 'Grok 4',
    description: 'xAI Grok 4',
    contextWindow: 131072,
    inputModalities: ['text'],
  },
  'grok-3': {
    provider: 'xai',
    displayName: 'Grok 3',
    description: 'xAI Grok 3',
    contextWindow: 131072,
    inputModalities: ['text'],
  },
  'grok-2-vision-1212': {
    provider: 'xai',
    displayName: 'Grok 2 Vision',
    description: 'xAI Grok 2 Vision',
    contextWindow: 32768,
    inputModalities: ['text', 'image'],
  },

  // ---- Google Gemini（OpenAI 兼容端点） ----
  'gemini-2.5-pro': {
    provider: 'gemini',
    displayName: 'Gemini 2.5 Pro',
    description: 'Google Gemini 2.5 Pro',
    contextWindow: 1048576,
    inputModalities: ['text', 'image'],
  },
  'gemini-2.5-flash': {
    provider: 'gemini',
    displayName: 'Gemini 2.5 Flash',
    description: 'Google Gemini 2.5 Flash',
    contextWindow: 1048576,
    inputModalities: ['text', 'image'],
  },

  // ---- Ollama（本地） ----
  'llama3.1': {
    provider: 'ollama',
    displayName: 'Llama 3.1（Ollama）',
    description: 'Ollama 本地 Llama 3.1',
    contextWindow: 131072,
    inputModalities: ['text'],
  },
  'qwen2.5': {
    provider: 'ollama',
    displayName: 'Qwen2.5（Ollama）',
    description: 'Ollama 本地 Qwen2.5',
    contextWindow: 131072,
    inputModalities: ['text'],
  },
  'llava': {
    provider: 'ollama',
    displayName: 'LLaVA（Ollama）',
    description: 'Ollama 本地 LLaVA 视觉模型',
    contextWindow: 8192,
    inputModalities: ['text', 'image'],
  },
};

module.exports = { MODEL_TEMPLATES };

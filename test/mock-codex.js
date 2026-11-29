#!/usr/bin/env node
'use strict';

/*
 * A tiny in-memory mock of `codex app-server` (stdio transport, JSONL).
 * Used only for local smoke tests; not for production.
 */

const readline = require('readline');

const rl = readline.createInterface({ input: process.stdin });
const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');

let nextId = 1;
const threads = new Map();
const turns = new Map();
const pendingServerRequests = new Map();
let account = null;

const notify = (method, params) => send({ method, params });

function now() {
  return Date.now();
}

function streamTurn(threadId, turnId, prompt) {
  const t = (ms) => new Promise((r) => setTimeout(r, ms));
  (async () => {
    await t(30);
    notify('turn/started', { turn: { id: turnId, status: 'inProgress', items: [] }, threadId });

    if (prompt.startsWith('geometry-tool: ')) {
      const spec = threads.get(threadId)?.dynamicTools?.find((tool) => tool.name === 'forma_geometry_inspect');
      const item = { type: 'dynamicToolCall', id: 'item_geometry', tool: spec?.name, arguments: { file: prompt.slice(15) }, status: 'inProgress' };
      const requestId = `geometry_${turnId}`;
      if (!spec) {
        notify('turn/completed', { threadId, turn: { id: turnId, status: 'failed', items: [] } });
        return;
      }
      pendingServerRequests.set(requestId, { threadId, turnId, item });
      notify('item/started', { threadId, turnId, item });
      send({ method: 'item/tool/call', id: requestId, params: { threadId, turnId, callId: item.id, tool: item.tool, arguments: item.arguments } });
      return;
    }

    if (prompt.toLowerCase().includes('approve')) {
      notify('item/started', {
        threadId,
        turnId,
        startedAtMs: now(),
        item: { type: 'commandExecution', id: 'item_cmd', command: 'echo hi', cwd: '/tmp', status: 'inProgress', commandActions: [] },
      });
      const requestId = 900 + nextId;
      pendingServerRequests.set(requestId, { threadId, turnId });
      send({
        method: 'item/commandExecution/requestApproval',
        id: requestId,
        params: {
          threadId,
          turnId,
          itemId: 'item_cmd',
          startedAtMs: now(),
          command: 'echo hi',
          cwd: '/tmp',
        },
      });
      return;
    }

    notify('item/started', {
      threadId,
      turnId,
      startedAtMs: now(),
      item: { type: 'userMessage', id: 'item_user', content: [{ type: 'text', text: prompt }] },
    });
    notify('item/started', {
      threadId,
      turnId,
      startedAtMs: now(),
      item: { type: 'agentMessage', id: 'item_msg', text: '', phase: 'commentary' },
    });
    await t(30);
    notify('item/agentMessage/delta', { threadId, turnId, itemId: 'item_msg', delta: 'Hello' });
    await t(30);
    notify('item/agentMessage/delta', { threadId, turnId, itemId: 'item_msg', delta: ' from mock codex' });
    await t(30);
    notify('item/completed', {
      threadId,
      turnId,
      completedAtMs: now(),
      item: { type: 'agentMessage', id: 'item_msg', text: 'Hello from mock codex', phase: 'final_answer' },
    });
    notify('turn/completed', {
      threadId,
      turn: { id: turnId, status: 'completed', items: [] },
    });
  })();
}

rl.on('line', (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }

  // Response to a server-initiated request (approval).
  if (pendingServerRequests.has(msg.id)) {
    const { threadId, turnId, item } = pendingServerRequests.get(msg.id);
    pendingServerRequests.delete(msg.id);
    notify('serverRequest/resolved', { threadId, requestId: msg.id });
    if (item) {
      notify('item/completed', { threadId, turnId, item: { ...item, ...msg.result, status: 'completed' } });
      notify('turn/completed', { threadId, turn: { id: turnId, status: 'completed', items: [] } });
      return;
    }
    notify('item/completed', {
      threadId,
      turnId: 'turn_1',
      completedAtMs: now(),
      item: { type: 'commandExecution', id: 'item_cmd', command: 'echo hi', cwd: '/tmp', status: 'completed', exitCode: 0, commandActions: [] },
    });
    notify('turn/completed', {
      threadId,
      turn: { id: 'turn_1', status: 'completed', items: [] },
    });
    return;
  }

  const { method, params = {}, id } = msg;
  const respond = (result) => send({ id, result });
  const fail = (code, message) => send({ id, error: { code, message } });

  switch (method) {
    case 'initialize':
      respond({
        protocolVersion: 2,
        clientInfo: { name: 'mock-codex' },
        platformFamily: 'linux',
        platformOs: 'linux',
      });
      break;
    case 'initialized':
      break;
    case 'account/read':
      respond({ account, requiresOpenaiAuth: true });
      break;
    case 'account/login/start': {
      if (params.type === 'apiKey') {
        account = { type: 'apiKey' };
        respond({ type: 'apiKey' });
        notify('account/login/completed', { loginId: null, success: true, error: null });
        notify('account/updated', { authMode: 'apikey', planType: null });
      } else if (params.type === 'chatgptDeviceCode') {
        respond({
          type: 'chatgptDeviceCode',
          loginId: 'login_1',
          verificationUrl: 'https://example.com/device',
          userCode: 'ABCD-1234',
        });
      } else {
        fail(-32602, 'unsupported login type');
      }
      break;
    }
    case 'account/logout':
      account = null;
      respond({});
      notify('account/updated', { authMode: null, planType: null });
      break;
    case 'model/list':
      respond({
        data: [
          { id: 'gpt-test', model: 'gpt-test', displayName: 'GPT-Test', hidden: false, isDefault: true },
        ],
        nextCursor: null,
      });
      break;
    case 'thread/list':
      respond({
        data: [...threads.values()].map((t) => ({
          id: t.id,
          preview: t.preview || '',
          ephemeral: false,
          modelProvider: 'openai',
          createdAt: t.createdAt,
          updatedAt: t.createdAt,
          status: { type: 'notLoaded' },
        })),
        nextCursor: null,
      });
      break;
    case 'thread/start': {
      const tid = `thr_${nextId++}`;
      const thread = { id: tid, preview: '', createdAt: Math.floor(Date.now() / 1000), cwd: params.cwd, dynamicTools: params.dynamicTools };
      threads.set(tid, thread);
      respond({ thread: { id: tid, sessionId: tid, preview: '', ephemeral: false, modelProvider: 'openai', createdAt: thread.createdAt } });
      notify('thread/started', { thread: { id: tid } });
      break;
    }
    case 'thread/resume': {
      const t = threads.get(params.threadId);
      if (!t) return fail(-32602, 'thread not found');
      respond({ thread: { id: t.id, ephemeral: false } });
      break;
    }
    case 'thread/read': {
      const t = threads.get(params.threadId);
      if (!t) return fail(-32602, 'thread not found');
      respond({ thread: { id: t.id, cwd: t.cwd, status: { type: 'idle' }, turns: [] } });
      break;
    }
    case 'thread/archive':
      respond({});
      notify('thread/archived', { threadId: params.threadId });
      break;
    case 'turn/start': {
      if (!threads.has(params.threadId)) return fail(-32602, 'thread not found');
      const turnId = `turn_${nextId++}`;
      turns.set(turnId, params.threadId);
      const prompt = (params.input || []).map((i) => i.text || '').join(' ');
      respond({ turn: { id: turnId, status: 'inProgress', items: [], error: null } });
      streamTurn(params.threadId, turnId, prompt);
      break;
    }
    case 'turn/interrupt':
      respond({});
      break;
    case 'thread/shellCommand':
      respond({});
      break;
    default:
      fail(-32601, `method not implemented in mock: ${method}`);
  }
});

'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');

const runFile = promisify(execFile);
const PYTHON = process.env.FORMA_PYTHON_BIN || 'python';
const GEOMETRY_SCRIPT = path.join(__dirname, '..', 'runtime', 'geometry.py');
const GEOMETRY_TOOL = {
  type: 'function',
  name: 'forma_geometry_inspect',
  description: 'Read an uploaded GLB in the current Forma workspace. Returns anonymous world-space mesh measurements, connected components and outlines (including holes), without source names or materials. Use it when a task needs geometric evidence. It does not change files.',
  inputSchema: {
    type: 'object',
    properties: {
      file: { type: 'string', description: 'Path shown for the uploaded .glb file, absolute or relative to this workspace.' },
    },
    required: ['file'],
    additionalProperties: false,
  },
};

const TOOL_INSTRUCTIONS = [
  'You are working in the Forma task workspace. Use the tools made available by this session.',
  'Use the native Codex terminal tool (for example exec_command or shell_command) to check the current working directory and run commands or Python. Use the terminal for custom analysis, edits and verification; work within the task workspace and respect any sandbox and approval requirements.',
  'When forma_geometry_inspect is listed among your tools, pass it the path shown for the uploaded GLB to obtain anonymous geometry evidence. Use the terminal with Python for analysis or edits outside that tool’s scope.',
  'If a tool is blocked or unavailable, report the exact limitation and rely only on measurements that actually ran. Keep inputs unchanged and put generated deliverables in outputs/.',
].join('\n');

async function inspectGeometry(file, cwd, resolveFsPath) {
  if (typeof file !== 'string' || path.extname(file).toLowerCase() !== '.glb' || (path.parse(file).root && !path.isAbsolute(file))) {
    throw new Error('请提供当前工作区内的 .glb 文件路径');
  }
  const input = fs.realpathSync(resolveFsPath(path.resolve(cwd, file), cwd));
  const stat = fs.statSync(input);
  if (!stat.isFile() || stat.size > 30 * 1024 * 1024) {
    throw new Error('几何检查仅支持不超过 30 MiB 的 GLB 文件');
  }
  try {
    const { stdout } = await runFile(PYTHON, [GEOMETRY_SCRIPT, 'features', input], {
      cwd,
      timeout: 30000,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
    });
    return stdout.trim();
  } catch (err) {
    if (err.code === 'ENOENT') throw new Error('Forma 的 Python 运行环境不可用');
    if (err.killed || err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw new Error('几何检查超出时间或输出大小限制');
    if (/ModuleNotFoundError/.test(err.stderr || '')) throw new Error('Forma 的 Python 几何依赖缺失，请检查 NumPy、Trimesh 和 Shapely');
    throw new Error('无法解析该 GLB，请检查文件是否完整并使用内嵌几何数据');
  }
}

function toolResult(success, text) {
  return { success, contentItems: [{ type: 'inputText', text }] };
}

module.exports = { GEOMETRY_TOOL, TOOL_INSTRUCTIONS, inspectGeometry, toolResult };

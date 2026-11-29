'use strict';

window.createArtifactHub = function ({ list, urlFor, markdown, openPreview }) {
  const el = (id) => document.getElementById(id);
  const main = el('main');
  const panel = el('artifactsPanel');
  const button = el('artifactsBtn');
  const notice = el('artifactsNotice');
  const empty = el('artifactsEmpty');
  const grid = el('artifactsGrid');
  const preview = el('artifactPreview');
  const files = el('artifactFiles');
  const summary = el('artifactSummary');
  const expand = el('artifactExpand');
  const maxText = 2 * 1024 * 1024;
  let workspace = '';
  let entries = [];
  let selected = '';
  let scan = 0;
  let revision = 0;
  let shown = '';
  let error = '';
  let loading = false;

  function fileKind(name) {
    const ext = name.split('.').at(-1).toLowerCase();
    if (ext === 'glb') return { ext, label: '3D 模型', type: 'glb', priority: 1 };
    if (/^(png|jpg|jpeg|webp|gif|avif|bmp)$/.test(ext)) {
      const compare = /before.*after|compar|plan|对照|俯视/i.test(name);
      return { ext, label: compare ? '对照图' : '图片', type: 'image', priority: compare ? 0 : 2 };
    }
    if (/^(md|markdown|pdf)$/.test(ext)) return { ext, label: '报告', type: ext === 'pdf' ? 'pdf' : 'markdown', priority: 3 };
    if (/^(json|csv|tsv|txt)$/.test(ext)) return { ext, label: '数据', type: 'data', priority: 4 };
    if (/^(zip|7z|rar)$/.test(ext)) return { ext, label: '压缩包', type: 'download', priority: 5 };
    if (/^(py|js|ts|sh|ps1)$/.test(ext)) return { ext, label: '脚本', type: 'data', priority: 6 };
    return { ext, label: '文件', type: 'download', priority: 7 };
  }

  async function scanOutputs(root, token) {
    const queue = [{ path: root, folder: '', depth: 0 }];
    const result = [];
    for (let i = 0; i < queue.length && i < 50 && token === scan && result.length < 200; i++) {
      const current = queue[i];
      let children;
      try { children = (await list(current.path)).entries || []; }
      catch (err) {
        if (i !== 0 || /ENOENT|no such file|找不到/i.test(err.message)) continue;
        throw err;
      }
      for (const entry of children) {
        if (entry.name.startsWith('.') || entry.name === '__pycache__') continue;
        if (entry.type === 'dir') {
          if (current.depth < 4 && queue.length < 50) {
            queue.push({ path: entry.path, folder: [current.folder, entry.name].filter(Boolean).join('/'), depth: current.depth + 1 });
          }
        } else if (entry.type === 'file' && result.length < 200) {
          result.push({ ...entry, folder: current.folder, ...fileKind(entry.name) });
        }
      }
    }
    return result.sort((a, b) => a.priority - b.priority || b.mtime - a.mtime || a.name.localeCompare(b.name, 'zh-CN'));
  }

  function setWorkspace(next) {
    if (workspace === next) return;
    workspace = next;
    entries = [];
    selected = '';
    error = '';
    loading = false;
    scan++;
    revision++;
    shown = '';
    preview.replaceChildren();
    render();
  }

  async function refresh({ completed = false } = {}) {
    if (!workspace) return;
    const token = ++scan;
    const prior = new Map(entries.map((entry) => [entry.path, `${entry.mtime}:${entry.size}`]));
    loading = true;
    error = '';
    render();
    try {
      const next = await scanOutputs(`${workspace.replace(/[\\/]+$/, '')}/outputs`, token);
      if (token !== scan) return;
      entries = next;
      const changed = entries.filter((entry) => prior.get(entry.path) !== `${entry.mtime}:${entry.size}`);
      if (completed && changed.length && panel.hidden) selected = changed[0].path;
    } catch (err) {
      if (token !== scan) return;
      error = err.message;
    } finally {
      if (token === scan) {
        loading = false;
        render();
      }
    }
  }

  function toggle(open) {
    panel.hidden = !open;
    main.classList.toggle('results-active', open);
    button.setAttribute('aria-expanded', String(open));
    if (open) {
      refresh();
      el('artifactsBack').focus();
    } else {
      revision++;
      shown = '';
      preview.replaceChildren();
    }
  }

  function sizeLabel(size) {
    return size < 1024 * 1024 ? `${Math.max(0.1, size / 1024).toFixed(1)} KB` : `${(size / (1024 * 1024)).toFixed(1)} MB`;
  }

  function downloadLink(entry, action = '下载') {
    const link = document.createElement('a');
    link.href = urlFor(entry.path);
    link.download = entry.name;
    link.className = 'artifact-download';
    link.textContent = action;
    link.setAttribute('aria-label', `下载 ${entry.name}`);
    return link;
  }

  function fileRow(entry, active) {
    const row = document.createElement('div');
    row.className = 'artifact-row';
    row.classList.toggle('is-current', active);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'artifact-file';
    button.setAttribute('aria-pressed', String(active));
    const badge = document.createElement('span');
    badge.className = `artifact-file-icon artifact-${entry.type}`;
    badge.textContent = entry.ext.slice(0, 4).toUpperCase();
    const text = document.createElement('span');
    text.className = 'artifact-file-text';
    const name = document.createElement('strong');
    name.textContent = entry.name;
    const detail = document.createElement('small');
    detail.textContent = [entry.label, entry.folder, sizeLabel(entry.size)].filter(Boolean).join(' · ');
    text.append(name, detail);
    button.append(badge, text);
    button.addEventListener('click', () => {
      row.parentElement.querySelectorAll('.is-current').forEach((current) => {
        current.classList.remove('is-current');
        current.querySelector('button').setAttribute('aria-pressed', 'false');
      });
      row.classList.add('is-current');
      button.setAttribute('aria-pressed', 'true');
      selected = entry.path;
      renderPreview(entry);
    });
    row.append(button, downloadLink(entry, '↓'));
    return row;
  }

  function render() {
    const count = entries.length;
    button.disabled = !workspace;
    el('artifactsCount').hidden = !count;
    el('artifactsCount').textContent = String(count);
    notice.hidden = !count;
    el('artifactsNoticeText').textContent = `${count} 个成果文件`;
    if (panel.hidden) return;
    const workspaceName = workspace.replace(/[\\/]+$/, '').split(/[\\/]+/).at(-1);
    el('artifactsContext').textContent = workspaceName ? `${workspaceName} / outputs` : '';
    empty.hidden = !!count;
    empty.textContent = error ? `读取成果失败：${error}` : loading ? '正在查找成果文件…' : '任务生成的模型、图片和报告会显示在这里。';
    grid.hidden = !count;
    if (!count) return;

    const latestPreview = entries.filter((entry) => entry.priority < 5).reduce((latest, entry) => !latest || entry.mtime > latest.mtime ? entry : latest, null);
    const entry = entries.find((item) => item.path === selected) || entries.find((item) => item.folder === latestPreview?.folder && item.priority < 5) || entries[0];
    selected = entry.path;
    el('artifactFilesCount').textContent = `${count} 个`;
    files.replaceChildren(...entries.map((item) => fileRow(item, item.path === selected)));
    renderPreview(entry);
  }

  async function fetchText(entry) {
    const response = await fetch(urlFor(entry.path, true));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.text();
  }

  function renderSummary(entry, token) {
    summary.hidden = true;
    const body = el('artifactSummaryBody');
    body.replaceChildren();
    if (entry.type === 'markdown') return;
    const report = entries.find((file) => file.type === 'markdown' && file.folder === entry.folder && file.size < maxText);
    if (!report) return;
    fetchText(report).then((text) => {
      if (token !== revision) return;
      const match = text.match(/^#{1,4}\s+(?:结论|关键结果|结果摘要|摘要|Summary)\s*\r?\n([\s\S]*?)(?=^#{1,4}\s|$(?![\s\S]))/im);
      if (!match || !match[1].trim()) return;
      body.innerHTML = markdown(match[1].trim().slice(0, 2400));
      summary.hidden = false;
    }).catch(() => {});
  }

  function renderPreview(entry) {
    const key = `${entry.path}:${entry.mtime}:${entry.size}`;
    if (shown === key) return;
    shown = key;
    const token = ++revision;
    el('artifactType').textContent = entry.label;
    el('artifactTitle').textContent = entry.name;
    expand.hidden = !['image', 'glb', 'pdf', 'markdown'].includes(entry.type);
    expand.onclick = () => openPreview(entry);
    preview.replaceChildren();
    preview.dataset.kind = entry.type;
    renderSummary(entry, token);
    const url = urlFor(entry.path, true);
    if (entry.type === 'image') {
      const image = document.createElement('img');
      image.alt = entry.name;
      image.src = url;
      image.onerror = () => { if (token === revision) preview.textContent = '图片无法加载。可从文件列表下载。'; };
      preview.append(image);
    } else if (entry.type === 'glb') {
      const host = document.createElement('div');
      host.className = 'artifact-model-host';
      const hint = document.createElement('p');
      hint.className = 'artifact-control-hint';
      hint.textContent = '拖动旋转 · 滚轮缩放';
      preview.append(host, hint);
      window.openGeometryPreview(host, url, entry.name);
    } else if (entry.type === 'pdf') {
      const frame = document.createElement('iframe');
      frame.title = entry.name;
      frame.src = url;
      preview.append(frame);
    } else if (entry.type === 'download' || entry.size > maxText) {
      preview.append(downloadLink(entry, '下载文件'));
    } else {
      preview.textContent = '正在加载…';
      fetchText(entry).then((text) => {
        if (token !== revision) return;
        if (entry.type === 'markdown') {
          preview.innerHTML = `<article class="artifact-markdown">${markdown(text)}</article>`;
        } else {
          const code = document.createElement('pre');
          code.textContent = text;
          preview.replaceChildren(code);
        }
      }).catch((err) => { if (token === revision) preview.textContent = `预览失败：${err.message}`; });
    }
  }

  button.addEventListener('click', () => toggle(panel.hidden));
  el('artifactsNoticeBtn').addEventListener('click', () => toggle(true));
  el('artifactsBack').addEventListener('click', () => { toggle(false); button.focus(); });
  el('artifactsRefresh').addEventListener('click', () => refresh());
  return { setWorkspace, refresh, close: () => toggle(false) };
};

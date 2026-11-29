# Forma · Agent 工作台 0.1.0

轻量、单用户、本地优先的 BYOK Agent 工作台。基于你提供的 Codex Web NAS 源码（commit `3eaca7832a4cd10852bce0e4791978ed5d35bdf9`）修改，保留真实 `codex app-server` JSON-RPC + HTTP/SSE 架构，不使用 T3 Code，不另写 Agent Loop。

## Windows 双击启动

在 Windows 10 或 11（x64）双击 `Forma.exe`。首次启动会展开随附的 Node.js、Python 几何库和 Codex App Server，再打开本机工作台。工作区、设置和启动日志存放在 `%LOCALAPPDATA%\FormaAgent`。再次双击会打开已运行的工作台。

打开工作台后，在 **配置模型 API** 填写自己的 DeepSeek 密钥，选择 `deepseek-flash`。通用 Terminal 按当前机器允许的 Codex 沙箱策略运行。内置 GLB 几何工具可单独验收。

## Docker 启动

前置条件：Docker Desktop（Windows/macOS）或 Docker Engine + Compose v2（Linux）、可访问 Docker Hub、Debian 软件源、npm registry、PyPI 及所选模型 API。建议至少 4 GB 可供容器使用的内存。解压后在项目目录执行：

```sh
docker compose up -d --build
```

浏览器访问 **http://localhost:10020**。亦可执行 `sh scripts/start.sh` 或 Windows PowerShell 中 `./scripts/start.ps1`。端口被占用时设置 `FORMA_PORT` 后重启。第一次启动需在线安装 Codex CLI、Python 依赖和 model-viewer；ZIP 并非离线 Docker 镜像。

```sh
docker compose logs -f forma
docker compose down
```

默认使用命名卷保存工作区和 Codex 配置，普通 `down` 不会删除数据。不要随意使用 `down -v`。可用 `docker compose exec forma geometry inspect /workspace/demo/box.glb` 检查几何工具。

## 使用流程

1. 设置 → 模型提供商，填 Provider、Base URL、API Key 和准确的模型名，点击保存并应用。无需把自己的密钥交给开发者。
2. DeepSeek 使用 `https://api.deepseek.com/` 和 `deepseek-flash`（V4.1 Flash 1017）。OpenAI 使用 `https://api.openai.com/v1` 并填写账户可用的模型。自定义网关需要支持 Responses API、流式输出与工具调用。切换提供商会重启 Codex 并中断当前任务。
3. 新建任务（输入工作区名称）；上传 GLB、OBJ、STL、ZIP 等模型或其他文件，填写自然语言要求。三个几何快捷入口只填入提示词，不会自行发送。
4. 点击发送，查看工具名称、执行状态和输出。默认工作区写入。模型可通过 Codex 的终端工具启动 Shell 和 Python，命令按该会话的沙箱和审批策略运行。模型可将成果写入 `outputs/`。
5. 任务结束后点 **成果** 或 **查看成果**。Forma 会查找当前工作区 `outputs/`，自动预览已有的对照图、GLB 或报告。点击文件行可以切换预览，点击右侧下载按钮可以保存文件。3D 可拖动旋转、滚轮缩放；命令输出和代码差异可在对话的 **执行记录** 中展开。

体验任务（容器首次启动自动添加 demo/box.glb）：

> 请读取 /workspace/demo/box.glb，运行 geometry inspect 和 Python 独立计算其长宽高、面积及体积，将结果写入 outputs/report.json，并说明校验过程。

已知真值：源坐标尺寸 2 × 3 × 4；体积 24；面积 52。模型未声明物理单位时不要自动当作米。

## 工具调用与验收

- 新建任务时，Forma 向 Codex App Server 注册 `forma_geometry_inspect`，并说明终端和 Python 的用法。终端使用 Codex 原生工具。`forma_geometry_inspect` 接收上传文件的路径，运行固定的只读 Python 程序，返回匿名网格、连通部件、投影轮廓和孔洞。升级后新建一个任务即可获得该工具。
- 几何链路验收时上传 `demo/box.glb`，请模型调用 `forma_geometry_inspect` 报告体积。展开工具卡，应显示真实返回的 `volume: 24`。
- 终端链路验收时在同一任务中要求模型用终端运行 `python -c "print(271828 + 314159)"`。看到命令事件、退出码 `0` 和输出 `585987` 后，再用终端生成模型或报告。需要支持 Codex 工作区沙箱的运行环境。

## 架构

- `server.js`、`lib/task-tools.js`：通过 stdio JSON-RPC 注册并执行 Forma 工具，经 HTTP/SSE 向网页发送工具事件。
- `public/`: 上游原生 HTML/CSS/JS UI，增加产品首页、任务模板、内嵌 GLB 预览。Docker 构建时本地安装开源 `@google/model-viewer`，普通未压缩三角网格另有 Canvas 基础预览，无需该依赖即可解析。压缩、纹理、复杂材质和动画依赖完整渲染器；部分模型可能需要转换或解码支持。Canvas 是可视化，不是测量证据。
- `lib/`: 上游 provider 和模型 catalog 配置，使用 Responses API；OpenAI 自定义 provider 避免使用保留 ID。DeepSeek catalog 源自上传的上游仓库。
- `runtime/geometry.py`: 可单独运行的网格检查 CLI，遍历场景实例、应用世界变换、测量包围盒和面积；不封闭或非正确朝向网格不报告实体体积。
- `skills/geometry-analysis/`: 可复用专业 Skill；`workspace/AGENTS.md` 指导真实计算、保存原文件、验证与成果管理。
- `Dockerfile`: Python venv + NumPy/SciPy/Trimesh/Shapely/Matplotlib/Rtree/Manifold3D + Codex 官方 npm 包 + model-viewer。版本固定在构建配置（Codex 默认 0.149.0，可用 `CODEX_VERSION` 覆盖；改变版本后应重跑集成测试）。

## 本地源码测试（无需 Codex API / Docker）

需要 Node.js 22（推荐）和 Python 几何库。此命令启动 mock Codex，仅用来测试 UI 后端 API，不会真实调用 LLM：

```sh
npm test
python test/geometry_runtime.py
```

如需本机真实 CLI 开发，先安装官方 `@openai/codex@0.149.0`，并建立专用空工作区、专用 CODEX_HOME；配置 `CODEX_PROJECTS_ROOT`、`CODEX_DEFAULT_CWD`、`CODEX_HOME`。`npm start` 启动服务，未指定环境变量时默认 `/workspace`；本机请使用 Docker 方式避免误访问个人文件。几何 CLI 可以通过 `python runtime/geometry.py inspect FILE` 运行。

## 安全边界与已知限制（重要）

- 本版只适合**本地可信单用户**；Docker 默认端口仅绑定 `127.0.0.1`，没有多用户登录或独立凭据服务，不要反向代理到公网。限制 Host/Origin、拒绝明显的工作区越界/符号链接逃逸、生成 HTML/SVG 以非活跃文本方式返回；这些是防护措施，不是完整安全审计，也不能防止恶意 Agent 进程在拥有权限时操作其自身文件。
- 默认工作区写入与 `on-request` 审批。终端、Python 和文件修改沿用 Codex 沙箱。当前受管 Windows 实测遇到 `blocked by policy`，Shell 进程在启动前被拦截。可在支持 Codex 沙箱的 Linux 或 Docker 环境运行终端验收。Docker 守护进程在本次测试环境不可用，容器内终端仍待实测。
- API Key 写入专用 Codex Home 下的配置和 provider 状态文件（权限 0600），非加密凭据仓库；后端对浏览器只回传掩码。不要将 CODEX_HOME、日志或备份公开。网络请求可向所选 provider 发送任务内容和工具结果；敏感文件应先确认是否适合发送。
- 用 Codex App Server 0.149.0 和真实 `deepseek-flash` 验证了上传匿名房间 GLB、调用 `forma_geometry_inspect`、接收结果并完成第 09 题的归组和空间关系判断。工具事件通过 Forma 的 HTTP/SSE 接口验收，浏览器实机检查和 Docker 镜像构建仍待验证。
- 3D 预览仅支持 GLB；OBJ/STL 等作为任务输入处理，非 GLB 不承诺直接预览。基础 Canvas 预览仅支持普通 GLB 三角网格，并对大模型抽样，不能用于精确碰撞判定。

## 测试与许可

见 `TEST-REPORT.md`。项目继承上游 GPL-3.0（见 LICENSE），保留 `UPSTREAM-README.md` 与上游来源。发布修改版时遵守 GPL-3.0 的许可、源码及声明义务；并保留 Codex、model-viewer 和其他依赖各自的许可。Forma 是本次临时产品名称，不代表已完成商标检索。原上游 ZIP 中的 Git LFS 指针不是可用二进制，已去除并替换为官方 npm 安装。

参考：
- https://github.com/openai/codex
- https://github.com/by-2020-github/codex-web-nas
- https://api-docs.deepseek.com/quick_start/agent_integrations/codex/
- https://github.com/google/model-viewer

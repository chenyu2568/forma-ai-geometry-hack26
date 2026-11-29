# Forma 0.1.0 测试记录

## 工具接入后的实测

| 检查 | 结果 |
|---|---|
| Node.js API/SSE | 51 项通过，0 项失败。系统禁止创建测试符号链接，该项跳过。工作区越界检查通过。 |
| GLB JS 解析 | 3 项通过。 |
| Python 几何和匿名特征 | 9 项通过。长方体体积 24，面积 52，三向投影面积符合已知值。官方完整 GLB 解析出 18 个网格实例。 |
| 实际 DeepSeek 工具调用 | App Server 0.149.0 接入 `deepseek-flash`。模型通过 Forma 调用 `forma_geometry_inspect`，从上传的匿名房间 GLB 读出 14 个实例，并在第 09 题答对 8 组部件和 4 项空间关系。 |
| 实际 Terminal/Python | 模型发起了原生 `exec_command`，当前 Windows 策略在 Shell 启动前拦截，未取得 Python 输出。 |
| Docker | Compose 配置检查通过。本地 Docker 守护进程未运行，镜像构建和容器终端仍待验证。 |

## 初版测试记录

| 检查 | 结果 | 范围 |
|---|---|---|
| Node.js 后端 API/SSE smoke | 49 通过 / 0 失败 | 模拟 Codex JSON-RPC；包括线程、流式事件、审批、上传下载、模型设置及路径防护 |
| GLB JS 解析器 | 3 通过 | 12 个三角面、已知包围盒、错误文件拒绝 |
| Python 几何 | 5 通过 | 封闭性、尺寸、面积 52、体积 24、场景实例 |
| 用户的官方 GLB（之前上传） | 解析成功 | Python 18 个网格实例；JS 基础预览抽样 18,402 个三角面 |
| JS / Shell 语法检查 | 通过 | server.js、provider.js、app.js、geometry-preview.js、入口脚本 |
| 浏览器实机联调 | 阻塞 | Chromium 环境访问本地测试服务被策略拒绝（ERR_BLOCKED_BY_ADMINISTRATOR），未绕过 |
| Docker 构建 / 官方 Codex | 未运行 | 当前环境未安装 Docker/Codex；npm registry DNS 不可达，上传的 LFS 文件不是实际二进制 |
| DeepSeek / OpenAI 真实模型调用 | 未运行 | 无真实模型 API 凭据；mock 仅模拟 app-server 协议 |

测试源码位于 test/，HTTP 测试输出见 smoke-results.txt。

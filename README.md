# Forma · AI + Geometry 2026

Forma 是一个本地 Agent 工作台。参赛选题为第 01 题，给定一份匿名 GLB 房间模型，识别门、椅子、窗框和画框，测量它们的空间关系，将房间整体绕竖轴旋转 90°，再导出并验算。

- [演示视频 · 2 分 24 秒](media/forma-task01-demo.mp4)
- [题目与任务说明](case01/task.txt) · [参考答案 PDF](case01/reference-answer.pdf)
- [盲测原始结果](case01/evidence/task01_result.json) · [逐项答案对照](case01/evidence/answer-comparison.json) · [旋转后 GLB](case01/evidence/AI_Geometry_Task01_Rotated.glb)

![旋转前后俯视对照](case01/evidence/task01_before_after_topview.png)

## AI 在哪里参与

Forma 通过 Codex App Server 给模型注册 `forma_geometry_inspect`，并提供原生 Terminal。模型先用几何工具检查匿名网格，再用 Terminal 编写并执行 Python，推断构件对应关系、计算三角网格之间的最短距离、生成旋转模型和验证报告。网页保存工具调用和退出状态，成果面板可以预览报告、对照图和 GLB。

实测使用 DeepSeek V4.1 Flash 1017（`deepseek-flash`），仅上传题目与原始 GLB。该次运行耗时 14 分 34 秒，记录到 34 次终端调用，其中 26 次退出码为 0。运行中，模型检测到旋转后的门扇夹角前后不一致，换用几何方法重新拟合，把 25° 修正为 65°。导出的 14 个网格均通过顶点及面数检查，最大顶点偏差约 0.00035 毫米。具体命令和模型自检见演示及[原始报告](case01/evidence/task01_report_zh.md)。

## 盲测与参考答案

| 核对项 | 参考值 | 盲测旋转前 | 盲测旋转后 |
| --- | ---: | ---: | ---: |
| 椅子相对门洞向右 | 0.700 m | 0.800 m | 0.800 m |
| 椅子相对门洞向后 | 0.670 m | 0.670 m | −0.670 m |
| 椅子到门扇最近距离 | 0.470 m | 0.470 m | 0.470 m |
| 椅子到窗框最近距离 | 2.277 m | 2.277 m | 2.277 m |
| 椅子到画框最近距离 | 3.802 m | 3.802 m | 3.802 m |
| 门扇与墙夹角 | 65° | 65° | 65° |

按参考答案核对，盲测数值通过 **9 / 12**。旋转前后的向右偏移都采用了墙厚中面，与参考答案采用的室内侧平面相差 0.100 m。旋转后向后偏移的符号也发生了反转。报告与视频保留了这次盲测的输出。

盲测后，独立复核脚本在房间局部坐标系中取室内侧墙面和门洞中心，并重新加载盲测导出的 GLB。两阶段的 12 项数值均符合参考答案。整体偏转 37° 加平移、统一缩放 1.25 倍、椅子沿室内轴定量平移这三组变体通过 14 项检查。复核合计 **26 / 26**。[复核记录](case01/evidence/review-checks.json)

复核继承了第 01 题的构件编号与场景向上轴。这些变体检验同一房间的坐标一致性与变换行为。目前的盲测数据来自一个模型和一道题。

## 复现

### 在 Forma 重跑盲测

安装 Docker 与 Compose v2，在仓库根目录启动。

```sh
docker compose up -d --build
```

1. 打开浏览器访问 `http://localhost:10020`。在设置中填入自己的 DeepSeek 密钥，选择 `deepseek-flash`。
2. 从[正式任务清单](https://hack26.ctrlpath.co/zh-CN/tasks)获取第 01 题原始文件 `AI_Geometry_Input.glb`。本次实测使用的文件 SHA-256 为 `3e68e8f299e8600c2aeba39ed44b7f6142fdc14a277001e941d1e2fcb54c76e2`。
3. 新建空工作区，仅上传 `AI_Geometry_Input.glb` 与 [题目文件](case01/task.txt)，发送任务。结束后打开「成果」检查报告与旋转模型。运行结束后再从仓库打开参考答案核对。

仓库提供 [Windows 启动器源码](launcher/windows)。[Forma 产品文档](README_FORMA.md)包含 Windows 使用说明、模型配置、架构和停止命令。文档中的第 09 题和终端限制记录对应前期产品测试。

### 从文件重跑计算与复核

用 Python 3.11，在仓库根目录执行。将命令中的 GLB 文件名改为下载文件的路径。两个命令分别重跑原盲测生成的计算脚本和后来写成的独立复核。

```sh
python -m pip install -r case01/requirements.txt
python case01/solve_blind.py --input AI_Geometry_Input.glb --output-dir outputs/task01
python case01/review.py --input AI_Geometry_Input.glb
```

复核以 1 mm 和 0.1° 为容差。原始赛题 GLB 由主办方提供，仓库的旋转 GLB 和对照图由该 GLB 生成。参考答案 PDF 由本次提供的答案包整理。

## 源码与许可

Forma 基于 Codex Web NAS 修改，继承 GPL-3.0。参见 [LICENSE](LICENSE)、[上游项目说明](UPSTREAM-README.md)和[产品测试记录](TEST-REPORT.md)。赛事规则见[官方参赛指南](https://hack26.ctrlpath.co/zh-CN#faq)。

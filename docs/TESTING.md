# 独立安装与验证

想查某一版用什么模型写代码、做复审或写回复，见[模型使用记录](MODELS.md)。

日常入口是 DSH 侧栏的鱼的年轮。维护者在新克隆目录执行 npm ci 和 npm ci --prefix integrations/dsh --ignore-scripts，随后 npm run build，再运行对应回归。不依赖原实验目录、数据库、全局 TypeScript 或已安装 DSH 的私有配置。历史 CMD 与 npm start 只用于开发预览。

构建同时编译底座和运行器，并对底座七个运行文件复算 SHA-256。产品每次启动也会核对这些文件。锁文件固定依赖版本；禁止通过删锁文件或放宽断言让检查变绿。

| 命令 | 内容与输出 |
| --- | --- |
| npm run check:env | Node、依赖版本、Git 与 SQLite 加载 |
| npm run test:core | 原底座自测，合成现场在 claude-code/runs/selftest |
| npm run test:runner | 原运行器校准、输入/封存、中断和断言测试 |
| npm run test:product | 自动发现产品目录的全部测试：记忆、发布与读取、初始化、检索、心情、兴趣、后台任务和恢复。项目数以该次完整日志为准 |
| npm run test:dsh | 自动发现 DSH 接头的全部测试：普通 AgentLoop、实际输入、按需读取、群私隔离、重试和持久化。项目数以该次完整日志为准 |
| npm run test:candidates | 共同候选诊断，显式不写 latest 指针；不是正式验收 |
| npm run demo / npm run demo:boundary | 正常五步与边界演示分开，各用新合成库 |
| npm run package:dsh | 新建 runs/dsh-package-* 插件目录，带逐文件 PACKAGE-MANIFEST |
| npm run check:export | 当前源码白名单，历史清单原样保留 |

下面的 P0-11～P0-15 记录描述对应旧版，不代表当前在研版本已通过。最新欠项见 [功能总表](FEATURE-LEDGER.md)。P0-15 没有改内核、共同输入或运行器，重点重跑产品和 DSH 接头；其构建核对底座七个指纹，没有把旧核心自测结果冒称该轮重新运行。P0-13 的置信设置调整和历史失败继续保留。

P0-23 补充 [跨模块回归](../claude-code/product/memory-tree/cross-module.test.mjs) 和 [服务回归](../claude-code/product/memory-tree/library-services.test.mjs)。它们同样由产品测试命令自动收集，不需要手工维护一份容易漏掉新测试的名单。并发受限的开发机可用 Node 的 `--test-concurrency=2` 对相同文件列表执行；不能通过漏选文件声称全量通过。

## 首个稳定版与预览分支合并验收（2026-12-06）

**0.59.67 稳定版**沿用日常 Bot 已加载的原安装包，对应源码 `d2caae92cd43b9e0f0cf4a234407bc056241835b`。逐一校验包清单中的 239 个文件，安装包 SHA-256 为 `34eb0b50e3dcd245371007b3ec921552fee96d632141fcef382926e54a51e28b`。在全新 Windows DSH Web 0.2.2-rc.5 中从“添加插件”装入、启用，搜索“海边拍照”得到 3 条，点开“看海计划”核对了随包示例的两句原话。[稳定版安装包、同版源码和校验表](https://github.com/erobotnyanyanya/fish-rings/releases/tag/v0.59.67)

**整合构建 0.59.68-preview.2** 的双亲是原主线 `823e0e7` 和已分发的 preview.1 `4708097`。本轮核对 13 个冲突文件。

| 涉及部分 | 两边合在一起时核对了什么 |
| --- | --- |
| 聊天结束与普通聊天回复（3 个文件） | 离线记录、聊天结束时的整理、改期和纠正所引用的原话 |
| 工作台页面、脚本和服务（5 个文件） | 日记、兴趣、原话和修改记录。档案图仍能按名字找分类，清除筛选后回到全部记忆。备份长路径与压缩请求体两组测试均保留 |
| DSH 插件入口、桥和插件说明（3 个文件） | 任务取消、重新确认投递目标、QQ 主人回忆接入，分别说明已分发包和整合构建 |
| QQ 纪念物工具和对应测试（2 个文件） | 核对所属群和消息、回执完整性及无法验证时的行为 |

从暂存的整合源码构建后，产品测试通过 **431/431**，DSH 接入测试通过 **238/238**。在另一份全新 rc.5 宿主从界面装入整合包，检查了示例搜索和两句原话、分类筛选（3 条结果筛到 1 条，再恢复 3 条）、回到档案图和打开普通聊天入口。这轮使用本地记录器，没有调用真实模型或连接 QQ。

首页的[完整界面图](images/memory-archive-overview.png)在安装了稳定版的隔离宿主里拍摄。合成库共 15 条随手记、5 个分组、12 条关联。打开旧码头与拍照改期之间的连线，核对了两端的随手记正文和连线理由。演示库的 15 次发布集中在同一天；日历反映的是这个库自己的历史。

## 开发环境和可选的音视频工具

源码构建使用 Node.js 24.22.1、npm 11.19.1 和 Git。插件新模块以 TypeScript 编写，DSH 加载编译到 `dist/plugin/` 的 JavaScript。底座版本和 Windows 上的恢复修补见[修补记录](CORE-P0-08-R1.md)。

公开视频搜索使用 `yt-dlp` 和 `ffmpeg`。在运行 DSH 的电脑上安装这两项，或分别设置 `FISH_RINGS_YTDLP` 和 `FISH_RINGS_FFMPEG` 指向程序路径。每次选一段不超过 15 分钟、下载不超过 24 MiB 的短片，每半秒取样，按画面和可用字幕挑出最多五处时间点。临时视频用完后清理，日记保留缩略图和出处。

本机目标检测需要 Python 3.11 或以上。在项目根目录运行 `powershell -File scripts/setup-video-vision.ps1`，会安装 CPU 识别组件，下载并校验约 28 MB 的 SSD-MobileNetV1 模型。已有安装可用 `FISH_RINGS_VISION_PYTHON` 和 `FISH_RINGS_VISION_MODEL` 指定路径。判断连续画面里发生了什么，还要配置[本机动作模型](P0-71-OWNER-FEATURES.md)。读麦克风的是打开网页的设备，语音听写用的是 DSH 主机上的 Windows 离线语音组件。

## 0.59.5 宿主兼容验收

ENGCORE 的 Windows 桌面程序自带的 Web 宿主是 0.2.2-rc.5，另用官方独立 Web 宿主回测 0.2.2-rc.3。两次各建空白 DSH 配置、用户目录和示例库，从网页安装同一份 `dsh-fish-rings-0.59.5.tgz`，SHA-256 为 `ef6b27d54e9c09455664fd2e039493e86f3f6ff0d8e88f425bd2c792e177f4c3`。

| 从界面验什么 | rc.3 | rc.5 |
| --- | --- | --- |
| 安装、启用、从侧栏进入记忆树 | 通过 | 通过 |
| 搜“海边拍照”，点开“看海计划” | 3 条结果，原话两段逐字相符 | 3 条结果，原话两段逐字相符 |
| 从“本轮输入检查”用示例组装一轮 | 回执报 rc.3 | 回执报 rc.5 |

两端各核对了安装后的 150 个封存文件。记录器各收到一次输入，人设、记忆、对话三项核对通过。独立包回归通过，本地 DSH 接入回归 72 项通过。此次使用虚构资料与本地记录器，真实 QQ 和付费模型均未参与。

老用户升级另用同一份资料连续运行三个组合：rc.3 / 0.59.4 → rc.3 / 0.59.5 → rc.5 / 0.59.5。停机备份的 50 个文件在测试结束后逐项复核。升级前后的旧回执一致，新会话只发一个问题，记录器实际输入中的记忆指向原来的发布版本和原件。[升级步骤与合成用例](UPGRADE-0.59.5.md)

维护时，`integrations/dsh/package.json` 中固定的 rc.3 供独立开发测试。发布包通过宿主提供的依赖使用正在运行的版本。兼容列表、安装包的版本要求和记录器回执需要一起核对。复测可从[首次使用图解](FIRST-USE.md)开始。

## 独立插件包

1. 固定 Node 24.22.1 下构建并运行 npm run package:dsh，记录输出目录。
2. 在输出目录执行 npm install --ignore-scripts，生成依赖锁文件并安装包自己的依赖。不得引用开发仓库 node_modules 代替独立安装。
3. 从源码目录运行 node scripts/seal-dsh-package.mjs <包目录>，先核对原包每个字节，再将这次独立安装的依赖锁固定为随包分发的 npm-shrinkwrap.json。随后运行 node scripts/verify-dsh-package.mjs <包目录> <独立合成资料目录>。后者复核封存清单、加载真实 DSH Connection、激活无 HTTP 监听的插件、跑两段本地演练及三轮普通对话，并检查持久化恢复与旧记忆移除。真实模型调用被禁止。
4. 在包目录执行 npm pack --ignore-scripts。检查 tgz 条目、重解包并核对每个受封存文件，记录压缩包 SHA-256。
5. ENGCORE 用桌面自带 dsh.cmd、全新 DSH_HOME/profile 安装 tarball，运行 peers check 和 --dump-config。使用 Electron RunAsNode 执行验证脚本，并把桌面 app.asar/dsh/package.json 作为第四参数，强制使用该桌面包的宿主服务；不能误用包内的记录器依赖。见 [P0-11 实机记录](DSH-P0-11-INSTALL.md)。
6. 另启动真正的完整 web profile，带 base、web-app 和鱼的年轮三个 bundle，停用真实提供方、自动标题和遥测。仅在此一次性环境用 patch 挂载 scripts/dsh-profile-probe.mjs，config.output 指向新的合成证据目录，config.packageRoot 指向已安装插件根目录。它从宿主内部验证预设、原生会话新建/复用、普通对话两轮和隔离检查子进程，生成 PROFILE-PROBE.json；不访问浏览器、不冒称 UI 通过。结束后移除诊断 patch，再交给主人实点。安装失败重试后也要核对 profile 的 bundles，不能只看命令退出码。

包内 DSH/Cordis 声明为共享 peers，独立安装用 devDependencies 准备测试副本。不要把开发用依赖目录或聊天现场混入插件包。历史 R1 的“完整启动成功”未覆盖新建会话，不能替代 R2 的完整 profile 后台回归。

验证脚本现在实际通过 Cordis Fiber 加载 apply，经过 owner RPC 完成管线，再停用、核对接口撤销、重新启用并核对记录保留。npm-shrinkwrap 固定 npm 安装；不能声称它固定了 pnpm 安装。本轮 pnpm 的实际依赖版本另由隔离 profile 的 pnpm-lock.yaml 留证，后续版本变化需复验。

插件包是本地私有安装材料，不发布到 npm。代码仓库不包含聊天、角色卡、数据库或原始审计现场。合成测试现场和本机日志留在 runs，不提交。

P0-14 增加 `scripts/dsh-post-turn-probe.mjs`。只挂载于停用真实提供方及 QQ 的隔离 profile，`config.output` 必须为新证据目录。首跑创建合成会话并核评估、采用、绑定、未绑定对照和降温；恢复跑提供首跑回执的 `resumeSessionId`（sessionB）及 `otherSessionId`（sessionA），核旧绑定与兴趣保留、仅打开不发送。验证结束移除探针再交给用户。它是宿主后台测试，不是浏览器实点。

P0-15 产品回归为 116 项（含 10 项活动成对测试），DSH 接头 20 项。新增 `scripts/dsh-activity-probe.mjs`，同样只能挂载隔离记录器 profile。首跑核兴趣提议、首次失败及明确重试、反馈、另一已绑定聊天的实际输入、未绑定对照与开启后的自动整理；恢复跑用回执的 sessionB 作为 `resumeSessionId`，另给 `activityId`，核完成成果和反馈保留、打开不发送。探针会暂时调整示例空间的活动节奏，在 finally 恢复原设置；结束后撤下探针。独立包验证也包含探索卡与反馈进入下一段普通聊天，不能用后台通过替代界面点击。

## 界面验证边界

布局数据、DOM 契约和 RPC/HTTP 测试不能代替实际操作。P0-15 在浏览器授权恢复后，已于 ENGCORE 隔离 profile 完成活动生成、成果来源、反馈调整、取消、失败重试、共享与隔离、自动执行开关的实点，以及桌面、1000px、640px 和键盘收起焦点检查。截图与记录只保存在私有证据目录。局部复核 disposition: ship，范围限活动／成果／反馈，不延伸为全站无障碍、动画或真实模型质量通过。早期拒绝记录继续保留。

## 出错时

- 版本不符或 SQLite 无法加载：核对 Node 和架构，按锁文件重装；不要复制其他运行时的 node_modules。
- 底座哈希不符：保留输出并停止，不通过改基准哈希绕过。
- 插件未出现：先检查 DSH 实际版本及宿主入口；桌面安装路径未经本机模块测试证明。
- 浏览器显示 ERR_CONNECTION_REFUSED：先检查服务进程与端口监听；它与浏览器工具的 origin 授权拒绝是两类错误。后台模块测试不能证明完整 profile 可正常加载；必须检查完整启动日志中插件激活结果。
- 中断任务：旧记录保留，在页面核对后手动重试；来源或发布版本改变时重新准备候选。
- 测试失败：保存输出和对应本机 runs 路径，不直接上传原始现场。

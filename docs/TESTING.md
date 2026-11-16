# 独立安装与验证

日常入口是 DSH 侧栏的鱼的年轮。维护者在新克隆目录执行 npm ci 和 npm ci --prefix integrations/dsh --ignore-scripts，随后 npm run build，再运行对应回归。不依赖原实验目录、数据库、全局 TypeScript 或已安装 DSH 的私有配置。历史 CMD 与 npm start 只用于开发预览。

构建同时编译底座和运行器，并对底座七个运行文件复算 SHA-256。产品每次启动也会核对这些文件。锁文件固定依赖版本；禁止通过删锁文件或放宽断言让检查变绿。

| 命令 | 内容与输出 |
| --- | --- |
| npm run check:env | Node、依赖版本、Git 与 SQLite 加载 |
| npm run test:core | 原底座自测，合成现场在 claude-code/runs/selftest |
| npm run test:runner | 原运行器校准、输入/封存、中断和断言测试 |
| npm run test:product | 73 项：P0-08 的 67 项，加相近回忆/持久任务 4 项、树布局和视口/焦点 2 项 |
| npm run test:dsh | 7 项：P0-08 的 6 项，加真实 Connection 的原生插件加载、owner 拒绝、停用/重启及数据保留 |
| npm run test:candidates | 共同候选诊断，显式不写 latest 指针；不是正式验收 |
| npm run demo / npm run demo:boundary | 正常五步与边界演示分开，各用新合成库 |
| npm run package:dsh | 新建 runs/dsh-package-* 插件目录，带逐文件 PACKAGE-MANIFEST |
| npm run check:export | 当前源码白名单，历史清单原样保留 |

P0-09 不改内核、共同输入、运行器或旧断言，重点重跑产品和 DSH 接头。构建继续验证底座七个指纹；没有把旧核心自测结果冒称本轮重新运行。

## 独立插件包

1. 固定 Node 24.22.1 下构建并运行 npm run package:dsh，记录输出目录。
2. 在输出目录执行 npm install，生成依赖锁文件并安装包自己的依赖。不得引用开发仓库 node_modules 代替独立安装。
3. 从源码目录运行 node scripts/seal-dsh-package.mjs <包目录>，先核对原包每个字节，再将这次独立安装的依赖锁固定为随包分发的 npm-shrinkwrap.json。随后运行 node scripts/verify-dsh-package.mjs <包目录> <独立合成资料目录>。后者复核封存清单、加载真实 DSH Connection、激活无 HTTP 监听的插件、跑两段本地演练并检查能找回记忆。真实模型调用被禁止。
4. 在包目录执行 npm pack --ignore-scripts。检查 tgz 条目、重解包并核对每个受封存文件，记录压缩包 SHA-256。
5. ENGCORE 的真实安装、原生 SQLite ABI、侧栏渲染、完整插件组合和模型调用另行记录，见 ENGCORE-P0-09.md。

插件包是本地私有安装材料，不发布到 npm。代码仓库不包含聊天、角色卡、数据库或原始审计现场。合成测试现场和本机日志留在 runs，不提交。

## 界面验证边界

本轮有布局数据、键盘事件/视口的 DOM 契约和 RPC/HTTP 测试；它们不能证明视觉质量、可访问性全通过或 DSH 桌面渲染正确。本轮浏览器 origin 自动批准拒绝，未绕过访问限制，截图与实点验证待目标机完成。检测器仅运行一次，发现的 viewbar 间距项已处理；代码审阅列出的四项交互问题已修复。

## 出错时

- 版本不符或 SQLite 无法加载：核对 Node 和架构，按锁文件重装；不要复制其他运行时的 node_modules。
- 底座哈希不符：保留输出并停止，不通过改基准哈希绕过。
- 插件未出现：先检查 DSH 实际版本及宿主入口；桌面安装路径未经本机模块测试证明。
- 中断任务：旧记录保留，在页面核对后手动重试；来源或发布版本改变时重新准备候选。
- 测试失败：保存输出和对应本机 runs 路径，不直接上传原始现场。

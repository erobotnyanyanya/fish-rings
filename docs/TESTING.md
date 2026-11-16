# 独立安装与验证

普通使用双击根目录的 `打开鱼的年轮.cmd`，由进度窗口自动准备依赖并打开页面。维护者在新克隆目录执行 `npm ci` 和 `npm ci --prefix integrations/dsh --ignore-scripts`，随后 `npm run build`，再运行 `npm test` 与 `npm run test:candidates`。不依赖实验室目录、原始数据库、全局 TypeScript 或已安装的 DSH。

构建同时编译底座和运行器，并对底座七个运行文件复算 SHA-256。产品每次启动也会核对这些文件。锁文件固定依赖版本；禁止通过删锁文件或放宽断言让检查变绿。

| 命令 | 内容与输出 |
| --- | --- |
| `npm run check:env` | Node、依赖版本、Git 可执行与 SQLite 内存库加载 |
| `npm run test:core` | 原底座自测；合成现场在 `claude-code/runs/selftest` |
| `npm run test:runner` | 校准、输入/封存校验、中断和断言等测试；现场在 `common-runner/runs` |
| `npm run test:product` | 67 项：既有 58 项，加 9 项理解/候选/重试/恢复/HTTP 隔离回归；现场在产品 `runs` |
| `npm run test:dsh` | 6 项：既有真实宿主 3 项，加模型桥路由/去重/超时/非协作取消测试；现场在接头 `runs` |
| `npm run test:candidates` | 共同候选诊断复跑；终端打印本轮 `report.html` 路径 |
| `npm run demo` | 五步正常演示，使用新建合成库 |
| `npm run demo:boundary` | 独立的限制/撤回边界演示，使用新建合成库 |
| `npm run check:export` | 当前源码发布清单与 Git 跟踪白名单检查；首推清单原样保留 |

测试产生的现场均留在本机，不提交。候选报告保留故障替身、未测和正式验收边界；不将环境检查当成功能验收。

常见排查：

- **Node/npm 版本不符**：安装 README 指定版本，重新打开终端再核对。不要复制旧目录的 `node_modules`。
- **下载失败**：检查到 npm 官方仓库的连接，保持锁文件不动，然后重试 `npm ci`。
- **SQLite 无法加载**：核对 Node 架构与版本，重新安装依赖。本轮只验证 Windows x64。
- **底座哈希不符**：确认源码和锁文件未被修改，重新构建；仍不符则停止并保留输出。
- **网页打不开**：重新双击启动入口；若有错误，点击准备窗口的日志按钮。维护者也可运行 `npm start`，端口会变化。
- **测试失败**：保存命令输出及对应本机 `runs` 路径，勿把原始现场直接推到仓库。

P0-08 实际部署测试目标为 ENGCORE。在目标机独立目录准备固定运行时后，执行 `scripts/test-engcore.ps1 -ExpectedComputerName FELIX-ENGCORE`。结果写入新的 `runs/engcore-validation/` 子目录，不覆盖历史。该脚本运行合成回归；真实模型、桌面点击、QQ 与正式验收分别记账，不混称通过。

# 独立安装与验证

在新克隆目录执行 `npm ci`，随后 `npm run build`，再运行 `npm test` 与 `npm run test:candidates`。不依赖实验室目录、原始数据库、全局安装的 TypeScript 或已安装的 DSH。

构建同时编译底座和运行器，并对底座七个运行文件复算 SHA-256。产品每次启动也会核对这些文件。锁文件固定依赖版本；禁止通过删锁文件或放宽断言让检查变绿。

| 命令 | 内容与输出 |
| --- | --- |
| `npm run check:env` | Node、依赖版本、Git 可执行与 SQLite 内存库加载 |
| `npm run test:core` | 原底座自测；合成现场在 `claude-code/runs/selftest` |
| `npm run test:runner` | 校准、输入/封存校验、中断和断言等测试；现场在 `common-runner/runs` |
| `npm run test:product` | 保存、发布、浏览搜索、初始化与离线接头回归；现场在产品 `runs` |
| `npm run test:candidates` | 共同候选诊断复跑；终端打印本轮 `report.html` 路径 |
| `npm run demo` | 五步正常演示，使用新建合成库 |
| `npm run demo:boundary` | 独立的限制/撤回边界演示，使用新建合成库 |
| `npm run check:export` | 首推源码哈希和 Git 跟踪白名单检查 |

测试产生的现场均留在本机，不提交。候选报告保留故障替身、未测和正式验收边界；不将环境检查当成功能验收。

常见排查：

- **Node/npm 版本不符**：安装 README 指定版本，重新打开终端再核对。不要复制旧目录的 `node_modules`。
- **下载失败**：检查到 npm 官方仓库的连接，保持锁文件不动，然后重试 `npm ci`。
- **SQLite 无法加载**：核对 Node 架构与版本，重新安装依赖。本轮只验证 Windows x64。
- **底座哈希不符**：确认源码和锁文件未被修改，重新构建；仍不符则停止并保留输出。
- **网页打不开**：先运行 `npm start`，使用该次终端打印的地址；端口会变化。
- **测试失败**：保存命令输出及对应本机 `runs` 路径，勿把原始现场直接推到仓库。

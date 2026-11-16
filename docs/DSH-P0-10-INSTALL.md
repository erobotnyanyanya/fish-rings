# DSH 插件安装对接与实机证据

日期：2026-11-17。范围是本地记录器，不接真实模型、QQ 或已有聊天。

## 为什么先核官方文档

DSH 的组合包声明、共享服务、前端模块和桌面安装各有边界。本轮核对了以下官方页面与对应实现，不以猜测替代接口：

- [打包与安装](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md)：bundle/profile、兼容版本、peer 依赖、pnpm 安装。
- [生命周期](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/framework/index.zh.md)：inject、apply、effect 清理。
- [客户端模块](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/modules/README.zh.md)：惰性 factory、共享 React、客户端导出。
- [侧栏席位](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-sidebar/README.zh.md)：main 与 sidebar.panellist 同名注册。
- [Connection](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/connection/README.zh.md)：共享 RPC 与 owner Peer。
- [模型服务](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/llm/llm/README.zh.md)：复用宿主模型目录及 prepareCall；本轮未发真实请求。
- [Desktop 内置命令](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/README.zh.md#bundled-command-runtime)：Electron RunAsNode、桌面 profile 归属。

master 页面用于核对设计，实际接口可用性以安装包运行证据为准。

## 本轮实机路径

ENGCORE 的全局 npm CLI 仍为 0.2.1-rc.2，Desktop 已升级为 0.2.2-rc.3。本轮明确调用安装目录下的 resources/runtime/cli/bin/dsh.cmd，没有改 PATH 或覆盖全局 CLI。

1. 为测试新建 DSH_HOME 和 fish-rings-p010 profile。
2. 内置 CLI 执行 plugin add，安装打好的 tgz，禁止安装脚本；插件使用的 SQLite 为包内预构建依赖，已实际打开核验。
3. peers check 无缺项，--dump-config 出现鱼的年轮组合层。
4. 用 Desktop 的 Electron RunAsNode 和 app.asar 内宿主服务执行 verify-dsh-package.mjs，重新核验 51 个文件后，以真正的 Cordis Fiber 激活插件。
5. 经过 owner RPC 运行合成对话，两段调用均为本地演练，找回 2 段相关记忆。
6. Fiber 停用后接口 404；再次启用后，任务和记录仍在。以上不打开日常资料库。

远端原始路径：用户 Documents/fish-rings-validation/P0-10-20261117/attempt-2/。该目录包含 install.log、peers.log、dump-config.log、smoke.out.log、smoke.err.log、smoke-desktop/PACKAGE-SMOKE.json，以及隔离 profile 的实际 pnpm-lock.yaml。上一层保留第一次失败与 recorder-probe-1.json。

首次安装的差异是 dsh_not_ready 和 peer 缺项；没有把失败覆盖成通过。最终源码已用模块解析定位依赖并显式声明 peer 闭包。npm-shrinkwrap 不等于 pnpm 安装锁，pnpm 的实际锁单独留证。

## 给主人的试用路径

待安装到日常 DSH 时，在“插件 → 添加插件”选择本轮 tgz，安装后启用，再从侧栏打开“鱼的年轮”。这一步尚未替主人执行；当前只有隔离测试安装。

先选“先看示例”，展开记忆主题并点开原话；搜索“海边摄影”；到“对话与理解”保留“本地演练”。看找回了什么、回应标注引用了什么，再核对原话。到“伙伴与后台”安排一次指定资料的整理，候选仍需预览确认。普通使用不用 BAT 或终端。

如果从命令维护真实 desktop profile，按官方要求先完全退出 Desktop，再用该 Desktop 自带命令安装；不要用全局旧 CLI 修改它。包安装成功与界面验收分开，停用保留用户资料。

未核：实际侧栏显示、鼠标/键盘和动画、完整插件组合、真实模型质量、普通 DSH 会话联动。当前自动批准拒绝本地预览，尚无实点截图，不声称视觉通过。

# 鱼的年轮：DSH 记忆插件

本版把记忆树、对话与理解、整理队列和伙伴偏好放进 DSH 侧栏的“鱼的年轮”。启用插件时启动，停用时清理；普通使用不运行 BAT，不另开网页服务或模型桥端口。Agent 阶段的独立桌面壳计划使用 Electron，本版不实现该壳。

## 安装与使用

在 DSH 的“插件 → 添加插件”选择本版准备好的本地包目录或 tgz，安装后启用。侧栏打开“鱼的年轮”，先选“先看示例”，在“对话与理解”保留“本地演练”。准备接模型时读取 DSH 已有模型列表并选择；不重新填写密钥，实际模型请求仍按提供方计费。

本版针对 DSH Desktop 0.2.2-rc.3。实际桌面安装和显示结果以 P0-10 安装回执为准；不能将本地模块测试当成已完成桌面安装。宿主需 Node 24 与 Git；原件子进程和原有 SQLite 底座不变。Desktop 的宿主使用 Electron RunAsNode，隔离记录器子进程也保留这个运行模式。

默认数据位置 Windows 为用户目录下 AppData/Local/FishRings，其他平台为 .local/share/fish-rings。本版只验证 Windows。数据与插件安装目录分离。停用、升级插件不删除资料。不会自动接管旧验证目录；迁移旧资料须单独核对，不能暗中搬库。

## 功能边界

- 模糊回忆：分词与近义词表，显示找回依据；相似事件分开，必须核对日期、人物和原话，不宣称通用语义理解。
- 后台整理：仅处理明确选择的原话，准备摘录候选。反思任务准备依据与核对问题，本轮不调用模型得出结论。
- 临时伙伴偏好：由主人选择表达方式和兴趣，到期恢复自然；不从一次情绪推断永久人格。
- 近况关心：可选择准备草稿，始终未发送。没有 QQ、主动投递、联网探索或语音通道。
- 模型输入和费用：同一份 DSH 调用记录、失败恢复和手动发布流程。没有后台自动模型消费。

## 维护者

在源码项目固定 Node 下运行 scripts/package-dsh.mjs，输出到新的 runs/dsh-package-*。只复制显式源码和验证过的运行文件；没有聊天、角色卡、数据库、密钥或原始审计现场。安装器需要准备原生 SQLite 依赖，不要复制另一运行时的 node_modules。

插件 Host 使用 DSH Connection /api 的具名拦截器，检查 owner Peer；Client 注册 sidebar.panellist/main。面板使用无网络权限的隔离 iframe，消息绑定窗口及随机 nonce；用户内容使用 textContent。插件不改 DSH 内置人设、不订阅旧聊天、不增加第二套模型凭据。

客户端导出是调用 `window.__ModuleLoader__.load` 的惰性 CJS factory；React 来自 DSH 的共享模块表，不另带一份页面 React。Host 通过注入的 `ctx.connection` / `ctx.llm` 使用宿主服务，不从包里的隔离依赖新建服务。包中固定 0.2.2-rc.1 的 DSH 依赖只供独立记录器子进程和离线测试，不能混作宿主版本。它不读取 DSH 配置、凭据或会话。

维护者验证 Desktop 时使用安装目录里的 `resources/runtime/cli/bin/dsh.cmd`。系统 PATH 的 `dsh` 可能是另一版。隔离验证设置独立 `DSH_HOME` 和 profile；不覆盖用户的 desktop profile。正式修改 desktop profile 按官方流程先退出 Desktop，再使用其内置命令安装；普通用户可在应用的插件页面安装。

接口依据：[打包与安装](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md)、[插件生命周期](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/framework/index.zh.md)、[DSH 侧栏扩展](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-sidebar/README.zh.md)、[客户端模块](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/client-modules.zh.md)、[Connection](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/connection/README.zh.md)、[Desktop 运行时](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/README.zh.md#bundled-command-runtime)。不把 master 文档当作目标机实测。

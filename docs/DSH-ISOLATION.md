# DSH 隔离接入 P0-06

本轮从接口形状模拟推进到真实 DSH 核心的组装与分发。测试终点是 `LlmAdapter.stream(options)` 的本地记录器；没有调用模型服务，没有加载 QQ、用户目录、角色卡插件或已安装的 DSH 配置。

固定官方 `@deepseek-ai/*` 版本 `0.2.2-rc.1`、Cordis `4.1.0`，来源为 [DeepSeek Harness 官方仓库](https://github.com/deepseek-ai/deepseek-harness) 与 npm 官方包，具体完整性由独立 `integrations/dsh/package-lock.json` 固定。只挂载 registry、session、projection、prompt、tools 空注册表、executor 与 AgentLoop；不挂载完整 sdk bundle、外部 provider、shell、文件工具和持久化插件。安装时禁用依赖生命周期脚本。

## 实际请求怎么形成

1. 原有底座读取已发布身份与当前可用记忆，固定版本与控制头。
2. 对同一身份/记忆标识做精确去重与冲突检查；尚无模型语义冲突判断。
3. 单独子进程将固定内容注册进 DSH `section` / `context`，通过真实 AgentLoop 发送当前用户消息。
4. 本地 LLM adapter 捕获实际 GenerateOptions 的消息、工具、provider/model 与可选 systemPrompt。按 DSH 原顺序保留身份 → 对话 → 动态资料，并逐项核对。
5. 底座再次核验版本与控制头，通过后才提交回执和会话序号。重试复用同一回执；手工模拟助手消息明确标注其来源。

UI 的易读分组来自收到的消息，完整原始请求在技术详情。这里的“实际请求”是 DSH 核心到 provider adapter 的边界，**不是某厂商 HTTP 序列化后的请求**，不能据此声称已完成桌面插件或线上兼容验证。

## 本轮发现及处理

DSH 持续 session 会把 runtime-context 快照留在对话历史中。下一轮 callback 返回空，并不会清除上一轮记忆文本。只改当前 callback 会造成旧内容继续出现。

隔离路径因此每轮重建物理 DSH session，仅携带使用者明确提供的最近 12 条对话，重新装入当前身份与记忆。记录器的 ACK 不进入逻辑历史；此前的动态记忆也不进入下一轮。此策略已用“有记忆 → 无命中”和“有记忆 → 来源受限”两组实际请求固定。明确输入的历史对话仍属于对话，不假装可撤销已经展示给人的文字。

## 隔离范围

- 子进程环境不继承 API key、HOME 或 DSH 配置变量；只保留 Windows 运行所需路径变量和语言。
- Node permission 限定读取接头及其依赖目录，禁止文件写入、native addons、worker 与再派生进程。
- 选定组件不装外部传输；worker 拒绝常用 net/tls/http/https/dgram/fetch/WebSocket/child_process 入口，并记录意外调用计数。
- 这些是受控依赖的隔离措施，不声称是对任意恶意代码的操作系统级安全沙箱。
- 示例库只在点击后创建，和自己的库分开；原 `offline_*` 表与新 `dsh_*` 表分开，历史回执不改写。

## 界面范围

记忆卡片、地图和原话都来自原发布树。图的分组表示主题，虚线只表示共同可读原话；没有编造语义关系。改动记录从最近 20 次 Git 发布读取，历史节点也经过当前授权与更正检查。已受限或需要重整理的旧理解不会通过变化页重新提供。页面展示的是当次读取结果，不是对已显示文字的远程擦除。

当前仍是本机测试持有者视图；不同离线会话只隔离对话，不等同于真实 QQ 多群权限。大库搜索与历史读取仍需进一步做索引和性能验证；本轮不宣称百万条数据性能。

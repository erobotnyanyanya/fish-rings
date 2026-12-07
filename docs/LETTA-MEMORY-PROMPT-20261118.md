# Letta 如何带着记忆回应

摘要：Letta 把记忆编译进模型上下文，再把对外回复作为另一种消息输出。聊天窗口不展示整份输入，因此看起来简洁；这不代表模型没收到那些文字，也不代表它们不占 token。鱼的年轮应沿用这一分工：后台可核对完整输入，日常聊天只呈现伙伴的回复。

## 核对范围

2026-11-18 核对官方源码 `letta-ai/letta-code`，修订 `69a7a1518420eaff46a7a3f39f1c6cb6890f52fd`。2026-12-07 又对过 main `56f1f0d643a364b7c9bb3be2cb1383ea59cccc58`（版本号 0.34.93），整理入口的对照写在 [reviews/letta-code-main-rescan.md](../reviews/letta-code-main-rescan.md)。下面这一节仍是当时那次核对，不改写成新的结论。官方 `letta-ai/letta` 的 main README 已说明现行代码迁至 letta-code，旧 V1 服务在 archive；不能把旧版 memory-block 文档当成所有新版 MemFS 的实现。未读取用户的 Letta 私有聊天或配置，未调用其模型。

## 输入如何组成

`compileLocalSystemPrompt()` 将底层系统提示与编译后的核心记忆组合。当前 MemFS v2 的 `renderRootMemoryProjection()` 投影核心文件和根 MEMORY.md，并用 `deferred-memory` 列出后续目录的索引位置；不会因为文件在记忆仓库里，就把所有深层正文全塞入每一轮。旧格式仍有 persona、system 子树和外部文件目录投影两层。[官方编译源码](https://github.com/letta-ai/letta-code/blob/69a7a1518420eaff46a7a3f39f1c6cb6890f52fd/src/backend/local/system-prompt-compilation.ts)

记忆来自已提交的版本，编译结果带原始提示摘要与记忆修订号。后端检查版本是否变化，决定复用、重编译或追加更新上下文；不是每个界面状态都反复变成新的系统段。[后端编译与更新逻辑](https://github.com/letta-ai/letta-code/blob/69a7a1518420eaff46a7a3f39f1c6cb6890f52fd/src/backend/local/local-backend.ts)

## 为什么对话里没有一堆内部说明

Letta 将 assistant_message、reasoning_message、工具调用、工具结果、系统消息分成不同类型。其渠道流读取器只把 assistant_message 的文本作为答复内容收集，内部事件有自己的处理路径。这支持“聊天正文简洁、需要时查看过程”的界面；不能据此断言所有客户端都隐藏所有工具轨迹。[消息类型](https://docs.letta.com/v1-sdk/messages/message-types)、[当前渠道读取器](https://github.com/letta-ai/letta-code/blob/69a7a1518420eaff46a7a3f39f1c6cb6890f52fd/src/channels/core-stream.ts)

这不是一段神奇的“隐藏提示词”。模型仍可能复述上下文；消息类型的分离只能防止程序直接把日志当回复发送，不能证明模型不会说出不该说的资料。资料在进入模型前就应按会话权限筛选，不能靠界面隐藏补救。

## 对鱼的年轮的落点

| 层次 | 已有能力 | 后续需要完善 |
| --- | --- | --- |
| 身份 | DSH 是普通聊天唯一人设入口；单次认知接头合并系统片段 | 原角色卡保留，运行时精简稿需预览确认 |
| 当轮记忆 | 检索相关条目，核对当前来源，替换上轮记忆块 | 受控目录索引、按需展开、分层上下文预算 |
| 心情与兴趣 | 独立模块提供当前状态、有来源的安排 | 真实模型的表达质量另行限额验证 |
| 回复 | 记录器与正文分开；OneBot 只转发代理产生的文本 | 正式模型通道采用明确回复字段，日志及评估不出站 |
| 历史 | 原件与旧证据保留，新视图可重建 | 长对话摘要、可追溯的压缩与增量编译策略 |

本轮没有把尚未实现的压缩或目录索引记为通过。OneBot 实验也仍是合成文字与本地记录器，不验证真实模型是否自然、是否会复述内部信息。

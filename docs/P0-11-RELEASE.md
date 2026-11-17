# P0-11：记忆进入 DSH 普通对话

日期：2026-11-17。基线提交：610d3dea1fd1858c113fddefe626e50386ed2801。

## 怎样试

在装有本版插件的 DSH 测试 profile 中，打开“鱼的年轮 → 普通对话接入”。保留“隔离示例库”，新建测试会话，再点“去 DSH 聊天”。使用 DSH 原来的聊天框发送“海边拍照的计划还记得吗？”。回来点“刷新记录”，查看实际输入。再发“火星矿石玉米酥”，应看到本轮没有匹配的记忆，上一轮记忆正文也不再出现在请求中。

不需要独立 BAT，也不需要模型密钥。记录器会明确说明没有调用模型。这里不扫描旧聊天，不生成或发布记忆候选，不连接 QQ。想用自己的资料时，显式选择“我的已发布记忆”。人设沿用 DSH；初始化中的另一张身份卡不会被追加进普通对话。

## 实现与证据

- 使用官方 `agent/pre-step`、AgentRegistry、SessionProjections、LLM Adapter 与 `uiWorkspace.openSession`。接头在普通会话的 AgentLoop 中运行，不调用插件自己的“对话与理解”管线。
- 每次查找最多四条当前可用的已发布记忆，保留来源编号和检索依据；不把相近事件合并为事实。
- 记忆在 Session 的一个固定上下文位置更新。用公开 `surfaceOp: replace` 追加替换事件，旧字节仍在原始日志中。暂停、停用时换成不含记忆正文的短说明；没有重复追加整份历史，也不改冻结的请求对象。
- 每轮保存准备、记录或停止结果、实际输入与摘要。角色、来源、记忆和当前对话可逐项查看；记录器输出是固定回执，不是模型生成的回答。
- 发现同一消息重复、自己残留的旧记忆、同一快照的重复名称/不同版本、另一来源重复注入同一记忆时停止。DSH 自己保留的旧运行时快照单独提示，不能一律判成冲突。不同措辞间的语义矛盾仍需人工检查。
- 开启和恢复测试会话均固定本地记录器。误切提供方以及带该会话 initiator 的辅助真实调用均被拒绝。打开旧测试会话不会自动发送消息；新一轮需用户主动发送。

## 验证范围

产品回归 74/74；DSH 回归 13/13，其中新增五组普通对话检查，包含多轮、两会话隔离、暂停/恢复、来源失效、提交前版本变化、重复注入、误切模型、辅助调用拦截、完整持久化恢复。底座七个构建文件指纹仍匹配 CORE-P0-08-R1。共同规格、运行器真值和内核未改。

本地独立安装包与 ENGCORE 的 DSH Desktop 0.2.2-rc.3 内置运行时验证见 [安装记录](DSH-P0-11-INSTALL.md)。完整 UI 点击/动画仍未验证：用户调整权限后再次尝试，浏览器仍报告本地 origin 被已保存设置或受管理策略拒绝；未绕过。

本轮补测发现并修复了两个恢复问题：把 AgentHandle 误当成 Agent，以及在非步骤阶段写入 developer 替换事件。最终使用合法的 user 来源替换，持久化恢复和历史保留成对通过。中间失败日志、测试库和首个中间包原样保留；不将它们算成最终版本通过。

## 尚未宣称完成

真实模型、QQ、日常 desktop profile、完整第三方插件组合、语义冲突自动裁决、模型推理质量和普通对话自动记忆候选都未验收。旧“对话与理解”入口的候选流程仍保留，但普通接头本轮只负责取回与可观察输入。其他插件未注明 initiator 的独立后台调用不在本插件费用控制范围；测试 profile 不配置真实提供方。

P0-10 清单以原字节保存在 baseline/source-release-P0-10.json。旧包、旧证据和历史记录继续保留。原始记录只存本机 runs、local-evidence/P0-11 与 ENGCORE 隔离目录，不进入 GitHub。

接口依据：[AgentLoop](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/agent-loop/README.zh.md)、[Session 替换与日志](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/session/README.zh.md)、[系统提示与运行时快照](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/system-prompt/README.zh.md)、[普通会话导航](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-workspace/README.zh.md)。文档 master 用于理解接口，目标版本以安装与执行记录为准。

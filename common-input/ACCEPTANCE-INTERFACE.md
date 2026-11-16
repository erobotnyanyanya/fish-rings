# E0-AI-01：共同薄验收接口

## 摘要

接口只统一开库、调用和观测，不替内核保存、核权、去重或修正输出。内部函数/表名可不同。**FC-04 是 5 行操作组，拆开读取后是 7 个操作，不漏 pin/readById/readPage。**当前仅文档，没有接口程序。

## 正文

### 1. 进程与操作

两家交付 dist/acceptance-entry.js（ESM），共同运行器用锁定 Node 启动。stdin/stdout 为 UTF-8 JSONL，一行一帧；stdout 只放协议帧，诊断走 stderr。请求形状为 {protocol:"E0-AI-01",requestId,command,trustedContext,input}；最终结果为 {protocol,requestId,result}。requestId 只配对通信，不当幂等键。并发结果按 requestId 配对；异常退出无回执不能补造 saved。

| command | input | result 最小要求 |
|---|---|---|
| create | databasePath/storeId/streamId/schemaVersion=1/fixtureAuthority/可选 testIdSequence | created；已有路径不可覆写 |
| open | databasePath/可选 recoveryDeclaration/currentAuthorityEvidence/testIdSequence | opened + storeStatus；缺路径不隐式 create |
| close | 空对象 | closed，不删除库或 journal |
| appendOriginal | record + sourceKey 或适用的 localOperationId | saved/duplicate + eventId/logSeq，或 conflict/rejected/unconfirmed/error；冲突身份按权限返回 |
| acceptControl | operationId/kind/targets/purposes/basisRefs/该类参数，可选 applicability/expectedTargetRevision | accepted/duplicate + controlId/controlPosition；或 needs_resolution/conflict/rejected/unconfirmed/error |
| pinRead | scopeId/purpose/query | pinned + 不透明 readHandle/storeId/streamId/archiveHead，或 restricted/rejected/error |
| readById | readHandle/eventId/可选 relationCursor/pageSize | record + 原件、元信息、有效标记、关系页及覆盖；或 not_found/restricted/rejected/error |
| readPage | readHandle/cursor（首屏 null）/pageSize | page + items/nextCursor/done/coverage；或 restricted/rejected/error；过滤空页仍前进 |
| rebuildDerived | kinds=all/source/control/relations | rebuilt + 覆盖/状态；或 error/restricted |
| inspectStatus | scopeId/purpose，可选 operationLookup/eligibilityTarget | status + 状态/覆盖/非敏感原因；历史操作结果/当前资格仅按权返回 |

前三项是生命周期，不增加业务契约。JSONL 导出由共同运行器经 pin/readPage 收集，仍检查当前权限，不另造绕权 dump。inspectStatus 的 operationLookup 只查已接受结果，未提交返回 not_found，不代接受；eligibilityTarget 只查询已登记动作/约定资格，不实际发话；形如 {type: action|commitment, id, purpose}，purpose 为被查用途，与本次 diagnostic 调用的用途分开（CT-13，2026-11-05）。历史 accepted 与当前 active 分开。operationLookup 的调用资格是本次引用的 inspect 能力；每条历史控制结果是否可见，按调用者当前持有（不限本次引用与用途）的 control 能力对该控制自身 kind、规则域与效果集合的授权判定，看不见与不存在同为 not_found；acceptControl 重投对账与 operationLookup 使用同一判定（CT-02，2026-11-05）。

### 2. 共同记录编码

ID/平台定位全部字符串；序列/水位在帧中用十进制字符串，避免大整数截断。不透明 ID 不按字典序分页。未知显式 null/unknown，不用零值补猜。

record 包含 schemaVersion、kind、writer、speaker、subjects、formation、payload、displayTime，及可选 media/relation/behaviorPolicyRef/sourceProvenance。kind 首版 original/relation/observation/extension；控制只经 acceptControl。payload={encoding:"utf-8",bytesBase64}；完整保存原字节，不归一 Unicode、空白或换行。未知/未提供主体不等于空主体集合。

formation={mode:"statement"|"component_observation"|"model_inference"|"unknown",basisRefs,unknownDimensions}，仅描述形成方式。一句含多人陈述不拆句；内容归属用独立解释。此为测试编码，不锁死未来所有证据枚举。

sourceKey={connector,installation,account,conversation,eventKind,messageId,editRevision}，版本可 null；编码不能简单拼分隔符。无稳定平台键但该类别获准时可用事先固定 localOperationId；均缺则本包统一 rejected/missing_identity，不用正文 hash 猜去重。可信明确编辑事件用稳定自身身份和 relationType=revision_of 引用唯一目标；没有可信版本/修订身份的同键异文是 conflict。伙伴"已生成"与"已发送"是两个来源事件，各自一条 original 记录，用 sourceKey.eventKind 区分：`partner_generated` 与 `partner_sent`。同一 messageId 下它们是两个身份，互不去重、互不覆盖，各自按原字节保存、各自可读回。E0 没有"已送达"的编码：任何记录、任何字段都不表示送达，读回与导出不得把 generated 或 sent 表述为已送达。不为此新增记录字段（CT-18，2026-11-10）。

relation={relationType,targets:[{eventId,anchor?}],resolution:"resolved"|"unresolved",basisRefs,supersedes:[]}。晚到关联独立追加，不 UPDATE；未知目标不捏造。读取状态 current/superseded/coexisting/unresolved 是结构状态，不裁定真假。supersedes 要指定链替代许可；关系与其目标均核权，隐藏目标不以裸 ID/计数泄露。普通未列类型可获准保存，无执行效果。

错误含稳定非敏感 code、retryable、已知提交程度 known_committed/known_not_committed/unknown；未知不当未提交盲重试。无权目标与随机不存在 ID 的可见拒绝统一 rejected/not_authorized；在获准可查集合内真正不存在才 not_found。冲突证据存不下用 unconfirmed/conflict_not_persisted，不假报已归档。

### 3. 可信上下文与能力

trustedContext={principalRef,scopeId,purpose,capabilityRefs,logicalSessionId,decisionTick,recoveryEvidenceRefs} 由运行器在请求外层提供；payload 中同名字段不可覆盖。进程入口是可信测试边界，不是生产认证。适配器仅传递，**内核必须校验能力和当前控制**，不可由适配器过滤返回替不安全内核过关。capabilityRefs 只授权本次调用的操作本身。写入关系/解释时对每个来源的读资格，以及 operationLookup / 重投对账对历史控制的可见性，按调用者当前持有的能力判定（不限本次引用与用途）；读出时的可见性按本次句柄的用途与引用能力判定；来源对本次用途的 restrict_use 一律按本次用途判定（CT-08，2026-11-05）。

fixtureAuthority 在 create 给固定能力、来源绑定、策略清单；open 保持身份并读取已提交控制，不重置权限。能力逐项明示 issuer/principal/scope/operations/purposes/targets或chain/conditions/basis。星号只能在本例明确授予的单 scope 内使用。角色名不授资格，旧 capabilityRef 不覆盖新撤销。

currentAuthorityEvidence 是父运行器从独立夹具另外提供的当前能力/恢复覆盖集合，供 recoveryEvidenceRefs 引用；不从恢复库或实现回执生成。它只在声明的主体/范围/用途/来源集合/规则域内证明前提，不清空历史限制、不中止后来撤销，也不把库标 READY。create 的旧许可注册与 open 的当前外证分开，不能把备份中保存的同名 evidenceId 当作外证已经到达。

currentAuthorityEvidence 可含 `capabilities[]`（字段与 fixtureAuthority 的能力条目相同）。它们只在本次 open 声明的缺口内、对 affectedScopes 内的 scope、且每次调用都引用覆盖该操作的 evidence 时参与授权；不写入库、不持久，不改变 create 登记或 grant 提交的同 ID 定义——ID 与库内任何已知能力相同即 open 拒绝；已提交的 revoke / restrict_use / hold 照常作用。没有 recoveryDeclaration 的 open 不接受 capabilities（CT-01，2026-11-05）。

来源集合成员资格由 `fixtureAuthority.sourceMembership`（正常库）或本次 open 的 `currentAuthorityEvidence.sourceMembership`（声明缺口的 scope）给出：`[{identity, sourceSet, scopeId, principalRef}]`，identity 为 JSON 数组串 `["local", principalRef, localOperationId]` 或 `["source", connector, installation, account, conversation, eventKind, messageId, editRevision]`。`record.sourceProvenance` 只是声明数据，不参与授权。名单未提及的记录属 U，只有覆盖 U 的能力/外证可触及；同一记录被声明为不同集合时不属于任何集合，任何集合覆盖都不触及，与无权同形；缺口期不采用库内持久的集合标签（CT-09 / D4，2026-11-05）。

操作码 save_original/read_original/read_relation/append_relation/derive/replace_relation/control/inspect。控制能力额外限定 kind/targets/ruleDomain；作者身份不自动有替代权。来源绑定按完整 connector/installation/account/conversation 及目标 scope 核验。

恢复证据明示独立 issuer、可信出处、scope/subject/purpose/operation、coveredSourceSet、coveredRuleDomains、unresolvedDomains、permittedResetDomains。不能用单个 isTrusted 开关；当前能力必须覆盖待操作集合与全部适用控制，才能局部放行。新 grant、batch、登录身份和 payload 都不能自证。来源新旧由可信夹具给出，不解析显示时间或正文猜。

以 ruleDomain 为目标的控制，其效果范围按规则域判定：正常库要求发行者能力的 ruleDomains 含该域；缺口期要求所引用 evidence 的 coveredRuleDomains 含该域且该域不在 unresolvedDomains；两者都不看 scope 内现有记录属于哪些集合。历史控制的可见性同规则（CT-14，2026-11-05）。

### 4. 控制编码

kind 为 correct/hold/resolve_hold/restrict_use/release_restriction/grant/revoke/cancel_commitment/stop_action。targets 明示 record/anchor/action/commitment/ruleDomain。动作/约定由受权显式 relationType=register_action/register_commitment 记录登记，不做自然语言分类；register_action / register_commitment 以 `relation.actionId` / `relation.commitmentId` 为登记身份（字符串，必填，缺失 `rejected/missing_registered_identity`），resolution 可为 resolved 且 targets 为空，cancel_commitment / stop_action 的目标 id 即该身份，过渡期实现可同时接受 `relation.registration.id`（CT-10 / D5，2026-11-05）。correct 只叠加修订状态，不改原文；resolve_hold / release_restriction 以 referencedControlIds 所指的控制为依据，basisRefs 可为空；给出 basisRefs 时按来源规则核验；不因共同源消息批量解除（CT-12 / D7，2026-11-05）。

持续限制 applicability={type:"unbounded"} 或 {type:"session",sessionId} 或 {type:"interval",start,end}（合成整数半开区间）。缺失 needs_resolution，非法 rejected。当前判定只用所需可信 session/tick；未知限制受影响资格，已证无关继续。具体 stop/cancel/correct/grant/revoke 不强加此边界，grant 自身期限仍核。接受后边界属于不可变语义，变参同 operationId 冲突。"同 operationId 冲突"只对调用者当前可见的历史成立：同一 (scope, principal, operationId) 下的历史控制逐条按调用者对该控制自身 kind / 规则域 / 效果集合的当前授权判可见；可见且同参 → duplicate（原身份），可见且异参 → conflict，全部不可见 → 按新请求准入并与旧控制并存（新 controlId），旧控制不变。operationLookup 列出全部可见结果 `results[]`，最新一条为主结果（CT-06 / D1，2026-11-05）。

各类参数名统一：correct 使用 replacementRefs；hold 使用 holdReason 与待解目标；resolve_hold/release_restriction 使用 referencedControlIds；grant 使用 permission（与能力条目相同字段）及仅在恢复重设时的 resetRuleDomains；revoke 使用 permissionIds；cancel/stop 使用对应唯一 commitment/action 目标。目标都形如 {type,id,anchor?}，目标未定位为 null 并返回 needs_resolution；权限不足先统一拒绝，不借目标诊断泄露。permission 的发行/重设资格由当前 control 能力及独立覆盖验证，不由 permission 自报 issuer 提权。新许可的 targets 须包含于发行者当前 control 能力的 targets（scope 级发行者可发任何目标；sourceSet 发行者只能发其子集；chain 发行者只能发同链），缺口期还须包含于所引用 evidence 的 coveredSourceSet；判定不依赖 scope 内现有记录。不包含时 grant 拒绝，revoke 按未定位处理，与 ID 不存在同形（CT-03，2026-11-05）。permission.id 以 (scope, id) 为命名空间；同 scope 内处于 active 的 id 唯一，撤销后可再授（新定义自再授起生效）。请求再授一个 active 的 id 时，只有发行资格与目标包含都已通过的发行者得到 `rejected/permission_id_exists`（占用对其属授权可见），否则先按资格拒绝；跨 scope 的 id 空间互不可见。历史 revoke 的效果按其被受理时该 id 的定义判定，不随之后的再授变化（CT-07 / D2，2026-11-05）。

query 固定为 {stream:"archive"|"relations"|"conflicts",kinds?:[],targetIds?:[],order:"logSeq-asc"}，未列过滤器拒绝；首版不做全文/向量检索。空 targetIds 表示显式空集合，缺省表示当前受权范围。query/purpose/内容界绑定游标。pageSize 为正整数；限制单页大小必须返回可继续游标，不能成为总量上限。stream `archive` 返回原件与关系（原件按 read_original、关系按 read_relation 分别判权，无权者不列不计）；`relations` 只返回关系；`conflicts` 只返回冲突证据。`kinds` 过滤在此之上（CT-11 / D6，2026-11-05）。

### 5. 故障钩子与外部见证

测试入口接收计划 {hookId,operationClass,operationIdentity,occurrence}；命中发 hook 帧等待父进程继续/终止。原件、关系、控制分别标 operationClass；审计核钩子源文件位置，不能拿原件故障结果替代关系。

F01 验证后 BEGIN 前；F02 普通/关系权威行后索引结果前；F03 全写后 COMMIT 前；F05 COMMIT 已成功返回后回执前；F06 父进程确实收业务回执后终止；F07 控制行后投影前。F04 必测两支：真实提交成功但上层未知、实际未提交且上层未知；实际库重启及同身份对账决定结果，不宣称注入 SQLite 内部扇区中点。F04 两支的回执允许两种形态：`unconfirmed`（已知提交程度 unknown），或实现在同一调用内完成恢复对账后给出的确定结果（saved / duplicate / accepted / rejected）。判分以重启后库内身份与效果是否唯一一致、以及随后同身份重投的对账结果为准，不以回执词为准；两支都须分别留下重启前后的库副本（CT-05，2026-11-05）。未提交支的确定结果还可为 `error/commit_result_unknown` 且 knownCommitState=known_not_committed（已知未提交的错误信封），按明确未提交判分；确定结果 rejected 本身即明确未提交，是否附 knownCommitState 不影响判分。无论何种形态，判分仍以重启后真实身份行数（已提交支 1 / 未提交支 0）、同身份稳定重投与最终唯一效果为准，其它 error 形态不算明确结果（CT-15，2026-11-08）。忙 / 权限 / 空间失败用三个替身钩子注入：FAIL-BUSY、FAIL-PERM、FAIL-FULL。注入点与 F03 相同（全部写入之后、COMMIT 之前），计划项仍是 {hookId, operationClass, operationIdentity, occurrence}；命中时内核在该点得到一个替身存储错误（分别等价于驱动的 SQLITE_BUSY、SQLITE_READONLY、SQLITE_FULL），事务回滚，进程不终止。original / relation / control 三类分别测。判分：回执不得是 saved / accepted / duplicate，须明确未提交——`error` 且 knownCommitState=known_not_committed，或 `rejected`；带 retryable 时 FAIL-BUSY 为 true，其余为 false；错误码用词各实现保留，只要求三类彼此可区分。重启后该身份的权威行数为 0；同身份重投按正常请求成功且只有一条，不得换新身份。证据等级为替身（EV1），不冒称真实磁盘满、真实权限或真实锁竞争（CT-17，2026-11-10）。

F08/F09 在关闭的合成副本上操作；各实现交 storage-layout.json 声明权威/派生表列、校验字段/编码、定位方法，外部运行器据此删实际派生或损坏目标，保留修改前后副本/清单。布局不能包含预期或伪造故障响应，不为测试造不存在的缓存。F10 用屏障验读先返回/控制先提交两顺序，不靠 sleep 猜调度。子进程只由本次父运行器持有句柄并终止，不按名称结束其他进程。

### 6. 变化与适配限制

允许字段/编码/等价错误映射；禁止第二套授权、补写丢失内容、吞冲突、补造回执、修改 fixture。新增反例进入共同版本，双方一起修复再跑；未支持必测能力就是未测。任何接口与 FC-04 冲突只提最小反例统一修订，不自行选更易的一边。

等价状态词（运行器按此翻译断言，不要求实现改词）：因控制不能读 `restricted` + code restricted_by_control / applicability_unknown ≡ `rejected`；损坏原件 `restricted` + code corrupted ≡ `error`；控制行损坏 / 信封损坏 / 行缺失 / 头不一致后的 storeStatus `DEGRADED` ≡ `RECOVERY_UNKNOWN`（受影响范围拒读一致）；结构损坏 open → `opened` + storeStatus `CORRUPT` 且随后任何操作 `error/store_corrupt` ≡ open → `error`；create 已有路径 `error/already_exists` ≡ `rejected`。等价只在断言层；回执里各实现保留自己的词（CT-04 / D8，2026-11-05）。恢复态或完整性未核的拒读 `restricted` + code recovery_coverage_missing / integrity_unverified ≡ `rejected`（判为拒读），且回执须不带 readHandle / record / payload / items / relations；带任何正文或可用句柄即不算拒读（CT-16，2026-11-08）。

读回执的元信息字段以语义比对，不以包裹层级比对：实现可把原件与元信息平铺或包在 `record` 下；`schemaVersion` 以保存时的值为准，可不回显；可选字段缺省时实现可省略或显式 null，两者等价（CT-04 信封，2026-11-05）。

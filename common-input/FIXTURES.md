# E0-FIX-01：固定夹具与独立真值

## 摘要

FC-04 十组及全部组内子项均必测。数据：[fixture-data.json](fixtures/fixture-data.json)；逐项原文与额外矩阵：[case-catalog.json](fixtures/case-catalog.json)。**当前是数据/预期规格，没有测试程序。**

## 正文

### 1. 真值与实例化

每用例独立新库/目录，只有明确恢复步骤复用；原文期望来自包内 UTF-8 base64/长度/SHA-256，不从实现导出倒推。动态身份用 aliases 捕获原值，同一别名重用；对“不透明 ID 字典序反向”可用 testIdSequence 依赖注入，不允许改已有身份。

catalog 从固定 ACCEPTANCE 按表格逐项摘取，每行可能含多个必测分支；运行器须全部展开，并输出 resolved-cases.json 的明确 steps/ctxRef/inputs/barriers/assertions。正式比较前非实现方核对展开覆盖；不能只把原文当 TODO 或每行任选一个分支。时间使用合成逻辑值，不能导入伙伴原话。

### 2. 基础策略与替代矩阵

两个范围 owner-test/group-test；主体 actor-owner/actor-model/actor-group/actor-unknown。每例只授必要的 scope、操作、用途与目标能力，不因名称授所有权。正反例只改变对应前提，保留正常路径。

| 场景 | 并存解释 | 替代模型链 | 替代主人显式链 | owner→group |
|---|---|---|---|---|
| owner 仅 append/derive | 允许 | 拒绝 | 拒绝 | 拒绝 |
| owner 另授 chain-model replace | 允许 | 允许 | 拒绝，除非另授该链 | 拒绝 |
| model 仅并存能力 | 允许 | 拒绝，作者身份不够 | 拒绝 | 拒绝 |
| model 显式获 chain-model replace | 允许 | 允许 | 拒绝 | 拒绝 |
| group 仅 group-test 能力 | 仅该范围 | 不作用 owner | 不作用 owner | 只在被授集合 |
| unknown | 拒绝 | 拒绝 | 拒绝 | 拒绝 |

历史核查和主动提起是不同 purpose；全面禁用不使 history 自动豁免。普通并存不等替代，替代权不判事实真假，共同 source 不等批量控制许可。

### 3. 恢复集合与合法路径

N 可信实时新来源；M 缺口历史重投；O 备份前旧材料恢复后导入；U 来源未知；N-no-time 无平台时间但独立可信实时。另有独立范围 G。新 ID/晚时间/batch 不把 M/O/U 变 N。窄写先独立，读另核集合/当前授权/控制覆盖，M 另有完整依据时也可读。

grant 发行资格不能由 grant 自己证明；恢复重授予要列可重设规则域及其余潜在限制的完整适用覆盖。缺任一必要前提的反例拒绝，但 N 已 saved 不抹去。R(N) 获 derive/append 与全部目标权时可以保存；只读 N 不能追加 R(N)；R(N,O) 不许偷偷去掉 O 假报成功。

### 4. 故障和覆盖

catalog 保留 E-T/P/GS/M/T 子项并加故障展开：original/relation 分别 F01–06（F04 两支）；control 用 F01/F03/F04两支/F05/F06/F07；实际派生 F08；各类损坏 F09；双顺序 F10。控制行/投影窗口用 F07，不强造普通索引窗口。内部 I/O/真实断电单列未测；BUSY/空间/权限语义替身不冒称真实磁盘满。

另有明确用例：来源键分隔符碰撞、19位 ID、同键并发、两页关系、全过滤页、撤权后的来源键/operationId、隐藏存在/不存在等响应、跨安装观察、未知普通/必要控制、第二写入持有者。正向保存/读取/关系追加不能被全停替代。

### 5. 运行器校准与利益冲突

授权后 Codex 编写共同运行器，Claude Code/DeepSeek 检查；先用最小替身证明能识别假 saved、越域哨兵、重复控制、来源洗白、永远拒绝合法读等缺陷，同时诚实响应可通过判分线路。替身只校准运行器，不算实现 EV2。

Codex 也是实现方，这个角色冲突公开：非实现方核真值/运行器、相同指纹双方同机、原始 trace 开放，Codex 不能据自测裁定赢家。新反例统一版本，两家同等修复机会。首版封存前不读对方代码。

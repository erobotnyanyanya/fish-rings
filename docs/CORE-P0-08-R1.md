# ENGCORE 恢复锁修补 CORE-P0-08-R1

## 摘要

P0-08 首次在 ENGCORE 全量运行 seal-v18 自测时，135 项中 133 通过，T04 的 F07、F05 恢复用例返回 `second_writer_rejected`。原封存与失败现场保留。此修补只改 Windows 协调者身份判断：保存并核对 OS 进程创建时间，识别同编号的另一个进程，明确区分已退出和查询失败。未更改权威日志布局、授权规则、共同规格、运行器真值或任何原断言。

## 正文

旧锁只保存 PID 和随机 token，用 `process.kill(pid, 0)` 判断存活，EPERM 按活跃处理。ENGCORE 父进程轨迹显示被测持有者已退出；同轮另一个测试子进程后来使用相同 PID，F07 的重用出现在拒绝之前。F05 的已知重用发生在拒绝之后，不能把这一项也直接归因为已证实的 PID 重用；Windows 已退出对象/查询权限导致的误判仍需由补丁后的同机重放核验。

新锁可附带 `processStart`（Windows OS 创建时刻 UTC ticks）。查询由系统 PowerShell 的 `System.Diagnostics.Process` 完成，固定脚本、仅整数 PID，进程隐藏、有限超时；不读取聊天、账号凭据或其他文件。当前进程的创建身份缓存一次。发现当前 PID 对应的创建时间不同，证明不是写下旧锁的那个进程；OS 明确报告退出或不存在，也按旧锁处理。查询失败保持保守，不据此抢占。旧 PID-only 锁仍按保守规则处理，不猜测其历史创建时间。

配对回归 `claude-code/tests/t31-process-lock.test.ts` 先证明真实活跃持有者排他，再用确实活跃但创建身份不同的测试驱动 PID 构造编号复用，证明可以恢复；恢复后再证明第二个写入者仍被拒绝，正常关闭后也可重开。所有原测试及原断言保持原样。

`baseline/core-build-seal-v18.json` 保存旧七文件摘要，`baseline/CORE-P0-08-R1.json` 保存新修订的文件列表与复算算法，`baseline/core-build.json` 只选择经过本轮验证的新七文件。产品显式改为锁定新修订，未把变化伪装成 seal-v18 原字节。七个运行文件中仅 `dist/src/store.js` 改变。底座设计继续沿用 Claude，未另建实现。

限制：这是 Windows 目标机恢复问题的定向修补，不是重新全面审计锁协议；非 Windows 仍使用既有 PID 检查。没有通过删锁、杀未知进程、放宽断言或改共同真值让结果通过。真实模型、QQ、真实断电与正式验收仍分开记账。本轮实跑日志与原始 trace 留在 ENGCORE 的独立 `runs/engcore-validation/`、`claude-code/runs/selftest/`，不随源码上传。

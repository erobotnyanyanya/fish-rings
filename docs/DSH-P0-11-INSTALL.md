# P0-11 安装与普通对话记录

日期：2026-11-17。包：dsh-fish-rings 0.3.0；DSH 目标 0.2.2-rc.3。

## 最终分发物

- 插件包：FISH-RINGS-DSH-P0-11-20261117.tgz，186,967 字节。
- SHA-256：`f135f9675eb8b6327349310ad5409dccbd4c141a7b26589c58b4a06a13b51124`。
- 包内清单 SHA-256：`729495bb8918893fce8cc815acda67f3ee327ca9d2877d30a4db46259d4e63ff`；54 个文件加清单，共 55 项。
- 只包含运行源码、底座 dist、合成冻结夹具、说明和 npm-shrinkwrap。没有聊天、角色卡、用户数据库、node_modules 或原始审计现场。

包保留在本机 github-first-push 目录；GitHub 仅提交源码和复现说明，不上传本地原始记录。

## ENGCORE 结果

使用 Desktop 安装目录内的 dsh.cmd，未使用 PATH 上的旧全局 DSH。真实运行时是 Electron 44.7.0 / Node 24.21.0 / ABI 149。测试使用全新 DSH_HOME 和 fish-rings-p011 profile，没有更改日常 desktop profile、旧 P0-10 环境或用户资料库。

最终隔离目录：`C:/Users/FelixAdmin/Documents/fish-rings-validation/P0-11-20261117/attempt-2/`。

- 内置 CLI 安装最终 tarball 完成；peers check 无依赖问题。
- 通过 app.asar/dsh 的宿主服务执行验证，不把包内离线依赖当成 Desktop。
- 原生 owner RPC、客户端 lazy factory、激活/停用/再次激活通过；停用后 RPC 返回 404。
- 普通 AgentLoop 三轮记录通过：相关记忆数量依次 2、0、0；第三轮从 DSH 持久化会话恢复，原有两句对话仍在。重新打开不发起请求。
- 原插件本地演练两段调用仍通过；所有回执均为合成/固定输出，真实提供方调用数为零，没有 QQ。
- 没有执行浏览器点击验收，也没有启动完整日常插件组合。不能把这些结果表述成完整桌面 UI 已通过。

主要回执：`smoke-desktop/PACKAGE-SMOKE.json`、`ORDINARY-PACKAGE-REPLAY.json`、`ORDINARY-PACKAGE-RESUME.json`。安装、依赖和进程输出以及 profile 的 pnpm-lock 均留在同一隔离目录，本机另存 local-evidence/P0-11。

## 复现提醒

维护者先准备独立 profile，再用 Desktop 内置命令安装。DSH 0.2.2-rc.3 的 JSONL 持久层引入 Koffi 3.1.1；本次 pnpm 首次安装要求许可其构建脚本，首次失败日志已保留。核对依赖来自官方 npm 后，仅以 `--allow-build=koffi` 允许这一个构建，不放开所有脚本。最终新 profile 一次安装完成。

```powershell
# 在维护者准备好的独立 DSH_HOME 下，用 Desktop 自带 dsh.cmd：
dsh plugin --profile fish-rings-p011 add <本地包路径> --allow-build=koffi
dsh plugin --profile fish-rings-p011 peers check
```

普通用户使用侧栏页面，无需这些命令。不得把示例中的隔离 profile 名改为日常 desktop 后直接运行；日常安装仍需遵守 DSH 的停机/安装生命周期。

源码复现见 TESTING.md。verify-dsh-package.mjs 第四参数为 Desktop 的 app.asar/dsh/package.json；Windows 用 ELECTRON_RUN_AS_NODE=1 执行其 Electron。npm-shrinkwrap 固定 npm 安装；本次 pnpm 实际解析另以 profile 的 pnpm-lock 留证。

旧 P0-10 包 SHA 与旧清单重新核对一致。P0-11 中间包、恢复失败的合成现场继续保留，最终分发只使用本文件所列摘要。

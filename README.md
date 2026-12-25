# 清净园 · Practice Garden（DeepSeek Harness 插件）

一款极简治愈系的 DeepSeek Harness (DSH) 侧边栏工作台插件，包含：

- **尼泊尔贡噶寺**：贡噶寺外景（晨雾 / 晴日 / 日落）与释迦牟尼佛大殿，支持九八与嘟嘟伴行礼拜、酥油供灯、祈愿卡 PNG 导出
- **每日日历与宠物陪伴**：农历、节日倒计时，支持给九八和嘟嘟添粮喂食、摸头互动
- **九八和嘟嘟的小屋**：自由换装与拖拽布置家具
- **打卡树与我的森林**：记录大礼拜与读书天数，养成像素森林并支持四季切换与成长回放（默认本地保存，零配置即用；可选同步 Obsidian）
- **订阅与还款挂历**：极简翻页挂历，支持自定义每月固定账单与主流 App 图标
- **自定义模块开关**：点击顶部「模块」随时开关每日日历、打卡树、订阅日历

> 本仓库为开源去隐私化版本，默认账单留空，所有记录仅保存在用户本机 `~/.dsh/practice-garden/` 及浏览器 `localStorage`。

## 安装方式（DeepSeek Harness 一键安装）

适用于 DeepSeek Harness `>= 0.3.0-rc.4`，打开 DSH **设置 → 插件 → 添加插件**：

- **方式一（GitHub 地址）**：在输入框直接粘贴本仓库地址 `https://github.com/Digital-Farmer-CF/dsh-plugin-practice-garden`，点击 **安装**。
- **方式二（本地文件夹）**：把下载解压后的整个文件夹路径（例如 `/Users/你的名字/Downloads/dsh-practice-garden`）粘贴进输入框，点击 **安装**。

安装完成后**重启 DeepSeek Harness**，左侧栏即可看到 **清净园** 入口。

## 可选：同步 Obsidian 大礼拜记录

插件默认将数据保存在 `~/.dsh/practice-garden/bows.json`，**无需安装 Obsidian 即可直接使用**。

如果你希望读写自己的 Obsidian 笔记，只需在启动 DSH 前设置环境变量（或写入 `cordis.patch.yml` 的 `config.obsidianVault`）：

```bash
export PRACTICE_GARDEN_VAULT="$HOME/Documents/Obsidian Vault"
```

当 `<Vault>/Wiki/buddhism/大礼拜/每日记录` 目录存在时，插件会自动切换为 Obsidian 笔记读写模式。

## 开源协议

[MIT License](./LICENSE)

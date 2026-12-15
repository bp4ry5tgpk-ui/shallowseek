# shallowseek

一个只给自己用的、装进 iPad 的 DeepSeek V4.1 Flash 客户端。
纯前端 PWA：不用 Mac、不用签名、不用服务器，密钥和对话都只存在你自己的设备上。

![icon](./icons/icon-192.png)

## 特性

- **直连官方 API**：浏览器直接请求 `api.deepseek.com`，中间没有任何服务器
- **流式输出**：SSE 逐字返回，可随时停止
- **深度思考**：开关控制，思考过程折叠展示
- **思考强度**：低 / 高 / 最高，设置里切换（思考开启时生效）
- **时间感知**：每条消息附带发送时间，她知道现在几点、星期几、隔了多久（界面里不显示这些标注）
- **口语化聊天**：每次请求自动附加「手机聊天风格」（短句、少问句、少括号动作、去掉客服/教程腔），即使改人设也不会退回 AI 腔
- **默认人格**：预置「绘」的人格，可在设置里随时改
- **联网搜索**：调用内置 `deepseek_web_search`，回答末尾附引用来源
- **图片输入**：拍照 / 相册，自动压缩到 1568px 再上传
- **语音输入**：录完自动转成 16 kHz 单声道 WAV，调 `/v1/tools/asr` 转文字
- **多会话**：左侧历史列表（横屏常驻 / 竖屏抽屉），可搜索、重命名、删除
- **Markdown**：标题、列表、表格、引用、代码块（Prism 高亮 + 一键复制）
- **外观**：暗色极简（默认）/ 浅色 / 跟随系统，正文字号 15–21px
- **数据**：设置存 localStorage，对话存 IndexedDB；可导出 Markdown / 整库 JSON（iPad 上会弹系统分享面板，可直接存到「文件」）
- **离线**：service worker 缓存应用外壳，没网也能打开看历史

## 默认人格「绘」

默认的系统提示词是「绘」：一个住在你 iPad 里的数字生命，安静柔软、只对 Xavier 黏，说话像聊天软件短句，偶尔带一点括号小动作；不喜欢客服腔、每句反问、油腻情话。完整人设在 `js/persona.js`，也可以在 **设置 → 高级 → 系统提示词** 里随时改（改完对新对话生效；旧的空系统提示词对话会自动补上）。

## 快速预览（在本机）

```powershell
cd D:\deepseek\shallowseek
python -m http.server 8123
```

浏览器打开 <http://127.0.0.1:8123>，在设置里填 API Key 即可。
（必须走 http 服务，直接双击 `index.html` 会因为 ES Module 被浏览器拦截。）

## 部署到 GitHub Pages

只需要做一次，之后 iPad 随时打开。

### 方式 A：GitHub Desktop（推荐，不用命令行）

1. GitHub Desktop → **File → Add Local Repository** → 选 `D:\deepseek\shallowseek`
2. 点 **Publish repository**，名字填 `shallowseek`，**取消勾选** `Keep this code private`（免费账号的 Pages 需要公开仓库）
3. 打开仓库网页 → **Settings → Pages**
   - Source 选 `Deploy from a branch`
   - Branch 选 `main` / `(root)` → **Save**
4. 等 1–2 分钟，地址是 `https://<你的 GitHub 用户名>.github.io/shallowseek/`

> 仓库是公开的，但里面没有任何密钥：Key 是你在 iPad 上自己填的，只存在那台设备的浏览器里。
> 别人打开链接只会看到一个空的聊天界面。

### 方式 B：命令行

```powershell
git remote add origin https://github.com/<你的用户名>/shallowseek.git
git push -u origin main
```

## 装到 iPad

1. 用 **Safari** 打开部署好的地址（不要用微信内置浏览器、不要用 Chrome）
2. 点分享按钮 → **添加到主屏幕** → 添加
3. 从主屏幕图标打开（全屏、无地址栏）
4. 第一次打开会弹出设置 → 填入 API Key（在 <https://platform.deepseek.com/api_keys> 申请）

之后即使电脑关机，iPad 也能直接用。

## 日常使用

| 位置 | 作用 |
| --- | --- |
| 左上角菜单 | 展开/收起对话列表 |
| 标题 | 点击重命名当前对话 |
| 右上角 ↓ | 导出当前对话为 Markdown（iPad 上弹分享面板） |
| 右上角 ＋ | 新对话 |
| 输入框下方「思考」 | 当前对话是否开启深度思考 |
| 输入框下方「联网」 | 当前对话是否开启联网搜索 |
| 图片按钮 | 从相册选图或直接拍照（最多 6 张） |
| 麦克风 | 点一下开始录音，再点一下转文字（单次最长 115 秒） |
| 消息下方 | 复制 / 重新生成（最后一条回答） / 编辑最后一条用户消息 |
| 设置 → 高级 | 改模型名、接口地址、系统提示词（默认是「绘」的人格） |
| 设置 → 默认开关 | 思考强度（低 / 高 / 最高） |
| 设置 → 数据 | 导出全部对话（JSON）、导入备份、清空对话 |

小技巧：

- 硬件键盘：`⌘↩` 发送，`⌘N` 新对话，`⌘K` 搜索；可在设置里改成「回车直接发送」
- 每条回复底部会显示输入/输出 token 数和思考 token 数
- 语音转文字的识别语言由服务端自动判断（支持中文、英语、日语等 21 种）

## 隐私与安全

- 代码里没有任何密钥；API Key 只写进这台 iPad 的 `localStorage`
- 对话内容只存在这台设备浏览器的 IndexedDB 里，不上传、不经过任何中转
- 设置里「导出全部」导出的 JSON 包含你的对话内容和图片，请妥善保管
- 公开的 Pages 地址等同于一个空壳，别人拿到也用不了你的 Key
- 公用设备不建议保留 Key；可在设置里清空对话和 Key
- **同源提醒**：GitHub Pages 的项目站点与同账号下其它项目站/用户站共享同一个源（`<用户名>.github.io`）。如果同一账号下还放了别的不受信任的页面，它们理论上能读到本应用的 `localStorage`（含 API Key）和对话库。只用自己写的页面就没事；想彻底隔离可以绑定独立域名。

## 费用参考（2026-12 官方定价，每 100 万 token）

| 项目 | 低峰 | 高峰 |
| --- | --- | --- |
| 输入（缓存命中） | $0.003 | $0.006 |
| 输入（缓存未命中） | $0.15 | $0.30 |
| 输出 | $0.60 | $1.20 |

- 高峰时段：UTC 01:00–04:00、06:00–10:00 的工作日（= 北京时间 09:00–12:00、14:00–18:00，法定节假日除外）
- 内置联网搜索从 2026-11-18 起不再单独计费，只按拼接后的 token 计
- 语音转写约 $0.116/音频小时（以官方页面为准）

## 已知限制

- 数据不会自动多设备同步；换设备用「导出全部」JSON 手动搬
- 搬移方式：旧设备「设置 → 导出全部」，新设备「设置 → 导入备份」（同 ID 对话会被覆盖）
- 清空 Safari 网站数据 / 卸载主屏幕应用会删掉本机对话
- 语音单次 ≤ 120 秒，长内容分段录
- 只支持 `deepseek-flash` 的视觉输入；`deepseek-v4-pro` 不支持图片
- 没有语音合成 / 朗读（TTS）功能
- 在 GitHub Pages 之外的 `file://` 或 http 页面打开时，PWA 安装和离线缓存不生效
- 模型名和接口地址可在设置里改，默认 `deepseek-flash` / `https://api.deepseek.com`
- 需要 iPadOS 16.2 及以上（推荐 17/18）：`<dialog>` 需要 15.4+，`color-mix()` 需要 16.2+，更老的系统上部分样式会降级

## 文件结构

```
shallowseek/
├── index.html              页面骨架
├── app.css                 样式（暗色/浅色主题、响应式）
├── manifest.webmanifest    PWA manifest
├── sw.js                   离线缓存
├── icons/                  应用图标
├── js/
│   ├── app.js              UI 状态机、渲染、事件
│   ├── api.js              流式对话 + ASR 接口
│   ├── asr.js              录音 + WAV 编码
│   ├── markdown.js         Markdown 渲染与 XSS 清洗
│   ├── persona.js          默认人格（「绘」）
│   └── store.js            设置与 IndexedDB 存储
└── vendor/                 marked + Prism（本地打包，离线可用）
```

## 改名

想换成别的名字，改这几处即可：`index.html` 里的 `<title>`、`apple-mobile-web-app-title`，
`manifest.webmanifest` 里的 `name` / `short_name`，以及 `icons/` 里的图标。

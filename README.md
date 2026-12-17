# Camera Framework 互动知识库

把 `~/Documents/notes/camera-framework` 的 0～10 课做成可交互的知识网站：三种阅读风格、46 个术语、章节测试、轻量检索 + 真实 AI 助教；公网经 Cloudflare Tunnel 发布。代码、知识库原始资料、课程内容与 AI 索引统一维护在本目录。

仓库：<https://github.com/ri7erhuang/camera-framework-wiki>

## 访问与登录

- 公网：`https://cfw.ri7er.cn/`（Cloudflare Tunnel → 本机 `127.0.0.1:8899`）
  - 旧域名 `camera.ri7er.cn` 已移除（DNS 记录与 tunnel ingress 均已删除）
- 本机：`http://127.0.0.1:8899/`
- **静态内容公开**：首页、13 课、46 术语页、章节测试、静态资源和 `/api/health` 都不需要登录。
- **仅 AI 问答需要口令**：
  - 点击划词问 AI / 术语问 AI / 测试错题 AI / 术语页「问 AI 助教」时，AI 抽屉会弹出访问口令面板；课程页右下角常驻「AI 助教」按钮，可随时打开 AI 面板；点击抽屉外的阴影、右上角关闭按钮或 Esc 均可收起抽屉，再次打开会保留上次对话；
  - 输错会显示原因并按 IP 限速（15 分钟内最多 8 次失败）；验证通过后自动继续刚才的提问，无需重新点一次；
  - 会话使用 HMAC 签名的 `HttpOnly + SameSite=Lax + Secure` Cookie，默认保持 7 天（`WIKI_SESSION_TTL_HOURS=168`）；
  - 抽屉右上角「退出 AI」只在已登录时显示，退出后下一次问 AI 会再次提示口令；
  - 会话过期后提交问题会自动重新弹出登录面板，登录成功后重试当前问题；
  - 接口：`POST /api/auth/login`、`GET /api/auth/session`、`POST /api/auth/logout`（兼容 `GET /logout`）；`POST /api/ai/chat` 未登录返回 401 `{authRequired:true}`；旧 `/login` 链接重定向到首页。
- 风格直达：`?style=a`（纸感文档）/ `?style=b`（卡片工作台）/ `?style=c`（夜读双栏），也可以在页面右上角或首页直接切换。

### 修改 / 新增口令

```bash
cd ~/code/camera-framework-wiki
printf '%s\n' '新口令' | node scripts/hash-passcode.mjs owner
# 把输出的 owner:salt:hash 写进 ~/.config/secrets/project-camera-framework-site.env 的 WIKI_AUTH_PASSCODES
# 多个口令用分号分隔；改完重启 camera-framework-wiki.service
systemctl --user restart camera-framework-wiki.service
```

- 密钥集中在 `~/.config/secrets/`（目录 700，文件 600）：
  - `project-camera-framework-site.env`：OpenCode Go provider、口令 scrypt 哈希、会话签名密钥、AI 限流配置
  - `project-camera-framework-tunnel.env`：Cloudflare Tunnel token
- 常驻：systemd user 单元 `camera-framework-wiki.service`（只绑 `127.0.0.1:8899`）+ `camera-framework-tunnel.service`（Cloudflare Tunnel，token 模式，隧道配置在 Cloudflare 侧远程管理）。
- Tunnel：名称 `camera-framework-wiki`，UUID `a586e2c7-2859-466f-bd01-67ddfe268556`；`cfw.ri7er.cn` 的 CNAME 指向 `a586e2c7-2859-466f-bd01-67ddfe268556.cfargotunnel.com`。

## 电路实验板（Circuit Lab）

- 在线：<https://cfw.ri7er.cn/circuit/index.html>（也可访问 `/circuit/`）；旧地址 `https://cfw-sim.ri7er.cn/circuit/index.html` 会自动跳转到新地址。
- 与知识库整合：首页「互动实验」卡片和顶栏「电路实验板」入口；统一顶栏支持 **A 纸感 / B 卡片 / C 夜读** 三套风格切换，与主站共用 `localStorage`（`cfw_style`）和 URL `?style=a|b|c`，顶栏可返回知识库；模拟页自带的旧 5 套配色已替换为主站三风格。
- 源码：`circuit/index.html`（单文件自包含的确定性离散事件模拟器，内核与 UI 仍在一个文件）；说明与自测见 `circuit/README.md`；`build.mjs` 构建时复制到 `public/circuit/index.html`。
- 主要能力：4 个预置实验、单步 / 播放 / 回退重放、capture / repeating / burst、三色数据流（metadata / buffer / callback）、乱序返回、FMQ 回退、故障注入、disconnect 收尾与探针读数。

## 内容与知识库

- **13 节课**：`content/lessons/00.md`、`01.md`、`02.md`、`02b.md`、`02c.md`、`03.md`、`04.md`、`05.md`、`06.md`、`07.md`、`08.md`、`09.md`、`10.md`
  - 对应课次：00、01、02A、02B、02C、03、04、05、06、07、08、09、10。
- **46 个术语**：`content/glossary.json`。正文中行内代码命中别名会自动挂 `data-term` 链接，点击弹术语卡，可进独立术语页；每课末尾还有「本课关键词」区域。
- **54 道章节测试**：`content/quizzes.json`。每课 4 题，第 8 课 6 题；覆盖本章核心、易错点与之前提问过的知识点；选项每次打乱。
- **课程元数据**：`content/meta.json`（标题、导读、时长、范围、阶段）。
- **原始知识库（已整合进本目录）**：`knowledge/`
  - `knowledge/request-flow-kb.md`：完整 Camera Framework 请求链路知识库（源文件同步自 `~/Documents/notes/camera-framework/`）
  - `knowledge/lesson-00.md` … `lesson-10.md`：原始课程卡片（06 / 07 为站点新增，无单独的原始卡片，内容在 `content/lessons/`）
  - `knowledge/README.md`：原学习目录说明
- **AI 索引（构建产物，纳入版本库）**：
  - `data/ai-context.json`：13 课正文 + 46 术语，供后端拼提示词
  - `data/retrieval-index.json`：129 个检索 chunk（83 个课程 chunk + 46 个术语 chunk），供轻量检索

技术基线（课程与 AI 共用）：AIDL 接口、metadata FMQ（失败回退内联）、HAL-managed buffer（`requestStreamBuffers` 要 buffer，`bufferId` 归还）；代码基线 `aosp-frameworks-av` 分支 `android-17.0.0_r2`。

## 功能

- **三种风格**：A 纸感文档 / B 卡片工作台 / C 夜读双栏，首页、课程页、术语页全部适配；风格存 `localStorage` 并同步到 URL 的 `?style=`。
- **术语**：弹窗（定义、要点、相关术语、查看完整词条、问 AI）+ 独立词条页。
- **AI 助教（OpenCode Go API）**：
  - 入口：划词问 AI、术语弹窗/术语页问 AI、测验结果页错题复盘；首次使用或会话过期时在 AI 抽屉内输入访问口令；
  - 模型：`deepseek-v4.1-flash`（`OPENCODE_GO_BASE_URL=https://opencode.ai/zen/go/v1`，默认关闭 thinking 以降低延迟）；
  - 轻量检索：按用户问题 + 选中文字/术语/错题检索全部课程片段与术语（英文词 + 中文 bigram BM25），每次取 Top 5 连同当前课正文一起注入提示词；回答下方展示「参考来源」可跳回对应课/小节/术语；
  - 仍然只有**一次模型调用**，不是 agent、不读源码、不联网；
  - 流式：后端转发 SSE，前端逐字显示；错误会显示友好提示；会话过期时提示口令并自动重试；
  - 对话保留：点击阴影/关闭按钮/Esc 收起 AI 抽屉后，再次打开（右下角「AI 助教」或重新选词提问）会保留上次对话与来源；选择新内容提问会继续追加在同一对话线程里；长对话请求会自动只带最近 16 条且在长度预算内的消息。
- **AI 调用保护**：后端按 `CF-Connecting-IP` 限流（默认 20 次/分钟）、每日总量上限（默认 200 次）、并发上限（默认 2）、单请求 60 秒超时、请求体 48KB 上限、消息总长限制；密钥只在后端。
- **章节测试**：单选 + 判断，选项每次打乱、即时判定与解析；结束后有分项得分、错题回顾、「再测一次」。
- **学习记录**：`localStorage` 记录每课是否已读、最近测试成绩、上次打开的课；首页显示进度与「继续学习」。
- **移动端**：所有页面响应式；术语弹窗在手机上是底部抽屉；AI 抽屉、口令面板和测验弹窗占满全屏；无横向溢出。

## 架构

```
浏览器（原生 HTML/CSS/JS，无框架、无打包）
   │ HTTPS（经 Cloudflare Tunnel：cfw.ri7er.cn）
   ▼
cloudflared（camera-framework-tunnel.service，出站连接 Cloudflare）
   │ http://127.0.0.1:8899
   ▼
server.js（Node 24，内置 http，无 npm 依赖；只绑 loopback）
   ├── 公开静态区            public/ 首页、13 课、46 术语页、assets
   ├── 公开 API              GET /api/health、POST /api/auth/login、GET /api/auth/session、POST /api/auth/logout
   ├── AI 鉴权              POST /api/ai/chat 校验会话 Cookie；未登录 401 authRequired
   ├── data/ai-context.json / data/retrieval-index.json  → 提示词与轻量检索
   └── POST /api/ai/chat    → OpenCode Go API（OpenAI 兼容，SSE）
                              经本机 Clash 7897（NODE_USE_ENV_PROXY + --use-env-proxy）
```

- OpenCode Go key 只在后端；前端拿不到。出站访问走本机 Clash 代理 `127.0.0.1:7897`。
- 后端按 Cloudflare 传入的 `CF-Connecting-IP` 做 AI 限流（本地直连回退到 socket IP）；不再使用可伪造的 `X-Forwarded-For` 首段。

## 目录

```
~/code/camera-framework-wiki/
├── server.js                 # 静态服务 + AI 口令登录 + /api/health + /api/ai/chat（OpenCode Go + 检索 + SSE）
├── build.mjs                 # 构建：markdown 渲染 → 静态页 + data/ai-context.json + data/retrieval-index.json
├── package.json              # npm run build / start / check
├── scripts/
│   ├── render_lessons.py     # markdown-it-py 渲染 + 术语自动链接
│   └── hash-passcode.mjs     # 生成 WIKI_AUTH_PASSCODES 条目（从 stdin 读口令）
├── circuit/                  # 电路实验板单页源码（index.html）与说明（README.md）
├── knowledge/                # 原始知识库与课程卡片（request-flow-kb.md、lesson-*.md、README.md）
├── content/
│   ├── meta.json             # 13 课元数据
│   ├── lessons/*.md          # 课程 Markdown 源
│   ├── glossary.json         # 46 个术语
│   ├── quizzes.json          # 54 道题
│   └── rendered-lessons.json # 构建生成
├── assets/
│   ├── styles.css            # 三风格 tokens + 站点样式（含 AI 来源、口令面板）
│   ├── common.js             # 风格切换、localStorage、进度、toast
│   ├── lesson.js             # 术语弹窗、划词 AI、口令登录、来源展示、章节测试、进度
│   ├── home.js               # 首页继续学习与卡片状态
│   └── favicon.svg
├── public/                   # 构建产物（由 build.mjs 生成，勿手改；随仓库提交便于直接运行）
├── deploy/                   # systemd 单元副本
└── data/
    ├── ai-context.json       # 课程全文 + 术语，供提示词注入（提交）
    ├── retrieval-index.json  # 129 个检索 chunk（提交）
    ├── server.log            # 服务日志（忽略）
    └── tunnel.log            # tunnel 日志（忽略）
```

## 构建与运行

依赖：Node 24（已装）、Python 3 + `markdown-it-py`（系统已装）。

```bash
cd ~/code/camera-framework-wiki
npm run build      # 渲染 markdown、生成 public/、ai-context.json、retrieval-index.json
npm run check      # 语法检查
```

- 构建默认生成 AI 入口；临时隐藏前端 AI 入口（同时应把后端 `AI_ENABLED=0`）用 `CFW_AI_ENABLED=0 node build.mjs`。
- 构建会同时把 `circuit/index.html` 复制到 `public/circuit/index.html`；改模拟器源码后直接 `npm run build` 即可。

本地开发（不经过 tunnel，直接用 env 文件读配置）：

```bash
cd ~/code/camera-framework-wiki
AI_ENABLED=1 PORT=8900 HOST=127.0.0.1 \
NODE_USE_ENV_PROXY=1 HTTPS_PROXY=http://127.0.0.1:7897 HTTP_PROXY=http://127.0.0.1:7897 \
node --use-env-proxy server.js
```

- 访问 `http://127.0.0.1:8900/` 应直接打开课程；点击 AI 才会要求口令。
- 本地 HTTP Cookie 不带 `Secure`；公网 `https://cfw.ri7er.cn/` 自动带 `Secure`。
- 如果 AI 请求失败，先确认 `clash status` 正常、服务用了 `--use-env-proxy`，再看 `data/server.log` 的 `[ai-error]` / `[ai]` 行。

### systemd 用户服务

```ini
# ~/.config/systemd/user/camera-framework-wiki.service（副本在 deploy/）
[Unit]
Description=Camera Framework 互动知识库（AI 口令登录 + 真实 AI 助教）
After=network-online.target verge-mihomo.service
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=/home/ri7er/code/camera-framework-wiki
EnvironmentFile=%h/.config/secrets/project-camera-framework-site.env
Environment=AI_ENABLED=1
Environment=PORT=8899
Environment=HOST=127.0.0.1
Environment=NODE_USE_ENV_PROXY=1
Environment=HTTPS_PROXY=http://127.0.0.1:7897
Environment=HTTP_PROXY=http://127.0.0.1:7897
Environment=NO_PROXY=localhost,127.0.0.1,::1,100.64.0.0/10
ExecStart=/usr/bin/node --use-env-proxy /home/ri7er/code/camera-framework-wiki/server.js
Restart=always
RestartSec=3
StandardOutput=append:/home/ri7er/code/camera-framework-wiki/data/server.log
StandardError=append:/home/ri7er/code/camera-framework-wiki/data/server.log

[Install]
WantedBy=default.target
```

`~/.config/secrets/project-camera-framework-site.env`（600）字段：

```ini
OPENCODE_GO_API_KEY=...                  # 与 agent.env 同步的 OpenCode Go key
OPENCODE_GO_BASE_URL=https://opencode.ai/zen/go/v1
OPENCODE_GO_MODEL=deepseek-v4.1-flash
WIKI_SESSION_SECRET=...                  # 至少 32 字符随机串；换它会踢掉所有 AI 登录会话
WIKI_SESSION_TTL_HOURS=168
WIKI_AUTH_PASSCODES=owner:<saltHex>:<hashHex>   # 多个条目用 ; 分隔
AI_REQUESTS_PER_MIN=20
AI_DAILY_LIMIT=200
AI_MAX_CONCURRENT=2
AI_TIMEOUT_MS=60000
```

改静态内容后重新 `npm run build`；改 `server.js`、env 或 unit 后：
`systemctl --user daemon-reload && systemctl --user restart camera-framework-wiki`。

Tunnel 单元（`~/.config/systemd/user/camera-framework-tunnel.service`，副本在 `deploy/`）：

```ini
[Unit]
Description=Camera Framework 知识库 Cloudflare Tunnel
After=network-online.target camera-framework-wiki.service
Wants=network-online.target

[Service]
Type=simple
EnvironmentFile=%h/.config/secrets/project-camera-framework-tunnel.env
ExecStart=/usr/local/bin/cloudflared tunnel --no-autoupdate run
Restart=always
RestartSec=5
StandardOutput=append:/home/ri7er/code/camera-framework-wiki/data/tunnel.log
StandardError=append:/home/ri7er/code/camera-framework-wiki/data/tunnel.log

[Install]
WantedBy=default.target
```

- 该隧道是 Cloudflare 侧远程管理（`config_src: cloudflare`），ingress 为 `cfw.ri7er.cn → http://127.0.0.1:8899`，catch-all 404；改 ingress 用 Cloudflare API/控制台，不需要改本机文件。
- 回滚公网入口：`systemctl --user disable --now camera-framework-tunnel` 并删除 Cloudflare `cfw.ri7er.cn` CNAME；本机服务仍只监听 loopback。

## 内容维护

- 改课程正文：改 `content/lessons/xx.md`，然后 `npm run build`。小节按 `## ` 自动切片编号为 `s1…sN`，检索索引与术语页整体重建。
- 改原始知识库：直接编辑 `knowledge/request-flow-kb.md` 或原始卡片；`content/lessons/` 是站点渲染源，两者按需同步。
- 加术语：在 `content/glossary.json` 的 `terms` 加对象、在 `order` 加 id；`aliases` 用于行内代码自动挂链，`lessonId` + `section` 用于词条页回链课程；同时会自动进入检索索引。
- 加/改题：改 `content/quizzes.json`，每题 `type: single|judge`、`tag: core|prior|trap`、`priorQuote` 仅 prior 用、`answer` 是在 `options` 原始数组里的索引（前端展示时会打乱）。
- 改首页/页面结构：改 `build.mjs` 里的模板函数。
- 检索逻辑：`server.js` 的 `tokenizeRetrieval` / `retrieveChunks`；索引来源是 `build.mjs` 输出的 `data/retrieval-index.json`。

## 已知边界

- 账号是「共享口令」模式：`WIKI_AUTH_PASSCODES` 里每个条目只是一个口令，不区分个人账号；改口令只阻止新登录，已签发 Cookie 仍有效到过期；要立即让所有 AI 会话失效，改 `WIKI_SESSION_SECRET` 并重启。
- 静态页完全公开（无登录）；只有 AI 接口与会话相关接口受口令保护。
- 登录失败限速、AI 限流/每日额度/并发都是内存态，服务重启后清零，不依赖外部存储。
- 轻量检索是 BM25 关键词/中文 bigram 检索，不是向量语义检索；能覆盖大部分课程问答，但不会读 AOSP 源码，也不会联网检索；遇到源码级细节需要后续再加只读查源码模式。
- OpenCode Go 订阅额度与日常 OpenCode/Hermes 共用，且官方定位为 coding agent 流量、会做滥用监控；当前仅适合个人/少量登录用户低频使用，不要匿名公开。
- AI 回答由模型生成，可能仍有错误；页面下方自动附课程来源，最终以课程正文与源码为准。
- 进度与成绩存在浏览器 `localStorage`，不跨设备同步。
- 术语自动链接每个术语每节最多一次；代码块里的符号不挂链。

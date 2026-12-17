# CFW 电路实验板（方案 A）

Camera Framework 请求链路的**确定性离散事件模拟器**，做成一块「学校电路实验板」的样子：
板上摆着 CFW 的各个元件，青 / 绿 / 橙三色导线分别代表 **metadata / buffer / callback** 三条流；
当前步骤执行的模块会强高亮（带「当前运行」角标），本步有数据流动的导线会整条点亮、显示行进方向箭头，并在导线上贴出**载荷 + 从哪到哪**的标签（如 `↓ requestStreamBuffers 🔔` / `HAL → BufferRecords`）。
账本台上每帧一张带三盏灯的卡片。

- 单文件自包含：`index.html`（inline CSS + JS + 内联 SVG，无外部资源 / CDN / 字体 / 图片，中文界面）
- 布局：`1720 × 1040` 宽幅电路板（页面最大宽度 1780）——HAL 独占右上空域，三路返回线（metadata / buffer / callback）走右侧宽走廊的独立通道，HAL ↔ BufferRecords 的按铃用两条并行竖线（去程 `bell` 向下 / 回程 `bell_ret` 向上），FP / Surface 放到底部；导线说明框使用 12px 主文字 / 9.5px 副文字的大号标签
- 回看：**`|◀ 上一步`** 按钮 + `←` 键可回看任意历史步骤；每步保存完整快照（含事件队列、日志、在途账本与设备状态），回退后可再次前进重放；用户点击的 cleanup 收尾也会并回当前步快照，回退再前进可重放收尾
- 主题：已接入主站 `https://cfw.ri7er.cn/`，顶栏统一切换 **A 纸感文档 / B 卡片工作台 / C 夜读双栏** 三套风格；样式通过 `html[data-style="a|b|c"]` CSS 变量切换，整页、板面、卡片、导线、标签、日志和 SVG 箭头跟随变化；与主站共用 `localStorage`（`cfw_style`）和 URL `?style=a|b|c`，顶栏可返回知识库
- 技术基线：**AIDL HAL · metadata 走 FMQ（写不下回退 binder 内联）· 仅 HAL-managed output buffer**（HAL 按铃 `requestStreamBuffers` 要 buffer，结果用 `bufferId` 归还）
- 范围边界：不展开 open/close / configure、不模拟 HAL 驱动内部、不做 framework-managed buffer

## 文件

| 文件 | 说明 |
|---|---|
| `index.html` | 全部内容：内核（`<script id="kernel">`）+ UI（`<script id="ui">`）+ 样式 |
| `README.md` | 本文件：设计思路、用法、事实依据、简化与自测 |

## 怎么打开

- 在线（推荐）：`https://cfw.ri7er.cn/circuit/index.html`（旧地址 `https://cfw-sim.ri7er.cn/circuit/index.html` 会自动跳转到这里）
- 本地：也可直接用桌面或手机浏览器打开 `index.html`（`file://` 可用，不需要构建或联网；顶栏返回链接在站点内才有效）

- 桌面：整块电路板一屏可见；账本台与探针并排，事件日志在下方。
- 手机：控制台、账本台、探针、日志纵向堆叠；电路板保持 1720 × 1040 宽，**在板内左右滑动**查看，页面本身不会横向溢出。

## 界面结构

0. **顶栏与风格切换**：统一顶栏包含 CFW 知识库品牌（返回主站）、互动实验面包屑、`A 纸感 / B 卡片 / C 夜读` 三套风格切换和「返回知识库」；点选立即生效并保存到 localStorage，与主站互相同步；SVG 导线箭头与脉冲颜色也随主题变量更新。
1. **实验预置**：4 个实验，点一下按对应开关组合重置模拟。
2. **实验开关台**：
   - 请求类型：`capture` 单帧 / `repeating` 多轮（2～5 轮可选）/ `burst` 一次提交 2 帧
   - HAL 返回顺序：正常（shutter→metadata→buffer）/ buffer 先到（buffer→shutter→metadata）/ metadata 先到（metadata→buffer→shutter 最后）
   - 故障注入（只作用于首帧）：无 / 漏发 `notify(SHUTTER)` / 漏还 output buffer / 漏发 result metadata / `notify(ERROR_DEVICE)`
   - metadata 传输：FMQ 正常 / FMQ 写满 → 回退 binder 内联
   - 传输控制：**页面底部悬浮控制条**（始终可见，不用滚回顶部）：**`|◀ 上一步`**（回看历史步骤，步 0 时禁用）、**单步执行**（核心）、**播放 / 暂停**、**重置**，左侧实时显示「第 N 步 · 当前运行模块」；控制台面板里保留 **disconnect 收尾 · flushInflightRequests()**（仅在账本有在途帧且队列已空或设备 ERROR 时可点）、播放速度（慢 / 标准 / 快）与队列步数信息；页面底部预留 118px 内边距避免悬浮条盖住最后内容
   - 回看无损：内核 `snapshot()` / `restore()` 保存每步完整状态（事件队列、seq、log、state）；回退时恢复该步并重放该步的导线标签与箭头，后续单步从恢复点继续。cleanup 是用户插入的事件，会把「已排入 cleanup」的当前步状态也更新进快照，回到该步再前进可重复观察收尾（与普通步骤同一套回看语义）
   - 改任意开关都会**重置模拟**并用新配置装载，结果条会说明当前状态（运行中 / 结束 / 卡住 / ERROR 态）
3. **电路板**（板上的元件都可点击）：
   - **进程 / 模块分区**：顶部标注 `APP 进程`、`CAMERA FRAMEWORK · cameraserver（CFW）` 与 `CAMERA HAL · AIDL / provider 进程`；HAL 卡片外有独立的金色虚线框 + 左侧竖向边界条 + 顶部 HAL zone 标签，明确分出 CFW 与 Camera HAL；所有跨区导线（`rt_hal` / `rt_bufslot` / 三路返回线 / 按铃去回程）都穿过这条边界，FMQ 与 BufferRecords 作为框架侧/共享传输标注在对应位置。
   - `APP · 电源/信号源` → `CameraDeviceClient` → `Camera3Device 队列` + `RequestThread` → `Camera HAL · AIDL`（带 🔔 requestStreamBuffers 铃铛）→ `InFlightRequest 账本`（迷你三灯卡）
   - `FMQ`（请求 / 结果 / App 结果三条队列的传输方式与回退指示）、`BufferRecords`（bufferId→handle 小表 + handle 池）、`FrameProcessorBase`、`Surface`
   - 导线：`submitRequestList`、`captureList/setStreamingRequestList`、出队、AIDL `processCaptureRequest`（settings）、`output buffer 空位`、🔔 `requestStreamBuffers` 去程 `bell` + 回程 `bell_ret`（双竖线）、`processCaptureResult`（metadata：青 / buffer：绿）、`notify(SHUTTER/ERROR)`（橙）、`mResultQueue`、`onResultAvailable`、App 回调、`returnBuffer → Surface::queueBuffer`
   - **当前运行模块高亮**：顶栏显示 `第 N 步 · 当前运行：<模块>`；主模块卡片有金色呼吸边 + `▶ 当前运行` 角标，本步相关的其他模块用次级亮边（`related`）。
   - **导线上的显式数据流**：本步有信号的导线整条点亮（`flowing`）、叠加行进虚线和带方向的箭头脉冲；同时在**导线旁的空位**贴出两行数据流标签——第一行是箭头 + 载荷（如 `FMQ settings`、`bufferId=1 · h1`、`onCaptureStarted`），第二行是 `从哪个模块 → 到哪个模块`（如 `HAL → BufferRecords`、`Client → App`）。标签支持按实际宽度向左 / 向右贴边排布（`WIRE_TAG_POS.place = 'left' | 'right'`），不压在导线或卡片上；标签在下一步前保留，方便停住查看。HAL 按铃是同一次同步调用：去程向下（`bell`，`requestStreamBuffers()`）与回程向上（`bell_ret`，返回 `StreamBuffer{bufferId, handle}`）现在画成两条并行竖线，箭头先向下再向上，不再在一条线上迎面穿过；两个标签排在线束右侧。
   - 静态彩色箭头标明每条导线的固定方向；点击任意导线仍可看完整探针说明与最近一次信号。
4. **账本台（InFlightRequest / mInFlightMap）**：
   - 编号速查条：`requestId` / `frameNumber` / `burstId` / `bufferId→handle` 均可点击探针
   - **在途卡片**：每帧一张卡，三盏灯 `metadata` / `shutter` / `output buffer`。乱序到达时逐盏点亮；显示传输方式（FMQ / binder 内联）、到达步数、`bufferId→handle`、`pendingMetadata` / `pendingOutputBuffers(n)`、`已放行 → 待 Surface::queueBuffer`、`mResultQueue 排队` 等暂存标记；底部写「还差什么」；ERROR 冻结帧显示红色错误条
   - **已销账 / 已收尾**：三灯齐销账的帧显示「结果→App ✓」「buffer→Surface ✓」；disconnect 收尾的帧显示 `ERROR / timestamp 0 归还（cancelBuffer）`
5. **探针读数**：点击任意**导线 / 元件 / 编号 token**（板上、账本卡、日志 chips、探针内跳转 chips 都可以），显示实时读数：
   - 导线：所属流、方向、最近一次经过的信号与步数、相关实时状态
   - 元件：计数器、队列内容、手持 buffer、账本帧状态、FMQ 传输记录等
   - 编号 token：payload、归属、关联帧、三灯状态、bufferId→handle 流转
6. **事件日志**：每步一条，标题 + 「这一步发生了什么、为什么」+ 可点击 token；自动滚到最新。日志顶部有配置摘要。

**快捷键**（焦点不在下拉框时）：空格 播放/暂停 · `→` 单步 · `←` 上一步 · `R` 重置。

## 预置的 4 个实验

| # | 实验 | 开关组合 | 看点 |
|---|---|---|---|
| 1 | 单帧 capture 全流程 | capture · 正常顺序 · 无故障 · FMQ 正常 | 13 步走完：App 提交 → Client 翻译 → 入队 → 出队分配 `frameNumber=0` → 只给空位 + 登记账本 → AIDL `processCaptureRequest` → HAL 按铃拿到 `bufferId=1/h1` → 三灯依次亮 → 结果经 `mResultQueue → FrameProcessorBase → CameraDeviceClient → onResultReceived`，buffer 经 `Surface::queueBuffer` |
| 2 | repeating 一单多帧 | repeating 3 轮 · 正常顺序 · 无故障 · FMQ 正常 | 同一模板 `requestId=0`、`burstId=0` 复用；每轮出队分配新的 `frameNumber=0,1,2`；`bufferId` 递增（`handle` 可复用）。33 步、3 帧全部销账 |
| 3 | 乱序返回的三灯账本 | repeating 2 轮 · buffer 先到（buffer→shutter→metadata）· FMQ 正常 | 每帧 buffer 灯先亮但只进 `pendingOutputBuffers`；shutter 到了才安排 `Surface::queueBuffer` 并触发 `onCaptureStarted`（若有 pendingMetadata 则同时送结果）；metadata 到达后三灯齐才 `removeInFlightRequestIfReadyLocked()` 销账 |
| 4 | 漏发 SHUTTER 卡账本 | capture · 正常顺序 · 漏发 `notify(SHUTTER)` · FMQ 正常 | 首帧 metadata、buffer 两灯亮，shutter 灯不亮：`pendingMetadata` + `pendingOutputBuffers(1)` 卡住，`Surface` 收帧为 0，结果不到 App。结果条提示卡住原因；可点「disconnect 收尾」观察 `flushInflightRequests()` 按 bufferId 找回 `h1` 并以 `ERROR / timestamp 0` 取消归还。也可把故障切到 `ERROR_DEVICE` 观察设备错误态 |

## 模拟了哪些事实（与知识库 / 课程基线对齐）

### 三套编号（外加 handle）

| 编号 | 谁分配（模拟中） | 关键点 |
|---|---|---|
| `requestId` | `CameraDeviceClient`（`mRequestIdCounter++`，从 0 开始） | App 的订单号；一次 `submitRequestList` 只分配一个，burst 多帧共用、repeating 模板各轮共用；写入 `ANDROID_REQUEST_ID`；结果里 `CaptureResultExtras` 同时带 `requestId` 与 `frameNumber` |
| `frameNumber` | `RequestThread` 出队时（`mFrameNumber++`，从 0 开始） | HAL 对账键 / `mInFlightMap` 的 key；AIDL `processCaptureRequest` 的每个 request 带它；HAL 的 `processCaptureResult` / `notify(SHUTTER/ERROR)` 按它找账本；`processCaptureRequest` 返回处理数量而不是 frameNumber |
| `burstId` | `convertMetadataListToRequestListLocked()`（按 list 顺序 0、1、…） | 区分同一个 `requestId` 下第几帧；repeating 每轮复用模板，`burstId` 恒为 0，靠新 `frameNumber` 区分 |
| `bufferId` | `BufferRecords`（从 1 开始，0 表示无 buffer 空位） | 只标识 HAL-managed buffer，不参与 metadata 对账；`requestStreamBuffers` 返回时登记 `bufferId→handle`，结果里 HAL 只回传 `bufferId`，框架据此找回 handle |

### 三条流与主流程

`App 提交（settings + Surface）→ CameraDeviceClient（Surface→{streamId=0, surfaceId=0}、SurfaceMap、OUTPUT_STREAMS=[0]、REQUEST_ID）→ Camera3Device 队列（mRequestQueue / mRepeatingRequests）→ RequestThread（出队分配 frameNumber；prepareHalRequests 排序/过滤/只填空位；registerInFlight；AIDL processCaptureRequest）→ HAL → 回调（processCaptureResult / notify(SHUTTER / ERROR_DEVICE) / requestStreamBuffers）→ InFlightRequest 账本按 frameNumber 对账 → 结果经 mResultQueue → FrameProcessorBase → CameraDeviceClient::onResultAvailable()（结果元数据写 mResultMetadataQueue）→ App onResultReceived；buffer 等 shutter 到后 returnBuffer() → Surface::queueBuffer()`

- **repeating**：不是 HAL 自己循环——`mRepeatingRequests` 存模板，RequestThread 每轮队列空时重取模板并分配新 `frameNumber`，账本为每帧存独立副本（模拟到配置轮数即停，并注明真实 CFW 会持续到 `clearRepeatingRequests`）。
- **burst**：一个 `requestId` 对应多个 `frameNumber`，`burstId` 依次 0、1。
- **FMQ**：请求 settings 优先写请求 FMQ（binder 只带 `fmqSettingsSize`）；结果 metadata 走结果 FMQ（`fmqResultSize>0`）；App 结果写 `mResultMetadataQueue`。开关切到「写满」时三处都回退成 binder 内联 / 内联 `CameraMetadataNative`（size=0），日志与探针明确标出。
- **HAL-managed buffer**：
  - 请求里 `output_buffers[0]` 只给空位：`streamId=0, buffer=null, bufferId=0`；
  - HAL 按铃 `requestStreamBuffers(BufferRequest{streamId=0, numBuffersRequested=1})`：框架做状态机 / 数量上限（`max_buffers=4`）检查，从 BufferQueue dequeue 一个空 handle（`h1..h4`），`BufferRecords` 分配 `bufferId` 并登记，返回 `StreamBuffer{bufferId, handle, acquireFence}`；buffer **不绑定某一帧**；
  - HAL 结果里只带 `bufferId`，`AidlCamera3Device` 用 `BufferRecords::popInflightRequestBuffer(bufferId)` 找回 handle；`numBuffersLeft--`；
  - `pendingOutputBuffers` / `pendingMetadata` 先暂存，shutter 是同步点：shutter 到后 App 收 `onCaptureStarted`，缓存的 metadata `sendCaptureResult()`，缓存的 buffer 才放行到 Surface；先于 shutter 到的 buffer 不会 `queueBuffer`；
  - `returnStreamBuffers` / `bufferId` 归还"没用掉的 buffer"未单独建事件（见简化说明）。
- **账本完成条件**：`numBuffersLeft == 0 && haveResultMetadata && shutterTimestamp != 0`（对应 `removeInFlightRequestIfReadyLocked`）；三盏灯齐即从在途账本销账，随后/并行的结果投递与 `queueBuffer` 在已销账区继续打勾。metadata 结果可能在 buffer 归还前就送到 App（两条独立流，均以 shutter 为放行前提）。
- **故障**：
  - 漏发 SHUTTER / 漏还 buffer / 漏发 metadata：只漏首帧对应回调，其余帧照常完成；首帧卡在账本，结果条解释缺哪一项；
  - `ERROR_DEVICE`：HAL 按铃拿到 buffer 后发 `notify(ERROR_DEVICE)`；模拟 `Camera3Device::notifyError()` 的 `ERROR_CAMERA_DEVICE` 分支 → 设备进入 `ERROR` 态、App 收 `onDeviceError(ERROR_DEVICE)`、RequestThread 停止调度（未登记的出队帧回滚，未来事件作废），在途账本冻结、HAL 手里的 buffer 保留；
  - **disconnect 收尾**按钮对应 `HAL close()` 之后的 `flushInflightRequests()`（不是普通 `flush()`）：先把账本缓存 buffer 还回，再按 `bufferId` / `(frameNumber, streamId)` 从 `BufferRecords` 找回未归还 handle（含 HAL 仍手持的），以 `ERROR / timestamp 0` 调 `cancelBuffer` 归还（不当作有效帧、不 `queueBuffer`），并清空在途账本。日志里注明「普通 flush() 不调用 flushInflightRequests()，它只清请求队列并调 HAL flush()」。

### 探针里能看到的关键 payload

- `requestId` / `frameNumber` / `burstId` / `bufferId` / `handle` 的分配者、归属、当前状态、关联帧；
- 导线的最近一次信号（如 `FMQ settings`、`binder 内联 settings`、`bufferId=1 → h1`、`notify SHUTTER`、`onResultReceived · FMQ`）；
- 每帧三灯的到达步数与来源（FMQ / binder 内联 / bufferId→handle / ts）；
- `FMQ` 三条队列的最近传输方式；`BufferRecords` 映射与 handle 池状态；HAL 手持 / 已归还 / 按铃次数；账本 `numBuffersLeft`、pending 缓存、销账步数、错误与收尾信息。

## 简化与未覆盖部分

1. **确定性内核**：固定事件队列（按 `(tick, seq)` 取出），无随机数；UI 的播放只是按固定间隔调用 `step()`，不参与状态推进。相同配置 + 固定事件顺序 → 相同的日志、账本与结果。tick 是模拟时间步，不是真实毫秒；`shutter timestamp` 是合成值（`100000000 + frameNumber × 33333333 ns`）。
2. **单输出流 / 单 client**：只建模 `streamId=0`（`surfaceId=0`，Surface S0）一条 HAL-managed 输出流；无输入流、无 shared session、无 multi-surface / splitter、无 offline / HFR / reprocess / ZSL、无 partial result / physical metadata / 动态 range profile 等。
3. **open / configure 不模拟**：仿真从「已经 configure 完成、`deviceState=CONFIGURED`」开始，第一次提交进入 `ACTIVE`；所有校验（权限、stream 合法性等）均视为通过，只突出 `Surface→streamId/surfaceId` 翻译与 requestId 分配。
4. **HAL 内部不模拟**：HAL 收到请求后总是按配置顺序返回三样回调，且只对首帧注入故障；buffer 的像素内容 / ISP / sensor / fence 真实语义都没有。onCaptureStarted / onResultReceived 的结构做了简化，只保留关键字段。
5. **buffer 池与释放**：`max_buffers` 简化为 4 个 handle（`h1..h4`）；`Surface::queueBuffer()` 后假设消费者立即释放，handle 立刻回空闲池，所以后续帧可能复用同一个 handle（`bufferId` 仍单调递增，可在探针里看到 `bufferId=3→h1` 这类复用）。真实 BufferQueue 要等消费者 release；`releaseFence` / `acquireFence` 仅作为字段提及。`returnStreamBuffers()`（HAL 要到但没用于某帧的 buffer）未单独模拟。
6. **repeating / burst 轮数有限**：repeating 到配置轮数（2～5）即停并注明真实行为是持续循环；burst 固定 2 帧。`settings == nullptr`（沿用上次 settings 的优化）没有单独事件，只在 `prepareHalRequests` 说明里折叠提及。
7. **ERROR_DEVICE 简化**：真实代码 `notifyError(ERROR_DEVICE)` 主要走 `SET_ERR` 通知 App / 设备进入错误态，后续由 CameraService 的 teardown 流程处理。模拟里直接进入 ERROR 态、作废未执行事件、回滚未登记帧、冻结已登记在途帧，不自动清账本；把 `flushInflightRequests()` 简化成一个显式的「disconnect 收尾」按钮事件（可反复观察），也不模拟 `flush()` 的 HAL 调用。对卡住的丢回调场景同样可用该按钮收尾（语义上相当于强制 disconnect 兜底）。
8. **顺序检查不模拟**：真实框架对 result/shutter frameNumber 有 `mNextResultFrameNumber` 等顺序检查（回退会报 `CAMERA_HAL_CALLBACK_ERROR`）；本模拟的回调调度保持帧间顺序递增，但未实现这些检查与报错。
9. **FMQ 容量是开关而非字节计算**：用「FMQ 正常 / 写满回退」开关同时控制请求 / 结果 / App 结果三处传输，不计算真实 `camera_metadata_t` 大小与队列容量；FMQ / binder 线只画一条带标签的脉冲。
10. **ERROR_CAMERA_REQUEST / ERROR_CAMERA_RESULT / ERROR_CAMERA_BUFFER**（请求级失败、`skipResultMetadata`、`ERROR_BUF_*` 策略）未建独立控制项；仅在文案/规则里保留完成条件与 `skipResultMetadata` 概念提示。

## 代码结构（内核与 UI 分离）

- `<script id="kernel">`：纯 JS，不引用 DOM。导出 `window.CFWSim = { createSim, normalizeConfig, PRESETS, DEFAULT_CONFIG, REQUEST_TYPE_INFO, STREAM_INFO, ORDER_INFO, FAULT_INFO, WIRES, NODES }`。
  - `createSim(config)` 返回 `sim`：`step()`（返回 `{done, logEntry, visual, outcome, remaining}`）、`runAll()`、`pendingEvents()`、`activeCount()`、`canCleanup()`、`enqueueCleanup()`、`getProbe(target)`、`snapshot()` / `restore(snap)`，以及只读状态 `state` / `log` / `config`（getter）。
  - 内部：事件队列 `queue`（`sched(at, type, data)`）、事件处理器表 `handlers`（`APP_SUBMIT`、`CDC_TRANSLATE`、`QUEUE_ENQUEUE`、`RT_DEQUEUE`、`RT_PREPARE`、`AIDL_SUBMIT`、`HAL_RECV`、`HAL_REQ_BUFFER`、`HAL_SHUTTER`、`HAL_RESULT_METADATA`、`HAL_RESULT_BUFFER`、`SURFACE_QUEUE`、`FP_PROCESS`、`HAL_ERROR`、`DISCONNECT_CLEANUP`）、状态 `state`、探针函数、`updateOutcome()`。
  - `visual` 仅是给 UI 的脉冲/闪烁/铃声提示，不影响状态机与后续事件顺序。
- `<script id="ui">`：只读 `sim.state` / `sim.log` 渲染 DOM、生成 SVG 导线与脉冲动画、绑定交互；不包含任何模拟规则。重置 = 用当前配置重新 `createSim()`。

## 自测记录

所有临时测试脚本放在 `/tmp/opencode`，未留在交付目录。

1. **语法检查**：提取 `index.html` 的两个 `<script>` 块，`node --check` 均通过。
2. **内核 Node 测试**（提取 `#kernel` 用 `require` 运行，全部通过）：
   - 单帧 capture：requestId=0、frameNumber=0、burstId=0，bufferId=1→h1；三灯全亮且 `settledAtStep` 等于最后一盏灯到达步数；结果经 FMQ 到 App；`Surface::queueBuffer` 收到 1 帧；handle 全部回池；共 13 步，outcome=complete。
   - repeating 3 轮：requestId 全为 0、frameNumber=[0,1,2]、轮次 1/2/3；bufferId=[1,2,3]；3 帧全部销账，request.frames=[0,1,2]，共 33 步。
   - 乱序（buffer 先到 / metadata 先到）：每帧 buffer 到达早于 shutter 早于 metadata；`bufferQueuedStep > shutterStep`，`settledAtStep == metadataStep`（buffer 先到）/ `shutterStep`（metadata 先到）。
   - 故障：dropShutter 时首帧 phase=inflight、metadata/buffer 亮、shutter 灭、pendingOutputBuffers=1、pendingMetadata=true、Surface 无帧、outcome=stuck；dropBuffer / dropMetadata 同理卡在对应缺失项；ERROR_DEVICE 进入 ERROR 态、`onDeviceError` 收到、HAL 手持 bufferId=1；重复触发 errorDevice 也仅保留 error-hold 帧；收尾后统一 `flushed`、`surface.canceled` 记录 `status=ERROR, timestamp=0`、handle 回池、device=DISCONNECTED。
   - FMQ 写满：请求 / 结果 / App 结果 transport 均为 `BINDER_INLINE`，日志含「binder 内联」。
   - burst 2 帧：requestId=[0,0]、frameNumber=[0,1]、burstId=[0,1]，两帧均销账。
   - 确定性：相同配置跑两遍，日志标题/解释/步数与最终 frames、surface 完全一致。
   - 组合压力：3 种请求类型 × 3 种返回顺序 × 5 种故障 × 2 种 FMQ 开关 = 90 组全部无异常、队列排空、最多 33 步；每组所有导线 / 元件探针均返回有效结果；逐事件单步走完 repeating 时每步日志都有 title + explain，所有存在 token 的探针有效。
3. **无头 Chrome（CDP）页面自测**：加载页面 → 单步 13 步完成实验一 → 点击导线 `bell` / 账本 token 探针 → 切换实验三单步 14 步检查 pending 标签与三灯 → 实验四卡住并点「disconnect 收尾」→ 切 `ERROR_DEVICE` 再收尾 → 实验二播放 / 暂停 / 继续到 3 帧结束 → 切 FMQ 写满检查重置与回退显示 → 390px 移动端宽度检查无页面横向溢出（`scrollWidth == 390`）、电路板可横向滚动；全程 **0 条 JS 异常 / console error**，并人工查看桌面与移动端截图确认排版。
4. **2026-12-17 改版自测（布局 + 当前模块高亮 + 导线数据流标签）**：
   - 内核未改，仅 UI / CSS / 坐标；语法检查通过，内核 Node 测试沿用全部通过。
   - CDP 逐步（1600×1200）核对单帧 capture 第 1～13 步：每一步 `currentModule` 与 `.chip.current` 对应主模块、`.chip.related` 对应相关模块；`flowing` 导线与 `flow-tag` 标签一一对应。抽查：第 1 步 `→ submitRequestList | App → Client`；第 8 步 bell 同屏两个标签 `↓ requestStreamBuffers 🔔 | HAL → BufferRecords` 与 `↑ bufferId=1 · h1 | BufferRecords → HAL` 且 HAL 当前 / BufferRecords、Surface 相关；第 9 步 `notify SHUTTER` + `onCaptureStarted`；第 10～13 步 metadata → FrameProcessor → App → buffer 回 Surface 的标签均正确。
   - 验证 repeating 第 2 步长名字 `setStreamingRequestList` 在 100px 间隙内自动两行不压卡片内容；outOfOrder（buffer 先到）第 11 步 buffer 标签、stuck 卡住状态与 `disconnect 收尾` 两个标签（bell + ledger_surface）、ERROR_DEVICE 后收尾均正常；探针点击不受叠加层影响。
   - 390px 移动端 `documentElement.scrollWidth == 390` 无页面横向溢出，`.board-scroll` 内部可横向滚动（1361px）；全程 0 条 JS 异常 / console error。
5. **2026-12-17 追加改版（上一步 + 去重 output buffer 空位 + 宽屏大标签）**：
   - **上一步**：CDP 实测单帧 13 步完成后连按上一步回到 11 → 状态/日志/账本/三色流标签与该步一致（日志 11 条、当前模块 FrameProcessorBase）；前进重做第 12 步重新得到 buffer 标签；连续回退到步 0 后按钮禁用、再前进 2 步正常；`ArrowLeft` 键生效。
   - **cleanup 回看**：stuck 实验走到 10 步（卡住）→ 点 cleanup 到 11 步 → 上一步回 10 步时队列剩 1 个已排队的 cleanup 事件（outcome 变成运行中），再点单步重新执行收尾并回到 DISCONNECTED。
   - **重复空位修复**：`RT_PREPARE`（第 5 步）不再发 `rt_bufslot` 脉冲，只保留 RT / 账本高亮；`AIDL_SUBMIT`（第 6 步）的导线流为 `rt_hal`（FMQ settings）+ `rt_bufslot`（output buffer 空位）各一次；内核测试确认 step5 pulses=[]、step6 pulses 两条。原因：实际 CFW 只在 `prepareHalRequests()` 填一次空位、随 `processCaptureRequest` 一起交给 HAL，旧版在 prepare 步重复画了一次到 HAL 的导线。
   - **宽屏放大**：板面 `1720 × 1040`、页面 `max-width: 1780px`；flow-tag 12px/9.5px、框高约 42px；1920×1300 桌面实测整板一屏可见（`scrollW == innerW == 1920`），390px 手机页面无横向溢出、板内滚动 `sw=1721`。CDP 逐步核对单帧 1～13 步、repeating 长标签两行、outOfOrder、stuck、cleanup 与移动端，0 条 JS 异常 / console error。
   - （补：`bell` 已拆为 `bell` 去程 + `bell_ret` 回程两条并行线，见下方第 8 条。）
6. **2026-12-17 主站主题整合自测**：
   - 合并为 cfw.ri7er.cn 的 A / B / C 三套风格（纸感 / 卡片 / 夜读），统一顶栏 + 返回知识库入口；样式存 `cfw_style`（JSON 字符串）并与主站 URL `?style=` 双向同步；旧 5 套配色与 `cfw-circuit-theme` 移除。
   - CDP 实测：主站切 B → 进入 circuit 自动为 B；circuit 切 C → 返回主站自动为 C；`?style=a` 直达生效；三套风格 1440 宽无横向溢出，390/360 宽顶栏无溢出；单步 / 上一步 / 播放 / 预设切换和主题切换中重绘脉冲全部正常，0 条 JS 异常。
9. **2026-12-17 悬浮控制条 / 分界线 / 面板间距自测**：
   - 底部悬浮控制条（`.control-dock`）：1920×1200 下 fixed 底部居中（x=726,y=1129,w=468,h=53,bottom=18），含 `dockInfo`「第 N 步 · 当前模块」+ 上一步/单步/播放/重置；滚动到底部（scrollY=1205）后仍可见，点击 `#btnStep` 能从第 0 步推进到第 1 步；390×844 下贴底 10px、宽 370、4 个按钮各 84px 不溢出，滚动后点击单步正常。控制台保留 cleanup / 速度 / step-info。
   - 分区边界：`.zone-app`、`.zone-cfw`、`.zone-hal`（left=1122,width=362，含金色虚线框、左侧渐变竖条与 `CAMERA HAL · AIDL / provider 进程` 标签）；截图确认 APP / CFW / HAL 三层标签可见，HAL 虚线与 CFW 区清楚分开，标签未压到元件。
   - 面板间距：`.bench-grid` 与 `#logPanel` 实测间距 `gapLogPanel = 22px`（原为 0），账本台与事件日志不再贴边。
   - 回归所有既有页面测试（单步/回退/主题/移动端无横向溢出），0 条 JS 异常。
7. **2026-12-17 标签避让线条自测**：
   - 标签定位支持 `place: left/right + gap`：测量标签实际宽度后偏移到导线左侧 / 右侧；`output buffer 空位` 放到 RequestThread 下方与账本之间的空白带（x=950,y=352），`frame#0` 移到队列→RT 竖线左侧，`HAL → 账本` 三路标签统一放到线束右侧空白区，bell 两个标签放到 bell 线右侧，`mResultQueue / h1→Surface` 放到竖线右侧。
   - CDP 对单帧 1～13 步、repeating 第 2/4 步逐条采样每条 SVG 导线（每 3px 一点、标签内缩 3px）与全部 `.flow-tag` 矩形求交：**命中数全部为 0**；同时核对标签未压住卡片正文；全程 0 条 JS 异常。README 截图中可看到 `output buffer 空位`、`frame#0`、bell 往返标签均让开导线。
8. **2026-12-17 按铃去程 / 回程拆分**：
   - 把 `bell`（HAL → BufferRecords 的 `requestStreamBuffers()` 同步调用）拆成两条并行竖线：`bell` 向下（x=1280）与 `bell_ret` 向上（x=1320，返回值 `StreamBuffer{bufferId, handle}`），各自只有单向箭头，去程先走、回程延迟 300ms 后从下往上走，不再在同一条线上对向重叠。
   - WIRES / 探针 / 清理路径同步：`bell_ret` 有独立探针说明；`disconnect 收尾` 的「按 bufferId 找回 handle」脉冲走 `bell_ret`；标签固定在两线右侧（y=408 / 520）不遮线。CDP 采样导线与标签求交仍为 0，第 8 步两个标签为 `↓ requestStreamBuffers 🔔 | HAL → BufferRecords` 与 `↑ bufferId=1 · h1 | BufferRecords → HAL`，0 条 JS 异常。

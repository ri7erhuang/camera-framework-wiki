# 第 4 课：CaptureRequest 与请求队列

## 一句话

`CaptureRequest` 是 `Camera3Device` 内部的“请求对象”：

> 它把 metadata、输出流、输入流、resultExtras 打包在一起；
> 队列里放的是它的 `sp<CaptureRequest>`，repeating 会重复使用同一个对象。

## CaptureRequest 里有什么

| 字段 | 作用 |
|---|---|
| `mSettingsList` | 逻辑相机 + 物理相机的 metadata |
| `mOutputStreams` | 这次要用的输出流对象 |
| `mOutputSurfaces` | `streamId → [surfaceId...]` |
| `mInputStream` / `mInputBuffer` | reprocess 的输入流和输入 buffer |
| `mResultExtras` | `requestId` / `frameNumber` / `burstId` |
| `mBatchSize` | HFR 批大小，普通请求是 1 |
| `mRepeating` | 这个请求是不是 repeating |
| `mRequestTimeNs` | 请求创建/入队时间，repeating 每轮更新 |

## 两个队列

```cpp
RequestList mRequestQueue;       // 一次性请求队列
RequestList mRepeatingRequests;  // repeating 模板
```

- `queueRequestList()`：把请求追加到 `mRequestQueue`。
- `setRepeatingRequests()`：替换 `mRepeatingRequests`。
- `waitForNextRequestLocked()`：
  - 如果 `mRequestQueue` 空，就把 repeating 展开；
  - 第一项作为本次请求，其余插入 `mRequestQueue`；
  - 每取出一项，分配 `frameNumber = mFrameNumber++`。

## 关键：repeating 复用同一个对象

`mRepeatingRequests` 里存的是 `sp<CaptureRequest>`。循环时不会每轮新建对象，
而是重复使用同一个 `CaptureRequest`：

- `requestId` 不变；
- `mRequestTimeNs` 每轮更新；
- `mResultExtras.frameNumber` 每轮被新值覆盖；
- 但在途请求的 `InFlightRequest` 保存的是 `resultExtras` 的**副本**，
  所以旧帧的 frameNumber 不会被改掉。

## InFlightRequest 为什么保存副本

`registerInFlight()` 长这样：

```cpp
registerInFlight(frameNumber,
                 totalNumBuffers,
                 captureRequest->mResultExtras,  // 传值
                 ...);
```

`InFlightRequest` 的构造函数参数是 `CaptureResultExtras extras`（按值传递），
成员初始化是 `resultExtras(extras)`，所以存的是**提交那一刻的快照**。

时间线：

```
第 1 轮：
  CaptureRequest.mResultExtras.frameNumber = 100
  registerInFlight(...)
    → InFlightRequest#100.resultExtras.frameNumber = 100  （副本）

第 2 轮：
  CaptureRequest.mResultExtras.frameNumber = 101   // 同一个对象被改写
  InFlightRequest#100.resultExtras.frameNumber 仍然是 100
```

如果存的是指针/引用，会出什么问题？

- 下一轮 repeating 改写 `CaptureRequest::mResultExtras.frameNumber`，
  旧帧的账本也会跟着变；
- `processCaptureResult` 按 frameNumber 找到 `InFlightRequest` 后，
  里面的 `resultExtras` 可能已经是新帧的；
- App 回调里的 `requestId` / `frameNumber` / `burstId` 就会错；
- 旧帧可能被误判为“已完成”或“找不到”。

所以：

> `CaptureRequest` 是**模板**，可以重复使用；
> `InFlightRequest` 是**每帧的存档**，必须是独立副本。

注意：这里的“副本”主要说 `resultExtras`。`InFlightRequest` 还会按帧保存
`pendingMetadata`、`pendingOutputBuffers` 等；它不是把整个 `CaptureRequest` 深拷贝一份。

## CaptureResultExtras 里到底有什么

`CaptureResultExtras` 是框架内部的“对账信封”，注释明确说它**不发给 HAL**。
里面主要有：

| 字段 | 用途 |
|---|---|
| `requestId` | App 可见的请求编号，结果回 App 时要用 |
| `burstId` | burst 内第几帧 |
| `frameNumber` | 帧级主键，和 `InFlightRequest` 的 key 对齐 |
| `afTriggerId` / `precaptureTriggerId` | 触发器的编号，结果里要带回 |
| `partialResultCount` | 当前是第几次 partial result |
| `errorStreamId` | buffer 错误时，哪条流出错 |
| `errorPhysicalCameraId` | 哪个物理相机出错 |
| `lastCompletedRegular/Reprocess/ZslFrameNumber` | 给 App 的“已完成帧号”提示 |
| `hasReadoutTimestamp` / `readoutTimestamp` | readout 时间戳 |
| `multiResConcurrentReadersStart` | 多分辨率并发读信息 |

所以它不是只有 `frameNumber`，而是“这一帧是谁、属于哪个 burst、出错时是哪条流、
partial 到第几次、readout 时间是多少”的一整套索引。

## 为什么复制 resultExtras 就够

因为 `InFlightRequest` 不是只存 `resultExtras`，它还把每帧需要的状态单独存了：

- `numBuffersLeft`：还差几个 buffer
- `haveResultMetadata` / `shutterTimestamp`：metadata 和 shutter 到没到
- `pendingMetadata` / `collectedPartialResult`：先到的 metadata
- `pendingOutputBuffers`：先到的 buffer
- `hasInputBuffer` / `hasCallback`
- `stillCapture` / `zslCapture`
- `physicalCameraIds` / `outputSurfaces` / `transform`
- `minExpectedDuration` / `maxExpectedDuration`

而 `CaptureRequest` 里的大块东西不需要每帧复制：

- `mSettingsList`：已经序列化给 HAL 了，结果阶段不用再存一份；
- `mOutputStreams`：流对象是共享的，buffer 回来时按 stream 找即可；
- `mInputBuffer`：输入 buffer 只在请求阶段用，结果阶段有 input buffer 指针/记录。

所以复制 `resultExtras` 就够，是因为它刚好是“结果回传时用来对账的那一小包索引”；
其余每帧状态，`InFlightRequest` 已经单独存了。

## 非核心（先知道有这回事）

- `mPrevRequest`、trigger map、各种 `m*Updated` 标志用于优化/去重，后面用到再看。
- `mBatchSize` 只有在 HFR 下才会大于 1。
- `CaptureRequest` 是 `LightRefBase`，用 `sp` 管理生命周期。

## 小测（场景题）

RequestThread 从 `mRepeatingRequests` 取到同一个 `CaptureRequest`，连续跑了 3 帧。
下面哪句最准确？

- **A.** 3 帧共用同一个 `frameNumber`。
- **B.** 同一个 `CaptureRequest` 被重复使用，`requestId` 不变，但每帧出队时分配新的
  `frameNumber`；`InFlightRequest` 保存的是副本。
- **C.** 每次都会重新创建一个 `CameraDeviceClient`。

## 答案

**B。**

repeating 复用请求对象，但 frameNumber 是出队时逐帧分配的；在途账本保存副本，
所以不会互相覆盖。

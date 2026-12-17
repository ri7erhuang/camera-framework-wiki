# 第 2C 课：HFR 批处理

## HFR 是什么

HFR = High Frame Rate，高帧率视频，典型场景是 120fps / 240fps 慢动作。

普通 session 是“一帧一个 request”；HFR 是“一次把多帧打包成一批交给 HAL”，
目的是降低每帧的调度和 callback 开销。

## App 怎么操作

1. 用 `CameraDevice.createConstrainedHighSpeedCaptureSession(outputs, ...)`
   创建**受限高速会话**，不是普通 `createCaptureSession`。
2. 用 `TEMPLATE_RECORD` 创建 request，设置高帧率范围，例如
   `CONTROL_AE_TARGET_FPS_RANGE = (120, 120)`，并加上 preview / recorder 的 Surface。
3. 调 `session.createHighSpeedRequestList(request)` 生成一组请求。
4. 调 `session.setRepeatingBurst(list, callback, handler)` 开始循环。

App 不直接设置 batch size；batch size 由 HAL 能力和 FPS 配置决定。

## 核心

HFR 不是新的请求 API，而是 **constrained high speed session** 下的
一种提交方式：

- App 用 `CameraConstrainedHighSpeedCaptureSession`。
- 仍然走 `setRepeatingBurst` / `submitRequestList`。
- 区别是：框架一次向 HAL 提交**一批** request，而不是一帧一帧提交。

### batch size 从哪来

`Camera3Device` 发现当前是 constrained high speed 配置后：

- `convertMetadataListToRequestListLocked()` 调 `applyMaxBatchSizeLocked()`。
- 根据 HAL 的 `ANDROID_CONTROL_AVAILABLE_HIGH_SPEED_VIDEO_CONFIGURATIONS`
  和请求里的 `AE_TARGET_FPS_RANGE` 算出 `batchSize`。
- 把这个值写到 video stream 和 batch 内第一个 request 的 `mBatchSize`。

普通 session 的 `mBatchSize` 是 1；HFR 可能是 8 / 16 / 32，取决于 HAL。

### RequestThread 怎么处理 batch

1. `waitForNextRequestBatch()` 一次凑齐 `mBatchSize` 个 request。
2. `prepareHalRequests()` 为每个 request 取 buffer、登记 `InFlightRequest`。
3. `sendRequestsBatch()` 调 AIDL 的 `processCaptureRequest`，
   一次传入多个 `CaptureRequest`。
4. HAL 返回实际处理了多少个（`numRequests`）。

### 为什么 App 不会收到 8 次回调

`registerInFlight()` 时：

- batch 内**最后一个** request：`hasCallback = true`
- 前面的 request：`hasCallback = false`

所以：

- App 通常只收到 **1 次** `onCaptureStarted` / `onResultReceived`（batch 最后一帧）。
- 但 8 个 buffer 仍然都会回到 Surface 的消费者。
- 前面的 metadata 仍然会被框架处理，用于顺序检查/统计，只是不下发 App。

目的：减少 callback 压力，避免 HFR 下每秒几百次回调。

## 和 captureBurst 的区别

它们看起来都像“多帧”，但不在一个层面：

| | `captureBurst` | HFR |
|---|---|---|
| 层面 | App 的“连拍” | constrained session 的“高帧率批量提交” |
| Session | 普通 capture session | constrained high speed session |
| App 调用 | `captureBurst(list)` | `createHighSpeedRequestList()` + `setRepeatingBurst()` |
| 一次性/循环 | 一次性 | 通常循环 |
| 到 HAL | 一帧一个 `processCaptureRequest` | 一批一个 `processCaptureRequest` |
| App callback | 每帧都有 | 只有 batch 最后一帧 |
| 目的 | 连拍照片，每帧独立 | 高帧率视频，降低调度/callback 开销 |

一句话：

> **captureBurst 是“拍多张”；HFR 是“把多帧打包送进 HAL”。**

更准确地说：**HFR 的 App 入口就是 `setRepeatingBurst`**，它不是 `captureBurst`
的变种。区别在于：

- 普通 `setRepeatingBurst`：普通 session，batch size 1，每帧都回调。
- HFR：constrained high speed session，batch size N，一次提交多帧，只有最后一帧回调。

## 非核心（先知道有这回事）

- batch size 受 HAL 版本和 `batch_size_max` 限制。
- 如果凑不齐一个 batch，框架会把这一批按错误清理。
- HFR 只适用于 constrained high speed session，普通 session 不会这样批处理。

## 小测（场景题）

HFR batch 有 8 帧。App 最可能收到多少次 `onResultReceived`？

- **A.** 8 次，每帧一次。
- **B.** 1 次，只有 batch 最后一帧有 callback。
- **C.** 0 次，HFR 不回调。

## 答案

**B。**

前面的帧 `hasCallback=false`，metadata 不发给 App；但 8 个 buffer 仍然都会返回给消费者。

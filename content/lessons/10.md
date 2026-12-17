# 第 10 课：端到端总结与代码阅读路线

## 一条 request 的完整路径（AIDL + FMQ + HAL-managed）

```
App
 │  capture / burst / repeating / reprocess / ZSL / HFR
 ▼
CameraDeviceClient
 │  Surface → {streamId, surfaceId}
 │  + OUTPUT_STREAMS / INPUT_STREAMS / REQUEST_ID
 ▼
Camera3Device
 │  CaptureRequest
 │  queue / repeating
 │  出队时分配 frameNumber
 ▼
RequestThread
 │  trigger / override / mapper / sort
 │  HAL-managed：output buffer 只给空位
 │  registerInFlight()
 ▼
AIDL processCaptureRequest
 │  settings 写 request FMQ
 │  output buffer 是空位
 ▼
HAL
 │  requestStreamBuffers → 框架给 handle + bufferId
 │  填充图像
 ▼
processCaptureResult + notify(SHUTTER)
 │  result metadata 写 result FMQ
 │  buffer 带 bufferId 回来
 ▼
Camera3Device
 │  按 frameNumber 找 InFlightRequest
 │  按 bufferId 找 handle
 │  pendingMetadata / pendingOutputBuffers
 ▼
mResultQueue → FrameProcessorBase → CameraDeviceClient
 │  metadata FMQ → onResultReceived
 │  buffer → Surface::queueBuffer
 ▼
App
```

## 三套编号，各管一件事

| 编号 | 谁分配 | 标识什么 |
|---|---|---|
| `requestId` | `CameraDeviceClient` | App 的一次提交/请求 |
| `frameNumber` | `RequestThread` | 一帧在 HAL 流水线里的顺序 |
| `burstId` | `convertMetadataListToRequestListLocked` | burst 内第几帧 |
| `bufferId` | `BufferRecords` | 一个 HAL-managed buffer |

## 三个关键结论

1. **metadata 和 buffer 是两条流**
   - metadata 走 FMQ / 结果队列；
   - buffer 走 handle / bufferId / Surface；
   - 靠 `frameNumber` 对齐。

2. **HAL-managed buffer 是“按需”的**
   - 请求时只给空位；
   - HAL 用 `requestStreamBuffers` 要；
   - 结果用 `bufferId` 还；
   - disconnect 收尾的 `flushInflightRequests()` 也按 `bufferId` 找回并归还；普通 `flush()` 只清队列并调 HAL 的 `flush()`。

3. **`InFlightRequest` 是每帧账本**
   - 记录还差几个 buffer、metadata 到没到、shutter 到没到；
   - 三样齐了才销账；
   - repeating 复用 `CaptureRequest`，但账本保存的是每帧副本。

## 代码阅读路线

按这条线读，最省力：

1. `CameraDeviceClient::submitRequestList()`
2. `Camera3Device::convertMetadataListToRequestListLocked()`
3. `Camera3Device::RequestThread::prepareHalRequests()`
4. `InFlightRequest.h`
5. `AidlHalInterface::processBatchCaptureRequests()`
6. `AidlCamera3Device::requestStreamBuffers()`
7. `Camera3OutputUtils.cpp: processCaptureResult()`
8. `Camera3OutputUtils.cpp: notifyShutter()`
9. `FrameProcessorBase::processNewFrames()`
10. `CameraDeviceClient::onResultAvailable()`

## 可选专题

- FMQ 的读写细节、大小计算、回退路径
- `BufferRecords` 的 bufferId 缓存与回收
- shared session 与 `Camera3StreamSplitter`
- offline session
- HAL3 spec 与 AIDL 接口字段
- 性能：in-flight 深度、buffer 数量、HFR batch

## 最终小测

App 的 repeating request 跑到第 3 轮，HAL 返回了一个 output buffer。
框架用什么找 `InFlightRequest`，用什么找 buffer handle？

- **A.** `frameNumber` 找账本，`bufferId` 找 handle。
- **B.** `requestId` 找账本，`frameNumber` 找 handle。
- **C.** `bufferId` 找账本，`requestId` 找 handle。

## 答案

**A。**

repeating 每轮 frameNumber 不同；HAL-managed buffer 的结果用 bufferId 找回 handle。

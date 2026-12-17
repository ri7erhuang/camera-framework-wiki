# 第 5 课：RequestThread 与 prepareHalRequests

## 一句话

`RequestThread` 是“把请求准备好、交给 HAL”的线程。

> 它从队列取请求、分配 frameNumber、准备 metadata 和 buffer、登记 in-flight，
> 然后调 HAL 的 `processCaptureRequest`。

## threadLoop 的顺序

```cpp
waitIfPaused();
waitForNextRequestBatch();      // 取请求，分配 frameNumber
prepareHalRequests();           // 补 metadata、准备 buffer、registerInFlight
sendRequestsBatch();            // 调 HAL processCaptureRequest
```

中间还有一些 override / session 参数检查，但主线是这三步。

## 第 1 步：waitForNextRequestBatch

- 从 `mRequestQueue` 取；空了就从 `mRepeatingRequests` 展开。
- 给每个请求分配 `frameNumber = mFrameNumber++`。
- 如果是 reprocess，顺手取 input buffer。
- HFR 时一次凑 `mBatchSize` 个请求。

## 第 2 步：prepareHalRequests

这是 metadata 和 buffer “合流”的地方：

1. **trigger**：把排队中的 AF / precapture trigger 临时写进 metadata。
2. **override**：camera mute、rotate&crop、autoframing、settings override。
3. **mapper**：畸变、zoom、crop/metering region 修正。
4. **过滤**：VNDK key、framework-only key、extension key。
5. **排序并锁定 metadata**：`sort()`，然后 `getAndLock()`。
6. **settings 复用**：如果和上一个请求完全相同，`halRequest->settings = nullptr`，
   表示让 HAL 复用上一次 settings。
7. **物理相机 settings**：填 `physcam_id[]` 和 `physcam_settings[]`。
8. **input buffer**：reprocess 时填 `halRequest->input_buffer`。
9. **output buffer**：
   - 普通流：`outputStream->getBuffer()`，真正 dequeue 一个 buffer。
   - HAL-managed 流：只填空位，`buffer = nullptr`、`bufferId = 0`，
     等 HAL 之后 `requestStreamBuffers`。
10. **registerInFlight**：把 frameNumber、resultExtras、buffer 数量等登记到
    `mInFlightMap`。

## 第 3 步：sendRequestsBatch

把 `mNextRequests` 里的 `halRequest` 组成数组，调：

- AIDL：`ICameraDeviceSession.processCaptureRequest(captureRequests, ...)`

HAL 返回实际处理了多少个；框架标记 `submitted`，然后清理 trigger。

## 非核心（先知道有这回事）

- trigger 注入、override、mapper 都是为了兼容/修正 HAL 与 App 的差异。
- `settings = nullptr` 是 HAL3 的“复用上一次 settings”语义。
- 如果取 buffer 超时，这一批请求会以错误清理。
- 这里不处理结果；结果在 HAL 回调线程里处理。

## 小测（场景题）

一次普通 capture 进入 `RequestThread` 后，下面哪一步发生在 `prepareHalRequests()` 里？

- **A.** 调用 HAL 的 `processCaptureRequest`。
- **B.** 分配 `frameNumber`。
- **C.** 准备 output buffer（HAL-managed 时是空位）、填 `halRequest`、`registerInFlight`。

## 答案

**C。**

- A 是 `sendRequestsBatch()`。
- B 是 `waitForNextRequestLocked()`。

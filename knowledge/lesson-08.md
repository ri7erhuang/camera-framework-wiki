# 第 8 课：HAL-managed Buffer 生命周期

> 本课只讲 HAL-managed 流；普通“框架提前 dequeue”的路径不再展开。

## 一句话

HAL-managed 流的 buffer 不是请求时由框架取好的，而是：

> 框架先给空位；HAL 需要时 `requestStreamBuffers`；框架给 handle + `bufferId`；
> HAL 用完在 `processCaptureResult` 里用 `bufferId` 归还。

## 1. 请求阶段：框架只给空位

对标记为 HAL-managed 的 output stream，`prepareHalRequests()` 不 dequeue，而是填：

```cpp
buffer.stream = outputStream->asHalStream();
buffer.buffer = nullptr;
buffer.bufferId = 0;          // BUFFER_ID_NO_BUFFER
buffer.status = CAMERA_BUFFER_STATUS_OK;
buffer.acquire_fence = -1;
buffer.release_fence = -1;
```

然后：

- `outputStream->markUnpreparable()`：在 HAL 可能来要 buffer 期间，阻止 App 再 `prepare`；
- `processCaptureRequest` 里这条流的 output buffer 就是空位。

## 2. HAL 来要 buffer：`requestStreamBuffers`

HAL 调：

```cpp
ICameraDeviceCallback.requestStreamBuffers(BufferRequest[])
```

每个 `BufferRequest` 有：

- `streamId`
- `numBuffersRequested`

框架 `requestStreamBuffers()` 做：

1. **状态机检查**
   - 只有 session 已配置/活跃时才允许；
   - configure 或 idle 期间返回 `FAILED_CONFIGURING`。
2. **数量检查**
   - `当前已发出 + 这次要的 <= max_buffers`；
   - 超了返回 `MAX_BUFFER_EXCEEDED`。
3. **取 buffer**
   - `outputStream->getBuffer()`：dequeue 或 attach 一个 gralloc buffer。
4. **登记 bufferId**
   - `BufferRecords::pushInflightRequestBuffer(bufferId, handle, streamId)`。
5. **返回给 HAL**
   - `StreamBuffer` 里带 `bufferId`、handle、acquire fence。

关键：**这些 buffer 不绑定某一帧**。HAL 可以：

- 用在某一帧的输出；
- 先要来备用；
- 用于内部处理。

## 3. HAL 还 buffer：`processCaptureResult`

如果 buffer 用于某一帧，HAL 在 `processCaptureResult` 里带：

- `streamId`
- `bufferId`
- `status`
- `releaseFence`

框架 `processOneCaptureResultLocked()`：

- 用 `bufferId` 调 `BufferRecords::popInflightRequestBuffer()` 找回 handle；
- 把 release fence 转成 fd；
- 填成 `camera_stream_buffer_t`。

然后 `processCaptureResult()`：

- `numBuffersLeft--`；
- 先放 `pendingOutputBuffers`，等 shutter 到了再放行；
- 最后 `returnBuffer()` → `Surface::queueBuffer()`。

## 4. HAL 没用掉的 buffer：`returnStreamBuffers`

HAL 如果最终没用这个 buffer，调：

```cpp
returnStreamBuffers(StreamBuffer[])
```

框架同样用 `bufferId` 找回 handle，然后 `returnBuffer()`。
这类 buffer 没有有效 timestamp（0），会被丢弃/取消，不会当成一帧图像。

## 5. 为什么用 `bufferId`

- `frameNumber` 是“这一帧”的编号；
- `bufferId` 是“这个 buffer”的编号；
- 一个 buffer 可能先被 HAL 要来，过几帧才用，所以不能用 frameNumber 绑定；
- `BufferRecords` 缓存 `bufferId ↔ handle`，避免每帧重复传 handle。

## 非核心（先知道有这回事）

- `maxBuffers` 是每条流的并发上限。
- state machine 还处理“准备 idle 但还有 buffer 在外面”的情况。
- 框架自己的 `Camera3BufferManager` 是另一条 buffer 复用路径，不是本课主线。

## 小测（场景题）

HAL-managed 流上，HAL 调 `requestStreamBuffers` 拿到一个 buffer。
HAL 在结果里怎么把它还回来？

- **A.** 框架给 HAL 的 buffer 带 `bufferId`；HAL 在 `processCaptureResult` 里用 `bufferId` 归还，框架据此找回 handle。
- **B.** 这个 buffer 和某个 `frameNumber` 绑定，结果必须用 `frameNumber + streamId` 找回。
- **C.** 框架把物理地址给 HAL，HAL 用完把地址还回来。

## 答案

**A。**

- B 错：HAL buffer 不绑定某一帧，buffer 请求可以早于/独立于某一帧。
- C 错：传的是 handle / bufferId / fence，不是物理地址。

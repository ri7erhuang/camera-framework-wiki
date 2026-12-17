# 第 9 课：异常与特殊路径（HAL-managed）

> 本课只讲 HAL-managed buffer 相关的 error / flush / disconnect 收尾；普通流和 shared / offline 不展开。

## 一句话

异常路径的目标只有一个：

> **把 in-flight 账本清干净，把 buffer 还给 stream，别泄漏，也别让 App 收到错乱的结果。**

## 1. HAL 报错：`notifyError`

HAL 通过 `ICameraDeviceCallback.notify(ERROR_*)` 报错：

| HAL 错误 | 框架处理 |
|---|---|
| `ERROR_DEVICE` | 设备级错误，进入 error state |
| `ERROR_REQUEST` | 这个 request 失败，`skipResultMetadata = true` |
| `ERROR_RESULT` | result 失败，`skipResultMetadata = true`，buffer 错误要通知 App |
| `ERROR_BUFFER` | 框架不依赖它；看 buffer 自己的 `status` |

对 request/result 错误：

- 找到 `InFlightRequest`；
- `requestStatus = 错误码`；
- `skipResultMetadata = true`；
- 设置 `errorBufStrategy`：
  - `ERROR_BUF_CACHE`：错误 buffer 先缓存，等 shutter/结果；
  - `ERROR_BUF_RETURN`：直接还给 BufferQueue；
  - `ERROR_BUF_RETURN_NOTIFY`：还 buffer，并给 App 发 `ERROR_CAMERA_BUFFER`；
- 如果 buffer 已经回来，`removeInFlightRequestIfReadyLocked()` 可以直接销账；
- 最后给 App 发 `onDeviceError`。

## 2. Flush 与 disconnect：两件容易混在一起的事

### `Camera3Device::flush()` 做什么

1. `mRequestThread->clear()`：
   - 清掉 `mRequestQueue` 和 repeating；
   - 队列里还没提交的请求也会被分配“本应使用的 `frameNumber = mFrameNumber++`”，并以 `ERROR_CAMERA_REQUEST` 通知 App；
   - 清掉待处理的 trigger。
2. `mRequestThread->flush()`：调用 HAL 的 `flush()`，HAL 必须尽快把已经收下的 in-flight 请求结果和 buffer 还回来。

注意：`Camera3Device::flush()` **不会**调用 `flushInflightRequests()`，也不会直接清空 `mInFlightMap`；在途请求要靠 HAL 的 `flush()` 回调把结果还回来、逐步销账。

### `flushInflightRequests()`：disconnect 时的兜底收尾

`flushInflightRequests()` 是设备断开时的兜底清理：`Camera3Device::disconnectImpl()` 在 HAL `close()` 之后调用它（offline session disconnect 也有对应清理）。它做两件事：

1. 遍历 `mInFlightMap`，把 `pendingOutputBuffers` 等已缓存但还没放行的 buffer 还给对应 stream，并清空 `mInFlightMap`；
2. 把 `BufferRecords` 里还没归还的 HAL-managed buffer 收回来。

对 HAL-managed：

```cpp
getInflightRequestBufferKeys(&bufferIds);
for (bufferId : bufferIds) {
    popInflightRequestBuffer(bufferId, &buffer, &streamId);
    streamBuffer.status = CAMERA_BUFFER_STATUS_ERROR;
    stream->returnBuffer(streamBuffer, /*timestamp*/0, ...);
}
```

也就是：

- 用 `bufferId` 找回 handle；
- 标记 `ERROR`；
- timestamp 0；
- 还给 stream（最终走 `cancelBuffer`/丢弃，不会当成一帧图像）。

一句话区分：

> **`flush()` 负责清队列并通知 HAL flush；`flushInflightRequests()` 是 disconnect 关闭 HAL 之后的兜底回收。**

## 3. 状态机：flush/configure 期间不许再要 buffer

`requestStreamBuffers` 只在 session 已配置/活跃时允许：

- configure 中：`FAILED_CONFIGURING`；
- idle/flush 中：不允许新 buffer 请求；
- `markUnpreparable()` 防止 App 在 HAL 可能来要 buffer 时调用 `prepare`。

这样 flush 或 disconnect 之后不会又有新的 HAL buffer 请求冒出来，账本才能清干净。

## 4. 关键不变量

- 普通 `flush()` 后要等 HAL 把在途结果归还；disconnect 收尾时由 `flushInflightRequests()` 兜底清空 `mInFlightMap` 并归还剩余 buffer；
- 每个 HAL-managed `bufferId` 必须能找回 handle，否则报错；
- 收尾归还的 buffer 状态是 `ERROR`、timestamp 0，消费者不会把它当正常帧；
- 不允许 buffer 泄漏到 BufferQueue 之外。

## 非核心（先知道有这回事）

- `ERROR_DEVICE` 可能导致整个 device 进入 error state，后续请求都失败。
- shared/offline session 的清理路径更复杂，本课不展开。
- `Camera3BufferManager` 的 flush / 回收逻辑也不是本课主线。

## 小测（场景题）

设备 disconnect 收尾时，`flushInflightRequests()` 面对一条 HAL-managed 流上已经通过
`requestStreamBuffers` 发出去、但 HAL 还没还的 buffer 怎么处理？

- **A.** 通过 `bufferId` 找回 handle，按 ERROR 状态、timestamp 0 还给 stream。
- **B.** 框架直接丢掉，不管 HAL。
- **C.** 等 App 重新提交。

## 答案

**A。**

`flushInflightRequests()` 会把 `BufferRecords` 里还没归还的 HAL-managed buffer 按 `bufferId` 找回，
标记 ERROR 后还给 stream，避免 buffer 泄漏。注意这是 disconnect 收尾的兜底清理，普通 `flush()` 不调用它。

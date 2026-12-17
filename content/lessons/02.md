# 第 2A 课：capture / burst / repeating

## 核心

App 层有四个常见入口，但到 CameraService 只差两个维度：

| App API | Service 入口 | `streaming` | list 大小 |
|---|---|---|---|
| `capture()` | `submitRequestList` | false | 1 |
| `captureBurst()` | `submitRequestList` | false | N |
| `setRepeatingRequest()` | `submitRequestList` | true | 1 |
| `setRepeatingBurst()` | `submitRequestList` | true | N |

所以真正决定行为的是：

1. **list 里有几个 request**：1 个还是 N 个（burst）。
2. **`streaming` 是 true 还是 false**：
   - `false` → 进 `mRequestQueue`，发完就停。
   - `true` → 进 `mRepeatingRequests`，框架循环提交。

## 一次 burst 怎么走

1. `submitRequestList` 遍历 list，为每个 request 生成：
   - `PhysicalCameraSettingsList`
   - `SurfaceMap`
2. `Camera3Device::convertMetadataListToRequestListLocked()` 为每个 request 创建
   `CaptureRequest`：
   - `burstId = burstId++`
   - `requestId` 来自 metadata（同一个提交 list 通常共用一个 requestId）
3. 如果是 `streaming=false`，整个 list 进 `mRequestQueue`。
4. RequestThread 按顺序取，取一个分配一个 `frameNumber`。

## repeating 怎么循环

`setRepeating*` 把整个 list 存进 `mRepeatingRequests`，它不是“HAL 自己循环”。

`RequestThread::waitForNextRequestLocked()` 的逻辑：

- 如果 `mRequestQueue` 为空，且 `mRepeatingRequests` 非空：
  - 取 repeating list 的第一项作为本次请求；
  - 把剩余项插入 `mRequestQueue`；
  - 下一轮继续。
- 所以 repeating 是**框架每取一帧就重新入队**。

## 非核心（先知道有这回事）

- burst 内每帧用 `burstId` 区分，但 `requestId` 可能相同。
- `cancelRequest`、`flush` 会清队列/repeating，后面异常课再讲。
- HFR 的 batch 是另一个维度，2C 再讲。

## 小测（场景题）

App 调 `setRepeatingBurst()`，传了 3 个 request。下面哪句最准确？

- **A.** 3 个 request 只进 `mRequestQueue` 一次，发完就停。
- **B.** 3 个 request 作为 repeating 单元存入 `mRepeatingRequests`；框架每轮把它们展开/入队，循环提交。
- **C.** HAL 自己循环这 3 个 request，框架只转发第一轮。

## 答案

**B。**

- A 是 `captureBurst()` 的行为，不是 repeating。
- C 错：repeating 由框架的 `RequestThread` 每轮重新入队，不是 HAL 自己循环。

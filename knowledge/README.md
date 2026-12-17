# Camera Framework 学习目录

## 文件

- `request-flow-kb.md`：完整知识库，按“一条 request 的生命周期”组织。
- `lesson-00.md`：第 0 课卡片（主线 + 三条流 + 小测 + 答案）。
- `lesson-01.md`：第 1 课卡片（streamId / surfaceId / SurfaceMap / HalStream + 场景题）。
- `lesson-02.md`：第 2A 课卡片（capture / burst / repeating + 场景题）。
- `lesson-02b.md`：第 2B 课卡片（reprocess / ZSL + 场景题）。
- `lesson-02c.md`：第 2C 课卡片（HFR 批处理 + 场景题）。
- `lesson-08.md`：第 8 课卡片（只讲 HAL-managed buffer + 场景题）。
- `lesson-09.md`：第 9 课卡片（HAL-managed error/flush + 场景题）。
- `lesson-10.md`：端到端总结与代码阅读路线。

## 本课程技术基线

- HAL：AIDL。
- Metadata：请求/结果都走 FMQ，失败才回退 binder 内联。
- Buffer：HAL buffer manager，HAL 用 `requestStreamBuffers` 主动要，结果用 `bufferId` 归还。

## 学习节奏（手机模式）

1. 一次只讲一个概念，控制在手机一屏内。
2. 聊天里只讲“结论 + 类比 + 一条主线”，代码细节留在知识库，不要求背。
3. 每课最多 1 道二选一/是非题，回 `A` / `B` 即可；也可以直接回“继续”。
4. 默认结构：**3 句话结论 → 1 个类比 → 1 个二选一**。
5. 想深入代码时，再按知识库里的“代码阅读路线”展开。

## 进度

| 课 | 主题 | 状态 |
|---|---|---|
| 0 | AIDL + FMQ + HAL Buffer 总图 | 已完成 |
| 1 | 会话与流：streamId / surfaceId / SurfaceMap | 已完成 |
| 2A | capture / burst / repeating | 已完成 |
| 2B | reprocess / ZSL | 已完成 |
| 2C | HFR 批处理 | 已完成 |
| 3 | 请求进入 CameraDeviceClient | 已完成 |
| 4 | CaptureRequest 与请求队列 | 已完成 |
| 5 | RequestThread 与 prepareHalRequests | 已完成 |
| 6 | InFlightRequest 账本 | 已完成 |
| 7 | HAL 返回与结果分发 | 已完成 |
| 8 | Buffer 生命周期（仅 HAL-managed） | 已完成 |
| 9 | 异常与特殊路径（HAL-managed error/flush） | 已完成 |
| 10 | 端到端总结与代码阅读路线 | 已完成 |

## 知识库快捷入口

- 对账体系速查（requestId / frameNumber / burstId / bufferId）：`request-flow-kb.md` 第 0.1 节
- 总图：`request-flow-kb.md` 第 1 节
- 三条流：第 2 节
- 会话与流：第 4 节
- 请求类型矩阵：第 5 节
- CameraDeviceClient 组装请求：第 6 节
- CaptureRequest / InFlightRequest：第 7 节
- RequestThread：第 8 节
- HAL 接口：第 9 节
- 返回路径：第 10 节
- Buffer 生命周期：第 11 节
- 易错点：第 12 节
- 代码阅读路线：第 13 节

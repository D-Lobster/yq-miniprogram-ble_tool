# JPGU 文件传输协议（芯片无关）

> 文档版本: v1.0
> 状态: 冻结（真机端到端验证）
> 适用范围: 任何支持「可靠字节流下发 + 通知上行」的传输载体（如 BLE GATT、串口桥）。本规范不绑定任何具体芯片、GATT UUID、速率或平台。
> 配套小程序实现: `common/ble/jpgu-file-transfer.ts`（YQ ble_tool「文件传输」卡片）。

## 1. 一句话说明

发送端把任意文件切成分片，封装成带魔数 `JPGU` 的业务帧依次下发；接收端收到每帧后回固定 13 字节 ACK/NACK；
发送端据 ACK 决定继续、重发或中止；整文件完成后由接收端对文件级 CRC32 做最终校验。

```text
发送端(小程序/上位机)  ==== 字节流 ====>  接收端(MCU/存储方)
接收端(每帧)           ==== ACK/NACK ===>  发送端
```

核心边界：

- 传输层只负责搬运字节，**必须保序、不可增删改**。
- 一帧可以跨越多次底层传输单元（例如 BLE 单次写入上限），接收端按字节流重组，不假设包边界。
- `JPGU` 是文件传输协议名，不是文件内容格式（JPG/BMP/bin 均可承载）。

## 2. 通用约定

### 2.1 字节序与基础宽度

- 多字节整数一律 **小端（little-endian）**。
- 常用宽度：`u8`、`u16`、`u32`。

### 2.2 CRC16（帧校验）

- 算法：**CRC16-CCITT-FALSE**，多项式 `0x1021`，初值 `0xFFFF`，MSB-first（无反射、无异或输出）。
- 覆盖范围：帧内除尾部 2 字节以外的全部字节。
- 存放：追加在帧尾，**小端** 2 字节。
- 校验值：ASCII `"123456789"` 应得到 `0x29B1`。

### 2.3 CRC32（文件校验）

- 算法：标准 CRC-32（zlib 反射多项式 `0xEDB88320`，初值/异或 `0xFFFFFFFF`）。
- 覆盖范围：整个文件字节。
- 校验值：ASCII `"123456789"` 应得到 `0xCBF43926`。

## 3. 通用帧头

所有业务帧（含 ACK/NACK）都以相同前缀开始：

```text
MAGIC[4]   = 0x4A 0x50 0x47 0x55   ("JPGU")
VERSION[1] = 0x01
CMD[1]     = 命令码
```

命令表：

| CMD | 名称 | 方向 | 用途 |
|---:|---|---|---|
| 0x01 | START | 下行 | 文件开始，声明元信息 |
| 0x02 | DATA | 下行 | 文件数据分片 |
| 0x03 | END | 下行 | 文件结束 |
| 0x04 | FORMAT | 下行 | 清空目标存储 |
| 0x80 | ACK | 上行 | 确认成功 |
| 0x81 | NACK | 上行 | 确认失败（携带状态码） |

## 4. 下行帧格式

### 4.1 START（文件开始）

```text
偏移  长度  字段
0     4     MAGIC = "JPGU"
4     1     VERSION = 0x01
5     1     CMD = 0x01
6     2     file_id          (u16 LE)：一次传输的编号，收发双方必须一致
8     4     file_size        (u32 LE)：整个文件字节数
12    4     file_crc32       (u32 LE)：整个文件 CRC32
16    2     chunk_size       (u16 LE)：本帧声明的数据分片大小
18    1     name_len         (u8)：文件名长度，0..64
19    n     filename         ASCII，长度 = name_len
19+n  2     crc16            覆盖 [0, 19+n) 的 CRC16-CCITT-FALSE（小端）
```

约束：

- `file_size`、`chunk_size` 不得为 0。
- 帧最小长度 21 字节（无文件名时）。
- 接收端应校验 `file_size` 不超自身存储上限；超限回 NACK `STORAGE_FULL`。

### 4.2 DATA（文件数据）

```text
偏移  长度  字段
0     4     MAGIC
4     1     VERSION
5     1     CMD = 0x02
6     2     file_id
8     4     seq               (u32 LE)：数据帧序号，从 0 开始逐帧 +1
12    4     offset            (u32 LE)：本帧 payload 在文件中的起始偏移
16    2     payload_len       (u16 LE)：payload 字节数
18    n     payload
18+n  2     crc16             覆盖 [0, 18+n)（小端）
```

约束：

- 帧长必须满足 `18 + payload_len + 2`。
- 分片必须严格连续：第 i 帧 `offset = i * chunk_size`，且 `chunk_size` 与 START 声明一致。
- 接收端存储语义：
  - `offset == 已存字节数` → 按序新包：写入并累加 CRC32；
  - `offset < 已存字节数` → 重传/重复：**不重复写入**，直接 ACK（幂等）；
  - `offset > 已存字节数` → 缺口：NACK `SEQ`。

### 4.3 END（文件结束）

```text
偏移  长度  字段
0     4     MAGIC
4     1     VERSION
5     1     CMD = 0x03
6     2     file_id
8     4     total_chunks      (u32 LE)：声明总数据帧数
12    4     file_crc32        (u32 LE)：整个文件 CRC32
16    2     crc16             覆盖 [0, 16)（小端）
```

帧长固定 18 字节。接收端校验「已收字节数 == file_size 且流式 CRC32 == file_crc32」后回 ACK。

### 4.4 FORMAT（清空存储）

```text
偏移  长度  字段
0     4     MAGIC
4     1     VERSION
5     1     CMD = 0x04
6     2     file_id
8     2     crc16             覆盖 [0, 8)（小端）
```

帧长固定 10 字节。接收端完成清理后回 ACK（file_id=0, seq=0）。

## 5. 上行 ACK/NACK 帧

固定 **13 字节**，无 CRC：

```text
偏移  长度  字段
0     4     MAGIC = "JPGU"
4     1     VERSION = 0x01
5     1     CMD = 0x80 (ACK) | 0x81 (NACK)
6     2     file_id    (u16 LE)
8     4     seq        (u32 LE)
12    1     status
```

回显规则：

- START ACK：`file_id` 回显 START 的 file_id，`seq = 0`。
- DATA ACK/NACK：回显对应 DATA 帧的 `seq`。
- END ACK/NACK：回显 END 帧声明的 `total_chunks`（保证发送端可区分）。
- FORMAT ACK：`file_id = 0`、`seq = 0`。
- 帧自身 CRC 损坏时（此时无法信任 file_id），允许以 `file_id = 0` 回 NACK，`seq` 尽量取帧内可读字段。

### 5.1 状态码

| status | 名称 | 含义 | 建议动作 |
|---:|---|---|---|
| 0 | OK | 成功 | 继续下一步 |
| 1 | CRC | 帧 CRC16 校验失败 | 自动重发同帧 |
| 2 | SEQ | 序号/缺口（offset 超前） | 按策略补发 |
| 3 | OFFSET | 偏移错误 | 按策略补发 |
| 4 | FS_WRITE | 存储写入失败 | 停止并提示 |
| 5 | FILE_CRC | 整文件 CRC32 不匹配 | 停止并提示 |
| 6 | PARAM | 参数错误 | 停止并提示 |
| 7 | TIMEOUT | 接收超时 | 自动重发同帧 |
| 8 | STORAGE_FULL | 存储已满 | 停止；发送 FORMAT 清空后重来 |

## 6. 正常传输时序

```text
发送端                              接收端
  │ START(file_id, size, crc32, chunk_size) ─▶
  │ ◀── ACK(file_id, seq=0, OK)
  │ DATA(seq=0, offset=0, payload)        ─▶
  │ ◀── ACK(file_id, seq=0, OK)
  │ DATA(seq=1, offset=chunk_size, ...)   ─▶
  │ ◀── ACK(...)
  │ ... （每帧等 ACK 后再发下一帧）
  │ END(total_chunks, file_crc32)         ─▶
  │ ◀── ACK(file_id, seq=total_chunks, OK)   （整文件校验通过）
```

发送端行为要点：

1. 发送 START，等待 START ACK；
2. 逐帧发送 DATA（seq 从 0 连续递增、offset 严格递增），每帧等对应 ACK；
3. 全部 DATA 完成后发送 END，等待 END ACK；
4. 收到 END ACK 即完成（接收端已通过 file_size + CRC32 校验）。

## 7. 异常与重试策略

### 7.1 可自动重试

- NACK `CRC`(1)：重发同帧（整帧重发）。
- 超时未收到 ACK（TIMEOUT 语义）：重发同帧。
- NACK `SEQ`(2)/`OFFSET`(3)：发送端在「顺序 + 每帧等 ACK」模型下通常不会触发；如收到，重发同帧或按缺口补发。

> 重发同帧是安全的：接收端对 `offset < 已存字节数` 的帧做幂等去重，只回 ACK 不重复落盘。

### 7.2 停止并提示

- `FS_WRITE`(4)、`FILE_CRC`(5)、`PARAM`(6)：终止传输，提示用户。
- `STORAGE_FULL`(8)：终止传输，建议发送 FORMAT 清空存储后重新 START。

### 7.3 重试上限与超时

建议发送端配置（示例值，可按链路质量调整）：

| 场景 | 默认超时 | 最大重试 |
|---|---|---|
| START ACK | 10 s | 3 |
| DATA ACK | 5 s | 5 |
| END ACK | 10 s | 5 |
| FORMAT ACK | 5 s | 1 |

## 8. 传输层适配要求

- 传输层单次单元大小（如 BLE 单次写入 / ATT payload）**与业务帧大小解耦**：帧可被任意拆分到多次底层写入，接收端以字节流重组。
- 传输层必须**保序**、逐字节透传，不得吞帧、重排或夹带日志。
- 上行 ACK/NACK 同样逐帧原样送达；接收端在字节流中扫描魔数并按固定帧长提取，不受普通数据干扰。
- 发送端切片策略（参考）：
  - 每帧载荷尽量取「一次底层写入能装下」的最大值，减少帧数；
  - 单帧载荷需同时满足接收端帧缓冲上限（参考实现 320 B 帧缓冲 → `payload_len ≤ 299`）；
  - 无主动大 MTU 能力时退回小片多次写入，协议依然成立，仅吞吐降低。

## 9. 接收端实现建议（状态机）

```text
IDLE         等待 START（识别魔数 "JPGU"）
RECV_START   校验 START 元信息并准备存储，回 ACK
RECV_DATA    按 offset 写入、流式累加 CRC32，按规则回 ACK/NACK
RECV_END     校验 file_size + CRC32，回 ACK/NACK
RECV_FORMAT  清空存储，回 ACK
ERROR        按状态码回 NACK 并回到可恢复状态
```

要点：

- 不要假设帧与底层写入边界对齐；用「魔数 + 按命令定长/前置长度」的字节级状态机。
- 每帧处理完立即回 13 字节 ACK/NACK，不要在回 ACK 前做耗时操作（如整图导出）。
- 断链/复位后清空接收状态。

## 10. 兼容性与验证

- 协议不含任何芯片/平台专属字段，可跨发送端实现（小程序、PC、测试脚本）与跨接收端移植。
- 联调自检向量：
  - 帧尾 CRC16-CCITT-FALSE：`"123456789"` → `0x29B1`（追加字节为 `B1 29`）。
  - 文件 CRC32：`"123456789"` → `0xCBF43926`。
- 传输完成判据：发送端收到 END ACK；接收端侧 `已收字节数 == file_size` 且 `CRC32 匹配`。

## 附：目标分辨率档位（小程序端）

「文件传输」卡片支持**手动选择**三档目标分辨率。设备端要求 JPEG 尺寸**精确等于**面板分辨率，
否则回 `NACK(PARAM)`——因此卡片只降质量、不降分辨率。

| 档位 | 尺寸 | 文件上限 | 对应设备 | 广播名 |
|---|---|---:|---|---|
| 电子吧唧 | 240×240 | 60 KB | LCD 徽章 | `TS8100-*` |
| 圆屏六色 | 400×400 | 120 KB | 1.69″ E6 | **`TS8100-R400`** |
| 3.7″ 六色 | 480×720 | 220 KB | 3.7″ E6 | **`TS8100-E37`** |

裁剪策略：按目标宽高比**居中裁出最大区域**（cover，不拉伸）。
方形档位裁正方形，480×720 档位裁 2:3 竖图。

质量阶梯：`0.95 → 0.9 → 0.85 → 0.8 → 0.72 → 0.65 → 0.55 → 0.45 → 0.35`，
逐档尝试直到文件不超上限。

> 选错档位不会损坏设备，但设备会明确回 `NACK(PARAM)` 拒绝——这是为了避免把图拉伸模糊。

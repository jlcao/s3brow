# S3Brow

一个基于 Electron + React 的 S3 对象存储桌面管理工具，面向私有部署的 S3 / MinIO / Ceph 等兼容存储。

## 功能

- **多连接管理**：保存多条连接配置，一键切换激活，支持连通性测试与 Path Style 寻址
- **桶管理**：列出、创建、删除存储桶
- **文件管理**：目录浏览、上传、下载、重命名、新建文件夹、批量删除；文件夹操作自动递归
- **大文件传输**：上传走 S3 multipart 分片，下载走 Range 分段并发，均支持取消与失败重试
- **任务队列**：上传与下载各自独立的并发上限，超出部分排队，自动补位
- **实时速度**：任务面板展示每个任务的进度与上下行速率
- **拖拽上传**：拖入文件或整个文件夹，保留相对目录结构
- **传输设置**：可在应用内调整分片大小与并发任务数，持久化保存

## 技术栈

Electron 28 · React 18 · TypeScript · electron-vite · Ant Design 5 · AWS SDK for JavaScript v3 · Zustand

## 快速开始

需要 Node.js 18+。

```bash
npm install
npm run dev
```

### 准备一个测试存储

方式一，内置 Mock 服务（无第三方依赖，数据落盘）：

```bash
npm run mock:s3        # 默认 http://127.0.0.1:9100，AK/SK 均为 mock
npm run mock:s3:clean  # 清空本地测试数据
```

方式二，Docker MinIO（真实 MinIO）：

```bash
docker compose -f docker-compose.minio.yml up -d
# Endpoint http://127.0.0.1:9000，AK/SK 见 compose 文件，默认桶 s3brow-test
```

启动后在应用「连接管理」点击「填入本地测试服务」，选择对应的预设即可。

### 连接真实存储

在「连接管理」填写 Endpoint、Region、Access Key、Secret Key。MinIO / Ceph 等私有存储需开启 Path Style；HTTPS 存储直接把 Endpoint 写成 `https://...`。

点「测试连接」时会自动探测可用的签名方式与 Region：若标准签名被服务端拒绝，会自动改用兼容签名（只签 host / x-amz-date / x-amz-content-sha256），再不行则改试 SigV2；命中后会把签名版本、兼容签名与 Region 回填到表单，点「保存配置」后长期生效。也可以用「签名版本」「兼容签名」手动指定。

## 使用说明

- 顶部选择连接，左侧选择存储桶，右侧浏览目录
- 双击文件夹进入，面包屑可回退
- 上传：工具栏按钮或直接拖入文件/文件夹
- 每个任务在底部面板显示进度、速度与状态，可取消或重试
- 顶部滑块图标打开「传输设置」

## 传输设置

| 配置项 | 范围 | 默认 |
| --- | --- | --- |
| 分片大小 | 5–512 MB | 8 MB |
| 同时上传任务数 | 1–10 | 3 |
| 同时下载任务数 | 1–10 | 3 |

界面设置保存在本地配置中，优先于环境变量。分片大小仅对新建任务生效，并发调整立即生效。

可选环境变量（见 `.env.example`）：

| 变量 | 说明 | 默认 |
| --- | --- | --- |
| `S3_PART_SIZE_MB` | 初始分片大小（MB） | 8 |
| `S3_CONCURRENCY` | 单个任务内的分片并发数 | 4 |
| `TRANSFER_PROGRESS_INTERVAL_MS` | 进度推送间隔（毫秒） | 200 |
| `LOG_LEVEL` | 日志级别 debug/info/warn/error | info |
| `LOG_TO_FILE` | 是否写入日志文件 | false |

## 构建与打包

```bash
npm run build   # 编译主进程、preload、渲染进程
npm run dist    # 生成安装包到 dist/
```

打包目标：macOS（dmg/zip）、Windows（nsis）、Linux（deb/AppImage）。

窗口标题栏：Linux 与 Windows 使用无边框窗口和自绘标题栏（支持拖动、双击最大化、最小化/最大化/关闭）；macOS 保留系统原生标题栏。

桌面图标：Windows 安装器强制创建桌面快捷方式；deb 安装时会为已有用户（含 root）在桌面创建 `S3Brow.desktop`（遵循 `XDG_DESKTOP_DIR` 配置），卸载时自动清理。

Linux / 统信 UOS：

- x86_64 与 arm64 可直接使用（Electron 官方提供对应二进制）
- 龙芯 LoongArch / MIPS 需要统信或龙芯适配版 Electron，官方版本不支持
- 安装运行依赖：`sudo bash scripts/setup-linux-deps.sh`
- 建议在目标 Linux 机器上构建，避免交叉打包缺工具链
- 默认启动参数带 `--no-sandbox` 以兼容 UOS 的沙箱限制，可在 `package.json` 的 `build.linux.executableArgs` 中移除

## 项目结构

```
src/main        主进程：配置、日志、错误体系、S3 服务、传输调度
src/preload     contextBridge IPC 白名单桥接
src/renderer    React 界面与 Zustand 状态
src/shared      主进程与渲染进程共享的类型和 IPC 通道
server          内置 S3 兼容 Mock 服务
scripts         Linux 运行依赖安装脚本
```

## 常见问题

- **测试连接报 `SignatureDoesNotMatch`（The request signature we calculated does not match...）**：先核对 Secret Access Key 是否与服务端完全一致；确认无误后开启「兼容签名」重试——AWS SDK v3 默认会把 `amz-sdk-invocation-id`、`amz-sdk-request`、`x-amz-user-agent` 与 `?x-id=` 一起纳入签名，部分私有化/旧版网关只按 `host;x-amz-date` 计算签名，因此报签名不匹配
- **兼容签名也不行**：说明该网关只支持 SigV2（AWS 旧版签名，SDK v3 已不支持），把「签名版本」切到 `SigV2` 即可；测试连接也会自动尝试并回填
- **删除存储桶失败**：S3 不允许删除非空桶，先清空对象
- **Linux 启动报沙箱错误**：使用 `--no-sandbox` 启动，或为 chrome-sandbox 配置 SUID
- **`An object could not be cloned`**：已修复，任务对象只暴露可序列化字段
- **MinIO 官方镜像拉取失败**：Docker Hub 上的 `minio/minio` 已限制拉取，可用 `bitnamilegacy/minio` 或本地导入镜像

## 安全说明

连接密钥以明文保存在系统 userData 目录下的 `s3brow-store.json`，依赖操作系统用户目录权限保护。请勿提交该文件，也不要用于存放生产环境的高敏感凭证而不做额外保护。

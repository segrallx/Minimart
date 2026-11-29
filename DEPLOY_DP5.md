# MyMinimart 发布到 DP5

「发布到 dp5」默认发布本仓库的 `cocos-first` HTML 版：重新构建，传完整包，校验后切换。此流程不适用于 Unity 项目。

## 当前服务

- DP5 预览进程仅监听 `127.0.0.1:8787`，仅供 DP5 本机浏览器访问。Mac / 手机的访问入口尚未配置，不对公网开放。
- 用户登录时由 Windows 任务 `DP5 Static Web Preview` 启动。DP5 的 `%USERPROFILE%\DP5-WebPreview\www` 是专用站点根目录，脚本和上传包放在其外部。
- MyMinimart 固定入口：`http://127.0.0.1:8787/myminimart/`。第一次实际发布前该路径不会显示游戏。
- 小店、大店使用同一版本入口，附 `?scene=store01-classic` 或 `?scene=store01-big`；跳转保留查询参数和锚点。

## 从会话发起发布

1. 在 Mac 仓库根目录运行 `zsh scripts/build_dp5.command`，记录最后一行输出的 ZIP 路径、文件数和 SHA-256。必须重建，不能用 `package-only` 冒充新构建。建议避免与同一项目的 Creator 构建同时运行。
2. 通过已连接的 Mac 和 DP5 用私有文件传输交付 ZIP（例如 ChatGPT Library）；选择该次构建的精确文件。只传构建 ZIP，不传源码、凭证或 Creator 工程。不要因 SSH 别名未配置就把密码写进仓库或开放 Windows 端口。
3. 在 DP5 运行下方命令。两台机器的脚本应来自同一版本；如果 DP5 登录启动任务未运行，先核对监听和任务，不要结束别的进程。
4. 命令必须返回正确版本和 URL；核对 HTTP 首页、资源哈希与 MIME。浏览器可用时，分别打开默认场景、小店和大店，区分 HTTP 验收与实际可玩验证。

```powershell
$base = Join-Path $env:USERPROFILE 'DP5-WebPreview'
$python = Join-Path $env:APPDATA 'uv\python\cpython-3.15.2-windows-x86_64-none\python.exe'
& $python "$base\deploy_static.py" publish `
  --site myminimart --root "$base\www" --base-url http://127.0.0.1:8787 `
  --archive '<该次收到的完整 ZIP 路径>' --sha256 '<Mac 生成的 SHA-256>'
```

发布先验证 ZIP 与逐文件清单，再生成全新的版本目录。通过真实 HTTP 验证入口、配置、脚本和引擎文件后才原子替换稳定入口；已打开的旧版不会混到新版资源，校验失败不切换。旧版暂不自动清理，回退只切换本站入口：

```powershell
& $python "$base\deploy_static.py" rollback `
  --site myminimart --root "$base\www" --base-url http://127.0.0.1:8787 `
  --release '<保留的版本号>'
```

## 以后增加其他发布项目

在各项目配置自己的构建命令、静态输出目录、`--site` 和必验资源。通用脚本使用
`pack --site 项目名 --source 构建目录 --output 发布包.zip`，可重复传 `--require`，
再用上述 `publish` 对应项目名。每个项目用独立 URL 和版本历史，不覆盖 MyMinimart。
服务不接受 HTTP 上传，只发布已授权接收的完整静态产物。不默认开放 LAN 或公网。

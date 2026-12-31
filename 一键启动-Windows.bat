@echo off
setlocal
title 倒货记 - 一键启动
cd /d "%~dp0"
if not exist "%~dp0app\package.json" (
  echo [错误] 找不到 app 目录。请把本脚本放在倒货记项目根目录（与 app、jd-connector 文件夹同级）后重试。
  pause
  exit /b 1
)
where node >/dev/null 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 Node.js 环境。
  echo 请先前往 https://nodejs.org/ 下载安装 LTS 长期支持版，安装完成后重新双击本脚本。
  pause
  exit /b 1
)
if "%DRY_RUN%"=="1" (
  echo [DRY_RUN] 环境与目录检查通过：%~dp0app
  exit /b 0
)
curl.exe -s -o NUL --max-time 2 http://127.0.0.1:7100/ >NUL 2>NUL
if not errorlevel 1 goto :already_running
if not exist "%~dp0app\node_modules" (
  echo 首次运行，正在安装依赖（约 1-3 分钟，请保持网络畅通）...
  cd /d "%~dp0app"
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo [错误] 依赖安装失败，请检查网络后重试。
    pause
    exit /b 1
  )
  cd /d "%~dp0"
)
echo 正在启动倒货记服务，稍后将自动打开浏览器...
start "倒货记本地服务（关闭此窗口即停止服务）" /D "%~dp0app" cmd /k "npm run dev -- --strictPort"
timeout /t 4 /nobreak >nul
call :open_browser
echo.
echo 启动完成！倒货记已在浏览器打开。
echo 如需同步京东订单，请在安装了「倒货记」助手的 Chrome / Edge 中访问该地址。
echo （本窗口稍后自动关闭；标题为「倒货记本地服务」的窗口请保持开启。）
timeout /t 8 /nobreak >nul
exit /b 0

:already_running
echo 倒货记服务已经在运行，直接为你打开浏览器...
call :open_browser
exit /b 0

:open_browser
if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" (
  start "" "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" "http://localhost:7100/"
  exit /b 0
)
if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" (
  start "" "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" "http://localhost:7100/"
  exit /b 0
)
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" (
  start "" "%ProgramFiles%\Google\Chrome\Application\chrome.exe" "http://localhost:7100/"
  exit /b 0
)
if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" (
  start "" "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" "http://localhost:7100/"
  exit /b 0
)
start "" "http://localhost:7100/"
exit /b 0

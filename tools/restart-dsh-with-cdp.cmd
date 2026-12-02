@echo off
REM ============================================================================
REM  带 CDP 调试端口重启 DSH —— 给 tools/imctl.mjs 用（开发/验收工具，非发布功能）
REM
REM  安全代价（请先读）：
REM    打开 --remote-debugging-port 等于把 DSH 渲染进程交给**任意本地进程**，
REM    任何本机程序都能读界面、点按钮、执行脚本。只在自用机器上、只在需要的
REM    那段时间开；用完请正常重启一次 DSH 关掉它。
REM
REM  用法：
REM    restart-dsh-with-cdp.cmd "C:\path\to\DeepSeek Harness.exe"
REM    set DSH_EXE=C:\path\to\DeepSeek Harness.exe && restart-dsh-with-cdp.cmd
REM
REM  不传 exe 路径时，会依次尝试下面几个常见安装位置；都找不到就报错退出。
REM ============================================================================
setlocal EnableDelayedExpansion

set "TARGET=%~1"
if not defined TARGET set "TARGET=%DSH_EXE%"
if not defined TARGET (
  for %%P in (
    "%LOCALAPPDATA%\Programs\DeepSeekHarness\DeepSeek Harness.exe"
    "%LOCALAPPDATA%\Programs\deepseek-harness\DeepSeek Harness.exe"
    "D:\deepseek_harness\DeepSeek Harness.exe"
  ) do (
    if not defined TARGET if exist %%P set "TARGET=%%~P"
  )
)

if not defined TARGET (
  echo [ERROR] 找不到 DSH 可执行文件。
  echo         请把路径作为第一个参数传入，或设置环境变量 DSH_EXE。
  exit /b 1
)
if not exist "%TARGET%" (
  echo [ERROR] 路径不存在："%TARGET%"
  exit /b 1
)

echo [1/3] 关闭正在运行的 DSH...
taskkill /IM "DeepSeek Harness.exe" /F >nul 2>&1
timeout /t 4 /nobreak >nul

echo [2/3] 带 CDP 端口启动（9222）...
start "" "%TARGET%" --remote-debugging-port=9222

echo [3/3] 等端口就绪...
timeout /t 6 /nobreak >nul
powershell -NoProfile -Command "try { (Invoke-WebRequest 'http://127.0.0.1:9222/json/version' -UseBasicParsing -TimeoutSec 3) | Out-Null; 'ok' } catch { 'fail' }" > "%TEMP%\dsh-cdp-check.txt" 2>nul
set /p CHECK=<"%TEMP%\dsh-cdp-check.txt"
if /i "%CHECK%"=="ok" (
  echo [OK] CDP 已就绪：http://127.0.0.1:9222
  echo      现在可以跑：node tools/imctl.mjs ui
) else (
  echo [WARN] 端口没起来。可能是 DSH 已在运行（单实例锁），请先完全退出再执行本脚本。
)
echo.
echo 提醒：用完请正常重启一次 DSH，把这个调试端口关掉。
endlocal

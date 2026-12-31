#!/bin/bash
cd "$(dirname "$0")"
APP_DIR="$(pwd)/app"
URL="http://localhost:7100/"

open_in_browser() {
  if open -a "Google Chrome" "$1" 2>/dev/null; then return 0; fi
  if open -a "Microsoft Edge" "$1" 2>/dev/null; then return 0; fi
  open "$1"
}

if [ ! -f "$APP_DIR/package.json" ]; then
  echo "[错误] 找不到 app 目录。请把本脚本放在倒货记项目根目录（与 app、jd-connector 文件夹同级）。"
  read -r -p "按回车键关闭..." _
  exit 1
fi
if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "[错误] 未检测到 Node.js / npm。"
  echo "请先安装 Node.js LTS 长期支持版（https://nodejs.org/），或在已装 Homebrew 的情况下执行 brew install node。"
  read -r -p "按回车键关闭..." _
  exit 1
fi
if [ "$DRY_RUN" = "1" ]; then
  echo "[DRY_RUN] 环境与目录检查通过：$APP_DIR"
  exit 0
fi
if curl -s -o /dev/null --max-time 2 http://127.0.0.1:7100/; then
  echo "倒货记服务已在运行，正在打开浏览器..."
  open_in_browser "$URL"
  exit 0
fi
if [ ! -d "$APP_DIR/node_modules" ]; then
  echo "首次运行，正在安装依赖（约 1-3 分钟）..."
  (cd "$APP_DIR" && npm install --no-audit --no-fund)
  if [ $? -ne 0 ]; then
    echo "[错误] 依赖安装失败，请检查网络后重试。"
    read -r -p "按回车键关闭..." _
    exit 1
  fi
fi

echo "正在启动倒货记服务，启动成功后会自动打开浏览器..."
echo "提示：本终端窗口请保持开启，关闭窗口即停止服务。"
(
  sleep 4
  open_in_browser "$URL"
) &
cd "$APP_DIR"
npm run dev
read -r -p "服务已停止，按回车键关闭窗口..." _

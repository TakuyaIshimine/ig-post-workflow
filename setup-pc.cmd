@echo off
chcp 65001 > nul
title Instagram投稿ワークフロー PCセットアップ
cd /d "%~dp0"
echo ============================================
echo  Instagram投稿ワークフロー  PCセットアップ
echo ============================================
echo.

rem ---- 1. Node.js ----
where node > nul 2>&1
if not errorlevel 1 goto node_ok
echo [1/4] Node.js をインストールします。確認が出たら Y で進めてください。
winget install -e --id OpenJS.NodeJS.LTS
echo.
echo Node.js のインストールが終わりました。
echo このウィンドウを閉じて、setup-pc.cmd をもう一度ダブルクリックしてください。
pause
exit /b
:node_ok
echo [1/4] Node.js ... OK

rem ---- 2. Claude Code ----
where claude > nul 2>&1
if not errorlevel 1 goto claude_ok
echo [2/4] Claude Code をインストールします...
call npm install -g @anthropic-ai/claude-code
:claude_ok
where claude > nul 2>&1
if errorlevel 1 echo [2/4] Claude Code が見つかりません。新しいウィンドウで setup-pc.cmd をもう一度実行してください。
if not errorlevel 1 echo [2/4] Claude Code ... OK

rem ---- 3. Antigravity CLI ----
where agy > nul 2>&1
if not errorlevel 1 goto agy_ok
echo [3/4] Antigravity CLI をインストールします...
powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://antigravity.google/cli/install.ps1 | iex"
echo.
echo Antigravity CLI のインストールが終わりました。
echo このウィンドウを閉じて、setup-pc.cmd をもう一度ダブルクリックしてください。
pause
exit /b
:agy_ok
echo [3/4] Antigravity CLI ... OK

rem ---- 4. ログイン ----
echo.
echo [4/4] ログインします。新しいウィンドウが2つ開きます。
echo   1つ目 Claude Code   : 表示に従ってログイン方法を選び、Claude Pro のアカウントでログインします。
echo                         すでにログイン済みなら /exit と入力して閉じてください。
echo   2つ目 Antigravity CLI: ブラウザで Google AI Pro のアカウントにログインします。
echo                         画面の設定を選び終えたら Ctrl+D を2回押して閉じてください。
echo.
start "Claude Code login" cmd /k claude
start "Antigravity CLI login" cmd /k agy
echo 2つのログインが終わったら、何かキーを押してください。中継を起動します。
pause > nul

call "%~dp0bridge\start-bridge.cmd"

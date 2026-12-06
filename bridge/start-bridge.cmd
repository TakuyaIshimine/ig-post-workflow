@echo off
chcp 65001 > nul
title ig-post-workflow bridge
cd /d "%~dp0"
where node > nul 2>&1 || (echo [ERROR] Node.js is not installed. https://nodejs.org/ & pause & exit /b 1)
set FOUND=0
where claude > nul 2>&1 && set FOUND=1
where agy > nul 2>&1 && set FOUND=1
if "%FOUND%"=="0" (echo [ERROR] Neither Claude Code ^(claude^) nor Antigravity CLI ^(agy^) was found. See README.md. & pause & exit /b 1)
node server.mjs
pause

@echo off
chcp 65001 > nul
title ig-post-workflow bridge
cd /d "%~dp0"
where node > nul 2>&1 || (echo [ERROR] Node.js is not installed. https://nodejs.org/ & pause & exit /b 1)
where claude > nul 2>&1 || (echo [ERROR] Claude Code is not installed. Run: npm install -g @anthropic-ai/claude-code & pause & exit /b 1)
node server.mjs
pause

@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 校园睡 - 本地体验服务
node server.mjs
if errorlevel 1 pause

@echo off
rem Tsumiki3D development run (hot reload). Messages: scripts\build.mjs
setlocal
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js was not found. Please install the LTS version: https://nodejs.org/
  pause
  exit /b 1
)
node scripts\build.mjs dev
set CODE=%ERRORLEVEL%
if not defined TSUMIKI_NOPAUSE pause
exit /b %CODE%

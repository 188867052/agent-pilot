@echo off
rem Jira Lite 本地开发一键启动（转发到 start.ps1）
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start.ps1"
if errorlevel 1 pause

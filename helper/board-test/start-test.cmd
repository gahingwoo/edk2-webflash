@echo off
rem SPDX-License-Identifier: GPL-2.0
rem Serves the page on this computer and opens it. The helper is downloaded from it.
cd /d "%~dp0"
start "EDK2 Webflash test page" powershell -NoProfile -ExecutionPolicy Bypass -File serve.ps1
timeout /t 3 >nul
start "" "http://localhost:8000/?rockusb=1"

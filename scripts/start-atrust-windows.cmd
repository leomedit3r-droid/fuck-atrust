@echo off
chcp 65001 >nul
title aTrust Docker (atrust-fixed)

REM Adjust these paths for your machine
set "USERPROFILE=C:\Users\<YOUR_USER>"
set "LOCALAPPDATA=C:\Users\<YOUR_USER>\AppData\Local"
set "APPDATA=C:\Users\<YOUR_USER>\AppData\Roaming"
set "DOCKER_CONFIG=C:\Users\<YOUR_USER>\.docker"
set "DOCKER_APP=%LOCALAPPDATA%\Programs\DockerDesktop\Docker Desktop.exe"
set "DOCKER=%LOCALAPPDATA%\Programs\DockerDesktop\resources\bin\docker.exe"
set "VNC=<PATH_TO>\tvnviewer.exe"
set "VNC_PASS=change_me"

"%DOCKER%" info >nul 2>&1
if errorlevel 1 (
  echo Starting Docker Desktop ...
  start "" "%DOCKER_APP%"
  for /l %%i in (1,1,30) do (
    "%DOCKER%" info >nul 2>&1 && goto docker_ready
    timeout /t 2 >nul
  )
  echo ERROR: Docker Desktop did not become ready within 60s.
  pause
  exit /b 1
)

:docker_ready
echo Starting Docker container: atrust-fixed ...
"%DOCKER%" start atrust-fixed
timeout /t 4 >nul
"%DOCKER%" ps --filter "name=atrust-fixed" --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
if exist "%VNC%" (
  echo Opening VNC window (127.0.0.1:5901) ...
  start "" "%VNC%" 127.0.0.1::5901 -password=%VNC_PASS%
)
timeout /t 3 >nul

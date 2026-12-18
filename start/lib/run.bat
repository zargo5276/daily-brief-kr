@echo off
rem Shared by every .bat file in "start". Usage: run.bat NAME [options]
rem This file stays in English. Korean messages come from launch.cjs and no-node.txt.
setlocal
chcp 65001 >nul
title daily-brief-kr
set "CODE=1"

pushd "%~dp0..\.." || goto :finish

set "NODE_EXE=node"
where node >nul 2>nul && goto :run
set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
if exist "%NODE_EXE%" goto :run

type "start\lib\no-node.txt"
if not defined BRIEF_NO_OPEN start "" "https://nodejs.org/ko/download"
set "CODE=2"
goto :leave

:run
"%NODE_EXE%" "start\lib\launch.cjs" %*
set "CODE=%ERRORLEVEL%"

:leave
popd

:finish
echo.
pause
exit /b %CODE%

@echo off
call "%~dp0lib\run.bat" auto-off %*
exit /b %ERRORLEVEL%

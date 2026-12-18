@echo off
call "%~dp0lib\run.bat" setup %*
exit /b %ERRORLEVEL%

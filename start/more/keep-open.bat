@echo off
call "%~dp0..\lib\run.bat" keep-open %*
exit /b %ERRORLEVEL%

@echo off
call "%~dp0..\lib\run.bat" clean %*
exit /b %ERRORLEVEL%

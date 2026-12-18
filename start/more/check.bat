@echo off
call "%~dp0..\lib\run.bat" check %*
exit /b %ERRORLEVEL%

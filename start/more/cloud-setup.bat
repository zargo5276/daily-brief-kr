@echo off
call "%~dp0..\lib\run.bat" cloud-setup %*
exit /b %ERRORLEVEL%

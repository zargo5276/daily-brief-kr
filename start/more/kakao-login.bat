@echo off
call "%~dp0..\lib\run.bat" kakao-login %*
exit /b %ERRORLEVEL%

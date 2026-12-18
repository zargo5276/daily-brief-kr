@echo off
call "%~dp0..\lib\run.bat" claude-token %*
exit /b %ERRORLEVEL%

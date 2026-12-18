@echo off
call "%~dp0lib\run.bat" run-now %*
exit /b %ERRORLEVEL%

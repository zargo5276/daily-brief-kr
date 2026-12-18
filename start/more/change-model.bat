@echo off
call "%~dp0..\lib\run.bat" change-model %*
exit /b %ERRORLEVEL%

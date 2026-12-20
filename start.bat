@echo off
rem Windows: double-click to run the sim on this computer.
rem Serves this folder on port 8080 and opens it in the default browser.
cd /d "%~dp0"
set PORT=8080
echo Spoof detection bench running at http://localhost:%PORT%/
echo Close this window to stop it.
start "" cmd /c "timeout /t 2 >nul & start http://localhost:%PORT%/"
where py >nul 2>nul && (py -3 -m http.server %PORT% & goto :eof)
where python >nul 2>nul && (python -m http.server %PORT% & goto :eof)
where npx >nul 2>nul && (npx --yes http-server -p %PORT% -c-1 . & goto :eof)
echo This needs Python 3 or Node.js. Install one, then double-click again.
pause

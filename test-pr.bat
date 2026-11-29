@echo off
rem Usage: test-pr 42   Switches to pull request #42, installs anything new, and starts Lore Studio.
rem When you're done testing: git checkout main
setlocal
cd /d "%~dp0"
if "%~1"=="" (
  echo Usage: test-pr 42
  exit /b 1
)
git diff --quiet HEAD || (
  echo You have unsaved changes in this folder. Commit or stash them first.
  exit /b 1
)
git fetch origin pull/%~1/head || exit /b 1
git checkout -B pr-%~1 FETCH_HEAD || exit /b 1
".venv\Scripts\python.exe" -m pip install -q -r requirements.txt || exit /b 1
echo.
echo  Now on PR #%~1. Run "git checkout main" when you're done.
start "" "Lore Studio.bat"

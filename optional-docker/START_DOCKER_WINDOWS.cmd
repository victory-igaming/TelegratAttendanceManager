@echo off
setlocal
cd /d "%~dp0"

where docker >nul 2>&1
if errorlevel 1 (
  echo Docker was not found. Install/start Docker Desktop first.
  pause
  exit /b 1
)

docker info >nul 2>&1
if errorlevel 1 (
  echo Docker Desktop is installed but the Docker engine is not running.
  echo Start Docker Desktop and wait until it is ready.
  pause
  exit /b 1
)

if not exist .env (
  copy /Y .env.example .env >nul
  echo Created .env from .env.example.
)

findstr /B /C:"POSTGRES_PASSWORD=replace-" .env >nul 2>&1
if not errorlevel 1 (
  echo.
  echo You must replace the placeholder passwords in .env before starting.
  echo Opening .env in Notepad now...
  notepad .env
  pause
  exit /b 1
)

findstr /B /C:"SESSION_SECRET=replace-" .env >nul 2>&1
if not errorlevel 1 (
  echo.
  echo You must replace SESSION_SECRET in .env before starting.
  notepad .env
  pause
  exit /b 1
)

findstr /B /C:"ACCESS_USERS=(admin,replace-" .env >nul 2>&1
if not errorlevel 1 (
  echo.
  echo You must replace the admin password in ACCESS_USERS before starting.
  notepad .env
  pause
  exit /b 1
)

echo Validating Docker Compose configuration...
docker compose config >nul
if errorlevel 1 (
  echo Docker Compose configuration is invalid. Check the messages above and your .env file.
  pause
  exit /b 1
)

echo Starting Telegram Attendance Manager...
docker compose up --build
endlocal

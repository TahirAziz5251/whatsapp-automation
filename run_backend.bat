@echo off
title BizFlow AI — Backend API Server (Port 8001)
echo ============================================================
echo   BIZFLOW AI — FASTAPI BACKEND SERVER (LOCAL DEV)
echo   Listening on: http://localhost:8001
echo   API Documentation: http://localhost:8001/api/v1/docs
echo   Health Probe: http://localhost:8001/api/v1/health
echo   Outbox Dispatcher: DISABLED locally (prevents Coolify conflict)
echo ============================================================
cd /d "%~dp0"
set PYTHONPATH=backend
set POSTGRES_SERVER=127.0.0.1
set ENABLE_OUTBOX_DISPATCHER=false
python -m uvicorn app.main:app --host 0.0.0.0 --port 8001 --app-dir backend --reload --timeout-graceful-shutdown 2
pause

@echo off
title Compilar Luma para Windows (.exe)
cd /d "%~dp0"
echo ============================================
echo   Luma Desktop - Generador de Ejecutable PC
echo ============================================
echo.
where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [ERROR] Node.js 20+ no esta instalado. Descargalo desde https://nodejs.org/
  pause
  exit /b 1
)
if "%VITE_GOOGLE_DESKTOP_CLIENT_ID%"=="" if "%VITE_GOOGLE_CLIENT_ID%"=="" (
  echo [AVISO] No se detecto VITE_GOOGLE_DESKTOP_CLIENT_ID ni VITE_GOOGLE_CLIENT_ID en el entorno.
  echo         El .exe funcionara sin conexion, pero el inicio de sesion con Google
  echo         no estara disponible hasta definir el Client ID de Aplicacion de escritorio.
  echo.
)
echo [1/2] Instalando dependencias...
call npm install
if %errorlevel% neq 0 pause & exit /b 1

echo [2/2] Compilando instalador unificado Completa / Portable (.exe)...
call npm run dist:win
if %errorlevel% neq 0 pause & exit /b 1

echo.
echo Listo! Encontraras el instalador en: desktop\release\
explorer release
pause

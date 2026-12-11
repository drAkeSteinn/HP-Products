@echo off
REM ============================================================
REM  HP Product Database - Inicio para Windows
REM  Verifica el entorno y arranca el servidor de desarrollo
REM  de Next.js en el puerto indicado (por defecto 3000).
REM
REM  Ejecutar este archivo desde la raiz del proyecto.
REM  Requiere haber ejecutado install.windows.bat antes.
REM  Para detener el servidor: CTRL + C en esta ventana.
REM ============================================================
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"

set "LOGFILE=start-log.txt"
set "PORT=3000"

> "%LOGFILE%" echo =========================================
>> "%LOGFILE%" echo HP Product Database - inicio Windows
>> "%LOGFILE%" echo =========================================
>> "%LOGFILE%" echo.

cls
echo =========================================
echo    Iniciando HP Product Database en Windows
echo    Node.js / Next.js / Prisma SQLite
echo =========================================
echo Carpeta del proyecto: %CD%
echo Puerto: %PORT%
echo Log: %LOGFILE%
echo.

>> "%LOGFILE%" echo [INFO] Carpeta del proyecto: %CD%
>> "%LOGFILE%" echo [INFO] Puerto: %PORT%

if not exist "package.json" (
  echo ERROR: No se encontro package.json en esta carpeta.
  echo ERROR: No se encontro package.json en esta carpeta. >> "%LOGFILE%"
  echo Copia este .bat dentro de la raiz del proyecto.
  pause
  exit /b 1
)

where node >> "%LOGFILE%" 2>&1
if errorlevel 1 goto :node_missing

where npm >> "%LOGFILE%" 2>&1
if errorlevel 1 goto :npm_missing

if not exist "node_modules" (
  echo ERROR: No existe node_modules. Ejecuta install.windows.bat primero.
  echo ERROR: No existe node_modules. Ejecuta install.windows.bat primero. >> "%LOGFILE%"
  pause
  exit /b 1
)

if not exist ".env" (
  echo ADVERTENCIA: No se encontro el archivo .env con DATABASE_URL.
  echo ADVERTENCIA: No se encontro el archivo .env con DATABASE_URL. >> "%LOGFILE%"
  echo Ejecuta install.windows.bat o crea el .env manualmente.
  echo.
)

if not exist "db" mkdir "db"
if not exist "datasheets" mkdir "datasheets"

REM ------------------------------------------------------------
REM Aviso si el puerto ya esta en uso. Se busca ":PORT " en la
REM salida de netstat (sin filtrar por el estado LISTENING porque
REM ese texto cambia segun el idioma de Windows, p. ej. "Escuchando").
REM ------------------------------------------------------------
for /f "tokens=5" %%A in ('netstat -ano ^| findstr /R /C:":%PORT%[^0-9]"') do (
  echo ADVERTENCIA: El puerto %PORT% parece estar ocupado por el proceso PID %%A.
  echo ADVERTENCIA: El puerto %PORT% parece estar ocupado por el proceso PID %%A. >> "%LOGFILE%"
  echo Si la app no inicia, cierra ese proceso o cambia PORT en este archivo.
  echo.
  goto :port_checked
)
:port_checked

REM ------------------------------------------------------------
REM Deteccion de la IP local para poder ver la app desde otro
REM equipo de la misma red (solo informativo).
REM ------------------------------------------------------------
set "LOCAL_IP=localhost"
for /f "tokens=2 delims=:" %%A in ('ipconfig ^| findstr /C:"IPv4"') do (
  set "TMP_IP=%%A"
  set "TMP_IP=!TMP_IP: =!"
  if not "!TMP_IP!"=="" (
    set "LOCAL_IP=!TMP_IP!"
    goto :ip_found
  )
)
:ip_found

if exist "prisma\schema.prisma" (
  echo [INFO] Prisma detectado. Ejecutando generate antes de iniciar...
  echo [INFO] Prisma detectado. Ejecutando generate antes de iniciar... >> "%LOGFILE%"
  call npx prisma generate >> "%LOGFILE%" 2>&1
  if errorlevel 1 goto :err
) else (
  echo [INFO] No se encontro prisma\schema.prisma. Se omite Prisma.
  echo [INFO] No se encontro prisma\schema.prisma. Se omite Prisma. >> "%LOGFILE%"
)

echo.
echo =========================================
echo   HP Product Database - servidor
echo   URL local:     http://localhost:%PORT%
echo   URL red local: http://%LOCAL_IP%:%PORT%
echo =========================================
echo.
echo Para detener el servidor usa CTRL + C.
echo Si Windows Firewall pregunta, permite el acceso
echo para usar la URL de red local desde otros equipos.
echo.
>> "%LOGFILE%" echo URL local: http://localhost:%PORT%
>> "%LOGFILE%" echo URL red local: http://%LOCAL_IP%:%PORT%
>> "%LOGFILE%" echo Ejecutando npm run dev:windows

call npm run dev:windows
set "EXITCODE=%ERRORLEVEL%"

echo.
echo Servidor detenido. Codigo de salida: %EXITCODE%
echo Servidor detenido. Codigo de salida: %EXITCODE% >> "%LOGFILE%"
pause
exit /b %EXITCODE%

:node_missing
echo.
echo ERROR: Node.js no esta instalado o no esta en PATH.
echo HP Product Database necesita Node.js 20.9 o superior (LTS).
echo Descargalo en https://nodejs.org y vuelve a ejecutar este archivo.
echo ERROR: Node.js no esta instalado o no esta en PATH. >> "%LOGFILE%"
pause
exit /b 1

:npm_missing
echo.
echo ERROR: npm no esta disponible en PATH.
echo Reinstala Node.js LTS o revisa tu PATH.
echo ERROR: npm no esta disponible en PATH. >> "%LOGFILE%"
pause
exit /b 1

:err
echo.
echo =========================================
echo ERROR: No se pudo preparar el proyecto antes de iniciar.
echo Revisa el archivo %LOGFILE%
echo =========================================
echo.
type "%LOGFILE%"
pause
exit /b 1

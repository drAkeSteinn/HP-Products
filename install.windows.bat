@echo off
REM ============================================================
REM  HP Product Database - Instalador para Windows
REM  Adapta el proyecto (Next.js + Prisma SQLite) a Windows:
REM    1. Verifica Node.js y npm
REM    2. Crea el archivo .env con DATABASE_URL (SQLite)
REM    3. Crea las carpetas db, datasheets y public\uploads
REM    4. Instala dependencias con npm
REM    5. Genera el cliente Prisma y crea la base de datos
REM
REM  Ejecutar este archivo desde la raiz del proyecto.
REM  Al terminar, usar start.windows.bat para iniciar la app.
REM ============================================================
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"

set "LOGFILE=install-log.txt"

> "%LOGFILE%" echo =========================================
>> "%LOGFILE%" echo HP Product Database - instalador Windows
>> "%LOGFILE%" echo Next.js + Prisma / SQLite
>> "%LOGFILE%" echo =========================================
>> "%LOGFILE%" echo.

cls
echo =========================================
echo  Instalador Windows para HP Product Database
echo  Node.js / Next.js / Prisma SQLite
echo =========================================
echo Carpeta del proyecto: %CD%
echo Log: %LOGFILE%
echo.
echo NOTA: Se recomienda una ruta de carpeta sin
echo caracteres especiales ni acentos para evitar
echo problemas con la ruta de la base de datos.
echo.

>> "%LOGFILE%" echo [INFO] Carpeta del proyecto: %CD%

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

echo [INFO] Versiones detectadas:
call node -v
call npm -v
>> "%LOGFILE%" echo [INFO] Versiones detectadas:
call node -v >> "%LOGFILE%" 2>&1
call npm -v >> "%LOGFILE%" 2>&1

REM ------------------------------------------------------------
REM Variables de entorno (.env)
REM La app solo necesita DATABASE_URL (SQLite). Se genera una
REM ruta ABSOLUTA con barras "/" que funciona igual en Windows
REM y en Linux. Se usa expansion diferida para tolerar rutas
REM con espacios o parentesis.
REM ------------------------------------------------------------
set "PROJECT_URL=%CD:\=/%"

if not exist ".env" (
  echo.
  echo [INFO] Creando .env con la ruta de la base de datos...
  >> "%LOGFILE%" echo [INFO] Creando .env con DATABASE_URL
  >> "%LOGFILE%" echo [INFO] DATABASE_URL=file:!PROJECT_URL!/db/custom.db
  > ".env" echo # Archivo generado por install.windows.bat
  >> ".env" echo # Si mueves el proyecto de carpeta, borra este archivo y vuelve a ejecutar el instalador.
  >> ".env" echo DATABASE_URL="file:!PROJECT_URL!/db/custom.db"
) else (
  echo [INFO] .env ya existe, no se modifico.
  >> "%LOGFILE%" echo [INFO] .env ya existe, no se modifico.
)

REM ------------------------------------------------------------
REM Aviso si el paquete descargado NO trae la base de datos.
REM Si falta db\custom.db, la instalacion quedara en blanco
REM (sin productos, fichas tecnicas ni specs sincronizadas).
REM ------------------------------------------------------------
if not exist "db\custom.db" (
  echo.
  echo AVISO: No existe db\custom.db en este paquete.
  echo La base de datos se creara VACIA: no veras tus productos,
  echo fichas tecnicas ni specs guardados. Deberas sincronizar
  echo con la BD global desde la pestana Specs / Productos.
  echo.
  echo AVISO: Falta db\custom.db, la base quedara vacia. >> "%LOGFILE%"
)

REM ------------------------------------------------------------
REM Carpetas de datos de la app
REM   db             -> base SQLite (db\custom.db)
REM   datasheets     -> fichas tecnicas PDF subidas / copiadas
REM   public\uploads -> archivos temporales subidos
REM ------------------------------------------------------------
if not exist "db" mkdir "db"
if not exist "datasheets" mkdir "datasheets"
if not exist "public\uploads" mkdir "public\uploads"
>> "%LOGFILE%" echo [INFO] Carpetas listas: db, datasheets, public\uploads

echo.
echo [1/3] Instalando dependencias con npm...
>> "%LOGFILE%" echo [1/3] npm install
call npm install >> "%LOGFILE%" 2>&1
if errorlevel 1 goto :err

if exist "prisma\schema.prisma" (
  echo.
  echo [2/3] Prisma detectado. Generando cliente...
  >> "%LOGFILE%" echo [2/3] npx prisma generate
  call npx prisma generate >> "%LOGFILE%" 2>&1
  if errorlevel 1 goto :err

  echo.
  echo [3/3] Aplicando esquema de Prisma a la base local...
  echo       (sin salida al log para permitir confirmaciones interactivas)
  >> "%LOGFILE%" echo [3/3] npx prisma db push
  call npx prisma db push
  if errorlevel 1 goto :err
) else (
  echo.
  echo [2/3] No se encontro prisma\schema.prisma. Se omite Prisma.
  >> "%LOGFILE%" echo [2/3] No se encontro prisma\schema.prisma. Se omite Prisma.
  echo [3/3] Instalacion base completada.
  >> "%LOGFILE%" echo [3/3] Instalacion base completada.
)

echo.
echo =========================================
echo Instalacion completada correctamente.
echo Ahora ejecuta start.windows.bat
echo =========================================
>> "%LOGFILE%" echo.
>> "%LOGFILE%" echo Instalacion completada correctamente.
pause
exit /b 0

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
echo ERROR: La instalacion fallo.
echo Revisa el archivo %LOGFILE%
echo =========================================
echo.
type "%LOGFILE%"
pause
exit /b 1

#!/usr/bin/env bash
# ============================================================
#  HP Product Database - Instalador para Linux / macOS
#  Adapta el proyecto (Next.js + Prisma SQLite) a Linux:
#    1. Verifica Node.js y npm
#    2. Crea el archivo .env con DATABASE_URL (SQLite)
#    3. Crea las carpetas db, datasheets y public/uploads
#    4. Instala dependencias con npm
#    5. Genera el cliente Prisma y crea la base de datos
#
#  Ejecutar desde la raiz del proyecto:
#    chmod +x install.linux.sh && ./install.linux.sh
#  Al terminar, usar ./start.linux.sh para iniciar la app.
# ============================================================
set -u
cd "$(dirname "$0")"

LOGFILE="install-log.txt"
{
  echo "========================================="
  echo "HP Product Database - instalador Linux"
  echo "Next.js + Prisma / SQLite"
  echo "========================================="
  echo "[INFO] Carpeta del proyecto: $(pwd)"
} > "$LOGFILE"

echo "========================================="
echo " Instalador Linux para HP Product Database"
echo " Node.js / Next.js / Prisma SQLite"
echo "========================================="
echo "Carpeta del proyecto: $(pwd)"
echo "Log: $LOGFILE"
echo

if [ ! -f "package.json" ]; then
  echo "ERROR: No se encontro package.json en esta carpeta."
  echo "Copia este script dentro de la raiz del proyecto."
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: Node.js no esta instalado o no esta en PATH."
  echo "HP Product Database necesita Node.js 20.9 o superior (LTS)."
  echo "Descargalo en https://nodejs.org y vuelve a ejecutar este script."
  exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "ERROR: npm no esta disponible en PATH."
  echo "Reinstala Node.js LTS o revisa tu PATH."
  exit 1
fi

echo "[INFO] Versiones detectadas:"
node -v
npm -v
{
  echo "[INFO] Versiones detectadas:"
  node -v >> "$LOGFILE" 2>&1
  npm -v >> "$LOGFILE" 2>&1
}

# ------------------------------------------------------------
# .env — ruta ABSOLUTA con barras "/" (igual en Linux y Windows)
# ------------------------------------------------------------
PROJECT_URL="$(pwd)"

if [ ! -f ".env" ]; then
  echo "[INFO] Creando .env con la ruta de la base de datos..."
  {
    echo "# Archivo generado por install.linux.sh"
    echo "# Si mueves el proyecto de carpeta, borra este archivo y vuelve a ejecutar el instalador."
    echo "DATABASE_URL=\"file:${PROJECT_URL}/db/custom.db\""
  } > ".env"
  echo "[INFO] DATABASE_URL=file:${PROJECT_URL}/db/custom.db" >> "$LOGFILE"
else
  echo "[INFO] .env ya existe, no se modifico."
  echo "[INFO] .env ya existe, no se modifico." >> "$LOGFILE"
fi

if [ ! -f "db/custom.db" ]; then
  echo
  echo "AVISO: No existe db/custom.db en este paquete."
  echo "La base de datos se creara VACIA: deberas sincronizar con la"
  echo "BD global desde la pestana Specs / Productos."
  echo "AVISO: Falta db/custom.db, la base quedara vacia." >> "$LOGFILE"
  echo
fi

# ------------------------------------------------------------
# Carpetas de datos de la app
#   db           -> base SQLite (db/custom.db)
#   datasheets   -> fichas tecnicas PDF subidas / copiadas
#   public/uploads -> archivos temporales subidos
# ------------------------------------------------------------
mkdir -p db datasheets public/uploads
echo "[INFO] Carpetas listas: db, datasheets, public/uploads" >> "$LOGFILE"

echo
echo "[1/3] Instalando dependencias con npm..."
echo "[1/3] npm install" >> "$LOGFILE"
npm install >> "$LOGFILE" 2>&1 || { echo "ERROR: npm install fallo. Revisa $LOGFILE"; exit 1; }

if [ -f "prisma/schema.prisma" ]; then
  echo
  echo "[2/3] Prisma detectado. Generando cliente..."
  echo "[2/3] npx prisma generate" >> "$LOGFILE"
  npx prisma generate >> "$LOGFILE" 2>&1 || { echo "ERROR: prisma generate fallo. Revisa $LOGFILE"; exit 1; }

  echo
  echo "[3/3] Aplicando esquema de Prisma a la base local..."
  echo "[3/3] npx prisma db push" >> "$LOGFILE"
  npx prisma db push || { echo "ERROR: prisma db push fallo. Revisa $LOGFILE"; exit 1; }
else
  echo
  echo "[2/3] No se encontro prisma/schema.prisma. Se omite Prisma."
  echo "[3/3] Instalacion base completada."
fi

echo
echo "========================================="
echo "Instalacion completada correctamente."
echo "Ahora ejecuta: ./start.linux.sh"
echo "========================================="
{
  echo
  echo "Instalacion completada correctamente."
} >> "$LOGFILE"

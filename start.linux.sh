#!/usr/bin/env bash
# ============================================================
#  HP Product Database - Inicio para Linux / macOS
#  Verifica el entorno y arranca el servidor de desarrollo
#  de Next.js en el puerto indicado (por defecto 3000).
#
#  Ejecutar desde la raiz del proyecto (requiere install.linux.sh):
#    chmod +x start.linux.sh && ./start.linux.sh
#  Para detener el servidor: CTRL + C en esta terminal.
# ============================================================
set -u
cd "$(dirname "$0")"

LOGFILE="start-log.txt"
PORT="${PORT:-3000}"

{
  echo "========================================="
  echo "HP Product Database - inicio Linux"
  echo "========================================="
  echo "[INFO] Carpeta del proyecto: $(pwd)"
  echo "[INFO] Puerto: $PORT"
} > "$LOGFILE"

echo "========================================="
echo "  Iniciando HP Product Database"
echo "  Node.js / Next.js / Prisma SQLite"
echo "========================================="
echo "Carpeta del proyecto: $(pwd)"
echo "Puerto: $PORT"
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
  exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "ERROR: npm no esta disponible en PATH."
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "ERROR: No existe node_modules. Ejecuta ./install.linux.sh primero."
  exit 1
fi

if [ ! -f ".env" ]; then
  echo "ADVERTENCIA: No se encontro el archivo .env con DATABASE_URL."
  echo "Ejecuta ./install.linux.sh o crea el .env manualmente."
  echo
fi

mkdir -p db datasheets

# ------------------------------------------------------------
# Aviso si el puerto ya esta en uso (solo informativo)
# ------------------------------------------------------------
if command -v ss >/dev/null 2>&1; then
  BUSY="$(ss -ltn 2>/dev/null | grep -E "[:.]${PORT}[[:space:]]" || true)"
  if [ -n "$BUSY" ]; then
    echo "ADVERTENCIA: El puerto $PORT parece estar ocupado:"
    echo "$BUSY"
    echo "Si la app no inicia, cierra ese proceso o usa: PORT=3001 ./start.linux.sh"
    echo "ADVERTENCIA: El puerto $PORT parece estar ocupado." >> "$LOGFILE"
    echo
  fi
fi

# ------------------------------------------------------------
# Deteccion de la IP local (solo informativo)
# ------------------------------------------------------------
LOCAL_IP="localhost"
if command -v hostname >/dev/null 2>&1; then
  CAND="$(hostname -I 2>/dev/null | awk '{print $1}')"
  [ -n "$CAND" ] && LOCAL_IP="$CAND"
fi

if [ -f "prisma/schema.prisma" ]; then
  echo "[INFO] Prisma detectado. Ejecutando generate antes de iniciar..."
  echo "[INFO] npx prisma generate" >> "$LOGFILE"
  npx prisma generate >> "$LOGFILE" 2>&1 || { echo "ERROR: prisma generate fallo. Revisa $LOGFILE"; exit 1; }
fi

echo
echo "========================================="
echo "  HP Product Database - servidor"
echo "  URL local:     http://localhost:$PORT"
echo "  URL red local: http://$LOCAL_IP:$PORT"
echo "========================================="
echo
echo "Para detener el servidor usa CTRL + C."
echo
{
  echo "URL local: http://localhost:$PORT"
  echo "URL red local: http://$LOCAL_IP:$PORT"
  echo "Ejecutando npm run dev"
} >> "$LOGFILE"

npm run dev
EXITCODE=$?

echo
echo "Servidor detenido. Codigo de salida: $EXITCODE"
echo "Servidor detenido. Codigo de salida: $EXITCODE" >> "$LOGFILE"
exit $EXITCODE

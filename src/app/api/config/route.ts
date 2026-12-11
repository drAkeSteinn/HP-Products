import { NextRequest, NextResponse } from 'next/server';
import { loadConfig, saveConfig, type AppConfigData } from '@/lib/app-config';

export async function GET() {
  try {
    const config = await loadConfig();
    return NextResponse.json({ success: true, config });
  } catch (error) {
    console.error('Error loading config:', error);
    return NextResponse.json({ success: false, error: 'Error al cargar configuración' }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const body = (await request.json()) as Partial<AppConfigData>;
    const config = await saveConfig(body);
    return NextResponse.json({ success: true, config });
  } catch (error) {
    console.error('Error saving config:', error);
    const message = error instanceof Error ? error.message : 'Error al guardar configuración';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

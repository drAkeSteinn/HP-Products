'use client';

import { useEffect, useState } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DatasheetsTab } from '@/components/datasheets-tab';
import { ProductsTab } from '@/components/products-tab';
import { SpecsTab } from '@/components/specs-tab';
import { ConfigTab } from '@/components/config-tab';
import { apiFetch } from '@/lib/api';
import { ScrollText, Package, Settings, Database, Layers } from 'lucide-react';

export default function Home() {
  const [webhookStatus, setWebhookStatus] = useState<'unknown' | 'ok' | 'no-url'>('unknown');

  // Check config to show webhook status in header
  useEffect(() => {
    async function checkConfig() {
      try {
        const data = await apiFetch('/api/config');
        if (data.success && data.config?.webhookUrl) {
          setWebhookStatus('ok');
        } else {
          setWebhookStatus('no-url');
        }
      } catch {
        setWebhookStatus('no-url');
      }
    }
    checkConfig();
  }, []);

  return (
    <div className="min-h-screen flex flex-col bg-background">
      {/* Header */}
      <header className="sticky top-0 z-40 border-b bg-white">
        <div className="max-w-7xl mx-auto px-4 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-hp-blue flex items-center justify-center shrink-0">
              <Database className="h-5 w-5 text-white" />
            </div>
            <div>
              <h1 className="font-bold text-lg leading-tight">
                HP Product Database
              </h1>
              <p className="text-xs text-muted-foreground">
                Extracción de fichas técnicas con IA y sincronización global
              </p>
            </div>
          </div>
          <div
            className={`hidden sm:flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full border ${
              webhookStatus === 'ok'
                ? 'bg-green-50 text-green-700 border-green-200'
                : 'bg-amber-50 text-amber-700 border-amber-200'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                webhookStatus === 'ok' ? 'bg-green-500' : 'bg-amber-500'
              }`}
            />
            {webhookStatus === 'ok' ? 'Webhook configurado' : 'Webhook sin configurar'}
          </div>
        </div>
      </header>

      {/* Main content */}
      <main className="flex-1 max-w-7xl mx-auto w-full px-4 py-6">
        <Tabs defaultValue="datasheets" className="w-full">
          <TabsList className="grid w-full grid-cols-4 max-w-xl mb-6">
            <TabsTrigger value="datasheets" className="gap-2">
              <ScrollText className="h-4 w-4" />
              Fichas técnicas
            </TabsTrigger>
            <TabsTrigger value="products" className="gap-2">
              <Package className="h-4 w-4" />
              Productos
            </TabsTrigger>
            <TabsTrigger value="specs" className="gap-2">
              <Layers className="h-4 w-4" />
              Specs
            </TabsTrigger>
            <TabsTrigger value="config" className="gap-2">
              <Settings className="h-4 w-4" />
              Configuración
            </TabsTrigger>
          </TabsList>

          <TabsContent value="datasheets">
            <DatasheetsTab />
          </TabsContent>

          <TabsContent value="products">
            <ProductsTab />
          </TabsContent>

          <TabsContent value="specs">
            <SpecsTab />
          </TabsContent>

          <TabsContent value="config">
            <ConfigTab />
          </TabsContent>
        </Tabs>
      </main>

      {/* Footer — sticky bottom */}
      <footer className="border-t bg-card mt-auto">
        <div className="max-w-7xl mx-auto px-4 py-4 text-center text-xs text-muted-foreground">
          <p>Powered by HP México | 2026</p>
        </div>
      </footer>
    </div>
  );
}

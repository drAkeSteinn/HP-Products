'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { useToast } from '@/hooks/use-toast';
import { LLM_PROVIDERS, getProviderDef, type LLMProviderId } from '@/lib/llm-providers';
import { apiFetch } from '@/lib/api';
import { cn } from '@/lib/utils';
import {
  Webhook,
  BrainCircuit,
  Save,
  Loader2,
  RefreshCw,
  Wifi,
  WifiOff,
  Globe,
} from 'lucide-react';

interface AppConfigData {
  webhookUrl: string;
  llmProvider: LLMProviderId;
  llmBaseUrl: string;
  llmApiKey: string;
  llmModel: string;
}

const XPORT = '';

const CLOUD_DEFAULT_MODELS: Record<string, string[]> = {
  openai: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4.1', 'o4-mini'],
  grok: ['grok-4', 'grok-3', 'grok-3-mini', 'grok-2-1212'],
};

export function ConfigTab() {
  const { toast } = useToast();

  const [config, setConfig] = useState<AppConfigData>({
    webhookUrl: '',
    llmProvider: 'openai',
    llmBaseUrl: '',
    llmApiKey: '',
    llmModel: '',
  });
  const [loading, setLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isTestingWebhook, setIsTestingWebhook] = useState(false);
  const [isListingModels, setIsListingModels] = useState(false);
  const [isTestingLlm, setIsTestingLlm] = useState(false);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [modelsError, setModelsError] = useState<string>('');
  const [llmTestResult, setLlmTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch(`/api/config${XPORT}`);
      if (data.success && data.config) {
        setConfig(data.config);
      }
    } catch (err) {
      console.error('Error loading config:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  const handleSave = async () => {
    setIsSaving(true);
    try {
      const data = await apiFetch(`/api/config${XPORT}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      });
      if (!data.success) throw new Error(data.error);
      setConfig(data.config);
      toast({
        title: 'Configuración guardada',
        description: 'Webhook y LLM actualizados correctamente',
      });
    } catch (err) {
      toast({
        title: 'Error al guardar',
        description: err instanceof Error ? err.message : 'Error desconocido',
        variant: 'destructive',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleTestWebhook = async () => {
    setIsTestingWebhook(true);
    try {
      // Save first so the sync uses the current URL
      await apiFetch(`/api/config${XPORT}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      });

      const data = await apiFetch(`/api/sync${XPORT}`, { method: 'POST' });

      if (data.status === 'data') {
        toast({
          title: 'Webhook OK — datos recibidos',
          description: data.message,
        });
      } else if (data.status === 'accepted') {
        toast({
          title: 'Webhook aceptó la solicitud',
          description: data.message,
        });
      } else {
        throw new Error(data.message || 'El webhook no respondió correctamente');
      }
    } catch (err) {
      toast({
        title: 'Error de conexión con el webhook',
        description: err instanceof Error ? err.message : 'Error desconocido',
        variant: 'destructive',
      });
    } finally {
      setIsTestingWebhook(false);
    }
  };

  const handleListModels = async () => {
    setIsListingModels(true);
    setModelsError('');
    try {
      const data = await apiFetch(`/api/llm/models${XPORT}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: config.llmProvider,
          baseUrl: config.llmBaseUrl || undefined,
          apiKey: config.llmApiKey || undefined,
        }),
      });
      if (!data.success) throw new Error(data.error || 'Error al consultar modelos');
      setAvailableModels(data.models || []);
      if (!data.models?.length) {
        setModelsError('El proveedor no devolvió modelos');
      }
      toast({
        title: 'Modelos actualizados',
        description: `${data.models.length} modelos disponibles`,
      });
    } catch (err) {
      setModelsError(err instanceof Error ? err.message : 'Error desconocido');
      toast({
        title: 'Error al consultar modelos',
        description: err instanceof Error ? err.message : 'Error desconocido',
        variant: 'destructive',
      });
    } finally {
      setIsListingModels(false);
    }
  };

  const handleTestLlm = async () => {
    setIsTestingLlm(true);
    setLlmTestResult(null);
    try {
      const data = await apiFetch<{ success: boolean; message?: string; error?: string }>(
        `/api/llm/test${XPORT}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: config.llmProvider,
            baseUrl: config.llmBaseUrl || undefined,
            apiKey: config.llmApiKey || undefined,
            model: config.llmModel || undefined,
          }),
        }
      );
      if (!data.success) throw new Error(data.error || 'Error al probar la conexión');
      setLlmTestResult({ ok: true, message: data.message || 'Conexión correcta' });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Error desconocido';
      setLlmTestResult({ ok: false, message });
    } finally {
      setIsTestingLlm(false);
    }
  };

  const providerDef = getProviderDef(config.llmProvider);
  const modelChoices = availableModels.length > 0
    ? availableModels
    : CLOUD_DEFAULT_MODELS[config.llmProvider] || [];

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-muted-foreground gap-2">
        <Loader2 className="h-5 w-5 animate-spin" />
        <span className="text-sm">Cargando configuración...</span>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      {/* ─── Webhook section ─── */}
      <div className="rounded-lg border bg-card p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Webhook className="h-5 w-5 text-hp-blue" />
          <h3 className="font-semibold">Webhook de sincronización</h3>
        </div>
        <div className="space-y-2">
          <Label htmlFor="webhook-url" className="text-sm">
            URL del webhook (Make.com)
          </Label>
          <Input
            id="webhook-url"
            value={config.webhookUrl}
            onChange={(e) => setConfig({ ...config, webhookUrl: e.target.value })}
            placeholder="https://hook.us1.make.com/..."
            className="font-mono text-xs"
          />
          <p className="text-xs text-muted-foreground">
            Se usa con <code className="font-mono">{'{ type: "getdata" }'}</code> para descargar datos y{' '}
            <code className="font-mono">{'{ type: "newproduct" }'}</code> para publicar productos.
          </p>
        </div>
        <Button
          variant="outline"
          onClick={handleTestWebhook}
          disabled={isTestingWebhook || !config.webhookUrl.trim()}
          className="gap-2 w-full sm:w-auto"
        >
          {isTestingWebhook ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Globe className="h-4 w-4" />
          )}
          {isTestingWebhook ? 'Probando...' : 'Probar conexión (getdata)'}
        </Button>
      </div>

      <Separator />

      {/* ─── LLM section ─── */}
      <div className="rounded-lg border bg-card p-5 space-y-4">
        <div className="flex items-center gap-2">
          <BrainCircuit className="h-5 w-5 text-hp-blue" />
          <h3 className="font-semibold">Proveedor de LLM para extracción</h3>
        </div>

        {/* Provider select */}
        <div className="space-y-2">
          <Label className="text-sm">Proveedor</Label>
          <Select
            value={config.llmProvider}
            onValueChange={(v) => {
              const def = getProviderDef(v);
              setConfig((prev) => ({
                ...prev,
                llmProvider: v as LLMProviderId,
                llmBaseUrl: def?.baseUrl || '',
                llmModel: '',
                llmApiKey: def?.needsApiKey ? prev.llmApiKey : '',
              }));
              setAvailableModels([]);
              setModelsError('');
              setLlmTestResult(null);
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LLM_PROVIDERS.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  <span className="flex items-center gap-2">
                    {p.local ? (
                      <Wifi className="h-3.5 w-3.5 text-muted-foreground" />
                    ) : (
                      <WifiOff className="h-3.5 w-3.5 text-muted-foreground" />
                    )}
                    {p.name}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {providerDef && (
            <p className="text-xs text-muted-foreground">{providerDef.description}</p>
          )}
        </div>

        {/* Base URL (editable, prefilled with the provider default) */}
        {providerDef && providerDef.id !== 'zai' && (
          <div className="space-y-2">
            <Label htmlFor="llm-baseurl" className="text-sm">
              URL base de la API
            </Label>
            <Input
              id="llm-baseurl"
              value={config.llmBaseUrl}
              onChange={(e) => setConfig({ ...config, llmBaseUrl: e.target.value })}
              placeholder={providerDef.baseUrl}
              className="font-mono text-xs"
            />
            <p className="text-xs text-muted-foreground">
              {providerDef.urlHint}
            </p>
          </div>
        )}

        {/* API key (only for cloud providers) */}
        {providerDef?.needsApiKey && (
          <div className="space-y-2">
            <Label htmlFor="llm-apikey" className="text-sm">
              API Key de {providerDef.name}
            </Label>
            <Input
              id="llm-apikey"
              type="password"
              value={config.llmApiKey}
              onChange={(e) => setConfig({ ...config, llmApiKey: e.target.value })}
              placeholder="sk-..."
              className="font-mono text-xs"
            />
          </div>
        )}

        {/* Model */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="llm-model" className="text-sm">
              Modelo
            </Label>
            <Button
              variant="outline"
              size="sm"
              onClick={handleListModels}
              disabled={isListingModels}
              className="h-7 gap-1.5 text-xs"
            >
              {isListingModels ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <RefreshCw className="h-3 w-3" />
              )}
              Actualizar modelos
            </Button>
          </div>
          {modelChoices.length > 0 ? (
            <Select
              value={config.llmModel}
              onValueChange={(v) => setConfig({ ...config, llmModel: v })}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Selecciona un modelo" />
              </SelectTrigger>
              <SelectContent className="max-h-60">
                {modelChoices.map((m) => (
                  <SelectItem key={m} value={m}>
                    {m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <Input
              id="llm-model"
              value={config.llmModel}
              onChange={(e) => setConfig({ ...config, llmModel: e.target.value })}
              placeholder="p.ej. gpt-4o-mini, llama3.2, mistral-7b..."
              className="font-mono text-xs"
            />
          )}
          {modelsError && (
            <p className="text-xs text-red-600">{modelsError}</p>
          )}
        </div>

        {/* Test connection */}
        {providerDef && providerDef.id !== 'zai' && (
          <div className="space-y-2">
            <Button
              variant="outline"
              onClick={handleTestLlm}
              disabled={isTestingLlm}
              className="gap-2 w-full sm:w-auto"
            >
              {isTestingLlm ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Wifi className="h-4 w-4" />
              )}
              {isTestingLlm ? 'Probando...' : 'Probar conexión con el modelo'}
            </Button>
            {llmTestResult && (
              <p
                className={cn(
                  'text-xs font-medium break-words',
                  llmTestResult.ok ? 'text-green-700' : 'text-red-600'
                )}
              >
                {llmTestResult.message}
              </p>
            )}
          </div>
        )}
      </div>

      <Separator />

      {/* Save button */}
      <div className="flex items-center justify-between">
        <div className="text-xs text-muted-foreground">
          La configuración se guarda en la base de datos local de la app.
        </div>
        <Button onClick={handleSave} disabled={isSaving} className="gap-2 bg-hp-blue hover:bg-hp-blue/90 text-white">
          {isSaving ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Save className="h-4 w-4" />
          )}
          Guardar configuración
        </Button>
      </div>
    </div>
  );
}

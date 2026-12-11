import { db } from '@/lib/db';
import type { LLMProviderId } from '@/lib/llm-providers';

export const DEFAULT_WEBHOOK_URL = 'https://hook.us1.make.com/n3peeqogv2tmyj7cvtn9ephjw3ghcnwc';

export interface AppConfigData {
  webhookUrl: string;
  llmProvider: LLMProviderId;
  llmBaseUrl: string;
  llmApiKey: string;
  llmModel: string;
}

const DEFAULT_CONFIG: AppConfigData = {
  webhookUrl: DEFAULT_WEBHOOK_URL,
  llmProvider: 'zai',
  llmBaseUrl: '',
  llmApiKey: '',
  llmModel: '',
};

const CONFIG_KEYS: (keyof AppConfigData)[] = [
  'webhookUrl',
  'llmProvider',
  'llmBaseUrl',
  'llmApiKey',
  'llmModel',
];

export async function loadConfig(): Promise<AppConfigData> {
  const rows = await db.appConfig.findMany({
    where: { key: { in: CONFIG_KEYS as string[] } },
  });
  const config = { ...DEFAULT_CONFIG };
  for (const row of rows) {
    if (row.key in config) {
      (config as Record<string, string>)[row.key] = row.value;
    }
  }
  return config;
}

export async function saveConfig(partial: Partial<AppConfigData>): Promise<AppConfigData> {
  const updates = Object.entries(partial).filter(
    ([key, value]) => CONFIG_KEYS.includes(key as keyof AppConfigData) && value !== undefined
  );
  for (const [key, value] of updates) {
    await db.appConfig.upsert({
      where: { key },
      update: { value: String(value) },
      create: { key, value: String(value) },
    });
  }
  return loadConfig();
}

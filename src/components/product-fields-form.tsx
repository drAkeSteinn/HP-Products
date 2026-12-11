'use client';

/**
 * "Datos del producto" — the REDUCED form of the extractor.
 *
 * Fields that live elsewhere (each datum has exactly one place):
 *  - MATCHER_IDS (procesador, memoria, graficos, almacenamiento, pantalla)
 *    → "Componentes del equipo" panel (SpecsMatcher).
 *  - STEP1_IDS (marca, familia/nombre, categoria/tipo, temporada/coleccion,
 *    gamer) → Step 1 "Identificación del equipo" (IdentificationFields).
 *
 * What remains here: identification of the specific model (SKU · NP), the
 * physical data (Color · Batería) and the image URL.
 */

import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { FIELD_DEFS, FIELD_GROUPS } from '@/lib/fields';
import { MATCHABLE_FIELDS } from '@/lib/spec-match';
import { cn } from '@/lib/utils';
import { HintTooltip } from '@/components/hint-tooltip';

interface ProductFieldsFormProps {
  data: Record<string, string>;
  onChange: (id: string, value: string) => void;
  disabled?: boolean;
  highlightIds?: Set<string>;
  /** Required fields (per the global-sync rule) that are still empty — highlighted amber. */
  missingIds?: Set<string>;
}

/** The 5 standardizable fields live exclusively in the matcher panel. */
const MATCHER_IDS = new Set<string>(MATCHABLE_FIELDS);

/** Catalog fields relocated to Step 1 "Identificación del equipo". */
const STEP1_IDS = new Set<string>(['marca', 'nombre', 'tipo', 'coleccion', 'gamer']);

/**
 * Inline help per field (shown as a HintTooltip next to the label).
 * Short, useful sentences — they never repeat the label verbatim.
 */
const FIELD_HINTS: Record<string, string> = {
  sku: 'Modelo comercial del equipo, ej: 14-hy0030la o 9X0Y1AA. Se usa como identificador al guardar y sincronizar.',
  parte: 'Part number del fabricante, ej: A49TYLA. Suele aparecer en la etiqueta del equipo o en la ficha técnica.',
  color: 'Escribe valores simples: plata, dorado, rosa, negro, gris.',
  bateria: 'Duración estimada del equipo encendido, en horas. Es un dato manual: NO se extrae de la ficha técnica.',
  imagenUrl: 'Enlace directo a la imagen del producto (opcional).',
};

export function ProductFieldsForm({
  data,
  onChange,
  disabled,
  highlightIds,
  missingIds,
}: ProductFieldsFormProps) {
  const missing = (id: string) => missingIds?.has(id) ?? false;
  return (
    <div className="space-y-5">
      {FIELD_GROUPS.map((group) => {
        const fields = FIELD_DEFS.filter(
          (f) => f.group === group && !MATCHER_IDS.has(f.id) && !STEP1_IDS.has(f.id)
        );
        if (!fields.length) return null;
        return (
          <div key={group} className="space-y-4">
            <h3 className="text-sm font-semibold text-foreground border-b pb-1.5">
              {group}
            </h3>
            <div className="space-y-4">
              {fields.map((field) => {
                const isMissing = missing(field.id);
                return (
                  <div key={field.id} className="space-y-1.5">
                    <Label
                      htmlFor={`field-${field.id}`}
                      className={cn(
                        'text-sm font-medium text-foreground',
                        highlightIds?.has(field.id) && 'text-green-700',
                        isMissing && 'text-amber-600'
                      )}
                    >
                      {field.label}
                      {field.optional ? (
                        <span className="ml-1 text-xs font-normal text-muted-foreground">
                          (opcional)
                        </span>
                      ) : (
                        <span className="ml-0.5 text-red-500" aria-hidden="true">
                          *
                        </span>
                      )}
                      {FIELD_HINTS[field.id] && (
                        <HintTooltip
                          text={FIELD_HINTS[field.id]}
                          label={`Ayuda de ${field.label}`}
                        />
                      )}
                      {highlightIds?.has(field.id) && (
                        <span className="ml-0.5 text-xs font-bold text-green-600">
                          • extraído
                        </span>
                      )}
                    </Label>

                    {field.options === 'yesno' ? (
                      <Select
                        value={data[field.id] || ''}
                        onValueChange={(v) => onChange(field.id, v)}
                        disabled={disabled}
                      >
                        <SelectTrigger
                          id={`field-${field.id}`}
                          className={cn(
                            'text-sm h-10 w-full sm:max-w-[180px]',
                            highlightIds?.has(field.id) && 'border-green-400',
                            isMissing && 'border-amber-400'
                          )}
                        >
                          <SelectValue placeholder="Sí / No" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="Sí" className="text-sm">
                            Sí
                          </SelectItem>
                          <SelectItem value="No" className="text-sm">
                            No
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    ) : field.numeric ? (
                      <div className="relative w-full sm:max-w-[180px]">
                        <Input
                          id={`field-${field.id}`}
                          type="number"
                          min={0}
                          step="0.5"
                          inputMode="decimal"
                          value={data[field.id] || ''}
                          onChange={(e) => onChange(field.id, e.target.value)}
                          disabled={disabled}
                          className={cn(
                            'text-sm h-10 pr-12 tabular-nums',
                            highlightIds?.has(field.id) && 'border-green-400',
                            isMissing && 'border-amber-400'
                          )}
                          placeholder={field.hint || '0'}
                          aria-label={`${field.label} (horas)`}
                        />
                        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
                          horas
                        </span>
                      </div>
                    ) : field.multiline ? (
                      <Textarea
                        id={`field-${field.id}`}
                        value={data[field.id] || ''}
                        onChange={(e) => onChange(field.id, e.target.value)}
                        disabled={disabled}
                        rows={2}
                        className="text-sm resize-y"
                        placeholder={field.hint || ''}
                      />
                    ) : (
                      <Input
                        id={`field-${field.id}`}
                        value={data[field.id] || ''}
                        onChange={(e) => onChange(field.id, e.target.value)}
                        disabled={disabled}
                        className={cn(
                          'text-sm h-10',
                          highlightIds?.has(field.id) && 'border-green-400',
                          isMissing && 'border-amber-400'
                        )}
                        placeholder={field.hint || ''}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

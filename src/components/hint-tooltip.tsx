'use client';

/**
 * HintTooltip — reusable inline help for form labels.
 *
 * Renders a small "Info" icon next to a field label; hovering or focusing it
 * shows a short Spanish explanation in a shadcn Tooltip (max ~2 lines).
 *
 * The trigger is a real <button type="button"> so the tooltip also opens on
 * keyboard focus (not only hover) and is announced to screen readers.
 * preventDefault on click stops the parent <Label htmlFor> from forwarding the
 * click to the associated control (which would open a Select, for example).
 */

import { Info } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

interface HintTooltipProps {
  /** Short, useful explanation — must NOT repeat the field label verbatim. */
  text: string;
  /** Side where the tooltip opens (defaults to top, falls back naturally). */
  side?: 'top' | 'right' | 'bottom' | 'left';
  /** Accessible name for the icon button (defaults to "Ayuda"). */
  label?: string;
  className?: string;
}

export function HintTooltip({ text, side = 'top', label = 'Ayuda', className }: HintTooltipProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={`${label}: ${text}`}
          onClick={(e) => e.preventDefault()}
          className={cn(
            'inline-flex h-4 w-4 items-center justify-center rounded-full text-muted-foreground/70',
            'transition-colors hover:text-muted-foreground focus-visible:outline-none',
            'focus-visible:ring-2 focus-visible:ring-ring/50',
            className
          )}
        >
          <Info className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </TooltipTrigger>
      <TooltipContent side={side} className="max-w-[260px] text-xs leading-relaxed">
        {text}
      </TooltipContent>
    </Tooltip>
  );
}

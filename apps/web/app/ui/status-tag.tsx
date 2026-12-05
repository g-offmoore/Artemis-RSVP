import { AlertTriangle, Ban, Check, Circle, Info } from "lucide-react";
import type { Tone } from "../../src/lib/labels";

// A status is always an icon plus a word; the tint only reinforces it.
const ICON: Record<Tone, React.ComponentType<{ size?: number; "aria-hidden"?: boolean; strokeWidth?: number }>> = {
  ok: Check,
  warn: AlertTriangle,
  danger: Ban,
  info: Info,
  neutral: Circle,
};

export function StatusTag({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  const Icon = ICON[tone];
  return (
    <span className="tag" data-tone={tone}>
      <Icon size={14} strokeWidth={2.5} aria-hidden />
      {children}
    </span>
  );
}

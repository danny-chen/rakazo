import type { ThreadMessage } from "@rakazo/contracts";
import { useEffect, useRef, useState } from "react";

type ToolStep = Extract<ThreadMessage["blocks"][number], { kind: "steps" }>["steps"][number];

interface Bubble {
  id: number;
  label: string;
  isSkill: boolean;
}

/** How long a bubble lives, and how many may be in flight. */
const LIFETIME_MS = 2600;
const MAX_VISIBLE = 3;

/**
 * Tool calls drift up and away as the run produces them.
 *
 * A bubble per call rather than one card that updates: the point is to feel the work arriving,
 * and a card being rewritten in place reads as a status line rather than as activity. Each one
 * leaves on its own, so nothing accumulates and there is nothing to dismiss.
 *
 * Bubbles are keyed by the step they were spawned from, with a counter, because the same tool can
 * be called repeatedly within one run and React would otherwise reuse a node mid-animation.
 *
 * The list is trimmed to the newest few. Beyond that they overlap into a column and stop reading
 * as separate events.
 */
export function ActivityBubbles({ steps }: { steps: readonly ToolStep[] }) {
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const seen = useRef(0);
  const nextId = useRef(0);

  // Only labels that have not been announced yet become bubbles, so re-renders of an unchanged
  // step list do not re-emit the same ones.
  useEffect(() => {
    if (steps.length <= seen.current) {
      seen.current = steps.length;
      return;
    }
    const fresh = steps.slice(seen.current);
    seen.current = steps.length;

    const spawned = fresh
      .filter((step) => step.label)
      .map((step) => ({
        id: nextId.current++,
        label: step.label,
        isSkill: /^reading\b/i.test(step.label) && /\bskill/i.test(step.label),
      }));
    if (!spawned.length) return;

    setBubbles((current) => [...current, ...spawned].slice(-MAX_VISIBLE));

    const timers = spawned.map((bubble) =>
      setTimeout(() => {
        setBubbles((current) => current.filter((row) => row.id !== bubble.id));
      }, LIFETIME_MS),
    );
    return () => timers.forEach(clearTimeout);
  }, [steps]);

  if (!bubbles.length) return null;

  return (
    <div
      aria-hidden="true"
      // Sits in the panel's own flow rather than over the transcript. It occupies no height while
      // idle, so the layout does not shift when the first call of a run arrives.
      className="pointer-events-none flex flex-col items-center gap-1.5 py-1"
      data-testid="activity-bubbles"
    >
      {bubbles.map((bubble) => (
        <span
          key={bubble.id}
          className="motion-safe:animate-[rk-bubble-rise_2.6s_ease-out_forwards] rounded-full border border-border bg-popover px-3 py-1 text-body-sm text-popover-foreground shadow-sm"
        >
          {bubble.isSkill ? "◆ " : ""}
          {bubble.label}
        </span>
      ))}
    </div>
  );
}
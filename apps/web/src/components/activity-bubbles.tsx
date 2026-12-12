import type { ThreadMessage } from "@rakazo/contracts";
import { useEffect, useRef, useState } from "react";

type ToolStep = Extract<ThreadMessage["blocks"][number], { kind: "steps" }>["steps"][number];

interface Bubble {
  id: number;
  label: string;
  isSkill: boolean;
}

/** How long a bubble lives, how often one is emitted while the bot works, and how many may show. */
const LIFETIME_MS = 2600;
const EMIT_MS = 1500;
const MAX_VISIBLE = 3;

/**
 * Tool activity rising away as the bot works.
 *
 * Driven by the run, not by the step list growing. Emitting only when a new step appears means a
 * run whose steps arrive together shows one bubble and then nothing, which reads as a thing that
 * has finished rather than something still working. While the run is live this emits on a timer
 * and shows whatever the bot is doing now, so the motion is continuous and it stops when the work
 * does.
 *
 * A bubble per emission rather than one card being rewritten: separate bubbles that appear and
 * leave read as activity arriving, while a card updated in place reads as a status line.
 *
 * Keyed by a counter, not the label — the same tool can be emitted repeatedly within a run, and
 * React would otherwise reuse a node part-way through its animation.
 */
export function ActivityBubbles({
  steps,
  running,
}: {
  steps: readonly ToolStep[];
  running: boolean;
}) {
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const nextId = useRef(0);

  const emit = (step: ToolStep) => {
    const text = step.label;
    if (!text) return;
    const bubble: Bubble = {
      id: nextId.current++,
      label: text,
      isSkill: /^reading\b/i.test(text) && /\bskill/i.test(text),
    };
    setBubbles((current) => [...current, bubble].slice(-MAX_VISIBLE));
    setTimeout(() => {
      setBubbles((current) => current.filter((row) => row.id !== bubble.id));
    }, LIFETIME_MS);
  };

  // The most recent step changes as the run advances; keep the latest in a ref so the timer
  // does not have to be rebuilt on every render.
  const latest = useRef<ToolStep | null>(null);
  latest.current = steps.length ? (steps[steps.length - 1] ?? null) : null;

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      if (latest.current) emit(latest.current);
    }, EMIT_MS);
    // One immediately, so the first sign of work does not wait a full interval.
    if (latest.current) emit(latest.current);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);

  if (!bubbles.length) return null;

  return (
    <div
      aria-hidden="true"
      // In the panel's own flow, so it takes no height while idle and the layout does not shift
      // when the first bubble of a run appears.
      // Absolutely positioned so the bubbles do not take part in the header's layout — a column
      // of them between the status line and the name would push the name down and shift it again
      // as each one appears. They rise past the avatar toward the panel's top edge.
      className="pointer-events-none absolute inset-x-0 bottom-full flex flex-col items-center gap-1.5"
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
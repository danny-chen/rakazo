import { Trans, useLingui } from "@lingui/react/macro";
import type { ThreadMessage } from "@rakazo/contracts";
import { Brain, ChevronDown, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

type ToolStep = Extract<ThreadMessage["blocks"][number], { kind: "steps" }>["steps"][number];

/**
 * The run's activity as a floating card beside the transcript.
 *
 * Hand-rolled rather than built on the app's toaster. sonner is built for notifications that
 * appear once and go away, and this updates on every tool call: driving it through
 * toast.custom/toast.update means re-running the entry animation each time, so the card would
 * flash instead of tracking. A positioned element updates in place.
 *
 * The brain pulses while the run is live and stops when it is not, which is the whole signal —
 * no separate spinner, and nothing to read when the bot is idle.
 *
 * Skills are listed apart from tools because they arrive through `skill_read`, a tool call like
 * any other; without the split, consulting a procedure looks identical to fetching a page.
 *
 * Only names are shown. The event payload is `{ name, executionId }` (runs/turn/run-turn-tools.ts)
 * so arguments and results are not stored anywhere a client could read them.
 */
export function ActivityToast({
  steps,
  running,
  onDismiss,
  embedded = false,
}: {
  steps: readonly ToolStep[];
  running: boolean;
  onDismiss: () => void;
  /**
   * Rendered inside the bot's own panel rather than floating over the transcript. Positioning is
   * the caller's in that case, so the fixed offsets and the dismiss button drop away.
   */
  embedded?: boolean;
}) {
  const { t } = useLingui();
  const [expanded, setExpanded] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);

  // Counted from the first step of the run, not from mount: the card can mount before anything
  // has happened, and a timer started there would charge the user for waiting on nothing.
  const startedAt = useRef<number | null>(null);
  useEffect(() => {
    if (steps.length > 0 && startedAt.current === null) startedAt.current = Date.now();
    if (!running) return;
    const tick = setInterval(() => {
      if (startedAt.current !== null) setElapsedMs(Date.now() - startedAt.current);
    }, 200);
    return () => clearInterval(tick);
  }, [steps.length, running]);

  const groups = splitByKind(steps);
  const current = steps.length ? steps[steps.length - 1] : null;
  const seconds = (elapsedMs / 1000).toFixed(1);

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="activity-toast"
      data-running={running ? "true" : undefined}
      className={
        embedded
          ? "w-full overflow-hidden rounded-xl border border-border bg-popover/60 text-popover-foreground"
          : "absolute end-3 top-14 z-30 w-64 overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-lg"
      }
    >
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
        className="flex w-full items-center gap-2 px-3 py-2 text-start hover:bg-muted/40"
      >
        <Brain
          size={15}
          strokeWidth={2}
          aria-hidden="true"
          className={
            running
              ? "shrink-0 text-foreground motion-safe:animate-[rkPulse_1.6s_ease-in-out_infinite]"
              : "shrink-0 text-muted-foreground"
          }
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body-sm">
            {running && current ? current.label : t`Activity`}
          </span>
          <span className="block text-label text-muted-foreground">
            {steps.length} {steps.length === 1 ? t`step` : t`steps`}
            {elapsedMs > 0 ? ` · ${seconds}s` : ""}
          </span>
        </span>
        <ChevronDown
          size={13}
          strokeWidth={2}
          aria-hidden="true"
          className={`shrink-0 text-muted-foreground motion-safe:transition-transform ${expanded ? "rotate-180" : ""}`}
        />
      </button>

      {expanded ? (
        <div className="max-h-64 space-y-2 overflow-y-auto border-t border-border px-3 py-2">
          {groups.skills.length ? <Group label={t`Skills`} steps={groups.skills} glyph="◆" /> : null}
          {groups.tools.length ? <Group label={t`Tools`} steps={groups.tools} glyph="·" /> : null}
        </div>
      ) : null}

      <button
        type="button"
        hidden={embedded}
        onClick={onDismiss}
        aria-label={t`Hide activity`}
        className="absolute end-1.5 top-1.5 rounded p-0.5 text-muted-foreground/60 hover:text-foreground"
      >
        <X size={11} strokeWidth={2.4} aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * The skill's own name, pulled out of the label the runtime writes.
 *
 * `pi-runtime-tools.ts` renders a skill read as "Reading <skill>: <name>" or
 * "Reading <file> from <skill>", so the name is already in the string. Grouping by keyword and
 * showing the whole label left "Reading skill: QA acceptance" under a heading called Skills —
 * which says nothing the heading did not.
 */
function skillName(label: string): string {
  const from = label.match(/\bfrom\s+(.+)$/);
  if (from?.[1]) return from[1].trim();
  const colon = label.match(/:\s*(.+)$/);
  if (colon?.[1]) return colon[1].trim();
  return label;
}

function isSkillStep(label: string): boolean {
  return /^reading\b/i.test(label) && /\bskill/i.test(label);
}

function splitByKind(steps: readonly ToolStep[]) {
  const skills: ToolStep[] = [];
  const tools: ToolStep[] = [];
  for (const step of steps) {
    if (!isSkillStep(step.label)) {
      tools.push(step);
      continue;
    }
    const name = skillName(step.label);
    // The same skill read twice reads as one line with a count, the way the runtime groups them.
    const seen = skills.find((row) => skillName(row.label) === name);
    if (seen) seen.count += step.count;
    else skills.push({ ...step, label: name });
  }
  return { skills, tools };
}
function Group({
  label,
  steps,
  glyph,
}: {
  label: string;
  steps: readonly ToolStep[];
  glyph: string;
}) {
  return (
    <div>
      <div className="pb-0.5 text-label text-muted-foreground/70">{label}</div>
      {steps.map((step, i) => (
        <div key={i} className="flex min-w-0 items-baseline gap-1.5 py-px leading-5">
          <span aria-hidden="true" className="shrink-0 text-muted-foreground">
            {glyph}
          </span>
          <span
            className="min-w-0 flex-1 truncate text-body-sm text-foreground/80"
            title={step.label}
          >
            {step.label}
            {step.count > 1 ? ` ×${step.count}` : ""}
          </span>
        </div>
      ))}
    </div>
  );
}
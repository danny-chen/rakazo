import { Trans, useLingui } from "@lingui/react/macro";
import type { ThreadMessage } from "@rakazo/contracts";
import { X } from "lucide-react";
import { useMemo } from "react";

type ToolStep = Extract<ThreadMessage["blocks"][number], { kind: "steps" }>["steps"][number];

/**
 * The run's tool and skill activity, beside the transcript.
 *
 * A side column rather than another right-panel kind: the panel state is a closed union and the
 * chat's panel is remembered per conversation, so adding a kind would change what "open" means
 * for every chat. A column beside the transcript is additive and can be closed without
 * disturbing the panel.
 *
 * Skills appear as their own kind because they arrive through `skill_read`, which is a tool call
 * like any other. Without marking it, a bot consulting its QA procedure looks identical to a bot
 * listing issues.
 *
 * Only names are shown. The event payload is `{ name, executionId }` — arguments and results are
 * not stored, so there is nothing to display even if the layout wanted them.
 */
export function ActivityColumn({
  steps,
  onClose,
}: {
  steps: readonly ToolStep[];
  onClose: () => void;
}) {
  const { t } = useLingui();
  const groups = useMemo(() => {
    const skills: ToolStep[] = [];
    const tools: ToolStep[] = [];
    for (const step of steps) {
      // `skill_read` is the tool that loads a skill into context. Anything else whose label
      // mentions a skill is treated the same way, since a plugin may expose one under another name.
      const isSkill = /skill/i.test(step.label);
      (isSkill ? skills : tools).push(step);
    }
    return { skills, tools };
  }, [steps]);

  return (
    <aside
      aria-label={t`Activity`}
      className="flex w-56 shrink-0 flex-col border-s border-border bg-muted/30 print:hidden"
      data-testid="activity-column"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
        <span className="text-label text-muted-foreground">
          <Trans>Activity</Trans>
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label={t`Hide activity`}
          className="rounded p-0.5 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
        >
          <X size={13} strokeWidth={2} aria-hidden="true" />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-2">
        {steps.length === 0 ? (
          <p className="pt-2 text-body-sm text-muted-foreground/70">
            <Trans>Nothing yet. Tool and skill calls appear here while the bot works.</Trans>
          </p>
        ) : null}

        {groups.skills.length ? (
          <Group label={t`Skills`} steps={groups.skills} glyph="◆" />
        ) : null}
        {groups.tools.length ? <Group label={t`Tools`} steps={groups.tools} glyph="·" /> : null}
      </div>
    </aside>
  );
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
      <div className="pb-1 text-label text-muted-foreground/70">{label}</div>
      <div className="space-y-0.5">
        {steps.map((step, i) => (
          <div key={i} className="flex min-w-0 items-baseline gap-1.5 leading-5">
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
    </div>
  );
}


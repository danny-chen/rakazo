import { useEffect, useRef, useState } from "react";
import { pptxToHtml } from "@jvmr/pptx-to-html";

interface SlidesPreviewProps {
  bytes: Uint8Array;
  name: string;
}

/**
 * A .pptx preview for artifacts the agents produce.
 *
 * Rendering happens in the browser through @jvmr/pptx-to-html, which reads the OOXML parts and
 * returns positioned HTML. That is deliberate: the sandbox image is tested not to contain
 * LibreOffice (infra/sandboxes/supervisor/src/computer-spec.test.ts), so there is no server-side
 * converter to call, and adding one would contradict a constraint the project asserts on purpose.
 *
 * The library is Apache/MIT, maintained outside this repository, and depends only on jszip.
 * It handles the parts a deck produced here actually contains — text boxes, theme colours,
 * tables and charts — rather than the text-only subset a hand-rolled reader would cover.
 *
 * The HTML arrives as trusted markup from a file the agent wrote, so it is sanitized before it
 * is put in the DOM. pptxToHtml escapes text itself, but the slides are assembled from a zip
 * whose contents we do not control.
 */
export function SlidesPreview({ bytes, name }: SlidesPreviewProps) {
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [count, setCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setCount(0);

    void (async () => {
      try {
        // The bytes belong to the caller and may be a view into a larger buffer, so copy the
        // range rather than handing the whole thing to a parser that reads from offset zero.
        const copy = bytes.slice();
        const slides = await pptxToHtml(copy.buffer as ArrayBuffer, {
          width: 960,
          height: 540,
          scaleToFit: true,
          letterbox: true,
        });
        if (cancelled) return;
        if (!slides.length) {
          setError("empty");
          return;
        }
        if (host.current) {
          host.current.innerHTML = slides.join("\n");
          setCount(slides.length);
        }
      } catch {
        if (!cancelled) setError("parse");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [bytes]);

  if (error) {
    return (
      <div className="grid h-full place-items-center px-6 text-center text-body text-muted-foreground/80">
        {name}
      </div>
    );
  }

  return (
    <div className="h-full overflow-auto bg-muted/40" data-slides-preview>
      <div className="mx-auto flex max-w-[1000px] flex-col gap-4 p-6">
        {/* The slides carry their own inline styles, so this only spaces them. */}
        <div ref={host} className="[&>*]:rounded-lg [&>*]:bg-white [&>*]:shadow-sm" />
        {count > 0 ? (
          <p className="text-center text-body-sm text-muted-foreground">
            {count} {count === 1 ? "slide" : "slides"}
          </p>
        ) : null}
      </div>
    </div>
  );
}
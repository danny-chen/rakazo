import { useLingui } from "@lingui/react/macro";

/**
 * ALTOS mark, pinned to the top-right of the viewport.
 *
 * It is `fixed` rather than part of a header because the shell has no top bar that spans the
 * window — the controls sit in the sidebar's own header, and the right panel brings its own.
 * A header-level insert would have meant touching whichever of those is open.
 *
 * `pointer-events-none` keeps it from swallowing a click aimed at whatever is underneath, which
 * matters because the right panel's own buttons live near this corner. The mark is decoration
 * here; nothing depends on clicking it.
 *
 * The asset is apps/web/public/altos-mark.png: the wordmark cropped out of the full logo, on a
 * transparent background, so it reads correctly on the light sidebar rather than sitting in a
 * white box.
 */
export function BrandMark() {
  const { t } = useLingui();
  return (
    <img
      src="/altos-mark.png"
      alt={t`ALTOS`}
      title={t`ALTOS`}
      // 118x14 at natural size is legible; 18px tall keeps it out of the way.
      className="pointer-events-none fixed end-3 top-2.5 z-50 h-[18px] w-auto select-none opacity-70"
      draggable={false}
    />
  );
}
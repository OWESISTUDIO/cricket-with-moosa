/**
 * A view as a PNG data URI in the browser, drawn at `scale` times its size. (view-shot draws at
 * screen size and stretches, which blurs text on a 1080p stream; this draws sharp.)
 */
export async function snapshot(target: unknown, _size: { width: number; height?: number }, scale: number, format: 'png' | 'jpg' = 'png'): Promise<string> {
  const el = (target as { current?: unknown } | null)?.current ?? target;
  const html2canvas = (await import('html2canvas-pro')).default;
  const canvas = await html2canvas(el as HTMLElement, { scale, backgroundColor: null, useCORS: true, logging: false });
  return format === 'jpg' ? canvas.toDataURL('image/jpeg', 0.85) : canvas.toDataURL('image/png');
}

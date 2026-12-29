import type { Page } from '@playwright/test';

interface TextContrastFailure {
  selector: string;
  contrast: number;
  minimum: number;
  foreground: string;
  background: string;
  source?: 'gradient';
}

interface UnresolvedGradient {
  selector: string;
  reason:
    | 'complex-paint'
    | 'capture-unavailable'
    | 'text-not-isolated'
    | 'background-under-text-uncertain';
}

interface TextContrastResult {
  checked: number;
  checkedGradients: number;
  skipped: number;
  skippedGradients: number;
  unresolvedGradients: UnresolvedGradient[];
  failures: TextContrastFailure[];
}

interface Color {
  r: number;
  g: number;
  b: number;
  alpha: number;
}

interface TextRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface GradientText {
  selector: string;
  minimum: number;
  foreground: Color;
  rects: TextRect[];
}

/**
 * Measures WCAG AA text contrast for the current viewport and UI state.
 * Gradient diagnostics use the browser's rasterized backdrop under visible glyphs.
 */
export async function inspectTextContrast(
  page: Page,
): Promise<TextContrastResult> {
  const { result, gradients } = await page.evaluate(async () => {
    await document.fonts.ready;

    const result: TextContrastResult = {
      checked: 0,
      checkedGradients: 0,
      skipped: 0,
      skippedGradients: 0,
      unresolvedGradients: [],
      failures: [],
    };
    const gradients: GradientText[] = [];
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const canvasContext = canvas.getContext('2d', { willReadFrequently: true });
    if (!canvasContext)
      throw new Error('Text contrast measurement requires a 2D canvas.');
    const context = canvasContext;

    const colors = new Map<string, Color>();
    const styles = new Map<Element, CSSStyleDeclaration>();
    const transparent = { r: 0, g: 0, b: 0, alpha: 0 };
    const root = document.documentElement;
    const canvasProbe = document.createElement('span');
    canvasProbe.style.cssText =
      'position: fixed; visibility: hidden; background-color: Canvas !important';
    root.append(canvasProbe);
    const canvasColor = getComputedStyle(canvasProbe).backgroundColor;
    canvasProbe.remove();

    function styleOf(element: Element) {
      let style = styles.get(element);
      if (!style) {
        style = getComputedStyle(element);
        styles.set(element, style);
      }
      return style;
    }

    function parseColor(value: string) {
      const known = colors.get(value);
      if (known) return known;

      const rgb = /^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)$/.exec(
        value,
      );
      let color: Color;
      if (rgb) {
        color = {
          r: Number(rgb[1]) / 255,
          g: Number(rgb[2]) / 255,
          b: Number(rgb[3]) / 255,
          alpha: Number(rgb[4] ?? 1),
        };
      } else {
        // Let the browser resolve CSS Color 4 values (including OKLCH) into sRGB.
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = value;
        context.fillRect(0, 0, 1, 1);
        const [r, g, b, alpha] = context.getImageData(0, 0, 1, 1).data;
        color = { r: r / 255, g: g / 255, b: b / 255, alpha: alpha / 255 };
      }
      colors.set(value, color);
      return color;
    }

    function composite(upper: Color, lower: Color): Color {
      const lowerWeight = lower.alpha * (1 - upper.alpha);
      const alpha = upper.alpha + lowerWeight;
      if (alpha === 0) return transparent;
      return {
        r: (upper.r * upper.alpha + lower.r * lowerWeight) / alpha,
        g: (upper.g * upper.alpha + lower.g * lowerWeight) / alpha,
        b: (upper.b * upper.alpha + lower.b * lowerWeight) / alpha,
        alpha,
      };
    }

    function luminance({ r, g, b }: Color) {
      const linear = (channel: number) =>
        channel <= 0.04045
          ? channel / 12.92
          : ((channel + 0.055) / 1.055) ** 2.4;
      return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
    }

    function colorLabel({ r, g, b }: Color) {
      return `rgb(${[r, g, b].map((channel) => Number((channel * 255).toFixed(2))).join(' ')})`;
    }

    function selectorFor(element: Element) {
      // Structural selectors omit user-controlled text, IDs and attribute values.
      const segments: string[] = [];
      for (
        let current: Element | null = element;
        current && current !== root;
        current = current.parentElement
      ) {
        let index = 1;
        for (
          let sibling = current.previousElementSibling;
          sibling;
          sibling = sibling.previousElementSibling
        ) {
          if (sibling.localName === current.localName) index += 1;
        }
        segments.unshift(
          `${CSS.escape(current.localName)}:nth-of-type(${index})`,
        );
      }
      return segments.join(' > ');
    }

    function visibleRects(rects: DOMRectList | DOMRect[], layers: Element[]) {
      return Array.from(rects).flatMap((rect) => {
        let left = Math.max(0, rect.left);
        let right = Math.min(document.documentElement.clientWidth, rect.right);
        let top = Math.max(0, rect.top);
        let bottom = Math.min(
          document.documentElement.clientHeight,
          rect.bottom,
        );
        for (const layer of layers) {
          if (layer === document.body || layer === root) continue;
          const style = styleOf(layer);
          if (style.overflowX === 'visible' && style.overflowY === 'visible')
            continue;

          const box = layer.getBoundingClientRect();
          if (style.overflowX !== 'visible') {
            left = Math.max(left, box.left);
            right = Math.min(right, box.right);
          }
          if (style.overflowY !== 'visible') {
            top = Math.max(top, box.top);
            bottom = Math.min(bottom, box.bottom);
          }
        }
        return right - left > 1 && bottom - top > 1
          ? [{ left, right, top, bottom }]
          : [];
      });
    }

    function inspect(
      element: Element,
      rects: DOMRectList | DOMRect[],
      textStyle = styleOf(element),
    ) {
      if (element.closest(':disabled, [aria-disabled="true"], [inert]')) return;
      if (textStyle.visibility !== 'visible') return;

      const layers: Element[] = [];
      for (
        let current: Element | null = element;
        current;
        current = current.parentElement
      ) {
        const style = styleOf(current);
        if (
          style.opacity === '0' ||
          style.display === 'none' ||
          style.contentVisibility === 'hidden'
        )
          return;
        layers.push(current);
      }
      const clippedRects = visibleRects(rects, layers);
      if (!clippedRects.length) return;

      const fontSize = Number.parseFloat(textStyle.fontSize);
      const isBold = Number.parseFloat(textStyle.fontWeight) >= 700;
      const minimum =
        fontSize >= 24 || (isBold && fontSize >= 56 / 3) ? 3 : 4.5;
      const textFill =
        textStyle.getPropertyValue('-webkit-text-fill-color') ||
        textStyle.color;
      let foreground = parseColor(textFill);
      let background = transparent;

      if (textStyle !== styleOf(element)) {
        const fill = parseColor(textStyle.backgroundColor);
        foreground = composite(foreground, fill);
        background = fill;
        const opacity = Number(textStyle.opacity);
        foreground = { ...foreground, alpha: foreground.alpha * opacity };
        background = { ...background, alpha: background.alpha * opacity };
      }

      // Compose each element as a group so ancestor opacity affects its text and
      // its background together before the pair reaches the next backdrop.
      for (const layer of layers) {
        const style = styleOf(layer);
        const opacity = Number(style.opacity);
        const seesBackdrop = background.alpha < 1;
        const paintsBox = style.display !== 'contents';
        if (
          style.filter !== 'none' ||
          style.mixBlendMode !== 'normal' ||
          (paintsBox && seesBackdrop && style.backdropFilter !== 'none')
        ) {
          result.skipped += 1;
          return;
        }
        if (paintsBox && seesBackdrop && style.backgroundImage !== 'none') {
          if (!style.backgroundImage.includes('gradient(')) {
            result.skipped += 1;
            return;
          }

          const selector = selectorFor(element);
          const complexPaint =
            textStyle.textShadow !== 'none' ||
            element instanceof SVGElement ||
            layers.some((ancestor) => {
              const paint = styleOf(ancestor);
              return (
                paint.opacity !== '1' ||
                paint.filter !== 'none' ||
                paint.mixBlendMode !== 'normal' ||
                paint.backgroundClip.split(', ').includes('text')
              );
            });
          if (complexPaint) {
            result.skipped += 1;
            result.skippedGradients += 1;
            result.unresolvedGradients.push({
              selector,
              reason: 'complex-paint',
            });
          } else {
            const color = { ...parseColor(textFill) };
            color.alpha *=
              textStyle === styleOf(element) ? 1 : Number(textStyle.opacity);
            gradients.push({
              selector,
              minimum,
              foreground: color,
              rects: clippedRects,
            });
          }
          return;
        }
        if (paintsBox && seesBackdrop) {
          const fill = parseColor(style.backgroundColor);
          foreground = composite(foreground, fill);
          background = composite(background, fill);
        }
        foreground = { ...foreground, alpha: foreground.alpha * opacity };
        background = { ...background, alpha: background.alpha * opacity };
      }

      foreground = composite(foreground, parseColor(canvasColor));
      background = composite(background, parseColor(canvasColor));
      const foregroundLuminance = luminance(foreground);
      const backgroundLuminance = luminance(background);
      const contrast =
        (Math.max(foregroundLuminance, backgroundLuminance) + 0.05) /
        (Math.min(foregroundLuminance, backgroundLuminance) + 0.05);

      result.checked += 1;
      if (contrast < minimum) {
        result.failures.push({
          selector: selectorFor(element),
          contrast: Number(contrast.toFixed(3)),
          minimum,
          foreground: colorLabel(foreground),
          background: colorLabel(background),
        });
      }
    }

    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
    );
    const range = document.createRange();
    const textRects = new Map<Element, DOMRect[]>();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const element = node.parentElement;
      if (
        !element ||
        !node.nodeValue?.trim() ||
        element.closest('script, style, textarea, select')
      ) {
        continue;
      }
      range.selectNodeContents(node);
      const rects = range.getClientRects();
      if (rects.length === 0) continue;
      const accumulated = textRects.get(element);
      if (accumulated) accumulated.push(...rects);
      else textRects.set(element, Array.from(rects));
    }

    for (const [element, rects] of textRects) inspect(element, rects);

    for (const element of document.querySelectorAll<
      HTMLInputElement | HTMLTextAreaElement
    >(
      'input:placeholder-shown, textarea:placeholder-shown, textarea, input:is([type="text"], [type="search"], [type="email"], [type="tel"], [type="url"], [type="number"], [type="password"], :not([type]))',
    )) {
      if (element.matches(':placeholder-shown')) {
        inspect(
          element,
          [element.getBoundingClientRect()],
          getComputedStyle(element, '::placeholder'),
        );
      } else if (element.value) {
        inspect(element, [element.getBoundingClientRect()]);
      }
    }

    return { result, gradients };
  });

  if (!gradients.length) return result;

  try {
    // Capture only into memory. The second image keeps the app layout and CSS
    // colors so backgrounds that depend on currentColor still render normally.
    const options = { scale: 'css', type: 'png' } as const;
    const rendered = await page.screenshot(options);
    const backdrop = await page.screenshot({
      ...options,
      style: `*, *::before, *::after, *::placeholder {
        /* transition-all can otherwise leave glyphs in the background image. */
        transition: none !important;
        -webkit-text-fill-color: transparent !important;
      }`,
    });

    const measurements = await page.evaluate(
      async ({ rendered, backdrop, gradients }) => {
        async function pixels(encoded: string) {
          const bytes = Uint8Array.from(atob(encoded), (byte) =>
            byte.charCodeAt(0),
          );
          const image = await createImageBitmap(
            new Blob([bytes], { type: 'image/png' }),
          );
          const canvas = new OffscreenCanvas(image.width, image.height);
          const context = canvas.getContext('2d', { willReadFrequently: true });
          if (!context)
            throw new Error('Gradient contrast requires a 2D canvas.');
          context.drawImage(image, 0, 0);
          image.close();
          return context.getImageData(0, 0, canvas.width, canvas.height);
        }

        function luminance(channels: number[]) {
          const [red, green, blue] = channels.map((value) => {
            const channel = value / 255;
            return channel <= 0.04045
              ? channel / 12.92
              : ((channel + 0.055) / 1.055) ** 2.4;
          });
          return red * 0.2126 + green * 0.7152 + blue * 0.0722;
        }

        function describeColor(channels: number[]) {
          return `rgb(${channels.map((channel) => Number(channel.toFixed(2))).join(' ')})`;
        }

        const [ink, paper] = await Promise.all([
          pixels(rendered),
          pixels(backdrop),
        ]);
        if (ink.width !== paper.width || ink.height !== paper.height)
          throw new Error(
            'The viewport changed during gradient contrast capture.',
          );

        return gradients.map(({ selector, minimum, foreground, rects }) => {
          const color = [
            foreground.r * 255,
            foreground.g * 255,
            foreground.b * 255,
          ];
          interface Contrast {
            ratio: number;
            foreground: number[];
            background: number[];
          }

          let worst: Contrast | undefined;
          let uncertainBackdrop = false;
          const byBackground = new Map<number, Contrast>();
          function evaluateBackground(
            red: number,
            green: number,
            blue: number,
          ) {
            const key = red * 65536 + green * 256 + blue;
            const cached = byBackground.get(key);
            if (cached) return cached;
            const background = [red, green, blue];
            const painted = color.map(
              (value, index) =>
                background[index] +
                (value - background[index]) * foreground.alpha,
            );
            const foregroundLuminance = luminance(painted);
            const backgroundLuminance = luminance(background);
            const ratio =
              (Math.max(foregroundLuminance, backgroundLuminance) + 0.05) /
              (Math.min(foregroundLuminance, backgroundLuminance) + 0.05);
            const contrast = { ratio, foreground: painted, background };
            byBackground.set(key, contrast);
            return contrast;
          }

          for (const rect of rects) {
            const right = Math.min(ink.width, Math.ceil(rect.right));
            const bottom = Math.min(ink.height, Math.ceil(rect.bottom));
            for (let y = Math.floor(rect.top); y < bottom; y += 1) {
              for (let x = Math.floor(rect.left); x < right; x += 1) {
                const offset = (y * ink.width + x) * 4;
                const inkChange = [
                  ink.data[offset] - paper.data[offset],
                  ink.data[offset + 1] - paper.data[offset + 1],
                  ink.data[offset + 2] - paper.data[offset + 2],
                ];
                const contrast = evaluateBackground(
                  paper.data[offset],
                  paper.data[offset + 1],
                  paper.data[offset + 2],
                );
                if (contrast.ratio < minimum) uncertainBackdrop = true;
                if (Math.max(...inkChange.map(Math.abs)) < 3) continue;

                const delta = contrast.foreground.map(
                  (value, index) => value - contrast.background[index],
                );
                const magnitude = delta.reduce(
                  (sum, value) => sum + value ** 2,
                  0,
                );
                if (magnitude === 0) continue;
                const coverage =
                  delta.reduce(
                    (sum, value, index) => sum + value * inkChange[index],
                    0,
                  ) / magnitude;
                // Keep pixels consistent with compositing the known text color.
                // This excludes changes elsewhere in the backdrop and occluded glyphs.
                if (
                  coverage <= 0 ||
                  coverage > 1.15 ||
                  delta.some(
                    (value, index) =>
                      Math.abs(value * coverage - inkChange[index]) > 5,
                  )
                )
                  continue;

                if (!worst || contrast.ratio < worst.ratio) worst = contrast;
              }
            }
          }

          if (!worst)
            return {
              unresolved: { selector, reason: 'text-not-isolated' },
            } as const;
          // Equal-color glyphs leave no pixel difference. If an unconfirmed
          // part of the text bounds could fail, preserve it for visual review.
          if (worst.ratio >= minimum && uncertainBackdrop)
            return {
              unresolved: {
                selector,
                reason: 'background-under-text-uncertain',
              },
            } as const;

          const failure: TextContrastFailure | undefined =
            worst.ratio < minimum
              ? {
                  selector,
                  minimum,
                  source: 'gradient',
                  contrast: Number(worst.ratio.toFixed(3)),
                  foreground: describeColor(worst.foreground),
                  background: describeColor(worst.background),
                }
              : undefined;
          return { failure };
        });
      },
      {
        rendered: rendered.toString('base64'),
        backdrop: backdrop.toString('base64'),
        gradients,
      },
    );

    for (const measurement of measurements) {
      if (measurement.unresolved) {
        result.unresolvedGradients.push(measurement.unresolved);
      } else {
        result.checked += 1;
        result.checkedGradients += 1;
        if (measurement.failure) result.failures.push(measurement.failure);
      }
    }
  } catch {
    result.unresolvedGradients.push(
      ...gradients.map(({ selector }) => ({
        selector,
        reason: 'capture-unavailable' as const,
      })),
    );
  }

  result.skipped += result.unresolvedGradients.length - result.skippedGradients;
  result.skippedGradients = result.unresolvedGradients.length;
  return result;
}

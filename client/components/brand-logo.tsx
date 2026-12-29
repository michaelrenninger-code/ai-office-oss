import type { ReactElement, SVGProps } from 'react';
import { BRAND_MARK_PATH, BRAND_MARK_VIEW_BOX } from './brand-mark-geometry';

/**
 * AI OFFICE's typographic wordmark. Host colour and type tokens keep the
 * vector sharp in both modes. Manufacturer attribution stays in the footer.
 */
export function AiOfficeLogo(props: SVGProps<SVGSVGElement>): ReactElement {
  return (
    <svg
      xmlns='http://www.w3.org/2000/svg'
      viewBox='0 0 176 34'
      fill='currentColor'
      focusable='false'
      {...props}
    >
      <g
        transform='translate(0 3) scale(.3)'
        fill='var(--primary, currentColor)'
      >
        <path d={BRAND_MARK_PATH} />
      </g>
      <text
        x='43'
        y='26'
        fontFamily='var(--font-heading, ui-sans-serif), system-ui, sans-serif'
        fontSize='26'
        fontWeight='600'
        letterSpacing='2.1'
      >
        OFFICE
      </text>
    </svg>
  );
}

/** The same initials when the native sidebar is collapsed. */
export function AiOfficeMark(props: SVGProps<SVGSVGElement>): ReactElement {
  return (
    <svg
      xmlns='http://www.w3.org/2000/svg'
      viewBox={BRAND_MARK_VIEW_BOX}
      fill='var(--primary, currentColor)'
      focusable='false'
      {...props}
    >
      <path d={BRAND_MARK_PATH} />
    </svg>
  );
}

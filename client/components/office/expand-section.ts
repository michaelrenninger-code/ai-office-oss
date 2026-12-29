export function expandSection(root: Element | null, open: boolean) {
  const trigger = root?.querySelector<HTMLButtonElement>(
    ':scope > [data-slot="collapsible-trigger"]',
  );
  if (trigger && trigger.getAttribute('aria-expanded') !== String(open))
    trigger.click();
}

import { useCrmText } from './api.js';

// Country names come from the browser's own locale data, so no country name
// list is bundled or translated by hand; the few the CRM names otherwise
// (Taiwan, China) are `regionNames` in the locale files, read first.
export function useCountryLabel(): (code: string) => string {
  const { text, language } = useCrmText();
  return (code: string): string => {
    if (code === 'TW' || code === 'HK' || code === 'MO')
      return text(`regionNames.${code}`);
    try {
      return (
        new Intl.DisplayNames([language], { type: 'region' }).of(code) ?? code
      );
    } catch {
      return code;
    }
  };
}

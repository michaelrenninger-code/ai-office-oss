// Display taxonomy only. Never infer permissions or data access from a module.
export const flowModuleKeys = [
  'acquisition',
  'sales',
  'orders',
  'mail',
  'calendar',
  'contacts',
  'reports',
  'tasks',
  'documents',
  'general',
] as const;
// Legacy titles only suggest a library. The authenticated profile ID
// remains the sole destination and the server checks its effective rights.
export function dailyLibraryName(name: string) {
  const key = name.trim().toUpperCase();
  if (key === 'DEMOMETAL' || key === 'KALTAKQUISE · DEMOMETAL') return 'DEMOMETAL';
  if (key === 'DEMOPOLY') return 'DEMOPOLY';
  return undefined;
}
export type FlowModuleKey = (typeof flowModuleKeys)[number];

export const UMARELL_OPTIONS = [
  { value: 'classic-observer', label: 'Classic Observer' },
  { value: 'flat-cap', label: 'Flat Cap' },
  { value: 'site-regular', label: 'Site Regular' },
] as const;

export type UmarellStyle = (typeof UMARELL_OPTIONS)[number]['value'];

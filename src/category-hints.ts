/** Player-facing reminders for category-local name prefixes. */
export const CATEGORY_PREFIX_HINTS: Readonly<Record<string, { prefix: string; generic: string }>> = {
  dessert: { prefix: 'ขนม', generic: 'ขนม' },
  tree: { prefix: 'ต้น', generic: 'ต้นไม้' },
  flower: { prefix: 'ดอก', generic: 'ดอกไม้' },
  bird: { prefix: 'นก', generic: 'นก' },
  insect: { prefix: 'แมลง', generic: 'แมลง' },
  fish: { prefix: 'ปลา', generic: 'ปลา' },
  vegetable: { prefix: 'ผัก', generic: 'ผัก' },
};

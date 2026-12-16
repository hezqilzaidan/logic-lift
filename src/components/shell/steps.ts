/** The four steps of the workflow, in order. The ids are the keys of `t.steps`. */
export const STEPS = [
  { id: 'explore', href: '/explore' },
  { id: 'map', href: '/map' },
  { id: 'migrate', href: '/migrate' },
  { id: 'report', href: '/report' },
] as const;

export type StepId = (typeof STEPS)[number]['id'];
